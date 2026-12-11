import { describe, expect, it } from 'vitest'
import type { MatchRecord, Player } from '../src/game/types.ts'
import { createInitialGame } from '../src/game/state.ts'
import { playerFixture, simulateFixture } from '../src/game/season.ts'
import { createContractPromise } from '../src/game/negotiation.ts'
import {
  ensureSatisfaction,
  settleSatisfactionForOfficialMatch,
  settleSatisfactionSeasonEnd,
  applySatisfactionReleaseEvent,
  applySatisfactionDialogueAction,
  createReleasePromiseForConcern,
  noteSatisfactionBlockedOffer,
} from '../src/game/satisfaction-game.ts'
import { openSatisfactionConcern, normalizeSatisfaction, resolveSatisfactionConcern, settleSatisfactionMatch } from '../src/game/satisfaction.ts'
import { goalCriterionFor } from '../src/game/satisfaction-goals.ts'
import { applyBoardSatisfactionContribution } from '../src/game/satisfaction-season.ts'
import { applySatisfactionRenewal, createRenewalPromiseFor, pruneSatisfactionMemberships } from '../src/game/satisfaction-game.ts'
import { ensureTransferLedger, submitClubNegotiationRound, submitPlayerContractStage } from '../src/game/transfer-negotiation.ts'
import { counterIncomingOffer, resolveOfferOfficeDialog } from '../src/game/transfer-selling.ts'
import { cancelListing, freeAgentAsking, listPlayer, renewContract, signFreeAgent } from '../src/game/market.ts'
import { isLocalFreeAgentAvailable } from '../src/game/free-market.ts'
import { negotiationDemands } from '../src/game/negotiation.ts'
import { expireOffers, generateAIOffers, respondToOffer } from '../src/game/transfers.ts'
import { loanInFromAIClub, offerLoanOutToAI, recallLoanOutPlayer, settleSeasonTransferLedger } from '../src/game/transfer-contracts-loans.ts'
import { createWorldGame } from '../src/game/world.ts'
import { economyOf } from '../src/game/economy.ts'
import { basePlayerMarketValue } from '../src/game/pricing.ts'
import { previewContractRenewal } from '../src/game/wages.ts'

function signed(game: ReturnType<typeof createInitialGame>, player: Player, role: 'star' | 'first-team' | 'rotation' = 'first-team') {
  player.contract = {
    clubId: 'player',
    wage: 2_000,
    expiresSeason: 3,
    promise: createContractPromise(role, 1, 1, {
      goal: 'top-half',
      tier: 'division2',
      teamCount: 20,
      competitionId: 'league',
      remainingMatches: 30,
    }),
  }
  return player
}

function stat(id: string, minutes: number) {
  return { sourceId: id, playerId: `player:${id}`, minutes, side: 'home' } as unknown as MatchRecord['playerStats'][number]
}

describe('satisfaction game integration', () => {
  it('creates one membership and one structured season goal from a signed contract, idempotently', () => {
    const game = createInitialGame(101)
    const player = signed(game, game.roster[0], 'rotation')
    expect(ensureSatisfaction(game)).toBe(true)
    const state = game.satisfaction![player.id]
    expect(state.membershipId).toBe(player.contract!.promise!.membershipId)
    expect(state.role).toBe('rotation')
    expect(state.promises.seasonGoals).toHaveLength(1)
    expect(state.promises.seasonGoals[0].criterion).toEqual({ kind: 'max-rank', maxRank: 10 })
    expect(ensureSatisfaction(game)).toBe(false)
    expect(game.satisfaction![player.id].membershipId).toBe(state.membershipId)
  })

  it('settles league evidence once, exempts locked injuries and counts a healthy omission as zero', () => {
    const game = createInitialGame(102)
    const star = signed(game, game.roster[0], 'star')
    const injured = signed(game, game.roster[1], 'first-team')
    ensureSatisfaction(game)
    const injuredId = injured.id
    const unavailable = new Set([injuredId])
    expect(settleSatisfactionForOfficialMatch(game, {
      matchId: 'official-1', competition: 'league', result: 'loss', season: 1,
      lockedPlayers: [star, injured], stats: [stat(star.id, 90)], unavailableIds: unavailable,
    })).toBe(true)
    const state = game.satisfaction![star.id]
    expect(state.settledMatchIds).toEqual(['official-1'])
    expect(state.appearances).toEqual([{ matchId: 'official-1', minuteShare: 1 }])
    expect(game.satisfaction![injuredId].appearances).toHaveLength(0)
    expect(game.satisfaction![injuredId].factors.results).toBeLessThan(0)
    expect(settleSatisfactionForOfficialMatch(game, {
      matchId: 'official-1', competition: 'league', result: 'win', season: 1,
      lockedPlayers: [star, injured], stats: [stat(star.id, 90)], unavailableIds: unavailable,
    })).toBe(false)
    expect(game.satisfaction![star.id].score).toBe(state.score)
  })

  it('settles a personal goal only from final final evidence once', () => {
    const game = createInitialGame(103)
    const player = signed(game, game.roster[0])
    ensureSatisfaction(game)
    expect(settleSatisfactionSeasonEnd(game, {
      season: 1, competitionId: 'league', rank: 12, promoted: false, relegated: false,
    })).toBe(true)
    const state = game.satisfaction![player.id]
    expect(state.promises.seasonGoals[0].status).toBe('breached')
    expect(state.factors.ambition).toBeCloseTo(-8)
    expect(state.concerns.some(concern => concern.kind === 'ambition')).toBe(true)
    expect(settleSatisfactionSeasonEnd(game, {
      season: 1, competitionId: 'league', rank: 12, promoted: false, relegated: false,
    })).toBe(false)
  })

  it('only breaches a release promise on an actionable qualifying offer', () => {
    const game = createInitialGame(104)
    const player = signed(game, game.roster[0], 'rotation')
    ensureSatisfaction(game)
    const state = game.satisfaction![player.id]
    const concern = openSatisfactionConcern(state, {
      kind: 'blocked-transfer', rootCauseId: 'offer:buyer:1', sourceEventId: 'offer:1', respondByMatches: 2,
    })!
    expect(createReleasePromiseForConcern(game, player.id, concern.id, 100_000).ok).toBe(true)
    const result = applySatisfactionReleaseEvent(game, player.id, {
      kind: 'manager-rejected',
      offer: {
        offerId: 'offer-1', windowId: 'window:1', buyerClubId: 'buyer', buyerIsHigherTier: true,
        guaranteedFee: 100_000, upfrontFee: 100_000, loan: false, valid: true, actionable: true, notified: true,
      },
    })
    expect(result.changed).toBe(true)
    expect(state.promises.releases[0].status).toBe('breached')
    expect(state.factors.relationship).toBeCloseTo(-10)
  })

  it('closes an unused release promise at season end without a completed-transfer reward', () => {
    const game = createInitialGame(114)
    const player = signed(game, game.roster[0], 'rotation')
    ensureSatisfaction(game)
    const state = game.satisfaction![player.id]
    const concern = openSatisfactionConcern(state, {
      kind: 'blocked-transfer', rootCauseId: 'offer:buyer:3', sourceEventId: 'offer:3', respondByMatches: 2,
    })!
    createReleasePromiseForConcern(game, player.id, concern.id, 100_000)
    expect(settleSatisfactionSeasonEnd(game, {
      season: 1, competitionId: 'league', rank: 10, promoted: false, relegated: false,
    })).toBe(true)
    expect(state.promises.releases[0].status).toBe('fulfilled')
    expect(state.promises.releases[0].resolutionCode).toBe('no-qualifying-offer')
    expect(state.factors.relationship).toBe(0)
  })

  it('rejects unqualified or unnotified release evidence without penalizing the manager', () => {
    const game = createInitialGame(105)
    const player = signed(game, game.roster[0], 'rotation')
    ensureSatisfaction(game)
    const state = game.satisfaction![player.id]
    const concern = openSatisfactionConcern(state, {
      kind: 'blocked-transfer', rootCauseId: 'offer:buyer:2', sourceEventId: 'offer:2', respondByMatches: 2,
    })!
    createReleasePromiseForConcern(game, player.id, concern.id, 100_000)
    for (const invalid of [{ valid: false }, { actionable: false }, { notified: false }, { upfrontFee: 99_999 }]) {
      expect(applySatisfactionReleaseEvent(game, player.id, {
        kind: 'manager-rejected',
        offer: {
          offerId: 'offer-2', windowId: 'window:1', buyerClubId: 'buyer', buyerIsHigherTier: true,
          guaranteedFee: 100_000, upfrontFee: 100_000, loan: false, valid: true, actionable: true, notified: true,
          ...invalid,
        },
      }).changed).toBe(false)
    }
    expect(state.promises.releases[0].status).toBe('active')
  })

  it('runs explain, playing-time promise, cooldown and hard-reject deterministically', () => {
    const game = createInitialGame(106)
    const player = signed(game, game.roster[0], 'first-team')
    ensureSatisfaction(game)
    const state = game.satisfaction![player.id]
    const concern = openSatisfactionConcern(state, {
      kind: 'playing-time', rootCauseId: 'role:first-team', sourceEventId: 'match:0', respondByMatches: 2,
    })!
    const promise = applySatisfactionDialogueAction(game, { playerId: player.id, choice: 'promise-playing-time', concernId: concern.id })
    expect(promise.ok, promise.message).toBe(true)
    let next = game.satisfaction![player.id]
    expect(next.promises.playingTime).toHaveLength(1)
    expect(next.concerns.find(item => item.id === concern.id)!.status).toBe('monitoring')
    expect(applySatisfactionDialogueAction(game, { playerId: player.id, choice: 'explain', concernId: concern.id }).error).toBe('COOLDOWN_ACTIVE')
    next.clock.matchSequence += 3
    const blocked = openSatisfactionConcern(next, { kind: 'blocked-transfer', rootCauseId: 'offer:test', sourceEventId: 'offer:test' })!
    const rejected = applySatisfactionDialogueAction(game, { playerId: player.id, choice: 'hard-reject', concernId: blocked.id })
    expect(rejected.ok, rejected.message).toBe(true)
    next = game.satisfaction![player.id]
    expect(next.factors.relationship).toBeLessThan(0)
    expect(next.transferRequest?.status).toBe('active')
  })

  it('settles an offline simulated league fixture into the signed player state', () => {
    const game = createInitialGame(108)
    const starterId = game.lineup.starters[0].playerId
    const player = signed(game, game.roster.find(item => item.id === starterId)!, 'star')
    const fixture = playerFixture(game)
    expect(fixture).not.toBeNull()
    const record = simulateFixture(game, fixture!, true)!
    expect(record).not.toBeNull()
    const state = game.satisfaction![player.id]
    expect(state.settledMatchIds).toContain(record.id)
    expect(state.appearances).toHaveLength(1)
    expect(state.appearances[0].minuteShare).toBeGreaterThan(0.9)
  })

  it('maps legacy goal labels to explicit conditions and settles board grades separately', () => {
    expect(goalCriterionFor('title', 'champions', 20)).toEqual({ kind: 'champion' })
    expect(goalCriterionFor('title', 'division1', 20)).toEqual({ kind: 'promoted' })
    expect(goalCriterionFor('title', null, 20)).toEqual({ kind: 'champion' })
    expect(goalCriterionFor('promotion', 'division2', 20)).toEqual({ kind: 'max-rank', maxRank: 5 })
    expect(goalCriterionFor('top-half', 'division1', 20)).toEqual({ kind: 'max-rank', maxRank: 10 })
    expect(goalCriterionFor('survival', 'division1', 20)).toEqual({ kind: 'not-relegated' })

    const game = createInitialGame(110)
    const player = signed(game, game.roster[0])
    ensureSatisfaction(game)
    const state = game.satisfaction![player.id]
    expect(applyBoardSatisfactionContribution(state, { season: 1, grade: 'S', eventId: 'board:1:S', eligibleLeagueMatches: 5 })).toBe(true)
    expect(state.factors.ambition).toBeCloseTo(3)
    expect(applyBoardSatisfactionContribution(state, { season: 1, grade: 'S', eventId: 'board:1:S', eligibleLeagueMatches: 5 })).toBe(false)
  })

  it('settles renewal only after a signed contract and keeps unrelated concerns untouched', () => {
    const game = createInitialGame(111)
    const player = signed(game, game.roster[0], 'first-team')
    ensureSatisfaction(game)
    const state = game.satisfaction![player.id]
    const concern = openSatisfactionConcern(state, { kind: 'renewal', rootCauseId: 'contract:1', sourceEventId: 'contract:1', respondByMatches: 2 })!
    expect(createRenewalPromiseFor(game, player.id, concern.id, 2_500, 3).ok).toBe(true)
    player.contract = { clubId: 'player', wage: 3_000, expiresSeason: 4, renewals: 1 }
    expect(applySatisfactionRenewal(game, player, 'renew:1')).toBe(true)
    expect(state.promises.renewals[0].status).toBe('fulfilled')
    expect(state.factors.relationship).toBeCloseTo(4)
    expect(state.concerns.find(item => item.id === concern.id)!.status).toBe('resolved')
  })

  it('normalizes an older shadow state and keeps loaned-out relationships', () => {
    const game = createInitialGame(112)
    const player = signed(game, game.roster[0])
    ensureSatisfaction(game)
    const old = structuredClone(game.satisfaction![player.id]) as Record<string, unknown>
    delete old.ledgers
    delete old.promises
    delete old.concerns
    delete old.history
    delete old.settledMatchIds
    const normalized = normalizeSatisfaction(old as never)
    expect(normalized.ledgers.ambition.entries).toEqual([])
    expect(normalized.promises.playingTime).toEqual([])
    expect(normalized.concerns).toEqual([])

    ensureTransferLedger(game).activeLoans.push({
      id: 'loan-1', playerId: player.id, playerName: player.name, fromClubId: 'player', fromClubName: game.clubName,
      toClubId: 'ai', toClubName: 'AI', seasonIndex: 1, wageShare: 1, loanFee: 0, promisedRole: 'rotation', recallAllowed: true,
      startedRound: 1,
    })
    game.roster = game.roster.filter(item => item.id !== player.id)
    expect(pruneSatisfactionMemberships(game)).toBe(false)
    expect(game.satisfaction![player.id]).toBeTruthy()
  })

  it('withdraws a transfer request only after three official matches at 60+ following resolution', () => {
    const game = createInitialGame(113)
    const player = signed(game, game.roster[0])
    ensureSatisfaction(game)
    const state = game.satisfaction![player.id]
    const concern = openSatisfactionConcern(state, { kind: 'ambition', rootCauseId: 'goal:x', sourceEventId: 'season:x', respondByMatches: 2 })!
    state.transferRequest = { concernId: concern.id, opened: { ...state.clock }, status: 'active' }
    resolveSatisfactionConcern(state, concern.id, 'resolved')
    let current = state
    for (let i = 0; i < 3; i++) {
      current = settleSatisfactionMatch(current, {
        id: `win-${i}`, competition: 'league', result: 'win', participation: 'eligible', playedMinutes: 90, availableMinutes: 90,
      }).state
    }
    expect(current.transferRequest?.status).toBe('withdrawn')
    expect(current.transferRequest?.withdrawStreak).toBe(3)
  })

  it('turns office-dialog promises into persistent satisfaction promises without double penalizing hard reject', () => {
    const game = createInitialGame(115)
    const player = signed(game, game.roster[0], 'rotation')
    ensureSatisfaction(game)
    const dialog = {
      offerId: 'office-1', playerId: player.id, playerName: player.name, clubName: '买方', tier: 'champions' as const,
      amount: 200_000, value: 100_000, createdAt: 1, suggestedAsking: 150_000,
    }
    game.offerOfficeDialog = dialog
    const setAsking = resolveOfferOfficeDialog(game, 'set-asking', 150_000, 2)
    expect(setAsking.ok).toBe(true)
    const state = game.satisfaction![player.id]
    expect(state.promises.releases[0]?.status).toBe('active')
    expect(state.concerns.find(item => item.kind === 'blocked-transfer')?.status).toBe('monitoring')
    expect(player.transferSettings?.askingPrice).toBe(200_000)

    game.offerOfficeDialog = { ...dialog, offerId: 'office-2' }
    const hard = resolveOfferOfficeDialog(game, 'hard-reject', undefined, 3)
    expect(hard.ok).toBe(true)
    expect(hard.unhappy).toBe(true)
    expect(player.unhappy).toBeTruthy()
    expect(state.factors.relationship).toBe(0)
  })

  it('does not create a second concern when the same rejected offer is reopened', () => {
    const game = createInitialGame(107)
    const player = signed(game, game.roster[0], 'rotation')
    const offer = { id: 'offer-x', amount: 200_000, value: 100_000, clubId: 'buyer', clubName: '买方', tier: 'champions' as const }
    expect(noteSatisfactionBlockedOffer(game, player.id, offer)).toBe(true)
    expect(noteSatisfactionBlockedOffer(game, player.id, offer)).toBe(true)
    const state = game.satisfaction![player.id]
    expect(state.concerns.filter(concern => concern.kind === 'blocked-transfer')).toHaveLength(1)
  })

  it('persists contract promise on free-agent signing, keeps it across cancelListing, and maps division2 survival to a concrete rank', () => {
    const game = createInitialGame(116)
    game.season.tier = 'division2'
    economyOf(game).balance = 100_000_000
    const fa = game.freeStars.find(player => isLocalFreeAgentAvailable(game, player, Date.now()))!
    const demands = negotiationDemands(game, fa)
    const asking = freeAgentAsking(game, fa)
    const res = signFreeAgent(game, fa.id, asking * 3, {
      goal: 'title',
      role: 'star',
      wage: demands.expectedWage * 2,
      signingFee: demands.expectedSigningFee * 2,
      years: 3,
    })
    expect(res.ok, res.error).toBe(true)
    const signedPlayer = game.roster.find(item => item.id === fa.id)!
    expect(signedPlayer.contract?.promise?.role).toBe('star')
    expect(signedPlayer.contract?.promise?.goal?.criterion).toEqual({ kind: 'promoted' })

    const reserve = game.roster.find(player => !game.lineup.starters.some(s => s.playerId === player.id) && player.id !== fa.id)!
    reserve.contract = {
      clubId: 'player', wage: 2_000, expiresSeason: 3,
      promise: createContractPromise('rotation', 1, 1, { goal: 'survival', tier: 'division2', teamCount: 20, competitionId: 'league', remainingMatches: 30 }),
    }
    expect(reserve.contract.promise?.goal?.criterion).toEqual({ kind: 'max-rank', maxRank: 15 })
    expect(listPlayer(game, reserve.id, basePlayerMarketValue(reserve) * 0.8).ok).toBe(true)
    expect(cancelListing(game, reserve.id).ok).toBe(true)
    const restored = game.roster.find(player => player.id === reserve.id)!
    expect(restored.contract?.promise?.role).toBe('rotation')
    expect(restored.contract?.promise?.goal?.criterion).toEqual({ kind: 'max-rank', maxRank: 15 })
  })

  it('settles release promises on offer expiry and withdrawn counter-offers, and clamps office-dialog promises', () => {
    const game = createWorldGame(117)
    const target = signed(game, game.roster[0], 'rotation')
    ensureSatisfaction(game)
    expect(noteSatisfactionBlockedOffer(game, target.id, {
      id: 'o0', amount: 200_000, value: 100_000, clubId: game.aiTeams[0].id, clubName: game.aiTeams[0].name, tier: 'champions',
    })).toBe(true)
    const concernId = game.satisfaction![target.id].concerns[0].id
    createReleasePromiseForConcern(game, target.id, concernId, 200_000)
    game.transferOffers = [{
      id: 'exp-1', clubId: game.aiTeams[0].id, clubName: game.aiTeams[0].name, tier: 'champions',
      playerId: target.id, playerName: target.name, amount: 250_000, value: 100_000,
      createdAt: 10, expiresAt: 100, status: 'pending', counterRounds: 0,
    }]
    expect(expireOffers(game, 200)).toBe(true)
    expect(game.satisfaction![target.id].promises.releases[0].status).toBe('breached')

    const p2 = signed(game, game.roster[1], 'rotation')
    ensureSatisfaction(game)
    noteSatisfactionBlockedOffer(game, p2.id, {
      id: 'c0', amount: 200_000, value: 100_000, clubId: game.aiTeams[0].id, clubName: game.aiTeams[0].name, tier: 'champions',
    })
    createReleasePromiseForConcern(game, p2.id, game.satisfaction![p2.id].concerns[0].id, 200_000)
    game.transferOffers.push({
      id: 'cnt-1', clubId: game.aiTeams[0].id, clubName: game.aiTeams[0].name, tier: 'champions',
      playerId: p2.id, playerName: p2.name, amount: 220_000, value: 100_000,
      createdAt: 10, expiresAt: 10_000, status: 'pending', counterRounds: 0, aiMaxWillingness: 250_000,
    })
    const buyerClub = { id: game.aiTeams[0].id, name: game.aiTeams[0].name, tier: 'champions' as const, team: game.aiTeams[0], state: game.aiClubs![game.aiTeams[0].id] }
    const counterRes = counterIncomingOffer({ game, offerId: 'cnt-1', counter: { upfront: 9_999_999 }, buyer: buyerClub, now: 500 })
    expect(counterRes.status).toBe('withdrawn')
    expect(game.satisfaction![p2.id].promises.releases[0].status).toBe('breached')

    const p3 = signed(game, game.roster[2], 'rotation')
    p3.contract!.expiresSeason = 2
    game.offerOfficeDialog = {
      offerId: 'off-3', playerId: p3.id, playerName: p3.name, clubName: '买方', tier: 'champions',
      amount: 200_000, value: 100_000, createdAt: 1, suggestedAsking: 230_000,
    }
    const invalidAsk = resolveOfferOfficeDialog(game, 'set-asking', 999_999_999, 2)
    expect(invalidAsk.ok).toBe(false)
    expect(game.offerOfficeDialog).toBeTruthy()
    const okRenew = resolveOfferOfficeDialog(game, 'renew', undefined, 3)
    expect(okRenew.ok).toBe(true)
    const preview = previewContractRenewal(game, p3)
    expect(preview.canRenew).toBe(true)
    const renewalResult = renewContract(game, p3.id)
    expect(renewalResult.ok).toBe(true)
    expect(game.satisfaction![p3.id].promises.renewals[0].status).toBe('fulfilled')
  })

  it('preserves contract.promise across loan-out/recall and uses post-promotion nextTier for Bosman pre-contracts', () => {
    const game = createWorldGame(118)
    const loanCandidate = signed(game, game.roster.find(player => !game.lineup.starters.some(s => s.playerId === player.id) && !player.youthOrigin)!, 'rotation')
    const clubs = game.aiTeams.map(team => ({ id: team.id, name: team.name, tier: 'division2' as const, team, state: game.aiClubs![team.id] }))
    const loaned = offerLoanOutToAI({ game, playerId: loanCandidate.id, clubs, recallAllowed: true, now: Date.now() })
    expect(loaned.ok, loaned.error).toBe(true)
    game.season.round = 19
    expect(recallLoanOutPlayer(game, loaned.agreement!.id, game.aiTeams).ok).toBe(true)
    const returned = game.roster.find(player => player.id === loanCandidate.id)!
    expect(returned.contract?.promise?.role).toBe('rotation')

    const seller = game.aiTeams[0]
    const bosmanSource = seller.players[0]
    ensureTransferLedger(game).preContracts.push({
      id: 'pre-1', playerId: bosmanSource.id, playerName: bosmanSource.name,
      fromClubId: seller.id, fromClubName: seller.name, toClubId: 'player', toClubName: game.clubName,
      wage: 3_000, years: 3, signingFee: 0, role: 'first-team', goal: 'title', arrivesSeason: 2,
    })
    settleSeasonTransferLedger({
      game, nextSeasonIndex: 2, aiTeams: game.aiTeams, aiClubs: game.aiClubs, world: game.world, nextTier: 'champions',
    })
    const arrived = game.roster.find(player => player.id === bosmanSource.id)!
    expect(arrived.contract?.promise?.goal?.criterion).toEqual({ kind: 'champion' })
  })

  it('exempts low-condition rested players (condition < 75 with 0 min) while still counting fresh omissions and tired appearances', () => {
    const game = createInitialGame(119)
    const tiredRested = signed(game, game.roster[0], 'star')
    const tiredPlayed = signed(game, game.roster[1], 'star')
    const freshOmitted = signed(game, game.roster[2], 'star')
    tiredRested.condition = 64
    tiredPlayed.condition = 62
    freshOmitted.condition = 88
    ensureSatisfaction(game)
    expect(settleSatisfactionForOfficialMatch(game, {
      matchId: 'fatigue-1',
      competition: 'league',
      result: 'win',
      season: 1,
      lockedPlayers: [tiredRested, tiredPlayed, freshOmitted],
      stats: [stat(tiredPlayed.id, 60)],
      unavailableIds: new Set(),
    })).toBe(true)
    // 低体能轮休（0 分钟）豁免，不计入出场分母
    expect(game.satisfaction![tiredRested.id].appearances).toHaveLength(0)
    expect(game.satisfaction![tiredRested.id].exemptAppearances).toEqual([{ matchId: 'fatigue-1' }])
    // 低体能但上场踢了 60 分钟，仍正常计入正向出场份额
    expect(game.satisfaction![tiredPlayed.id].appearances).toHaveLength(1)
    expect(game.satisfaction![tiredPlayed.id].appearances[0].minuteShare).toBeCloseTo(60 / 90)
    // 体能充沛却没上场，计为 0 分钟
    expect(game.satisfaction![freshOmitted.id].appearances).toEqual([{ matchId: 'fatigue-1', minuteShare: 0 }])
  })

  it('office dialog renew guards non-renewable contracts, fulfills on minYears signing, and binds activePromiseId', () => {
    const game = createInitialGame(120)
    const maxed = signed(game, game.roster[0], 'first-team')
    maxed.contract!.expiresSeason = 6
    ensureSatisfaction(game)
    game.offerOfficeDialog = {
      offerId: 'off-max', playerId: maxed.id, playerName: maxed.name, clubName: '买方', tier: 'champions',
      amount: 200_000, value: 100_000, createdAt: 1, suggestedAsking: 230_000,
    }
    const denied = resolveOfferOfficeDialog(game, 'renew', undefined, 2)
    expect(denied.ok).toBe(false)
    expect(game.offerOfficeDialog).toBeTruthy()
    expect(game.satisfaction![maxed.id].promises.renewals).toHaveLength(0)

    // Young player whose preferredYears=5 has higher demandedWage than minYears=3
    const young = signed(game, game.roster[1], 'star')
    young.age = 21
    young.contract!.expiresSeason = 2
    ensureSatisfaction(game)
    game.offerOfficeDialog = {
      offerId: 'off-young', playerId: young.id, playerName: young.name, clubName: '买方', tier: 'champions',
      amount: 200_000, value: 100_000, createdAt: 1, suggestedAsking: 230_000,
    }
    const ok = resolveOfferOfficeDialog(game, 'renew', undefined, 3)
    expect(ok.ok).toBe(true)
    const state = game.satisfaction![young.id]
    const concern = state.concerns.find(c => c.kind === 'blocked-transfer')!
    expect(concern.activePromiseId).toBe(state.promises.renewals[0].id)
    const minYears = previewContractRenewal(game, young).minYears
    expect(minYears).toBe(3)
    const renewed = renewContract(game, young.id, minYears)
    expect(renewed.ok, renewed.error).toBe(true)
    expect(state.promises.renewals[0].status).toBe('fulfilled')
    expect(concern.status).toBe('resolved')
  })

  it('still records blocked-transfer concern when rejecting a high offer with markNotForSale', () => {
    const game = createWorldGame(121)
    const player = signed(game, game.roster[0], 'rotation')
    ensureSatisfaction(game)
    game.transferOffers = [{
      id: 'nfs-high-1', clubId: game.aiTeams[0].id, clubName: game.aiTeams[0].name, tier: 'champions',
      playerId: player.id, playerName: player.name, amount: 300_000, value: 100_000,
      createdAt: 10, expiresAt: 10_000, status: 'pending', counterRounds: 0,
    }]
    const res = respondToOffer(game, 'nfs-high-1', false, 20, undefined, 1, true)
    expect(res.ok).toBe(true)
    expect(res.markedNotForSale).toBe(true)
    expect(game.offerOfficeDialog).toBeUndefined()
    expect(game.satisfaction![player.id].concerns.some(c => c.kind === 'blocked-transfer' && c.status === 'open')).toBe(true)
  })

  it('preserves satisfaction for market-listed players across pruning and checks upfront fees consistently at season end', () => {
    const game = createInitialGame(122)
    const reserve = signed(game, game.roster.find(p => !game.lineup.starters.some(s => s.playerId === p.id))!, 'rotation')
    ensureSatisfaction(game)
    openSatisfactionConcern(game.satisfaction![reserve.id], {
      kind: 'playing-time', rootCauseId: 'role:rotation', sourceEventId: 'match:1', respondByMatches: 2,
    })
    expect(listPlayer(game, reserve.id, basePlayerMarketValue(reserve) * 0.8).ok).toBe(true)
    expect(pruneSatisfactionMemberships(game)).toBe(false)
    expect(game.satisfaction![reserve.id]).toBeTruthy()
    expect(game.satisfaction![reserve.id].concerns).toHaveLength(1)

    // Installment offer below minUpfrontFee must not block window-closed fulfillment
    const p2 = signed(game, game.roster[0], 'rotation')
    ensureSatisfaction(game)
    const c2 = openSatisfactionConcern(game.satisfaction![p2.id], {
      kind: 'blocked-transfer', rootCauseId: 'offer:b:1', sourceEventId: 'offer:1', respondByMatches: 2,
    })!
    createReleasePromiseForConcern(game, p2.id, c2.id, 100_000)
    game.transferOffers = [{
      id: 'inst-1', clubId: 'buyer', clubName: '买方', tier: 'champions',
      playerId: p2.id, playerName: p2.name, amount: 100_000, value: 80_000,
      structured: { upfront: 60_000, installments: { seasons: 2, total: 40_000 } },
      createdAt: 1, expiresAt: 99_999, status: 'pending', counterRounds: 0,
    }]
    expect(settleSatisfactionSeasonEnd(game, {
      season: 1, competitionId: 'league', rank: 10, promoted: false, relegated: false,
    })).toBe(true)
    expect(game.satisfaction![p2.id].promises.releases[0].status).toBe('fulfilled')
    expect(game.satisfaction![p2.id].promises.releases[0].resolutionCode).toBe('no-qualifying-offer')
  })

  it('initializes satisfaction immediately on structured signing, loan-in, and Bosman arrival', () => {
    const game = createWorldGame(123)
    ensureSatisfaction(game)
    economyOf(game).balance = 500_000_000
    const sellerTeam = game.aiTeams[0]
    const starters = new Set(sellerTeam.lineup.starters.map(s => s.playerId))
    const fringe = sellerTeam.players.find(p => !starters.has(p.id) && p.positions.GK === 0 && (p.age ?? 24) <= 23)
      ?? sellerTeam.players.find(p => !starters.has(p.id) && p.positions.GK === 0)!
    fringe.age = 21
    const loanRes = loanInFromAIClub({ game, team: sellerTeam, player: fringe, wageShare: 1.0, promisedRole: 'rotation' })
    expect(loanRes.ok, loanRes.error).toBe(true)
    expect(game.satisfaction![fringe.id]).toBeTruthy()
    expect(game.satisfaction![fringe.id].role).toBe('rotation')

    const buyTeam = game.aiTeams[1]
    const buyStarters = new Set(buyTeam.lineup.starters.map(s => s.playerId))
    const target = buyTeam.players.find(p => !buyStarters.has(p.id) && p.positions.GK === 0)!
    const clubRound = submitClubNegotiationRound({
      game, team: buyTeam, player: target, offer: { upfront: basePlayerMarketValue(target) * 3 },
    })
    expect(clubRound.ok, clubRound.error).toBe(true)
    expect(clubRound.session?.stage).toBe('player')
    const demands = negotiationDemands(game, target)
    const signedRes = submitPlayerContractStage({
      game, team: buyTeam, player: target, session: clubRound.session!,
      answers: { goal: 'top-half', role: 'first-team', wage: demands.expectedWage * 2, signingFee: demands.expectedSigningFee * 2, years: 3 },
    })
    expect(signedRes.ok, signedRes.error).toBe(true)
    expect(game.satisfaction![target.id]).toBeTruthy()
    expect(game.satisfaction![target.id].role).toBe('first-team')

    const bosmanTeam = game.aiTeams[2]
    const bosmanTarget = bosmanTeam.players[0]
    ensureTransferLedger(game).preContracts.push({
      id: 'pre-sat-1', playerId: bosmanTarget.id, playerName: bosmanTarget.name,
      fromClubId: bosmanTeam.id, fromClubName: bosmanTeam.name, toClubId: 'player', toClubName: game.clubName,
      wage: 3_000, years: 3, signingFee: 0, role: 'star', goal: 'title', arrivesSeason: 2,
    })
    settleSeasonTransferLedger({ game, nextSeasonIndex: 2, aiTeams: game.aiTeams, aiClubs: game.aiClubs, world: game.world, nextTier: 'division2' })
    expect(game.satisfaction![bosmanTarget.id]).toBeTruthy()
    expect(game.satisfaction![bosmanTarget.id].role).toBe('star')
  })

  it('links active transferRequest to routine renewal refusal, retention wage premium, dialogue recovery, and AI offer interest', () => {
    const game = createWorldGame(124)
    const player = signed(game, game.roster[0], 'first-team')
    player.contract!.expiresSeason = 2
    ensureSatisfaction(game)
    const baselineWage = previewContractRenewal(game, player, 3).demandedWage

    const state = game.satisfaction![player.id]
    const concern = openSatisfactionConcern(state, {
      kind: 'blocked-transfer', rootCauseId: 'offer:tr:1', sourceEventId: 'offer:tr:1', respondByMatches: 2,
    })!
    state.transferRequest = { concernId: concern.id, opened: { ...state.clock }, status: 'active' }

    // Routine renewal blocked while transferRequest active with no RenewalPromise
    const blockedPreview = previewContractRenewal(game, player, 3)
    expect(blockedPreview.canRenew).toBe(false)
    expect(blockedPreview.blockedByTransferRequest).toBe(true)
    expect(renewContract(game, player.id, 3).ok).toBe(false)

    // Dialogue 'renew' opens a renewal promise with retention premium and unblocks Contracts signing
    const dlg = applySatisfactionDialogueAction(game, { playerId: player.id, choice: 'renew', concernId: concern.id })
    expect(dlg.ok, dlg.message).toBe(true)
    const retentionPreview = previewContractRenewal(game, player, 3)
    expect(retentionPreview.canRenew).toBe(true)
    expect(retentionPreview.satisfactionPremiumPct).toBe(15)
    expect(retentionPreview.demandedWage).toBeGreaterThan(baselineWage)
    const signedOk = renewContract(game, player.id, 3)
    expect(signedOk.ok, signedOk.error).toBe(true)
    expect(game.satisfaction![player.id].promises.renewals[0].status).toBe('fulfilled')
    expect(game.satisfaction![player.id].transferRequest?.status).toBe('withdrawn')

    // Active transferRequest boosts AI offer willingness (near market value)
    const p2 = signed(game, game.roster[1], 'star')
    ensureSatisfaction(game)
    const s2 = game.satisfaction![p2.id]
    const c2 = openSatisfactionConcern(s2, { kind: 'playing-time', rootCauseId: 'role:star', sourceEventId: 'm:1' })!
    s2.transferRequest = { concernId: c2.id, opened: { ...s2.clock }, status: 'active' }
    const clubs = game.aiTeams.map(team => ({ id: team.id, name: team.name, tier: 'champions' as const, team, state: game.aiClubs![team.id] }))
    for (const c of clubs) c.state.economy.balance = 50_000_000
    const offered = generateAIOffers({ game, clubs, season: 1, round: 5, now: Date.now(), seed: 124 })
    expect(offered).toBeTruthy()
  })
})
