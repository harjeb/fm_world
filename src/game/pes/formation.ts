/**
 * 我们的阵型 → pes2d 的站位行 [角色, 纵深 nx, 横向 ny, 线位]。计划 6.4 第 4 条。
 *
 * 阵型槽位的 (x, y) 本来就是 0–1 的归一化坐标，和 pes2d 的 (nx, ny) 是同一个意思：
 * x = 距本方球门线的比例（0 = 本方球门线，1 = 对方球门线），y = 横向（0 = 左，1 = 右）。
 */
import { FORMATIONS } from '../data/formations.ts'
import { FULL_BACK_DEPTH } from '../data/roles.ts'
import { resolveSpotPosition } from '../pitch-zones.ts'
import type { FormationId, PitchPosition, Position } from '../types.ts'
import type { PesRole } from './spec.ts'

export interface FormationRow {
  slotId: string
  position: Position
  pitchPosition?: PitchPosition
  role: PesRole
  nx: number
  ny: number
  /** 线位：0 后卫 ~ 1 前锋 */
  line: number
}

const LINE_BY_POSITION: Record<Position, number> = { GK: 0, CB: 0.1, CM: 0.45, W: 0.8, ST: 0.9 }

const LINE_BY_PITCH_POSITION: Record<PitchPosition, number> = {
  GK: 0,
  CB: 0.1,
  LB: 0.2,
  RB: 0.2,
  DMF: 0.35,
  CMF: 0.45,
  LMF: 0.55,
  RMF: 0.55,
  AMF: 0.65,
  SS: 0.78,
  LWF: 0.8,
  RWF: 0.8,
  CF: 0.9,
}

/** 中场站得靠前就是前腰。 */
const ATTACKING_MID_DEPTH = 0.5

function lineOf(position: Position, x: number): number {
  if (position === 'W' && x < FULL_BACK_DEPTH) return 0.2
  if (position === 'W' && x < ATTACKING_MID_DEPTH) return 0.55
  if (position === 'CM' && x >= ATTACKING_MID_DEPTH) return 0.65
  if (position === 'CM' && x < 0.37) return 0.35
  return LINE_BY_POSITION[position]
}

function roleOf(position: Position, x: number, ny: number): PesRole {
  switch (position) {
    case 'GK': return 'GK'
    case 'CB': return 'CB'
    case 'CM': return 'CM'
    case 'ST': return 'ST'
    case 'W':
      if (x < FULL_BACK_DEPTH) return ny < 0.5 ? 'LB' : 'RB'
      return ny < 0.5 ? 'LW' : 'RW'
  }
}

function roleOfPitchPosition(position: PitchPosition): PesRole {
  switch (position) {
    case 'GK': return 'GK'
    case 'CB': return 'CB'
    case 'LB': return 'LB'
    case 'RB': return 'RB'
    case 'DMF':
    case 'CMF':
    case 'AMF': return 'CM'
    case 'LMF':
    case 'LWF': return 'LW'
    case 'RMF':
    case 'RWF': return 'RW'
    case 'SS':
    case 'CF': return 'ST'
  }
}

/**
 * @param custom 玩家在阵型板上自己摆的位置（`Lineup.customPositions`，key 是槽位 id）；没摆的用阵型默认值。
 * @param slotPositions 玩家在区域边界手动切换的位置覆盖（`Lineup.slotPositions`）。
 */
export function formationRows(
  formationId: FormationId,
  custom?: Record<string, { x: number; y: number }>,
  slotPositions?: Partial<Record<string, PitchPosition>>,
): FormationRow[] {
  const formation = FORMATIONS[formationId]
  const slots = formation.slots
  const centreBacks = slots.filter((slot) => slot.position === 'CB')
  return slots.map((slot) => {
    const spot = custom?.[slot.id]
    const nx = spot?.x ?? slot.x
    const ny = spot?.y ?? slot.y
    const override = slotPositions?.[slot.id]
    const pitchPosition = resolveSpotPosition({ x: nx, y: ny }, override, slot.position === 'GK')
    // 旧 7 人制阵型保持与参考基准逐位一致；11 人制有自定义摆位/边界手动切换或影锋槽位时，按实况分区同步更新线位与角色。
    const usePitchLine = !formation.legacy && (override !== undefined || spot !== undefined || pitchPosition === 'SS')
    let line = usePitchLine ? LINE_BY_PITCH_POSITION[pitchPosition] : lineOf(slot.position, slot.x)
    const role = usePitchLine ? roleOfPitchPosition(pitchPosition) : roleOf(slot.position, slot.x, slot.y)
    // 三中卫里居中的那个更靠后（拖后中卫）
    if (pitchPosition === 'CB' && slot.position === 'CB' && centreBacks.length === 3 && slot.y === 0.5) line = 0.08
    return { slotId: slot.id, position: slot.position, pitchPosition, role, nx, ny, line }
  })
}
