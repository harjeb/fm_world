import { describe, expect, it } from 'vitest'
import {
  AUCTION_EXTEND_MS,
  MYSTERY_CLUB_NAME,
  PLAYER_LISTING_BID_COUNTDOWN_MS,
  PLAYER_LISTING_BUY_LOCK_MS,
  PLAYER_LISTING_DURATION_MS,
  PLAYER_LISTING_MYSTERY_OFFER_DELAY_MS,
  cancelPlayerListing,
  createPlayerListing,
  mysteryOfferForListing,
  placeBid,
  placeProxyBid,
  playerListingPriceRange,
  respondMysteryOffer,
  settleAuctions,
  type FreeMarket,
} from '../src/game/auction.ts'
import { runAIAuctionMarket } from '../src/game/ai-auction-market.ts'
import { createAIClub } from '../src/game/ai-club.ts'
import { createInitialGame } from '../src/game/state.ts'
import { aiBuyDayOf, assessRelease } from '../src/game/transfer-rules.ts'

describe('全服俱乐部市场挂牌（24h 展示 / 出价后 2h 成交 / 80%-150% 起拍 / 48h 冷却）', () => {
  it('校验 80%–150% 起拍区间、无人出价可撤回、有人出价后缩短至 2 小时且锁定不可撤回', () => {
    const seller = createInitialGame(11111, '卖家队')
    const buyer = createInitialGame(22222, '买家队')
    buyer.economy.balance = 50_000_000
    seller.economy.balance = 5_000_000
    // 确保卖家有多余一名非门将球员，售出后仍满足合法阵容
    const extra = structuredClone(seller.roster.find((p) => p.positions.GK === 0)!)
    extra.id = 'extra-outfield-for-listing'
    extra.name = '可售前锋'
    seller.roster.push(extra)

    const market: FreeMarket = { pool: [], auctions: [], log: [], version: 1 }
    const t0 = 1_700_000_000_000
    const { min, max, value } = playerListingPriceRange(seller, extra)

    // 超出 80%-150% 区间被拒
    expect(createPlayerListing(market, seller, 'seller-1', extra.id, min - 10_000, t0).ok).toBe(false)
    expect(createPlayerListing(market, seller, 'seller-1', extra.id, max + 10_000, t0).ok).toBe(false)

    // 正常挂牌：默认 24 小时
    const listed = createPlayerListing(market, seller, 'seller-1', extra.id, value, t0)
    expect(listed.ok).toBe(true)
    if (!listed.ok) return
    expect(listed.auction.endsAt).toBe(t0 + PLAYER_LISTING_DURATION_MS)
    expect(listed.auction.bids).toHaveLength(0)

    // 无人出价前可撤回
    expect(cancelPlayerListing(market, 'seller-1', extra.id).ok).toBe(true)
    expect(market.auctions).toHaveLength(0)

    // 重新挂牌
    const relisted = createPlayerListing(market, seller, 'seller-1', extra.id, value, t0)
    expect(relisted.ok).toBe(true)
    if (!relisted.ok) return

    // 卖家不能自己出价
    expect(placeBid(market, seller, 'seller-1', extra.id, value, t0 + 60_000).ok).toBe(false)

    // 首次有人出价：倒计时立即收窄至 2 小时，且卖家不可再撤回
    const tBid1 = t0 + 10 * 60_000
    const bid1 = placeBid(market, buyer, 'buyer-1', extra.id, value, tBid1)
    expect(bid1.ok).toBe(true)
    expect(relisted.auction.endsAt).toBe(tBid1 + PLAYER_LISTING_BID_COUNTDOWN_MS)
    expect(cancelPlayerListing(market, 'seller-1', extra.id).ok).toBe(false)

    // 最后 5 分钟加价（另一买家代理封顶）应顺延至 10 分钟
    const buyer2 = createInitialGame(33333, '买家二队')
    buyer2.economy.balance = 50_000_000
    const tLate = relisted.auction.endsAt - 5 * 60_000
    const highOffer = Math.round(value * 1.4)
    const bid2 = placeProxyBid(market, buyer2, 'buyer-2', extra.id, highOffer, tLate)
    expect(bid2.ok).toBe(true)
    expect(relisted.auction.endsAt).toBe(tLate + AUCTION_EXTEND_MS)

    // 到期结算：卖方实收 92%（扣 8% 团结税）、买方入队且触发 48 小时挂牌锁定
    const sellerBalBefore = seller.economy.balance
    const buyer2BalBefore = buyer2.economy.balance
    const winAmount = relisted.auction.bids.at(-1)!.amount
    const tSettle = relisted.auction.endsAt + 1_000
    const settled = settleAuctions(
      market,
      (id) => (id === 'seller-1' ? seller : id === 'buyer-1' ? buyer : id === 'buyer-2' ? buyer2 : undefined),
      tSettle,
    )
    expect(settled).toHaveLength(1)
    expect(settled[0].winnerId).toBe('buyer-2')
    expect(settled[0].sellerAccountId).toBe('seller-1')
    expect(seller.roster.some((p) => p.id === extra.id)).toBe(false)
    expect(buyer2.roster.some((p) => p.id === extra.id)).toBe(true)
    expect(seller.economy.balance).toBe(sellerBalBefore + (winAmount - Math.round(winAmount * 0.08)))
    expect(buyer2.economy.balance).toBeLessThanOrEqual(buyer2BalBefore)

    // 48 小时内不可再次挂牌，48 小时后允许挂牌
    const reTryEarly = createPlayerListing(market, buyer2, 'buyer-2', extra.id, undefined, tSettle + 10 * 3_600_000)
    expect(reTryEarly.ok).toBe(false)
    if (!reTryEarly.ok) expect(reTryEarly.error).toContain('48 小时')

    const reTryAfter = createPlayerListing(market, buyer2, 'buyer-2', extra.id, undefined, tSettle + PLAYER_LISTING_BUY_LOCK_MS + 1_000)
    expect(reTryAfter.ok).toBe(true)
  })

  it('AI 常规每日/赛季买人次数用完后，不抢普通自由球员，但仍会竞拍符合需求的玩家市场挂牌', () => {
    const seller = createInitialGame(44444, '卖家队')
    seller.season.index = 5
    if (seller.world) seller.world.seasonIndex = 5

    // 选一名高 CA 非门将明星挂牌，确保对 AI 来说是明确补强
    const star = structuredClone(seller.aiTeams[0].players.find((p) => p.positions.GK === 0)!)
    star.id = 'listed-star-for-ai-quota-bypass'
    star.age = 24
    seller.roster.push(star)

    // 另一名同级别自由球员放在 pool 中，验证 AI 买人次用完时不会买自由池
    const freeAgent = structuredClone(star)
    freeAgent.id = 'free-star-blocked-by-quota'

    const aiTeam = structuredClone(seller.aiTeams[1])
    aiTeam.players = aiTeam.players.filter((p) => p.id !== star.id)
    const aiState = createAIClub(aiTeam, 'champions', 55555)
    aiState.economy.balance = 120_000_000
    const now = 1_700_000_000_000
    const buyDay = aiBuyDayOf(now, 0)
    // 把该 AI 的赛季名额与当日名额全部打满（0 剩余）
    aiState.transfers = {
      season: 5,
      buys: 20,
      firstHalfBuys: 10,
      secondHalfBuys: 10,
      dayIndex: buyDay,
      dayBuys: 3,
    }

    const market: FreeMarket = { pool: [freeAgent], auctions: [], log: [], version: 1 }
    const { min } = playerListingPriceRange(seller, star)
    const listed = createPlayerListing(market, seller, 'seller-1', star.id, min, now)
    expect(listed.ok).toBe(true)

    const res = runAIAuctionMarket(
      market,
      [{ id: aiTeam.id, name: aiTeam.name, tier: 'champions', team: aiTeam, state: aiState }],
      5,
      now + 60_000,
      () => true,
      25,
      55555,
      0,
    )
    expect(res.bids).toBeGreaterThanOrEqual(1)
    // AI 抢了玩家挂牌的 star，但没有开拍自由池里的 freeAgent
    const listingAuction = market.auctions.find((a) => a.playerId === star.id)
    expect(listingAuction?.bids.some((b) => b.accountId === `ai:${aiTeam.id}`)).toBe(true)
    expect(market.auctions.some((a) => a.playerId === freeAgent.id)).toBe(false)
  })

  it('AI 买入新援后底价锚定买入价（本季 1.15× / 次季 1.05×），防高卖低买套利', () => {
    const game = createInitialGame(66666, '测试队')
    const team = game.aiTeams[0]
    const fringe = structuredClone(team.players.find((p) => !team.lineup.starters.some((s) => s.playerId === p.id))!)
    fringe.acquiredMeta = { acquiredFee: 5_000_000, acquiredSeason: 5, acquiredRound: 10 }
    // 冷板凳原本只加 3%（约 309 万），但因为刚花 500 万买进，本季底价保底 ≥ 575 万，次季 ≥ 525 万
    const sameSeason = assessRelease({
      player: fringe,
      lineup: team.lineup,
      value: 3_000_000,
      untouchable: false,
      seasonIndex: 5,
      round: 12,
    })
    expect(sameSeason.asking).toBeGreaterThanOrEqual(5_750_000)

    const nextSeason = assessRelease({
      player: fringe,
      lineup: team.lineup,
      value: 3_000_000,
      untouchable: false,
      seasonIndex: 6,
      round: 5,
    })
    expect(nextSeason.asking).toBeGreaterThanOrEqual(5_250_000)
  })

  it('自由市场存在同位置同 CA 更便宜球员时，AI 不高价接盘玩家挂牌；移除便宜替代后才出价', () => {
    const seller = createInitialGame(77777, '卖家队')
    seller.season.index = 5
    if (seller.world) seller.world.seasonIndex = 5

    const star = structuredClone(seller.aiTeams[0].players.find((p) => p.positions.GK === 0)!)
    star.id = 'listed-overpriced-star'
    star.age = 24
    seller.roster.push(star)

    // 同位置同 CA 的自由市场球员（100% 底价），而玩家把 star 挂在 115% 起拍
    const cheaperFree = structuredClone(star)
    cheaperFree.id = 'cheaper-same-ca-free-agent'

    const aiTeam = structuredClone(seller.aiTeams[1])
    aiTeam.players = aiTeam.players.filter((p) => p.id !== star.id)
    const aiState = createAIClub(aiTeam, 'champions', 88888)
    aiState.economy.balance = 120_000_000
    const now = 1_700_000_000_000
    const buyDay = aiBuyDayOf(now, 0)
    // AI 名额用完，只看玩家挂牌，但比价仍应识别自由市场更便宜替代人选
    aiState.transfers = { season: 5, buys: 20, firstHalfBuys: 10, secondHalfBuys: 10, dayIndex: buyDay, dayBuys: 3 }

    const { value } = playerListingPriceRange(seller, star)
    const higherAsk = Math.round((value * 1.15) / 1000) * 1000
    const market: FreeMarket = { pool: [cheaperFree], auctions: [], log: [], version: 1 }
    expect(createPlayerListing(market, seller, 'seller-1', star.id, higherAsk, now).ok).toBe(true)

    const blocked = runAIAuctionMarket(
      market,
      [{ id: aiTeam.id, name: aiTeam.name, tier: 'champions', team: aiTeam, state: aiState }],
      5,
      now + 60_000,
      () => true,
      25,
      88888,
      0,
    )
    expect(blocked.bids).toBe(0)

    // 移除便宜自由球员后，AI 找不到更便宜替代品，正常对玩家挂牌出价
    market.pool = []
    const unblocked = runAIAuctionMarket(
      market,
      [{ id: aiTeam.id, name: aiTeam.name, tier: 'champions', team: aiTeam, state: aiState }],
      5,
      now + 120_000,
      () => true,
      25,
      88888,
      0,
    )
    expect(unblocked.bids).toBeGreaterThanOrEqual(1)
  })

  it('挂牌满 12 小时无人出价时触发神秘球队原价 90% 报价：不卖继续挂牌，卖则立即成交入账并释放回市场', () => {
    const seller = createInitialGame(91919, '挂牌方')
    seller.economy.balance = 5_000_000
    const benchOutfield = seller.roster.filter((p) => p.positions.GK === 0 && !seller.lineup.starters.some((s) => s.playerId === p.id))
    const target1 = benchOutfield[0]
    const target2 = benchOutfield[1]
    expect(target1).toBeTruthy()
    expect(target2).toBeTruthy()

    const market: FreeMarket = { pool: [], auctions: [], log: [], version: 1 }
    const now = 1_800_000_000_000
    const l1 = createPlayerListing(market, seller, 'acc-seller', target1.id, undefined, now)
    const l2 = createPlayerListing(market, seller, 'acc-seller', target2.id, undefined, now)
    expect(l1.ok).toBe(true)
    expect(l2.ok).toBe(true)
    if (!l1.ok || !l2.ok) return

    // 未满 12 小时不触发神秘球队报价
    expect(mysteryOfferForListing(l1.auction, now + PLAYER_LISTING_MYSTERY_OFFER_DELAY_MS - 1_000)).toBeNull()
    const tooEarly = respondMysteryOffer(market, seller, 'acc-seller', target1.id, true, now + 60_000)
    expect(tooEarly.ok).toBe(false)

    // 满 12 小时且无人出价，触发原价 90% 神秘报价
    const after12h = now + PLAYER_LISTING_MYSTERY_OFFER_DELAY_MS
    const offer1 = mysteryOfferForListing(l1.auction, after12h)
    const offer2 = mysteryOfferForListing(l2.auction, after12h)
    expect(offer1?.clubName).toBe(MYSTERY_CLUB_NAME)
    expect(offer1?.amount).toBeGreaterThan(0)
    expect(offer2?.amount).toBeGreaterThan(0)

    // 玩家选择不卖：拒绝后继续挂牌在市场，且不再重复弹出
    const declined = respondMysteryOffer(market, seller, 'acc-seller', target1.id, false, after12h)
    expect(declined.ok).toBe(true)
    if (declined.ok) expect(declined.accepted).toBe(false)
    expect(market.auctions.some((a) => a.playerId === target1.id)).toBe(true)
    expect(mysteryOfferForListing(l1.auction, after12h + 10_000)).toBeNull()

    // 玩家选择卖出 target2：立即成交、余额增加税后实收、球员离队并回流自由市场、移除挂牌
    const balBefore = seller.economy.balance
    const accepted = respondMysteryOffer(market, seller, 'acc-seller', target2.id, true, after12h)
    expect(accepted.ok).toBe(true)
    if (!accepted.ok || !accepted.accepted) return
    expect(accepted.clubName).toBe(MYSTERY_CLUB_NAME)
    expect(accepted.amount).toBe(offer2!.amount)
    expect(seller.economy.balance).toBe(balBefore + accepted.net)
    expect(seller.roster.some((p) => p.id === target2.id)).toBe(false)
    expect(market.auctions.some((a) => a.playerId === target2.id)).toBe(false)
    expect(market.pool.some((p) => p.id === target2.id)).toBe(true)
    expect(market.log[0]?.club).toBe(MYSTERY_CLUB_NAME)
  })
})
