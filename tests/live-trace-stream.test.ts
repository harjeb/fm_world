import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { createAppServer, type AppServer } from '../server/app.ts'
import { computeMatchJob, computeMatchJobWithTrace, matchJobId } from '../server/match-job.ts'
import { readTraceChunkGz, readTraceHeader, sliceTraceWindowMeta } from '../server/match-trace-store.ts'
import { createInitialGame } from '../src/game/state.ts'
import { PesEngine } from '../src/game/pes/engine.ts'
import { decodeTraceChunk, findCheckpointForFrame, recordPesTrace, sampleInterpolatedFrame, buildTraceMatchState } from '../src/game/pes/trace.ts'
import { livePlayerRating } from '../src/game/match/shouts.ts'
import { LEAGUE_REALTIME_MS, LOGIC_MATCH_SECONDS } from '../src/game/match/time.ts'
import type { GameState } from '../src/game/types.ts'

const tempDirs: string[] = []
const servers: AppServer[] = []

afterEach(async () => {
  while (servers.length) await servers.pop()!.close()
  while (tempDirs.length) fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
})

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

async function api<T = Record<string, unknown>>(
  baseUrl: string,
  pathname: string,
  options: { method?: string; token?: string; body?: unknown } = {},
): Promise<{ status: number; data: T }> {
  const headers: Record<string, string> = {}
  if (options.token) headers.Authorization = `Bearer ${options.token}`
  if (options.body !== undefined) headers['Content-Type'] = 'application/json'
  const res = await fetch(`${baseUrl}${pathname}`, {
    method: options.method ?? 'GET',
    headers,
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  })
  const data = (await res.json().catch(() => ({}))) as T
  return { status: res.status, data }
}

describe('服务端权威 2D 直播轨迹流', () => {
  it('录制轨迹与 computeMatchJob 赛果逐比特一致，且分块 gzip 打包/解包精准还原坐标与终场比分', () => {
    const dir = makeTempDir('fm-trace-unit-')
    const baseGame = createInitialGame(77)
    const home = structuredClone(baseGame.aiTeams[0])
    const away = structuredClone(baseGame.aiTeams[1])
    const job = {
      id: matchJobId(1, 'div-1', { round: 1, homeId: home.id, awayId: away.id }),
      season: 1,
      divisionId: 'div-1',
      round: 1,
      kickoffAt: Date.UTC(2026, 5, 1, 10, 0, 0),
      lockedAt: Date.UTC(2026, 5, 1, 9, 30, 0),
      seed: 987654,
      gameDayMs: 24 * 60 * 60 * 1000,
      home: { team: home, injuries: {}, suspended: [], medical: 1, coachId: 'u1' },
      away: { team: away, injuries: {}, suspended: [], medical: 1, ai: true },
      liveShouts: [{ id: 'sh-1', side: 'home' as const, kind: 'encourage' as const, atClock: 240 }],
    }

    const plain = computeMatchJob(job)
    const withTrace = computeMatchJobWithTrace(job)
    expect(withTrace.result.record.score).toEqual(plain.record.score)
    expect(withTrace.result.fixture).toEqual(plain.fixture)
    expect(withTrace.result.cards).toEqual(plain.cards)
    expect(withTrace.result.injuries).toEqual(plain.injuries)
    expect(withTrace.trace).toBeDefined()
    // 整场分块压缩后体积保持轻量（应远小于 450 KB）
    expect(withTrace.trace!.byteLength).toBeLessThan(450 * 1024)

    const tracePath = path.join(dir, `${job.id}.trace`)
    fs.writeFileSync(tracePath, withTrace.trace!)
    const parsed = readTraceHeader(tracePath)
    expect(parsed).not.toBeNull()
    const { header, dataStart } = parsed!
    expect(header.rev).toMatch(/^s1-/)
    expect(header.chunks.length).toBeGreaterThan(10)

    const lastCp = header.checkpoints.at(-1)!
    expect(lastCp.finished).toBe(true)
    expect(lastCp.score).toEqual(plain.record.score)
    // 瘦身检查：整场轨迹头解压 JSON 保持轻量（远小于旧版 ~3.4 MB），且战术配置去重入池
    expect(Buffer.byteLength(JSON.stringify(header))).toBeLessThan(700 * 1024)
    expect((header.tacticsPool?.length ?? 0)).toBeGreaterThanOrEqual(1)
    expect((header.tacticsPool?.length ?? 0)).toBeLessThanOrEqual(20)

    // 校验精简检查点经 buildTraceMatchState 还原后，球员静态信息、进球、评分与战术完整无损
    const fullWin = sliceTraceWindowMeta(header, header.durationSeconds, true, false)
    const rebuiltFinal = buildTraceMatchState(withTrace.result.initialState!, fullWin, header.frameCount - 1)
    expect(rebuiltFinal.score).toEqual(plain.record.score)
    expect(rebuiltFinal.teams[0].players.length).toBeGreaterThanOrEqual(7)
    for (const p of rebuiltFinal.teams[0].players) {
      expect(p.name.length).toBeGreaterThan(0)
      expect(livePlayerRating(p, 90)).toBeGreaterThanOrEqual(1)
    }

    // 校验所有分块均可独立按字节偏移读取并解码
    const lastChunkIdx = header.chunks.length - 1
    const gz0 = readTraceChunkGz(tracePath, header, dataStart, 0)
    const gzLast = readTraceChunkGz(tracePath, header, dataStart, lastChunkIdx)
    expect(gz0).not.toBeNull()
    expect(gzLast).not.toBeNull()
    const c0 = decodeTraceChunk(zlib.gunzipSync(gz0!), header.posScale)
    const cLast = decodeTraceChunk(zlib.gunzipSync(gzLast!), header.posScale)
    expect(c0.times[0]).toBeCloseTo(0, 1)
    expect(cLast.times[cLast.count - 1]).toBeCloseTo(LOGIC_MATCH_SECONDS, 0)

    // 验证窗口裁剪防剧透
    const win = sliceTraceWindowMeta(header, 120, false, false)
    expect(win.complete).toBe(false)
    expect(win.chunks.length).toBeLessThan(header.chunks.length)
    expect(win.allowedClock).toBeLessThan(220)
    expect(win.log.every((item) => item.clock <= win.allowedClock + 1)).toBe(true)
  }, 30_000)

  it('联机直播接口防剧透裁剪、支持预压缩块透传，且场边喊话重算后返回新 rev 与 409 旧块拦截', async () => {
    const dir = makeTempDir('fm-trace-e2e-')
    let clockNow = Date.UTC(2026, 10, 20, 10, 0, 0)
    const srv = createAppServer({
      dataDir: dir,
      staticDir: path.resolve('dist'),
      tickMs: 25,
      now: () => clockNow,
      matchQueue: {
        intervalMs: 0,
        compute: async (job) => {
          if (!job.home.ai || !job.away.ai) return computeMatchJobWithTrace(job)
          return {
            id: job.id,
            record: {
              id: job.id,
              seed: job.seed,
              createdAt: job.kickoffAt,
              isLeague: true,
              round: job.round,
              homeId: job.home.team.id,
              awayId: job.away.team.id,
              homeName: job.home.team.name,
              awayName: job.away.team.name,
              score: { home: 1, away: 1 },
              result: 'draw',
              stats: { home: { possession: 50, passes: 100, passesCompleted: 80, shots: 8, shotsOnTarget: 3, goals: 1, interceptions: 5, tackles: 5, fouls: 5, corners: 3, xg: 1, distance: 100, yellowCards: 0, redCards: 0 }, away: { possession: 50, passes: 100, passesCompleted: 80, shots: 8, shotsOnTarget: 3, goals: 1, interceptions: 5, tackles: 5, fouls: 5, corners: 3, xg: 1, distance: 100, yellowCards: 0, redCards: 0 } },
              playerStats: [],
              keyEvents: [],
              autoSimulated: true,
            } as never,
            fixture: { score: { home: 1, away: 1 }, matchId: job.id, scorers: [], assisters: [], autoSimulated: true },
            injuries: {},
            conditionLoss: {},
            appearances: {},
            cards: [],
          }
        },
      },
    })
    servers.push(srv)
    await new Promise<void>((resolve) => srv.server.listen(0, '127.0.0.1', resolve))
    const base = `http://127.0.0.1:${(srv.server.address() as AddressInfo).port}`

    const reg = await api<{ token: string; game: GameState }>(base, '/api/register', {
      method: 'POST',
      body: { username: 'trace_boss', password: 'password123', clubName: '轨迹联队' },
    })
    expect(reg.status).toBe(201)
    const token = reg.data.token
    const r1Kickoff = reg.data.game.world!.seasonStartedAt + 4 * 60 * 60_000

    // 赛前 20 分钟锁定并由队列算出首版轨迹
    clockNow = r1Kickoff - 20 * 60_000
    await api(base, '/api/game', { token })

    // 推进到开球后 2 分钟（约 180 逻辑秒）等待本场 ready 且带出 liveTraceRev='base'
    clockNow = r1Kickoff + 2 * 60_000
    let active: GameState['activeMatch']
    for (let i = 0; i < 160; i++) {
      const liveGame = await api<{ game: GameState }>(base, '/api/game', { token })
      if (liveGame.data.game?.activeMatch?.preplayed && liveGame.data.game.activeMatch.liveTraceRev) {
        active = liveGame.data.game.activeMatch
        break
      }
      await new Promise((r) => setTimeout(r, 40))
    }
    expect(active?.preplayed).toBe(true)
    expect(active?.liveJobId).toBeTruthy()
    expect(active?.liveTraceRev).toBe('base')
    const jobId = active!.liveJobId!

    // 拉取直播窗口元数据：应被严格截断在 ~240 逻辑秒附近，不剧透终场
    const meta1 = await api<{ rev: string; complete: boolean; totalChunks: number; chunks: { index: number }[]; allowedClock: number }>(
      base,
      `/api/match/live-trace?id=${encodeURIComponent(jobId)}`,
      { token },
    )
    expect(meta1.status).toBe(200)
    expect(meta1.data.rev).toBe('base')
    expect(meta1.data.complete).toBe(false)
    expect(meta1.data.chunks.length).toBeLessThan(meta1.data.totalChunks)

    // 尝试越界请求终场最后一块：应返回 403 防剧透
    const forbidden = await fetch(
      `${base}/api/match/live-trace-chunk?id=${encodeURIComponent(jobId)}&chunk=${meta1.data.totalChunks - 1}&rev=base`,
      { headers: { Authorization: `Bearer ${token}` } },
    )
    expect(forbidden.status).toBe(403)

    // 正常拉取第 0 块二进制轨迹：应返回 200 并可正确解码
    const okChunk = await fetch(
      `${base}/api/match/live-trace-chunk?id=${encodeURIComponent(jobId)}&chunk=0&rev=base`,
      { headers: { Authorization: `Bearer ${token}` } },
    )
    expect(okChunk.status).toBe(200)
    const decoded0 = decodeTraceChunk(new Uint8Array(await okChunk.arrayBuffer()))
    expect(decoded0.count).toBeGreaterThan(0)
    expect(decoded0.times[0]).toBeCloseTo(0, 1)

    // 发起场边喊话 -> 触发服务端高优先重算
    const shoutRes = await api<{ ok: boolean; scheduled?: boolean }>(base, '/api/match/action', {
      method: 'POST',
      token,
      body: { action: 'match_shout', kind: 'encourage' },
    })
    expect(shoutRes.status).toBe(200)
    expect(shoutRes.data.ok).toBe(true)

    // 等待队列重算落盘并刷新 liveTraceRev
    let newRev: string | undefined
    for (let i = 0; i < 160; i++) {
      const afterShoutGame = await api<{ game: GameState }>(base, '/api/game', { token })
      const rev = afterShoutGame.data.game?.activeMatch?.liveTraceRev
      if (rev && rev !== 'base') {
        newRev = rev
        break
      }
      await new Promise((r) => setTimeout(r, 40))
    }
    expect(newRev).toBeTruthy()
    expect(newRev).toMatch(/^s1-/)

    // 用旧 rev=base 拉块应返回 409 并告知新 rev
    const staleChunk = await api<{ rev?: string }>(
      base,
      `/api/match/live-trace-chunk?id=${encodeURIComponent(jobId)}&chunk=0&rev=base`,
      { token },
    )
    expect(staleChunk.status).toBe(409)
    expect(staleChunk.data.rev).toBe(newRev)

    // 推进到终场公布后：live-trace 返回完整轨迹，最终检查点比分必须与战报完全一致
    clockNow = r1Kickoff + LEAGUE_REALTIME_MS + 5_000
    let record: GameState['matchHistory'][number] | undefined
    for (let i = 0; i < 80; i++) {
      const finishedGame = await api<{ game: GameState }>(base, '/api/game', { token })
      record = finishedGame.data.game?.matchHistory.find((item) => item.id === jobId)
      if (record) break
      await new Promise((r) => setTimeout(r, 40))
    }
    expect(record).toBeDefined()

    const fullMeta = await api<{ rev: string; complete: boolean; checkpoints: { score: { home: number; away: number }; finished: boolean }[] }>(
      base,
      `/api/match/live-trace?id=${encodeURIComponent(jobId)}&full=1`,
      { token },
    )
    expect(fullMeta.status).toBe(200)
    expect(fullMeta.data.rev).toBe(newRev)
    expect(fullMeta.data.complete).toBe(true)
    const finalCp = fullMeta.data.checkpoints.at(-1)!
    expect(finalCp.finished).toBe(true)
    expect(finalCp.score).toEqual(record!.score)
  }, 45_000)

  it('前端球场播放服务端轨迹流时不启动本地物理引擎，喊话换版热切换且 404 时平滑降级', async () => {
    const rafQueue: Array<(now: number) => void> = []
    const store = new Map<string, string>()
    const fakeCanvas = { id: 'pitch', width: 1200, height: 768, clientWidth: 900, getContext: () => null } as unknown as HTMLCanvasElement
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k), clear: () => store.clear() },
    })
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: {
        localStorage: globalThis.localStorage,
        location: { search: '', hash: '', origin: 'http://localhost' },
        addEventListener() {},
        matchMedia: () => ({ matches: false }),
        requestAnimationFrame: (cb: (now: number) => void) => { rafQueue.push(cb); return rafQueue.length },
        cancelAnimationFrame: () => { rafQueue.length = 0 },
      },
    })
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      value: {
        documentElement: { dataset: {} },
        getElementById: () => fakeCanvas,
        querySelector: () => null,
        querySelectorAll: () => [],
        addEventListener() {},
        createElement: () => ({ style: {}, classList: { add() {} }, getContext: () => null }),
      },
    })

    const { game, ui } = await import('../src/ui/state.ts')
    const actions = await import('../src/game/actions.ts')
    const pitch = await import('../src/ui/pes-pitch.ts')

    let refreshes = 0
    pitch.setPesViewHooks({ refresh() { refreshes++ }, finished() {}, save() {} })
    pitch.resetPesView()

    for (const key of Object.keys(game)) delete (game as unknown as Record<string, unknown>)[key]
    Object.assign(game, createInitialGame(88))
    expect(actions.startSingleChallenge(game, game.aiTeams[0].id).ok).toBe(true)
    const active = game.activeMatch!
    const initSnapshot = structuredClone(active.engineState)
    const baseEngine = PesEngine.restore(initSnapshot as never)
    const recordedV1 = recordPesTrace(baseEngine, 'base')
    const shoutEngine = PesEngine.restore(initSnapshot as never)
    shoutEngine.scheduleShouts([{ id: 'sh-live-1', side: 'home', kind: 'fire_up', atClock: 60 }])
    const recordedV2 = recordPesTrace(shoutEngine, 's1-abcd1234')

    // 人为改写 V2 轨迹检查点比分，验证前端严格采用服务端权威轨迹而非本地引擎
    const syntheticScore = { home: 7, away: 6 }
    for (const cp of recordedV2.header.checkpoints) cp.score = { ...syntheticScore }

    let activeVersion: 'v1' | 'v2' | 'missing' = 'v1'
    pitch.setPesTraceLoaderForTest({
      async fetchMeta() {
        if (activeVersion === 'missing') {
          const err = new Error('not found') as Error & { status?: number }
          err.status = 404
          throw err
        }
        const src = activeVersion === 'v1' ? recordedV1.header : recordedV2.header
        return {
          ...src,
          allowedFrame: src.frameCount - 1,
          allowedClock: src.durationSeconds,
          totalChunks: src.chunks.length,
          complete: true,
          recomputing: false,
        }
      },
      async fetchChunk(_id, chunkIndex, rev) {
        const src = activeVersion === 'v1' ? recordedV1 : recordedV2
        if (rev && rev !== src.header.rev) return { status: 'stale', rev: src.header.rev }
        return { status: 'ok', bytes: src.rawChunks[chunkIndex], rev: src.header.rev }
      },
    })

    const duration = active.context.durationSeconds ?? LOGIC_MATCH_SECONDS
    active.preplayed = true
    active.liveJobId = `q-${'a'.repeat(64)}`
    active.liveTraceRev = 'base'
    active.startedAt = Date.now() - Math.round((300 / duration) * LEAGUE_REALTIME_MS)
    ui.screen = 'match'
    ui.matchEngine = actions.restoreActiveEngine(game)

    pitch.drawPesPitch(fakeCanvas, ui.matchEngine as PesEngine, { home: '#d33', away: '#39f' })
    // 等待异步 meta + chunk 微任务完成
    await new Promise((resolve) => setTimeout(resolve, 20))
    const step1 = rafQueue.shift()
    if (step1) step1(1000)

    expect(pitch.pesTraceStatus().active).toBe(true)
    expect(pitch.pesTraceStatus().rev).toBe('base')
    // 关键断言：服务端轨迹流生效时不创建本地 PesEngine 副本
    expect(pitch.pesDisplayEngine()).toBeNull()
    expect(pitch.pesMotionSnapshot().length).toBeGreaterThanOrEqual(20)

    // 验证 sampleInterpolatedFrame 在中间帧可用
    const v1Chunks = new Map([[0, decodeTraceChunk(recordedV1.rawChunks[0])]])
    const roster = new Map(recordedV1.header.roster.map((p) => [p.pid, p]))
    const sample = sampleInterpolatedFrame(v1Chunks, {
      ...recordedV1.header,
      allowedFrame: recordedV1.header.frameCount - 1,
      allowedClock: recordedV1.header.durationSeconds,
      totalChunks: recordedV1.header.chunks.length,
      complete: true,
      recomputing: false,
    }, roster, 12.5)
    expect(sample).not.toBeNull()
    expect(sample!.players.length).toBe(22)

    // 模拟喊话后服务端产出新 rev：前端无缝热切换到 v2 并立即反映服务端权威比分
    activeVersion = 'v2'
    active.liveTraceRev = 's1-abcd1234'
    const step2 = rafQueue.shift()
    if (step2) step2(1100)
    await new Promise((resolve) => setTimeout(resolve, 20))
    const step3 = rafQueue.shift()
    if (step3) step3(1200)

    expect(pitch.pesTraceStatus().rev).toBe('s1-abcd1234')
    expect(pitch.pesViewEngine(ui.matchEngine!).state.score).toEqual(syntheticScore)
    expect(findCheckpointForFrame(recordedV2.header.checkpoints, pitch.pesTraceStatus().frame)?.score).toEqual(syntheticScore)
    expect(refreshes).toBeGreaterThan(0)

    // 模拟旧任务无 .trace 文件返回 404：自动平滑降级到本地 PesEngine
    pitch.resetPesView()
    activeVersion = 'missing'
    active.liveTraceRev = 'legacy-missing'
    pitch.drawPesPitch(fakeCanvas, ui.matchEngine as PesEngine, { home: '#d33', away: '#39f' })
    await new Promise((resolve) => setTimeout(resolve, 20))
    const step4 = rafQueue.shift()
    if (step4) step4(1300)
    expect(pitch.pesTraceStatus().active).toBe(false)
    expect(pitch.pesDisplayEngine()).not.toBeNull()

    pitch.setPesTraceLoaderForTest(null)
    pitch.resetPesView()
  }, 30_000)
})
