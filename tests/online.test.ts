import { afterEach, describe, expect, it, vi } from 'vitest'
import { gunzipSync } from 'node:zlib'

class FakeEvents {
  static current: FakeEvents
  onmessage: ((event: { data: string }) => void) | null = null
  onopen: (() => void) | null = null
  onerror: (() => void) | null = null
  constructor(_url: string) { FakeEvents.current = this }
  close() {}
  emit(data: unknown) { this.onmessage?.({ data: JSON.stringify(data) }) }
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.resetModules()
})

describe('联机保存与 SSE', () => {
  it('待保存期间推迟远端广播，并忽略本标签页自己的保存回声', async () => {
    vi.resetModules()
    const store = new Map<string, string>([['fm-online-token', 'session']])
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => store.set(key, value),
      removeItem: (key: string) => store.delete(key),
    })
    vi.stubGlobal('window', { setTimeout, clearTimeout })
    vi.stubGlobal('EventSource', FakeEvents)
    const { createInitialGame, saveGame } = await import('../src/game/state.ts')
    const game = createInitialGame(7)
    let sentRevision = 0
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (url === '/api/game' && init?.method !== 'PUT') return Response.json({ user: { id: '1', username: 'u' }, game, revision: 1 })
      const body = JSON.parse(String(init!.body)) as { game: typeof game; baseRevision: number }
      sentRevision = body.baseRevision
      const source = (init!.headers as Record<string, string>)['X-FM-Client']
      const revision = sentRevision + 2
      FakeEvents.current.emit({ type: 'state', revision, source, game: body.game })
      return Response.json({ ok: true, revision, updatedAt: Date.now() })
    }))
    const online = await import('../src/online.ts')
    const handler = vi.fn()
    online.setRemoteGameHandler(handler)
    expect((await online.initOnline())?.clubName).toBe(game.clubName)
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(online.onlineState.user?.id).toBe('1')
    game.clubName = '尚未保存的修改'
    saveGame(game)
    FakeEvents.current.emit({ type: 'state', revision: 2, game: { ...game, clubName: '旧服务器状态' } })
    expect(handler).not.toHaveBeenCalled()
    await online.flushOnlineNow()
    expect(sentRevision).toBe(1)
    expect(handler).not.toHaveBeenCalled()
    expect(online.onlineState.revision).toBe(3)
    FakeEvents.current.emit({ type: 'state', revision: 4, game: { ...game, clubName: '其他设备修改' } })
    expect(handler).toHaveBeenCalledOnce()
    expect(handler.mock.calls[0][0].clubName).toBe('其他设备修改')
    // 保存期间收到比本次保存回执还新的快照，不能等下一条 SSE 才显示。
    saveGame(game)
    FakeEvents.current.emit({ type: 'state', revision: 7, game: { ...game, clubName: '最新跨设备进度' } })
    expect(online.onlineState.revision).toBe(4)
    await online.flushOnlineNow()
    expect(online.onlineState.revision).toBe(7)
    expect(handler).toHaveBeenLastCalledWith(expect.objectContaining({ clubName: '最新跨设备进度' }))
  })
})

it('共享存档上传使用 gzip 压缩请求体', async () => {
  vi.resetModules()
  const store = new Map<string, string>([['fm-online-token', 'session']])
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => store.set(key, value),
    removeItem: (key: string) => store.delete(key),
  })
  vi.stubGlobal('window', { setTimeout, clearTimeout })
  vi.stubGlobal('EventSource', FakeEvents)
  const { createInitialGame, saveGame } = await import('../src/game/state.ts')
  const game = createInitialGame(7)
  game.shared = true
  let uploaded: Record<string, unknown> | null = null
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/game' && init?.method !== 'PUT') return Response.json({ user: { id: '1', username: 'u' }, game, revision: 1 })
    if (url === '/api/game' && init?.method === 'PUT') {
      const headers = init.headers as Record<string, string>
      expect(headers['Content-Encoding']).toBe('gzip')
      const raw = Buffer.from(await new Response(init.body).arrayBuffer())
      uploaded = JSON.parse(gunzipSync(raw).toString('utf8')) as Record<string, unknown>
      return Response.json({ ok: true, revision: 2, updatedAt: Date.now() })
    }
    throw new Error(`unexpected request: ${url}`)
  }))
  const online = await import('../src/online.ts')
  await online.initOnline()
  saveGame(game)
  await online.flushOnlineNow()
  expect(uploaded).not.toBeNull()
  expect((uploaded as unknown as { baseRevision: number }).baseRevision).toBe(1)
})

it('直播喊话请求中断后使用原 clientRequestId 重试', async () => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
  const { createInitialGame } = await import('../src/game/state.ts')
  const game = createInitialGame(7)
  const bodies: unknown[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/login') return Response.json({ token: 'session', user: { id: '1', username: 'coach' }, revision: 1, game })
    expect(url).toBe('/api/match/action')
    bodies.push(JSON.parse(String(init?.body)))
    if (bodies.length === 1) throw new TypeError('connection lost after submission')
    return Response.json({ revision: 2, game })
  }))
  const online = await import('../src/online.ts')
  await online.loginOnline('coach', 'password')
  const request = { action: 'match_shout', kind: 'focus', clientRequestId: 'same-send' }
  await online.leagueActionOnline(request)
  expect(bodies).toEqual([request, request])
  expect(online.onlineState.revision).toBe(2)
})

it('联机登录不预取世界或杯赛，按需请求合并并隔离换账号时返回的快照', async () => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
  const { createInitialGame } = await import('../src/game/state.ts')
  const game = createInitialGame(97)
  const pool = game.pve!.cupSeason!
  delete game.pve!.cupSeason
  game.pve!.cupSeasonDeferred = true
  let release!: (response: Response) => void
  let login = 0
  const fetchMock = vi.fn((url: string, init?: RequestInit) => {
    if (url === '/api/login') {
      expect((init!.headers as Record<string, string>)['X-FM-Lazy-Cup']).toBe('1')
      ++login
      return Promise.resolve(Response.json({ token: `token-${login}`, user: { id: String(login), username: 'test' }, revision: 1, game }))
    }
    return new Promise<Response>(resolve => { release = resolve })
  })
  vi.stubGlobal('fetch', fetchMock)
  const online = await import('../src/online.ts')
  await online.loginOnline('a', 'password')
  expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(['/api/login'])
  const pending = online.loadCupSeasonOnline(pool.seasonIndex)
  expect(online.loadCupSeasonOnline(pool.seasonIndex)).toBe(pending)
  expect(fetchMock.mock.calls[1][0]).toBe(`/api/pve/cup-season?season=${pool.seasonIndex}`)
  await online.loginOnline('b', 'password')
  release(Response.json({ cupSeason: pool }))
  await pending
  online.applyLoadedCupSeason(game)
  expect(game.pve!.cupSeason).toBeUndefined()
  const current = online.loadCupSeasonOnline(pool.seasonIndex)
  release(Response.json({ cupSeason: pool }))
  await current
  online.applyLoadedCupSeason(game)
  expect(game.pve).toMatchObject({ cupSeason: { seasonIndex: pool.seasonIndex } })
  expect(fetchMock.mock.calls.some(([url]) => url.startsWith('/api/world/'))).toBe(false)
})

function stallRequest(init: RequestInit): Promise<Response> {
  return new Promise((_, reject) => {
    init.signal!.addEventListener('abort', () => reject(init.signal!.reason), { once: true })
  })
}

it('后台保存超时后仍显示联机球队状态，只有退出账号后才出现本地新游戏', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('window', { setTimeout, clearTimeout })
  vi.stubGlobal('EventSource', FakeEvents)
  const { createWorldGame } = await import('../src/game/world.ts')
  const { saveGame } = await import('../src/game/state.ts')
  const online = await import('../src/online.ts')
  const { setGame } = await import('../src/ui/state.ts')
  const { renderWorld } = await import('../src/ui/screens/world.ts')
  const { renderTopbar } = await import('../src/ui/screens/shell.ts')
  const game = createWorldGame(193)
  const opponent = game.season.table.find(row => row.teamId !== 'player')!.teamId
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/login') return Response.json({ token: 'session', user: { id: '1', username: 'u' }, revision: 1, game, clubCoaches: { [opponent]: 'takeover' } })
    if (init?.method === 'PUT') return stallRequest(init)
    if (url === '/api/logout') return Response.json({ ok: true })
    throw new Error('unexpected request: ' + url)
  }))
  setGame((await online.loginOnline('u', 'password')).game)
  FakeEvents.current.onopen?.()
  expect(renderWorld()).toContain('human-mark ai-takeover')
  saveGame(game)
  await vi.advanceTimersByTimeAsync(30_000)
  expect(online.onlineState.error).toContain('超时')
  expect(renderTopbar()).toContain('同步失败')
  expect(renderTopbar()).not.toContain('data-action="new-game"')
  const world = renderWorld()
  expect(world).toContain('human-mark ai-takeover')
  expect(world).not.toContain('开始本地新游戏')
  await online.logoutOnline()
  expect(renderWorld()).toContain('开始本地新游戏')
  expect(renderWorld()).not.toContain('human-mark ai-takeover')
})

it.each(['PUT', 'POST'])('青训等待中的 %s 超时后取消请求，不自动重复提交', async (stalledMethod) => {
  vi.useFakeTimers()
  vi.stubGlobal('window', { setTimeout, clearTimeout })
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
  const { createInitialGame, saveGame } = await import('../src/game/state.ts')
  const game = createInitialGame(10)
  const current = { ...game, clubName: '服务器权威状态' }
  let signal: AbortSignal | null | undefined
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/login') return Response.json({ token: 'test-token', user: { id: '1', username: 'u' }, revision: 1 })
    if (url === '/api/game' || url === '/api/youth/action') {
      if (init?.method === stalledMethod) {
        signal = init?.signal
        return stallRequest(init!)
      }
      return Response.json({ game: current, revision: 2 })
    }
    return Response.json({})
  })
  vi.stubGlobal('fetch', fetchMock)
  const online = await import('../src/online.ts')
  const handler = vi.fn()
  online.setRemoteGameHandler(handler)
  await online.loginOnline('u', 'password')
  if (stalledMethod === 'PUT') {
    saveGame(game)
    await vi.advanceTimersByTimeAsync(300) // 操作开始时，已有普通存档请求在途。
  }
  const operation = online.youthActionOnline({ action: 'recruit_position', position: 'DMF' })
  const outcome = expect(operation).rejects.toThrow(stalledMethod === 'PUT' ? '服务器响应超时' : '操作结果尚未确认')
  await vi.advanceTimersByTimeAsync(25_000)
  await outcome
  expect(signal?.aborted).toBe(true)
  const youthRequests = fetchMock.mock.calls.filter(([url]) => url === '/api/youth/action')
  if (stalledMethod === 'PUT') {
    expect(youthRequests).toHaveLength(0)
    expect(handler).not.toHaveBeenCalled()
  } else {
    expect(youthRequests).toHaveLength(1)
    expect(handler).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ clubName: current.clubName }))
    expect(online.onlineState.revision).toBe(2)
  }
})

it.each([200, 409])('批量开训前的 PUT 断流：原版本最多重送一次，重送结果 %i', async (retryStatus) => {
  vi.useFakeTimers()
  vi.stubGlobal('window', { setTimeout, clearTimeout })
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
  const { createInitialGame, saveGame } = await import('../src/game/state.ts')
  const game = createInitialGame(38)
  const playerId = game.roster[0].id
  const putBodies: string[] = []
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/login') return Response.json({ token: 'test-token', user: { id: '1', username: 'u' }, game, revision: 1 })
    if (url === '/api/game' && init?.method === 'PUT') {
      putBodies.push(String(init.body))
      if (putBodies.length === 1) return stallRequest(init)
      if (retryStatus === 409) return Response.json({ error: '存档已在另一设备更新', game, revision: 2 }, { status: 409 })
      return Response.json({ ok: true, revision: 2, updatedAt: Date.now() })
    }
    if (url === '/api/training/start') {
      const sent = JSON.parse(String(init?.body)) as Record<string, unknown>
      expect(sent).toMatchObject({ playerId, bookKeys: [], points: 0, baseRevision: 2 })
      expect(typeof sent.requestId).toBe('string')
      return Response.json({ game, revision: 3 })
    }
    throw new Error('unexpected request: ' + url)
  })
  vi.stubGlobal('fetch', fetchMock)
  const online = await import('../src/online.ts')
  await online.loginOnline('u', 'password')
  saveGame(game)
  const op = online.startBatchTrainingRoundOnline(playerId, [], 0, () => true)
  const result = retryStatus === 200 ? expect(op).resolves.toBe('started') : expect(op).rejects.toThrow('存档版本已变化')
  await vi.advanceTimersByTimeAsync(20_000)
  await result
  expect(putBodies).toHaveLength(2)
  expect(putBodies[1]).toBe(putBodies[0])
  expect(fetchMock.mock.calls.filter(([url]) => url === '/api/training/start')).toHaveLength(retryStatus === 200 ? 1 : 0)
})

it('轻量开训 patch 按球员 ID 深合并，不覆盖其他球员现有培养', async () => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
  const { createInitialGame } = await import('../src/game/state.ts')
  const { startTrainingWithSupport } = await import('../src/game/actions.ts')
  const game = createInitialGame(55)
  const [targetId, otherId] = game.roster.map((player) => player.id)
  expect(startTrainingWithSupport(game, otherId, 111, [], 0, false).ok).toBe(true)
  const server = structuredClone(game)
  expect(startTrainingWithSupport(server, targetId, 222, [], 0, false).ok).toBe(true)
  const targetSession = server.training[targetId]
  const fetchMock = vi.fn(async (url: string) => {
    if (url === '/api/login') return Response.json({ token: 'token', user: { id: '1', username: 'u' }, game, revision: 1 })
    if (url === '/api/training/start') return Response.json({
      ok: true, revision: 2, baseRevision: 1, patchComplete: true,
      patch: {
        training: { [targetId]: targetSession },
        trainingBooksByPlayer: { [targetId]: [] },
        players: [{ id: targetId, energy: 61, energyAt: 1, condition: 100, recoveryAt: null, unhappy: null }],
      },
    })
    if (url === '/api/game') return Response.json({ error: 'should not GET' }, { status: 500 })
    throw new Error('unexpected request: ' + url)
  })
  vi.stubGlobal('fetch', fetchMock)
  const online = await import('../src/online.ts')
  const handler = vi.fn()
  online.setRemoteGameHandler(handler)
  await online.loginOnline('u', 'password')
  const result = await online.startTrainingOnline(targetId, [], 0)
  expect(result.training[otherId]).toMatchObject({ completed: false, seed: 111 })
  expect(result.training[targetId]).toMatchObject({ completed: false, seed: 222 })
  expect(result.trainingBooksByPlayer?.[otherId]).toEqual(game.trainingBooksByPlayer?.[otherId])
  expect(result.roster.find((player) => player.id === targetId)?.energy).toBe(61)
  expect(handler).toHaveBeenCalledWith(expect.objectContaining({ training: expect.objectContaining({ [otherId]: expect.objectContaining({ seed: 111 }) }) }))
})

it('批量开训超时后再次继续复用同一轮 requestId 和原始 baseRevision', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('window', { setTimeout, clearTimeout })
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
  const { createInitialGame } = await import('../src/game/state.ts')
  const game = createInitialGame(38)
  const playerId = game.roster[0].id
  const starts: Record<string, unknown>[] = []
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/login') return Response.json({ token: 'test-token', user: { id: '1', username: 'u' }, game, revision: 1 })
    if (url === '/api/training/start') {
      starts.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>)
      if (starts.length === 1) return stallRequest(init!)
      return Response.json({
        ok: true, revision: 2, baseRevision: 1, patchComplete: true,
        patch: {
          training: { [playerId]: { playerId, seed: 9, candidate: game.roster[0], action: 0, fatigue: 0, energy: 70, routeId: null, routePoints: 0, flags: [], eventCounts: {}, lastEventAction: {}, trained: {}, trainedSinceEvent: {}, focusHistory: [], pendingEventId: null, pendingEventAction: null, log: [], completed: false, startedAt: 1, baseVersion: 0 } },
          trainingPoints: 0,
          players: [{ id: playerId, energy: 70, energyAt: 1, condition: 100, recoveryAt: null, unhappy: null }],
        },
      })
    }
    if (url === '/api/game') return Response.json({ error: '服务暂时不可用' }, { status: 503 })
    throw new Error('unexpected request: ' + url)
  })
  vi.stubGlobal('fetch', fetchMock)
  const online = await import('../src/online.ts')
  const handler = vi.fn()
  online.setRemoteGameHandler(handler)
  await online.loginOnline('u', 'password')
  const first = online.startBatchTrainingRoundOnline(playerId, [], 0, () => true)
  const firstResult = expect(first).rejects.toThrow('开训结果尚未确认')
  await vi.advanceTimersByTimeAsync(45_000)
  await firstResult
  const second = await online.startBatchTrainingRoundOnline(playerId, [], 0, () => true)
  expect(second).toBe('started')
  expect(starts).toHaveLength(2)
  expect(starts[0].requestId).toBeTruthy()
  expect(starts[1].requestId).toBe(starts[0].requestId)
  expect(starts[1].baseRevision).toBe(starts[0].baseRevision)
  expect(starts[1].bookKeys).toEqual(starts[0].bookKeys)
  expect(starts[1].points).toBe(starts[0].points)
  expect(online.onlineState.revision).toBe(2)
  expect(handler).toHaveBeenLastCalledWith(expect.objectContaining({
    training: expect.objectContaining({ [playerId]: expect.objectContaining({ completed: false }) }),
    trainingPoints: 0,
  }))
})

it.each([true, false])('批量开训 POST 响应超时只读权威存档，不重发（已提交=%s）', async (committed) => {
  vi.useFakeTimers()
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
  const { createInitialGame } = await import('../src/game/state.ts')
  const { startTrainingWithSupport } = await import('../src/game/actions.ts')
  const game = createInitialGame(38)
  game.trainingPoints = 10
  const playerId = game.roster[0].id
  const serverGame = structuredClone(game)
  if (committed) expect(startTrainingWithSupport(serverGame, playerId, 42, [], 10, false).ok).toBe(true)
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/login') return Response.json({ token: 'test-token', user: { id: '1', username: 'u' }, game, revision: 1 })
    if (url === '/api/training/start') return stallRequest(init!)
    if (url === '/api/game') return Response.json({ game: serverGame, revision: committed ? 2 : 1 })
    throw new Error('unexpected request: ' + url)
  })
  vi.stubGlobal('fetch', fetchMock)
  const online = await import('../src/online.ts')
  const handler = vi.fn()
  online.setRemoteGameHandler(handler)
  await online.loginOnline('u', 'password')
  const op = online.startBatchTrainingRoundOnline(playerId, [], 10, () => true)
  const result = committed ? expect(op).resolves.toBe('started') : expect(op).rejects.toThrow('开训结果尚未确认')
  await vi.advanceTimersByTimeAsync(25_000)
  await result
  expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(['/api/login', '/api/training/start', '/api/game'])
  expect(handler).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ trainingPoints: committed ? 0 : 10 }))
  if (committed) {
    await expect(online.startBatchTrainingRoundOnline(playerId, [], 10, () => true)).resolves.toBe('resumed')
    expect(fetchMock).toHaveBeenCalledTimes(3)
  }
})

it.each([true, false])('开训返回已有培养时采用%s权威快照继续，不重复扣点', async (inline) => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
  const { createInitialGame } = await import('../src/game/state.ts')
  const { startTrainingWithSupport } = await import('../src/game/actions.ts')
  const local = createInitialGame(46)
  local.trainingPoints = 10
  const playerId = local.roster[0].id
  const server = structuredClone(local)
  expect(startTrainingWithSupport(server, playerId, 123, [], 10, false).ok).toBe(true)
  server.training[playerId].action = 7
  const fetchMock = vi.fn(async (url: string) => {
    if (url === '/api/login') return Response.json({ token: 'token', user: { id: '1', username: 'u' }, game: local, revision: 1 })
    if (url === '/api/training/start') return Response.json({ error: '该球员已有一轮培养', ...(inline ? { game: server, revision: 2 } : {}) }, { status: 400 })
    if (url === '/api/game') return Response.json({ game: server, revision: 2 })
    throw new Error('unexpected request: ' + url)
  })
  vi.stubGlobal('fetch', fetchMock)
  const online = await import('../src/online.ts')
  const handler = vi.fn()
  online.setRemoteGameHandler(handler)
  await online.loginOnline('u', 'password')
  await expect(online.startBatchTrainingRoundOnline(playerId, [], 10, () => true)).resolves.toBe('resumed')
  expect(handler).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ trainingPoints: 0, training: expect.objectContaining({ [playerId]: expect.objectContaining({ action: 7, seed: 123 }) }) }))
  expect(online.onlineState.revision).toBe(2)
  expect(fetchMock.mock.calls.filter(([url]) => url === '/api/training/start')).toHaveLength(1)
  expect(fetchMock.mock.calls.filter(([url]) => url === '/api/game')).toHaveLength(inline ? 0 : 1)
})

it('服务器的已有培养错误若无法确认真实会话，不重复开训或伪报继续', async () => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
  const { createInitialGame } = await import('../src/game/state.ts')
  const game = createInitialGame(49)
  const fetchMock = vi.fn(async (url: string) => {
    if (url === '/api/login') return Response.json({ token: 'token', user: { id: '1', username: 'u' }, game, revision: 1 })
    if (url === '/api/training/start') return Response.json({ error: '该球员已有一轮培养' }, { status: 400 })
    if (url === '/api/game') return Response.json({ game, revision: 1 })
    throw new Error('unexpected request: ' + url)
  })
  vi.stubGlobal('fetch', fetchMock)
  const online = await import('../src/online.ts')
  await online.loginOnline('u', 'password')
  await expect(online.startBatchTrainingRoundOnline(game.roster[0].id, [], 0, () => true)).rejects.toThrow('该球员已有一轮培养')
  expect(fetchMock.mock.calls.filter(([url]) => url === '/api/training/start')).toHaveLength(1)
})

it('批量开训前同步快照已有培养时先更新页面，再继续该轮', async () => {
  vi.stubGlobal('window', { setTimeout, clearTimeout })
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
  const { createInitialGame, saveGame } = await import('../src/game/state.ts')
  const { startTrainingWithSupport } = await import('../src/game/actions.ts')
  const initial = createInitialGame(47)
  const playerId = initial.roster[0].id
  const saved = structuredClone(initial)
  expect(startTrainingWithSupport(saved, playerId, 56, [], 0, false).ok).toBe(true)
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/login') return Response.json({ token: 'token', user: { id: '1', username: 'u' }, game: initial, revision: 1 })
    if (url === '/api/game' && init?.method === 'PUT') return Response.json({ ok: true, revision: 2, updatedAt: Date.now() })
    throw new Error('unexpected request: ' + url)
  })
  vi.stubGlobal('fetch', fetchMock)
  const online = await import('../src/online.ts')
  const handler = vi.fn()
  online.setRemoteGameHandler(handler)
  await online.loginOnline('u', 'password')
  saveGame(saved)
  await expect(online.startBatchTrainingRoundOnline(playerId, [], 0, () => true)).resolves.toBe('resumed')
  expect(handler).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ training: expect.objectContaining({ [playerId]: expect.objectContaining({ seed: 56 }) }) }))
  expect(fetchMock.mock.calls.filter(([url]) => url === '/api/training/start')).toHaveLength(0)
})

it('批量确认先读取服务器状态，终止时提交确认过的清单和版本', async () => {
  vi.stubGlobal('window', { setTimeout, clearTimeout })
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
  const { createInitialGame } = await import('../src/game/state.ts')
  const { startTrainingWithSupport } = await import('../src/game/actions.ts')
  const { cancelUnfinishedTraining, unfinishedTrainingSnapshot } = await import('../src/game/batch-training.ts')
  const local = createInitialGame(48)
  const server = structuredClone(local)
  const playerId = server.roster[0].id
  expect(startTrainingWithSupport(server, playerId, 57, [], 0, false).ok).toBe(true)
  const sessions = unfinishedTrainingSnapshot(server)
  const after = structuredClone(server)
  expect(cancelUnfinishedTraining(after, sessions).ok).toBe(true)
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/login') return Response.json({ token: 'token', user: { id: '1', username: 'u' }, game: local, revision: 1 })
    if (url === '/api/game') return Response.json({ game: server, revision: 2 })
    if (url === '/api/training/cancel-unfinished') {
      expect(JSON.parse(String(init?.body))).toEqual({ sessions, baseRevision: 2 })
      return Response.json({ game: after, revision: 3 })
    }
    throw new Error('unexpected request: ' + url)
  })
  vi.stubGlobal('fetch', fetchMock)
  const online = await import('../src/online.ts')
  const handler = vi.fn()
  online.setRemoteGameHandler(handler)
  await online.loginOnline('u', 'password')
  await online.prepareBatchTrainingOnline()
  expect(handler).toHaveBeenLastCalledWith(expect.objectContaining({ training: expect.objectContaining({ [playerId]: expect.objectContaining({ seed: 57 }) }) }))
  await online.cancelBatchUnfinishedOnline(sessions, online.onlineState.revision)
  expect(handler).toHaveBeenLastCalledWith(expect.objectContaining({ training: {} }))
  expect(online.onlineState.revision).toBe(3)
  expect(fetchMock.mock.calls.filter(([url]) => url === '/api/training/start')).toHaveLength(0)
})

it('批量培养中间进度合并到结算存档，等待同步期间停止不再开新一轮', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('window', { setTimeout, clearTimeout })
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
  const { createInitialGame, saveGame } = await import('../src/game/state.ts')
  const game = createInitialGame(38)
  const playerId = game.roster[0].id
  let release!: (response: Response) => void
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/login') return Response.json({ token: 'test-token', user: { id: '1', username: 'u' }, game, revision: 1 })
    if (url === '/api/game' && init?.method === 'PUT') return new Promise<Response>(resolve => { release = resolve })
    throw new Error('unexpected request: ' + url)
  })
  vi.stubGlobal('fetch', fetchMock)
  const online = await import('../src/online.ts')
  await online.loginOnline('u', 'password')
  for (let i = 0; i < 10; ++i) {
    saveGame(game, 4000)
    await vi.advanceTimersByTimeAsync(200)
  }
  expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(['/api/login'])
  saveGame({ ...game, clubName: '最终快照' })
  let running = true
  const result = expect(online.startBatchTrainingRoundOnline(playerId, [], 0, () => running)).rejects.toThrow('操作已取消')
  await vi.advanceTimersByTimeAsync(0)
  expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body)).game.clubName).toBe('最终快照')
  running = false
  release(Response.json({ ok: true, revision: 2, updatedAt: Date.now() }))
  await result
  expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(['/api/login', '/api/game'])
})

it('409 局部卡片补丁不推进版本，随后同版本 SSE 战术补丁仍会应用并用于下一次保存', async () => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
  vi.stubGlobal('EventSource', FakeEvents)
  const { createInitialGame, saveGame } = await import('../src/game/state.ts')
  const game = createInitialGame(53)
  const tactical = structuredClone(game.lineup)
  tactical.tactics.tempo = tactical.tactics.tempo === 'fast' ? 'slow' : 'fast'
  let putBody: Record<string, any> = {}
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/login') return Response.json({ token: 'token', user: { id: '1', username: 'u' }, game, revision: 1 })
    if (url === '/api/cards/recycle') return Response.json({
      error: '存档已变化，请重新预览球员卡', revision: 2, baseRevision: 1, patchComplete: false,
      patch: { cards: {}, trainingPoints: 7 },
    }, { status: 409 })
    if (url === '/api/game' && init?.method === 'PUT') {
      putBody = JSON.parse(String(init.body)) as Record<string, any>
      return Response.json({ ok: true, revision: 3, updatedAt: Date.now(), patchComplete: true, patch: { players: [] } })
    }
    if (url === '/api/game') return Response.json({ error: '不应整档 GET' }, { status: 500 })
    throw new Error('unexpected request: ' + url)
  })
  vi.stubGlobal('fetch', fetchMock)
  const online = await import('../src/online.ts')
  const handler = vi.fn()
  online.setRemoteGameHandler(handler)
  await online.loginOnline('u', 'password')
  await expect(online.recycleCardsOnline(['missing-card'], 1)).rejects.toThrow('存档已变化')
  expect(online.onlineState.revision).toBe(1)
  expect(fetchMock.mock.calls.filter(([url]) => url === '/api/game')).toHaveLength(0)

  FakeEvents.current.emit({ type: 'state-patch', baseRevision: 1, revision: 2, patch: { lineup: tactical } })
  expect(online.onlineState.revision).toBe(2)
  const next = handler.mock.calls.at(-1)![0] as import('../src/game/types.ts').GameState
  expect(next.lineup.tactics.tempo).toBe(tactical.tactics.tempo)
  saveGame(next)
  await online.flushOnlineNow()
  expect(putBody.baseRevision).toBe(2)
  expect(putBody.game.lineup.tactics.tempo).toBe(tactical.tactics.tempo)
})

it('设施升级确认补丁直接生效，无需重拉全档', async () => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
  const { createInitialGame } = await import('../src/game/state.ts')
  const game = createInitialGame(57)
  const economy = { ...game.economy!, stadium: game.economy!.stadium + 1 }
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/login') return Response.json({ token: 'token', user: { id: '1', username: 'u' }, game, revision: 7 })
    if (url === '/api/club/upgrade') {
      expect(JSON.parse(String(init?.body))).toEqual({ facilityId: 'stadium', baseRevision: 7 })
      return Response.json({ ok: true, revision: 8, baseRevision: 7, patchComplete: true, patch: { economy } })
    }
    throw new Error('unexpected request: ' + url)
  })
  vi.stubGlobal('fetch', fetchMock)
  const online = await import('../src/online.ts')
  await online.loginOnline('u', 'password')
  expect((await online.upgradeFacilityOnline('stadium')).economy).toEqual(economy)
  expect(online.onlineState.revision).toBe(8)
  expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(['/api/login', '/api/club/upgrade'])
})

it('轮末结算响应中断后通过保存的请求恢复，并采用服务器回执', async () => {
  const local = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => local.get(key) ?? null,
    setItem: (key: string, value: string) => local.set(key, value),
    removeItem: (key: string) => local.delete(key),
  })
  const { createInitialGame } = await import('../src/game/state.ts')
  const { readPendingTrainingSettlement } = await import('../src/game/training-checkpoint.ts')
  const game = createInitialGame(61)
  const playerId = game.roster[0].id
  const pending = {
    playerId, session: { playerId, seed: 12, startedAt: 17, action: 30, completed: true },
    cardId: 'card-1', requestId: 'confirmed-round', recycleRule: { enabled: true, maxCa: 500 },
  }
  const attempts: unknown[] = []
  let offline = true
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (url === '/api/login') return Response.json({ token: 'token', user: { id: '1', username: 'u' }, game, revision: 1 })
    if (url === '/api/game') {
      if (offline) return Response.json({ error: '暂时离线' }, { status: 503 })
      return Response.json({ user: { id: '1', username: 'u' }, game, revision: 1 })
    }
    if (url === '/api/training/settle-round') {
      attempts.push(JSON.parse(String(init?.body)))
      if (offline) throw new TypeError('network disconnected')
      return Response.json({
        ok: true, revision: 2, baseRevision: 1, patchComplete: true,
        patch: { trainingDelete: [playerId], cardSeq: 3 },
        recovery: { cardId: 'card-3', recycled: false, points: 0, ca: 510 },
      })
    }
    throw new Error('unexpected request: ' + url)
  })
  const online = await import('../src/online.ts')
  await online.loginOnline('u', 'password')
  await expect(online.settleBatchTrainingRoundOnline(pending)).rejects.toThrow('network disconnected')
  expect(readPendingTrainingSettlement(game, '2')).toBeNull()
  expect(readPendingTrainingSettlement({ ...game, season: { ...game.season, index: 2 } }, '1')).toBeNull()

  offline = false
  const restored = (await online.initOnline())!
  const restoredPending = readPendingTrainingSettlement(restored, '1')
  expect(restoredPending).toEqual(pending)
  expect(await online.settleBatchTrainingRoundOnline(restoredPending!)).toEqual({ cardId: 'card-3', recycled: false, points: 0, ca: 510 })
  expect(attempts[1]).toEqual(attempts[0])
  expect(readPendingTrainingSettlement(restored, '1')).toBeNull()
})

it('纯精力恢复造成的 PUT revision 跳号只合并轻量回执，不触发整档 GET', async () => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
  vi.stubGlobal('EventSource', FakeEvents)
  const { createInitialGame, saveGame } = await import('../src/game/state.ts')
  const game = createInitialGame(52)
  const playerId = game.roster[0].id
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/login') return Response.json({ token: 'token', user: { id: '1', username: 'u' }, game, revision: 1 })
    if (url === '/api/game' && init?.method === 'PUT') return Response.json({
      ok: true, revision: 3, baseRevision: 1,
      patch: { players: [{ id: playerId, energy: 42, energyAt: 123, condition: 88, recoveryAt: null, unhappy: null }], trainingPoints: 7 },
    })
    if (url === '/api/game') return Response.json({ error: '不应整档恢复' }, { status: 500 })
    throw new Error('unexpected request: ' + url)
  })
  vi.stubGlobal('fetch', fetchMock)
  const online = await import('../src/online.ts')
  const handler = vi.fn()
  online.setRemoteGameHandler(handler)
  await online.loginOnline('u', 'password')
  saveGame(game)
  await online.flushOnlineNow()
  expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(['/api/login', '/api/game'])
  expect(online.onlineState.revision).toBe(3)
  expect(handler).toHaveBeenLastCalledWith(expect.objectContaining({
    roster: expect.arrayContaining([expect.objectContaining({ id: playerId, energy: 42 })]),
    trainingPoints: 7,
  }))
})

it('另一设备更新冲突拉回最新存档后清空错误、丢弃过期队列，并恢复青训招募位置保存', async () => {
  vi.stubGlobal('window', { setTimeout, clearTimeout })
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
  vi.stubGlobal('EventSource', FakeEvents)
  const { createInitialGame, saveGame } = await import('../src/game/state.ts')
  const game = createInitialGame(33)
  const serverLatest = { ...structuredClone(game), clubName: '另一设备最新档' }
  const afterYouth = { ...structuredClone(serverLatest), clubName: '已保存青训招募' }
  let releasePut!: (response: Response) => void
  let putCalls = 0
  let youthBody: Record<string, unknown> | null = null
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/login') return Response.json({ token: 'tok', user: { id: '1', username: 'u' }, revision: 1, game })
    if (url === '/api/game' && init?.method === 'PUT') {
      putCalls++
      return new Promise<Response>((resolve) => { releasePut = resolve })
    }
    if (url === '/api/game') return Response.json({ game: serverLatest, revision: 5 })
    if (url === '/api/youth/action') {
      youthBody = JSON.parse(String(init!.body)) as Record<string, unknown>
      return Response.json({ ok: true, revision: 6, game: afterYouth })
    }
    return Response.json({})
  })
  vi.stubGlobal('fetch', fetchMock)
  const online = await import('../src/online.ts')
  const handler = vi.fn()
  online.setRemoteGameHandler(handler)
  await online.loginOnline('u', 'password')

  // 触发后台保存；在途期间再排队一份基于旧版本的修改。
  saveGame({ ...game, clubName: '本地旧修改1' })
  const flushing = online.flushOnlineNow()
  await vi.waitFor(() => expect(releasePut).toBeDefined())
  saveGame({ ...game, clubName: '本地旧修改2' })
  releasePut(Response.json({ error: '存档已在另一设备更新' }, { status: 409 }))
  await flushing

  expect(online.onlineState.error).toBe('')
  expect(online.onlineState.revision).toBe(5)
  expect(putCalls).toBe(1)
  expect(handler).toHaveBeenLastCalledWith(expect.objectContaining({ clubName: '另一设备最新档' }))

  // 不刷新页面即可直接提交青训招募位置，且携带拉回后的最新版本号。
  const saved = await online.youthActionOnline({ action: 'recruit_position', position: 'RWF' })
  expect(youthBody).toEqual({ action: 'recruit_position', position: 'RWF', baseRevision: 5 })
  expect(online.onlineState.revision).toBe(6)
  expect(online.onlineState.error).toBe('')
  expect(saved.clubName).toBe('已保存青训招募')
})

it('冲突即时恢复失败时保留错误提示，待后续 SSE 同步权威存档后再解除阻塞', async () => {
  vi.stubGlobal('window', { setTimeout, clearTimeout })
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
  vi.stubGlobal('EventSource', FakeEvents)
  const { createInitialGame, saveGame } = await import('../src/game/state.ts')
  const game = createInitialGame(44)
  const serverLatest = { ...structuredClone(game), clubName: 'SSE恢复最新档' }
  let youthCalls = 0
  let lastYouthBaseRevision = 0
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/login') return Response.json({ token: 'tok', user: { id: '1', username: 'u' }, revision: 1, game })
    if (url === '/api/game' && init?.method === 'PUT') return Response.json({ error: '存档已在另一设备更新' }, { status: 409 })
    if (url === '/api/game') return Response.json({ error: '服务暂时不可用' }, { status: 503 })
    if (url === '/api/youth/action') {
      youthCalls++
      lastYouthBaseRevision = (JSON.parse(String(init!.body)) as { baseRevision: number }).baseRevision
      return Response.json({ ok: true, revision: 5, game: serverLatest })
    }
    return Response.json({})
  }))
  const online = await import('../src/online.ts')
  await online.loginOnline('u', 'password')
  saveGame(game)
  await online.flushOnlineNow()

  expect(online.onlineState.error).toBe('存档已在另一设备更新')
  await expect(online.youthActionOnline({ action: 'recruit_position', position: 'DMF' })).rejects.toThrow('存档已在另一设备更新')
  expect(youthCalls).toBe(0)

  // 后续 SSE 收到权威状态后自动清除冲突错误，恢复青训操作。
  FakeEvents.current.emit({ type: 'state', revision: 4, game: serverLatest })
  expect(online.onlineState.error).toBe('')
  expect(online.onlineState.revision).toBe(4)
  await online.youthActionOnline({ action: 'recruit_position', position: 'DMF' })
  expect(youthCalls).toBe(1)
  expect(lastYouthBaseRevision).toBe(4)
  expect(online.onlineState.revision).toBe(5)
})

it('联机共享存档 PUT /api/game 上传前剥离服务端权威大字段并压薄已入库战报，同时与真实服务器往返完整保留历史记录', async () => {
  const fs = await import('node:fs')
  const os = await import('node:os')
  const path = await import('node:path')
  const { createAppServer } = await import('../server/app.ts')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-slim-put-'))
  const srv = createAppServer({ dataDir: dir, tickMs: 0, registration: 'open' })
  await new Promise<void>((resolve) => srv.server.listen(0, '127.0.0.1', resolve))
  const { port } = srv.server.address() as { port: number }
  const baseUrl = `http://127.0.0.1:${port}`
  const realFetch = globalThis.fetch

  try {
    const reg = await realFetch(`${baseUrl}/api/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'slim_tester', password: 'password123' }),
    }).then((r) => r.json() as Promise<{ token: string; user: { id: string; username: string }; revision: number; game: import('../src/game/types.ts').GameState }>)
    const auth = { Authorization: `Bearer ${reg.token}`, 'Content-Type': 'application/json' }

    // 先写入一条完整挑战战报（模拟已入库历史战报，含大体积 playerStats）。
    const teamStats = { possession: 50, passes: 400, passesCompleted: 340, shots: 10, shotsOnTarget: 5, goals: 2, interceptions: 10, tackles: 14, fouls: 8, corners: 4, xg: 1.6, distance: 105000, yellowCards: 1, redCards: 0 }
    const oldRecord: import('../src/game/types.ts').MatchRecord = {
      id: 'm-friendly-old-1',
      seed: 101,
      createdAt: Date.now() - 10_000,
      seasonIndex: reg.game.season.index,
      durationSeconds: 90,
      isLeague: false,
      mode: 'friendly',
      homeId: 'player',
      awayId: 'opp-1',
      opponentId: 'opp-1',
      homeName: reg.game.clubName,
      awayName: '历史对手',
      score: { home: 3, away: 1 },
      result: 'win',
      stats: { home: teamStats, away: teamStats },
      playerStats: Array.from({ length: 22 }, (_, i) => ({ playerId: `p${i}`, name: `球员${i}`, side: i < 11 ? 'home' as const : 'away' as const, minutes: 90, goals: i === 0 ? 3 : 0, assists: 0, shots: 1, shotsOnTarget: 1, passes: 20, passesCompleted: 18, tackles: 1, interceptions: 1, saves: 0, xg: 0.2, xa: 0.1, distance: 10000, staminaLeft: 80, touches: 30, onMinute: 0, offMinute: 90, rating: 7.5 })),
      keyEvents: [],
      skillStats: [],
      failureStats: [],
      goalDetails: [],
      instructions: [],
      lineup: reg.game.lineup,
    }
    const seedPut = await realFetch(`${baseUrl}/api/game`, {
      method: 'PUT',
      headers: auth,
      body: JSON.stringify({ game: { ...reg.game, challengeHistory: [oldRecord] }, baseRevision: reg.revision }),
    })
    expect(seedPut.status).toBe(200)

    // 用 online.ts 正常登录，验证客户端 PUT /api/game 瘦身与真实服务器往返。
    const store = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => store.set(key, value),
      removeItem: (key: string) => store.delete(key),
    })
    vi.stubGlobal('window', { setTimeout, clearTimeout })
    vi.stubGlobal('EventSource', FakeEvents)

    let lastPutJson = ''
    let lastPutBytes = 0
    let lastPutEncoding = ''
    vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
      if (url === '/api/game' && init?.method === 'PUT') {
        const headers = init.headers as Record<string, string> | undefined
        lastPutEncoding = headers?.['Content-Encoding'] ?? ''
        if (init.body instanceof ArrayBuffer || ArrayBuffer.isView(init.body)) {
          const view = init.body instanceof ArrayBuffer
            ? new Uint8Array(init.body)
            : new Uint8Array(init.body.buffer, init.body.byteOffset, init.body.byteLength)
          lastPutBytes = view.byteLength
          lastPutJson = lastPutEncoding === 'gzip'
            ? gunzipSync(view).toString('utf8')
            : Buffer.from(view).toString('utf8')
        } else {
          lastPutJson = String(init.body ?? '')
          lastPutBytes = Buffer.byteLength(lastPutJson, 'utf8')
        }
      }
      return realFetch(`${baseUrl}${url}`, init)
    }))

    const { saveGame } = await import('../src/game/state.ts')
    const online = await import('../src/online.ts')
    const logged = await online.loginOnline('slim_tester', 'password123')
    const fullSize = JSON.stringify({ game: logged.game, baseRevision: logged.revision }).length

    // 再新增一条刚踢完的友谊赛记录并保存：旧战报应发轻量引用，新战报应全量发送，大字段应剥离。
    const freshRecord = { ...structuredClone(oldRecord), id: 'm-friendly-new-2', createdAt: Date.now(), awayName: '最新对手' }
    logged.game.challengeHistory = [freshRecord, ...logged.game.challengeHistory]
    saveGame(logged.game)
    await online.flushOnlineNow()

    expect(online.onlineState.error).toBe('')
    expect(lastPutEncoding).toBe('gzip')
    expect(lastPutBytes).toBeLessThan(lastPutJson.length)
    expect(lastPutJson.length).toBeLessThan(fullSize * 0.5)
    const sent = JSON.parse(lastPutJson) as { game: import('../src/game/types.ts').GameState }
    expect(sent.game.aiTeams).toEqual([])
    expect(sent.game.matchHistory).toEqual([])
    expect(sent.game.season.fixtures).toEqual([])
    expect(sent.game.world?.divisions).toEqual([])
    const sentOld = sent.game.challengeHistory.find((r) => r.id === 'm-friendly-old-1') as Record<string, unknown>
    const sentNew = sent.game.challengeHistory.find((r) => r.id === 'm-friendly-new-2') as Record<string, unknown>
    expect(sentOld.detailDeferred).toBe(true)
    expect(sentOld.playerStats).toBeUndefined()
    expect(Array.isArray(sentNew.playerStats)).toBe(true)

    // 紧接着升级球场，应正常成功；重新拉取服务器存档，旧战报与新战报及共享世界均完整保留。
    const upgraded = await online.upgradeFacilityOnline('stadium')
    expect(upgraded.economy?.stadium).toBeGreaterThanOrEqual(1)
    const verify = await realFetch(`${baseUrl}/api/game`, { headers: { Authorization: `Bearer ${reg.token}` } })
      .then((r) => r.json() as Promise<{ game: import('../src/game/types.ts').GameState }>)
    expect(verify.game.aiTeams.length).toBeGreaterThan(0)
    expect(verify.game.world?.divisions.length).toBeGreaterThan(0)
    const restoredOld = verify.game.challengeHistory.find((r) => r.id === 'm-friendly-old-1')!
    const restoredNew = verify.game.challengeHistory.find((r) => r.id === 'm-friendly-new-2')!
    expect(restoredOld.playerStats).toHaveLength(22)
    expect(restoredNew.playerStats).toHaveLength(22)
  } finally {
    await srv.shutdown()
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

it('单人开训 POST 超时但服务端已提交时直接恢复进行中回合，二次点击也不重复扣精力', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('window', { setTimeout, clearTimeout })
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
  vi.stubGlobal('EventSource', FakeEvents)
  const { createInitialGame } = await import('../src/game/state.ts')
  const { startTrainingWithSupport } = await import('../src/game/actions.ts')
  const { TRAINING_ENERGY_COST } = await import('../src/game/training.ts')
  const game = createInitialGame(61)
  const playerId = game.roster[0].id
  const initialEnergy = game.roster[0].energy ?? 100
  const serverGame = structuredClone(game)
  let serverRev = 1
  const requests: { url: string; body?: Record<string, unknown> }[] = []

  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/login') return Response.json({ token: 'tok', user: { id: '1', username: 'u' }, game, revision: 1 })
    if (url === '/api/training/start') {
      const parsed = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
      requests.push({ url, body: parsed })
      if (requests.length === 1) {
        expect(startTrainingWithSupport(serverGame, playerId, 77, [], 0, false).ok).toBe(true)
        serverRev = 2
        return stallRequest(init!)
      }
      return Response.json({ error: '该球员已有一轮培养', revision: serverRev, game: serverGame }, { status: 400 })
    }
    if (url === '/api/game') {
      requests.push({ url })
      // 模拟第一次恢复 GET 也短暂失败，迫使用户再次点击开始培养
      if (requests.filter((r) => r.url === '/api/game').length === 1) {
        return Response.json({ error: '服务暂时繁忙' }, { status: 503 })
      }
      return Response.json({ game: serverGame, revision: serverRev })
    }
    throw new Error('unexpected request: ' + url)
  }))

  const online = await import('../src/online.ts')
  const handler = vi.fn()
  online.setRemoteGameHandler(handler)
  await online.loginOnline('u', 'password')

  const firstAttempt = online.startTrainingOnline(playerId, [], 0)
  const firstOutcome = expect(firstAttempt).rejects.toThrow('服务器响应超时')
  await vi.advanceTimersByTimeAsync(25_000)
  await firstOutcome

  const secondResult = await online.startTrainingOnline(playerId, [], 0)
  const firstStart = requests.find((r) => r.url === '/api/training/start')!
  const secondStart = requests.filter((r) => r.url === '/api/training/start')[1]!
  expect(firstStart.body?.baseRevision).toBe(1)
  expect(typeof firstStart.body?.requestId).toBe('string')
  expect(secondStart.body?.requestId).toBe(firstStart.body?.requestId)
  expect(secondResult.training[playerId]?.completed).toBe(false)
  expect(secondResult.roster[0].energy).toBe(initialEnergy - TRAINING_ENERGY_COST)
  expect(online.onlineState.revision).toBe(2)
  expect(handler).toHaveBeenLastCalledWith(expect.objectContaining({
    training: expect.objectContaining({ [playerId]: expect.objectContaining({ completed: false }) }),
  }))

  // 超时后若紧接着的恢复 GET 能正常返回（例如服务端刚提交完），则直接确认成功并进入培养页
  const player2Id = game.roster[1].id
  let mode: 'timeout-and-recover' | 'fail' = 'timeout-and-recover'
  const secondFetch = fetch
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/training/start' && mode === 'timeout-and-recover') {
      expect(startTrainingWithSupport(serverGame, player2Id, 78, [], 0, false).ok).toBe(true)
      serverRev = 3
      return stallRequest(init!)
    }
    if (url === '/api/game' && mode === 'timeout-and-recover') {
      return Response.json({ game: serverGame, revision: serverRev })
    }
    return secondFetch(url, init)
  }))
  const recoverPromise = online.startTrainingOnline(player2Id, [], 0)
  await vi.advanceTimersByTimeAsync(25_000)
  const recovered = await recoverPromise
  expect(recovered.training[player2Id]?.completed).toBe(false)
  expect(online.onlineState.revision).toBe(3)
})

it('收到 revision 超前的 state-sync 时主动拉取权威存档，避免旧快照推进版本号后覆盖服务器', async () => {
  vi.stubGlobal('window', { setTimeout, clearTimeout })
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
  vi.stubGlobal('EventSource', FakeEvents)
  const { createInitialGame } = await import('../src/game/state.ts')
  const game = createInitialGame(73)
  const latest = { ...structuredClone(game), clubName: '已更新最新队名' }
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url === '/api/login') return Response.json({ token: 'tok', user: { id: '1', username: 'u' }, game, revision: 2 })
    if (url === '/api/game') return Response.json({ game: latest, revision: 5 })
    throw new Error('unexpected request: ' + url)
  }))
  const online = await import('../src/online.ts')
  const handler = vi.fn()
  online.setRemoteGameHandler(handler)
  await online.loginOnline('u', 'password')
  expect(online.onlineState.revision).toBe(2)

  FakeEvents.current.emit({ type: 'state-sync', revision: 5, serverTime: Date.now() })
  await vi.waitFor(() => expect(online.onlineState.revision).toBe(5))
  expect(handler).toHaveBeenCalledWith(expect.objectContaining({ clubName: '已更新最新队名' }))
})

it.each([200, 409])('后台 PUT 超时中断后，后续买人会原版本重送一次（重送结果 %i）并自动解锁', async (retryStatus) => {
  vi.useFakeTimers()
  vi.stubGlobal('window', { setTimeout, clearTimeout })
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
  vi.stubGlobal('EventSource', FakeEvents)
  const { createInitialGame, saveGame } = await import('../src/game/state.ts')
  const game = createInitialGame(88)
  const afterBuy = { ...structuredClone(game), clubName: '买人成功后的权威档' }
  let putCount = 0
  let buyCount = 0
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/login') return Response.json({ token: 'tok', user: { id: '1', username: 'u' }, game, revision: 1 })
    if (url === '/api/game' && init?.method === 'PUT') {
      putCount++
      if (putCount === 1) return stallRequest(init!)
      if (retryStatus === 409) return Response.json({ error: '存档已在另一设备更新', revision: 2, game }, { status: 409 })
      return Response.json({ ok: true, revision: 2, updatedAt: Date.now() })
    }
    if (url === '/api/transfer/ai-buy') {
      buyCount++
      return Response.json({ ok: true, revision: 3, game: afterBuy })
    }
    throw new Error('unexpected request: ' + url)
  }))
  const online = await import('../src/online.ts')
  await online.loginOnline('u', 'password')

  // 1. 后台 PUT 超时：记录 interruptedSave 和超时错误
  saveGame(game)
  await vi.advanceTimersByTimeAsync(25_000)
  expect(putCount).toBe(1)
  expect(online.onlineState.error).toContain('超时')

  // 2. 稍后玩家发起向 AI 买人：自动用原版本重送一次中断存档并恢复，不再永久锁死
  const bought = await online.buyFromAIClubOnline({ teamId: 'ai_01', playerId: 'p1', offer: 100000, goal: 'promotion', role: 'first-team' })
  expect(putCount).toBe(2)
  expect(buyCount).toBe(1)
  expect(online.onlineState.error).toBe('')
  expect(online.onlineState.revision).toBe(3)
  expect(bought.clubName).toBe('买人成功后的权威档')
})

it('PUT 返回非另一设备类 409（如锁阵）并拉回权威存档后清空错误，不再阻塞后续买人', async () => {
  vi.stubGlobal('window', { setTimeout, clearTimeout })
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
  vi.stubGlobal('EventSource', FakeEvents)
  const { createInitialGame, saveGame } = await import('../src/game/state.ts')
  const game = createInitialGame(91)
  const serverLatest = { ...structuredClone(game), clubName: '锁阵回滚后的权威档' }
  const afterBuy = { ...structuredClone(serverLatest), clubName: '买人成功' }
  let buyCount = 0
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/login') return Response.json({ token: 'tok', user: { id: '1', username: 'u' }, game, revision: 1 })
    if (url === '/api/game' && init?.method === 'PUT') {
      return Response.json({ error: '阵容已锁定：开赛前 30 分钟内不能修改，比赛由服务器自动结算' }, { status: 409 })
    }
    if (url === '/api/game') return Response.json({ game: serverLatest, revision: 2 })
    if (url === '/api/transfer/ai-buy') {
      buyCount++
      return Response.json({ ok: true, revision: 3, game: afterBuy })
    }
    throw new Error('unexpected request: ' + url)
  }))
  const online = await import('../src/online.ts')
  const handler = vi.fn()
  online.setRemoteGameHandler(handler)
  await online.loginOnline('u', 'password')

  saveGame(game)
  await online.flushOnlineNow()
  expect(online.onlineState.error).toBe('')
  expect(online.onlineState.revision).toBe(2)
  expect(handler).toHaveBeenLastCalledWith(expect.objectContaining({ clubName: '锁阵回滚后的权威档' }))

  const bought = await online.buyFromAIClubOnline({ teamId: 'ai_01', playerId: 'p1', offer: 100000, goal: 'promotion', role: 'first-team' })
  expect(buyCount).toBe(1)
  expect(bought.clubName).toBe('买人成功')
})

it('精简模式还原同赛区 AI 球员底表字段，且未还原的精简球员调用 untrainedPlayer 也不再因缺少 basePositions 崩溃', async () => {
  const { createInitialGame } = await import('../src/game/state.ts')
  const { projectAiTeam } = await import('../server/state-sync.ts')
  const { untrainedPlayer } = await import('../src/game/cards.ts')
  const { wageForPlayer } = await import('../src/game/wages.ts')
  const online = await import('../src/online.ts')

  const game = createInitialGame(97)
  const rawTeam = structuredClone(game.aiTeams[0])
  const trained = rawTeam.players[0]
  trained.version = 1
  trained.attrs = { ...trained.attrs, passing: trained.attrs.passing + 50 }
  trained.baseSkills = [...trained.skills]
  const slimTeam = projectAiTeam(rawTeam, true)
  const slimTrained = slimTeam.players[0]
  expect(slimTrained.basePositions).toBeUndefined()
  expect(slimTrained.baseDetailedPositions).toBeUndefined()

  // 未经过 hydrateOnlineGame 直接调用 untrainedPlayer 也不崩溃，并保留正确位置和薪资
  const directBase = untrainedPlayer(slimTrained)
  expect(directBase.positions).toEqual(rawTeam.players[0].basePositions)
  expect(wageForPlayer(directBase)).toBe(wageForPlayer(untrainedPlayer(rawTeam.players[0])))

  // 经过 hydrateOnlineGame 后所有被精简省略的 base* 字段都会还原
  const hydrated = online.hydrateOnlineGame({ ...structuredClone(game), aiTeams: [structuredClone(slimTeam)] })
  for (let i = 0; i < rawTeam.players.length; i++) {
    const p = hydrated.aiTeams[0].players[i]
    expect(p.baseAttrs).toEqual(rawTeam.players[i].baseAttrs)
    expect(p.basePositions).toEqual(rawTeam.players[i].basePositions)
    expect(p.basePersonality).toEqual(rawTeam.players[i].basePersonality)
    expect(p.baseDetailedPositions).toEqual(rawTeam.players[i].baseDetailedPositions)
    expect(() => untrainedPlayer(p)).not.toThrow()
  }
})

it('非 409 后台保存报错在权威同步恢复后自动清空，不再锁死后续操作', async () => {
  vi.stubGlobal('window', { setTimeout, clearTimeout })
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
  vi.stubGlobal('EventSource', FakeEvents)
  const { createInitialGame, saveGame } = await import('../src/game/state.ts')
  const game = createInitialGame(98)
  const afterYouth = { ...structuredClone(game), clubName: '恢复后保存成功' }
  let youthCalls = 0
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/login') return Response.json({ token: 'tok', user: { id: '1', username: 'u' }, revision: 1, game })
    if (url === '/api/game' && init?.method === 'PUT') return Response.json({ error: '服务器内部错误' }, { status: 500 })
    if (url === '/api/youth/action') {
      youthCalls++
      return Response.json({ ok: true, revision: 3, game: afterYouth })
    }
    return Response.json({})
  }))
  const online = await import('../src/online.ts')
  await online.loginOnline('u', 'password')

  saveGame(game)
  await online.flushOnlineNow()
  expect(online.onlineState.error).toBe('服务器内部错误')

  // SSE 推来权威状态补丁推进版本后，旧的非 409 保存报错应自动清除
  FakeEvents.current.emit({ type: 'state-patch', baseRevision: 1, revision: 2, patch: { clubName: '权威补丁队名' } })
  expect(online.onlineState.error).toBe('')
  expect(online.onlineState.revision).toBe(2)

  const saved = await online.youthActionOnline({ action: 'recruit_position', position: 'DMF' })
  expect(youthCalls).toBe(1)
  expect(saved.clubName).toBe('恢复后保存成功')
})

it('requireSyncedOnline 遇到排队 PUT 502 快败时当次自动原版本重试一次并恢复轮末结算', async () => {
  const local = new Map<string, string>()
  vi.stubGlobal('window', { setTimeout, clearTimeout })
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => local.get(key) ?? null,
    setItem: (key: string, value: string) => local.set(key, value),
    removeItem: (key: string) => local.delete(key),
  })
  const { createInitialGame, saveGame } = await import('../src/game/state.ts')
  const game = createInitialGame(99)
  const playerId = game.roster[0].id
  let putAttempts = 0
  const putRevisions: number[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/login') return Response.json({ token: 'tok', user: { id: '1', username: 'u' }, revision: 1, game })
    if (url === '/api/game' && init?.method === 'PUT') {
      putAttempts++
      putRevisions.push((JSON.parse(String(init.body)) as { baseRevision: number }).baseRevision)
      if (putAttempts === 1) return Response.json({ error: 'Bad Gateway' }, { status: 502 })
      return Response.json({ ok: true, revision: 2, updatedAt: Date.now() })
    }
    if (url === '/api/training/settle-round') {
      const body = JSON.parse(String(init?.body ?? '{}')) as { baseRevision: number }
      expect(body.baseRevision).toBe(2)
      return Response.json({
        ok: true, revision: 3, baseRevision: 2, patchComplete: true,
        patch: { trainingDelete: [playerId], cardSeq: 2 },
        recovery: { cardId: 'card-2', recycled: false, points: 0, ca: 520 },
      })
    }
    throw new Error('unexpected request: ' + url)
  }))
  const online = await import('../src/online.ts')
  await online.loginOnline('u', 'password')

  saveGame(game)
  const receipt = await online.settleBatchTrainingRoundOnline({
    playerId,
    session: { playerId, seed: 1, startedAt: 2, action: 30, completed: true },
    cardId: 'card-preview',
    requestId: 'settle-502-retry',
    recycleRule: { enabled: false, maxCa: 500 },
  })
  expect(putAttempts).toBe(2)
  expect(putRevisions).toEqual([1, 1])
  expect(receipt).toEqual({ cardId: 'card-2', recycled: false, points: 0, ca: 520 })
  expect(online.onlineState.error).toBe('')
  expect(online.onlineState.revision).toBe(3)
})

it('resolveTrainingStartConflict 在存在陈旧排队保存时仍能识别服务端已开训并丢弃旧队列', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('window', { setTimeout, clearTimeout })
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
  const { createInitialGame, saveGame } = await import('../src/game/state.ts')
  const { startTrainingWithSupport } = await import('../src/game/actions.ts')
  const game = createInitialGame(100)
  const playerId = game.roster[0].id
  const serverGame = structuredClone(game)
  expect(startTrainingWithSupport(serverGame, playerId, 88, [], 0, false).ok).toBe(true)
  let putCalls = 0
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/login') return Response.json({ token: 'tok', user: { id: '1', username: 'u' }, revision: 1, game })
    if (url === '/api/training/start') {
      // 在开训请求在途时模拟本地其他操作排队了基于 rev 1 的旧保存（超时恢复发生时仍在 pendingGame 队列中）
      saveGame({ ...game, clubName: '陈旧本地队列' }, 30_000)
      return stallRequest(init!)
    }
    if (url === '/api/game' && init?.method === 'PUT') {
      putCalls++
      return Response.json({ ok: true, revision: 99, updatedAt: Date.now() })
    }
    if (url === '/api/game') return Response.json({ game: serverGame, revision: 2 })
    throw new Error('unexpected request: ' + url)
  }))
  const online = await import('../src/online.ts')
  const handler = vi.fn()
  online.setRemoteGameHandler(handler)
  await online.loginOnline('u', 'password')

  const started = online.startBatchTrainingRoundOnline(playerId, [], 0, () => true)
  await vi.advanceTimersByTimeAsync(25_000)
  await expect(started).resolves.toBe('started')
  await vi.advanceTimersByTimeAsync(35_000)
  expect(online.onlineState.revision).toBe(2)
  expect(putCalls).toBe(0)
  expect(handler).toHaveBeenLastCalledWith(expect.objectContaining({
    training: expect.objectContaining({ [playerId]: expect.objectContaining({ seed: 88, completed: false }) }),
  }))
})

it('同版本 SSE state 无直播变更时不覆盖本地进度，且本端在途动作的同源 state-sync 不抢跑整档 GET', async () => {
  vi.stubGlobal('window', { setTimeout, clearTimeout })
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
  vi.stubGlobal('EventSource', FakeEvents)
  const { createInitialGame } = await import('../src/game/state.ts')
  const { startTrainingWithSupport } = await import('../src/game/actions.ts')
  const game = createInitialGame(101)
  const playerId = game.roster[0].id
  const withTraining = structuredClone(game)
  expect(startTrainingWithSupport(withTraining, playerId, 66, [], 0, false).ok).toBe(true)

  let releaseStart!: (res: Response) => void
  let startClientId = ''
  let gameGetCalls = 0
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/login') return Response.json({ token: 'tok', user: { id: '1', username: 'u' }, revision: 3, game })
    if (url === '/api/training/start') {
      startClientId = (init?.headers as Record<string, string>)['X-FM-Client'] ?? ''
      return new Promise<Response>((resolve) => { releaseStart = resolve })
    }
    if (url === '/api/game') {
      gameGetCalls++
      return Response.json({ game: withTraining, revision: 4 })
    }
    throw new Error('unexpected request: ' + url)
  }))
  const online = await import('../src/online.ts')
  const handler = vi.fn()
  online.setRemoteGameHandler(handler)
  await online.loginOnline('u', 'password')

  // 1. 同版本 SSE state 且直播快照未变 -> 不调用 remoteGameHandler 覆写本地批量进度
  FakeEvents.current.emit({ type: 'state', revision: 3, game: structuredClone(game) })
  expect(handler).not.toHaveBeenCalled()

  // 2. 同版本 SSE state 带有新的开球直播 -> 仍必须下发给页面
  const withLive = structuredClone(game)
  withLive.activeMatch = {
    startedAt: 123456,
    preplayed: true,
    context: { isLeague: true, fixtureId: 'fx-1', homeAway: 'home', opponentId: 'ai_01', opponentName: '对手' },
  } as unknown as import('../src/game/types.ts').GameState['activeMatch']
  FakeEvents.current.emit({ type: 'state', revision: 3, game: withLive })
  expect(handler).toHaveBeenCalledOnce()

  // 3. 本端 POST /api/training/start 在途时，同源 SSE state-sync 先到 -> 不抢跑整档 GET /api/game
  const startOp = online.startBatchTrainingRoundOnline(playerId, [], 0, () => true)
  await vi.waitFor(() => expect(releaseStart).toBeDefined())
  expect(startClientId).toBeTruthy()
  FakeEvents.current.emit({ type: 'state-sync', revision: 4, source: startClientId, serverTime: Date.now() })
  expect(gameGetCalls).toBe(0)
  releaseStart(Response.json({
    ok: true, revision: 4, baseRevision: 3, patchComplete: true,
    patch: { training: { [playerId]: withTraining.training[playerId] } },
  }))
  await expect(startOp).resolves.toBe('started')
  expect(gameGetCalls).toBe(0)
  expect(online.onlineState.revision).toBe(4)
})

it('isBatchRetryableOnlineError 准确区分可自动重试错误与终止类错误', async () => {
  const online = await import('../src/online.ts')
  expect(online.isBatchRetryableOnlineError(new online.OnlineUncertainError('超时'))).toBe(true)
  expect(online.isBatchRetryableOnlineError(new TypeError('Failed to fetch'))).toBe(true)
  expect(online.isBatchRetryableOnlineError(new online.TrainingSettlementClosedError('已关闭'))).toBe(false)
  expect(online.isBatchRetryableOnlineError(new Error('精力不足'))).toBe(false)
})

it('友谊赛达到 40 场上限后重复挑战同一对手生成不撞车的种子，且上传时不会把新同 id 战报误压成 detailDeferred', async () => {
  const { createInitialGame, saveGame } = await import('../src/game/state.ts')
  const { finishActiveMatch, nextFriendlySeed } = await import('../src/game/season.ts')
  const { startWorldChallenge, restoreActiveEngine } = await import('../src/game/actions.ts')
  const game = createInitialGame(404, '友谊不重复')
  const opp = game.aiTeams[0]!

  // 填满 40 条历史，并把 baseKey=40 时的默认种子占掉
  const baseSeed40 = nextFriendlySeed({ ...game, challengeHistory: [] }, 'world-friendly', opp.id, 1_000)
  const usedSeedAt40 = nextFriendlySeed(
    {
      ...game,
      challengeHistory: Array.from({ length: 40 }, (_, i) => ({
        id: `m-seed-${i}-C`,
        seed: i === 0 ? baseSeed40 : 9000 + i,
        createdAt: 1000 + i,
        seasonIndex: 1,
        isLeague: false,
        mode: 'friendly' as const,
        homeId: 'player',
        awayId: opp.id,
        opponentId: opp.id,
        homeName: game.clubName,
        awayName: opp.name,
        score: { home: 1, away: 0 },
        result: 'win' as const,
        stats: { home: {} as never, away: {} as never },
        lineup: game.lineup,
        playerStats: [],
        skillStats: [],
        failureStats: [],
        keyEvents: [],
        instructions: [],
      })),
    },
    'world-friendly',
    opp.id,
    1_000,
  )
  expect(usedSeedAt40).not.toBe(baseSeed40)

  // 用真实 startWorldChallenge + finishActiveMatch 跑满并再约同一对手，seed / id 均不得撞车
  const challengeRes = startWorldChallenge(
    {
      ...game,
      challengeHistory: Array.from({ length: 40 }, (_, i) => ({
        id: i === 0 ? `m-${nextFriendlySeed({ ...game, challengeHistory: Array.from({ length: 40 }) as never }, 'world-friendly', opp.id, 100)}-C` : `m-fill-${i}-C`,
        seed: i === 0 ? nextFriendlySeed({ ...game, challengeHistory: Array.from({ length: 40 }) as never }, 'world-friendly', opp.id, 100) : 8000 + i,
        createdAt: 100 + i,
        seasonIndex: 1,
        isLeague: false,
        mode: 'friendly' as const,
        homeId: 'player',
        awayId: opp.id,
        opponentId: opp.id,
        homeName: game.clubName,
        awayName: opp.name,
        score: { home: 1, away: 0 },
        result: 'win' as const,
        stats: { home: {} as never, away: {} as never },
        lineup: game.lineup,
        playerStats: [],
        skillStats: [],
        failureStats: [],
        keyEvents: [],
        instructions: [],
      })),
    },
    opp.id,
    999_999,
  )
  expect(challengeRes.ok).toBe(true)

  // 验证 startWorldChallenge 在真实游戏对象上开球 -> 完赛写入时不会保留重复 id
  const realGame = createInitialGame(505, '真实去重')
  const oppReal = realGame.aiTeams[0]!
  expect(startWorldChallenge(realGame, oppReal.id, 10_000).ok).toBe(true)
  const firstSeed = realGame.activeMatch!.context.seed
  const eng1 = restoreActiveEngine(realGame)!
  eng1.simulate()
  const rec1 = finishActiveMatch(realGame, eng1, 10_500)!
  expect(startWorldChallenge(realGame, oppReal.id, 20_000).ok).toBe(true)
  const secondSeed = realGame.activeMatch!.context.seed
  expect(secondSeed).not.toBe(firstSeed)
  // 人为注入同 id 冲突记录后再完成第 2 场，确认 finishActiveMatch 自动替换为唯 1 条新战报
  realGame.challengeHistory.push({ ...rec1, id: `m-${secondSeed}-C`, createdAt: 1 })
  const eng2 = restoreActiveEngine(realGame)!
  eng2.simulate()
  finishActiveMatch(realGame, eng2, 20_500)
  const ids = realGame.challengeHistory.map((r) => r.id)
  expect(ids).toHaveLength(2)
  expect(new Set(ids).size).toBe(2)

  // 验证 online.ts：同 id 不同 createdAt 的新战报不被误压缩，2D 轮抽杯不被当官方杯压缩，且客户端上传前去重
  const fs = await import('node:fs')
  const os = await import('node:os')
  const path = await import('node:path')
  const { createAppServer } = await import('../server/app.ts')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-online-dedupe-'))
  const srv = createAppServer({ dataDir: dir, tickMs: 0, registration: 'open' })
  await new Promise<void>((resolve) => srv.server.listen(0, '127.0.0.1', resolve))
  const { port } = srv.server.address() as { port: number }
  const baseUrl = `http://127.0.0.1:${port}`
  const realFetch = globalThis.fetch

  try {
    const reg = await realFetch(`${baseUrl}/api/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'sync_key_tester', password: 'password123' }),
    }).then((r) => r.json() as Promise<{ token: string; revision: number; game: import('../src/game/types.ts').GameState }>)
    const auth = { Authorization: `Bearer ${reg.token}`, 'Content-Type': 'application/json' }
    const seededRec = { ...rec1, id: 'm-sync-key-1', createdAt: 50_000 }
    await realFetch(`${baseUrl}/api/game`, {
      method: 'PUT',
      headers: auth,
      body: JSON.stringify({ game: { ...reg.game, challengeHistory: [seededRec] }, baseRevision: reg.revision }),
    })

    const store = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => store.set(key, value),
      removeItem: (key: string) => store.delete(key),
    })
    vi.stubGlobal('window', { setTimeout, clearTimeout })
    vi.stubGlobal('EventSource', FakeEvents)

    let lastPutJson = ''
    vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
      if (url === '/api/game' && init?.method === 'PUT') {
        const headers = init.headers as Record<string, string> | undefined
        if (init.body instanceof ArrayBuffer || ArrayBuffer.isView(init.body)) {
          const view = init.body instanceof ArrayBuffer ? new Uint8Array(init.body) : new Uint8Array(init.body.buffer, init.body.byteOffset, init.body.byteLength)
          lastPutJson = headers?.['Content-Encoding'] === 'gzip' ? gunzipSync(view).toString('utf8') : Buffer.from(view).toString('utf8')
        } else {
          lastPutJson = String(init.body ?? '')
        }
      }
      return realFetch(`${baseUrl}${url}`, init)
    }))

    const online = await import('../src/online.ts')
    const logged = await online.loginOnline('sync_key_tester', 'password123')
    const newerSameId = { ...rec1, id: 'm-sync-key-1', createdAt: 60_000 }
    const draftLive = { ...rec1, id: 'm-draft-live-1', createdAt: 61_000, mode: 'friendly' as const, cupId: 'season-event-draft' }
    logged.game.challengeHistory = [draftLive, newerSameId, { ...newerSameId, createdAt: 55_000 }]
    saveGame(logged.game)
    await online.flushOnlineNow()

    const sent = JSON.parse(lastPutJson) as { game: import('../src/game/types.ts').GameState }
    expect(sent.game.challengeHistory).toHaveLength(2)
    const sentSameId = sent.game.challengeHistory.find((r) => r.id === 'm-sync-key-1')!
    const sentDraftLive = sent.game.challengeHistory.find((r) => r.id === 'm-draft-live-1')!
    expect(sentSameId.detailDeferred).toBeUndefined()
    expect(sentSameId.createdAt).toBe(60_000)
    expect(sentDraftLive.detailDeferred).toBeUndefined()
  } finally {
    await srv.shutdown()
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
