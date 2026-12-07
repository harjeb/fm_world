/**
 * AI 俱乐部的转会行为：互相挖人、向玩家球队报价，以及玩家回复报价。
 *
 * - 买进名额：AI 每赛季最多买进的人数按赛季放开（S1–S3 每队 5 人，S4 起 10 人；竞拍、签自由球员、挖人都算，见 transfer-rules.ts）。
 * - 挖人：AI 按需（缺位置 / 同位置明显更强 / 人手不够，沿用 aiBidFor 的判断）向同级或更低级别的
 *   AI 球队报价；卖方按主力 / 年龄 / 最近出场 / 溢价决定放不放人。
 * - 给玩家报价：同样按需挑人、按这名球员在玩家队里的地位出价，4 个游戏日（现实 24 小时）内不回复算拒绝。
 *   每轮最多新发 1 份、待处理上限 3 份、同一球员同时最多 1 份；被拒或过期后 48 小时内不再被任何 AI 报价，同家 AI 本赛季不重复询价；
 *   设为「非卖品」或正处于不满状态的球员不会被报价；仅超高价报价（轮换/替补 ≥ 1.6 倍身价，主力 ≥ 1.8 倍）被拒才触发 4 小时 50% 精力恢复减速。
 * 这里不碰存档的读写方式：单机传 game 里的球队和账本，服务器传共享名册和共享账本。
 */
import type { AIClubState, AITeam, GameState, Player, TierId, TransferOffer } from './types.ts'
import { recordTransfer } from './transfer-news.ts'
import { analyzeAIDepth } from './ai-depth.ts'
import { caOf } from './ca.ts'
import { AI_SQUAD_LIMIT, aiBidFor, aiTransferCashBudget, recordAISigning, registerAIStar, strongestFirst } from './ai-club.ts'
import { untrainedPlayer } from './cards.ts'
import { basePlayerMarketValue, playerMarketValue } from './pricing.ts'
import { MIN_SQUAD, refreshAILineup, repairLineup, validateLineup } from './squad.ts'
import { aiAvailabilityFromGame, aiPlayerFitsStartingGap, aiS5EmergencyGapSlots, aiS5StartingGapSlots, type AITeamAvailability } from './ai-competitiveness.ts'
import { bestMarketValue, sellerSquadError, transferWindowOpen } from './market.ts'
import { youthTransferBlocked } from './youth.ts'
import { isTsubasaPlayer } from './data/tsubasa-specials.ts'
import { sanitizeAutoSubPlan, validateAutoSubPlan } from './match/management.ts'
import { derivedRng, splitSeed } from './rng.ts'
import { economyOf } from './economy.ts'
import { creditTransferSale } from './board.ts'
import { aiCommittedFunds, type AITransferCommitment } from './ai-transfer-commitments.ts'
import {
  HIGH_OFFER_RATIO,
  MAX_OFFERS_PER_ROUND,
  MAX_PENDING_OFFERS,
  OFFER_PLAYER_COOLDOWN_MS,
  OFFER_RESPONSE_MS,
  STARTER_HIGH_OFFER_RATIO,
  UNHAPPY_ENERGY_RATE,
  UNHAPPY_HOURS,
  aiBuysLeft,
  aiUntouchableIds,
  assessRelease,
  makeUnhappy,
  noteAIBuy,
  releaseChance,
  releaseRoll,
} from './transfer-rules.ts'

/** 参与转会的一家 AI 俱乐部：名单 + 账本。 */
export type MarketClub = { id: string; name: string; tier: TierId; team: AITeam; state: AIClubState; committed?: number; pendingSignings?: Player[]; availability?: AITeamAvailability; commitments?: readonly AITransferCommitment[] }

const TIER_RANK: Record<TierId, number> = { division2: 1, division1: 2, champions: 3 }
const roundPrice = (value: number): number => Math.round(value / 1000) * 1000
const caOfPlayer = (p: Player) => caOf(p.baseAttrs ?? p.attrs, p.positions.GK > 0)
const plannedSquad = (club: MarketClub) => {
  const seen = new Set(club.team.players.map(p => p.id))
  const extra = (club.pendingSignings ?? []).filter(p => !seen.has(p.id))
  return [...club.team.players, ...extra]
}

function repairTeam(team: AITeam): void {
  const repaired = repairLineup(team.players, team.lineup)
  if (validateLineup(team.players, repaired.lineup).valid) team.lineup = repaired.lineup
}

/** 一名球员进 AI 球队：名单、阵容、账本（扣钱、记进签约名单、占一个买进名额）。 */
export function joinAIClub(buyer: MarketClub, player: Player, amount: number, season: number, world?: Pick<import('./types.ts').WorldState, 'clubs' | 'starAges'>): void {
  const clean = untrainedPlayer(player)
  delete clean.contract
  delete clean.unhappy
  buyer.team.players = [...buyer.team.players.filter((item) => item.id !== clean.id), clean]
  registerAIStar(world, buyer.id, buyer.team, clean)
  // 新援要能进首发：只修“不合法”的阵容会让他一直坐在名单外。
  refreshAILineup(buyer.team)
  recordAISigning(buyer.state, clean, amount)
  noteAIBuy(buyer.state, season)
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
 * AI 之间挖人（转会窗口内每轮调用一次）。每家有名额、有需要的 AI 独立选人，
 * 只挖同级或更低级别球队的人；卖方按放人规则掷骰。一轮最多 maxMoves 笔。
 */
export function aiPoachRound(input: {
  clubs: MarketClub[]
  season: number
  round: number
  seed: number
  appearances?: Record<string, number[]>
  maxMoves?: number
  onMove?: (move: PoachMove, player: Player) => void
}): PoachMove[] {
  const { clubs, season, round } = input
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
    const squad = plannedSquad(buyer)
    const gapSlots = buyer.availability?.known ? aiS5StartingGapSlots(season, { ...buyer.team, players: squad }, buyer.availability.available) : []
    const buysLeft = aiBuysLeft(buyer.state, season, new Set((buyer.pendingSignings ?? []).map(p => p.id)).size, { round, emergency: gapSlots.length > 0 })
    if (!buysLeft || squad.length >= AI_SQUAD_LIMIT) continue
    const depth = analyzeAIDepth({ ...buyer.team, players: squad })
    // 补位报价/竞拍尚未落地时，不提前按已齐两套去挖补强目标。
    if (!depth.missing && squad.length > buyer.team.players.length && analyzeAIDepth(buyer.team).missing > 0) continue
    for (const { seller, player, price, value, terms, depthShortage } of listed) {
      if (seller === buyer || TIER_RANK[seller.tier] > TIER_RANK[buyer.tier] || !seller.team.players.includes(player)) continue
      if (!aiPlayerFitsStartingGap(buyer.team, player, gapSlots)) continue
      const amount = price
      if (!aiBidFor({ state: buyer.state, tier: buyer.tier, player: untrainedPlayer(player), squad, depth, value, minimum: amount, buysLeft, committed: buyer.committed })) continue
      const sellerDepth = analyzeAIDepth(seller.team)
      if (sellerSquadError(seller.team, player, sellerDepth) || (!depthShortage && !sellerDepth.expendable.has(player.id))) continue
      if (!releaseRoll(splitSeed(input.seed, `poach-${season}-${round}-${buyer.id}`), player.id, amount, releaseChance(terms, amount))) continue
      leaveAIClub(seller, player, amount)
      joinAIClub(buyer, player, amount, season)
      const move = { buyerId: buyer.id, sellerId: seller.id, playerId: player.id, playerName: player.name, amount }
      moves.push(move)
      input.onMove?.(move, player)
      break
    }
  }
  return moves
}

/* ---------- 给玩家球队的报价 ---------- */

/** 玩家队里这名球员的地位和俱乐部要价（AI 出价时参考）。 */
export function humanSaleTerms(game: Pick<GameState, 'lineup' | 'appearances'>, player: Player) {
  return assessRelease({ player, lineup: game.lineup, minutes: game.appearances?.[player.id], value: playerMarketValue(player) })
}

export function pendingOffers(game: Pick<GameState, 'transferOffers'>): TransferOffer[] {
  return (game.transferOffers ?? []).filter((offer) => offer.status === 'pending')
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

  let first: TransferOffer | null = null
  let created = 0
  for (const buyer of buyers) {
    if (created >= remainingSlots) break
    const orders = pending.filter(o => o.clubId === buyer.id)
    const promised = orders.flatMap(o => game.roster.find(p => p.id === o.playerId) ?? [])
    const squad = [...plannedSquad(buyer), ...promised.filter(p => !plannedSquad(buyer).some(q => q.id === p.id))]
    const gapSlots = buyer.availability?.known ? aiS5StartingGapSlots(season, { ...buyer.team, players: squad }, buyer.availability.available) : []
    const buysLeft = aiBuysLeft(buyer.state, season, squad.length - buyer.team.players.length, { round, emergency: gapSlots.length > 0 })
    if (!buysLeft || squad.length >= AI_SQUAD_LIMIT) continue
    const committed = (buyer.committed ?? 0) + orders.reduce((s, o) => s + o.amount, 0)
    const depth = analyzeAIDepth({ ...buyer.team, players: squad })
    // 补位报价/竞拍尚未落地时，不提前按已齐两套去向玩家求购补强目标。
    if (!depth.missing && squad.length > buyer.team.players.length && analyzeAIDepth(buyer.team).missing > 0) continue
    const budget = aiTransferCashBudget(buyer.state, buyer.tier, committed, depth)
    const ranked = targets
      .filter((t) => !pendingPlayerIds.has(t.player.id)
        && !promised.includes(t.player)
        && !isClubInOfferCooldown(game, buyer.id, t.player.id, season)
        && aiPlayerFitsStartingGap(buyer.team, t.player, gapSlots)
        && (!depth.missing || depth.improves(t.player)))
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
      if (!aiBidFor({ state: buyer.state, tier: buyer.tier, player: untrainedPlayer(player), squad, depth, value, minimum: value, committed, buysLeft })) continue
      const offer: TransferOffer = { id, clubId: buyer.id, clubName: buyer.name, tier: buyer.tier, playerId: player.id, playerName: player.name,
        amount: price, value, createdAt: now, expiresAt: now + OFFER_RESPONSE_MS, status: 'pending' }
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

/** 过期 / 窗口关闭 / 球员已经不在队里的报价收掉；过期的高价报价同样会让球员不满。 */
export function expireOffers(game: GameState, now: number): boolean {
  let changed = false
  const windowOpen = transferWindowOpen(game)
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
    } else if (offer.expiresAt <= now) {
      declineOffer(game, offer, 'expired', offer.expiresAt)
      changed = true
    } else if (!windowOpen) {
      offer.status = 'withdrawn'
      offer.resolvedAt = now
      offer.note = '转会窗口关闭，对方撤回了报价'
      changed = true
    }
  }
  if (changed) trimOffers(game)
  return changed
}

export type OfferResponse = { ok: boolean; error?: string; offer?: TransferOffer; unhappy?: boolean; markedNotForSale?: boolean }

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
  expireOffers(game, now)
  const offer = (game.transferOffers ?? []).find((item) => item.id === offerId)
  if (!offer) return { ok: false, error: '找不到这份报价' }
  if (offer.status !== 'pending') return { ok: false, error: offer.status === 'expired' ? '报价已经过期' : (offer.note ?? '报价已经处理过了'), offer }
  if (!accept) {
    const unhappy = declineOffer(game, offer, 'rejected', now)
    let markedNotForSale = false
    if (markNotForSale && setPlayerNotForSale(game, offer.playerId, true).ok) {
      markedNotForSale = true
    }
    trimOffers(game)
    return { ok: true, offer, unhappy, ...(markedNotForSale ? { markedNotForSale: true } : {}) }
  }
  if (game.activeMatch) return { ok: false, error: '比赛进行中不能转会' }
  if (!transferWindowOpen(game)) return { ok: false, error: '转会窗口已关闭' }
  const player = game.roster.find((item) => item.id === offer.playerId)
  if (!player) return { ok: false, error: '球员已经不在队里' }
  if (youthTransferBlocked(player, now)) return { ok: false, error: '在营青年或提拔未满一周的青训球员不能转会' }
  if (isTsubasaPlayer(player)) return { ok: false, error: '足球小将联动球员不允许出售' }
  if (game.training[player.id] && !game.training[player.id].completed) return { ok: false, error: `${player.name} 正在培养，培养结束后才能转会` }
  if (!buyer) return { ok: false, error: '对方球队不存在' }
  const gapSlots = buyer.availability?.known ? aiS5StartingGapSlots(season, { ...buyer.team, players: plannedSquad(buyer) }, buyer.availability.available) : []
  if (!aiPlayerFitsStartingGap(buyer.team, player, gapSlots)) {
    return { ok: false, error: `${buyer.name} 目前只接受能填补首发缺位的球员` }
  }
  // 联机传入已剔除本笔报价、按成交优先顺序保留的其他承诺。
  if (aiBuysLeft(buyer.state, season, buyer.commitments?.length ?? 0, { round, emergency: gapSlots.length > 0 }) <= 0) {
    return { ok: false, error: `${buyer.name} 本赛季的买人名额已经用完` }
  }
  const otherCommitments = buyer.commitments ? aiCommittedFunds(buyer.commitments)
    : (buyer.committed ?? 0) + pendingOffers(game).filter(o => o.id !== offer.id && o.clubId === buyer.id).reduce((sum, o) => sum + o.amount, 0)
  if (buyer.state.economy.balance - otherCommitments < offer.amount) return { ok: false, error: `${buyer.name} 现在付不起这笔钱了` }
  if (buyer.team.players.length + (buyer.commitments?.length ?? 0) >= AI_SQUAD_LIMIT) return { ok: false, error: `${buyer.name} 阵容已满` }
  const roster = game.roster.filter((item) => item.id !== player.id)
  if (roster.length < MIN_SQUAD) return { ok: false, error: `阵容必须保留至少 ${MIN_SQUAD} 人` }
  const repaired = repairLineup(roster, game.lineup)
  if (!validateLineup(roster, repaired.lineup).valid) return { ok: false, error: '卖掉他之后无法组成合法阵容' }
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
  joinAIClub(buyer, player, offer.amount, season, game.world)
  offer.status = 'accepted'
  offer.resolvedAt = now
  recordTransfer(game, player, buyer.name, offer.amount, 'offer', game.clubName, now, offer.value)
  for (const other of pendingOffers(game)) {
    if (other.playerId !== player.id) continue
    other.status = 'withdrawn'
    other.resolvedAt = now
    other.note = '球员已经转走'
  }
  trimOffers(game)
  return { ok: true, offer }
}

/** 单机：本联赛的 AI 球队 + 存档里的账本。 */
export function localMarketClubs(game: GameState): MarketClub[] {
  if (!game.world || !game.aiClubs) return []
  return game.aiTeams.flatMap((team) => {
    const state = game.aiClubs?.[team.id]
    const club = game.world?.clubs.find((item) => item.id === team.id)
    return state ? [{ id: team.id, name: team.name, tier: club?.tier ?? team.tier ?? 'division2', team, state, availability: aiAvailabilityFromGame(game, team, Date.now()) }] : []
  })
}

/**
 * 单机每轮结束后：AI 互相挖人（本联赛内）、给玩家报价、收掉过期报价。
 * 挖走的招牌球星同时从世界球队的招牌名单里拿掉。
 */
export function runLocalTransfers(game: GameState, round: number, now: number): void {
  expireOffers(game, now)
  if (!transferWindowOpen(game)) return
  const clubs = localMarketClubs(game)
  if (!clubs.length) return
  const season = game.season.index
  aiPoachRound({
    clubs, season, round, seed: game.seed, appearances: game.appearances,
    onMove: (move, player) => {
      const buyerName = clubs.find(club => club.id === move.buyerId)!.name
      const sellerName = clubs.find(club => club.id === move.sellerId)!.name
      recordTransfer(game, player, buyerName, move.amount, 'club', sellerName, now)
      const seller = game.world?.clubs.find((club) => club.id === move.sellerId)
      if (seller) seller.starPlayerIds = seller.starPlayerIds.filter((id) => id !== move.playerId)
      const buyerClub = clubs.find((club) => club.id === move.buyerId)
      registerAIStar(game.world, move.buyerId, buyerClub?.team, player)
    },
  })
  generateAIOffers({ game, clubs, season, round, now, seed: game.seed })
}
