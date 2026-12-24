import type { AttrKey, DetailedPosition, MatchRecord, Player, PlayerMatchStats } from './types.ts'
import type { TalentDelta, TalentGrant, TalentReward } from './talent-types.ts'
import { mainDetailedPosition } from './detailed-positions.ts'
import { displayClock } from './match/time.ts'
import { fitTalentRewards } from './talent-caps.ts'

const MS_PER_MINUTE = 60_000
const MAX_MATCH_MINUTES = 120
const MINUTE_EPS = 1e-6
const CUMULATIVE_MS_EPS = 1

export type TalentAssignment = {
  version: 1
  playerId: string
  ageAtAssignment: number
  group: TalentGroup
  talents: TalentState[]
  cumulativeMs: number
  seenMatchIds: string[]
  // Keep only this season's facts so late cup results and stat backfills can be replayed.
  journal?: { season: number; openingMs: number; matches: Appearance[] }
  grants: TalentGrant[]
}

type TalentGroup = 'forward' | 'organization' | 'defense' | 'keeper'
type TalentTier = 0 | 1 | 2
type TalentStatus = 'pending' | 'granted' | 'expired'

type TalentSeasonStats = {
  goals: number
  assists: number
  subGoals: number
  chancesCreated: number
  cleanSheets: number
  claims: number
  full90GoodRatings: number
}

type TalentState = {
  /** Stable per-player talent instance id; grant ids use the same value. */
  id: string
  template: string
  name: string
  tier: TalentTier
  startAge: number
  latestAge: number
  requiredMinutes: number
  requiredMs: number
  threshold: number
  reward: TalentReward
  status: TalentStatus
  streak: number
  lastTeamId: string | null
  seasonIndex: number
  season: TalentSeasonStats
}

type ConditionKind =
  | 'singleMatchGoals'
  | 'consecutiveGoalMatches'
  | 'seasonSubGoals'
  | 'seasonGoalsAssists'
  | 'consecutiveAssistMatches'
  | 'singleMatchAssists'
  | 'seasonChancesCreated'
  | 'consecutivePassingMatches'
  | 'consecutiveTeamCleanSheets'
  | 'singleMatchTacklesInterceptions'
  | 'seasonCleanSheetInvolvements'
  | 'seasonAssists'
  | 'singleMatchSaves'
  | 'consecutiveCleanSheets'
  | 'singleMatchSavesAndCleanSheet'
  | 'seasonClaims'
  | 'consecutiveRatingMatches'
  | 'seasonFull90GoodRating'

type TemplateDef = {
  id: string
  name: string
  group: TalentGroup | 'common'
  kind: ConditionKind
  thresholds: readonly [number, number, number]
  reward: TalentReward
  fullbackOnly?: boolean
}

const TEMPLATES: readonly TemplateDef[] = [
  // Forward group
  {
    id: 'natural_finisher',
    name: '天生射手',
    group: 'forward',
    kind: 'singleMatchGoals',
    thresholds: [2, 3, 4],
    reward: { main: { shooting: 250 }, hidden: { offBall: 3 } },
  },
  {
    id: 'box_hunter',
    name: '禁区猎手',
    group: 'forward',
    kind: 'consecutiveGoalMatches',
    thresholds: [3, 4, 5],
    reward: { main: { shooting: 160 }, hidden: { anticipation: 2, composure: 2 } },
  },
  {
    id: 'super_sub',
    name: '奇兵',
    group: 'forward',
    kind: 'seasonSubGoals',
    thresholds: [4, 6, 8],
    reward: { main: { acceleration: 140 }, hidden: { offBall: 2, agility: 2 } },
  },
  {
    id: 'target_forward',
    name: '锋线支点',
    group: 'forward',
    kind: 'seasonGoalsAssists',
    thresholds: [5, 8, 10],
    reward: { main: { strength: 120, passing: 80 }, hidden: { firstTouch: 3 } },
  },
  // Organization group
  {
    id: 'pass_master',
    name: '传球大师',
    group: 'organization',
    kind: 'consecutiveAssistMatches',
    thresholds: [3, 4, 5],
    reward: { main: { passing: 200 }, hidden: { vision: 3, decisions: 2 } },
  },
  {
    id: 'midfield_commander',
    name: '中场指挥官',
    group: 'organization',
    kind: 'singleMatchAssists',
    thresholds: [2, 3, 4],
    reward: { main: { passing: 150, dribbling: 80 }, hidden: { teamwork: 3 } },
  },
  {
    id: 'creator',
    name: '创造者',
    group: 'organization',
    kind: 'seasonChancesCreated',
    thresholds: [20, 35, 50],
    reward: { main: { dribbling: 150 }, hidden: { vision: 3 } },
  },
  {
    id: 'metronome',
    name: '节拍器',
    group: 'organization',
    kind: 'consecutivePassingMatches',
    thresholds: [3, 5, 7],
    reward: { main: { passing: 140 }, hidden: { decisions: 3 } },
  },
  // Defense group
  {
    id: 'iron_wall',
    name: '铜墙铁壁',
    group: 'defense',
    kind: 'consecutiveTeamCleanSheets',
    thresholds: [3, 4, 5],
    reward: { main: { tackling: 180 }, hidden: { defPos: 3 } },
  },
  {
    id: 'interceptor',
    name: '拦截专家',
    group: 'defense',
    kind: 'singleMatchTacklesInterceptions',
    thresholds: [7, 10, 12],
    reward: { main: { tackling: 160 }, hidden: { anticipation: 3 } },
  },
  {
    id: 'defensive_leader',
    name: '防线领袖',
    group: 'defense',
    kind: 'seasonCleanSheetInvolvements',
    thresholds: [8, 12, 16],
    reward: { main: { strength: 120 }, hidden: { teamwork: 2, defPos: 2 } },
  },
  {
    id: 'wing_engine',
    name: '边路引擎',
    group: 'defense',
    kind: 'seasonAssists',
    thresholds: [5, 8, 10],
    reward: { main: { speed: 100, passing: 100 }, hidden: { endurance: 3 } },
    fullbackOnly: true,
  },
  // Keeper group
  {
    id: 'hand_of_god',
    name: '神之手',
    group: 'keeper',
    kind: 'singleMatchSaves',
    thresholds: [6, 8, 10],
    reward: { main: { reflexes: 220 }, hidden: { anticipation: 3 } },
  },
  {
    id: 'wall_of_sighs',
    name: '叹息之墙',
    group: 'keeper',
    kind: 'consecutiveCleanSheets',
    thresholds: [3, 4, 6],
    reward: { main: { handling: 150 }, hidden: { defPos: 3 } },
  },
  {
    id: 'lone_hero',
    name: '孤胆英雄',
    group: 'keeper',
    kind: 'singleMatchSavesAndCleanSheet',
    thresholds: [5, 7, 9],
    reward: { main: { oneOnOne: 180 }, hidden: { decisions: 2, anticipation: 2 } },
  },
  {
    id: 'aerial_ruler',
    name: '高空统治',
    group: 'keeper',
    kind: 'seasonClaims',
    thresholds: [12, 20, 30],
    reward: { main: { rushing: 160 }, hidden: { heading: 2, anticipation: 2 } },
  },
  // Common pool
  {
    id: 'calm_response',
    name: '沉着应对',
    group: 'common',
    kind: 'consecutiveRatingMatches',
    thresholds: [3, 4, 5],
    reward: { main: {}, hidden: { decisions: 3, teamwork: 2 } },
  },
  {
    id: 'team_pillar',
    name: '场上支柱',
    group: 'common',
    kind: 'seasonFull90GoodRating',
    thresholds: [8, 14, 20],
    reward: { main: {}, hidden: { endurance: 3, anticipation: 2 } },
  },
]

const TEMPLATE_BY_ID = new Map(TEMPLATES.map((template) => [template.id, template]))

const TIER_DEFS = [
  { tier: 0 as const, weight: 5, starts: [17, 18] as const, latest: 21, minutes: [900, 1800] as const },
  { tier: 1 as const, weight: 3, starts: [18, 19] as const, latest: 22, minutes: [2700, 3600] as const },
  { tier: 2 as const, weight: 2, starts: [19, 20] as const, latest: 24, minutes: [4500, 5400] as const },
]
type TierDef = (typeof TIER_DEFS)[number]

const DEFENSIVE_CM_STYLES = new Set(['cm_destroyer', 'cm_box2box', 'cm_engine'])

function nextRandom(rng: () => number): number {
  const value = rng()
  if (!Number.isFinite(value)) return 0
  return Math.min(Math.max(value, 0), 1 - 1e-12)
}

function pickEqual<T>(values: readonly T[], rng: () => number): T {
  const index = Math.min(values.length - 1, Math.floor(nextRandom(rng) * values.length))
  return values[index]!
}

function pickWeighted<T>(values: readonly T[], weightOf: (value: T) => number, rng: () => number): T {
  const total = values.reduce((sum, value) => sum + weightOf(value), 0)
  let roll = nextRandom(rng) * total
  for (const value of values) {
    roll -= weightOf(value)
    if (roll < 0) return value
  }
  return values[values.length - 1]!
}

function shuffle<T>(values: readonly T[], rng: () => number): T[] {
  const out = [...values]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(nextRandom(rng) * (i + 1))
    const temp = out[i]!
    out[i] = out[j]!
    out[j] = temp
  }
  return out
}

function emptySeasonStats(): TalentSeasonStats {
  return { goals: 0, assists: 0, subGoals: 0, chancesCreated: 0, cleanSheets: 0, claims: 0, full90GoodRatings: 0 }
}

function cloneDelta(delta: TalentDelta | undefined): TalentDelta {
  const out: TalentDelta = {}
  if (!delta) return out
  for (const [key, value] of Object.entries(delta)) {
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) out[key as AttrKey] = value
  }
  return out
}

function cloneReward(reward: TalentReward | undefined): TalentReward {
  return {
    main: cloneDelta(reward?.main),
    hidden: cloneDelta(reward?.hidden),
  }
}

function hasDelta(reward: TalentReward | undefined): boolean {
  return Object.values(reward?.main ?? {}).some((value) => typeof value === 'number' && Number.isFinite(value) && value > 0)
    || Object.values(reward?.hidden ?? {}).some((value) => typeof value === 'number' && Number.isFinite(value) && value > 0)
}

function fallbackDetailedPosition(player: Player): DetailedPosition | undefined {
  const style = player.style ?? ''
  if ((player.positions?.GK ?? 0) > 0 || style.startsWith('gk_')) return 'GK'
  if (style.startsWith('st_')) return style === 'st_false9' || style === 'st_runner' ? 'SS' : 'CF'
  if (style.startsWith('fb_')) return player.foot === 'R' ? 'RB' : 'LB'
  if (style.startsWith('w_')) return 'LWF'
  if (style.startsWith('cm_')) return 'CMF'
  if (style.startsWith('cb_')) return 'CB'
  const positions = player.positions
  if (!positions) return undefined
  if (positions.GK > 0) return 'GK'
  const candidates: [DetailedPosition, number][] = [
    ['CB', positions.CB ?? 0],
    ['CMF', positions.CM ?? 0],
    ['CF', positions.ST ?? 0],
    ['LWF', positions.W ?? 0],
  ]
  candidates.sort((a, b) => b[1] - a[1])
  return candidates[0]![1] > 0 ? candidates[0]![0] : undefined
}

function resolvePositionGroup(player: Player): { group: TalentGroup; detailed: DetailedPosition | undefined } {
  const detailed = mainDetailedPosition(player) ?? fallbackDetailedPosition(player)
  switch (detailed) {
    case 'GK':
      return { group: 'keeper', detailed }
    case 'CF':
    case 'SS':
      return { group: 'forward', detailed }
    case 'LWF':
    case 'RWF':
    case 'LMF':
    case 'RMF':
    case 'AMF':
      return { group: 'organization', detailed }
    case 'CMF':
      return { group: DEFENSIVE_CM_STYLES.has(player.style) ? 'defense' : 'organization', detailed }
    case 'DMF':
    case 'CB':
    case 'LB':
    case 'RB':
      return { group: 'defense', detailed }
    default:
      if ((player.positions?.GK ?? 0) > 0) return { group: 'keeper', detailed: 'GK' }
      return { group: 'organization', detailed }
  }
}

function feasibleTiers(age: number, keeper: boolean): TierDef[] {
  const shift = keeper ? 1 : 0
  return TIER_DEFS.filter((def) => {
    const latestAge = def.latest + shift
    const worstStart = Math.max(age, def.starts[1] + shift)
    return age <= latestAge && worstStart <= latestAge && latestAge - worstStart >= 2
  })
}

function poolFor(group: TalentGroup, detailed: DetailedPosition | undefined): TemplateDef[] {
  const isFullback = detailed === 'LB' || detailed === 'RB'
  return TEMPLATES.filter((template) => {
    if (template.group !== group && template.group !== 'common') return false
    if (template.fullbackOnly && !isFullback) return false
    return true
  })
}

function rollTalentSetup(
  age: number,
  keeper: boolean,
  tiers: readonly TierDef[],
  template: TemplateDef,
  rng: () => number,
): Omit<TalentState, 'id' | 'template' | 'name' | 'reward' | 'status' | 'streak' | 'lastTeamId' | 'seasonIndex' | 'season'> {
  const def = pickWeighted(tiers, (tier) => tier.weight, rng)
  const shift = keeper ? 1 : 0
  const startAge = Math.max(age, pickEqual(def.starts, rng) + shift)
  const latestAge = def.latest + shift
  const requiredMinutes = pickEqual(def.minutes, rng)
  return {
    tier: def.tier,
    startAge,
    latestAge,
    requiredMinutes,
    requiredMs: requiredMinutes * MS_PER_MINUTE,
    threshold: template.thresholds[def.tier],
  }
}

/**
 * Draw a private talent assignment for a newly generated prospect.
 * The reward fitting is delegated to talent-caps so every per-person budget and
 * ceiling rule is enforced in one place.
 */
export function createTalentAssignment(player: Player, count: number, rng: () => number): TalentAssignment | undefined {
  if (!Number.isInteger(count) || count < 1 || count > 4) return undefined
  const age = player.age
  if (typeof age !== 'number' || !Number.isFinite(age) || age < 16 || age > 19) return undefined
  const { group, detailed } = resolvePositionGroup(player)
  const keeper = group === 'keeper'
  const tiers = feasibleTiers(age, keeper)
  if (tiers.length === 0) return undefined

  const pool = poolFor(group, detailed)
  if (pool.length === 0) return undefined
  const ordered = shuffle(pool, rng)
  let selected = ordered.slice(0, Math.min(count, ordered.length))
  const seenSelections = new Set<string>()
  let guard = 0

  while (selected.length > 0 && guard < 64) {
    guard++
    const signature = selected.map((template) => template.id).join('|')
    if (seenSelections.has(signature)) {
      // A replacement cycle can only repeat when no candidate has space; reduce one slot.
      selected = selected.slice(0, -1)
      continue
    }
    seenSelections.add(signature)

    const fitted = fitTalentRewards(player, selected.map((template) => cloneReward(template.reward)))
    const emptyIndex = selected.findIndex((_, index) => !hasDelta(fitted?.[index]))
    if (emptyIndex < 0) break

    let replaced = false
    const selectedIds = new Set(selected.map((template) => template.id))
    for (const candidate of ordered) {
      if (selectedIds.has(candidate.id)) continue
      const trial = selected.slice()
      trial[emptyIndex] = candidate
      const trialSignature = trial.map((template) => template.id).join('|')
      if (seenSelections.has(trialSignature)) continue
      const trialFitted = fitTalentRewards(player, trial.map((template) => cloneReward(template.reward)))
      if (hasDelta(trialFitted?.[emptyIndex])) {
        selected = trial
        replaced = true
        break
      }
    }
    if (replaced) continue
    // No remaining template fits this slot: reduce the talent count instead of keeping an empty reward.
    selected = selected.filter((_, index) => index !== emptyIndex)
  }

  if (selected.length === 0) return undefined
  const fitted = fitTalentRewards(player, selected.map((template) => cloneReward(template.reward)))
  if (!Array.isArray(fitted) || fitted.length !== selected.length) return undefined

  const talents: TalentState[] = []
  for (let index = 0; index < selected.length; index++) {
    const template = selected[index]!
    const reward = cloneReward(fitted[index])
    if (!hasDelta(reward)) continue
    const setup = rollTalentSetup(age, keeper, tiers, template, rng)
    if (setup.startAge > setup.latestAge) continue
    talents.push({
      id: player.id + ':talent:' + template.id,
      template: template.id,
      name: template.name,
      tier: setup.tier,
      startAge: setup.startAge,
      latestAge: setup.latestAge,
      requiredMinutes: setup.requiredMinutes,
      requiredMs: setup.requiredMs,
      threshold: setup.threshold,
      reward,
      status: 'pending',
      streak: 0,
      lastTeamId: null,
      seasonIndex: 0,
      season: emptySeasonStats(),
    })
  }
  if (talents.length === 0) return undefined

  return {
    version: 1,
    playerId: player.id,
    ageAtAssignment: age,
    group,
    talents,
    cumulativeMs: 0,
    seenMatchIds: [],
    grants: [],
  }
}

type MatchFacts = {
  minutes: number
  goals: number | null
  assists: number | null
  passes: number | null
  passesCompleted: number | null
  tackles: number | null
  interceptions: number | null
  chancesCreated: number | null
  saves: number | null
  claims: number | null
  rating: number | null
  teamCleanSheet: boolean | null
  keeperConceded: number | null
  isSubstitute: boolean | null
}

function nonNegative(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null
}

function statSourceId(stats: Pick<PlayerMatchStats, 'sourceId' | 'playerId'>): string {
  if (stats.sourceId != null && stats.sourceId !== '') return stats.sourceId
  const index = stats.playerId.indexOf(':')
  return index >= 0 ? stats.playerId.slice(index + 1) : stats.playerId
}

function findPlayerStats(match: MatchRecord, side: 'home' | 'away', playerId: string): PlayerMatchStats | undefined {
  for (const stats of match.playerStats ?? []) {
    if (stats.side !== side) continue
    if (stats.sourceId === playerId) return stats
    if (stats.sourceId == null || stats.sourceId === '') {
      if (stats.playerId === playerId || statSourceId(stats) === playerId) return stats
    }
  }
  return undefined
}

function opposingScore(match: MatchRecord, side: 'home' | 'away'): number | null {
  const raw = side === 'home' ? match.score?.away : match.score?.home
  return nonNegative(raw)
}

function keeperConcededOf(
  match: MatchRecord,
  stats: PlayerMatchStats,
  side: 'home' | 'away',
  minutes: number,
): number | null {
  const direct = nonNegative(stats.goalsConceded)
  if (direct !== null) return direct
  const oppScore = opposingScore(match, side)
  if (oppScore === null) return null
  const homeScore = nonNegative(match.score?.home)
  const awayScore = nonNegative(match.score?.away)
  if (homeScore === null || awayScore === null) return null
  const fullMinutes = (match.playbackSeconds ?? 0) > (match.durationSeconds ?? 900) ? 120 : 90
  const onMinute = nonNegative(stats.onMinute)
  const offMinute = nonNegative(stats.offMinute)
  const subbed = onMinute !== null && offMinute !== null
    && (onMinute > 0 || offMinute < fullMinutes)
    && minutes < fullMinutes - 5
  if (subbed) {
    const details = match.goalDetails
    if (Array.isArray(details) && details.length >= homeScore + awayScore) {
      const duration = match.durationSeconds ?? 600
      let count = 0
      for (const goal of details) {
        if (goal.side !== (side === 'home' ? 'away' : 'home')) continue
        const minute = displayClock(goal.clock, duration) / 60
        if (minute >= onMinute - 0.5 && minute <= offMinute + 0.5) count++
      }
      return count
    }
    return null
  }
  return oppScore
}

function buildMatchFacts(match: MatchRecord, stats: PlayerMatchStats, side: 'home' | 'away'): MatchFacts {
  const rawMinutes = nonNegative(stats.minutes) ?? 0
  const minutes = Math.min(MAX_MATCH_MINUTES, rawMinutes)
  const oppScore = opposingScore(match, side)
  const onMinute = nonNegative(stats.onMinute)
  const rawRating = nonNegative(stats.rating)
  const rating = rawRating !== null && rawRating >= 1 && rawRating <= 10 ? rawRating : null
  return {
    minutes,
    goals: nonNegative(stats.goals),
    assists: nonNegative(stats.assists),
    passes: nonNegative(stats.passes),
    passesCompleted: nonNegative(stats.passesCompleted),
    tackles: nonNegative(stats.tackles),
    interceptions: nonNegative(stats.interceptions),
    chancesCreated: nonNegative(stats.chancesCreated),
    saves: nonNegative(stats.saves),
    claims: nonNegative(stats.claims),
    rating,
    teamCleanSheet: oppScore === null ? null : oppScore === 0,
    keeperConceded: keeperConcededOf(match, stats, side, minutes),
    isSubstitute: onMinute === null ? null : onMinute > 0,
  }
}

function updatedStreak(talent: TalentState, qualifies: boolean): boolean {
  talent.streak = qualifies ? talent.streak + 1 : 0
  return qualifies && talent.streak >= talent.threshold
}

function evaluateTalent(template: TemplateDef, talent: TalentState, facts: MatchFacts): boolean {
  const threshold = talent.threshold
  const season = talent.season
  const minutes60 = facts.minutes + MINUTE_EPS >= 60
  switch (template.kind) {
    case 'singleMatchGoals':
      return facts.goals !== null && facts.goals >= threshold
    case 'consecutiveGoalMatches':
      return updatedStreak(talent, minutes60 && facts.goals !== null && facts.goals >= 1)
    case 'seasonSubGoals':
      if (facts.isSubstitute !== true || facts.goals === null || facts.goals <= 0) return false
      season.subGoals += facts.goals
      return season.subGoals >= threshold
    case 'seasonGoalsAssists':
      if (facts.goals === null || facts.assists === null) return false
      season.goals += facts.goals
      season.assists += facts.assists
      return (facts.goals > 0 || facts.assists > 0) && season.goals >= threshold && season.assists >= threshold
    case 'consecutiveAssistMatches':
      return updatedStreak(talent, minutes60 && facts.assists !== null && facts.assists >= 1)
    case 'singleMatchAssists':
      return facts.assists !== null && facts.assists >= threshold
    case 'seasonChancesCreated':
      if (facts.chancesCreated === null) return false
      season.chancesCreated += facts.chancesCreated
      return facts.chancesCreated > 0 && season.chancesCreated >= threshold
    case 'consecutivePassingMatches': {
      const qualifies = minutes60
        && facts.passes !== null
        && facts.passesCompleted !== null
        && facts.passes >= 35
        && facts.passesCompleted <= facts.passes
        && facts.passesCompleted * 10 >= facts.passes * 9 - 1e-9
      return updatedStreak(talent, qualifies)
    }
    case 'consecutiveTeamCleanSheets':
      return updatedStreak(talent, minutes60 && facts.teamCleanSheet === true)
    case 'singleMatchTacklesInterceptions':
      return facts.tackles !== null && facts.interceptions !== null && facts.tackles + facts.interceptions >= threshold
    case 'seasonCleanSheetInvolvements': {
      if (facts.teamCleanSheet === null) return false
      const contribution = minutes60 && facts.teamCleanSheet
      if (contribution) season.cleanSheets += 1
      return contribution && season.cleanSheets >= threshold
    }
    case 'seasonAssists':
      if (facts.assists === null) return false
      season.assists += facts.assists
      return facts.assists > 0 && season.assists >= threshold
    case 'singleMatchSaves':
      return facts.saves !== null && facts.saves >= threshold
    case 'consecutiveCleanSheets':
      return updatedStreak(talent, minutes60 && facts.keeperConceded === 0)
    case 'singleMatchSavesAndCleanSheet':
      return facts.saves !== null
        && facts.saves >= threshold
        && minutes60
        && facts.keeperConceded === 0
    case 'seasonClaims':
      if (facts.claims === null) return false
      season.claims += facts.claims
      return facts.claims > 0 && season.claims >= threshold
    case 'consecutiveRatingMatches':
      return updatedStreak(talent, minutes60 && facts.rating !== null && facts.rating >= 7.5 - 1e-9)
    case 'seasonFull90GoodRating': {
      if (facts.rating === null) return false
      const contribution = facts.minutes + MINUTE_EPS >= 90 && facts.rating >= 7.0 - 1e-9
      if (contribution) season.full90GoodRatings += 1
      return contribution && season.full90GoodRatings >= threshold
    }
  }
}

function resetSeason(talent: TalentState, seasonIndex: number): void {
  talent.seasonIndex = seasonIndex
  talent.season = emptySeasonStats()
  talent.streak = 0
}

type Appearance = {
  id: string
  createdAt: number
  age: number
  teamId: string
  facts: MatchFacts | null
}

function buildGrant(talent: TalentState, match: Appearance, seasonIndex: number): TalentGrant {
  return {
    id: talent.id,
    name: talent.name,
    matchId: match.id,
    seasonIndex,
    at: typeof match.createdAt === 'number' && Number.isFinite(match.createdAt) ? match.createdAt : 0,
    main: { ...talent.reward.main },
    hidden: { ...talent.reward.hidden },
  }
}

/**
 * Advance private talent progress for one confirmed official team match.
 * The caller guarantees the match is an eligible official league/season-cup
 * record and that the supplied team roster includes absentees. Progress is
 * keyed by match id so replays never double count.
 */
export function advanceTalent(
  assignment: TalentAssignment,
  match: MatchRecord,
  teamId: string,
  age: number,
  playerId: string,
): TalentGrant[] {
  const side: 'home' | 'away' | undefined = teamId === match.homeId ? 'home' : teamId === match.awayId ? 'away' : undefined
  if (!side) return []
  if (assignment.playerId && playerId !== assignment.playerId) return []
  const season = match.seasonIndex ?? 1
  const journal = assignment.journal
  if (journal && season < journal.season) return []
  const previous = journal?.matches.find(item => item.id === match.id)
  if (!previous && assignment.seenMatchIds.includes(match.id)) return []
  const stats = findPlayerStats(match, side, playerId)
  const facts = stats && (nonNegative(stats.minutes) ?? 0) > 0 ? buildMatchFacts(match, stats, side) : null
  const entry = { id: match.id, createdAt: match.createdAt, age, teamId, facts }
  if (!journal || journal.season !== season) {
    assignment.journal = { season, openingMs: assignment.cumulativeMs, matches: [] }
  }
  const current = assignment.journal!
  if (previous) {
    // A replay may fill an unknown field, never rewrite a confirmed value or kickoff age.
    if (!facts || !previous.facts) return []
    let changed = false
    for (const key of Object.keys(facts) as (keyof MatchFacts)[]) {
      if (previous.facts[key] === null && facts[key] !== null) {
        Object.assign(previous.facts, { [key]: facts[key] })
        changed = true
      }
    }
    if (!changed) return []
  } else {
    assignment.seenMatchIds.push(entry.id)
    const last = current.matches.at(-1)
    current.matches.push(entry)
    if (!last || compareAppearance(last, entry) <= 0) return settleAppearance(assignment, entry, season)
  }

  current.matches.sort(compareAppearance)
  assignment.cumulativeMs = current.openingMs
  for (const talent of assignment.talents) {
    if (talent.status === 'pending') resetSeason(talent, season)
  }
  return current.matches.flatMap(item => settleAppearance(assignment, item, season))
}

function compareAppearance(a: Appearance, b: Appearance): number {
  return a.createdAt - b.createdAt || a.id.localeCompare(b.id)
}

function settleAppearance(assignment: TalentAssignment, match: Appearance, seasonIndex: number): TalentGrant[] {
  const { age: kickoffAge, teamId, facts } = match
  if (facts) assignment.cumulativeMs += Math.round(facts.minutes * MS_PER_MINUTE)
  const awarded: TalentGrant[] = []
  for (const talent of assignment.talents) {
    if (talent.status !== 'pending') continue

    if (talent.seasonIndex !== seasonIndex) resetSeason(talent, seasonIndex)
    if (talent.lastTeamId !== null && talent.lastTeamId !== teamId) talent.streak = 0
    talent.lastTeamId = teamId

    if (kickoffAge > talent.latestAge) {
      talent.status = 'expired'
      talent.streak = 0
      continue
    }
    if (!facts || !Number.isFinite(kickoffAge)) {
      talent.streak = 0
      continue
    }
    if (kickoffAge < talent.startAge) {
      talent.streak = 0
      continue
    }

    const template = TEMPLATE_BY_ID.get(talent.template)
    if (!template) continue
    const performanceMet = evaluateTalent(template, talent, facts)
    if (!performanceMet) continue
    if (assignment.cumulativeMs + CUMULATIVE_MS_EPS < talent.requiredMs) continue

    talent.status = 'granted'
    if (assignment.grants.some((grant) => grant.id === talent.id)) continue
    const grant = buildGrant(talent, match, seasonIndex)
    assignment.grants.push(grant)
    awarded.push(grant)
  }
  return awarded
}
