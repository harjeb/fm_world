// Read-only design study. No accounts, production data, or saves are loaded.
import assert from 'node:assert/strict'
import { createOwnerlessWorld } from '../src/game/world.ts'
import { DAY_MS, nextFreeMarketRefreshAt, seasonEndAt } from '../src/game/calendar.ts'
import { refreshFreeMarket } from '../src/game/free-market.ts'
import { caOf } from '../src/game/ca.ts'
import { derivedRng } from '../src/game/rng.ts'

const start = Date.UTC(2026, 11, 1, 2)
const seeds = Array.from({ length: 8 }, (_, i) => 9124 + i)
const seasons = 8
const rate = 0.02
const ages = [16, 17, 18, 19]
const ageWeights = [4, 3, 2, 1]
const scenarios = {
  reserveReleased: ({ freeStars, reserveStars }) =>
    [...freeStars, ...reserveStars.map(p => ({ ...p, releasedToMarket: true }))],
  rotation: ({ freeStars }) => freeStars,
  halfRotation: ({ freeStars }) => freeStars.slice(0, Math.floor(freeStars.length / 2)),
  empty: () => [],
}
const samples = Object.fromEntries(Object.keys(scenarios).map(key => [key, []]))

// Conditional on the actual daily candidate counts, each day can produce zero or one.
function distribution(days, cap) {
  let mass = [1, ...Array(cap).fill(0)]
  for (const count of days) {
    const hit = 1 - (1 - rate) ** count
    const next = Array(cap + 1).fill(0)
    mass.forEach((p, n) => {
      next[n] += p * (1 - hit)
      next[Math.min(cap, n + 1)] += p * hit
    })
    mass = next
  }
  assert.ok(Math.abs(mass.reduce((s, p) => s + p, 0) - 1) < 1e-10)
  return mass
}
assert.deepEqual(distribution([0, 0], 4), [1, 0, 0, 0, 0])
assert.deepEqual(distribution([10000, 10000], 1), [0, 1])
for (const seed of seeds) {
  const source = createOwnerlessWorld(seed, start)
  const { world, freeStars, reserveStars } = source
  if (seed === seeds[0]) console.log({ clubs: world.clubs.length, rotation: freeStars.length, reserve: reserveStars.length })
  const anchor = { world, createdAt: start }
  for (const [name, initialPool] of Object.entries(scenarios)) {
    let pool = initialPool(source)
    for (let s = 0, from = start; s < seasons; s++) {
      const end = seasonEndAt(from)
      const days = []
      let generated = 0, watched = 0, watchedHits = 0
      const byAge = ages.map(() => 0)
      for (let now = nextFreeMarketRefreshAt(from); now < end; now += DAY_MS) {
        pool = refreshFreeMarket({ pool, anchor, now, seed }).pool
        // No protected or busy players in this scenario. All daily fillers are new.
        const fresh = pool.filter(p => p.marketDay !== undefined)
        generated += fresh.length
        const candidates = fresh.filter(p => p.age >= 16 && p.age <= 19 &&
          caOf(p.baseAttrs, p.positions.GK > 0) <= 220)
        const weights = candidates.map(p => {
          const hint = derivedRng(seed, 'potential-watch-v1', p.id).float() < 0.08
          if (hint) watched++
          return { age: p.age - 16, hint, weight: ageWeights[p.age - 16] * (hint ? 10 : 1) }
        })
        const total = weights.reduce((sum, p) => sum + p.weight, 0)
        const chance = (1 - distribution(days, 4)[4]) * (1 - (1 - rate) ** candidates.length)
        for (const { age, hint, weight } of weights) {
          byAge[age] += chance * weight / total
          if (hint) watchedHits += chance * weight / total
        }
        days.push(candidates.length)
      }
      assert.equal(days.length, 7)
      const eligible = days.reduce((sum, n) => sum + n, 0)
      const mass = distribution(days, 4)
      const expected = mass.reduce((sum, p, k) => sum + k * p, 0)
      assert.ok(expected <= Math.min(4, eligible * rate) + 1e-9)
      assert.ok(Math.abs(byAge.reduce((a, b) => a + b, 0) - expected) < 1e-9)
      samples[name].push({ generated, eligible, expected, any: 1 - mass[0], full: mass[4], watched, watchedHits, byAge })
      from = end
    }
  }
}

const round = value => Number(value.toFixed(4))
const rows = Object.entries(samples).map(([name, data]) => {
  const avg = key => data.reduce((s, row) => s + row[key], 0) / data.length
  const expected = avg('expected')
  return {
    name, seasons: data.length, new: round(avg('generated')), eligible: round(avg('eligible')),
    old50pct: round(avg('eligible') / 2), talents: round(expected),
    pctOfNew: round(100 * expected / avg('generated')), pctOfEligible: round(100 * expected / avg('eligible')),
    anyPct: round(100 * avg('any')), capPct: round(100 * avg('full')),
    signed25: round(expected * 0.25), signed50: round(expected * 0.5), signed100: round(expected),
  }
})
console.table(rows)
console.table(Object.entries(samples).map(([name, data]) => {
  const sum = fn => data.reduce((s, row) => s + fn(row), 0)
  const n = sum(r => r.expected), hits = sum(r => r.watchedHits), shown = sum(r => r.watched)
  return {
    name,
    ...Object.fromEntries(ages.map((age, i) => [age, round(100 * sum(r => r.byAge[i]) / n)])),
    shown: round(shown / data.length), hits: round(hits / data.length),
    coveragePct: round(100 * hits / n), shownPct: round(100 * hits / shown),
    unmarkedPct: round(100 * (n - hits) / (sum(r => r.eligible) - shown)),
  }
}))
// Worst case: no departures. Transfer and loan moves never create another identity.
const marketLimit = 20
const academyLimit = 12
console.table([1, 3, 5, 10].map(t => {
  const market = Math.min(t * 4, marketLimit)
  const academy = Math.min(t * 2, academyLimit)
  return { seasons: t, market, academy, total: market + academy, maxClubPct: (market + academy) * 100 / 80 }
}))
