import { starTraitOf } from '../data/star-traits.ts'
import type { ShotScope, TraitCondition } from '../data/star-traits.ts'
import type { BaseTraitId } from '../types.ts'
import { skillTierMultiplier } from './team.ts'
import { recordStyleImprintAction } from '../style-imprint.ts'
import { recordChance, recordChanceGoal, recordConceded, recordKeeperShoutXg, recordSave, recordShot, recordTackleAttempt } from './performance.ts'
import { MatchRatings } from './ratings.ts'
import { buildDefensiveMarking, reserveStaminaDrainScale } from './tactical-counters.ts'
import type { InjuryContactKind } from './injury-skills.ts'
import { FREE_KICK_DELIVERY_RANGE, FREE_KICK_SHOT_RANGE, PRESS_LEVEL, SettlementKernel, pickByWeight, totalWeight } from './resolution.ts'
import type { DribbleModel, ImprintPassContext, PassModel, PassType, ShotModel } from './resolution.ts'
import * as play from './imprint-play.ts'
import { shortPassAfterReception } from './style-imprint-actions.ts'
import type {
  GoalDetail,
  FailureReason,
  MatchInstruction,
  MatchLogEntry,
  MatchShoutRecord,
  PlayerMatchStats,
  RoleId,
  ScheduledMatchShout,
  ShoutKind,
  SkillId,
  MatchMentality,
  AutoSubPlan,
} from '../types.ts'
import { evaluateShoutReactions, isShoutKind, normalizeScheduledShouts, pickAutoShout, reservesManualShout, resolveShoutTarget, shoutCooldownSeconds, shoutStatusOf } from './shouts.ts'
import { MATCH_TACTICS, MATCH_MENTALITY_LABELS, executeTeamAutoSubs, validateLiveAutoSubPlan } from './management.ts'
import { evaluateAICoachTactics, executeAICoachSubs } from '../ai-tactics.ts'
import { FORMATIONS } from '../data/formations.ts'
import { effectiveSlotPreferences, preferenceValue } from '../action-preferences.ts'
import { MAX_SUBS } from '../squad.ts'
import { ROLES, ROLES_BY_POSITION } from '../data/roles.ts'
import { SKILLS, TRAITS } from '../data/skills.ts'
import { effectiveAttr, isGoalkeeper } from '../ca.ts'
import { PCG32, derivedRng } from '../rng.ts'
import { injuryRecoveryDays } from '../injury.ts'
import { commentLog, commentPossession, restoreCommentary } from './commentary.ts'
import { chooseShotFoot, chooseShotTarget, shotAimPoint, shotPositionText, shotTargetText } from './shooting.ts'
import { GOAL_Y, PITCH_LENGTH, PITCH_WIDTH, buildMatchTeam, opponentSide } from './team.ts'
import { evaluateMatchPlan } from '../pes/match-plan.ts'
import { accumulatePlanLoad, derivePlanIntensity, evaluateCustomMatchPlanRules, resolveCustomRuleAction } from '../pes/tactical-plan.ts'
import {
  conditioningHalftimeRecovery,
  conditioningHighPressRelief,
  conditioningStaminaDrainScale,
  wingStaminaScale,
} from '../position-complex.ts'
import { abstractDeliveryGeometry, cornerDeliveryNote, deliverySpotByTarget, effectivePenaltyPlan, orderShootoutWithPlan, resolvePlannedTaker, type CornerDelivery, type DeliveryTarget, type FreeKickTarget } from '../pes/set-piece-plan.ts'
import {
  activeRoutineFor,
  freeKickKindFor,
  metricsForPlayer,
  resolveSetPieceDeployment,
  type ResolvedRoutine,
  type Routine,
  type RoutineDeployment,
  type RoutineKind,
  type RoutineSide,
} from '../set-piece-routines.ts'
import {
  effectiveTemperatureMoveScale,
  effectiveTemperatureStaminaScale,
  effectiveWeatherWindScale,
  matchEnvironmentPhysics,
  matchEnvironmentWindForHalf,
  playerEnvironmentStartScale,
} from './environment.ts'
import { applyMentalityOverlay, cloneInstructions, instructionsFromLegacyTactics, legacyTacticsFromInstructions } from '../pes/tactics.ts'
import { LOGIC_MATCH_SECONDS, MATCH_BASE_TICK_SECONDS, MATCH_RULES_VERSION, displayClock, matchRuleSet } from './time.ts'
import { satisfactionVariance } from '../satisfaction-effects.ts'
import type { MatchRuleSet } from './time.ts'
import { capturePlaybackPose, PLAYBACK_FRAME_LIMIT, PLAYBACK_FRAME_LIMIT_V3 } from './playback.ts'
import { motionProfileOf, motionStateAt, stepMotion } from './kinematics.ts'
import type { MotionProfile, MotionState } from './kinematics.ts'
import type {
  BallMotion,
  BallState,
  MatchActionChoice,
  MatchActionState,
  MatchBallFlight,
  MatchEventContext,
  MatchPlayerState,
  MatchPlaybackFrame,
  MatchPlaybackPose,
  MatchSide,
  MatchState,
  MatchTeamInput,
  MatchTeamState,
  RngState,
  SetPieceState,
  StepResult,
} from './types.ts'
import type { ShotChanceDetail } from '../types.ts'
import { attackingOffBallTarget, clamp, defendingOffBallTarget, dirOf, distance, distanceToSegment, goalXOf, inBox, ownGoalXOf, progressOf, wideZone } from './pitch.ts'

const TEMPO_MULT = { slow: 1.2, normal: 1, fast: 0.8 } as const
const LINE_X = { low: 16, mid: 27, high: 39 } as const
const PRESS_RANGE = { low: 17, mid: 27, high: 38 } as const
const GOAL_CENTER = { x: PITCH_LENGTH, y: GOAL_Y }

type ActionChoice = {
  kind: 'pass' | 'dribble' | 'shoot' | 'clear'
  type?: PassType
  goalKick?: boolean
  targetId?: string
  start?: { x: number; y: number }
  imprintLocked?: boolean
  imprintDelivery?: play.Delivery
  imprintTrace?: play.RunTrace
  imprintChaser?: string
  point: { x: number; y: number }
  label: string
  estimatedP: number
  successValue: number
  failureValue: number
  estimatedTime: number
  chanceType?: ShotChanceDetail['type']
  q?: number
}

type DecisionResult = {
  choice: ActionChoice
  probabilities: Record<string, number>
  recognized: number
  missed: number
  chosenQ: number
  bestQ: number
}

/** 0.1 秒基础步的量化：避免 0.30000000000000004 这类时钟误差累积。 */
const toTick = (value: number): number => Math.round(value * 10) / 10

const smoothstep = (value: number): number => {
  const t = clamp(value, 0, 1)
  return t * t * (3 - 2 * t)
}

function rngState(rng: PCG32): RngState {
  return rng.toJSON()
}

import { needsShootout } from './knockout.ts'

export class MatchEngine {
  state: MatchState
  private decisionRng: PCG32
  private resultRng: PCG32
  private knockout: boolean
  private durationSeconds: number
  private rules: MatchRuleSet
  private continuous: boolean
  private legacyRules: boolean
  private offside: boolean
  private noInjuries = false
  private recordPlayback = true
  private playbackStepActive = false
  private playbackBeforeReset?: MatchPlaybackPose
  private intentScheduleCache?: Map<string, { period: number; offset: number }>

  constructor(options: { seed: number; home: MatchTeamInput; away: MatchTeamInput; knockout: boolean; shootoutOffset?: { home: number; away: number }; durationSeconds?: number; offside?: boolean; noInjuries?: boolean; recordPlayback?: boolean; rulesVersion?: number; keeperOnTargetXg?: boolean; homeAtmosphereScale?: number; rebalanceV2?: boolean; normalShotGoalBase?: number; extraTimeVersion?: 1; environment?: import('../match/environment.ts').MatchEnvironment }) {
    const home = buildMatchTeam(options.home, 'home')
    const away = buildMatchTeam(options.away, 'away')
    this.decisionRng = derivedRng(options.seed, 'match-decision')
    this.resultRng = derivedRng(options.seed, 'match-result')
    this.knockout = options.knockout
    this.durationSeconds = options.durationSeconds ?? LOGIC_MATCH_SECONDS
    this.rules = matchRuleSet(options.rulesVersion ?? MATCH_RULES_VERSION)
    this.continuous = this.rules === 'v3'
    this.legacyRules = this.rules === 'legacy'
    this.offside = options.offside ?? false
    this.noInjuries = options.noInjuries ?? false
    this.recordPlayback = options.recordPlayback ?? true
    this.state = {
      seed: options.seed,
      rulesVersion: options.rulesVersion ?? MATCH_RULES_VERSION,
      ...(options.keeperOnTargetXg ? { keeperOnTargetXg: true } : {}),
      ...(options.homeAtmosphereScale !== undefined ? { homeAtmosphereScale: options.homeAtmosphereScale } : {}),
      ...(options.rebalanceV2 ? { rebalanceV2: true } : {}),
      ...(options.normalShotGoalBase !== undefined ? { normalShotGoalBase: options.normalShotGoalBase } : {}),
      step: 0,
      clock: 0,
      durationSeconds: this.durationSeconds,
      half: 1,
      phase: 'setpiece',
      score: { home: 0, away: 0 },
      teams: [home, away],
      ball: { x: PITCH_LENGTH / 2, y: GOAL_Y, ownerId: null, justReceived: false },
      possession: 'home',
      pendingSetPiece: { type: 'kickoff', teamSide: 'home', x: PITCH_LENGTH / 2, y: GOAL_Y },
      finished: false,
      offside: this.offside,
      ...(options.environment ? { environment: structuredClone(options.environment) } : {}),
      ...(this.noInjuries ? { noInjuries: true } : {}),
      shootout: null,
      ...(options.extraTimeVersion === 1 && options.knockout && this.rules === 'v2' ? { extraTimeVersion: 1 as const } : {}),
      ...(options.shootoutOffset ? { shootoutOffset: { ...options.shootoutOffset } } : {}),
      log: [],
      commentary: [],
      stats: {
        home: emptyTeamStats(),
        away: emptyTeamStats(),
      },
      failures: {
        unrecognized: { count: 0, examples: [] },
        misjudged: { count: 0, examples: [] },
        position_timing: { count: 0, examples: [] },
        execution: { count: 0, examples: [] },
      },
      playerFailures: {},
      skillStats: [],
      decisionStats: { recognized: 0, missed: 0, choices: {} },
      instructions: [],
      decisionRng: rngState(this.decisionRng),
      resultRng: rngState(this.resultRng),
      lastGoalBy: null,
    }
    this.resetKickoffPositions('home')
    this.initSkillStats()
    this.applyMatchPlans(true)
    this.syncRng()
  }

  static fromState(state: MatchState): MatchEngine {
    const engine = Object.create(MatchEngine.prototype) as MatchEngine
    engine.state = state
    restoreCommentary(state)
    engine.offside = state.offside ?? false
    engine.noInjuries = state.noInjuries === true
    engine.decisionRng = PCG32.fromState(state.decisionRng.state, state.decisionRng.inc)
    engine.resultRng = PCG32.fromState(state.resultRng.state, state.resultRng.inc)
    engine.knockout = false
    engine.durationSeconds = state.durationSeconds ?? 1200
    engine.rules = matchRuleSet(state.rulesVersion)
    engine.continuous = engine.rules === 'v3'
    engine.legacyRules = engine.rules === 'legacy'
    // Object.create 不会跑字段初始值，这里要自己补上。
    engine.playbackStepActive = false
    engine.playbackBeforeReset = undefined
    engine.recordPlayback = true
    return engine
  }

  static restore(state: MatchState, knockout: boolean): MatchEngine {
    const engine = MatchEngine.fromState(state)
    engine.knockout = knockout
    return engine
  }

  serialize(): MatchState {
    this.syncRng()
    return this.state
  }

  /** 隔离副本保留比赛模式与随机流，不对原状态执行 serialize 的同步写入。 */
  clone(): MatchEngine {
    const state = structuredClone(this.state)
    state.decisionRng = rngState(this.decisionRng)
    state.resultRng = rngState(this.resultRng)
    return MatchEngine.restore(state, this.knockout)
  }

  private syncRng(): void {
    this.state.decisionRng = rngState(this.decisionRng)
    this.state.resultRng = rngState(this.resultRng)
  }

  private initSkillStats(): void {
    for (const team of this.state.teams) {
      for (const player of [...team.players, ...team.bench]) {
        for (const skillId of player.skills) {
          this.state.skillStats.push({
            skillId,
            playerId: player.id,
            side: player.side,
            name: player.name,
            conditions: 0,
            applied: 0,
          })
        }
      }
    }
  }

  get ruleSet(): MatchRuleSet {
    return this.rules
  }

  step(realtime = false): StepResult {
    if (this.continuous) return this.stepContinuous(realtime)
    return this.stepAtomic(realtime)
  }

  private stepAtomic(realtime = false): StepResult {
    if (this.state.finished) return { state: this.state, entry: null, finished: true }
    let playbackFrom = this.recordPlayback ? capturePlaybackPose(this.state) : undefined
    let restart = this.state.pendingSetPiece?.type
    this.playbackStepActive = this.recordPlayback
    this.playbackBeforeReset = undefined
    try {
      this.state.step++
      const logStart = this.state.log.length
      this.state.ballMotion = undefined
      let entry: MatchLogEntry | null = null
      if (realtime && this.state.phase !== 'shootout') this.checkPeriod()
      if (this.state.finished) {
        this.syncRng()
        this.recordPlaybackFrame(playbackFrom, restart, false)
        return { state: this.state, entry: this.state.log.at(-1) ?? null, finished: true }
      }
      if (realtime && this.playbackBeforeReset) {
        // 实时中场重置发生在动作之前：本步应播放新开球，不是重播上半场末的位置。
        playbackFrom = capturePlaybackPose(this.state)
        restart = this.state.pendingSetPiece?.type
        this.playbackBeforeReset = undefined
      }
      const oldBall = this.state.ball
      const oldOwner = this.carrier()
      const from = this.state.pendingSetPiece
        ? { x: this.state.pendingSetPiece.x, y: this.state.pendingSetPiece.y }
        : oldOwner ? { x: oldOwner.x, y: oldOwner.y } : { x: oldBall.x, y: oldBall.y }
      if (this.state.phase !== 'shootout' && this.state.clock < this.atomicPlayEnd()) {
        this.applyAutoSubs()
        this.applyAutoAIShouts()
        this.applyMatchPlans(false)
      }
      if (this.state.phase === 'shootout') {
        this.advanceShootout()
      } else {
        const carrier = this.carrier()
        if (carrier && !this.state.pendingSetPiece && this.state.step % 2 === 0) commentPossession(this.state, carrier)
        entry = this.state.pendingSetPiece ? this.executeSetPiece() : this.openPlay()
        if (realtime && this.state.half === 1) this.state.clock = Math.min(this.state.clock, this.durationSeconds / 2)
        if (!realtime) this.checkPeriod()
      }
      this.syncRng()
      if (entry === null && this.state.log.length > logStart) entry = this.state.log[this.state.log.length - 1]
      const events = this.state.log.slice(logStart)
      const goal = events.find((event) => event.type === 'goal')
      const shot = events.find((event) => ['goal', 'save', 'miss', 'block', 'shot'].includes(event.type))
      const action = goal ?? shot ?? entry
      if (action && this.state.phase !== 'shootout') {
        const kind = shot ? 'shot' : action.type === 'dribble' ? 'dribble' : action.type === 'pass' ? 'pass' : 'loose'
        const origin = goal?.goal?.origin
        const via = origin && distance(from, origin) > 4 ? origin : undefined
        // resetKickoffPositions 可在上面的动作调用内写入；TS 不跟踪方法的字段副作用。
        const beforeReset = this.playbackBeforeReset as MatchPlaybackPose | undefined
        const target = action?.shotAim
          ? { x: action.shotAim.x, y: action.shotAim.y }
          : goal?.goal
            ? { x: goalXOf(goal.goal.side), y: GOAL_Y }
            : { x: beforeReset?.ball.x ?? this.state.ball.x, y: beforeReset?.ball.y ?? this.state.ball.y }
        this.state.ballMotion = { step: this.state.step, kind, from, ...(via ? { via } : {}), to: target }
      }
      this.recordPlaybackFrame(playbackFrom, restart, goal !== undefined)
      return { state: this.state, entry, finished: this.state.finished }
    } finally {
      this.playbackStepActive = false
      this.playbackBeforeReset = undefined
    }
  }

  private recordPlaybackFrame(from: MatchPlaybackPose | undefined, restart: MatchPlaybackFrame['restart'], goal: boolean): void {
    if (!from) return
    // 进球后全队被拉回中圈：下一步不是一次 30 米的冲刺，而是一次重置。
    // 只影响回放元数据，比分/随机数/事件都不变。
    if (!restart && this.state.playbackFrames?.at(-1)?.goal) restart = 'kickoff'
    const to = this.playbackBeforeReset ?? capturePlaybackPose(this.state)
    to.clock = this.state.clock
    const motion = this.state.ballMotion ? structuredClone(this.state.ballMotion) : undefined
    // 赛果已将真实球重置到中圈；视觉球仍须先飞抵球门。
    if (goal && motion) to.ball = { ...to.ball, ...motion.to, ownerId: null, justReceived: false }
    const frame: MatchPlaybackFrame = {
      step: this.state.step,
      from,
      to,
      ...(motion ? { motion } : {}),
      ...(restart ? { restart } : {}),
      ...(goal ? { goal: true } : {}),
    }
    this.state.playbackFrames = [...(this.state.playbackFrames ?? []), frame].slice(-PLAYBACK_FRAME_LIMIT)
  }

  // ── v3：0.1 秒连续仿真 ─────────────────────────────────────────────

  /** 推进到目标比赛时刻；不启动 target 之后的新动作，也不产生 target 之后的事件。 */
  advanceTo(targetClock: number): { changed: boolean; entries: MatchLogEntry[] } {
    if (!this.continuous) throw new Error('advanceTo 只用于 v3 比赛')
    const startClock = this.state.clock
    const logStart = this.state.log.length
    let guard = 0
    while (!this.state.finished && this.state.clock < targetClock - 1e-6 && guard++ < 200_000) {
      this.tickOnce()
    }
    this.syncRng()
    return { changed: this.state.clock > startClock, entries: this.state.log.slice(logStart) }
  }

  /** 一次 step 仍是一个动作/回合：从选动作推进到它被裁决（或半场/终场）。 */
  private stepContinuous(_realtime = false): StepResult {
    if (this.state.finished) return { state: this.state, entry: null, finished: true }
    const logStart = this.state.log.length
    const startStep = this.state.step
    let guard = 0
    while (!this.state.finished && guard++ < 20_000) {
      if (this.state.phase === 'shootout') {
        this.advanceShootout()
        this.state.step++
        break
      }
      const boundary = this.tickOnce()
      if (boundary) break
      if (this.state.step > startStep && !this.state.action) break
    }
    this.syncRng()
    const entries = this.state.log.slice(logStart)
    return { state: this.state, entry: entries.at(-1) ?? null, finished: this.state.finished }
  }

  private tickOnce(): boolean {
    if (this.state.finished) return true
    if (this.state.phase === 'shootout') return false
    if (!this.state.action) {
      const periodEnd = this.state.half === 1 ? this.durationSeconds / 2 : this.durationSeconds
      if (this.state.clock >= periodEnd - 1e-6 && !this.penaltyHoldsPeriod()) return this.checkPeriodContinuous()
      this.beginContinuousAction()
      if (!this.state.action) {
        this.advanceContinuousClock()
        return false
      }
    }
    const action = this.state.action!
    // 上一帧的 to 就是这一 tick 的起点；重启首 tick 例外：先摆好球/站位，让切镜头从新位置开始。
    const startsRestart = action.restart !== undefined && Math.abs(this.state.clock - action.startedAt) < 1e-9
    const previousFrame = this.state.playbackFrames?.at(-1)
    const from = this.recordPlayback
      ? (startsRestart || !previousFrame || Math.abs(previousFrame.to.clock - this.state.clock) > 1e-9
        ? capturePlaybackPose(this.state)
        : previousFrame.to)
      : undefined
    const logStart = this.state.log.length
    this.refreshActionTargets(action)
    this.integrateTeams(MATCH_BASE_TICK_SECONDS)
    this.advanceContinuousClock()
    if (action.kind === 'open' && action.phase === 'prepare') this.glueBallToOwner()
    if (
      action.phase === 'prepare'
      && action.kind !== 'loose'
      && action.kind !== 'foul'
      && action.choice?.kind !== 'dribble'
      && this.state.clock >= action.releaseAt - 1e-6
    ) {
      this.releaseContinuousAction(action)
    }
    if (action.flight) {
      this.positionFlight(action)
      this.glueBallToOwner()
    }
    if (this.state.clock >= action.resolveAt - 1e-6) this.resolveContinuousAction(action)
    if (this.recordPlayback && from) {
      let goal = false
      for (let i = logStart; i < this.state.log.length; i++) {
        if (this.state.log[i].type === 'goal') { goal = true; break }
      }
      this.recordContinuousFrame(from, action, goal)
    }
    if (!this.state.action) {
      const periodEnd = this.state.half === 1 ? this.durationSeconds / 2 : this.durationSeconds
      if (this.state.clock >= periodEnd - 1e-6 && !this.penaltyHoldsPeriod()) return this.checkPeriodContinuous()
    }
    return false
  }

  /**
   * 半场或终场前判给的点球要先罚完，不会被哨声吞掉（旧引擎 checkPeriod 的规则，v3 之前漏了）。
   * 到了期末时下一个动作就是这个点球；罚完后 pendingSetPiece 不再是 penalty，本节才结束。
   */
  private penaltyHoldsPeriod(): boolean {
    return this.state.pendingSetPiece?.type === 'penalty'
  }

  private advanceContinuousClock(): void {
    // 期末补罚的点球不占比赛时钟：时钟停在期末，点球的事件都落在期末这一刻，日志时间不会倒退，
    // 下半场 / 终场的时长也不会被吃掉。只有期末被点球拖住时才会走到这里。
    const periodEnd = this.state.half === 1 ? this.durationSeconds / 2 : this.durationSeconds
    if (this.state.clock >= periodEnd - 1e-6) return
    this.state.tick = (this.state.tick ?? 0) + 1
    const before = this.state.clock
    this.state.clock = toTick(before + MATCH_BASE_TICK_SECONDS)
    this.advancePlanLoad(before)
    if (this.state.possession) this.addPossessionTime(this.state.possession, MATCH_BASE_TICK_SECONDS)
    this.advancePlayerMinutes(MATCH_BASE_TICK_SECONDS)
  }

  private beginContinuousAction(): void {
    if (this.state.phase === 'shootout' || this.state.finished) return
    if (this.state.clock < this.durationSeconds) {
      this.applyAutoSubs()
      this.applyAutoAIShouts()
      this.applyMatchPlans(false)
    }
    const pending = this.state.pendingSetPiece
    if (pending) {
      this.beginSetPieceAction(pending)
      return
    }
    const carrier = this.carrier()
    if (carrier) this.beginOpenAction(carrier)
    else this.beginLooseAction()
  }

  private beginOpenAction(carrier: MatchPlayerState): void {
    const team = this.getTeam(carrier.side)
    const opp = this.getOpponent(carrier.side)
    this.state.possession = carrier.side
    this.state.phase = 'open'
    const decision = this.chooseAction(team, opp, carrier)
    const timing = this.computeTiming(team, opp, carrier, decision.choice)
    const ticks = Math.max(1, Math.round(timing.total / MATCH_BASE_TICK_SECONDS))
    const prepTicks = Math.max(1, Math.min(ticks - 1, Math.round(timing.prep / MATCH_BASE_TICK_SECONDS)))
    const start = this.state.clock
    const periodEnd = this.state.half === 1 ? this.durationSeconds / 2 : this.durationSeconds
    const resolveAt = Math.min(periodEnd, toTick(start + ticks * MATCH_BASE_TICK_SECONDS))
    const id = this.state.step + 1
    this.state.step = id
    const choice = decision.choice as unknown as MatchActionChoice
    const action: MatchActionState = {
      id,
      kind: 'open',
      phase: 'prepare',
      choice,
      startedAt: start,
      releaseAt: Math.min(resolveAt, toTick(start + prepTicks * MATCH_BASE_TICK_SECONDS)),
      resolveAt,
      from: { x: carrier.x, y: carrier.y },
      target: { ...choice.point },
      actorId: carrier.id,
      receiverId: choice.targetId,
      targets: {},
      targetsAt: -1,
      decision: {
        recognized: decision.recognized,
        missed: decision.missed,
        chosenQ: decision.chosenQ,
        bestQ: decision.bestQ,
      },
    }
    if (choice.kind === 'dribble') action.releaseAt = resolveAt
    this.state.action = action
    if (this.state.step % 2 === 0) commentPossession(this.state, carrier)
    // 先设好本步 id 再判犯规：v2 的派生随机数就是按 step 取的，这样两边不会错位。
    const foul = this.maybeTacticalFoul(opp, carrier)
    if (foul) {
      action.kind = 'foul'
      action.resolveAt = Math.min(action.resolveAt, toTick(start + MATCH_BASE_TICK_SECONDS))
      action.releaseAt = action.resolveAt
    }
  }

  private beginLooseAction(): void {
    let nearest: { player: MatchPlayerState; dist: number } | null = null
    for (const team of this.state.teams) {
      for (const player of team.players) {
        if (!player.onPitch || player.position === 'GK') continue
        const dist = distance(player, this.state.ball)
        if (!nearest || dist < nearest.dist) nearest = { player, dist }
      }
    }
    const start = this.state.clock
    const periodEnd = this.state.half === 1 ? this.durationSeconds / 2 : this.durationSeconds
    const duration = nearest ? clamp(nearest.dist / 6.2, 1, 3.2) : 1
    const resolveAt = Math.min(periodEnd, toTick(start + duration))
    const id = this.state.step + 1
    this.state.step = id
    const action: MatchActionState = {
      id,
      kind: 'loose',
      phase: 'prepare',
      startedAt: start,
      releaseAt: resolveAt,
      resolveAt,
      from: { x: this.state.ball.x, y: this.state.ball.y },
      target: { x: this.state.ball.x, y: this.state.ball.y },
      targets: {},
      targetsAt: -1,
    }
    this.state.action = action
    this.state.phase = 'open'
    if (nearest) this.state.possession = nearest.player.side
  }

  private beginSetPieceAction(sp: SetPieceState): void {
    const type = sp.type
    const teamSide = sp.teamSide
    const team = this.getTeam(teamSide)
    const opp = this.getOpponent(teamSide)
    const gx = goalXOf(teamSide)
    const dir = dirOf(teamSide)
    if (type === 'kickoff') this.resetKickoffPositions(teamSide)
    const start = this.state.clock
    const periodEnd = this.state.half === 1 ? this.durationSeconds / 2 : this.durationSeconds
    const total = type === 'throw_in' ? 5 : type === 'corner' || type === 'free_kick' ? 7 : 6
    let mode: 'pass' | 'shot' | 'cross' = 'pass'
    let taker: MatchPlayerState | null = null
    let target: MatchPlayerState | null = null
    let delivery = { x: sp.x, y: sp.y }
    let cornerNote = ''
    if (type === 'kickoff') {
      taker = this.pickTaker(team, 'pass', sp.x, sp.y)
      target = taker ? this.pickSafeOutlet(team, taker) : null
    } else if (type === 'throw_in') {
      taker = this.nearestOutfielder(team, sp)
      target = taker ? this.pickSafeOutlet(team, taker) : null
    } else if (type === 'goal_kick') {
      taker = this.teamGoalkeeper(team)
      target = taker ? this.pickSafeOutlet(team, taker) : null
    } else if (type === 'corner') {
      const plan = team.setPiecePlan?.corners
      const routineData = this.routineFor(team, sp, 'corner')
      const planned = this.routineTaker(team, routineData)
        ?? resolvePlannedTaker(team.players.filter((player) => player.onPitch), plan?.takerId, (player) => player.position === 'GK')
      const short = routineData ? routineData.preview.delivery === 'short' : plan?.delivery === 'short'
      taker = planned ?? this.pickTaker(team, short ? 'pass' : 'cross', sp.x, sp.y)
      if (short) {
        // 短角配合：不往禁区传中，改成一脚短交重新组织（放弃一次传中机会）。
        mode = 'pass'
        const plannedShort = routineData?.preview.shortReceiverId
          ? team.players.find(p => p.onPitch && p.id !== taker?.id && p.sourceId === routineData.preview.shortReceiverId)
          : undefined
        target = taker ? (plannedShort ?? this.nearestTeammate(team, taker)) : null
        cornerNote = '短角配合'
      } else {
        const targetFromRoutine = this.routineTarget(routineData)
        const rawTarget = targetFromRoutine ?? (plan?.delivery ?? 'auto')
        const targetCorner: DeliveryTarget = rawTarget === 'auto' || rawTarget === 'short' ? 'penalty_spot' : rawTarget
        delivery = deliverySpotByTarget(targetCorner, abstractDeliveryGeometry(gx, dir as 1 | -1, GOAL_Y, sp.y, 8, PITCH_WIDTH))
        mode = 'cross'
        cornerNote = cornerDeliveryNote(targetFromRoutine ?? plan?.delivery)
      }
    } else if (type === 'free_kick') {
      const fk = team.setPiecePlan?.freeKicks
      const routineData = this.routineFor(team, sp, 'fk')
      const dist = distance(sp, { x: gx, y: GOAL_Y })
      const inShotRange = dist < FREE_KICK_SHOT_RANGE && Math.abs(sp.y - GOAL_Y) < 22
      const routineDelivery = routineData?.preview.delivery
      const allowDeepCross = routineData?.routine.kind === 'deep_fk'
        && (routineDelivery === 'inswing' || routineDelivery === 'outswing' || routineData.deployment.target !== 'auto')
      const inCrossRange = dist < (allowDeepCross ? 68 : FREE_KICK_DELIVERY_RANGE)
      if (routineData) {
        mode = routineDelivery === 'short'
          ? 'pass'
          : (routineDelivery === 'shot' || routineDelivery === 'auto') && inShotRange
            ? 'shot'
            : inCrossRange
              ? 'cross'
              : 'pass'
      } else if (fk?.preference === 'pass') mode = 'pass'
      else if (fk?.preference === 'cross') mode = inCrossRange ? 'cross' : 'pass'
      else mode = inShotRange ? 'shot' : inCrossRange ? 'cross' : 'pass'
      const onPitch = team.players.filter((player) => player.onPitch)
      const isGk = (player: MatchPlayerState) => player.position === 'GK'
      const preferredId = mode === 'shot'
        ? fk?.directTakerId ?? fk?.deliveryTakerId
        : fk?.deliveryTakerId ?? fk?.directTakerId
      const planned = this.routineTaker(team, routineData) ?? resolvePlannedTaker(onPitch, preferredId, isGk)
      taker = planned ?? this.pickTaker(team, mode === 'shot' ? 'shoot' : mode === 'cross' ? 'cross' : 'pass', sp.x, sp.y, true)
      if (mode === 'shot') delivery = { x: gx, y: GOAL_Y }
      else if (mode === 'cross') delivery = this.setPieceDeliveryPoint(team, sp, this.routineTarget(routineData) ?? fk?.crossTarget)
      else {
        const plannedShort = routineDelivery === 'short' && routineData?.preview.shortReceiverId
          ? team.players.find(p => p.onPitch && p.id !== taker?.id && p.sourceId === routineData.preview.shortReceiverId)
          : undefined
        target = taker ? (plannedShort ?? this.pickSafeOutlet(team, taker)) : null
      }
    } else {
      mode = 'shot'
      const planned = resolvePlannedTaker(team.players.filter((player) => player.onPitch), effectivePenaltyPlan(team)?.takerId, (player) => player.position === 'GK')
      taker = planned ?? this.pickTaker(team, 'shoot', gx - dir * 12, GOAL_Y)
      delivery = { x: gx, y: GOAL_Y }
    }
    if (!taker) {
      this.state.pendingSetPiece = null
      this.state.ball = { x: PITCH_LENGTH / 2, y: GOAL_Y, ownerId: null, justReceived: false }
      this.state.phase = 'open'
      return
    }
    // 定位球传中的受风落点在「出球」时统一算一次：
    // 连续路径在 releaseContinuousAction 里算出球路+落点，批量路径在 executeSetPiece 里算，
    // 这里保持标称落点，避免创建和出球各算一次。
    const point = mode === 'shot' ? { x: gx, y: GOAL_Y } : mode === 'cross' ? delivery : target ? { x: target.x, y: target.y } : { x: sp.x + dir * 14, y: sp.y }
    const choice: MatchActionChoice = {
      kind: mode === 'shot' ? 'shoot' : 'pass',
      type: mode === 'cross' ? 'cross' : undefined,
      targetId: target?.id,
      point,
      label: type === 'kickoff' ? '开球' : type === 'corner' ? '角球' : type === 'penalty' ? '点球' : type === 'free_kick' ? '任意球' : '定位球',
      estimatedP: 0.8,
      successValue: 0,
      failureValue: 0,
      estimatedTime: total,
    }
    const flightSeconds = mode === 'shot' ? 0.6 : mode === 'cross' ? 0.9 : 0.7
    const setup = Math.max(0.8, total - flightSeconds - 0.3)
    const releaseAt = toTick(start + setup)
    const resolveAt = Math.min(periodEnd, toTick(start + total))
    const id = this.state.step + 1
    this.state.step = id
    const action: MatchActionState = {
      id,
      kind: 'setpiece',
      phase: 'prepare',
      choice,
      startedAt: start,
      releaseAt: Math.min(releaseAt, resolveAt - MATCH_BASE_TICK_SECONDS),
      resolveAt,
      from: { x: sp.x, y: sp.y },
      target: { ...choice.point },
      restart: type,
      setPiece: { type, teamSide, x: sp.x, y: sp.y, takerId: taker.id, mode, targetId: target?.id },
      actorId: taker.id,
      receiverId: target?.id,
      targets: {},
      targetsAt: -1,
      decision: { recognized: 0, missed: 0, chosenQ: 0, bestQ: 0 },
    }
    this.state.action = action
    this.state.pendingSetPiece = null
    this.state.phase = 'setpiece'
    this.state.possession = teamSide
    this.state.ball = { x: sp.x, y: sp.y, ownerId: null, justReceived: false }
    action.targets = this.buildSetPieceTargets(action, team, opp)
    action.targetsAt = start
    const note = type === 'kickoff' ? `${team.name} 在中圈开球。`
      : type === 'throw_in' ? `${team.name} 获得界外球。`
        : type === 'goal_kick' ? `${team.name} 门将开球门球。`
          : type === 'corner' ? (cornerNote ? `${team.name} 获得角球，按部署发向${cornerNote}。` : `${team.name} 获得角球。`)
            : type === 'penalty' ? `${taker.name} 站上点球点。`
              : `${team.name} 获得任意球。`
    this.log('setpiece', teamSide, note, { playerId: taker.id })
  }

  private buildSetPieceTargets(action: MatchActionState, team: MatchTeamState, opp: MatchTeamState): Record<string, { x: number; y: number }> {
    const targets: Record<string, { x: number; y: number }> = {}
    const sp = action.setPiece!
    const taker = this.playerById(action.actorId)
    const choice = action.choice as unknown as ActionChoice
    const presser = taker ? this.pickPresser(opp, taker) : null
    const marking = this.buildMarking(opp, team)
    for (const player of [...team.players, ...opp.players]) {
      if (!player.onPitch) continue
      const ownTeam = player.side === team.side ? team : opp
      const otherTeam = player.side === team.side ? opp : team
      targets[player.id] = this.desiredTarget(player, player.side === team.side, ownTeam, otherTeam, taker ?? player, choice, presser, marking)
    }
    if (taker) targets[taker.id] = { x: sp.x, y: sp.y }
    const hasV2 = !!(team.setPieceRoutines || opp.setPieceRoutines)
    if (sp.type === 'corner' || (sp.type === 'free_kick' && (sp.mode === 'cross' || hasV2))) {
      const gx = goalXOf(team.side)
      const dir = dirOf(team.side)
      const routineData = this.routineFor(team, sp, sp.type === 'corner' ? 'corner' : 'fk', 'attack', taker?.sourceId)
      const defenseData = this.routineFor(opp, sp, sp.type === 'corner' ? 'corner' : 'fk', 'defend')
      const bySource = new Map(team.players.filter(player => player.onPitch).map(player => [player.sourceId, player]))
      if (routineData) {
        for (const assignment of routineData.preview.assignments) {
          const player = bySource.get(assignment.playerId)
          if (!player || (taker && player.id === taker.id)) continue
          targets[player.id] = {
            x: clamp((dir > 0 ? assignment.anchor.x : 1 - assignment.anchor.x) * PITCH_LENGTH, 3, PITCH_LENGTH - 3),
            y: clamp((dir > 0 ? assignment.anchor.y : 1 - assignment.anchor.y) * PITCH_WIDTH, 2, PITCH_WIDTH - 2),
          }
        }
      }
      const attackers = team.players.filter((player) => player.onPitch && player.position !== 'GK').sort((a, b) => b.attrs.heading - a.attrs.heading)
      const defenders = opp.players.filter((player) => player.onPitch && player.position !== 'GK').sort((a, b) => b.attrs.heading - a.attrs.heading)
      if (!routineData && (sp.type === 'corner' || sp.mode === 'cross')) attackers.slice(0, 3).forEach((player, index) => {
        targets[player.id] = { x: clamp(gx - dir * (7 + index * 2), 4, PITCH_LENGTH - 4), y: clamp(GOAL_Y + (index - 1) * 7, 20, 44) }
      })
      if (defenseData) {
        const defDir = dirOf(opp.side)
        const defBySource = new Map(opp.players.filter(player => player.onPitch).map(player => [player.sourceId, player]))
        for (const assignment of defenseData.preview.assignments) {
          const player = defBySource.get(assignment.playerId)
          if (!player) continue
          targets[player.id] = {
            x: clamp((defDir > 0 ? assignment.anchor.x : 1 - assignment.anchor.x) * PITCH_LENGTH, 3, PITCH_LENGTH - 3),
            y: clamp((dir > 0 ? assignment.anchor.y : 1 - assignment.anchor.y) * PITCH_WIDTH, 2, PITCH_WIDTH - 2),
          }
        }
      } else if (sp.type === 'corner' || sp.mode === 'cross') defenders.slice(0, 4).forEach((player, index) => {
        targets[player.id] = { x: clamp(gx - dir * (3 + index * 1.5), 3, PITCH_LENGTH - 3), y: clamp(GOAL_Y + (index - 1.5) * 6, 22, 42) }
      })
      const gk = this.teamGoalkeeper(opp)
      if (gk && (sp.type === 'corner' || sp.mode === 'cross')) targets[gk.id] = { x: gx - dir, y: GOAL_Y }
    } else if (sp.type === 'penalty') {
      const gx = goalXOf(team.side)
      const dir = dirOf(team.side)
      targets[taker!.id] = { x: gx - dir * 12, y: GOAL_Y }
      const gk = this.teamGoalkeeper(opp)
      if (gk) targets[gk.id] = { x: gx - dir * 0.8, y: GOAL_Y }
    } else if (sp.type === 'goal_kick') {
      const dir = dirOf(team.side)
      targets[taker!.id] = { x: ownGoalXOf(team.side) + dir * 6, y: GOAL_Y }
    }
    return targets
  }

  private refreshActionTargets(action: MatchActionState): void {
    if (action.kind === 'foul') return
    if (action.kind === 'setpiece' && this.state.clock < action.releaseAt - 1e-6) return
    const owner = this.carrier()
    const receiver = action.receiverId ? this.playerById(action.receiverId) : undefined
    const teamSide = action.setPiece?.teamSide ?? owner?.side ?? this.playerById(action.actorId)?.side ?? this.state.possession ?? 'home'
    const team = this.getTeam(teamSide)
    const opp = this.getOpponent(teamSide)
    const carrier = owner ?? receiver ?? this.nearestToBall() ?? this.playerById(action.actorId)
    if (!carrier) return
    const choice = (action.choice as unknown as ActionChoice | undefined) ?? {
      kind: 'dribble', point: { x: this.state.ball.x, y: this.state.ball.y }, label: '', estimatedP: 0, successValue: 0, failureValue: 0, estimatedTime: 0,
    }
    const tick = this.state.tick ?? 0
    if (!action.targets) action.targets = {}
    const chasers = action.kind === 'loose' ? this.looseChasers() : null
    let anyDue = false
    for (let s = 0; s < 2 && !anyDue; s++) {
      const side = s === 0 ? team : opp
      for (const player of side.players) {
        if (!player.onPitch) continue
        if (!action.targets[player.id] || this.intentDue(player.id, tick) || chasers?.has(player.id)) {
          anyDue = true
          break
        }
      }
    }
    if (!anyDue) return
    const presser = this.pickPresser(opp, carrier)
    const marking = this.buildMarking(opp, team)
    action.presserId = presser ?? undefined
    for (let s = 0; s < 2; s++) {
      const side = s === 0 ? team : opp
      for (const player of side.players) {
        if (!player.onPitch) continue
        if (action.targets[player.id] && !this.intentDue(player.id, tick) && !chasers?.has(player.id)) continue
        if (chasers?.has(player.id)) {
          action.targets[player.id] = { x: this.state.ball.x, y: this.state.ball.y }
          continue
        }
        const ownTeam = player.side === team.side ? team : opp
        const otherTeam = player.side === team.side ? opp : team
        action.targets[player.id] = this.desiredTarget(player, player.side === team.side, ownTeam, otherTeam, carrier, choice, presser, marking)
      }
    }
    action.targetsAt = this.state.clock
  }

  private intentDue(id: string, tick: number): boolean {
    let cached = this.intentScheduleCache?.get(id)
    if (!cached) {
      let hash = 2166136261
      for (const char of id) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619) >>> 0
      const period = 2 + (hash % 4)
      cached = { period, offset: hash % period }
      ;(this.intentScheduleCache ??= new Map()).set(id, cached)
    }
    return (tick + cached.offset) % cached.period === 0
  }

  private nearestToBall(): MatchPlayerState | undefined {
    let best: MatchPlayerState | undefined
    let bestDist = Infinity
    for (const team of this.state.teams) {
      for (const player of team.players) {
        if (!player.onPitch) continue
        const dist = distance(player, this.state.ball)
        if (dist < bestDist) {
          best = player
          bestDist = dist
        }
      }
    }
    return best
  }

  private looseChasers(): Set<string> {
    const picked = new Set<string>()
    for (const team of this.state.teams) {
      team.players
        .filter((player) => player.onPitch && (player.position !== 'GK' || inBox(team.side, this.state.ball) || distance(player, this.state.ball) < 10))
        .sort((a, b) => distance(a, this.state.ball) - distance(b, this.state.ball))
        .slice(0, 2)
        .forEach((player) => picked.add(player.id))
    }
    return picked
  }

  /** 场地适应：把环境的起步惩罚、球员适应技能、俱乐部全天候基地与主场适应合并成实际倍率。 */
  private environmentStartScale(player: MatchPlayerState): number {
    const physics = matchEnvironmentPhysics(this.state.environment)
    if (physics.playerStartScale >= 1) return 1
    const team = this.getTeam(player.side)
    return playerEnvironmentStartScale(physics.playerStartScale, this.state.environment!.surface, player, team.weatherStage, !!team.weatherHomeAdvantage)
  }

  private temperatureStaminaScale(player: MatchPlayerState): number {
    const physics = matchEnvironmentPhysics(this.state.environment)
    if (physics.staminaDrainScale <= 1) return 1
    const team = this.getTeam(player.side)
    return effectiveTemperatureStaminaScale(physics.staminaDrainScale, team.weatherStage, !!team.weatherHomeAdvantage)
  }

  private temperatureMoveScales(player: MatchPlayerState): { pace: number; accel: number } {
    const physics = matchEnvironmentPhysics(this.state.environment)
    if (physics.paceScale >= 1 && physics.accelScale >= 1) return { pace: 1, accel: 1 }
    const team = this.getTeam(player.side)
    return {
      pace: effectiveTemperatureMoveScale(physics.paceScale, team.weatherStage, !!team.weatherHomeAdvantage),
      accel: effectiveTemperatureMoveScale(physics.accelScale, team.weatherStage, !!team.weatherHomeAdvantage),
    }
  }

  private motionProfileFor(player: MatchPlayerState): MotionProfile {
    // 用整数百分位做键：缓存连同 profile 一起存档，读档后不会在动作中途重算。
    const staminaKey = Math.round((player.stamina / Math.max(1, player.maxStamina)) * 100)
    this.state.motionProfiles ??= {}
    const cached = this.state.motionProfiles[player.id]
    if (cached && cached.stamina === staminaKey) return cached.profile
    const scale = this.environmentStartScale(player)
    const tempMove = this.temperatureMoveScales(player)
    const profile = motionProfileOf({
      speed: this.eff(player, 'speed') * tempMove.pace,
      acceleration: this.eff(player, 'acceleration', { wide: wideZone(player) }) * scale * tempMove.accel,
      agility: this.eff(player, 'agility'),
      stamina: staminaKey / 100,
    })
    this.state.motionProfiles[player.id] = { stamina: staminaKey, profile }
    return profile
  }

  private integrateTeams(dt: number): void {
    const action = this.state.action
    if (!action) return
    const presser = action.presserId ?? null
    for (const team of this.state.teams) {
      const opp = this.getOpponent(team.side)
      for (const player of team.players) {
        if (!player.onPitch) continue
        const target = action.targets?.[player.id]
        if (!target) continue
        const ratio = player.stamina / Math.max(1, player.maxStamina)
        let profile = this.motionProfileFor(player)
        if (player.styleImprint && play.tracksMovement(player.styleImprint.id) && action.kind !== 'setpiece' && action.kind !== 'foul') {
          const owner = this.carrier() ?? undefined,
            id = player.styleImprint.id
          const line = id === 'drop-and-release' ? this.imprintLine(team, opp) : 0
          const bonus = play.movement(
            player,
            player,
            target,
            owner,
            this.imprintTime(),
            action.kind === 'open' && action.choice?.kind === 'dribble',
            action.kind === 'open',
            line,
            action.chaseId === player.id ? String(action.id) : undefined,
            id==='blindside-arrival' ? team.players.some(q=>q.onPitch && (q.x-player.x)*dirOf(team.side)>0) : undefined,
          )
          if (bonus && (id === 'overlap-outside' || id === 'chase-behind'))
            profile = { ...profile, acceleration: profile.acceleration + 0.0869 * bonus }
          // 本连续运动模型带球使用无球速度上限，没有带球损失时不额外提速。
        }
        const stored = player.motion
        const motion: MotionState = {
          x: player.x,
          y: player.y,
          vx: stored?.vx ?? 0,
          vy: stored?.vy ?? 0,
          heading: stored?.heading ?? 0,
        }
        stepMotion(motion, profile, target, dt)
        const nx = clamp(motion.x, 2, PITCH_LENGTH - 2)
        const ny = clamp(motion.y, 2, PITCH_WIDTH - 2)
        const moved = Math.hypot(nx - player.x, ny - player.y)
        player.x = nx
        player.y = ny
        if (stored) {
          stored.vx = motion.vx
          stored.vy = motion.vy
          stored.heading = motion.heading
        } else {
          player.motion = { vx: motion.vx, vy: motion.vy, heading: motion.heading }
        }
        if (moved > 0) {
          player.stats.distance += moved
          this.state.stats[player.side].distance += moved
        }
        const endurance = this.eff(player, 'endurance')
        const enduranceFactor = 0.7 + endurance / 180
        const pTeam = player.side === team.side ? team : opp
        const pInst = pTeam.instructions
        const instStam = pInst
          ? (pInst.transition.onLoss === 'counterpress' ? 0.06 : pInst.transition.onLoss === 'regroup' ? -0.04 : 0)
            + (pInst.defense.line === 'high' ? 0.05 : pInst.defense.line === 'low' ? -0.04 : 0)
            + (pInst.possession.tempo === 'fast' ? 0.04 : pInst.possession.tempo === 'slow' ? -0.02 : 0)
          : 0
        const pressIntensity = 1 + (player.side === opp.side ? PRESS_LEVEL[opp.tactics.press] * 0.08 : 0) + (player.role === 'cm_destroyer' ? 0.06 : 0) + instStam
        const condPressRelief = !this.legacyRules ? conditioningHighPressRelief(pTeam.positionComplex?.conditioning ?? 0) : 0
        const effPressIntensity = condPressRelief > 0 && pressIntensity > 1
          ? 1 + (pressIntensity - 1) * (1 - condPressRelief)
          : pressIntensity
        let drain = (moved * 0.028 + 0.018 * (dt / 4.1)) * effPressIntensity * this.staminaFactor(player) * this.temperatureStaminaScale(player) / enduranceFactor
        if (!this.legacyRules) drain *= 0.77
        if (player.skills.includes('iron_lung')) drain *= 1 - (0.05 + (skillTierMultiplier(player, 'iron_lung') - 1) * 0.25)
        if (this.state.rebalanceV2 && player.skills.includes('injury_prevention')) drain *= Math.max(0.85, 1 - 0.04 * skillTierMultiplier(player, 'injury_prevention'))
        if (!this.legacyRules) drain *= reserveStaminaDrainScale(player, this.state.teams[player.side === 'home' ? 1 : 0])
        if (player.position === 'GK') drain *= 0.5
        if (player.side === opp.side && presser === player.id) drain *= 1.12
        const staminaTrait = starTraitOf(player.traitId)
        if (staminaTrait?.kind === 'stamina' && this.traitConditionMet(player, staminaTrait.when)) drain *= 1 - staminaTrait.drain / 100
        player.stamina = Math.max(0, player.stamina - drain)
        if (staminaTrait?.kind === 'secondWind' && !player.traitUsed && player.stamina / Math.max(1, player.maxStamina) < 0.6) {
          player.traitUsed = true
          player.stamina = Math.min(player.maxStamina, player.stamina + player.maxStamina * staminaTrait.stamina / 100)
        }
        if (moved < 0.08 && player.stamina < player.maxStamina) player.stamina = Math.min(player.maxStamina, player.stamina + 0.02 * (dt / 4.1))
        player.stats.staminaLeft = Math.round((player.stamina / Math.max(1, player.maxStamina)) * 100)
      }
    }
  }

  private glueBallToOwner(): void {
    const owner = this.carrier()
    if (!owner) return
    this.state.ball.x = owner.x
    this.state.ball.y = owner.y
  }

  /**
   * 当前时段的风向量。本引擎的坐标始终让主队攻向 +x，所以真正换边的是**风**：
   * 下半场与加时上半场把风向量反向两轴，加时下半场再翻回。同一时段两队共用一个向量。
   */
  private windVector(): { x: number; y: number } {
    return matchEnvironmentWindForHalf(this.state.environment, this.state.half, this.state.extraTimeHalf)
  }

  /**
   * 风对球路的位移：空中球按「风加速度 × 飞行时长² / 2」偏移落点。
   * 标准无风环境返回原点，旧比赛逐位不变。
   */
  private driftFlightTarget(
    from: { x: number; y: number },
    to: { x: number; y: number },
    span: number,
    airborne: boolean,
    weatherStage?: number,
    isHome = false,
  ): { x: number; y: number } {
    void from
    if (!airborne) return to
    const wind = this.windVector()
    const physics = matchEnvironmentPhysics(this.state.environment)
    if (physics.windAccel <= 0 || (wind.x === 0 && wind.y === 0)) return to
    const windScale = effectiveWeatherWindScale(weatherStage, isHome)
    const half = 0.5 * physics.windAccel * windScale * span * span
    return {
      x: clamp(to.x + wind.x * half, 1, PITCH_LENGTH - 1),
      y: clamp(to.y + wind.y * half, 1, PITCH_WIDTH - 1),
    }
  }

  /**
   * 传中/高球的受风落点与飞行时长。视觉球路、落点争顶和批量结算共用这一个函数，
   * 保证「结算在哪、画面就落在哪」，且环境修正只应用一次。
   */
  private crossLanding(
    from: { x: number; y: number },
    intended: { x: number; y: number },
    weatherStage?: number,
    isHome = false,
  ): { to: { x: number; y: number }; span: number } {
    const nominal = {
      x: clamp(intended.x, 1, PITCH_LENGTH - 1),
      y: clamp(intended.y, 1, PITCH_WIDTH - 1),
    }
    const span = clamp(distance(from, nominal) / 19, 0.18, 2.4)
    return { to: this.driftFlightTarget(from, nominal, span, true, weatherStage, isHome), span }
  }

  private releaseContinuousAction(action: MatchActionState): void {
    const carrier = this.playerById(action.actorId) ?? this.carrier()
    const choice = action.choice as unknown as ActionChoice | undefined
    if (!carrier || !choice) return
    const team = this.getTeam(carrier.side)
    const opp = this.getOpponent(carrier.side)
    const sp = action.setPiece
    const launch = sp ? { x: sp.x, y: sp.y } : { x: carrier.x, y: carrier.y }
    let flight: MatchBallFlight | null = null
    if (choice.kind === 'pass') {
      const outlet = sp ? undefined : this.imprintShortPass(carrier, choice, this.state.clock)
      if (outlet?.passingBonus) action.halfTurnPassBonus = outlet.passingBonus
      if (outlet?.oneTouchLink) action.oneTouchLink = true
      let to = { ...choice.point }
      if (choice.type !== 'through' && choice.type !== 'cross') {
        const receiver = this.playerById(choice.targetId ?? null)
        if (receiver) {
          const rough = distance(launch, receiver) / 22
          to = {
            x: clamp(receiver.x + (receiver.motion?.vx ?? 0) * rough * 0.6, 2, PITCH_LENGTH - 2),
            y: clamp(receiver.y + (receiver.motion?.vy ?? 0) * rough * 0.6, 2, PITCH_WIDTH - 2),
          }
        }
      }
      const q = this.playerById(choice.targetId)
      if (!sp && q) {
        action.delivery = play.delivery(
          carrier,
          q,
          launch,
          to,
          choice.type,
          choice.type !== 'cross' && distance(launch, to) <= 22,
          (q.motion?.vx ?? 0) * dirOf(q.side) > 0,
          this.imprintTime(),
          this.state.ball.imprintWindow,
        )
        if (choice.type === 'cross') action.delivery = play.crossRunners(team.players, carrier, launch, action.delivery)
        if (action.delivery?.runner && q.imprintRun) action.runTrace = { ...q.imprintRun }
        if (
          choice.type === 'through' &&
          opp.players.some((p) => play.active(p, 'chase-behind')) &&
          (to.x - this.imprintLine(team, opp)) * dirOf(team.side) > 0
        ) {
          const chaser = this.kernel.findLineInterceptors(opp, launch, to)[0]?.player
          if (chaser && play.active(chaser, 'chase-behind')) action.chaseId = chaser.id
        }
      }
      let speed = choice.type === 'cross' ? 19 : distance(launch, to) > 25 ? 19 : 22
      // 场地只改变地滚球的减速：泥/沙更早停下，雪地更滑。
      // 传中一定是高球；18 米以上的长传按高球算。
      const airborne = choice.type === 'cross' || distance(launch, to) > 18
      if (!airborne) speed /= matchEnvironmentPhysics(this.state.environment).groundDecelScale
      const span = clamp(distance(launch, to) / speed, 0.18, Math.max(0.2, action.resolveAt - this.state.clock))
      let endsAt = toTick(this.state.clock + span)
      let truncated = false
      if (choice.type === 'cross') {
        const landing = this.crossLanding(launch, to, team.weatherStage, !!team.weatherHomeAdvantage)
        const periodEnd = this.state.half === 1 ? this.durationSeconds / 2 : this.durationSeconds
        const arrival = toTick(this.state.clock + landing.span)
        endsAt = Math.min(periodEnd, arrival)
        truncated = arrival > periodEnd + 1e-6
        if (truncated) {
          const nominal = {
            x: clamp(to.x, 1, PITCH_LENGTH - 1),
            y: clamp(to.y, 1, PITCH_WIDTH - 1),
          }
          const elapsed = Math.max(0, endsAt - this.state.clock)
          const fraction = elapsed / landing.span
          const partial = {
            x: launch.x + (nominal.x - launch.x) * fraction,
            y: launch.y + (nominal.y - launch.y) * fraction,
          }
          to = this.driftFlightTarget(launch, partial, elapsed, true, team.weatherStage, !!team.weatherHomeAdvantage)
        } else {
          to = landing.to
        }
        choice.point = { ...to }
        action.resolveAt = endsAt
      } else if (airborne) {
        to = this.driftFlightTarget(launch, to, span, true, team.weatherStage, !!team.weatherHomeAdvantage)
        // 结算和画面用同一个落点：环境修正只应用一次。
        choice.point = { x: to.x, y: to.y }
      }
      flight = { kind: 'pass', from: launch, to, startedAt: this.state.clock, endsAt, ...(truncated ? { truncated: true } : {}) }
    } else if (choice.kind === 'shoot') {
      const opts = {
        point: { x: carrier.x, y: carrier.y },
        header: false,
        penalty: sp?.type === 'penalty',
        freeKick: sp?.type === 'free_kick',
      }
      action.insideShot = play.insideShot(carrier, launch, this.imprintTime())
      action.shotWindow = this.state.ball.imprintWindow
      const aim = this.shotAimFor(carrier, opp, opts)
      action.shotTarget = aim.target
      // 首轮风不作用于射门：进球判定只看是否越过门线平面与预定结果，
      // 让射门受风会出现「画面偏出门框仍算进球」。
      const span = clamp(distance(launch, aim.point) / 30, 0.25, Math.max(0.25, action.resolveAt - this.state.clock))
      flight = { kind: 'shot', from: launch, to: aim.point, startedAt: this.state.clock, endsAt: toTick(this.state.clock + span) }
    } else if (choice.kind === 'clear') {
      const span = clamp(distance(launch, choice.point) / 24, 0.2, Math.max(0.2, action.resolveAt - this.state.clock))
      flight = { kind: 'loose', from: launch, to: this.driftFlightTarget(launch, choice.point, span, true, team.weatherStage, !!team.weatherHomeAdvantage), startedAt: this.state.clock, endsAt: toTick(this.state.clock + span) }
    }
    if (!flight) return
    action.flight = flight
    action.phase = 'flight'
    this.state.ball = { x: launch.x, y: launch.y, ownerId: null, justReceived: false }
  }

  private shotAimFor(
    shooter: MatchPlayerState,
    opp: MatchTeamState,
    opts: { point: { x: number; y: number }; header: boolean; penalty: boolean; freeKick: boolean },
  ): { target: GoalDetail['target']; point: { x: number; y: number } } {
    const detailRng = derivedRng(this.state.seed, 'shot-detail', this.state.step, this.state.log.length)
    const balance = (this.eff(shooter, 'firstTouch') + this.eff(shooter, 'agility')) / 2
    if (!opts.header && !(opts.penalty && shooter.foot !== 'B')) chooseShotFoot(shooter, opts.point.y, balance, detailRng)
    const precision = opts.header
      ? 0.7 * this.eff(shooter, 'heading') + 0.3 * this.eff(shooter, 'composure')
      : 0.7 * this.eff(shooter, 'shooting') + 0.3 * this.eff(shooter, 'composure')
    const gk = this.teamGoalkeeper(opp)
    const target = chooseShotTarget(precision, detailRng, gk ? gk.y - GOAL_Y : 0)
    return { target, point: shotAimPoint(shooter.side, target) }
  }

  private positionFlight(action: MatchActionState): void {
    const flight = action.flight
    if (!flight) return
    const span = Math.max(0.1, flight.endsAt - flight.startedAt)
    const t = clamp((this.state.clock - flight.startedAt) / span, 0, 1)
    this.state.ball.x = flight.from.x + (flight.to.x - flight.from.x) * t
    this.state.ball.y = flight.from.y + (flight.to.y - flight.from.y) * t
    this.state.ball.ownerId = null
    if (t >= 1 && action.phase === 'flight') action.phase = 'settle'
  }

  private resolveContinuousAction(action: MatchActionState): void {
    const logStart = this.state.log.length
    let entry: MatchLogEntry | null = null
    if (action.kind === 'foul' || action.flight?.truncated) {
      this.state.action = null
      return
    }
    if (action.kind === 'loose') {
      entry = this.resolveLooseBall()
    } else if (action.kind === 'setpiece') {
      entry = this.resolveSetPiece(action)
    } else {
      const carrier = this.playerById(action.actorId) ?? this.carrier()
      const choice = action.choice as unknown as ActionChoice | undefined
      if (carrier && choice) {
        const team = this.getTeam(carrier.side)
        const opp = this.getOpponent(carrier.side)
        if (choice.kind === 'pass') {
          choice.start = action.flight?.from
          entry = this.resolvePass(team, opp, carrier, choice, {
            receiveAt: action.resolveAt,
            passingBonus: action.halfTurnPassBonus,
            oneTouchLink: action.oneTouchLink,
            delivery: action.delivery,
            trace: action.runTrace,
          })
        } else if (choice.kind === 'dribble') {
          entry = this.resolveDribble(team, opp, carrier, choice, action.resolveAt - action.startedAt)
        } else if (choice.kind === 'shoot') {
          entry = this.resolveShot(carrier, team, opp, {
            point: action.flight?.from ?? { x: carrier.x, y: carrier.y }, header: false, penalty: false, freeKick: false, target: action.shotTarget,
          })
        } else {
          entry = this.resolveClear(team, carrier, choice)
        }
      }
    }
    this.state.action = null
    if (entry === null) entry = this.state.log.slice(logStart).at(-1) ?? null
    const carrier = this.playerById(action.actorId)
    if (entry?.reason && carrier && action.decision) {
      if (action.decision.missed > 0 && (action.choice?.kind === 'pass' || action.choice?.kind === 'dribble')) {
        this.addFailure(carrier, 'unrecognized', `${carrier.name} 没有识别到更向前的线路`)
      }
      if (action.decision.chosenQ < action.decision.bestQ - 0.05 && action.choice?.kind !== 'clear') {
        this.addFailure(carrier, 'misjudged', `${carrier.name} 在多个选择中选了一个风险收益更差的动作`)
      }
    }
    this.state.phase = this.state.pendingSetPiece ? 'setpiece' : 'open'
  }

  private resolveSetPiece(action: MatchActionState): MatchLogEntry | null {
    const sp = action.setPiece
    const choice = action.choice as unknown as ActionChoice | undefined
    if (!sp || !choice) return null
    const team = this.getTeam(sp.teamSide)
    const opp = this.getOpponent(sp.teamSide)
    const taker = this.playerById(sp.takerId ?? null)
    if (!taker) return null
    if (sp.type === 'corner') {
      // 短角配合走普通传球，不进入禁区争顶流程。
      if (sp.mode === 'pass') return this.resolvePass(team, opp, taker, choice)
      // choice.point 已在出球时修正过，和回放采用同一落点。
      return this.resolveAerial(team, opp, choice.point, sp.teamSide, true, taker)
    }
    if (sp.type === 'free_kick') {
      if (sp.mode === 'shot') {
        return this.resolveShot(taker, team, opp, { point: { x: sp.x, y: sp.y }, header: false, penalty: false, freeKick: true, target: action.shotTarget })
      }
      if (sp.mode === 'cross') return this.deliverFreeKick(team, opp, taker, choice.point)
    }
    if (sp.type === 'penalty') {
      return this.resolveShot(taker, team, opp, { point: { x: taker.x, y: taker.y }, header: false, penalty: true, freeKick: false, target: action.shotTarget })
    }
    return this.resolvePass(team, opp, taker, choice)
  }

  private recordContinuousFrame(from: MatchPlaybackPose | undefined, action: MatchActionState, goal: boolean): void {
    if (!this.recordPlayback || !from) return
    const to = capturePlaybackPose(this.state)
    const motion = this.frameMotion(from, to, action)
    // 只有重启的首帧是硬切；定位球准备/飞行继续按子帧插值。
    const restart = action.restart && Math.abs(from.clock - action.startedAt) < 1e-9 ? action.restart : undefined
    const seq = (this.state.playbackSeq ?? 0) + 1
    this.state.playbackSeq = seq
    const frame: MatchPlaybackFrame = {
      step: action.id,
      seq,
      from,
      to,
      ...(motion ? { motion } : {}),
      ...(restart ? { restart } : {}),
      ...(goal ? { goal: true } : {}),
      substep: true,
    }
    // 每个 0.1 秒都记一帧：只保留最近 18 秒，播放时首尾相接，不会隔一帧空 0.1 秒。
    const frames = this.state.playbackFrames ??= []
    frames.push(frame)
    if (frames.length > PLAYBACK_FRAME_LIMIT_V3) frames.splice(0, frames.length - PLAYBACK_FRAME_LIMIT_V3)
    this.state.ballMotion = motion
  }

  private frameMotion(from: MatchPlaybackPose, to: MatchPlaybackPose, action: MatchActionState): BallMotion | undefined {
    const moved = distance(from.ball, to.ball)
    if (action.flight && this.state.clock <= action.flight.endsAt + 1e-6) {
      return {
        step: action.id,
        kind: action.flight.kind,
        from: { x: from.ball.x, y: from.ball.y },
        to: { x: to.ball.x, y: to.ball.y },
      }
    }
    if (to.ball.ownerId && to.ball.ownerId === from.ball.ownerId) {
      return { step: action.id, kind: 'dribble', from: { x: from.ball.x, y: from.ball.y }, to: { x: to.ball.x, y: to.ball.y } }
    }
    if (moved > 0.02 || from.ball.ownerId !== to.ball.ownerId) {
      return { step: action.id, kind: 'loose', from: { x: from.ball.x, y: from.ball.y }, to: { x: to.ball.x, y: to.ball.y } }
    }
    return undefined
  }

  private checkPeriodContinuous(): boolean {
    if (this.state.finished) return true
    const halfLength = this.durationSeconds / 2
    if (this.state.half === 1 && this.state.clock >= halfLength - 1e-6) {
      this.state.clock = halfLength
      this.state.tick = Math.round(halfLength * 10)
      this.state.half = 2
      this.state.action = null
      this.applyConditioningHalftime()
      this.resetKickoffPositions('away')
      this.log('half', 'none', '上半场结束，双方交换半场。', {})
      return true
    }
    if (this.state.half === 2 && this.state.clock >= this.durationSeconds - 1e-6) {
      if (needsShootout(this.knockout, this.state.score, this.state.shootoutOffset)) this.startShootout()
      else this.finishMatch('全场结束。')
      return true
    }
    return false
  }

  /** v3 进球后不立刻把全队拉回中圈：等开球动作开始时再切镜头。 */
  private deferKickoff(side: MatchSide): void {
    delete this.state.recordKeyPass
    this.state.pendingSetPiece = { type: 'kickoff', teamSide: side, x: PITCH_LENGTH / 2, y: GOAL_Y }
    this.state.phase = 'setpiece'
    this.state.possession = side
  }

  simulate(maxSteps = 20000): MatchState {
    let guard = 0
    while (!this.state.finished && guard++ < maxSteps) this.step()
    if (!this.state.finished) {
      this.finishMatch('比赛超过最大步数，按终场处理')
    }
    return this.state
  }

  snapshot() {
    return {
      clock: this.state.clock,
      half: this.state.half,
      score: { ...this.state.score },
      ball: { ...this.state.ball },
      players: this.state.teams.flatMap((team) =>
        [...team.players, ...team.bench].filter((player) => player.onPitch).map((player) => ({
          id: player.id,
          name: player.name,
          number: player.number,
          side: player.side,
          x: player.x,
          y: player.y,
          stamina: player.stamina,
          position: player.position,
          onPitch: player.onPitch,
        })),
      ),
    }
  }

  getTeam(side: MatchSide): MatchTeamState {
    return this.state.teams[side === 'home' ? 0 : 1]
  }

  private getOpponent(side: MatchSide): MatchTeamState {
    return this.getTeam(opponentSide(side))
  }

  /** 助攻：同一队最后一次成功传球发生在 3 步内，且不是射门者自己。 */
  private assistFor(shooter: MatchPlayerState): MatchPlayerState | undefined {
    const pass = this.state.recordAssist
    if (!pass || pass.side !== shooter.side || pass.id === shooter.id) return undefined
    if (this.state.step - pass.step > 3) return undefined
    return this.getTeam(shooter.side).players.find((player) => player.id === pass.id)
  }

  private statsOf(team: MatchTeamState) {
    return this.state.stats[team.side]
  }

  private playerById(id: string | null | undefined): MatchPlayerState | undefined {
    if (!id) return undefined
    for (const team of this.state.teams) {
      const found = team.players.find((player) => player.id === id) ?? team.bench.find((player) => player.id === id)
      if (found) return found
    }
    return undefined
  }

  private carrier(): MatchPlayerState | undefined {
    const player = this.playerById(this.state.ball.ownerId)
    return player?.onPitch ? player : undefined
  }

  private ratingsCache?: MatchRatings

  /** 懒创建：fromState 用 Object.create 恢复引擎，不会跑字段初始值；state 和时长也要在用到时才取。 */
  private get ratings(): MatchRatings {
    return (this.ratingsCache ??= new MatchRatings(() => this.state, () => this.durationSeconds))
  }

  private kernelCache?: SettlementKernel

  /** 结算内核：属性评分走本引擎的 ratings，技能统计和旧规则开关走本引擎的状态。懒创建理由同上。 */
  private get kernel(): SettlementKernel {
    if (!this.kernelCache) {
      const legacy = () => this.legacyRules
      const self = this
      this.kernelCache = new SettlementKernel(this.ratings, {
        markSkill: (player, skillId, condition, applied) => this.markSkill(player, skillId, condition, applied),
        get legacyRules() {
          return legacy()
        },
        get rebalanceV2() {
          return !!self.state.rebalanceV2
        },
        get fastPressDuels() {
          return self.usesCalibratedFlow
        },
        get normalShotGoalBase() {
          return self.state.normalShotGoalBase
        },
        get environment() {
          return self.state.environment
        },
        satisfactionVariance: (player, action) => satisfactionVariance(self.state.seed, player, action, self.state.step),
        positionComplexOf: (side) => self.getTeam(side).positionComplex,
      })
    }
    return this.kernelCache
  }

  eff(player: MatchPlayerState, key: Parameters<typeof effectiveAttr>[3], ctx: MatchEventContext = {}): number {
    return this.ratings.eff(player, key, ctx)
  }

  private traitConditionMet(player: MatchPlayerState, when: TraitCondition, ctx: MatchEventContext = {}): boolean {
    return this.ratings.traitConditionMet(player, when, ctx)
  }

  /**
   * 专属特性的概率判定。按“这一步 + 这名球员 + 用途”派生，不消耗比赛主随机流：
   * 同一步里多次读取结果一致，读档后也一样，比赛仍然可复现。
   */
  private traitRoll(player: MatchPlayerState, purpose: string, chance: number): boolean {
    return this.ratings.traitRoll(player, purpose, chance)
  }

  private shotScopeMatches(scope: ShotScope, chance: ShotChanceDetail, inBoxShot: boolean, opts: { header: boolean; penalty: boolean; freeKick: boolean }): boolean {
    return this.kernel.shotScopeMatches(scope, chance, inBoxShot, opts)
  }

  private passTraitDelta(carrier: MatchPlayerState, interceptor: MatchPlayerState | null, type: ActionChoice['type'], pressure: number, dist = 0, freeKick = false): number {
    return this.kernel.passTraitDelta(carrier, interceptor, type, pressure, dist, freeKick)
  }

  private applyConditioningHalftime(): void {
    if (this.legacyRules) return
    for (const team of this.state.teams) {
      const bonus = conditioningHalftimeRecovery(team.positionComplex?.conditioning ?? 0)
      if (!(bonus > 0)) continue
      for (const player of team.players) {
        if (player.onPitch && !player.sentOff) {
          player.stamina = Math.min(player.maxStamina, player.stamina + player.maxStamina * bonus)
        }
      }
    }
  }

  private staminaFactor(player: MatchPlayerState): number {
    const trait = TRAITS[player.traitId as BaseTraitId]
    const factor = trait?.effect === 'stamina' ? 1 - trait.value / 100 : 1
    if (this.legacyRules) return factor
    const team = this.getTeam(player.side)
    const wing = player.position === 'W' ? wingStaminaScale(team.positionComplex?.w ?? 0) : 1
    const condLv = team.positionComplex?.conditioning ?? 0
    const cond = conditioningStaminaDrainScale(condLv)
    const rawPlanMul = team.planStaminaMul ?? 1
    const pressRelief = conditioningHighPressRelief(condLv)
    const planMul = pressRelief > 0 && rawPlanMul > 1
      ? 1 + (rawPlanMul - 1) * (1 - pressRelief)
      : rawPlanMul
    return factor * wing * cond * planMul
  }

  private openPlay(): MatchLogEntry | null {
    const carrier = this.carrier()
    if (!carrier) {
      // 球没人控制：两队最近的球员真的跑过去抢，而不是把球瞬移到某个人脚下。
      return this.chaseLooseBall()
    }
    const team = this.getTeam(carrier.side)
    const opp = this.getOpponent(carrier.side)
    this.state.possession = carrier.side
    const decision = this.chooseAction(team, opp, carrier)
    const timing = this.computeTiming(team, opp, carrier, decision.choice)
    const choice = decision.choice,
      receiver = this.playerById(choice.targetId)
    if (choice.kind === 'pass' && receiver) {
      choice.imprintLocked = true
      choice.imprintDelivery = play.delivery(
        carrier,
        receiver,
        carrier,
        choice.point,
        choice.type,
        choice.type !== 'cross' && distance(carrier, choice.point) <= 22,
        (receiver.motion?.vx ?? 0) * dirOf(receiver.side) > 0,
        this.imprintTime(this.state.clock + timing.prep),
        this.state.ball.imprintWindow,
      )
      if (choice.type === 'cross') choice.imprintDelivery = play.crossRunners(team.players, carrier, carrier, choice.imprintDelivery)
      if (choice.imprintDelivery?.runner && receiver.imprintRun) choice.imprintTrace = { ...receiver.imprintRun }
      if (
        choice.type === 'through' &&
        opp.players.some((q) => play.active(q, 'chase-behind')) &&
        (choice.point.x - this.imprintLine(team, opp)) * dirOf(team.side) > 0
      ) {
        const q = this.kernel.findLineInterceptors(opp, carrier, choice.point)[0]?.player
        if (q && play.active(q, 'chase-behind')) choice.imprintChaser = q.id
      }
    }
    // 足球越位规则（FIFA Law 11）：直塞球及反击越顶长传的越位判定以出脚瞬间（moveAll 之前）接球人位置为准，
    // 避免合法反越位前插在奔向落点后被误吹；普通短传/非反击长传保留原有落点越位兜底。
    const oppStretchedHigh = (opp.instructions ? opp.instructions.defense.line === 'high' && opp.instructions.possession.tempo === 'fast' : opp.tactics.line === 'high' && opp.tactics.tempo === 'fast')
    const teamCounterDirect = team.instructions?.transition.onGain === 'counter' || team.tactics.passing === 'direct'
    const releaseOffsidePass =
      decision.choice.kind === 'pass'
      && (decision.choice.type === 'through' || (decision.choice.type === 'long' && oppStretchedHigh && teamCounterDirect))
    const offsideAtRelease =
      this.offside && !this.legacyRules && releaseOffsidePass && decision.choice.targetId
        ? (() => {
            const rec = this.playerById(decision.choice.targetId)
            if (!rec || !rec.onPitch) return false
            return this.isOffside(
              rec,
              opp,
              carrier.side,
              decision.choice.type === 'through' ? undefined : carrier.x,
              decision.choice.type === 'through' ? 0.2 : 0.8,
            )
          })()
        : undefined
    if (this.legacyRules) {
      this.moveAll(team, opp, carrier, decision.choice, timing.total,true)
    } else if (decision.choice.kind === 'shoot') {
      // 射门只给防守方准备时间；球飞行时间不能用来先贴住射手。
      this.moveAll(team, opp, carrier, decision.choice, timing.prep,true)
    } else if (decision.choice.kind === 'dribble') {
      // 持球者和防守者同时移动，解决“防守者先追静止持球者”的时序优势。
      this.moveAll(team, opp, carrier, decision.choice, timing.total,true)
    } else {
      this.moveAll(team, opp, carrier, decision.choice, timing.total,true)
    }
    this.state.ball.justReceived = false
    const foul = this.legacyRules ? null : this.maybeTacticalFoul(opp, carrier)
    const entry = foul ?? this.resolveChoice(team, opp, carrier, decision.choice, timing, offsideAtRelease)
    if (entry?.reason && decision.missed > 0 && (decision.choice.kind === 'pass' || decision.choice.kind === 'dribble')) {
      this.addFailure(carrier, 'unrecognized', `${carrier.name} 没有识别到更向前的线路`)
    }
    if (entry?.reason && decision.chosenQ < decision.bestQ - 0.05 && decision.choice.kind !== 'clear') {
      this.addFailure(carrier, 'misjudged', `${carrier.name} 在多个选择中选了一个风险收益更差的动作`)
    }
    const elapsed = this.advanceClock(timing.total)
    this.addPossessionTime(carrier.side, elapsed)
    this.advancePlayerMinutes(elapsed)
    return entry
  }

  private chooseAction(team: MatchTeamState, opp: MatchTeamState, carrier: MatchPlayerState): DecisionResult {
    const candidates: ActionChoice[] = []
    let missed = 0
    let recognized = 0
    const dir = dirOf(carrier.side)
    const prefs = this.rolePreferences(carrier)
    const carrierGoalDistance = distance(carrier, { x: goalXOf(carrier.side), y: GOAL_Y })
    const nearestOpp = this.nearestOpponent(opp, carrier)
    const pressure = nearestOpp ? Math.max(0, 9 - distance(nearestOpp, carrier)) / 9 : 0
    const teammates = team.players.filter((player) => player.onPitch && player.id !== carrier.id)
    // W/CM/CB/FB 的职责专属偏好：无槽位覆盖时由 ROLE_PREFERENCE_BASELINE 提供默认档位，
    // 显式覆盖仍按 effectiveSlotPreferences 裁剪后生效。
    const prefLongSwitch = preferenceValue(prefs, 'longSwitch')
    const prefTempoSwitch = preferenceValue(prefs, 'tempoSwitch')
    const prefKillerPass = preferenceValue(prefs, 'killerPass')
    const prefHalfSpace = preferenceValue(prefs, 'halfSpace')
    const prefByline = preferenceValue(prefs, 'byline')
    const prefEarlyCross = preferenceValue(prefs, 'earlyCross')
    const prefHighOverlap = preferenceValue(prefs, 'highOverlap')
    const prefOverlap = preferenceValue(prefs, 'overlap')
    const prefHugLine = preferenceValue(prefs, 'hugLine')
    const prefCutInside = preferenceValue(prefs, 'cutInside')
    const prefCurlShot = preferenceValue(prefs, 'curlShot')
    const prefLongShot = preferenceValue(prefs, 'longShot')
    const prefLateRun = preferenceValue(prefs, 'lateRun')
    const prefTuckIn = preferenceValue(prefs, 'tuckIn')
    const carrierDepth = progressOf(carrier.side, carrier.x)

    const passChoices: ActionChoice[] = []
    for (const receiver of teammates) {
      const receiverDist = distance(carrier, receiver)
      const forward = (receiver.x - carrier.x) * dir
      const receiverInBox = inBox(carrier.side, receiver)
      let type: ActionChoice['type'] = this.passTypeFor(carrier, receiver, opp)
      // 真实越位意识：开启越位规则时，不会把普通短/长传直接传给明显越位站桩（>4m）的队友。
      if (this.offside && this.usesCalibratedFlow && type !== 'through' && this.isOffside(receiver, opp, carrier.side, carrier.x, 4.0)) {
        continue
      }
      const intended = this.estimatedReceptionPoint(carrier, receiver, type)
      const lineRisk = this.countLineRisk(opp, carrier, intended)
      const safe = forward <= 4 || (type === 'short' && lineRisk <= 1)
      const vision = this.eff(carrier, 'vision', { passing: true, finalThird: progressOf(carrier.side, carrier.x) > 0.65 })
      const oppHighLine = opp.instructions ? opp.instructions.defense.line === 'high' : opp.tactics.line === 'high'
      const oppFastTempo = opp.instructions ? opp.instructions.possession.tempo === 'fast' : opp.tactics.tempo === 'fast'
      const stretchedHigh = oppHighLine && oppFastTempo
      const counterBehind = stretchedHigh && (team.instructions?.transition.onGain === 'counter' || team.tactics.passing === 'direct' || team.instructions?.advanced?.possession?.receiving === 'space')
      const difficulty = Math.max(0, forward) * 0.32 + lineRisk * 5 + (type === 'through' ? 4 : 0) + (receiverDist > 30 ? 5 : 0)
        - (counterBehind && (type === 'through' || (type === 'long' && forward > 8)) ? 3 : 0)
      const recognitionScore = vision * 0.7 + this.eff(carrier, 'teamwork') * 0.1 + 24 - difficulty
      const canSee = safe || recognitionScore > 30
      if (!canSee) {
        if (type === 'through' || (type === 'long' && forward > 6) || type === 'cross') missed++
        continue
      }
      recognized++
      const model = this.passModel(carrier, receiver, type, opp, carrier, intended, false)
      const successValue = this.passValue(carrier, receiver, type)
      const failureValue = -Math.max(0.02, 0.11 - progressOf(carrier.side, receiver.x) * 0.09)
      let tactical = 0
      const inst = team.instructions
      const oppInst = opp.instructions
      if (team.tactics.attack === 'wing' && (receiver.y < 17 || receiver.y > 47)) tactical += 0.018
      if (team.tactics.attack === 'middle' && receiver.y > 20 && receiver.y < 44) tactical += 0.014
      if (team.tactics.passing === 'short' && type === 'short' && forward >= -1) {
        tactical += 0.013 + (progressOf(carrier.side, carrier.x) > 0.62 && forward > 0 ? 0.007 : 0)
      }
      if (team.tactics.passing === 'direct' && (type === 'long' || type === 'through')) tactical += 0.015
      if (team.tactics.tempo === 'fast' && (type === 'through' || forward > 8)) tactical += 0.008
      // 完整战术指令（width / onGain / receiving / crossTiming）直接进入后台引擎行为模型
      if (inst) {
        if (inst.possession.width === 'wide' && (receiver.y < 16 || receiver.y > 48)) tactical += 0.010
        else if (inst.possession.width === 'narrow' && receiver.y > 20 && receiver.y < 44) tactical += 0.010
        if (inst.transition.onGain === 'counter' && (type === 'through' || forward > 6)) {
          tactical += counterBehind && (type === 'through' || (type === 'long' && forward > 8))
            ? (type === 'through' ? 0.020 : 0.015)
            : 0.012
        } else if (inst.transition.onGain === 'hold') {
          if (type === 'short' && forward >= -2 && lineRisk <= 1) tactical += 0.012
          else if (type === 'long' && forward > 10) tactical -= 0.010
        }
        const rec = inst.advanced?.possession?.receiving
        if (rec === 'space' && (type === 'through' || forward > 8)) tactical += type === 'through' ? 0.012 : 0.006
        else if (rec === 'feet' && type === 'short' && forward >= 0 && receiverDist <= 22) {
          tactical += 0.010 + (progressOf(carrier.side, carrier.x) > 0.62 ? 0.007 : 0)
        }
        const crossTiming = inst.advanced?.possession?.crossTiming
        if (type === 'cross' && wideZone(carrier)) {
          if (crossTiming === 'early' && carrierDepth >= 0.45 && carrierDepth < 0.78) tactical += 0.018
        }
      }
      if (oppInst?.defense.line === 'low' && oppInst.advanced?.defense?.width === 'narrow' && (receiver.y < 16 || receiver.y > 48)) {
        tactical += 0.006
      }
      if (carrier.role === 'cm_organizer' && type !== 'cross') tactical += 0.008
      if (carrier.role === 'st_target' && receiverInBox) tactical += 0.018
      if (carrier.role === 'st_target' && type === 'short' && forward > 0) tactical += 0.010
      if (carrier.role === 'ss_shadow' && (type === 'short' || type === 'through') && forward >= 0) tactical += 0.012
      if (carrier.role === 'st_pressing' && type === 'short') tactical += 0.012
      // 接球目标：支点回撤背身要球；影锋在空当接应并于进攻三区插上禁区；直塞优先找跑位前锋；禁区里找终结前锋。
      if (receiver.role === 'st_target' && receiverDist <= 28 && (type === 'short' || forward <= 4)) tactical += 0.024
      else if (receiver.role === 'st_target' && type === 'long' && receiverDist <= 45) tactical += 0.016
      if (receiver.role === 'ss_shadow' && receiverInBox && carrierDepth > 0.58) tactical += 0.022
      else if (receiver.role === 'ss_shadow' && type === 'short' && receiverDist <= 22) tactical += 0.008
      if (receiver.role === 'st_runner' && type === 'through') tactical += 0.030
      if (receiver.role === 'st_finisher' && (receiverInBox || forward > 5)) tactical += 0.012
      else if (receiver.role === 'st_finisher' && type === 'long' && forward > 10) tactical += 0.015
      if (type === 'through' || forward > 8) tactical += preferenceValue(prefs, 'passRisk') * 0.014
      if (type === 'cross') tactical += preferenceValue(prefs, 'cross') * 0.016
      if (carrier.position === 'GK') tactical += preferenceValue(prefs, 'gkDistribution') * (type === 'short' ? -0.012 : 0.012)
      // W/CM/CB/FB 的职责习惯：出球中卫/节拍器长传转移、组织中场致命直塞、
      // 边锋/翼卫下底传中、边路接应 45° 早传、肋部前腰半空间接应。
      if (prefLongSwitch > 0) {
        if (type === 'long') {
          const switchSide = receiver.y < 22 || receiver.y > 46
          tactical += prefLongSwitch * (switchSide ? 0.060 : 0.034)
        } else if (type !== 'cross' && (forward > 8 || receiverInBox)) {
          tactical += prefLongSwitch * 0.012
        }
      }
      if (type === 'long' && prefTempoSwitch > 0) tactical += prefTempoSwitch * 0.060
      if (type === 'through' && prefKillerPass > 0) tactical += prefKillerPass * 0.004
      if (prefHalfSpace > 0) {
        const destWidth = Math.abs(intended.y - GOAL_Y)
        if (destWidth >= 10 && destWidth < 20) tactical += prefHalfSpace * 0.026
        if (type === 'through' || (forward > 6 && carrierDepth > 0.4)) tactical += prefHalfSpace * 0.008
      }
      if (type === 'cross' && wideZone(carrier)) {
        if (prefByline > 0 && carrierDepth >= 0.62) tactical += prefByline * 0.004
        if (prefEarlyCross > 0 && carrierDepth >= 0.45 && carrierDepth < 0.8) tactical += prefEarlyCross * 0.026
        if (prefHighOverlap > 0 && carrierDepth >= 0.55) tactical += prefHighOverlap * 0.020
        if (prefOverlap > 0 && carrierDepth >= 0.55) tactical += prefOverlap * 0.010
      }
      if (prefTuckIn > 0 && (type === 'short' || forward <= 2)) tactical += prefTuckIn * 0.008
      // 接球目标：肋部前腰在肋部半空间接球；边锋/边后卫套边接应；
      // 边路接应内收到肋部接短传；出球中卫作为后场短传出口。
      if (receiver.role === 'cm_mezzala') {
        const destWidth = Math.abs(intended.y - GOAL_Y)
        if (destWidth >= 10 && destWidth < 20) tactical += 0.024
        else if (destWidth < 10) tactical += 0.006
      }
      if (receiver.role === 'w_support') {
        const destWidth = Math.abs(intended.y - GOAL_Y)
        if (destWidth >= 10 && destWidth < 20) tactical += 0.030
        else if (type === 'short' && receiverDist <= 24) tactical += 0.020
      }
      const receiverLateRun = preferenceValue(this.rolePreferences(receiver), 'lateRun')
      if (receiverLateRun > 0 && receiverInBox) tactical += receiverLateRun * 0.010
      const receiverHoldUp = preferenceValue(this.rolePreferences(receiver), 'holdUp')
      if (receiverHoldUp > 0 && type === 'short' && receiverDist <= 28 && Math.abs(intended.y - GOAL_Y) < 10) tactical += receiverHoldUp * 0.014
      const receiverAerial = preferenceValue(this.rolePreferences(receiver), 'aerialTarget')
      if (receiverAerial > 0 && (type === 'long' || type === 'cross') && forward > 4) tactical += receiverAerial * 0.014
      const receiverPocket = preferenceValue(this.rolePreferences(receiver), 'pocket')
      if (receiverPocket > 0) {
        // 游弋影锋偏好在线间/肋部空当接球，同时不把所有球权吸离禁区。
        const destWidth = Math.abs(intended.y - GOAL_Y)
        if (type === 'short' && receiverDist <= 26) tactical += receiverPocket * 0.010
        if (destWidth >= 10 && destWidth < 20) tactical += receiverPocket * 0.020
      }
      if (receiver.role === 'w_winger' && wideZone(receiver) && forward > 2) tactical += 0.014
      if (receiver.role === 'w_wingback' && wideZone(receiver) && forward > 2) tactical += 0.012
      if (receiver.role === 'w_cover_back' && type === 'short' && forward <= 4) tactical += 0.016
      if (receiver.role === 'w_inside' && receiverInBox) tactical += 0.012
      if (receiver.role === 'cb_ball' && type === 'short' && forward <= 4) tactical += 0.030
      const time = type === 'short' ? 4 : 6
      passChoices.push({
        kind: 'pass',
        type,
        targetId: receiver.id,
        point: intended,
        label: `${type === 'cross' ? '传中' : type === 'through' ? '直塞' : type === 'long' ? '长传' : '短传'} → ${receiver.name}`,
        estimatedP: model.p,
        successValue,
        failureValue,
        estimatedTime: time,
      })
      const q =
        model.p * successValue +
        (1 - model.p) * failureValue -
        time * 0.0012 -
        0.3 * 0.0005 +
        tactical
      ;(passChoices[passChoices.length - 1] as ActionChoice & { q?: number }).q = q
    }

    for (const choice of passChoices) candidates.push(choice)

    if (carrier.position !== 'GK') for (const [dx, dy, label] of [
      [1, 0, '向前突破'],
      [0.25, 1, '向右侧突破'],
      [0.25, -1, '向左侧突破'],
      [-0.6, 0, '回撤护球'],
    ] as [number, number, string][]) {
      const lateralStep = prefHalfSpace > 0 && Math.abs(dy) > 0.5 ? 11 : 8
      const point = {
        x: clamp(carrier.x + dir * dx * (7 + this.eff(carrier, 'dribbling') / 18), 2, PITCH_LENGTH - 2),
        y: clamp(carrier.y + dy * lateralStep, 2, PITCH_WIDTH - 2),
      }
      if (distance(point, carrier) < 2) continue
      const defender = this.nearestOpponent(opp, carrier)
      // 无人贴身时推进比回传更合理；接近防守者时仍按对抗模型评估。
      const p = !defender || distance(defender, carrier) > 12 ? 0.96 : this.dribbleModel(carrier, defender, false).p
      const progress = progressOf(carrier.side, point.x)
      const carrierProgress = progressOf(carrier.side, carrier.x)
      const successValue = 0.005 + Math.max(0, progress - carrierProgress) * 0.22 + (inBox(carrier.side, point) ? 0.07 : 0)
      const failureValue = -Math.max(0.03, 0.1 - progress * 0.08)
      let tactical = 0
      if (team.tactics.tempo === 'fast' && dx > 0.5) tactical += 0.01
      if (team.tactics.attack === 'wing' && wideZone(carrier)) tactical += 0.012
      if (team.instructions?.transition.onGain === 'counter' && dx > 0.5) tactical += 0.010
      else if (team.instructions?.transition.onGain === 'hold' && dx < 0) tactical += 0.005
      if (carrier.role === 'st_target' && dx < 0.5) tactical -= 0.010
      if (carrier.role === 'cm_organizer') tactical -= 0.020
      tactical += preferenceValue(prefs, 'dribble') * 0.012
      if (this.state.rebalanceV2 && dx > 0) tactical += 0.018
      // 职责专属持球方向：内切边锋斜向肋部/中路切入，突击边路贴边下底，
      // 翼卫/边后卫套边向前，肋部前腰向半空间带球，边路接应向肋部内收。
      const diagonal = Math.abs(dy) > 0.5
      const towardCenter = (GOAL_Y - carrier.y) * dy > 0
      const carrierWidth = Math.abs(carrier.y - GOAL_Y)
      const pointWidth = Math.abs(point.y - GOAL_Y)
      if (wideZone(carrier)) {
        if (prefCutInside > 0) {
          if (diagonal && towardCenter) tactical += prefCutInside * 0.026
          else if (dx > 0.5 && !diagonal) tactical -= prefCutInside * 0.008
        }
        if (prefHugLine > 0) {
          if (diagonal && towardCenter) tactical -= prefHugLine * 0.010
          else if (dx > 0.5) tactical += prefHugLine * 0.006
        }
        if (prefByline > 0 && dx > 0.5) tactical += prefByline * 0.006
        if (prefHighOverlap > 0 && dx > 0.5) tactical += prefHighOverlap * 0.012
        if (prefOverlap > 0 && dx > 0.5) tactical += prefOverlap * 0.008
      }
      if (prefHalfSpace > 0) {
        if (pointWidth > carrierWidth + 3 && pointWidth <= 22) tactical += prefHalfSpace * 0.028
        if (carrierWidth >= 10 && carrierWidth < 20 && dx > 0.5) tactical += prefHalfSpace * 0.016
      }
      const choice: ActionChoice = {
        kind: 'dribble',
        start: { x: carrier.x, y: carrier.y },
        point,
        label,
        estimatedP: p,
        successValue,
        failureValue,
        estimatedTime: 6,
      }
      choice.q = p * successValue + (1 - p) * failureValue - 6 * 0.0012 - 0.3 * 0.0005 + tactical
      candidates.push(choice)
    }

    const shootRange = carrier.skills.includes('lg_super_long_shot') ? (carrier.skillTiers?.lg_super_long_shot === 'rainbow' ? 70 : 66) : 56
    if (carrier.position !== 'GK' && carrierGoalDistance <= shootRange && Math.abs(carrier.y - GOAL_Y) < 36) {
      const goal = { x: goalXOf(carrier.side), y: GOAL_Y }
      const model = this.shotModel(carrier, team, opp, { point: carrier, header: false, penalty: false, freeKick: false })
      const p = model.pGoal
      const tactical = (carrier.role === 'st_finisher' ? (carrierGoalDistance <= 16 ? 0.055 : carrierGoalDistance <= 24 ? 0.050 : 0.015) : 0)
        + (carrier.role === 'ss_shadow' ? (carrierGoalDistance <= 14 ? -0.010 : carrierGoalDistance <= 24 ? -0.025 : -0.030) : 0)
        + (carrier.role === 'st_pressing' ? (carrierGoalDistance <= 16 ? -0.015 : carrierGoalDistance <= 24 ? -0.028 : -0.020) : 0)
        + (carrier.role === 'st_runner' && carrierGoalDistance > 16 && carrierGoalDistance <= 24 ? -0.025 : 0)
        + (carrier.role === 'st_target' && carrierGoalDistance > 22 ? -0.022 : 0)
        + preferenceValue(prefs, 'shoot') * (carrierGoalDistance > 20 ? 0.025 : 0.010)
        + (prefCurlShot > 0 && carrierGoalDistance >= 16 && carrierGoalDistance <= 30 && Math.abs(carrier.y - GOAL_Y) >= 8 && Math.abs(carrier.y - GOAL_Y) <= 26 ? prefCurlShot * 0.008 : 0)
        + (prefLongShot > 0 && carrierGoalDistance > 18 && carrierGoalDistance <= 32 ? prefLongShot * 0.008 : 0)
        + (prefHalfSpace > 0 && carrierGoalDistance <= 28 && Math.abs(carrier.y - GOAL_Y) >= 8 ? prefHalfSpace * 0.016 : 0)
        + (prefLateRun > 0 && inBox(carrier.side, carrier) ? prefLateRun * 0.004 : 0)
        + (prefByline > 0 && carrierGoalDistance <= 28 && Math.abs(carrier.y - GOAL_Y) <= 24 ? prefByline * 0.024 : 0)
        + (prefHugLine > 0 && carrierGoalDistance <= 28 && Math.abs(carrier.y - GOAL_Y) <= 24 ? prefHugLine * 0.012 : 0)
        - (carrier.role === 'w_support' && carrierGoalDistance > 14 ? 0.025 : 0)
      const opportunist = carrier.skills.includes('lg_opportunist') ? (carrier.skillTiers?.lg_opportunist === 'rainbow' ? 1.5 : 1.35) : 1
      const chanceValue = this.shotChanceValue(model.chance.type) * opportunist
      const choice: ActionChoice = {
        kind: 'shoot',
        point: goal,
        label: '射门',
        estimatedP: p,
        successValue: 1,
        failureValue: -0.03,
        estimatedTime: 3,
        chanceType: model.chance.type,
      }
      // 远距离的低质量起脚不再和禁区里的机会等价：距离越远，越倾向再传一脚。
      // Discount speculative decisions, not the conversion odds of an actual shot.
      const calibrated = this.usesCalibratedFlow
      const shotQualityWeight = calibrated ? 0.12 : 0.22
      const rangeRisk = clamp((carrierGoalDistance - 10) / 12, 0, 1)
      let setupRisk = 0
      if (calibrated) {
        const look = this.shotOpening(model.chance.type)
        setupRisk = 0.14 * model.chance.pressure * (1 - look) + 0.1 * rangeRisk * (1 - 0.5 * look)
      }
      let distancePenalty = Math.max(0, carrierGoalDistance - 20) * (calibrated ? 0.004 : 0.002)
      if (carrier.skills.includes('lg_super_long_shot')) distancePenalty *= carrier.skillTiers?.lg_super_long_shot === 'rainbow' ? 0.5 : 0.65
      choice.q = p - setupRisk + (1 - p) * -0.03 + chanceValue * shotQualityWeight - distancePenalty - 3 * 0.0012 - 0.2 * 0.0005 + tactical
      candidates.push(choice)
    }

    if (progressOf(carrier.side, carrier.x) < 0.35 && pressure > 0.3) {
      const point = {
        x: clamp(carrier.x + dir * 32, 3, PITCH_LENGTH - 3),
        y: clamp(carrier.y + (carrier.y < GOAL_Y ? 6 : -6), 4, PITCH_WIDTH - 4),
      }
      candidates.push({
        kind: 'clear',
        point,
        label: '大脚解围',
        estimatedP: 0.9,
        successValue: -0.015,
        failureValue: -0.08,
        estimatedTime: 6,
      })
      ;(candidates[candidates.length - 1] as ActionChoice & { q?: number }).q = 0.9 * -0.015 + 0.1 * -0.08 - 6 * 0.0012
    }

    if (candidates.length === 0) {
      candidates.push({
        kind: 'dribble',
        point: { x: clamp(carrier.x + dir * 4, 2, PITCH_LENGTH - 2), y: carrier.y },
        label: '护球',
        estimatedP: 0.8,
        successValue: 0,
        failureValue: -0.05,
        estimatedTime: 5,
      })
      ;(candidates[candidates.length - 1] as ActionChoice & { q?: number }).q = -0.01
    }

    const decisionQuality = this.eff(carrier, 'decisions', { pressured: pressure > 0.4 })
    let sigma = 0.012 + (100 - decisionQuality) * 0.0011
    if (carrier.skills.includes('lg_calm_mind')) sigma *= carrier.skillTiers?.lg_calm_mind === 'rainbow' ? 0.69 : 0.78
    const scored = candidates.map((candidate) => {
      const q = (candidate as ActionChoice & { q?: number }).q ?? 0
      const qHat = q + this.decisionRng.range(-sigma, sigma)
      return { choice: candidate, q, qHat }
    })
    scored.sort((a, b) => b.qHat - a.qHat)
    const best = scored[0]
    const margin = 0.075
    const kept = scored.filter((item) => item.qHat >= best.qHat - margin)
    const temperature = 0.026
    const weights = kept.map((item) => Math.exp((item.qHat - best.qHat) / temperature))
    const totalWeight = weights.reduce((sum, weight) => sum + weight, 0)
    const probabilities: Record<string, number> = {}
    kept.forEach((item, index) => {
      probabilities[item.choice.label] = Math.round((weights[index] / totalWeight) * 1000) / 1000
    })
    const picked = kept[this.decisionRng.weighted(kept.map((_, index) => index), weights)]
    const goodShot = scored.find((item) => item.choice.kind === 'shoot' && item.choice.chanceType && ['open_goal', 'clear_chance', 'box_open'].includes(item.choice.chanceType))
    if (goodShot && picked.choice.kind !== 'shoot') {
      const stats = this.state.decisionStats
      stats.missedChances = (stats.missedChances ?? 0) + 1
      stats.missedChanceExamples ??= []
      if (stats.missedChanceExamples.length < 5) stats.missedChanceExamples.push(`${carrier.name} 在${goodShot.choice.chanceType === 'open_goal' ? '近距空门' : goodShot.choice.chanceType === 'clear_chance' ? '干净单刀' : '禁区空位'}选择${picked.choice.label}`)
    }
    this.state.decisionStats.recognized += recognized
    this.state.decisionStats.missed += missed
    this.state.decisionStats.choices[picked.choice.kind] = (this.state.decisionStats.choices[picked.choice.kind] ?? 0) + 1
    return { choice: picked.choice, probabilities, recognized, missed, chosenQ: picked.q, bestQ: best.q }
  }

  private estimatedReceptionPoint(carrier: MatchPlayerState, receiver: MatchPlayerState, type: ActionChoice['type']): { x: number; y: number } {
    const dir = dirOf(carrier.side)
    if (type === 'through') {
      const opp = this.getOpponent(carrier.side)
      const oppHighLine = opp.instructions ? opp.instructions.defense.line === 'high' : opp.tactics.line === 'high'
      const lineDepth = this.attackingLineDepth(carrier.side, opp)
      const receiverDepth = this.depthFromOwnGoal(carrier.side, receiver.x)
      // 直塞落点在接球人身前、防线身后；面对高位防线时利用更深的身后草皮纵深。
      const behindMargin = oppHighLine ? 4.5 : 2.5
      const maxLead = (receiver.role === 'st_runner' ? 14 : 12) + (oppHighLine ? 2 : 0)
      const desired = Math.max(receiverDepth + (receiver.role === 'st_runner' ? 8 : 6), lineDepth + behindMargin)
      const depth = clamp(
        Math.min(desired, receiver.role === 'st_runner' ? 91 : 90, receiverDepth + maxLead),
        receiverDepth + 4,
        92,
      )
      return { x: this.xFromDepth(carrier.side, depth), y: clamp(receiver.y + (receiver.y - GOAL_Y) * 0.05, 5, PITCH_WIDTH - 5) }
    }
    if (type === 'cross') {
      return { x: goalXOf(carrier.side) - dir * 9, y: clamp(GOAL_Y + (receiver.y - GOAL_Y) * 0.35, 20, 44) }
    }
    return { x: receiver.x, y: receiver.y }
  }

  private countLineRisk(opp: MatchTeamState, from: { x: number; y: number }, to: { x: number; y: number }): number {
    let risk = 0
    for (const defender of opp.players) {
      if (!defender.onPitch) continue
      if (distanceToSegment(defender, from, to) < 3.6) risk++
    }
    return risk
  }

  /** 快算引擎 v2 + rebalanceV2 统一采用 R5 校准节奏、回追与单刀出脚窗口。 */
  private get usesCalibratedFlow(): boolean {
    return this.rules === 'v2' && !!this.state.rebalanceV2
  }

  private shotOpening(type: ActionChoice['chanceType']): number {
    if (type === 'clear_chance' || type === 'open_goal') return 1
    return type === 'box_open' ? 0.7 : 0
  }

  // A difficult reception needs time to line up. A skilled receiver can
  // instead strike first when an outfield marker is about to close the gap.
  private firstTimeAdjustment(carrier: MatchPlayerState, opp: MatchTeamState, firstTouch: number, tempo: number): number {
    const control = (firstTouch + this.eff(carrier, 'composure')) / 2
    const technique = clamp((control - 34) / 20, -1, 1)
    if (technique < 0) {
      const depth = Math.max(1, Math.abs(goalXOf(carrier.side) - carrier.x))
      const angle = clamp(Math.abs(carrier.y - GOAL_Y) / depth, 0, 1)
      // A rushed pass or a slower extra touch disrupts the natural release.
      return -technique * (0.35 * angle + 2 * Math.abs(tempo - 1))
    }
    const marker = this.kernel.nearestOpponent(opp, carrier, true)
    if (!marker || distance(marker, carrier) > 14) return 0
    const closing = clamp((this.eff(marker, 'anticipation') - 40) / 20, 0, 1)
    return -0.32 * technique * closing
  }

  private computeTiming(team: MatchTeamState, opp: MatchTeamState, carrier: MatchPlayerState, choice: ActionChoice): { prep: number; execution: number; total: number } {
    const basePrep = choice.kind === 'pass' ? (choice.type === 'short' ? 2 : 2) : choice.kind === 'dribble' ? 1 : choice.kind === 'shoot' ? 1 : 2
    const execution = choice.kind === 'pass' ? (choice.type === 'short' ? 2 : 4) : choice.kind === 'dribble' ? 5 : choice.kind === 'shoot' ? 2 : 4
    const justReceived = this.state.ball.justReceived
    const firstTouch = this.eff(carrier, 'firstTouch')
    const receiveAdjust = justReceived ? 0.5 * (1 - firstTouch / 100) : 0
    const tempo = TEMPO_MULT[team.tactics.tempo]
    let reduction = 0
    if (justReceived && choice.kind === 'pass' && carrier.skills.includes('one_touch')) {
      const pressure = this.nearestOpponent(opp, carrier)
      const lowPressure = !pressure || distance(pressure, carrier) > 8
      if (lowPressure) {
        reduction = skillTierMultiplier(carrier, 'one_touch')
        this.markSkill(carrier, 'one_touch', true, true)
      } else {
        this.markSkill(carrier, 'one_touch', false, false)
      }
    }
    // 增加完整比赛中的触球回合，保持一脚出球技能原有的时间收益。
    const pace = this.legacyRules ? 1 : 0.74
    let setup = 0
    let scale = 1
    if (this.usesCalibratedFlow) {
      // Compress both pass preparation and ball flight. Preserve the relative
      // benefit of one-touch play and the extra time for a longer delivery.
      if (choice.kind === 'pass') {
        scale = choice.type === 'short' ? 0.42 : 0.6
      } else if (choice.kind === 'shoot') {
        // Pressure costs an extra touch, but a clear opening allows early release.
        const near = this.nearestOpponent(opp, carrier)
        const gap = near ? distance(near, carrier) : Infinity
        const pressure = clamp(1 - gap / 9, 0, 1)
        const opening = this.shotOpening(choice.chanceType)
        setup = 1.15 + 0.4 * pressure - 0.5 * opening
        if (near) {
          // A clean first touch can beat the closing defender. Only shorten the
          // wind-up; the actual shot still uses the same settlement model.
          const advantage = clamp((firstTouch - this.eff(near, 'anticipation')) / 18, 0, 1)
          const earlyRelease = (1 - pressure * 0.5) * (0.5 * opening + 0.9 * advantage)
          setup = Math.max(-0.3, setup - earlyRelease)
          if (opening === 1) {
            // An existing one-on-one or open goal allows an early strike even
            // without a skill mismatch. Use the quicker route, not both bonuses.
            const space = clamp((gap - 3) / 4, 0, 1)
            setup = Math.min(setup, -0.02 - 0.3 * space)
          }
        }
      }
    }
    let prep = setup + Math.max(0.1, ((basePrep + receiveAdjust) * tempo * pace - reduction) * scale)
    if (this.usesCalibratedFlow && justReceived && choice.kind === 'shoot' && choice.chanceType === 'clear_chance') {
      prep = Math.max(0.2, prep + this.firstTimeAdjustment(carrier, opp, firstTouch, tempo))
    }
    const flight = execution * pace * scale
    return { prep, execution: flight, total: prep + flight }
  }

  private moveAll(team: MatchTeamState, opp: MatchTeamState, carrier: MatchPlayerState, choice: ActionChoice, requestedTime: number, live=false): void {
    // 终场前最后一步时钟会被截断：跑动时间跟着截断，别让人一步滑出十几米。
    const time = Math.max(0, Math.min(requestedTime, this.atomicPlayEnd() - this.state.clock))
    // Keep the old three-second idle cost without taxing every extra short touch.
    const idleCost = this.usesCalibratedFlow ? 0.006 * time : 0.018
    const attacking = carrier.side
    const touch = this.usesCalibratedFlow && choice.kind === 'pass' ? this.eff(carrier, 'firstTouch') : undefined
    const presser = this.pickPresser(opp, carrier)
    const marking = this.buildMarking(opp, team)
    const targets = new Map<string, { x: number; y: number }>()
    for (const player of [...team.players, ...opp.players]) {
      if (!player.onPitch) continue
      const ownTeam = player.side === team.side ? team : opp
      const otherTeam = player.side === team.side ? opp : team
      const target = this.desiredTarget(player, attacking === player.side, ownTeam, otherTeam, carrier, choice, presser, marking)
      // Before a goal kick the press must aim outside the kicking team's box.
      if (this.usesCalibratedFlow && choice.goalKick && player.side !== attacking && inBox(player.side, target)) {
        target.x = this.xFromDepth(attacking, 17)
      }
      targets.set(player.id, target)
    }
    for (const player of [...team.players, ...opp.players]) {
      if (!player.onPitch) continue
      const target = targets.get(player.id)
      if (!target) continue
      const ratio = player.stamina / Math.max(1, player.maxStamina)
      const speed = this.eff(player, 'speed')
      const id = player.styleImprint?.id
      const bonus =
        id && live
          ? play.movement(
              player,
              player,
              target,
              carrier,
              this.imprintTime(),
              choice.kind === 'dribble',
              true,
              id === 'drop-and-release' ? this.imprintLine(team, opp) : 0,
              choice.imprintChaser === player.id ? String(this.state.step) : undefined,
              id==='blindside-arrival' ? team.players.some(q=>q.onPitch && (q.x-player.x)*dirOf(team.side)>0):undefined,
            )
          : 0
      const accel = this.eff(player, 'acceleration', { wide: wideZone(player) })+((id==='overlap-outside' || id==='chase-behind')?bonus:0)
      // 和展示层的物理上限对齐（5.4–8.6 m/s）：高评分（>75）软收敛到物理极速上限，
      // 防止 S4–S6 高养成球员（speed/accel 110–130）在快算里以 10+ m/s 拉穿整条防线。
      const capSpeed = speed <= 75 ? speed : 75 + 25 * (1 - Math.exp(-(speed - 75) / 25))
      const capAccel = accel <= 75 ? accel : 75 + 25 * (1 - Math.exp(-(accel - 75) / 25))
      let maxSpeed = 5.4 + 3.2 * (capSpeed / 100) + 0.3 * (capAccel / 100)
      if (player.role === 'st_runner' || player.role === 'w_winger') maxSpeed += 0.25
      // 场地（泥/沙/雪）让起步更吃力，场地适应技能按档位减免。
      maxSpeed *= this.environmentStartScale(player)
      // A well-controlled release can catch a slow reader of play a step late.
      let lag = 0
      if (touch !== undefined && player.side !== attacking && player.position !== 'GK') {
        lag = 1.1 * clamp((touch - this.eff(player, 'anticipation')) / 25, 0, 1)
        if (this.usesCalibratedFlow && lag > 0) {
          // A deceptive release affects the press and nearby markers, not the entire line.
          const exposure = player.id === presser ? 1 : 1 - smoothstep((distance(player, choice.point) - 14) / 16)
          const retreat = clamp((player.x - target.x) * dirOf(player.side) / 8, 0, 1)
          lag *= exposure * (1 - 0.65 * retreat)
        }
      }
      const moveCap = maxSpeed * (lag > 0 ? Math.max(time * 0.55, time - lag) : time) * (0.75 + 0.25 * ratio)
      const dx = target.x - player.x
      const dy = target.y - player.y
      const dist = Math.hypot(dx, dy)
      const move = Math.min(dist, Math.max(0, moveCap))
      if (move > 0.05) {
        if (
          player.styleImprint ||
          team.players.some((q) => q.styleImprint?.id === 'final-through' || q.styleImprint?.id === 'drop-and-release')
        )
          player.motion = { vx: ((dx / dist) * move) / time, vy: ((dy / dist) * move) / time, heading: Math.atan2(dy, dx) }
        player.x = clamp(player.x + (dx / dist) * move, 2, PITCH_LENGTH - 2)
        player.y = clamp(player.y + (dy / dist) * move, 2, PITCH_WIDTH - 2)
        player.stats.distance += move
        this.state.stats[player.side].distance += move
      }
      const endurance = this.eff(player, 'endurance')
      const enduranceFactor = 0.7 + endurance / 180
      const pTeam = player.side === team.side ? team : opp
      const pInst = pTeam.instructions
      const instStam = pInst
        ? (pInst.transition.onLoss === 'counterpress' ? 0.06 : pInst.transition.onLoss === 'regroup' ? -0.04 : 0)
          + (pInst.defense.line === 'high' ? 0.05 : pInst.defense.line === 'low' ? -0.04 : 0)
          + (pInst.possession.tempo === 'fast' ? 0.04 : pInst.possession.tempo === 'slow' ? -0.02 : 0)
        : 0
      const pressIntensity = 1 + (player.side === opp.side ? PRESS_LEVEL[opp.tactics.press] * 0.08 : 0) + (player.role === 'cm_destroyer' ? 0.06 : 0) + instStam
      const condPressRelief = !this.legacyRules ? conditioningHighPressRelief(pTeam.positionComplex?.conditioning ?? 0) : 0
      const effPressIntensity = condPressRelief > 0 && pressIntensity > 1
        ? 1 + (pressIntensity - 1) * (1 - condPressRelief)
        : pressIntensity
      let drain = (move * 0.028 + idleCost) * effPressIntensity * this.staminaFactor(player) * this.temperatureStaminaScale(player) / enduranceFactor
      if (!this.legacyRules) drain *= 0.77 // 更密集的动作不应使终场体力按步数额外翻倍。
      if (player.skills.includes('iron_lung')) drain *= 1 - (0.05 + (skillTierMultiplier(player, 'iron_lung') - 1) * 0.25)
      if (this.state.rebalanceV2 && player.skills.includes('injury_prevention')) drain *= Math.max(0.85, 1 - 0.04 * skillTierMultiplier(player, 'injury_prevention'))
      if (!this.legacyRules) drain *= reserveStaminaDrainScale(player, this.state.teams[player.side === 'home' ? 1 : 0])
      if (player.position === 'GK') drain *= 0.5
      if (player.side === opp.side && presser === player.id) drain *= 1.12
      const staminaTrait = starTraitOf(player.traitId)
      if (staminaTrait?.kind === 'stamina' && this.traitConditionMet(player, staminaTrait.when)) drain *= 1 - staminaTrait.drain / 100
      player.stamina = Math.max(0, player.stamina - drain)
      if (staminaTrait?.kind === 'secondWind' && !player.traitUsed && player.stamina / Math.max(1, player.maxStamina) < 0.6) {
        player.traitUsed = true
        player.stamina = Math.min(player.maxStamina, player.stamina + player.maxStamina * staminaTrait.stamina / 100)
      }
      if (move < 0.8 && player.stamina < player.maxStamina) player.stamina = Math.min(player.maxStamina, player.stamina + 0.02)
      player.stats.staminaLeft = Math.round((player.stamina / player.maxStamina) * 100)
      if (player.skills.includes('iron_lung')) {
        const stat = this.state.skillStats.find((entry) => entry.playerId === player.id && entry.skillId === 'iron_lung' && entry.side === player.side)
        if (stat && stat.conditions === 0) this.markSkill(player, 'iron_lung', true, true)
      }
    }
  }

  /**
   * 反引力式站位修正：两名最近的队友离目标点太近时把人推开，
   * 避免整条线挤成一团。对应 GFootball 的“队友排斥 0.4”。
   */
  private spacingAdjust(player: MatchPlayerState, target: { x: number; y: number }, team: MatchTeamState): { x: number; y: number } {
    let x = target.x
    let y = target.y
    const mates = team.players
      .filter((mate) => mate.id !== player.id && mate.onPitch)
      .map((mate) => ({ mate, distance: Math.hypot(mate.x - x, mate.y - y) }))
      .filter((item) => item.distance < 8)
      .sort((a, b) => a.distance - b.distance)
      .slice(0, 2)
    for (const { mate, distance } of mates) {
      const push = (8 - distance) * 0.45
      const dx = x - mate.x
      const dy = y - mate.y
      const length = Math.hypot(dx, dy) || 1
      x += (dx / length) * push
      y += (dy / length) * push
    }
    return { x, y }
  }

  /** 从本方球门线算起的推进深度：0 = 本方门线，100 = 对方门线。 */
  private depthFromOwnGoal(side: MatchSide, x: number): number {
    return (x - ownGoalXOf(side)) * dirOf(side)
  }

  private xFromDepth(side: MatchSide, depth: number): number {
    return ownGoalXOf(side) + dirOf(side) * depth
  }

  /** 对方最后一道防线（不含门将）在本方进攻方向上的深度：越大越靠近对方球门。 */
  private attackingLineDepth(side: MatchSide, defenders: MatchTeamState): number {
    const depths = defenders.players
      .filter((player) => player.onPitch && player.position !== 'GK')
      .map((player) => this.depthFromOwnGoal(side, player.x))
    if (!depths.length) return 55
    return Math.max(...depths)
  }

  private isFullback(player: MatchPlayerState): boolean {
    if (player.position !== 'W') return false
    if (player.slotId === 'lb' || player.slotId === 'rb' || player.slotId === 'lwb' || player.slotId === 'rwb') return true
    return player.role === 'w_back' || player.role === 'w_cover_back' || player.role === 'w_wingback'
  }

  /**
   * 防守方视角下的中路渗透威胁：对方最靠近本方球门、且位于中路危险区域的前插者。
   * inBehind 表示他已经越过了本方最后一道外场防线；danger 用来决定追/补选择。
   */
  private centralThreat(team: MatchTeamState, opp: MatchTeamState): {
    runner: MatchPlayerState
    centrality: number
    goalDist: number
    lineDepth: number
    inBehind: boolean
    danger: number
  } | null {
    const defenders = team.players.filter((player) => player.onPitch && player.position !== 'GK')
    const lineDepth = defenders.length
      ? Math.min(...defenders.map((player) => this.depthFromOwnGoal(team.side, player.x)))
      : 35
    const ballDepth = this.depthFromOwnGoal(team.side, this.state.ball.x)
    const ballAdvanced = clamp((46 - ballDepth) / 24, 0, 1)
    let best: { runner: MatchPlayerState; centrality: number; goalDist: number; lineDepth: number; inBehind: boolean; danger: number } | null = null
    for (const attacker of opp.players) {
      if (!attacker.onPitch || attacker.position === 'GK') continue
      const goalDist = this.depthFromOwnGoal(team.side, attacker.x)
      const centrality = clamp(1 - Math.abs(attacker.y - GOAL_Y) / 16, 0, 1)
      if (centrality <= 0.3 || goalDist > 52) continue
      const inBehind = goalDist < lineDepth - 1.5
      const advancement = clamp((48 - goalDist) / 28, 0, 1)
      const base = (0.5 + 0.5 * centrality) * advancement
      const danger = clamp(base * (inBehind ? 1 : 0.35 + 0.65 * ballAdvanced) + (inBehind ? 0.15 : 0), 0, 1)
      if (danger <= 0.15) continue
      if (!best || danger > best.danger || (danger === best.danger && goalDist < best.goalDist)) {
        best = { runner: attacker, centrality, goalDist, lineDepth, inBehind, danger }
      }
    }
    return best
  }

  /**
   * 判定一次传球类型。只有真正打到防线身后、给前插者追的球才算直塞；
   * 普通的向前短传（例如回撤接应的支点前锋）不再一律被当成直塞。
   */
  private passTypeFor(carrier: MatchPlayerState, receiver: MatchPlayerState, opp: MatchTeamState): 'short' | 'long' | 'through' | 'cross' {
    const dist = distance(carrier, receiver)
    const forward = (receiver.x - carrier.x) * dirOf(carrier.side)
    if (wideZone(carrier) && inBox(carrier.side, receiver) && dist > 17) return 'cross'
    const oppLineDepth = this.attackingLineDepth(carrier.side, opp)
    const receiverDepth = this.depthFromOwnGoal(carrier.side, receiver.x)
    const carrierDepth = this.depthFromOwnGoal(carrier.side, carrier.x)
    const ballProgress = progressOf(carrier.side, carrier.x)
    const receiverProgress = progressOf(carrier.side, receiver.x)
    const runner = receiver.position === 'ST' || receiver.position === 'W' || receiver.role === 'cm_box2box' || receiver.role === 'cm_mezzala' || receiver.role === 'ss_shadow'
    const runningForward = (receiver.motion?.vx ?? 0) * dirOf(receiver.side) > 0.6
    const oppHighLine = opp.instructions ? opp.instructions.defense.line === 'high' : opp.tactics.line === 'high'
    const oppFastTempo = opp.instructions ? opp.instructions.possession.tempo === 'fast' : opp.tactics.tempo === 'fast'
    const attTeam = this.getTeam(carrier.side)
    const counterVsStretchedHigh = oppHighLine && oppFastTempo && (attTeam.instructions?.transition.onGain === 'counter' || attTeam.tactics.passing === 'direct')
    // 紧贴防线肩线前插时允许轻微超线尝试（<=1.0m），让反越位既有真实越位风险（约 2~4 次/场），又不把合法直塞误吹。
    const onsideAtPass = receiverDepth <= oppLineDepth + (counterVsStretchedHigh ? 0.9 : 1.0)
    const throughTarget = Math.min(oppLineDepth + (counterVsStretchedHigh ? 8 : 6), 92) > receiverDepth + 4
    const spaceBehindLine = oppLineDepth - receiverDepth
    if (
      forward > 6 &&
      dist > 11 &&
      dist <= (counterVsStretchedHigh ? 46 : 38) &&
      receiverDepth > carrierDepth + 4 &&
      ballProgress > (counterVsStretchedHigh ? 0.14 : 0.22) &&
      receiverProgress > (counterVsStretchedHigh ? 0.30 : 0.36) &&
      onsideAtPass &&
      throughTarget &&
      spaceBehindLine < (counterVsStretchedHigh ? 24 : 18) &&
      (runner || runningForward) &&
      (runningForward || spaceBehindLine < (counterVsStretchedHigh ? 18 : 12))
    )
      return 'through'
    if (dist > 30 || (dist > 26 && preferenceValue(this.rolePreferences(carrier), 'tempoSwitch') > 0)) return 'long'
    return 'short'
  }

  private rolePreferences(player: MatchPlayerState) {
    return effectiveSlotPreferences(player.role, player.actionPreferences, player.position === 'GK')
  }

  /**
   * 引擎层的职责无球修正：pitch.ts 负责阵型/球位基础形状，这里把 W/CM/CB/FB
   * 的职责专属偏好（套边、内切、肋部穿插、后插上、出球前提、上抢/拖后等）叠加到目标点上。
   * ST/SS 的偏好键不在这里处理，保持现有前锋行为不变。
   */
  private roleOffBallAdjustment(
    player: MatchPlayerState,
    target: { x: number; y: number },
    attacking: boolean,
    ball: { x: number; y: number },
    progress: number,
    anchorY: number,
  ): { x: number; y: number } {
    const prefs = this.rolePreferences(player)
    const dir = dirOf(player.side)
    const sideSign = anchorY >= GOAL_Y ? 1 : -1
    let x = target.x
    let y = target.y
    if (attacking) {
      // 基础站位/套边/内切/肋部/后插形状由 pitch.ts 按 roleId 统一负责。
      // 引擎只叠加与决策偏好直接相关的小幅目标修正，避免与阵型形状双重放大。
      const longSwitch = preferenceValue(prefs, 'longSwitch')
      const tempoSwitch = preferenceValue(prefs, 'tempoSwitch')
      const backlineCover = preferenceValue(prefs, 'backlineCover')
      const invert = preferenceValue(prefs, 'invert')
      const tuckIn = preferenceValue(prefs, 'tuckIn')
      const highOverlap = preferenceValue(prefs, 'highOverlap')
      const halfSpace = preferenceValue(prefs, 'halfSpace')
      const lateRun = preferenceValue(prefs, 'lateRun')
      if (longSwitch > 0) x += dir * (1.5 + 2.5 * progress)
      if (tempoSwitch > 0 && progress < 0.45) x -= dir * 3.2
      if (tuckIn > 0) {
        const tuckY = GOAL_Y + sideSign * (13 + 2 * progress)
        y += (tuckY - y) * 0.18
      }
      if (highOverlap > 0 && progress > 0.25) {
        const overlapX = ball.x + dir * (10 + 12 * progress)
        if ((overlapX - x) * dir > 0) x = overlapX
      }
      if (halfSpace > 0) {
        const ballSide = Math.abs(ball.y - GOAL_Y) >= 6 ? (ball.y >= GOAL_Y ? 1 : -1) : sideSign
        const hsY = GOAL_Y + ballSide * (15 + 2 * progress)
        y += (hsY - y) * 0.65
      }
      if (lateRun > 0 && progress > 0.6) {
        const boxX = this.xFromDepth(player.side, 84)
        x += (boxX - x) * 0.35
      }
      if (backlineCover > 0) {
        const cap = player.side === 'home' ? 46 : 54
        x = player.side === 'home' ? Math.min(x, cap) : Math.max(x, cap)
        y += (GOAL_Y + sideSign * 11 - y) * 0.25
      }
      if (invert > 0) {
        const invertY = GOAL_Y + sideSign * 9
        y += (invertY - y) * 0.45
      }
    } else {
      const screen = preferenceValue(prefs, 'screen')
      const trackBack = preferenceValue(prefs, 'trackBack')
      const backlineCover = preferenceValue(prefs, 'backlineCover')
      // 防守中场屏障中路并在防线身前主动顶出去靠近球侧；内收边卫回收更深；边锋/边前卫按 trackBack 意愿回收到更深/更前的第二道线。
      if (screen > 0) {
        y += (GOAL_Y - y) * 0.35
        const aheadToBall = (ball.x - x) * dir
        if (aheadToBall > 0) x += dir * Math.min(4, aheadToBall * 0.5)
      }
      if (backlineCover > 0) x -= dir * 1.5
      if (player.position === 'W' && !this.isFullback(player)) {
        if (trackBack > 0) x -= dir * Math.min(2.5, trackBack * 1.1)
        else if (trackBack < 0) x += dir * Math.min(2, -trackBack * 1.1)
      }
    }
    return { x: clamp(x, 4, PITCH_LENGTH - 4), y: clamp(y, 3, PITCH_WIDTH - 3) }
  }

  private desiredTarget(
    player: MatchPlayerState,
    attacking: boolean,
    team: MatchTeamState,
    opp: MatchTeamState,
    carrier: MatchPlayerState,
    choice: ActionChoice,
    presser: string | null,
    marking: Map<string, string>,
  ): { x: number; y: number } {
    const dir = dirOf(player.side)
    const formation = FORMATIONS[team.formationId]
    const slot = formation.slots.find((item) => item.id === player.slotId)
    const baseX = slot ? slot.x * PITCH_LENGTH : 35
    const baseY = slot ? slot.y * PITCH_WIDTH : GOAL_Y
    const anchorX = player.side === 'home' ? baseX : PITCH_LENGTH - baseX
    const anchorY = player.side === 'home' ? baseY : PITCH_WIDTH - baseY
    const ball = this.state.ball
    const progress = progressOf(player.side, ball.x)
    const role = ROLES[player.role]
    const mentalityShift = team.mentality === 'attack' ? 5 : team.mentality === 'defend' ? -5 : 0

    if (player.position === 'GK') {
      const gx = ownGoalXOf(player.side)
      const goal = { x: goalXOf(player.side), y: GOAL_Y }
      const distToOwnGoal = distance(player, { x: gx, y: GOAL_Y })
      if (!attacking && (player.role === 'gk_sweeper' || player.skills.includes('gk_sweeper')) && progressOf(player.side, ball.x) < 0.42 && distToOwnGoal < 20) {
        const gx = ownGoalXOf(player.side)
        const low = gx + dir * 2.5
        const high = gx + dir * (8.5 + (player.skills.includes('gk_sweeper') ? 1.2 * (skillTierMultiplier(player, 'gk_sweeper') - 1) : 0))
        const targetX = clamp(ball.x - dir * 5, Math.min(low, high), Math.max(low, high))
        return { x: targetX, y: clamp(ball.y, 28, 36) }
      }
      return { x: clamp(gx + dir * (1.5 + progress * 2), 1.5, PITCH_LENGTH - 1.5), y: clamp(GOAL_Y + (ball.y - GOAL_Y) * 0.3, 25, 39) }
    }

    if (!this.legacyRules && player.id === carrier.id) {
      if (choice.kind === 'dribble') return { x: choice.point.x, y: choice.point.y }
      return { x: player.x, y: player.y }
    }
    if (this.legacyRules && player.id === carrier.id && choice.kind === 'dribble') {
      return { x: player.x, y: player.y }
    }

    if (!this.legacyRules && attacking && choice.kind === 'pass' && (choice.type === 'through' || choice.type === 'cross') && choice.targetId === player.id) {
      return { x: choice.point.x, y: choice.point.y }
    }

    const markedId = marking.get(player.id)
    const markedPlayer = markedId ? this.playerById(markedId) : undefined
    const shape = {
      side: player.side,
      position: player.position,
      roleId: player.role,
      role,
      anchor: { x: anchorX, y: anchorY },
      ball: { x: ball.x, y: ball.y },
      carrier: { id: carrier.id, x: carrier.x, y: carrier.y, side: carrier.side },
      line: team.tactics.line,
      mentalityShift,
      offBall: this.eff(player, 'offBall'),
      defPos: this.eff(player, 'defPos'),
      runPreference: preferenceValue(this.rolePreferences(player), 'forwardRun'),
      opponents: opp.players.filter((p) => p.onPitch).map((p) => ({ id: p.id, x: p.x, y: p.y, position: p.position })),
      marked: markedPlayer ? { x: markedPlayer.x, y: markedPlayer.y } : null,
    }

    if (attacking) {
      // ST 职责站位形状由 pitch.ts 的 attackingOffBallTarget 统一负责，引擎负责间距修正与 W/CM/CB/FB 职责修正。
      let target = this.roleOffBallAdjustment(player, attackingOffBallTarget(shape), true, ball, progress, anchorY)
      const possWidth = team.instructions?.possession.width
      if (possWidth === 'wide') target = { x: target.x, y: GOAL_Y + (target.y - GOAL_Y) * 1.10 }
      else if (possWidth === 'narrow') target = { x: target.x, y: GOAL_Y + (target.y - GOAL_Y) * 0.88 }
      const spaced = this.spacingAdjust(player, target, team)
      let outX = clamp(spaced.x, 4, PITCH_LENGTH - 4)
      // 开启越位规则时，无球中锋贴防线肩线伺机前插，避免在高位防线身后 10+ 米处越位站桩白嫖单刀，
      // 同时保留边锋下底与禁区内正常抢点纵深。
      if (this.offside && this.usesCalibratedFlow && player.position === 'ST') {
        const oppLineDepth = this.attackingLineDepth(player.side, opp)
        const ballDepth = this.depthFromOwnGoal(player.side, ball.x)
        const onsideCap = Math.max(50, oppLineDepth + 2.8, ballDepth + 1.5)
        const targetDepth = this.depthFromOwnGoal(player.side, outX)
        if (targetDepth > onsideCap) outX = clamp(this.xFromDepth(player.side, onsideCap), 4, PITCH_LENGTH - 4)
      }
      return { x: outX, y: clamp(spaced.y, 3, PITCH_WIDTH - 3) }
    }

    if (player.id === presser) {
      const pressDepth = player.role === 'st_pressing' ? 2.2 : 1.4
      // Follow part of the run instead of closing down the dribbler's old position.
      const track = this.usesCalibratedFlow && choice.kind === 'dribble'
        ? this.readRun(player, carrier) : 0
      const targetX = carrier.x - dir * pressDepth + (track ? track * (choice.point.x - carrier.x) : 0)
      const targetY = track ? carrier.y + track * (choice.point.y - carrier.y) : carrier.y
      return { x: clamp(targetX, 3, PITCH_LENGTH - 3), y: clamp(targetY, 3, PITCH_WIDTH - 3) }
    }
    // ST 防守站位形状由 pitch.ts 的 defendingOffBallTarget 按 roleId 区分，引擎负责压迫者选择与少量偏好修正。
    let defendingTarget = defendingOffBallTarget(shape)
    if (preferenceValue(this.rolePreferences(player), 'sweepCover') > 0) {
      // 拖后中卫职责：盯防/补位时向最近的对手再压近半步，保持贴身。
      const nearest = this.nearestOpponent(opp, defendingTarget)
      if (nearest) {
        defendingTarget = {
          x: defendingTarget.x + (nearest.x - defendingTarget.x) * 0.08,
          y: defendingTarget.y + (nearest.y - defendingTarget.y) * 0.08,
        }
      }
    }
    const defWidth = team.instructions?.advanced?.defense?.width
    if (defWidth === 'narrow') defendingTarget = { x: defendingTarget.x, y: GOAL_Y + (defendingTarget.y - GOAL_Y) * 0.88 }
    else if (defWidth === 'wide') defendingTarget = { x: defendingTarget.x, y: GOAL_Y + (defendingTarget.y - GOAL_Y) * 1.08 }
    // 高位反抢面对对手后场慢节奏短传组织时，前场/中场紧逼压迫传球路线，体现高压克制慢速控球。
    if (
      player.position !== 'CB'
      && team.instructions?.transition.onLoss === 'counterpress'
      && team.instructions.defense.intensity === 'high'
      && team.instructions.possession.tempo === 'fast'
      && opp.instructions?.possession.passing === 'short'
      && opp.instructions.possession.tempo === 'slow'
      && progress > 0.42
    ) {
      defendingTarget = {
        x: clamp(defendingTarget.x + (carrier.x - defendingTarget.x) * 0.28, 4, PITCH_LENGTH - 4),
        y: clamp(defendingTarget.y + (carrier.y - defendingTarget.y) * 0.24, 3, PITCH_WIDTH - 3),
      }
    }
    const target = this.roleOffBallAdjustment(player, defendingTarget, false, ball, progress, anchorY)
    if (this.usesCalibratedFlow && player.position === 'CB') {
      // Keep the free centre-backs goal-side without discarding their marking width.
      // 高位快节奏压迫（阵型拉长）被对手反击直塞/长传打身后时无法瞬间回追到位；慢速控球保持紧凑 rest-defense，保留相对更稳的回防速度。
      const passIntoHalf = choice.kind === 'pass'
        && (choice.type === 'through' || choice.type === 'long' || progressOf(player.side, choice.point.x) < 0.42)
      const effectiveProgress = passIntoHalf ? Math.min(progress, progressOf(player.side, choice.point.x)) : progress
      if (effectiveProgress < 0.58) {
        const danger = clamp((0.58 - effectiveProgress) / 0.28, 0, 1)
        let coverX = carrier.x - dir * 3
        if (choice.kind === 'dribble') coverX += (choice.point.x - carrier.x) * 0.85
        if (passIntoHalf) {
          const destCover = choice.point.x - dir * (choice.type === 'through' ? 1.5 : 2.2)
          if ((coverX - destCover) * dir > 0) coverX = destCover
        }
        if ((target.x - coverX) * dir > 0) {
          const ownHighLine = team.instructions ? team.instructions.defense.line === 'high' : team.tactics.line === 'high'
          const ownFastTempo = team.instructions ? team.instructions.possession.tempo === 'fast' : team.tactics.tempo === 'fast'
          const oppCounter = opp.instructions?.transition.onGain === 'counter' || opp.tactics.passing === 'direct' || opp.instructions?.advanced?.possession?.receiving === 'space'
          const highLineLag = passIntoHalf && ownHighLine
            ? (ownFastTempo && oppCounter ? 0.72 : ownFastTempo ? 0.88 : 0.92)
            : 1
          target.x += this.readRun(player, carrier) * highLineLag * danger * (coverX - target.x)
        }
        target.x = clamp(target.x, 3, PITCH_LENGTH - 3)
      }
    }
    return target
  }

  private readRun(player: MatchPlayerState, carrier: MatchPlayerState): number {
    const edge = this.eff(carrier, 'firstTouch') - this.eff(player, 'anticipation')
    if (this.usesCalibratedFlow) {
      // The first step can wrong-foot a marker, but even an outclassed
      // defender can follow part of a run once the direction is visible.
      const deficit = Math.max(0, edge)
      return 0.85 * (1 - deficit / (18 + 1.75 * deficit))
    }
    return 0.85 * clamp(1 - edge / 18, 0, 1)
  }

  private pickPresser(team: MatchTeamState, carrier: MatchPlayerState): string | null {
    // 中/高位压迫要从较远处主动接近持球人，而非等他进入防守三区；同时接入 onLoss 与 engagement 指令。
    const inst = team.instructions
    const opp = this.getOpponent(team.side)
    const highPressVsSlowBuild =
      inst?.transition.onLoss === 'counterpress'
      && inst.defense.intensity === 'high'
      && inst.possession.tempo === 'fast'
      && opp.instructions?.possession.passing === 'short'
      && opp.instructions.possession.tempo === 'slow'
    const lossBonus = inst?.transition.onLoss === 'counterpress' ? 5 : inst?.transition.onLoss === 'regroup' ? -4 : 0
    const engBonus = inst?.defense.engagement === 'high' ? 4 : inst?.defense.engagement === 'low' ? -4 : 0
    const range = Math.max(12, PRESS_RANGE[team.tactics.press] + (team.tactics.press === 'low' ? 0 : team.tactics.press === 'mid' ? 18 : 22) + lossBonus + engBonus + (highPressVsSlowBuild ? 4 : 0))
    const level = PRESS_LEVEL[team.tactics.press] + (inst?.transition.onLoss === 'counterpress' ? 0.22 : inst?.transition.onLoss === 'regroup' ? -0.18 : 0) + (highPressVsSlowBuild ? 0.14 : 0)
    const threat = this.centralThreat(team, opp)
    const carrierDepth = this.depthFromOwnGoal(team.side, carrier.x)
    let best: MatchPlayerState | null = null
    let bestScore = Infinity
    for (const player of team.players) {
      if (!player.onPitch || player.position === 'GK') continue
      const dist = distance(player, carrier)
      const role = ROLES[player.role]
      const playerPrefs = this.rolePreferences(player)
      const pressPref = preferenceValue(playerPrefs, 'press')
      const maxRange = range + 12 + (player.role === 'st_pressing' ? 3 : 0)
      if (dist > maxRange) continue
      let score = dist - role.pressBias * 4 - level * 3 - pressPref * 1.0
      // 中卫职责分工：上抢中卫更早离开防线上抢，拖后中卫优先留在深位覆盖。
      const stepUp = preferenceValue(playerPrefs, 'stepUp')
      const sweepCover = preferenceValue(playerPrefs, 'sweepCover')
      if (stepUp > 0) score -= stepUp * 3.0
      if (sweepCover > 0) score += sweepCover * 2.5
      if (preferenceValue(playerPrefs, 'longSwitch') > 0) score += 0.8
      // 防守中场职责：更主动顶上去压迫持球人。
      if (player.role === 'cm_destroyer') score -= 1.1
      // 边锋/边前卫的回防意愿：愿意回追的边路球员更积极参与就地反抢。
      if (player.position === 'W' && !this.isFullback(player)) {
        score -= preferenceValue(playerPrefs, 'trackBack') * 0.9
      }
      // 追 vs 补：对方已有中路身后威胁时，中卫优先留在覆盖位置；
      // 持球人还在对方半场时，中卫也不应该第一个冲出去上抢。
      if (player.position === 'CB') {
        if (carrierDepth > 52) score += 6
        else if (threat?.inBehind && carrier.id !== threat.runner.id) score += 8
      }
      if (player.position === 'CM' && threat?.inBehind) score -= 1.5
      // 前锋压迫分工：逼抢前锋在对方后场组织时主动领抢，其他前锋留在前面等反击。
      if (player.position === 'ST') {
        if (carrierDepth > 50) {
          if (player.role === 'st_pressing') score -= 0.5
          else score += 5 - role.pressBias * 4
        } else if (player.role === 'st_pressing') {
          score -= 1
        }
      }
      // 本方防守三区内优先让后卫/中场落位防守，不靠前锋回追当第一压迫点。
      if (carrierDepth < 38 && (player.position === 'ST' || (player.position === 'W' && !this.isFullback(player)))) score += 8
      if (score < bestScore) {
        bestScore = score
        best = player
      }
    }
    if (!best) return null
    if (team.tactics.press === 'low' && distance(best, carrier) > range) return null
    return best.id
  }

  private buildMarking(team: MatchTeamState, opp: MatchTeamState): Map<string, string> {
    const owner = this.playerById(this.state.ball.ownerId)
    // 持球人由 pickPresser 选出的第一名防守者上抢；其余人不重复盯防持球人。
    const carrierId = owner && owner.side === opp.side ? owner.id : undefined
    const map = buildDefensiveMarking(team, opp, carrierId)
    // 回撤到对方半场/中场接应的前锋交给中场跟防，中卫不被拉出防线。
    const mids = team.players.filter((player) => player.onPitch && player.position === 'CM')
    const cbIds = new Set(team.players.filter((player) => player.onPitch && player.position === 'CB').map((player) => player.id))
    for (const [defenderId, attackerId] of [...map.entries()]) {
      if (!cbIds.has(defenderId)) continue
      const attacker = this.playerById(attackerId)
      if (!attacker || this.depthFromOwnGoal(team.side, attacker.x) < 50) continue
      const midCandidates = mids
        .filter((mid) => [...map.entries()].every(([d, a]) => d !== mid.id || a === attackerId))
        .sort((a, b) => distance(a, attacker) - distance(b, attacker))
      const mid = midCandidates[0]
      if (mid && distance(mid, attacker) < 40) map.set(mid.id, attackerId)
      map.delete(defenderId)
    }
    return map
  }

  private resolveChoice(team: MatchTeamState, opp: MatchTeamState, carrier: MatchPlayerState, choice: ActionChoice, timing: { prep: number; total: number }, offsideAtRelease?: boolean): MatchLogEntry | null {
    const clock = this.state.clock
    if (choice.kind === 'pass') return this.resolvePass(team, opp, carrier, choice, {
      receiveAt: Math.min(clock + timing.total, this.atomicPlayEnd()), delivery:choice.imprintDelivery,trace:choice.imprintTrace,
      ...this.imprintShortPass(carrier, choice, Math.min(clock + timing.prep, this.atomicPlayEnd())),
      ...(offsideAtRelease !== undefined ? { offsideAtRelease } : {}),
    })
    if (choice.kind === 'dribble') return this.resolveDribble(team, opp, carrier, choice, timing.total)
    if (choice.kind === 'shoot') return this.resolveShot(carrier, team, opp, { point: carrier, header: false, penalty: false, freeKick: false })
    return this.resolveClear(team, carrier, choice)
  }

  private passModel(
    carrier: MatchPlayerState,
    receiver: MatchPlayerState,
    type: ActionChoice['type'],
    opp: MatchTeamState,
    from: { x: number; y: number },
    to: { x: number; y: number },
    markSkills: boolean,
    imprint?: ImprintPassContext,
  ): PassModel {
    return this.kernel.passModel(carrier, receiver, type, opp, from, to, markSkills, imprint)
  }

  private nearestOpponent(opp: MatchTeamState, point: { x: number; y: number }): MatchPlayerState | null {
    return this.kernel.nearestOpponent(opp, point)
  }

  private passValue(carrier: MatchPlayerState, receiver: MatchPlayerState, type: ActionChoice['type']): number {
    const fromProgress = progressOf(carrier.side, carrier.x)
    const progress = progressOf(carrier.side, receiver.x)
    const advance = progress - fromProgress
    // 无压回传不能与向前接应近似等价；受到逼抢时保留回做的价值。
    const pressure = this.nearestOpponent(this.getOpponent(carrier.side), carrier)
    const escape = pressure ? clamp((12 - distance(pressure, carrier)) / 12, 0, 1) : 0
    let value = 0.005 + Math.max(0, advance) * 0.46 + Math.min(0, advance) * 0.34 * (1 - escape * 0.6)
    // 已经在对方半场还往回倒，比“后场组织”更伤：逼出向前的选择，而不是安全回传。
    if (advance < -0.02 && fromProgress > 0.45) value -= 0.025 + fromProgress * 0.06
    // 回传门将只有在被逼抢、确实没线路时才合理。
    if (receiver.position === 'GK' && escape < 0.6) value -= 0.05
    if (this.usesCalibratedFlow && receiver.position !== 'GK') {
      // Retain some recycling value near the box rather than forcing a shot.
      const outlet = clamp((29 - distance(carrier, receiver)) / 13, 0, 1)
      const buildup = clamp((0.84 - fromProgress) / 0.24, 0, 1)
      value += 0.26 * outlet * (0.2 + 0.8 * buildup) * (advance < -0.035 ? 0.85 : 1)
      value -= 0.55 * Math.max(0, advance - 0.12) * (1 - escape * 0.5)
    }
    if (type === 'through') value += 0.05
    if (type === 'cross') value += 0.03
    if (inBox(carrier.side, receiver)) value += 0.1
    if (progress > 0.72) value += 0.03
    return value
  }

  private isOffside(receiver: MatchPlayerState, opp: MatchTeamState, side: MatchSide, passFromX?: number, margin = 0.6): boolean {
    if (progressOf(side, receiver.x) <= 0.5) return false
    const dir = dirOf(side)
    const defenders = opp.players.filter((player) => player.onPitch && player.position !== 'GK')
    if (defenders.length === 0) return false
    const line = side === 'home' ? Math.max(...defenders.map((player) => player.x)) : Math.min(...defenders.map((player) => player.x))
    const beyond = side === 'home' ? receiver.x > line + margin : receiver.x < line - margin
    const refX = passFromX ?? this.state.ball.x
    return beyond && (receiver.x - refX) * dir > (passFromX !== undefined ? 0.2 : -0.2)
  }

  private imprintTime(clock=this.state.clock){return clock*LOGIC_MATCH_SECONDS/this.durationSeconds}
  private imprintLine(team:MatchTeamState,opp:MatchTeamState){return opp.players.filter(p=>p.onPitch).map(p=>p.x).sort((a,b)=>(b-a)*dirOf(team.side))[1] ?? goalXOf(team.side)}
  private imprintShortPass(carrier: MatchPlayerState, choice: ActionChoice, releaseAt: number) {
    const ball = this.state.ball, reception = ball.halfTurnReception
    if (choice.type === 'short' && ball.ownerId === carrier.id && reception?.playerId === carrier.id) {
      return shortPassAfterReception(carrier, reception.receivedAt, releaseAt, this.durationSeconds)
    }
    return undefined
  }

  private resolvePass(team: MatchTeamState, opp: MatchTeamState, carrier: MatchPlayerState, choice: ActionChoice, live?: { receiveAt: number; passingBonus?: number; oneTouchLink?: true; delivery?:play.Delivery; trace?:play.RunTrace; offsideAtRelease?: boolean }): MatchLogEntry | null {
    delete this.state.recordKeyPass
    const receiver = this.playerById(choice.targetId ?? null)
    if (!receiver || !receiver.onPitch) return this.resolveLooseBall()
    const from = this.continuous && choice.start ? choice.start : { x: carrier.x, y: carrier.y }
    // v3：球已经按权威轨迹飞到落点；模型必须用真实落点，而不是把球瞬移回接球人脚下。
    const to = this.continuous ? { x: this.state.ball.x, y: this.state.ball.y } : { x: receiver.x, y: receiver.y }
    const groundReception = !!live && receiver.side === carrier.side && choice.type !== 'cross' && distance(from,to)<=22
    const d =
      live?.delivery ??
      (!this.continuous && live && !choice.imprintLocked
        ? play.delivery(
            carrier,
            receiver,
            from,
            to,
            choice.type,
            choice.type !== 'cross',
            (receiver.motion?.vx ?? 0) * dirOf(receiver.side) > 0,
            this.imprintTime(),
            this.state.ball.imprintWindow,
          )
        : undefined)
    const trace = live?.trace ?? receiver.imprintRun
    const drop = d?.runner === 'drop-and-release' && trace && (trace.x - receiver.x) * dirOf(receiver.side) >= 4
    const wall =
      !!live &&
      play.active(receiver, 'layoff-wall') &&
      progressOf(receiver.side, receiver.x) >= 2 / 3 &&
      receiver.motion &&
      Math.cos(receiver.motion.heading) * dirOf(receiver.side) < 0
    const bonus = d?.passer ? play.rating(carrier) : 0
    const model = this.passModel(carrier, receiver, choice.type, opp, from, to, true, { groundReception, passingBonus: bonus || live?.passingBonus, visionBonus:d?.passer==='final-through' && bonus?2:0,touchBonus:(drop||wall) && play.rating(receiver)?2:0 })
    const { p, deviation, intercepted: pIntercept, out: pOut, loose: pLoose } = this.kernel.passOdds(model, choice.type, receiver, to)
    carrier.stats.passes++
    carrier.stats.touches++
    this.statsOf(team).passes++
    const interceptor = model.interceptor
    const probabilities = {
      success: round(p),
      intercepted: round(pIntercept),
      out: round(pOut),
      loose: round(Math.max(0, pLoose)),
    }
    const ratings = { a: round(model.a), d: round(model.d), c: round(model.c), p0: model.p0, deviation: round(deviation) }
    const roll = round(this.resultRng.float())
    const success = roll < p
    if (success) {
      // v3：模型说“能传到”不等于接球人真能到。球落在几米外就变成落点争抢，
      // 不把球瞬移到他脚下，也不计完成传球/助攻。
      if (this.continuous) {
        const reach = this.kernel.receptionReach(receiver, choice.type)
        if (distance(receiver, to) > reach) {
          this.state.ball = { x: to.x, y: to.y, ownerId: null, justReceived: false }
          this.state.possession = carrier.side
          return this.log('contest', carrier.side, `${receiver.name} 没能在落点接住，球权待争。`, {
            playerId: receiver.id,
            probabilities,
            ratings,
            roll,
          })
        }
      }
      this.state.recordAssist = { id: carrier.id, name: carrier.name, side: carrier.side, step: this.state.step }
      const cutback = team.positionComplex?.w && carrier.position === 'W' && groundReception && play.isBylineCutback(carrier, from, to)
      this.state.recordKeyPass = {
        id: carrier.id, receiverId: receiver.id, side: carrier.side, step: this.state.step,
        ...(cutback ? { wingDelivery: true } : {}),
      }
      carrier.stats.passesCompleted++
      this.statsOf(team).passesCompleted++
      this.state.ball = { x: receiver.x, y: receiver.y, ownerId: receiver.id, justReceived: true }
      this.state.possession = carrier.side
      const runner = starTraitOf(receiver.traitId)
      const beatsTheLine = runner?.kind === 'onside' && this.traitRoll(receiver, 'onside', runner.chance)
      const checkOffside = choice.type === 'through' || (!!live && this.usesCalibratedFlow)
      const isReceiverOffside = live?.offsideAtRelease !== undefined
        ? live.offsideAtRelease
        : this.isOffside(receiver, opp, carrier.side, choice.type === 'through' ? undefined : from.x, choice.type === 'through' ? 0.6 : 4.0)
      if (this.offside && checkOffside && isReceiverOffside && !beatsTheLine) {
        const entry = this.log('out', carrier.side, `${receiver.name} 越位，进攻被吹停。`, {
          playerId: receiver.id,
          probabilities,
          ratings,
          roll,
          offside: true,
        })
        this.setPendingSetPiece('free_kick', opp.side, receiver.x, receiver.y, '越位')
        return entry
      }
      // 只有彩色《高球裁决》门将把边路斜吊升格为禁区争顶；其余高球照旧按散球落地处理。
      const keeper = this.teamGoalkeeper(opp)
      const diagonal =
        !!live &&
        choice.type !== 'cross' &&
        distance(from, to) > 22 &&
        play.corridor(from.y) &&
        Math.abs(to.y - GOAL_Y) < Math.abs(from.y - GOAL_Y) &&
        inBox(team.side, to) &&
        keeper &&
        play.active(keeper, 'claim-cross') &&
        play.rating(keeper) === 5.5 &&
        distance(keeper, to) <= 11
      if (diagonal) return this.resolveAerial(team, opp, to, team.side, false, carrier, { d, receiver, diagonal: true, otherHigh: true })
      if (choice.type === 'cross') {
        const entry = this.log('pass', carrier.side, `${carrier.name} 传中送向禁区，${receiver.name} 争顶。`, {
          playerId: carrier.id,
          probabilities,
          ratings,
          roll,
        })
        // 连续路径的球已经飞到受风后的落点（to 就是球的真实位置）；
        // 批量路径直接在这一步算出受风落点，避免「画面被吹偏、争顶还在原地」。
        const landing = this.continuous ? to : this.crossLanding(from, to, team.weatherStage, !!team.weatherHomeAdvantage).to
        this.resolveAerial(team, opp, landing, carrier.side, true, carrier, live ? { d, receiver } : undefined)
        return entry
      }
      if (choice.type === 'through') {
        const gk = this.teamGoalkeeper(opp)
        if (gk && gk.skills.includes('gk_sweeper') && inBox(opp.side, receiver)) {
          this.markSkill(gk, 'gk_sweeper', true, this.eff(gk, 'rushing') > 55)
        }
      }
      play.completeDelivery(carrier,receiver,d,receiver)
      if (play.receiveRun(receiver, carrier, d, receiver, trace) || wall)
        this.state.ball.imprintWindow = play.windowFor(
          receiver,
          wall ? 'layoff-wall' : 'drop-and-release',
          this.imprintTime(live?.receiveAt),
        )
      if (live?.oneTouchLink) recordStyleImprintAction(carrier.stats, 'one-touch-link')
      if (model.halfTurnReception) recordStyleImprintAction(receiver.stats, 'half-turn')
      if (live && groundReception && (model.halfTurnReception || (receiver.position !== 'GK' && receiver.styleImprint?.id === 'one-touch-link'))) {
        this.state.ball.halfTurnReception = { playerId: receiver.id, receivedAt: live.receiveAt }
      }
      return this.log('pass', carrier.side, `${carrier.name} ${choice.type === 'through' ? '直塞' : choice.type === 'long' ? '长传' : '传球'}找到 ${receiver.name}。`, {
        playerId: carrier.id,
        probabilities,
        ratings,
        roll,
      })
    }
    if (interceptor) {
      if (
        (this.state.action?.chaseId ?? choice.imprintChaser) === interceptor.id &&
        interceptor.imprintRun?.owner === String(this.state.action?.id ?? this.state.step)
      )
        play.count(interceptor, 'chase-behind')
      interceptor.stats.interceptions++
      this.statsOf(opp).interceptions++
      this.state.ball = { x: interceptor.x, y: interceptor.y, ownerId: interceptor.id, justReceived: true }
      this.state.possession = interceptor.side
      const reason: FailureReason = deviation > 4 ? 'position_timing' : 'execution'
      this.addFailure(carrier, reason, `${carrier.name} 的传球被 ${interceptor.name} 断下`)
      const note = model.support > 0 ? '，协防压缩了线路' : ''
      return this.log('pass', carrier.side, `${carrier.name} 的传球被 ${interceptor.name} 拦截${note}。`, {
        playerId: carrier.id,
        probabilities,
        ratings,
        roll,
        reason,
      })
    }
    if (roll < p + pIntercept + pOut) {
      this.outcomeOut(carrier.side, to)
      this.addFailure(carrier, 'execution', `${carrier.name} 的传球出了边线`)
      return this.log('pass', carrier.side, `${carrier.name} 的传球出了边界。`, {
        playerId: carrier.id,
        probabilities,
        ratings,
        roll,
        reason: 'execution',
      })
    }
    this.state.ball = { x: (carrier.x + receiver.x) / 2, y: (carrier.y + receiver.y) / 2, ownerId: null, justReceived: false }
    this.state.possession = null
    const reason: FailureReason = deviation > 4 ? 'position_timing' : 'execution'
    this.addFailure(carrier, reason, `${carrier.name} 的传球没有被接应者控制`)
    return this.log('pass', carrier.side, `${carrier.name} 的传球落在无人区，双方争抢。`, {
      playerId: carrier.id,
      probabilities,
      ratings,
      roll,
      reason,
    })
  }

  private dribbleModel(carrier: MatchPlayerState, defender: MatchPlayerState, markSkills: boolean): DribbleModel {
    return this.kernel.dribbleModel(carrier, defender, markSkills)
  }

  private resolveDribble(team: MatchTeamState, opp: MatchTeamState, carrier: MatchPlayerState, choice: ActionChoice, time: number): MatchLogEntry | null {
    const baseRange = this.state.rebalanceV2 ? 6.5 : 4.2
    const hardRange = this.state.rebalanceV2 ? 7.5 : 5.8
    let defender = this.nearestOpponent(opp, carrier)
    let hardTacklerSelected = false
    if (defender) {
      const nearestDist = distance(defender, carrier)
      // 防守中场/凶抢职责在合理上抢距离内更愿意主动跨一步接管对抗；
      // 不会用远处的球员覆盖贴身防守者，也不允许 12m 隔空抢断。
      const hardTackler = opp.players
        .filter((p) => {
          if (!p.onPitch || p.id === defender!.id) return false
          if (p.role !== 'cm_destroyer' && preferenceValue(this.rolePreferences(p), 'tackleHard') <= 0) return false
          const d = distance(p, carrier)
          return d <= hardRange && (nearestDist > baseRange || d <= nearestDist + 2.0)
        })
        .sort((a, b) => distance(a, carrier) - distance(b, carrier))[0]
      if (hardTackler) {
        defender = hardTackler
        hardTacklerSelected = true
      }
    }
    const preserved = this.state.ball.imprintWindow
    const outlet =
      preserved?.owner === carrier.id &&
      (preserved.id === 'quick-release' || preserved.id === 'drop-and-release' || preserved.id === 'layoff-wall')
        ? preserved
        : undefined
    const inTackleRange = defender
      ? (hardTacklerSelected
        ? distance(defender, carrier) <= hardRange
        : this.state.rebalanceV2
          ? (distance(defender, carrier) < baseRange || (choice.start ? distanceToSegment(defender, choice.start, carrier) < 5.8 : false))
          : distance(defender, carrier) < baseRange)
      : false
    if (!defender || !inTackleRange) {
      carrier.stats.touches++
      const moved = this.legacyRules ? this.moveCarrier(carrier, choice.point, time) : choice.start ? distance(choice.start, carrier) : 0
      this.state.ball = {
        x: carrier.x,
        y: carrier.y,
        ownerId: carrier.id,
        justReceived: false,
        ...(outlet ? { imprintWindow: outlet } : {}),
      }
      return this.log('dribble', carrier.side, `${carrier.name} 带球推进 ${moved.toFixed(1)} 米。`, { playerId: carrier.id, probabilities: { success: 1 } })
    }
    recordTackleAttempt(defender.stats)
    const model = this.dribbleModel(carrier, defender, true)
    const { success, tackle: tackleShare, foul: foulP, loose: looseShare } = this.kernel.dribbleOdds(model, defender, opp)
    const probabilities = {
      success: round(success),
      tackle: round(tackleShare),
      foul: round(foulP),
      loose: round(looseShare),
    }
    const roll = this.resultRng.float()
    if (roll < success) {
      carrier.stats.touches++
      const moved = this.legacyRules ? this.moveCarrier(carrier, choice.point, time) : choice.start ? distance(choice.start, carrier) : 0
      this.state.ball = {
        x: carrier.x,
        y: carrier.y,
        ownerId: carrier.id,
        justReceived: false,
        ...(outlet ? { imprintWindow: outlet } : {}),
      }
      return this.log('dribble', carrier.side, `${carrier.name} 摆脱 ${defender.name}，推进 ${moved.toFixed(1)} 米。`, {
        playerId: carrier.id,
        probabilities,
        ratings: { a: round(model.a), d: round(model.d) },
        roll,
      })
    }
    if (roll < success + tackleShare) {
      if (model.touchlineLock) recordStyleImprintAction(defender.stats, 'touchline-lock')
      delete this.state.recordKeyPass
      defender.stats.tackles++
      this.statsOf(opp).tackles++
      this.state.ball = { x: defender.x, y: defender.y, ownerId: defender.id, justReceived: true }
      this.state.possession = defender.side
      this.addFailure(carrier, 'position_timing', `${carrier.name} 被 ${defender.name} 干净断球`)
      const entry = this.log('tackle', defender.side, `${defender.name} 干净地断下 ${carrier.name} 的球。`, {
        playerId: defender.id,
        probabilities,
        ratings: { a: round(model.a), d: round(model.d) },
        roll,
        reason: 'position_timing',
      })
      this.maybeInjure(carrier, 'tackle')
      return entry
    }
    if (roll < success + tackleShare + foulP) {
      this.statsOf(opp).fouls++
      const penalty = inBox(carrier.side, carrier)
      this.addFailure(carrier, 'position_timing', `${carrier.name} 被 ${defender.name} 犯规`)
      const card = this.book(opp, defender)
      this.setPendingSetPiece(penalty ? 'penalty' : 'free_kick', carrier.side, carrier.x, carrier.y, `${defender.name} 对 ${carrier.name} 犯规`)
      const entry = this.log('foul', defender.side, `${defender.name} 犯规，${penalty ? '判罚点球' : '判罚任意球'}${card === 'red' ? '；红牌罚下' : card === 'yellow' ? '；黄牌' : ''}。`, {
        playerId: defender.id,
        probabilities,
        ratings: { a: round(model.a), d: round(model.d) },
        roll,
        reason: 'position_timing',
        ...(card ? { card } : {}),
      })
      this.maybeInjure(carrier, 'foul')
      return entry
    }
    delete this.state.recordKeyPass
    this.state.ball = { x: (carrier.x + defender.x) / 2, y: (carrier.y + defender.y) / 2, ownerId: null, justReceived: false }
    this.state.possession = null
    this.addFailure(carrier, 'execution', `${carrier.name} 与 ${defender.name} 对抗后球权未定`)
    return this.log('dribble', carrier.side, `${carrier.name} 与 ${defender.name} 对抗后，球滚向一旁。`, {
      playerId: carrier.id,
      probabilities,
      ratings: { a: round(model.a), d: round(model.d) },
      roll,
      reason: 'execution',
    })
  }

  private moveCarrier(carrier: MatchPlayerState, point: { x: number; y: number }, time: number): number {
    const ratio = carrier.stamina / Math.max(1, carrier.maxStamina)
    const speed = this.eff(carrier, 'speed')
    const accel = this.eff(carrier, 'acceleration', { wide: wideZone(carrier) })
    let maxMove = (0.06 * speed + 0.05 * accel + 1.2) * time * (0.75 + 0.25 * ratio)
    if (
      play.active(carrier, 'touchline-carry') &&
      play.corridor(carrier.y) &&
      play.corridor(point.y) &&
      (point.x - carrier.x) * dirOf(carrier.side) > 0
    ) {
      const unladen = (5.4 + (3.2 * speed) / 100 + (0.3 * accel) / 100) * time * (0.75 + 0.25 * ratio)
      if (unladen > maxMove) maxMove += unladen * play.carryRecovery(1 - maxMove / unladen, play.rating(carrier))
    }
    const dx = point.x - carrier.x
    const dy = point.y - carrier.y
    const dist = Math.hypot(dx, dy)
    const move = Math.min(dist, maxMove)
    if (move > 0.05) {
      carrier.x = clamp(carrier.x + (dx / dist) * move, 2, PITCH_LENGTH - 2)
      carrier.y = clamp(carrier.y + (dy / dist) * move, 2, PITCH_WIDTH - 2)
      carrier.stats.distance += move
      this.state.stats[carrier.side].distance += move
    }
    this.state.ball = { x: carrier.x, y: carrier.y, ownerId: carrier.id, justReceived: false }
    return move
  }

  private resolveClear(team: MatchTeamState, carrier: MatchPlayerState, choice: ActionChoice): MatchLogEntry | null {
    delete this.state.recordKeyPass
    const point = choice.point
    this.state.ball = { x: point.x, y: point.y, ownerId: null, justReceived: false, secondContact: true }
    this.state.possession = null
    carrier.stats.touches++
    return this.log('pass', carrier.side, `${carrier.name} 大脚解围，球飞向中场。`, { playerId: carrier.id, probabilities: { success: 0.9, loose: 0.1 } })
  }

  private shotChanceValue(type: ShotChanceDetail['type']): number {
    return this.kernel.shotChanceValue(type)
  }

  private classifyShotChance(
    shooter: MatchPlayerState,
    opp: MatchTeamState,
    point: { x: number; y: number },
    opts: { header: boolean; penalty: boolean; freeKick: boolean },
  ): ShotChanceDetail {
    return this.kernel.classifyShotChance(shooter, opp, point, opts)
  }

  private shotModel(
    shooter: MatchPlayerState,
    team: MatchTeamState,
    opp: MatchTeamState,
    opts: { point: { x: number; y: number }; header: boolean; penalty: boolean; freeKick: boolean; foot?: 'left' | 'right' },
    markSkills = false,
  ): ShotModel {
    return this.kernel.shotModel(shooter, team, opp, opts, markSkills)
  }

  private findBlockers(opp: MatchTeamState, shooter: { x: number; y: number }, target: { x: number; y: number }, includeGk = false): number[] {
    return this.kernel.findBlockers(opp, shooter, target, includeGk)
  }

  private resolveShot(
    shooter: MatchPlayerState,
    team: MatchTeamState,
    opp: MatchTeamState,
    opts: { point: { x: number; y: number }; header: boolean; penalty: boolean; freeKick: boolean; target?: GoalDetail['target']; near?:boolean },
  ): MatchLogEntry {
    const pass = this.state.recordKeyPass
    const creator = pass && !opts.penalty && !opts.freeKick && pass.side === shooter.side && pass.id !== shooter.id
      && pass.receiverId === shooter.id && this.state.step >= pass.step && this.state.step - pass.step <= 3 ? this.playerById(pass.id) : undefined
    const origin = { x: opts.point.x, y: opts.point.y }
    const detailRng = derivedRng(this.state.seed, 'shot-detail', this.state.step, this.state.log.length)
    const {
      foot,
      target,
      technique,
      model,
      onTarget,
      goalGiven,
      raw,
      action: shotAction,
    } = this.kernel.shotSettlement(
      shooter,
      team,
      opp,
      {
        ...opts,
        point: origin,
        wingDelivery: !!creator && !!pass?.wingDelivery && this.state.step - pass.step <= 1,
        imprint: {
          now: this.imprintTime(this.state.action?.releaseAt),
          near: opts.near,
          inside: this.state.action?.insideShot ?? play.insideShot(shooter, origin, this.imprintTime()),
          window: this.state.action?.shotWindow ?? this.state.ball.imprintWindow,
        },
      },
      detailRng,
    )
    const probs = {
      block: round(raw.block),
      off: round(raw.off),
      save: round(raw.save),
      goal: round(raw.goal),
    }
    const shotRatings = { block: round(model.block), onTarget: round(onTarget), goalGiven: round(goalGiven), finish: round(model.finishScore), gk: round(model.gkScore) }
    const shotChance: ShotChanceDetail | undefined = this.legacyRules ? undefined : { ...model.chance, base: round(model.chance.base), floor: round(model.chance.floor), ceiling: round(model.chance.ceiling), goalBase: round(model.chance.goalBase), distance: round(model.chance.distance), angle: round(model.chance.angle), pressure: round(model.chance.pressure) }
    const roll = this.resultRng.float()
    const shotAim = shotAimPoint(shooter.side, target)
    shooter.stats.shots++
    shooter.stats.touches++
    this.statsOf(team).shots++
    this.statsOf(team).xg += raw.goal
    if (roll < raw.goal + raw.save) play.count(shooter, shotAction)
    recordShot(shooter.stats, raw.goal, roll < raw.goal + raw.save)
    delete this.state.recordKeyPass
    if (creator) recordChance(creator.stats, raw.goal)
    if (roll < raw.goal) {
      if (creator) recordChanceGoal(creator.stats)
      const gkConceded = this.teamGoalkeeper(opp)
      if (gkConceded) {
        if (this.state.keeperOnTargetXg) recordKeeperShoutXg(gkConceded, raw.goal)
        recordConceded(gkConceded.stats, this.state.keeperOnTargetXg ? goalGiven : raw.goal)
      }
      this.state.score[shooter.side]++
      this.state.lastGoalBy = shooter.side
      shooter.stats.goals++
      const assister = this.assistFor(shooter)
      if (assister) assister.stats.assists = (assister.stats.assists ?? 0) + 1
      const scorerTrait = starTraitOf(shooter.traitId)
      if (scorerTrait?.kind === 'goalRecover') shooter.stamina = Math.min(shooter.maxStamina, shooter.stamina + shooter.maxStamina * scorerTrait.stamina / 100)
      this.statsOf(team).goals++
      this.statsOf(team).shotsOnTarget++
      this.addPossessionTime(shooter.side, 0)
      const goal: GoalDetail = {
        playerId: shooter.id, playerName: shooter.name, side: shooter.side,
        clock: Math.floor(this.state.clock * 10) / 10, half: this.state.half,
        origin, distance: Math.round(model.distance * 10) / 10,
        bodyPart: foot ?? 'head', technique,
        situation: opts.penalty ? 'penalty' : opts.freeKick ? 'free_kick' : 'open', chance: model.chance.type, target,
        ...(assister ? { assistId: assister.id, assistName: assister.name } : {}),
      }
      const action = technique === 'header' ? '头球攻门' : `${foot === 'left' ? '左脚' : '右脚'}${technique === 'power' ? '抽射' : '推射'}`
      const situation = opts.penalty ? '主罚点球，' : opts.freeKick ? '主罚任意球，' : ''
      this.log('goal', shooter.side, `${shooter.name}${situation}在${shotPositionText(goal)}${action}，球飞入球门${shotTargetText(target)}！${this.state.score.home} : ${this.state.score.away}`, {
        playerId: shooter.id, goal, shotAim: shotAimPoint(shooter.side, target),
        probabilities: probs,
        ratings: shotRatings,
        shotChance,
        roll,
      })
      if (this.continuous) this.deferKickoff(opponentSide(shooter.side))
      else this.resetKickoffPositions(opponentSide(shooter.side))
      return this.state.log[this.state.log.length - 1]
    }
    if (roll < raw.goal + raw.save) {
      this.statsOf(team).shotsOnTarget++
      const gk = this.teamGoalkeeper(opp)
      if (gk) {
        if (this.state.keeperOnTargetXg) recordKeeperShoutXg(gk, raw.goal)
        recordSave(gk.stats, this.state.keeperOnTargetXg ? goalGiven : raw.goal)
        if (model.sealAngleKeeperId === gk.id) recordStyleImprintAction(gk.stats, 'seal-angle')
      }
      if (gk && opts.penalty) {
        this.state.ball = { x: gk.x, y: gk.y, ownerId: gk.id, justReceived: true }
        this.state.possession = gk.side
        this.addFailure(shooter, 'execution', `${shooter.name} 的点球被 ${gk.name} 扑出`)
        return this.log('save', gk.side, `${gk.name} 扑出 ${shooter.name} 的点球，点球结束。`, {
          playerId: gk.id,
          probabilities: probs,
          ratings: shotRatings,
          shotChance,
          roll,
          reason: 'execution',
          shotAim,
        })
      }
      if (gk) {
        const catchP = this.kernel.keeperCatchChance(gk, shooter)
        const catchRoll = this.resultRng.float()
        if (catchRoll < catchP) {
          this.state.ball = {
            x: gk.x,
            y: gk.y,
            ownerId: gk.id,
            justReceived: true,
            imprintWindow: !opts.freeKick ? play.windowFor(gk, 'quick-release', this.imprintTime()) : undefined,
          }
          this.state.possession = gk.side
          this.addFailure(shooter, 'execution', `${shooter.name} 的射门被 ${gk.name} 扑住`)
          return this.log('save', gk.side, `${gk.name} 把 ${shooter.name} 的射门稳稳抱住。`, {
            playerId: gk.id,
            probabilities: probs,
            ratings: shotRatings,
            shotChance,
            roll,
            reason: 'execution',
            shotAim,
          })
        }
        const nearGoal = distance(shooter, { x: goalXOf(shooter.side), y: GOAL_Y }) < 18
        if (nearGoal) {
          this.awardCorner(shooter.side, shooter.x, shooter.y)
          this.addFailure(shooter, 'execution', `${shooter.name} 的射门被 ${gk.name} 扑出底线`)
          return this.log('save', gk.side, `${gk.name} 扑出 ${shooter.name} 的射门，球出底线，角球。`, {
            playerId: gk.id,
            probabilities: probs,
            ratings: shotRatings,
            shotChance,
            roll,
            reason: 'execution',
            shotAim,
          })
        }
        this.state.ball = { x: clamp(gk.x + dirOf(gk.side) * 2, 1, PITCH_LENGTH - 1), y: gk.y, ownerId: null, justReceived: false }
        this.state.ball.rebound = { shooter: shooter.id, side: shooter.side, at: this.imprintTime() }
        this.state.possession = null
        this.addFailure(shooter, 'execution', `${shooter.name} 的射门被 ${gk.name} 扑出`)
        return this.log('save', gk.side, `${gk.name} 扑出 ${shooter.name} 的射门，但没有抱稳，禁区内争抢。`, {
          playerId: gk.id,
          probabilities: probs,
          ratings: shotRatings,
          shotChance,
          roll,
          reason: 'execution',
          shotAim,
        })
      }
    }
    if (roll < raw.goal + raw.save + raw.block) {
      const wall = this.playerById(model.wallId)
      if (wall) play.count(wall, 'box-wall')
      const nearGoal = distance(shooter, { x: goalXOf(shooter.side), y: GOAL_Y }) < 18
      if (nearGoal) {
        this.awardCorner(shooter.side, shooter.x, shooter.y)
        this.addFailure(shooter, 'position_timing', `${shooter.name} 的射门被封堵出底线`)
        return this.log('block', opp.side, `${shooter.name} 的射门被封堵出底线，角球。`, {
          playerId: shooter.id,
          probabilities: probs,
          ratings: shotRatings,
          shotChance,
          roll,
          reason: 'position_timing',
        })
      }
      this.state.ball = {
        x: clamp(shooter.x + dirOf(shooter.side) * 4, 2, PITCH_LENGTH - 2),
        y: clamp(shooter.y + (shooter.y - GOAL_Y) * 0.2, 2, PITCH_WIDTH - 2),
        ownerId: null,
        justReceived: false,
      }
      this.state.ball.secondContact = true
      this.state.ball.rebound = { shooter: shooter.id, side: shooter.side, at: this.imprintTime() }
      this.state.possession = null
      this.addFailure(shooter, 'position_timing', `${shooter.name} 的射门被防守者封堵`)
      return this.log('block', opp.side, `${shooter.name} 的射门被封堵，球落在禁区外。`, {
        playerId: shooter.id,
        probabilities: probs,
        ratings: shotRatings,
        shotChance,
        roll,
        reason: 'position_timing',
        shotAim,
      })
    }
    this.state.ball = { x: clamp(goalXOf(shooter.side), 2, PITCH_LENGTH - 2), y: shooter.y, ownerId: null, justReceived: false }
    const defending = opp.side
    this.setPendingSetPiece('goal_kick', defending, ownGoalXOf(defending) + dirOf(defending) * 6, GOAL_Y, '射门偏出')
    this.addFailure(shooter, 'execution', `${shooter.name} 的射门偏出`)
    return this.log('miss', shooter.side, `${shooter.name} 的射门偏出球门。`, {
      playerId: shooter.id,
      probabilities: probs,
      ratings: shotRatings,
      shotChance,
      roll,
      reason: 'execution',
      shotAim: { x: shotAim.x, y: clamp(shotAim.y + (shotAim.y - GOAL_Y) * 0.6, 1, PITCH_WIDTH - 1) },
    })
  }

  private teamGoalkeeper(team: MatchTeamState): MatchPlayerState | null {
    return this.kernel.teamGoalkeeper(team)
  }

  private resolveAerial(team: MatchTeamState, opp: MatchTeamState, point: { x: number; y: number }, attackingSide: MatchSide, headerShot: boolean, creator?: MatchPlayerState, live?: { d?: play.Delivery; receiver: MatchPlayerState; diagonal?: boolean; otherHigh?: boolean }): MatchLogEntry | null {
    const attacking = this.getTeam(attackingSide)
    const defending = this.getOpponent(attackingSide)
    const contestants = this.kernel.aerialContestants(attacking, defending, point, attackingSide, () => this.resultRng.float(), null,
      live ? { cross: !live.otherHigh, diagonal: !!live.diagonal, otherHigh: !!live.otherHigh } : undefined)
    if (contestants.length === 0) {
      delete this.state.recordKeyPass
      this.state.ball = { x: point.x, y: point.y, ownerId: null, justReceived: false }
      return this.log('contest', attackingSide, '禁区里没有人碰到球，球落在草地上。', {})
    }
    const total = totalWeight(contestants)
    const roll = this.resultRng.float() * total
    const winner = pickByWeight(contestants, roll)
    const probabilities: Record<string, number> = {}
    for (const item of contestants.slice(0, 4)) probabilities[item.player.name] = round(item.weight / total)
    if (live && winner.side !== attackingSide) {
      const id = play.aerialRoute(winner.player, point, !live.otherHigh, !!live.diagonal, !!live.otherHigh)
      // 《高球清场》本人赢下禁区第一点才改为头球解围；无烙印的防守者照旧把球顶出危险区或控下。
      if (id === 'clear-the-air' && winner.player.position !== 'GK' && play.ownBox(winner.player, point)) {
        this.state.ball = { x: ownGoalXOf(winner.side) + dirOf(winner.side) * 23, y: point.y, ownerId: null, justReceived: false, secondContact: true }
        this.state.possession = null
        delete this.state.recordKeyPass
        play.count(winner.player, id)
        return this.log('contest', winner.side, `${winner.player.name} 把高球顶出禁区。`, { playerId: winner.player.id })
      }
      if (id === 'claim-cross') play.count(winner.player, id)
    }
    if(live && creator && winner.player===live.receiver) play.completeDelivery(creator,winner.player,live.d,winner.player)
    if (winner.player.position === 'GK' || winner.side !== attackingSide) {
      delete this.state.recordKeyPass
      this.state.ball = { x: winner.player.x, y: winner.player.y, ownerId: winner.player.id, justReceived: true }
      this.state.possession = winner.side
      return this.log('contest', winner.side, `${winner.player.name} 抢到第一点，把球顶出危险区域。`, {
        playerId: winner.player.id,
        probabilities,
        roll: round(roll / total),
      })
    }
    if (headerShot) {
      if (creator && creator.id !== winner.player.id) {
        this.state.recordKeyPass = {
          id: creator.id, receiverId: winner.player.id, side: creator.side, step: this.state.step,
          ...(live && creator.position === 'W' && attacking.positionComplex?.w ? { wingDelivery: true } : {}),
        }
      } else delete this.state.recordKeyPass
      this.state.ball = { x: winner.player.x, y: winner.player.y, ownerId: winner.player.id, justReceived: true }
      this.log('contest', attackingSide, `${winner.player.name} 抢到落点，直接头球攻门！`, {
        playerId: winner.player.id,
        probabilities,
        roll: round(roll / total),
      })
      return this.resolveShot(winner.player, attacking, defending, {
        point: winner.player,
        header: true,
        penalty: false,
        freeKick: false,
        near: play.nearPost(winner.player, live?.d, winner.player),
      })
    }
    this.state.ball = { x: winner.player.x, y: winner.player.y, ownerId: winner.player.id, justReceived: true }
    this.state.possession = attackingSide
    return this.log('contest', attackingSide, `${winner.player.name} 在争顶中胜出，控制住球。`, {
      playerId: winner.player.id,
      probabilities,
      roll: round(roll / total),
    })
  }

  private reachOf(player: MatchPlayerState): number {
    return this.kernel.reachOf(player)
  }

  /** 没有持球人时，按属性速度把最近的球员往球的位置带一段。 */
  private moveRunnerToward(player: MatchPlayerState, x: number, y: number, time: number): number {
    const ratio = player.stamina / Math.max(1, player.maxStamina)
    const speed = this.eff(player, 'speed')
    const accel = this.eff(player, 'acceleration')
    const capSpeed = speed <= 75 ? speed : 75 + 25 * (1 - Math.exp(-(speed - 75) / 25))
    const capAccel = accel <= 75 ? accel : 75 + 25 * (1 - Math.exp(-(accel - 75) / 25))
    let maxSpeed = 5.4 + 3.2 * (capSpeed / 100) + 0.3 * (capAccel / 100)
    if (player.role === 'st_runner' || player.role === 'w_winger') maxSpeed += 0.25
    maxSpeed *= this.environmentStartScale(player) * this.temperatureMoveScales(player).pace
    const cap = maxSpeed * time * (0.75 + 0.25 * ratio)
    const dx = x - player.x
    const dy = y - player.y
    const dist = Math.hypot(dx, dy)
    const move = Math.min(dist, Math.max(0, cap))
    if (move <= 0.05) return 0
    player.x = clamp(player.x + (dx / dist) * move, 2, PITCH_LENGTH - 2)
    player.y = clamp(player.y + (dy / dist) * move, 2, PITCH_WIDTH - 2)
    player.stats.distance += move
    this.state.stats[player.side].distance += move
    player.stamina = Math.max(0, player.stamina - move * 0.03 * this.staminaFactor(player) * this.temperatureStaminaScale(player))
    player.stats.staminaLeft = Math.round(player.stamina / Math.max(1, player.maxStamina) * 100)
    return move
  }

  /**
   * 二点球/落点争抢：两队各派最近的两个人冲向球，跑一段真实时间后按距离判定球权。
   * 球留在落点不动，谁先到谁拿——不再出现“球瞬移到最近的球员脚下”。
   */
  private chaseLooseBall(): MatchLogEntry | null {
    const ball = this.state.ball
    const chasers: { player: MatchPlayerState; dist: number }[] = []
    for (const team of this.state.teams) {
      const candidates = team.players
        .filter((player) => player.onPitch && (player.position !== 'GK' || inBox(player.side, ball)))
        .map((player) => ({ player, dist: distance(player, ball) }))
        .sort((a, b) => a.dist - b.dist)
        .slice(0, 2)
      chasers.push(...candidates)
    }
    if (!chasers.length) {
      // 理论上不会发生（门将也可以捡球），留个兜底避免卡死。
      this.state.ball = { ...this.state.ball, ownerId: null, justReceived: false }
      this.advanceClock(2)
      return this.log('info', 'none', '球停在无人区，比赛继续。', {})
    }
    chasers.sort((a, b) => a.dist - b.dist)
    const closest = chasers[0]
    const pace = Math.max(3.4, 5.4 + 3.2 * (this.eff(closest.player, 'speed') / 100) + 0.3 * (this.eff(closest.player, 'acceleration') / 100))
    const time = Math.max(0.2, Math.min(clamp(closest.dist / pace, 1, 3.2), this.atomicPlayEnd() - this.state.clock))
    for (const { player } of chasers) this.moveRunnerToward(player, ball.x, ball.y, time)
    this.advancePlayerMinutes(this.advanceClock(time))
    const reached=chasers.map(({player})=>({player,dist:distance(player,ball)})).filter(({player,dist})=>dist<=this.reachOf(player))
    const contested=ball.secondContact && reached.some(c=>c.player.side==='home') && reached.some(c=>c.player.side==='away')
    // Atomic saves arbitrate by arrival distance. Apply only the anticipation component of reach.
    const arrival=(c:typeof reached[number])=>c.dist-(contested && play.active(c.player,'second-contact')?play.rating(c.player)*0.035:0)
    const winner=reached.sort((a,b)=>arrival(a)-arrival(b))[0]
    if (!winner) {
      const names = chasers.slice(0, 2).map(({ player }) => player.name).join('、')
      return this.log('contest', 'none', `球落在无人区，${names} 正在追。`, {})
    }
    if (
      ball.secondContact &&
      chasers.some((c) => c.player.side !== winner.player.side && distance(c.player, ball) <= this.reachOf(c.player))
    )
      play.count(winner.player, 'second-contact')
    this.state.ball = {
      x: winner.player.x,
      y: winner.player.y,
      ownerId: winner.player.id,
      justReceived: true,
      imprintWindow:
        ball.rebound && ball.rebound.side === winner.player.side && ball.rebound.shooter !== winner.player.id
          ? play.windowFor(winner.player, 'box-rebound', ball.rebound.at)
          : undefined,
    }
    this.state.possession = winner.player.side
    return this.log('contest', winner.player.side, `${winner.player.name} 抢在对手之前拿到落点。`, { playerId: winner.player.id })
  }

  private resolveLooseBall(): MatchLogEntry {
    const ball = this.state.ball
    const contested =
      ball.secondContact &&
      this.state.teams.every((t) => t.players.some((p) => p.onPitch && distance(p, ball) <= this.kernel.reachOf(p)))
    const candidates = this.kernel.looseBallContestants(this.state.teams, ball, () => this.resultRng.float(),contested)
    if (candidates.length === 0) {
      let nearest: MatchPlayerState | null = null
      let best = Infinity
      for (const team of this.state.teams) {
        for (const player of team.players) {
          if (!player.onPitch) continue
          const dist = distance(player, ball)
          if (dist < best) {
            best = dist
            nearest = player
          }
        }
      }
      // 没人够得着：球就留在落点，下一步由两队最近的球员跑过去抢（chaseLooseBall）。
      const entry = this.log('info', 'none', '球落在无人区，双方开始追抢。', {})
      if (!this.continuous) this.advanceClock(1.2)
      return entry
    }
    const total = totalWeight(candidates)
    const roll = this.resultRng.float() * total
    const winner = pickByWeight(candidates, roll)
    const probabilities: Record<string, number> = {}
    for (const item of candidates.slice(0, 4)) probabilities[item.player.name] = round(item.weight / total)
    this.state.ball = { x: winner.player.x, y: winner.player.y, ownerId: winner.player.id, justReceived: true }
    this.state.possession = winner.player.side
    if (ball.secondContact && candidates.some((c) => c.player.side !== winner.player.side)) play.count(winner.player, 'second-contact')
    if (ball.rebound?.side === winner.player.side && ball.rebound.shooter !== winner.player.id)
      this.state.ball.imprintWindow = play.windowFor(winner.player, 'box-rebound', ball.rebound.at)
    const entry = this.log('contest', winner.player.side, `${winner.player.name} 在二点球争夺中把球控制下来。`, {
      playerId: winner.player.id,
      probabilities,
      roll: round(roll / total),
    })
    if (this.continuous) this.advancePlayerMinutes(2)
    if (!this.continuous) this.advanceClock(2)
    return entry
  }

  private executeSetPiece(): MatchLogEntry | null {
    const sp = this.state.pendingSetPiece
    if (!sp) return null
    this.state.pendingSetPiece = null
    this.state.phase = 'open'
    const team = this.getTeam(sp.teamSide)
    const opp = this.getOpponent(sp.teamSide)
    this.state.possession = sp.teamSide
    let time = this.legacyRules ? 10 : 6
    let entry: MatchLogEntry | null = null
    if (sp.type === 'kickoff') {
      const taker = this.pickTaker(team, 'pass', sp.x, sp.y)
      if (!taker) return this.log('info', sp.teamSide, '开球球员没有到位。', {})
      this.state.ball = { x: PITCH_LENGTH / 2, y: GOAL_Y, ownerId: taker.id, justReceived: false }
      this.log('kickoff', sp.teamSide, `${team.name} 开球。`, {})
      const target = this.pickSafeOutlet(team, taker)
      if (!target) return this.log('info', sp.teamSide, '没有可接应的队友，开球被迫向前。', {})
      const choice: ActionChoice = {
        kind: 'pass',
        type: 'short',
        targetId: target.id,
        point: { x: target.x, y: target.y },
        label: '开球短传',
        estimatedP: 0.9,
        successValue: 0,
        failureValue: 0,
        estimatedTime: 4,
      }
      this.moveAll(team, opp, taker, choice, time)
      entry = this.resolvePass(team, opp, taker, choice)
    } else if (sp.type === 'throw_in') {
      const taker = this.pickTaker(team, 'pass', sp.x, sp.y)
      if (taker) {
        this.moveRunnerToward(taker, clamp(sp.x, 2, PITCH_LENGTH - 2), clamp(sp.y, 1.5, PITCH_WIDTH - 1.5), time)
        this.state.ball = { x: taker.x, y: taker.y, ownerId: taker.id, justReceived: false }
        const target = this.pickSafeOutlet(team, taker)
        this.log('setpiece', sp.teamSide, `${team.name} 掷界外球。`, {})
        if (target) {
          const choice: ActionChoice = { kind: 'pass', type: 'short', targetId: target.id, point: target, label: '界外球', estimatedP: 0.85, successValue: 0, failureValue: 0, estimatedTime: 2 }
          this.moveAll(team, opp, taker, choice, time)
          entry = this.resolvePass(team, opp, taker, choice)
        }
      }
      time = this.legacyRules ? 8 : 5
    } else if (sp.type === 'goal_kick') {
      const gk = this.teamGoalkeeper(team)
      if (gk) {
        this.moveRunnerToward(gk, ownGoalXOf(team.side) + dirOf(team.side) * 6, GOAL_Y, time)
        this.state.ball = { x: gk.x, y: gk.y, ownerId: gk.id, justReceived: false }
        const target = this.pickSafeOutlet(team, gk)
        this.log('setpiece', sp.teamSide, `${gk.name} 开球门球。`, { playerId: gk.id })
        if (target) {
          const type = opp.tactics.press === 'high' ? 'long' : 'short'
          const choice: ActionChoice = { kind: 'pass', type, targetId: target.id, point: target, label: '球门球', estimatedP: 0.85, successValue: 0, failureValue: 0, estimatedTime: type === 'short' ? 4 : 6 }
          this.moveAll(team, opp, gk, { ...choice, goalKick: true }, time)
          entry = this.resolvePass(team, opp, gk, choice)
        }
      }
      time = this.legacyRules ? 10 : 6
    } else if (sp.type === 'corner') {
      const plan = team.setPiecePlan?.corners
      const routineData = this.routineFor(team, sp, 'corner')
      const short = routineData ? routineData.preview.delivery === 'short' : plan?.delivery === 'short'
      const taker = this.routineTaker(team, routineData) ?? this.plannedTaker(team, plan?.takerId) ?? this.pickTaker(team, short ? 'pass' : 'cross', sp.x, sp.y)
      if (taker) {
        this.moveRunnerToward(taker, sp.x, sp.y, time)
        this.state.ball = { x: sp.x, y: sp.y, ownerId: taker.id, justReceived: false }
        if (short) {
          // 短角配合：放弃一次传中，一脚短交重新组织。
          const plannedShort = routineData?.preview.shortReceiverId
            ? team.players.find(p => p.onPitch && p.id !== taker.id && p.sourceId === routineData.preview.shortReceiverId)
            : undefined
          const target = plannedShort ?? this.nearestTeammate(team, taker)
          this.log('setpiece', sp.teamSide, `${taker.name} 按部署短传开出角球。`, { playerId: taker.id })
          if (target) {
            const choice: ActionChoice = { kind: 'pass', type: 'short', targetId: target.id, point: target, label: '短角配合', estimatedP: 0.85, successValue: 0, failureValue: 0, estimatedTime: 2 }
            this.moveAll(team, opp, taker, choice, time)
            entry = this.resolvePass(team, opp, taker, choice)
          }
        } else {
          this.prepareCorner(team, opp, sp, time, 'corner')
          const note = cornerDeliveryNote(this.routineTarget(routineData) ?? plan?.delivery)
          this.log('setpiece', sp.teamSide, note ? `${taker.name} 按部署把角球发向${note}。` : `${taker.name} 主罚角球。`, { playerId: taker.id })
          // 批量路径没有球路帧，这里用同一个受风落点函数，保证和直播/回放一致。
          const landing = this.crossLanding({ x: sp.x, y: sp.y }, this.setPieceDeliveryPoint(team, sp, this.routineTarget(routineData) ?? plan?.delivery), team.weatherStage, !!team.weatherHomeAdvantage).to
          this.state.ball = { x: landing.x, y: landing.y, ownerId: null, justReceived: false }
          entry = this.resolveAerial(team, opp, landing, team.side, true, taker)
        }
      }
      time = this.legacyRules ? 12 : 7
    } else if (sp.type === 'free_kick') {
      const fk = team.setPiecePlan?.freeKicks
      const routineData = this.routineFor(team, sp, 'fk')
      const distToGoal = distance(sp, { x: goalXOf(team.side), y: GOAL_Y })
      const autoDirect = distToGoal < (this.legacyRules ? 30 : FREE_KICK_SHOT_RANGE) && Math.abs(sp.y - GOAL_Y) < 22
      const routineDelivery = routineData?.preview.delivery
      const allowDeepCross = routineData?.routine.kind === 'deep_fk'
        && (routineDelivery === 'inswing' || routineDelivery === 'outswing' || routineData.deployment.target !== 'auto')
      const inCrossRange = !this.legacyRules && distToGoal < (allowDeepCross ? 68 : FREE_KICK_DELIVERY_RANGE)
      const mode: 'shot' | 'cross' | 'pass' = routineData
        ? routineDelivery === 'short' ? 'pass' : (routineDelivery === 'shot' || routineDelivery === 'auto') && autoDirect ? 'shot' : inCrossRange ? 'cross' : 'pass'
        : fk?.preference === 'pass'
          ? 'pass'
          : fk?.preference === 'cross'
            ? (inCrossRange ? 'cross' : 'pass')
            : autoDirect
              ? 'shot'
              : inCrossRange
                ? 'cross'
                : 'pass'
      // 后场的任意球就近开出，不用把别的位置的人叫过来。
      const preferredId = mode === 'shot'
        ? fk?.directTakerId ?? fk?.deliveryTakerId
        : fk?.deliveryTakerId ?? fk?.directTakerId
      const taker = this.routineTaker(team, routineData) ?? this.plannedTaker(team, preferredId)
        ?? (this.legacyRules || mode !== 'pass'
          ? this.pickTaker(team, mode === 'shot' ? 'shoot' : mode === 'cross' ? 'cross' : 'pass', sp.x, sp.y, true)
          : this.nearestOutfielder(team, sp))
      if (taker) {
        this.moveRunnerToward(taker, sp.x, sp.y, time)
        if (mode === 'cross' || team.setPieceRoutines || opp.setPieceRoutines) this.prepareCorner(team, opp, { ...sp }, time, 'fk')
        this.state.ball = { x: sp.x, y: sp.y, ownerId: taker.id, justReceived: false }
        this.log('setpiece', sp.teamSide, `${team.name} 获得任意球，${taker.name} 站在球前。`, { playerId: taker.id })
        const directChoice: ActionChoice = { kind: 'shoot', point: { x: goalXOf(team.side), y: GOAL_Y }, label: '任意球直接射门', estimatedP: 0.3, successValue: 1, failureValue: 0, estimatedTime: time }
        if (mode === 'shot') {
          this.moveAll(team, opp, taker, directChoice, time)
          entry = this.resolveShot(taker, team, opp, { point: sp, header: false, penalty: false, freeKick: true })
        } else if (mode === 'cross') {
          this.moveAll(team, opp, taker, { ...directChoice, label: '任意球传中' }, time)
          const point = this.setPieceDeliveryPoint(team, sp, this.routineTarget(routineData) ?? fk?.crossTarget)
          entry = this.deliverFreeKick(team, opp, taker, this.crossLanding(sp, point, team.weatherStage, !!team.weatherHomeAdvantage).to)
        } else {
          const plannedShort = routineDelivery === 'short' && routineData?.preview.shortReceiverId
            ? team.players.find(p => p.onPitch && p.id !== taker.id && p.sourceId === routineData.preview.shortReceiverId)
            : undefined
          const target = plannedShort ?? this.pickSafeOutlet(team, taker)
          if (target) {
            const choice: ActionChoice = { kind: 'pass', type: 'short', targetId: target.id, point: target, label: '任意球', estimatedP: 0.85, successValue: 0, failureValue: 0, estimatedTime: 2 }
            this.moveAll(team, opp, taker, choice, time)
            entry = this.resolvePass(team, opp, taker, choice)
          }
        }
      }
      time = this.legacyRules ? 12 : 7
    } else if (sp.type === 'penalty') {
      const taker = this.plannedTaker(team, effectivePenaltyPlan(team)?.takerId) ?? this.pickTaker(team, 'shoot', sp.x, sp.y)
      if (taker) {
        this.moveRunnerToward(taker, goalXOf(team.side) - dirOf(team.side) * 12, GOAL_Y, time)
        const gk = this.teamGoalkeeper(opp)
        if (gk) this.moveRunnerToward(gk, goalXOf(team.side) - dirOf(team.side) * 0.8, GOAL_Y, time)
        this.state.ball = { x: taker.x, y: taker.y, ownerId: taker.id, justReceived: false }
        this.log('penalty', sp.teamSide, `${taker.name} 主罚点球。`, { playerId: taker.id })
        const spot: ActionChoice = { kind: 'shoot', point: { x: goalXOf(team.side), y: GOAL_Y }, label: '点球', estimatedP: 0.9, successValue: 1, failureValue: 0, estimatedTime: time }
        this.moveAll(team, opp, taker, spot, time)
        entry = this.resolveShot(taker, team, opp, { point: taker, header: false, penalty: true, freeKick: false })
      }
      time = this.legacyRules ? 10 : 6
    }
    const elapsed = this.advanceClock(time)
    this.addPossessionTime(sp.teamSide, elapsed)
    this.advancePlayerMinutes(elapsed)
    if (this.state.pendingSetPiece) this.state.phase = 'setpiece'
    return entry
  }

  /** 前场任意球传中到禁区：先看球能不能传到位，到位了就和角球一样争顶。 */
  private deliverFreeKick(team: MatchTeamState, opp: MatchTeamState, taker: MatchPlayerState, spot?: { x: number; y: number }): MatchLogEntry | null {
    const point = spot ?? { x: goalXOf(team.side) - dirOf(team.side) * 8, y: GOAL_Y }
    const p = this.kernel.freeKickDeliveryChance(taker, point)
    const roll = this.resultRng.float()
    taker.stats.passes++
    taker.stats.touches++
    this.statsOf(team).passes++
    if (roll >= p) {
      const clearer = this.nearestOpponent(opp, point)
      this.state.ball = { x: clearer?.x ?? point.x, y: clearer?.y ?? point.y, ownerId: clearer?.id ?? null, justReceived: true }
      this.state.possession = clearer ? opp.side : null
      return this.log('pass', team.side, `${taker.name} 的任意球传中质量不高，${clearer ? `被 ${clearer.name} 解围` : '没有人碰到'}。`, {
        playerId: taker.id, probabilities: { success: round(p), fail: round(1 - p) }, roll: round(roll),
      })
    }
    taker.stats.passesCompleted++
    this.statsOf(team).passesCompleted++
    this.state.ball = { x: point.x, y: point.y, ownerId: null, justReceived: false }
    this.log('pass', team.side, `${taker.name} 把任意球传入禁区。`, { playerId: taker.id, probabilities: { success: round(p), fail: round(1 - p) }, roll: round(roll) })
    return this.resolveAerial(team, opp, point, team.side, true, taker)
  }

  /**
   * 被贴身防守时，防守球员可能直接犯规：宁可送一个任意球，也不让对手舒服地射门或直塞。
   * 这是任意球的主要来源。禁区内不敢动手，门将既不会冲出来拉人，也不会被拉。
   * 用派生随机数判定，不犯规时不影响比赛主随机流。
   */
  private maybeTacticalFoul(opp: MatchTeamState, carrier: MatchPlayerState): MatchLogEntry | null {
    // 追 vs 补：只有被指定上抢的压迫者才会在贴身时伸脚战术犯规；
    // 补位/回收的防守者不会在身旁盲目放铲，避免“谁离得近谁背锅”。
    const presserId = this.pickPresser(opp, carrier)
    if (!presserId) return null
    const chaser = this.playerById(presserId)
    if (!chaser || distance(chaser, carrier) > 5) return null
    const odds = this.kernel.tacticalFoulOdds(carrier, opp)
    if (!odds || odds.defender.id !== presserId) return null
    const { defender, chance } = odds
    if (!derivedRng(this.state.seed, 'tactical-foul', this.state.step, carrier.id).chance(chance)) return null
    this.statsOf(opp).fouls++
    const card = this.book(opp, defender, odds.yellow, odds.red)
    this.setPendingSetPiece('free_kick', carrier.side, carrier.x, carrier.y, `${defender.name} 对 ${carrier.name} 犯规`)
    return this.log('foul', defender.side, `${defender.name} 放倒 ${carrier.name}，判罚任意球${card === 'red' ? '；红牌罚下' : card === 'yellow' ? '；黄牌' : ''}。`, {
      playerId: defender.id,
      probabilities: { foul: round(chance) },
      ...(card ? { card } : {}),
    })
  }

  private prepareCorner(team: MatchTeamState, opp: MatchTeamState, sp: SetPieceState, time = 6, type: 'corner' | 'fk' = 'corner'): void {
    const attacking = team.players
      .filter((player) => player.onPitch && player.position !== 'GK')
      .sort((a, b) => b.attrs.heading - a.attrs.heading)
    const defenders = opp.players
      .filter((player) => player.onPitch && player.position !== 'GK')
      .sort((a, b) => b.attrs.heading - a.attrs.heading)
    const gx = goalXOf(team.side)
    const dir = dirOf(team.side)
    const defDir = dirOf(opp.side)
    const routineData = this.routineFor(team, sp, type)
    const defenseData = this.routineFor(opp, sp, type, 'defend')
    if (routineData) {
      const bySource = new Map(team.players.filter(player => player.onPitch).map(player => [player.sourceId, player]))
      for (const assignment of routineData.preview.assignments) {
        const player = bySource.get(assignment.playerId)
        if (!player || player.sourceId === routineData.preview.takerId) continue
        this.moveRunnerToward(
          player,
          clamp((dir > 0 ? assignment.anchor.x : 1 - assignment.anchor.x) * PITCH_LENGTH, 3, PITCH_LENGTH - 3),
          clamp((dir > 0 ? assignment.anchor.y : 1 - assignment.anchor.y) * PITCH_WIDTH, 2, PITCH_WIDTH - 2),
          time,
        )
      }
    } else {
      // 定位球站位也靠跑：6–7 秒够从附近跑到禁区，不再把人瞬移进禁区。
      attacking.slice(0, 3).forEach((player, index) => {
        this.moveRunnerToward(player, clamp(gx - dir * (7 + index * 2), 4, PITCH_LENGTH - 4), clamp(GOAL_Y + (index - 1) * 7, 20, 44), time)
      })
    }
    if (defenseData) {
      const defBySource = new Map(opp.players.filter(player => player.onPitch).map(player => [player.sourceId, player]))
      for (const assignment of defenseData.preview.assignments) {
        const player = defBySource.get(assignment.playerId)
        if (!player) continue
        this.moveRunnerToward(
          player,
          clamp((defDir > 0 ? assignment.anchor.x : 1 - assignment.anchor.x) * PITCH_LENGTH, 3, PITCH_LENGTH - 3),
          clamp((dir > 0 ? assignment.anchor.y : 1 - assignment.anchor.y) * PITCH_WIDTH, 2, PITCH_WIDTH - 2),
          time,
        )
      }
    } else {
      defenders.slice(0, 4).forEach((player, index) => {
        this.moveRunnerToward(player, clamp(gx - dir * (3 + index * 1.5), 3, PITCH_LENGTH - 3), clamp(GOAL_Y + (index - 1.5) * 6, 22, 42), time)
      })
    }
    const gk = this.teamGoalkeeper(opp)
    if (gk) this.moveRunnerToward(gk, gx - dir * 1, GOAL_Y, time)
    if (type === 'corner') {
      sp.x = gx - dir * 1.5
      sp.y = sp.y < GOAL_Y ? 2 : PITCH_WIDTH - 2
    }
  }

  private pickTaker(team: MatchTeamState, mode: 'pass' | 'cross' | 'shoot', x: number, y: number, freeKick = false): MatchPlayerState | null {
    const players = team.players.filter((player) => player.onPitch && player.position !== 'GK')
    if (players.length === 0) return null
    const scored = players.map((player) => {
      let score = mode === 'shoot' ? player.attrs.shooting * 0.6 + player.attrs.composure * 0.4 : player.attrs.passing * 0.7 + player.attrs.vision * 0.3
      if (mode === 'cross') score += player.attrs.passing * 0.2
      score -= distance(player, { x, y }) * 0.2
      // 带任意球特性或技能的人优先主罚，否则特性/技能可能一直用不上。
      if (freeKick) {
        const trait = starTraitOf(player.traitId)
        if ((mode === 'shoot' && trait?.kind === 'shot' && trait.scope === 'freeKick') || (mode === 'cross' && trait?.kind === 'pass' && trait.scope === 'freeKick')) score += 3000
        if (mode === 'shoot' && (player.skills.includes('lg_knuckleball') || player.skills.includes('sh_free_kick'))) score += 2500
        if (mode === 'cross' && (player.skills.includes('lg_set_piece_iq') || player.skills.includes('sh_dead_ball'))) score += 2500
      }
      return { player, score }
    })
    scored.sort((a, b) => b.score - a.score)
    return scored[0]?.player ?? null
  }

  private nearestOutfielder(team: MatchTeamState, point: { x: number; y: number }): MatchPlayerState | null {
    let best: MatchPlayerState | null = null
    let bestDist = Infinity
    for (const player of team.players) {
      if (!player.onPitch || player.position === 'GK') continue
      const dist = distance(player, point)
      if (dist < bestDist) {
        bestDist = dist
        best = player
      }
    }
    return best
  }

  private routineSide(sp: { y: number }, attDir: number): RoutineSide {
    return (sp.y - GOAL_Y) * attDir < 0 ? 'left' : 'right'
  }

  private routineFor(team: MatchTeamState, sp: { x: number; y: number }, type: 'corner' | 'fk', phase: 'attack' | 'defend' = 'attack', autoTakerId?: string): { routine: Routine; deployment: RoutineDeployment; preview: ResolvedRoutine } | undefined {
    if (!team.setPieceRoutines) return undefined
    const attacking = phase === 'attack' ? team : this.getOpponent(team.side)
    const gx = goalXOf(attacking.side)
    const attDir = dirOf(attacking.side)
    const kind: RoutineKind = type === 'corner'
      ? 'corner'
      : freeKickKindFor(distance(sp, { x: gx, y: GOAL_Y }), Math.abs(sp.y - GOAL_Y), !this.legacyRules)
    const side = this.routineSide(sp, attDir)
    const routine = activeRoutineFor(team.setPieceRoutines, kind, phase, side)
    if (!routine) return undefined
    const candidates = team.players
      .filter(player => player.onPitch && player.position !== 'GK')
      .map(player => ({ id: player.sourceId, name: player.name, metrics: metricsForPlayer(player) }))
    const opponentCounterCount = phase === 'attack'
      ? this.getOpponent(team.side).players.filter(player => player.onPitch && player.position !== 'GK' && progressOf(player.side, player.x) > 0.5).length
      : Math.max(0, attacking.players.filter(player => player.onPitch && player.position !== 'GK' && progressOf(player.side, player.x) > 0.6).length - 4)
    const preview = resolveSetPieceDeployment(routine, candidates, {
      side,
      ...(phase === 'attack' ? { autoTakerId: autoTakerId ?? candidates[0]?.id } : {}),
      opponentCounterCount,
      shortReceiverAvailable: candidates.length > 1,
    })
    return { routine, deployment: routine.sides[side], preview }
  }

  private routineTaker(team: MatchTeamState, data: { deployment: RoutineDeployment } | undefined): MatchPlayerState | null {
    if (!data) return null
    for (const id of data.deployment.takerOrder) {
      const player = team.players.find(item => item.onPitch && item.sourceId === id && item.position !== 'GK')
      if (player) return player
    }
    return null
  }

  private routineTarget(data: { deployment: RoutineDeployment } | undefined): DeliveryTarget | undefined {
    if (!data) return undefined
    if (data.deployment.target === 'near') return 'near_post'
    if (data.deployment.target === 'far') return 'far_post'
    if (data.deployment.target === 'central') return 'penalty_spot'
    if (data.deployment.delivery === 'inswing') return 'near_post'
    if (data.deployment.delivery === 'outswing') return 'far_post'
    return undefined
  }

  /** 教练部署的定位球主罚人；不在场上 / 已换下 / 是门将时返回 null（调用方回退自动逻辑）。 */
  private plannedTaker(team: MatchTeamState, takerId: string | undefined): MatchPlayerState | null {
    return resolvePlannedTaker(
      team.players.filter((player) => player.onPitch),
      takerId,
      (player) => player.position === 'GK',
    ) ?? null
  }

  /**
   * 角球 / 任意球传中的落点。'auto' / 'short' / 缺省一律返回改动前的固定罚点区域，
   * 保证没有部署时逐位不变；其余按部署偏移。
   */
  private setPieceDeliveryPoint(
    team: MatchTeamState,
    sp: { x: number; y: number },
    target: CornerDelivery | FreeKickTarget | undefined,
  ): { x: number; y: number } {
    const gx = goalXOf(team.side)
    const dir = dirOf(team.side)
    const raw = target ?? 'auto'
    if (raw === 'auto' || raw === 'short') return { x: gx - dir * 8, y: GOAL_Y }
    return deliverySpotByTarget(raw, abstractDeliveryGeometry(gx, dir as 1 | -1, GOAL_Y, sp.y, 8, PITCH_WIDTH))
  }

  private nearestTeammate(team: MatchTeamState, taker: MatchPlayerState): MatchPlayerState | null {
    let best: MatchPlayerState | null = null
    let bestDist = Infinity
    for (const player of team.players) {
      if (!player.onPitch || player.id === taker.id || player.position === 'GK') continue
      const dist = distance(player, taker)
      if (dist < bestDist) {
        bestDist = dist
        best = player
      }
    }
    return best
  }

  private pickSafeOutlet(team: MatchTeamState, taker: MatchPlayerState): MatchPlayerState | null {
    const dir = dirOf(team.side)
    const players = team.players.filter((player) => player.onPitch && player.id !== taker.id)
    if (players.length === 0) return null
    const scored = players.map((player) => {
      const forward = (player.x - taker.x) * dir
      const dist = distance(player, taker)
      const nearest = this.nearestOpponent(this.getOpponent(team.side), player)
      const openness = nearest ? distance(nearest, player) : 5
      return { player, score: openness * 1.2 - dist * 0.25 - Math.max(0, forward - 10) * 0.4 }
    })
    scored.sort((a, b) => b.score - a.score)
    return scored[0]?.player ?? null
  }

  private awardCorner(side: MatchSide, x: number, y: number): void {
    this.state.stats[side].corners++
    this.setPendingSetPiece('corner', side, goalXOf(side) - dirOf(side) * 1.5, y < GOAL_Y ? 2 : PITCH_WIDTH - 2, '防守方将球挡出底线')
  }

  private setPendingSetPiece(type: SetPieceState['type'], teamSide: MatchSide, x: number, y: number, note?: string): void {
    delete this.state.recordKeyPass
    this.state.pendingSetPiece = {
      type,
      teamSide,
      x: clamp(x, 1, PITCH_LENGTH - 1),
      y: clamp(y, 1, PITCH_WIDTH - 1),
      note,
    }
    this.state.phase = 'setpiece'
    this.state.possession = teamSide
    if (!this.continuous) {
      this.state.ball = { x: clamp(x, 1, PITCH_LENGTH - 1), y: clamp(y, 1, PITCH_WIDTH - 1), ownerId: null, justReceived: false }
    }
  }

  private outcomeOut(side: MatchSide, point: { x: number; y: number }): SetPieceState['type'] {
    const dir = dirOf(side)
    if (point.y < 2 || point.y > PITCH_WIDTH - 2) {
      this.setPendingSetPiece('throw_in', opponentSide(side), point.x, point.y < 2 ? 1 : PITCH_WIDTH - 1, '球出边线')
      return 'throw_in'
    }
    if ((point.x - goalXOf(side)) * dir >= -1) {
      const def = opponentSide(side)
      this.setPendingSetPiece('goal_kick', def, ownGoalXOf(def) + dirOf(def) * 6, GOAL_Y, '球出底线')
      return 'goal_kick'
    }
    this.setPendingSetPiece('throw_in', opponentSide(side), point.x, clamp(point.y, 1, PITCH_WIDTH - 1), '球出边界')
    return 'throw_in'
  }

  private resetKickoffPositions(teamSide: MatchSide): void {
    delete this.state.recordKeyPass
    // 仅 step 中保留首次重置前的位置；构造/读档不会留下临时视觉状态。
    if (this.playbackStepActive && !this.playbackBeforeReset) this.playbackBeforeReset = capturePlaybackPose(this.state)
    const formationHome = FORMATIONS[this.state.teams[0].formationId]
    const formationAway = FORMATIONS[this.state.teams[1].formationId]
    for (const [index, team] of this.state.teams.entries()) {
      const formation = index === 0 ? formationHome : formationAway
      for (const player of team.players) {
        if (!player.onPitch) continue
        const slot = formation.slots.find((item) => item.id === player.slotId)
        if (!slot) continue
        const baseX = 8 + slot.x * 42
        const baseY = slot.y * PITCH_WIDTH
        player.x = team.side === 'home' ? baseX : PITCH_LENGTH - baseX
        player.y = team.side === 'home' ? baseY : PITCH_WIDTH - baseY
        player.motion = undefined
      }
    }
    this.state.ball = { x: PITCH_LENGTH / 2, y: GOAL_Y, ownerId: null, justReceived: false }
    this.state.pendingSetPiece = { type: 'kickoff', teamSide, x: PITCH_LENGTH / 2, y: GOAL_Y }
    this.state.phase = 'setpiece'
    this.state.possession = teamSide
  }

  private atomicPlayEnd(): number {
    return this.state.extraTimeHalf ? this.durationSeconds * (1 + this.state.extraTimeHalf / 6) : this.durationSeconds
  }

  private checkPeriod(): void {
    if (this.state.finished) return
    const halfLength = this.durationSeconds / 2
    const periodEnd = this.state.half === 1 ? halfLength : this.atomicPlayEnd()
    if (this.state.pendingSetPiece?.type === 'penalty' && this.state.clock >= periodEnd) {
      this.state.clock = periodEnd
      return
    }
    if (this.state.half === 1 && this.state.clock >= halfLength) {
      this.state.clock = halfLength
      this.state.half = 2
      this.applyConditioningHalftime()
      this.resetKickoffPositions('away')
      this.log('half', 'none', '上半场结束，双方交换半场。', {})
    } else if (this.state.half === 2 && this.state.clock >= periodEnd) {
      const tied = needsShootout(this.knockout, this.state.score, this.state.shootoutOffset)
      if (this.state.extraTimeVersion === 1 && !this.state.extraTimePlayed && tied) {
        this.state.extraTimePlayed = true
        this.state.extraTimeHalf = 1
        this.resetKickoffPositions('home')
        this.log('half', 'none', '常规时间结束，进入加时赛。', {})
      } else if (this.state.extraTimeHalf === 1) {
        this.state.extraTimeHalf = 2
        this.resetKickoffPositions('away')
        this.log('half', 'none', '加时上半场结束。', {})
      } else if (tied) this.startShootout()
      else this.finishMatch('全场结束。')
    }
  }

  private finishMatch(reason: string): void {
    if (this.state.finished) return
    this.state.clock = this.atomicPlayEnd()
    this.state.half = 2
    this.state.finished = true
    this.state.phase = 'finished'
    const shootoutText = this.state.shootout
      ? `点球大战 ${this.state.shootout.home} : ${this.state.shootout.away}。`
      : ''
    this.log('full', 'none', `${reason} ${shootoutText}比分 ${this.state.score.home} : ${this.state.score.away}。`, {})
  }

  private startShootout(): void {
    this.state.shootout = { home: 0, away: 0, attemptsHome: 0, attemptsAway: 0, current: 'home', suddenDeath: false, finished: false }
    this.state.phase = 'shootout'
    this.log('info', 'none', this.state.extraTimePlayed ? '加时赛结束，进入点球大战。' : this.state.shootoutOffset ? '两回合总比分战平，进入点球大战（不计客场进球）。' : '常规时间结束，双方战平，比赛进入点球大战。', {})
  }

  private advanceShootout(): void {
    const state = this.state.shootout!
    const side = state.current
    const team = this.getTeam(side)
    const gk = this.teamGoalkeeper(this.getOpponent(side))
    const takers = orderShootoutWithPlan(this.kernel.shootoutOrder(team), effectivePenaltyPlan(team)?.shootoutOrder)
    const index = side === 'home' ? state.attemptsHome : state.attemptsAway
    const taker = takers[index % takers.length]
    if (!taker) {
      state.finished = true
      this.finishMatch('点球大战结束。')
      return
    }
    const p = this.kernel.shootoutKickOdds(taker, gk)
    const roll = this.resultRng.float()
    const goal = roll < p
    if (goal) state[side]++
    if (side === 'home') state.attemptsHome++
    else state.attemptsAway++
    this.log('penalty', side, `${team.name} ${taker.name} 主罚${goal ? '命中' : '罚失'}（点球大战 ${state.home} : ${state.away}）。`, {
      playerId: taker.id, probabilities: { goal: round(p), miss: round(1 - p) }, roll: round(roll),
    })
    state.suddenDeath = state.attemptsHome >= 5 && state.attemptsAway >= 5
    const remainingHome = Math.max(0, 5 - state.attemptsHome)
    const remainingAway = Math.max(0, 5 - state.attemptsAway)
    state.finished = state.suddenDeath
      ? state.attemptsHome === state.attemptsAway && state.home !== state.away
      : state.home > state.away + remainingAway || state.away > state.home + remainingHome
    state.current = opponentSide(side)
    if (state.finished) this.finishMatch('点球大战结束。')
  }

  private advanceClock(seconds: number): number {
    const before = this.state.clock
    this.state.clock = Math.min(this.atomicPlayEnd(), before + seconds)
    this.advancePlanLoad(before)
    return this.state.extraTimeHalf ? this.state.clock - before : seconds
  }

  private advancePlanLoad(before: number): void {
    // The atomic clock may overshoot half-time until checkPeriod runs.
    const end = this.state.half === 1 ? this.durationSeconds / 2 : this.atomicPlayEnd()
    const elapsed = Math.min(end, this.state.clock) - before
    for (const team of this.state.teams) {
      if (team.planStaminaMul !== undefined) accumulatePlanLoad(team, team.planStaminaMul, elapsed)
    }
  }

  private advancePlayerMinutes(seconds: number): void {
    const displayMinutes = this.durationSeconds > 0 ? (seconds / this.durationSeconds) * 90 : 0
    for (const team of this.state.teams) {
      for (const player of team.players) {
        if (player.onPitch) {
          player.stats.onMinute ??= Math.max(0, this.state.clock - seconds) / this.durationSeconds * 90
          player.stats.minutes += displayMinutes
          player.stats.offMinute = Math.min(this.state.extraTimeHalf ? 90 + this.state.extraTimeHalf * 15 : this.state.half === 1 ? 45 : 90, this.state.clock / this.durationSeconds * 90)
        }
      }
    }
  }

  private addPossessionTime(side: MatchSide, seconds: number): void {
    if (seconds <= 0) return
    this.state.stats[side].possession += seconds
  }

  private addFailure(player: MatchPlayerState, reason: FailureReason, example: string): void {
    const aggregate = this.state.failures[reason]
    aggregate.count++
    if (aggregate.examples.length < 5) aggregate.examples.push(example)
    const perPlayer = this.state.playerFailures[player.id] ?? {}
    perPlayer[reason] = (perPlayer[reason] ?? 0) + 1
    this.state.playerFailures[player.id] = perPlayer
  }

  private recoveryDays(rng: Parameters<typeof injuryRecoveryDays>[0], player: MatchPlayerState, contact?: InjuryContactKind): number {
    return this.kernel.recoveryDays(rng, player, contact)
  }

  private markSkill(player: MatchPlayerState, skillId: SkillId, condition: boolean, applied: boolean): void {
    if (!player.skills.includes(skillId)) return
    const stat = this.state.skillStats.find((entry) => entry.playerId === player.id && entry.skillId === skillId && entry.side === player.side)
    if (!stat) return
    if (condition) stat.conditions++
    if (applied) stat.applied++
  }

  private log(
    type: MatchLogEntry['type'],
    team: MatchSide | 'none',
    text: string,
    extra: Partial<MatchLogEntry> = {},
  ): MatchLogEntry {
    const entry: MatchLogEntry = {
      seq: this.state.log.length + 1,
      clock: Math.floor(this.state.clock * 10) / 10,
      half: this.state.half,
      type,
      team,
      text,
      ...extra,
    }
    this.state.log.push(entry)
    commentLog(this.state, entry)
    return entry
  }

  private book(team: MatchTeamState, player: MatchPlayerState, yellowChance = this.legacyRules ? 0.17 : 0.13, redChance = 0.012): 'yellow' | 'red' | null {
    if (player.sentOff) return null
    const rng = derivedRng(this.state.seed, 'card', this.state.step, player.id)
    const odds = this.kernel.cardOdds(player, yellowChance, redChance)
    const straight = rng.chance(odds.straightRed)
    const yellow = straight ? false : rng.chance(odds.yellow)
    player.yellowCards += yellow ? 1 : 0
    const red = straight || player.yellowCards >= 2
    if (red) {
      player.stats.redCards = (player.stats.redCards ?? 0) + 1
      player.sentOff = true
      player.onPitch = false
      player.cameOff = true
      if (this.state.ball.ownerId === player.id) this.state.ball = { ...this.state.ball, ownerId: null, justReceived: false }
      this.statsOf(team).redCards++
      return 'red'
    }
    if (yellow) {
      player.stats.yellowCards = (player.stats.yellowCards ?? 0) + 1
      this.statsOf(team).yellowCards++
      return 'yellow'
    }
    return null
  }

  private maybeInjure(player: MatchPlayerState, contact?: InjuryContactKind): void {
    if (this.noInjuries || player.injured) return
    const { personId, risk } = this.kernel.injuryOdds(player, contact)
    const rng = derivedRng(this.state.seed, 'injury', this.state.step, player.id)
    if (rng.chance(risk)) {
      for (const team of this.state.teams) {
        for (const card of [...team.players, ...team.bench]) {
          if ((card.personId ?? card.sourceId) === personId) card.injured = true
        }
      }
      this.log('injury', player.side, `${player.name} 在身体接触中受伤。`, {
        playerId: player.id, injury: { personId, recoveryDays: this.recoveryDays(rng, player, contact) },
      })
    }
  }

  private applyAutoSubs(): void {
    for (const team of this.state.teams) {
      if (!team.autoSubs && !team.aiCoach) continue
      const myScore = team.side === 'home' ? this.state.score.home : this.state.score.away
      const oppScore = team.side === 'home' ? this.state.score.away : this.state.score.home
      const scoreDiff = myScore - oppScore
      if (team.autoSubs) {
        const offsetDiff = this.state.shootoutOffset
          ? (team.side === 'home'
              ? this.state.shootoutOffset.home - this.state.shootoutOffset.away
              : this.state.shootoutOffset.away - this.state.shootoutOffset.home)
          : 0
        executeTeamAutoSubs({
          team,
          clockSeconds: this.state.clock,
          durationSeconds: this.durationSeconds,
          scoreDiff: scoreDiff + offsetDiff,
          availableBench: () => this.availableBench(team.side),
          substitute: (outId, inId, reason) => this.substitute(outId, inId, team.side, this.state.clock, reason).ok,
        })
      }
      if (team.aiCoach) {
        executeAICoachSubs({
          team,
          clockSeconds: this.state.clock,
          durationSeconds: this.durationSeconds,
          scoreDiff,
          availableBench: () => this.availableBench(team.side),
          substitute: (outId, inId, reason) => this.substitute(outId, inId, team.side, this.state.clock, reason).ok,
        })
      }
    }
  }

  private applyMatchPlans(isKickoff: boolean): void {
    const minute = this.durationSeconds > 0 ? (this.state.clock / this.durationSeconds) * 90 : 0
    for (let idx = 0; idx < this.state.teams.length; idx++) {
      const team = this.state.teams[idx]
      const myScore = team.side === 'home' ? this.state.score.home : this.state.score.away
      const oppScore = team.side === 'home' ? this.state.score.away : this.state.score.home
      const scoreDiff = myScore - oppScore
      const offset = this.state.shootoutOffset
      const offsetDiff = offset ? (team.side === 'home' ? offset.home - offset.away : offset.away - offset.home) : 0
      // Locked Super AI plans only change instructions. Formation and substitution plans require PES.
      const rules = team.matchPlanRules
      if (!this.legacyRules && team.aiCoach && rules?.some(r => r.enabled) &&
          !rules.some(r => r.enabled && (r.action.tacticSlotId || r.action.linkedSub))) {
        const onPitch = team.players.filter(p => p.onPitch && !p.sentOff)
        const opp = this.state.teams[1 - idx]
        const result = evaluateCustomMatchPlanRules(rules, {
          minute, scoreDiff, effectiveDiff: scoreDiff + offsetDiff, isKickoff,
          ownOnPitch: onPitch.length,
          oppOnPitch: opp.players.filter(p => p.onPitch && !p.sentOff).length,
          avgStaminaPct: onPitch.length
            ? onPitch.reduce((sum, p) => sum + p.stamina / Math.max(1, p.maxStamina) * 100, 0) / onPitch.length
            : 100,
        }, team.planRuleState)
        team.planRuleState = result.nextState
        if (!result.changed) {
          team.planStaminaMul ??= derivePlanIntensity(team.mentality ?? 'balanced',
            team.instructions ?? instructionsFromLegacyTactics(team.tactics)).staminaMul
          continue
        }
        const rule = result.rule
        const resolved = resolveCustomRuleAction(team, rule)
        team.mentality = resolved.mentality
        team.instructions = resolved.instructions
        team.tactics = resolved.tactics
        team.planStaminaMul = resolved.staminaMul
        team.activePlanPhase = result.targetKey
        team.activeRuleName = rule?.name
        this.state.instructions.push({
          step: this.state.step, kind: 'tactic', autoReason: 'plan', side: team.side,
          mentality: team.mentality, tactics: { ...team.tactics }, formationId: team.formationId,
          ...(rule ? { planRuleName: rule.name } : {}),
        })
        const label = MATCH_MENTALITY_LABELS[team.mentality]
        const message = rule
          ? `触发赛前预案「${rule.name}」，心态转为${label}。`
          : `局势变化，恢复主战术（${label}）。`
        this.log('tactic', team.side, message, { clock: Math.floor(this.state.clock * 10) / 10 })
        continue
      }
      if (team.matchPlan && team.matchPlan !== 'standard') {
        const base = team.baseInstructions ?? instructionsFromLegacyTactics(team.baseTactics ?? team.tactics)
        team.baseInstructions = base
        const phase = evaluateMatchPlan(
          team.matchPlan,
          base,
          { minute, scoreDiff, effectiveDiff: scoreDiff + offsetDiff, knockout: this.knockout },
          team.baseTactics,
        )
        if (!phase || phase.phaseId === team.activePlanPhase) continue
        team.activePlanPhase = phase.phaseId
        team.instructions = phase.instructions
        team.tactics = { ...phase.tactics }
        if (!isKickoff || phase.phaseId !== 'base') {
          this.state.instructions.push({
            step: this.state.step,
            kind: 'tactic',
            autoReason: 'plan',
            side: team.side,
            mentality: team.mentality ?? 'balanced',
            tactics: { ...team.tactics },
          })
          this.log('tactic', team.side, phase.announcement, { clock: Math.floor(this.state.clock * 10) / 10 })
        }
        continue
      }
      if (team.aiCoach) {
        const base = team.baseInstructions ?? instructionsFromLegacyTactics(team.baseTactics ?? team.tactics)
        team.baseInstructions = base
        const aiPhase = evaluateAICoachTactics(team, this.state.teams[1 - idx], { minute, scoreDiff }, isKickoff)
        if (!aiPhase) continue
        team.aiCoachPhase = aiPhase.phaseId
        team.mentality = aiPhase.mentality
        team.instructions = aiPhase.instructions
        team.tactics = { ...aiPhase.tactics }
        if (aiPhase.announcement) {
          this.state.instructions.push({
            step: this.state.step,
            kind: 'tactic',
            autoReason: 'ai',
            side: team.side,
            mentality: aiPhase.mentality,
            tactics: { ...team.tactics },
          })
          this.log('tactic', team.side, aiPhase.announcement, { clock: Math.floor(this.state.clock * 10) / 10 })
        }
      }
    }
  }

  setTactics(mentality: MatchMentality, side: MatchSide = 'home', eventClock = this.state.clock): { ok: boolean; error?: string } {
    if (this.state.finished) return { ok: false, error: '比赛已经结束' }
    if (mentality !== 'attack' && mentality !== 'balanced' && mentality !== 'defend') return { ok: false, error: '无效的比赛心态' }
    const team = this.getTeam(side)
    team.mentality = mentality
    if (team.baseInstructions || team.instructions) {
      const base = team.baseInstructions ?? cloneInstructions(team.instructions!)
      team.baseInstructions = base
      const overlaid = applyMentalityOverlay(base, mentality)
      const tactics = legacyTacticsFromInstructions(overlaid)
      team.instructions = overlaid
      team.tactics = { ...tactics }
      this.state.instructions.push({ step: this.state.step, kind: 'tactic', mentality, tactics: { ...tactics } })
    } else {
      const tactics = MATCH_TACTICS[mentality]
      team.tactics = { ...tactics }
      this.state.instructions.push({ step: this.state.step, kind: 'tactic', mentality, tactics: { ...tactics } })
    }
    this.log('tactic', side, `教练调整战术：${MATCH_MENTALITY_LABELS[mentality]}。`, { clock: Math.floor(eventClock * 10) / 10 })
    this.syncRng()
    return { ok: true }
  }

  setAutoSubs(plan: AutoSubPlan, side: MatchSide = 'home', eventClock = this.state.clock): { ok: boolean; error?: string } {
    if (this.state.finished) return { ok: false, error: '比赛已经结束' }
    const team = this.getTeam(side)
    const errors = validateLiveAutoSubPlan(team, plan)
    if (errors.length) return { ok: false, error: errors[0] }
    team.autoSubs = structuredClone(plan)
    this.state.instructions.push({ step: this.state.step, kind: 'auto_subs', side, plan: structuredClone(plan) })
    this.log('tactic', side, '教练更新了比赛自动换人设置。', { clock: Math.floor(eventClock * 10) / 10 })
    this.syncRng()
    return { ok: true }
  }

  scheduleShouts(shouts: ScheduledMatchShout[]): void {
    this.state.scheduledShouts = normalizeScheduledShouts([...(this.state.scheduledShouts ?? []), ...shouts])
  }

  private applyAutoAIShouts(): void {
    const { teams, clock, score, log } = this.state
    for (const team of teams) {
      for (const player of team.players) {
        if (player.shoutState && clock >= player.shoutState.expiresAt) delete player.shoutState
      }
    }
    const schedule = this.state.scheduledShouts ?? []
    const applied = new Set(this.state.appliedShoutIds)
    for (const item of schedule) {
      if (item.atClock > Math.floor(clock)) break
      if (applied.has(item.id)) continue
      const team = this.getTeam(item.side)
      if (!item.auto || !reservesManualShout(schedule, applied, team, item.atClock, this.durationSeconds)) {
        this.shout(item.kind, item.side, item.targetPlayerId, item.atClock, !!item.auto, item.id)
      }
      applied.add(item.id)
      ;(this.state.appliedShoutIds ??= []).push(item.id)
    }
    for (const team of teams) {
      if (!team.aiCoach || !team.autoShout || reservesManualShout(schedule, applied, team, clock, this.durationSeconds)) continue
      const pick = pickAutoShout({ team, clock, durationSeconds: this.durationSeconds, score, log })
      if (pick) this.shout(pick.kind, team.side, pick.targetPlayerId, clock, true)
    }
  }

  shout(kind: ShoutKind, side: MatchSide = 'home', targetPlayerId?: string, eventClock = this.state.clock, auto = false, scheduledId?: string): { ok: true; record: MatchShoutRecord } | { ok: false; error: string } {
    if (this.state.finished) return { ok: false, error: '比赛已经结束' }
    if (!isShoutKind(kind)) return { ok: false, error: '无效的喊话类型' }
    const team = this.getTeam(side)
    const status = shoutStatusOf(team, eventClock, this.durationSeconds, { finished: this.state.finished })
    if (!status.canShout) return { ok: false, error: status.reason ?? '当前无法喊话' }
    const target = targetPlayerId ? resolveShoutTarget(team, targetPlayerId) : undefined
    if (targetPlayerId && !target) return { ok: false, error: '指定喊话的球员不在场上' }
    const { record, states } = evaluateShoutReactions({
      seed: this.state.seed,
      clock: eventClock,
      durationSeconds: this.durationSeconds,
      score: this.state.score,
      log: this.state.log,
      side,
      kind,
      team,
      targetPlayerId: target?.id,
      knockout: this.knockout,
      auto,
    })
    if (scheduledId) record.scheduledId = scheduledId
    for (const player of team.players) {
      const next = states.get(player.id)
      if (next) player.shoutState = next
    }
    team.shoutsUsed = (team.shoutsUsed ?? 0) + 1
    team.shoutCooldownUntil = eventClock + shoutCooldownSeconds(this.durationSeconds)
    ;(team.shoutHistory ??= []).push(record)
    this.state.instructions.push({ step: this.state.step, kind: 'shout', side, shoutKind: kind, ...(target ? { targetPlayerId: target.sourceId } : {}), ...(auto ? { autoReason: 'auto_shout' } : {}) })
    this.log('shout', side, record.dugoutFeedback, {
      clock: Math.floor(eventClock * 10) / 10,
      ...(target ? { playerId: target.id } : {}),
      shout: {
        kind,
        ...(record.targetPlayerId ? { targetPlayerId: record.targetPlayerId } : {}),
        ...(record.targetName ? { targetName: record.targetName } : {}),
        positiveCount: record.positiveCount,
        neutralCount: record.neutralCount,
        negativeCount: record.negativeCount,
        ...(record.legendCoach ? { legendCoach: record.legendCoach } : {}),
        reactions: record.reactions,
      },
    })
    this.syncRng()
    return { ok: true, record }
  }

  substitute(outId: string, inId: string, side: MatchSide = 'home', eventClock = this.state.clock, autoReason?: 'injury' | 'timed' | 'stamina' | 'tactical'): { ok: boolean; error?: string } {
    if (this.state.finished) return { ok: false, error: '比赛已经结束' }
    const team = this.getTeam(side)
    if (team.subsUsed >= MAX_SUBS) return { ok: false, error: `已经用完 ${MAX_SUBS} 次换人` }
    const outIndex = team.players.findIndex((player) => player.id === outId && player.onPitch)
    if (outIndex < 0) return { ok: false, error: '被换下的球员不在场上' }
    const inPlayer = team.bench.find((player) => player.id === inId && !player.cameOff && !player.onPitch)
    if (!inPlayer) return { ok: false, error: '替补球员不可用' }
    const out = team.players[outIndex]
    const role = ROLES[out.role]
    if (role.position !== out.position) return { ok: false, error: '职责与位置不匹配' }
    const incoming: MatchPlayerState = {
      ...inPlayer,
      role: out.role,
      slotId: out.slotId,
      position: out.position,
      detailedPosition: out.detailedPosition,
      ...(out.actionPreferences ? { actionPreferences: { ...out.actionPreferences } } : {}),
      x: out.x,
      y: out.y,
      stamina: inPlayer.stamina,
      onPitch: true,
      cameOff: false,
      subbedOn: true,
      stats: { ...inPlayer.stats, onMinute: this.state.clock / this.durationSeconds * 90, staminaLeft: Math.round(inPlayer.stamina / Math.max(1, inPlayer.maxStamina) * 100) },
    }
    const outgoing: MatchPlayerState = { ...out, onPitch: false, cameOff: true, stats: { ...out.stats, staminaLeft: Math.round((out.stamina / out.maxStamina) * 100) } }
    team.players[outIndex] = incoming
    if (this.state.ball.ownerId === out.id) {
      this.state.ball.ownerId = incoming.id
      delete this.state.ball.halfTurnReception
    }
    team.bench = team.bench.filter((player) => player.id !== inId)
    team.bench.push(outgoing)
    team.subsUsed++
    this.state.instructions.push({ step: this.state.step, kind: 'sub', side, outId, inId, ...(autoReason ? { autoReason } : {}) })
    const reason = autoReason ? `自动换人（${{ injury: '受伤', timed: '定时', stamina: '体力', tactical: '战术' }[autoReason]}）` : '换人'
    this.log('sub', side, `${reason}：${incoming.name} 换下 ${out.name}。`, { playerId: incoming.id, clock: Math.floor(eventClock * 10) / 10 })
    this.syncRng()
    return { ok: true }
  }

  availableBench(side: MatchSide = 'home'): MatchPlayerState[] {
    return this.getTeam(side).bench.filter((player) => !player.cameOff && !player.onPitch)
  }
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000
}

function emptyTeamStats() {
  return {
    possession: 0,
    passes: 0,
    passesCompleted: 0,
    shots: 0,
    shotsOnTarget: 0,
    goals: 0,
    interceptions: 0,
    tackles: 0,
    fouls: 0,
    corners: 0,
    xg: 0,
    distance: 0,
    yellowCards: 0,
    redCards: 0,
  }
}

export function normalizePossession(state: MatchState): void {
  const total = state.stats.home.possession + state.stats.away.possession
  if (total <= 0) return
  state.stats.home.possession = Math.round((state.stats.home.possession / total) * 1000) / 10
  state.stats.away.possession = Math.round((state.stats.away.possession / total) * 1000) / 10
}
