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

  it('links each chapter and offers direct routes to the first-match steps', async () => {
    const { renderPlayerGuide } = await import('../src/ui/screens/player-guide.ts')
    const html = renderPlayerGuide()
    expect(html).toContain('<h1 id="guide-title">FM 世界新手指南</h1>')
    expect(html).toContain('<strong>xG（预期进球）</strong>')
    expect(html).toContain('<strong>培养点</strong>')
    expect(html).toContain('<ol>')
    expect(html).toContain('<dl')
    const links = [...html.matchAll(/href="#(guide-section-\d+)"/g)].map((match) => match[1])
    expect(links).toHaveLength(6)
    for (const target of links) expect(html).toContain(`id="${target}"`)
    for (const screen of ['lineup', 'challenge', 'review']) expect(html).toContain(`data-nav="${screen}"`)
    expect(html).not.toContain('## ')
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
