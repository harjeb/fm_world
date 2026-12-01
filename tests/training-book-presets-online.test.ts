import { afterEach, beforeAll, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AddressInfo } from 'node:net'
import { createAppServer, type AppServer } from '../server/app.ts'
import { applyTrainingBookPreset } from '../src/game/actions.ts'
import { loadPveContent } from '../src/game/pve-content.ts'
import { storeTrainingBookPreset } from '../src/game/training-book-presets.ts'
import type { GameState } from '../src/game/types.ts'

beforeAll(loadPveContent)
let app: AppServer | undefined
let dir: string | undefined
afterEach(async () => {
  if (app) await app.shutdown()
  if (dir) rmSync(dir, { recursive: true, force: true })
})

it('联机方案随账号存档保存、重启后可套用，旧客户端保存不清空方案', async () => {
  dir = mkdtempSync(join(tmpdir(), 'fm-book-presets-'))
  const start = async () => {
    app = createAppServer({ dataDir: dir, tickMs: 0, now: () => Date.UTC(2026, 10, 29) })
    await new Promise<void>(resolve => app!.server.listen(0, '127.0.0.1', resolve))
    return `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
  }
  let base = await start()
  const registration = await fetch(`${base}/api/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'preset-test', password: 'secret123' }) })
  expect(registration.status).toBe(201)
  const { token } = await registration.json() as { token: string }
  const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }
  const get = async () => await (await fetch(`${base}/api/game`, { headers })).json() as { game: GameState; revision: number }
  const save = async ({ game, revision }: Awaited<ReturnType<typeof get>>) => {
    const response = await fetch(`${base}/api/game`, { method: 'PUT', headers, body: JSON.stringify({ game, baseRevision: revision }) })
    expect(response.status, await response.text()).toBe(200)
  }
  let state = await get()
  const player = state.game.roster.find(item => !item.positions.GK)!
  state.game.legendBooks = [...(state.game.legendBooks ?? []), { id: 'lg_drill_master', tier: 'gold' }]
  const first = storeTrainingBookPreset(state.game, null, '边路培养', ['lg_drill_master']).preset!
  const second = storeTrainingBookPreset(state.game, null, '备选方案', ['lg_drill_master']).preset!
  await save(state)
  await app!.shutdown()
  app = undefined
  base = await start()
  state = await get()
  expect(state.game.trainingBookPresets).toEqual([first, second])
  expect(applyTrainingBookPreset(state.game, player.id, first.id).ok).toBe(true)
  delete state.game.trainingBookPresets // 兼容不识别新字段的客户端
  await save(state)
  state = await get()
  expect(state.game.trainingBookPresets).toEqual([first, second])
  expect(state.game.trainingBooksByPlayer?.[player.id]).toEqual(['lg_drill_master:gold'])
  state.game.trainingBookPresets = []
  await save(state)
  const saved = (await get()).game
  expect(saved.trainingBookPresets).toEqual([])
  expect(saved.trainingBooksByPlayer?.[player.id]).toEqual(['lg_drill_master:gold'])
}, 120_000)
