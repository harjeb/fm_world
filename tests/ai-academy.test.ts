import { describe, expect, it } from 'vitest'
import { aiAcademyBaseCa, grantAISeasonYouth, grantAllAISeasonYouth } from '../src/game/ai-academy.ts'
import { AI_SQUAD_LIMIT, createAIClub } from '../src/game/ai-club.ts'
import { createRandomPlayer } from '../src/game/data/random-players.ts'
import { basePlayerMarketValue } from '../src/game/pricing.ts'
import { initialDisplayCA } from '../src/game/rating.ts'
import { refreshAILineup, validateLineup } from '../src/game/squad.ts'
import { advanceWorldSeason, buildOwnerlessTeams, createOwnerlessWorld, createWorldGame, worldTransferTeams } from '../src/game/world.ts'
import { youthStars } from '../src/game/youth-rating.ts'
import type { Player } from '../src/game/types.ts'

function setup() {
  const { world } = createOwnerlessWorld(192, 1_800_000_000_000)
  const club = world.clubs[0]
  const team = buildOwnerlessTeams(world, 192)[club.id]
  const state = createAIClub(club, 192)
  return { world, club, team, state }
}

describe('AI 季初青训', () => {
  it('设施沿阶段提高基础 CA，非满级封顶 4.5 星，满设施稳定为 5 星 230–240 的 16 岁球员', () => {
    const { world, club, team, state } = setup()
    for (let stage = 2; stage <= 25; stage++) expect(aiAcademyBaseCa(stage, 0.5)).toBeGreaterThan(aiAcademyBaseCa(stage - 1, 0.5))
    expect(youthStars(aiAcademyBaseCa(1, 0))).toBe(3)
    expect(youthStars(aiAcademyBaseCa(24, 0.999))).toBe(4.5)
    expect(aiAcademyBaseCa(24, 0.999)).toBeLessThan(230)
    expect(youthStars(aiAcademyBaseCa(25, 0))).toBe(5)
    expect(aiAcademyBaseCa(25, 1)).toBeLessThanOrEqual(240)
    state.economy.academy = 25
    const rosterSize = team.players.length
    const free: Player[] = []
    const { graduate } = grantAISeasonYouth(club, team, state, world, 192, free, new Set())!
    expect(graduate.age).toBe(16)
    expect(initialDisplayCA(graduate)).toBeGreaterThanOrEqual(231.9)
    expect(initialDisplayCA(graduate)).toBeLessThanOrEqual(238.1)
    expect(graduate.youthOrigin?.aiIntake).toEqual({ clubId: club.id, seasonIndex: 1, stars: 5 })
    expect(graduate.youthOrigin?.attrBalanceVersion).toBe(1)
    expect(graduate.youthOrigin?.promotedAt).toBe(world.seasonStartedAt)
    expect(team.players).toHaveLength(rosterSize + 1)
    expect(free).toHaveLength(0)
    expect(grantAISeasonYouth(club, team, structuredClone(state), world, 192, free, new Set())).toBeUndefined()
  })

  it('S4 忽略设施给每队一名当前能力 5 星青年，S5 恢复按设施，账本防重复', () => {
    const { world, club, team, state } = setup()
    state.economy.academy = 1
    const first = grantAISeasonYouth(club, team, state, { ...world, seasonIndex: 4 }, 192, [], new Set())!.graduate
    expect(first.youthOrigin?.aiIntake).toEqual({ clubId: club.id, seasonIndex: 4, stars: 5 })
    expect(youthStars(initialDisplayCA(first))).toBe(5)
    expect(state.economy.academy).toBe(1)
    expect(grantAISeasonYouth(club, team, structuredClone(state), { ...world, seasonIndex: 4 }, 192, [], new Set())).toBeUndefined()
    const second = grantAISeasonYouth(club, team, state, { ...world, seasonIndex: 5 }, 192, [], new Set())!.graduate
    expect(initialDisplayCA(second)).toBeCloseTo(aiAcademyBaseCa(1, 0.5), -1)
    expect(youthStars(initialDisplayCA(second))).toBeLessThan(5)
  })

  it('满员卖原始 CA 最低的可售替补，不卖首发和受保护的新星，成交价入账', () => {
    const { world, club, team, state } = setup()
    while (team.players.length < AI_SQUAD_LIMIT) team.players.push(createRandomPlayer({ seed: team.players.length, position: 'W', tier: 2 }))
    refreshAILineup(team)
    const starters = new Set(team.lineup.starters.map(({ playerId }) => playerId))
    const starter = team.players.find((p) => starters.has(p.id))!
    const [protectedBench, weakestBench] = team.players.filter((p) => !starters.has(p.id))
    for (const player of team.players) player.age = 24
    Object.assign(protectedBench, { age: 23, pa: 900, starKey: protectedBench.id })
    // 只降低原始属性：证明卖人不按当前装备卡 CA，也不会拿首发腾位置。
    for (const key of Object.keys(starter.baseAttrs) as (keyof Player['baseAttrs'])[]) {
      starter.baseAttrs[key] *= .1
      protectedBench.baseAttrs[key] *= .2
      weakestBench.baseAttrs[key] *= .45
    }
    const outIndex = team.players.indexOf(weakestBench)
    state.cards[String(outIndex)] = { rating: 999, attrs: { ...weakestBench.attrs } }
    const free: Player[] = []
    const before = state.economy.balance
    const { graduate, sale } = grantAISeasonYouth(club, team, state, world, 192, free, new Set())!
    expect(sale?.playerId).toBe(weakestBench.id)
    expect(sale?.amount).toBe(Math.round(basePlayerMarketValue(weakestBench) * .9))
    expect(state.economy.balance).toBe(before + sale!.amount)
    expect(team.players).toHaveLength(AI_SQUAD_LIMIT)
    expect(team.players.some((p) => p.id === starter.id)).toBe(true)
    expect(team.players.some((p) => p.id === protectedBench.id)).toBe(true)
    expect(team.players.some((p) => p.id === weakestBench.id)).toBe(false)
    expect(team.players[outIndex].id).toBe(graduate.id)
    expect(state.cards[String(outIndex)]).toBeUndefined()
    expect(free[0].id).toBe(weakestBench.id)
    expect(free[0].releasedToMarket).toBe(true)
    expect(free[0].attrs).toEqual(weakestBench.baseAttrs)
    expect(validateLineup(team.players, team.lineup).valid).toBe(true)
  })

  it('真人拥有的俱乐部不发；没有队伍名单的联机路径也不会假发', () => {
    const { world, club, team, state } = setup()
    const size = team.players.length
    grantAllAISeasonYouth(world, { [club.id]: team }, { [club.id]: state }, 192, [], { owners: { [club.id]: 'manager' } })
    grantAllAISeasonYouth(world, {}, { [club.id]: state }, 192, [])
    expect(team.players).toHaveLength(size)
    expect(state.academyIntakeSeason).toBeUndefined()
  })

  it('单机本区与异区开局都提拔；异区球员换季不消失，随季增龄并再提拔一人', () => {
    const game = createWorldGame(193, undefined, undefined, 1_800_000_000_000)
    const local = game.aiTeams[0]
    expect(local.players.filter((player) => player.youthOrigin?.aiIntake?.seasonIndex === 1)).toHaveLength(1)
    expect(game.roster.some((player) => player.youthOrigin?.aiIntake)).toBe(false)
    const remoteId = game.world!.clubs.find((club) => !club.isPlayer && club.tier === 'champions')!.id
    const squad = () => worldTransferTeams(game).find((team) => team.id === remoteId)!.players
    const graduate = squad().find((player) => player.youthOrigin?.aiIntake?.seasonIndex === 1)!
    expect(graduate).toBeDefined()
    for (const fixture of game.season.fixtures) {
      fixture.played = true
      fixture.score = { home: 0, away: 0 }
    }
    game.season.finished = true
    expect(advanceWorldSeason(game, game.createdAt + 10_000_000_000).ok).toBe(true)
    expect(squad().find((player) => player.id === graduate.id)?.age).toBe(17)
    expect(squad().filter((player) => player.youthOrigin?.aiIntake?.seasonIndex === 2)).toHaveLength(1)
  })
})
