import { GK_ATTRIBUTES, type AttrKey } from './types.ts'

/** 存档中的主属性基础 0-1500（奖励可叠加到 2000），隐藏属性基础 0-20、培养硬上限 40。 */
export const MAIN_FIELD_ATTRS = ['passing', 'shooting', 'dribbling', 'tackling', 'strength', 'speed', 'acceleration'] as const
export const MAIN_GK_ATTRS = ['reflexes', 'handling', 'rushing', 'oneOnOne', 'passing', 'composure'] as const

export const MAIN_ATTR_SCALE = 15
export const HIDDEN_ATTR_SCALE = 5
export const MAIN_ATTR_MAX = 1500
export const MAIN_ATTR_HARD_MAX = 2000
/** 所有主属性上限奖励（杯赛 + 成就 + 传奇教练 + 技能书 + 突破卡/属性突破书）相对基础个人上限的总加成封顶。 */
export const MAX_TOTAL_CEILING_BONUS = 500
/** 每名球员单项主属性最多使用属性突破（巅峰突破卡与商店突破书共享此上限）。 */
export const MAX_ATTR_BREAKTHROUGHS_PER_ATTR = 2
export const ATTR_BREAKTHROUGH_AMOUNT = 100
export const HIDDEN_ATTR_MAX = 20
/** 保持原始/青训生成基准 20，仅新培养允许突破至 40（个人差异化上限区间 26–40）。 */
export const HIDDEN_ATTR_HARD_MAX = 40
/** 新版差异化个人隐藏属性上限的下限（26–40）；非擅长维度不低于此值。 */
export const HIDDEN_ATTR_CEILING_MIN = 26
/** 俱乐部奖杯/成就/教练/技能主属性上限加成向隐藏上限的联动步长：每 +100 主上限联动 +1 隐藏上限（仍封顶 40）。 */
export const HIDDEN_ATTR_CEILING_LINK_STEP = 100
/** CA 使用的基础评分：20 以上每点增加 0.5，0–20 的评分不变。 */
export const HIDDEN_ATTR_OVERFLOW_SLOPE = 0.5
/** 新培养超过旧上限后，剩余成长按 65% 计，既保留冲刺上限的成本，又不至于让副属性长期停在 20 出头。 */
export const HIDDEN_ATTR_OVERFLOW_GROWTH = 0.65
/** 主属性达到 1200 后进入软上限：超出部分的成长按 60% 计，避免高设施下主属性过快顶满。 */
export const MAIN_ATTR_SOFT_CAP = 1200
export const MAIN_ATTR_SOFT_CAP_GROWTH = 0.6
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

/** 计算基础峰值 CA 时使用的隐藏属性基准：只取未培养原始底值并保底 20，不随当前装备卡的隐藏属性练度浮动。 */
export function basePeakHiddenAttr(
  player: { attrs: Partial<Record<AttrKey, number>>; baseAttrs?: Partial<Record<AttrKey, number>>; equippedCardId?: string },
  key: AttrKey,
): number {
  const baseVal = player.baseAttrs?.[key] ?? (player.equippedCardId ? 0 : player.attrs[key] ?? 0)
  return Math.max(baseVal, HIDDEN_ATTR_MAX)
}

/** 俱乐部/教练/技能主属性上限加成向隐藏属性上限的小幅联动（每 +100 主上限 → +1.0 隐藏上限）。 */
export function hiddenCeilingBonusFromMain(mainBonus: number): number {
  if (!Number.isFinite(mainBonus) || mainBonus <= 0) return 0
  return Math.round((mainBonus / HIDDEN_ATTR_CEILING_LINK_STEP) * 10) / 10
}

export function playerAttrBreakthroughCount(
  player: { attrBreakthroughCounts?: Partial<Record<AttrKey, number>> },
  attr: AttrKey,
): number {
  const raw = player.attrBreakthroughCounts?.[attr]
  return typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 0
}

/** 计算已直接写入 player.ceilings[attr] 的单项突破/巅峰书上限增量（兼容无字段旧档）。 */
export function playerEmbeddedCeilingBonus(
  player: { attrBreakthroughCounts?: Partial<Record<AttrKey, number>>; attrBreakthroughBonus?: Partial<Record<AttrKey, number>> },
  attr: AttrKey,
  personalCeiling: number,
): number {
  const rawBonus = player.attrBreakthroughBonus?.[attr]
  const tracked = typeof rawBonus === 'number' && Number.isFinite(rawBonus) && rawBonus > 0
    ? rawBonus
    : playerAttrBreakthroughCount(player, attr) * ATTR_BREAKTHROUGH_AMOUNT
  const legacyOver = Math.max(0, personalCeiling - MAIN_ATTR_MAX)
  return Math.min(personalCeiling, Math.max(tracked, legacyOver))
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

/** 主属性超过 1200 后，超出部分的成长按 60% 计；未超过的部分不变。 */
export function mainOverflowGain(key: AttrKey, current: number, gain: number, gk: boolean): number {
  if (!isMainAttr(key, gk) || !(gain > 0)) return gain
  const below = Math.min(gain, Math.max(0, MAIN_ATTR_SOFT_CAP - current))
  return below + (gain - below) * MAIN_ATTR_SOFT_CAP_GROWTH
}

/** 新培养统一的成长衰减：主属性 1200 后 60%，隐藏属性 20 后 65%。 */
export function trainingGainAfterCaps(key: AttrKey, current: number, gain: number, gk: boolean): number {
  return isMainAttr(key, gk)
    ? mainOverflowGain(key, current, gain, gk)
    : hiddenOverflowGain(key, current, gain, gk)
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
