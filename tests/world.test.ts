import { describe, expect, it } from 'vitest'
import { ELEVEN_SQUAD_SIZE } from '../src/game/eleven.ts'
import { AI_MIN_SQUAD } from '../src/game/squad.ts'
import {
  REGEN_BASE_CA_DELTA,
  REGEN_BASE_CA_MAX,
  REGEN_CEILING_DELTA,
  REGEN_CEILING_MAX,
  REGEN_PA_DELTA,
  advanceWorldSeason,
  createWorldGame,
  makeRegen,
  payWorldWages,
  d2ClubChoices,
  createOwnerlessWorld,
  createWorldGameFromWorld,
  advanceOwnerlessWorld,
  buildOwnerlessTeams,
  buildWorldDivision,
  expandWorldConference,
  ownerlessWorldFromClub,
  rolloverOwnerlessTeams,
  worldForClub,
  worldTransferTeams,
} from '../src/game/world.ts'
import { createPlayerFromSeed, seedById } from '../src/game/data/players.ts'
import { caCeilingOf, caOf } from '../src/game/ca.ts'
import { isMainAttr, mainAttrsFor } from '../src/game/scale.ts'
import { catchUpExpansionAIClub, createAIClub, equipAICards, playerCa, recoverWipedAITeamCards, seedAIClubs } from '../src/game/ai-club.ts'
import { lineupRating } from '../src/game/club-rating.ts'
import { createSeason, startLeagueMatch, startNextSeason, updateSeasonTable } from '../src/game/season.ts'
import { seasonEndAt, seasonStartForRound } from '../src/game/calendar.ts'
import { aiTransferOffers, buyFreeAgent, joinRoster, releasePlayer, renewContract, sellerSquadError, signWorldClubPlayer, transferWindowOpen, playerMarketValue } from '../src/game/market.ts'
import { negotiationDemands } from '../src/game/negotiation.ts'
import { isLocalFreeAgentAvailable, refreshLocalFreeMarket } from '../src/game/free-market.ts'
import { economyOf } from '../src/game/economy.ts'
import { recordMatchDiscipline, serveSuspensions } from '../src/game/discipline.ts'
import { MatchEngine } from '../src/game/match/engine.ts'
import { allPlayers, inputFor, makeTeams } from './helpers.ts'
import { ALL_ATTRIBUTES, type GameState } from '../src/game/types.ts'

function finishSeason(game: GameState, playerGoals = 5): void {
  for (const fixture of game.season.fixtures) {
    const playerHome = fixture.homeId === 'player'
    if (fixture.isPlayer) fixture.score = playerHome ? { home: playerGoals, away: 0 } : { home: 0, away: playerGoals }
    else fixture.score = { home: 1, away: 1 }
    fixture.played = true
  }
  game.season.round = 38
  updateSeasonTable(game)
}

function next(game: GameState): ReturnType<typeof startNextSeason> {
  return startNextSeason(game, seasonEndAt(game.season.startedAt, game.season.clockShift))
}

describe('三级共享世界', () => {
  it('创建冠军/一级/二级南北区，玩家从二级队开始', () => {
    const game = createWorldGame(1)
    expect(game.world!.clubs).toHaveLength(80)
    expect(game.world!.divisions).toHaveLength(4)
    expect(game.world!.divisions.map((d) => d.clubIds?.length)).toEqual([20, 20, 20, 20])
    expect(game.world!.clubs.filter((club) => club.tier === 'champions')).toHaveLength(20)
    expect(game.world!.clubs.filter((club) => club.tier === 'division1')).toHaveLength(20)
    expect(game.world!.clubs.filter((club) => club.tier === 'division2' && club.conference === 'north')).toHaveLength(20)
    expect(game.world!.clubs.filter((club) => club.tier === 'division2' && club.conference === 'south')).toHaveLength(20)
    expect(game.world!.clubs.find((club) => club.id === 'player')?.tier).toBe('division2')
    expect(game.roster).toHaveLength(ELEVEN_SQUAD_SIZE)
    expect(game.freeStars).toHaveLength(450)
    expect(game.reserveStars).toHaveLength(150)
    expect(game.world!.playerDivisionId).toBe('d2-north')
    expect(d2ClubChoices().length).toBe(40)
  })

  it('接管指定二级球队，保留名称和赛区', () => {
    const game = createWorldGame(2, 'd2s_05')
    expect(game.clubName).toBe('埃尔库莱斯')
    expect(game.world!.playerDivisionId).toBe('d2-south')
    expect(game.season.divisionId).toBe('d2-south')
    expect(game.season.table.filter((row) => row.teamId === 'player')).toHaveLength(1)
  })

  it('赛季结束运行新的升级杯（各区前 3、轮空、小组循环）并完成升降级', () => {
    const game = createWorldGame(1)
    for (const player of game.roster) for (const key of Object.keys(player.attrs) as (keyof typeof player.attrs)[]) player.attrs[key] = 1500
    finishSeason(game)
    expect(next(game).ok).toBe(true)
    expect(game.pve!.cupSeason?.seasonIndex).toBe(2)
    const playoff = game.world!.lastPromotionPlayoff!
    // 两个赛区各出 3 队：每区 2 场加赛，两个小组各 1 场，再加 1 场第二名决战。
    expect(playoff.teams).toHaveLength(6)
    expect(playoff.matches.filter((match) => match.stage === 'qualifier')).toHaveLength(2)
    expect(playoff.matches.filter((match) => match.stage === 'group')).toHaveLength(3)
    expect(playoff.promoted).toHaveLength(3)
    expect(playoff.groups).toHaveLength(2)
    expect(game.world!.clubs.filter((club) => club.tier === 'champions')).toHaveLength(20)
    expect(game.world!.clubs.filter((club) => club.tier === 'division1')).toHaveLength(20)
    expect(game.world!.clubs.filter((club) => club.tier === 'division2' && club.conference === 'north')).toHaveLength(20)
    expect(game.world!.clubs.filter((club) => club.tier === 'division2' && club.conference === 'south')).toHaveLength(20)
    expect(game.world!.clubs.find((club) => club.id === 'player')?.tier).toBe('division1')
    expect(game.season.divisionId).toBe('division1')
    expect(game.seasonHistory?.length).toBe(1)
  })

  it.each([true, false])('升降级后保留 AI 球星及合同（fillMarket=%s）', (fillMarket) => {
    const game = createWorldGame(71)
    game.shared = !fillMarket
    const world = game.world!
    const relegatedChampions = world.clubs.find(club => club.tier === 'champions')!
    const [relegatedD1, promotedD1] = world.clubs.filter(club => club.tier === 'division1')
    const tracked = [relegatedChampions, relegatedD1, promotedD1]
    const oldTeams = buildOwnerlessTeams(world, game.seed)
    game.aiTeams = Object.values(oldTeams).filter(team => !team.isPlayer)
    const starsBefore = tracked.map(club => {
      const stars = oldTeams[club.id].players.filter(player => player.starKey)
      expect(stars).toHaveLength(club.starCount)
      expect(stars.length).toBeGreaterThan(0)
      for (const player of stars) {
        player.age = world.starAges[player.id] = 24
        delete player.retiringSeason
        player.contract = { clubId: club.id, wage: 12_000, expiresSeason: 5 }
      }
      return stars
    })
    const relegatedIds = new Set([relegatedChampions.id, relegatedD1.id])
    const resultRank = (id: string) => id === promotedD1.id ? 1 : relegatedIds.has(id) ? -1 : 0
    for (const division of world.divisions) {
      for (const fixture of division.fixtures) {
        const advantage = resultRank(fixture.homeId) - resultRank(fixture.awayId)
        fixture.score = { home: Number(advantage > 0), away: Number(advantage < 0) }
        fixture.played = true
      }
    }
    game.season.finished = true
    const now = seasonEndAt(world.seasonStartedAt)
    const rolled = advanceWorldSeason(game, now, new Set(), fillMarket)
    expect(rolled.ok).toBe(true)
    const teams = rolloverOwnerlessTeams(world, game.seed, rolled.survivedAITeams!, game.aiClubs)
    expect(tracked.map(club => club.tier)).toEqual(['division1', 'division2', 'champions'])
    for (const [index, club] of tracked.entries()) {
      const stars = starsBefore[index]
      const starIds = new Set(stars.map(player => player.id))
      expect(new Set(club.starPlayerIds)).toEqual(starIds)
      expect(new Set(teams[club.id].players.filter(player => player.starKey).map(player => player.id))).toEqual(starIds)
      for (const player of stars) {
        expect(teams[club.id].players.find(item => item.id === player.id)?.contract).toEqual(player.contract)
        expect(game.freeStars.some(item => item.id === player.id)).toBe(false)
      }
    }
  })

  it('跨区签人后换季重建卖方，球员不会在别队复活', () => {
    const game = createWorldGame(20241107)
    economyOf(game).balance = 1_000_000_000
    const local = new Set(game.aiTeams.map(team => team.id))
    const offer = aiTransferOffers({ ...game, aiTeams: worldTransferTeams(game) }).find(item => {
      const demands = negotiationDemands(game, item.player)
      return !local.has(item.team.id) && item.asking && !sellerSquadError(item.team, item.player) && (item.player.age ?? 24) < 34 && !demands.minTier && !demands.wantsClubId
    })!
    expect(offer).toBeDefined()
    expect(signWorldClubPlayer(game, offer.team.id, offer.player.id, 100_000_000, { goal: 'title', role: 'star' }).ok).toBe(true)
    expect(game.world!.transferTeams?.[offer.team.id]).toBeDefined()
    finishSeason(game)
    expect(next(game).ok).toBe(true)
    expect(game.world!.transferTeams).toBeUndefined()
    expect(game.roster.some(player => player.id === offer.player.id)).toBe(true)
    expect(worldTransferTeams(game).some(team => team.players.some(player => player.id === offer.player.id))).toBe(false)
  })

  it('共享世界快照可按当前轮次接管球队，并保留已赛结果', () => {
    const startedAt = seasonStartForRound(Date.now(), 2) // 第 2 轮刚开球
    const ownerless = createOwnerlessWorld(1, startedAt)
    expect(ownerless.world.clubs.some((club) => club.id === 'player')).toBe(false)
    expect(advanceOwnerlessWorld(ownerless.world, Date.now())).toBe(true)
    const game = createWorldGameFromWorld(ownerless.world, 'd2n_05', 1, startedAt, ownerless.freeStars, ownerless.reserveStars)
    expect(game.clubName).toBe('莫克姆')
    expect(game.season.round).toBe(2)
    expect(game.season.fixtures.filter((fixture) => fixture.played).length).toBeGreaterThan(0)
    expect(game.season.fixtures.filter((fixture) => fixture.isPlayer).every((fixture) => fixture.round !== 1 || fixture.played)).toBe(true)
  })

  it('二级席位满员后仍可接管一级或冠军联赛的空位', () => {
    const setup = createOwnerlessWorld(7)
    for (const tier of ['division1', 'champions'] as const) {
      const club = setup.world.clubs.find((item) => item.tier === tier)!
      const game = createWorldGameFromWorld(setup.world, club.id, 7, setup.world.seasonStartedAt, setup.freeStars, setup.reserveStars)
      expect(game.world?.clubs.find((item) => item.id === 'player')?.tier).toBe(tier)
      expect(game.season.divisionId).toBe(tier)
      expect(game.aiTeams).toHaveLength(19)
    }
  })

  it('球员老化、退役，并在自由市场生成同名 16 岁重生', () => {
    const game = createWorldGame(3)
    // 二级开局没有球星：玩家签下一名，再看他老化退役。
    const star = game.freeStars.find((player) => player.starKey && player.positions.GK < 70)!
    game.freeStars = game.freeStars.filter((player) => player.id !== star.id)
    joinRoster(game, star)
    const name = star.name
    star.age = 40
    star.detailedPositions = { LB: 17, RB: 89 }
    star.baseDetailedPositions = { LB: 91, RB: 22 }
    finishSeason(game)
    expect(next(game).ok).toBe(true)
    expect(game.roster.some((player) => player.id === star.id)).toBe(false)
    const regen = game.freeStars.find((player) => player.name === name && player.age === 16)
    expect(regen).toBeDefined()
    expect(regen!.generation).toBe((star.generation ?? 0) + 1)
    expect(regen!.starKey).toBe(star.starKey)
    expect(regen!.baseDetailedPositions).toEqual(regen!.detailedPositions)
  })

  it('合同、续约、解约、转会窗口与工资', () => {
    const game = createWorldGame(4)
    const now = Date.now()
    refreshLocalFreeMarket(game, now)
    const balance = economyOf(game).balance
    const player = [...game.freeStars]
      .filter((item) => isLocalFreeAgentAvailable(game, item, now) && playerMarketValue(item) <= balance)
      .sort((a, b) => playerMarketValue(a) - playerMarketValue(b))[0]
    expect(player, 'the refreshed market should contain an affordable player').toBeDefined()
    expect(buyFreeAgent(game, player.id).ok).toBe(true)
    expect(player.contract?.clubId).toBe('player')
    const before = player.contract!.expiresSeason
    const beforeWage = player.contract!.wage
    // 新签球员剩余 3 季，提前续约 5 年应把到期赛季延至第 6 赛季并加薪，且拒绝低于 3 年的合同
    expect(renewContract(game, player.id, 2).ok).toBe(false)
    expect(renewContract(game, player.id, 5).ok).toBe(true)
    expect(player.contract!.expiresSeason).toBe(game.season.index + 5)
    expect(player.contract!.expiresSeason).toBeGreaterThan(before)
    expect(player.contract!.wage).toBeGreaterThan(beforeWage)
    expect(player.contract!.renewals).toBe(1)
    expect(releasePlayer(game, player.id).ok).toBe(true)
    expect(game.freeStars).toContain(player)
    game.season.round = 11
    expect(transferWindowOpen(game)).toBe(true)
    expect(transferWindowOpen({ ...game, season: { ...game.season, round: 35 } })).toBe(true)
    game.world!.seasonIndex = 2
    const economy = game.economy!
    const wage = game.roster.reduce((sum, item) => sum + (item.contract?.wage ?? 0), 0)
    economy.balance = 100000
    expect(payWorldWages(game, 1)).toBe(Math.min(100000, wage))
    expect(economy.balance).toBe(100000 - Math.min(100000, wage))
  })

  it('红黄牌产生停赛，停赛球员不能首发；越位开关生效', () => {
    const game = createWorldGame(5)
    const id = game.lineup.starters[0].playerId
    recordMatchDiscipline(game, { log: [{ card: 'red', playerId: `home:${id}` }] })
    expect(game.suspensions![id]).toMatchObject({ matches: 2, atRound: 2 })
    expect(startLeagueMatch(game).ok).toBe(false)
    serveSuspensions(game, 1)
    expect(game.suspensions![id].matches).toBe(2)
    serveSuspensions(game, 2)
    expect(game.suspensions![id].matches).toBe(1)
    serveSuspensions(game, 3)
    expect(game.suspensions![id]).toBeUndefined()

    const { roster, lineup } = makeTeams(30)
    let offside = 0
    let cards = 0
    for (let seed = 0; seed < 20; seed++) {
      const state = new MatchEngine({ seed, home: inputFor(roster, lineup, 'h', 'H'), away: inputFor(roster, lineup, 'a', 'A'), knockout: false, offside: true }).simulate()
      offside += state.log.filter((entry) => entry.offside).length
      cards += state.stats.home.yellowCards + state.stats.away.yellowCards + state.stats.home.redCards + state.stats.away.redCards
    }
    expect(offside).toBeGreaterThan(0)
    expect(cards).toBeGreaterThan(0)
    const off = new MatchEngine({ seed: 9, home: inputFor(roster, lineup, 'h', 'H'), away: inputFor(roster, lineup, 'a', 'A'), knockout: false, offside: false }).simulate()
    expect(off.log.some((entry) => entry.offside)).toBe(false)
  })

  it('联赛赛程对全部 20 支球队主客场交替编排，不存在 3 连主/3 连客或背靠背连遇同一对手', () => {
    const assertBalanced = (ids: string[], fixtures: GameState['season']['fixtures']) => {
      expect(fixtures).toHaveLength(ids.length * (ids.length - 1))
      for (let i = 1; i < fixtures.length; i++) {
        expect(fixtures[i].round).toBeGreaterThanOrEqual(fixtures[i - 1].round)
      }
      const directed = new Set(fixtures.map((f) => `${f.homeId}|${f.awayId}`))
      expect(directed.size).toBe(ids.length * (ids.length - 1))
      for (const id of ids) {
        const list = fixtures.filter((f) => f.homeId === id || f.awayId === id).sort((a, b) => a.round - b.round)
        expect(list).toHaveLength((ids.length - 1) * 2)
        const homeCount = list.filter((f) => f.homeId === id).length
        expect(homeCount).toBe(ids.length - 1)
        let curH = 0
        let curA = 0
        let prevOpp = ''
        for (const f of list) {
          const isHome = f.homeId === id
          const opp = isHome ? f.awayId : f.homeId
          expect(opp).not.toBe(prevOpp)
          prevOpp = opp
          if (isHome) { curH++; curA = 0 } else { curA++; curH = 0 }
          expect(curH).toBeLessThanOrEqual(2)
          expect(curA).toBeLessThanOrEqual(2)
        }
      }
    }

    const game = createWorldGame(42)
    for (const division of game.world!.divisions) {
      assertBalanced(division.clubIds!, division.fixtures)
    }
    const single = createSeason(42, game.aiTeams, game.clubName)
    assertBalanced(['player', ...game.aiTeams.map((t) => t.id)], single.fixtures)

    // 同一批 20 支球队在连续多个赛季中必须随机重新配对，不能每季赛程完全相同，且每一季都保持主客均衡约束。
    const signature = (fixtures: GameState['season']['fixtures']) =>
      fixtures.map((f) => `${f.round}:${f.homeId}>${f.awayId}`).join(',')
    const world = game.world!
    const champS1 = buildWorldDivision(world, 'champions', 42, world.seasonStartedAt, 1)
    const champS1Again = buildWorldDivision(world, 'champions', 42, world.seasonStartedAt, 1)
    const champS2 = buildWorldDivision(world, 'champions', 42, world.seasonStartedAt, 2)
    const champS3 = buildWorldDivision(world, 'champions', 42, world.seasonStartedAt, 3)
    expect(signature(champS1.fixtures)).toBe(signature(champS1Again.fixtures))
    expect(signature(champS2.fixtures)).not.toBe(signature(champS1.fixtures))
    expect(signature(champS3.fixtures)).not.toBe(signature(champS2.fixtures))
    expect(signature(champS3.fixtures)).not.toBe(signature(champS1.fixtures))
    for (const s of [champS1, champS2, champS3]) assertBalanced(s.clubIds!, s.fixtures)

    // 单联赛连续赛季（队伍完全不变）同样每季随机重新配对且均衡。
    const soloS1 = createSeason(42, game.aiTeams, game.clubName, world.seasonStartedAt, 0, { index: 1 })
    const soloS2 = createSeason(42, game.aiTeams, game.clubName, world.seasonStartedAt, 0, { index: 2 })
    const soloS3 = createSeason(42, game.aiTeams, game.clubName, world.seasonStartedAt, 0, { index: 3 })
    expect(signature(soloS2.fixtures)).not.toBe(signature(soloS1.fixtures))
    expect(signature(soloS3.fixtures)).not.toBe(signature(soloS2.fixtures))
    for (const s of [soloS1, soloS2, soloS3]) assertBalanced(['player', ...game.aiTeams.map((t) => t.id)], s.fixtures)
  })

  it('换季时保留合法的玩家自定义首发、战术风格/比赛计划/预设，以及 AI 原班主力与培养卡', () => {
    const game = createWorldGame(77)
    // 让所有球员年轻且合同未到期，保证换季后原首发全部仍在队。
    for (const player of game.roster) {
      player.age = 22
      player.contract = { clubId: 'player', wage: player.contract?.wage ?? 1000, expiresSeason: 5 }
    }
    // 人为把一名替补前锋/外场换上首发，模拟玩家自定义的首发与战术预设。
    const benchOutfield = game.lineup.bench.find((id) => {
      const p = game.roster.find((item) => item.id === id)
      return p && p.positions.GK <= 0
    })!
    const swapSlot = game.lineup.starters.findIndex((s) => s.slotId !== 'gk')
    const oldStarterId = game.lineup.starters[swapSlot].playerId
    game.lineup.starters[swapSlot] = { ...game.lineup.starters[swapSlot], playerId: benchOutfield }
    game.lineup.bench = game.lineup.bench.map((id) => id === benchOutfield ? oldStarterId : id)
    game.lineup.tacticalStyle = 'control'
    game.lineup.matchPlan = 'protectLead'
    game.lineup.presets = [{ id: 'p1', name: '稳守反击', createdAt: 1, lineup: { formationId: game.lineup.formationId, starters: structuredClone(game.lineup.starters), bench: [...game.lineup.bench], tactics: { ...game.lineup.tactics } } }]
    const savedLineup = structuredClone(game.lineup)

    finishSeason(game)
    const rolled = startNextSeason(game, seasonEndAt(game.world!.seasonStartedAt) + 1)
    expect(rolled.ok).toBe(true)
    expect(game.lineup.starters).toEqual(savedLineup.starters)
    expect(game.lineup.bench).toEqual(savedLineup.bench)
    expect(game.lineup.tacticalStyle).toBe('control')
    expect(game.lineup.matchPlan).toBe('protectLead')
    expect(game.lineup.presets).toEqual(savedLineup.presets)

    // 验证 rolloverOwnerlessTeams 保留 AI 原班主力（含随机球员与球星）及其培养卡，不重置回初始 CA。
    const ownerless = createOwnerlessWorld(88)
    const aiClubs = seedAIClubs(ownerless.world, 88)
    const s1Teams = buildOwnerlessTeams(ownerless.world, 88, aiClubs)
    const targetClub = ownerless.world.clubs.find((c) => c.tier === 'champions')!
    const s1Team = s1Teams[targetClub.id]
    const randomIdx = s1Team.players.findIndex((p) => p.era === 'random')
    const starIdx = s1Team.players.findIndex((p) => p.starKey)
    expect(randomIdx).toBeGreaterThanOrEqual(0)
    expect(starIdx).toBeGreaterThanOrEqual(0)
    for (const idx of [randomIdx, starIdx]) {
      const p = s1Team.players[idx]
      for (const key of Object.keys(p.attrs) as (keyof typeof p.attrs)[]) p.attrs[key] = Math.min(99, p.attrs[key] + 25)
    }
    equipAICards(aiClubs[targetClub.id], s1Team.players)
    const randomId = s1Team.players[randomIdx].id
    const randomCaBefore = playerCa(s1Team.players[randomIdx])
    const starId = s1Team.players[starIdx].id
    const starCaBefore = playerCa(s1Team.players[starIdx])

    const nextWorld = structuredClone(ownerless.world)
    nextWorld.seasonIndex = 2
    const s2Teams = rolloverOwnerlessTeams(nextWorld, 99999, s1Teams, aiClubs)
    const s2Team = s2Teams[targetClub.id]
    const keptRandom = s2Team.players.find((p) => p.id === randomId)
    const keptStar = s2Team.players.find((p) => p.id === starId)
    expect(keptRandom).toBeDefined()
    expect(keptStar).toBeDefined()
    expect(playerCa(keptRandom!)).toBeGreaterThanOrEqual(randomCaBefore - 1)
    expect(playerCa(keptStar!)).toBeGreaterThanOrEqual(starCaBefore - 1)
    expect(s2Team.players.length).toBeGreaterThanOrEqual(AI_MIN_SQUAD)

    // 换季前即使某队仅剩不足 25 人，跨季重建后也至少补回 25 人。
    const trimmed = structuredClone(s1Teams)
    trimmed[targetClub.id].players = trimmed[targetClub.id].players.slice(0, 19)
    const topped = rolloverOwnerlessTeams(nextWorld, 99999, trimmed, aiClubs)
    expect(topped[targetClub.id].players.length).toBeGreaterThanOrEqual(AI_MIN_SQUAD)
  })

  it('精英联赛扩充南北双区换季时，全服存量 AI 球队（含精英/冠联）保留培养战力不重置，新增扩编队自动补齐战力', () => {
    // 1. 构造含 4 个先锋赛区（触发精英联赛单区 → 南北双区扩充）的共享世界
    const ownerless = createOwnerlessWorld(202633)
    expandWorldConference(ownerless.world, 202634)
    expandWorldConference(ownerless.world, 202635)
    const aiClubs = seedAIClubs(ownerless.world, 202633)
    const s1Teams = buildOwnerlessTeams(ownerless.world, 202633, aiClubs)

    // 模拟精英联赛存量 AI 球队经多季培养达到高战力（~10,000+）且球员年轻不退役
    const d1Club = ownerless.world.clubs.find((c) => c.tier === 'division1')!
    const d1TeamBefore = s1Teams[d1Club.id]
    for (const p of d1TeamBefore.players) {
      p.age = 23
      if (p.era === 'random') {
        for (const key of Object.keys(p.attrs) as (keyof typeof p.attrs)[]) {
          p.attrs[key] = Math.min(99, p.attrs[key] + 30)
        }
      }
    }
    equipAICards(aiClubs[d1Club.id], d1TeamBefore.players)
    aiClubs[d1Club.id].trained = 180
    const d1RatingBefore = lineupRating(d1TeamBefore.players, d1TeamBefore.lineup)
    const trackedRandom = d1TeamBefore.players.find((p) => p.era === 'random')!
    const trackedRandomCa = playerCa(trackedRandom)

    // 模拟全服 representative（在先锋联赛）执行 advanceWorldSeason(..., fillMarket=false)
    const repId = ownerless.world.clubs.find((c) => c.tier === 'division2')!.id
    const rep = createWorldGameFromWorld(ownerless.world, repId, 202633, ownerless.world.seasonStartedAt, [], ownerless.reserveStars)
    rep.world = worldForClub(ownerless.world, repId)
    rep.season = rep.world.divisions.find((d) => d.clubIds?.includes('player'))!
    rep.aiTeams = Object.entries(s1Teams).filter(([id]) => id !== repId).map(([, team]) => structuredClone(team))
    finishSeason(rep)

    const rolled = advanceWorldSeason(rep, seasonEndAt(ownerless.world.seasonStartedAt) + 1, new Set(), false)
    expect(rolled.ok).toBe(true)
    // 关键回归断言：advanceWorldSeason 必须完整返回全服各级别（包括精英联赛与冠军联赛）的 survivedAITeams，不被本分区重建覆盖
    expect(rolled.survivedAITeams?.[d1Club.id]).toBeDefined()
    expect(Object.keys(rolled.survivedAITeams ?? {}).length).toBeGreaterThanOrEqual(ownerless.world.clubs.length - 1)

    const nextWorld = ownerlessWorldFromClub(rep.world!, repId)
    const nextD1Divs = nextWorld.divisions.filter((d) => d.tier === 'division1')
    expect(nextD1Divs.length).toBe(2)

    // 用 survivedAITeams 滚动全服球队，验证存量精英 AI 球队战力与随机主力培养卡完整保留
    for (const club of nextWorld.clubs) {
      if (!aiClubs[club.id]) aiClubs[club.id] = createAIClub(club, 202633 + club.id.length)
    }
    const nextTeams = rolloverOwnerlessTeams(nextWorld, 999888, rolled.survivedAITeams!, aiClubs)
    const d1TeamAfter = nextTeams[d1Club.id]
    expect(d1TeamAfter).toBeDefined()
    const keptRandom = d1TeamAfter.players.find((p) => p.id === trackedRandom.id)
    expect(keptRandom).toBeDefined()
    expect(playerCa(keptRandom!)).toBeGreaterThanOrEqual(trackedRandomCa - 1)
    expect(lineupRating(d1TeamAfter.players, d1TeamAfter.lineup)).toBeGreaterThanOrEqual(d1RatingBefore - 50)

    // 2. 验证新增的精英联赛扩编球队（如 d1_21）分配初始球星且经 catchUpExpansionAIClub 后战力显著提升，不再停留在原始 1 季白板
    const expandedClub = nextWorld.clubs.find((c) => c.tier === 'division1' && !s1Teams[c.id])!
    expect(expandedClub).toBeDefined()
    expect(expandedClub.starCount).toBeGreaterThanOrEqual(1)
    expect(expandedClub.starPlayerIds).toHaveLength(expandedClub.starCount)
    const expandedTeam = nextTeams[expandedClub.id]
    expect(expandedTeam.players.filter((p) => p.starKey)).toHaveLength(expandedClub.starCount)
    const expandedState = aiClubs[expandedClub.id]
    const expandedRatingBefore = lineupRating(expandedTeam.players, expandedTeam.lineup)
    catchUpExpansionAIClub(expandedState, expandedClub, expandedTeam, 3, 202633)
    const expandedRatingAfter = lineupRating(expandedTeam.players, expandedTeam.lineup)
    expect(expandedState.trained).toBeGreaterThan(100)
    expect(expandedRatingAfter).toBeGreaterThan(expandedRatingBefore + 400)

    // 3. 验证 recoverWipedAITeamCards 能识别并恢复被旧版换季重置的存量 AI 球队，且严格幂等
    const wipedClub = nextWorld.clubs.find((c) => c.id === d1Club.id)!
    const wipedFreshTeam = buildOwnerlessTeams(nextWorld, 777777)[wipedClub.id]
    const wipedState = structuredClone(aiClubs[wipedClub.id])
    wipedState.trained = 180
    equipAICards(wipedState, wipedFreshTeam.players)
    const wipedRatingBefore = lineupRating(wipedFreshTeam.players, wipedFreshTeam.lineup)
    expect(recoverWipedAITeamCards(wipedState, wipedClub, wipedFreshTeam, 3, 202633)).toBe(true)
    const wipedRatingAfter = lineupRating(wipedFreshTeam.players, wipedFreshTeam.lineup)
    expect(wipedRatingAfter).toBeGreaterThan(wipedRatingBefore + 400)
    // 二次调用严格幂等，不再重复补训
    expect(recoverWipedAITeamCards(wipedState, wipedClub, wipedFreshTeam, 3, 202633)).toBe(false)
    // 仅替补席 3 名随机球员卡丢失（主力仍保留高卡）时，也能精准定向恢复这 3 名替补，不受人数门槛限制
    const partialWipedTeam = structuredClone(d1TeamAfter)
    const benchRandoms = partialWipedTeam.players
      .filter((p) => p.era === 'random' && !partialWipedTeam.lineup.starters.some((s) => s.playerId === p.id))
      .slice(0, 3)
    expect(benchRandoms.length).toBeGreaterThan(0)
    const partialState = structuredClone(aiClubs[d1Club.id])
    for (const b of benchRandoms) {
      b.attrs = { ...b.baseAttrs }
      for (const [k, c] of Object.entries(partialState.cards)) {
        if (c.owner === `${b.id}|${b.enName}`) delete partialState.cards[k]
      }
    }
    expect(recoverWipedAITeamCards(partialState, d1Club, partialWipedTeam, 3, 202633)).toBe(true)
    for (const b of benchRandoms) {
      expect(playerCa(b)).toBeGreaterThan(playerCa({ ...b, attrs: b.baseAttrs }) + 5)
    }
    expect(recoverWipedAITeamCards(partialState, d1Club, partialWipedTeam, 3, 202633)).toBe(false)
    // 未被重置的正常球队直接跳过
    expect(recoverWipedAITeamCards(aiClubs[d1Club.id], d1Club, d1TeamAfter, 3, 202633)).toBe(false)
  })

  it('球星退役重生会剥离前代培养并始终以 0 代基准随机浮动（基础CA ±5封顶300、主属性上限 ±100封顶1485、PA ±5）且不跨代漂移', () => {
    for (const id of ['p151', 'p001', 'p501']) {
      const orig = createPlayerFromSeed(seedById(id)!)
      orig.starKey = id
      orig.generation = 0
      const isGk = orig.positions.GK > 0
      const mains = mainAttrsFor(isGk)
      const origBaseCa = caOf(orig.baseAttrs, isGk)
      const veteran = structuredClone(orig)
      veteran.age = 40
      veteran.equippedCardId = 'card-trained'
      veteran.version = 3
      veteran.routeId = 'route_finisher' as typeof veteran.routeId
      veteran.baseSkills = [...orig.skills]
      veteran.baseSkillTiers = { ...orig.skillTiers }
      veteran.skills = [...orig.skills, 'pressing_engine', 'tactical_anchor']
      veteran.skillTiers = { ...orig.skillTiers, pressing_engine: 'rainbow', tactical_anchor: 'gold' }
      veteran.history = [{ round: 1, title: '射门特训', attrs: { shooting: 100 }, points: 20 } as unknown as NonNullable<typeof veteran.history>[number]]
      veteran.attrBreakthroughCounts = {}
      veteran.attrBreakthroughBonus = {}
      for (const k of mains) {
        veteran.attrs[k] = 1750
        veteran.ceilings[k] += 200
        veteran.attrBreakthroughCounts[k] = 2
        veteran.attrBreakthroughBonus[k] = 200
      }
      veteran.attrs.decisions = 19
      veteran.personality = { professionalism: 99, ambition: 99, adaptability: 99 }
      if (veteran.detailedPositions) {
        veteran.detailedPositions = Object.fromEntries(Object.keys(veteran.detailedPositions).map((k) => [k, 100])) as typeof veteran.detailedPositions
      }

      const g1 = makeRegen(veteran, { seed: 77 })
      const cleanG1 = makeRegen(orig, { seed: 77 })
      expect(g1).toEqual(cleanG1)

      let prev: typeof orig = veteran
      let caAbove = 0
      let caBelow = 0
      let paAbove = 0
      let paBelow = 0
      let ceilAbove = 0
      let ceilBelow = 0

      for (let gen = 1; gen <= 20; gen++) {
        const prevTrained = structuredClone(prev)
        prevTrained.equippedCardId = `card-${gen}`
        prevTrained.version = gen
        for (const k of mains) {
          prevTrained.attrs[k] = 1700
          prevTrained.ceilings[k] = Math.min(2000, prevTrained.ceilings[k] + 150)
        }
        const g = makeRegen(prevTrained, { seed: 77 })
        expect(g.id).toBe(`regen-${id}-${gen}`)
        expect(g.starKey).toBe(id)
        expect(g.age).toBe(16)
        expect(g.generation).toBe(gen)
        expect(g.version).toBe(0)
        expect(g.equippedCardId).toBeUndefined()
        expect(g.history).toBeUndefined()
        expect(g.baseSkills).toBeUndefined()
        expect(g.baseSkillTiers).toBeUndefined()
        expect(g.routeId).toBeUndefined()
        expect(g.attrBreakthroughCounts).toBeUndefined()
        expect(g.attrBreakthroughBonus).toBeUndefined()
        expect(g.contract).toBeUndefined()
        expect(g.valuationSince).toBeUndefined()

        expect(g.attrs).toEqual(g.baseAttrs)
        expect(g.skills).toEqual(orig.skills)
        expect(g.skillTiers).toEqual(orig.skillTiers)
        expect(g.signatureSkill).toBe(orig.signatureSkill)
        expect(g.positions).toEqual(orig.positions)
        expect(g.detailedPositions).toEqual(orig.detailedPositions)
        expect(g.baseDetailedPositions).toEqual(orig.baseDetailedPositions)
        expect(g.personality).toEqual(orig.personality)
        expect(g.traitId).toBe(orig.traitId)

        const baseCa = caOf(g.attrs, isGk)
        expect(baseCa).toBeGreaterThanOrEqual(origBaseCa - REGEN_BASE_CA_DELTA)
        expect(baseCa).toBeLessThanOrEqual(Math.min(REGEN_BASE_CA_MAX, origBaseCa + REGEN_BASE_CA_DELTA))
        expect(baseCa).toBeLessThanOrEqual(REGEN_BASE_CA_MAX)
        if (baseCa > origBaseCa + 0.05) caAbove++
        else if (baseCa < origBaseCa - 0.05) caBelow++

        for (const k of ALL_ATTRIBUTES) {
          if (isMainAttr(k, isGk)) {
            expect(g.ceilings[k]).toBeGreaterThanOrEqual(g.baseAttrs[k])
            expect(g.ceilings[k]).toBeGreaterThanOrEqual(orig.ceilings[k] - REGEN_CEILING_DELTA)
            expect(g.ceilings[k]).toBeLessThanOrEqual(Math.min(REGEN_CEILING_MAX, orig.ceilings[k] + REGEN_CEILING_DELTA))
            if (g.ceilings[k] > orig.ceilings[k] + 0.05) ceilAbove++
            else if (g.ceilings[k] < orig.ceilings[k] - 0.05) ceilBelow++
          } else {
            expect(g.ceilings[k]).toBe(orig.ceilings[k])
          }
        }

        expect(g.pa).toBeGreaterThanOrEqual(baseCa)
        expect(g.pa).toBeLessThanOrEqual(caCeilingOf(g.ceilings, isGk))
        expect(g.pa).toBeGreaterThanOrEqual(orig.pa - REGEN_PA_DELTA)
        expect(g.pa).toBeLessThanOrEqual(orig.pa + REGEN_PA_DELTA)
        if (g.pa > orig.pa + 0.05) paAbove++
        else if (g.pa < orig.pa - 0.05) paBelow++

        prev = g
      }

      expect(caAbove).toBeGreaterThan(0)
      expect(caBelow).toBeGreaterThan(0)
      expect(paAbove).toBeGreaterThan(0)
      expect(paBelow).toBeGreaterThan(0)
      expect(ceilAbove).toBeGreaterThan(0)
      expect(ceilBelow).toBeGreaterThan(0)
    }
  })

  it('未加载赛区中 1 代重生球星退役能继续生成 2 代；贴近 300/1485 上限与非种子球星路径均不超封顶', () => {
    const game = createWorldGame(9)
    // 把 1 代重生球星放到 world.starAges（不放在 roster/aiTeams/freeStars），模拟在其他赛区效力到 40 岁
    const p151Orig = createPlayerFromSeed(seedById('p151')!)
    const g1Expected = makeRegen(p151Orig, { generation: 2, seed: game.seed })
    game.freeStars = game.freeStars.filter((p) => p.id !== 'p151' && p.starKey !== 'p151')
    for (const club of game.world!.clubs) club.starPlayerIds = club.starPlayerIds.filter((id) => id !== 'p151')
    delete game.world!.starAges.p151
    game.world!.starAges['regen-p151-1'] = 40

    finishSeason(game)
    expect(next(game).ok).toBe(true)
    const g2 = game.freeStars.find((p) => p.id === 'regen-p151-2')
    expect(g2).toBeDefined()
    expect(g2!.generation).toBe(2)
    expect(g2!.age).toBe(16)
    expect(g2!.attrs).toEqual(g1Expected.attrs)
    expect(g2!.baseAttrs).toEqual(g1Expected.baseAttrs)
    expect(g2!.ceilings).toEqual(g1Expected.ceilings)
    expect(g2!.pa).toBe(g1Expected.pa)

    // 贴近上限 (baseCa ~ 299, ceiling = 1460) 的非 PLAYER_SEEDS 自定义球星降级分支
    const custom = structuredClone(p151Orig)
    custom.id = 'custom-star'
    custom.seedId = 'custom-star'
    custom.starKey = 'custom-star'
    custom.generation = 0
    const bump = Math.sqrt(299 / caOf(custom.baseAttrs, false))
    for (const k of ALL_ATTRIBUTES) {
      if (custom.baseAttrs[k] > 0) {
        custom.baseAttrs[k] = Math.min(isMainAttr(k, false) ? 1500 : 20, Math.round(custom.baseAttrs[k] * bump * 10) / 10)
      }
    }
    const baseDecision = custom.baseAttrs.decisions
    custom.ceilings.passing = 1460
    custom.pa = 780
    custom.equippedCardId = 'card-c'
    custom.version = 2
    custom.baseSkills = [...custom.skills]
    custom.skills = [...custom.skills, 'pressing_engine']
    custom.attrs = { ...custom.baseAttrs, passing: 1700 }
    custom.ceilings.passing += 200
    custom.attrBreakthroughCounts = { passing: 2 }
    custom.attrBreakthroughBonus = { passing: 200 }

    const customOrigBaseCa = caOf(custom.baseAttrs, false)
    for (let seed = 1; seed <= 20; seed++) {
      const c1 = makeRegen(custom, { seed })
      expect(c1.generation).toBe(1)
      expect(c1.skills).toEqual(custom.baseSkills)
      const c1Ca = caOf(c1.attrs, false)
      expect(c1Ca).toBeLessThanOrEqual(REGEN_BASE_CA_MAX)
      expect(c1Ca).toBeGreaterThanOrEqual(customOrigBaseCa - REGEN_BASE_CA_DELTA)
      expect(c1.ceilings.passing).toBeLessThanOrEqual(REGEN_CEILING_MAX)
      expect(c1.ceilings.passing).toBeGreaterThanOrEqual(1460 - REGEN_CEILING_DELTA)
      expect(c1.pa).toBeGreaterThanOrEqual(780 - REGEN_PA_DELTA)
      expect(c1.pa).toBeLessThanOrEqual(780 + REGEN_PA_DELTA)
      // 无形属性随基础 CA 二次方同步小幅浮动（非全 0），仍在 1..20 合法上限内
      expect(c1.attrs.decisions).toBeGreaterThan(0)
      expect(c1.attrs.decisions).toBeLessThanOrEqual(20)
      expect(baseDecision).toBeGreaterThan(0)
    }
  })
})
