import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createAppServer, type AppServer } from '../server/app.ts'
import { emptyMatchBook } from '../server/match-job.ts'
import { loadPveContent } from '../src/game/pve-content.ts'
import { personKey } from '../src/game/injury.ts'
import { readStoredAccounts, readStoredWorld, writeStoredAccounts, writeStoredWorld } from './account-storage-helpers.ts'
import { requestApp } from './in-memory-app.ts'

beforeAll(loadPveContent)

const dirs: string[] = []
const servers: AppServer[] = []
function start(dir: string, clock: () => number): AppServer {
  const app = createAppServer({ dataDir: dir, tickMs: 0, now: clock })
  servers.push(app)
  return app
}
async function stop(app: AppServer) {
  await app.shutdown()
  servers.splice(servers.indexOf(app), 1)
}
afterEach(async () => {
  for (const app of servers.splice(0)) await app.shutdown()
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

describe('专业医疗团队', () => {
  it('赛季限购 1 份；服务端把 60 小时伤停缩短为 24 小时，扣库存并同步共享伤病账本，重启后保留', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-pro-medical-'))
    dirs.push(dir)
    const clock = Date.UTC(2026, 11, 2, 2)
    const first = start(dir, () => clock)
    const registered = await requestApp(first, '/api/register', {
      method: 'POST', body: { username: 'pro_medical_user', password: 'secret123' },
    })
    expect(registered.status).toBe(201)
    const token = registered.body.token as string
    await stop(first)

    const stored = readStoredAccounts(dir)
    const owner = stored.accounts.find((account) => account.username === 'pro_medical_user')!
    const player = owner.game.roster.find((item) => item.positions.GK === 0)!
    const key = personKey(player)
    owner.game.shop = { points: 1000, seasonClaims: {}, peakClaimedStages: [] }
    owner.game.proMedicalTeamTickets = 0
    owner.game.injuries = { [key]: clock + 60 * 3600_000 }
    writeStoredAccounts(dir, stored)

    const world = readStoredWorld(dir)
    world.matchBook ??= emptyMatchBook()
    world.matchBook.injuries = { [key]: clock + 60 * 3600_000 }
    writeStoredWorld(dir, world as unknown as Record<string, unknown>)

    const app = start(dir, () => clock)
    const post = (route: string, body: unknown) => requestApp(app, route, { method: 'POST', token, body })

    const bought = await post('/api/shop/buy', { itemId: 'pro_medical_team' })
    expect(bought.status, bought.body.error).toBe(200)
    expect(bought.body).toMatchObject({ price: 300, points: 700, game: { proMedicalTeamTickets: 1 } })
    expect((await post('/api/shop/buy', { itemId: 'pro_medical_team' })).status).toBe(400)

    const used = await post('/api/injury/pro-medical-team', { playerId: player.id })
    expect(used.status, used.body.error).toBe(200)
    expect(used.body.game.proMedicalTeamTickets).toBe(0)
    expect(used.body.game.injuries[key]).toBe(clock + 24 * 3600_000)
    expect(readStoredWorld(dir).matchBook?.injuries[key]).toBe(clock + 24 * 3600_000)

    // 重复提交：库存已为 0、剩余已是 24 小时，拒绝且不再扣库存。
    const duplicate = await post('/api/injury/pro-medical-team', { playerId: player.id })
    expect(duplicate.status).toBe(400)
    expect(duplicate.body.error).toContain('不超过 24 小时')
    expect(duplicate.body.game.proMedicalTeamTickets).toBe(0)

    // 旧页面带着更长的旧伤停回来，也不能覆盖缩短结果。
    const stale = structuredClone(used.body.game)
    stale.injuries[key] = clock + 60 * 3600_000
    expect((await requestApp(app, '/api/game', {
      method: 'PUT', token, body: { game: stale, baseRevision: used.body.revision },
    })).status).toBe(200)
    expect((await requestApp(app, '/api/game', { token })).body.game.injuries[key]).toBe(clock + 24 * 3600_000)

    await stop(app)
    const reopened = start(dir, () => clock)
    const afterRestart = await requestApp(reopened, '/api/game', { token })
    expect(afterRestart.body.game.injuries[key]).toBe(clock + 24 * 3600_000)
    expect(afterRestart.body.game.proMedicalTeamTickets).toBe(0)
    expect(readStoredWorld(dir).matchBook?.injuries[key]).toBe(clock + 24 * 3600_000)
  }, 60_000)
})
