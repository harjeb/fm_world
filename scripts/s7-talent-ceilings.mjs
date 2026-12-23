// Read-only comparison of unboosted player ceilings. Run with Node 24.
import assert from 'node:assert/strict'
import { caOf, caCeilingOf, costAttrs } from '../src/game/ca.ts'
import { PLAYER_SEEDS, createPlayerFromSeed } from '../src/game/data/players.ts'
import { refreshFreeMarket } from '../src/game/free-market.ts'
import { personalHiddenCeilingsOf } from '../src/game/hidden-ceilings.ts'
import { attrHardLimit, basePeakHiddenAttr, CA_MAX, hiddenCeilingBonusFromMain, isMainAttr } from '../src/game/scale.ts'

const limits = { base: 1310, personal: 1490 }
const round = n => Number(n.toFixed(2))
const bonuses = [0, 100, 300, 500]

function withBonus(ceilings, keeper, bonus) {
  const attrs = { ...ceilings }
  for (const key of costAttrs(keeper)) {
    const main = isMainAttr(key, keeper)
    const raised = attrs[key] + (main ? bonus : hiddenCeilingBonusFromMain(bonus))
    attrs[key] = Math.min(attrHardLimit(key, keeper), main ? raised : Math.round(raised * 10) / 10)
  }
  return Math.min(CA_MAX, caCeilingOf(attrs, keeper))
}

function measure(player) {
  const keeper = player.positions.GK > 0
  const reference = { ...player.ceilings }
  for (const key of costAttrs(keeper)) {
    if (!isMainAttr(key, keeper)) reference[key] = basePeakHiddenAttr(player, key)
  }
  const personalCaps = { ...reference, ...personalHiddenCeilingsOf(player) }
  return {
    name: player.name, keeper, start: caOf(player.baseAttrs, keeper),
    base: caCeilingOf(reference, keeper),
    personal: caCeilingOf(personalCaps, keeper), personalCaps,
  }
}

const presets = PLAYER_SEEDS.map(seed => measure(createPlayerFromSeed(seed)))
const stars = presets.filter(p => p.start >= 280)
assert.ok(stars.length > 0)
console.log({ presets: presets.length, stars: stars.length, keepers: stars.filter(p => p.keeper).length })
for (const [metric, limit] of Object.entries(limits)) {
  const lowest = stars.reduce((a, b) => a[metric] < b[metric] ? a : b)
  console.log(metric, lowest.name, round(lowest[metric]), 'limit', limit)
  assert.ok(limit < lowest[metric], 'Recalibrate this ceiling against the current star pool')
}
console.table(presets.filter(p => Math.round(p.start) === 280).map(p => ({
  name: p.name, start: round(p.start), base: round(p.base), personal: round(p.personal),
})))

// Reproduce the design's shooter example, including all granted increments.
const example = Object.fromEntries(costAttrs(false).map(key => [key, isMainAttr(key, false) ? 1200 : 32]))
example.shooting = 1330
example.offBall = 36
const baseOf = caps => caCeilingOf(Object.fromEntries(costAttrs(false).map(key =>
  [key, isMainAttr(key, false) ? caps[key] : 20])), false)
assert.equal(round(baseOf(example)), 1302.18)
assert.equal(round(caCeilingOf(example, false)), 1419.05)
assert.ok(baseOf(example) < limits.base && caCeilingOf(example, false) < limits.personal)
const boost = key => ({ ...example, [key]: example[key] + 75 })
assert.ok(baseOf(boost('passing')) <= limits.base && baseOf(boost('speed')) <= limits.base)
assert.ok(baseOf({ ...boost('passing'), speed: 1275 }) > limits.base)
console.table(bonuses.map(bonus => {
  const starFloor = Math.min(...stars.map(p => withBonus(p.personalCaps, p.keeper, bonus)))
  const shooter = withBonus(example, false, bonus)
  assert.ok(shooter <= starFloor)
  return { bonus, starFloor: round(starFloor), shooter: round(shooter) }
}))

// Stress-test headroom before any grant or proposed changes to prospect generation.
const stats = ['outfield', 'keeper'].map(group => ({ group, candidates: 0, belowBoth: 0, minBase: Infinity, maxBase: 0 }))
for (let day = 0; day < 30; day++) {
  const now = Date.UTC(2026, 11, 1 + day, 2)
  const { pool } = refreshFreeMarket({ pool: [], anchor: { createdAt: now }, now, seed: 9124 })
  for (const player of pool) {
    if (player.age < 16 || player.age > 19) continue
    const p = measure(player)
    if (p.start > 220) continue
    const row = stats[Number(p.keeper)]
    row.candidates++
    if (p.base < limits.base && p.personal < limits.personal) row.belowBoth++
    row.minBase = Math.min(row.minBase, p.base)
    row.maxBase = Math.max(row.maxBase, p.base)
  }
}
console.table(stats.map(row => ({ ...row, minBase: round(row.minBase), maxBase: round(row.maxBase) })))
