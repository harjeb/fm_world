import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { createAppServer } from '../server/app.ts'
import type { GameState } from '../src/game/types.ts'
import { buildOwnerlessTeams, createOwnerlessWorld } from '../src/game/world.ts'

it('blocks retired expeditions and keeps S6 practice authoritative across duplicate requests, worker simulation and reload', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'fm-s6-tour-test-'))
  const seed = 9124,
    startedAt = Date.UTC(2026, 11, 1, 6)
  const { world, freeStars, reserveStars } = createOwnerlessWorld(seed, startedAt)
  world.seasonIndex = 6
  for (const division of world.divisions) division.index = 6
  writeFileSync(
    join(dir, 'world.json'),
    JSON.stringify({
      seed,
      startedAt,
      owners: {},
      world,
      freeStars,
      reserveStars,
      teams: buildOwnerlessTeams(world, seed),
      aiRolloverRecoveryVersion: 2,
    }),
  )
  const app = createAppServer({ dataDir: dir, now: () => startedAt, tickMs: 0, matchQueue: { intervalMs: 0 } })
  try {
    await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve))
    const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
    const register = await fetch(base + '/api/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'tour_probe', password: randomUUID().slice(0, 16) }),
    })
    expect(register.status).toBe(201)
    const reg = (await register.json()) as { token: string }
    const headers = { Authorization: 'Bearer ' + reg.token, 'Content-Type': 'application/json' }
    const send = async (revision: number, type: string, params = {}) => {
      const res = await fetch(base + '/api/tours', {
        method: 'POST',
        headers,
        body: JSON.stringify({ mode: 'sparring', season: 6, revision, type, ...params }),
      })
      const body = (await res.json()) as { game: GameState; revision: number; error?: string }
      return { ...body, status: res.status }
    }
    for (const mode of ['free', 'expedition']) {
      expect((await send(0, 'begin', { mode })).status).toBe(400)
    }
    const started = await send(0, 'begin', { slot: 0 })
    expect(started.status, started.error).toBe(200)
    expect(started.game.tours?.sparring?.stage).toBe('ready')
    expect((await send(0, 'begin', { slot: 0 })).status).toBe(400)
    const paused = await send(1, 'play', { segment: true })
    expect(paused.game.tours?.live?.mode).toBe('sparring')
    expect((await send(2, 'play', { mode: 'expedition' })).status).toBe(400)
    const match = await send(2, 'play', { score: { home: 99, away: 0 } })
    expect(match.status, match.error).toBe(200)
    expect(match.game.tours?.records).toHaveLength(1)
    expect(match.game.tours!.records[0].score.home).toBeLessThan(99)
    expect((await send(2, 'play')).status).toBe(400)
    const current = (await (await fetch(base + '/api/game', { headers })).json()) as {
      game: GameState
      revision: number
    }
    expect(current.game.tours?.sparring?.history.length).toBe(1)
    current.game.tours = started.game.tours
    const put = await fetch(base + '/api/game', {
      method: 'PUT',
      headers,
      body: JSON.stringify({ game: current.game, baseRevision: current.revision }),
    })
    await put.arrayBuffer()
    expect([200, 409]).toContain(put.status)
    const saved = (await (await fetch(base + '/api/game', { headers })).json()) as { game: GameState }
    expect(saved.game.tours?.sparring?.history.length).toBe(1)
    expect(saved.game.tours?.revision).toBe(3)
  } finally {
    await app.shutdown()
    rmSync(dir, { recursive: true, force: true })
  }
})
