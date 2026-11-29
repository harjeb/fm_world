import { afterEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { createAppServer, type AppServer } from '../server/app.ts'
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
})
