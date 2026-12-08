import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import type { AddressInfo } from 'node:net'
import { createAppServer, type AppServer } from '../server/app.ts'
import { kickoffAtForRound } from '../src/game/calendar.ts'
import { createInitialGame } from '../src/game/state.ts'
import { createWorldGame } from '../src/game/world.ts'
import { marketValuation } from '../src/game/market-valuation.ts'
import { basePlayerMarketValue, VALUE_CAP } from '../src/game/pricing.ts'
import { bestMarketValue, buyFreeAgent, cancelListing, freeAgentAsking, listPlayer, settleMarket, suggestedPrice, NPC_BID_RATIO } from '../src/game/market.ts'
import { generateAIOffers, humanSaleTerms, localMarketClubs } from '../src/game/transfers.ts'
import { economyOf } from '../src/game/economy.ts'
import { renderTransfer } from '../src/ui/screens/transfer.ts'
import { emptyTeamStats } from '../src/game/pes/settle.ts'
import { slimMatchRecord } from '../server/state-sync.ts'
import { game as originalGame, setGame, ui } from '../src/ui/state.ts'
import { renderAcademy } from '../src/ui/screens/academy.ts'
import { renderDetailOverlay } from '../src/ui/screens/overlays.ts'
import { drainServerQueue, fastMatchResult } from './queued-server-helpers.ts'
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
const servers: AppServer[] = []
const dirs: string[] = []
afterEach(() => {
  setGame(originalGame)
  Object.assign(ui, initialUi)
  for (const app of servers.splice(0)) app.close()
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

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
    expect(suggestedPrice(game, player)).toBe(Math.max(1, Math.round(strong.value * NPC_BID_RATIO)))
    for (let i = 13; i <= 24; i++) game.matchHistory.unshift(report(game, i, [stat(player, 4)]))
    const weak = marketValuation(game, player)
    expect(weak.recentAverage).toBe(4)
    expect(weak.value).toBeLessThan(base)
    expect(weak.value).toBeGreaterThanOrEqual(base * 0.8 - 500)
    expect(player).toEqual(baseline)
    expect(suggestedPrice(game, player)).toBe(Math.max(1, Math.round(weak.value * NPC_BID_RATIO)))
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

  it('挂牌建议价、挂牌上限与人类放人口径同步动态身价，撤牌保留表现且售出重签后重置战绩起点', () => {
    const game = createInitialGame(122)
    const inLineup = new Set([...game.lineup.starters.map(s => s.playerId), ...game.lineup.bench])
    const player = game.roster.find(p => { const base = basePlayerMarketValue(p); return !inLineup.has(p.id) && base > 100_000 && base < VALUE_CAP / 2 })!
    delete player.starKey
    game.matchHistory = Array.from({ length: 10 }, (_, i) => report(game, i + 1, [stat(player, 8.6)]))
    setGame(game)
    Object.assign(ui, { screen: 'academy', detailPlayerId: player.id, playerDetailView: 'profile', academySearch: '', academyPos: 'ALL', academyEra: 'ALL' })
    const value = bestMarketValue(game, player)
    const base = basePlayerMarketValue(player)
    const ask = suggestedPrice(game, player)
    expect(value).toBeGreaterThan(base)
    expect(ask).toBe(Math.round(value * NPC_BID_RATIO))
    expect(humanSaleTerms(game, player).value).toBe(value)
    expect(renderAcademy()).toContain('近 10 场正式赛：8.60（有评分 10 场）')
    const profile = renderDetailOverlay()
    expect(profile).toContain('动态身价')
    expect(profile).toContain('<summary>估价依据</summary>')
    expect(profile).toContain('近 10 场正式赛：8.60（有评分 10 场）')
    expect(listPlayer(game, player.id, value + 1)).toMatchObject({ ok: false, error: expect.stringContaining('当前身价') })

    // 挂牌界面中建议价与已挂牌上限 / 成交概率均按动态身价展示，撤牌后表现仍保留。
    Object.assign(ui, { screen: 'transfer', transferTab: 'market', quickClearOpen: true })
    expect(renderTransfer()).toContain(`value="${ask}"`)
    expect(listPlayer(game, player.id, ask)).toEqual({ ok: true })
    expect(bestMarketValue(game, player)).toBe(value)
    const listedHtml = renderTransfer()
    expect(listedHtml).toContain(`>${value.toLocaleString()}</td>`)
    expect(listedHtml).toContain('>100%</td>')
    expect(cancelListing(game, player.id)).toEqual({ ok: true })
    expect(bestMarketValue(game, player)).toBe(value)

    // 按动态建议价挂牌成交后，再按底价买回会清空旧效力期的战绩加成，禁止用同一批比赛反复套现。
    expect(listPlayer(game, player.id, ask)).toEqual({ ok: true })
    expect(settleMarket(game, game.season.round)).toBe(ask)
    expect(freeAgentAsking(game, player)).toBe(base)
    expect(bestMarketValue(game, player)).toBe(base)
    economyOf(game).balance = base * 2
    expect(buyFreeAgent(game, player.id)).toEqual({ ok: true })
    const rejoined = game.roster.find(p => p.id === player.id)!
    expect(rejoined.valuationSince).toBe(10_010)
    expect(bestMarketValue(game, rejoined)).toBe(base)
    expect(suggestedPrice(game, rejoined)).toBe(Math.round(base * NPC_BID_RATIO))
    expect(listPlayer(game, rejoined.id, value)).toMatchObject({ ok: false, error: expect.stringContaining('当前身价') })

    // 新一段效力期间新打的正式赛会正常累计，再次拉高动态身价。
    for (let i = 11; i <= 20; i++) game.matchHistory.unshift(report(game, i, [stat(rejoined, 9.0)]))
    expect(bestMarketValue(game, rejoined)).toBeGreaterThan(base)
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

  it('联机 PUT /api/game 与轮次结算支持动态身价挂牌，并保护 valuationSince 不被客户端篡改', async () => {
    let clock = Date.UTC(2026, 10, 10, 8)
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-market-val-'))
    dirs.push(dir)
    const app = createAppServer({
      dataDir: dir,
      tickMs: 0,
      now: () => clock,
      matchQueue: {
        intervalMs: 0,
        compute: async (job) => {
          const result = await fastMatchResult(job)
          result.record.playerStats = ([['home', job.home], ['away', job.away]] as const).flatMap(([side, locked]) =>
            locked.team.lineup.starters.map((p) => ({
              sourceId: p.playerId,
              playerId: `${side}:${p.playerId}`,
              name: p.playerId,
              side,
              minutes: 90,
              rating: 9.8,
              onMinute: 0,
              offMinute: 90,
            }) as PlayerMatchStats))
          return result
        },
      },
    })
    servers.push(app)
    await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve))
    const baseUrl = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`

    const reg = await fetch(`${baseUrl}/api/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'dynamic_listing_coach', password: randomUUID() }),
    })
    expect(reg.status).toBe(201)
    const { token } = await reg.json() as { token: string }
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
    const load = async () => await (await fetch(`${baseUrl}/api/game`, { headers })).json() as { game: GameState; revision: number }
    const save = async (state: { game: GameState; revision: number }) =>
      fetch(`${baseUrl}/api/game`, { method: 'PUT', headers, body: JSON.stringify({ game: state.game, baseRevision: state.revision }) })

    // 第 1 轮开球并公布战报：出战球员获得 9.8 高分，动态身价上升。
    const first = await load()
    const kickoff1 = kickoffAtForRound(first.game.season.startedAt, 1)
    clock = kickoff1 - 30 * 60_000
    await drainServerQueue(app, dir, clock)
    clock = kickoff1 + 10 * 60_000
    await drainServerQueue(app, dir, clock)

    const afterR1 = await load()
    const starterIds = new Set(afterR1.game.lineup.starters.map((s) => s.playerId))
    const candidate = afterR1.game.roster.find((p) => {
      const base = basePlayerMarketValue(p)
      return starterIds.has(p.id) && p.positions.GK === 0 && base > 100_000 && base < VALUE_CAP / 2 && listPlayer(structuredClone(afterR1.game), p.id, base).ok
    })!
    expect(candidate).toBeTruthy()
    const baseVal = basePlayerMarketValue(candidate)
    const dynamicVal = bestMarketValue(afterR1.game, candidate)
    const dynamicAsk = suggestedPrice(afterR1.game, candidate)
    expect(dynamicVal).toBeGreaterThan(baseVal)
    expect(dynamicAsk).toBe(Math.round(dynamicVal * NPC_BID_RATIO))
    expect(dynamicAsk).toBeGreaterThan(Math.round(baseVal * NPC_BID_RATIO))

    // 玩家按动态建议价挂牌并保存；服务器保留动态挂牌价。
    expect(listPlayer(afterR1.game, candidate.id, dynamicAsk)).toEqual({ ok: true })
    expect((await save(afterR1)).status).toBe(200)
    const afterList = await load()
    expect(afterList.game.market?.listings).toHaveLength(1)
    expect(afterList.game.market!.listings[0].price).toBe(dynamicAsk)

    // 先验证直接塞入新签球员并试图绕过 valuationSince 时，服务器会强行压回最新战报时间；
    // 然后再保留真实挂牌，推进到第 2 轮结算并验证实际到账为动态建议价。
    const withTamper = structuredClone(afterList)
    const extraPlayer = structuredClone(afterList.game.freeStars[0] ?? candidate)
    extraPlayer.id = candidate.id + '-rejoin-probe'
    delete extraPlayer.youthOrigin
    delete extraPlayer.valuationSince
    withTamper.game.roster.push(extraPlayer)
    expect((await save(withTamper)).status).toBe(200)
    const checkedTamper = await load()
    const storedProbe = checkedTamper.game.roster.find(p => p.id === extraPlayer.id)!
    expect(storedProbe.valuationSince).toBe(kickoff1)
    // 客户端尝试抹除 valuationSince 时被服务器恢复。
    delete storedProbe.valuationSince
    expect((await save(checkedTamper)).status).toBe(200)
    const restoredProbe = await load()
    expect(restoredProbe.game.roster.find(p => p.id === extraPlayer.id)!.valuationSince).toBe(kickoff1)

    // 推进第 2 轮完成结算，动态挂牌价全额成交进账。
    const balanceBeforeSettle = economyOf(restoredProbe.game).balance
    const kickoff2 = kickoffAtForRound(restoredProbe.game.season.startedAt, 2)
    clock = kickoff2 - 30 * 60_000
    await drainServerQueue(app, dir, clock)
    clock = kickoff2 + 10 * 60_000
    await drainServerQueue(app, dir, clock)
    const settled = await load()
    expect(settled.game.market?.listings).toHaveLength(0)
    expect(economyOf(settled.game).balance - balanceBeforeSettle).toBeGreaterThanOrEqual(dynamicAsk)
    expect(settled.game.transferNews?.some(n => n.playerId === candidate.id && n.kind === 'listing' && n.amount === dynamicAsk)).toBe(true)
  }, 30_000)
})
