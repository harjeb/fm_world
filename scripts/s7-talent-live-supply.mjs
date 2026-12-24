// Exercise production allocation with synthetic cohorts. Never reads a save.
import assert from 'node:assert/strict'
import { createOwnerlessWorld } from '../src/game/world.ts'
import { DAY_MS, nextFreeMarketRefreshAt, seasonEndAt } from '../src/game/calendar.ts'
import { marketDayOf, refreshFreeMarket } from '../src/game/free-market.ts'
import { derivedRng } from '../src/game/rng.ts'
import { drawMarketTalents, startTalentSeason, pruneTalents, talentEligible } from '../src/game/talents.ts'

import { applyTalentGrant } from '../src/game/talent-caps.ts'
import { effectiveClubCeilings } from '../src/game/cup-rewards.ts'
import { basePeakHiddenAttr, isMainAttr } from '../src/game/scale.ts'
import { caCeilingOf, costAttrs } from '../src/game/ca.ts'

const peak = { base: 0, personal: 0, plus100: 0, plus300: 0, plus500: 0 }
function stress(player, assignment) {
  const p = structuredClone(player)
  for (const t of assignment.talents) {
    assert.ok(applyTalentGrant(p, { id: t.id, name: t.name, ...t.reward, seasonIndex: 7, at: 0, matchId: 'simulation' }))
  }
  const base = { ...p.ceilings }
  for (const key of costAttrs(false)) if (!isMainAttr(key, false)) base[key] = basePeakHiddenAttr(p, key)
  peak.base = Math.max(peak.base, caCeilingOf(base, false))
  for (const bonus of [0, 100, 300, 500]) {
    const key = bonus === 0 ? 'personal' : 'plus' + bonus
    peak[key] = Math.max(peak[key], caCeilingOf(effectiveClubCeilings(p, bonus), false))
  }
}

const start = Date.UTC(2026, 11, 1, 2)
const rows = []
for (let seed = 9124; seed < 9132; seed++) {
  const { world, freeStars } = createOwnerlessWorld(seed, start)
  const anchor = { world, createdAt: start }
  let pool = freeStars
  const signed = new Set()
  const rng = derivedRng(seed, 'production-allocation')
  const hints = derivedRng(seed, 'watch')
  const sales = derivedRng(seed, 'sales')
  let ledger
  for (let s = 7, from = start; s < 17; s++) {
    ledger = startTalentSeason(ledger, s, 80)
    const end = seasonEndAt(from)
    const row = { season: s, generated: 0, eligible: 0, watched: 0, hits: 0, signed: 0, top: 0, elite: 0 }
    for (let now = nextFreeMarketRefreshAt(from); now < end; now += DAY_MS) {
      const day = marketDayOf(anchor, now)
      pool = refreshFreeMarket({ pool, anchor, now, seed }).pool
      const fresh = pool.filter(p => p.marketDay === day)
      const eligible = fresh.filter(talentEligible)
      pruneTalents(ledger, signed)
      drawMarketTalents(ledger, day, fresh, () => rng.float(), () => hints.float())
      row.generated += fresh.length
      row.eligible += eligible.length
      for (const p of eligible) {
        const entry = ledger.entries[p.id]
        if (p.talentWatch) {
          row.watched++
          if (entry) row.hits++
        }
        if (!entry) continue
        stress(p, entry.assignment)
        if (entry.count >= 3) row.top++
        if (entry.count === 4) row.elite++
        if (sales.float() < 0.25) { signed.add(p.id); row.signed++ }
      }
    }
    pruneTalents(ledger, signed)
    row.talents = ledger.generated
    const stock = Object.values(ledger.entries)
    row.live = stock.length
    row.liveTop = stock.filter(e => e.count >= 3).length
    row.liveElite = stock.filter(e => e.count === 4).length
    assert.ok(row.talents <= 48 && row.live <= 60 && row.liveTop <= 20 && row.liveElite <= 5)
    rows.push(row)
    from = end
  }
}
function average(data) {
  const avg = key => data.reduce((s, r) => s + r[key], 0) / data.length
  const values = Object.fromEntries(Object.keys(data[0]).map(k => [k, +avg(k).toFixed(2)]))
  return { ...values, watchHitPct: +(100 * avg('hits') / avg('watched')).toFixed(1) }
}
console.table([7, 9, 11, 16].map(s => average(rows.filter(r => r.season === s))))
console.log('80 season mean, 25% signed, no retirement', average(rows))

console.log('Maximum fully awakened peaks', peak)
assert.ok(peak.base <= 1310 && peak.personal <= 1490)
assert.ok(peak.plus100 < 1570.81 && peak.plus300 < 1725.03 && peak.plus500 < 1894.86)
