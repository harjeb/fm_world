/**
 * 定位球战术 v2：方案 / 左右侧 / A-B-C-D 职责 / 逐人指令 / 条件留守。
 *
 * 这是纯逻辑契约与解析器，不依赖 UI 或具体引擎：
 * - UI 用 Player 构造候选指标并展示；
 * - PES / 旧 MatchEngine 用各自球员属性构造同一形状的候选，调用同一个 resolver；
 * - 旧 `Lineup.setPiecePlan` 继续保留为兼容入口，迁移只生成新草稿，不改历史回放或锁定快照。
 */
import type { Attributes } from './types.ts'
import type { PenaltyPlan } from './pes/set-piece-plan.ts'

export const SET_PIECE_ROUTINES_VERSION = 2 as const
export const MAX_ROUTINES_PER_CONTEXT = 5
export const MAX_ROUTINE_SLOTS = 12
export const MAX_ROUTINE_CANDIDATES = 12
export const MAX_ROUTINE_NAME = 32

export type RoutineKind = 'corner' | 'wide_fk' | 'deep_fk' | 'shooting_fk'
export type SetPieceType = RoutineKind | 'penalty'
export type RoutinePhase = 'attack' | 'defend'
export type RoutineSide = 'left' | 'right'
export type RoutineGroup = 'aerial' | 'finisher' | 'creator' | 'cover'
export type DefenseGroup = 'zone' | 'man' | 'post' | 'wall' | 'outlet' | 'counter'

export type AttackInstruction =
  | 'push_up'
  | 'near_post_run'
  | 'far_post_run'
  | 'edge_run'
  | 'near_post_hold'
  | 'far_post_hold'
  | 'keeper_screen'
  | 'central_outlet'
  | 'near_outlet'
  | 'far_outlet'
  | 'short_support'
  | 'stay_back'
  | 'stay_if_needed'
  | 'cover_outlet'

export type DefenseInstruction =
  | 'zone_near'
  | 'zone_far'
  | 'zone_central'
  | 'zone_edge'
  | 'man_mark'
  | 'post_near'
  | 'post_far'
  | 'wall'
  | 'outlet'
  | 'counter'
  | 'stay_if_needed'

export type RoutineInstruction = AttackInstruction | DefenseInstruction

export type RoutineSlot = {
  slotId: string
  group: RoutineGroup | DefenseGroup
  instruction: RoutineInstruction
  fallbackInstruction?: RoutineInstruction
  candidateIds: string[]
  priority: number
}

export type RoutineDeployment = {
  takerOrder: string[]
  delivery: 'auto' | 'inswing' | 'outswing' | 'short' | 'shot'
  target: 'auto' | 'near' | 'far' | 'central'
  slots: RoutineSlot[]
}

export type Routine = {
  id: string
  name: string
  kind: RoutineKind
  phase: RoutinePhase
  sides: Record<RoutineSide, RoutineDeployment>
}

export type SetPieceRoutines = {
  version: typeof SET_PIECE_ROUTINES_VERSION
  routines: Routine[]
  /** `${kind}:${phase}:${side}` → routine id */
  active: Partial<Record<string, string>>
  penalties?: PenaltyPlan
}

export const ROUTINE_KIND_LABELS: Record<RoutineKind, string> = {
  corner: '角球',
  wide_fk: '边路任意球',
  deep_fk: '深位任意球',
  shooting_fk: '射门范围任意球',
}

export const ROUTINE_GROUP_LABELS: Record<RoutineGroup | DefenseGroup, string> = {
  aerial: 'A 空中威胁',
  finisher: 'B 禁区内杀器',
  creator: 'C 机会创造者',
  cover: 'D 反击阻击者',
  zone: '区域防守',
  man: '盯人',
  post: '门柱保护',
  wall: '人墙',
  outlet: '禁区外二点',
  counter: '留前反击',
}

export const ATTACK_INSTRUCTION_LABELS: Record<AttackInstruction, string> = {
  push_up: '前压',
  near_post_run: '从近门柱进攻',
  far_post_run: '从远门柱进攻',
  edge_run: '从禁区边缘进攻',
  near_post_hold: '埋伏在近门柱',
  far_post_hold: '埋伏在远门柱',
  keeper_screen: '盯守门员',
  central_outlet: '禁区外中路',
  near_outlet: '禁区外近端',
  far_outlet: '禁区外远端',
  short_support: '接应短传',
  stay_back: '留在后场防守',
  stay_if_needed: '必要时留在后场防守',
  cover_outlet: '禁区外埋伏',
}

export const DEFENSE_INSTRUCTION_LABELS: Record<DefenseInstruction, string> = {
  zone_near: '近柱区域',
  zone_far: '远柱区域',
  zone_central: '中路区域',
  zone_edge: '禁区边缘',
  man_mark: '盯人',
  post_near: '近门柱保护',
  post_far: '远门柱保护',
  wall: '人墙',
  outlet: '禁区外二点',
  counter: '留前反击',
  stay_if_needed: '必要时回防',
}

export const ATTACK_INSTRUCTIONS: Record<RoutineGroup, readonly AttackInstruction[]> = {
  aerial: ['push_up', 'near_post_run', 'far_post_run', 'edge_run', 'near_post_hold', 'far_post_hold', 'keeper_screen'],
  finisher: ['push_up', 'near_post_run', 'far_post_run', 'edge_run', 'near_post_hold', 'far_post_hold', 'keeper_screen'],
  creator: ['central_outlet', 'near_outlet', 'far_outlet', 'short_support'],
  cover: ['stay_back', 'stay_if_needed', 'central_outlet', 'cover_outlet'],
}

export const DEFENSE_INSTRUCTIONS: Record<DefenseGroup, readonly DefenseInstruction[]> = {
  zone: ['zone_near', 'zone_far', 'zone_central', 'zone_edge'],
  man: ['man_mark'],
  post: ['post_near', 'post_far'],
  wall: ['wall'],
  outlet: ['outlet'],
  counter: ['counter', 'stay_if_needed'],
}

const ATTACK_GROUPS: readonly RoutineGroup[] = ['aerial', 'finisher', 'creator', 'cover']
const DEFENSE_GROUPS: readonly DefenseGroup[] = ['zone', 'man', 'post', 'wall', 'outlet', 'counter']
const ALL_GROUPS = new Set<string>([...ATTACK_GROUPS, ...DEFENSE_GROUPS])
const INSTRUCTIONS = new Set<string>([...Object.values(ATTACK_INSTRUCTIONS).flat(), ...Object.values(DEFENSE_INSTRUCTIONS).flat()])
const KINDS: readonly RoutineKind[] = ['corner', 'wide_fk', 'deep_fk', 'shooting_fk']
const PHASES: readonly RoutinePhase[] = ['attack', 'defend']
const SIDES: readonly RoutineSide[] = ['left', 'right']

const idOk = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0 && value.length <= 64
const clamp = (value: number, min: number, max: number): number => Math.max(min, Math.min(max, value))

function isInstructionForGroup(group: RoutineGroup | DefenseGroup, instruction: string): boolean {
  if ((ATTACK_GROUPS as readonly string[]).includes(group)) return (ATTACK_INSTRUCTIONS[group as RoutineGroup] as readonly string[]).includes(instruction)
  return (DEFENSE_INSTRUCTIONS[group as DefenseGroup] as readonly string[] | undefined)?.includes(instruction) ?? false
}

function defaultAerial(index: number): AttackInstruction {
  return index === 0 ? 'near_post_run' : index === 1 ? 'far_post_run' : 'push_up'
}

export function defaultAttackDeployment(kind: RoutineKind): RoutineDeployment {
  const short = kind === 'corner' || kind === 'wide_fk'
  const slots: RoutineSlot[] = [
    { slotId: 'a1', group: 'aerial', instruction: 'near_post_run', candidateIds: [], priority: 1 },
    { slotId: 'a2', group: 'aerial', instruction: 'far_post_run', candidateIds: [], priority: 2 },
    { slotId: 'a3', group: 'aerial', instruction: 'push_up', candidateIds: [], priority: 3 },
    { slotId: 'b1', group: 'finisher', instruction: 'push_up', candidateIds: [], priority: 4 },
    { slotId: 'c1', group: 'creator', instruction: 'central_outlet', candidateIds: [], priority: 5 },
    { slotId: short ? 'c2' : 'c1b', group: 'creator', instruction: short ? 'short_support' : 'near_outlet', candidateIds: [], priority: 6 },
    { slotId: 'd1', group: 'cover', instruction: 'stay_back', candidateIds: [], priority: 7 },
    { slotId: 'd2', group: 'cover', instruction: 'stay_back', candidateIds: [], priority: 8 },
    { slotId: 'd3', group: 'cover', instruction: 'stay_if_needed', fallbackInstruction: 'push_up', candidateIds: [], priority: 9 },
  ]
  return { takerOrder: [], delivery: kind === 'shooting_fk' ? 'shot' : 'auto', target: 'auto', slots }
}

export function defaultDefenseDeployment(kind: RoutineKind): RoutineDeployment {
  const slots: RoutineSlot[] = [
    { slotId: 'z1', group: 'zone', instruction: 'zone_near', candidateIds: [], priority: 1 },
    { slotId: 'z2', group: 'zone', instruction: 'zone_far', candidateIds: [], priority: 2 },
    { slotId: 'z3', group: 'zone', instruction: 'zone_central', candidateIds: [], priority: 3 },
    { slotId: 'z4', group: 'zone', instruction: 'zone_edge', candidateIds: [], priority: 4 },
    { slotId: 'm1', group: 'man', instruction: 'man_mark', candidateIds: [], priority: 5 },
    { slotId: 'm2', group: 'man', instruction: 'man_mark', candidateIds: [], priority: 6 },
    { slotId: 'p1', group: 'post', instruction: 'post_near', candidateIds: [], priority: 7 },
    { slotId: 'p2', group: 'post', instruction: 'post_far', candidateIds: [], priority: 8 },
    { slotId: kind === 'shooting_fk' ? 'w1' : 'c1', group: kind === 'shooting_fk' ? 'wall' : 'counter', instruction: kind === 'shooting_fk' ? 'wall' : 'counter', candidateIds: [], priority: 9 },
  ]
  return { takerOrder: [], delivery: 'auto', target: 'auto', slots }
}

export function createRoutine(kind: RoutineKind, phase: RoutinePhase, name = `${ROUTINE_KIND_LABELS[kind]}${phase === 'defend' ? '防守' : ''}方案`, id = `routine-${kind}-${phase}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`): Routine {
  const template = phase === 'attack' ? defaultAttackDeployment(kind) : defaultDefenseDeployment(kind)
  return {
    id,
    name,
    kind,
    phase,
    sides: {
      left: structuredClone(template),
      right: structuredClone(template),
    },
  }
}

export function defaultSetPieceRoutines(): SetPieceRoutines {
  const routines = [
    ...KINDS.map(kind => createRoutine(kind, 'attack', `${ROUTINE_KIND_LABELS[kind]}方案`, `routine-${kind}-attack`)),
    ...KINDS.map(kind => createRoutine(kind, 'defend', `${ROUTINE_KIND_LABELS[kind]}防守方案`, `routine-${kind}-defend`)),
  ]
  const active: Record<string, string> = {}
  for (const routine of routines) for (const side of SIDES) active[activeKey(routine.kind, routine.phase, side)] = routine.id
  return { version: SET_PIECE_ROUTINES_VERSION, routines, active, penalties: { shootoutOrder: [] } }
}

export function activeKey(kind: RoutineKind, phase: RoutinePhase, side: RoutineSide): string {
  return `${kind}:${phase}:${side}`
}

export function cloneSetPieceRoutines(routines: SetPieceRoutines): SetPieceRoutines {
  return structuredClone(routines)
}

/* ---------- 迁移 ---------- */

/** 只生成新草稿；旧 plan 和旧回放保持原样。重复运行输出不变。 */
export function migrateSetPiecePlan(plan: import('./pes/set-piece-plan.ts').SetPiecePlan | undefined): SetPieceRoutines {
  const next = defaultSetPieceRoutines()
  if (!plan) return next
  const corner = next.routines.find(routine => routine.kind === 'corner')!
  if (plan.corners) {
    for (const side of SIDES) {
      const deployment = corner.sides[side]
      if (plan.corners.takerId) deployment.takerOrder = [plan.corners.takerId]
      if (plan.corners.delivery === 'near_post') deployment.target = 'near'
      else if (plan.corners.delivery === 'far_post') deployment.target = 'far'
      else if (plan.corners.delivery === 'penalty_spot') deployment.target = 'central'
      else if (plan.corners.delivery === 'short') deployment.delivery = 'short'
    }
  }
  if (plan.freeKicks) {
    for (const kind of ['wide_fk', 'deep_fk', 'shooting_fk'] as const) {
      const routine = next.routines.find(item => item.kind === kind)!
      for (const side of SIDES) {
        const deployment = routine.sides[side]
        if (plan.freeKicks.directTakerId) deployment.takerOrder = [plan.freeKicks.directTakerId]
        if (plan.freeKicks.deliveryTakerId && !deployment.takerOrder.includes(plan.freeKicks.deliveryTakerId)) deployment.takerOrder.push(plan.freeKicks.deliveryTakerId)
        if (plan.freeKicks.crossTarget === 'near_post') deployment.target = 'near'
        else if (plan.freeKicks.crossTarget === 'far_post') deployment.target = 'far'
        else if (plan.freeKicks.crossTarget === 'penalty_spot') deployment.target = 'central'
        if (plan.freeKicks.preference === 'shoot') deployment.delivery = 'shot'
        else if (plan.freeKicks.preference === 'pass') deployment.delivery = 'short'
      }
    }
  }
  if (plan.penalties) next.penalties = structuredClone(plan.penalties)
  return next
}

export function routinesForLineup(lineup: { setPiecePlan?: import('./pes/set-piece-plan.ts').SetPiecePlan; setPieceRoutines?: SetPieceRoutines }): SetPieceRoutines {
  return lineup.setPieceRoutines?.version === SET_PIECE_ROUTINES_VERSION
    ? lineup.setPieceRoutines
    : migrateSetPiecePlan(lineup.setPiecePlan)
}

export function ensureSetPieceRoutines(lineup: { setPiecePlan?: import('./pes/set-piece-plan.ts').SetPiecePlan; setPieceRoutines?: SetPieceRoutines }): boolean {
  if (lineup.setPieceRoutines?.version === SET_PIECE_ROUTINES_VERSION) return false
  lineup.setPieceRoutines = migrateSetPiecePlan(lineup.setPiecePlan)
  return true
}

/* ---------- 清洗 ---------- */

function sanitizeDeployment(raw: unknown, phase: RoutinePhase): RoutineDeployment | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const value = raw as Record<string, unknown>
  const delivery = ['auto', 'inswing', 'outswing', 'short', 'shot'].includes(String(value.delivery)) ? value.delivery as RoutineDeployment['delivery'] : 'auto'
  const target = ['auto', 'near', 'far', 'central'].includes(String(value.target)) ? value.target as RoutineDeployment['target'] : 'auto'
  const takerOrder = Array.isArray(value.takerOrder)
    ? [...new Set(value.takerOrder.filter(idOk))].slice(0, MAX_ROUTINE_CANDIDATES)
    : []
  const slots: RoutineSlot[] = []
  if (Array.isArray(value.slots)) {
    for (const entry of value.slots.slice(0, MAX_ROUTINE_SLOTS)) {
      if (!entry || typeof entry !== 'object') continue
      const slot = entry as Record<string, unknown>
      const group = String(slot.group)
      const instruction = String(slot.instruction)
      if (!ALL_GROUPS.has(group) || !INSTRUCTIONS.has(instruction) || !isInstructionForGroup(group as RoutineGroup | DefenseGroup, instruction)) continue
      if ((ATTACK_GROUPS as readonly string[]).includes(group) !== (phase === 'attack')) continue
      const slotId = idOk(slot.slotId) ? slot.slotId : `slot-${slots.length + 1}`
      if (slots.some(item => item.slotId === slotId)) continue
      const fallback = slot.fallbackInstruction === undefined ? undefined
        : INSTRUCTIONS.has(String(slot.fallbackInstruction)) && isInstructionForGroup(group as RoutineGroup | DefenseGroup, String(slot.fallbackInstruction))
          ? slot.fallbackInstruction as RoutineInstruction : undefined
      const candidateIds = Array.isArray(slot.candidateIds)
        ? [...new Set(slot.candidateIds.filter(idOk))].slice(0, MAX_ROUTINE_CANDIDATES)
        : []
      const priority = Number.isSafeInteger(slot.priority) ? Number(slot.priority) : slots.length + 1
      slots.push({ slotId, group: group as RoutineGroup | DefenseGroup, instruction: instruction as RoutineInstruction, ...(fallback ? { fallbackInstruction: fallback } : {}), candidateIds, priority })
    }
  }
  return { takerOrder, delivery, target, slots }
}

export function sanitizeSetPieceRoutines(raw: unknown): SetPieceRoutines | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const value = raw as Record<string, unknown>
  if (value.version !== SET_PIECE_ROUTINES_VERSION) return undefined
  const routines: Routine[] = []
  const seen = new Set<string>()
  for (const entry of Array.isArray(value.routines) ? value.routines.slice(0, 40) : []) {
    if (!entry || typeof entry !== 'object') continue
    const item = entry as Record<string, unknown>
    const kind = String(item.kind)
    const phase = String(item.phase)
    if (!KINDS.includes(kind as RoutineKind) || !PHASES.includes(phase as RoutinePhase) || !idOk(item.id) || seen.has(item.id)) continue
    const sidesRaw = item.sides && typeof item.sides === 'object' ? item.sides as Record<string, unknown> : {}
    const left = sanitizeDeployment(sidesRaw.left, phase as RoutinePhase)
    const right = sanitizeDeployment(sidesRaw.right, phase as RoutinePhase)
    if (!left || !right) continue
    if (routines.filter(routine => routine.kind === kind && routine.phase === phase).length >= MAX_ROUTINES_PER_CONTEXT) continue
    const name = String(item.name ?? '').trim().slice(0, MAX_ROUTINE_NAME) || `${ROUTINE_KIND_LABELS[kind as RoutineKind]}方案`
    routines.push({ id: item.id, name, kind: kind as RoutineKind, phase: phase as RoutinePhase, sides: { left, right } })
    seen.add(item.id)
  }
  if (!routines.length) return undefined
  const active: Record<string, string> = {}
  const activeRaw = value.active && typeof value.active === 'object' ? value.active as Record<string, unknown> : {}
  for (const routine of routines) for (const side of SIDES) {
    const key = activeKey(routine.kind, routine.phase, side)
    const selected = String(activeRaw[key] ?? '')
    if (seen.has(selected) && routines.some(other => other.id === selected && other.kind === routine.kind && other.phase === routine.phase)) active[key] = selected
    else if (!active[key]) active[key] = routine.id
  }
  const penalties = value.penalties as PenaltyPlan | undefined
  return {
    version: SET_PIECE_ROUTINES_VERSION,
    routines,
    active,
    ...(penalties && typeof penalties === 'object' ? { penalties: structuredClone(penalties) } : {}),
  }
}

/* ---------- 解析器 ---------- */

export type RoutineMetrics = { aerial: number; finisher: number; creator: number; cover: number }
export type RoutineCandidate = { id: string; name?: string; goalkeeper?: boolean; metrics: RoutineMetrics }

export type ResolvedRoutineSlot = {
  slotId: string
  group: RoutineGroup | DefenseGroup
  playerId: string
  instruction: RoutineInstruction
  fallbackApplied: boolean
  anchor: { x: number; y: number }
  path: 'run' | 'hold' | 'support' | 'cover'
}

export type ResolvedRoutine = {
  routineId: string
  side: RoutineSide
  kind: RoutineKind
  phase: RoutinePhase
  takerId?: string
  delivery: RoutineDeployment['delivery']
  target: RoutineDeployment['target']
  assignments: ResolvedRoutineSlot[]
  shortReceiverId?: string
  coverCount: number
  reasons: string[]
}

export type RoutineContext = {
  side: RoutineSide
  /** Opponents kept forward for a counter; used by 必要时留守. */
  opponentCounterCount?: number
  autoTakerId?: string
  /** 0–1, default 1; UI preview and engines can pass actual availability. */
  shortReceiverAvailable?: boolean
}

export function metricsForPlayer(player: { attrs: Attributes }): RoutineMetrics {
  const a = player.attrs
  return {
    aerial: a.heading * 0.42 + a.strength * 0.28 + a.offBall * 0.18 + a.anticipation * 0.12,
    finisher: a.shooting * 0.42 + a.anticipation * 0.22 + a.offBall * 0.2 + a.composure * 0.16,
    creator: a.firstTouch * 0.32 + a.passing * 0.3 + a.vision * 0.24 + a.anticipation * 0.14,
    cover: a.speed * 0.3 + a.acceleration * 0.24 + a.tackling * 0.26 + a.defPos * 0.2,
  }
}

export function metricsForPhysicalPlayer(player: { ab?: object; familiarity?: number }): RoutineMetrics {
  const ab = (player.ab ?? {}) as Record<string, number>
  const get = (key: string): number => {
    const value = ab[key]
    return typeof value === 'number' && Number.isFinite(value) ? clamp(value * 100, 0, 100) : 50
  }
  return {
    aerial: get('air') * 0.5 + get('strength') * 0.3 + get('control') * 0.2,
    finisher: get('shooting') * 0.45 + get('control') * 0.25 + get('composure') * 0.3,
    creator: get('passing') * 0.5 + get('control') * 0.3 + get('positioning') * 0.2,
    cover: get('pace') * 0.35 + get('accel') * 0.25 + get('tackling') * 0.4,
  }
}

function bestCandidate(candidates: readonly RoutineCandidate[], group: RoutineGroup | DefenseGroup, used: Set<string>, prefer: readonly string[] = []): RoutineCandidate | undefined {
  for (const id of prefer) {
    const found = candidates.find(candidate => candidate.id === id && !candidate.goalkeeper && !used.has(candidate.id))
    if (found) return found
  }
  const metric = group === 'aerial' ? 'aerial' : group === 'finisher' ? 'finisher' : group === 'creator' ? 'creator' : group === 'cover' || group === 'counter' ? 'cover' : group === 'zone' || group === 'man' || group === 'post' || group === 'wall' || group === 'outlet' ? 'aerial' : 'cover'
  return [...candidates]
    .filter(candidate => !candidate.goalkeeper && !used.has(candidate.id))
    .sort((a, b) => b.metrics[metric] - a.metrics[metric] || a.id.localeCompare(b.id))[0]
}

function anchorFor(instruction: RoutineInstruction, side: RoutineSide, fallbackApplied: boolean): { anchor: { x: number; y: number }; path: 'run' | 'hold' | 'support' | 'cover' } {
  const near = side === 'left' ? 0.4 : 0.6
  const far = 1 - near
  switch (instruction) {
    case 'near_post_run': return { anchor: { x: 0.93, y: near }, path: 'run' }
    case 'far_post_run': return { anchor: { x: 0.9, y: far }, path: 'run' }
    case 'edge_run': return { anchor: { x: 0.78, y: 0.5 }, path: 'run' }
    case 'near_post_hold': return { anchor: { x: 0.92, y: near }, path: 'hold' }
    case 'far_post_hold': return { anchor: { x: 0.9, y: far }, path: 'hold' }
    case 'keeper_screen': return { anchor: { x: 0.95, y: 0.5 }, path: 'hold' }
    case 'central_outlet': return { anchor: { x: 0.72, y: 0.5 }, path: 'support' }
    case 'near_outlet': return { anchor: { x: 0.75, y: near }, path: 'support' }
    case 'far_outlet': return { anchor: { x: 0.75, y: far }, path: 'support' }
    case 'short_support': return { anchor: { x: 0.82, y: side === 'left' ? 0.12 : 0.88 }, path: 'support' }
    case 'stay_back': return { anchor: { x: 0.34, y: 0.5 }, path: 'cover' }
    case 'stay_if_needed': return fallbackApplied ? { anchor: { x: 0.84, y: 0.5 }, path: 'run' } : { anchor: { x: 0.34, y: 0.5 }, path: 'cover' }
    case 'cover_outlet': return { anchor: { x: 0.58, y: 0.5 }, path: 'cover' }
    case 'push_up': return { anchor: { x: 0.84, y: 0.5 }, path: 'run' }
    case 'zone_near': return { anchor: { x: 0.08, y: near }, path: 'hold' }
    case 'zone_far': return { anchor: { x: 0.1, y: far }, path: 'hold' }
    case 'zone_central': return { anchor: { x: 0.12, y: 0.5 }, path: 'hold' }
    case 'zone_edge': return { anchor: { x: 0.25, y: 0.5 }, path: 'hold' }
    case 'man_mark': return { anchor: { x: 0.12, y: 0.5 }, path: 'hold' }
    case 'post_near': return { anchor: { x: 0.03, y: near }, path: 'hold' }
    case 'post_far': return { anchor: { x: 0.03, y: far }, path: 'hold' }
    case 'wall': return { anchor: { x: 0.2, y: 0.5 }, path: 'hold' }
    case 'outlet': return { anchor: { x: 0.32, y: 0.5 }, path: 'support' }
    case 'counter': return { anchor: { x: 0.72, y: 0.5 }, path: 'cover' }
  }
}

export function resolveSetPieceDeployment(
  routine: Routine,
  candidates: readonly RoutineCandidate[],
  context: RoutineContext,
): ResolvedRoutine {
  const deployment = routine.sides[context.side]
  const reasons: string[] = []
  const used = new Set<string>()
  const taker = routine.phase === 'attack'
    ? deployment.takerOrder.map(id => candidates.find(candidate => candidate.id === id && !candidate.goalkeeper)).find(Boolean)
      ?? (context.autoTakerId ? candidates.find(candidate => candidate.id === context.autoTakerId && !candidate.goalkeeper) : undefined)
      ?? bestCandidate(candidates, 'creator', used)
    : undefined
  if (taker) used.add(taker.id)
  else if (routine.phase === 'attack') reasons.push('没有可用的主罚人')
  const short = routine.phase === 'attack' && deployment.delivery === 'short'
  if (short && !deployment.slots.some(slot => slot.instruction === 'short_support')) reasons.push('短传缺少接应职责，已回退自动传中')
  const requiredCover = Math.max(1, (context.opponentCounterCount ?? 0) + 1)
  let coverAssigned = 0
  const assignments: ResolvedRoutineSlot[] = []
  const slots = [...deployment.slots].sort((a, b) => a.priority - b.priority || a.slotId.localeCompare(b.slotId))
  for (const slot of slots) {
    const candidate = bestCandidate(candidates, slot.group, used, slot.candidateIds)
    if (!candidate) {
      reasons.push(`${slot.slotId} 没有可用球员`)
      continue
    }
    used.add(candidate.id)
    let instruction = slot.instruction
    let fallbackApplied = false
    if (routine.phase === 'attack' && instruction === 'stay_if_needed' && slot.group === 'cover') {
      if (coverAssigned < requiredCover) coverAssigned++
      else if (slot.fallbackInstruction) {
        instruction = slot.fallbackInstruction
        fallbackApplied = true
      }
    } else if (routine.phase === 'attack' && (instruction === 'stay_back' || instruction === 'counter')) {
      if (coverAssigned < requiredCover) coverAssigned++
    }
    const { anchor, path } = anchorFor(instruction, context.side, fallbackApplied)
    assignments.push({ slotId: slot.slotId, group: slot.group, playerId: candidate.id, instruction, fallbackApplied, anchor, path })
  }
  if (routine.phase === 'attack' && coverAssigned < requiredCover) reasons.push(`留守人数不足：需要 ${requiredCover}，实际 ${coverAssigned}`)
  const shortReceiver = short ? assignments.find(item => item.instruction === 'short_support')?.playerId : undefined
  if (short && !shortReceiver) reasons.push('短传接应未分配到球员')
  return {
    routineId: routine.id,
    side: context.side,
    kind: routine.kind,
    phase: routine.phase,
    ...(taker ? { takerId: taker.id } : {}),
    delivery: short && !shortReceiver ? 'auto' : deployment.delivery,
    target: deployment.target,
    assignments,
    ...(shortReceiver ? { shortReceiverId: shortReceiver } : {}),
    coverCount: coverAssigned,
    reasons,
  }
}

/** Pick an active routine for a context, falling back to any routine of the same kind/phase. */
export function activeRoutineFor(
  routines: SetPieceRoutines | undefined,
  kind: RoutineKind,
  phase: RoutinePhase,
  side: RoutineSide,
): Routine | undefined {
  if (!routines) return undefined
  const id = routines.active[activeKey(kind, phase, side)]
  return routines.routines.find(routine => routine.id === id && routine.kind === kind && routine.phase === phase)
    ?? routines.routines.find(routine => routine.kind === kind && routine.phase === phase)
}

/** Classify a free kick by the same distance/lateral thresholds used by both engines. */
export function freeKickKindFor(distanceToGoal: number, lateral: number, v2: boolean): RoutineKind {
  if (distanceToGoal < (v2 ? 29 : 35) && lateral < 22) return 'shooting_fk'
  if (distanceToGoal < 50) return 'wide_fk'
  return 'deep_fk'
}

export function routineSummary(routine: Routine): string {
  const total = (side: RoutineSide) => routine.sides[side].slots.length
  return `${ROUTINE_KIND_LABELS[routine.kind]} · 左 ${total('left')} 人 / 右 ${total('right')} 人`
}
