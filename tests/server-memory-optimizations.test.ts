import { afterEach, describe, expect, it } from 'vitest'
import { execFileSync, fork, spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import net, { type AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { ACCOUNT_DB_FILE, AccountStore, type Account } from '../server/account-store.ts'
import { packAccountGame } from '../server/account-parts.ts'
import { createAppServer, type AppServer } from '../server/app.ts'
import { createChatAssistant } from '../server/chat-assistant.ts'
import { buildSourceIndex, searchSource, searchTopicFiles } from '../server/chat-assistant-source.ts'
import { diffWorldParts, unpackWorldParts, type SharedWorld } from '../server/world-parts.ts'
import { createInitialGame } from '../src/game/state.ts'
import { ensureCupSeason } from '../src/game/cup.ts'
import { buildOwnerlessTeams, createOwnerlessWorld, worldForClub, type WorldForClubReadOnlyCache } from '../src/game/world.ts'
import { buildChemistryPlayerIndex, chemistryForPlayersFromIndex, chemistryKey, mergeChemistryTraining, recordMatchChemistry, recordTrainingChemistry } from '../src/game/chemistry.ts'
import { startCupMatch } from '../src/game/actions.ts'
import { enterCup } from '../src/game/cup-run.ts'
import { loadPveContent, pveContentReady, releasePveContent, setPveContentIdleMs } from '../src/game/pve-content.ts'
import type { AITeam, Chemistry, Fixture, GameState } from '../src/game/types.ts'
import type { MatchJob } from '../server/match-job.ts'
import { fastMatchResult } from './queued-server-helpers.ts'

const dirs: string[] = []
const apps: AppServer[] = []
const stores: AccountStore[] = []
const httpServers: http.Server[] = []

function makeDir(prefix = 'fm-mem-opt-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  dirs.push(dir)
  return dir
}

async function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer()
    srv.unref()
    srv.on('error', reject)
    srv.listen(0, '127.0.0.1', () => {
      const port = (srv.address() as AddressInfo).port
      srv.close(() => resolve(port))
    })
  })
}

afterEach(async () => {
  for (const app of apps.splice(0)) await app.shutdown()
  for (const store of stores.splice(0)) store.close()
  for (const srv of httpServers.splice(0)) {
    await new Promise<void>(resolve => srv.close(() => resolve()))
  }
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

describe('服务端常驻内存优化套件', () => {
  it('frozenPartCache / frozenWorldPartCache 仅缓存哈希：已提交槽位跳过序列化发 null，变更与外键约束保持完整', async () => {
    const start = Date.UTC(2026, 10, 18, 2, 0)
    const { world, reserveStars } = createOwnerlessWorld(512, start)
    const teams = buildOwnerlessTeams(world, 512)
    const clubId = world.clubs[0].id
    const game = createInitialGame(512)
    game.shared = true
    game.world = worldForClub(world, clubId)
    game.season = game.world.divisions.find(d => d.clubIds?.includes('player'))!
    game.world.divisions = game.world.divisions.map(d => (d === game.season ? d : Object.freeze(d)))
    const frozenTeam = Object.freeze(structuredClone(Object.values(teams)[0]))
    const frozenReserve = Object.freeze(structuredClone(reserveStars.slice(0, 3))) as typeof game.reserveStars
    game.aiTeams = [frozenTeam]
    game.reserveStars = frozenReserve

    // 首次打包无 committedSlots：所有部件都带完整 JSON。
    const first = packAccountGame(game, true)
    const teamPart1 = first.parts.find(p => p.slot === 'team/0')!
    const reservePart1 = first.parts.find(p => p.slot === 'reserve')!
    expect(typeof teamPart1.json).toBe('string')
    expect(typeof reservePart1.json).toBe('string')

    // 传入已提交哈希表后：未变冻结部件直接输出 json: null（零 JSON.stringify / 零 worker 大报文拷贝）。
    const committed = new Map(first.parts.map(p => [p.slot, p.hash]))
    const second = packAccountGame(game, true, undefined, [], committed)
    expect(second.parts.find(p => p.slot === 'team/0')).toEqual({ slot: 'team/0', hash: teamPart1.hash, json: null })
    expect(second.parts.find(p => p.slot === 'reserve')).toEqual({ slot: 'reserve', hash: reservePart1.hash, json: null })

    // 账号换了一个新冻结对象时：哈希不再匹配 committedSlots，重新输出完整 JSON。
    const updatedTeam = Object.freeze({ ...structuredClone(frozenTeam), name: '换代球队' })
    game.aiTeams = [updatedTeam]
    const third = packAccountGame(game, true, undefined, [], committed)
    const teamPart3 = third.parts.find(p => p.slot === 'team/0')!
    expect(teamPart3.hash).not.toBe(teamPart1.hash)
    expect(typeof teamPart3.json).toBe('string')

    // 验证 AccountStore 端到端异步落盘、重启加载、二次保存与删除账号的外键一致性。
    const dir = makeDir()
    const store1 = new AccountStore(dir, 1000, true)
    stores.push(store1)
    const acc: Account = {
      id: 'acc-hash-1',
      username: 'hash_coach',
      salt: 's',
      passwordHash: 'p',
      game,
      revision: 1,
      createdAt: start,
      updatedAt: start,
    }
    store1.accounts.push(acc)
    store1.save(acc)
    await store1.flush()
    // 再次保存只改标量字段：已提交的冻结槽位应通过 json: null 路径安全提交。
    acc.revision++
    acc.game.clubName = '二次改名'
    store1.save(acc)
    await store1.flush()
    store1.close()
    stores.pop()

    const store2 = new AccountStore(dir, 1000, true)
    stores.push(store2)
    expect(store2.accounts[0].game.clubName).toBe('二次改名')
    expect(store2.accounts[0].game.aiTeams[0].name).toBe('换代球队')
    store2.accounts[0].revision++
    store2.save(store2.accounts[0])
    await store2.flush()
    store2.deleteAccount(store2.accounts[0])
    store2.close()
    stores.pop()

    const rawDb = new DatabaseSync(path.join(dir, ACCOUNT_DB_FILE), { readOnly: true })
    try {
      expect(rawDb.prepare('SELECT count(*) AS n FROM account_game_refs').get()).toEqual({ n: 0 })
      expect(rawDb.prepare('SELECT count(*) AS n FROM account_game_parts').get()).toEqual({ n: 0 })
    } finally {
      rawDb.close()
    }

    // frozenWorldPartCache：仅存哈希，不变冻结对象零 upsert，重设不同冻结对象能精确捕获。
    const cupTeams = { c1: Object.freeze(structuredClone(Object.values(teams)[0])) }
    const shared: SharedWorld = {
      seed: 512,
      startedAt: start,
      owners: {},
      world,
      teams: {},
      cupOpening: { seasonIndex: 1, teams: cupTeams },
      freeStars: [],
      reserveStars: [],
    }
    const w1 = diffWorldParts(shared, new Map(), { fullScan: true }, start)
    const unpacked = unpackWorldParts(w1.upserts)
    const wNoop = diffWorldParts(unpacked.world, unpacked.hashes, { fullScan: true }, start + 1)
    expect(wNoop.upserts).toEqual([])
    expect(wNoop.deletes).toEqual([])
  })

  it('小助手优先按主题直读源码不构建全量索引；回退全文检索后闲置自动释放 sourceIndex', async () => {
    // 1) searchTopicFiles 输出应与全量索引 searchSource 的主题集合完全一致。
    const fullIndex = buildSourceIndex(['src'])
    for (const q of ['高位逼抢经常被反击打穿怎么办', '青训提拔小妖怎么看潜力', '冠军杯参赛资格怎么算']) {
      const direct = searchTopicFiles(q, ['src'])
      expect(direct).not.toBeNull()
      expect(new Set(direct!)).toEqual(new Set(searchSource(q, fullIndex)))
    }
    expect(searchTopicFiles('随便聊聊无关词组xyz', ['src'])).toBeNull()

    // 2) 通过本地 mock LLM 验证：主题问题不构建 sourceIndex；非主题问题懒建后闲置自动回收。
    let receivedSourceCount = 0
    const mockLlm = http.createServer((req, res) => {
      const chunks: Buffer[] = []
      req.on('data', chunk => chunks.push(chunk))
      req.on('end', () => {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { messages: Array<{ role: string; content: string }> }
        const sys = body.messages[0]?.content ?? ''
        const isReview = sys.includes('独立审核员')
        if (!isReview) {
          const payload = JSON.parse(body.messages[1].content) as { source?: string[] }
          receivedSourceCount = payload.source?.length ?? 0
        }
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({
          choices: [{ finish_reason: 'stop', message: { content: isReview ? 'ALLOW' : '建议适当下调防线高度并收窄无球宽度，优先保护肋部空当。' } }],
        }))
      })
    })
    httpServers.push(mockLlm)
    await new Promise<void>(resolve => mockLlm.listen(0, '127.0.0.1', resolve))
    const baseUrl = `http://127.0.0.1:${(mockLlm.address() as AddressInfo).port}`

    const assistant = createChatAssistant(
      { baseUrl, model: 'mock-model', reasoningEffort: 'none' },
      () => Date.UTC(2026, 10, 20, 8, 0),
      undefined,
      { sourceIndexIdleMs: 60 },
    )
    try {
      const topicAsk = assistant.ask('u1', '高位逼抢经常被打反击怎么调战术')
      expect(topicAsk.ok).toBe(true)
      if (topicAsk.ok) await topicAsk.answer
      expect(receivedSourceCount).toBeGreaterThan(0)
      expect(assistant.hasSourceIndex()).toBe(false)

      const fallbackAsk = assistant.ask('u1', '球场天气和观众上座率有影响吗')
      expect(fallbackAsk.ok).toBe(true)
      if (fallbackAsk.ok) await fallbackAsk.answer
      expect(assistant.hasSourceIndex()).toBe(true)

      await new Promise(resolve => setTimeout(resolve, 120))
      expect(assistant.hasSourceIndex()).toBe(false)
    } finally {
      assistant.close()
    }
  })

  it('seasonCups 模式下不生成并自动清理旧 cupOpening 与 cupSeason；仍有进行中旧杯赛时予以保留', async () => {
    const start = Date.UTC(2026, 10, 9, 8, 15)
    const dir = makeDir()

    // 先以旧模式（seasonCups=false）启动并注册账号，确认生成了 cupOpening 与 cupSeason。
    const legacyApp = createAppServer({ dataDir: dir, tickMs: 0, now: () => start, seasonCups: false, compactAccountWrites: true, matchQueue: { intervalMs: 0, compute: fastMatchResult } })
    apps.push(legacyApp)
    await new Promise<void>(resolve => legacyApp.server.listen(0, '127.0.0.1', resolve))
    const legacyBase = `http://127.0.0.1:${(legacyApp.server.address() as AddressInfo).port}`
    const regIdle = await (await fetch(`${legacyBase}/api/register`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'sc_idle_coach', password: 'local-test-123' }),
    })).json() as { token: string; game: GameState; revision: number }
    expect(regIdle.game.pve?.cupSeason).toBeDefined()
    await legacyApp.shutdown()
    apps.pop()

    const countWorldCupOpening = () => {
      const db = new DatabaseSync(path.join(dir, ACCOUNT_DB_FILE), { readOnly: true })
      try {
        return Number((db.prepare("SELECT count(*) AS n FROM world_parts WHERE name = 'cupOpening' OR name LIKE 'cupOpening:team:%'").get() as { n: number }).n)
      } finally { db.close() }
    }
    const countAccountCupParts = () => {
      const db = new DatabaseSync(path.join(dir, ACCOUNT_DB_FILE), { readOnly: true })
      try {
        return Number((db.prepare("SELECT count(*) AS n FROM account_game_refs WHERE slot LIKE 'cup/%'").get() as { n: number }).n)
      } finally { db.close() }
    }
    expect(countWorldCupOpening()).toBeGreaterThan(10)
    expect(countAccountCupParts()).toBeGreaterThan(5)

    // 切换到 seasonCups=true 启动：没有任何进行中旧杯赛，应自动清理 world_parts 的 cupOpening 和账号的 cupSeason。
    const sCupApp = createAppServer({ dataDir: dir, tickMs: 0, now: () => start, seasonCups: true, compactAccountWrites: true, matchQueue: { intervalMs: 0, compute: fastMatchResult } })
    apps.push(sCupApp)
    await new Promise<void>(resolve => sCupApp.server.listen(0, '127.0.0.1', resolve))
    const sCupBase = `http://127.0.0.1:${(sCupApp.server.address() as AddressInfo).port}`

    expect(countWorldCupOpening()).toBe(0)
    expect(countAccountCupParts()).toBe(0)

    const fetched = await (await fetch(`${sCupBase}/api/game`, { headers: { Authorization: `Bearer ${regIdle.token}` } })).json() as { game: GameState; revision: number }
    expect(fetched.game.world?.seasonCupMode).toBe(1)
    expect(fetched.game.pve?.cupSeason).toBeUndefined()
    expect(fetched.game.pve?.cupSeasonDeferred).toBeUndefined()

    // 新注册账号也不应生成 cupSeason 或 cupOpening。
    const regNew = await (await fetch(`${sCupBase}/api/register`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'sc_new_coach', password: 'local-test-123' }),
    })).json() as { token: string; game: GameState; revision: number }
    expect(regNew.game.pve?.cupSeason).toBeUndefined()
    expect(countWorldCupOpening()).toBe(0)
    expect(countAccountCupParts()).toBe(0)
    await sCupApp.shutdown()
    apps.pop()

    // 进行中旧杯赛保护：ensureCupSeason 不得清理尚有活跃旧杯赛的账号的 cupSeason。
    const activeGame = createInitialGame(901)
    activeGame.world = createOwnerlessWorld(901, start).world
    activeGame.world.seasonCupMode = 1
    // 先在未启用模式下生成旧杯赛并开赛，再切到 seasonCupMode=1。
    delete activeGame.world.seasonCupMode
    ensureCupSeason(activeGame)
    expect(enterCup(activeGame, 'community').ok).toBe(true)
    expect(startCupMatch(activeGame, 'community').ok).toBe(true)
    activeGame.world.seasonCupMode = 1
    ensureCupSeason(activeGame)
    expect(activeGame.pve?.cupSeason).toBeDefined()
    // 旧杯赛结束后再次 ensureCupSeason 才清理。
    activeGame.activeMatch = undefined
    activeGame.pve!.cups.community!.status = 'champion'
    expect(ensureCupSeason(activeGame)).toBe(true)
    expect(activeGame.pve?.cupSeason).toBeUndefined()
  }, 60_000)

  it('预编译 dist-server 产物可在纯 Node（无 tsx）下启动提供服务并由 match-worker.mjs 完成比赛计算', async () => {
    const distIndex = path.resolve('dist-server/index.mjs')
    const distWorker = path.resolve('dist-server/match-worker.mjs')
    if (!fs.existsSync(distIndex) || !fs.existsSync(distWorker)) {
      execFileSync(process.execPath, [path.resolve('scripts/build-server.mjs')], {
        env: { ...process.env, GOMAXPROCS: '1' },
      })
    }
    expect(fs.existsSync(distIndex)).toBe(true)
    expect(fs.existsSync(distWorker)).toBe(true)

    const dir = makeDir('fm-compiled-node-')
    const port = await getFreePort()
    const child = spawn(process.execPath, [distIndex], {
      cwd: path.resolve('.'),
      env: {
        PATH: process.env.PATH,
        PORT: String(port),
        FM_DATA_DIR: dir,
        FM_STATIC_DIR: path.resolve('dist'),
        FM_TICK_MS: '0',
        FM_SEASON_CUPS: '1',
        FM_ACCOUNT_COMPACT_WRITES: '1',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stderr = ''
    child.stderr.on('data', chunk => { stderr += String(chunk) })
    try {
      const base = `http://127.0.0.1:${port}`
      let healthy = false
      const deadline = Date.now() + 15_000
      while (Date.now() < deadline) {
        if (child.exitCode !== null) throw new Error(`dist-server exited early (${child.exitCode}): ${stderr}`)
        try {
          const res = await fetch(`${base}/api/health`)
          if (res.ok) {
            const body = await res.json() as { ok: boolean }
            if (body.ok) { healthy = true; break }
          }
        } catch { /* wait for listen */ }
        await new Promise(resolve => setTimeout(resolve, 100))
      }
      expect(healthy).toBe(true)

      const regRes = await fetch(`${base}/api/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'compiled_coach', password: 'local-test-123' }),
      })
      expect(regRes.status).toBe(201)
      const reg = await regRes.json() as { token: string; game: GameState }
      expect(reg.game.world?.seasonCupMode).toBe(1)
      expect(reg.game.pve?.cupSeason).toBeUndefined()

      // 编译产物启动不预加载 pve-snapshots，但首次调用 /api/peak/start 仍可按需加载成功。
      const peakRes = await fetch(`${base}/api/peak/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${reg.token}` },
        body: JSON.stringify({ stage: 1 }),
      })
      expect(peakRes.status).toBe(200)
      const peakBody = await peakRes.json() as { ok: boolean; game: GameState }
      expect(peakBody.ok).toBe(true)
      expect(peakBody.game.activeMatch?.context.mode).toBe('peak')

      // 直接用纯 Node（execArgv: []，无 tsx）fork dist-server/match-worker.mjs 跑一场真实比赛计算。
      await loadPveContent()
      const { world } = createOwnerlessWorld(321, Date.UTC(2026, 10, 18, 2, 0))
      const teams = Object.values(buildOwnerlessTeams(world, 321)) as AITeam[]
      const kickoffAt = Date.UTC(2026, 10, 18, 2, 0)
      const job: MatchJob = {
        id: 'compiled-worker-smoke',
        season: 1,
        divisionId: world.divisions[0].divisionId!,
        round: 1,
        kickoffAt,
        lockedAt: kickoffAt - 30 * 60_000,
        seed: 12345,
        gameDayMs: 6 * 3600_000,
        home: { team: teams[0], chemistry: {}, injuries: {}, suspended: [], medical: 0, ai: true },
        away: { team: teams[1], chemistry: {}, injuries: {}, suspended: [], medical: 0, ai: true },
      }
      const workerReply = await new Promise<{ ok: boolean; result?: { id: string; record: { score: { home: number; away: number } } }; error?: string }>((resolve, reject) => {
        const worker = fork(distWorker, [], { execArgv: ['--max-old-space-size=256'], stdio: ['ignore', 'ignore', 'pipe', 'ipc'] })
        let workerErr = ''
        worker.stderr?.on('data', d => { workerErr += String(d) })
        const timer = setTimeout(() => { worker.kill(); reject(new Error(`worker timeout: ${workerErr}`)) }, 30_000)
        worker.once('message', (msg: { ok: boolean; result?: { id: string; record: { score: { home: number; away: number } } }; error?: string }) => {
          clearTimeout(timer)
          worker.disconnect()
          resolve(msg)
        })
        worker.once('error', err => { clearTimeout(timer); reject(err) })
        worker.once('exit', code => { if (code && code !== 0) { clearTimeout(timer); reject(new Error(`worker exit ${code}: ${workerErr}`)) } })
        worker.send(job)
      })
      expect(workerReply.error).toBeUndefined()
      expect(workerReply.ok).toBe(true)
      expect(workerReply.result?.id).toBe('compiled-worker-smoke')
      expect(Number.isInteger(workerReply.result?.record.score.home)).toBe(true)
    } finally {
      if (child.exitCode === null) {
        const exited = new Promise<number | null>(resolve => child.once('exit', code => resolve(code)))
        child.kill('SIGTERM')
        const code = await Promise.race([exited, new Promise<number | null>(resolve => setTimeout(() => resolve(null), 10_000))])
        if (code === null) child.kill('SIGKILL')
        expect(code).toBe(0)
      }
    }
  }, 60_000)

  it('worldForClub 共享冻结非本队 fixtures（90%）、clubs（99%）、history 与 starAges，且服务端保存/改名不触发冻结对象写入报错', async () => {
    const start = Date.UTC(2026, 10, 18, 2, 0)
    const { world } = createOwnerlessWorld(701, start)
    const d2 = world.divisions.find(d => d.divisionId === 'd2-north')!
    const [clubA, clubB] = d2.clubIds!.slice(0, 2)
    const divisionFixtures = world.divisions.map(div => Object.freeze(div.fixtures.map(f => Object.freeze(structuredClone(f)))))
    const readOnly: WorldForClubReadOnlyCache = {
      divisions: world.divisions.map((div, idx) => {
        const { fixtures: _omit, ...rest } = div
        return Object.freeze({ ...structuredClone(rest), fixtures: divisionFixtures[idx] as Fixture[] })
      }),
      divisionFixtures,
      clubs: Object.freeze(world.clubs.map(c => Object.freeze(structuredClone(c)))),
      history: Object.freeze(structuredClone(world.history)) as typeof world.history,
      starAges: Object.freeze({ ...world.starAges }),
    }
    const worldA = worldForClub(world, clubA, readOnly)
    const worldB = worldForClub(world, clubB, readOnly)

    // 1) history 和 starAges 跨账号直接共享同一冻结对象引用。
    expect(worldA.history).toBe(worldB.history)
    expect(worldA.starAges).toBe(worldB.starAges)
    expect(Object.isFrozen(worldA.history)).toBe(true)
    expect(Object.isFrozen(worldA.starAges)).toBe(true)

    // 2) 非本队 clubs 元素（排除各自扮演 player 的 2 支队）共享同一冻结引用。
    let sharedClubs = 0
    for (let i = 0; i < worldA.clubs.length; i++) {
      if (worldA.clubs[i].id === 'player' || worldB.clubs[i].id === 'player') continue
      expect(worldA.clubs[i]).toBe(worldB.clubs[i])
      expect(Object.isFrozen(worldA.clubs[i])).toBe(true)
      sharedClubs++
    }
    expect(sharedClubs).toBe(world.clubs.length - 2)

    // 3) 本赛区 380 场中不涉及两队中任一方的赛程共享同一冻结 Fixture 引用。
    const ownDivA = worldA.divisions.find(d => d.divisionId === 'd2-north')!
    const ownDivB = worldB.divisions.find(d => d.divisionId === 'd2-north')!
    let sharedFixtures = 0
    let playerFixturesA = 0
    for (let i = 0; i < ownDivA.fixtures.length; i++) {
      const fA = ownDivA.fixtures[i]
      const fB = ownDivB.fixtures[i]
      if (fA.isPlayer) playerFixturesA++
      if (!fA.isPlayer && !fB.isPlayer) {
        expect(fA).toBe(fB)
        expect(Object.isFrozen(fA)).toBe(true)
        sharedFixtures++
      }
    }
    expect(playerFixturesA).toBe(38)
    expect(sharedFixtures).toBeGreaterThanOrEqual(300)

    // 4) 端到端验证双账号注册、改名、普通保存与压力态 slim/full 投影不触发冻结对象写入错误。
    const dir = makeDir('fm-shared-world-ref-')
    let pressure = false
    const app = createAppServer({
      dataDir: dir,
      tickMs: 0,
      now: () => start,
      seasonCups: true,
      compactAccountWrites: true,
      memoryPressure: () => pressure,
      matchQueue: { intervalMs: 0, compute: fastMatchResult },
    })
    apps.push(app)
    await new Promise<void>(resolve => app.server.listen(0, '127.0.0.1', resolve))
    const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`

    const regA = await (await fetch(`${base}/api/register`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Connection: 'close' },
      body: JSON.stringify({ username: 'ref_coach_a', password: 'local-test-123', clubId: clubA }),
    })).json() as { token: string; game: GameState; revision: number }
    const regB = await (await fetch(`${base}/api/register`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Connection: 'close' },
      body: JSON.stringify({ username: 'ref_coach_b', password: 'local-test-123', clubId: clubB }),
    })).json() as { token: string; game: GameState; revision: number }

    // 改名触发 pullSharedTeams 更新对方本地 clubs；随后双方正常保存与拉取 slim / full 快照。
    const renameRes = await fetch(`${base}/api/club/rename`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${regA.token}`, Connection: 'close' },
      body: JSON.stringify({ name: '冻结共享测试队' }),
    })
    expect(renameRes.status).toBe(200)

    const fetchedB = await (await fetch(`${base}/api/game`, {
      headers: { Authorization: `Bearer ${regB.token}`, 'X-FM-Slim': '1', Connection: 'close' },
    })).json() as { game: GameState; revision: number }
    expect(fetchedB.game.world!.clubs.some(c => c.name === '冻结共享测试队')).toBe(true)

    pressure = true
    const fullB = await (await fetch(`${base}/api/game`, {
      headers: { Authorization: `Bearer ${regB.token}`, Connection: 'close' },
    })).json() as { game: GameState; revision: number }
    expect(fullB.game.aiTeams.length).toBeGreaterThan(0)
    fullB.game.lineup.tactics.tempo = fullB.game.lineup.tactics.tempo === 'fast' ? 'slow' : 'fast'
    const saveB = await fetch(`${base}/api/game`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${regB.token}`, Connection: 'close' },
      body: JSON.stringify({ game: fullB.game, baseRevision: fullB.revision }),
    })
    expect(saveB.status).toBe(200)
  }, 60_000)

  it('pve-snapshots 在 Node 端按需加载且闲置后自动释放；/api/peak/start 自动按需加载', async () => {
    const start = Date.UTC(2026, 10, 18, 2, 0)
    setPveContentIdleMs(300)
    releasePveContent()
    try {
      expect(pveContentReady()).toBe(false)
      const dir = makeDir('fm-pve-lazy-')
      const app = createAppServer({ dataDir: dir, tickMs: 0, now: () => start, seasonCups: true, matchQueue: { intervalMs: 0, compute: fastMatchResult } })
      apps.push(app)
      await new Promise<void>(resolve => app.server.listen(0, '127.0.0.1', resolve))
      const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`

      const reg = await (await fetch(`${base}/api/register`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Connection: 'close' },
        body: JSON.stringify({ username: 'pve_lazy_coach', password: 'local-test-123' }),
      })).json() as { token: string }
      // 仅注册不应加载 9.7MB PvE 快照。
      expect(pveContentReady()).toBe(false)

      const startPeak = await fetch(`${base}/api/peak/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${reg.token}`, Connection: 'close' },
        body: JSON.stringify({ stage: 1 }),
      })
      expect(startPeak.status).toBe(200)
      expect(pveContentReady()).toBe(true)

      await new Promise(resolve => setTimeout(resolve, 450))
      expect(pveContentReady()).toBe(false)
    } finally {
      setPveContentIdleMs(5 * 60_000)
    }
  }, 30_000)

  it('chemistry 共享冻结 PairChemistry 引用并支持写时拷贝；appearances 自动清理离队旧球员键', async () => {
    const now = Date.UTC(2026, 10, 18, 2, 0)
    const store: { chemistry?: Chemistry } = {}
    recordMatchChemistry(store, [
      { sourceId: 'p1', side: 'home', onMinute: 0, offMinute: 90 } as never,
      { sourceId: 'p2', side: 'home', onMinute: 0, offMinute: 90 } as never,
    ], now)
    const key = chemistryKey('p1', 'p2')
    const index = buildChemistryPlayerIndex(store.chemistry)
    const slice1 = chemistryForPlayersFromIndex(index, new Set(['p1']), now, undefined, { shareValues: true })
    const slice2 = chemistryForPlayersFromIndex(index, new Set(['p2']), now, undefined, { shareValues: true })
    expect(slice1[key]).toBe(slice2[key])
    expect(slice1[key]).toBe(store.chemistry![key])
    expect(Object.isFrozen(slice1[key])).toBe(true)

    // 后续写入（比赛/训练/合并）通过 pairFor 写时拷贝，不抛出冻结对象写入错误且不污染旧冻结切片。
    const oldFrozen = slice1[key]
    recordTrainingChemistry(store, [['p1', 'p2']], now + 1000)
    expect(store.chemistry![key]).not.toBe(oldFrozen)
    expect(store.chemistry![key].training).toBeGreaterThan(0)
    expect(oldFrozen.training).toBe(0)
    expect(mergeChemistryTraining(store, {
      [key]: { players: ['p1', 'p2'], minutes: 0, training: 1.5, trainingToday: 1.5, trainingAt: now + 2000, lastAt: now + 2000 },
    }, new Set(['p1', 'p2']), now + 2000)).toBe(true)

    // 验证账号 appearances 清理不在当前本队/同赛区 AI 名单里的离队旧球员键。
    const dir = makeDir('fm-app-prune-')
    const first = createAppServer({ dataDir: dir, tickMs: 0, now: () => now, seasonCups: true, compactAccountWrites: true, matchQueue: { intervalMs: 0, compute: fastMatchResult } })
    apps.push(first)
    await new Promise<void>(resolve => first.server.listen(0, '127.0.0.1', resolve))
    const base1 = `http://127.0.0.1:${(first.server.address() as AddressInfo).port}`
    const reg = await (await fetch(`${base1}/api/register`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Connection: 'close' },
      body: JSON.stringify({ username: 'app_prune_coach', password: 'local-test-123' }),
    })).json() as { token: string }
    await first.shutdown()
    apps.pop()

    // 往账号 SQLite 注入一条过期离队球员的 appearances 键，重启后应被自动清理。
    const storeEdit = new AccountStore(dir, 1000, true)
    stores.push(storeEdit)
    storeEdit.accounts[0].game.appearances = { ...(storeEdit.accounts[0].game.appearances ?? {}), 'stale-departed-player-999': [90, 90, 90] }
    storeEdit.save(storeEdit.accounts[0])
    storeEdit.close()
    stores.pop()

    const restarted = createAppServer({ dataDir: dir, tickMs: 0, now: () => now, seasonCups: true, compactAccountWrites: true, matchQueue: { intervalMs: 0, compute: fastMatchResult } })
    apps.push(restarted)
    await new Promise<void>(resolve => restarted.server.listen(0, '127.0.0.1', resolve))
    const base2 = `http://127.0.0.1:${(restarted.server.address() as AddressInfo).port}`
    const after = await (await fetch(`${base2}/api/game`, {
      headers: { Authorization: `Bearer ${reg.token}`, Connection: 'close' },
    })).json() as { game: GameState }
    expect(after.game.appearances?.['stale-departed-player-999']).toBeUndefined()
  }, 60_000)
})
