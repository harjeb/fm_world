import { afterEach, beforeAll, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { DatabaseSync } from 'node:sqlite'
import { createAppServer, type AppServer } from '../server/app.ts'
import { loadPveContent } from '../src/game/pve-content.ts'
import { advanceBatchRoundTick, createBatchRun, unfinishedTrainingSnapshot } from '../src/game/batch-training.ts'
import type { GameState } from '../src/game/types.ts'

beforeAll(loadPveContent)
let app: AppServer | undefined
let dir: string | undefined
afterEach(async () => {
  if (app) await app.shutdown()
  if (dir) fs.rmSync(dir, { recursive: true, force: true })
  app = undefined
  dir = undefined
})

it('确认后原子终止服务器全队未完成培养，防止过期确认误删新培养并保留完成的卡', async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-batch-confirm-'))
  app = createAppServer({ dataDir: dir, tickMs: 0, now: () => Date.UTC(2026, 10, 29) })
  await new Promise<void>(resolve => app!.server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
  const registration = await fetch(`${base}/api/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'batch-confirm', password: 'secret123' }) })
  expect(registration.status).toBe(201)
  const { token } = await registration.json() as { token: string }
  const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }
  const get = async () => await (await fetch(`${base}/api/game`, { headers })).json() as { game: GameState; revision: number }
  const post = (url: string, body: unknown) => fetch(`${base}${url}`, { method: 'POST', headers, body: JSON.stringify(body) })
  let state = await get()
  const [a, b, c] = state.game.roster.map(p => p.id)
  for (const playerId of [a, b, c]) {
    const response = await post('/api/training/start', { playerId, bookKeys: [], points: 0 })
    expect(response.status).toBe(200)
  }
  state = await get()
  // 模拟第三名球员已培养完但尚未收起结果：取消其他人的培养时不能丢卡。
  const run = createBatchRun(state.game, { [c]: { selected: true, rounds: 1, points: 0 } }, { enabled: false, maxCa: 500 }, Date.now(), { roundDurationMs: 200 })
  if (!run.ok) throw new Error(run.error)
  run.run.entries[0].status = 'running'
  expect(advanceBatchRoundTick(state.game, run.run, 200, false).completedRound).toBe(true)
  const cardId = state.game.training[c].cardId!
  const save = await fetch(`${base}/api/game`, { method: 'PUT', headers, body: JSON.stringify({ game: state.game, baseRevision: state.revision }) })
  expect(save.status).toBe(200)
  state = await get()
  const snapshot = unfinishedTrainingSnapshot(state.game)
  expect(snapshot.map(x => x.playerId).sort()).toEqual([a, b].sort())
  const energy = state.game.roster.map(player => player.energy)
  const balance = state.game.trainingPoints
  const endpoint = '/api/training/cancel-unfinished'

  const wrongList = await post(endpoint, { sessions: snapshot.slice(0, 1), baseRevision: state.revision })
  expect(wrongList.status).toBe(409)
  expect(unfinishedTrainingSnapshot((await get()).game)).toEqual(snapshot)

  // 另一设备开始了新培养后，旧清单和旧版本都不能终止任何人。
  const d = state.game.roster[3].id
  expect((await post('/api/training/start', { playerId: d, bookKeys: [], points: 0 })).status).toBe(200)
  expect((await post(endpoint, { sessions: snapshot, baseRevision: state.revision })).status).toBe(409)
  state = await get()
  const fresh = unfinishedTrainingSnapshot(state.game)
  expect(fresh).toHaveLength(3)
  const latestEnergy = state.game.roster.map(player => player.energy)
  expect(latestEnergy.slice(0, 3)).toEqual(energy.slice(0, 3))
  const result = await post(endpoint, { sessions: fresh, baseRevision: state.revision })
  expect(result.status).toBe(200)
  const saved = await get()
  expect(unfinishedTrainingSnapshot(saved.game)).toEqual([])
  expect(saved.game.training[c].completed).toBe(true)
  expect(saved.game.candidates[c]).toBeTruthy()
  expect(saved.game.cards?.some(card => card.id === cardId)).toBe(true)
  expect(saved.game.roster.map(player => player.energy)).toEqual(latestEnergy)
  expect(saved.game.trainingPoints).toBe(balance)
  // 成功响应意味着服务器已持久化，而不只是清空浏览器里的副本。
  const sqlite = new DatabaseSync(path.join(dir, 'accounts.sqlite'), { readOnly: true })
  const row = sqlite.prepare('SELECT game_json FROM accounts WHERE username = ?').get('batch-confirm') as { game_json: string }
  const persisted = JSON.parse(row.game_json) as GameState
  sqlite.close()
  expect(unfinishedTrainingSnapshot(persisted)).toEqual([])
  expect(persisted.cards?.some(card => card.id === cardId)).toBe(true)

  expect((await post('/api/training/start', { playerId: a, bookKeys: [], points: 0, baseRevision: saved.revision })).status).toBe(200)
  // 迟到的旧取消请求不能把刚开的一轮删除。
  expect((await post(endpoint, { sessions: fresh, baseRevision: state.revision })).status).toBe(409)
  const latest = await get()
  expect(latest.game.training[a].completed).toBe(false)

  // 批量培养准备页按 sinceRevision + lazyCup=1&slim=1 核对：版本一致时仅返回轻量 unchanged，变动时返回瘦身快照。
  const unchangedRes = await fetch(`${base}/api/game?lazyCup=1&slim=1&sinceRevision=${latest.revision}`, { headers })
  expect(unchangedRes.status).toBe(200)
  const unchangedBody = await unchangedRes.json() as { unchanged?: boolean; game?: GameState; revision: number }
  expect(unchangedBody.unchanged).toBe(true)
  expect(unchangedBody.revision).toBe(latest.revision)
  expect(unchangedBody.game).toBeUndefined()

  const staleRes = await fetch(`${base}/api/game?lazyCup=1&slim=1&sinceRevision=${saved.revision}`, { headers })
  expect(staleRes.status).toBe(200)
  const staleBody = await staleRes.json() as { unchanged?: boolean; game?: GameState; revision: number }
  expect(staleBody.unchanged).toBeUndefined()
  expect(staleBody.revision).toBe(latest.revision)
  expect(staleBody.game?.training[a]?.completed).toBe(false)
}, 120_000)
