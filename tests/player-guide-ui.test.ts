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

  it('renders all 8 chapters, all 22 attributes, the match engine overview without formula numbers, interactive nav cards, and FAQ accordions', async () => {
    const { ATTR_META } = await import('../src/game/data/attributes.ts')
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

    // 球员属性全解章节覆盖全部 22 项属性（外场主属性、门将主属性与隐藏属性）
    const attrSection = html.match(/<section class="guide-section" id="guide-section-5"[\s\S]*?<\/section>/)?.[0] ?? ''
    expect(attrSection).toContain('球员属性全解：22 项属性各管什么')
    for (const meta of Object.values(ATTR_META)) {
      expect(attrSection).toContain(`<strong>${meta.label}</strong>`)
    }

    // 13 位置速查、功能入口卡片与可折叠常见问题（含高频 S5 疑问解答）
    expect(html).toContain('class="guide-pos-map"')
    expect(html).toContain('class="guide-nav-grid"')
    expect(html).toContain('class="guide-callout"')
    const faqItems = [...html.matchAll(/<details class="guide-faq"/g)]
    expect(faqItems.length).toBeGreaterThanOrEqual(10)
    expect(html).toContain('申请额外转会预算')
    expect(html).toContain('是董事会白给的本赛季免费额度')
    expect(html).toContain('FFP 薪资帽和合同周薪有什么区别')
    expect(html).toContain('风格烙印')
    expect(html).toContain('考核重心')
    expect(html).toContain('本季末退役')

    // 全部 8 章目录锚点与快捷入口均正确闭合，且不泄露未解析 Markdown 标记
    const links = [...html.matchAll(/href="#(guide-section-\d+)"/g)].map((match) => match[1])
    expect(links).toHaveLength(8)
    for (const target of links) expect(html).toContain(`id="${target}"`)
    for (const screen of ['lineup', 'challenge', 'training', 'review', 'transfer', 'club']) {
      expect(html).toContain(`data-nav="${screen}"`)
    }
    expect(html).not.toContain('## ')
    expect(html).not.toContain('### ')
    expect(html).not.toContain('`')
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
