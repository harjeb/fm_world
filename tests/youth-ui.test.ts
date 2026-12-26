import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createWorldGame } from '../src/game/world.ts'
import { ensureYouth, publicYouthScouting, settleYouth, S4_YOUTH_COMPENSATION_ID, YOUTH_WEEK_MS } from '../src/game/youth.ts'
import { applyYouthAction } from '../src/game/youth-actions.ts'
import { roundKickoffAt } from '../src/game/season.ts'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { createFmMcpServer } from '../mcp/server.ts'

beforeEach(() => {
  const store = new Map<string, string>()
  const storage = { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => store.set(key, value), removeItem: (key: string) => store.delete(key) }
  vi.stubGlobal('localStorage', storage)
  vi.stubGlobal('window', { localStorage: storage, location: { search: '', hash: '', origin: 'http://localhost' }, addEventListener() {}, matchMedia: () => ({ matches: false }) })
  vi.stubGlobal('document', { documentElement: { dataset: {} }, querySelector: () => null, querySelectorAll: () => [], addEventListener() {} })
})
afterEach(() => { vi.unstubAllGlobals() })

it('shows the scouting deadline, actionable report, prospect detail and signing result', async () => {
  const { setGame, ui } = await import('../src/ui/state.ts')
  const { renderYouth } = await import('../src/ui/screens/youth.ts')
  const { renderDetailOverlay } = await import('../src/ui/screens/overlays.ts')
  const { onlineState } = await import('../src/online.ts')
  onlineState.status = 'offline'
  const now = Date.now()
  const game = createWorldGame(8094, undefined, 'Scouting', now)
  game.season.index = game.world!.seasonIndex = 7
  settleYouth(game, now)
  setGame(game)
  ui.screen = 'youth'
  const waiting = renderYouth()
  expect(waiting).toContain('23 小时')
  expect(waiting).toContain('首份报告')
  expect(waiting.match(/id="youth-recruit-position"/g)).toHaveLength(1)
  const at = now + 23 * 3_600_000
  settleYouth(game, at)
  const report = renderYouth()
  expect(report).toContain('重点位置')
  expect(report).toContain('地区推荐')
  expect(report).toContain('有待加强')
  expect(report.match(/data-action="youth-sign"/g)).toHaveLength(4)
  expect(report.match(/data-action="youth-investigate"/g)).toHaveLength(4)
  expect(report).toContain('4 选 1')
  expect(report.match(/aria-label="预估潜力：\d(?:\.5)?～\d(?:\.5)? 星"/g)).toHaveLength(4)
  expect(report.match(/class="star-rating youth-potential-range"/g)).toHaveLength(4)
  expect(report).toMatch(/\d+–\d+/)
  const player = game.youth!.scoutReport!.candidates[0].player
  ui.detailPlayerId = player.id
  ui.playerDetailView = 'profile'
  expect(renderDetailOverlay()).toContain('youth-ratings')
  expect(renderDetailOverlay()).toContain('预估潜力')
  expect(renderDetailOverlay()).toContain('youth-potential-range')
  expect(renderDetailOverlay()).not.toContain('aria-label="潜力：')
  expect(renderDetailOverlay()).not.toContain('隐藏属性上限')
  expect(applyYouthAction(game, { action: 'investigate', playerId: player.id }, at).ok).toBe(true)
  expect(renderYouth()).toContain('调查中')
  const due = at + 36 * 3_600_000
  settleYouth(game, due)
  expect(renderYouth()).toContain('查看详细报告')
  expect(renderDetailOverlay()).toContain('隐藏属性上限')
  const projected = { ...game.youth!, ...publicYouthScouting(game.youth!) }
  setGame({ ...game, youth: projected })
  expect(renderYouth()).toContain('查看详细报告')
  expect(renderDetailOverlay()).toContain('aria-label="潜力：')
  expect(renderDetailOverlay()).not.toContain('预估潜力')
  expect(renderDetailOverlay()).not.toContain('youth-potential-range')
  expect(renderDetailOverlay()).toContain('隐藏属性上限')
  ui.detailPlayerId = projected.scoutReport!.briefs[0].id
  expect(renderDetailOverlay()).toContain('部分属性上限')
  expect(renderDetailOverlay()).not.toContain('隐藏属性上限')
  setGame(game)
  ui.detailPlayerId = null
  expect(applyYouthAction(game, { action: 'sign', playerId: player.id }, due).ok).toBe(true)
  expect(renderYouth().match(/data-action="youth-sign"/g)).toHaveLength(4)
  const currentId = game.youth!.scoutReport!.candidates[0].player.id
  expect(applyYouthAction(game, { action: 'sign', playerId: currentId }, due).ok).toBe(true)
  expect(renderYouth()).toContain('本期已签入')
  expect(renderYouth()).not.toContain('data-action="youth-sign"')
})

it('独立页面、位置能力选择、成长记录和永久标记，不向玩家说明设施概率机制', async () => {
  const { setGame, ui } = await import('../src/ui/state.ts')
  const { renderYouth } = await import('../src/ui/screens/youth.ts')
  const { renderAcademy } = await import('../src/ui/screens/academy.ts')
  const { renderSidebar } = await import('../src/ui/screens/shell.ts')
  const { renderDetailOverlay } = await import('../src/ui/screens/overlays.ts')
  const { onlineState } = await import('../src/online.ts')
  onlineState.status = 'offline'
  const now = Date.now()
  const game = createWorldGame(8091)
  game.season.fixtures.forEach(f => { f.played = true })
  ensureYouth(game, now)
  const member = game.youth!.members[1]
  member.player.name = '<script>危险名字</script>'
  setGame(game)
  ui.screen = 'youth'
  let html = renderYouth()
  expect(renderSidebar()).toContain('data-nav="youth"')
  expect(html).toContain('data-youth-position')
  expect(html).toContain('data-youth-focus')
  expect(html).toContain('临时征召')
  expect(html).toContain('正式提拔')
  expect(html).toMatch(new RegExp(`data-action="detail" data-player="${member.player.id}">[^<]+</button><button type="button" class="youth-rename-btn" data-action="youth-rename" data-player="${member.player.id}"`))
  expect(html).toContain('title="修改球员名字"')
  expect(html).toContain('入队后姓名固定')
  expect(renderAcademy()).toContain('data-tab="shirt-numbers"')
  expect(html).toContain('当前能力')
  expect(html).toContain('潜力')
  expect(html).toContain('rating-stars')
  expect(html).not.toContain('青训上限')
  expect(html).not.toContain('基础 CA')
  expect(html).not.toContain('role="progressbar"')
  expect(html).not.toContain(member.ceiling.toFixed(1))
  expect(html).toContain('youth-badge')
  expect(html).toContain('&lt;script&gt;')
  expect(html).not.toContain('<script>危险名字</script>')
  expect(html).not.toMatch(/设施加成|突破概率|设施.*概率|突破成长|成长倍率.*设施/)
  const id = member.player.id
  expect(applyYouthAction(game, { action: 'call_up', playerId: id }, now).ok).toBe(true)
  expect(renderAcademy()).toContain('youth-badge')
  ui.detailPlayerId = id
  ui.playerDetailView = 'profile'
  expect(renderDetailOverlay()).toContain('正式提拔后才能培养角色卡')
  expect(renderDetailOverlay()).toContain(`class="youth-rename-btn" data-action="youth-rename" data-player="${id}"`)
  expect(renderDetailOverlay()).toContain('youth-ratings')
  expect(renderDetailOverlay()).not.toContain('原始 CA')
  expect(renderDetailOverlay()).not.toContain('card-row-ca')
  settleYouth(game, now + YOUTH_WEEK_MS)
  html = renderYouth()
  expect(html).toContain('最近成长记录')
  expect(html).toContain('免费签入')
  expect(html).toContain('比赛系数')
  expect(html).not.toContain('CA 成长')
  expect(html).not.toContain('基础 CA')
  expect(html).not.toContain('青训上限')
  expect(applyYouthAction(game, { action: 'promote', playerId: id }, now + YOUTH_WEEK_MS).ok).toBe(true)
  expect(renderYouth()).not.toContain(`data-action="youth-rename" data-player="${id}"`)
  expect(renderDetailOverlay()).not.toContain(`data-action="youth-rename" data-player="${id}"`)
  expect(renderDetailOverlay()).toContain('youth-badge')
  expect(renderDetailOverlay()).toContain('培养角色卡')
})

it('球衣号码管理展示 0 号和完整一线队名单，可从球员页面进入', async () => {
  const { setGame, ui } = await import('../src/ui/state.ts')
  const { renderClub } = await import('../src/ui/screens/club.ts')
  const { renderAcademy } = await import('../src/ui/screens/academy.ts')
  const game = createWorldGame(8098)
  game.roster[0].number = 0
  setGame(game)
  const oldTab = ui.clubTab
  ui.clubTab = 'shirt-numbers'
  try {
    const html = renderClub()
    expect(html).toContain('0–99')
    expect(html).toContain('value="0"')
    expect(html.match(/data-shirt-number=/g)).toHaveLength(game.roster.length)
    expect(html).toContain('data-action="save-shirt-numbers"')
    expect(renderAcademy()).toContain('<td class="num">0</td>')
  } finally {
    ui.clubTab = oldTab
  }
})

it('联机青训页面在待发补偿时展示提示，刷新后为补偿球员显示标签且不暴露精确 CA 数值', async () => {
  const { setGame, ui } = await import('../src/ui/state.ts')
  const { renderYouth } = await import('../src/ui/screens/youth.ts')
  const { onlineState } = await import('../src/online.ts')
  onlineState.status = 'offline'
  const now = Date.UTC(2026, 10, 18, 1)
  const game = createWorldGame(8099, undefined, '联机测试', now)
  game.shared = true
  game.season.fixtures.forEach(f => { f.played = true })
  ensureYouth(game, now)
  setGame(game)
  ui.screen = 'youth'

  const beforeHtml = renderYouth()
  expect(beforeHtml).toContain('服务器宕机补偿')
  expect(beforeHtml).not.toContain('230')
  expect(beforeHtml).not.toContain('268')

  settleYouth(game, now + YOUTH_WEEK_MS)
  const afterHtml = renderYouth()
  expect(afterHtml).not.toContain('服务器宕机补偿 · 下期青训保底')
  expect(afterHtml).toContain('宕机补偿')
  expect(afterHtml).not.toContain('268')
})

it('S4 五星补偿显示单独的领取按钮，普通签约用完仍可领取', async () => {
  const { setGame } = await import('../src/ui/state.ts')
  const { renderYouth } = await import('../src/ui/screens/youth.ts')
  const now = Date.UTC(2026, 10, 18, 1)
  const game = createWorldGame(8100, undefined, '联机测试', now)
  game.shared = true
  game.season.index = 4
  settleYouth(game, now)
  game.youth!.intake.signed = ['signed-1', 'signed-2']
  setGame(game)
  const id = game.youth!.intake.candidates.find(candidate => candidate.compensationId === S4_YOUTH_COMPENSATION_ID)!.player.id
  const html = renderYouth()
  expect(html).toContain('S4 宕机补偿')
  expect(html).toContain('不占本期招募名额')
  expect(html).toContain(`data-player="${id}" >领取补偿球员</button>`)
})

it('阵容锁定时说明名单按钮不可用的原因，培养方向仍可保存', async () => {
  const { setGame } = await import('../src/ui/state.ts')
  const { renderYouth } = await import('../src/ui/screens/youth.ts')
  const start = Date.UTC(2026, 10, 18, 1)
  const game = createWorldGame(8092, undefined, '青训测试', start)
  ensureYouth(game, start)
  setGame(game)
  const clock = vi.spyOn(Date, 'now').mockReturnValue(roundKickoffAt(game, game.season.round) - 10 * 60_000)
  try {
    const html = renderYouth()
    expect(html).toContain('阵容已锁定，暂不能征召、下放、提拔或解约')
    for (const kind of ['call_up', 'promote', 'release']) {
      expect(html).toMatch(new RegExp(`data-action="youth-${kind}"[^>]* disabled>`))
    }
    expect(html).not.toMatch(/data-action="youth-plan"[^>]* disabled>/)
  } finally {
    clock.mockRestore()
  }
})

it('商店显示 100 / 200 碎片指导，且过滤已兑换该指导或到期的球员', async () => {
  const { setGame, ui } = await import('../src/ui/state.ts')
  const { renderShop } = await import('../src/ui/screens/shop.ts')
  const { renderYouth } = await import('../src/ui/screens/youth.ts')
  const now = Date.now()
  const game = createWorldGame(8091)
  ensureYouth(game, now)
  game.shop!.points = 300
  ui.shopYouthPlayerIds = {}
  const [guided, expired, available, another] = game.youth!.members
  guided.guidance = { advancedAt: now }
  expired.endsAt = now
  setGame(game)
  const html = renderShop()
  const advanced = html.split('data-shop-guidance="advanced"')[1].split('</article>')[0]
  const elite = html.split('data-shop-guidance="elite"')[1].split('</article>')[0]
  expect(advanced).toContain('青训高级指导')
  expect(advanced).toContain('<b>100</b> 碎片')
  expect(advanced).toContain('成长速度 ×3')
  expect(advanced).not.toContain(guided.player.id)
  expect(advanced).toContain('data-keep-value')
  expect(elite).toContain('青训特级指导')
  expect(elite).toContain('<b>200</b> 碎片')
  expect(elite).toContain(guided.player.id)
  expect(advanced).toContain(available.player.id)
  expect(elite).not.toContain(expired.player.id)
  expect(renderYouth()).toContain('高级指导 · ×3')

  // 切换选中的青训球员后，重复渲染仍保留当前选择；若球员不再符合条件则自动回退到首位可用球员
  ui.shopYouthPlayerIds.advanced = another.player.id
  const switchedAdv = renderShop().split('data-shop-guidance="advanced"')[1].split('</article>')[0]
  expect(switchedAdv).toContain(`value="${another.player.id}" data-key="${another.player.id}" selected`)
  expect(switchedAdv).not.toContain(`value="${available.player.id}" data-key="${available.player.id}" selected`)

  ui.shopYouthPlayerIds.advanced = guided.player.id
  const fallbackAdv = renderShop().split('data-shop-guidance="advanced"')[1].split('</article>')[0]
  expect(fallbackAdv).toContain(`value="${available.player.id}" data-key="${available.player.id}" selected`)
  ui.shopYouthPlayerIds = {}
})

it('MCP exposes youth actions with typed position/focus and forwards them to the authoritative endpoint', async () => {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { headers: { 'Content-Type': 'application/json' } }))
  vi.stubGlobal('fetch', fetchMock)
  const server = createFmMcpServer({ server: 'http://example.test', token: 'test' })
  const client = new Client({ name: 'test', version: '1' })
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  try {
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)])
    const youth = { action: 'plan', playerId: 'academy-test', plan: { position: 'DMF', focus: 'passing' } }
    const result = await client.callTool({ name: 'youth_action', arguments: { youth } })
    expect(result.isError).toBeFalsy()
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(JSON.parse(String(init.body))).toEqual({ action: 'youth_action', youth })
    const buy = { action: 'buy_guidance', playerId: 'academy-test', guidanceId: 'elite' }
    expect((await client.callTool({ name: 'youth_action', arguments: { youth: buy } })).isError).toBeFalsy()
    const [, buyReq] = fetchMock.mock.calls[1] as unknown as [string, RequestInit]
    expect(JSON.parse(String(buyReq.body))).toEqual({ action: 'youth_action', youth: buy })
    const renamed = { action: 'rename', playerId: 'academy-test', name: '林小川' }
    expect((await client.callTool({ name: 'youth_action', arguments: { youth: renamed } })).isError).toBeFalsy()
    const [, renameReq] = fetchMock.mock.calls[2] as unknown as [string, RequestInit]
    expect(JSON.parse(String(renameReq.body))).toEqual({ action: 'youth_action', youth: renamed })
  } finally {
    await client.close()
    await server.close()
  }
})
