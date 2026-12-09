import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createInitialGame } from '../src/game/state.ts'
import { ensureSatisfaction } from '../src/game/satisfaction-game.ts'
import { setSatisfactionExecutionEnabled, setSatisfactionVarianceEnabled } from '../src/game/satisfaction-effects.ts'
import { playerFixture, simulateFixture, startLeagueMatch } from '../src/game/season.ts'
import { buildMatchEngineForGame } from '../src/game/match/setup.ts'
import { PesEngine } from '../src/game/pes/engine.ts'
import type { GameState } from '../src/game/types.ts'
import type { MatchState } from '../src/game/match/types.ts'

function lowSatisfactionGame(seed: number): GameState {
  const game = createInitialGame(seed)
  ensureSatisfaction(game)
  for (const state of Object.values(game.satisfaction ?? {})) state.score = 10
  return game
}

function playersOf(state: MatchState) {
  return state.teams.flatMap(team => [...team.players, ...team.bench])
}

beforeAll(() => setSatisfactionExecutionEnabled(true))
afterAll(() => {
  setSatisfactionExecutionEnabled(false)
  setSatisfactionVarianceEnabled(false)
})

describe('satisfaction match snapshot', () => {
  it('freezes the locked effect and does not follow later score changes', () => {
    const game = lowSatisfactionGame(401)
    const targetId = game.lineup.starters[0].playerId
    const started = startLeagueMatch(game)
    expect(started.ok, started.error).toBe(true)
    const state = game.activeMatch!.engineState as MatchState
    const locked = playersOf(state).find(player => player.sourceId === targetId)!
    expect(locked.satisfaction).toBeTruthy()
    expect(locked.satisfaction!.score).toBe(10)
    expect(locked.satisfaction!.executionPenalty).toBeGreaterThan(0)
    game.satisfaction![targetId].score = 90
    expect(locked.satisfaction!.score).toBe(10)
  })

  it('creates no effect snapshot when all players are at or above 55', () => {
    const game = createInitialGame(402)
    ensureSatisfaction(game)
    const started = startLeagueMatch(game)
    expect(started.ok, started.error).toBe(true)
    const state = game.activeMatch!.engineState as MatchState
    expect(playersOf(state).every(player => player.satisfaction === undefined)).toBe(true)
  })

  it('passes the same frozen effects into the legacy auto-simulation engine', () => {
    const game = lowSatisfactionGame(403)
    const targetId = game.lineup.starters[0].playerId
    const started = startLeagueMatch(game)
    expect(started.ok, started.error).toBe(true)
    const context = game.activeMatch!.context
    const ai = game.aiTeams.find(team => team.id === context.opponentId)!
    const engine = buildMatchEngineForGame(game, context, ai, Date.now(), new Set(), 2)
    const locked = playersOf(engine.state).find(player => player.sourceId === targetId)!
    expect(locked.satisfaction).toBeTruthy()
    expect(locked.satisfaction!.score).toBe(10)
  })

  it('reduces the registered pass, shot and dribble execution parameters once', () => {
    const game = lowSatisfactionGame(406)
    const started = startLeagueMatch(game)
    expect(started.ok, started.error).toBe(true)
    const engine = PesEngine.restore(game.activeMatch!.engineState as MatchState)
    const kernel = engine.game.settlement.settlementKernel
    const team = engine.state.teams.find(item => item.players.some(player => player.satisfaction))!
    const opp = engine.state.teams.find(item => item !== team)!
    const carrier = team.players.find(player => player.satisfaction)!
    const mate = team.players.find(player => player !== carrier)!
    const defender = opp.players[1]
    const base = { ...carrier, satisfaction: undefined }
    const target = { x: mate.x + 8, y: mate.y }
    const passWith = kernel.passModel(carrier, mate, 'short', opp, carrier, target, false).p
    const passBase = kernel.passModel(base, mate, 'short', opp, base, target, false).p
    expect(passWith).toBeLessThan(passBase)
    const shotWith = kernel.shotModel(carrier, team, opp, { point: carrier, header: false, penalty: false, freeKick: false }, false).pGoal
    const shotBase = kernel.shotModel(base, team, opp, { point: base, header: false, penalty: false, freeKick: false }, false).pGoal
    expect(shotWith).toBeLessThan(shotBase)
    const dribbleWith = kernel.dribbleModel(carrier, defender, false).p
    const dribbleBase = kernel.dribbleModel(base, defender, false).p
    expect(dribbleWith).toBeLessThan(dribbleBase)
  })

  it('keeps the frozen effect on a substitute entering from the bench', () => {
    const game = lowSatisfactionGame(405)
    const outId = game.lineup.starters[0].playerId
    const inId = game.lineup.bench[0]
    const started = startLeagueMatch(game)
    expect(started.ok, started.error).toBe(true)
    const engine = PesEngine.restore(game.activeMatch!.engineState as MatchState)
    const side = engine.state.teams[0].players.some(player => player.sourceId === outId) ? 'home' : 'away'
    const result = engine.substitute(`${side}:${outId}`, `${side}:${inId}`, side)
    expect(result.ok, result.error).toBe(true)
    const incoming = playersOf(engine.state).find(player => player.sourceId === inId)!
    expect(incoming.satisfaction).toBeTruthy()
    expect(incoming.satisfaction!.score).toBe(10)
  })

  it('replays the same PES input deterministically with effects enabled', () => {
    const first = lowSatisfactionGame(404)
    const second = lowSatisfactionGame(404)
    const recordA = simulateFixture(first, playerFixture(first)!, false)!
    const recordB = simulateFixture(second, playerFixture(second)!, false)!
    expect(recordB.id).toBe(recordA.id)
    expect(recordB.score).toEqual(recordA.score)
    expect(recordB.stats).toEqual(recordA.stats)
    expect(recordB.playerStats).toEqual(recordA.playerStats)
  })
})
