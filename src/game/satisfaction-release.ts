import type { PromiseStatus } from './satisfaction-promises.ts'

export type ReleaseTerms = {
  minGuaranteedFee: number
  minUpfrontFee: number
  buyerRule: 'any-eligible' | 'higher-tier' | 'named-clubs'
  buyerClubIds?: string[]
  allowLoan: boolean
}

export type ReleasePromise = {
  version: 1
  kind: 'release'
  id: string
  membershipId: string
  concernId?: string
  windowId: string
  terms: ReleaseTerms
  status: PromiseStatus
  resolutionCode?: 'manager-rejected' | 'transfer-completed' | 'no-qualifying-offer'
  resolvedOfferId?: string
}

export type ReleaseOfferEvidence = {
  offerId: string
  windowId: string
  buyerClubId: string
  buyerIsHigherTier: boolean
  guaranteedFee: number
  upfrontFee: number
  loan: boolean
  valid: boolean
  actionable: boolean
  notified: boolean
}

export type ReleaseEvent =
  | { kind: 'manager-rejected' | 'transfer-completed'; offer: ReleaseOfferEvidence }
  | { kind: 'window-closed'; windowId: string; pendingTransaction: boolean; pendingQualifyingOffer: boolean }

const idValid = (id: string): boolean => typeof id === 'string' && id.trim().length > 0
const feeValid = (fee: number): boolean => Number.isSafeInteger(fee) && fee >= 0

export function createReleasePromise(id: string, membershipId: string, windowId: string, terms: ReleaseTerms, concernId?: string): ReleasePromise {
  if (!idValid(id) || !idValid(membershipId) || !idValid(windowId) || !terms
    || (concernId !== undefined && !idValid(concernId))
    || !feeValid(terms.minGuaranteedFee) || !feeValid(terms.minUpfrontFee) || terms.minUpfrontFee > terms.minGuaranteedFee
    || !['any-eligible', 'higher-tier', 'named-clubs'].includes(terms.buyerRule) || typeof terms.allowLoan !== 'boolean'
    || (terms.buyerRule === 'named-clubs' && (!Array.isArray(terms.buyerClubIds) || !terms.buyerClubIds.length || !terms.buyerClubIds.every(idValid)))) {
    throw new Error('Invalid release promise')
  }
  return { version: 1, kind: 'release', id, membershipId, ...(concernId ? { concernId } : {}), windowId, terms: structuredClone(terms), status: 'active' }
}

/** Events and their evidence are supplied by the authoritative transfer service, not the client. */
export function resolveReleasePromise(promise: ReleasePromise, event: ReleaseEvent): { promise: ReleasePromise; changed: boolean; relationshipDelta: number } {
  if (promise.version !== 1) throw new Error('Unsupported promise version')
  const unchanged = { promise, changed: false, relationshipDelta: 0 }
  if (promise.status !== 'active') return unchanged
  if (event.kind === 'window-closed') {
    if (!idValid(event.windowId) || typeof event.pendingTransaction !== 'boolean' || typeof event.pendingQualifyingOffer !== 'boolean') throw new Error('Invalid window evidence')
    if (event.windowId !== promise.windowId || event.pendingTransaction || event.pendingQualifyingOffer) return unchanged
    return { promise: { ...promise, status: 'fulfilled', resolutionCode: 'no-qualifying-offer' }, changed: true, relationshipDelta: 0 }
  }
  if (event.kind !== 'manager-rejected' && event.kind !== 'transfer-completed') throw new Error('Invalid release event')
  const o = event.offer
  if (!o || !idValid(o.offerId) || !idValid(o.windowId) || !idValid(o.buyerClubId) || !feeValid(o.guaranteedFee)
    || !feeValid(o.upfrontFee) || o.upfrontFee > o.guaranteedFee || typeof o.buyerIsHigherTier !== 'boolean'
    || typeof o.loan !== 'boolean' || typeof o.valid !== 'boolean' || typeof o.actionable !== 'boolean' || typeof o.notified !== 'boolean') throw new Error('Invalid offer evidence')
  const t = promise.terms
  if (o.windowId !== promise.windowId || !o.valid || !o.actionable || !o.notified || o.guaranteedFee < t.minGuaranteedFee || o.upfrontFee < t.minUpfrontFee
    || (o.loan && !t.allowLoan) || (t.buyerRule === 'higher-tier' && !o.buyerIsHigherTier)
    || (t.buyerRule === 'named-clubs' && !t.buyerClubIds?.includes(o.buyerClubId))) return unchanged
  const breached = event.kind === 'manager-rejected'
  return { promise: { ...promise, status: breached ? 'breached' : 'fulfilled', resolutionCode: event.kind, resolvedOfferId: o.offerId },
    changed: true, relationshipDelta: breached ? -10 : 4 }
}
