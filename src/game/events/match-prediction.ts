/**
 * S7 赛季新活动：每日赛事预测（Match Prediction）
 *
 * - 每日 2 期：白昼档（北京时间 14:00 联赛轮次，13:30 封盘）与夜场档（北京时间 22:00 联赛轮次，21:30 封盘）。
 * - 每期从冠军联赛 / 精英联赛 / 先锋联赛各精选 1 场势均力敌的纯 AI vs AI 对阵（共 3 场/期，全天 6 场）。
 * - 支持双维度预测（必选胜平负 1X2 + 可选总进球区间 0-1 / 2-3 / 4+）与 3 档注码（免费 / 轻注 / 重注）。
 * - 独立轻量互动账本：不计入 FFP 收入预扣；存在欠薪、FFP 欠税或转会分期欠款时仅可使用免费档。
 */
import { BEIJING_OFFSET_MS, DAY_MS, seasonRoundKickoff } from '../calendar.ts'
import { unlockClubTitle } from '../club-cosmetics.ts'
import { lineupRating } from '../club-rating.ts'
import { economyOf } from '../economy.ts'
import { leagueRoundEnvironment, officialEnvironmentSummary } from '../match/official-environment.ts'
import { splitSeed } from '../rng.ts'
import { LINEUP_LOCK_MS } from '../season.ts'
import { ensureShop } from '../shop.ts'
import type { AITeam, Fixture, GameState, SeasonState, TierId, WorldState } from '../types.ts'

export const MATCH_PREDICTION_MIN_SEASON = 7
export const MATCH_PREDICTION_MAX_SEASON = 7

export type PredictionSlotId = 'day' | 'night'
export type MatchPredictionOutcome = 'home' | 'draw' | 'away'
export type MatchPredictionGoalsBand = '0-1' | '2-3' | '4+'

export const PREDICTION_SLOTS: readonly PredictionSlotId[] = ['day', 'night']

export const PREDICTION_SLOT_META: Readonly<Record<PredictionSlotId, {
  label: string
  shortLabel: string
  bjtHour: number
  lockText: string
  fallbackHours: readonly number[]
}>> = {
  day: {
    label: '白昼档 · 14:00',
    shortLabel: '白昼 14:00',
    bjtHour: 14,
    lockText: '13:30',
    fallbackHours: [10, 18, 6],
  },
  night: {
    label: '夜场档 · 22:00',
    shortLabel: '夜场 22:00',
    bjtHour: 22,
    lockText: '21:30',
    fallbackHours: [18, 2, 14],
  },
}

/** Per-match stakes shared by every league: free, light, heavy. */
export const PREDICTION_STAKES: readonly number[] = [0, 50_000, 150_000]

/** 免费档单场命中基础金币奖励（按玩家所在联赛级别）。 */
export const PREDICTION_FREE_HIT_GOLD: Readonly<Record<TierId, number>> = {
  division2: 2_500,
  division1: 8_000,
  champions: 20_000,
}

/** 免费档三场全中（三串一）保底额外金币奖励。 */
export const PREDICTION_FREE_SWEEP_GOLD: Readonly<Record<TierId, number>> = {
  division2: 10_000,
  division1: 30_000,
  champions: 75_000,
}

/** 免费档单场进球区间命中额外商店点券。 */
export const PREDICTION_FREE_GOALS_SHOP_POINTS = 5

/** 进球区间额外返还倍率（相对单场金币注码）。 */
export const PREDICTION_GOALS_BAND_MULTIPLIER: Readonly<Record<MatchPredictionGoalsBand, number>> = {
  '0-1': 0.8,
  '2-3': 0.6,
  '4+': 1.1,
}

/** 单期 3 场胜平负全中（三串一）额外奖金比例。 */
export const PREDICTION_SWEEP_BONUS_RATE = 0.30
export const PREDICTION_FREE_SWEEP_SHOP_POINTS = 30
export const PREDICTION_GOALS_SWEEP_SHOP_POINTS = 25
export const PREDICTION_PERFECT_SWEEP_SHOP_POINTS = 80
export const PREDICTION_MASTER_SWEEP_TARGET = 10

export const PREDICTION_TITLE_MASTER = 'event_prediction_master'
export const PREDICTION_TITLE_PROPHET = 'event_prediction_prophet'

export const PREDICTION_ACHIEVEMENT_FIRST_SWEEP = 'prediction_first_sweep'
export const PREDICTION_ACHIEVEMENT_MASTER_SWEEP = 'prediction_master_sweep'
export const PREDICTION_ACHIEVEMENT_PERFECT_SWEEP = 'prediction_perfect_sweep'

const TIER_ORDER: readonly TierId[] = ['champions', 'division1', 'division2']
const MAX_STORED_TICKETS = 40
const MAX_STORED_SLATES = 16

export interface DailyPredictionFixture {
  slotIndex: 0 | 1 | 2
  tier: TierId
  divisionId: string
  round: number
  matchId: string
  kickoffAt: number
  lockAt: number
  homeId: string
  homeName: string
  homeColor: string
  awayId: string
  awayName: string
  awayColor: string
  homeRank: number
  awayRank: number
  homePos: number
  awayPos: number
  homeForm: readonly ('W' | 'D' | 'L')[]
  awayForm: readonly ('W' | 'D' | 'L')[]
  envSummary?: string
  /** Deterministic pre-match scouting briefing shown on the prediction card. */
  briefing?: string
  /** Published match record ID, filled after settlement so the card can link to the review screen. */
  replayRecordId?: string
  scorers?: { name: string; goals: number }[]
  odds: { home: number; draw: number; away: number }
  settled?: {
    homeGoals: number
    awayGoals: number
    outcome: MatchPredictionOutcome
    goalsBand: MatchPredictionGoalsBand
  }
}

export interface DailyPredictionSlate {
  slateId: string
  dateKey: string
  slot: PredictionSlotId
  seasonIndex: number
  createdAt: number
  kickoffAt: number
  lockAt: number
  fixtures: DailyPredictionFixture[]
  settledAt?: number
}

export interface PlayerPredictionPick {
  matchId: string
  outcome: MatchPredictionOutcome
  goalsBand?: MatchPredictionGoalsBand
  stake: number
}

export interface PlayerPredictionSettlement {
  outcomeHits: number
  goalsHits: number
  totalPicked: number
  payoutGold: number
  bonusGold: number
  bonusShopPoints: number
  sweepHit: boolean
  goalsSweepHit: boolean
  perfectSweep: boolean
  bonusYouthRefreshTickets?: number
  claimedAt: number
}

export interface PlayerPredictionTicket {
  slateId: string
  dateKey: string
  slot: PredictionSlotId
  seasonIndex: number
  tier: TierId
  submittedAt: number
  picks: PlayerPredictionPick[]
  settled?: PlayerPredictionSettlement
}

export interface PlayerPredictionStats {
  totalPicks: number
  outcomeHits: number
  goalsHits: number
  threeOfThreeCount: number
  perfectSweepCount: number
  currentFullStreak: number
  bestFullStreak: number
}

export interface PlayerPredictionState {
  tickets: PlayerPredictionTicket[]
  stats: PlayerPredictionStats
}

export interface PredictionLeaderboardEntry {
  rank: number
  accountId: string
  clubName: string
  outcomeHits: number
  totalPicks: number
  hitRate: number
  threeOfThreeCount: number
  perfectSweepCount: number
  bestFullStreak: number
  isSelf?: boolean
}

export interface PredictionLeaderboardSnapshot {
  seasonIndex: number
  updatedAt: number
  entries: PredictionLeaderboardEntry[]
  self?: PredictionLeaderboardEntry
}

export function isMatchPredictionUnlocked(seasonIndex = 1): boolean {
  const s = Math.floor(seasonIndex)
  return s >= MATCH_PREDICTION_MIN_SEASON && s <= MATCH_PREDICTION_MAX_SEASON
}

export function beijingDateKey(at: number): string {
  const d = new Date(at + BEIJING_OFFSET_MS)
  const y = d.getUTCFullYear()
  const m = String(d.getUTCMonth() + 1).padStart(2, '0')
  const day = String(d.getUTCDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export function beijingHourOf(at: number): number {
  return new Date(at + BEIJING_OFFSET_MS).getUTCHours()
}

export function slateIdFor(dateKey: string, slot: PredictionSlotId): string {
  return `${dateKey}:${slot}`
}

export function outcomeOfScore(homeGoals: number, awayGoals: number): MatchPredictionOutcome {
  if (homeGoals > awayGoals) return 'home'
  if (homeGoals < awayGoals) return 'away'
  return 'draw'
}

export function goalsBandOf(totalGoals: number): MatchPredictionGoalsBand {
  if (totalGoals <= 1) return '0-1'
  if (totalGoals <= 3) return '2-3'
  return '4+'
}

/** 根据赛前主客战力差与主场优势计算固定参考 1X2 赔率（含约 6% 抽水）。 */
export function computePredictionOdds(homeRank: number, awayRank: number): { home: number; draw: number; away: number } {
  const diff = (homeRank - awayRank) + 18 // 轻微主场优势
  const homeWinStrength = 1 / (1 + Math.exp(-diff / 95))
  // 实力越接近，平局概率越高（约 26%–31%）
  const drawProb = Math.max(0.22, Math.min(0.32, 0.31 - Math.abs(diff) * 0.00045))
  const nonDraw = 1 - drawProb
  const homeProb = Math.max(0.18, Math.min(0.62, nonDraw * homeWinStrength))
  const awayProb = Math.max(0.18, Math.min(0.62, nonDraw * (1 - homeWinStrength)))
  const norm = homeProb + drawProb + awayProb
  const margin = 1.06
  const toOdd = (p: number) => Math.max(1.60, Math.min(4.20, Math.round((norm / (p * margin)) * 100) / 100))
  return {
    home: toOdd(homeProb),
    draw: toOdd(drawProb),
    away: toOdd(awayProb),
  }
}

/** Use only the frozen pre-match snapshot. */
export function buildPredictionBriefing(input: {
  homeRank: number
  awayRank: number
  homePos: number
  awayPos: number
  homeFormPts: number
  awayFormPts: number
}): string {
  const rankDiff = input.homeRank - input.awayRank
  const power = Math.abs(rankDiff) <= 20
    ? `双方首发战力几乎持平（${input.homeRank} 对 ${input.awayRank}）`
    : rankDiff > 0
      ? `主队首发战力略占上风（${input.homeRank} 对 ${input.awayRank}）`
      : `客队首发战力略占上风（${input.homeRank} 对 ${input.awayRank}）`
  const table = input.homePos === input.awayPos
    ? `积分榜同列第 ${input.homePos} 位`
    : `积分榜第 ${input.homePos} 对第 ${input.awayPos}`
  const formDiff = input.homeFormPts - input.awayFormPts
  const form = Math.abs(formDiff) <= 2
    ? `近 5 轮状态接近（${input.homeFormPts} 分对 ${input.awayFormPts} 分）`
    : formDiff > 0
      ? `主队近 5 轮状态更佳（${input.homeFormPts} 分对 ${input.awayFormPts} 分）`
      : `客队近 5 轮状态更佳（${input.homeFormPts} 分对 ${input.awayFormPts} 分）`
  const zone = input.homePos <= 6 && input.awayPos <= 6
    ? '争冠区焦点战：'
    : input.homePos >= 15 && input.awayPos >= 15
      ? '保级区关键战：'
      : ''
  return `${zone}${power}，${table}，${form}。`
}

export function createInitialPredictionState(): PlayerPredictionState {
  return {
    tickets: [],
    stats: {
      totalPicks: 0,
      outcomeHits: 0,
      goalsHits: 0,
      threeOfThreeCount: 0,
      perfectSweepCount: 0,
      currentFullStreak: 0,
      bestFullStreak: 0,
    },
  }
}

export function ensurePlayerPredictions(game: Pick<GameState, 'predictions'>): PlayerPredictionState {
  if (!game.predictions) {
    game.predictions = createInitialPredictionState()
  }
  return game.predictions
}

function recentFormForTeam(fixtures: readonly Fixture[], teamId: string, beforeRound: number): {
  form: ('W' | 'D' | 'L')[]
  pts: number
} {
  const played = fixtures
    .filter(f => f.played && f.round < beforeRound && (f.homeId === teamId || f.awayId === teamId))
    .sort((a, b) => b.round - a.round)
    .slice(0, 5)
  const form: ('W' | 'D' | 'L')[] = []
  let pts = 0
  for (const f of played) {
    const isHome = f.homeId === teamId
    const gf = isHome ? (f.score?.home ?? 0) : (f.score?.away ?? 0)
    const ga = isHome ? (f.score?.away ?? 0) : (f.score?.home ?? 0)
    if (gf > ga) { form.push('W'); pts += 3 }
    else if (gf === ga) { form.push('D'); pts += 1 }
    else { form.push('L') }
  }
  return { form, pts }
}

interface CandidateMatch {
  tier: TierId
  division: SeasonState
  divisionId: string
  fixture: Fixture
  kickoffAt: number
  homeRank: number
  awayRank: number
  homePos: number
  awayPos: number
  homeForm: ('W' | 'D' | 'L')[]
  awayForm: ('W' | 'D' | 'L')[]
  homeFormPts: number
  awayFormPts: number
  closenessScore: number
  tieBreaker: number
}

function teamRankOf(team: AITeam | undefined, fallback = 850): number {
  if (!team || !team.players.length) return fallback
  return Math.round(lineupRating(team.players, team.lineup))
}

function tableLookup(table: SeasonState['table']): Map<string, { pos: number; pts: number }> {
  const map = new Map<string, { pos: number; pts: number }>()
  table.forEach((row, idx) => map.set(row.teamId, { pos: idx + 1, pts: row.points }))
  return map
}

function predictionMatchId(divisionId: string, fixture: Pick<Fixture, 'round' | 'homeId' | 'awayId'>): string {
  return `${divisionId}:r${fixture.round}-${fixture.homeId}-${fixture.awayId}`
}

function buildCandidatesForHour(input: {
  world: WorldState
  teamsById: ReadonlyMap<string, AITeam>
  humanClubIds: ReadonlySet<string>
  dateKey: string
  slot: PredictionSlotId
  targetHour: number
  now: number
}): CandidateMatch[] {
  const { world, teamsById, humanClubIds, dateKey, slot, targetHour } = input
  const candidates: CandidateMatch[] = []
  const worldSeed = world.divisions[0]?.seed ?? world.seasonIndex * 9973
  for (let divIdx = 0; divIdx < world.divisions.length; divIdx++) {
    const division = world.divisions[divIdx]
    const tier: TierId = division.tier ?? 'division2'
    const divisionId = `${tier}-${divIdx}`
    const tableMap = tableLookup(division.table)
    for (const fixture of division.fixtures) {
      if (fixture.played) continue
      if (fixture.homeId === 'player' || fixture.awayId === 'player') continue
      if (humanClubIds.has(fixture.homeId) || humanClubIds.has(fixture.awayId)) continue
      const kickoffAt = Number.isFinite(fixture.kickoffAt) ? fixture.kickoffAt! : seasonRoundKickoff(division, fixture.round)
      if (beijingDateKey(kickoffAt) !== dateKey) continue
      if (beijingHourOf(kickoffAt) !== targetHour) continue
      if (kickoffAt - LINEUP_LOCK_MS <= input.now) continue

      const homeTeam = teamsById.get(fixture.homeId)
      const awayTeam = teamsById.get(fixture.awayId)
      const homeRank = teamRankOf(homeTeam)
      const awayRank = teamRankOf(awayTeam)
      const homeRow = tableMap.get(fixture.homeId) ?? { pos: 10, pts: 0 }
      const awayRow = tableMap.get(fixture.awayId) ?? { pos: 10, pts: 0 }
      const homeRecent = recentFormForTeam(division.fixtures, fixture.homeId, fixture.round)
      const awayRecent = recentFormForTeam(division.fixtures, fixture.awayId, fixture.round)

      const powerGap = Math.abs(homeRank - awayRank)
      const tableGap = Math.abs(homeRow.pts - awayRow.pts) * 4
      const formGap = Math.abs(homeRecent.pts - awayRecent.pts) * 6
      let score = powerGap * 0.55 + tableGap * 0.30 + formGap * 0.15
      const bothTop6 = homeRow.pos <= 6 && awayRow.pos <= 6
      const bothBottom6 = homeRow.pos >= 15 && awayRow.pos >= 15
      if (bothTop6 || bothBottom6) score *= 0.95

      const matchId = predictionMatchId(divisionId, fixture)
      const tieSeed = splitSeed(worldSeed, `prediction-${world.seasonIndex}-${dateKey}-${slot}-${matchId}`)
      candidates.push({
        tier,
        division,
        divisionId,
        fixture,
        kickoffAt,
        homeRank,
        awayRank,
        homePos: homeRow.pos,
        awayPos: awayRow.pos,
        homeForm: homeRecent.form,
        awayForm: awayRecent.form,
        homeFormPts: homeRecent.pts,
        awayFormPts: awayRecent.pts,
        closenessScore: score,
        tieBreaker: tieSeed,
      })
    }
  }
  return candidates.sort((a, b) => a.closenessScore - b.closenessScore || a.tieBreaker - b.tieBreaker)
}

function toPredictionFixture(
  candidate: CandidateMatch,
  slotIndex: 0 | 1 | 2,
  world: WorldState,
  teamsById: ReadonlyMap<string, AITeam>,
): DailyPredictionFixture {
  const { division, divisionId, fixture, kickoffAt } = candidate
  const homeClub = world.clubs.find(c => c.id === fixture.homeId)
  const awayClub = world.clubs.find(c => c.id === fixture.awayId)
  const homeTeam = teamsById.get(fixture.homeId)
  const awayTeam = teamsById.get(fixture.awayId)
  const env = leagueRoundEnvironment(division, fixture.round)
  return {
    slotIndex,
    tier: candidate.tier,
    divisionId,
    round: fixture.round,
    matchId: predictionMatchId(divisionId, fixture),
    kickoffAt,
    lockAt: kickoffAt - LINEUP_LOCK_MS,
    homeId: fixture.homeId,
    homeName: homeClub?.name ?? homeTeam?.name ?? fixture.homeId,
    homeColor: homeClub?.color ?? homeTeam?.color ?? '#34d399',
    awayId: fixture.awayId,
    awayName: awayClub?.name ?? awayTeam?.name ?? fixture.awayId,
    awayColor: awayClub?.color ?? awayTeam?.color ?? '#62aef5',
    homeRank: candidate.homeRank,
    awayRank: candidate.awayRank,
    homePos: candidate.homePos,
    awayPos: candidate.awayPos,
    homeForm: candidate.homeForm,
    awayForm: candidate.awayForm,
    envSummary: env ? officialEnvironmentSummary(env) : undefined,
    briefing: buildPredictionBriefing({
      homeRank: candidate.homeRank,
      awayRank: candidate.awayRank,
      homePos: candidate.homePos,
      awayPos: candidate.awayPos,
      homeFormPts: candidate.homeFormPts,
      awayFormPts: candidate.awayFormPts,
    }),
    odds: computePredictionOdds(candidate.homeRank, candidate.awayRank),
  }
}

/**
 * 为指定日期与档期（day=14:00 / night=22:00）生成 1 期（3 场）纯 AI vs AI 预测题单。
 * 若该日期/档期无可排定的未开球 AI vs AI 比赛（例如休赛期），返回 null。
 */
export function selectPredictionSlateFromWorld(input: {
  world: WorldState
  teams: readonly AITeam[] | Readonly<Record<string, AITeam>>
  humanClubIds?: ReadonlySet<string>
  dateKey: string
  slot: PredictionSlotId
  now: number
}): DailyPredictionSlate | null {
  const { world, dateKey, slot, now } = input
  if (!isMatchPredictionUnlocked(world.seasonIndex)) return null
  const humanClubIds = input.humanClubIds ?? new Set<string>()
  const teamsById = new Map<string, AITeam>()
  if (Array.isArray(input.teams)) {
    for (const t of input.teams) teamsById.set(t.id, t)
  } else {
    for (const [id, t] of Object.entries(input.teams)) teamsById.set(id, t)
  }

  const slotMeta = PREDICTION_SLOT_META[slot]
  const hoursToTry = [slotMeta.bjtHour, ...slotMeta.fallbackHours]
  const pickedByTier = new Map<TierId, CandidateMatch>()
  const allPool: CandidateMatch[] = []
  const usedMatchIds = new Set<string>()

  for (const hour of hoursToTry) {
    const batch = buildCandidatesForHour({ world, teamsById, humanClubIds, dateKey, slot, targetHour: hour, now })
    for (const item of batch) {
      const mid = predictionMatchId(item.divisionId, item.fixture)
      if (usedMatchIds.has(mid)) continue
      allPool.push(item)
      if (!pickedByTier.has(item.tier)) {
        pickedByTier.set(item.tier, item)
        usedMatchIds.add(mid)
      }
    }
    if (pickedByTier.size === TIER_ORDER.length) break
  }

  const chosen: CandidateMatch[] = []
  for (const tier of TIER_ORDER) {
    const hit = pickedByTier.get(tier)
    if (hit) chosen.push(hit)
  }
  // 极端兜底：某级别无 AI vs AI 场次时，从其余级别次优候选补齐至 3 场
  if (chosen.length < 3) {
    const pickedIds = new Set(chosen.map(c => predictionMatchId(c.divisionId, c.fixture)))
    for (const extra of allPool) {
      if (chosen.length >= 3) break
      const mid = predictionMatchId(extra.divisionId, extra.fixture)
      if (pickedIds.has(mid)) continue
      pickedIds.add(mid)
      chosen.push(extra)
    }
  }
  if (!chosen.length) return null

  const fixtures = chosen.map((c, idx) => toPredictionFixture(c, idx as 0 | 1 | 2, world, teamsById))
  const earliestKickoff = Math.min(...fixtures.map(f => f.kickoffAt))
  const earliestLock = Math.min(...fixtures.map(f => f.lockAt))

  return {
    slateId: slateIdFor(dateKey, slot),
    dateKey,
    slot,
    seasonIndex: world.seasonIndex,
    createdAt: now,
    kickoffAt: earliestKickoff,
    lockAt: earliestLock,
    fixtures,
  }
}

/** 尝试根据共享世界最新赛果回填并结算一个预测期次，返回是否有状态变化。 */
export function settlePredictionSlateFromWorld(
  slate: DailyPredictionSlate,
  world: WorldState,
  now: number,
): boolean {
  if (slate.settledAt) return false
  let changed = false
  let allSettled = slate.fixtures.length > 0
  for (const item of slate.fixtures) {
    if (item.settled) continue
    let match: Fixture | undefined
    for (const div of world.divisions) {
      if ((div.tier ?? 'division2') !== item.tier) continue
      match = div.fixtures.find(f => f.round === item.round && f.homeId === item.homeId && f.awayId === item.awayId)
      if (match) break
    }
    if (match?.played && match.score) {
      item.settled = {
        homeGoals: match.score.home,
        awayGoals: match.score.away,
        outcome: outcomeOfScore(match.score.home, match.score.away),
        goalsBand: goalsBandOf(match.score.home + match.score.away),
      }
      if (match.scorers?.length) item.scorers = match.scorers.map(({ name, goals }) => ({ name, goals }))
      if (typeof match.matchId === 'string' && match.matchId) {
        item.replayRecordId = match.matchId
      }
      changed = true
    } else {
      allSettled = false
    }
  }
  if (allSettled && !slate.settledAt) {
    slate.settledAt = now
    changed = true
  }
  return changed
}

/** 在共享世界上刷新今日（及尚未结算的历史）白昼/夜场两期预测题单。 */
export function refreshWorldPredictionSlates(input: {
  slates: DailyPredictionSlate[]
  world: WorldState
  teams: readonly AITeam[] | Readonly<Record<string, AITeam>>
  humanClubIds?: ReadonlySet<string>
  now: number
}): { slates: DailyPredictionSlate[]; changed: boolean } {
  const { world, teams, humanClubIds, now } = input
  const slates = input.slates
  let changed = false

  // 1. 先结算已有未完结的期次（含 S7 换季到 S8 后遗留的未结算期次）
  for (const slate of slates) {
    if (slate.settledAt) continue
    if (slate.seasonIndex !== world.seasonIndex && slate.seasonIndex !== world.seasonIndex - 1) continue
    if (settlePredictionSlateFromWorld(slate, world, now)) changed = true
  }

  if (!isMatchPredictionUnlocked(world.seasonIndex)) return { slates, changed }

  // 2. 确保今日（以及若今日 22:00 已过则可预开明日白昼档）存在白昼档与夜场档
  const todayKey = beijingDateKey(now)
  const dateKeys = [todayKey]
  if (beijingHourOf(now) >= 22) {
    dateKeys.push(beijingDateKey(now + DAY_MS))
  }
  for (const dateKey of dateKeys) {
    for (const slot of PREDICTION_SLOTS) {
      const id = slateIdFor(dateKey, slot)
      if (slates.some(s => s.slateId === id && s.seasonIndex === world.seasonIndex)) continue
      const created = selectPredictionSlateFromWorld({ world, teams, humanClubIds, dateKey, slot, now })
      if (created) {
        slates.push(created)
        changed = true
      }
    }
  }

  // 3. 按开球时间升序排列，保留最近 MAX_STORED_SLATES 期
  if (slates.length > MAX_STORED_SLATES) {
    slates.sort((a, b) => a.kickoffAt - b.kickoffAt)
    slates.splice(0, slates.length - MAX_STORED_SLATES)
    changed = true
  }
  return { slates, changed }
}

/** 校验并提交（或封盘前修改）玩家的一期预测单。 */
export function validateAndSubmitPredictionTicket(
  game: GameState,
  slate: DailyPredictionSlate,
  rawPicks: readonly PlayerPredictionPick[],
  now: number,
): { ok: true; ticket: PlayerPredictionTicket; deltaGold: number } | { ok: false; error: string } {
  const seasonIndex = game.world?.seasonIndex ?? game.season.index
  if (!isMatchPredictionUnlocked(seasonIndex)) {
    const msg = Math.floor(seasonIndex) > MATCH_PREDICTION_MAX_SEASON
      ? '每日赛事预测已于第 7 赛季结束，第 8 赛季起开放全新赛季活动'
      : `每日赛事预测将于第 ${MATCH_PREDICTION_MIN_SEASON} 赛季开放`
    return { ok: false, error: msg }
  }
  if (slate.settledAt) return { ok: false, error: '本期赛事预测已结算' }
  if (now >= slate.lockAt) return { ok: false, error: '本期预测已封盘，无法提交或修改' }
  if (!Array.isArray(rawPicks) || rawPicks.length === 0) {
    return { ok: false, error: '请至少选择 1 场比赛的胜平负预测' }
  }

  const tier: TierId = game.season?.tier ?? 'division2'
  const fixtureMap = new Map(slate.fixtures.map(f => [f.matchId, f]))
  const seen = new Set<string>()
  const cleanPicks: PlayerPredictionPick[] = []

  for (const p of rawPicks) {
    if (!p || typeof p.matchId !== 'string' || !fixtureMap.has(p.matchId)) {
      return { ok: false, error: '包含无效的预测场次' }
    }
    if (seen.has(p.matchId)) return { ok: false, error: '同一场比赛不可重复投注' }
    seen.add(p.matchId)
    if (p.outcome !== 'home' && p.outcome !== 'draw' && p.outcome !== 'away') {
      return { ok: false, error: '请选择有效的胜平负结果' }
    }
    if (p.goalsBand !== undefined && p.goalsBand !== '0-1' && p.goalsBand !== '2-3' && p.goalsBand !== '4+') {
      return { ok: false, error: '请选择有效的总进球区间' }
    }
    const stake = Number(p.stake ?? 0)
    if (!PREDICTION_STAKES.includes(stake)) {
      return { ok: false, error: '注码档位无效，请重新选择免费档、轻注或重注' }
    }
    cleanPicks.push({
      matchId: p.matchId,
      outcome: p.outcome,
      ...(p.goalsBand ? { goalsBand: p.goalsBand } : {}),
      stake,
    })
  }

  const totalStake = cleanPicks.reduce((sum, p) => sum + p.stake, 0)
  const eco = economyOf(game)
  const hasArrears = (eco.ffpTaxArrears ?? 0) > 0 || (eco.transferDebtArrears ?? 0) > 0 || (eco.wageArrears ?? 0) > 0
  if (totalStake > 0 && hasArrears) {
    return { ok: false, error: '俱乐部存在未结清欠薪/欠税/欠款，当前仅可使用免费档参与预测' }
  }

  const state = ensurePlayerPredictions(game)
  const existingIdx = state.tickets.findIndex(t => t.slateId === slate.slateId && t.seasonIndex === slate.seasonIndex)
  const existing = existingIdx >= 0 ? state.tickets[existingIdx] : undefined
  if (existing?.settled) return { ok: false, error: '本期预测已结算，不可修改' }
  const prevStake = existing ? existing.picks.reduce((sum, p) => sum + p.stake, 0) : 0
  const deltaGold = totalStake - prevStake
  if (deltaGold > 0 && eco.balance < deltaGold) {
    return { ok: false, error: `俱乐部余额不足（还需 ${deltaGold.toLocaleString()} 金币，可改选免费档或低档）` }
  }

  eco.balance -= deltaGold
  const ticket: PlayerPredictionTicket = {
    slateId: slate.slateId,
    dateKey: slate.dateKey,
    slot: slate.slot,
    seasonIndex: slate.seasonIndex,
    tier,
    submittedAt: now,
    picks: cleanPicks,
  }
  if (existingIdx >= 0) state.tickets[existingIdx] = ticket
  else state.tickets.unshift(ticket)
  if (state.tickets.length > MAX_STORED_TICKETS) state.tickets.length = MAX_STORED_TICKETS
  return { ok: true, ticket, deltaGold }
}

/** 幂等结算玩家所有已完结但未派奖的预测单。 */
export function settlePlayerPredictionTickets(
  game: GameState,
  slates: readonly DailyPredictionSlate[],
  now: number,
): PlayerPredictionTicket[] {
  const state = game.predictions
  if (!state || !state.tickets.length) return []
  const slateById = new Map(slates.map(s => [`${s.seasonIndex}:${s.slateId}`, s]))
  const settledNow: PlayerPredictionTicket[] = []
  const eco = economyOf(game)
  ensureShop(game)

  // 按提交时间从旧到新结算，确保连胜纪录顺序准确
  const pending = state.tickets
    .filter(t => !t.settled)
    .sort((a, b) => a.submittedAt - b.submittedAt)

  for (const ticket of pending) {
    const slate = slateById.get(`${ticket.seasonIndex}:${ticket.slateId}`)
    if (!slate || !slate.settledAt) continue
    const fixtureById = new Map(slate.fixtures.map(f => [f.matchId, f]))
    if (!ticket.picks.every(p => fixtureById.get(p.matchId)?.settled)) continue

    let outcomeHits = 0
    let goalsHits = 0
    let payoutGold = 0
    let bonusShopPoints = 0
    const tier: TierId = ticket.tier ?? game.season?.tier ?? 'division2'

    for (const pick of ticket.picks) {
      const fix = fixtureById.get(pick.matchId)!
      const res = fix.settled!
      const hitOutcome = pick.outcome === res.outcome
      const hitGoals = Boolean(pick.goalsBand && pick.goalsBand === res.goalsBand)
      if (hitOutcome) {
        outcomeHits++
        if (pick.stake > 0) {
          payoutGold += Math.round(pick.stake * fix.odds[pick.outcome])
        } else {
          payoutGold += PREDICTION_FREE_HIT_GOLD[tier] ?? PREDICTION_FREE_HIT_GOLD.division2
        }
      }
      if (hitGoals) {
        goalsHits++
        if (pick.stake > 0) {
          payoutGold += Math.round(pick.stake * PREDICTION_GOALS_BAND_MULTIPLIER[pick.goalsBand!])
        } else {
          bonusShopPoints += PREDICTION_FREE_GOALS_SHOP_POINTS
        }
      }
    }

    const fullCard = ticket.picks.length >= 3 && slate.fixtures.length >= 3
    const sweepHit = fullCard && outcomeHits === 3
    const goalsSweepHit = fullCard && goalsHits === 3
    const perfectSweep = sweepHit && goalsSweepHit
    const totalStake = ticket.picks.reduce((s, p) => s + p.stake, 0)

    let bonusGold = 0
    if (sweepHit) {
      if (totalStake > 0) {
        bonusGold += Math.round(payoutGold * PREDICTION_SWEEP_BONUS_RATE)
      } else {
        bonusGold += PREDICTION_FREE_SWEEP_GOLD[tier] ?? PREDICTION_FREE_SWEEP_GOLD.division2
        bonusShopPoints += PREDICTION_FREE_SWEEP_SHOP_POINTS
      }
    }
    if (goalsSweepHit) {
      bonusShopPoints += PREDICTION_GOALS_SWEEP_SHOP_POINTS
    }
    let bonusYouthRefreshTickets = 0
    if (perfectSweep) {
      bonusShopPoints += PREDICTION_PERFECT_SWEEP_SHOP_POINTS
      bonusYouthRefreshTickets = 1
      game.youthRefreshTickets = (game.youthRefreshTickets ?? 0) + bonusYouthRefreshTickets
    }

    eco.balance += payoutGold + bonusGold
    if (bonusShopPoints > 0) game.shop!.points += bonusShopPoints

    ticket.settled = {
      outcomeHits,
      goalsHits,
      totalPicked: ticket.picks.length,
      payoutGold,
      bonusGold,
      bonusShopPoints,
      sweepHit,
      goalsSweepHit,
      perfectSweep,
      ...(bonusYouthRefreshTickets > 0 ? { bonusYouthRefreshTickets } : {}),
      claimedAt: now,
    }

    state.stats.totalPicks += ticket.picks.length
    state.stats.outcomeHits += outcomeHits
    state.stats.goalsHits += goalsHits
    if (sweepHit) {
      state.stats.threeOfThreeCount += 1
      state.stats.currentFullStreak += 1
      if (state.stats.currentFullStreak > state.stats.bestFullStreak) {
        state.stats.bestFullStreak = state.stats.currentFullStreak
      }
    } else if (fullCard) {
      state.stats.currentFullStreak = 0
    }
    if (perfectSweep) {
      state.stats.perfectSweepCount += 1
      unlockClubTitle(game, PREDICTION_TITLE_PROPHET)
    }
    if (state.stats.threeOfThreeCount >= PREDICTION_MASTER_SWEEP_TARGET) {
      unlockClubTitle(game, PREDICTION_TITLE_MASTER)
    }

    settledNow.push(ticket)
  }
  return settledNow
}

/** 构造全服神预测榜（按命中总数 → 三场全中次数 → 命中率排序）。 */
export function buildPredictionLeaderboard(
  participants: readonly { accountId: string; clubName: string; stats?: PlayerPredictionStats }[],
  seasonIndex: number,
  selfAccountId: string | undefined,
  now: number,
): PredictionLeaderboardSnapshot {
  const rows = participants
    .filter(p => (p.stats?.totalPicks ?? 0) > 0)
    .map(p => {
      const s = p.stats!
      const hitRate = s.totalPicks > 0 ? Math.round((s.outcomeHits / s.totalPicks) * 1000) / 10 : 0
      return {
        rank: 0,
        accountId: p.accountId,
        clubName: p.clubName,
        outcomeHits: s.outcomeHits,
        totalPicks: s.totalPicks,
        hitRate,
        threeOfThreeCount: s.threeOfThreeCount,
        perfectSweepCount: s.perfectSweepCount,
        bestFullStreak: s.bestFullStreak,
        ...(p.accountId === selfAccountId ? { isSelf: true } : {}),
      }
    })
    .sort((a, b) =>
      b.outcomeHits - a.outcomeHits
      || b.threeOfThreeCount - a.threeOfThreeCount
      || b.hitRate - a.hitRate
      || b.perfectSweepCount - a.perfectSweepCount
      || a.clubName.localeCompare(b.clubName),
    )

  rows.forEach((row, idx) => { row.rank = idx + 1 })
  const self = selfAccountId ? rows.find(r => r.accountId === selfAccountId) : undefined
  return {
    seasonIndex,
    updatedAt: now,
    entries: rows.slice(0, 30),
    ...(self ? { self } : {}),
  }
}

/** 单机离线模式：基于本地存档 world 同步生成/结算当前日期的白昼与夜场两期预测题单。 */
export function ensureOfflinePredictionSlates(game: GameState, now: number): DailyPredictionSlate[] {
  if (!isMatchPredictionUnlocked(game.world?.seasonIndex ?? game.season.index)) return []
  const world = game.world
  if (!world) return []
  const cache = (game as GameState & { offlinePredictionSlates?: DailyPredictionSlate[] })
  const slates = cache.offlinePredictionSlates ?? (cache.offlinePredictionSlates = [])
  const { slates: updated } = refreshWorldPredictionSlates({
    slates,
    world,
    teams: game.aiTeams,
    humanClubIds: new Set(['player']),
    now,
  })
  settlePlayerPredictionTickets(game, updated, now)
  return updated
}
