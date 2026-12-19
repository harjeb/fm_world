/**
 * PES 候选配对准出验收：同一 fixture、同一颗种子分别跑
 *   base = runPes(fixture, seed)        （正式默认：仅含 2 处对称性修复）
 *   v1   = runPes(fixture, seed, 1)     （opt-in `pesBalanceVersion: 1`）
 * 只读统计，不改任何引擎参数，也不复用任何旧 raw 文件。
 *
 * Usage:
 *   node --import tsx scripts/s6-pes-audit/compare-pes.mjs OUT_DIR [workerIndex workerCount] \
 *        [--seed=670310] [--only=id1,id2] [--scale=1] [--limit=N] [--no-clear]
 *
 * - 每个 (scenario, pair, leg) 用同一颗 `seedFor(seedBase, scenario, pair)` 跑两版，共两行；
 * - `gap-*` 是换边对（leg 0 = 强队主场，leg 1 = 强队客场），其余场景只有 leg 0；
 * - `stadium25` 复用 `mirror65` 的种子，仅主队 `facilities.stadiumStage = 25`；
 * - 每行字段：{ id, pair, leg, seed, mode, home, away, xgH, xgA, shotsH, shotsA, sotH, sotA,
 *               passesH, passesA, passAccH, passAccA, clearH, clearA }；
 * - `clearH/clearA` 用只读观察器统计实际结算为 `clear_chance` 的射门（包一层
 *   `PesSettlement.prototype.shot`，只读返回值，不碰 RNG / 状态；`--no-clear` 关闭，两版一致；
 *   `null` 表示未观察）。
 * - `--scale` 缩放每场景种子数；`--limit=N` 每个场景最多 N 个独立种子（冒烟用，不动其余口径）。
 *
 * 输出：`OUT_DIR/part-<worker>.jsonl`（新建，已存在即报错，不会覆盖）。
 */
import { closeSync, mkdirSync, openSync, readFileSync, writeSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { PesSettlement } from '../../src/game/pes/settle.ts'
import { runPes } from '../s6-balance/core.ts'
import { buildFixture } from '../s6-balance/fixtures.ts'
import { scenarioById, seedFor, specFor } from '../s6-engine-balance.ts'

/* ------------------------------ 留出验收计划 ------------------------------ */

/** 每场景独立种子数。合计 322 颗独立种子 / 410 场每版。 */
const PLAN = {
  mirror65: 60,
  world: 30,
  'world-04': 30,
  'world-08': 42,
  'world-12': 30,
  stadium25: 42,
  'gap-0.95': 18,
  'gap-0.90': 24,
  'gap-0.80': 28,
  'gap-0.70': 18,
}
const STADIUM_STAGE = 25
const STADIUM_SOURCE = 'mirror65'

/* ------------------------------ 参数 ------------------------------ */

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    seed: { type: 'string', default: '670310' },
    only: { type: 'string' },
    scale: { type: 'string', default: '1' },
    limit: { type: 'string' },
    'no-clear': { type: 'boolean', default: false },
  },
})
const output = positionals[0]
const worker = Number(positionals[1] ?? 0)
const count = Number(positionals[2] ?? 1)
if (!output || !Number.isInteger(worker) || !Number.isInteger(count) || worker < 0 || count < 1 || worker >= count) {
  throw Error('Usage: node --import tsx scripts/s6-pes-audit/compare-pes.mjs OUT_DIR [workerIndex workerCount] [--seed=670310] [--only=id1,id2] [--scale=1] [--limit=N]')
}
const seedBase = Number(values.seed)
const scale = Number(values.scale)
if (!Number.isSafeInteger(seedBase) || seedBase <= 0) throw Error('--seed must be a positive integer')
if (!(scale > 0)) throw Error('--scale must be a positive number')
const limit = values.limit === undefined ? Infinity : Math.floor(Number(values.limit))
if (!(limit >= 1)) throw Error('--limit must be a positive integer')

const ids = values.only ? [...new Set(values.only.split(',').map((id) => id.trim()))] : Object.keys(PLAN)
for (const id of ids) if (!(id in PLAN)) throw Error(`Unknown scenario id "${id}"`)

/** 缩放后的每场景种子数（stadium25 永远不超过它所复用的 mirror65 种子数）。 */
const counts = {}
for (const id of Object.keys(PLAN)) {
  counts[id] = Math.max(1, Math.min(Math.round(PLAN[id] * scale), limit))
}
counts.stadium25 = Math.min(counts.stadium25, counts[STADIUM_SOURCE])

/* ------------------------------ 只读观察器 ------------------------------ */
// 只读返回值里的 chance 分类：射门已经在原实现里结算完，这里不新增/消耗随机数、不改状态。
const OBSERVE_CLEAR = !values['no-clear']
let clearCounts = null
if (OBSERVE_CLEAR) {
  const shot = PesSettlement.prototype.shot
  PesSettlement.prototype.shot = function observedShot(match, shooter, request) {
    const verdict = shot.call(this, match, shooter, request)
    if (clearCounts && verdict?.meta?.chance === 'clear_chance') {
      clearCounts[shooter.ti === 0 ? 'home' : 'away']++
    }
    return verdict
  }
}

/* ------------------------------ 夹具与单场 ------------------------------ */

function fixturesFor(id) {
  const stadium = id === 'stadium25'
  const scenario = scenarioById(stadium ? STADIUM_SOURCE : id)
  return (id.startsWith('gap-') ? [0, 1] : [0]).map((leg) => {
    const spec = specFor(scenario, leg)
    if (stadium) spec.home = { ...spec.home, facilities: { stadiumStage: STADIUM_STAGE } }
    const fixture = buildFixture(spec)
    if ((fixture.home.stadiumStage ?? 0) !== (stadium ? STADIUM_STAGE : 0) || fixture.away.stadiumStage) {
      throw Error('Unexpected stadium: ' + id)
    }
    return fixture
  })
}

const round2 = (value) => Math.round(value * 100) / 100

function simulate(fixture, id, pair, leg, seed, version) {
  clearCounts = { home: 0, away: 0 }
  const played = runPes(fixture, seed, version)
  const clear = clearCounts
  clearCounts = null
  const { state, record } = played
  const { home: h, away: a } = state.stats
  const { home, away } = state.score
  if (!state.finished || home !== record.score.home || away !== record.score.away ||
      h.goals !== home || a.goals !== away) {
    throw Error('Score or completion mismatch: ' + [id, pair, leg, version])
  }
  const row = {
    id, pair, leg, seed, mode: version === 1 ? 'v1' : 'base',
    home, away, xgH: h.xg, xgA: a.xg,
    shotsH: h.shots, shotsA: a.shots, sotH: h.shotsOnTarget, sotA: a.shotsOnTarget,
    passesH: h.passes, passesA: a.passes,
    passAccH: h.passes > 0 ? round2((100 * h.passesCompleted) / h.passes) : null,
    passAccA: a.passes > 0 ? round2((100 * a.passesCompleted) / a.passes) : null,
    clearH: OBSERVE_CLEAR ? clear.home : null,
    clearA: OBSERVE_CLEAR ? clear.away : null,
  }
  for (const key of ['home', 'away', 'pair', 'leg', 'seed', 'shotsH', 'shotsA', 'sotH', 'sotA', 'passesH', 'passesA']) {
    if (!Number.isInteger(row[key]) || row[key] < 0) throw Error(`Invalid field ${key}: ` + [id, pair, leg, version])
  }
  for (const key of ['xgH', 'xgA']) {
    if (!Number.isFinite(row[key]) || row[key] < 0) throw Error(`Invalid field ${key}: ` + [id, pair, leg, version])
  }
  if (h.shotsOnTarget > h.shots || a.shotsOnTarget > a.shots) throw Error('sot > shots: ' + [id, pair, leg, version])
  if (OBSERVE_CLEAR && (clear.home > h.shots || clear.away > a.shots)) throw Error('clear > shots: ' + [id, pair, leg])
  return row
}

/* ------------------------------ 逐场执行 ------------------------------ */

mkdirSync(output, { recursive: true })
const fd = openSync(join(output, 'part-' + worker + '.jsonl'), 'wx')
let written = 0
let offset = 0
try {
  for (const id of ids) {
    const fixtures = fixturesFor(id)
    const before = JSON.stringify(fixtures)
    for (let pair = 0; pair < counts[id]; pair++, offset++) {
      if (offset % count !== worker) continue
      const seed = seedFor(seedBase, id === 'stadium25' ? STADIUM_SOURCE : id, pair)
      for (const [leg, fixture] of fixtures.entries()) {
        // 交替版本顺序，避免 JIT / 缓存顺序偏向某一版（结果本身与顺序无关）。
        const order = (pair + leg) % 2 ? [1, undefined] : [undefined, 1]
        for (const version of order) {
          const row = simulate(fixture, id, pair, leg, seed, version)
          writeSync(fd, JSON.stringify(row) + '\n')
          written++
        }
      }
    }
    if (before !== JSON.stringify(fixtures)) throw Error('Fixture mutated: ' + id)
    console.log('Completed', id, 'worker', worker, 'rows', written)
  }
} finally {
  closeSync(fd)
}

// 自检：计划内的行数必须与「种子数 × 腿数 × 2 版」一致。
let expected = 0
for (const id of ids) expected += counts[id] * (id.startsWith('gap-') ? 2 : 1) * 2
const lines = readFileSync(join(output, 'part-' + worker + '.jsonl'), 'utf8').split('\n').filter(Boolean).length
if (lines !== written || written % 2 !== 0) throw Error(`Row count mismatch: wrote ${written}, file ${lines}`)
console.log(`Done: ${written} rows (worker ${worker}/${count}); full plan for these ids across all workers = ${expected} rows`)
