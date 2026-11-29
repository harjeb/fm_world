import { expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AddressInfo } from 'node:net'
import { createAppServer } from '../server/app.ts'
import { readStoredAccounts, writeStoredAccounts } from './account-storage-helpers.ts'
import { createPlayerFromSeed, PLAYER_SEEDS } from '../src/game/data/players.ts'
import type { GameState } from '../src/game/types.ts'

it('联机启动会补老档的门将招牌，拒收迁移前的旧版本，重启不重复变化', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'fm-keeper-'))
  const apps: ReturnType<typeof createAppServer>[] = []
  const start = async () => {
    const app = createAppServer({ dataDir, tickMs: 0, now: () => Date.UTC(2026, 10, 14, 1) })
    apps.push(app)
    await new Promise<void>(resolve => app.server.listen(0, '127.0.0.1', resolve))
    return { app, base: `http://127.0.0.1:${(app.server.address() as AddressInfo).port}` }
  }
  try {
    let { app, base } = await start()
    const registration = await fetch(`${base}/api/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'gk-coach', password: 'secure123' }) })
    expect(registration.status).toBe(201)
    const { token } = await registration.json() as { token: string }
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
    await app.shutdown()
    apps.pop()
    const db = readStoredAccounts(dataDir)
    const account = db.accounts[0]
    account.game.traitsVersion = 2
    const i = account.game.roster.findIndex(p => p.positions.GK > 0)
    const keeper = createPlayerFromSeed(PLAYER_SEEDS[0])
    keeper.id = account.game.roster[i].id
    keeper.contract = account.game.roster[i].contract
    keeper.traitId = 'star_p001'
    keeper.signatureSkill = 'gk_reflexes'
    keeper.skills = ['gk_reflexes']
    keeper.skillTiers = { gk_reflexes: 'rainbow' }
    account.game.roster[i] = keeper
    const oldRevision = account.revision
    const oldGame = structuredClone(account.game)
    writeStoredAccounts(dataDir, db)

    ;({ app, base } = await start())
    const get = async () => await (await fetch(`${base}/api/game`, { headers })).json() as { revision: number; game: GameState }
    const state = await get()
    const upgraded = state.game.roster.find(p => p.id === keeper.id)!
    expect(state.revision).toBeGreaterThan(oldRevision)
    expect(upgraded.traitId).toBe('star_p001_keeper')
    expect(upgraded.skills).toEqual(['gk_safe_hands'])
    expect(upgraded.attrs).toEqual(keeper.attrs)
    expect((await fetch(`${base}/api/game`, { method: 'PUT', headers, body: JSON.stringify({ game: oldGame, baseRevision: oldRevision }) })).status).toBe(409)
    await app.shutdown()
    apps.pop()
    ;({ base } = await start())
    const restarted = await get()
    expect(restarted.revision).toBe(state.revision)
    expect(restarted.game.roster.find(p => p.id === keeper.id)?.traitId).toBe('star_p001_keeper')
  } finally {
    for (const app of apps) await app.shutdown()
    rmSync(dataDir, { recursive: true, force: true })
  }
}, 30_000)
