import type { DetailedPosition, DetailedPositionTable, Player, Position, PositionTable, StyleId } from './types.ts'
import {
  DETAILED_POSITIONS,
  DETAILED_TO_POSITION,
  convertLegacyDetailedTable,
  inferDetailedPositions,
  normalizePitchPosition,
  readDetailedPositions,
} from './detailed-positions.ts'
import { derivedRng, hashString } from './rng.ts'
import { NATURAL_STAR_POSITIONS, NATURAL_STAR_POSITIONS_V1, REBALANCED_FULLBACK_POSITIONS } from './data/natural-star-positions.ts'

export type PositionProfile = { version: 2; primary: DetailedPosition; floors: DetailedPositionTable }
type LegacyOrCurrentProfile = { version: 1 | 2; primary: string; floors: Record<string, number | undefined> }
type Identity = Pick<Player, 'seedId' | 'id' | 'enName' | 'era' | 'style' | 'foot' | 'positions'> & Partial<Pick<Player, 'basePositions' | 'baseDetailedPositions' | 'starKey' | 'youthOrigin' | 'positionProfile'>>

/** Same 25 coarse slots/order as the existing identity generator, mapped to PES 13 positions. */
export const NATURAL_SQUAD_TEMPLATE: readonly DetailedPosition[] = [
  'GK', 'GK', 'CB', 'CB', 'CB', 'CB', 'LB', 'RB', 'LMF', 'RMF', 'DMF', 'CMF', 'CMF', 'AMF', 'CF', 'CF', 'SS', 'SS',
  'GK', 'CB', 'CB', 'LWF', 'RWF', 'LB', 'DMF',
]
export function naturalSquadTemplate(seed: number): DetailedPosition[] {
  const table = [...NATURAL_SQUAD_TEMPLATE]
  table[23] = derivedRng(seed, 'squad-wingback-side').chance(0.5) ? 'LB' : 'RB'
  return table
}

const ROLE_STYLES: Record<DetailedPosition, readonly StyleId[]> = {
  GK: ['gk_wall', 'gk_shotstopper', 'gk_sweeper'],
  CB: ['cb_stopper', 'cb_cover', 'cb_ballplaying'],
  LB: ['fb_attacking', 'fb_playmaker'],
  RB: ['fb_attacking', 'fb_playmaker'],
  LMF: ['w_crosser', 'w_engine', 'w_playmaker'],
  RMF: ['w_crosser', 'w_engine', 'w_playmaker'],
  LWF: ['w_dribbler', 'w_finisher', 'w_playmaker'],
  RWF: ['w_dribbler', 'w_finisher', 'w_playmaker'],
  DMF: ['cm_destroyer', 'cm_playmaker'],
  CMF: ['cm_playmaker', 'cm_box2box', 'cm_engine'],
  AMF: ['cm_creator', 'cm_mezzala', 'cm_playmaker'],
  SS: ['st_false9', 'st_runner', 'st_finisher'],
  CF: ['st_finisher', 'st_poacher', 'st_target', 'st_runner'],
}
export function naturalStyle(position: DetailedPosition, seed: number): StyleId {
  return derivedRng(seed, 'natural-position-style-v1').pick(ROLE_STYLES[position])
}
export function randomNaturalPosition(coarse: Position, seed: number): DetailedPosition {
  const choices: Record<Position, readonly DetailedPosition[]> = {
    GK: ['GK'],
    CB: ['CB'],
    W: ['LB', 'RB', 'LMF', 'RMF', 'LWF', 'RWF'],
    CM: ['DMF', 'CMF', 'AMF'],
    ST: ['CF', 'SS'],
  }
  return derivedRng(seed, 'natural-position-main-v1').pick(choices[coarse])
}
function coarseOf(player: Identity): Position {
  if ((player.basePositions ?? player.positions).GK > 0) return 'GK'
  if (player.style.startsWith('cb_')) return 'CB'
  if (player.style.startsWith('fb_') || player.style.startsWith('w_')) return 'W'
  if (player.style.startsWith('cm_')) return 'CM'
  if (player.style.startsWith('st_')) return 'ST'
  const positions = player.basePositions ?? player.positions
  return (['CB', 'W', 'CM', 'ST'] as const).reduce((best, pos) => positions[pos] > positions[best] ? pos : best, 'CM' as Position)
}

/** Only historical world/small-league slot ID families; never parse market/academy/refill IDs as slots. */
function originalSlot(player: Identity, coarse: Position): number | undefined {
  const id = player.seedId || player.id
  const match = /^(?:ai_\d+|d1_\d+|d2[nNsS]_?\d+|d2z\d+_\d+|r\d+|player)-(\d+)-[a-z0-9]+$/.exec(id)
  if (!match) return undefined
  const slot = Number(match[1]) - 1
  return slot >= 0 && slot < NATURAL_SQUAD_TEMPLATE.length && DETAILED_TO_POSITION[NATURAL_SQUAD_TEMPLATE[slot]] === coarse ? slot : undefined
}
function legacyMain(player: Identity): DetailedPosition {
  const coarse = coarseOf(player)
  if (coarse === 'GK') return 'GK'
  // Academy origin is fixed at intake; a later training plan must not redefine natural roles.
  if (player.youthOrigin && player.baseDetailedPositions) {
    const table = readDetailedPositions({ positions: player.basePositions ?? player.positions, detailedPositions: player.baseDetailedPositions, foot: player.foot, style: player.style })
    const natural = DETAILED_POSITIONS.filter(p => p !== 'GK' && DETAILED_TO_POSITION[p] === coarse)
      .sort((a, b) => (table[b] ?? 0) - (table[a] ?? 0))[0]
    if (natural) return natural
  }
  const slot = originalSlot(player, coarse)
  if (slot !== undefined) return slot === 23 ? (hashString(player.seedId) % 2 ? 'LB' : 'RB') : NATURAL_SQUAD_TEMPLATE[slot]
  if (coarse === 'CB') return 'CB'
  if (coarse === 'ST') return player.style === 'st_false9' ? 'SS' : 'CF'
  const left = player.foot === 'L' || (player.foot === 'B' && hashString(player.seedId) % 2 === 0)
  if (coarse === 'CM') return player.style === 'cm_destroyer' ? 'DMF' : ['cm_creator', 'cm_mezzala'].includes(player.style) ? 'AMF' : 'CMF'
  if (player.style.startsWith('fb_')) return left ? 'LB' : 'RB'
  if (player.style === 'w_engine' || player.style === 'w_crosser') return left ? 'LMF' : 'RMF'
  // Inverted wingers are intentional; their main role is not penalized for preferred foot.
  return left ? 'RWF' : 'LWF'
}
function secondaries(primary: DetailedPosition, style: StyleId): DetailedPosition[] {
  const roles: Record<DetailedPosition, DetailedPosition[]> = {
    GK: [],
    CB: style === 'cb_ballplaying' ? ['DMF'] : [],
    LB: ['LMF'],
    RB: ['RMF'],
    LMF: ['LWF', 'LB'],
    RMF: ['RWF', 'RB'],
    LWF: ['LMF', 'SS'],
    RWF: ['RMF', 'SS'],
    DMF: ['CMF'],
    CMF: style === 'cm_engine' || style === 'cm_box2box' ? ['DMF', 'AMF'] : ['AMF', 'DMF'],
    AMF: ['CMF', 'SS'],
    SS: ['CF', 'AMF'],
    CF: style === 'st_false9' ? ['SS', 'AMF'] : style === 'st_runner' ? ['SS'] : [],
  }
  return roles[primary]
}
function generatedProfile(player: Identity, primary: DetailedPosition, secondary: readonly DetailedPosition[]): PositionProfile {
  const gk = coarseOf(player) === 'GK'
  if ((primary === 'GK') !== gk) throw new Error('门将与外场球员的天然位置不能互换')
  const rng = derivedRng(hashString(`${player.seedId}|${player.enName}`), 'natural-proficiency-v1', primary)
  const floors: DetailedPositionTable = { [primary]: primary === 'GK' ? player.positions.GK : 90 + rng.int(10) }
  for (const pos of secondary) if (pos !== primary && (pos === 'GK') === gk) floors[pos] = 80 + rng.int(10)
  return { version: 2, primary, floors }
}

/** 兼容升级 v1（FM 14 位）与 v2（实况 13 位）的 PositionProfile。 */
export function normalizeSavedProfile(profile: unknown, isGk: boolean, player?: Identity): PositionProfile | undefined {
  if (!profile || typeof profile !== 'object' || Array.isArray(profile)) return undefined
  const raw = profile as Partial<LegacyOrCurrentProfile>
  if (raw.version !== 1 && raw.version !== 2) return undefined
  const primary = normalizePitchPosition(raw.primary)
  if (!primary || (primary === 'GK') !== isGk) return undefined
  if (!raw.floors || typeof raw.floors !== 'object' || Array.isArray(raw.floors)) return undefined

  if (raw.version === 2) {
    const entries = Object.entries(raw.floors)
    const valid = entries.every(([p, value]) =>
      DETAILED_POSITIONS.includes(p as DetailedPosition)
      && (p === 'GK') === isGk
      && typeof value === 'number'
      && Number.isFinite(value)
      && value >= 0
      && value <= 100,
    )
    if (!valid) return undefined
    return { version: 2, primary, floors: { ...(raw.floors as DetailedPositionTable) } }
  }

  // v1 → v2 无损转换（保留既有下限并映射旧键到实况 13 位）
  const converted = convertLegacyDetailedTable(raw.floors as Record<string, unknown>, {
    positions: player?.basePositions ?? player?.positions,
    style: player?.style,
    legacyPrimary: raw.primary,
  })
  const floors: DetailedPositionTable = {}
  for (const pos of DETAILED_POSITIONS) {
    if ((pos === 'GK') !== isGk) continue
    const val = converted[pos]
    if (typeof val === 'number' && Number.isFinite(val) && val > 0) floors[pos] = val
  }
  if (isGk && player) floors.GK = player.positions.GK
  // 若原主位是翼卫 WBL/WBR，同时为同侧边后卫和边前卫保底
  if (!isGk && raw.primary === 'WBL' && floors.LB !== undefined) floors.LMF = Math.max(floors.LMF ?? 0, Math.min(89, floors.LB))
  if (!isGk && raw.primary === 'WBR' && floors.RB !== undefined) floors.RMF = Math.max(floors.RMF ?? 0, Math.min(89, floors.RB))
  if (!isGk && floors[primary] === undefined) floors[primary] = 90
  return { version: 2, primary, floors }
}

function starPositions(player: Identity, data: typeof NATURAL_STAR_POSITIONS): readonly DetailedPosition[] | undefined {
  return player.era !== 'random' && /^p\d+$/.test(player.starKey ?? player.seedId) && Object.hasOwn(data, player.enName)
    ? data[player.enName]
    : undefined
}

function originalProfile(player: Identity): PositionProfile {
  const curated = starPositions(player, NATURAL_STAR_POSITIONS_V1)
  const primary = curated?.[0] ?? legacyMain(player)
  return generatedProfile(player, primary, curated?.slice(1) ?? secondaries(primary, player.style))
}

/** Pure identity-based profile. Context only supplies an explicit role for a newly generated person. */
export function naturalPositionProfile(player: Identity, requested?: DetailedPosition): PositionProfile {
  if (requested !== undefined) return generatedProfile(player, requested, secondaries(requested, player.style))
  const saved = normalizeSavedProfile(player.positionProfile, coarseOf(player) === 'GK', player)
  const curated = starPositions(player, NATURAL_STAR_POSITIONS)
  if (!curated) return saved ? structuredClone(saved) : originalProfile(player)
  const [primary, ...secondary] = curated
  const profile = generatedProfile(player, primary, secondary)
  // 纠正天然主位置，只补熟练度。用种子重建、没有保存资料的球星也不丢失 v1 的底线。
  const merged = { ...(saved ?? originalProfile(player)).floors }
  for (const pos of DETAILED_POSITIONS) {
    const floor = profile.floors[pos]
    if (floor !== undefined) merged[pos] = Math.max(merged[pos] ?? 0, floor)
  }
  return { version: 2, primary, floors: merged }
}

/** Fresh generation only: one clear main role; unrelated coarse group skills aren't copied to all subroles. */
export function initializeNaturalPositions(player: Player, requested?: DetailedPosition): void {
  const profile = naturalPositionProfile(player, requested)
  const inferred = inferDetailedPositions({ positions: player.positions, style: player.style, foot: player.foot })
  const table = Object.fromEntries(DETAILED_POSITIONS.map(pos => [pos, pos === 'GK' ? player.positions.GK : player.positions.GK > 0 ? 0 : Math.min(75, inferred[pos])])) as DetailedPositionTable
  Object.assign(table, profile.floors)
  player.positionProfile = profile
  player.detailedPositions = table
  player.baseDetailedPositions = { ...table }
  player.detailedPositionsVersion = player.baseDetailedPositionsVersion = 2
}

/** Preserve EFFECTIVE values, including missing detailed entries that used to fall back to coarse. */
export function withPositionFloors(positions: PositionTable, table: DetailedPositionTable | undefined, floors: DetailedPositionTable): DetailedPositionTable {
  const effective = readDetailedPositions({ positions, detailedPositions: table })
  const next: DetailedPositionTable = {}
  for (const pos of DETAILED_POSITIONS) {
    const currentVal = table?.[pos]
    const floor = floors[pos]
    if (floor !== undefined && effective[pos] < floor) {
      next[pos] = floor
    } else if (typeof currentVal === 'number' && Number.isFinite(currentVal)) {
      next[pos] = currentVal
    } else if (floor !== undefined) {
      next[pos] = Math.max(effective[pos], floor)
    } else {
      next[pos] = effective[pos]
    }
  }
  return next
}

export function backfillNaturalPlayer(player: Player, profile = naturalPositionProfile(player)): boolean {
  const current = withPositionFloors(player.positions, player.detailedPositions, profile.floors)
  const base = withPositionFloors(player.basePositions ?? player.positions, player.baseDetailedPositions, profile.floors)
  if (
    player.era !== 'random'
    && /^p\d+$/.test(player.starKey ?? player.seedId)
    && Object.hasOwn(REBALANCED_FULLBACK_POSITIONS, player.enName)
    && (profile.primary === 'LB' || profile.primary === 'RB')
  ) {
    // 确保改造后的边后卫以 LB/RB 为明确最高主位置，原中场位置保留为高熟练度副位置（≤88）。
    for (const tbl of [current, base]) {
      tbl[profile.primary] = 100
      for (const oldMid of ['DMF', 'CMF', 'AMF'] as const) {
        if ((tbl[oldMid] ?? 0) > 88) tbl[oldMid] = 88
      }
    }
  }
  const changed = !player.positionProfile
    || player.detailedPositionsVersion !== 2
    || player.baseDetailedPositionsVersion !== 2
    || JSON.stringify(player.positionProfile) !== JSON.stringify(profile)
    || JSON.stringify(player.detailedPositions ?? {}) !== JSON.stringify(current)
    || JSON.stringify(player.baseDetailedPositions ?? {}) !== JSON.stringify(base)
  if (changed) {
    player.positionProfile = { version: profile.version, primary: profile.primary, floors: { ...profile.floors } }
    player.detailedPositions = current
    player.baseDetailedPositions = base
    player.detailedPositionsVersion = 2
    player.baseDetailedPositionsVersion = 2
  }
  return changed
}

/** Newly added replacements fill real detailed-position holes within the requested coarse family. */
export function neededNaturalPosition(players: Player[], coarse: Position, seed: number): DetailedPosition {
  const choices = DETAILED_POSITIONS.filter(p => DETAILED_TO_POSITION[p] === coarse)
  const counts = new Map(choices.map(pos => [pos, players.filter(p => readDetailedPositions(p)[pos] >= 80).length]))
  const gain = (pos: DetailedPosition) => [pos, ...secondaries(pos, naturalStyle(pos, seed))].filter(p => counts.has(p) && counts.get(p) === 0).length
  return choices.reduce((a, b) => gain(b) > gain(a) || (gain(b) === gain(a) && counts.get(b)! < counts.get(a)!) ? b : a)
}

/** Allocate detailed slots once from immutable initial stars. Legacy worlds MUST NOT use this branch. */
export function allocateNaturalSquad(stars: Player[], seed: number): { positions: DetailedPosition[]; stars: Map<number, Player> } {
  const positions = naturalSquadTemplate(seed)
  const assigned = new Map<number, Player>()
  const generated = new Map(stars.map(star => {
    const { primary, floors } = originalProfile(star)
    const baseline = inferDetailedPositions({ positions: star.positions, foot: star.foot, style: star.style })
    return [star, { primary, detail: withPositionFloors(star.positions, baseline, floors) }] as const
  }))
  // Put stars in their preferred slots first, before reserving neighboring/coarse slots.
  for (const star of stars) {
    const primary = generated.get(star)!.primary
    const slot = positions.findIndex((pos, i) => pos === primary && !assigned.has(i))
    if (slot >= 0) assigned.set(slot, star)
  }
  for (const star of stars) {
    if ([...assigned.values()].some(p => p.id === star.id)) continue
    const { primary, detail } = generated.get(star)!
    const coarse = DETAILED_TO_POSITION[primary]
    const slots = positions.map((pos, i) => ({ pos, i })).filter(({ pos, i }) => DETAILED_TO_POSITION[pos] === coarse && !assigned.has(i))
    const slot = slots.find(({ pos }) => (detail[pos] ?? 0) >= 80) ?? slots.at(-1)
    if (slot) assigned.set(slot.i, star)
  }
  for (const coarse of ['W', 'CM', 'ST'] as const) {
    const required: DetailedPosition[] = coarse === 'W'
      ? ['LB', 'RB', 'LMF', 'RMF', 'LWF', 'RWF']
      : coarse === 'CM'
        ? ['DMF', 'CMF', 'AMF']
        : ['CF', 'SS']
    const open = positions.map((pos, i) => ({ pos, i })).filter(({ pos, i }) => DETAILED_TO_POSITION[pos] === coarse && !assigned.has(i))
    const covered = new Set(required.filter(pos => [...assigned.values()].some(p => (generated.get(p)!.detail[pos] ?? 0) >= 80)))
    for (const slot of open) {
      const coverage = (pos: DetailedPosition) => [pos, ...secondaries(pos, naturalStyle(pos, seed))]
      const gain = (pos: DetailedPosition) => coverage(pos).filter(p => required.includes(p) && !covered.has(p)).length
      const choices = [slot.pos, ...required.filter(p => p !== slot.pos)]
      const best = choices.reduce((a, b) => gain(b) > gain(a) ? b : a)
      positions[slot.i] = best
      for (const pos of coverage(best)) covered.add(pos)
    }
  }
  return { positions, stars: assigned }
}
