/**
 * 俱乐部名人堂 & 退役球衣号码（S6 纯荣誉系统，不提供任何比赛属性或训练加成）。
 *
 * 入选门槛（仅统计效力本俱乐部期间的正式赛事：联赛 + 正式赛季杯赛，满足其一即可入选）：
 * 1. 百场功勋：正式赛出场 >= 100 场
 * 2. 锋线传奇：正式赛进球 + 助攻 >= 80
 * 3. 铜墙铁壁：门将正式赛零封 >= 45 场
 * 4. 冠军功臣：随本俱乐部夺得 >= 2 座正式赛事冠军 且 正式赛出场 >= 60 场
 *
 * 退役球衣号码规则：
 * - 现役球员达标即可收录进名人堂，但仅在退役或离队后方可封存其球衣号码；
 * - 每家俱乐部最多封存 5 个退役号码，且不能与当前一线队在穿号码冲突；
 * - 支持教练手动「解封传承」，让新核心重新披挂传奇号码（解封不影响名人堂席位）。
 */
import { caOf } from './ca.ts'
import { DETAILED_TO_POSITION, isDetailedPosition, mainDetailedPosition } from './detailed-positions.ts'
import { isOfficialPlayerStatRecord, matchKeeperConceded } from './player-stats.ts'
import { displayCA } from './rating.ts'
import { PLAYER_TEAM_ID } from './season.ts'
import { isShirtNumber } from './shirt-numbers.ts'
import type {
  CareerSeason,
  ClubHallOfFame,
  DetailedPosition,
  GameState,
  HallOfFameArchivedCareer,
  HallOfFameCandidate,
  HallOfFameEntry,
  HallOfFameStats,
  HallOfFameStatus,
  MatchRecord,
  Player,
  PlayerMatchStats,
  Position,
  PublicClubHallOfFame,
  RetiredShirtNumber,
} from './types.ts'
import type { SeasonCup } from './season-cups.ts'

export const HOF_MIN_APPS = 100
export const HOF_MIN_GOAL_CONTRIBUTIONS = 80
export const HOF_MIN_CLEAN_SHEETS = 45
export const HOF_MIN_TITLES = 2
export const HOF_MIN_TITLE_APPS = 60
export const MAX_RETIRED_NUMBERS = 5
export const HOF_TRIBUTE_MAX_LEN = 40
export const HOF_NOTE_MAX_LEN = 32

export type HallOfFameEligibility = {
  eligible: boolean
  reasons: string[]
  /** 距离最近一项门槛的进度（0–1），用于展示现役潜在传奇的冲刺进度。 */
  closestProgress: number
  /** 最近一项门槛的可读进度文案（如「78 / 100 场」）。 */
  progressLabel: string
}

export type HallOfFameCandidateView = {
  playerId: string
  name: string
  enName?: string
  position: Position
  detailedPosition?: DetailedPosition
  shirtNumber: number
  fromSeason: number
  toSeason: number
  peakCa: number
  stats: HallOfFameStats
  status: HallOfFameStatus
  eligibility: HallOfFameEligibility
}

export type HallOfFameOverview = {
  entries: HallOfFameEntry[]
  retiredNumbers: RetiredShirtNumber[]
  /** 已达标、等待教练收录进名人堂的球员（含现役与已退役/离队）。 */
  eligibleCandidates: HallOfFameCandidateView[]
  /** 现役尚未达标但已接近门槛的潜在传奇（按进度降序，最多 8 人）。 */
  nearLegends: HallOfFameCandidateView[]
}

const VALID_POSITIONS = new Set<Position>(['GK', 'CB', 'W', 'CM', 'ST'])

function normalizePosition(raw?: DetailedPosition | Position): { position: Position; detailed?: DetailedPosition } {
  if (!raw) return { position: 'CM' }
  if (isDetailedPosition(raw)) {
    return { position: DETAILED_TO_POSITION[raw], detailed: raw }
  }
  if (VALID_POSITIONS.has(raw as Position)) {
    return { position: raw as Position }
  }
  return { position: 'CM' }
}

function ownClubIds(game: Pick<GameState, 'world'>): Set<string> {
  const ids = new Set<string>([PLAYER_TEAM_ID])
  for (const club of game.world?.clubs ?? []) {
    if (club.id === PLAYER_TEAM_ID || club.isPlayer) {
      ids.add(club.id)
      if (club.squadKey) ids.add(club.squadKey)
    }
  }
  return ids
}

function sourcePlayerIdOf(stats: PlayerMatchStats): string {
  if (stats.sourceId) return stats.sourceId
  const colon = stats.playerId.indexOf(':')
  return colon >= 0 ? stats.playerId.slice(colon + 1) : stats.playerId
}

function resolvedCupWinnerId(cup: Pick<SeasonCup, 'championId' | 'rounds'>): string | undefined {
  if (cup.championId) return cup.championId
  const lastRound = cup.rounds.at(-1)
  if (lastRound?.fixtures.length === 1 && lastRound.fixtures[0].played) {
    return lastRound.fixtures[0].winnerId
  }
  return undefined
}

function playerMainPosition(player: Player): Position {
  const detailed = mainDetailedPosition(player)
  if (detailed) return DETAILED_TO_POSITION[detailed]
  let best: Position = 'CM'
  let max = -1
  for (const pos of ['GK', 'CB', 'W', 'CM', 'ST'] as const) {
    const val = player.positions[pos] ?? 0
    if (val > max) {
      max = val
      best = pos
    }
  }
  return best
}

type ClubCareerAgg = {
  seasons: Record<number, CareerSeason>
  playerId: string
  name: string
  apps: number
  goals: number
  assists: number
  cleanSheets: number
  saves: number
  fromSeason: number
  toSeason: number
  lastNumber?: number
  lastNumberAt?: number
  lastNumberSeason?: number
  wornNumbers: Set<number>
  posCounts: Map<Position, number>
  detailedCounts: Map<DetailedPosition, number>
  leagueSeasons: Set<number>
  officialSeasons: Set<number>
  cupSeasons: Set<string>
}

function seedAggsFromArchived(
  archivedCareer: Record<string, HallOfFameArchivedCareer> | undefined,
  byPlayer: Map<string, ClubCareerAgg>,
  recordedCupKeys: Set<string>,
): void {
  if (!archivedCareer) return
  for (const [playerId, row] of Object.entries(archivedCareer)) {
    if (!row || !(row.apps > 0)) continue
    const posCounts = new Map<Position, number>()
    if (VALID_POSITIONS.has(row.position)) posCounts.set(row.position, row.apps)
    const detailedCounts = new Map<DetailedPosition, number>()
    if (row.detailedPosition && isDetailedPosition(row.detailedPosition)) {
      detailedCounts.set(row.detailedPosition, row.apps)
    }
    const wornNumbers = new Set<number>()
    for (const num of row.wornNumbers ?? []) {
      if (isShirtNumber(num)) wornNumbers.add(num)
    }
    if (isShirtNumber(row.lastNumber)) wornNumbers.add(row.lastNumber)
    const cupSeasons = new Set<string>(row.cupSeasons ?? [])
    for (const key of cupSeasons) recordedCupKeys.add(key)
    byPlayer.set(playerId, {
      seasons: Object.fromEntries(Object.entries(row.seasons ?? {}).map(([key, year]) => [key, { ...year }])),
      playerId,
      name: row.name || playerId,
      apps: row.apps,
      goals: row.goals,
      assists: row.assists,
      cleanSheets: row.cleanSheets,
      saves: row.saves,
      fromSeason: row.fromSeason || 1,
      toSeason: row.toSeason || 1,
      lastNumber: isShirtNumber(row.lastNumber) ? row.lastNumber : undefined,
      lastNumberAt: row.lastNumberAt,
      lastNumberSeason: row.lastNumberSeason ?? row.toSeason,
      wornNumbers,
      posCounts,
      detailedCounts,
      leagueSeasons: new Set<number>(row.leagueSeasons ?? []),
      officialSeasons: new Set<number>(row.officialSeasons ?? []),
      cupSeasons,
    })
  }
}

function foldOfficialRecords(
  ownIds: Set<string>,
  records: readonly MatchRecord[],
  byPlayer: Map<string, ClubCareerAgg>,
  recordedCupKeys: Set<string>,
): number {
  const seenRecords = new Set<string>()
  let foldedRows = 0
  for (const record of records) {
    if (!isOfficialPlayerStatRecord(record)) continue
    if (record.id && seenRecords.has(record.id)) continue
    const ownSide: 'home' | 'away' | null = ownIds.has(record.homeId)
      ? 'home'
      : ownIds.has(record.awayId)
        ? 'away'
        : null
    if (!ownSide) continue
    if (record.id) seenRecords.add(record.id)

    const seasonIndex = record.seasonIndex ?? 1
    const cupKey = !record.isLeague && record.mode === 'cup' && record.cupId
      ? `${seasonIndex}:${record.cupId}`
      : undefined
    if (cupKey && (record.playerStats?.length ?? 0) > 0) recordedCupKeys.add(cupKey)

    for (const stats of record.playerStats ?? []) {
      if (stats.side !== ownSide) continue
      if (!(stats.minutes > 0)) continue
      const playerId = sourcePlayerIdOf(stats)
      if (!playerId) continue

      let agg = byPlayer.get(playerId)
      if (!agg) {
        agg = {
          seasons: {},
          playerId,
          name: stats.name || playerId,
          apps: 0,
          goals: 0,
          assists: 0,
          cleanSheets: 0,
          saves: 0,
          fromSeason: seasonIndex,
          toSeason: seasonIndex,
          wornNumbers: new Set<number>(),
          posCounts: new Map<Position, number>(),
          detailedCounts: new Map<DetailedPosition, number>(),
          leagueSeasons: new Set<number>(),
          officialSeasons: new Set<number>(),
          cupSeasons: new Set<string>(),
        }
        byPlayer.set(playerId, agg)
      }

      if (stats.name) agg.name = stats.name
      agg.apps += 1
      agg.goals += Math.max(0, stats.goals || 0)
      agg.assists += Math.max(0, stats.assists || 0)
      if (typeof stats.saves === 'number' && Number.isFinite(stats.saves) && stats.saves > 0) {
        agg.saves += stats.saves
      }
      const { cleanSheet } = matchKeeperConceded(record, stats)
      const { position, detailed } = normalizePosition(stats.position)
      const year = agg.seasons[seasonIndex] ??= { apps: 0, minutes: 0, goals: 0, assists: 0, cleanSheets: 0 }
      year.apps++
      year.minutes += stats.minutes
      year.goals += Math.max(0, stats.goals || 0)
      year.assists += Math.max(0, stats.assists || 0)
      if (cleanSheet && position === 'GK') {
        agg.cleanSheets += 1
        year.cleanSheets++
      }
      if (seasonIndex < agg.fromSeason) agg.fromSeason = seasonIndex
      if (seasonIndex > agg.toSeason) agg.toSeason = seasonIndex
      if (isShirtNumber(stats.number)) {
        const at = record.createdAt ?? 0
        if (seasonIndex > (agg.lastNumberSeason ?? 0)
          || (seasonIndex === agg.lastNumberSeason && (at > (agg.lastNumberAt ?? -1)
            || (at === agg.lastNumberAt && stats.number > (agg.lastNumber ?? 0))))) {
          agg.lastNumber = stats.number
          agg.lastNumberSeason = seasonIndex
          agg.lastNumberAt = at
        }
        agg.wornNumbers.add(stats.number)
      }
      if (stats.position) {
        agg.posCounts.set(position, (agg.posCounts.get(position) ?? 0) + 1)
        if (detailed) agg.detailedCounts.set(detailed, (agg.detailedCounts.get(detailed) ?? 0) + 1)
      }
      agg.officialSeasons.add(seasonIndex)
      if (record.isLeague) agg.leagueSeasons.add(seasonIndex)
      if (cupKey) agg.cupSeasons.add(cupKey)
      foldedRows += 1
    }
  }
  return foldedRows
}

/**
 * 联机战报超期/超量裁剪（pruneAccountMatchHistory）前，将被永久移除的正式赛战报累加至
 * game.hallOfFame.archivedCareer，避免 60 场战报保留上限导致跨赛季百场/80造球/45零封无法累计。
 */
export function archivePrunedMatchRecordsForHallOfFame(
  game: GameState,
  prunedRecords: readonly MatchRecord[],
): boolean {
  if (!prunedRecords.length) return false
  const ownIds = ownClubIds(game)
  const byPlayer = new Map<string, ClubCareerAgg>()
  const recordedCupKeys = new Set<string>()
  seedAggsFromArchived(game.hallOfFame?.archivedCareer, byPlayer, recordedCupKeys)
  const foldedRows = foldOfficialRecords(ownIds, prunedRecords, byPlayer, recordedCupKeys)
  if (foldedRows === 0) return false

  const store = (game.hallOfFame ??= { entries: [], retiredNumbers: [] })
  const nextArchived: Record<string, HallOfFameArchivedCareer> = {}
  for (const [playerId, agg] of byPlayer) {
    const detailed = dominantDetailedPosition(agg.detailedCounts)
    nextArchived[playerId] = {
      seasons: agg.seasons,
      name: agg.name,
      position: dominantPosition(agg.posCounts, 'CM'),
      ...(detailed ? { detailedPosition: detailed } : {}),
      ...(isShirtNumber(agg.lastNumber) ? { lastNumber: agg.lastNumber } : {}),
      lastNumberAt: agg.lastNumberAt,
      lastNumberSeason: agg.lastNumberSeason,
      ...(agg.wornNumbers.size > 0 ? { wornNumbers: [...agg.wornNumbers].sort((a, b) => a - b) } : {}),
      fromSeason: agg.fromSeason,
      toSeason: agg.toSeason,
      apps: agg.apps,
      goals: agg.goals,
      assists: agg.assists,
      cleanSheets: agg.cleanSheets,
      saves: agg.saves,
      leagueSeasons: [...agg.leagueSeasons].sort((a, b) => a - b),
      officialSeasons: [...agg.officialSeasons].sort((a, b) => a - b),
      cupSeasons: [...agg.cupSeasons].sort(),
    }
  }
  store.archivedCareer = nextArchived
  return true
}

function collectClubOfficialAggs(game: GameState): {
  byPlayer: Map<string, ClubCareerAgg>
  recordedCupKeys: Set<string>
  leagueTitleSeasons: Set<number>
  cupTitles: { seasonIndex: number; cupId: string }[]
} {
  const ownIds = ownClubIds(game)
  const byPlayer = new Map<string, ClubCareerAgg>()
  const recordedCupKeys = new Set<string>()
  seedAggsFromArchived(game.hallOfFame?.archivedCareer, byPlayer, recordedCupKeys)
  foldOfficialRecords(ownIds, [...(game.matchHistory ?? []), ...(game.challengeHistory ?? [])], byPlayer, recordedCupKeys)

  // 统计本俱乐部官方赛事冠军（联赛 + 正式赛季杯赛）
  const leagueTitleSeasons = new Set<number>()
  const seasons = [...(game.seasonHistory ?? []), ...(game.season?.finished ? [game.season] : [])]
  for (const season of seasons) {
    if (season.champion && ownIds.has(season.champion)) {
      leagueTitleSeasons.add(season.index)
    }
  }

  const cupTitleKeys = new Set<string>()
  const cupTitles: { seasonIndex: number; cupId: string }[] = []
  const addCupTitle = (seasonIndex: number, cupId: string) => {
    if (!Number.isInteger(seasonIndex) || seasonIndex <= 0) return
    if (!cupId.startsWith('season-') || cupId === 'season-event-classic-national') return
    const key = `${seasonIndex}:${cupId}`
    if (cupTitleKeys.has(key)) return
    cupTitleKeys.add(key)
    cupTitles.push({ seasonIndex, cupId })
  }
  for (const trophy of game.pve?.trophies ?? []) {
    addCupTitle(trophy.seasonIndex, trophy.cupId)
  }
  for (const sc of [...(game.world?.seasonCupHistory ?? []), ...(game.world?.seasonCups ? [game.world.seasonCups] : [])]) {
    if (!sc || !Number.isInteger(sc.seasonIndex)) continue
    for (const cup of sc.cups ?? []) {
      const winner = resolvedCupWinnerId(cup)
      if (winner && ownIds.has(winner)) {
        addCupTitle(sc.seasonIndex, `season-${cup.id}`)
      }
    }
  }

  return { byPlayer, recordedCupKeys, leagueTitleSeasons, cupTitles }
}

function titlesForAgg(
  agg: ClubCareerAgg | undefined,
  recordedCupKeys: Set<string>,
  leagueTitleSeasons: Set<number>,
  cupTitles: { seasonIndex: number; cupId: string }[],
): number {
  if (!agg) return 0
  let titles = 0
  for (const seasonIndex of leagueTitleSeasons) {
    if (agg.leagueSeasons.has(seasonIndex)) titles += 1
  }
  for (const { seasonIndex, cupId } of cupTitles) {
    const key = `${seasonIndex}:${cupId}`
    if (agg.cupSeasons.has(key) || (!recordedCupKeys.has(key) && agg.officialSeasons.has(seasonIndex))) {
      titles += 1
    }
  }
  return titles
}

function dominantPosition(posCounts: Map<Position, number>, fallback: Position = 'CM'): Position {
  let best = fallback
  let max = 0
  for (const [pos, count] of posCounts) {
    if (count > max) {
      max = count
      best = pos
    }
  }
  return best
}

function dominantDetailedPosition(detailedCounts: Map<DetailedPosition, number>): DetailedPosition | undefined {
  let best: DetailedPosition | undefined
  let max = 0
  for (const [pos, count] of detailedCounts) {
    if (count > max) {
      max = count
      best = pos
    }
  }
  return best
}

function peakCaForPlayer(game: GameState, playerId: string, activePlayer?: Player, floorCa = 0): number {
  let peak = floorCa
  if (activePlayer) {
    peak = Math.max(peak, displayCA(caOf(activePlayer.attrs, activePlayer.positions.GK > 0)))
  }
  for (const card of game.cards ?? []) {
    if (card.playerId !== playerId) continue
    peak = Math.max(peak, displayCA(caOf(card.attrs, card.positions.GK > 0)))
  }
  return Math.round(peak)
}

function mergeStats(a: HallOfFameStats, b?: HallOfFameStats): HallOfFameStats {
  if (!b) return { ...a }
  return {
    apps: Math.max(a.apps, b.apps),
    goals: Math.max(a.goals, b.goals),
    assists: Math.max(a.assists, b.assists),
    cleanSheets: Math.max(a.cleanSheets, b.cleanSheets),
    saves: Math.max(a.saves, b.saves),
    titles: Math.max(a.titles, b.titles),
  }
}

export function evaluateHallOfFameEligibility(stats: HallOfFameStats, isGk: boolean): HallOfFameEligibility {
  const reasons: string[] = []
  const goalContrib = stats.goals + stats.assists

  if (stats.apps >= HOF_MIN_APPS) reasons.push('百场功勋')
  if (goalContrib >= HOF_MIN_GOAL_CONTRIBUTIONS) reasons.push('锋线传奇')
  if (isGk && stats.cleanSheets >= HOF_MIN_CLEAN_SHEETS) reasons.push('铜墙铁壁')
  if (stats.titles >= HOF_MIN_TITLES && stats.apps >= HOF_MIN_TITLE_APPS) reasons.push('冠军功臣')

  const tracks: { ratio: number; label: string }[] = [
    { ratio: stats.apps / HOF_MIN_APPS, label: `出场 ${stats.apps}/${HOF_MIN_APPS} 场` },
  ]
  if (isGk) {
    tracks.push({ ratio: stats.cleanSheets / HOF_MIN_CLEAN_SHEETS, label: `零封 ${stats.cleanSheets}/${HOF_MIN_CLEAN_SHEETS} 场` })
  } else {
    tracks.push({ ratio: goalContrib / HOF_MIN_GOAL_CONTRIBUTIONS, label: `造球 ${goalContrib}/${HOF_MIN_GOAL_CONTRIBUTIONS}` })
  }
  if (stats.titles > 0) {
    const titleRatio = Math.min(stats.titles / HOF_MIN_TITLES, stats.apps / HOF_MIN_TITLE_APPS)
    tracks.push({
      ratio: titleRatio,
      label: `冠军 ${stats.titles}/${HOF_MIN_TITLES} · ${stats.apps}/${HOF_MIN_TITLE_APPS} 场`,
    })
  }
  tracks.sort((a, b) => b.ratio - a.ratio)
  const best = tracks[0]

  return {
    eligible: reasons.length > 0,
    reasons,
    closestProgress: Math.min(1, Math.max(0, best.ratio)),
    progressLabel: reasons.length > 0 ? reasons.join(' · ') : best.label,
  }
}

/** 俱乐部当前封存的退役号码集合。 */
export function retiredNumberSet(game?: Pick<GameState, 'hallOfFame'> | null): Set<number> {
  const set = new Set<number>()
  for (const item of game?.hallOfFame?.retiredNumbers ?? []) {
    if (isShirtNumber(item.number)) set.add(item.number)
  }
  return set
}

/** 查询某个号码是否已被俱乐部封存。 */
export function retiredNumberOwner(game: Pick<GameState, 'hallOfFame'> | undefined, number: number): RetiredShirtNumber | undefined {
  return game?.hallOfFame?.retiredNumbers.find((item) => item.number === number)
}

/** 计算球员在俱乐部正式赛中的名人堂数据快照（不修改 game）。 */
function buildCandidateView(
  game: GameState,
  playerId: string,
  agg: ClubCareerAgg | undefined,
  recordedCupKeys: Set<string>,
  leagueTitleSeasons: Set<number>,
  cupTitles: { seasonIndex: number; cupId: string }[],
  activePlayer?: Player,
  archived?: HallOfFameCandidate,
): HallOfFameCandidateView {
  const liveStats: HallOfFameStats = {
    apps: agg?.apps ?? 0,
    goals: agg?.goals ?? 0,
    assists: agg?.assists ?? 0,
    cleanSheets: agg?.cleanSheets ?? 0,
    saves: agg?.saves ?? 0,
    titles: titlesForAgg(agg, recordedCupKeys, leagueTitleSeasons, cupTitles),
  }
  const stats = mergeStats(liveStats, archived?.stats)
  const position: Position = activePlayer
    ? playerMainPosition(activePlayer)
    : archived?.position ?? dominantPosition(agg?.posCounts ?? new Map(), 'CM')
  const detailedPosition: DetailedPosition | undefined = activePlayer
    ? mainDetailedPosition(activePlayer)
    : archived?.detailedPosition ?? dominantDetailedPosition(agg?.detailedCounts ?? new Map())
  const isGk = activePlayer
    ? (playerMainPosition(activePlayer) === 'GK' || activePlayer.positions.GK >= 75)
    : position === 'GK'
  const currentSeason = game.season?.index ?? 1
  const fromSeason = Math.min(
    agg?.fromSeason ?? currentSeason,
    archived?.fromSeason ?? currentSeason,
  )
  const toSeason = activePlayer
    ? Math.max(currentSeason, agg?.toSeason ?? currentSeason)
    : Math.max(agg?.toSeason ?? 1, archived?.toSeason ?? 1)
  const shirtNumber = activePlayer && isShirtNumber(activePlayer.number)
    ? activePlayer.number
    : archived && isShirtNumber(archived.shirtNumber)
      ? archived.shirtNumber
      : agg?.lastNumber ?? 0
  const peakCa = peakCaForPlayer(game, playerId, activePlayer, archived?.peakCa ?? 0)
  const status: HallOfFameStatus = activePlayer ? 'active' : archived?.status ?? 'departed'
  const eligibility = evaluateHallOfFameEligibility(stats, isGk)

  return {
    playerId,
    name: activePlayer?.name ?? archived?.name ?? agg?.name ?? playerId,
    enName: activePlayer?.enName ?? archived?.enName,
    position,
    detailedPosition,
    shirtNumber,
    fromSeason,
    toSeason,
    peakCa,
    stats,
    status,
    eligibility,
  }
}

/** 汇总名人堂页面完整视图（已入选名宿、退役号码墙、待收录候选、现役冲刺进度）。 */
export function collectHallOfFameOverview(game: GameState): HallOfFameOverview {
  const { byPlayer, recordedCupKeys, leagueTitleSeasons, cupTitles } = collectClubOfficialAggs(game)
  const rosterMap = new Map(game.roster.map((p) => [p.id, p]))
  const hof = game.hallOfFame
  const inductedIds = new Set<string>()

  // 刷新已入选成员的展示数据（现役成员实时刷新数据与赛季跨度；已离队则同步 status）
  const entries: HallOfFameEntry[] = (hof?.entries ?? []).map((entry) => {
    inductedIds.add(entry.playerId)
    const active = rosterMap.get(entry.playerId)
    const agg = byPlayer.get(entry.playerId)
    const liveStats: HallOfFameStats = {
      apps: agg?.apps ?? 0,
      goals: agg?.goals ?? 0,
      assists: agg?.assists ?? 0,
      cleanSheets: agg?.cleanSheets ?? 0,
      saves: agg?.saves ?? 0,
      titles: titlesForAgg(agg, recordedCupKeys, leagueTitleSeasons, cupTitles),
    }
    const merged = mergeStats(liveStats, entry.stats)
    const isGk = active ? (playerMainPosition(active) === 'GK' || active.positions.GK >= 75) : entry.position === 'GK'
    const evalRes = evaluateHallOfFameEligibility(merged, isGk)
    const reasons = evalRes.reasons.length > 0 ? evalRes.reasons : entry.reasons
    const status: HallOfFameStatus = active
      ? 'active'
      : entry.status === 'retired'
        ? 'retired'
        : 'departed'
    const currentSeason = game.season?.index ?? entry.toSeason
    return {
      ...entry,
      name: active?.name ?? entry.name,
      enName: active?.enName ?? entry.enName,
      shirtNumber: active && isShirtNumber(active.number) ? active.number : entry.shirtNumber,
      toSeason: active ? Math.max(entry.toSeason, currentSeason) : entry.toSeason,
      peakCa: peakCaForPlayer(game, entry.playerId, active, entry.peakCa),
      stats: merged,
      reasons,
      status,
    }
  })

  const archivedMap = new Map((hof?.candidates ?? []).map((c) => [c.playerId, c]))
  const candidateIds = new Set<string>()
  for (const p of game.roster) candidateIds.add(p.id)
  for (const c of hof?.candidates ?? []) candidateIds.add(c.playerId)
  for (const id of byPlayer.keys()) candidateIds.add(id)

  const eligibleCandidates: HallOfFameCandidateView[] = []
  const nearLegends: HallOfFameCandidateView[] = []

  for (const playerId of candidateIds) {
    if (inductedIds.has(playerId)) continue
    const active = rosterMap.get(playerId)
    const archived = archivedMap.get(playerId)
    const agg = byPlayer.get(playerId)
    const view = buildCandidateView(game, playerId, agg, recordedCupKeys, leagueTitleSeasons, cupTitles, active, archived)
    if (view.eligibility.eligible) {
      eligibleCandidates.push(view)
    } else if (active && view.stats.apps >= 10) {
      nearLegends.push(view)
    }
  }

  eligibleCandidates.sort((a, b) =>
    (b.stats.apps - a.stats.apps)
    || ((b.stats.goals + b.stats.assists) - (a.stats.goals + a.stats.assists))
    || (b.peakCa - a.peakCa),
  )
  nearLegends.sort((a, b) =>
    (b.eligibility.closestProgress - a.eligibility.closestProgress)
    || (b.stats.apps - a.stats.apps),
  )

  return {
    entries,
    retiredNumbers: [...(hof?.retiredNumbers ?? [])].sort((a, b) => a.number - b.number),
    eligibleCandidates,
    nearLegends: nearLegends.slice(0, 8),
  }
}

/** 离队或在本队退役时，归档合资格传奇或刷新已入选名宿的最终状态。 */
export function archiveDepartingLegend(
  game: GameState,
  player: Player,
  status: 'retired' | 'departed',
  now = Date.now(),
): void {
  const { byPlayer, recordedCupKeys, leagueTitleSeasons, cupTitles } = collectClubOfficialAggs(game)
  const agg = byPlayer.get(player.id)
  const hof = game.hallOfFame
  const existingEntry = hof?.entries.find((e) => e.playerId === player.id)
  const existingCandidate = hof?.candidates?.find((c) => c.playerId === player.id)

  const view = buildCandidateView(game, player.id, agg, recordedCupKeys, leagueTitleSeasons, cupTitles, player, existingCandidate)
  const currentSeason = game.season?.index ?? 1

  if (status === 'retired' && currentSeason >= 6) {
    const history = game.hallOfFame ??= { entries: [], retiredNumbers: [] }
    const retirees = history.retirees ??= []
    const homeIds = ownClubIds(game)
    const last = game.matchHistory.filter(m => m.isLeague && m.seasonIndex === currentSeason && homeIds.has(m.homeId))
      .sort((a, b) => (b.round ?? 0) - (a.round ?? 0) || b.createdAt - a.createdAt)[0]
    const minutes = last?.playerStats?.find(p => p.side === 'home' && sourcePlayerIdOf(p) === player.id)?.minutes
    if (!retirees.some(p => p.playerId === player.id)) retirees.unshift({
      playerId: player.id, name: player.name, position: view.position, number: view.shirtNumber,
      season: currentSeason, stats: view.stats,
      ...(last && minutes ? { farewell: { round: last.round ?? 0, opponent: last.awayName, scored: last.score.home,
        conceded: last.score.away, minutes } } : {}),
    })
  }

  if (existingEntry) {
    existingEntry.status = status
    existingEntry.toSeason = Math.max(existingEntry.toSeason, currentSeason)
    existingEntry.shirtNumber = isShirtNumber(player.number) ? player.number : existingEntry.shirtNumber
    existingEntry.peakCa = Math.max(existingEntry.peakCa, view.peakCa)
    existingEntry.stats = mergeStats(view.stats, existingEntry.stats)
    if (view.eligibility.reasons.length > 0) existingEntry.reasons = view.eligibility.reasons
    return
  }

  if (!view.eligibility.eligible) return

  const store = (game.hallOfFame ??= { entries: [], retiredNumbers: [] })
  const candidates = (store.candidates ??= [])
  const snapshot: HallOfFameCandidate = {
    playerId: player.id,
    name: player.name,
    enName: player.enName,
    position: playerMainPosition(player),
    detailedPosition: mainDetailedPosition(player),
    shirtNumber: isShirtNumber(player.number) ? player.number : view.shirtNumber,
    fromSeason: view.fromSeason,
    toSeason: Math.max(view.toSeason, currentSeason),
    peakCa: view.peakCa,
    stats: view.stats,
    reasons: view.eligibility.reasons,
    status,
    archivedAt: now,
  }
  const idx = candidates.findIndex((c) => c.playerId === player.id)
  if (idx >= 0) candidates[idx] = snapshot
  else candidates.push(snapshot)
}

function sanitizeText(raw: unknown, maxLen: number): string | undefined {
  if (typeof raw !== 'string') return undefined
  const trimmed = raw.replace(/\s+/g, ' ').trim().slice(0, maxLen)
  return trimmed.length > 0 ? trimmed : undefined
}

/** 将合资格传奇收录进俱乐部名人堂（现役达标亦可收录）。 */
export function inductHallOfFame(
  game: GameState,
  input: { playerId: string; tribute?: string; now?: number },
): { ok: true; entry: HallOfFameEntry } | { ok: false; error: string } {
  const playerId = typeof input.playerId === 'string' ? input.playerId.trim() : ''
  if (!playerId) return { ok: false, error: '请选择要收录的球员' }

  const store = (game.hallOfFame ??= { entries: [], retiredNumbers: [] })
  if (store.entries.some((e) => e.playerId === playerId)) {
    return { ok: false, error: '该球员已在俱乐部名人堂中' }
  }

  const overview = collectHallOfFameOverview(game)
  const candidate = overview.eligibleCandidates.find((c) => c.playerId === playerId)
  if (!candidate) {
    return { ok: false, error: '该球员尚未达到俱乐部名人堂入选门槛' }
  }

  const tribute = sanitizeText(input.tribute, HOF_TRIBUTE_MAX_LEN)
  const now = input.now ?? Date.now()
  const entry: HallOfFameEntry = {
    playerId: candidate.playerId,
    name: candidate.name,
    ...(candidate.enName ? { enName: candidate.enName } : {}),
    position: candidate.position,
    ...(candidate.detailedPosition ? { detailedPosition: candidate.detailedPosition } : {}),
    shirtNumber: candidate.shirtNumber,
    fromSeason: candidate.fromSeason,
    toSeason: candidate.toSeason,
    peakCa: candidate.peakCa,
    stats: candidate.stats,
    reasons: candidate.eligibility.reasons,
    ...(tribute ? { tribute } : {}),
    status: candidate.status,
    inductedAt: now,
    inductedSeason: game.season?.index ?? 1,
  }
  store.entries.push(entry)
  if (store.candidates) {
    store.candidates = store.candidates.filter((c) => c.playerId !== playerId)
  }
  return { ok: true, entry }
}

/** 封存名人堂传奇的退役球衣号码（仅限已退役或已离队的名人堂成员，最多 5 个）。 */
export function retireShirtNumber(
  game: GameState,
  input: { playerId: string; number?: number; note?: string; now?: number },
): { ok: true; retired: RetiredShirtNumber } | { ok: false; error: string } {
  const playerId = typeof input.playerId === 'string' ? input.playerId.trim() : ''
  if (!playerId) return { ok: false, error: '请选择要封存号码的名宿' }

  const store = game.hallOfFame
  const entry = store?.entries.find((e) => e.playerId === playerId)
  if (!entry) return { ok: false, error: '请先将该球员收录进俱乐部名人堂，再封存其球衣号码' }

  // 现役球员暂不可封存球衣号码
  const stillInRoster = game.roster.some((p) => p.id === playerId)
  if (stillInRoster) {
    return { ok: false, error: `${entry.name}仍在俱乐部一线队效力，待其退役或离队后方可封存球衣号码` }
  }
  // 若该名宿已离队但记录仍标 active，顺带修正为 departed
  if (entry.status === 'active') entry.status = 'departed'

  if (store!.retiredNumbers.some((item) => item.playerId === playerId)) {
    return { ok: false, error: `${entry.name}的球衣号码已在封存名单中` }
  }
  if (store!.retiredNumbers.length >= MAX_RETIRED_NUMBERS) {
    return { ok: false, error: `俱乐部最多封存 ${MAX_RETIRED_NUMBERS} 个退役号码，如需封存新号码请先解封传承已有号码` }
  }

  const targetNum = input.number !== undefined ? input.number : entry.shirtNumber
  if (!isShirtNumber(targetNum)) {
    return { ok: false, error: '球衣号码必须是 0–99 的整数' }
  }

  // 若指定了不同于代表号码的数字，需验证该名宿确实在正式赛中穿过该号码
  if (targetNum !== entry.shirtNumber) {
    const { byPlayer } = collectClubOfficialAggs(game)
    const agg = byPlayer.get(playerId)
    if (!agg?.wornNumbers.has(targetNum)) {
      return { ok: false, error: `${entry.name}在俱乐部正式赛中未穿过 #${targetNum} 号球衣` }
    }
  }

  const existingOwner = store!.retiredNumbers.find((item) => item.number === targetNum)
  if (existingOwner) {
    return { ok: false, error: `#${targetNum} 号球衣已为名宿 ${existingOwner.playerName} 封存` }
  }

  const currentWearer = game.roster.find((p) => p.number === targetNum)
  if (currentWearer) {
    return { ok: false, error: `当前一线队球员 ${currentWearer.name} 正身穿 #${targetNum} 号球衣，请先在「球衣号码」中为其更换号码后再封存` }
  }

  const note = sanitizeText(input.note, HOF_NOTE_MAX_LEN)
  const retired: RetiredShirtNumber = {
    number: targetNum,
    playerId: entry.playerId,
    playerName: entry.name,
    ...(entry.enName ? { enName: entry.enName } : {}),
    position: entry.position,
    retiredAt: input.now ?? Date.now(),
    retiredSeason: game.season?.index ?? 1,
    ...(note ? { note } : {}),
  }
  store!.retiredNumbers.push(retired)
  store!.retiredNumbers.sort((a, b) => a.number - b.number)
  return { ok: true, retired }
}

/** 解封退役球衣号码，允许后辈球员传承披挂（不影响名宿在名人堂中的席位）。 */
export function unretireShirtNumber(
  game: GameState,
  number: number,
): { ok: true; released: RetiredShirtNumber } | { ok: false; error: string } {
  if (!isShirtNumber(number)) return { ok: false, error: '球衣号码无效' }
  const store = game.hallOfFame
  if (!store) return { ok: false, error: `#${number} 号球衣尚未封存` }
  const idx = store.retiredNumbers.findIndex((item) => item.number === number)
  if (idx < 0) return { ok: false, error: `#${number} 号球衣尚未封存` }
  const [released] = store.retiredNumbers.splice(idx, 1)
  if (game.season.index >= 6) {
    const log = store.succession ??= []
    log.unshift({ number, legend: released.playerName, season: game.season.index })
  }
  return { ok: true, released }
}

export function clubCareer(game: GameState, playerId: string) {
  const { byPlayer, recordedCupKeys, leagueTitleSeasons, cupTitles } = collectClubOfficialAggs(game)
  const agg = byPlayer.get(playerId)
  const active = game.roster.find(p => p.id === playerId)
  const view = buildCandidateView(game, playerId, agg, recordedCupKeys, leagueTitleSeasons, cupTitles, active,
    game.hallOfFame?.candidates?.find(p => p.playerId === playerId))
  const years = Object.entries(agg?.seasons ?? {}).map(([key, year]) => {
    const index = Number(key)
    return { ...year, index, champion: !!agg?.leagueSeasons.has(index) && leagueTitleSeasons.has(index) }
  }).sort((a, b) => b.index - a.index)
  return { ...view, years, numbers: [...(agg?.wornNumbers ?? [])].sort((a, b) => a - b) }
}

/** 生成对外公开展示的名人堂与退役球衣数据（不包含私有候选缓存）。 */
export function publicHallOfFameOf(game?: GameState | null): PublicClubHallOfFame | undefined {
  if (!game?.hallOfFame) return undefined
  const { entries, retiredNumbers } = game.hallOfFame
  if (entries.length === 0 && retiredNumbers.length === 0) return undefined
  const rosterIds = new Set(game.roster.map((p) => p.id))
  const needsLiveRefresh = entries.some((e) => e.status === 'active' || rosterIds.has(e.playerId))
  if (!needsLiveRefresh) {
    return {
      entries: entries.map((e) => ({ ...e, stats: { ...e.stats }, reasons: [...e.reasons] })),
      retiredNumbers: [...retiredNumbers].sort((a, b) => a.number - b.number).map((r) => ({ ...r })),
    }
  }
  const overview = collectHallOfFameOverview(game)
  return {
    entries: overview.entries,
    retiredNumbers: overview.retiredNumbers,
  }
}

/** 联机常规存档保存（PUT /api/game）时保留服务端权威的名人堂与退役号码账本，防止客户端篡改。 */
export function preserveHallOfFame(previous: Pick<GameState, 'hallOfFame'>, incoming: Pick<GameState, 'hallOfFame'>): boolean {
  const prevJson = JSON.stringify(previous.hallOfFame ?? null)
  const nextJson = JSON.stringify(incoming.hallOfFame ?? null)
  if (prevJson === nextJson) return false
  incoming.hallOfFame = previous.hallOfFame ? structuredClone(previous.hallOfFame) : undefined
  return true
}
