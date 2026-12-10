/** 抽象引擎无主场偏差扩样；共用种子比较无球场与满级球场。 */
import fs from 'node:fs'
import path from 'node:path'
import { MatchEngine } from '../src/game/match/engine.ts'
import { LOGIC_MATCH_SECONDS } from '../src/game/match/time.ts'
import { baselineTeams } from '../src/game/pes/baseline.ts'
import { isMainAttr, matchAttrRating } from '../src/game/scale.ts'
import { ALL_ATTRIBUTES, GK_ATTRIBUTES, type AttrKey } from '../src/game/types.ts'
import type { MatchTeamInput } from '../src/game/match/types.ts'

function team(id: string, stadium: number): MatchTeamInput {
  const result = structuredClone(baselineTeams(1).home)
  result.id = id
  result.name = id
  result.bench = []
  if (stadium) result.stadiumStage = stadium
  else delete result.stadiumStage
  delete result.weatherStage
  delete result.weatherHomeAdvantage
  for (const { slotId, player } of result.starters) {
    const keeper = slotId === 'gk' || player.positions.GK > 0
    player.skills = []
    player.skillTiers = {}
    delete (player as { traitId?: unknown }).traitId
    delete player.routeId
    delete player.styleImprint
    player.condition = 100
    player.age = 25
    for (const attr of ALL_ATTRIBUTES) {
      const unused = !keeper && (GK_ATTRIBUTES as readonly AttrKey[]).includes(attr)
      const value = unused ? 0 : isMainAttr(attr, keeper) ? 975 : 65 / 3.5
      if (!unused && Math.abs(matchAttrRating(attr, value, keeper) - 65) > 1e-6) throw new Error(`属性评分换算错误: ${attr}`)
      player.attrs[attr] = value
    }
  }
  return result
}

const arg = process.argv.indexOf('--matches')
const count = arg < 0 ? 200 : Number(process.argv[arg + 1])
if (!Number.isInteger(count) || count < 30) throw new Error('--matches 至少 30')
const calibration = process.argv.includes('--calibration')
const start = Date.now()
const rows: { seed: number; stage: number; scale: number; home: number; away: number; shots: number }[] = []
const configs = calibration ? [{ stage: 0, scale: 1 }, { stage: 25, scale: 1 }, { stage: 25, scale: 0.5 }, { stage: 25, scale: 1 / 3 }] : [{ stage: 0, scale: 1 }, { stage: 25, scale: 1 }]
for (let i = 0; i < count; i++) for (const { stage, scale } of configs) {
  const seed = 1_120_000 + i
  const engine = new MatchEngine({ seed, home: team('home', stage), away: team('away', 0), knockout: false, durationSeconds: LOGIC_MATCH_SECONDS, offside: true, noInjuries: true, recordPlayback: false, rulesVersion: 2, keeperOnTargetXg: true, homeAtmosphereScale: scale })
  const result = engine.simulate()
  rows.push({ seed, stage, scale, home: result.score.home, away: result.score.away, shots: result.stats.home.shots + result.stats.away.shots })
}
function summary(values: number[]) {
  const n = values.length
  const mean = values.reduce((sum, value) => sum + value, 0) / n
  const sd = Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (n - 1))
  // n >= 30，t(29) 是保守临界值。
  const margin = 2.045 * sd / Math.sqrt(n)
  return { mean, ci95: [mean - margin, mean + margin] }
}
const groups = configs.map(({ stage, scale }) => {
  const games = rows.filter(row => row.stage === stage && row.scale === scale)
  return { stage, scale, n: games.length, homeMinusAwayPp: summary(games.map(row => 100 * Math.sign(row.home - row.away))), goalDiff: summary(games.map(row => row.home - row.away)), goals: summary(games.map(row => row.home + row.away)), shots: summary(games.map(row => row.shots)) }
})
const control = rows.filter(row => row.stage === 0)
const withHome = rows.filter(row => row.stage === 25 && row.scale === 1)
const delta = {
  homeMinusAwayPp: summary(withHome.map((row, i) => 100 * (Math.sign(row.home - row.away) - Math.sign(control[i].home - control[i].away)))),
  goalDiff: summary(withHome.map((row, i) => row.home - row.away - control[i].home + control[i].away)),
}
const dir = path.join(process.cwd(), calibration ? 'analysis/rebalance-batch1-abstract-calibration' : 'analysis/rebalance-batch1-abstract')
fs.mkdirSync(dir, { recursive: true })
fs.writeFileSync(path.join(dir, 'matches.jsonl'), rows.map(row => JSON.stringify(row)).join('\n') + '\n')
fs.writeFileSync(path.join(dir, 'summary.json'), JSON.stringify({ durationSeconds: LOGIC_MATCH_SECONDS, generatedAt: new Date().toISOString(), elapsedSec: (Date.now() - start) / 1000, seeds: '1120000 + index', groups, pairedStadiumDelta: delta }, null, 2) + '\n')
console.log(JSON.stringify({ groups, pairedStadiumDelta: delta }, null, 2))
