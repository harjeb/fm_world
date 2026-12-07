import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { createAppServer, type AppServer } from '../server/app.ts'
import { readStoredAccounts, readStoredWorld, writeStoredAccounts, writeStoredWorld } from './account-storage-helpers.ts'
import type { GameState } from '../src/game/types.ts'

const dirs: string[] = [], servers: AppServer[] = []
afterEach(() => {
  while (servers.length) servers.pop()!.close()
  while (dirs.length) fs.rmSync(dirs.pop()!, { recursive: true, force: true })
})

async function register(base: string, username: string): Promise<{ token: string; game: GameState }> {
  const r = await fetch(`${base}/api/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password: 'secret123' }) })
  expect([200, 201]).toContain(r.status)
  return await r.json() as { token: string; game: GameState }
}
async function login(base: string, username: string): Promise<string> {
  const r = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password: 'secret123' }) })
  return (await r.json() as { token: string }).token
}

async function setupServer(bought: number) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-commit-server-')); dirs.push(dir)
  const first = createAppServer({ dataDir: dir, staticDir: path.resolve('dist'), tickMs: 0 })
  servers.push(first)
  await new Promise<void>(resolve => first.server.listen(0, '127.0.0.1', resolve))
  const base1 = `http://127.0.0.1:${(first.server.address() as AddressInfo).port}`
  await register(base1, 'commit_a')
  await register(base1, 'commit_b')
  first.close(); servers.pop()

  const db = readStoredAccounts(dir)
  const shared = readStoredWorld<any>(dir)
  const world = shared.world
  const aiId = world.clubs.find((c: any) => !c.isPlayer && !shared.owners?.[c.id])!.id
  const state = shared.aiClubs[aiId]
  state.economy.balance = 100_000_000
  state.transfers = { season: 5, bought }
  world.seasonIndex = 5
  const a = db.accounts.find(x => x.username === 'commit_a')!
  const b = db.accounts.find(x => x.username === 'commit_b')!
  for (const [account, suffix] of [[a, 'a'], [b, 'b']] as const) {
    account.game.season.index = 5
    const player = account.game.roster[0]
    account.game.transferOffers = [{
      id: `commit-offer-${suffix}`, clubId: aiId, clubName: shared.teams[aiId].name, tier: 'champions',
      playerId: player.id, playerName: player.name, amount: 1_000, value: 1_000,
      createdAt: Date.now(), expiresAt: Date.now() + 60_000, status: 'pending',
    }]
  }
  writeStoredAccounts(dir, db)
  writeStoredWorld(dir, shared)
  const verified = readStoredWorld<any>(dir)
  expect(verified.world.seasonIndex).toBe(5)
  expect(verified.aiClubs[aiId].transfers).toEqual({ season: 5, bought })
  expect(readStoredAccounts(dir).accounts.map(x => x.game.transferOffers?.[0]?.status)).toEqual(['pending', 'pending'])

  const second = createAppServer({ dataDir: dir, staticDir: path.resolve('dist'), tickMs: 0 })
  servers.push(second)
  await new Promise<void>(resolve => second.server.listen(0, '127.0.0.1', resolve))
  const base2 = `http://127.0.0.1:${(second.server.address() as AddressInfo).port}`
  return { dir, aiId, base: base2, tokenA: await login(base2, 'commit_a'), tokenB: await login(base2, 'commit_b') }
}

async function answer(base: string, token: string, offerId: string): Promise<{ status: number; error?: string }> {
  const r = await fetch(`${base}/api/transfer/offer`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ offerId, accept: true }) })
  return { status: r.status, ...(await r.json() as { error?: string }) }
}

describe('S5 AI 报价承诺：真实服务器入口', () => {
  it('额度足够时两个账号各成交一次，互不抢占已保留额度', async () => {
    const { dir, aiId, base, tokenA, tokenB } = await setupServer(6)
    expect((await answer(base, tokenA, 'commit-offer-a')).status).toBe(200)
    expect((await answer(base, tokenB, 'commit-offer-b')).status).toBe(200)
    servers.pop()!.close()
    const world = readStoredWorld<any>(dir)
    expect(world.aiClubs[aiId].transfers).toEqual({ season: 5, bought: 8 })
    const db = readStoredAccounts(dir)
    const injected = db.accounts.flatMap(x => x.game.transferOffers?.filter((o: any) => o.id.startsWith('commit-offer-')) ?? [])
    expect(injected.every((o: any) => o.status === 'accepted')).toBe(true)
  }, 20_000)

  it('额度只够一笔时先成交一笔，另一笔明确失败且不超买', async () => {
    const { dir, aiId, base, tokenA, tokenB } = await setupServer(7)
    expect((await answer(base, tokenA, 'commit-offer-a')).status).toBe(200)
    const second = await answer(base, tokenB, 'commit-offer-b')
    expect(second.status).toBe(400)
    expect(second.error).toContain('名额')
    servers.pop()!.close()
    const world = readStoredWorld<any>(dir)
    expect(world.aiClubs[aiId].transfers).toEqual({ season: 5, bought: 8 })
    const db = readStoredAccounts(dir)
    const statuses = db.accounts.flatMap(x => x.game.transferOffers?.filter((o: any) => o.id.startsWith('commit-offer-')).map((o: any) => o.status) ?? [])
    expect(statuses.sort()).toEqual(['accepted', 'pending'])
  }, 20_000)
})
