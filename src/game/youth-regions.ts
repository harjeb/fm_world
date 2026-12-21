import type { DetailedPosition, GameState } from './types.ts'
import type { YouthState } from './youth.ts'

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
  positionPool: readonly DetailedPosition[]
}

export const YOUTH_SCOUT_REGIONS: Readonly<Record<YouthScoutRegionId, YouthScoutRegionMeta>> = {
  balanced: {
    id: 'balanced',
    name: '均衡本土',
    styleLabel: '全位置均衡',
    summary: '覆盖各条线位置，无特定偏科，适合均衡补强青训梯队。',
    positionBias: 'GK / CB / 边卫 / 中场 / 边锋 / 中锋 均衡分布',
    positionPool: ['GK', 'CB', 'LB', 'CMF', 'RWF', 'CF'],
  },
  south_america: {
    id: 'south_america',
    name: '南美技术沃土',
    styleLabel: '桑巴 / 潘帕斯技术流',
    summary: '盛产盘带灵巧、创造力突出的攻击型边锋、影锋与前腰苗子。',
    positionBias: 'LWF / RWF / SS / AMF 占比显著提高',
    positionPool: ['LWF', 'RWF', 'SS', 'AMF', 'CMF', 'CF'],
  },
  west_europe: {
    id: 'west_europe',
    name: '西欧传控学院',
    styleLabel: '拉玛西亚 / 全攻全守',
    summary: '擅长培养视野开阔、传控细腻的中场节拍器、出球中卫与内收边卫。',
    positionBias: 'CMF / DMF / AMF / CB / 边卫 占比提高',
    positionPool: ['CMF', 'DMF', 'AMF', 'CB', 'LB', 'RB'],
  },
  north_east_europe: {
    id: 'north_east_europe',
    name: '北欧东欧硬汉带',
    styleLabel: '高空防线与支点反击',
    summary: '偏好发掘对抗强硬的中卫、支点中锋与铁腰型硬汉苗子。',
    positionBias: 'CB / CF / DMF / GK 占比提高',
    positionPool: ['CB', 'CF', 'CB', 'DMF', 'CF', 'GK'],
  },
  africa: {
    id: 'africa',
    name: '非洲风暴走廊',
    styleLabel: '高速转换与边路爆破',
    summary: '盛产爆发力与体能出众的高速边锋、突击前锋与大范围扫荡后腰。',
    positionBias: 'LWF / RWF / CF / DMF / 边卫 占比提高',
    positionPool: ['LWF', 'RWF', 'CF', 'DMF', 'LB', 'RB'],
  },
  gk_cradle: {
    id: 'gk_cradle',
    name: '传统门将摇篮',
    styleLabel: '意大利 / 德国门将学院',
    summary: '门将产出概率大幅提升（约 2.2×），适合定向寻觅未来一号门神。',
    positionBias: 'GK 产出大幅提高，辅以防线骨干',
    positionPool: ['GK', 'CB', 'GK', 'LB', 'GK', 'CMF'],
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
  const regionId = isYouthRegionUnlocked(seasonIndex) ? currentYouthScoutRegion(youth) : 'balanced'
  const pool = YOUTH_SCOUT_REGIONS[regionId].positionPool
  return Array.from({ length: size }, (_, i) =>
    i === 0 ? youth.recruitPosition : pool[(period + i) % pool.length],
  )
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
    const balance = game.economy?.balance ?? 0
    if (balance < cost) {
      return { ok: false, error: `余额不足：本赛季免费切换已用完，再次切换需 ${cost.toLocaleString()} 金币。` }
    }
    if (game.economy) game.economy.balance -= cost
  } else {
    game.youth.scoutRegionFreeSeason = seasonIndex
  }
  game.youth.scoutRegion = region
  return { ok: true, cost, region }
}
