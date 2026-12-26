import { analyzeAIDepth } from './ai-depth.ts'
import { recordReleaseClausePoaching } from './rivalry.ts'
import { tycoonWillingnessMultiplier } from './ai-tycoon.ts'
import { staffSellPriceMultiplier } from './club-staff.ts'
import { AI_SQUAD_LIMIT, aiBaseCa, aiTransferCashBudget, isRealStar, primaryPosition, recordAISigning, registerAIStar } from './ai-club.ts'
import { aiRecruitmentContext, settledLocalRecruitmentRound } from './ai-recruitment.ts'
import { aiOfferCommitments } from './ai-transfer-commitments.ts'
import { creditTransferSale, transferBudgetAvailable } from './board.ts'
import { caOf, PLAYABLE_PROFICIENCY } from './ca.ts'
import { detailedPositionValue, mainDetailedPosition } from './detailed-positions.ts'
import { destroyPlayerCards, untrainedPlayer } from './cards.ts'
import { isTsubasaPlayer } from './data/tsubasa-specials.ts'
import { isRetiringThisSeason, retiringLockReason } from './retirement.ts'
import { economyOf } from './economy.ts'
import { aiFfpAllowsSigning, breakYouthLoyalty, creditFfpRecycledCap, ffpTransferRestrictionError } from './ffp.ts'
import { aiAcquisitionCapValue, marketValuation } from './market-valuation.ts'
import { sanitizeAutoSubPlan, validateAutoSubPlan } from './match/management.ts'
import { basePlayerMarketValue, valuationSeasonOf } from './pricing.ts'
import { forcedStrikeListingPrice, isPlayerOnRelationshipStrike } from './satisfaction-game.ts'
import { ensureUniqueShirtNumbers } from './shirt-numbers.ts'
import { archiveDepartingLegend } from './hall-of-fame.ts'
import { MIN_SQUAD, refreshAILineup, repairLineup, validateLineup } from './squad.ts'
import { recordTransfer } from './transfer-news.ts'
import {
  type AIBuyCheckOptions,
  OFFER_OUT_COOLDOWN_MS,
  OFFER_RESPONSE_MS,
  aiBuyDayOf,
  antiFlipCapForPlayer,
  applySolidarityTax,
  creditSeasonTransferSale,
  makeUnhappy,
  noteAIBuy,
} from './transfer-rules.ts'
import { currentInstallmentDebt, ensureTransferLedger, maxInstallmentDebt } from './transfer-negotiation.ts'
import {
  activeBlockedTransferConcern,
  applySatisfactionReleaseEvent,
  createReleasePromiseForConcern,
  createRenewalPromiseFor,
  endSatisfactionMembership,
  ensureSatisfaction,
  isHigherTierBuyer,
  maxReleaseAskingPrice,
  noteSatisfactionBlockedOffer,
  releaseOfferEvidence,
  renewalTermsForPlayer,
} from './satisfaction-game.ts'
import { previewContractRenewal, wageForPlayer } from './wages.ts'
import { youthTransferBlocked } from './youth.ts'
import type {
  AIClubState,
  AITeam,
  GameState,
  Player,
  PlayerTransferStatus,
  StructuredOffer,
  TierId,
  TransferOffer,
} from './types.ts'

export type SellClubRef = {
  id: string
  name: string
  tier: TierId
  team: AITeam
  state: AIClubState
  commitments?: readonly import('./ai-transfer-commitments.ts').AITransferCommitment[]
}

const roundK = (value: number): number => Math.max(1_000, Math.round(value / 1_000) * 1_000)

export function playerTransferStatusOf(game: Pick<GameState, 'notForSalePlayerIds'>, player: Pick<Player, 'id' | 'transferSettings'>): PlayerTransferStatus {
  if (player.transferSettings?.status) return player.transferSettings.status
  return game.notForSalePlayerIds?.includes(player.id) ? 'not-for-sale' : 'open'
}

/**
 * 设置球员 4 档 FM 转会状态（'open' | 'not-for-sale' | 'listed' | 'loan-listed'）：
 * 挂牌不再把球员移出阵容，可照常出场、培养、累积动态身价与风格烙印，同时与旧 notForSalePlayerIds 保持兼容。
 */
export function setPlayerTransferStatus(
  game: GameState,
  playerId: string,
  status: PlayerTransferStatus,
  options?: { askingPrice?: number; autoRejectBelow?: number },
): { ok: boolean; error?: string; status?: PlayerTransferStatus } {
  const player = game.roster.find(item => item.id === playerId)
  if (!player) return { ok: false, error: '球员不在阵容中' }
  if ((status === 'listed' || status === 'loan-listed') && isTsubasaPlayer(player)) {
    return { ok: false, error: '足球小将联动球员不允许挂牌出售或出租' }
  }
  if (isRetiringThisSeason(game, player) && status !== 'not-for-sale') {
    return { ok: false, error: retiringLockReason(player) }
  }
  if (isPlayerOnRelationshipStrike(game, playerId)) {
    const forcedPrice = forcedStrikeListingPrice(player, valuationSeasonOf(game))
    if (status !== 'listed' || (options?.askingPrice !== undefined && options.askingPrice > forcedPrice)) {
      return { ok: false, error: `该球员因关系破裂/承诺未兑现正在罢赛并强制按原始身价 80%（${forcedPrice.toLocaleString()}）挂牌，撤回转会申请前不可设为非卖品或抬价` }
    }
  }
  const prev = player.transferSettings
  player.transferSettings = {
    ...(prev ?? {}),
    status,
    ...(options?.askingPrice !== undefined ? (options.askingPrice > 0 ? { askingPrice: Math.round(options.askingPrice) } : {}) : {}),
    ...(options?.autoRejectBelow !== undefined ? (options.autoRejectBelow > 0 ? { autoRejectBelow: Math.round(options.autoRejectBelow) } : {}) : {}),
  }
  if (options?.askingPrice === 0) delete player.transferSettings.askingPrice
  if (options?.autoRejectBelow === 0) delete player.transferSettings.autoRejectBelow

  const nextNotForSale = new Set((game.notForSalePlayerIds ?? []).filter(id => game.roster.some(p => p.id === id)))
  if (status === 'not-for-sale') nextNotForSale.add(playerId)
  else nextNotForSale.delete(playerId)
  if (nextNotForSale.size > 0) game.notForSalePlayerIds = [...nextNotForSale]
  else delete game.notForSalePlayerIds
  return { ok: true, status }
}

/** 检查球员当前能否向 AI 推荐/出售给真实俱乐部（含短炒 / Bosman 校验）。 */
function playerSellEligibilityError(game: GameState, player: Player, now: number): string | null {
  if (game.activeMatch) return '比赛进行中不能转会'
  if (isTsubasaPlayer(player)) return '足球小将联动球员不允许出售'
  if (isRetiringThisSeason(game, player)) return retiringLockReason(player)
  if (youthTransferBlocked(player, now)) return '在营青年或提拔未满一周的青训球员不能出售'
  if (game.training[player.id] && !game.training[player.id].completed) return `${player.name} 正在培养，完成后才能出售`
  if (player.loan) return `${player.name} 当前为租借球员，不能转售`
  if (game.roster.length <= MIN_SQUAD) return `阵容必须保留至少 ${MIN_SQUAD} 人`
  const rest = game.roster.filter(p => p.id !== player.id)
  const rep = repairLineup(rest, game.lineup)
  if (!validateLineup(rest, rep.lineup).valid) return '出售该球员后我方无法组成合法首发'
  return null
}

/** 筛出当前真正想要且买得起这名球员的 AI 俱乐部（受真实预算、名额、FFP 与身价封顶硬约束）。 */
function findInterestedAIBuyers(input: {
  game: GameState
  player: Player
  clubs: SellClubRef[]
  askingPrice: number
  minAcceptable: number
  maxCap: number
  season: number
  round: number
  now: number
}): Array<{ club: SellClubRef; willingness: number; openingBid: number }> {
  const { game, player, clubs, askingPrice, minAcceptable, maxCap, season, round, now } = input
  const clean = untrainedPlayer(player)
  const baseVal = basePlayerMarketValue(clean, season)
  const position = mainDetailedPosition(clean)
  const candidateCa = aiBaseCa(clean)
  const localHolds = aiOfferCommitments(game, 'local', now)
  const matched: Array<{ club: SellClubRef; willingness: number; openingBid: number; score: number }> = []

  for (const club of clubs) {
    const commits = club.commitments ?? localHolds.filter(c => c.clubId === club.id)
    const context = aiRecruitmentContext({ ...club, season, settledRound: round, now, commitments: commits })
    if (!context.maxBuysLeft || context.projected.length >= AI_SQUAD_LIMIT) continue
    if (context.buysLeft(clean) <= 0) continue
    const budget = aiTransferCashBudget(club.state, club.tier, context.committedFunds, context.depth)
    if (budget < minAcceptable) continue

    const samePosition = context.projected.filter(p => (p.positions.GK > 0) === (clean.positions.GK > 0)
      && (position ? detailedPositionValue(p, position) >= PLAYABLE_PROFICIENCY : primaryPosition(p) === primaryPosition(clean)))
    if (!aiFfpAllowsSigning(club.state, clean, samePosition.length === 0)) continue
    const weaker = samePosition.map(aiBaseCa).filter(ca => ca < candidateCa)
    if (samePosition.length > 0 && !weaker.length) continue
    const improvement = samePosition.length === 0 ? candidateCa : candidateCa - Math.min(...weaker)

    // 真实 AI 心理承受上限：在有效市值与反套利护栏内，至多略高要价 8%–12%，绝不超出 maxCap / 预算。
    const pos = primaryPosition(clean)
    const samePos = context.projected.filter(p => primaryPosition(p) === pos)
    const needBonus = (samePos.length < (pos === 'GK' ? 2 : 3) ? 1.12 : 1.05) * tycoonWillingnessMultiplier(club.state, season) * staffSellPriceMultiplier(game)
    const willingness = Math.min(maxCap, budget, roundK(Math.max(askingPrice, baseVal) * needBonus))
    if (willingness < minAcceptable) continue
    const openingBid = Math.min(willingness, roundK(askingPrice <= willingness ? Math.max(minAcceptable, willingness * 0.90) : willingness))
    matched.push({ club, willingness, openingBid, score: improvement })
  }

  matched.sort((a, b) => b.score - a.score || a.club.id.localeCompare(b.club.id))
  return matched.slice(0, 5)
}

export type OfferOutResult = {
  ok: boolean
  error?: string
  offers: TransferOffer[]
  blockedReason?: string
}

export function offerOutCooldownRemaining(
  game: Pick<GameState, 'transferOffers'>,
  player: Pick<Player, 'id' | 'transferSettings'>,
  now: number,
): number {
  const successfulAt = player.transferSettings?.lastSuccessfulOfferOutAt
  const lastAt = successfulAt ?? player.transferSettings?.lastOfferedOutAt
  if (lastAt === undefined) return 0
  const remaining = Math.max(0, lastAt + OFFER_OUT_COOLDOWN_MS - now)
  if (remaining === 0 || successfulAt !== undefined) return remaining

  // Older saves recorded failed attempts too, so require a matching recommendation bid.
  const receivedBid = game.transferOffers?.some(offer => offer.playerId === player.id
    && offer.createdAt === lastAt && offer.isOfferOut && offer.id.startsWith('offer-out-'))
  return receivedBid ? remaining : 0
}

/**
 * 「向俱乐部推荐（Offer to Clubs）」：
 * - The player stays in the squad; matching at least one bid starts a 12-hour cooldown.
 * - Match up to five eligible AI clubs by same-position improvement and available budget.
 * - 多家竞争触发克制的 3%–8% 微型竞价战，并严格执行 1.20×（真球星）/ 1.00×（青训随机）与防短炒/免签封顶。
 */
export function offerPlayerOutToClubs(input: {
  game: GameState
  playerId: string
  clubs: SellClubRef[]
  askingPrice?: number
  quickClear?: boolean
  now?: number
  season?: number
  round?: number
}): OfferOutResult {
  const { game, playerId, clubs, now = Date.now() } = input
  const season = input.season ?? (game.world?.seasonIndex ?? game.season.index)
  const round = input.round ?? settledLocalRecruitmentRound(game.season)
  const fail = (error: string): OfferOutResult => ({ ok: false, error, offers: [] })

  const player = game.roster.find(p => p.id === playerId)
  if (!player) return fail('球员不在你的阵容中')
  const err = playerSellEligibilityError(game, player, now)
  if (err) return fail(err)

  const remaining = offerOutCooldownRemaining(game, player, now)
  if (remaining > 0) {
    const minsLeft = Math.ceil(remaining / 60_000)
    return fail(`${player.name} 刚向全服推荐过（冷却中，约 ${minsLeft} 分钟后再试）`)
  }

  const valuation = marketValuation(game, player)
  const flipAudit = antiFlipCapForPlayer(game, player, valuation.value)
  if (flipAudit.blockedReason) {
    return fail(flipAudit.blockedReason)
  }

  const globalCap = aiAcquisitionCapValue(player, valuation.value)
  const maxCap = Math.min(globalCap, flipAudit.maxAllowed)
  const recommendedBase = input.quickClear
    ? roundK(Math.min(maxCap, valuation.value * 0.90))
    : roundK(Math.min(maxCap, input.askingPrice ?? player.transferSettings?.askingPrice ?? valuation.value))
  const minAcceptable = Math.min(recommendedBase, roundK(valuation.baseValue * 0.75))

  player.transferSettings = {
    ...(player.transferSettings ?? { status: 'listed' }),
    status: playerTransferStatusOf(game, player) === 'not-for-sale' ? 'listed' : playerTransferStatusOf(game, player),
    askingPrice: recommendedBase,
  }
  setPlayerTransferStatus(game, playerId, player.transferSettings.status, { askingPrice: recommendedBase })

  const interested = findInterestedAIBuyers({
    game,
    player,
    clubs,
    askingPrice: recommendedBase,
    minAcceptable,
    maxCap,
    season,
    round,
    now,
  })

  if (!interested.length) {
    return {
      ok: true,
      offers: [],
      blockedReason: `全服 AI 俱乐部当前对该位置均已饱和、资金不足或超出最高收购封顶 ${maxCap.toLocaleString()}。未收到报价，可调整要价后立即重试，也可挂牌出租或使用「经纪人快速清仓」。`,
    }
  }

  // 多家有意向时触发克制的 3%–8% 竞价战
  const offers: TransferOffer[] = []
  game.transferOffers ??= []
  for (let idx = 0; idx < interested.length; idx++) {
    const { club, willingness, openingBid } = interested[idx]
    const biddingWarBump = interested.length > 1 ? 1 + Math.min(0.08, 0.03 + (interested.length - 1 - idx) * 0.025) : 1
    const finalBid = Math.min(maxCap, willingness, roundK(openingBid * biddingWarBump))
    const id = `offer-out-${season}-${round}-${club.id}-${player.id}-${now}`
    const offer: TransferOffer = {
      id,
      clubId: club.id,
      clubName: club.name,
      tier: club.tier,
      playerId: player.id,
      playerName: player.name,
      amount: finalBid,
      value: valuation.value,
      createdAt: now,
      expiresAt: now + OFFER_RESPONSE_MS,
      status: 'pending',
      counterRounds: 0,
      aiMaxWillingness: Math.min(maxCap, willingness),
      isOfferOut: true,
    }
    game.transferOffers.unshift(offer)
    offers.push(offer)
  }
  player.transferSettings.lastSuccessfulOfferOutAt = now
  return { ok: true, offers }
}

/** 对收件箱中的单份 AI 报价通知其他感兴趣俱乐部引发微型竞价（+3%–8%）。 */
export function offerOutAtExistingOffer(input: {
  game: GameState
  offerId: string
  clubs: SellClubRef[]
  now?: number
  season?: number
  round?: number
}): OfferOutResult {
  const { game, offerId, clubs, now = Date.now() } = input
  const offer = (game.transferOffers ?? []).find(item => item.id === offerId && item.status === 'pending')
  if (!offer) return { ok: false, error: '找不到该待处理报价', offers: [] }
  const player = game.roster.find(p => p.id === offer.playerId)
  if (!player) return { ok: false, error: '球员不在队中', offers: [] }
  const err = playerSellEligibilityError(game, player, now)
  if (err) return { ok: false, error: err, offers: [] }

  const season = input.season ?? (game.world?.seasonIndex ?? game.season.index)
  const round = input.round ?? settledLocalRecruitmentRound(game.season)
  const valuation = marketValuation(game, player)
  const flipAudit = antiFlipCapForPlayer(game, player, valuation.value)
  if (flipAudit.blockedReason) return { ok: false, error: flipAudit.blockedReason, offers: [] }
  const maxCap = Math.min(aiAcquisitionCapValue(player, valuation.value), flipAudit.maxAllowed)
  const targetBid = Math.min(maxCap, roundK(offer.amount * 1.05))
  const otherClubs = clubs.filter(c => c.id !== offer.clubId)
  const interested = findInterestedAIBuyers({
    game,
    player,
    clubs: otherClubs,
    askingPrice: targetBid,
    minAcceptable: offer.amount,
    maxCap,
    season,
    round,
    now,
  })
  if (!interested.length) {
    return { ok: true, offers: [], blockedReason: '暂未吸引到愿意高于当前报价竞争的其他俱乐部' }
  }
  const added: TransferOffer[] = []
  for (const { club, willingness } of interested.slice(0, 2)) {
    const amount = Math.min(maxCap, willingness, roundK(offer.amount * 1.06))
    if (amount <= offer.amount) continue
    const existing = game.transferOffers?.find(o => o.status === 'pending' && o.clubId === club.id && o.playerId === player.id)
    if (existing) continue
    const created: TransferOffer = {
      id: `bidwar-${season}-${round}-${club.id}-${player.id}-${now}`,
      clubId: club.id,
      clubName: club.name,
      tier: club.tier,
      playerId: player.id,
      playerName: player.name,
      amount,
      value: valuation.value,
      createdAt: now,
      expiresAt: now + OFFER_RESPONSE_MS,
      status: 'pending',
      counterRounds: 0,
      aiMaxWillingness: Math.min(maxCap, willingness),
      isOfferOut: true,
    }
    ;(game.transferOffers ??= []).unshift(created)
    added.push(created)
  }
  return { ok: true, offers: added }
}

/** 评估并结算玩家主动出售（含收件箱还价成交与 8% 团结机制税销毁）。 */
export function executePlayerSaleToAI(input: {
  game: GameState
  player: Player
  buyer: SellClubRef
  grossUpfront: number
  installmentsTotal?: number
  sellOnProfitPct?: number
  now: number
  season: number
  kind: 'offer' | 'listing'
  offerValue: number
  buyOptions?: AIBuyCheckOptions
}): { netReceived: number; taxBurned: number } {
  const { game, player, buyer, grossUpfront, now, season, kind, offerValue, buyOptions } = input
  const instTotal = Math.max(0, Math.round(input.installmentsTotal ?? 0))
  const totalGross = grossUpfront + instTotal
  const clause = player.contract?.releaseClause
  if (kind === 'offer' && clause && clause > 0 && grossUpfront >= clause) {
    recordReleaseClausePoaching(game, {
      opponentId: buyer.id, opponentName: buyer.name, seasonIndex: season,
      playerId: player.id, playerName: player.name,
      wasStarter: game.lineup.starters.some(slot => slot.playerId === player.id),
    })
  }

  archiveDepartingLegend(game, player, 'departed', now)
  creditFfpRecycledCap(game, player)
  const roster = game.roster.filter(item => item.id !== player.id)
  const repaired = repairLineup(roster, game.lineup)
  game.roster = roster
  endSatisfactionMembership(game, player.id)
  if (validateLineup(roster, repaired.lineup).valid) game.lineup = repaired.lineup
  if (game.notForSalePlayerIds) {
    const remaining = game.notForSalePlayerIds.filter(id => id !== player.id)
    if (remaining.length) game.notForSalePlayerIds = remaining
    else delete game.notForSalePlayerIds
  }
  if (game.offerCooldowns?.byPlayer) delete game.offerCooldowns.byPlayer[player.id]
  if (game.autoSubs && validateAutoSubPlan(game.roster, game.lineup, game.autoSubs).length) {
    game.autoSubs = sanitizeAutoSubPlan(game.roster, game.lineup, game.autoSubs)
  }

  // 若该球员当初买入时带二次转会分成条款，先核算利润分成给原俱乐部
  const ledger = ensureTransferLedger(game)
  const sellOnIdx = ledger.sellOnClauses.findIndex(c => c.playerId === player.id)
  if (sellOnIdx >= 0) {
    ledger.sellOnClauses.splice(sellOnIdx, 1)
  }

  // 所有卖给真实 AI 俱乐部的成交统一扣除 8% 联赛团结机制费与经纪人佣金（直接销毁退出循环）
  const { tax, net } = applySolidarityTax(grossUpfront)
  economyOf(game).balance += net
  creditTransferSale(game, net)
  if (net > 0) creditSeasonTransferSale(game, net)

  if (instTotal > 0) {
    const netPerSeason = Math.round((instTotal * 0.92) / 2)
    ledger.installmentsIn.push({
      id: `inst-in-${season}-${player.id}-${now}`,
      fromClubId: buyer.id,
      fromClubName: buyer.name,
      playerId: player.id,
      playerName: player.name,
      perSeason: netPerSeason,
      remainingSeasons: 2,
    })
  }
  if (input.sellOnProfitPct && input.sellOnProfitPct > 0) {
    ledger.sellOnClauses.push({
      playerId: player.id,
      beneficiaryClubId: 'player',
      beneficiaryClubName: game.clubName,
      baseFee: totalGross,
      profitPct: Math.min(0.25, input.sellOnProfitPct),
    })
  }

  const clean = untrainedPlayer(player)
  breakYouthLoyalty(clean)
  destroyPlayerCards(game, player)
  clean.contract = {
    clubId: buyer.id,
    wage: clean.contract?.wage ?? wageForPlayer(clean),
    expiresSeason: season + 3,
  }
  delete clean.unhappy
  delete clean.transferSettings
  delete clean.acquiredMeta

  buyer.team.players = [...buyer.team.players.filter(item => item.id !== clean.id), clean]
  registerAIStar(game.world, buyer.id, buyer.team, clean)
  refreshAILineup(buyer.team)
  recordAISigning(buyer.state, clean, grossUpfront)
  noteAIBuy(buyer.state, season, buyOptions ?? { round: game.season?.round ?? 1, day: aiBuyDayOf(now, game.world?.clockShift ?? game.season?.clockShift ?? 0) })
  recordTransfer(game, clean, buyer.name, totalGross, kind, game.clubName, now, offerValue)
  return { netReceived: net, taxBurned: tax }
}

export type CounterOfferOutcome = {
  ok: boolean
  error?: string
  status: 'accepted' | 'compromised' | 'withdrawn'
  offer?: TransferOffer
  netReceived?: number
  taxBurned?: number
}

/**
 * 收到 AI 报价后发起「多轮还价（Counter-Offer，最多 2 轮）」：
 * - 支持提高现金、附加 2 季分期、10%–25% 二次转会分成；
 * - 对照 AI 保密心理承受上限裁定（真球星 ≤1.20×，青训/随机人 ≤1.00×，严格防短炒）。
 */
export function counterIncomingOffer(input: {
  game: GameState
  offerId: string
  counter: StructuredOffer
  buyer: SellClubRef | undefined
  now?: number
  season?: number
  round?: number
}): CounterOfferOutcome {
  const { game, offerId, counter, buyer, now = Date.now() } = input
  const offer = (game.transferOffers ?? []).find(item => item.id === offerId)
  if (!offer || offer.status !== 'pending') {
    return { ok: false, error: '找不到可还价的待处理报价', status: 'withdrawn' }
  }
  if (offer.swapPlayer) {
    return { ok: false, error: '球员互换报价暂不支持现金还价，请直接选择接受或拒绝', status: 'compromised', offer }
  }
  const rounds = offer.counterRounds ?? 0
  if (rounds >= 2) {
    return { ok: false, error: '这份报价已达到最多 2 轮还价次数', status: 'withdrawn', offer }
  }
  if (!buyer) {
    return { ok: false, error: '对方俱乐部不存在', status: 'withdrawn', offer }
  }
  const player = game.roster.find(p => p.id === offer.playerId)
  if (!player) return { ok: false, error: '球员已不在队中', status: 'withdrawn', offer }
  const sellErr = playerSellEligibilityError(game, player, now)
  if (sellErr) return { ok: false, error: sellErr, status: 'withdrawn', offer }

  const valuation = marketValuation(game, player)
  const flipAudit = antiFlipCapForPlayer(game, player, valuation.value)
  if (flipAudit.blockedReason) return { ok: false, error: flipAudit.blockedReason, status: 'withdrawn', offer }

  const maxCap = Math.min(aiAcquisitionCapValue(player, valuation.value), flipAudit.maxAllowed)
  const season = input.season ?? (game.world?.seasonIndex ?? game.season.index)
  const round = input.round ?? settledLocalRecruitmentRound(game.season)
  const upfront = Math.max(0, Math.round(counter.upfront || 0))
  const instTotal = Math.max(0, Math.round(counter.installments?.total ?? 0))
  const sellPct = Math.max(0, Math.min(0.25, counter.sellOnProfitPct ?? 0))
  const sellCredit = Math.round(valuation.baseValue * sellPct * ((player.age ?? 24) <= 24 ? 0.65 : 0.30))
  const effectiveDemand = upfront + Math.round(instTotal * 0.88) + sellCredit

  const defaultMax = Math.min(maxCap, roundK(offer.amount * 1.12))
  const aiMax = Math.min(maxCap, Math.max(offer.amount, offer.aiMaxWillingness ?? defaultMax))
  offer.counterRounds = rounds + 1

  const ownTier = game.season?.tier ?? game.world?.clubs.find(club => club.id === 'player')?.tier
  if (effectiveDemand <= aiMax && upfront + instTotal <= (offer.aiFeeLimit ?? Infinity)) {
    const finalGross = upfront + instTotal
    if (upfront < Math.floor(finalGross * 0.5)) {
      return { ok: false, error: '首付不能低于现金总价的 50%', status: 'compromised', offer }
    }
    if (buyer.state.economy.balance < upfront) {
      return { ok: false, error: `${buyer.name} 可用现金不足首付金额`, status: 'withdrawn', offer }
    }
    applySatisfactionReleaseEvent(game, player.id, {
      kind: 'transfer-completed',
      offer: releaseOfferEvidence(game, { ...offer, amount: finalGross, structured: counter }, isHigherTierBuyer(ownTier, offer.tier)),
    })
    const { netReceived, taxBurned } = executePlayerSaleToAI({
      game,
      player,
      buyer,
      grossUpfront: upfront,
      installmentsTotal: instTotal,
      sellOnProfitPct: sellPct,
      now,
      season,
      kind: 'offer',
      offerValue: valuation.value,
    })
    offer.amount = finalGross
    offer.structured = counter
    offer.status = 'accepted'
    offer.resolvedAt = now
    offer.note = `经还价后成交（扣 8% 团结税 ${taxBurned.toLocaleString()}，实收 ${netReceived.toLocaleString()}）`
    for (const other of (game.transferOffers ?? []).filter(o => o.status === 'pending' && o.playerId === player.id)) {
      other.status = 'withdrawn'
      other.resolvedAt = now
      other.note = '球员已经转走'
    }
    return { ok: true, status: 'accepted', offer, netReceived, taxBurned }
  }

  if (effectiveDemand <= Math.round(aiMax * 1.15) && offer.counterRounds < 2) {
    offer.amount = aiMax
    offer.aiMaxWillingness = aiMax
    offer.note = `${buyer.name} 折中还盘至 ${aiMax.toLocaleString()}：这是我们的最终心理上限`
    return { ok: true, status: 'compromised', offer }
  }

  applySatisfactionReleaseEvent(game, player.id, {
    kind: 'manager-rejected',
    offer: releaseOfferEvidence(game, offer, isHigherTierBuyer(ownTier, offer.tier)),
  })
  offer.status = 'withdrawn'
  offer.resolvedAt = now
  offer.note = `还价超出 ${buyer.name} 预算上限（${aiMax.toLocaleString()}），对方撤回报价`
  return { ok: true, status: 'withdrawn', offer }
}

/** 解决「高价拒绝办公室对话」：加薪续约 / 设定心理标价承诺（零精力惩罚） / 强硬拒绝。 */
export function resolveOfferOfficeDialog(
  game: GameState,
  choice: 'renew' | 'set-asking' | 'hard-reject',
  askingPrice?: number,
  now = Date.now(),
  onUnhappy?: (player: Player, reason: string, at: number) => void,
): { ok: boolean; error?: string; message: string; unhappy?: boolean } {
  const dialog = game.offerOfficeDialog
  if (!dialog) return { ok: false, error: '当前没有待处理的球员对话', message: '' }
  const player = game.roster.find(p => p.id === dialog.playerId)
  if (!player) {
    delete game.offerOfficeDialog
    return { ok: true, message: '球员已不在队中。', unhappy: false }
  }
  const askCap = Math.max(maxReleaseAskingPrice(game, player), Math.round(dialog.amount * 1.5))
  if (choice === 'set-asking' && askingPrice !== undefined) {
    if (!Number.isFinite(askingPrice) || Math.round(askingPrice) <= 0 || Math.round(askingPrice) > askCap) {
      return { ok: false, error: `心理标价需在 1 至 ${askCap.toLocaleString()} 之间`, message: '' }
    }
  }
  let renewalTerms: { minWage: number; minYears: number } | undefined
  if (choice === 'renew') {
    renewalTerms = renewalTermsForPlayer(game, player)
    if (!renewalTerms) {
      const preview = previewContractRenewal(game, player, undefined, { allowTransferRequest: true })
      return { ok: false, error: preview.reason ?? '该球员当前合同已签满或无法续约，请选择承诺心理标价或强硬拒绝', message: '' }
    }
  }
  delete game.offerOfficeDialog
  ensureSatisfaction(game)
  const offer = (game.transferOffers ?? []).find(item => item.id === dialog.offerId)
  noteSatisfactionBlockedOffer(game, player.id, offer ?? {
    id: dialog.offerId,
    amount: dialog.amount,
    value: dialog.value,
    clubId: `office:${dialog.offerId}`,
    clubName: dialog.clubName,
    tier: dialog.tier,
  })
  const concern = activeBlockedTransferConcern(game, player.id)

  if (choice === 'set-asking') {
    const price = Math.min(askCap, Math.max(dialog.amount, Math.round(askingPrice ?? dialog.suggestedAsking)))
    setPlayerTransferStatus(game, player.id, playerTransferStatusOf(game, player), { askingPrice: price })
    if (concern) createReleasePromiseForConcern(game, player.id, concern.id, price)
    delete player.unhappy
    return { ok: true, message: `已向 ${player.name} 承诺心理标价 ${price.toLocaleString()}：合格报价出现时按承诺放行，期间不再叠加旧精力惩罚。`, unhappy: false }
  }
  if (choice === 'hard-reject') {
    // Legacy short-term energy penalty remains until its expiry; the satisfaction concern is
    // recorded without a second immediate deduction to avoid punishing the same rejection twice.
    ;(onUnhappy ?? makeUnhappy)(player, `强硬拒绝 ${dialog.clubName} ${dialog.amount.toLocaleString()} 报价`, now)
    return { ok: true, message: `已强硬拒绝报价，${player.name} 短暂不满（4 小时精力恢复减速），并保留这次沟通诉求。`, unhappy: true }
  }
  // 'renew'：前端跳转到合同续约；只有实际签字后满意度才结算。
  if (concern && renewalTerms) {
    createRenewalPromiseFor(game, player.id, concern.id, renewalTerms.minWage, renewalTerms.minYears)
    concern.status = 'discussing'
  }
  delete player.unhappy
  return { ok: true, message: `${player.name} 愿意留下续约，请在「俱乐部 → 合同与工资」完成加薪签字；点击入口本身不算兑现承诺。`, unhappy: false }
}
