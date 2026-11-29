import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { DatabaseSync } from 'node:sqlite'
import { ACCOUNT_DB_FILE } from '../server/account-store.ts'
import { createAppServer, type AppServer } from '../server/app.ts'
import { CHEMISTRY_BUCKETS, diffWorldParts, unpackWorldParts, type SharedWorld } from '../server/world-parts.ts'
import { exportWorldJsonFromSqlite } from '../scripts/export-world-json.ts'
import { buildOwnerlessTeams, createOwnerlessWorld } from '../src/game/world.ts'
import type { GameState } from '../src/game/types.ts'
import { readStoredWorld } from './account-storage-helpers.ts'

const dirs: string[] = []
const apps: AppServer[] = []
const clock = () => Date.UTC(2026, 10, 18, 2, 0)

function makeDir(prefix = 'fm-world-parts-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  dirs.push(dir)
  return dir
}

async function boot(dir: string, extra: Parameters<typeof createAppServer>[0] = {}) {
  const app = createAppServer({ dataDir: dir, tickMs: 0, now: clock, ...extra })
  apps.push(app)
  await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve))
  return { app, dir, base: `http://127.0.0.1:${(app.server.address() as AddressInfo).port}` }
}

afterEach(async () => {
  for (const app of apps.splice(0)) await app.shutdown()
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

describe('world_parts 分节编解码与哈希比较', () => {
  it('完整往返还原所有字段（含 seasonCupHistory、冻结 cupOpening、32 桶 chemistry、空映射与扩展元字段），并正确删除移除项', () => {
    const start = clock()
    const { world, freeStars, reserveStars } = createOwnerlessWorld(777, start)
    world.seasonCupHistory = [{ version: 1, seasonIndex: 1, qualificationRound: 6, createdAt: start, delayedLeagueRounds: [], cups: [] }]
    const teams = buildOwnerlessTeams(world, 777)
    const cupTeams = Object.fromEntries(Object.entries(teams).slice(0, 3).map(([id, team]) => [id, Object.freeze(structuredClone(team))]))
    const sample: SharedWorld & { futureFlag?: string } = {
      seed: 777,
      startedAt: start,
      owners: { d2n_01: 'acc-1' },
      world,
      teams: Object.fromEntries(Object.entries(teams).slice(0, 3)),
      cupOpening: { seasonIndex: 1, teams: cupTeams },
      freeStars: freeStars.slice(0, 5),
      reserveStars: reserveStars.slice(0, 5),
      auctions: [],
      auctionLog: [],
      marketVersion: 3,
      freeMarketDay: 2,
      aiRound: 4,
      aiClubs: {},
      matchBook: {
        injuries: { p1: start + 10_000 },
        suspensions: {},
        yellowCounts: { p1: 2 },
        appearances: { p1: [90] },
        conditionAt: { p1: start },
        chemistry: {
          '["p1","p2"]': { players: ['p1', 'p2'], minutes: 90, training: 1, lastAt: start },
          '["p3","p4"]': { players: ['p3', 'p4'], minutes: 45, training: 0.5, lastAt: start },
        },
      },
      futureFlag: 'keep-me',
    }

    const first = diffWorldParts(sample, new Map(), { fullScan: true, includeChemistry: true }, start)
    expect(first.deletes).toEqual([])
    expect(first.upserts.some((r) => r.name === 'world')).toBe(true)
    expect(first.upserts.some((r) => r.name === 'world:seasonCupHistory')).toBe(true)
    expect(first.upserts.some((r) => r.name === 'aiClubs:empty')).toBe(true)
    expect(first.upserts.filter((r) => r.name.startsWith('matchBook:chem:')).length).toBeGreaterThanOrEqual(1)
    expect(first.upserts.filter((r) => r.name.startsWith('matchBook:chem:')).length).toBeLessThanOrEqual(CHEMISTRY_BUCKETS)

    // world 行直接包含 divisions（不内嵌 seasonCupHistory），便于部署脚本直接校验。
    const worldRow = JSON.parse(first.upserts.find((r) => r.name === 'world')!.data)
    expect(worldRow.divisions.length).toBeGreaterThan(0)
    expect(worldRow.seasonCupHistory).toBeUndefined()

    const restored = unpackWorldParts(first.upserts)
    expect(restored.world).toEqual(JSON.parse(JSON.stringify(sample)))

    // 无变更再次全量比较：零写放大。
    const noop = diffWorldParts(sample, restored.hashes, { fullScan: true, includeChemistry: true }, start + 1)
    expect(noop.upserts).toEqual([])
    expect(noop.deletes).toEqual([])

    // 原地修改单个字段 + 删除一支队 + 清除 seasonCupHistory 和 chemistry：精准捕获且不碰未改分节。
    const removedTeamId = Object.keys(sample.teams!)[0]
    delete sample.teams![removedTeamId]
    delete sample.world.seasonCupHistory
    sample.owners.d2n_02 = 'acc-2'
    sample.matchBook!.chemistry = {}
    const second = diffWorldParts(sample, restored.hashes, { fullScan: true, includeChemistry: true }, start + 2)
    expect(second.upserts.map((r) => r.name).sort()).toEqual(['matchBook:chem:00', 'owners'])
    expect(second.deletes).toContain(`team:${removedTeamId}`)
    expect(second.deletes).toContain('world:seasonCupHistory')

    const rowsMap = new Map(first.upserts.map((r) => [r.name, r]))
    for (const del of second.deletes) rowsMap.delete(del)
    for (const up of second.upserts) rowsMap.set(up.name, up)
    expect(unpackWorldParts(rowsMap.values()).world).toEqual(JSON.parse(JSON.stringify(sample)))
  })

  it('增量模式仅检查目标球队，全量哈希兜底捕获任意原地修改', () => {
    const start = clock()
    const { world, freeStars, reserveStars } = createOwnerlessWorld(888, start)
    const teams = Object.fromEntries(Object.entries(buildOwnerlessTeams(world, 888)).slice(0, 4))
    const ids = Object.keys(teams)
    const shared: SharedWorld = {
      seed: 888,
      startedAt: start,
      owners: {},
      world,
      teams,
      freeStars: freeStars.slice(0, 2),
      reserveStars: reserveStars.slice(0, 2),
      aiRound: 0,
    }
    const base = diffWorldParts(shared, new Map(), { fullScan: true }, start)

    // 原地改 teams[ids[0]]，同时悄悄原地改 aiRound 和 teams[ids[1]]
    shared.teams![ids[0]].name = '热路径改名'
    shared.teams![ids[1]].name = '原地改名'
    shared.aiRound = 5

    // 窄增量扫描只输出目标 team
    const narrow = diffWorldParts(shared, base.nextHashes, { fullScan: false, teamIds: new Set([ids[0]]) }, start + 1)
    expect(narrow.upserts.map((r) => r.name)).toEqual([`team:${ids[0]}`])

    // 全量哈希兜底扫描立即补齐其余原地改动，且不重写未改的 world / freeStars / teams[ids[2..3]]
    const fallback = diffWorldParts(shared, narrow.nextHashes, { fullScan: true }, start + 2)
    expect(fallback.upserts.map((r) => r.name).sort()).toEqual(['meta', `team:${ids[1]}`])
  })
})

describe('SQLite world_parts 集成、兼容与导出', () => {
  it('普通玩家保存仅写本队脏分节（不写 cupOpening / 其他队 / freeStars / world.json），停服时自动导出 world.json', async () => {
    const dir = makeDir()
    const { app, base } = await boot(dir)
    const regRes = await fetch(`${base}/api/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'parts_coach', password: 'secret123', clubId: 'd2n_01' }),
    })
    expect(regRes.status).toBe(201)
    const { token } = await regRes.json() as { token: string }
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }

    // 运行期间默认不写 world.json
    expect(fs.existsSync(path.join(dir, 'world.json'))).toBe(false)

    // 挂载 SQLite 触发器审计 world_parts 写入集合
    const db = new DatabaseSync(path.join(dir, ACCOUNT_DB_FILE))
    try {
      db.exec(`CREATE TABLE wp_audit (name TEXT, bytes INTEGER);
        CREATE TRIGGER wp_ins AFTER INSERT ON world_parts BEGIN INSERT INTO wp_audit VALUES (new.name, length(new.data)); END;
        CREATE TRIGGER wp_upd AFTER UPDATE ON world_parts BEGIN INSERT INTO wp_audit VALUES (new.name, length(new.data)); END;`)

      const state = await (await fetch(`${base}/api/game`, { headers })).json() as { game: GameState; revision: number }
      // 仅调整非公开战术无关的替补顺序或阵容，不触发全服重写
      const [firstBench, secondBench] = state.game.lineup.bench
      state.game.lineup.bench[0] = secondBench
      state.game.lineup.bench[1] = firstBench
      const putRes = await fetch(`${base}/api/game`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({ game: state.game, baseRevision: state.revision }),
      })
      expect(putRes.status).toBe(200)
      await app.flush()

      const writes = db.prepare('SELECT name, bytes FROM wp_audit').all() as { name: string; bytes: number }[]
      expect(writes.length).toBeGreaterThanOrEqual(1)
      expect(writes.every((row) => row.name === 'team:d2n_01' || row.name === 'world')).toBe(true)
      expect(writes.some((row) => row.name === 'team:d2n_01')).toBe(true)
      expect(writes.some((row) => row.name.startsWith('cupOpening'))).toBe(false)
      expect(writes.some((row) => row.name === 'freeStars')).toBe(false)
      const totalBytes = writes.reduce((sum, row) => sum + row.bytes, 0)
      expect(totalBytes).toBeLessThan(1024 * 1024)
      expect(fs.existsSync(path.join(dir, 'world.json'))).toBe(false)
    } finally {
      db.close()
    }

    // 优雅停服自动导出完整 world.json，且可由离线脚本再次只读导出并完全一致
    await app.shutdown()
    apps.pop()
    const exportedFile = path.join(dir, 'world.json')
    expect(fs.existsSync(exportedFile)).toBe(true)
    const exportedJson = JSON.parse(fs.readFileSync(exportedFile, 'utf8')) as SharedWorld
    expect(exportedJson.world.divisions.length).toBeGreaterThan(0)
    expect(exportedJson.teams?.d2n_01?.lineup.bench[0]).toBeTruthy()

    const cliOut = path.join(dir, 'world-cli-export.json')
    const cliStat = exportWorldJsonFromSqlite(dir, cliOut)
    expect(cliStat.parts).toBeGreaterThan(60)
    expect(cliStat.bytes).toBeGreaterThan(1000)
    expect(JSON.parse(fs.readFileSync(cliOut, 'utf8'))).toEqual(readStoredWorld(dir))
  })

  it('无 DB 时从 world.json 一次性导入并保留原文件；后续重启读 world_parts 不被旧 world.json 覆盖；损坏 world.json 启动失败', async () => {
    const brokenDir = makeDir('fm-world-broken-')
    fs.writeFileSync(path.join(brokenDir, 'world.json'), '{broken-json')
    expect(() => createAppServer({ dataDir: brokenDir, tickMs: 0, now: clock })).toThrow()

    const dir = makeDir('fm-world-legacy-')
    const start = clock()
    const { world, freeStars, reserveStars } = createOwnerlessWorld(555, start)
    const teams = buildOwnerlessTeams(world, 555)
    const originalPayload = JSON.stringify({
      seed: 555,
      startedAt: start,
      owners: {},
      world,
      teams,
      freeStars,
      reserveStars,
    })
    const worldPath = path.join(dir, 'world.json')
    fs.writeFileSync(worldPath, originalPayload)

    // 首次启动：无 world_parts -> 导入 world.json，运行期保留原 world.json 不被覆盖
    const first = await boot(dir, { exportWorldOnShutdown: false })
    const regRes = await fetch(`${first.base}/api/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'migrated_boss', password: 'secret123', clubId: 'd2n_02' }),
    })
    expect(regRes.status).toBe(201)
    expect(fs.readFileSync(worldPath, 'utf8')).toBe(originalPayload)
    await first.app.shutdown()
    apps.pop()
    expect(fs.readFileSync(worldPath, 'utf8')).toBe(originalPayload)

    // 再次启动：已有 world_parts -> 忽略旧的 world.json（owners 为空），保留已注册归属
    const second = await boot(dir, { exportWorldOnShutdown: false })
    const worldApi = await (await fetch(`${second.base}/api/world`)).json() as { owners: Record<string, string> }
    expect(worldApi.owners.d2n_02).toBeTruthy()
  })

  it('双写模式与异步 worker 写入均安全提交并保持重启一致', async () => {
    const dir = makeDir('fm-world-dual-')
    const { app, base } = await boot(dir, { tickMs: 60_000, worldDualWrite: true })
    expect(fs.existsSync(path.join(dir, 'world.json'))).toBe(true)

    const regRes = await fetch(`${base}/api/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'dual_coach', password: 'secret123', clubId: 'd2n_03' }),
    })
    expect(regRes.status).toBe(201)
    const { token } = await regRes.json() as { token: string }
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }

    const renameRes = await fetch(`${base}/api/club/rename`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ name: '双写测试队' }),
    })
    expect(renameRes.status).toBe(200)
    await app.flush()

    // 双写模式：SQLite world_parts 与 world.json 均已同步更新
    const fromSqlite = readStoredWorld<SharedWorld>(dir)
    const fromJson = JSON.parse(fs.readFileSync(path.join(dir, 'world.json'), 'utf8')) as SharedWorld
    expect(fromSqlite.teams?.d2n_03?.name).toBe('双写测试队')
    expect(fromJson.teams?.d2n_03?.name).toBe('双写测试队')

    await app.shutdown()
    apps.pop()
    const restarted = await boot(dir, { tickMs: 0 })
    const after = await (await fetch(`${restarted.base}/api/game`, { headers })).json() as { game: GameState }
    expect(after.game.clubName).toBe('双写测试队')
  })
})
