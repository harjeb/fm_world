import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createInitialGame } from '../src/game/state.ts'
import { createContractPromise } from '../src/game/negotiation.ts'
import { ensureSatisfaction } from '../src/game/satisfaction-game.ts'
import { openSatisfactionConcern } from '../src/game/satisfaction.ts'
import { game, setGame, ui } from '../src/ui/state.ts'

let renderDetailOverlay: typeof import('../src/ui/screens/overlays.ts').renderDetailOverlay
let originalGame: typeof game
let originalUi: typeof ui

beforeAll(async () => {
  originalGame = game
  originalUi = { ...ui }
  const storage = { getItem: () => null, setItem: () => {}, removeItem: () => {} }
  vi.stubGlobal('localStorage', storage)
  vi.stubGlobal('window', { localStorage: storage, location: { search: '', hash: '', origin: 'http://localhost' }, addEventListener() {}, matchMedia: () => ({ matches: false }) })
  vi.stubGlobal('document', { documentElement: { dataset: {} }, querySelector: () => null, querySelectorAll: () => [], addEventListener() {} })
  ;({ renderDetailOverlay } = await import('../src/ui/screens/overlays.ts'))
})
afterAll(() => {
  setGame(originalGame)
  Object.assign(ui, originalUi)
  vi.unstubAllGlobals()
})
beforeEach(() => {
  const next = createInitialGame(109)
  setGame(next)
  Object.assign(ui, { screen: 'club', detailPlayerId: null, playerDetailView: 'profile' })
})

describe('satisfaction player panel', () => {
  it('shows the score, factors, promise progress and actionable concern buttons', () => {
    const player = game.roster[0]
    player.contract = {
      clubId: 'player', wage: 2_000, expiresSeason: 3,
      promise: createContractPromise('first-team', 1, 1, {
        goal: 'top-half', tier: 'division2', teamCount: 20, competitionId: 'league', remainingMatches: 30,
      }),
    }
    ensureSatisfaction(game)
    const state = game.satisfaction![player.id]
    openSatisfactionConcern(state, { kind: 'playing-time', rootCauseId: 'role:first-team', sourceEventId: 'match:1', respondByMatches: 2 })
    ui.detailPlayerId = player.id
    const html = renderDetailOverlay()
    expect(html).toContain('满意度')
    expect(html).toContain('稳定')
    expect(html).toContain('出场时间')
    expect(html).toContain('data-action="satisfaction-dialogue"')
    expect(html).toContain('承诺 5 场改善出场')
    expect(html).toContain('赛季目标')
    expect(html).toContain('本季联赛排名前 10')
  })

  it('shows a disabled cooldown instead of repeating dialogue options', () => {
    const player = game.roster[0]
    ensureSatisfaction(game)
    const state = game.satisfaction![player.id]
    state.clock.matchSequence = 5
    const concern = openSatisfactionConcern(state, { kind: 'ambition', rootCauseId: 'goal:1', sourceEventId: 'season:1', respondByMatches: 2 })!
    concern.nextDiscussibleMatchSequence = 8
    ui.detailPlayerId = player.id
    const html = renderDetailOverlay()
    expect(html).toContain('还需 3 场正式比赛才能再次沟通')
    expect(html).not.toContain('data-action="satisfaction-dialogue"')
  })
})
