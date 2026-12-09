import { describe, expect, it } from 'vitest'
import {
  MAX_ROUTINES_PER_CONTEXT,
  SET_PIECE_ROUTINES_VERSION,
  activeKey,
  activeRoutineFor,
  createRoutine,
  defaultSetPieceRoutines,
  ensureSetPieceRoutines,
  migrateSetPiecePlan,
  resolveSetPieceDeployment,
  routinesForLineup,
  sanitizeSetPieceRoutines,
  type RoutineCandidate,
  type RoutineKind,
} from '../src/game/set-piece-routines.ts'

function candidates(count = 11): RoutineCandidate[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `p${index + 1}`,
    name: `P${index + 1}`,
    metrics: {
      aerial: 90 - index * 2,
      finisher: 80 - index,
      creator: 70 - index,
      cover: 60 + index,
    },
  }))
}

describe('set-piece routines schema and migration', () => {
  it('creates one safe active routine per attack context and keeps sides independent', () => {
    const routines = defaultSetPieceRoutines()
    expect(routines.version).toBe(SET_PIECE_ROUTINES_VERSION)
    expect(routines.routines).toHaveLength(8)
    for (const kind of ['corner', 'wide_fk', 'deep_fk', 'shooting_fk'] as const) {
      const routine = activeRoutineFor(routines, kind, 'attack', 'left')!
      expect(routine).toBeTruthy()
      expect(routine.sides.left).not.toBe(routine.sides.right)
      expect(routine.sides.left.slots).toHaveLength(9)
      expect(routines.active[activeKey(kind, 'attack', 'left')]).toBe(routine.id)
    }
    const corner = activeRoutineFor(routines, 'corner', 'attack', 'left')!
    const defense = activeRoutineFor(routines, 'corner', 'defend', 'left')!
    expect(defense.phase).toBe('defend')
    expect(corner.sides.left.slots.filter(slot => slot.group === 'finisher')).toHaveLength(1)
    expect(corner.sides.left.slots.filter(slot => slot.group === 'creator')).toHaveLength(2)
    expect(corner.sides.left.slots.filter(slot => slot.group === 'cover')).toHaveLength(3)
  })

  it('migrates the old plan once and keeps old takers and delivery semantics', () => {
    const old = {
      corners: { takerId: 'p3', delivery: 'near_post' as const },
      freeKicks: { directTakerId: 'p4', deliveryTakerId: 'p5', preference: 'cross' as const, crossTarget: 'far_post' as const },
      penalties: { takerId: 'p6', shootoutOrder: ['p6', 'p7'] },
    }
    const migrated = migrateSetPiecePlan(old)
    expect(migrated.version).toBe(SET_PIECE_ROUTINES_VERSION)
    const corner = activeRoutineFor(migrated, 'corner', 'attack', 'left')!
    expect(corner.sides.left.takerOrder).toEqual(['p3'])
    expect(corner.sides.left.target).toBe('near')
    const shooting = activeRoutineFor(migrated, 'shooting_fk', 'attack', 'right')!
    expect(shooting.sides.right.takerOrder).toContain('p4')
    expect(shooting.sides.right.target).toBe('far')
    expect(migrated.penalties?.shootoutOrder).toEqual(['p6', 'p7'])
    const lineup: { setPiecePlan?: typeof old; setPieceRoutines?: typeof migrated } = { setPiecePlan: old, setPieceRoutines: migrated }
    expect(ensureSetPieceRoutines(lineup)).toBe(false)
    expect(routinesForLineup(lineup)).toBe(migrated)
    const empty = { setPiecePlan: old }
    expect(ensureSetPieceRoutines(empty)).toBe(true)
    expect(ensureSetPieceRoutines(empty)).toBe(false)
  })

  it('rejects future versions, invalid instructions and over-limit contexts', () => {
    const base = defaultSetPieceRoutines()
    expect(sanitizeSetPieceRoutines({ ...base, version: 3 })).toBeUndefined()
    const broken = structuredClone(base)
    broken.routines[0].sides.left.slots[0].instruction = 'not-an-instruction' as never
    expect(sanitizeSetPieceRoutines(broken)!.routines[0].sides.left.slots).toHaveLength(8)
    const many = structuredClone(base)
    for (let i = 0; i < MAX_ROUTINES_PER_CONTEXT + 3; i++) many.routines.push(createRoutine('corner', 'attack', `方案 ${i}`))
    const sanitized = sanitizeSetPieceRoutines(many)!
    expect(sanitized.routines.filter(routine => routine.kind === 'corner' && routine.phase === 'attack')).toHaveLength(MAX_ROUTINES_PER_CONTEXT)
  })
})

describe('set-piece deployment resolver', () => {
  it('assigns each duty once, excludes the taker and keeps stable ordering', () => {
    const routines = defaultSetPieceRoutines()
    const routine = activeRoutineFor(routines, 'corner', 'attack', 'left')!
    const pool = candidates()
    const preview = resolveSetPieceDeployment(routine, pool, { side: 'left', autoTakerId: 'p1', opponentCounterCount: 1 })
    expect(preview.takerId).toBe('p1')
    const ids = preview.assignments.map(item => item.playerId)
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids).not.toContain(preview.takerId)
    expect(preview.assignments).toHaveLength(9)
    expect(preview.assignments.some(item => item.instruction === 'short_support')).toBe(true)
    const again = resolveSetPieceDeployment(routine, pool, { side: 'left', autoTakerId: 'p1', opponentCounterCount: 1 })
    expect(again.assignments.map(item => item.playerId)).toEqual(ids)
  })

  it('evaluates 必要时留守 before applying the fallback instruction', () => {
    const routine = createRoutine('corner', 'attack')
    const deployment = routine.sides.left
    deployment.takerOrder = ['p1']
    const pool = candidates()
    const safe = resolveSetPieceDeployment(routine, pool, { side: 'left', autoTakerId: 'p1', opponentCounterCount: 0 })
    const fallback = safe.assignments.find(item => item.slotId === 'd3')!
    expect(fallback.fallbackApplied).toBe(true)
    expect(fallback.instruction).toBe('push_up')
    const threatened = resolveSetPieceDeployment(routine, pool, { side: 'left', autoTakerId: 'p1', opponentCounterCount: 5 })
    expect(threatened.assignments.find(item => item.slotId === 'd3')!.fallbackApplied).toBe(false)
    expect(threatened.reasons.some(reason => reason.includes('留守人数不足'))).toBe(true)
  })

  it('falls back from short delivery when no short receiver exists', () => {
    const routine = createRoutine('corner', 'attack')
    const deployment = routine.sides.left
    deployment.delivery = 'short'
    deployment.takerOrder = ['p1']
    deployment.slots = deployment.slots.filter(slot => slot.instruction !== 'short_support')
    const preview = resolveSetPieceDeployment(routine, candidates(), { side: 'left', autoTakerId: 'p1' })
    expect(preview.delivery).toBe('auto')
    expect(preview.reasons.some(reason => reason.includes('短传缺少接应职责'))).toBe(true)
  })

  it('supports explicit candidates first and mirrors only the selected side', () => {
    const routine = createRoutine('wide_fk', 'attack')
    routine.sides.left.slots[0].candidateIds = ['p7', 'p8']
    const preview = resolveSetPieceDeployment(routine, candidates(), { side: 'left', autoTakerId: 'p1' })
    expect(preview.assignments[0].playerId).toBe('p7')
    routine.sides.right = structuredClone(routine.sides.left)
    expect(routine.sides.right.slots[0].candidateIds).toEqual(['p7', 'p8'])
    expect(routine.sides.left.takerOrder).toEqual(routine.sides.right.takerOrder)
  })
})
