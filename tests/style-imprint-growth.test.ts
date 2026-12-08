import { describe, expect, it } from 'vitest'
import { untrainedPlayer } from '../src/game/cards.ts'
import { buyFreeAgent } from '../src/game/market.ts'
import { createInitialGame } from '../src/game/state.ts'
import { advanceWorldSeason, createWorldGame } from '../src/game/world.ts'
import { awardStyleImprintXp, selectStyleImprint, STYLE_IMPRINT_GOLD_XP, STYLE_IMPRINT_MAX_XP, styleImprintTier } from '../src/game/style-imprint.ts'
import type { MatchRecord, PlayerMatchStats } from '../src/game/types.ts'

const seasonFive = () => {
  const game = createInitialGame(1405)
  game.season.index = 5
  game.economy!.balance = 50_000_000
  const player = game.roster.find(item => !item.basePositions.GK)!
  player.detailedPositions = { ...player.detailedPositions, CB: 85, CMF: 85 }
  return game
}

function stat(playerId: string, minutes: number, actions = 0): PlayerMatchStats {
  return { sourceId: playerId, styleImprintId: 'half-turn', position: 'CMF', minutes, side: 'home', styleImprintActions: actions } as PlayerMatchStats
}

function official(playerId: string, minutes: number, actions = 0): MatchRecord {
  return {
    seasonIndex: 5, isLeague: true, playerStats: [stat(playerId, minutes, actions)],
    mode: 'league', cupId: undefined,
  } as unknown as MatchRecord
}

describe('S5 风格烙印成长节奏与流转回归', () => {
  it('主力即使整季 0 次动作触发，也能在 1 个赛季内从 0 升到彩色满级', () => {
    const game = seasonFive()
    const player = game.roster.find(item => !item.basePositions.GK)!
    expect(selectStyleImprint(game, player.id, 'half-turn').ok).toBe(true)
    for (let match = 1; match <= 10; match++) awardStyleImprintXp(game.roster, official(player.id, 90), 'home')
    expect(player.styleImprint!.xp).toBe(STYLE_IMPRINT_GOLD_XP)
    expect(styleImprintTier(player.styleImprint!.xp)).toBe('gold')
    for (let match = 11; match <= 30; match++) awardStyleImprintXp(game.roster, official(player.id, 90), 'home')
    expect(player.styleImprint!.xp).toBe(STYLE_IMPRINT_MAX_XP)
    expect(styleImprintTier(player.styleImprint!.xp)).toBe('rainbow')
    for (let match = 1; match <= 5; match++) expect(awardStyleImprintXp(game.roster, official(player.id, 90), 'home')).toEqual([])
    expect(player.styleImprint!.xp).toBe(STYLE_IMPRINT_MAX_XP)
  })

  it('替补 5 XP 保底也能在第 1 赛季出金、第 2 赛季内升彩', () => {
    const game = seasonFive()
    const player = game.roster.find(item => !item.basePositions.GK)!
    selectStyleImprint(game, player.id, 'half-turn')
    for (let match = 1; match <= 38; match++) awardStyleImprintXp(game.roster, official(player.id, 30), 'home')
    expect(player.styleImprint!.xp).toBe(190)
    expect(styleImprintTier(player.styleImprint!.xp)).toBe('gold')
    for (let match = 1; match <= 10; match++) awardStyleImprintXp(game.roster, official(player.id, 30), 'home')
    expect(player.styleImprint!.xp).toBe(STYLE_IMPRINT_MAX_XP)
    expect(player.styleImprint!.xp / 5).toBeLessThanOrEqual(48)
  })

  it('友谊赛 / 传奇挑战 / 巅峰之路、杯赛活动与 <5 分钟出场不发经验', () => {
    const game = seasonFive()
    const player = game.roster.find(item => !item.basePositions.GK)!
    selectStyleImprint(game, player.id, 'half-turn')
    for (const [mode, cupId] of [['friendly', undefined], ['legend', undefined], ['peak', undefined], ['cup', 'season-event-draft']] as const) {
      const record = { ...official(player.id, 90), isLeague: false, mode, cupId } as MatchRecord
      expect(awardStyleImprintXp(game.roster, record, 'home')).toEqual([])
      expect(player.styleImprint!.xp).toBe(0)
    }
    expect(awardStyleImprintXp(game.roster, official(player.id, 4, 3), 'home')).toEqual([expect.objectContaining({ base: 0, actionXp: 6, after: 6 })])
    expect(player.styleImprint!.xp).toBe(6)
  })

  it('换路线清零、卸卡/换卡保留、untrainedPlayer 保留、买人成交保留', () => {
    const game = seasonFive()
    const player = game.roster.find(item => !item.basePositions.GK)!
    selectStyleImprint(game, player.id, 'half-turn')
    player.styleImprint!.xp = 126
    expect(untrainedPlayer(player).styleImprint).toEqual({ id: 'half-turn', xp: 126 })
    expect(selectStyleImprint(game, player.id, 'box-wall')).toEqual({ ok: true, changed: true })
    expect(player.styleImprint).toEqual({ id: 'box-wall', xp: 0 })

    const free = game.freeStars[0]!
    free.releasedToMarket = true
    free.styleImprint = { id: 'final-through', xp: 166 }
    const result = buyFreeAgent(game, free.id)
    expect(result.ok).toBe(true)
    const signed = game.roster.find(item => item.id === free.id)!
    expect(signed.styleImprint).toEqual({ id: 'final-through', xp: 166 })
  })

  it('40 岁退役重生为 16 岁新苗时清空烙印，不会把上一代的金／彩进度带进新时代', () => {
    const game = createWorldGame(1406)
    game.season.index = 5
    game.world!.seasonIndex = 5
    const star = game.freeStars.find(player => player.starKey)!
    star.age = 40
    star.styleImprint = { id: 'half-turn', xp: STYLE_IMPRINT_MAX_XP }
    game.roster.push(star)
    game.freeStars = game.freeStars.filter(player => player.id !== star.id)
    game.season.finished = true
    for (const fixture of game.season.fixtures) { fixture.played = true; fixture.score = { home: 0, away: 0 } }
    for (const division of game.world!.divisions) for (const fixture of division.fixtures) { fixture.played = true; fixture.score = { home: 0, away: 0 } }
    expect(advanceWorldSeason(game, Date.now()).ok).toBe(true)
    const regen = game.freeStars.find(player => player.starKey === star.starKey && player.id.startsWith('regen-'))
    expect(regen, '高龄球星应有一名 16 岁重生苗').toBeTruthy()
    expect(regen!.age).toBe(16)
    expect(regen!.styleImprint).toBeUndefined()
    expect(game.roster.some(player => player.id === star.id)).toBe(false)
  })
})
