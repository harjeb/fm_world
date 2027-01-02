/**
 * PES2D 比赛内核的 TypeScript 版（docs/pes2d-migration-plan.md 阶段 2）。
 *
 * 来源：F:\FIFA_test\pes2d\sim.js（`finish-v3`）。移植时遵守的原则：
 *   1. **行为逐位一致**：同一份输入、同一个随机数序列，每一帧的球员和球的位置都与原版一致
 *      （scripts/pes-diff.ts 用原版做差分对照）。所以表达式的写法、遍历顺序、随机数抽取顺序都保持原样；
 *   2. 比赛状态是**纯数据**（见 spec.ts），可以 JSON 存档，读档后继续跑与不间断运行逐位一致；
 *   3. 随机数走注入的发生器（默认 PCG32，状态可取出），不再使用 Math.random；
 *   4. 场地和时长参数化（PitchSpec）：7 人制 60×40 米、整场 D 秒；战术距离乘 `K = L / 105`（计划 6.4）；
 *   5. 只修已确认的规则缺陷（计划 6.7）：出界归属写反两处、射正统计把打高的球算进去。
 *
 * 分层：
 *   1) 决策 Decision   每 0.15~0.45s 重新评估（含个人反应延迟）
 *   2) 目标 Target     阵型区域 + 战术滑杆 + 盯人 / 逼抢任务 -> 目标点
 *   3) 运动 Motion     加速度上限 / 最大速度 / 到达减速 / 分离力
 *   4) 球物理 Ball     滚动阻力、空气阻力、重力、弹跳、旋转
 *   5) 规则 Rules      出界、角球、球门球、越位、进球、半场
 *
 * 本阶段**不接结算内核**：传球、射门、抢断的成败仍由 pes2d 自己的几何与概率决定（自由运行）。阶段 3 才把接触点交给 resolution.ts。
 */
import * as imprint from '../match/imprint-play.ts'
import {
  conditioningHalftimeRecovery,
  conditioningHighPressRelief,
  conditioningLateFadeRelief,
  conditioningStaminaDrainScale,
  wingStaminaScale,
} from '../position-complex.ts'
import { derivedRng, PCG32 } from '../rng.ts'
import { PES_BALANCE } from './balance-tuning.ts'
import type { ContactModel, PassKind, PassVerdict, ShotRequest, ShotVerdict } from './contact.ts'
import { deliverySpotByTarget, effectivePenaltyPlan, matchesPlannedPlayerId, type DeliveryTarget } from './set-piece-plan.ts'
import {
  activeRoutineFor,
  freeKickKindFor,
  metricsForPhysicalPlayer,
  resolveSetPieceDeployment,
  type ResolvedRoutine,
  type Routine,
  type RoutineDeployment,
  type RoutineKind,
  type RoutinePhase,
  type RoutineSide,
} from '../set-piece-routines.ts'
import { MatchMetrics } from './metrics.ts'
import {
  DEFAULT_PARAMS,
  execution,
  INSTRUCTION_DIFFICULTY,
  triOf,
  type TacticalInstructionsV2,
  type TacticsParams,
} from './tactics.ts'
import {
  effectiveTemperatureMoveScale,
  effectiveTemperatureStaminaScale,
  effectiveWeatherReceptionScale,
  effectiveWeatherWindScale,
  isStandardMatchEnvironment,
  matchEnvironmentPhysics,
  playerEnvironmentStartScale,
  type MatchEnvironmentPhysics,
} from '../match/environment.ts'
import {
  DEFAULT_TACTICS,
  emptyStats,
  makePitch7,
  NATIVE_RULES,
  type Abilities,
  type BallMeta,
  type PesBall,
  type PesEvent,
  type PesEventType,
  type PesFrame,
  type PesMatchSnapshot,
  type PesOpenPlayState,
  type PesPhase,
  type PesPlayer,
  type PesRestart,
  type PesRole,
  type PesRules,
  type PesSetPiece,
  type PesTactics,
  type PesTeam,
  type PitchSpec,
  type RestartType,
  type RngState,
  type TeamIndex,
  type Vec2,
} from './spec.ts'

/** 任意球离球门多远（现有引擎的 100 长球场单位）以内直接射门 / 传中禁区，同 match/resolution.ts。 */
const FREE_KICK_SHOT_RANGE = 35
/** simV2 收紧直接任意球射门射程与偏心角度，29–50 米及边路任意球改走传中入禁区。 */
const FREE_KICK_SHOT_RANGE_V2 = 29
const FREE_KICK_SHOT_LATERAL_V2 = 15
const FREE_KICK_DELIVERY_RANGE = 50

/* ------------------------------ 工具 ------------------------------ */
const clamp = (v: number, a: number, b: number): number => (v < a ? a : v > b ? b : v)
const sourceIdOfRef = (ref: string): string => ref.includes(':') ? ref.slice(ref.indexOf(':') + 1) : ref
const clamp01 = (v: number): number => clamp(v, 0, 1)
const len = (x: number, y: number): number => Math.sqrt(x * x + y * y)
const dist = (a: Vec2, b: Vec2): number => {
  const dx = a.x - b.x
  const dy = a.y - b.y
  return Math.sqrt(dx * dx + dy * dy)
}
const dist2 = (a: Vec2, b: Vec2): number => {
  const dx = a.x - b.x
  const dy = a.y - b.y
  return dx * dx + dy * dy
}
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t
const norm = (x: number, y: number): Vec2 => {
  const l = Math.sqrt(x * x + y * y) || 1
  return { x: x / l, y: y / l }
}

type AirborneBall = Pick<PesBall, 'x' | 'y' | 'z' | 'vx' | 'vy' | 'vz' | 'spin'>

function crossLaunch(from: Vec2, target: Vec2): AirborneBall {
  const span = clamp(dist(from, target) / 15, 0.9, 1.9)
  return {
    x: from.x, y: from.y, z: 0.1,
    vx: (target.x - from.x) / span, vy: (target.y - from.y) / span, vz: 4.905 * span,
    spin: 0,
  }
}

function advanceAirVelocity(ball: AirborneBall, dt: number, windX: number, windY: number): void {
  ball.vz -= 9.81 * dt
  ball.z += ball.vz * dt
  if (ball.z <= 0) {
    ball.z = 0
    if (ball.vz < -1.6) {
      ball.vz = -ball.vz * 0.5
      ball.vx *= 0.85
      ball.vy *= 0.85
    } else ball.vz = 0
  }
  const drag = Math.exp(-0.05 * dt)
  ball.vx *= drag
  ball.vy *= drag
  if (windX !== 0) ball.vx += windX * dt
  if (windY !== 0) ball.vy += windY * dt
  if (Math.abs(ball.spin) > 0.05) {
    const speed = len(ball.vx, ball.vy) || 1
    const ax = -ball.vy / speed * ball.spin * 0.9
    const ay = ball.vx / speed * ball.spin * 0.9
    ball.vx += ax * dt
    ball.vy += ay * dt
    ball.spin *= Math.exp(-0.5 * dt)
  }
}

function segDist(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const vx = bx - ax
  const vy = by - ay
  const wx = px - ax
  const wy = py - ay
  const vv = vx * vx + vy * vy
  let t = vv > 1e-9 ? (wx * vx + wy * vy) / vv : 0
  t = clamp01(t)
  const dx = px - (ax + vx * t)
  const dy = py - (ay + vy * t)
  return Math.sqrt(dx * dx + dy * dy)
}

/* ------------------------------ 输入 ------------------------------ */
export interface PesPlayerInit {
  name: string
  role: string
  /** 阵型锚点：纵深 nx（0 = 本方球门线，1 = 对方球门线）、横向 ny（0 = 左，1 = 右） */
  nx: number
  ny: number
  /** 线位：0 后卫 ~ 1 前锋 */
  line: number
  abilities: Abilities
  /** 球衣号，默认队内序号 + 1 */
  num?: number
  /** 开场体力 0–1，默认 1（计划 4.4：由球员 condition 换算） */
  stamina?: number
  /** 调用方自己的球员 id，引擎原样带着不使用 */
  ref?: string
  /** 战术熟练度 0–1；缺省 1（只在新指令下生效）。 */
  familiarity?: number
  /** 锁阵时冻结的满意度执行效应；缺省 = 旧行为。 */
  satisfaction?: import('../satisfaction-effects.ts').SatisfactionMatchEffect
  /** 槽位 5 档个人行动偏好（缺省代表全 0 默认）。 */
  prefs?: import('../types.ts').SlotActionPreferences
}

export interface PesTeamInit {
  /** 第 0 个必须是门将 */
  players: PesPlayerInit[]
  tactics?: Partial<PesTactics>
  /** 定位球战术；缺省 = 旧自动逻辑（旧快照/旧调用方不需要改）。 */
  setPiecePlan?: import('./set-piece-plan.ts').SetPiecePlan
  /** 定位球 v2 方案；缺省时旧 plan 仍生效。 */
  setPieceRoutines?: import('../set-piece-routines.ts').SetPieceRoutines
  /** 俱乐部全天候训练基地阶段（1–25）；缺省时不做设施减免。 */
  weatherStage?: number
  /** 联赛/杯赛主队标记，启用 LV4+ 主场专属环境适应加深。 */
  weatherHomeAdvantage?: boolean
  /** S6 绿茵专项训练综合体各位置馆等级（0–20）。 */
  positionComplex?: Partial<Record<import('../types.ts').PositionFacilityId, number>>
}

/** 随机数发生器：状态要能取出来写进存档。PCG32 满足它。 */
export interface PesRng {
  float(): number
  toJSON(): RngState
}

export interface PesMatchInit {
  spec?: PitchSpec
  /** 比赛环境（风/场地/天气）；缺省 = 标准晴夜草皮。 */
  environment?: import('../match/environment.ts').MatchEnvironment
  /** 默认 PCG32 的种子；也可以直接给 `rng`（差分测试用） */
  seed?: number
  rng?: PesRng
  home: PesTeamInit
  away: PesTeamInit
  /** 录像帧率（每秒几帧），0 或不给 = 不录 */
  recordHz?: number
  /** 玩法规则开关；不给 = pes2d 原版行为 */
  rules?: Partial<PesRules>
  /** 接触点结算模型；不给 = pes2d 原版的几何结算 */
  contact?: ContactModel
  /** 打开战术实验埋点（默认关闭；只观察，不改行为、不消耗随机数） */
  metrics?: boolean
  /** 覆盖新指令的实验参数 */
  tacticsParams?: Partial<TacticsParams>
}

export interface PesRestoreOptions {
  /** 用存档里的随机数状态重建发生器；默认 PCG32 */
  rngFactory?: (state: RngState) => PesRng
  /** 已经按存档里的 `contact` 数据恢复好的结算模型 */
  contact?: ContactModel
}

interface FinishView {
  distance: number
  depth: number
  angle: number
  defenders: PesPlayer[]
  blockers: number
  keeperDistance: number
  clear: boolean
}

export interface BoxLaneView {
  bestFieldLane: number
  centerLane: number
  bestRayQuality: number
  bestFieldOpen: number
  bestGkOpen: number
  bestRayGkOpen: number
  openRays: number
  openGoal: boolean
  hasReasonableShot: boolean
  frontBlockers: number
  shotPress: number
  tackleUrgency: number
  chaseUrgency: number
  keeperDist: number
}

export interface BoxDecisionObservation {
  time: number
  ti: TeamIndex
  pid: number
  pos: Vec2
  dGoal: number
  inOppBox: boolean
  angle: number
  press: number
  shotPress: number
  blockers: number
  frontBlockers: number
  keeperDist: number
  centerClear: number
  bestFieldLane: number
  bestRayQuality: number
  hasNeutralLane: boolean
  isBreakaway: boolean
  isOpenGoal: boolean
  action: 'carry' | 'shoot' | 'pass' | 'cross' | 'clear'
  matePos?: Vec2
  mateInBox: boolean
  isBackpass: boolean
  passLeftBox: boolean
  isPingPong: boolean
  shootPref: number
}

type Choice =
  | { type: 'carry' | 'shoot' | 'clear'; score: number }
  | { type: 'pass'; score: number; mate: PesPlayer; target?: Vec2 }
  | { type: 'cross'; score: number; mate: PesPlayer; spot: Vec2 }

export class PesMatch {
  readonly spec: PitchSpec
  rules: PesRules
  /** 比赛环境（风/场地/天气）；undefined = 标准晴夜草皮，物理与旧版逐位一致。 */
  environment?: import('../match/environment.ts').MatchEnvironment
  contact: ContactModel | null = null
  rng: PesRng
  time = 0
  half: 1 | 2 = 1
  /** 加时上下半场；未设置即旧规则与普通比赛。 */
  extraPeriod?: 1 | 2
  phase: PesPhase = 'kickoff'
  kickoffTi: TeamIndex | -1 = -1
  ball: PesBall
  teams: [PesTeam, PesTeam]
  /** 全场球员，下标 = pid */
  players: PesPlayer[]
  restart: PesRestart | null = null
  setPiece: PesSetPiece | null = null
  events: PesEvent[] = []
  /** 战术实验埋点（默认 null）。 */
  metrics: MatchMetrics | null = null
  /** 只读禁区决策诊断观察器（默认 undefined，不进入存档、不消费随机数）。 */
  boxObserver?: (obs: BoxDecisionObservation) => void
  /** 新指令参数（只在有球队给 `instructions` 时生效）。 */
  tacticsParams: TacticsParams = DEFAULT_PARAMS
  /** 上一帧确认控球的队伍（新指令的攻防转换窗口）。 */
  private lastPoss: TeamIndex | null = null
  /** 新开实验比赛启用；旧快照缺少 tacticsState 时保留其原行为。 */
  private tacticalMechanics = false
  /** 仅新指令使用：区分重开球首脚与稳定开放比赛。 */
  private openPlay: PesOpenPlayState = { phase: 'restartPending', restartType: 'kickoff', team: null, taker: -1, candidate: null, controlledFor: 0 }
  private metricsClosed = false
  /** 录像帧（输出，不进存档） */
  frames: PesFrame[] = []
  recordHz = 0
  frameAcc = 0
  /** 缓存的常量物理参数与可复用工作区（不进存档，零 GC 分配）。 */
  private readonly envPhysics: MatchEnvironmentPhysics
  private readonly facingK: number
  private readonly scratchOutfield: PesPlayer[] = []
  private readonly scratchOpps: PesPlayer[] = []
  private readonly scratchNear: PesPlayer[] = []
  private readonly scratchPicked: PesPlayer[] = []
  private scratchPrevMarks = new Int16Array(16)
  private scratchPrevTasks = new Int16Array(64)
  private scratchClearTasks = new Int16Array(64)
  private scratchUsedStamp = new Uint32Array(64)
  private scratchMarkedStamp = new Uint32Array(64)
  private scratchOppStamp = new Uint32Array(64)
  private scratchScore = new Float64Array(64)
  private scratchStamp = 0

  private ensureScratch(): void {
    const need = this.players.length + 1
    if (need <= this.scratchPrevTasks.length) return
    const next = Math.max(need, this.scratchPrevTasks.length * 2)
    this.scratchPrevTasks = new Int16Array(next)
    this.scratchClearTasks = new Int16Array(next)
    this.scratchUsedStamp = new Uint32Array(next)
    this.scratchMarkedStamp = new Uint32Array(next)
    this.scratchOppStamp = new Uint32Array(next)
    this.scratchScore = new Float64Array(next)
    this.scratchStamp = 0
  }

  constructor(source: PesMatchInit | PesMatchSnapshot, options: PesRestoreOptions = {}) {
    if ('version' in source) {
      const snap = structuredClone(source)
      this.spec = snap.spec
      this.rules = snap.rules
      this.environment = snap.environment
      this.envPhysics = matchEnvironmentPhysics(this.environment)
      this.facingK = 1 - Math.exp(-10 * this.spec.DT)
      this.tacticalMechanics = !!snap.tacticsState
      this.tacticsParams = snap.tacticsState?.params ?? DEFAULT_PARAMS
      this.lastPoss = snap.tacticsState?.lastPoss ?? null
      if (snap.tacticsState) this.openPlay = snap.tacticsState.openPlay
      this.setPiece = snap.setPiece
      this.rng = (options.rngFactory ?? ((state: RngState) => PCG32.fromState(state.state, state.inc)))(snap.rng)
      this.time = snap.time
      this.half = snap.half
      this.extraPeriod = snap.extraPeriod
      this.phase = snap.phase
      this.kickoffTi = snap.kickoffTi
      this.ball = snap.ball
      this.teams = snap.teams
      this.players = [...snap.teams[0].players, ...snap.teams[0].offPlayers, ...snap.teams[1].players, ...snap.teams[1].offPlayers].sort((a, c) => a.pid - c.pid)
      this.ensureScratch()
      this.restart = snap.restart
      this.events = snap.events
      this.recordHz = snap.recordHz
      this.frameAcc = snap.frameAcc
      this.contact = options.contact ?? null
      this.contact?.attach(this)
      return
    }
    this.spec = source.spec ?? makePitch7()
    this.environment = source.environment
    this.envPhysics = matchEnvironmentPhysics(this.environment)
    this.facingK = 1 - Math.exp(-10 * this.spec.DT)
    this.tacticalMechanics = !!source.home.tactics?.instructions || !!source.away.tactics?.instructions
    this.rules = { ...NATIVE_RULES, ...source.rules }
    this.tacticsParams = { ...DEFAULT_PARAMS, ...source.tacticsParams }
    this.rng = source.rng ?? derivedRng(source.seed ?? 12345, 'pes-match')
    this.recordHz = source.recordHz ?? 0
    const home = this.buildTeam(source.home, 0, 'home', 1, 0)
    const away = this.buildTeam(source.away, 1, 'away', -1, home.players.length)
    this.teams = [home, away]
    this.players = [...home.players, ...away.players]
    this.ball = {
      x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, spin: 0,
      owner: -1, frozen: true, lastTouch: -1, meta: null,
      looseT: 0, saveCd: 0,
    }
    this.setupKickoff(home)
    this.contact = source.contact ?? null
    this.contact?.attach(this)
    if (source.metrics) this.metrics = new MatchMetrics(this)
  }

  private buildTeam(init: PesTeamInit, ti: TeamIndex, side: 'home' | 'away', dir: 1 | -1, base: number): PesTeam {
    const P = this.spec
    const team: PesTeam = {
      side,
      dir,
      tactics: { ...DEFAULT_TACTICS, ...init.tactics },
      score: 0,
      stats: emptyStats(),
      players: [],
      offPlayers: [],
      presser: -1,
      cover: -1,
      marks: init.players.map(() => -1),
      ...(init.setPiecePlan ? { setPiecePlan: structuredClone(init.setPiecePlan) } : {}),
      ...(init.setPieceRoutines ? { setPieceRoutines: structuredClone(init.setPieceRoutines) } : {}),
      ...(typeof init.weatherStage === 'number' && init.weatherStage > 0 ? { weatherStage: init.weatherStage } : {}),
      ...(side === 'home' && init.weatherHomeAdvantage ? { weatherHomeAdvantage: true } : {}),
      ...(init.positionComplex && Object.keys(init.positionComplex).length ? { positionComplex: { ...init.positionComplex } } : {}),
    }
    init.players.forEach((row, slot) => {
      const hx = (row.nx - 0.5) * P.L * dir
      const hy = (row.ny - 0.5) * P.W * dir
      team.players.push({
        pid: base + slot,
        ti,
        slot,
        name: row.name,
        ref: row.ref ?? '',
        role: row.role,
        num: Number.isFinite(row.num) ? (row.num as number) : slot + 1,
        hn: { x: row.nx, y: row.ny },
        line: row.line,
        ab: { ...row.abilities },
        pos: { x: hx, y: hy },
        vel: { x: 0, y: 0 },
        facing: { x: dir, y: 0 },
        target: { x: hx, y: hy },
        urgency: 0.3,
        stamina: row.stamina ?? 1,
        decideT: this.rng.float() * 0.2,
        stun: 0,
        noClaim: 0,
        tackleCd: 0,
        shotCd: 0,
        holdUntil: 0,
        mode: 'idle',
        runUntil: 0,
        runTarget: null,
        distance: 0,
        touches: 0,
        familiarity: row.familiarity,
        ...(row.satisfaction ? { satisfaction: { ...row.satisfaction } } : {}),
        ...(row.prefs ? { prefs: { ...row.prefs } } : {}),
      })
    })
    return team
  }

  /* ---------- 公共接口 ---------- */
  get finished(): boolean {
    return this.phase === 'end'
  }

  /** 在常规时间结束后续踢 30 分钟，保留球员、比分、体能与随机状态。 */
  startExtraTime(): void {
    if (this.phase !== 'end' || this.extraPeriod) throw new Error('不能开始加时')
    this.extraPeriod = 1
    this.half = 2
    this.setPiece = null
    this.setupKickoff(this.teams[1])
  }

  periodEnd(): number {
    return this.extraPeriod ? this.spec.HALF * (2 + this.extraPeriod / 3) : this.spec.HALF * this.half
  }

  /** 新指令实验状态需要额外保存；旧 v4 / 旧 P1 快照继续使用原路径。 */
  get usesTacticalMechanics(): boolean {
    return this.tacticalMechanics
  }

  /** 2D 运动与 AI 演进版本（simV2）；旧回放与原生 pes-diff 为 false。 */
  private get v2(): boolean {
    return !!this.rules.simV2
  }

  // Keep the geometry-only reference simulation on its original keeper decisions.
  private get keeperDistribution(): boolean {
    return this.v2 || this.contact !== null
  }

  /** 前场推进与反回传决策修复开关（旧快照与原生对照保持 false）。 */
  private get forwardProgression(): boolean {
    return this.v2 && this.rules.forwardProgression === true
  }

  /** Physics keeps stepping while the match clock waits for the restart animation. */
  get clockPaused(): boolean {
    if (this.phase === 'kickoff' || this.phase === 'restart') return true
    if (this.phase !== 'play' || !this.contact || this.rules.pauseSetPieceClock !== true) return false
    const b = this.ball
    if (this.v2 && this.setPiece?.type === 'fk' && this.setPiece.taker === b.owner && this.time <= this.setPiece.until) return true
    const meta = b.meta
    // End the pause at the first outcome, not during subsequent rebounds or open play.
    // The serialized flight age also bounds malformed/stalled shot animations.
    const shotAnimation = meta?.setPiece === true && (meta.type === 'shot' || meta.type === 'blocked' && meta.deflected === false)
    const deliveryAnimation = meta?.restartAnimation === 'fk' && !meta.aerialDone && (meta.type === 'pass' || meta.type === 'cross')
    return b.owner < 0 && !b.frozen && b.looseT < Math.max(8, this.spec.L / 8) && (shotAnimation || deliveryAnimation)
  }

  step(): void {
    if (this.phase === 'end' || this.phase === 'half' || this.phase === 'shootout') return
    const P = this.spec
    const dt = P.DT

    // Settled shots already emitted their verdict. At the whistle only finish
    // that flight: no decisions, tackles, claims or restarts may create play.
    if (this.contact && this.time >= this.periodEnd()) {
      this.time = this.periodEnd()
      this.finishHalfFlight()
      return
    }

    if (this.phase === 'kickoff' || this.phase === 'restart') this.updateRestart(dt)
    else if (!this.clockPaused) this.time += dt

    if (this.contact && this.time >= this.periodEnd()) {
      this.time = this.periodEnd()
      this.finishHalfFlight()
      return
    }

    // 新指令的上抢任务在本帧决策期间也可能因出球或死球失效。
    const checkShape = this.usesTacticalMechanics
    const shapeOwner = checkShape ? this.ball.owner : -2
    const shapeFrozen = checkShape ? this.ball.frozen : false
    const shapePoss = checkShape ? this.possessionTeam() : null
    this.updateShape()

    for (const t of this.teams) {
      for (const p of t.players) {
        p.decideT -= dt
        p.stun = Math.max(0, p.stun - dt)
        p.noClaim = Math.max(0, p.noClaim - dt)
        p.tackleCd = Math.max(0, p.tackleCd - dt)
        p.shotCd = Math.max(0, p.shotCd - dt)
        if (p.decideT <= 0 && p.stun <= 0) {
          this.metrics?.decide(p, this.time)
          this.decide(p)
          p.decideT = this.reactionTime(p)
        }
      }
    }

    this.updateBall(dt)
    if (checkShape && (shapeOwner !== this.ball.owner || shapeFrozen !== this.ball.frozen
      || shapePoss !== this.possessionTeam())) this.clearInstructionShape()
    for (const t of this.teams) for (const p of t.players) this.move(p, dt)
    this.tryTackles()
    if (this.ball.imprintWindow && this.contact?.gamePlayer?.(this.ball.owner)?.id !== this.ball.imprintWindow.owner)
      delete this.ball.imprintWindow
    if (this.ball.halfTurnReception && this.ball.owner !== this.ball.halfTurnReception.pid) delete this.ball.halfTurnReception
    this.resolvePossession()
    this.updateOpenPlay(dt)
    this.updateTransitions()
    this.checkRules()
    if (checkShape && (shapeOwner !== this.ball.owner || shapeFrozen !== this.ball.frozen
      || shapePoss !== this.possessionTeam())) this.clearInstructionShape()
    this.collect(dt)

    if (this.time >= this.periodEnd()) this.onHalfEnd()
    if ((this.phase as PesPhase) === 'end' && this.metrics && !this.metricsClosed) {
      this.metrics.finish(this)
      this.metricsClosed = true
    }
  }

  advance(seconds: number): void {
    const n = Math.max(1, Math.round(seconds / this.spec.DT))
    for (let i = 0; i < n; i++) this.step()
  }

  /** 跑到终场。 */
  run(): void {
    while (this.phase !== 'end') this.step()
  }

  /** 完整存档（纯数据，可直接 JSON.stringify）。录像帧不在里面。 */
  serialize(): PesMatchSnapshot {
    return structuredClone({
      version: 1 as const,
      spec: this.spec,
      rules: this.rules,
      ...(this.environment ? { environment: this.environment } : {}),
      rng: this.rng.toJSON(),
      time: this.time,
      half: this.half,
      ...(this.extraPeriod ? { extraPeriod: this.extraPeriod } : {}),
      phase: this.phase,
      kickoffTi: this.kickoffTi,
      ball: this.ball,
      teams: this.teams,
      restart: this.restart,
      setPiece: this.setPiece,
      events: this.events,
      recordHz: this.recordHz,
      frameAcc: this.frameAcc,
      ...(this.usesTacticalMechanics ? {
        tacticsState: { lastPoss: this.lastPoss, params: this.tacticsParams, openPlay: this.openPlay },
      } : {}),
      contact: this.contact ? this.contact.toJSON() : null,
    })
  }

  static restore(snapshot: PesMatchSnapshot, options: PesRestoreOptions = {}): PesMatch {
    return new PesMatch(snapshot, options)
  }

  /* ---------- 小工具 ---------- */
  other(team: PesTeam): PesTeam {
    return team === this.teams[0] ? this.teams[1] : this.teams[0]
  }

  private tiOf(team: PesTeam): TeamIndex {
    return team === this.teams[0] ? 0 : 1
  }

  /** 本方球门中心 / 对方球门中心 */
  private goalOf(t: PesTeam): Vec2 {
    return { x: -t.dir * this.spec.HL, y: 0 }
  }

  private oppGoalOf(t: PesTeam): Vec2 {
    return { x: t.dir * this.spec.HL, y: 0 }
  }

  private homeWorld(p: PesPlayer): Vec2 {
    const d = this.teams[p.ti].dir
    return { x: (p.hn.x - 0.5) * this.spec.L * d, y: (p.hn.y - 0.5) * this.spec.W * d }
  }

  private maxSpeed(p: PesPlayer): number {
    const base = 5.0 + p.ab.pace * 3.6 // 5.0 ~ 8.6 m/s
    // 场地（泥/沙/雪）让起步更吃力，场地适应技能按档位减免；低温再折减跑动极速（受全天候基地减免）。
    const team = this.teams[p.ti]
    const tempPace = effectiveTemperatureMoveScale(this.envPhysics.paceScale, team?.weatherStage, !!team?.weatherHomeAdvantage)
    const fadeRelief = conditioningLateFadeRelief(team?.positionComplex?.conditioning ?? 0)
    const staminaSpeed = fadeRelief > 0
      ? 1 - 0.22 * (1 - fadeRelief) * (1 - p.stamina)
      : 0.78 + 0.22 * p.stamina
    return base * staminaSpeed * this.environmentScale(p) * tempPace
  }

  /** 场地适应：环境起步惩罚 × 球员适应技能减免 × 俱乐部全天候基地 × 主场适应加深；标准草皮返回 1。 */
  private environmentScale(p: PesPlayer): number {
    const physics = this.envPhysics
    if (physics.playerStartScale >= 1 || !this.environment) return 1
    // 结算模型（PesSettlement）比 ContactModel 多出 gamePlayer；纯 pes2d 对照时没有它。
    const holder = (this.contact as { gamePlayer?: (pid: number) => import('../match/types.ts').MatchPlayerState } | null)
      ?.gamePlayer?.(p.pid) ?? null
    const team = this.teams[p.ti]
    return playerEnvironmentStartScale(physics.playerStartScale, this.environment.surface, holder, team?.weatherStage, !!team?.weatherHomeAdvantage)
  }

  /** 根据出球方所属球队的全天候训练基地与主场适应计算强风倍率（1 = 无设施减免）。 */
  private windScaleForBall(fromPid?: number): number {
    if (typeof fromPid !== 'number' || fromPid < 0) return 1
    const passer = this.players[fromPid]
    if (!passer) return 1
    const team = this.teams[passer.ti]
    return effectiveWeatherWindScale(team?.weatherStage, !!team?.weatherHomeAdvantage)
  }

  private maxAccel(p: PesPlayer): number {
    // simV2 拉开爆发力（acceleration+agility）梯度：高爆发起速/变向明显更快，低爆发重型球员起步更沉
    const base = this.v2 ? (2.8 + p.ab.accel * 5.6) : (3.5 + p.ab.accel * 4.5) // v1: 3.5~8.0, v2: 2.8~8.4 m/s²
    const team = this.teams[p.ti]
    const tempAccel = effectiveTemperatureMoveScale(this.envPhysics.accelScale, team?.weatherStage, !!team?.weatherHomeAdvantage)
    return base * tempAccel
  }

  private reactionTime(p: PesPlayer): number {
    const t = this.teams[p.ti]
    if (t.tactics.instructions) {
      const inPoss = this.possessionTeam() === t
      const rawTempo = inPoss ? this.tacticsParams.tempoValue[t.tactics.instructions.possession.tempo] : 0.5
      const effTempo = 0.5 + (rawTempo - 0.5) * execution(p.familiarity ?? 1, this.tacticsParams, INSTRUCTION_DIFFICULTY.tempo)
      const base = 0.25 - 0.08 * effTempo
      const techRead = this.rules.rebalanceV2
        ? 0.045 * (((p.ab.vision ?? 0.65) + (p.ab.control ?? 0.65)) * 0.5 - 0.65)
        : 0
      const skill = 0.13 * (1 - p.ab.positioning) - techRead
      return clamp(base + skill + this.rng.float() * 0.07, 0.09, 0.42)
    }
    const tempo = t.tactics.tempo
    const base = 0.26 - 0.1 * tempo
    const skill = 0.13 * (1 - p.ab.positioning)
    return clamp(base + skill + this.rng.float() * 0.07, 0.1, 0.45)
  }

  private event(type: PesEventType, ti: TeamIndex | -1, actors: number[] = [], xg?: number, meta?: Record<string, number | string | boolean>): void {
    const e: PesEvent = { t: this.time, type, ti, actors }
    if (xg !== undefined) e.xg = xg
    if (meta) e.meta = meta
    this.events.push(e)
    if (this.contact) this.contact.onEvent(this, e)
  }

  /** 球队的门将（红牌罚下后没有）。 */
  private keeperOf(t: PesTeam): PesPlayer | null {
    return t.players.find((q) => q.slot === 0) ?? null
  }

  /** 读取球员槽位的 5 档行动偏好并归一化到 [-1, +1]；缺省或 0 时严格返回 0。 */
  private pref(p: PesPlayer, key: import('../types.ts').PreferenceKey): number {
    const raw = p.prefs?.[key]
    return typeof raw === 'number' && raw >= -2 && raw <= 2 ? raw / 2 : 0
  }

  /** 点球点离球门线的距离（按禁区深度缩放，11 人制是 11 / 16.5）。 */
  private penaltySpotDepth(): number {
    return this.spec.PEN_D * (11 / 16.5)
  }

  /** `pos` 是否在 `def` 这支球队的禁区里。 */
  private inBoxOf(def: PesTeam, pos: Vec2): boolean {
    const P = this.spec
    return Math.abs(pos.x) > P.HL - P.PEN_D && Math.abs(pos.y) < P.PEN_W / 2 && (pos.x > 0) === (def.dir < 0)
  }

  /* ---------- 出牌 / 离场 / 换人 ---------- */
  private showCard(player: PesPlayer, card: 'yellow' | 'red', second: boolean): void {
    this.event('card', player.ti, [player.pid], undefined, { color: card, second })
    if (card === 'red') this.sendOff(player)
  }

  /** 红牌罚下：移出场上名单（保留在 offPlayers 里，事件里的 pid 永远查得到人）。 */
  private sendOff(player: PesPlayer): void {
    const t = this.teams[player.ti]
    const index = t.players.indexOf(player)
    if (index < 0) return
    t.players.splice(index, 1)
    t.offPlayers.push(player)
    const b = this.ball
    if (b.owner === player.pid) {
      b.owner = -1
      b.vx = player.vel.x
      b.vy = player.vel.y
      b.meta = { type: 'loose', from: player.pid }
      b.looseT = 0
    }
    if (this.restart && this.restart.taker === player.pid) this.restart.taker = -1
    if (this.openPlay.taker === player.pid) this.openPlay.taker = -1
    if (this.v2) {
      for (const team of this.teams) {
        delete team.markEvalAt
        delete team.legacyPressEvalAt
        delete team.legacyPressOwnerPid
      }
    }
    this.removeInstructionShapeReferences(player)
  }

  /**
   * 换人：新球员接替 `pid` 的位置（坐标、速度、朝向、目标、职责都继承），拿到一个新的 pid。
   * 被换下的球员移到 offPlayers。返回新球员。
   */
  substitute(pid: number, incoming: Pick<PesPlayerInit, 'name' | 'abilities' | 'stamina' | 'ref' | 'num' | 'familiarity' | 'satisfaction'>): PesPlayer {
    const out = this.players[pid]
    const t = this.teams[out.ti]
    const index = t.players.indexOf(out)
    if (index < 0) throw new Error(`球员 ${pid} 不在场上`)
    const hadInstructionTask = this.tacticalMechanics && !!t.tactics.instructions && this.instructionTaskCode(t, out) !== -1
    const nextFamiliarity = incoming.familiarity ?? (t.tactics.instructions ? this.teamFamiliarity(t) : out.familiarity)
    const inc: PesPlayer = {
      pid: this.players.length,
      ti: out.ti,
      slot: out.slot,
      name: incoming.name,
      ref: incoming.ref ?? '',
      role: out.role,
      num: Number.isFinite(incoming.num) ? (incoming.num as number) : out.num,
      hn: { ...out.hn },
      line: out.line,
      ab: { ...incoming.abilities },
      pos: { ...out.pos },
      vel: { ...out.vel },
      facing: { ...out.facing },
      target: { ...out.target },
      urgency: out.urgency,
      stamina: incoming.stamina ?? 1,
      decideT: out.decideT,
      stun: 0,
      noClaim: 0,
      tackleCd: 0,
      shotCd: 0,
      holdUntil: 0,
      mode: 'idle',
      runUntil: 0,
      runTarget: null,
      distance: 0,
      touches: 0,
      ...(nextFamiliarity !== undefined ? { familiarity: nextFamiliarity } : {}),
      ...(incoming.satisfaction ? { satisfaction: { ...incoming.satisfaction } } : {}),
      ...(out.prefs ? { prefs: { ...out.prefs } } : {}),
    }
    t.players[index] = inc
    t.offPlayers.push(out)
    this.players.push(inc)
    this.ensureScratch()
    const b = this.ball
    if (b.owner === out.pid) {
      b.owner = inc.pid
      delete b.halfTurnReception
    }
    if (b.meta?.from === out.pid && b.meta.touchlineLock) delete b.meta.touchlineLock
    // Live responsibilities follow the replacement; historical touches and event actors do not.
    if (b.meta?.intended === out.pid) {
      b.meta.intended = inc.pid
      delete b.meta.oneTouchLink
      delete b.meta.delivery
      delete b.meta.runTrace
    }
    if (b.meta?.icpt === out.pid) b.meta.icpt = inc.pid
    if (b.meta?.blocker === out.pid) b.meta.blocker = inc.pid
    if (this.restart && this.restart.taker === out.pid) this.restart.taker = inc.pid
    if (this.openPlay.taker === out.pid) this.openPlay.taker = inc.pid
    if (this.setPiece?.taker === out.pid) this.setPiece.taker = inc.pid
    if (this.v2) {
      for (const team of this.teams) {
        delete team.markEvalAt
        delete team.legacyPressEvalAt
        delete team.legacyPressOwnerPid
      }
    }
    this.removeInstructionShapeReferences(out)
    if (hadInstructionTask) this.refreshInstructionMovement(inc)
    this.event('sub', out.ti, [inc.pid, out.pid])
    return inc
  }

  /**
   * 赛中即时变阵：原地更新场上球员的站位锚点 `hn`、线位 `line` 与角色 `role`（保留 `slot` 序号与门将不变），
   * 并重置双方盯人与上抢缓存，使新阵型在下一物理帧立即生效且保持 2D 跑位连续平滑。
   */
  reconfigureFormation(
    ti: TeamIndex,
    updates: readonly { pid: number; role: PesRole; nx: number; ny: number; line: number; familiarity?: number; prefs?: import('../types.ts').SlotActionPreferences | null }[],
  ): void {
    const t = this.teams[ti]
    if (!t || !updates.length) return
    const byPid = new Map(t.players.map((p) => [p.pid, p]))
    for (const u of updates) {
      const p = byPid.get(u.pid)
      if (!p) continue
      const prevLine = p.line
      p.role = u.role
      p.hn = { x: u.nx, y: u.ny }
      p.line = u.line
      if (u.familiarity !== undefined) p.familiarity = u.familiarity
      if (u.prefs !== undefined) {
        if (u.prefs && Object.keys(u.prefs).length) p.prefs = { ...u.prefs }
        else delete p.prefs
      }
      // 线位发生明显调整（如前锋回撤或中场前提）时终止旧的前插冲刺目标，立即向新站位靠拢
      if (Math.abs(u.line - prevLine) > 0.18 && p.mode === 'run') {
        p.runTarget = null
        p.runUntil = 0
        p.mode = 'idle'
      }
    }
    for (const team of this.teams) {
      delete team.markEvalAt
      delete team.legacyPressEvalAt
      delete team.legacyPressOwnerPid
      delete team.pressEvalAt
      delete team.pressOwnerPid
    }
  }

  /** 动态更新场上球员的个人行动偏好（用于 AI 教练临场强攻阶段释放保守限制并支持恢复）。 */
  updatePlayerPrefs(
    ti: TeamIndex,
    updates: readonly { pid: number; prefs: import('../types.ts').SlotActionPreferences | null }[],
  ): void {
    const t = this.teams[ti]
    if (!t || !updates.length) return
    const byPid = new Map(t.players.map((p) => [p.pid, p]))
    for (const u of updates) {
      const p = byPid.get(u.pid)
      if (!p) continue
      if (u.prefs && Object.keys(u.prefs).length) p.prefs = { ...u.prefs }
      else delete p.prefs
    }
  }

  /**
   * 一次犯规的后续：犯规 / 出牌 / 受伤事件，然后开任意球或点球。
   * `victim` 是被犯规的持球人；禁区内犯规判点球（`rules.penalties` 打开时）。
   */
  private awardFoul(def: PesPlayer, victim: PesPlayer, v: { card: 'yellow' | 'red' | null; second: boolean; injured: number; recoveryDays: number; p: number }, tackleAttempt = false): void {
    const defTeam = this.teams[def.ti]
    defTeam.stats.fouls++
    const penalty = this.rules.penalties && this.inBoxOf(defTeam, victim.pos)
    this.event('foul', def.ti, [def.pid, victim.pid], undefined, { penalty, p: Math.round(v.p * 1000) / 1000, x: Math.round(victim.pos.x * 100) / 100, y: Math.round(victim.pos.y * 100) / 100, ...(tackleAttempt && this.contact?.recordsTackleAttempts ? { tackleAttempt: true } : {}) })
    if (v.card) this.showCard(def, v.card, v.second)
    if (v.injured >= 0) this.event('injury', this.players[v.injured].ti, [v.injured], undefined, { days: v.recoveryDays })
    if (penalty) {
      const spot = { x: -defTeam.dir * (this.spec.HL - this.penaltySpotDepth()), y: 0 }
      this.setRestart('penalty', spot, this.teams[victim.ti])
    } else {
      this.setRestart('fk', { x: victim.pos.x, y: victim.pos.y }, this.teams[victim.ti])
    }
  }

  /* ---------- 开球 / 死球 ---------- */
  private setupKickoff(team: PesTeam): void {
    this.kickoffTi = this.tiOf(team)
    this.setPiece = null
    const b = this.ball
    b.owner = -1
    delete b.imprintWindow
    b.frozen = true
    b.x = 0
    b.y = 0
    b.z = 0
    b.vx = b.vy = b.vz = 0
    b.meta = null
    b.looseT = 0
    delete b.halfTurnReception
    delete b.restartStart

    for (const t of this.teams) {
      for (const p of t.players) {
        const hw = this.homeWorld(p)
        p.pos.x = hw.x
        p.pos.y = hw.y
        p.vel.x = p.vel.y = 0
        p.target = { x: hw.x, y: hw.y }
        p.stun = 0
        p.mode = 'idle'
        p.runTarget = null
        p.runUntil = 0
        if (this.v2) {
          delete p.burstUntil
          delete p.slowUntil
          delete p.lastPasser
          delete p.lastPassAt
          delete p.boxCarryCount
        }
      }
      if (this.v2) {
        delete t.markEvalAt
        delete t.legacyPressEvalAt
        delete t.legacyPressOwnerPid
      }
    }
    // 开球时所有人必须在本方半场
    for (const t of this.teams) {
      for (const p of t.players) {
        if (p.pos.x * t.dir > -1.2) p.pos.x = -1.2 * t.dir
      }
    }
    const takers = team.players.filter((p) => p.role !== 'GK' && p.line > 0.3 && p.line < 0.7)
    const taker = takers[0] || team.players[Math.min(5, team.players.length - 1)]
    // 开球纵坐标按进攻方向镜像：旧快照缺省保持原来的主队侧常量。
    const symmetric = this.rules.symmetricKickoffTieBreak === true
    taker.pos.x = -team.dir * 1.1
    taker.pos.y = symmetric ? 0.5 * team.dir : 0.5
    if (this.v2) {
      // 给中圈开球配一名就近接应队友，开球后立即做短传回敲而不是单人带球
      const target = { x: -team.dir * 2.4, y: symmetric ? -2.2 * team.dir : -2.2 }
      const partner = team.players
        .filter((p) => p.role !== 'GK' && p !== taker)
        .sort((a, c) => dist2(a.pos, target) - dist2(c.pos, target))[0]
      if (partner) {
        partner.pos.x = -team.dir * 2.6
        partner.pos.y = symmetric ? -2.4 * team.dir : -2.4
        partner.target = { x: partner.pos.x, y: partner.pos.y }
      }
    }
    this.restart = { type: 'kickoff', ti: this.kickoffTi, t: 0, taker: taker.pid, x: 0, y: 0 }
    this.beginOpenRestart('kickoff', this.tiOf(team), taker.pid)
    this.phase = 'kickoff'
    // 开球已经重置了全部移动目标，只需清掉新指令球队的旧任务表。
    if (this.usesTacticalMechanics) for (const t of this.teams) {
      if (!t.tactics.instructions) continue
      t.presser = -1
      t.presser2 = -1
      t.cover = -1
      t.marks.fill(-1)
    }
  }

  private updateRestart(dt: number): void {
    const r = this.restart
    if (!r) {
      this.phase = 'play'
      return
    }
    r.t += dt
    const b = this.ball
    b.frozen = true
    b.x = r.x
    b.y = r.y
    b.z = 0
    b.vx = b.vy = b.vz = 0

    const taker = r.taker >= 0 ? this.players[r.taker] : null
    if (taker) {
      const d = dist(taker.pos, b)
      const offX = r.type === 'throwin' ? 0 : -this.teams[taker.ti].dir * 0.7
      const offY = r.type === 'throwin' ? Math.sign(r.y || 1) * 0.3 : 0
      taker.target = this.v2
        ? { x: clamp(b.x + offX, -this.spec.HL + 0.6, this.spec.HL - 0.6), y: clamp(b.y + offY, -this.spec.HW + 0.6, this.spec.HW - 0.6) }
        : { x: b.x - this.teams[taker.ti].dir * 0.7, y: b.y }
      taker.urgency = this.v2 ? (d > 1.8 ? 1.0 : 0.75) : (d > 2.5 ? 0.9 : 0.5)
      taker.mode = 'support'
      // 点球：留 2 秒让双方退出禁区，主罚人到位后才出脚；球门球：等对方球员退出大禁区（最多等 2.5 秒）；simV2 放宽超时至 10 秒并提高跑速
      const waitForPenalty = this.contact !== null && r.type === 'penalty'
      const waitForGoalKick = r.type === 'goalkick' && r.t < 3.5 && !this.goalKickBoxCleared(r)
      const waitForSetup = this.contact !== null && this.rules.setPieceSetupTime === true
        && (r.type === 'corner' || r.type === 'fk') && !!(r.resolvedAttack || r.resolvedDefense)
      // Keep the clock stopped while players move. Bound the wait for unreachable assignments.
      const timeout = waitForSetup ? 20 : this.v2 ? 10 : 5
      const ready = r.t > timeout || (d < 1.3 && (!waitForPenalty || r.t >= 2.2) && !waitForGoalKick
        && (!waitForSetup || this.setPieceBoxSettled(r)))
      if (ready) {
        if (this.contact && r.type === 'corner') {
          this.cornerKick(taker)
          return
        }
        if (this.contact && r.type === 'penalty') {
          this.penaltyKick(taker)
          return
        }
        b.owner = taker.pid
        if (this.contact?.tracksStyleImprintReceptions) b.restartStart = true
        b.frozen = false
        b.lastTouch = taker.pid
        taker.noClaim = 0
        this.phase = 'play'
        this.restart = null
        if (this.v2) {
          taker.holdUntil = 0
          taker.decideT = 0.12
          taker.vel.x *= 0.2
          taker.vel.y *= 0.2
          taker.target = { ...taker.pos }
          taker.urgency = 0.1
          if (r.type === 'throwin') {
            const inward = norm(0 - taker.pos.x * 0.2, -taker.pos.y)
            taker.facing = inward
          }
          if (r.type === 'fk' || r.type === 'kickoff' || r.type === 'throwin' || r.type === 'goalkick') {
            this.setPiece = { type: r.type, taker: taker.pid, until: this.time + 4, ...(r.type === 'fk' && r.resolvedAttack ? { resolved: r.resolvedAttack } : {}) }
          }
        } else if (this.contact && r.type === 'fk') {
          // 任意球：发球人在接下来几秒内按定位球的规则出球（直接射门 / 传中 / 短传）
          this.setPiece = { type: 'fk', taker: taker.pid, until: this.time + 4, ...(r.resolvedAttack ? { resolved: r.resolvedAttack } : {}) }
        }
      }
    } else {
      // 没有发球人（场上没人了）：别让球一直冻着
      if (this.contact) b.frozen = false
      this.phase = 'play'
      this.restart = null
    }
  }

  /** 球门球开出前检查对方球员是否均已退出开球方大禁区（足球规则 Law 16）。 */
  private goalKickBoxCleared(r: PesRestart): boolean {
    const P = this.spec
    const kicking = this.teams[r.ti]
    const opp = this.other(kicking)
    const boxEdgeDepth = P.HL - P.PEN_D - 0.5
    const halfPenW = P.PEN_W / 2 + 0.5
    for (const o of opp.players) {
      const inOwnBoxX = kicking.dir > 0 ? o.pos.x < -boxEdgeDepth : o.pos.x > boxEdgeDepth
      if (inOwnBoxX && Math.abs(o.pos.y) < halfPenW) return false
    }
    return true
  }

  /** 点球时除主罚人和门将外，所有人退到禁区线外（攻守双方站在两侧）。 */
  private penaltyPosition(p: PesPlayer, r: PesRestart): Vec2 {
    const P = this.spec
    const attackers = this.teams[r.ti]
    const x = attackers.dir * (P.HL - P.PEN_D - 2.5)
    const side = p.ti === r.ti ? -1 : 1
    return { x, y: clamp(side * (3 + p.slot * 2.2), -P.HW + 2.5, P.HW - 2.5) }
  }

  /** Depth follows each team's goal; both sides use the attacker's near/far axis. */
  private plannedSetPiecePoint(p: PesPlayer, r: PesRestart, preview: ResolvedRoutine | undefined): Vec2 | null {
    if (!preview) return null
    const sourceId = sourceIdOfRef(p.ref || String(p.pid))
    const assigned = preview.assignments.find(item => item.playerId === sourceId)
    if (!assigned) return null
    return {
      x: (assigned.anchor.x - 0.5) * this.spec.L * this.teams[p.ti].dir,
      y: (assigned.anchor.y - 0.5) * this.spec.W * this.teams[r.ti].dir,
    }
  }

  private setPieceBoxSettled(r: PesRestart): boolean {
    // The global player list also contains substituted players. Only wait for active assignments.
    for (const team of this.teams) {
      const preview = team === this.teams[r.ti] ? r.resolvedAttack : r.resolvedDefense
      if (!preview) continue
      for (const p of team.players) {
        if (p.slot === 0 || p.pid === r.taker) continue
        const point = this.plannedSetPiecePoint(p, r, preview)
        if (point && dist(p.pos, point) > 2.6) return false
      }
    }
    return true
  }

  /**
   * 角球和前场任意球传中开出前的站位：进攻方空中能力最好的几个人进禁区（近门柱、点球点、远门柱、禁区弧），
   * 防守方空中最好的几个人一对一盯住（站在对应进攻者靠球门一侧）。返回 null = 不用特殊站位。
   */
  private boxPosition(p: PesPlayer, r: PesRestart): Vec2 | null {
    if (p.slot === 0) return null
    const P = this.spec
    const att = this.teams[r.ti]
    const defTeam = this.other(att)
    let directShot = false
    let outOfDeliveryRange = false
    if (r.type === 'fk') {
      const units = dist({ x: r.x, y: r.y }, this.oppGoalOf(att)) * (100 / P.L)
      const lateralUnits = Math.abs(r.y) * (64 / P.W)
      const taker = r.taker >= 0 ? this.players[r.taker] : undefined
      const extra = this.v2 && taker ? (this.contact?.freeKickExtraRange?.(this, taker) ?? 0) : 0
      directShot = units < (this.v2 ? FREE_KICK_SHOT_RANGE_V2 + extra : FREE_KICK_SHOT_RANGE)
        && lateralUnits < (this.v2 ? FREE_KICK_SHOT_LATERAL_V2 + extra * 0.5 : 22)
      outOfDeliveryRange = units >= FREE_KICK_DELIVERY_RANGE
    } else if (r.type !== 'corner') return null

    if (p.pid === r.taker) return null
    const attacking = p.ti === r.ti
    let preview = attacking ? r.resolvedAttack : r.resolvedDefense
    if (!preview && this.teams[p.ti].setPieceRoutines) {
      const kind = this.routineKindFor(r.type, r, att)
      preview = this.routineFor(this.teams[p.ti], kind, r, attacking ? 'attack' : 'defend', this.routineSide(r, att.dir), att.dir)?.preview
    }
    const planned = this.plannedSetPiecePoint(p, r, preview)
    if (planned) return planned
    if (directShot || outOfDeliveryRange) return null

    const g = this.oppGoalOf(att)
    const side = Math.sign(r.y) || 1
    const spots: Vec2[] = [
      { x: g.x - att.dir * 2.8, y: side * 2.6 },
      { x: g.x - att.dir * this.penaltySpotDepth(), y: -side * 0.6 },
      { x: g.x - att.dir * 3.8, y: -side * 4.2 },
      { x: g.x - att.dir * 9.0, y: side * 1.5 },
    ]
    const byAir = (a: PesPlayer, c: PesPlayer): number => (c.ab.air ?? 0) - (a.ab.air ?? 0)
    if (p.ti === r.ti) {
      const index = att.players.filter((q) => q.slot !== 0 && q.pid !== r.taker).sort(byAir).indexOf(p)
      return index >= 0 && index < spots.length ? spots[index] : null
    }
    const index = defTeam.players.filter((q) => q.slot !== 0).sort(byAir).indexOf(p)
    if (index < 0 || index >= spots.length) return null
    const mark = spots[index]
    const toGoal = norm(g.x - mark.x, g.y - mark.y)
    return { x: mark.x + toGoal.x * 0.8, y: mark.y + toGoal.y * 0.8 }
  }

  /** 点球：主罚人到位后直接出脚，成败交给结算模型。 */
  private penaltyKick(taker: PesPlayer): void {
    const b = this.ball
    b.frozen = false
    b.lastTouch = taker.pid
    taker.noClaim = 0
    this.phase = 'play'
    this.restart = null
    this.execShot(taker, 0, { header: false, penalty: true, freeKick: false })
  }

  /**
   * 角球：传到点球点附近，头球好的几名队员冲点，落点争顶（计划 4.7 的试验里已经跑通）。
   * 角球不判传球成败（和现有引擎一致：直接进入争顶）。
   */
  private cornerKick(taker: PesPlayer): void {
    const t = this.teams[taker.ti]
    const b = this.ball
    const g = this.oppGoalOf(t)
    const preview = this.restart?.resolvedAttack ?? this.routineFor(t, 'corner', b, 'attack', this.routineSide(b, t.dir), t.dir)?.preview
    const mappedTarget: DeliveryTarget | undefined = preview
      ? preview.target === 'near' ? 'near_post'
        : preview.target === 'far' ? 'far_post'
          : preview.target === 'central' ? 'penalty_spot'
            : preview.delivery === 'inswing' ? 'near_post'
              : preview.delivery === 'outswing' ? 'far_post'
                : undefined
      : undefined
    const delivery = preview
      ? (preview.delivery === 'short' ? 'short' : preview.delivery === 'shot' ? 'auto' : (mappedTarget ?? 'auto'))
      : t.setPiecePlan?.corners?.delivery ?? 'auto'
    // 短角配合：不传入禁区，一脚短交给指定的接应队友或最近的队友重新组织（放弃一次传中机会）。
    if (delivery === 'short') {
      const mates = t.players.filter((q) => q !== taker && q.slot !== 0 && q.stun <= 0)
      const shortMate = preview?.shortReceiverId
        ? mates.find(q => sourceIdOfRef(q.ref ?? '') === preview.shortReceiverId)
        : undefined
      const mate = shortMate ?? mates.sort((a, c) => dist(a.pos, b) - dist(c.pos, b))[0]
      if (mate) {
        b.frozen = false
        b.lastTouch = taker.pid
        this.execPass(taker, mate, 0.05)
        this.phase = 'play'
        this.restart = null
        return
      }
    }
    // 'auto' / 'penalty_spot' 保持原来的随机小幅偏移（与改动前逐位一致）。
    // 旧代码只在首个随机数 >= 0.5 时抽第二个；部署分支保持同样的抽取时机与次数，
    // 让「换套路」不打乱随机数节奏，A/B 对照只差战术本身。
    const P = this.spec
    const target2: DeliveryTarget | 'auto' = delivery === 'short'
      ? 'auto'
      : mappedTarget ?? (delivery as DeliveryTarget | 'auto')
    const roll = this.rng.float()
    const roll2 = roll < 0.5 ? null : this.rng.float()
    const autoSpot = target2 === 'auto' || target2 === 'penalty_spot'
    const spot = autoSpot
      ? { x: g.x - t.dir * this.penaltySpotDepth(), y: (roll < 0.5 ? -1 : 1) * (0.8 + (roll2 ?? 0) * 2.2) }
      : (() => {
          const base = deliverySpotByTarget(target2, {
            goalX: g.x,
            dir: t.dir,
            goalY: g.y,
            ballY: b.y,
            defaultDepth: this.penaltySpotDepth(),
            unitY: P.W / 64,
            width: P.W,
            margin: 1.5,
          })
          return { x: base.x + (roll - 0.5) * 0.8, y: base.y + ((roll2 ?? 0.5) - 0.5) * 1.6 }
        })()
    const landing = isStandardMatchEnvironment(this.environment) ? spot : this.predictCrossLanding(taker.pos, spot, t.weatherStage, !!t.weatherHomeAdvantage).to
    const heads = t.players.filter((q) => q !== taker && q.slot !== 0).sort((a, c) => (c.ab.air ?? 0) - (a.ab.air ?? 0))
    let runners: PesPlayer[]
    if (preview) {
      const assignedById = new Map(preview.assignments.map(a => [a.playerId, a]))
      const plannedRunners = t.players.filter((q) => {
        if (q === taker || q.slot === 0) return false
        const a = assignedById.get(sourceIdOfRef(q.ref ?? ''))
        if (!a) return false
        return a.path === 'run' || (a.path === 'hold' && (a.instruction === 'near_post_hold' || a.instruction === 'far_post_hold' || a.instruction === 'keeper_screen'))
      }).sort((a, c) => {
        const aa = assignedById.get(sourceIdOfRef(a.ref ?? ''))
        const ac = assignedById.get(sourceIdOfRef(c.ref ?? ''))
        return (aa?.path === 'run' ? 0 : 1) - (ac?.path === 'run' ? 0 : 1) || ((c.ab.air ?? 0) - (a.ab.air ?? 0))
      }).slice(0, 4)
      runners = plannedRunners.length ? plannedRunners : heads.filter((q) => dist(q.pos, landing) < 26).slice(0, 3)
    } else {
      runners = heads.filter((q) => dist(q.pos, landing) < 26).slice(0, 3)
    }
    const target = runners[0] ?? heads[0]
    for (const q of runners) {
      q.runTarget = { x: landing.x + (this.rng.float() - 0.5) * 3, y: landing.y + (this.rng.float() - 0.5) * 4 }
      q.runUntil = this.time + 3.2
      q.mode = 'run'
    }
    this.launchCross(taker, spot, target ? target.pid : -1, 'ok', false, -1, true)
    this.phase = 'play'
    this.restart = null
  }

  /**
   * 传中 / 角球 / 任意球传中的出球：高球飞向 `spot`，落点触发争顶。
   * 结果是 ok 时落点就在禁区里；icpt / miss / out 时球飞向拦截者 / 偏离 / 出界（由调用方改 spot）。
   */
  private launchCross(taker: PesPlayer, spot: Vec2, intended: number, result: 'ok' | 'icpt' | 'miss' | 'out' | null, setResult: boolean, interceptor = -1, setPiece = false): void {
    this.noteOpenKick(taker)
    const t = this.teams[taker.ti]
    const b = this.ball
    const d = len(spot.x - taker.pos.x, spot.y - taker.pos.y)
    if (this.v2 && d > 0.1) taker.facing = norm(spot.x - taker.pos.x, spot.y - taker.pos.y)
    b.owner = -1
    b.frozen = false
    Object.assign(b, crossLaunch(taker.pos, spot))
    b.lastTouch = taker.pid
    b.looseT = 0
    const meta: BallMeta = { type: 'pass', from: taker.pid, intended, offside: false, loft: true, cross: result === 'ok' || result === null, ...(setPiece ? { setPiece: true } : {}) }
    if (setResult && result) meta.result = result
    if (interceptor >= 0) meta.icpt = interceptor
    b.meta = meta
    this.metrics?.trackCross(meta)
    taker.noClaim = 0.5
    taker.touches++
    t.stats.passes++
  }

  private routineSide(pos: Vec2, attDir: 1 | -1): RoutineSide {
    return pos.y * attDir < 0 ? 'left' : 'right'
  }

  private routineFor(
    team: PesTeam,
    kind: RoutineKind,
    pos: Vec2,
    phase: RoutinePhase = 'attack',
    side: RoutineSide = this.routineSide(pos, team.dir),
    attDir: 1 | -1 = team.dir,
  ): { routine: Routine; deployment: RoutineDeployment; preview: ResolvedRoutine } | undefined {
    const routines = team.setPieceRoutines
    if (!routines) return undefined
    const routine = activeRoutineFor(routines, kind, phase, side)
    if (!routine) return undefined
    const candidates = team.players
      .filter(q => q.slot !== 0 && q.role !== 'GK')
      .map(q => ({ id: sourceIdOfRef(q.ref || String(q.pid)), name: q.name, metrics: metricsForPhysicalPlayer(q) }))
    const taker = this.restart?.taker !== undefined ? this.players[this.restart.taker] : undefined
    const otherPlayers = this.other(team).players.filter(q => q.slot !== 0)
    const opponentCounterCount = phase === 'attack'
      ? otherPlayers.filter(q => q.pos.x * attDir < 0).length
      : Math.max(0, otherPlayers.filter(q => q.pos.x * attDir > 0).length - 5)
    const shortReceiverAvailable = phase === 'attack'
      ? team.players.some(q => q !== taker && q.slot !== 0 && q.stun <= 0)
      : true
    const preview = resolveSetPieceDeployment(routine, candidates, {
      side,
      ...(phase === 'attack' ? { autoTakerId: taker?.ref ? sourceIdOfRef(taker.ref) : undefined } : {}),
      opponentCounterCount,
      shortReceiverAvailable,
    })
    return { routine, deployment: routine.sides[side], preview }
  }

  private routineKindFor(type: 'corner' | 'fk', pos: Vec2, team: PesTeam): RoutineKind {
    if (type === 'corner') return 'corner'
    const units = dist(pos, this.oppGoalOf(team)) * (100 / this.spec.L)
    const lateral = Math.abs(pos.y) * (64 / this.spec.W)
    return freeKickKindFor(units, lateral, this.v2)
  }

  private routineTakerFor(type: 'corner' | 'fk', pos: Vec2, team: PesTeam, cands: readonly PesPlayer[]): PesPlayer | undefined {
    const found = this.routineFor(team, this.routineKindFor(type, pos, team), pos, 'attack', this.routineSide(pos, team.dir), team.dir)
    if (!found) return undefined
    for (const id of found.deployment.takerOrder) {
      const player = cands.find(q => matchesPlannedPlayerId({ id: q.ref || String(q.pid), sourceId: sourceIdOfRef(q.ref ?? '') }, id))
      if (player) return player
    }
    return undefined
  }

  /**
   * 教练部署的定位球主罚人。指定人不在场上（卖人/受伤/罚下/被换下）一律返回 undefined，
   * 由调用方回退到原有的自动排序逻辑；人阵解耦，永不报错。
   */
  private plannedSetPieceTaker(
    type: 'corner' | 'fk',
    pos: Vec2,
    team: PesTeam,
    cands: readonly PesPlayer[],
  ): PesPlayer | undefined {
    const routineTaker = this.routineTakerFor(type, pos, team, cands)
    if (routineTaker) return routineTaker
    const plan = team.setPiecePlan
    if (!plan) return undefined
    const matchCand = (id: string | undefined) => id
      ? cands.find((q) => matchesPlannedPlayerId({ id: q.ref || String(q.pid), sourceId: sourceIdOfRef(q.ref ?? '') }, id))
      : undefined
    if (type === 'corner') {
      return matchCand(plan.corners?.takerId)
    }
    const fk = plan.freeKicks
    if (!fk) return undefined
    const toGoalUnits = dist(pos, this.oppGoalOf(team)) * (100 / this.spec.L)
    // 超出传中射程的远任意球不参与部署（与自动逻辑一致：一脚出球）。
    if (toGoalUnits >= FREE_KICK_DELIVERY_RANGE) return undefined
    const lateralUnits = Math.abs(pos.y) * (64 / this.spec.W)
    const canShoot = (q: PesPlayer) => {
      const extra = this.contact?.freeKickExtraRange?.(this, q) ?? 0
      return toGoalUnits < FREE_KICK_SHOT_RANGE_V2 + extra && lateralUnits < FREE_KICK_SHOT_LATERAL_V2 + extra * 0.5
    }
    const direct = matchCand(fk.directTakerId)
    const delivery = matchCand(fk.deliveryTakerId)
    if (fk.preference === 'cross' || fk.preference === 'pass') return delivery ?? direct
    // 偏打门 / 自动：只有指定人真的在射程内才交给他，否则回退自动或改用传中主罚人（不扩射程）。
    if (direct && canShoot(direct)) return direct
    if (fk.preference === 'shoot') return delivery ?? direct
    return delivery
  }

  private setRestart(type: RestartType, pos: Vec2, team: PesTeam): void {
    this.phase = 'restart'
    const b = this.ball
    b.frozen = true
    delete b.imprintWindow
    b.owner = -1
    b.x = pos.x
    b.y = pos.y
    b.z = 0
    b.vx = b.vy = b.vz = 0
    b.meta = null
    b.looseT = 0
    delete b.halfTurnReception
    delete b.restartStart

    const cands = team.players.filter((p) => p.role !== 'GK')
    let taker: PesPlayer | undefined
    const plan = team.setPiecePlan
    if (type === 'corner' || type === 'fk') {
      const g = this.oppGoalOf(team)
      const toGoalUnits = dist(pos, g) * (100 / this.spec.L)
      const lateralUnits = Math.abs(pos.y) * (64 / this.spec.W)
      const canShootDirectly = (q: PesPlayer) => {
        const extra = this.contact?.freeKickExtraRange?.(this, q) ?? 0
        return toGoalUnits < FREE_KICK_SHOT_RANGE_V2 + extra && lateralUnits < FREE_KICK_SHOT_LATERAL_V2 + extra * 0.5
      }
      // 教练部署的主罚人优先；不在场上 / 已换下 / 是门将时自动回退（人阵解耦，永不报错）。
      const planned = this.plannedSetPieceTaker(type, pos, team, cands)
      if (planned) {
        taker = planned
      } else if (this.v2 && this.contact?.setPiecePreference) {
        if (type === 'corner') {
          cands.sort((a, c) => (this.contact!.setPiecePreference!(this, c, 'corner') - this.contact!.setPiecePreference!(this, a, 'corner')) || (dist(a.pos, pos) - dist(c.pos, pos)))
        } else if (toGoalUnits < FREE_KICK_DELIVERY_RANGE) {
          const mode: 'fk_shot' | 'fk_cross' = cands.some(canShootDirectly) ? 'fk_shot' : 'fk_cross'
          cands.sort((a, c) => (this.contact!.setPiecePreference!(this, c, mode) - this.contact!.setPiecePreference!(this, a, mode)) || (dist(a.pos, pos) - dist(c.pos, pos)))
        } else {
          cands.sort((a, c) => (dist(a.pos, pos) - a.ab.passing * 4) - (dist(c.pos, pos) - c.ab.passing * 4))
        }
      } else {
        const passW = this.v2 ? 4 : 8
        cands.sort((a, c) => (dist(a.pos, pos) - a.ab.passing * passW) - (dist(c.pos, pos) - c.ab.passing * passW))
      }
      taker = taker ?? cands[0]
    } else if (type === 'penalty') {
      const penTakerId = effectivePenaltyPlan(team)?.takerId
      const planned = penTakerId ? cands.find((q) => matchesPlannedPlayerId({ id: q.ref || String(q.pid), sourceId: sourceIdOfRef(q.ref ?? '') }, penTakerId)) : undefined
      if (planned) {
        taker = planned
      } else if (this.v2) {
        cands.sort((a, c) => (0.55 * c.ab.shooting + 0.45 * (c.ab.composure ?? 0.65)) - (0.55 * a.ab.shooting + 0.45 * (a.ab.composure ?? 0.65)))
        taker = cands[0]
      } else {
        cands.sort((a, c) => c.ab.shooting - a.ab.shooting)
        taker = cands[0]
      }
    } else if (type === 'goalkick') {
      taker = this.keeperOf(team) ?? undefined
      if (!taker) {
        // 门将被罚下了：离球最近的外场球员开球门球
        cands.sort((a, c) => dist2(a.pos, pos) - dist2(c.pos, pos))
        taker = cands[0]
      }
    } else {
      cands.sort((a, c) => dist2(a.pos, pos) - dist2(c.pos, pos))
      taker = cands[0]
    }
    b.lastTouch = taker ? taker.pid : -1
    const ti = this.tiOf(team)
    const nextRestart: PesRestart = { type, ti, t: 0, taker: taker ? taker.pid : -1, x: pos.x, y: pos.y }
    this.restart = nextRestart
    if (type === 'corner' || type === 'fk') {
      const kind = this.routineKindFor(type, pos, team)
      const side = this.routineSide(pos, team.dir)
      const attRes = this.routineFor(team, kind, pos, 'attack', side, team.dir)
      const defRes = this.routineFor(this.other(team), kind, pos, 'defend', side, team.dir)
      if (attRes) nextRestart.resolvedAttack = attRes.preview
      if (defRes) nextRestart.resolvedDefense = defRes.preview
    }
    this.beginOpenRestart(type, ti, taker ? taker.pid : -1)
    if (this.usesTacticalMechanics) this.clearInstructionShape()
    this.event(type, ti, taker ? [taker.pid] : [])
  }

  /* ---------- 新指令：开放比赛与攻防转换 ---------- */
  private beginOpenRestart(type: RestartType, team: TeamIndex, taker: number): void {
    if (!this.usesTacticalMechanics) return
    this.openPlay = { phase: 'restartPending', restartType: type, team, taker, candidate: null, controlledFor: 0 }
    this.lastPoss = null
    for (const t of this.teams) {
      if (!t.tactics.instructions) continue
      t.gainAt = undefined
      t.lossAt = undefined
      t.pressEvalAt = undefined
      t.pressOwnerPid = undefined
    }
  }

  /** 第一脚仍属于重开球；候选队伍随后主动出脚时才确认开放比赛。 */
  private noteOpenKick(p: PesPlayer): void {
    if (!this.usesTacticalMechanics) return
    if (this.openPlay.phase === 'restartPending') {
      this.openPlay.phase = 'unconfirmed'
      this.openPlay.candidate = null
      this.openPlay.controlledFor = 0
    } else if (this.openPlay.phase === 'unconfirmed' && this.ball.owner === p.pid) {
      this.openPlay.phase = 'open'
    }
  }

  private updateOpenPlay(dt: number): void {
    if (!this.usesTacticalMechanics || this.ball.frozen || this.ball.owner < 0) return
    const owner = this.players[this.ball.owner]
    if (this.openPlay.phase === 'restartPending' && owner.pid !== this.openPlay.taker) {
      this.openPlay.phase = 'unconfirmed'
      this.openPlay.candidate = null
      this.openPlay.controlledFor = 0
    }
    if (this.openPlay.phase !== 'unconfirmed') return
    if (this.openPlay.candidate !== owner.ti) {
      this.openPlay.candidate = owner.ti
      this.openPlay.controlledFor = 0
    }
    this.openPlay.controlledFor += dt
    if (this.openPlay.controlledFor >= 0.2) this.openPlay.phase = 'open'
  }

  private updateTransitions(): void {
    const v2 = this.teams[0].tactics.instructions ?? this.teams[1].tactics.instructions
    if (!v2 && !this.metrics) return
    const poss = this.possessionTeam()
    const ti = poss ? this.tiOf(poss) : null
    if (this.metrics) this.metrics.step(this, ti, this.spec.DT)
    if (!v2 || ti === null) return
    if (this.lastPoss === null) {
      this.lastPoss = ti
      return
    }
    if (ti === this.lastPoss) return
    if (this.tacticalMechanics && this.openPlay.phase !== 'open') {
      this.lastPoss = ti
      return
    }
    this.teams[this.lastPoss].lossAt = this.time
    poss!.gainAt = this.time
    this.lastPoss = ti
  }

  /** 转换窗口是模拟秒，按整场时长缩放（文档 4.1）。 */
  private inWindow(since: number | undefined, scale = 1): boolean {
    if (since === undefined) return false
    return this.time - since <= this.tacticsParams.transitionWindow * scale * (this.spec.HALF * 2) / 900
  }

  /** 球队熟练度：新指令的执行强度按全队外场均值缩放。 */
  private teamFamiliarity(t: PesTeam): number {
    const outfield = t.players.filter((p) => p.slot !== 0)
    if (!outfield.length) return 1
    return outfield.reduce((sum, p) => sum + (p.familiarity ?? 1), 0) / outfield.length
  }

  /**
   * 决策执行符号（docs/tactical-design-revision.md 5.2）：
   * 采用连续熟练度缩放，不再在每次决策或每帧随机抽签反转战术方向，保证 RNG 序列稳定。
   */
  private tacticBias(p: PesPlayer, _key: keyof typeof INSTRUCTION_DIFFICULTY): number {
    return this.teams[p.ti].tactics.instructions ? 1 : 0
  }

  /* ---------- 决策 ---------- */
  private possessionTeam(): PesTeam | null {
    const b = this.ball
    if (b.frozen) return null
    if (b.owner >= 0) return this.teams[this.players[b.owner].ti]
    // 正常传球飞行仍属于进攻阶段；被抢断、射门或传丢太久则转为争抢。
    const meta = b.meta
    if (this.v2 && meta && (meta.result === 'miss' || meta.result === 'out')) return null
    if (meta && (meta.type === 'pass' || meta.type === 'cross') && b.looseT <= 4
      && meta.from >= 0 && meta.intended !== undefined && meta.intended >= 0
      && this.players[meta.from].ti === this.players[meta.intended].ti) return this.teams[this.players[meta.from].ti]
    return null
  }

  private positionForRestart(p: PesPlayer): void {
    const r = this.restart
    if (r?.taker === p.pid) return
    p.runTarget = null
    if (this.contact && r?.type === 'penalty') {
      p.target = this.penaltyPosition(p, r)
      p.urgency = 0.6
    } else if (r?.type === 'goalkick' && p.ti !== r.ti) {
      // 球门球：对方全部球员必须退到开球方大禁区（16.5m）之外，禁止留在禁区内守门将
      const P = this.spec
      const kicking = this.teams[r.ti]
      const base = this.formationTarget(p)
      const safeEdgeX = -kicking.dir * (P.HL - P.PEN_D - 2.0)
      const insideOrTooClose = kicking.dir > 0 ? base.x < safeEdgeX : base.x > safeEdgeX
      const curInside = kicking.dir > 0 ? p.pos.x < safeEdgeX : p.pos.x > safeEdgeX
      p.target = insideOrTooClose ? { x: safeEdgeX, y: base.y } : base
      p.urgency = curInside ? 0.95 : 0.35
    } else {
      const box = this.contact && r ? this.boxPosition(p, r) : null
      p.target = box ?? this.formationTarget(p)
      // Sprint on long approaches, then slow down near the assigned spot.
      const hurry = box && this.rules.setPieceSetupTime && (r?.resolvedAttack || r?.resolvedDefense) && dist(p.pos, box) > 8
      p.urgency = hurry ? 1 : box ? 0.75 : 0.28
    }
    p.mode = 'idle'
  }

  private decide(p: PesPlayer): void {
    const b = this.ball
    if (b.owner === p.pid) {
      if (p.slot === 0) this.decideGKOnBall(p)
      else this.decideOnBall(p)
      return
    }
    if (p.slot === 0) {
      this.decideGK(p)
      return
    }
    if (b.frozen) return this.positionForRestart(p)
    if (this.possessionTeam()) this.decideOffBall(p)
    else this.decideLoose(p)
  }

  private decideGK(p: PesPlayer): void {
    const P = this.spec
    const K = P.K
    const t = this.teams[p.ti]
    const g = this.goalOf(t)
    const b = this.ball
    const dBall = dist(b, g)
    // 射门来了：沿球门线移动到落点
    if (b.meta && b.meta.type === 'shot' && b.vx * Math.sign(g.x - b.x) > 0) {
      const targetX = this.v2 ? g.x + t.dir * 0.9 : g.x + t.dir * 0.7
      const tt = Math.max(0, Math.abs(((this.v2 ? targetX : g.x) - b.x) / (b.vx || 1)))
      const yLine = b.y + b.vy * tt
      p.target = { x: targetX, y: clamp(yLine, -P.GOAL_HALF - 0.5, P.GOAL_HALF + 0.5) }
      p.urgency = 1.0
      p.mode = 'gk'
      return
    }
    // rebalanceV2：对手传中或高球飞入本方禁区时，门将主动向预计落点移动出击摘球（避免原地隔空摘球）
    if (this.rules.rebalanceV2 && b.owner < 0 && !b.frozen && b.meta && b.meta.from >= 0
      && this.players[b.meta.from].ti !== p.ti && (b.meta.cross || b.meta.loft) && (b.z > 0.8 || b.vz > 0)) {
      const fall = (b.vz + Math.sqrt(b.vz * b.vz + 19.62 * Math.max(0, b.z))) / 9.81
      const land = { x: b.x + b.vx * fall, y: b.y + b.vy * fall }
      if (this.inBoxOf(t, land) && dist(land, g) <= (9.5 + 2.5 * p.ab.handling) * K) {
        p.target = { x: clamp(land.x, -P.HL + 0.5, P.HL - 0.5), y: clamp(land.y, -P.PEN_W / 2 + 1, P.PEN_W / 2 - 1) }
        p.urgency = 0.95
        p.mode = 'gk'
        return
      }
    }
    const rushPref = this.pref(p, 'gkRush')
    const sweepHigh = this.pref(p, 'gkSweepHigh')
    const looseBall = b.owner < 0
    const rushRadius = looseBall
      ? (14 + rushPref * 5 + Math.max(0, sweepHigh) * 3) * K
      : (14 + rushPref * 2.8 + Math.max(0, sweepHigh) * 1.2) * K
    let rush = this.possessionTeam() !== t && dBall < rushRadius && b.z < 1.8 && !b.frozen
    if (rushPref <= -0.99 && dBall > 6.5 * K && b.owner >= 0) rush = false
    if (this.v2 && rush && b.owner >= 0) {
      // 有己方后卫挡在球与球门之间时不盲目出击，仅真单刀或禁区无主球才果断出击
      const ballDepth = (b.x - g.x) * t.dir
      const guardWidth = rushPref > 0 ? 5.2 : 5.5
      const defenderBetween = t.players.some((q) => q.slot !== 0 && q.stun <= 0
        && (q.pos.x - g.x) * t.dir < ballDepth + 1.5
        && Math.abs(q.pos.y - b.y) < guardWidth)
      if (defenderBetween) rush = false
    }
    const to = norm(b.x - g.x, b.y - g.y)
    let r = Math.max(0.5, 1.0 + clamp(dBall / (24 * K), 0, 2.4) + rushPref * 0.7)
    if (!rush && sweepHigh !== 0) {
      // 清道夫门将：本方控球或球在远处时站到禁区前沿，随时清理身后直塞（不超出禁区）。
      const far = this.possessionTeam() === t ? 1 : dBall > 38 * K ? 0.35 : 0
      if (far > 0) r = clamp(r + sweepHigh * far * 5.2 * K, 0.5, this.spec.PEN_D - 2.0)
    }
    if (rush) {
      const maxRush = looseBall
        ? ((this.v2 ? 8.5 : 11) + rushPref * 3.0) * K
        : ((this.v2 ? 8.0 : 10) + rushPref * 1.4) * K
      r = clamp(dBall - 0.9, 0.6, maxRush)
    }
    let tx = g.x + to.x * r
    let ty = g.y + to.y * r
    ty = clamp(ty, -P.GOAL_HALF - 2.4, P.GOAL_HALF + 2.4)
    if (Math.abs(tx) > P.HL - 0.5) tx = Math.sign(tx) * (P.HL - 0.5)
    p.target = { x: tx, y: ty }
    p.urgency = rush ? 0.95 : 0.5
    p.mode = 'gk'
  }

  private decideGKOnBall(p: PesPlayer): void {
    const t = this.teams[p.ti]
    const isGoalkick = this.v2 && this.setPiece?.type === 'goalkick' && this.setPiece.taker === p.pid
    if (!p.holdUntil) {
      p.holdUntil = isGoalkick
        ? this.time + 0.35 + this.rng.float() * 0.35
        : this.time + (0.9 + this.rng.float() * 0.9) * (1 - 0.4 * this.pref(p, 'gkQuickRelease'))
    }
    if (this.time < p.holdUntil) {
      p.target = { x: p.pos.x, y: clamp(p.pos.y, -3, 3) }
      p.urgency = 0.12
      p.mode = 'gk'
      return
    }
    if (isGoalkick) this.setPiece = null
    const opps = this.other(t).players
    const K = this.spec.K
    const distPref = this.pref(p, 'gkDistribution')
    const quick = this.pref(p, 'gkQuickRelease')
    // 若门将身前仍有贴脸逼抢的对手（如刚门前没收来不及退开），封堵该方向近传；无安全路线时直接大脚越顶
    const blockers = this.keeperDistribution
      ? opps.filter((o) => dist(o.pos, p.pos) < 5.5 * K && (o.pos.x - p.pos.x) * t.dir > -1.0 * K)
      : []
    let best: PesPlayer | null = null
    let bs = 0.28
    if (t.tactics.instructions) p.bias = this.tacticBias(p, 'passing')
    for (const mate of t.players) {
      if (mate === p) continue
      // 严禁把低平球直接踢进贴脸堵门对手的脚下
      if (blockers.some((o) => segDist(o.pos.x, o.pos.y, p.pos.x, p.pos.y, mate.pos.x, mate.pos.y) < 2.4 * K)) continue
      let s = this.passValue(p, mate, 0.15, opps)
      if (distPref !== 0 && s > -0.5) {
        const md = dist(p.pos, mate.pos)
        if (distPref < 0) {
          s += (-distPref) * 0.32 * clamp01(1 - md / (34 * K))
          if (md > 30 * K) s -= (-distPref) * 0.14
        } else {
          s += distPref * 0.44 * clamp01((md - 16 * K) / (30 * K))
          if (md < 22 * K) s -= distPref * 0.14
        }
      }
      // 快速发动：优先找已经启动或站在前方的队友打反击。
      if (quick !== 0 && s > -0.5 && (mate.mode === 'run' || (mate.pos.x - p.pos.x) * t.dir > 30 * K)) s += quick * 0.14
      if (s > bs) {
        bs = s
        best = mate
      }
    }
    const passProb = distPref === 0 ? 0.85 : clamp(0.85 - distPref * 0.12, 0.68, 0.97)
    if (best && this.rng.float() < passProb) this.execPass(p, best, 0.15)
    else this.execClear(p)
    p.holdUntil = 0
  }

  /* ---- 持球者：射 / 传 / 带 / 解围 的效用打分 ---- */
  private decideOnBall(p: PesPlayer): void {
    const K = this.spec.K
    const t = this.teams[p.ti]
    const dir = t.dir
    const opps = this.other(t).players
    const press = this.pressure(p)
    const goal = this.oppGoalOf(t)
    const dGoal = dist(p.pos, goal)
    // 新指令的执行符号：一次决策抽一次，之后所有候选共用，避免每个候选各抽一枚。
    if (t.tactics.instructions) p.bias = this.tacticBias(p, 'passing')

    // 刚开出的定位球 / 重开球：simV2 强制按足球规则一脚出球（禁止中圈开球/界外球/任意球直接自己带走）
    if (this.setPiece && this.setPiece.taker === p.pid) {
      if (this.time > this.setPiece.until) {
        this.setPiece = null
      } else if (this.v2) {
        const spType = this.setPiece.type
        const spResolved = this.setPiece.resolved
        this.setPiece = null
        const kicked = (spType === 'fk' && this.contact && this.freeKickPlay(p, spResolved))
          || this.execForcedRestartKick(p, spType, opps, spResolved?.shortReceiverId)
        if (kicked) {
          if (spType === 'fk' && this.rules.pauseSetPieceClock && this.ball.meta) this.ball.meta.restartAnimation = 'fk'
          return
        }
      } else if (this.freeKickPlay(p, this.setPiece.resolved)) {
        this.setPiece = null
        return
      }
    }

    const shootPref = this.pref(p, 'shoot')
    const dribblePref = this.pref(p, 'dribble')
    const firstTime = this.pref(p, 'firstTime')

    // 刚接到球：先带一下（除非被逼得很紧、已近射程、simV2 具备一脚出球，或明确设为少盘带快速出球）
    if (this.time < p.holdUntil && press < 0.5 && dGoal > 26 * K && dribblePref > -0.5 && !(this.v2 && this.contact?.quickRelease?.(this, p))) {
      this.execCarry(p)
      return
    }

    let best: Choice = { type: 'carry', score: 0.1 }
    const finish = this.finishingContext(p, opps)
    const reb = !!this.rules.rebalanceV2
    const boxFin = this.v2 && this.rules.directFinishing === true && !!this.rules.boxFinishing
    const laneView = boxFin ? this.analyzeBoxLanes(p, opps, finish) : null
    const effPress = laneView ? laneView.shotPress : press
    const longShotPref = Math.max(0, this.pref(p, 'longShot'))
    const longShotRangeBonus = this.rules.longShotBoost ? 8 : 0
    const maxShootDist = boxFin
      ? ((finish.clear ? 29 : 22.5) + longShotRangeBonus + (shootPref > 0 ? shootPref * 1.5 : shootPref * 3) + longShotPref * 5.5) * K
      : ((reb && !finish.clear ? 26 : 32) + longShotRangeBonus + shootPref * 6 + longShotPref * 5) * K
    const shotScore = dGoal < maxShootDist ? this.shootValue(p, press, opps, finish, laneView ?? undefined) : 0
    const closeFinishDist = boxFin
      ? clamp(12.2 + shootPref * 1.1 + firstTime * 0.8, 10.5, 13.8) * K
      : ((reb ? 14.5 : 20) + shootPref * 4 + firstTime * 2) * K
    const closeFinishMinAngle = boxFin
      ? Math.max(0.11, (dGoal <= 7 * K ? 0.14 : 0.19) - Math.max(0, shootPref) * 0.04 - Math.max(0, firstTime) * 0.04)
      : Math.max(0.13, 0.26 - Math.max(0, shootPref) * 0.06 - Math.max(0, firstTime) * 0.05)
    const closeFinish = this.v2 && this.rules.directFinishing === true && p.shotCd <= 0 && dGoal <= closeFinishDist && finish.angle >= closeFinishMinAngle
    const directFinish = boxFin && laneView
      ? closeFinish && (
        dGoal <= 7.5 * K ? laneView.bestFieldLane >= 0.80
        : dGoal <= 12.2 * K ? laneView.bestFieldLane >= 1.10
        : (laneView.bestFieldLane >= 1.38 && laneView.bestRayQuality >= 0.52)
      )
      : closeFinish && this.hasCloseFinishLane(p, finish)
    // 门前有线路就敢射；还有调整空间就少做保险传球；被贴住时减弱偏好、保留出球选择。
    const canAdjust = boxFin && laneView
      ? closeFinish && !directFinish && laneView.frontBlockers <= 1 && laneView.tackleUrgency < 0.55 && this.nearestOpp(p.pos, opps) > 1.35 && (p.boxCarryCount ?? 0) < 2
      : closeFinish && !directFinish && press < 0.62 && this.nearestOpp(p.pos, opps) > 1.25
    const shotCaution = this.contestedShotPenalty(finish, effPress, laneView ?? undefined)
    const teamOrient = boxFin && shootPref < 0 && !laneView?.openGoal && dGoal > 7.5 * K ? clamp(1 + 0.55 * shootPref, 0.35, 1) : 1
    const finishBias = boxFin && laneView
      ? (!closeFinish ? 0 : (directFinish ? clamp(0.55 + 0.45 * laneView.bestFieldOpen, 0.55, 1.0) : canAdjust ? 0.55 : 0.05) * teamOrient)
      : (!closeFinish ? 0 : directFinish ? 1 : canAdjust ? 0.85 : 0.40) * (1 - 0.65 * shotCaution)
    const dfMul = boxFin
      ? (dGoal <= 6.5 * K ? 1.22 : dGoal <= 12.2 * K ? 1.12 : 1.00) + Math.max(0, shootPref) * 0.08
      : (reb ? 1.10 : 1.25) + Math.max(0, shootPref) * 0.15
    const dfAdd = boxFin
      ? (0.05 + 0.09 * clamp01((16.5 * K - dGoal) / (10.5 * K))) * clamp01(0.45 + 0.55 * (laneView?.bestFieldOpen ?? 1))
      : reb
        ? (0.05 + 0.05 * clamp01((closeFinishDist - dGoal) / (6 * K)))
        : (0.12 + 0.10 * clamp01((closeFinishDist - dGoal) / (6 * K)))
    const shotChoice = directFinish
      ? shotCaution > 0
        ? shotScore * dfMul + dfAdd * (1 - shotCaution)
        : shotScore * dfMul + dfAdd
      : shotScore

    if (p.shotCd <= 0 && shotChoice > best.score) best = { type: 'shoot', score: shotChoice }
    const spaceEnabled = this.tacticalMechanics && t.tactics.instructions?.advanced?.possession?.receiving === 'space' && this.openPlay.phase === 'open'
    const mates = spaceEnabled ? t.players.slice().sort((a, b) => a.pid - b.pid) : t.players
    let spaceCandidates = 0
    for (const mate of mates) {
      if (mate === p || mate.stun > 0) continue
      // 同一队友的普通候选和空当候选共用一次噪声，不因候选数增加而抽额外随机数。
      const noise: { value?: number } | undefined = spaceEnabled ? {} : undefined
      const s = this.passValue(p, mate, press, opps, shotScore, finish, undefined, noise, laneView ?? undefined)
      // 只给明显更好的做球免罚；自己已有出脚线路时，队友需比常规情况更占优。
      const limitPass = finishBias > 0 && s >= 0 && !this.isFinishingAssist(p, mate, opps, shotScore + (directFinish ? 0.10 : 0.04), laneView ?? undefined)
      const passChoice = limitPass ? this.closeFinishPassValue(p, mate.pos, s, finishBias) : s
      if (passChoice > best.score) best = { type: 'pass', score: passChoice, mate }
      if (spaceEnabled && s >= 0) {
        const target = this.spacePassTarget(p, mate, opps)
        if (target) {
          spaceCandidates++
          const spaceScore = this.passValue(p, mate, press, opps, shotScore, finish, target, noise, laneView ?? undefined)
          const spaceChoice = limitPass ? this.closeFinishPassValue(p, target, spaceScore, finishBias) : spaceScore
          if (spaceChoice > best.score) best = { type: 'pass', score: spaceChoice, mate, target }
        }
      }
    }
    if (spaceEnabled) this.metrics?.spaceDecision(p.ti, spaceCandidates)
    if (p.pos.x * dir < -12 * K && press > 0.55) {
      const s = 0.3 + 0.5 * press
      if (s > best.score) best = { type: 'clear', score: s }
    }
    const boxFinV2 = boxFin && this.rules.boxFinishingV2 === true
    let canAdvance = false
    if (boxFinV2 && laneView && dGoal > 11.5 * K && dGoal <= 16.5 * K && !laneView.openGoal
      && laneView.frontBlockers === 0 && laneView.bestFieldOpen >= 0.78
      && laneView.keeperDist > 5.5 && laneView.shotPress < 0.22
      && laneView.tackleUrgency < 0.12 && laneView.chaseUrgency < 0.42
      && shootPref <= 0 && dribblePref >= 0 && firstTime < 1 && (p.boxCarryCount ?? 0) < 3
      && this.nearestOpp(p.pos, opps) > 2.6) {
      const advStart = { x: lerp(p.pos.x, goal.x, 1.2 * K / dGoal), y: lerp(p.pos.y, goal.y, 1.2 * K / dGoal) }
      const advEnd = { x: lerp(p.pos.x, goal.x, 5.0 * K / dGoal), y: lerp(p.pos.y, goal.y, 5.0 * K / dGoal) }
      canAdvance = this.laneClearance(advStart, advEnd, opps) > 2.6
    }
    const sCarry = this.carryValue(p, press, opps, finish, laneView ?? undefined, canAdvance)
    if (sCarry > best.score) best = { type: 'carry', score: sCarry }
    // 传中：边路持球者在传中区、禁区里有队友时可以选择传中。成败要走结算内核，没接结算的纯物理比赛不传中。
    if (this.rules.cross && this.contact) {
      const option = this.crossOption(p, press)
      if (this.tacticalMechanics && this.openPlay.phase === 'open') {
        this.metrics?.crossDecision(p.ti, !!option, !!option && option.score > best.score, option ? best.score - option.score : undefined)
      }
      if (option && option.score > best.score) best = { type: 'cross', score: option.score, mate: option.mate, spot: option.spot }
    }

    // 单刀终结阶段：远处继续突破，进入射程或门将逼近就出脚，不向后方重置进攻。
    const finishNowDist = boxFin
      ? clamp(12.2 + shootPref * 1.0, 10.5, 13.5) * K
      : ((reb ? 15.5 : 18) + shootPref * 4) * K
    const finishNow = finish.clear && p.shotCd <= 0 && (dGoal <= finishNowDist || finish.keeperDistance < 5)
    if (finishNow && !canAdvance && best.type === 'carry') best = { type: 'shoot', score: shotScore }
    if (boxFin && laneView && !canAdvance && p.shotCd <= 0 && best.type === 'carry' && dGoal <= 15.5 * K
      && (shootPref >= 0 || laneView.openGoal || (dGoal <= 7.5 * K && laneView.bestFieldLane >= 0.95))
      && (laneView.openGoal || (laneView.bestFieldLane >= 1.12 && finish.angle >= 0.18 && (dGoal <= 11.5 * K || laneView.tackleUrgency >= 0.28 || (p.boxCarryCount ?? 0) >= 2)))) {
      best = { type: 'shoot', score: Math.max(shotChoice, shotScore) }
    }
    if (shootPref > 0 && directFinish && p.shotCd <= 0 && best.type === 'carry' && shotChoice >= 0.25) {
      best = { type: 'shoot', score: shotChoice }
    }

    // 已进入明确的单刀终结窗口时，不再用随机噪声取消出脚；simV2 下镇定同样减少关键决策犹豫。
    const steady = this.v2 ? (0.60 * p.ab.control + 0.40 * (p.ab.composure ?? 0.65)) : p.ab.control
    if (!finishNow && !(directFinish && best.type === 'shoot') && !(boxFin && dGoal <= 17.5 * K && best.type === 'shoot') && best.type !== 'carry' && this.rng.float() < 0.08 * (1 - steady)) {
      if (best.type === 'cross' && this.tacticalMechanics && this.openPlay.phase === 'open') this.metrics?.crossCanceled(p.ti, 'control')
      best = { type: 'carry', score: sCarry }
    }

    // 战术犯规会立即切入死球阶段；记录前保留原开放状态。
    const observedCross = best.type === 'cross' && this.tacticalMechanics && this.openPlay.phase === 'open'
    if (this.contact && best.type !== 'carry' && !(this.setPiece && this.setPiece.taker === p.pid) && this.tacticalFoul(p)) {
      if (observedCross) this.metrics?.crossCanceled(p.ti, 'foul')
      return
    }

    if (this.boxObserver) {
      const K2 = this.spec.K
      const oppTeam = this.other(t)
      const inOppBox = this.inBoxOf(oppTeam, p.pos)
      if (inOppBox || dGoal <= 24 * K2) {
        const laneView = this.analyzeBoxLanes(p, opps, finish)
        const aim = best.type === 'pass' ? (best.target ?? best.mate.pos) : undefined
        const mateInBox = aim ? this.inBoxOf(oppTeam, aim) : false
        const isBackpass = !!aim && (aim.x - p.pos.x) * dir < -1.5 * K2
        const passLeftBox = !!aim && inOppBox && !mateInBox
        const isPingPong = best.type === 'pass' && p.lastPasser === best.mate.pid && (this.time - (p.lastPassAt ?? -99)) < 5.5
        const isBreakaway = finish.distance <= 24 * K2 && finish.angle >= 0.22 && laneView.frontBlockers === 0
          && (opps.filter((o) => o.role !== 'GK' && (o.pos.x - p.pos.x) * dir > 0.2 && (this.oppGoalOf(t).x - o.pos.x) * dir >= -0.5 && Math.abs(o.pos.y - p.pos.y) < 5).length === 0)
        this.boxObserver({
          time: this.time,
          ti: p.ti,
          pid: p.pid,
          pos: { x: p.pos.x, y: p.pos.y },
          dGoal,
          inOppBox,
          angle: finish.angle,
          press,
          shotPress: laneView.shotPress,
          blockers: finish.blockers,
          frontBlockers: laneView.frontBlockers,
          keeperDist: laneView.keeperDist,
          centerClear: laneView.centerLane,
          bestFieldLane: laneView.bestFieldLane,
          bestRayQuality: laneView.bestRayQuality,
          hasNeutralLane: laneView.hasReasonableShot,
          isBreakaway,
          isOpenGoal: laneView.openGoal,
          action: best.type,
          ...(aim ? { matePos: { x: aim.x, y: aim.y } } : {}),
          mateInBox,
          isBackpass,
          passLeftBox,
          isPingPong,
          shootPref: p.prefs?.shoot ?? 0,
        })
      }
    }

    if (best.type === 'shoot') this.execShot(p, press)
    else if (best.type === 'pass') this.execPass(p, best.mate, press, best.target)
    else if (best.type === 'cross') this.execCross(p, best.mate, best.spot)
    else if (best.type === 'clear') this.execClear(p)
    else this.execCarry(p)
  }

  /** simV2：中圈开球 / 界外球 / 非射程任意球 / 无门将球门球强制出一脚球，禁止违例带球。 */
  private execForcedRestartKick(p: PesPlayer, kind: PesSetPiece['type'], opps: PesPlayer[], shortReceiverId?: string): boolean {
    const K = this.spec.K
    const t = this.teams[p.ti]
    if (kind === 'fk' && shortReceiverId) {
      const plannedShort = t.players.find(mate => mate !== p && mate.stun <= 0 && sourceIdOfRef(mate.ref ?? '') === shortReceiverId
        && dist(p.pos, mate.pos) >= 1.5 && dist(p.pos, mate.pos) <= 50 * K && !this.isOffside(t, mate))
      if (plannedShort) {
        this.execPass(p, plannedShort, 0.05, undefined, false)
        return true
      }
    }
    let best: PesPlayer | null = null
    let bestScore = -1e9
    for (const mate of t.players) {
      if (mate === p || mate.stun > 0) continue
      const d = dist(p.pos, mate.pos)
      if (d < 1.5 || d > (kind === 'throwin' ? 28 : 50) * K) continue
      if (kind !== 'throwin' && this.isOffside(t, mate)) continue
      const open = this.nearestOpp(mate.pos, opps)
      const lane = this.laneClearance(p.pos, mate.pos, opps)
      const fwd = (mate.pos.x - p.pos.x) * t.dir
      let score = 0.35 * clamp01(open / 8) + 0.35 * clamp01(lane / 3.5) + 0.25 * clamp01(1 - d / (32 * K))
      if (kind === 'kickoff') {
        // 中圈开球优先短传给身旁中场/搭档，不长传乱开
        score += d < 18 * K ? 0.35 : -0.35
        if (mate.role === 'GK') score -= 0.8
      } else if (kind === 'throwin') {
        // 界外球优先找近端空位队友
        score += 0.15 * clamp01((fwd + 6 * K) / (20 * K))
        if (mate.role === 'GK') score -= 0.5
      } else {
        score += 0.22 * clamp01(fwd / (26 * K))
        if (mate.role === 'GK') score -= 0.35
      }
      if (score > bestScore) {
        bestScore = score
        best = mate
      }
    }
    if (best) {
      this.execPass(p, best, 0.05, undefined, kind === 'throwin')
      return true
    }
    this.execClear(p)
    return true
  }

  /** 战术犯规：返回 true 表示犯规了，这次出球作废。 */
  private tacticalFoul(carrier: PesPlayer): boolean {
    const v = this.contact!.tacticalFoul(this, carrier)
    if (!v) return false
    this.awardFoul(this.players[v.defender], carrier, v)
    return true
  }

  /* ---- 传中 ---- */
  private crossOption(p: PesPlayer, press: number): { score: number; mate: PesPlayer; spot: Vec2 } | null {
    const P = this.spec
    if (p.slot === 0) return null
    const t = this.teams[p.ti]
    const dir = t.dir
    const toLine = P.HL - p.pos.x * dir
    const v2 = t.tactics.instructions
    const openTactical = this.tacticalMechanics && this.openPlay.phase === 'open' && !!v2
    const early = openTactical && v2?.advanced?.possession?.crossTiming === 'early'
    const crossPref = this.pref(p, 'cross')
    // 下底传中：要带到更靠近底线才起球；提前传中：45° 区域就起球。
    const byline = this.pref(p, 'byline')
    const earlyCross = this.pref(p, 'earlyCross')
    const exec = execution(p.familiarity ?? 1, this.tacticsParams)
    const reb = !!this.rules.rebalanceV2
    const limit = clamp((early ? lerp(0.27, 0.35, exec) : (reb ? 0.31 : 0.27)) + crossPref * 0.06 - byline * 0.08 + earlyCross * 0.08, 0.12, 0.45)
    const lateralMin = reb ? P.PEN_W / 2 - 3.5 : P.PEN_W / 2 - 1
    if (toLine > limit * P.L || Math.abs(p.pos.y) < lateralMin) return null
    const inBox = (q: PesPlayer): boolean => P.HL - q.pos.x * dir < P.PEN_D + 2 && Math.abs(q.pos.y) < P.PEN_W / 2 + 1
    const mates = t.players.filter((q) => q !== p && q.slot !== 0 && q.stun <= 0 && inBox(q) && !this.isOffside(t, q))
    if (!mates.length) return null
    const g = this.oppGoalOf(t)
    const spot = { x: g.x - dir * this.penaltySpotDepth(), y: -Math.sign(p.pos.y || 1) * 1.8 }
    // 抢点包抄 / 争顶支点的队友优先被选为传中目标。
    const cue = (q: PesPlayer): number => dist(q.pos, spot) - 3 * (this.pref(q, 'poach') + this.pref(q, 'aerialTarget'))
    let mate = mates[0]
    for (const q of mates) if (cue(q) < cue(mate)) mate = q
    const defenders = this.other(t).players.filter((o) => o.slot !== 0 && P.HL - o.pos.x * dir < P.PEN_D + 2 && Math.abs(o.pos.y) < P.PEN_W / 2 + 1).length
    const baseConst = reb ? (openTactical ? 0.56 : 0.50) : (openTactical ? 0.42 : 0.34)
    const wingBonus = openTactical && v2?.possession.focus === 'wing'
      ? 0.05 * execution(p.familiarity ?? 1, this.tacticsParams, INSTRUCTION_DIFFICULTY.focus)
      : 0
    const defPen = reb ? 0.03 * Math.min(3, defenders) : 0.05 * defenders
    const base = baseConst + 0.07 * Math.min(3, mates.length) + 0.12 * press - defPen + wingBonus
    const bias = early ? 0.12 * exec : 0
    const prefBonus = crossPref <= -0.99 ? -0.32 : crossPref * 0.24
    // 下底后起球更坚决（倒三角）；提前传中在离底线较远时加分。
    const styleBonus = (byline > 0 ? byline * 0.10 * clamp01(1 - toLine / (0.16 * P.L)) : 0)
      + (earlyCross > 0 ? earlyCross * 0.08 * clamp01((toLine - 0.18 * P.L) / (0.12 * P.L)) : 0)
    return { score: base + bias + prefBonus + styleBonus, mate, spot }
  }

  /** 传中出脚：成败走结算内核（passModel 的 cross 型），到位后落点争顶，攻方赢了直接头球攻门。 */
  private execCross(p: PesPlayer, mate: PesPlayer, spot: Vec2, setPiece = false): void {
    // 结算、跑位和争顶都用「按实际飞行推演出的首次触地点」；出脚仍瞄标称点。
    const team = this.teams[p.ti]
    const landing = isStandardMatchEnvironment(this.environment) ? spot : this.predictCrossLanding(p.pos, spot, team?.weatherStage, !!team?.weatherHomeAdvantage).to
    const verdict = this.contact!.pass(this, p, mate, landing, 'cross', setPiece, false)
    if (!setPiece && this.tacticalMechanics && this.openPlay.phase === 'open') this.metrics?.cross(p.ti, verdict.result === 'ok')
    const aim = this.stagePassAim(p, spot.x, spot.y, verdict)
    this.launchCross(p, aim, mate.pid, verdict.result, true, verdict.interceptor, setPiece || !!this.ball.restartStart)
    delete this.ball.restartStart
    if (this.ball.meta && verdict.delivery) {
      this.ball.meta.delivery = verdict.delivery
      this.ball.meta.runTrace = verdict.runTrace
    }
    if (verdict.result === 'ok') this.sendRunners(p, landing, 3)
    this.event('pass', p.ti, [p.pid, mate.pid], undefined, {
      kind: 'cross', result: verdict.result, p: Math.round(verdict.p * 1000) / 1000, ...(verdict.interceptor >= 0 ? { icpt: verdict.interceptor } : {}), ...(setPiece ? { setPiece: true } : {}),
    })
    p.mode = 'idle'
  }

  private predictCrossLanding(from: Vec2, nominal: Vec2, weatherStage?: number, isHome = false): { to: Vec2; seconds: number } {
    return this.predictFirstGroundContact(crossLaunch(from, nominal), weatherStage, isHome)
  }

  private predictFirstGroundContact(flight: AirborneBall, weatherStage?: number, isHome = false): { to: Vec2; seconds: number } {
    const ball = { ...flight }
    const dt = this.spec.DT
    const physics = this.envPhysics
    const windScale = effectiveWeatherWindScale(weatherStage, isHome)
    const windAx = physics.windX * physics.windAccel * windScale
    const windAy = physics.windY * physics.windAccel * windScale
    let seconds = 0
    while (seconds < 6 && (ball.z > 0.01 || ball.vz > 0.01)) {
      advanceAirVelocity(ball, dt, windAx, windAy)
      ball.x += ball.vx * dt
      ball.y += ball.vy * dt
      seconds += dt
      if (ball.z === 0) break
    }
    return { to: { x: ball.x, y: ball.y }, seconds }
  }

  /** 传中时禁区里空中能力好的队员冲点。 */
  private sendRunners(from: PesPlayer, spot: Vec2, count: number): void {
    const t = this.teams[from.ti]
    const heads = t.players.filter((q) => q !== from && q.slot !== 0).sort((a, c) => (c.ab.air ?? 0) - (a.ab.air ?? 0))
    const runners = heads.filter((q) => dist(q.pos, spot) < 20).slice(0, count)
    for (const q of runners) {
      q.runTarget = { x: spot.x + (this.rng.float() - 0.5) * 3, y: spot.y + (this.rng.float() - 0.5) * 4 }
      q.runUntil = this.time + 3
      q.mode = 'run'
    }
  }

  /** 任意球：射程内直接射门，再远一点传中到禁区；返回 false 表示照常处理（短传开出）。 */
  private freeKickPlay(p: PesPlayer, cached?: ResolvedRoutine): boolean {
    const P = this.spec
    const t = this.teams[p.ti]
    const fk = t.setPiecePlan?.freeKicks
    const preview = cached ?? this.routineFor(t, this.routineKindFor('fk', p.pos, t), p.pos, 'attack', this.routineSide(p.pos, t.dir), t.dir)?.preview
    const routineDelivery = preview?.delivery
    const routineTarget = preview?.target === 'near' ? 'near_post'
      : preview?.target === 'far' ? 'far_post'
        : preview?.target === 'central' ? 'penalty_spot'
          : routineDelivery === 'inswing' ? 'near_post'
            : routineDelivery === 'outswing' ? 'far_post'
              : undefined
    const toGoalUnits = dist(p.pos, this.oppGoalOf(t)) * (100 / P.L)
    const lateralUnits = Math.abs(p.pos.y) * (64 / P.W)
    const extra = this.v2 ? (this.contact?.freeKickExtraRange?.(this, p) ?? 0) : 0
    const shotRange = this.v2 ? FREE_KICK_SHOT_RANGE_V2 + extra : FREE_KICK_SHOT_RANGE
    const lateralLimit = this.v2 ? FREE_KICK_SHOT_LATERAL_V2 + extra * 0.5 : 22
    // 教练部署只改“打门/传中/快发”的优先级，不扩射程、不改结算概率。
    const preference = preview
      ? routineDelivery === 'short' ? 'pass'
        : routineDelivery === 'inswing' || routineDelivery === 'outswing' ? 'cross'
          : routineDelivery === 'shot' ? 'shoot'
            : 'auto'
      : fk?.preference ?? 'auto'
    if (preference !== 'cross' && preference !== 'pass' && toGoalUnits < shotRange && lateralUnits < lateralLimit) {
      this.execShot(p, 0, { header: false, penalty: false, freeKick: true })
      return true
    }
    const maxDeliveryRange = preview?.kind === 'deep_fk' && (routineDelivery === 'inswing' || routineDelivery === 'outswing' || preview.target !== 'auto')
      ? 68
      : FREE_KICK_DELIVERY_RANGE
    if (preference !== 'pass' && toGoalUnits < maxDeliveryRange) {
      const g = this.oppGoalOf(t)
      const target = routineTarget ?? (fk?.crossTarget && fk.crossTarget !== 'auto' ? fk.crossTarget : 'auto')
      // 'auto' 保留原来略带一侧的落点（逐位兼容旧行为）；显式落点是教练的选择。
      const spot = target === 'auto'
        ? { x: g.x - t.dir * this.penaltySpotDepth(), y: -Math.sign(p.pos.y || 1) * 1.8 }
        : deliverySpotByTarget(target === 'penalty_spot' ? 'penalty_spot' : target, {
            goalX: g.x,
            dir: t.dir,
            goalY: g.y,
            ballY: p.pos.y,
            defaultDepth: this.penaltySpotDepth(),
            unitY: P.W / 64,
            width: P.W,
            margin: 1.5,
          })
      const blockedForCross = preview
        ? new Set(preview.assignments.filter(a => a.instruction === 'stay_back' || a.instruction === 'cover_outlet' || a.instruction === 'short_support' || (!a.fallbackApplied && a.instruction === 'stay_if_needed')).map(a => a.playerId))
        : null
      const mates = t.players.filter((q) => q !== p && q.slot !== 0 && (!blockedForCross || !blockedForCross.has(sourceIdOfRef(q.ref ?? ''))))
      const fallbackMates = mates.length ? mates : t.players.filter((q) => q !== p && q.slot !== 0)
      if (!fallbackMates.length) return false
      let mate = fallbackMates[0]
      for (const q of fallbackMates) if (dist(q.pos, spot) < dist(mate.pos, spot)) mate = q
      this.execCross(p, mate, spot, true)
      return true
    }
    return false
  }

  /* ---- 高球落点争顶 ---- */
  private inImprintBox(p: PesPlayer, at: Vec2): boolean {
    const depth = (this.spec.HL + at.x * this.teams[p.ti].dir) * 100 / this.spec.L
    return depth >= 0 && depth <= 16 && Math.abs(at.y) * 64 / this.spec.W <= 14
  }
  private diagonalKeeper(p: PesPlayer | undefined, at: Vec2): boolean {
    const player = p && this.contact?.gamePlayer?.(p.pid)
    return !!p && !!player && imprint.active(player, 'claim-cross') && imprint.rating(player) === 5.5 && this.inImprintBox(p, at)
  }
  private headerClearer(p: PesPlayer, at: Vec2): boolean {
    const player = this.contact?.gamePlayer?.(p.pid)
    return !!player && imprint.active(player, 'clear-the-air') && this.inImprintBox(p, at)
  }
  private aerialDuel(): boolean {
    const b = this.ball
    const mt = b.meta!
    mt.aerialDone = true
    const attTi = this.players[mt.from].ti
    // 球还有 0.2–0.3 秒落地：按预计落点算谁够得着（跳起争顶的是落点附近的人）
    const fall = (b.vz + Math.sqrt(b.vz * b.vz + 19.62 * Math.max(0, b.z))) / 9.81
    const attTeam = this.teams[attTi]
    const land = b.meta?.type === 'shot' || isStandardMatchEnvironment(this.environment)
      ? { x: b.x + b.vx * fall, y: b.y + b.vy * fall }
      : this.predictFirstGroundContact(b, attTeam?.weatherStage, !!attTeam?.weatherHomeAdvantage).to
    const att: PesPlayer[] = []
    const def: PesPlayer[] = []
    const defTeam = this.teams[1 - attTi]
    const landInDefBox = this.inBoxOf(defTeam, land)
    const reb = !!this.rules.rebalanceV2
    for (const t of this.teams) {
      for (const q of t.players) {
        if (q.stun > 0) continue
        const reach = q.slot === 0
          ? (reb && q.ti !== attTi && landInDefBox ? 5.0 + 2.0 * q.ab.handling : 4.2)
          : (reb && landInDefBox ? 3.8 : 3.0)
        if (dist(q.pos, land) > reach) continue
        if (q.ti === attTi) att.push(q)
        else def.push(q)
      }
    }
    if (!att.length && !def.length) return false
    // 非传中的高球只有在「高球清场」/彩色「高球裁决」的球员够得着落点，或 rebalanceV2 下高球飞入本方禁区时才升格为争顶。
    const boxLoftDuel = reb && !!mt.loft && landInDefBox && def.length > 0
    if (!mt.cross && !boxLoftDuel && !def.some((p) => (mt.diagonal && this.diagonalKeeper(p, land)) || this.headerClearer(p, land))) return false
    const winner = this.contact!.aerial(this, att, def, land, attTi)
    if (winner < 0) return false
    const q = this.players[winner]
    if (mt.type === 'pass' && mt.intended === q.pid && mt.offside) {
      this.teams[q.ti].stats.offsides++
      this.event('offside', q.ti, [q.pid])
      this.setRestart('fk', { ...q.pos }, this.teams[1 - q.ti])
      return true
    }
    this.event('aerial', q.ti, [q.pid], undefined, { attacking: q.ti === attTi })
    const t = this.teams[q.ti]
    // 攻方在禁区附近赢得高球：直接头球攻门
    if (!mt.setPiece && q.ti === attTi && mt.intended === q.pid) this.contact?.imprintClaim?.(this, q, mt, false)
    if (!mt.setPiece && q.ti !== attTi) {
      const mp = this.contact?.gamePlayer?.(q.pid)
      const inBox = this.inImprintBox(q, land)
      if (mp && inBox && (mt.cross || mt.diagonal || mt.defensiveHigh || this.headerClearer(q, land))) {
        if (q.slot === 0 && (mt.cross || (mt.diagonal && this.diagonalKeeper(q, land)))) imprint.count(mp, 'claim-cross')
        // 《高球清场》本人赢下禁区第一点时头球解围；其他防守者照旧控球或直接顶出危险区。
        if (q.slot !== 0 && imprint.active(mp, 'clear-the-air')) {
          this.execClear(q)
          b.z = 1.6
          if (b.meta) b.meta.clearHeader = q.pid
          return true
        }
      }
    }
    if (q.ti === attTi && q.slot !== 0 && dist(q.pos, this.oppGoalOf(t)) * (100 / this.spec.L) <= 24) {
      q.noClaim = 0
      b.owner = -1
      this.execShot(q, 0.3, { header: true, penalty: false, freeKick: false })
      return true
    }
    if (mt.type === 'pass' && mt.from >= 0 && this.players[mt.from].ti === q.ti && mt.from !== q.pid) t.stats.passesOk++
    b.owner = q.pid
    b.meta = null
    b.z = 0
    b.vx = b.vy = b.vz = 0
    b.lastTouch = q.pid
    b.looseT = 0
    q.holdUntil = this.time + 0.45 + this.rng.float() * 0.4
    q.touches++
    q.noClaim = 0
    return true
  }

  /** 传球类型：传中 / 身后球 / 长传 / 短传（决定基础成功率）。 */
  private passKind(p: PesPlayer, mate: PesPlayer): PassKind {
    const t = this.teams[p.ti]
    const opp = this.other(t)
    const P = this.spec
    const K = P.K
    const fwd = (mate.pos.x - p.pos.x) * t.dir
    if (this.rules.rebalanceV2 && p.slot !== 0 && mate.role !== 'GK') {
      // 进攻三区边路向禁区中路斜传：归为传中，打通边路传中技能触发链
      const fromFlank = Math.abs(p.pos.y) >= P.PEN_W / 2 - 2.5 && p.pos.x * t.dir > P.HL - 32 * K
      const toBox = Math.abs(mate.pos.y) < P.PEN_W / 2 && (P.HL - mate.pos.x * t.dir) < P.PEN_D + 4 * K
      if (fromFlank && toBox) return 'cross'
      // 超过 30m 的挑传长球保留 'long' 归类（与末尾 >30m 及结算内核 30m 高弧线一致），避免把越顶反击长传误降格为贴地直塞（p0=0.60）。
      const passMeters = dist(p.pos, mate.pos) * (100 / P.L)
      if (passMeters > 30) return 'long'
      // 向前穿透防线或找前插冲刺队友：归为直塞
      const secondLast = this.secondLastLx(t, opp)
      if (fwd > 6 * K && (mate.pos.x * t.dir > secondLast - 4 * K || (mate.mode === 'run' && mate.pos.x * t.dir > 0))) return 'through'
    }
    if (mate.role !== 'GK' && mate.pos.x * t.dir > this.secondLastLx(t, opp) - 0.5 && fwd > 4) return 'through'
    return dist(p.pos, mate.pos) * (100 / P.L) > 30 ? 'long' : 'short'
  }

  /** 传球结果 → 球实际瞄向哪里：被拦截时瞄向拦截者所在的线上点，传丢时偏离 3–7 米，出界时真正打向界外。 */
  private stagePassAim(p: PesPlayer, tx: number, ty: number, v: PassVerdict): Vec2 {
    const P = this.spec
    if (v.result === 'icpt' && v.interceptor >= 0) {
      const icpt = this.players[v.interceptor]
      const ix = this.v2 ? icpt.pos.x + icpt.vel.x * 0.2 : icpt.pos.x
      const iy = this.v2 ? icpt.pos.y + icpt.vel.y * 0.2 : icpt.pos.y
      const vx = tx - p.pos.x
      const vy = ty - p.pos.y
      const vv = vx * vx + vy * vy || 1
      const uu = clamp(((ix - p.pos.x) * vx + (iy - p.pos.y) * vy) / vv, 0.25, 0.9)
      tx = p.pos.x + vx * uu
      ty = p.pos.y + vy * uu
    } else if (v.result === 'miss') {
      const sd = this.rng.float() < 0.5 ? -1 : 1
      const off = 3.2 + this.rng.float() * 3.5
      const un = norm(tx - p.pos.x, ty - p.pos.y)
      tx += -un.y * sd * off + un.x * (this.rng.float() - 0.3) * off
      ty += un.x * sd * off + un.y * (this.rng.float() - 0.3) * off
    } else if (v.result === 'out') {
      const un = norm(tx - p.pos.x, ty - p.pos.y)
      if (this.v2) {
        // 沿传球射线求到边线/底线外 2.5m 的交点；若太远（中圈横传）则偏向更近的边线外，确保球真正滚出界而非卡在场内
        const bx = P.HL + 2.5
        const by = P.HW + 2.5
        const txHit = Math.abs(un.x) > 1e-4 ? ((un.x > 0 ? bx : -bx) - p.pos.x) / un.x : 1e9
        const tyHit = Math.abs(un.y) > 1e-4 ? ((un.y > 0 ? by : -by) - p.pos.y) / un.y : 1e9
        const hit = Math.min(txHit > 0 ? txHit : 1e9, tyHit > 0 ? tyHit : 1e9)
        if (hit <= 36 * P.K) {
          tx = p.pos.x + un.x * hit
          ty = p.pos.y + un.y * hit
        } else {
          const sideSign = ty !== 0 ? Math.sign(ty) : (p.pos.y >= 0 ? 1 : -1)
          tx = clamp(p.pos.x + (tx - p.pos.x) * 1.25, -P.HL + 4, P.HL - 4)
          ty = sideSign * by
        }
      } else {
        tx += un.x * 12
        ty += un.y * 12
      }
    }
    if (v.result === 'miss' || v.result === 'out') {
      const m = v.result === 'out' ? 3 : 2
      return { x: clamp(tx, -P.HL - m, P.HL + m), y: clamp(ty, -P.HW - m, P.HW + m) }
    }
    return { x: clamp(tx, -P.HL + 0.5, P.HL - 0.5), y: clamp(ty, -P.HW + 0.5, P.HW - 0.5) }
  }

  private finishingContext(p: PesPlayer, opps: PesPlayer[]): FinishView {
    const P = this.spec
    const K = P.K
    const t = this.teams[p.ti]
    const g = this.oppGoalOf(t)
    const depth = (g.x - p.pos.x) * t.dir
    const distance = dist(p.pos, g)
    const angle = depth > 0 ? Math.atan2(P.GOAL_HALF - p.pos.y, depth) - Math.atan2(-P.GOAL_HALF - p.pos.y, depth) : 0
    // 只考虑真正处在出脚前方的后卫。追兵/肩并肩的球员仍影响压力，但不是射门封堵者。
    const defenders = opps.filter((o) => o.role !== 'GK'
      && (o.pos.x - p.pos.x) * t.dir > 0.25 && (g.x - o.pos.x) * t.dir >= -0.5)
    let blockers = 0
    if (depth > 0) {
      for (const o of defenders) {
        const progress = (o.pos.x - p.pos.x) * t.dir / depth
        if (progress < 1 && Math.abs(o.pos.y - p.pos.y * (1 - progress)) < 2 + P.GOAL_HALF * progress) {
          blockers++
        }
      }
    }
    const blocked = depth <= 0 || blockers > 0
    const keeper = opps.find((o) => o.role === 'GK')
    const clearRange = this.rules.longShotBoost ? 36 * K : 28 * K
    return {
      distance,
      depth,
      angle,
      defenders,
      blockers,
      keeperDistance: keeper ? dist(p.pos, keeper.pos) : Infinity,
      clear: distance <= clearRange && angle >= 0.25 && !blocked,
    }
  }

  /** 多射线球门线路与方向性防守威胁分析（纯几何只读计算，不修改状态或随机数）。 */
  private analyzeBoxLanes(p: PesPlayer, opps: PesPlayer[], finish: FinishView): BoxLaneView {
    const P = this.spec
    const K = P.K
    const t = this.teams[p.ti]
    const dir = t.dir
    const g = this.oppGoalOf(t)
    const dGoal = finish.distance
    const invD = dGoal > 1e-4 ? 1 / dGoal : 1
    const gx = dGoal > 1e-4 ? (g.x - p.pos.x) * invD : dir
    const gy = dGoal > 1e-4 ? (g.y - p.pos.y) * invD : 0

    let shotPressSum = 0
    let tackleUrgency = 0
    let chaseUrgency = 0
    for (let i = 0; i < opps.length; i++) {
      const o = opps[i]
      if (o.role === 'GK') continue
      const rx = o.pos.x - p.pos.x
      const ry = o.pos.y - p.pos.y
      const d2 = rx * rx + ry * ry
      if (d2 >= 56.25) continue
      const dd = Math.sqrt(d2)
      const align = dd > 1e-4 ? (rx * gx + ry * gy) / dd : 1
      const prox = dd < 7 ? 1 - dd / 7 : 0
      const w = align >= 0.35 ? 1.0 : align >= -0.20 ? 0.42 : align >= -0.70 ? 0.18 : 0.06
      shotPressSum += prox * w
      if (dd < 2.65) {
        const tu = align >= -0.35 ? clamp01((2.65 - dd) / 1.25) : clamp01((2.20 - dd) / 1.05) * 0.85
        if (tu > tackleUrgency) tackleUrgency = tu
      }
      if (align < -0.15 && dd < 5.5) {
        const cu = clamp01((5.5 - dd) / 3.8)
        if (cu > chaseUrgency) chaseUrgency = cu
      }
    }
    const shotPress = clamp01(shotPressSum / 2.2)

    const frontDefs = finish.defenders
    let frontBlockers = 0
    if (finish.depth > 0) {
      for (const o of frontDefs) {
        const progress = (o.pos.x - p.pos.x) * dir / finish.depth
        if (progress < 1 && Math.abs(o.pos.y - p.pos.y * (1 - progress)) < 1.2 + P.GOAL_HALF * 0.72 * progress) {
          frontBlockers++
        }
      }
    }

    const keeper = opps.find((o) => o.role === 'GK')
    const keeperDist = keeper ? dist(p.pos, keeper.pos) : Infinity
    const keeperInFront = !!keeper && (keeper.pos.x - p.pos.x) * dir > -0.3
    const gkShadow = 0.85 + 0.65 * clamp01((7 - keeperDist) / 6)

    const GH = P.GOAL_HALF
    const rays: readonly [number, number][] = [
      [0, 1],
      [-0.45 * GH, 0.96],
      [0.45 * GH, 0.96],
      [-0.82 * GH, 0.88],
      [0.82 * GH, 0.88],
    ]
    let centerLane = 0
    let bestFieldLane = 0
    let bestFieldOpen = 0
    let bestGkOpen = 0
    let bestRayQuality = 0
    let bestGkSegOnOpen = 0
    let bestRayGkOpen = 1
    let openRays = 0
    for (let i = 0; i < rays.length; i++) {
      const [ty, aw] = rays[i]
      const fl = this.laneClearance(p.pos, { x: g.x, y: ty }, frontDefs)
      if (i === 0) centerLane = fl
      const fBounded = fl > 99 ? 4.0 : fl
      if (fBounded > bestFieldLane) bestFieldLane = fBounded
      const outOpen = clamp01((fBounded - 0.45) / 1.35)
      let gkOpen = 1
      let gkSeg = 99
      if (keeperInFront && keeper) {
        gkSeg = segDist(keeper.pos.x, keeper.pos.y, p.pos.x, p.pos.y, g.x, ty)
        gkOpen = clamp((gkSeg - 0.30 * gkShadow) / (1.30 * gkShadow), 0.25, 1.0)
      }
      const rayQ = outOpen * gkOpen * aw
      if (outOpen > bestFieldOpen) bestFieldOpen = outOpen
      if (gkOpen > bestGkOpen) bestGkOpen = gkOpen
      if (rayQ > bestRayQuality) {
        bestRayQuality = rayQ
        bestGkSegOnOpen = gkSeg
        bestRayGkOpen = gkOpen
      }
      if (fBounded >= 1.10 && gkOpen >= 0.45) openRays++
    }

    const openGoalGkSeg = this.rules.boxFinishingV2 ? 3.3 : 2.5
    const openGoal = finish.depth > 0.4 * K && finish.distance <= 20 * K && finish.angle >= 0.20 && bestFieldLane >= 1.25 && (
      !keeper
      || (keeper.pos.x - p.pos.x) * dir < -0.4
      || (dist(keeper.pos, g) > 8 * K && keeperDist > 3.2)
      || (Math.abs(keeper.pos.y) > P.GOAL_HALF + 0.9 && bestFieldLane >= 1.2)
      || bestGkSegOnOpen >= openGoalGkSeg
    )
    const hasReasonableShot = finish.depth > 0.4 * K
      && finish.distance <= 16.5 * K
      && finish.angle >= 0.16
      && (bestFieldLane >= 1.12 || (finish.distance <= 7.5 * K && bestFieldLane >= 0.82))

    return {
      bestFieldLane,
      centerLane: centerLane > 99 ? 4.0 : centerLane,
      bestRayQuality,
      bestFieldOpen,
      bestGkOpen,
      bestRayGkOpen,
      openRays,
      openGoal,
      hasReasonableShot,
      frontBlockers,
      shotPress,
      tackleUrgency,
      chaseUrgency,
      keeperDist,
    }
  }

  /** 前场单刀/1v1 突破窗口：距球门 26m 内、射门扇面内至多 1 名防守者且正前方有明显推进空间。 */
  private isBreakawayDrive(p: PesPlayer, press: number, opps: PesPlayer[], finish: FinishView): boolean {
    if (!this.forwardProgression || this.rules.directFinishing !== true) return false
    const K = this.spec.K
    const dir = this.teams[p.ti].dir
    if (finish.distance > 26 * K || finish.angle < 0.22 || finish.blockers > 1 || press >= 0.65) return false
    const ahead = { x: p.pos.x + dir * 5.5, y: p.pos.y }
    return this.nearestOpp(ahead, opps) >= 3.2
  }

  private hasCloseFinishLane(p: PesPlayer, finish: FinishView): boolean {
    const P = this.spec
    if (finish.clear) return true
    // 中路被挡时也检查两个门角；门将威胁已计入原来的射门评分。
    const goal = this.oppGoalOf(this.teams[p.ti])
    const corner = P.GOAL_HALF * 0.82
    return this.laneClearance(p.pos, { x: goal.x, y: -corner }, finish.defenders) >= 1.8
      || this.laneClearance(p.pos, { x: goal.x, y: corner }, finish.defenders) >= 1.8
  }

  /** 对受阻射门保留配合选择；清晰单刀与极近门前不受机械惩罚。 */
  private contestedShotPenalty(finish: FinishView, press: number, laneView?: BoxLaneView): number {
    if (!this.rules.shotDecisionCaution) return 0
    if (this.rules.boxFinishing && this.v2 && this.rules.directFinishing === true && laneView) {
      const K = this.spec.K
      const d = finish.distance ?? 0
      if (laneView.openGoal || (finish.clear && d <= 17 * K && laneView.shotPress < 0.35)) return 0
      const occ = 1 - laneView.bestFieldOpen
      const sp = clamp01(laneView.shotPress)
      let difficulty: number
      if (d <= 6 * K) {
        difficulty = 0.02 + 0.14 * occ + 0.08 * sp
      } else if (d <= 12 * K) {
        difficulty = 0.05 + 0.30 * occ + 0.14 * sp * (0.40 + 0.60 * occ)
      } else if (d <= 16.5 * K) {
        const d12 = 0.05 + 0.30 * occ + 0.14 * sp * (0.40 + 0.60 * occ)
        const d165 = 0.22 + 0.38 * occ + 0.18 * sp
        difficulty = lerp(d12, d165, (d - 12 * K) / (4.5 * K))
      } else if (d <= 22 * K) {
        const edgeFrac = (d - 16.5 * K) / (5.5 * K)
        if (finish.clear && laneView.bestFieldOpen >= 0.82 && sp < 0.20) {
          difficulty = lerp(0.06, 0.18, edgeFrac) + 0.08 * sp
        } else {
          const d165 = 0.22 + 0.38 * occ + 0.18 * sp
          const d22 = 0.48 + 0.26 * occ + 0.18 * sp
          difficulty = lerp(d165, d22, edgeFrac)
        }
      } else {
        difficulty = 0.48 + 0.26 * occ + 0.18 * clamp01(Math.max(sp, press))
      }
      if (d <= 16.5 * K && (laneView.tackleUrgency > 0.45 || laneView.chaseUrgency > 0.55)) {
        difficulty *= 0.68
      }
      if (this.rules.longShotBoost && d > 16.5 * K) {
        difficulty *= 0.45
      }
      return clamp01(this.rules.shotDecisionCaution) * clamp01(difficulty)
    }
    if (this.rules.rebalanceV2) {
      const d = finish.distance ?? 0
      if (finish.clear && d <= 17 * this.spec.K && press < 0.35) return 0
      const distExtra = clamp01((d - 15 * this.spec.K) / (12 * this.spec.K)) * 0.14
      const nearScale = press < 0.25 && finish.blockers <= 1 ? clamp01((d - 12 * this.spec.K) / (4 * this.spec.K)) : 1
      const difficulty = clamp01((0.47 + distExtra + 0.20 * clamp01(press) + 0.14 * Math.min(2, finish.blockers)) * nearScale)
      return clamp01(this.rules.shotDecisionCaution) * difficulty
    }
    if (finish.clear) return 0
    const difficulty = clamp01(0.4 + 0.2 * clamp01(press) + 0.15 * Math.min(2, finish.blockers))
    return clamp01(this.rules.shotDecisionCaution) * difficulty
  }

  private closeFinishPassValue(p: PesPlayer, aim: Vec2, value: number, finishBias: number): number {
    const backPass = (aim.x - p.pos.x) * this.teams[p.ti].dir < -2 * this.spec.K
    const shootPref = this.pref(p, 'shoot')
    const backPenalty = shootPref === 0 ? 0.85 : clamp(0.85 + Math.max(0, shootPref) * 0.12 - Math.max(0, -shootPref) * 0.25, 0.45, 0.98)
    const fwdPenalty = shootPref === 0 ? 0.70 : clamp(0.70 + Math.max(0, shootPref) * 0.12 - Math.max(0, -shootPref) * 0.25, 0.35, 0.92)
    return value <= 0 ? value : value * (1 - finishBias * (backPass ? backPenalty : fwdPenalty))
  }

  private isFinishingAssist(p: PesPlayer, mate: PesPlayer, opps: PesPlayer[], ownShot: number, pLaneView?: BoxLaneView): boolean {
    const K = this.spec.K
    // 单刀时只接受近距离、能立刻形成明显更好终结的做球，不能把“后方无人”当机会。
    if (mate.role === 'GK' || mate.stun > 0 || mate.shotCd > 0
      || dist(p.pos, mate.pos) > (this.rules.boxFinishing ? 18 : 16) * K || this.isOffside(this.teams[p.ti], mate)) return false
    const receiver = this.finishingContext(mate, opps)
    const shootPref = this.pref(p, 'shoot')
    if (this.rules.boxFinishing && this.v2 && this.rules.directFinishing === true) {
      if (receiver.distance > 18.5 * K || this.laneClearance(p.pos, mate.pos, opps) <= 1.35) return false
      const pCtx = this.finishingContext(p, opps)
      const pLane = pLaneView ?? this.analyzeBoxLanes(p, opps, pCtx)
      const mLane = this.analyzeBoxLanes(mate, opps, receiver)
      if (mLane.bestFieldLane < 1.15 && !receiver.clear) return false
      // 1. 横传空门：队友直面空门而持球人角度受门将限制
      if (mLane.openGoal && !pLane.openGoal && receiver.angle >= 0.22) return true
      // 2. 下底倒三角：持球人边路小角度，队友中路禁区内正对球门大角度起脚
      if (pCtx.angle < 0.30 && receiver.angle >= 0.35 && receiver.distance <= 15.5 * K && mLane.bestFieldOpen >= 0.50) return true
      // 3. 明显更优禁区机会（不得把远距离队友算作更优）
      if (receiver.distance > 16.5 * K || (receiver.distance > pCtx.distance + 2 * K && pLane.hasReasonableShot)) return false
      const mateShot = this.shootValue(mate, this.pressure(mate), opps, receiver, mLane)
      if (shootPref < 0) {
        const margin = 0.10 + shootPref * 0.06
        const ratio = 1.14 + shootPref * 0.10
        return mateShot > ownShot + margin && mateShot > ownShot * ratio
      }
      return mateShot > ownShot + 0.10 && mateShot > ownShot * 1.15
    }
    if (!receiver.clear || receiver.distance > 18 * K || this.laneClearance(p.pos, mate.pos, opps) <= 1.8) return false
    const mateShot = this.shootValue(mate, this.pressure(mate), opps, receiver)
    if (shootPref < 0) {
      const margin = 0.18 + shootPref * 0.14
      const ratio = 1.15 + shootPref * 0.15
      return mateShot > ownShot + margin && mateShot > ownShot * ratio
    }
    return mateShot > ownShot + 0.18 && mateShot > ownShot * 1.15
  }

  private shootValue(p: PesPlayer, press: number, opps: PesPlayer[], finish: FinishView | null = null, laneViewPre?: BoxLaneView): number {
    const K = this.spec.K
    const t = this.teams[p.ti]
    const g = this.oppGoalOf(t)
    const view = finish || this.finishingContext(p, opps)
    const { distance: d, depth, angle: ang } = view
    const shootPref = this.pref(p, 'shoot')
    const longShot = this.pref(p, 'longShot')
    const curlShot = this.pref(p, 'curlShot')
    const firstTime = this.pref(p, 'firstTime')
    const reb = !!this.rules.rebalanceV2
    if (this.rules.boxFinishing && this.v2 && this.rules.directFinishing === true) {
      const laneView = laneViewPre ?? this.analyzeBoxLanes(p, opps, view)
      const maxShootDist = ((view.clear ? 28 : 22) + (this.rules.longShotBoost ? 8 : 0) + (shootPref > 0 ? shootPref * 1.0 : shootPref * 3) + Math.max(0, longShot) * 5.5) * K
      if (depth <= 0 || d > maxShootDist) return 0
      const laneFactor = clamp01(0.24 + 0.76 * laneView.bestFieldOpen)
      let keeperFactor = laneView.openGoal ? 1.04 : lerp(0.68, 1.0, laneView.bestRayGkOpen)
      if (!laneView.openGoal && shootPref > 0) keeperFactor = lerp(keeperFactor, 1, 0.35 * shootPref)
      const composure = p.ab.composure ?? 0.65
      const shotSkill = 0.56 + 0.44 * (0.72 * p.ab.shooting + 0.28 * composure)
      const pressFactor = 1 - 0.22 * laneView.shotPress * (1 - 0.35 * Math.max(0, firstTime)) * (1 - 0.30 * (composure - 0.5))
      let s = 0.90 * Math.exp(-d / (16.5 * K))
        * clamp01(0.32 + ang / 1.45)
        * shotSkill
        * pressFactor
        * laneFactor
      if (d <= 6 * K) s *= 1.62
      else if (d <= 12 * K) s *= 1.28
      else if (d <= 16.5 * K) s *= lerp(1.08, 0.74, (d - 12 * K) / (4.5 * K))
      else if (d <= 22 * K) {
        const edgeFrac = (d - 16.5 * K) / (5.5 * K)
        const openD = view.clear && laneView.bestFieldOpen >= 0.82 && laneView.shotPress < 0.20
        s *= openD ? lerp(0.90, 0.54, edgeFrac) : lerp(0.74, 0.40, edgeFrac)
        if ((!view.clear || laneView.bestFieldOpen < 0.72 || laneView.shotPress >= 0.25) && longShot <= 0 && curlShot <= 0) {
          s *= lerp(0.92, 0.58, clamp01((d - 16.5 * K) / (2.5 * K)))
        }
      } else {
        s *= clamp(0.40 - (d - 22 * K) / (18 * K) * 0.20, 0.18, 0.40)
        if (laneView.bestFieldOpen < 0.75) s *= 0.65
      }
      if (d > 26 * K) s *= shootPref > 0 ? lerp(0.50, 0.60, shootPref) : 0.50
      const finishBonus = 0.22 * clamp01((18.5 * K - d) / (11.5 * K))
        * clamp01((ang - 0.14) / 0.38)
        * clamp01(0.25 + 0.75 * laneView.bestFieldOpen)
        * (1 - 0.30 * laneView.shotPress)
      let urgencyBoost = 0
      if (d <= 16.5 * K && (laneView.bestFieldLane >= 0.85 || d <= 7 * K)) {
        urgencyBoost += 0.11 * laneView.chaseUrgency
        urgencyBoost += 0.10 * laneView.tackleUrgency
        urgencyBoost += 0.14 * clamp01((p.boxCarryCount ?? 0) / 2)
        if (laneView.keeperDist < 5.2 && laneView.bestFieldOpen >= 0.45) {
          urgencyBoost += 0.12 * clamp01((5.2 - laneView.keeperDist) / 3.2)
        }
        if (laneView.openGoal) urgencyBoost += 0.18
      }
      let score = (s * 1.95 + finishBonus + urgencyBoost) * keeperFactor
      // 背身支点前锋在禁区外围背身受阻时保留回做倾向，但在 11m 内近距离仍果断转身起脚
      const holdUp = this.pref(p, 'holdUp')
      if (holdUp > 0 && d > 11 * K && laneView.bestFieldOpen < 0.75) {
        const invD = d > 1e-4 ? 1 / d : 1
        const facingGoal = (p.facing.x * (g.x - p.pos.x) + p.facing.y * (g.y - p.pos.y)) * invD
        if (facingGoal < 0.25) score *= 0.85
      }
      if (shootPref > 0) {
        const boxWeight = d <= 16.5 * K ? 1.0 : 0.0
        const mul = this.rules.boxFinishingV2 ? 0.34 : 0.28
        const add = this.rules.boxFinishingV2 ? 0.15 : 0.13
        const addFrac = this.rules.boxFinishingV2 ? clamp01((17.5 * K - d) / (13 * K)) : clamp01((16.5 * K - d) / (12 * K))
        score = score * (1 + mul * shootPref * boxWeight) + shootPref * add * boxWeight * addFrac
      } else if (shootPref < 0) {
        const tapInOrOpen = laneView.openGoal || (d <= 7.5 * K && laneView.bestFieldOpen >= 0.58 && ang >= 0.24)
        score *= 1 + (tapInOrOpen ? 0.10 : 0.42) * shootPref
      }
      if (longShot !== 0 && d > 20 * K) score *= 1 + 0.35 * longShot
      if (curlShot !== 0 && d > 14 * K && d < 27 * K) {
        const ay = Math.abs(p.pos.y)
        if (ay > 3 && ay < this.spec.PEN_W / 2 + 4) score *= 1 + 0.30 * curlShot
      }
      if (this.rules.longShotBoost && d > 16.5 * K) score = score * 1.75 + 0.20
      return score * (1 - this.contestedShotPenalty(view, laneView.shotPress, laneView))
    }
    const maxShootDist = ((reb && !view.clear ? 26 : 32) + shootPref * 6 + Math.max(0, longShot) * 5) * K
    if (depth <= 0 || d > maxShootDist) return 0
    // 门将单独评估；身后追兵不能通过线段端点距离把前方射门线路“封死”。
    const lane = this.laneClearance(p.pos, g, view.defenders)
    const keeper = opps.find((o) => o.role === 'GK')
    let keeperFactor = 1
    if (keeper && (keeper.pos.x - p.pos.x) * t.dir > 0) {
      const coverage = clamp01(1 - segDist(keeper.pos.x, keeper.pos.y, p.pos.x, p.pos.y, g.x, g.y) / 2.5)
      const keeperDist = dist(p.pos, keeper.pos)
      keeperFactor -= coverage * (0.12 + 0.32 * clamp01((8 - keeperDist) / 8))
      if (shootPref > 0) keeperFactor = lerp(keeperFactor, 1, 0.75 * shootPref)
    }
    let s = 0.90 * Math.exp(-d / (16 * K))
      * clamp01(0.30 + ang / 1.5)
      * (0.55 + 0.50 * p.ab.shooting)
      * (1 - 0.40 * press * (1 - 0.35 * Math.max(0, firstTime)))
      * clamp01(0.30 + lane / 4.0)
    if (d < 16 * K) s *= reb ? 1.28 : 1.45
    if (d < 11 * K) s *= 1.15
    if (reb && !(view.clear && d <= 17 * K && press < 0.35) && !(d <= 12 * K && press < 0.25 && view.blockers <= 1)) s *= 0.84
    if (reb && d > 19 * K && !view.clear) {
      // 禁区外有防守遮挡时收紧浪射倾向（鼓励继续组织找更好角度）
      s *= clamp(1 - (d - 19 * K) / (26 * K) * (0.45 + 0.20 * Math.min(2, view.blockers)), 0.42, 1)
    }
    if (d > 27 * K) s *= shootPref > 0 ? lerp(0.6, 0.88, shootPref) : 0.6
    // 好角度、无后卫封堵时，及时结束进攻；不是简单地“进禁区就强制射门”。
    const finishBonus = (reb ? 0.24 : 0.36) * clamp01((24 * K - d) / (12 * K)) * clamp01((ang - 0.18) / 0.40)
      * clamp01((lane - 1) / 2) * (1 - 0.5 * press)
    let score = (s * 2.6 + finishBonus) * keeperFactor
    if (shootPref > 0) {
      score = score * (1 + 0.34 * shootPref) + shootPref * 0.16 * clamp01((maxShootDist - d) / (16 * K))
    } else if (shootPref < 0) {
      score *= (1 + 0.32 * shootPref)
    }
    // 远射：禁区外更愿意起脚；肋部兜射：禁区前沿肋部找远角。
    if (longShot !== 0 && d > 20 * K) score *= 1 + 0.35 * longShot
    if (curlShot !== 0 && d > 14 * K && d < 27 * K) {
      const ay = Math.abs(p.pos.y)
      if (ay > 3 && ay < this.spec.PEN_W / 2 + 4) score *= 1 + 0.30 * curlShot
    }
    return score * (1 - this.contestedShotPenalty(view, press))
  }

  private passValue(p: PesPlayer, mate: PesPlayer, press: number, opps: PesPlayer[], shotScore: number | null = null, finish: FinishView | null = null, target?: Vec2, sharedNoise?: { value?: number }, pLaneView?: BoxLaneView): number {
    const K = this.spec.K
    const t = this.teams[p.ti]
    const dir = t.dir
    const g = this.oppGoalOf(t)
    const aim = target ?? mate.pos
    const d = dist(p.pos, aim)
    if (d < 3.0 || d > 62 * K) return -1
    const view = finish || this.finishingContext(p, opps)
    const boxFin = this.v2 && this.rules.directFinishing === true && !!this.rules.boxFinishing
    const laneView = boxFin ? (pLaneView ?? this.analyzeBoxLanes(p, opps, view)) : null
    const ownShot = shotScore == null ? this.shootValue(p, press, opps, view, laneView ?? undefined) : shotScore
    // 这是单刀阶段的候选动作约束，不再依赖某个射门分数恰好超过软阈值。
    const shootPref = this.pref(p, 'shoot')
    const trueClear = boxFin && laneView
      ? (laneView.bestFieldLane >= 1.45 && view.angle >= 0.24 && laneView.frontBlockers === 0
        && (shootPref >= 0 ? view.distance <= 15.0 * K : (view.distance <= 7.0 * K || laneView.openGoal))
        && laneView.shotPress < 0.45)
      : this.rules.rebalanceV2 ? (view.clear && view.distance <= 17 * K && press < 0.35) : view.clear
    if (trueClear && !this.isFinishingAssist(p, mate, opps, ownShot, laneView ?? undefined)) return -1
    const lane = this.laneClearance(p.pos, aim, opps)
    const v2Inst = t.tactics.instructions
    const loftedCounterLong = this.tacticalMechanics && this.rules.rebalanceV2
      && d >= 28 * K && dir * (aim.x - p.pos.x) > 10 * K
      && v2Inst?.defense.line === 'low'
      && (v2Inst.possession.passing === 'direct' || v2Inst.transition.onGain === 'counter')
    const effLane = loftedCounterLong ? this.loftedLaneClearance(p.pos, aim, opps) : lane
    const open = this.nearestOpp(aim, opps)
    const fwd = dir * (aim.x - p.pos.x)
    const isFwd = mate.line > p.line - 0.05
    const oppTeam = this.other(t)
    const inOppBox = boxFin && this.inBoxOf(oppTeam, p.pos)
    const aimInOppBox = boxFin && this.inBoxOf(oppTeam, aim)
    const mateGoalDist = dist(aim, g)

    let s = 0.30 * clamp01(fwd / (32 * K))
      + 0.26 * clamp01(open / 9)
      + 0.34 * clamp01((effLane - 0.9) / 3.2)
      + 0.14 * clamp01(1 - d / (58 * K))
      + (isFwd ? 0.05 : 0)
    s += 0.06 * (mate.line - p.line) * (0.5 + t.tactics.direct)

    if (mate.mode === 'run' && effLane > 1.8) s += 0.12 + 0.18 * t.tactics.direct
    // 打进禁区 / 身后：给一点冒险奖励，否则永远打不穿低位防守
    if (dir * aim.x > 20 * K && aim.x * dir > dir * p.pos.x) s += 0.10
    if (mate.mode === 'run') s += 0.06
    const offside = this.isOffside(t, mate)
    if (offside) s -= 1.2
    if (dir * p.pos.x < -18 * K && effLane < 1.5) s -= 0.18
    if (mate.role === 'GK') s -= 0.25
    if (this.v2) {
      // 抑制无意义的原地二人转乒乓回传（boxFinishing 下延伸到进攻禁区并加大连续回传惩罚）
      if (boxFin && view.distance <= 24 * K && laneView) {
        if (p.lastPasser === mate.pid && this.time - (p.lastPassAt ?? -99) < 5.5) {
          const mateClearAhead = mateGoalDist < view.distance - 3 * K && aimInOppBox
          if (!mateClearAhead && (fwd < 3 * K || laneView.hasReasonableShot)) s -= 0.42
          else if (!mateClearAhead) s -= 0.24
        }
      } else if (p.lastPasser === mate.pid && this.time - (p.lastPassAt ?? -99) < 2.6 && press < 0.50 && fwd < 2 * K) {
        s -= 0.14
      }
    }
    s -= clamp01(d / (62 * K)) * (1 - p.ab.passing) * 0.14
    if (this.rules.rebalanceV2) {
      const vision = p.ab.vision ?? 0.65
      // 视野提高前插/空当队友的传球评估质量，不强制远距离冒险丢球
      if (mate.mode === 'run' && lane > 1.8) s += (vision - 0.65) * 0.14
      // 平衡短传与直传：短传奖励向前推进的短距三角配合，直传受强压迫时收敛无脑长塞
      const shortStyle = t.tactics.instructions ? t.tactics.instructions.possession.passing === 'short' : t.tactics.direct < 0.3
      const directStyle = t.tactics.instructions ? t.tactics.instructions.possession.passing === 'direct' : t.tactics.direct > 0.7
      const oppHighForDirect = oppTeam.tactics.instructions ? oppTeam.tactics.instructions.defense.line === 'high' : oppTeam.tactics.line >= 0.75
      if (shortStyle && d < 22 * K && lane > 1.3 && fwd > -2 * K) s += fwd > 2 * K ? 0.08 : 0.04
      if (directStyle && press > 0.55 && d > 24 * K && lane < 2.2 && !(oppHighForDirect && mate.mode === 'run')) s -= 0.06
    }
    const passPress = boxFin && laneView && view.distance <= 22 * K
      ? Math.max(laneView.shotPress, 0.55 * laneView.tackleUrgency)
      : press
    s += passPress * 0.20
    // 没有压力 + 身前有空间时，更倾向自己带
    const spaceAhead = this.nearestOpp({ x: p.pos.x + dir * 5, y: p.pos.y }, opps)
    s *= 0.80 + 0.30 * clamp01(passPress) - 0.10 * clamp01((spaceAhead - 4) / 8)
    let isCutbackAssist = false
    let layoffScale = 1
    if (view.distance < 24 * K) {
      const mateCtx = boxFin ? this.finishingContext(mate, opps) : null
      const mateLane = boxFin && mateCtx ? this.analyzeBoxLanes(mate, opps, mateCtx) : null
      const mateShot = this.shootValue(mate, this.pressure(mate), opps, mateCtx, mateLane ?? undefined)
      if (this.rules.boxFinishingV2 && laneView && mateLane && shootPref < 0
        && view.distance >= 11 * K && view.distance <= 16 * K && !laneView.openGoal
        && !offside && lane > 1.35 && d <= 12 * K && aimInOppBox && mateGoalDist <= view.distance + 2 * K
        && mateLane.hasReasonableShot && mate.shotCd <= 0 && mateShot >= ownShot * 0.85
        && !(p.lastPasser === mate.pid && this.time - (p.lastPassAt ?? -99) < 5.5)) {
        layoffScale = 1 + 0.85 * shootPref
      }
      const betterChance = boxFin && mateCtx && mateLane
        ? (mateLane.openGoal && !laneView!.openGoal)
          || (view.angle < 0.30 && mateCtx.angle >= 0.35 && mateGoalDist <= 15.5 * K && mateLane.bestFieldOpen >= 0.50)
          || (mateGoalDist <= 17.5 * K && mateLane.bestFieldOpen >= 0.50 && mateGoalDist <= view.distance + 2 * K && mateShot > ownShot + 0.10 && mateShot > ownShot * 1.15)
        : mateShot > ownShot + 0.18 && mateShot > ownShot * 1.15
      const cutbackTarget = boxFin && !offside && lane > 1.35 && view.distance <= 15.5 * K && view.angle < 0.30
        && Math.abs(p.pos.y) > this.spec.GOAL_HALF + 2.5 && aimInOppBox && Math.abs(aim.y) < this.spec.GOAL_HALF + 3.0 && mateGoalDist <= 15.5 * K
      if (!offside && lane > (boxFin ? 1.35 : 1.8) && (betterChance || cutbackTarget)) {
        // 横传空门 / 下底倒三角：奖励的是接球后的终结机会，而非传球本身的安全。
        isCutbackAssist = true
        s += 0.80 * Math.max(mateShot, cutbackTarget ? 0.52 : 0) * clamp01((lane - 0.9) / 2.5) * (0.6 + 0.4 * p.ab.passing)
      } else if (ownShot > 0.35) {
        if (fwd < -2) s -= (0.22 + 0.35 * clamp01(ownShot)) * layoffScale
        if (!boxFin && ownShot > 0.60 && (!this.rules.rebalanceV2 || (view.blockers === 0 && press < 0.35))) s = Math.min(s, ownShot - 0.15)
      }
    }
    if (this.forwardProgression && fwd < -10 * K) {
      // 进攻三区抑制向中后场的大幅回传（保留 10 米内短回做/倒三角与中后场正常倒脚）。
      const attZone = clamp01((dir * p.pos.x - 14 * K) / (18 * K))
      const deepBack = clamp01((-fwd - 10 * K) / (20 * K))
      if (attZone > 0 && deepBack > 0) {
        s -= attZone * deepBack * (0.24 - 0.08 * clamp01(passPress))
      }
    }
    if (fwd < -3 * K && this.isBreakawayDrive(p, press, opps, view) && !this.isFinishingAssist(p, mate, opps, ownShot, laneView ?? undefined)) {
      // 单刀/1v1 正前方有推进空间时，抑制无谓回传重置进攻。
      s -= 0.20 * clamp01((-fwd - 3 * K) / (8 * K))
    }
    const passRisk = this.pref(p, 'passRisk')
    // 高射门欲望在禁区前沿严禁无谓回传；高传球冒险度鼓励向前直塞并抑制无压回传；低传球冒险度偏爱稳健短传。
    if (shootPref > 0 && view.distance <= ((boxFin ? 17.5 : 24 + shootPref * 4) * K) && fwd < -1.5 * K) {
      s -= (boxFin ? 0.18 : 0.28) * shootPref
    }
    if (this.rules.boxFinishingV2 && boxFin && laneView && shootPref > 0 && !isCutbackAssist
      && view.distance <= 16.5 * K && laneView.hasReasonableShot && fwd < 1.5 * K) {
      s -= 0.10 * shootPref
    }
    if (passRisk !== 0) {
      // 低传球冒险度只减少冒险向前传球并偏好安全短传，不应负负得正给大幅回传加分。
      const riskFwd = this.forwardProgression && passRisk < 0
        ? clamp01(fwd / (18 * K))
        : clamp(fwd / (18 * K), -1, 1)
      s += 0.22 * passRisk * riskFwd
      if (mate.mode === 'run' && lane > 1.5) s += 0.14 * passRisk
      if (passRisk > 0 && fwd < -2 * K && press < 0.65) s -= 0.16 * passRisk
      if (passRisk < 0) s += (-passRisk) * 0.10 * clamp01(1 - d / (24 * K)) * clamp01(lane / 3)
    }
    s += this.signaturePassBonus(p, mate, aim, d, fwd, lane)
    const noise = sharedNoise?.value ?? (this.rng.float() - 0.5) * 0.09
    if (sharedNoise) sharedNoise.value = noise
    s += noise
    // 新指令的首版九项：传球 / 方向 / 转换三项合计裁到 ±clip，只修改候选选择，不改传球成功率。
    const v2 = t.tactics.instructions
    if (v2) {
      const params = this.tacticsParams
      const K2 = this.spec.K
      const fam = this.teamFamiliarity(t)
      const passing = triOf(v2.possession.passing) * execution(fam, params, INSTRUCTION_DIFFICULTY.passing)
      const focus = triOf(v2.possession.focus) * execution(fam, params, INSTRUCTION_DIFFICULTY.focus)
      const z = clamp(Math.abs(aim.y) / (this.spec.HW - 2.5), 0, 1)
      const rawDist = clamp(d / (40 * K2), 0, 1) - 0.5
      // 「直接传球」鼓励向前或横向转移长传，不再把长距离回传当成正收益奖励；
      // 「短传控球」同样避免给无意义回传加分，并在进攻三区鼓励向前渗透短传。
      const backFrac = this.forwardProgression && passing > 0 && fwd < -2 * K2
        ? clamp01((-fwd - 2 * K2) / (18 * K2))
        : 0
      const shortBackFrac = this.forwardProgression && passing < 0 && fwd < -1.5 * K2
        ? clamp01((-fwd - 1.5 * K2) / (12 * K2))
        : 0
      const shortProgPass = passing < 0 && fwd > 4 * K2 && lane >= 1.5 * K2 && d <= 28 * K2
      const passDistBias = backFrac > 0
        ? lerp(rawDist, -0.5, backFrac)
        : shortBackFrac > 0
          ? lerp(rawDist, 0.15, shortBackFrac)
          : shortProgPass
            ? Math.min(rawDist, 0)
            : rawDist
      let preference = params.wPass * passing * passDistBias
        + params.wFocus * focus * (z - 0.5)
      if (passing < 0 && p.pos.x * dir > 4 * K2 && d <= 26 * K2 && fwd > 2.5 * K2 && lane >= 1.2 * K2) {
        const techSkill = clamp01(((p.ab.passing ?? 0.65) + (p.ab.vision ?? 0.65)) * 0.5)
        preference += (-passing) * ((0.065 + 0.065 * techSkill) * clamp01(fwd / (12 * K2)) + (aimInOppBox ? 0.075 : 0))
      }
      const gain = v2.transition.onGain
      const oppHighLine = oppTeam.tactics.instructions
        ? oppTeam.tactics.instructions.defense.line === 'high'
        : oppTeam.tactics.line >= 0.75
      const oppFastTempo = oppTeam.tactics.instructions
        ? oppTeam.tactics.instructions.possession.tempo === 'fast'
        : oppTeam.tactics.tempo >= 0.7
      const ownNotHighLine = v2.defense.line !== 'high'
      const stretchedHigh = oppHighLine && oppFastTempo
      const inCounterGain = gain === 'counter' && this.inWindow(t.gainAt, stretchedHigh && ownNotHighLine ? 2.4 : oppHighLine && ownNotHighLine ? 1.4 : 1)
      if (gain !== 'balanced' && (inCounterGain || this.inWindow(t.gainAt))) {
        const q = triOf(gain) * execution(fam, params, INSTRUCTION_DIFFICULTY.onGain)
        if (q > 0) {
          let transition = params.wTransition * q * clamp(fwd / (20 * K2), -1, 1)
          // 危险回传保护：纵向回传 > 2K 且线路净空不足 1.5K 的候选不能因为转换指令而加分。
          if (transition > 0 && fwd < -2 * K2 && lane < 1.5 * K2) transition = 0
          preference += transition
        } else if (q < 0) {
          // 稳控阵型：得球后抑制盲目长传，鼓励安全向前/横向短传衔接，不再奖励大幅回传。
          const holdBias = d <= 18 * K2 && fwd >= -1.5 * K2 && lane >= 1.4 * K2
            ? 0.04 * (-q)
            : d > 24 * K2
              ? -0.05 * (-q)
              : 0
          preference += holdBias
        }
      }
      if (!target && v2.advanced?.possession?.receiving === 'feet' && d < 18 * K2 && fwd >= -1.0 * K2) {
        preference += 0.035 * execution(mate.familiarity ?? 1, params, INSTRUCTION_DIFFICULTY.receiving)
      }
      const counterBehind = this.tacticalMechanics && stretchedHigh && ownNotHighLine
        && (inCounterGain || v2.possession.passing === 'direct')
        && fwd > 8 * K2 && effLane > 1.3 * K2 && (mate.mode === 'run' || aim.x * dir > 0)
      const clip = counterBehind ? params.clipPreference + 0.08 : params.clipPreference
      if (counterBehind) preference += (inCounterGain ? 0.14 : 0.07) * execution(fam, params, INSTRUCTION_DIFFICULTY.onGain)
      s += clamp(preference, -clip, clip) * (p.bias ?? 1)
      if (target) s += Math.min(0.06, 0.04 * execution(mate.familiarity ?? 1, params))
    }
    if (boxFin && laneView && view.distance <= 16.5 * K && view.angle >= 0.20 && !isCutbackAssist) {
      const invD = view.distance > 1e-4 ? 1 / view.distance : 1
      const facingGoal = (p.facing.x * (g.x - p.pos.x) + p.facing.y * (g.y - p.pos.y)) * invD
      const holdUpLayoff = this.pref(p, 'holdUp') > 0 && facingGoal < 0.25 && laneView.shotPress >= 0.25 && d <= 16 * K && mateGoalDist <= 23.5 * K
      const mustReset = laneView.bestFieldOpen < 0.35 && (
        laneView.frontBlockers >= 2
        || laneView.tackleUrgency >= 0.55
        || this.nearestOpp(p.pos, opps) <= 1.35
        || (p.boxCarryCount ?? 0) >= 2
      )
      if (!mustReset && !holdUpLayoff) {
        const awayFromGoal = mateGoalDist > view.distance + 1.5 * K || fwd < -1.5 * K
        const lanePenalty = Math.max(laneView.bestRayQuality, 0.35)
        const teamScale = shootPref < 0 && !laneView.openGoal && view.distance > 7.5 * K ? clamp(1 + 0.65 * shootPref, 0.30, 1) : 1
        if (inOppBox && !aimInOppBox) {
          s -= (0.34 + 0.28 * lanePenalty) * teamScale
        } else if (awayFromGoal) {
          s -= (0.24 + 0.26 * lanePenalty) * teamScale * layoffScale
        }
        const strongBoxHold = shootPref >= 0 ? (inOppBox || view.distance <= 14.5 * K) : (laneView.openGoal || view.distance <= 7 * K)
        if (strongBoxHold && (laneView.hasReasonableShot || ownShot >= 0.42) && ((inOppBox && !aimInOppBox) || fwd < -1.0 * K)) {
          s = Math.min(s, ownShot - 0.10)
        }
      }
    }
    return s
  }

  /** 职责专属行动对传球候选的偏好（只改选择倾向，不改成功率；不抽随机数）。 */
  private signaturePassBonus(p: PesPlayer, mate: PesPlayer, aim: Vec2, d: number, fwd: number, lane: number): number {
    const K = this.spec.K
    const t = this.teams[p.ti]
    let s = 0
    // 出球中卫：对角长传转移到弱侧。
    const longSwitch = this.pref(p, 'longSwitch')
    if (longSwitch !== 0 && d > 24 * K && Math.abs(aim.y - p.pos.y) > 16 * K) s += 0.16 * longSwitch * clamp01(lane / 2.5)
    // 节拍器：中后场大范围转移调度。
    const tempoSwitch = this.pref(p, 'tempoSwitch')
    if (tempoSwitch !== 0 && d > 20 * K && Math.abs(aim.y - p.pos.y) > 14 * K) s += 0.15 * tempoSwitch * clamp01(lane / 2.5)
    // 组织中场：致命直塞，找防线身后或正在前插的队友。
    const killer = this.pref(p, 'killerPass')
    if (killer !== 0 && fwd > 4 * K) {
      const behind = aim.x * t.dir > this.secondLastLx(t, this.other(t)) - 1
      if (behind || mate.mode === 'run') s += 0.16 * killer
    }
    // 支点前锋：背身护球后做球给身侧或前插的进攻队友，制造跟进射门与助攻机会。
    const holdUp = this.pref(p, 'holdUp')
    if (holdUp > 0 && d < 18 * K && lane > 1.2 && (fwd < 2 * K || mate.line >= 0.6)) s += 0.14 * holdUp
    // 接球人侧：争顶支点吃长传、冲击身后的前锋吃直塞。
    const aerial = this.pref(mate, 'aerialTarget')
    if (aerial !== 0 && d > 26 * K && fwd > 0) s += 0.12 * aerial
    const runBehind = this.pref(mate, 'runBehind')
    if (runBehind !== 0 && mate.mode === 'run' && fwd > 0) s += 0.08 * runBehind
    return s
  }

  /** 空当候选只做可达性规划；不抽签，也不调用传球结算。调用方之外的防护也在这里复查启用条件。 */
  private spacePassTarget(p: PesPlayer, mate: PesPlayer, opps: PesPlayer[]): Vec2 | null {
    const P = this.spec
    const t = this.teams[p.ti]
    if (!this.tacticalMechanics || this.openPlay.phase !== 'open') return null
    if (t.tactics.instructions?.advanced?.possession?.receiving !== 'space') return null
    const reject = (reason: string): null => { this.metrics?.spaceReject(p.ti, reason); return null }
    if (mate.role === 'GK' || mate.stun > 0 || !mate.runTarget || mate.mode !== 'run'
      || this.time >= mate.runUntil) return reject('noActiveRun')
    if (mate.vel.x * t.dir < 0.5) return reject('insufficientForwardSpeed')
    const oppTeam = this.other(t)
    const oppHighLine = oppTeam.tactics.instructions
      ? oppTeam.tactics.instructions.defense.line === 'high'
      : oppTeam.tactics.line >= 0.75
    const oppFastTempo = oppTeam.tactics.instructions
      ? oppTeam.tactics.instructions.possession.tempo === 'fast'
      : oppTeam.tactics.tempo >= 0.7
    const directCounterSpace = oppHighLine && oppFastTempo && t.tactics.instructions?.possession.passing === 'direct'
    const scale = clamp(this.tacticsParams.spaceLeadScale ?? 1, 0.5, 2)
    const lead = clamp(dist(p.pos, mate.pos) / 15, 0.3, directCounterSpace ? 1.55 : 1.2) * scale
    let dx = mate.vel.x * lead
    let dy = mate.vel.y * lead
    const length = len(dx, dy)
    const maxLeadLen = (directCounterSpace ? 9 : 6) * P.K
    if (length > maxLeadLen) { dx *= maxLeadLen / length; dy *= maxLeadLen / length }
    const target = { x: clamp(mate.pos.x + dx, -P.HL + 1, P.HL - 1), y: clamp(mate.pos.y + dy, -P.HW + 1, P.HW - 1) }
    const reference = Math.max(0, this.ball.x * t.dir, this.secondLastLx(t, oppTeam))
    const distance = dist(p.pos, target)
    const maxSpaceDist = (t.tactics.instructions?.possession.passing === 'direct' ? 44 : 32) * P.K
    if ((target.x - mate.pos.x) * t.dir < P.K) return reject('shortLead')
    if (target.x * t.dir <= reference + 0.5 * P.K) return reject('notBehindLine')
    if (distance < 3 || distance > maxSpaceDist) return reject('distance')
    if (!directCounterSpace && this.laneClearance(p.pos, target, opps) < 1.6 && distance > 17 * P.K) return reject('loftRequired')

    const direction = norm(target.x - p.pos.x, target.y - p.pos.y)
    const speed = clamp(8 + distance * 0.45, 9, 27)
    let x = p.pos.x + direction.x * 0.55
    let y = p.pos.y + direction.y * 0.55
    let z = 0.05
    let vz = 0
    let vx = direction.x * speed
    let vy = direction.y * speed
    let arrival = 0
    for (let elapsed = P.DT; elapsed <= 2.5 + 1e-9; elapsed += P.DT) {
      if (z > 0.01 || vz > 0.01) {
        vz -= 9.81 * P.DT
        z += vz * P.DT
        if (z <= 0) { z = 0; vz = vz < -1.6 ? -vz * 0.5 : 0; if (vz > 0) { vx *= 0.85; vy *= 0.85 } }
        const drag = Math.exp(-0.05 * P.DT)
        vx *= drag
        vy *= drag
      } else {
        const sp = len(vx, vy)
        if (sp > 0.02) {
          const next = Math.max(0, sp - (0.55 + 0.012 * sp * sp) * P.DT)
          vx *= next / sp
          vy *= next / sp
        } else { vx = 0; vy = 0 }
      }
      x += vx * P.DT
      y += vy * P.DT
      if (len(x - target.x, y - target.y) <= 1) { arrival = elapsed; break }
    }
    if (!arrival) return reject('ballUnreachable')
    const tau = Math.max(0, arrival - clamp(mate.decideT, 0, 0.45))
    const to = norm(target.x - mate.pos.x, target.y - mate.pos.y)
    const max = 0.88 * this.maxSpeed(mate)
    const v0 = clamp(mate.vel.x * to.x + mate.vel.y * to.y, 0, max)
    const acceleration = this.maxAccel(mate)
    const capTime = (max - v0) / acceleration
    const reach = tau <= capTime ? v0 * tau + 0.5 * acceleration * tau * tau
      : v0 * capTime + 0.5 * acceleration * capTime * capTime + max * (tau - capTime)
    return dist(mate.pos, target) <= reach + 1 ? target : reject('receiverUnreachable')
  }

  private carryValue(p: PesPlayer, press: number, opps: PesPlayer[], finish?: FinishView, laneView?: BoxLaneView, canAdvance = false): number {
    const K = this.spec.K
    const t = this.teams[p.ti]
    const dir = t.dir
    const ahead = { x: p.pos.x + dir * 5.5, y: p.pos.y }
    const space = this.nearestOpp(ahead, opps)
    const dGoal = dist(p.pos, this.oppGoalOf(t))
    let base = 0.32 * clamp01((space - 1.2) / 7)
      + 0.16 * clamp01(dGoal / (48 * K))
      + 0.14 * p.ab.control
      + 0.16 * clamp01(1 - press * 1.25)
      + 0.03
    if (t.tactics.instructions) {
      const rawTempo = this.tacticsParams.tempoValue[t.tactics.instructions.possession.tempo]
      const effTempo = 0.5 + (rawTempo - 0.5) * execution(p.familiarity ?? 1, this.tacticsParams, INSTRUCTION_DIFFICULTY.tempo)
      base += (0.5 - effTempo) * 0.07 * clamp01(1 - press)
    }
    const breakaway = !!finish && this.isBreakawayDrive(p, press, opps, finish)
    const dribblePref = this.pref(p, 'dribble')
    if (dribblePref !== 0) {
      const dribbleScale = dribblePref > 0 ? clamp01(1 - press * 0.75) : (breakaway ? 0.35 : 1)
      base += 0.24 * dribblePref * dribbleScale
    }
    // 支点前锋被贴身时更愿意护球回做，但已获得前场单刀/1v1开阔空间时优先继续带向球门。
    const holdUp = this.pref(p, 'holdUp')
    if (holdUp > 0 && !breakaway) base -= 0.10 * holdUp * clamp01(press * 1.5)
    if (breakaway) base += 0.14 * clamp01((space - 3.0) / 3.5)
    // 边路持球：内切 / 下底的球员更愿意继续带。
    const wide = Math.abs(p.pos.y) > this.spec.PEN_W / 2 - 3
    if (wide) base += 0.06 * Math.max(0, this.pref(p, 'cutInside')) + 0.05 * Math.max(0, this.pref(p, 'byline'))
    if (this.rules.boxFinishing && this.v2 && this.rules.directFinishing === true && laneView && dGoal <= 16.5 * K) {
      if (canAdvance) return base + 0.12
      const farBreakaway = breakaway && dGoal > 14.5 * K && laneView.keeperDist > 5.2 && laneView.tackleUrgency < 0.25
      const nearDef = this.nearestOpp(p.pos, opps)
      const allowOuterAdvance = !this.rules.boxFinishingV2 || (this.pref(p, 'shoot') <= 0 && laneView.chaseUrgency < 0.45 && this.pref(p, 'firstTime') < 1)
      const clearAdvanceOuter = allowOuterAdvance && dGoal > 10.8 * K && space > 2.6 && laneView.keeperDist > 4.6 && laneView.tackleUrgency < 0.26 && nearDef > 2.1 && (p.boxCarryCount ?? 0) === 0 && !laneView.openGoal
      if (!farBreakaway) {
        if (clearAdvanceOuter) {
          base += 0.15
        } else if (laneView.hasReasonableShot) {
          base -= 0.18 + 0.22 * clamp01((16.5 * K - dGoal) / (11.5 * K))
        }
        if (laneView.tackleUrgency > 0.20 || laneView.keeperDist < 4.5 || nearDef < 2.4) {
          const danger = clamp01(laneView.tackleUrgency + Math.max(0, 4.5 - laneView.keeperDist) / 3.5 + Math.max(0, 2.4 - nearDef) / 2.4)
          base -= 0.26 * danger
        }
        const carries = p.boxCarryCount ?? 0
        if (carries >= 1) base -= carries >= 2 ? 0.32 : 0.12
        if (dGoal <= 7 * K && !wide) base -= 0.22
      }
    }
    return base
  }

  /** 第二上抢者目标（A2）：优先封堵持球人近端最危险的出球线，无合适目标时退到球门侧协防阴影。 */
  private secondPresserTarget(t: PesTeam, owner: PesPlayer | null, ip: Vec2): Vec2 {
    const P = this.spec
    const K = P.K
    const g = this.goalOf(t)
    if (owner) {
      const attTeam = this.teams[owner.ti]
      let bestOpt: PesPlayer | null = null
      let bestScore = -1e9
      for (const opt of attTeam.players) {
        if (opt === owner || opt.slot === 0 || opt.stun > 0) continue
        const d = dist(owner.pos, opt.pos)
        if (d <= 0.5 || d > 14 * K) continue
        const forward = (opt.pos.x - owner.pos.x) * attTeam.dir
        const central = 1 - Math.min(1, Math.abs(opt.pos.y) / P.HW)
        const score = -d * 0.5 + forward * 0.45 + central * 2.5
        if (score > bestScore) {
          bestScore = score
          bestOpt = opt
        }
      }
      if (bestOpt) {
        const midX = lerp(ip.x, bestOpt.pos.x, 0.42) - t.dir * 1.0 * K
        const midY = lerp(ip.y, bestOpt.pos.y, 0.42)
        return {
          x: clamp(midX, -P.HL + 1.5, P.HL - 1.5),
          y: clamp(midY, -P.HW + 1.5, P.HW - 1.5),
        }
      }
    }
    const side = norm(g.x - ip.x, g.y - ip.y)
    return {
      x: clamp(ip.x + side.x * 2.8 * K, -P.HL + 1.5, P.HL - 1.5),
      y: clamp(ip.y + side.y * 2.8 * K, -P.HW + 1.5, P.HW - 1.5),
    }
  }

  /* ---- 无球球员 ---- */
  private decideOffBall(p: PesPlayer): void {
    const P = this.spec
    const K = P.K
    const t = this.teams[p.ti]
    const b = this.ball
    const owner = b.owner >= 0 ? this.players[b.owner] : null
    const possTeam = this.possessionTeam()

    // 结算判定“被拦截”：拦截者主动上前拦球
    if (this.contact && !owner && b.meta && b.meta.icpt === p.pid) {
      p.target = this.interceptPoint(p, 1.8)
      p.urgency = 1.0
      p.mode = 'press'
      return
    }

    // 飞行中的传球：接球人主动迎球，其余队友继续保持进攻队形。
    if (!owner && possTeam === t && b.meta && b.meta.intended === p.pid
      && (!this.v2 || (b.meta.result !== 'miss' && b.meta.result !== 'out'))) {
      p.target = this.interceptPoint(p, 1.8)
      p.urgency = 1.0
      p.mode = 'support'
      return
    }

    if (possTeam === t) {
      let tgt = this.formationTarget(p)
      const dBall = dist(p.pos, b)
      const oppTeam = this.other(t)

      // 前腰也可前插；最多两人同时冲刺，其他人留作接应层。
      const runners = t.players.filter((q) => q.runTarget && this.time < q.runUntil).length
      const v2 = t.tactics.instructions
      const receiving = this.tacticalMechanics ? (v2?.advanced?.possession?.receiving ?? 'mixed') : 'mixed'
      const oppHighLine = oppTeam.tactics.instructions
        ? oppTeam.tactics.instructions.defense.line === 'high'
        : oppTeam.tactics.line >= 0.75
      const oppFastTempo = oppTeam.tactics.instructions
        ? oppTeam.tactics.instructions.possession.tempo === 'fast'
        : oppTeam.tactics.tempo >= 0.7
      const ownNotHighLine = !v2 || v2.defense.line !== 'high'
      const stretchedHigh = oppHighLine && oppFastTempo
      const inCounter = !!v2 && v2.transition.onGain === 'counter' && this.inWindow(t.gainAt, stretchedHigh && ownNotHighLine ? 2.4 : oppHighLine && ownNotHighLine ? 1.3 : 1)
      // 熟练度同样削弱「得球后前插」的执行强度：fam 低时回到中性概率。
      let runProb = v2
        ? lerp(0.12, this.tacticsParams.runnerProb[inCounter || this.inWindow(t.gainAt) ? v2.transition.onGain : 'balanced'],
          execution(this.teamFamiliarity(t), this.tacticsParams, INSTRUCTION_DIFFICULTY.onGain))
        : 0.12
      if (this.tacticalMechanics && stretchedHigh && ownNotHighLine && (inCounter || v2?.possession.passing === 'direct')) {
        runProb += inCounter ? 0.16 : 0.07
      } else if (this.tacticalMechanics && oppHighLine && ownNotHighLine && (inCounter || v2?.possession.passing === 'direct')) {
        runProb += inCounter ? 0.04 : 0.02
      }
      if (receiving === 'space' && this.openPlay.phase === 'open') {
        runProb += 0.04 * execution(p.familiarity ?? 1, this.tacticsParams, INSTRUCTION_DIFFICULTY.receiving)
      } else if (receiving === 'feet' && !inCounter) {
        // 接脚下仅在中后场减少盲目纵深冲刺；进入进攻三区后保留禁区渗透前插，避免控球体系面对低位铁桶阵无插上点。
        const inAttackingThird = b.x * t.dir > 12 * K
        const feetCut = inAttackingThird ? 0.12 : 0.35
        runProb *= 1 - feetCut * execution(p.familiarity ?? 1, this.tacticsParams, INSTRUCTION_DIFFICULTY.receiving)
      }
      const runPref = this.pref(p, 'forwardRun')
      if (runPref !== 0) {
        runProb = clamp(runProb * (1 + 0.85 * runPref), 0.02, 0.65)
      }
      // 跑位前锋：反复冲击身后，身后空间要求更低。
      const runBehind = this.pref(p, 'runBehind')
      if (runBehind !== 0) runProb = clamp(runProb * (1 + 0.9 * runBehind), 0.02, 0.7)
      let sblNeed = runBehind > 0 ? 4 - 2 * runBehind : 4
      const counterVsHigh = this.tacticalMechanics && stretchedHigh && ownNotHighLine && (inCounter || v2?.possession.passing === 'direct')
      if (counterVsHigh) {
        sblNeed = Math.max(2.0, sblNeed - 1.0)
      } else if (this.tacticalMechanics && oppHighLine && ownNotHighLine && (inCounter || v2?.possession.passing === 'direct')) {
        sblNeed = Math.max(2.5, sblNeed - 0.5)
      }
      if (this.rules.rebalanceV2) {
        const offBall = p.ab.offBall ?? 0.65
        // 高无球跑位更善于把握反越位与接应空当，但不盲目透支体力或频繁越位
        runProb = clamp(runProb * (0.90 + 0.22 * offBall), 0.02, 0.72)
        sblNeed = Math.max(2.0, sblNeed - 0.8 * (offBall - 0.5))
      }
      const baseRunnerLine = (p.role === 'LW' || p.role === 'RW') ? 0.55 : 0.6
      const minRunnerLine = runPref > 0 ? Math.max(0.30, baseRunnerLine - runPref * 0.25) : baseRunnerLine
      const observeRunner = this.tacticalMechanics && receiving === 'space'
        && this.openPlay.phase === 'open' && p.line >= minRunnerLine
      // 低位防反断球后在本方后场即可启动冲刺打高位防线身后，不必等推进到 -18m 才起跑。
      const minRunBallLx = counterVsHigh
        ? -36 * K
        : this.tacticalMechanics && (receiving === 'space' || inCounter) ? -18 * K : -12 * K
      if (p.line >= minRunnerLine && this.time > p.runUntil && runners < 2 && b.x * t.dir > minRunBallLx) {
        const sbl = this.spaceBehindLine(p, oppTeam)
        if (sbl > sblNeed) {
          const started = this.rng.float() < runProb
          if (observeRunner) this.metrics?.runner(p.ti, started ? 'started' : 'rollMiss')
          if (started) {
            const lineLx = Math.max(0, b.x * t.dir, this.secondLastLx(t, oppTeam))
            const runLx = this.tacticalMechanics && receiving === 'space' && this.openPlay.phase === 'open'
              ? Math.min(lineLx + (counterVsHigh && inCounter ? 5.2 : 4) * K * execution(p.familiarity ?? 1, this.tacticsParams, INSTRUCTION_DIFFICULTY.receiving), P.HL - 6 * K)
              : this.tacticalMechanics
                ? Math.min(lineLx + (counterVsHigh && inCounter ? 4.5 : inCounter ? 2.5 : 1.0) * K, P.HL - 6 * K)
                : Math.min(lineLx - 1.5, P.HL - 6 * K)
            let chanY: number
            if (this.v2) {
              const baseY = this.homeWorld(p).y
              const jitter = (this.rng.float() - 0.5) * 2.4
              let bestY = clamp(baseY + jitter, -P.HW + 4, P.HW - 4)
              let bestSpace = -1
              for (const dy of [-4.5, 0, 4.5]) {
                const cy = clamp(baseY + dy + jitter, -P.HW + 4, P.HW - 4)
                const sp = this.nearestOpp({ x: runLx * t.dir, y: cy }, oppTeam.players)
                if (sp > bestSpace) {
                  bestSpace = sp
                  bestY = cy
                }
              }
              chanY = bestY
            } else {
              chanY = clamp(this.homeWorld(p).y + (this.rng.float() - 0.5) * 6, -P.HW + 4, P.HW - 4)
            }
            // 斜插肋部：冲刺路线拉向中卫与边后卫之间；负值收向中路。
            const channel = this.pref(p, 'channelRun')
            if (channel > 0) chanY = lerp(chanY, (Math.sign(this.homeWorld(p).y || chanY) || 1) * 0.22 * P.W, 0.6 * channel)
            else if (channel < 0) chanY = lerp(chanY, 0, 0.5 * -channel)
            p.runTarget = { x: runLx * t.dir, y: chanY }
            p.runUntil = this.time + 1.4 + this.rng.float() * 1.2
          }
        } else if (observeRunner) this.metrics?.runner(p.ti, 'spaceThreshold')
      } else if (observeRunner) {
        const reason = this.time <= p.runUntil ? 'activeRun' : runners >= 2 ? 'runnerLimit' : 'ballTooDeep'
        this.metrics?.runner(p.ti, reason)
      }

      this.signatureRun(p, runners)

      if (p.runTarget && this.time < p.runUntil) {
        tgt = p.runTarget
        p.urgency = 1.0
        p.mode = 'run'
      } else {
        if (p.mode === 'run') {
          p.mode = 'idle'
          p.runTarget = null
        }
        const is532Wb = (p.role === 'LB' || p.role === 'RB') && p.hn.x >= 0.25
        if (dBall < 28 * K && ((p.line > 0.22 && p.line < 0.68) || is532Wb)) {
          const side = Math.sign(p.hn.y - 0.5) || 1
          const bxt = b.x * t.dir
          // 前腰/高位边前卫在球前/肋部接应；非屏障中前卫在后场/中场组织阶段主动前移到球前接应，推进至前场后回落到弧顶二点；后腰与深位翼卫按纵深提供接应。
          const isWideMid = (p.role === 'LW' || p.role === 'RW') && p.line >= 0.52 && p.hn.x >= 0.48
          let supportLx: number
          if (p.line >= 0.6) {
            supportLx = K * (4 + 3 * t.tactics.direct)
          } else if (isWideMid) {
            supportLx = K * (3 + 2.5 * t.tactics.direct)
          } else if (is532Wb) {
            const buildUp = clamp01((18 * K - bxt) / (40 * K))
            supportLx = K * lerp(4.0, -3.5, buildUp)
          } else if (p.line > 0.35) {
            if (this.v2 && this.rules.rebalanceV2 && this.pref(p, 'screen') <= 0 && this.pref(p, 'dropDeep') <= 0) {
              // 球越靠后场，中前卫越积极站到球前 3~6m 提供向前出球三角；进入对方 30m 后回落弧顶附近接应二点。
              const buildUp = clamp01((18 * K - bxt) / (40 * K))
              supportLx = K * lerp(-(4.5 + 2.5 * (1 - t.tactics.direct)), 5.5 + 2 * t.tactics.direct, buildUp)
            } else {
              supportLx = -K * (7 + 4 * (1 - t.tactics.direct))
            }
          } else {
            supportLx = -15 * K
          }
          if (receiving === 'feet') {
            supportLx -= 2.0 * K * execution(p.familiarity ?? 1, this.tacticsParams, INSTRUCTION_DIFFICULTY.receiving) * Math.sign(supportLx || 1)
          }
          const focus = v2 ? triOf(v2.possession.focus) * execution(this.teamFamiliarity(t), this.tacticsParams, INSTRUCTION_DIFFICULTY.focus) : 0
          const sup = {
            x: b.x + t.dir * supportLx,
            y: clamp(b.y + t.dir * side * 9 * K * (0.6 + 0.8 * t.tactics.width) * (1 + 0.35 * focus), -P.HW + 4, P.HW - 4),
          }
          tgt = { x: lerp(tgt.x, sup.x, 0.42), y: lerp(tgt.y, sup.y, 0.42) }
        }
        tgt = this.signatureSupportSpot(p, tgt, owner)
        if (this.v2 && this.rules.rebalanceV2) {
          // 1) 无球找空当（受 offBall 属性驱动）：接应目标被防守人贴死时，主动向更开阔、且不堵死传球角度的邻近空当滑步摆脱。
          if (p.line >= 0.35 && dBall < 34 * K) {
            const baseSpace = this.nearestOpp(tgt, oppTeam.players)
            if (baseSpace < 4.8 * K) {
              const offBall = p.ab.offBall ?? 0.65
              const step = (2.6 + 2.2 * offBall) * K
              let bestX = tgt.x
              let bestY = tgt.y
              let bestScore = baseSpace
              for (let k = 0; k < 4; k++) {
                const dx = k === 0 ? t.dir * step * 0.7 : k === 1 ? -t.dir * step * 0.7 : 0
                const dy = k === 2 ? step : k === 3 ? -step : 0
                const cx = clamp(tgt.x + dx, -P.HL + 4, P.HL - 4)
                const cy = clamp(tgt.y + dy, -P.HW + 3, P.HW - 3)
                const sp = this.nearestOpp({ x: cx, y: cy }, oppTeam.players)
                // 优先离防守人更远，同时略倾向拉开与持球人的横向角度
                const score = sp + 0.12 * Math.min(8 * K, Math.abs(cy - b.y))
                if (score > bestScore + 0.35 * K) {
                  bestScore = score
                  bestX = cx
                  bestY = cy
                }
              }
              const blend = clamp(0.45 + 0.45 * offBall, 0.45, 0.9)
              tgt = { x: lerp(tgt.x, bestX, blend), y: lerp(tgt.y, bestY, blend) }
            }
          }
          // 2) 进攻无球防扎堆：与己方其他无球进攻队友目标点过近（< 5.5m）时自动温和错位，拉开前后点与肋部层次。
          if (p.line >= 0.45) {
            const minGap = 5.5 * K
            for (let i = 0; i < t.players.length; i++) {
              const mate = t.players[i]
              if (mate === p || mate.slot === 0 || mate.pid === b.owner || mate.line < 0.45) continue
              const mx = mate.target ? mate.target.x : mate.pos.x
              const my = mate.target ? mate.target.y : mate.pos.y
              const dx = tgt.x - mx
              const dy = tgt.y - my
              const d = Math.sqrt(dx * dx + dy * dy)
              if (d < minGap) {
                const push = (minGap - d) * 0.55
                const uy = d > 1e-3 ? dy / d : (p.hn.y >= mate.hn.y ? 1 : -1)
                const ux = d > 1e-3 ? dx / d : (p.pid > mate.pid ? 0.4 : -0.4)
                tgt = {
                  x: clamp(tgt.x + ux * push * 0.6, -P.HL + 4, P.HL - 4),
                  y: clamp(tgt.y + uy * push, -P.HW + 3, P.HW - 3),
                }
              }
            }
          }
        }
        if (p.line >= 0.6) {
          const onsideLx = Math.max(0, b.x * t.dir, this.secondLastLx(t, oppTeam)) - 1.2
          tgt.x = Math.min(tgt.x * t.dir, onsideLx) * t.dir
        }
        const advanceGap = (tgt.x - p.pos.x) * t.dir
        const isWideMidAdv = (p.role === 'LW' || p.role === 'RW') && p.line >= 0.52 && p.hn.x >= 0.48
        p.urgency = advanceGap > 6 * K
          ? (p.line >= 0.6
            ? (this.v2 ? 0.72 : 0.68)
            : isWideMidAdv
              ? (this.v2 ? 0.68 : 0.62)
              : is532Wb
                ? (this.v2 ? 0.64 : 0.58)
                : (this.v2 ? 0.60 : 0.55))
          : (dBall < 32 * K ? (this.v2 ? 0.50 : 0.46) : (this.v2 ? 0.38 : 0.34))
        p.mode = dBall < 32 * K || advanceGap > 6 * K ? 'support' : 'idle'
      }
      p.target = tgt
      return
    }

    // ---- 防守 ----
    p.runTarget = null
    if (t.presser === p.pid || t.presser2 === p.pid) {
      const ip = owner ? { x: owner.pos.x + owner.vel.x * 0.55, y: owner.pos.y + owner.vel.y * 0.55 }
        : this.predictBall(0.5)
      // 足球规则：对方门将在本方禁区抱球/发球时，逼抢球员必须退开至安全距离（≥ 8.5m），不得贴脸 0.4m 堵门将出球
      if (this.keeperDistribution && owner?.role === 'GK') {
        const g = this.goalOf(t)
        const away = norm(g.x - owner.pos.x, g.y - owner.pos.y)
        const lateral = t.presser2 === p.pid ? (p.pos.y >= owner.pos.y ? 5.5 * K : -5.5 * K) : 0
        const safeDist = 9.0 * K
        p.target = {
          x: clamp(owner.pos.x + away.x * safeDist, -P.HL + 2, P.HL - 2),
          y: clamp(owner.pos.y + away.y * safeDist + lateral, -P.HW + 2, P.HW - 2),
        }
        p.urgency = 0.65
        p.mode = 'press'
        return
      }
      if (this.tacticalMechanics && t.presser2 === p.pid) {
        p.target = this.secondPresserTarget(t, owner, ip)
        p.urgency = 0.85
        p.mode = 'press'
        return
      }
      const g = this.goalOf(t)
      const side = norm(g.x - ip.x, g.y - ip.y)
      p.target = { x: ip.x + side.x * 0.4, y: ip.y + side.y * 0.4 }
      p.urgency = 0.90
      p.mode = 'press'
      return
    }
    if (t.cover === p.pid) {
      const g = this.goalOf(t)
      const ip = owner ? owner.pos : b
      const dirv = norm(g.x - ip.x, g.y - ip.y)
      const v2 = t.tactics.instructions
      const rebCompact = this.rules.rebalanceV2 && b.x * t.dir < -(P.HL - 32 * K)
        && (v2 ? (v2.defense.line !== 'high' || v2.defense.intensity !== 'high') : (t.tactics.line <= 0.55 || t.tactics.press <= 0.55))
      const compactScreen = (this.tacticalMechanics && !!v2
        && (v2.defense.intensity === 'low' || v2.defense.line === 'low')) || rebCompact
      const screenDist = compactScreen ? 3.6 : 5.5
      p.target = { x: ip.x + dirv.x * screenDist, y: ip.y + dirv.y * screenDist }
      p.urgency = compactScreen ? 0.72 : (this.v2 ? 0.66 : 0.50)
      p.mode = 'cover'
      return
    }
    if (t.marks[p.slot] >= 0) {
      const o = this.players[t.marks[p.slot]]
      const g = this.goalOf(t)
      const dirv = norm(g.x - o.pos.x, g.y - o.pos.y)
      const toBall = norm(b.x - o.pos.x, b.y - o.pos.y)
      const deepThird = Math.abs(o.pos.x) > P.HL - 35 * K
      const ownThird = o.pos.x * t.dir < -(P.HL - 35 * K)
      // 盯人贴身 / 上抢截击贴得更近、站在接球线路上；拖后补位留在对手身后一个身位。
      const stepUp = this.pref(p, 'stepUp')
      const sweep = this.pref(p, 'sweepCover')
      const tight = clamp(this.pref(p, 'markTight') + 0.5 * stepUp - 0.5 * Math.max(0, sweep), -1, 1)
      const r = (deepThird ? 1.35 : 1.8) * (1 - 0.30 * tight)
      const goalW = clamp(0.55 + 0.15 * Math.max(0, sweep) - 0.08 * stepUp, 0.3, 0.8)
      const v2 = t.tactics.instructions
      const lowBlockMark = this.tacticalMechanics && !!v2
        && (v2.defense.line === 'low' || v2.defense.intensity === 'low')
      if (lowBlockMark) {
        const effDef = execution(this.teamFamiliarity(t), this.tacticsParams, INSTRUCTION_DIFFICULTY.line)
        const gw = ownThird ? lerp(0.55, 0.82, effDef) : 0.55
        const bw = ownThird ? 1 - gw : 0.45
        let targetLx = (o.pos.x + (dirv.x * gw + toBall.x * bw) * r + o.vel.x * 0.10) * t.dir
        const targetY = o.pos.y + (dirv.y * gw + toBall.y * bw) * r + o.vel.y * 0.10
        if (ownThird) {
          targetLx = Math.min(targetLx, Math.max(-P.HL + 2, o.pos.x * t.dir - 0.95 * K * effDef))
        }
        if (p.line <= 0.25 && b.x * t.dir > -24 * K) {
          targetLx = Math.max(targetLx, -P.HL + lerp(16, 22, effDef) * K)
        }
        p.target = this.defensiveWidthTarget(p, { x: targetLx * t.dir, y: targetY })
        p.urgency = ownThird
          ? lerp(this.v2 ? 0.66 : 0.55, this.v2 ? 0.76 : 0.68, effDef)
          : deepThird ? (this.v2 ? 0.68 : 0.55) : (this.v2 ? 0.50 : 0.36)
      } else {
        const rebMidLowBlock = this.rules.rebalanceV2 && ownThird
          && (v2 ? (v2.defense.line !== 'high' || v2.defense.intensity !== 'high') : (t.tactics.line <= 0.55 || t.tactics.press <= 0.55))
        const gw = rebMidLowBlock ? Math.max(goalW, 0.72) : goalW
        const bw = 1 - gw
        p.target = {
          x: o.pos.x + (dirv.x * gw + toBall.x * bw) * r + o.vel.x * 0.10,
          y: o.pos.y + (dirv.y * gw + toBall.y * bw) * r + o.vel.y * 0.10,
        }
        p.target = this.defensiveWidthTarget(p, p.target)
        p.urgency = rebMidLowBlock ? (this.v2 ? 0.74 : 0.62) : (deepThird ? (this.v2 ? 0.68 : 0.55) : (this.v2 ? 0.50 : 0.36))
      }
      if (tight !== 0) p.urgency = clamp(p.urgency + 0.06 * tight, 0.2, 0.95)
      // 高位快节奏压迫在刚丢球面对对手反击时，压上的后卫线存在转身回追延迟（慢速控球保持紧凑 rest-defense 不受影响）。
      if (this.tacticalMechanics && v2?.defense.line === 'high' && v2.possession.tempo === 'fast'
        && p.line <= 0.25 && p.pos.x * t.dir > -18 * K && this.inWindow(t.lossAt, 1.5)) {
        const oppV2 = this.other(t).tactics.instructions
        if (oppV2 && (oppV2.transition.onGain === 'counter' || oppV2.possession.passing === 'direct')) {
          p.urgency = Math.min(p.urgency, 0.56)
        }
      }
      p.mode = 'mark'
      return
    }

    p.target = this.defensiveWidthTarget(p, this.formationTarget(p))
    if (this.tacticalMechanics && t.tactics.instructions?.transition.onLoss === 'regroup'
      && this.inWindow(t.lossAt) && p.pos.x * t.dir > 0) {
      p.urgency = this.v2 ? 0.54 : 0.44
    } else if (this.v2 && (p.pos.x - b.x) * t.dir > 3 * K) {
      // 在球前方失位：快速回追而不是慢步走
      p.urgency = 0.58
    } else {
      p.urgency = this.v2 ? 0.33 : 0.24
    }
    const ownV2 = t.tactics.instructions
    if (this.tacticalMechanics && ownV2?.defense.line === 'high' && ownV2.possession.tempo === 'fast'
      && p.line <= 0.25 && p.pos.x * t.dir > -18 * K && this.inWindow(t.lossAt, 1.5)) {
      const oppV2 = this.other(t).tactics.instructions
      if (oppV2 && (oppV2.transition.onGain === 'counter' || oppV2.possession.passing === 'direct')) {
        p.urgency = Math.min(p.urgency, 0.52)
      }
    }
    // 回防意愿：在球前方失位时全力回追；拉低则留在前场慢回。
    const trackBack = this.pref(p, 'trackBack')
    if (trackBack !== 0 && (p.pos.x - b.x) * t.dir > 0) {
      p.urgency = trackBack > 0 ? Math.max(p.urgency, 0.58 + 0.12 * trackBack) : p.urgency * (1 + 0.3 * trackBack)
    }
    // 内收边卫：本方中卫前顶或球入本方半场时主动提速内收补中，不在边线发呆。
    const backlineCover = this.pref(p, 'backlineCover')
    if (backlineCover > 0 && p.line <= 0.35) {
      const lineX = clamp(K * (-30 + t.tactics.line * 26) + (b.x * t.dir + P.HL) * 0.16, -40 * K, -5 * K)
      if (b.x * t.dir < 0 || this.hasSteppedUpCentralDefender(t, p, lineX)) {
        p.urgency = Math.max(p.urgency, 0.68 + 0.08 * backlineCover)
      }
    }
    // 逼抢前锋：无球态提高反抢与回撤协防积极性。
    const pressForward = this.pref(p, 'pressForward')
    if (pressForward > 0) {
      p.urgency = Math.max(p.urgency, 0.56 + 0.08 * pressForward)
    }
    p.mode = 'idle'
  }

  /** 无球宽度只处理盯人和阵形目标，不移动上抢者、协防者或实际拦截者。 */
  private defensiveWidthTarget(p: PesPlayer, raw: Vec2): Vec2 {
    const P = this.spec
    const t = this.teams[p.ti]
    const width = t.tactics.instructions?.advanced?.defense?.width
    if (!this.tacticalMechanics || !width || width === 'normal' || this.ball.frozen) return raw
    const possession = this.possessionTeam()
    if (!possession || possession === t) return raw
    const opponent = this.other(t)
    const eligible = t.players.filter((q) => q.slot !== 0 && q.stun <= 0 && q.pid !== t.presser
      && q.pid !== t.presser2 && q.pid !== t.cover
      && !(this.contact && this.ball.owner < 0 && this.ball.meta?.icpt === q.pid)).sort((a, b) => a.pid - b.pid)
    if (eligible.length < 2 || !eligible.includes(p)) return raw
    const minY = -P.HW + 2.5
    const maxY = P.HW - 2.5
    let sum = 0
    for (const q of eligible) {
      const mark = t.marks[q.slot]
      const o = mark >= 0 ? opponent.players.find((other) => other.pid === mark) : undefined
      let y: number
      if (q === p) y = raw.y
      else if (o) {
        const g = this.goalOf(t)
        const goalDirection = norm(g.x - o.pos.x, g.y - o.pos.y)
        const ballDirection = norm(this.ball.x - o.pos.x, this.ball.y - o.pos.y)
        const r = Math.abs(o.pos.x) > P.HL - 35 * P.K ? 1.35 : 1.8
        const v2 = t.tactics.instructions
        const lowBlockMark = !!v2 && (v2.defense.line === 'low' || v2.defense.intensity === 'low')
        const ownThird = lowBlockMark && o.pos.x * t.dir < -(P.HL - 35 * P.K)
        if (ownThird) {
          const effDef = execution(this.teamFamiliarity(t), this.tacticsParams, INSTRUCTION_DIFFICULTY.line)
          const gw = lerp(0.55, 0.82, effDef)
          y = o.pos.y + (goalDirection.y * gw + ballDirection.y * (1 - gw)) * r + o.vel.y * 0.10
        } else {
          y = o.pos.y + (goalDirection.y * 0.55 + ballDirection.y * 0.45) * r + o.vel.y * 0.10
        }
      } else y = this.formationTarget(q).y
      if (!Number.isFinite(y)) return raw
      sum += clamp(y, minY, maxY)
    }
    const center = sum / eligible.length
    const rawY = clamp(raw.y, minY, maxY)
    const strength = execution(this.teamFamiliarity(t), this.tacticsParams)
    const compactness = clamp(this.tacticsParams.defenseCompactness ?? 0.15, 0, 0.35)
    const scale = 1 + compactness * triOf(width) * strength
    const proposed = center + (rawY - center) * scale
    let low = Math.max(minY, rawY - 3 * P.K)
    let high = Math.min(maxY, rawY + 3 * P.K)
    const marked = t.marks[p.slot]
    const o = marked >= 0 ? opponent.players.find((other) => other.pid === marked) : undefined
    if (o) {
      const maxGap = Math.abs(rawY - o.pos.y) + Math.max(0, this.tacticsParams.defenseMarkBuffer ?? 1.5) * P.K
      low = Math.max(low, o.pos.y - maxGap)
      high = Math.min(high, o.pos.y + maxGap)
    }
    return Number.isFinite(proposed) && low <= high ? { x: raw.x, y: clamp(proposed, low, high) } : raw
  }

  /** 职责专属的无球插上：边后卫套边、前插中场后插禁区（与普通前插共用最多 2 人同时冲刺的上限）。 */
  private signatureRun(p: PesPlayer, runners: number): void {
    if (runners >= 2 || this.time <= p.runUntil || p.slot === 0) return
    const P = this.spec
    const K = P.K
    const t = this.teams[p.ti]
    const b = this.ball
    const bxt = b.x * t.dir
    const overlap = Math.max(this.pref(p, 'overlap'), this.pref(p, 'highOverlap') * 1.25)
    const canOverlap = p.role === 'LB' || p.role === 'RB' || ((p.role === 'LW' || p.role === 'RW') && p.hn.x <= 0.48)
    if (overlap > 0 && canOverlap) {
      const homeY = this.homeWorld(p).y
      const sameFlank = Math.sign(b.y) === Math.sign(homeY) && Math.abs(b.y) > 6 * K
      const ahead = bxt - p.pos.x * t.dir
      if (sameFlank && ahead > 4 * K && bxt > -12 * K && bxt < P.HL - 14 * K && this.rng.float() < 0.03 + 0.06 * overlap) {
        p.runTarget = { x: clamp(bxt + 9 * K, -P.HL + 6, P.HL - 8 * K) * t.dir, y: (Math.sign(homeY) || 1) * (P.HW - 3.5) }
        p.runUntil = this.time + 1.8 + 0.6 * overlap
      }
      return
    }
    const lateRun = this.pref(p, 'lateRun')
    if (lateRun > 0 && p.line > 0.3 && p.line < 0.75 && bxt > P.HL - 34 * K) {
      const owner = b.owner >= 0 ? this.players[b.owner] : null
      if (owner && owner.ti === p.ti && owner !== p && this.rng.float() < 0.03 + 0.05 * lateRun) {
        const spotLx = P.HL - this.penaltySpotDepth() - 1.5 * K
        p.runTarget = { x: spotLx * t.dir, y: clamp(-b.y * 0.25, -P.PEN_W / 3, P.PEN_W / 3) }
        p.runUntil = this.time + 1.6 + 0.5 * lateRun
      }
    }
  }

  /** 职责专属的无球接应站位：抢点包抄、二点前插。 */
  private signatureSupportSpot(p: PesPlayer, tgt: Vec2, owner: PesPlayer | null): Vec2 {
    const P = this.spec
    const K = P.K
    const t = this.teams[p.ti]
    const b = this.ball
    const bxt = b.x * t.dir
    const poach = this.pref(p, 'poach')
    if (poach !== 0 && bxt > P.HL - 30 * K && Math.abs(b.y) > P.PEN_W / 2 - 2) {
      if (poach > 0) {
        const spot = { x: (P.HL - 5.5 * K) * t.dir, y: (Math.sign(b.y) || 1) * 2.2 }
        return { x: lerp(tgt.x, spot.x, 0.55 * poach), y: lerp(tgt.y, spot.y, 0.55 * poach) }
      }
      return { x: lerp(tgt.x, (P.HL - P.PEN_D - 2 * K) * t.dir, 0.4 * -poach), y: tgt.y }
    }
    const second = this.pref(p, 'secondBall')
    if (second > 0 && owner && owner.ti === p.ti && owner !== p && bxt > P.HL - 28 * K) {
      const spot = { x: (P.HL - P.PEN_D - 2.5 * K) * t.dir, y: b.y * 0.25 }
      return { x: lerp(tgt.x, spot.x, 0.5 * second), y: lerp(tgt.y, spot.y, 0.5 * second) }
    }
    return tgt
  }

  /** 上抢人选的距离权重：逼抢积极、上抢截击的球员更容易被派去上抢；屏障/拖后补位的球员守住位置。 */
  private pressWeight(t: PesTeam, p: PesPlayer, ip: Vec2): number {
    const K = this.spec.K
    let f = 1 - 0.18 * this.pref(p, 'press')
    const stepUp = this.pref(p, 'stepUp')
    if (stepUp !== 0) {
      const ahead = (ip.x - p.pos.x) * t.dir
      if (ahead > 0 && ahead < 14 * K) f -= 0.14 * stepUp
    }
    const screen = this.pref(p, 'screen')
    if (screen > 0 && Math.abs(ip.y - p.pos.y) > 10 * K) f += 0.2 * screen
    const sweep = this.pref(p, 'sweepCover')
    if (sweep > 0) f += 0.2 * sweep
    const backlineCover = this.pref(p, 'backlineCover')
    if (backlineCover > 0) f += 0.18 * backlineCover
    const pressForward = this.pref(p, 'pressForward')
    if (pressForward > 0) f -= 0.20 * pressForward
    return clamp(f, 0.55, 1.5)
  }

  /** 本方中路后卫（中卫）是否正在上抢或明显前顶离开防线，需要边后卫内收补中。 */
  private hasSteppedUpCentralDefender(t: PesTeam, self: PesPlayer, lineX: number): boolean {
    const K = this.spec.K
    const dir = t.dir
    for (let i = 0; i < t.players.length; i++) {
      const q = t.players[i]
      if (q === self || q.slot === 0 || q.stun > 0) continue
      if (q.line > 0.25 || Math.abs(q.hn.y - 0.5) >= 0.24) continue
      if (q.pid === t.presser || q.pid === t.presser2 || q.pos.x * dir > lineX + 2.5 * K) return true
    }
    return false
  }

  private decideLoose(p: PesPlayer): void {
    const b = this.ball
    const t = this.teams[p.ti]
    p.runTarget = null
    const ip = this.interceptPoint(p, 1.4)
    const mates = t.players.filter((q) => q.slot !== 0)
    mates.sort((a, c) => dist2(a.pos, b) - dist2(c.pos, b))
    const rank = mates.indexOf(p)
    const eta = dist(p.pos, ip) / Math.max(2.5, this.maxSpeed(p) * 0.7)
    if (rank < 2 && eta < 3.0) {
      p.target = ip
      p.urgency = 0.9
      p.mode = 'press'
    } else {
      p.target = this.formationTarget(p)
      p.urgency = 0.35
      p.mode = 'idle'
    }
  }

  /* ---- 阵型目标：区域式 ---- */
  private formationTarget(p: PesPlayer): Vec2 {
    const P = this.spec
    const K = P.K
    const t = this.teams[p.ti]
    const dir = t.dir
    const tac = t.tactics
    const b = this.ball
    const inPoss = this.possessionTeam() === t
    const bxt = b.x * dir
    const byt = b.y * dir

    const lx0 = (p.hn.x - 0.5) * P.L
    const ly0 = (p.hn.y - 0.5) * P.W

    const kx = 0.10 + 0.36 * p.line // 后卫几乎不跟球漂，前锋跟随最多
    const ky = 0.42 + 0.34 * p.line

    let lx = lx0 + bxt * kx
    let ly = ly0 * (0.72 + 0.6 * tac.width) + byt * ky * (1 - 0.30 * tac.width)

    // 新指令的持球宽度：只缩放相对球队中心的横向偏移，不把整体随球移动当成宽度；每个目标只缩放一次。
    const v2 = tac.instructions
    if (v2 && inPoss) {
      const center = this.possessionCenterY(t)
      const sign = triOf(v2.possession.width)
      const widthEff = execution(this.teamFamiliarity(t), this.tacticsParams, INSTRUCTION_DIFFICULTY.width)
      ly = center + (ly - center) * (1 + this.tacticsParams.wWidth * sign * widthEff)
    }

    const rawLine = v2 ? this.tacticsParams.lineValue[v2.defense.line] : tac.line
    const effLine = v2
      ? 0.5 + (rawLine - 0.5) * (t.lineBias ?? execution(this.teamFamiliarity(t), this.tacticsParams, INSTRUCTION_DIFFICULTY.line))
      : tac.line
    const lowCounterBreak = this.tacticalMechanics && v2?.defense.line === 'low' && v2.transition.onGain === 'counter'
    let inPossShift = this.tacticalMechanics ? (4.5 + 5.0 * effLine) : (3 + 8 * effLine)
    // 低位防反持球时仅后卫线与中场保持紧凑防反结构，锋线保持正常纵深等待长传反击。
    if (lowCounterBreak && p.line >= 0.70) inPossShift = Math.max(inPossShift, 8.5)
    lx += K * (inPoss ? inPossShift : -(2 + 6 * (1 - tac.press)))

    // The classic line slider needs a target shift too: lineX only caps forward movement.
    if (!inPoss && (v2 || this.rules.sliderLineDepth)) {
      const depth = K * (rawLine - 0.5) * 2 * this.tacticsParams.lineDepth * (v2 ? (t.lineBias ?? 1) : 1)
      if (v2 && !this.tacticalMechanics) {
        lx += depth * (p.line <= 0.35 ? 1 : p.line <= 0.55 ? 0.6 : 0.15)
      } else if (depth < 0) {
        // 低位防守优先压缩中场与后卫线之间的肋部/弧顶空当；快速防反保留锋线靠前做反击支点，中后场继续严密落位。
        const counterOutlet = v2?.transition.onGain === 'counter' && v2.transition.onLoss !== 'regroup' && p.line >= 0.75
        lx += depth * (p.line <= 0.35 ? 0.72 : p.line <= 0.55 ? 1.02 : counterOutlet ? 0.25 : 0.55)
      } else {
        const highScale = clamp01((bxt + 22 * K) / (24 * K))
        lx += depth * highScale * (p.line <= 0.35 ? 0.78 : p.line <= 0.55 ? 0.65 : 0.20)
      }
    }

    if (!inPoss) {
      // 防线：最高不能超过这条线；高位防线压上时适当高出中位（留出身后真实空当但不把中场压成铁壁），中/低位仍封顶在 -10m。
      const defEffLine = this.tacticalMechanics && effLine > 0.5
        ? lerp(0.5, effLine, clamp01((bxt + 24 * K) / (28 * K)))
        : effLine
      const maxLineX = this.tacticalMechanics && defEffLine > 0.55
        ? lerp(-10 * K, -6 * K, clamp01((defEffLine - 0.55) / 0.30))
        : -10 * K
      const lineX = clamp(K * (-30 + defEffLine * 24) + (bxt + P.HL) * 0.16, -40 * K, maxLineX)
      // 回防意愿：中前场球员防守站位更深 / 更靠前留反击点。
      const trackBack = this.pref(p, 'trackBack')
      if (trackBack !== 0 && p.line >= 0.4) lx -= K * trackBack * 5
      // 屏障防线：钉在后卫线正前方、守住中路。
      const screen = this.pref(p, 'screen')
      if (screen > 0) {
        lx = Math.min(lx, lineX + (10 - 3 * screen) * K)
        ly *= 1 - 0.35 * screen
      }
      // 仅真正后卫线（CB/LB/RB，line <= 0.25）钉齐防线高度；后腰（DMF，line = 0.35）停在防线身前做屏障，不压平进五后卫/六后卫。
      if (p.line <= 0.25) lx = Math.min(lx, lineX)
      else if (p.line <= 0.38) lx = Math.min(lx, lineX + 6.5 * K)
      if (p.line <= 0.55) lx = Math.min(lx, bxt - 2.0)
      // 拖后补位 / 上抢中卫：拖后中卫略深清理身后，上抢中卫略前顶形成前后层次。
      const sweep = this.pref(p, 'sweepCover')
      if (sweep !== 0 && p.line <= 0.25 && bxt > 0) lx -= K * sweep * 2.5 * clamp01(bxt / (12 * K))
      const stepUp = this.pref(p, 'stepUp')
      if (stepUp > 0 && p.line <= 0.25 && bxt > -12 * K) lx += K * stepUp * 1.5
      // 逼抢前锋：无球时顶在更高位置并向球侧靠拢，方便就地反抢对手出球。
      const pressForward = this.pref(p, 'pressForward')
      if (pressForward > 0 && p.line >= 0.7) {
        lx += K * 4.5 * pressForward
        ly = lerp(ly, byt, 0.25 * clamp(pressForward, 0, 1.5))
      }
      // 肋部前腰：无球回防时保持肋部半空间站位，与屏障后腰（收中）区分。
      const defHalfSpace = this.pref(p, 'halfSpace')
      if (defHalfSpace > 0 && p.line > 0.35 && p.line < 0.8) {
        const hsSide = Math.sign(ly0 || ly) || 1
        ly = lerp(ly, hsSide * 0.22 * P.W, 0.35 * clamp(defHalfSpace, 0, 1.5))
      }
      // 内收边卫：无球时主动收窄肋部；当本方中卫前顶上抢时大幅内收并拖后保护中路空当。
      const backlineCover = this.pref(p, 'backlineCover')
      const isDefFullback = p.role === 'LB' || p.role === 'RB'
      const isWingback = (p.role === 'LW' || p.role === 'RW') && p.hn.x <= 0.48 && Math.abs(p.hn.y - 0.5) >= 0.24
      if (this.rules.fullbackDefTuck && (isDefFullback || isWingback)) {
        // 所有边后卫与三中卫翼卫的基础防守内收：
        // 1) 球在弱侧进入本方半场时收窄保护远门柱/肋部；
        // 2) 球深入本方禁区/肋部（非本侧边线）时，两边卫一起向禁区宽度收缩（若本侧边路有对手接应则留在大禁区线兼顾）；
        // 3) 中卫上抢或对手中路前插单刀时内收补中。
        const fbSide = Math.sign(ly0) || 1
        const depthFactor = clamp01((16 * K - bxt) / (44 * K))
        const weakFactor = clamp01((6 * K - byt * fbSide) / (26 * K))
        if (depthFactor > 0 && weakFactor > 0) {
          ly = lerp(ly, fbSide * 7.5 * K, 0.50 * depthFactor * weakFactor)
        }
        // 三中卫阵型翼卫（如 3-5-2 / 3-4-3 / 3-4-2-1 的 lwb/rwb，hn.x ≤ 0.48、line = 0.55）在对手推进过中线后及早回收，与三中卫连成五后卫保护肋部。
        if (p.line > 0.35 && bxt < 4 * K) {
          const wbDrop = clamp01((4 * K - bxt) / (28 * K))
          lx = Math.min(lx, lerp(lx, lineX + 2.0 * K, 0.85 * wbDrop))
        }
        const opp = this.other(t)
        const boxDepth = clamp01((-22 * K - bxt) / (20 * K))
        const centralBall = clamp01((16 * K - byt * fbSide) / (16 * K))
        if (boxDepth > 0 && centralBall > 0) {
          let hasFlankThreat = false
          for (let i = 0; i < opp.players.length; i++) {
            const o = opp.players[i]
            if (o.slot === 0) continue
            const oLx = o.pos.x * dir
            const oLy = o.pos.y * dir
            if (oLx < -12 * K && oLy * fbSide > 16 * K) {
              hasFlankThreat = true
              break
            }
          }
          const isWeakSide = byt * fbSide <= 0
          const targetY = hasFlankThreat
            ? fbSide * (isWeakSide ? 15.5 : 17.5) * K
            : fbSide * (isWeakSide ? 10.0 : 12.5) * K
          const boxBlend = (hasFlankThreat ? 0.56 : isWeakSide ? 0.78 : 0.68) * boxDepth * centralBall
          ly = lerp(ly, targetY, boxBlend)
        }
        if (backlineCover === 0 && byt * fbSide < 22 * K && this.hasSteppedUpCentralDefender(t, p, lineX)) {
          const coverBlend = byt * fbSide < 6 * K ? 0.34 : 0.22
          ly = lerp(ly, clamp(byt * 0.35, -10 * K, 10 * K), coverBlend)
          lx -= K * 1.2
        }
        // 对方无球中路前锋/跑动者已经插到防线附近或身后：即使球还在中前场或边路，边后卫也立即内收并退至球门侧保护。
        let bestRunner: PesPlayer | null = null
        let bestRunnerLx = Infinity
        for (let i = 0; i < opp.players.length; i++) {
          const o = opp.players[i]
          if (o.slot === 0 || o.pid === b.owner) continue
          if (Math.abs(o.pos.y) > 16 * K) continue
          const oLx = o.pos.x * dir
          if (oLx < 8 * K && (oLx < lineX + 5 * K || o.mode === 'run') && oLx < bestRunnerLx) {
            bestRunnerLx = oLx
            bestRunner = o
          }
        }
        if (bestRunner) {
          const runnerThreat = clamp01((10 * K - bestRunnerLx) / (32 * K))
          const tuckBlend = clamp(0.32 + 0.42 * runnerThreat, 0, 0.78)
          const bestRunnerLy = bestRunner.pos.y * dir
          const coverY = clamp(bestRunnerLy * 0.55 + fbSide * 7.5 * K, -12 * K, 12 * K)
          ly = lerp(ly, coverY, tuckBlend)
          if (bestRunnerLx < lx + 2 * K) {
            lx = Math.min(lx, lerp(lx, bestRunnerLx - 2.0 * K, clamp(0.45 + 0.45 * runnerThreat, 0, 0.9)))
          }
        }
      }
      if (backlineCover > 0 && p.line <= 0.35) {
        ly *= 1 - 0.28 * backlineCover
        if (this.hasSteppedUpCentralDefender(t, p, lineX)) {
          ly = lerp(ly, clamp(byt * 0.35, -8 * K, 8 * K), clamp01(0.45 + 0.22 * backlineCover))
          lx -= K * (2.2 + 1.4 * backlineCover)
        }
      }
      const tempoSwitch = this.pref(p, 'tempoSwitch')
      if (tempoSwitch > 0) ly *= 1 - 0.2 * tempoSwitch
      if (this.tacticalMechanics && v2?.defense.line === 'low' && v2.transition.onLoss === 'regroup' && bxt < -16 * K && p.line >= 0.7) {
        // 深度低位回撤被压制在本方三区时，前锋同样需适当回撤衔接，避免全守铁桶阵零代价留前场反击点。
        lx = Math.min(lx, bxt + 20 * K)
      }
      lx = Math.max(lx, -P.HL + 6 * K)
    } else {
      const runPref = this.pref(p, 'forwardRun')
      if (runPref !== 0) lx += K * runPref * 7.5
      const holdPull = runPref < 0 ? K * (-runPref) * 6 : 0
      const capLx = (p.line >= 0.85 ? P.HL - 9 * K : P.HL - 13 * K) - holdPull
      lx = Math.min(lx, capLx)
      if (p.line >= 0.85) lx = Math.max(lx, Math.min(bxt + 3 * K - holdPull, P.HL - 9 * K - holdPull))
      else if (p.line >= 0.6) {
        lx = Math.max(lx, Math.min(bxt + 3 * K - holdPull, P.HL - 16 * K - holdPull))
        // 居中影锋（4-4-1-1 的 ss，hn.y = 0.50）控球时主动向球侧肋部错位接应，避免与同在 y=0.50 的中锋叠成一条竖线。
        if (p.role === 'ST' && Math.abs(p.hn.y - 0.5) < 0.05) {
          const roamSide = byt >= 0 ? 1 : -1
          ly = clamp(ly + roamSide * 7.5 * K, -14 * K, 14 * K)
        }
      }
      else if (p.line >= 0.52) {
        // 区分高位边前卫（4-4-2 / 4-4-1-1 / 4-2-3-1 / 4-1-4-1，hn.x >= 0.48）与三中卫翼卫（hn.x < 0.48）的控球纵深：
        // 边前卫控球时压到球前/前场肋部提供进攻支援，翼卫保持中前场攻防平衡纵深。
        const wideMid = p.hn.x >= 0.48
        lx = Math.max(lx, Math.min(bxt + (wideMid ? 2.5 : -3.5) * K - holdPull, P.HL - (wideMid ? 15 : 19) * K - holdPull))
      } else if (p.line > 0.35) {
        // 高位 #8（如 4-1-4-1 的 cml/cmr，hn.x >= 0.47）在控球阶段更积极推进到肋部支援单中锋。
        const advMid = p.hn.x >= 0.47
        lx = Math.max(lx, Math.min(bxt - (advMid ? 3 : 8) * K - holdPull, P.HL - (advMid ? 18 : 22) * K - holdPull))
      }
      else if (p.line > 0.22) lx = Math.max(lx, Math.min(bxt - 18 * K - holdPull, P.HL - 30 * K - holdPull))
      else if (p.role === 'LB' || p.role === 'RB') {
        // 5-3-2 翼卫（hn.x >= 0.25）与四后卫边卫控球时不再和中卫一起被压在球后 32m，能够套上支援进攻。
        const wb = p.hn.x >= 0.25
        lx = Math.max(lx, Math.min(bxt - (wb ? 3 : 21) * K - holdPull, P.HL - (wb ? 15 : 32) * K - holdPull))
      } else lx = Math.max(lx, Math.min(bxt - 32 * K - holdPull, P.HL - 40 * K - holdPull))
      const shifted = this.signatureShape(p, lx, ly, lx0, ly0, bxt, byt)
      lx = shifted.lx
      ly = shifted.ly
    }

    lx = clamp(lx, -P.HL + 3, P.HL - 3)
    ly = clamp(ly, -P.HW + 2.5, P.HW - 2.5)
    return { x: lx * dir, y: ly * dir }
  }

  /** 职责专属的控球站位：贴边拉开、内切半空间、收中接应、出球前提、内收组织、回撤要球、背身支点、游弋线间、拖后补位。 */
  private signatureShape(p: PesPlayer, lx: number, ly: number, lx0: number, ly0: number, bxt: number, byt: number): { lx: number; ly: number } {
    const P = this.spec
    const K = P.K
    const side = Math.sign(ly0 || ly) || 1
    const sweep = this.pref(p, 'sweepCover')
    if (sweep > 0) lx -= K * 4 * sweep
    const longSwitch = this.pref(p, 'longSwitch')
    if (longSwitch > 0) lx += K * 1.5 * longSwitch
    const backlineCover = this.pref(p, 'backlineCover')
    if (backlineCover > 0) {
      lx -= K * 3 * backlineCover
      ly *= 1 - 0.32 * backlineCover
    }
    const highOverlap = this.pref(p, 'highOverlap')
    if (highOverlap > 0) {
      lx += K * 7.0 * highOverlap
      ly += side * K * 3.5 * highOverlap
    }
    const tempoSwitch = this.pref(p, 'tempoSwitch')
    if (tempoSwitch > 0) lx -= K * 3 * tempoSwitch
    const halfSpace = this.pref(p, 'halfSpace')
    if (halfSpace > 0) {
      ly = lerp(ly, side * 0.24 * P.W, 0.48 * halfSpace)
      lx += K * 3.5 * halfSpace
    }
    const hug = this.pref(p, 'hugLine')
    if (hug !== 0) ly += side * K * 5 * hug
    const cutInside = this.pref(p, 'cutInside')
    if (cutInside > 0) {
      const prog = clamp01((bxt + 10 * K) / (36 * K))
      ly = lerp(ly, side * 0.19 * P.W, 0.45 * clamp(cutInside, 0, 1.5) * prog)
      lx += K * 3.0 * cutInside * prog
    }
    const tuck = this.pref(p, 'tuckIn')
    if (tuck !== 0) {
      ly *= 1 - 0.35 * tuck
      if (tuck > 0) lx = Math.min(lx, P.HL - P.PEN_D - 2 * K)
    }
    const invert = this.pref(p, 'invert')
    if (invert > 0) {
      ly *= 1 - 0.5 * invert
      lx += K * 4 * invert
    }
    const drop = this.pref(p, 'dropDeep')
    if (drop > 0 && bxt < 4 * K) {
      lx = lerp(lx, bxt - 6 * K, 0.5 * drop)
      ly = lerp(ly, byt * 0.6, 0.3 * drop)
    } else if (drop < 0) {
      lx += K * 3 * -drop
    }
    const holdUp = this.pref(p, 'holdUp')
    if (holdUp > 0) {
      ly *= 1 - 0.35 * clamp(holdUp, 0, 1.5)
      if (bxt < 8 * K) {
        lx = lerp(lx, Math.min(lx, bxt + 18 * K), 0.22 * clamp(holdUp, 0, 1.5))
      }
    }
    const pocket = this.pref(p, 'pocket')
    if (pocket > 0) {
      const t = this.teams[p.ti]
      const lineLx = this.secondLastLx(t, this.other(t))
      if (bxt > 20 * K) {
        // 球已推进至进攻三区：游弋影锋从线间空当二次前插进入禁区抢点终结，不再滞留禁区外。
        lx = lerp(lx, Math.min(P.HL - 9 * K, lineLx + 2 * K), 0.35 * pocket)
      } else {
        lx = lerp(lx, Math.min(lx, lineLx - 5 * K), 0.45 * pocket)
      }
      ly = lerp(ly, side * 0.18 * P.W, 0.35 * pocket)
    }
    return { lx, ly }
  }

  /**
   * 持球宽度缩放的中心：中性宽度下所有外场球员目标的横向均值。
   * 用目标而不是实际位置，避免把球员惯性 / 随球漂移误当成宽度。
   */
  private possessionCenterY(t: PesTeam): number {
    const P = this.spec
    const tac = t.tactics
    const byt = this.ball.y * t.dir
    let sum = 0
    let n = 0
    for (const p of t.players) {
      if (p.slot === 0) continue
      const ly0 = (p.hn.y - 0.5) * P.W
      const ky = 0.42 + 0.34 * p.line
      sum += ly0 * (0.72 + 0.6 * tac.width) + byt * ky * (1 - 0.30 * tac.width)
      n++
    }
    return n ? sum / n : 0
  }

  /* ---- 防线/越位线 ---- */  private secondLastLx(team: PesTeam, oppTeam: PesTeam): number {
    // 倒数第二名对手，包含门将；门将出击 / 被罚下时也按实际位置排序。
    const xs = oppTeam.players.map((o) => o.pos.x * team.dir).sort((a, b) => b - a)
    return xs[1] ?? -this.spec.HL
  }

  private spaceBehindLine(p: PesPlayer, oppTeam: PesTeam): number {
    const deepest = oppTeam.players.filter((o) => o.role !== 'GK')
      .reduce((mn, o) => Math.min(mn, o.pos.x * oppTeam.dir), this.spec.HL)
    if (this.tacticalMechanics) {
      // 新战术机制：度量对方最后一名外场后卫身后的真实草皮深度（到对方球门线距离），
      // 避免进攻者贴越位线站位时把“距后卫前方的距离”误判成没有身后空间。
      if (p.pos.x * oppTeam.dir < deepest - 2.5 * this.spec.K) return 0
      return deepest + this.spec.HL - 18 * this.spec.K
    }
    return p.pos.x * oppTeam.dir - deepest
  }

  private isOffside(team: PesTeam, player: PesPlayer): boolean {
    if (!this.rules.offside) return false
    if (player.role === 'GK') return false
    if (player.pos.x * team.dir < 0.1) return false
    const oppTeam = this.other(team)
    const line = this.secondLastLx(team, oppTeam)
    const ballLx = this.ball.x * team.dir
    const plx = player.pos.x * team.dir
    return plx > line + 0.3 && plx > ballLx + 0.3
  }

  private nearestOpp(pos: Vec2, opps: PesPlayer[]): number {
    let best = 1e9
    for (const o of opps) {
      const d = dist2(pos, o.pos)
      if (d < best) best = d
    }
    return Math.sqrt(best)
  }

  private pressure(p: PesPlayer): number {
    const opps = this.other(this.teams[p.ti]).players
    let s = 0
    for (const o of opps) {
      const d = dist(o.pos, p.pos)
      if (d < 7) s += (1 - d / 7)
    }
    return clamp01(s / 2.2)
  }

  private laneClearance(a: Vec2, b: Vec2, opps: PesPlayer[]): number {
    let min = 1e9
    for (const o of opps) {
      const d = segDist(o.pos.x, o.pos.y, a.x, a.y, b.x, b.y)
      if (d < min) min = d
    }
    return min
  }

  /** 高弧度长传的线路净空：与结算内核 findLineInterceptors 的 3D 越顶区间（0.26 < t < 0.74）保持一致。 */
  private loftedLaneClearance(a: Vec2, b: Vec2, opps: PesPlayer[]): number {
    const dx = b.x - a.x
    const dy = b.y - a.y
    const lenSq = dx * dx + dy * dy
    if (lenSq < 1e-6) return this.laneClearance(a, b, opps)
    let min = 1e9
    for (const o of opps) {
      const t = ((o.pos.x - a.x) * dx + (o.pos.y - a.y) * dy) / lenSq
      if (t > 0.26 && t < 0.74) continue
      const d = segDist(o.pos.x, o.pos.y, a.x, a.y, b.x, b.y)
      if (d < min) min = d
    }
    return min
  }

  /* ---- 执行动作 ---- */
  private execPass(p: PesPlayer, mate: PesPlayer, press: number, target?: Vec2, isThrowIn = false): void {
    delete p.boxCarryCount
    this.noteOpenKick(p)
    const K = this.spec.K
    const t = this.teams[p.ti]
    // 空当落点不参与越位判定：冻结出脚瞬间球和接球人的实际位置。
    const spaceOffside = target ? this.rules.offside && this.isOffside(t, mate) : false
    const d = dist(p.pos, target ?? mate.pos)
    this.metrics?.pass(this, p, mate.pos, dist(p.pos, mate.pos))
    const lead = clamp(d / 16, 0.15, 1.7)
    const errAng = (1 - p.ab.passing) * 0.075 * (d / 22) + press * 0.04
    let ang = (this.rng.float() - 0.5) * 2 * errAng

    let tx = target?.x ?? (mate.pos.x + mate.vel.x * lead * 0.9)
    let ty = target?.y ?? (mate.pos.y + mate.vel.y * lead * 0.9)
    // 接了结算模型：先判成败，再决定球往哪飞（出脚误差只剩演出）
    let verdict: PassVerdict | null = null
    let kind: PassKind = 'short'
    if (this.contact) {
      // 超过 26m 的长距离空当反击球采用越顶长传（'long'），避免被贴地直塞拦截模型在中场吃掉。
      kind = target ? (d > 26 * K ? 'long' : 'through') : this.passKind(p, mate)
      // Determine the height of the successful trajectory before rating a ground pass.
      // stagePassAim leaves successful kicks alone; the later rotation preserves distance.
      const dx = tx - p.pos.x,
        dy = ty - p.pos.y,
        span = Math.hypot(dx, dy),
        a = ang * 0.25
      const intended = { x: p.pos.x + dx * Math.cos(a) - dy * Math.sin(a), y: p.pos.y + dx * Math.sin(a) + dy * Math.cos(a) }
      const ground =
        (!!target && d <= 26 * K) ||
        (span <= 32 * K &&
          (span <= 17 * K || this.laneClearance(p.pos, mate.pos, this.other(t).players) >= 1.6) &&
          (!this.v2 || span <= 5.5 || this.laneClearance(p.pos, intended, this.other(t).players) >= 1.85))
      verdict = this.contact.pass(this, p, mate, { x: tx, y: ty }, kind, false,ground)
      ang *= 0.25
      const aim = this.stagePassAim(p, tx, ty, verdict)
      tx = aim.x
      ty = aim.y
    }
    if (target) this.metrics?.spacePass(p.ti, verdict?.result === 'ok')
    const dx = tx - p.pos.x
    const dy = ty - p.pos.y
    const ca = Math.cos(ang)
    const sa = Math.sin(ang)
    tx = p.pos.x + dx * ca - dy * sa
    ty = p.pos.y + dx * sa + dy * ca

    const dd = len(tx - p.pos.x, ty - p.pos.y)
    const passCrisp = this.rules.rebalanceV2 ? (1 + 0.08 * (p.ab.passing - 0.65)) : 1
    const speed = (this.v2 && verdict?.result === 'out'
      ? clamp(Math.max(12 + dd * 0.55, dd * 0.92), 14, 30)
      : clamp(8 + dd * 0.45, 9, 27)) * passCrisp
    const u = norm(tx - p.pos.x, ty - p.pos.y)
    let loft = target ? (dd > 26 * K && this.laneClearance(p.pos, { x: tx, y: ty }, this.other(t).players) < 1.8) : dd > 32 * K || (this.laneClearance(p.pos, mate.pos, this.other(t).players) < 1.6 && dd > 17 * K)
    if (this.v2) {
      p.facing = { x: u.x, y: u.y }
      if (isThrowIn) {
        loft = false
      } else if (verdict?.result === 'ok' && !loft && !target && dd > 5.5) {
        // 已判定成功的短中传球若直线被防守人挡住，改轻挑传越过防守人而不是贴地穿模
        if (this.laneClearance(p.pos, { x: tx, y: ty }, this.other(t).players) < 1.85) loft = true
      }
    }

    const b = this.ball
    const restartPass = b.restartStart || isThrowIn
    delete b.restartStart
    delete b.halfTurnReception
    b.owner = -1
    b.x = p.pos.x + u.x * 0.55
    b.y = p.pos.y + u.y * 0.55
    b.z = this.v2 && isThrowIn ? 1.5 : 0.05
    b.vx = u.x * speed
    b.vy = u.y * speed
    b.vz = this.v2 && isThrowIn
      ? clamp(2.0 + dd * 0.06, 2.0, 4.5)
      : (loft ? clamp(3.0 + dd * 0.10, 4.0, 9.0) : 0)
    b.spin = (this.rng.float() - 0.5) * 2.0
    if (verdict) {
      let offside = this.v2 && isThrowIn ? false : (target ? spaceOffside : this.rules.offside && this.isOffside(t, mate))
      if (offside && this.contact!.beatsOffside(this, mate)) offside = false
      b.meta = { type: 'pass', from: p.pid, intended: mate.pid, offside, result: verdict.result, loft,
        ...(restartPass && (this.contact?.tracksStyleImprintReceptions || t.positionComplex?.w) ? { setPiece: true } : {}),
        ...(!restartPass && verdict.delivery ? {delivery:verdict.delivery,runTrace:verdict.runTrace}:{}),
        ...(!restartPass && verdict.chaseKey ? {chaseKey:verdict.chaseKey}:{}),
        ...(!restartPass && loft && this.teams[1-p.ti].players.some(q => this.headerClearer(q, {x:tx,y:ty}))?{defensiveHigh:true}:{}),
        ...(!restartPass && loft && Math.abs(p.pos.y)>=this.spec.W/4 && Math.abs(ty)<Math.abs(p.pos.y) && this.diagonalKeeper(this.keeperOf(this.teams[1-p.ti])??undefined,{x:tx,y:ty})?{diagonal:true}:{}),
        ...(!restartPass && verdict.oneTouchLink ? { oneTouchLink: true } : {}),
        ...(target ? { plannedTarget: { ...target }, flightKind: 'space' as const } : {}) }
      if (verdict.interceptor >= 0) b.meta.icpt = verdict.interceptor
      this.event('pass', p.ti, [p.pid, mate.pid], undefined, {
        kind, result: verdict.result, p: Math.round(verdict.p * 1000) / 1000,
        ...(target ? { plannedX: target.x, plannedY: target.y } : {}),
        ...(verdict.interceptor >= 0 ? { icpt: verdict.interceptor } : {}),
      })
    } else b.meta = { type: 'pass', from: p.pid, intended: mate.pid,
      offside: this.v2 && isThrowIn ? false : (target ? spaceOffside : this.isOffside(t, mate)),
      ...(target ? { plannedTarget: { ...target }, flightKind: 'space' as const } : {}) }
    b.lastTouch = p.pid
    b.looseT = 0

    p.noClaim = 0.40
    p.touches++
    p.mode = 'idle'
    t.stats.passes++
  }

  /**
   * 接了结算模型的射门：成败（进球 / 被扑 / 封堵 / 偏出）由模型判定，然后让球按结果飞——
   * 进球飞向门将另一侧、被扑飞向门将、封堵在射手身边弹开、偏出飞向门外或门框上方。
   */
  private execShotSettled(p: PesPlayer, req: ShotRequest): void {
    const P = this.spec
    const K = P.K
    const t = this.teams[p.ti]
    const g = this.oppGoalOf(t)
    const gk = this.keeperOf(this.other(t))
    const v: ShotVerdict = this.contact!.shot(this, p, req)
    delete p.boxCarryCount
    const b = this.ball
    b.owner = -1
    b.spin = 0
    t.stats.shots++
    t.stats.xg += v.xg
    p.noClaim = 0.45
    p.shotCd = this.rules.boxFinishing ? 1.45 : (this.rules.rebalanceV2 ? 1.85 : 0.9)
    p.touches++
    this.event('shot', p.ti, [p.pid], v.xg, { ...v.meta, result: v.result, header: req.header, penalty: req.penalty, freeKick: req.freeKick, ...(v.blocker >= 0 ? { blocker: v.blocker } : {}) })
    if (v.result === 'block') {
      const blocker = v.blocker >= 0 ? this.players[v.blocker] : null
      if (this.v2 && blocker && dist(p.pos, blocker.pos) <= 10) {
        // 先朝真正封堵的后卫高速飞过去，撞到身体再反弹（不再隔空 5 米爆弹）
        const toBlk = norm(blocker.pos.x - p.pos.x, blocker.pos.y - p.pos.y)
        p.facing = { x: toBlk.x, y: toBlk.y }
        b.x = p.pos.x + toBlk.x * 0.55
        b.y = p.pos.y + toBlk.y * 0.55
        b.z = 0.35
        b.vx = toBlk.x * 22
        b.vy = toBlk.y * 22
        b.vz = 0.6
        b.meta = { type: 'blocked', from: p.pid, rebound: { shooter: p.pid, at: this.time * 900 / (2 * P.HALF) }, result: 'block', blocker: v.blocker, deflected: false,
          ...(this.rules.pauseSetPieceClock && (req.freeKick || req.penalty) ? { setPiece: true } : {}),
          ...(typeof v.meta.wallPid === 'number' ? { wallPid: v.meta.wallPid } : {}) }
        b.lastTouch = v.blocker
        b.looseT = 0
        p.noClaim = 0.5
        p.shotCd = this.rules.boxFinishing ? 0.65 : (this.rules.rebalanceV2 ? 1.15 : 0.6)
        return
      }
      const uu = this.v2
        ? norm(-t.dir * (0.4 + 0.6 * this.rng.float()), (this.rng.float() < 0.5 ? -1 : 1) * (0.5 + 0.6 * this.rng.float()))
        : norm((this.rng.float() - 0.5) * 2, (this.rng.float() - 0.5) * 2)
      if (this.v2) p.facing = norm(g.x - p.pos.x, g.y - p.pos.y)
      b.x = p.pos.x + uu.x * 0.6
      b.y = p.pos.y + uu.y * 0.6
      b.z = 0.3
      b.vx = uu.x * 14
      b.vy = uu.y * 14
      b.vz = 2.5
      b.meta = { type: 'blocked', from: p.pid, rebound: { shooter: p.pid, at: this.time * 900 / (2 * P.HALF) }, result: 'block' }
      if (typeof v.meta.wallPid === 'number') {
        const wall = this.contact?.gamePlayer?.(v.meta.wallPid)
        if (wall) imprint.count(wall, 'box-wall')
      }
      b.lastTouch = v.blocker >= 0 ? v.blocker : p.pid
      b.looseT = 0
      p.noClaim = 0.5
      p.shotCd = this.rules.boxFinishing ? 0.65 : (this.rules.rebalanceV2 ? 1.15 : 0.6)
      return
    }
    const gy = gk ? gk.pos.y : 0
    let aimY: number
    let tz: number
    if (v.result === 'goal') {
      // 打门将另一侧
      const side = Math.abs(gy) < 0.3 ? (this.rng.float() < 0.5 ? -1 : 1) : (gy > 0 ? -1 : 1)
      aimY = side * P.GOAL_HALF * (0.4 + 0.45 * this.rng.float())
      tz = 0.2 + 1.6 * this.rng.float()
    } else if (v.result === 'save') {
      aimY = clamp(gy + (this.rng.float() - 0.5) * 1.4, -P.GOAL_HALF + 0.3, P.GOAL_HALF - 0.3)
      tz = 0.4 + 1.0 * this.rng.float()
    } else if (this.rng.float() < 0.4) {
      // 打高
      aimY = (this.rng.float() - 0.5) * 2 * P.GOAL_HALF * 0.8
      tz = 2.8 + 1.4 * this.rng.float()
    } else {
      // 打偏
      aimY = (this.rng.float() < 0.5 ? -1 : 1) * (P.GOAL_HALF + 0.5 + 2.2 * this.rng.float())
      tz = 0.3 + 1.5 * this.rng.float()
    }
    const speed = req.header ? 15 + 4 * this.rng.float() : clamp(23 + p.ab.shooting * 8 - dist(p.pos, g) * 0.10, 17, 32)
    const z0 = req.header ? 1.8 : dist(p.pos, g) < 16 * K ? 0.05 : 0.35
    const plane = t.dir * (P.HL - 0.1)
    // Restored/custom placements may be on the goal plane: keep the launch finite and in front of it.
    const originX = Math.min(p.pos.x * t.dir, P.HL - 0.2) * t.dir
    const launch = () => {
      const u = norm(plane - originX, aimY - p.pos.y)
      // Do not spawn an extremely close shot beyond the goal plane.
      const offset = Math.min(0.55, Math.max(0, (plane - originX) / u.x) * 0.5)
      const x = originX + u.x * offset
      const y = p.pos.y + u.y * offset
      const drag = Math.exp(-0.05 * P.DT)
      const span = Math.abs(plane - x) * (1 - drag) / (Math.abs(u.x) * speed * P.DT * drag)
      const frames = Math.max(1, Math.ceil(Math.log(Math.max(1e-9, 1 - span)) / Math.log(drag)))
      const flight = frames * P.DT
      // Match updateBall's discrete drag/gravity, starting at the actual launch point.
      const vz = (tz - z0) / flight + 9.81 * (frames + 1) * P.DT / 2
      return { x, y, vx: u.x * speed, vy: u.y * speed, vz }
    }
    let flight = launch()
    if (v.result === 'miss' && tz > P.GOAL_H && flight.vz > 12) {
      // Too close to lift above the bar within the vertical-speed limit: stage a wide miss instead.
      aimY = (Math.sign(p.pos.y) || Math.sign(aimY) || 1) * (P.GOAL_HALF + 1.5)
      tz = 0.3
      flight = launch()
    }
    if (this.v2) p.facing = norm(flight.vx, flight.vy)
    b.x = flight.x
    b.y = flight.y
    b.z = z0
    b.vx = flight.vx
    b.vy = flight.vy
    b.vz = clamp(flight.vz, req.header ? -9 : 0, 12)
    b.meta = {
      type: 'shot',
      from: p.pid,
      xg: v.xg,
      result: v.result,
      hold: v.hold,
      header: req.header,
      ...(req.freeKick || req.penalty ? { setPiece: true } : {}),
      ...(typeof v.meta.sealAnglePid === 'number' ? { sealAnglePid: v.meta.sealAnglePid } : {}),
    }
    b.lastTouch = p.pid
    b.looseT = 0
  }

  private execShot(p: PesPlayer, press: number, req: ShotRequest = { header: false, penalty: false, freeKick: false }): void {
    this.noteOpenKick(p)
    if (this.contact) {
      this.execShotSettled(p, req)
      return
    }
    const P = this.spec
    const K = P.K
    const t = this.teams[p.ti]
    const g = this.oppGoalOf(t)
    const d = dist(p.pos, g)
    const spread = 1.1 + (1 - p.ab.shooting) * 4.2 + press * 1.6 + d * 0.09
    let aimY = (this.rng.float() - 0.5) * 2 * (P.GOAL_HALF + 0.9)
    aimY += (this.rng.float() - 0.5) * spread

    const u = norm(g.x - p.pos.x, aimY - p.pos.y)
    if (this.v2) p.facing = { x: u.x, y: u.y }
    // 封堵：射门线路上有防守球员
    const opps = this.other(t).players
    let blocked = false
    for (const o of opps) {
      if (o.role === 'GK' || (o.pos.x - p.pos.x) * t.dir <= 0.25 || dist(o.pos, p.pos) > 9) continue
      if (segDist(o.pos.x, o.pos.y, p.pos.x, p.pos.y, g.x, aimY) < 1.25) {
        blocked = true
        break
      }
    }
    const speed = clamp(23 + p.ab.shooting * 8 - d * 0.10, 17, 32)
    const b = this.ball
    b.owner = -1
    b.x = p.pos.x + u.x * 0.55
    b.y = p.pos.y + u.y * 0.55
    b.z = d < 16 * K ? 0.05 : 0.35
    b.vx = u.x * speed
    b.vy = u.y * speed
    b.vz = d > 20 * K ? 2.0 : 0.6
    b.spin = (this.rng.float() - 0.5) * 3.5
    // 期望进球：距离 + 射门角度
    const ang = 2 * Math.atan2(P.GOAL_HALF, d)
    const xg = clamp01(Math.exp(-d / (8.5 * K)) * (0.26 + ang * 0.85) * (0.7 + 0.6 * p.ab.shooting))
    b.meta = { type: 'shot', from: p.pid, xg }
    if (blocked && this.rng.float() < 0.55) {
      const uu = norm((this.rng.float() - 0.5) * 2, (this.rng.float() - 0.5) * 2)
      b.vx = uu.x * 14
      b.vy = uu.y * 14
      b.vz = 2.5
      b.meta = { type: 'blocked', from: p.pid }
      p.noClaim = 0.5
      p.shotCd = 0.6
      this.event('block', p.ti, [p.pid])
      return
    }
    b.lastTouch = p.pid
    b.looseT = 0

    p.noClaim = 0.45
    p.shotCd = 0.9
    p.touches++
    t.stats.shots++
    t.stats.xg += xg
    this.event('shot', p.ti, [p.pid], xg)
  }

  private execClear(p: PesPlayer): void {
    delete p.boxCarryCount
    this.noteOpenKick(p)
    const P = this.spec
    const K = P.K
    const t = this.teams[p.ti]
    const dir = t.dir
    const b = this.ball
    const ty = clamp(p.pos.y + (this.rng.float() - 0.5) * 28 * K, -P.HW + 5, P.HW - 5)
    const tx = p.pos.x + dir * K * (30 + this.rng.float() * 18)
    const u = norm(tx - p.pos.x, ty - p.pos.y)
    if (this.v2) p.facing = { x: u.x, y: u.y }
    b.owner = -1
    b.x = p.pos.x + u.x * 0.55
    b.y = p.pos.y + u.y * 0.55
    const keeperPunt = this.keeperDistribution && p.role === 'GK'
    b.z = keeperPunt ? 1.05 : 0.5
    b.vx = u.x * 21
    b.vy = u.y * 21
    b.vz = keeperPunt ? 9.8 : 9.0
    b.spin = 0
    const high = !b.restartStart && this.teams[1 - p.ti].players.some((q) => this.headerClearer(q, { x: tx, y: ty }))
    b.meta = { type: 'clear', from: p.pid, ...(high ? { defensiveHigh: true } : {}), ...(b.restartStart ? { setPiece: true } : {}) }
    delete b.restartStart
    b.lastTouch = p.pid
    b.looseT = 0
    p.noClaim = 0.45
    p.touches++
  }

  private execCarry(p: PesPlayer): void {
    if (this.ball.imprintWindow?.id === 'box-rebound' || this.ball.imprintWindow?.id === 'near-post-run')
      delete this.ball.imprintWindow
    delete this.ball.halfTurnReception
    delete this.ball.restartStart
    const P = this.spec
    const t = this.teams[p.ti]
    const g = this.oppGoalOf(t)
    const toGoal = norm(g.x - p.pos.x, g.y - p.pos.y)
    if (this.v2) {
      const K = P.K
      const opps = this.other(t).players
      const dGoal = dist(p.pos, g)
      if (this.rules.boxFinishing) {
        const trackBoxCarry = this.rules.boxFinishingV2 ? (this.inBoxOf(this.other(t), p.pos) && dGoal <= 16.5 * K) : dGoal <= 18.5 * K
        if (trackBoxCarry) p.boxCarryCount = (p.boxCarryCount ?? 0) + 1
        else delete p.boxCarryCount
      }
      const baseAng = Math.atan2(g.y - p.pos.y, g.x - p.pos.x)
      // 检查正前方 3.2m、±26° 扇区内是否有对手直接堵路：只有被正面挡住时才顺势小幅绕开，不做超人级全局蛇形过人
      let blockedAhead = false
      for (const o of opps) {
        const dx = o.pos.x - p.pos.x
        const dy = o.pos.y - p.pos.y
        const dd = len(dx, dy)
        if (dd < 3.2 && dd > 0.2 && (dx * toGoal.x + dy * toGoal.y) / dd > 0.89) {
          blockedAhead = true
          break
        }
      }
      const side = { x: -toGoal.y, y: toGoal.x }
      const wig = (this.rng.float() - 0.5) * 0.45
      const drib = p.ab.dribbling ?? p.ab.control
      const dribblePref = this.pref(p, 'dribble')
      const stepAng = clamp(0.18 + drib * 0.16 + Math.max(0, dribblePref) * 0.04, 0.20, 0.40)
      let dirVec = toGoal
      if (blockedAhead) {
        let bestScore = -1e9
        for (const off of [stepAng, -stepAng]) {
          const ang = baseAng + off
          const ux = Math.cos(ang)
          const uy = Math.sin(ang)
          const probe = {
            x: clamp(p.pos.x + ux * 4.0, -P.HL + 1.5, P.HL - 1.5),
            y: clamp(p.pos.y + uy * 4.0, -P.HW + 1.5, P.HW - 1.5),
          }
          const open = Math.min(this.laneClearance(p.pos, probe, opps), this.nearestOpp(probe, opps))
          const edgeMargin = Math.min(P.HW - Math.abs(probe.y), P.HL - Math.abs(probe.x))
          const score = open - (edgeMargin < 2.2 ? (2.2 - edgeMargin) * 1.2 : 0)
          if (score > bestScore) {
            bestScore = score
            dirVec = { x: ux, y: uy }
          }
        }
      } else {
        dirVec = norm(toGoal.x + side.x * wig * 0.5, toGoal.y + side.y * wig * 0.5)
      }
      // 内切：边路持球向禁区肋部切；下底：沿边线直插底线。
      if (Math.abs(p.pos.y) > P.PEN_W / 2 - 3) {
        const cutIn = this.pref(p, 'cutInside')
        if (cutIn !== 0) dirVec = norm(dirVec.x, dirVec.y - Math.sign(p.pos.y) * 0.45 * cutIn)
        const byline = this.pref(p, 'byline')
        if (byline > 0 && P.HL - p.pos.x * t.dir > 0.08 * P.L) {
          dirVec = norm(lerp(dirVec.x, t.dir, 0.6 * byline), lerp(dirVec.y, 0, 0.6 * byline))
        }
      }
      // 真正单刀/反击甩开防线：身前与齐平位均无外场后卫、已面向球门方向、前方 5m 空旷、且与最近后卫已有 >1.5m 身位优势
      const defenderAheadOrLevel = opps.some((o) => o.role !== 'GK'
        && (o.pos.x - p.pos.x) * t.dir > -0.5
        && (g.x - o.pos.x) * t.dir >= -1
        && Math.abs(o.pos.y - p.pos.y) < 22)
      const nearestFieldDef = this.nearestOpp(p.pos, opps.filter((o) => o.role !== 'GK'))
      const facingGoal = p.facing.x * t.dir > 0.35
      const inAttackHalf = p.pos.x * t.dir > -10 * K
      const probeAhead = {
        x: clamp(p.pos.x + dirVec.x * 5.0, -P.HL + 1.5, P.HL - 1.5),
        y: clamp(p.pos.y + dirVec.y * 5.0, -P.HW + 1.5, P.HW - 1.5),
      }
      const endOpen = this.nearestOpp(probeAhead, opps)
      const breakaway = inAttackHalf && !defenderAheadOrLevel && facingGoal && endOpen > 4.0 && nearestFieldDef >= 1.5 && dGoal > 14 * K
      const look = breakaway ? 8.0 : 6.0
      p.target = {
        x: clamp(p.pos.x + dirVec.x * look, -P.HL + 1.5, P.HL - 1.5),
        y: clamp(p.pos.y + dirVec.y * look, -P.HW + 1.5, P.HW - 1.5),
      }
      const baseCarryUrgency = breakaway ? (0.90 + 0.05 * clamp01((p.ab.pace + p.ab.accel) / 2)) : 0.80
      p.urgency = dribblePref === 0 ? baseCarryUrgency : clamp(baseCarryUrgency + dribblePref * 0.05, 0.65, 1.0)
      p.mode = 'carry'
      return
    }
    const side = { x: -toGoal.y, y: toGoal.x }
    const wig = (this.rng.float() - 0.5) * 0.6
    p.target = {
      x: clamp(p.pos.x + toGoal.x * 6 + side.x * wig * 3, -P.HL + 2, P.HL - 2),
      y: clamp(p.pos.y + toGoal.y * 6 + side.y * wig * 3, -P.HW + 2, P.HW - 2),
    }
    p.urgency = 0.80
    p.mode = 'carry'
  }

  /* ---------- 球 ---------- */
  private interceptPoint(p: PesPlayer, maxT: number): Vec2 {
    maxT = maxT || 1.6
    const sp = Math.max(2.5, this.maxSpeed(p) * 0.95)
    let best = this.predictBall(0.15)
    let bestD = 1e9
    for (let t = 0.1; t <= maxT + 1e-6; t += 0.1) {
      const q = this.predictBall(t)
      const need = dist(p.pos, q)
      if (need <= sp * t + 1.0) return q
      if (need - sp * t < bestD) {
        bestD = need - sp * t
        best = q
      }
    }
    return best
  }

  private predictBall(t: number): Vec2 {
    const b = this.ball
    const k = b.z > 0.05 ? 0.05 : 0.42
    const f = (1 - Math.exp(-k * t)) / k
    // 空中球要算上风的位移，和 updateBall 用同一套推进规则（射门同样排除在外）。
    const wind = b.z > 0.05 && b.meta?.type !== 'shot' ? this.envPhysics : null
    const windScale = wind && wind.windAccel > 0 ? this.windScaleForBall(b.meta?.from) : 1
    const drift = wind && wind.windAccel > 0 ? 0.5 * wind.windAccel * windScale * t * t : 0
    return {
      x: b.x + b.vx * f + (wind ? wind.windX * drift : 0),
      y: b.y + b.vy * f + (wind ? wind.windY * drift : 0),
    }
  }

  private updateBall(dt: number): void {
    const b = this.ball
    if (b.owner >= 0) {
      const p = this.players[b.owner]
      const f = p.facing
      b.x = p.pos.x + f.x * 0.5
      b.y = p.pos.y + f.y * 0.5
      b.z = 0
      b.vz = 0
      b.vx = p.vel.x
      b.vy = p.vel.y
      b.spin *= 0.9
      b.looseT = 0
      return
    }
    if (b.frozen) return

    b.looseT += dt

    if (b.z > 0.01 || b.vz > 0.01) {
      // 判定结果已确定的射门沿用原轨迹。
      const wind = b.meta?.type === 'shot' ? null : this.envPhysics
      const windScale = wind && wind.windAccel > 0 ? this.windScaleForBall(b.meta?.from) : 1
      advanceAirVelocity(b, dt, wind ? wind.windX * wind.windAccel * windScale : 0, wind ? wind.windY * wind.windAccel * windScale : 0)
    } else {
      const sp = len(b.vx, b.vy)
      if (sp > 0.02) {
        // 场地（泥/沙/雪）改变地滚球减速：泥沙更快停下，雪地更滑。
        const dec = (0.55 + 0.012 * sp * sp) * this.envPhysics.groundDecelScale * dt
        const ns = Math.max(0, sp - dec)
        b.vx *= ns / sp
        b.vy *= ns / sp
      } else {
        b.vx = 0
        b.vy = 0
      }
    }
    b.x += b.vx * dt
    b.y += b.vy * dt

    if (b.meta?.clearHeader !== undefined) {
      const q = this.players[b.meta.clearHeader],
        mp = this.contact?.gamePlayer?.(q.pid)
      if (!this.inImprintBox(q, b)) {
        if (mp && Math.abs(b.x) <= this.spec.HL && Math.abs(b.y) <= this.spec.HW) imprint.count(mp, 'clear-the-air')
        delete b.meta.clearHeader
      }
    }
    // simV2：射门封堵飞到后卫身体附近再反弹，形成真实撞身折射
    if (this.v2 && b.meta?.type === 'blocked' && !b.meta.deflected && b.meta.blocker !== undefined && b.meta.blocker >= 0) {
      const blocker = this.players[b.meta.blocker]
      if (!blocker || dist(b, blocker.pos) <= 1.05 || b.looseT >= 0.35) {
        b.meta.deflected = true
        if (b.meta.wallPid !== undefined) {
          const wall = this.contact?.gamePlayer?.(b.meta.wallPid)
          if (wall) imprint.count(wall, 'box-wall')
          delete b.meta.wallPid
        }
        const defDir = blocker ? this.teams[blocker.ti].dir : -Math.sign(b.vx || 1)
        const side = this.rng.float() < 0.5 ? -1 : 1
        const reb = norm(defDir * (0.45 + 0.55 * this.rng.float()), side * (0.55 + 0.65 * this.rng.float()))
        const spd = 9 + this.rng.float() * 4
        b.vx = reb.x * spd
        b.vy = reb.y * spd
        b.vz = 2.0
      }
    }
  }

  private resolvePossession(): void {
    const b = this.ball
    // 传中 / 角球 / 任意球传中的高球落下来：先争顶
    if (
      this.contact &&
      b.owner < 0 &&
      !b.frozen &&
      b.meta &&
      (b.meta.cross || b.meta.diagonal || b.meta.defensiveHigh) &&
      !b.meta.aerialDone &&
      b.vz < 0 &&
      b.z < 2.3 &&
      this.aerialDuel()
    )
      return
    if (b.owner >= 0 || b.frozen || b.z > 1.9) return

    // A keeper's punt passes through trapping height on its way up. Only protect
    // the launch, not the descent or a later bounce after the kicker's recovery.
    if (this.rules.keeperPuntProtection && b.meta?.type === 'clear' && b.vz > 0) {
      const kicker = this.players[b.meta.from]
      if (kicker?.role === 'GK' && kicker.noClaim > 0) return
    }

    const sp = len(b.vx, b.vy)
    // 结算已经判了结果的球：该拿球的人拿得到，别人在这段时间里拿不到
    const mt = this.contact ? b.meta : null
    const decided = !!mt && mt.type === 'pass' && !mt.cross // 传中的球不预先指定谁拿：落点争顶 / 谁先到谁拿
    const forced = (q: PesPlayer): boolean => decided && ((mt!.result === 'ok' && q.pid === mt!.intended) || (mt!.result === 'icpt' && q.pid === mt!.icpt))
    // All claiming paths, including the anti-stall fallback, share the same protection.
    const eligible = (p: PesPlayer): boolean => {
      if (p.noClaim > 0) return false
      if (!mt?.result) return true
      if (mt.type === 'shot' && b.looseT < 2.5) return false
      if (decided && b.looseT < 3.0) {
        if (mt.result === 'ok') return p.pid === mt.intended
        if (mt.result === 'icpt') return p.pid === mt.icpt
        if (mt.result === 'miss') return p.pid !== mt.intended
        if (mt.result === 'out') return false
      }
      return true
    }
    const claimants: PesPlayer[] = []
    // 并列最近：旧规则按球队遍历顺序（主队优先）固定取第一个，这里只在开关打开时收集并列者。
    const symmetric = this.rules.symmetricKickoffTieBreak === true
    const tiedBest: PesPlayer[] = []
    let best: PesPlayer | null = null
    let bd = 1e9
    // 雨天湿球 / 雪天打滑：可控距离与「接快球」的成功率一起收缩（标准晴天为 1），经各队全天候基地与主场适应减免。
    const baseReceptionScale = this.envPhysics.receptionScale
    for (const t of this.teams) {
      const receptionScale = effectiveWeatherReceptionScale(baseReceptionScale, t.weatherStage, !!t.weatherHomeAdvantage)
      for (const p of t.players) {
        if (!eligible(p)) continue
        const d = dist(p.pos, b)
        let reach = (0.78 + p.ab.control * 0.45 + (sp < 6 ? 0.35 : 0)) * receptionScale
        if (b.meta && b.meta.intended === p.pid) reach += 0.35 // 接球人更容易拿到
        if (forced(p)) reach += 0.5
        // 单次接球加成最多只增加几厘米；离落点较远时不计算压力。
        if (mt?.type === 'pass' && this.contact?.tracksStyleImprintReceptions && d > reach && d <= reach + 0.03) {
          reach += this.contact.styleImprintReceiveReach?.(this, p, mt) ?? 0
        }
        if (d > reach) continue
        if (sp > 6 && !forced(p)) {
          let ok = (p.ab.control * 0.55 + 0.45 - sp / 55) * receptionScale
          if (b.meta && b.meta.intended === p.pid) ok += 0.25
          if (this.rng.float() > ok) continue
        }
        if (mt) claimants.push(p)
        if (symmetric) {
          if (d < bd - 1e-6) {
            bd = d
            best = p
            tiedBest.length = 0
            tiedBest.push(p)
          } else if (Math.abs(d - bd) <= 1e-6) {
            if (d < bd) bd = d
            tiedBest.push(p)
          }
        } else if (d < bd) {
          bd = d
          best = p
        }
      }
    }
    // 几个人同时够得着：该拿球的人优先，其余按二点球争夺的权重（属性）抽签
    if (mt && claimants.length > 1) best = claimants.find(forced) ?? this.players[this.contact!.loose(this, claimants)]
    else if (symmetric && tiedBest.length > 1) {
      // 并列最近：先看结算指定的接球人，否则按二点球竞争抽签（无 contact 时用比赛随机数）。
      best = tiedBest.find(forced)
        ?? (this.contact ? this.players[this.contact.loose(this, tiedBest)] : tiedBest[Math.floor(this.rng.float() * tiedBest.length)])
    }
    if (!best) {
      if (b.looseT > 2.0) {
        // 长时间无人控制：最近球员强制得到
        let near: PesPlayer | null = null
        let nd = 1e9
        const tiedNear: PesPlayer[] = []
        for (const t of this.teams) {
          for (const p of t.players) {
            if (!eligible(p)) continue
            const d = dist(p.pos, b)
            if (symmetric) {
              if (d < nd - 1e-6) {
                nd = d
                near = p
                tiedNear.length = 0
                tiedNear.push(p)
              } else if (Math.abs(d - nd) <= 1e-6) {
                if (d < nd) nd = d
                tiedNear.push(p)
              }
            } else if (d < nd) {
              nd = d
              near = p
            }
          }
        }
        if (symmetric && tiedNear.length > 1 && nd < 3.2) {
          near = this.contact
            ? this.players[this.contact.loose(this, tiedNear)]
            : tiedNear[Math.floor(this.rng.float() * tiedNear.length)]
        }
        if (near && nd < 3.2) best = near
      } else return
      if (!best) return
    }

    // 越位
    if (b.meta && b.meta.type === 'pass' && b.meta.intended === best.pid && b.meta.offside) {
      const bestTeam = this.teams[best.ti]
      const off = this.other(bestTeam)
      bestTeam.stats.offsides++
      this.event('offside', best.ti, [best.pid])
      this.setRestart('fk', { x: best.pos.x, y: best.pos.y }, off)
      return
    }

    if (mt && Math.abs(b.x) < this.spec.HL && Math.abs(b.y) < this.spec.HW) {
      if (mt.clearHeader !== undefined && best.pid !== mt.clearHeader && best.ti === this.players[mt.clearHeader].ti) {
        const q = this.contact?.gamePlayer?.(mt.clearHeader)
        if (q) imprint.count(q, 'clear-the-air')
      }
      this.contact?.imprintClaim?.(
        this,
        best,
        mt,
        claimants.some((q) => q.ti !== best!.ti),
      )
    }
    let receivedTeammatePassFrom = -1
    if (b.meta && b.meta.type === 'pass' && b.meta.from >= 0 && this.players[b.meta.from].ti === best.ti && b.meta.from !== best.pid) {
      this.teams[best.ti].stats.passesOk++
      receivedTeammatePassFrom = b.meta.from
      if (this.tacticalMechanics && this.openPlay.phase === 'open' && this.metrics && !this.metrics.isCross(b.meta)) this.metrics.receive(this, best)
      if (b.meta.flightKind === 'space' && b.meta.intended === best.pid) this.metrics?.spaceReceive(best.ti, b.meta.result === 'ok')
    }
    if (this.v2) {
      delete best.boxCarryCount
      if (receivedTeammatePassFrom >= 0) {
        best.lastPasser = receivedTeammatePassFrom
        best.lastPassAt = this.time
      } else {
        delete best.lastPasser
        delete best.lastPassAt
      }
      // 球权落到新球员时，防守方立即重新评估盯人配对
      delete this.other(this.teams[best.ti]).markEvalAt
    }
    delete b.halfTurnReception
    delete b.restartStart
    if (mt && Math.abs(b.x) <= this.spec.HL - 0.05 && Math.abs(b.y) <= this.spec.HW - 0.05
      && this.contact?.onStyleImprintBallClaim?.(this, best, mt)) {
      b.halfTurnReception = { pid: best.pid, receivedAt: this.time }
    }
    b.owner = best.pid
    const bestTeam = this.teams[best.ti]
    const rawHoldBase = 0.55 + this.rng.float() * 0.55
    const shortQuick = this.rules.rebalanceV2 && (bestTeam.tactics.instructions ? bestTeam.tactics.instructions.possession.passing === 'short' : bestTeam.tactics.direct < 0.3)
    const techRelease = this.rules.rebalanceV2
      ? clamp(1 - 0.42 * (((best.ab.control ?? 0.65) + (best.ab.composure ?? 0.65)) * 0.5 - 0.65), 0.78, 1.24)
      : 1
    const holdBase = (shortQuick ? Math.max(0.28, rawHoldBase - 0.14) : rawHoldBase) * techRelease
    if (bestTeam.tactics.instructions) {
      const rawTempo = this.tacticsParams.tempoValue[bestTeam.tactics.instructions.possession.tempo]
      const effTempo = 0.5 + (rawTempo - 0.5) * execution(best.familiarity ?? 1, this.tacticsParams, INSTRUCTION_DIFFICULTY.tempo)
      best.holdUntil = this.time + holdBase * clamp(1.18 - 0.36 * effTempo, 0.72, 1.12)
    } else {
      best.holdUntil = this.time + holdBase
    }
    b.meta = null
    b.z = 0
    b.vx = b.vy = b.vz = 0
    b.lastTouch = best.pid
    b.looseT = 0
    best.touches++
    best.noClaim = 0
  }

  /* ---------- 移动 ---------- */
  private move(p: PesPlayer, dt: number): void {
    const t = this.teams[p.ti]
    const P = this.spec

    const dx = p.target.x - p.pos.x
    const dy = p.target.y - p.pos.y
    const d = Math.sqrt(dx * dx + dy * dy)

    const maxSp = this.maxSpeed(p)
    let want = maxSp * clamp(p.urgency, 0.1, 1) * 0.88
    const hasBall = this.ball.owner === p.pid
    const gkDiving = this.v2 && p.role === 'GK' && this.ball.meta?.type === 'shot' && !this.ball.frozen && this.ball.owner < 0
    const isBreakaway = this.v2 && hasBall && p.mode === 'carry' && p.urgency >= 0.895
    const burstActive = this.v2 && p.burstUntil !== undefined && this.time < p.burstUntil
    const slowActive = this.v2 && p.slowUntil !== undefined && this.time < p.slowUntil
    const pDrib = p.ab.dribbling ?? p.ab.control
    const pStr = p.ab.strength ?? 0.65
    const bonus = this.contact?.tracksStyleImprintReceptions ? (this.contact.imprintMove?.(this, p) ?? 0) : 0,
      id = bonus ? this.contact?.gamePlayer?.(p.pid)?.styleImprint?.id : undefined
    const unladen = want
    if (hasBall) {
      if (this.v2) {
        // simV2：盘带直接提升带球速度与灵活度，力量决定贴身对抗下的抗减速护球能力；
        // 真单刀时由速度+爆发+盘带+控球共同决定高速推球，且不受身后追兵减速
        want *= isBreakaway
          ? (0.78 + 0.04 * p.ab.control + 0.04 * pDrib + 0.07 * p.ab.pace + 0.05 * p.ab.accel)
          : (0.72 + 0.06 * p.ab.control + 0.14 * pDrib)
        if (id === 'touchline-carry' && unladen > 0) want += unladen * imprint.carryRecovery(1 - want / unladen, bonus)
        let close = 0
        const oppPlayers = this.teams[1 - p.ti].players
        for (let i = 0; i < oppPlayers.length; i++) {
          const o = oppPlayers[i]
          const rx = o.pos.x - p.pos.x
          const ry = o.pos.y - p.pos.y
          const d2 = rx * rx + ry * ry
          if (d2 < 5.76 && d2 > 1e-8) {
            const dd = Math.sqrt(d2)
            const front = (rx * p.facing.x + ry * p.facing.y) / dd
            const w = isBreakaway && front <= -0.25 ? 0 : 1.0
            const oStr = o.ab.strength ?? 0.65
            const strFactor = clamp(1 + (oStr - pStr) * 0.75, 0.55, 1.45)
            close += w * strFactor * (2.4 - dd) / 2.4
          }
        }
        want *= clamp(1 - 0.20 * close, 0.5, 1)
      } else {
        // 带球本身就慢，且被贴身时更慢
        const factor = 0.78 + 0.14 * p.ab.control
        want *= factor + (id==='touchline-carry'?imprint.carryRecovery(1-factor,bonus):0)
        let close = 0
        const oppPlayers = this.teams[1 - p.ti].players
        for (let i = 0; i < oppPlayers.length; i++) {
          const o = oppPlayers[i]
          const rx = o.pos.x - p.pos.x
          const ry = o.pos.y - p.pos.y
          const d2 = rx * rx + ry * ry
          if (d2 < 5.76) close += (2.4 - Math.sqrt(d2)) / 2.4
        }
        want *= clamp(1 - 0.20 * close, 0.5, 1)
      }
    }
    if (this.v2) {
      if (burstActive) want *= 1 + 0.055 * Math.max(p.ab.accel, pDrib)
      if (slowActive) want *= 0.92 - 0.14 * (1 - p.ab.accel)
      if (gkDiving) want *= 1.35
    }
    const arrive = (p.mode === 'press' || p.mode === 'mark' || p.mode === 'cover')
      ? 0.7
      : (isBreakaway ? 1.0 : 2.6)
    if (d < arrive) want *= d / arrive
    if (d < 0.12) want = 0

    let dvx = d > 1e-6 ? dx / d * want : 0
    let dvy = d > 1e-6 ? dy / d * want : 0

    // 队友分离力（防扎堆）
    const mates = t.players
    const px = p.pos.x
    const py = p.pos.y
    for (let i = 0; i < mates.length; i++) {
      const q = mates[i]
      if (q === p) continue
      const ex = px - q.pos.x
      const ey = py - q.pos.y
      const e2 = ex * ex + ey * ey
      if (e2 < 7.3 && e2 > 1e-4) {
        const e = Math.sqrt(e2)
        const f = (2.7 - e) * 0.32
        dvx += ex / e * f
        dvy += ey / e * f
      }
    }

    const carryTurnMul = this.v2 && hasBall && !isBreakaway ? (0.76 + 0.24 * pDrib) : 1
    const accMul = gkDiving
      ? 2.2
      : (this.v2 && (isBreakaway || burstActive) ? (1 + 0.35 * p.ab.accel) * carryTurnMul : carryTurnMul)
    const acc = (this.maxAccel(p) + ((id==='overlap-outside' || id==='chase-behind')?bonus*(this.v2?0.056:0.045):0)) * accMul * dt
    if (id === 'blindside-arrival') {
      // Read the run bonus as more precise steering toward the chosen lane, not extra speed.
      const damping = Math.min(1, dt * (p.ab.positioning + bonus / 100))
      dvx += (dvx - p.vel.x) * damping
      dvy += (dvy - p.vel.y) * damping
      const desired = Math.hypot(dvx, dvy)
      if (desired > want && desired > 0) {
        dvx *= want / desired
        dvy *= want / desired
      }
    }
    p.vel.x += clamp(dvx - p.vel.x, -acc, acc)
    p.vel.y += clamp(dvy - p.vel.y, -acc, acc)

    const sp = Math.sqrt(p.vel.x * p.vel.x + p.vel.y * p.vel.y)
    const capMul = gkDiving ? 1.35 : (burstActive ? 1.05 + 0.05 * p.ab.accel : 1.05)
    const cap = maxSp * capMul
    let spd = sp
    if (sp > cap) {
      const s = cap / sp
      p.vel.x *= s
      p.vel.y *= s
      spd = cap
    }

    const ox = px
    const oy = py
    p.pos.x = clamp(px + p.vel.x * dt, -P.HL + 0.6, P.HL - 0.6)
    p.pos.y = clamp(py + p.vel.y * dt, -P.HW + 0.6, P.HW - 0.6)

    const mdx = p.pos.x - ox
    const mdy = p.pos.y - oy
    const moved = Math.sqrt(mdx * mdx + mdy * mdy)
    p.distance += moved
    t.stats.distance += moved

    // 朝向
    let fx: number
    let fy: number
    if (spd > 0.6) {
      fx = p.vel.x / spd
      fy = p.vel.y / spd
    } else {
      const tx = hasBall ? t.dir * P.HL : this.ball.x
      const ty = hasBall ? 0 : this.ball.y
      const ux = tx - p.pos.x
      const uy = ty - p.pos.y
      const ul = Math.sqrt(ux * ux + uy * uy) || 1
      fx = ux / ul
      fy = uy / ul
    }
    const k = dt === P.DT ? this.facingK : 1 - Math.exp(-10 * dt)
    p.facing.x = lerp(p.facing.x, fx, k)
    p.facing.y = lerp(p.facing.y, fy, k)
    const fl = Math.sqrt(p.facing.x * p.facing.x + p.facing.y * p.facing.y) || 1
    p.facing.x /= fl
    p.facing.y /= fl

    // 体能（高温额外增耗，受俱乐部全天候基地与主场适应减免；高压/快节奏增加消耗，低位/慢节奏节能）
    const tempStam = effectiveTemperatureStaminaScale(this.envPhysics.staminaDrainScale, t.weatherStage, !!t.weatherHomeAdvantage)
    let tacticalStamMul = 1
    const v2Stam = this.tacticalMechanics ? t.tactics.instructions : undefined
    if (v2Stam) {
      if (v2Stam.defense.intensity === 'high') tacticalStamMul += 0.03
      else if (v2Stam.defense.intensity === 'low') tacticalStamMul -= 0.02
      if (v2Stam.transition.onLoss === 'counterpress') tacticalStamMul += 0.05
      else if (v2Stam.transition.onLoss === 'regroup') tacticalStamMul -= 0.02
      if (v2Stam.defense.line === 'high') tacticalStamMul += 0.04
      else if (v2Stam.defense.line === 'low') tacticalStamMul -= 0.02
      if (v2Stam.possession.tempo === 'fast') tacticalStamMul += 0.03
      else if (v2Stam.possession.tempo === 'slow') tacticalStamMul -= 0.01
    }
    const condLv = t.positionComplex?.conditioning ?? 0
    const condPressRelief = conditioningHighPressRelief(condLv)
    if (condPressRelief > 0 && tacticalStamMul > 1) {
      tacticalStamMul = 1 + (tacticalStamMul - 1) * (1 - condPressRelief)
    }
    const baseTactStam = t.tactics.staminaMul ?? 1
    const effBaseTactStam = condPressRelief > 0 && baseTactStam > 1
      ? 1 + (baseTactStam - 1) * (1 - condPressRelief)
      : baseTactStam
    const stamMul = effBaseTactStam * tempStam * tacticalStamMul
    if (this.rules.fatigue === 'distance') {
      // 按跑动距离消耗、耐力越高越慢（对齐现有引擎，计划 3.3 / 4.7）。
      // 以 D = 900 为基准，D 不同时按 900 / D 缩放：跑完整场的体力曲线与 D 无关。
      // 耐力因子 0.509 + 0.617 × 能力，等价于现有引擎的 0.7 + 耐力评分 / 180。
      // simV2 提高了无球积极性与带球速度，按跑动强度校准系数，保持 90 分钟约消耗 70% 体力曲线不变。
      const ef = 0.509 + 0.617 * p.ab.stamina
      const v2Scale = this.v2 ? 0.84 : 1
      const skillDrain = this.v2 ? (this.contact?.staminaDrainScale?.(this, p) ?? 1) : 1
      // 前场无球往返耗体校准：保留高速冲刺消耗，避免锋线/前腰 70 分钟即集体力竭；高无球跑位减少无效折返耗体
      const offBallEcon = this.rules.rebalanceV2 && this.ball.owner !== p.pid
        ? clamp(1.0 - 0.14 * ((p.ab.offBall ?? 0.65) - 0.65), 0.92, 1.06)
        : 1
      const isWideAttMid = (p.role === 'LW' || p.role === 'RW') && p.line >= 0.52
      const roleDrain = this.rules.rebalanceV2 && this.ball.owner !== p.pid
        ? (isWideAttMid
          ? (spd < 6.0 ? 0.86 : 0.92)
          : p.line >= 0.65
            ? (spd < 6.0 ? 0.76 : 0.86)
            : 1)
        : 1
      const wide = p.role === 'LB' || p.role === 'RB' || p.role === 'LW' || p.role === 'RW' || p.role === 'W'
      const complexStam = (wide ? wingStaminaScale(t.positionComplex?.w ?? 0) : 1) * conditioningStaminaDrainScale(condLv)
      const condFadeRelief = conditioningLateFadeRelief(condLv)
      let effSpd = spd
      let effMoved = moved
      if (condFadeRelief > 0) {
        const rawStamSpd = 0.78 + 0.22 * p.stamina
        const boostedStamSpd = 1 - 0.22 * (1 - condFadeRelief) * (1 - p.stamina)
        const invBoost = rawStamSpd / Math.max(0.01, boostedStamSpd)
        effSpd = spd * invBoost
        effMoved = moved * invBoost
      }
      if (spd < 0.8) p.stamina = clamp01(p.stamina + 2e-4 * dt)
      else p.stamina = clamp01(p.stamina - effMoved * this.rules.fatiguePerMeter * v2Scale * roleDrain * complexStam * offBallEcon * skillDrain * stamMul * (900 / (P.HALF * 2)) * (0.6 + 0.4 * (effSpd / 5) ** 2) / ef)
    } else {
      const drain = 1.05e-4 * stamMul * (0.35 + (spd / 7.2) ** 3 * 1.5) * (1.35 - 0.5 * p.ab.stamina)
      p.stamina = clamp01(p.stamina + (spd > 3.0 ? -drain : 4.5e-5) * dt)
    }
  }

  private tryTackles(): void {
    const P = this.spec
    const att = this.ball.owner >= 0 ? this.players[this.ball.owner] : null
    if (!att || att.stun > 0 || this.ball.frozen) return
    for (const t of this.teams) {
      if (t === this.teams[att.ti]) continue
      for (const d of t.players) {
        // A foul/restart, keeper claim or successful tackle ends this contest immediately.
        if (this.ball.frozen || this.ball.owner !== att.pid || att.stun > 0) return
        if (d.stun > 0 || d.tackleCd > 0) continue
        if (d.role === 'GK') {
          // 门将出击：禁区内近身直接没收
          const inBox = Math.abs(att.pos.x) > P.HL - P.PEN_D && Math.abs(att.pos.y) < P.PEN_W / 2
            && (att.pos.x > 0) === (t.dir < 0)
          if (inBox && dist(d.pos, att.pos) < (this.v2 ? 1.85 : 2.1)) {
            d.tackleCd = 0.8
            if (this.rng.float() < 0.6) {
              const b = this.ball
              b.owner = d.pid
              b.vx = b.vy = b.vz = 0
              b.z = 0
              b.meta = null
              b.lastTouch = d.pid
              d.holdUntil = this.time + 0.9 + this.rng.float() * 0.8
              att.stun = 0.4
              att.noClaim = 0.4
              t.stats.saves++
              this.event('save', d.ti, [d.pid], undefined, { claim: true })
            }
          }
          continue
        }
        const dx = d.pos.x - att.pos.x
        const dy = d.pos.y - att.pos.y
        const d2 = dx * dx + dy * dy
        // 最大可触发抢断半径 <= 1.70 + 0.18 + 0.14 = 2.02m，先用距离平方快速剪枝跳过 98% 远距防守人
        if (d2 >= 4.84) continue
        const td = Math.sqrt(d2)
        if (this.v2) {
          const behind = td > 1e-4 ? (dx * att.facing.x + dy * att.facing.y) / td < -0.70 : false
          // 力量对抗身位：更强壮的防守人更容易挤入对抗圈，更强壮的持球人则能多顶开一步护球空间
          const strShift = clamp(((d.ab.strength ?? 0.65) - (att.ab.strength ?? 0.65)) * 0.22, -0.18, 0.18)
            + 0.14 * this.pref(d, 'tackleHard') - 0.08 * Math.max(0, this.pref(att, 'holdUp'))
          if (td < (behind ? 1.56 : 1.70) + strShift) this.tryTackle(d, att)
        } else if (td < 1.7 + 0.14 * this.pref(d, 'tackleHard')) {
          this.tryTackle(d, att)
        }
      }
    }
  }

  /** 近身对抗交给结算模型：持球人摆脱 / 被干净断球 / 犯规（可能出牌、点球）/ 球滚向一旁。 */
  private tackleSettled(def: PesPlayer, att: PesPlayer): void {
    const v = this.contact!.duel(this, def, att)
    const b = this.ball
    const meta = { outcome: v.outcome, p: Math.round(v.p * 1000) / 1000 }
    if (v.outcome === 'foul') {
      this.awardFoul(def, att, v, true)
      return
    }
    if (v.outcome === 'tackle') {
      delete att.boxCarryCount
      this.teams[def.ti].stats.tackles++
      const u = norm(att.pos.x - def.pos.x + (this.rng.float() - 0.5), att.pos.y - def.pos.y + (this.rng.float() - 0.5))
      b.owner = -1
      b.x = att.pos.x
      b.y = att.pos.y
      b.z = 0.08
      b.vx = u.x * (3.5 + this.rng.float() * 4.5)
      b.vy = u.y * (3.5 + this.rng.float() * 4.5)
      b.vz = 0
      b.meta = { type: 'loose', from: def.pid, ...(v.touchlineLock ? { touchlineLock: true } : {}) }
      b.lastTouch = def.pid
      b.looseT = 0
      att.stun = 0.30
      att.noClaim = 0.30
      def.noClaim = 0.10
      this.event('tackle', def.ti, [def.pid, att.pid], undefined, meta)
    } else if (v.outcome === 'loose') {
      delete att.boxCarryCount
      const u = norm(def.pos.x - att.pos.x + (this.rng.float() - 0.5), def.pos.y - att.pos.y + (this.rng.float() - 0.5))
      b.owner = -1
      b.x = (att.pos.x + def.pos.x) / 2
      b.y = (att.pos.y + def.pos.y) / 2
      b.z = 0.08
      b.vx = u.x * (1.5 + this.rng.float() * 2.5)
      b.vy = u.y * (1.5 + this.rng.float() * 2.5)
      b.vz = 0
      b.meta = { type: 'loose', from: def.pid }
      b.lastTouch = att.pid
      b.looseT = 0
      att.noClaim = 0.15
      def.noClaim = 0.15
      this.event('duel', def.ti, [def.pid, att.pid], undefined, meta)
    } else {
      if (this.v2 && att.mode === 'carry') {
        // 爆发+盘带综合占优（高盘带/高爆发对防守人）或真单刀护球成功时，体现明显的过人摆脱与防守人转身滞后；
        // 均势/普通中场缠斗不额外加速，避免虚高进球
        const attDrib = att.ab.dribbling ?? att.ab.control
        const beatEdge = 0.55 * (att.ab.accel - def.ab.accel) + 0.45 * (attDrib - def.ab.tackling)
        const beat = PES_BALANCE.beat
        // 连续斜坡过人摆脱，并把追防减速窗口相对加速窗口收敛，
        // 避免能力差一侧「过人后双向拉开身位」被放大成断层。
        const raw = clamp((beatEdge - beat.rampStart) / beat.rampWidth, 0, 1)
        const ramp = raw * raw * (3 - 2 * raw)
        if (att.urgency >= 0.895 || ramp > 0) {
          att.burstUntil = this.time + clamp(beat.burstBase + beat.burstGain * ramp, 0.10, 0.45)
          def.slowUntil = this.time + beat.slowMul * clamp(beat.slowBase + beat.slowGain * ramp, 0.04, 0.34)
        }
      }
      this.event('duel', def.ti, [def.pid, att.pid], undefined, meta)
    }
    if (v.injured >= 0) this.event('injury', this.players[v.injured].ti, [v.injured], undefined, { days: v.recoveryDays })
  }

  private tryTackle(def: PesPlayer, att: PesPlayer): void {
    if (def.tackleCd > 0 || att.role === 'GK' || att.noClaim > 0.05) return
    const d = dist(def.pos, att.pos)
    const tackleHard = this.pref(def, 'tackleHard')
    if (d > (this.v2 ? 1.90 : 1.6) + 0.14 * tackleHard) return

    def.tackleCd = (0.75 + this.rng.float() * 0.35) * (1 - 0.2 * tackleHard)

    const defTeam = this.teams[def.ti]
    if (this.contact) {
      this.tackleSettled(def, att)
      return
    }
    // 犯规
    if (this.rng.float() < 0.03 * (0.5 + defTeam.tactics.aggression)) {
      defTeam.stats.fouls++
      this.event('foul', def.ti, [def.pid, att.pid])
      this.setRestart('fk', { x: att.pos.x, y: att.pos.y }, this.teams[att.ti])
      return
    }

    const rel = len(def.vel.x - att.vel.x, def.vel.y - att.vel.y)
    // 是否卡在持球者与球门之间
    const g = this.goalOf(defTeam)
    const goalSide = dist(def.pos, g) < dist(att.pos, g)
    let ps = clamp01(def.ab.tackling * 0.85 - att.ab.control * 0.55 + 0.28)
    ps *= 0.85 + 0.3 * defTeam.tactics.aggression
    ps *= clamp01(1.1 - rel / 8)
    if (!goalSide) ps *= 0.65

    if (this.rng.float() >= ps) return

    defTeam.stats.tackles++
    const b = this.ball
    const u = norm(att.pos.x - def.pos.x + (this.rng.float() - 0.5), att.pos.y - def.pos.y + (this.rng.float() - 0.5))
    b.owner = -1
    b.x = att.pos.x
    b.y = att.pos.y
    b.z = 0.08
    b.vx = u.x * (3.5 + this.rng.float() * 4.5)
    b.vy = u.y * (3.5 + this.rng.float() * 4.5)
    b.vz = 0
    b.meta = { type: 'loose', from: def.pid }
    b.lastTouch = def.pid
    b.looseT = 0
    att.stun = 0.30
    att.noClaim = 0.30
    def.noClaim = 0.10
    this.event('tackle', def.ti, [def.pid, att.pid])
  }

  /* ---------- 规则 ---------- */
  private checkRules(): void {
    const P = this.spec
    const b = this.ball
    if (b.frozen || b.owner >= 0) return

    // 射正统计（球越过门线平面；打高的球不算射正）
    if (b.meta && b.meta.type === 'shot' && Math.abs(b.x) > P.HL - 0.1) {
      if (!b.meta.counted && (this.contact ? b.meta.result === 'goal' : Math.abs(b.y) < P.GOAL_HALF + 0.15 && b.z < P.GOAL_H)) this.teams[this.players[b.meta.from].ti].stats.shotsOn++
      b.meta.counted = true
    }

    // 进球：接了结算模型的射门由判定结果说了算（球越过门线且结果是 goal）；其余看几何
    // 接了模型时进球只来自结算判定为 goal 的射门——传球、传中、解围、反弹的球就算滚进门框也不算（按出界处理）：
    // 这样每个进球都对应恰好一脚 goal 射门，事件和统计自洽。
    const scripted = this.contact && b.meta && b.meta.type === 'shot' && b.meta.result ? b.meta : null
    const crossed = Math.abs(b.x) > P.HL - 0.1
    const isGoal = this.contact ? crossed && !!scripted && scripted.result === 'goal' : crossed && Math.abs(b.y) < P.GOAL_HALF && b.z < P.GOAL_H
    if (isGoal) {
      const scorer = Math.sign(b.x) === this.teams[0].dir ? this.teams[0] : this.teams[1]
      scorer.score++
      scorer.stats.goals++
      const conceded = this.other(scorer)
      const last = b.lastTouch >= 0 ? this.players[b.lastTouch] : null
      this.event('goal', this.tiOf(scorer), last ? [last.pid] : [], undefined, {
        ...(last && this.teams[last.ti] !== scorer ? { own: true } : {}),
        ...(scripted ? { header: !!scripted.header } : {}),
      })
      this.setupKickoff(conceded)
      return
    }

    this.gkSave()

    if (Math.abs(b.y) > P.HW - 0.05) {
      const last = b.lastTouch >= 0 ? this.players[b.lastTouch] : null
      const team = last ? this.other(this.teams[last.ti]) : this.teams[0]
      this.setRestart('throwin', { x: clamp(b.x, -P.HL + 4, P.HL - 4), y: Math.sign(b.y) * (P.HW - 0.35) }, team)
      return
    }

    if (Math.abs(b.x) > P.HL - 0.05) {
      const sideSign = Math.sign(b.x)
      // 出底线的那一端是谁的球门：该端的进攻方是 dir 与 sideSign 相同的球队，所以防守方是另一队
      const defending = sideSign === this.teams[0].dir ? this.teams[1] : this.teams[0]
      const attacking = this.other(defending)
      const last = b.lastTouch >= 0 ? this.players[b.lastTouch] : null
      // 防守方最后触球出底线 = 进攻方角球；进攻方最后触球出底线 = 防守方球门球
      if (last && this.teams[last.ti] === defending) {
        attacking.stats.corners++
        this.setRestart('corner', { x: sideSign * (P.HL - 0.35), y: Math.sign(b.y || 1) * (P.HW - 0.35) }, attacking)
      } else {
        this.setRestart('goalkick', { x: sideSign * (P.HL - 5.5), y: 0 }, defending)
      }
    }
  }

  /** 结算判定“被扑”的射门：球进入门前 7K 米内时门将必定扑到——抱住或脱手（近门柱时打出底线形成角球）。 */
  private gkSaveSettled(): void {
    const P = this.spec
    const K = P.K
    const b = this.ball
    if (b.saveCd > 0) {
      b.saveCd -= P.DT
      return
    }
    const mt = b.meta
    if (!mt || mt.type !== 'shot' || mt.result !== 'save') return
    const shooter = this.players[mt.from]
    for (const t of this.teams) {
      if (t === this.teams[shooter.ti]) continue
      const gk = this.keeperOf(t)
      if (!gk) continue
      const g = this.goalOf(t)
      if (b.vx * Math.sign(g.x - b.x) <= 0) continue
      if (this.v2) {
        // simV2：球必须飞到门将扑救半径 2.1m 内，或逼近门线安全兜底窗口才触发扑救，消除 5.5m 隔空扑球
        const nearGoalLine = (g.x - b.x) * Math.sign(g.x) <= Math.max(1.25, 1.3 * K)
        if (dist(b, gk.pos) > 2.1 && !nearGoalLine) continue
        gk.pos.y += clamp(b.y - gk.pos.y, -1.1, 1.1)
      } else {
        if (dist(b, g) > 7.0 * K) continue
        gk.pos.y += (b.y - gk.pos.y) * 0.7 // 扑过去
      }
      t.stats.saves++
      this.other(t).stats.shotsOn++
      b.saveCd = 0.5
      const hold = !!mt.hold
      const nearGoal = dist(shooter.pos, g) * (100 / P.L) < 18
      this.event('save', gk.ti, [gk.pid, shooter.pid], undefined, { hold, corner: !hold && nearGoal })
      b.lastTouch = gk.pid
      b.looseT = 0
      if (hold) {
        b.owner = gk.pid
        b.vx = b.vy = b.vz = 0
        b.z = 0
        b.meta = null
        gk.holdUntil = this.time + 1.0 + this.rng.float() * 1.0
      } else if (nearGoal) {
        // 扑出底线：沿球门线外侧飞出，形成角球
        const side = b.y >= 0 ? 1 : -1
        const out = norm(g.x + Math.sign(g.x) * 0.4 - b.x, side * (P.GOAL_HALF + 1.2) - b.y)
        b.vx = out.x * 12
        b.vy = out.y * 12
        b.vz = 3
        b.meta = { type: 'save', from: gk.pid }
      } else {
        // 脱手：球弹回禁区，双方争抢
        const away = norm(b.x - g.x, (b.y >= 0 ? 1 : -1) * 0.8)
        b.vx = away.x * 9
        b.vy = away.y * 9
        b.vz = 3
        b.meta = { type: 'save', from: gk.pid, rebound:{shooter:shooter.pid,at:this.time*900/(2*P.HALF)} }
      }
      return
    }
  }

  private gkSave(): void {
    if (this.contact) {
      this.gkSaveSettled()
      return
    }
    const P = this.spec
    const K = P.K
    const b = this.ball
    if (b.saveCd > 0) {
      b.saveCd -= P.DT
      return
    }
    for (const t of this.teams) {
      const g = this.goalOf(t)
      const gk = t.players[0]
      if (b.vx * Math.sign(g.x - b.x) <= 0) continue
      const dGoal = dist(b, g)
      if (dGoal > 7.0 * K || b.z > 2.7) continue
      if (this.rng.float() < 0.25) continue
      const reach = 1.1 + gk.ab.handling * 0.85
      if (Math.abs(b.y - gk.pos.y) > reach || Math.abs(b.z - 0.9) > 1.6) continue

      const pSave = clamp01(0.52 + gk.ab.handling * 0.46 - len(b.vx, b.vy) / 130)
      if (this.rng.float() > pSave) continue

      t.stats.saves++
      if (b.meta && b.meta.type === 'shot') this.other(t).stats.shotsOn++
      b.saveCd = 0.5
      this.event('save', gk.ti, [gk.pid])
      if (this.rng.float() < 0.6) {
        b.owner = gk.pid
        b.vx = b.vy = b.vz = 0
        b.z = 0
        b.meta = null
        b.lastTouch = gk.pid
        gk.holdUntil = this.time + 1.0 + this.rng.float() * 1.0
      } else {
        const away = norm(g.x - b.x, (b.y >= 0 ? 1 : -1) * 1.5)
        b.vx = away.x * 12
        b.vy = away.y * 12
        b.vz = 3
        b.lastTouch = gk.pid
        b.meta = { type: 'save', from: gk.pid }
        b.looseT = 0
      }
      return
    }
  }

  /** Clock + ball metadata fully describe closing, including after JSON restore. */
  private finishHalfFlight(): void {
    const P = this.spec
    const b = this.ball
    const mt = b.meta
    if (this.phase === 'play' && !b.frozen && b.owner < 0 && mt?.type === 'shot' && mt.result) {
      this.updateBall(P.DT)
      // A long/slow shot can stop short under drag, or a save can miss its
      // keeper window. Bound the wait by the serialized flight age, then put
      // the ball at the committed endpoint and use the usual outcome rules.
      if (b.looseT >= Math.max(8, P.L / 8)) {
        const team = this.teams[this.players[mt.from].ti]
        const keeper = this.keeperOf(this.other(team))
        b.x = team.dir * (P.HL - (mt.result === 'save' && keeper ? P.K : 0))
        b.y = mt.result === 'goal' ? 0 : mt.result === 'save' && keeper ? 0 : P.GOAL_HALF + 1
        b.z = mt.result === 'miss' ? P.GOAL_H + 1 : 0.5
        b.vx = team.dir
        b.vy = b.vz = b.spin = b.saveCd = 0
      }
      this.checkRules()
      this.collect(P.DT)
      if (this.phase === 'play' && !b.frozen && b.owner < 0 && b.meta === mt) return
    }
    this.onHalfEnd()
  }

  private onHalfEnd(): void {
    if (this.extraPeriod === 1) {
      this.extraPeriod = 2
      this.time = this.spec.HALF * (2 + 1 / 3)
      for (const t of this.teams) t.dir = t.dir === 1 ? -1 : 1
      this.event('extraHalf', -1)
      this.setupKickoff(this.teams[0])
      return
    }
    if (!this.extraPeriod && this.half === 1) {
      this.half = 2
      this.time = this.spec.HALF
      for (const t of this.teams) {
        t.dir = t.dir === 1 ? -1 : 1
        const halfRecovery = 0.05 + conditioningHalftimeRecovery(t.positionComplex?.conditioning ?? 0)
        for (const p of t.players) {
          const hw = this.homeWorld(p)
          p.pos.x = hw.x
          p.pos.y = hw.y
          p.vel.x = p.vel.y = 0
          p.stamina = clamp01(p.stamina + halfRecovery)
        }
      }
      this.event('half', -1)
      this.setPiece = null
      this.setupKickoff(this.teams[this.rules.alternateHalfKickoff ? 1 : 0])
      return
    }
    this.phase = 'end'
    this.event('end', -1)
    if (this.metrics && !this.metricsClosed) {
      this.metrics.finish(this)
      this.metricsClosed = true
    }
  }

  /* ---------- 统计 / 录像 ---------- */
  private collect(dt: number): void {
    const b = this.ball
    if (b.owner >= 0) this.teams[this.players[b.owner].ti].stats.possession += dt
    if (this.recordHz > 0) {
      this.frameAcc += dt
      if (this.frameAcc >= 1 / this.recordHz) {
        this.frameAcc = 0
        this.frames.push({
          t: +this.time.toFixed(2),
          b: [+b.x.toFixed(2), +b.y.toFixed(2), +b.z.toFixed(2)],
          p: this.players.map((p): [number, number] => [+p.pos.x.toFixed(2), +p.pos.y.toFixed(2)]),
        })
      }
    }
  }

  /* ---------- 每帧更新压迫/盯人分配 ---------- */
  private instructionTaskCode(t: PesTeam, p: PesPlayer): number {
    if (p.pid === t.presser || p.pid === t.presser2) return -3
    if (p.pid === t.cover) return -2
    const marked = t.marks[p.slot]
    return marked !== undefined && marked >= 0 ? marked : -1
  }

  private captureInstructionTasks(t: PesTeam, out: Int16Array): void {
    const players = t.players
    for (let i = 0; i < players.length; i++) {
      const p = players[i]
      out[p.pid] = this.instructionTaskCode(t, p)
    }
  }

  /** 任务变更后只刷新移动目标，不重新决策、不消耗随机数。 */
  private refreshInstructionMovement(p: PesPlayer): void {
    const b = this.ball
    const t = this.teams[p.ti]
    if (p.slot === 0 || b.owner === p.pid) return
    if (p.stun > 0) {
      p.target = { ...p.pos }
      p.urgency = 0.1
      p.mode = 'idle'
      return
    }
    if (b.frozen) return this.positionForRestart(p)
    if (this.contact && b.owner < 0 && b.meta?.icpt === p.pid) {
      p.target = this.interceptPoint(p, 1.8)
      p.urgency = 1
      p.mode = 'press'
      return
    }
    const possession = this.possessionTeam()
    if (possession === t) {
      if (b.owner < 0 && b.meta?.intended === p.pid && (!this.v2 || (b.meta.result !== 'miss' && b.meta.result !== 'out'))) {
        p.target = this.interceptPoint(p, 1.8)
        p.urgency = 1
        p.mode = 'support'
      } else if (p.runTarget && this.time < p.runUntil) {
        p.target = p.runTarget
        p.urgency = 1
        p.mode = 'run'
      } else {
        p.target = this.formationTarget(p)
        p.urgency = this.v2 ? 0.44 : 0.34
        p.mode = 'idle'
      }
    } else if (possession) {
      this.decideOffBall(p)
    } else {
      this.decideLoose(p)
    }
  }

  private refreshChangedInstructionTasks(t: PesTeam, previous: Int16Array): void {
    const players = t.players
    for (let i = 0; i < players.length; i++) {
      const p = players[i]
      if (previous[p.pid] !== this.instructionTaskCode(t, p)) this.refreshInstructionMovement(p)
    }
  }

  /** 球权或死球在决策中途变化：丢弃上一步分配，下个物理步再重建。 */
  private clearInstructionShape(): void {
    for (const t of this.teams) {
      if (!t.tactics.instructions) continue
      this.captureInstructionTasks(t, this.scratchClearTasks)
      t.presser = -1
      t.presser2 = -1
      t.cover = -1
      t.pressEvalAt = undefined
      t.pressOwnerPid = undefined
      if (this.v2) {
        delete t.markEvalAt
        delete t.legacyPressEvalAt
        delete t.legacyPressOwnerPid
      }
      t.marks.fill(-1)
      this.refreshChangedInstructionTasks(t, this.scratchClearTasks)
    }
  }

  /** 离场球员不能继续作为上抢者或盯人目标；换人后的新球员由下一步重新分配。 */
  private removeInstructionShapeReferences(player: PesPlayer): void {
    if (!this.tacticalMechanics) return
    for (const t of this.teams) {
      if (!t.tactics.instructions) continue
      this.captureInstructionTasks(t, this.scratchClearTasks)
      if (t.presser === player.pid) { t.presser = -1; t.pressEvalAt = undefined }
      if (t.presser2 === player.pid) { t.presser2 = -1; t.pressEvalAt = undefined }
      if (t.cover === player.pid) t.cover = -1
      if (t.pressOwnerPid === player.pid) t.pressOwnerPid = undefined
      if (this.tiOf(t) === player.ti) t.marks[player.slot] = -1
      for (let slot = 0; slot < t.marks.length; slot++) {
        if (t.marks[slot] === player.pid) t.marks[slot] = -1
      }
      this.refreshChangedInstructionTasks(t, this.scratchClearTasks)
    }
  }

  private updateShape(): void {
    const b = this.ball
    const P = this.spec
    const K = P.K
    const poss = this.possessionTeam()
    const scores = this.scratchScore
    for (let ti = 0; ti < this.teams.length; ti++) {
      const t = this.teams[ti]
      const v2 = t.tactics.instructions
      const trackPrev = !!(v2 && this.tacticalMechanics)
      if (trackPrev) this.captureInstructionTasks(t, this.scratchPrevTasks)
      const prevPresser = t.presser
      const prevPresser2 = t.presser2 ?? -1
      const prevMarks = this.v2 ? this.scratchPrevMarks : null
      if (prevMarks) {
        for (let i = 0; i < t.marks.length; i++) prevMarks[i] = t.marks[i]
      }
      t.marks.fill(-1)
      t.presser = -1
      t.cover = -1
      if (trackPrev) t.presser2 = -1
      if (b.frozen || poss === t) {
        if (trackPrev) {
          t.pressEvalAt = undefined
          t.pressOwnerPid = undefined
        }
        if (this.v2) {
          delete t.markEvalAt
          delete t.legacyPressEvalAt
          delete t.legacyPressOwnerPid
        }
        if (trackPrev) this.refreshChangedInstructionTasks(t, this.scratchPrevTasks)
        continue
      }

      const outfield = this.scratchOutfield
      outfield.length = 0
      for (let i = 0; i < t.players.length; i++) {
        const p = t.players[i]
        if (p.role !== 'GK' && p.stun <= 0) outfield.push(p)
      }
      if (!outfield.length) {
        if (trackPrev) this.refreshChangedInstructionTasks(t, this.scratchPrevTasks)
        continue
      }
      const ip = b.owner >= 0 ? { x: b.x + b.vx * 0.2, y: b.y + b.vy * 0.2 } : this.predictBall(0.4)
      if (v2) {
        this.assignPressers(t, v2, outfield, ip, prevPresser, prevPresser2)
      } else {
        const sorted = this.scratchNear
        sorted.length = 0
        for (let i = 0; i < outfield.length; i++) {
          const p = outfield[i]
          scores[p.pid] = dist(p.pos, ip) / Math.max(2.5, this.maxSpeed(p) * 0.6) * this.pressWeight(t, p, ip)
          sorted.push(p)
        }
        sorted.sort((a, c) => scores[a.pid] - scores[c.pid])
        if (this.v2) {
          const keepLegacy = t.legacyPressEvalAt !== undefined
            && this.time < t.legacyPressEvalAt
            && t.legacyPressOwnerPid === b.owner
          let prevP: PesPlayer | undefined
          if (keepLegacy && prevPresser >= 0) {
            for (let i = 0; i < outfield.length; i++) {
              if (outfield[i].pid === prevPresser) { prevP = outfield[i]; break }
            }
          }
          if (prevP && dist(prevP.pos, ip) <= dist(sorted[0].pos, ip) + 3 * K) {
            t.presser = prevP.pid
            let nextCover = -1
            for (let i = 0; i < sorted.length; i++) {
              if (sorted[i].pid !== prevP.pid) { nextCover = sorted[i].pid; break }
            }
            t.cover = nextCover
          } else {
            t.presser = sorted[0].pid
            t.cover = sorted[1] ? sorted[1].pid : -1
            t.legacyPressEvalAt = this.time + 0.25
            t.legacyPressOwnerPid = b.owner
          }
        } else {
          t.presser = sorted[0].pid
          t.cover = sorted[1] ? sorted[1].pid : -1
        }
      }

      const oppTeam = this.teams[1 - ti]
      const threats = this.scratchOpps
      threats.length = 0
      const goalX = -t.dir * P.HL
      const stamp = ++this.scratchStamp
      const oppStamp = this.scratchOppStamp
      for (let i = 0; i < oppTeam.players.length; i++) {
        const o = oppTeam.players[i]
        if (o.role === 'GK') continue
        oppStamp[o.pid] = stamp
        const gdx = o.pos.x - goalX
        const gdy = o.pos.y
        scores[o.pid] = Math.sqrt(gdx * gdx + gdy * gdy) - o.ab.positioning * 2.5
        threats.push(o)
      }
      threats.sort((a, c) => scores[a.pid] - scores[c.pid])

      const usedStamp = this.scratchUsedStamp
      if (t.presser >= 0) usedStamp[t.presser] = stamp
      if (t.cover >= 0) usedStamp[t.cover] = stamp
      if (trackPrev && t.presser2 !== undefined && t.presser2 >= 0) usedStamp[t.presser2] = stamp

      const dir = t.dir
      const maxMark16 = 16 * K
      // 视野（vision）驱动的盯人感知半径：以 0.65 为基准 16m，低视野约 13.6m，高视野可达 18.8m。
      const markRadius = (d: PesPlayer) => (16 + ((d.ab.vision ?? 0.65) - 0.65) * 8) * K
      // 角色分工护栏：中卫不被拉去对方半场盯回撤球员，前锋不参与我方深度防区盯人以保留反击点。
      const canMark = (d: PesPlayer, o: PesPlayer) => {
        const oLx = o.pos.x * dir
        // 中锋/影锋保留前场反击出口；边锋（LWF/RWF，line = 0.80）在中后场需回防跟人，仅在深度禁区内免除盯人。
        if (d.role === 'ST' && d.line >= 0.72 && oLx < -10 * K) return false
        if (d.line >= 0.72 && oLx < -26 * K) return false
        if (d.line <= 0.25 && Math.abs(d.hn.y - 0.5) < 0.24 && oLx > 4 * K) return false
        return true
      }
      if (this.v2 && prevMarks) {
        const keepMarks = t.markEvalAt !== undefined && this.time < t.markEvalAt
        if (keepMarks) {
          // 0.20s 稳定窗口内保留仍然合法的盯人配对，防止每帧 60Hz 互相切换目标
          const markedStamp = this.scratchMarkedStamp
          for (let i = 0; i < outfield.length; i++) {
            const d = outfield[i]
            if (usedStamp[d.pid] === stamp) continue
            const mid = prevMarks[d.slot]
            if (mid === undefined || mid < 0 || mid === b.owner || markedStamp[mid] === stamp) continue
            const o = oppStamp[mid] === stamp ? this.players[mid] : undefined
            if (o && canMark(d, o) && dist(d.pos, o.pos) < markRadius(d) + 1.0 * K) {
              t.marks[d.slot] = o.pid
              usedStamp[d.pid] = stamp
              markedStamp[o.pid] = stamp
            }
          }
          for (let j = 0; j < threats.length; j++) {
            const o = threats[j]
            if (o.pid === b.owner || markedStamp[o.pid] === stamp) continue
            let best: PesPlayer | null = null
            let bestCost = 1e9
            for (let i = 0; i < outfield.length; i++) {
              const d = outfield[i]
              if (usedStamp[d.pid] === stamp || !canMark(d, o)) continue
              const dd = dist(d.pos, o.pos)
              if (dd >= markRadius(d)) continue
              const hdx = (d.hn.x - 0.5) * P.L * dir - o.pos.x
              const hdy = (d.hn.y - 0.5) * P.W * dir - o.pos.y
              const cost = dd + 0.15 * Math.sqrt(hdx * hdx + hdy * hdy)
              if (cost < bestCost) {
                bestCost = cost
                best = d
              }
            }
            if (best) {
              t.marks[best.slot] = o.pid
              usedStamp[best.pid] = stamp
              markedStamp[o.pid] = stamp
            }
          }
        } else {
          const stickyBonus = 2.6 * K
          for (let j = 0; j < threats.length; j++) {
            const o = threats[j]
            if (o.pid === b.owner) continue
            let best: PesPlayer | null = null
            let bestCost = 1e9
            for (let i = 0; i < outfield.length; i++) {
              const d = outfield[i]
              if (usedStamp[d.pid] === stamp || !canMark(d, o)) continue
              const dd = dist(d.pos, o.pos)
              if (dd >= markRadius(d)) continue
              const hdx = (d.hn.x - 0.5) * P.L * dir - o.pos.x
              const hdy = (d.hn.y - 0.5) * P.W * dir - o.pos.y
              const sticky = prevMarks[d.slot] === o.pid ? stickyBonus : 0
              const cost = dd + 0.15 * Math.sqrt(hdx * hdx + hdy * hdy) - sticky
              if (cost < bestCost) {
                bestCost = cost
                best = d
              }
            }
            if (best) {
              t.marks[best.slot] = o.pid
              usedStamp[best.pid] = stamp
            }
          }
          t.markEvalAt = this.time + 0.20
        }
      } else {
        for (let j = 0; j < threats.length; j++) {
          const o = threats[j]
          if (o.pid === b.owner) continue
          let best: PesPlayer | null = null
          let bd = 1e9
          for (let i = 0; i < outfield.length; i++) {
            const d = outfield[i]
            if (usedStamp[d.pid] === stamp) continue
            const dd = dist(d.pos, o.pos)
            if (dd < bd) {
              bd = dd
              best = d
            }
          }
          if (best && bd < maxMark16) {
            t.marks[best.slot] = o.pid
            usedStamp[best.pid] = stamp
          }
        }
      }
      this.metrics?.tasks(ti as TeamIndex, t)
      if (trackPrev) this.refreshChangedInstructionTasks(t, this.scratchPrevTasks)
    }
  }

  /**
   * 新指令的上抢调度（文档 4.1 + docs/tactical-design-revision.md 4.3 / 5.2）：
   * - 连续熟练度缩放，彻底移除每物理帧随机数反转抖动；
   * - 0.25s 周期保持当前合法上抢人，持球人变化 / 死球 / 人员失效立即重评；
   * - 紧急上抢不受回撤或逼抢线阻断（禁区/身前 3 米内仍允许 1 名合格防守人上前，计入人数上限）。
   */
  private assignPressers(
    t: PesTeam,
    v2: TacticalInstructionsV2,
    outfield: PesPlayer[],
    ip: Vec2,
    prevPresser = -1,
    prevPresser2 = -1,
  ): void {
    const P = this.spec
    const K = P.K
    const params = this.tacticsParams
    const b = this.ball
    const ti = this.tiOf(t)
    const fam = this.teamFamiliarity(t)
    const effEngage = execution(fam, params, INSTRUCTION_DIFFICULTY.engagement)
    const effIntensity = execution(fam, params, INSTRUCTION_DIFFICULTY.intensity)
    const effLine = execution(fam, params, INSTRUCTION_DIFFICULTY.line)
    const effLoss = execution(fam, params, INSTRUCTION_DIFFICULTY.onLoss)
    const u = (b.x * t.dir + P.HL) / P.L
    const counterpress = v2.transition.onLoss === 'counterpress' && this.inWindow(t.lossAt) && effLoss >= 0.5
    const regroup = v2.transition.onLoss === 'regroup' && this.inWindow(t.lossAt) && effLoss >= 0.5
    const engagement = lerp(params.engagement.mid, params.engagement[v2.defense.engagement], effEngage)
    const radius = lerp(params.pressRadius.mid, params.pressRadius[v2.defense.intensity], effIntensity) * K
    const rawCount = counterpress ? Math.max(2, params.pressCount[v2.defense.intensity]) : params.pressCount[v2.defense.intensity]
    const count = Math.max(1, Math.round(lerp(1, rawCount, effIntensity)))
    const rawLine = params.lineValue[v2.defense.line]
    t.lineBias = rawLine === 0.5 ? 0 : effLine
    const maxPress = Math.min(count, Math.max(0, outfield.length - params.keepBack))
    const search = counterpress
      ? Math.min(radius + params.counterpressBonus * K * effLoss, params.counterpressMax * K)
      : radius
    const allowed = !regroup && (counterpress || u <= engagement)
    const emergencyLimit = params.emergencyRadius * K

    const scores = this.scratchScore
    const near = this.scratchNear
    near.length = 0
    for (let i = 0; i < outfield.length; i++) {
      const p = outfield[i]
      const pd = dist(p.pos, ip) * this.pressWeight(t, p, ip)
      if (pd <= search) {
        scores[p.pid] = pd
        near.push(p)
      }
    }
    near.sort((a, c) => scores[a.pid] - scores[c.pid] || a.pid - c.pid)

    const picked = this.scratchPicked
    picked.length = 0
    const canKeepSchedule = this.tacticalMechanics
      && t.pressEvalAt !== undefined
      && this.time < t.pressEvalAt
      && t.pressOwnerPid === b.owner
    if (canKeepSchedule) {
      const keepLimit = allowed ? search + 2.5 * K : emergencyLimit + 1.0 * K
      let p1: PesPlayer | undefined
      if (prevPresser >= 0) {
        for (let i = 0; i < outfield.length; i++) {
          const p = outfield[i]
          if (p.pid === prevPresser && dist(p.pos, ip) <= keepLimit) { p1 = p; break }
        }
      }
      if (p1 && maxPress >= 1) {
        picked.push(p1)
        if (allowed && maxPress >= 2 && prevPresser2 >= 0) {
          const p2Limit = search + 3 * K
          for (let i = 0; i < outfield.length; i++) {
            const p = outfield[i]
            if (p.pid === prevPresser2 && p.pid !== p1.pid && ((counterpress && p.stamina >= 0.18) || p.stamina >= (u > 0.52 ? 0.38 : 0.45)) && dist(p.pos, ip) <= p2Limit) {
              picked.push(p)
              break
            }
          }
        }
      }
    }

    if (!picked.length || (allowed && maxPress >= 2 && picked.length < 2 && near.length >= 2 && !canKeepSchedule)) {
      picked.length = 0
      if (allowed && near.length > 0) {
        const first = near[0]
        picked.push(first)
        if (maxPress >= 2) {
          for (let i = 1; i < near.length; i++) {
            const p = near[i]
            if (!this.tacticalMechanics || (counterpress && p.stamina >= 0.18) || p.stamina >= (u > 0.52 ? 0.38 : 0.45)) {
              picked.push(p)
              break
            }
          }
        }
      }
      // 紧急上抢：回撤窗口或逼抢线外，禁区前危险区（u <= 0.34）仍及时近身施压，防止低位防守目送对手弧顶起脚。
      if (!picked.length && maxPress >= 1) {
        const boxDangerLimit = this.tacticalMechanics && u <= 0.34 ? Math.min(radius, 11.5 * K) : emergencyLimit
        let emergency: PesPlayer | null = null
        let bestD = 1e9
        for (let i = 0; i < outfield.length; i++) {
          const p = outfield[i]
          const dd = dist(p.pos, ip)
          if (dd <= boxDangerLimit && (dd < bestD || (dd === bestD && (!emergency || p.pid < emergency.pid)))) {
            bestD = dd
            emergency = p
          }
        }
        if (emergency) picked.push(emergency)
      }
      // 禁区前沿关门协防：低位防线在 u <= 0.28 提前派第 2 名防守人封堵弧顶起脚，中位在 u <= 0.22。
      const isLowBlock = v2.defense.line === 'low' || v2.defense.intensity === 'low'
      const boxCloseU = isLowBlock ? 0.28 : 0.22
      if (
        this.tacticalMechanics
        && u <= boxCloseU
        && picked.length === 1
        && v2.defense.line !== 'high'
        && outfield.length - params.keepBack >= 2
      ) {
        const firstPid = picked[0].pid
        let second: PesPlayer | null = null
        let bestD2 = (isLowBlock ? 8.0 : 6.8) * K
        for (let i = 0; i < outfield.length; i++) {
          const p = outfield[i]
          if (p.pid === firstPid) continue
          const dd = dist(p.pos, ip)
          if (dd < bestD2) {
            bestD2 = dd
            second = p
          }
        }
        if (second) picked.push(second)
      }
      if (this.tacticalMechanics) {
        t.pressEvalAt = this.time + 0.25
        t.pressOwnerPid = b.owner
      }
    }

    const p0 = picked[0]
    const p1 = picked[1]
    t.presser = p0 ? p0.pid : -1
    t.presser2 = p1 ? p1.pid : -1
    let coverPid = -1
    for (let i = 0; i < near.length; i++) {
      const p = near[i]
      if (p !== p0 && p !== p1) { coverPid = p.pid; break }
    }
    t.cover = coverPid
    this.metrics?.press(ti, picked.length, u, this.inWindow(t.lossAt))
  }
}

