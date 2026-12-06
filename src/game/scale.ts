import { GK_ATTRIBUTES, type AttrKey } from './types.ts'

/** 存档中的主属性基础 0-1500（奖励可叠加到 2000），隐藏属性基础 0-20、培养硬上限 40。 */
export const MAIN_FIELD_ATTRS = ['passing', 'shooting', 'dribbling', 'tackling', 'strength', 'speed', 'acceleration'] as const
export const MAIN_GK_ATTRS = ['reflexes', 'handling', 'rushing', 'oneOnOne', 'passing', 'composure'] as const

export const MAIN_ATTR_SCALE = 15
export const HIDDEN_ATTR_SCALE = 5
export const MAIN_ATTR_MAX = 1500
export const MAIN_ATTR_HARD_MAX = 2000
export const HIDDEN_ATTR_MAX = 20
/** 保持原始/青训生成和设施加成基准 20，仅新培养允许突破至 40（个人差异化上限区间 26–40）。 */
export const HIDDEN_ATTR_HARD_MAX = 40
/** 新版差异化个人隐藏属性上限的下限（26–40）；非擅长维度不低于此值。 */
export const HIDDEN_ATTR_CEILING_MIN = 26
/** 俱乐部奖杯/成就/教练/技能主属性上限加成向隐藏上限的联动步长：每 +100 主上限联动 +1 隐藏上限（仍封顶 40）。 */
export const HIDDEN_ATTR_CEILING_LINK_STEP = 100
/** CA 使用的基础评分：20 以上每点增加 0.5，0–20 的评分不变。 */
export const HIDDEN_ATTR_OVERFLOW_SLOPE = 0.5
/** 新培养超过旧上限后，剩余成长按半速计，避免全员快速顶到新上限。 */
export const HIDDEN_ATTR_OVERFLOW_GROWTH = 0.5
/** 比赛评分：20 点对应原评分的 70%；35 点回到原 20 点的水平。 */
export const MATCH_HIDDEN_ATTR_MULTIPLIER = 0.7
export const MATCH_HIDDEN_ATTR_RESTORE_POINT = 35
export const CA_MAX = 2000
export const MAX_ATTR_RATING = 100 * MAIN_ATTR_HARD_MAX / MAIN_ATTR_MAX

export type MainAttr = (typeof MAIN_FIELD_ATTRS)[number] | (typeof MAIN_GK_ATTRS)[number]

export function mainAttrsFor(gk: boolean): readonly AttrKey[] {
  return gk ? MAIN_GK_ATTRS : MAIN_FIELD_ATTRS
}

export function isMainAttr(key: AttrKey, gk: boolean): boolean {
  return (mainAttrsFor(gk) as readonly string[]).includes(key)
}

export function attrMax(key: AttrKey, gk: boolean): number {
  return isMainAttr(key, gk) ? MAIN_ATTR_MAX : HIDDEN_ATTR_MAX
}

/**
 * 该属性对这名球员的**可用**上限。
 *
 * 与 `attrMax` 的区别只在一种情况：外场球员的门将属性（反应/手控球/出击/一对一）
 * 根本用不上，上限记 0。`normalizeCeilings` 会把 0 当成「缺失」抬到绝对上限，
 * 所以凡是「把 0 也当合法值」的调用方（生成球员、旧存档回填）都该用这个。
 */
export function attrLimit(key: AttrKey, gk: boolean): number {
  return !gk && (GK_ATTRIBUTES as readonly string[]).includes(key) ? 0 : attrMax(key, gk)
}

/** 道具/技能叠加后的硬上限；基础生成仍用 attrLimit。 */
export function attrHardLimit(key: AttrKey, gk: boolean): number {
  if (!gk && (GK_ATTRIBUTES as readonly string[]).includes(key)) return 0
  return isMainAttr(key, gk) ? MAIN_ATTR_HARD_MAX : HIDDEN_ATTR_HARD_MAX
}

/** 俱乐部/教练/技能主属性上限加成向隐藏属性上限的小幅联动（每 +100 主上限 → +1.0 隐藏上限）。 */
export function hiddenCeilingBonusFromMain(mainBonus: number): number {
  if (!Number.isFinite(mainBonus) || mainBonus <= 0) return 0
  return Math.round((mainBonus / HIDDEN_ATTR_CEILING_LINK_STEP) * 10) / 10
}

/** 把存档值换成基础角色评分（用于 CA 等）；比赛另用 matchAttrRating。 */
export function attrRating(key: AttrKey, value: number, gk: boolean): number {
  if (isMainAttr(key, gk)) return value / MAIN_ATTR_SCALE
  return value <= HIDDEN_ATTR_MAX ? value * HIDDEN_ATTR_SCALE
    : HIDDEN_ATTR_MAX * HIDDEN_ATTR_SCALE + (value - HIDDEN_ATTR_MAX) * HIDDEN_ATTR_OVERFLOW_SLOPE
}

/** 比赛使用独立换算：0–20 评分降低 30%，35 恢复到原 20 的评分。 */
export function matchAttrRating(key: AttrKey, value: number, gk: boolean): number {
  if (isMainAttr(key, gk)) return attrRating(key, value, gk)
  const oldMaxRating = HIDDEN_ATTR_MAX * HIDDEN_ATTR_SCALE
  const ratingAt20 = oldMaxRating * MATCH_HIDDEN_ATTR_MULTIPLIER
  if (value <= HIDDEN_ATTR_MAX) return attrRating(key, value, gk) * MATCH_HIDDEN_ATTR_MULTIPLIER
  const overflowSlope = (oldMaxRating - ratingAt20) / (MATCH_HIDDEN_ATTR_RESTORE_POINT - HIDDEN_ATTR_MAX)
  return ratingAt20 + (value - HIDDEN_ATTR_MAX) * overflowSlope
}

/** 基础角色评分到存档值的逆映射，兼容高于 100 的隐藏属性评分。 */
export function attrStorage(key: AttrKey, rating: number, gk: boolean): number {
  if (isMainAttr(key, gk)) return rating * MAIN_ATTR_SCALE
  const threshold = HIDDEN_ATTR_MAX * HIDDEN_ATTR_SCALE
  return rating <= threshold ? rating / HIDDEN_ATTR_SCALE
    : HIDDEN_ATTR_MAX + (rating - threshold) / HIDDEN_ATTR_OVERFLOW_SLOPE
}

/** 只降低新课程中超过 20 的增量；原 0–20 的属性成长完全不变。 */
export function hiddenOverflowGain(key: AttrKey, current: number, gain: number, gk: boolean): number {
  if (isMainAttr(key, gk) || !(gain > 0)) return gain
  const below = Math.min(gain, Math.max(0, HIDDEN_ATTR_MAX - current))
  return below + (gain - below) * HIDDEN_ATTR_OVERFLOW_GROWTH
}

/** 事件/训练文本里的 +1/+2 是“点数”：主属性 ×15，隐藏属性原样。 */
export function authoredGain(key: AttrKey, points: number, gk: boolean): number {
  return isMainAttr(key, gk) ? points * MAIN_ATTR_SCALE : points
}

export function scaleAuthoredGains(gains: Partial<Record<AttrKey, number>>, gk: boolean): Partial<Record<AttrKey, number>> {
  const out: Partial<Record<AttrKey, number>> = {}
  for (const [key, value] of Object.entries(gains) as [AttrKey, number][]) {
    out[key] = authoredGain(key, value, gk)
  }
  return out
}
