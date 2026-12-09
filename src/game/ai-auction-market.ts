import { AI_SQUAD_LIMIT, aiBidFor } from './ai-club.ts'
import { aiRecruitmentContext, rankAIRecruitmentCandidates } from './ai-recruitment.ts'
import { aiAuctionCommitments } from './ai-transfer-commitments.ts'
import { AI_MAX_BIDS, auctionRaiseFee, leadingBid, minimumBid, placeAIBid, type FreeMarket } from './auction.ts'
import { caOf } from './ca.ts'
import { untrainedPlayer } from './cards.ts'
import type { MarketClub } from './transfers.ts'
import type { Player } from './types.ts'

/** 每次市场决策所有球队都有一轮选择。开拍与跟价同榜比价，无全服同时竞拍数限制。 */
export function runAIAuctionMarket(market: FreeMarket, clubs: MarketClub[], season: number, now: number, available: (p: Player) => boolean, round?: number): { bids: number; fees: number } {
  let bids = 0, fees = 0
  const auctions = new Map(market.auctions.map(a => [a.playerId, a]))
  const targets = market.pool.filter(p => auctions.has(p.id) || available(p)).map(p => {
    const player = untrainedPlayer(p)
    return { player, value: minimumBid(p), ca: caOf(player.attrs, player.positions.GK > 0) }
  })
  for (const club of clubs) {
    if ((club.state.ffp?.history.at(-1)?.tierLevel ?? 0) >= 4) continue
    const id = `ai:${club.id}`
    const offers = (club.commitments ?? []).filter(item => item.kind === 'offer')
    for (;;) {
      const commitments = [...offers, ...aiAuctionCommitments(market, club.id)]
      const context = aiRecruitmentContext({ ...club, season, settledRound: round, now, commitments })
      if (!context.maxBuysLeft || context.projected.length >= AI_SQUAD_LIMIT) break
      // 补位的报价还未结算时，不提前按已齐两套去追补强。
      if (!context.usesPriorities && !context.depth.missing && commitments.length) break
      const candidates = targets.flatMap(t => {
        const a = auctions.get(t.player.id)
        if (!t.value || (a && (a.endsAt <= now || leadingBid(a).accountId === id || a.bids.filter(b => b.accountId === id).length >= AI_MAX_BIDS))) return []
        const price = a ? minimumBid(t.player, a) : t.value
        return [{ ...t, price, auction: a }]
      })
      let placed = false
      for (const { candidate: { player, price, value, auction }, priority } of rankAIRecruitmentCandidates(context, candidates)) {
        const fee = auction ? auctionRaiseFee(price) : 0
        const plan = aiBidFor({ state: club.state, tier: club.tier, squad: context.projected, depth: context.depth, squadStats: context.squadStats,
          player, value, minimum: price, rival: auction ? leadingBid(auction).amount : null,
          committed: context.committedFunds + fee, buysLeft: context.buysLeft(player), priority })
        if (plan === null) continue
        const bid = placeAIBid(market, club, player.id, price, now, season)
        if (!bid.ok) continue
        auctions.set(player.id, bid.auction)
        fees += bid.fee; club.state.economy.balance -= bid.fee
        placed = true; bids++
        break
      }
      if (!placed) break
    }
  }
  return { bids, fees }
}
