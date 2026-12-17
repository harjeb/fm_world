import { describe, expect, it } from 'vitest'
import { MatchScheduler } from '../server/match-scheduler.ts'
import type { MatchQueue } from '../server/match-queue.ts'
import { computeMatchJob, matchJobId, type MatchJob } from '../server/match-job.ts'
import { createOwnerlessWorld, createWorldGame, worldForClub } from '../src/game/world.ts'
import { DAY_MS } from '../src/game/calendar.ts'
import { ensureYouth, settleYouth, youthCA } from '../src/game/youth.ts'
import { DETAILED_TO_POSITION } from '../src/game/detailed-positions.ts'
import { createAIClub } from '../src/game/ai-club.ts'
import { settleClassicFixture, type ClassicCup, type ClassicTable } from '../src/game/events/classic-cup.ts'
import { archiveDepartingLegend, archivePrunedMatchRecordsForHallOfFame, clubCareer, collectHallOfFameOverview, unretireShirtNumber } from '../src/game/hall-of-fame.ts'
import { bestMarketValue } from '../src/game/market.ts'
import { STANDARD_MATCH_ENVIRONMENT } from '../src/game/match/environment.ts'
import { matchPreparation, opponentReport } from '../src/game/opponent-report.ts'
import { simulateAIFixturesInRound, simulateFixture } from '../src/game/season.ts'
import { recordAwardMatch, refreshSeasonHonours } from '../src/game/season-honours.ts'
import { setShirtNumbers } from '../src/game/shirt-numbers.ts'
import { createInitialGame } from '../src/game/state.ts'
import { counterIncomingOffer, setPlayerTransferStatus } from '../src/game/transfer-selling.ts'
import { generateAIOffers, type MarketClub } from '../src/game/transfers.ts'
import type { Fixture, MatchRecord, PlayerMatchStats } from '../src/game/types.ts'
import { alumniPanel, careerPanel, scoutPreview, seasonHonoursPanel } from '../src/ui/season-features.ts'
import { seasonIntroForGame } from '../src/game/season-intro.ts'
import { renderSeason } from '../src/ui/screens/season.ts'
import { renderHome } from '../src/ui/screens/home.ts'
import { game as currentGame, setGame } from '../src/ui/state.ts'

function game6() {
  const game = createInitialGame(707)
  game.season.index = 6
  return game
}

function stat(id: string, fields: Partial<PlayerMatchStats> = {}) {
  return { name: id, side: 'home', position: 'ST', goals: 1, rating: 7, minutes: 90,
    sourceId: id, playerId: `home:${id}`, ...fields } as PlayerMatchStats
}

function record(id: string, at: number, number: number) {
  return { id: 'm' + at, seasonIndex: 6, createdAt: at, isLeague: true, round: at, score: { home: 1, away: 0 },
    homeId: 'player', awayId: 'other', awayName: 'Away', playerStats: [stat(id, { number })] } as MatchRecord
}

describe('S6 pre-match dossier', () => {
  it('exposes all three features in the intro and renders both match preparation entrances', () => {
    const previous = currentGame
    const game = game6()
    try {
      setGame(game)
      expect(seasonIntroForGame(game)?.slides.map(s => s.id)).toEqual([
        'pitch-cards',
        'chemistry-rework',
        'club-budget',
        'position-complex',
        'pve-super-league',
        'opponent-report',
        'player-career',
        'season-honours',
      ])
      expect(JSON.stringify(seasonIntroForGame(game))).not.toContain('远征')
      expect(renderHome()).toContain('对手球探报告')
      expect(renderSeason()).toContain('对手球探报告')
      expect(renderSeason()).toContain('赛季个人荣誉')
    } finally {
      setGame(previous)
    }
  })
  it('uses the last five completed league results from the opponent perspective, without future results or former players', () => {
    const g = game6()
    const team = g.aiTeams[0]
    const core = team.players[0]
    g.season.fixtures = Array.from({ length: 8 }, (_, i): Fixture => ({
      homeId: 'player', awayId: team.id, round: i + 1, isPlayer: true, played: i !== 5,
      formations: ['442', '433'], score: { home: 0, away: 2 },
      scorers: [{ name: '<b>goal</b>', playerId: core.id, goals: 2, teamId: team.id }, { name: 'former', playerId: 'former', goals: 20, teamId: team.id }],
    }))
    const report = opponentReport(g.season, team.id, 'player', { rosterIds: new Set([core.id]), beforeRound: 8 })
    expect(report.form.map(row => row.round)).toEqual([7, 5, 4, 3, 2])
    expect(report.headToHead).toBe('0:2')
    expect(report.count).toBe(5)
    expect(report.threats).toMatchObject([{ id: core.id, goals: 10 }])
    const env = { ...STANDARD_MATCH_ENVIRONMENT, temperature: 36 }
    expect(matchPreparation(env).loss).toBe(81)
    expect(matchPreparation(env, 25, true).loss).toBeLessThan(81)
    const markup = scoutPreview(g, g.season.fixtures[7], env)
    expect(markup).toContain('对手球探报告')
    expect(markup.replace(/<[^>]+>/g, '')).toContain('60 分钟')
    expect(markup).not.toContain('<b>goal</b>')
    g.season.index = 5
    expect(scoutPreview(g, g.season.fixtures[7])).toBe('')
    expect(seasonHonoursPanel(g)).toBe('')
  })
})

describe('S6 career and awards', () => {
  it('publishes a shared result once and projects the winners without the private ledger', () => {
    const kickoffAt = Date.UTC(2026, 10, 9, 12)
    const { world } = createOwnerlessWorld(17, kickoffAt)
    const div = world.divisions[0]
    world.divisions = [div]
    world.seasonIndex = div.index = 6
    const fixture = div.fixtures[0]
    fixture.kickoffAt = kickoffAt
    div.fixtures = [fixture, { ...fixture, round: 2, kickoffAt: kickoffAt + DAY_MS }]
    const [home, away] = game6().aiTeams
    home.id = fixture.homeId
    away.id = fixture.awayId
    const input: MatchJob = {
      id: matchJobId(6, div.divisionId!, fixture), season: 6, divisionId: div.divisionId!, round: 1,
      kickoffAt, lockedAt: kickoffAt - 1800000, seed: 71, gameDayMs: div.gameDayMs,
      home: { team: home, injuries: {}, suspended: [], medical: 1, ai: true },
      away: { team: away, injuries: {}, suspended: [], medical: 1, ai: true },
    }
    const result = computeMatchJob(input)
    const queue = { entries: new Map([[input.id, {}]]), publishReady: () => true, read: () => ({ input, result }), published() {} } as unknown as MatchQueue
    const scheduler = new MatchScheduler(queue, { world, seed: 17 }, () => null, () => {})
    scheduler.refresh(kickoffAt)
    expect(div.honours).toBeUndefined()
    scheduler.refresh(kickoffAt + 3600000)
    scheduler.refresh(kickoffAt + 3600001)
    expect(div.honours?.goldenBall?.apps).toBe(1)
    expect(div.awardRace).toBeDefined()
    const view = worldForClub(world, home.id)
    expect(view.divisions[0].honours).toEqual(div.honours)
    expect(view.divisions[0].awardRace).toBeUndefined()
  }, 30000)

  it('ignores legacy appointments and preserves normal academy growth', () => {
    const at = Date.UTC(2026, 10, 18, 1)
    const game = createWorldGame(84502, undefined, 'Academy', at)
    game.world!.seasonIndex = game.season.index = 6
    game.season.fixtures.forEach(f => { f.played = true })
    ensureYouth(game, at)
    const trainee = game.youth!.members[0]
    const start = trainee.settledAt
    const position = DETAILED_TO_POSITION[trainee.plans[0].plan.position]
    const ca = (appointedAt?: number) => {
      const copy = structuredClone(game)
      if (appointedAt) {
        const legacy = { entries: [], retiredNumbers: [], academyCoach: { playerId: 'mentor', name: 'Mentor', season: 6, position, appointedAt } }
        copy.hallOfFame = legacy
      }
      settleYouth(copy, start + DAY_MS)
      return youthCA(copy.youth!.members[0].player)
    }
    const baseline = ca()
    expect(baseline).toBeGreaterThan(youthCA(trainee.player))
    expect(ca(start)).toBe(baseline)
    expect(ca(start + 1)).toBe(baseline)
  })
  it('uses actual offline league records across both teams, selects a unique XI and archives results without a live ledger', () => {
    const game = game6()
    const fixture = game.season.fixtures.find(f => f.isPlayer && f.round === 1)!
    expect(simulateFixture(game, fixture, true)).toBeTruthy()
    simulateAIFixturesInRound(game, 1)
    const board = game.season.honours!
    expect(board.final).toBe(false)
    expect(board.goldenBall?.rating).toBeGreaterThan(0)
    expect(new Set(board.eleven.map(p => p.playerId)).size).toBe(11)
    expect(board.eleven.filter(p => p.position === 'GK')).toHaveLength(1)
    expect(game.season.fixtures.filter(f => f.round === 1).every(f => f.formations)).toBe(true)
    expect(seasonHonoursPanel(game)).toContain('实时候选')
    game.season.finished = true
    refreshSeasonHonours(game.season, new Map())
    expect(game.season.awardRace).toBeUndefined()
    expect(game.season.honours?.final).toBe(true)
    const previous = structuredClone(game.season)
    game.seasonHistory = [previous]
    game.season = { ...game.season, index: 7, finished: false, honours: undefined }
    expect(seasonHonoursPanel(game)).toContain('S6 · 历届荣誉')
  }, 30000)

  it('weights by minutes, skips duplicate fixtures and keeps U21 and keeper eligibility separate', () => {
    const game = game6()
    const [home, away] = game.aiTeams
    const [adult, junior, cameo, keeper] = home.players
    adult.age = 25
    junior.age = 21
    cameo.age = 18
    keeper.age = 29
    const fixture = { ...game.season.fixtures[0], played: true }
    const result = { score: { home: 2, away: 0 }, playerStats: [
      stat(adult.id, { rating: 8 }), stat(junior.id, { rating: 7.5 }), stat(cameo.id, { rating: 10, minutes: 3 }),
      stat(keeper.id, { rating: 7.1, position: 'GK', goals: 0 }),
    ] }
    for (let i = 0; i < 2; i++) recordAwardMatch(game.season, fixture, result, home, away)
    refreshSeasonHonours(game.season, new Map())
    expect(game.season.honours?.goldenBall).toMatchObject({ playerId: adult.id, apps: 1 })
    expect(game.season.honours?.youngPlayer?.playerId).toBe(junior.id)
    expect(game.season.honours?.goldenGlove?.playerId).toBe(keeper.id)
  })

  it('preserves the last shirt, yearly totals, farewell and shirt succession across pruning', () => {
    const game = game6()
    const player = game.roster[0]
    game.matchHistory = Array.from({ length: 100 }, (_, i) => record(player.id, 100 - i, i < 20 ? 10 : 7))
    archiveDepartingLegend(game, player, 'retired')
    game.roster.shift()
    expect(game.hallOfFame?.retirees?.[0].farewell?.round).toBe(100)
    delete game.hallOfFame!.candidates
    const shirt = () => collectHallOfFameOverview(game).eligibleCandidates.find(p => p.playerId === player.id)?.shirtNumber
    expect(shirt()).toBe(10)
    game.matchHistory.reverse()
    expect(shirt()).toBe(10)
    archivePrunedMatchRecordsForHallOfFame(game, game.matchHistory.splice(80))
    expect(shirt()).toBe(10)
    expect(clubCareer(game, player.id).years[0]).toMatchObject({ apps: 100, minutes: 9000 })
    expect(careerPanel(game, player)).toContain('100 场')
    expect(alumniPanel(game)).toContain('告别战')
    expect(alumniPanel(game)).not.toContain('hof-appoint-coach')
    expect(alumniPanel(game)).not.toContain('青训教练')
    expect(JSON.stringify(seasonIntroForGame(game))).not.toContain('青训教练')
    game.hallOfFame!.retiredNumbers.push({ number: 99, retiredAt: 1, retiredSeason: 6, playerId: player.id, playerName: player.name, position: 'ST' })
    expect(unretireShirtNumber(game, 99).ok).toBe(true)
    game.roster.forEach((p, i) => { p.number = i + 1 })
    expect(setShirtNumbers(game, [{ playerId: game.roster[0].id, number: 99 }]).ok).toBe(true)
    expect(game.hallOfFame?.succession?.[0].successor).toBe(game.roster[0].name)
  })
})

describe('S6 regressions', () => {
  it('checks the seller floor after applying the Super AI ceiling and also caps counters', () => {
    const game = game6()
    const team = game.aiTeams[0]
    const state = createAIClub({ id: team.id, tier: 'champions' }, 707)
    const buyer: MarketClub = { team, state, tier: 'champions', id: team.id, name: team.name }
    state.economy.balance = 500000000
    const player = game.roster.find(p => bestMarketValue(game, p) === 87000)!
    const offer = (maxFee: number) => generateAIOffers({ game, clubs: [buyer], seed: 707, round: 2, season: 6, now: Date.UTC(2026, 10, 10),
      superAiTargets: new Map([[buyer.id, [{ playerId: player.id, maxFee }]]]) })
    expect(setPlayerTransferStatus(game, player.id, 'listed', { askingPrice: 78300, autoRejectBelow: 69600 }).ok).toBe(true)
    expect(offer(60000)).toBeNull()
    const accepted = offer(69600)!
    expect(accepted).toMatchObject({ amount: 69600, aiMaxWillingness: 69600 })
    const response = counterIncomingOffer({ game, buyer, offerId: accepted.id, counter: { upfront: 36000, installments: { seasons: 2, total: 36000 } } })
    expect(response.status).toBe('compromised')
    expect(response.offer?.amount).toBe(69600)
  })

  it('uses scheduled heat or final worker loss exactly once, preserving legacy seasons', () => {
    const remaining = (temperature: number, workerLoss?: number, seasonIndex = 6) => {
      const cup = { seasonIndex, entries: { a: {}, b: {} }, roundEnvironments: [{ ...STANDARD_MATCH_ENVIRONMENT, temperature }] } as unknown as ClassicCup
      const fixture = { id: 'f', round: 1, homeId: 'a', awayId: 'b' }
      const table = { round: 1 } as ClassicTable
      const record = { id: 'f', score: { home: 1, away: 0 }, keyEvents: [], playerStats: [stat('a-p1')] }
      expect(settleClassicFixture(cup, table, fixture, record, workerLoss ? { 'a-p1': workerLoss } : undefined)).toBe(true)
      expect(settleClassicFixture(cup, table, fixture, record)).toBe(false)
      return cup.entries.a.condition!['a-p1']
    }
    expect(remaining(18)).toBe(30)
    expect(remaining(36)).toBeCloseTo(18.8)
    expect(remaining(36, 73)).toBe(27)
    expect(remaining(36, 73, 5)).toBe(30)
  })
})
