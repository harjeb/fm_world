/**
 * Paired current vs candidate FAST replay. This does not reuse any raw files.
 * One stdout JSON line per match so callers can audit the paired differences.
 */
import { parseArgs } from 'node:util'
import { scenarioById, seedFor, specFor } from '../s6-engine-balance.ts'
import { createFastEngine } from './core.ts'
import { buildFixture } from './fixtures.ts'

const { values } = parseArgs({
  options: {
    seed: { type: 'string', default: '20261219' },
    previous: { type: 'boolean', default: false },
    only: { type: 'string', default: 'mirror65,world' },
    pairs: { type: 'string', default: '24' },
  },
})
const seedBase = Number(values.seed)
const pairs = Number(values.pairs)
if (![seedBase, pairs].every(v => Number.isSafeInteger(v) && v > 0)) {
  throw new Error('--seed and --pairs must be positive integers')
}
const scenarios = [...new Set(values.only.split(','))].map(scenarioById)
for (const scenario of scenarios) {
  for (let pair = 0; pair < pairs; pair++) {
    const seed = seedFor(seedBase, scenario.id, pair)
    for (const leg of [0, 1] as const) {
      const fixture = buildFixture(specFor(scenario, leg))
      // Counterbalance JIT and run-order effects between variants.
      for (const candidate of (pair + leg) % 2 ? [true, false] : [false, true]) {
        const engine = createFastEngine(fixture, seed, !candidate && values.previous ? 'v4' : candidate)
        const start = performance.now()
        const { stats, finished, score } = engine.simulate()
        const ms = performance.now() - start
        if (!finished) throw new Error(`Unfinished match: ${scenario.id} ${seed}`)
        const { home, away } = stats
        const goals = score.home + score.away
        console.log(JSON.stringify({
          scenario: scenario.id, pair, leg, seed, candidate, version: engine.state.fastFlowVersion ?? 0, ms, goals,
          home: score.home, away: score.away,
          shots: home.shots + away.shots,
          onTarget: home.shotsOnTarget + away.shotsOnTarget,
          passes: home.passes + away.passes,
          completed: home.passesCompleted + away.passesCompleted,
          xg: home.xg + away.xg,
        }))
      }
    }
  }
}
