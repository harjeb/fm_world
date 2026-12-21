import { describe, expect, it } from 'vitest'
import {
  auctionReservation, createPlayerListing, leadingBid, placeBid, placeProxyBid, playerListingPriceRange,
  settleAuctions, type FreeMarket,
} from '../src/game/auction.ts'
import { createInitialGame } from '../src/game/state.ts'
import { recordSeasonTransferSpend, seasonTransferSpendOf } from '../src/game/transfer-rules.ts'

const now = Date.UTC(2026, 10, 14)
const price = 10_000_000

function buyerAt(balance: number, seed = 22222) {
  const game = createInitialGame(seed)
  game.season.index = 6
  game.season.tier = 'division2'
  if (game.world) game.world.seasonIndex = 6
  game.economy!.balance = balance
  if (game.board?.current) game.board.current.transferBudget = 0
  return game
}

function setup(balance: number) {
  const seller = buyerAt(0, 11111)
  const buyer = buyerAt(balance)
  const extra = structuredClone(seller.roster.find(p => p.positions.GK === 0)!)
  extra.id = 'listed'
  seller.roster.push(extra)
  const pool = ['first', 'second'].map(id => ({ ...structuredClone(extra), id }))
  const market: FreeMarket = { pool, auctions: [], log: [], version: 1 }
  const list = () => {
    const { value } = playerListingPriceRange(seller, extra)
    expect(createPlayerListing(market, seller, 'seller', extra.id, value, now).ok).toBe(true)
  }
  const settle = () => settleAuctions(market, id => id === 'seller' ? seller : buyer, now + 24 * 3600_000)
  return { seller, buyer, market, list, settle }
}

describe('S6 auction tax and reservations', () => {
  it('charges the listed player buyer once and books only the pre-tax transfer fee', () => {
    const { seller, buyer, market, list, settle } = setup(11_420_000)
    list()
    expect(placeBid(market, buyer, 'buyer', 'listed', price, now).ok).toBe(true)
    expect(settle()[0].winnerId).toBe('buyer')
    expect(settle()).toEqual([])
    expect(buyer.economy!.balance).toBe(0)
    expect(seasonTransferSpendOf(buyer)).toBe(price)
    expect(seller.economy!.balance).toBe(9_200_000)
    expect(seasonTransferSpendOf(seller)).toBe(-9_200_000)
    expect(buyer.roster.find(p => p.id === 'listed')?.acquiredMeta?.acquiredFee).toBe(price)
  })

  it('rechecks the gross listing cost before moving the player or paying the seller', () => {
    const { seller, buyer, market, list, settle } = setup(11_420_000)
    list()
    expect(placeBid(market, buyer, 'buyer', 'listed', price, now).ok).toBe(true)
    buyer.economy!.balance--
    expect(settle()[0].winnerId).toBeNull()
    expect(seller.roster.some(p => p.id === 'listed')).toBe(true)
    expect(seller.economy!.balance).toBe(0)
    expect(seasonTransferSpendOf(buyer)).toBe(0)
  })

  it.each([21_420_000, 23_919_999])('rejects a second lead with insufficient funds (%i)', balance => {
    const { buyer, market } = setup(balance)
    expect(placeBid(market, buyer, 'buyer', 'first', price, now).ok).toBe(true)
    expect(placeBid(market, buyer, 'buyer', 'second', price, now).ok).toBe(false)
    expect(market.auctions).toHaveLength(1)
    expect(seasonTransferSpendOf(buyer)).toBe(0)
    expect(buyer.economy!.balance).toBe(balance)
  })

  it('uses the allowance once across a club listing and a free auction', () => {
    const { buyer, market, list, settle } = setup(23_920_000)
    list()
    expect(placeBid(market, buyer, 'buyer', 'first', price, now).ok).toBe(true)
    expect(placeBid(market, buyer, 'buyer', 'listed', price, now).ok).toBe(true)
    expect(settle().map(s => s.winnerId)).toEqual(['buyer', 'buyer'])
    expect(buyer.economy!.balance).toBe(0)
    expect(seasonTransferSpendOf(buyer)).toBe(2 * price)
  })

  it('starts reservations from existing spend and charges stamp duty per player', () => {
    const { buyer, market, settle } = setup(4_180_000)
    buyer.season.tier = 'champions'
    recordSeasonTransferSpend(buyer, 17_000_000)
    for (const id of ['first', 'second']) {
      expect(placeBid(market, buyer, 'buyer', id, 2_000_000, now).ok).toBe(true)
    }
    expect(auctionReservation(buyer, market.auctions, 'buyer')).toEqual({ totalCost: 4_180_000, spentAfter: 21_000_000 })
    expect(seasonTransferSpendOf(buyer)).toBe(17_000_000)
    expect(settle().map(s => s.winnerId)).toEqual(['buyer', 'buyer'])
    expect(buyer.economy!.balance).toBe(0)
  })

  it('does not take another leading bid’s reserve when a previous bid becomes a fallback', () => {
    const { buyer, market } = setup(11_420_000)
    const other = buyerAt(30_000_000, 33333)
    expect(placeBid(market, buyer, 'buyer', 'first', price, now).ok).toBe(true)
    expect(placeBid(market, other, 'other', 'first', 11_000_000, now).ok).toBe(true)
    expect(placeBid(market, buyer, 'buyer', 'second', price, now + 1).ok).toBe(true)
    other.economy!.balance = 0
    const result = settleAuctions(market, id => id === 'other' ? other : buyer, now + 24 * 3600_000)
    expect(result.map(s => s.winnerId)).toEqual([null, 'buyer'])
    expect(buyer.roster.some(p => p.id === 'second')).toBe(true)
  })

  it('reserves the proxy ceiling, replaces it on raise and releases it when outbid', () => {
    const { buyer, market } = setup(23_919_999)
    expect(placeProxyBid(market, buyer, 'buyer', 'first', 9_000_000, now).ok).toBe(true)
    expect(placeProxyBid(market, buyer, 'buyer', 'first', price, now).ok).toBe(true)
    expect(placeBid(market, buyer, 'buyer', 'second', price, now).ok).toBe(false)
    expect(placeProxyBid(market, buyer, 'buyer', 'second', price, now).ok).toBe(false)
    expect(leadingBid(market.auctions[0]).maxBid).toBe(price)
    expect(placeBid(market, buyerAt(30_000_000, 33333), 'other', 'first', price + 1, now).ok).toBe(true)
    expect(placeProxyBid(market, buyer, 'buyer', 'second', price, now).ok).toBe(true)
  })
})
