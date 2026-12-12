import { aiClubIdOf, leadingBid, type FreeMarket } from './auction.ts'
import { untrainedPlayer } from './cards.ts'
import { isTsubasaPlayer } from './data/tsubasa-specials.ts'
import type { GameState, Player } from './types.ts'

export type AITransferCommitment = {
  kind: 'offer' | 'auction'
  id: string
  clubId: string
  player: Player
  amount: number
  at: number
}

export const aiOfferCommitmentId = (accountId: string, offerId: string): string => `offer:${accountId}:${offerId}`
export const aiAuctionCommitmentId = (playerId: string): string => `auction:${playerId}`

export function aiOfferCommitments(game: Pick<GameState, 'roster' | 'transferOffers'>, accountId: string, now: number): AITransferCommitment[] {
  return (game.transferOffers ?? []).flatMap(offer => {
    if (offer.status !== 'pending' || offer.expiresAt <= now || !Number.isSafeInteger(offer.amount) || offer.amount <= 0) return []
    const player = game.roster.find(item => item.id === offer.playerId)
    if (!player || isTsubasaPlayer(player)) return []
    return [{ kind: 'offer', id: aiOfferCommitmentId(accountId, offer.id), clubId: offer.clubId, player: untrainedPlayer(player), amount: offer.amount, at: offer.createdAt }]
  })
}

export function aiAuctionCommitments(market: Pick<FreeMarket, 'auctions' | 'pool'>, requestedClubId?: string): AITransferCommitment[] {
  if (!market.auctions.length) return []
  const matching: Array<{ auction: FreeMarket['auctions'][number]; lead: ReturnType<typeof leadingBid>; clubId: string }> = []
  for (const auction of market.auctions) {
    const lead = leadingBid(auction)
    const clubId = lead && aiClubIdOf(lead.accountId)
    if (!lead || !clubId || (requestedClubId && clubId !== requestedClubId) || !Number.isSafeInteger(lead.amount) || lead.amount <= 0) continue
    matching.push({ auction, lead, clubId })
  }
  if (!matching.length) return []
  const players = new Map(market.pool.map(player => [player.id, player]))
  const result: AITransferCommitment[] = []
  for (const { auction, lead, clubId } of matching) {
    const player = players.get(auction.playerId)
    if (!player) continue
    result.push({ kind: 'auction', id: aiAuctionCommitmentId(auction.playerId), clubId, player: untrainedPlayer(player), amount: lead.amount, at: lead.at })
  }
  return result
}

export function aiCommittedFunds(commitments: readonly AITransferCommitment[]): number {
  return commitments.reduce((total, commitment) => total + commitment.amount, 0)
}

/** 旧档可能超卖报价承诺。资金或名额不足时，较早给出的报价先获得剩余资源。 */
export function commitmentsAheadOfOffer(commitments: readonly AITransferCommitment[], own: AITransferCommitment): AITransferCommitment[] {
  return commitments.filter(item => item.kind !== 'offer' || item.at < own.at || (item.at === own.at && item.id < own.id))
}
