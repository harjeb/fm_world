import { AI_SQUAD_LIMIT, aiBidFor, aiMaxBid } from './ai-club.ts'
import { aiRecruitmentContext, rankAIRecruitmentCandidates } from './ai-recruitment.ts'
import { aiAuctionCommitments } from './ai-transfer-commitments.ts'
import { aiMaxBidsForSeason, auctionRaiseFee, leadingBid, minimumBid, placeAIBid, type FreeMarket } from './auction.ts'
import { caOf } from './ca.ts'
import { untrainedPlayer } from './cards.ts'
import { FFP_START_SEASON, aiFfpAllowsSigning } from './ffp.ts'
import { TIER_RANK, negotiationDemands } from './negotiation.ts'
import { rankSuperAiCandidates, type SuperAiTarget } from './super-ai.ts'
import { aiBuyDayOf } from './transfer-rules.ts'
import type { MarketClub } from './transfers.ts'
import type { GameState, Player } from './types.ts'

/** 每次市场决策所有球队都有一轮选择。开拍与跟价同榜比价，无全服同时竞拍数限制。 */
export function runAIAuctionMarket(market: FreeMarket, clubs: MarketClub[], season: number, now: number, available: (p: Player) => boolean, round?: number, seed = season, clockShift = 0, superAiTargets?: ReadonlyMap<string, readonly SuperAiTarget[]>): { bids: number; fees: number } {
  let bids = 0, fees = 0
  const auctions = new Map(market.auctions.map(a => [a.playerId, a]))
  const targets = market.pool.filter(p => auctions.has(p.id) || available(p)).map(p => {
    const player = untrainedPlayer(p)
    return { player, value: minimumBid(p), ca: caOf(player.attrs, player.positions.GK > 0) }
  })
  for (const club of clubs) {
    const id = `ai:${club.id}`
    const maxBids = aiMaxBidsForSeason(season, club.state.economy.balance)
    const offers = (club.commitments ?? []).filter(item => item.kind === 'offer')
    const superTargets = superAiTargets?.get(club.id)
    for (;;) {
      const commitments = [...offers, ...aiAuctionCommitments(market, club.id)]
      const context = aiRecruitmentContext({ ...club, season, settledRound: round, now, buyDay: aiBuyDayOf(now, clockShift), commitments })
      if (!context.maxBuysLeft || context.projected.length >= AI_SQUAD_LIMIT) break
      // 补位的报价还未结算时，不提前按已齐两套去追补强。
      if (!superTargets && !context.usesPriorities && !context.depth.missing && commitments.length) break
      const candidates = targets.flatMap(t => {
        const a = auctions.get(t.player.id)
        if (!t.value || (a && (a.endsAt <= now || leadingBid(a).accountId === id || a.bids.filter(b => b.accountId === id).length >= maxBids))) return []
        const price = a ? minimumBid(t.player, a) : t.value
        return [{ ...t, price, auction: a }]
      })
      const ranked = superTargets
        ? rankSuperAiCandidates(superTargets, candidates, context.projectedIds)
        : rankAIRecruitmentCandidates(context, candidates).map(item => ({ ...item, maxFee: Infinity }))
      let placed = false
      for (const { candidate: { player, price, value, auction }, priority, maxFee } of ranked) {
        if (!aiFfpAllowsSigning(club.state, player, priority === 'starter' || priority === 'backup')) continue
        if (season >= FFP_START_SEASON) {
          const demands = negotiationDemands({ seed, season: { index: season } as GameState['season'] }, player)
          if (demands.minTier && TIER_RANK[demands.minTier] > TIER_RANK[club.tier]) continue
        }
        const fee = auction ? auctionRaiseFee(price) : 0
        let plan: number | null
        if (superTargets) {
          // 超级AI：心理价位来自 LLM，资金上限与普通 AI 一致。
          const cap = Math.min(maxFee, aiMaxBid(club.state, club.tier, value, context.committedFunds + fee))
          plan = context.buysLeft(player) > 0 && cap >= price ? cap : null
        } else {
          plan = aiBidFor({ state: club.state, tier: club.tier, squad: context.projected, depth: context.depth, squadStats: context.squadStats,
            player, value, minimum: price, rival: auction ? leadingBid(auction).amount : null,
            committed: context.committedFunds + fee, buysLeft: context.buysLeft(player), priority })
        }
        if (plan === null) continue
        const stepRate = season >= FFP_START_SEASON
          ? (club.state.economy.balance >= 120_000_000 ? 1.10 : 1.06)
          : 1.05
        const bidAmount = auction
          ? Math.min(plan, Math.max(price, Math.round((price * stepRate) / 1000) * 1000))
          : price
        const bid = placeAIBid(market, club, player.id, bidAmount, now, season, club.state.economy.balance)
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
