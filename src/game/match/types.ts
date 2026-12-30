import type {
  AutoSubPlan,
  AttrKey,
  Attributes,
  CommentaryEntry,
  DetailedPosition,
  DetailedPositionTable,
  FailureReason,
  FormationId,
  GoalDetail,
  MatchInstruction,
  MatchLogEntry,
  MatchMentality,
  MatchShoutRecord,
  MatchTeamStats,
  Personality,
  Player,
  PlayerMatchStats,
  PlayerShoutState,
  Position,
  RoleId,
  RouteId,
  ScheduledMatchShout,
  SkillId,
  SlotActionPreferences,
  Tactics,
  TraitId,
} from '../types.ts'

import type { StyleImprint } from '../style-imprint.ts'

export type MatchSide = 'home' | 'away'

export type PlayerMotionState = {
  vx: number
  vy: number
  heading: number
}

import type { PlayWindow, RunTrace, Delivery } from './imprint-play.ts'
export type MatchPlayerState = {
  imprintRun?: RunTrace
  id: string
  sourceId: string
  personId?: string
  injuryProneness?: number
  name: string
  country?: string
  age?: number
  number: number
  side: MatchSide
  attrs: Attributes
  positions: Record<Position, number>
  detailedPositions?: DetailedPositionTable
  detailedPosition?: DetailedPosition
  actionPreferences?: SlotActionPreferences
  /** 对手教练的场上加成（属性点，只影响本场比赛的评分；按球员位置解析成实际属性）。 */
  coachBonus?: Partial<Record<AttrKey, number>>
  skills: SkillId[]
  skillTiers?: Partial<Record<SkillId, 'silver' | 'gold' | 'rainbow'>>
  traitId: TraitId
  /** 已装备角色卡携带的培养路线球风烙印（不占技能槽）。 */
  routeId?: RouteId
  styleImprint?: StyleImprint
  foot: 'L' | 'R' | 'B'
  height: number
  role: RoleId
  slotId: string
  position: Position
  x: number
  y: number
  stamina: number
  maxStamina: number
  onPitch: boolean
  injured?: boolean
  cameOff: boolean
  yellowCards: number
  sentOff: boolean
  stats: PlayerMatchStats
  /** 喊话反应沿用旧射前 xG，避免评分统计修正改变进行中的比赛。 */
  shoutXgConceded?: number
  /** 替补上场的球员；专属特性的“替补上场后”看这一项。 */
  subbedOn?: boolean
  /** 锁阵时冻结的满意度执行效应；旧比赛/无低满意度球员时缺省 = 旧行为。 */
  satisfaction?: import('../satisfaction-effects.ts').SatisfactionMatchEffect
  /** “每场一次”的专属特性已经用过。 */
  traitUsed?: boolean
  /** 球员性格（影响场边喊话正负反应）；旧存档可缺省。 */
  personality?: Personality
  /** 当前生效的场边喊话情绪状态（到 expiresAt 自动失效）。 */
  shoutState?: PlayerShoutState
  /** 内部标记：这名球员处于本赛季的教练磨合名单中（见 legend-coach-bond.ts）；随比赛存档序列化。 */
  coachBond?: true
  /** v3 连续仿真的速度/朝向；v2 存档没有这一项。 */
  motion?: PlayerMotionState
}

export type MatchTeamState = {
  derby?: boolean
  side: MatchSide
  id: string
  name: string
  color: string
  accent: string
  formationId: FormationId
  tactics: Tactics
  /** 赛前五项战术基线（供比赛计划恢复赛前阶段使用）。 */
  baseTactics?: Tactics
  mentality?: MatchMentality
  tacticalStyle?: import('../pes/tactics.ts').StyleId
  /** 赛前设定的下场比赛计划。 */
  matchPlan?: import('../pes/match-plan.ts').MatchPlanId
  /** 当前已触发的比赛计划阶段 ID。 */
  activePlanPhase?: string
  /** 当前已触发的自定义比赛计划规则名称（供实时界面与战报展示）。 */
  activeRuleName?: string
  /** FM 式赛前备选战术槽快照（仅在启用自定义比赛计划规则时写入）。 */
  backupTactics?: import('../pes/tactical-plan.ts').BackupTactic[]
  /** FM 式自定义条件比赛计划规则（仅在启用时写入，随回放 initialState 完整序列化）。 */
  matchPlanRules?: import('../pes/tactical-plan.ts').MatchPlanRule[]
  /** 定位球战术（角球/任意球/点球）：只改主罚人与球路选择，不加成成功率。 */
  setPiecePlan?: import('../pes/set-piece-plan.ts').SetPiecePlan
  /** 定位球 v2 方案；缺省时旧 plan 仍生效。 */
  setPieceRoutines?: import('../set-piece-routines.ts').SetPieceRoutines
  /** 赛前主战术基线（供规则解除时完整恢复阵型、自由摆位、职责与偏好球员）。 */
  baseFormationId?: FormationId
  baseCustomPositions?: Record<string, { x: number; y: number }>
  baseSlotPositions?: Partial<Record<string, DetailedPosition>>
  baseSlotPreferences?: Partial<Record<string, SlotActionPreferences>>
  baseSlotRoles?: Record<string, RoleId>
  basePreferredPlayers?: Record<string, string>
  baseMentality?: MatchMentality
  /** 俱乐部战术研究室阶段（1–25），供赛中变阵后实时重算战术执行熟练度。 */
  tacticsStage?: number
  /** 自定义比赛计划运行时状态（冷却、一次性锁定、已执行的联动换人）。 */
  planRuleState?: import('../pes/tactical-plan.ts').MatchPlanRuleRuntimeState
  /** 自定义比赛计划按秒累计的实际体能强度和、采样秒数与加权倍率。 */
  planStaminaMul?: number
  planLoadSum?: number
  planLoadTicks?: number
  planConditionFactor?: number
  /** 是否启用 AI 主教练临场战术调度与智能换人。 */
  aiCoach?: boolean
  /** AI 本场追逐未解锁杯赛/成就上限的目标意图（旧回放缺省不影响）。 */
  aiCeilingChase?: import('../types.ts').AICeilingChase
  /** AI 主教练当前生效的临场战术阶段 ID。 */
  aiCoachPhase?: string
  /** 赛前战术指令基线（供临场心态叠加与回切恢复使用）。 */
  baseInstructions?: import('../pes/tactics.ts').TacticalInstructionsV2
  /** 当前生效的战术指令。 */
  instructions?: import('../pes/tactics.ts').TacticalInstructionsV2
  /** 全队战术执行熟练度 0–1（含首发年龄结构影响）。 */
  familiarity?: number
  /** 不含年龄修正的球队基础战术熟练度 0–1，用于比赛内按球员个体年龄派生执行度。 */
  baseFamiliarity?: number
  /** 主队球场阶段（1–25）；仅主队生效，提供微弱主场氛围加成，缺省为 0 以兼容旧回放与中立赛。 */
  stadiumStage?: number
  /** 俱乐部全天候训练基地阶段（1–25）；减免恶劣场地/天气/强风惩罚，缺省为 0 以兼容旧回放。 */
  weatherStage?: number
  /** 是否在己方正式赛主场作战（联赛/杯赛主队为 true），启用 LV4+ 主场专属环境适应加深。 */
  weatherHomeAdvantage?: boolean
  /** S6 绿茵专项训练综合体各位置馆等级（0–20），仅影响比赛内核非属性微调。 */
  positionComplex?: Partial<Record<import('../types.ts').PositionFacilityId, number>>
  players: MatchPlayerState[]
  bench: MatchPlayerState[]
  autoSubs?: AutoSubPlan
  /** 开球时冻结的传奇教练俱乐部，旧回放没有此字段。 */
  legendCoachClubId?: string
  /** Away execution bonus. */
  awayComposureBonus?: number
  /** Injury risk multiplier. */
  injuryRiskMultiplier?: number
  /** Recovery time multiplier. */
  injuryDurationMultiplier?: number
  /** 是否开启离线/未观赛自动喊话兜底。 */
  autoShout?: boolean
  /** 本场已使用的喊话次数。 */
  shoutsUsed?: number
  /** 下次可喊话的比赛逻辑时钟（秒）。 */
  shoutCooldownUntil?: number
  /** 本场喊话与助教反馈记录。 */
  shoutHistory?: MatchShoutRecord[]
  subsUsed: number
  chemistry?: Record<string, number>
  chemistryBonds?: Record<string, import('../types.ts').PairChemistryBond>
  chemistryLocks?: Record<string, string[]>
  /** 1 = 启用按职责小类随机的百分比羁绊（每人最多 3 条，移除旧全属性 +4%）；缺省 = 旧版回放兼容。 */
  chemistryBondVersion?: 1
}

export type PitchPoint = { x: number; y: number }

export type BallState = {
  imprintWindow?: PlayWindow
  secondContact?: true
  rebound?: { shooter: string; side: MatchSide; at: number }
  x: number
  y: number
  ownerId: string | null
  justReceived: boolean
  /** 该次活球地滚球接球窗口，绑定此球权序列与接应者本人。 */
  halfTurnReception?: { playerId: string; receivedAt: number }
}

/** 单步结束后的视觉轨迹；不影响球权/结算，旧存档可缺省。 */
export type BallMotion = {
  step: number
  kind: 'pass' | 'shot' | 'dribble' | 'loose'
  from: { x: number; y: number }
  /** 同一步传中接头球时，先到接球点再飞向球门。 */
  via?: { x: number; y: number }
  to: { x: number; y: number }
}

export type SetPieceType = 'kickoff' | 'throw_in' | 'goal_kick' | 'corner' | 'free_kick' | 'penalty'

/** 纯视觉的位置快照，不含球员属性、日志或未来状态。 */
export type MatchPlaybackPose = {
  clock: number
  ball: BallState
  players: { id: string; x: number; y: number }[]
}

export type MatchPlaybackFrame = {
  step: number
  /** v3 每 0.2 秒一帧，同一步会有多帧；用 seq 去重和排序。 */
  seq?: number
  /** v3 权威子帧：球和球员按 from→to 直接插值，不再套用动作级出脚时间线。 */
  substep?: boolean
  from: MatchPlaybackPose
  to: MatchPlaybackPose
  motion?: BallMotion
  restart?: SetPieceType
  goal?: boolean
}

export type MatchActionChoice = {
  kind: 'pass' | 'dribble' | 'shoot' | 'clear'
  type?: 'short' | 'long' | 'through' | 'cross'
  targetId?: string
  point: PitchPoint
  label: string
  estimatedP: number
  successValue: number
  failureValue: number
  estimatedTime: number
  chanceType?: string
}

export type MatchBallFlight = {
  /** 半场结束时球仍在途中。 */
  truncated?: true
  kind: 'pass' | 'shot' | 'loose'
  from: PitchPoint
  via?: PitchPoint
  to: PitchPoint
  startedAt: number
  endsAt: number
}

/**
 * v3 的一个动作：选好动作后先连续跑位，release 时出球，resolve 时只裁决一次。
 * 全部字段都能存档，因此在任意 0.1 秒边界恢复都能继续。
 */
export type MatchActionState = {
  id: number
  kind: 'open' | 'setpiece' | 'loose' | 'foul'
  phase: 'prepare' | 'flight' | 'settle'
  choice?: MatchActionChoice
  startedAt: number
  /** 出脚/出球时刻；dribble 与 loose 等于 resolveAt。 */
  releaseAt: number
  resolveAt: number
  from: PitchPoint
  target: PitchPoint
  /** 定位球/开球类型；开放比赛为空。 */
  restart?: SetPieceType
  setPiece?: { type: SetPieceType; teamSide: MatchSide; x: number; y: number; takerId?: string; mode?: 'pass' | 'shot' | 'cross'; targetId?: string }
  /** 最近一次意图更新里各球员的目标位置。 */
  targets?: Record<string, PitchPoint>
  targetsAt?: number
  /** 当前压迫者（防守方），供逐 tick 体力消耗复用。 */
  presserId?: string
  flight?: MatchBallFlight
  actorId?: string
  receiverId?: string
  /** 出脚时已算好的射门目标（与 resolveShot 的 detailRng 对齐）。 */
  shotTarget?: GoalDetail['target']
  /** 接球者首脚出球时锁定的烙印词条，不用到球时刻回推。 */
  delivery?: Delivery
  runTrace?: RunTrace
  chaseId?: string
  insideShot?: boolean
  shotWindow?: PlayWindow
  halfTurnPassBonus?: number
  oneTouchLink?: true
  /** 选择时的评估摘要，用于赛后失败归因；不影响判定。 */
  decision?: { recognized: number; missed: number; chosenQ: number; bestQ: number }
  /** 出脚前已经知道的结果（点球大战等）；普通动作在 resolveAt 才 roll。 */
  fallback?: boolean
}

export type SetPieceState = {
  type: SetPieceType
  teamSide: MatchSide
  x: number
  y: number
  takerId?: string
  note?: string
}

export type RngState = { state: string; inc: string }

export type MatchFailureAggregate = {
  count: number
  examples: string[]
}

export type MatchSkillAggregate = {
  skillId: SkillId
  playerId: string
  side: MatchSide
  name: string
  conditions: number
  applied: number
}

export type ShootoutState = {
  home: number
  away: number
  attemptsHome: number
  attemptsAway: number
  current: MatchSide
  suddenDeath: boolean
  finished: boolean
}

export type MatchState = {
  seed: number
  rulesVersion?: number
  /** 新比赛门将统计使用射正条件进球概率，旧快照缺省沿用射前 xG。 */
  keeperOnTargetXg?: boolean
  /** 本场主场属性加成系数；旧快照缺省为 1。 */
  homeAtmosphereScale?: number
  /** 综合平衡性更新 v2 开关；旧快照缺省为 false。 */
  rebalanceV2?: boolean
  /** 抽象引擎普通射门基础转化率覆盖；旧快照缺省为原有 0.38。 */
  normalShotGoalBase?: number
  /** 比赛环境（风/场地/天气）；缺省 = 标准晴夜草皮，所有修正为中性。 */
  environment?: import('./environment.ts').MatchEnvironment
  step: number
  clock: number
  durationSeconds: number
  half: 1 | 2
  phase: 'kickoff' | 'open' | 'setpiece' | 'shootout' | 'finished'
  score: { home: number; away: number }
  teams: [MatchTeamState, MatchTeamState]
  ball: BallState
  ballMotion?: BallMotion
  playbackFrames?: MatchPlaybackFrame[]
  /** v3：0.1 秒基础步计数；step 仍是动作/回合数。 */
  tick?: number
  /** v3：当前正在执行的动作。 */
  action?: MatchActionState | null
  /** v3：帧的单调序号，防止同一步的多帧被去重掉。 */
  playbackSeq?: number
  /** 球队光环/威慑缓存：按 step 失效，必须随存档恢复，否则读档后会在动作中途重算。 */
  teamTraitStep?: number
  teamTraits?: Record<string, number>
  /** v3 运动参数缓存：必须随存档恢复，否则会在动作中途按不同时刻重算 eff()。 */
  motionProfiles?: Record<string, { stamina: number; profile: { maxSpeed: number; acceleration: number; deceleration: number; turnRate: number } }>
  /** 最近一次成功传球：进球助攻要在读档后仍然成立。 */
  recordAssist?: { id: string; name: string; side: MatchSide; step: number }
  /** 最近一次可归属射门机会的传球；只用于高级统计，不改变助攻规则。 */
  recordKeyPass?: { id: string; side: MatchSide; step: number; receiverId?: string; wingDelivery?: true }
  possession: MatchSide | null
  pendingSetPiece: SetPieceState | null
  finished: boolean
  offside?: boolean
  /** 挑战赛：不生成新的伤病。 */
  noInjuries?: boolean
  shootout: ShootoutState | null
  /** 显式启用的新淘汰赛规则；旧比赛缺省不变。 */
  extraTimeVersion?: 1
  /** 记录已进入加时，避免读档后重复开始。 */
  extraTimePlayed?: true
  /** 后台整步引擎的加时半场进度。 */
  extraTimeHalf?: 1 | 2
  /** 新版点球逐球演出存档；胜负仍由同一结算内核决定。 */
  shootoutPlayback?: { start: number; takerId: string; keeperId?: string; goal: boolean; scored: boolean }
  /** 两回合次回合：上一回合比分，已换算成本场主客方向。 */
  shootoutOffset?: { home: number; away: number }
  log: MatchLogEntry[]
  commentary?: CommentaryEntry[]
  stats: { home: MatchTeamStats; away: MatchTeamStats }
  failures: Record<FailureReason, MatchFailureAggregate>
  playerFailures: Record<string, Partial<Record<FailureReason, number>>>
  skillStats: MatchSkillAggregate[]
  decisionStats: { recognized: number; missed: number; choices: Record<string, number>; missedChances?: number; missedChanceExamples?: string[] }
  instructions: MatchInstruction[]
  decisionRng: RngState
  resultRng: RngState
  lastGoalBy: MatchSide | null
  /** 按比赛逻辑时钟安排的联机直播喊话列表，确保服务端重算与双端回放逐帧一致。 */
  scheduledShouts?: ScheduledMatchShout[]
  /** 已触发过的 scheduledShouts ID 列表，防止重复执行。 */
  appliedShoutIds?: string[]
  /** 新引擎（rulesVersion 4）的物理比赛存档；现有引擎没有这一项。 */
  pes?: unknown
  /** S8 绿茵变异大乱斗元信息（大球门/小场/双倍绝杀时刻）。 */
  brawlMeta?: import('../types.ts').MatchBrawlMeta
}

export type MatchTeamInput = {
  id: string
  name: string
  color: string
  accent: string
  formationId: FormationId
  tactics: Tactics
  tacticalStyle?: import('../pes/tactics.ts').StyleId
  /** 下场比赛计划（给了且非 standard 时随比赛时间和比分自动触发战术阶段）。 */
  matchPlan?: import('../pes/match-plan.ts').MatchPlanId
  /** FM 式备选战术槽与自定义条件比赛计划规则（仅启用时传入）。 */
  backupTactics?: import('../pes/tactical-plan.ts').BackupTactic[]
  matchPlanRules?: import('../pes/tactical-plan.ts').MatchPlanRule[]
  /** 定位球战术（角球/任意球/点球）：只改主罚人与球路选择，不加成成功率。 */
  setPiecePlan?: import('../pes/set-piece-plan.ts').SetPiecePlan
  /** 定位球 v2 方案；缺省时旧 plan 仍生效。 */
  setPieceRoutines?: import('../set-piece-routines.ts').SetPieceRoutines
  /** 赛前主战术自定义摆位与战术室阶段（供赛中变阵回切与熟练度实时重算）。 */
  baseCustomPositions?: Record<string, { x: number; y: number }>
  tacticsStage?: number
  /** 十二项战术指令（docs/fm-tactical-styles-and-instructions.md）：给了才走新战术引擎分支。 */
  instructions?: import('../pes/tactics.ts').TacticalInstructionsV2
  /** 巅峰之旅 221 关起的对手教练场上加成（属性点，只影响本场比赛）。 */
  coachBonus?: import('../data/peak-coach.ts').PeakCoachBonus
  /** 全队战术熟练度 0–1（缺省 1）。只在新指令下生效。 */
  familiarity?: number
  /** 不含年龄修正的球队基础战术熟练度 0–1（可选）。 */
  baseFamiliarity?: number
  /** 主队球场阶段（1–25）；仅主队生效，提供微弱主场氛围加成。 */
  stadiumStage?: number
  /** 俱乐部全天候训练基地阶段（1–25）；减免恶劣场地/天气/强风惩罚。 */
  weatherStage?: number
  /** 是否在己方正式赛主场作战（联赛/杯赛主队为 true），启用 LV4+ 主场专属环境适应加深。 */
  weatherHomeAdvantage?: boolean
  /** S6 绿茵专项训练综合体各位置馆等级（0–20）。 */
  positionComplex?: Partial<Record<import('../types.ts').PositionFacilityId, number>>
  /** 是否启用 AI 主教练临场战术调度与智能换人。 */
  aiCoach?: boolean
  /** AI 本场追逐未解锁杯赛/成就上限的目标意图。 */
  aiCeilingChase?: import('../types.ts').AICeilingChase
  autoShout?: boolean
  legendCoachClubId?: string
  /** 内部机制：本赛季教练磨合名单里的球员 id（见 legend-coach-bond.ts）；不给则不生效。 */
  coachBondIds?: readonly string[]
  autoSubs?: AutoSubPlan
  chemistry?: Record<string, number>
  chemistryBonds?: Record<string, import('../types.ts').PairChemistryBond>
  chemistryLocks?: Record<string, string[]>
  chemistryBondVersion?: 1
  slotPreferences?: Partial<Record<string, SlotActionPreferences>>
  /** 锁阵时冻结的满意度效应；键为球员 id。 */
  satisfactionEffects?: Readonly<Record<string, import('../satisfaction-effects.ts').SatisfactionMatchEffect>>
  /** Away execution bonus. */
  awayComposureBonus?: number
  /** Injury risk multiplier. */
  injuryRiskMultiplier?: number
  /** Recovery time multiplier. */
  injuryDurationMultiplier?: number
  starters: { player: Player; role: RoleId; slotId: string }[]
  bench: Player[]
}

export type MatchEngineOptions = {
  seed: number
  home: MatchTeamInput
  away: MatchTeamInput
  knockout: boolean
  shootoutOffset?: { home: number; away: number }
  /** 新比赛显式启用加时规则；旧快照缺省仍为直接点球。 */
  extraTimeVersion?: 1
  durationSeconds?: number
  offside?: boolean
  /** 挑战赛：不生成新的伤病。 */
  noInjuries?: boolean
  /** 2 只用于回归对照；默认使用当前规则版本。 */
  rulesVersion?: number
  /** 比赛环境（风/场地/天气）；缺省 = 标准晴夜草皮，行为与旧比赛一致。 */
  environment?: import('./environment.ts').MatchEnvironment
  /** S8 绿茵变异大乱斗：可选自定义场地规格与物理规则覆盖。 */
  pitchSpec?: import('../pes/spec.ts').PitchSpec
  pesRules?: Partial<import('../pes/spec.ts').PesRules>
  brawlMeta?: import('../types.ts').MatchBrawlMeta
}

export type StepResult = {
  state: MatchState
  entry: MatchLogEntry | null
  finished: boolean
}

export type MatchEventContext = {
  attr?: AttrKey
  inBox?: boolean
  wide?: boolean
  crossing?: boolean
  aerial?: boolean
  passing?: boolean
  longRange?: boolean
  pressured?: boolean
  ownHalf?: boolean
  finalThird?: boolean
  oneOnOne?: boolean
  penalty?: boolean
}
