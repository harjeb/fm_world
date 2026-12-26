import { afterEach, describe, expect, it } from 'vitest'
import { createWorldGame } from '../src/game/world.ts'
import {
  evaluateSeasonEndRivalries,
  recordBosmanPoaching,
  recordCupElimination,
  recordPoachingRivalry,
  recordReleaseClausePoaching,
  recordRivalryMatchResult,
  resolveDerbyInfo,
} from '../src/game/rivalry.ts'
import { settleSeasonTransferLedger } from '../src/game/transfer-contracts-loans.ts'
import { ensureTransferLedger } from '../src/game/transfer-negotiation.ts'
import type { GameState } from '../src/game/types.ts'
import { game as currentGame, setGame } from '../src/ui/state.ts'
import { renderSeason } from '../src/ui/screens/season.ts'
import { onlineState } from '../src/online.ts'

const originalGame = currentGame
const savedOnlineStatus = onlineState.status
afterEach(() => {
  setGame(originalGame)
  onlineState.status = savedOnlineStatus
})

function makeS7Game(seed = 202607, clubName = '银河联'): GameState {
  const game = createWorldGame(seed, undefined, clubName)
  game.season.index = 7
  game.season.tier = 'champions'
  if (game.world) game.world.seasonIndex = 7
  return game
}

function table(teamIds: string[], points: number[]) {
  return teamIds.map((teamId, index) => ({
    teamId,
    played: 38,
    won: Math.floor(points[index] / 3),
    drawn: points[index] % 3,
    lost: 0,
    gf: 60,
    ga: 30,
    points: points[index],
  }))
}

describe('S7 consecutive title-race rivalry', () => {
  it('requires two consecutive top-4 seasons within 6 points and persists both seasons', () => {
    const game = makeS7Game(3001)
    const opponentId = game.aiTeams[0].id
    const thirdId = game.aiTeams[1].id
    game.season.finished = true
    game.season.table = table(['player', opponentId, thirdId], [84, 81, 68])

    // One qualifying season is not enough.
    expect(evaluateSeasonEndRivalries(game)).toEqual([])

    const previous = structuredClone(game.season)
    previous.index = 6
    previous.table = table(['player', opponentId, thirdId], [81, 78, 65])
    game.seasonHistory = [previous]

    const created = evaluateSeasonEndRivalries(game)
    expect(created).toHaveLength(1)
    expect(created[0].reason).toBe('title_race')
    expect(created[0].titleRaceSeasons).toEqual([
      { seasonIndex: 6, playerRank: 1, playerPoints: 81, opponentRank: 2, opponentPoints: 78, pointGap: 3 },
      { seasonIndex: 7, playerRank: 1, playerPoints: 84, opponentRank: 2, opponentPoints: 81, pointGap: 3 },
    ])

    // JSON save round-trip keeps the ledger and rivalry history.
    const restored = JSON.parse(JSON.stringify(game)) as GameState
    const heat = restored.rivalries![0].heat
    const again = evaluateSeasonEndRivalries(restored)
    expect(again).toHaveLength(1)
    expect(again[0].heat).toBe(heat)
    expect(again[0].titleRaceSeasons).toHaveLength(2)
  })

  it('does not trigger when either season has a gap above 6 points or the opponent was not top four', () => {
    const game = makeS7Game(3002)
    const opponentId = game.aiTeams[0].id
    const fillerId = game.aiTeams[1].id
    game.season.finished = true
    game.season.table = table(['player', opponentId, fillerId], [84, 81, 60])
    const previous = structuredClone(game.season)
    previous.index = 6
    previous.table = table(['player', opponentId, fillerId], [80, 73, 60]) // 7-point gap last season
    game.seasonHistory = [previous]
    expect(evaluateSeasonEndRivalries(game)).toEqual([])

    const noTopFour = makeS7Game(3003)
    const rivalId = noTopFour.aiTeams[0].id
    const secondId = noTopFour.aiTeams[1].id
    const thirdId = noTopFour.aiTeams[2].id
    const fourthId = noTopFour.aiTeams[3].id
    noTopFour.season.finished = true
    noTopFour.season.table = table(['player', secondId, thirdId, fourthId, rivalId], [84, 82, 81, 80, 79])
    const prevNoTopFour = structuredClone(noTopFour.season)
    prevNoTopFour.index = 6
    prevNoTopFour.table = table(['player', rivalId, secondId, thirdId, fourthId], [81, 78, 65, 60, 55])
    noTopFour.seasonHistory = [prevNoTopFour]
    expect(evaluateSeasonEndRivalries(noTopFour)).toEqual([])
  })
})

describe('S7 cup grudge rivalry', () => {
  it('creates a cup_grudge only after two consecutive knockout eliminations by the same opponent', () => {
    const game = makeS7Game(3011)
    const opponentId = game.aiTeams[0].id
    game.world!.seasonIndex = 8
    game.season.index = 8

    expect(recordCupElimination(game, {
      opponentId,
      cupId: 'community',
      seasonIndex: 7,
      round: 4,
      fixtureId: 'sc-7-community-4-1',
    })).toBeNull()

    // Persist the first elimination through a save round-trip before the second occurs.
    const restored = JSON.parse(JSON.stringify(game)) as GameState
    const rival = recordCupElimination(restored, {
      opponentId,
      cupId: 'community',
      seasonIndex: 8,
      round: 4,
      fixtureId: 'sc-8-community-4-1',
    })
    expect(rival?.reason).toBe('cup_grudge')
    expect(rival?.cupEliminations?.map((item) => item.seasonIndex)).toEqual([7, 8])

    // Duplicate event is ignored and does not increase heat.
    const heat = rival!.heat
    const duplicate = recordCupElimination(restored, {
      opponentId,
      cupId: 'community',
      seasonIndex: 8,
      round: 4,
      fixtureId: 'sc-8-community-4-1',
    })
    expect(duplicate?.heat).toBe(heat)
    expect(duplicate?.cupEliminations).toHaveLength(2)
  })

  it('does not count eliminations by different opponents as consecutive', () => {
    const game = makeS7Game(3012)
    const [oppA, oppB] = [game.aiTeams[0].id, game.aiTeams[1].id]
    recordCupElimination(game, { opponentId: oppA, cupId: 'community', seasonIndex: 7, round: 4, fixtureId: 'a7' })
    recordCupElimination(game, { opponentId: oppB, cupId: 'community', seasonIndex: 8, round: 4, fixtureId: 'b8' })
    expect(recordCupElimination(game, { opponentId: oppA, cupId: 'community', seasonIndex: 9, round: 4, fixtureId: 'a9' })).toBeNull()
    expect(game.rivalries ?? []).toHaveLength(0)
  })

  it('ignores a first leg even when it has a winner', () => {
    const game = makeS7Game(3013)
    recordCupElimination(game, { opponentId: game.aiTeams[0].id, cupId: 'league', leg: 1 })
    expect(game.rivalryLedger?.cupEliminations ?? []).toHaveLength(0)
  })
})

describe('S7 poaching rivalry helpers', () => {
  it('creates poaching grudges for Bosman and release-clause poaching idempotently', () => {
    const game = makeS7Game(3021)
    const opponentId = game.aiTeams[0].id
    const opponentName = game.aiTeams[0].name

    const first = recordBosmanPoaching(game, {
      opponentId,
      opponentName,
      playerId: 'star-1',
      playerName: '锋线核心',
      seasonIndex: 7,
    })
    expect(first?.reason).toBe('poaching')
    expect(first?.heat).toBe(1)
    expect(first?.poachEvents?.[0]).toMatchObject({ kind: 'bosman', seasonIndex: 7, playerName: '锋线核心' })

    const duplicate = recordPoachingRivalry(game, {
      opponentId,
      opponentName,
      kind: 'bosman',
      playerId: 'star-1',
      playerName: '锋线核心',
      seasonIndex: 7,
    })
    expect(duplicate?.heat).toBe(1)
    expect(duplicate?.poachEvents).toHaveLength(1)

    const second = recordReleaseClausePoaching(game, {
      opponentId,
      opponentName,
      playerId: 'star-2',
      playerName: '后防中坚',
      seasonIndex: 7,
    })
    expect(second?.reason).toBe('poaching')
    expect(second?.heat).toBe(2)
    expect(second?.poachEvents?.map((item) => item.kind)).toEqual(['bosman', 'release_clause'])

    const nonStarter = recordPoachingRivalry(game, {
      opponentId: game.aiTeams[1].id,
      kind: 'bosman',
      playerId: 'sub-1',
      seasonIndex: 7,
      wasStarter: false,
    })
    expect(nonStarter).toBeNull()
  })

  it('records a Bosman grudge only when a starting player actually leaves', () => {
    const game = makeS7Game(3022)
    const opponentId = game.aiTeams[0].id
    const opponentName = game.aiTeams[0].name
    const playerId = game.lineup.starters[0].playerId
    const ledger = ensureTransferLedger(game)
    ledger.preContracts.push({
      id: 'ai-bosman-7-test',
      playerId,
      playerName: '中场发动机',
      fromClubId: 'player',
      fromClubName: game.clubName,
      toClubId: opponentId,
      toClubName: opponentName,
      arrivesSeason: 8,
      wage: 50_000,
      years: 3,
      signingFee: 0,
      role: 'first-team',
    })

    const settle = (nextSeasonIndex: number) => settleSeasonTransferLedger({
      game, nextSeasonIndex, aiTeams: game.aiTeams, aiClubs: game.aiClubs, world: game.world,
    })
    settle(7)
    expect(game.rivalries ?? []).toHaveLength(0)
    settle(8)
    expect(game.roster.some(p => p.id === playerId)).toBe(false)
    const rival = game.rivalries?.find(r => r.opponentId === opponentId)
    expect(rival?.poachEvents?.[0]).toMatchObject({ kind: 'bosman', seasonIndex: 8, playerId })
    settle(8)
    expect(rival?.poachEvents).toHaveLength(1)
  })
})

describe('S7 schedule derby badges and H2H', () => {
  it('renders derby badge and head-to-head record in the schedule UI', () => {
    const game = makeS7Game(3031, '皇家马德里')
    onlineState.status = 'offline'
    const rivalId = 'ai_06'
    game.season.round = 1
    game.season.fixtures = [{ round: 1, homeId: 'player', awayId: rivalId, isPlayer: true, played: false }]
    recordRivalryMatchResult(game, rivalId, '巴塞罗那', 2, 1)
    expect(resolveDerbyInfo(game, rivalId)?.label).toBe('西班牙国家德比')
    setGame(game)
    const html = renderSeason()
    expect(html).toContain('derby-badge')
    expect(html).toContain('西班牙国家德比')
    expect(html).toContain('1胜 0平 0负')
  })
})
