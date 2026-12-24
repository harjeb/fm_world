import { afterEach, beforeAll, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import type { AddressInfo } from 'node:net'
import { DatabaseSync } from 'node:sqlite'
import { createAppServer, type AppServer } from '../server/app.ts'
import { loadPveContent } from '../src/game/pve-content.ts'
import type { GameState } from '../src/game/types.ts'
import { buildOwnerlessTeams, createOwnerlessWorld } from '../src/game/world.ts'
import { DAY_MS } from '../src/game/calendar.ts'
import { YOUTH_DOWNTIME_COMPENSATION_ID, YOUTH_WEEK_MS, youthCA } from '../src/game/youth.ts'
import { readStoredWorld, writeStoredWorld } from './account-storage-helpers.ts'
import { youthStars } from '../src/game/youth-rating.ts'
import { trainingOptions } from '../src/game/training-calendar.ts'
import { releasePlayer } from '../src/game/market.ts'

// Even status-only checks must drain the game snapshot before shutting down a test server.
const fetch: typeof globalThis.fetch = async (...args) => {
  const response = await globalThis.fetch(...args)
  await response.clone().arrayBuffer()
  return response
}

// Keep weekly academy tests independent of 38 rounds of unrelated AI retraining.
// Youth clocks, intake, growth, ownership and account persistence still run on the real server.
function prepareAcademyWorld(dir: string, startedAt: number): void {
  const seed = 9124
  const { world, freeStars, reserveStars } = createOwnerlessWorld(seed, startedAt)
  fs.writeFileSync(path.join(dir, 'world.json'), JSON.stringify({
    seed, startedAt, world, freeStars, reserveStars, owners: {},
    teams: buildOwnerlessTeams(world, seed), aiRound: 38, aiRolloverRecoveryVersion: 2,
  }))
}

beforeAll(loadPveContent)
const apps: AppServer[] = []
const dirs: string[] = []
afterEach(async () => {
  for (const app of apps.splice(0)) await app.shutdown()
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

it('联机网页和助手共用全服青训姓名校验', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-youth-name-'))
  dirs.push(dir)
  const now = Date.UTC(2026, 10, 18, 1)
  const app = createAppServer({ dataDir: dir, tickMs: 0, now: () => now })
  apps.push(app)
  await new Promise<void>(resolve => app.server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
  const post = (endpoint: string, body: unknown, token?: string) => fetch(`${base}${endpoint}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body),
  })
  const get = async (token: string) => (await fetch(`${base}/api/game`, { headers: { Authorization: `Bearer ${token}` } })).json() as Promise<{ game: GameState; revision: number }>
  const register = async (username: string) => {
    const response = await post('/api/register', { username, password: randomUUID() })
    expect(response.status).toBe(201)
    return ((await response.json()) as { token: string }).token
  }
  const browser = await register('name-browser')
  const assistant = await register('name-assistant')
  const { token: agentToken } = await (await post('/api/agent/token', {}, assistant)).json() as { token: string }
  const first = await get(browser)
  const second = await get(assistant)
  const firstId = first.game.youth!.members[0].player.id
  const secondPlayer = second.game.youth!.members[0].player
  const customName = '云岚小将'

  // Only one of the concurrent requests may claim this name.
  const results = await Promise.all([
    post('/api/youth/action', { action: 'rename', playerId: firstId, name: customName, baseRevision: first.revision }, browser),
    post('/api/agent/action', { action: 'youth_action', youth: { action: 'promote', playerId: secondPlayer.id, name: '云岚·小将' } }, agentToken),
  ])
  expect(results.map(result => result.status).sort()).toEqual([200, 400])
  expect(await results.find(result => result.status === 400)!.json()).toMatchObject({ error: expect.stringContaining('已存在') })

  const browserState = await get(browser)
  const assistantState = await get(assistant)
  if (results[0].status === 200) {
    expect(browserState.game.youth!.members[0].player.name).toBe(customName)
    expect(assistantState.game.youth!.members[0].player.name).toBe(secondPlayer.name)
    expect(assistantState.game.roster.some(player => player.id === secondPlayer.id)).toBe(false)
  } else {
    expect(browserState.game.youth!.members[0].player.name).toBe(first.game.youth!.members[0].player.name)
    expect(assistantState.game.roster.find(player => player.id === secondPlayer.id)?.name).toBe('云岚·小将')
  }
})

it('authoritative academy actions, concurrent promotion, stale browser saves and durable restart', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-youth-'))
  dirs.push(dir)
  const now = Date.UTC(2026, 10, 18, 1)
  let app = createAppServer({ dataDir: dir, tickMs: 0, now: () => now })
  apps.push(app)
  const listen = async () => {
    await new Promise<void>(resolve => app.server.listen(0, '127.0.0.1', resolve))
    return `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
  }
  let base = await listen()
  const registration = await fetch(`${base}/api/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'youth-coach', password: 'secret123' }) })
  expect(registration.status).toBe(201)
  const { token } = await registration.json() as { token: string }
  const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }
  const get = async () => await (await fetch(`${base}/api/game`, { headers })).json() as { game: GameState; revision: number }
  const post = (url: string, body: unknown) => fetch(`${base}${url}`, { method: 'POST', headers, body: JSON.stringify(body) })
  const save = (game: GameState, revision: number) => fetch(`${base}/api/game`, { method: 'PUT', headers, body: JSON.stringify({ game, baseRevision: revision }) })
  let state = await get()
  expect(state.game.youth?.members).toHaveLength(6)
  const ids = state.game.youth!.members.map(m => m.player.id)
  const balance = state.game.economy!.balance
  const youth = (body: object, revision = state.revision) => post('/api/youth/action', { ...body, baseRevision: revision })
  expect((await youth({ action: 'plan', playerId: ids[1], plan: { position: 'DMF', focus: 'passing' } })).status).toBe(200)
  state = await get()
  expect(state.game.youth!.members[1].plan).toEqual({ position: 'DMF', focus: 'passing' })
  expect((await youth({ action: 'call_up', playerId: ids[1] })).status).toBe(200)
  state = await get()
  expect(state.game.roster.find(p => p.id === ids[1])?.youthOrigin).toBeTruthy()
  expect((await youth({ action: 'rename', playerId: ids[1], name: '陆小川' })).status).toBe(200)
  state = await get()
  expect(state.game.roster.find(p => p.id === ids[1])?.name).toBe('陆小川')
  expect(state.game.youth!.members[1].player.name).toBe('陆小川')
  expect((await post('/api/training/start', { playerId: ids[1], bookKeys: [], points: 0 })).status).toBe(400)
  state = await get()
  const original = structuredClone(state.game.roster.find(p => p.id === ids[1])!)
  state.game.youth!.members[1].ceiling = 99999
  state.game.roster.find(p => p.id === ids[1])!.baseAttrs.passing = 9999
  state.game.roster.find(p => p.id === ids[1])!.attrs.passing = 9999
  delete state.game.roster.find(p => p.id === ids[1])!.youthOrigin
  expect((await save(state.game, state.revision)).status).toBe(200)
  state = await get()
  expect(state.game.roster.find(p => p.id === ids[1])!.baseAttrs).toEqual(original.baseAttrs)
  expect(state.game.roster.find(p => p.id === ids[1])!.youthOrigin).toEqual(original.youthOrigin)
  expect(state.game.youth!.members[1].ceiling).toBeLessThanOrEqual(280)
  const forged = structuredClone(state.game)
  forged.roster.push(structuredClone(forged.youth!.members[2].player))
  expect((await save(forged, state.revision)).status).toBe(400)
  const stale = structuredClone(state)
  const concurrent = await Promise.all([
    youth({ action: 'promote', playerId: ids[1], name: '陆川' }),
    youth({ action: 'promote', playerId: ids[1], name: '陆川' }),
  ])
  expect(concurrent.map(r => r.status).sort()).toEqual([200, 409])
  state = await get()
  expect(state.game.youth?.members).toHaveLength(5)
  expect(state.game.roster.filter(p => p.id === ids[1])).toHaveLength(1)
  expect(state.game.roster.find(p => p.id === ids[1])!.youthOrigin?.promotedAt).toBe(now)
  expect(state.game.economy!.balance).toBe(balance)
  expect((await save(stale.game, stale.revision)).status).toBe(409)
  expect((await youth({ action: 'rename', playerId: ids[1], name: '改不了了' })).status).toBe(400)
  const shirtPlayerId = state.game.roster.find(p => p.number === 0)?.id ?? ids[1]
  const otherPlayer = state.game.roster.find(p => p.id !== shirtPlayerId)!
  const setNumbers = (numbers: object[], baseRevision = state.revision) => post('/api/club/shirt-numbers', { numbers, baseRevision })
  expect((await setNumbers([{ playerId: shirtPlayerId, number: otherPlayer.number }])).status).toBe(400)
  expect((await setNumbers([{ playerId: shirtPlayerId, number: 0 }])).status).toBe(200)
  expect((await setNumbers([{ playerId: shirtPlayerId, number: 99 }])).status).toBe(409)
  state = await get()
  state.game.roster.find(p => p.id === ids[1])!.name = '改不了了'
  state.game.roster.find(p => p.id === shirtPlayerId)!.number = otherPlayer.number
  const staleFields = await save(state.game, state.revision)
  expect(staleFields.status).toBe(200)
  expect(await staleFields.json()).toMatchObject({ resync: true })
  const db = new DatabaseSync(path.join(dir, 'accounts.sqlite'), { readOnly: true })
  const row = db.prepare('SELECT game_json FROM accounts WHERE username = ?').get('youth-coach') as { game_json: string }
  const stored = JSON.parse(row.game_json) as GameState
  expect(stored.youth?.members).toHaveLength(5)
  expect(stored.roster.find(p => p.id === ids[1])).toMatchObject({ name: '陆川', youthOrigin: { promotedAt: now } })
  expect(stored.roster.find(p => p.id === shirtPlayerId)?.number).toBe(0)
  db.close()
  await app.shutdown()
  apps.pop()
  app = createAppServer({ dataDir: dir, tickMs: 0, now: () => now })
  apps.push(app)
  base = await listen()
  state = await get()
  expect(state.game.youth?.members).toHaveLength(5)
  expect(state.game.youth!.members.map(m => m.player.id)).toEqual(ids.filter(id => id !== ids[1]))
  expect(state.game.roster.find(p => p.id === ids[1])?.name).toBe('陆川')
  expect(state.game.roster.find(p => p.id === shirtPlayerId)?.number).toBe(0)
  expect((await youth({ action: 'promote', playerId: ids[1] })).status).toBe(400)
  expect((await post('/api/training/start', { playerId: ids[1], bookKeys: [], points: 0 })).status).toBe(200)
  state = await get()
  expect(state.game.training[ids[1]]).toBeTruthy()
  expect(state.game.training[ids[1]].candidate.baseAttrs).toEqual(original.baseAttrs)

  // 用同一时刻提拔和解约，验证浏览器存档不会被旧的一周限制挡住。
  const releasedId = ids[2]
  expect((await youth({ action: 'promote', playerId: releasedId })).status).toBe(200)
  state = await get()
  expect(state.game.roster.find(p => p.id === releasedId)?.youthOrigin?.transferAfter).toBe(now + YOUTH_WEEK_MS)
  expect(releasePlayer(state.game, releasedId).ok).toBe(true)
  const releaseSave = await save(state.game, state.revision)
  const releaseResult = await releaseSave.json() as { revision: number; resync?: boolean; error?: string }
  expect(releaseSave.status, releaseResult.error).toBe(200)
  expect(releaseResult.resync).toBe(true)
  expect((await get()).game.roster.some(p => p.id === releasedId)).toBe(false)
  const fetchPool = async () => ((await (await fetch(`${base}/api/market`)).json()) as { pool: GameState['roster'] }).pool
  const originalReleased = (await fetchPool()).find(p => p.id === releasedId)!
  expect(originalReleased).toMatchObject({ releasedToMarket: true, youthOrigin: { promotedAt: now } })

  // 市场 SSE 尚未到达时，点击开战先保存；旧浏览器快照仍带着已进入市场的青训球员。
  const staleRelease = structuredClone(state.game)
  staleRelease.freeStars.find(p => p.id === releasedId)!.baseAttrs.passing = 9999
  const beforeChallenge = await save(staleRelease, releaseResult.revision)
  const beforeResult = await beforeChallenge.json() as { resync?: boolean; error?: string }
  expect(beforeChallenge.status, beforeResult.error).toBe(200)
  expect(beforeResult.resync).toBe(true)
  expect((await fetchPool()).filter(p => p.id === releasedId)).toEqual([originalReleased])
  const startLegend = await post('/api/legend/start', { legendId: 'milan-1988-89' })
  expect(startLegend.status, await startLegend.text()).toBe(200)
  state = await get()
  expect(state.game.activeMatch?.context.mode).toBe('legend')
  expect(state.game.pve?.legendDailyAttempts?.count).toBe(1)
  expect(state.game.freeStars).toEqual([])
  delete state.game.activeMatch
  expect((await save(state.game, state.revision)).status).toBe(200)

  const clonedRelease = await get()
  clonedRelease.game.roster.push(originalReleased)
  clonedRelease.game.freeStars.push(originalReleased)
  const cloned = await save(clonedRelease.game, clonedRelease.revision)
  expect(cloned.status).toBe(400)
  expect((await cloned.json()).error).toBe('不能通过普通存档创建青训球员')

  const forgedRelease = structuredClone(await get())
  forgedRelease.game.freeStars.push({ ...originalReleased, id: 'academy-forged' })
  const blocked = await save(forgedRelease.game, forgedRelease.revision)
  expect(blocked.status).toBe(400)
  expect((await blocked.json()).error).toBe('不能通过普通存档创建青训球员')

  state = await get()
  expect((await youth({ action: 'promote', playerId: ids[3] })).status).toBe(200)
  const { token: agentToken } = await (await post('/api/agent/token', {})).json() as { token: string }
  const agentRelease = await fetch(`${base}/api/agent/action`, {
    method: 'POST',
    headers: { ...headers, Authorization: `Bearer ${agentToken}` },
    body: JSON.stringify({ action: 'release_player', playerId: ids[3] }),
  })
  expect(agentRelease.status, await agentRelease.text()).toBe(200)
  expect((await get()).game.roster.some(p => p.id === ids[3])).toBe(false)
})

it('联机账号下期青训招募按「下期重点」一次性发放宕机补偿 5★ 即战力，且客户端无法清空账本重领', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-youth-comp-'))
  dirs.push(dir)
  let clock = Date.UTC(2026, 10, 18, 1)
  prepareAcademyWorld(dir, clock)
  const app = createAppServer({ dataDir: dir, tickMs: 0, now: () => clock })
  apps.push(app)
  await new Promise<void>(resolve => app.server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`

  const registration = await fetch(`${base}/api/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'comp-coach', password: 'secret123' }) })
  expect(registration.status).toBe(201)
  const { token } = await registration.json() as { token: string }
  const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }
  const get = async () => await (await fetch(`${base}/api/game`, { headers })).json() as { game: GameState; revision: number }
  const post = (url: string, body: unknown) => fetch(`${base}${url}`, { method: 'POST', headers, body: JSON.stringify(body) })
  const save = (game: GameState, revision: number) => fetch(`${base}/api/game`, { method: 'PUT', headers, body: JSON.stringify({ game, baseRevision: revision }) })

  let state = await get()
  expect(state.game.shared).toBe(true)
  expect((await post('/api/youth/action', { action: 'recruit_position', position: 'RWF', baseRevision: state.revision })).status).toBe(200)

  // 一周后触发下一期招募：0 号位必出 17 岁、4★ 即战力、5★ 潜力的 RWF 补偿球员
  clock += YOUTH_WEEK_MS + 1000
  state = await get()
  const comp = state.game.youth!.intake.candidates[0]
  expect(comp.compensationId).toBe(YOUTH_DOWNTIME_COMPENSATION_ID)
  expect(comp.plan.position).toBe('RWF')
  expect(comp.player.age).toBe(17)
  expect(youthCA(comp.player)).toBeCloseTo(230, 5)
  expect(youthStars(youthCA(comp.player))).toBe(5)
  expect(comp.ceiling).toBe(268)
  expect(youthStars(comp.ceiling)).toBe(5)
  expect(state.game.youth!.compensations?.[YOUTH_DOWNTIME_COMPENSATION_ID]).toBe(true)

  // 客户端尝试篡改清除 compensations 账本：服务器 preserveYouthState 必须拦截保留
  const tampered = structuredClone(state.game)
  delete tampered.youth!.compensations
  expect((await save(tampered, state.revision)).status).toBe(200)
  state = await get()
  expect(state.game.youth!.compensations?.[YOUTH_DOWNTIME_COMPENSATION_ID]).toBe(true)

  // 免费签入并立刻临时征召进入一线队
  expect((await post('/api/youth/action', { action: 'sign', playerId: comp.player.id, baseRevision: state.revision })).status).toBe(200)
  state = await get()
  expect((await post('/api/youth/action', { action: 'call_up', playerId: comp.player.id, baseRevision: state.revision })).status).toBe(200)
  state = await get()
  expect(state.game.roster.some(p => p.id === comp.player.id)).toBe(true)

  // 再过一周刷新新招募期：不再重复发放宕机补偿
  clock += YOUTH_WEEK_MS
  state = await get()
  expect(state.game.youth!.intake.candidates.some(c => c.compensationId === YOUTH_DOWNTIME_COMPENSATION_ID)).toBe(false)
})

it('一线队培养或 Agent 非青训改动推进全局 revision 时不误拦青训操作，青训本身变化后仍触发 409 保护', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-youth-rev-'))
  dirs.push(dir)
  let clock = Date.UTC(2026, 10, 18, 1)
  prepareAcademyWorld(dir, clock)
  const app = createAppServer({ dataDir: dir, tickMs: 0, now: () => clock })
  apps.push(app)
  await new Promise<void>(resolve => app.server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`

  const reg = await fetch(`${base}/api/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'rev-coach', password: 'secret123' }) })
  expect(reg.status).toBe(201)
  const { token } = await reg.json() as { token: string }
  const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }
  const get = async () => await (await fetch(`${base}/api/game`, { headers })).json() as { game: GameState; revision: number }
  const post = (url: string, body: unknown, h = headers) => fetch(`${base}${url}`, { method: 'POST', headers: h, body: JSON.stringify(body) })

  const snap = await get()
  const staleRev = snap.revision
  const starterId = snap.game.roster.find(p => p.positions.GK === 0)!.id

  // 模拟另一端/Agent 连续进行一线队培养（非青训操作）并推进全局 revision
  const startedRes = await post('/api/training/start', { playerId: starterId, bookKeys: [], points: 0 })
  expect(startedRes.status).toBe(200)
  const started = await startedRes.json() as { game: GameState }
  const firstActivity = trainingOptions(started.game.training[starterId])[0].id
  const { token: agentToken } = await (await post('/api/agent/token', {})).json() as { token: string }
  const agentHeaders = { 'Content-Type': 'application/json', Authorization: `Bearer ${agentToken}` }
  expect((await post('/api/agent/action', { action: 'training_action', playerId: starterId, request: { kind: 'activity', activityId: firstActivity } }, agentHeaders)).status).toBe(200)
  const afterNonYouth = await get()
  expect(afterNonYouth.revision).toBeGreaterThan(staleRev)

  // 青训本身未变化：携带旧全局 revision 仍可正常保存招募方向，不再误报 409
  const okRes = await post('/api/youth/action', { action: 'recruit_position', position: 'CF', baseRevision: staleRev })
  expect(okRes.status).toBe(200)
  const afterYouth = await okRes.json() as { revision: number; game: GameState }
  expect(afterYouth.game.youth!.recruitPosition).toBe('CF')

  // 若 Agent 直接改了青训，旧版本必须被 409 拦截
  expect((await post('/api/agent/action', { action: 'youth_action', youth: { action: 'recruit_position', position: 'DMF' } }, agentHeaders)).status).toBe(200)
  const conflictAfterAgentYouth = await post('/api/youth/action', { action: 'recruit_position', position: 'GK', baseRevision: afterYouth.revision })
  expect(conflictAfterAgentYouth.status).toBe(409)

  // 同步到最新版本后，哪怕跨周 settleYouth 刷新了招募期，旧版本也必须被 409 拦截
  const latest = await get()
  clock += YOUTH_WEEK_MS + 1000
  const conflictAfterIntake = await post('/api/youth/action', { action: 'recruit_position', position: 'GK', baseRevision: latest.revision })
  expect(conflictAfterIntake.status).toBe(409)
})

it('联机提前提拔青训、AI 购入青训与重启旧档恢复均按原定基础 CA 目标成长，且 /api/world 不泄露内部字段', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-youth-post-promo-'))
  dirs.push(dir)
  let clock = Date.UTC(2026, 10, 18, 1)
  prepareAcademyWorld(dir, clock)
  let app = createAppServer({ dataDir: dir, tickMs: 0, now: () => clock })
  apps.push(app)
  const listen = async () => {
    await new Promise<void>(resolve => app.server.listen(0, '127.0.0.1', resolve))
    return `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
  }
  let base = await listen()

  const reg = await fetch(`${base}/api/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'promo-coach', password: 'secret123' }) })
  expect(reg.status).toBe(201)
  const { token } = await reg.json() as { token: string }
  const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }
  const get = async () => await (await fetch(`${base}/api/game`, { headers })).json() as { game: GameState; revision: number }
  const post = (url: string, body: unknown) => fetch(`${base}${url}`, { method: 'POST', headers, body: JSON.stringify(body) })
  const save = (game: GameState, revision: number) => fetch(`${base}/api/game`, { method: 'PUT', headers, body: JSON.stringify({ game, baseRevision: revision }) })

  let state = await get()
  const memberOwn = state.game.youth!.members[1]
  const memberForAI = state.game.youth!.members[2]
  const ownId = memberOwn.player.id
  const aiBoughtId = memberForAI.player.id
  const ownCeiling = memberOwn.ceiling
  const aiBoughtCeiling = memberForAI.ceiling

  // 提前正式提拔两名在营青年
  expect((await post('/api/youth/action', { action: 'promote', playerId: ownId, baseRevision: state.revision })).status).toBe(200)
  state = await get()
  expect((await post('/api/youth/action', { action: 'promote', playerId: aiBoughtId, baseRevision: state.revision })).status).toBe(200)
  state = await get()

  const ownPromoted = state.game.roster.find(p => p.id === ownId)!
  const aiPromoted = state.game.roster.find(p => p.id === aiBoughtId)!
  expect(ownPromoted.youthOrigin?.development?.targetCa).toBeCloseTo(ownCeiling, 8)
  expect(aiPromoted.youthOrigin?.development?.targetCa).toBeCloseTo(aiBoughtCeiling, 8)
  const ownCaAtPromo = youthCA(ownPromoted)
  const aiCaAtPromo = youthCA(aiPromoted)

  // 客户端尝试篡改 development.targetCa：服务端必须拦截还原
  const tampered = structuredClone(state.game)
  tampered.roster.find(p => p.id === ownId)!.youthOrigin!.development!.targetCa = 999
  expect((await save(tampered, state.revision)).status).toBe(200)
  state = await get()
  expect(state.game.roster.find(p => p.id === ownId)!.youthOrigin!.development!.targetCa).toBeCloseTo(ownCeiling, 8)

  // 模拟旧存档：关停服务器，擦除两人的 development，并把其中一人放到无主 AI 球队（模拟 AI 买下的旧档青训）
  await app.shutdown()
  apps.pop()

  const acctDb = new DatabaseSync(path.join(dir, 'accounts.sqlite'))
  const row = acctDb.prepare('SELECT id, game_json FROM accounts WHERE username = ?').get('promo-coach') as { id: string; game_json: string }
  const storedGame = JSON.parse(row.game_json) as GameState
  const storedOwn = storedGame.roster.find(p => p.id === ownId)!
  delete storedOwn.youthOrigin!.development
  const storedForAI = storedGame.roster.find(p => p.id === aiBoughtId)!
  delete storedForAI.youthOrigin!.development
  storedGame.roster = storedGame.roster.filter(p => p.id !== aiBoughtId)
  storedGame.season.fixtures.forEach(f => { f.played = true; f.score = { home: 0, away: 0 } })
  acctDb.prepare('UPDATE accounts SET game_json = ? WHERE id = ?').run(JSON.stringify(storedGame), row.id)
  acctDb.close()

  const storedWorld = readStoredWorld(dir)
  storedWorld.aiRound = 38
  for (const division of storedWorld.world.divisions) {
    division.fixtures.forEach(f => { f.played = true; f.score = { home: 0, away: 0 } })
  }
  const aiClubId = storedWorld.world.clubs.find(c => !c.isPlayer && !storedWorld.owners[c.id])!.id
  const aiTeam = storedWorld.teams![aiClubId]
  aiTeam.players = [...aiTeam.players.slice(0, 22), structuredClone(storedForAI)]
  storedWorld.aiClubs![aiClubId].economy.academy = 20
  storedWorld.aiClubs![aiClubId].signings = [structuredClone(storedForAI)]
  writeStoredWorld(dir, storedWorld)

  // 时间前进 3 天并重启服务器：两边都必须按原账号种子准确找回原定 targetCa 并补齐成长
  clock += 3 * DAY_MS
  app = createAppServer({ dataDir: dir, tickMs: 0, now: () => clock })
  apps.push(app)
  base = await listen()

  // 真人旧档青训：恢复原定目标并成长，且绝不超过 targetCa
  state = await get()
  const recoveredOwn = state.game.roster.find(p => p.id === ownId)!
  expect(recoveredOwn.youthOrigin?.development?.targetCa).toBeCloseTo(ownCeiling, 8)
  expect(youthCA(recoveredOwn)).toBeGreaterThan(ownCaAtPromo)
  expect(youthCA(recoveredOwn)).toBeLessThanOrEqual(ownCeiling + 1e-6)

  // AI 购入的旧档青训：在服务器启动/世界推进时准确找回原定目标并成长
  const worldAfter3d = readStoredWorld(dir)
  const aiPlayer3d = worldAfter3d.teams![aiClubId].players.find(p => p.id === aiBoughtId)!
  expect(aiPlayer3d.youthOrigin?.development?.targetCa).toBeCloseTo(aiBoughtCeiling, 8)
  const aiCa3d = youthCA(aiPlayer3d)
  expect(aiCa3d).toBeGreaterThan(aiCaAtPromo)
  expect(aiCa3d).toBeLessThanOrEqual(aiBoughtCeiling + 1e-6)
  expect(youthCA(worldAfter3d.aiClubs![aiClubId].signings.find(s => s.id === aiBoughtId)!)).toBeCloseTo(aiCa3d, 5)

  // 再前进 2 天触发常规共享世界请求：AI 队内青训继续成长，且 /api/world/club 公开视图不泄露内部 targetCa/speed
  clock += 2 * DAY_MS
  const clubRes = await (await fetch(`${base}/api/world/club?id=${encodeURIComponent(aiClubId)}`, { headers })).json() as { club: { id: string; players: Array<{ id: string; youthOrigin?: Record<string, unknown> }> } }
  const publicAI = clubRes.club.players.find(p => p.id === aiBoughtId)
  expect(publicAI?.youthOrigin).toBeTruthy()
  expect(publicAI?.youthOrigin).not.toHaveProperty('development')

  const worldAfter5d = readStoredWorld(dir)
  const aiPlayer5d = worldAfter5d.teams![aiClubId].players.find(p => p.id === aiBoughtId)!
  expect(youthCA(aiPlayer5d)).toBeGreaterThan(aiCa3d)
  expect(youthCA(aiPlayer5d)).toBeLessThanOrEqual(aiBoughtCeiling + 1e-6)
})
