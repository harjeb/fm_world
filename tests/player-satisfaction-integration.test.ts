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
import { ensureTransferLedger } from '../src/game/transfer-negotiation.ts'
import { resolveOfferOfficeDialog } from '../src/game/transfer-selling.ts'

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
    expect(applySatisfactionDialogueAction(game, { playerId: player.id, choice: 'explain', concernId: concern.id }).error).toBe('CHOICE_UNAVAILABLE')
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
})
