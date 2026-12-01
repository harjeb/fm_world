import type { Position } from './types.ts'

/** 实况足球（PES / eFootball）标准 13 个球员位置。 */
export const PITCH_POSITIONS = [
  'GK',
  'LB',
  'CB',
  'RB',
  'DMF',
  'LMF',
  'CMF',
  'RMF',
  'AMF',
  'LWF',
  'SS',
  'CF',
  'RWF',
] as const

export type PitchPosition = (typeof PITCH_POSITIONS)[number]

/** 旧版 FM 14 细分位置，仅用于旧存档、旧球员卡与旧接口兼容迁移。 */
export const LEGACY_DETAILED_POSITIONS = [
  'GK', 'DL', 'DC', 'DR', 'WBL', 'WBR', 'DM', 'ML', 'MC', 'MR', 'AML', 'AMC', 'AMR', 'ST',
] as const

export type LegacyDetailedPosition = (typeof LEGACY_DETAILED_POSITIONS)[number]

/** 实况 4 条球场线位大类（用于 4 色徽章与转会/列表筛选）。 */
export const POSITION_LINES = ['GK', 'DF', 'MF', 'FW'] as const
export type PositionLine = (typeof POSITION_LINES)[number]

export const POSITION_LINE_LABELS: Record<PositionLine, string> = {
  GK: '门将',
  DF: '后卫',
  MF: '中场',
  FW: '前锋',
}

export const POSITION_LINE_OF: Record<PitchPosition, PositionLine> = {
  GK: 'GK',
  LB: 'DF',
  CB: 'DF',
  RB: 'DF',
  DMF: 'MF',
  LMF: 'MF',
  CMF: 'MF',
  RMF: 'MF',
  AMF: 'MF',
  LWF: 'FW',
  SS: 'FW',
  CF: 'FW',
  RWF: 'FW',
}

export const POSITIONS_BY_LINE: Record<PositionLine, readonly PitchPosition[]> = {
  GK: ['GK'],
  DF: ['LB', 'CB', 'RB'],
  MF: ['DMF', 'LMF', 'CMF', 'RMF', 'AMF'],
  FW: ['LWF', 'SS', 'CF', 'RWF'],
}

export const PITCH_POSITION_LABELS: Record<PitchPosition, string> = {
  GK: '门将',
  LB: '左后卫',
  CB: '中后卫',
  RB: '右后卫',
  DMF: '后腰',
  LMF: '左前卫',
  CMF: '中前卫',
  RMF: '右前卫',
  AMF: '前腰',
  LWF: '左边锋',
  SS: '影锋',
  CF: '中锋',
  RWF: '右边锋',
}

/** 底层引擎兼容用的 5 粗位置映射。 */
export const PITCH_TO_COARSE: Record<PitchPosition, Position> = {
  GK: 'GK',
  CB: 'CB',
  LB: 'W',
  RB: 'W',
  DMF: 'CM',
  LMF: 'W',
  CMF: 'CM',
  RMF: 'W',
  AMF: 'CM',
  LWF: 'W',
  SS: 'ST',
  CF: 'ST',
  RWF: 'W',
}

export const COARSE_TO_PITCH: Record<Position, readonly PitchPosition[]> = {
  GK: ['GK'],
  CB: ['CB'],
  W: ['LB', 'RB', 'LMF', 'RMF', 'LWF', 'RWF'],
  CM: ['DMF', 'CMF', 'AMF'],
  ST: ['SS', 'CF'],
}

/** 旧 FM 位置码到新实况位置码的单键映射（WBL/WBR 默认主映射到 LB/RB）。 */
export const LEGACY_TO_PITCH_POSITION: Record<LegacyDetailedPosition, PitchPosition> = {
  GK: 'GK',
  DL: 'LB',
  DC: 'CB',
  DR: 'RB',
  WBL: 'LB',
  WBR: 'RB',
  DM: 'DMF',
  ML: 'LMF',
  MC: 'CMF',
  MR: 'RMF',
  AML: 'LWF',
  AMC: 'AMF',
  AMR: 'RWF',
  ST: 'CF',
}

export function isPitchPosition(value: unknown): value is PitchPosition {
  return typeof value === 'string' && (PITCH_POSITIONS as readonly string[]).includes(value)
}

export function isLegacyDetailedPosition(value: unknown): value is LegacyDetailedPosition {
  return typeof value === 'string' && (LEGACY_DETAILED_POSITIONS as readonly string[]).includes(value)
}

export function normalizePitchPosition(value: unknown): PitchPosition | undefined {
  if (isPitchPosition(value)) return value
  if (isLegacyDetailedPosition(value)) return LEGACY_TO_PITCH_POSITION[value]
  return undefined
}

/**
 * 球场 13 分区几何边界（与阵型坐标和战术板自由摆位共用同一坐标系）：
 * - x ∈ [0, 0.80]：纵深（0 = 本方球门线，0.80 = 战术板最前端）
 * - y ∈ [0, 1.00]：横向（0 = 左边线，1 = 右边线）
 *
 * 横向 3 走廊：左路 < 0.25，中路 0.25–0.75，右路 > 0.75
 * 纵向 3 大带：后防 < 0.29，中场 0.29–0.60，锋线 ≥ 0.60
 *   - 中场中路细分：DMF (0.29–0.39) / CMF (0.39–0.51) / AMF (0.51–0.60)
 *   - 锋线中路细分：SS (0.60–0.67) / CF (≥ 0.67)
 */
export const PITCH_LANE_LEFT = 0.25
export const PITCH_LANE_RIGHT = 0.75
export const PITCH_BAND_DEF = 0.29
export const PITCH_BAND_DMF = 0.39
export const PITCH_BAND_CMF = 0.51
export const PITCH_BAND_MID = 0.60
export const PITCH_BAND_SS = 0.66
export const PITCH_BAND_GK = 0.11

export type PitchZoneRect = {
  position: PitchPosition
  xMin: number
  xMax: number
  yMin: number
  yMax: number
}

export const PITCH_ZONE_RECTS: Record<PitchPosition, PitchZoneRect> = {
  GK:  { position: 'GK',  xMin: 0.00,           xMax: PITCH_BAND_GK,  yMin: 0.30,            yMax: 0.70 },
  LB:  { position: 'LB',  xMin: PITCH_BAND_GK,  xMax: PITCH_BAND_DEF, yMin: 0.00,            yMax: PITCH_LANE_LEFT },
  CB:  { position: 'CB',  xMin: PITCH_BAND_GK,  xMax: PITCH_BAND_DEF, yMin: PITCH_LANE_LEFT, yMax: PITCH_LANE_RIGHT },
  RB:  { position: 'RB',  xMin: PITCH_BAND_GK,  xMax: PITCH_BAND_DEF, yMin: PITCH_LANE_RIGHT, yMax: 1.00 },
  DMF: { position: 'DMF', xMin: PITCH_BAND_DEF, xMax: PITCH_BAND_DMF, yMin: PITCH_LANE_LEFT, yMax: PITCH_LANE_RIGHT },
  CMF: { position: 'CMF', xMin: PITCH_BAND_DMF, xMax: PITCH_BAND_CMF, yMin: PITCH_LANE_LEFT, yMax: PITCH_LANE_RIGHT },
  AMF: { position: 'AMF', xMin: PITCH_BAND_CMF, xMax: PITCH_BAND_MID, yMin: PITCH_LANE_LEFT, yMax: PITCH_LANE_RIGHT },
  LMF: { position: 'LMF', xMin: PITCH_BAND_DEF, xMax: PITCH_BAND_MID, yMin: 0.00,            yMax: PITCH_LANE_LEFT },
  RMF: { position: 'RMF', xMin: PITCH_BAND_DEF, xMax: PITCH_BAND_MID, yMin: PITCH_LANE_RIGHT, yMax: 1.00 },
  LWF: { position: 'LWF', xMin: PITCH_BAND_MID, xMax: 0.80,           yMin: 0.00,            yMax: PITCH_LANE_LEFT },
  SS:  { position: 'SS',  xMin: PITCH_BAND_MID, xMax: PITCH_BAND_SS,  yMin: PITCH_LANE_LEFT, yMax: PITCH_LANE_RIGHT },
  CF:  { position: 'CF',  xMin: PITCH_BAND_SS,  xMax: 0.80,           yMin: PITCH_LANE_LEFT, yMax: PITCH_LANE_RIGHT },
  RWF: { position: 'RWF', xMin: PITCH_BAND_MID, xMax: 0.80,           yMin: PITCH_LANE_RIGHT, yMax: 1.00 },
}

/** 实况标准 13 格几何邻接表（用于客串推断、球场覆盖热区扩散与位置学习参考）。 */
export const PITCH_ADJACENCY: Record<PitchPosition, readonly PitchPosition[]> = {
  GK: [],
  LB: ['CB', 'LMF'],
  CB: ['LB', 'RB', 'DMF'],
  RB: ['CB', 'RMF'],
  DMF: ['CB', 'CMF', 'LMF', 'RMF'],
  LMF: ['LB', 'DMF', 'CMF', 'AMF', 'LWF'],
  CMF: ['DMF', 'AMF', 'LMF', 'RMF'],
  RMF: ['RB', 'DMF', 'CMF', 'AMF', 'RWF'],
  AMF: ['CMF', 'SS', 'LMF', 'RMF'],
  LWF: ['LMF', 'SS', 'CF'],
  SS: ['AMF', 'CF', 'LWF', 'RWF'],
  CF: ['SS', 'LWF', 'RWF'],
  RWF: ['RMF', 'SS', 'CF'],
}

/** 边界过渡带半宽：坐标距离相邻允许切换边界不超过此值时，可手动切换位置。 */
export const BOUNDARY_BAND_X = 0.045
export const BOUNDARY_BAND_Y = 0.06

/** 允许在过渡带手动互切的经典相邻对（LWF/RWF 不直接横切到 CF，需经过 SS）。 */
const SWITCHABLE_PAIRS: readonly [PitchPosition, PitchPosition][] = [
  ['CB', 'DMF'],
  ['DMF', 'CMF'],
  ['CMF', 'AMF'],
  ['AMF', 'SS'],
  ['SS', 'CF'],
  ['LB', 'LMF'],
  ['LMF', 'LWF'],
  ['RB', 'RMF'],
  ['RMF', 'RWF'],
  ['LB', 'CB'],
  ['RB', 'CB'],
  ['LMF', 'DMF'],
  ['LMF', 'CMF'],
  ['LMF', 'AMF'],
  ['RMF', 'DMF'],
  ['RMF', 'CMF'],
  ['RMF', 'AMF'],
  ['LWF', 'SS'],
  ['RWF', 'SS'],
]

const SWITCHABLE_SET = new Set<string>(
  SWITCHABLE_PAIRS.flatMap(([a, b]) => [`${a}:${b}`, `${b}:${a}`]),
)

export function canSwitchBetween(a: PitchPosition, b: PitchPosition): boolean {
  return a === b || SWITCHABLE_SET.has(`${a}:${b}`)
}

/** 外场坐标 (x, y) 对应的主球场分区位置（门将槽位请单独锁定 GK）。 */
export function zoneAt(x: number, y: number): PitchPosition {
  const cx = Number.isFinite(x) ? x : 0.42
  const cy = Number.isFinite(y) ? y : 0.5
  const lane: 'L' | 'C' | 'R' = cy < PITCH_LANE_LEFT ? 'L' : cy > PITCH_LANE_RIGHT ? 'R' : 'C'
  if (cx < PITCH_BAND_DEF) {
    return lane === 'L' ? 'LB' : lane === 'R' ? 'RB' : 'CB'
  }
  if (cx < PITCH_BAND_MID) {
    if (lane === 'L') return 'LMF'
    if (lane === 'R') return 'RMF'
    if (cx < PITCH_BAND_DMF) return 'DMF'
    if (cx < PITCH_BAND_CMF) return 'CMF'
    return 'AMF'
  }
  if (lane === 'L') return 'LWF'
  if (lane === 'R') return 'RWF'
  return cx < PITCH_BAND_SS ? 'SS' : 'CF'
}

/** 计算点 (x, y) 到目标分区矩形在归一化带宽下的切比雪夫距离（0 表示在矩形内，≤ 1 表示在过渡带内）。 */
function normalizedBoundaryDistance(x: number, y: number, rect: PitchZoneRect): number {
  const dx = x < rect.xMin ? rect.xMin - x : x > rect.xMax ? x - rect.xMax : 0
  const dy = y < rect.yMin ? rect.yMin - y : y > rect.yMax ? y - rect.yMax : 0
  // 对角线需要两轴都足够近，避免跨对角误触发（例如 CB 贴角误切到 LMF）
  if (dx > 0 && dy > 0) return Infinity
  return Math.max(dx / BOUNDARY_BAND_X, dy / BOUNDARY_BAND_Y)
}

/**
 * 返回某坐标下允许使用的位置列表：
 * - 第一项永远是当前坐标的主分区 `zoneAt(x, y)`；
 * - 若落在与允许切换的相邻分区边界的过渡带内，按距边界由近及远附带可手动切换的相邻位置（最多共 4 项）。
 */
export function candidatePositionsAt(x: number, y: number, isGkSlot = false): PitchPosition[] {
  if (isGkSlot) return ['GK']
  const cx = Number.isFinite(x) ? x : 0.42
  const cy = Number.isFinite(y) ? y : 0.5
  const primary = zoneAt(cx, cy)
  const neighbors: { pos: PitchPosition; dist: number }[] = []
  for (const pos of PITCH_ADJACENCY[primary]) {
    if (!canSwitchBetween(primary, pos)) continue
    const dist = normalizedBoundaryDistance(cx, cy, PITCH_ZONE_RECTS[pos])
    if (dist <= 1 + 1e-9) neighbors.push({ pos, dist })
  }
  neighbors.sort((a, b) => a.dist - b.dist || PITCH_POSITIONS.indexOf(a.pos) - PITCH_POSITIONS.indexOf(b.pos))
  return [primary, ...neighbors.slice(0, 3).map((item) => item.pos)]
}

export function isValidSlotPosition(x: number, y: number, position: PitchPosition, isGkSlot = false): boolean {
  return candidatePositionsAt(x, y, isGkSlot).includes(position)
}

/** 根据槽位坐标与可选手动覆盖解析最终生效的实况位置。 */
export function resolveSpotPosition(
  spot: { x: number; y: number },
  override: PitchPosition | undefined,
  isGkSlot = false,
): PitchPosition {
  if (isGkSlot) return 'GK'
  const candidates = candidatePositionsAt(spot.x, spot.y, false)
  if (override && candidates.includes(override)) return override
  return candidates[0]
}
