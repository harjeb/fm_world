import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createInitialGame } from '../src/game/state.ts'
import { createContractPromise } from '../src/game/negotiation.ts'
import { ensureSatisfaction } from '../src/game/satisfaction-game.ts'
import { openSatisfactionConcern } from '../src/game/satisfaction.ts'
import { game, setGame, ui } from '../src/ui/state.ts'

let renderDetailOverlay: typeof import('../src/ui/screens/overlays.ts').renderDetailOverlay
let renderNegotiationOverlay: typeof import('../src/ui/screens/overlays.ts').renderNegotiationOverlay
let renderClub: typeof import('../src/ui/screens/club.ts').renderClub
let satisfactionSummaryTag: typeof import('../src/ui/satisfaction-view.ts').satisfactionSummaryTag
let originalGame: typeof game
let originalUi: typeof ui

beforeAll(async () => {
  originalGame = game
  originalUi = { ...ui }
  const storage = { getItem: () => null, setItem: () => {}, removeItem: () => {} }
  vi.stubGlobal('localStorage', storage)
  vi.stubGlobal('window', { localStorage: storage, location: { search: '', hash: '', origin: 'http://localhost' }, addEventListener() {}, matchMedia: () => ({ matches: false }) })
  vi.stubGlobal('document', { documentElement: { dataset: {} }, querySelector: () => null, querySelectorAll: () => [], addEventListener() {} })
  ;({ renderDetailOverlay, renderNegotiationOverlay } = await import('../src/ui/screens/overlays.ts'))
  ;({ renderClub } = await import('../src/ui/screens/club.ts'))
  ;({ satisfactionSummaryTag } = await import('../src/ui/satisfaction-view.ts'))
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

  it('does not mutate satisfaction while rendering, hides monitoring countdown, disables explain on broken-promise, and disables survival in division2', () => {
    const uninit = createInitialGame(110)
    delete uninit.satisfaction
    setGame(uninit)
    expect(satisfactionSummaryTag(uninit.roster[0])).toBe('')
    expect(uninit.satisfaction).toBeUndefined()

    ensureSatisfaction(uninit)
    const p = uninit.roster[0]
    const state = uninit.satisfaction![p.id]
    state.exemptAppearances = [{ matchId: 'ex-1' }, { matchId: 'ex-2' }]
    state.history.push({ eventId: 'h1', at: { season: 1, matchSequence: 1, worldDay: 1 }, before: 70, after: 66, reasonCodes: ['promise-breached'] })
    const broken = openSatisfactionConcern(state, { kind: 'broken-promise', rootCauseId: 'broken:1', sourceEventId: 'ev:1', respondByMatches: 2 })!
    expect(satisfactionSummaryTag(p)).toContain('待沟通')
    ui.detailPlayerId = p.id
    const brokenHtml = renderDetailOverlay()
    expect(brokenHtml).toContain('已豁免 2 场伤停/停赛')
    expect(brokenHtml).toContain('变化记录：70 → 66')
    expect(brokenHtml).toMatch(/disabled[^>]*title="[^"]*明确违约后无法再靠口头解释安抚[^"]*">解释并安抚/)

    broken.status = 'monitoring'
    state.transferRequest = { concernId: broken.id, opened: { season: 1, matchSequence: 1, worldDay: 1 }, status: 'active' }
    expect(satisfactionSummaryTag(p)).toContain('转会请求')
    const monitoringHtml = renderDetailOverlay()
    expect(monitoringHtml).not.toContain('场正式比赛内处理')

    const fa = uninit.freeStars[0]
    uninit.season.tier = 'division2'
    ui.negotiation = { kind: 'free', playerId: fa.id, asking: 1000, value: 1000, offer: 1000, goal: 'top-half', role: 'rotation' }
    const negoHtml = renderNegotiationOverlay()
    expect(negoHtml).toMatch(/data-goal="survival"[^>]*disabled/)
  })

  it('unifies role brief and transfer-request renewal block on the club contracts tab', () => {
    const player = game.roster[0]
    player.contract = {
      clubId: 'player', wage: 2_000, expiresSeason: 2,
      promise: createContractPromise('star', 1, 1),
    }
    ensureSatisfaction(game)
    const state = game.satisfaction![player.id]
    state.appearances = [{ matchId: 'm1', minuteShare: 0.8 }]
    const concern = openSatisfactionConcern(state, { kind: 'playing-time', rootCauseId: 'role:star', sourceEventId: 'm:1' })!
    state.transferRequest = { concernId: concern.id, opened: { ...state.clock }, status: 'active' }
    ui.clubTab = 'contracts'
    const html = renderClub()
    expect(html).toContain('定位 绝对核心 · 近 1 场 80%/50%')
    expect(html).not.toContain('定位承诺 0/0 场')
    expect(html).toContain('已提转会请求，拒绝常规续约')
    expect(html).toContain('>拒续约</button>')
    expect(html).toContain('data-action="open-satisfaction"')
    expect(html).toContain('名球员待沟通')
  })

  it('makes 待沟通 tag clickable and promotes urgent satisfaction panel above profile-grid', () => {
    const player = game.roster[0]
    ensureSatisfaction(game)
    const state = game.satisfaction![player.id]
    openSatisfactionConcern(state, { kind: 'ambition', rootCauseId: 'goal:5', sourceEventId: 'season:5', respondByMatches: 2 })
    const tagHtml = satisfactionSummaryTag(player)
    expect(tagHtml).toContain('data-action="open-satisfaction"')
    expect(tagHtml).toContain('待沟通')
    ui.detailPlayerId = player.id
    const detailHtml = renderDetailOverlay()
    const satIdx = detailHtml.indexOf('profile-satisfaction--urgent')
    const gridIdx = detailHtml.indexOf('class="profile-grid"')
    expect(satIdx).toBeGreaterThan(-1)
    expect(gridIdx).toBeGreaterThan(satIdx)
  })
})
