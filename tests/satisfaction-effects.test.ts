import { afterAll, afterEach, describe, expect, it } from 'vitest'
import {
  SATISFACTION_EFFECTS_VERSION,
  SATISFACTION_EFFECT_THRESHOLD,
  SATISFACTION_MAX_COMBINED_BUDGET,
  SATISFACTION_MAX_EXECUTION_PENALTY,
  SATISFACTION_MAX_VARIANCE_BUDGET,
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
import { ensureSatisfaction } from '../src/game/satisfaction-game.ts'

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
})
