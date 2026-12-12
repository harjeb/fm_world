import { BEIJING_OFFSET_MS, beijingDayIndex } from './calendar.ts'
import { FORMATION_LIST, FORMATIONS, type FormationSlot } from './data/formations.ts'
import { performanceRating } from './match/performance.ts'
import { LEAGUE_REALTIME_MS } from './match/time.ts'
import { derivedRng } from './rng.ts'
import { seasonRoundKickoff } from './season-cups.ts'
import type {
  AITeam,
  DailyBestXIEntry,
  DailyBestXISet,
  DailyMatchPlayerPerf,
  DailySlotRole,
  DetailedPosition,
  DetailedPositionTable,
  ElevenFormationId,
  Fixture,
  Player,
  PlayerMatchStats,
  Position,
  PositionTable,
  SeasonState,
  TierDailyBestXI,
  TierId,
  WorldState,
} from './types.ts'

const DAY_MS = 24 * 60 * 60 * 1000
const HOUR_MS = 60 * 60 * 1000
const MINUTE_MS = 60 * 1000
const SETTLE_HOUR_BJT = 22
/** 每日最佳阵容公布时间（北京时间）：每天 22:30 统一公布。 */
export const DAILY_BEST_XI_PUBLISH_HOUR_BJ = 22
export const DAILY_BEST_XI_PUBLISH_MINUTE_BJ = 30
export const DAILY_BEST_XI_PUBLISH_LABEL = `${String(DAILY_BEST_XI_PUBLISH_HOUR_BJ).padStart(2, '0')}:${String(DAILY_BEST_XI_PUBLISH_MINUTE_BJ).padStart(2, '0')}`
const MAX_CANDIDATE_POOL = 54
export const DAILY_BEST_XI_VERSION = 3

/** 当日评选最低出场门槛：全天多轮时要求至少 2 场且满 150 分钟，防止单场偶发高分刷榜。 */
export function dailyMinimumThresholds(roundCount: number): { minAppearances: number; minMinutes: number } {
  if (roundCount >= 4) return { minAppearances: 2, minMinutes: 150 }
  if (roundCount === 3) return { minAppearances: 2, minMinutes: 120 }
  if (roundCount === 2) return { minAppearances: 1, minMinutes: 75 }
  return { minAppearances: 1, minMinutes: 45 }
}

export const WORLD_TIERS: readonly TierId[] = ['champions', 'division1', 'division2']

const ALL_SLOT_ROLES: readonly DailySlotRole[] = ['GK', 'CB', 'FB', 'CM', 'WING', 'ST']

/** 阵型偏好顺序：总评相同时优先展示现代均衡阵型。 */
const PREFERRED_FORMATIONS: readonly ElevenFormationId[] = FORMATION_LIST.map((f) => f.id as ElevenFormationId)

const LEFT_DETAILED = new Set<DetailedPosition>(['LB', 'LMF', 'LWF'])
const RIGHT_DETAILED = new Set<DetailedPosition>(['RB', 'RMF', 'RWF'])
const FB_DETAILED = new Set<DetailedPosition>(['LB', 'RB'])
const WING_DETAILED = new Set<DetailedPosition>(['LMF', 'RMF', 'LWF', 'RWF'])
const CM_DETAILED = new Set<DetailedPosition>(['DMF', 'CMF', 'AMF'])
const ST_DETAILED = new Set<DetailedPosition>(['CF', 'SS'])

export function beijingDayStartMs(dayIndex: number): number {
  return dayIndex * DAY_MS - BEIJING_OFFSET_MS
}

export function beijingDay22KickoffMs(dayIndex: number): number {
  return beijingDayStartMs(dayIndex) + SETTLE_HOUR_BJT * HOUR_MS
}

/** 北京时间当日每日最佳阵容公布时刻：22:30。 */
export function beijingDaySettleAtMs(dayIndex: number): number {
  return beijingDayStartMs(dayIndex) + DAILY_BEST_XI_PUBLISH_HOUR_BJ * HOUR_MS + DAILY_BEST_XI_PUBLISH_MINUTE_BJ * MINUTE_MS
}

export function beijingDateLabel(dayIndex: number): string {
  const shiftedMs = beijingDayStartMs(dayIndex) + BEIJING_OFFSET_MS
  return new Date(shiftedMs).toISOString().slice(0, 10)
}

export function fixtureKickoffMs(
  division: SeasonState,
  fixture: Pick<Fixture, 'round' | 'kickoffAt'>,
): number {
  return Number.isFinite(fixture.kickoffAt) ? fixture.kickoffAt! : seasonRoundKickoff(division, fixture.round)
}

function effectiveGameTime(at: number, shift?: number): number {
  return at + (shift ?? 0)
}

function fixtureGameKickoff(
  division: SeasonState,
  fixture: Pick<Fixture, 'round' | 'kickoffAt'>,
  worldShift?: number,
): number {
  const shift = division.clockShift ?? worldShift ?? 0
  return effectiveGameTime(fixtureKickoffMs(division, fixture), shift)
}

/**
 * 找到某个联赛级别最新一个「已过当日 22:30 公布节点并结算完毕」的北京自然日。
 * - 联机模式在当天 22:30 之前（或末轮比赛尚在直播窗口内未公布）绝不提前切到当天，继续展示上一已结算日；
 * - 若该级别在某一天已经打完整个赛季且末轮早于 22:00，则在末轮赛果公布后直接结算该日最终名单。
 */
export function findLatestSettledBeijingDay(
  world: WorldState,
  tier: TierId,
  now: number,
  options: { checkRealtime?: boolean } = {},
): { dayIndex: number; rounds: number[]; settledAt: number } | null {
  const tierDivisions = world.divisions.filter(
    (division) => division.tier === tier && division.index === world.seasonIndex,
  )
  if (!tierDivisions.length) return null

  const worldShift = world.clockShift ?? 0
  const effectiveNow = effectiveGameTime(now, worldShift)
  const currentDay = beijingDayIndex(effectiveNow)
  const tierFinished = tierDivisions.every(
    (division) => division.fixtures.length > 0 && division.fixtures.every((fixture) => fixture.played && !!fixture.score),
  )

  type DayBucket = {
    dayIndex: number
    allPlayed: boolean
    anyPlayed: boolean
    has22Round: boolean
    maxKickoff: number
    rounds: Set<number>
  }

  const byDay = new Map<number, DayBucket>()
  for (const division of tierDivisions) {
    for (const fixture of division.fixtures) {
      const kickoffGame = fixtureGameKickoff(division, fixture, worldShift)
      const dayIndex = beijingDayIndex(kickoffGame)
      if (dayIndex > currentDay) continue
      let bucket = byDay.get(dayIndex)
      if (!bucket) {
        bucket = {
          dayIndex,
          allPlayed: true,
          anyPlayed: false,
          has22Round: false,
          maxKickoff: -Infinity,
          rounds: new Set<number>(),
        }
        byDay.set(dayIndex, bucket)
      }
      if (fixture.played && fixture.score) {
        bucket.anyPlayed = true
      } else {
        bucket.allPlayed = false
      }
      if (kickoffGame >= beijingDay22KickoffMs(dayIndex)) bucket.has22Round = true
      if (kickoffGame > bucket.maxKickoff) bucket.maxKickoff = kickoffGame
      bucket.rounds.add(fixture.round)
    }
  }

  const sortedDays = [...byDay.values()].sort((a, b) => b.dayIndex - a.dayIndex)
  for (const bucket of sortedDays) {
    if (!bucket.anyPlayed || !bucket.allPlayed) continue
    if (options.checkRealtime && bucket.maxKickoff + LEAGUE_REALTIME_MS > effectiveNow) continue
    const settleAt = beijingDaySettleAtMs(bucket.dayIndex)
    const pastSettleWindow = effectiveNow >= settleAt
    const isFinalSeasonDay = tierFinished && bucket.dayIndex === sortedDays[0]?.dayIndex
    if (options.checkRealtime) {
      // 联机模式严格等到当日 22:30 公布；仅当赛季末轮早于 22:00 已提前完赛时，允许该日末轮赛果公布后直接定稿。
      const earlyFinalSeasonDay = isFinalSeasonDay && !bucket.has22Round
      if (!pastSettleWindow && !earlyFinalSeasonDay) continue
    } else {
      if (!bucket.has22Round && !pastSettleWindow && !isFinalSeasonDay) continue
    }

    const rounds = [...bucket.rounds].sort((a, b) => a - b)
    const settledAt = options.checkRealtime
      ? (isFinalSeasonDay && !bucket.has22Round && !pastSettleWindow
        ? bucket.maxKickoff + LEAGUE_REALTIME_MS
        : Math.max(bucket.maxKickoff + LEAGUE_REALTIME_MS, settleAt))
      : (bucket.has22Round
        ? Math.max(bucket.maxKickoff, beijingDay22KickoffMs(bucket.dayIndex))
        : Math.max(bucket.maxKickoff, settleAt))
    return { dayIndex: bucket.dayIndex, rounds, settledAt }
  }

  return null
}

function slotSideFromId(slotId: string): 'left' | 'center' | 'right' {
  if (slotId === 'lb' || slotId === 'lwb' || slotId === 'lm' || slotId === 'lw') return 'left'
  if (slotId === 'rb' || slotId === 'rwb' || slotId === 'rm' || slotId === 'rw') return 'right'
  return 'center'
}

export function slotRoleOfSlot(slot: Pick<FormationSlot, 'position' | 'x'>): DailySlotRole {
  if (slot.position === 'GK') return 'GK'
  if (slot.position === 'CB') return 'CB'
  if (slot.position === 'CM') return 'CM'
  if (slot.position === 'ST') return 'ST'
  return slot.x < 0.45 ? 'FB' : 'WING'
}

function primaryPositionOfTable(positions: PositionTable): Position {
  let best: Position = 'CM'
  let bestScore = -1
  for (const pos of ['GK', 'CB', 'W', 'CM', 'ST'] as const) {
    const score = positions[pos] ?? 0
    if (score > bestScore) {
      bestScore = score
      best = pos
    }
  }
  return best
}

function primaryDetailedOfPlayer(
  detailed: DetailedPositionTable | undefined,
  explicit?: DetailedPosition,
): DetailedPosition | undefined {
  if (explicit) return explicit
  if (!detailed) return undefined
  let bestKey: DetailedPosition | undefined
  let bestVal = -1
  for (const [key, val] of Object.entries(detailed) as [DetailedPosition, number | undefined][]) {
    if (typeof val === 'number' && val > bestVal) {
      bestVal = val
      bestKey = key
    }
  }
  return bestVal > 0 ? bestKey : undefined
}

function preferredSideFromProfile(
  detailed: DetailedPositionTable | undefined,
  foot: 'L' | 'R' | 'B' | undefined,
  playedSide?: 'left' | 'center' | 'right',
): 'left' | 'center' | 'right' {
  if (playedSide === 'left' || playedSide === 'right') return playedSide
  const bestKey = primaryDetailedOfPlayer(detailed)
  if (bestKey && (detailed?.[bestKey] ?? 0) >= 50) {
    if (LEFT_DETAILED.has(bestKey)) return 'left'
    if (RIGHT_DETAILED.has(bestKey)) return 'right'
    return 'center'
  }
  if (foot === 'L') return 'left'
  if (foot === 'R') return 'right'
  return 'center'
}

function sourcePlayerIdOf(stat: Pick<PlayerMatchStats, 'playerId' | 'sourceId' | 'side'>): string {
  if (stat.sourceId) return stat.sourceId
  const prefix = `${stat.side}:`
  return stat.playerId.startsWith(prefix) ? stat.playerId.slice(prefix.length) : stat.playerId
}

export type DailyBestXITeamSnapshot = Pick<AITeam, 'id' | 'name' | 'color' | 'formationId' | 'lineup'> & {
  players: readonly Pick<Player, 'id' | 'name' | 'positions' | 'detailedPositions' | 'positionProfile' | 'foot'>[]
}

export function extractMatchPerfs(params: {
  tier: TierId
  divisionId: string
  round: number
  dayIndex: number
  homeTeam: DailyBestXITeamSnapshot
  awayTeam: DailyBestXITeamSnapshot
  score?: { home: number; away: number }
  playerStats: readonly PlayerMatchStats[]
}): DailyMatchPlayerPerf[] {
  const buildLookup = (team: DailyBestXITeamSnapshot) => {
    const formation = FORMATIONS[team.lineup?.formationId ?? team.formationId]
    const starterSlotByPlayer = new Map<string, FormationSlot>()
    for (const starter of team.lineup?.starters ?? []) {
      const slot = formation?.slots.find((item) => item.id === starter.slotId)
      if (slot) starterSlotByPlayer.set(starter.playerId, slot)
    }
    const playerById = new Map(team.players.map((player) => [player.id, player]))
    return { team, starterSlotByPlayer, playerById }
  }

  const homeInfo = buildLookup(params.homeTeam)
  const awayInfo = buildLookup(params.awayTeam)
  const out: DailyMatchPlayerPerf[] = []

  for (const stat of params.playerStats) {
    if (!Number.isFinite(stat.minutes) || stat.minutes <= 0) continue
    const playerId = sourcePlayerIdOf(stat)
    const info = stat.side === 'home' ? homeInfo : awayInfo
    const rosterPlayer = info.playerById.get(playerId)
    const slot = info.starterSlotByPlayer.get(playerId)
    const naturalPositions: PositionTable = rosterPlayer?.positions
      ? { ...rosterPlayer.positions }
      : slot
        ? {
            GK: slot.position === 'GK' ? 100 : 0,
            CB: slot.position === 'CB' ? 100 : 20,
            W: slot.position === 'W' ? 100 : 20,
            CM: slot.position === 'CM' ? 100 : 20,
            ST: slot.position === 'ST' ? 100 : 20,
          }
        : { GK: 0, CB: 40, W: 40, CM: 60, ST: 40 }
    const primaryDetailed = primaryDetailedOfPlayer(
      rosterPlayer?.detailedPositions,
      rosterPlayer?.positionProfile?.primary,
    )
    const playedPosition = slot?.position ?? primaryPositionOfTable(naturalPositions)
    const playedRole: DailySlotRole = slot
      ? slotRoleOfSlot(slot)
      : playedPosition === 'W'
        ? (primaryDetailed && FB_DETAILED.has(primaryDetailed) ? 'FB' : 'WING')
        : playedPosition
    const teamGoalsConceded = params.score ? (stat.side === 'home' ? params.score.away : params.score.home) : undefined
    const teamGoalsScored = params.score ? (stat.side === 'home' ? params.score.home : params.score.away) : undefined
    // 统一按最新分位置公式即时计算（兼容重算旧版已落盘战报），旧不完整战报才回退 stat.rating。
    const computedRating = performanceRating(stat, {
      role: playedRole,
      ...(teamGoalsConceded !== undefined ? { teamGoalsConceded } : {}),
      ...(teamGoalsScored !== undefined ? { teamGoalsScored } : {}),
    })
    const rating = computedRating ?? stat.rating
    if (rating === undefined || !Number.isFinite(rating)) continue
    const preferredSide = preferredSideFromProfile(
      rosterPlayer?.detailedPositions,
      rosterPlayer?.foot,
      slot ? slotSideFromId(slot.id) : undefined,
    )
    const conceded = playedRole === 'GK'
      ? (typeof stat.goalsConceded === 'number' && Number.isFinite(stat.goalsConceded) ? stat.goalsConceded : (teamGoalsConceded ?? 0))
      : (teamGoalsConceded ?? stat.goalsConceded ?? 0)
    const cleanSheet = stat.minutes >= 60 && teamGoalsConceded !== undefined
      ? (playedRole === 'GK' ? conceded === 0 : teamGoalsConceded === 0)
      : false
    out.push({
      tier: params.tier,
      divisionId: params.divisionId,
      round: params.round,
      dayIndex: params.dayIndex,
      playerId,
      playerName: rosterPlayer?.name ?? stat.name,
      clubId: info.team.id,
      clubName: info.team.name,
      clubColor: info.team.color,
      playedPosition,
      playedRole,
      ...(primaryDetailed ? { primaryDetailed } : {}),
      preferredSide,
      naturalPositions,
      ...(rosterPlayer?.detailedPositions ? { detailedPositions: { ...rosterPlayer.detailedPositions } } : {}),
      rating,
      minutes: stat.minutes,
      goals: stat.goals ?? 0,
      assists: stat.assists ?? 0,
      saves: stat.saves ?? 0,
      goalsConceded: conceded,
      cleanSheet,
      tackles: stat.tackles ?? 0,
      interceptions: stat.interceptions ?? 0,
    })
  }
  return out
}

type AggregatedCandidate = {
  playerId: string
  playerName: string
  clubId: string
  clubName: string
  clubColor: string
  playedRole: DailySlotRole
  primaryDetailed?: DetailedPosition
  naturalRoles: Set<DailySlotRole>
  playedMatchingNatural: Set<DailySlotRole>
  preferredSide: 'left' | 'center' | 'right'
  naturalPositions: PositionTable
  detailedPositions?: DetailedPositionTable
  exactRating: number
  rating: number
  appearances: number
  minutes: number
  goals: number
  assists: number
  saves: number
  goalsConceded: number
  cleanSheets: number
  tackles: number
  interceptions: number
  isPrimaryGk: boolean
  meetsMinMinutes: boolean
}

function roleFromPerf(perf: DailyMatchPlayerPerf): DailySlotRole {
  if (perf.playedRole) return perf.playedRole
  if (perf.playedPosition === 'W') {
    const det = perf.primaryDetailed ?? primaryDetailedOfPlayer(perf.detailedPositions)
    if (det && FB_DETAILED.has(det)) return 'FB'
    return perf.preferredSide === 'center' ? 'WING' : 'WING'
  }
  return perf.playedPosition
}

/**
 * 计算球员自然擅长的位置角色（仅把真实主位置与同等主修位置纳入），
 * 防止 96 分前锋凭 `W: 69` / `CB: 49` 之类副熟练度挤占边后卫或中卫名额。
 */
function inferNaturalRoles(
  nat: PositionTable,
  detailed: DetailedPositionTable | undefined,
  primaryDetailed: DetailedPosition | undefined,
  playedRole: DailySlotRole,
): Set<DailySlotRole> {
  const roles = new Set<DailySlotRole>()
  const maxOutfield = Math.max(nat.CB, nat.W, nat.CM, nat.ST)
  if (nat.GK >= 70 && nat.GK >= maxOutfield) {
    roles.add('GK')
    return roles
  }
  if (maxOutfield <= 0) return roles

  const effPrimary = primaryDetailed ?? primaryDetailedOfPlayer(detailed)
  const fbMax = detailed ? Math.max(detailed.LB ?? 0, detailed.RB ?? 0) : 0
  const wingMax = detailed ? Math.max(detailed.LMF ?? 0, detailed.RMF ?? 0, detailed.LWF ?? 0, detailed.RWF ?? 0) : 0
  const threshold = Math.max(75, maxOutfield - 8)

  if (effPrimary === 'CB' && nat.CB >= threshold) roles.add('CB')
  else if (effPrimary && FB_DETAILED.has(effPrimary) && nat.W >= threshold) roles.add('FB')
  else if (effPrimary && CM_DETAILED.has(effPrimary) && nat.CM >= threshold) roles.add('CM')
  else if (effPrimary && WING_DETAILED.has(effPrimary) && nat.W >= threshold) roles.add('WING')
  else if (effPrimary && ST_DETAILED.has(effPrimary) && nat.ST >= threshold) roles.add('ST')

  // 若球员在多位置都有 75+ 且接近最高位置熟练度（如天然双能卫/边前卫或影锋），允许兼容多个本职角色
  if (nat.CB >= threshold) roles.add('CB')
  if (nat.CM >= threshold) roles.add('CM')
  if (nat.ST >= threshold) roles.add('ST')
  if (nat.W >= threshold) {
    if (detailed) {
      if (fbMax >= 75 && fbMax >= wingMax - 5) roles.add('FB')
      if (wingMax >= 75 && wingMax >= fbMax - 5) roles.add('WING')
      if (fbMax < 75 && wingMax < 75) roles.add(playedRole === 'FB' ? 'FB' : 'WING')
    } else {
      roles.add(playedRole === 'FB' ? 'FB' : 'WING')
    }
  }
  return roles
}

function aggregateTierCandidates(perfs: readonly DailyMatchPlayerPerf[], roundCount: number): {
  primary: AggregatedCandidate[]
  all: AggregatedCandidate[]
  minAppearances: number
  minMinutes: number
} {
  type Acc = {
    playerId: string
    playerName: string
    clubId: string
    clubName: string
    clubColor: string
    latestRound: number
    roleMinutes: Record<DailySlotRole, number>
    primaryDetailed?: DetailedPosition
    preferredSide: 'left' | 'center' | 'right'
    naturalPositions: PositionTable
    detailedPositions?: DetailedPositionTable
    ratingWeightedSum: number
    minutes: number
    appearances: number
    goals: number
    assists: number
    saves: number
    goalsConceded: number
    cleanSheets: number
    tackles: number
    interceptions: number
  }

  const byPlayer = new Map<string, Acc>()
  for (const perf of perfs) {
    if (!(perf.minutes > 0) || !Number.isFinite(perf.rating)) continue
    let acc = byPlayer.get(perf.playerId)
    if (!acc) {
      acc = {
        playerId: perf.playerId,
        playerName: perf.playerName,
        clubId: perf.clubId,
        clubName: perf.clubName,
        clubColor: perf.clubColor,
        latestRound: perf.round,
        roleMinutes: { GK: 0, CB: 0, FB: 0, CM: 0, WING: 0, ST: 0 },
        primaryDetailed: perf.primaryDetailed,
        preferredSide: perf.preferredSide,
        naturalPositions: { ...perf.naturalPositions },
        detailedPositions: perf.detailedPositions ? { ...perf.detailedPositions } : undefined,
        ratingWeightedSum: 0,
        minutes: 0,
        appearances: 0,
        goals: 0,
        assists: 0,
        saves: 0,
        goalsConceded: 0,
        cleanSheets: 0,
        tackles: 0,
        interceptions: 0,
      }
      byPlayer.set(perf.playerId, acc)
    } else if (perf.round >= acc.latestRound) {
      acc.latestRound = perf.round
      acc.clubId = perf.clubId
      acc.clubName = perf.clubName
      acc.clubColor = perf.clubColor
      acc.playerName = perf.playerName
      if (perf.primaryDetailed) acc.primaryDetailed = perf.primaryDetailed
    }
    acc.roleMinutes[roleFromPerf(perf)] += perf.minutes
    acc.ratingWeightedSum += perf.rating * perf.minutes
    acc.minutes += perf.minutes
    acc.appearances += 1
    acc.goals += perf.goals
    acc.assists += perf.assists
    acc.saves += perf.saves
    acc.goalsConceded += perf.goalsConceded
    if (perf.cleanSheet) acc.cleanSheets += 1
    acc.tackles += perf.tackles ?? 0
    acc.interceptions += perf.interceptions ?? 0
  }

  const { minAppearances, minMinutes } = dailyMinimumThresholds(roundCount)
  const all: AggregatedCandidate[] = []
  for (const acc of byPlayer.values()) {
    const exactRating = acc.ratingWeightedSum / Math.max(1, acc.minutes)
    const roundedRating = Math.round(Math.max(1, Math.min(10, exactRating)) * 10) / 10
    let playedRole: DailySlotRole = 'CM'
    let topRoleMin = -1
    for (const role of ALL_SLOT_ROLES) {
      if (acc.roleMinutes[role] > topRoleMin) {
        topRoleMin = acc.roleMinutes[role]
        playedRole = role
      }
    }
    const maxOutfieldNat = Math.max(
      acc.naturalPositions.CB,
      acc.naturalPositions.W,
      acc.naturalPositions.CM,
      acc.naturalPositions.ST,
    )
    const isPrimaryGk = acc.naturalPositions.GK >= 70 && acc.naturalPositions.GK >= maxOutfieldNat
    const naturalRoles = inferNaturalRoles(acc.naturalPositions, acc.detailedPositions, acc.primaryDetailed, playedRole)

    // 当天确实打过某个位置且该位置本身较熟练（例如边锋客串或内切边锋），作为二档补充资格
    const playedMatchingNatural = new Set<DailySlotRole>()
    if (!isPrimaryGk) {
      const total = Math.max(1, acc.minutes)
      if (acc.roleMinutes.CB / total >= 0.4 && acc.naturalPositions.CB >= 70) playedMatchingNatural.add('CB')
      if (acc.roleMinutes.CM / total >= 0.4 && acc.naturalPositions.CM >= 70) playedMatchingNatural.add('CM')
      if (acc.roleMinutes.ST / total >= 0.4 && acc.naturalPositions.ST >= 70) playedMatchingNatural.add('ST')
      if (acc.roleMinutes.FB / total >= 0.4 && acc.naturalPositions.W >= 70) {
        const fbDet = acc.detailedPositions ? Math.max(acc.detailedPositions.LB ?? 0, acc.detailedPositions.RB ?? 0) : 75
        if (fbDet >= 70) playedMatchingNatural.add('FB')
      }
      if (acc.roleMinutes.WING / total >= 0.4 && acc.naturalPositions.W >= 70) {
        const wDet = acc.detailedPositions ? Math.max(acc.detailedPositions.LMF ?? 0, acc.detailedPositions.RMF ?? 0, acc.detailedPositions.LWF ?? 0, acc.detailedPositions.RWF ?? 0) : 75
        if (wDet >= 70) playedMatchingNatural.add('WING')
      }
    }

    const totalMinutes = Math.round(acc.minutes)
    all.push({
      playerId: acc.playerId,
      playerName: acc.playerName,
      clubId: acc.clubId,
      clubName: acc.clubName,
      clubColor: acc.clubColor,
      playedRole,
      primaryDetailed: acc.primaryDetailed,
      naturalRoles,
      playedMatchingNatural,
      preferredSide: preferredSideFromProfile(acc.detailedPositions, undefined, acc.preferredSide),
      naturalPositions: acc.naturalPositions,
      detailedPositions: acc.detailedPositions,
      exactRating,
      rating: roundedRating,
      appearances: acc.appearances,
      minutes: totalMinutes,
      goals: acc.goals,
      assists: acc.assists,
      saves: acc.saves,
      goalsConceded: acc.goalsConceded,
      cleanSheets: acc.cleanSheets,
      tackles: acc.tackles,
      interceptions: acc.interceptions,
      isPrimaryGk,
      meetsMinMinutes: acc.appearances >= minAppearances && totalMinutes >= minMinutes,
    })
  }

  const compare = (a: AggregatedCandidate, b: AggregatedCandidate) =>
    Number(b.meetsMinMinutes) - Number(a.meetsMinMinutes) ||
    b.exactRating - a.exactRating ||
    (b.goals + b.assists + b.cleanSheets) - (a.goals + a.assists + a.cleanSheets) ||
    b.goals - a.goals ||
    b.minutes - a.minutes ||
    a.playerName.localeCompare(b.playerName, 'zh-CN') ||
    a.playerId.localeCompare(b.playerId, 'en')

  all.sort(compare)
  // 达到最低出场场次与时长门槛的球员优先进入主选池，屏蔽单场/短时替补刷分。
  const primary = all.filter((cand) => cand.meetsMinMinutes)
  return { primary, all, minAppearances, minMinutes }
}

function buildCandidatePool(primary: readonly AggregatedCandidate[], all: readonly AggregatedCandidate[]): AggregatedCandidate[] {
  const pickedIds = new Set<string>()
  const pool: AggregatedCandidate[] = []
  const roleLimit = (role: DailySlotRole) => (role === 'GK' ? 4 : 8)

  for (const role of ALL_SLOT_ROLES) {
    let count = 0
    for (const cand of primary) {
      if (!cand.naturalRoles.has(role) && !cand.playedMatchingNatural.has(role)) continue
      if (!pickedIds.has(cand.playerId)) {
        pickedIds.add(cand.playerId)
        pool.push(cand)
      }
      if (++count >= roleLimit(role)) break
    }
    const minNeeded = role === 'GK' ? 1 : 3
    if (count < minNeeded) {
      for (const cand of all) {
        if (count >= minNeeded) break
        if (!cand.naturalRoles.has(role) && !cand.playedMatchingNatural.has(role)) continue
        if (!pickedIds.has(cand.playerId)) {
          pickedIds.add(cand.playerId)
          pool.push(cand)
        }
        count++
      }
    }
  }

  for (const cand of primary) {
    if (pool.length >= MAX_CANDIDATE_POOL) break
    if (!pickedIds.has(cand.playerId)) {
      pickedIds.add(cand.playerId)
      pool.push(cand)
    }
  }

  if (pool.length < 11) {
    for (const cand of all) {
      if (pool.length >= 11) break
      if (!pickedIds.has(cand.playerId)) {
        pickedIds.add(cand.playerId)
        pool.push(cand)
      }
    }
  }
  return pool.slice(0, MAX_CANDIDATE_POOL)
}

function slotWeight(slot: FormationSlot, cand: AggregatedCandidate): number {
  const role = slotRoleOfSlot(slot)
  const contributionTieBreak = (cand.goals * 0.004) + (cand.assists * 0.0025) + (cand.saves * 0.001)
  const minutesPenalty = cand.meetsMinMinutes ? 0 : -4.0

  if (role === 'GK') {
    if (!cand.isPrimaryGk) return cand.exactRating - 100 + minutesPenalty
    return cand.exactRating + minutesPenalty + contributionTieBreak
  }
  if (cand.isPrimaryGk) return cand.exactRating - 100 + minutesPenalty

  let penalty = -50
  if (cand.naturalRoles.has(role)) {
    penalty = 0
  } else if (cand.playedMatchingNatural.has(role)) {
    // 确有 70+ 熟练度且当日打过该位置：允许兜底但不抢纯对位高分主力（-0.8 权重仅限选人匹配，不改变展示评分）
    penalty = -0.8
  }

  let sideBonus = 0
  if (slot.y < 0.42 && cand.preferredSide === 'left') sideBonus += 0.03
  else if (slot.y > 0.58 && cand.preferredSide === 'right') sideBonus += 0.03
  else if (slot.y >= 0.42 && slot.y <= 0.58 && cand.preferredSide === 'center') sideBonus += 0.01
  if (cand.detailedPositions) {
    if (role === 'FB' && slot.y < 0.42) sideBonus += (cand.detailedPositions.LB ?? 0) / 2000
    else if (role === 'FB' && slot.y > 0.58) sideBonus += (cand.detailedPositions.RB ?? 0) / 2000
    else if (role === 'WING' && slot.y < 0.42) sideBonus += ((cand.detailedPositions.LWF ?? 0) + (cand.detailedPositions.LMF ?? 0)) / 4000
    else if (role === 'WING' && slot.y > 0.58) sideBonus += ((cand.detailedPositions.RWF ?? 0) + (cand.detailedPositions.RMF ?? 0)) / 4000
  }

  let roleNuance = 0
  if (role === 'CM') {
    const det = cand.primaryDetailed
    if (slot.x < 0.38 && det === 'DMF') roleNuance += 0.04
    else if (slot.x > 0.50 && det === 'AMF') roleNuance += 0.04
    else if (slot.x >= 0.38 && slot.x <= 0.50 && det === 'CMF') roleNuance += 0.02
  }

  return cand.exactRating + penalty + sideBonus + roleNuance + contributionTieBreak
}

/**
 * 11 个位置槽位 x N 名候选人的全局最优指派（Hungarian / 最短增广路，O(N_slots * M^2) < 0.1ms）。
 */
function solveMaxWeightAssignment(weights: number[][]): number[] {
  const n = weights.length
  const m = weights[0]?.length ?? 0
  if (n === 0 || m < n) return []

  const u = new Array<number>(n + 1).fill(0)
  const v = new Array<number>(m + 1).fill(0)
  const p = new Array<number>(m + 1).fill(0)
  const way = new Array<number>(m + 1).fill(0)

  for (let i = 1; i <= n; i++) {
    p[0] = i
    let j0 = 0
    const minv = new Array<number>(m + 1).fill(Infinity)
    const used = new Array<boolean>(m + 1).fill(false)
    do {
      used[j0] = true
      const i0 = p[j0]
      let delta = Infinity
      let j1 = 0
      for (let j = 1; j <= m; j++) {
        if (used[j]) continue
        const cur = -weights[i0 - 1][j - 1] - u[i0] - v[j]
        if (cur < minv[j]) {
          minv[j] = cur
          way[j] = j0
        }
        if (minv[j] < delta) {
          delta = minv[j]
          j1 = j
        }
      }
      for (let j = 0; j <= m; j++) {
        if (used[j]) {
          u[p[j]] += delta
          v[j] -= delta
        } else {
          minv[j] -= delta
        }
      }
      j0 = j1
    } while (p[j0] !== 0)

    do {
      const j1 = way[j0]
      p[j0] = p[j1]
      j0 = j1
    } while (j0 !== 0)
  }

  const assignment = new Array<number>(n).fill(-1)
  for (let j = 1; j <= m; j++) {
    if (p[j] > 0) assignment[p[j] - 1] = j - 1
  }
  return assignment
}

export function selectTierDailyBestXI(params: {
  tier: TierId
  seasonIndex: number
  dayIndex: number
  rounds: number[]
  updatedAt: number
  perfs: readonly DailyMatchPlayerPerf[]
}): TierDailyBestXI | null {
  if (!params.perfs.length) return null
  const { primary, all, minAppearances, minMinutes } = aggregateTierCandidates(params.perfs, params.rounds.length)
  if (all.length < 11) return null
  const pool = buildCandidatePool(primary, all)
  if (pool.length < 11) return null

  let bestScore = -Infinity
  let bestFormationId: ElevenFormationId | null = null
  let bestSlots: FormationSlot[] | null = null
  let bestAssigned: number[] | null = null

  for (let idx = 0; idx < PREFERRED_FORMATIONS.length; idx++) {
    const formationId = PREFERRED_FORMATIONS[idx]
    const formation = FORMATIONS[formationId]
    const weights = formation.slots.map((slot) => pool.map((cand) => slotWeight(slot, cand)))
    const assigned = solveMaxWeightAssignment(weights)
    if (assigned.length !== 11 || assigned.some((c) => c < 0)) continue

    let total = 0
    for (let s = 0; s < 11; s++) total += weights[s][assigned[s]]
    // 总适配分几乎一致时，稍微优先更前面列出的经典平衡阵型（4-4-2 / 4-3-3 / 4-2-3-1）
    const score = total - idx * 1e-4
    if (score > bestScore) {
      bestScore = score
      bestFormationId = formationId
      bestSlots = formation.slots
      bestAssigned = assigned
    }
  }

  if (!bestFormationId || !bestSlots || !bestAssigned) return null

  const pickedCands = bestSlots.map((slot, idx) => ({ slot, cand: pool[bestAssigned![idx]] }))
  const players: DailyBestXIEntry[] = pickedCands.map(({ slot, cand }) => ({
    slotId: slot.id,
    position: slot.position,
    slotLabel: slot.label,
    x: slot.x,
    y: slot.y,
    playerId: cand.playerId,
    playerName: cand.playerName,
    clubId: cand.clubId,
    clubName: cand.clubName,
    clubColor: cand.clubColor,
    rating: cand.rating,
    appearances: cand.appearances,
    minutes: cand.minutes,
    goals: cand.goals,
    assists: cand.assists,
    ...(cand.isPrimaryGk || cand.saves > 0 ? { saves: cand.saves, goalsConceded: cand.goalsConceded } : {}),
    ...(cand.cleanSheets > 0 ? { cleanSheets: cand.cleanSheets } : {}),
    ...(cand.tackles > 0 ? { tackles: cand.tackles } : {}),
    ...(cand.interceptions > 0 ? { interceptions: cand.interceptions } : {}),
  }))

  // 严格只评选唯一一名 MVP：同展示评分时依次按精确均分、关键贡献（进球+助攻+零封）、进球、扑救、断拦与出场时长决出唯一人选。
  const mvpCand = [...pickedCands].sort((a, b) =>
    b.cand.rating - a.cand.rating ||
    b.cand.exactRating - a.cand.exactRating ||
    (b.cand.goals + b.cand.assists + b.cand.cleanSheets) - (a.cand.goals + a.cand.assists + a.cand.cleanSheets) ||
    b.cand.goals - a.cand.goals ||
    b.cand.saves - a.cand.saves ||
    (b.cand.tackles + b.cand.interceptions) - (a.cand.tackles + a.cand.interceptions) ||
    b.cand.minutes - a.cand.minutes ||
    b.cand.appearances - a.cand.appearances ||
    a.cand.playerName.localeCompare(b.cand.playerName, 'zh-CN') ||
    a.cand.playerId.localeCompare(b.cand.playerId, 'en'),
  )[0]?.cand

  const avgRating = Math.round((players.reduce((sum, entry) => sum + entry.rating, 0) / players.length) * 10) / 10
  return {
    version: DAILY_BEST_XI_VERSION,
    tier: params.tier,
    seasonIndex: params.seasonIndex,
    dayIndex: params.dayIndex,
    dateLabel: beijingDateLabel(params.dayIndex),
    rounds: [...params.rounds].sort((a, b) => a - b),
    formationId: bestFormationId,
    avgRating,
    ...(mvpCand ? { mvpPlayerId: mvpCand.playerId } : {}),
    minAppearances,
    minMinutes,
    updatedAt: params.updatedAt,
    players,
  }
}

export function recordOfflineMatchPerfs(world: WorldState, perfs: readonly DailyMatchPlayerPerf[]): void {
  if (!perfs.length) return
  const store = (world.dailyBestXIPerf ??= {})
  for (const perf of perfs) {
    ;(store[perf.dayIndex] ??= []).push(perf)
  }
}

const SLOT_POSITIONS: readonly Position[] = [
  'GK', 'CB', 'CB', 'W', 'W', 'W', 'W', 'CM', 'CM', 'ST', 'ST',
]
const SLOT_ROLES: readonly DailySlotRole[] = [
  'GK', 'CB', 'CB', 'FB', 'FB', 'WING', 'WING', 'CM', 'CM', 'ST', 'ST',
]
const SLOT_DETAILED: readonly DetailedPosition[] = [
  'GK', 'CB', 'CB', 'LB', 'RB', 'LMF', 'RMF', 'CMF', 'CMF', 'CF', 'CF',
]
const SLOT_SIDES: readonly ('left' | 'center' | 'right')[] = [
  'center', 'left', 'right', 'left', 'right', 'left', 'right', 'center', 'center', 'center', 'center',
]

/** 单机模式下其他赛区走抽象赛果模拟，确定性生成与名单簿一致的场上 11 人当日评分。 */
export function synthesizeOfflineAbstractMatchPerfs(
  world: WorldState,
  division: SeasonState,
  fixture: Fixture,
  matchSeed: number,
  namesForClub: (clubId: string) => readonly string[],
): DailyMatchPlayerPerf[] {
  if (!fixture.played || !fixture.score || !division.tier) return []
  const dayIndex = beijingDayIndex(fixtureGameKickoff(division, fixture, world.clockShift))
  const clubs = new Map(world.clubs.map((club) => [club.id, club]))
  const out: DailyMatchPlayerPerf[] = []

  const collectTeam = (clubId: string, gf: number, ga: number) => {
    const club = clubs.get(clubId)
    if (!club) return
    const names = namesForClub(clubId)
    const rng = derivedRng(matchSeed, `best-xi-${clubId}`)
    const scorerGoals = new Map<string, number>()
    const assisterAssists = new Map<string, number>()
    for (const row of fixture.scorers ?? []) {
      if (row.teamId === clubId) scorerGoals.set(row.playerId, row.goals)
    }
    for (const row of fixture.assisters ?? []) {
      if (row.teamId === clubId) assisterAssists.set(row.playerId, row.assists)
    }

    const resultBoost = gf > ga ? 0.25 : gf === ga ? 0.05 : -0.2
    const strengthBoost = (club.strength - 75) * 0.01
    for (let slot = 0; slot < 11; slot++) {
      const playerId = `${clubId}-${slot + 1}`
      const playerName = names[slot] ?? playerId
      const pos = SLOT_POSITIONS[slot]
      const role = SLOT_ROLES[slot]
      const goals = scorerGoals.get(playerId) ?? 0
      const assists = assisterAssists.get(playerId) ?? 0
      const saves = pos === 'GK' ? Math.max(0, Math.round(2 + rng.float() * 4 - ga * 0.25)) : 0
      const tackles = role === 'CB' ? Math.round(1 + rng.float() * 3) : role === 'CM' || role === 'FB' ? Math.round(rng.float() * 2.4) : 0
      const interceptions = role === 'CB' ? Math.round(2 + rng.float() * 4.5) : role === 'CM' || role === 'FB' ? Math.round(1 + rng.float() * 3) : Math.round(rng.float() * 1.8)
      const defClean = role === 'GK' || role === 'CB' || role === 'FB'
        ? (ga === 0 ? 0.84 : ga === 1 ? 0.48 : ga === 2 ? 0.20 : ga >= 4 ? -Math.min(1.2, (ga - 3) * 0.24) : 0)
        : role === 'CM'
          ? (ga === 0 ? 0.40 : ga === 1 ? 0.18 : 0)
          : 0
      const defWork = role === 'CB'
        ? Math.min(1.85, tackles * 0.28 + interceptions * 0.17)
        : role === 'FB'
          ? Math.min(1.6, tackles * 0.34 + interceptions * 0.22)
          : role === 'CM'
            ? Math.min(1.15, tackles * 0.22 + interceptions * 0.14)
            : 0
      const goalPts = goals === 0 ? 0 : goals === 1 ? 1.05 : goals === 2 ? 2.08 : 3.60 + Math.min(2, goals - 3) * 0.25
      const assistPts = assists === 0 ? 0 : assists === 1 ? 0.58 : 0.58 + Math.min(3, assists - 1) * 0.42
      const stBlank = role === 'ST' && goals === 0 && assists === 0 ? -0.12 : 0
      const raw =
        6.05 +
        resultBoost +
        strengthBoost +
        defClean +
        defWork +
        goalPts +
        assistPts +
        stBlank +
        saves * 0.12 +
        (rng.float() - 0.5) * 0.8
      const rating = Math.round(Math.max(4.5, Math.min(10, raw)) * 10) / 10
      const det = SLOT_DETAILED[slot]
      out.push({
        tier: division.tier!,
        divisionId: division.divisionId ?? division.tier!,
        round: fixture.round,
        dayIndex,
        playerId,
        playerName,
        clubId,
        clubName: club.name,
        clubColor: club.color,
        playedPosition: pos,
        playedRole: role,
        primaryDetailed: det,
        preferredSide: SLOT_SIDES[slot],
        naturalPositions: {
          GK: pos === 'GK' ? 100 : 0,
          CB: pos === 'CB' ? 100 : role === 'FB' ? 45 : 20,
          W: pos === 'W' ? 100 : pos === 'CM' ? 50 : 25,
          CM: pos === 'CM' ? 100 : pos === 'W' ? 50 : 25,
          ST: pos === 'ST' ? 100 : pos === 'W' ? 50 : 20,
        },
        detailedPositions: { [det]: 100 },
        rating,
        minutes: 90,
        goals,
        assists,
        saves,
        goalsConceded: pos === 'GK' ? ga : ga,
        cleanSheet: ga === 0,
        tackles,
        interceptions,
      })
    }
  }

  collectTeam(fixture.homeId, fixture.score.home, fixture.score.away)
  collectTeam(fixture.awayId, fixture.score.away, fixture.score.home)
  return out
}

function sameRounds(a: readonly number[], b: readonly number[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i])
}

/**
 * 单机模式下根据已完成轮次与 22:00 节点刷新各联赛级别的每日最佳阵容，并清理已结算日缓存。
 */
export function refreshOfflineDailyBestXI(world: WorldState, now: number): boolean {
  const perfByDay = world.dailyBestXIPerf
  if (!perfByDay) return false

  let changed = false
  let minPendingDay = Infinity
  for (const tier of WORLD_TIERS) {
    const settled = findLatestSettledBeijingDay(world, tier, now, { checkRealtime: false })
    if (!settled) continue
    minPendingDay = Math.min(minPendingDay, settled.dayIndex)
    const current = world.dailyBestXI?.[tier]
    if (
      current &&
      current.version === DAILY_BEST_XI_VERSION &&
      current.seasonIndex === world.seasonIndex &&
      current.dayIndex === settled.dayIndex &&
      sameRounds(current.rounds, settled.rounds)
    ) {
      continue
    }
    const perfs = (perfByDay[settled.dayIndex] ?? []).filter((item) => item.tier === tier)
    const best = selectTierDailyBestXI({
      tier,
      seasonIndex: world.seasonIndex,
      dayIndex: settled.dayIndex,
      rounds: settled.rounds,
      updatedAt: settled.settledAt,
      perfs,
    })
    if (best) {
      world.dailyBestXI = { ...world.dailyBestXI, [tier]: best }
      changed = true
    }
  }

  // 一旦所有已产生过数据的级别都已越过某天并定稿，删除旧日的逐场评分明细避免存档膨胀。
  const settledAllTiers = WORLD_TIERS.every((tier) => {
    const hasDiv = world.divisions.some((d) => d.tier === tier && d.index === world.seasonIndex)
    if (!hasDiv) return true
    const current = world.dailyBestXI?.[tier]
    return !current || current.dayIndex >= minPendingDay
  })
  if (settledAllTiers && Number.isFinite(minPendingDay)) {
    for (const dayKey of Object.keys(perfByDay)) {
      const day = Number(dayKey)
      const stillNeededByAnyTier = WORLD_TIERS.some((tier) => {
        if (!world.divisions.some((d) => d.tier === tier && d.index === world.seasonIndex)) return false
        const current = world.dailyBestXI?.[tier]
        return current ? day > current.dayIndex : true
      })
      if (!stillNeededByAnyTier) delete perfByDay[day]
    }
    if (Object.keys(perfByDay).length === 0) delete world.dailyBestXIPerf
  }

  return changed
}

export function dailyBestXIForTier(
  set: DailyBestXISet | undefined,
  tier: TierId,
): TierDailyBestXI | undefined {
  return set?.[tier]
}

export function formatDailyBestXIRounds(rounds: readonly number[]): string {
  if (!rounds.length) return ''
  const min = rounds[0]
  const max = rounds[rounds.length - 1]
  return min === max ? `第 ${min} 轮` : `第 ${min}–${max} 轮`
}

export function formatBestXIEntryStats(entry: DailyBestXIEntry): string {
  const parts: string[] = []
  const isBackline = entry.position === 'CB' || entry.slotId === 'lb' || entry.slotId === 'rb' || entry.slotId === 'lwb' || entry.slotId === 'rwb'
  if (entry.position === 'GK') {
    if ((entry.cleanSheets ?? 0) > 0) parts.push(`${entry.cleanSheets}零封`)
    if ((entry.saves ?? 0) > 0) parts.push(`${entry.saves}扑`)
    if (entry.goalsConceded !== undefined) parts.push(`失${entry.goalsConceded}`)
  } else if (isBackline) {
    if ((entry.cleanSheets ?? 0) > 0) parts.push(`${entry.cleanSheets}零封`)
    const defActs = (entry.tackles ?? 0) + (entry.interceptions ?? 0)
    if (defActs > 0) parts.push(`${defActs}断拦`)
    if (entry.goals > 0) parts.push(`${entry.goals}球`)
    if (entry.assists > 0) parts.push(`${entry.assists}助`)
  } else {
    if (entry.goals > 0) parts.push(`${entry.goals}球`)
    if (entry.assists > 0) parts.push(`${entry.assists}助`)
    const defActs = (entry.tackles ?? 0) + (entry.interceptions ?? 0)
    if (entry.position === 'CM' && defActs > 0 && parts.length < 2) parts.push(`${defActs}断拦`)
  }
  if (!parts.length) parts.push(`${entry.appearances}场 ${entry.minutes}'`)
  else parts.push(`${entry.appearances}场`)
  return parts.join(' · ')
}

/** 每套最佳阵容严格只给唯一一名 MVP；兼容旧缓存无 mvpPlayerId 时的确定性决胜。 */
export function resolveDailyBestXIMvpId(best: Pick<TierDailyBestXI, 'players' | 'mvpPlayerId'>): string | null {
  if (!best.players.length) return null
  if (best.mvpPlayerId && best.players.some((item) => item.playerId === best.mvpPlayerId)) {
    return best.mvpPlayerId
  }
  const winner = [...best.players].sort((a, b) =>
    b.rating - a.rating ||
    (b.goals + b.assists + (b.cleanSheets ?? 0)) - (a.goals + a.assists + (a.cleanSheets ?? 0)) ||
    b.goals - a.goals ||
    (b.saves ?? 0) - (a.saves ?? 0) ||
    ((b.tackles ?? 0) + (b.interceptions ?? 0)) - ((a.tackles ?? 0) + (a.interceptions ?? 0)) ||
    b.minutes - a.minutes ||
    b.appearances - a.appearances ||
    a.playerName.localeCompare(b.playerName, 'zh-CN') ||
    a.playerId.localeCompare(b.playerId, 'en'),
  )[0]
  return winner?.playerId ?? null
}
