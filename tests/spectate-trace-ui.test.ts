import { afterEach, describe, expect, it } from 'vitest'
import { createInitialGame } from '../src/game/state.ts'
import { game, setGame, ui } from '../src/ui/state.ts'
import { onlineState } from '../src/online.ts'
import { startSingleChallenge } from '../src/game/actions.ts'
import { PesEngine } from '../src/game/pes/engine.ts'
import { decodeTraceChunk, encodeTraceChunk, recordPesTrace, TRACE_CHUNK_FRAMES, TRACE_FORMAT_VERSION, TRACE_HZ, TRACE_MAX_SLOTS, TRACE_POS_SCALE, TRACE_STRIDE, type TraceWindowMeta } from '../src/game/pes/trace.ts'
import { setLeagueClock } from '../src/game/realtime.ts'
import { drawPesPitch, pesTraceStatus, resetPesView, setPesTraceLoaderForTest, setPesViewHooks, spectateBaseEngine, spectatePlaybackSnapshot } from '../src/ui/pes-pitch.ts'
import { resetSpectateStore, setSpectateBroadcast, spectateKits, spectateStore } from '../src/ui/spectate-store.ts'
import { renderSpectate } from '../src/ui/spectate.ts'

const rafQueue: Array<(now: number) => void> = []
let restoreDom: (() => void) | null = null
const originalScreen = ui.screen
const originalOnlineStatus = onlineState.status

function installDom(): () => void {
  const fakeCanvas = { id: 'pitch', width: 1200, height: 768, clientWidth: 900, getContext: () => null } as unknown as HTMLCanvasElement
  const previous = {
    window: Object.getOwnPropertyDescriptor(globalThis, 'window'),
    document: Object.getOwnPropertyDescriptor(globalThis, 'document'),
    localStorage: Object.getOwnPropertyDescriptor(globalThis, 'localStorage'),
  }
  const storage = new Map<string, string>()
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => storage.set(k, v), removeItem: (k: string) => storage.delete(k), clear: () => storage.clear() } })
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
  return () => {
    if (previous.window) Object.defineProperty(globalThis, 'window', previous.window)
    else delete (globalThis as { window?: unknown }).window
    if (previous.document) Object.defineProperty(globalThis, 'document', previous.document)
    else delete (globalThis as { document?: unknown }).document
    if (previous.localStorage) Object.defineProperty(globalThis, 'localStorage', previous.localStorage)
    else delete (globalThis as { localStorage?: unknown }).localStorage
  }
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

afterEach(() => {
  if (typeof window !== 'undefined') resetPesView()
  resetSpectateStore()
  setPesTraceLoaderForTest(null)
  setPesViewHooks(null)
  setLeagueClock(Date.now)
  ui.screen = originalScreen
  onlineState.status = originalOnlineStatus
  rafQueue.length = 0
  restoreDom?.()
  restoreDom = null
})

describe('杯赛观战 2D 轨迹', () => {
  it('浏览器时钟已超过分片公开时刻时，从首块最后一个已下载帧开始播放', async () => {
    restoreDom = installDom()
    const kickoffAt = 1_000_000
    let serverTime = kickoffAt + 100
    setLeagueClock(() => serverTime)
    const frame = {
      time100: 0, flags: 1, owner: 0, bx: 0, by: 0, bz: 0,
      px: new Int16Array(TRACE_MAX_SLOTS),
      py: new Int16Array(TRACE_MAX_SLOTS),
      ang: new Uint8Array(TRACE_MAX_SLOTS),
      stam: new Uint8Array(TRACE_MAX_SLOTS),
    }
    const bytes = encodeTraceChunk([frame, { ...frame, time100: 10 }])
    const meta: TraceWindowMeta = {
      version: TRACE_FORMAT_VERSION, rev: 'base', durationSeconds: 900,
      hz: TRACE_HZ, stride: TRACE_STRIDE, posScale: TRACE_POS_SCALE, chunkFrames: TRACE_CHUNK_FRAMES,
      frameCount: 2, pitch: { L: 60, W: 40, HL: 30, HW: 20, CIRCLE: 6, PEN_D: 9, PEN_W: 20, GOAL_HALF: 2.5 },
      roster: [], lineupChanges: [], restarts: [], fx: [], log: [], commentary: [], shoutHistory: [[], []], checkpoints: [],
      chunks: [{ index: 0, startFrame: 0, endFrame: 1, startTime: 0, endTime: 0.1 }],
      allowedFrame: 1, allowedClock: 0.1, totalChunks: 1, complete: false, recomputing: false,
    }
    let releaseChunk!: () => void
    const pendingChunk = new Promise<void>((resolve) => { releaseChunk = resolve })
    setPesTraceLoaderForTest({
      async fetchMeta() { return meta },
      async fetchChunk() { await pendingChunk; return { status: 'ok', bytes, rev: meta.rev } },
    })
    const matchId = 'q-' + 'b'.repeat(64)
    setSpectateBroadcast({
      matchId, cupId: 'community', cupName: '社区杯', fixtureId: 'fx', round: 1, kickoffAt, startedAt: kickoffAt,
      home: { id: 'h', name: '主队', color: '#4f9dff', human: true },
      away: { id: 'a', name: '客队', color: '#ff5a5f', human: false },
      hasHuman: true, status: 'live', durationSeconds: meta.durationSeconds, traceRev: meta.rev,
    })
    spectateStore.active = true
    spectateStore.matchId = matchId
    onlineState.status = 'online'
    ui.screen = 'spectate'
    const canvas = document.getElementById('pitch') as HTMLCanvasElement
    drawPesPitch(canvas, spectateBaseEngine() as never, spectateKits())
    await flush()
    expect(pesTraceStatus().active).toBe(false)
    serverTime += 200
    releaseChunk()
    await flush()
    expect(pesTraceStatus()).toMatchObject({ active: true, frame: 1, loadedChunks: 1, rev: 'base' })
  })

  it('观战页复用服务端轨迹块，中途进入时直接接上当前进度与比分', async () => {
    restoreDom = installDom()
    try {
      const initial = createInitialGame(88)
      setGame(initial)
      expect(startSingleChallenge(game, game.aiTeams[0].id).ok).toBe(true)
      const active = game.activeMatch!
      const base = PesEngine.restore(active.engineState as never)
      const recorded = recordPesTrace(base, 'base')
      const meta: TraceWindowMeta = {
        ...recorded.header,
        allowedFrame: recorded.header.frameCount - 1,
        allowedClock: recorded.header.durationSeconds,
        totalChunks: recorded.header.chunks.length,
        complete: true,
        recomputing: false,
      }
      const metaV2: TraceWindowMeta = {
        ...recorded.header,
        rev: 's2-test',
        checkpoints: recorded.header.checkpoints.map((cp) => ({ ...cp, score: { home: 9, away: 9 }, shootout: null })),
        allowedFrame: recorded.header.frameCount - 1,
        allowedClock: recorded.header.durationSeconds,
        totalChunks: recorded.header.chunks.length,
        complete: true,
        recomputing: false,
      }
      let activeVersion: 'v1' | 'v2' = 'v1'
      let releaseV2!: () => void
      const gateV2 = new Promise<void>((resolve) => { releaseV2 = resolve })
      let chunkRequests = 0
      setPesTraceLoaderForTest({
        async fetchMeta() { return activeVersion === 'v2' ? metaV2 : meta },
        async fetchChunk(_id, index) {
          chunkRequests++
          const bytes = recorded.rawChunks[index]
          if (!bytes) throw Object.assign(new Error('missing chunk'), { status: 404 })
          if (activeVersion === 'v2') await gateV2
          return { status: 'ok', bytes, rev: activeVersion === 'v2' ? metaV2.rev : meta.rev } as const
        },
      })
      const [home, away] = recorded.state.teams
      const startedAt = Date.now() - 120_000
      setSpectateBroadcast({
        matchId: 'q-' + 'a'.repeat(64), cupId: 'community', cupName: '社区杯', fixtureId: 'fx', round: 1, stage: 'knockout',
        kickoffAt: startedAt, home: { id: home.id, name: home.name, color: home.color, human: true }, away: { id: away.id, name: away.name, color: away.color, human: true },
        hasHuman: true, status: 'live', durationSeconds: recorded.header.durationSeconds,
        startedAt, traceRev: meta.rev,
      })
      spectateStore.active = true
      spectateStore.matchId = 'q-' + 'a'.repeat(64)
      spectateStore.status = 'live'
      onlineState.status = 'online'
      ui.screen = 'spectate'
      const engine = spectateBaseEngine()
      expect(engine).not.toBeNull()
      const canvas = globalThis.document.getElementById('pitch') as HTMLCanvasElement
      let rendered = ''
      setPesViewHooks({ refresh() { rendered = renderSpectate() }, finished() {}, save() {} })
      // 拉元数据、当前块、下一块后再提交播放，模拟中途进入。
      for (let i = 0; i < 20 && !pesTraceStatus().active; i++) {
        drawPesPitch(canvas, engine as never, spectateKits())
        await flush()
      }
      const status = pesTraceStatus()
      expect(status.active).toBe(true)
      expect(status.rev).toBe('base')
      expect(status.loadedChunks).toBeGreaterThan(0)
      expect(status.score).not.toBeNull()
      expect(chunkRequests).toBeGreaterThanOrEqual(1)
      expect(decodeTraceChunk(recorded.rawChunks[0], recorded.header.posScale).count).toBeGreaterThan(0)
      // 运行几帧，画面进度继续向服务器当前时刻推进。
      const before = status.frame
      for (let i = 0; i < 3; i++) {
        const cb = rafQueue.shift()
        if (cb) cb(performance.now() + i * 16)
        await flush()
      }
      expect(pesTraceStatus().frame).toBeGreaterThanOrEqual(before)
      const v1Snapshot = spectatePlaybackSnapshot()
      expect(v1Snapshot?.rev).toBe('base')
      expect(v1Snapshot?.score).toEqual(pesTraceStatus().score)
      expect(v1Snapshot?.commentary.length).toBeLessThanOrEqual(recorded.header.commentary.length)

      // 状态增量接口先于轨迹分片拿到进球检查点：播放帧到达前进球前不得提前显示，
      // 画面推进到该帧后比分和文字直播立即更新，不需要等待分片元数据刷新。
      const eventFrame = pesTraceStatus().frame + 2
      const eventClock = eventFrame / recorded.header.hz
      spectateStore.lastStateRev = meta.rev
      spectateStore.timeline = [{
        frame: eventFrame, clock: eventClock, half: 1, finished: false,
        score: { home: 7, away: 6 }, logCount: 1, commentaryCount: 1,
      }]
      spectateStore.timelineFrame = eventFrame
      spectateStore.log = [{ seq: 1, clock: eventClock, half: 1, type: 'goal', team: 'home', text: '测试进球' } as never]
      spectateStore.commentary = [{ seq: 1, clock: eventClock, half: 1, type: 'goal', team: 'home', text: '测试进球', score: { home: 7, away: 6 } } as never]
      expect(spectatePlaybackSnapshot()?.score).toEqual(v1Snapshot?.score)
      expect(rendered).not.toContain('7 : 6')
      spectateStore.broadcast = { ...spectateStore.broadcast!, shootout: { home: 6, away: 5 } }
      expect(renderSpectate()).not.toContain('点球 6 : 5')
      // 把服务器时钟向前拨 5 秒，让播放器有足够未来帧推进到事件帧（模拟网络延迟后的正常播放）。
      spectateStore.match!.startedAt -= 1_000
      const baseNow = performance.now()
      for (let i = 0; i < 8 && pesTraceStatus().frame < eventFrame; i++) {
        const cb = rafQueue.shift()
        if (cb) cb(baseNow + (i + 1) * 100)
        await flush()
      }
      expect(pesTraceStatus().frame).toBeGreaterThanOrEqual(eventFrame)
      const eventSnapshot = spectatePlaybackSnapshot()
      expect(eventSnapshot?.score).toEqual({ home: 7, away: 6 })
      expect(eventSnapshot?.commentary.at(-1)?.text).toBe('测试进球')
      expect(rendered).toContain('7 : 6')

      // 喊话重算：新版本分片未就绪时保持旧画面/比分/解说；当前分片就绪后一次性切换。
      activeVersion = 'v2'
      spectateStore.match!.liveTraceRev = metaV2.rev
      for (let i = 0; i < 6; i++) {
        drawPesPitch(canvas, engine as never, spectateKits())
        await flush()
      }
      expect(pesTraceStatus().rev).toBe('base')
      expect(spectatePlaybackSnapshot()?.score).toEqual({ home: 7, away: 6 })
      releaseV2()
      for (let i = 0; i < 20 && pesTraceStatus().rev !== metaV2.rev; i++) {
        drawPesPitch(canvas, engine as never, spectateKits())
        await flush()
      }
      expect(pesTraceStatus().rev).toBe(metaV2.rev)
      expect(pesTraceStatus().score).toEqual({ home: 9, away: 9 })
      const v2Snapshot = spectatePlaybackSnapshot()
      expect(v2Snapshot?.rev).toBe(metaV2.rev)
      expect(v2Snapshot?.score).toEqual({ home: 9, away: 9 })
      // HTML 比分条读取的也是当前播放帧，而不是尚未切换的轮询状态。
      expect(renderSpectate()).toContain('9 : 9')
    } finally {
      // DOM 在 afterEach 里最后清理，先让画面循环停止。
      rafQueue.length = 0
    }
  }, 60_000)
})
