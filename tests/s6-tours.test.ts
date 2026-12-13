import { describe, expect, it } from 'vitest'
import { createInitialGame } from '../src/game/state.ts'
import { loadPveContent } from '../src/game/pve-content.ts'
import { SSS_LEGEND_TEAMS } from '../src/game/data/legend-teams.ts'
import { startingCa } from '../src/game/pve-strength.ts'
import {
  applyTour,
  graceDeadline,
  preserveTourUnlocks,
  syncTourHonours,
  toursFor,
  tourSeason,
  type TourAction,
} from '../src/game/tours.ts'
import {
  camp,
  chooseManual,
  eliteStation,
  manualOptions,
  skillOptions,
  expeditionGrade,
  newExpedition,
  recruitOptions,
  expeditionResult,
  chooseService,
  playerCa,
} from '../src/game/tours/expedition.ts'
import { leaguePairs, registerLeague, standings } from '../src/game/tours/league.ts'

function seasonSix() {
  const game = createInitialGame(412)
  game.season.index = 6
  if (game.world) game.world.seasonIndex = 6
  return game
}
type Save = ReturnType<typeof seasonSix>
function action(game: Save, a: TourAction, mode: 'free' | 'expedition' | 'superLeague' | 'sparring' = 'expedition') {
  const result = applyTour(game, { ...a, mode, season: tourSeason(game), revision: game.tours?.revision ?? 0 })
  expect(result.error).toBeUndefined()
  expect(result.ok).toBe(true)
}

describe('S6 tour rules', () => {
  it('starts from the same eighteen blank players without borrowing club progression', () => {
    const a = newExpedition(6, 0)
    const b = newExpedition(6, 0)
    expect(a.team.players).toEqual(b.team.players)
    expect(a.team.players).toHaveLength(18)
    expect(a.team.players.every((p) => !p.skills.length && !p.styleImprint && p.condition === 100)).toBe(true)
    expect(Math.abs(startingCa(a.team) - 850)).toBeLessThanOrEqual(5)
    const nine = a.team.players.find((p) => p.number === 9)!
    const before = playerCa(nine)
    chooseService(a, { type: 'service', service: 'focus', players: [nine.id] })
    expect(playerCa(nine) - before).toBeCloseTo(120, 0)
    expect(a.coins).toBe(2)
    expect(a.stage).toBe('ready')
    expect(recruitOptions(a, 'CF')).toEqual(recruitOptions(a, 'CF'))
  })
  it('uses the middle result, not the best of three, and a loss can end a run', () => {
    for (let a = 0; a <= 3; a++)
      for (let b = 0; b <= 3; b++)
        for (let c = 0; c <= 3; c++) {
          expect(expeditionGrade([a, b, c])).toBe([a, b, c].sort()[1])
        }
    const run = newExpedition(6, 0)
    expeditionResult(run, 'loss')
    expect(run.resolve).toBe(1)
    expect(run.stage).toBe('manual')
    expeditionResult(run, 'draw')
    expect(run.stage).toBe('ended')
  })
  it('lets each volume build a squad along all three routes, including a complete nine-match run', () => {
    for (const volume of [0, 1, 2]) {
      const run = newExpedition(6, volume)
      const elite = []
      for (let c = 0; c < 3; c++) {
        elite.push(eliteStation(run))
        const p = run.team.players.find((x) => x.number === 9)!
        expect(run.stage).toBe('prepare')
        if (c === 0) chooseService(run, { type: 'service', service: 'recruit', position: 'CF', choice: 1 })
        if (c === 1)
          chooseService(run, { type: 'service', service: 'skill', skill: skillOptions(run, p)[0], players: [p.id] })
        if (c === 2)
          chooseService(run, {
            type: 'service',
            service: 'imprint',
            imprint: 'seal-angle',
            players: [run.team.players[0].id],
          })
        expeditionResult(run, 'win')
        chooseManual(run, { type: 'manual', choice: manualOptions(run)[0] })
        expect(run.stage).toBe('route')
        const coins = run.coins
        chooseService(run, { type: 'service', station: eliteStation(run), service: 'basic', players: [p.id] })
        expeditionResult(run, 'win')
        expect(run.coins).toBe(coins + 4)
        expect(run.stage).toBe('camp')
        camp(run, { type: 'camp', choice: 0 })
        expeditionResult(run, 'win')
        expect(run.cleared).toBe(c + 1)
      }
      expect(elite[0]).toBe(['market', 'academy', 'studio'][volume])
      expect(new Set(elite).size).toBe(3)
      expect(run).toMatchObject({ matches: 9, stage: 'ended', cleared: 3 })
      expect(new Set(run.manuals).size).toBe(3)
      expect(run.equipped).toHaveLength(2)
      expect(run.team.players).toHaveLength(19)
      expect(run.team.players.every((p) => playerCa(p) <= 1501)).toBe(true)
    }
  })
  it('protects official cosmetics and only awards them once, even after changing seasons', () => {
    const game = seasonSix()
    action(game, { type: 'begin' })
    const tours = game.tours!
    const team = registerLeague(game, 6, undefined, 0)
    delete team.practice
    team.stage = 'ended'
    tours.superLeague = team
    tours.scores = [3, 0, 3]
    for (let round = 0; round < 11; round++) {
      for (const [home, away] of leaguePairs(round)) {
        team.results.push({ home, away, round, hg: home === 5 ? 1 : 0, ag: away === 5 ? 1 : 0, discipline: [0, 0] })
      }
    }
    syncTourHonours(game)
    syncTourHonours(game)
    expect(game.cosmetics!.unlockedTitles.filter((t) => t.startsWith('tour_')).sort()).toEqual([
      'tour_dynasty',
      'tour_legend',
    ])
    expect(game.cosmetics!.unlockedNameStyles).toContain('myth')
    expect(game.cosmetics!.unlockedKitDecals).toContain('kd_tour_shield')
    expect(game.cosmetics!.unlockedKitPatterns).toContain('tour_away')
    const other = seasonSix()
    const fake = structuredClone(game)
    fake.cosmetics!.equippedNameStyle = 'myth'
    preserveTourUnlocks(other, fake)
    expect(fake.cosmetics!.unlockedNameStyles).not.toContain('myth')
    expect(fake.cosmetics!.equippedNameStyle).toBeUndefined()
    preserveTourUnlocks(game, other)
    expect(other.cosmetics!.unlockedNameStyles).toContain('myth')
    game.season.index = 7
    if (game.world) game.world.seasonIndex = 7
    action(game, { type: 'begin' }, 'free')
    expect(game.tours!.archive[0]).toMatchObject({ grade: 3, season: 6, league: { points: 30, rank: 1 } })
    expect(game.tours!.scores).toEqual([])
  })
  it('rejects replays, invalid targets, stale seasons and fabricated rewards atomically', () => {
    const game = seasonSix()
    action(game, { type: 'begin' })
    const old = JSON.stringify(game.tours)
    for (const input of [
      { type: 'begin', revision: 0 },
      { type: 'begin', season: 5 },
      { type: 'finish', goals: 20 },
      { type: 'service', service: 'focus', players: ['missing'] },
      { type: 'service', service: 'group', players: ['x', 'x'] },
    ]) {
      expect(applyTour(game, { season: 6, revision: 1, mode: 'expedition', ...input }).ok).toBe(false)
      expect(JSON.stringify(game.tours)).toBe(old)
    }
  })
  it('generates the actual circle schedule with five home and five away matches each', () => {
    const fixtures = Array.from({ length: 11 }, (_, i) => leaguePairs(i)).flat()
    expect(new Set(fixtures.map(([a, b]) => [a, b].sort().join(':'))).size).toBe(55)
    for (let i = 0; i < 11; i++) {
      expect(fixtures.filter(([home]) => home === i)).toHaveLength(5)
      expect(fixtures.filter(([, away]) => away === i)).toHaveLength(5)
    }
    expect(leaguePairs(5).flat()).not.toContain(5)
    const table = standings([{ round: 0, home: 1, away: 5, hg: 0, ag: 2, discipline: [0, 0] }])
    expect(table[0]).toMatchObject({ slot: 5, points: 3, gf: 2 })
  })
  it('settles a real match, saves a checkpoint and never writes to club players or old challenges', () => {
    const game = seasonSix()
    const old = JSON.stringify([game.roster, game.pve, game.lineup, game.challengeHistory])
    action(game, { type: 'begin' })
    const id = game.tours!.expedition!.team.players[0].id
    action(game, { type: 'service', service: 'basic', players: [id], station: 'academy' })
    action(game, { type: 'play', segment: true })
    expect(game.tours?.live).toBeTruthy()
    const restored = JSON.parse(JSON.stringify(game)) as Save
    const nextSeason = structuredClone(restored)
    nextSeason.season.index = 7
    if (nextSeason.world) nextSeason.world.seasonIndex = 7
    const deadline = graceDeadline(nextSeason)
    expect(toursFor(nextSeason, deadline - 1).live?.mode).toBe('expedition')
    expect(toursFor(nextSeason, deadline).live).toBeUndefined()
    expect(toursFor(nextSeason, deadline).archive[0].season).toBe(6)
    action(game, { type: 'play' })
    const resume = { type: 'play', mode: 'expedition', season: 6, revision: restored.tours!.revision }
    expect(applyTour(nextSeason, resume, deadline - 1).ok).toBe(true)
    expect(toursFor(nextSeason, deadline - 1).season).toBe(7)
    expect(applyTour(nextSeason, resume, deadline - 1).ok).toBe(false)
    expect(nextSeason.tours?.expedition?.history).toEqual(game.tours?.expedition?.history)
    action(restored, { type: 'play' })
    expect(restored.tours?.expedition?.history).toEqual(game.tours?.expedition?.history)
    expect(game.tours?.expedition?.stage).toBe('manual')
    action(game, { type: 'quit' })
    action(game, { type: 'remember', players: [id] })
    const cards = game.tours!.keepsakes!
    expect(cards).toHaveLength(1)
    expect(cards[0]).toMatchObject({ season: 6, free: false, initial: 850, matches: 1 })
    expect(
      applyTour(game, {
        type: 'remember',
        players: [id],
        season: 6,
        mode: 'expedition',
        revision: game.tours!.revision,
      }).ok,
    ).toBe(false)
    action(game, { type: 'begin' })
    expect(game.tours!.keepsakes).toEqual(cards)
    expect(JSON.stringify([game.roster, game.pve, game.lineup, game.challengeHistory])).toBe(old)
  })
  it('gates official league entry, permits independent practice and correctly settles ten matches', async () => {
    await loadPveContent()
    const game = seasonSix()
    expect(applyTour(game, { mode: 'superLeague', type: 'begin', season: 6, revision: 0 }).ok).toBe(false)
    action(game, { type: 'begin', slot: 0 }, 'sparring')
    action(game, { type: 'play' }, 'sparring')
    expect(game.tours!.superLeague).toBeUndefined()
    game.pve ??= { legends: {}, peak: { cleared: 0, history: [] }, cups: {}, trophies: [] }
    for (const t of SSS_LEGEND_TEAMS)
      game.pve.legends[t.id] = { played: 1, won: 1, drawn: 0, lost: 0, goals: 1, conceded: 0 }
    if (game.roster.length < 23) game.roster.push(...structuredClone(game.aiTeams[0].players))
    const players = [
      ...game.roster.filter((p) => p.positions.GK > 0).slice(0, 2),
      ...game.roster.filter((p) => !p.positions.GK).slice(0, 21),
    ].map((p) => p.id)
    action(game, { type: 'begin', players }, 'superLeague')
    for (let i = 0; i < 10; i++) action(game, { type: 'play' }, 'superLeague')
    const season = game.tours!.superLeague!
    expect(season.results).toHaveLength(55)
    expect(standings(season.results).every((t) => t.played === 10)).toBe(true)
    expect(season.stage).toBe('ended')
    expect(
      applyTour(game, { type: 'begin', players, revision: game.tours!.revision, season: 6, mode: 'superLeague' }).ok,
    ).toBe(false)
  })
})
