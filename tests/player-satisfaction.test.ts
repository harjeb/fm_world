import { describe, expect, it } from 'vitest'
import { createSatisfaction, settleSatisfactionMatch } from '../src/game/satisfaction.ts'

const match = (id: string, overrides: Partial<Parameters<typeof settleSatisfactionMatch>[1]> = {}) => ({
  id, competition: 'league' as const, result: 'loss' as const,
  participation: 'eligible' as const, playedMinutes: 0, availableMinutes: 90,
  ...overrides,
})

describe('player satisfaction match settlement', () => {
  it('bounds loss streaks and does not mutate its input or settle a match twice', () => {
    const initial = createSatisfaction('club', 'player', 'membership', null)
    let state = initial
    for (let i = 0; i < 20; i++) state = settleSatisfactionMatch(state, match(String(i))).state
    expect(initial.score).toBe(70)
    expect(state.factors.results).toBeGreaterThanOrEqual(-8)
    expect(state.score).toBeGreaterThanOrEqual(62)
    expect(settleSatisfactionMatch(state, match('19')).changed).toBe(false)
    expect(settleSatisfactionMatch(state, match('19')).state).toEqual(state)
  })

  it('warns after six eligible matches and penalizes only from ten', () => {
    let state = createSatisfaction('club', 'player', 'membership', 'first-team')
    for (let i = 0; i < 6; i++) state = settleSatisfactionMatch(state, match(String(i))).state
    expect(state.roleWarning).toBe(true)
    expect(state.factors.playingTime).toBe(0)
    for (let i = 6; i < 10; i++) state = settleSatisfactionMatch(state, match(String(i))).state
    expect(state.factors.playingTime).toBe(-2)
    expect(state.appearances).toHaveLength(10)
  })

  it('excludes injured and unknown samples, but counts a healthy omission as zero', () => {
    let state = createSatisfaction('club', 'player', 'membership', 'star')
    state = settleSatisfactionMatch(state, match('injured', { participation: 'exempt', playedMinutes: null, availableMinutes: null })).state
    state = settleSatisfactionMatch(state, match('unknown', { participation: 'unknown', playedMinutes: null, availableMinutes: null })).state
    state = settleSatisfactionMatch(state, match('omitted')).state
    expect(state.appearances).toEqual([{ matchId: 'omitted', minuteShare: 0 }])
    expect(state.factors.results).toBeLessThan(0)
  })

  it('normalizes 90 and 120 minute appearances, including injury time available', () => {
    let state = createSatisfaction('club', 'player', 'membership', 'rotation')
    state = settleSatisfactionMatch(state, match('a', { playedMinutes: 45, availableMinutes: 90 })).state
    state = settleSatisfactionMatch(state, match('b', { playedMinutes: 60, availableMinutes: 120 })).state
    state = settleSatisfactionMatch(state, match('c', { playedMinutes: 10, availableMinutes: 60 })).state
    expect(state.appearances.map(a => a.minuteShare)).toEqual([0.5, 0.5, 10 / 60])
  })

  it('ignores non-official matches and rejects invalid or contradictory evidence', () => {
    const state = createSatisfaction('club', 'player', 'membership', 'rotation')
    expect(settleSatisfactionMatch(state, match('friendly', { competition: 'friendly' })).changed).toBe(false)
    expect(() => settleSatisfactionMatch(state, match('bad', { playedMinutes: NaN }))).toThrow()
    expect(() => settleSatisfactionMatch(state, match('bad', { playedMinutes: 100 }))).toThrow()
    expect(() => settleSatisfactionMatch(state, match('bad', { participation: 'exempt', playedMinutes: 10 }))).toThrow()
  })

  it('requires consecutive official matches before changing band and recovers gradually', () => {
    let state = createSatisfaction('club', 'player', 'membership', 'star')
    for (let i = 0; i < 18; i++) state = settleSatisfactionMatch(state, match(`loss-${i}`)).state
    expect(state.band).toBe('unhappy')
    const old = state.factors.playingTime
    for (let i = 0; i < 10; i++) state = settleSatisfactionMatch(state, match(`win-${i}`, { result: 'win', playedMinutes: 90 })).state
    expect(state.factors.playingTime).toBeGreaterThan(old)
    expect(state.band).toBe('stable')
  })

  it('keeps prospect and unknown roles free of playing-time penalties', () => {
    for (const role of ['prospect', null] as const) {
      let state = createSatisfaction('club', 'player', 'membership', role)
      for (let i = 0; i < 20; i++) state = settleSatisfactionMatch(state, match(String(i))).state
      expect(state.factors.playingTime).toBe(0)
      expect(state.roleWarning).toBe(false)
    }
  })

  it('does not silently propagate corrupt or future-version state', () => {
    const state = createSatisfaction('club', 'player', 'membership', 'star')
    expect(() => settleSatisfactionMatch({ ...state, factors: { ...state.factors, results: NaN } }, match('1'))).toThrow()
    expect(() => settleSatisfactionMatch({ ...state, version: 2 as 1 }, match('1'))).toThrow()
  })

  it('uses stamina-calibrated playing-time thresholds (star 50%, first-team 38%, rotation 15%)', () => {
    // 绝对核心：10 场每场踢 45 分钟（50%）应达标不扣分且加正向角色分
    let star = createSatisfaction('club', 'star', 'm-star', 'star')
    for (let i = 0; i < 10; i++) star = settleSatisfactionMatch(star, match(`s-${i}`, { result: 'draw', playedMinutes: 45 })).state
    expect(star.roleWarning).toBe(false)
    expect(star.factors.playingTime).toBeGreaterThan(0)

    // 常规首发：10 场每场踢 35 分钟（38.9% >= 38%）应达标不触发诉求
    let firstTeam = createSatisfaction('club', 'ft', 'm-ft', 'first-team')
    for (let i = 0; i < 10; i++) firstTeam = settleSatisfactionMatch(firstTeam, match(`f-${i}`, { result: 'draw', playedMinutes: 35 })).state
    expect(firstTeam.roleWarning).toBe(false)
    expect(firstTeam.factors.playingTime).toBeGreaterThan(0)
    expect(firstTeam.concerns).toHaveLength(0)

    // 重要轮换：10 场每场替补 15 分钟（16.7% >= 15%）应达标
    let rotation = createSatisfaction('club', 'rot', 'm-rot', 'rotation')
    for (let i = 0; i < 10; i++) rotation = settleSatisfactionMatch(rotation, match(`r-${i}`, { result: 'draw', playedMinutes: 15 })).state
    expect(rotation.roleWarning).toBe(false)
    expect(rotation.factors.playingTime).toBeGreaterThan(0)
  })
})
