import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { createAppServer, type AppServer } from '../server/app.ts'
import type { GameState } from '../src/game/types.ts'
import { openSatisfactionConcern } from '../src/game/satisfaction.ts'
import { readStoredAccounts, writeStoredAccounts } from './account-storage-helpers.ts'

const dirs: string[] = []
const apps = new Set<AppServer>()
const now = () => Date.UTC(2026, 11, 8, 1)

afterEach(async () => {
  for (const app of apps) await app.shutdown()
  apps.clear()
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

async function start(dir: string) {
  const app = createAppServer({ dataDir: dir, tickMs: 0, now })
  apps.add(app)
  await new Promise<void>(resolve => app.server.listen(0, '127.0.0.1', resolve))
  return { app, base: `http://127.0.0.1:${(app.server.address() as AddressInfo).port}` }
}
async function stop(app: AppServer) {
  await app.shutdown()
  apps.delete(app)
}
const auth = (token: string) => ({ Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' })
type State = { game: GameState; revision: number }

async function register(base: string, username: string): Promise<State & { token: string }> {
  const res = await fetch(`${base}/api/register`, {
    method: 'POST', headers: auth(''), body: JSON.stringify({ username, password: 'local-test-123' }),
  })
  expect(res.status).toBe(201)
  return res.json()
}
async function login(base: string, username: string): Promise<string> {
  const res = await fetch(`${base}/api/login`, {
    method: 'POST', headers: auth(''), body: JSON.stringify({ username, password: 'local-test-123' }),
  })
  expect(res.status).toBe(200)
  return ((await res.json()) as { token: string }).token
}
async function getGame(base: string, token: string): Promise<State> {
  const res = await fetch(`${base}/api/game`, { headers: auth(token) })
  expect(res.status).toBe(200)
  return res.json()
}
async function dialogue(base: string, token: string, body: Record<string, unknown>) {
  const res = await fetch(`${base}/api/satisfaction/dialogue`, {
    method: 'POST', headers: auth(token), body: JSON.stringify(body),
  })
  return { status: res.status, body: await res.json() as { ok: boolean; error?: string; game?: GameState; revision?: number } }
}

describe('satisfaction online service', () => {
  it('rejects anonymous commands and non-owned players without mutating the account', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-satisfaction-server-'))
    dirs.push(dir)
    const { base } = await start(dir)
    const anonymous = await fetch(`${base}/api/satisfaction/dialogue`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ playerId: 'x', choice: 'explain' }),
    })
    expect(anonymous.status).toBe(401)
    const coach = await register(base, 'satisfaction_a')
    const before = await getGame(base, coach.token)
    const out = await dialogue(base, coach.token, { playerId: 'not-own', choice: 'explain' })
    expect(out.status).toBe(400)
    expect(out.body.error).toBe('NOT_OWNER')
    const after = await getGame(base, coach.token)
    expect(after.revision).toBe(before.revision)
  })

  it('persists a concern and applies a successful dialogue command once per cooldown', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-satisfaction-server-'))
    dirs.push(dir)
    const first = await start(dir)
    const coach = await register(first.base, 'satisfaction_b')
    const before = await getGame(first.base, coach.token)
    const player = before.game.roster[0]
    await stop(first.app)

    const stored = readStoredAccounts(dir)
    const account = stored.accounts.find(item => item.game.clubName === before.game.clubName)!
    expect(account).toBeTruthy()
    const state = account.game.satisfaction![player.id]
    expect(state).toBeTruthy()
    const concern = openSatisfactionConcern(state, {
      kind: 'playing-time', rootCauseId: 'role:first-team', sourceEventId: 'match:server', respondByMatches: 2,
    })!
    writeStoredAccounts(dir, stored)

    const restarted = await start(dir)
    const token = await login(restarted.base, 'satisfaction_b')
    const ok = await dialogue(restarted.base, token, { playerId: player.id, choice: 'explain', concernId: concern.id })
    expect(ok.status, JSON.stringify(ok.body).slice(0, 400)).toBe(200)
    expect(ok.body.ok).toBe(true)
    expect(ok.body.game!.satisfaction![player.id].concerns.find(item => item.id === concern.id)!.status).toBe('discussing')
    const repeat = await dialogue(restarted.base, token, { playerId: player.id, choice: 'explain', concernId: concern.id })
    expect(repeat.status).toBe(400)
    expect(repeat.body.error).toBe('CHOICE_UNAVAILABLE')
  })
})
