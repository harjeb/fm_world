import { starTraitOf, type PassScope, type ShotScope } from '../data/star-traits.ts'
import { ROLES } from '../data/roles.ts'
import type { DebuffChannel } from '../data/shop-debuff-skills.ts'
import { injuryRecoveryDaysWithSkills, injuryRiskScale, type InjuryContactKind } from './injury-skills.ts'
import { hasShopDebuff, strongestDebuff, type DebuffContact } from './shop-debuffs.ts'
import { PES_BALANCE, type SkillStackCap, type SpreadTuning } from '../pes/balance-tuning.ts'
import type { ChemistryBondEffectId, GoalDetail, ShotChanceDetail, SkillId } from '../types.ts'
import { injuryProneness, injuryRecoveryDays, injuryRisk } from '../injury.ts'
import type { PCG32 } from '../rng.ts'
import { chooseShotFoot, chooseShotTarget, isWeakShotFoot } from './shooting.ts'
import { GOAL_WIDTH, GOAL_Y, PITCH_LENGTH, PITCH_WIDTH, skillTierMultiplier } from './team.ts'
import { legendMultiplier } from '../legend-bonus.ts'
import { ageProfileOf, lowStaminaStabilityDelta } from '../age-profile.ts'
import { CHEMISTRY_PASS_CROSS_FACTOR, CHEMISTRY_PASS_LONG_FACTOR, CHEMISTRY_PASS_MAX_BONUS } from '../chemistry.ts'
import { positionComplexBonusFor } from '../position-complex.ts'
import { clamp, dirOf, distance, distanceToSegment, goalXOf, inBox, logit, ownGoalXOf, progressOf, sigmoid, weakFoot, wideZone } from './pitch.ts'
import {
  reserveAerialBonus,
  reserveBlockerBonus,
  reserveCardRiskScale,
  reserveDribbleAdjustments,
  reserveFoulShareScale,
  reserveKeeperCatchBonus,
  reserveLooseBallBonus,
  reservePassAdjustments,
  reserveShotAdjustments,
} from './tactical-counters.ts'
import type { MatchRatings } from './ratings.ts'
import * as imprintPlay from './imprint-play.ts'
import type { PlayWindow } from './imprint-play.ts'
import { styleImprintTier } from '../style-imprint.ts'
import { halfTurnAt, halfTurnReceiveBonus, touchlineLockAt } from './style-imprint-actions.ts'
import type { MatchPlayerState, MatchSide, MatchTeamState } from './types.ts'
import { satisfactionProbability } from '../satisfaction-effects.ts'
import {
  effectiveTemperatureInjuryScale,
  effectiveWeatherKeeperCatchDelta,
  effectiveWeatherReceptionScale,
  matchEnvironmentPhysics,
} from './environment.ts'

type TeamInstructions = MatchTeamState['instructions']

/**
 * 战术体系克制判定（仅基于指令属性，不写死风格/阵型 ID；中性指令全为 false）：
 * 1) 低位防反打高位快节奏压迫身后，且低位紧凑防线阻滞高位快攻；
 * 2) 高位快节奏反抢克慢速短传控球；
 * 3) 耐心短传控球破低位防线（纯中路窄攻遇窄低位受拥堵衰减）；
 * 4) 两翼拉宽攻窄防，而快节奏中路压迫穿插拉开宽度的中位防线。
 */
function tacticalCounterFlags(atk?: TeamInstructions, def?: TeamInstructions) {
  if (!atk || !def) return null
  const atkLowCounter = (atk.transition.onGain === 'counter' || atk.possession.passing === 'direct') && atk.defense.line === 'low'
  const defStretchedHigh = def.defense.line === 'high' && def.possession.tempo === 'fast'
  const atkStretchedHigh = atk.defense.line === 'high' && atk.possession.tempo === 'fast'
  const defLowBlock = def.defense.line === 'low'
  const atkSlowShort = atk.possession.passing === 'short' && atk.possession.tempo === 'slow'
  const defSlowShort = def.possession.passing === 'short' && def.possession.tempo === 'slow'
  const atkHighCounterpress = atk.transition.onLoss === 'counterpress' && atk.defense.intensity === 'high' && atk.possession.tempo === 'fast'
  const defHighCounterpress = def.transition.onLoss === 'counterpress' && def.defense.intensity === 'high' && def.possession.tempo === 'fast'
  const atkNarrowMiddle = atk.possession.focus === 'middle' || atk.possession.width === 'narrow'
  const defNarrowLow = defLowBlock && def.advanced?.defense?.width === 'narrow'
  const patientUnlockScale = atkSlowShort && defLowBlock ? (atkNarrowMiddle && defNarrowLow ? 0.35 : 1.0) : 0
  const atkWide = atk.possession.focus === 'wing' || atk.possession.width === 'wide'
  const defNarrow = def.advanced?.defense?.width === 'narrow' || (def.possession.width === 'narrow' && def.possession.focus === 'middle')
  const atkNarrowFast = atk.possession.width === 'narrow' && atk.possession.tempo === 'fast'
  const defWideNonLow = def.possession.width === 'wide' && def.defense.line !== 'low'
  return {
    counterVsHigh: atkLowCounter && defStretchedHigh,
    highVsLow: atkStretchedHigh && defLowBlock,
    slowShortVsPress: atkSlowShort && defHighCounterpress,
    pressVsSlowShort: atkHighCounterpress && defSlowShort,
    patientUnlockScale,
    counterVsSlowShort: atkLowCounter && defSlowShort,
    wideVsNarrow: atkWide && defNarrow,
    narrowFastVsWide: atkNarrowFast && defWideNonLow,
  }
}

/**
 * 结算内核：球场上每个“接触点”的成败概率与解释（传球、过人、射门、争顶、犯规、牌、伤病）。
 *
 * 从 MatchEngine 的私有方法原样搬出来（docs/pes2d-migration-plan.md 阶段 1），目的是让旧引擎和新的
 * 物理引擎共用同一套属性公式。约定：
 *   - 这里只算“概率 + 解释”，掷骰、改状态、写日志留给调用方；
 *   - 属性评分从 `ratings` 读，技能触发统计和旧存档规则从 `hooks` 读，内核自己不持有比赛状态；
 *   - 旧引擎同种子的结果必须和搬出前逐位一致（npm run pes:equiv 守着）。
 */

export type PassType = 'short' | 'long' | 'through' | 'cross'

/** 至少多远的传球算长传。 */
export const LONG_PASS_METERS = 25

/** 逼抢档位对应的强度系数（犯规倾向、逼抢跑动都用）。 */
export const PRESS_LEVEL = { low: 0, mid: 1, high: 2 } as const

/** 任意球离球门多远以内直接射门；再远一点就传中到禁区，更远的只是短传开出。 */
export const FREE_KICK_SHOT_RANGE = 35
export const FREE_KICK_DELIVERY_RANGE = 50

/**
 * 战术犯规：只是拉人、绊人，比盘带对抗里的犯规轻。
 * 离球门越近越愿意动手，也越容易吃牌。50 米外的犯规只是打断节奏，任意球短传开出。
 */
export const TACTICAL_FOUL_ZONES = [
  { within: FREE_KICK_SHOT_RANGE, chance: 0.14, yellow: 0.15 },
  { within: FREE_KICK_DELIVERY_RANGE, chance: 0.1, yellow: 0.12 },
  { within: Infinity, chance: 0.025, yellow: 0.08 },
]
export const TACTICAL_FOUL_RED = 0.001

/** 一次抽签的参与者：权重越大越容易赢。 */
export type Contestant = { player: MatchPlayerState; weight: number }
export type AerialContestant = Contestant & { side: MatchSide }

/** 抽签：roll 在 [0, 总权重) 里；落在谁的区间谁赢，浮点误差落到末尾时算最后一个。 */
export function pickByWeight<T extends { weight: number }>(items: T[], roll: number): T {
  let winner = items[items.length - 1]
  let acc = 0
  for (const item of items) {
    acc += item.weight
    if (roll <= acc) {
      winner = item
      break
    }
  }
  return winner
}

export function totalWeight(items: { weight: number }[]): number {
  return items.reduce((sum, item) => sum + item.weight, 0)
}

export type PassModel = {
  p: number
  a: number
  d: number
  c: number
  p0: number
  interceptor: MatchPlayerState | null
  support: number
  weakFoot: boolean
  halfTurnReception?: true
}

export type ImprintPassContext = { groundReception?: boolean; passingBonus?: number; visionBonus?: number; touchBonus?: number }
export type DribbleModel = { p: number; a: number; d: number; touchlineLock?: true; cleanTackleBoost?: number }

export type ShotModel = {
  block: number
  onTarget: number
  goalGivenOnTarget: number
  pGoal: number
  finishScore: number
  gkScore: number
  distance: number
  chance: ShotChanceDetail
  wallId?: string
  sealAngleKeeperId?: string
}

function sealAngleBonus(xp: number, oneOnOneWeight: number, reflexWeight: number): number {
  const tier = styleImprintTier(xp)
  return tier === 'learning' ? 0 : oneOnOneWeight * (tier === 'gold' ? 4.5 : 5.5) + reflexWeight * 2
}

/** 内核对评分的依赖：有效属性和特性触发条件。MatchRatings 满足它。 */
export type KernelRatings = Pick<MatchRatings, 'eff' | 'traitConditionMet'> & Partial<Pick<MatchRatings, 'pairChemistry' | 'chemistryBondBonusPct' | 'matchProgress' | 'teamHighIntensity' | 'teamOf' | 'opponentTeamOf' | 'scoreOf'>>

/** 内核对调用方的依赖：技能触发统计（只在 markSkills 为真时调用）和旧存档规则开关。 */
export interface KernelHooks {
  markSkill(player: MatchPlayerState, skillId: SkillId, condition: boolean, applied: boolean): void
  /** rulesVersion < 2 的旧存档；新引擎恒为 false。 */
  readonly legacyRules: boolean
  /** 2D simV2 增强属性平衡（仅新 PES 比赛启用，不影响旧引擎 pes-equiv 与历史回放）。 */
  readonly simV2?: boolean
  /** Opt in to the pressure duel without enabling PES-only skills or shot rules. */
  readonly fastPressDuels?: boolean
  /** PES 普通射门基础进球率的实验覆盖；缺省保留旧规则。 */
  readonly normalShotGoalBase?: number
  /** 综合平衡性更新 v2：启用 vision/offBall 接入、射门机会校准与技能重平衡。 */
  readonly rebalanceV2?: boolean
  /** 比赛环境（风/场地/天气）；缺省 = 标准晴夜草皮，所有修正为中性。 */
  readonly environment?: import('./environment.ts').MatchEnvironment | null
  /** D5 满意度随机浮动：返回 [-1,1] 的独立派生随机数；缺省/关闭时不消耗任何 RNG。 */
  satisfactionVariance?(player: MatchPlayerState, action: 'pass' | 'shot' | 'dribble'): number | undefined
  /** S6 绿茵专项训练综合体：按球队返回各位置馆等级（0–20），缺省为中性。 */
  positionComplexOf?(side: MatchSide): Partial<Record<import('../types.ts').PositionFacilityId, number>> | undefined
  /** S8 绿茵变异大乱斗：超级大球门面积倍率（标准球门缺省 undefined）。 */
  readonly brawlGoalScale?: number
  /** S8 绿茵变异大乱斗：重炮美学夜远射加成（标准比赛缺省 false）。 */
  readonly brawlLongShotBoost?: boolean
}

/** 属性差软压缩：|delta| ≤ knee 逐位不变（同水平镜像零漂移），超出部分按 factor 与可选渐近尺度收敛。 */
function softenSpread(delta: number, spread: SpreadTuning): number {
  const magnitude = Math.abs(delta)
  if (magnitude <= spread.knee) return delta
  const over = (magnitude - spread.knee) * spread.factor
  const excess = spread.asympScale ? spread.asympScale * (1 - Math.exp(-over / spread.asympScale)) : over
  return (delta < 0 ? -1 : 1) * (spread.knee + excess)
}

/** 多技能正向加成软上限：单技能（≤ knee）全额保留，多技能叠加平滑渐近至 max。 */
function softCapPositive(value: number, cap: SkillStackCap): number {
  if (value <= cap.knee) return value
  const room = Math.max(1e-6, cap.max - cap.knee)
  return cap.knee + room * (1 - Math.exp(-(value - cap.knee) / room))
}

export class SettlementKernel {
  constructor(
    private readonly ratings: KernelRatings,
    private readonly hooks: KernelHooks,
  ) {}

  /** PES 专属平衡数值（shotSpace / shotAccuracy）；仅 PES (`simV2`) 消费，快算引擎不消费。 */
  private get balance() {
    return this.hooks.simV2 ? PES_BALANCE : undefined
  }

  /** 双引擎共享的大差距与技能叠加保护（PES 与快算 rebalanceV2 统一启用）。 */
  private get spreadBalance() {
    return this.hooks.simV2 || this.hooks.rebalanceV2 ? PES_BALANCE : undefined
  }

  private debuffPenalty(channel: DebuffChannel, contact: DebuffContact | undefined, victim: MatchPlayerState, mark: boolean, source?: MatchPlayerState | null, alternate?: MatchPlayerState | null): number {
    const effect = contact && strongestDebuff(channel, contact, victim, source, alternate)
    if (effect && mark) this.hooks.markSkill(effect.player, effect.id, true, true)
    return effect ? effect.amount : 0
  }

  private isChemistryClutch(side: MatchSide): boolean {
    const progress = this.ratings.matchProgress?.() ?? 0
    if (progress >= 70 / 90) return true
    if (!this.ratings.scoreOf) return false
    const own = this.ratings.scoreOf(side)
    const opp = this.ratings.scoreOf(side === 'home' ? 'away' : 'home')
    return own < opp || (progress >= 55 / 90 && own > opp)
  }

  shotScopeMatches(scope: ShotScope, chance: ShotChanceDetail, inBoxShot: boolean, opts: { header: boolean; penalty: boolean; freeKick: boolean }): boolean {
    switch (scope) {
      case 'any': return true
      // 射门路线上没有防守球员，只剩门将。clear_chance 每场只有零点几次，这样才碰得到。
      case 'oneOnOne': return !opts.header && !opts.penalty && !opts.freeKick && chance.blockers === 0
      case 'inBox': return inBoxShot && !opts.penalty
      case 'longRange': return !inBoxShot && !opts.penalty && !opts.freeKick
      case 'header': return opts.header
      case 'freeKick': return opts.freeKick
      case 'penalty': return opts.penalty
    }
  }

  /** 传球成功率的修正：传球人的特性加，主要拦截人的特性减。 */
  passTraitDelta(carrier: MatchPlayerState, interceptor: MatchPlayerState | null, type: PassType | undefined, pressure: number, dist = 0, freeKick = false): number {
    let delta = 0
    const passer = starTraitOf(carrier.traitId)
    if (passer?.kind === 'pass' && this.passScopeMatches(passer.scope, carrier, type, pressure, dist, freeKick) && this.ratings.traitConditionMet(carrier, passer.when)) delta += passer.success / 100
    const defender = interceptor ? starTraitOf(interceptor.traitId) : undefined
    if (interceptor && defender?.kind === 'defend' && this.ratings.traitConditionMet(interceptor, defender.when)) delta -= defender.success / 100
    return delta
  }

  passScopeMatches(scope: PassScope, carrier: MatchPlayerState, type: PassType | undefined, pressure: number, dist: number, freeKick: boolean): boolean {
    if (scope === 'any') return true
    if (scope === 'pressured') return pressure > 2.5
    if (scope === 'freeKick') return freeKick
    // 真正的传中和长传每场才一两次，所以边路的传球、够远的传球都算。
    if (scope === 'cross') return type === 'cross' || wideZone(carrier)
    if (scope === 'long') return type === 'long' || dist >= LONG_PASS_METERS
    return scope === type
  }

  passModel(
    carrier: MatchPlayerState,
    receiver: MatchPlayerState,
    type: PassType | undefined,
    opp: MatchTeamState,
    from: { x: number; y: number },
    to: { x: number; y: number },
    markSkills: boolean,
    imprint?: ImprintPassContext,
  ): PassModel {
    const weak = weakFoot(carrier)
    const pressureDist = this.nearestOpponent(opp, carrier)
    const pressure = pressureDist ? Math.max(0, 9 - distance(pressureDist, carrier)) : 0
    const debuffContact: DebuffContact | undefined = !this.hooks.legacyRules && (hasShopDebuff(pressureDist) || hasShopDebuff(carrier))
      ? { kind: 'pass', type, from } : undefined
    const dist = distance(from, to)
    const interceptors = this.findLineInterceptors(opp, from, to, type)
    const main = interceptors[0]?.player ?? null
    const reb = !!this.hooks.rebalanceV2
    const carrierFinalThird = progressOf(carrier.side, from.x) > 0.65
    const receiverFinalThird = progressOf(carrier.side, receiver.x) > 0.65
    let a: number
    if (reb) {
      const longish = type === 'long' || type === 'through' || type === 'cross' || dist > 20
      const wPass = longish ? 0.46 : 0.52
      const wVis = longish ? 0.24 : 0.18
      const effVision = this.ratings.eff(carrier, 'vision', { passing: true, finalThird: carrierFinalThird })
      a = wPass * this.ratings.eff(carrier, 'passing', { passing: true, crossing: type === 'cross' })
        + wVis * effVision
        + 0.20 * this.ratings.eff(carrier, 'composure')
        + 0.10 * this.ratings.eff(receiver, 'firstTouch', { finalThird: receiverFinalThird })
      if (main && (longish || carrierFinalThird)) {
        // 长传/直塞/传中及三区渗透时，视野与拦截者预判形成线路博弈（零和）
        a += (effVision - this.ratings.eff(main, 'anticipation')) * (longish ? 0.18 : 0.14)
      }
      if (markSkills && carrier.skills.includes('lg_vision_master')) {
        this.hooks.markSkill(carrier, 'lg_vision_master', true, true)
      }
    } else {
      a = this.hooks.simV2
        ? 0.65 * this.ratings.eff(carrier, 'passing', { passing: true, crossing: type === 'cross' }) + 0.25 * this.ratings.eff(carrier, 'composure') + 0.1 * this.ratings.eff(receiver, 'firstTouch', { finalThird: receiverFinalThird })
        : 0.7 * this.ratings.eff(carrier, 'passing', { passing: true, crossing: type === 'cross' }) + 0.2 * this.ratings.eff(carrier, 'composure') + 0.1 * this.ratings.eff(receiver, 'firstTouch', { finalThird: receiverFinalThird })
    }
    if (imprint?.passingBonus) a += (this.hooks.simV2 ? 0.65 : 0.7) * imprint.passingBonus
    a += 0.1 * ((imprint?.visionBonus ?? 0) + (imprint?.touchBonus ?? 0))
    const support = interceptors.slice(1, 2).reduce((sum, item) => sum + Math.min(6, Math.max(0, item.score) * 0.1), 0)
    let d = main
      ? (reb
        ? 0.42 * this.ratings.eff(main, 'tackling') + 0.28 * this.ratings.eff(main, 'anticipation') + 0.15 * this.ratings.eff(main, 'defPos') + 0.15 * this.ratings.eff(main, 'agility')
        : 0.75 * this.ratings.eff(main, 'tackling') + 0.25 * this.ratings.eff(main, 'agility')) + Math.min(12, support)
      : 0
    if (main?.skills.includes('cb_intercept') && !this.hooks.legacyRules) {
      d += (reb ? 2.2 : 3) * skillTierMultiplier(main, 'cb_intercept')
      if (markSkills) this.hooks.markSkill(main, 'cb_intercept', true, true)
    }
    if (main?.skills.includes('sh_lane_cut') && !this.hooks.legacyRules) {
      if (type === 'long' || type === 'through') {
        d += 5 * skillTierMultiplier(main, 'sh_lane_cut')
        if (markSkills) this.hooks.markSkill(main, 'sh_lane_cut', true, true)
      } else if (markSkills) this.hooks.markSkill(main, 'sh_lane_cut', false, false)
    }
    if (main?.skills.includes('sweeper')) {
      d += (reb ? 2.5 : 4) * skillTierMultiplier(main, 'sweeper')
      if (markSkills) this.hooks.markSkill(main, 'sweeper', true, true)
    }
    if (main && !this.hooks.legacyRules) {
      if (main.skills.includes('ct_offside_trap')) {
        d += 5.5 * skillTierMultiplier(main, 'ct_offside_trap')
        if (markSkills) this.hooks.markSkill(main, 'ct_offside_trap', true, true)
      }
      if (main.skills.includes('ct_aerial_command') && !wideZone(main)) {
        d += 5 * skillTierMultiplier(main, 'ct_aerial_command')
        if (markSkills) this.hooks.markSkill(main, 'ct_aerial_command', true, true)
      }
    }
    let c = -Math.max(0, dist - 12) * 0.35
    const cooperation = this.ratings.pairChemistry?.(carrier, receiver) ?? 0
    c += CHEMISTRY_PASS_MAX_BONUS * clamp(cooperation, 0, 100) / 100 * (type === 'long' ? CHEMISTRY_PASS_LONG_FACTOR : type === 'cross' ? CHEMISTRY_PASS_CROSS_FACTOR : 1)
    // 新版技能书式双人默契技（传球穿透 / 撞墙 / 倒三角 / 破逼抢出球 / 拦截封线）
    if (!this.hooks.legacyRules && this.ratings.chemistryBondBonusPct) {
      const passEffects: ChemistryBondEffectId[] = []
      const carrierProg = progressOf(carrier.side, carrier.x)
      const receiverProg = progressOf(carrier.side, receiver.x)
      if (receiverProg > carrierProg + 0.04 && type !== 'cross') passEffects.push('through_feed')
      if (type !== 'long' && type !== 'cross' && dist <= 20) passEffects.push('one_two_wall')
      if (type === 'long' || dist >= 20) passEffects.push('long_launch')
      if (type === 'cross' || (wideZone(carrier) && !wideZone(receiver) && receiverProg >= 0.6)) passEffects.push('cutback_strike')
      if (type === 'cross' || type === 'long') passEffects.push('aerial_link')
      if (carrierProg >= 0.5 && pressure >= 0.8 && dist <= 18) passEffects.push('hold_layoff')
      if (carrierProg < 0.5 && pressure >= 0.8) passEffects.push('press_buildup')
      if (this.isChemistryClutch(carrier.side)) passEffects.push('clutch_link')
      if (passEffects.length) {
        const atkBondPct = this.ratings.chemistryBondBonusPct(carrier, passEffects, (mate) => mate.sourceId === receiver.sourceId)
        if (atkBondPct > 0) a *= 1 + atkBondPct / 100
      }
      if (main) {
        let defBondPct = 0
        if (type === 'long' || receiverProg > carrierProg + 0.06) {
          defBondPct += this.ratings.chemistryBondBonusPct(main, ['offside_cut'])
        }
        if (progressOf(main.side, main.x) >= 0.4) {
          defBondPct += this.ratings.chemistryBondBonusPct(main, ['counter_press'], (mate) => distance(main, mate) <= 18)
        }
        if (defBondPct > 0) d *= 1 + Math.min(20, defBondPct) / 100
      }
    }
    // S6 绿茵专项训练综合体（中场节拍馆 / 两翼走廊馆 / 防线协同馆）：非属性传控与拦截执行微调
    if (!this.hooks.legacyRules && this.hooks.positionComplexOf) {
      const atkComplex = this.hooks.positionComplexOf(carrier.side)
      if (atkComplex) {
        const b = positionComplexBonusFor(atkComplex, carrier.position)
        if (b.level > 0) {
          let mul = 1
          if (carrier.position === 'CM') {
            mul += b.exec * 0.30
            if (pressure >= 0.8 && type !== 'long' && type !== 'cross') mul += b.cmPressPass * 0.65
            if (type === 'through' || type === 'long') mul += b.cmThroughLong * 0.65
            if (progressOf(carrier.side, from.x) < 0.65 && progressOf(carrier.side, to.x) > progressOf(carrier.side, from.x) + 0.05) {
              mul += b.cmTransitionPass * 0.35
            }
          } else if (carrier.position === 'W') {
            mul += b.exec * 0.28
            if (type === 'cross' && carrierFinalThird) mul += b.wCrossAcc * 0.65
          }
          if (mul > 1) a *= mul
        }
      }
      if (main) {
        const defComplex = this.hooks.positionComplexOf(main.side)
        if (defComplex) {
          const b = positionComplexBonusFor(defComplex, main.position)
          if (b.level > 0) {
            if (main.position === 'CB') d *= 1 + b.exec * 0.25 + b.cbCoverIntercept * 0.65
            else if (main.position === 'CM') d *= 1 + b.exec * 0.22 + b.cmSecondBall * 0.32
          }
        }
      }
    }
    const nearestToReceiver = this.nearestOpponent(opp, receiver)
    const receiverPressure = nearestToReceiver ? distance(nearestToReceiver, receiver) : Infinity
    const halfTurnReception = imprint?.groundReception && halfTurnAt(receiver, receiverPressure)
    if (halfTurnReception) {
      const bonus = halfTurnReceiveBonus(receiver.styleImprint!.xp)
      a += 0.1 * bonus.firstTouch + 0.05 * bonus.composure
    }
    c += nearestToReceiver ? Math.min(5, receiverPressure * 0.25) : 3
    if (reb && nearestToReceiver && progressOf(carrier.side, receiver.x) > 0.5) {
      // 进攻半场接应脱身：接球人无球跑位 vs 最近盯防者站位/预判（零和，不抬高同评分整体成功率）
      const recOffBall = this.ratings.eff(receiver, 'offBall', { finalThird: receiverFinalThird })
      const defMark = 0.5 * this.ratings.eff(nearestToReceiver, 'defPos') + 0.5 * this.ratings.eff(nearestToReceiver, 'anticipation')
      c += (recOffBall - defMark) * 0.20
      if (markSkills && receiver.skills.includes('lg_off_ball_iq')) {
        this.hooks.markSkill(receiver, 'lg_off_ball_iq', true, true)
      }
    }
    c -= pressure * 0.8
    if ((this.hooks.simV2 || this.hooks.fastPressDuels) && pressure > (reb ? 1.2 : 2) && pressureDist) {
      // 高压逼抢下，持球人镇定/停球 vs 逼抢者抢断/敏捷/预判的相对优势（零和，避免全员高评分整体膨胀）
      const oppPress = reb
        ? 0.40 * this.ratings.eff(pressureDist, 'tackling') + 0.35 * this.ratings.eff(pressureDist, 'agility') + 0.25 * this.ratings.eff(pressureDist, 'anticipation')
        : 0.6 * this.ratings.eff(pressureDist, 'tackling') + 0.4 * this.ratings.eff(pressureDist, 'agility')
      const carrierTech = reb
        ? 0.55 * this.ratings.eff(carrier, 'composure') + 0.45 * this.ratings.eff(carrier, 'firstTouch')
        : this.ratings.eff(carrier, 'composure')
      const weight = this.hooks.fastPressDuels ? 0.2 : reb ? 0.065 : 0.022
      c += (carrierTech - oppPress) * weight * Math.min(pressure, 6)
    }
    if (weak) c -= 4
    if (type === 'cross') c += 2
    if (type === 'through') c -= 2
    if (type === 'long') c -= 2
    let p0 = type === 'short' ? 0.86 : type === 'long' ? 0.74 : type === 'through' ? 0.6 : 0.64
    if (!this.hooks.legacyRules) {
      if (carrier.skills.includes('gk_long_kick') && carrier.position === 'GK' && type === 'long') {
        a += 4 * skillTierMultiplier(carrier, 'gk_long_kick')
        if (markSkills) this.hooks.markSkill(carrier, 'gk_long_kick', true, true)
      }
      if (carrier.skills.includes('wing_cross') && type === 'cross') {
        a += 4 * skillTierMultiplier(carrier, 'wing_cross')
        if (markSkills) this.hooks.markSkill(carrier, 'wing_cross', true, true)
      }
      if (carrier.skills.includes('cm_long_pass') && type === 'long') {
        a += 4 * skillTierMultiplier(carrier, 'cm_long_pass')
        if (markSkills) this.hooks.markSkill(carrier, 'cm_long_pass', true, true)
      }
      if (receiver.skills.includes('wing_support') && wideZone(receiver) && progressOf(receiver.side, receiver.x) > 0.5) {
        a += 4 * skillTierMultiplier(receiver, 'wing_support')
        if (markSkills) this.hooks.markSkill(receiver, 'wing_support', true, true)
      }
      if (receiver.skills.includes('st_breakaway') && type === 'through') {
        a += 4 * skillTierMultiplier(receiver, 'st_breakaway')
        if (markSkills) this.hooks.markSkill(receiver, 'st_breakaway', true, true)
      }
      if (carrier.skills.includes('sh_buildup')) {
        if (progressOf(carrier.side, from.x) < 0.5 && (type === 'short' || type === 'long')) {
          a += 4 * skillTierMultiplier(carrier, 'sh_buildup')
          if (markSkills) this.hooks.markSkill(carrier, 'sh_buildup', true, true)
        } else if (markSkills) this.hooks.markSkill(carrier, 'sh_buildup', false, false)
      }
      if (carrier.skills.includes('sh_switch_play')) {
        if (!wideZone(from) && wideZone(to)) {
          a += 4.5 * skillTierMultiplier(carrier, 'sh_switch_play')
          if (markSkills) this.hooks.markSkill(carrier, 'sh_switch_play', true, true)
        } else if (markSkills) this.hooks.markSkill(carrier, 'sh_switch_play', false, false)
      }
      if (carrier.skills.includes('sh_halfspace_pass')) {
        if (progressOf(carrier.side, from.x) > 0.6 && (type === 'short' || type === 'through')) {
          a += 4.5 * skillTierMultiplier(carrier, 'sh_halfspace_pass')
          if (markSkills) this.hooks.markSkill(carrier, 'sh_halfspace_pass', true, true)
        } else if (markSkills) this.hooks.markSkill(carrier, 'sh_halfspace_pass', false, false)
      }
      if (carrier.skills.includes('sh_cutback')) {
        if (progressOf(carrier.side, from.x) > 0.72 && wideZone(from) && !wideZone(to)) {
          a += 5 * skillTierMultiplier(carrier, 'sh_cutback')
          if (markSkills) this.hooks.markSkill(carrier, 'sh_cutback', true, true)
        } else if (markSkills) this.hooks.markSkill(carrier, 'sh_cutback', false, false)
      }
      if (carrier.skills.includes('sh_gk_short_build')) {
        if (carrier.position === 'GK' && type === 'short') {
          a += 5 * skillTierMultiplier(carrier, 'sh_gk_short_build')
          if (markSkills) this.hooks.markSkill(carrier, 'sh_gk_short_build', true, true)
        } else if (markSkills) this.hooks.markSkill(carrier, 'sh_gk_short_build', false, false)
      }
      if (receiver.skills.includes('sh_target_link')) {
        if (progressOf(receiver.side, receiver.x) > 0.65) {
          a += 4.5 * skillTierMultiplier(receiver, 'sh_target_link')
          if (markSkills) this.hooks.markSkill(receiver, 'sh_target_link', true, true)
        } else if (markSkills) this.hooks.markSkill(receiver, 'sh_target_link', false, false)
      }
      if (carrier.skills.includes('ct_drive_shot') && !wideZone(from)) {
        a += 3 * skillTierMultiplier(carrier, 'ct_drive_shot')
        if (markSkills) this.hooks.markSkill(carrier, 'ct_drive_shot', true, true)
      }
      if (carrier.skills.includes('ct_boomerang_pass')) {
        if (type === 'through' || (type === 'short' && progressOf(carrier.side, from.x) > 0.55)) {
          a += 6 * skillTierMultiplier(carrier, 'ct_boomerang_pass')
          if (markSkills) this.hooks.markSkill(carrier, 'ct_boomerang_pass', true, true)
        } else if (type === 'cross') {
          a += 5 * skillTierMultiplier(carrier, 'ct_boomerang_pass')
          if (markSkills) this.hooks.markSkill(carrier, 'ct_boomerang_pass', true, true)
        }
      }
      if (carrier.skills.includes('ct_eagle_shot') && type === 'long') {
        a += 5.5 * skillTierMultiplier(carrier, 'ct_eagle_shot')
        if (markSkills) this.hooks.markSkill(carrier, 'ct_eagle_shot', true, true)
      }
      if (carrier.skills.includes('ct_razor_shot') && type === 'cross') {
        a += 5.5 * skillTierMultiplier(carrier, 'ct_razor_shot')
        if (markSkills) this.hooks.markSkill(carrier, 'ct_razor_shot', true, true)
      }
      if (carrier.skills.includes('ct_sideline_dribble') && type === 'cross') {
        a += 5.5 * skillTierMultiplier(carrier, 'ct_sideline_dribble')
        if (markSkills) this.hooks.markSkill(carrier, 'ct_sideline_dribble', true, true)
      }
      if (carrier.skills.includes('ct_toho_link')) {
        if (type === 'short') {
          a += 5 * skillTierMultiplier(carrier, 'ct_toho_link')
          if (markSkills) this.hooks.markSkill(carrier, 'ct_toho_link', true, true)
        }
        if (pressure > 2.5) {
          a += 4 * skillTierMultiplier(carrier, 'ct_toho_link')
          if (markSkills) this.hooks.markSkill(carrier, 'ct_toho_link', true, true)
        }
      }
      if (receiver.skills.includes('ct_falcon_shot') && type === 'through') {
        a += 5 * skillTierMultiplier(receiver, 'ct_falcon_shot')
        if (markSkills) this.hooks.markSkill(receiver, 'ct_falcon_shot', true, true)
      }
      const rPass = reservePassAdjustments(carrier, receiver, main, this.ratings.teamOf?.(carrier.side), opp, type, from, to, pressure, markSkills ? this.hooks.markSkill : undefined)
      a += rPass.a
      d += rPass.d
      if (reb) {
        const tf = tacticalCounterFlags(this.ratings.teamOf?.(carrier.side)?.instructions, opp.instructions)
        if (tf) {
          const carrierProg = progressOf(carrier.side, from.x)
          const receiverProg = progressOf(carrier.side, to.x)
          const pes = !!this.hooks.simV2
          if (tf.counterVsHigh && (type === 'through' || type === 'long' || receiverProg > carrierProg + 0.08)) {
            c += pes ? 13.0 : 7.0
          }
          if (tf.highVsLow && carrierProg >= 0.45) {
            c -= pes ? 12.0 : 6.5
          }
          if (tf.slowShortVsPress && carrierProg < (pes ? 0.68 : 0.72) && (pes ? pressure > 0.2 : true)) {
            c -= pes ? 6.2 : 9.0
          }
          if (!pes && tf.pressVsSlowShort && receiverProg > carrierProg + 0.05) {
            c += 5.0
          }
          if (tf.patientUnlockScale > 0 && type === 'short' && carrierProg >= 0.35) {
            c += 7.4 * tf.patientUnlockScale
          }
          if (tf.counterVsSlowShort && (type === 'long' || type === 'through')) {
            c -= 6.2
          }
          if (tf.wideVsNarrow && (type === 'cross' || wideZone(from) || wideZone(to))) {
            c += 3.0
          }
          if (tf.narrowFastVsWide && !wideZone(from) && !wideZone(to) && receiverProg > carrierProg) {
            c += 2.2
          }
        }
      }
    }
    if (carrier.skills.includes('safe_pass') && type === 'short' && pressure > 2.5) {
      a += 4 * skillTierMultiplier(carrier, 'safe_pass')
      if (markSkills) this.hooks.markSkill(carrier, 'safe_pass', true, true)
    } else if (carrier.skills.includes('safe_pass') && type === 'short') {
      if (markSkills) this.hooks.markSkill(carrier, 'safe_pass', false, false)
    }
    if (carrier.skills.includes('through_ball') && type === 'through') {
      const ahead = opp.players.filter((player) => player.onPitch && (receiver.x - player.x) * dirOf(carrier.side) > -2)
      if (ahead.length > 0) {
        a += 5 * skillTierMultiplier(carrier, 'through_ball')
        if (markSkills) this.hooks.markSkill(carrier, 'through_ball', true, true)
      } else if (markSkills) this.hooks.markSkill(carrier, 'through_ball', false, false)
    }
    if (carrier.skills.includes('weak_foot') && weak) {
      c += 3 * skillTierMultiplier(carrier, 'weak_foot')
      if (markSkills) this.hooks.markSkill(carrier, 'weak_foot', true, true)
    } else if (carrier.skills.includes('weak_foot')) {
      if (markSkills) this.hooks.markSkill(carrier, 'weak_foot', false, false)
    }
    if (!this.hooks.legacyRules) {
      if (carrier.skills.includes('lg_pass_vision') && type === 'through') {
        const m = legendMultiplier(carrier, 'lg_pass_vision')
        p0 += 0.02 * m
        a += 6 * m
        if (markSkills) this.hooks.markSkill(carrier, 'lg_pass_vision', true, true)
      }
      if (carrier.skills.includes('lg_trivela') && type === 'cross') {
        const m = legendMultiplier(carrier, 'lg_trivela')
        a += 4 * m
        c += 2 * m
        if (markSkills) this.hooks.markSkill(carrier, 'lg_trivela', true, true)
      }
      if (carrier.position === 'GK' && carrier.skills.includes('lg_quick_throw')) {
        const m = legendMultiplier(carrier, 'lg_quick_throw')
        a += 6 * m
        if (markSkills) this.hooks.markSkill(carrier, 'lg_quick_throw', true, true)
      }
      if (this.hooks.simV2) {
        if (carrier.skills.includes('one_touch')) {
          if ((type === 'short' || type === 'through') && pressure <= 2.5) {
            a += 4 * skillTierMultiplier(carrier, 'one_touch')
            if (markSkills) this.hooks.markSkill(carrier, 'one_touch', true, true)
          } else if (markSkills) this.hooks.markSkill(carrier, 'one_touch', false, false)
        }
        if (carrier.position === 'GK' && carrier.skills.includes('gk_sweeper')) {
          a += 4 * skillTierMultiplier(carrier, 'gk_sweeper')
          if (markSkills) this.hooks.markSkill(carrier, 'gk_sweeper', true, true)
        }
        if (receiver.skills.includes('sh_ball_magnet')) {
          a += (reb ? 3.0 : 4.5) * skillTierMultiplier(receiver, 'sh_ball_magnet')
          if (markSkills) this.hooks.markSkill(receiver, 'sh_ball_magnet', true, true)
        }
        if (receiver.skills.includes('lg_anticipate')) {
          a += (reb ? 4.0 : 6.5) * legendMultiplier(receiver, 'lg_anticipate')
          if (markSkills) this.hooks.markSkill(receiver, 'lg_anticipate', true, true)
        }
        if (carrier.skills.includes('lg_calm_mind') && pressure > 2) {
          a += (reb ? 4.0 : 6) * legendMultiplier(carrier, 'lg_calm_mind')
          if (markSkills) this.hooks.markSkill(carrier, 'lg_calm_mind', true, true)
        }
      }
    }
    if (debuffContact) {
      a -= this.debuffPenalty('passAttack', debuffContact, carrier, markSkills, pressureDist)
      if (main) d -= this.debuffPenalty('passDefense', debuffContact, main, markSkills, carrier)
    }
    let agePassDelta = 0
    if (this.hooks.simV2 && carrier.age !== undefined) {
      const isGk = carrier.position === 'GK'
      const profile = ageProfileOf(carrier.age, isGk)
      const stamRatio = carrier.stamina / Math.max(1, carrier.maxStamina)
      const highInt = this.ratings.teamHighIntensity?.(carrier.side) ?? false
      agePassDelta = (pressure > 2.5 ? profile.pressuredPassDelta : profile.passDelta)
        + lowStaminaStabilityDelta(carrier.age, isGk, stamRatio, highInt)
    }
    const passSpread = this.spreadBalance?.passSpread
    const passDelta = passSpread ? softenSpread(a - d + c, passSpread) : a - d + c
    const p = satisfactionProbability(
      clamp(sigmoid(logit(p0) + passDelta / 30) + this.passTraitDelta(carrier, main, type, pressure, dist) + agePassDelta, 0.05, 0.97),
      carrier.satisfaction,
      markSkills ? this.hooks.satisfactionVariance?.(carrier, 'pass') : undefined,
      0.05,
      0.97,
    )
    return { p, a, d, c, p0, interceptor: main, support, weakFoot: weak, ...(halfTurnReception ? { halfTurnReception: true } : {}) }
  }

  findLineInterceptors(opp: MatchTeamState, from: { x: number; y: number }, to: { x: number; y: number }, passType?: PassType): { player: MatchPlayerState; score: number; dist: number }[] {
    const list: { player: MatchPlayerState; score: number; dist: number }[] = []
    const dx = to.x - from.x
    const dy = to.y - from.y
    const segLenSq = dx * dx + dy * dy
    // 长传高球（>=30m）在中段飞行高度越过中场线头顶，仅起脚段（t<=0.26）和落点段（t>=0.74）的防守人可拦截。
    const loftedArc = !this.hooks.legacyRules && passType === 'long' && segLenSq >= 30 * 30
    for (const player of opp.players) {
      if (!player.onPitch) continue
      if (loftedArc && segLenSq > 1e-6) {
        const t = ((player.x - from.x) * dx + (player.y - from.y) * dy) / segLenSq
        if (t > 0.26 && t < 0.74) continue
      }
      const dist = distanceToSegment(player, from, to)
      const reach = 2.1 + this.ratings.eff(player, 'anticipation') * 0.028 + (player.position === 'GK' ? 0.8 : 0)
      if (dist <= reach) {
        const score = 0.4 * this.ratings.eff(player, 'anticipation') + 0.3 * this.ratings.eff(player, 'defPos') + 0.3 * this.ratings.eff(player, 'agility') - dist * 6 + (!this.hooks.legacyRules && player.skills.includes('cb_intercept') ? 4 * skillTierMultiplier(player, 'cb_intercept') : 0)
        list.push({ player, score, dist })
      }
    }
    list.sort((a, b) => b.score - a.score)
    return list
  }

  nearestOpponent(opp: MatchTeamState, point: { x: number; y: number }, fieldOnly = false): MatchPlayerState | null {
    let best: MatchPlayerState | null = null
    let bestDist = Infinity
    for (const player of opp.players) {
      if (!player.onPitch || (fieldOnly && player.position === 'GK')) continue
      const dist = distance(player, point)
      if (dist < bestDist) {
        bestDist = dist
        best = player
      }
    }
    return best
  }

  dribbleModel(carrier: MatchPlayerState, defender: MatchPlayerState, markSkills: boolean): DribbleModel {
    const weak = weakFoot(carrier)
    const wing = wideZone(carrier)
    const pressure = distance(defender, carrier) < 5 ? 1 : 0
    const debuffContact: DebuffContact | undefined = !this.hooks.legacyRules && (hasShopDebuff(carrier) || hasShopDebuff(defender))
      ? { kind: 'duel', progress: this.ratings.matchProgress?.() ?? 0 } : undefined
    let a = this.hooks.simV2
      ? 0.50 * this.ratings.eff(carrier, 'dribbling') + 0.22 * this.ratings.eff(carrier, 'strength') + 0.14 * this.ratings.eff(carrier, 'agility') + 0.14 * this.ratings.eff(carrier, 'acceleration')
      : 0.4 * this.ratings.eff(carrier, 'dribbling') + 0.22 * this.ratings.eff(carrier, 'agility') + 0.18 * this.ratings.eff(carrier, 'strength') + 0.2 * this.ratings.eff(carrier, 'acceleration')
    if (carrier.skills.includes('wing_runner') && wing) {
      a += 5 * skillTierMultiplier(carrier, 'wing_runner')
      if (markSkills) this.hooks.markSkill(carrier, 'wing_runner', true, true)
    } else if (carrier.skills.includes('wing_runner')) {
      if (markSkills) this.hooks.markSkill(carrier, 'wing_runner', false, false)
    }
    let d = this.hooks.simV2
      ? 0.50 * this.ratings.eff(defender, 'tackling') + 0.22 * this.ratings.eff(defender, 'strength') + 0.14 * this.ratings.eff(defender, 'agility') + 0.14 * this.ratings.eff(defender, 'acceleration')
      : 0.6 * this.ratings.eff(defender, 'tackling') + 0.15 * this.ratings.eff(defender, 'agility') + 0.1 * this.ratings.eff(defender, 'strength') + 0.15 * this.ratings.eff(defender, 'acceleration')
    if (defender.skills.includes('sweeper')) {
      d += (this.hooks.rebalanceV2 ? 2.2 : 3) * skillTierMultiplier(defender, 'sweeper')
      if (markSkills) this.hooks.markSkill(defender, 'sweeper', true, true)
    }
    let c = -pressure * 2 - (weak ? 3 : 0)
    if (!this.hooks.legacyRules && carrier.skills.includes('cm_shield') && pressure) {
      a += 4 * skillTierMultiplier(carrier, 'cm_shield')
      if (markSkills) this.hooks.markSkill(carrier, 'cm_shield', true, true)
    }
    if (!this.hooks.legacyRules && defender.skills.includes('wing_track_back') && wideZone(defender)) {
      d += 4 * skillTierMultiplier(defender, 'wing_track_back')
      if (markSkills) this.hooks.markSkill(defender, 'wing_track_back', true, true)
    }
    if (!this.hooks.legacyRules) {
      if (defender.skills.includes('sh_box_defense')) {
        if (progressOf(defender.side, defender.x) < 0.25) {
          d += 5 * skillTierMultiplier(defender, 'sh_box_defense')
          if (markSkills) this.hooks.markSkill(defender, 'sh_box_defense', true, true)
        } else if (markSkills) this.hooks.markSkill(defender, 'sh_box_defense', false, false)
      }
      if (defender.skills.includes('sh_mid_destroyer')) {
        if (!wideZone(defender)) {
          d += 4 * skillTierMultiplier(defender, 'sh_mid_destroyer')
          if (markSkills) this.hooks.markSkill(defender, 'sh_mid_destroyer', true, true)
        } else if (markSkills) this.hooks.markSkill(defender, 'sh_mid_destroyer', false, false)
      }
      if (carrier.skills.includes('sh_ball_carrier')) {
        if (!wing) {
          a += 4.5 * skillTierMultiplier(carrier, 'sh_ball_carrier')
          if (markSkills) this.hooks.markSkill(carrier, 'sh_ball_carrier', true, true)
        } else if (markSkills) this.hooks.markSkill(carrier, 'sh_ball_carrier', false, false)
      }
      if (carrier.skills.includes('sh_cut_inside')) {
        if (wing && pressure > 0 && progressOf(carrier.side, carrier.x) > 0.6) {
          a += 5 * skillTierMultiplier(carrier, 'sh_cut_inside')
          if (markSkills) this.hooks.markSkill(carrier, 'sh_cut_inside', true, true)
        } else if (markSkills) this.hooks.markSkill(carrier, 'sh_cut_inside', false, false)
      }
    }
    if (carrier.skills.includes('weak_foot') && weak) c += 2 * skillTierMultiplier(carrier, 'weak_foot')
    if (!this.hooks.legacyRules) {
      if (carrier.skills.includes('lg_rainbow_flick') && wing) {
        const m = legendMultiplier(carrier, 'lg_rainbow_flick')
        a += 6 * m
        if (markSkills) this.hooks.markSkill(carrier, 'lg_rainbow_flick', true, true)
      }
      if (carrier.skills.includes('lg_roulette') && pressure) {
        const m = legendMultiplier(carrier, 'lg_roulette')
        a += 6 * m
        if (markSkills) this.hooks.markSkill(carrier, 'lg_roulette', true, true)
      }
      if (defender.skills.includes('lg_slide_tackle')) {
        const m = legendMultiplier(defender, 'lg_slide_tackle')
        d += 5 * m
        if (markSkills) this.hooks.markSkill(defender, 'lg_slide_tackle', true, true)
      }
      if (this.hooks.simV2 && carrier.skills.includes('lg_calm_mind') && pressure) {
        a += (this.hooks.rebalanceV2 ? 3.5 : 5) * legendMultiplier(carrier, 'lg_calm_mind')
        if (markSkills) this.hooks.markSkill(carrier, 'lg_calm_mind', true, true)
      }
      if (carrier.skills.includes('ct_chokkaku_feint')) {
        a += 6 * skillTierMultiplier(carrier, 'ct_chokkaku_feint')
        if (markSkills) this.hooks.markSkill(carrier, 'ct_chokkaku_feint', true, true)
      }
      if (carrier.skills.includes('ct_sideline_dribble') && wing) {
        a += 5.5 * skillTierMultiplier(carrier, 'ct_sideline_dribble')
        if (markSkills) this.hooks.markSkill(carrier, 'ct_sideline_dribble', true, true)
      }
      if (carrier.skills.includes('ct_toho_link') && pressure > 0) {
        a += 4 * skillTierMultiplier(carrier, 'ct_toho_link')
        if (markSkills) this.hooks.markSkill(carrier, 'ct_toho_link', true, true)
      }
      if (defender.skills.includes('ct_power_tackle')) {
        d += 5.5 * skillTierMultiplier(defender, 'ct_power_tackle')
        if (markSkills) this.hooks.markSkill(defender, 'ct_power_tackle', true, true)
      }
      if (defender.skills.includes('ct_offside_trap')) {
        d += 5.5 * skillTierMultiplier(defender, 'ct_offside_trap')
        if (markSkills) this.hooks.markSkill(defender, 'ct_offside_trap', true, true)
      }
      if (defender.skills.includes('ct_chokkaku_feint') && wideZone(defender)) {
        d += 3.5 * skillTierMultiplier(defender, 'ct_chokkaku_feint')
        if (markSkills) this.hooks.markSkill(defender, 'ct_chokkaku_feint', true, true)
      }
      const rDrib = reserveDribbleAdjustments(carrier, defender, this.ratings.teamOf?.(carrier.side), this.ratings.teamOf?.(defender.side), pressure, markSkills ? this.hooks.markSkill : undefined)
      a += rDrib.a
      d += rDrib.d
      if (this.hooks.rebalanceV2) {
        const tf = tacticalCounterFlags(this.ratings.teamOf?.(carrier.side)?.instructions, this.ratings.teamOf?.(defender.side)?.instructions)
        if (tf) {
          const carrierProg = progressOf(carrier.side, carrier.x)
          const pes = !!this.hooks.simV2
          if (tf.counterVsHigh && carrierProg > 0.20) c += pes ? 9.5 : 4.5
          if (tf.highVsLow && carrierProg >= 0.48) c -= pes ? 8.5 : 4.0
          if (tf.slowShortVsPress && carrierProg < (pes ? 0.65 : 0.68) && (pes ? pressure > 0 : true)) c -= pes ? 4.5 : 6.5
          if (!pes && tf.pressVsSlowShort && carrierProg >= 0.45) c += 4.0
          if (tf.patientUnlockScale > 0 && carrierProg >= 0.48) c += 3.8 * tf.patientUnlockScale
          if (tf.wideVsNarrow && wing) c += 2.6
          if (tf.narrowFastVsWide && !wing && carrierProg >= 0.40) c += 2.0
        }
      }
      // 新版双人默契技（边路强突 / 撞墙摆脱 / 背身护球 / 上抢兜底 / 中路合围 / 禁区铁壁）
      if (this.ratings.chemistryBondBonusPct) {
        const carrierProg = progressOf(carrier.side, carrier.x)
        let atkBondPct = 0
        if (wing || carrierProg >= 0.5) {
          atkBondPct += this.ratings.chemistryBondBonusPct(carrier, ['flank_drive'], (mate) => distance(carrier, mate) <= 18)
        }
        atkBondPct += this.ratings.chemistryBondBonusPct(carrier, ['one_two_wall'], (mate) => distance(carrier, mate) <= 16) * 0.75
        if (pressure > 0 && carrierProg >= 0.5) {
          atkBondPct += this.ratings.chemistryBondBonusPct(carrier, ['hold_layoff'], (mate) => distance(carrier, mate) <= 18) * 0.75
        }
        if (atkBondPct > 0) a *= 1 + Math.min(20, atkBondPct) / 100

        const defProg = progressOf(defender.side, defender.x)
        let defBondPct = 0
        if (defProg < 0.55) defBondPct += this.ratings.chemistryBondBonusPct(defender, ['cover_tackle'])
        if (defProg >= 0.4) defBondPct += this.ratings.chemistryBondBonusPct(defender, ['counter_press'], (mate) => distance(defender, mate) <= 18)
        if (defProg < 0.28) defBondPct += this.ratings.chemistryBondBonusPct(defender, ['box_block'])
        if (defBondPct > 0) d *= 1 + Math.min(20, defBondPct) / 100
      }
      // S6 绿茵专项训练综合体（两翼走廊馆 1v1 摆脱 / 防线协同馆干净断球）
      if (this.hooks.positionComplexOf) {
        const atkComplex = this.hooks.positionComplexOf(carrier.side)
        if (atkComplex && carrier.position === 'W') {
          const b = positionComplexBonusFor(atkComplex, 'W')
          if (b.level > 0) a *= 1 + b.exec * 0.28 + (wing ? b.wWideDribble * 0.65 : 0)
        }
        const defComplex = this.hooks.positionComplexOf(defender.side)
        if (defComplex && defender.position === 'CB') {
          const b = positionComplexBonusFor(defComplex, 'CB')
          if (b.level > 0) d *= 1 + b.exec * 0.30 + b.cbCleanTackle * 0.65
        }
      }
    }
    if (debuffContact) {
      a -= this.debuffPenalty('duelAttack', debuffContact, carrier, markSkills, defender)
      d -= this.debuffPenalty('duelDefense', debuffContact, defender, markSkills, carrier)
    }
    if (defender.role === 'cb_stopper' || defender.role === 'cm_destroyer') c -= 1
    let traitDelta = 0
    const dribbler = starTraitOf(carrier.traitId)
    if (dribbler?.kind === 'dribble' && this.ratings.traitConditionMet(carrier, dribbler.when)) traitDelta += dribbler.success / 100
    const stopper = starTraitOf(defender.traitId)
    if (stopper?.kind === 'defend' && this.ratings.traitConditionMet(defender, stopper.when)) traitDelta -= stopper.success / 100
    const floor = 0.12
      + (carrier.skills.includes('lg_elastico') && !this.hooks.legacyRules ? 0.08 * legendMultiplier(carrier, 'lg_elastico') : 0)
      + (carrier.skills.includes('ct_chokkaku_feint') && !this.hooks.legacyRules ? 0.06 * skillTierMultiplier(carrier, 'ct_chokkaku_feint') : 0)
    if (carrier.skills.includes('lg_elastico') && markSkills && !this.hooks.legacyRules) this.hooks.markSkill(carrier, 'lg_elastico', true, true)
    let ageDribbleDelta = 0
    if (this.hooks.simV2) {
      if (carrier.age !== undefined) {
        const isGk = carrier.position === 'GK'
        const carrierProfile = ageProfileOf(carrier.age, isGk)
        const stamRatio = carrier.stamina / Math.max(1, carrier.maxStamina)
        const highInt = this.ratings.teamHighIntensity?.(carrier.side) ?? false
        ageDribbleDelta += carrierProfile.dribbleDelta + lowStaminaStabilityDelta(carrier.age, isGk, stamRatio, highInt)
      }
      if (defender.age !== undefined) {
        const isGk = defender.position === 'GK'
        const defenderProfile = ageProfileOf(defender.age, isGk)
        const stamRatio = defender.stamina / Math.max(1, defender.maxStamina)
        const highInt = this.ratings.teamHighIntensity?.(defender.side) ?? false
        ageDribbleDelta -= defenderProfile.tackleDelta + lowStaminaStabilityDelta(defender.age, isGk, stamRatio, highInt)
      }
    }
    const divisor = this.hooks.simV2 ? 22 : 30
    const duelSpread = this.spreadBalance?.duelSpread
    const duelDelta = duelSpread ? softenSpread(a - d + c, duelSpread) : a - d + c
    const dribbleVariance = markSkills ? this.hooks.satisfactionVariance?.(carrier, 'dribble') : undefined
    const p = satisfactionProbability(
      clamp(sigmoid(logit(0.72) + duelDelta / divisor) + traitDelta + ageDribbleDelta, floor, 0.95),
      carrier.satisfaction,
      dribbleVariance,
      floor,
      0.95,
    )
    if (!markSkills || !touchlineLockAt(defender, carrier)) return { p, a, d }
    const tier = styleImprintTier(defender.styleImprint!.xp)
    if (tier === 'learning') return { p, a, d, touchlineLock: true }
    // 防守站位按拦截模型的站位权重折入这一次对抗，不改变选人或接触距离。
    d += (this.hooks.simV2 ? 0.5 : 0.6) * (tier === 'gold' ? 4.5 : 5.5) + 0.3 * 2
    const boostedP = satisfactionProbability(
      clamp(sigmoid(logit(0.72) + (a - d + c) / divisor) + traitDelta + ageDribbleDelta, floor, 0.95),
      carrier.satisfaction,
      dribbleVariance,
      floor,
      0.95,
    )
    return { p, a, d, touchlineLock: true, cleanTackleBoost: Math.max(0, p - boostedP) }
  }

  /** 旧活动比赛恢复路径：只用于没有 rulesVersion 的存档。 */
  legacyShotModel(
    shooter: MatchPlayerState,
    team: MatchTeamState,
    opp: MatchTeamState,
    opts: { point: { x: number; y: number }; header: boolean; penalty: boolean; freeKick: boolean; foot?: 'left' | 'right' },
    markSkills = false,
  ): ShotModel {
    const target = { x: goalXOf(shooter.side), y: GOAL_Y }
    const dist = distance(opts.point, target)
    const gk = this.teamGoalkeeper(opp)
    const inBoxShot = inBox(shooter.side, opts.point)
    const weak = !opts.header && (opts.foot ? isWeakShotFoot(shooter, opts.foot) : weakFoot(shooter))
    let finishScore = opts.header
      ? 0.55 * this.ratings.eff(shooter, 'heading', { aerial: true, inBox: true }) + 0.25 * this.ratings.eff(shooter, 'shooting', { inBox: true }) + 0.2 * this.ratings.eff(shooter, 'composure', { inBox: true })
      : 0.75 * this.ratings.eff(shooter, 'shooting', { inBox: inBoxShot }) + 0.25 * this.ratings.eff(shooter, 'composure', { inBox: inBoxShot })
    if (weak) finishScore -= clamp(11 - this.ratings.eff(shooter, 'firstTouch') * 0.07 - (shooter.skills.includes('weak_foot') ? 3 * skillTierMultiplier(shooter, 'weak_foot') : 0), 2, 10)
    const pressure = this.nearestOpponent(opp, opts.point)
    const pressurePenalty = pressure ? Math.max(0, 6 - distance(pressure, opts.point)) * 0.8 : 0
    const anglePenalty = Math.max(0, Math.abs(opts.point.y - GOAL_Y) - 12) * 0.6
    let t = 0.54 + (finishScore - 55) / 150 - Math.max(0, dist - 10) * 0.011 - anglePenalty / 100 + (opts.header ? -0.03 : 0)
    let g = 0.38 + (finishScore - 55) / 170 - Math.max(0, dist - 12) * 0.004
    if (opts.penalty) {
      t = 0.7 + (finishScore - 50) / 180
      g = 0.5 + (finishScore - 50) / 220
    }
    if (shooter.skills.includes('box_hunter') && inBoxShot) {
      t += 0.04 * skillTierMultiplier(shooter, 'box_hunter')
      g += 0.03 * skillTierMultiplier(shooter, 'box_hunter')
      if (markSkills) this.hooks.markSkill(shooter, 'box_hunter', true, true)
    } else if (shooter.skills.includes('box_hunter') && markSkills) this.hooks.markSkill(shooter, 'box_hunter', false, false)
    if (shooter.skills.includes('long_shot') && !inBoxShot) {
      t += 0.035 * skillTierMultiplier(shooter, 'long_shot')
      g += 0.02 * skillTierMultiplier(shooter, 'long_shot')
      if (markSkills) this.hooks.markSkill(shooter, 'long_shot', true, true)
    } else if (shooter.skills.includes('long_shot') && markSkills) this.hooks.markSkill(shooter, 'long_shot', false, false)
    if (shooter.skills.includes('weak_foot') && weak) {
      t += 0.02 * skillTierMultiplier(shooter, 'weak_foot')
      if (markSkills) this.hooks.markSkill(shooter, 'weak_foot', true, true)
    } else if (shooter.skills.includes('weak_foot') && markSkills) this.hooks.markSkill(shooter, 'weak_foot', false, false)
    if (opts.penalty && shooter.skills.includes('penalty_specialist')) {
      t += 0.05 * skillTierMultiplier(shooter, 'penalty_specialist')
      g += 0.04 * skillTierMultiplier(shooter, 'penalty_specialist')
      if (markSkills) this.hooks.markSkill(shooter, 'penalty_specialist', true, true)
    }
    t -= pressurePenalty / 100
    t = clamp(t, 0.12, 0.93)
    const sealAngle = gk?.styleImprint?.id === 'seal-angle' && dist <= 15 && !opts.penalty && !opts.freeKick && !opts.header
      && distance(gk, { x: ownGoalXOf(gk.side), y: GOAL_Y }) <= 10
      && this.classifyShotChance(shooter, opp, opts.point, opts).type === 'clear_chance' ? gk.styleImprint : undefined
    let gkScore = gk
      ? 0.6 * this.ratings.eff(gk, 'reflexes', { oneOnOne: !!pressure && distance(pressure, gk) < 10 }) + 0.25 * this.ratings.eff(gk, 'defPos') + 0.15 * this.ratings.eff(gk, 'oneOnOne', { oneOnOne: true })
      : 45
    if (gk) {
      const gkOut = distance(gk, { x: ownGoalXOf(gk.side), y: GOAL_Y }) > 10
      if (gkOut) g += 0.1
      if (opts.penalty) gkScore = 0.55 * this.ratings.eff(gk, 'oneOnOne', { oneOnOne: true, penalty: true }) + 0.3 * this.ratings.eff(gk, 'reflexes') + 0.15 * this.ratings.eff(gk, 'defPos')
      if (gk.skills.includes('gk_reflexes')) {
        gkScore += 5 * skillTierMultiplier(gk, 'gk_reflexes')
        if (markSkills) this.hooks.markSkill(gk, 'gk_reflexes', true, true)
      }
    }
    let wallId: string | undefined
    if (sealAngle) gkScore += sealAngleBonus(sealAngle.xp, 0.15, 0.6)
    g = clamp(g - (gkScore - 55) / 200, 0.07, 0.82)
    let block = 0
    if (!opts.penalty) {
      const top = this.blockContact(opp,opts.point,target,true,false,!opts.freeKick)
      wallId=top?.wallId
      if (top) block = clamp(0.015 + Math.max(0, top.score - 30) * 0.008, 0.01, 0.42)
      if (opts.freeKick) block += 0.05
    }
    block = clamp(block, 0, 0.45)
    const onTarget = clamp(t, 0.05, 0.95)
    const goalGiven = clamp(g, 0.05, 0.95)
    const chance: ShotChanceDetail = { type: 'normal', label: '旧版规则', base: onTarget, floor: 0.05, ceiling: 0.95, goalBase: goalGiven, distance: dist, angle: this.goalAngle(opts.point, shooter.side), pressure: 0, blockers: 0, reason: 'legacy' }
    return { block, onTarget, goalGivenOnTarget: goalGiven, ...(wallId ? {wallId}:{}), pGoal: (1 - block) * onTarget * goalGiven, finishScore, gkScore, distance: dist, chance, ...(sealAngle && gk ? { sealAngleKeeperId: gk.id } : {}) }
  }

  shotChanceValue(type: ShotChanceDetail['type']): number {
    return { open_goal: 0.95, clear_chance: 0.82, box_open: 0.58, normal: 0.3, difficult: 0.08, penalty: 0.78, header: 0.4, free_kick: 0.15 }[type]
  }

  goalAngle(point: { x: number; y: number }, side: MatchSide): number {
    const dx = Math.max(0.2, Math.abs(goalXOf(side) - point.x))
    const top = Math.atan2(GOAL_Y - GOAL_WIDTH / 2 - point.y, dx)
    const bottom = Math.atan2(GOAL_Y + GOAL_WIDTH / 2 - point.y, dx)
    return Math.abs(bottom - top) * 180 / Math.PI
  }

  classifyShotChance(
    shooter: MatchPlayerState,
    opp: MatchTeamState,
    point: { x: number; y: number },
    opts: { header: boolean; penalty: boolean; freeKick: boolean },
  ): ShotChanceDetail {
    const target = { x: goalXOf(shooter.side), y: GOAL_Y }
    const dist = distance(point, target)
    const angle = this.goalAngle(point, shooter.side)
    const gk = this.teamGoalkeeper(opp)
    const gkOut = !gk || distance(gk, { x: ownGoalXOf(gk.side), y: GOAL_Y }) > 10
    const outfield = opp.players.filter((player) => player.onPitch && player.position !== 'GK')
    // 只有球门侧（或贴身 3.6m 内能伸脚/施压干扰）的防守者才算真正压迫/破坏单刀；
    // 被明显甩在身后（>2m 且距离 >3.6m）的追防者不应把干净单刀降级。
    const dir = dirOf(shooter.side)
    const threats = outfield.filter((player) => (player.x - point.x) * dir >= (this.hooks.rebalanceV2 ? -2.0 : -1.5) || distance(player, point) <= (this.hooks.rebalanceV2 ? 3.6 : 3))
    const nearest = threats.length ? Math.min(...threats.map((player) => distance(player, point))) : 99
    const blockers = this.findBlockers(opp, point, target).length
    const pressure = clamp((7 - nearest) / 7, 0, 1)
    const mk = (type: ShotChanceDetail['type'], label: string, base: number, floor: number, ceiling: number, goalBase: number, reason: string): ShotChanceDetail => ({
      type, label, base, floor, ceiling, goalBase, distance: dist, angle, pressure, blockers, reason,
    })
    if (opts.penalty) {
      return this.hooks.simV2
        ? mk('penalty', '点球', 0.91, 0.64, 0.98, 0.84, '点球，仅门将和主罚者')
        : mk('penalty', '点球', 0.7, 0.68, 0.95, 0.5, '点球，仅门将和主罚者')
    }
    if (opts.freeKick) {
      if (this.hooks.simV2) {
        // 19 米以内最好罚，越远射正和破门都越难；校准至真实足球 ~5.5%–7% 常规直接任意球转化率。
        const far = Math.max(0, dist - 19)
        return mk('free_kick', '任意球', clamp(0.36 - far * 0.011, 0.22, 0.36), 0.1, 0.72, clamp(0.24 - far * 0.005, 0.16, 0.24), '直接任意球，有人墙和距离影响')
      }
      // 20 米以内最好罚，越远射正和破门都越难。
      const far = Math.max(0, dist - 20)
      return mk('free_kick', '任意球', clamp(0.46 - far * 0.008, 0.3, 0.46), 0.1, 0.75, clamp(0.3 - far * 0.003, 0.24, 0.3), '直接任意球，有人墙和距离影响')
    }
    if (opts.header) return mk('header', '头球', 0.5, 0.2, 0.88, this.hooks.rebalanceV2 ? 0.34 : 0.36, '头球，使用头球与镇定')
    if (dist <= 8 && angle >= 35 && nearest > 8 && blockers === 0 && gkOut) {
      return mk('open_goal', '近距空门', 0.94, 0.9, 0.99, 0.82, '近距离、角度开放、门将未覆盖')
    }
    if (dist <= 16 && angle >= 24 && nearest > 6.5 && blockers === 0) {
      // 接近空门时把单刀参数连续抬高，避免 8 米边界跳变；rebalanceV2 下对齐真实足球单刀转化。
      // PES 射门频次显著高于快算引擎，单刀基线取 0.42；快算取 0.48 以兼顾低/中分阵容与欧冠顶配。
      const nearOpen = clamp((10 - dist) / 2, 0, 1) * clamp((nearest - 6) / 2, 0, 1) * clamp((angle - 30) / 5, 0, 1)
      if (this.hooks.rebalanceV2) {
        const goalBase = this.hooks.simV2 ? 0.42 : 0.48
        const base = (this.hooks.simV2 ? 0.78 : 0.82) + 0.11 * nearOpen
        const floor = (this.hooks.simV2 ? 0.70 : 0.74) + 0.15 * nearOpen
        return mk('clear_chance', '干净单刀', base, floor, 0.95, goalBase, '距门近、角度开放、外场防守来不及干扰')
      }
      return mk('clear_chance', '干净单刀', 0.85 + 0.09 * nearOpen, 0.78 + 0.12 * nearOpen, 0.97, 0.6, '距门近、角度开放、外场防守来不及干扰')
    }
    if (dist <= 18 && angle >= 18 && nearest > 4.5 && blockers === 0) {
      const nearClear = clamp((18 - dist) / 2, 0, 1) * clamp((nearest - 5) / 1.5, 0, 1) * clamp((angle - 20) / 4, 0, 1)
      if (this.hooks.rebalanceV2) {
        const goalBase = this.hooks.simV2 ? 0.32 : 0.36
        const base = (this.hooks.simV2 ? 0.72 : 0.75) + 0.07 * nearClear
        const floor = (this.hooks.simV2 ? 0.58 : 0.62) + 0.12 * nearClear
        return mk('box_open', '禁区空位', base, floor, 0.93, goalBase, '禁区内空位，仍有门将')
      }
      return mk('box_open', '禁区空位', 0.77 + 0.08 * nearClear, 0.65 + 0.13 * nearClear, 0.95, 0.48, '禁区内空位，仍有门将')
    }
    if (dist <= 26 && angle >= 12) {
      const nearBox = clamp((20 - dist) / 2, 0, 1)
      const base = this.hooks.rebalanceV2
        ? clamp(0.53 - Math.max(0, dist - 20) * 0.02 - (nearest <= 4 ? 0.06 : 0) + 0.10 * nearBox, 0.38, 0.64)
        : clamp(0.62 - Math.max(0, dist - 20) * 0.02 - (nearest <= 4 ? 0.06 : 0) + 0.17 * nearBox, 0.47, 0.72)
      const floor = this.hooks.rebalanceV2 ? 0.28 + 0.24 * nearBox : 0.35 + 0.3 * nearBox
      let goalBase = this.hooks.normalShotGoalBase ?? 0.38
      let onTarget = base
      let onTargetFloor = floor
      // opt-in 平衡版本：把「禁区里没有完全空位就一律 0.22」的 0/1 断崖换成连续质量分。
      // 只有落在 normal 档的近距禁区射门受影响（clear_chance / box_open 命中时上面已提前返回），
      // 所以既有干净单刀的数量不会被抬高。
      const space = this.balance?.shotSpace
      if (space) {
        const closeQ = clamp((18 - dist) / 8, 0, 1)
        const spaceQ = clamp((nearest - space.tightNearest) / Math.max(1e-6, space.openNearest - space.tightNearest), 0, 1)
        const blockQ = blockers === 0
          ? space.blockOpen
          : Math.max(space.blockFloor, space.blockOpen - space.blockStep * blockers)
        const quality = closeQ * (space.spaceFloor + (1 - space.spaceFloor) * spaceQ) * blockQ
        if (quality > 0) {
          // 连续收敛到「禁区空位」档：goalBase 向 box_open 靠拢，射正 base / floor 同向小幅抬升。
          const openGoalBase = this.hooks.rebalanceV2 ? 0.32 : 0.48
          const openBase = this.hooks.rebalanceV2 ? 0.72 : 0.77
          goalBase += (openGoalBase - goalBase) * quality * space.goalShare
          onTarget += (Math.max(openBase, onTarget) - onTarget) * quality * space.onTargetShare
          onTargetFloor += (openBase - onTargetFloor) * quality * space.onTargetShare
        }
      }
      return mk('normal', '普通射门', onTarget, onTargetFloor, 0.9, goalBase, nearest <= 4 ? '有贴身干扰的普通射门' : '角度尚可的普通射门')
    }
    const nearNormal = clamp((34 - dist) / 8, 0, 1)
    const base = clamp(0.6 - Math.max(0, dist - 20) * 0.023 - Math.max(0, 16 - angle) * 0.004, 0.16, 0.6)
    return mk('difficult', '困难射门', base, 0.05 + 0.3 * nearNormal, 0.75 + 0.15 * nearNormal, 0.23 + 0.15 * nearNormal, '距离远、角度小或有封堵')
  }

  shotModel(
    shooter: MatchPlayerState,
    team: MatchTeamState,
    opp: MatchTeamState,
    opts: { point: { x: number; y: number }; header: boolean; penalty: boolean; freeKick: boolean; foot?: 'left' | 'right'; wingDelivery?: boolean },
    markSkills = false,
  ): ShotModel {
    if (this.hooks.legacyRules) return this.legacyShotModel(shooter, team, opp, opts, markSkills)
    const target = { x: goalXOf(shooter.side), y: GOAL_Y }
    const dist = distance(opts.point, target)
    const gk = this.teamGoalkeeper(opp)
    const inBoxShot = inBox(shooter.side, opts.point)
    const weak = !opts.header && (opts.foot ? isWeakShotFoot(shooter, opts.foot) : weakFoot(shooter))
    const chance = this.classifyShotChance(shooter, opp, opts.point, opts)
    const simV2 = !!this.hooks.simV2
    const effShoot = this.ratings.eff(shooter, 'shooting', { inBox: inBoxShot })
    const effComp = this.ratings.eff(shooter, 'composure', { inBox: inBoxShot, penalty: opts.penalty })
    let finishScore: number
    let precision: number
    let nearestDef: MatchPlayerState | null = null
    if (simV2) {
      if (opts.penalty) {
        // 点球高度考验镇定：射术与镇定各占 50%
        finishScore = 0.50 * effShoot + 0.50 * effComp
        precision = 0.50 * this.ratings.eff(shooter, 'shooting') + 0.50 * this.ratings.eff(shooter, 'composure', { penalty: true })
      } else if (opts.header) {
        // 头球攻门体现力量卡位优势
        finishScore = 0.45 * this.ratings.eff(shooter, 'heading', { aerial: true, inBox: true })
          + 0.25 * this.ratings.eff(shooter, 'strength', { aerial: true })
          + 0.15 * effShoot + 0.15 * effComp
        precision = 0.65 * this.ratings.eff(shooter, 'heading') + 0.35 * this.ratings.eff(shooter, 'composure')
      } else if (opts.freeKick) {
        finishScore = 0.65 * effShoot + 0.35 * effComp
        precision = 0.65 * this.ratings.eff(shooter, 'shooting') + 0.35 * this.ratings.eff(shooter, 'composure')
      } else if (chance.type === 'clear_chance' || chance.type === 'box_open') {
        // 单刀与禁区空位良机：镇定权重提升至 40%
        finishScore = 0.60 * effShoot + 0.40 * effComp
        precision = 0.60 * this.ratings.eff(shooter, 'shooting') + 0.40 * this.ratings.eff(shooter, 'composure')
      } else {
        finishScore = 0.70 * effShoot + 0.30 * effComp
        precision = 0.68 * this.ratings.eff(shooter, 'shooting') + 0.32 * this.ratings.eff(shooter, 'composure')
      }
      // 贴身受压射门：按射手 vs 贴身防守人/门将的相对差值结算（零和），高评分均势对抗不虚高进球
      if (!opts.penalty && !opts.freeKick && chance.pressure > 0.15) {
        let bestD = Infinity
        const dir = dirOf(shooter.side)
        for (const p of opp.players) {
          if (!p.onPitch || p.position === 'GK') continue
          const d = distance(p, opts.point)
          // 被甩在身后的追防者不构成贴身压迫（与 classifyShotChance 的球门侧判定一致）。
          if ((p.x - opts.point.x) * dir < -1.5 && d > 3) continue
          if (d < bestD) { bestD = d; nearestDef = p }
        }
        const defStr = nearestDef ? this.ratings.eff(nearestDef, 'strength') : 50
        const defTkl = nearestDef ? this.ratings.eff(nearestDef, 'tackling') : 50
        const gkComp = gk ? this.ratings.eff(gk, 'composure') : defTkl
        const effStr = this.ratings.eff(shooter, 'strength')
        const effDrib = this.ratings.eff(shooter, 'dribbling')
        const pressDelta = ((effComp - (0.5 * defTkl + 0.5 * gkComp)) * 0.18
          + (effStr - defStr) * 0.22
          + (opts.header ? 0 : (effDrib - defTkl) * 0.16)) * chance.pressure
        finishScore += clamp(pressDelta, -14, 14)
      }
      // 禁区内抢点跑位脱身：射手无球跑位 vs 最近防守者防守站位（零和）
      if (this.hooks.rebalanceV2 && inBoxShot && !opts.penalty && !opts.freeKick) {
        const marker = nearestDef ?? this.nearestOpponent(opp, opts.point, true)
        if (marker) {
          const offGain = clamp((this.ratings.eff(shooter, 'offBall', { inBox: true }) - this.ratings.eff(marker, 'defPos')) * 0.26, -10, 10)
          finishScore += offGain
          if (markSkills && shooter.skills.includes('lg_off_ball_iq')) {
            this.hooks.markSkill(shooter, 'lg_off_ball_iq', true, true)
          }
        }
      }
    } else {
      finishScore = opts.header
        ? 0.55 * this.ratings.eff(shooter, 'heading', { aerial: true, inBox: true }) + 0.25 * this.ratings.eff(shooter, 'shooting', { inBox: true }) + 0.2 * this.ratings.eff(shooter, 'composure', { inBox: true })
        : 0.75 * effShoot + 0.25 * effComp
      precision = opts.header
        ? 0.7 * this.ratings.eff(shooter, 'heading') + 0.3 * this.ratings.eff(shooter, 'composure')
        : 0.7 * this.ratings.eff(shooter, 'shooting') + 0.3 * this.ratings.eff(shooter, 'composure', { penalty: opts.penalty })
    }
    if (weak) finishScore -= clamp(11 - this.ratings.eff(shooter, 'firstTouch') * 0.07 - (shooter.skills.includes('weak_foot') ? 3 * skillTierMultiplier(shooter, 'weak_foot') : 0), 2, 10)
    // opt-in 平衡版本：射正项以 ~42 为原点重新居中，低评分球队不再恒吃固定惩罚。
    const accuracy = simV2 && !opts.penalty ? this.balance?.shotAccuracy : undefined
    const precisionCenter = accuracy?.center ?? 50
    const precisionSlope = accuracy?.slope ?? 0.002
    const precisionClamp = accuracy?.clamp ?? 0.1
    const attributeAdjust = simV2
      ? (opts.penalty
        ? clamp((precision - 50) * 0.0042, -0.20, 0.12)
        : clamp((precision - precisionCenter) * precisionSlope + (nearestDef ? (effComp - (0.5 * this.ratings.eff(nearestDef, 'tackling') + 0.5 * this.ratings.eff(nearestDef, 'composure'))) * 0.0014 * chance.pressure : 0), -precisionClamp, precisionClamp))
      : clamp((precision - 50) * 0.002, -0.1, 0.1)
    const weakAdjust = weak ? -0.02 : 0
    let onTarget = clamp(chance.base + attributeAdjust + weakAdjust, chance.floor, chance.ceiling)
    let goalGiven = chance.goalBase
    let gkScore = 45
    const noKeeper = !gk
    const gkOut = !!gk && distance(gk, { x: ownGoalXOf(gk.side), y: GOAL_Y }) > 10
    const keeperInPosition = !!gk && !gkOut
    const sealAngle = keeperInPosition && gk.styleImprint?.id === 'seal-angle' && chance.type === 'clear_chance' && dist <= 15 ? gk.styleImprint : undefined
    const debuffContact: DebuffContact | undefined = !opts.penalty && !opts.freeKick && (hasShopDebuff(shooter) || opp.players.some(hasShopDebuff))
      ? { kind: 'shot', point: opts.point, distance: dist, angle: chance.angle, header: opts.header, keeperInPosition, inBox: inBoxShot }
      : undefined
    if (gk) {
      if (gkOut) {
        // 已失位的门将不能隔空用高属性扑救；只保留很小的回追影响。
        gkScore = 25
        goalGiven += chance.type === 'open_goal' ? 0.12 : 0.06
      } else {
        const oneOnOne = chance.type === 'clear_chance'
        if (simV2) {
          if (opts.penalty) {
            // 门将扑点融入镇定（沉住气判断方向）
            gkScore = 0.35 * this.ratings.eff(gk, 'oneOnOne', { oneOnOne: true, penalty: true })
              + 0.35 * this.ratings.eff(gk, 'reflexes')
              + 0.30 * this.ratings.eff(gk, 'composure', { penalty: true })
          } else if (oneOnOne) {
            gkScore = 0.40 * this.ratings.eff(gk, 'oneOnOne', { oneOnOne: true })
              + 0.35 * this.ratings.eff(gk, 'reflexes')
              + 0.25 * this.ratings.eff(gk, 'composure')
          } else {
            // 常规扑救同样接入镇定主属性（减少隐藏属性 defPos 占比，让门将镇定真正起效）
            gkScore = 0.60 * this.ratings.eff(gk, 'reflexes', { oneOnOne: false })
              + 0.30 * this.ratings.eff(gk, 'composure')
              + 0.10 * this.ratings.eff(gk, 'defPos')
          }
        } else {
          gkScore = oneOnOne || opts.penalty
            ? 0.55 * this.ratings.eff(gk, 'oneOnOne', { oneOnOne: true, penalty: opts.penalty }) + 0.3 * this.ratings.eff(gk, 'reflexes') + 0.15 * this.ratings.eff(gk, 'defPos')
            : 0.65 * this.ratings.eff(gk, 'reflexes', { oneOnOne: false }) + 0.35 * this.ratings.eff(gk, 'defPos')
        }
      }
      if (sealAngle) gkScore += sealAngleBonus(sealAngle.xp, simV2 ? 0.40 : 0.55, simV2 ? 0.35 : 0.30)
      if (!this.hooks.legacyRules && !gkOut && chance.type === 'clear_chance' && gk.skills.includes('gk_close_down')) {
        gkScore += 5 * skillTierMultiplier(gk, 'gk_close_down')
        if (markSkills) this.hooks.markSkill(gk, 'gk_close_down', true, true)
      }
      if (gk.skills.includes('gk_reflexes')) {
        if (!gkOut) gkScore += 5 * skillTierMultiplier(gk, 'gk_reflexes')
        if (markSkills) this.hooks.markSkill(gk, 'gk_reflexes', true, true)
      }
      if (simV2 && !this.hooks.legacyRules && (gk.skills.includes('gk_sweeper') || gk.role === 'gk_sweeper')) {
        if (!gkOut) {
          const hasSkill = gk.skills.includes('gk_sweeper')
          const bonus = hasSkill
            ? ((chance.type === 'clear_chance' || chance.type === 'box_open') ? 5 : 2.5) * skillTierMultiplier(gk, 'gk_sweeper')
            : ((chance.type === 'clear_chance' || chance.type === 'box_open') ? 2.8 : 1.2)
          gkScore += bonus
          if (hasSkill && markSkills) this.hooks.markSkill(gk, 'gk_sweeper', true, true)
        } else if (gk.skills.includes('gk_sweeper') && markSkills) this.hooks.markSkill(gk, 'gk_sweeper', false, false)
      }
      if (opts.penalty && markSkills && !this.hooks.legacyRules) {
        if (shooter.skills.includes('sh_aux_penalty_calm')) this.hooks.markSkill(shooter, 'sh_aux_penalty_calm', true, true)
        if (!gkOut && gk.skills.includes('sh_aux_penalty_calm')) this.hooks.markSkill(gk, 'sh_aux_penalty_calm', true, true)
      }
      if (!this.hooks.legacyRules) {
        if (gk.skills.includes('sh_gk_long_save')) {
          if (!gkOut && !inBoxShot && !opts.penalty) {
            gkScore += 6 * skillTierMultiplier(gk, 'sh_gk_long_save')
            if (markSkills) this.hooks.markSkill(gk, 'sh_gk_long_save', true, true)
          } else if (markSkills) this.hooks.markSkill(gk, 'sh_gk_long_save', false, false)
        }
        if (gk.skills.includes('sh_gk_penalty')) {
          if (!gkOut && opts.penalty) {
            gkScore += 6 * skillTierMultiplier(gk, 'sh_gk_penalty')
            if (markSkills) this.hooks.markSkill(gk, 'sh_gk_penalty', true, true)
          } else if (this.hooks.rebalanceV2 && !gkOut && !opts.penalty && (chance.type === 'clear_chance' || (inBoxShot && dist <= 12))) {
            gkScore += 2.5 * skillTierMultiplier(gk, 'sh_gk_penalty')
            if (markSkills) this.hooks.markSkill(gk, 'sh_gk_penalty', true, true)
          } else if (markSkills) this.hooks.markSkill(gk, 'sh_gk_penalty', false, false)
        }
        if (gk.skills.includes('sh_gk_box_command')) {
          if (!gkOut && inBoxShot && dist <= 12 && !opts.penalty) {
            gkScore += 5 * skillTierMultiplier(gk, 'sh_gk_box_command')
            if (markSkills) this.hooks.markSkill(gk, 'sh_gk_box_command', true, true)
          } else if (markSkills) this.hooks.markSkill(gk, 'sh_gk_box_command', false, false)
        }
        if (gk.skills.includes('sh_gk_aerial_save')) {
          if (!gkOut && opts.header) {
            gkScore += 6 * skillTierMultiplier(gk, 'sh_gk_aerial_save')
            if (markSkills) this.hooks.markSkill(gk, 'sh_gk_aerial_save', true, true)
          } else if (markSkills) this.hooks.markSkill(gk, 'sh_gk_aerial_save', false, false)
        }
        if (gk.skills.includes('ct_sggk')) {
          if (!gkOut) {
            gkScore += 6.5 * skillTierMultiplier(gk, 'ct_sggk')
            if (markSkills) this.hooks.markSkill(gk, 'ct_sggk', true, true)
          } else if (markSkills) this.hooks.markSkill(gk, 'ct_sggk', false, false)
        }
        if (gk.skills.includes('ct_triangle_jump')) {
          if (!gkOut && !opts.penalty && (chance.type === 'clear_chance' || chance.type === 'box_open' || (inBoxShot && dist <= 12))) {
            gkScore += 6 * skillTierMultiplier(gk, 'ct_triangle_jump')
            if (markSkills) this.hooks.markSkill(gk, 'ct_triangle_jump', true, true)
          } else if (markSkills) this.hooks.markSkill(gk, 'ct_triangle_jump', false, false)
        }
      }
      if (!this.hooks.legacyRules) {
        const gkDistOwnGoal = distance(gk, { x: ownGoalXOf(gk.side), y: GOAL_Y })
        if (shooter.skills.includes('lg_chip')) {
          if (gkOut && dist > 10) {
            const m = legendMultiplier(shooter, 'lg_chip')
            goalGiven += 0.12 * m
            if (markSkills) this.hooks.markSkill(shooter, 'lg_chip', true, true)
          } else if (this.hooks.rebalanceV2 && gkDistOwnGoal > 6.5 && dist > 8 && !opts.penalty && !opts.header) {
            const m = legendMultiplier(shooter, 'lg_chip')
            goalGiven += 0.06 * m
            if (markSkills) this.hooks.markSkill(shooter, 'lg_chip', true, true)
          }
        }
        if (shooter.skills.includes('lg_halfway_lob')) {
          if (gkOut && dist > 25) {
            const m = legendMultiplier(shooter, 'lg_halfway_lob')
            goalGiven += 0.25 * m
            if (markSkills) this.hooks.markSkill(shooter, 'lg_halfway_lob', true, true)
          } else if (this.hooks.rebalanceV2 && gkDistOwnGoal > 16 && dist > 18 && !opts.penalty && !opts.header) {
            const m = legendMultiplier(shooter, 'lg_halfway_lob')
            goalGiven += 0.12 * m
            if (markSkills) this.hooks.markSkill(shooter, 'lg_halfway_lob', true, true)
          }
        }
        if (shooter.skills.includes('lg_cannon_shot')) {
          const m = legendMultiplier(shooter, 'lg_cannon_shot')
          gkScore -= 4 * m
          if (markSkills) this.hooks.markSkill(shooter, 'lg_cannon_shot', true, true)
        }
        if (shooter.skills.includes('ct_tiger_shot') && !opts.header && !opts.penalty) {
          gkScore -= 5 * skillTierMultiplier(shooter, 'ct_tiger_shot')
          if (markSkills) this.hooks.markSkill(shooter, 'ct_tiger_shot', true, true)
        }
      }
    } else {
      goalGiven = 1
    }
    const rShot = !this.hooks.legacyRules
      ? reserveShotAdjustments(
        shooter, gk, keeperInPosition, team, opp, opts, inBoxShot, dist, chance.angle, chance.pressure, chance.type,
        (this.ratings.scoreOf?.(team.side) ?? 0) > (this.ratings.scoreOf?.(opp.side) ?? 0),
        (this.ratings.scoreOf?.(opp.side) ?? 0) > (this.ratings.scoreOf?.(team.side) ?? 0),
        markSkills ? this.hooks.markSkill : undefined,
      )
      : { onTarget: 0, goalGiven: 0, gkScore: 0 }
    if (gk) gkScore += rShot.gkScore
    if (debuffContact && gk) {
      finishScore -= this.debuffPenalty('shotFinish', debuffContact, shooter, markSkills, gk)
      gkScore -= this.debuffPenalty('keeperSave', debuffContact, gk, markSkills, shooter)
    }
    const finishSlope = simV2 && opts.penalty ? 0.0055 : 0.003
    const shotSpread = !opts.penalty ? this.spreadBalance?.shotSpread : undefined
    const finishDelta = shotSpread ? softenSpread(finishScore - gkScore, shotSpread) : finishScore - gkScore
    goalGiven = clamp(goalGiven + finishDelta * finishSlope, 0.05, 0.95)
    if (noKeeper || chance.type === 'open_goal') goalGiven = 1
    const preSkillOnTarget = onTarget
    const preSkillGoalGiven = goalGiven
    onTarget += rShot.onTarget
    goalGiven += rShot.goalGiven
    if (this.hooks.brawlGoalScale && this.hooks.brawlGoalScale > 1.05 && !opts.penalty) {
      const extra = Math.min(1, this.hooks.brawlGoalScale - 1)
      onTarget = clamp(onTarget + 0.16 * extra, chance.floor, 0.96)
      goalGiven = clamp(goalGiven + 0.24 * extra, 0.05, 0.95)
    }
    if (this.hooks.brawlLongShotBoost && !inBoxShot && !opts.penalty && !opts.freeKick) {
      onTarget = clamp(onTarget + 0.18, chance.floor, 0.92)
      goalGiven = clamp(goalGiven + 0.22, 0.05, 0.92)
    }
    if (shooter.skills.includes('box_hunter') && inBoxShot) {
      const m = skillTierMultiplier(shooter, 'box_hunter')
      onTarget += (this.hooks.rebalanceV2 ? 0.025 : 0.04) * m
      goalGiven += (this.hooks.rebalanceV2 ? 0.02 : 0.03) * m
      if (markSkills) this.hooks.markSkill(shooter, 'box_hunter', true, true)
    } else if (shooter.skills.includes('box_hunter')) {
      if (markSkills) this.hooks.markSkill(shooter, 'box_hunter', false, false)
    }
    if (shooter.skills.includes('long_shot') && !inBoxShot && !(simV2 && opts.freeKick)) {
      onTarget += 0.035 * skillTierMultiplier(shooter, 'long_shot')
      goalGiven += 0.02 * skillTierMultiplier(shooter, 'long_shot')
      if (markSkills) this.hooks.markSkill(shooter, 'long_shot', true, true)
    } else if (shooter.skills.includes('long_shot')) {
      if (markSkills) this.hooks.markSkill(shooter, 'long_shot', false, false)
    }
    if (shooter.skills.includes('weak_foot') && weak) {
      onTarget += 0.02 * skillTierMultiplier(shooter, 'weak_foot')
      if (markSkills) this.hooks.markSkill(shooter, 'weak_foot', true, true)
    } else if (shooter.skills.includes('weak_foot')) {
      if (markSkills) this.hooks.markSkill(shooter, 'weak_foot', false, false)
    }
    if (shooter.skills.includes('penalty_specialist')) {
      if (opts.penalty) {
        onTarget += 0.05 * skillTierMultiplier(shooter, 'penalty_specialist')
        goalGiven += 0.04 * skillTierMultiplier(shooter, 'penalty_specialist')
        if (markSkills) this.hooks.markSkill(shooter, 'penalty_specialist', true, true)
      } else if (this.hooks.rebalanceV2 && !opts.header && ((inBoxShot && chance.pressure < 0.25) || opts.freeKick)) {
        const m = skillTierMultiplier(shooter, 'penalty_specialist')
        onTarget += 0.015 * m
        goalGiven += 0.015 * m
        if (markSkills) this.hooks.markSkill(shooter, 'penalty_specialist', true, true)
      }
    }
    if (!this.hooks.legacyRules) {
      if (shooter.skills.includes('lg_low_drive') && inBoxShot && !opts.header && !opts.penalty) {
        const m = legendMultiplier(shooter, 'lg_low_drive')
        onTarget += 0.03 * m
        goalGiven += 0.02 * m
        if (markSkills) this.hooks.markSkill(shooter, 'lg_low_drive', true, true)
      }
      if (opts.header && shooter.skills.includes('lg_diving_header')) {
        const m = legendMultiplier(shooter, 'lg_diving_header')
        onTarget += 0.05 * m
        goalGiven += 0.03 * m
        if (markSkills) this.hooks.markSkill(shooter, 'lg_diving_header', true, true)
      }
      if (opts.header && shooter.skills.includes('lg_bicycle')) {
        const m = legendMultiplier(shooter, 'lg_bicycle')
        onTarget += 0.04 * m
        if (markSkills) this.hooks.markSkill(shooter, 'lg_bicycle', true, true)
      }
      if (weak && shooter.skills.includes('lg_rabona')) {
        const m = legendMultiplier(shooter, 'lg_rabona')
        onTarget += 0.02 * m
        if (markSkills) this.hooks.markSkill(shooter, 'lg_rabona', true, true)
      }
      if (opts.freeKick && shooter.skills.includes('lg_knuckleball')) {
        const m = legendMultiplier(shooter, 'lg_knuckleball')
        onTarget += 0.14 * m
        goalGiven += 0.10 * m
        if (markSkills) this.hooks.markSkill(shooter, 'lg_knuckleball', true, true)
      }
      if (dist >= 20 && !(simV2 && opts.freeKick) && shooter.skills.includes('lg_rising_shot')) {
        const m = legendMultiplier(shooter, 'lg_rising_shot')
        goalGiven += 0.03 * m
        if (markSkills) this.hooks.markSkill(shooter, 'lg_rising_shot', true, true)
      }
      if (inBoxShot && shooter.skills.includes('lg_volley')) {
        const m = legendMultiplier(shooter, 'lg_volley')
        onTarget += 0.05 * m
        if (markSkills) this.hooks.markSkill(shooter, 'lg_volley', true, true)
      }
      if (!inBoxShot && !(simV2 && opts.freeKick) && shooter.skills.includes('lg_super_long_shot')) {
        const m = legendMultiplier(shooter, 'lg_super_long_shot')
        onTarget += 0.02 * m
        goalGiven += 0.02 * m
        if (markSkills) this.hooks.markSkill(shooter, 'lg_super_long_shot', true, true)
      }
      if (shooter.skills.includes('sh_cut_in_shot')) {
        if (!opts.header && !opts.penalty && !opts.freeKick && dist >= 14 && dist <= 24 && Math.abs(opts.point.y - GOAL_Y) > 8) {
          const m = skillTierMultiplier(shooter, 'sh_cut_in_shot')
          onTarget += 0.035 * m
          goalGiven += 0.02 * m
          if (markSkills) this.hooks.markSkill(shooter, 'sh_cut_in_shot', true, true)
        } else if (markSkills) this.hooks.markSkill(shooter, 'sh_cut_in_shot', false, false)
      }
      if (shooter.skills.includes('sh_clinical_1v1')) {
        if (!opts.penalty && !opts.freeKick && (chance.type === 'clear_chance' || chance.type === 'box_open')) {
          goalGiven += 0.045 * skillTierMultiplier(shooter, 'sh_clinical_1v1')
          if (markSkills) this.hooks.markSkill(shooter, 'sh_clinical_1v1', true, true)
        } else if (markSkills) this.hooks.markSkill(shooter, 'sh_clinical_1v1', false, false)
      }
      if (shooter.skills.includes('sh_power_header')) {
        if (opts.header) {
          const m = skillTierMultiplier(shooter, 'sh_power_header')
          onTarget += 0.035 * m
          goalGiven += 0.025 * m
          if (markSkills) this.hooks.markSkill(shooter, 'sh_power_header', true, true)
        } else if (markSkills) this.hooks.markSkill(shooter, 'sh_power_header', false, false)
      }
      if (shooter.skills.includes('sh_free_kick')) {
        if (opts.freeKick) {
          const m = skillTierMultiplier(shooter, 'sh_free_kick')
          onTarget += 0.11 * m
          goalGiven += 0.07 * m
          if (markSkills) this.hooks.markSkill(shooter, 'sh_free_kick', true, true)
        } else if (markSkills) this.hooks.markSkill(shooter, 'sh_free_kick', false, false)
      }
      if (shooter.skills.includes('sh_poised_finish')) {
        if (!opts.penalty && !opts.freeKick && chance.pressure > 0.3) {
          const m = skillTierMultiplier(shooter, 'sh_poised_finish')
          onTarget += 0.035 * m
          goalGiven += 0.025 * m
          if (markSkills) this.hooks.markSkill(shooter, 'sh_poised_finish', true, true)
        } else if (markSkills) this.hooks.markSkill(shooter, 'sh_poised_finish', false, false)
      }
      if (shooter.skills.includes('sh_tight_angle')) {
        if (!opts.penalty && !opts.freeKick && chance.angle < 36) {
          const m = skillTierMultiplier(shooter, 'sh_tight_angle')
          onTarget += 0.045 * m
          goalGiven += 0.03 * m
          if (markSkills) this.hooks.markSkill(shooter, 'sh_tight_angle', true, true)
        } else if (markSkills) this.hooks.markSkill(shooter, 'sh_tight_angle', false, false)
      }
      if (simV2 && !opts.penalty && !opts.freeKick) {
        if (shooter.skills.includes('lg_calm_mind') && chance.pressure > 0.2) {
          const m = legendMultiplier(shooter, 'lg_calm_mind')
          onTarget += (this.hooks.rebalanceV2 ? 0.03 : 0.045) * m
          goalGiven += (this.hooks.rebalanceV2 ? 0.025 : 0.035) * m
          if (markSkills) this.hooks.markSkill(shooter, 'lg_calm_mind', true, true)
        }
        if (shooter.skills.includes('lg_opportunist') && (inBoxShot || chance.type === 'clear_chance' || chance.type === 'box_open')) {
          const m = legendMultiplier(shooter, 'lg_opportunist')
          onTarget += 0.045 * m
          goalGiven += 0.04 * m
          if (markSkills) this.hooks.markSkill(shooter, 'lg_opportunist', true, true)
        }
      }
      if (!opts.penalty) {
        if (shooter.skills.includes('ct_drive_shot') && !inBoxShot) {
          const m = skillTierMultiplier(shooter, 'ct_drive_shot')
          onTarget += 0.055 * m
          goalGiven += 0.04 * m
          if (markSkills) this.hooks.markSkill(shooter, 'ct_drive_shot', true, true)
        }
        if (shooter.skills.includes('ct_tiger_shot') && !opts.header) {
          const m = skillTierMultiplier(shooter, 'ct_tiger_shot')
          onTarget += 0.04 * m
          goalGiven += 0.045 * m
          if (markSkills) this.hooks.markSkill(shooter, 'ct_tiger_shot', true, true)
        }
        if (shooter.skills.includes('ct_eagle_shot') && !inBoxShot) {
          const m = skillTierMultiplier(shooter, 'ct_eagle_shot')
          onTarget += 0.045 * m
          goalGiven += 0.035 * m
          if (markSkills) this.hooks.markSkill(shooter, 'ct_eagle_shot', true, true)
        }
        if (shooter.skills.includes('ct_razor_shot') && !opts.header && (Math.abs(opts.point.y - GOAL_Y) > 8 || chance.angle < 36)) {
          const m = skillTierMultiplier(shooter, 'ct_razor_shot')
          onTarget += 0.045 * m
          goalGiven += 0.03 * m
          if (markSkills) this.hooks.markSkill(shooter, 'ct_razor_shot', true, true)
        }
        if (shooter.skills.includes('ct_falcon_shot') && inBoxShot) {
          const m = skillTierMultiplier(shooter, 'ct_falcon_shot')
          onTarget += 0.045 * m
          goalGiven += 0.035 * m
          if (markSkills) this.hooks.markSkill(shooter, 'ct_falcon_shot', true, true)
        }
        if (shooter.skills.includes('ct_silver_poacher') && inBoxShot) {
          const m = skillTierMultiplier(shooter, 'ct_silver_poacher')
          onTarget += 0.045 * m
          goalGiven += 0.035 * m
          if (markSkills) this.hooks.markSkill(shooter, 'ct_silver_poacher', true, true)
        }
        if (shooter.skills.includes('ct_offside_trap') && opts.header) {
          onTarget += 0.04 * skillTierMultiplier(shooter, 'ct_offside_trap')
          if (markSkills) this.hooks.markSkill(shooter, 'ct_offside_trap', true, true)
        }
      }
    }
    // 运动战多射门技能叠加递减：单技能（≤ knee）全额保留，避免 4–5 本射门书叠加把射正/破门率推到失真上限。
    const skillCap = this.spreadBalance?.shotSkillCap
    if (skillCap && !this.hooks.legacyRules && !opts.penalty && !opts.freeKick && !noKeeper && chance.type !== 'open_goal') {
      const skillOnT = onTarget - preSkillOnTarget
      if (skillOnT > 0) onTarget = preSkillOnTarget + softCapPositive(skillOnT, skillCap.onTarget)
      const skillGG = goalGiven - preSkillGoalGiven
      if (skillGG > 0) goalGiven = preSkillGoalGiven + softCapPositive(skillGG, skillCap.goalGiven)
    }
    // 先调整普通射门的基础转化率，再叠加技能/专属特性的固定加成。
    if (!this.hooks.legacyRules && !noKeeper && (chance.type === 'normal' || chance.type === 'difficult')) goalGiven *= 0.75
    const finisher = starTraitOf(shooter.traitId)
    if (finisher?.kind === 'shot' && this.shotScopeMatches(finisher.scope, chance, inBoxShot, opts) && this.ratings.traitConditionMet(shooter, finisher.when)) {
      onTarget += finisher.onTarget / 100
      goalGiven += finisher.goal / 100
    }
    // 失位的门将不能隔空扑救，特性也一样；空门本来就没有扑救。
    const keeper = gk ? starTraitOf(gk.traitId) : undefined
    if (gk && keeperInPosition && chance.type !== 'open_goal' && keeper?.kind === 'save' && this.shotScopeMatches(keeper.scope, chance, inBoxShot, opts) && this.ratings.traitConditionMet(gk, keeper.when)) goalGiven -= keeper.goal / 100
    // S6 绿茵专项训练综合体（锋线终结馆 / 防线协同馆 / 门将反应实验室）：非属性射门与扑救微调（全满严格控制在 ~10% 强度上限）
    if (!this.hooks.legacyRules && !opts.penalty) {
      const atkComplex = team.positionComplex ?? this.hooks.positionComplexOf?.(team.side)
      if (atkComplex?.w && opts.wingDelivery && inBoxShot && !opts.freeKick) {
        onTarget *= 1 + positionComplexBonusFor(atkComplex, 'W').wCrossAssist
      }
      if (atkComplex && shooter.position === 'ST') {
        const b = positionComplexBonusFor(atkComplex, 'ST')
        if (b.level > 0) {
          onTarget += b.exec * 0.11 + (inBoxShot ? b.stBoxOnTarget * 0.42 : 0)
          goalGiven += b.exec * 0.12 + (chance.type === 'clear_chance' ? b.stOneVOneBoost * 0.42 : 0) + (inBoxShot && opts.header ? b.stBoxVolleyGoal * 0.42 : 0)
          if (b.stPressRelief > 0 && chance.pressure > 0.2) {
            goalGiven += b.stPressRelief * 0.14 * chance.pressure
          }
        }
      }
      const defComplex = opp.positionComplex ?? this.hooks.positionComplexOf?.(opp.side)
      if (defComplex) {
        if (gk && keeperInPosition && chance.type !== 'open_goal') {
          const gkb = positionComplexBonusFor(defComplex, 'GK')
          if (gkb.level > 0) {
            goalGiven -= gkb.exec * 0.13
            if (!inBoxShot) goalGiven -= gkb.gkLongShotSave * 0.42
            if (chance.type === 'clear_chance') goalGiven -= gkb.gkOneVOneSave * 0.42
            if (inBoxShot && opts.header) goalGiven -= gkb.gkCrossClaim * 0.28
          }
        }
        if (inBoxShot) {
          const cbb = positionComplexBonusFor(defComplex, 'CB')
          if (cbb.level > 0) {
            onTarget -= cbb.exec * 0.07 + cbb.cbBoxBlock * 0.18 + (opts.header ? cbb.cbAerialDef * 0.20 : 0)
          }
        }
      }
    }
    if (simV2) {
      const clutch = opts.penalty || chance.type === 'clear_chance' || (this.ratings.matchProgress?.() ?? 0) >= 75 / 90
      if (shooter.age !== undefined) {
        const isGk = shooter.position === 'GK'
        const shooterProfile = ageProfileOf(shooter.age, isGk)
        const stamRatio = shooter.stamina / Math.max(1, shooter.maxStamina)
        const highInt = this.ratings.teamHighIntensity?.(shooter.side) ?? false
        const shooterDelta = (clutch ? shooterProfile.clutchShotDelta : shooterProfile.shotDelta)
          + (opts.penalty ? 0 : lowStaminaStabilityDelta(shooter.age, isGk, stamRatio, highInt))
        if (noKeeper || chance.type === 'open_goal') {
          onTarget += shooterDelta
        } else {
          onTarget += shooterDelta * 0.5
          goalGiven += shooterDelta * 0.5
        }
      }
      if (gk && keeperInPosition && chance.type !== 'open_goal' && gk.age !== undefined) {
        const gkProfile = ageProfileOf(gk.age, true)
        const gkStamRatio = gk.stamina / Math.max(1, gk.maxStamina)
        const gkDelta = (clutch ? gkProfile.clutchShotDelta : gkProfile.shotDelta)
          + (opts.penalty ? 0 : lowStaminaStabilityDelta(gk.age, true, gkStamRatio, false))
        goalGiven -= gkDelta
      }
    }
    if (debuffContact) {
      const marker = this.nearestOpponent(opp, opts.point, true)
      onTarget -= this.debuffPenalty('shotAim', debuffContact, shooter, markSkills, marker, gk) / 100
    }
    // 新版双人默契技（射门终结 / 双锋牵制 / 门线协防 / 关键时段扑救）
    let decoyBondPct = 0
    let boxBlockBondPct = 0
    if (!this.hooks.legacyRules && !opts.penalty && !opts.freeKick && this.ratings.chemistryBondBonusPct) {
      const inAttThird = (mate: MatchPlayerState) => progressOf(mate.side, mate.x) >= 0.65
      const inAttHalf = (mate: MatchPlayerState) => progressOf(mate.side, mate.x) >= 0.5
      let shotBondPct = 0
      decoyBondPct = this.ratings.chemistryBondBonusPct(shooter, ['box_decoy'], inAttThird)
      shotBondPct += decoyBondPct
      if (inBoxShot || chance.type === 'clear_chance' || chance.type === 'box_open') {
        shotBondPct += this.ratings.chemistryBondBonusPct(
          shooter,
          ['through_feed', 'first_time_finish', 'cutback_strike', 'long_launch', 'hold_layoff'],
          inAttHalf,
        )
      }
      if (opts.header) {
        shotBondPct += this.ratings.chemistryBondBonusPct(shooter, ['aerial_link'])
      }
      if (this.isChemistryClutch(shooter.side)) {
        shotBondPct += this.ratings.chemistryBondBonusPct(shooter, ['clutch_link'])
      }
      const cappedShotPct = Math.min(20, shotBondPct)
      if (cappedShotPct > 0) {
        onTarget += cappedShotPct * 0.003
        goalGiven += cappedShotPct * 0.0035
      }
      if (gk && keeperInPosition && chance.type !== 'open_goal') {
        if (inBoxShot || dist <= 14) {
          boxBlockBondPct = this.ratings.chemistryBondBonusPct(gk, ['box_block'], (mate) => progressOf(mate.side, mate.x) < 0.35)
        }
        let gkBondPct = boxBlockBondPct
        if (this.isChemistryClutch(gk.side)) {
          gkBondPct += this.ratings.chemistryBondBonusPct(gk, ['clutch_link'])
        }
        const cappedGkPct = Math.min(20, gkBondPct)
        if (cappedGkPct > 0) goalGiven -= cappedGkPct * 0.0035
      }
    }
    const shotTf = !this.hooks.legacyRules && this.hooks.rebalanceV2 && !opts.penalty && !opts.freeKick
      ? tacticalCounterFlags(team.instructions ?? this.ratings.teamOf?.(shooter.side)?.instructions, opp.instructions ?? this.ratings.teamOf?.(opp.side)?.instructions)
      : null
    if (shotTf) {
      const openGoal = noKeeper || chance.type === 'open_goal'
      if (shotTf.counterVsHigh && (inBoxShot || chance.type !== 'difficult')) {
        onTarget += simV2 ? 0.080 : 0.048
        if (!openGoal) goalGiven += simV2 ? 0.062 : 0.036
      }
      if (shotTf.highVsLow && !openGoal) {
        onTarget -= simV2 ? 0.058 : 0.036
        goalGiven -= simV2 ? 0.044 : 0.028
      }
      if (shotTf.pressVsSlowShort && (simV2 ? (chance.type === 'clear_chance' || chance.type === 'box_open' || chance.pressure < 0.55) : (inBoxShot || chance.type !== 'difficult'))) {
        onTarget += simV2 ? 0.020 : 0.042
        if (!openGoal) goalGiven += simV2 ? 0.015 : 0.032
      }
      if (shotTf.slowShortVsPress && !openGoal && (simV2 ? chance.pressure >= 0.20 : true)) {
        onTarget -= simV2 ? 0.016 : 0.032
        goalGiven -= simV2 ? 0.011 : 0.024
      }
      if (shotTf.patientUnlockScale > 0 && (inBoxShot || dist <= 22)) {
        onTarget += 0.034 * shotTf.patientUnlockScale
        if (!openGoal) goalGiven += 0.028 * shotTf.patientUnlockScale
      }
      if (shotTf.counterVsSlowShort && !openGoal && (!inBoxShot || chance.pressure >= 0.25)) {
        onTarget -= 0.016
        goalGiven -= 0.013
      }
      if (shotTf.wideVsNarrow && (opts.header || opts.wingDelivery)) {
        onTarget += 0.025
        if (!openGoal) goalGiven += 0.020
      }
    }
    onTarget = clamp(onTarget, chance.floor, chance.ceiling)
    let wallId: string | undefined
    goalGiven = clamp(goalGiven, 0.05, noKeeper || chance.type === 'open_goal' ? 1 : 0.95)
    let block = 0
    if (!opts.penalty) {
      const top = this.blockContact(opp,opts.point,target,false,markSkills,!opts.freeKick)
      wallId=top?.wallId
      if (top) {
        const score = top.score
        block = clamp(0.015 + Math.max(0, score - 30) * 0.008, 0.01, 0.42)
        if (simV2 && !opts.header && !opts.freeKick) {
          // 高盘带相对封堵者的抢断/敏捷占优时，更容易扣开半步角度、降低被封堵概率（零和，不随高评分单边减封堵）
          let mainBlocker: MatchPlayerState | null = null
          let bestBlkD = Infinity
          for (const player of opp.players) {
            if (!player.onPitch || player.position === 'GK') continue
            const bd = distanceToSegment(player, opts.point, target)
            if (bd > 5.2) continue
            const between = (player.x - opts.point.x) * (target.x - opts.point.x) >= 0 && (player.x - opts.point.x) * (target.x - opts.point.x) <= (target.x - opts.point.x) ** 2 + 0.1
            if (between && bd < bestBlkD) { bestBlkD = bd; mainBlocker = player }
          }
          const blkSkill = mainBlocker
            ? 0.5 * this.ratings.eff(mainBlocker, 'tackling') + 0.5 * this.ratings.eff(mainBlocker, 'agility')
            : 50
          block *= clamp(1 - (this.ratings.eff(shooter, 'dribbling') - blkSkill) * 0.0055, 0.72, 1.28)
        }
      }
      if (opts.freeKick) block += simV2 ? 0.08 : 0.05
      if (decoyBondPct > 0) block *= clamp(1 - decoyBondPct * 0.012, 0.78, 1)
      if (boxBlockBondPct > 0) block *= clamp(1 + boxBlockBondPct * 0.015, 1, 1.25)
      if (shotTf && block > 0) {
        if (shotTf.counterVsHigh) block *= simV2 ? 0.64 : 0.78
        if (shotTf.highVsLow) block = simV2 ? (block * 1.40 + 0.040) : (block * 1.24 + 0.022)
        if (shotTf.pressVsSlowShort) block *= simV2 ? 0.90 : 0.82
        if (!simV2 && shotTf.slowShortVsPress) block = block * 1.20 + 0.018
        if (shotTf.patientUnlockScale > 0 && (inBoxShot || dist <= 22)) block *= 1 - 0.18 * shotTf.patientUnlockScale
      }
    }
    block = clamp(block, 0, 0.45)
    if (shooter.satisfaction) {
      goalGiven = satisfactionProbability(
        goalGiven,
        shooter.satisfaction,
        markSkills ? this.hooks.satisfactionVariance?.(shooter, 'shot') : undefined,
        0.05,
        noKeeper || chance.type === 'open_goal' ? 1 : 0.95,
      )
    }
    const pGoal = (1 - block) * onTarget * goalGiven
    return { block, ...(wallId ? {wallId}:{}), onTarget, goalGivenOnTarget: goalGiven, pGoal, finishScore, gkScore, distance: dist, chance, ...(sealAngle && gk ? { sealAngleKeeperId: gk.id } : {}) }
  }

  findBlockers(...args: Parameters<SettlementKernel['rankBlockers']>):number[] {return this.rankBlockers(...args).map(b=>b.score)}

  private blockContact(opp:MatchTeamState,from:{x:number;y:number},to:{x:number;y:number},includeKeeper:boolean,mark:boolean,live:boolean){
    const top=this.rankBlockers(opp,from,to,includeKeeper,mark)[0]
    if (!top) return
    const wall=live && imprintPlay.active(top.player,'box-wall') && imprintPlay.ownBox(top.player,top.player)
    const bonus=wall ? imprintPlay.rating(top.player):0
    return {score:top.score+(bonus>0? 0.45*bonus+0.35*2:0),wallId:wall?top.player.id:undefined}
  }

  private rankBlockers(opp: MatchTeamState, shooter: { x: number; y: number }, target: { x: number; y: number }, includeGk = false, markSkills = false) {
    const scores: { player: MatchPlayerState; score: number }[] = []
    const shooterSide: MatchSide = opp.side === 'home' ? 'away' : 'home'
    const longShot = !inBox(shooterSide, shooter)
    for (const player of opp.players) {
      if (!player.onPitch || (!includeGk && player.position === 'GK')) continue
      const dist = distanceToSegment(player, shooter, target)
      if (dist > 5.2) continue
      const between = (player.x - shooter.x) * (target.x - shooter.x) >= 0 && (player.x - shooter.x) * (target.x - shooter.x) <= (target.x - shooter.x) ** 2 + 0.1
      if (!between) continue
      const blockSkill = !this.hooks.legacyRules && player.skills.includes('cb_block') && progressOf(player.side, player.x) < 0.5
      const longBlockSkill = !this.hooks.legacyRules && player.skills.includes('sh_long_block') && longShot
      const ctFaceBlock = !this.hooks.legacyRules && player.skills.includes('ct_face_block')
      const ctPowerBlock = !this.hooks.legacyRules && player.skills.includes('ct_power_tackle') && progressOf(player.side, player.x) < 0.5
      const rBlock = !this.hooks.legacyRules
        ? reserveBlockerBonus(
          player,
          this.ratings.teamOf?.(shooterSide),
          longShot,
          (this.ratings.scoreOf?.(opp.side) ?? 0) > (this.ratings.scoreOf?.(shooterSide) ?? 0) && (this.ratings.matchProgress?.() ?? 0) >= 75 / 90,
          markSkills ? this.hooks.markSkill : undefined,
        )
        : 0
      scores.push({ player, score:this.ratings.eff(player, 'defPos') * 0.45 + this.ratings.eff(player, 'anticipation') * 0.35 + (5.2 - dist) * 4 + (player.skills.includes('lg_goal_line_clearance') && !this.hooks.legacyRules ? 8 * legendMultiplier(player, 'lg_goal_line_clearance') : 0) + (blockSkill ? 5 * skillTierMultiplier(player, 'cb_block') : 0) + (longBlockSkill ? 6 * skillTierMultiplier(player, 'sh_long_block') : 0) + (ctFaceBlock ? 8.5 * skillTierMultiplier(player, 'ct_face_block') : 0) + (ctPowerBlock ? 6 * skillTierMultiplier(player, 'ct_power_tackle') : 0) + rBlock })
      if (blockSkill && markSkills) this.hooks.markSkill(player, 'cb_block', true, true)
      if (!this.hooks.legacyRules && player.skills.includes('sh_long_block') && markSkills) this.hooks.markSkill(player, 'sh_long_block', longShot, longShot)
      if (ctFaceBlock && markSkills) this.hooks.markSkill(player, 'ct_face_block', true, true)
      if (ctPowerBlock && markSkills) this.hooks.markSkill(player, 'ct_power_tackle', true, true)
    }
    scores.sort((a, b) => b.score - a.score)
    return scores
  }

  teamGoalkeeper(team: MatchTeamState): MatchPlayerState | null {
    return team.players.find((player) => player.onPitch && player.position === 'GK') ?? null
  }

  /**
   * 传球四种结局的概率：成功 / 被拦截 / 出界 / 落在无人区。在 passModel 的基础上扣掉“落点离接球人太远”的惩罚；
   * 失败里按落点是否靠近边界分配出界概率，有拦截人时其余大部分算被拦截。概率不取整。
   * `to` 是球实际落到的位置（v3 连续引擎里是权威轨迹的落点）。
   */
  passOdds(model: PassModel, type: PassType | undefined, receiver: { x: number; y: number }, to: { x: number; y: number }): { p: number; deviation: number; intercepted: number; out: number; loose: number } {
    const deviation = type === 'cross' ? 0 : distance(receiver, to)
    const p = clamp(model.p - Math.min(0.12, Math.max(0, deviation - 4) * 0.015), 0.05, 0.97)
    const outRisk = to.y < 5 || to.y > PITCH_WIDTH - 5 || to.x < 3 || to.x > PITCH_LENGTH - 3 ? 0.24 : 0.1
    const intercepted = model.interceptor ? (1 - p) * (1 - outRisk * 0.35) : 0
    let out = (1 - p) * outRisk
    let loose = 1 - p - intercepted - out
    if (loose < 0) {
      out += loose
      loose = 0
    }
    return { p, deviation, intercepted, out, loose }
  }

  /** 传成功之后，接球人离落点多远以内还接得住（超过就变成落点争抢）。传中落点本来就在人群里，放宽。 */
  receptionReach(receiver: MatchPlayerState, type: PassType | undefined): number {
    const base = type === 'cross' ? 8 : 3.4 + this.ratings.eff(receiver, 'anticipation') * 0.02
    // 雨天湿球 / 雪天打滑：可控距离按天气倍率收缩（标准晴天为 1），经全天候训练基地与主场适应减免。
    const baseWeatherScale = matchEnvironmentPhysics(this.hooks.environment).receptionScale
    const receiverTeam = this.ratings.teamOf?.(receiver.side)
    const weatherScale = effectiveWeatherReceptionScale(baseWeatherScale, receiverTeam?.weatherStage, !!receiverTeam?.weatherHomeAdvantage)
    const magnet = !this.hooks.legacyRules && receiver.skills.includes('sh_ball_magnet')
    if (magnet) this.hooks.markSkill(receiver, 'sh_ball_magnet', true, true)
    const reach = base
      + (receiver.skills.includes('lg_anticipate') && !this.hooks.legacyRules ? 1.2 * legendMultiplier(receiver, 'lg_anticipate') : 0)
      + (magnet ? 0.9 * skillTierMultiplier(receiver, 'sh_ball_magnet') : 0)
    return weatherScale === 1 ? reach : reach * weatherScale
  }

  /** 前场任意球传中到禁区，球能不能传到位。 */
  freeKickDeliveryChance(taker: MatchPlayerState, point: { x: number; y: number }): number {
    const passBase = this.hooks.simV2
      ? 0.75 * this.ratings.eff(taker, 'passing', { passing: true, crossing: true }) + 0.25 * this.ratings.eff(taker, 'composure')
      : this.ratings.eff(taker, 'passing', { passing: true, crossing: true })
    const deadBall = !this.hooks.legacyRules && taker.skills.includes('sh_dead_ball')
    if (deadBall) this.hooks.markSkill(taker, 'sh_dead_ball', true, true)
    const setPieceIq = !this.hooks.legacyRules && taker.skills.includes('lg_set_piece_iq')
    if (setPieceIq) this.hooks.markSkill(taker, 'lg_set_piece_iq', true, true)
    const quality = 0.6 + (passBase - 50) * 0.006
      + (setPieceIq ? 0.15 * legendMultiplier(taker, 'lg_set_piece_iq') : 0)
      + (deadBall ? 0.12 * skillTierMultiplier(taker, 'sh_dead_ball') : 0)
    return clamp(quality + this.passTraitDelta(taker, null, 'cross', 0, distance(taker, point), true), 0.3, 0.96)
  }

  /**
   * 射门的“怎么踢”：哪只脚、打哪个角、什么技术。随机数全部来自调用方给的 rng（旧引擎按 种子 + 步数 + 日志条数 派生，
   * 不动比赛主随机流）。抽取顺序固定：脚 → 角 → 技术。
   */
  planShot(
    shooter: MatchPlayerState,
    opp: MatchTeamState,
    opts: { point: { x: number; y: number }; header: boolean; penalty: boolean; target?: GoalDetail['target'] },
    rng: PCG32,
  ): { foot: 'left' | 'right' | undefined; target: GoalDetail['target']; technique: GoalDetail['technique'] } {
    const balance = (this.ratings.eff(shooter, 'firstTouch') + this.ratings.eff(shooter, 'agility')) / 2
    const foot = opts.header ? undefined : opts.penalty && shooter.foot !== 'B'
      ? shooter.foot === 'L' ? 'left' : 'right'
      : chooseShotFoot(shooter, opts.point.y, balance, rng)
    const precision = opts.header
      ? (this.hooks.simV2
        ? 0.65 * this.ratings.eff(shooter, 'heading') + 0.35 * this.ratings.eff(shooter, 'composure')
        : 0.7 * this.ratings.eff(shooter, 'heading') + 0.3 * this.ratings.eff(shooter, 'composure'))
      : (this.hooks.simV2 && opts.penalty
        ? 0.5 * this.ratings.eff(shooter, 'shooting') + 0.5 * this.ratings.eff(shooter, 'composure')
        : 0.7 * this.ratings.eff(shooter, 'shooting') + 0.3 * this.ratings.eff(shooter, 'composure'))
    // 门将偏哪边就往另一边打，射门不再总是打在门将身上。
    const gkNow = this.teamGoalkeeper(opp)
    const target = opts.target ?? chooseShotTarget(precision, rng, gkNow ? gkNow.y - GOAL_Y : 0)
    const technique: GoalDetail['technique'] = opts.header ? 'header' : rng.chance(clamp(0.5 + (this.ratings.eff(shooter, 'strength') - this.ratings.eff(shooter, 'composure')) / 160, 0.2, 0.8)) ? 'power' : 'placed'
    return { foot, target, technique }
  }

  /**
   * 射门四种结局的概率：封堵 / 偏出 / 被扑 / 进球。在 shotModel 的基础上，再按“打哪个角、什么技术”微调射正率和门将得手率。
   * 概率不取整；日志里的取整由调用方做。
   */
  shotOdds(model: ShotModel, target: GoalDetail['target'], technique: GoalDetail['technique']): { onTarget: number; goalGiven: number; raw: { block: number; off: number; save: number; goal: number } } {
    const corner = target.endsWith('left') || target.endsWith('right')
    const onTarget = clamp(model.onTarget + (corner ? -0.035 : 0.02) + (technique === 'power' ? -0.015 : technique === 'placed' ? 0.015 : 0), model.chance.floor, model.chance.ceiling)
    const goalCap = model.chance.type === 'open_goal' || model.goalGivenOnTarget >= 1 ? 1 : 0.95
    const goalGiven = clamp(model.goalGivenOnTarget + (corner ? 0.02 : -0.02) + (technique === 'power' ? 0.025 : technique === 'placed' ? -0.015 : 0), 0.05, goalCap)
    const raw = {
      block: model.block,
      off: (1 - model.block) * (1 - onTarget),
      save: (1 - model.block) * onTarget * (1 - goalGiven),
      goal: (1 - model.block) * onTarget * goalGiven,
    }
    return { onTarget, goalGiven, raw }
  }

  /** 一次射门从选脚、选角到结局概率的完整结算（planShot + shotModel + shotOdds）。 */
  shotSettlement(
    shooter: MatchPlayerState,
    team: MatchTeamState,
    opp: MatchTeamState,
    opts: { point: { x: number; y: number }; header: boolean; penalty: boolean; freeKick: boolean; target?: GoalDetail['target']; wingDelivery?: boolean; imprint?: {inside?:boolean;near?:boolean;window?:PlayWindow;now:number} },
    rng: PCG32,
  ): { action?: ReturnType<typeof imprintPlay.shotRoute>; foot: 'left' | 'right' | undefined; target: GoalDetail['target']; technique: GoalDetail['technique']; model: ShotModel; onTarget: number; goalGiven: number; raw: { block: number; off: number; save: number; goal: number } } {
    const plan = this.planShot(shooter, opp, opts, rng)
    const i = opts.imprint
    const action =
      i && !opts.freeKick && !opts.penalty
        ? imprintPlay.shotRoute(shooter, i.window, i.now, !!i.inside, !!i.near, plan.foot)
        : undefined
    const bonus = action ? imprintPlay.rating(shooter) : 0
    let kernel: SettlementKernel = this
    if (bonus) {
      const ratings: KernelRatings = Object.create(this.ratings)
      ratings.eff = (p, key, ctx) =>
        this.ratings.eff(p, key, ctx) + (p === shooter && key === (opts.header ? 'heading' : 'shooting') ? bonus : 0)
      kernel = new SettlementKernel(ratings, this.hooks)
    }
    const model = kernel.shotModel(shooter, team, opp, { ...opts, foot: plan.foot }, true)
    return { ...plan, action, model, ...this.shotOdds(model, plan.target, plan.technique) }
  }

  /** 门将把射门抱住（而不是扑出）的概率。 */
  keeperCatchChance(gk: MatchPlayerState, shooter: MatchPlayerState): number {
    const skill = !this.hooks.legacyRules && gk.skills.includes('gk_safe_hands')
    if (skill) this.hooks.markSkill(gk, 'gk_safe_hands', true, true)
    const sggk = !this.hooks.legacyRules && gk.skills.includes('ct_sggk')
    if (sggk) this.hooks.markSkill(gk, 'ct_sggk', true, true)
    const diff = this.hooks.simV2
      ? ((0.70 * this.ratings.eff(gk, 'handling') + 0.30 * this.ratings.eff(gk, 'composure'))
        - (0.75 * this.ratings.eff(shooter, 'shooting') + 0.25 * this.ratings.eff(shooter, 'strength'))) / 135
      : (this.ratings.eff(gk, 'handling') - this.ratings.eff(shooter, 'shooting')) / 150
    const rCatch = !this.hooks.legacyRules
      ? reserveKeeperCatchBonus(gk, shooter, this.ratings.teamOf?.(shooter.side), (this.ratings.matchProgress?.() ?? 0) >= 75 / 90, this.hooks.markSkill)
      : 0
    // 雨天湿球：门将抱稳概率下降（标准晴天为 0），经全天候训练基地与主场适应减免。
    const baseWet = matchEnvironmentPhysics(this.hooks.environment).keeperCatchDelta
    const gkTeam = this.ratings.teamOf?.(gk.side)
    const wet = effectiveWeatherKeeperCatchDelta(baseWet, gkTeam?.weatherStage, !!gkTeam?.weatherHomeAdvantage)
    const base = clamp(0.35 + diff + (skill ? 0.08 * skillTierMultiplier(gk, 'gk_safe_hands') : 0) + (sggk ? 0.1 * skillTierMultiplier(gk, 'ct_sggk') : 0) + rCatch + wet, 0.12, 0.92)
    if (this.hooks.legacyRules) return base
    const levels = gkTeam?.positionComplex ?? this.hooks.positionComplexOf?.(gk.side)
    const reduction = positionComplexBonusFor(levels, 'GK').gkParryReduction
    return Math.min(0.92, base + (1 - base) * reduction)
  }

  /** 防守者动手的倾向（盘带犯规和战术犯规共用）：逼抢越凶、角色越爱逼抢越高。新战术指令下保持基准中性，不借上抢频率隐性抬高犯规率。 */
  foulShare(defender: MatchPlayerState, opp: MatchTeamState): number {
    const pressLevel = opp.instructions ? PRESS_LEVEL.mid : PRESS_LEVEL[opp.tactics.press]
    const base = clamp(0.16 + ROLES[defender.role].pressBias * 0.05 + pressLevel * 0.02, 0.1, 0.35)
    let scale = opp.derby ? 1.05 : 1
    if (!this.hooks.legacyRules && defender.skills.includes('sh_clean_tackle')) {
      scale *= 1 - 0.18 * skillTierMultiplier(defender, 'sh_clean_tackle')
    }
    if (!this.hooks.legacyRules) {
      scale *= reserveFoulShareScale(defender, this.ratings.opponentTeamOf?.(defender.side))
    }
    return scale === 1 ? base : clamp(base * scale, 0.06, 0.35)
  }

  /**
   * 过人对抗的四种结局：成功 / 被干净断下 / 被犯规 / 球滚向一旁。success 就是 dribbleModel 给的 p；
   * 其余按“失败里有多少是犯规”分配。概率不取整。
   */
  dribbleOdds(model: Pick<DribbleModel, 'p' | 'cleanTackleBoost'>, defender: MatchPlayerState, opp: MatchTeamState): { success: number; tackle: number; foul: number; loose: number } {
    if (!this.hooks.legacyRules && defender.skills.includes('sh_clean_tackle')) {
      this.hooks.markSkill(defender, 'sh_clean_tackle', true, true)
    }
    if (!this.hooks.legacyRules) reserveFoulShareScale(defender, this.ratings.opponentTeamOf?.(defender.side), this.hooks.markSkill)
    const foulShare = this.foulShare(defender, opp)
    const tackleShare = (1 - model.p) * (1 - foulShare) * 0.72
    const looseShare = Math.max(0, 1 - model.p - tackleShare - (1 - model.p) * foulShare)
    const foulP = (1 - model.p) * foulShare
    // 额外的防守优势只转为干净抢断，不让烙印抬高犯规或无主球概率。
    const boost = model.cleanTackleBoost ?? 0
    return { success: model.p - boost, tackle: tackleShare + boost, foul: foulP, loose: looseShare }
  }

  /**
   * 被贴身防守时，防守球员可能直接犯规：宁可送一个任意球，也不让对手舒服地射门或直塞。
   * 禁区内不敢动手，门将既不会冲出来拉人，也不会被拉。返回 null 表示这个情境不会发生战术犯规；
   * 否则给出犯规概率和这次犯规的黄牌、红牌概率，是否真的犯规由调用方抽签。
   */
  tacticalFoulOdds(carrier: MatchPlayerState, opp: MatchTeamState): { defender: MatchPlayerState; chance: number; yellow: number; red: number } | null {
    if (carrier.position === 'GK' || inBox(carrier.side, carrier)) return null
    const goalDistance = distance(carrier, { x: goalXOf(carrier.side), y: GOAL_Y })
    const defender = this.nearestOpponent(opp, carrier)
    if (!defender || defender.position === 'GK' || distance(defender, carrier) > 5) return null
    const zone = TACTICAL_FOUL_ZONES.find((item) => goalDistance < item.within)!
    // 和盘带犯规用同一套逼抢倾向；中等逼抢、普通角色是 1 倍。
    const aggression = this.foulShare(defender, opp) / 0.18
    // 抢断越好越不用动手：评分 50 是 1 倍，90 是 0.8 倍。
    const discipline = 1.25 - this.ratings.eff(defender, 'tackling') / 200
    const magnet = starTraitOf(carrier.traitId)
    const drawn = magnet?.kind === 'drawFoul' && this.ratings.traitConditionMet(carrier, magnet.when) ? 1 + magnet.pct / 100 : 1
    // 回合变多后，按每次接触略降低战术犯规率，保持整场犯规/牌数稳定。
    const chance = zone.chance * aggression * discipline * drawn * 0.88
    return { defender, chance, yellow: zone.yellow, red: TACTICAL_FOUL_RED }
  }

  /**
   * 一次犯规之后出牌的概率：直接红牌 / 黄牌（黄牌只在没有直红时抽）。球星特性可以降低。
   * 触球次数增多不能同步增加每场直红数量；旧比赛保持原规则。
   */
  cardOdds(player: MatchPlayerState, yellowChance = this.hooks.legacyRules ? 0.17 : 0.13, redChance = 0.012): { straightRed: number; yellow: number } {
    const cardTrait = starTraitOf(player.traitId)
    const cardScale = cardTrait?.kind === 'card' ? 1 - cardTrait.risk / 100 : 1
    const discipline = !this.hooks.legacyRules && player.skills.includes('sh_aux_discipline')
    if (discipline) this.hooks.markSkill(player, 'sh_aux_discipline', true, true)
    const disciplineScale = (discipline ? clamp(1 - 0.25 * skillTierMultiplier(player, 'sh_aux_discipline'), 0.2, 1) : 1)
      * (!this.hooks.legacyRules ? reserveCardRiskScale(player, this.ratings.opponentTeamOf?.(player.side), this.hooks.markSkill) : 1)
    const ageCardScale = this.hooks.simV2 && player.age !== undefined ? ageProfileOf(player.age, player.position === 'GK').cardScale : 1
    return {
      straightRed: redChance * cardScale * disciplineScale * ageCardScale * (this.hooks.legacyRules ? 1 : 0.25),
      yellow: yellowChance * cardScale * disciplineScale * ageCardScale * (this.hooks.legacyRules ? 1 : 0.8),
    }
  }

  /** 一次身体接触后这名球员受伤的概率（体能、伤病体质、技能、球星特性）。同一个人的所有球员卡共享 personId。 */
  injuryOdds(player: MatchPlayerState, contact?: InjuryContactKind): { personId: string; risk: number } {
    const personId = player.personId ?? player.sourceId
    const prone = injuryProneness(personId)
    const fatigue = clamp(1 - player.stamina / Math.max(1, player.maxStamina), 0, 1)
    const baseRisk = injuryRisk(prone, fatigue, false)
    const injuryTrait = starTraitOf(player.traitId)
    const baseAfterPrevention = player.skills.includes('injury_prevention')
      ? baseRisk - (baseRisk - injuryRisk(prone, fatigue, true)) * skillTierMultiplier(player, 'injury_prevention')
      : baseRisk
    const team = this.ratings.teamOf?.(player.side)
    const tempInjury = effectiveTemperatureInjuryScale(
      matchEnvironmentPhysics(this.hooks.environment).injuryScale,
      team?.weatherStage,
      !!team?.weatherHomeAdvantage,
    )
    const staffRisk = typeof team?.injuryRiskMultiplier === 'number' && Number.isFinite(team.injuryRiskMultiplier) && team.injuryRiskMultiplier > 0
      ? team.injuryRiskMultiplier
      : 1
    const risk = baseAfterPrevention
      * (injuryTrait?.kind === 'injury' ? 1 - injuryTrait.risk / 100 : 1)
      * injuryRiskScale(player, team, contact, this.hooks.legacyRules, (p, id, cond, app) => this.hooks.markSkill(p, id, cond, app))
      * tempInjury
      * staffRisk
    return { personId, risk }
  }

  recoveryDays(rng: Parameters<typeof injuryRecoveryDays>[0], player: MatchPlayerState, contact?: InjuryContactKind): number {
    const days = injuryRecoveryDays(rng, false)
    const base = injuryRecoveryDaysWithSkills(days, player, contact, this.hooks.legacyRules, (p, id, cond, app) => this.hooks.markSkill(p, id, cond, app))
    const team = this.ratings.teamOf?.(player.side)
    const staffDuration = typeof team?.injuryDurationMultiplier === 'number' && Number.isFinite(team.injuryDurationMultiplier) && team.injuryDurationMultiplier > 0
      ? team.injuryDurationMultiplier
      : 1
    if (staffDuration >= 1 || base <= 1 || base > 6) return base
    // Fractional days otherwise round away every low-star benefit on minor injuries.
    const reduced = base * staffDuration
    const whole = Math.floor(reduced)
    return Math.max(1, whole + (rng.int(100) < Math.round(100 * (reduced - whole)) ? 1 : 0))
  }

  /** 点球大战的主罚顺序：场上外场球员按 射术 + 镇定 从高到低。 */
  shootoutOrder(team: MatchTeamState): MatchPlayerState[] {
    return team.players.filter((player) => player.onPitch && player.position !== 'GK')
      .sort((a, b) => (this.ratings.eff(b, 'shooting') + this.ratings.eff(b, 'composure')) - (this.ratings.eff(a, 'shooting') + this.ratings.eff(a, 'composure')))
  }

  /**
   * 点球大战里一脚点球的命中率。点球大战只有一个命中率，所以射正和进球的加成合在一起算；
   * 条件照常判定，“主场”特性客场不生效。
   */
  shootoutKickOdds(taker: MatchPlayerState, gk: MatchPlayerState | null): number {
    const simV2 = !!this.hooks.simV2
    const takerScore = simV2
      ? this.ratings.eff(taker, 'shooting') * 0.45 + this.ratings.eff(taker, 'composure', { penalty: true }) * 0.55
      : this.ratings.eff(taker, 'shooting') * 0.6 + this.ratings.eff(taker, 'composure', { penalty: true }) * 0.4
    const gkScore = gk
      ? (simV2
        ? this.ratings.eff(gk, 'reflexes') * 0.40 + this.ratings.eff(gk, 'oneOnOne') * 0.30 + this.ratings.eff(gk, 'composure', { penalty: true }) * 0.30
        : this.ratings.eff(gk, 'reflexes') * 0.6 + this.ratings.eff(gk, 'oneOnOne') * 0.4)
        + (gk.skills.includes('gk_reflexes') ? 5 * skillTierMultiplier(gk, 'gk_reflexes') : 0)
      : 50
    if (!this.hooks.legacyRules) {
      if (taker.skills.includes('sh_aux_penalty_calm')) this.hooks.markSkill(taker, 'sh_aux_penalty_calm', true, true)
      if (gk?.skills.includes('sh_aux_penalty_calm')) this.hooks.markSkill(gk, 'sh_aux_penalty_calm', true, true)
    }
    let p = simV2
      ? clamp(0.74 + (takerScore - 55) / 165 - (gkScore - 55) / 240, 0.42, 0.94)
      : clamp(0.7 + (takerScore - 60) / 250 - (gkScore - 55) / 400, 0.5, 0.9)
    if (taker.skills.includes('penalty_specialist')) p += 0.06 * skillTierMultiplier(taker, 'penalty_specialist')
    const takerTrait = starTraitOf(taker.traitId)
    if (takerTrait?.kind === 'shot' && (takerTrait.scope === 'penalty' || takerTrait.scope === 'any') && this.ratings.traitConditionMet(taker, takerTrait.when)) p += (takerTrait.onTarget + takerTrait.goal) / 100
    const keeperTrait = gk ? starTraitOf(gk.traitId) : undefined
    if (gk && keeperTrait?.kind === 'save' && (keeperTrait.scope === 'penalty' || keeperTrait.scope === 'any') && this.ratings.traitConditionMet(gk, keeperTrait.when)) p -= keeperTrait.goal / 100
    if (gk?.skills.includes('sweeper')) p -= 0.015 * skillTierMultiplier(gk, 'sweeper')
    if (!this.hooks.legacyRules && gk?.skills.includes('sh_gk_penalty')) {
      p -= 0.05 * skillTierMultiplier(gk, 'sh_gk_penalty')
      this.hooks.markSkill(gk, 'sh_gk_penalty', true, true)
    }
    if (simV2) {
      if (taker.age !== undefined) p += ageProfileOf(taker.age, taker.position === 'GK').clutchShotDelta
      if (gk?.age !== undefined) p -= ageProfileOf(gk.age, true).clutchShotDelta
    }
    return clamp(p, simV2 ? 0.38 : 0.45, simV2 ? 0.95 : 0.92)
  }

  /** 谁能在这个位置把球停下：二点球争夺和追球都用同一套判定。 */
  reachOf(player: MatchPlayerState): number {
    return 4.5 + this.ratings.eff(player, 'anticipation') * 0.035 + this.ratings.eff(player, 'speed') * 0.01 + this.ratings.eff(player, 'acceleration') * 0.01
  }

  /**
   * 高空球 / 传中落点的争顶参与者：落点 13 米内的进攻方（不含门将）和防守方（门将 11 米内），各自按头球、对抗、
   * 预判、身高、技能得分，再乘一个 0.85–1.15 的随机扰动。扰动由调用方提供（jitter），先进攻方后防守方各抽一次。
   */
  aerialContestants(
    attacking: MatchTeamState,
    defending: MatchTeamState,
    point: { x: number; y: number },
    attackingSide: MatchSide,
    jitter: () => number,
    setPieceTaker?: MatchPlayerState | null,
    liveHigh?: {cross:boolean;diagonal:boolean;otherHigh?:boolean},
  ): AerialContestant[] {
    const contestants: AerialContestant[] = []
    const simV2 = !!this.hooks.simV2
    let setPieceAerialBonus = 0
    if (setPieceTaker && !this.hooks.legacyRules) {
      if (setPieceTaker.skills.includes('sh_dead_ball')) {
        setPieceAerialBonus += 8 * skillTierMultiplier(setPieceTaker, 'sh_dead_ball')
        this.hooks.markSkill(setPieceTaker, 'sh_dead_ball', true, true)
      }
      if (setPieceTaker.skills.includes('lg_set_piece_iq')) {
        setPieceAerialBonus += 12 * legendMultiplier(setPieceTaker, 'lg_set_piece_iq')
        this.hooks.markSkill(setPieceTaker, 'lg_set_piece_iq', true, true)
      }
    }
    for (const player of attacking.players) {
      if (!player.onPitch || player.position === 'GK') continue
      const dist = distance(player, point)
      // 沙尘暴只影响长高球的接应：争顶池半径按环境倍率收缩（标准环境为 1），经全天候训练基地与主场适应减免。
      const longBallScale = effectiveWeatherReceptionScale(
        matchEnvironmentPhysics(this.hooks.environment).longBallReceptionScale,
        attacking.weatherStage,
        !!attacking.weatherHomeAdvantage,
      )
      if (dist <= 13 * longBallScale) {
        const rawWeight =
          (simV2 ? 0.40 : 0.45) * this.ratings.eff(player, 'heading', { aerial: true }) +
          (simV2 ? 0.35 : 0.25) * this.ratings.eff(player, 'strength', { aerial: true }) +
          (simV2 ? 0.15 : 0.2) * this.ratings.eff(player, 'anticipation') +
          0.1 * this.ratings.eff(player, 'offBall') +
          Math.max(0, player.height - 175) * 0.2 +
          setPieceAerialBonus +
          (player.skills.includes('aerial') ? 5 * skillTierMultiplier(player, 'aerial') : 0) +
          (player.skills.includes('sh_target_header') && !this.hooks.legacyRules ? 6 * skillTierMultiplier(player, 'sh_target_header') : 0) +
          (player.skills.includes('lg_off_ball_iq') && !this.hooks.legacyRules ? 6 * legendMultiplier(player, 'lg_off_ball_iq') : 0) +
          (player.skills.includes('ct_aerial_command') && !this.hooks.legacyRules ? 6 * skillTierMultiplier(player, 'ct_aerial_command') : 0) +
          (player.skills.includes('ct_power_tackle') && !this.hooks.legacyRules ? 4.5 * skillTierMultiplier(player, 'ct_power_tackle') : 0) +
          (!this.hooks.legacyRules ? reserveAerialBonus(player, true, defending, point, this.hooks.markSkill) : 0)
        const atkAerialBondPct = !this.hooks.legacyRules && this.ratings.chemistryBondBonusPct
          ? this.ratings.chemistryBondBonusPct(player, ['aerial_link'])
          : 0
        const adjRawWeight = atkAerialBondPct > 0 ? rawWeight * (1 + atkAerialBondPct / 100) : rawWeight
        const weight = simV2 ? Math.max(1, adjRawWeight) ** 1.35 : adjRawWeight
        contestants.push({ player, weight: weight * (0.85 + jitter() * 0.3), side: attackingSide })
        if (player.skills.includes('aerial')) this.hooks.markSkill(player, 'aerial', true, true)
        if (!this.hooks.legacyRules && player.skills.includes('sh_target_header')) this.hooks.markSkill(player, 'sh_target_header', true, true)
        if (this.hooks.rebalanceV2 && player.skills.includes('lg_off_ball_iq')) this.hooks.markSkill(player, 'lg_off_ball_iq', true, true)
        if (!this.hooks.legacyRules && player.skills.includes('ct_aerial_command')) this.hooks.markSkill(player, 'ct_aerial_command', true, true)
        if (!this.hooks.legacyRules && player.skills.includes('ct_power_tackle')) this.hooks.markSkill(player, 'ct_power_tackle', true, true)
      }
    }
    for (const player of defending.players) {
      if (!player.onPitch) continue
      const dist = distance(player, point)
      const isGk = player.position === 'GK'
      if (dist <= (isGk ? 11 : 13)) {
        const route = liveHigh && imprintPlay.aerialRoute(player, point, liveHigh.cross, liveHigh.diagonal, liveHigh.otherHigh)
        const bonus = route ? imprintPlay.rating(player) : 0
        const rawWeight = (bonus ? (isGk ? 0.4*2 + 0.3*4.5 : (simV2?0.38:0.4)*bonus + (simV2?0.37:0.3)*2):0) + (isGk
          ? 0.4 * this.ratings.eff(player, 'rushing', { aerial: true }) + 0.3 * this.ratings.eff(player, 'handling') + 0.2 * this.ratings.eff(player, 'anticipation') + 10
          : (simV2 ? 0.38 : 0.4) * this.ratings.eff(player, 'heading', { aerial: true }) + (simV2 ? 0.37 : 0.3) * this.ratings.eff(player, 'strength', { aerial: true }) + (simV2 ? 0.15 : 0.2) * this.ratings.eff(player, 'defPos') + 0.1 * this.ratings.eff(player, 'anticipation')) + Math.max(0, player.height - 175) * 0.2 + (isGk && !this.hooks.legacyRules && player.skills.includes('gk_high_ball') ? 5 * skillTierMultiplier(player, 'gk_high_ball') : 0) + (simV2 && isGk && !this.hooks.legacyRules && player.skills.includes('gk_sweeper') ? 5 * skillTierMultiplier(player, 'gk_sweeper') : 0) + (isGk && !this.hooks.legacyRules && player.skills.includes('ct_triangle_jump') ? 6.5 * skillTierMultiplier(player, 'ct_triangle_jump') : 0) + (!isGk && !this.hooks.legacyRules && player.skills.includes('sh_clear_header') ? 6 * skillTierMultiplier(player, 'sh_clear_header') : 0) + (!isGk && !this.hooks.legacyRules && player.skills.includes('ct_aerial_command') ? 6 * skillTierMultiplier(player, 'ct_aerial_command') : 0) + (!isGk && !this.hooks.legacyRules && player.skills.includes('ct_power_tackle') ? 4.5 * skillTierMultiplier(player, 'ct_power_tackle') : 0) + (!this.hooks.legacyRules ? reserveAerialBonus(player, false, attacking, point, this.hooks.markSkill) : 0)
        if (isGk && !this.hooks.legacyRules && player.skills.includes('gk_high_ball')) this.hooks.markSkill(player, 'gk_high_ball', true, true)
        if (simV2 && isGk && !this.hooks.legacyRules && player.skills.includes('gk_sweeper')) this.hooks.markSkill(player, 'gk_sweeper', true, true)
        if (isGk && !this.hooks.legacyRules && player.skills.includes('ct_triangle_jump')) this.hooks.markSkill(player, 'ct_triangle_jump', true, true)
        const defAerialBondPct = !this.hooks.legacyRules && this.ratings.chemistryBondBonusPct
          ? this.ratings.chemistryBondBonusPct(player, ['aerial_wall'])
          : 0
        const adjDefWeight = defAerialBondPct > 0 ? rawWeight * (1 + defAerialBondPct / 100) : rawWeight
        const weight = simV2 ? Math.max(1, adjDefWeight) ** 1.35 : adjDefWeight
        contestants.push({ player, weight: weight * (0.85 + jitter() * 0.3), side: defending.side })
        if (!isGk && player.skills.includes('aerial')) this.hooks.markSkill(player, 'aerial', true, true)
        if (!isGk && !this.hooks.legacyRules && player.skills.includes('sh_clear_header')) this.hooks.markSkill(player, 'sh_clear_header', true, true)
        if (!isGk && !this.hooks.legacyRules && player.skills.includes('ct_aerial_command')) this.hooks.markSkill(player, 'ct_aerial_command', true, true)
        if (!isGk && !this.hooks.legacyRules && player.skills.includes('ct_power_tackle')) this.hooks.markSkill(player, 'ct_power_tackle', true, true)
      }
    }
    return contestants
  }

  /**
   * 球落在地上没人控制时，够得着球的人（两队全部场上球员）各自的抢球得分（再乘 0.75–1.25 的随机扰动，由调用方提供）。
   * 够得着：离球不超过 reachOf。
   */
  looseBallContestants(teams: MatchTeamState[], ball: { x: number; y: number }, jitter: () => number, second=false): Contestant[] {
    const candidates: Contestant[] = []
    const simV2 = !!this.hooks.simV2
    for (const team of teams) {
      for (const player of team.players) {
        if (!player.onPitch) continue
        const dist = distance(player, ball)
        const reach = 4.5 + this.ratings.eff(player, 'anticipation') * 0.035 + this.ratings.eff(player, 'speed') * 0.01 + this.ratings.eff(player, 'acceleration') * 0.01
        if (dist <= reach) {
          const gk = player.position === 'GK'
          const progress = progressOf(player.side, player.x)
          const oppTeam = teams.find((t) => t.side !== team.side)
          const rLoose = !this.hooks.legacyRules ? reserveLooseBallBonus(player, oppTeam, this.hooks.markSkill) : 0
          const rawWeight = (gk
            ? 0.5 * this.ratings.eff(player, 'rushing') + 0.3 * this.ratings.eff(player, 'handling') + 1
              + (!this.hooks.legacyRules && player.skills.includes('sh_gk_loose_claim') ? 6 * skillTierMultiplier(player, 'sh_gk_loose_claim') : 0)
              + (simV2 && !this.hooks.legacyRules && player.skills.includes('gk_sweeper') ? 8 * skillTierMultiplier(player, 'gk_sweeper') : 0)
            : (simV2 ? 0.28 : 0.35) * (this.ratings.eff(player, 'anticipation') + (second && imprintPlay.active(player,'second-contact') ? imprintPlay.rating(player):0)) +
              (simV2 ? 0.18 : 0.2) * (player.position === 'CB' ? this.ratings.eff(player, 'defPos') : this.ratings.eff(player, 'offBall')) +
              (simV2 ? 0.30 : 0.2) * this.ratings.eff(player, 'strength') +
              (simV2 ? 0.12 : 0.07) * this.ratings.eff(player, 'speed') +
              (simV2 ? 0.12 : 0.08) * this.ratings.eff(player, 'acceleration') +
              (player.skills.includes('lg_off_ball_iq') && !this.hooks.legacyRules ? 6 * legendMultiplier(player, 'lg_off_ball_iq') : 0) +
              (simV2 && !this.hooks.legacyRules && player.skills.includes('sh_ball_magnet') ? 4 * skillTierMultiplier(player, 'sh_ball_magnet') : 0) +
              (simV2 && !this.hooks.legacyRules && player.skills.includes('lg_anticipate') ? 6 * legendMultiplier(player, 'lg_anticipate') : 0) +
              (simV2 && !this.hooks.legacyRules && player.skills.includes('lg_opportunist') && progress > 0.65 ? 7 * legendMultiplier(player, 'lg_opportunist') : 0) +
              (!this.hooks.legacyRules && player.skills.includes('cb_cover') && progress < 0.5 ? 5 * skillTierMultiplier(player, 'cb_cover') : 0) +
              (!this.hooks.legacyRules && player.skills.includes('ct_face_block') && progress < 0.5 ? 5 * skillTierMultiplier(player, 'ct_face_block') : 0) +
              (!this.hooks.legacyRules && player.skills.includes('ct_offside_trap') && progress < 0.5 ? 5 * skillTierMultiplier(player, 'ct_offside_trap') : 0) +
              (!this.hooks.legacyRules && player.skills.includes('sh_counter_press') && progress > 0.5 ? 5 * skillTierMultiplier(player, 'sh_counter_press') : 0) +
              (!this.hooks.legacyRules && player.skills.includes('sh_box_poacher') && progress > 0.72 ? 6 * skillTierMultiplier(player, 'sh_box_poacher') : 0) +
              (!this.hooks.legacyRules && player.skills.includes('ct_silver_poacher') && progress > 0.65 ? 5.5 * skillTierMultiplier(player, 'ct_silver_poacher') : 0) +
              Math.max(0, player.height - 175) * 0.15) + rLoose
          if (gk && !this.hooks.legacyRules && player.skills.includes('sh_gk_loose_claim')) this.hooks.markSkill(player, 'sh_gk_loose_claim', true, true)
          if (simV2 && gk && !this.hooks.legacyRules && player.skills.includes('gk_sweeper')) this.hooks.markSkill(player, 'gk_sweeper', true, true)
          if (simV2 && !gk && !this.hooks.legacyRules && player.skills.includes('sh_ball_magnet')) this.hooks.markSkill(player, 'sh_ball_magnet', true, true)
          if (simV2 && !gk && !this.hooks.legacyRules && player.skills.includes('lg_anticipate')) this.hooks.markSkill(player, 'lg_anticipate', true, true)
          if (this.hooks.rebalanceV2 && !gk && player.skills.includes('lg_off_ball_iq')) this.hooks.markSkill(player, 'lg_off_ball_iq', true, true)
          if (simV2 && !gk && !this.hooks.legacyRules && player.skills.includes('lg_opportunist') && progress > 0.65) this.hooks.markSkill(player, 'lg_opportunist', true, true)
          if (!gk && !this.hooks.legacyRules && player.skills.includes('cb_cover') && progress < 0.5) this.hooks.markSkill(player, 'cb_cover', true, true)
          if (!gk && !this.hooks.legacyRules && player.skills.includes('ct_face_block') && progress < 0.5) this.hooks.markSkill(player, 'ct_face_block', true, true)
          if (!gk && !this.hooks.legacyRules && player.skills.includes('ct_offside_trap') && progress < 0.5) this.hooks.markSkill(player, 'ct_offside_trap', true, true)
          if (!gk && !this.hooks.legacyRules && player.skills.includes('sh_counter_press')) this.hooks.markSkill(player, 'sh_counter_press', progress > 0.5, progress > 0.5)
          if (!gk && !this.hooks.legacyRules && player.skills.includes('sh_box_poacher')) this.hooks.markSkill(player, 'sh_box_poacher', progress > 0.72, progress > 0.72)
          if (!gk && !this.hooks.legacyRules && player.skills.includes('ct_silver_poacher') && progress > 0.65) this.hooks.markSkill(player, 'ct_silver_poacher', true, true)
          const looseBondPct = !this.hooks.legacyRules && this.ratings.chemistryBondBonusPct
            ? Math.min(20,
              (progress >= 0.45 ? this.ratings.chemistryBondBonusPct(player, ['counter_press'], (mate) => distance(player, mate) <= 18) : 0)
              + (progress < 0.55 ? this.ratings.chemistryBondBonusPct(player, ['offside_cut']) : 0))
            : 0
          const adjLooseRaw = looseBondPct > 0 ? rawWeight * (1 + looseBondPct / 100) : rawWeight
          const weight = simV2 ? Math.max(1, adjLooseRaw) ** 1.35 : adjLooseRaw
          candidates.push({ player, weight: weight * (0.75 + jitter() * 0.5) })
        }
      }
    }
    return candidates
  }
}
