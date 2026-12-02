import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AddressInfo } from 'node:net'
import { expect, it } from 'vitest'
import { createAppServer } from '../server/app.ts'
import { initialDisplayCA } from '../src/game/rating.ts'
import type { GameState } from '../src/game/types.ts'
import { S4_YOUTH_COMPENSATION_ID, youthCA } from '../src/game/youth.ts'
import { youthStars } from '../src/game/youth-rating.ts'
import { readStoredWorld, writeStoredWorld } from './account-storage-helpers.ts'

it('全新共享世界每支 AI 队提拔一次，服务器重启沿用同一青年名单', () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'fm-ai-academy-'))
  const options = { dataDir, tickMs: 0, now: () => 1_800_000_000_000 }
  try {
    createAppServer(options).close()
    const first = readStoredWorld(dataDir)
    const youthByClub = (stored: typeof first) => Object.fromEntries(Object.entries(stored.teams ?? {}).map(([id, team]) => [id,
      team.players.filter((player) => player.age === 16 && player.youthOrigin?.aiIntake?.seasonIndex === 1).map((player) => player.id),
    ]))
    const original = youthByClub(first)
    expect(Object.keys(original)).toHaveLength(first.world.clubs.length)
    for (const ids of Object.values(original)) expect(ids).toHaveLength(1)
    createAppServer(options).close()
    expect(youthByClub(readStoredWorld(dataDir))).toEqual(original)
  } finally {
    rmSync(dataDir, { recursive: true, force: true })
  }
}, 30_000)

it('S4 已开季的旧共享世界给尚未提拔的 AI 补发五星，真人领取一次且重启不重发', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'fm-s4-academy-'))
  const options = { dataDir, tickMs: 0, now: () => 1_800_000_000_000 }
  let app: ReturnType<typeof createAppServer> | undefined
  try {
    createAppServer(options).close()
    const saved = readStoredWorld(dataDir)
    saved.world.seasonIndex = 4
    for (const division of saved.world.divisions) division.index = 4
    for (const state of Object.values(saved.aiClubs!)) state.economy.academy = 1
    writeStoredWorld(dataDir, { ...saved })

    app = createAppServer(options)
    const first = readStoredWorld(dataDir)
    const youthIds = (world: typeof saved) => Object.fromEntries(world.world.clubs.map(({ id }) => [id,
      world.teams![id].players.filter(player => player.youthOrigin?.aiIntake?.seasonIndex === 4).map(player => {
        expect(youthStars(initialDisplayCA(player))).toBe(5)
        return player.id
      }),
    ]))
    const original = youthIds(first)
    for (const ids of Object.values(original)) expect(ids).toHaveLength(1)
    await app.shutdown()

    app = createAppServer(options)
    expect(youthIds(readStoredWorld(dataDir))).toEqual(original)
    const current = app
    await new Promise<void>(resolve => current.server.listen(0, '127.0.0.1', resolve))
    const base = `http://127.0.0.1:${(current.server.address() as AddressInfo).port}`
    const registration = await fetch(`${base}/api/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 's4-youth-coach', password: 'secret123' }) })
    expect(registration.status).toBe(201)
    const { game, revision, token } = await registration.json() as { game: GameState; revision: number; token: string }
    const grants = game.youth!.intake.candidates.filter(candidate => candidate.compensationId === S4_YOUTH_COMPENSATION_ID)
    expect(grants).toHaveLength(1)
    const [candidate] = grants
    expect(candidate.player.age).toBe(18)
    expect(youthStars(youthCA(candidate.player))).toBe(4)
    expect(youthStars(candidate.ceiling)).toBe(5)
    const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }
    const claim = (baseRevision: number) => fetch(`${base}/api/youth/action`, { method: 'POST', headers, body: JSON.stringify({ action: 'sign', playerId: candidate.player.id, baseRevision }) })
    const signed = await claim(revision)
    expect(signed.status).toBe(200)
    const result = await signed.json() as { game: GameState; revision: number }
    expect(result.game.youth!.members.some(member => member.player.id === candidate.player.id)).toBe(true)
    expect(result.game.youth!.intake.signed).toHaveLength(0)
    expect((await claim(result.revision)).status).toBe(400)
  } finally {
    await app?.shutdown()
    rmSync(dataDir, { recursive: true, force: true })
  }
})
