import { describe, expect, it } from 'vitest'
import { createWorldGame } from '../src/game/world.ts'
import { economyOf } from '../src/game/economy.ts'
import { ensureYouth } from '../src/game/youth.ts'
import {
  pickYouthIntakePositions,
  setYouthScoutRegion,
  YOUTH_REGION_SWITCH_COST,
} from '../src/game/youth-regions.ts'
import {
  dismissClubStaff,
  ensureStaffMarket,
  hireClubStaff,
  renewClubStaff,
  staffAwayComposureBonus,
  staffInjuryDurationMultiplier,
  staffScoutingTimeMultiplier,
  staffSellPriceMultiplier,
} from '../src/game/club-staff.ts'

describe('S7 Global Youth Scouting Regions', () => {
  it('allows 1 free switch per season in S7+, charges 200k for extra switch, and shifts intake position pool', () => {
    const game = createWorldGame(8801, undefined, '青训联')
    ensureYouth(game, Date.now())
    economyOf(game).balance = 1_000_000

    // Locked before S7
    game.season.index = 6
    if (game.world) game.world.seasonIndex = 6
    expect(setYouthScoutRegion(game, 'gk_cradle').ok).toBe(false)

    // Unlocked in S7: first switch is free
    game.season.index = 7
    if (game.world) game.world.seasonIndex = 7
    const r1 = setYouthScoutRegion(game, 'gk_cradle')
    expect(r1.ok).toBe(true)
    if (r1.ok) expect(r1.cost).toBe(0)
    expect(economyOf(game).balance).toBe(1_000_000)

    // GK cradle generates multiple GKs while preserving recruitPosition at slot 0
    game.youth!.recruitPosition = 'CF'
    const gkPositions = pickYouthIntakePositions(game.youth!, 1, 5, 7)
    expect(gkPositions[0]).toBe('CF')
    const gkCount = gkPositions.filter((p) => p === 'GK').length
    expect(gkCount).toBeGreaterThanOrEqual(2)

    // Second switch in same season costs 200k
    const r2 = setYouthScoutRegion(game, 'south_america')
    expect(r2.ok).toBe(true)
    if (r2.ok) expect(r2.cost).toBe(YOUTH_REGION_SWITCH_COST)
    expect(economyOf(game).balance).toBe(1_000_000 - YOUTH_REGION_SWITCH_COST)

    const saPositions = pickYouthIntakePositions(game.youth!, 1, 5, 7)
    expect(saPositions[0]).toBe('CF')
    expect(saPositions.slice(1).every((p) => ['LWF', 'RWF', 'SS', 'AMF', 'CMF', 'CF'].includes(p))).toBe(true)
  })
})

describe('S7 Club Staff / Coaching Team', () => {
  it('reprices existing offers without rerolling them and charges 5M up front for five stars', () => {
    const game = createWorldGame(8803)
    game.season.index = game.world!.seasonIndex = 7
    const state = ensureStaffMarket(game)
    const [elite, senior] = state.market
    Object.assign(elite, { stars: 5, signingFee: 7_500_000, seasonSalary: 4_500_000 })
    Object.assign(senior, { stars: 4, signingFee: 3_800_000, seasonSalary: 2_200_000 })
    const ids = state.market.map(c => c.id)
    expect(ensureStaffMarket(game).market.map(c => c.id)).toEqual(ids)
    expect(elite.signingFee + elite.seasonSalary).toBe(5_000_000)
    expect(senior.signingFee + senior.seasonSalary).toBeLessThan(5_000_000)
    economyOf(game).balance = 4_999_999
    expect(hireClubStaff(game, elite.id).ok).toBe(false)
    economyOf(game).balance = 9_500_000
    expect(hireClubStaff(game, elite.id)).toMatchObject({ ok: true, cost: 5_000_000 })
    expect(renewClubStaff(game, elite.role)).toMatchObject({ ok: true, cost: 4_500_000 })
    expect(economyOf(game).balance).toBe(0)
  })

  it('supports market generation, hire, bounded effects, renew, dismiss, and season expiry', () => {
    const game = createWorldGame(8802, undefined, '教练联')
    economyOf(game).balance = 50_000_000

    // Neutral before S7
    game.season.index = 6
    if (game.world) game.world.seasonIndex = 6
    expect(staffScoutingTimeMultiplier(game)).toBe(1)
    expect(staffSellPriceMultiplier(game)).toBe(1)
    expect(staffAwayComposureBonus(game)).toBe(0)

    // S7 market has 12 candidates (3 per role)
    game.season.index = 7
    if (game.world) game.world.seasonIndex = 7
    const state = ensureStaffMarket(game)
    expect(state.market.length).toBe(12)

    const scoutCand = state.market.find((c) => c.role === 'chief_scout')!
    const negCand = state.market.find((c) => c.role === 'negotiation_director')!
    const physioCand = state.market.find((c) => c.role === 'physio_director')!

    const bal0 = economyOf(game).balance
    const hiredScout = hireClubStaff(game, scoutCand.id)
    expect(hiredScout.ok).toBe(true)
    if (hiredScout.ok) {
      expect(economyOf(game).balance).toBe(bal0 - (scoutCand.signingFee + scoutCand.seasonSalary))
      expect(hiredScout.staff.expiresSeason).toBe(7 + scoutCand.contractSeasons - 1)
    }
    expect(staffScoutingTimeMultiplier(game)).toBeLessThan(1)
    expect(staffScoutingTimeMultiplier(game)).toBeGreaterThanOrEqual(0.7)

    expect(hireClubStaff(game, negCand.id).ok).toBe(true)
    expect(staffSellPriceMultiplier(game)).toBeGreaterThan(1)
    expect(staffSellPriceMultiplier(game)).toBeLessThanOrEqual(1.04)

    expect(hireClubStaff(game, physioCand.id).ok).toBe(true)
    expect(staffInjuryDurationMultiplier(game)).toBeLessThan(1)
    expect(staffInjuryDurationMultiplier(game)).toBeGreaterThanOrEqual(0.8)

    // Renew extends expiresSeason by 1
    const prevExp = game.staff!.slots.chief_scout!.expiresSeason
    const renewed = renewClubStaff(game, 'chief_scout')
    expect(renewed.ok).toBe(true)
    expect(game.staff!.slots.chief_scout!.expiresSeason).toBe(prevExp + 1)

    // Dismiss deducts buyout and clears slot
    const balBeforeDismiss = economyOf(game).balance
    const dismissed = dismissClubStaff(game, 'negotiation_director')
    expect(dismissed.ok).toBe(true)
    if (dismissed.ok) {
      expect(dismissed.buyout).toBeGreaterThan(0)
      expect(economyOf(game).balance).toBe(balBeforeDismiss - dismissed.buyout)
    }
    expect(game.staff!.slots.negotiation_director).toBeUndefined()
    expect(staffSellPriceMultiplier(game)).toBe(1)

    // Market must not refill mid-season when all candidates in the current season have been hired
    game.staff!.market = []
    expect(ensureStaffMarket(game).market.length).toBe(0)

    // Expiry cleanup when advancing past expiresSeason
    const farFuture = prevExp + 5
    game.season.index = farFuture
    if (game.world) game.world.seasonIndex = farFuture
    ensureStaffMarket(game)
    expect(game.staff!.slots.chief_scout).toBeUndefined()
    expect(staffScoutingTimeMultiplier(game)).toBe(1)
    expect(game.staff!.market.length).toBe(12)
  })

  it('preserves legitimate tracked breakthrough ceilings above 1500 when syncYouthCeilings runs', async () => {
    const { syncYouthCeilings } = await import('../src/game/youth.ts')
    const game = createWorldGame(8803, undefined, '青训突破FC')
    const player = structuredClone(game.roster.find(p => p.positions.GK === 0)!)
    player.ceilings.shooting = 1600
    player.attrBreakthroughCounts = { shooting: 1 }
    player.attrBreakthroughBonus = { shooting: 100 }
    // Unbacked value above 1500 must still be clamped back to 1500
    player.ceilings.passing = 1750
    syncYouthCeilings(player, false)
    expect(player.ceilings.shooting).toBe(1600)
    expect(player.ceilings.passing).toBe(1500)
  })
})
