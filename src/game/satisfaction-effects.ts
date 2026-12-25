/**
 * D5 比赛快照与执行效应。
 *
 * 规则（docs/player-satisfaction-design.md 第 19 节）：
 * - 只有满意度低于 55 的球员才进入快照；高满意度不获得额外战力。
 * - executionPenalty 最大 0.03，varianceBudget 最大 0.02，合计参数预算不超过 0.05。
 * - 随机浮动使用独立派生随机数，不消费比赛共享 RNG；默认与执行效应一同开启（可在测试/消融脚本中切换）。
 * - 旧快照没有 `satisfaction` 字段时逐位保持旧行为。
 */
import type { MatchPlayerState } from './match/types.ts'
import type { GameState } from './types.ts'
import { derivedRng } from './rng.ts'

export const SATISFACTION_EFFECTS_VERSION = 1
export const SATISFACTION_MAX_EXECUTION_PENALTY = 0.03
export const SATISFACTION_MAX_VARIANCE_BUDGET = 0.02
export const SATISFACTION_MAX_COMBINED_BUDGET = 0.05
export const SATISFACTION_EFFECT_THRESHOLD = 55
/** 满意度临界线（不满 → 危机），低于此值比赛属性加速下滑。 */
export const SATISFACTION_CRITICAL_THRESHOLD = 35
/** 满意度跌到 35（不满下沿）时的最大比赛属性折扣：-12%。 */
export const SATISFACTION_UNHAPPY_ATTR_PENALTY = 0.12
/** 满意度跌到 0（彻底罢工/崩溃）时的最大比赛属性折扣：-28%。 */
export const SATISFACTION_MAX_ATTR_PENALTY = 0.28

export type SatisfactionMatchEffect = {
  effectsVersion: typeof SATISFACTION_EFFECTS_VERSION
  rulesVersion: number
  /** Locked display/internal score; only used for explanations and snapshot compatibility. */
  score: number
  executionPenalty: number
  varianceBudget: number
}

const clamp = (value: number, min: number, max: number): number => Math.max(min, Math.min(max, value))
const round4 = (value: number): number => Math.round(value * 10_000) / 10_000

let varianceEnabled = true
let executionEnabled = true

/** Toggle for independent derived-RNG variance; enabled by default for scores below 55. */
export function setSatisfactionVarianceEnabled(enabled: boolean): void {
  varianceEnabled = enabled
}

export function satisfactionVarianceEnabled(): boolean {
  return varianceEnabled
}

/** Release switch for tactical execution; enabled by default for scores below 55. */
export function setSatisfactionExecutionEnabled(enabled: boolean): void {
  executionEnabled = enabled
}

export function satisfactionExecutionEnabled(): boolean {
  return executionEnabled
}

/** Pure score → effect. Scores at or above 55 produce no entry, preserving the old baseline. */
export function satisfactionEffectForScore(score: number, rulesVersion = 1): SatisfactionMatchEffect | undefined {
  if (!Number.isFinite(score) || !Number.isFinite(rulesVersion) || rulesVersion < 1) return undefined
  if (score >= SATISFACTION_EFFECT_THRESHOLD || score < 0) return undefined
  const severity = clamp((SATISFACTION_EFFECT_THRESHOLD - score) / SATISFACTION_EFFECT_THRESHOLD, 0, 1)
  return {
    effectsVersion: SATISFACTION_EFFECTS_VERSION,
    rulesVersion,
    score,
    executionPenalty: executionEnabled ? round4(SATISFACTION_MAX_EXECUTION_PENALTY * severity) : 0,
    varianceBudget: varianceEnabled ? round4(SATISFACTION_MAX_VARIANCE_BUDGET * severity) : 0,
  }
}

export function validateSatisfactionMatchEffect(effect: SatisfactionMatchEffect): void {
  if (!effect || effect.effectsVersion !== SATISFACTION_EFFECTS_VERSION) throw new Error('Unsupported satisfaction effects version')
  if (!Number.isFinite(effect.rulesVersion) || effect.rulesVersion < 1) throw new Error('Invalid satisfaction rules version')
  if (!Number.isFinite(effect.score) || effect.score < 0 || effect.score >= SATISFACTION_EFFECT_THRESHOLD) throw new Error('Invalid satisfaction snapshot score')
  if (!Number.isFinite(effect.executionPenalty) || effect.executionPenalty < 0 || effect.executionPenalty > SATISFACTION_MAX_EXECUTION_PENALTY) throw new Error('Invalid execution penalty')
  if (!Number.isFinite(effect.varianceBudget) || effect.varianceBudget < 0 || effect.varianceBudget > SATISFACTION_MAX_VARIANCE_BUDGET) throw new Error('Invalid variance budget')
  if (effect.executionPenalty + effect.varianceBudget > SATISFACTION_MAX_COMBINED_BUDGET + 1e-9) throw new Error('Satisfaction parameter budget exceeded')
}

/** Frozen per-player snapshot for the player's club. AI clubs have no relationship yet. */
export function satisfactionMatchEffects(game: Pick<GameState, 'roster' | 'satisfaction'>): Record<string, SatisfactionMatchEffect> | undefined {
  if (!executionEnabled && !varianceEnabled) return undefined
  if (!game.satisfaction) return undefined
  const effects: Record<string, SatisfactionMatchEffect> = {}
  for (const player of game.roster) {
    const state = game.satisfaction[player.id]
    if (!state || state.version !== 1) continue
    const effect = satisfactionEffectForScore(state.score, state.rulesVersion ?? 1)
    if (effect) effects[player.id] = effect
  }
  return Object.keys(effects).length ? effects : undefined
}

/**
 * Applies the local relative parameter adjustment to one already-computed 0–1 probability.
 * `z` is an independent derived random value in [-1, 1], or undefined when variance is off.
 */
export function satisfactionProbability(
  base: number,
  effect: SatisfactionMatchEffect | undefined,
  z?: number,
  min = 0,
  max = 1,
): number {
  if (base <= 0) return 0
  if (!effect) return base
  validateSatisfactionMatchEffect(effect)
  const random = Number.isFinite(z) ? clamp(z!, -1, 1) : 0
  const factor = 1 - effect.executionPenalty + effect.varianceBudget * random
  return clamp(base * factor, min, max)
}

/**
 * 满意度对比赛内有效属性的倍率影响：
 * - >= 55：1.00（高满意度不额外加战力）
 * - 35 ~ 55（不满）：平滑下降至 0.88（-12%）
 * - 0 ~ 35（危机 / 罢工情绪）：加速下降至 0.72（-28%）
 */
export function satisfactionAttrMultiplier(effect: Pick<SatisfactionMatchEffect, 'score'> | undefined): number {
  if (!effect || !Number.isFinite(effect.score)) return 1
  const score = effect.score
  if (score >= SATISFACTION_EFFECT_THRESHOLD || score < 0) return 1
  if (score >= SATISFACTION_CRITICAL_THRESHOLD) {
    const t = clamp((SATISFACTION_EFFECT_THRESHOLD - score) / (SATISFACTION_EFFECT_THRESHOLD - SATISFACTION_CRITICAL_THRESHOLD), 0, 1)
    return round4(1 - SATISFACTION_UNHAPPY_ATTR_PENALTY * t)
  }
  const t = clamp((SATISFACTION_CRITICAL_THRESHOLD - score) / SATISFACTION_CRITICAL_THRESHOLD, 0, 1)
  return round4(1 - SATISFACTION_UNHAPPY_ATTR_PENALTY - (SATISFACTION_MAX_ATTR_PENALTY - SATISFACTION_UNHAPPY_ATTR_PENALTY) * t)
}

/** Independent named RNG; never touches the match's shared decision/result RNG. */
export function satisfactionVariance(
  seed: number,
  player: Pick<MatchPlayerState, 'id' | 'sourceId' | 'satisfaction'>,
  action: string,
  stableActionId: number,
): number | undefined {
  if (!player.satisfaction || player.satisfaction.varianceBudget <= 0) return undefined
  const rng = derivedRng(seed, 'satisfaction-variance', player.sourceId || player.id, action, stableActionId, player.satisfaction.effectsVersion)
  return rng.float() * 2 - 1
}
