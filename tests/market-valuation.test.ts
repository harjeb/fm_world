import { afterEach, describe, expect, it } from 'vitest'
import { createInitialGame } from '../src/game/state.ts'
import { createWorldGame } from '../src/game/world.ts'
import { marketValuation } from '../src/game/market-valuation.ts'
import { basePlayerMarketValue, VALUE_CAP } from '../src/game/pricing.ts'
import { bestMarketValue, freeAgentAsking, listPlayer, suggestedPrice, NPC_BID_RATIO } from '../src/game/market.ts'
import { generateAIOffers, localMarketClubs } from '../src/game/transfers.ts'
import { emptyTeamStats } from '../src/game/pes/settle.ts'
import { slimMatchRecord } from '../server/state-sync.ts'
import { game as originalGame, setGame, ui } from '../src/ui/state.ts'
import { renderAcademy } from '../src/ui/screens/academy.ts'
import { renderDetailOverlay } from '../src/ui/screens/overlays.ts'
import type { GameState, MatchRecord, Player, PlayerMatchStats } from '../src/game/types.ts'

function stat(player: Player, rating: number | undefined, overrides: Partial<PlayerMatchStats> = {}): PlayerMatchStats {
  return { playerId: `home:${player.id}`, name: player.name, side: 'home', minutes: 90, rating, goals: 0, shots: 0, passes: 0, passesCompleted: 0, tackles: 0, interceptions: 0, distance: 0, touches: 0, staminaLeft: 70, ...overrides }
}

function report(game: GameState, num: number, playerStats: PlayerMatchStats[], overrides: Partial<MatchRecord> = {}): MatchRecord {
  return {
    id: `form-${num}`, seed: num, createdAt: 10_000 + num, seasonIndex: game.season.index, isLeague: true,
    homeId: 'player', awayId: 'opponent', homeName: game.clubName, awayName: '对手', opponentId: 'opponent', score: { home: 0, away: 0 }, result: 'draw',
    stats: { home: emptyTeamStats(), away: emptyTeamStats() }, playerStats, keyEvents: [], skillStats: [], failureStats: [], instructions: [], lineup: game.lineup, ...overrides,
  }
}

const initialUi = { ...ui }
afterEach(() => { setGame(originalGame); Object.assign(ui, initialUi) })

describe('本队动态身价', () => {
  it('正式比赛有表现溢价与折价，样本较少更稳定，原始底价与属性不变', () => {
    const game = createInitialGame(122)
    const player = game.roster.find(p => { const base = basePlayerMarketValue(p); return base > 100_000 && base < VALUE_CAP / 2 })!
    const baseline = structuredClone(player)
    const base = basePlayerMarketValue(player)
    expect(bestMarketValue(game, player)).toBe(base)
    game.matchHistory.unshift(report(game, 1, [stat(player, 10, { minutes: 10 })]))
    const cameo = marketValuation(game, player)
    expect(cameo.recentRatedMatches).toBe(1)
    expect(cameo.value / base).toBeLessThan(1.01)
    for (let i = 2; i <= 12; i++) game.matchHistory.unshift(report(game, i, [stat(player, 9)]))
    const strong = marketValuation(game, player)
    expect(strong.recentRatedMatches).toBe(10)
    expect(strong.seasonRatedMatches).toBe(12)
    expect(strong.value).toBeGreaterThan(cameo.value)
    expect(strong.value).toBeLessThanOrEqual(base * 1.25 + 500)
    expect(strong.baseValue).toBe(base)
    for (let i = 13; i <= 24; i++) game.matchHistory.unshift(report(game, i, [stat(player, 4)]))
    const weak = marketValuation(game, player)
    expect(weak.recentAverage).toBe(4)
    expect(weak.value).toBeLessThan(base)
    expect(weak.value).toBeGreaterThanOrEqual(base * 0.8 - 500)
    expect(player).toEqual(baseline)
    expect(suggestedPrice(game, player)).toBe(Math.round(base * NPC_BID_RATIO))
  })

  it('近十场分数相同，持续的赛季表现仍会拉开身价', () => {
    const game = createInitialGame(122)
    const player = game.roster.find(p => { const base = basePlayerMarketValue(p); return base > 100_000 && base < VALUE_CAP / 2 })!
    const recent = Array.from({ length: 10 }, (_, i) => report(game, i + 20, [stat(player, 7.6)]))
    const withSeason = (earlierRating: number) => marketValuation({ ...game, matchHistory: [...recent, ...Array.from({ length: 20 }, (_, i) => report(game, i, [stat(player, earlierRating)]))] }, player)
    const strong = withSeason(8.0), weak = withSeason(5.0)
    expect(strong.recentAverage).toBe(weak.recentAverage)
    expect(strong.seasonAverage!).toBeGreaterThan(weak.seasonAverage!)
    expect(strong.value).toBeGreaterThan(weak.value)
  })

  it('最近十次实际出场按时间选取，赛季杯计入，挑战、对手、重复和未出场不计', () => {
    const game = createInitialGame(411)
    const player = game.roster[0]
    game.matchHistory = Array.from({ length: 13 }, (_, i) => report(game, i, [stat(player, i < 5 ? 5 : 8)]))
    game.matchHistory.push(report(game, 999, [stat(player, 10, { minutes: 0 }), stat(player, 10, { side: 'away', sourceId: player.id })]))
    const cup = report(game, 22, [stat(player, 7, { side: 'away', playerId: `away:${player.id}` })], { isLeague: false, cupId: 'season-league', mode: 'cup', homeId: 'opponent', awayId: 'player' })
    const legacy = report(game, 21, [stat(player, undefined)])
    game.challengeHistory = [cup, cup, legacy, report(game, 23, [stat(player, 10)], { isLeague: false, cupId: 'community', mode: 'cup' })]
    const valuation = marketValuation(game, player)
    expect(valuation.recentRatedMatches).toBe(9)
    expect(valuation.recentAverage).toBeCloseTo((7 + 8 * 8) / 9)
    expect(valuation.seasonRatedMatches).toBe(14)
    const slim = { ...game, matchHistory: game.matchHistory.map(record => slimMatchRecord(record)), challengeHistory: game.challengeHistory.map(record => slimMatchRecord(record)) }
    expect(marketValuation(slim, player)).toEqual(valuation)
  })

  it('换季参考上季；本季积累足够出场后不再用上季均分，外队身价不借用本队战报', () => {
    const game = createInitialGame(621); const player = game.roster[0]
    game.season.index = 3
    game.matchHistory = Array.from({ length: 10 }, (_, i) => report(game, i, [stat(player, 9)], { seasonIndex: 2 }))
    game.matchHistory.push(report(game, 100, [stat(player, 10)], { seasonIndex: 1 }))
    expect(marketValuation(game, player)).toMatchObject({ usesPreviousSeason: true, seasonAverage: 9, seasonRatedMatches: 10 })
    for (let i = 10; i < 15; i++) game.matchHistory.unshift(report(game, i, [stat(player, 6)]))
    expect(marketValuation(game, player)).toMatchObject({ usesPreviousSeason: false, seasonAverage: 6, seasonRatedMatches: 5, recentAverage: 7.5 })
    game.roster = game.roster.filter(p => p.id !== player.id)
    expect(bestMarketValue(game, player)).toBe(basePlayerMarketValue(player))
    expect(freeAgentAsking(game, player)).toBe(basePlayerMarketValue(player))
  })

  it('球员列表和档案显示估价依据；系统挂牌上限不跟着表现溢价提高', () => {
    const game = createInitialGame(122)
    const player = game.roster.find(p => { const base = basePlayerMarketValue(p); return base > 100_000 && base < VALUE_CAP / 2 })!
    game.matchHistory = Array.from({ length: 10 }, (_, i) => report(game, i, [stat(player, 8.6)]))
    setGame(game)
    Object.assign(ui, { screen: 'academy', detailPlayerId: player.id, playerDetailView: 'profile', academySearch: '', academyPos: 'ALL', academyEra: 'ALL' })
    const value = bestMarketValue(game, player)
    const base = basePlayerMarketValue(player)
    expect(value).toBeGreaterThan(base)
    expect(renderAcademy()).toContain('近 10 场正式赛：8.60（有评分 10 场）')
    const profile = renderDetailOverlay()
    expect(profile).toContain('动态身价')
    expect(profile).toContain('<summary>估价依据</summary>')
    expect(profile).toContain('近 10 场正式赛：8.60（有评分 10 场）')
    expect(listPlayer(game, player.id, value)).toMatchObject({ ok: false, error: expect.stringContaining('系统按原始 CA') })
    expect(freeAgentAsking(game, player)).toBe(base)
  })

  it('新 AI 报价以动态身价为参考，旧报价金额保持锁定', () => {
    const game = createWorldGame(2401)
    const clubs = localMarketClubs(game)
    for (const club of clubs) club.state.economy.balance = 300_000_000
    game.matchHistory = Array.from({ length: 10 }, (_, i) => report(game, i, game.roster.map(player => stat(player, 9))))
    let offer: ReturnType<typeof generateAIOffers> = null
    for (let round = 1; round <= 200 && !offer; round++) offer = generateAIOffers({ game, clubs, season: game.season.index, round, now: 20_000, seed: game.seed })
    expect(offer).not.toBeNull()
    const player = game.roster.find(p => p.id === offer!.playerId)!
    expect(offer!.value).toBe(bestMarketValue(game, player))
    expect(offer!.value).toBeGreaterThan(basePlayerMarketValue(player))
    const snapshot = structuredClone(offer)
    game.matchHistory = []
    expect(bestMarketValue(game, player)).toBe(basePlayerMarketValue(player))
    expect(offer).toEqual(snapshot)
  })
})
