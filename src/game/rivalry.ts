import type { GameState } from './types.ts'

export const RIVALRY_MIN_SEASON = 7
export const MAX_ACTIVE_RIVALRIES = 3
export const RIVALRY_MAX_TITLE_SEASONS = 8
export const RIVALRY_MAX_HISTORY_EVENTS = 80

export type RivalryHeat = 1 | 2 | 3
export type RivalryReason = 'classic' | 'title_race' | 'cup_grudge' | 'poaching'

export type RivalryTitleRaceSeason = {
  seasonIndex: number
  playerRank: number
  playerPoints: number
  opponentRank: number
  opponentPoints: number
  pointGap: number
}

export type RivalryCupElimination = {
  seasonIndex: number
  cupId: string
  round?: number | string
  leg?: 1 | 2
  fixtureId?: string
  opponentId: string
  opponentName?: string
  eventKey: string
}

export type RivalryPoachKind = 'release_clause' | 'bosman'

export type RivalryPoachEvent = {
  seasonIndex: number
  kind: RivalryPoachKind
  opponentId: string
  opponentName?: string
  playerId?: string
  playerName?: string
  eventKey: string
}

export type RivalrySeasonSnapshot = {
  seasonIndex: number
  divisionId?: string
  playerRank: number
  playerPoints: number
  top4: Array<{ teamId: string; rank: number; points: number }>
}

export type RivalryLedger = {
  version: 1
  seasonSnapshots: RivalrySeasonSnapshot[]
  cupEliminations: RivalryCupElimination[]
  poachEvents: RivalryPoachEvent[]
}

export type ClubRivalry = {
  opponentId: string
  opponentName: string
  label: string
  heat: RivalryHeat
  reason: RivalryReason
  createdSeason: number
  wins: number
  draws: number
  losses: number
  grudgeCount?: number
  /** S7: seasons in which both clubs finished top four within 6 points. */
  titleRaceSeasons?: RivalryTitleRaceSeason[]
  /** S7: official cup knockout eliminations suffered against this opponent. */
  cupEliminations?: RivalryCupElimination[]
  /** S7: release-clause / Bosman poaching events involving this opponent. */
  poachEvents?: RivalryPoachEvent[]
}

export type DerbyMatchInfo = {
  opponentId: string
  opponentName: string
  label: string
  heat: RivalryHeat
  heatLabel: string
  reason: RivalryReason
  isClassic: boolean
  homeTicketBonusRate: number
  winFanBonusRate: number
  record: { wins: number; draws: number; losses: number }
}

type ClassicDerbyDef = {
  a: { id?: string; names: string[] }
  b: { id?: string; names: string[] }
  label: string
  heat: RivalryHeat
}

export const CLASSIC_DERBY_PAIRS: readonly ClassicDerbyDef[] = [
  { a: { id: 'ai_01', names: ['皇家马德里'] }, b: { id: 'ai_06', names: ['巴塞罗那'] }, label: '西班牙国家德比', heat: 3 },
  { a: { id: 'ai_02', names: ['曼城'] }, b: { id: 'ai_04', names: ['利物浦'] }, label: '英超巅峰德比', heat: 3 },
  { a: { id: 'ai_08', names: ['阿森纳'] }, b: { id: 'ai_11', names: ['切尔西'] }, label: '伦敦德比', heat: 2 },
  { a: { id: 'ai_03', names: ['拜仁慕尼黑'] }, b: { id: 'ai_13', names: ['多特蒙德'] }, label: '德国国家德比', heat: 3 },
  { a: { id: 'ai_07', names: ['国际米兰'] }, b: { id: 'ai_12', names: ['尤文图斯'] }, label: '意大利国家德比', heat: 3 },
  { a: { id: 'ai_15', names: ['博卡青年'] }, b: { id: 'ai_16', names: ['河床'] }, label: '阿根廷超级德比', heat: 3 },
  { a: { id: 'ai_10', names: ['利雅得新月'] }, b: { id: 'ai_18', names: ['利雅得胜利'] }, label: '利雅得德比', heat: 2 },
  { a: { id: 'ai_09', names: ['弗拉门戈'] }, b: { id: 'ai_17', names: ['帕尔梅拉斯'] }, label: '巴西国家德比', heat: 2 },
  // 跨级/同城经典对决（按俱乐部名称匹配）
  { a: { names: ['国际米兰'] }, b: { names: ['AC米兰', '米兰'] }, label: '米兰德比', heat: 3 },
  { a: { names: ['曼城'] }, b: { names: ['曼联', '曼彻斯特联'] }, label: '曼市德比', heat: 3 },
  { a: { names: ['利物浦'] }, b: { names: ['曼联', '曼彻斯特联'] }, label: '双红会', heat: 3 },
  { a: { names: ['阿森纳'] }, b: { names: ['托特纳姆热刺', '热刺'] }, label: '北伦敦德比', heat: 3 },
  { a: { names: ['皇家马德里'] }, b: { names: ['马德里竞技', '马竞'] }, label: '马德里德比', heat: 3 },
  { a: { names: ['巴黎圣日耳曼'] }, b: { names: ['马赛'] }, label: '法国国家德比', heat: 2 },
  { a: { names: ['阿贾克斯'] }, b: { names: ['费耶诺德'] }, label: '荷兰国家德比', heat: 2 },
  { a: { names: ['本菲卡'] }, b: { names: ['波尔图'] }, label: '葡萄牙国家德比', heat: 2 },
]

export function isRivalryUnlocked(seasonIndex: number): boolean {
  return Number.isFinite(seasonIndex) && seasonIndex >= RIVALRY_MIN_SEASON
}

export function rivalryHeatLabel(heat: RivalryHeat): string {
  if (heat >= 3) return '世纪德比'
  if (heat === 2) return '死敌对决'
  return '宿敌之战'
}

export function rivalryReasonLabel(reason: RivalryReason): string {
  switch (reason) {
    case 'classic': return '历史经典德比'
    case 'title_race': return '争冠宿敌'
    case 'cup_grudge': return '杯赛宿怨'
    case 'poaching': return '转会挖角恩怨'
  }
}

export function derbyHomeTicketBonusRate(heat: RivalryHeat): number {
  return heat >= 3 ? 0.25 : 0.18
}

export function derbyWinFanBonusRate(_heat: RivalryHeat): number {
  return 0.4
}

export function rivalryH2HSummary(record: { wins: number; draws: number; losses: number }): string {
  return `${record.wins}胜 ${record.draws}平 ${record.losses}负`
}

type ClubRef = { id?: string; squadKey?: string; name?: string }

function matchesSide(ref: ClubRef, side: ClassicDerbyDef['a']): boolean {
  if (side.id && (ref.id === side.id || ref.squadKey === side.id)) return true
  if (ref.name) {
    const trimmed = ref.name.trim()
    if (side.names.includes(trimmed)) return true
  }
  return false
}

export function findClassicDerby(a: ClubRef, b: ClubRef): { label: string; heat: RivalryHeat } | null {
  for (const pair of CLASSIC_DERBY_PAIRS) {
    if ((matchesSide(a, pair.a) && matchesSide(b, pair.b)) || (matchesSide(a, pair.b) && matchesSide(b, pair.a))) {
      return { label: pair.label, heat: pair.heat }
    }
  }
  return null
}

function playerClubRef(game: GameState): ClubRef {
  const club = game.world?.clubs.find((c) => c.id === 'player' || c.isPlayer)
  return { id: 'player', squadKey: club?.squadKey, name: game.clubName || club?.name }
}

function opponentClubRef(game: GameState, opponentId: string): ClubRef {
  const club = game.world?.clubs.find((c) => c.id === opponentId || c.squadKey === opponentId)
  const team = game.aiTeams.find((t) => t.id === opponentId)
  return {
    id: opponentId,
    squadKey: club?.squadKey,
    name: club?.name ?? team?.name ?? opponentId,
  }
}

function canonicalTeamId(game: GameState, teamId: string): string {
  if (!teamId) return teamId
  if (teamId === 'player') return 'player'
  const club = game.world?.clubs.find((c) => c.id === teamId || c.squadKey === teamId)
  if (club) {
    if (club.id === 'player' || club.isPlayer) return 'player'
    return club.squadKey ?? club.id
  }
  return teamId
}

function resolveOpponent(game: GameState, opponentId: string): { id: string; name: string } | null {
  const canonical = canonicalTeamId(game, opponentId)
  if (!canonical || canonical === 'player') return null
  const ref = opponentClubRef(game, opponentId)
  return { id: canonical, name: ref.name ?? opponentId }
}

function findRivalryAgainst(game: GameState, opponentId: string): ClubRivalry | undefined {
  const canonical = canonicalTeamId(game, opponentId)
  const club = game.world?.clubs.find((c) => c.id === opponentId || c.squadKey === opponentId)
  const aliases = new Set([opponentId, canonical, club?.id, club?.squadKey].filter((id): id is string => !!id))
  return game.rivalries?.find((r) => aliases.has(r.opponentId))
}

function ensureRivalryLedger(game: GameState): RivalryLedger {
  return game.rivalryLedger ??= { version: 1, seasonSnapshots: [], cupEliminations: [], poachEvents: [] }
}

function upsertSeasonSnapshot(ledger: RivalryLedger, snapshot: RivalrySeasonSnapshot): void {
  const idx = ledger.seasonSnapshots.findIndex((s) => s.seasonIndex === snapshot.seasonIndex)
  if (idx >= 0) ledger.seasonSnapshots[idx] = snapshot
  else ledger.seasonSnapshots.push(snapshot)
  ledger.seasonSnapshots.sort((a, b) => a.seasonIndex - b.seasonIndex)
  if (ledger.seasonSnapshots.length > RIVALRY_MAX_TITLE_SEASONS) {
    ledger.seasonSnapshots = ledger.seasonSnapshots.slice(-RIVALRY_MAX_TITLE_SEASONS)
  }
}

function mergeTitleRaceSeasons(
  existing: RivalryTitleRaceSeason[] | undefined,
  records: RivalryTitleRaceSeason[],
): RivalryTitleRaceSeason[] {
  const bySeason = new Map<number, RivalryTitleRaceSeason>()
  for (const item of existing ?? []) bySeason.set(item.seasonIndex, item)
  for (const item of records) bySeason.set(item.seasonIndex, item)
  return [...bySeason.values()].sort((a, b) => a.seasonIndex - b.seasonIndex).slice(-RIVALRY_MAX_TITLE_SEASONS)
}

/**
 * 解析当前玩家与指定对手是否构成宿敌/德比战。
 * S7 起生效，综合已存储动态宿敌与经典历史德比。
 */
export function resolveDerbyInfo(game: GameState, opponentId: string): DerbyMatchInfo | null {
  const seasonIndex = game.world?.seasonIndex ?? game.season.index
  if (!isRivalryUnlocked(seasonIndex) || !opponentId || opponentId === 'player') return null
  if (canonicalTeamId(game, opponentId) === 'player') return null
  const me = playerClubRef(game)
  const opp = opponentClubRef(game, opponentId)
  const stored = findRivalryAgainst(game, opponentId)
  const classic = findClassicDerby(me, opp)
  if (!stored && !classic) return null
  const heat: RivalryHeat = stored && classic
    ? (Math.max(stored.heat, classic.heat) as RivalryHeat)
    : (stored?.heat ?? classic!.heat)
  const reason: RivalryReason = classic ? 'classic' : stored!.reason
  const label = classic ? classic.label : stored!.label
  return {
    opponentId: stored?.opponentId ?? opp.squadKey ?? opponentId,
    opponentName: opp.name ?? stored?.opponentName ?? opponentId,
    label,
    heat,
    heatLabel: rivalryHeatLabel(heat),
    reason,
    isClassic: Boolean(classic),
    homeTicketBonusRate: derbyHomeTicketBonusRate(heat),
    winFanBonusRate: derbyWinFanBonusRate(heat),
    record: {
      wins: stored?.wins ?? 0,
      draws: stored?.draws ?? 0,
      losses: stored?.losses ?? 0,
    },
  }
}

/**
 * 动态建立或升级宿敌关系（最多保留 MAX_ACTIVE_RIVALRIES 个）。
 */
export function registerDynamicRivalry(
  game: GameState,
  input: {
    opponentId: string
    opponentName: string
    reason: Exclude<RivalryReason, 'classic'>
    seasonIndex: number
    label?: string
  },
): ClubRivalry | null {
  if (!isRivalryUnlocked(input.seasonIndex) || !input.opponentId || input.opponentId === 'player') return null
  if (!game.rivalries) game.rivalries = []
  const existing = game.rivalries.find((r) => r.opponentId === input.opponentId)
  if (existing) {
    existing.opponentName = input.opponentName || existing.opponentName
    existing.grudgeCount = (existing.grudgeCount ?? 1) + 1
    if (existing.heat < 3) {
      existing.heat = Math.min(3, existing.heat + 1) as RivalryHeat
    }
    if (existing.reason !== 'classic') {
      existing.reason = input.reason
      if (input.label) existing.label = input.label
    }
    return existing
  }
  const defaultLabel = input.label ?? (
    input.reason === 'title_race' ? '争冠宿敌战'
      : input.reason === 'cup_grudge' ? '杯赛复仇战'
        : '转会恩怨战'
  )
  const created: ClubRivalry = {
    opponentId: input.opponentId,
    opponentName: input.opponentName,
    label: defaultLabel,
    heat: 1,
    reason: input.reason,
    createdSeason: input.seasonIndex,
    wins: 0,
    draws: 0,
    losses: 0,
    grudgeCount: 1,
  }
  if (game.rivalries.length >= MAX_ACTIVE_RIVALRIES) {
    // 优先淘汰非经典且热度最低、最早创建的宿敌
    const candidates = game.rivalries
      .map((item, idx) => ({ item, idx }))
      .filter(({ item }) => item.reason !== 'classic')
      .sort((a, b) => a.item.heat - b.item.heat || a.item.createdSeason - b.item.createdSeason)
    if (!candidates.length) return null
    game.rivalries.splice(candidates[0].idx, 1)
  }
  game.rivalries.push(created)
  return created
}

/**
 * 正式比赛结束后，若为德比/宿敌对决，更新历史交锋战绩并返回该场德比信息。
 */
export function recordRivalryMatchResult(
  game: GameState,
  opponentId: string,
  opponentName: string,
  scored: number,
  conceded: number,
): DerbyMatchInfo | null {
  const info = resolveDerbyInfo(game, opponentId)
  if (!info) return null
  const seasonIndex = game.world?.seasonIndex ?? game.season.index
  if (!game.rivalries) game.rivalries = []
  let entry = game.rivalries.find((r) => r.opponentId === info.opponentId || r.opponentId === opponentId)
  if (!entry && info.isClassic) {
    entry = {
      opponentId: info.opponentId,
      opponentName: opponentName || info.opponentName,
      label: info.label,
      heat: info.heat,
      reason: 'classic',
      createdSeason: seasonIndex,
      wins: 0,
      draws: 0,
      losses: 0,
    }
    if (game.rivalries.length < MAX_ACTIVE_RIVALRIES) {
      game.rivalries.push(entry)
    }
  }
  if (entry) {
    if (scored > conceded) entry.wins += 1
    else if (scored < conceded) entry.losses += 1
    else entry.draws += 1
    info.record = { wins: entry.wins, draws: entry.draws, losses: entry.losses }
  }
  return info
}

function canonicalTop4(game: GameState, table: Array<{ teamId: string; points: number }>): RivalrySeasonSnapshot['top4'] {
  return table.slice(0, 4).map((row, index) => ({
    teamId: canonicalTeamId(game, row.teamId),
    rank: index + 1,
    points: row.points,
  }))
}

function finalTop4ForSeason(game: GameState, seasonIndex: number): RivalrySeasonSnapshot['top4'] | undefined {
  const historyEntry = [...(game.seasonHistory ?? [])]
    .reverse()
    .find((season) => season?.index === seasonIndex && Array.isArray(season.table) && season.table.length > 0)
  if (historyEntry) return canonicalTop4(game, historyEntry.table)
  const snapshot = game.rivalryLedger?.seasonSnapshots.find((item) => item.seasonIndex === seasonIndex)
  return snapshot?.top4
}

/**
 * Both clubs must finish in the top four within six points for two consecutive seasons.
 * Do not raise the heat twice for the same season.
 */
export function evaluateSeasonEndRivalries(game: GameState): ClubRivalry[] {
  const seasonIndex = game.world?.seasonIndex ?? game.season.index
  if (!isRivalryUnlocked(seasonIndex) || !game.season.finished) return []
  const ledger = ensureRivalryLedger(game)
  const currentTop = canonicalTop4(game, game.season.table)
  const playerCurrent = currentTop.find((row) => row.teamId === 'player')
  if (!playerCurrent) return []
  upsertSeasonSnapshot(ledger, {
    seasonIndex,
    ...(game.season.divisionId ? { divisionId: game.season.divisionId } : {}),
    playerRank: playerCurrent.rank,
    playerPoints: playerCurrent.points,
    top4: currentTop,
  })

  const previousTop = finalTop4ForSeason(game, seasonIndex - 1)
  if (!previousTop?.length) return []
  const playerPrevious = previousTop.find((row) => row.teamId === 'player')
  if (!playerPrevious) return []

  const candidates = currentTop
    .filter((row) => row.teamId !== 'player' && Math.abs(row.points - playerCurrent.points) <= 6)
    .map((row) => {
      const prev = previousTop.find((item) => item.teamId === row.teamId)
      if (!prev) return null
      const prevGap = Math.abs(playerPrevious.points - prev.points)
      if (prevGap > 6) return null
      return {
        current: row,
        previous: prev,
        currentGap: Math.abs(row.points - playerCurrent.points),
        previousGap: prevGap,
      }
    })
    .filter((item): item is NonNullable<typeof item> => !!item)
    .sort((a, b) =>
      a.currentGap - b.currentGap
      || a.previousGap - b.previousGap
      || a.current.rank - b.current.rank,
    )
  if (!candidates.length) return []

  const chosen = candidates[0]
  const rawOpponentId = game.season.table.find((row) => canonicalTeamId(game, row.teamId) === chosen.current.teamId)?.teamId
  const opponent = resolveOpponent(game, rawOpponentId ?? chosen.current.teamId)
  if (!opponent) return []

  const seasonRecords: RivalryTitleRaceSeason[] = [
    {
      seasonIndex: seasonIndex - 1,
      playerRank: playerPrevious.rank,
      playerPoints: playerPrevious.points,
      opponentRank: chosen.previous.rank,
      opponentPoints: chosen.previous.points,
      pointGap: chosen.previousGap,
    },
    {
      seasonIndex,
      playerRank: playerCurrent.rank,
      playerPoints: playerCurrent.points,
      opponentRank: chosen.current.rank,
      opponentPoints: chosen.current.points,
      pointGap: chosen.currentGap,
    },
  ]

  const existing = findRivalryAgainst(game, opponent.id)
  if (existing?.titleRaceSeasons?.some((item) => item.seasonIndex === seasonIndex)) {
    return [existing]
  }
  const rival = registerDynamicRivalry(game, {
    opponentId: opponent.id,
    opponentName: opponent.name,
    reason: 'title_race',
    seasonIndex,
    label: '争冠宿敌战',
  })
  if (!rival) return []
  rival.titleRaceSeasons = mergeTitleRaceSeasons(rival.titleRaceSeasons, seasonRecords)
  return [rival]
}

export type CupEliminationInput = {
  opponentId: string
  opponentName?: string
  cupId: string
  seasonIndex?: number
  round?: number | string
  leg?: 1 | 2
  fixtureId?: string
}

function cupEliminationEventKey(record: Omit<RivalryCupElimination, 'eventKey'>): string {
  return `${record.seasonIndex}|${record.cupId}|${record.round ?? ''}|${record.leg ?? ''}|${record.fixtureId ?? ''}|${record.opponentId}`
}

/**
 * Only consecutive knockout losses against the same opponent count.
 * A replayed settlement must not raise the heat again.
 */
export function recordCupElimination(game: GameState, input: CupEliminationInput): ClubRivalry | null {
  const seasonIndex = input.seasonIndex ?? (game.world?.seasonIndex ?? game.season.index)
  if (!isRivalryUnlocked(seasonIndex) || !input.cupId || input.leg === 1) return null
  const opponent = resolveOpponent(game, input.opponentId)
  if (!opponent) return null
  const base: Omit<RivalryCupElimination, 'eventKey'> = {
    seasonIndex,
    cupId: input.cupId,
    ...(input.round !== undefined ? { round: input.round } : {}),
    ...(input.leg !== undefined ? { leg: input.leg } : {}),
    ...(input.fixtureId ? { fixtureId: input.fixtureId } : {}),
    opponentId: opponent.id,
    opponentName: input.opponentName || opponent.name,
  }
  const eventKey = cupEliminationEventKey(base)
  const ledger = ensureRivalryLedger(game)
  const duplicate = ledger.cupEliminations.find((item) => item.eventKey === eventKey)
  if (duplicate) return findRivalryAgainst(game, opponent.id) ?? null
  const record: RivalryCupElimination = { ...base, eventKey }
  ledger.cupEliminations.push(record)
  if (ledger.cupEliminations.length > RIVALRY_MAX_HISTORY_EVENTS) {
    ledger.cupEliminations = ledger.cupEliminations.slice(-RIVALRY_MAX_HISTORY_EVENTS)
  }
  const events = ledger.cupEliminations
  const last = events[events.length - 1]
  const previous = events[events.length - 2]
  if (!last || !previous || last.opponentId !== previous.opponentId) return null
  const rival = registerDynamicRivalry(game, {
    opponentId: opponent.id,
    opponentName: opponent.name,
    reason: 'cup_grudge',
    seasonIndex,
    label: '杯赛复仇战',
  })
  if (rival) {
    rival.cupEliminations = events.filter(item => item.opponentId === opponent.id)
  }
  return rival
}

export type PoachingRivalryInput = {
  opponentId: string
  opponentName?: string
  kind: RivalryPoachKind
  playerId?: string
  playerName?: string
  seasonIndex?: number
  /** Only a main/first-team player triggers a grudge; defaults to true when unspecified. */
  wasStarter?: boolean
}

function poachEventKey(record: Omit<RivalryPoachEvent, 'eventKey'>): string {
  return `${record.seasonIndex}|${record.kind}|${record.opponentId}|${record.playerId ?? record.playerName ?? 'player'}`
}

/**
 * Track a starter lost to a release clause or a Bosman move.
 * Record each departure once.
 */
export function recordPoachingRivalry(game: GameState, input: PoachingRivalryInput): ClubRivalry | null {
  const seasonIndex = input.seasonIndex ?? (game.world?.seasonIndex ?? game.season.index)
  if (!isRivalryUnlocked(seasonIndex)) return null
  if (input.wasStarter === false) return null
  const opponent = resolveOpponent(game, input.opponentId)
  if (!opponent) return null
  const base: Omit<RivalryPoachEvent, 'eventKey'> = {
    seasonIndex,
    kind: input.kind,
    opponentId: opponent.id,
    ...(input.opponentName || opponent.name ? { opponentName: input.opponentName || opponent.name } : {}),
    ...(input.playerId ? { playerId: input.playerId } : {}),
    ...(input.playerName ? { playerName: input.playerName } : {}),
  }
  const eventKey = poachEventKey(base)
  const ledger = ensureRivalryLedger(game)
  if (ledger.poachEvents.some((item) => item.eventKey === eventKey)) {
    return findRivalryAgainst(game, opponent.id) ?? null
  }
  const record: RivalryPoachEvent = { ...base, eventKey }
  ledger.poachEvents.push(record)
  if (ledger.poachEvents.length > RIVALRY_MAX_HISTORY_EVENTS) {
    ledger.poachEvents = ledger.poachEvents.slice(-RIVALRY_MAX_HISTORY_EVENTS)
  }
  const label = input.kind === 'bosman' ? '免签挖角之仇' : '违约金挖角之仇'
  const rival = registerDynamicRivalry(game, {
    opponentId: opponent.id,
    opponentName: opponent.name,
    reason: 'poaching',
    seasonIndex,
    label,
  })
  if (!rival) return null
  rival.poachEvents = ledger.poachEvents.filter(item => item.opponentId === opponent.id)
  return rival
}

export function recordReleaseClausePoaching(
  game: GameState,
  input: Omit<PoachingRivalryInput, 'kind'>,
): ClubRivalry | null {
  return recordPoachingRivalry(game, { ...input, kind: 'release_clause' })
}

export function recordBosmanPoaching(
  game: GameState,
  input: Omit<PoachingRivalryInput, 'kind'>,
): ClubRivalry | null {
  return recordPoachingRivalry(game, { ...input, kind: 'bosman' })
}
