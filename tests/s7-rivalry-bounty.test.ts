import { describe, expect, it } from 'vitest'
import { createWorldGame } from '../src/game/world.ts'
import { awardRoundIncome, economyOf, projectedRoundIncome } from '../src/game/economy.ts'
import {
  evaluateSeasonEndRivalries,
  MAX_ACTIVE_RIVALRIES,
  registerDynamicRivalry,
  resolveDerbyInfo,
} from '../src/game/rivalry.ts'
import {
  acceptSponsorBounty,
  advanceSponsorBountyOnRound,
  declineSponsorBounty,
  ensureSponsorBountyOffers,
} from '../src/game/sponsor-bounty.ts'
import type { GameState, PlayerMatchStats } from '../src/game/types.ts'

function makeS7Game(seed = 202607, clubName = '皇家马德里'): GameState {
  const game = createWorldGame(seed, undefined, clubName)
  game.season.index = 7
  game.season.tier = 'champions'
  if (game.world) game.world.seasonIndex = 7
  return game
}

describe('S7 Rivalry & Derby system', () => {
  it('is locked before season 7 and resolves classic derby in season 7+', () => {
    const game = makeS7Game(1001, '皇家马德里')
    const barca = game.aiTeams.find((t) => t.id === 'ai_06') ?? game.aiTeams[0]
    barca.name = '巴塞罗那'
    const wClub = game.world?.clubs.find((c) => c.id === barca.id)
    if (wClub) wClub.name = '巴塞罗那'

    game.season.index = 6
    if (game.world) game.world.seasonIndex = 6
    expect(resolveDerbyInfo(game, barca.id)).toBeNull()

    game.season.index = 7
    if (game.world) game.world.seasonIndex = 7
    const derby = resolveDerbyInfo(game, barca.id)
    expect(derby).not.toBeNull()
    expect(derby!.label).toBe('西班牙国家德比')
    expect(derby!.heat).toBe(3)
    expect(derby!.homeTicketBonusRate).toBe(0.25)
    expect(derby!.winFanBonusRate).toBe(0.4)
  })

  it('caps dynamic rivalries at MAX_ACTIVE_RIVALRIES and escalates heat up to 3', () => {
    const game = makeS7Game(1002, '测试俱乐部')
    registerDynamicRivalry(game, { opponentId: 'opp_a', opponentName: '甲队', reason: 'poaching', seasonIndex: 7 })
    registerDynamicRivalry(game, { opponentId: 'opp_b', opponentName: '乙队', reason: 'cup_grudge', seasonIndex: 7 })
    registerDynamicRivalry(game, { opponentId: 'opp_c', opponentName: '丙队', reason: 'title_race', seasonIndex: 7 })
    expect(game.rivalries?.length).toBe(MAX_ACTIVE_RIVALRIES)

    // Escalate opp_b to heat 3
    registerDynamicRivalry(game, { opponentId: 'opp_b', opponentName: '乙队', reason: 'cup_grudge', seasonIndex: 7 })
    registerDynamicRivalry(game, { opponentId: 'opp_b', opponentName: '乙队', reason: 'cup_grudge', seasonIndex: 8 })
    expect(game.rivalries?.find((r) => r.opponentId === 'opp_b')?.heat).toBe(3)

    // Adding a 4th replaces lowest-heat oldest non-classic rival (opp_a)
    registerDynamicRivalry(game, { opponentId: 'opp_d', opponentName: '丁队', reason: 'poaching', seasonIndex: 8 })
    expect(game.rivalries?.length).toBe(MAX_ACTIVE_RIVALRIES)
    expect(game.rivalries?.some((r) => r.opponentId === 'opp_d')).toBe(true)
    expect(game.rivalries?.some((r) => r.opponentId === 'opp_b')).toBe(true)
  })

  it('awards derby home ticket bonus, derby win fan bonus, and tracks H2H in awardRoundIncome', () => {
    const derbyGame = makeS7Game(1003, '皇家马德里')
    const normalGame = makeS7Game(1003, '普通俱乐部')
    // Ensure clean baseline without FFP interference
    derbyGame.season.tier = 'division2'
    normalGame.season.tier = 'division2'
    const barcaId = derbyGame.aiTeams[0].id
    derbyGame.aiTeams[0].name = '巴塞罗那'
    if (derbyGame.world) {
      const wClub = derbyGame.world.clubs.find((c) => c.id === barcaId)
      if (wClub) wClub.name = '巴塞罗那'
    }

    const setupRound1 = (g: GameState, oppId: string) => {
      g.season.fixtures = [
        {
          round: 1,
          homeId: 'player',
          awayId: oppId,
          isPlayer: true,
          played: true,
          score: { home: 2, away: 0 },
        },
      ]
      economyOf(g).lastIncomeRound = 0
    }
    setupRound1(derbyGame, barcaId)
    setupRound1(normalGame, barcaId)

    const normalFansBefore = economyOf(normalGame).fans
    const derbyFansBefore = economyOf(derbyGame).fans
    const normalIncome = awardRoundIncome(normalGame, 1)
    const derbyIncome = awardRoundIncome(derbyGame, 1)

    expect(derbyIncome).toBeGreaterThan(normalIncome)
    const normalFanGain = economyOf(normalGame).fans - normalFansBefore
    const derbyFanGain = economyOf(derbyGame).fans - derbyFansBefore
    expect(derbyFanGain).toBeGreaterThan(normalFanGain)

    // Verify expected ~25% projected ticket lift
    const baseProj = projectedRoundIncome(economyOf(derbyGame), 'division2', true)
    expect(derbyIncome - normalIncome).toBeGreaterThanOrEqual(Math.floor(baseProj * 0.2))

    const derbyAfter = resolveDerbyInfo(derbyGame, barcaId)
    expect(derbyAfter?.record).toEqual({ wins: 1, draws: 0, losses: 0 })
  })

  it('creates a title-race rivalry only after two consecutive top-4 seasons within 6 points', () => {
    const game = makeS7Game(1004, '银河联')
    const opponentId = game.aiTeams[0].id
    game.season.finished = true
    game.season.table = [
      { teamId: 'player', played: 38, won: 26, drawn: 6, lost: 6, gf: 75, ga: 30, points: 84 },
      { teamId: opponentId, played: 38, won: 25, drawn: 6, lost: 7, gf: 70, ga: 32, points: 81 },
      { teamId: game.aiTeams[1].id, played: 38, won: 20, drawn: 8, lost: 10, gf: 58, ga: 40, points: 68 },
    ]
    // A single top-4 season no longer creates a title-race rivalry.
    expect(evaluateSeasonEndRivalries(game)).toEqual([])

    const previous = structuredClone(game.season)
    previous.index = 6
    previous.table = [
      { teamId: 'player', played: 38, won: 25, drawn: 6, lost: 7, gf: 72, ga: 31, points: 81 },
      { teamId: opponentId, played: 38, won: 24, drawn: 6, lost: 8, gf: 68, ga: 34, points: 78 },
      { teamId: game.aiTeams[1].id, played: 38, won: 19, drawn: 8, lost: 11, gf: 56, ga: 42, points: 65 },
    ]
    game.seasonHistory = [previous]
    const created = evaluateSeasonEndRivalries(game)
    expect(created.length).toBe(1)
    expect(created[0].reason).toBe('title_race')
    expect(created[0].titleRaceSeasons?.map((item) => item.seasonIndex)).toEqual([6, 7])

    // Idempotent: re-evaluating the same season does not inflate heat or duplicate history.
    const heat = created[0].heat
    evaluateSeasonEndRivalries(game)
    expect(created[0].heat).toBe(heat)
    expect(created[0].titleRaceSeasons).toHaveLength(2)
  })
})

describe('S7 Sponsor Short-Term Bounties', () => {
  it('generates 2 distinct offers deterministically on trigger round 3 in S7+', () => {
    const game = makeS7Game(2001, '星耀FC')
    game.season.round = 3
    const offers = ensureSponsorBountyOffers(game)
    expect(offers.length).toBe(2)
    expect(offers[0].kind).not.toBe(offers[1].kind)
    expect(offers[0].rewardGold).toBeGreaterThanOrEqual(1_200_000)
    expect(offers[0].rewardGold).toBeLessThanOrEqual(2_200_000)

    // Idempotent on second call
    const offersAgain = ensureSponsorBountyOffers(game)
    expect(offersAgain).toEqual(offers)
  })

  it('requires 45 actual minutes on the correct side in all three unbeaten rounds, including promoted graduates', () => {
    const game = makeS7Game(2010)
    const player = game.roster[0]
    player.age = 24
    player.youthOrigin = { club: game.clubName, enrolledAt: 1, promotedAt: 2, transferAfter: 3, continuousClubLoyalty: true }
    const start = (round: number) => {
      game.season.round = round
      const offers = ensureSponsorBountyOffers(game)
      const offer = offers[0]
      Object.assign(offer, { kind: 'youth_showcase', target: 3, windowRounds: 3 })
      expect(acceptSponsorBounty(game, offer.id).ok).toBe(true)
    }
    const play = (round: number, minutes: number, conceded = 0) => {
      const stats = [
        { side: 'away', sourceId: player.id, minutes },
        { side: 'home', sourceId: player.id, minutes: 90 },
      ] as PlayerMatchStats[]
      return advanceSponsorBountyOnRound(game, { round, scored: 0, conceded, isHome: false, opponentRank: 4, stats })
    }
    start(3)
    expect(play(3, 44).failed?.status).toBe('failed')
    start(9)
    expect(play(9, 45, 1).failed?.status).toBe('failed')
    start(15)
    play(15, 45)
    play(16, 90)
    expect(play(17, 45).completed?.progress).toBe(3)
    game.season.round = 21
    const batch21 = ensureSponsorBountyOffers(game)[0]
    // 6 轮（24 小时）窗口内仍可正常接单，不再在第 23 轮提前失效
    game.season.round = 23
    expect(ensureSponsorBountyOffers(game).some((item) => item.id === batch21.id)).toBe(true)
    // 进入下一批触发轮（第 27 轮）后，旧批邀约被新批取代、不能再接受旧 ID
    game.season.round = 27
    expect(acceptSponsorBounty(game, batch21.id).ok).toBe(false)
  })

  it('supports accept, round progress, idempotent payout, and zero-penalty failure', () => {
    const game = makeS7Game(2002, '晨星FC')
    game.season.tier = 'division1'
    game.season.round = 3
    const offers = ensureSponsorBountyOffers(game)
    expect(offers.length).toBe(2)

    // Inject a deterministic goal_rush contract via accept
    game.sponsorBounty!.offers[0] = {
      id: 'sb-test-goals',
      kind: 'goal_rush',
      sponsorName: '星曜航空',
      title: '火力全开',
      description: '接下来 3 轮联赛累计打进至少 6 球',
      windowRounds: 3,
      target: 6,
      rewardGold: 600_000,
      rewardFans: 2000,
      difficulty: 'standard',
    }
    const accepted = acceptSponsorBounty(game, 'sb-test-goals')
    expect(accepted.ok).toBe(true)
    expect(game.sponsorBounty?.offers.length).toBe(0)

    const balBefore = economyOf(game).balance
    const fansBefore = economyOf(game).fans

    // Round 3: 3 goals
    const r3 = advanceSponsorBountyOnRound(game, { round: 3, scored: 3, conceded: 1, isHome: true, opponentRank: 8 })
    expect(r3.completed).toBeUndefined()
    expect(game.sponsorBounty?.active?.progress).toBe(3)

    // Duplicate call for round 3 is ignored (idempotent)
    advanceSponsorBountyOnRound(game, { round: 3, scored: 3, conceded: 1, isHome: true, opponentRank: 8 })
    expect(game.sponsorBounty?.active?.progress).toBe(3)

    // Round 4: 4 goals -> reaches 7 >= 6, completes immediately
    const r4 = advanceSponsorBountyOnRound(game, {
      round: 4,
      scored: 4,
      conceded: 0,
      isHome: false,
      opponentRank: 10,
      onReward: (gold, fans) => {
        economyOf(game).balance += gold
        economyOf(game).fans += fans
      },
    })
    expect(r4.completed?.status).toBe('completed')
    expect(game.sponsorBounty?.active).toBeUndefined()
    expect(economyOf(game).balance).toBe(balBefore + 600_000)
    expect(economyOf(game).fans).toBe(fansBefore + 2000)
    expect(game.sponsorBounty?.history.length).toBe(1)

    // Test failure with zero cash penalty
    game.season.round = 9
    ensureSponsorBountyOffers(game)
    game.sponsorBounty!.offers[0] = {
      id: 'sb-test-clean',
      kind: 'clean_sheets',
      sponsorName: '金盾金融集团',
      title: '铁血防线',
      description: '接下来 4 轮联赛至少完成 2 场零封',
      windowRounds: 4,
      target: 2,
      rewardGold: 750_000,
      rewardFans: 2400,
      difficulty: 'hard',
    }
    expect(acceptSponsorBounty(game, 'sb-test-clean').ok).toBe(true)
    const balBeforeFail = economyOf(game).balance
    for (let r = 9; r <= 12; r += 1) {
      advanceSponsorBountyOnRound(game, { round: r, scored: 1, conceded: 1, isHome: true, opponentRank: 9 })
    }
    expect(game.sponsorBounty?.active).toBeUndefined()
    expect(game.sponsorBounty?.history.at(-1)?.status).toBe('failed')
    expect(economyOf(game).balance).toBe(balBeforeFail)

    // Test decline clears offers and remembers declinedRound across the 6-round window
    game.season.round = 15
    ensureSponsorBountyOffers(game)
    expect(game.sponsorBounty?.offers.length).toBeGreaterThan(0)
    declineSponsorBounty(game)
    expect(game.sponsorBounty?.offers.length).toBe(0)
    expect(game.sponsorBounty?.declinedRound).toBe(15)
    game.season.round = 16
    expect(ensureSponsorBountyOffers(game)).toEqual([])

    // Recovery: old saves whose offers were prematurely wiped without declining get regenerated within the 6-round window
    game.season.round = 22
    game.sponsorBounty = { seasonIndex: 7, lastOfferedRound: 21, offers: [], history: [] }
    const recovered = ensureSponsorBountyOffers(game)
    expect(recovered.length).toBe(2)

    // When current season.round fixture has already been played (online between rounds), accepting starts from the next unplayed round
    const r22 = game.season.fixtures.find((f) => f.isPlayer && f.round === 22)
    if (r22) r22.played = true
    const acc = acceptSponsorBounty(game, recovered[0].id)
    expect(acc.ok).toBe(true)
    if (acc.ok) {
      expect(acc.contract.startRound).toBe(23)
      expect(acc.contract.endRound).toBe(23 + recovered[0].windowRounds - 1)
    }
  })
})
