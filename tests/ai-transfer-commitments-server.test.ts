import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { createAppServer } from '../server/app.ts'
import type { SharedWorld } from '../server/world-parts.ts'
import { kickoffAtForRound } from '../src/game/calendar.ts'
import { marketDayOf } from '../src/game/free-market.ts'
import { completedWorldRound, worldRoundsKickedOff } from '../src/game/season-cups.ts'
import type { GameState, TransferOffer } from '../src/game/types.ts'
import { readStoredAccounts, readStoredWorld, writeStoredAccounts, writeStoredWorld } from './account-storage-helpers.ts'

const SEED = 4032
const START = Date.UTC(2026, 10, 30, 1, 0)
const SEASON = 5
const FEE = 1_000
const BALANCE = 10_000_000
const SELLERS = ['commit_a', 'commit_b'] as const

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

async function setupServer(bought: number) {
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
  state.economy.balance = BALANCE
  state.transfers = { season: SEASON, bought }
  shared.world.seasonIndex = SEASON
  for (const division of shared.world.divisions) division.index = SEASON
  shared.aiRound = 0
  shared.freeMarketDay = marketDayOf({ world: shared.world, createdAt: shared.startedAt }, START)

  const offers = SELLERS.map(username => {
    const account = db.accounts.find(item => item.username === username)!
    account.game.season.index = SEASON
    account.offerKey = `${SEASON}:1`
    const player = account.game.roster[0]
    const offer: TransferOffer = {
      id: `offer-${username}`, clubId: buyer.id, clubName: team.name, tier: 'champions',
      playerId: player.id, playerName: player.name, amount: FEE, value: FEE,
      createdAt: START, expiresAt: START + 60_000, status: 'pending',
    }
    account.game.transferOffers = [offer]
    return offer
  })
  writeStoredAccounts(dir, db)
  writeStoredWorld(dir, shared)

  const { app, base } = await listen(dir, () => START)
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
    expect(game.transferOffers).toEqual([offers[index]])
    expect(game.roster.some(player => player.id === offers[index].playerId)).toBe(true)
  }
  // 导出当前服务器对象，而不是读取重启前写入的数据库快照。内部账本不会通过公网接口公开。
  app.exportWorldJson()
  const live = JSON.parse(fs.readFileSync(path.join(dir, 'world.json'), 'utf8')) as SharedWorld
  expect(completedWorldRound(live.world)).toBe(0)
  expect(worldRoundsKickedOff(live.world, START)).toBe(0)
  expect(live.aiRound).toBe(0)
  expect(live.aiClubs![buyer.id]).toMatchObject({ economy: { balance: BALANCE }, transfers: { season: SEASON, bought } })
  expect(live.teams![buyer.id].players.map(player => player.id)).toEqual(rosterIds)
  expect(live.auctions).toEqual([])
  const pending = games.flatMap(game => game.transferOffers ?? [])
    .filter(offer => offer.clubId === buyer.id && offer.status === 'pending' && offer.expiresAt > START)
  expect(pending).toEqual(offers)
  expect(pending.reduce((total, offer) => total + offer.amount, 0)).toBe(2 * FEE)
  return { app, dir, aiId: buyer.id, base, tokens, offers }
}

async function answer(base: string, token: string, offerId: string): Promise<{ status: number; error?: string }> {
  const r = await fetch(`${base}/api/transfer/offer`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ offerId, accept: true }) })
  return { status: r.status, ...(await r.json() as { error?: string }) }
}

describe('S5 AI 报价承诺：真实服务器入口', () => {
  it('重启后从真实接口读取固定 S5 赛程、共享名册和两份有效报价', async () => {
    await setupServer(6)
  })

  it('额度足够时两个账号各成交一次，互不抢占已保留额度', async () => {
    const { app, dir, aiId, base, tokens, offers } = await setupServer(6)
    expect((await answer(base, tokens[0], offers[0].id)).status).toBe(200)
    expect((await answer(base, tokens[1], offers[1].id)).status).toBe(200)
    await app.shutdown()
    const world = readStoredWorld(dir)
    expect(world.aiClubs![aiId].transfers).toEqual({ season: SEASON, bought: 8 })
    const db = readStoredAccounts(dir)
    expect(offers.map(offer => db.accounts.flatMap(account => account.game.transferOffers ?? []).find(item => item.id === offer.id)?.status))
      .toEqual(['accepted', 'accepted'])
  })

  it('额度只够一笔时先成交一笔，另一笔明确失败且不超买', async () => {
    const { app, dir, aiId, base, tokens, offers } = await setupServer(7)
    expect((await answer(base, tokens[0], offers[0].id)).status).toBe(200)
    const second = await answer(base, tokens[1], offers[1].id)
    expect(second.status).toBe(400)
    expect(second.error).toContain('名额')
    await app.shutdown()
    const world = readStoredWorld(dir)
    expect(world.aiClubs![aiId].transfers).toEqual({ season: SEASON, bought: 8 })
    const db = readStoredAccounts(dir)
    expect(offers.map(offer => db.accounts.flatMap(account => account.game.transferOffers ?? []).find(item => item.id === offer.id)?.status))
      .toEqual(['accepted', 'pending'])
  })
})
