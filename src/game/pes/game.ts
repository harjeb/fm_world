/**
 * 新比赛引擎的对外入口（docs/pes2d-migration-plan.md 阶段 3）：
 * 给两支 `MatchTeamInput`（和现有 `MatchEngine` 同一种输入），建好物理比赛 + 结算模型，跑完整场，
 * 并给出和现有引擎同一种类型的结果状态（`MatchState`：比分、球员和球队统计、技能计数、伤病记录）。
 *
 * 物理比赛（pes2d）负责球员怎么跑、球怎么飞；每个接触点的成败由现有引擎的概率模型按真实属性裁决（`PesSettlement`）。
 * 新淘汰赛在 90 分钟战平时续踢加时；点球动画只表现结算内核决定的每脚结果。
 */
import { ROLES, isRoleValidForPitchPosition } from '../data/roles.ts'
import { effectiveSlotPreferences } from '../action-preferences.ts'
import { effectivePlayerFamiliarity, isHighIntensityTactics } from '../age-profile.ts'
import { MAX_SUBS, customPitchPositionFor, customSpotFor } from '../squad.ts'
import { MATCH_MENTALITY_LABELS, MATCH_TACTICS, executeTeamAutoSubs, validateLiveAutoSubPlan } from '../match/management.ts'
import { evaluateAICoachTactics, executeAICoachSubs } from '../ai-tactics.ts'
import { inBox, progressOf, wideZone } from '../match/pitch.ts'
import { opponentSide, PITCH_LENGTH, PITCH_WIDTH } from '../match/team.ts'
import { LOGIC_MATCH_SECONDS } from '../match/time.ts'
import { needsShootout } from '../match/knockout.ts'
import type { AutoSubPlan, MatchMentality, MatchShoutRecord, ScheduledMatchShout, ShoutKind, Tactics } from '../types.ts'
import type { MatchPlayerState, MatchSide, MatchState, MatchTeamInput, MatchTeamState } from '../match/types.ts'
import {
  evaluateShoutReactions,
  isShoutKind,
  normalizeScheduledShouts,
  pickAutoShout,
  reservesManualShout,
  resolveShoutTarget,
  shoutCooldownSeconds,
  shoutStatusOf,
} from '../match/shouts.ts'
import { DEFAULT_ABILITY_CALIBRATION, MotionRatings, type AbilityCalibration } from './ability.ts'
import { pesBalanceTuning } from './balance-tuning.ts'
import { formationRows } from './formation.ts'
import { PesSettlement, type PesSettlementJSON } from './settle.ts'
import { evaluateMatchPlan } from './match-plan.ts'
import {
  accumulatePlanLoad,
  computeFormationReassignment,
  computeLiveBaseFamiliarity,
  derivePlanIntensity,
  evaluateCustomMatchPlanRules,
  pickLinkedSubPair,
  resolveCustomRuleAction,
} from './tactical-plan.ts'
import { DEFAULT_PARAMS, applyMentalityOverlay, cloneInstructions, instructionsFromLegacyTactics, legacyTacticsFromInstructions } from './tactics.ts'
import type { TacticalInstructionsV2, TacticsParams } from './tactics.ts'
import { effectivePenaltyPlan, orderShootoutWithPlan } from './set-piece-plan.ts'
import { PesMatch, type PesTeamInit } from './sim.ts'
import { GAME_RULES, makeGamePitch, type PesEvent, type PesMatchSnapshot, type PesRules, type PesTactics, type PitchSpec } from './spec.ts'

/** opt-in 平衡版本 → 运动层标定；未启用时返回原标定对象，`abilityOf` 逐位不变。 */
function abilityCalibration(version: PesRules['pesBalanceVersion']): AbilityCalibration {
  const tuning = pesBalanceTuning(version)
  if (!tuning) return DEFAULT_ABILITY_CALIBRATION
  return {
    ...DEFAULT_ABILITY_CALIBRATION,
    softCapFrom: tuning.ability.from,
    softCapSlopeMul: tuning.ability.slopeMul,
  }
}

function motionAbilities(player: MatchPlayerState, ratings: MotionRatings) {
  return ratings.abilities(player, {
    wide: wideZone(player),
    finalThird: progressOf(player.side, player.x) > 0.65,
    inBox: inBox(player.side, player),
  })
}

function refreshMotionAbilities(m: PesMatch, settlement: PesSettlement, calib: AbilityCalibration = DEFAULT_ABILITY_CALIBRATION): void {
  const g = settlement.game
  // Time/score/roster can change without a contact (and hence without a new g.step).
  delete g.teamTraitStep
  const ratings = new MotionRatings(() => g, () => g.durationSeconds, calib)
  const flip = m.teams[0].dir < 0 ? -1 : 1
  for (const team of m.teams) for (const q of team.players) {
    const player = settlement.gamePlayer(q.pid)
    q.ab = motionAbilities({
      ...player,
      x: (q.pos.x * flip + m.spec.HL) * PITCH_LENGTH / m.spec.L,
      y: (q.pos.y * flip + m.spec.HW) * PITCH_WIDTH / m.spec.W,
      stamina: q.stamina * player.maxStamina,
    }, ratings)
  }
}

/** Observe injury events after settlement has marked every card of the same person. */
class MotionSettlement extends PesSettlement {
  constructor(source: ConstructorParameters<typeof PesSettlement>[0], readonly abilityCalibration: AbilityCalibration = DEFAULT_ABILITY_CALIBRATION) {
    super(source)
  }

  override onEvent(m: PesMatch, e: PesEvent): void {
    super.onEvent(m, e)
    if (e.type === 'injury') refreshMotionAbilities(m, this, this.abilityCalibration)
  }
}

type ShootoutOutcome = 'goal' | 'save' | 'post' | 'wide'

interface ShootoutShotSpec {
  outcome: ShootoutOutcome
  direction: 1 | -1
  targetY: number
  loft: number
  keeperDiveY: number
  keeperDiveDir: 1 | -1
}

/**
 * 纯确定性地把结算内核决定的 goal/miss 映射为真实 2D 点球演出参数
 * （角落、高度、门将扑救方向与扑出/中柱/偏出分类），不额外消费比赛 RNG。
 */
function shootoutShotSpec(
  goal: boolean,
  index: number,
  takerId: string,
  hasKeeper: boolean,
  goalHalf: number,
): ShootoutShotSpec {
  let idHash = 0
  for (let i = 0; i < takerId.length; i++) idHash = (idHash * 31 + takerId.charCodeAt(i)) & 0x7fff
  const mix = (index * 7 + idHash) & 0x7fff
  const direction: 1 | -1 = (mix & 1) === 0 ? 1 : -1
  const variant = (mix >> 1) % 3
  if (goal) {
    const cornerRatio = variant === 0 ? 0.56 : variant === 1 ? 0.72 : 0.84
    const targetY = direction * goalHalf * cornerRatio
    const loft = variant === 0 ? 0.48 : variant === 1 ? 1.25 : 2.05
    const wrongWay = (mix % 3) !== 0
    const keeperDiveDir: 1 | -1 = wrongWay ? (-direction as 1 | -1) : direction
    const keeperDiveY = wrongWay
      ? keeperDiveDir * goalHalf * 0.64
      : keeperDiveDir * Math.max(1.05, Math.abs(targetY) - 1.25)
    return { outcome: 'goal', direction, targetY, loft, keeperDiveY, keeperDiveDir }
  }
  const missSlot = (index + (idHash % 3)) % 5
  const outcome: ShootoutOutcome = !hasKeeper
    ? (missSlot % 2 === 0 ? 'post' : 'wide')
    : missSlot < 3 ? 'save' : missSlot === 3 ? 'post' : 'wide'
  if (outcome === 'save') {
    const targetY = direction * goalHalf * (variant === 0 ? 0.42 : variant === 1 ? 0.58 : 0.72)
    const loft = variant === 0 ? 0.45 : variant === 1 ? 1.05 : 1.55
    return { outcome, direction, targetY, loft, keeperDiveY: targetY, keeperDiveDir: direction }
  }
  if (outcome === 'post') {
    const targetY = direction * goalHalf
    const loft = variant === 0 ? 0.65 : variant === 1 ? 1.35 : 1.95
    const keeperDiveDir: 1 | -1 = (mix % 2 === 0 ? -direction : direction) as 1 | -1
    const keeperDiveY = keeperDiveDir * goalHalf * 0.62
    return { outcome, direction, targetY, loft, keeperDiveY, keeperDiveDir }
  }
  const targetY = direction * (goalHalf + 1.35 + variant * 0.22)
  const loft = variant === 0 ? 0.9 : variant === 1 ? 1.65 : 2.3
  const keeperDiveDir: 1 | -1 = (mix % 2 === 0 ? direction : -direction) as 1 | -1
  const keeperDiveY = keeperDiveDir * goalHalf * 0.6
  return { outcome, direction, targetY, loft, keeperDiveY, keeperDiveDir }
}

/**
 * 我们的 5 个战术枚举 → pes2d 滑杆（计划 5.1）。
 *
 * 给了首版九项 `instructions` 时走新分支：旧滑杆固定在中性基底（width / direct / press = 0.5），
 * 方向、宽度、逼抢线、频率、攻防转换由新指令独立驱动，避免同一战术叠加两遍（文档 4.1）。
 * 旧配置（没有 instructions）继续走原来的映射，v4 行为不变。
 */
export function tacticsOf(
  tactics: Tactics,
  instructions?: TacticalInstructionsV2,
  overrides?: { aggression?: number; staminaMul?: number },
): PesTactics {
  if (instructions) {
    return {
      width: 0.5,
      direct: 0.5,
      press: 0.5,
      aggression: overrides?.aggression ?? 0.5,
      ...(overrides?.staminaMul !== undefined ? { staminaMul: overrides.staminaMul } : {}),
      tempo: DEFAULT_PARAMS.tempoValue[instructions.possession.tempo],
      line: DEFAULT_PARAMS.lineValue[instructions.defense.line],
      instructions,
    }
  }
  const press = { low: 0.25, mid: 0.5, high: 0.8 }[tactics.press]
  return {
    width: { middle: 0.3, balanced: 0.5, wing: 0.75 }[tactics.attack],
    direct: { short: 0.2, mixed: 0.5, direct: 0.85 }[tactics.passing],
    tempo: { slow: 0.25, normal: 0.5, fast: 0.8 }[tactics.tempo],
    line: { low: 0.2, mid: 0.5, high: 0.8 }[tactics.line],
    press,
    aggression: overrides?.aggression ?? (0.35 + 0.3 * press),
    ...(overrides?.staminaMul !== undefined ? { staminaMul: overrides.staminaMul } : {}),
  }
}

export interface PesGameOptions {
  seed: number
  home: MatchTeamInput
  away: MatchTeamInput
  /** 决胜场；新规则先加时，旧快照直接点球。 */
  knockout?: boolean
  shootoutOffset?: { home: number; away: number }
  /** 显式启用加时；旧版快照保持直接点球。 */
  extraTimeVersion?: 1
  /** 整场模拟时长 D（秒），默认 900（15 个足球分钟，显示为 90 分钟） */
  durationSeconds?: number
  /** 越位规则，默认不开（和现有引擎一致） */
  offside?: boolean
  /** 赛前伤病、当前时间 */
  injuries?: Parameters<typeof import('../injury.ts').prepareMatchInjuries>[1]
  /** 挑战赛：不生成新的伤病。 */
  noInjuries?: boolean
  /** 比赛环境（风/场地/天气）；缺省 = 标准晴夜草皮。 */
  environment?: import('../match/environment.ts').MatchEnvironment
  now?: number
  recordHz?: number
  /** 覆盖默认的 GAME_RULES */
  rules?: Partial<PesRules>
  /** 场地；默认 11 人制的游戏场地（makeGamePitch） */
  spec?: PitchSpec
  /** 战术实验埋点（只观察，不改行为） */
  metrics?: boolean
  /** 覆盖首版九项的实验参数 */
  tacticsParams?: Partial<TacticsParams>
  /** PES 平衡性校准版本（opt-in）；缺省 = 正式默认行为。 */
  pesBalanceVersion?: PesRules['pesBalanceVersion']
}

function playerFamiliarityForTeam(
  team: MatchTeamState,
  input: MatchTeamInput | undefined,
  player: MatchPlayerState,
  simV2: boolean,
): number {
  const base = team.baseFamiliarity ?? input?.baseFamiliarity
  if (!simV2 || base === undefined) return team.familiarity ?? input?.familiarity ?? 1
  const highIntensity = isHighIntensityTactics(team.tactics, team.instructions)
  return effectivePlayerFamiliarity(base, player.age, player.position === 'GK', highIntensity)
}

function refreshPlayerFamiliarities(match: PesMatch, settlement: PesSettlement): void {
  if (!match.rules.simV2) return
  const game = settlement.game
  for (let idx = 0; idx < match.teams.length; idx++) {
    const team = game.teams[idx]
    const physTeam = match.teams[idx]
    if (!team || !physTeam || team.baseFamiliarity === undefined) continue
    const highIntensity = isHighIntensityTactics(team.tactics, team.instructions)
    const base = team.baseFamiliarity
    for (const q of physTeam.players) {
      const player = settlement.gamePlayer(q.pid)
      if (!player || player.age === undefined) continue
      q.familiarity = effectivePlayerFamiliarity(base, player.age, player.position === 'GK', highIntensity)
    }
  }
}

/** 交给物理比赛的最终行动偏好：职责默认档位 + 玩家槽位覆盖，按职责硬约束裁剪。 */
function enginePrefs(player: MatchPlayerState): { prefs?: import('../types.ts').SlotActionPreferences } {
  const prefs = effectiveSlotPreferences(player.role, player.actionPreferences, player.position === 'GK')
  return prefs ? { prefs } : {}
}

function pesTeam(input: MatchTeamInput, team: MatchTeamState, ratings: MotionRatings, simV2: boolean): PesTeamInit {
  const custom: Record<string, { x: number; y: number }> = {}
  const slotPositions: Partial<Record<string, import('../types.ts').PitchPosition>> = {}
  for (const starter of input.starters) {
    const spot = customSpotFor(starter.player)
    if (spot) custom[starter.slotId] = spot
    const posOverride = customPitchPositionFor(starter.player)
    if (posOverride) slotPositions[starter.slotId] = posOverride
  }
  const rows = formationRows(input.formationId, custom, Object.keys(slotPositions).length ? slotPositions : undefined)
  return {
    tactics: tacticsOf(team.tactics, team.instructions),
    ...(team.setPiecePlan ? { setPiecePlan: structuredClone(team.setPiecePlan) } : {}),
    ...(team.setPieceRoutines ? { setPieceRoutines: structuredClone(team.setPieceRoutines) } : {}),
    ...(typeof team.weatherStage === 'number' && team.weatherStage > 0 ? { weatherStage: team.weatherStage } : {}),
    ...(team.weatherHomeAdvantage ? { weatherHomeAdvantage: true } : {}),
    ...(team.positionComplex && Object.keys(team.positionComplex).length ? { positionComplex: { ...team.positionComplex } } : {}),
    players: rows.map((row) => {
      const player = team.players.find((item) => item.slotId === row.slotId)
      if (!player) throw new Error(`阵容缺少位置 ${row.slotId}`)
      return {
        name: player.name,
        role: row.role,
        nx: row.nx,
        ny: row.ny,
        line: row.line,
        abilities: motionAbilities(player, ratings),
        num: player.number,
        stamina: player.stamina / Math.max(1, player.maxStamina),
        ref: player.id,
        familiarity: playerFamiliarityForTeam(team, input, player, simV2),
        ...(player.satisfaction ? { satisfaction: { ...player.satisfaction } } : {}),
        ...enginePrefs(player),
      }
    }),
  }
}

export class PesGame {
  readonly match: PesMatch
  readonly settlement: PesSettlement
  /** 运动层标定：opt-in 平衡版本带软上限，缺省为原标定。 */
  readonly abilityCalibration: AbilityCalibration

  constructor(source: PesGameOptions | { snapshot: PesMatchSnapshot }) {
    if ('snapshot' in source) {
      // 读档：平衡版本随 `rules`（存档自带）恢复，续跑与不中断逐位一致。
      this.abilityCalibration = abilityCalibration(source.snapshot.rules.pesBalanceVersion)
      this.settlement = new MotionSettlement(source.snapshot.contact as PesSettlementJSON, this.abilityCalibration)
      this.match = PesMatch.restore(source.snapshot, { contact: this.settlement })
      return
    }
    const duration = source.durationSeconds ?? LOGIC_MATCH_SECONDS
    const rules = {
      ...GAME_RULES,
      offside: source.offside ?? false,
      ...source.rules,
      ...(source.pesBalanceVersion !== undefined ? { pesBalanceVersion: source.pesBalanceVersion } : {}),
    }
    this.abilityCalibration = abilityCalibration(rules.pesBalanceVersion)
    this.settlement = new MotionSettlement({
      seed: source.seed,
      home: source.home,
      away: source.away,
      knockout: source.knockout ?? false,
      durationSeconds: duration,
      offside: source.offside ?? false,
      injuries: source.injuries,
      noInjuries: source.noInjuries,
      now: source.now,
    }, this.abilityCalibration)
    const game = this.settlement.game
    if (rules.homeAtmosphereScale !== undefined) game.homeAtmosphereScale = rules.homeAtmosphereScale
    if (rules.rebalanceV2) game.rebalanceV2 = true
    if (source.environment) {
      game.environment = structuredClone(source.environment)
    }
    if (source.shootoutOffset) game.shootoutOffset = { ...source.shootoutOffset }
    if (source.knockout && source.extraTimeVersion === 1) game.extraTimeVersion = 1
    const ratings = new MotionRatings(() => game, () => game.durationSeconds, this.abilityCalibration)
    const simV2 = !!rules.simV2
    this.match = new PesMatch({
      spec: source.spec ?? makeGamePitch(duration),
      ...(source.environment ? { environment: source.environment } : {}),
      seed: source.seed,
      home: pesTeam(source.home, game.teams[0], ratings, simV2),
      away: pesTeam(source.away, game.teams[1], ratings, simV2),
      recordHz: source.recordHz,
      rules,
      contact: this.settlement,
      metrics: source.metrics,
      tacticsParams: source.tacticsParams,
    })
    // Kickoff placement may differ from the lineup's nominal coordinates.
    refreshMotionAbilities(this.match, this.settlement, this.abilityCalibration)
    this.settlement.markStarters(this.match)
    this.settlement.note('kickoff', 'none', `${game.teams[0].name} 对 ${game.teams[1].name}，比赛开始。`, {}, 0)
    if (this.applyMatchPlans(true)) refreshMotionAbilities(this.match, this.settlement, this.abilityCalibration)
  }

  static restore(snapshot: PesMatchSnapshot): PesGame {
    return new PesGame({ snapshot })
  }

  /** 完整存档（纯数据，可直接 JSON.stringify）。 */
  serialize(): PesMatchSnapshot {
    return this.match.serialize()
  }

  /** 游戏层的比赛状态（比分、统计、技能计数、伤病记录……），和现有引擎同一种类型。 */
  get state(): MatchState {
    return this.settlement.game
  }

  get finished(): boolean {
    return this.state.finished
  }

  step(): void {
    const m = this.match
    if (this.state.extraTimeVersion === 1 && this.state.phase === 'shootout' && !this.state.finished) {
      this.stepAnimatedShootout()
      return
    }
    if (m.phase === 'end') return
    const second = Math.floor(m.time)
    m.step()
    const g = this.state
    g.clock = m.time
    g.half = m.half
    // 每个模拟秒：自动换人、同步游戏层物理量、刷新运动能力的时钟 / 比分 / 空间上下文。
    // 用“这一步跨过了整数秒”判断，不需要额外状态，读档后行为一致
    if (Math.floor(m.time) !== second) {
      this.applyAutoSubs()
      this.syncLive()
      this.applyMatchPlans(false)
      this.applyShouts()
      refreshMotionAbilities(m, this.settlement, this.abilityCalibration)
    }
    if (m.finished) this.afterPlayingTime()
  }

  advance(seconds: number): void {
    const n = Math.max(1, Math.round(seconds / this.match.spec.DT))
    for (let i = 0; i < n; i++) this.step()
  }

  /** 跑到终场（淘汰赛踢平会接着点球大战）。 */
  run(): MatchState {
    while (!this.state.finished) this.step()
    return this.state
  }

  /** 比赛进行中，把物理量同步到游戏层：比分、控球秒数、体力。 */
  private syncLive(): void {
    const g = this.state
    const m = this.match
    g.score.home = m.teams[0].score
    g.score.away = m.teams[1].score
    g.stats.home.possession = m.teams[0].stats.possession
    g.stats.away.possession = m.teams[1].stats.possession
    for (const t of m.teams) {
      for (const q of t.players) {
        const player = this.settlement.gamePlayer(q.pid)
        player.stamina = q.stamina * player.maxStamina
        player.stats.staminaLeft = Math.round(q.stamina * 100)
      }
    }
  }

  private afterPlayingTime(): void {
    const g = this.state
    if (g.finished) return
    if (g.extraTimeVersion === 1 && !g.extraTimePlayed && needsShootout(this.settlement.knockout, g.score, g.shootoutOffset)) {
      g.extraTimePlayed = true
      this.settlement.clearPeriodActions(this.match)
      this.settlement.note('half', 'none', g.shootoutOffset ? '两回合总比分战平，进入加时赛（不计客场进球）。' : '常规时间结束，双方战平，进入加时赛。', {}, this.match.time)
      this.match.startExtraTime()
      refreshMotionAbilities(this.match, this.settlement, this.abilityCalibration)
      return
    }
    this.settlement.finalize(this.match)
    if (needsShootout(this.settlement.knockout, g.score, g.shootoutOffset)) {
      this.settlement.note(g.extraTimePlayed ? 'half' : 'info', 'none', g.extraTimePlayed ? '加时赛结束，双方仍然战平，进入点球大战。' : g.shootoutOffset ? '两回合总比分战平，进入点球大战（不计客场进球）。' : '常规时间结束，双方战平，比赛进入点球大战。', {}, this.match.time)
      if (g.extraTimeVersion === 1) {
        this.startAnimatedShootout()
        return
      }
      this.shootout()
    }
    this.finishMatch()
  }

  private finishMatch(): void {
    const g = this.state
    this.match.phase = 'end'
    g.finished = true
    g.phase = 'finished'
    g.half = 2
    g.clock = g.extraTimePlayed ? this.match.time : g.durationSeconds
    const shootoutText = g.shootout ? `点球大战 ${g.shootout.home} : ${g.shootout.away}。` : ''
    this.settlement.note('full', 'none', `全场结束。 ${shootoutText}比分 ${g.score.home} : ${g.score.away}。`, {}, g.clock)
  }

  /** 新规则的逐球演出。结果仍使用原结算概率与比赛 RNG，不另掷动画结果。 */
  private startAnimatedShootout(): void {
    const g = this.state
    g.shootout = { home: 0, away: 0, attemptsHome: 0, attemptsAway: 0, current: 'home', suddenDeath: false, finished: false }
    g.phase = 'shootout'
    this.match.phase = 'shootout'
    this.match.restart = null
    this.startAnimatedKick()
  }

  private startAnimatedKick(): void {
    const g = this.state
    const s = g.shootout!
    const team = g.teams[s.current === 'home' ? 0 : 1]
    const opponent = g.teams[s.current === 'home' ? 1 : 0]
    const kernel = this.settlement.settlementKernel
    // 点球大战顺位：教练手工指定的顺序优先，其余按自动顺序补全（不在场的球员自动跳过）。
    const takers = orderShootoutWithPlan(kernel.shootoutOrder(team), effectivePenaltyPlan(team)?.shootoutOrder)
    const ownKeeper = kernel.teamGoalkeeper(team)
    if (ownKeeper) takers.push(ownKeeper)
    const taker = takers[(s.current === 'home' ? s.attemptsHome : s.attemptsAway) % takers.length]
    const keeper = kernel.teamGoalkeeper(opponent)
    if (!taker) {
      s.finished = true
      this.finishMatch()
      return
    }
    const odds = kernel.shootoutKickOdds(taker, keeper)
    const goal = this.match.rng.float() < odds
    g.shootoutPlayback = { start: this.match.time, takerId: taker.id, ...(keeper ? { keeperId: keeper.id } : {}), goal, scored: false }
    const P = this.match.spec
    const startIndex = s.attemptsHome + s.attemptsAway
    const spec = shootoutShotSpec(goal, startIndex, taker.id, !!keeper, P.GOAL_HALF)
    for (const t of this.match.teams) for (const p of t.players) {
      p.pos.x = (p.ti === 0 ? -1 : 1) * 3
      p.pos.y = (p.slot - 5) * 1.4
      p.vel.x = p.vel.y = 0
    }
    const takerPid = this.settlement.pidFor(taker.id)
    const keeperPid = keeper ? this.settlement.pidFor(keeper.id) : -1
    const physicalTaker = this.match.players[takerPid]
    const physicalKeeper = this.match.players[keeperPid]
    if (physicalTaker) {
      physicalTaker.pos.x = P.HL - 14.4
      physicalTaker.pos.y = -spec.direction * 1.15
      const fdx = (P.HL - 11) - physicalTaker.pos.x
      const fdy = -physicalTaker.pos.y
      const fl = Math.hypot(fdx, fdy) || 1
      physicalTaker.facing = { x: fdx / fl, y: fdy / fl }
    }
    if (physicalKeeper) { physicalKeeper.pos.x = P.HL - 0.55; physicalKeeper.pos.y = 0; physicalKeeper.facing = { x: -1, y: 0 } }
    Object.assign(this.match.ball, { x: P.HL - 11, y: 0, z: 0, vx: 0, vy: 0, vz: 0, owner: -1, frozen: true, meta: null })
  }

  private stepAnimatedShootout(): void {
    const m = this.match
    const g = this.state
    const s = g.shootout!
    const shot = g.shootoutPlayback!
    m.time += m.spec.DT
    g.clock = m.time
    const t = m.time - shot.start
    const taker = m.players[this.settlement.pidFor(shot.takerId)]
    const keeper = shot.keeperId ? m.players[this.settlement.pidFor(shot.keeperId)] : undefined
    // Immutable shot trajectory parameters, including the hold after the score changes.
    const index = s.attemptsHome + s.attemptsAway - Number(shot.scored)
    const spec = shootoutShotSpec(shot.goal, index, shot.takerId, !!keeper, m.spec.GOAL_HALF)
    if (taker) {
      const startX = m.spec.HL - 14.4
      const startY = -spec.direction * 1.15
      const strikeX = m.spec.HL - 11.15
      const strikeY = -spec.direction * 0.1
      const followX = m.spec.HL - 9.95
      const followY = spec.direction * 0.22
      let tx: number
      let ty: number
      if (t < 1.2) {
        const u = Math.max(0, (t - 0.12) / 1.08)
        const ease = u * u * (0.45 + 0.55 * Math.sqrt(u))
        tx = startX + (strikeX - startX) * ease
        ty = startY + (strikeY - startY) * ease
        const fdx = (m.spec.HL - 11) - tx
        const fdy = -ty
        const fl = Math.hypot(fdx, fdy) || 1
        taker.facing = { x: fdx / fl, y: fdy / fl }
      } else {
        const fu = Math.min(1, (t - 1.2) / 0.45)
        const fe = 1 - (1 - fu) * (1 - fu)
        tx = strikeX + (followX - strikeX) * fe
        ty = strikeY + (followY - strikeY) * fe
        const fdx = m.spec.HL - tx
        const fdy = spec.targetY - ty
        const fl = Math.hypot(fdx, fdy) || 1
        taker.facing = { x: fdx / fl, y: fdy / fl }
      }
      taker.vel.x = (tx - taker.pos.x) / m.spec.DT
      taker.vel.y = (ty - taker.pos.y) / m.spec.DT
      taker.pos.x = tx
      taker.pos.y = ty
    }
    if (keeper && t < 1.2) {
      const rampIn = Math.min(1, t / 0.3)
      const settleOut = t > 1.02 ? Math.max(0, (1.2 - t) / 0.18) : 1
      const kx = m.spec.HL - 0.55
      const ky = Math.sin(t * 5.4) * 0.34 * rampIn * settleOut
      keeper.vel.x = (kx - keeper.pos.x) / m.spec.DT
      keeper.vel.y = (ky - keeper.pos.y) / m.spec.DT
      keeper.pos.x = kx
      keeper.pos.y = ky
      keeper.facing = { x: -1, y: 0 }
    }
    if (t >= 1.2) {
      const flight = (t - 1.2) / 0.55
      const impactX = spec.outcome === 'save' ? m.spec.HL - 0.95 : spec.outcome === 'post' ? m.spec.HL - 0.12 : m.spec.HL
      const zImpact = Math.sin(0.78 * Math.PI) * spec.loft
      let x: number
      let y: number
      let z: number
      if (flight <= 1) {
        const p = Math.min(1, flight)
        x = (m.spec.HL - 11) + (impactX - (m.spec.HL - 11)) * p
        y = spec.targetY * p + spec.direction * 0.26 * Math.sin(p * Math.PI)
        z = Math.sin(p * Math.PI * 0.78) * spec.loft
      } else {
        const after = t - 1.75
        const f = Math.min(1, after / 0.9)
        const e = 1 - (1 - f) ** 2.3
        if (spec.outcome === 'goal') {
          const netIn = Math.min(1, after / 0.16)
          const netRebound = Math.max(0, Math.min(1, (after - 0.16) / 0.55))
          x = m.spec.HL + 1.52 * (1 - (1 - netIn) ** 2) - 0.36 * (1 - (1 - netRebound) ** 2)
          y = spec.targetY * (1 - 0.06 * netRebound)
          z = Math.max(0, zImpact * (1 - netIn) + Math.abs(Math.sin(netRebound * Math.PI * 1.5)) * 0.32 * (1 - netRebound))
        } else if (spec.outcome === 'save') {
          x = impactX - 4.35 * e
          y = spec.targetY + spec.direction * 3.15 * e
          z = Math.max(0, zImpact * Math.max(0, 1 - after / 0.22) + Math.abs(Math.sin(f * Math.PI * 1.6)) * 0.78 * (1 - f))
        } else if (spec.outcome === 'post') {
          x = impactX - 3.95 * e
          y = spec.targetY + spec.direction * 3.25 * e
          z = Math.max(0, zImpact * Math.max(0, 1 - after / 0.24) + Math.abs(Math.sin(f * Math.PI * 1.75)) * 1.05 * (1 - f))
        } else {
          x = impactX + 3.05 * e
          y = spec.targetY + spec.direction * 0.85 * e
          z = Math.max(0, zImpact * Math.max(0, 1 - after / 0.32) + Math.abs(Math.sin(f * Math.PI * 1.4)) * 0.45 * (1 - f))
        }
      }
      Object.assign(m.ball, {
        frozen: false,
        vx: (x - m.ball.x) / m.spec.DT,
        vy: (y - m.ball.y) / m.spec.DT,
        x,
        y,
        z,
        meta: { type: 'shot', from: taker?.pid ?? -1 },
      })
      if (keeper) {
        const dp = Math.min(1, Math.max(0, (t - 1.26) / 0.46))
        const de = 1 - (1 - dp) ** 2.35
        const kx = m.spec.HL - 0.55 - 0.52 * Math.sin(dp * Math.PI * 0.72)
        const ky = spec.keeperDiveY * de
        keeper.vel.x = (kx - keeper.pos.x) / m.spec.DT
        keeper.vel.y = (ky - keeper.pos.y) / m.spec.DT
        keeper.pos.x = kx
        keeper.pos.y = ky
        if (dp > 0.05) {
          const dl = Math.hypot(-0.35, spec.keeperDiveDir) || 1
          keeper.facing = { x: -0.35 / dl, y: spec.keeperDiveDir / dl }
        }
      }
    }
    if (!shot.scored && t >= 1.75) {
      shot.scored = true
      if (shot.goal) s[s.current]++
      if (s.current === 'home') s.attemptsHome++
      else s.attemptsAway++
      const team = g.teams[s.current === 'home' ? 0 : 1]
      const player = team.players.find(item => item.id === shot.takerId)
      const outcomePhrase = spec.outcome === 'goal'
        ? '命中！'
        : spec.outcome === 'save'
          ? '被门将扑出！'
          : spec.outcome === 'post'
            ? '击中门柱弹出！'
            : '偏出球门！'
      this.settlement.note(
        'penalty',
        s.current,
        `${team.name} ${player?.name ?? '球员'} 主罚${outcomePhrase}（点球大战 ${s.home} : ${s.away}）`,
        {
          playerId: shot.takerId,
          shootoutKick: {
            goal: shot.goal,
            outcome: spec.outcome,
            targetY: Math.round(spec.targetY * 100) / 100,
          },
        },
        m.time,
      )
      s.suddenDeath = s.attemptsHome >= 5 && s.attemptsAway >= 5
      s.finished = s.suddenDeath
        ? s.attemptsHome === s.attemptsAway && s.home !== s.away
        : s.home > s.away + Math.max(0, 5 - s.attemptsAway) || s.away > s.home + Math.max(0, 5 - s.attemptsHome)
    }
    if (t >= 3.2) {
      if (s.finished) {
        delete g.shootoutPlayback
        this.finishMatch()
      } else {
        s.current = opponentSide(s.current)
        this.startAnimatedKick()
      }
    }
  }

  /* ---------- 旧规则点球大战（纯结算，用于旧快照兼容） ---------- */
  private shootout(): void {
    const g = this.state
    const kernel = this.settlement.settlementKernel
    const state = { home: 0, away: 0, attemptsHome: 0, attemptsAway: 0, current: 'home' as MatchSide, suddenDeath: false, finished: false }
    g.shootout = state
    g.phase = 'shootout'
    while (!state.finished) {
      const side = state.current
      const team = g.teams[side === 'home' ? 0 : 1]
      const opp = g.teams[side === 'home' ? 1 : 0]
      const gk = kernel.teamGoalkeeper(opp)
      const takers = orderShootoutWithPlan(kernel.shootoutOrder(team), effectivePenaltyPlan(team)?.shootoutOrder)
      const index = side === 'home' ? state.attemptsHome : state.attemptsAway
      const taker = takers[index % takers.length]
      if (!taker) {
        state.finished = true
        break
      }
      const p = kernel.shootoutKickOdds(taker, gk)
      const goal = this.match.rng.float() < p
      if (goal) state[side]++
      if (side === 'home') state.attemptsHome++
      else state.attemptsAway++
      this.settlement.note('penalty', side, `${team.name} ${taker.name} 主罚${goal ? '命中' : '罚失'}（点球大战 ${state.home} : ${state.away}）。`, { playerId: taker.id }, g.durationSeconds)
      state.suddenDeath = state.attemptsHome >= 5 && state.attemptsAway >= 5
      const remainingHome = Math.max(0, 5 - state.attemptsHome)
      const remainingAway = Math.max(0, 5 - state.attemptsAway)
      state.finished = state.suddenDeath
        ? state.attemptsHome === state.attemptsAway && state.home !== state.away
        : state.home > state.away + remainingAway || state.away > state.home + remainingHome
      state.current = opponentSide(side)
    }
  }

  /* ---------- 换人 / 战术 ---------- */
  availableBench(side: MatchSide): MatchPlayerState[] {
    return this.state.teams[side === 'home' ? 0 : 1].bench.filter((player) => !player.cameOff && !player.onPitch)
  }

  substitute(outId: string, inId: string, side: MatchSide = 'home', autoReason?: 'injury' | 'timed' | 'stamina' | 'tactical', at?: number): { ok: boolean; error?: string } {
    const g = this.state
    if (g.finished) return { ok: false, error: '比赛已经结束' }
    if (g.phase === 'shootout') return { ok: false, error: '点球大战期间不能调整' }
    const team = g.teams[side === 'home' ? 0 : 1]
    if (team.subsUsed >= MAX_SUBS) return { ok: false, error: `已经用完 ${MAX_SUBS} 次换人` }
    const outIndex = team.players.findIndex((player) => player.id === outId && player.onPitch)
    if (outIndex < 0) return { ok: false, error: '被换下的球员不在场上' }
    const inPlayer = team.bench.find((player) => player.id === inId && !player.cameOff && !player.onPitch)
    if (!inPlayer) return { ok: false, error: '替补球员不可用' }
    const out = team.players[outIndex]
    const outRoleValid = out.detailedPosition
      ? isRoleValidForPitchPosition(out.role, out.detailedPosition, out.position)
      : ROLES[out.role]?.position === out.position
    if (!outRoleValid) return { ok: false, error: '职责与位置不匹配' }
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
      stats: { ...inPlayer.stats, staminaLeft: Math.round(inPlayer.stamina / Math.max(1, inPlayer.maxStamina) * 100) },
    }
    const outgoing: MatchPlayerState = { ...out, onPitch: false, cameOff: true, stats: { ...out.stats, staminaLeft: Math.round((out.stamina / out.maxStamina) * 100) } }
    const outPid = this.settlement.pidFor(out.id)
    // 先改游戏层，再让物理比赛里的位置换人；新球员拿新的 pid
    team.players[outIndex] = incoming
    team.bench = team.bench.filter((player) => player.id !== inId)
    team.bench.push(outgoing)
    team.subsUsed++
    g.instructions.push({ step: g.step, kind: 'sub', side, outId, inId, ...(autoReason ? { autoReason } : {}) })
    this.settlement.unbind(out)
    this.settlement.bind(outPid, outgoing)
    const physical = this.match.substitute(outPid, {
      name: incoming.name,
      abilities: motionAbilities(incoming, new MotionRatings(() => g, () => g.durationSeconds, this.abilityCalibration)),
      stamina: incoming.stamina / Math.max(1, incoming.maxStamina),
      ref: incoming.id,
      num: incoming.number,
      ...(incoming.satisfaction ? { satisfaction: { ...incoming.satisfaction } } : {}),
      ...(team.familiarity !== undefined || (this.match.rules.simV2 && incoming.age !== undefined)
        ? { familiarity: playerFamiliarityForTeam(team, undefined, incoming, !!this.match.rules.simV2) }
        : {}),
    })
    this.settlement.bind(physical.pid, incoming)
    this.settlement.markLeft(outPid, this.match.time)
    this.settlement.markJoined(physical.pid, this.match.time)
    refreshMotionAbilities(this.match, this.settlement, this.abilityCalibration)
    const reason = autoReason ? `自动换人（${{ injury: '受伤', timed: '定时', stamina: '体力', tactical: '战术' }[autoReason]}）` : '换人'
    this.settlement.note('sub', side, `${reason}：${incoming.name} 换下 ${out.name}。`, { playerId: incoming.id }, at ?? this.match.time)
    return { ok: true }
  }

  setTactics(mentality: MatchMentality, side: MatchSide = 'home', at?: number): { ok: boolean; error?: string } {
    const g = this.state
    if (g.finished) return { ok: false, error: '比赛已经结束' }
    if (g.phase === 'shootout') return { ok: false, error: '点球大战期间不能调整' }
    if (mentality !== 'attack' && mentality !== 'balanced' && mentality !== 'defend') return { ok: false, error: '无效的比赛心态' }
    const idx = side === 'home' ? 0 : 1
    const team = g.teams[idx]
    team.mentality = mentality
    if (team.baseInstructions || team.instructions) {
      const base = team.baseInstructions ?? cloneInstructions(team.instructions!)
      team.baseInstructions = base
      const overlaid = applyMentalityOverlay(base, mentality)
      const tactics = legacyTacticsFromInstructions(overlaid)
      team.instructions = overlaid
      team.tactics = { ...tactics }
      this.match.teams[idx].tactics = tacticsOf(tactics, overlaid)
      g.instructions.push({ step: g.step, kind: 'tactic', mentality, tactics: { ...tactics } })
    } else {
      const tactics = MATCH_TACTICS[mentality]
      team.tactics = { ...tactics }
      this.match.teams[idx].tactics = tacticsOf(tactics)
      g.instructions.push({ step: g.step, kind: 'tactic', mentality, tactics: { ...tactics } })
    }
    refreshPlayerFamiliarities(this.match, this.settlement)
    this.settlement.note('tactic', side, `教练调整战术：${MATCH_MENTALITY_LABELS[mentality]}。`, {}, at ?? this.match.time)
    return { ok: true }
  }

  setAutoSubs(plan: AutoSubPlan, side: MatchSide = 'home', at?: number): { ok: boolean; error?: string } {
    const g = this.state
    if (g.finished) return { ok: false, error: '比赛已经结束' }
    if (g.phase === 'shootout') return { ok: false, error: '点球大战期间不能调整' }
    const team = g.teams[side === 'home' ? 0 : 1]
    const errors = validateLiveAutoSubPlan(team, plan)
    if (errors.length) return { ok: false, error: errors[0] }
    team.autoSubs = structuredClone(plan)
    g.instructions.push({ step: g.step, kind: 'auto_subs', side, plan: structuredClone(plan) })
    this.settlement.note('tactic', side, '教练更新了比赛自动换人设置。', {}, at ?? this.match.time)
    return { ok: true }
  }

  /** 安排带逻辑时钟戳的联机直播喊话（合并去重，不重复触发已执行条目）。 */
  scheduleShouts(shouts: ScheduledMatchShout[]): void {
    const g = this.state
    const merged = normalizeScheduledShouts([...(g.scheduledShouts ?? []), ...shouts])
    g.scheduledShouts = merged
  }

  /** 场边情绪喊话：支持全队或单个场上球员，按性格/比分/评分结算有正有负的 FM27 情绪状态。 */
  shout(
    kind: ShoutKind,
    side: MatchSide = 'home',
    targetPlayerId?: string,
    at?: number,
    auto = false,
    scheduledId?: string,
  ): { ok: true; record: MatchShoutRecord } | { ok: false; error: string } {
    const g = this.state
    if (g.finished) return { ok: false, error: '比赛已经结束' }
    if (g.phase === 'shootout') return { ok: false, error: '点球大战期间不能调整' }
    if (!isShoutKind(kind)) return { ok: false, error: '无效的喊话类型' }
    const team = g.teams[side === 'home' ? 0 : 1]
    const clock = at ?? this.match.time
    const status = shoutStatusOf(team, clock, g.durationSeconds, { finished: g.finished })
    if (!status.canShout) return { ok: false, error: status.reason ?? '当前无法喊话' }
    const target = targetPlayerId ? resolveShoutTarget(team, targetPlayerId) : undefined
    if (targetPlayerId && !target) return { ok: false, error: '指定喊话的球员不在场上' }

    const { record, states } = evaluateShoutReactions({
      seed: g.seed,
      clock,
      durationSeconds: g.durationSeconds,
      score: g.score,
      log: g.log,
      side,
      kind,
      team,
      targetPlayerId: target?.id,
      knockout: this.settlement.knockout,
      auto,
    })
    if (auto) record.clock = clock
    if (scheduledId) record.scheduledId = scheduledId
    for (const player of team.players) {
      const next = states.get(player.id)
      if (next) player.shoutState = next
    }
    team.shoutsUsed = (team.shoutsUsed ?? 0) + 1
    team.shoutCooldownUntil = clock + shoutCooldownSeconds(g.durationSeconds)
    ;(team.shoutHistory ??= []).push(record)
    g.instructions.push({
      step: g.step,
      kind: 'shout',
      side,
      shoutKind: kind,
      ...(target ? { targetPlayerId: target.sourceId } : {}),
      ...(auto ? { autoReason: 'auto_shout' } : {}),
    })
    refreshMotionAbilities(this.match, this.settlement, this.abilityCalibration)
    this.settlement.note(
      'shout',
      side,
      record.dugoutFeedback,
      {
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
      },
      clock,
    )
    return { ok: true, record }
  }

  /** 每个模拟秒检查：清理过期情绪、执行已安排的联机喊话、按需触发赛前自动喊话。 */
  private applyShouts(): void {
    const g = this.state
    const clock = this.match.time
    for (const team of g.teams) {
      for (const player of team.players) {
        if (player.shoutState && clock >= player.shoutState.expiresAt) {
          delete player.shoutState
        }
      }
    }
    const schedule = g.scheduledShouts ?? []
    const applied = new Set(g.appliedShoutIds)
    for (const item of schedule) {
      if (item.atClock > Math.floor(clock)) break
      if (applied.has(item.id)) continue
      const team = g.teams[item.side === 'home' ? 0 : 1]
      if (!item.auto || !reservesManualShout(schedule, applied, team, item.atClock, g.durationSeconds)) {
        this.shout(item.kind, item.side, item.targetPlayerId, item.atClock, !!item.auto, item.id)
      }
      applied.add(item.id)
      ;(g.appliedShoutIds ??= []).push(item.id)
    }
    for (const team of g.teams) {
      if (!team.autoShout || reservesManualShout(schedule, applied, team, clock, g.durationSeconds)) continue
      const pick = pickAutoShout({
        team,
        clock,
        durationSeconds: g.durationSeconds,
        score: g.score,
        log: g.log,
      })
      if (pick) this.shout(pick.kind, team.side, pick.targetPlayerId, clock, true)
    }
  }

  /** 按比赛计划或 AI 主教练临场判断，随实时分钟/净胜球自动切换战术阶段。 */
  private applyMatchPlans(isKickoff: boolean): boolean {
    const g = this.state
    const minute = g.durationSeconds > 0 ? (this.match.time / g.durationSeconds) * 90 : 0
    let changed = false
    for (let idx = 0; idx < g.teams.length; idx++) {
      const team = g.teams[idx]
      const myScore = team.side === 'home' ? g.score.home : g.score.away
      const oppScore = team.side === 'home' ? g.score.away : g.score.home
      const scoreDiff = myScore - oppScore
      const hasCustomRules = !!(team.matchPlanRules?.some((r) => r.enabled))
      if (hasCustomRules) {
        const physTeam = this.match.teams[idx]
        const oppPhysTeam = this.match.teams[1 - idx]
        const offsetDiff = g.shootoutOffset
          ? (team.side === 'home' ? g.shootoutOffset.home - g.shootoutOffset.away : g.shootoutOffset.away - g.shootoutOffset.home)
          : 0
        const onPitch = team.players.filter((p) => p.onPitch && !p.sentOff)
        const avgStaminaPct = onPitch.length
          ? onPitch.reduce((sum, p) => sum + (p.stamina / Math.max(1, p.maxStamina)) * 100, 0) / onPitch.length
          : 100
        const evalRes = evaluateCustomMatchPlanRules(
          team.matchPlanRules!,
          {
            minute,
            scoreDiff,
            effectiveDiff: scoreDiff + offsetDiff,
            ownOnPitch: physTeam.players.length,
            oppOnPitch: oppPhysTeam.players.length,
            avgStaminaPct,
            isKickoff,
          },
          team.planRuleState,
        )
        team.planRuleState = evalRes.nextState
        if (evalRes.changed) {
          const rule = evalRes.rule
          const prevFormation = team.formationId
          const resolved = resolveCustomRuleAction(team, rule)
          // 1. 先执行变阵联动换人（共享 5 次换人名额，每条规则整场最多触发 1 次），让替补上场后再统一重排新阵型槽位
          if (
            rule?.action.linkedSub
            && !team.planRuleState.linkedSubRuleIds.includes(rule.id)
            && team.subsUsed < MAX_SUBS
          ) {
            const pair = pickLinkedSubPair(team, rule.action.linkedSub, resolved.targetFormation?.formationId)
            if (pair) {
              const subRes = this.substitute(pair.out.id, pair.incoming.id, team.side, 'tactical')
              if (subRes.ok) {
                team.planRuleState.linkedSubRuleIds.push(rule.id)
              }
            }
          }
          // 2. 如规则指定了目标战术槽（或恢复主战术），动态重排场上所有球员的阵型、站位与职责
          let formationNote = ''
          if (resolved.targetFormation) {
            const currentOnPitch = team.players.filter((p) => p.onPitch && !p.sentOff)
            const { assignments, shapeLabel } = computeFormationReassignment(
              currentOnPitch,
              resolved.targetFormation.formationId,
              resolved.targetFormation.customPositions,
              resolved.targetFormation.slotRoles,
              resolved.targetFormation.preferredPlayers,
              resolved.targetFormation.slotPositions,
            )
            const byId = new Map(currentOnPitch.map((p) => [p.id, p]))
            const targetPrefs = resolved.targetFormation.slotPreferences
            const physUpdates: { pid: number; role: string; nx: number; ny: number; line: number; prefs?: import('../types.ts').SlotActionPreferences | null }[] = []
            for (const a of assignments) {
              const mp = byId.get(a.playerId)
              if (!mp) continue
              mp.slotId = a.slotId
              mp.position = a.position
              mp.detailedPosition = a.detailedPosition
              mp.role = a.role
              const slotPref = targetPrefs?.[a.slotId]
              if (slotPref) mp.actionPreferences = { ...slotPref }
              else delete mp.actionPreferences
              const pid = this.settlement.pidFor(mp.id)
              if (pid >= 0) {
                physUpdates.push({ pid, role: a.pesRole, nx: a.nx, ny: a.ny, line: a.line, prefs: effectiveSlotPreferences(mp.role, mp.actionPreferences, mp.position === 'GK') ?? null })
              }
            }
            team.formationId = resolved.targetFormation.formationId
            if (physUpdates.length) this.match.reconfigureFormation(idx as 0 | 1, physUpdates)
            team.baseFamiliarity = computeLiveBaseFamiliarity(
              currentOnPitch,
              team.formationId,
              resolved.instructions,
              team.tacticsStage ?? 1,
            )
            team.familiarity = team.baseFamiliarity
            if (team.formationId !== prevFormation || physTeam.players.length < 11) {
              formationNote = `，阵型调整为 ${shapeLabel}`
            }
          }
          // 3. 应用心态、十二项指令与物理层战术参数
          team.mentality = resolved.mentality
          team.instructions = resolved.instructions
          team.tactics = { ...resolved.tactics }
          team.activePlanPhase = evalRes.targetKey
          team.activeRuleName = rule ? rule.name : undefined
          this.match.teams[idx].tactics = tacticsOf(team.tactics, team.instructions, {
            aggression: resolved.aggression,
            staminaMul: resolved.staminaMul,
          })
          changed = true
          if (!isKickoff || rule !== null) {
            g.instructions.push({
              step: g.step,
              kind: 'tactic',
              autoReason: 'plan',
              side: team.side,
              mentality: team.mentality,
              tactics: { ...team.tactics },
              formationId: team.formationId,
              ...(rule ? { planRuleName: rule.name } : {}),
            })
            const mentalityLabel = MATCH_MENTALITY_LABELS[resolved.mentality]
            const text = rule
              ? `触发赛前预案「${rule.name}」${formationNote}，心态转为${mentalityLabel}。`
              : `局势变化，恢复主战术${formationNote}（${mentalityLabel}）。`
            this.settlement.note('tactic', team.side, text, {}, this.match.time)
          }
        }
        // 按每个模拟秒累计实际体能强度，供赛后精准加权折算联赛体能消耗
        if (!isKickoff) {
          const curMul = this.match.teams[idx].tactics.staminaMul
            ?? derivePlanIntensity(
              team.mentality ?? 'balanced',
              team.instructions ?? instructionsFromLegacyTactics(team.tactics),
            ).staminaMul
          accumulatePlanLoad(team, curMul, 1)
        }
        continue
      }
      if (team.matchPlan && team.matchPlan !== 'standard') {
        const offsetDiff = g.shootoutOffset
          ? (team.side === 'home' ? g.shootoutOffset.home - g.shootoutOffset.away : g.shootoutOffset.away - g.shootoutOffset.home)
          : 0
        const base = team.baseInstructions ?? instructionsFromLegacyTactics(team.baseTactics ?? team.tactics)
        team.baseInstructions = base
        const phase = evaluateMatchPlan(
          team.matchPlan,
          base,
          { minute, scoreDiff, effectiveDiff: scoreDiff + offsetDiff, knockout: this.settlement.knockout },
          team.baseTactics,
        )
        if (!phase || phase.phaseId === team.activePlanPhase) continue
        team.activePlanPhase = phase.phaseId
        team.instructions = phase.instructions
        team.tactics = { ...phase.tactics }
        this.match.teams[idx].tactics = tacticsOf(team.tactics, team.instructions, {
          aggression: phase.aggression,
          staminaMul: phase.staminaMul,
        })
        changed = true
        if (!isKickoff || phase.phaseId !== 'base') {
          g.instructions.push({
            step: g.step,
            kind: 'tactic',
            autoReason: 'plan',
            side: team.side,
            mentality: team.mentality ?? 'balanced',
            tactics: { ...team.tactics },
          })
          this.settlement.note('tactic', team.side, phase.announcement, {}, this.match.time)
        }
        continue
      }
      if (team.aiCoach) {
        const base = team.baseInstructions ?? instructionsFromLegacyTactics(team.baseTactics ?? team.tactics)
        team.baseInstructions = base
        const aiPhase = evaluateAICoachTactics(team, g.teams[1 - idx], { minute, scoreDiff }, isKickoff)
        if (!aiPhase) continue
        team.aiCoachPhase = aiPhase.phaseId
        team.mentality = aiPhase.mentality
        team.instructions = aiPhase.instructions
        team.tactics = { ...aiPhase.tactics }
        this.match.teams[idx].tactics = tacticsOf(team.tactics, team.instructions, {
          aggression: aiPhase.aggression,
          staminaMul: aiPhase.staminaMul,
        })
        if (this.match.rules.forwardProgression === true) {
          this.syncAICoachSlotPreferences(idx as 0 | 1, team, aiPhase.phaseId)
        }
        changed = true
        if (aiPhase.announcement) {
          g.instructions.push({
            step: g.step,
            kind: 'tactic',
            autoReason: 'ai',
            side: team.side,
            mentality: aiPhase.mentality,
            tactics: { ...team.tactics },
          })
          this.settlement.note('tactic', team.side, aiPhase.announcement, {}, this.match.time)
        }
      }
    }
    if (changed) refreshPlayerFamiliarities(this.match, this.settlement)
    return changed
  }

  /** AI 教练临场强攻阶段解除赛前控球模板的保守压制（如 passRisk/shoot/cross < 0），切回常规阶段时按基线恢复。 */
  private syncAICoachSlotPreferences(ti: 0 | 1, team: MatchTeamState, phaseId: string): void {
    let baseMap = team.baseSlotPreferences
    if (!baseMap) {
      const entries = team.players.flatMap((p) => (p.actionPreferences && Object.keys(p.actionPreferences).length ? [[p.slotId, { ...p.actionPreferences }] as const] : []))
      if (!entries.length) return
      baseMap = Object.fromEntries(entries)
      team.baseSlotPreferences = baseMap
    }
    const siege = phaseId === 'ai_late_siege'
    const chase = phaseId === 'ai_second_half_chase' || phaseId === 'ai_early_chase'
    const updates: { pid: number; prefs: import('../types.ts').SlotActionPreferences | null }[] = []
    for (const mp of team.players) {
      if (!mp.onPitch || mp.sentOff) continue
      const src = baseMap[mp.slotId]
      const next: import('../types.ts').SlotActionPreferences | undefined = src ? { ...src } : undefined
      if (next && mp.position !== 'GK') {
        if (siege) {
          if ((next.passRisk ?? 0) < 0) delete next.passRisk
          if ((next.shoot ?? 0) < 0) delete next.shoot
          if ((next.cross ?? 0) < 0) delete next.cross
        } else if (chase && (mp.position === 'ST' || mp.position === 'W')) {
          if ((next.passRisk ?? 0) < 0) delete next.passRisk
        }
      }
      if (next && Object.keys(next).length) mp.actionPreferences = next
      else delete mp.actionPreferences
      const pid = this.settlement.pidFor(mp.id)
      if (pid >= 0) {
        updates.push({ pid, prefs: effectiveSlotPreferences(mp.role, mp.actionPreferences, mp.position === 'GK') ?? null })
      }
    }
    if (updates.length) this.match.updatePlayerPrefs(ti, updates)
  }

  /** 自动换人计划（受伤 / 定时 / 条件 / 体力）与 AI 分波次智能换人，每个模拟秒检查一次。 */
  private applyAutoSubs(): void {
    const g = this.state
    for (const team of g.teams) {
      if (!team.autoSubs && !team.aiCoach) continue
      this.syncStamina(team)
      const myScore = team.side === 'home' ? g.score.home : g.score.away
      const oppScore = team.side === 'home' ? g.score.away : g.score.home
      const scoreDiff = myScore - oppScore
      if (team.autoSubs) {
        const offsetDiff = g.shootoutOffset
          ? (team.side === 'home' ? g.shootoutOffset.home - g.shootoutOffset.away : g.shootoutOffset.away - g.shootoutOffset.home)
          : 0
        executeTeamAutoSubs({
          team,
          clockSeconds: this.match.time,
          durationSeconds: g.durationSeconds,
          scoreDiff: scoreDiff + offsetDiff,
          availableBench: () => this.availableBench(team.side),
          substitute: (outId, inId, reason) => this.substitute(outId, inId, team.side, reason).ok,
        })
      }
      if (team.aiCoach) {
        executeAICoachSubs({
          team,
          clockSeconds: this.match.time,
          durationSeconds: g.durationSeconds,
          scoreDiff,
          availableBench: () => this.availableBench(team.side),
          substitute: (outId, inId, reason) => this.substitute(outId, inId, team.side, reason).ok,
        })
      }
    }
  }

  /** 把物理比赛里的体力同步到游戏层（体力阈值换人要看最新体力）。 */
  private syncStamina(team: MatchTeamState): void {
    const ti = team.side === 'home' ? 0 : 1
    for (const q of this.match.teams[ti].players) {
      const player = this.settlement.gamePlayer(q.pid)
      player.stamina = q.stamina * player.maxStamina
    }
  }
}
