import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

beforeEach(() => {
  const storage = { getItem: () => null, setItem: () => {}, removeItem: () => {} }
  vi.stubGlobal('localStorage', storage)
  vi.stubGlobal('window', { location: { search: '', hash: '', origin: 'http://localhost' }, addEventListener() {}, matchMedia: () => ({ matches: false }) })
  vi.stubGlobal('document', { documentElement: { dataset: {} }, querySelector: () => null, querySelectorAll: () => [], addEventListener() {} })
})

afterEach(() => vi.unstubAllGlobals())

describe('in-game player guide', () => {
  it('has entries on Overview, the desktop sidebar, and the mobile All menu', async () => {
    const { ui } = await import('../src/ui/state.ts')
    const { renderHome } = await import('../src/ui/screens/home.ts')
    const { renderMobileNavSheet, renderSidebar } = await import('../src/ui/screens/shell.ts')
    const previous = ui.mobileNavOpen
    try {
      ui.mobileNavOpen = true
      expect(renderHome()).toContain('data-nav="guide"')
      expect(renderSidebar()).toContain('data-nav="guide"')
      expect(renderMobileNavSheet()).toContain('data-action="mobile-nav-go" data-screen="guide"')
    } finally {
      ui.mobileNavOpen = previous
    }
  })

  it('renders all 7 chapters, the match engine overview without formula numbers, interactive nav cards, and FAQ accordions', async () => {
    const { renderPlayerGuide } = await import('../src/ui/screens/player-guide.ts')
    const html = renderPlayerGuide()
    expect(html).toContain('<h1 id="guide-title">FM 世界游戏指南</h1>')
    expect(html).toContain('xG（预期进球）')
    expect(html).toContain('<strong>共享培养点</strong>')
    expect(html).toContain('<ol class="guide-steps">')
    expect(html).toContain('<dl class="guide-terms"')

    // 比赛引擎双层流程图与 6 类判定卡片，且不泄露具体数值公式
    expect(html).toContain('class="guide-engine-diagram"')
    expect(html).toContain('2D 连续物理球场')
    expect(html).toContain('接触点裁决模型')
    const engineCards = [...html.matchAll(/class="guide-engine-card /g)]
    expect(engineCards).toHaveLength(6)
    const engineSection = html.match(/<section class="guide-section is-engine"[\s\S]*?<\/section>/)?.[0] ?? ''
    expect(engineSection).toContain('传球与拦截')
    expect(engineSection).toContain('射门与门将扑救')
    expect(engineSection).not.toMatch(/\d+%|\b0\.\d+\b/)

    // 13 位置速查、功能入口卡片与可折叠常见问题
    expect(html).toContain('class="guide-pos-map"')
    expect(html).toContain('class="guide-nav-grid"')
    expect(html).toContain('class="guide-callout"')
    const faqItems = [...html.matchAll(/<details class="guide-faq"/g)]
    expect(faqItems.length).toBeGreaterThanOrEqual(4)

    // 全部 7 章目录锚点与快捷入口均正确闭合
    const links = [...html.matchAll(/href="#(guide-section-\d+)"/g)].map((match) => match[1])
    expect(links).toHaveLength(7)
    for (const target of links) expect(html).toContain(`id="${target}"`)
    for (const screen of ['lineup', 'challenge', 'training', 'review', 'transfer', 'club']) {
      expect(html).toContain(`data-nav="${screen}"`)
    }
    expect(html).not.toContain('## ')
    expect(html).not.toContain('### ')
  })

  it('restores the guide as the last open screen', async () => {
    const { game, ui, restoreSavedScreen } = await import('../src/ui/state.ts')
    const previous = { gameUi: game.ui, screen: ui.screen, engine: ui.matchEngine }
    try {
      game.ui = { screen: 'guide' }
      restoreSavedScreen()
      expect(ui.screen).toBe('guide')
    } finally {
      game.ui = previous.gameUi
      ui.screen = previous.screen
      ui.matchEngine = previous.engine
    }
  })
})
