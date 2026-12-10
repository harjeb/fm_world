import { afterEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { createAppServer, type AppServer } from '../server/app.ts'
import { loadPveContent } from '../src/game/pve-content.ts'
import type { GameState } from '../src/game/types.ts'

const dirs: string[] = []
const apps = new Set<AppServer>()

function makeDir(prefix = 'fm-live-sync-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  dirs.push(dir)
  return dir
}

afterEach(async () => {
  vi.unstubAllGlobals()
  vi.resetModules()
  for (const app of apps) await app.shutdown()
  apps.clear()
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

describe('联机直播同步与版本一致性防护', () => {
  it('PUT /api/game 与服务端直播喊话并发时，online.ts 不会吞掉对手喊话且会补拉权威状态', async () => {
    vi.resetModules()
    const store = new Map<string, string>([['fm-online-token', 'tok-race']])
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
    })
    vi.stubGlobal('window', { setTimeout, clearTimeout })
    class MockEventSource {
      static latest: MockEventSource
      static lastUrl = ''
      onmessage: ((event: { data: string }) => void) | null = null
      onopen: (() => void) | null = null
      onerror: (() => void) | null = null
      constructor(url: string) { MockEventSource.latest = this; MockEventSource.lastUrl = url }
      close() {}
      emit(data: unknown) { this.onmessage?.({ data: JSON.stringify(data) }) }
    }
    vi.stubGlobal('EventSource', MockEventSource)
    const { createInitialGame, saveGame } = await import('../src/game/state.ts')
    const baseGame = createInitialGame(27)
    const shoutItem = { id: 'sh-away-210-1', side: 'away' as const, kind: 'fire_up' as const, atClock: 210 }
    const withLiveBase: GameState = {
      ...structuredClone(baseGame),
      activeMatch: {
        context: { isLeague: true, round: 1, opponentId: 'opp-1', opponentName: '对手', seed: 1, homeAway: 'home', durationSeconds: 900, offside: true },
        engineState: {},
        instructions: [],
        lineup: structuredClone(baseGame.lineup),
        startedAt: 1_000_000,
        coachPausesLeft: 0,
        preplayed: true,
        liveJobId: 'q-' + 'c'.repeat(64),
        liveShouts: [],
      },
    }
    const withOppShout: GameState = {
      ...structuredClone(withLiveBase),
      activeMatch: { ...structuredClone(withLiveBase.activeMatch!), liveShouts: [shoutItem] },
    }
    let releasePut!: (response: Response) => void
    let getCalls = 0
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (url === '/api/game' && init?.method === 'PUT') {
        return new Promise<Response>((resolve) => { releasePut = resolve })
      }
      if (url === '/api/game') {
        getCalls++
        if (getCalls === 1) return Response.json({ user: { id: 'u1', username: 'u1' }, game: withLiveBase, revision: 10 })
        return Response.json({ user: { id: 'u1', username: 'u1' }, game: withOppShout, revision: 12 })
      }
      return Response.json({})
    }))

    const online = await import('../src/online.ts')
    const received: GameState[] = []
    online.setRemoteGameHandler((g) => received.push(g))
    await online.initOnline()
    expect(MockEventSource.lastUrl).toContain('hasLive=1')
    expect(MockEventSource.lastUrl).toContain('liveShouts=')

    // 1. 客户端开始保存（baseRevision=10）
    saveGame(withLiveBase)
    const flushing = online.flushOnlineNow()
    await vi.waitFor(() => expect(releasePut).toBeDefined())

    // 2. 保存尚未返回前，对手喊话推送 SSE state-patch (revision=11) 被暂存到 deferredPatches
    MockEventSource.latest.emit({
      type: 'state-patch',
      baseRevision: 10,
      revision: 11,
      patch: { activeMatch: withOppShout.activeMatch },
    })

    // 3. PUT 返回 revision=12 且带 resync: true（服务端合并了 11 号版本）
    releasePut(Response.json({ ok: true, revision: 12, updatedAt: Date.now(), resync: true }))
    await flushing

    // 4. 客户端必须自动拉回 GET /api/game，把对手喊话同步到本地 activeMatch
    await vi.waitFor(() => expect(received.at(-1)?.activeMatch?.liveShouts).toHaveLength(1))
    expect(received.at(-1)?.activeMatch?.liveShouts?.[0].id).toBe('sh-away-210-1')
    expect(online.onlineState.revision).toBe(12)
  })

  it('保存期间若开球推流以同版本 state-patch 到达，保存完成后也会自动补拉 activeMatch', async () => {
    vi.resetModules()
    const store = new Map<string, string>([['fm-online-token', 'tok-kickoff']])
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
    })
    vi.stubGlobal('window', { setTimeout, clearTimeout })
    class MockEventSource {
      static latest: MockEventSource
      onmessage: ((event: { data: string }) => void) | null = null
      onopen: (() => void) | null = null
      onerror: (() => void) | null = null
      constructor(_url: string) { MockEventSource.latest = this }
      close() {}
      emit(data: unknown) { this.onmessage?.({ data: JSON.stringify(data) }) }
    }
    vi.stubGlobal('EventSource', MockEventSource)
    const { createInitialGame, saveGame } = await import('../src/game/state.ts')
    const baseGame = createInitialGame(28)
    const withLive: GameState = {
      ...structuredClone(baseGame),
      activeMatch: {
        context: { isLeague: true, round: 1, opponentId: 'opp-1', opponentName: '对手', seed: 1, homeAway: 'home', durationSeconds: 900, offside: true },
        engineState: {},
        instructions: [],
        lineup: structuredClone(baseGame.lineup),
        startedAt: 1_000_000,
        coachPausesLeft: 0,
        preplayed: true,
        liveJobId: 'q-' + 'd'.repeat(64),
        liveShouts: [],
      },
    }
    let releasePut!: (response: Response) => void
    let getCalls = 0
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (url === '/api/game' && init?.method === 'PUT') {
        return new Promise<Response>((resolve) => { releasePut = resolve })
      }
      if (url === '/api/game') {
        getCalls++
        if (getCalls === 1) return Response.json({ user: { id: 'u1', username: 'u1' }, game: baseGame, revision: 10 })
        return Response.json({ user: { id: 'u1', username: 'u1' }, game: withLive, revision: 11 })
      }
      return Response.json({})
    }))

    const online = await import('../src/online.ts')
    const received: GameState[] = []
    online.setRemoteGameHandler((g) => received.push(g))
    await online.initOnline()

    saveGame(baseGame)
    const flushing = online.flushOnlineNow()
    await vi.waitFor(() => expect(releasePut).toBeDefined())

    // announceLiveMatches 不递增 revision，推同版本 activeMatch 补丁
    MockEventSource.latest.emit({
      type: 'state-patch',
      baseRevision: 10,
      revision: 10,
      patch: { activeMatch: withLive.activeMatch },
    })

    releasePut(Response.json({ ok: true, revision: 11, updatedAt: Date.now() }))
    await flushing

    await vi.waitFor(() => expect(received.at(-1)?.activeMatch?.preplayed).toBe(true))
    expect(online.onlineState.revision).toBe(11)
  })

  it('服务端发版更新 buildToken 后，客户端 online.ts 自动置位 updateAvailable 并渲染刷新提示横幅', async () => {
    vi.resetModules()
    const staticDir = makeDir('fm-build-static-')
    fs.writeFileSync(
      path.join(staticDir, 'index.html'),
      '<!doctype html><html><head><meta name="fm-build" content="2026-11-29 10:40#newbuild" /></head><body></body></html>',
    )
    const dataDir = makeDir('fm-build-data-')
    const srv = createAppServer({ dataDir, staticDir, tickMs: 0 })
    apps.add(srv)
    await new Promise<void>((resolve) => srv.server.listen(0, '127.0.0.1', resolve))
    const base = `http://127.0.0.1:${(srv.server.address() as AddressInfo).port}`

    const cfg = await fetch(`${base}/api/public-config`).then((r) => r.json()) as { buildToken?: string }
    expect(cfg.buildToken).toBe('2026-11-29 10:40#newbuild')

    const store = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
    })
    vi.stubGlobal('window', { setTimeout, clearTimeout })
    class MockEventSource {
      static latest: MockEventSource
      onmessage: ((event: { data: string }) => void) | null = null
      onopen: (() => void) | null = null
      onerror: (() => void) | null = null
      constructor(_url: string) { MockEventSource.latest = this }
      close() {}
      emit(data: unknown) { this.onmessage?.({ data: JSON.stringify(data) }) }
    }
    vi.stubGlobal('EventSource', MockEventSource)
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url === '/api/public-config') return Response.json({ registration: 'open', turnstileSiteKey: '', buildToken: '2026-11-29 10:40#newbuild' })
      return Response.json({})
    }))

    const online = await import('../src/online.ts')
    // 同版本不提示
    online.setClientBuildTokenForTest('2026-11-29 10:40#newbuild')
    await online.loadPublicConfig()
    expect(online.onlineState.updateAvailable).toBe(false)

    // 客户端为旧版本时，收到新版 buildToken 立即提示更新
    online.setClientBuildTokenForTest('2026-11-29 08:00#oldbuild')
    await online.loadPublicConfig()
    expect(online.onlineState.updateAvailable).toBe(true)
    expect(online.onlineState.serverBuildToken).toBe('2026-11-29 10:40#newbuild')

    const { renderUpdateBanner } = await import('../src/ui/screens/shell.ts')
    const banner = renderUpdateBanner()
    expect(banner).toContain('版本已更新')
    expect(banner).toContain('data-action="reload-page"')
  })

  it('跳过挑战时若开赛 PUT 返回 resync: true，后续终场保存不会拿旧 revision 撞 409 回滚回比赛', async () => {
    vi.resetModules()
    const store = new Map<string, string>([['fm-online-token', 'tok-skip-race-a']])
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
    })
    vi.stubGlobal('window', { setTimeout, clearTimeout })
    class MockEventSource {
      static latest: MockEventSource
      onmessage: ((event: { data: string }) => void) | null = null
      onopen: (() => void) | null = null
      onerror: (() => void) | null = null
      constructor(_url: string) { MockEventSource.latest = this }
      close() {}
    }
    vi.stubGlobal('EventSource', MockEventSource)

    const { createInitialGame, saveGame } = await import('../src/game/state.ts')
    const { finishMatch, restoreActiveEngine, startSingleChallenge } = await import('../src/game/actions.ts')
    const baseGame = createInitialGame(41)
    const opp = baseGame.aiTeams[0]
    const withActive = structuredClone(baseGame)
    expect(startSingleChallenge(withActive, opp.id, 2_000_000).ok).toBe(true)
    const afterSkip = structuredClone(withActive)
    const engine = restoreActiveEngine(afterSkip)!
    engine.simulate()
    const record = finishMatch(afterSkip, engine, 2_001_000)
    expect(record).toBeTruthy()
    expect(afterSkip.activeMatch).toBeUndefined()

    let releaseFirstPut!: (response: Response) => void
    const putBaseRevisions: number[] = []
    let serverRev = 10
    let serverGame: GameState = structuredClone(baseGame)
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (url === '/api/game' && init?.method === 'PUT') {
        const body = JSON.parse(String(init.body)) as { game: GameState; baseRevision: number }
        putBaseRevisions.push(body.baseRevision)
        if (putBaseRevisions.length === 1) {
          serverRev = 12
          serverGame = structuredClone(body.game)
          return new Promise<Response>((resolve) => { releaseFirstPut = resolve })
        }
        if (body.baseRevision !== serverRev) {
          return Response.json({ error: '存档已在另一设备更新', revision: serverRev, game: serverGame }, { status: 409 })
        }
        serverRev = 13
        serverGame = structuredClone(body.game)
        return Response.json({ ok: true, revision: 13, baseRevision: 12, updatedAt: Date.now(), patchComplete: true })
      }
      if (url === '/api/game') {
        return Response.json({ user: { id: 'u1', username: 'u1' }, game: serverGame, revision: serverRev })
      }
      return Response.json({})
    }))

    const online = await import('../src/online.ts')
    const received: GameState[] = []
    online.setRemoteGameHandler((g) => received.push(g))
    await online.initOnline()

    // 1. 开赛 PUT #1 发出（baseRevision=10），处于在途状态
    saveGame(withActive)
    const flushing = online.flushOnlineNow()
    await vi.waitFor(() => expect(releaseFirstPut).toBeDefined())

    // 2. 在 PUT #1 还没回包前，玩家点击「跳过到终场」写入 afterSkip（activeMatch=undefined）
    saveGame(afterSkip)

    // 3. PUT #1 返回 resync: true (revision=12)，随后排队中的 PUT #2 自动发出
    releaseFirstPut(Response.json({ ok: true, revision: 12, updatedAt: Date.now(), resync: true, patchComplete: false }))
    await flushing
    await online.flushOnlineNow()

    await vi.waitFor(() => expect(online.onlineState.revision).toBe(13))
    expect(putBaseRevisions).toEqual([10, 12])
    expect(online.onlineState.error).toBe('')
    expect(serverGame.activeMatch).toBeUndefined()
    expect(received.at(-1)?.activeMatch).toBeUndefined()
  })

  it('开赛 PUT 返回 resync: true 触发的 GET 在途期间跳过比赛、以及 resync 失败后遇同版本 state-sync 仍能补拉且不回滚', async () => {
    vi.resetModules()
    const store = new Map<string, string>([['fm-online-token', 'tok-skip-race-b']])
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
    })
    vi.stubGlobal('window', { setTimeout, clearTimeout })
    class MockEventSource {
      static latest: MockEventSource
      onmessage: ((event: { data: string }) => void) | null = null
      onopen: (() => void) | null = null
      onerror: (() => void) | null = null
      constructor(_url: string) { MockEventSource.latest = this }
      close() {}
      emit(data: unknown) { this.onmessage?.({ data: JSON.stringify(data) }) }
    }
    vi.stubGlobal('EventSource', MockEventSource)

    const { createInitialGame, saveGame } = await import('../src/game/state.ts')
    const { finishMatch, restoreActiveEngine, startSingleChallenge } = await import('../src/game/actions.ts')
    const baseGame = createInitialGame(43)
    const withActive = structuredClone(baseGame)
    expect(startSingleChallenge(withActive, baseGame.aiTeams[0].id, 3_000_000).ok).toBe(true)
    const afterSkip = structuredClone(withActive)
    const engine = restoreActiveEngine(afterSkip)!
    engine.simulate()
    expect(finishMatch(afterSkip, engine, 3_001_000)).toBeTruthy()
    expect(afterSkip.activeMatch).toBeUndefined()

    let getCount = 0
    let thirdGetFailed = false
    let releaseStaleResyncGet!: (response: Response) => void
    let serverRev = 10
    let serverGame: GameState = structuredClone(baseGame)
    const putBaseRevisions: number[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (url === '/api/game' && init?.method === 'PUT') {
        const body = JSON.parse(String(init.body)) as { game: GameState; baseRevision: number }
        putBaseRevisions.push(body.baseRevision)
        if (putBaseRevisions.length === 1) {
          serverRev = 12
          serverGame = structuredClone(body.game)
          return Response.json({ ok: true, revision: 12, updatedAt: Date.now(), resync: true })
        }
        if (body.baseRevision !== serverRev) {
          return Response.json({ error: '存档已在另一设备更新', revision: serverRev, game: serverGame }, { status: 409 })
        }
        serverRev = 13
        serverGame = structuredClone(body.game)
        return Response.json({ ok: true, revision: 13, baseRevision: 12, updatedAt: Date.now(), patchComplete: true })
      }
      if (url === '/api/game') {
        getCount++
        if (getCount === 1) return Response.json({ user: { id: 'u1', username: 'u1' }, game: baseGame, revision: 10 })
        if (getCount === 2) return new Promise<Response>((resolve) => { releaseStaleResyncGet = resolve })
        if (getCount === 3) {
          queueMicrotask(() => { thirdGetFailed = true })
          throw new TypeError('network down')
        }
        return Response.json({ user: { id: 'u1', username: 'u1' }, game: { ...structuredClone(serverGame), world: { ...serverGame.world!, seasonIndex: serverGame.world!.seasonIndex } }, revision: 13 })
      }
      return Response.json({})
    }))

    const online = await import('../src/online.ts')
    const received: GameState[] = []
    online.setRemoteGameHandler((g) => received.push(g))
    await online.initOnline()

    // 1. PUT #1 完成并返回 resync: true (revision=12)，启动 GET #2（在途）
    saveGame(withActive)
    await online.flushOnlineNow()
    await vi.waitFor(() => expect(releaseStaleResyncGet).toBeDefined())
    expect(online.onlineState.revision).toBe(12)

    // 2. 在 GET #2 仍在途时跳过比赛，然后 GET #2 返回含 activeMatch 的旧 rev=12 快照
    saveGame(afterSkip)
    releaseStaleResyncGet(Response.json({ user: { id: 'u1', username: 'u1' }, game: withActive, revision: 12 }))
    await Promise.resolve()

    // 3. PUT #2 使用 baseRevision=12 成功落盘；GET #3 网络失败后，同版本 SSE state-sync (revision=13) 仍补拉完成且绝不恢复 activeMatch
    await online.flushOnlineNow()
    await vi.waitFor(() => expect(thirdGetFailed).toBe(true))
    for (let i = 0; i < 6; i++) await Promise.resolve()
    expect(getCount).toBe(3)
    expect(putBaseRevisions).toEqual([10, 12])
    expect(online.onlineState.revision).toBe(13)
    expect(online.onlineState.error).toBe('')
    expect(received.at(-1)?.activeMatch).toBeUndefined()

    MockEventSource.latest.emit({ type: 'state-sync', revision: 13, serverTime: Date.now() })
    await vi.waitFor(() => expect(getCount).toBe(4))
    expect(received.at(-1)?.activeMatch).toBeUndefined()
  })

  it('端到端：联机世界投影版本领先后，连续挑战开赛与跳过终场均不会因 409 回滚到未完比赛', async () => {
    await loadPveContent()
    vi.resetModules()
    await import('../src/game/pve-content.ts').then((m) => m.loadPveContent())
    const dataDir = makeDir('fm-e2e-skip-')
    const clock = Date.UTC(2026, 10, 14, 2)
    const srv = createAppServer({ dataDir, tickMs: 0, now: () => clock })
    apps.add(srv)
    await new Promise<void>((resolve) => srv.server.listen(0, '127.0.0.1', resolve))
    const base = `http://127.0.0.1:${(srv.server.address() as AddressInfo).port}`

    const register = async (username: string) => {
      const res = await fetch(`${base}/api/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password: 'secret123' }),
      })
      expect(res.status).toBe(201)
      return await res.json() as { token: string; game: GameState; revision: number }
    }
    const playerA = await register('skip-user-a')
    const playerB = await register('skip-user-b')

    const store = new Map<string, string>([['fm-online-token', playerA.token]])
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
    })
    vi.stubGlobal('window', { setTimeout, clearTimeout })
    class MockEventSource {
      onmessage: ((event: { data: string }) => void) | null = null
      onopen: (() => void) | null = null
      onerror: (() => void) | null = null
      constructor(_url: string) {}
      close() {}
    }
    vi.stubGlobal('EventSource', MockEventSource)

    const realFetch = globalThis.fetch
    let putStatuses: number[] = []
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const target = typeof input === 'string' && input.startsWith('/') ? `${base}${input}` : input
      const response = await realFetch(target, init)
      if (typeof input === 'string' && input === '/api/game' && init?.method === 'PUT') {
        putStatuses.push(response.status)
      }
      return response
    }))

    const { saveGame } = await import('../src/game/state.ts')
    const { finishMatch, restoreActiveEngine, startChallengeWithOpponent } = await import('../src/game/actions.ts')
    const online = await import('../src/online.ts')
    let latestClientGame = (await online.initOnline())!
    online.setRemoteGameHandler((g) => { latestClientGame = g })

    // 另一名玩家改名触发全服世界投影变化，使 A 在下一轮 PUT /api/game 时收到 resync: true
    const renameRes = await realFetch(`${base}/api/club/rename`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${playerB.token}` },
      body: JSON.stringify({ name: '银河战舰Test' }),
    })
    expect(renameRes.status).toBe(200)

    // 场景 1：世界挑战（客户端通过 PUT #1 上传 activeMatch，PUT #1 返回 resync: true，随后立即跳过并 PUT #2 终场）
    const friendly = await online.fetchFriendlyTeam(latestClientGame.world!.clubs.find((c) => !c.isPlayer && c.id !== 'player')!.id)
    expect('team' in friendly).toBe(true)
    if ('team' in friendly) {
      const started = structuredClone(latestClientGame)
      expect(startChallengeWithOpponent(started, friendly.team, clock + 1000).ok).toBe(true)
      saveGame(started)
      const firstFlush = online.flushOnlineNow()

      const finished = structuredClone(started)
      const eng = restoreActiveEngine(finished)!
      eng.simulate()
      const rec = finishMatch(finished, eng, clock + 2000)
      expect(rec).toBeTruthy()
      saveGame(finished)
      await firstFlush
      await online.flushOnlineNow()
    }
    expect(putStatuses).not.toContain(409)
    expect(online.onlineState.error).toBe('')
    await vi.waitFor(() => expect(latestClientGame.activeMatch).toBeUndefined())

    const serverAfterWorld = await (await realFetch(`${base}/api/game`, {
      headers: { Authorization: `Bearer ${playerA.token}` },
    })).json() as { game: GameState; revision: number }
    expect(serverAfterWorld.game.activeMatch).toBeUndefined()
    expect(serverAfterWorld.game.challengeHistory.length).toBeGreaterThanOrEqual(1)

    // 场景 2：巅峰挑战开赛即设好 ui.screen='match'，跳过后单次 PUT 干净落盘
    const startedPeak = await online.startPeakOnline(1)
    expect(startedPeak.activeMatch).toBeDefined()
    expect(startedPeak.ui?.screen).toBe('match')
    const peakFinished = structuredClone(startedPeak)
    const peakEng = restoreActiveEngine(peakFinished)!
    peakEng.simulate()
    const peakRec = finishMatch(peakFinished, peakEng, clock + 5000)
    expect(peakRec).toBeTruthy()
    peakFinished.ui = { screen: 'challenge' }
    saveGame(peakFinished)
    await online.flushOnlineNow()
    expect(putStatuses).not.toContain(409)
    const serverAfterPeak = await (await realFetch(`${base}/api/game`, {
      headers: { Authorization: `Bearer ${playerA.token}` },
    })).json() as { game: GameState; revision: number }
    expect(serverAfterPeak.game.activeMatch).toBeUndefined()
    expect(serverAfterPeak.game.challengeHistory.some((r) => r.id === peakRec!.id)).toBe(true)
  }, 60_000)
})
