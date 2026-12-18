import { describe, expect, it } from 'vitest'
import {
  AUCTION_EXTEND_MS,
  PLAYER_LISTING_BID_COUNTDOWN_MS,
  PLAYER_LISTING_BUY_LOCK_MS,
  PLAYER_LISTING_DURATION_MS,
  cancelPlayerListing,
  createPlayerListing,
  placeBid,
  placeProxyBid,
  playerListingPriceRange,
  settleAuctions,
  type FreeMarket,
} from '../src/game/auction.ts'
import { createInitialGame } from '../src/game/state.ts'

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
})
