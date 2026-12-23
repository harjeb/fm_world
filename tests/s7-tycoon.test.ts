import { describe, expect, it } from 'vitest'
import { advanceAIClub, createAIClub, seedAIClubs } from '../src/game/ai-club.ts'
import { aiRecruitmentContext, rankAIRecruitmentCandidates } from '../src/game/ai-recruitment.ts'
import { evaluateSeasonTycoonTakeovers, tycoonWeakestPositions } from '../src/game/ai-tycoon.ts'
import { aiAvailabilityFromGame } from '../src/game/ai-competitiveness.ts'
import { minimumBid } from '../src/game/auction.ts'
import { caOf } from '../src/game/ca.ts'
import { DEFAULT_FORMATION, FORMATIONS } from '../src/game/data/formations.ts'
import { DETAILED_POSITIONS, DETAILED_TO_POSITION, effectiveSlotPosition } from '../src/game/detailed-positions.ts'
import { createInitialFfpState } from '../src/game/ffp.ts'
import { attrStorage } from '../src/game/scale.ts'
import { refreshAILineup } from '../src/game/squad.ts'
import { localMarketClubs, respondToOffer } from '../src/game/transfers.ts'
import type { AttrKey, DetailedPosition, Player } from '../src/game/types.ts'
import { createWorldGame } from '../src/game/world.ts'

const NOW = Date.UTC(2026, 10, 30, 1)
const TYCOON = { startedSeason: 7, expiresSeason: 8, sponsorName: '测试财团', grantAmount: 35_000_000, round: 4 }

function makePlayer(sample: Player, id: string, positions: DetailedPosition[], rating: number): Player {
  const player = structuredClone(sample)
  delete player.positionProfile
  delete player.starKey
  player.id = player.name = player.seedId = id
  player.era = 'random'
  player.age = 24
  player.positions = { GK: 0, CB: 0, CM: 0, W: 0, ST: 0 }
  player.detailedPositions = Object.fromEntries(DETAILED_POSITIONS.map((pos) => [pos, positions.includes(pos) ? 100 : 0]))
  for (const pos of positions) player.positions[DETAILED_TO_POSITION[pos]] = 100
  for (const key of Object.keys(player.attrs) as AttrKey[]) player.attrs[key] = attrStorage(key, rating, positions.includes('GK'))
  player.baseAttrs = { ...player.attrs }
  player.basePositions = { ...player.positions }
  player.baseDetailedPositions = { ...player.detailedPositions }
  return player
}

describe('S7 AI Tycoon takeover behavior', () => {
  it('excludes relegated clubs from takeover candidates', () => {
    const game = createWorldGame(7702, undefined, '测试队')
    const world = game.world!
    const aiClubs = seedAIClubs(world, game.seed)
    world.seasonIndex = 7
    const league = world.divisions.find((division) => division.tier === 'division1')!
    const allowedId = league.table[7].teamId // 中游第 8 名
    const relegated = new Set(world.clubs.filter((club) => !club.isPlayer && club.id !== allowedId).map((club) => club.id))
    world.relegatedClubIds = [...relegated]

    const events = []
    for (let round = 2; round <= 12; round += 1) {
      events.push(...evaluateSeasonTycoonTakeovers({ world, aiClubs, round, seed: game.seed }))
    }
    expect(events).toHaveLength(1)
    expect(events[0].clubId).toBe(allowedId)
    expect(relegated.has(events[0].clubId)).toBe(false)
  })

  it('prioritizes the two weakest positions and relaxes only their upgrade threshold while active', () => {
    const game = createWorldGame(9071, undefined, '测试队')
    const club = localMarketClubs(game, NOW)[0]
    const team = club.team
    const sample = team.players.find((player) => !player.starKey && player.positions.GK === 0)!
    game.season.index = game.world!.seasonIndex = 7
    game.aiTeams = [team]
    game.injuries = {}
    game.suspensions = {}
    club.state.transfers = { season: 7, bought: 4 }
    club.state.economy.balance = 40_000_000
    team.lineup = { ...team.lineup, formationId: DEFAULT_FORMATION, customPositions: undefined, slotPositions: undefined }
    team.players = ['first', 'backup'].flatMap((unit) => FORMATIONS[DEFAULT_FORMATION].slots.map((slot) => {
      const detailed = effectiveSlotPosition(team.lineup, slot)
      const coarse = DETAILED_TO_POSITION[detailed]
      const rating = coarse === 'CB' || coarse === 'ST' ? 40 : 50
      return makePlayer(sample, `${unit}-${slot.id}`, [detailed], rating)
    }))
    refreshAILineup(team)
    expect(tycoonWeakestPositions(team.players)).toEqual(['CB', 'ST'])

    const focus = makePlayer(sample, '目标中卫', ['CB'], 40.5)
    const nonFocus = makePlayer(sample, '普通中场', ['CMF'], 55)
    const candidate = (player: Player) => ({
      player,
      price: minimumBid(player),
      ca: caOf(player.baseAttrs ?? player.attrs, player.positions.GK > 0),
    })
    const context = () => aiRecruitmentContext({
      ...club,
      season: 7,
      settledRound: 5,
      now: NOW,
      availability: aiAvailabilityFromGame(game, team, NOW),
    })

    const withoutTycoon = rankAIRecruitmentCandidates(context(), [candidate(focus), candidate(nonFocus)])
    expect(withoutTycoon.map((entry) => entry.candidate.player.id)).toEqual([nonFocus.id])

    club.state.tycoon = TYCOON
    const withTycoon = rankAIRecruitmentCandidates(context(), [candidate(focus), candidate(nonFocus)])
    expect(withTycoon.map((entry) => [entry.candidate.player.id, entry.priority])).toEqual([
      [focus.id, 'upgrade'],
      [nonFocus.id, 'upgrade'],
    ])
  })

  it('develops infrastructure and the position complex while tycoon is active', () => {
    const game = createWorldGame(9072, undefined, '测试队')
    game.season.index = game.world!.seasonIndex = 7
    const team = game.aiTeams[0]
    const club = { id: team.id, tier: 'division1' as const }
    const base = createAIClub(club, game.seed)
    base.economy.balance = 500_000_000
    for (const id of ['stadium', 'academy', 'medical', 'shop', 'sponsor', 'psychology', 'tactics', 'analytics', 'weather'] as const) {
      base.economy[id] = 1
    }

    const normalState = structuredClone(base)
    const tycoonState = structuredClone(base)
    tycoonState.tycoon = TYCOON
    const normalResult = advanceAIClub(normalState, club, structuredClone(team), 1, 42, true, 7, game.seed, game.world, 5)
    const tycoonResult = advanceAIClub(tycoonState, club, structuredClone(team), 1, 42, true, 7, game.seed, game.world, 5)

    expect(tycoonResult.upgrades).toBeGreaterThan(normalResult.upgrades)
    expect(tycoonState.economy.positionComplex?.activeJob?.targetLevel).toBe(1)
  })

  it('still enforces FFP restrictions on tycoon buying when accepting an offer', () => {
    const game = createWorldGame(9073, undefined, '测试队')
    game.season.index = game.world!.seasonIndex = 7
    const buyer = localMarketClubs(game, NOW)[0]
    buyer.state.economy.balance = 50_000_000
    buyer.state.transfers = { season: 7, bought: 0 }
    buyer.state.tycoon = TYCOON
    const ffp = createInitialFfpState(7)
    ffp.history.push({
      round: 4,
      tier: buyer.tier,
      capLimit: 200_000,
      totalCapHit: 900_000,
      tierLevel: 4,
      revenueWithheld: 0,
      luxuryTax: 0,
      paidLuxuryTax: 0,
      arrearsAdded: 0,
      arrearsPaid: 0,
      violationPointsAdded: 0,
      pointsDeducted: 0,
    })
    buyer.state.ffp = ffp
    const player = game.roster.find((item) =>
      !game.lineup.starters.some((starter) => starter.playerId === item.id)
      && !item.loan
      && !item.youthOrigin
      && !item.retiringSeason) ?? game.roster[game.roster.length - 1]
    player.age = 30
    const amount = 100_000
    game.transferOffers = [{
      id: 'tycoon-ffp-offer',
      clubId: buyer.id,
      clubName: buyer.name,
      tier: buyer.tier,
      playerId: player.id,
      playerName: player.name,
      amount,
      value: amount,
      createdAt: NOW,
      expiresAt: NOW + 60_000,
      status: 'pending',
      counterRounds: 0,
    }]

    const result = respondToOffer(game, 'tycoon-ffp-offer', true, NOW, buyer, 7, false, 5)
    expect(result.ok).toBe(false)
    expect(result.error).toContain('FFP')
    expect(game.transferOffers[0].status).toBe('pending')
    expect(buyer.team.players.some((item) => item.id === player.id)).toBe(false)
  })
})
