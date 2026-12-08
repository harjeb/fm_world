import { afterEach, beforeAll, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { createAppServer, type AppServer } from '../server/app.ts'
import { loadPveContent } from '../src/game/pve-content.ts'
import { TRAINING_ENERGY_COST } from '../src/game/training.ts'
import { keepTraining, runAutoTraining } from '../src/game/actions.ts'
import { buildPendingSettleUploadSnapshot, createPendingSettleSessionStub } from '../src/game/batch-training.ts'
import { cardsOf } from '../src/game/cards.ts'
import type { GameState, PlayerCard } from '../src/game/types.ts'

beforeAll(loadPveContent)
const servers: AppServer[] = []
const dirs: string[] = []
afterEach(async () => {
  while (servers.length) await servers.pop()!.close()
  while (dirs.length) fs.rmSync(dirs.pop()!, { recursive: true, force: true })
})

it('三个培养热路径的 Slim 回包只含增量，并能跨过纯精力恢复版本', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-batch-slim-'))
  dirs.push(dir)
  let now = Date.UTC(2026, 11, 1, 12)
  const app = createAppServer({ dataDir: dir, tickMs: 0, now: () => now })
  servers.push(app)
  await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
  const reg = await fetch(`${base}/api/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'batch_slim', password: 'secret123' }) })
  expect(reg.status).toBe(201)
  const { token } = await reg.json() as { token: string }
  const auth = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
  const slimAuth = { ...auth, 'X-FM-Slim': '1' }
  const get = async () => await (await fetch(`${base}/api/game`, { headers: auth })).json() as { game: GameState; revision: number }
  const post = (url: string, body: unknown, headers = auth) => fetch(`${base}${url}`, { method: 'POST', headers, body: JSON.stringify(body) })
  let state = await get()
  const [a, b, c] = state.game.roster.map((player) => player.id)
  const initialRevision = state.revision
  const initialEnergy = state.game.roster.find((player) => player.id === a)!.energy ?? 100

  // 开训 Slim：成功回包不携带 game / 整份 roster / cards，只含会话、点数和该球员精力。
  const startRes = await post('/api/training/start', { playerId: a, bookKeys: [], points: 0, baseRevision: state.revision, requestId: 'slim-start-a' }, slimAuth)
  expect(startRes.status).toBe(200)
  const startText = await startRes.text()
  const startBody = JSON.parse(startText) as Record<string, any>
  expect(startBody.game).toBeUndefined()
  expect(startBody.patchComplete).toBe(true)
  expect(startBody.patch.training[a]).toMatchObject({ playerId: a, completed: false })
  expect(startBody.patch.players).toEqual([expect.objectContaining({ id: a })])
  expect(startBody.patch.roster).toBeUndefined()
  expect(startBody.patch.cards).toBeUndefined()
  expect(startText.length).toBeLessThan(12_000)
  state = await get()
  expect(state.revision).toBe(initialRevision + 1)
  expect(state.game.roster.find((player) => player.id === a)!.energy).toBe(initialEnergy - TRAINING_ENERGY_COST)
  const afterStartRevision = state.revision

  // 幂等重放同一请求：不重复扣精力/点数，也不再推进版本。
  const replay = await post('/api/training/start', { playerId: a, bookKeys: [], points: 0, baseRevision: state.revision, requestId: 'slim-start-a' }, slimAuth)
  expect(replay.status).toBe(200)
  const replayBody = await replay.json() as Record<string, any>
  expect(replayBody).toMatchObject({ idempotent: true, revision: afterStartRevision })
  expect(replayBody.patch.training[a]).toMatchObject({ completed: false })
  const afterReplay = await get()
  expect(afterReplay.revision).toBe(afterStartRevision)
  expect(afterReplay.game.roster.find((player) => player.id === a)!.energy).toBe(initialEnergy - TRAINING_ENERGY_COST)

  // 固定时钟前进造成纯精力恢复：版本号增长，但 lastUserRevision 不变。
  now += 3 * 60_000
  const recovered = await get()
  expect(recovered.revision).toBeGreaterThan(afterStartRevision)
  const newEnergy = recovered.game.roster.find((player) => player.id === a)!.energy
  expect(newEnergy).toBeGreaterThan(initialEnergy - TRAINING_ENERGY_COST)
  const staleResourceSave = await fetch(`${base}/api/game`, {
    method: 'PUT', headers: slimAuth,
    body: JSON.stringify({ game: afterReplay.game, baseRevision: afterReplay.revision }),
  })
  expect(staleResourceSave.status).toBe(200)
  expect(await staleResourceSave.json()).toMatchObject({
    patchComplete: true, patch: { players: expect.arrayContaining([expect.objectContaining({ id: a, energy: newEnergy })]) },
  })

  // 回收/开训的旧 baseRevision 只需跨过纯精力恢复，不应要求整档重拉。
  const afterResourceSave = await get()
  const player = afterResourceSave.game.roster.find((item) => item.id === b)!
  const template: PlayerCard = {
    id: '', playerId: player.id, playerName: player.name, serial: 1, version: 0, routeId: null, createdAt: 0,
    attrs: player.attrs, positions: player.positions, personality: player.personality, skills: player.skills,
  }
  const cardId = 'slim-card-b'
  afterResourceSave.game.cards = [...(afterResourceSave.game.cards ?? []), { ...structuredClone(template), id: cardId }]
  const saved = await fetch(`${base}/api/game`, { method: 'PUT', headers: auth, body: JSON.stringify({ game: afterResourceSave.game, baseRevision: afterResourceSave.revision }) })
  expect(saved.status).toBe(200)
  state = await get()
  // 这次 PUT 是真实玩家写入，lastUserRevision 前进；再用旧版本回收应仍冲突。
  const durableRevision = state.revision
  const staleRecycle = await post('/api/cards/recycle', { cardIds: [cardId], baseRevision: afterStartRevision }, slimAuth)
  expect(staleRecycle.status).toBe(409)

  now += 60_000
  await get() // 再制造一次纯精力版本增长
  const fresh = await get()
  const recycleRes = await post('/api/cards/recycle', { cardIds: [cardId], baseRevision: durableRevision }, slimAuth)
  expect(recycleRes.status).toBe(200)
  const recycleBody = await recycleRes.json() as Record<string, any>
  expect(recycleBody.game).toBeUndefined()
  expect(recycleBody.patchComplete).toBe(true)
  expect(recycleBody.patch.cardDelete).toEqual([cardId])
  expect(recycleBody.patch.trainingPoints).toBeGreaterThan(0)
  expect((await fetch(`${base}/api/cards/recycle`, { method: 'POST', headers: slimAuth, body: JSON.stringify({ cardIds: [cardId], baseRevision: durableRevision }) })).status).toBe(409)
  const afterRecycleRevision = recycleBody.revision
  now += 60_000
  const afterRecycleEnergy = await get()

  // 纯精力恢复后的普通保存不再要求整档 resync。
  const energySave = await fetch(`${base}/api/game`, {
    method: 'PUT', headers: slimAuth,
    body: JSON.stringify({ game: afterRecycleEnergy.game, baseRevision: afterRecycleRevision }),
  })
  expect(energySave.status).toBe(200)
  const energySaveBody = await energySave.json() as Record<string, any>
  expect(energySaveBody.resync).toBeUndefined()
  expect(energySaveBody.patch.players?.length ?? 0).toBeGreaterThanOrEqual(0)

  // 取消未完成培养的 Slim 回包只删除会话，并返回自动培养开关变化。
  state = await get()
  const sessions = [{ playerId: a, seed: state.game.training[a].seed, startedAt: state.game.training[a].startedAt, action: state.game.training[a].action, pendingEventId: state.game.training[a].pendingEventId ?? null }]
  const cancelRes = await post('/api/training/cancel-unfinished', { sessions, baseRevision: state.revision }, slimAuth)
  expect(cancelRes.status).toBe(200)
  const cancelBody = await cancelRes.json() as Record<string, any>
  expect(cancelBody.game).toBeUndefined()
  expect(cancelBody.patch.trainingDelete).toEqual([a])
  expect(cancelBody.recovery.sessions).toEqual([])
  expect((await get()).game.training[a]).toBeUndefined()

  // 旧客户端不带 Slim 仍收到兼容的完整 game 回包。
  state = await get()
  const oldClient = await post('/api/training/start', { playerId: c, bookKeys: [], points: 0, baseRevision: state.revision }, auth)
  expect(oldClient.status).toBe(200)
  expect((await oldClient.json() as { game?: GameState }).game).toBeTruthy()
  state = await get()
  const upgrade = await post('/api/club/upgrade', { facilityId: 'stadium', baseRevision: state.revision }, slimAuth)
  expect(upgrade.status).toBe(200)
  expect(await upgrade.json()).toMatchObject({ baseRevision: state.revision, patchComplete: true, patch: { economy: expect.any(Object) } })
}, 120_000)


it('轮末结算 Slim 回包按会话身份收卡/自动分解，并支持幂等重放', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-settle-slim-'))
  dirs.push(dir)
  const now = Date.UTC(2026, 11, 2, 12)
  const app = createAppServer({ dataDir: dir, tickMs: 0, now: () => now })
  servers.push(app)
  await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
  const reg = await fetch(`${base}/api/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'settle_slim', password: 'secret123' }) })
  const { token } = await reg.json() as { token: string }
  const auth = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'X-FM-Slim': '1' }
  const get = async () => await (await fetch(`${base}/api/game`, { headers: auth })).json() as { game: GameState; revision: number }
  const post = (url: string, body: unknown) => fetch(`${base}${url}`, { method: 'POST', headers: auth, body: JSON.stringify(body) })
  let state = await get()
  const playerId = state.game.roster[0].id
  const start = await post('/api/training/start', { playerId, bookKeys: [], points: 0, baseRevision: state.revision, requestId: 'settle-start' })
  expect(start.status).toBe(200)
  state = await get()
  const session = state.game.training[playerId]
  expect(session).toBeTruthy()
  expect(runAutoTraining(state.game, playerId, 300, { persist: false }).completed).toBe(true)
  const submitted = structuredClone(state.game.training[playerId])
  const existingSessionCard = submitted.cardId ? cardsOf(state.game).find((card) => card.id === submitted.cardId) : undefined
  const beforeCardIds = new Set(cardsOf(state.game).map((card) => card.id))
  expect(keepTraining(state.game, playerId, false).ok).toBe(true)
  const card = existingSessionCard ?? cardsOf(state.game).find((item) => item.playerId === playerId && !beforeCardIds.has(item.id))!
  expect(card).toBeTruthy()
  submitted.cardId = card.id
  submitted.completed = true
  const request = {
    playerId, session: { playerId, seed: submitted.seed, startedAt: submitted.startedAt, action: submitted.action, completed: true },
    card: { id: card.id }, recycle: true, requestId: 'settle-round-1', baseRevision: state.revision,
  }
  const settle = await post('/api/training/settle-round', request)
  expect(settle.status).toBe(200)
  const settleText = await settle.text()
  const settleBody = JSON.parse(settleText) as Record<string, any>
  expect(settleBody.game).toBeUndefined()
  expect(settleBody.patch.trainingDelete).toEqual([playerId])
  expect(settleBody.patch.candidateDelete).toEqual([playerId])
  expect(settleBody.patch.cardDelete).toEqual([card.id])
  expect(settleBody.patch.trainingPoints).toBeGreaterThan(0)
  expect(settleText.length).toBeLessThan(12_000)
  const after = await get()
  expect(after.game.training[playerId]).toBeUndefined()
  expect(after.game.cards?.some((item) => item.id === card.id)).toBe(false)
  expect(after.game.trainingPoints).toBe(settleBody.patch.trainingPoints)
  const replay = await post('/api/training/settle-round', request)
  expect(replay.status).toBe(200)
  const replayBody = await replay.json() as Record<string, any>
  expect(replayBody).toMatchObject({ idempotent: true, revision: after.revision })
  expect((await get()).game.trainingPoints).toBe(after.game.trainingPoints)
}, 120_000)


it('连续多名球员留卡由服务端分配唯一 cardSeq/serial，自动分解后也不会复用 ID', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-settle-seq-'))
  dirs.push(dir)
  const now = Date.UTC(2026, 11, 3, 12)
  const app = createAppServer({ dataDir: dir, tickMs: 0, now: () => now })
  servers.push(app)
  await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
  const reg = await fetch(`${base}/api/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'settle_seq', password: 'secret123' }) })
  const { token } = await reg.json() as { token: string }
  const auth = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'X-FM-Slim': '1' }
  const get = async () => await (await fetch(`${base}/api/game`, { headers: auth })).json() as { game: GameState; revision: number }
  const post = (url: string, body: unknown) => fetch(`${base}${url}`, { method: 'POST', headers: auth, body: JSON.stringify(body) })
  const produced: string[] = []
  for (const player of (await get()).game.roster.slice(0, 3)) {
    let state = await get()
    const started = await post('/api/training/start', { playerId: player.id, bookKeys: [], points: 0, baseRevision: state.revision, requestId: `seq-start-${player.id}` })
    expect(started.status).toBe(200)
    state = await get()
    expect(runAutoTraining(state.game, player.id, 300, { persist: false }).completed).toBe(true)
    const submitted = structuredClone(state.game.training[player.id])
    const existingSessionCard = submitted.cardId ? cardsOf(state.game).find((card) => card.id === submitted.cardId) : undefined
    const beforeIds = new Set(cardsOf(state.game).map((card) => card.id))
    expect(keepTraining(state.game, player.id, false).ok).toBe(true)
    const card = existingSessionCard ?? cardsOf(state.game).find((item) => item.playerId === player.id && !beforeIds.has(item.id))!
    submitted.cardId = card.id
    submitted.completed = true
    const settled = await post('/api/training/settle-round', {
      playerId: player.id, session: submitted, card, recycle: false,
      requestId: `seq-keep-${player.id}-${submitted.seed}-${submitted.startedAt}`, baseRevision: state.revision,
    })
    expect(settled.status).toBe(200)
    const body = await settled.json() as Record<string, any>
    const ids = Object.keys(body.patch.cards ?? {})
    expect(ids).toHaveLength(1)
    produced.push(ids[0])
    expect(body.patch.cardSeq).toBeGreaterThanOrEqual(Number(ids[0].slice(5)))
  }
  expect(new Set(produced).size).toBe(3)
  let state = await get()
  expect(state.game.cards?.filter((card) => produced.includes(card.id))).toHaveLength(3)
  expect(new Set(state.game.cards?.map((card) => card.id))).toHaveProperty('size', 3)
  expect(state.game.cardSeq).toBeGreaterThanOrEqual(Math.max(...produced.map((id) => Number(id.slice(5)))))

  // 首轮自动分解推进全局 cardSeq；下一轮留卡不能复用已回收 ID。
  const nextPlayer = state.game.roster[3]
  const started = await post('/api/training/start', { playerId: nextPlayer.id, bookKeys: [], points: 0, baseRevision: state.revision, requestId: 'seq-recycle-start' })
  expect(started.status).toBe(200)
  state = await get()
  const serverCardSeqBeforeRecycle = state.game.cardSeq ?? 0
  expect(runAutoTraining(state.game, nextPlayer.id, 300, { persist: false }).completed).toBe(true)
  const submitted = structuredClone(state.game.training[nextPlayer.id])
  const existing = submitted.cardId ? cardsOf(state.game).find((card) => card.id === submitted.cardId) : undefined
  const beforeIds = new Set(cardsOf(state.game).map((card) => card.id))
  expect(keepTraining(state.game, nextPlayer.id, false).ok).toBe(true)
  const recycledCard = existing ?? cardsOf(state.game).find((item) => item.playerId === nextPlayer.id && !beforeIds.has(item.id))!
  submitted.cardId = recycledCard.id
  submitted.completed = true
  const recycled = await post('/api/training/settle-round', {
    playerId: nextPlayer.id, session: submitted, card: recycledCard, recycle: true,
    requestId: `seq-recycle-${nextPlayer.id}-${submitted.seed}-${submitted.startedAt}`, baseRevision: state.revision,
  })
  expect(recycled.status).toBe(200)
  const recycledBody = await recycled.json() as Record<string, any>
  expect(recycledBody.patch.cardSeq).toBeGreaterThan(serverCardSeqBeforeRecycle)
  expect(produced).not.toContain(recycledBody.recovery.cardId)

  // 刷新后下一轮继续留卡，ID 必须继续前进而不是复用回收号。
  state = await get()
  const lastPlayer = state.game.roster[4]
  const startLast = await post('/api/training/start', { playerId: lastPlayer.id, bookKeys: [], points: 0, baseRevision: state.revision, requestId: 'seq-last-start' })
  expect(startLast.status).toBe(200)
  state = await get()
  expect(runAutoTraining(state.game, lastPlayer.id, 300, { persist: false }).completed).toBe(true)
  const lastSubmitted = structuredClone(state.game.training[lastPlayer.id])
  const lastExisting = lastSubmitted.cardId ? cardsOf(state.game).find((card) => card.id === lastSubmitted.cardId) : undefined
  const lastBefore = new Set(cardsOf(state.game).map((card) => card.id))
  expect(keepTraining(state.game, lastPlayer.id, false).ok).toBe(true)
  const lastCard = lastExisting ?? cardsOf(state.game).find((item) => item.playerId === lastPlayer.id && !lastBefore.has(item.id))!
  lastSubmitted.cardId = lastCard.id
  lastSubmitted.completed = true
  const lastSettled = await post('/api/training/settle-round', {
    playerId: lastPlayer.id, session: lastSubmitted, card: lastCard, recycle: false,
    requestId: `seq-last-${lastPlayer.id}-${lastSubmitted.seed}-${lastSubmitted.startedAt}`, baseRevision: state.revision,
  })
  expect(lastSettled.status).toBe(200)
  const lastBody = await lastSettled.json() as Record<string, any>
  expect(Object.keys(lastBody.patch.cards ?? {})[0]).not.toBe(recycledBody.recovery.cardId)
}, 120_000)


it('共享世界投影刷新（projectionRevision）不导致开训/轮末结算退化为 patchComplete: false，且待结算存根 PUT 不冲掉 trainingStarts', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-projection-slim-'))
  dirs.push(dir)
  const now = Date.UTC(2026, 11, 4, 12)
  const app = createAppServer({ dataDir: dir, tickMs: 0, now: () => now })
  servers.push(app)
  await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`

  const regA = await (await fetch(`${base}/api/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'proj_coach_a', password: 'secret123' }),
  })).json() as { token: string }
  const regB = await (await fetch(`${base}/api/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'proj_coach_b', password: 'secret123' }),
  })).json() as { token: string }

  const authA = { Authorization: `Bearer ${regA.token}`, 'Content-Type': 'application/json', 'X-FM-Slim': '1' }
  const authB = { Authorization: `Bearer ${regB.token}`, 'Content-Type': 'application/json' }
  const getA = async () => await (await fetch(`${base}/api/game`, { headers: authA })).json() as { game: GameState; revision: number }
  const postA = (url: string, body: unknown) => fetch(`${base}${url}`, { method: 'POST', headers: authA, body: JSON.stringify(body) })

  const before = await getA()
  const playerId = before.game.roster[0].id

  // 另一玩家改队名触发共享世界/对手队伍投影版本增长（不涉及 coach_a 的 durableRevision）
  const rename1 = await fetch(`${base}/api/club/rename`, {
    method: 'POST', headers: authB, body: JSON.stringify({ name: '投影测试队甲' }),
  })
  expect(rename1.status).toBe(200)

  // coach_a 仍携带刷新前的 baseRevision 开训 -> 服务端应保持 patchComplete: true，避免客户端额外回拉 730KB /api/game
  const startRes = await postA('/api/training/start', {
    playerId, bookKeys: [], points: 0, baseRevision: before.revision, requestId: 'proj-start-1',
  })
  expect(startRes.status).toBe(200)
  const startBody = await startRes.json() as Record<string, any>
  expect(startBody.patchComplete).toBe(true)
  expect(startBody.game).toBeUndefined()

  // 在本地跑完这轮并构造待结算存根：模拟轮末结算期间发生并发普通 PUT /api/game（如保存技能书预设）
  const mid = await getA()
  expect(runAutoTraining(mid.game, playerId, 300, { persist: false }).completed).toBe(true)
  const completedSession = structuredClone(mid.game.training[playerId])
  const previewCard = cardsOf(mid.game).find((item) => item.id === completedSession.cardId)!
  expect(previewCard).toBeTruthy()
  const stub = createPendingSettleSessionStub(completedSession)
  // 模拟 settleCompletedBatchRound 已本地摘除 previewCard 与 training[playerId]，但 persist() 附带存根上传
  const localMutated = structuredClone(mid.game)
  localMutated.cards = cardsOf(localMutated).filter((item) => item.id !== previewCard.id)
  delete localMutated.training[playerId]
  delete localMutated.candidates[playerId]
  const safeUpload = buildPendingSettleUploadSnapshot(localMutated, { playerId, sessionStub: stub })
  const putRes = await fetch(`${base}/api/game`, {
    method: 'PUT', headers: authA,
    body: JSON.stringify({ game: safeUpload, baseRevision: mid.revision }),
  })
  expect(putRes.status).toBe(200)
  const putBody = await putRes.json() as { revision: number }

  // 再次制造一次共享世界投影刷新
  const rename2 = await fetch(`${base}/api/club/rename`, {
    method: 'POST', headers: authB, body: JSON.stringify({ name: '投影测试队乙' }),
  })
  expect(rename2.status).toBe(200)

  // 随后提交 settle-round：trainingStarts 仍完好（不报 409 settlementClosed），且在投影刷新后仍返回 patchComplete: true
  const settleRes = await postA('/api/training/settle-round', {
    playerId,
    session: { playerId, seed: completedSession.seed, startedAt: completedSession.startedAt, action: completedSession.action, completed: true },
    card: { id: previewCard.id },
    recycle: false,
    requestId: `proj-settle-${playerId}-${completedSession.seed}-${completedSession.startedAt}`,
    baseRevision: putBody.revision,
  })
  expect(settleRes.status).toBe(200)
  const settleBody = await settleRes.json() as Record<string, any>
  expect(settleBody.patchComplete).toBe(true)
  expect(settleBody.recovery?.cardId).toBeTruthy()
}, 120_000)
