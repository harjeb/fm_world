import type { Player } from './types.ts'
import { ALL_ATTRIBUTES } from './types.ts'
import { attrHardLimit, attrMax } from './scale.ts'
import { caOf, equivalentCaForEconomy } from './ca.ts'
import { isTsubasaPlayer } from './data/tsubasa-specials.ts'

/**
 * 身价曲线：按 CA 的指数定价，越往上越贵。
 * 真实球星（带 starKey）与联动球星：CA 205 ≈ 15 万、230 ≈ 55 万、250 ≈ 150 万、270 ≈ 430 万、290 ≈ 1200 万（封顶 2000 万）。
 * 非球星（随机球员及无 starKey 青训毕业生）：统一适用 0.75× 折价，防止青训/随机人通胀或变现套利。
 * S7 起引入年龄动态加权（非门将与门将分轨）：年轻球员随年龄成长、黄金巅峰期享有溢价、高龄球员逐年缩水。
 */
export const VALUE_AT_CA_205 = 150_000
export const VALUE_GROWTH_PER_CA = 1.0529
export const VALUE_CAP = 20_000_000
export const RANDOM_PLAYER_VALUE_SCALE = 0.75
export const NON_STAR_VALUE_SCALE = RANDOM_PLAYER_VALUE_SCALE

/** 从第 7 赛季起启用球员身价年龄动态加权。 */
export const AGE_VALUATION_MIN_SEASON = 7

export type AgeValueStage = 'youth' | 'mature' | 'prime' | 'veteran'

export const AGE_VALUE_STAGE_LABELS: Record<AgeValueStage, string> = {
  youth: '成长期',
  mature: '基准期',
  prime: '黄金巅峰期',
  veteran: '高龄折旧期',
}

/** 非门将年龄加权表（索引 0 对应 16 岁，末尾对应 37 岁及以上）。 */
const OUTFIELD_AGE_MIN = 16
const OUTFIELD_AGE_MULTIPLIERS: readonly number[] = [
  0.76, // 16
  0.80, // 17
  0.84, // 18
  0.88, // 19
  0.92, // 20
  0.96, // 21
  1.00, // 22
  1.05, // 23
  1.10, // 24
  1.14, // 25
  1.15, // 26（非门将黄金巅峰顶点）
  1.13, // 27
  1.08, // 28
  1.00, // 29（巅峰过渡基准）
  0.93, // 30
  0.85, // 31
  0.76, // 32
  0.66, // 33
  0.56, // 34
  0.47, // 35
  0.40, // 36
  0.35, // 37+
]

/** 门将年龄加权表（巅峰与衰退周期较非门将后移约 2–3 年，索引 0 对应 16 岁，末尾对应 38 岁及以上）。 */
const GK_AGE_MIN = 16
const GK_AGE_MULTIPLIERS: readonly number[] = [
  0.78, // 16
  0.81, // 17
  0.84, // 18
  0.87, // 19
  0.90, // 20
  0.94, // 21
  0.97, // 22
  1.00, // 23
  1.04, // 24
  1.08, // 25
  1.11, // 26
  1.13, // 27
  1.13, // 28（门将黄金巅峰）
  1.11, // 29
  1.07, // 30
  1.03, // 31
  0.96, // 32
  0.88, // 33
  0.79, // 34
  0.69, // 35
  0.59, // 36
  0.49, // 37
  0.42, // 38+
]

export function isAgeValuationActive(seasonIndex?: number): boolean {
  return typeof seasonIndex === 'number' && Number.isFinite(seasonIndex) && seasonIndex >= AGE_VALUATION_MIN_SEASON
}

export function valuationSeasonOf(game?: { world?: { seasonIndex?: number }; season?: { index?: number } } | null): number {
  return game?.world?.seasonIndex ?? game?.season?.index ?? 1
}

export function ageValueStage(age: number | undefined, gk: boolean): AgeValueStage {
  if (typeof age !== 'number' || !Number.isFinite(age)) return 'mature'
  const rounded = Math.round(age)
  if (gk) {
    if (rounded <= 22) return 'youth'
    if (rounded === 23) return 'mature'
    if (rounded <= 31) return 'prime'
    return 'veteran'
  }
  if (rounded <= 21) return 'youth'
  if (rounded === 22 || rounded === 29) return 'mature'
  if (rounded <= 28) return 'prime'
  return 'veteran'
}

export function ageValueStageLabel(stage: AgeValueStage): string {
  return AGE_VALUE_STAGE_LABELS[stage]
}

/**
 * S7+ 年龄动态身价系数：
 * - S1–S6 或未传赛季/无有效年龄时恒返回 1；
 * - 仅读取公开年龄与门将位置，不触碰任何隐藏潜力或秘密字段。
 */
export function ageValueMultiplier(age: number | undefined, gk: boolean, seasonIndex?: number): number {
  if (!isAgeValuationActive(seasonIndex)) return 1
  if (typeof age !== 'number' || !Number.isFinite(age)) return 1
  const table = gk ? GK_AGE_MULTIPLIERS : OUTFIELD_AGE_MULTIPLIERS
  const minAge = gk ? GK_AGE_MIN : OUTFIELD_AGE_MIN
  const idx = Math.max(0, Math.min(table.length - 1, Math.round(age) - minAge))
  return table[idx]
}

type ValuationPlayer = Pick<Player, 'attrs' | 'positions'> & Partial<Pick<Player, 'era' | 'starKey' | 'youthOrigin' | 'age'>>

export function isRealStarValuation(player: ValuationPlayer): boolean {
  return Boolean(player.starKey || isTsubasaPlayer(player as Player) || (player.era && player.era !== 'random' && !player.youthOrigin))
}

function isNonStarValuationPlayer(player: ValuationPlayer): boolean {
  return !player.starKey && !isTsubasaPlayer(player as Player) && Boolean(player.youthOrigin || player.era === 'random')
}

export function playerMarketValue(player: ValuationPlayer, seasonIndex?: number): number {
  if (!player || !player.positions || !player.attrs) return 0
  const gk = player.positions.GK > 0
  if (ALL_ATTRIBUTES.some(key => !Number.isFinite(player.attrs[key]) || player.attrs[key] < 0 || player.attrs[key] > Math.max(attrMax(key, gk), attrHardLimit(key, gk)))) return 0
  const ca = equivalentCaForEconomy(caOf(player.attrs, gk), gk)
  const scale = isNonStarValuationPlayer(player) ? NON_STAR_VALUE_SCALE : 1
  const raw = VALUE_AT_CA_205 * Math.pow(VALUE_GROWTH_PER_CA, ca - 205) * scale
  const caBase = Math.max(1_000, Math.min(VALUE_CAP, Math.round(raw / 1_000) * 1_000))
  const ageMult = ageValueMultiplier(player.age, gk, seasonIndex)
  if (ageMult === 1) return caBase
  return Math.max(1_000, Math.min(VALUE_CAP, Math.round((caBase * ageMult) / 1_000) * 1_000))
}

/** 转会不带培养卡：估值只看原始属性，但仍拒绝当前属性非法的球员；S7+ 传入赛季号时叠加年龄动态加权。 */
export function basePlayerMarketValue(player: Player, seasonIndex?: number): number {
  const current = playerMarketValue(player, seasonIndex)
  if (!current || (!player.baseAttrs && !player.basePositions)) return current
  return playerMarketValue({
    attrs: player.baseAttrs ?? player.attrs,
    positions: player.basePositions ?? player.positions,
    era: player.era,
    starKey: player.starKey,
    youthOrigin: player.youthOrigin,
    age: player.age,
  }, seasonIndex)
}
