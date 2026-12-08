import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { createAppServer, type AppServer } from '../server/app.ts'
import { AI_FACILITIES } from '../src/game/ai-club.ts'
import { AI_BID_PREFIX } from '../src/game/auction.ts'
import { economyOf } from '../src/game/economy.ts'
import { kickoffAtForRound } from '../src/game/calendar.ts'
import { readStoredAccounts, readStoredWorld, writeStoredAccounts, writeStoredWorld } from './account-storage-helpers.ts'

const servers: AppServer[] = []

/** 自由球员的当前最低价只在 agent 视图里给，和文档一致。 */
async function agentState(base: string, auth: Record<string, string>): Promise<unknown> {
  const token = await (await fetch(`${base}/api/agent/token`, { method: 'POST', headers: auth })).json() as { token: string }
  return (await fetch(`${base}/api/agent/state`, { headers: { Authorization: `Bearer ${token.token}` } })).json()
}
const dirs: string[] = []
afterEach(() => {
  while (servers.length) servers.pop()!.close()
  while (dirs.length) fs.rmSync(dirs.pop()!, { recursive: true, force: true })
})

/** 电脑球队也要在自由市场上跟玩家抢人，而且是在服务器那边自动出手，单机联机都成立。 */
describe('服务器上的电脑球队竞拍', () => {
  it('AI 升级设施时保留领先竞拍的资金', () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-ai-auction-reserve-'))
    dirs.push(dataDir)
    let now = 1_800_000_000_000
    const options = { dataDir, tickMs: 0, now: () => now, matchQueue: { intervalMs: 0 } }
    createAppServer(options).close()
    const stored = readStoredWorld(dataDir)
    const [bidder, control] = stored.world.clubs.filter(club => club.tier === 'champions')
    const aiClubs = stored.aiClubs!
    for (const club of [bidder, control]) {
      const state = aiClubs[club.id]
      state.economy.balance = 11_000_000
      state.upgrades = 0
      for (const id of AI_FACILITIES) state.economy[id] = 20
    }
    const player = stored.freeStars[0]
    const round = (stored.aiRound ?? 0) + 1
    now = kickoffAtForRound(stored.world.seasonStartedAt, round, stored.world.clockShift)
    stored.auctions = [{
      playerId: player.id, playerName: player.name, startedAt: now - 1000, endsAt: now + 60_000,
      bids: [{ accountId: `${AI_BID_PREFIX}${bidder.id}`, club: bidder.name, at: now - 1000, amount: 5_000_000 }],
    }]
    writeStoredWorld(dataDir, stored)

    createAppServer(options).close()
    const advanced = readStoredWorld(dataDir)
    expect(advanced.aiRound).toBe(round)
    expect(advanced.aiClubs![bidder.id].upgrades).toBe(0)
    expect(advanced.aiClubs![control.id].upgrades).toBeGreaterThan(0)
  }, 30_000)

  it('同一轮多于三家 AI 同时开拍，玩家仍可与它们竞价', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-ai-auction-'))
    dirs.push(dataDir)
    const now = Date.now()
    const options = { dataDir, staticDir: path.resolve('dist'), tickMs: 0, now: () => now }
    const open = async () => {
      const app = createAppServer(options)
      servers.push(app)
      await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve))
      const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
      return { app, base }
    }
    const initial = await open()
    const reg = await (await fetch(`${initial.base}/api/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'ai_auction', password: 'secret123' }),
    })).json() as { token: string }
    await initial.app.shutdown()
    servers.pop()
    const stored = readStoredAccounts(dataDir)
    economyOf(stored.accounts[0].game).balance = 50_000_000
    writeStoredAccounts(dataDir, stored)

    const { app, base } = await open()
    await fetch(base + '/api/market')
    app.runMarketTick()
    const auth = { Authorization: `Bearer ${reg.token}` }
    type Running = {playerId: string; bids: {amount: number; accountId: string}[]}
    const snapshot = await (await fetch(base + '/api/market')).json() as { auctions: Running[] }
    expect(snapshot.auctions.length).toBeGreaterThan(3)
    const buyers = new Set(snapshot.auctions.flatMap(a => a.bids.map(b => b.accountId)))
    expect([...buyers].filter(id => id.startsWith(AI_BID_PREFIX)).length).toBeGreaterThan(3)
    const cheap = [...snapshot.auctions].sort((a, b) => a.bids.at(-1)!.amount - b.bids.at(-1)!.amount)[0]
    const price = Math.ceil(cheap.bids.at(-1)!.amount * 1.05)
    const placed = await fetch(base + '/api/market/bid', { method: 'POST', headers: auth, body: JSON.stringify({playerId: cheap.playerId, amount: price}) })
    const reply = await placed.json() as { error?: string }
    expect(placed.status, reply.error).toBe(200)
    const after = await (await fetch(base + '/api/market')).json() as { auctions: Running[] }
    expect(after.auctions.find(a => a.playerId === cheap.playerId)!.bids.at(-1)!.amount).toBe(price)
  }, 20_000)

  it('玩家出价被电脑球队顶掉后，钱仍然在玩家账上', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-ai-auction-'))
    dirs.push(dataDir)
    const app = createAppServer({ dataDir, staticDir: path.resolve('dist'), tickMs: 0 })
    servers.push(app)
    await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve))
    const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
    const reg = await (await fetch(`${base}/api/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'ai_auction_2', password: 'secret123' }),
    })).json() as { token: string }
    const auth = { Authorization: `Bearer ${reg.token}` }
    const view = await agentState(base, auth) as { game: { market: { freeAgents: { player: { id: string }; price: number }[] }, economy: { balance: number } } }
    const target = [...view.game.market.freeAgents].sort((a, b) => a.price - b.price)[0]
    const balance = view.game.economy.balance
    const placed = await fetch(`${base}/api/market/bid`, {
      method: 'POST',
      headers: { ...auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ playerId: target.player.id, amount: target.price }),
    })
    expect(placed.status).toBe(200)
    const after = await agentState(base, auth) as { game: { economy: { balance: number }; market: { auctions: { playerId: string }[] } } }
    // 出价时只占用，不扣钱。
    expect(after.game.economy.balance).toBe(balance)
    expect(after.game.market.auctions.some((auction) => auction.playerId === target.player.id)).toBe(true)
  })
})
