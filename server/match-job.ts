import crypto from 'node:crypto'
import type { AITeam, AutoSubPlan, Chemistry, FfpState, Fixture, MatchRecord, ScheduledMatchShout, Suspension, TierId } from '../src/game/types.ts'
import type { FfpEvaluation } from '../src/game/ffp.ts'
import { MatchEngine } from '../src/game/match/engine.ts'
import { PesEngine, type GameEngine } from '../src/game/pes/engine.ts'
import type { MatchState } from '../src/game/match/types.ts'
import {
  effectiveTemperatureConditionScale,
  matchEnvironmentPhysics,
  type MatchEnvironment,
} from '../src/game/match/environment.ts'
import { createMatchRecord, fixtureScorers, playersAtPerformance, teamInputFromAI } from '../src/game/match/setup.ts'
import { sanitizeAutoSubPlan } from '../src/game/match/management.ts'
import { BENCH_SIZE } from '../src/game/squad.ts'
import { prepareMatchInjuries } from '../src/game/injury.ts'
import { facilityLevel, isFacilityAvailable } from '../src/game/economy.ts'
import { LEAGUE_REALTIME_MS, LOGIC_MATCH_SECONDS, matchPlaybackRealSeconds } from '../src/game/match/time.ts'
import { matchConditionLoss } from '../src/game/condition.ts'
import { conditioningConditionLossScale } from '../src/game/position-complex.ts'
import { effectiveMatchConditionFactor } from '../src/game/pes/tactical-plan.ts'
import { recordPesTrace } from '../src/game/pes/trace.ts'
import type { SeasonCupId, SeasonCupStage } from '../src/game/season-cups.ts'
import { CLASSIC_CUP_ID } from '../src/game/events/classic-cup.ts'
import { packMatchTrace, traceRevOf } from './match-trace-store.ts'

export type MatchBook = {
  injuries: Record<string, number>
  /** Original injury expirations, used to discard stale copies after treatment. */
  healedInjuries?: Record<string, number>
  suspensions: Record<string, Suspension>
  yellowCounts: Record<string, number>
  appearances: Record<string, number[]>
  conditionAt: Record<string, number>
  chemistry?: Chemistry
  /** 正式杯赛的纪律记录按赛事隔离，不能混进联赛停赛。 */
  cupDiscipline?: Partial<Record<SeasonCupId, { suspensions: Record<string, Suspension>; yellowCounts: Record<string, number> }>>
}
export const emptyMatchBook = (): MatchBook => ({ injuries: {}, suspensions: {}, yellowCounts: {}, appearances: {}, conditionAt: {}, chemistry: {} })

export type LockedTeam = {
  staffEffects?: Pick<import('../src/game/match/types.ts').MatchTeamInput,
    'awayComposureBonus' | 'injuryRiskMultiplier' | 'injuryDurationMultiplier'>
  rivals?: { opponentId: string; label: string }[]
  team: AITeam
  chemistry?: Record<string, number>
  chemistryBonds?: Record<string, import('../src/game/types.ts').PairChemistryBond>
  chemistryLocks?: Record<string, string[]>
  chemistryBondVersion?: 1
  autoSubs?: AutoSubPlan
  injuries: Record<string, number>
  suspended: string[]
  medical: number
  tacticsStage?: number
  stadiumStage?: number
  weatherStage?: number
  positionComplex?: Partial<Record<import('../src/game/types.ts').PositionFacilityId, number>>
  /** 锁定时的教练账号，用于避免中途接管重复获得历史战报/荣誉。 */
  coachId?: string
  /** 锁定时这支队能发挥几成（欠薪 0.5）；没有这一项按 1 算。 */
  performance?: number
  /** 没有教练的电脑球队：体能低于 80 的先休息。有教练的按教练排的阵容。 */
  ai?: boolean
  /** 超过 3 天未上线的玩家球队：由 AI 自动轮换体能低/伤停球员并接管赛中换人，仍走 PES 引擎保留战术与回放。 */
  aiTakeover?: boolean
  /** 服务端已在锁阵时完成 AI 首发修复：重算/回放直接沿用，不再旋转或二次重排。 */
  lineupLocked?: boolean
  /** 内部机制（见 legend-coach-bond.ts）：锁定时已解析的本赛季教练磨合名单；旧任务没有这一项则不生效。 */
  coachBond?: readonly string[]
  /** S5+ 锁阵时计算并冻结的 FFP 本轮帽额/档位评估快照。 */
  ffpSnapshot?: FfpEvaluation
  /** 锁阵评估前附带的 FFP 上下文（入队评估后移除）。 */
  ffpMeta?: { tier: TierId; accountId?: string; ffp?: FfpState }
  /** 本队球员锁阵时冻结的满意度执行效应。 */
  satisfactionEffects?: Readonly<Record<string, import('../src/game/satisfaction-effects.ts').SatisfactionMatchEffect>>
  /** 锁阵时冻结的定位球 v2 方案。 */
  setPieceRoutines?: import('../src/game/set-piece-routines.ts').SetPieceRoutines
  /** 锁阵时冻结的 AI 追逐未解锁杯赛/成就上限意图。 */
  aiCeilingChase?: import('../src/game/types.ts').AICeilingChase
  /** 超级AI（LLM 执教）锁阵时冻结的赛前计划：轮换阈值、预约喊话与控体标记；阵容与战术原样保留。 */
  superAi?: { restBelow: number; shouts: import('../src/game/super-ai.ts').SuperAiShout[]; conserveStamina?: boolean }
}
export type MatchJob = {
  derbyLabel?: string
  id: string
  season: number
  divisionId: string
  round: number
  /** 缺省为旧版联赛任务；正式杯赛使用独立赛事与对阵 ID。 */
  competition?: {
    kind: 'seasonCup'
    cupId: SeasonCupId
    fixtureId: string
    stage?: SeasonCupStage
    leg?: 1 | 2
    /** 新锁定的决胜场才启用加时；排队中的旧任务沿用原规则。 */
    extraTimeVersion?: 1
    aggregateOffset?: { home: number; away: number }
  }
  classicFixtureId?: string
  kickoffAt: number
  lockedAt: number
  seed: number
  gameDayMs: number
  /** S5 起正式赛的固定环境快照；S1–S4 与旧任务缺省 = 标准晴夜草皮。 */
  environment?: MatchEnvironment
  /** 没标记的旧任务重算时不引入新教练加成。 */
  legendCoachVersion?: 1
  home: LockedTeam
  away: LockedTeam
  /** 10 分钟联机直播期间由双方教练发起的带时间戳喊话列表，重算后同步回赛果与赛后 2D 回放。 */
  liveShouts?: ScheduledMatchShout[]
}
export type MatchJobResult = {
  id: string
  /**
   * 有教练参与的比赛用画面同款的 PES 引擎算，这里存开球那一刻的初始引擎状态：
   * 浏览器拿它按现实时钟回放整场（同一份种子和输入，回放和最终比分一致）。纯电脑对电脑的比赛没有。
   */
  initialState?: MatchState
  record: MatchRecord
  fixture: Pick<Fixture, 'score' | 'shootout' | 'matchId' | 'scorers' | 'assisters' | 'autoSimulated'>
  injuries: Record<string, number>
  conditionLoss: Record<string, number>
  appearances: Record<string, number>
  cards: { card: 'yellow' | 'red'; playerId: string }[]
}

export function matchJobId(season: number, divisionId: string, fixture: Pick<Fixture, 'round' | 'homeId' | 'awayId'>): string {
  return `q-${crypto.createHash('sha256').update(JSON.stringify([season, divisionId, fixture.round, fixture.homeId, fixture.awayId])).digest('hex')}`
}

/** 与旧联赛 ID 分离；相同杯赛对阵重试时仍使用同一任务。 */
export function seasonCupJobId(season: number, cupId: SeasonCupId, fixtureId: string): string {
  return `q-${crypto.createHash('sha256').update(JSON.stringify(['seasonCup', season, cupId, fixtureId])).digest('hex')}`
}

export function matchPublicationAt(job: Pick<MatchJob, 'kickoffAt'>, record: Pick<MatchRecord, 'playbackSeconds' | 'durationSeconds'>): number {
  const playback = record.playbackSeconds
  // A short tail gives the last animated kick/checkpoint time to reach both clients.
  return job.kickoffAt + (playback && playback > (record.durationSeconds ?? LOGIC_MATCH_SECONDS)
    ? Math.ceil(matchPlaybackRealSeconds(playback, record.durationSeconds) * 1000) + 2000
    : LEAGUE_REALTIME_MS)
}

/** 正式赛是否至少一方由真人教练参与（AI 临时接管的真人球队仍算）。 */
export function hasHumanParticipant(job: Pick<MatchJob, 'home' | 'away'>): boolean {
  return !job.home.ai || !job.away.ai
}

/** 纯计算（含可选服务端权威 2D 直播轨迹）：只读锁定快照，不访问账号、共享世界、网络或真实时钟。 */
export function computeMatchJobWithTrace(
  job: MatchJob,
  options: { recordTrace?: boolean } = {},
): { result: MatchJobResult; trace?: Buffer } {
  const input = (locked: LockedTeam) => {
    // 欠薪的球队按锁定时的状态只发挥一半（见 economy.ts）。
    const factor = locked.performance ?? 1
    const baseTeam = locked.team.lineup.bench.length > BENCH_SIZE
      ? { ...locked.team, lineup: { ...locked.team.lineup, bench: locked.team.lineup.bench.slice(0, BENCH_SIZE) } }
      : locked.team
    const squad = factor < 1 ? { ...baseTeam, players: playersAtPerformance(baseTeam.players, factor) } : baseTeam
    const injured = new Set(Object.entries(locked.injuries).filter(([, until]) => until > job.kickoffAt).map(([id]) => id))
    const team = teamInputFromAI(squad, new Set(locked.suspended), {
      rotate: !locked.lineupLocked && !!(locked.ai || locked.aiTakeover),
      tacticsStage: locked.tacticsStage,
      injured,
      aiCoach: !!(locked.ai || locked.aiTakeover),
      ...(locked.aiCeilingChase ? { aiCeilingChase: { ...locked.aiCeilingChase } } : {}),
      preserveLineupTactics: !!locked.aiTakeover || !!locked.superAi || !!job.classicFixtureId,
      // 旧任务没有 lineupLocked，保持旧行为；新任务的最终首发已由 scheduler 修好。
      repairLineup: false,
      legendCoaches: job.legendCoachVersion === 1,
      ...(locked.coachBond?.length ? { coachBondIds: [...locked.coachBond] } : {}),
      ...(locked.satisfactionEffects ? { satisfactionEffects: locked.satisfactionEffects } : {}),
      ...(locked.setPieceRoutines ? { setPieceRoutines: locked.setPieceRoutines } : {}),
    })
    if (locked.chemistry) team.chemistry = { ...locked.chemistry }
    if (job.season >= 7 && !job.classicFixtureId && locked.staffEffects) {
      team.injuryDurationMultiplier = locked.staffEffects.injuryDurationMultiplier
      team.injuryRiskMultiplier = locked.staffEffects.injuryRiskMultiplier
      if (locked === job.away) team.awayComposureBonus = locked.staffEffects.awayComposureBonus
    }
    if (locked.chemistryBonds) team.chemistryBonds = structuredClone(locked.chemistryBonds)
    if (locked.chemistryLocks) team.chemistryLocks = structuredClone(locked.chemistryLocks)
    if (locked.chemistryBondVersion) team.chemistryBondVersion = locked.chemistryBondVersion
    if (locked.autoSubs) team.autoSubs = (job.classicFixtureId || locked.team.lineup.bench.length > BENCH_SIZE)
      ? sanitizeAutoSubPlan(squad.players, { ...squad.lineup,
          starters: team.starters.map(({ player, role, slotId }) => ({ playerId: player.id, role, slotId })), bench: team.bench.map(p => p.id) }, locked.autoSubs)
      : structuredClone(locked.autoSubs)
    return team
  }
  // 至少一方有教练：开球后要把整场当直播放给教练看，必须用和画面同一个的 PES 引擎。
  // 两支电脑球队互踢没人看，沿用便宜的整步引擎，只要赛果。
  const live = hasHumanParticipant(job)
  const isSeasonCup = job.competition?.kind === 'seasonCup'
  // 小组赛和两回合首回合允许平局（无点球）；单场淘汰赛和两回合次回合按总比分决胜（总分平点球）。
  const knockout = job.classicFixtureId ? job.round >= 4 : isSeasonCup && job.competition?.stage !== 'group' && job.competition?.leg !== 1
  const shootoutOffset = knockout ? job.competition?.aggregateOffset : undefined
  const home = input(job.home), away = input(job.away)
  if (typeof job.home.stadiumStage === 'number' && job.home.stadiumStage > 0) home.stadiumStage = job.home.stadiumStage
  if (isFacilityAvailable('weather', job.season)) {
    if (typeof job.home.weatherStage === 'number' && job.home.weatherStage > 0) {
      home.weatherStage = job.home.weatherStage
      home.weatherHomeAdvantage = true
    }
    if (typeof job.away.weatherStage === 'number' && job.away.weatherStage > 0) away.weatherStage = job.away.weatherStage
  }
  if (!job.classicFixtureId && job.season >= 6) {
    if (job.home.positionComplex && Object.keys(job.home.positionComplex).length) home.positionComplex = { ...job.home.positionComplex }
    if (job.away.positionComplex && Object.keys(job.away.positionComplex).length) away.positionComplex = { ...job.away.positionComplex }
  }
  const extraTimeVersion = knockout ? (job.classicFixtureId ? 1 : job.competition?.extraTimeVersion) : undefined
  const environment = job.environment ? { environment: structuredClone(job.environment) } : {}
  const engine: GameEngine = (live || job.classicFixtureId)
    ? new PesEngine({ seed: job.seed, ...environment, home, away, knockout, extraTimeVersion, ...(shootoutOffset ? { shootoutOffset } : {}), durationSeconds: LOGIC_MATCH_SECONDS, offside: true })
    : new MatchEngine({ seed: job.seed, ...environment, home, away, knockout, extraTimeVersion, ...(shootoutOffset ? { shootoutOffset } : {}), durationSeconds: LOGIC_MATCH_SECONDS, offside: true, recordPlayback: false, rulesVersion: 2, keeperOnTargetXg: true, homeAtmosphereScale: 0.5, rebalanceV2: true, normalShotGoalBase: 0.28 })
  if (job.derbyLabel) for (const team of engine.state.teams) team.derby = true
  prepareMatchInjuries(engine.state, { ...job.home.injuries, ...job.away.injuries }, job.kickoffAt)
  // 超级AI 的预约喊话在锁阵时写进 liveShouts；电脑对电脑的比赛也要执行。
  if ((live || job.home.superAi || job.away.superAi) && job.liveShouts?.length) engine.scheduleShouts(job.liveShouts)
  const initialState = live ? engine.serialize() : undefined
  const recorded = live && options.recordTrace !== false
    ? recordPesTrace(engine as PesEngine, traceRevOf(job.liveShouts))
    : null
  const state = recorded ? recorded.state : engine.simulate()
  const injuries: Record<string, number> = {}
  for (const entry of state.log) {
    const injury = entry.type === 'injury' ? entry.injury : undefined
    if (!injury?.personId || !(injury.recoveryDays > 0)) continue
    const medical = entry.team === 'home' ? job.home.medical : job.away.medical
    const days = Math.max(1, Math.ceil(injury.recoveryDays * (1 - 0.08 * (facilityLevel(medical) - 1))))
    const until = job.kickoffAt + matchPlaybackRealSeconds(entry.clock, state.durationSeconds) * 1000 + days * job.gameDayMs
    injury.recoveryDays = days
    injury.recoverAt = until
    injuries[injury.personId] = Math.max(injuries[injury.personId] ?? 0, until)
  }
  const trace = recorded
    ? packMatchTrace({ ...recorded.header, log: structuredClone(state.log) }, recorded.rawChunks)
    : undefined
  const record = createMatchRecord({ season: { index: job.season }, lineup: job.home.team.lineup }, state, {
    isLeague: !isSeasonCup && !job.classicFixtureId,
    ...(job.classicFixtureId ? { mode: 'cup' as const, cupId: CLASSIC_CUP_ID, cupFixtureId: job.classicFixtureId }
      : job.competition ? { mode: 'cup' as const, cupId: `season-${job.competition.cupId}`, cupFixtureId: job.competition.fixtureId } : {}),
    ...(shootoutOffset ? { shootoutOffset } : {}),
    round: job.round, opponentId: job.away.team.id, opponentName: job.away.team.name,
    seed: job.seed, homeAway: 'home', durationSeconds: LOGIC_MATCH_SECONDS,
  })
  record.id = job.id
  record.createdAt = job.kickoffAt
  record.autoSimulated = true
  const conditionLoss: Record<string, number> = {}
  const appearances: Record<string, number> = Object.fromEntries([...job.home.team.players, ...job.away.team.players].map((player) => [player.id, 0]))
  const envCondBase = matchEnvironmentPhysics(job.environment).conditionLossScale
  const homeFactor = effectiveMatchConditionFactor(state.teams[0])
    * effectiveTemperatureConditionScale(envCondBase, job.home.weatherStage, true)
    * conditioningConditionLossScale(job.home.positionComplex?.conditioning ?? 0)
  const awayFactor = effectiveMatchConditionFactor(state.teams[1])
    * effectiveTemperatureConditionScale(envCondBase, job.away.weatherStage, false)
    * conditioningConditionLossScale(job.away.positionComplex?.conditioning ?? 0)
  for (const stat of record.playerStats) {
    const id = stat.sourceId ?? stat.playerId.split(':').slice(1).join(':')
    // 踢满 90 分钟掉 70 点（见 condition.ts），叠加比赛计划与高温环境体能倍率，和单机结算同一个算法。
    conditionLoss[id] = matchConditionLoss(stat.minutes, stat.side === 'home' ? homeFactor : awayFactor)
    appearances[id] = Math.round(stat.minutes)
  }
  const cards = state.log.flatMap((entry) => entry.card && entry.playerId ? [{ card: entry.card, playerId: entry.playerId }] : [])
  const result: MatchJobResult = { id: job.id, ...(initialState ? { initialState } : {}), record, fixture: { score: { ...record.score }, ...(record.shootout ? { shootout: { ...record.shootout } } : {}), matchId: job.id, ...fixtureScorers(state), autoSimulated: true }, injuries, conditionLoss, appearances, cards }
  return { result, ...(trace ? { trace } : {}) }
}

/** 纯计算：只读锁定快照，不访问账号、共享世界、网络或真实时钟。 */
export function computeMatchJob(job: MatchJob): MatchJobResult {
  return computeMatchJobWithTrace(job, { recordTrace: false }).result
}

/** 同一个全服战报映射给双方教练，各自看到自己的球队 ID、阵容和胜负。 */
export function recordForClub(job: MatchJob, result: MatchJobResult, clubId: string): MatchRecord {
  const record = structuredClone(result.record)
  const home = clubId === job.home.team.id
  if (job.classicFixtureId) record.classicCupSide = home ? 'home' : 'away'
  else {
    record.homeId = home ? 'player' : job.home.team.id
    record.awayId = home ? job.away.team.id : 'player'
  }
  record.opponentId = home ? job.away.team.id : job.home.team.id
  record.lineup = structuredClone(home ? job.home.team.lineup : job.away.team.lineup)
  if (result.initialState) record.hasReplay = true
  const scored = home ? record.score.home : record.score.away
  const conceded = home ? record.score.away : record.score.home
  const playerShootout = home ? record.shootout?.home : record.shootout?.away
  const opponentShootout = home ? record.shootout?.away : record.shootout?.home
  record.result = playerShootout !== undefined && opponentShootout !== undefined
    ? (playerShootout > opponentShootout ? 'win' : playerShootout < opponentShootout ? 'loss' : 'draw')
    : scored > conceded ? 'win' : scored < conceded ? 'loss' : 'draw'
  return record
}
