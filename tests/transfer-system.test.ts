import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { createAppServer, type AppServer } from '../server/app.ts'
import {
  AI_SEASON_BUY_LIMIT,
  AI_UNTOUCHABLE_LIMIT,
  HIGH_OFFER_RATIO,
  UNHAPPY_ENERGY_RATE,
  YOUNG_STARTER_PREMIUM,
  aiBuysLeft,
  aiUntouchableIds,
  assessRelease,
  minutesShareOf,
  noteAIBuy,
  releaseChance,
} from '../src/game/transfer-rules.ts'
import { aiPoachRound, expireOffers, generateAIOffers, joinAIClub, localMarketClubs, respondToOffer, type MarketClub } from '../src/game/transfers.ts'
import { aiBidFor, aiSignFreeAgents, playerValue } from '../src/game/ai-club.ts'
import { aiTransferOffers, clubSaleTerms, previewClubSigning, signClubPlayer } from '../src/game/market.ts'
import { refreshAILineups, validateLineup } from '../src/game/squad.ts'
import { currentEnergy, settleEnergy } from '../src/game/energy.ts'
import { startTraining } from '../src/game/actions.ts'
import { catchUpSeason } from '../src/game/season.ts'
import { GAME_DAY_MS, seasonStartForRound } from '../src/game/calendar.ts'
import { economyOf } from '../src/game/economy.ts'
import { playerMarketValue } from '../src/game/pricing.ts'
import { createWorldGame } from '../src/game/world.ts'
import type { GameState, Lineup, Player } from '../src/game/types.ts'

const lineupWith = (starters: string[], bench: string[] = []): Pick<Lineup, 'starters' | 'bench'> => ({
  starters: starters.map((playerId, index) => ({ slotId: `s${index}`, playerId, role: 'cm_organizer' })),
  bench,
})

describe('俱乐部放人规则', () => {
  const value = 1_000_000
  it('年轻主力是非卖品；29 岁以上的主力至少多给 30%，当打之年的主力至少多给 50%', () => {
    const young = assessRelease({ player: { id: 'a', age: 22 }, lineup: lineupWith(['a']), value })
    expect(young.status).toBe('key')
    expect(young.requiredPremium).toBeNull()
    expect(young.asking).toBeNull()
    expect(releaseChance(young, value * 3)).toBe(0)
    const veteran = assessRelease({ player: { id: 'a', age: 31 }, lineup: lineupWith(['a']), value })
    expect(veteran.requiredPremium).toBe(0.3)
    expect(veteran.asking).toBe(1_300_000)
    const prime = assessRelease({ player: { id: 'a', age: 27 }, lineup: lineupWith(['a']), value })
    expect(prime.requiredPremium).toBe(0.5)
  })

  it('年轻主力最近很少上场时可以谈；冷板凳多给 5% 就能谈；轮换按出场时间要价', () => {
    const benchedYoung = assessRelease({ player: { id: 'a', age: 21 }, lineup: lineupWith(['a']), minutes: Array(20).fill(20), value })
    expect(benchedYoung.status).not.toBe('key')
    expect(benchedYoung.requiredPremium).not.toBeNull()
    const fringe = assessRelease({ player: { id: 'b', age: 26 }, lineup: lineupWith(['x']), minutes: Array(20).fill(0), value })
    expect(fringe.status).toBe('fringe')
    expect(fringe.requiredPremium).toBe(0.05)
    expect(releaseChance(fringe, 1_050_000)).toBeGreaterThanOrEqual(0.8)
    const rotation = assessRelease({ player: { id: 'c', age: 26 }, lineup: lineupWith(['x'], ['c']), minutes: Array(20).fill(45), value })
    expect(rotation.status).toBe('rotation')
    expect(rotation.requiredPremium).toBeCloseTo(0.1 + 0.3 * 0.5, 5)
    const youngRotation = assessRelease({ player: { id: 'c', age: 20 }, lineup: lineupWith(['x'], ['c']), minutes: Array(20).fill(45), value })
    expect(youngRotation.requiredPremium).toBeCloseTo(0.1 + 0.3 * 0.5 + 0.1, 5)
  })

  it('低于要价一律不谈；达到要价后溢价越多越容易成交', () => {
    const veteran = assessRelease({ player: { id: 'a', age: 33 }, lineup: lineupWith(['a']), value })
    expect(releaseChance(veteran, 1_299_000)).toBe(0)
    const atAsking = releaseChance(veteran, 1_300_000)
    const more = releaseChance(veteran, 1_500_000)
    expect(atAsking).toBeGreaterThan(0)
    expect(more).toBeGreaterThan(atAsking)
  })

  it('出场时间：5 场以上记录按记录算（不足 20 场用阵容估算补齐），否则按阵容角色估算', () => {
    expect(minutesShareOf(undefined, lineupWith(['a']), 'a').share).toBeGreaterThan(0.85)
    expect(minutesShareOf([90, 90], lineupWith([], []), 'a').share).toBe(0)
    expect(minutesShareOf(Array(20).fill(45), lineupWith([]), 'a').share).toBeCloseTo(0.5, 5)
    expect(minutesShareOf(Array(10).fill(90), lineupWith([]), 'a').share).toBeCloseTo(0.5, 5)
  })
})

/** 找一名肯定能买到、而且买得起的冷板凳球员：俱乐部和球员两关的概率都封顶。 */
function easyTarget(game: GameState, budget = Infinity): { teamId: string; player: Player; offer: number } {
  const candidates = game.aiTeams
    .flatMap((team) => team.players.map((player) => ({ team, player, offer: Math.ceil(playerMarketValue(player) * 1.6 / 1000) * 1000 })))
    .filter((item) => item.offer <= budget)
    .sort((a, b) => a.offer - b.offer)
  for (const { team, player, offer } of candidates) {
    const preview = previewClubSigning(game, team, player, offer, { goal: 'title', role: 'star' })
    if (preview.club.status === 'fringe' && preview.club.chance >= 0.97 && preview.player.chance >= 0.98) return { teamId: team.id, player, offer }
  }
  throw new Error('没有找到合适的球员')
}

describe('玩家向 AI 球队买人', () => {
  it('AI 球队最多只有 3 名最重要的核心非卖品；非核心年轻主力也可按高溢价谈判', () => {
    const game = createWorldGame(2103)
    const team = game.aiTeams[0]
    // 即使首发里有多名 ≤24 岁的年轻球员，每支 AI 球队的非卖品名额也严格限制为 3 名
    for (const starter of team.lineup.starters) {
      const p = team.players.find((item) => item.id === starter.playerId)!
      p.age = 21
    }
    const untouchables = aiUntouchableIds(team)
    expect(untouchables.size).toBe(AI_UNTOUCHABLE_LIMIT)
    expect(AI_UNTOUCHABLE_LIMIT).toBe(3)
    // 3 个名额必须全部来自首发阵容
    const starterSet = new Set(team.lineup.starters.map((s) => s.playerId))
    for (const id of untouchables) expect(starterSet.has(id)).toBe(true)

    const offers = aiTransferOffers(game).filter((o) => o.team.id === team.id)
    const untouchableOffers = offers.filter((o) => o.asking === null || o.blocked !== null)
    expect(untouchableOffers).toHaveLength(AI_UNTOUCHABLE_LIMIT)

    // 其余非核心年轻主力不再是非卖品，可正常给出报价并谈判
    const otherYoungStarter = offers.find((o) => starterSet.has(o.player.id) && !untouchables.has(o.player.id))!
    expect(otherYoungStarter).toBeDefined()
    expect(otherYoungStarter.asking).not.toBeNull()
    expect(otherYoungStarter.blocked).toBeNull()
    expect(otherYoungStarter.terms.requiredPremium!).toBeGreaterThanOrEqual(YOUNG_STARTER_PREMIUM)

    // 3 名核心非卖品依旧直接拒绝
    const coreId = [...untouchables][0]
    expect(signClubPlayer(game, team.id, coreId, 99_000_000, { goal: 'title', role: 'star' })).toMatchObject({
      ok: false,
      error: expect.stringContaining('非卖品'),
    })
  })

  it('非卖品和低于要价的报价直接拒绝；成交后人离开对方、钱进对方账本、不占对方买人名额', () => {
    const game = createWorldGame(2101)
    const team = game.aiTeams[0]
    const coreId = [...aiUntouchableIds(team)][0]
    expect(signClubPlayer(game, team.id, coreId, 99_000_000, { goal: 'title', role: 'star' })).toMatchObject({ ok: false, error: expect.stringContaining('非卖品') })
    economyOf(game).balance = 100_000_000
    const { teamId, player, offer } = easyTarget(game)
    expect(signClubPlayer(game, teamId, player.id, Math.floor(playerMarketValue(player) * 0.9), { goal: 'title', role: 'star' })).toMatchObject({ ok: false, error: expect.stringContaining('要价') })
    const seller = game.aiClubs![teamId]
    const sellerBefore = seller.economy.balance
    const result = signClubPlayer(game, teamId, player.id, offer, { goal: 'title', role: 'star' })
    expect(result.ok, result.error).toBe(true)
    expect(game.roster.some((item) => item.id === player.id)).toBe(true)
    expect(game.aiTeams.find((item) => item.id === teamId)!.players.some((item) => item.id === player.id)).toBe(false)
    expect(seller.economy.balance).toBe(sellerBefore + offer)
    expect(aiBuysLeft(seller, game.season.index)).toBe(AI_SEASON_BUY_LIMIT)
  })

  it('对方阵容只剩一套比赛名单（18 人）时不再放人', () => {
    const game = createWorldGame(2102)
    economyOf(game).balance = 100_000_000
    const { teamId, player, offer } = easyTarget(game)
    const team = game.aiTeams.find((item) => item.id === teamId)!
    team.players = [player, ...team.players.filter((item) => item.id !== player.id)].slice(0, 18)
    expect(signClubPlayer(game, teamId, player.id, offer, { goal: 'title', role: 'star' })).toMatchObject({ ok: false, error: expect.stringContaining('不再放人') })
  })
})

describe('AI 每赛季最多买 5 人', () => {
  it('名额用完后不再出价，也不再签自由球员', () => {
    const game = createWorldGame(2201)
    const club = localMarketClubs(game)[0]
    for (let index = 0; index < AI_SEASON_BUY_LIMIT; index++) noteAIBuy(club.state, game.season.index)
    expect(aiBuysLeft(club.state, game.season.index)).toBe(0)
    // 换赛季名额自动重置
    expect(aiBuysLeft(club.state, game.season.index + 1)).toBe(AI_SEASON_BUY_LIMIT)
    const player = game.freeStars[0]
    club.state.economy.balance = 100_000_000
    expect(aiBidFor({ state: club.state, tier: club.tier, player, squad: [], value: playerValue(player), minimum: playerValue(player), buysLeft: 0 })).toBeNull()
    for (const state of Object.values(game.aiClubs!)) for (let index = 0; index < AI_SEASON_BUY_LIMIT; index++) noteAIBuy(state, game.season.index)
    const before = game.freeStars.length
    for (let round = 1; round <= 10; round++) aiSignFreeAgents(game, round)
    expect(game.freeStars.length).toBe(before)
  })
})

describe('AI 买进来的球员排进首发', () => {
  const bestFreeStar = (game: GameState): Player => [...game.freeStars].sort((a, b) => playerMarketValue(b) - playerMarketValue(a))[0]

  it('签下球星后直接进首发、算主力，主力的身价不再低于冷板凳', () => {
    const game = createWorldGame(2101)
    const buyer = localMarketClubs(game)[0]
    const star = bestFreeStar(game)
    game.freeStars = game.freeStars.filter((player) => player.id !== star.id)
    joinAIClub(buyer, star, 1, game.season.index)
    expect(validateLineup(buyer.team.players, buyer.team.lineup).valid).toBe(true)
    expect(buyer.team.lineup.starters.some((starter) => starter.playerId === star.id)).toBe(true)
    const rows = aiTransferOffers(game).filter((row) => row.team.id === buyer.team.id)
    expect(rows.find((row) => row.player.id === star.id)!.terms.status).toBe('key')
    const average = (status: string) => {
      const picked = rows.filter((row) => row.terms.status === status)
      return picked.reduce((sum, row) => sum + row.terms.value, 0) / Math.max(1, picked.length)
    }
    expect(average('key')).toBeGreaterThan(average('fringe'))
  })

  it('旧存档里买进来却坐在名单外的球员，重排一次就进首发；再排没有变化', () => {
    const game = createWorldGame(2102)
    const team = game.aiTeams[0]
    const star = bestFreeStar(game)
    // 旧逻辑：只把人加进名单，阵容仍合法所以没动。
    team.players = [...team.players, star]
    expect(team.lineup.starters.some((starter) => starter.playerId === star.id)).toBe(false)
    expect(clubSaleTerms(game, team, star).status).toBe('fringe')
    expect(refreshAILineups([team])).toBe(true)
    expect(team.lineup.starters.some((starter) => starter.playerId === star.id)).toBe(true)
    expect(clubSaleTerms(game, team, star).status).toBe('key')
    expect(refreshAILineups([team])).toBe(false)
  })
})

/** 让一家 AI 缺前锋、钱很多：它就会去别的 AI 球队挖前锋。 */
function hungryClubs(seed: number): { game: GameState; clubs: MarketClub[]; buyer: MarketClub } {
  const game = createWorldGame(seed)
  const clubs = localMarketClubs(game)
  const buyer = clubs[0]
  buyer.team.players = buyer.team.players.filter((player) => !(player.positions.ST >= 70))
  buyer.state.economy.balance = 200_000_000
  return { game, clubs, buyer }
}

describe('AI 之间挖人', () => {
  it('按需向其他 AI 球队报价，卖方按放人规则放人；买方占名额、付钱，卖方收钱', () => {
    const { game, clubs, buyer } = hungryClubs(2301)
    const balances = new Map(clubs.map((club) => [club.id, club.state.economy.balance]))
    const all: ReturnType<typeof aiPoachRound> = []
    for (let round = 1; round <= 60 && !all.some((move) => move.buyerId === buyer.id); round++) {
      all.push(...aiPoachRound({ clubs, season: game.season.index, round, seed: game.seed, appearances: game.appearances, maxMoves: 3 }))
    }
    const move = all.find((item) => item.buyerId === buyer.id)
    expect(move).toBeDefined()
    expect(buyer.team.players.some((player) => player.id === move!.playerId)).toBe(true)
    const seller = clubs.find((club) => club.id === move!.sellerId)!
    expect(seller.team.players.some((player) => player.id === move!.playerId)).toBe(false)
    // 账本对得上：每家 = 原来的钱 + 卖人收入 − 买人支出
    for (const club of clubs) {
      const received = all.filter((item) => item.sellerId === club.id).reduce((sum, item) => sum + item.amount, 0)
      const paid = all.filter((item) => item.buyerId === club.id).reduce((sum, item) => sum + item.amount, 0)
      expect(club.state.economy.balance, club.name).toBe(balances.get(club.id)! + received - paid)
    }
    expect(aiBuysLeft(buyer.state, game.season.index)).toBeLessThan(AI_SEASON_BUY_LIMIT)
  })

  it('不论挖多少轮，每家 AI 一个赛季最多买进 5 人', () => {
    const { game, clubs } = hungryClubs(2302)
    for (const club of clubs) club.state.economy.balance = 500_000_000
    for (let round = 1; round <= 200; round++) aiPoachRound({ clubs, season: game.season.index, round, seed: game.seed, maxMoves: 5 })
    for (const club of clubs) expect(aiBuysLeft(club.state, game.season.index)).toBeGreaterThanOrEqual(0)
    for (const club of clubs) expect(club.state.transfers?.bought ?? 0).toBeLessThanOrEqual(AI_SEASON_BUY_LIMIT)
  })
})

/** 一直推轮次直到 AI 给玩家报价（只在转会窗口里）。 */
function firstOffer(game: GameState, clubs: MarketClub[], now: number) {
  economyOf(game)
  for (const club of clubs) club.state.economy.balance = 300_000_000
  for (let round = 1; round <= 200; round++) {
    const offer = generateAIOffers({ game, clubs, season: game.season.index, round, now, seed: game.seed })
    if (offer) return offer
  }
  throw new Error('没有收到报价')
}

describe('AI 给玩家报价', () => {
  it('接受：球员去对方，钱到账，对方占一个买人名额；同一名球员的其他报价撤回', () => {
    const game = createWorldGame(2401)
    const clubs = localMarketClubs(game)
    const now = Date.now()
    const offer = firstOffer(game, clubs, now)
    expect(offer.expiresAt - offer.createdAt).toBe(24 * 3600_000)
    const buyer = clubs.find((club) => club.id === offer.clubId)!
    const balance = economyOf(game).balance
    const result = respondToOffer(game, offer.id, true, now + 1000, buyer, game.season.index)
    expect(result.ok, result.error).toBe(true)
    expect(game.roster.some((player) => player.id === offer.playerId)).toBe(false)
    expect(buyer.team.players.some((player) => player.id === offer.playerId)).toBe(true)
    expect(economyOf(game).balance).toBe(balance + offer.amount)
    expect(aiBuysLeft(buyer.state, game.season.index)).toBe(AI_SEASON_BUY_LIMIT - 1)
    expect(respondToOffer(game, offer.id, true, now + 2000, buyer, game.season.index).ok).toBe(false)
  })

  it('拒绝高价报价：球员不满 8 个游戏日，精力恢复只剩一成；拒绝普通报价没有影响', () => {
    const game = createWorldGame(2402)
    const clubs = localMarketClubs(game)
    const now = Date.now()
    const offer = firstOffer(game, clubs, now)
    offer.amount = Math.ceil(offer.value * HIGH_OFFER_RATIO)
    const player = game.roster.find((item) => item.id === offer.playerId)!
    const result = respondToOffer(game, offer.id, false, now, clubs.find((club) => club.id === offer.clubId), game.season.index)
    expect(result).toMatchObject({ ok: true, unhappy: true })
    expect(player.unhappy?.until).toBe(now + 8 * GAME_DAY_MS)
    player.energy = 0
    player.energyAt = now
    settleEnergy(player, now + GAME_DAY_MS)
    expect(player.energy).toBeCloseTo(50 * UNHAPPY_ENERGY_RATE, 5)
    // 不满结束后恢复正常速度
    settleEnergy(player, now + 9 * GAME_DAY_MS)
    expect(player.unhappy).toBeUndefined()
    expect(player.energy).toBeGreaterThan(30)

    const calm = firstOffer(game, clubs, now)
    calm.amount = Math.floor(calm.value * 1.1)
    const other = game.roster.find((item) => item.id === calm.playerId)!
    delete other.unhappy
    expect(respondToOffer(game, calm.id, false, now, undefined, game.season.index)).toMatchObject({ ok: true, unhappy: false })
    expect(other.unhappy).toBeUndefined()
  })

  it('24 小时内不回复算拒绝（高价同样会不满）；球员离队时撤回报价', () => {
    const game = createWorldGame(2403)
    const clubs = localMarketClubs(game)
    const now = Date.now()
    const offer = firstOffer(game, clubs, now)
    offer.amount = Math.ceil(offer.value * 1.5)
    expireOffers(game, offer.expiresAt - 1)
    expect(offer.status).toBe('pending')
    expireOffers(game, offer.expiresAt)
    expect(offer.status).toBe('expired')
    expect(game.roster.find((item) => item.id === offer.playerId)!.unhappy).toBeDefined()

    const next = firstOffer(game, clubs, now)
    game.roster = game.roster.filter((item) => item.id !== next.playerId)
    expireOffers(game, now)
    expect(next.status).toBe('withdrawn')
  })
})

describe('训练精力', () => {
  it('每个游戏日恢复 50 点、按时间连续恢复；第一次结算只记时间', () => {
    const game = createWorldGame(2501)
    const player = game.roster[0]
    const now = Date.now()
    player.energy = 0
    delete player.energyAt
    settleEnergy(player, now)
    expect(player.energy).toBe(0)
    settleEnergy(player, now + GAME_DAY_MS / 2)
    expect(player.energy).toBeCloseTo(25, 5)
    settleEnergy(player, now + 3 * GAME_DAY_MS)
    expect(player.energy).toBe(100)
  })

  it('精力不足时不能开培养，等到够 30 点就可以', () => {
    const game = createWorldGame(2502)
    const player = game.roster[0]
    player.energy = 0
    player.energyAt = Date.now()
    expect(startTraining(game, player.id).ok).toBe(false)
    player.energyAt = Date.now() - 0.7 * GAME_DAY_MS
    expect(startTraining(game, player.id).ok).toBe(true)
  })

  it('联机服务端自动补算低精力球员恢复，且旧页面 PUT /api/game 不会覆盖已恢复的精力', async () => {
    const game = createWorldGame(2503)
    const p = game.roster[0]
    const t0 = Date.UTC(2026, 10, 24, 0, 0, 0)
    p.energy = 10
    p.energyAt = t0
    // 不足 1 点时不推进 energyAt，不丢失小数时间
    expect(settleEnergy(p, t0 + 60_000, 1)).toBe(false)
    expect(p.energyAt).toBe(t0)
    expect(currentEnergy(p, t0 + 60_000)).toBeGreaterThan(10)
    // 累计超过 1 点后一次性结算完整恢复
    expect(settleEnergy(p, t0 + 10 * 60_000, 1)).toBe(true)
    expect(p.energy).toBeGreaterThan(14)

    // 联机服务器测试：开培养耗至 < 30 → 时间推进 4 小时 → GET /api/game 自动回满 100，旧页 PUT 不倒扣
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-energy-srv-'))
    dirs.push(dir)
    let clockNow = Date.UTC(2026, 10, 24, 2, 0, 0)
    const srv = createAppServer({ dataDir: dir, staticDir: path.resolve('dist'), tickMs: 0, now: () => clockNow })
    servers.push(srv)
    await new Promise<void>((resolve) => srv.server.listen(0, '127.0.0.1', resolve))
    const base = `http://127.0.0.1:${(srv.server.address() as AddressInfo).port}`

    const reg = await fetch(`${base}/api/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'energy_coach', password: 'password123', clubName: '精力测试队' }),
    }).then((r) => r.json()) as { token: string; revision: number; game: any }
    const targetId = reg.game.roster[0].id

    // 连续开 3 轮（或者先开始 1 轮耗掉 30 精力至 70）
    const start1 = await fetch(`${base}/api/training/start`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${reg.token}` },
      body: JSON.stringify({ playerId: targetId, bookKeys: [], points: 0 }),
    }).then((r) => r.json()) as { ok: boolean; revision: number; game: any }
    expect(start1.ok).toBe(true)
    const tiredSnap = structuredClone(start1.game)
    expect(tiredSnap.roster.find((x: any) => x.id === targetId).energy).toBeLessThanOrEqual(70)

    // 推进 4 小时，联机服务端拉档即自动补算回满 100
    clockNow += 4 * 60 * 60_000
    const afterWait = await fetch(`${base}/api/game`, {
      headers: { authorization: `Bearer ${reg.token}` },
    }).then((r) => r.json()) as { revision: number; game: any }
    expect(afterWait.game.roster.find((x: any) => x.id === targetId).energy).toBe(100)

    // 旧页面携带 energy=70 执行 PUT /api/game，服务端必须保留 100 不被覆盖
    const putRes = await fetch(`${base}/api/game`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${reg.token}` },
      body: JSON.stringify({ game: tiredSnap, baseRevision: afterWait.revision }),
    })
    expect(putRes.status).toBe(200)
    const afterPut = await fetch(`${base}/api/game`, {
      headers: { authorization: `Bearer ${reg.token}` },
    }).then((r) => r.json()) as { game: any }
    expect(afterPut.game.roster.find((x: any) => x.id === targetId).energy).toBe(100)
  })
})

describe('出场记录', () => {
  it('联赛踢完后两队整个名单都记一笔出场分钟，最多留 20 场', () => {
    const game = createWorldGame(2601)
    game.season.startedAt = seasonStartForRound(Date.now(), 25)
    if (game.world) game.world.seasonStartedAt = game.season.startedAt
    catchUpSeason(game)
    const book = game.appearances ?? {}
    expect(Object.keys(book).length).toBeGreaterThan(game.roster.length)
    for (const minutes of Object.values(book)) expect(minutes.length).toBeLessThanOrEqual(20)
    expect(game.roster.every((player) => (book[player.id]?.length ?? 0) >= 20)).toBe(true)
  }, 300_000)
})

const servers: AppServer[] = [], dirs: string[] = []
afterEach(() => {
  while (servers.length) servers.pop()!.close()
  while (dirs.length) fs.rmSync(dirs.pop()!, { recursive: true, force: true })
})

describe('联机：向 AI 球队买人走服务器', () => {
  it('转会接口成交后共享名册同步；普通保存不能直接把 AI 球员加进阵容', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-transfer-'))
    dirs.push(dataDir)
    const app = createAppServer({ dataDir, staticDir: path.resolve('dist'), tickMs: 0 })
    servers.push(app)
    await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve))
    const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
    const registered = await (await fetch(`${base}/api/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'buyer', password: 'secret123' }) })).json() as { token: string; game: GameState; revision: number }
    const headers = { Authorization: `Bearer ${registered.token}`, 'Content-Type': 'application/json' }

    // 普通保存偷偷把 AI 球员塞进阵容：拒绝
    const current = await (await fetch(`${base}/api/game`, { headers })).json() as { game: GameState; revision: number }
    const sneak = structuredClone(current.game)
    sneak.roster.push(structuredClone(sneak.aiTeams[0].players.at(-1)!))
    const sneaked = await fetch(`${base}/api/game`, { method: 'PUT', headers, body: JSON.stringify({ game: sneak, baseRevision: current.revision }) })
    expect(sneaked.status).toBe(400)

    // 别赛区同样属于共享世界，不能绕过谈判从普通存档偷人。
    const shared = JSON.parse(fs.readFileSync(path.join(dataDir, 'world.json'), 'utf8')) as { teams: Record<string, { players: GameState['roster'] }> }
    const localIds = new Set(current.game.aiTeams.map((team) => team.id))
    const foreign = Object.entries(shared.teams).find(([id]) => !localIds.has(id) && id !== current.game.world?.clubs.find((club) => club.id === 'player')?.squadKey)![1]
    const crossDivisionSneak = structuredClone(current.game)
    crossDivisionSneak.roster.push(structuredClone(foreign.players[0]))
    const crossDivisionSave = await fetch(`${base}/api/game`, { method: 'PUT', headers, body: JSON.stringify({ game: crossDivisionSneak, baseRevision: current.revision }) })
    expect(crossDivisionSave.status).toBe(400)

    const balance = economyOf(current.game).balance
    const { teamId, player, offer } = easyTarget(current.game, balance)
    const bought = await fetch(`${base}/api/transfer/ai-buy`, { method: 'POST', headers, body: JSON.stringify({ teamId, playerId: player.id, offer, goal: 'title', role: 'star' }) })
    const body = await bought.json() as { ok: boolean; error?: string; game: GameState }
    expect(bought.status, body.error).toBe(200)
    expect(body.game.roster.some((item) => item.id === player.id)).toBe(true)
    expect(economyOf(body.game).balance).toBe(balance - offer)
    const world = await (await fetch(`${base}/api/world/teams`, { headers })).json() as { clubs: { id: string; players: { id: string }[] }[] }
    expect(world.clubs.find((club) => club.id === teamId)!.players.some((item) => item.id === player.id)).toBe(false)
    const duplicate = await fetch(`${base}/api/transfer/ai-buy`, { method: 'POST', headers, body: JSON.stringify({ teamId, playerId: player.id, offer, goal: 'title', role: 'star' }) })
    expect(duplicate.status).toBe(400)
  })
})
