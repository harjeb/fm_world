import fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

beforeEach(() => {
  const store = new Map<string, string>()
  const storage = { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => store.set(key, value), removeItem: (key: string) => store.delete(key) }
  vi.stubGlobal('localStorage', storage)
  vi.stubGlobal('window', { localStorage: storage, location: { search: '', hash: '', origin: 'http://localhost' }, addEventListener() {}, matchMedia: () => ({ matches: false }) })
  vi.stubGlobal('document', { documentElement: { dataset: {} }, querySelector: () => null, querySelectorAll: () => [], addEventListener() {} })
})
afterEach(() => { vi.unstubAllGlobals() })

describe('手机端 UI 导航与适配', () => {
  it('底部栏提供“全部”菜单入口，顶部栏标记余额列，且不误触发转会报价红点', async () => {
    const { game, ui } = await import('../src/ui/state.ts')
    const { renderMobileNavSheet, renderSidebar, renderTopbar } = await import('../src/ui/screens/shell.ts')

    game.transferOffers = []
    ui.mobileNavOpen = false
    ui.screen = 'home'

    const sidebar = renderSidebar()
    expect(sidebar).toContain('data-action="mobile-nav-toggle"')
    expect(sidebar).not.toContain('nav-badge alert')
    expect(sidebar).not.toContain('mobile-more-badge is-alert')
    expect(renderMobileNavSheet()).toBe('')

    const topbar = renderTopbar()
    expect(topbar).toContain('top-stat-balance')
  })

  it('打开手机端“全部导航”抽屉后展示俱乐部信息、余额与全部分组页面', async () => {
    const { game, ui } = await import('../src/ui/state.ts')
    const { renderMobileNavSheet } = await import('../src/ui/screens/shell.ts')

    ui.mobileNavOpen = true
    ui.screen = 'transfer'
    const html = renderMobileNavSheet()
    expect(html).toContain('class="mobile-nav-sheet"')
    expect(html).toContain(game.clubName)
    expect(html).toContain('余额')
    expect(html).toContain('data-action="mobile-nav-go" data-screen="world"')
    expect(html).toContain('data-action="mobile-nav-go" data-screen="shop"')
    expect(html).toContain('data-action="mobile-nav-go" data-screen="transfer"')
    expect(html).toContain('mobile-nav-tile active" data-action="mobile-nav-go" data-screen="transfer"')
    // 不产生重复的 [data-nav] 选择器，避免干扰自动化/侧栏导航定位。
    expect(html).not.toContain('data-nav=')
    ui.mobileNavOpen = false
  })

  it.each([
    [875, '875'],
    [1_250, '1.3K'],
    [2_450_000, '2.5M'],
    [1_200_000_000, '1.2B'],
    [-1_250_000, '-1.3M'],
  ])('renders a compact mobile balance for %i and keeps the full amount', async (balance, compact) => {
    const { economyOf } = await import('../src/game/economy.ts')
    const { game } = await import('../src/ui/state.ts')
    const { renderTopbar } = await import('../src/ui/screens/shell.ts')
    const economy = economyOf(game)
    const previousBalance = economy.balance
    try {
      economy.balance = balance
      const topbar = renderTopbar()
      expect(topbar).toContain(`<span class="top-balance-full">${balance.toLocaleString()}</span>`)
      expect(topbar).toContain(`<span class="top-balance-compact" aria-hidden="true">${compact}</span>`)
    } finally {
      economy.balance = previousBalance
    }
  })

  it('手机端全屏弹窗覆盖规则置于 style.css 末尾，不被后置弹窗 margin-top 覆盖', () => {
    const css = fs.readFileSync(path.resolve('src/style.css'), 'utf8')
    const negoIdx = css.indexOf('.nego-modal { max-width:')
    const autoIdx = css.indexOf('.auto-modal { max-width:')
    const changelogIdx = css.indexOf('.changelog-modal { max-width:')
    const mobileModalOverrideIdx = css.lastIndexOf('.player-analysis-modal {')
    expect(negoIdx).toBeGreaterThan(0)
    expect(autoIdx).toBeGreaterThan(0)
    expect(changelogIdx).toBeGreaterThan(0)
    expect(mobileModalOverrideIdx).toBeGreaterThan(Math.max(negoIdx, autoIdx, changelogIdx))
  })

  it('联机顶栏将“倒计时”标记为 optional，移动端压缩为“下场比赛 · xx 分”避免拥挤', async () => {
    const { onlineState } = await import('../src/online.ts')
    const { renderTopbar } = await import('../src/ui/screens/shell.ts')
    const prevStatus = onlineState.status
    try {
      onlineState.status = 'online'
      const topbar = renderTopbar()
      expect(topbar).toContain('<span>下场比赛<span class="optional">倒计时</span> · ')
    } finally {
      onlineState.status = prevStatus
    }
  })

  it('手机端顶栏使用双行网格布局、保留竞拍图标，且胶囊按钮选择器优先级高于 .btn.ghost', () => {
    const css = fs.readFileSync(path.resolve('src/style.css'), 'utf8')
    const mobileFallbackIdx = css.lastIndexOf('/* ---------- 手机端横向防溢出统一兜底')
    expect(mobileFallbackIdx).toBeGreaterThan(0)
    const mobileBlock = css.slice(mobileFallbackIdx)

    // 末尾手机端兜底采用双行 Grid（.top-actions { display: contents }）而非 3 行 flex-wrap 阶梯
    expect(mobileBlock).toContain('display: grid;')
    expect(mobileBlock).toContain('grid-template-columns: minmax(0, 1fr) auto;')
    expect(mobileBlock).toContain('.top-actions { display: contents; }')
    expect(mobileBlock).toContain('grid-column: 1 / -1;')
    expect(mobileBlock).toContain('flex-wrap: nowrap;')
    expect(mobileBlock).toContain('.top-controls .top-chat { order: 4; margin-left: auto; }')

    // 竞拍胶囊在窄屏仅隐藏“竞拍 N”文字，保留金币图标，避免出现裸数字倒计时
    expect(css).not.toContain('.auction-chip svg, .auction-chip > span:first-of-type { display: none; }')
    expect(css).toContain('.auction-chip > span:first-of-type { display: none; }')

    // 顶栏胶囊样式与 --gold 变量定义完整，不被 .btn.ghost 覆盖
    expect(css).toContain('--gold: #f5b841;')
    expect(css).toContain('.btn.ghost.auction-chip {')
    expect(css).toContain('.btn.ghost.top-season-intro {')
    expect(css).toContain('.btn.ghost.top-support {')

    // 定位球备用主罚顺位标签内嵌删除按钮时采用自适应 inline-flex，避免 30px 按钮撑破 17px .tag 边框
    expect(css).toContain('.sp2-backup-list .tag{display:inline-flex;align-items:center;')
    expect(css).toContain('.sp2-backup-list .tag .btn.tiny{height:18px;')
    expect(css).toContain('.btn.tiny{height:24px;')

    // 董事会信任度卡片：.board-conf-lead 具有明确基础宽度，手机端占满整行且政策胶囊双列排布不重叠
    expect(css).toContain('flex: 1 1 280px;')
    expect(mobileBlock).toContain('.board-conf-lead { flex: 1 1 100%; align-items: flex-start; }')
    expect(mobileBlock).toContain('.board-policy-pills { width: 100%; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }')
  })
})
