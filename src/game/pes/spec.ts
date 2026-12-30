/**
 * 新比赛引擎（pes2d 内核的 TypeScript 版）的数据类型与场地参数。
 * 设计见 docs/pes2d-migration-plan.md 第 6 节、阶段 2。
 *
 * 约定：
 *   - 所有比赛状态都是**纯数据**（对象 / 数组 / 数字 / 字符串），没有类实例、没有 Map、没有互相引用，
 *     可以直接 JSON.stringify 存档，读档后继续跑与不间断运行逐位一致；
 *   - 球员之间、球员与球之间的引用一律用 `pid`（全场唯一序号：主队 0..n-1，客队 n..2n-1），不用对象；
 *   - 坐标：x ∈ [-HL, HL]，y ∈ [-HW, HW]，单位米，原点在场地中心。主队 dir=+1 进攻 +x，客队 dir=-1 进攻 -x；
 *     下半场两队交换方向（dir 取反）。
 */
import type { RngState } from '../match/types.ts'

export type { RngState }

export type Side = 'home' | 'away'
/** 队伍序号：0 = 主队，1 = 客队。 */
export type TeamIndex = 0 | 1

export interface Vec2 {
  x: number
  y: number
}

/** pes2d 的场上角色（只有 GK 在逻辑里有特殊含义；其余只用来分配站位权重）。 */
export type PesRole = string

export type PlayerMode = 'idle' | 'support' | 'run' | 'press' | 'cover' | 'mark' | 'carry' | 'gk'

/** 运动层的 9 个合成能力，0–1。由 `abilityOf()` 从我们的 22 个属性换算。 */
export interface Abilities {
  pace: number
  accel: number
  stamina: number
  control: number
  passing: number
  shooting: number
  tackling: number
  positioning: number
  handling: number
  /** 空中能力（头球 / 对抗 / 身高）：决定角球和传中时谁冲点；原版 pes2d 没有这一项 */
  air?: number
  /** simV2 物理运动直连的单项能力：盘带 / 力量 / 镇定 / 视野 / 无球跑位（旧存档缺省时回退到 control / 0.65） */
  dribbling?: number
  strength?: number
  composure?: number
  vision?: number
  offBall?: number
}

/** 战术滑杆，0–1（第 5 节）。 */
export interface PesTactics {
  /** 0 窄 ~ 1 宽 */
  width: number
  /** 0 退守 ~ 1 高位 */
  line: number
  /** 0 保守 ~ 1 疯狂逼抢 */
  press: number
  /** 0 慢 ~ 1 快 */
  tempo: number
  /** 0 短传 ~ 1 直塞 */
  direct: number
  aggression: number
  /** 比赛计划阶段场内跑动体能消耗倍率（缺省 1）。 */
  staminaMul?: number
  /**
   * 首版九项指令（docs/fm-tactical-styles-and-instructions.md 3.3）。
   * 给了它才走新分支：旧滑杆固定在中性基底，方向 / 宽度 / 逼抢线 / 频率 / 转换各自由指令驱动。
   */
  instructions?: import('./tactics.ts').TacticalInstructionsV2
}

export const DEFAULT_TACTICS: PesTactics = { width: 0.5, line: 0.5, press: 0.5, tempo: 0.5, direct: 0.5, aggression: 0.5 }

export interface PesTeamStats {
  shots: number
  shotsOn: number
  goals: number
  xg: number
  passes: number
  passesOk: number
  tackles: number
  fouls: number
  /** 控球秒数 */
  possession: number
  /** 全队跑动米数 */
  distance: number
  corners: number
  offsides: number
  saves: number
}

export const emptyStats = (): PesTeamStats => ({
  shots: 0, shotsOn: 0, goals: 0, xg: 0, passes: 0, passesOk: 0, tackles: 0, fouls: 0,
  possession: 0, distance: 0, corners: 0, offsides: 0, saves: 0,
})

/**
 * 场地与时间参数。名字沿用 pes2d 的 `P`，方便对照原版。
 *
 * 7 人制标定（计划 6.4）：场地 60×40 米，球门半宽 3.75（球门宽 7.5 米，占场宽 18.75%，与现有游戏 12/64 的比例一致）；
 * 跑速、球速、反应、碰撞半径等**物理量不缩放**，只有战术距离（射程、接应偏移、防线高度、盯人距离……）
 * 乘以 `K = L / 105`；压力半径、传球线路净空、队友分离等物理邻近量也不缩放。
 */
export interface PitchSpec {
  /** 场长、场宽（米） */
  L: number
  W: number
  HL: number
  HW: number
  /** 球门半宽、门高（米） */
  GOAL_HALF: number
  GOAL_H: number
  /** 禁区深度、宽度，中圈半径 */
  PEN_D: number
  PEN_W: number
  CIRCLE: number
  /** 半场的模拟秒数 = D / 2（D 是整场的模拟时长，计划第 2 节） */
  HALF: number
  /** 战术距离缩放系数 */
  K: number
  /** 物理步长（秒） */
  DT: number
}

export interface PitchOptions {
  length?: number
  width?: number
  goalHalf?: number
  goalHeight?: number
  penDepth?: number
  penWidth?: number
  circle?: number
  /** 整场模拟时长 D（秒） */
  duration?: number
  /** 战术距离缩放；默认 length / 105 */
  k?: number
  dt?: number
}

export function makePitchSpec(options: PitchOptions = {}): PitchSpec {
  const L = options.length ?? 60
  const W = options.width ?? 40
  return {
    L,
    W,
    HL: L / 2,
    HW: W / 2,
    GOAL_HALF: options.goalHalf ?? 3.75,
    GOAL_H: options.goalHeight ?? 2.44,
    PEN_D: options.penDepth ?? 9.5,
    PEN_W: options.penWidth ?? 24,
    CIRCLE: options.circle ?? 6,
    HALF: (options.duration ?? 900) / 2,
    K: options.k ?? L / 105,
    DT: options.dt ?? 1 / 60,
  }
}

/** 7 人制：60×40 米，整场 D = 900 模拟秒（15 个足球分钟，计划第 2 节）。 */
export const makePitch7 = (duration = 900): PitchSpec => makePitchSpec({ duration })

/** 原版 pes2d 的 11 人制标准场地（用来和原版 sim.js 做差分对照）。 */
export const makePitch11 = (duration = 5400): PitchSpec =>
  makePitchSpec({ length: 105, width: 68, goalHalf: 3.66, penDepth: 16.5, penWidth: 40.32, circle: 9.15, duration })

/**
 * 游戏用的 11 人制场地（标准 105×68 米，战术距离不缩放，K = 1）。
 * 比赛时长 D 和体力系数都按这块场地标定；改场地时要一起重测进球数和体能曲线。
 */
export const makeGamePitch = (duration = 900): PitchSpec => makePitch11(duration)

/** S8 绿茵变异大乱斗专用球场规格构造：按 105×68 标准比例派生禁区与中圈，支持超级大球门与笼式小场。 */
export function makeBrawlPitch(
  duration = 900,
  overrides: Partial<Pick<PitchOptions, 'length' | 'width' | 'goalHalf' | 'goalHeight'>> = {},
): PitchSpec {
  const length = overrides.length ?? 105
  const width = overrides.width ?? 68
  const lx = length / 105
  const wy = width / 68
  return makePitchSpec({
    length,
    width,
    goalHalf: overrides.goalHalf ?? 3.66,
    goalHeight: overrides.goalHeight ?? 2.44,
    penDepth: Number((16.5 * lx).toFixed(2)),
    penWidth: Number((40.32 * wy).toFixed(2)),
    circle: Number((9.15 * lx).toFixed(2)),
    duration,
    k: lx,
  })
}

export interface PesPlayer {
  /** 全场唯一序号：主队 0..n-1，客队 n..2n-1 */
  pid: number
  /** 所属队伍 */
  ti: TeamIndex
  /** 队内序号，0 = 门将 */
  slot: number
  name: string
  /** 调用方自己的球员 id（引擎不使用，只原样带着） */
  ref: string
  role: PesRole
  num: number
  /** 阵型锚点：纵深 nx（0 = 本方球门线，1 = 对方球门线）、横向 ny（0 = 左，1 = 右） */
  hn: Vec2
  /** 线位：0 后卫 ~ 1 前锋 */
  line: number
  ab: Abilities
  pos: Vec2
  vel: Vec2
  facing: Vec2
  target: Vec2
  urgency: number
  stamina: number
  decideT: number
  stun: number
  noClaim: number
  tackleCd: number
  shotCd: number
  holdUntil: number
  mode: PlayerMode
  runUntil: number
  runTarget: Vec2 | null
  /** 个人跑动米数 */
  distance: number
  touches: number
  /** 战术熟练度 0–1（缺省 1 = 完全熟练）。只影响新指令的执行强度与失误，不改球员能力。 */
  familiarity?: number
  /** 锁阵时冻结的满意度执行效应；缺省 = 旧行为。不写回 familiarity。 */
  satisfaction?: import('../satisfaction-effects.ts').SatisfactionMatchEffect
  /** 槽位 5 档个人行动偏好（缺省代表全默认 0；仅调整决策倾向，不改成功率）。 */
  prefs?: import('../types.ts').SlotActionPreferences
  /** 本次决策的指令执行系数（−1…+1）：正 = 按指令执行，负 = 执行反了。每帧重算，不参与存档语义。 */
  bias?: number
  /** simV2：过人成功后的短暂加速摆脱窗口结束时刻。 */
  burstUntil?: number
  /** simV2：被过/失位后的短暂减速恢复窗口结束时刻。 */
  slowUntil?: number
  /** simV2：最近一次传球给自己的人 pid 与时刻（抑制无意义乒乓球回传）。 */
  lastPasser?: number
  lastPassAt?: number
  /** boxFinishing：当前控球在进攻禁区内的连续调整带球次数（瞬态，无规则或交出球权时清零）。 */
  boxCarryCount?: number
}

export interface PesTeam {
  side: Side
  dir: 1 | -1
  tactics: PesTactics
  /** 定位球战术（角球/任意球/点球）：只改主罚人与球路选择，缺省 = 旧自动逻辑。 */
  setPiecePlan?: import('./set-piece-plan.ts').SetPiecePlan
  /** 定位球 v2 方案；缺省时旧 plan 仍生效。 */
  setPieceRoutines?: import('../set-piece-routines.ts').SetPieceRoutines
  score: number
  stats: PesTeamStats
  /** 场上的球员（红牌罚下、被换下的会移到 offPlayers） */
  players: PesPlayer[]
  /** 已离场的球员（红牌 / 被换下），保留他们是为了事件里的 pid 永远查得到人 */
  offPlayers: PesPlayer[]
  /** 本帧负责上抢的球员 pid / 第二保护 pid，没有为 -1。每帧重新分配。 */
  presser: number
  cover: number
  /** 新指令的第二上抢者（高强度压迫才有），没有为 -1。 */
  presser2?: number
  /** 最近一次确认得球 / 失球的比赛时刻（新指令的攻防转换窗口）。 */
  gainAt?: number
  lossAt?: number
  /** 本帧防线指令的执行系数（0…1，按熟练度连续缩放），无新指令时 undefined。 */
  lineBias?: number
  /** 新指令上抢调度的下次重评时刻与上次锁定的持球人 pid（0.25s 节流，换持球人立即重评）。 */
  pressEvalAt?: number
  pressOwnerPid?: number
  /** marks[slot] = 该队员本帧盯防的对方 pid，没有为 -1。每帧重新分配。 */
  marks: number[]
  /** simV2：盯人分配节流时间戳，减少每帧无状态重排导致的急停掉头。 */
  markEvalAt?: number
  /** simV2：旧滑杆模式下上抢者滞回节流状态。 */
  legacyPressEvalAt?: number
  legacyPressOwnerPid?: number
  /** 俱乐部全天候训练基地阶段（1–25）；缺省时不做设施减免，兼容旧回放。 */
  weatherStage?: number
  /** 联赛/杯赛主队标记，启用 LV4+ 主场专属环境适应加深。 */
  weatherHomeAdvantage?: boolean
  /** S6 绿茵专项训练综合体各位置馆等级（用于边路体力经济性等物理层微调）。 */
  positionComplex?: Partial<Record<import('../types.ts').PositionFacilityId, number>>
}

export type BallMetaType = 'pass' | 'cross' | 'shot' | 'blocked' | 'clear' | 'loose' | 'save'

export interface BallMeta {
  type: BallMetaType
  /** 出脚的球员 pid */
  from: number
  /** 传球的目标 pid；没有为 -1 */
  intended?: number
  offside?: boolean
  xg?: number
  counted?: boolean
  /**
   * 结算内核已经判定的结果（只在接了结算模型时才有）：
   * 传球 ok = 到位 / icpt = 被拦截 / miss = 传丢 / out = 出界；射门 goal / save / block / miss。
   */
  result?: 'ok' | 'icpt' | 'miss' | 'out' | 'goal' | 'save' | 'block'
  /** 传球被拦截时的拦截者 pid */
  icpt?: number
  /** 高球：落地前会触发争顶 */
  loft?: boolean
  /** 传中 / 角球 / 任意球传中：落点争顶后攻方赢了直接头球攻门 */
  cross?: boolean
  /** 定位球开出的高球（角球或任意球传中），用于落点争顶结算定位球传中技能加成。 */
  setPiece?: boolean
  /** Initial free-kick delivery only; cleared with the first reception, duel or rebound. */
  restartAnimation?: 'fk'
  /** 争顶已经结算过 */
  aerialDone?: boolean
  /** 身后传球的计划目标与类型；实际轨迹可因结算结果偏离。 */
  plannedTarget?: Vec2
  flightKind?: 'space'
  /** 门将扑救后抱住（true）还是脱手（false），出脚时已定 */
  hold?: boolean
  /** 射门起脚时符合《封角者》的门将；只在这记射门真正被扑救时使用。 */
  sealAnglePid?: number
  /** 干净抢断踢出的散球，首次由抢断者一方控制才确认动作。 */
  touchlineLock?: true
  /** 《一脚串联》的首脚短传；预判成功还须实际找到目标。 */
  delivery?: import('../match/imprint-play.ts').Delivery
  runTrace?: import('../match/imprint-play.ts').RunTrace
  clearHeader?: number
  /** 只有球真正击中封堵者才记这次动作。 */
  wallPid?: number
  defensiveHigh?: true
  diagonal?: true
  chaseKey?: string
  rebound?: { shooter: number; at: number }
  oneTouchLink?: true
  /** 射门是头球 */
  header?: boolean
  /** simV2：射门封堵演出——先飞向封堵者再在其身前弹开。 */
  blocker?: number
  deflected?: boolean
}

export interface PesBall {
  imprintWindow?: import('../match/imprint-play.ts').PlayWindow
  x: number
  y: number
  z: number
  vx: number
  vy: number
  vz: number
  spin: number
  /** 持球人 pid，无人持球为 -1 */
  owner: number
  /** 死球（开球 / 界外球等待发球时球冻结） */
  frozen: boolean
  /** 最后触球人 pid，没有为 -1 */
  lastTouch: number
  meta: BallMeta | null
  /** 球离开持球人后无人控制的秒数 */
  looseT: number
  saveCd: number
  /** 活球接应者控球后，直到第一次出球或带球为止。 */
  halfTurnReception?: { pid: number; receivedAt: number }
  /** 定位球重开的第一脚未出，不能作为受压接球来源。 */
  restartStart?: true
}

export type RestartType = 'kickoff' | 'throwin' | 'corner' | 'goalkick' | 'fk' | 'penalty'

export interface PesRestart {
  type: RestartType
  /** 发球队 */
  ti: TeamIndex
  t: number
  /** 发球人 pid，没有为 -1 */
  taker: number
  x: number
  y: number
  resolvedAttack?: import('../set-piece-routines.ts').ResolvedRoutine
  resolvedDefense?: import('../set-piece-routines.ts').ResolvedRoutine
}

export type PesPhase = 'kickoff' | 'restart' | 'play' | 'half' | 'shootout' | 'end'

export type PesEventType =
  | 'shot' | 'block' | 'goal' | 'save' | 'foul' | 'tackle' | 'offside' | RestartType | 'half' | 'extraHalf' | 'end'
  /** 传球出脚（结果在 meta.result） */
  | 'pass'
  /** 近身对抗没有断球（过人成功 / 球滚向一旁） */
  | 'duel'
  /** 高球落点争顶 */
  | 'aerial'
  | 'card'
  | 'injury'
  | 'sub'

/**
 * 事件流：每个接触点和规则事件一条。复盘、统计、解说都从这里取（计划 6.3）。
 * `actors` 是相关球员 pid（主角在前）；`ti` 是事件所属队伍，裁判事件为 -1。
 * 统计只能从事件流推出来，这样事件和数字永远是同一份数据。
 */
export interface PesEvent {
  t: number
  type: PesEventType
  ti: TeamIndex | -1
  actors: number[]
  xg?: number
  /** 事件细节（结果、类型、概率、位置……），值只用数字 / 字符串 / 布尔 */
  meta?: Record<string, number | string | boolean>
}

/** 录像帧：量化到厘米。 */
export interface PesFrame {
  t: number
  /** 球 [x, y, z] */
  b: [number, number, number]
  /** 球员 [x, y]，顺序同 pid */
  p: [number, number][]
}

/**
 * 玩法规则开关。`NATIVE_RULES` 是 pes2d 原版的行为（与原版逐位对照用）；
 * 接上结算内核的比赛用 `GAME_RULES`。每一项都只在打开时才改变行为。
 */
export interface PesRules {
  /** 体力：native = pes2d 原版（15 分钟几乎不掉）；distance = 按跑动距离消耗、耐力越高越慢（计划 3.3 / 4.7） */
  fatigue: 'native' | 'distance'
  /** distance 模型的每米消耗（以 D = 900 为基准，内部按 900 / D 缩放，保证“整场跑完”的体力曲线与 D 无关） */
  fatiguePerMeter: number
  /** 传中机制（计划 Q17）：边路持球者在传中区且禁区里有队友时可以选择传中 */
  cross: boolean
  /** 越位判罚；false = 不判 */
  offside: boolean
  /** 禁区内犯规判点球；false = 一律任意球 */
  penalties: boolean
  /**
   * 2D 运动与 AI 演进版本（true = simV2）：
   * 死球强制出球、真实门将近身扑救、敌我碰撞分离、前锋冲刺与带球避障、对抗摆脱反馈、盯人区域滞回。
   * 旧回放快照缺省为 false，保证历史 2D 回放与既有比分逐位一致；原生 pes-diff 保持 false。
   */
  simV2?: boolean
  /** 新比赛在门前更倾向自己终结；旧快照缺省保持原来的决策。 */
  directFinishing?: boolean
  /** 修正前场回传评分漏洞（passRisk<0 / direct 负向加分、进攻三区深度回传、单刀 1v1 突破与末段强攻偏好）；旧快照缺省保持原决策。 */
  forwardProgression?: boolean
  /** Freeze the clock during free-kick deliveries and penalty shots; absent in legacy snapshots. */
  pauseSetPieceClock?: boolean
  /** 下半场由客队开球；旧比赛快照缺省时保留主队开球。 */
  alternateHalfKickoff?: boolean
  /** 门将面对射正时使用射正后的条件进球概率；旧快照沿用射前 xG。 */
  keeperOnTargetXg?: boolean
  /** 主场加成比例；缺省为旧规则的 1，供版本化校准使用。 */
  homeAtmosphereScale?: number
  /** 受阻射门的选择惩罚；缺省为 0，供版本化校准使用。 */
  shotDecisionCaution?: number
  /** 普通射门基础条件进球率；缺省使用原有 0.38。 */
  normalShotGoalBase?: number
  /**
   * 综合平衡性更新 v2（docs/match-engine-attribute-skill-rebalance-plan.md）：
   * 涵盖射门节奏收敛、vision/offBall 接入、前场体力校准、低覆盖技能通道修复与技能数值平衡。
   * 旧比赛快照缺省时保持原行为。
   */
  rebalanceV2?: boolean
  /** Wait for assigned players to move into position. Absent in legacy snapshots. */
  setPieceSetupTime?: boolean
  /**
   * 禁区内终端终结优化（修复禁区内保守回传、过度盘带与重复惩罚）：
   * 启用射门距离分区曲线、方向性防守威胁、多射线射门线路与无意义回传抑制。
   * 旧比赛快照缺省时保持原行为。
   */
  boxFinishing?: boolean
  /** 允许有空间的禁区持球者继续接近球门，并按个人射门偏好选择短距离做球。 */
  boxFinishingV2?: boolean
  /** 普通边后卫无球防守时的基础弱侧内收与中卫前顶补位。旧比赛快照缺省时保持原行为。 */
  fullbackDefTuck?: boolean
  /** 修正开球纵坐标镜像与自由球等距争抢的主队偏置；旧快照缺省保持原行为。 */
  symmetricKickoffTieBreak?: boolean
  /** Protect the initial ascent of a keeper's punt from ground control. */
  keeperPuntProtection?: boolean
  /** Apply defensive depth to classic sliders as well as explicit team instructions. */
  sliderLineDepth?: boolean
  /** S8 绿茵变异大乱斗「重炮美学夜」：放宽远射射程与决策惩罚。旧快照缺省保持原行为。 */
  longShotBoost?: boolean
}

export const NATIVE_RULES: PesRules = { fatigue: 'native', fatiguePerMeter: 2.0e-4, cross: false, offside: true, penalties: false }
/**
 * 玩法体力标定（D = 900，11 人制 105×68 场地）：普通外场球员满体力踢完显示的 90 分钟，
 * 计入中场 +5% 恢复后平均消耗约 70%（7 人制时是 4e-4；11 人制场地大、人均跑动多约一成，降到 3.8e-4）。原来的 2e-4 只消耗约三成。
 * 仍按实际跑动 / 速度 / 耐力扣除，不在终场强制改数：前场多跑更累、
 * 门将少跑消耗更少，替补只扣上场后的消耗；模拟时长缩放由 sim.ts 处理。
 * 比赛存档自带 fatiguePerMeter，因此进行中的旧比赛保持原来的消耗系数。
 */
export const GAME_FATIGUE_PER_METER = 3.8e-4
export const GAME_RULES: PesRules = {
  fatigue: 'distance',
  fatiguePerMeter: GAME_FATIGUE_PER_METER,
  cross: true,
  offside: true,
  penalties: true,
  simV2: true,
  directFinishing: true,
  forwardProgression: true,
  pauseSetPieceClock: true,
  alternateHalfKickoff: true,
  keeperOnTargetXg: true,
  homeAtmosphereScale: 0.35,
  shotDecisionCaution: 1,
  normalShotGoalBase: 0.22,
  rebalanceV2: true,
  setPieceSetupTime: true,
  boxFinishing: true,
  boxFinishingV2: true,
  fullbackDefTuck: true,
  symmetricKickoffTieBreak: true,
  keeperPuntProtection: true,
  sliderLineDepth: true,
}

/** 刚开出的定位球 / 重开球：发球人按对应规则强制出球（不能违例直接带球）。 */
export interface PesSetPiece {
  type: 'fk' | 'kickoff' | 'throwin' | 'goalkick'
  taker: number
  until: number
  resolved?: import('../set-piece-routines.ts').ResolvedRoutine
}

export interface PesOpenPlayState {
  phase: 'restartPending' | 'unconfirmed' | 'open'
  restartType: RestartType | null
  team: TeamIndex | null
  taker: number
  candidate: TeamIndex | null
  controlledFor: number
}

export interface PesMatchSnapshot {
  version: 1
  spec: PitchSpec
  rules: PesRules
  /** 比赛环境（风/场地/天气）；旧快照没有这一项，按标准晴夜草皮处理。 */
  environment?: import('../match/environment.ts').MatchEnvironment
  rng: RngState
  time: number
  half: 1 | 2
  /** 新规则淘汰赛进入加时后的半场；旧快照不包含此字段。 */
  extraPeriod?: 1 | 2
  phase: PesPhase
  /** 本次开球的球队，没有为 -1 */
  kickoffTi: TeamIndex | -1
  ball: PesBall
  teams: [PesTeam, PesTeam]
  restart: PesRestart | null
  setPiece: PesSetPiece | null
  events: PesEvent[]
  /** 录像：0 = 不录，否则为每秒帧数 */
  recordHz: number
  frameAcc: number
  /** 新指令比赛的转换、实验参数与开放比赛确认状态。 */
  tacticsState?: {
    lastPoss: TeamIndex | null
    params: import('./tactics.ts').TacticsParams
    openPlay: PesOpenPlayState
  }
  /** 结算模型的存档（纯数据）；没接结算为 null */
  contact: unknown
}
