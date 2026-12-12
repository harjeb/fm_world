import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createAppServer, type AppServer } from '../server/app.ts'
import type { agentView } from '../server/agent.ts'
import { computeMatchJob, computeMatchJobWithTrace, matchJobId } from '../server/match-job.ts'
import { readTraceChunkGz, readTraceHeader, sliceTraceWindowMeta } from '../server/match-trace-store.ts'
import { createInitialGame } from '../src/game/state.ts'
import { PesEngine } from '../src/game/pes/engine.ts'
import { decodeTraceChunk, findCheckpointForClock, findCheckpointForFrame, recordPesTrace, sampleInterpolatedFrame, buildTraceMatchState, type TraceWindowMeta } from '../src/game/pes/trace.ts'
import { livePlayerRating } from '../src/game/match/shouts.ts'
import { displayClock, LEAGUE_REALTIME_MS, LOGIC_MATCH_SECONDS } from '../src/game/match/time.ts'
import type { Fixture, GameState, MatchRecord, ScheduledMatchShout, SeasonTableRow } from '../src/game/types.ts'
import { seasonRoundKickoff } from '../src/game/season-cups.ts'
import { readStoredWorldState } from './account-storage-helpers.ts'
import { fastMatchResult, withJobStore } from './queued-server-helpers.ts'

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

  it('双人联赛并发喊话、权威直播状态和终场积分榜一致', async () => {
    const dir = makeTempDir('fm-trace-e2e-')
    let now = Date.UTC(2026, 10, 20, 9)
    let release!: () => void
    const recomputing = new Promise<void>((resolve) => { release = resolve })
    const srv = createAppServer({
      dataDir: dir, staticDir: path.resolve('dist'), tickMs: 25, now: () => now,
      memoryPressure: () => false,
      matchQueue: {
        intervalMs: 0,
        compute: async (job) => {
          if (job.home.ai && job.away.ai) return fastMatchResult(job)
          if (job.liveShouts?.length === 1) await recomputing
          const home = structuredClone(job.home)
          home.team.lineup.autoShout = false
          home.autoSubs = {
            timed: [{ atMinute: 8, outId: home.team.lineup.starters[1].playerId, inId: home.team.lineup.bench[0] }],
            onInjury: false,
            staminaBelow: null,
          }
          const away = structuredClone(job.away)
          away.team.lineup.autoShout = false
          // 固定一次由引擎实际执行的自动喊话，排期数据库中只有用户提交的喊话。
          return computeMatchJobWithTrace({
            ...job, home, away,
            liveShouts: [...(job.liveShouts ?? []), { id: 'auto', side: 'home', kind: 'focus', atClock: 455, auto: true }],
          })
        },
      },
    })
    servers.push(srv)
    // 测试里 compute 在主进程同步执行整场 PES 仿真（可能超过默认 5s keepAliveTimeout），放宽超时避免连接池复用时 ECONNRESET。
    srv.server.keepAliveTimeout = 60_000
    srv.server.headersTimeout = 65_000
    await new Promise<void>((resolve, reject) => {
      srv.server.once('error', reject)
      srv.server.listen(0, '127.0.0.1', resolve)
    })
    const base = `http://127.0.0.1:${(srv.server.address() as AddressInfo).port}`
    const register = async (username: string, clubId: string) => {
      const res = await api<{ token: string }>(base, '/api/register', {
        method: 'POST', body: { username, password: 'password123', clubId },
      })
      expect(res.status).toBe(201)
      return res.data.token
    }
    const club = 'd2n_05'
    const first = await register('trace_first', club)
    const division = readStoredWorldState(dir).divisions.find((item) => item.clubIds?.includes(club))!
    const fixture = division.fixtures.find((item) => item.round === 1 && [item.homeId, item.awayId].includes(club))!
    const second = await register('trace_second', fixture.homeId === club ? fixture.awayId : fixture.homeId)
    const [homeToken, awayToken] = fixture.homeId === club ? [first, second] : [second, first]
    const agent = await api<{ token: string }>(base, '/api/agent/token', { method: 'POST', token: homeToken, body: {} })
    expect(agent.status).toBe(200)
    const getMatch = async () => {
      const res = await api<{ result: NonNullable<ReturnType<typeof agentView>['activeMatch']> }>(base, '/api/agent/action', {
        method: 'POST', token: agent.data.token, body: { action: 'get_match' },
      })
      expect(res.status).toBe(200)
      return res.data.result
    }
    const getGame = async (token: string) => {
      const res = await api<{ game: GameState }>(base, '/api/game', { token })
      expect(res.status).toBe(200)
      return res.data.game
    }
    const shout = (token: string, fields: { kind?: string; clientRequestId?: string; targetPlayerId?: string } = {}) =>
      api<{ shout: ScheduledMatchShout; liveShouts: ScheduledMatchShout[]; error?: string }>(base, '/api/match/action', {
        method: 'POST', token, body: { action: 'match_shout', kind: 'encourage', ...fields },
      })
    const wait = <T,>(check: () => Promise<T>) => vi.waitFor(check, { timeout: 15_000, interval: 50 })
    const kickoff = seasonRoundKickoff(division, 1)
    expect(kickoff - now).toBeGreaterThan(30 * 60_000)
    now = kickoff - 20 * 60_000
    await getGame(homeToken)
    await srv.runMatchQueue()
    now = kickoff + 16_666 // ceil(24.999) + 5 = 30
    const active = await wait(async () => {
      const live = (await getGame(homeToken)).activeMatch
      expect(live?.liveTraceRev).toBeTruthy()
      return live!
    })
    const jobId = active.liveJobId!
    const initialRev = active.liveTraceRev!
    expect((await getGame(awayToken)).activeMatch).toMatchObject({ liveJobId: jobId, liveTraceRev: initialRev, context: { homeAway: 'away' } })
    const initial = await getMatch()
    expect(initial.shouts.history).toEqual([])

    const traceUrl = `/api/match/live-trace?id=${jobId}`
    const chunkUrl = `/api/match/live-trace-chunk?id=${jobId}`
    const meta = await api<TraceWindowMeta>(base, traceUrl, { token: homeToken })
    expect(meta).toMatchObject({ status: 200, data: { rev: initialRev, complete: false } })
    expect(meta.data.chunks.length).toBeLessThan(meta.data.totalChunks)
    expect((await api(base, `${chunkUrl}&chunk=${meta.data.totalChunks - 1}&rev=${initialRev}`, { token: homeToken })).status).toBe(403)
    const chunk = await fetch(`${base}${chunkUrl}&chunk=0&rev=${initialRev}`, { headers: { Authorization: `Bearer ${homeToken}` } })
    expect(chunk.status).toBe(200)
    expect(decodeTraceChunk(new Uint8Array(await chunk.arrayBuffer())).times[0]).toBeCloseTo(0, 1)
    // 最后一个已解锁分片的 meta 截断帧必须与 /api/match/live-trace-chunk 实际下发帧数对齐，防止前端每帧重复拉取。
    const tailMeta = meta.data.chunks.at(-1)!
    const tailRes = await fetch(`${base}${chunkUrl}&chunk=${tailMeta.index}&rev=${initialRev}`, { headers: { Authorization: `Bearer ${homeToken}` } })
    expect(tailRes.status).toBe(200)
    const tailDecoded = decodeTraceChunk(new Uint8Array(await tailRes.arrayBuffer()), meta.data.posScale)
    expect(tailDecoded.count).toBeGreaterThanOrEqual(tailMeta.endFrame - tailMeta.startFrame + 1)

    const bench = await shout(homeToken, { targetPlayerId: initial.availableBench[0].sourceId })
    expect(bench).toMatchObject({ status: 400, data: { error: expect.stringContaining('替补席') } })
    const stream = new AbortController()
    const signal = AbortSignal.any([stream.signal, AbortSignal.timeout(35_000)])
    async function watchUpdates(token: string) {
      const res = await fetch(`${base}/api/events?delta=1&slim=1&lazyCup=1`, {
        headers: { Authorization: `Bearer ${token}` }, signal,
      })
      expect(res.status).toBe(200)
      return async () => {
        const reader = res.body!.getReader()
        const decoder = new TextDecoder()
        let pending = ''
        for (;;) {
          const { value, done } = await reader.read()
          if (done) throw new Error('SSE ended before live trace update')
          pending += decoder.decode(value, { stream: true })
          const events = pending.split('\n\n')
          pending = events.pop()!
          for (const event of events) {
            const data = event.split('\n').find((line) => line.startsWith('data: '))
            if (!data) continue
            const payload = JSON.parse(data.slice(6)) as { patch?: Partial<GameState>; game?: GameState }
            const match = payload.patch?.activeMatch ?? payload.game?.activeMatch
            if (match?.liveTraceRev?.startsWith('s3-') && match.liveShouts?.length === 2) return match
          }
        }
      }
    }

    let newRev: string | undefined
    try {
      const watchers = await Promise.all([watchUpdates(homeToken), watchUpdates(awayToken)])
      const [homeShout, awayShout] = await Promise.all([
        shout(homeToken, { clientRequestId: 'same-click' }),
        shout(awayToken, { clientRequestId: 'same-click', kind: 'fire_up' }),
      ]).finally(release)
      expect(homeShout).toMatchObject({ status: 200, data: { shout: { side: 'home', atClock: 30 } } })
      expect(awayShout).toMatchObject({ status: 200, data: { shout: { side: 'away', atClock: 30 } } })
      const retry = await shout(homeToken, { clientRequestId: 'same-click' })
      expect(retry).toMatchObject({ status: 200, data: { shout: homeShout.data.shout } })
      expect(retry.data.liveShouts).toHaveLength(2)
      expect((await shout(homeToken)).data.error).toContain('冷却中')
      const [home, away] = await Promise.all(watchers.map((watch) => watch()))
      newRev = home.liveTraceRev
      expect(away.liveTraceRev).toBe(newRev)
      expect(home.liveShouts).toEqual(away.liveShouts)
    } finally {
      stream.abort()
    }
    const stale = await api(base, `${chunkUrl}&chunk=0&rev=${initialRev}`, { token: awayToken })
    expect(stale).toMatchObject({ status: 409, data: { rev: newRev } })

    now = kickoff + 96_666 // ceil(144.999) + 5 = 150
    const lineup = withJobStore(dir, (store) => store.load(jobId, 'input').home.team.lineup)
    const out = lineup.starters[1].playerId
    const incoming = lineup.bench[0]
    expect(await shout(homeToken, { targetPlayerId: out })).toMatchObject({ status: 400, data: { error: expect.stringContaining('已被换下') } })
    const beforeSecond = await getMatch()
    expect(beforeSecond.onPitch.some((p) => p.sourceId === incoming)).toBe(true)
    expect(beforeSecond.bench.find((p) => p.sourceId === out)).toMatchObject({ cameOff: true, onPitch: false })
    expect(beforeSecond.availableBench.some((p) => p.sourceId === out)).toBe(false)
    const boundary = await shout(homeToken, { targetPlayerId: incoming })
    expect(boundary).toMatchObject({ status: 200, data: { shout: { atClock: 150 } } })
    const pending = await getMatch()
    expect(pending.shouts.used).toBe(2)
    expect(pending.shouts.history.map((item) => item.clock)).toEqual([30])
    const boundaryRev = await wait(async () => {
      const rev = (await getGame(homeToken)).activeMatch?.liveTraceRev
      expect(rev).toMatch(/^s4-/)
      return rev!
    })

    const header = readTraceHeader(path.join(dir, 'match-jobs', `${jobId}.trace`))!.header
    const setClock = (clock: number) => { now = kickoff + Math.ceil(clock * LEAGUE_REALTIME_MS / LOGIC_MATCH_SECONDS) }
    setClock(155)
    const afterBoundary = await getMatch()
    expect(afterBoundary.shouts.history.map((item) => item.clock)).toEqual([30, 150])
    expect(afterBoundary.shouts.used).toBe(2)
    expect(afterBoundary.onPitch.find((p) => p.sourceId === incoming)?.mood?.kind).toBe('encourage')
    setClock(500)
    const checkpoint = findCheckpointForClock(header.checkpoints, 500)!
    const live = await getMatch()
    expect(live).toMatchObject({ score: checkpoint.score, half: 2, finished: false, stats: { player: checkpoint.stats.home } })
    expect(live.snapshot.score).toEqual(live.score)
    expect(live.stats.player.passes).toBeGreaterThan(initial.stats.player.passes)
    expect(live.onPitch.some((p) => p.stamina < 100)).toBe(true)
    expect(live.shouts.history.map((item) => item.clock)).toEqual([30, 150, 455])
    expect(live.shouts.history.at(-1)).toMatchObject({ auto: true, kind: 'focus' })
    expect(live.shouts).toMatchObject({ used: 3, canShout: false })
    expect(live.commentary).toHaveLength(checkpoint.commentaryCount)
    expect(live.recentLog.at(-1)?.seq).toBe(header.log[checkpoint.logCount - 1]?.seq)
    expect([...live.commentary, ...live.recentLog].every((entry) => entry.clock <= displayClock(500, LOGIC_MATCH_SECONDS))).toBe(true)
    expect(live.commentary.some((entry) => entry.type === 'full')).toBe(false)
    expect(await shout(homeToken)).toMatchObject({ status: 400, data: { error: expect.stringContaining('冷却中') } })
    const scored = header.checkpoints.find((cp) => cp.clock >= 500 && !cp.finished && cp.score.home + cp.score.away > 0)!
    expect(scored).toBeDefined()
    setClock(scored.clock)
    expect((await getMatch()).score).toEqual(scored.score)

    now = kickoff + LEAGUE_REALTIME_MS + 5_000
    const published = await wait(async () => {
      const games = await Promise.all([getGame(homeToken), getGame(awayToken)])
      const records = games.map((game) => game.matchHistory.find((item) => item.id === jobId))
      expect(records.every(Boolean)).toBe(true)
      return records
    })
    const records = await Promise.all([homeToken, awayToken].map((token) => api<{ record: MatchRecord }>(base, `/api/match/record?id=${jobId}`, { token })))
    const final = await api<TraceWindowMeta>(base, traceUrl, { token: homeToken })
    expect(final.data).toMatchObject({ rev: boundaryRev, complete: true })
    const score = final.data.checkpoints.at(-1)!.score
    expect(final.data.checkpoints.at(-1)?.finished).toBe(true)
    for (const [i, record] of records.entries()) {
      expect(record.status).toBe(200)
      expect(record.data.record.score).toEqual(score)
      expect(published[i]?.score).toEqual(score)
      expect(record.data.record.commentary?.filter((entry) => entry.type === 'shout').map(({ clock, team }) => [clock, team]))
        .toEqual([[30, 'away'], [30, 'home'], [150, 'home'], [455, 'home']])
    }
    type WorldResponse = { divisions: { id: string; table: SeasonTableRow[]; fixtures: Fixture[] }[] }
    const tables = await Promise.all([homeToken, awayToken].map((token) => api<WorldResponse>(base, '/api/world/teams', { token })))
    const standings = tables.map((res) => res.data.divisions.find((item) => item.id === division.divisionId)!)
    expect(standings[0]).toEqual(standings[1])
    expect(standings[0].fixtures.find((item) => item.matchId === jobId)).toMatchObject({ played: true, score })
    for (const side of ['home', 'away'] as const) {
      const opponent = side === 'home' ? 'away' : 'home'
      const id = side === 'home' ? fixture.homeId : fixture.awayId
      expect(standings[0].table.find((row) => row.teamId === id)).toMatchObject({
        played: 1, gf: score[side], ga: score[opponent], points: score[side] > score[opponent] ? 3 : score[side] === score[opponent] ? 1 : 0,
      })
    }
  }, 90_000)

  it('前端轨迹热切换、404 降级及临时元数据或块加载故障恢复', async () => {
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
    let metaFailure = false
    let chunkFailure = false
    let metaRequests = 0
    let chunkRequests = 0
    pitch.setPesTraceLoaderForTest({
      async fetchMeta() {
        metaRequests++
        if (metaFailure) throw Object.assign(new Error('service unavailable'), { status: 503 })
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
        chunkRequests++
        if (chunkFailure) throw new TypeError('network failed')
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

    let now = 10_000
    const performanceClock = vi.spyOn(performance, 'now').mockImplementation(() => now)
    const frame = async (advance: number) => {
      now += advance
      const next = rafQueue.shift()
      expect(next).toBeDefined()
      next!(now)
      for (let i = 0; i < 6; i++) await Promise.resolve()
    }
    try {
      const missingRequests = metaRequests
      await frame(8000)
      expect(metaRequests).toBe(missingRequests)
      activeVersion = 'v2'
      active.liveTraceRev = 's1-abcd1234'
      await frame(16)
      expect(pitch.pesTraceStatus()).toMatchObject({ active: true, rev: 's1-abcd1234' })
      expect(pitch.pesDisplayEngine()).toBeNull()

      pitch.resetPesView()
      metaFailure = true
      pitch.drawPesPitch(fakeCanvas, ui.matchEngine as PesEngine, { home: '#d33', away: '#39f' })
      await frame(16)
      await frame(1200)
      await frame(2400)
      await frame(16)
      expect(pitch.pesTraceStatus().active).toBe(false)
      expect(pitch.pesDisplayEngine()).not.toBeNull()
      const failedRequests = metaRequests
      metaFailure = false
      await frame(100)
      expect(metaRequests).toBe(failedRequests)
      await frame(3600)
      expect(pitch.pesTraceStatus()).toMatchObject({ active: true, rev: 's1-abcd1234' })
      expect(pitch.pesDisplayEngine()).toBeNull()

      pitch.resetPesView()
      chunkFailure = true
      pitch.drawPesPitch(fakeCanvas, ui.matchEngine as PesEngine, { home: '#d33', away: '#39f' })
      await frame(16)
      const failedChunks = chunkRequests
      await frame(100)
      expect(chunkRequests).toBe(failedChunks)
      await frame(1200)
      await frame(2400)
      await frame(16)
      expect(pitch.pesTraceStatus().active).toBe(false)
      expect(pitch.pesDisplayEngine()).not.toBeNull()
      activeVersion = 'v1'
      active.liveTraceRev = 'base'
      chunkFailure = false
      await frame(16)
      expect(pitch.pesTraceStatus()).toMatchObject({ active: true, rev: 'base' })
      expect(pitch.pesDisplayEngine()).toBeNull()
    } finally {
      performanceClock.mockRestore()
      pitch.setPesTraceLoaderForTest(null)
      pitch.resetPesView()
    }
  }, 30_000)
})
