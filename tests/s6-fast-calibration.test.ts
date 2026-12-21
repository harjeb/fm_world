import { describe, expect, it } from 'vitest'
import { MatchEngine } from '../src/game/match/engine.ts'
import { SettlementKernel } from '../src/game/match/resolution.ts'
import { createFastEngine, runFast, toMatchRow } from '../scripts/s6-balance/core.ts'
import { buildFixture } from '../scripts/s6-balance/fixtures.ts'
import { probeFlow } from '../scripts/s6-balance/flow-probe.ts'
import { dualEngineDeltas } from '../scripts/s6-balance/stats.ts'
import { scenarioById, seedFor, specFor } from '../scripts/s6-engine-balance.ts'

const fixture = buildFixture(specFor(scenarioById('mirror65'), 0))

function uncalibratedFast(f = fixture, seed = 15): MatchEngine {
  return new MatchEngine({
    seed,
    home: structuredClone(f.home),
    away: structuredClone(f.away),
    knockout: false,
    durationSeconds: 900,
    offside: true,
    recordPlayback: false,
    rulesVersion: 2,
    keeperOnTargetXg: true,
    homeAtmosphereScale: 0.5,
    rebalanceV2: false,
    normalShotGoalBase: 0.28,
  })
}

describe('FAST unified flow calibration (R5 default on v2+rebalanceV2)', () => {
  it('enables calibrated flow on rebalanced v2 matches and stays deterministic across resume', () => {
    const engine = createFastEngine(fixture, 1597481303)
    expect(engine['usesCalibratedFlow']).toBe(true)
    expect(uncalibratedFast().usesCalibratedFlow).toBeFalsy()
    for (let i = 0; i < 20; i++) engine.step()
    const restored = MatchEngine.restore(structuredClone(engine.serialize()), false)
    const expected = engine.simulate()
    const actual = restored.simulate()
    expect(actual.finished).toBe(true)
    expect(actual.score).toEqual(expected.score)
    expect(actual.stats).toEqual(expected.stats)
    expect(actual.decisionRng).toEqual(expected.decisionRng)
    expect(actual.resultRng).toEqual(expected.resultRng)
  })

  it('uses distinct club rosters and performs realistic pass circulation on the real lineup', () => {
    const ids = ['world', 'world-04', 'world-08', 'world-12']
    const fixtures = ids.map(id => buildFixture(specFor(scenarioById(id), 0)))
    expect(new Set(fixtures.map(f => f.home.starters.map(p => p.player.name).join('|'))).size).toBe(4)
    let attempts = 0
    let completed = 0
    for (let pair = 1; pair <= 6; pair++) {
      const { stats } = createFastEngine(fixtures[0], seedFor(20261218, 'world', pair)).simulate()
      attempts += stats.home.passes + stats.away.passes
      completed += stats.home.passesCompleted + stats.away.passesCompleted
    }
    expect(attempts / 6).toBeGreaterThan(260)
    expect(attempts / 6).toBeLessThan(420)
    expect(completed / attempts).toBeGreaterThan(0.65)
    expect(completed / attempts).toBeLessThan(0.95)
  })

  it('reduces speculative shot volume and increases pass circulation compared to uncalibrated v2', () => {
    const runBatch = (calibrated: boolean) => {
      let shots = 0
      let passes = 0
      for (let pair = 1; pair <= 4; pair++) {
        const seed = seedFor(20261218, 'mirror65', pair)
        const engine = calibrated ? createFastEngine(fixture, seed) : uncalibratedFast(fixture, seed)
        const state = engine.simulate()
        expect(state.normalShotGoalBase).toBe(0.28)
        expect(state.finished).toBe(true)
        for (const side of [state.stats.home, state.stats.away]) {
          expect(side.shotsOnTarget).toBeLessThanOrEqual(side.shots)
          expect(side.passesCompleted).toBeLessThanOrEqual(side.passes)
          shots += side.shots
          passes += side.passes
        }
      }
      return { shots, passes }
    }
    const base = runBatch(false)
    const calibrated = runBatch(true)
    expect(calibrated.shots).toBeLessThan(base.shots)
    expect(calibrated.passes).toBeGreaterThan(base.passes)
  }, 30000)

  it.each([0, 1] as const)('keeps the goal-kick press outside the box for team %i', side => {
    const engine = createFastEngine(fixture, 15)
    const team = engine.state.teams[side]
    const opp = engine.state.teams[1 - side]
    const keeper = team.players.find(p => p.onPitch && p.position === 'GK')!
    const presser = opp.players.find(p => p.onPitch && p.position === 'ST')!
    const x = (depth: number) => team.side === 'home' ? depth : 100 - depth
    Object.assign(keeper, { x: x(6), y: 32 })
    Object.assign(presser, { x: x(17), y: 32 })
    Object.assign(engine.state.ball, { x: keeper.x, y: keeper.y, ownerId: keeper.id })
    expect(engine['pickPresser'](opp, keeper)).toBe(presser.id)
    engine['moveAll'](team, opp, keeper, {
      kind: 'pass', type: 'short', goalKick: true, point: { x: x(20), y: 24 },
      label: 'goal kick', estimatedP: 0.85, successValue: 0, failureValue: 0, estimatedTime: 4,
    }, 4)
    expect(x(presser.x)).toBeGreaterThan(16)
  })

  it.each([0, 1] as const)('tracks the dribble and covers behind the press for team %i', side => {
    const targets = [false, true].map(calibrated => {
      const engine = calibrated ? createFastEngine(fixture, 15) : uncalibratedFast(fixture, 15)
      const team = engine.state.teams[side]
      const opp = engine.state.teams[1 - side]
      const carrier = team.players.find(p => p.onPitch && p.position === 'ST')!
      const [presser, cover] = opp.players.filter(p => p.onPitch && p.position === 'CB')
      const x = (depth: number) => team.side === 'home' ? depth : 100 - depth
      Object.assign(carrier, { x: x(79), y: 32 })
      Object.assign(engine.state.ball, { x: carrier.x, y: carrier.y, ownerId: carrier.id })
      return [presser, cover].map(player => x(engine['desiredTarget'](player, false, opp, team, carrier, {
        kind: 'dribble', point: { x: x(89), y: 32 },
        label: 'run', estimatedP: 0.7, successValue: 0, failureValue: 0, estimatedTime: 6,
      }, presser.id, new Map()).x))
    })
    expect(targets[1][0]).toBeGreaterThan(targets[0][0])
    expect(targets[1][1]).toBeGreaterThan(targets[0][1])
  })

  it('times the first-time finish against a closing marker and penalizes poor touch', () => {
    function windUp(poorTouch: boolean, gap: number, received = true) {
      const engine = createFastEngine(fixture, 15)
      const [team, opp] = engine.state.teams
      const carrier = team.players.find(p => p.onPitch && p.position === 'ST')!
      team.tactics.tempo = 'fast'
      Object.assign(carrier, { x: 88, y: 32 })
      if (poorTouch) Object.assign(carrier.attrs, { firstTouch: 1, composure: 1 })
      for (const p of opp.players) Object.assign(p, { x: p.position === 'GK' ? 98 : 55, y: 32 })
      const marker = opp.players.find(p => p.onPitch && p.position === 'CB')!
      marker.x = carrier.x - gap
      Object.assign(engine.state.ball, { x: carrier.x, y: carrier.y, ownerId: carrier.id, justReceived: received })
      const chance = engine['kernel'].classifyShotChance(carrier, opp, carrier, {
        header: false, penalty: false, freeKick: false,
      })
      return engine['computeTiming'](team, opp, carrier, {
        kind: 'shoot', point: { x: 100, y: 32 }, chanceType: chance.type,
        label: 'shot', estimatedP: 0.3, successValue: 1, failureValue: 0, estimatedTime: 3,
      })
    }
    const skilledClosing = windUp(false, 8)
    const skilledFar = windUp(false, 20)
    const poorClosing = windUp(true, 8)
    expect(skilledClosing.prep).toBeGreaterThanOrEqual(0.2)
    expect(skilledClosing.prep).toBeLessThan(skilledFar.prep)
    expect(poorClosing.prep).toBeGreaterThan(skilledClosing.prep)
  })

  it('keeps some tracking against a superior first touch without erasing the advantage', () => {
    const engine = createFastEngine(buildFixture(specFor(scenarioById('gap-0.70'), 0)), 15)
    const [strong, weak] = engine.state.teams
    const forward = strong.players.find(p => p.onPitch && p.position === 'ST')!
    const marker = weak.players.find(p => p.onPitch && p.position === 'CB')!
    const tracking = engine['readRun'](marker, forward)
    expect(tracking).toBeGreaterThan(0.2)
    expect(tracking).toBeLessThan(engine['readRun'](forward, marker))
  })

  it('restores probe hooks and leaves results unchanged', () => {
    const original = SettlementKernel.prototype.shotSettlement
    const { state, flow } = probeFlow(fixture, 761, 'fast')
    expect(SettlementKernel.prototype.shotSettlement).toBe(original)
    expect(flow.shots).toEqual(state.stats.home.shots + state.stats.away.shots)
    expect(flow.possessions).toBeGreaterThan(0)
    expect(state.stats).toEqual(runFast(fixture, 761).state.stats)
  })

  it('counts complete seed pairs, not individual legs or unsampled scenarios', () => {
    const row = toMatchRow('mirror65', 0, 0, runFast(fixture, 42))
    const rows = [0, 1].flatMap(pair => ([0, 1] as const).flatMap(leg =>
      (['fast', 'pes'] as const).map(engine => ({
        ...row, pair, seed: 42 + pair, leg, engine,
        score: { home: engine === 'pes' ? 2 * leg + pair : 0, away: 0 },
      }))))
    const deltas = dualEngineDeltas(rows, ['mirror65', 'world'], 'seed')
    expect(deltas.some(d => d.scenario === 'world')).toBe(false)
    expect(deltas.find(d => d.metric === 'totalGoals')).toMatchObject({ n: 2, delta: 1.5, p: null })
    expect(deltas.find(d => d.metric === 'teamAWinPct')).toMatchObject({ n: 2, delta: 25 })
    expect(dualEngineDeltas(rows.slice(0, 4), ['mirror65'], 'seed').some(d => d.withinTolerance)).toBe(false)
    expect(dualEngineDeltas(rows.slice(0, 3), ['mirror65'], 'seed')).toEqual([])
  })
})
