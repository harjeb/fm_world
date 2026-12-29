import { describe, expect, it } from 'vitest'
import { diffWorldParts, unpackWorldParts } from '../server/world-parts.ts'
import { preserveTalents, publicTalentPlayer } from '../server/talent-authority.ts'
import { createRandomPlayer } from '../src/game/data/random-players.ts'
import { createTrainingSession } from '../src/game/training.ts'
import { makeRegen } from '../src/game/world.ts'
import { personalHiddenCeilingsOf } from '../src/game/hidden-ceilings.ts'
import type { GameState, MatchRecord, Player } from '../src/game/types.ts'
import {
  startTalentSeason, drawMarketTalents, backfillMarketTalents, drawAcademyTalents, talentEligible, pruneTalents,
  settleTalentMatch, syncTalentGrants, deliverTalentNews,
} from '../src/game/talents.ts'

function prospect(seed = 123): Player {
  const p = createRandomPlayer({ seed, position: 'ST', detailedPosition: 'CF', tier: 2, targetBaseCa: 210 })
  p.age = 17
  p.marketDay = 5
  return p
}
const zero = () => 0
const miss = () => 0.99

describe('S7 talent supply and private state', () => {
  it('does not change legacy markets, stars, older players, goalkeepers or high CA prospects', () => {
    const p = prospect()
    const old = startTalentSeason(undefined, 6, 80)
    drawMarketTalents(old, 5, [p], zero, zero)
    expect(old.entries).toEqual({})
    expect(p.talentWatch).toBeUndefined()
    expect(talentEligible(p)).toBe(true)
    for (const age of [14, 15, 20, 30]) expect(talentEligible({ ...p, age })).toBe(false)
    expect(talentEligible({ ...p, age: 19 })).toBe(true)
    expect(talentEligible({ ...p, basePositions: { ...p.basePositions, GK: 90 } })).toBe(false)
    expect(talentEligible({ ...p, starKey: 'star' })).toBe(false)
    expect(talentEligible({ ...p, baseAttrs: { ...p.baseAttrs, shooting: 1500 } })).toBe(false)
    const ledger = startTalentSeason(old, 7, 80)
    drawMarketTalents(ledger, 6, [p], zero, zero)
    expect(ledger.generated).toBe(0)
  })

  it('can miss a watched prospect and award an unmarked one, once per market day', () => {
    const p = prospect()
    const ledger = startTalentSeason(undefined, 7, 80)
    drawMarketTalents(ledger, 5, [p], miss, zero)
    expect(p.talentWatch).toBe(true)
    drawMarketTalents(ledger, 5, [p], zero, zero)
    expect(ledger.generated).toBe(0)
    const q = { ...prospect(124), marketDay: 6 }
    const before = structuredClone(q)
    drawMarketTalents(ledger, 6, [q], zero, miss)
    expect(q).toEqual(before)
    expect(ledger.generated).toBe(1)
    const diff = diffWorldParts({ talentLedger: ledger }, new Map(), { fullScan: true }, 123)
    const restored = unpackWorldParts(diff.upserts).world.talentLedger!
    expect(restored).toEqual(ledger)
    const next = startTalentSeason(restored, 8, 80)
    expect(next.generated).toBe(0)
    expect(next.entries[q.id]).toBeDefined()
    pruneTalents(next, new Set())
    expect(next.entries).toEqual({})
  })

  it('awards majority market prospects without restrictive annual cap and backfills stagnant pool', () => {
    const ledger = startTalentSeason(undefined, 7, 4)
    const players = Array.from({ length: 12 }, (_, i) => prospect(i + 1))
    drawMarketTalents(ledger, 5, players, zero, miss)
    expect(ledger.generated).toBe(12)
    expect(Object.keys(ledger.entries)).toHaveLength(12)
    const stagnant = Array.from({ length: 5 }, (_, i) => {
      const p = prospect(100 + i)
      delete p.marketDay
      return p
    })
    const res = backfillMarketTalents(ledger, [...players, ...stagnant], zero, zero)
    expect(res.awarded).toBe(5)
    expect(res.watched).toBe(5)
    expect(Object.keys(ledger.entries)).toHaveLength(17)
    // Repeating backfill does not overwrite already-awarded prospects
    expect(backfillMarketTalents(ledger, [...players, ...stagnant], zero, zero)).toEqual({ awarded: 0, watched: 0 })
  })

  it('draws promoted new youth once per window and refuses early high targets', () => {
    const ledger = startTalentSeason(undefined, 7, 80)
    const youth = (id: number, targetCa: number, talentWindow?: number) => ({
      ...prospect(id), youthOrigin: { promotedAt: 10, talentSeason: 7, talentWindow, development: { targetCa } },
    } as Player)
    const eligible = youth(3, 220, 1)
    const pool = [youth(1, 200), youth(2, 221, 1), eligible, youth(4, 215, 2)]
    drawAcademyTalents(ledger, 18, pool, zero)
    expect(ledger.entries).toEqual({})
    drawAcademyTalents(ledger, 19, pool, zero)
    drawAcademyTalents(ledger, 19, pool, zero)
    expect(Object.keys(ledger.entries)).toEqual([eligible.id])
    drawAcademyTalents(ledger, 38, pool, zero)
    expect(Object.keys(ledger.entries)).toHaveLength(2)
  })

  it('uses real official matches, replays grants once, and protects active training and online saves', () => {
    const ledger = startTalentSeason(undefined, 7, 80)
    const p = prospect()
    drawMarketTalents(ledger, 5, [p], zero, miss)
    const snapshot = createTrainingSession(p, 42)
    const before = structuredClone(p)
    const initial = structuredClone(ledger)
    const match = (n: number) => ({
      id: 'official-' + n, homeId: 'club', awayId: 'other', seasonIndex: 7, createdAt: 10 + n,
      isLeague: true, score: { home: 5, away: 0 },
      playerStats: [{ playerId: 'home:' + p.id, sourceId: p.id, side: 'home', minutes: 90, goals: 5, rating: 9 }],
    } as MatchRecord)
    settleTalentMatch(ledger, { ...match(1), isLeague: false, mode: 'friendly' }, [p], [])
    settleTalentMatch(ledger, { ...match(1), isLeague: false, mode: 'cup', cupId: 'season-event-draft', cupFixtureId: 'draft' }, [p], [])
    expect(ledger).toEqual(initial)
    for (let i = 1; i <= 9; i++) {
      settleTalentMatch(ledger, match(i), [p], [])
      settleTalentMatch(ledger, match(i), [p], [])
    }
    expect(syncTalentGrants(ledger, [p])).toBe(false)
    expect(settleTalentMatch(ledger, { ...match(10), isLeague: false, mode: 'cup', cupId: 'season-cross', cupFixtureId: 'f' }, [p], [])).toBe(true)
    expect(syncTalentGrants(ledger, [p])).toBe(true)
    expect(syncTalentGrants(ledger, [p])).toBe(false)
    expect(p.attrs).toEqual(before.attrs)
    expect(p.talentGrants).toHaveLength(1)
    const publicGrant = publicTalentPlayer(p).talentGrants![0]
    expect(publicGrant.hidden).toEqual({})
    expect(publicGrant.hiddenImproved).toBe(true)
    expect(Object.keys(p.talentGrants![0].hidden).length).toBeGreaterThan(0)
    expect(snapshot.candidate.ceilings).toEqual(before.ceilings)
    expect(personalHiddenCeilingsOf(snapshot.candidate)).toEqual(personalHiddenCeilingsOf(before))
    expect(createTrainingSession(p, 43).candidate.ceilings).toEqual(p.ceilings)
    const game = { roster: [p], season: { index: 7, startedAt: 1 }, freeStars: [], training: { [p.id]: snapshot } } as unknown as GameState
    expect(deliverTalentNews(game, ledger)).toBe(true)
    expect(deliverTalentNews(game, ledger)).toBe(false)
    const incoming = structuredClone(game)
    incoming.localTalents = ledger
    incoming.roster[0] = before
    incoming.training[p.id]!.candidate.talentGrants = p.talentGrants
    preserveTalents(game, incoming)
    expect(incoming.localTalents).toBeUndefined()
    expect(incoming.roster[0].talentGrants).toEqual(p.talentGrants)
    expect(incoming.roster[0].ceilings).toEqual(p.ceilings)
    expect(incoming.training[p.id]!.candidate.talentGrants).toBeUndefined()
    const regen = makeRegen(p, { seed: 11 })
    expect(regen.talentGrants).toBeUndefined()
    expect(regen.talentWatch).toBeUndefined()
    expect(talentEligible(regen)).toBe(false)
  })
})
