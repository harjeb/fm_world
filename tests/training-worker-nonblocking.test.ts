import { afterEach, beforeAll, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { createAppServer, type AppServer } from '../server/app.ts'
import { keepTraining, runAutoTraining } from '../src/game/actions.ts'
import { cardsOf } from '../src/game/cards.ts'
import { loadPveContent } from '../src/game/pve-content.ts'
import type { GameState } from '../src/game/types.ts'

beforeAll(loadPveContent)
const servers: AppServer[] = []
const dirs: string[] = []
afterEach(async () => {
  while (servers.length) await servers.pop()!.close()
  while (dirs.length) fs.rmSync(dirs.pop()!, { recursive: true, force: true })
})

async function createTestServer(nowMs = Date.UTC(2026, 11, 5, 12)) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-worker-pool-'))
  dirs.push(dir)
  const app = createAppServer({ dataDir: dir, tickMs: 0, seasonCups: true, now: () => nowMs })
  servers.push(app)
  await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
  return { app, base }
}

it('settle-round 在子进程执行期间主线程保持非阻塞且并发开训不丢状态', async () => {
  const { app, base } = await createTestServer()
  expect(app.server.keepAliveTimeout).toBeGreaterThanOrEqual(65_000)
  expect(app.server.headersTimeout).toBeGreaterThan(app.server.keepAliveTimeout)

  const reg = await fetch(`${base}/api/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'worker_nonblock', password: 'secret123' }),
  })
  expect(reg.status).toBe(201)
  const { token } = await reg.json() as { token: string }
  const auth = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'X-FM-Slim': '1' }
  const getGame = async () => await (await fetch(`${base}/api/game`, { headers: auth })).json() as { game: GameState; revision: number }
  const post = (url: string, body: unknown) => fetch(`${base}${url}`, { method: 'POST', headers: auth, body: JSON.stringify(body) })

  let state = await getGame()
  // Elevate to S3 so multiple exchange matches exercise full worker workload.
  const [p1, p2] = state.game.roster
  const startRes = await post('/api/training/start', { playerId: p1.id, bookKeys: [], points: 0, baseRevision: state.revision, requestId: 'nw-start-1' })
  expect(startRes.status).toBe(200)
  state = await getGame()
  expect(runAutoTraining(state.game, p1.id, 300, { persist: false }).completed).toBe(true)
  const submitted = structuredClone(state.game.training[p1.id])
  const beforeCardIds = new Set(cardsOf(state.game).map((card) => card.id))
  expect(keepTraining(state.game, p1.id, false).ok).toBe(true)
  const card = (submitted.cardId ? cardsOf(state.game).find((c) => c.id === submitted.cardId) : undefined)
    ?? cardsOf(state.game).find((c) => c.playerId === p1.id && !beforeCardIds.has(c.id))!
  expect(card).toBeTruthy()
  submitted.cardId = card.id
  submitted.completed = true

  // Poll /api/health concurrently while settle-round is in flight on the background worker.
  const healthSamples: number[] = []
  let done = false
  const settlePromise = post('/api/training/settle-round', {
    playerId: p1.id,
    session: { playerId: p1.id, seed: submitted.seed, startedAt: submitted.startedAt, action: submitted.action, completed: true },
    card: { id: card.id },
    recycle: false,
    requestId: 'nw-settle-1',
    baseRevision: state.revision,
  }).finally(() => { done = true })

  // Give settle-round a brief head start to enter the server account slot before firing p2's request.
  await new Promise((resolve) => setTimeout(resolve, 15))

  // Fire a concurrent training/start on p2 while p1's settle is running to verify account slot serialization.
  const startP2Promise = post('/api/training/start', {
    playerId: p2.id,
    bookKeys: [],
    points: 0,
    baseRevision: state.revision + 1,
    requestId: 'nw-start-2',
  })

  while (!done) {
    const t0 = performance.now()
    const h = await fetch(`${base}/api/health`)
    const dt = performance.now() - t0
    expect(h.status).toBe(200)
    healthSamples.push(dt)
    await new Promise((resolve) => setTimeout(resolve, 10))
  }

  const [settleRes, startP2Res] = await Promise.all([settlePromise, startP2Promise])
  expect(settleRes.status).toBe(200)
  expect(startP2Res.status).toBe(200)
  expect(healthSamples.length).toBeGreaterThan(0)
  const after = await getGame()
  expect(after.game.cards?.some((c) => c.playerId === p1.id && c.id === card.id)).toBe(true)
  expect(after.game.training[p1.id]).toBeUndefined()
  expect(after.game.training[p2.id]).toBeTruthy()
}, 120_000)

it('Agent run_batch_training 通过后台工作进程结算多轮培养并正确回写资源与卡片', async () => {
  const { base } = await createTestServer()
  const reg = await fetch(`${base}/api/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'agent_worker_batch', password: 'secret123' }),
  })
  expect(reg.status).toBe(201)
  const { token } = await reg.json() as { token: string }
  const tokRes = await fetch(`${base}/api/agent/token`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  })
  expect(tokRes.status).toBe(200)
  const { token: agentToken } = await tokRes.json() as { token: string }
  const agentHeaders = { Authorization: `Bearer ${agentToken}`, 'Content-Type': 'application/json' }
  const stRes = await fetch(`${base}/api/agent/state`, { headers: agentHeaders })
  const st = await stRes.json() as { revision: number; game: { roster: Array<{ id: string; energy: number }> } }
  const [p1, p2] = st.game.roster.filter((p) => p.energy >= 30)
  expect(p1 && p2).toBeTruthy()

  const batchKeepRes = await fetch(`${base}/api/agent/action`, {
    method: 'POST',
    headers: agentHeaders,
    body: JSON.stringify({
      action: 'run_batch_training',
      players: [{ playerId: p1.id, rounds: 1 }],
    }),
  })
  expect(batchKeepRes.status).toBe(200)
  const batchKeep = await batchKeepRes.json() as { ok: boolean; revision: number; result: { completedRounds: number; players: Array<{ rounds: Array<{ cardId: string; recycled: boolean }> }> }; game: { cards: Array<{ id: string }> } }
  expect(batchKeep.ok).toBe(true)
  expect(batchKeep.revision).toBe(st.revision + 1)
  expect(batchKeep.result.completedRounds).toBe(1)
  const keptId = batchKeep.result.players[0].rounds[0].cardId
  expect(batchKeep.result.players[0].rounds[0].recycled).toBe(false)
  expect(batchKeep.game.cards.some((c) => c.id === keptId)).toBe(true)

  const batchRecycleRes = await fetch(`${base}/api/agent/action`, {
    method: 'POST',
    headers: agentHeaders,
    body: JSON.stringify({
      action: 'run_batch_training',
      players: [{ playerId: p2.id, rounds: 1 }],
      recycleBelowCa: 2000,
    }),
  })
  expect(batchRecycleRes.status).toBe(200)
  const batchRecycle = await batchRecycleRes.json() as { ok: boolean; revision: number; result: { completedRounds: number; players: Array<{ rounds: Array<{ cardId: string; recycled: boolean }> }>; trainingPoints: number }; game: { cards: Array<{ id: string }>; trainingPoints: number } }
  expect(batchRecycle.ok).toBe(true)
  expect(batchRecycle.revision).toBe(st.revision + 2)
  const recycledId = batchRecycle.result.players[0].rounds[0].cardId
  expect(batchRecycle.result.players[0].rounds[0].recycled).toBe(true)
  expect(batchRecycle.game.cards.some((c) => c.id === keptId)).toBe(true)
  expect(batchRecycle.game.cards.some((c) => c.id === recycledId)).toBe(false)
  expect(batchRecycle.game.trainingPoints).toBeGreaterThan(0)
}, 120_000)
