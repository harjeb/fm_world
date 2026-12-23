import { afterAll, afterEach, describe, expect, it } from 'vitest'
import {
  SATISFACTION_EFFECTS_VERSION,
  SATISFACTION_EFFECT_THRESHOLD,
  SATISFACTION_MAX_COMBINED_BUDGET,
  SATISFACTION_MAX_EXECUTION_PENALTY,
  SATISFACTION_MAX_VARIANCE_BUDGET,
  satisfactionAttrMultiplier,
  satisfactionEffectForScore,
  satisfactionExecutionEnabled,
  satisfactionMatchEffects,
  satisfactionProbability,
  satisfactionVariance,
  satisfactionVarianceEnabled,
  setSatisfactionVarianceEnabled,
  setSatisfactionExecutionEnabled,
  validateSatisfactionMatchEffect,
  type SatisfactionMatchEffect,
} from '../src/game/satisfaction-effects.ts'
import type { MatchPlayerState } from '../src/game/match/types.ts'
import { createInitialGame } from '../src/game/state.ts'
import {
  applyFinancialDistressSatisfaction,
  enforceRelationshipStrikeStatus,
  ensureSatisfaction,
  forcedStrikeListingPrice,
  isPlayerOnRelationshipStrike,
} from '../src/game/satisfaction-game.ts'
import { cancelPlayerListing, createPlayerListing, type FreeMarket } from '../src/game/auction.ts'
import { setPlayerTransferStatus } from '../src/game/transfer-selling.ts'
import { basePlayerMarketValue } from '../src/game/pricing.ts'
import { economyOf, payWageArrears, payWageBill } from '../src/game/economy.ts'
import { createInitialFfpState, FFP_SAFETY_FLOOR, settleRoundFfp, type FfpEvaluation } from '../src/game/ffp.ts'

afterEach(() => {
  setSatisfactionExecutionEnabled(true)
  setSatisfactionVarianceEnabled(true)
})
afterAll(() => {
  setSatisfactionExecutionEnabled(true)
  setSatisfactionVarianceEnabled(true)
})

describe('satisfaction match effects', () => {
  it('enables execution and variance by default, only creates bounded effects below 55, and never grants a high-satisfaction bonus', () => {
    expect(satisfactionExecutionEnabled()).toBe(true)
    expect(satisfactionVarianceEnabled()).toBe(true)
    expect(SATISFACTION_EFFECT_THRESHOLD).toBe(55)
    expect(satisfactionEffectForScore(70)).toBeUndefined()
    expect(satisfactionEffectForScore(55)).toBeUndefined()
    const mid = satisfactionEffectForScore(40)!
    expect(mid.executionPenalty).toBeCloseTo(0.03 * 15 / 55, 4)
    expect(mid.varianceBudget).toBeCloseTo(0.02 * 15 / 55, 4)
    setSatisfactionVarianceEnabled(false)
    expect(satisfactionEffectForScore(40)!.varianceBudget).toBe(0)
    setSatisfactionVarianceEnabled(true)
    const low = satisfactionEffectForScore(0)!
    expect(low.executionPenalty).toBe(SATISFACTION_MAX_EXECUTION_PENALTY)
    expect(low.varianceBudget).toBe(SATISFACTION_MAX_VARIANCE_BUDGET)
    expect(low.executionPenalty + low.varianceBudget).toBeLessThanOrEqual(SATISFACTION_MAX_COMBINED_BUDGET)
    expect(low.effectsVersion).toBe(SATISFACTION_EFFECTS_VERSION)
    validateSatisfactionMatchEffect(low)
    expect(() => validateSatisfactionMatchEffect({ ...low, effectsVersion: 2 as 1 })).toThrow()
    expect(() => validateSatisfactionMatchEffect({ ...low, executionPenalty: 0.04 })).toThrow()
    expect(() => validateSatisfactionMatchEffect({ ...low, varianceBudget: 0.03 })).toThrow()
    expect(() => validateSatisfactionMatchEffect({ ...low, score: 60 })).toThrow()
  })

  it('adjusts one probability locally and clamps the combined budget', () => {
    setSatisfactionVarianceEnabled(true)
    const effect = satisfactionEffectForScore(0)!
    expect(satisfactionProbability(0.6, undefined, -1)).toBe(0.6)
    expect(satisfactionProbability(0.6, effect, -1)).toBeCloseTo(0.6 * 0.95, 10)
    expect(satisfactionProbability(0.6, effect, 0)).toBeCloseTo(0.6 * 0.97, 10)
    expect(satisfactionProbability(0.6, effect, 1)).toBeCloseTo(0.6 * 0.99, 10)
    expect(satisfactionProbability(1.2, effect, 0, 0.05, 0.97)).toBeLessThanOrEqual(0.97)
    expect(satisfactionProbability(0.01, effect, -1, 0.05, 0.97)).toBe(0.05)
    expect(satisfactionProbability(0, effect, -1, 0.05, 0.97)).toBe(0)
  })

  it('creates a snapshot only for players below 55', () => {
    const game = createInitialGame(301)
    ensureSatisfaction(game)
    const low = game.roster[0]
    const high = game.roster[1]
    game.satisfaction![low.id].score = 20
    game.satisfaction![high.id].score = 90
    const effects = satisfactionMatchEffects(game)
    expect(effects?.[low.id]).toBeTruthy()
    expect(effects?.[high.id]).toBeUndefined()
    expect(Object.values(effects ?? {}).every(effect => effect.score < 55)).toBe(true)
    game.satisfaction![low.id].score = 90
    expect(satisfactionMatchEffects(game)).toBeUndefined()
  })

  it('uses an independent named RNG for variance and honors toggle overrides', () => {
    expect(satisfactionVarianceEnabled()).toBe(true)
    setSatisfactionVarianceEnabled(false)
    const withoutVariance = { id: 'p1', sourceId: 'p1', satisfaction: satisfactionEffectForScore(10) } as MatchPlayerState
    expect(satisfactionVariance(1234, withoutVariance, 'pass', 7)).toBeUndefined()
    setSatisfactionVarianceEnabled(true)
    expect(satisfactionVariance(1234, withoutVariance, 'pass', 7)).toBeUndefined()
    const player = { id: 'p1', sourceId: 'p1', satisfaction: satisfactionEffectForScore(10) } as MatchPlayerState
    const a = satisfactionVariance(1234, player, 'pass', 7)!
    const b = satisfactionVariance(1234, player, 'pass', 7)!
    const c = satisfactionVariance(1234, player, 'shot', 7)!
    expect(a).toBe(b)
    expect(a).toBeGreaterThanOrEqual(-1)
    expect(a).toBeLessThanOrEqual(1)
    expect(a).not.toBe(c)
    setSatisfactionVarianceEnabled(false)
    expect(satisfactionVariance(1234, player, 'pass', 7)).toBe(a)
    expect(satisfactionVariance(1234, { ...player, satisfaction: undefined } as MatchPlayerState, 'pass', 7)).toBeUndefined()
  })

  it('rejects a future effects version instead of silently applying the latest rule', () => {
    const future = { ...satisfactionEffectForScore(0), effectsVersion: 2 } as unknown as SatisfactionMatchEffect
    expect(() => satisfactionProbability(0.5, future)).toThrow()
  })

  it('reduces match attribute multiplier progressively when satisfaction drops below 55', () => {
    expect(satisfactionAttrMultiplier(undefined)).toBe(1)
    expect(satisfactionAttrMultiplier({ score: 70 })).toBe(1)
    expect(satisfactionAttrMultiplier({ score: 55 })).toBe(1)
    expect(satisfactionAttrMultiplier({ score: 45 })).toBeCloseTo(0.94, 4)
    expect(satisfactionAttrMultiplier({ score: 35 })).toBeCloseTo(0.88, 4)
    expect(satisfactionAttrMultiplier({ score: 0 })).toBeCloseTo(0.72, 4)
  })

  it('drops squad satisfaction rapidly on wage arrears and FFP arrears, and unlocks recovery once paid', () => {
    const game = createInitialGame(20260417)
    ensureSatisfaction(game)
    const p = game.roster[0]
    const initialScore = game.satisfaction![p.id].score
    const economy = economyOf(game)
    economy.balance = 0
    payWageBill(economy, 100_000)
    expect(economy.wageArrears).toBe(100_000)

    applyFinancialDistressSatisfaction(game, { season: 6, round: 1, hasWageArrears: true, hasFfpArrears: false })
    applyFinancialDistressSatisfaction(game, { season: 6, round: 2, hasWageArrears: true, hasFfpArrears: false })
    applyFinancialDistressSatisfaction(game, { season: 6, round: 3, hasWageArrears: true, hasFfpArrears: false })
    const afterArrears = game.satisfaction![p.id].score
    expect(afterArrears).toBeLessThanOrEqual(initialScore - 29)
    expect(afterArrears).toBeLessThan(55)
    expect(satisfactionAttrMultiplier(satisfactionEffectForScore(afterArrears))).toBeLessThan(0.92)

    // 还清欠薪后解除未解决锁
    economy.balance = 200_000
    expect(payWageArrears(game).ok).toBe(true)
    const entries = game.satisfaction![p.id].ledgers.relationship.entries.filter(e => e.rootId === 'financial:wage-arrears')
    expect(entries.length).toBe(3)
    expect(entries.every(e => e.resolved === true)).toBe(true)
  })

  it('removes FFP safety floor from the 3rd consecutive arrears round while never making balance negative', () => {
    const ffp = createInitialFfpState(6)
    const economy = {
      balance: FFP_SAFETY_FLOOR.champions + 50_000,
      fans: 100_000,
      lastIncomeRound: 0,
      lastRoundIncome: 0,
      facilities: { stadium: 5, training: 5, youth: 5, medical: 5, academy: 5, psychology: 5, tactics: 5, sportsLab: 5, allWeather: 5 },
    }
    const eval3 = {
      seasonIndex: 6,
      tier: 'champions' as const,
      enforced: true,
      capLimit: 750_000,
      totalCapHit: 2_000_000,
      ratio: 2.67,
      tierLevel: 3 as const,
      baseLuxuryTax: 2_000_000,
      luxuryTax: 2_000_000,
      revCutRate: 0.6,
      violationPointsAdded: 1,
      repeaterMultiplier: 1,
      transferBanned: false,
      loyalDiscountCount: 0,
      registeredIds: [],
      seniorRegisteredIds: [],
      homegrownExemptIds: [],
      u20ExemptIds: [],
      players: [],
    } satisfies FfpEvaluation

    // 第 1、2 轮保留安全垫
    settleRoundFfp({ ffp, economy, evaluation: eval3, round: 1, netIncome: 0, revenueWithheld: 0 })
    expect(economy.balance).toBe(FFP_SAFETY_FLOOR.champions)
    expect(ffp.consecutiveArrearsRounds).toBe(1)

    settleRoundFfp({ ffp, economy, evaluation: eval3, round: 2, netIncome: 0, revenueWithheld: 0 })
    expect(economy.balance).toBe(FFP_SAFETY_FLOOR.champions)
    expect(ffp.consecutiveArrearsRounds).toBe(2)

    // 第 3 轮连续欠税仍超帽：取消安全垫，余额扣至 0（绝不为负）
    settleRoundFfp({ ffp, economy, evaluation: eval3, round: 3, netIncome: 0, revenueWithheld: 0 })
    expect(economy.balance).toBe(0)
    expect(ffp.consecutiveArrearsRounds).toBe(3)
    expect((economy.ffpTaxArrears ?? 0)).toBeGreaterThan(0)
  })

  it('enforces personal strike and forced 80% base-value listing when relationship collapses into critical for 3+ matches', () => {
    const game = createInitialGame(20260418)
    ensureSatisfaction(game)
    // 选一名非门将球员，确保售出后仍满足 MIN_SQUAD 且可组合法首发
    const player = game.roster.find(p => p.positions.GK === 0 && !game.lineup.starters.some(s => s.playerId === p.id)) ?? game.roster[game.roster.length - 1]
    // 若阵容恰好 18 人，多克隆一名替补以通过 MIN_SQUAD 校验
    if (game.roster.length <= 18) {
      game.roster.push({ ...structuredClone(player), id: `${player.id}_extra`, name: '替补占位' })
    }
    const sat = game.satisfaction![player.id]
    sat.band = 'critical'
    sat.criticalStreak = 3
    sat.transferRequest = { concernId: 'c1', opened: { ...sat.clock }, status: 'active' }
    game.notForSalePlayerIds = [player.id]

    expect(isPlayerOnRelationshipStrike(game, player.id)).toBe(true)
    const expectedPrice = Math.max(10_000, Math.round(basePlayerMarketValue(player) * 0.8))
    expect(forcedStrikeListingPrice(player)).toBe(expectedPrice)

    // 自动解除非卖品并强制 80% 挂牌
    expect(enforceRelationshipStrikeStatus(game)).toBe(true)
    expect(game.notForSalePlayerIds ?? []).not.toContain(player.id)
    expect(player.transferSettings?.status).toBe('listed')
    expect(player.transferSettings?.askingPrice).toBe(expectedPrice)

    // 罢赛期间禁止设为非卖品或抬价
    expect(setPlayerTransferStatus(game, player.id, 'not-for-sale').ok).toBe(false)
    expect(setPlayerTransferStatus(game, player.id, 'listed', { askingPrice: expectedPrice + 50_000 }).ok).toBe(false)

    // 市场强制 80% 挂牌期间禁止手动撤回；解除罢赛后允许撤回
    const market: FreeMarket = { pool: [], auctions: [], log: [], version: 1 }
    const listed = createPlayerListing(market, game, 'acc-1', player.id, expectedPrice, Date.now(), { forcedByStrike: true })
    expect(listed.ok).toBe(true)
    expect(cancelPlayerListing(market, 'acc-1', player.id).ok).toBe(false)
    expect(cancelPlayerListing(market, 'acc-1', player.id, { allowForcedCancel: true }).ok).toBe(true)
  })
})
