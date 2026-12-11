import { createHash } from 'node:crypto'
import { syncUnlockedAchievements } from '../src/game/achievements.ts'
import { archivePrunedMatchRecordsForHallOfFame } from '../src/game/hall-of-fame.ts'
import { isOfficialPlayerStatRecord } from '../src/game/player-stats.ts'
import type { AITeam, Fixture, GameState, MatchRecord, Player, SeasonState } from '../src/game/types.ts'
import type { SeasonCups } from '../src/game/season-cups.ts'
import { hasExcessInlinePlayerStats, slimMatchRecord } from './state-sync.ts'

import { hasColdStats, HistoryPlayerStats, summaryWithoutStats, type StatsRef } from './history-player-stats.ts'

// null 表示仅引用已经提交的不可变部件，不重读或发送正文给写库 worker。
export type AccountPart = { slot: string; hash: string; json: string | null }

/** 联机战报只保留本赛季与上赛季，更早赛季不再保存。 */
export const MATCH_HISTORY_KEEP_SEASONS = 2
/** 联赛战报上限：覆盖完整本赛季（38 场）及上赛季最近场次，不无限增长。 */
export const MATCH_HISTORY_MAX_RECORDS = 60
/** 挑战/杯赛战报上限：优先保留本赛季正式赛季杯赛，总计最多保留近 40 场。 */
export const CHALLENGE_HISTORY_MAX_RECORDS = 40

export type MatchRecordDetail = Pick<
  MatchRecord,
  'commentary' | 'keyEvents' | 'skillStats' | 'failureStats' | 'goalDetails' | 'instructions' | 'lineup' | 'decisionStats'
> & {
  playerStats?: MatchRecord['playerStats']
}

export type MatchDetailWrite = { matchId: string; detailJson: string }
export type SeasonFixturesWrite = { seasonIndex: number; fixturesJson: string }
export type AccountColdExtracts = {
  matchDetails: MatchDetailWrite[]
  prunedMatchIds: string[]
  seasonFixtures: SeasonFixturesWrite[]
  mutated: boolean
}

/** 不可变冻结部件的哈希缓存：只保留 64 字节 SHA-256 哈希，不常驻 JSON 字符串。 */
const frozenPartCache = new WeakMap<object, string>()

export function hasInlineMatchDetail(record: MatchRecord | undefined): boolean {
  if (!record || record.detailDeferred) return false
  return Boolean(
    record.commentary?.length
    || record.keyEvents?.length
    || record.skillStats?.length
    || record.failureStats?.length
    || record.goalDetails?.length
    || record.instructions?.length
    || record.lineup?.starters?.length
    || record.lineup?.bench?.length
    || record.decisionStats,
  )
}

function recordSeasonIndex(record: MatchRecord): number {
  return Number.isInteger(record.seasonIndex) ? record.seasonIndex! : 1
}

function pickBetterRecord(a: MatchRecord, b: MatchRecord): MatchRecord {
  const diff = (b.createdAt ?? 0) - (a.createdAt ?? 0)
  if (diff !== 0) return diff > 0 ? b : a
  if (Boolean(a.detailDeferred) !== Boolean(b.detailDeferred)) return a.detailDeferred ? b : a
  return a
}

function hasDuplicateIds(records: MatchRecord[]): boolean {
  const seen = new Set<string>()
  for (const r of records) {
    if (!r?.id) continue
    if (seen.has(r.id)) return true
    seen.add(r.id)
  }
  return false
}

function dedupeMatchRecords(records: MatchRecord[]): MatchRecord[] {
  const byId = new Map<string, MatchRecord>()
  for (const r of records) {
    if (!r?.id) continue
    const prev = byId.get(r.id)
    byId.set(r.id, prev ? pickBetterRecord(prev, r) : r)
  }
  return [...byId.values()]
}

/**
 * 裁减超期与超量战报（仅保留本赛季与上赛季，且最多保留近几十场），并按 id 自动去重存量重复战报：
 * 裁减前自动同步成就最高纪录与解锁状态，防止历史成就或个人纪录回退。
 */
export function pruneAccountMatchHistory(game: GameState): { prunedMatchIds: string[]; mutated: boolean } {
  const currentSeason = Number.isInteger(game.season?.index) ? game.season.index : 1
  const minSeason = Math.max(1, currentSeason - (MATCH_HISTORY_KEEP_SEASONS - 1))

  const mh = Array.isArray(game.matchHistory) ? game.matchHistory : []
  const ch = Array.isArray(game.challengeHistory) ? game.challengeHistory : []

  const needPruneMh =
    mh.length > MATCH_HISTORY_MAX_RECORDS ||
    mh.some((r) => r && recordSeasonIndex(r) < minSeason) ||
    hasDuplicateIds(mh)
  const needPruneCh =
    ch.length > CHALLENGE_HISTORY_MAX_RECORDS ||
    ch.some((r) => r && recordSeasonIndex(r) < minSeason) ||
    hasDuplicateIds(ch)
  if (!needPruneMh && !needPruneCh) return { prunedMatchIds: [], mutated: false }

  if (game.achievements) syncUnlockedAchievements(game)

  const dropped = new Set<string>()
  const droppedRecords = new Map<string, MatchRecord>()
  const kept = new Set<string>()

  if (needPruneMh) {
    const eligible = dedupeMatchRecords(mh.filter((r) => r && recordSeasonIndex(r) >= minSeason))
    const nextMh = eligible.length <= MATCH_HISTORY_MAX_RECORDS
      ? eligible
      : [...eligible]
          .sort((a, b) => recordSeasonIndex(b) - recordSeasonIndex(a) || (b.createdAt ?? 0) - (a.createdAt ?? 0))
          .slice(0, MATCH_HISTORY_MAX_RECORDS)
    const nextSet = new Set(nextMh)
    for (const rec of mh) {
      if (rec?.id && !nextSet.has(rec)) {
        dropped.add(rec.id)
        const prev = droppedRecords.get(rec.id)
        droppedRecords.set(rec.id, prev ? pickBetterRecord(prev, rec) : rec)
      }
    }
    game.matchHistory = nextMh
  }
  for (const rec of game.matchHistory ?? []) if (rec?.id) kept.add(rec.id)

  if (needPruneCh) {
    const eligible = dedupeMatchRecords(ch.filter((r) => r && recordSeasonIndex(r) >= minSeason))
    let nextCh: MatchRecord[]
    if (eligible.length <= CHALLENGE_HISTORY_MAX_RECORDS) {
      nextCh = eligible
    } else {
      const priority = eligible
        .filter((r) => recordSeasonIndex(r) === currentSeason && isOfficialPlayerStatRecord(r))
        .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))
        .slice(0, CHALLENGE_HISTORY_MAX_RECORDS)
      const prioritySet = new Set(priority)
      const remaining = Math.max(0, CHALLENGE_HISTORY_MAX_RECORDS - priority.length)
      const others = remaining > 0
        ? eligible
            .filter((r) => !prioritySet.has(r))
            .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))
            .slice(0, remaining)
        : []
      nextCh = [...priority, ...others].sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))
    }
    const nextSet = new Set(nextCh)
    for (const rec of ch) {
      if (rec?.id && !nextSet.has(rec)) {
        dropped.add(rec.id)
        const prev = droppedRecords.get(rec.id)
        droppedRecords.set(rec.id, prev ? pickBetterRecord(prev, rec) : rec)
      }
    }
    game.challengeHistory = nextCh
  }
  for (const rec of game.challengeHistory ?? []) if (rec?.id) kept.add(rec.id)

  const prunedMatchIds = [...dropped].filter((id) => !kept.has(id))
  if (prunedMatchIds.length > 0) {
    const permanentlyPruned = prunedMatchIds
      .map((id) => droppedRecords.get(id))
      .filter((rec): rec is MatchRecord => Boolean(rec))
    archivePrunedMatchRecordsForHallOfFame(game, permanentlyPruned)
  }
  return { prunedMatchIds, mutated: true }
}

/**
 * 将账号内存里的重历史明细拆离到 SQLite 冷存储格式：
 * - 先裁减早于上赛季及超出近几十场上限的历史战报；
 * - matchHistory / challengeHistory 中的文字解说、关键事件、技能统计与全量 playerStats 拆成 MatchDetailWrite，
 *   正式赛的本方统计随后由 packAccountGame 拆为按需读取的快照；非正式挑战仅在复盘明细中保留统计；
 * - seasonHistory 中每季 380 场旧赛程拆成 SeasonFixturesWrite，内存保留积分榜/名次/冠军摘要。
 */
export function extractAccountColdData(
  game: GameState,
  getExistingDetail?: (matchId: string) => string | null,
): AccountColdExtracts {
  const matchDetails: MatchDetailWrite[] = []
  const seasonFixtures: SeasonFixturesWrite[] = []
  const ownClubId = game.world?.clubs?.find((club) => club.id === 'player')?.squadKey

  const pruned = pruneAccountMatchHistory(game)
  let mutated = pruned.mutated
  let achievementsSynced = pruned.mutated
  const ensureAchievementsSynced = () => {
    if (achievementsSynced || !game.achievements) return
    syncUnlockedAchievements(game)
    achievementsSynced = true
  }

  const extractRecords = (records: MatchRecord[] | undefined) => {
    if (!Array.isArray(records)) return
    for (let i = 0; i < records.length; i++) {
      const record = records[i]
      if (!record) continue
      const excessStats = hasExcessInlinePlayerStats(record, ownClubId)
      if (!record.detailDeferred && (hasInlineMatchDetail(record) || excessStats)) {
        ensureAchievementsSynced()
        const detail: MatchRecordDetail = {
          ...(record.commentary !== undefined ? { commentary: record.commentary } : {}),
          keyEvents: record.keyEvents ?? [],
          skillStats: record.skillStats ?? [],
          failureStats: record.failureStats ?? [],
          goalDetails: record.goalDetails ?? [],
          instructions: record.instructions ?? [],
          lineup: record.lineup,
          ...(record.decisionStats !== undefined ? { decisionStats: record.decisionStats } : {}),
          ...(Array.isArray(record.playerStats) && record.playerStats.length > 0 ? { playerStats: record.playerStats } : {}),
        }
        matchDetails.push({ matchId: record.id, detailJson: JSON.stringify(detail) })
        records[i] = slimMatchRecord(record, ownClubId)
        mutated = true
      } else if (record.detailDeferred && excessStats) {
        ensureAchievementsSynced()
        const existingRaw = getExistingDetail?.(record.id)
        let merged: Record<string, unknown> = {}
        if (existingRaw) {
          try { merged = JSON.parse(existingRaw) as Record<string, unknown> } catch { merged = {} }
        }
        merged.playerStats = record.playerStats
        matchDetails.push({ matchId: record.id, detailJson: JSON.stringify(merged) })
        records[i] = slimMatchRecord(record, ownClubId)
        mutated = true
      }
    }
  }

  extractRecords(game.matchHistory)
  extractRecords(game.challengeHistory)

  if (Array.isArray(game.seasonHistory)) {
    for (let i = 0; i < game.seasonHistory.length; i++) {
      const season = game.seasonHistory[i]
      if (!season || !Array.isArray(season.fixtures) || season.fixtures.length === 0) continue
      seasonFixtures.push({ seasonIndex: season.index, fixturesJson: JSON.stringify(season.fixtures) })
      game.seasonHistory[i] = { ...season, fixtures: [] }
      mutated = true
    }
  }

  return { matchDetails, prunedMatchIds: pruned.prunedMatchIds, seasonFixtures, mutated }
}

export function hydrateMatchRecord(summary: MatchRecord, detailJson: string | null | undefined): MatchRecord {
  if (!detailJson) return summary
  try {
    const detail = JSON.parse(detailJson) as MatchRecordDetail
    // 完整战报自带双方统计时，不用为随后会被覆盖的摘要再查一次库。
    const base = detail.playerStats && hasColdStats(summary) ? summaryWithoutStats(summary) : summary
    const full: MatchRecord = { ...base, ...detail }
    delete full.detailDeferred
    return full
  } catch {
    return summary
  }
}

export function hydrateSeasonHistoryEntry(entry: SeasonState, fixturesJson: string | null | undefined): SeasonState {
  if (!fixturesJson || (Array.isArray(entry.fixtures) && entry.fixtures.length > 0)) return entry
  try {
    return { ...entry, fixtures: JSON.parse(fixturesJson) as Fixture[] }
  } catch {
    return entry
  }
}

/** Exact, immutable snapshots. Never rebuild a saved fixture or opponent from today's live world. */
export function packAccountGame(
  game: GameState,
  compact: boolean,
  stats?: HistoryPlayerStats,
  committing: StatsRef[] = [],
  committedSlots?: ReadonlyMap<string, string>,
): { json: string; parts: AccountPart[] } {
  const reference: GameState & { __accountPartsV1?: number } = { ...game }
  delete reference.__accountPartsV1
  if (!compact || !game.shared || !Array.isArray(game.world?.divisions) || !Array.isArray(game.aiTeams)) return { json: JSON.stringify(reference), parts: [] }
  const parts: AccountPart[] = []
  const put = (slot: string, value: unknown) => {
    const isFrozen = Boolean(value && typeof value === 'object' && Object.isFrozen(value))
    const cachedHash = isFrozen ? frozenPartCache.get(value as object) : undefined
    if (cachedHash !== undefined && committedSlots?.get(slot) === cachedHash) {
      // 该账号当前槽位已在 SQLite 指向相同哈希，避免重复序列化和跨线程拷贝大 JSON。
      parts.push({ slot, hash: cachedHash, json: null })
      return
    }
    const json = JSON.stringify(value)
    const hash = cachedHash ?? createHash('sha256').update(json).digest('hex')
    if (isFrozen && cachedHash === undefined) {
      frozenPartCache.set(value as object, hash)
    }
    parts.push({ slot, hash, json })
  }
  if (stats) {
    for (const key of ['matchHistory', 'challengeHistory'] as const) {
      reference[key] = (game[key] ?? []).map((record, index) => {
        const ref = stats.ref(record)
        if (!ref) return record
        parts.push({ slot: `stats/${key}/${index}`, hash: ref.hash, json: ref.pending ?? null })
        if (ref.pending !== undefined) committing.push(ref)
        return summaryWithoutStats(record)
      })
    }
  }
  reference.aiTeams = []
  const worldCopy = { ...game.world, divisions: [] as SeasonState[] }
  if (game.world.seasonCups) {
    put('season-cups', game.world.seasonCups)
    delete worldCopy.seasonCups
  }
  if (game.world.seasonCupHistory?.length) {
    put('season-cup-history', game.world.seasonCupHistory)
    delete worldCopy.seasonCupHistory
  }
  reference.world = worldCopy
  game.aiTeams.forEach((team, index) => put(`team/${index}`, team))
  game.world.divisions.forEach((division, index) => put(`division/${index}`, division))
  if (game.reserveStars) {
    put('reserve', game.reserveStars)
    delete reference.reserveStars
  }
  const cup = game.pve?.cupSeason
  if (cup?.worldTeams) {
    for (const [id, team] of Object.entries(cup.worldTeams)) put(`cup/${id}`, team)
    reference.pve = { ...game.pve!, cupSeason: { ...cup, worldTeams: {} } }
  }
  if (game.aiClubs && Object.keys(game.aiClubs).length) {
    put('ai-clubs', game.aiClubs)
    delete reference.aiClubs
  }
  return { json: JSON.stringify({ ...reference, __accountPartsV1: parts.length }), parts }
}

export type UnpackAccountMeta = {
  /** 旧格式未把 world.seasonCups / seasonCupHistory 拆入 account_game_parts，可顺手迁移去重。 */
  hasUnsplitWorldParts: boolean
  hasInlineHistoryStats?: boolean
}

export function unpackAccountGame(
  json: string,
  parts: Iterable<{ slot: string; json: string; hash?: string }>,
  sharedPartPool?: Map<string, unknown>,
  meta?: UnpackAccountMeta,
  stats?: HistoryPlayerStats,
): GameState {
  const game = JSON.parse(json) as GameState & { __accountPartsV1?: number }
  const expected = game.__accountPartsV1
  delete game.__accountPartsV1
  const hadInlineWorldCups = Boolean(game.shared && (game.world?.seasonCups || game.world?.seasonCupHistory?.length))
  if (meta) {
    meta.hasUnsplitWorldParts = hadInlineWorldCups
    meta.hasInlineHistoryStats = [game.matchHistory, game.challengeHistory].some(list => list?.some(record => record.playerStats?.length))
  }

  const loadFrozenShared = <T extends object>(poolKey: string, part: string, hash?: string): T => {
    if (!sharedPartPool) return JSON.parse(part) as T
    const key = hash ? `${poolKey}:${hash}` : undefined
    let value = key ? sharedPartPool.get(key) as T | undefined : undefined
    if (!value) {
      value = Object.freeze(JSON.parse(part) as T)
      if (hash) {
        frozenPartCache.set(value, hash)
        if (key) sharedPartPool.set(key, value)
      }
    }
    return value
  }

  let count = 0
  let ownSeasonJson: string | null = null
  for (const { slot, json: part, hash } of parts) {
    count++
    if (slot.startsWith('stats/')) {
      const match = /^stats\/(matchHistory|challengeHistory)\/(0|[1-9]\d*)$/u.exec(slot)
      const record = match && game[match[1] as 'matchHistory' | 'challengeHistory']?.[Number(match[2])]
      if (!record || !hash) throw new Error('逐人统计引用与战报不匹配')
      if (stats) stats.bind(record, { hash })
      else record.playerStats = JSON.parse(part) // 非 compact / 离线展开工具
      continue
    }
    if (slot.startsWith('cup/') && game.pve?.cupSeason) {
      const team = loadFrozenShared<AITeam>('cup', part, hash)
      // Use an own property even if an old stored team id happens to match a prototype property.
      Object.defineProperty(game.pve.cupSeason.worldTeams, slot.slice(4), { value: team, enumerable: true, writable: true, configurable: true })
      continue
    }
    if (slot.startsWith('team/')) {
      game.aiTeams[Number(slot.slice(5))] = loadFrozenShared<AITeam>('team', part, hash)
      continue
    }
    if (slot === 'reserve') {
      game.reserveStars = loadFrozenShared<Player[]>('reserve', part, hash)
      continue
    }
    if (slot === 'season-cups' && game.world) {
      game.world.seasonCups = loadFrozenShared<SeasonCups>('season-cups', part, hash)
      continue
    }
    if (slot === 'season-cup-history' && game.world) {
      game.world.seasonCupHistory = loadFrozenShared<SeasonCups[]>('season-cup-history', part, hash)
      continue
    }
    if (slot.startsWith('division/') && game.world) {
      const idx = Number(slot.slice(9))
      const divKey = hash ? `division:${hash}` : undefined
      const cached = divKey && sharedPartPool ? sharedPartPool.get(divKey) as SeasonState | undefined : undefined
      if (cached) {
        game.world.divisions[idx] = cached
        continue
      }
      const parsed = JSON.parse(part) as SeasonState
      const isPlayerDiv = parsed.clubIds?.includes('player') || parsed.divisionId === game.world.playerDivisionId
      if (!isPlayerDiv) {
        const frozen = Object.freeze(parsed)
        if (hash) {
          frozenPartCache.set(frozen, hash)
          if (divKey) sharedPartPool?.set(divKey, frozen)
        }
        game.world.divisions[idx] = frozen
      } else if (
        game.season
        && game.season.divisionId === parsed.divisionId
        && game.season.index === parsed.index
        && game.season.round === parsed.round
        && game.season.finished === parsed.finished
        && game.season.fixtures?.length === parsed.fixtures?.length
        && (ownSeasonJson ??= JSON.stringify(game.season)) === part
      ) {
        // 本赛区与 game.season 完全一致时直接复用引用，内存不存两份本赛区赛程。
        game.world.divisions[idx] = game.season
      } else {
        game.world.divisions[idx] = parsed
      }
      continue
    }
    const value = JSON.parse(part)
    if (slot === 'ai-clubs') game.aiClubs = value as GameState['aiClubs']
    else throw new Error(`未知的账号快照字段：${slot}`)
  }
  if (expected !== count && (expected !== undefined || count !== 0)) throw new Error('账号存档共享快照不完整，请检查 SQLite 备份')
  return game
}
