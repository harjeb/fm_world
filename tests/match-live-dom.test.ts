import { afterEach, describe, expect, it } from 'vitest'
import { createInitialGame } from '../src/game/state.ts'
import { restoreActiveEngine, startSingleChallenge } from '../src/game/actions.ts'
import { preserveLocalActiveMatch, renderMatch, syncMatchLiveDom } from '../src/ui/screens/match.ts'
import { renderSpectate, syncSpectateLiveDom } from '../src/ui/spectate.ts'
import { resetSpectateStore, spectateStore } from '../src/ui/spectate-store.ts'
import { game as originalGame, setGame, ui } from '../src/ui/state.ts'
import { drawPesPitch, pesTraceStatus, resetPesView, setPesTraceLoaderForTest, setPesViewHooks, spectateBaseEngine } from '../src/ui/pes-pitch.ts'
import { decodeTraceChunk, encodeTraceChunk, recordPesTrace, TRACE_MAX_SLOTS } from '../src/game/pes/trace.ts'
import { PesEngine } from '../src/game/pes/engine.ts'
import { setLeagueClock } from '../src/game/realtime.ts'
import { onlineState } from '../src/online.ts'
import { setSpectateBroadcast } from '../src/ui/spectate-store.ts'

/** 最小 DOM 替身：验证 syncMatchLiveDom / syncSpectateLiveDom 只做局部更新和增量头部插入。 */
function makeFakeNode(attrs: Record<string, string> = {}) {
  const dataset: Record<string, string> = {}
  for (const [k, v] of Object.entries(attrs)) {
    const camel = k.replace(/^data-/, '').replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase())
    dataset[camel] = v
  }
  const inserted: { pos: string; html: string }[] = []
  let inner = ''
  let text = ''
  let childCount = 0
  return {
    nodeType: 1,
    nodeName: 'DIV',
    dataset,
    inserted,
    get innerHTML() { return inner },
    set innerHTML(val: string) {
      inner = val
      childCount = (val.match(/class="event-line/g) ?? []).length
    },
    get textContent() { return text },
    set textContent(val: string) { text = val },
    get childElementCount() { return childCount },
    get lastElementChild() {
      return childCount > 0 ? { remove: () => { childCount-- } } : null
    },
    insertAdjacentHTML(pos: string, html: string) {
      inserted.push({ pos, html })
      inner = html + inner
      childCount += (html.match(/class="event-line/g) ?? []).length
    },
    firstChild: null,
    attributes: [],
    getAttribute: () => null,
    setAttribute() {},
    removeAttribute() {},
    hasAttribute: () => false,
    appendChild() {},
    replaceChild() {},
    removeChild() {},
  }
}

const originalScreen = ui.screen
const originalEngine = ui.matchEngine

afterEach(() => {
  resetPesView()
  setPesTraceLoaderForTest(null)
  setPesViewHooks(null)
  resetSpectateStore()
  setLeagueClock(Date.now)
  ui.screen = originalScreen
  ui.matchEngine = originalEngine
  onlineState.status = 'offline'
  setGame(originalGame)
})

describe('比赛页与观战页局部增量 DOM 刷新', () => {
  it('syncMatchLiveDom 仅增量头部插入新解说，并在终场切换时回退整页重绘', () => {
    const g = createInitialGame(99, '测试队')
    setGame(g)
    expect(startSingleChallenge(g, g.aiTeams[0].id).ok).toBe(true)
    const engine = restoreActiveEngine(g)!
    ui.screen = 'match'
    ui.matchEngine = engine

    // 确保初始 html 包含约定的局部锚点，且记分牌紧贴在 2D 球场正上方（位于控制栏与喊话栏之后）
    const html = renderMatch()
    expect(html).toContain('data-match-shell=')
    expect(html).toContain('data-match-score-main')
    expect(html).toContain('data-match-stats')
    expect(html).toContain('data-match-status')
    expect(html).toContain('data-match-commentary')
    expect(html.indexOf('data-match-shout-wrap')).toBeLessThan(html.indexOf('class="pitch-stage"'))
    expect(html.indexOf('class="pitch-stage"')).toBeLessThan(html.indexOf('class="scoreboard pitch-scoreboard"'))
    expect(html.indexOf('class="scoreboard pitch-scoreboard"')).toBeLessThan(html.indexOf('class="pitch-wrap"'))

    const shellKeyMatch = html.match(/data-match-shell="([^"]+)"/)
    expect(shellKeyMatch).not.toBeNull()

    const stepsNode = makeFakeNode()
    const commentaryNode = makeFakeNode({
      'data-mode': engine.state.commentary ? 'c' : 'l',
      'data-count': String((engine.state.commentary ?? engine.state.log).length),
    })
    const shell = {
      dataset: { matchShell: shellKeyMatch![1] },
      querySelector(sel: string) {
        if (sel === '[data-match-steps]') return stepsNode
        if (sel === '[data-match-commentary]') return commentaryNode
        return null
      },
    }
    const root = {
      querySelector(sel: string) { return sel === '[data-match-shell]' ? shell : null },
    } as unknown as ParentNode

    // 新增 1 条解说后调用局部同步：必须只走 insertAdjacentHTML('afterbegin', ...)
    const baseLen = engine.state.commentary!.length
    engine.state.commentary!.push({
      seq: 999,
      clock: 30,
      half: 1,
      type: 'goal',
      team: 'home',
      text: '增量插入验证进球',
      score: { home: 1, away: 0 },
    })
    expect(syncMatchLiveDom(root)).toBe(true)
    expect(commentaryNode.inserted).toHaveLength(1)
    expect(commentaryNode.inserted[0].pos).toBe('afterbegin')
    expect(commentaryNode.inserted[0].html.replace(/<[^>]+>/g, '')).toContain('增量插入验证进球')
    expect(commentaryNode.dataset.count).toBe(String(baseLen + 1))

    // 没有新增解说再次同步：零插入
    expect(syncMatchLiveDom(root)).toBe(true)
    expect(commentaryNode.inserted).toHaveLength(1)

    // 终场状态变化后 shellKey 失配：返回 false 交由整页 render() 切换按钮文案
    engine.state.finished = true
    expect(syncMatchLiveDom(root)).toBe(false)
  })

  it('syncSpectateLiveDom 仅增量插入新解说且保留最多 80 条上限', () => {
    const matchId = 'q-' + 'b'.repeat(64)
    spectateStore.active = true
    spectateStore.matchId = matchId
    spectateStore.status = 'live'
    spectateStore.broadcast = {
      matchId, cupId: 'community', cupName: '社区杯', fixtureId: 'fx', round: 1, stage: 'knockout',
      kickoffAt: Date.now() - 60_000,
      home: { id: 'h', name: '主队', color: '#4f9dff', human: true },
      away: { id: 'a', name: '客队', color: '#ff5a5f', human: false },
      hasHuman: true, status: 'live', durationSeconds: 900, startedAt: Date.now() - 60_000, traceRev: 'base',
      score: { home: 0, away: 0 }, clock: 60,
    }
    spectateStore.commentary = Array.from({ length: 80 }, (_, idx) => ({
      seq: idx + 1, clock: idx + 1, half: 1 as const, type: 'pass' as const, team: 'home' as const,
      text: `解说 ${idx + 1}`, score: { home: 0, away: 0 },
    }))
    ui.screen = 'spectate'

    const html = renderSpectate()
    expect(html.indexOf('class="spectate-live-meta"')).toBeLessThan(html.indexOf('class="pitch-stage"'))
    expect(html.indexOf('class="pitch-stage"')).toBeLessThan(html.indexOf('class="scoreboard pitch-scoreboard spectate-scoreboard"'))
    expect(html.indexOf('class="scoreboard pitch-scoreboard spectate-scoreboard"')).toBeLessThan(html.indexOf('class="pitch-wrap spectate-pitch-wrap"'))
    const shellKey = html.match(/data-spectate-shell="([^"]+)"/)![1]
    const commentaryNode = makeFakeNode({ 'data-mode': 'c', 'data-total': '80' })
    commentaryNode.innerHTML = Array.from({ length: 80 }, () => '<div class="event-line"></div>').join('')
    const asideNode = makeFakeNode()
    const shell = {
      dataset: { spectateShell: shellKey },
      querySelector(sel: string) {
        if (sel === '[data-spectate-commentary]') return commentaryNode
        if (sel === '[data-spectate-commentary-aside]') return asideNode
        return null
      },
    }
    const root = {
      querySelector(sel: string) { return sel === '[data-spectate-shell]' ? shell : null },
    } as unknown as ParentNode

    spectateStore.commentary.push({
      seq: 81, clock: 81, half: 1, type: 'goal', team: 'home', text: '观战第81条绝杀', score: { home: 1, away: 0 },
    })
    expect(syncSpectateLiveDom(root)).toBe(true)
    expect(commentaryNode.inserted).toHaveLength(1)
    expect(commentaryNode.inserted[0].pos).toBe('afterbegin')
    expect(commentaryNode.inserted[0].html.replace(/<[^>]+>/g, '')).toContain('观战第81条绝杀')
    expect(commentaryNode.childElementCount).toBe(80)
    expect(asideNode.textContent).toBe('已释放 81 条')
  })

  it('轨迹缓冲充裕（allowedClock 领先 >=14 模拟秒）时，即使位于最后一个已解锁分片也不会高频重拉 live-trace 元数据', async () => {
    const rafQueue: ((now: number) => void)[] = []
    const fakeCanvas = { id: 'pitch', width: 1200, height: 768, clientWidth: 900, getContext: () => null } as unknown as HTMLCanvasElement
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: {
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

    const g = createInitialGame(77, '缓冲测试队')
    setGame(g)
    expect(startSingleChallenge(g, g.aiTeams[0].id).ok).toBe(true)
    const active = g.activeMatch!
    const baseEngine = PesEngine.restore(structuredClone(active.engineState) as never)
    const recorded = recordPesTrace(baseEngine, 'base')
    const firstChunk = recorded.header.chunks[0]
    active.preplayed = true
    active.liveJobId = 'q-' + 'c'.repeat(64)
    active.liveTraceRev = 'base'
    active.startedAt = Date.now() - 4_000 // 当前时钟约 6 模拟秒，远落后于 allowedClock = 28
    ui.screen = 'match'
    ui.matchEngine = restoreActiveEngine(g)
    onlineState.status = 'online'

    let metaCalls = 0
    setPesViewHooks({ refresh() {}, finished() {}, save() {} })
    setPesTraceLoaderForTest({
      async fetchMeta() {
        metaCalls++
        return {
          ...recorded.header,
          chunks: [firstChunk], // 故意只解锁 1 块（needChunk === chunks.length - 1）
          totalChunks: recorded.header.chunks.length,
          allowedClock: Math.min(firstChunk.endTime, 28),
          allowedFrame: firstChunk.endFrame,
          complete: false,
          recomputing: false,
        }
      },
      async fetchChunk(_id, idx) {
        return { status: 'ok', bytes: recorded.rawChunks[idx], rev: 'base' } as const
      },
    })

    drawPesPitch(fakeCanvas, ui.matchEngine as PesEngine, { home: '#d33', away: '#39f' })
    await new Promise((r) => setTimeout(r, 20))
    expect(metaCalls).toBe(1)

    // 推进多个 1 秒间隔帧：由于缓冲还有 ~22 秒（>=14），不应重复拉取 live-trace 元数据
    let t = performance.now() + 2500
    for (let i = 0; i < 4; i++) {
      const cb = rafQueue.shift()
      if (cb) cb(t)
      t += 2500
      await new Promise((r) => setTimeout(r, 10))
    }
    expect(metaCalls).toBe(1)
  })

  it('preserveLocalActiveMatch 防止后台 SSE 旧快照把播放中的挑战赛倒回 0:00，同时允许另一设备推进或终场覆盖', () => {
    const g = createInitialGame(123, '不倒带队')
    expect(startSingleChallenge(g, g.aiTeams[0].id).ok).toBe(true)
    const staleRemote = structuredClone(g)
    const localEngine = restoreActiveEngine(g)!
    localEngine.advanceTo(34) // 约 5:06 显示时钟
    expect(localEngine.state.clock).toBeGreaterThan(30)

    // 1. 服务端推送 clock=0 的旧快照：必须保留本地进度与运行中的引擎
    const r1 = preserveLocalActiveMatch(g.activeMatch, staleRemote, localEngine)
    expect(r1.keepEngine).toBe(true)
    expect((staleRemote.activeMatch!.engineState as { clock: number }).clock).toBeGreaterThan(30)

    // 2. 若另一设备已经踢得更靠后（clock=120）：允许采用远端更靠后的进度
    const furtherRemote = structuredClone(g)
    const furtherEngine = restoreActiveEngine(furtherRemote)!
    furtherEngine.advanceTo(120)
    furtherRemote.activeMatch!.engineState = furtherEngine.serialize()
    const r2 = preserveLocalActiveMatch(g.activeMatch, furtherRemote, localEngine)
    expect(r2.keepEngine).toBe(false)
    expect((furtherRemote.activeMatch!.engineState as { clock: number }).clock).toBeGreaterThan(100)

    // 3. 若另一设备已结束比赛（activeMatch=undefined）：不得强行保留旧比赛
    const finishedRemote = structuredClone(g)
    finishedRemote.activeMatch = undefined
    const r3 = preserveLocalActiveMatch(g.activeMatch, finishedRemote, localEngine)
    expect(r3.keepEngine).toBe(false)
    expect(finishedRemote.activeMatch).toBeUndefined()

    // 4. 联机预模拟直播（preplayed）：保留引擎实例且保留远端最新 liveTraceRev
    const liveLocal = structuredClone(g)
    liveLocal.activeMatch!.preplayed = true
    liveLocal.activeMatch!.liveTraceRev = 'base'
    const liveRemote = structuredClone(liveLocal)
    liveRemote.activeMatch!.liveTraceRev = 's1-newrev'
    const r4 = preserveLocalActiveMatch(liveLocal.activeMatch, liveRemote, localEngine)
    expect(r4.keepEngine).toBe(true)
    expect(liveRemote.activeMatch!.liveTraceRev).toBe('s1-newrev')
  })

  it('截断分片在冷却期内不会被 60fps 重复狂刷，且观战具备 5 秒缓冲而本队直播保持 0 延迟', async () => {
    const rafQueue: ((now: number) => void)[] = []
    const fakeCanvas = { id: 'pitch', width: 1200, height: 768, clientWidth: 900, getContext: () => null } as unknown as HTMLCanvasElement
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: {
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

    const g = createInitialGame(88, '防卡顿队')
    setGame(g)
    expect(startSingleChallenge(g, g.aiTeams[0].id).ok).toBe(true)
    const active = g.activeMatch!
    const baseEngine = PesEngine.restore(structuredClone(active.engineState) as never)
    const recorded = recordPesTrace(baseEngine, 'base')
    const decoded1 = decodeTraceChunk(recorded.rawChunks[1], recorded.header.posScale)
    // 故意构造一个比 meta.chunks[1].endFrame 更短的截断前缀（仅 40 帧），模拟边界截断
    const partialFrames = Array.from({ length: Math.min(40, decoded1.count) }, (_, i) => {
      const px = new Int16Array(TRACE_MAX_SLOTS)
      const py = new Int16Array(TRACE_MAX_SLOTS)
      const ang = new Uint8Array(TRACE_MAX_SLOTS)
      const stam = new Uint8Array(TRACE_MAX_SLOTS)
      for (let s = 0; s < TRACE_MAX_SLOTS; s++) {
        px[s] = Math.round(decoded1.px[i * TRACE_MAX_SLOTS + s] * recorded.header.posScale)
        py[s] = Math.round(decoded1.py[i * TRACE_MAX_SLOTS + s] * recorded.header.posScale)
        ang[s] = 0
        stam[s] = Math.round(decoded1.stam[i * TRACE_MAX_SLOTS + s] * 100)
      }
      return {
        time100: Math.round(decoded1.times[i] * 100),
        flags: decoded1.flags[i],
        owner: decoded1.owner[i] + 1,
        bx: Math.round(decoded1.ballX[i] * recorded.header.posScale),
        by: Math.round(decoded1.ballY[i] * recorded.header.posScale),
        bz: Math.round(decoded1.ballZ[i] * recorded.header.posScale),
        px, py, ang, stam,
      }
    })
    const partialChunk1 = encodeTraceChunk(partialFrames)

    const kickoffAt = 5_000_000
    let fakeNow = kickoffAt + 6_000 // 开球后 6 现实秒 = 9 逻辑秒（在 chunk 0，预取 chunk 1）
    setLeagueClock(() => fakeNow)
    active.preplayed = true
    active.liveJobId = 'q-' + 'd'.repeat(64)
    active.liveTraceRev = 'base'
    active.startedAt = kickoffAt
    ui.screen = 'match'
    ui.matchEngine = restoreActiveEngine(g)
    onlineState.status = 'online'

    const chunkCalls = new Map<number, number>()
    setPesViewHooks({ refresh() {}, finished() {}, save() {} })
    setPesTraceLoaderForTest({
      async fetchMeta() {
        return {
          ...recorded.header,
          chunks: recorded.header.chunks.slice(0, 2),
          totalChunks: recorded.header.chunks.length,
          allowedClock: recorded.header.chunks[1].endTime,
          allowedFrame: recorded.header.chunks[1].endFrame,
          complete: false,
          recomputing: false,
        }
      },
      async fetchChunk(_id, idx) {
        chunkCalls.set(idx, (chunkCalls.get(idx) ?? 0) + 1)
        return { status: 'ok', bytes: idx === 1 ? partialChunk1 : recorded.rawChunks[idx], rev: 'base' } as const
      },
    })

    drawPesPitch(fakeCanvas, ui.matchEngine as PesEngine, { home: '#d33', away: '#39f' })
    await new Promise((r) => setTimeout(r, 20))
    const basePerf = performance.now()
    // 连续跑 10 帧（间隔 16ms，在 1500ms 冷却期内）：chunk 1 绝不可被 60fps 死循环重复拉取
    for (let i = 0; i < 10; i++) {
      const cb = rafQueue.shift()
      if (cb) cb(basePerf + (i + 1) * 16)
      await new Promise((r) => setTimeout(r, 5))
    }
    expect(chunkCalls.get(1)).toBe(1)

    // 本队直播保持 0 延迟（约 9 逻辑秒 -> frame ~90），且时钟轻微倒跳 400ms 不倒退
    const ownFrameBefore = pesTraceStatus().frame
    expect(ownFrameBefore).toBeGreaterThanOrEqual(75)
    fakeNow -= 400
    const cbBack = rafQueue.shift()
    if (cbBack) cbBack(basePerf + 220)
    await new Promise((r) => setTimeout(r, 5))
    expect(pesTraceStatus().frame).toBeGreaterThanOrEqual(ownFrameBefore)

    // 切到观战页（开球后 60 秒 -> 满 5 秒缓冲，播放时刻滞后 5 现实秒 ≈ 7.5 逻辑秒）
    resetPesView()
    fakeNow = kickoffAt + 60_000
    const [home, away] = recorded.state.teams
    setSpectateBroadcast({
      matchId: 'q-' + 'e'.repeat(64), cupId: 'community', cupName: '社区杯', fixtureId: 'fx', round: 1,
      kickoffAt, startedAt: kickoffAt,
      home: { id: home.id, name: home.name, color: home.color, human: true },
      away: { id: away.id, name: away.name, color: away.color, human: false },
      hasHuman: true, status: 'live', durationSeconds: recorded.header.durationSeconds, traceRev: 'base',
    })
    spectateStore.active = true
    spectateStore.matchId = 'q-' + 'e'.repeat(64)
    spectateStore.status = 'live'
    ui.screen = 'spectate'
    setPesTraceLoaderForTest({
      async fetchMeta() {
        return {
          ...recorded.header,
          allowedClock: 90,
          allowedFrame: recorded.header.frameCount - 1,
          totalChunks: recorded.header.chunks.length,
          complete: false,
          recomputing: false,
        }
      },
      async fetchChunk(_id, idx) {
        return { status: 'ok', bytes: recorded.rawChunks[idx], rev: 'base' } as const
      },
    })
    drawPesPitch(fakeCanvas, spectateBaseEngine() as never, { home: '#d33', away: '#39f' })
    await new Promise((r) => setTimeout(r, 30))
    const spectateStatus = pesTraceStatus()
    expect(spectateStatus.active).toBe(true)
    // 60 现实秒对应 90 逻辑秒；滞后 5 现实秒后播放帧对应逻辑时钟应精准落在 82.5 秒附近（绝不提前到 90 秒）
    const cIdx = Math.floor(spectateStatus.frame / recorded.header.chunkFrames)
    const decoded = decodeTraceChunk(recorded.rawChunks[cIdx], recorded.header.posScale)
    const frameTime = decoded.times[spectateStatus.frame - cIdx * recorded.header.chunkFrames]
    expect(frameTime).toBeLessThanOrEqual(83)
    expect(frameTime).toBeGreaterThanOrEqual(81.5)
  })
})
