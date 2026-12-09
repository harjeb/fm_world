import type { GameState, MatchRecord, Player, TransferOffer } from './types.ts'
import {
  createSatisfaction,
  normalizeSatisfaction,
  openSatisfactionConcern,
  resolveSatisfactionConcern,
  settleSatisfactionMatch,
  validateSatisfaction,
  type SatisfactionMatch,
  type SatisfactionState,
} from './satisfaction.ts'
import { createSeasonGoalPromise, createRenewalPromise, settleRenewalPromise } from './satisfaction-promises.ts'
import { createReleasePromise, resolveReleasePromise, type ReleaseEvent } from './satisfaction-release.ts'
import { applyBoardSatisfactionContribution, settleSatisfactionSeasonGoals } from './satisfaction-season.ts'
import { addRelationshipContribution } from './satisfaction.ts'
import { applySatisfactionDialogue, escalateOverdueSatisfactionConcerns, type SatisfactionDialogueChoice } from './satisfaction-dialogue.ts'

export type SatisfactionMatchSettlement = {
  matchId: string
  competition: 'league' | 'season-cup'
  result: 'win' | 'draw' | 'loss'
  season: number
  /** Players locked into this club's squad at kickoff. */
  lockedPlayers: readonly Player[]
  stats: MatchRecord['playerStats']
  unavailableIds: ReadonlySet<string>
  availableMinutes?: number
  worldDay?: number
}

const idValid = (id: unknown): id is string => typeof id === 'string' && id.trim().length > 0

function clockSequence(game: GameState): number {
  const season = game.season?.index ?? 1
  const matchday = game.season?.round ?? 1
  return Math.max(0, (season - 1) * 38 + matchday - 1)
}

function nextMembershipId(game: GameState, player: Player): string {
  const sequence = (game.satisfactionSeq = (game.satisfactionSeq ?? 0) + 1)
  const promise = player.contract?.promise
  const startSeason = promise?.startSeason ?? game.season?.index ?? 1
  const startRound = promise?.startRound ?? game.season?.round ?? 1
  return `m:${player.id}:${startSeason}:${startRound}:${sequence}`
}

function goalPromiseId(membershipId: string, season: number, competitionId: string): string {
  return `goal:${membershipId}:${season}:${competitionId}`
}

/**
 * Creates missing relationships for the current roster. Existing scores, promises and
 * history are never reset; a contract with a different membership ID starts a new spell.
 */
export function ensureSatisfaction(game: GameState): boolean {
  if (!Array.isArray(game.roster)) return false
  let changed = false
  const store = (game.satisfaction ??= {})
  const stableClubId = game.world?.clubs.find(club => club.id === 'player')?.squadKey ?? 'player'
  for (const player of game.roster) {
    const promise = player.contract?.promise
    const promiseMembership = promise?.membershipId
    let state: SatisfactionState | undefined = store[player.id]
    if (state && promiseMembership && state.membershipId !== promiseMembership) {
      state = undefined
      changed = true
    }
    if (state) {
      try {
        normalizeSatisfaction(state)
        validateSatisfaction(state)
      } catch {
        // Quarantine corrupt/future state instead of letting it break match settlement.
        delete store[player.id]
        state = undefined
        changed = true
      }
    }
    if (!state) {
      const membershipId = promiseMembership ?? nextMembershipId(game, player)
      if (promise && !promise.membershipId) {
        promise.membershipId = membershipId
        changed = true
      }
      state = createSatisfaction(stableClubId, player.id, membershipId, promise?.role ?? null, {
        season: promise?.startSeason ?? game.season?.index ?? 1,
        matchSequence: clockSequence(game),
        worldDay: 0,
      })
      store[player.id] = state
      changed = true
    }
    if (promise && !promise.membershipId) {
      promise.membershipId = state.membershipId
      changed = true
    }
    if (promise?.goal) {
      const id = goalPromiseId(state.membershipId, promise.goal.season, promise.goal.competitionId)
      const exists = state.promises.seasonGoals.some(item => item.id === id)
      if (!exists && promise.goal.season >= state.joined.season) {
        state.promises.seasonGoals.push(createSeasonGoalPromise(
          id,
          state.membershipId,
          promise.goal.season,
          promise.goal.competitionId,
          promise.goal.rulesVersion,
          promise.goal.criterion,
          promise.goal.option,
        ))
        changed = true
      }
    }
  }
  return changed
}

export function satisfactionStateOf(game: GameState, playerId: string): SatisfactionState | undefined {
  return game.satisfaction?.[playerId]
}

/** Removes stale relationships after a wholesale roster rebuild, keeping active loan-outs. */
export function pruneSatisfactionMemberships(game: GameState): boolean {
  if (!game.satisfaction) return false
  const own = new Set(game.roster.map(player => player.id))
  const loanedOut = new Set((game.transferLedger?.activeLoans ?? []).filter(loan => loan.fromClubId === 'player').map(loan => loan.playerId))
  let changed = false
  for (const playerId of Object.keys(game.satisfaction)) {
    if (own.has(playerId) || loanedOut.has(playerId)) continue
    delete game.satisfaction[playerId]
    changed = true
  }
  return changed
}

/** Ends a relationship when a player is permanently sold or released. */
export function endSatisfactionMembership(game: GameState, playerId: string): boolean {
  if (!game.satisfaction || !(playerId in game.satisfaction)) return false
  delete game.satisfaction[playerId]
  return true
}

function statMinutes(stats: MatchRecord['playerStats']): Map<string, number> {
  const minutes = new Map<string, number>()
  for (const stat of stats) {
    const id = stat.sourceId ?? stat.playerId.split(':').slice(1).join(':')
    minutes.set(id, Number.isFinite(stat.minutes) ? stat.minutes : 0)
  }
  return minutes
}

/**
 * Applies one official match to every locked player. Healthy players who were not
 * selected count as zero minutes; only authoritative injury/suspension evidence exempts them.
 */
export function settleSatisfactionForOfficialMatch(game: GameState, input: SatisfactionMatchSettlement): boolean {
  if (!idValid(input.matchId) || !['league', 'season-cup'].includes(input.competition)) throw new Error('Invalid official match')
  ensureSatisfaction(game)
  const store = game.satisfaction ?? {}
  const minutes = statMinutes(input.stats)
  let changed = false
  for (const player of input.lockedPlayers) {
    const state = store[player.id]
    if (!state) continue
    const exempt = input.unavailableIds.has(player.id)
    const available = input.availableMinutes ?? 90
    const rawPlayed = minutes.get(player.id) ?? 0
    const played = exempt ? null : Math.max(0, Math.min(available, rawPlayed))
    const event: SatisfactionMatch = {
      id: input.matchId,
      competition: input.competition,
      result: input.result,
      participation: exempt ? 'exempt' : 'eligible',
      playedMinutes: played,
      availableMinutes: exempt ? null : available,
      season: input.season,
      worldDay: input.worldDay ?? state.clock.worldDay,
    }
    let settled: ReturnType<typeof settleSatisfactionMatch>
    try {
      settled = settleSatisfactionMatch(state, event)
    } catch {
      // Invalid or future-version state must not abort the authoritative match.
      delete store[player.id]
      changed = true
      continue
    }
    if (!settled.changed) continue
    const next = settled.state
    escalateOverdueSatisfactionConcerns(next)
    store[player.id] = next
    changed = true
  }
  if (changed) game.satisfaction = store
  return changed
}

export type SatisfactionSeasonEnd = {
  season: number
  competitionId: string
  rank: number | null
  promoted: boolean | null
  relegated: boolean | null
  boardGrade?: 'S' | 'A' | 'B' | 'C' | 'D'
  boardEventId?: string
  eligibleLeagueMatchesById?: Readonly<Record<string, number>>
}

/** Settle personal goals and the board contribution only from final authoritative results. */
export function settleSatisfactionSeasonEnd(game: GameState, input: SatisfactionSeasonEnd): boolean {
  ensureSatisfaction(game)
  let changed = false
  const eventId = `season:${input.season}:${input.competitionId}`
  for (const [playerId, state] of Object.entries(game.satisfaction ?? {})) {
    const goals = settleSatisfactionSeasonGoals(state, {
      eventId,
      season: input.season,
      competitionId: input.competitionId,
      rulesVersion: 1,
      final: true,
      rank: input.rank,
      promoted: input.promoted,
      relegated: input.relegated,
    })
    if (goals.changed) changed = true
    const windowId = `window:${input.season}`
    for (const promise of goals.state.promises.releases) {
      if (promise.status !== 'active' || promise.windowId !== windowId) continue
      const pendingQualifyingOffer = (game.transferOffers ?? []).some(offer =>
        offer.playerId === playerId && offer.status === 'pending'
        && (offer.structured?.upfront ?? offer.amount) >= promise.terms.minGuaranteedFee)
      if (applySatisfactionReleaseEvent(game, playerId, {
        kind: 'window-closed', windowId, pendingTransaction: false, pendingQualifyingOffer,
      }).changed) changed = true
    }
    if (input.boardGrade && goals.state.joined.season <= input.season) {
      const applied = applyBoardSatisfactionContribution(goals.state, {
        season: input.season,
        grade: input.boardGrade,
        eventId: input.boardEventId ?? eventId,
        eligibleLeagueMatches: input.eligibleLeagueMatchesById?.[playerId] ?? goals.state.leagueMatchesBySeason?.[input.season],
      })
      if (applied) changed = true
    }
  }
  return changed
}

export type SatisfactionReleaseOffer = {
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

export function releaseWindowId(game: Pick<GameState, 'season' | 'world'>): string {
  return `window:${game.world?.seasonIndex ?? game.season?.index ?? 1}`
}

export function releaseOfferEvidence(game: GameState, offer: TransferOffer, buyerIsHigherTier: boolean): SatisfactionReleaseOffer {
  return {
    offerId: offer.id,
    windowId: releaseWindowId(game),
    buyerClubId: offer.clubId,
    buyerIsHigherTier,
    guaranteedFee: offer.structured?.upfront ?? offer.amount,
    upfrontFee: offer.structured?.upfront ?? offer.amount,
    loan: false,
    valid: offer.status === 'pending' && offer.amount > 0,
    actionable: true,
    notified: true,
  }
}

export function isHigherTierBuyer(ownTier: string | undefined, buyerTier: string | undefined): boolean {
  const rank = (tier: string | undefined): number => tier === 'champions' ? 3 : tier === 'division1' ? 2 : tier === 'division2' ? 1 : 0
  return rank(buyerTier) > rank(ownTier)
}

/** Resolve an active release promise from an authoritative manager response. */
export function applySatisfactionReleaseEvent(
  game: GameState,
  playerId: string,
  event: ReleaseEvent,
): { changed: boolean; relationshipDelta: number } {
  const state = game.satisfaction?.[playerId]
  if (!state) return { changed: false, relationshipDelta: 0 }
  let changed = false
  let delta = 0
  for (const promise of state.promises.releases) {
    if (promise.status !== 'active') continue
    const result = resolveReleasePromise(promise, event)
    if (!result.changed) continue
    const index = state.promises.releases.indexOf(promise)
    state.promises.releases[index] = result.promise
    delta += result.relationshipDelta
    if (result.relationshipDelta !== 0) {
      addRelationshipContribution(state, {
        sourceId: `release:${result.promise.id}:${result.promise.resolutionCode}`,
        rootId: result.promise.concernId ?? result.promise.id,
        points: result.relationshipDelta,
        eventId: `release:${result.promise.id}:${result.promise.resolutionCode}`,
        reasonCodes: [`release:${result.promise.resolutionCode}`],
      })
    }
    if (result.promise.status === 'breached') {
      openSatisfactionConcern(state, {
        kind: 'blocked-transfer',
        rootCauseId: `release:${result.promise.id}`,
        sourceEventId: `release:${result.promise.id}:rejected`,
        respondByMatches: 2,
        activePromiseId: result.promise.id,
      })
    } else if (result.promise.status === 'fulfilled' && result.promise.concernId) {
      resolveSatisfactionConcern(state, result.promise.concernId, `release:${result.promise.id}:${result.promise.resolutionCode}`)
    }
    changed = true
  }
  return { changed, relationshipDelta: delta }
}

/** A rejected high-value offer opens one blocked-transfer concern; re-sending the same offer does not add another. */
export function noteSatisfactionBlockedOffer(
  game: GameState,
  playerId: string,
  offer: Pick<TransferOffer, 'id' | 'amount' | 'value' | 'clubId' | 'clubName' | 'tier'>,
): boolean {
  ensureSatisfaction(game)
  const state = game.satisfaction?.[playerId]
  if (!state) return false
  if (state.concerns.some(concern => concern.kind === 'blocked-transfer' && concern.status !== 'resolved' && concern.rootCauseId.startsWith('release:'))) return false
  const concern = openSatisfactionConcern(state, {
    kind: 'blocked-transfer',
    rootCauseId: `offer:${offer.clubId}:${releaseWindowId(game)}`,
    sourceEventId: `offer:${offer.id}`,
    respondByMatches: 2,
  })
  return !!concern
}

/** Called after a contract is actually signed, never when the page opens. */
export function applySatisfactionRenewal(
  game: GameState,
  player: Player,
  eventId: string,
): boolean {
  const state = game.satisfaction?.[player.id]
  if (!state || !player.contract) return false
  let changed = false
  const season = game.world?.seasonIndex ?? game.season?.index ?? 1
  const years = Math.max(1, player.contract.expiresSeason - season)
  for (const promise of state.promises.renewals) {
    if (promise.status !== 'active') continue
    const result = settleRenewalPromise(promise, {
      eventId,
      signed: true,
      wage: player.contract.wage,
      years,
      season,
    })
    if (!result.changed) continue
    const index = state.promises.renewals.indexOf(promise)
    state.promises.renewals[index] = result.promise
    if (result.relationshipDelta !== 0) {
      addRelationshipContribution(state, {
        sourceId: `renewal:${promise.id}:${result.promise.status}`,
        rootId: promise.concernId ?? promise.id,
        points: result.relationshipDelta,
        eventId: `renewal:${promise.id}:${result.promise.status}`,
        reasonCodes: [`renewal:${result.promise.status}`],
      })
    }
    if (promise.concernId) resolveSatisfactionConcern(state, promise.concernId, eventId)
    changed = true
  }
  return changed
}

export type SatisfactionDialogueCommand = {
  playerId: string
  choice: SatisfactionDialogueChoice
  concernId?: string
  askingPrice?: number
  newRole?: SatisfactionState['role']
}

/** Validated game-level dialogue command used by both offline UI and the online endpoint. */
export function applySatisfactionDialogueAction(
  game: GameState,
  command: SatisfactionDialogueCommand,
): { ok: boolean; error?: string; message?: string; navigatesToContracts?: boolean; state?: SatisfactionState } {
  ensureSatisfaction(game)
  const player = game.roster.find(item => item.id === command.playerId)
  const state = game.satisfaction?.[command.playerId]
  if (!player || !state) return { ok: false, error: 'NOT_OWNER', message: '该球员不在你的阵容中' }
  const concern = command.concernId
    ? state.concerns.find(item => item.id === command.concernId)
    : state.concerns.find(item => item.status !== 'resolved')
  if (!concern) return { ok: false, error: 'CONCERN_CLOSED', message: '当前没有可沟通的诉求' }
  const releaseTerms = command.choice === 'promise-release'
    ? (Number.isSafeInteger(command.askingPrice) && (command.askingPrice ?? 0) > 0
        ? releaseTermsFromOffer(command.askingPrice!)
        : undefined)
    : undefined
  const renewal = command.choice === 'renew' && player.contract
    ? { minWage: Math.max(1, Math.round(player.contract.wage * 1.1)), minYears: 2 }
    : undefined
  const result = applySatisfactionDialogue(state, command.choice, {
    concernId: concern.id,
    windowId: releaseWindowId(game),
    ...(releaseTerms ? { releaseTerms } : {}),
    ...(renewal ? { renewal } : {}),
    ...(command.newRole !== undefined ? { newRole: command.newRole } : {}),
  })
  if (!result.changed) return { ok: false, error: result.error ?? 'CHOICE_UNAVAILABLE', message: result.message }
  game.satisfaction![command.playerId] = result.state
  if (result.roleChangedTo && player.contract?.promise) player.contract.promise.role = result.roleChangedTo
  return { ok: true, message: result.message, navigatesToContracts: result.navigatesToContracts, state: result.state }
}

/** Reset the role adaptation window after a loan return without erasing past breaches. */
export function resetSatisfactionAfterLoanReturn(game: GameState, playerId: string): boolean {
  const state = game.satisfaction?.[playerId]
  if (!state) return false
  for (const concern of state.concerns) {
    if (concern.kind === 'playing-time' && concern.status !== 'resolved') concern.status = 'resolved'
  }
  state.appearances = []
  state.roleWarning = false
  state.revision++
  return true
}

/** Convenience for dialogue actions that create a renewal promise from the current wage. */
export function createRenewalPromiseFor(
  game: GameState,
  playerId: string,
  concernId: string,
  minWage: number,
  minYears: number,
): { ok: boolean; id?: string } {
  const state = game.satisfaction?.[playerId]
  if (!state) return { ok: false }
  const id = `renewal:${state.membershipId}:${state.clock.matchSequence}:${concernId}`
  if (state.promises.renewals.some(promise => promise.id === id && promise.status === 'active')) return { ok: true, id }
  state.promises.renewals.push(createRenewalPromise(id, state.membershipId, minWage, minYears, concernId))
  state.revision++
  return { ok: true, id }
}

/** Persist the exact terms promised in the office dialog; the client cannot later invent them. */
export function createReleasePromiseForConcern(
  game: GameState,
  playerId: string,
  concernId: string,
  askingPrice: number,
): { ok: boolean; id?: string } {
  const state = game.satisfaction?.[playerId]
  if (!state) return { ok: false }
  const id = `release:${state.membershipId}:${state.clock.matchSequence}:${concernId}`
  if (state.promises.releases.some(promise => promise.id === id && promise.status === 'active')) return { ok: true, id }
  const promise = createReleasePromise(id, state.membershipId, releaseWindowId(game), releaseTermsFromOffer(askingPrice), concernId)
  state.promises.releases.push(promise)
  const concern = state.concerns.find(item => item.id === concernId)
  if (concern) {
    concern.status = 'monitoring'
    concern.activePromiseId = id
  }
  state.revision++
  return { ok: true, id }
}

export function activeBlockedTransferConcern(game: GameState, playerId: string) {
  const state = game.satisfaction?.[playerId]
  if (!state) return undefined
  return state.concerns.find(concern => concern.kind === 'blocked-transfer' && concern.status !== 'resolved')
}

export function releaseTermsFromOffer(askingPrice: number): { minGuaranteedFee: number; minUpfrontFee: number; buyerRule: 'any-eligible'; allowLoan: false } {
  const price = Math.max(1, Math.round(askingPrice))
  return { minGuaranteedFee: price, minUpfrontFee: price, buyerRule: 'any-eligible', allowLoan: false }
}
