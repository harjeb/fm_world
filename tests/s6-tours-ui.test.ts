import { describe, expect, it, beforeAll } from 'vitest'
import { createInitialGame } from '../src/game/state.ts'
import { toursFor } from '../src/game/tours.ts'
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
    expect(view).toContain('data-challenge-mode="superLeague"')
    expect(view).not.toContain('data-challenge-mode="dynasty"')
    expect(view).toContain('单场演练')
    ui.challengeMode = 'dynasty'
    expect(renderChallenge()).not.toMatch(/王朝远征|自由远征|18 名白板球员/)
    expect(renderTours(game, false)).toBe('')
    expect(tourNavigate({ dataset: { tourTab: 'resume', value: 'free' } })).not.toBe('dynasty')
  })

  it('keeps retired expedition medals out of the league archive', () => {
    const game = createInitialGame(4500)
    game.season.index = 7
    if (game.world) game.world.seasonIndex = 7
    game.tours = toursFor(game)
    game.tours.archive.push({ season: 6, grade: 3, scores: [3, 3], league: { points: 21, rank: 2, titles: [] } })
    const view = renderTours(game, true)
    expect(view).toContain('超联第 2 名')
    expect(view).not.toContain('王朝奠基人')
  })
})
