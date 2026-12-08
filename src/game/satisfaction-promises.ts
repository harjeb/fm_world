export type PromiseStatus = 'active' | 'fulfilled' | 'breached'
export type PlayingRole = 'star' | 'first-team' | 'rotation'
export type GoalCriterion =
  | { kind: 'champion' }
  | { kind: 'promoted' }
  | { kind: 'not-relegated' }
  | { kind: 'max-rank'; maxRank: number }

export type PlayingTimePromise = {
  version: 1
  id: string
  membershipId: string
  role: PlayingRole
  targetShare: number
  startSequence: number
  status: PromiseStatus
  progress: { matches: number; minuteShareSum: number; matchIds: string[]; lastSequence: number }
}

export type SeasonGoalPromise = {
  version: 1
  id: string
  membershipId: string
  season: number
  competitionId: string
  rulesVersion: number
  criterion: GoalCriterion
  status: PromiseStatus
  settledEventId?: string
}

export type SeasonGoalEvidence = {
  eventId: string
  season: number
  competitionId: string
  rulesVersion: number
  final: boolean
  rank: number | null
  promoted: boolean | null
  relegated: boolean | null
}

const roleTarget: Record<PlayingRole, number> = { star: 0.7, 'first-team': 0.55, rotation: 0.25 }
const validId = (id: string): boolean => typeof id === 'string' && id.trim().length > 0
const positiveInteger = (value: number): boolean => Number.isSafeInteger(value) && value > 0

/** Start counting with the next eligible official match, never the match before the promise. */
export function createPlayingTimePromise(id: string, membershipId: string, role: PlayingRole, startSequence: number): PlayingTimePromise {
  if (!validId(id) || !validId(membershipId) || !Object.hasOwn(roleTarget, role) || !Number.isSafeInteger(startSequence) || startSequence < 0) {
    throw new Error('Invalid playing-time promise')
  }
  return { version: 1, id, membershipId, role, targetShare: roleTarget[role], startSequence, status: 'active',
    progress: { matches: 0, minuteShareSum: 0, matchIds: [], lastSequence: startSequence } }
}

export function recordPromisedAppearance(promise: PlayingTimePromise, evidence: {
  matchId: string
  sequence: number
  participation: 'eligible' | 'exempt' | 'unknown'
  minuteShare: number | null
}): { promise: PlayingTimePromise; changed: boolean } {
  if (promise.version !== 1) throw new Error('Unsupported promise version')
  if (!validId(evidence.matchId) || !positiveInteger(evidence.sequence)
    || !['eligible', 'exempt', 'unknown'].includes(evidence.participation)) throw new Error('Invalid appearance evidence')
  if (evidence.participation === 'eligible') {
    if (evidence.minuteShare === null || !Number.isFinite(evidence.minuteShare) || evidence.minuteShare < 0 || evidence.minuteShare > 1) throw new Error('Invalid minute share')
  } else if (evidence.minuteShare !== null) throw new Error('Inconsistent appearance evidence')
  if (promise.status !== 'active' || evidence.sequence <= promise.startSequence || promise.progress.matchIds.includes(evidence.matchId)
    || evidence.participation !== 'eligible') return { promise, changed: false }
  if (evidence.sequence <= promise.progress.lastSequence) throw new Error('Out-of-order appearance evidence')
  const next = structuredClone(promise)
  next.progress.matchIds.push(evidence.matchId)
  next.progress.lastSequence = evidence.sequence
  next.progress.matches++
  next.progress.minuteShareSum += evidence.minuteShare!
  if (next.progress.matches === 5) {
    next.status = next.progress.minuteShareSum / 5 >= next.targetShare ? 'fulfilled' : 'breached'
  }
  return { promise: next, changed: true }
}

export function createSeasonGoalPromise(id: string, membershipId: string, season: number, competitionId: string, rulesVersion: number, criterion: GoalCriterion): SeasonGoalPromise {
  if (!validId(id) || !validId(membershipId) || !validId(competitionId) || !positiveInteger(season) || !positiveInteger(rulesVersion)
    || !criterion || !['champion', 'promoted', 'not-relegated', 'max-rank'].includes(criterion.kind)
    || (criterion.kind === 'max-rank' && !positiveInteger(criterion.maxRank))) throw new Error('Invalid season goal')
  return { version: 1, id, membershipId, season, competitionId, rulesVersion, criterion: structuredClone(criterion), status: 'active' }
}

/** The caller must persist the promise and its ambition contribution atomically. */
export function settleSeasonGoalPromise(promise: SeasonGoalPromise, evidence: SeasonGoalEvidence): {
  promise: SeasonGoalPromise; changed: boolean; ambitionDelta: number
} {
  if (promise.version !== 1) throw new Error('Unsupported promise version')
  if (!validId(evidence.eventId) || !positiveInteger(evidence.season) || !validId(evidence.competitionId)
    || !positiveInteger(evidence.rulesVersion) || typeof evidence.final !== 'boolean'
    || (evidence.rank !== null && !positiveInteger(evidence.rank))
    || (evidence.promoted !== null && typeof evidence.promoted !== 'boolean')
    || (evidence.relegated !== null && typeof evidence.relegated !== 'boolean')) throw new Error('Invalid season evidence')
  if (promise.status !== 'active' || !evidence.final || evidence.season !== promise.season || evidence.competitionId !== promise.competitionId) {
    return { promise, changed: false, ambitionDelta: 0 }
  }
  if (evidence.rulesVersion !== promise.rulesVersion) throw new Error('Season rules version mismatch')
  let fulfilled: boolean | null = null
  switch (promise.criterion.kind) {
    case 'champion': fulfilled = evidence.rank === null ? null : evidence.rank === 1; break
    case 'max-rank': fulfilled = evidence.rank === null ? null : evidence.rank <= promise.criterion.maxRank; break
    case 'promoted': fulfilled = evidence.promoted; break
    case 'not-relegated': fulfilled = evidence.relegated === null ? null : !evidence.relegated; break
  }
  if (fulfilled === null) return { promise, changed: false, ambitionDelta: 0 }
  return { promise: { ...promise, status: fulfilled ? 'fulfilled' : 'breached', settledEventId: evidence.eventId },
    changed: true, ambitionDelta: fulfilled ? 6 : -8 }
}
