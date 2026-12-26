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
import { fmLegendProfileFor } from './data/fm-legend-profiles.generated.ts'
import { curatedProfileFor } from './data/profiles-curated.ts'
import { tsubasaProfileFor } from './data/peak-boss-teams.ts'
import { YOUTH_SCOUT_REGIONS } from './youth-regions.ts'
import { explicitStyleWeights, seedById } from './data/players.ts'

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
  talentGrants?: Player['talentGrants']
}

function grantedDeltaTotals(player: HiddenCeilingSubject, column: 'main' | 'hidden'): Partial<Record<AttrKey, number>> {
  const totals: Partial<Record<AttrKey, number>> = {}
  const grants = player.talentGrants
  if (!Array.isArray(grants) || grants.length === 0) return totals
  for (const grant of grants) {
    const delta = grant?.[column]
    if (!delta) continue
    for (const [key, value] of Object.entries(delta) as [AttrKey, number][]) {
      if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) continue
      totals[key] = (totals[key] ?? 0) + value
    }
  }
  return totals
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
    const grantedMain = grantedDeltaTotals(player, 'main')
    const vals = mainKeys
      .map((key) => {
        const raw = player.ceilings?.[key]
        if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) return undefined
        const baseline = raw - (grantedMain[key] ?? 0)
        return baseline > 0 ? baseline : undefined
      })
      .filter((v): v is number => v !== undefined)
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

type HiddenArchetype = 'GK' | 'CB' | 'FB' | 'CM' | 'W' | 'ST'

/**
 * 基于 FM 全样本按位置统计的隐藏属性基线权重（只作用于无形特质上限，不改主属性与 CA 公式）：
 * 解决手工画像留空项与风格模板非招牌项一律回落 0.3、导致退役传奇及 200 名新球星整体低于 FM 样本的问题。
 */
const ARCHETYPE_HIDDEN_BASELINE: Record<HiddenArchetype, AttrProfile> = {
  GK: {
    firstTouch: 0.66, dribbling: 0.27, shooting: 0.27, tackling: 0.26, heading: 0.37,
    vision: 0.62, decisions: 0.85, offBall: 0.31, defPos: 0.86, anticipation: 0.84,
    teamwork: 0.80, acceleration: 0.66, speed: 0.66, agility: 0.89, strength: 0.81, endurance: 0.84,
  },
  CB: {
    firstTouch: 0.78, heading: 0.87, vision: 0.69, decisions: 0.84, offBall: 0.59,
    defPos: 0.92, anticipation: 0.90, composure: 0.84, teamwork: 0.91, agility: 0.87, endurance: 0.89,
  },
  FB: {
    firstTouch: 0.85, heading: 0.59, vision: 0.76, decisions: 0.78, offBall: 0.86,
    defPos: 0.70, anticipation: 0.83, composure: 0.79, teamwork: 0.88, agility: 0.87, endurance: 0.94,
  },
  CM: {
    firstTouch: 0.90, heading: 0.61, vision: 0.86, decisions: 0.86, offBall: 0.81,
    defPos: 0.75, anticipation: 0.86, composure: 0.87, teamwork: 0.92, agility: 0.85, endurance: 0.88,
  },
  W: {
    firstTouch: 0.90, heading: 0.59, vision: 0.81, decisions: 0.79, offBall: 0.87,
    defPos: 0.59, anticipation: 0.80, composure: 0.82, teamwork: 0.85, agility: 0.90, endurance: 0.88,
  },
  ST: {
    firstTouch: 0.90, heading: 0.75, vision: 0.80, decisions: 0.82, offBall: 0.90,
    defPos: 0.48, anticipation: 0.82, composure: 0.87, teamwork: 0.83, agility: 0.90, endurance: 0.85,
  },
}

function resolveHiddenArchetype(
  style: StyleId | undefined,
  positions: HiddenCeilingSubject['positions'] | undefined,
  gk: boolean,
): HiddenArchetype {
  if (gk || style?.startsWith('gk_')) return 'GK'
  if (style?.startsWith('fb_')) return 'FB'
  if (style?.startsWith('cb_')) return 'CB'
  if (style?.startsWith('w_')) return 'W'
  if (style?.startsWith('st_')) return 'ST'
  if (style?.startsWith('cm_')) return 'CM'
  if (positions) {
    const candidates: readonly ('CB' | 'W' | 'CM' | 'ST')[] = ['CM', 'ST', 'W', 'CB']
    let best: 'CB' | 'W' | 'CM' | 'ST' = 'CM'
    let bestVal = -1
    for (const pos of candidates) {
      const val = positions[pos] ?? 0
      if (val > bestVal) {
        bestVal = val
        best = pos
      }
    }
    return best
  }
  return 'CM'
}

function hiddenBaselineProfile(
  style: StyleId | undefined,
  positions: HiddenCeilingSubject['positions'] | undefined,
  gk: boolean,
): AttrProfile {
  const arch = resolveHiddenArchetype(style, positions, gk)
  const out: AttrProfile = { ...ARCHETYPE_HIDDEN_BASELINE[arch] }
  if (style) {
    const sig = profileFromWeights(explicitStyleWeights(style))
    for (const key of Object.keys(out) as AttrKey[]) {
      const sw = sig[key]
      if (sw !== undefined) out[key] = Math.round(((out[key] ?? 0.5) * 0.45 + sw * 0.55) * 1000) / 1000
    }
    if (style === 'cm_creator' || style === 'cm_mezzala') {
      out.defPos = 0.55
    }
  }
  return out
}

function resolveProfileForSubject(player: HiddenCeilingSubject, gk: boolean): AttrProfile {
  const seed = player.seedId ? seedById(player.seedId) : undefined
  const enName = seed?.enName ?? player.enName
  const style = seed?.style ?? player.style
  if (enName) {
    const fm = fmProfileFor(enName) ?? fmLegendProfileFor(enName)
    if (fm) return fm
    const curated = curatedProfileFor(enName)
    if (curated) {
      const merged = hiddenBaselineProfile(style, player.positions, gk)
      for (const [key, val] of Object.entries(curated) as [AttrKey, number | undefined][]) {
        if (val !== undefined && !isMainAttr(key, gk) && (gk || !GK_ATTR_SET.has(key))) {
          merged[key] = val
        }
      }
      return merged
    }
    const tsubasa = tsubasaProfileFor(enName)
    if (tsubasa) return tsubasa.hiddenWeights
  }
  const styleBaseline = hiddenBaselineProfile(style, player.positions, gk)
  if (style) return styleBaseline
  const baseProfile = inferProfileFromAttrs(player.baseAttrs ?? player.attrs, gk)
  const merged: AttrProfile = { ...styleBaseline }
  for (const key of ALL_ATTRIBUTES) {
    if (isMainAttr(key, gk) || (!gk && GK_ATTR_SET.has(key))) continue
    const bw = baseProfile[key]
    if (bw !== undefined) merged[key] = (merged[key] ?? 0.5) * 0.65 + bw * 0.35
  }
  return merged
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
  // Swap one pair of generated caps. This keeps the full distribution and any explicit upgrades intact.
  const region = player.youthOrigin?.scoutRegion
  const weights = region && YOUTH_SCOUT_REGIONS[region]?.potentialWeights
  if (weights) {
    const keys = ALL_ATTRIBUTES.filter(k => (out[k] ?? 0) > 0 && (player.ceilings?.[k] ?? 0) <= HIDDEN_ATTR_MAX)
    const preferred = keys.filter(k => weights[k]).sort((a, b) => weights[b]! - weights[a]!)[0]
    const donor = keys.filter(k => !weights[k]).sort((a, b) => out[b]! - out[a]!)[0]
    if (preferred && donor && out[donor]! > out[preferred]!) {
      const previous = out[preferred]
      out[preferred] = out[donor]
      out[donor] = previous
    }
  }
  // Awakened hidden increments are applied after the stable personal/regional baseline.
  const grantedHidden = grantedDeltaTotals(player, 'hidden')
  for (const key of ALL_ATTRIBUTES) {
    if (isMainAttr(key, gk)) continue
    const delta = grantedHidden[key]
    if (!delta || delta <= 0) continue
    const current = out[key]
    if (typeof current !== 'number' || !Number.isFinite(current) || current <= 0) continue
    out[key] = Math.min(HIDDEN_ATTR_HARD_MAX, Math.round((current + delta) * 10) / 10)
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
