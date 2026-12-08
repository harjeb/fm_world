import { expect, it } from 'vitest'
import { untrainedPlayer } from '../src/game/cards.ts'
import { createWorldGame, simulateOtherDivisions, worldTransferTeams } from '../src/game/world.ts'
import { progressAbstractStyleImprints } from '../src/game/style-imprint-abstract.ts'

it('skips abstract progress when an AI player has no eligible position', () => {
  const game = createWorldGame(891)
  game.world!.seasonIndex = 5
  const team = worldTransferTeams(game)[0]
  const player = team.players[0]
  player.positions = { GK: 0, CB: 0, W: 0, CM: 0, ST: 0 }
  player.detailedPositions = undefined
  delete player.styleImprint
  expect(() => progressAbstractStyleImprints(game.world!, team, 1)).not.toThrow()
  expect(game.world!.abstractStyleImprints?.[player.id]).toBeUndefined()
})

it('单机跨赛区仅按真实赛轮发出场经验，旧轮次不补发、转会剥卡不掉进度', () => {
  const game = createWorldGame(890)
  const world = game.world!
  simulateOtherDivisions(game, 1)
  expect(world.abstractStyleImprints).toBeUndefined()
  world.seasonIndex = game.season.index = 5
  const division = world.divisions.find(d => d.divisionId !== world.playerDivisionId)!
  const club = division.clubIds!.find(id => id !== 'player')!
  const before = worldTransferTeams(game).find(t => t.id === club)!
  expect(before.players.every(p => p.styleImprint?.xp === 0)).toBe(true)
  simulateOtherDivisions(game, 7)
  const roster = worldTransferTeams(game).find(t => t.id === club)!
  const starters = roster.lineup.starters.map(s => roster.players.find(p => p.id === s.playerId)!)
  expect(starters.some(p => p.styleImprint!.xp > 0)).toBe(true)
  expect(Math.max(...roster.players.map(p => p.styleImprint?.xp ?? 0))).toBeLessThanOrEqual(6 * 8)
  const snapshot = structuredClone(world.abstractStyleImprints)
  simulateOtherDivisions(game, 7)
  expect(world.abstractStyleImprints).toEqual(snapshot)
  const signing = untrainedPlayer(starters.find(p => p.styleImprint!.xp > 0)!)
  expect(signing.styleImprint).toEqual(snapshot![signing.id])
  simulateOtherDivisions(game, 38)
  const finished = worldTransferTeams(game).find(t => t.id === club)!
  expect(finished.players.some(p => p.styleImprint?.xp === 240)).toBe(true)
  expect(finished.players.every(p => (p.styleImprint?.xp ?? 0) <= 240)).toBe(true)
  expect(game.roster.every(p => !p.styleImprint)).toBe(true)
})
