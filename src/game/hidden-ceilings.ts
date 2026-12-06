import { ALL_ATTRIBUTES, GK_ATTRIBUTES, type AttrKey, type Attributes, type Player, type StyleId } from './types.ts'
import {
  HIDDEN_ATTR_CEILING_MIN,
  HIDDEN_ATTR_HARD_MAX,
  HIDDEN_ATTR_MAX,
  isMainAttr,
  mainAttrsFor,
} from './scale.ts'
import { hiddenAttrCeiling, profileFromWeights, type AttrProfile } from './data/attr-profile.ts'
import { fmProfileFor } from './data/fm-profiles.generated.ts'
import { curatedProfileFor } from './data/profiles-curated.ts'
import { tsubasaProfileFor } from './data/peak-boss-teams.ts'
import { seedById, styleWeightsFor } from './data/players.ts'

export type HiddenPotentialTier = 'elite' | 'high' | 'solid' | 'ordinary'

export interface HiddenPotentialSummary {
  tier: HiddenPotentialTier
  label: string
  /** 突出的无形特质（球商/精神/身体）键名，不暴露精确上限值。 */
  strengths: AttrKey[]
  /** 相对偏低的无形特质键名（仅高等级球探报告附带，不暴露精确上限值）。 */
  limits?: AttrKey[]
}

export type HiddenCeilingSubject = Pick<Player, 'attrs' | 'positions'> & {
  id?: string
  seedId?: string
  enName?: string
  style?: StyleId
  ceilings?: Attributes
  baseAttrs?: Attributes
  youthOrigin?: Player['youthOrigin']
}

const GK_ATTR_SET = new Set<string>(GK_ATTRIBUTES)

function hashFraction(seed: string): number {
  let hash = 2166136261
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return ((hash >>> 0) % 10000) / 10000
}

function inferTierFromSubject(player: HiddenCeilingSubject, gk: boolean): number {
  const seed = player.seedId ? seedById(player.seedId) : undefined
  if (seed) return seed.tier
  if (player.enName && tsubasaProfileFor(player.enName)) return 5
  const aiStars = player.youthOrigin?.aiIntake?.stars
  if (typeof aiStars === 'number' && Number.isFinite(aiStars)) {
    return Math.max(1, Math.min(5, Math.round(aiStars)))
  }
  if (player.ceilings) {
    const mainKeys = mainAttrsFor(gk)
    const vals = mainKeys
      .map((key) => player.ceilings?.[key])
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0)
    if (vals.length > 0) {
      const avg = vals.reduce((sum, v) => sum + v, 0) / vals.length
      if (avg >= 1320) return 5
      if (avg >= 1200) return 4
      if (avg >= 1070) return 3
      if (avg >= 940) return 2
      return 1
    }
  }
  return 3
}

function inferProfileFromAttrs(attrs: Attributes | undefined, gk: boolean): AttrProfile {
  if (!attrs) return {}
  const hiddenKeys = ALL_ATTRIBUTES.filter((key) => !isMainAttr(key, gk) && (gk || !GK_ATTR_SET.has(key)))
  const raw: Partial<Record<AttrKey, number>> = {}
  let min = Infinity
  let max = -Infinity
  for (const key of hiddenKeys) {
    const v = attrs[key]
    if (!Number.isFinite(v)) continue
    if (v < min) min = v
    if (v > max) max = v
  }
  const span = max - min
  for (const key of hiddenKeys) {
    const v = attrs[key]
    if (!Number.isFinite(v)) continue
    // 归一化到 0.15–0.92，避免纯由基础属性反推时产生全 0 或全 1 极端值。
    raw[key] = span > 0.25 ? 0.15 + ((v - min) / span) * 0.77 : 0.45
  }
  return raw
}

function resolveProfileForSubject(player: HiddenCeilingSubject, gk: boolean): AttrProfile {
  const seed = player.seedId ? seedById(player.seedId) : undefined
  const enName = seed?.enName ?? player.enName
  if (enName) {
    const fm = fmProfileFor(enName)
    if (fm) return fm
    const curated = curatedProfileFor(enName)
    if (curated) return curated
    const tsubasa = tsubasaProfileFor(enName)
    if (tsubasa) return tsubasa.hiddenWeights
  }
  const style = seed?.style ?? player.style
  if (style) {
    const styleProfile = profileFromWeights(styleWeightsFor(style, gk))
    const baseProfile = inferProfileFromAttrs(player.baseAttrs ?? player.attrs, gk)
    const merged: AttrProfile = { ...styleProfile }
    for (const key of ALL_ATTRIBUTES) {
      if (isMainAttr(key, gk) || (!gk && GK_ATTR_SET.has(key))) continue
      const sw = styleProfile[key]
      const bw = baseProfile[key]
      if (sw !== undefined && bw !== undefined) merged[key] = sw * 0.72 + bw * 0.28
      else if (bw !== undefined) merged[key] = bw
    }
    return merged
  }
  return inferProfileFromAttrs(player.baseAttrs ?? player.attrs, gk)
}

function identityKey(player: HiddenCeilingSubject): string {
  const seed = player.seedId ? seedById(player.seedId) : undefined
  if (seed) return `${seed.id}|${seed.enName}`
  return player.seedId || player.id || player.enName || 'unknown'
}

/**
 * 计算球员每项隐藏属性的差异化个人上限（26–40，外场门将属性为 0）：
 * - 真实球星直接使用 FM / 手工画像与星级；
 * - 巅峰 50 关大空翼全明星使用原著 `hiddenWeights`；
 * - 随机/青训球员由风格权重、基础属性分布与推断星级确定性生成；
 * - 兼容所有已落盘的老存档球员（无需全库迁移，绝不倒扣已有属性）。
 */
export function personalHiddenCeilingsOf(player: HiddenCeilingSubject): Partial<Record<AttrKey, number>> {
  const gk = (player.positions?.GK ?? 0) > 0
  const tier = inferTierFromSubject(player, gk)
  const profile = resolveProfileForSubject(player, gk)
  const idKey = identityKey(player)
  const out: Partial<Record<AttrKey, number>> = {}

  for (const key of ALL_ATTRIBUTES) {
    if (isMainAttr(key, gk)) continue
    if (!gk && GK_ATTR_SET.has(key)) {
      out[key] = 0
      continue
    }
    const explicit = player.ceilings?.[key]
    if (typeof explicit === 'number' && Number.isFinite(explicit) && explicit > HIDDEN_ATTR_MAX + 0.01) {
      out[key] = Math.max(HIDDEN_ATTR_CEILING_MIN, Math.min(HIDDEN_ATTR_HARD_MAX, Math.round(explicit * 10) / 10))
      continue
    }
    const jitter = hashFraction(`${idKey}|hidden-ceil|${key}`)
    out[key] = hiddenAttrCeiling(profile[key], tier, jitter)
  }
  return out
}

/** 返回单项隐藏属性的个人上限（外场门将属性返回 0）。 */
export function personalHiddenCeiling(player: HiddenCeilingSubject, key: AttrKey): number {
  const gk = (player.positions?.GK ?? 0) > 0
  if (!gk && GK_ATTR_SET.has(key)) return 0
  const map = personalHiddenCeilingsOf(player)
  return map[key] ?? HIDDEN_ATTR_HARD_MAX
}

/**
 * 面向界面、球探报告与 Agent API 的无形天赋定性评语（不暴露精确隐藏上限数值）：
 * - 按该球员全部有效隐藏属性上限均值划分 4 档；
 * - 列出最突出的 2–3 项无形特质；高等级球探额外指出相对短板（至多 2 项）。
 */
export function hiddenPotentialSummary(
  playerOrCeilings: HiddenCeilingSubject | Partial<Record<AttrKey, number>>,
  options: { isGk?: boolean; includeLimits?: boolean } = {},
): HiddenPotentialSummary {
  const isSubject = 'positions' in playerOrCeilings && 'attrs' in playerOrCeilings
  const gk = isSubject
    ? ((playerOrCeilings as HiddenCeilingSubject).positions?.GK ?? 0) > 0
    : Boolean(options.isGk)
  const map = isSubject
    ? personalHiddenCeilingsOf(playerOrCeilings as HiddenCeilingSubject)
    : (playerOrCeilings as Partial<Record<AttrKey, number>>)

  const entries: { key: AttrKey; value: number }[] = []
  for (const key of ALL_ATTRIBUTES) {
    if (isMainAttr(key, gk) || (!gk && GK_ATTR_SET.has(key))) continue
    const val = map[key]
    if (typeof val === 'number' && Number.isFinite(val)) entries.push({ key, value: val })
  }
  const avg = entries.length > 0 ? entries.reduce((sum, item) => sum + item.value, 0) / entries.length : 32
  const tier: HiddenPotentialTier = avg >= 36.0
    ? 'elite'
    : avg >= 33.8
      ? 'high'
      : avg >= 31.4
        ? 'solid'
        : 'ordinary'
  const label: Record<HiddenPotentialTier, string> = {
    elite: '顶级球商',
    high: '优秀球商',
    solid: '稳健球商',
    ordinary: '常规球商',
  }

  const byDesc = [...entries].sort((a, b) => b.value - a.value || a.key.localeCompare(b.key))
  const strengths = byDesc.filter((item) => item.value >= 34.5).slice(0, 3).map((item) => item.key)
  if (strengths.length === 0 && byDesc.length > 0) {
    strengths.push(...byDesc.slice(0, 2).map((item) => item.key))
  }

  const summary: HiddenPotentialSummary = {
    tier,
    label: label[tier],
    strengths,
  }
  if (options.includeLimits) {
    const byAsc = [...entries].sort((a, b) => a.value - b.value || a.key.localeCompare(b.key))
    const strengthSet = new Set(strengths)
    const limits = byAsc
      .filter((item) => !strengthSet.has(item.key) && item.value <= 31.8)
      .slice(0, 2)
      .map((item) => item.key)
    if (limits.length > 0) summary.limits = limits
  }
  return summary
}
