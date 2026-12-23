import {
  addAmbitionContribution,
  advanceAmbition,
  ambitionTotal,
  createAmbitionLedger,
  createRelationshipLedger,
  markRelationshipRootResolved,
  relationshipTotal,
  type AmbitionLedger,
} from './satisfaction-contributions.ts'
import {
  recordPromisedAppearance,
  SATISFACTION_ROLE_MIN_SHARE,
  type PlayingTimePromise,
  type RenewalPromise,
  type SeasonGoalPromise,
} from './satisfaction-promises.ts'
import type { ReleasePromise } from './satisfaction-release.ts'

export type SatisfactionRole = 'star' | 'first-team' | 'rotation' | 'prospect' | null
export type SatisfactionBand = 'happy' | 'stable' | 'unhappy' | 'critical'
export type SatisfactionConcernKind = 'playing-time' | 'ambition' | 'blocked-transfer' | 'broken-promise' | 'renewal'
export type SatisfactionConcernStatus = 'open' | 'discussing' | 'monitoring' | 'resolved'

export type SatisfactionGamePoint = {
  season: number
  /** Official club match sequence. Real wall-clock time never drives playing-time deadlines. */
  matchSequence: number
  worldDay: number
}

export type SatisfactionConcern = {
  id: string
  kind: SatisfactionConcernKind
  status: SatisfactionConcernStatus
  opened: SatisfactionGamePoint
  rootCauseId: string
  sourceEventIds: string[]
  /** Number of future official matches the manager has to respond. */
  respondByMatchSequence: number
  /** A successful dialogue choice starts a per-concern cooldown. */
  nextDiscussibleMatchSequence: number
  activePromiseId?: string
  escalationApplied: boolean
  lastExplanationMatchSequence?: number
  explainedUntilMatchSequence?: number
}

export type SatisfactionPromiseSet = {
  playingTime: PlayingTimePromise[]
  seasonGoals: SeasonGoalPromise[]
  releases: ReleasePromise[]
  renewals: RenewalPromise[]
}

export type SatisfactionTransferRequest = {
  concernId: string
  opened: SatisfactionGamePoint
  status: 'active' | 'withdrawn'
  /** Consecutive official matches at 60+ after the root cause was resolved. */
  withdrawStreak?: number
}

export type SatisfactionHistoryEntry = {
  eventId: string
  at: SatisfactionGamePoint
  reasonCodes: string[]
  before: number
  after: number
}

export type SatisfactionState = {
  version: 1
  rulesVersion: number
  clubId: string
  playerId: string
  membershipId: string
  revision: number
  joined: SatisfactionGamePoint
  clock: SatisfactionGamePoint
  role: SatisfactionRole
  score: number
  band: SatisfactionBand
  pendingBand?: { band: SatisfactionBand; matches: number }
  criticalStreak?: number
  factors: { results: number; playingTime: number; ambition: number; relationship: number }
  ledgers: { ambition: AmbitionLedger; relationship: AmbitionLedger }
  appearances: { matchId: string; minuteShare: number }[]
  exemptAppearances?: { matchId: string }[]
  promises: SatisfactionPromiseSet
  concerns: SatisfactionConcern[]
  transferRequest?: SatisfactionTransferRequest
  history: SatisfactionHistoryEntry[]
  roleWarning: boolean
  /** Persist separately from presentation history; do not prune while events can be retried. */
  settledMatchIds: string[]
  /** Eligible league appearances per season, used to scale board contributions. */
  leagueMatchesBySeason?: Record<number, number>
}

export type SatisfactionMatch = {
  derby?: boolean
  id: string
  competition: 'league' | 'season-cup' | 'friendly' | 'pve'
  result: 'win' | 'draw' | 'loss'
  participation: 'eligible' | 'exempt' | 'unknown'
  /** Display minutes; an injury-adjusted denominator must come from authoritative evidence. */
  playedMinutes: number | null
  availableMinutes: number | null
  season?: number
  sequence?: number
  worldDay?: number
}

export { SATISFACTION_ROLE_MIN_SHARE } from './satisfaction-promises.ts'
/** 开球时体能低于此值且本场未出场（0 分钟）视为低体能保护性轮休，豁免计入出场分母。 */
export const SATISFACTION_FATIGUE_REST_CONDITION = 75
const roles: readonly SatisfactionRole[] = [null, 'prospect', 'star', 'first-team', 'rotation']
const bands: readonly SatisfactionBand[] = ['happy', 'stable', 'unhappy', 'critical']
const concernKinds: readonly SatisfactionConcernKind[] = ['playing-time', 'ambition', 'blocked-transfer', 'broken-promise', 'renewal']
const concernStatuses: readonly SatisfactionConcernStatus[] = ['open', 'discussing', 'monitoring', 'resolved']

const clamp = (value: number, min: number, max: number): number => Math.max(min, Math.min(max, value))
const round = (value: number): number => Math.round(value * 100) / 100
const validId = (id: unknown): id is string => typeof id === 'string' && id.trim().length > 0

function validPoint(point: SatisfactionGamePoint | undefined): boolean {
  return !!point && Number.isSafeInteger(point.season) && point.season > 0
    && Number.isSafeInteger(point.matchSequence) && point.matchSequence >= 0
    && Number.isFinite(point.worldDay) && point.worldDay >= 0
}

export function createSatisfaction(
  clubId: string,
  playerId: string,
  membershipId: string,
  role: SatisfactionRole,
  options?: { season?: number; matchSequence?: number; worldDay?: number },
): SatisfactionState {
  if (!validId(clubId) || !validId(playerId) || !validId(membershipId) || !roles.includes(role)) {
    throw new Error('Invalid satisfaction identity or role')
  }
  const season = options?.season ?? 1
  const matchSequence = options?.matchSequence ?? 0
  const worldDay = options?.worldDay ?? 0
  if (!Number.isSafeInteger(season) || season < 1 || !Number.isSafeInteger(matchSequence) || matchSequence < 0
    || !Number.isFinite(worldDay) || worldDay < 0) throw new Error('Invalid satisfaction clock')
  const point = { season, matchSequence, worldDay }
  return {
    version: 1,
    rulesVersion: 1,
    clubId,
    playerId,
    membershipId,
    revision: 0,
    joined: { ...point },
    clock: { ...point },
    role,
    score: 70,
    band: 'stable',
    factors: { results: 0, playingTime: 0, ambition: 0, relationship: 0 },
    ledgers: { ambition: createAmbitionLedger(), relationship: createRelationshipLedger() },
    appearances: [],
    promises: { playingTime: [], seasonGoals: [], releases: [], renewals: [] },
    concerns: [],
    history: [],
    roleWarning: false,
    settledMatchIds: [],
    leagueMatchesBySeason: {},
  }
}

/** Fills fields added after the first shadow release without touching existing values. */
export function normalizeSatisfaction(state: SatisfactionState): SatisfactionState {
  if (!state || state.version !== 1) throw new Error('Unsupported satisfaction version')
  const next = state as SatisfactionState & Partial<SatisfactionState>
  next.rulesVersion ??= 1
  next.revision ??= 0
  next.joined ??= { season: 1, matchSequence: 0, worldDay: 0 }
  next.clock ??= { ...next.joined }
  next.ledgers ??= { ambition: createAmbitionLedger(), relationship: createRelationshipLedger() }
  next.ledgers.ambition ??= createAmbitionLedger()
  next.ledgers.relationship ??= createRelationshipLedger()
  next.appearances ??= []
  next.promises ??= { playingTime: [], seasonGoals: [], releases: [], renewals: [] }
  next.promises.playingTime ??= []
  next.promises.seasonGoals ??= []
  next.promises.releases ??= []
  next.promises.renewals ??= []
  next.concerns ??= []
  next.history ??= []
  next.settledMatchIds ??= []
  next.roleWarning ??= false
  next.leagueMatchesBySeason ??= {}
  return next
}

export function validateSatisfaction(state: SatisfactionState): void {
  if (state.version !== 1) throw new Error('Unsupported satisfaction version')
  if (!validId(state.clubId) || !validId(state.playerId) || !validId(state.membershipId)) throw new Error('Invalid satisfaction identity')
  if (!Number.isFinite(state.score) || state.score < 0 || state.score > 100) throw new Error('Invalid satisfaction score')
  if (!bands.includes(state.band)) throw new Error('Invalid satisfaction band')
  if (!roles.includes(state.role)) throw new Error('Invalid satisfaction role')
  if (!validPoint(state.joined) || !validPoint(state.clock)) throw new Error('Invalid satisfaction clock')
  const factors = state.factors
  if (!factors || !Number.isFinite(factors.results) || factors.results < -8 || factors.results > 8
    || !Number.isFinite(factors.playingTime) || factors.playingTime < -20 || factors.playingTime > 4
    || !Number.isFinite(factors.ambition) || factors.ambition < -15 || factors.ambition > 10
    || !Number.isFinite(factors.relationship) || factors.relationship < -30 || factors.relationship > 10) {
    throw new Error('Invalid satisfaction factors')
  }
  if (!Array.isArray(state.appearances) || state.appearances.length > 10
    || state.appearances.some(item => !validId(item.matchId) || !Number.isFinite(item.minuteShare) || item.minuteShare < 0 || item.minuteShare > 1)) {
    throw new Error('Invalid satisfaction appearances')
  }
  if (!Array.isArray(state.settledMatchIds) || state.settledMatchIds.some(id => !validId(id))) throw new Error('Invalid settlement ledger')
  if (!Array.isArray(state.concerns) || state.concerns.some(concern =>
    !validId(concern.id) || !concernKinds.includes(concern.kind) || !concernStatuses.includes(concern.status)
    || !validPoint(concern.opened) || !Number.isSafeInteger(concern.respondByMatchSequence)
    || !Number.isSafeInteger(concern.nextDiscussibleMatchSequence) || !Array.isArray(concern.sourceEventIds))) {
    throw new Error('Invalid satisfaction concerns')
  }
  if (!state.promises || !Array.isArray(state.promises.playingTime) || !Array.isArray(state.promises.seasonGoals)
    || !Array.isArray(state.promises.releases) || !Array.isArray(state.promises.renewals)) throw new Error('Invalid satisfaction promises')
  if (state.pendingBand && (!bands.includes(state.pendingBand.band) || !Number.isSafeInteger(state.pendingBand.matches))) throw new Error('Invalid satisfaction band timer')
  if (state.criticalStreak !== undefined && (!Number.isSafeInteger(state.criticalStreak) || state.criticalStreak < 0)) throw new Error('Invalid critical streak')
  if (state.exemptAppearances !== undefined && (!Array.isArray(state.exemptAppearances) || state.exemptAppearances.length > 10)) throw new Error('Invalid exempt appearances')
  const expectedScore = round(clamp(70 + factors.results + factors.playingTime + factors.ambition + factors.relationship, 0, 100))
  if (Math.abs(state.score - expectedScore) > 0.05) throw new Error('Inconsistent satisfaction score')
}

function nextBand(state: SatisfactionState): void {
  const { score, band } = state
  let target: SatisfactionBand | undefined
  let needed = 2
  if (band !== 'critical' && score < 35) { target = 'critical'; needed = 3 }
  else if (band === 'critical' && score >= 40) target = 'unhappy'
  else if (band === 'unhappy' && score >= 60) target = 'stable'
  else if ((band === 'stable' || band === 'happy') && score < 55) target = 'unhappy'
  else if (band === 'happy' && score < 75) target = 'stable'
  else if (band === 'stable' && score >= 80) target = 'happy'
  if (!target) { delete state.pendingBand; return }
  const matches = state.pendingBand?.band === target ? state.pendingBand.matches + 1 : 1
  if (matches >= needed) { state.band = target; delete state.pendingBand }
  else state.pendingBand = { band: target, matches }
}

export function recomputeSatisfaction(state: SatisfactionState): void {
  state.factors.ambition = ambitionTotal(state.ledgers.ambition)
  state.factors.relationship = relationshipTotal(state.ledgers.relationship)
  const f = state.factors
  state.score = round(clamp(70 + f.results + f.playingTime + f.ambition + f.relationship, 0, 100))
}

function pushHistory(state: SatisfactionState, eventId: string, before: number, reasonCodes: string[]): void {
  state.history.push({ eventId, at: { ...state.clock }, reasonCodes: [...reasonCodes], before: round(before), after: round(state.score) })
  state.history = state.history.slice(-50)
}

function openConcernId(state: SatisfactionState, kind: SatisfactionConcernKind, rootCauseId: string): string {
  return `concern:${state.membershipId}:${kind}:${rootCauseId}`
}

export function openSatisfactionConcern(
  state: SatisfactionState,
  input: { kind: SatisfactionConcernKind; rootCauseId: string; sourceEventId: string; respondByMatches?: number; activePromiseId?: string },
): SatisfactionConcern | undefined {
  if (!validId(input.rootCauseId) || !validId(input.sourceEventId)) throw new Error('Invalid concern evidence')
  const active = activeSatisfactionConcern(state, input.kind, input.rootCauseId)
  if (active) {
    if (!active.sourceEventIds.includes(input.sourceEventId)) active.sourceEventIds.push(input.sourceEventId)
    if (input.activePromiseId) active.activePromiseId = input.activePromiseId
    return active
  }
  const baseId = openConcernId(state, input.kind, input.rootCauseId)
  let id = baseId
  let existing = state.concerns.find(concern => concern.id === baseId)
  if (existing?.status === 'resolved') {
    id = `${baseId}:${state.clock.matchSequence}`
    existing = state.concerns.find(concern => concern.id === id)
  }
  if (existing) {
    if (!existing.sourceEventIds.includes(input.sourceEventId)) existing.sourceEventIds.push(input.sourceEventId)
    if (input.activePromiseId) existing.activePromiseId = input.activePromiseId
    return existing
  }
  const concern: SatisfactionConcern = {
    id,
    kind: input.kind,
    status: 'open',
    opened: { ...state.clock },
    rootCauseId: input.rootCauseId,
    sourceEventIds: [input.sourceEventId],
    respondByMatchSequence: state.clock.matchSequence + (input.respondByMatches ?? 2),
    nextDiscussibleMatchSequence: state.clock.matchSequence,
    ...(input.activePromiseId ? { activePromiseId: input.activePromiseId } : {}),
    escalationApplied: false,
  }
  state.concerns.push(concern)
  return concern
}

export function resolveSatisfactionConcern(state: SatisfactionState, concernId: string, sourceEventId: string): boolean {
  const concern = state.concerns.find(item => item.id === concernId)
  if (!concern || concern.status === 'resolved') return false
  concern.status = 'resolved'
  if (!concern.sourceEventIds.includes(sourceEventId)) concern.sourceEventIds.push(sourceEventId)
  state.ledgers.relationship = markRelationshipRootResolved(state.ledgers.relationship, concern.id)
  state.ledgers.relationship = markRelationshipRootResolved(state.ledgers.relationship, concern.rootCauseId)
  return true
}

/** A request is withdrawn only after the root cause is resolved and the score stays at 60+ for three matches. */
export function updateSatisfactionTransferRequest(state: SatisfactionState): boolean {
  const request = state.transferRequest
  if (!request || request.status !== 'active') return false
  const concern = state.concerns.find(item => item.id === request.concernId)
  if (!concern || concern.status !== 'resolved' || state.score < 60) {
    if (request.withdrawStreak) {
      request.withdrawStreak = 0
      return true
    }
    return false
  }
  request.withdrawStreak = (request.withdrawStreak ?? 0) + 1
  if (request.withdrawStreak >= 3) {
    request.status = 'withdrawn'
    return true
  }
  return true
}

export function activeSatisfactionConcern(state: SatisfactionState, kind: SatisfactionConcernKind, rootCauseId?: string): SatisfactionConcern | undefined {
  return state.concerns.find(concern => concern.kind === kind && concern.status !== 'resolved'
    && (rootCauseId === undefined || concern.rootCauseId === rootCauseId))
}

export function addRelationshipContribution(
  state: SatisfactionState,
  input: { sourceId: string; rootId: string; points: number; eventId: string; reasonCodes?: string[]; resolved?: boolean },
): boolean {
  const before = state.score
  const hasOpenRoot = state.concerns.some(concern =>
    concern.status !== 'resolved' && (concern.id === input.rootId || concern.rootCauseId === input.rootId))
  const resolved = input.resolved ?? !(input.points < 0 && hasOpenRoot)
  const result = addAmbitionContribution(state.ledgers.relationship, input.sourceId, input.points, input.rootId, { resolved })
  if (!result.changed) return false
  state.ledgers.relationship = result.ledger
  state.revision++
  recomputeSatisfaction(state)
  pushHistory(state, input.eventId, before, input.reasonCodes ?? ['relationship-event'])
  return true
}

export function addAmbitionContributionToSatisfaction(
  state: SatisfactionState,
  input: { sourceId: string; rootId: string; points: number; eventId: string; reasonCodes?: string[] },
): boolean {
  const before = state.score
  const result = addAmbitionContribution(state.ledgers.ambition, input.sourceId, input.points, input.rootId)
  if (!result.changed) return false
  state.ledgers.ambition = result.ledger
  state.revision++
  recomputeSatisfaction(state)
  pushHistory(state, input.eventId, before, input.reasonCodes ?? ['ambition-event'])
  return true
}

/** Called after a manager dialogue choice or a contract renewal event. */
export function replaceSatisfactionRole(state: SatisfactionState, role: SatisfactionRole): void {
  if (!roles.includes(role)) throw new Error('Invalid satisfaction role')
  state.role = role
  state.roleWarning = false
  state.revision++
}

/**
 * Pure match reducer. Callers must provide a locked membership and authoritative match evidence.
 * It advances the official-match clock exactly once per match ID and never reads system time.
 */
export function settleSatisfactionMatch(previous: SatisfactionState, event: SatisfactionMatch): { state: SatisfactionState; changed: boolean } {
  if (previous.version !== 1) throw new Error('Unsupported satisfaction version')
  const source = normalizeSatisfaction(structuredClone(previous))
  validateSatisfaction(source)
  if (!validId(event.id) || !['league', 'season-cup', 'friendly', 'pve'].includes(event.competition)
    || !['win', 'draw', 'loss'].includes(event.result)
    || !['eligible', 'exempt', 'unknown'].includes(event.participation)) throw new Error('Invalid match evidence')
  if (event.competition === 'friendly' || event.competition === 'pve' || source.settledMatchIds.includes(event.id)) {
    return { state: previous, changed: false }
  }
  const { playedMinutes: played, availableMinutes: available } = event
  if (event.participation === 'eligible') {
    if (played === null || available === null || !Number.isFinite(played) || !Number.isFinite(available)
      || played < 0 || available <= 0 || played > available || available > 120) throw new Error('Invalid appearance minutes')
  } else if (played !== null || available !== null) throw new Error('Inconsistent appearance evidence')
  if (event.season !== undefined && (!Number.isSafeInteger(event.season) || event.season < 1)) throw new Error('Invalid match season')
  if (event.sequence !== undefined && (!Number.isSafeInteger(event.sequence) || event.sequence < 1)) throw new Error('Invalid match sequence')
  if (event.worldDay !== undefined && (!Number.isFinite(event.worldDay) || event.worldDay < 0)) throw new Error('Invalid match world day')

  const state = source
  const before = state.score
  const sequence = event.sequence !== undefined
    ? Math.max(state.clock.matchSequence + 1, event.sequence)
    : state.clock.matchSequence + 1
  state.clock = {
    season: event.season ?? state.clock.season,
    matchSequence: sequence,
    worldDay: event.worldDay ?? state.clock.worldDay,
  }
  state.revision++
  state.settledMatchIds.push(event.id)
  if (event.competition === 'league' && event.participation === 'eligible') {
    const season = event.season ?? state.clock.season
    state.leagueMatchesBySeason![season] = (state.leagueMatchesBySeason![season] ?? 0) + 1
  }
  const weight = played !== null && played > 0 ? 1 : 0.5
  const derby = event.derby && (event.season ?? 0) >= 7
  const delta = event.result === 'win' ? (derby ? 4 : 2) : event.result === 'loss' ? (derby ? -3 : -2) : 0
  state.factors.results = round(clamp(0.8 * state.factors.results + weight * delta, -8, 8))

  const minuteShare = event.participation === 'eligible' && played !== null && available !== null ? played / available : null
  if (event.participation === 'exempt') {
    state.exemptAppearances = [...(state.exemptAppearances ?? []), { matchId: event.id }].slice(-10)
  }
  if (minuteShare !== null) {
    state.appearances.push({ matchId: event.id, minuteShare })
    state.appearances = state.appearances.slice(-10)
    const role = state.role
    if (role && role !== 'prospect') {
      const threshold = SATISFACTION_ROLE_MIN_SHARE[role]
      const share = state.appearances.reduce((sum, item) => sum + item.minuteShare, 0) / state.appearances.length
      state.roleWarning = state.appearances.length >= 6 && share < threshold - 0.05
      if (state.appearances.length >= 10) {
        const target = share >= threshold ? 4 : share >= threshold - 0.05 ? 0
          : -20 * clamp((threshold - 0.05 - share) / threshold, 0, 1)
        state.factors.playingTime = round(state.factors.playingTime + clamp(target - state.factors.playingTime, -2, 2))
        if (share < threshold - 0.05) {
          openSatisfactionConcern(state, {
            kind: 'playing-time',
            rootCauseId: `role:${role}`,
            sourceEventId: `match:${event.id}`,
            respondByMatches: 2,
          })
        } else if (share >= threshold) {
          const concern = activeSatisfactionConcern(state, 'playing-time', `role:${role}`)
          if (concern) resolveSatisfactionConcern(state, concern.id, `match:${event.id}`)
        }
      }
    }
  }

  for (const promise of state.promises.playingTime) {
    if (promise.status !== 'active') continue
    const result = recordPromisedAppearance(promise, {
      matchId: event.id,
      sequence,
      participation: event.participation,
      minuteShare: minuteShare === null ? null : round(minuteShare),
    })
    if (!result.changed) continue
    const index = state.promises.playingTime.indexOf(promise)
    state.promises.playingTime[index] = result.promise
    if (result.promise.status === 'fulfilled' || result.promise.status === 'breached') {
      if (result.promise.status === 'fulfilled' && result.promise.concernId) {
        resolveSatisfactionConcern(state, result.promise.concernId, `promise:${result.promise.id}`)
      } else if (result.promise.status === 'breached' && result.promise.concernId) {
        const concern = state.concerns.find(item => item.id === result.promise.concernId)
        if (concern && concern.status !== 'resolved') {
          concern.status = 'open'
          delete concern.activePromiseId
          concern.respondByMatchSequence = sequence + 2
          concern.escalationApplied = false
          const evId = `promise:${result.promise.id}:breached`
          if (!concern.sourceEventIds.includes(evId)) concern.sourceEventIds.push(evId)
        }
      }
      addRelationshipContribution(state, {
        sourceId: `promise:${result.promise.id}:${result.promise.status}`,
        rootId: result.promise.concernId ?? result.promise.id,
        points: result.promise.status === 'fulfilled' ? 4 : -10,
        eventId: `promise:${result.promise.id}:${result.promise.status}`,
        reasonCodes: [result.promise.status === 'fulfilled' ? 'promise-fulfilled' : 'promise-breached'],
        resolved: result.promise.status === 'fulfilled',
      })
    }
  }

  for (const promise of state.promises.renewals) {
    if (promise.status !== 'active' || promise.deadlineMatchSequence === undefined || sequence < promise.deadlineMatchSequence) continue
    const index = state.promises.renewals.indexOf(promise)
    state.promises.renewals[index] = { ...promise, status: 'breached', signedEventId: `renewal-expired:${event.id}` }
    const concern = promise.concernId ? state.concerns.find(item => item.id === promise.concernId) : undefined
    if (concern && concern.status !== 'resolved') {
      concern.status = 'open'
      delete concern.activePromiseId
      concern.respondByMatchSequence = sequence + 2
      concern.escalationApplied = false
      const evId = `renewal:${promise.id}:expired`
      if (!concern.sourceEventIds.includes(evId)) concern.sourceEventIds.push(evId)
    }
    addRelationshipContribution(state, {
      sourceId: `renewal:${promise.id}:breached`,
      rootId: promise.concernId ?? promise.id,
      points: -10,
      eventId: `renewal:${promise.id}:breached`,
      reasonCodes: ['promise-breached'],
      resolved: false,
    })
  }

  for (const concern of state.concerns) {
    if (concern.status === 'discussing' && concern.explainedUntilMatchSequence !== undefined && sequence >= concern.explainedUntilMatchSequence && !concern.activePromiseId) {
      concern.status = 'open'
      concern.respondByMatchSequence = Math.max(concern.respondByMatchSequence, sequence + 1)
    }
  }

  state.ledgers.ambition = advanceAmbition(state.ledgers.ambition, event.id).ledger
  state.ledgers.relationship = advanceAmbition(state.ledgers.relationship, event.id).ledger

  recomputeSatisfaction(state)
  updateSatisfactionTransferRequest(state)
  pushHistory(state, `match:${event.id}`, before, [
    `result:${event.result}`,
    `participation:${event.participation}`,
    ...(minuteShare === null ? [] : [`minute-share:${round(minuteShare)}`]),
  ])
  nextBand(state)
  state.criticalStreak = state.band === 'critical' ? (state.criticalStreak ?? 0) + 1 : 0
  validateSatisfaction(state)
  return { state, changed: true }
}
