import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { gunzipSync } from 'node:zlib'
import type { AddressInfo } from 'node:net'
import { createAppServer, type AppServer } from '../server/app.ts'
import { computeMatchJob, computeMatchJobWithTrace, seasonCupJobId, type MatchJob, type MatchJobResult } from '../server/match-job.ts'
import { readTraceChunkGz, readTraceHeader } from '../server/match-trace-store.ts'
import { buildOwnerlessTeams, computeWorldTable, createOwnerlessWorld } from '../src/game/world.ts'
import { kickoffAtForRound, seasonRoundKickoff } from '../src/game/calendar.ts'
import type { GameState, SeasonState } from '../src/game/types.ts'
import { LEAGUE_REALTIME_MS, LOGIC_MATCH_SECONDS } from '../src/game/match/time.ts'
import type { SpectateListResponse, SpectateStateResponse } from '../src/game/spectate.ts'
import { decodeTraceChunk, type TraceWindowMeta } from '../src/game/pes/trace.ts'
import { readStoredWorldState } from './account-storage-helpers.ts'
import { fastMatchResult, withJobStore } from './queued-server-helpers.ts'

const dirs: string[] = []
const servers: AppServer[] = []
afterEach(async () => {
  while (servers.length) await servers.pop()!.close()
  while (dirs.length) fs.rmSync(dirs.pop()!, { recursive: true, force: true })
})

type CupFixtureSpec = { id: string; cupId: 'community' | 'champions'; homeId: string; awayId: string; stage: 'group' | 'knockout'; round: number; kickoffAt: number }
type AppFixture = { cupAt: number; league: SeasonState; cupIds: string[]; fixtures: CupFixtureSpec[]; pureAi: CupFixtureSpec }

function makeWorld(seed: number, start: number, cupAt: number) {
  const { world, freeStars, reserveStars } = createOwnerlessWorld(seed, start)
  const division = world.divisions.find((item) => item.divisionId === 'd2-north')!
  const ids = division.clubIds!.slice(0, 6)
  for (const item of world.divisions) {
    for (const fixture of item.fixtures) {
      // 只结算杯赛之前的联赛轮次，避免更早未赛轮次挡住杯赛锁阵，也避免误触发季后赛规划。
      if (seasonRoundKickoff(item, fixture.round) < cupAt) { fixture.played = true; fixture.score = { home: 1, away: 0 } }
    }
    item.table = computeWorldTable(item.clubIds ?? [], item.fixtures, new Map(world.clubs.map((club) => [club.id, club.name])))
  }
  world.seasonCupMode = 1
  const fixtures: CupFixtureSpec[] = [
    { id: 'g-hh', cupId: 'community', homeId: ids[0], awayId: ids[1], stage: 'group', round: 1, kickoffAt: cupAt },
    { id: 'g-ha', cupId: 'community', homeId: ids[2], awayId: ids[3], stage: 'group', round: 1, kickoffAt: cupAt },
    { id: 'g-aa', cupId: 'community', homeId: ids[4], awayId: ids[5], stage: 'group', round: 1, kickoffAt: cupAt },
    { id: 'final-hh', cupId: 'champions', homeId: ids[0], awayId: ids[1], stage: 'knockout', round: 1, kickoffAt: cupAt },
  ]
  const cup = (id: 'community' | 'champions', name: string, fixture: CupFixtureSpec) => ({
    id, name, entrants: [fixture.homeId, fixture.awayId], dates: [cupAt],
    rounds: [{ round: 1, kickoffAt: cupAt, ...(fixture.stage === 'group' ? { stage: 'group' as const } : {}), byes: [], fixtures: [{
      id: fixture.id, cupId: id, round: 1, ...(fixture.stage === 'group' ? { stage: 'group' as const } : {}),
      homeId: fixture.homeId, awayId: fixture.awayId, kickoffAt: cupAt, played: false,
    }] }],
  })
  world.seasonCups = {
    version: 1, seasonIndex: world.seasonIndex, qualificationRound: 6, createdAt: cupAt - 24 * 3600_000, delayedLeagueRounds: [],
    cups: [
      cup('community', '社区杯', fixtures[0]),
      cup('champions', '冠军杯', fixtures[3]),
      // 保持核心杯赛齐全，避免服务器重新规划并覆盖测试签表。
      { id: 'league', name: '联盟杯', entrants: [], dates: [], rounds: [] },
      { id: 'cross', name: '星联杯', entrants: [], dates: [], rounds: [] },
    ],
  }
  // community 同组另外两场（人机、纯 AI）用独立 round 对象，避免和主 fixture 共用数组引用。
  world.seasonCups.cups[0].rounds[0].fixtures.push(
    { id: fixtures[1].id, cupId: 'community', round: 1, stage: 'group', homeId: fixtures[1].homeId, awayId: fixtures[1].awayId, kickoffAt: cupAt, played: false },
    { id: fixtures[2].id, cupId: 'community', round: 1, stage: 'group', homeId: fixtures[2].homeId, awayId: fixtures[2].awayId, kickoffAt: cupAt, played: false },
  )
  return { world, freeStars, reserveStars, ids, division, fixtures, pureAi: fixtures[2] }
}

async function writeWorld(dir: string, seed: number, start: number, cupAt: number) {
  const made = makeWorld(seed, start, cupAt)
  fs.writeFileSync(path.join(dir, 'world.json'), JSON.stringify({ seed, startedAt: start, owners: {}, world: made.world, teams: buildOwnerlessTeams(made.world, seed), freeStars: made.freeStars, reserveStars: made.reserveStars }))
  return made
}

async function api<T = Record<string, unknown>>(base: string, pathname: string, options: { method?: string; token?: string; body?: unknown } = {}) {
  const headers: Record<string, string> = {}
  if (options.token) headers.Authorization = `Bearer ${options.token}`
  if (options.body !== undefined) headers['Content-Type'] = 'application/json'
  const res = await fetch(`${base}${pathname}`, { method: options.method ?? 'GET', headers, ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}) })
  const data = await res.json().catch(() => ({})) as T
  return { status: res.status, data }
}

function sseReader(res: Response) {
  const reader = res.body!.getReader()
  const decoder = new TextDecoder()
  const events: Array<Record<string, unknown>> = []
  const waiters: Array<{ predicate: (value: Record<string, unknown>) => boolean; resolve: (value: Record<string, unknown>) => void }> = []
  let buffer = ''
  let done = false
  void (async () => {
    try {
      for (;;) {
        const { value, done: end } = await reader.read()
        if (end) break
        buffer += decoder.decode(value, { stream: true })
        const chunks = buffer.split('\n\n')
        buffer = chunks.pop() ?? ''
        for (const chunk of chunks) {
          const line = chunk.split('\n').find((item) => item.startsWith('data: '))
          if (!line) continue
          try {
            const parsed = JSON.parse(line.slice(6)) as Record<string, unknown>
            events.push(parsed)
            for (const waiter of [...waiters]) {
              if (waiter.predicate(parsed)) { waiters.splice(waiters.indexOf(waiter), 1); waiter.resolve(parsed) }
            }
          } catch { /* ignore malformed heartbeat */ }
        }
      }
    } catch { /* 测试主动断开 SSE */ }
    done = true
  })()
  return {
    events,
    get done() { return done },
    waitFor(predicate: (value: Record<string, unknown>) => boolean, timeoutMs = 8_000): Promise<Record<string, unknown>> {
      const found = events.find(predicate)
      if (found) return Promise.resolve(found)
      return new Promise((resolve, reject) => {
        const waiter = { predicate, resolve }
        waiters.push(waiter)
        setTimeout(() => {
          const index = waiters.indexOf(waiter)
          if (index >= 0) { waiters.splice(index, 1); reject(new Error('等待 SSE 事件超时')) }
        }, timeoutMs).unref?.()
      })
    },
    cancel() { void reader.cancel().catch(() => {}) },
  }
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

describe('杯赛直播观战与弹幕', () => {
  it('真人/人机场次开放观战，纯 AI 无入口且接口拒绝；比分与轨迹按服务器时间释放', async () => {
    const seed = 515151, start = Date.UTC(2026, 10, 9, 12), cupAt = Date.UTC(2026, 10, 11, 12)
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-spectate-'))
    dirs.push(dir)
    const made = await writeWorld(dir, seed, start, cupAt)
    let now = cupAt - 31 * 60_000
    const srv = createAppServer({
      dataDir: dir, tickMs: 0, now: () => now, seasonCups: true,
      matchQueue: { intervalMs: 0, compute: async (job: MatchJob): Promise<MatchJobResult | { result: MatchJobResult; trace?: Buffer | Uint8Array }> => {
        if (job.home.ai && job.away.ai) return fastMatchResult(job)
        // g-hh 固定种子 19：首个进球在第 40.3 秒，用于证明 20 秒内不会提前收到；决赛固定踢到点球。
        if (job.competition?.cupId === 'community' && job.competition.fixtureId === 'g-hh') return computeMatchJobWithTrace({ ...job, seed: 19 })
        if (job.competition?.cupId !== 'champions') return computeMatchJobWithTrace(job)
        // 合并场地物理后固定种子的赛果会变；仍选一场真实踢到点球的决赛，不手写赛果。
        for (let seed = 1; seed <= 24; seed++) {
          const trial = { ...job, seed }
          if (!computeMatchJob(trial).record.shootout) continue
          return computeMatchJobWithTrace(trial)
        }
        throw new Error('决赛没有找到踢到点球的种子')
      } },
    })
    servers.push(srv)
    // 测试里的同步 PES 仿真可能超过默认 keep-alive，放宽超时避免连接池复用 ECONNRESET。
    srv.server.keepAliveTimeout = 60_000
    srv.server.headersTimeout = 65_000
    await new Promise<void>((resolve) => srv.server.listen(0, '127.0.0.1', resolve))
    const base = `http://127.0.0.1:${(srv.server.address() as AddressInfo).port}`
    const register = async (username: string, clubId: string) => {
      const reg = await api<{ token: string }>(base, '/api/register', { method: 'POST', body: { username, password: 'secret123', clubId } })
      expect(reg.status).toBe(201)
      return reg.data.token
    }
    const h1 = await register('spect_h1', made.ids[0])
    const h2 = await register('spect_h2', made.ids[1])
    const h3 = await register('spect_h3', made.ids[2])
    // 注册完成后再进入锁阵窗口，保证任务快照里是真人教练而不是开局 AI。
    now = cupAt - 29 * 60_000
    for (let i = 0; i < 20; i++) await srv.runMatchQueue()

    const pureAiId = seasonCupJobId(readStoredWorldState(dir).seasonIndex, 'community', made.pureAi.id)
    // 赛前：签表只看到有真人参与的场次；纯 AI 的 ID 直接请求也被拒绝。
    now = cupAt - 10 * 60_000
    const before = await api<SpectateListResponse>(base, '/api/spectate/list', { token: h3 })
    expect(before.status).toBe(200)
    expect(before.data.broadcasts.filter((item) => item.cupId === 'community' || item.cupId === 'champions')).toHaveLength(3)
    expect(before.data.broadcasts.some((item) => item.fixtureId === made.pureAi.id)).toBe(false)
    expect(before.data.broadcasts.every((item) => item.status === 'scheduled')).toBe(true)
    expect(before.data.broadcasts.every((item) => !('seed' in item))).toBe(true)
    expect((await api(base, `/api/spectate/info?id=${pureAiId}`, { token: h3 })).status).toBe(403)
    const humanMatchId = seasonCupJobId(readStoredWorldState(dir).seasonIndex, 'community', 'g-hh')
    expect((await api(base, `/api/match/live-trace?id=${humanMatchId}`, { token: h3 })).status).toBe(425)
    expect((await api(base, `/api/spectate/danmaku`, { method: 'POST', token: h3, body: { matchId: humanMatchId, text: '赛前能发吗' } })).status).toBe(425)

    // 开球后，两个非参赛观众看到完全一致的版本、比分和进度。
    now = cupAt
    const listLive = await api<SpectateListResponse>(base, '/api/spectate/list', { token: h3 })
    const live = listLive.data.broadcasts.find((item) => item.fixtureId === 'g-hh')!
    expect(live.status).toBe('live')
    expect(live.hasHuman).toBe(true)
    const info = await api<{ broadcast: typeof live }>(base, `/api/spectate/info?id=${humanMatchId}`, { token: h3 })
    expect(info.data.broadcast.traceRev).toBeTruthy()
    expect('seed' in info.data.broadcast).toBe(false)
    // 非参赛账号也能观看真人对 AI；锁阵快照明确标记 AI 一方。
    const humanAiMatchId = seasonCupJobId(readStoredWorldState(dir).seasonIndex, 'community', 'g-ha')
    const humanAiState = await api<SpectateStateResponse>(base, `/api/spectate/state?id=${humanAiMatchId}`, { token: h1 })
    expect(humanAiState.status).toBe(200)
    expect(humanAiState.data.broadcast.hasHuman).toBe(true)
    expect(humanAiState.data.broadcast.away.human).toBe(false)
    const stateOne = await api<SpectateStateResponse>(base, `/api/spectate/state?id=${humanMatchId}`, { token: h1 })
    const stateTwo = await api<SpectateStateResponse>(base, `/api/spectate/state?id=${humanMatchId}`, { token: h2 })
    expect(stateOne.status).toBe(200)
    expect(stateOne.data.score).toEqual(stateTwo.data.score)
    expect(stateOne.data.clock).toBe(stateTwo.data.clock)
    expect(stateOne.data.traceRev).toBe(stateTwo.data.traceRev)
    const meta = await api<TraceWindowMeta>(base, `/api/match/live-trace?id=${humanMatchId}`, { token: h3 })
    expect(meta.status).toBe(200)
    expect(meta.data.rev).toBe(stateOne.data.traceRev)
    expect(meta.data.chunks.length).toBeGreaterThan(0)
    const lastChunk = (meta.data.chunks.at(-1)?.index ?? 0) + 1
    expect((await api(base, `/api/match/live-trace-chunk?id=${humanMatchId}&chunk=${lastChunk}&rev=${meta.data.rev}`, { token: h3 })).status).toBe(403)

    // 提前剧透：第 20 逻辑秒只能拿到 20 秒前的比分/事件，不能看到第 40.3 秒的首个进球；
    // 二进制帧、checkpoint、log 和 commentary 必须使用同一个服务器时间边界。
    const setLogicClock = (clock: number) => { now = cupAt + Math.ceil(clock * LEAGUE_REALTIME_MS / LOGIC_MATCH_SECONDS) }
    setLogicClock(20)
    const spoilerState = await api<SpectateStateResponse>(base, `/api/spectate/state?id=${humanMatchId}`, { token: h3 })
    expect(spoilerState.data.clock).toBeLessThanOrEqual(20.1)
    expect(spoilerState.data.score).toEqual({ home: 0, away: 0 })
    expect(spoilerState.data.broadcast.score).toEqual({ home: 0, away: 0 })
    expect(spoilerState.data.log.filter((entry) => entry.type === 'goal')).toHaveLength(0)
    expect(spoilerState.data.commentary.filter((entry) => entry.type === 'goal')).toHaveLength(0)
    const spoilerMeta = await api<TraceWindowMeta>(base, `/api/match/live-trace?id=${humanMatchId}&spectate=1`, { token: h3 })
    expect(spoilerMeta.data.allowedClock).toBeLessThanOrEqual(20.1)
    expect(spoilerMeta.data.checkpoints.every((cp) => cp.clock <= 20.01)).toBe(true)
    expect(spoilerMeta.data.log.filter((entry) => entry.type === 'goal')).toHaveLength(0)
    expect(spoilerMeta.data.commentary.filter((entry) => entry.type === 'goal')).toHaveLength(0)
    expect(spoilerMeta.data.lineupChanges.every((change) => change.frame <= spoilerMeta.data.allowedFrame)).toBe(true)
    const appearedPids = new Set(spoilerMeta.data.lineupChanges.flatMap((change) => change.slots).filter((pid) => pid >= 0))
    expect(spoilerMeta.data.roster.every((player) => appearedPids.has(player.pid))).toBe(true)
    // 跨越 20 秒边界的最后一个已公开分片必须被服务端截断，解码后的最晚帧不得超过公开时刻。
    const partialMeta = spoilerMeta.data.chunks.at(-1)!
    const partialChunk = await fetch(`${base}/api/match/live-trace-chunk?id=${humanMatchId}&chunk=${partialMeta.index}&rev=${spoilerMeta.data.rev}&spectate=1`, { headers: { Authorization: `Bearer ${h3}` } })
    expect(partialChunk.status).toBe(200)
    const decodedPartial = decodeTraceChunk(new Uint8Array(await partialChunk.arrayBuffer()), spoilerMeta.data.posScale)
    expect(Math.max(...Array.from(decodedPartial.times))).toBeLessThanOrEqual(spoilerMeta.data.allowedClock + 0.001)
    expect(decodedPartial.count).toBe(partialMeta.endFrame - partialMeta.startFrame + 1)
    expect(partialMeta.endFrame).toBe(spoilerMeta.data.allowedFrame)
    const tracePath = path.join(dir, 'match-jobs', `${humanMatchId}.trace`)
    const { header, dataStart } = readTraceHeader(tracePath)!
    const original = readTraceChunkGz(tracePath, header, dataStart, partialMeta.index)!
    const decodedOriginal = decodeTraceChunk(gunzipSync(original), header.posScale)
    expect(decodedPartial.count).toBeLessThan(decodedOriginal.count)
    expect(decodedPartial.owner).toEqual(decodedOriginal.owner.slice(0, decodedPartial.count))
    const nextChunkIndex = partialMeta.index + 1
    expect((await api(base, `/api/match/live-trace-chunk?id=${humanMatchId}&chunk=${nextChunkIndex}&rev=${spoilerMeta.data.rev}&spectate=1`, { token: h3 })).status).toBe(403)
    expect('seed' in spoilerState.data.broadcast).toBe(false)
    setLogicClock(45)
    const spoilerTimelineFrame = spoilerState.data.timeline.at(-1)?.frame ?? 0
    const afterFirstGoal = await api<SpectateStateResponse>(base, `/api/spectate/state?id=${humanMatchId}&sinceFrame=${spoilerTimelineFrame}`, { token: h3 })
    expect(afterFirstGoal.data.clock).toBeGreaterThan(36)
    expect(afterFirstGoal.data.score.home + afterFirstGoal.data.score.away).toBeGreaterThan(0)
    expect(afterFirstGoal.data.log.some((entry) => entry.type === 'goal')).toBe(true)
    expect(afterFirstGoal.data.commentary.some((entry) => entry.type === 'goal')).toBe(true)
    // 事件/比分检查点通过状态接口按帧号增量下发，不依赖轨迹分片再次刷新。
    expect(afterFirstGoal.data.timeline.length).toBeGreaterThan(0)
    expect(afterFirstGoal.data.timeline.every((checkpoint) => checkpoint.frame > spoilerTimelineFrame)).toBe(true)
    expect(afterFirstGoal.data.timeline.some((checkpoint) => checkpoint.clock <= 45.1 && checkpoint.score.home + checkpoint.score.away > 0)).toBe(true)

    // 中途加入：游标从 0 拉全量后，下一次只收到新增解说。
    now = cupAt + 180_000
    const mid = await api<SpectateStateResponse>(base, `/api/spectate/state?id=${humanMatchId}`, { token: h3 })
    expect(mid.data.commentaryIndex).toBeGreaterThanOrEqual(0)
    const incremental = await api<SpectateStateResponse>(base, `/api/spectate/state?id=${humanMatchId}&sinceRev=${mid.data.traceRev}&sinceLog=${mid.data.logIndex}&sinceCommentary=${mid.data.commentaryIndex}`, { token: h3 })
    expect(incremental.data.reset).toBe(false)
    expect(incremental.data.log.length).toBeGreaterThanOrEqual(0)

    // 教练喊话触发重算：同一场所有观众切换到新轨迹版本，旧版本分片返回 409。
    const oldRev = stateOne.data.traceRev!
    const shouted = await api(base, '/api/match/action', { method: 'POST', token: h1, body: { action: 'match_shout', kind: 'encourage', clientRequestId: 'spectate-shout' } })
    expect(shouted.status).toBe(200)
    for (let i = 0; i < 20; i++) await srv.runMatchQueue()
    const afterShout = await api<SpectateStateResponse>(base, `/api/spectate/state?id=${humanMatchId}`, { token: h3 })
    expect(afterShout.data.traceRev).not.toBe(oldRev)
    expect(afterShout.data.broadcast.traceRev).toBe(afterShout.data.traceRev)
    expect((await api(base, `/api/match/live-trace-chunk?id=${humanMatchId}&chunk=0&rev=${oldRev}`, { token: h3 })).status).toBe(409)

    // 决赛（加时 + 点球）：常规时间结束仍可继续观看，终场前不提前释放点球结果。
    const finalMatchId = seasonCupJobId(readStoredWorldState(dir).seasonIndex, 'champions', 'final-hh')
    const finalRecord = withJobStore(dir, (store) => store.load(finalMatchId, 'result').record)
    const kicks = finalRecord.keyEvents.filter((entry) => entry.shootoutKick)
    expect(kicks.length).toBeGreaterThan(1)
    now = cupAt + 610_000
    const extra = await api<SpectateStateResponse>(base, `/api/spectate/state?id=${finalMatchId}`, { token: h3 })
    expect(extra.status).toBe(200)
    expect(extra.data.broadcast.status).toBe('live')
    expect(extra.data.broadcast.extendedLive).toBe(true)
    expect(extra.data.clock).toBeGreaterThan(900)
    expect(extra.data.phase).toBe('extra')
    expect(extra.data.shootout).toBeUndefined()
    // 点球逐球释放：第一脚主罚前不能看到任何点球结果，第一脚之后只能看到这一脚。
    setLogicClock(kicks[0].clock - 1)
    const beforeFirstKick = await api<SpectateStateResponse>(base, `/api/spectate/state?id=${finalMatchId}`, { token: h3 })
    expect(['extra', 'shootout']).toContain(beforeFirstKick.data.phase)
    expect(beforeFirstKick.data.log.filter((entry) => entry.shootoutKick)).toHaveLength(0)
    expect(beforeFirstKick.data.commentary.filter((entry) => entry.type === 'penalty' && entry.shootoutScore !== undefined)).toHaveLength(0)
    setLogicClock(kicks[0].clock + 2)
    const afterFirstKick = await api<SpectateStateResponse>(base, `/api/spectate/state?id=${finalMatchId}`, { token: h3 })
    expect(afterFirstKick.data.log.filter((entry) => entry.shootoutKick)).toHaveLength(1)
    expect(afterFirstKick.data.log.find((entry) => entry.shootoutKick)?.shootoutKick).toEqual(kicks[0].shootoutKick)
    now = cupAt + 840_000
    for (let i = 0; i < 5; i++) await srv.runMatchQueue()

    // 终场：两场画面最后一帧的比分/点球都与官方赛果一致。
    const finalState = await api<SpectateStateResponse>(base, `/api/spectate/state?id=${humanMatchId}`, { token: h3 })
    expect(finalState.data.broadcast.status).toBe('finished')
    expect(finalState.data.finished).toBe(true)
    const fixture = readStoredWorldState(dir).seasonCups!.cups.find((cup) => cup.id === 'community')!.rounds[0].fixtures.find((item) => item.id === 'g-hh')!
    expect(fixture.played).toBe(true)
    expect(finalState.data.score).toEqual(fixture.score)
    expect((await api(base, `/api/spectate/danmaku`, { method: 'POST', token: h3, body: { matchId: humanMatchId, text: '终场后' } })).status).toBe(409)
    const finalCupState = await api<SpectateStateResponse>(base, `/api/spectate/state?id=${finalMatchId}`, { token: h3 })
    expect(finalCupState.data.broadcast.status).toBe('finished')
    expect(finalCupState.data.finished).toBe(true)
    expect(finalCupState.data.shootout).toBeDefined()
    const finalFixture = readStoredWorldState(dir).seasonCups!.cups.find((cup) => cup.id === 'champions')!.rounds[0].fixtures[0]
    expect(finalFixture.played).toBe(true)
    expect(finalCupState.data.score).toEqual(finalFixture.score)
    expect(finalCupState.data.shootout).toMatchObject({ home: finalFixture.shootout!.home, away: finalFixture.shootout!.away, finished: true })
    expect(finalCupState.data.log.filter((entry) => entry.shootoutKick)).toHaveLength(kicks.length)
  }, 120_000)

  it('同场弹幕共享、跨场隔离、发送限频且离场取消订阅', async () => {
    const seed = 515151, start = Date.UTC(2026, 10, 9, 12), cupAt = Date.UTC(2026, 10, 11, 12)
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-spectate-danmu-'))
    dirs.push(dir)
    const made = await writeWorld(dir, seed, start, cupAt)
    let now = cupAt - 31 * 60_000
    const srv = createAppServer({
      dataDir: dir, tickMs: 0, now: () => now, seasonCups: true,
      matchQueue: { intervalMs: 0, compute: async (job: MatchJob) => (job.home.ai && job.away.ai ? fastMatchResult(job) : computeMatchJobWithTrace(job)) },
    })
    servers.push(srv)
    // 测试里的同步 PES 仿真可能超过默认 keep-alive，放宽超时避免连接池复用 ECONNRESET。
    srv.server.keepAliveTimeout = 60_000
    srv.server.headersTimeout = 65_000
    await new Promise<void>((resolve) => srv.server.listen(0, '127.0.0.1', resolve))
    const base = `http://127.0.0.1:${(srv.server.address() as AddressInfo).port}`
    const register = async (username: string, clubId: string) => {
      const reg = await api<{ token: string }>(base, '/api/register', { method: 'POST', body: { username, password: 'secret123', clubId } })
      return reg.data.token
    }
    const h1 = await register('danmu_h1', made.ids[0])
    const h2 = await register('danmu_h2', made.ids[1])
    const h3 = await register('danmu_h3', made.ids[2])
    now = cupAt - 29 * 60_000
    for (let i = 0; i < 20; i++) await srv.runMatchQueue()
    now = cupAt
    const matchA = seasonCupJobId(readStoredWorldState(dir).seasonIndex, 'community', 'g-hh')
    const matchB = seasonCupJobId(readStoredWorldState(dir).seasonIndex, 'community', 'g-ha')

    const open = async (token: string, client: string, spectate?: string) => {
      const controller = new AbortController()
      const res = await fetch(`${base}/api/events?token=${encodeURIComponent(token)}&client=${client}&delta=1&slim=1&lazyCup=1${spectate ? `&spectate=${spectate}` : ''}`, { signal: controller.signal })
      expect(res.status).toBe(200)
      return { controller, reader: sseReader(res) }
    }
    const a1 = await open(h3, 'a1'), a2 = await open(h3, 'a2'), b1 = await open(h3, 'b1')
    // 两个连接订阅同一场；第三个连接只订阅另一场。
    await api(base, '/api/spectate/subscribe', { method: 'POST', token: h3, body: { matchId: matchA, client: 'a1' } })
    await api(base, '/api/spectate/subscribe', { method: 'POST', token: h3, body: { matchId: matchA, client: 'a2' } })
    await api(base, '/api/spectate/subscribe', { method: 'POST', token: h3, body: { matchId: matchB, client: 'b1' } })
    const first = await api<{ message: { id: string; text: string } }>(base, '/api/spectate/danmaku', { method: 'POST', token: h3, body: { matchId: matchA, text: '这球漂亮' } })
    expect(first.status).toBe(200)
    expect(first.data.message.text).toBe('这球漂亮')
    const seen1 = await a1.reader.waitFor((event) => event.type === 'spectate-danmaku' && (event.message as { id?: string })?.id === first.data.message.id)
    expect(seen1.type).toBe('spectate-danmaku')
    await a2.reader.waitFor((event) => event.type === 'spectate-danmaku' && (event.message as { id?: string })?.id === first.data.message.id)
    // 跨场隔离：B 场连接不应收到 A 场弹幕。
    await sleep(250)
    expect(b1.reader.events.some((event) => event.type === 'spectate-danmaku')).toBe(false)
    const second = await api(base, '/api/spectate/danmaku', { method: 'POST', token: h3, body: { matchId: matchA, text: '连发' } })
    expect(second.status).toBe(429)
    expect((await api(base, '/api/spectate/danmaku', { method: 'POST', token: h3, body: { matchId: matchA, text: '超'.repeat(61) } })).status).toBe(400)

    // 离场取消订阅：a2 取消后不再收到后续消息，a1 仍能收到。
    await api(base, '/api/spectate/unsubscribe', { method: 'POST', token: h3, body: { matchId: matchA, client: 'a2' } })
    await sleep(1_700)
    now += 2_000
    const third = await api<{ message: { id: string } }>(base, '/api/spectate/danmaku', { method: 'POST', token: h3, body: { matchId: matchA, text: '还在看吗' } })
    expect(third.status).toBe(200)
    await a1.reader.waitFor((event) => event.type === 'spectate-danmaku' && (event.message as { id?: string })?.id === third.data.message.id)
    await sleep(250)
    expect(a2.reader.events.some((event) => event.type === 'spectate-danmaku' && (event.message as { id?: string })?.id === third.data.message.id)).toBe(false)

    // 另一场弹幕只到 B 场连接。
    const other = await api<{ message: { id: string } }>(base, '/api/spectate/danmaku', { method: 'POST', token: h3, body: { matchId: matchB, text: 'B 场弹幕' } })
    expect(other.status).toBe(200)
    await b1.reader.waitFor((event) => event.type === 'spectate-danmaku' && (event.message as { id?: string })?.id === other.data.message.id)
    await sleep(200)
    expect(a1.reader.events.some((event) => event.type === 'spectate-danmaku' && (event.message as { id?: string })?.id === other.data.message.id)).toBe(false)

    // 刷新/断线重连：新 SSE 连接直接带 spectate 查询参数即可恢复订阅，无需再次 POST。
    const reconnect = await open(h3, 'reconnect', matchA)
    now += 2_000
    const resumed = await api<{ message: { id: string } }>(base, '/api/spectate/danmaku', { method: 'POST', token: h3, body: { matchId: matchA, text: '重连弹幕' } })
    expect(resumed.status).toBe(200)
    await reconnect.reader.waitFor((event) => event.type === 'spectate-danmaku' && (event.message as { id?: string })?.id === resumed.data.message.id)

    // 无效场次与纯 AI 场次在订阅和发送时都被后端拒绝。
    const invalidId = `q-${'f'.repeat(64)}`
    const pureAiId = seasonCupJobId(readStoredWorldState(dir).seasonIndex, 'community', 'g-aa')
    expect((await api(base, '/api/spectate/subscribe', { method: 'POST', token: h3, body: { matchId: invalidId, client: 'bad' } })).status).toBe(404)
    expect((await api(base, '/api/spectate/danmaku', { method: 'POST', token: h3, body: { matchId: invalidId, text: '无效' } })).status).toBe(404)
    expect((await api(base, '/api/spectate/subscribe', { method: 'POST', token: h3, body: { matchId: pureAiId, client: 'ai' } })).status).toBe(403)
    expect((await api(base, '/api/spectate/danmaku', { method: 'POST', token: h3, body: { matchId: pureAiId, text: '纯 AI' } })).status).toBe(403)

    // 换场：同一条连接订阅 B 后，不再收到 A 的后续弹幕。
    const switcher = await open(h3, 'switch')
    await api(base, '/api/spectate/subscribe', { method: 'POST', token: h3, body: { matchId: matchA, client: 'switch' } })
    now += 2_000
    const beforeSwitch = await api<{ message: { id: string } }>(base, '/api/spectate/danmaku', { method: 'POST', token: h3, body: { matchId: matchA, text: '换场前 A' } })
    expect(beforeSwitch.status).toBe(200)
    await switcher.reader.waitFor((event) => event.type === 'spectate-danmaku' && (event.message as { id?: string })?.id === beforeSwitch.data.message.id)
    await api(base, '/api/spectate/subscribe', { method: 'POST', token: h3, body: { matchId: matchB, client: 'switch' } })
    now += 2_000
    const afterSwitchA = await api<{ message: { id: string } }>(base, '/api/spectate/danmaku', { method: 'POST', token: h3, body: { matchId: matchA, text: '换场后 A' } })
    const afterSwitchB = await api<{ message: { id: string } }>(base, '/api/spectate/danmaku', { method: 'POST', token: h3, body: { matchId: matchB, text: '换场后 B' } })
    expect(afterSwitchA.status).toBe(200)
    expect(afterSwitchB.status).toBe(200)
    await switcher.reader.waitFor((event) => event.type === 'spectate-danmaku' && (event.message as { id?: string })?.id === afterSwitchB.data.message.id)
    await sleep(250)
    expect(switcher.reader.events.some((event) => event.type === 'spectate-danmaku' && (event.message as { id?: string })?.id === afterSwitchA.data.message.id)).toBe(false)

    // 终场关闭实时订阅和发送权限，但重新请求状态仍可读本场历史。
    now = cupAt + 600_000 + 5_000
    for (let i = 0; i < 5; i++) await srv.runMatchQueue()
    await a1.reader.waitFor((event) => event.type === 'spectate-end' && event.matchId === matchA, 10_000)
    await reconnect.reader.waitFor((event) => event.type === 'spectate-end' && event.matchId === matchA, 10_000)
    await switcher.reader.waitFor((event) => event.type === 'spectate-end' && event.matchId === matchB, 10_000)
    expect((await api(base, '/api/spectate/danmaku', { method: 'POST', token: h3, body: { matchId: matchA, text: '终场后' } })).status).toBe(409)
    expect((await api(base, '/api/spectate/subscribe', { method: 'POST', token: h3, body: { matchId: matchA, client: 'late' } })).status).toBe(409)
    const endedA = await api<SpectateStateResponse>(base, `/api/spectate/state?id=${matchA}`, { token: h3 })
    expect(endedA.data.broadcast.status).toBe('finished')
    expect(endedA.data.danmaku.map(message => message.id)).toEqual(expect.arrayContaining([first.data.message.id, afterSwitchA.data.message.id]))
    expect(endedA.data.danmaku.some(message => message.id === afterSwitchB.data.message.id)).toBe(false)
    for (const item of [a1, a2, b1, reconnect, switcher]) { item.controller.abort(); item.reader.cancel() }
  }, 120_000)
})
