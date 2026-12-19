import { bestMarketValue, joinRoster, transferWindowOpen } from './market.ts'
import { basePlayerMarketValue } from './pricing.ts'
import { checkTransferBudget, checkWageCapForSigning, creditTransferSale, spendTransferFunds } from './board.ts'
import { closeFinishedTraining, destroyPlayerCards, untrainedPlayer } from './cards.ts'
import { economyOf } from './economy.ts'
import { sanitizeAutoSubPlan } from './match/management.ts'
import { endSatisfactionMembership } from './satisfaction-game.ts'
import { MIN_SQUAD, repairLineup, validateLineup } from './squad.ts'
import { isTsubasaPlayer } from './data/tsubasa-specials.ts'
import { isRetiringThisSeason, retiringLockReason } from './retirement.ts'
import { FFP_START_SEASON, breakYouthLoyalty, creditFfpRecycledCap, ffpTransferRestrictionError } from './ffp.ts'
import { recordTransfer } from './transfer-news.ts'
import { antiFlipCapForPlayer, applySolidarityTax, computeBuyerTransferTax, creditSeasonTransferSale, recordSeasonTransferSpend, requiredFreeSigningFee, seasonTransferSpendOf } from './transfer-rules.ts'
import { isYouthTrainee, youthTransferBlocked } from './youth.ts'
import type { GameState, MarketReport, Player } from './types.ts'

/**
 * S5 联机自由球员市场：
 * - 自由球星采用 60 分钟限时竞拍（最后 10 分钟顺延 10 分钟），取消 2% 跟价手续费并支持代理最高价自动跟价；
 * - 普通自由球员可在无进行中竞拍时按身价底价即时直签入队。
 */
export const AUCTION_DURATION_MS = 60 * 60_000
export const AUCTION_EXTEND_MS = 10 * 60_000
/** 玩家俱乐部市场挂牌：无人出价默认展示 24 小时；首次有人出价后收窄至 2 小时成交（最后 10 分钟加价顺延 10 分钟）。 */
export const PLAYER_LISTING_DURATION_MS = 24 * 60 * 60_000
export const PLAYER_LISTING_BID_COUNTDOWN_MS = 2 * 60 * 60_000
/** 玩家俱乐部挂牌满 12 小时仍无人出价时，触发神秘球队按原价 90% 发起保底报价。 */
export const PLAYER_LISTING_MYSTERY_OFFER_DELAY_MS = 12 * 60 * 60_000
export const PLAYER_LISTING_MYSTERY_OFFER_RATIO = 0.90
export const MYSTERY_CLUB_NAME = '神秘球队'
/** 宽松护栏：挂牌起拍价须落在当前身价的 80%–150%，竞拍不设上限。 */
export const PLAYER_LISTING_MIN_RATIO = 0.80
export const PLAYER_LISTING_MAX_RATIO = 1.50
/** 通过全服市场买入球员后，48 小时内不可再次挂牌。 */
export const PLAYER_LISTING_BUY_LOCK_MS = 48 * 60 * 60_000
/** S5 起取消 2% 沉没跟价手续费。 */
export const AUCTION_RAISE_FEE_RATE = 0
export const AUCTION_RAISE_FEE_MIN = 0
/** 每次至少加价 5%。 */
export const AUCTION_MIN_RAISE = 0.05
const LOG_SIZE = 30
/** 电脑球队的出价用这个前缀标记，结算时走 AI 那条路。 */
export const AI_BID_PREFIX = 'ai:'
export const isAIBid = (accountId: string): boolean => accountId.startsWith(AI_BID_PREFIX)
export const aiClubIdOf = (accountId: string): string | null => (isAIBid(accountId) ? accountId.slice(AI_BID_PREFIX.length) : null)
/** 同一支电脑球队对同一个人最多抬几次；S5 起按余额分级放宽（4/6/8 口）以防豪门在多人竞拍时过早出局，同时避免无限抬价。 */
export const AI_MAX_BIDS = 2

export function aiMaxBidsForSeason(seasonIndex?: number, balance = 0): number {
  if ((seasonIndex ?? 1) < FFP_START_SEASON) return AI_MAX_BIDS
  if (balance >= 80_000_000) return 8
  if (balance >= 25_000_000) return 6
  return 4
}

export type AuctionBid = { accountId: string; club: string; amount: number; at: number; maxBid?: number }

export type ClubListingMeta = {
  sellerAccountId: string
  sellerClubName: string
  askingPrice: number
  /** 挂牌展示快照（原始属性、不带培养卡），供全服玩家与 AI 浏览估值。 */
  player: Player
  /** 卖家拒绝神秘球队 9 折保底报价的时间戳（拒绝后继续挂牌，不再重复弹出）。 */
  mysteryOfferDeclinedAt?: number
}

export type Auction = {
  playerId: string
  playerName: string
  startedAt: number
  endsAt: number
  /** 按时间顺序，最后一个是当前最高价。俱乐部挂牌在首次出价前为空数组。 */
  bids: AuctionBid[]
  /** 玩家俱乐部挂牌专属元数据（省略则为自由球星竞拍）。 */
  listing?: ClubListingMeta
}

export type AuctionResult = MarketReport

export type FreeMarket = {
  pool: Player[]
  auctions: Auction[]
  log: AuctionResult[]
  /** 球员池每变一次加一，客户端看到变了才重新拉名单。 */
  version: number
}

export type BidResult = { ok: true; auction: Auction; outbid: string | null; /** 这口价交的跟价手续费（S5 起为 0）。 */ fee: number; proxyAutoOutbid?: boolean } | { ok: false; error: string }

const fail = (error: string): BidResult => ({ ok: false, error })

export const leadingBid = (auction: Auction): AuctionBid => auction.bids[auction.bids.length - 1]

/** S5 起取消跟价沉没手续费，固定返回 0。 */
export function auctionRaiseFee(_amount: number): number {
  return 0
}

/** 跟价：记下这口价；俱乐部挂牌首次出价后倒计时收窄至 2 小时，后续在最后 10 分钟以内跟价顺延至 10 分钟。 */
function raise(auction: Auction, bid: AuctionBid): void {
  const isFirstListingBid = Boolean(auction.listing) && auction.bids.length === 0
  auction.bids.push(bid)
  if (isFirstListingBid) {
    auction.endsAt = Math.min(auction.endsAt, bid.at + PLAYER_LISTING_BID_COUNTDOWN_MS)
  } else {
    auction.endsAt = Math.max(auction.endsAt, bid.at + AUCTION_EXTEND_MS)
  }
}

function applyBidWithProxyDefense(
  auction: Auction,
  bid: AuctionBid,
  player: Player,
  now: number,
): boolean {
  if (auction.bids.length === 0) {
    raise(auction, bid)
    return false
  }
  const prevLeader = leadingBid(auction)
  raise(auction, bid)
  if (prevLeader.maxBid && prevLeader.maxBid >= bid.amount && prevLeader.accountId !== bid.accountId) {
    const floor = auction.listing?.askingPrice ?? basePlayerMarketValue(player)
    const minRaise = Math.max(bid.amount + 1, Math.ceil(bid.amount * (1 + AUCTION_MIN_RAISE)), floor)
    const defenseAmount = Math.min(prevLeader.maxBid, minRaise)
    if (defenseAmount > bid.amount) {
      raise(auction, {
        accountId: prevLeader.accountId,
        club: prevLeader.club,
        amount: defenseAmount,
        at: now,
        maxBid: prevLeader.maxBid,
      })
      return true
    }
  }
  return false
}

/** 已知原始估值时直接计算最低出价，避免热路径重复跑全属性估值。 */
export function minimumBidFromValue(value: number, auction?: Auction | null): number {
  const floor = auction?.listing ? auction.listing.askingPrice : value
  if (!floor || !auction?.bids.length) return floor
  const current = leadingBid(auction).amount
  return Math.max(floor, Math.ceil(current * (1 + AUCTION_MIN_RAISE)), current + 1)
}

/** 玩家俱乐部挂牌起拍价合法区间（宽松护栏：80%–150% 身价，取整到千位）。 */
export function playerListingPriceRange(game: GameState, player: Player): { value: number; min: number; max: number } {
  const value = bestMarketValue(game, player)
  const roundK = (v: number) => Math.max(1_000, Math.round(v / 1_000) * 1_000)
  return {
    value,
    min: roundK(value * PLAYER_LISTING_MIN_RATIO),
    max: roundK(value * PLAYER_LISTING_MAX_RATIO),
  }
}

/** 计算球员通过市场买入后的 48 小时挂牌冷却剩余毫秒数（0 表示已解锁）。 */
export function marketListingLockRemaining(player: Pick<Player, 'acquiredMeta'>, now = Date.now()): number {
  const until = player.acquiredMeta?.marketListedLockUntil ?? 0
  return until > now ? until - now : 0
}

/** 玩家将本队球员挂牌到全服市场（默认 24 小时，全服玩家与 AI 均可竞拍，有人出价后 2 小时成交）。 */
export function createPlayerListing(
  market: FreeMarket,
  game: GameState,
  sellerAccountId: string,
  playerId: string,
  askingPriceRaw?: number,
  now = Date.now(),
): { ok: true; auction: Auction } | { ok: false; error: string } {
  if (game.activeMatch && !game.activeMatch.context.isLeague) return { ok: false, error: '比赛进行中不能挂牌' }
  if (!transferWindowOpen(game)) return { ok: false, error: '转会窗口已关闭' }
  if (game.season.finished) return { ok: false, error: '赛季已结束，无法挂牌' }
  const player = game.roster.find((item) => item.id === playerId)
  if (!player) return { ok: false, error: '球员不在你的阵容中' }
  if (player.loan) return { ok: false, error: '租入球员不可挂牌出售' }
  if (isYouthTrainee(player) || youthTransferBlocked(player)) return { ok: false, error: '在营青年或提拔未满一周的青训球员不能挂牌' }
  if (isTsubasaPlayer(player)) return { ok: false, error: '联动球员不允许出售' }
  if (isRetiringThisSeason(game, player)) return { ok: false, error: retiringLockReason(player) }
  const session = game.training?.[playerId]
  if (session && !session.completed) return { ok: false, error: '该球员正在培养中，无法挂牌' }
  if (game.market?.listings.some((item) => item.player.id === playerId)) return { ok: false, error: '该球员已在 9 折速卖队列中' }
  if (market.auctions.some((item) => item.playerId === playerId)) return { ok: false, error: '该球员已经在全服市场挂牌或竞拍中' }
  const lockLeft = marketListingLockRemaining(player, now)
  if (lockLeft > 0) {
    const hours = Math.ceil(lockLeft / 3_600_000)
    return { ok: false, error: `市场买入未满 48 小时，还需约 ${hours} 小时才可再次挂牌` }
  }
  const { value, min, max } = playerListingPriceRange(game, player)
  if (!(value > 0)) return { ok: false, error: '球员身价无效' }
  const flipAudit = antiFlipCapForPlayer(game, player, value)
  if (player.acquiredMeta?.bosman && flipAudit.blockedReason) {
    return { ok: false, error: flipAudit.blockedReason }
  }
  const askingPrice = askingPriceRaw !== undefined && Number.isFinite(askingPriceRaw) && askingPriceRaw > 0
    ? Math.round(askingPriceRaw)
    : value
  if (!Number.isSafeInteger(askingPrice) || askingPrice < min || askingPrice > max) {
    return { ok: false, error: `挂牌起拍价须在身价的 80%–150% 之间（${min.toLocaleString()} – ${max.toLocaleString()}）` }
  }
  const remaining = game.roster.filter((item) => item.id !== playerId)
  if (remaining.length < MIN_SQUAD) return { ok: false, error: `阵容必须保留至少 ${MIN_SQUAD} 人` }
  const repaired = repairLineup(remaining, game.lineup)
  if (!validateLineup(remaining, repaired.lineup).valid) return { ok: false, error: '售出后无法组成合法首发阵容' }

  const snapshot = untrainedPlayer(player)
  delete snapshot.equippedCardId
  snapshot.contract = undefined
  const auction: Auction = {
    playerId: player.id,
    playerName: player.name,
    startedAt: now,
    endsAt: now + PLAYER_LISTING_DURATION_MS,
    bids: [],
    listing: {
      sellerAccountId,
      sellerClubName: game.clubName,
      askingPrice,
      player: snapshot,
    },
  }
  market.auctions.push(auction)
  market.version += 1
  return { ok: true, auction }
}

/** 撤回尚未有人出价的俱乐部挂牌。 */
export function cancelPlayerListing(
  market: FreeMarket,
  sellerAccountId: string,
  playerId: string,
): { ok: true } | { ok: false; error: string } {
  const index = market.auctions.findIndex((item) => item.playerId === playerId && item.listing?.sellerAccountId === sellerAccountId)
  if (index < 0) return { ok: false, error: '未找到该球员的市场挂牌' }
  if (market.auctions[index].bids.length > 0) return { ok: false, error: '已有买家出价，挂牌已进入 2 小时成交倒计时，不可撤回' }
  market.auctions.splice(index, 1)
  market.version += 1
  return { ok: true }
}

export type MysteryListingOffer = {
  clubName: string
  amount: number
  net: number
  tax: number
  availableAt: number
}

/**
 * 玩家俱乐部挂牌满 12 小时且尚无人出价时，返回神秘球队按原价 90% 给出的保底报价；
 * 已被出价、已到期、未满 12 小时或卖家已拒绝时返回 null。
 */
export function mysteryOfferForListing(auction: Auction, now = Date.now()): MysteryListingOffer | null {
  const listing = auction.listing
  if (!listing) return null
  if (auction.bids.length > 0) return null
  if (listing.mysteryOfferDeclinedAt) return null
  const availableAt = auction.startedAt + PLAYER_LISTING_MYSTERY_OFFER_DELAY_MS
  if (now < availableAt || now >= auction.endsAt) return null
  const baseVal = basePlayerMarketValue(listing.player)
  if (!(baseVal > 0)) return null
  const amount = Math.max(1_000, Math.round((baseVal * PLAYER_LISTING_MYSTERY_OFFER_RATIO) / 1_000) * 1_000)
  const { net, tax } = applySolidarityTax(amount)
  return { clubName: MYSTERY_CLUB_NAME, amount, net, tax, availableAt }
}

export type MysteryOfferReplyResult =
  | { ok: true; accepted: false; playerId: string; playerName: string }
  | { ok: true; accepted: true; playerId: string; playerName: string; amount: number; net: number; tax: number; clubName: string }
  | { ok: false; error: string }

/**
 * 卖家处理挂牌满 12 小时后收到的神秘球队 9 折报价：
 * - accept=true：立即以原价 90% 成交（扣 8% 团结税），球员离队并放回全服自由市场，挂牌结束；
 * - accept=false：拒绝该报价，挂牌继续保留在全服市场中等待其他买家或到期。
 */
export function respondMysteryOffer(
  market: FreeMarket,
  sellerGame: GameState,
  sellerAccountId: string,
  playerId: string,
  accept: boolean,
  now = Date.now(),
): MysteryOfferReplyResult {
  const index = market.auctions.findIndex((item) => item.playerId === playerId && item.listing?.sellerAccountId === sellerAccountId)
  if (index < 0) return { ok: false, error: '未找到该球员的市场挂牌' }
  const auction = market.auctions[index]
  const listing = auction.listing!
  if (auction.bids.length > 0) return { ok: false, error: '已有其他球队出价，挂牌已进入 2 小时竞拍倒计时' }
  if (now >= auction.endsAt) return { ok: false, error: '该挂牌已到期' }
  const offer = mysteryOfferForListing(auction, now)
  if (!offer) {
    if (listing.mysteryOfferDeclinedAt) return { ok: false, error: '你已拒绝过本次神秘球队报价' }
    const hoursLeft = Math.max(1, Math.ceil((auction.startedAt + PLAYER_LISTING_MYSTERY_OFFER_DELAY_MS - now) / 3_600_000))
    return { ok: false, error: `挂牌满 12 小时无人出价才会收到神秘球队报价（还需约 ${hoursLeft} 小时）` }
  }

  if (!accept) {
    listing.mysteryOfferDeclinedAt = now
    market.version += 1
    return { ok: true, accepted: false, playerId: auction.playerId, playerName: auction.playerName }
  }

  if (sellerGame.activeMatch && !sellerGame.activeMatch.context.isLeague) return { ok: false, error: '比赛进行中不能卖出球员' }
  const sellerPlayer = sellerGame.roster.find((p) => p.id === playerId)
  if (!sellerPlayer) return { ok: false, error: '球员已不在你的阵容中' }
  const session = sellerGame.training?.[playerId]
  if (session && !session.completed) return { ok: false, error: '该球员正在培养中，无法卖出' }
  const remaining = sellerGame.roster.filter((p) => p.id !== playerId)
  if (remaining.length < MIN_SQUAD) return { ok: false, error: `阵容必须保留至少 ${MIN_SQUAD} 人` }
  const repaired = repairLineup(remaining, sellerGame.lineup)
  if (!validateLineup(remaining, repaired.lineup).valid) return { ok: false, error: '售出后无法组成合法首发阵容' }

  market.auctions.splice(index, 1)
  sellerGame.roster = remaining
  sellerGame.lineup = repaired.lineup
  if (sellerGame.autoSubs) sellerGame.autoSubs = sanitizeAutoSubPlan(sellerGame.roster, sellerGame.lineup, sellerGame.autoSubs)
  endSatisfactionMembership(sellerGame, sellerPlayer.id)
  closeFinishedTraining(sellerGame, sellerPlayer.id)
  creditFfpRecycledCap(sellerGame, sellerPlayer)
  const sellerEco = economyOf(sellerGame)
  sellerEco.balance += offer.net
  creditTransferSale(sellerGame, offer.net)
  const freshPlayer = untrainedPlayer(sellerPlayer)
  breakYouthLoyalty(freshPlayer)
  freshPlayer.contract = undefined
  delete freshPlayer.valuationSince
  delete freshPlayer.equippedCardId
  freshPlayer.releasedToMarket = true
  destroyPlayerCards(sellerGame, sellerPlayer)
  recordTransfer(sellerGame, freshPlayer, offer.clubName, offer.amount, 'club', sellerGame.clubName, now)

  if (!isTsubasaPlayer(freshPlayer) && !market.pool.some((item) => item.id === freshPlayer.id)) {
    market.pool.push(freshPlayer)
  }
  const deal: AuctionResult = {
    playerId: auction.playerId,
    playerName: auction.playerName,
    club: offer.clubName,
    seller: sellerGame.clubName,
    amount: offer.amount,
    at: now,
    kind: 'club',
    age: freshPlayer.age,
    bidders: 1,
  }
  market.log = [deal, ...market.log].slice(0, LOG_SIZE)
  market.version += 1
  return {
    ok: true,
    accepted: true,
    playerId: auction.playerId,
    playerName: auction.playerName,
    amount: offer.amount,
    net: offer.net,
    tax: offer.tax,
    clubName: offer.clubName,
  }
}

/** 开拍按原始属性估值；已有出价时至少加 5% 且至少多 1。 */
export function minimumBid(player: Player, auction?: Auction | null): number {
  return minimumBidFromValue(basePlayerMarketValue(player), auction)
}

// Stamp duty is per player, but all leading bids share one seasonal allowance.
export function auctionReservation(game: GameState | undefined, auctions: Auction[], accountId: string, except?: string) {
  let spentAfter = game ? seasonTransferSpendOf(game) : 0
  let totalCost = 0
  for (const auction of auctions) {
    if (auction.playerId === except || !auction.bids.length) continue
    const lead = leadingBid(auction)
    if (lead.accountId !== accountId) continue
    const amount = Math.max(lead.amount, lead.maxBid ?? 0)
    const tax = computeBuyerTransferTax({ amount, tier: game?.season.tier, spentBefore: spentAfter })
    totalCost += tax.totalCost
    spentAfter = tax.spentAfter
  }
  return { totalCost, spentAfter }
}

export function committedFunds(auctions: Auction[], accountId: string, except?: string, game?: GameState): number {
  return auctionReservation(game, auctions, accountId, except).totalCost
}

export function bidFunding(game: GameState, auctions: Auction[], accountId: string, playerId: string, amount: number) {
  // Raising a proxy replaces its old commitment rather than adding a second one.
  const reserved = auctionReservation(game, auctions, accountId, playerId)
  const tax = computeBuyerTransferTax({ amount, tier: game.season.tier, spentBefore: reserved.spentAfter })
  return { committed: reserved.totalCost, cost: tax.totalCost }
}

function checkBidFunding(game: GameState, auctions: Auction[], accountId: string, playerId: string, amount: number) {
  const { cost, committed } = bidFunding(game, auctions, accountId, playerId, amount)
  return checkTransferBudget(game, cost, committed)
}

function winningBidCost(game: GameState, amount: number): number {
  return computeBuyerTransferTax({ amount, tier: game.season.tier, spentBefore: seasonTransferSpendOf(game) }).totalCost
}

function canSettleBid(game: GameState, auctions: Auction[], auction: Auction, bid: AuctionBid): boolean {
  // An outbid player released this reservation and may have committed it elsewhere.
  if (leadingBid(auction).accountId !== bid.accountId) {
    return checkBidFunding(game, auctions, bid.accountId, auction.playerId, bid.amount).ok
  }
  return checkTransferBudget(game, winningBidCost(game, bid.amount)).ok
}

function payWinningBid(game: GameState, amount: number): void {
  spendTransferFunds(game, winningBidCost(game, amount))
  recordSeasonTransferSpend(game, amount)
}

const leadingCount = (auctions: Auction[], accountId: string, except?: string) =>
  auctions.filter((auction) => auction.playerId !== except && auction.bids.length > 0 && leadingBid(auction).accountId === accountId).length

/** 电脑球队出价：没有账号，只有俱乐部和钱，规则和玩家一样（必须够最低价、不能自己压自己）；同时支持自由市场与玩家挂牌。 */
export function placeAIBid(market: FreeMarket, club: { id: string; name: string }, playerId: string, amount: number, now: number, seasonIndex?: number, balance = 0): BidResult {
  const accountId = `${AI_BID_PREFIX}${club.id}`
  const auction = market.auctions.find((item) => item.playerId === playerId)
  const player = market.pool.find((item) => item.id === playerId) ?? auction?.listing?.player
  if (!player) return fail('这名球员已经不在市场了')
  if (seasonIndex !== undefined ? isRetiringThisSeason(seasonIndex, player) : player.retiringSeason !== undefined) {
    return fail(retiringLockReason(player))
  }
  if (!Number.isSafeInteger(amount) || amount <= 0) return fail('出价必须是正整数')
  if (auction && auction.bids.length > 0 && leadingBid(auction).accountId === accountId) return fail('已经是最高出价')
  const maxBids = aiMaxBidsForSeason(seasonIndex, balance)
  if (auction && auction.bids.filter((bid) => bid.accountId === accountId).length >= maxBids) return fail('这支球队已经放弃这名球员')
  const minimum = minimumBid(player, auction)
  if (minimum <= 0) return fail('球员估值无效')
  if (amount < minimum) return fail(`出价至少 ${minimum.toLocaleString()}`)
  const bid: AuctionBid = { accountId, club: club.name, amount, at: now }
  if (!auction) {
    const created: Auction = { playerId, playerName: player.name, startedAt: now, endsAt: now + AUCTION_DURATION_MS, bids: [bid] }
    market.auctions.push(created)
    return { ok: true, auction: created, outbid: null, fee: 0 }
  }
  const outbid = auction.bids.length > 0 ? leadingBid(auction).accountId : null
  const proxyAutoOutbid = applyBidWithProxyDefense(auction, bid, player, now)
  // 手续费由调用方从电脑球队的账上扣（这里没有它的经济数据）。
  return { ok: true, auction, outbid: proxyAutoOutbid ? null : outbid, fee: auctionRaiseFee(amount), ...(proxyAutoOutbid ? { proxyAutoOutbid } : {}) }
}

export function placeBid(market: FreeMarket, game: GameState, accountId: string, playerId: string, amount: number, now: number): BidResult {
  const auction = market.auctions.find((item) => item.playerId === playerId)
  const player = market.pool.find((item) => item.id === playerId) ?? auction?.listing?.player
  if (!player) return fail('这名球员已经不在市场了')
  if (auction?.listing?.sellerAccountId === accountId) return fail('不能对自己的挂牌球员出价')
  if (isRetiringThisSeason(game, player)) return fail(retiringLockReason(player))
  if (!Number.isSafeInteger(amount) || amount <= 0) return fail('出价必须是正整数')
  if (!transferWindowOpen(game)) return fail('转会窗口已关闭')
  const ffpErr = ffpTransferRestrictionError(game, { incoming: player })
  if (ffpErr) return fail(ffpErr)
  if (game.roster.some((item) => item.id === playerId)) return fail('他已经在你的阵容里')
  if (auction && auction.bids.length > 0 && leadingBid(auction).accountId === accountId) return fail('你已经是最高出价')
  const minimum = minimumBid(player, auction)
  if (minimum <= 0) return fail('球员估值无效')
  if (amount < minimum) return fail(`出价至少 ${minimum.toLocaleString()}`)
  const wageCheck = checkWageCapForSigning(game, player)
  if (!wageCheck.ok) return fail(wageCheck.error)
  const budgetCheck = checkBidFunding(game, market.auctions, accountId, playerId, amount)
  if (!budgetCheck.ok) return fail(budgetCheck.error)
  const bid: AuctionBid = { accountId, club: game.clubName, amount, at: now }
  if (!auction) {
    const created: Auction = { playerId, playerName: player.name, startedAt: now, endsAt: now + AUCTION_DURATION_MS, bids: [bid] }
    market.auctions.push(created)
    return { ok: true, auction: created, outbid: null, fee: 0 }
  }
  const prevLeader = auction.bids.length > 0 ? leadingBid(auction) : null
  const proxyAutoOutbid = applyBidWithProxyDefense(auction, bid, player, now)
  if (proxyAutoOutbid) {
    return { ok: true, auction, outbid: null, fee: 0, proxyAutoOutbid: true }
  }
  return { ok: true, auction, outbid: prevLeader ? prevLeader.accountId : null, fee: 0 }
}

/** 代理最高价自动跟价竞拍：开拍或加价时提交心理上限 maxBid，系统只按最小增幅自动领跑至上限。 */
export function placeProxyBid(market: FreeMarket, game: GameState, accountId: string, playerId: string, maxBid: number, now: number): BidResult {
  const auction = market.auctions.find((item) => item.playerId === playerId)
  const player = market.pool.find((item) => item.id === playerId) ?? auction?.listing?.player
  if (!player) return fail('这名球员已经不在市场了')
  if (auction?.listing?.sellerAccountId === accountId) return fail('不能对自己的挂牌球员出价')
  if (isRetiringThisSeason(game, player)) return fail(retiringLockReason(player))
  if (!Number.isSafeInteger(maxBid) || maxBid <= 0) return fail('心理上限出价必须是正整数')
  if (!transferWindowOpen(game)) return fail('转会窗口已关闭')
  const ffpErr = ffpTransferRestrictionError(game, { incoming: player })
  if (ffpErr) return fail(ffpErr)
  if (game.roster.some((item) => item.id === playerId)) return fail('他已经在你的阵容里')
  const minimum = minimumBid(player, auction)
  if (minimum <= 0) return fail('球员估值无效')
  const wageCheck = checkWageCapForSigning(game, player)
  if (!wageCheck.ok) return fail(wageCheck.error)
  const budgetCheck = checkBidFunding(game, market.auctions, accountId, playerId, maxBid)
  if (!budgetCheck.ok) return fail(budgetCheck.error)

  if (!auction) {
    if (maxBid < minimum) return fail(`出价至少 ${minimum.toLocaleString()}`)
    const bid: AuctionBid = { accountId, club: game.clubName, amount: minimum, at: now, maxBid }
    const created: Auction = { playerId, playerName: player.name, startedAt: now, endsAt: now + AUCTION_DURATION_MS, bids: [bid] }
    market.auctions.push(created)
    return { ok: true, auction: created, outbid: null, fee: 0 }
  }
  if (auction.bids.length === 0) {
    if (maxBid < minimum) return fail(`出价至少 ${minimum.toLocaleString()}`)
    raise(auction, { accountId, club: game.clubName, amount: minimum, at: now, maxBid })
    return { ok: true, auction, outbid: null, fee: 0 }
  }

  const prevLeader = leadingBid(auction)
  if (prevLeader.accountId === accountId) {
    if (maxBid <= (prevLeader.maxBid ?? prevLeader.amount)) return fail('你已经是最高出价，新上限须高于当前封顶')
    prevLeader.maxBid = maxBid
    return { ok: true, auction, outbid: null, fee: 0 }
  }
  if (maxBid < minimum) return fail(`出价至少 ${minimum.toLocaleString()}`)

  const leaderMax = prevLeader.maxBid ?? prevLeader.amount
  if (maxBid > leaderMax) {
    const winAmount = Math.max(minimum, Math.min(maxBid, Math.max(Math.ceil(leaderMax * (1 + AUCTION_MIN_RAISE)), leaderMax + 1)))
    raise(auction, { accountId, club: game.clubName, amount: winAmount, at: now, maxBid })
    return { ok: true, auction, outbid: prevLeader.accountId, fee: 0 }
  }
  raise(auction, { accountId, club: game.clubName, amount: maxBid, at: now })
  const defenseAmount = Math.min(leaderMax, Math.max(minimum, Math.ceil(maxBid * (1 + AUCTION_MIN_RAISE))))
  raise(auction, { accountId: prevLeader.accountId, club: prevLeader.club, amount: defenseAmount, at: now, maxBid: leaderMax })
  return { ok: true, auction, outbid: null, fee: 0, proxyAutoOutbid: true }
}

/** 自由市场普通球员（非球星）且尚未进入竞拍池时，按底价零等待直签入队。 */
export function directSignRegularFreeAgent(market: FreeMarket, game: GameState, playerId: string, now = Date.now()): { ok: boolean; error?: string; player?: Player; amount?: number } {
  if (game.activeMatch) return { ok: false, error: '比赛进行中不能交易' }
  if (!transferWindowOpen(game)) return { ok: false, error: '转会窗口已关闭' }
  const player = market.pool.find((item) => item.id === playerId)
  if (!player) return { ok: false, error: '这名球员已经不在自由市场了' }
  const ffpErr = ffpTransferRestrictionError(game, { incoming: player })
  if (ffpErr) return { ok: false, error: ffpErr }
  if (isRetiringThisSeason(game, player)) return { ok: false, error: retiringLockReason(player) }
  if (player.starKey || isTsubasaPlayer(player)) return { ok: false, error: '自由球星需通过 60 分钟竞拍公平签约，不可直签' }
  if (market.auctions.some((item) => item.playerId === playerId)) return { ok: false, error: '该球员正在竞拍中，请参与竞价' }
  if (game.roster.some((item) => item.id === playerId)) return { ok: false, error: '他已经在你的阵容里' }
  const amount = basePlayerMarketValue(player)
  if (!(amount > 0)) return { ok: false, error: '球员估值无效' }
  const freeSigningFee = requiredFreeSigningFee(player, amount)
  const buyerTax = computeBuyerTransferTax({ amount, tier: game.season?.tier, spentBefore: seasonTransferSpendOf(game) })
  const totalCost = amount + freeSigningFee + buyerTax.totalTax
  const budgetCheck = checkTransferBudget(game, totalCost)
  if (!budgetCheck.ok) return { ok: false, error: budgetCheck.error }
  const wageCheck = checkWageCapForSigning(game, player)
  if (!wageCheck.ok) return { ok: false, error: wageCheck.error }

  spendTransferFunds(game, totalCost)
  recordSeasonTransferSpend(game, amount + freeSigningFee)
  joinRoster(game, player, amount, false)
  const joined = game.roster.find((item) => item.id === player.id)
  if (joined?.acquiredMeta) joined.acquiredMeta.marketListedLockUntil = now + PLAYER_LISTING_BUY_LOCK_MS
  recordTransfer(game, player, game.clubName, amount, 'free', undefined, now)
  market.pool = market.pool.filter((item) => item.id !== playerId)
  market.version += 1
  const logEntry: AuctionResult = { playerId: player.id, playerName: player.name, club: game.clubName, amount, at: now, kind: 'free', age: player.age }
  market.log = [logEntry, ...market.log].slice(0, LOG_SIZE)
  return { ok: true, player, amount }
}

export type Settlement = { result: AuctionResult; winnerId: string | null; sellerAccountId?: string }

/** 结算时电脑球队要做的三件事：有多少钱、还能不能收人、收下之后钱和人都怎么记。 */
export type AIBidder = {
  balance: (clubId: string) => number
  /** 可用资金（余额 − 留底 − 未回复报价/其他领先竞拍的预留）；缺省回退到 balance。 */
  available?: (clubId: string, exceptAuctionPlayerId?: string) => number
  canSign: (clubId: string, player: Player, auction: Auction, bid: AuctionBid) => boolean
  sign: (clubId: string, player: Player, amount: number, auction?: Auction) => void
}

/**
 * 结算到期的竞拍（含自由球星竞拍与玩家俱乐部市场挂牌）。
 * 最高价者买不起（钱花掉了）或阵容满了，就顺延给下一个出价的人；都不行就流拍。
 * 正在踢由客户端推进的比赛（友谊赛）的人先等一等，比赛结束再结算。
 */
export function settleAuctions(market: FreeMarket, gameOf: (accountId: string) => GameState | undefined, now: number, ai?: AIBidder): Settlement[] {
  const settled: Settlement[] = []
  for (const auction of [...market.auctions]) {
    if (auction.endsAt > now) continue
    const seen = new Set<string>()
    const contenders = [...auction.bids].reverse().filter((bid) => {
      if (seen.has(bid.accountId)) return false
      seen.add(bid.accountId)
      return true
    })

    if (auction.listing) {
      const listing = auction.listing
      const sellerGame = gameOf(listing.sellerAccountId)
      const sellerBusy = sellerGame?.activeMatch
      if (sellerBusy && !sellerBusy.context.isLeague) continue
      const sellerPlayer = sellerGame?.roster.find((item) => item.id === auction.playerId)
      const sellerCanSell = (() => {
        if (!sellerGame || !sellerPlayer || sellerPlayer.loan || isTsubasaPlayer(sellerPlayer)) return false
        const remaining = sellerGame.roster.filter((item) => item.id !== sellerPlayer.id)
        if (remaining.length < MIN_SQUAD) return false
        const repaired = repairLineup(remaining, sellerGame.lineup)
        return validateLineup(remaining, repaired.lineup).valid
      })()
      const eligible = sellerCanSell && sellerPlayer
        ? contenders.find((bid) => {
            if (bid.accountId === listing.sellerAccountId) return false
            const clubId = aiClubIdOf(bid.accountId)
            if (clubId) return !!ai
              && (ai.available?.(clubId, auction.playerId) ?? ai.balance(clubId)) >= bid.amount
              && ai.canSign(clubId, listing.player, auction, bid)
            const buyerGame = gameOf(bid.accountId)
            return !!buyerGame
              && !buyerGame.roster.some((item) => item.id === auction.playerId)
              && canSettleBid(buyerGame, market.auctions, auction, bid)
              && !ffpTransferRestrictionError(buyerGame, { incoming: listing.player })
              && checkWageCapForSigning(buyerGame, listing.player).ok
          })
        : undefined
      const buyerBusy = eligible && !isAIBid(eligible.accountId) ? gameOf(eligible.accountId)?.activeMatch : undefined
      if (buyerBusy && !buyerBusy.context.isLeague) continue
      market.auctions = market.auctions.filter((item) => item !== auction)
      market.version += 1
      if (eligible && sellerGame && sellerPlayer) {
        // 卖方离队、销毁个人培养卡、扣 8% 团结税入账
        closeFinishedTraining(sellerGame, sellerPlayer.id)
        creditFfpRecycledCap(sellerGame, sellerPlayer)
        endSatisfactionMembership(sellerGame, sellerPlayer.id)
        const remaining = sellerGame.roster.filter((item) => item.id !== sellerPlayer.id)
        const repaired = repairLineup(remaining, sellerGame.lineup)
        sellerGame.roster = remaining
        sellerGame.lineup = repaired.lineup
        if (sellerGame.autoSubs) sellerGame.autoSubs = sanitizeAutoSubPlan(sellerGame.roster, sellerGame.lineup, sellerGame.autoSubs)
        const { net } = applySolidarityTax(eligible.amount)
        const sellerEco = economyOf(sellerGame)
        sellerEco.balance += net
        creditTransferSale(sellerGame, net)
        creditSeasonTransferSale(sellerGame, net)
        const freshPlayer = untrainedPlayer(sellerPlayer)
        breakYouthLoyalty(freshPlayer)
        freshPlayer.contract = undefined
        delete freshPlayer.valuationSince
        delete freshPlayer.equippedCardId
        destroyPlayerCards(sellerGame, sellerPlayer)
        recordTransfer(sellerGame, freshPlayer, eligible.club, eligible.amount, 'club', sellerGame.clubName, now)

        const clubId = aiClubIdOf(eligible.accountId)
        if (clubId) {
          ai!.sign(clubId, freshPlayer, eligible.amount, auction)
        } else {
          const buyerGame = gameOf(eligible.accountId)!
          payWinningBid(buyerGame, eligible.amount)
          joinRoster(buyerGame, freshPlayer, eligible.amount, false)
          const joined = buyerGame.roster.find((item) => item.id === freshPlayer.id)
          if (joined?.acquiredMeta) joined.acquiredMeta.marketListedLockUntil = now + PLAYER_LISTING_BUY_LOCK_MS
          recordTransfer(buyerGame, freshPlayer, buyerGame.clubName, eligible.amount, 'club', sellerGame.clubName, now)
        }
        const result: AuctionResult = {
          playerId: auction.playerId,
          playerName: auction.playerName,
          club: eligible.club,
          seller: sellerGame.clubName,
          amount: eligible.amount,
          at: now,
          kind: 'club',
          age: freshPlayer.age,
          bidders: seen.size,
        }
        market.log = [result, ...market.log].slice(0, LOG_SIZE)
        settled.push({ result, winnerId: eligible.accountId, sellerAccountId: listing.sellerAccountId })
      } else {
        const result: AuctionResult = {
          playerId: auction.playerId,
          playerName: auction.playerName,
          club: null,
          seller: listing.sellerClubName,
          amount: 0,
          at: now,
        }
        if (seen.size > 0) market.log = [result, ...market.log].slice(0, LOG_SIZE)
        settled.push({ result, winnerId: null, sellerAccountId: listing.sellerAccountId })
      }
      continue
    }

    const player = market.pool.find((item) => item.id === auction.playerId)
    const eligible = contenders.find((bid) => {
      const clubId = aiClubIdOf(bid.accountId)
      if (clubId) return !!ai && !!player
        && (ai.available?.(clubId, auction.playerId) ?? ai.balance(clubId)) >= bid.amount
        && ai.canSign(clubId, player, auction, bid)
      const game = gameOf(bid.accountId)
      if (!game) return false
      return canSettleBid(game, market.auctions, auction, bid)
        && (!player || (!ffpTransferRestrictionError(game, { incoming: player }) && checkWageCapForSigning(game, player).ok))
    })
    const busy = eligible && !isAIBid(eligible.accountId) ? gameOf(eligible.accountId)?.activeMatch : undefined
    if (busy && !busy.context.isLeague) continue
    market.auctions = market.auctions.filter((item) => item !== auction)
    let result: AuctionResult
    if (eligible && player) {
      const clubId = aiClubIdOf(eligible.accountId)
      if (clubId) {
        ai!.sign(clubId, player, eligible.amount, auction)
      } else {
        const game = gameOf(eligible.accountId)!
        payWinningBid(game, eligible.amount)
        joinRoster(game, player, eligible.amount, false)
        const joined = game.roster.find((item) => item.id === player.id)
        if (joined?.acquiredMeta) joined.acquiredMeta.marketListedLockUntil = now + PLAYER_LISTING_BUY_LOCK_MS
      }
      market.pool = market.pool.filter((item) => item.id !== player.id)
      market.version += 1
      result = { playerId: auction.playerId, playerName: auction.playerName, club: eligible.club, amount: eligible.amount, at: now, kind: 'auction', age: player.age, bidders: seen.size }
      settled.push({ result, winnerId: eligible.accountId })
    } else {
      result = { playerId: auction.playerId, playerName: auction.playerName, club: null, amount: 0, at: now }
      settled.push({ result, winnerId: null })
    }
    market.log = [result, ...market.log].slice(0, LOG_SIZE)
  }
  return settled
}

/**
 * 账号里新放出来的自由球员（解约、卖给 NPC、合同到期、下一代球星）进入全服市场。
 * 已经在市场或别人阵容里的不重复加。返回有没有变化。
 */
export function absorbFreeAgents(market: FreeMarket, game: GameState, isTaken: (playerId: string) => boolean): boolean {
  if (!game.freeStars?.length) return false
  const known = new Set(market.pool.map((player) => player.id))
  let poolChanged = false
  for (const player of game.freeStars) {
    if (known.has(player.id) || isTaken(player.id) || isTsubasaPlayer(player)) continue
    market.pool.push(player)
    known.add(player.id)
    poolChanged = true
  }
  game.freeStars = []
  if (poolChanged) market.version += 1
  return true
}
