/**
 * 我们的 22 个属性（0–100 评分）→ pes2d 运动层的 9 个合成能力（0–1）。计划 4.2。
 *
 * 换算：先把每个属性线性映射到 0–1（典型球员落在 0.65 附近），再按 4.2 的公式加权合成。
 * `abilityOf` 保留纯属性校准入口；游戏层用 `MotionRatings.abilities` 加入位置、伤病和特性。
 * 运动能力不再扣体力（物理层已处理疲劳）；接触点技能和成败仍由结算内核处理。
 *
 * 运动层只负责“跑得多快、拿球多稳”这类演出；传球 / 射门 / 抢断的**成败**由结算内核按原始属性裁决（计划 3、4）。
 */
import type { TraitCondition } from '../data/star-traits.ts'
import { MatchRatings } from '../match/ratings.ts'
import { MAIN_ATTR_SCALE } from '../scale.ts'
import { legendMultiplier } from '../legend-bonus.ts'
import { progressOf, wideZone } from '../match/pitch.ts'
import type { MatchEventContext, MatchPlayerState } from '../match/types.ts'
import type { AttrKey } from '../types.ts'
import { PES_BALANCE } from './balance-tuning.ts'
import type { Abilities } from './spec.ts'

const ABILITY_ATTR_KEYS: readonly AttrKey[] = [
  'speed',
  'acceleration',
  'agility',
  'endurance',
  'firstTouch',
  'dribbling',
  'composure',
  'passing',
  'shooting',
  'tackling',
  'defPos',
  'anticipation',
  'decisions',
  'teamwork',
  'reflexes',
  'handling',
  'rushing',
  'heading',
  'strength',
  'vision',
  'offBall',
]

/** Shared effective ratings, without applying the physics layer's fatigue penalty twice. */
export class MotionRatings extends MatchRatings {
  private readonly livePlayers = new WeakMap<MatchPlayerState, MatchPlayerState>()

  /** 默认采用带高分段软上限的统一标定 `DEFAULT_ABILITY_CALIBRATION`。 */
  constructor(
    state: ConstructorParameters<typeof MatchRatings>[0],
    durationSeconds: ConstructorParameters<typeof MatchRatings>[1],
    private readonly calib: AbilityCalibration = DEFAULT_ABILITY_CALIBRATION,
  ) {
    super(state, durationSeconds)
  }

  abilities(player: MatchPlayerState, ctx: MatchEventContext = {}): Abilities {
    const calib = this.calib
    const coach = player.onPitch && !player.sentOff ? player.coachBonus : undefined
    const baseCoach = coach && (coach.speed || coach.acceleration)
      ? { ...coach, speed: undefined, acceleration: undefined }
      : coach
    const rested = { ...player, stamina: player.maxStamina, ...(baseCoach !== coach ? { coachBonus: baseCoach } : {}) }
    this.livePlayers.set(rested, player)
    const attrs: AttrRecord = {}
    for (let i = 0; i < ABILITY_ATTR_KEYS.length; i++) {
      const key = ABILITY_ATTR_KEYS[i]
      attrs[key] = this.eff(rested, key, ctx)
    }
    const abilities = abilityOf(attrs, calib)
    if (coach?.speed || coach?.acceleration) {
      const perPoint = calib.motionSlope / MAIN_ATTR_SCALE
      const speedExtra = (coach.speed ?? 0) * perPoint
      const accelExtra = (coach.acceleration ?? 0) * perPoint
      abilities.pace = addCoachMotion(abilities.pace, 0.85 * speedExtra + 0.15 * accelExtra)
      abilities.accel = addCoachMotion(abilities.accel, 0.7 * accelExtra)
    }
    let stamina = abilities.stamina
    if (player.skills.length > 0) {
      if (player.skills.includes('lg_marathon')) stamina += 0.08 * legendMultiplier(player, 'lg_marathon')
      if (player.skills.includes('lg_second_half_legs') && this.matchProgress() >= 0.5) stamina += 0.15 * legendMultiplier(player, 'lg_second_half_legs')
      if (player.position === 'GK' && player.skills.includes('lg_gk_economy')) stamina += 0.08 * legendMultiplier(player, 'lg_gk_economy')
      if (player.skills.includes('lg_defensive_economy') && progressOf(player.side, player.x) < 0.5) stamina += 0.2 * legendMultiplier(player, 'lg_defensive_economy')
      if (player.skills.includes('lg_off_ball_economy') && !ctx.inBox) stamina += 0.15 * legendMultiplier(player, 'lg_off_ball_economy')
      if (player.skills.includes('lg_press_machine')) stamina += 0.15 * legendMultiplier(player, 'lg_press_machine')
      if (player.skills.includes('lg_wing_engine') && wideZone(player)) stamina += 0.2 * legendMultiplier(player, 'lg_wing_engine')
      if (player.skills.includes('lg_stamina_regen')) stamina += 0.1 * legendMultiplier(player, 'lg_stamina_regen')
    }
    const shout = this.activeShout(player)
    if (shout?.staminaDrainMul && shout.staminaDrainMul > 1) {
      stamina -= 0.04
    }
    abilities.stamina = clamp01(stamina)
    return abilities
  }

  override traitConditionMet(player: MatchPlayerState, when: TraitCondition, ctx: MatchEventContext = {}): boolean {
    // Only effectiveAttr sees full stamina. Fresh/tired traits still see the live player;
    // aura carriers (which aren't the temporary copy) retain their own conditions too.
    return super.traitConditionMet(this.livePlayers.get(player) ?? player, when, ctx)
  }
}

export type AttrRecord = Partial<Record<AttrKey, number>>

export interface AbilityCalibration {
  /** 典型球员的评分均值，换算后为 0.65 */
  anchor: number
  /** 每点评分对应的能力变化 */
  slope: number
  /** 速度类（speed / acceleration / agility）单独的斜率，阶段 4 用来防止“速度为王” */
  motionSlope: number
  /** 逐属性的影响权重（阶段 4 / 5 的校准结果放这里），缺省为 1 */
  weights: Partial<Record<AttrKey, number>>
  /** 全局灵敏度，缺省为 1 */
  global: number
  /**
   * 高分段软上限起点：评分 ≤ 它的换算保持线性，高于它的部分按
   * `start + (1 − start) · (1 − e^(−x / (1 − start)))` 渐近收敛到 1.0。
   */
  softCapFrom?: number
  /** 软上限之上的斜率倍率（相对于原 slope，缺省 1）。 */
  softCapSlopeMul?: number
}

export const DEFAULT_ABILITY_CALIBRATION: AbilityCalibration = {
  anchor: 38.3,
  slope: 0.009,
  motionSlope: 0.009,
  weights: {},
  global: 1,
  softCapFrom: PES_BALANCE.ability.from,
  softCapSlopeMul: PES_BALANCE.ability.slopeMul,
}

const MOTION_KEYS: ReadonlySet<string> = new Set(['speed', 'acceleration', 'agility'])

const clamp01 = (value: number): number => (value < 0 ? 0 : value > 1 ? 1 : value)

/** 常用加成线性增长，极深关卡渐近物理上限。 */
function addCoachMotion(base: number, extra: number): number {
  const linear = Math.min(extra, 1.25 - base)
  const overflow = extra - linear
  return base + linear + 0.25 * overflow / (0.25 + overflow)
}

/** 单个属性 → 0–1 能力。 */
export function skillOf(key: AttrKey, rating: number, calib: AbilityCalibration = DEFAULT_ABILITY_CALIBRATION): number {
  const slope = MOTION_KEYS.has(key) ? calib.motionSlope : calib.slope
  const weight = calib.weights[key] ?? 1
  const from = calib.softCapFrom
  // 未启用软上限 / 评分在起点以内：保持原来的浮点运算顺序，逐位一致。
  const linear = clamp01(0.65 + (rating - calib.anchor) * slope * weight * calib.global)
  if (from === undefined || !(slope > 0) || rating <= from) return linear
  const start = 0.65 + (from - calib.anchor) * slope * weight * calib.global
  if (!(start < 1)) return linear
  const rise = (rating - from) * slope * weight * calib.global * (calib.softCapSlopeMul ?? 1)
  return clamp01(start + (1 - start) * (1 - Math.exp(-rise / (1 - start))))
}

export function abilityOf(attrs: AttrRecord, calib: AbilityCalibration = DEFAULT_ABILITY_CALIBRATION): Abilities {
  const s = (key: AttrKey): number => skillOf(key, attrs[key] ?? calib.anchor, calib)
  const accel = s('acceleration')
  const agility = s('agility')
  const dribbling = s('dribbling')
  const composure = s('composure')
  const strength = s('strength')
  return {
    pace: clamp01(s('speed') * 0.85 + accel * 0.15),
    accel: clamp01(accel * 0.7 + agility * 0.3),
    stamina: s('endurance'),
    control: clamp01(s('firstTouch') * 0.4 + dribbling * 0.35 + agility * 0.15 + composure * 0.1),
    passing: s('passing'),
    shooting: s('shooting'),
    tackling: s('tackling'),
    positioning: clamp01(s('defPos') * 0.35 + s('anticipation') * 0.25 + s('decisions') * 0.25 + s('teamwork') * 0.15),
    handling: clamp01(s('reflexes') * 0.5 + s('handling') * 0.3 + s('rushing') * 0.2),
    air: clamp01(s('heading') * 0.7 + strength * 0.3),
    dribbling,
    strength,
    composure,
    vision: s('vision'),
    offBall: s('offBall'),
  }
}
