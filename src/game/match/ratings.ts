import { starTraitOf } from '../data/star-traits.ts'
import type { TraitCondition } from '../data/star-traits.ts'
import type { AttrKey, BaseTraitId, ChemistryBondEffectId } from '../types.ts'
import { MAIN_ATTR_SCALE, isMainAttr, MAX_ATTR_RATING } from '../scale.ts'
import { TRAITS } from '../data/skills.ts'
import { effectiveAttr } from '../ca.ts'
import { detailedPositionValue } from '../detailed-positions.ts'
import {
  chemistryAttrMultiplier,
  chemistryKey,
  selectActiveChemistryBonds,
  sumMatchingBondPct,
  type ActivePlayerBond,
} from '../chemistry.ts'
import { derivedRng } from '../rng.ts'
import { legendMultiplier } from '../legend-bonus.ts'
import { COACH_BOND_ATTR_MULTIPLIER } from '../legend-coach-bond.ts'
import { homeAtmosphereBonus } from '../economy.ts'
import { conditioningLateFadeRelief } from '../position-complex.ts'
import { isHighIntensityTactics } from '../age-profile.ts'
import { opponentSide, skillTierMultiplier } from './team.ts'
import { clamp, progressOf, wideZone } from './pitch.ts'
import { reserveAuxAttrBonus } from './tactical-counters.ts'
import { CLASSIC_CUP_REWARD_BOOK_ID, NATIONAL_BOND_ATTRS, NATIONAL_BOND_BASE_BONUS, NATIONAL_BOND_MAX_COMPATRIOTS } from '../data/legend-cup-skill.ts'
import { satisfactionAttrMultiplier } from '../satisfaction-effects.ts'
import type { MatchEventContext, MatchPlayerState, MatchSide, MatchState, MatchTeamState } from './types.ts'

const NATIONAL_BOND_ATTR_SET: ReadonlySet<AttrKey> = new Set(NATIONAL_BOND_ATTRS)

/**
 * 02 经典国家队杯冠军唯一彩书《同袍之志》：
 * 场上每多 1 名同国籍队友（最多计 5 名，6 名同国籍同场满层），为场上所有同国籍球员提供有效属性加成；
 * 同队同国籍多名球员携带不叠加，仅取场上最高档位携带者倍率。
 */
export function nationalBondAttrBonus(
  player: MatchPlayerState,
  key: AttrKey,
  team: MatchTeamState | undefined,
): number {
  if (!team || !player.onPitch || !NATIONAL_BOND_ATTR_SET.has(key)) return 0
  const country = player.country?.trim()
  if (!country) return 0
  let sameCountryOnPitch = 0
  let bestMultiplier = 0
  for (const mate of team.players) {
    if (!mate.onPitch || mate.country?.trim() !== country) continue
    sameCountryOnPitch++
    if (mate.skills.includes(CLASSIC_CUP_REWARD_BOOK_ID)) {
      const m = skillTierMultiplier(mate, CLASSIC_CUP_REWARD_BOOK_ID)
      if (m > bestMultiplier) bestMultiplier = m
    }
  }
  if (bestMultiplier <= 0 || sameCountryOnPitch <= 1) return 0
  const stacks = Math.min(NATIONAL_BOND_MAX_COMPATRIOTS, sameCountryOnPitch - 1)
  return stacks * NATIONAL_BOND_BASE_BONUS * bestMultiplier
}

/**
 * 评分所需的比赛状态。MatchState 满足它；别的引擎（比如新的 2D 物理引擎）只要提供这几个字段就能复用同一套评分。
 * `teamTraits / teamTraitStep` 是光环特性的逐步缓存，会写回这个对象。
 */
export type RatingsState = Pick<MatchState, 'seed' | 'step' | 'clock' | 'score' | 'teams' | 'teamTraits' | 'teamTraitStep' | 'homeAtmosphereScale' | 'rebalanceV2'>

/**
 * 属性评分：把球员的原始属性换成“这一刻的有效评分”（体能折损、位置熟练度、受伤、专属特性、球队光环、基础特性）。
 * 从 MatchEngine 原样搬出来，供结算内核（resolution.ts）和任何调用方共用；行为与搬出前逐位一致。
 */
export class MatchRatings {
  constructor(
    private readonly stateOf: () => RatingsState,
    private readonly durationOf: () => number,
  ) {}

  pairChemistry(a: MatchPlayerState, b: MatchPlayerState): number {
    if (a.side !== b.side || a.sourceId === b.sourceId) return 0
    const team = this.stateOf().teams[a.side === 'home' ? 0 : 1]
    return team.chemistry?.[chemistryKey(a.sourceId, b.sourceId)] ?? 0
  }

  /** 新版默契羁绊：返回该球员当前在场激活的最多 3 条职责小类羁绊（优先手动锁定，其余按百分比高到低补齐）。 */
  activeChemistryBonds(player: MatchPlayerState): ActivePlayerBond[] {
    if (!player.onPitch || player.sentOff) return []
    const team = this.stateOf().teams[player.side === 'home' ? 0 : 1]
    if (!team?.chemistryBonds) return []
    const onPitchMateIds: string[] = []
    for (let i = 0; i < team.players.length; i++) {
      const mate = team.players[i]
      if (!mate.onPitch || mate.sentOff || mate.sourceId === player.sourceId) continue
      onPitchMateIds.push(mate.sourceId)
    }
    return selectActiveChemistryBonds(
      player.sourceId,
      onPitchMateIds,
      team.chemistry,
      team.chemistryBonds,
      team.chemistryLocks,
      chemistryKey,
    )
  }

  /** 新版默契技能：在给定触发机制集合与搭档条件（如距离/接球人/区域）下，汇总该球员激活的前 3 条羁绊增益百分比。 */
  chemistryBondBonusPct(
    player: MatchPlayerState,
    effectIds: readonly ChemistryBondEffectId[],
    partnerFilter?: (mate: MatchPlayerState) => boolean,
  ): number {
    if (!player.onPitch || player.sentOff) return 0
    const team = this.stateOf().teams[player.side === 'home' ? 0 : 1]
    if (team?.chemistryBondVersion !== 1 || !team.chemistryBonds) return 0
    const active = this.activeChemistryBonds(player)
    if (!active.length) return 0
    if (!partnerFilter) return sumMatchingBondPct(active, effectIds)
    const mateById = new Map<string, MatchPlayerState>()
    for (let i = 0; i < team.players.length; i++) {
      const m = team.players[i]
      if (m.onPitch && !m.sentOff) mateById.set(m.sourceId, m)
    }
    return sumMatchingBondPct(active, effectIds, (partnerId) => {
      const mate = mateById.get(partnerId)
      return !!mate && partnerFilter(mate)
    })
  }

  /** 球员与当前在场其余队友的平均默契（0–100）；换人或红牌离场时实时重算。 */
  onPitchChemistry(player: MatchPlayerState): number {
    if (!player.onPitch || player.sentOff) return 0
    const team = this.stateOf().teams[player.side === 'home' ? 0 : 1]
    const table = team?.chemistry
    if (!table) return 0
    let sum = 0
    let count = 0
    for (let i = 0; i < team.players.length; i++) {
      const mate = team.players[i]
      if (!mate.onPitch || mate.sentOff || mate.sourceId === player.sourceId) continue
      sum += table[chemistryKey(player.sourceId, mate.sourceId)] ?? 0
      count++
    }
    return count > 0 ? sum / count : 0
  }

  teamOf(side: MatchSide): MatchTeamState | undefined {
    return this.stateOf().teams[side === 'home' ? 0 : 1]
  }

  opponentTeamOf(side: MatchSide): MatchTeamState | undefined {
    return this.stateOf().teams[side === 'home' ? 1 : 0]
  }

  scoreOf(side: MatchSide): number {
    return this.stateOf().score[side] ?? 0
  }

  activeShout(player: MatchPlayerState): MatchPlayerState['shoutState'] | undefined {
    const shout = player.shoutState
    const clock = this.stateOf().clock
    return shout && clock >= shout.appliedAt && clock < shout.expiresAt ? shout : undefined
  }

  eff(player: MatchPlayerState, key: Parameters<typeof effectiveAttr>[3], ctx: MatchEventContext = {}): number {
    const rawRatio = player.stamina / Math.max(1, player.maxStamina)
    const condLv = this.teamOf(player.side)?.positionComplex?.conditioning ?? 0
    const fadeRelief = condLv > 0 ? conditioningLateFadeRelief(condLv) : 0
    const ratio = fadeRelief > 0 ? Math.min(1, rawRatio + (1 - rawRatio) * fadeRelief * 0.5) : rawRatio
    const gk = player.position === 'GK'
    // 内部机制（见 legend-coach-bond.ts）：教练磨合名单里的球员在比赛中放大全部主属性，
    // 并允许突破常规上限（MAX_ATTR_RATING 同倍率抬高）；隐藏属性不受影响。不上任何界面。
    const bondedMain = player.coachBond === true && isMainAttr(key, gk)
    let value = effectiveAttr(player.attrs, ratio, player.detailedPosition ? detailedPositionValue(player, player.detailedPosition) : player.positions[player.position], key, gk)
    if (bondedMain) value *= COACH_BOND_ATTR_MULTIPLIER
    const awayComposure = player.side === 'away' ? this.teamOf('away')?.awayComposureBonus ?? 0 : 0
    if (awayComposure > 0 && (key === 'composure' || key === 'decisions' || key === 'teamwork')) {
      value *= 1 + awayComposure
    }
    if (player.satisfaction) value *= satisfactionAttrMultiplier(player.satisfaction)
    if (player.side === 'home') {
      const homeTeam = this.stateOf().teams[0]
      if (homeTeam?.stadiumStage && homeTeam.stadiumStage > 0) {
        value += homeAtmosphereBonus(homeTeam.stadiumStage) * (this.stateOf().homeAtmosphereScale ?? 1)
      }
    }
    const star = player.traitId ? starTraitOf(player.traitId) : undefined
    if (star?.kind === 'attr' && star.attr === key && this.traitConditionMet(player, star.when, ctx) && this.traitRoll(player, 'attr', star.chance)) value += star.bonus / MAIN_ATTR_SCALE
    if (star?.kind === 'hotStreak' && key === 'shooting') value += (star.bonus / MAIN_ATTR_SCALE) * player.stats.goals
    value += this.teamTraitBonus(player.side, key)
    if ((key === 'decisions' || key === 'composure' || key === 'passing' || key === 'tackling') && this.stateOf().score[player.side] < this.stateOf().score[opponentSide(player.side)]) {
      const team = this.teamOf(player.side)
      const leader = team?.players.find((entry) => entry.onPitch && entry.skills.includes('lg_leader'))
      if (leader) value += 4 * legendMultiplier(leader, 'lg_leader')
    }
    if (player.skills.length > 0) {
      if (player.skills.includes('lg_vision_master') && key === 'vision' && (ctx.passing || ctx.finalThird)) value += 7 * legendMultiplier(player, 'lg_vision_master')
      if (this.stateOf().rebalanceV2 && player.skills.includes('lg_off_ball_iq') && key === 'offBall') value += 6 * legendMultiplier(player, 'lg_off_ball_iq')
      if (player.skills.includes('lg_game_management') && key === 'passing' && ctx.passing && this.stateOf().score[player.side] > this.stateOf().score[opponentSide(player.side)]) value += 3 * legendMultiplier(player, 'lg_game_management')
      if (player.skills.includes('lg_clutch') && (key === 'shooting' || key === 'composure') && this.matchProgress() >= 75 / 90) value += 5 * legendMultiplier(player, 'lg_clutch')
      if (key === 'composure' && player.skills.includes('sh_aux_penalty_calm')) {
        if (ctx.penalty) {
          value += 8 * skillTierMultiplier(player, 'sh_aux_penalty_calm')
        } else if (this.stateOf().rebalanceV2 && this.matchProgress() >= 75 / 90) {
          const diff = this.stateOf().score[player.side] - this.stateOf().score[opponentSide(player.side)]
          if (diff <= 0 && diff >= -1) value += 2.5 * skillTierMultiplier(player, 'sh_aux_penalty_calm')
        }
      }
      if ((key === 'composure' || key === 'decisions') && player.skills.includes('sh_aux_comeback') && this.traitConditionMet(player, 'behind', ctx)) {
        value += 5 * skillTierMultiplier(player, 'sh_aux_comeback')
      }
      if ((key === 'defPos' || key === 'anticipation') && player.skills.includes('sh_aux_hold_lead') && this.traitConditionMet(player, 'ahead', ctx)) {
        value += 5 * skillTierMultiplier(player, 'sh_aux_hold_lead')
      }
      if ((key === 'composure' || key === 'acceleration') && player.skills.includes('sh_aux_late_surge') && this.traitConditionMet(player, 'late', ctx)) {
        value += 5 * skillTierMultiplier(player, 'sh_aux_late_surge')
      }
      if ((key === 'anticipation' || key === 'firstTouch') && player.skills.includes('sh_aux_fast_start') && this.traitConditionMet(player, 'early', ctx)) {
        value += 6 * skillTierMultiplier(player, 'sh_aux_fast_start')
      }
      if ((key === 'acceleration' || key === 'composure' || key === 'anticipation') && player.skills.includes('sh_aux_super_sub') && this.traitConditionMet(player, 'subbedOn', ctx)) {
        value += 5 * skillTierMultiplier(player, 'sh_aux_super_sub')
      }
      if ((key === 'teamwork' || key === 'vision') && player.skills.includes('sh_aux_home_boost') && this.traitConditionMet(player, 'home', ctx)) {
        value += 5 * skillTierMultiplier(player, 'sh_aux_home_boost')
      }
      if ((key === 'composure' || key === 'firstTouch') && player.skills.includes('sh_aux_away_steel') && this.traitConditionMet(player, 'away', ctx)) {
        value += 5 * skillTierMultiplier(player, 'sh_aux_away_steel')
      }
      if ((key === 'agility' || key === 'defPos') && player.skills.includes('sh_aux_tired_grit') && this.traitConditionMet(player, 'tired', ctx)) {
        value += 5 * skillTierMultiplier(player, 'sh_aux_tired_grit')
      }
    }
    value += reserveAuxAttrBonus(player, key, this.teamOf(player.side), this.opponentTeamOf(player.side))
    value += nationalBondAttrBonus(player, key, this.teamOf(player.side))
    const trait = player.traitId ? TRAITS[player.traitId as BaseTraitId] : undefined
    if (trait) {
      switch (trait.effect) {
        case 'vision':
          if (key === 'vision' && (ctx.passing || ctx.finalThird)) value += trait.value
          break
        case 'finishing':
          if (key === 'shooting' && ctx.inBox) value += trait.value
          break
        case 'dribbling':
          if (key === 'dribbling') value += trait.value
          break
        case 'tackling':
          if (key === 'tackling') value += trait.value
          break
        case 'aerial':
          if ((key === 'heading' || key === 'strength') && ctx.aerial) value += trait.value
          break
        case 'pace':
          if (key === 'acceleration') value += trait.value * 0.5
          break
        case 'gkWall':
          if (key === 'reflexes') value += trait.value
          break
        case 'gkSweep':
          if (key === 'rushing') value += trait.value
          break
        case 'cross':
          if (key === 'passing' && ctx.crossing) value += trait.value
          break
        case 'link':
          if (key === 'firstTouch' && ctx.finalThird) value += trait.value
          break
        case 'overlap':
          if ((key === 'offBall' || key === 'acceleration') && ctx.wide) value += trait.value
          break
        case 'stamina':
          break
      }
    }
    const shout = player.shoutState
    if (shout && shout.delta !== 0) {
      const clock = this.stateOf().clock
      if (clock >= shout.appliedAt && clock < shout.expiresAt) {
        const original = shout.attrs.includes(key) ? shout.delta
          : key === 'composure' || key === 'decisions' || key === 'teamwork' ? shout.delta * 0.55 : 0
        const boost = shout.coachDeltas?.[key]
        value += boost && clock < boost.expiresAt ? boost.value : boost?.fallback ?? original
      }
    }
    if (player.routeId) {
      value += routeAttrDelta(player, key, ctx)
    }
    let rating = clamp(value * (player.injured ? 0.7 : 1), 1, bondedMain ? MAX_ATTR_RATING * COACH_BOND_ATTR_MULTIPLIER : MAX_ATTR_RATING)
    // 旧版回放兼容：无 chemistryBondVersion 时保持旧全属性 +4%；新版（chemistryBondVersion === 1）已改为
    // 技能书式条件触发双人默契技（在 resolution.ts 各动作结算中按场景触发），不再统一加静态属性。
    const team = this.stateOf().teams[player.side === 'home' ? 0 : 1]
    if (team?.chemistryBondVersion !== 1) {
      const chemAvg = this.onPitchChemistry(player)
      if (chemAvg > 0) rating *= chemistryAttrMultiplier(chemAvg)
    }
    // 巅峰之旅的教练场上加成：在常规上限**之后**叠加，满属性球员也不会把加点吃掉。
    // 首发开球即获得、替补上场即获得；换下或被罚下后不再进入结算。
    const coachPoints = player.coachBonus?.[key]
    if (!coachPoints || !player.onPitch || player.sentOff) return rating
    return rating + coachPoints / MAIN_ATTR_SCALE
  }

  traitConditionMet(player: MatchPlayerState, when: TraitCondition, ctx: MatchEventContext = {}): boolean {
    switch (when) {
      case 'any': return true
      case 'late': return this.matchProgress() >= 75 / 90
      case 'early': return this.matchProgress() <= 15 / 90
      case 'secondHalf': return this.matchProgress() >= 0.5
      case 'behind': return this.stateOf().score[player.side] < this.stateOf().score[opponentSide(player.side)]
      case 'ahead': return this.stateOf().score[player.side] > this.stateOf().score[opponentSide(player.side)]
      case 'level': return this.stateOf().score[player.side] === this.stateOf().score[opponentSide(player.side)]
      case 'tired': return player.stamina / Math.max(1, player.maxStamina) < 0.7
      case 'fresh': return player.stamina / Math.max(1, player.maxStamina) > 0.8
      case 'wide': return wideZone(player)
      case 'attackingThird': return progressOf(player.side, player.x) > 0.65
      case 'ownHalf': return progressOf(player.side, player.x) < 0.5
      case 'home': return player.side === 'home'
      case 'away': return player.side === 'away'
      case 'subbedOn': return player.subbedOn === true
      case 'inBox': return ctx.inBox === true
      case 'crossing': return ctx.crossing === true
      case 'aerial': return ctx.aerial === true
    }
  }

  matchProgress(): number {
    return this.durationOf() > 0 ? this.stateOf().clock / this.durationOf() : 0
  }

  teamHighIntensity(side: MatchSide): boolean {
    const team = this.stateOf().teams[side === 'home' ? 0 : 1]
    return team ? isHighIntensityTactics(team.tactics, team.instructions) : false
  }

  traitRoll(player: MatchPlayerState, purpose: string, chance: number): boolean {
    return chance >= 100 || derivedRng(this.stateOf().seed, 'star-trait', purpose, this.stateOf().step, player.id).float() * 100 < chance
  }

  private teamTraitEmptyStep = -1

  teamTraitBonus(side: MatchSide, key: AttrKey): number {
    const state = this.stateOf()
    if (state.teamTraitStep !== state.step) {
      state.teamTraitStep = state.step
      const traits: Record<string, number> = {}
      let count = 0
      for (const team of state.teams) {
        for (const carrier of team.players) {
          if (!carrier.onPitch || !carrier.traitId) continue
          const trait = starTraitOf(carrier.traitId)
          if (trait?.kind !== 'aura' && trait?.kind !== 'intimidate') continue
          if (!this.traitConditionMet(carrier, trait.when)) continue
          const target = `${trait.kind === 'aura' ? carrier.side : opponentSide(carrier.side)}|${trait.attr}`
          const delta = (trait.kind === 'aura' ? trait.bonus : -trait.bonus) / MAIN_ATTR_SCALE
          traits[target] = (traits[target] ?? 0) + delta
          count++
        }
      }
      state.teamTraits = traits
      this.teamTraitEmptyStep = count === 0 ? state.step : -1
    }
    if (this.teamTraitEmptyStep === state.step) return 0
    return state.teamTraits?.[`${side}|${key}`] ?? 0
  }
}

/**
 * 培养路线球风烙印：不占 4+2 技能槽、不消耗 RNG，仅在球员装备带有 routeId 的角色卡时生效。
 * 每条路线提供明确的专精增益与小幅风格取舍，使同一球员切换不同路线卡时在 2D 引擎中呈现不同球风。
 */
export function routeAttrDelta(player: MatchPlayerState, key: AttrKey, ctx: MatchEventContext = {}): number {
  const route = player.routeId
  if (!route) return 0
  const gk = player.position === 'GK'
  const prog = progressOf(player.side, player.x)
  const isWide = Boolean(ctx.wide || ctx.crossing || wideZone(player))
  const isAttackThird = Boolean(ctx.finalThird || ctx.inBox || prog > 0.65)

  switch (route) {
    case 'safe_organization':
      if (!isAttackThird) {
        if (key === 'passing') return 3.5
        if (key === 'firstTouch') return 2.5
        if (key === 'composure') return 2
      } else if (key === 'vision') {
        return -1.5
      }
      return 0
    case 'through_passing':
      if (ctx.passing || isAttackThird) {
        if (key === 'vision') return 4
        if (key === 'passing') return 2.5
      }
      if (key === 'defPos') return -1.5
      return 0
    case 'hold_shape':
      if (key === 'defPos') return 4
      if (key === 'anticipation') return 2.5
      if (key === 'offBall') return -1.5
      return 0
    case 'press_hunt':
      if (key === 'tackling') return 4
      if (key === 'acceleration') return 2
      if (key === 'defPos') return -1.5
      return 0
    case 'calm_finish':
      if (ctx.inBox || (!ctx.longRange && prog > 0.8)) {
        if (key === 'shooting') return 3.5
        if (key === 'composure') return 3.5
      } else {
        if (key === 'shooting') return -2
        if (isAttackThird && key === 'composure') return 2
      }
      return 0
    case 'long_range':
      if (ctx.longRange || !ctx.inBox) {
        if (key === 'shooting') return 4
        if (key === 'strength') return 2
      }
      if (ctx.inBox && key === 'offBall') return -1.5
      return 0
    case 'wing_overdrive':
      if (isWide) {
        if (key === 'dribbling') return 4
        if (key === 'acceleration') return 3
      }
      if (key === 'defPos') return -1.5
      return 0
    case 'pinpoint_cross':
      if (isWide) {
        if (key === 'passing') return 4
        if (key === 'vision') return 2.5
      }
      if (ctx.inBox && key === 'shooting') return -1.5
      return 0
    case 'target_pivot':
      if (ctx.aerial || ctx.inBox || isAttackThird) {
        if (key === 'heading') return 4.5
        if (key === 'strength') return 3
      }
      if (key === 'agility') return -1.5
      return 0
    case 'power_shield':
      if (ctx.pressured || isAttackThird) {
        if (key === 'strength') return 3.5
        if (key === 'firstTouch') return 3
        if (key === 'composure') return 2
      }
      if (key === 'speed') return -1.5
      return 0
    case 'shot_stopper':
      if (!gk) return 0
      if (key === 'reflexes') return 4
      if (key === 'handling') return 3
      if (key === 'rushing') return -2
      return 0
    case 'sweeper_keeper':
      if (!gk) return 0
      if (key === 'rushing') return 4.5
      if (key === 'oneOnOne') return 3
      if (key === 'passing') return 2.5
      if (key === 'handling') return -1.5
      return 0
  }
}

