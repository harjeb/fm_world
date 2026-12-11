import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { createAppServer, type AppServer } from '../server/app.ts'
import type { GameState } from '../src/game/types.ts'
import { openSatisfactionConcern } from '../src/game/satisfaction.ts'
import { createContractPromise } from '../src/game/negotiation.ts'
import { createReleasePromiseForConcern, noteSatisfactionBlockedOffer } from '../src/game/satisfaction-game.ts'
import { previewContractRenewal } from '../src/game/wages.ts'
import { projectAiTeam } from '../server/state-sync.ts'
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
    expect(repeat.body.error).toBe('COOLDOWN_ACTIVE')
  })

  it('exposes GET /api/satisfaction/player, enforces requestId idempotency and 409 conflict checks, and strips sensitive AI fields', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-satisfaction-server-'))
    dirs.push(dir)
    const first = await start(dir)
    const coach = await register(first.base, 'satisfaction_c')
    const initial = await getGame(first.base, coach.token)
    const player = initial.game.roster[0]
    await stop(first.app)

    const stored = readStoredAccounts(dir)
    const account = stored.accounts.find(item => item.game.clubName === initial.game.clubName)!
    const state = account.game.satisfaction![player.id]
    const concern = openSatisfactionConcern(state, {
      kind: 'playing-time', rootCauseId: 'role:first-team', sourceEventId: 'match:server-2', respondByMatches: 2,
    })!
    writeStoredAccounts(dir, stored)

    const srv = await start(dir)
    const token = await login(srv.base, 'satisfaction_c')

    const profileRes = await fetch(`${srv.base}/api/satisfaction/player?playerId=${encodeURIComponent(player.id)}`, { headers: auth(token) })
    expect(profileRes.status).toBe(200)
    const profileBody = await profileRes.json() as { ok: boolean; state: { membershipId: string }; optionsByConcern: Record<string, unknown[]>; revision: number }
    expect(profileBody.ok).toBe(true)
    expect(profileBody.optionsByConcern[concern.id]).toBeTruthy()

    const badOwner = await fetch(`${srv.base}/api/satisfaction/player?playerId=not-mine`, { headers: auth(token) })
    expect(badOwner.status).toBe(400)
    expect((await badOwner.json() as { error: string }).error).toBe('NOT_OWNER')

    const stale = await dialogue(srv.base, token, {
      playerId: player.id, choice: 'explain', concernId: concern.id, expectedRevision: profileBody.revision - 1,
    })
    expect(stale.status).toBe(409)
    expect(stale.body.error).toBe('STALE_REVISION')

    const wrongMember = await dialogue(srv.base, token, {
      playerId: player.id, choice: 'explain', concernId: concern.id, membershipId: 'wrong-membership',
    })
    expect(wrongMember.status).toBe(409)
    expect(wrongMember.body.error).toBe('MEMBERSHIP_CHANGED')

    const firstIdem = await dialogue(srv.base, token, {
      playerId: player.id,
      choice: 'explain',
      concernId: concern.id,
      requestId: 'idem-req-1',
      expectedRevision: profileBody.revision,
      membershipId: profileBody.state.membershipId,
    })
    expect(firstIdem.status).toBe(200)
    const secondIdem = await dialogue(srv.base, token, {
      playerId: player.id,
      choice: 'explain',
      concernId: concern.id,
      requestId: 'idem-req-1',
    })
    expect(secondIdem.status).toBe(200)
    expect(secondIdem.body.revision).toBe(firstIdem.body.revision)

    const aiPlayer = {
      ...player,
      unhappy: { reason: 'private', until: Date.now() + 10_000 },
      contract: { clubId: 'ai-1', wage: 5000, expiresSeason: 3, promise: createContractPromise('star', 1, 1) },
    }
    const aiTeam = { ...initial.game.aiTeams[0], players: [aiPlayer] }
    const projectedFull = projectAiTeam(aiTeam, false)
    expect(projectedFull.players[0].unhappy).toBeUndefined()
    expect(projectedFull.players[0].contract?.promise).toBeUndefined()
    const projectedSlim = projectAiTeam(aiTeam, true)
    expect(projectedSlim.players[0].unhappy).toBeUndefined()
    expect(projectedSlim.players[0].contract).toBeUndefined()
  })

  it('preserves satisfaction release-promise breach when answering an expired online offer, and guards PUT /api/game renewals', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-satisfaction-server-'))
    dirs.push(dir)
    const first = await start(dir)
    const coach = await register(first.base, 'satisfaction_d')
    const initial = await getGame(first.base, coach.token)
    const player = initial.game.roster[0]
    const player2 = initial.game.roster[1]
    await stop(first.app)

    const stored = readStoredAccounts(dir)
    const account = stored.accounts.find(item => item.game.clubName === initial.game.clubName)!
    const buyerClub = account.game.world!.clubs.find(c => !c.isPlayer && c.tier === 'champions')!
    // 1. Expired qualifying offer on player with active release promise
    noteSatisfactionBlockedOffer(account.game, player.id, {
      id: 'init-off', amount: 200_000, value: 100_000, clubId: buyerClub.id, clubName: buyerClub.name, tier: 'champions',
    })
    const cId = account.game.satisfaction![player.id].concerns[0].id
    createReleasePromiseForConcern(account.game, player.id, cId, 200_000)
    account.game.transferOffers = [{
      id: 'exp-online-1', clubId: buyerClub.id, clubName: buyerClub.name, tier: 'champions',
      playerId: player.id, playerName: player.name, amount: 250_000, value: 100_000,
      createdAt: now() - 10_000, expiresAt: now() - 1_000, status: 'pending', counterRounds: 0,
    }]
    // 2. Active transferRequest on player2 with NO renewal promise (should block forged PUT renewal)
    const s2 = account.game.satisfaction![player2.id]
    const c2 = openSatisfactionConcern(s2, { kind: 'playing-time', rootCauseId: 'role:first-team', sourceEventId: 'm:2' })!
    s2.transferRequest = { concernId: c2.id, opened: { ...s2.clock }, status: 'active' }
    player2.contract = { clubId: 'player', wage: 2_000, expiresSeason: 2, renewals: 0 }
    writeStoredAccounts(dir, stored)

    const srv = await start(dir)
    const token = await login(srv.base, 'satisfaction_d')
    const respondRes = await fetch(`${srv.base}/api/transfer/offer`, {
      method: 'POST', headers: auth(token), body: JSON.stringify({ offerId: 'exp-online-1', accept: false }),
    })
    expect(respondRes.status).toBe(400)
    const afterOffer = await getGame(srv.base, token)
    expect(afterOffer.game.satisfaction![player.id].promises.releases[0].status).toBe('breached')

    // Forged renewal on transferRequest player via PUT /api/game must be reverted and flagged resync
    const forgedGame = structuredClone(afterOffer.game)
    const p2Ref = forgedGame.roster.find(p => p.id === player2.id)!
    const forgedPreview = previewContractRenewal(forgedGame, p2Ref, 3, { allowTransferRequest: true })
    p2Ref.contract = {
      ...p2Ref.contract!,
      wage: forgedPreview.demandedWage,
      expiresSeason: forgedPreview.nextExpiresSeason,
      renewals: 1,
    }
    const putRes = await fetch(`${srv.base}/api/game`, {
      method: 'PUT', headers: auth(token), body: JSON.stringify({ game: forgedGame, baseRevision: afterOffer.revision }),
    })
    expect(putRes.status).toBe(200)
    const putBody = await putRes.json() as { resync?: boolean }
    expect(putBody.resync).toBe(true)
    const afterPut = await getGame(srv.base, token)
    expect(afterPut.game.roster.find(p => p.id === player2.id)!.contract?.renewals ?? 0).toBe(0)
  })
})
