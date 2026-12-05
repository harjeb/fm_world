import type {
  DetailedPosition,
  DetailedPositionTable,
  Foot,
  GameState,
  Lineup,
  PitchPosition,
  Player,
  Position,
  PositionTable,
  StyleId,
} from './types.ts'
import {
  COARSE_TO_PITCH,
  LEGACY_DETAILED_POSITIONS,
  LEGACY_TO_PITCH_POSITION,
  PITCH_POSITION_LABELS,
  PITCH_POSITIONS,
  PITCH_TO_COARSE,
  POSITION_LINE_LABELS,
  POSITION_LINE_OF,
  POSITION_LINES,
  POSITIONS_BY_LINE,
  candidatePositionsAt,
  isLegacyDetailedPosition,
  isPitchPosition,
  isValidSlotPosition,
  normalizePitchPosition,
  resolveSpotPosition,
  zoneAt,
} from './pitch-zones.ts'

export {
  LEGACY_DETAILED_POSITIONS,
  LEGACY_TO_PITCH_POSITION,
  PITCH_POSITION_LABELS,
  PITCH_POSITIONS,
  POSITION_LINE_LABELS,
  POSITION_LINE_OF,
  POSITION_LINES,
  POSITIONS_BY_LINE,
  candidatePositionsAt,
  isLegacyDetailedPosition,
  isPitchPosition,
  isValidSlotPosition,
  normalizePitchPosition,
  resolveSpotPosition,
  zoneAt,
}

export const DETAILED_POSITIONS: readonly DetailedPosition[] = PITCH_POSITIONS
export const DETAILED_TO_POSITION: Record<DetailedPosition, Position> = PITCH_TO_COARSE
export const POSITION_TO_DETAILED: Record<Position, readonly DetailedPosition[]> = COARSE_TO_PITCH
export const DETAILED_POSITION_LABELS: Record<DetailedPosition, string> = PITCH_POSITION_LABELS

export type PositionSource = {
  positions: PositionTable
  detailedPositions?: DetailedPositionTable
  foot?: Foot
  style?: StyleId
}

const clamp100 = (value: number): number => (Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : 0)

function rawNumber(table: Record<string, unknown> | undefined, key: string): number | undefined {
  const value = table?.[key]
  return typeof value === 'number' && Number.isFinite(value) ? clamp100(value) : undefined
}

function hasLegacyKeys(table: Record<string, unknown> | undefined): boolean {
  if (!table) return false
  return ['DL', 'DC', 'DR', 'WBL', 'WBR', 'DM', 'ML', 'MC', 'MR', 'AML', 'AMC', 'AMR', 'ST'].some(
    (key) => typeof table[key] === 'number' && Number.isFinite(table[key]),
  )
}

function maxDefined(...values: (number | undefined)[]): number | undefined {
  let best: number | undefined
  for (const v of values) {
    if (v !== undefined && (best === undefined || v > best)) best = v
  }
  return best
}

/** 结合风格与周边进攻位置，为缺少 SS 键的旧表推算保守且合理的影锋熟练度。 */
export function inferSecondStrikerValue(
  values: Partial<Record<PitchPosition, number>>,
  style?: StyleId,
  coarse?: PositionTable,
): number {
  if (coarse && coarse.GK > 0) return 0
  const cf = values.CF ?? coarse?.ST ?? 0
  const amf = values.AMF ?? coarse?.CM ?? 0
  const wing = Math.max(values.LWF ?? 0, values.RWF ?? 0)
  if (style === 'st_false9') {
    return clamp100(Math.round(Math.max(cf * 0.96, amf * 0.95, wing * 0.78)))
  }
  if (style === 'st_runner') {
    return clamp100(Math.round(Math.max(cf * 0.88, amf * 0.85, wing * 0.75)))
  }
  return clamp100(Math.round(Math.min(85, Math.max(cf * 0.80, amf * 0.82, wing * 0.72))))
}

/**
 * 将可能含旧版 FM 14 键（DL/DC/DR/WBL/WBR/DM/ML/MC/MR/AML/AMC/AMR/ST）的位置表
 * 无损转换为实况 13 位置表；已有实况新键则保留最大值。
 */
export function convertLegacyDetailedTable(
  rawTable: Record<string, unknown> | undefined,
  options?: {
    positions?: PositionTable
    style?: StyleId
    legacyPrimary?: string
  },
): DetailedPositionTable {
  if (!rawTable) return {}
  const isGk = (options?.positions?.GK ?? 0) > 0
  const wblScale = options?.legacyPrimary === 'WBL' ? 1 : 0.92
  const wbrScale = options?.legacyPrimary === 'WBR' ? 1 : 0.92

  const dl = rawNumber(rawTable, 'DL')
  const dr = rawNumber(rawTable, 'DR')
  const wbl = rawNumber(rawTable, 'WBL')
  const wbr = rawNumber(rawTable, 'WBR')
  const ml = rawNumber(rawTable, 'ML')
  const mr = rawNumber(rawTable, 'MR')

  const next: DetailedPositionTable = {}
  const setIf = (pos: PitchPosition, value: number | undefined) => {
    if (value !== undefined) next[pos] = clamp100(value)
  }

  setIf('GK', isGk ? clamp100(options?.positions?.GK ?? rawNumber(rawTable, 'GK') ?? 0) : maxDefined(rawNumber(rawTable, 'GK'), 0))
  setIf('CB', maxDefined(rawNumber(rawTable, 'CB'), rawNumber(rawTable, 'DC')))
  setIf('LB', maxDefined(rawNumber(rawTable, 'LB'), dl, wbl))
  setIf('RB', maxDefined(rawNumber(rawTable, 'RB'), dr, wbr))
  setIf('DMF', maxDefined(rawNumber(rawTable, 'DMF'), rawNumber(rawTable, 'DM')))
  setIf('CMF', maxDefined(rawNumber(rawTable, 'CMF'), rawNumber(rawTable, 'MC')))
  setIf('AMF', maxDefined(rawNumber(rawTable, 'AMF'), rawNumber(rawTable, 'AMC')))
  setIf('LMF', maxDefined(rawNumber(rawTable, 'LMF'), ml, wbl !== undefined ? Math.round(wbl * wblScale) : undefined))
  setIf('RMF', maxDefined(rawNumber(rawTable, 'RMF'), mr, wbr !== undefined ? Math.round(wbr * wbrScale) : undefined))
  setIf('LWF', maxDefined(rawNumber(rawTable, 'LWF'), rawNumber(rawTable, 'AML')))
  setIf('RWF', maxDefined(rawNumber(rawTable, 'RWF'), rawNumber(rawTable, 'AMR')))
  setIf('CF', maxDefined(rawNumber(rawTable, 'CF'), rawNumber(rawTable, 'ST')))

  const explicitSS = rawNumber(rawTable, 'SS')
  if (explicitSS !== undefined) {
    next.SS = explicitSS
  } else if (isGk) {
    next.SS = 0
  } else if (hasLegacyKeys(rawTable) || next.CF !== undefined || next.AMF !== undefined || next.LWF !== undefined || next.RWF !== undefined) {
    next.SS = inferSecondStrikerValue(next, options?.style, options?.positions)
  }

  return next
}

/** 根据 13 位置表同步派生 5 粗位置镜像，保持底层引擎与兼容逻辑一致。 */
export function syncCoarseFromDetailed(positions: PositionTable, detailed: DetailedPositionTable | undefined): PositionTable {
  if (!detailed) return positions
  if (positions.GK > 0) return { GK: clamp100(positions.GK), CB: 0, W: 0, CM: 0, ST: 0 }
  return {
    GK: 0,
    CB: Math.max(positions.CB, detailed.CB ?? 0),
    W: Math.max(positions.W, detailed.LB ?? 0, detailed.RB ?? 0, detailed.LMF ?? 0, detailed.RMF ?? 0, detailed.LWF ?? 0, detailed.RWF ?? 0),
    CM: Math.max(positions.CM, detailed.DMF ?? 0, detailed.CMF ?? 0, detailed.AMF ?? 0),
    ST: Math.max(positions.ST, detailed.CF ?? 0, detailed.SS ?? 0),
  }
}

/** Deterministic approximation, not a claim about a historical player's actual role. */
const clampPos = (v: number): number => (Number.isFinite(v) ? (v < 0 ? 0 : v > 100 ? 100 : v) : 0)

export function inferDetailedPositions(source: PositionSource): Record<DetailedPosition, number> {
  const style = source.style ?? ''
  const wing = style.startsWith('fb_') ? 0 : style.startsWith('w_') ? 2 : 1
  const centre = style === 'cm_destroyer' ? 0 : style === 'cm_creator' || style === 'cm_mezzala' ? 2 : 1
  const pos = source.positions
  const gk0 = pos.GK
  const cb0 = pos.CB
  const w0 = pos.W
  const cm0 = pos.CM
  const st0 = pos.ST
  const outfield = gk0 === 0
  const existing = source.detailedPositions
    ? (hasLegacyKeys(source.detailedPositions as Record<string, unknown>)
        ? convertLegacyDetailedTable(source.detailedPositions as Record<string, unknown>, { positions: pos, style: source.style })
        : source.detailedPositions)
    : undefined

  const cbC = clampPos(cb0)
  const wC = clampPos(w0)
  const cmC = clampPos(cm0)
  const stC = clampPos(st0)
  const leftFootPen = source.foot === 'R' ? 7 : 0
  const rightFootPen = source.foot === 'L' ? 7 : 0

  const infer = (coarse: number, penalty: number, adj: number): number => {
    if (outfield && coarse === 0) return adj < 79 ? adj : 79
    return Number.isFinite(coarse) ? Math.max(0, Math.min(100, coarse - penalty)) : 0
  }

  const w0Pen = wing * 10
  const w1Pen = Math.abs(1 - wing) * 10
  const w2Pen = Math.abs(2 - wing) * 10
  const c0Pen = centre * 10
  const c1Pen = Math.abs(1 - centre) * 10
  const c2Pen = Math.abs(2 - centre) * 10
  const ssPen = style === 'st_false9' ? 0 : style === 'st_runner' ? 6 : 10
  const cfPen = style === 'st_false9' ? 4 : 0

  const res: Record<DetailedPosition, number> = {
    GK: existing?.GK ?? (Number.isFinite(gk0) ? Math.max(0, Math.min(100, gk0)) : 0),
    CB: existing?.CB ?? infer(cb0, 0, Math.max(0, cmC * 0.55, wC * (wing === 0 ? 0.5 : 0.3))),
    LB: existing?.LB ?? infer(w0, w0Pen + leftFootPen, Math.max(0, cbC * 0.55, cmC * 0.35)),
    RB: existing?.RB ?? infer(w0, w0Pen + rightFootPen, Math.max(0, cbC * 0.55, cmC * 0.35)),
    DMF: existing?.DMF ?? infer(cm0, c0Pen, Math.max(0, cbC * 0.65, wC * (wing === 0 ? 0.5 : 0.3))),
    LMF: existing?.LMF ?? infer(w0, w1Pen + leftFootPen, Math.max(0, cmC * 0.5, stC * 0.35)),
    CMF: existing?.CMF ?? infer(cm0, c1Pen, Math.max(0, cbC * 0.4, wC * 0.45, stC * 0.35)),
    RMF: existing?.RMF ?? infer(w0, w1Pen + rightFootPen, Math.max(0, cmC * 0.5, stC * 0.35)),
    AMF: existing?.AMF ?? infer(cm0, c2Pen, Math.max(0, wC * (wing === 2 ? 0.65 : 0.45), stC * 0.6)),
    LWF: existing?.LWF ?? infer(w0, w2Pen + leftFootPen, Math.max(0, cmC * 0.5, stC * 0.6)),
    SS: existing?.SS ?? infer(st0, ssPen, Math.max(0, cmC * (centre === 2 ? 0.72 : 0.45), wC * (wing === 2 ? 0.65 : 0.35))),
    CF: existing?.CF ?? infer(st0, cfPen, Math.max(0, wC * (wing === 2 ? 0.6 : 0.35), cmC * (centre === 2 ? 0.55 : 0.4))),
    RWF: existing?.RWF ?? infer(w0, w2Pen + rightFootPen, Math.max(0, cmC * 0.5, stC * 0.6)),
  }
  return res
}

const LEGACY_COARSE_GROUPS: Record<Position, readonly string[]> = {
  GK: ['GK'],
  CB: ['DC'],
  W: ['DL', 'DR', 'WBL', 'WBR', 'ML', 'MR', 'AML', 'AMR'],
  CM: ['DM', 'MC', 'AMC'],
  ST: ['ST'],
}

/** Partial or independently differing groups are never rewritten. Uniform groups
 * can also result from training, so only untouched builds are eligible. */
function migrateTable(source: PositionSource, allowUniform: boolean, legacyPrimary?: string): DetailedPositionTable {
  if (!source.detailedPositions) return inferDetailedPositions(source)
  const raw = source.detailedPositions as Record<string, unknown>
  const hasLegacy = hasLegacyKeys(raw)
  const converted = hasLegacy
    ? convertLegacyDetailedTable(raw, { positions: source.positions, style: source.style, legacyPrimary })
    : { ...source.detailedPositions }

  if (allowUniform) {
    const inferred = inferDetailedPositions({ ...source, detailedPositions: undefined })
    const copiedLegacy = hasLegacy && (Object.keys(LEGACY_COARSE_GROUPS) as Position[]).every(coarse =>
      LEGACY_COARSE_GROUPS[coarse].every(pos => raw[pos] === source.positions[coarse]))
    const copiedCurrent = !hasLegacy && (Object.keys(POSITION_TO_DETAILED) as Position[]).every(coarse =>
      POSITION_TO_DETAILED[coarse].every(pos => converted[pos] === source.positions[coarse]))
    if (copiedLegacy || copiedCurrent) {
      for (const coarse of ['CB', 'W', 'CM', 'ST'] as const) {
        if (source.positions[coarse] === 0) {
          for (const pos of POSITION_TO_DETAILED[coarse]) converted[pos] = inferred[pos]
        }
      }
      for (const coarse of ['W', 'CM', 'ST'] as const) {
        for (const pos of POSITION_TO_DETAILED[coarse]) converted[pos] = inferred[pos]
      }
    }
  }

  if (!hasLegacy) return converted

  // 从旧版 FM 14 键迁移到实况 13 键时，补齐可能缺失的新实况键（例如 SS）
  const inferred = inferDetailedPositions({ ...source, detailedPositions: converted })
  const result: DetailedPositionTable = {}
  for (const pos of DETAILED_POSITIONS) {
    result[pos] = pos === 'GK'
      ? clamp100(source.positions.GK)
      : source.positions.GK > 0
        ? 0
        : (converted[pos] ?? inferred[pos])
  }
  return result
}

function hasPositionTraining(history: Player['history']): boolean {
  return !!history?.some(entry => /位置训练|位置学习/.test(`${entry.title} ${entry.text}`))
}

export function migratePlayerPositions(player: Player, potentiallyTrained = false): boolean {
  let changed = false
  const legacyPrimary = (player.positionProfile as { primary?: string } | undefined)?.primary
  if (player.detailedPositionsVersion !== 2) {
    const untouched = !player.detailedPositionsVersion && !potentiallyTrained && player.version === 0 && !player.equippedCardId && !hasPositionTraining(player.history)
    player.detailedPositions = migrateTable(player, untouched, legacyPrimary)
    player.detailedPositionsVersion = 2
    changed = true
  }
  if (player.baseDetailedPositionsVersion !== 2 && player.basePositions) {
    const untouched = !player.baseDetailedPositionsVersion && !potentiallyTrained && player.version === 0 && !player.equippedCardId && !hasPositionTraining(player.history)
    if (!player.baseDetailedPositions && untouched && player.detailedPositions &&
        (Object.keys(POSITION_TO_DETAILED) as Position[]).every(pos => player.positions[pos] === player.basePositions![pos])) {
      player.baseDetailedPositions = { ...player.detailedPositions }
    } else {
      player.baseDetailedPositions = migrateTable(
        { positions: player.basePositions, detailedPositions: player.baseDetailedPositions, foot: player.foot, style: player.style },
        untouched,
        legacyPrimary,
      )
    }
    player.baseDetailedPositionsVersion = 2
    changed = true
  }
  return changed
}

/** Migrate durable player builds, never the active match snapshot. */
export function migrateGamePositions(game: GameState, options?: { skipFrozenShared?: boolean }): boolean {
  const skipFrozen = options?.skipFrozenShared === true
  const players = [
    ...game.roster,
    ...game.aiTeams.flatMap(team => (skipFrozen && team && Object.isFrozen(team)) ? [] : (team?.players ?? [])),
    ...game.freeStars,
    ...((skipFrozen && game.reserveStars && Object.isFrozen(game.reserveStars)) ? [] : (game.reserveStars ?? [])),
    ...(game.market?.listings ?? []).map(item => item.player),
    ...Object.values(game.training ?? {}).map(session => session?.candidate), ...Object.values(game.candidates ?? {}),
    ...Object.values(game.aiClubs ?? {}).flatMap(club => club.signings ?? []),
    ...Object.values(game.world?.transferTeams ?? {}).flatMap(team => team?.players ?? []),
  ]
  let changed = false
  // Equipped builds and their cards are two copies of the same data. Prefer the
  // explicit copy if only one survived in an older save.
  for (const player of players) {
    if (!player?.equippedCardId) continue
    const card = game.cards?.find(item => item.id === player.equippedCardId)
    if (!card) continue
    if (!player.detailedPositions && card.detailedPositions) {
      player.detailedPositions = { ...card.detailedPositions }
      player.detailedPositionsVersion = card.detailedPositionsVersion
      changed = true
    } else if (!card.detailedPositions && player.detailedPositions) {
      card.detailedPositions = { ...player.detailedPositions }
      card.detailedPositionsVersion = player.detailedPositionsVersion
      changed = true
    }
    const playerRaw = player.detailedPositions as Record<string, unknown> | undefined
    const cardRaw = card.detailedPositions as Record<string, unknown> | undefined
    const sameRaw = playerRaw && cardRaw
      && Object.keys(playerRaw).length === Object.keys(cardRaw).length
      && Object.keys(playerRaw).every(k => playerRaw[k] === cardRaw[k])
    if (sameRaw && (Object.keys(POSITION_TO_DETAILED) as Position[]).every(pos => player.positions[pos] === card.positions[pos])) {
      if (player.detailedPositionsVersion !== 2 && card.detailedPositionsVersion !== 2) {
        const legacyPrimary = (player.positionProfile as { primary?: string } | undefined)?.primary
        const detail = migrateTable(player, false, legacyPrimary)
        player.detailedPositions = { ...detail }
        card.detailedPositions = { ...detail }
        player.detailedPositionsVersion = card.detailedPositionsVersion = 2
        changed = true
      } else if (player.detailedPositionsVersion !== 2 || card.detailedPositionsVersion !== 2) {
        player.detailedPositionsVersion = card.detailedPositionsVersion = 2
        changed = true
      }
    }
  }
  const candidates = new Set([...Object.values(game.training ?? {}).map(session => session?.candidate), ...Object.values(game.candidates ?? {})])
  for (const player of players) if (player?.positions && migratePlayerPositions(player, candidates.has(player))) changed = true
  for (const card of game.cards ?? []) {
    if (card.detailedPositionsVersion === 2 || !card.positions) continue
    const owner = players.find(player => player?.id === card.playerId)
    const legacyPrimary = (owner?.positionProfile as { primary?: string } | undefined)?.primary
    card.detailedPositions = migrateTable(
      { positions: card.positions, detailedPositions: card.detailedPositions, foot: owner?.foot, style: owner?.style },
      false,
      legacyPrimary,
    )
    card.detailedPositionsVersion = 2
    changed = true
  }
  return changed
}

export type SlotPositionLike = {
  id: string
  position: Position
  label?: string
  x?: number
  y?: number
}

/**
 * 阵型槽位对应的默认实况位置：
 * 优先按球场坐标 (x, y) 所在分区直接判定；缺少坐标时按槽位 id / 标签兜底。
 */
export function detailedPositionForSlot(slot: SlotPositionLike): DetailedPosition {
  if (slot.position === 'GK' || slot.id === 'gk') return 'GK'
  if (typeof slot.x === 'number' && Number.isFinite(slot.x) && typeof slot.y === 'number' && Number.isFinite(slot.y)) {
    return zoneAt(slot.x, slot.y)
  }
  if (slot.position === 'CB') return 'CB'
  if (slot.position === 'ST') return slot.id.startsWith('ss') || slot.label?.includes('影锋') ? 'SS' : 'CF'
  if (slot.position === 'CM') {
    if (slot.id.startsWith('dm') || slot.label?.includes('后腰')) return 'DMF'
    if (slot.id.startsWith('am') || slot.label?.includes('前腰')) return 'AMF'
    return 'CMF'
  }
  switch (slot.id) {
    case 'lb': return 'LB'
    case 'rb': return 'RB'
    case 'lwb': return 'LB'
    case 'rwb': return 'RB'
    case 'lm': return 'LMF'
    case 'rm': return 'RMF'
    case 'lw': case 'wl': return 'LWF'
    case 'rw': case 'wr': return 'RWF'
    default: return slot.id.endsWith('l') ? 'LMF' : 'RMF'
  }
}

/**
 * 结合阵容自由摆位坐标 (`customPositions`) 与边界手动切换 (`slotPositions`) 解析槽位当前生效的实况位置。
 */
export function effectiveSlotPosition(
  lineup: Pick<Lineup, 'customPositions' | 'slotPositions'> | undefined,
  slot: SlotPositionLike,
): DetailedPosition {
  const isGk = slot.position === 'GK' || slot.id === 'gk'
  if (isGk) return 'GK'
  const custom = lineup?.customPositions?.[slot.id]
  const x = custom && Number.isFinite(custom.x) ? custom.x : slot.x
  const y = custom && Number.isFinite(custom.y) ? custom.y : slot.y
  const override = normalizePitchPosition(lineup?.slotPositions?.[slot.id])
  if (typeof x === 'number' && Number.isFinite(x) && typeof y === 'number' && Number.isFinite(y)) {
    return resolveSpotPosition({ x, y }, override, false)
  }
  return override ?? detailedPositionForSlot(slot)
}

export function slotPositionValue(
  source: PositionSource,
  slot: SlotPositionLike,
  lineup?: Pick<Lineup, 'customPositions' | 'slotPositions'>,
): number {
  const pos = lineup ? effectiveSlotPosition(lineup, slot) : detailedPositionForSlot(slot)
  return detailedPositionValue(source, pos)
}

export function isDetailedPosition(value: unknown): value is DetailedPosition {
  return isPitchPosition(value)
}

/** Missing values, including legacy snapshots without a table, use legacy conversion or coarse fallback. */
export function detailedPositionValue(source: PositionSource, position: DetailedPosition): number {
  if (position === 'GK') {
    return clamp100(source.positions.GK)
  }
  const raw = source.detailedPositions as Record<string, unknown> | undefined
  const direct = rawNumber(raw, position)
  if (direct !== undefined) return direct
  if (hasLegacyKeys(raw)) {
    const converted = convertLegacyDetailedTable(raw, { positions: source.positions, style: source.style })
    const mapped = converted[position]
    if (mapped !== undefined) return clamp100(mapped)
  }
  return clamp100(source.positions[DETAILED_TO_POSITION[position]])
}

export function readDetailedPositions(source: PositionSource): Record<DetailedPosition, number> {
  return Object.fromEntries(DETAILED_POSITIONS.map(position => [position, detailedPositionValue(source, position)])) as Record<DetailedPosition, number>
}

export type MainDetailedPositionSource = Pick<Player, 'positions' | 'detailedPositions' | 'positionProfile'> & {
  primaryDetailedPosition?: DetailedPosition
}

/** Natural main position (not the deployed slot or the highest rating after training). */
export function mainDetailedPosition(player: MainDetailedPositionSource): DetailedPosition | undefined {
  const natural = normalizePitchPosition(player.positionProfile?.primary ?? player.primaryDetailedPosition)
  if (natural) return natural
  const table = player.detailedPositions ? readDetailedPositions(player) : undefined
  if (!table) return undefined
  return DETAILED_POSITIONS.reduce<DetailedPosition | undefined>((best, pos) => {
    const value = table[pos] ?? 0
    return value > (best ? table[best] ?? 0 : 0) ? pos : best
  }, undefined)
}
