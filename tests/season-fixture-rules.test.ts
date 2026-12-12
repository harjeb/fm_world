import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { MatchEngine } from '../src/game/match/engine.ts'
import { STANDARD_MATCH_ENVIRONMENT } from '../src/game/match/environment.ts'
import { simulateAIvsAIState, teamInputFromAI } from '../src/game/match/setup.ts'
import { advanceSeasonRound, simulateFixture } from '../src/game/season.ts'
import { createInitialGame } from '../src/game/state.ts'
import { game, setGame } from '../src/ui/state.ts'

const balance = { offside: true, rebalanceV2: true, normalShotGoalBase: 0.28, keeperOnTargetXg: true, homeAtmosphereScale: 0.5 }

describe('offline league simulation', () => {
  it('serves existing AI bans once per completed round without a world save', () => {
    const save = createInitialGame(31415)
    const [served, next] = save.aiTeams[0].players
    save.suspensions = { [served.id]: { matches: 1, atRound: 1 }, [next.id]: { matches: 2, atRound: 2 } }
    for (const fixture of save.season.fixtures.filter(f => f.round === 1)) {
      fixture.played = true
      fixture.score = { home: 0, away: 0 }
    }
    expect(advanceSeasonRound(save).ok).toBe(true)
    expect(save.suspensions[served.id]).toBeUndefined()
    expect(save.suspensions[next.id]).toEqual({ matches: 2, atRound: 2 })
  })

  it('keeps a full AI side during a run of injuries without reinstating suspended players', () => {
    const save = createInitialGame(31415)
    const ai = save.aiTeams[0]
    const outfield = ai.players.filter(player => !player.positions.GK)
    const banned = outfield[0].id
    const injured = new Set(outfield.slice(10).map(player => player.id))
    const input = teamInputFromAI(ai, new Set([banned]), { rotate: true, repairLineup: true, injured })
    const ids = input.starters.map(s => s.player.id)
    expect(new Set(ids).size).toBe(11)
    expect(ids).not.toContain(banned)
    expect(ids.filter(id => injured.has(id))).toHaveLength(1)
    expect(input.starters.filter(s => s.player.positions.GK > 0).map(s => s.slotId)).toEqual(['gk'])
  })

  it('uses the same abstract match rules for automatic player and AI fixtures', () => {
    const save = createInitialGame(31415)
    const fixture = save.season.fixtures.find(f => f.isPlayer)!
    const spy = vi.spyOn(MatchEngine.prototype, 'simulate')
    try {
      expect(simulateFixture(save, fixture, true)?.autoSimulated).toBe(true)
      expect(spy.mock.results[0].value).toMatchObject(balance)
    } finally {
      spy.mockRestore()
    }
    expect(simulateAIvsAIState(save.aiTeams[0], save.aiTeams[1], 18, 90)).toMatchObject(balance)
  })
})

describe('season score column', () => {
  const original = game
  let fixtureRow: typeof import('../src/ui/components.ts').fixtureRow
  beforeAll(async () => {
    const storage = { getItem: () => null, setItem() {}, removeItem() {} }
    vi.stubGlobal('localStorage', storage)
    vi.stubGlobal('window', { localStorage: storage, location: { search: '', hash: '', origin: 'http://localhost' }, addEventListener() {}, matchMedia: () => ({ matches: false }) })
    vi.stubGlobal('document', { documentElement: { dataset: {} }, querySelector: () => null, querySelectorAll: () => [], addEventListener() {} })
    setGame(createInitialGame(31415))
    ;({ fixtureRow } = await import('../src/ui/components.ts'))
  })
  afterAll(() => { setGame(original); vi.unstubAllGlobals() })

  it('keeps weather, surface and wind graphic-only with accessible details and independent score tips', () => {
    const fixture = { ...game.season.fixtures[0], played: true, score: { home: 2, away: 1 }, scorers: [{ name: 'Test', goals: 2, playerId: 'p1' }] }
    expect(fixtureRow(fixture)).not.toContain('fx-env')
    for (const environment of [STANDARD_MATCH_ENVIRONMENT, { ...STANDARD_MATCH_ENVIRONMENT, windSpeed: 11 }]) {
      const html = fixtureRow(fixture, { environment })
      const icons = html.match(/<span class="fx-env"[^>]*>([\s\S]*?)<\/span>/)?.[1] ?? ''
      expect(icons.match(/<svg /g)).toHaveLength(3)
      expect(icons.replace(/<[^>]*>/g, '').trim()).toBe('')
      expect(html).toContain('2 : 1')
      expect(html).toContain('进球：Test')
      expect(html).toContain('data-tip-title="球场环境"')
      expect(html).toContain(environment.windSpeed ? '11m/s' : '无风')
    }
  })
})
