import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createInitialGame } from '../src/game/state.ts'
import { game, setGame, ui } from '../src/ui/state.ts'

let renderLineup: typeof import('../src/ui/screens/lineup.ts').renderLineup
let originalGame: typeof game
let originalUi: typeof ui

beforeAll(async () => {
  originalGame = game
  originalUi = { ...ui }
  const storage = { getItem: () => null, setItem: () => {}, removeItem: () => {} }
  vi.stubGlobal('localStorage', storage)
  vi.stubGlobal('window', { localStorage: storage, location: { search: '', hash: '', origin: 'http://localhost' }, addEventListener() {}, matchMedia: () => ({ matches: false }), prompt: () => null, confirm: () => true })
  vi.stubGlobal('document', { documentElement: { dataset: {} }, querySelector: () => null, querySelectorAll: () => [], addEventListener() {} })
  ;({ renderLineup } = await import('../src/ui/screens/lineup.ts'))
})
afterAll(() => {
  setGame(originalGame)
  Object.assign(ui, originalUi)
  vi.unstubAllGlobals()
})
beforeEach(() => {
  setGame(createInitialGame(501))
  Object.assign(ui, {
    screen: 'lineup',
    lineupTab: 'squad',
    lineupDraft: null,
    spKind: 'corner',
    spPhase: 'attack',
    spSide: 'left',
    spRoutineId: null,
    spSelectedSlot: null,
    spShowStarters: false,
  })
})

describe('set-piece editor subpage', () => {
  it('keeps the main tactics page as a summary and links to the independent subpage', () => {
    const html = renderLineup()
    expect(html).toContain('阵容与战术')
    expect(html).toContain('定位球')
    expect(html).toContain('进入定位球战术')
    expect(html).not.toContain('sp-panel')
  })

  it('renders the corner editor with groups, instruction controls and preview', () => {
    ui.lineupTab = 'set-piece'
    const html = renderLineup()
    expect(html).toContain('A 空中威胁')
    expect(html).toContain('B 禁区内杀器')
    expect(html).toContain('C 机会创造者')
    expect(html).toContain('D 反击阻击者')
    expect(html).toContain('主罚与球路')
    expect(html).toContain('从近门柱进攻')
    expect(html).toContain('sp2-pitch')
    expect(html).toContain('data-sp2-slot-instruction')
    expect(html).toContain('data-sp2-show-starters')
    expect(html).toContain('左侧')
    expect(html).toContain('右侧')
    expect(html).not.toContain('marker-end')
    expect(html).not.toContain('<marker')
  })

  it('switches to the independent defensive plan without pretending it is an attack routine', () => {
    ui.lineupTab = 'set-piece'
    ui.spPhase = 'defend'
    const html = renderLineup()
    expect(html).toContain('防守部署')
    expect(html).toContain('区域防守')
    expect(html).toContain('盯人')
    expect(html).toContain('门柱保护')
    expect(html).not.toContain('从近门柱进攻')
  })

  it('switches among free-kick contexts and keeps the penalty editor available', () => {
    ui.lineupTab = 'set-piece'
    ui.spKind = 'shooting_fk'
    ui.spPhase = 'attack'
    let html = renderLineup()
    expect(html).toContain('射门范围任意球')
    expect(html).toContain('主罚与球路')
    ui.spKind = 'penalty'
    html = renderLineup()
    expect(html).toContain('常规点球主罚')
    expect(html).toContain('大战顺位')
    expect(html).not.toContain('A 空中威胁')
  })

  it('shows the v2 plan summary without dropping the old plan compatibility', () => {
    const html = renderLineup()
    expect(html).toContain('角球方案')
    const draft = ui.lineupDraft!
    expect(draft.setPieceRoutines?.version).toBe(2)
    expect(draft.setPiecePlan).toBeUndefined()
  })

  it('hides wall on corner defense, limits shot delivery to shooting_fk, and exposes reset/match lock controls', () => {
    ui.lineupTab = 'set-piece'
    ui.spKind = 'corner'
    ui.spPhase = 'defend'
    const cornerDefHtml = renderLineup()
    expect(cornerDefHtml).not.toContain('<option value="wall"')

    ui.spPhase = 'attack'
    expect(renderLineup()).not.toContain('value="shot"')
    ui.spKind = 'shooting_fk'
    expect(renderLineup()).toContain('value="shot"')

    game.activeMatch = {
      context: { isLeague: true, opponentId: game.aiTeams[0].id, opponentName: game.aiTeams[0].name, seed: 1, homeAway: 'home' },
      engineState: {},
      instructions: [],
      lineup: structuredClone(game.lineup),
      startedAt: 1,
      coachPausesLeft: 3,
    }
    const lockedHtml = renderLineup()
    expect(lockedHtml).toContain('data-action="lineup-reset"')
    expect(lockedHtml).toMatch(/data-action="lineup-save"\s+disabled/)
  })

  it('keeps the same badge centers and paths when names are toggled', () => {
    ui.lineupTab = 'set-piece'
    const centers = (html: string) => Array.from(html.matchAll(/class="sp2-point [^"]*" style="([^"]*)" data-sp2-select-slot="([^"]+)"/g), match => [match[2], match[1]])
    for (const kind of ['corner', 'wide_fk', 'deep_fk', 'shooting_fk'] as const) {
      for (const phase of ['attack', 'defend'] as const) for (const side of ['left', 'right'] as const) {
        Object.assign(ui, { spKind: kind, spPhase: phase, spSide: side, spRoutineId: null, spShowStarters: false })
        const plain = renderLineup()
        ui.spShowStarters = true
        const named = renderLineup()
        expect(centers(plain).length).toBeGreaterThan(0)
        expect(centers(named)).toEqual(centers(plain))
        expect(named.match(/<svg class="sp2-svg"[\s\S]*?<\/svg>/)?.[0]).toEqual(plain.match(/<svg class="sp2-svg"[\s\S]*?<\/svg>/)?.[0])
        expect(plain).not.toContain('sp2-pt-name')
        expect(named).toContain('sp2-pt-name')
      }
    }
  })

  it('renders the redesigned isotropic tactical pitch with delivery arc, group tones, named pills, and defensive auras', () => {
    ui.lineupTab = 'set-piece'
    ui.spKind = 'corner'
    ui.spPhase = 'attack'
    ui.spSide = 'left'
    ui.spShowStarters = true
    const atkHtml = renderLineup()
    expect(atkHtml).toContain('viewBox="0 0 300 420"')
    expect(atkHtml).toContain('sp2-pitch-head')
    expect(atkHtml).toContain('sp2-ball-arc')
    expect(atkHtml).toContain('sp2-ball-icon')
    expect(atkHtml).toContain('tone-aerial')
    expect(atkHtml).toContain('sp2-pt-code')
    expect(atkHtml).toContain('sp2-pt-name')
    expect(atkHtml).not.toContain('marker-end')
    expect(atkHtml).not.toContain('<marker')

    ui.spKind = 'shooting_fk'
    ui.spPhase = 'defend'
    ui.spSide = 'right'
    const defHtml = renderLineup()
    expect(defHtml).toContain('sp2-zone-aura')
    expect(defHtml).toContain('sp2-gk-ref is-own')
    expect(defHtml).toContain('tone-zone')
    expect(defHtml).not.toContain('marker-end')
    expect(defHtml).not.toContain('<marker')
  })
})
