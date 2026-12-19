import { describe, expect, it } from 'vitest'
import { MatchEngine } from '../src/game/match/engine.ts'
import { SettlementKernel } from '../src/game/match/resolution.ts'
import { createFastEngine, runFast, toMatchRow } from '../scripts/s6-balance/core.ts'
import { buildFixture } from '../scripts/s6-balance/fixtures.ts'
import { probeFlow } from '../scripts/s6-balance/flow-probe.ts'
import { dualEngineDeltas } from '../scripts/s6-balance/stats.ts'
import { scenarioById, seedFor, specFor } from '../scripts/s6-engine-balance.ts'

const fixture = buildFixture(specFor(scenarioById('mirror65'), 0))

describe('FAST flow calibration', () => {
  it.each([1, 2, 3, 4, 5] as const)('only enables flow %i on rebalanced v2 matches', version => {
    expect(createFastEngine(fixture, 15).state.fastFlowVersion).toBeUndefined()
    for (const rulesVersion of [1, 2, 3]) {
      for (const rebalanceV2 of [false, true]) {
        const { home, away } = structuredClone(fixture)
        const engine = new MatchEngine({ home, away, rulesVersion, rebalanceV2, seed: 15, knockout: false, fastFlowVersion: version })
        expect(engine.state.fastFlowVersion).toBe(rulesVersion === 2 && rebalanceV2 ? version : undefined)
      }
    }
  })

  it.each([
    [false, undefined, [6, 34, 140]],
    ['v1', 1, [5, 32, 151]],
    ['v2', 2, [4, 35, 313]],
    ['v3', 3, [2, 23, 365]],
    ['v4', 4, [4, 24, 373]],
    [true, 5, null],
  ] as const)('keeps decisions deterministic across a resume (mode: %s)', (mode, version, baseline) => {
    const engine = createFastEngine(fixture, 1597481303, mode)
    for (let i = 0; i < 20; i++) engine.step()
    const restored = MatchEngine.restore(structuredClone(engine.serialize()), false)
    expect(restored.state.fastFlowVersion).toBe(version)
    const expected = engine.simulate()
    const actual = restored.simulate()
    expect(actual.finished).toBe(true)
    expect(actual.score).toEqual(expected.score)
    expect(actual.stats).toEqual(expected.stats)
    expect(actual.decisionRng).toEqual(expected.decisionRng)
    expect(actual.resultRng).toEqual(expected.resultRng)
    if (baseline) {
      const { home, away } = actual.stats
      expect([home.goals + away.goals, home.shots + away.shots, home.passes + away.passes])
        .toEqual(baseline)
    }
  })

  it('uses distinct club rosters and performs actual passes on the real lineup', () => {
    const ids = ['world', 'world-04', 'world-08', 'world-12']
    const fixtures = ids.map(id => buildFixture(specFor(scenarioById(id), 0)))
    expect(new Set(fixtures.map(f => f.home.starters.map(p => p.player.name).join('|'))).size).toBe(4)
    let attempts = 0
    let completed = 0
    for (let pair = 1; pair <= 6; pair++) {
      const { stats } = createFastEngine(fixtures[0], seedFor(20261218, 'world', pair), true).simulate()
      attempts += stats.home.passes + stats.away.passes
      completed += stats.home.passesCompleted + stats.away.passesCompleted
    }
    expect(attempts / 6).toBeGreaterThan(260)
    expect(attempts / 6).toBeLessThan(400)
    expect(completed / attempts).toBeGreaterThan(0.65)
    expect(completed / attempts).toBeLessThan(0.95)
  })

  it('reduces speculative volume and increases circulation without altering shot conversion settings', () => {
    const totals = [0, 1].map((version) => {
      let shots = 0
      let passes = 0
      for (let pair = 1; pair <= 4; pair++) {
        const engine = createFastEngine(fixture, seedFor(20261218, 'mirror65', pair), version === 1)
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
    })
    expect(totals[1].shots).toBeLessThan(totals[0].shots)
    expect(totals[1].passes).toBeGreaterThan(totals[0].passes)
  }, 30000)

  it.each([0, 1] as const)('keeps the goal-kick press outside the box for team %i', side => {
    const engine = createFastEngine(fixture, 15, true)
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

  it('does not slow a distant defender on an unrelated pass', () => {
    const teams = buildFixture(specFor(scenarioById('gap-0.80'), 0))
    const movement = (['v2', true] as const).map(mode => {
      const engine = createFastEngine(teams, 15, mode)
      const [team, opp] = engine.state.teams
      const carrier = team.players.find(p => p.onPitch && p.position === 'CM')!
      const defender = opp.players.find(p => p.onPitch && p.position === 'CB')!
      Object.assign(carrier, { x: 32, y: 32 })
      Object.assign(defender, { x: 96, y: 4 })
      Object.assign(engine.state.ball, { x: carrier.x, y: carrier.y, ownerId: carrier.id })
      engine['moveAll'](team, opp, carrier, {
        kind: 'pass', type: 'short', point: { x: 40, y: 28 },
        label: 'pass', estimatedP: 0.85, successValue: 0, failureValue: 0, estimatedTime: 4,
      }, 0.6, true)
      return Math.hypot(defender.x - 96, defender.y - 4)
    })
    expect(movement[1]).toBeGreaterThan(movement[0])
    expect(movement[1]).toBeLessThan(6)
  })

  it.each([0, 1] as const)('tracks the dribble and covers behind the press for team %i', side => {
    const targets = (['v2', true] as const).map(mode => {
      const engine = createFastEngine(fixture, 15, mode)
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

  it('applies the ability gap to pressured passes in either direction, not to free passes', () => {
    const teams = buildFixture(specFor(scenarioById('gap-0.80'), 0))
    function pressureDelta(side: 0 | 1, gap: number) {
      const [before, after] = (['v2', true] as const).map(mode => {
        const engine = createFastEngine(teams, 15, mode)
        const team = engine.state.teams[side]
        const opp = engine.state.teams[1 - side]
        const [carrier, receiver] = team.players.filter(p => p.onPitch && p.position !== 'GK')
        const marker = opp.players.find(p => p.onPitch && p.position !== 'GK')!
        for (const player of opp.players) Object.assign(player, { x: 50, y: 60 })
        Object.assign(carrier, { x: 50, y: 32 })
        Object.assign(receiver, { x: 50, y: 20 })
        Object.assign(marker, { x: 50 + gap, y: 32 })
        return engine['passModel'](carrier, receiver, 'short', opp, carrier, receiver, false).c
      })
      return after - before
    }
    expect(pressureDelta(0, 2)).toBeGreaterThan(0)
    expect(pressureDelta(1, 2)).toBeLessThan(0)
    expect(pressureDelta(0, 12)).toBe(0)
    expect(pressureDelta(1, 12)).toBe(0)
  })

  it('reduces close shots on the high-risk lineup without changing conversion settings', () => {
    const id = 'world-12'
    const team = buildFixture(specFor(scenarioById(id), 0))
    const totals = (['v2', true] as const).map(mode => {
      let close = 0
      let clear = 0
      for (let pair = 0; pair < 8; pair++) {
        const { state, flow } = probeFlow(team, seedFor(670121, id, pair), 'fast', mode)
        expect(state.finished).toBe(true)
        expect(state.normalShotGoalBase).toBe(0.28)
        close += flow.shotsByDistance.d0to6 + flow.shotsByDistance.d6to12
        clear += flow.clearChanceShots
      }
      return { close, clear }
    })
    expect(totals[1].close).toBeLessThan(totals[0].close)
    expect(totals[1].clear).toBeLessThan(totals[0].clear)
  }, 30000)

  it('preserves a shooting window without shortening contested shots', () => {
    const times = (['v3', true] as const).map(mode => {
      const engine = createFastEngine(fixture, 15, mode)
      const [team, opp] = engine.state.teams
      const carrier = team.players.find(p => p.onPitch && p.position === 'ST')!
      Object.assign(carrier, { x: 88, y: 32 })
      for (const p of opp.players) Object.assign(p, { x: p.position === 'GK' ? 99 : 68, y: 32 })
      const marker = opp.players.find(p => p.onPitch && p.position === 'CB')!
      function timing(gap: number) {
        marker.x = carrier.x - gap
        const chance = engine['kernel'].classifyShotChance(carrier, opp, carrier, {
          header: false, penalty: false, freeKick: false,
        })
        return { type: chance.type, ...engine['computeTiming'](team, opp, carrier, {
          kind: 'shoot', point: { x: 100, y: 32 }, chanceType: chance.type,
          label: 'shot', estimatedP: 0.3, successValue: 1, failureValue: 0, estimatedTime: 3,
        }) }
      }
      return { clear: timing(9), crowded: timing(2) }
    })
    const [before, after] = times
    expect(before.clear.type).toBe('clear_chance')
    expect(after.clear.type).toBe('clear_chance')
    expect(after.clear.prep).toBeGreaterThan(0)
    expect(after.clear.prep).toBeLessThan(before.clear.prep)
    expect(after.clear.execution).toBe(before.clear.execution)
    expect(after.crowded.type).not.toBe('clear_chance')
    expect(after.crowded).toEqual(before.crowded)
  })

  it('times the first-time finish against a closing marker, not the goalkeeper', () => {
    function windUp(mode: 'v4' | true, poorTouch: boolean, gap: number, received = true) {
      const engine = createFastEngine(fixture, 15, mode)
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
    const before = windUp('v4', false, 8)
    const after = windUp(true, false, 8)
    expect(after.prep).toBeGreaterThanOrEqual(0.2)
    expect(after.prep).toBeLessThan(before.prep)
    expect(after.execution).toBe(before.execution)
    expect(windUp(true, true, 8).prep).toBeGreaterThan(windUp('v4', true, 8).prep)
    expect(windUp(true, false, 20)).toEqual(windUp('v4', false, 20))
    expect(windUp(true, false, 2)).toEqual(windUp('v4', false, 2))
    expect(windUp(true, false, 8, false)).toEqual(windUp('v4', false, 8, false))
  })

  it('keeps some tracking against a superior first touch without erasing the advantage', () => {
    const engine = createFastEngine(buildFixture(specFor(scenarioById('gap-0.70'), 0)), 15, true)
    const [strong, weak] = engine.state.teams
    const forward = strong.players.find(p => p.onPitch && p.position === 'ST')!
    const marker = weak.players.find(p => p.onPitch && p.position === 'CB')!
    const tracking = engine['readRun'](marker, forward)
    expect(tracking).toBeGreaterThan(0.2)
    expect(tracking).toBeLessThan(engine['readRun'](forward, marker))
  })

  it('restores probe hooks and leaves results unchanged', () => {
    const original = SettlementKernel.prototype.shotSettlement
    const { state, flow } = probeFlow(fixture, 761, 'fast', true)
    expect(SettlementKernel.prototype.shotSettlement).toBe(original)
    expect(flow.shots).toEqual(state.stats.home.shots + state.stats.away.shots)
    expect(flow.possessions).toBeGreaterThan(0)
    expect(state.stats).toEqual(runFast(fixture, 761, true).state.stats)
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
    // A is away on leg 1. Three PES home wins here mean only one A win.
    expect(deltas.find(d => d.metric === 'teamAWinPct')).toMatchObject({ n: 2, delta: 25 })
    expect(dualEngineDeltas(rows.slice(0, 4), ['mirror65'], 'seed').some(d => d.withinTolerance)).toBe(false)
    expect(dualEngineDeltas(rows.slice(0, 3), ['mirror65'], 'seed')).toEqual([])
  })
})
