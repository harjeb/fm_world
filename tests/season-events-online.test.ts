import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { createAppServer } from '../server/app.ts'
import type { GameState } from '../src/game/types.ts'
import { buildOwnerlessTeams, createOwnerlessWorld } from '../src/game/world.ts'

it('点球通关允许后台自动推进版本，下一关只扣一次且拒绝其他设备的旧版本', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'fm-events-online-'))
  const seed = 9124
  const startedAt = Date.UTC(2026, 11, 1, 6)
  let clock = startedAt
  const { world, freeStars, reserveStars } = createOwnerlessWorld(seed, startedAt)
  world.seasonIndex = 3
  for (const division of world.divisions) division.index = 3
  writeFileSync(join(dir, 'world.json'), JSON.stringify({
    seed, startedAt, owners: {}, world, freeStars, reserveStars, teams: buildOwnerlessTeams(world, seed),
    aiRolloverRecoveryVersion: 2,
  }))
  const app = createAppServer({ dataDir: dir, now: () => clock, tickMs: 0, matchQueue: { intervalMs: 0 } })
  try {
    await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve))
    const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
    const register = await fetch(`${base}/api/register`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'penalty_probe', password: 'secret123' }),
    })
    expect(register.status).toBe(201)
    const { token } = await register.json() as { token: string }
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
    type Snapshot = { game: GameState; revision: number }
    const post = (path: string, body: object) => fetch(`${base}${path}`, { method: 'POST', headers, body: JSON.stringify(body) })
    const action = (name: 'start_stage' | 'clear_stage', stage: number, playerId: string, baseRevision: number) =>
      post('/api/season-events/action', { action: name, mode: 'penalty', stage, playerId, baseRevision })
    const initial = await (await fetch(`${base}/api/game`, { headers })).json() as Snapshot
    expect(initial.game.season.index).toBe(3)
    const [taker, trainee] = initial.game.roster.filter((p) => !p.positions.GK)

    const locked = await action('start_stage', 2, taker.id, initial.revision)
    expect(locked.status).toBe(400)
    expect((await locked.json()).error).toContain('请先通关')
    const first = await action('start_stage', 1, taker.id, initial.revision)
    expect(first.status).toBe(200)
    expect((await first.json() as Snapshot).game.seasonEvents?.dailyAttempts.used).toBe(1)

    // 培养扣掉精力，再推进时钟，让处理通关的请求自动结算少量精力并提高版本。
    const train = await post('/api/training/start', { playerId: trainee.id, bookKeys: [], points: 0 })
    expect(train.status).toBe(200)
    const training = await train.json() as Snapshot
    clock += 3 * 60_000
    const clear = await action('clear_stage', 1, taker.id, training.revision)
    expect(clear.status).toBe(200)
    const confirmed = await clear.json() as Snapshot
    expect(confirmed.revision).toBeGreaterThanOrEqual(training.revision + 2)
    expect(confirmed.game.seasonEvents?.penalty.cleared).toBe(1)
    expect(confirmed.game.seasonEvents?.dailyAttempts.used).toBe(1)

    const duplicate = () => action('start_stage', 2, taker.id, confirmed.revision)
    const second = await duplicate()
    expect(second.status).toBe(200)
    expect((await second.json() as Snapshot).game.seasonEvents?.dailyAttempts.used).toBe(2)
    const stale = await duplicate()
    expect(stale.status).toBe(409)
    expect((await stale.json() as Snapshot).game.seasonEvents?.dailyAttempts.used).toBe(2)
  } finally {
    await app.shutdown()
    rmSync(dir, { recursive: true, force: true })
  }
})
