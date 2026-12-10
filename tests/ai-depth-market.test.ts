import { describe, expect, it } from 'vitest'
import { analyzeAIDepth } from '../src/game/ai-depth.ts'
import { aiBidFor, aiSignFreeAgents, aiTierProfile, releaseDepthSurplus } from '../src/game/ai-club.ts'
import { runAIAuctionMarket } from '../src/game/ai-auction-market.ts'
import { minimumBid, type FreeMarket, leadingBid } from '../src/game/auction.ts'
import { generateAIOffers, localMarketClubs } from '../src/game/transfers.ts'
import { AI_DAILY_BUY_LIMIT, AI_SEASON_BUY_LIMIT, noteAIBuy } from '../src/game/transfer-rules.ts'
import { DAY_MS } from '../src/game/calendar.ts'
import { DEFAULT_FORMATION, FORMATIONS } from '../src/game/data/formations.ts'
import { DETAILED_POSITIONS, DETAILED_TO_POSITION, detailedPositionForSlot } from '../src/game/detailed-positions.ts'
import { attrStorage } from '../src/game/scale.ts'
import { refreshAILineup } from '../src/game/squad.ts'
import { refreshFreeMarket } from '../src/game/free-market.ts'
import { createWorldGame } from '../src/game/world.ts'
import type { DetailedPosition, Player } from '../src/game/types.ts'

function setup() {
  const game = createWorldGame(9021), club = localMarketClubs(game)[0]
  const slots = FORMATIONS[DEFAULT_FORMATION].slots.map(detailedPositionForSlot)
  const sample = club.team.players.find(p => !p.starKey && !p.positions.GK)!
  function player(id: string, roles: DetailedPosition[], attr = 35) {
    const p = structuredClone(sample)
    delete p.positionProfile
    p.id = p.name = id; p.positions = { GK: 0, CB: 0, CM: 0, W: 0, ST: 0 }
    p.detailedPositions = Object.fromEntries(DETAILED_POSITIONS.map(pos => [pos, roles.includes(pos) ? 100 : 0]))
    for (const pos of roles) p.positions[DETAILED_TO_POSITION[pos]] = 100
    for (const key of Object.keys(p.attrs) as (keyof Player['attrs'])[]) p.attrs[key] = attrStorage(key, attr, roles.includes('GK'))
    p.baseAttrs = { ...p.attrs }; p.basePositions = { ...p.positions }; p.baseDetailedPositions = { ...p.detailedPositions }
    return p
  }
  /** 按目标身价（近似）构造一个指定位置的球员，用于验证均摊预算挡位选择。 */
  function playerPriced(id: string, roles: DetailedPosition[], targetPrice: number) {
    let lo = 10, hi = 95, best = player(id, roles, 35)
    for (let i = 0; i < 30; i++) {
      const mid = (lo + hi) / 2
      const cand = player(id, roles, mid)
      const price = minimumBid(cand)
      if (Math.abs(price - targetPrice) < Math.abs(minimumBid(best) - targetPrice)) best = cand
      if (price < targetPrice) lo = mid
      else hi = mid
    }
    return best
  }
  club.team.lineup.formationId = DEFAULT_FORMATION
  club.team.players = [...slots, ...slots].map((pos, i) => player(String(i), [pos]))
  refreshAILineup(club.team)
  club.state.economy.balance = 200_000_000
  const worldClub = game.world!.clubs.find(c => c.id === club.id)!
  return { game, club, worldClub, slots, player, playerPriced }
}

describe('AI 的两套阵容与市场', () => {
  it('一个多面手只能占一个席位；购买能接替他原位置的人也可以填补缺口', () => {
    const { club, player } = setup()
    expect(analyzeAIDepth(club.team).missing).toBe(0)
    club.team.players = club.team.players.filter(p => !p.detailedPositions?.LB)
    club.team.players.push(player('flex', ['LB', 'RB']))
    const depth = analyzeAIDepth(club.team)
    expect(depth.missing).toBe(1)
    expect(depth.improves(player('left', ['LB']))).toBe(true)
    expect(depth.improves(player('keeper', ['GK']))).toBe(false)
    expect(depth.expendable.has('flex')).toBe(false)
  })

  it('补完一套替补前按剩余缺口均摊预算并买最强：低 CA 人选跳过，预算内优先 CA 达标的', () => {
    const gaps: DetailedPosition[] = ['GK', 'LB', 'RB', 'LMF', 'RMF']
    for (const { spendable, expectedTier } of [
      { spendable: 7_000_000, expectedTier: '100万' },
      { spendable: 20_000_000, expectedTier: '300万' },
    ]) {
      const { club, playerPriced } = setup()
      for (const pos of gaps) {
        const idx = club.team.players.findIndex(p => p.detailedPositions?.[pos] === 100)
        expect(idx, `missing slot ${pos}`).toBeGreaterThanOrEqual(0)
        club.team.players.splice(idx, 1)
      }
      expect(analyzeAIDepth(club.team).missing).toBe(5)
      const reserve = aiTierProfile(club.tier).reserve
      club.state.economy.balance = reserve + spendable

      const pool: Player[] = []
      for (const pos of gaps) {
        pool.push(
          playerPriced(`${pos}-8万`, [pos], 80_000),
          playerPriced(`${pos}-20万`, [pos], 195_000),
          playerPriced(`${pos}-100万`, [pos], 980_000),
          playerPriced(`${pos}-300万`, [pos], 3_000_000),
        )
      }
      // 场上不缺的前锋即使更强、且在预算内，也不能在补齐两套前优先买。
      pool.push(playerPriced('不缺的强前锋', ['CF'], 180_000))

      const market: FreeMarket = { pool, version: 1, auctions: [], log: [] }
      expect(runAIAuctionMarket(market, [club], 1, 100, () => true).bids).toBe(AI_DAILY_BUY_LIMIT)
      expect(market.auctions).toHaveLength(AI_DAILY_BUY_LIMIT)
      const day1Ids = market.auctions.map(a => a.playerId)
      expect(day1Ids.every(id => id.endsWith(`-${expectedTier}`))).toBe(true)
      expect(day1Ids).not.toContain('不缺的强前锋')
      // 第一天竞拍成交（占 3 个当日名额），第二天按同等单缺口可用预算继续补完剩余 2 个缺口。
      for (const id of day1Ids) {
        const picked = pool.find(p => p.id === id)!
        club.team.players.push(picked)
        noteAIBuy(club.state, 1, { round: 1, day: 0 })
      }
      club.state.economy.balance = reserve + Math.floor((spendable * (gaps.length - day1Ids.length)) / gaps.length)
      market.pool = pool.filter(p => !day1Ids.includes(p.id))
      market.auctions = []
      expect(runAIAuctionMarket(market, [club], 1, 100 + DAY_MS, () => true, 7).bids).toBe(gaps.length - AI_DAILY_BUY_LIMIT)
      const pickedIds = [...day1Ids, ...market.auctions.map(a => a.playerId)]
      expect(pickedIds).toHaveLength(gaps.length)
      expect(pickedIds.every(id => id.endsWith(`-${expectedTier}`))).toBe(true)
      expect(pickedIds).not.toContain('不缺的强前锋')
    }
  })

  it('单机自由市场同样按剩余缺口均摊预算买最强，补齐一套完整替补后才在后续考虑补强', () => {
    const gaps: DetailedPosition[] = ['GK', 'LB', 'RB', 'LMF', 'RMF']
    const { game, club, playerPriced } = setup()
    game.aiTeams = [club.team]
    for (const pos of gaps) {
      const idx = club.team.players.findIndex(p => p.detailedPositions?.[pos] === 100)
      expect(idx, `missing slot ${pos}`).toBeGreaterThanOrEqual(0)
      club.team.players.splice(idx, 1)
    }
    const reserve = aiTierProfile(club.tier).reserve
    club.state.economy.balance = reserve + 10_000_000

    const nonGapStar = playerPriced('不缺的超级前锋', ['CF'], 500_000)
    const pool: Player[] = [nonGapStar]
    for (const pos of gaps) {
      pool.push(
        playerPriced(`${pos}-8万`, [pos], 80_000),
        playerPriced(`${pos}-20万`, [pos], 195_000),
        playerPriced(`${pos}-100万`, [pos], 980_000),
      )
    }
    game.freeStars = pool
    const now = Date.now()
    for (const p of game.freeStars) p.releasedToMarket = true

    const day1Signed = aiSignFreeAgents(game, 1, now)
    expect(day1Signed).toBe(AI_DAILY_BUY_LIMIT)
    expect(analyzeAIDepth(club.team).missing).toBe(gaps.length - AI_DAILY_BUY_LIMIT)
    const day2Signed = aiSignFreeAgents(game, 7, now + DAY_MS)
    expect(day2Signed).toBe(gaps.length - AI_DAILY_BUY_LIMIT)
    expect(analyzeAIDepth(club.team).missing).toBe(0)
    const added = club.team.players.filter(p => p.id.includes('-'))
    expect(added).toHaveLength(5)
    expect(added.every(p => p.id.endsWith('-100万'))).toBe(true)
    expect(club.team.players.some(p => p.id === nonGapStar.id)).toBe(false)

    // 补齐两套且下赛季有名额、有余钱后，才会考虑买不缺位置的补强球星。
    club.state.economy.balance = reserve + 5_000_000
    game.season.index += 1
    expect(aiSignFreeAgents(game, 2, now + DAY_MS * 2)).toBeGreaterThanOrEqual(1)
    expect(club.team.players.some(p => p.id === nonGapStar.id)).toBe(true)
  })

  it('自由市场签约不能花掉未回复玩家报价预留的资金', () => {
    const { club, game, player } = setup()
    club.team.players.splice(club.team.players.findIndex(p => p.positions.GK > 0), 1)
    const freeGk = player('自由门将', ['GK'], 45)
    game.freeStars = [freeGk]
    freeGk.releasedToMarket = true
    game.aiTeams = [club.team]
    game.aiClubs = { [club.id]: club.state }
    club.state.economy.balance = aiTierProfile(club.tier).reserve + 40_000_000
    const pendingPlayer = game.roster[0]!
    game.transferOffers = [{
      id: 'reserved-offer', clubId: club.id, clubName: club.name, tier: club.tier,
      playerId: pendingPlayer.id, playerName: pendingPlayer.name, amount: 19_000_000, value: 19_000_000,
      createdAt: 1, expiresAt: Date.now() + 3600_000, status: 'pending',
    }]
    expect(aiSignFreeAgents(game, 1, Date.now())).toBe(0)
    expect(club.team.players.some(p => p.id === freeGk.id)).toBe(false)
  })

  it('最终发给玩家的溢价超过双重上限时直接跳过，而不是只校验未溢价的 value', () => {
    const { club, game, player } = setup()
    club.team.players.splice(club.team.players.findIndex(p => p.positions.GK > 0), 1)
    const targetGk = player('溢价门将', ['GK'], 45)
    game.roster.push(targetGk)
    club.state.economy.balance = aiTierProfile(club.tier).reserve + 28_500_000
    const offer = generateAIOffers({ game, clubs: [club], season: game.season.index, round: 10, now: 100, seed: 1 })
    expect(offer).toBeNull()
  })

  it('未回复报价只占资金，不占买人名额、阵容席位或补位缺口', () => {
    const { club, game, player } = setup()
    club.team.players.splice(club.team.players.findIndex(p => p.positions.GK > 0), 1)
    club.state.transfers = { season: game.season.index, bought: AI_SEASON_BUY_LIMIT - 2 }
    const pendingGk = player('已报价门将', ['GK'], 45)
    const targetGk = player('可补位门将', ['GK'], 45)
    game.roster.push(pendingGk, targetGk)
    game.transferOffers = [{
      id: 'pending-offer', clubId: club.id, clubName: club.name, tier: club.tier,
      playerId: pendingGk.id, playerName: pendingGk.name, amount: 100_000, value: 100_000,
      createdAt: 1, expiresAt: 1_000_000, status: 'pending',
    }]
    const offer = generateAIOffers({ game, clubs: [club], season: game.season.index, round: 10, now: 100, seed: 1 })
    expect(offer?.playerId).toBe(targetGk.id)
    // 报价占用资金，但买人名额和阵容席位仍按真实名单计算。
    expect(club.state.transfers?.bought).toBe(AI_SEASON_BUY_LIMIT - 2)
    expect(club.team.players.some(p => p.id === pendingGk.id)).toBe(false)
  })

  it('低 CA 补位人选直接跳过，找不到合格门将就留空等下一轮', () => {
    const { club, player } = setup()
    club.team.players.splice(club.team.players.findIndex(p => p.positions.GK > 0), 1)
    const cheap = player('低价替补', ['GK'], 30), weak = player('低 CA 门将', ['GK'], 35), strong = player('强门将', ['GK'], 40), other = player('不缺的强前锋', ['CF'], 70)
    expect(minimumBid(cheap)).toBeLessThan(minimumBid(strong))
    const now = 100

    // 资金充足时优先买能补位的强门将，跳过更强但不缺位的前锋和低 CA 门将。
    const richMarket: FreeMarket = { pool: [strong, other, cheap, weak], version: 1, auctions: [], log: [] }
    expect(runAIAuctionMarket(richMarket, [club], 1, now, () => true).bids).toBe(1)
    expect(richMarket.auctions).toHaveLength(1)
    expect(richMarket.auctions[0].playerId).toBe(strong.id)

    // 只有低 CA 门将时，即使买得起也不出价。
    const lowMarket: FreeMarket = { pool: [cheap, weak], version: 1, auctions: [], log: [] }
    expect(runAIAuctionMarket(lowMarket, [club], 1, now, () => true).bids).toBe(0)
    expect(lowMarket.auctions).toHaveLength(0)

    const poor = { ...club.state, economy: { ...club.state.economy, balance: 0 } }
    expect(aiBidFor({ state: poor, tier: club.tier, squad: club.team.players, depth: analyzeAIDepth(club.team), player: cheap, value: 1000, minimum: 1000 })).toBeNull()
  })

  it('玩家队里同样按缺位均摊预算并挑最强，同一球员每轮仅生成 1 份待处理报价（防止刷屏）', () => {
    const { club, game, player, playerPriced } = setup()
    club.team.players.splice(club.team.players.findIndex(p => p.positions.GK > 0), 1)
    const cheaper = playerPriced('替补门将', ['GK'], 150_000), higher = playerPriced('明星门将', ['GK'], 800_000)
    game.roster = [...Array.from({ length: 20 }, (_, i) => player('前锋' + i, ['CF'], 60)), higher, cheaper]
    const clubs = Array.from({ length: 4 }, (_, i) => ({ ...club, id: `b${i}` }))
    generateAIOffers({ game, clubs, season: 1, round: 1, seed: 1, now: 100 })
    expect(game.transferOffers).toHaveLength(1)
    expect(game.transferOffers![0].playerId).toBe(higher.id)

    // 当买家差 5 个名额且单名额预算只有 20 万时：更强的门将超预算，低 CA 替补门将不达标，留空。
    const gaps: DetailedPosition[] = ['LB', 'RB', 'LMF', 'RMF']
    for (const pos of gaps) {
      const idx = club.team.players.findIndex(p => p.detailedPositions?.[pos] === 100)
      expect(idx, `missing slot ${pos}`).toBeGreaterThanOrEqual(0)
      club.team.players.splice(idx, 1)
    }
    expect(analyzeAIDepth(club.team).missing).toBe(5)
    club.state.economy.balance = aiTierProfile(club.tier).reserve + 1_000_000
    game.transferOffers = []
    generateAIOffers({ game, clubs: [{ ...club, id: 'tight' }], season: 1, round: 2, seed: 1, now: 200 })
    expect(game.transferOffers).toHaveLength(0)
  })

  it('释放冗员不破坏位置覆盖，解约无收入、只入池一次；超过200人不裁市场球员', () => {
    const { club, game, worldClub, player } = setup()
    club.team.players.splice(club.team.players.findIndex(p => p.positions.GK > 0), 1)
    club.team.players.push(...Array.from({ length: 5 }, (_, i) => player('富余前锋' + i, ['CF'], 20)))
    refreshAILineup(club.team)
    const floorPos = (i: number): DetailedPosition =>
      i < 25 ? 'LB' : i < 50 ? 'RB' : i < 60 ? 'LMF' : i < 70 ? 'RMF' : 'CF'
    const pool = Array.from({ length: 201 }, (_, i) => player('市场' + i, [floorPos(i)]))
    const before = club.state.economy.balance, depth = analyzeAIDepth(club.team)
    const p = releaseDepthSurplus(club.team, club.state, worldClub, pool, 1, 1)!
    expect(p.releasedToMarket).toBe(true); expect(p.marketDay).toBeUndefined()
    expect(club.team.players).toHaveLength(25)
    expect(club.team.players.some(x => x.id === p.id)).toBe(false)
    expect(analyzeAIDepth(club.team).missing).toBe(depth.missing)
    expect(club.state.economy.balance).toBe(before)
    // 同一轮不重复解约，且降到 25 人底线后次轮也不再解约。
    expect(releaseDepthSurplus(club.team, club.state, worldClub, pool, 1, 1)).toBeUndefined()
    expect(releaseDepthSurplus(club.team, club.state, worldClub, pool, 1, 2)).toBeUndefined()
    const result = refreshFreeMarket({ pool, anchor: game, now: Date.now(), seed: 1 })
    expect(result.changed).toBe(false); expect(result.pool).toHaveLength(202)
    expect(result.pool.filter(x => x.id === p.id)).toHaveLength(1)
  })
})
