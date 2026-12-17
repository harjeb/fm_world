import { joinRoster, transferWindowOpen } from './market.ts'
import { basePlayerMarketValue } from './pricing.ts'
import { checkTransferBudget, checkWageCapForSigning, spendTransferFunds } from './board.ts'
import { isTsubasaPlayer } from './data/tsubasa-specials.ts'
import { isRetiringThisSeason, retiringLockReason } from './retirement.ts'
import { FFP_START_SEASON, ffpTransferRestrictionError } from './ffp.ts'
import { recordTransfer } from './transfer-news.ts'
import { computeBuyerTransferTax, recordSeasonTransferSpend, requiredFreeSigningFee, seasonTransferSpendOf } from './transfer-rules.ts'
import type { GameState, MarketReport, Player } from './types.ts'

/**
 * S5 联机自由球员市场：
 * - 自由球星采用 60 分钟限时竞拍（最后 10 分钟顺延 10 分钟），取消 2% 跟价手续费并支持代理最高价自动跟价；
 * - 普通自由球员可在无进行中竞拍时按身价底价即时直签入队。
 */
export const AUCTION_DURATION_MS = 60 * 60_000
export const AUCTION_EXTEND_MS = 10 * 60_000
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

export type Auction = {
  playerId: string
  playerName: string
  startedAt: number
  endsAt: number
  /** 按时间顺序，最后一个是当前最高价。 */
  bids: AuctionBid[]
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

/** 跟价：记下这口价；最后 10 分钟以内跟价，倒计时重新回到 10 分钟；若前领跑者设有代理最高封顶，自动替其跟防。 */
function raise(auction: Auction, bid: AuctionBid): void {
  auction.bids.push(bid)
  auction.endsAt = Math.max(auction.endsAt, bid.at + AUCTION_EXTEND_MS)
}

function applyBidWithProxyDefense(
  auction: Auction,
  bid: AuctionBid,
  player: Player,
  now: number,
): boolean {
  const prevLeader = leadingBid(auction)
  raise(auction, bid)
  if (prevLeader.maxBid && prevLeader.maxBid >= bid.amount && prevLeader.accountId !== bid.accountId) {
    const minRaise = Math.max(bid.amount + 1, Math.ceil(bid.amount * (1 + AUCTION_MIN_RAISE)), basePlayerMarketValue(player))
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
  if (!value || !auction?.bids.length) return value
  const current = leadingBid(auction).amount
  return Math.max(value, Math.ceil(current * (1 + AUCTION_MIN_RAISE)), current + 1)
}

/** 开拍按原始属性估值；已有出价时至少加 5% 且至少多 1。 */
export function minimumBid(player: Player, auction?: Auction | null): number {
  return minimumBidFromValue(basePlayerMarketValue(player), auction)
}

/** 这个账号正领先的出价一共占了多少钱（含代理封顶预留）；一笔钱不能同时拿去竞拍两个人。 */
export function committedFunds(auctions: Auction[], accountId: string, except?: string): number {
  return auctions.reduce((sum, auction) => {
    if (auction.playerId === except || !auction.bids.length) return sum
    const lead = leadingBid(auction)
    if (lead.accountId !== accountId) return sum
    return sum + Math.max(lead.amount, lead.maxBid ?? lead.amount)
  }, 0)
}

const leadingCount = (auctions: Auction[], accountId: string, except?: string) =>
  auctions.filter((auction) => auction.playerId !== except && auction.bids.length > 0 && leadingBid(auction).accountId === accountId).length

/** 电脑球队出价：没有账号，只有俱乐部和钱，规则和玩家一样（必须够最低价、不能自己压自己）。 */
export function placeAIBid(market: FreeMarket, club: { id: string; name: string }, playerId: string, amount: number, now: number, seasonIndex?: number, balance = 0): BidResult {
  const accountId = `${AI_BID_PREFIX}${club.id}`
  const player = market.pool.find((item) => item.id === playerId)
  if (!player) return fail('这名球员已经不在自由市场了')
  if (seasonIndex !== undefined ? isRetiringThisSeason(seasonIndex, player) : player.retiringSeason !== undefined) {
    return fail(retiringLockReason(player))
  }
  if (!Number.isSafeInteger(amount) || amount <= 0) return fail('出价必须是正整数')
  const auction = market.auctions.find((item) => item.playerId === playerId)
  if (auction && leadingBid(auction).accountId === accountId) return fail('已经是最高出价')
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
  const outbid = leadingBid(auction).accountId
  const proxyAutoOutbid = applyBidWithProxyDefense(auction, bid, player, now)
  // 手续费由调用方从电脑球队的账上扣（这里没有它的经济数据）。
  return { ok: true, auction, outbid: proxyAutoOutbid ? null : outbid, fee: auctionRaiseFee(amount), ...(proxyAutoOutbid ? { proxyAutoOutbid } : {}) }
}

export function placeBid(market: FreeMarket, game: GameState, accountId: string, playerId: string, amount: number, now: number): BidResult {
  const player = market.pool.find((item) => item.id === playerId)
  if (!player) return fail('这名球员已经不在自由市场了')
  if (isRetiringThisSeason(game, player)) return fail(retiringLockReason(player))
  if (!Number.isSafeInteger(amount) || amount <= 0) return fail('出价必须是正整数')
  if (!transferWindowOpen(game)) return fail('转会窗口已关闭')
  const ffpErr = ffpTransferRestrictionError(game, { incoming: player })
  if (ffpErr) return fail(ffpErr)
  if (game.roster.some((item) => item.id === playerId)) return fail('他已经在你的阵容里')
  const auction = market.auctions.find((item) => item.playerId === playerId)
  if (auction && leadingBid(auction).accountId === accountId) return fail('你已经是最高出价')
  const minimum = minimumBid(player, auction)
  if (minimum <= 0) return fail('球员估值无效')
  if (amount < minimum) return fail(`出价至少 ${minimum.toLocaleString()}`)
  const committed = committedFunds(market.auctions, accountId, playerId)
  const wageCheck = checkWageCapForSigning(game, player)
  if (!wageCheck.ok) return fail(wageCheck.error)
  const bidTax = computeBuyerTransferTax({ amount, tier: game.season?.tier, spentBefore: seasonTransferSpendOf(game) })
  const budgetCheck = checkTransferBudget(game, bidTax.totalCost, committed, 0)
  if (!budgetCheck.ok) return fail(budgetCheck.error)
  const bid: AuctionBid = { accountId, club: game.clubName, amount, at: now }
  if (!auction) {
    const created: Auction = { playerId, playerName: player.name, startedAt: now, endsAt: now + AUCTION_DURATION_MS, bids: [bid] }
    market.auctions.push(created)
    return { ok: true, auction: created, outbid: null, fee: 0 }
  }
  const prevLeader = leadingBid(auction)
  const proxyAutoOutbid = applyBidWithProxyDefense(auction, bid, player, now)
  if (proxyAutoOutbid) {
    return { ok: true, auction, outbid: null, fee: 0, proxyAutoOutbid: true }
  }
  return { ok: true, auction, outbid: prevLeader.accountId, fee: 0 }
}

/** 代理最高价自动跟价竞拍：开拍或加价时提交心理上限 maxBid，系统只按最小增幅自动领跑至上限。 */
export function placeProxyBid(market: FreeMarket, game: GameState, accountId: string, playerId: string, maxBid: number, now: number): BidResult {
  const player = market.pool.find((item) => item.id === playerId)
  if (!player) return fail('这名球员已经不在自由市场了')
  if (isRetiringThisSeason(game, player)) return fail(retiringLockReason(player))
  if (!Number.isSafeInteger(maxBid) || maxBid <= 0) return fail('心理上限出价必须是正整数')
  if (!transferWindowOpen(game)) return fail('转会窗口已关闭')
  const ffpErr = ffpTransferRestrictionError(game, { incoming: player })
  if (ffpErr) return fail(ffpErr)
  if (game.roster.some((item) => item.id === playerId)) return fail('他已经在你的阵容里')
  const auction = market.auctions.find((item) => item.playerId === playerId)
  const minimum = minimumBid(player, auction)
  if (minimum <= 0) return fail('球员估值无效')
  const wageCheck = checkWageCapForSigning(game, player)
  if (!wageCheck.ok) return fail(wageCheck.error)
  const committed = committedFunds(market.auctions, accountId, playerId)
  const proxyTax = computeBuyerTransferTax({ amount: maxBid, tier: game.season?.tier, spentBefore: seasonTransferSpendOf(game) })
  const budgetCheck = checkTransferBudget(game, proxyTax.totalCost, committed, 0)
  if (!budgetCheck.ok) return fail(budgetCheck.error)

  if (!auction) {
    if (maxBid < minimum) return fail(`出价至少 ${minimum.toLocaleString()}`)
    const bid: AuctionBid = { accountId, club: game.clubName, amount: minimum, at: now, maxBid }
    const created: Auction = { playerId, playerName: player.name, startedAt: now, endsAt: now + AUCTION_DURATION_MS, bids: [bid] }
    market.auctions.push(created)
    return { ok: true, auction: created, outbid: null, fee: 0 }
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
  recordTransfer(game, player, game.clubName, amount, 'free', undefined, now)
  market.pool = market.pool.filter((item) => item.id !== playerId)
  market.version += 1
  const logEntry: AuctionResult = { playerId: player.id, playerName: player.name, club: game.clubName, amount, at: now, kind: 'free', age: player.age }
  market.log = [logEntry, ...market.log].slice(0, LOG_SIZE)
  return { ok: true, player, amount }
}

export type Settlement = { result: AuctionResult; winnerId: string | null }

/** 结算时电脑球队要做的三件事：有多少钱、还能不能收人、收下之后钱和人都怎么记。 */
export type AIBidder = {
  balance: (clubId: string) => number
  /** 可用资金（余额 − 留底 − 未回复报价/其他领先竞拍的预留）；缺省回退到 balance。 */
  available?: (clubId: string, exceptAuctionPlayerId?: string) => number
  canSign: (clubId: string, player: Player, auction: Auction, bid: AuctionBid) => boolean
  sign: (clubId: string, player: Player, amount: number) => void
}

/**
 * 结算到期的竞拍。最高价者买不起（钱花掉了）或阵容满了，就顺延给下一个出价的人；
 * 都不行就回到市场。正在踢由客户端推进的比赛（友谊赛）的人先等一等，比赛结束再结算。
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
    const player = market.pool.find((item) => item.id === auction.playerId)
    const eligible = contenders.find((bid) => {
      const clubId = aiClubIdOf(bid.accountId)
      if (clubId) return !!ai && !!player
        && (ai.available?.(clubId, auction.playerId) ?? ai.balance(clubId)) >= bid.amount
        && ai.canSign(clubId, player, auction, bid)
      const game = gameOf(bid.accountId)
      if (!game) return false
      const settleTax = computeBuyerTransferTax({ amount: bid.amount, tier: game.season?.tier, spentBefore: seasonTransferSpendOf(game) })
      return checkTransferBudget(game, settleTax.totalCost).ok
        && (!player || (!ffpTransferRestrictionError(game, { incoming: player }) && checkWageCapForSigning(game, player).ok))
    })
    const busy = eligible && !isAIBid(eligible.accountId) ? gameOf(eligible.accountId)?.activeMatch : undefined
    if (busy && !busy.context.isLeague) continue
    market.auctions = market.auctions.filter((item) => item !== auction)
    let result: AuctionResult
    if (eligible && player) {
      const clubId = aiClubIdOf(eligible.accountId)
      if (clubId) {
        ai!.sign(clubId, player, eligible.amount)
      } else {
        const game = gameOf(eligible.accountId)!
        const settleTax = computeBuyerTransferTax({ amount: eligible.amount, tier: game.season?.tier, spentBefore: seasonTransferSpendOf(game) })
        spendTransferFunds(game, settleTax.totalCost)
        recordSeasonTransferSpend(game, eligible.amount)
        joinRoster(game, player, eligible.amount, false)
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
