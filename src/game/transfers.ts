/**
 * AI 俱乐部的转会行为：互相挖人、向玩家球队报价，以及玩家回复报价。
 *
 * - 买进名额：AI 每赛季最多买进的人数按赛季放开（S1–S3 每队 5 人，S4 起 10 人；竞拍、签自由球员、挖人都算，见 transfer-rules.ts）。
 * - 挖人：AI 按需（缺位置 / 同位置明显更强 / 人手不够，沿用 aiBidFor 的判断）向其他
 *   AI 球队报价（不限制买卖双方级别）；卖方按主力 / 年龄 / 最近出场 / 溢价决定放不放人。
 * - 给玩家报价：同样按需挑人、按这名球员在玩家队里的地位出价，4 个游戏日（现实 24 小时）内不回复算拒绝。
 *   每轮最多新发 1 份、待处理上限 3 份、同一球员同时最多 1 份；被拒或过期后 48 小时内不再被任何 AI 报价，同家 AI 本赛季不重复询价；
 *   设为「非卖品」或正处于不满状态的球员不会被报价；仅超高价报价（轮换/替补 ≥ 1.6 倍身价，主力 ≥ 1.8 倍）被拒才触发 4 小时 50% 精力恢复减速。
 * 这里不碰存档的读写方式：单机传 game 里的球队和账本，服务器传共享名册和共享账本。
 */
import type { AIClubState, AITeam, DetailedPosition, GameState, Player, TierId, TransferOffer } from './types.ts'
import { recordTransfer } from './transfer-news.ts'
import { analyzeAIDepth } from './ai-depth.ts'
import { PLAYABLE_PROFICIENCY, caOf } from './ca.ts'
import { detailedPositionValue, mainDetailedPosition } from './detailed-positions.ts'
import { AI_SQUAD_LIMIT, aiBidFor, aiFillEligible, aiTransferCashBudget, primaryPosition, recordAISigning, registerAIStar, strongestFirst } from './ai-club.ts'
import { untrainedPlayer } from './cards.ts'
import { basePlayerMarketValue } from './pricing.ts'
import { MIN_SQUAD, refreshAILineup, repairLineup, validateLineup } from './squad.ts'
import { bestMarketValue, sellerSquadError, transferWindowOpen } from './market.ts'
import type { MarketValueGame } from './market-valuation.ts'
import { youthTransferBlocked } from './youth.ts'
import { isTsubasaPlayer } from './data/tsubasa-specials.ts'
import { sanitizeAutoSubPlan, validateAutoSubPlan } from './match/management.ts'
import { derivedRng, splitSeed } from './rng.ts'
import { economyOf } from './economy.ts'
import { creditTransferSale } from './board.ts'
import {
  type AIBuyCheckOptions,
  AI_HALF_SEASON_BUY_LIMIT_SEASON,
  HIGH_OFFER_RATIO,
  MAX_OFFERS_PER_ROUND,
  MAX_PENDING_OFFERS,
  OFFER_PLAYER_COOLDOWN_MS,
  OFFER_RESPONSE_MS,
  STARTER_HIGH_OFFER_RATIO,
  UNHAPPY_ENERGY_RATE,
  UNHAPPY_HOURS,
  aiBuyDayForRound,
  aiBuyDayOf,
  aiBuysLeft,
  aiPeriodBuysLeft,
  aiUntouchableIds,
  assessRelease,
  collectAIOfferCommitments,
  makeUnhappy,
  noteAIBuy,
  releaseChance,
  releaseRoll,
} from './transfer-rules.ts'

/** 参与转会的一家 AI 俱乐部：名单 + 账本。 */
export type MarketClub = {
  id: string
  name: string
  tier: TierId
  team: AITeam
  state: AIClubState
  committed?: number
  pendingSignings?: Player[]
  /** 该 AI 俱乐部当前发给其他玩家且尚未回复的报价数量（避免单名额并发挂出大量失效报价）。 */
  pendingOfferCount?: number
}

const roundPrice = (value: number): number => Math.round(value / 1000) * 1000
const caOfPlayer = (p: Player) => caOf(p.baseAttrs ?? p.attrs, p.positions.GK > 0)
const plannedSquad = (club: MarketClub) => [...club.team.players, ...(club.pendingSignings ?? [])]

const COARSE_DEFAULT_DETAILED: Record<string, DetailedPosition> = {
  GK: 'GK',
  CB: 'CB',
  W: 'LMF',
  CM: 'CMF',
  ST: 'CF',
}

/** 推算报价针对的位置：优先匹配球队所缺细分位置，否则取球员自然主位置。 */
export function offerPositionOf(
  player: Pick<Player, 'positions' | 'detailedPositions' | 'positionProfile' | 'foot' | 'style'> & {
    primaryDetailedPosition?: DetailedPosition
  },
  shortPositions?: readonly DetailedPosition[],
): DetailedPosition {
  if (player.positions.GK > 0) return 'GK'
  const main = mainDetailedPosition(player)
  if (shortPositions?.length) {
    if (main && shortPositions.includes(main)) return main
    const fit = shortPositions.find((pos) => pos !== 'GK' && detailedPositionValue(player, pos) >= PLAYABLE_PROFICIENCY)
    if (fit) return fit
  }
  return main ?? COARSE_DEFAULT_DETAILED[primaryPosition(player)] ?? 'CMF'
}

function repairTeam(team: AITeam): void {
  const repaired = repairLineup(team.players, team.lineup)
  if (validateLineup(team.players, repaired.lineup).valid) team.lineup = repaired.lineup
}

/** 一名球员进 AI 球队：名单、阵容、账本（扣钱、记进签约名单、占一个买进名额）。 */
export function joinAIClub(
  buyer: MarketClub,
  player: Player,
  amount: number,
  season: number,
  world?: Pick<import('./types.ts').WorldState, 'clubs' | 'starAges'>,
  buyOptions?: AIBuyCheckOptions,
): void {
  const clean = untrainedPlayer(player)
  delete clean.contract
  delete clean.unhappy
  delete clean.valuationSince
  buyer.team.players = [...buyer.team.players.filter((item) => item.id !== clean.id), clean]
  registerAIStar(world, buyer.id, buyer.team, clean)
  // 新援要能进首发：只修“不合法”的阵容会让他一直坐在名单外。
  refreshAILineup(buyer.team)
  recordAISigning(buyer.state, clean, amount)
  noteAIBuy(buyer.state, season, buyOptions)
}

/** 一名球员离开 AI 球队：名单、阵容、招牌球星、还没并进名单的签约。 */
export function leaveAIClub(seller: MarketClub, player: Player, amount: number): void {
  seller.team.players = seller.team.players.filter((item) => item.id !== player.id)
  seller.team.starPlayerIds = seller.team.starPlayerIds.filter((id) => id !== player.id)
  seller.team.playerNames = seller.team.playerNames.filter((name) => name !== player.name)
  seller.state.signings = seller.state.signings.filter((item) => item.id !== player.id)
  seller.state.economy.balance += amount
  repairTeam(seller.team)
}

export type PoachMove = { buyerId: string; sellerId: string; playerId: string; playerName: string; amount: number }

/**
 * AI 之间挖人（转会窗口内每轮调用一次）。每家有名额、有需要的 AI 独立选人；
 * 允许低级别球队挖高级别球队的人，卖方仍按放人规则掷骰。一轮最多 maxMoves 笔。
 */
export function aiPoachRound(input: {
  clubs: MarketClub[]
  season: number
  round: number
  seed: number
  now?: number
  clockShift?: number
  appearances?: Record<string, number[]>
  maxMoves?: number
  onMove?: (move: PoachMove, player: Player) => void
}): PoachMove[] {
  const { clubs, season, round } = input
  const buyOptions: AIBuyCheckOptions = { round, day: aiBuyDayForRound(round, input.now, input.clockShift) }
  const moves: PoachMove[] = []
  const buyers = [...clubs].sort((a, b) => a.id.localeCompare(b.id))
  const rng = derivedRng(input.seed, 'poach-order', season, round)
  for (let i = buyers.length - 1; i > 0; i--) { const j = rng.int(i + 1); [buyers[i], buyers[j]] = [buyers[j], buyers[i]] }
  // 每轮对卖方计算一次；实际成交后再复核名册和位置深度。
  const listed = clubs.flatMap(seller => {
    const depth = analyzeAIDepth(seller.team)
    const untouchables = aiUntouchableIds(seller.team)
    return seller.team.players.flatMap(player => {
      if (sellerSquadError(seller.team, player, depth)) return []
      const value = basePlayerMarketValue(player)
      const untouchable = untouchables.has(player.id)
      const depthShortage = !untouchable && !depth.expendable.has(player.id)
      const terms = assessRelease({ player, lineup: seller.team.lineup, minutes: input.appearances?.[player.id], value, depthShortage, untouchable })
      return terms.asking === null ? [] : [{ seller, player, price: terms.asking, value, terms, ca: caOfPlayer(player), depthShortage }]
    })
  }).sort(strongestFirst)
  for (const buyer of buyers) {
    if (moves.length >= (input.maxMoves ?? Infinity)) break
    const squad = plannedSquad(buyer), buysLeft = aiBuysLeft(buyer.state, season, buyer.pendingSignings?.length ?? 0, buyOptions)
    if (!buysLeft || squad.length >= AI_SQUAD_LIMIT) continue
    const depth = analyzeAIDepth({ ...buyer.team, players: squad })
    // 补位报价/竞拍尚未落地时，不提前按已齐两套去挖补强目标。
    if (!depth.missing && squad.length > buyer.team.players.length && analyzeAIDepth(buyer.team).missing > 0) continue
    for (const { seller, player, price, value, terms, depthShortage } of listed) {
      if (seller === buyer || !seller.team.players.includes(player)) continue
      const amount = price
      if (!aiBidFor({ state: buyer.state, tier: buyer.tier, player: untrainedPlayer(player), squad, depth, value, minimum: amount, buysLeft, committed: buyer.committed })) continue
      if (aiUntouchableIds(seller.team).has(player.id)) continue
      const sellerDepth = analyzeAIDepth(seller.team)
      if (sellerSquadError(seller.team, player, sellerDepth) || (!depthShortage && !sellerDepth.expendable.has(player.id))) continue
      if (!releaseRoll(splitSeed(input.seed, `poach-${season}-${round}-${buyer.id}`), player.id, amount, releaseChance(terms, amount))) continue
      leaveAIClub(seller, player, amount)
      joinAIClub(buyer, player, amount, season, undefined, buyOptions)
      const move = { buyerId: buyer.id, sellerId: seller.id, playerId: player.id, playerName: player.name, amount }
      moves.push(move)
      input.onMove?.(move, player)
      break
    }
  }
  return moves
}

/* ---------- 给玩家球队的报价 ---------- */

/** 玩家队里这名球员的地位、动态身价与参考要价（AI 出价时参考）。 */
export function humanSaleTerms(game: MarketValueGame & Pick<GameState, 'lineup' | 'appearances'>, player: Player) {
  return assessRelease({ player, lineup: game.lineup, minutes: game.appearances?.[player.id], value: bestMarketValue(game, player) })
}

export function pendingOffers(game: Pick<GameState, 'transferOffers'>): TransferOffer[] {
  return (game.transferOffers ?? []).filter((offer) => offer.status === 'pending')
}

/** 联机玩家连续离线满 24 小时后，暂停为其生成新一轮报价；重新上线后从下一轮正常恢复。 */
export const AI_OFFER_OFFLINE_PAUSE_MS = 24 * 60 * 60_000
export function aiOffersPausedForOffline(
  online: boolean,
  lastOnlineAt: number | undefined,
  createdAt: number,
  now: number,
): boolean {
  return !online && now - (lastOnlineAt ?? createdAt) >= AI_OFFER_OFFLINE_PAUSE_MS
}

/** 收件箱只留最近 30 条已处理的报价，免得存档越滚越大。 */
function trimOffers(game: GameState): void {
  const offers = game.transferOffers ?? []
  const pending = offers.filter((offer) => offer.status === 'pending')
  const done = offers.filter((offer) => offer.status !== 'pending').sort((a, b) => (b.resolvedAt ?? 0) - (a.resolvedAt ?? 0)).slice(0, 30)
  game.transferOffers = [...pending, ...done]
}

/** 判断玩家是否将指定球员设为「非卖品」。 */
export function isPlayerNotForSale(game: Pick<GameState, 'notForSalePlayerIds'>, playerId: string): boolean {
  return Boolean(game.notForSalePlayerIds?.includes(playerId))
}

/** 设置或取消玩家指定球员的「非卖品」标记（标记后 AI 不再向其报价）。 */
export function setPlayerNotForSale(
  game: GameState,
  playerId: string,
  notForSale: boolean,
): { ok: boolean; error?: string; playerId?: string; notForSale?: boolean } {
  const player = game.roster.find((item) => item.id === playerId)
  if (!player) return { ok: false, error: '球员不在阵容中' }
  const rosterIds = new Set(game.roster.map((item) => item.id))
  const next = new Set((game.notForSalePlayerIds ?? []).filter((id) => rosterIds.has(id)))
  if (notForSale) next.add(playerId)
  else next.delete(playerId)
  if (next.size > 0) game.notForSalePlayerIds = [...next]
  else delete game.notForSalePlayerIds
  return { ok: true, playerId, notForSale }
}

const clubCooldownKey = (clubId: string, playerId: string): string => `${clubId}:${playerId}`

/** 球员是否仍处于被拒/过期后的 48 小时报价保护期内。 */
export function isPlayerInOfferCooldown(game: Pick<GameState, 'offerCooldowns'>, playerId: string, now: number): boolean {
  const until = game.offerCooldowns?.byPlayer?.[playerId]
  return typeof until === 'number' && until > now
}

/** 同一家 AI 俱乐部本赛季是否已被这名球员拒绝/过期过。 */
export function isClubInOfferCooldown(game: Pick<GameState, 'offerCooldowns'>, clubId: string, playerId: string, season: number): boolean {
  return game.offerCooldowns?.byClubSeason?.[clubCooldownKey(clubId, playerId)] === season
}

function recordOfferCooldown(game: GameState, offer: Pick<TransferOffer, 'clubId' | 'playerId'>, at: number): void {
  const season = game.season?.index ?? 1
  const store = (game.offerCooldowns ??= {})
  const byPlayer = (store.byPlayer ??= {})
  byPlayer[offer.playerId] = Math.max(byPlayer[offer.playerId] ?? 0, at + OFFER_PLAYER_COOLDOWN_MS)
  const byClubSeason = (store.byClubSeason ??= {})
  byClubSeason[clubCooldownKey(offer.clubId, offer.playerId)] = season
}

function pruneOfferCooldowns(game: GameState, now: number, season: number): void {
  const rosterIds = new Set(game.roster.map((item) => item.id))
  if (game.notForSalePlayerIds) {
    const cleaned = game.notForSalePlayerIds.filter((id) => rosterIds.has(id))
    if (cleaned.length > 0) game.notForSalePlayerIds = cleaned
    else delete game.notForSalePlayerIds
  }
  const store = game.offerCooldowns
  if (!store) return
  if (store.byPlayer) {
    for (const [playerId, until] of Object.entries(store.byPlayer)) {
      if (!rosterIds.has(playerId) || !(until > now)) delete store.byPlayer[playerId]
    }
    if (Object.keys(store.byPlayer).length === 0) delete store.byPlayer
  }
  if (store.byClubSeason) {
    for (const [key, recordedSeason] of Object.entries(store.byClubSeason)) {
      const playerId = key.slice(key.indexOf(':') + 1)
      if (recordedSeason !== season || !rosterIds.has(playerId)) delete store.byClubSeason[key]
    }
    if (Object.keys(store.byClubSeason).length === 0) delete store.byClubSeason
  }
  if (!store.byPlayer && !store.byClubSeason) delete game.offerCooldowns
}

/**
 * 一次性清理历史堆积的重复/过量待处理报价，并清除旧规则（16 小时 / 10% 恢复）遗留的不满状态：
 * - 同一球员若有多份待处理报价，仅保留报价最高的一份；
 * - 若全队待处理报价仍超过 MAX_PENDING_OFFERS，按报价从高到低保留前 3 份，其余撤回；
 * - 清除球员身上残留的旧不满状态，让精力立刻恢复正常。
 */
export function cleanupFloodedOffers(game: GameState, now: number): { changed: boolean; withdrawnOffers: number; clearedUnhappy: number } {
  let withdrawnOffers = 0
  let clearedUnhappy = 0
  const pending = pendingOffers(game)
  if (pending.length > 0) {
    const bestByPlayer = new Map<string, TransferOffer>()
    for (const offer of pending) {
      const prev = bestByPlayer.get(offer.playerId)
      if (!prev || offer.amount > prev.amount || (offer.amount === prev.amount && offer.createdAt > prev.createdAt)) {
        bestByPlayer.set(offer.playerId, offer)
      }
    }
    const kept = new Set<TransferOffer>(bestByPlayer.values())
    for (const offer of pending) {
      if (!kept.has(offer)) {
        offer.status = 'withdrawn'
        offer.resolvedAt = now
        offer.note = '系统已合并重复报价'
        withdrawnOffers++
      }
    }
    const survivors = [...kept].sort((a, b) => b.amount - a.amount || b.createdAt - a.createdAt)
    for (const offer of survivors.slice(MAX_PENDING_OFFERS)) {
      offer.status = 'withdrawn'
      offer.resolvedAt = now
      offer.note = '系统已清理过量报价'
      withdrawnOffers++
    }
    if (withdrawnOffers > 0) trimOffers(game)
  }
  for (const player of game.roster) {
    if (player.unhappy) {
      delete player.unhappy
      clearedUnhappy++
    }
  }
  return { changed: withdrawnOffers > 0 || clearedUnhappy > 0, withdrawnOffers, clearedUnhappy }
}

/**
 * 各买家在两套阵容未齐前按缺口均摊预算并优先求购预算内原始 CA 最强的缺位球员，齐整后再逐步考虑补强。
 * 为避免报价刷屏与连续拒绝锁死精力：每轮最多生成 MAX_OFFERS_PER_ROUND 份、全队待处理上限 MAX_PENDING_OFFERS 份、
 * 同一球员同时最多 1 份，并跳过非卖品、48 小时冷却期内与当前不满的球员；同家 AI 本赛季不重复向被拒球员报价。
 */
export function generateAIOffers(input: { game: GameState; clubs: MarketClub[]; season: number; round: number; now: number; seed: number }): TransferOffer | null {
  const { game, clubs, season, round, now } = input
  if (!transferWindowOpen(game) || game.activeMatch) return null
  if (game.roster.length <= MIN_SQUAD) return null
  pruneOfferCooldowns(game, now, season)
  const pending = pendingOffers(game)
  if (pending.length >= MAX_PENDING_OFFERS) return null
  const remainingSlots = Math.min(MAX_OFFERS_PER_ROUND, MAX_PENDING_OFFERS - pending.length)
  if (remainingSlots <= 0) return null

  const seen = new Set((game.transferOffers ?? []).map(o => o.id))
  const pendingPlayerIds = new Set(pending.map((o) => o.playerId))
  const notForSale = new Set(game.notForSalePlayerIds ?? [])
  const targets = game.roster
    .filter((player) => !isTsubasaPlayer(player)
      && !youthTransferBlocked(player, now)
      && !(game.training[player.id] && !game.training[player.id].completed)
      && !pendingPlayerIds.has(player.id)
      && !notForSale.has(player.id)
      && !isPlayerInOfferCooldown(game, player.id, now)
      && !(player.unhappy && player.unhappy.until > now))
    .map(player => ({ player, terms: humanSaleTerms(game, player), value: bestMarketValue(game, player), ca: caOfPlayer(player) }))
    .filter(target => target.value > 0)
  if (targets.length === 0) return null

  // 按固定种子打乱买家顺序，防止每次都被排名最前的同一批 AI 占满本轮名额。
  const buyers = [...clubs].sort((a, b) => a.id.localeCompare(b.id))
  const rng = derivedRng(input.seed, 'offer-buyers', season, round)
  for (let i = buyers.length - 1; i > 0; i--) {
    const j = rng.int(i + 1)
    ;[buyers[i], buyers[j]] = [buyers[j], buyers[i]]
  }

  const buyOptions: AIBuyCheckOptions = { round, day: aiBuyDayOf(now, game.world?.clockShift ?? game.season?.clockShift ?? 0) }
  let first: TransferOffer | null = null
  let created = 0
  for (const buyer of buyers) {
    if (created >= remainingSlots) break
    const orders = pending.filter(o => o.clubId === buyer.id)
    // 未回复的玩家报价只占用资金，不占买人名额、阵容席位或两套阵容缺口；领先竞拍才占位。
    const squad = plannedSquad(buyer)
    const buysLeft = aiBuysLeft(buyer.state, season, buyer.pendingSignings?.length ?? 0, buyOptions)
    const squadSlotsLeft = Math.max(0, AI_SQUAD_LIMIT - squad.length)
    const offerSlotsLeft = Math.min(buysLeft, squadSlotsLeft)
    if (offerSlotsLeft <= 0) continue
    if ((buyer.pendingOfferCount ?? 0) + orders.length >= offerSlotsLeft) continue
    const committed = (buyer.committed ?? 0) + orders.reduce((s, o) => s + o.amount, 0)
    const depth = analyzeAIDepth({ ...buyer.team, players: squad })
    // 补位报价/竞拍尚未落地时，不提前按已齐两套去向玩家求购补强目标。
    if (!depth.missing && squad.length > buyer.team.players.length && analyzeAIDepth(buyer.team).missing > 0) continue
    const budget = aiTransferCashBudget(buyer.state, buyer.tier, committed, depth)
    const ranked = targets
      .filter((t) => !pendingPlayerIds.has(t.player.id)
        && !isClubInOfferCooldown(game, buyer.id, t.player.id, season)
        && (!depth.missing || (depth.improves(t.player) && aiFillEligible(t.player))))
      .map(t => {
        const price = Math.max(t.value, roundPrice(t.value * (1 + (t.terms.requiredPremium ?? 0.6))))
        return { ...t, price }
      })
      .sort(strongestFirst)
    for (const { player, price, value } of ranked) {
      const id = `offer-${season}-${round}-${buyer.id}-${player.id}`
      if (seen.has(id)) continue
      // 玩家决定是否放人：估值只用于衡量预算，不因其在玩家队里是主力而禁止询价。
      if (price > budget) continue
      // 必须用最终发给玩家的金额校验两道硬上限，而不是用未溢价的 value。
      if (!aiBidFor({ state: buyer.state, tier: buyer.tier, player: untrainedPlayer(player), squad, depth, value, minimum: price, committed, buysLeft })) continue
      const offer: TransferOffer = {
        id, clubId: buyer.id, clubName: buyer.name, tier: buyer.tier,
        targetPosition: offerPositionOf(player, depth.missing ? depth.shortPositions : undefined),
        ...(depth.missing ? { forGap: true } : {}),
        playerId: player.id, playerName: player.name,
        amount: price, value, createdAt: now, expiresAt: now + OFFER_RESPONSE_MS, status: 'pending',
      }
      ;(game.transferOffers ??= []).push(offer)
      pendingPlayerIds.add(player.id)
      first ??= offer
      created++
      break
    }
  }
  if (first) trimOffers(game)
  return first
}

/**
 * 判断这份报价是否属于“高价报价”（拒绝后会引发短暂不满）：
 * - 球队核心主力不受普通溢价报价影响，仅极高溢价（≥ 身价 1.8 倍）触发；
 * - 轮换 / 替补球员在报价 ≥ 身价 1.6 倍时触发。
 */
export const isHighOffer = (
  offer: Pick<TransferOffer, 'amount' | 'value' | 'playerId'>,
  game?: Pick<GameState, 'roster' | 'lineup' | 'appearances'>,
): boolean => {
  if (!(offer.value > 0)) return false
  let ratio = HIGH_OFFER_RATIO
  if (game) {
    const player = game.roster.find((item) => item.id === offer.playerId)
    if (player && humanSaleTerms(game, player).status === 'key') {
      ratio = STARTER_HIGH_OFFER_RATIO
    }
  }
  return offer.amount >= offer.value * ratio
}

/** 拒绝（或过期）：记录 48 小时球员冷却与本赛季同俱乐部冷却；仅超高价报价会让球员短暂不满。 */
function declineOffer(game: GameState, offer: TransferOffer, status: 'rejected' | 'expired', at: number): boolean {
  offer.status = status
  offer.resolvedAt = at
  recordOfferCooldown(game, offer, at)
  if (!isHighOffer(offer, game)) return false
  const player = game.roster.find((item) => item.id === offer.playerId)
  if (!player) return false
  makeUnhappy(player, `${offer.clubName} 出价 ${offer.amount.toLocaleString()} 被拒绝`, at)
  offer.note = `${player.name} 短暂不满：${UNHAPPY_HOURS} 小时内精力恢复降至 ${Math.round(UNHAPPY_ENERGY_RATE * 100)}%`
  return true
}

export type ExpireOffersOptions = {
  clubs?: readonly MarketClub[]
  season?: number
  round?: number
}

function buyerOfferWithdrawNote(
  offer: Pick<TransferOffer, 'clubName' | 'amount' | 'forGap'>,
  buyer: MarketClub | undefined,
  season: number,
  buyOptions?: AIBuyCheckOptions,
  targetPlayer?: Player,
): string | null {
  if (!buyer) return `${offer.clubName} 已不再参与 AI 转会报价，报价已撤回`
  const pendingAuctionSignings = buyer.pendingSignings ?? []
  if (aiPeriodBuysLeft(buyer.state, season, pendingAuctionSignings.length, buyOptions?.round) <= 0) {
    return season >= AI_HALF_SEASON_BUY_LIMIT_SEASON
      ? `${buyer.name} 本半程买人名额已用完，报价已撤回`
      : `${buyer.name} 本赛季买人名额已用完，报价已撤回`
  }
  const buyerSquad = [...buyer.team.players, ...pendingAuctionSignings]
  if (buyerSquad.length >= AI_SQUAD_LIMIT) {
    return `${buyer.name} 阵容已满，报价已撤回`
  }
  if (buyer.state.economy.balance < offer.amount) {
    return `${buyer.name} 资金不足，报价已撤回`
  }
  if (targetPlayer && offer.forGap) {
    const depth = analyzeAIDepth({ ...buyer.team, players: buyerSquad })
    if (!depth.improves(targetPlayer)) {
      return `${buyer.name} 该位置已完成补强，报价已撤回`
    }
  }
  return null
}

/**
 * AI 买人成交（玩家接受报价、竞拍、挖人、签自由球员）后，立即撤回该 AI 对其他球员的失效或同位置竞争报价：
 * - 若 AI 总/半程名额耗尽、阵容满、资金不足或补位缺口已填满：按对应原因撤回；
 * - 若有同位置待回复报价（例如同时给 3 个门将发了报价、其中 1 人成交）：其余同位置报价全部撤回。
 */
export function withdrawCompetingAIOffers(
  game: GameState,
  buyer: MarketClub | undefined,
  buyerId: string,
  season: number,
  now: number,
  options?: {
    round?: number
    boughtPlayer?: Player
    acceptedOffer?: Pick<TransferOffer, 'id' | 'targetPosition'>
  },
): boolean {
  const offers = pendingOffers(game).filter((o) => o.clubId === buyerId && o.id !== options?.acceptedOffer?.id)
  if (!offers.length) return false
  const buyOptions: AIBuyCheckOptions = {
    round: options?.round ?? game.season?.round ?? 1,
    day: aiBuyDayOf(now, game.world?.clockShift ?? game.season?.clockShift ?? 0),
  }
  const boughtPosition = options?.acceptedOffer?.targetPosition
    ?? (options?.boughtPlayer ? offerPositionOf(options.boughtPlayer) : undefined)
  let changed = false
  for (const offer of offers) {
    const targetPlayer = game.roster.find((player) => player.id === offer.playerId)
    if (!targetPlayer) continue
    let note = buyerOfferWithdrawNote(offer, buyer, season, buyOptions, targetPlayer)
    if (!note && boughtPosition !== undefined) {
      const offerPos = offer.targetPosition ?? offerPositionOf(targetPlayer)
      if (offerPos === boughtPosition) {
        note = `${buyer?.name ?? offer.clubName} 已签下同位置球员，报价已撤回`
      }
    }
    if (!note) continue
    offer.status = 'withdrawn'
    offer.resolvedAt = now
    offer.note = note
    changed = true
  }
  if (changed) trimOffers(game)
  return changed
}

/** 过期 / 窗口关闭 / 球员已经不在队里 / 买方 AI 已无名额、阵容已满、资金不足或同位置已补强的报价收掉；过期的高价报价同样会让球员不满。 */
export function expireOffers(game: GameState, now: number, options?: ExpireOffersOptions): boolean {
  let changed = false
  const windowOpen = transferWindowOpen(game)
  const clubsById = options?.clubs ? new Map(options.clubs.map((club) => [club.id, club])) : undefined
  const season = options?.season ?? game.season?.index ?? 1
  const round = options?.round ?? game.season?.round ?? 1
  const buyOptions: AIBuyCheckOptions = {
    round,
    day: aiBuyDayOf(now, game.world?.clockShift ?? game.season?.clockShift ?? 0),
  }
  for (const offer of pendingOffers(game)) {
    const targetPlayer = game.roster.find((player) => player.id === offer.playerId)
    if (!targetPlayer) {
      offer.status = 'withdrawn'
      offer.resolvedAt = now
      offer.note = '球员已经不在队里'
      changed = true
    } else if (isTsubasaPlayer(targetPlayer)) {
      offer.status = 'withdrawn'
      offer.resolvedAt = now
      offer.note = '足球小将联动球员不允许出售'
      changed = true
    } else if (!windowOpen) {
      offer.status = 'withdrawn'
      offer.resolvedAt = now
      offer.note = '转会窗口关闭，对方撤回了报价'
      changed = true
    } else if (clubsById) {
      const withdrawNote = buyerOfferWithdrawNote(offer, clubsById.get(offer.clubId), season, buyOptions, targetPlayer)
      if (withdrawNote) {
        offer.status = 'withdrawn'
        offer.resolvedAt = now
        offer.note = withdrawNote
        changed = true
      } else if (offer.expiresAt <= now) {
        declineOffer(game, offer, 'expired', offer.expiresAt)
        changed = true
      }
    } else if (offer.expiresAt <= now) {
      declineOffer(game, offer, 'expired', offer.expiresAt)
      changed = true
    }
  }
  if (changed) trimOffers(game)
  return changed
}

export type OfferResponse = {
  ok: boolean
  error?: string
  offer?: TransferOffer
  unhappy?: boolean
  markedNotForSale?: boolean
  withdrawn?: boolean
  stateChanged?: boolean
}

/**
 * 玩家回复报价。接受：球员转去对方（对方扣钱、占一个买进名额），我方收钱；拒绝：记录冷却，超高价报价会让球员短暂不满；
 * 可同时传入 markNotForSale=true 在拒绝时把该球员标记为「非卖品」。
 * buyer 是对方俱乐部的名单和账本（单机在 game 里，联机是服务器的共享名册）。
 */
export function respondToOffer(
  game: GameState,
  offerId: string,
  accept: boolean,
  now: number,
  buyer: MarketClub | undefined,
  season: number,
  markNotForSale = false,
  round = game.season?.round ?? 1,
): OfferResponse {
  const expired = expireOffers(game, now, { round })
  const offer = (game.transferOffers ?? []).find((item) => item.id === offerId)
  if (!offer) return { ok: false, error: '找不到这份报价', ...(expired ? { stateChanged: true } : {}) }
  if (offer.status !== 'pending') {
    return {
      ok: false,
      error: offer.status === 'expired' ? '报价已经过期' : (offer.note ?? '报价已经处理过了'),
      offer,
      ...(expired ? { stateChanged: true } : {}),
    }
  }
  if (!accept) {
    const unhappy = declineOffer(game, offer, 'rejected', now)
    let markedNotForSale = false
    if (markNotForSale && setPlayerNotForSale(game, offer.playerId, true).ok) {
      markedNotForSale = true
    }
    trimOffers(game)
    return { ok: true, offer, unhappy, ...(markedNotForSale ? { markedNotForSale: true } : {}) }
  }
  if (game.activeMatch) return { ok: false, error: '比赛进行中不能转会', ...(expired ? { stateChanged: true } : {}) }
  if (!transferWindowOpen(game)) return { ok: false, error: '转会窗口已关闭', ...(expired ? { stateChanged: true } : {}) }
  const player = game.roster.find((item) => item.id === offer.playerId)
  if (!player) return { ok: false, error: '球员已经不在队里', ...(expired ? { stateChanged: true } : {}) }
  if (youthTransferBlocked(player, now)) return { ok: false, error: '在营青年或提拔未满一周的青训球员不能转会', ...(expired ? { stateChanged: true } : {}) }
  if (isTsubasaPlayer(player)) return { ok: false, error: '足球小将联动球员不允许出售', ...(expired ? { stateChanged: true } : {}) }
  if (game.training[player.id] && !game.training[player.id].completed) return { ok: false, error: `${player.name} 正在培养，培养结束后才能转会`, ...(expired ? { stateChanged: true } : {}) }
  const buyOptions: AIBuyCheckOptions = { round, day: aiBuyDayOf(now, game.world?.clockShift ?? game.season?.clockShift ?? 0) }
  const withdrawNote = buyerOfferWithdrawNote(offer, buyer, season, buyOptions, player)
  if (!buyer || withdrawNote) {
    const note = withdrawNote ?? `${offer.clubName} 已不再参与 AI 转会报价，报价已撤回`
    offer.status = 'withdrawn'
    offer.resolvedAt = now
    offer.note = note
    trimOffers(game)
    return { ok: false, error: note, offer, withdrawn: true, stateChanged: true }
  }
  // 玩家接受报价时，只要 AI 仍有总/半程名额，即使当日（3 人）名额已用完也允许成交并预支明日名额（由 noteAIBuy 计入）。
  // 资金仅核对不可取消的在途竞拍等占用（buyer.committed），不把同俱乐部其他可撤回的玩家报价算成互相卡死。
  const reservedCommitments = buyer.committed ?? 0
  if (buyer.state.economy.balance - reservedCommitments < offer.amount) {
    return { ok: false, error: `${buyer.name} 当前资金已被其他待处理转会占用，暂无法支付`, ...(expired ? { stateChanged: true } : {}) }
  }
  const roster = game.roster.filter((item) => item.id !== player.id)
  if (roster.length < MIN_SQUAD) return { ok: false, error: `阵容必须保留至少 ${MIN_SQUAD} 人`, ...(expired ? { stateChanged: true } : {}) }
  const repaired = repairLineup(roster, game.lineup)
  if (!validateLineup(roster, repaired.lineup).valid) return { ok: false, error: '卖掉他之后无法组成合法阵容', ...(expired ? { stateChanged: true } : {}) }
  game.roster = roster
  game.lineup = repaired.lineup
  if (game.notForSalePlayerIds) {
    const remaining = game.notForSalePlayerIds.filter((id) => id !== player.id)
    if (remaining.length > 0) game.notForSalePlayerIds = remaining
    else delete game.notForSalePlayerIds
  }
  if (game.offerCooldowns?.byPlayer) delete game.offerCooldowns.byPlayer[player.id]
  if (game.autoSubs && validateAutoSubPlan(game.roster, game.lineup, game.autoSubs).length) {
    game.autoSubs = sanitizeAutoSubPlan(game.roster, game.lineup, game.autoSubs)
  }
  economyOf(game).balance += offer.amount
  creditTransferSale(game, offer.amount)
  joinAIClub(buyer, player, offer.amount, season, game.world, buyOptions)
  offer.status = 'accepted'
  offer.resolvedAt = now
  recordTransfer(game, player, buyer.name, offer.amount, 'offer', game.clubName, now, offer.value)
  for (const other of pendingOffers(game)) {
    if (other.playerId !== player.id) continue
    other.status = 'withdrawn'
    other.resolvedAt = now
    other.note = '球员已经转走'
  }
  withdrawCompetingAIOffers(game, buyer, buyer.id, season, now, { round, boughtPlayer: player, acceptedOffer: offer })
  trimOffers(game)
  return { ok: true, offer }
}

/** 单机：本联赛的 AI 球队 + 存档里的账本。 */
export function localMarketClubs(game: GameState): MarketClub[] {
  if (!game.world || !game.aiClubs) return []
  return game.aiTeams.flatMap((team) => {
    const state = game.aiClubs?.[team.id]
    const club = game.world?.clubs.find((item) => item.id === team.id)
    return state ? [{ id: team.id, name: team.name, tier: club?.tier ?? team.tier ?? 'division2', team, state }] : []
  })
}

/**
 * 单机每轮结束后：AI 互相挖人（本联赛内）、给玩家报价、收掉过期报价。
 * 挖走的招牌球星同时从世界球队的招牌名单里拿掉。
 */
export function runLocalTransfers(game: GameState, round: number, now: number): void {
  const clubs = localMarketClubs(game)
  expireOffers(game, now, clubs.length ? { clubs, season: game.season.index, round } : undefined)
  if (!transferWindowOpen(game)) return
  if (!clubs.length) return
  const season = game.season.index
  // 挖人也不能花掉未回复报价预留的资金；报价占资金但不占名额/阵容席位。
  const commitments = collectAIOfferCommitments(game, now)
  const poachClubs = clubs.map((club) => {
    const committed = commitments.get(club.id) ?? 0
    return committed > 0 ? { ...club, committed } : club
  })
  aiPoachRound({
    clubs: poachClubs, season, round, seed: game.seed, now, clockShift: game.world?.clockShift ?? game.season?.clockShift ?? 0, appearances: game.appearances,
    onMove: (move, player) => {
      const buyerName = clubs.find(club => club.id === move.buyerId)!.name
      const sellerName = clubs.find(club => club.id === move.sellerId)!.name
      recordTransfer(game, player, buyerName, move.amount, 'club', sellerName, now)
      const seller = game.world?.clubs.find((club) => club.id === move.sellerId)
      if (seller) seller.starPlayerIds = seller.starPlayerIds.filter((id) => id !== move.playerId)
      const buyerClub = clubs.find((club) => club.id === move.buyerId)
      registerAIStar(game.world, move.buyerId, buyerClub?.team, player)
      withdrawCompetingAIOffers(game, buyerClub, move.buyerId, season, now, { round, boughtPlayer: player })
    },
  })
  generateAIOffers({ game, clubs, season, round, now, seed: game.seed })
}
