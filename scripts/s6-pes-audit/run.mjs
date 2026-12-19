import { closeSync, mkdirSync, openSync, readFileSync, writeSync } from 'node:fs'
import { join } from 'node:path'
import { runPes } from '../s6-balance/core.ts'
import { buildFixture } from '../s6-balance/fixtures.ts'
import { scenarioById, specFor, seedFor } from '../s6-engine-balance.ts'

const plan = JSON.parse(readFileSync(new URL('./plan.json', import.meta.url), 'utf8'))
const output = process.argv[2]
const worker = Number(process.argv[3] ?? 0)
const count = Number(process.argv[4] ?? 1)
if (!output || !Number.isInteger(worker) || !Number.isInteger(count) || worker < 0 || worker >= count) {
  throw Error('Usage: node --import tsx scripts/s6-pes-audit/run.mjs OUT_DIR [workerIndex workerCount]')
}

function fixturesFor(id, scenario) {
  const stadium = id === 'stadium25'
  return (id.startsWith('gap-') ? [0, 1] : [0]).map(leg => {
    const spec = specFor(scenario, leg)
    if (stadium) spec.home = { ...spec.home, facilities: { stadiumStage: 25 } }
    const fixture = buildFixture(spec)
    if ((fixture.home.stadiumStage ?? 0) !== (stadium ? 25 : 0) || fixture.away.stadiumStage) {
      throw Error('Unexpected stadium: ' + id)
    }
    return fixture
  })
}

function simulate(fixture, id, pair, leg, seed) {
  const { state, record } = runPes(fixture, seed)
  const { home: h, away: a } = state.stats
  const { home, away } = state.score
  if (!state.finished || home !== record.score.home || away !== record.score.away ||
      h.goals !== home || a.goals !== away) {
    throw Error('Score or completion mismatch: ' + [id, pair, leg])
  }
  const row = {
    id, pair, leg, seed, home, away, xgH: h.xg, xgA: a.xg,
    shotsH: h.shots, shotsA: a.shots, sotH: h.shotsOnTarget, sotA: a.shotsOnTarget,
  }
  if (!Object.values(row).slice(1).every(x => Number.isFinite(x) && x >= 0)) throw Error('Invalid stats')
  return row
}

mkdirSync(output, { recursive: true })
const fd = openSync(join(output, 'part-' + worker + '.jsonl'), 'wx')
try {
  let offset = 0
  for (const [id, seeds] of Object.entries(plan)) {
    // The stadium comparison reuses the first 300 neutral mirror seeds.
    const scenario = scenarioById(id === 'stadium25' ? 'mirror65' : id)
    const fixtures = fixturesFor(id, scenario)
    const before = JSON.stringify(fixtures)
    for (let pair = 0; pair < seeds; pair++, offset++) {
      if (offset % count !== worker) continue
      const seed = seedFor(670161, scenario.id, pair)
      for (const [leg, fixture] of fixtures.entries()) {
        const row = simulate(fixture, id, pair, leg, seed)
        writeSync(fd, JSON.stringify(row) + '\n')
      }
    }
    if (before !== JSON.stringify(fixtures)) throw Error('Fixture mutated: ' + id)
    console.log('Completed', id, 'worker', worker)
  }
} finally {
  closeSync(fd)
}
