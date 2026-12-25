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
import { tycoonWillingnessMultiplier } from './ai-tycoon.ts'
import { analyzeAIDepth } from './ai-depth.ts'
import { PLAYABLE_PROFICIENCY, caOf } from './ca.ts'
import { detailedPositionValue, mainDetailedPosition } from './detailed-positions.ts'
import { AI_SQUAD_LIMIT, aiBidFor, aiMaxBid, aiTransferCashBudget, isRealStar, primaryPosition, recordAISigning, registerAIStar } from './ai-club.ts'
import { untrainedPlayer } from './cards.ts'
import { basePlayerMarketValue } from './pricing.ts'
import { MIN_SQUAD, refreshAILineup, repairLineup, validateLineup } from './squad.ts'
import { aiAvailabilityFromGame, type AITeamAvailability } from './ai-competitiveness.ts'
import { aiRecruitmentContext, rankAIRecruitmentCandidates, settledLocalRecruitmentRound } from './ai-recruitment.ts'
import { rankSuperAiCandidates, type SuperAiTarget } from './super-ai.ts'
import { bestMarketValue, sellerSquadError, transferWindowOpen } from './market.ts'
import type { MarketValueGame } from './market-valuation.ts'
import { youthTransferBlocked } from './youth.ts'
import { applySatisfactionReleaseEvent, endSatisfactionMembership, isHigherTierBuyer, noteSatisfactionBlockedOffer, releaseOfferEvidence } from './satisfaction-game.ts'
import { isTsubasaPlayer } from './data/tsubasa-specials.ts'
import { isRetiringThisSeason, retiringLockReason } from './retirement.ts'
import { derivedRng, splitSeed } from './rng.ts'
import { economyOf } from './economy.ts'
import { FFP_START_SEASON, aiFfpAllowsSigning, breakYouthLoyalty } from './ffp.ts'
import { TIER_RANK, negotiationDemands } from './negotiation.ts'
import { aiAcquisitionCapValue } from './market-valuation.ts'
import { wageForPlayer } from './wages.ts'
import { isPlayerOnRelationshipStrike } from './satisfaction-game.ts'
import { executePlayerSaleToAI, playerTransferStatusOf, setPlayerTransferStatus } from './transfer-selling.ts'
import { aiRenewContractsRound, ensureAIClubContracts, runAIBosmanTargetsOnPlayer } from './transfer-contracts-loans.ts'
import { aiOfferCommitmentId, aiOfferCommitments, commitmentsAheadOfOffer, type AITransferCommitment } from './ai-transfer-commitments.ts'
import {
  type AIBuyCheckOptions,
  AI_HALF_SEASON_BUY_LIMIT_SEASON,
  HIGH_OFFER_RATIO,
  MAX_OFFERS_PER_ROUND,
  MAX_PENDING_OFFERS,
  OFFER_RESPONSE_MS,
  STARTER_HIGH_OFFER_RATIO,
  UNHAPPY_ENERGY_RATE,
  UNHAPPY_HOURS,
  VETERAN_MIN_AGE,
  aiBuyDayForRound,
  aiBuyDayOf,
  aiBuysLeft,
  aiPeriodBuysLeft,
  aiSaleReplacementCreditsOf,
  aiStarterSalesOf,
  aiUntouchableIds,
  antiFlipCapForPlayer,
  applySolidarityTax,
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
  availability?: AITeamAvailability
  commitments?: readonly AITransferCommitment[]
  committed?: number
  pendingSignings?: Player[]
  /** 该 AI 俱乐部当前发给其他玩家且尚未回复的报价数量（避免单名额并发挂出大量失效报价）。 */
  pendingOfferCount?: number
}

const roundPrice = (value: number): number => Math.round(value / 1000) * 1000
const caOfPlayer = (p: Player) => caOf(p.baseAttrs ?? p.attrs, p.positions.GK > 0)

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
  clean.contract = {
    clubId: buyer.id,
    wage: clean.contract?.wage ?? wageForPlayer(clean),
    expiresSeason: season + 3,
  }
  clean.acquiredMeta = {
    acquiredFee: Math.max(0, Math.round(amount)),
    acquiredSeason: season,
    acquiredRound: 1,
  }
  delete clean.unhappy
  delete clean.transferSettings
  delete clean.loan
  delete clean.valuationSince
  buyer.team.players = [...buyer.team.players.filter((item) => item.id !== clean.id), clean]
  registerAIStar(world, buyer.id, buyer.team, clean)
  // 新援要能进首发：只修“不合法”的阵容会让他一直坐在名单外。
  refreshAILineup(buyer.team)
  recordAISigning(buyer.state, clean, amount)
  noteAIBuy(buyer.state, season, buyOptions)
}

/** 一名球员离开 AI 球队：名单、阵容、招牌球星、还没并进名单的签约、忠臣锁定解除与补缺需求（并扣除 8% 团结税）。 */
export function leaveAIClub(seller: MarketClub, player: Player, amount: number): { tax: number; net: number } {
  breakYouthLoyalty(player)
  seller.team.players = seller.team.players.filter((item) => item.id !== player.id)
  seller.team.starPlayerIds = seller.team.starPlayerIds.filter((id) => id !== player.id)
  seller.team.playerNames = seller.team.playerNames.filter((name) => name !== player.name)
  seller.state.signings = seller.state.signings.filter((item) => item.id !== player.id)
  if (seller.state.fireSalePlayerIds) seller.state.fireSalePlayerIds = seller.state.fireSalePlayerIds.filter((id) => id !== player.id)
  seller.state.replacementNeeds = [
    ...(seller.state.replacementNeeds ?? []),
    { position: primaryPosition(player), season: player.acquiredMeta?.acquiredSeason ?? 1, untilRound: 38 },
  ].slice(-8)
  const { tax, net } = applySolidarityTax(amount)
  seller.state.economy.balance += net
  repairTeam(seller.team)
  return { tax, net }
}

export type PoachMove = { buyerId: string; sellerId: string; playerId: string; playerName: string; amount: number; taxBurned?: number }

/** 每轮 AI 互挖默认成交上限，避免全服阵容过度高频洗牌冲毁培养卡与余粮。 */
export const DEFAULT_AI_POACH_MAX_MOVES = 10
/** S5+ AI 互挖真实球星存在有效竞价对手时的抬价权重与封顶系数。 */
export const AI_POACH_BID_WAR_WEIGHT = 0.45
export const AI_POACH_BID_WAR_MAX_MULTIPLIER = 1.35
export const AI_POACH_BID_WAR_VALUE_CAP = 2.4
const AI_POACH_BID_WAR_MIN_RIVAL_BALANCE = 30_000_000

/**
 * AI 之间挖人（转会窗口内每轮调用一次）。每家有名额、有需要的 AI 独立选人；
 * 允许低级别球队挖高级别球队的人，卖方仍按放人规则掷骰。一轮最多 maxMoves 笔（默认 10 笔）。
 */
export function aiPoachRound(input: {
  clubs: MarketClub[]
  season: number
  round: number
  now?: number
  clockShift?: number
  seed: number
  appearances?: Record<string, number[]>
  maxMoves?: number
  onMove?: (move: PoachMove, player: Player) => void
  /** 超级AI 买家的目标清单：有清单的买家只按清单顺序买（空清单 = 本轮不买），没有清单的买家走普通 AI 逻辑。 */
  superAiTargets?: ReadonlyMap<string, readonly SuperAiTarget[]>
}): PoachMove[] {
  const { clubs, season, round, now = Date.now() } = input
  const buyOptions: AIBuyCheckOptions = { round, day: aiBuyDayForRound(round, input.now, input.clockShift) }
  const moves: PoachMove[] = []
  const buyers = [...clubs].sort((a, b) => a.id.localeCompare(b.id))
  const rng = derivedRng(input.seed, 'poach-order', season, round)
  for (let i = buyers.length - 1; i > 0; i--) { const j = rng.int(i + 1); [buyers[i], buyers[j]] = [buyers[j], buyers[i]] }
  const eligibleBuyers = buyers.filter((buyer) =>
    buyer.team.players.length < AI_SQUAD_LIMIT
    && (
      aiBuysLeft(buyer.state, season, buyer.pendingSignings?.length ?? 0, buyOptions) > 0
      || aiSaleReplacementCreditsOf(buyer.state, season) > (buyer.pendingSignings?.length ?? 0)
    ))
  if (!eligibleBuyers.length) return moves

  // 每轮对卖方计算一次；仅当卖方在本轮发生变动时才按需重算其深度。
  const sellerDepths = new Map<string, ReturnType<typeof analyzeAIDepth>>()
  const dirtySellers = new Set<string>()
  const movedOut = new Set<string>()
  const listed = clubs.flatMap(seller => {
    const depth = analyzeAIDepth(seller.team)
    sellerDepths.set(seller.id, depth)
    const untouchables = aiUntouchableIds(seller.team, undefined, season)
    const sellerOutflow = aiStarterSalesOf(seller.state, season, buyOptions.day ?? aiBuyDayOf(now, input.clockShift ?? 0))
    const starterIds = new Set(seller.team.lineup.starters.map(s => s.playerId))
    const lastTier = seller.state.ffp?.history.at(-1)?.tierLevel ?? 0
    const intentionalPush = Boolean(seller.state.paidInvestment?.titlePush)
      && seller.state.economy.balance >= 35_000_000
      && !(seller.state.economy.ffpTaxArrears && seller.state.economy.ffpTaxArrears > 0)
    return seller.team.players.flatMap(player => {
      if (sellerSquadError(seller.team, player, depth)) return []
      const value = basePlayerMarketValue(player, season)
      const untouchable = untouchables.has(player.id)
      const depthShortage = !depth.expendable.has(player.id)
      const fireSale = Boolean(seller.state.fireSalePlayerIds?.includes(player.id))
      const ffpPressure = !fireSale && !intentionalPush && lastTier >= 2
      const clubCrisis = lastTier >= 4 || (lastTier >= 3 && !intentionalPush)
      const remaining = player.contract?.expiresSeason !== undefined ? player.contract.expiresSeason - season : undefined
      const contractLastYear = remaining !== undefined && remaining <= 1
      const hasClause = Boolean(player.contract?.releaseClause && player.contract.releaseClause > 0)
      const richRetention = intentionalPush || (seller.state.ffp?.seasonTargetCap ?? 0) >= 937_500 || seller.state.economy.balance >= 100_000_000
      const protectAge = intentionalPush ? VETERAN_MIN_AGE + 3 : richRetention ? VETERAN_MIN_AGE + 2 : VETERAN_MIN_AGE
      const trainedStarterProtected = intentionalPush
        && starterIds.has(player.id)
        && (player.age ?? 24) < VETERAN_MIN_AGE + 2
        && caOf(player.attrs, player.positions.GK > 0) >= 1600
      if (
        season >= FFP_START_SEASON
        && starterIds.has(player.id)
        && ((isRealStar(player) && (player.age ?? 24) < protectAge) || trainedStarterProtected)
        && !fireSale
        && !ffpPressure
        && !clubCrisis
        && !contractLastYear
        && !hasClause
      ) {
        return []
      }
      const terms = assessRelease({
        player,
        lineup: seller.team.lineup,
        minutes: input.appearances?.[player.id],
        value,
        depthShortage,
        untouchable,
        fireSale,
        ffpPressure,
        clubCrisis,
        seasonIndex: season,
        round,
        starterOutflowSeason: sellerOutflow.seasonCount,
        starterOutflowDay: sellerOutflow.dayCount,
      })
      return terms.asking === null ? [] : [{ seller, source: player, player: untrainedPlayer(player), price: terms.asking, value, terms, ca: caOfPlayer(player), depthShortage }]
    })
  })
  const roundMoveLimit = input.maxMoves ?? DEFAULT_AI_POACH_MAX_MOVES
  for (const buyer of eligibleBuyers) {
    if (moves.length >= roundMoveLimit) break
    const context = aiRecruitmentContext({ ...buyer, season, settledRound: round, now, buyDay: buyOptions.day })
    if (!context.maxBuysLeft || context.projected.length >= AI_SQUAD_LIMIT) continue
    const superTargets = input.superAiTargets?.get(buyer.id)
    // 补位报价/竞拍尚未落地时，不提前按已齐两套去挖补强目标。
    if (!superTargets && !context.usesPriorities && !context.depth.missing && context.currentDepth.missing > 0) continue
    const pool = listed.filter(({ seller, source }) =>
      seller !== buyer && !movedOut.has(`${seller.id}:${source.id}`))
    const ranked = superTargets
      ? rankSuperAiCandidates(superTargets, pool, context.projectedIds)
      : rankAIRecruitmentCandidates(context, pool)
    for (const { candidate: { seller, source, player, price, value, terms, depthShortage }, priority } of ranked) {
      if (season >= FFP_START_SEASON) {
        if (!aiFfpAllowsSigning(buyer.state, player, priority === 'starter' || priority === 'backup')) continue
        const demands = negotiationDemands({ seed: input.seed, season: { index: season } as GameState['season'] }, player)
        if (demands.minTier && TIER_RANK[demands.minTier] > TIER_RANK[buyer.tier]) continue
      }
      const amount = price
      if (superTargets) {
        // 超级AI：目标与心理价位由 LLM 决定，但资金上限与普通 AI 完全一致。
        if (context.buysLeft(player) <= 0) continue
        if (amount > aiMaxBid(buyer.state, buyer.tier, value, context.committedFunds + (buyer.committed ?? 0))) continue
      } else if (!aiBidFor({ state: buyer.state, tier: buyer.tier, player, squad: context.projected,
        depth: context.depth, get squadStats() { return context.squadStats }, value, minimum: amount, buysLeft: context.buysLeft(player), committed: context.committedFunds + (buyer.committed ?? 0), priority })) continue
      if (dirtySellers.has(seller.id)) {
        const sellerDepth = analyzeAIDepth(seller.team)
        sellerDepths.set(seller.id, sellerDepth)
        dirtySellers.delete(seller.id)
        if (sellerSquadError(seller.team, source, sellerDepth) || (!depthShortage && !sellerDepth.expendable.has(player.id))) continue
      } else {
        const sellerDepth = sellerDepths.get(seller.id)!
        if (!depthShortage && !sellerDepth.expendable.has(player.id)) continue
      }
      if (!releaseRoll(splitSeed(input.seed, `poach-${season}-${round}-${buyer.id}`), player.id, amount, releaseChance(terms, amount))) continue
      let finalAmount = amount
      if (!superTargets && season >= FFP_START_SEASON && isRealStar(player)) {
        const demands = negotiationDemands({ seed: input.seed, season: { index: season } as GameState['season'] }, player)
        const buyerCap = aiMaxBid(buyer.state, buyer.tier, value, context.committedFunds + (buyer.committed ?? 0))
        const hardWarCap = Math.min(
          buyerCap,
          roundPrice(amount * AI_POACH_BID_WAR_MAX_MULTIPLIER),
          roundPrice(value * AI_POACH_BID_WAR_VALUE_CAP),
        )
        if (hardWarCap > amount) {
          const pos = primaryPosition(player)
          const candCa = caOfPlayer(player)
          let maxRivalCap = 0
          for (const rival of eligibleBuyers) {
            if (rival === buyer || rival === seller) continue
            if (rival.state.economy.balance < AI_POACH_BID_WAR_MIN_RIVAL_BALANCE) continue
            if (TIER_RANK[rival.tier] < TIER_RANK[buyer.tier] && rival.tier === 'division2') continue
            if (rival.team.players.length >= AI_SQUAD_LIMIT || aiBuysLeft(rival.state, season, rival.pendingSignings?.length ?? 0, buyOptions) <= 0) continue
            if (demands.minTier && TIER_RANK[demands.minTier] > TIER_RANK[rival.tier]) continue
            if (!aiFfpAllowsSigning(rival.state, player, true)) continue
            const samePos = rival.team.players.filter(x => primaryPosition(x) === pos)
            const weakestCa = samePos.length ? Math.min(...samePos.map(caOfPlayer)) : 0
            if (samePos.length >= 2 && candCa < weakestCa + 3) continue
            const rCap = aiMaxBid(rival.state, rival.tier, value, rival.committed ?? 0)
            if (rCap > maxRivalCap) maxRivalCap = rCap
          }
          if (maxRivalCap > amount) {
            const battleTop = Math.min(hardWarCap, maxRivalCap)
            const raised = roundPrice(amount + (battleTop - amount) * AI_POACH_BID_WAR_WEIGHT)
            if (raised > amount && raised <= hardWarCap) finalAmount = raised
          }
        }
      }
      const { tax } = leaveAIClub(seller, source, finalAmount)
      joinAIClub(buyer, player, finalAmount, season, undefined, { ...buyOptions, useReplacementCredit: context.usesReplacementCredit(player) })
      if (buyer.state.replacementNeeds?.length) {
        const signedPos = primaryPosition(player)
        const needIdx = buyer.state.replacementNeeds.findIndex((need) => need.season === season && need.position === signedPos)
        if (needIdx >= 0) buyer.state.replacementNeeds.splice(needIdx, 1)
      }
      movedOut.add(`${seller.id}:${source.id}`)
      dirtySellers.add(seller.id)
      dirtySellers.add(buyer.id)
      const move = { buyerId: buyer.id, sellerId: seller.id, playerId: player.id, playerName: player.name, amount: finalAmount, taxBurned: tax }
      moves.push(move)
      input.onMove?.(move, source)
      break
    }
  }
  return moves
}

/* ---------- 给玩家球队的报价 ---------- */

/** 玩家队里这名球员的地位、动态身价与参考要价（AI 出价时参考）。 */
export function humanSaleTerms(game: MarketValueGame & Pick<GameState, 'lineup' | 'appearances'>, player: Player) {
  return assessRelease({
    player,
    lineup: game.lineup,
    minutes: game.appearances?.[player.id],
    value: bestMarketValue(game, player),
    seasonIndex: game.world?.seasonIndex ?? game.season?.index,
    round: game.season?.round,
  })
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
export function isPlayerNotForSale(game: Pick<GameState, 'notForSalePlayerIds' | 'roster'>, playerId: string): boolean {
  const player = game.roster?.find((item) => item.id === playerId)
  if (player) return playerTransferStatusOf(game, player) === 'not-for-sale'
  return Boolean(game.notForSalePlayerIds?.includes(playerId))
}

/** 设置或取消玩家指定球员的「非卖品」标记（同步 S5 4 档转会状态）。 */
export function setPlayerNotForSale(
  game: GameState,
  playerId: string,
  notForSale: boolean,
): { ok: boolean; error?: string; playerId?: string; notForSale?: boolean } {
  const res = setPlayerTransferStatus(game, playerId, notForSale ? 'not-for-sale' : 'open')
  if (!res.ok) return { ok: false, error: res.error }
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

function recordOfferCooldown(game: GameState, offer: Pick<TransferOffer, 'clubId' | 'playerId'>, _at: number): void {
  const season = game.season?.index ?? 1
  const store = (game.offerCooldowns ??= {})
  // 仅屏蔽本赛季已遭拒绝/过期的该家 AI 俱乐部，不再全局封锁其他 AI 俱乐部或超级 AI 对该球员报价。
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
export function generateAIOffers(input: { game: GameState; clubs: MarketClub[]; season: number; round: number; now: number; seed: number; superAiTargets?: ReadonlyMap<string, readonly SuperAiTarget[]> }): TransferOffer | null {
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
    .filter((player) => {
      const status = playerTransferStatusOf(game, player)
      const onStrike = isPlayerOnRelationshipStrike(game, player.id)
      return !isTsubasaPlayer(player)
        && !isRetiringThisSeason(season, player)
        && !youthTransferBlocked(player, now)
        && !player.loan
        && !(game.training[player.id] && !game.training[player.id].completed)
        && !pendingPlayerIds.has(player.id)
        && (onStrike || (!notForSale.has(player.id) && status !== 'not-for-sale'))
        && status !== 'loan-listed'
        && !(player.unhappy && player.unhappy.until > now)
    })
    .map(player => {
      const val = bestMarketValue(game, player)
      const flip = antiFlipCapForPlayer(game, player, val)
      const status = playerTransferStatusOf(game, player)
      const hasTransferRequest = game.satisfaction?.[player.id]?.transferRequest?.status === 'active'
      const onStrike = isPlayerOnRelationshipStrike(game, player.id)
      const s5Caps = season >= FFP_START_SEASON
      return {
        source: player,
        player: untrainedPlayer(player),
        terms: humanSaleTerms(game, player),
        value: val,
        ca: caOfPlayer(player) + (status === 'listed' ? 20 : 0) + (hasTransferRequest ? 18 : 0) + (onStrike ? 25 : 0),
        status,
        hasTransferRequest,
        maxCap: s5Caps ? Math.min(aiAcquisitionCapValue(player, val), flip.maxAllowed) : Infinity,
        blockedReason: s5Caps && !onStrike ? flip.blockedReason : null,
      }
    })
    .filter(target => target.value > 0 && !target.blockedReason)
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
  const localHolds = aiOfferCommitments(game, 'local', now)
  for (const buyer of buyers) {
    if (created >= remainingSlots) break
    if (buyer.pendingOfferCount && aiBuysLeft(buyer.state, season, (buyer.pendingSignings?.length ?? 0) + buyer.pendingOfferCount, buyOptions) <= 0) continue
    const commitments = buyer.commitments ?? localHolds.filter(item => item.clubId === buyer.id)
    const context = aiRecruitmentContext({ ...buyer, season, settledRound: round, now, buyDay: buyOptions.day, commitments })
    if (!context.maxBuysLeft || context.projected.length >= AI_SQUAD_LIMIT) continue
    const offerSlotsLeft = Math.min(context.maxBuysLeft, Math.max(0, AI_SQUAD_LIMIT - context.projected.length))
    if (buyer.pendingOfferCount !== undefined && buyer.pendingOfferCount >= offerSlotsLeft) continue
    const superTargets = input.superAiTargets?.get(buyer.id)
    // 补位报价/竞拍尚未落地时，不提前按已齐两套去向玩家求购补强目标。
    if (!superTargets && !context.usesPriorities && !context.depth.missing && context.currentDepth.missing > 0) continue
    const budget = aiTransferCashBudget(buyer.state, buyer.tier, context.committedFunds, context.depth)
    const superFees = superTargets ? new Map(superTargets.map(target => [target.playerId, target.maxFee])) : null
    const candidates = targets
      .filter((t) => !pendingPlayerIds.has(t.player.id)
        && !isClubInOfferCooldown(game, buyer.id, t.player.id, season))
      .flatMap(t => {
        const ask = t.source.transferSettings?.askingPrice
        if (t.status === 'listed' && ask && ask > t.maxCap) return []
        const desired = t.status === 'listed' && ask
          ? ask
          : t.hasTransferRequest
            ? Math.max(t.value, roundPrice(t.value * (1 + Math.min(0.10, t.terms.requiredPremium ?? 0.10))))
            : Math.max(t.value, roundPrice(t.value * (1 + Math.min(0.35, t.terms.requiredPremium ?? 0.35))))
        const maxCap = Math.min(t.maxCap, superFees?.get(t.player.id) ?? Infinity)
        const price = Math.min(maxCap, desired)
        const rejectBelow = t.source.transferSettings?.autoRejectBelow
        if (rejectBelow && price < rejectBelow) return []
        return [{ ...t, price, maxCap }]
      })
    const ranked = superTargets
      // 超级AI：只向 LLM 点名的球员报价，报价不超过其心理价位。
      ? rankSuperAiCandidates(superTargets, candidates, context.projectedIds)
      : rankAIRecruitmentCandidates(context, candidates)
    for (const { candidate: { player, price, value, maxCap }, priority } of ranked) {
      if (!aiFfpAllowsSigning(buyer.state, player, priority === 'starter' || priority === 'backup')) continue
      const id = `offer-${season}-${round}-${buyer.id}-${player.id}`
      if (seen.has(id)) continue
      // 玩家决定是否放人：估值只用于衡量预算，不因其在玩家队里是主力而禁止询价。
      if (price > budget) continue
      if (superTargets) {
        if (context.buysLeft(player) <= 0) continue
        if (price > aiMaxBid(buyer.state, buyer.tier, value, context.committedFunds + (buyer.committed ?? 0))) continue
      } else if (!aiBidFor({ state: buyer.state, tier: buyer.tier, player, squad: context.projected,
        depth: context.depth, get squadStats() { return context.squadStats }, value, minimum: price, committed: context.committedFunds + (buyer.committed ?? 0), buysLeft: context.buysLeft(player), priority })) continue
      const tycoonMult = tycoonWillingnessMultiplier(buyer.state, season)
      const baseMax = roundPrice(price * 1.12 * tycoonMult)
      const aiMaxWillingness = Math.min(Number.isFinite(maxCap) ? maxCap : baseMax, Math.max(price, baseMax))
      const isGapFill = priority === 'starter' || priority === 'backup' || context.depth.missing > 0
      const offer: TransferOffer = {
        id, clubId: buyer.id, clubName: buyer.name, tier: buyer.tier,
        targetPosition: offerPositionOf(player, context.depth.missing ? context.depth.shortPositions : undefined),
        ...(isGapFill ? { forGap: true } : {}),
        playerId: player.id, playerName: player.name,
        amount: price, value, createdAt: now, expiresAt: now + OFFER_RESPONSE_MS, status: 'pending', counterRounds: 0, aiMaxWillingness,
        ...(superTargets ? { aiFeeLimit: maxCap } : {}),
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
  game?: Pick<GameState, 'roster' | 'lineup' | 'appearances' | 'season' | 'world'>,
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

function inRenewalImmunity(game: Pick<GameState, 'season' | 'world'>, player: Player): boolean {
  const s = player.contract?.lastRenewedSeason
  if (s === undefined) return false
  const curSeason = game.world?.seasonIndex ?? game.season?.index ?? 1
  const curRound = game.season?.round ?? 1
  const elapsed = (curSeason - s) * 38 + (curRound - (player.contract?.lastRenewedRound ?? 1))
  return elapsed >= 0 && elapsed <= 20
}

/** 拒绝（或过期）：记录 48 小时球员冷却与本赛季同俱乐部冷却；高价过期会让未续约免疫期球员短暂不满。 */
function declineOffer(game: GameState, offer: TransferOffer, status: 'rejected' | 'expired', at: number, suppressUnhappy = false): boolean {
  offer.status = status
  offer.resolvedAt = at
  recordOfferCooldown(game, offer, at)
  if (suppressUnhappy || !isHighOffer(offer, game)) return false
  const player = game.roster.find((item) => item.id === offer.playerId)
  if (!player || inRenewalImmunity(game, player)) return false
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
  const ownTier = game.season?.tier ?? game.world?.clubs.find(club => club.id === 'player')?.tier
  const round = options?.round ?? game.season?.round ?? 1
  const buyOptions: AIBuyCheckOptions = {
    round,
    day: aiBuyDayOf(now, game.world?.clockShift ?? game.season?.clockShift ?? 0),
  }
  const expirePendingOffer = (offer: TransferOffer) => {
    applySatisfactionReleaseEvent(game, offer.playerId, {
      kind: 'manager-rejected',
      offer: releaseOfferEvidence(game, offer, isHigherTierBuyer(ownTier, offer.tier)),
    })
    declineOffer(game, offer, 'expired', offer.expiresAt)
    changed = true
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
        expirePendingOffer(offer)
      }
    } else if (offer.expiresAt <= now) {
      expirePendingOffer(offer)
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
  officeDialog?: boolean
  netReceived?: number
  taxBurned?: number
  withdrawn?: boolean
  stateChanged?: boolean
}

/**
 * 玩家回复报价。接受：走 executePlayerSaleToAI（扣 8% 团结税并入账实收）；
 * 拒绝高价报价且未在 20 轮续约免疫期内：弹出人性化「办公室留人对话」（加薪续约 / 心理标价 / 强硬拒绝）。
 */
export function respondToOffer(
  game: GameState,
  offerId: string,
  accept: boolean,
  now: number,
  buyer: MarketClub | undefined,
  season: number,
  markNotForSale = false,
  round = settledLocalRecruitmentRound(game.season),
  accountId = 'local',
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
    const player = game.roster.find((item) => item.id === offer.playerId)
    const ownTier = game.season?.tier ?? game.world?.clubs.find(club => club.id === 'player')?.tier
    if (player) applySatisfactionReleaseEvent(game, player.id, { kind: 'manager-rejected', offer: releaseOfferEvidence(game, offer, isHigherTierBuyer(ownTier, offer.tier)) })
    const blocksHighOffer = Boolean(player && isHighOffer(offer, game) && !inRenewalImmunity(game, player))
    const triggersOfficeDialog = Boolean(!markNotForSale && blocksHighOffer)
    const unhappy = declineOffer(game, offer, 'rejected', now, triggersOfficeDialog || markNotForSale)
    let markedNotForSale = false
    if (markNotForSale && setPlayerNotForSale(game, offer.playerId, true).ok) {
      markedNotForSale = true
    }
    if (blocksHighOffer && player) {
      noteSatisfactionBlockedOffer(game, player.id, offer)
    }
    if (triggersOfficeDialog && player) {
      game.offerOfficeDialog = {
        offerId: offer.id,
        playerId: offer.playerId,
        playerName: offer.playerName,
        clubName: offer.clubName,
        tier: offer.tier ?? 'division2',
        amount: offer.amount,
        value: offer.value,
        createdAt: now,
        suggestedAsking: roundPrice(offer.amount * 1.15),
      }
    }
    trimOffers(game)
    return { ok: true, offer, unhappy, ...(markedNotForSale ? { markedNotForSale: true } : {}), ...(triggersOfficeDialog ? { officeDialog: true } : {}) }
  }
  if (game.activeMatch) return { ok: false, error: '比赛进行中不能转会', ...(expired ? { stateChanged: true } : {}) }
  if (!transferWindowOpen(game)) return { ok: false, error: '转会窗口已关闭', ...(expired ? { stateChanged: true } : {}) }
  const player = game.roster.find((item) => item.id === offer.playerId)
  if (!player) return { ok: false, error: '球员已经不在队里', ...(expired ? { stateChanged: true } : {}) }
  if (youthTransferBlocked(player, now)) return { ok: false, error: '在营青年或提拔未满一周的青训球员不能转会', ...(expired ? { stateChanged: true } : {}) }
  if (isTsubasaPlayer(player)) return { ok: false, error: '足球小将联动球员不允许出售', ...(expired ? { stateChanged: true } : {}) }
  if (isRetiringThisSeason(season, player)) return { ok: false, error: retiringLockReason(player), ...(expired ? { stateChanged: true } : {}) }
  if (game.training[player.id] && !game.training[player.id].completed) return { ok: false, error: `${player.name} 正在培养，培养结束后才能转会`, ...(expired ? { stateChanged: true } : {}) }
  if (player.loan) return { ok: false, error: `${player.name} 当前为租借球员，不能转售`, ...(expired ? { stateChanged: true } : {}) }
  const effectiveRound = round || game.season?.round || 1
  const buyOptions: AIBuyCheckOptions = { round: effectiveRound, day: aiBuyDayOf(now, game.world?.clockShift ?? game.season?.clockShift ?? 0) }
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
  if (!Number.isSafeInteger(offer.amount) || offer.amount <= 0) return { ok: false, error: '报价金额无效', ...(expired ? { stateChanged: true } : {}) }
  const signing = untrainedPlayer(player)
  const ledger = (buyer.commitments ?? aiOfferCommitments(game, accountId, now).filter(item => item.clubId === buyer.id))
    .filter(item => item.kind !== 'offer')
  const plan = (commitments: readonly AITransferCommitment[]) => aiRecruitmentContext({
    ...buyer, season, settledRound: round, now, buyDay: buyOptions.day, ignoreDailyLimit: true, commitments,
  })
  const context = plan(ledger)
  if (season >= FFP_START_SEASON && !aiFfpAllowsSigning(buyer.state, signing, Boolean(offer.forGap))) {
    return { ok: false, error: `${buyer.name} 受 FFP 薪资帽限制，无法完成这笔引援`, ...(expired ? { stateChanged: true } : {}) }
  }
  if (context.buysLeft(signing) <= 0) {
    return { ok: false, error: `${buyer.name} 本赛季的买人名额已经用完`, ...(expired ? { stateChanged: true } : {}) }
  }
  const extraCommitted = buyer.commitments ? 0 : (buyer.committed ?? 0)
  if (context.availableBudget - extraCommitted < offer.amount) return { ok: false, error: `${buyer.name} 现在付不起这笔钱了`, ...(expired ? { stateChanged: true } : {}) }
  if (context.projectedIds.has(player.id)) return { ok: false, error: '球员已在对方阵容或另有在途签约', ...(expired ? { stateChanged: true } : {}) }
  if (context.projected.length >= AI_SQUAD_LIMIT) return { ok: false, error: `${buyer.name} 阵容已满`, ...(expired ? { stateChanged: true } : {}) }
  const roster = game.roster.filter((item) => item.id !== player.id)
  if (roster.length < MIN_SQUAD) return { ok: false, error: `阵容必须保留至少 ${MIN_SQUAD} 人`, ...(expired ? { stateChanged: true } : {}) }
  const repaired = repairLineup(roster, game.lineup)
  if (!validateLineup(roster, repaired.lineup).valid) return { ok: false, error: '卖掉他之后无法组成合法阵容', ...(expired ? { stateChanged: true } : {}) }
  const ownTier = game.season?.tier ?? game.world?.clubs.find(club => club.id === 'player')?.tier
  applySatisfactionReleaseEvent(game, player.id, { kind: 'transfer-completed', offer: releaseOfferEvidence(game, offer, isHigherTierBuyer(ownTier, offer.tier)) })
  const { netReceived, taxBurned } = executePlayerSaleToAI({
    game,
    player,
    buyer,
    grossUpfront: offer.structured?.upfront ?? offer.amount,
    installmentsTotal: offer.structured?.installments?.total ?? 0,
    sellOnProfitPct: offer.structured?.sellOnProfitPct ?? 0,
    now,
    season,
    kind: 'offer',
    offerValue: offer.value,
    buyOptions: { ...buyOptions, useReplacementCredit: context.usesReplacementCredit(signing) },
  })
  if (buyer.state.replacementNeeds?.length) {
    const signedPos = primaryPosition(signing)
    const needIdx = buyer.state.replacementNeeds.findIndex((need) => need.season === season && need.position === signedPos)
    if (needIdx >= 0) buyer.state.replacementNeeds.splice(needIdx, 1)
  }
  endSatisfactionMembership(game, player.id)
  offer.status = 'accepted'
  offer.resolvedAt = now
  offer.note = `成交（扣 8% 团结税 ${taxBurned.toLocaleString()}，实收 ${netReceived.toLocaleString()}）`
  for (const other of pendingOffers(game)) {
    if (other.playerId !== player.id) continue
    other.status = 'withdrawn'
    other.resolvedAt = now
    other.note = '球员已经转走'
  }
  withdrawCompetingAIOffers(game, buyer, buyer.id, season, now, { round, boughtPlayer: player, acceptedOffer: offer })
  trimOffers(game)
  return { ok: true, offer, netReceived, taxBurned }
}

/** 单机：本联赛的 AI 球队 + 存档里的账本。 */
export function localMarketClubs(game: GameState, now = Date.now()): MarketClub[] {
  if (!game.world || !game.aiClubs) return []
  const commitments = aiOfferCommitments(game, 'local', now)
  return game.aiTeams.flatMap((team) => {
    const state = game.aiClubs?.[team.id]
    const club = game.world?.clubs.find((item) => item.id === team.id)
    return state ? [{ id: team.id, name: team.name, tier: club?.tier ?? team.tier ?? 'division2', team, state,
      availability: aiAvailabilityFromGame(game, team, now), commitments: commitments.filter(item => item.clubId === team.id),
    }] : []
  })
}

/**
 * 单机每轮结束后：AI 互相挖人（本联赛内）、给玩家报价、收掉过期报价。
 * 挖走的招牌球星同时从世界球队的招牌名单里拿掉。
 */
export function runLocalTransfers(game: GameState, round: number, now: number): void {
  const clubs = localMarketClubs(game, now)
  expireOffers(game, now, clubs.length ? { clubs, season: game.season.index, round } : undefined)
  if (!transferWindowOpen(game)) return
  if (!clubs.length) return
  const season = game.season.index
  ensureAIClubContracts(clubs.map(c => c.team), clubs, season, game.seed)
  aiRenewContractsRound(clubs, season, round)
  aiPoachRound({
    clubs, season, round, now, clockShift: game.world?.clockShift ?? game.season?.clockShift ?? 0, seed: game.seed, appearances: game.appearances,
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
  runAIBosmanTargetsOnPlayer(game, clubs, season, round)
}
