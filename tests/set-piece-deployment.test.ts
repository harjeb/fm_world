import { describe, expect, it } from 'vitest'
import { decodeTraceChunk, recordPesTrace, TRACE_MAX_SLOTS } from '../src/game/pes/trace.ts'
import { createInitialGame } from '../src/game/state.ts'
import { MatchEngine } from '../src/game/match/engine.ts'
import { isPesState, PesEngine } from '../src/game/pes/engine.ts'
import { teamInputFromLineup } from '../src/game/match/setup.ts'
import { defaultSetPieceRoutines, type RoutineKind } from '../src/game/set-piece-routines.ts'
import type { Lineup } from '../src/game/types.ts'
import { setSlotPosition } from '../src/game/squad.ts'
import { FORMATIONS } from '../src/game/data/formations.ts'
import { cloneInstructions, STYLES_REV3 } from '../src/game/pes/tactics.ts'

function lineupWithRoutine(seed: number, kind: RoutineKind, mutate: (routines: ReturnType<typeof defaultSetPieceRoutines>, game: ReturnType<typeof createInitialGame>) => void): { lineup: Lineup; game: ReturnType<typeof createInitialGame> } {
  const game = createInitialGame(seed)
  const routines = defaultSetPieceRoutines()
  mutate(routines, game)
  return { game, lineup: { ...game.lineup, setPieceRoutines: routines } }
}

const oldInternals = (engine: MatchEngine) => engine as unknown as {
  beginSetPieceAction(sp: { type: string; teamSide: string; x: number; y: number }): void
}

const pesInternals = (engine: PesEngine) => engine.game.match as unknown as {
  setRestart(type: string, pos: { x: number; y: number }, team: unknown): void
}

describe('set-piece deployment reaches both engines', () => {
  it('passes custom formation positions and team instructions into the physical engine', () => {
    const game = createInitialGame(608)
    const lineup = structuredClone(game.lineup)
    lineup.tacticalInstructions = cloneInstructions(STYLES_REV3.blank.instructions)
    lineup.tacticalInstructions.defense.line = 'high'
    const slot = FORMATIONS[lineup.formationId].slots.find(s => s.position !== 'GK')!
    const point = { x: slot.x + .02, y: slot.y }
    setSlotPosition(lineup, slot.id, point, game.roster)
    const home = teamInputFromLineup(game.roster, lineup, { id: 'p', name: 'P', color: '#fff', accent: '#000' })
    const engine = new PesEngine({ seed: 24, home, away: structuredClone(home), knockout: false })
    const playerId = lineup.starters.find(s => s.slotId === slot.id)!.playerId
    const physical = engine.game.match.teams[0].players.find(p => p.ref === `home:${playerId}`)!
    expect(physical.hn.x).toBeCloseTo(point.x)
    expect(physical.hn.y).toBeCloseTo(point.y)
    expect(engine.game.match.teams[0].tactics.instructions).toEqual(lineup.tacticalInstructions)
  })

  for (const type of ['corner', 'fk'] as const) for (const dir of [1, -1] as const) for (const side of [-1, 1]) {
    it(`moves players toward configured ${type} attack/defense anchors, direction ${dir}, side ${side}`, () => {
      const game = createInitialGame(609)
      const lineup = { ...game.lineup, setPieceRoutines: defaultSetPieceRoutines() }
      const home = teamInputFromLineup(game.roster, lineup, { id: 'p', name: 'P', color: '#fff', accent: '#000' })
      const engine = new PesEngine({ seed: 25, home, away: structuredClone(home), knockout: false })
      const m = engine.game.match
      m.teams[0].dir = dir
      m.teams[1].dir = dir === 1 ? -1 : 1
      pesInternals(engine).setRestart(type, { x: dir * (m.spec.HL - (type === 'corner' ? 1 : 25)), y: dir * side * (m.spec.HW - 1) }, m.teams[0])
      const r = m.restart!
      expect(r.resolvedAttack?.assignments.length).toBeGreaterThan(0)
      expect(r.resolvedDefense?.assignments.length).toBeGreaterThan(0)
      for (const p of m.players) p.decideT = 0
      engine.game.step()
      expect(m.phase).toBe('restart')
      for (const [team, preview] of [[m.teams[0], r.resolvedAttack!], [m.teams[1], r.resolvedDefense!]] as const) {
        for (const assignment of preview.assignments) {
          const p = team.players.find(p => p.ref.endsWith(`:${assignment.playerId}`))!
          expect(p.target.x).toBeCloseTo((assignment.anchor.x - .5) * m.spec.L * team.dir)
          expect(p.target.y).toBeCloseTo((assignment.anchor.y - .5) * m.spec.W * dir)
        }
      }
    })
  }

  for (const [kind, depth, lateral, dir] of [
    ['corner', 1, -0.97, 1], ['wide_fk', 25, 0.8, -1],
    ['shooting_fk', 20, -0.12, -1], ['deep_fk', 60, 0.3, 1],
  ] as const) {
    it(`shows both sides in position in the last frozen ${kind} replay frame`, () => {
      const game = createInitialGame(609)
      const lineup = { ...game.lineup, setPieceRoutines: defaultSetPieceRoutines() }
      const home = teamInputFromLineup(game.roster, lineup, { id: 'p', name: 'P', color: '#fff', accent: '#000' })
      const engine = new PesEngine({ seed: 25, home, away: structuredClone(home), knockout: false, durationSeconds: 900 })
      const m = engine.game.match
      m.half = engine.state.half = 2
      m.time = engine.state.clock = 898
      const attack = m.teams[dir === 1 ? 0 : 1]
      pesInternals(engine).setRestart(kind === 'corner' ? 'corner' : 'fk', { x: dir * (m.spec.HL - depth), y: dir * lateral * m.spec.HW }, attack)
      const r = m.restart!
      expect(r.resolvedAttack?.kind).toBe(kind)
      expect(r.resolvedDefense?.kind).toBe(kind)
      const singleRunner = kind === 'shooting_fk' || kind === 'wide_fk'
      if (singleRunner) m.players[r.taker].pos = { x: r.x, y: r.y }
      const spots = [r.resolvedAttack!, r.resolvedDefense!].flatMap(plan => {
        const team = plan.phase === 'attack' ? attack : m.other(attack)
        return plan.assignments.map(a => {
          const p = team.players.find(q => q.ref.endsWith(`:${a.playerId}`))!
          const x = (a.anchor.x - 0.5) * m.spec.L * team.dir
          const y = (a.anchor.y - 0.5) * m.spec.W * dir
          if (singleRunner) {
            p.pos = { x, y }
            p.vel = { x: 0, y: 0 }
            p.decideT = 0
          }
          return { p, x, y }
        })
      })
      // A single trailing runner must not be ignored even if the taker is ready.
      if (singleRunner) spots[0].p.pos.x -= dir * 18
      const trace = recordPesTrace(engine, 'deployment')
      const frames = decodeTraceChunk(trace.rawChunks[0])
      const release = frames.flags.findIndex(flags => !(flags & 8))
      expect(release).toBeGreaterThan(1)
      expect(frames.times[release - 1]).toBe(898)
      for (const { p, x, y } of spots) {
        const offset = (release - 1) * TRACE_MAX_SLOTS + p.ti * 11 + p.slot
        expect(Math.hypot(frames.px[offset] - x, frames.py[offset] - y)).toBeLessThan(3.5)
      }
    })
  }

  it('bounds the setup wait and preserves immediate kicks in legacy snapshots', () => {
    const { game, lineup } = lineupWithRoutine(609, 'corner', () => {})
    const home = teamInputFromLineup(game.roster, lineup, { id: 'p', name: 'P', color: '#fff', accent: '#000' })
    const engine = new PesEngine({ seed: 25, home, away: structuredClone(home), knockout: false })
    const m = engine.game.match
    pesInternals(engine).setRestart('corner', { x: m.spec.HL - 1, y: m.spec.HW - 1 }, m.teams[0])
    const r = m.restart!
    m.players[r.taker].pos = { x: r.x, y: r.y }
    const snapshot = engine.serialize()
    if (!isPesState(snapshot)) throw new Error('Missing PES snapshot')
    delete snapshot.pes.snapshot.rules.setPieceSetupTime
    const legacy = PesEngine.restore(snapshot)
    legacy.game.step()
    expect(legacy.game.match.restart).toBeNull()
    engine.game.step()
    expect(m.restart).toBe(r)
    r.t = 20
    engine.game.step()
    expect(m.restart).toBeNull()
  })

  it('uses the v2 taker order and target in the abstract engine', () => {
    const { game, lineup } = lineupWithRoutine(601, 'corner', (routines, game) => {
      const routine = routines.routines.find(item => item.kind === 'corner')!
      routine.sides.left.takerOrder = [game.lineup.starters[4].playerId]
      routine.sides.left.target = 'far'
      routine.sides.left.slots[0].candidateIds = [game.lineup.starters[2].playerId]
    })
    const home = teamInputFromLineup(game.roster, lineup, { id: 'p', name: 'P', color: '#fff', accent: '#000' })
    const engine = new MatchEngine({ seed: 17, home, away: structuredClone(home), knockout: false, offside: true })
    expect(engine.getTeam('home').setPieceRoutines?.version).toBe(2)
    oldInternals(engine).beginSetPieceAction({ type: 'corner', teamSide: 'home', x: 34, y: 2 })
    const action = engine.state.action!
    expect(action.actorId).toBe(`home:${game.lineup.starters[4].playerId}`)
    const assignedTarget = action.targets![`home:${game.lineup.starters[2].playerId}`]
    expect(assignedTarget).toBeTruthy()
    expect(action.choice!.point.y).toBeGreaterThan(34)
  })

  it('applies an independent defensive routine to the defending team anchors', () => {
    const { game, lineup } = lineupWithRoutine(604, 'corner', (routines, game) => {
      const defense = routines.routines.find(item => item.kind === 'corner' && item.phase === 'defend')!
      defense.sides.left.slots[0].candidateIds = [game.lineup.starters[3].playerId]
    })
    const home = teamInputFromLineup(game.roster, lineup, { id: 'p', name: 'P', color: '#fff', accent: '#000' })
    const engine = new MatchEngine({ seed: 20, home, away: structuredClone(home), knockout: false, offside: true })
    oldInternals(engine).beginSetPieceAction({ type: 'corner', teamSide: 'home', x: 34, y: 2 })
    const target = engine.state.action!.targets![`away:${game.lineup.starters[3].playerId}`]
    expect(target).toBeTruthy()
    // 客队防守时自己的球门在 x=PITCH_LENGTH，zone_near 的 0.08 纵深应换算到靠该侧门线。
    expect(target!.x).toBeGreaterThan(80)
  })

  it('keeps the old plan path when no v2 routines are stored', () => {
    const game = createInitialGame(602)
    const home = teamInputFromLineup(game.roster, game.lineup, { id: 'p', name: 'P', color: '#fff', accent: '#000' })
    expect(home.setPieceRoutines).toBeUndefined()
    const engine = new MatchEngine({ seed: 18, home, away: structuredClone(home), knockout: false, offside: true })
    expect(engine.getTeam('home').setPieceRoutines).toBeUndefined()
  })

  it('selects the v2 taker at a PES restart and survives serialization', () => {
    const { game, lineup } = lineupWithRoutine(603, 'corner', (routines, game) => {
      const routine = routines.routines.find(item => item.kind === 'corner')!
      routine.sides.left.takerOrder = [game.lineup.starters[5].playerId]
      routine.sides.right.takerOrder = [game.lineup.starters[5].playerId]
    })
    const home = teamInputFromLineup(game.roster, lineup, { id: 'p', name: 'P', color: '#fff', accent: '#000' })
    const engine = new PesEngine({ seed: 19, home, away: structuredClone(home), knockout: false, durationSeconds: 900 })
    pesInternals(engine).setRestart('corner', { x: -52, y: 33 }, engine.game.match.teams[0])
    const taker = engine.game.match.restart?.taker
    expect(taker).toBeGreaterThanOrEqual(0)
    expect(engine.game.match.players[taker!].ref).toBe(`home:${game.lineup.starters[5].playerId}`)
    const restored = PesEngine.restore(engine.serialize())
    expect(restored.game.match.teams[0].setPieceRoutines?.version).toBe(2)
    expect(restored.game.match.teams[0].setPieceRoutines?.routines[0].sides.left.takerOrder).toEqual([game.lineup.starters[5].playerId])
  })
})
