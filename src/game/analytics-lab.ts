import { ALL_ATTRIBUTES, GK_ATTRIBUTES, type AttrKey, type Attributes, type GameState, type Player } from './types.ts'
import { caCeilingOf } from './ca.ts'
import { clubCeilingBonus, effectiveClubCeilings } from './cup-rewards.ts'
import { CEILING_BREAK_GOLD_BONUS } from './data/legend-skills.ts'
import { economyOf, facilityLevel, isFacilityAvailable, MAX_FACILITY_STAGE } from './economy.ts'
import { personalHiddenCeiling } from './hidden-ceilings.ts'
import { legendValue } from './legend-bonus.ts'
import { legendCoachCeilingBonus, legendCoachClubId } from './legend-coaches.ts'
import { MAX_TOTAL_CEILING_BONUS } from './peak-milestones.ts'
import { peakSkillPairBonuses } from './peak-reward.ts'
import { derivedRng } from './rng.ts'
import {
  attrHardLimit,
  attrLimit,
  basePeakHiddenAttr,
  HIDDEN_ATTR_CEILING_MIN,
  HIDDEN_ATTR_HARD_MAX,
  hiddenCeilingBonusFromMain,
  isMainAttr,
  mainAttrsFor,
  playerEmbeddedCeilingBonus,
} from './scale.ts'

export type HiddenCeilingGrade = 'ordinary' | 'solid' | 'high' | 'elite'
export type AnalyticsHiddenMode = 'locked' | 'tier' | 'approx' | 'exact'

export interface OwnMainCeilingEntry {
  key: AttrKey
  current: number
  baseCeiling: number
  effectiveCeiling: number
  usedBonus: number
  remainingBonusRoom: number
}

export interface OwnHiddenCeilingEntry {
  key: AttrKey
  current: number
  grade?: HiddenCeilingGrade
  gradeLabel?: string
  est?: number
  min?: number
  max?: number
  baseCeiling?: number
  effectiveCeiling?: number
}

export interface OwnPlayerAnalyticsReport {
  labStage: number
  labLevel: number
  basePeakCa: number
  effectivePeakCa: number
  maxTotalBonus: number
  mainAttrs: OwnMainCeilingEntry[]
  hiddenMode: AnalyticsHiddenMode
  hiddenAttrs: OwnHiddenCeilingEntry[]
}

const GK_ATTR_SET = new Set<string>(GK_ATTRIBUTES)

export function analyticsLabStage(game: Pick<GameState, 'economy'>): number {
  const raw = game.economy?.analytics
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return 1
  return Math.max(1, Math.min(MAX_FACILITY_STAGE, Math.round(raw)))
}

export function analyticsLabLevel(game: Pick<GameState, 'economy'>): number {
  return facilityLevel(analyticsLabStage(game))
}

export function hiddenCeilingGrade(ceiling: number): { grade: HiddenCeilingGrade; label: string } {
  if (ceiling >= 38) return { grade: 'elite', label: '殿堂 (38–40)' }
  if (ceiling >= 34) return { grade: 'high', label: '卓越 (34–37)' }
  if (ceiling >= 30) return { grade: 'solid', label: '优秀 (30–33)' }
  return { grade: 'ordinary', label: '普通 (26–29)' }
}

/**
 * 运动科学实验室提供的本队球员上限透视报告：
 * - LV1：主属性基础上限 + 俱乐部/教练/突破有效上限 + 理论峰值 CA + 剩余突破加成空间；
 * - LV2：逐项解锁 11 项隐藏属性个人上限分档（普通/优秀/卓越/殿堂）；
 * - LV3：逐项解锁 11 项隐藏属性个人上限较准估值（±2）；
 * - LV4–LV5：逐项解锁精确个人隐藏上限（26–40）与联动有效上限。
 */
export function ownPlayerAnalyticsReport(game: GameState, player: Player): OwnPlayerAnalyticsReport | undefined {
  if (!isFacilityAvailable('analytics', game.season?.index ?? 1)) return undefined
  const eco = game.economy ?? economyOf(game)
  const labStage = Math.max(1, Math.min(MAX_FACILITY_STAGE, Math.round(eco.analytics ?? 1)))
  const labLevel = facilityLevel(labStage)
  const gk = player.positions.GK > 0
  const mainKeys = mainAttrsFor(gk)
  const clubBonus = Math.max(0, clubCeilingBonus(game) + legendCoachCeilingBonus(legendCoachClubId(game)))
  const ceilingBreakBonus = legendValue(player, 'lg_ceiling_break', CEILING_BREAK_GOLD_BONUS)
  const peakPairBonuses = peakSkillPairBonuses(player.skills)
  const effectiveCeilings = effectiveClubCeilings(player, clubBonus, ceilingBreakBonus, 2)

  const basePeakAttrs = {} as Attributes
  const mainAttrs: OwnMainCeilingEntry[] = mainKeys.map((key) => {
    const baseLimit = attrLimit(key, gk)
    const hardLimit = attrHardLimit(key, gk)
    const raw = player.ceilings?.[key]
    const personal = Number.isFinite(raw) && raw > 0 ? Math.min(hardLimit, raw) : baseLimit
    const embedded = playerEmbeddedCeilingBonus(player, key, personal)
    const baseFloor = Math.round(player.baseAttrs?.[key] ?? (player.equippedCardId ? 0 : player.attrs[key] ?? 0))
    const baseCeiling = Math.round(Math.min(baseLimit, Math.max(baseFloor, personal - embedded)))
    const personalBase = Math.max(0, personal - embedded)
    // 卡面自带的《上限突破》与巅峰双属性突破技能书（如《边路爆点》+50）同样计入单项 +500 总上限加成池。
    const rawBonus = Math.min(MAX_TOTAL_CEILING_BONUS, clubBonus + embedded + ceilingBreakBonus + (peakPairBonuses[key] ?? 0))
    const cappedWithSkill = Math.min(hardLimit, personalBase + rawBonus)
    const preciseEffective = Math.max(effectiveCeilings[key], cappedWithSkill)
    effectiveCeilings[key] = preciseEffective
    const effectiveCeiling = Math.round(preciseEffective)
    const usedBonus = Math.round(Math.min(MAX_TOTAL_CEILING_BONUS, Math.max(rawBonus, effectiveCeiling - baseCeiling)))
    const remainingBonusRoom = Math.round(Math.max(0, MAX_TOTAL_CEILING_BONUS - usedBonus))
    basePeakAttrs[key] = baseCeiling
    return {
      key,
      current: Math.round(player.attrs[key] ?? 0),
      baseCeiling,
      effectiveCeiling,
      usedBonus,
      remainingBonusRoom,
    }
  })

  for (const key of ALL_ATTRIBUTES) {
    if (isMainAttr(key, gk)) continue
    if (!gk && GK_ATTR_SET.has(key)) basePeakAttrs[key] = 0
    else basePeakAttrs[key] = basePeakHiddenAttr(player, key)
  }

  const basePeakCa = Math.round(caCeilingOf(basePeakAttrs, gk))
  const effectivePeakCa = Math.round(caCeilingOf(effectiveCeilings, gk))

  const hiddenMode: AnalyticsHiddenMode =
    labLevel >= 4 ? 'exact' : labLevel === 3 ? 'approx' : labLevel === 2 ? 'tier' : 'locked'
  const hiddenBonus = hiddenCeilingBonusFromMain(Math.min(MAX_TOTAL_CEILING_BONUS, clubBonus + ceilingBreakBonus))
  const hiddenKeys = ALL_ATTRIBUTES.filter((key) => !isMainAttr(key, gk) && (gk || !GK_ATTR_SET.has(key)))
  const hiddenAttrs: OwnHiddenCeilingEntry[] = hiddenKeys.map((key) => {
    const current = Math.round(player.attrs[key] ?? 0)
    if (hiddenMode === 'locked') return { key, current }
    const baseCap = personalHiddenCeiling(player, key)
    const effCap = Math.min(HIDDEN_ATTR_HARD_MAX, Math.round((baseCap + hiddenBonus) * 10) / 10)
    const { grade, label } = hiddenCeilingGrade(baseCap)
    if (hiddenMode === 'tier') {
      return { key, current, grade, gradeLabel: label }
    }
    if (hiddenMode === 'approx') {
      const rng = derivedRng(game.seed, 'analytics-lab-lv3', player.id, key)
      // 偏移取 [-1.5, +1.5] 步进 0.5，取整到 0.5 后与真实值误差严格 <= 2，保证真值恒落在 [min, max]。
      const offset = (rng.int(7) - 3) * 0.5
      const est = Math.max(
        HIDDEN_ATTR_CEILING_MIN,
        Math.min(HIDDEN_ATTR_HARD_MAX, Math.round((baseCap + offset) * 2) / 2),
      )
      return {
        key,
        current,
        grade,
        gradeLabel: label,
        est,
        min: Math.max(HIDDEN_ATTR_CEILING_MIN, Math.floor(est - 2)),
        max: Math.min(HIDDEN_ATTR_HARD_MAX, Math.ceil(est + 2)),
      }
    }
    return {
      key,
      current,
      grade,
      gradeLabel: label,
      baseCeiling: baseCap,
      effectiveCeiling: effCap,
    }
  })

  return {
    labStage,
    labLevel,
    basePeakCa,
    effectivePeakCa,
    maxTotalBonus: MAX_TOTAL_CEILING_BONUS,
    mainAttrs,
    hiddenMode,
    hiddenAttrs,
  }
}
