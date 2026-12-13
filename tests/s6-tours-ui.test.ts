import { describe, expect, it, beforeAll } from 'vitest'
import { createInitialGame } from '../src/game/state.ts'
import { applyTour } from '../src/game/tours.ts'
import { loadPveContent } from '../src/game/pve-content.ts'
import { renderChallenge } from '../src/ui/screens/challenge.ts'
import { setGame, ui } from '../src/ui/state.ts'
import { renderTours, tourNavigate } from '../src/ui/tours.ts'

beforeAll(loadPveContent)

describe('S6 challenge screens', () => {
  it('hides both tabs before S6 and separates official entry from free practice', () => {
    const game = createInitialGame(71520)
    setGame(game)
    ui.challengeMode = 'superLeague'
    expect(renderChallenge()).not.toContain('data-challenge-mode="dynasty"')
    expect(renderChallenge()).not.toContain('data-challenge-mode="superLeague"')
    game.season.index = 6
    if (game.world) game.world.seasonIndex = 6
    const view = renderChallenge()
    expect(view).toContain('正式资格')
    expect(view).toContain('data-challenge-mode="dynasty"')
    expect(view).toContain('单场演练')
    ui.challengeMode = 'dynasty'
    expect(renderChallenge()).toContain('18 名白板球员')
    expect(renderChallenge()).toContain('自由远征')
  })

  it('previews all training paths without spending coins and keeps the last result above the next decision', () => {
    const game = createInitialGame(4500)
    game.season.index = 6
    if (game.world) game.world.seasonIndex = 6
    expect(applyTour(game, { type: 'begin', season: 6, revision: 0, mode: 'expedition' }).ok).toBe(true)
    const view = () => renderTours(game, false)
    const choose = (value: string) => tourNavigate({ dataset: { tourTab: 'station', value } })
    expect(view()).toContain('建队核心推荐')
    expect(view()).toContain('850 → 970')
    choose('market')
    expect(view()).toContain('潜力新星')
    expect(view()).toContain('成名老将')
    choose('studio')
    expect(view()).toContain('技能课')
    expect(view()).toContain('金色烙印')
    const run = game.tours!.expedition!
    expect(run.coins).toBe(4)
    expect(run.stage).toBe('prepare')
    run.stage = 'manual'
    run.matches = 1
    run.history.push({
      id: 'sample',
      result: 'win',
      score: { home: 2, away: 1 },
      homeName: 'A',
      awayName: 'B',
      home: true,
      title: '首战',
    })
    const after = view()
    expect(after).toContain('2 : 1')
    expect(after.indexOf('2 : 1')).toBeLessThan(after.indexOf('获得一本战术手册'))
  })
})
