import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createInitialGame } from '../src/game/state.ts'
import { game, setGame, ui } from '../src/ui/state.ts'

let originalGame: typeof game
let originalUi: typeof ui
let renderAcademy: typeof import('../src/ui/screens/academy.ts').renderAcademy
let renderLineup: typeof import('../src/ui/screens/lineup.ts').renderLineup

beforeAll(async () => {
  originalGame = game
  originalUi = { ...ui }
  const storage = { getItem: () => null, setItem: () => {}, removeItem: () => {} }
  vi.stubGlobal('localStorage', storage)
  vi.stubGlobal('window', { localStorage: storage, location: { search: '', hash: '', origin: 'http://localhost' }, addEventListener() {}, matchMedia: () => ({ matches: false }) })
  vi.stubGlobal('document', { documentElement: { dataset: {} }, querySelector: () => null, querySelectorAll: () => [], addEventListener() {} })
  ;({ renderAcademy } = await import('../src/ui/screens/academy.ts'))
  ;({ renderLineup } = await import('../src/ui/screens/lineup.ts'))
})
afterAll(() => { setGame(originalGame); Object.assign(ui, originalUi); vi.unstubAllGlobals() })
beforeEach(() => {
  setGame(createInitialGame(12))
  Object.assign(ui, originalUi, { lineupDraft: null, autoSubsDraft: null, lineupSlot: null, academySearch: '', academyPos: 'ALL', academyEra: 'ALL' })
})

describe('first-level style imprint controls', () => {
  it('shows an inline picker for each player on both screens in season five', () => {
    game.season.index = 5
    const player = game.roster[0]
    for (const html of [renderAcademy(), renderLineup()]) {
      expect(html).toContain('<th')
      expect(html).toContain('风格烙印</th>')
      expect(html).toContain(`data-style-imprint-player="${player.id}"`)
      expect(html).toContain(`aria-label="为${player.name}选择风格烙印"`)
    }
    expect(renderLineup()).toContain('colspan="14"')
  })

  it('disables the controls before season five or while a match is active', () => {
    expect(renderAcademy()).toContain('第 5 赛季开放')
    expect(renderLineup()).toContain('第 5 赛季开放')
    game.season.index = 5
    game.activeMatch = {} as typeof game.activeMatch
    expect(renderAcademy()).toContain('比赛进行中或阵容锁定时不可更换')
    expect(renderLineup()).toContain('比赛进行中或阵容锁定时不可更换')
  })
})
