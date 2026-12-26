import { describe, expect, it } from 'vitest'
import { createWorldGame } from '../src/game/world.ts'
import { seedAIClubs } from '../src/game/ai-club.ts'
import { aiBuysLeft } from '../src/game/transfer-rules.ts'
import {
  evaluateSeasonTycoonTakeovers,
  isTycoonActive,
  pruneExpiredTycoons,
  TYCOON_EXTRA_SIGNING_QUOTA,
  TYCOON_GRANT_BY_TIER,
  TYCOON_WILLINGNESS_MULTIPLIER,
  tycoonWillingnessMultiplier,
} from '../src/game/ai-tycoon.ts'

describe('S7 AI Tycoon Takeover', () => {
  it('is inactive before season 7 and triggers 1-2 unowned non-Super-AI clubs in rounds 2-12 of S7+', () => {
    const game = createWorldGame(7701, undefined, '星辰FC')
    const world = game.world!
    const aiClubs = seedAIClubs(world, game.seed)

    // Before S7: no takeover
    world.seasonIndex = 6
    expect(evaluateSeasonTycoonTakeovers({ world, aiClubs, round: 6, seed: game.seed })).toEqual([])

    // In S7: run rounds 2..12
    world.seasonIndex = 7
    const balancesBefore = new Map(Object.entries(aiClubs).map(([id, st]) => [id, st.economy.balance]))
    const allEvents = []
    for (let r = 2; r <= 12; r += 1) {
      allEvents.push(...evaluateSeasonTycoonTakeovers({ world, aiClubs, round: r, seed: game.seed }))
    }

    expect(allEvents.length).toBeGreaterThanOrEqual(1)
    expect(allEvents.length).toBeLessThanOrEqual(2)

    const tiers = new Set<string>()
    for (const ev of allEvents) {
      expect(ev.clubId).not.toBe('player')
      expect(tiers.has(ev.tier)).toBe(false)
      tiers.add(ev.tier)

      const st = aiClubs[ev.clubId]
      expect(st.superAi).toBeUndefined()
      expect(isTycoonActive(st, 7)).toBe(true)
      expect(isTycoonActive(st, 8)).toBe(true)
      expect(isTycoonActive(st, 9)).toBe(false)
      expect(st.economy.balance).toBe((balancesBefore.get(ev.clubId) ?? 0) + TYCOON_GRANT_BY_TIER[ev.tier])
      expect(tycoonWillingnessMultiplier(st, 7)).toBe(TYCOON_WILLINGNESS_MULTIPLIER)
      expect(world.tycoons?.[ev.clubId]?.sponsorName).toBe(ev.takeover.sponsorName)
    }

    // Re-running round 12 does not trigger duplicates
    expect(evaluateSeasonTycoonTakeovers({ world, aiClubs, round: 12, seed: game.seed })).toEqual([])

    world.seasonIndex = 8
    for (let attempt = 0; attempt < 2; attempt++) {
      expect(evaluateSeasonTycoonTakeovers({ world, aiClubs, round: 1, seed: game.seed })).toEqual([])
      for (const ev of allEvents) {
        const initial = balancesBefore.get(ev.clubId)!
        expect(aiClubs[ev.clubId].economy.balance).toBe(initial + 2 * TYCOON_GRANT_BY_TIER[ev.tier])
      }
    }

    // Expiry cleanup in S9
    const pruned = pruneExpiredTycoons(aiClubs, 9)
    expect(pruned).toBe(allEvents.length)
    world.seasonIndex = 9
    expect(evaluateSeasonTycoonTakeovers({ world, aiClubs, round: 1, seed: game.seed })).toEqual([])
    expect(world.tycoons).toBeUndefined()
    for (const ev of allEvents) {
      expect(aiClubs[ev.clubId].tycoon).toBeUndefined()
      expect(aiClubs[ev.clubId].economy.balance).toBe(balancesBefore.get(ev.clubId)! + 2 * TYCOON_GRANT_BY_TIER[ev.tier])
    }
  })

  it('treats legacy first-season grants as paid and skips owned teams and already paid seasons', () => {
    const game = createWorldGame(7702)
    const world = game.world!
    const aiClubs = seedAIClubs(world, game.seed)
    const [club, managed] = Object.keys(aiClubs)
    const legacy = { startedSeason: 7, expiresSeason: 8, sponsorName: 'Test', grantAmount: 15_000_000, round: 5 }
    aiClubs[club].tycoon = { ...legacy }
    aiClubs[managed].tycoon = { ...legacy }
    const initial = aiClubs[club].economy.balance
    const managedInitial = aiClubs[managed].economy.balance
    const input = { world, aiClubs, round: 1, seed: game.seed, ownedClubIds: new Set([managed]) }
    world.seasonIndex = 7
    evaluateSeasonTycoonTakeovers(input)
    expect(aiClubs[club].economy.balance).toBe(initial)
    world.seasonIndex = 8
    evaluateSeasonTycoonTakeovers(input)
    expect(aiClubs[club].economy.balance).toBe(initial + legacy.grantAmount)
    expect(aiClubs[managed].economy.balance).toBe(managedInitial)
    const restored = structuredClone(input)
    evaluateSeasonTycoonTakeovers(restored)
    expect(restored.aiClubs[club].economy.balance).toBe(initial + legacy.grantAmount)
  })

  it('grants +2 seasonal signing quota in aiBuysLeft while tycoon is active and stops at 0 once exhausted', () => {
    const baseState = { transfers: { season: 7, bought: 9, half: 1 as const, halfBought: 9 } }
    const tycoonState = {
      ...baseState,
      tycoon: { startedSeason: 7, expiresSeason: 8, sponsorName: '星海主权体育基金', grantAmount: 35_000_000, round: 4 },
    }
    const normalLeft = aiBuysLeft(baseState, 7, 0, { round: 5, ignoreDaily: true })
    const tycoonLeft = aiBuysLeft(tycoonState, 7, 0, { round: 5, ignoreDaily: true })
    expect(tycoonLeft - normalLeft).toBe(TYCOON_EXTRA_SIGNING_QUOTA)

    // Regression: once halfBought reaches limit + 2 (12), remaining quota must drop to 0 instead of staying at +2 forever.
    const exhaustedHalf = {
      transfers: { season: 7, bought: 12, half: 1 as const, halfBought: 12 },
      tycoon: tycoonState.tycoon,
    }
    expect(aiBuysLeft(exhaustedHalf, 7, 0, { round: 5, ignoreDaily: true })).toBe(0)

    const exhaustedSeason = {
      transfers: { season: 7, bought: 22, half: 2 as const, halfBought: 10 },
      tycoon: tycoonState.tycoon,
    }
    expect(aiBuysLeft(exhaustedSeason, 7, 0, { round: 25, ignoreDaily: true })).toBe(0)
  })
})
