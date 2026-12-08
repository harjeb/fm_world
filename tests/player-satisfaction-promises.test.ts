import { describe, expect, it } from 'vitest'
import {
  createPlayingTimePromise,
  createSeasonGoalPromise,
  recordPromisedAppearance,
  settleSeasonGoalPromise,
} from '../src/game/satisfaction-promises.ts'
import { createReleasePromise, resolveReleasePromise } from '../src/game/satisfaction-release.ts'

describe('satisfaction promises', () => {
  it('counts only future eligible appearances, once each, and fulfills on the fifth', () => {
    let promise = createPlayingTimePromise('p1', 'membership', 'first-team', 10)
    promise = recordPromisedAppearance(promise, { matchId: 'before', sequence: 10, participation: 'eligible', minuteShare: 1 }).promise
    promise = recordPromisedAppearance(promise, { matchId: 'injured', sequence: 11, participation: 'exempt', minuteShare: null }).promise
    expect(promise.progress.matches).toBe(0)
    for (let i = 1; i <= 5; i++) {
      const evidence = { matchId: `match-${i}`, sequence: 10 + i, participation: 'eligible' as const, minuteShare: 0.6 }
      promise = recordPromisedAppearance(promise, evidence).promise
      expect(recordPromisedAppearance(promise, evidence).changed).toBe(false)
    }
    expect(promise.status).toBe('fulfilled')
    expect(promise.progress.matches).toBe(5)
    expect(promise.progress.minuteShareSum).toBeCloseTo(3)
  })

  it('breaches once after five insufficient appearances and ignores further events', () => {
    let promise = createPlayingTimePromise('p1', 'membership', 'star', 0)
    for (let i = 1; i <= 5; i++) promise = recordPromisedAppearance(promise, { matchId: `${i}`, sequence: i, participation: 'eligible', minuteShare: 0.2 }).promise
    expect(promise.status).toBe('breached')
    expect(recordPromisedAppearance(promise, { matchId: '6', sequence: 6, participation: 'eligible', minuteShare: 1 }).changed).toBe(false)
  })

  it('rejects invalid evidence without mutating the original promise', () => {
    const promise = createPlayingTimePromise('p1', 'membership', 'rotation', 0)
    expect(() => recordPromisedAppearance(promise, { matchId: 'a', sequence: 1, participation: 'eligible', minuteShare: NaN })).toThrow()
    expect(() => recordPromisedAppearance(promise, { matchId: 'a', sequence: 1, participation: 'exempt', minuteShare: 0 })).toThrow()
    expect(promise.progress.matches).toBe(0)
  })

  it('waits for a final authoritative matching season and competition', () => {
    const promise = createSeasonGoalPromise('goal', 'membership', 2, 'division', 1, { kind: 'promoted' })
    const evidence = { eventId: 'final', season: 2, competitionId: 'division', rulesVersion: 1, final: false, rank: 1, promoted: true, relegated: false }
    expect(settleSeasonGoalPromise(promise, evidence).changed).toBe(false)
    expect(settleSeasonGoalPromise(promise, { ...evidence, final: true, season: 3 }).changed).toBe(false)
    expect(settleSeasonGoalPromise(promise, { ...evidence, final: true, competitionId: 'other' }).changed).toBe(false)
    const done = settleSeasonGoalPromise(promise, { ...evidence, final: true })
    expect(done.promise.status).toBe('fulfilled')
    expect(done.ambitionDelta).toBe(6)
    expect(settleSeasonGoalPromise(done.promise, { ...evidence, final: true }).changed).toBe(false)
  })

  it('does not invent missing promotion or relegation results and settles each criterion explicitly', () => {
    const base = { eventId: 'final', season: 2, competitionId: 'division', rulesVersion: 1, final: true, rank: 3, promoted: null, relegated: null }
    const promotion = createSeasonGoalPromise('a', 'membership', 2, 'division', 1, { kind: 'promoted' })
    expect(settleSeasonGoalPromise(promotion, base).changed).toBe(false)
    expect(settleSeasonGoalPromise(promotion, { ...base, promoted: false }).ambitionDelta).toBe(-8)
    const survival = createSeasonGoalPromise('b', 'membership', 2, 'division', 1, { kind: 'not-relegated' })
    expect(settleSeasonGoalPromise(survival, base).changed).toBe(false)
    expect(settleSeasonGoalPromise(survival, { ...base, relegated: false }).promise.status).toBe('fulfilled')
    const rank = createSeasonGoalPromise('c', 'membership', 2, 'division', 1, { kind: 'max-rank', maxRank: 2 })
    expect(settleSeasonGoalPromise(rank, base).promise.status).toBe('breached')
    const champion = createSeasonGoalPromise('d', 'membership', 2, 'division', 1, { kind: 'champion' })
    expect(settleSeasonGoalPromise(champion, { ...base, rank: 1 }).promise.status).toBe('fulfilled')
  })

  it('rejects invalid goal terms and unsupported evidence versions', () => {
    expect(() => createSeasonGoalPromise('id', 'membership', 1, 'league', 1, { kind: 'max-rank', maxRank: 0 })).toThrow()
    const promise = createSeasonGoalPromise('id', 'membership', 1, 'league', 1, { kind: 'champion' })
    expect(() => settleSeasonGoalPromise(promise, { eventId: 'x', season: 1, competitionId: 'league', rulesVersion: 2, final: true, rank: 1, promoted: false, relegated: false })).toThrow()
  })
})

describe('release promises', () => {
  const terms = { minGuaranteedFee: 100, minUpfrontFee: 50, buyerRule: 'higher-tier' as const, allowLoan: false }
  const offer = { offerId: 'offer', windowId: 'window', buyerClubId: 'buyer', buyerIsHigherTier: true, guaranteedFee: 100, upfrontFee: 50, loan: false, valid: true, actionable: true, notified: true }

  it('breaches only when the manager rejects an actionable qualifying offer', () => {
    const promise = createReleasePromise('p', 'membership', 'window', terms)
    const result = resolveReleasePromise(promise, { kind: 'manager-rejected', offer })
    expect(result.promise.status).toBe('breached')
    expect(result.promise.resolutionCode).toBe('manager-rejected')
    expect(resolveReleasePromise(result.promise, { kind: 'manager-rejected', offer }).changed).toBe(false)
    expect(promise.status).toBe('active')
  })

  it('does not treat an ineligible, withdrawn, unnotified or unqualified offer as a breach', () => {
    const promise = createReleasePromise('p', 'membership', 'window', terms)
    for (const invalid of [{ valid: false }, { actionable: false }, { notified: false }, { buyerIsHigherTier: false }, { guaranteedFee: 99 }, { upfrontFee: 49 }, { loan: true }]) {
      expect(resolveReleasePromise(promise, { kind: 'manager-rejected', offer: { ...offer, ...invalid } }).changed).toBe(false)
    }
  })

  it('closes a window with no qualifying offer without granting a completed-transfer reward', () => {
    const promise = createReleasePromise('p', 'membership', 'window', terms)
    const result = resolveReleasePromise(promise, { kind: 'window-closed', windowId: 'window', pendingTransaction: false, pendingQualifyingOffer: false })
    expect(result.promise.status).toBe('fulfilled')
    expect(result.promise.resolutionCode).toBe('no-qualifying-offer')
    expect(result.relationshipDelta).toBe(0)
    expect(resolveReleasePromise(promise, { kind: 'window-closed', windowId: 'window', pendingTransaction: true, pendingQualifyingOffer: false }).changed).toBe(false)
    expect(resolveReleasePromise(promise, { kind: 'window-closed', windowId: 'window', pendingTransaction: false, pendingQualifyingOffer: true }).changed).toBe(false)
  })

  it('validates named buyers and only counts completed transfers', () => {
    const promise = createReleasePromise('p', 'membership', 'window', { ...terms, buyerRule: 'named-clubs', buyerClubIds: ['buyer'] })
    expect(resolveReleasePromise(promise, { kind: 'transfer-completed', offer: { ...offer, buyerClubId: 'another' } }).changed).toBe(false)
    const done = resolveReleasePromise(promise, { kind: 'transfer-completed', offer })
    expect(done.promise.status).toBe('fulfilled')
    expect(done.relationshipDelta).toBe(4)
    expect(() => createReleasePromise('p', 'membership', 'window', { ...terms, buyerRule: 'named-clubs', buyerClubIds: [] })).toThrow()
  })
})
