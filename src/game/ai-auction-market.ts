import { AI_SQUAD_LIMIT, aiBidFor, aiMaxBid, primaryPosition } from './ai-club.ts'
import { aiRecruitmentContext, rankAIRecruitmentCandidates } from './ai-recruitment.ts'
import { aiAuctionCommitmentId, type AITransferCommitment } from './ai-transfer-commitments.ts'
import { aiClubIdOf, aiMaxBidsForSeason, auctionRaiseFee, leadingBid, minimumBid, minimumBidFromValue, placeAIBid, type Auction, type FreeMarket } from './auction.ts'
import { caOf } from './ca.ts'
import { untrainedPlayer } from './cards.ts'
import { isTsubasaPlayer } from './data/tsubasa-specials.ts'
import { FFP_START_SEASON, aiFfpAllowsSigning } from './ffp.ts'
import { TIER_RANK, negotiationDemands } from './negotiation.ts'
import { basePlayerMarketValue, isAgeValuationActive } from './pricing.ts'
import { isRetiringThisSeason } from './retirement.ts'
import { derivedRng } from './rng.ts'
import { rankSuperAiCandidates, type SuperAiTarget } from './super-ai.ts'
import { aiBuyDayOf, aiUntouchableIds, assessRelease } from './transfer-rules.ts'
import type { MarketClub } from './transfers.ts'
import type { GameState, Player, TierId } from './types.ts'

/** 每次市场决策所有球队都有一轮选择。开拍与跟价同榜比价，无全服同时竞拍数限制。 */
export function runAIAuctionMarket(market: FreeMarket, clubs: MarketClub[], season: number, now: number, available: (p: Player) => boolean, round?: number, seed = season, clockShift = 0, superAiTargets?: ReadonlyMap<string, readonly SuperAiTarget[]>): { bids: number; fees: number } {
  let bids = 0, fees = 0
  const auctions = new Map(market.auctions.map(a => [a.playerId, a]))
  const untrainedById = new Map<string, Player>()
  const targets: Array<{ player: Player; value: number; ca: number }> = []
  for (const p of market.pool) {
    if (!auctions.has(p.id) && !available(p)) continue
    const player = untrainedPlayer(p)
    untrainedById.set(player.id, player)
    targets.push({ player, value: minimumBid(p, undefined, season), ca: caOf(player.attrs, player.positions.GK > 0) })
  }
  for (const auction of market.auctions) {
    if (!auction.listing || auction.endsAt <= now || untrainedById.has(auction.playerId)) continue
    const player = untrainedPlayer(auction.listing.player)
    untrainedById.set(player.id, player)
    targets.push({ player, value: minimumBid(player, undefined, season), ca: caOf(player.attrs, player.positions.GK > 0) })
  }
  if (!targets.length) return { bids, fees }
  const buyDay = aiBuyDayOf(now, clockShift)
  // 预构建各 AI 俱乐部领先竞拍占用表，出价成交时仅局部刷新受影响的 1–2 家，避免每队重复扫全池。
  const auctionHoldsByClub = new Map<string, AITransferCommitment[]>()
  const rebuildClubAuctionHolds = (clubId: string) => {
    const holds: AITransferCommitment[] = []
    for (const auction of market.auctions) {
      if (!auction.bids.length) continue
      const lead = leadingBid(auction)
      if (!lead || aiClubIdOf(lead.accountId) !== clubId || !Number.isSafeInteger(lead.amount) || lead.amount <= 0) continue
      const player = untrainedById.get(auction.playerId)
      if (!player) continue
      holds.push({ kind: 'auction', id: aiAuctionCommitmentId(auction.playerId), clubId, player, amount: lead.amount, at: lead.at })
    }
    if (holds.length) auctionHoldsByClub.set(clubId, holds)
    else auctionHoldsByClub.delete(clubId)
  }
  for (const auction of market.auctions) {
    if (!auction.bids.length) continue
    const lead = leadingBid(auction)
    const clubId = lead && aiClubIdOf(lead.accountId)
    if (!lead || !clubId || !Number.isSafeInteger(lead.amount) || lead.amount <= 0) continue
    const player = untrainedById.get(auction.playerId)
    if (!player) continue
    const entry: AITransferCommitment = { kind: 'auction', id: aiAuctionCommitmentId(auction.playerId), clubId, player, amount: lead.amount, at: lead.at }
    const list = auctionHoldsByClub.get(clubId)
    if (list) list.push(entry)
    else auctionHoldsByClub.set(clubId, [entry])
  }
  const demandsMinTierCache = season >= FFP_START_SEASON ? new Map<string, TierId | null>() : null
  const demandsGame = season >= FFP_START_SEASON ? { seed, season: { index: season } as GameState['season'] } : null
  // 每轮按确定性随机顺序轮换俱乐部出价顺位，消除固定数组排位下前排豪门（如 ai_01）每轮先手低价吃亏的问题。
  const orderedClubs = clubs.length > 1 ? [...clubs] : clubs
  if (orderedClubs.length > 1) {
    let totalBidsNow = 0
    for (let i = 0; i < market.auctions.length; i++) totalBidsNow += market.auctions[i].bids.length
    const rng = derivedRng(seed, 'auction-club-order', season, Math.floor(now / 60_000), totalBidsNow)
    for (let i = orderedClubs.length - 1; i > 0; i--) {
      const j = rng.int(i + 1)
      ;[orderedClubs[i], orderedClubs[j]] = [orderedClubs[j], orderedClubs[i]]
    }
  }
  const hasClubListings = market.auctions.some(a => Boolean(a.listing) && a.endsAt > now)
  // 存在玩家俱乐部挂牌时，预构建同位置更便宜的「自由市场 / 其他 AI 俱乐部可售球员」比价索引：
  // 若市面上已有同位置、原始 CA 不低于挂牌球员且价格更低的可买替代人选，AI 不会高价接盘玩家挂牌。
  // S7 起引入年龄动态加权后，显著年长的老将不视为年轻/巅峰挂牌球员的等价替代品。
  const ageWeightedMarket = isAgeValuationActive(season)
  const freeAltByPos = new Map<string, Array<{ playerId: string; ca: number; price: number; age: number }>>()
  const clubAltByPos = new Map<string, Array<{ clubId: string; ca: number; price: number; age: number }>>()
  if (hasClubListings) {
    for (const t of targets) {
      if (!t.value || auctions.get(t.player.id)?.listing) continue
      const pos = primaryPosition(t.player)
      const a = auctions.get(t.player.id)
      const altPrice = a ? minimumBidFromValue(t.value, a) : t.value
      const list = freeAltByPos.get(pos) ?? []
      list.push({ playerId: t.player.id, ca: t.ca, price: altPrice, age: t.player.age ?? 24 })
      freeAltByPos.set(pos, list)
    }
    for (const other of clubs) {
      const untouchables = aiUntouchableIds(other.team)
      for (const p of other.team.players) {
        if (untouchables.has(p.id) || p.loan || isTsubasaPlayer(p) || isRetiringThisSeason(season, p)) continue
        const otherVal = basePlayerMarketValue(p, season)
        if (!(otherVal > 0)) continue
        const terms = assessRelease({
          player: p,
          lineup: other.team.lineup,
          value: otherVal,
          untouchable: false,
          seasonIndex: season,
          round,
        })
        if (terms.asking === null || !(terms.asking > 0)) continue
        const pos = primaryPosition(p)
        const otherCa = caOf(p.baseAttrs ?? p.attrs, (p.basePositions ?? p.positions).GK > 0)
        const list = clubAltByPos.get(pos) ?? []
        list.push({ clubId: other.id, ca: otherCa, price: terms.asking, age: p.age ?? 24 })
        clubAltByPos.set(pos, list)
      }
    }
  }
  const hasCheaperEquivalent = (buyerClubId: string, player: Player, playerCa: number, listingPrice: number): boolean => {
    const pos = primaryPosition(player)
    const minCa = playerCa - 2
    const maxAltAge = (player.age ?? 24) + 2
    const freeAlts = freeAltByPos.get(pos)
    if (freeAlts?.some((alt) => alt.playerId !== player.id && alt.ca >= minCa && alt.price < listingPrice && (!ageWeightedMarket || alt.age <= maxAltAge))) return true
    const clubAlts = clubAltByPos.get(pos)
    if (clubAlts?.some((alt) => alt.clubId !== buyerClubId && alt.ca >= minCa && alt.price < listingPrice && (!ageWeightedMarket || alt.age <= maxAltAge))) return true
    return false
  }
  for (const club of orderedClubs) {
    const id = `ai:${club.id}`
    const maxBids = aiMaxBidsForSeason(season, club.state.economy.balance)
    const offers = (club.commitments ?? []).filter(item => item.kind === 'offer')
    const superTargets = superAiTargets?.get(club.id)
    for (;;) {
      const clubAuctionHolds = auctionHoldsByClub.get(club.id)
      const commitments = clubAuctionHolds?.length ? (offers.length ? [...offers, ...clubAuctionHolds] : clubAuctionHolds) : offers
      const context = aiRecruitmentContext({ ...club, season, settledRound: round, now, buyDay, commitments })
      if (context.projected.length >= AI_SQUAD_LIMIT) break
      if (!context.maxBuysLeft && !hasClubListings) break
      // 补位的报价还未结算时，不提前按已齐两套去追补强。
      if (!superTargets && !context.usesPriorities && !context.depth.missing && commitments.length) break
      const candidates: Array<{ player: Player; value: number; ca: number; price: number; auction: Auction | undefined }> = []
      for (const t of targets) {
        if (!t.value) continue
        const a = auctions.get(t.player.id)
        // AI 买人次数用完后不再开拍/抢自由球员，但仍可按正常引援规则参与玩家俱乐部挂牌竞价。
        if (!context.maxBuysLeft && !a?.listing) continue
        if (a) {
          if (a.endsAt <= now || (a.bids.length > 0 && leadingBid(a).accountId === id)) continue
          let ownBids = 0
          for (let i = 0; i < a.bids.length; i++) if (a.bids[i].accountId === id) ownBids++
          if (ownBids >= maxBids) continue
        }
        const price = a ? minimumBidFromValue(t.value, a) : t.value
        candidates.push({ ...t, price, auction: a })
      }
      if (!candidates.length) break
      const ranked = superTargets
        ? rankSuperAiCandidates(superTargets, candidates, context.projectedIds)
        : rankAIRecruitmentCandidates(context, candidates).map(item => ({ ...item, maxFee: Infinity }))
      let placed = false
      for (const { candidate: { player, price, value, ca, auction }, priority, maxFee } of ranked) {
        if (auction?.listing && hasCheaperEquivalent(club.id, player, ca, price)) continue
        if (!aiFfpAllowsSigning(club.state, player, priority === 'starter' || priority === 'backup')) continue
        if (demandsMinTierCache && demandsGame) {
          let minTier = demandsMinTierCache.get(player.id)
          if (minTier === undefined && !demandsMinTierCache.has(player.id)) {
            minTier = negotiationDemands(demandsGame, player).minTier
            demandsMinTierCache.set(player.id, minTier)
          }
          if (minTier && TIER_RANK[minTier] > TIER_RANK[club.tier]) continue
        }
        const hasBids = Boolean(auction && auction.bids.length > 0)
        const fee = hasBids ? auctionRaiseFee(price) : 0
        const effectiveBuysLeft = auction?.listing ? Math.max(1, context.buysLeft(player)) : context.buysLeft(player)
        let plan: number | null
        if (superTargets) {
          // 超级AI：心理价位来自 LLM，资金上限与普通 AI 一致。
          const cap = Math.min(maxFee, aiMaxBid(club.state, club.tier, value, context.committedFunds + fee))
          plan = effectiveBuysLeft > 0 && cap >= price ? cap : null
        } else {
          plan = aiBidFor({ state: club.state, tier: club.tier, squad: context.projected, depth: context.depth,
            get squadStats() { return context.squadStats },
            player, value, minimum: price, rival: hasBids ? leadingBid(auction!).amount : null,
            committed: context.committedFunds + fee, buysLeft: effectiveBuysLeft, priority })
        }
        if (plan === null) continue
        const stepRate = season >= FFP_START_SEASON
          ? (club.state.economy.balance >= 120_000_000 ? 1.10 : 1.06)
          : 1.05
        const bidAmount = hasBids
          ? Math.min(plan, Math.max(price, Math.round((price * stepRate) / 1000) * 1000))
          : price
        const prevLeaderClubId = hasBids ? aiClubIdOf(leadingBid(auction!).accountId) : null
        const bid = placeAIBid(market, club, player.id, bidAmount, now, season, club.state.economy.balance)
        if (!bid.ok) continue
        auctions.set(player.id, bid.auction)
        if (prevLeaderClubId && prevLeaderClubId !== club.id) rebuildClubAuctionHolds(prevLeaderClubId)
        rebuildClubAuctionHolds(club.id)
        const newLeaderClubId = bid.auction.bids.length > 0 ? aiClubIdOf(leadingBid(bid.auction).accountId) : null
        if (newLeaderClubId && newLeaderClubId !== club.id && newLeaderClubId !== prevLeaderClubId) rebuildClubAuctionHolds(newLeaderClubId)
        fees += bid.fee; club.state.economy.balance -= bid.fee
        placed = true; bids++
        break
      }
      if (!placed) break
    }
  }
  return { bids, fees }
}
