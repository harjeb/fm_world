import { ALL_ATTRIBUTES, type AttrKey, type Attributes, type BaseTraitId, type DetailedPosition, type GameState, type Player } from './types.ts'
import type { YouthState } from './youth.ts'
import { availableClubOperatingFunds, spendTransferFunds, transferBudgetAvailable } from './board-budget.ts'
import { caCeilingOf } from './ca.ts'
import { attrLimit, isMainAttr } from './scale.ts'
import { derivedRng, hashString } from './rng.ts'

export const YOUTH_REGION_MIN_SEASON = 7
export const YOUTH_REGION_SWITCH_COST = 200_000

export type YouthScoutRegionId =
  | 'balanced'
  | 'south_america'
  | 'west_europe'
  | 'north_east_europe'
  | 'africa'
  | 'gk_cradle'

export type YouthScoutRegionMeta = {
  id: YouthScoutRegionId
  name: string
  styleLabel: string
  summary: string
  positionBias: string
  attributeBias: string
  positionPool: readonly DetailedPosition[]
  countries?: readonly string[]
  /** Main ceiling multipliers and hidden attribute priorities. Preserve each prospect’s peak CA. */
  potentialWeights: Partial<Record<AttrKey, number>>
  /** Outfield traits favored by this region's playing style. */
  traits: readonly BaseTraitId[]
  /** Keeper traits favored by this region (when omitted, keeper traits stay natural). */
  gkTraits?: readonly BaseTraitId[]
  /** Chance a non-balanced recruit's trait is nudged into the regional pool. */
  traitBiasChance: number
}

export const YOUTH_SCOUT_REGIONS: Readonly<Record<YouthScoutRegionId, YouthScoutRegionMeta>> = {
  balanced: {
    id: 'balanced',
    name: '均衡本土',
    styleLabel: '全位置均衡',
    summary: '覆盖各条线位置，无特定偏科，适合均衡补强青训梯队。',
    positionBias: 'GK / CB / 边卫 / 中场 / 边锋 / 中锋 均衡分布',
    attributeBias: '各属性潜力均衡分布，无特定流派偏向',
    positionPool: ['GK', 'CB', 'LB', 'CMF', 'RWF', 'CF'],
    potentialWeights: {},
    traits: [],
    traitBiasChance: 0,
  },
  south_america: {
    id: 'south_america',
    countries: ['巴西', '阿根廷'],
    name: '南美技术沃土',
    styleLabel: '桑巴 / 潘帕斯技术流',
    summary: '盛产盘带灵巧、创造力突出的攻击型边锋、影锋与前腰苗子。',
    positionBias: 'LWF / RWF / SS / AMF 占比显著提高',
    attributeBias: '盘带 / 停球 / 创造力潜力微倾，爆发与灵巧特质偏多',
    positionPool: ['LWF', 'RWF', 'SS', 'AMF', 'CMF', 'CF'],
    potentialWeights: { dribbling: 1.30, firstTouch: 1.22, agility: 1.20, acceleration: 1.16, vision: 1.12, passing: 1.10, decisions: 1.08 },
    traits: ['dribbler', 'pace', 'visionary', 'halfspace', 'link'],
    traitBiasChance: 0.45,
  },
  west_europe: {
    id: 'west_europe',
    countries: ['英格兰', '西班牙', '法国', '德国'],
    name: '西欧传控学院',
    styleLabel: '拉玛西亚 / 全攻全守',
    summary: '擅长培养视野开阔、传控细腻的中场节拍器、出球中卫与内收边卫。',
    positionBias: 'CMF / DMF / AMF / CB / 边卫 占比提高',
    attributeBias: '传球 / 视野 / 决断 / 团队合作潜力微倾，组织型特质偏多',
    positionPool: ['CMF', 'DMF', 'AMF', 'CB', 'LB', 'RB'],
    potentialWeights: { passing: 1.30, vision: 1.24, decisions: 1.22, teamwork: 1.18, firstTouch: 1.14, composure: 1.10, defPos: 1.08 },
    traits: ['metronome', 'visionary', 'crosser', 'link', 'anchor'],
    traitBiasChance: 0.45,
  },
  north_east_europe: {
    id: 'north_east_europe',
    countries: ['瑞典', '克罗地亚', '保加利亚'],
    name: '北欧东欧硬汉带',
    styleLabel: '高空防线与支点反击',
    summary: '偏好发掘对抗强硬的中卫、支点中锋与铁腰型硬汉苗子。',
    positionBias: 'CB / CF / DMF / GK 占比提高',
    attributeBias: '力量 / 头球 / 耐力 / 意志力潜力微倾，空霸与铁血特质偏多',
    positionPool: ['CB', 'CF', 'CB', 'DMF', 'CF', 'GK'],
    potentialWeights: { strength: 1.30, heading: 1.28, endurance: 1.24, tackling: 1.18, anticipation: 1.12, composure: 1.10, teamwork: 1.10 },
    traits: ['target', 'iron', 'enforcer', 'shield', 'engine'],
    traitBiasChance: 0.45,
  },
  africa: {
    id: 'africa',
    countries: ['尼日利亚', '塞内加尔', '加纳', '摩洛哥'],
    name: '非洲风暴走廊',
    styleLabel: '高速转换与边路爆破',
    summary: '盛产爆发力与体能出众的高速边锋、突击前锋与大范围扫荡后腰。',
    positionBias: 'LWF / RWF / CF / DMF / 边卫 占比提高',
    attributeBias: '速度 / 爆发 / 体能潜力微倾，追风与永动机特质偏多',
    positionPool: ['LWF', 'RWF', 'CF', 'DMF', 'LB', 'RB'],
    potentialWeights: { speed: 1.30, acceleration: 1.28, endurance: 1.22, agility: 1.16, dribbling: 1.12, strength: 1.06 },
    traits: ['pace', 'engine', 'dribbler', 'finisher', 'overlap'],
    traitBiasChance: 0.45,
  },
  gk_cradle: {
    id: 'gk_cradle',
    countries: ['意大利', '德国'],
    name: '传统门将摇篮',
    styleLabel: '意大利 / 德国门将学院',
    summary: '门将产出概率大幅提升（约 2.2×），适合定向寻觅未来一号门神。',
    positionBias: 'GK 产出大幅提高，辅以防线骨干',
    attributeBias: '反应 / 站位 / 镇定潜力更集中，门线型特质偏多',
    positionPool: ['GK', 'CB', 'GK', 'LB', 'GK', 'CMF'],
    potentialWeights: { reflexes: 1.30, oneOnOne: 1.24, composure: 1.20, defPos: 1.18, handling: 1.14, anticipation: 1.10, passing: 1.06 },
    traits: ['anchor', 'iron', 'target'],
    gkTraits: ['wall', 'shotstopper'],
    traitBiasChance: 0.45,
  },
}

export const YOUTH_SCOUT_REGION_ORDER: readonly YouthScoutRegionId[] = [
  'balanced',
  'south_america',
  'west_europe',
  'north_east_europe',
  'africa',
  'gk_cradle',
]

export function isYouthRegionUnlocked(seasonIndex: number): boolean {
  return Number.isFinite(seasonIndex) && seasonIndex >= YOUTH_REGION_MIN_SEASON
}

export function isYouthScoutRegionId(raw: unknown): raw is YouthScoutRegionId {
  return typeof raw === 'string' && Object.prototype.hasOwnProperty.call(YOUTH_SCOUT_REGIONS, raw)
}

export function currentYouthScoutRegion(youth: YouthState | undefined): YouthScoutRegionId {
  const id = youth?.scoutRegion
  return isYouthScoutRegionId(id) ? id : 'balanced'
}

export function youthRegionSwitchCost(youth: YouthState | undefined, seasonIndex: number): number {
  if (!youth) return 0
  return youth.scoutRegionFreeSeason === seasonIndex ? YOUTH_REGION_SWITCH_COST : 0
}

/** Active scouting region for intake generation; pre-S7 always falls back to balanced. */
export function activeYouthScoutRegion(youth: YouthState | undefined, seasonIndex: number): YouthScoutRegionId {
  return isYouthRegionUnlocked(seasonIndex) ? currentYouthScoutRegion(youth) : 'balanced'
}

/**
 * 按当前选定的全球青训大区生成本期招募位置列表。
 * 第 0 个位置始终严格保底为玩家指定的 recruitPosition；其余槽位按大区位置池确定性轮转。
 * 总潜力期望（PA/CA）与默认池完全一致，仅改变位置分布轮廓。
 */
export function pickYouthIntakePositions(
  youth: YouthState,
  period: number,
  size: number,
  seasonIndex: number,
): DetailedPosition[] {
  const regionId = activeYouthScoutRegion(youth, seasonIndex)
  const pool = YOUTH_SCOUT_REGIONS[regionId].positionPool
  return Array.from({ length: size }, (_, i) =>
    i === 0 ? youth.recruitPosition : pool[(period + i) % pool.length],
  )
}

/**
 * Applies a regional potential-attribute and trait profile to a generated youth prospect.
 * Position is handled separately. Main attribute ceilings are tilted toward the regional style
 * and renormalised so peak CA (caCeilingOf) is preserved exactly; player.pa is never touched.
 */
export function applyYouthRegionProfile(
  player: Player,
  region: YouthScoutRegionId,
  options: { maxMainCeiling: number },
): void {
  if (region === 'balanced') return
  const profile = YOUTH_SCOUT_REGIONS[region]
  if (player.youthOrigin) player.youthOrigin.scoutRegion = region
  const gk = (player.basePositions?.GK ?? player.positions.GK) > 0
  const hasWeight = ALL_ATTRIBUTES.some(key => isMainAttr(key, gk) && (profile.potentialWeights[key] ?? 1) !== 1)
  if (hasWeight) {
    const targetPeak = caCeilingOf(player.ceilings, gk)
    const build = (scale: number): Attributes => Object.fromEntries(ALL_ATTRIBUTES.map(key => {
      const base = player.ceilings[key] ?? 0
      if (!isMainAttr(key, gk)) return [key, base]
      const weight = profile.potentialWeights[key] ?? 1
      const floor = player.baseAttrs[key] ?? 0
      const cap = Math.min(attrLimit(key, gk), options.maxMainCeiling)
      return [key, Math.max(floor, Math.min(cap, base * weight * scale))]
    })) as Attributes
    const weighted = build(1)
    if (caCeilingOf(weighted, gk) === targetPeak) player.ceilings = weighted
    else if (targetPeak > 0) {
      let lo = 0
      let hi = 1
      while (caCeilingOf(build(hi), gk) < targetPeak && hi < 64) hi *= 2
      for (let step = 0; step < 60; step++) {
        const mid = (lo + hi) / 2
        if (caCeilingOf(build(mid), gk) <= targetPeak) lo = mid
        else hi = mid
      }
      const result = build(lo)
      if (Math.abs(caCeilingOf(result, gk) - targetPeak) < 1e-8) player.ceilings = result
    }
  }
  const pool = gk ? (profile.gkTraits ?? []) : profile.traits
  if (pool.length > 0 && profile.traitBiasChance > 0) {
    const rng = derivedRng(hashString(player.id), 'youth-region-profile-v1', region)
    if (rng.float() < profile.traitBiasChance) player.traitId = pool[rng.int(pool.length)]
  }
}

export function setYouthScoutRegion(
  game: GameState,
  region: YouthScoutRegionId,
): { ok: true; cost: number; region: YouthScoutRegionId } | { ok: false; error: string } {
  const seasonIndex = game.world?.seasonIndex ?? game.season.index
  if (!isYouthRegionUnlocked(seasonIndex)) {
    return { ok: false, error: '全球地区青训球探网将在第 7 赛季开放。' }
  }
  if (!game.youth) {
    return { ok: false, error: '青训营尚未初始化。' }
  }
  const current = currentYouthScoutRegion(game.youth)
  if (current === region) {
    return { ok: true, cost: 0, region }
  }
  const cost = youthRegionSwitchCost(game.youth, seasonIndex)
  if (cost > 0) {
    const avail = availableClubOperatingFunds(game)
    if (avail < cost) {
      const label = transferBudgetAvailable(game) > 0 ? '转会预算与余额合计不足' : '余额不足'
      return { ok: false, error: `${label}：本赛季免费切换已用完，再次切换需 ${cost.toLocaleString()} 金币。` }
    }
    spendTransferFunds(game, cost)
  } else {
    game.youth.scoutRegionFreeSeason = seasonIndex
  }
  game.youth.scoutRegion = region
  return { ok: true, cost, region }
}
