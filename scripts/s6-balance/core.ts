/**
 * S6 双引擎平衡性测试 · 引擎调用与逐场统计采集。
 *
 * 两套引擎的初始化参数严格对齐 `server/match-job.ts:computeMatchJobWithTrace` 的正式赛分支：
 *
 *   直播/真人引擎（`live`，match-job.ts:186-190）：
 *     new PesEngine({ seed, environment, home, away, knockout: false, durationSeconds: LOGIC_MATCH_SECONDS,
 *                     offside: true })
 *
 *   快速模拟引擎（纯 AI 对 AI，match-job.ts:191-196）：
 *     new MatchEngine({ seed, environment, home, away, knockout: false, durationSeconds: LOGIC_MATCH_SECONDS,
 *                       offside: true, recordPlayback: false, rulesVersion: 2, keeperOnTargetXg: true,
 *                       homeAtmosphereScale: 0.5, rebalanceV2: true, normalShotGoalBase: 0.28 })
 *
 * 唯一附加项是 PesGame 的 `metrics: true` 战术实验埋点（src/game/pes/metrics.ts，只观察、
 * 不改决策、不消耗随机数；已用同种子 metrics on/off 验证比分、team stats、player stats 逐位一致）。
 * FAST calibration is opt-in; defaults retain production settings.
 *
 * 逐场记录（`MatchRow`）只保存引擎实际暴露的字段：
 *   - 两套引擎都有：比分、MatchTeamStats（控球/传球/射门/射正/xG/抢断/拦截/犯规/角球/黄红牌/跑动）、
 *     球员统计（评分/扑救/抱稳/失球/xgConceded/体力）、技能触发、log 事件计数、failureStats；
 *   - 只有 PES 有：metrics.ts 的 PL/CF/W/DW/DL、HLR、EF、压迫调度、决策间隔、逐人期末体力。
 *     快速引擎没有的指标一律写 `null` 并列入 `uncollected`，绝不写成 0。
 */
import { createMatchRecord } from '../../src/game/match/setup.ts'
import { MatchEngine, normalizePossession } from '../../src/game/match/engine.ts'
import { LOGIC_MATCH_SECONDS } from '../../src/game/match/time.ts'
import { prepareMatchInjuries } from '../../src/game/injury.ts'
import { PesEngine } from '../../src/game/pes/engine.ts'
import { PesGame } from '../../src/game/pes/game.ts'
import type { TeamSample } from '../../src/game/pes/metrics.ts'
import type { MatchState } from '../../src/game/match/types.ts'
import type { MatchLogEntry, MatchRecord, MatchTeamStats, SkillId, SkillMatchStat } from '../../src/game/types.ts'
import type { Fixture } from './fixtures.ts'

export type EngineId = 'pes' | 'fast'
// Boolean callers retain their current/experimental switch; named modes replay earlier experiments.
export type FastMode = boolean | 'v1' | 'v2' | 'v3' | 'v4'
const previousFlows = { v1: 1, v2: 2, v3: 3, v4: 4 } as const
export const flowVersion = (mode: FastMode) =>
  typeof mode === 'string' ? previousFlows[mode] : mode ? 5 : undefined

/** 两套引擎都暴露的球队统计（MatchTeamStats 的展开）。 */
export type SideStats = {
  goals: number
  possession: number
  passes: number
  passesCompleted: number
  passAccuracy: number | null
  shots: number
  shotsOnTarget: number
  xg: number
  interceptions: number
  tackles: number
  fouls: number
  corners: number
  yellowCards: number
  redCards: number
  distance: number
}

/** PES metrics.ts 暴露的扩展指标；快速引擎没有的字段为 null。 */
export type ExtendedSide = {
  possessionSeconds: number
  oppPossessionSeconds: number
  /** 每次非门将传球尝试的出脚点 → 预定接球人位置距离（米）。 */
  plMean: number | null
  /** 中路传球尝试占比（%）。 */
  cfPct: number | null
  /** 本方控球时每秒外场球员 y 的 P90−P10（米）。 */
  widthMean: number | null
  /** 对手控球时每秒外场球员 y 的 P90−P10（米）。 */
  defensiveWidthMean: number | null
  /** 对手控球时防线深度均值（米，己方球门线为 0）。 */
  defLineMean: number | null
  /** 高位夺回 / 对手控球 10 分钟。 */
  hlrPer10: number | null
  /** 夺回后 1.5 秒内向前传球的比例（%）。 */
  efPct: number | null
  /** 无球阶段帧中分配了上抢任务的比例（%）。 */
  pressRate: number | null
  pressAssignmentsPerMinute: number | null
  decideIntervalSeconds: number | null
  /** 终场仍在场的外场首发平均剩余体力。 */
  staminaEndOutfield: number | null
}

export type GkStats = {
  saves: number
  holdSaves: number
  cornerParries: number
  looseParries: number
  claims: number
  conceded: number
  xgConceded: number
  ratingSum: number
  ratingCount: number
  /** 抱稳率 = 抱稳 / (抱稳 + 托出底线 + 没抱稳)；无样本为 null。 */
  holdRate: number | null
}

export type SkillTrigger = { conditions: number; applied: number; players: number; minutes: number }

/** 单场单侧球员统计汇总（评分 / 体力），来自 createMatchRecord.playerStats。 */
export type PlayerAgg = {
  ratingSum: number
  ratingCount: number
  outfieldRatingSum: number
  outfieldRatingCount: number
  gkRatingSum: number
  gkRatingCount: number
  staminaEndOutfieldSum: number
  staminaEndOutfieldCount: number
  minutesSum: number
}

/**
 * 逐场记录（落盘 JSONL / CSV 的最小单位）。
 * `pair` + `leg` 表示同一个种子下的换边对：leg 0 = A 队主场，leg 1 = A 队客场。
 */
export type MatchRow = {
  scenario: string
  engine: EngineId
  pair: number
  leg: 0 | 1
  seed: number
  score: { home: number; away: number }
  stats: { home: SideStats; away: SideStats }
  gk: { home: GkStats; away: GkStats }
  player: { home: PlayerAgg; away: PlayerAgg }
  skillTriggers: Record<string, SkillTrigger> | null
  events: Record<string, number>
  failureReasons: Record<string, number> | null
  extended: { home: ExtendedSide; away: ExtendedSide } | null
  /** 该引擎没有采集到的指标名（报告里必须写 UNTESTED / 未采集，不能当 0）。 */
  uncollected: string[]
  /** 比赛逻辑耗时（仅 PES 有 durationSeconds 概念；两套都是 900 逻辑秒）。 */
  durationSeconds: number
}

export type PlayedMatch = {
  engine: EngineId
  seed: number
  state: MatchState
  record: MatchRecord
  /** PES 埋点（fast 为 null）。 */
  metrics: [TeamSample, TeamSample] | null
}

const FAST_UNCOLLECTED = [
  'extended.plMean', 'extended.cfPct', 'extended.widthMean', 'extended.defensiveWidthMean',
  'extended.defLineMean', 'extended.hlrPer10', 'extended.efPct', 'extended.pressRate',
  'extended.pressAssignmentsPerMinute', 'extended.decideIntervalSeconds', 'extended.staminaEndOutfield',
  'extended.possessionSeconds', 'extended.oppPossessionSeconds',
]

/**
 * `pesBalanceVersion` 缺省为 undefined（正式默认行为，逐位不变）；
 * 只有独立复测 / 验收脚本显式传 1 时才走 opt-in 平衡版本。
 */
function runPes(fixture: Fixture, seed: number, pesBalanceVersion?: 1): PlayedMatch {
  const home = structuredClone(fixture.home)
  const away = structuredClone(fixture.away)
  const game = new PesGame({
    seed,
    home,
    away,
    knockout: false,
    durationSeconds: LOGIC_MATCH_SECONDS,
    offside: true,
    noInjuries: fixture.noInjuries,
    environment: structuredClone(fixture.environment),
    // 只观察，不改行为（见 src/game/pes/metrics.ts 文件头）。
    metrics: true,
    ...(pesBalanceVersion !== undefined ? { pesBalanceVersion } : {}),
  })
  const engine = new PesEngine(game)
  // 与正式赛一致：开球前套用锁定伤停（夹具无历史伤停，空表是正式分支的正常输入）。
  prepareMatchInjuries(engine.state, {}, 0)
  const state = engine.simulate()
  const record = toRecord(fixture, state, seed)
  return { engine: 'pes', seed, state, record, metrics: game.match.metrics!.teams }
}

export function createFastEngine(fixture: Fixture, seed: number, candidate: FastMode = false): MatchEngine {
  const home = structuredClone(fixture.home)
  const away = structuredClone(fixture.away)
  const engine = new MatchEngine({
    seed,
    home,
    away,
    knockout: false,
    durationSeconds: LOGIC_MATCH_SECONDS,
    offside: true,
    environment: structuredClone(fixture.environment),
    noInjuries: fixture.noInjuries,
    recordPlayback: false,
    rulesVersion: 2,
    keeperOnTargetXg: true,
    homeAtmosphereScale: 0.5,
    rebalanceV2: true,
    fastFlowVersion: flowVersion(candidate),
    normalShotGoalBase: 0.28,
  })
  prepareMatchInjuries(engine.state, {}, 0)
  return engine
}

function runFast(fixture: Fixture, seed: number, candidate: FastMode = false): PlayedMatch {
  const state = createFastEngine(fixture, seed, candidate).simulate()
  const record = toRecord(fixture, state, seed)
  return { engine: 'fast', seed, state, record, metrics: null }
}

function toRecord(fixture: Fixture, state: MatchState, seed: number): MatchRecord {
  const home = fixture.home
  return createMatchRecord(
    {
      season: { index: fixture.season },
      lineup: {
        formationId: home.formationId,
        tactics: home.tactics,
        starters: home.starters.map(({ player, role, slotId }) => ({ playerId: player.id, role, slotId })),
        bench: home.bench.map((player) => player.id),
      },
    },
    state,
    {
      isLeague: true,
      homeAway: 'home',
      opponentId: fixture.away.id,
      opponentName: fixture.away.name,
      seed,
      round: 1,
      durationSeconds: LOGIC_MATCH_SECONDS,
      environment: fixture.environment,
    },
  )
}

export { runPes, runFast }

const mean = (values: number[]): number | null => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : null)

function sideStats(stats: MatchTeamStats): SideStats {
  return {
    goals: stats.goals,
    possession: stats.possession,
    passes: stats.passes,
    passesCompleted: stats.passesCompleted,
    passAccuracy: stats.passes > 0 ? (stats.passesCompleted / stats.passes) * 100 : null,
    shots: stats.shots,
    shotsOnTarget: stats.shotsOnTarget,
    xg: stats.xg,
    interceptions: stats.interceptions,
    tackles: stats.tackles,
    fouls: stats.fouls,
    corners: stats.corners,
    yellowCards: stats.yellowCards,
    redCards: stats.redCards,
    distance: stats.distance,
  }
}

function extendedSide(sample: TeamSample | undefined): ExtendedSide | null {
  if (!sample) return null
  const defends = sample.possessionSeconds + sample.oppPossessionSeconds
  return {
    possessionSeconds: sample.possessionSeconds,
    oppPossessionSeconds: sample.oppPossessionSeconds,
    plMean: mean(sample.passDistance),
    cfPct: sample.openPasses > 0 ? (sample.centralPasses / sample.openPasses) * 100 : null,
    widthMean: mean(sample.width),
    defensiveWidthMean: mean(sample.defensiveWidth),
    defLineMean: mean(sample.defLine),
    hlrPer10: sample.oppPossessionSeconds > 0 ? (sample.highTurnovers / sample.oppPossessionSeconds) * 600 : null,
    efPct: sample.turnoverWindows > 0 ? (sample.forwardTurnovers / sample.turnoverWindows) * 100 : null,
    pressRate: sample.shapeFrames > 0 ? (sample.pressFrames / sample.shapeFrames) * 100 : null,
    // Missing shape samples are not equivalent to zero assignments.
    pressAssignmentsPerMinute: sample.shapeFrames > 0 && defends > 0 ? sample.pressAssignments / (defends / 60) : null,
    decideIntervalSeconds: sample.decideCount > 0 ? sample.decideIntervalSum / sample.decideCount : null,
    staminaEndOutfield: mean(Object.keys(sample.staminaEnd)
      .filter((ref) => sample.onPitchAtEnd[ref] && sample.isOutfield[ref])
      .map((ref) => sample.staminaEnd[ref])),
  }
}

function gkStats(record: MatchRecord, side: 'home' | 'away', log: MatchLogEntry[]): GkStats {
  let saves = 0
  let claims = 0
  let conceded = 0
  let xgConceded = 0
  let ratingSum = 0
  let ratingCount = 0
  for (const stat of record.playerStats) {
    if (stat.side !== side) continue
    if (stat.position !== 'GK') continue
    saves += stat.saves ?? 0
    claims += stat.claims ?? 0
    conceded += stat.goalsConceded ?? 0
    xgConceded += stat.xgConceded ?? 0
    if (typeof stat.rating === 'number') {
      ratingSum += stat.rating
      ratingCount++
    }
  }
  let holdSaves = 0
  let cornerParries = 0
  let looseParries = 0
  for (const entry of log) {
    if (entry.type !== 'save' || entry.team !== side) continue
    const text = entry.text ?? ''
    if (text.includes('稳稳抱住')) holdSaves++
    else if (text.includes('托出底线')) cornerParries++
    else if (text.includes('没有抱稳')) looseParries++
  }
  const denom = holdSaves + cornerParries + looseParries
  return {
    saves,
    holdSaves,
    cornerParries,
    looseParries,
    claims,
    conceded,
    xgConceded,
    ratingSum,
    ratingCount,
    holdRate: denom > 0 ? (holdSaves / denom) * 100 : null,
  }
}

function playerAgg(record: MatchRecord, side: 'home' | 'away'): PlayerAgg {
  const agg: PlayerAgg = {
    ratingSum: 0, ratingCount: 0,
    outfieldRatingSum: 0, outfieldRatingCount: 0,
    gkRatingSum: 0, gkRatingCount: 0,
    staminaEndOutfieldSum: 0, staminaEndOutfieldCount: 0,
    minutesSum: 0,
  }
  for (const stat of record.playerStats) {
    if (stat.side !== side) continue
    agg.minutesSum += stat.minutes ?? 0
    if (typeof stat.rating === 'number') {
      agg.ratingSum += stat.rating
      agg.ratingCount++
    }
    const gk = stat.position === 'GK'
    if (typeof stat.rating === 'number') {
      if (gk) {
        agg.gkRatingSum += stat.rating
        agg.gkRatingCount++
      } else if ((stat.minutes ?? 0) >= 45) {
        agg.outfieldRatingSum += stat.rating
        agg.outfieldRatingCount++
      }
    }
    if (!gk && stat.onMinute === 0 && stat.offMinute === 90 && typeof stat.staminaLeft === 'number') {
      agg.staminaEndOutfieldSum += stat.staminaLeft
      agg.staminaEndOutfieldCount++
    }
  }
  return agg
}

function skillTriggers(skillStats: SkillMatchStat[], record: MatchRecord): Record<string, SkillTrigger> | null {
  if (!skillStats.length) return null
  const minutes = new Map<string, number>()
  for (const stat of record.playerStats) minutes.set(stat.playerId, stat.minutes ?? 0)
  const out: Record<string, SkillTrigger> = {}
  for (const stat of skillStats) {
    const entry = out[stat.skillId] ?? (out[stat.skillId] = { conditions: 0, applied: 0, players: 0, minutes: 0 })
    entry.conditions += stat.conditions ?? 0
    entry.applied += stat.applied ?? 0
    entry.players++
    entry.minutes += minutes.get(stat.playerId) ?? 0
  }
  return out
}

/** 把一次真实模拟转成逐场记录。 */
export function toMatchRow(
  scenario: string,
  pair: number,
  leg: 0 | 1,
  played: PlayedMatch,
): MatchRow {
  const record = played.record
  normalizePossession(played.state)
  const log = record.keyEvents ?? []
  const events: Record<string, number> = {}
  for (const entry of log) events[entry.type] = (events[entry.type] ?? 0) + 1
  const failureReasons: Record<string, number> = {}
  for (const failure of record.failureStats ?? []) failureReasons[failure.reason] = (failureReasons[failure.reason] ?? 0) + 1
  const skills = record.skillStats ?? []
  const extended = played.metrics
    ? { home: extendedSide(played.metrics[0])!, away: extendedSide(played.metrics[1])! }
    : null
  return {
    scenario,
    engine: played.engine,
    pair,
    leg,
    seed: played.seed,
    score: { ...record.score },
    stats: { home: sideStats(record.stats.home), away: sideStats(record.stats.away) },
    gk: { home: gkStats(record, 'home', log), away: gkStats(record, 'away', log) },
    player: { home: playerAgg(record, 'home'), away: playerAgg(record, 'away') },
    skillTriggers: skillTriggers(skills, record),
    events,
    failureReasons: Object.keys(failureReasons).length ? failureReasons : null,
    extended,
    uncollected: extended ? [] : [...FAST_UNCOLLECTED],
    durationSeconds: played.state.durationSeconds ?? LOGIC_MATCH_SECONDS,
  }
}

/** 便捷封装：构造夹具 → 跑指定引擎 → 逐场记录。每次调用都是独立初始状态。 */
export function playOne(
  fixture: Fixture,
  scenario: string,
  pair: number,
  leg: 0 | 1,
  seed: number,
  engine: EngineId,
  candidate: FastMode = false,
): MatchRow {
  const played = engine === 'pes' ? runPes(fixture, seed) : runFast(fixture, seed, candidate)
  return toMatchRow(scenario, pair, leg, played)
}

/** 同一份夹具、同一颗种子跑两套引擎（用于需要严格同输入对照的专项实验）。 */
export function playBoth(
  fixture: Fixture,
  scenario: string,
  pair: number,
  leg: 0 | 1,
  seed: number,
): [MatchRow, MatchRow] {
  return [
    playOne(fixture, scenario, pair, leg, seed, 'pes'),
    playOne(fixture, scenario, pair, leg, seed, 'fast'),
  ]
}

/** 技能触发汇总（供 §六 技能/默契专项复用）。 */
export function mergeSkillTriggers(rows: MatchRow[]): Record<string, SkillTrigger> {
  const out: Record<string, SkillTrigger> = {}
  for (const row of rows) {
    for (const [skill, value] of Object.entries(row.skillTriggers ?? {})) {
      const entry = out[skill] ?? (out[skill] = { conditions: 0, applied: 0, players: 0, minutes: 0 })
      entry.conditions += value.conditions
      entry.applied += value.applied
      entry.players += value.players
      entry.minutes += value.minutes
    }
  }
  return out
}

export type { SkillId }
