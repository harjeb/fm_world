import { describe, expect, it } from 'vitest'
import { createInitialGame } from '../src/game/state.ts'
import { MatchEngine } from '../src/game/match/engine.ts'
import { PesEngine } from '../src/game/pes/engine.ts'
import { teamInputFromLineup } from '../src/game/match/setup.ts'
import { defaultSetPieceRoutines, type RoutineKind } from '../src/game/set-piece-routines.ts'
import type { Lineup } from '../src/game/types.ts'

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
