/**
 * §六 交叉验证（worker-systems 自己维护，只读）：
 * 用 worker-core 的 scripts/s6-balance/{fixtures,core}.ts（mirror65 正式夹具）
 * 复跑 3 组风格对，和本目录 matrices.ts 的同一组对（自建夹具）比较方向是否一致。
 *
 *   npx tsx scripts/s6-balance/systems-core-crosscheck.ts [--pairs=6]
 *
 * 输出：scripts/s6-balance/out-systems/core-crosscheck.json（未跟踪）。
 */
import { buildFixture } from './fixtures.ts'
import { playBoth, type MatchRow } from './core.ts'
import { STYLE_LIST_REV3, type StyleId } from '../../src/game/pes/tactics.ts'
import { readJson, writeJsonAtomic, round } from './systems-stats.ts'
import { join } from 'node:path'

declare const process: { argv: string[]; cwd: () => string }

const pairsArg = Number((process.argv.find((arg) => arg.startsWith('--pairs=')) ?? '').split('=')[1]) || 6

function instructionsOf(style: StyleId) {
  return structuredClone(STYLE_LIST_REV3.find((item) => item.id === style)!.instructions)
}

const SCENARIOS: { a: StyleId; b: StyleId }[] = [
  { a: 'blank', b: 'control' },
  { a: 'highPress', b: 'longBall' },
  { a: 'wingPlay', b: 'directCounter' },
]

type Aggregate = { n: number; winRate: number; drawRate: number; goalsFor: number; goalsAgainst: number; xgFor: number; xgAgainst: number }

function summarize(rows: MatchRow[]): Aggregate {
  let wins = 0
  let draws = 0
  let goalsFor = 0
  let goalsAgainst = 0
  let xgFor = 0
  let xgAgainst = 0
  for (const row of rows) {
    // leg 0: A 是主队；leg 1: A 是客队。
    const aGoals = row.leg === 0 ? row.score.home : row.score.away
    const bGoals = row.leg === 0 ? row.score.away : row.score.home
    const aStats = row.leg === 0 ? row.stats.home : row.stats.away
    const bStats = row.leg === 0 ? row.stats.away : row.stats.home
    goalsFor += aGoals
    goalsAgainst += bGoals
    xgFor += aStats.xg
    xgAgainst += bStats.xg
    if (aGoals > bGoals) wins++
    else if (aGoals === bGoals) draws++
  }
  const n = rows.length
  return {
    n,
    winRate: round(wins / Math.max(1, n)),
    drawRate: round(draws / Math.max(1, n)),
    goalsFor: round(goalsFor / Math.max(1, n), 2),
    goalsAgainst: round(goalsAgainst / Math.max(1, n), 2),
    xgFor: round(xgFor / Math.max(1, n), 3),
    xgAgainst: round(xgAgainst / Math.max(1, n), 3),
  }
}

const out: Record<string, unknown>[] = []
for (const scenario of SCENARIOS) {
  const results: Record<string, Aggregate> = {}
  for (const leg of [0, 1] as const) {
    const homeStyle = leg === 0 ? scenario.a : scenario.b
    const awayStyle = leg === 0 ? scenario.b : scenario.a
    const fixture = buildFixture({
      home: { id: 'A', name: 'A', instructions: instructionsOf(homeStyle), tacticalStyle: homeStyle, age: 25, condition: 100 },
      away: { id: 'B', name: 'B', instructions: instructionsOf(awayStyle), tacticalStyle: awayStyle, age: 25, condition: 100 },
      squad: 'mirror65',
      season: 6,
    })
    const collected: Record<'pes' | 'fast', MatchRow[]> = { pes: [], fast: [] }
    for (let pair = 0; pair < pairsArg; pair++) {
      const seed = 20261218 * 7919 + pair * 104729 + leg
      const [pesRow, fastRow] = playBoth(fixture, `${scenario.a}-vs-${scenario.b}`, pair, leg, seed)
      collected.pes.push(pesRow)
      collected.fast.push(fastRow)
    }
    for (const engine of ['pes', 'fast'] as const) {
      const part = summarize(collected[engine])
      const prev = results[engine] ?? { n: 0, winRate: 0, drawRate: 0, goalsFor: 0, goalsAgainst: 0, xgFor: 0, xgAgainst: 0 }
      const total = prev.n + part.n
      results[engine] = {
        n: total,
        winRate: round((prev.winRate * prev.n + part.winRate * part.n) / total),
        drawRate: round((prev.drawRate * prev.n + part.drawRate * part.n) / total),
        goalsFor: round((prev.goalsFor * prev.n + part.goalsFor * part.n) / total, 2),
        goalsAgainst: round((prev.goalsAgainst * prev.n + part.goalsAgainst * part.n) / total, 2),
        xgFor: round((prev.xgFor * prev.n + part.xgFor * part.n) / total, 3),
        xgAgainst: round((prev.xgAgainst * prev.n + part.xgAgainst * part.n) / total, 3),
      }
    }
  }
  // 本目录 matrices.ts 的同一对（无序对，A/B 顺序按 STYLE_LIST_REV3 索引）。
  const matrices = readJson<{ styleMatrix?: { cells?: Record<string, unknown>[] } }>(join(process.cwd(), 'scripts/s6-balance/out-systems/matrices.json'))
  const styleIds = STYLE_LIST_REV3.map((item) => item.id)
  const forward = styleIds.indexOf(scenario.a) < styleIds.indexOf(scenario.b)
  const cell = matrices?.styleMatrix?.cells?.find((item) =>
    (item.a === scenario.a && item.b === scenario.b) || (item.a === scenario.b && item.b === scenario.a))
  const own: Record<string, unknown> = {}
  for (const engine of ['pes', 'fast']) {
    const data = cell?.[engine] as { sampled?: boolean; n?: number; winRate?: number; drawRate?: number; xgFor?: number; xgAgainst?: number } | undefined
    own[engine] = !data?.sampled
      ? { sampled: false }
      : {
          n: data.n,
          winRate: forward ? data.winRate : round(1 - (data.winRate ?? 0) - (data.drawRate ?? 0)),
          xgFor: forward ? data.xgFor : data.xgAgainst,
          xgAgainst: forward ? data.xgAgainst : data.xgFor,
          note: forward ? 'A 为格子的 a 侧' : 'A 为格子的 b 侧（取镜像：胜率=1-胜率-平局率）',
        }
  }
  out.push({ pair: `${scenario.a}-vs-${scenario.b}`, core: results, own })
}

writeJsonAtomic(join(process.cwd(), 'scripts/s6-balance/out-systems/core-crosscheck.json'), { pairs: pairsArg, scenarios: out })
for (const item of out) console.log(JSON.stringify(item))
