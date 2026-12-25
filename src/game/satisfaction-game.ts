import type { GameState, MatchRecord, Player, TransferOffer } from './types.ts'
import { basePlayerMarketValue, valuationSeasonOf } from './pricing.ts'
import { previewContractRenewal } from './wages.ts'
import {
  activeSatisfactionConcern,
  addRelationshipContribution,
  createSatisfaction,
  normalizeSatisfaction,
  openSatisfactionConcern,
  recomputeSatisfaction,
  resolveSatisfactionConcern,
  SATISFACTION_FATIGUE_REST_CONDITION,
  settleSatisfactionMatch,
  validateSatisfaction,
  type SatisfactionMatch,
  type SatisfactionState,
} from './satisfaction.ts'
import { markRelationshipRootResolved } from './satisfaction-contributions.ts'
import { createSeasonGoalPromise, createRenewalPromise, settleRenewalPromise } from './satisfaction-promises.ts'
import { createReleasePromise, resolveReleasePromise, type ReleaseEvent } from './satisfaction-release.ts'
import { applyBoardSatisfactionContribution, settleSatisfactionSeasonGoals } from './satisfaction-season.ts'
import {
  applySatisfactionDialogue,
  escalateOverdueSatisfactionConcerns,
  openSatisfactionTransferRequest,
  satisfactionDialogueOptions,
  type SatisfactionDialogueChoice,
  type SatisfactionDialogueOption,
} from './satisfaction-dialogue.ts'

export type SatisfactionMatchSettlement = {
  derby?: boolean
  matchId: string
  competition: 'league' | 'season-cup'
  result: 'win' | 'draw' | 'loss'
  season: number
  /** Players locked into this club's squad at kickoff. */
  lockedPlayers: readonly Player[]
  ownSide?: 'home' | 'away'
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
      const version = (state as { version?: unknown }).version
      if (typeof version === 'number' && version > 1) continue
      try {
        normalizeSatisfaction(state)
        validateSatisfaction(state)
      } catch {
        // Quarantine corrupt v1 state instead of letting it break match settlement.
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

/** Removes stale relationships after a wholesale roster rebuild, keeping active loan-outs and escrow listings. */
export function pruneSatisfactionMemberships(game: GameState): boolean {
  if (!game.satisfaction) return false
  const own = new Set(game.roster.map(player => player.id))
  const loanedOut = new Set((game.transferLedger?.activeLoans ?? []).filter(loan => loan.fromClubId === 'player').map(loan => loan.playerId))
  const listed = new Set((game.market?.listings ?? []).map(listing => listing.player.id))
  let changed = false
  for (const playerId of Object.keys(game.satisfaction)) {
    if (own.has(playerId) || loanedOut.has(playerId) || listed.has(playerId)) continue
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

function statMinutes(stats: MatchRecord['playerStats'], ownSide?: 'home' | 'away'): Map<string, number> {
  const minutes = new Map<string, number>()
  for (const stat of stats) {
    if (ownSide && stat.side && stat.side !== ownSide) continue
    if (ownSide && !stat.side && (stat.playerId.startsWith('home:') || stat.playerId.startsWith('away:')) && !stat.playerId.startsWith(`${ownSide}:`)) continue
    const id = stat.sourceId ?? stat.playerId.split(':').slice(1).join(':')
    minutes.set(id, Number.isFinite(stat.minutes) ? stat.minutes : 0)
  }
  return minutes
}

/**
 * Applies one official match to every locked player. Healthy rested players who were not
 * selected count as zero minutes; authoritative injury/suspension OR low-condition fatigue
 * rest (condition < SATISFACTION_FATIGUE_REST_CONDITION with 0 minutes played) exempts them.
 */
export function settleSatisfactionForOfficialMatch(game: GameState, input: SatisfactionMatchSettlement): boolean {
  if (!idValid(input.matchId) || !['league', 'season-cup'].includes(input.competition)) throw new Error('Invalid official match')
  ensureSatisfaction(game)
  const store = game.satisfaction ?? {}
  const minutes = statMinutes(input.stats, input.ownSide)
  let changed = false
  for (const player of input.lockedPlayers) {
    const state = store[player.id]
    if (!state) continue
    if (typeof (state as { version?: unknown }).version === 'number' && state.version > 1) continue
    const available = input.availableMinutes ?? 90
    const rawPlayed = minutes.get(player.id) ?? 0
    const restedForFatigue = rawPlayed <= 0
      && typeof player.condition === 'number'
      && Number.isFinite(player.condition)
      && player.condition < SATISFACTION_FATIGUE_REST_CONDITION
    const exempt = input.unavailableIds.has(player.id) || restedForFatigue
    const played = exempt ? null : Math.max(0, Math.min(available, rawPlayed))
    const event: SatisfactionMatch = {
      id: input.matchId,
      derby: input.derby,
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
  const ownIds = new Set(game.roster.map(player => player.id))
  const loanedOutIds = new Set((game.transferLedger?.activeLoans ?? []).filter(loan => loan.fromClubId === 'player').map(loan => loan.playerId))
  for (const [playerId, state] of Object.entries(game.satisfaction ?? {})) {
    if (typeof (state as { version?: unknown }).version === 'number' && state.version > 1) continue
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
    const ownTier = game.season?.tier ?? game.world?.clubs.find(club => club.id === 'player')?.tier
    for (const promise of goals.state.promises.releases) {
      if (promise.status !== 'active' || promise.windowId !== windowId) continue
      const pendingQualifyingOffer = (game.transferOffers ?? []).some(offer => {
        if (offer.playerId !== playerId || offer.status !== 'pending' || !(offer.amount > 0)) return false
        const upfront = Math.round(offer.structured?.upfront ?? offer.amount)
        const guaranteed = Math.round(upfront + (offer.structured?.installments?.total ?? 0))
        if (guaranteed < promise.terms.minGuaranteedFee || upfront < promise.terms.minUpfrontFee) return false
        if (promise.terms.buyerRule === 'higher-tier' && !isHigherTierBuyer(ownTier, offer.tier)) return false
        if (promise.terms.buyerRule === 'named-clubs' && !promise.terms.buyerClubIds?.includes(offer.clubId)) return false
        return true
      })
      if (applySatisfactionReleaseEvent(game, playerId, {
        kind: 'window-closed', windowId, pendingTransaction: false, pendingQualifyingOffer,
      }).changed) changed = true
    }
    if (input.boardGrade && ownIds.has(playerId) && !loanedOutIds.has(playerId) && goals.state.joined.season <= input.season) {
      const applied = applyBoardSatisfactionContribution(goals.state, {
        season: input.season,
        grade: input.boardGrade,
        eventId: input.boardEventId ?? eventId,
        eligibleLeagueMatches: input.eligibleLeagueMatchesById?.[playerId] ?? goals.state.leagueMatchesBySeason?.[input.season] ?? 0,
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
  const upfrontFee = Math.round(offer.structured?.upfront ?? offer.amount)
  const guaranteedFee = Math.round(upfrontFee + (offer.structured?.installments?.total ?? 0))
  return {
    offerId: offer.id,
    windowId: releaseWindowId(game),
    buyerClubId: offer.clubId,
    buyerIsHigherTier,
    guaranteedFee,
    upfrontFee,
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
    let targetConcern = (result.promise.concernId ? state.concerns.find(item => item.id === result.promise.concernId) : undefined)
      ?? activeSatisfactionConcern(state, 'blocked-transfer')
    if (result.promise.status === 'breached') {
      if (!targetConcern) {
        targetConcern = openSatisfactionConcern(state, {
          kind: 'blocked-transfer',
          rootCauseId: `release:${result.promise.id}`,
          sourceEventId: `release:${result.promise.id}:rejected`,
          respondByMatches: 2,
        })
      } else {
        targetConcern.status = 'open'
        delete targetConcern.activePromiseId
        targetConcern.respondByMatchSequence = state.clock.matchSequence + 2
        targetConcern.escalationApplied = false
        const evId = `release:${result.promise.id}:rejected`
        if (!targetConcern.sourceEventIds.includes(evId)) targetConcern.sourceEventIds.push(evId)
      }
      if (targetConcern) openSatisfactionTransferRequest(state, targetConcern.id)
    } else if (result.promise.status === 'fulfilled' && result.promise.concernId) {
      resolveSatisfactionConcern(state, result.promise.concernId, `release:${result.promise.id}:${result.promise.resolutionCode}`)
    }
    if (result.relationshipDelta !== 0) {
      addRelationshipContribution(state, {
        sourceId: `release:${result.promise.id}:${result.promise.resolutionCode}`,
        rootId: targetConcern?.id ?? result.promise.concernId ?? result.promise.id,
        points: result.relationshipDelta,
        eventId: `release:${result.promise.id}:${result.promise.resolutionCode}`,
        reasonCodes: [`release:${result.promise.resolutionCode}`],
        resolved: result.promise.status === 'fulfilled',
      })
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
    const concern = promise.concernId ? state.concerns.find(item => item.id === promise.concernId) : undefined
    if (result.promise.status === 'fulfilled') {
      if (concern) resolveSatisfactionConcern(state, concern.id, eventId)
      if (state.transferRequest?.status === 'active' && (!promise.concernId || state.transferRequest.concernId === promise.concernId)) {
        state.transferRequest.status = 'withdrawn'
      }
    } else if (result.promise.status === 'breached' && concern && concern.status !== 'resolved') {
      concern.status = 'open'
      delete concern.activePromiseId
      concern.respondByMatchSequence = state.clock.matchSequence + 2
      concern.escalationApplied = false
      if (!concern.sourceEventIds.includes(eventId)) concern.sourceEventIds.push(eventId)
    }
    if (result.relationshipDelta !== 0) {
      addRelationshipContribution(state, {
        sourceId: `renewal:${promise.id}:${result.promise.status}`,
        rootId: promise.concernId ?? promise.id,
        points: result.relationshipDelta,
        eventId: `renewal:${promise.id}:${result.promise.status}`,
        reasonCodes: [`renewal:${result.promise.status}`],
        resolved: result.promise.status === 'fulfilled',
      })
    }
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

export function maxReleaseAskingPrice(
  game: Pick<GameState, 'transferOffers'> & Partial<Pick<GameState, 'season' | 'world'>>,
  player: Player,
): number {
  const highestPendingOffer = Math.max(
    0,
    ...(game.transferOffers ?? [])
      .filter(offer => offer.playerId === player.id && offer.status === 'pending')
      .map(offer => (offer.structured?.upfront ?? offer.amount) + (offer.structured?.installments?.total ?? 0)),
  )
  return Math.max(1000, Math.round(basePlayerMarketValue(player, valuationSeasonOf(game)) * 2.5), Math.round(highestPendingOffer * 1.5))
}

/** 按最短合法续约年限生成可兑现的续约承诺条款（允许带转会请求的球员通过面谈进入续约路径）。 */
export function renewalTermsForPlayer(game: GameState, player: Player): { minWage: number; minYears: number } | undefined {
  if (!player.contract) return undefined
  const base = previewContractRenewal(game, player, undefined, { allowTransferRequest: true })
  if (!base.canRenew) return undefined
  const minPreview = previewContractRenewal(game, player, base.minYears, { allowTransferRequest: true })
  return {
    minWage: Math.max(1, minPreview.demandedWage),
    minYears: Math.max(2, base.minYears),
  }
}

export function satisfactionDialogueOptionsFor(
  game: GameState,
  playerId: string,
  concernId: string,
): SatisfactionDialogueOption[] {
  const player = game.roster.find(item => item.id === playerId)
  const state = game.satisfaction?.[playerId]
  if (!player || !state) return []
  const concern = state.concerns.find(item => item.id === concernId)
  if (!concern) return satisfactionDialogueOptions(state, { concernId })
  const suggested = Math.max(1000, Math.round(player.transferSettings?.askingPrice || basePlayerMarketValue(player, valuationSeasonOf(game)) || 1000))
  const newRole = state.role === 'star' ? 'first-team' : state.role === 'first-team' ? 'rotation' : undefined
  const renewal = renewalTermsForPlayer(game, player)
  return satisfactionDialogueOptions(state, {
    concernId: concern.id,
    windowId: releaseWindowId(game),
    ...(concern.kind === 'blocked-transfer' ? { releaseTerms: releaseTermsFromOffer(suggested) } : {}),
    ...(newRole ? { newRole } : {}),
    ...(renewal ? { renewal } : {}),
  })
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
  if (!concern || concern.status === 'resolved') return { ok: false, error: 'CONCERN_CLOSED', message: '当前没有可沟通的诉求' }
  let releaseTerms: ReturnType<typeof releaseTermsFromOffer> | undefined
  if (command.choice === 'promise-release') {
    if (command.askingPrice === undefined || !Number.isSafeInteger(command.askingPrice) || command.askingPrice <= 0) {
      return { ok: false, error: 'INVALID_TERMS', message: '请填写有效的承诺放行转会费' }
    }
    const maxAsking = maxReleaseAskingPrice(game, player)
    if (command.askingPrice > maxAsking) {
      return { ok: false, error: 'INVALID_TERMS', message: `承诺放行要价过高，球员最高只接受 ${maxAsking.toLocaleString()}` }
    }
    releaseTerms = releaseTermsFromOffer(command.askingPrice)
  }
  const renewal = command.choice === 'renew' ? renewalTermsForPlayer(game, player) : undefined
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
  for (const promise of state.promises.playingTime) {
    if (promise.status === 'active') promise.status = 'cancelled'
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
  state.promises.renewals.push(createRenewalPromise(id, state.membershipId, minWage, minYears, concernId, state.clock.matchSequence + 5))
  const concern = state.concerns.find(item => item.id === concernId)
  if (concern && concern.status !== 'resolved') {
    concern.activePromiseId = id
  }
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

export const FINANCIAL_WAGE_ARREARS_ROOT = 'financial:wage-arrears'
export const FINANCIAL_FFP_ARREARS_ROOT = 'financial:ffp-arrears'
/** 关系彻底破裂触发个人罢赛与 80% 原身价强制挂牌所需的连续危机场次。 */
export const SATISFACTION_STRIKE_CRITICAL_STREAK = 3
/** 关系破裂罢赛时的强制挂牌折扣比例（基于球员原始属性身价）。 */
export const FORCED_STRIKE_LISTING_RATE = 0.8

/** 球员是否已因承诺违约/关系彻底破裂触发个人罢赛（危机状态连续 ≥3 场且已激活转会申请）。 */
export function isSatisfactionStrike(state: SatisfactionState | undefined): boolean {
  return Boolean(
    state
    && state.version === 1
    && state.transferRequest?.status === 'active'
    && state.band === 'critical'
    && (state.criticalStreak ?? 0) >= SATISFACTION_STRIKE_CRITICAL_STREAK,
  )
}

export function isPlayerOnRelationshipStrike(
  game: Pick<GameState, 'satisfaction'>,
  playerId: string,
): boolean {
  return isSatisfactionStrike(game.satisfaction?.[playerId])
}

/** 返回当前处于关系破裂罢赛状态的全部球员 ID。 */
export function relationshipStrikeIds(game: Pick<GameState, 'roster' | 'satisfaction'>): string[] {
  if (!game.satisfaction || !Array.isArray(game.roster)) return []
  const ids: string[] = []
  for (const player of game.roster) {
    if (isSatisfactionStrike(game.satisfaction[player.id])) ids.push(player.id)
  }
  return ids
}

/** 关系破裂罢赛时的强制挂牌价：原始身价的 80%（S7+ 含年龄动态加权）。 */
export function forcedStrikeListingPrice(player: Player, seasonIndex?: number): number {
  const base = basePlayerMarketValue(player, seasonIndex)
  if (!(base > 0)) return 0
  return Math.max(10_000, Math.round(base * FORCED_STRIKE_LISTING_RATE))
}

/**
 * 同步关系破裂罢赛球员的俱乐部转会状态：
 * - 自动解除「非卖品」保护；
 * - 强制设为挂牌出售，且要价锁定为原始身价的 80%（清除自动拒价下限）。
 */
export function enforceRelationshipStrikeStatus(game: GameState): boolean {
  if (!game.satisfaction || !Array.isArray(game.roster)) return false
  let changed = false
  const strikeSet = new Set(relationshipStrikeIds(game))
  if (strikeSet.size === 0) return false
  if (game.notForSalePlayerIds?.some(id => strikeSet.has(id))) {
    const next = game.notForSalePlayerIds.filter(id => !strikeSet.has(id))
    if (next.length > 0) game.notForSalePlayerIds = next
    else delete game.notForSalePlayerIds
    changed = true
  }
  const seasonIndex = valuationSeasonOf(game)
  for (const player of game.roster) {
    if (!strikeSet.has(player.id)) continue
    const price = forcedStrikeListingPrice(player, seasonIndex)
    const cur = player.transferSettings
    if (
      cur?.status !== 'listed'
      || (price > 0 && cur.askingPrice !== price)
      || cur?.autoRejectBelow !== undefined
    ) {
      player.transferSettings = {
        status: 'listed',
        ...(price > 0 ? { askingPrice: price } : {}),
      }
      changed = true
    }
  }
  return changed
}

/** 还清欠薪或 FFP 欠税（或降帽合规）后解除对应财政负面事件的未解决锁，允许满意度逐步恢复。 */
export function resolveFinancialDistressSatisfaction(
  game: Pick<GameState, 'roster' | 'satisfaction'>,
  rootId: typeof FINANCIAL_WAGE_ARREARS_ROOT | typeof FINANCIAL_FFP_ARREARS_ROOT,
): boolean {
  if (!game.satisfaction || !Array.isArray(game.roster)) return false
  let changed = false
  for (const player of game.roster) {
    const state = game.satisfaction[player.id]
    if (!state || state.version !== 1) continue
    const nextLedger = markRelationshipRootResolved(state.ledgers.relationship, rootId)
    if (nextLedger !== state.ledgers.relationship) {
      state.ledgers.relationship = nextLedger
      state.revision++
      recomputeSatisfaction(state)
      changed = true
    }
  }
  return changed
}

/**
 * 财政违约对全队满意度的每轮冲击：
 * - 欠薪（wageArrears > 0）：每轮全队关系扣 10 分（未还清前不衰减，可累计至 -30）；
 * - FFP 欠税且仍超帽（ffpTaxArrears > 0）：每轮全队关系扣 8 分（未还清或未降帽合规前不衰减，可累计至 -30）；
 * - 欠款清零后自动解除锁定，随后续比赛逐步回暖。
 */
export function applyFinancialDistressSatisfaction(
  game: GameState,
  input: { season: number; round: number; hasWageArrears: boolean; hasFfpArrears: boolean },
): boolean {
  if (!Array.isArray(game.roster) || game.roster.length === 0) return false
  let changed = false
  if (input.hasWageArrears || input.hasFfpArrears) {
    if (ensureSatisfaction(game)) changed = true
  }
  const store = game.satisfaction
  if (!store) return changed
  if (!input.hasWageArrears) {
    if (resolveFinancialDistressSatisfaction(game, FINANCIAL_WAGE_ARREARS_ROOT)) changed = true
  }
  if (!input.hasFfpArrears) {
    if (resolveFinancialDistressSatisfaction(game, FINANCIAL_FFP_ARREARS_ROOT)) changed = true
  }
  for (const player of game.roster) {
    const state = store[player.id]
    if (!state || state.version !== 1) continue
    if (input.hasWageArrears) {
      const ok = addRelationshipContribution(state, {
        sourceId: `financial:wage-arrears:s${input.season}:r${input.round}`,
        rootId: FINANCIAL_WAGE_ARREARS_ROOT,
        points: -10,
        eventId: `financial:wage-arrears:s${input.season}:r${input.round}`,
        reasonCodes: ['wage-arrears'],
        resolved: false,
      })
      if (ok) changed = true
    }
    if (input.hasFfpArrears) {
      const ok = addRelationshipContribution(state, {
        sourceId: `financial:ffp-arrears:s${input.season}:r${input.round}`,
        rootId: FINANCIAL_FFP_ARREARS_ROOT,
        points: -8,
        eventId: `financial:ffp-arrears:s${input.season}:r${input.round}`,
        reasonCodes: ['ffp-arrears'],
        resolved: false,
      })
      if (ok) changed = true
    }
  }
  return changed
}
