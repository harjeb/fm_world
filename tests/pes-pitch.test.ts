import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PesEngine } from '../src/game/pes/engine.ts'

/**
 * 新球场的“推进与同步”逻辑（不画图：假画布拿不到 2d 上下文，paint 直接返回）：
 * 友谊赛按速度档推进本地引擎；联赛的画面引擎追着现实时钟走、不超前，教练调整 / 分叉时重新对齐权威存档。
 * requestAnimationFrame 被换成一个队列，测试里手动给时间戳执行每一帧。
 */
type Frame = (now: number) => void
const frames: Frame[] = []
const fakeCanvas = { id: 'pitch', width: 1200, height: 768, clientWidth: 900, getContext: () => null } as unknown as HTMLCanvasElement
const kits = { home: '#d33', away: '#39f' }

function stubBrowser(): void {
  const store = new Map<string, string>()
  const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k), clear: () => store.clear() }
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage })
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      localStorage: storage,
      location: { search: '', hash: '', origin: 'http://localhost' },
      addEventListener() {},
      matchMedia: () => ({ matches: false }),
      requestAnimationFrame: (callback: Frame) => { frames.push(callback); return frames.length },
      cancelAnimationFrame: () => { frames.length = 0 },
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
}

/** 取出排队的那一帧并以给定的时间戳执行（模拟 requestAnimationFrame 回调）。 */
function runFrame(now: number): void {
  const next = frames.shift()
  expect(next, '应该有一帧在排队').toBeDefined()
  next!(now)
}

async function modules() {
  const { game, ui } = await import('../src/ui/state.ts')
  const { createInitialGame } = await import('../src/game/state.ts')
  const actions = await import('../src/game/actions.ts')
  const pitch = await import('../src/ui/pes-pitch.ts')
  const realtime = await import('../src/game/realtime.ts')
  pitch.setPesViewHooks({ refresh() {}, finished() {}, save() {} })
  pitch.resetPesView()
  frames.length = 0
  /** 换一份全新的游戏状态（Object.assign 不会删掉上一个测试留下的 activeMatch） */
  const fresh = (seed: number) => {
    for (const key of Object.keys(game)) delete (game as unknown as Record<string, unknown>)[key]
    Object.assign(game, createInitialGame(seed))
  }
  return { game, ui, actions, pitch, realtime, fresh }
}

describe('新球场：友谊赛推进', () => {
  beforeEach(stubBrowser)

  it('同一帧的主客队喊话横幅依次显示并过期', async () => {
    const { game, actions, pitch, fresh } = await modules()
    fresh(91)
    expect(actions.startSingleChallenge(game, game.aiTeams[0].id).ok).toBe(true)
    const sim = actions.restoreActiveEngine(game) as PesEngine
    const texts: string[] = []
    const ctx = new Proxy({
      fillText(text: string) { if (text.startsWith('📢')) texts.push(text) },
      measureText: (text: string) => ({ width: text.length * 10 }),
      createRadialGradient: () => ({ addColorStop() {} }),
      createLinearGradient: () => ({ addColorStop() {} }),
    }, {
      get(target, prop) { return Reflect.get(target, prop) ?? (() => {}) },
    })
    const canvas = { ...fakeCanvas, getContext: () => ctx } as unknown as HTMLCanvasElement
    pitch.resetReplayPaint(sim)
    expect(sim.shout('encourage', 'home').ok).toBe(true)
    expect(sim.shout('fire_up', 'away').ok).toBe(true)
    pitch.paintReplay(canvas, sim, kits, 1000)
    pitch.paintReplay(canvas, sim, kits, 1100)
    expect(texts).toHaveLength(2)
    expect(texts.every((text) => text.includes(`主队 ${sim.state.teams[0].name}`))).toBe(true)
    texts.length = 0
    expect(pitch.replayBannerActive(3600)).toBe(true)
    pitch.paintReplay(canvas, sim, kits, 3700)
    expect(texts).toEqual([expect.stringContaining(`客队 ${sim.state.teams[1].name}`)])
    expect(pitch.replayBannerActive(6200)).toBe(false)
  })

  it('按速度档推进本地引擎：快档每帧的物理步数是正常档的两倍；暂停时不推进、不排帧', async () => {
    const { game, ui, actions, pitch, fresh } = await modules()
    fresh(41)
    expect(actions.startSingleChallenge(game, game.aiTeams[0].id).ok).toBe(true)
    ui.screen = 'match'
    ui.matchEngine = actions.restoreActiveEngine(game)
    const engine = ui.matchEngine as PesEngine

    ui.matchPlaying = false
    pitch.drawPesPitch(fakeCanvas, engine, kits)
    expect(frames.length).toBe(0)
    expect(engine.game.match.time).toBe(0)

    const stepSpy = vi.spyOn(engine.game, 'step')
    let now = 1000
    function stepsAt(speed: number): number {
      ui.matchSpeed = speed
      ui.matchPlaying = true
      pitch.drawPesPitch(fakeCanvas, engine, kits) // 已有排队的帧就不会再排
      runFrame(now) // 定时间基准
      stepSpy.mockClear()
      for (let index = 0; index < 40; index++) {
        now += 100
        runFrame(now)
      }
      return stepSpy.mock.calls.length
    }
    const normal = stepsAt(2700) // 1.7 模拟秒 / 现实秒：每 100 ms 帧 ≈ 10.2 步
    const fast = stepsAt(1350) // 3.4 模拟秒 / 现实秒：≈ 20.4 步
    expect(normal).toBeGreaterThan(395)
    expect(normal).toBeLessThan(420)
    expect(fast / normal).toBeGreaterThan(1.95)
    expect(fast / normal).toBeLessThan(2.05)
    expect(engine.game.match.time).toBeGreaterThan(5)
    ui.matchPlaying = false
  })

  it('每隔几秒存一次档；踢完后停一会儿再通知结束，只通知一次', async () => {
    const { game, ui, actions, pitch, fresh } = await modules()
    let saves = 0
    let finished = 0
    pitch.setPesViewHooks({ refresh() {}, finished() { finished++ }, save() { saves++ } })
    fresh(42)
    expect(actions.startSingleChallenge(game, game.aiTeams[0].id).ok).toBe(true)
    ui.screen = 'match'
    ui.matchEngine = actions.restoreActiveEngine(game)
    ui.matchPlaying = true
    ui.matchSpeed = 1350
    ui.completing = false
    pitch.drawPesPitch(fakeCanvas, ui.matchEngine as PesEngine, kits)
    let now = 5000
    runFrame(now)
    for (let index = 0; index < 90; index++) {
      now += 100
      runFrame(now)
    }
    expect(saves).toBe(2)
    expect(finished).toBe(0)

    // 直接跑到终场，再给画面循环几帧：1.8 秒内不通知，之后通知一次
    ui.matchEngine!.simulate()
    runFrame(now + 100)
    runFrame(now + 1000)
    expect(finished).toBe(0)
    runFrame(now + 2200)
    expect(finished).toBe(1)
    expect(ui.matchPlaying).toBe(false)
    expect(frames.length).toBe(0)
  })
})

describe('新球场：联赛画面引擎', () => {
  beforeEach(() => {
    stubBrowser()
    vi.useFakeTimers({ toFake: ['Date'] })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  async function leagueAt(seed: number, elapsedMs: number) {
    const all = await modules()
    const { game, ui, actions, realtime, fresh } = all
    fresh(seed)
    expect(actions.startLeague(game).ok).toBe(true)
    game.activeMatch!.startedAt = 1_000_000
    /** 现实时间走到 ms 毫秒：权威存档推进到那一刻（服务器 / tickRealtimeLeague 做的事），界面重新读档 */
    const at = (ms: number) => {
      vi.setSystemTime(1_000_000 + ms)
      realtime.advanceLeagueRealtime(game, 1_000_000 + ms)
      ui.matchEngine = actions.restoreActiveEngine(game)
    }
    at(elapsedMs)
    ui.screen = 'match'
    ui.matchPlaying = false
    return { ...all, at, target: () => realtime.leagueMatchClock(game.activeMatch!) }
  }

  const timeOf = (engine: unknown) => (engine as PesEngine).game.match.time
  const eventsOf = (engine: unknown) => (engine as PesEngine).game.match.events

  it('画面引擎是权威存档的私有副本，按现实时钟推进且不超过它；比分和文字读画面引擎', async () => {
    const { ui, pitch, at, target } = await leagueAt(51, 30_000)
    const auth = ui.matchEngine as PesEngine
    pitch.drawPesPitch(fakeCanvas, auth, kits)
    const view = pitch.pesViewEngine(auth)
    expect(view).not.toBe(auth)
    expect(view.state.clock).toBe(auth.state.clock)
    expect(view.serialize()).toEqual(auth.serialize())

    // 现实又过了 20 秒：权威存档要等下一次 tick 才更新，画面引擎自己追时钟（落后超过 20 模拟秒但权威存档也没更新：不复制，加速追）
    vi.setSystemTime(1_000_000 + 50_000)
    let now = 100_000
    runFrame(now)
    for (let index = 0; index < 400 && frames.length; index++) {
      now += 50
      runFrame(now)
    }
    const shown = pitch.pesDisplayEngine()!
    expect(shown).toBe(view)
    expect(timeOf(shown)).toBeGreaterThan(auth.state.clock + 20)
    expect(timeOf(shown)).toBeLessThanOrEqual(target() + 1 / 60 + 1e-6)
    // 权威存档还停在旧时刻（没更新）：比赛页读的是它，不会出现未经确认的事件
    expect(pitch.pesViewEngine(auth)).toBe(auth)
    // 追上之后每帧只走到现实时钟，不会越过去
    for (let index = 0; index < 20; index++) {
      now += 50
      runFrame(now)
      expect(timeOf(pitch.pesDisplayEngine())).toBeLessThanOrEqual(target() + 1 / 60 + 1e-6)
    }
    // 权威存档追上之后（下一次 tick），比赛页又读回画面引擎或事件较少的那份
    at(50_000)
    const next = ui.matchEngine as PesEngine
    pitch.drawPesPitch(fakeCanvas, next, kits)
    expect(eventsOf(pitch.pesViewEngine(next)).length).toBeLessThanOrEqual(next.game.match.events.length)
  })

  it.each([1, 2] as const)('半场 %i 时钟封顶后仍播放已结算射门，不丢进球也不提前进入后续比赛', async half => {
    const { ui, pitch, target } = await leagueAt(56, 0)
    const auth = ui.matchEngine as PesEngine
    const m = auth.game.match
    m.half = half
    m.teams[0].dir = half === 1 ? 1 : -1
    m.teams[1].dir = half === 1 ? -1 : 1
    const end = m.spec.HALF * half
    m.time = end - m.spec.DT / 2
    m.phase = 'play'; m.restart = null; m.setPiece = null
    for (const p of m.players) {
      p.pos = { x: -24, y: -15 }; p.target = { ...p.pos }; p.vel = { x: 0, y: 0 }
      p.noClaim = p.stun = p.urgency = 0; p.decideT = 1e9
    }
    const shooter = m.teams[0].players[6]
    shooter.pos = { x: 22 * m.teams[0].dir, y: 0 }; shooter.target = { ...shooter.pos }
    Object.assign(m.ball, { frozen: false, owner: shooter.pid, x: shooter.pos.x, y: 0, z: 0, meta: null, lastTouch: shooter.pid })
    vi.spyOn(auth.game.settlement, 'shot').mockReturnValue({ result: 'goal', blocker: -1, xg: 0.3, hold: true, meta: {} })
    ;(m as unknown as { execShot(p: typeof shooter, press: number): void }).execShot(shooter, 0)
    auth.game.step()
    expect(m.time).toBe(end)
    expect(m.ball.meta?.result).toBe('goal')
    expect(auth.state.finished).toBe(false)
    vi.setSystemTime(1_000_000 + 300_000 * half)
    expect(target()).toBe(end)
    pitch.drawPesPitch(fakeCanvas, auth, kits)
    const view = pitch.pesDisplayEngine()!
    const x = view.game.match.ball.x
    runFrame(1000)
    runFrame(1050)
    expect(view.game.match.ball.x).not.toBe(x)
    let now = 1050
    for (let index = 0; index < 200 && view.game.match.half === half && !view.state.finished; index++) {
      now += 50
      runFrame(now)
    }
    expect(pitch.pesDisplayEngine()).toBe(view) // No equal-clock resync was needed.
    expect(view.game.match.time).toBe(end)
    expect(view.state.score.home).toBe(1)
    expect(view.game.match.events.filter(e => e.type === 'goal')).toHaveLength(1)
    expect(view.state.finished).toBe(half === 2)
    expect(view.game.match.half).toBe(2)
    // Only show the goal in HTML once the authoritative copy confirms it.
    expect(pitch.pesViewEngine(auth)).toBe(auth)
    auth.advanceTo(end)
    pitch.drawPesPitch(fakeCanvas, auth, kits)
    expect(pitch.pesDisplayEngine()).toBe(view)
    expect(pitch.pesViewEngine(auth)).toBe(view)
    expect(view.state.score).toEqual(auth.state.score)
  })

  it('比赛页读的引擎：画面引擎走在权威存档前面（事件更多）时以权威存档为准', async () => {
    const { ui, pitch } = await leagueAt(54, 40_000)
    const auth = ui.matchEngine as PesEngine
    pitch.drawPesPitch(fakeCanvas, auth, kits)
    const view = pitch.pesViewEngine(auth) as PesEngine
    expect(view).not.toBe(auth)
    // 人为让画面引擎多走很多步（比如刚收到一份较旧的存档）
    while (view.game.match.events.length <= auth.game.match.events.length) view.game.step()
    expect(pitch.pesViewEngine(auth)).toBe(auth)
  })

  it('教练调整后（手动指令数对不上）重新从权威存档复制；自动换人不触发复制', async () => {
    const { game, ui, actions, pitch } = await leagueAt(52, 60_000)
    pitch.drawPesPitch(fakeCanvas, ui.matchEngine as PesEngine, kits)
    const first = pitch.pesViewEngine(ui.matchEngine!)
    expect(first.state.instructions.length).toBe(0)

    expect(actions.changeMatchTactics(game, ui.matchEngine!, 'attack').ok).toBe(true)
    pitch.drawPesPitch(fakeCanvas, ui.matchEngine as PesEngine, kits)
    const second = pitch.pesViewEngine(ui.matchEngine!)
    expect(second).not.toBe(first)
    expect(second.state.instructions.length).toBe(1)
    expect(second.serialize()).toEqual(ui.matchEngine!.serialize())

    // 权威存档没有变化：不再复制
    pitch.drawPesPitch(fakeCanvas, ui.matchEngine as PesEngine, kits)
    expect(pitch.pesViewEngine(ui.matchEngine!)).toBe(second)
  })

  it('事件流分叉（浏览器与服务器的浮点实现不同）时，下一份权威存档到来就重新复制', async () => {
    const { game, ui, actions, pitch, at } = await leagueAt(55, 60_000)
    pitch.drawPesPitch(fakeCanvas, ui.matchEngine as PesEngine, kits)
    const view = pitch.pesViewEngine(ui.matchEngine!)
    const events = eventsOf(view)
    expect(events.length).toBeGreaterThan(4)
    events[events.length - 1].t += 0.5 // 模拟分叉

    at(61_000)
    ui.matchEngine = actions.restoreActiveEngine(game)
    pitch.drawPesPitch(fakeCanvas, ui.matchEngine as PesEngine, kits)
    const repaired = pitch.pesViewEngine(ui.matchEngine!)
    expect(repaired).not.toBe(view)
    const authEvents = eventsOf(ui.matchEngine)
    const repairedEvents = eventsOf(repaired)
    for (let index = Math.max(0, Math.min(authEvents.length, repairedEvents.length) - 4); index < Math.min(authEvents.length, repairedEvents.length); index++) {
      expect(repairedEvents[index].t).toBe(authEvents[index].t)
    }
  })

  it('落后现实时钟太多（标签页挂在后台）且权威存档已经走在前面时，直接复制，不逐帧追', async () => {
    const { ui, pitch, at } = await leagueAt(53, 20_000)
    pitch.drawPesPitch(fakeCanvas, ui.matchEngine as PesEngine, kits)
    const before = pitch.pesViewEngine(ui.matchEngine!)
    at(320_000) // 挂机 5 分钟，服务器 / 后台已把权威存档推进到现在
    runFrame(5000)
    runFrame(5100)
    const after = pitch.pesViewEngine(ui.matchEngine!)
    expect(after).not.toBe(before)
    expect(timeOf(after)).toBeGreaterThan(400)
  })

  it('联机 preplayed 直播在 atClock === Math.floor(time) 时必须倒带重演，与服务端逐帧同比分；未来秒则无缝注入', async () => {
    const { game, ui, actions, pitch, fresh } = await modules()
    const { PesEngine } = await import('../src/game/pes/engine.ts')
    fresh(77)
    expect(actions.startLeague(game).ok).toBe(true)
    const active = game.activeMatch!
    active.preplayed = true
    active.startedAt = 1_000_000
    active.liveShouts = []
    ui.screen = 'match'
    ui.matchPlaying = false
    const kickoffAuth = actions.restoreActiveEngine(game) as PesEngine
    ui.matchEngine = kickoffAuth

    // 1. 画面推进到 200.4 逻辑秒（此时 Math.floor(time) === 200，第 200 秒的 applyShouts 已经执行过）
    const duration = active.context.durationSeconds ?? 900
    vi.setSystemTime(1_000_000 + Math.round((200.4 / duration) * 600_000))
    pitch.drawPesPitch(fakeCanvas, kickoffAuth, kits)
    runFrame(1000)
    runFrame(1050)
    const beforeShout = pitch.pesDisplayEngine()!
    expect(Math.floor(beforeShout.game.match.time)).toBe(200)

    // 2. 收到 atClock = 200 的喊话：虽然 200 >= 200，但必须倒带重演，绝不能推迟到 201 秒触发
    const shoutAt200 = { id: 'sh-home-200-1', side: 'home' as const, kind: 'fire_up' as const, atClock: 200 }
    active.liveShouts = [shoutAt200]
    pitch.drawPesPitch(fakeCanvas, kickoffAuth, kits)
    const afterRewind = pitch.pesDisplayEngine()!
    expect(afterRewind).not.toBe(beforeShout)
    expect(afterRewind.state.commentary?.find((entry) => entry.type === 'shout')?.clock).toBe(200)

    // 3. 再收到严格大于当前整数秒的未来喊话（atClock = 205 > 200）：应无缝注入，不倒带
    const shoutAt205 = { id: 'sh-away-205-1', side: 'away' as const, kind: 'demand_more' as const, atClock: 205 }
    active.liveShouts = [shoutAt200, shoutAt205]
    pitch.drawPesPitch(fakeCanvas, kickoffAuth, kits)
    expect(pitch.pesDisplayEngine()).toBe(afterRewind)

    // 4. 跑到终场，比分必须与服务器从开球带同一批 liveShouts 一次算出的权威结果 100% 一致
    const serverRef = PesEngine.restore(kickoffAuth.serialize())
    serverRef.scheduleShouts([shoutAt200, shoutAt205])
    const expected = serverRef.simulate()
    const liveFinal = afterRewind.simulate()
    expect(liveFinal.score).toEqual(expected.score)
    expect(liveFinal.commentary?.filter((entry) => entry.type === 'shout').map((entry) => entry.clock))
      .toEqual(expected.commentary?.filter((entry) => entry.type === 'shout').map((entry) => entry.clock))
  })
})
