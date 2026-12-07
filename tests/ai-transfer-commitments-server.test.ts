import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { createAppServer } from '../server/app.ts'
import type { SharedWorld } from '../server/world-parts.ts'
import { aiAuctionCommitments, aiCommittedFunds, aiOfferCommitmentId, aiOfferCommitments } from '../src/game/ai-transfer-commitments.ts'
import { AI_EMERGENCY_MIN_ABSENCE_GAME_DAYS } from '../src/game/ai-competitiveness.ts'
import { AI_BID_PREFIX, leadingBid, minimumBid, type Auction, type AuctionResult } from '../src/game/auction.ts'
import { GAME_DAY_MS, kickoffAtForRound } from '../src/game/calendar.ts'
import { economyOf } from '../src/game/economy.ts'
import { marketDayOf } from '../src/game/free-market.ts'
import { personKey } from '../src/game/injury.ts'
import { completedWorldRound, worldRoundsKickedOff } from '../src/game/season-cups.ts'
import type { GameState, TransferOffer } from '../src/game/types.ts'
import { readStoredAccounts, readStoredWorld, writeStoredAccounts, writeStoredWorld } from './account-storage-helpers.ts'

const SEED = 4032
const START = Date.UTC(2026, 10, 30, 1, 0)
const SEASON = 5
const FEE = 1_000
const BALANCE = 10_000_000
const SELLERS = ['commit_a', 'commit_b'] as const
const AUCTION_END = START + 30_000
type MarketResponse = { auctions: Auction[]; log: AuctionResult[] }

const cleanups: (() => void | Promise<void>)[] = []
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!()
})

async function listen(dir: string, now: () => number) {
  const app = createAppServer({ dataDir: dir, staticDir: path.resolve('dist'), now, tickMs: 0 })
  cleanups.push(() => app.shutdown())
  await new Promise<void>(resolve => app.server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
  return { app, base }
}

async function authenticate(base: string, route: 'register' | 'login', username: string): Promise<string> {
  const r = await fetch(`${base}/api/${route}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password: 'secret123' }),
  })
  const body = await r.json() as { token?: string }
  expect(r.status, JSON.stringify(body).slice(0, 400)).toBe(route === 'register' ? 201 : 200)
  expect(body.token).toBeTruthy()
  return body.token!
}

async function get<T>(base: string, route: string, token?: string): Promise<T> {
  const r = await fetch(`${base}${route}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} })
  expect(r.status, route).toBe(200)
  return await r.json() as T
}

type Fixture = {
  bought: number
  balance?: number | 'auction-only' | 'all-commitments'
  offers?: 1 | 2
  expiresFirstIn?: number
  auction?: boolean
  keeperInjuryGameDays?: number
}

async function setupServer({ bought, balance: initialBalance = BALANCE, offers: offerCount = 2, expiresFirstIn = 60_000, auction: hasAuction = false, keeperInjuryGameDays }: Fixture) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-commit-server-'))
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }))
  writeStoredWorld(dir, { seed: SEED, startedAt: kickoffAtForRound(START, 1) })
  const first = await listen(dir, () => START)
  for (const seller of SELLERS) await authenticate(first.base, 'register', seller)
  // 先关闭旧进程的写入。启动优先加载 SQLite world_parts，写 world.json 不会替换它。
  await first.app.shutdown()

  const db = readStoredAccounts(dir)
  const shared = readStoredWorld(dir)
  const buyer = shared.world.clubs.find(club => !club.isPlayer && !shared.owners[club.id] && club.tier === 'champions')!
  const state = shared.aiClubs![buyer.id]
  const team = shared.teams![buyer.id]
  state.transfers = { season: SEASON, bought }
  shared.world.seasonIndex = SEASON
  for (const division of shared.world.divisions) division.index = SEASON
  shared.aiRound = 0
  const unavailable = keeperInjuryGameDays ? team.players.filter(player => player.positions.GK > 0) : []
  if (keeperInjuryGameDays) for (const player of unavailable) shared.matchBook!.injuries[personKey(player)] = START + keeperInjuryGameDays * GAME_DAY_MS
  shared.freeMarketDay = marketDayOf({ world: shared.world, createdAt: shared.startedAt }, START)
  const auctionTarget = hasAuction ? shared.freeStars
    .filter(player => player.positions.GK === 0 && minimumBid(player) >= FEE)
    .sort((a, b) => minimumBid(a) - minimumBid(b) || a.id.localeCompare(b.id))[0] : undefined
  if (hasAuction) expect(auctionTarget).toBeDefined()
  const auctionAmount = auctionTarget ? minimumBid(auctionTarget) : 0
  const balance = initialBalance === 'auction-only' ? auctionAmount : initialBalance === 'all-commitments' ? auctionAmount + offerCount * FEE : initialBalance
  state.economy.balance = balance
  const auction: Auction | undefined = auctionTarget && {
    playerId: auctionTarget.id, playerName: auctionTarget.name,
    startedAt: START - 1_000, endsAt: AUCTION_END,
    bids: [{ accountId: `${AI_BID_PREFIX}${buyer.id}`, club: buyer.name, amount: auctionAmount, at: START - 1_000 }],
  }
  shared.auctions = auction ? [auction] : []

  const offers = SELLERS.flatMap((username, index) => {
    const account = db.accounts.find(item => item.username === username)!
    account.game.season.index = SEASON
    account.offerKey = `${SEASON}:1`
    economyOf(account.game).balance = BALANCE
    account.game.transferOffers = []
    if (index >= offerCount) return []
    const player = keeperInjuryGameDays
      ? account.game.roster.find(player => player.positions.GK > 0 && !account.game.lineup.starters.some(starter => starter.playerId === player.id))!
      : account.game.roster[0]
    const offer: TransferOffer = {
      id: `offer-${username}`, clubId: buyer.id, clubName: team.name, tier: 'champions',
      playerId: player.id, playerName: player.name, amount: FEE, value: FEE,
      createdAt: START, expiresAt: START + (index === 0 ? expiresFirstIn : 60_000), status: 'pending',
    }
    account.game.transferOffers = [offer]
    return [offer]
  })
  writeStoredAccounts(dir, db)
  writeStoredWorld(dir, shared)

  let at = START
  const now = () => at
  const { app, base } = await listen(dir, now)
  const tokens = await Promise.all(SELLERS.map(username => authenticate(base, 'login', username)))
  const world = await get<{ seed: number; seasonIndex: number; round: number; divisions: { round: number; finished: boolean }[] }>(base, '/api/world')
  expect(world).toMatchObject({ seed: SEED, seasonIndex: SEASON, round: 1 })
  expect(world.divisions.every(division => division.round === 1 && !division.finished)).toBe(true)

  const club = await get<{ seasonIndex: number; club: { managed: boolean; players: { id: string }[] } }>(base, `/api/world/club?id=${buyer.id}`, tokens[0])
  const rosterIds = team.players.map(player => player.id)
  expect(club).toMatchObject({ seasonIndex: SEASON, club: { managed: false } })
  expect(club.club.players.map(player => player.id)).toEqual(rosterIds)

  const games = await Promise.all(tokens.map(token => get<{ game: GameState }>(base, '/api/game', token).then(body => body.game)))
  for (const [index, game] of games.entries()) {
    expect(game.season).toMatchObject({ index: SEASON, round: 1, finished: false })
    expect(game.world?.divisions.map(division => division.index)).toEqual(world.divisions.map(() => SEASON))
    const offer = offers[index]
    expect(game.transferOffers ?? []).toEqual(offer ? [offer] : [])
    if (offer) expect(game.roster.some(player => player.id === offer.playerId)).toBe(true)
  }
  const market = await get<MarketResponse>(base, '/api/market')
  expect(market.auctions).toEqual(shared.auctions)
  // 导出当前服务器对象，而不是读取重启前写入的数据库快照。内部账本不会通过公网接口公开。
  app.exportWorldJson()
  const live = JSON.parse(fs.readFileSync(path.join(dir, 'world.json'), 'utf8')) as SharedWorld
  expect(completedWorldRound(live.world)).toBe(0)
  expect(worldRoundsKickedOff(live.world, START)).toBe(0)
  expect(live.aiRound).toBe(0)
  expect(live.aiClubs![buyer.id]).toMatchObject({ economy: { balance }, transfers: { season: SEASON, bought } })
  expect(live.teams![buyer.id].players.map(player => player.id)).toEqual(rosterIds)
  expect(live.auctions).toEqual(shared.auctions)
  if (keeperInjuryGameDays) {
    expect(unavailable.length).toBeGreaterThan(0)
    expect(unavailable.map(player => live.matchBook?.injuries[personKey(player)]))
      .toEqual(unavailable.map(() => START + keeperInjuryGameDays * GAME_DAY_MS))
  }
  const accountIds = SELLERS.map(username => db.accounts.find(item => item.username === username)!.id)
  const offerHolds = games.flatMap((game, index) => aiOfferCommitments(game, accountIds[index], START))
  const auctionHolds = aiAuctionCommitments({ pool: live.freeStars, auctions: market.auctions })
  expect(offerHolds.map(item => item.id)).toEqual(offers.map((offer, index) => aiOfferCommitmentId(accountIds[index], offer.id)))
  expect(auctionHolds.map(item => item.player.id)).toEqual(auction ? [auction.playerId] : [])
  expect([...offerHolds, ...auctionHolds].every(item => item.clubId === buyer.id)).toBe(true)
  expect(aiCommittedFunds([...offerHolds, ...auctionHolds])).toBe(offerCount * FEE + auctionAmount)
  return { app, dir, aiId: buyer.id, base, tokens, offers, rosterIds, balance, auction, auctionTarget, now, setTime: (time: number) => { at = time } }
}

async function post<T>(base: string, token: string, route: string, body: object): Promise<{ status: number; body: T }> {
  const r = await fetch(`${base}${route}`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  return { status: r.status, body: await r.json() as T }
}

function answer(base: string, token: string, offerId: string, accept = true) {
  return post<{ ok: boolean; error?: string; offer?: TransferOffer }>(base, token, '/api/transfer/offer', { offerId, accept })
}

type RunningFixture = Awaited<ReturnType<typeof setupServer>>

async function expectCommitted(fixture: RunningFixture, bought: number, balance: number, statuses: TransferOffer['status'][], purchased: string[]) {
  const { app, dir, aiId, offers, rosterIds } = fixture
  await app.flush()
  const shared = readStoredWorld(dir)
  expect(shared.aiClubs![aiId]).toMatchObject({ transfers: { season: SEASON, bought }, economy: { balance } })
  expect(shared.teams![aiId].players.map(player => player.id).sort()).toEqual([...rosterIds, ...purchased].sort())
  const db = readStoredAccounts(dir)
  for (const [index, offer] of offers.entries()) {
    const seller = db.accounts.find(account => account.username === SELLERS[index])!
    expect(seller.game.transferOffers?.find(item => item.id === offer.id)?.status).toBe(statuses[index])
    expect(seller.game.roster.some(player => player.id === offer.playerId)).toBe(statuses[index] !== 'accepted')
  }
}

describe('S5 AI 报价承诺：真实服务器入口', () => {
  it('重启后从真实接口读取固定 S5 赛程、共享名册和两份有效报价', async () => {
    await setupServer({ bought: 6 })
  })

  it('额度足够时两个账号并发接受，各成交一次且重放、重启后账本一致', async () => {
    const fixture = await setupServer({ bought: 6 })
    const { app, dir, aiId, base, tokens, offers, now, balance } = fixture
    const purchases = await Promise.all(tokens.map((token, index) => answer(base, token, offers[index].id)))
    expect(purchases.map(result => result.status)).toEqual([200, 200])
    expect(purchases.map(result => result.body.offer?.status)).toEqual(['accepted', 'accepted'])
    const replay = await answer(base, tokens[0], offers[0].id)
    expect(replay).toMatchObject({ status: 400, body: { ok: false, offer: { status: 'accepted' } } })
    await expectCommitted(fixture, 8, balance - 2 * FEE, ['accepted', 'accepted'], offers.map(offer => offer.playerId))

    await app.shutdown()
    const restarted = await listen(dir, now)
    const seller = await get<{ game: GameState }>(restarted.base, '/api/game', tokens[0])
    expect(seller.game.transferOffers?.find(offer => offer.id === offers[0].id)?.status).toBe('accepted')
    expect(seller.game.roster.some(player => player.id === offers[0].playerId)).toBe(false)
    const club = await get<{ club: { players: { id: string }[] } }>(restarted.base, `/api/world/club?id=${aiId}`, tokens[1])
    expect(club.club.players.map(player => player.id)).toEqual(expect.arrayContaining(offers.map(offer => offer.playerId)))
    await expectCommitted({ ...fixture, app: restarted.app }, 8, balance - 2 * FEE, ['accepted', 'accepted'], offers.map(offer => offer.playerId))
  })

  it.each([
    { bought: 7, balance: BALANCE, failure: '名额' },
    { bought: 6, balance: FEE, failure: '付不起' },
  ])('两个账号并发接受但只够一笔时按$failure拦截，候补报价保持待回复', async ({ bought, balance, failure }) => {
    const fixture = await setupServer({ bought, balance })
    const { base, tokens, offers } = fixture
    const purchases = await Promise.all(tokens.map((token, index) => answer(base, token, offers[index].id)))
    expect(purchases.map(result => result.status).sort()).toEqual([200, 400])
    expect(purchases.find(result => result.status === 400)?.body.error).toContain(failure)
    const statuses = purchases.map(result => result.status === 200 ? 'accepted' : 'pending') as TransferOffer['status'][]
    await expectCommitted(fixture, bought + 1, balance - FEE, statuses, [offers[statuses.indexOf('accepted')].playerId])
  })

  it.each([
    { bought: 6, balance: 'all-commitments' as const, auctionWins: true, reason: '额度和资金刚好够两笔' },
    { bought: 7, balance: BALANCE, auctionWins: false, reason: '只剩一份名额' },
    { bought: 6, balance: 'auction-only' as const, auctionWins: false, reason: '资金只够竞拍' },
  ])('报价待回复时进入竞拍结算，$reason', async ({ bought, balance, auctionWins }) => {
    const fixture = await setupServer({ bought, balance, offers: 1, auction: true })
    const { base, tokens, offers: [offer], auction, setTime } = fixture
    const bid = leadingBid(auction!)
    setTime(AUCTION_END)
    const settled = await get<MarketResponse>(base, '/api/market')
    expect(settled.auctions).toEqual([])
    expect(settled.log.find(result => result.playerId === auction!.playerId)).toMatchObject({
      club: auctionWins ? bid.club : null, amount: auctionWins ? bid.amount : 0,
    })
    const afterAuction = auctionWins ? [auction!.playerId] : []
    const remaining = fixture.balance - (auctionWins ? bid.amount : 0)
    await expectCommitted(fixture, bought + afterAuction.length, remaining, ['pending'], afterAuction)
    expect((await answer(base, tokens[0], offer.id)).status).toBe(200)
    await expectCommitted(fixture, bought + afterAuction.length + 1, remaining - FEE, ['accepted'], [...afterAuction, offer.playerId])
  })

  it.each(['rejected', 'expired'] as const)('报价 %s 后释放资金和名额', async (status) => {
    const fixture = await setupServer({ bought: 7, balance: FEE, expiresFirstIn: 5_000 })
    const { base, tokens, offers, setTime } = fixture
    if (status === 'expired') setTime(START + 5_000)
    const released = await answer(base, tokens[0], offers[0].id, status === 'expired')
    expect(released).toMatchObject({ status: status === 'expired' ? 400 : 200, body: { offer: { status } } })
    await expectCommitted(fixture, 7, FEE, [status, 'pending'], [])
    expect((await answer(base, tokens[1], offers[1].id)).status).toBe(200)
    await expectCommitted(fixture, 8, 0, [status, 'accepted'], [offers[1].playerId])
  })

  it('报价临时失败仍可重试，另一账号超价后释放 AI 领先竞拍承诺', async () => {
    const fixture = await setupServer({ bought: 7, balance: 'auction-only', offers: 1, auction: true })
    const { base, tokens, auction, auctionTarget, offers: [offer] } = fixture
    const blocked = await answer(base, tokens[0], offer.id)
    expect(blocked.status).toBe(400)
    await expectCommitted(fixture, 7, fixture.balance, ['pending'], [])
    const playerBid = await post<{ auction?: Auction; error?: string }>(base, tokens[1], '/api/market/bid', {
      playerId: auction!.playerId, amount: minimumBid(auctionTarget!, auction),
    })
    expect(playerBid.status, playerBid.body.error).toBe(200)
    const market = await get<MarketResponse>(base, '/api/market')
    expect(market.auctions).toHaveLength(1)
    expect(leadingBid(market.auctions[0]).accountId).not.toBe(`${AI_BID_PREFIX}${fixture.aiId}`)
    expect((await answer(base, tokens[0], offer.id)).status).toBe(200)
    await expectCommitted(fixture, 8, fixture.balance - FEE, ['accepted'], [offer.playerId])
  })

  it.each([
    { days: AI_EMERGENCY_MIN_ABSENCE_GAME_DAYS - 1, canBuy: false, absence: '短期伤缺' },
    { days: AI_EMERGENCY_MIN_ABSENCE_GAME_DAYS + 1, canBuy: true, absence: '长期伤缺' },
  ])('S5 普通额度用完后，报价成交按服务器门将$absence决定是否能用预留', async ({ days, canBuy }) => {
    const fixture = await setupServer({ bought: 8, offers: 1, keeperInjuryGameDays: days })
    const { base, tokens, offers: [offer], balance } = fixture
    const response = await answer(base, tokens[0], offer.id)
    expect(response.status, response.body.error).toBe(canBuy ? 200 : 400)
    if (!canBuy) expect(response.body.error).toContain('名额')
    await expectCommitted(fixture, canBuy ? 9 : 8, balance - (canBuy ? FEE : 0), [canBuy ? 'accepted' : 'pending'], canBuy ? [offer.playerId] : [])
  })
})
