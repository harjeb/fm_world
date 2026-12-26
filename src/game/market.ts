import { type AITeam, type GameState, type Player } from './types.ts'
import { economyOf } from './economy.ts'
import { ensureClubShirtNumbers } from './shirt-numbers.ts'
import { archiveDepartingLegend } from './hall-of-fame.ts'
import { analyzeAIDepth, type AIDepth } from './ai-depth.ts'
import { primaryPosition } from './ai-club.ts'
import { caOf } from './ca.ts'
import { basePlayerMarketValue, playerMarketValue, valuationSeasonOf } from './pricing.ts'
import { marketValuation, stampValuationSince, type MarketValueGame } from './market-valuation.ts'
export {
  AGE_VALUATION_MIN_SEASON,
  VALUE_AT_CA_205,
  VALUE_GROWTH_PER_CA,
  VALUE_CAP,
  RANDOM_PLAYER_VALUE_SCALE,
  ageValueMultiplier,
  ageValueStage,
  isAgeValuationActive,
  playerMarketValue,
  valuationSeasonOf,
} from './pricing.ts'
import { FULL_SQUAD, MIN_SQUAD, repairLineup, validateLineup } from './squad.ts'
import {
  aiBuyDayOf,
  aiStarterSalesOf,
  aiUntouchableIds,
  antiFlipCapForPlayer,
  assessRelease,
  grantAISaleReplacementCredit,
  isSwapOnlySquadBlock,
  recordAIStarterSale,
  releaseChance,
  releaseRoll,
  sellerSquadError,
  transferWindowOpen,
  type ReleaseAssessment,
  computeBuyerTransferTax,
  creditSeasonTransferSale,
  recordSeasonTransferSpend,
  requiredFreeSigningFee,
  seasonTransferSpendOf,
} from './transfer-rules.ts'
export { isSwapOnlySquadBlock, sellerSquadError, transferWindowOpen } from './transfer-rules.ts'
import { aiTermsForTarget, applyStaffBuyDiscount } from './transfer-negotiation.ts'
import { wageForPlayer, worldTransferTeams } from './world.ts'
import { CONTRACT_RENEWAL_MAX_YEARS, CONTRACT_RENEWAL_MIN_YEARS, previewContractRenewal } from './wages.ts'
import { derivedRng } from './rng.ts'
import { closeFinishedTraining, destroyPlayerCards, untrainedPlayer } from './cards.ts'
import { sanitizeAutoSubPlan } from './match/management.ts'
import { createContractPromise, negotiationDemands, negotiationFailure, negotiationRoll, negotiationTerms, type NegotiationAnswers, type NegotiationDemands } from './negotiation.ts'
import { isLocalFreeAgentAvailable } from './free-market.ts'
import { isYouthTrainee, youthTransferBlocked } from './youth.ts'
import { isTsubasaPlayer } from './data/tsubasa-specials.ts'
import { isRetiringThisSeason, retiringLockReason } from './retirement.ts'
import { checkTransferBudget, checkWageCapForRenewal, checkWageCapForSigning, creditTransferSale, spendTransferFunds } from './board.ts'
import { breakYouthLoyalty, consumeFfpTransferExemption, creditFfpRecycledCap, ffpTransferRestrictionError } from './ffp.ts'
import { applySatisfactionRenewal, endSatisfactionMembership, ensureSatisfaction } from './satisfaction-game.ts'

import { recordTransfer } from './transfer-news.ts'

type Market = NonNullable<GameState['market']>
type Listing = Market['listings'][number]
export type MarketOutcome = { ok: boolean; error?: string }

/** 从 AI 球队买人的默认溢价倍数（谈判的底价就是它）。 */
export const CLUB_BUYOUT_RATIO = 1.4

/** 本队球员（含挂牌托管中）的身价含本段效力正式赛表现；外队球员和自由市场仍以原始属性为底价。 */
export function bestMarketValue(game: MarketValueGame, player: Player): number {
  return marketValuation(game, player).value
}

/** 买进来的球员以原始属性、不带卡入队：AI 球队装备的卡、别人留下的成品都不跟着人走。 */
function arriveWithoutCards(player: Player): void {
  Object.assign(player, untrainedPlayer(player))
  delete player.equippedCardId
  // 自由市场当天补进来的人一旦签下就是正式球员，不会再被销毁。
  delete player.marketDay
  delete player.marketAvailableDay
  delete player.releasedToMarket
}

/** 本地 NPC 买家的预算上限：一轮最多花这么多，避免无脑倒卖把游戏刷成印钞机。 */
export const NPC_ROUND_BUDGET = 3_000_000
/** 一轮最多成交几笔（再多也没人接盘）。 */
export const NPC_MAX_DEALS = 3
/** 买家一口价最高出到估值的九成：卖人就是折价，倒卖不产生利润。 */
export const NPC_BID_RATIO = 0.9
/** 挂牌价上限 = 估值。高于估值的要价直接拒收，没有等待成交的可能。 */
export const MAX_LISTING_RATIO = 1

/** 建议挂牌价：按这个价挂等于买家一口价（动态身价九成），必定成交。 */
export function suggestedPrice(game: MarketValueGame, player: Player): number {
  return Math.max(1, Math.round(bestMarketValue(game, player) * NPC_BID_RATIO))
}

/**
 * 挂牌成交概率。
 *
 * 买方只按当前身价折价收购：要价不高于 `NPC_BID_RATIO`（九成）必定成交；
 * 越接近当前身价越难卖（0.95 倍约五成）；挂到身价或更高就没人要。
 * 同时球员重新入队时会在 `joinRoster` 重置战绩起点，防止用同一段旧表现反复低买高卖。
 */
export function saleChance(price: number, value: number): number {
  if (!positive(value) || !positive(price)) return 0
  const ratio = price / value
  if (ratio <= NPC_BID_RATIO) return 1
  if (ratio >= MAX_LISTING_RATIO) return 0
  return (MAX_LISTING_RATIO - ratio) / (MAX_LISTING_RATIO - NPC_BID_RATIO)
}

const fail = (error: string): MarketOutcome => ({ ok: false, error })
const validBalance = (balance: number) => Number.isSafeInteger(balance) && balance >= 0
const positive = (n: number) => Number.isSafeInteger(n) && n > 0
/** 一线队人数上限（11 人制：25 人名单再留 5 个签人的空位）。 */
export const SQUAD_LIMIT = 30

function assignContract(game: GameState, player: Player, answers?: NegotiationAnswers): void {
  const seasonIndex = game.world?.seasonIndex ?? game.season?.index ?? 1
  const round = game.season?.round ?? 1
  const tier = game.season?.tier ?? game.world?.clubs.find(club => club.id === 'player')?.tier ?? null
  const teamCount = game.season?.table?.length || 20
  const remainingMatches = game.season?.fixtures?.filter(fixture => fixture.isPlayer && !fixture.played).length ?? 38
  const promise = answers
    ? createContractPromise(answers.role, seasonIndex, round, {
        goal: answers.goal,
        tier,
        teamCount,
        competitionId: 'league',
        remainingMatches,
      })
    : undefined
  player.contract = {
    clubId: 'player',
    wage: wageForPlayer(player),
    expiresSeason: game.season.index + 3,
    ...(promise ? { promise } : {}),
  }
}

/** 球员加入阵容并签合同。联机竞拍结算也走这里。 */
export function joinRoster(game: GameState, player: Player, acquiredFee?: number, bosman = false, answers?: NegotiationAnswers): void {
  if (!bosman) consumeFfpTransferExemption(game, { incoming: player })
  arriveWithoutCards(player)
  delete player.transferSettings
  delete player.loan
  if (acquiredFee !== undefined) {
    player.acquiredMeta = {
      acquiredFee: Math.max(0, Math.round(acquiredFee)),
      acquiredSeason: game.world?.seasonIndex ?? game.season?.index ?? 1,
      acquiredRound: game.season?.round ?? 1,
      ...(bosman ? { bosman: true } : {}),
    }
  }
  stampValuationSince(game, player)
  game.roster.push(player)
  ensureClubShirtNumbers(game)
  assignContract(game, player, answers)
  if (game.satisfaction) ensureSatisfaction(game)
}

// Validate the entire escrow before reading or changing any of it. Old saves have
// no listedRound; those listings are eligible on the next unsettled round.
function validMarket(market: Market | undefined): boolean {
  if (market === undefined) return true
  if (!market || !Array.isArray(market.listings) || !validBalance(market.lastSettledRound)) return false
  const ids = new Set<string>()
  for (const listing of market.listings) {
    if (!listing || !listing.player || typeof listing.player.id !== 'string' || !listing.player.id ||
        !positive(listing.price) || !playerMarketValue(listing.player) ||
        (listing.listedRound !== undefined && !positive(listing.listedRound)) || ids.has(listing.player.id)) return false
    ids.add(listing.player.id)
  }
  return true
}

function uniquePlayers(game: GameState, market: Market | undefined): boolean {
  const ids = new Set<string>()
  for (const player of [...game.roster, ...game.freeStars, ...(market?.listings.map(l => l.player) ?? [])]) {
    if (!player || typeof player.id !== 'string' || !player.id || ids.has(player.id)) return false
    ids.add(player.id)
  }
  return true
}

/** 自由球员的底价就是估值（S7+ 自动含年龄动态加权）。 */
export function freeAgentAsking(game: Pick<GameState, 'cards'> & Partial<Pick<GameState, 'season' | 'world'>>, player: Player): number {
  return basePlayerMarketValue(player, valuationSeasonOf(game))
}

function isDepthShortage(
  team: Pick<AITeam, 'lineup'> & { players?: Player[] },
  player: Player,
  depth?: AIDepth,
): boolean {
  if (!team.players?.length) return false
  return !(depth ?? analyzeAIDepth(team as Pick<AITeam, 'players' | 'lineup'>)).expendable.has(player.id)
}

/**
 * AI 俱乐部对自家某名球员的态度（主力 / 轮换 / 冷板凳、要价、非卖品），见 transfer-rules.ts。
 * 出场时间用存档里记下的最近 20 场；没有记录就按他在阵容里的角色估算。
 */
export function clubSaleTerms(
  game: Pick<GameState, 'appearances' | 'cards'> & Partial<Pick<GameState, 'season' | 'world' | 'aiClubs' | 'staff'>>,
  team: Pick<AITeam, 'lineup'> & { players?: Player[]; id?: string },
  player: Player,
  depth?: AIDepth,
  untouchables?: ReadonlySet<string>,
): ReleaseAssessment {
  const aiClub = team.id ? game.aiClubs?.[team.id] : undefined
  if (team.id && team.players) {
    return aiTermsForTarget(
      {
        appearances: game.appearances,
        cards: game.cards,
        season: game.season as GameState['season'],
        world: game.world,
        aiClubs: game.aiClubs,
        staff: game.staff,
      },
      team as AITeam,
      player,
      aiClub,
      depth,
      untouchables,
    )
  }
  const untouchable = team.players?.length
    ? (untouchables ?? aiUntouchableIds(team as Pick<AITeam, 'players' | 'lineup'>, undefined, game.world?.seasonIndex ?? game.season?.index)).has(player.id)
    : false
  const seasonIndex = game.world?.seasonIndex ?? game.season?.index
  const day = aiBuyDayOf(Date.now(), game.world?.clockShift ?? game.season?.clockShift ?? 0)
  const outflow = seasonIndex !== undefined ? aiStarterSalesOf(aiClub, seasonIndex, day) : { seasonCount: 0, dayCount: 0 }
  return assessRelease({
    player,
    lineup: team.lineup,
    minutes: game.appearances?.[player.id],
    value: basePlayerMarketValue(player, seasonIndex),
    depthShortage: untouchable ? false : isDepthShortage(team, player, depth),
    untouchable,
    seasonIndex,
    round: game.season?.round,
    starterOutflowSeason: outflow.seasonCount,
    starterOutflowDay: outflow.dayCount,
  })
}

/**
 * 俱乐部要价。传了球队就按放人规则（非卖品返回 0）；不传是旧的一口价（估值 1.5 倍，只看原始属性），
 * 只给内部的直接买断 buyFromClub 用。
 */
export function clubAsking(
  game: Pick<GameState, 'appearances' | 'cards'> & Partial<Pick<GameState, 'season' | 'world' | 'aiClubs' | 'staff'>>,
  player: Player,
  team?: Pick<AITeam, 'lineup'> & { players?: Player[] },
): number {
  if (!team) return Math.round(basePlayerMarketValue(player, valuationSeasonOf(game)) * CLUB_BUYOUT_RATIO)
  return clubSaleTerms(game, team, player).asking ?? 0
}

export type ClubTransferOffer = {
  team: GameState['aiTeams'][number]
  player: Player
  asking: number | null
  terms: ReleaseAssessment
  blocked: string | null
  /** 仅因对方人数/门将触及底线而被拦：附带同位置球员互换即可谈判成交。 */
  swapOnly?: boolean
}

/**
 * 转会页“从 AI 球队买人”的名单：本联赛所有 AI 球队（联机时跳过有教练执教的）的全部球员，
 * 每人带着俱乐部的态度和要价；非卖品 asking 为 null。手动界面和 Agent 共用这份列表。
 */
export function aiTransferOffers(
  game: Pick<GameState, 'aiTeams' | 'cards' | 'appearances'> & Partial<Pick<GameState, 'season' | 'world' | 'aiClubs' | 'staff'>>,
  isManaged: (clubId: string) => boolean = () => false,
): ClubTransferOffer[] {
  const seasonIndex = game.world?.seasonIndex ?? game.season?.index
  return game.aiTeams
    .filter((team) => !isManaged(team.id))
    .flatMap(team => {
      const depth = analyzeAIDepth(team)
      const untouchables = aiUntouchableIds(team, undefined, seasonIndex)
      return team.players.map(player => {
        const terms = clubSaleTerms(game, team, player, depth, untouchables)
        const blocked = sellerSquadError(team, player, depth, game)
        const swapOnly = Boolean(blocked && terms.asking !== null && isSwapOnlySquadBlock(team, player, depth, game))
        return { team, player, asking: terms.asking, terms, blocked, ...(swapOnly ? { swapOnly: true } : {}) }
      })
    })
}

export type ClubSigningPreview = {
  forSale: boolean
  asking: number | null
  value: number
  offer: number
  /** 俱乐部这关：主力 / 轮换 / 冷板凳、年龄段、最近出场、要求的溢价、点头概率。 */
  club: { status: ReleaseAssessment['status']; ageBand: ReleaseAssessment['ageBand']; age: number; minutesShare: number; recorded: number; requiredPremium: number | null; chance: number; reasons: string[]; blocked: string | null }
  /** 球员这关：他想听的目标 / 定位、想去的球队、最低联赛级别，和这份报价 + 承诺下的概率。 */
  player: { demands: NegotiationDemands; chance: number; reasons: string[] }
  /** 两关都过的概率。 */
  chance: number
}

/** 向 AI 球队买人前预览：俱乐部和球员两关的概率和理由（手动谈判框和 Agent 共用），不写入存档。 */
export function previewClubSigning(game: GameState, team: AITeam, player: Player, offer: number, answers: NegotiationAnswers): ClubSigningPreview {
  const depth = analyzeAIDepth(team)
  const terms = clubSaleTerms(game, team, player, depth)
  const blocked = sellerSquadError(team, player, depth)
  const clubChance = blocked ? 0 : releaseChance(terms, offer)
  const value = basePlayerMarketValue(player, valuationSeasonOf(game))
  const demands = negotiationDemands({ seed: game.seed, world: game.world, season: game.season }, player)
  const playerTerms = negotiationTerms({ demands, value, asking: terms.asking ?? Math.max(1, value), offer, answers, clubTier: game.season?.tier ?? 'division2', clubId: 'player' })
  const playerChance = terms.asking === null ? 0 : playerTerms.chance
  return {
    forSale: terms.asking !== null && !blocked,
    asking: terms.asking,
    value,
    offer,
    club: { status: terms.status, ageBand: terms.ageBand, age: terms.age, minutesShare: terms.minutesShare, recorded: terms.recorded, requiredPremium: terms.requiredPremium, chance: clubChance, reasons: terms.reasons, blocked },
    player: { demands, chance: playerChance, reasons: playerTerms.reasons },
    chance: clubChance * playerChance,
  }
}

/** 阵容上限：签人不拦，开赛前必须裁到 25 人以内。 */
export function squadLimitError(game: Pick<GameState, 'roster'>): string | null {
  if (game.roster.length <= SQUAD_LIMIT) return null
  return `阵容有 ${game.roster.length} 人，超过 ${SQUAD_LIMIT} 人上限：请先裁掉 ${game.roster.length - SQUAD_LIMIT} 人才能进入比赛`
}

export type NegotiationOutcome = MarketOutcome & {
  chance?: number
  reasons?: string[]
  asks?: { value: number; asking: number; demands: NegotiationDemands }
  /** 向 AI 球队买人时：俱乐部点头的概率和理由（球员本人的在 chance / reasons）。 */
  club?: { chance: number; reasons: string[]; terms: ReleaseAssessment }
}

export type { NegotiationAnswers, NegotiationDemands } from './negotiation.ts'

function completeSigning(
  game: GameState,
  player: Player,
  fee: number,
  seller?: string,
  answers?: NegotiationAnswers,
  extraCost = 0,
  spendForAllowance = fee,
): void {
  spendTransferFunds(game, fee + Math.max(0, extraCost))
  if (spendForAllowance > 0) recordSeasonTransferSpend(game, spendForAllowance)
  joinRoster(game, player, fee, false, answers)
  recordTransfer(game, player, game.clubName, fee, seller ? 'club' : 'free', seller)
}

function negotiate(
  game: GameState,
  player: Player,
  offer: number,
  answers: NegotiationAnswers,
  asking: number,
  demandSeed: number,
): NegotiationOutcome {
  const value = basePlayerMarketValue(player, valuationSeasonOf(game))
  if (!positive(asking) || !positive(value)) return fail('球员数据无效')
  if (!Number.isSafeInteger(offer) || offer <= 0) return fail('报价必须是正整数')
  const ffpErr = ffpTransferRestrictionError(game, { incoming: player })
  if (ffpErr) return fail(ffpErr)
  const economy = economyOf(game)
  if (!economy || !validBalance(economy.balance)) return fail('余额数据无效')
  const budgetCheck = checkTransferBudget(game, offer)
  if (!budgetCheck.ok) return fail(budgetCheck.error)
  const wageCheck = checkWageCapForSigning(game, player)
  if (!wageCheck.ok) return fail(wageCheck.error)
  const demands = negotiationDemands({ seed: game.seed, world: game.world, season: game.season }, player)
  const clubTier = game.season?.tier ?? 'division2'
  const terms = negotiationTerms({ demands, value, asking, offer, answers, clubTier, clubId: 'player' })
  const asks = { value, asking, demands }
  if (terms.chance <= 0) return { ok: false, error: terms.reasons[0] ?? '对方不感兴趣', chance: 0, reasons: terms.reasons, asks }
  if (!negotiationRoll(demandSeed, player, offer, answers, terms.chance)) {
    return {
      ok: false,
      error: negotiationFailure({ demands, value, asking, offer, answers, clubTier, clubId: 'player' }, terms),
      chance: terms.chance,
      reasons: terms.reasons,
      asks,
    }
  }
  const finalFunding = checkTransferBudget(game, offer)
  if (!finalFunding.ok) return { ok: false, error: '转会预算与余额合计不足，谈成了也付不起', chance: terms.chance, reasons: terms.reasons, asks }
  return { ok: true, chance: terms.chance, reasons: terms.reasons, asks }
}

/**
 * 单机/联机通用：谈判签下自由球员。报价可以高于底价，给的钱越多成功率越高；
 * 但球员自己想去别的队、或要求更高的联赛级别时，光加钱未必够。
 */
export function signFreeAgent(
  game: GameState,
  playerId: string,
  offer: number,
  answers: NegotiationAnswers,
): NegotiationOutcome {
  if (game.activeMatch) return fail('比赛进行中不能交易')
  const market = game.market
  if (!validMarket(market) || !uniquePlayers(game, market)) return fail('市场数据无效或球员重复')
  const player = game.freeStars.find(p => p.id === playerId)
  if (!player) return fail('球员不存在')
  if (isRetiringThisSeason(game, player)) return fail(retiringLockReason(player))
  if (!transferWindowOpen(game)) return fail('转会窗口已关闭')
  // 挂牌日程是隐藏的：只说“现在不在市场”，不告诉玩家具体哪天挂牌。
  if (!isLocalFreeAgentAvailable(game, player, Date.now())) return fail(`${player.name} 现在不在市场，过些天再来看看`)
  const asking = freeAgentAsking(game, player)
  const result = negotiate(game, player, offer, answers, asking, game.seed)
  if (!result.ok) return result
  if (!positive(asking)) return fail('无效的价格')
  completeSigning(game, player, offer, undefined, answers)
  game.freeStars = game.freeStars.filter(p => p.id !== playerId)
  return result
}

/** 移除世界俱乐部名下的球星登记，兼容服务端共享只读冻结快照（写时复制，不原地改冻结对象）。 */
function removeWorldClubStar(world: GameState['world'], clubId: string, playerId: string): void {
  if (!world || Object.isFrozen(world)) return
  const idx = world.clubs.findIndex((club) => club.id === clubId)
  if (idx < 0) return
  const worldClub = world.clubs[idx]
  if (!worldClub.starPlayerIds.includes(playerId)) return
  const nextIds = worldClub.starPlayerIds.filter((id) => id !== playerId)
  if (Object.isFrozen(worldClub)) {
    const clubs = Object.isFrozen(world.clubs) ? [...world.clubs] : world.clubs
    clubs[idx] = { ...worldClub, starPlayerIds: nextIds }
    if (clubs !== world.clubs) world.clubs = clubs
  } else {
    worldClub.starPlayerIds = nextIds
  }
}

/** 单机/联机通用：向 AI 球队谈判买人。 */
export function signClubPlayer(
  game: GameState,
  clubId: string,
  playerId: string,
  offer: number,
  answers: NegotiationAnswers,
): NegotiationOutcome {
  if (game.activeMatch) return fail('比赛进行中不能交易')
  if (!transferWindowOpen(game)) return fail('转会窗口已关闭')
  const team = game.aiTeams.find((item) => item.id === clubId)
  const player = team?.players.find((item) => item.id === playerId)
  if (!team || !player) return fail('球员不在该球队')
  if (isRetiringThisSeason(game, player)) return fail(retiringLockReason(player))
  if (player.loan) return fail(`${player.name} 当前为租借加盟球员，该俱乐部无权出售`)
  const depth = analyzeAIDepth(team)
  // 先过俱乐部这关：主力 / 年龄 / 最近出场 / 溢价决定肯不肯放人，同一份报价结果固定。
  const terms = clubSaleTerms(game, team, player, depth)
  if (terms.requiredPremium === null) return { ok: false, error: `${player.name} 是${team.name}的非卖品：${terms.reasons[0]}`, club: { chance: 0, reasons: terms.reasons, terms } }
  const squad = sellerSquadError(team, player, depth, game)
  if (squad) return fail(squad)
  if (terms.asking === null) return fail('球员数据无效')
  if (!Number.isSafeInteger(offer) || offer < terms.asking) {
    return { ok: false, error: `${team.name}要价 ${terms.asking.toLocaleString()}，这个报价不谈`, club: { chance: 0, reasons: terms.reasons, terms } }
  }
  const clubChance = releaseChance(terms, offer)
  const club = { chance: clubChance, reasons: terms.reasons, terms }
  if (!releaseRoll(game.seed, player.id, offer, clubChance)) {
    return { ok: false, error: `${team.name}考虑之后拒绝了：${terms.reasons[0]}。再加点价试试。`, club }
  }
  // 再过球员本人这关（他的诉求、想去的球队、联赛级别）。
  const result = negotiate(game, player, offer, answers, terms.asking, game.seed)
  if (!result.ok) return { ...result, club }
  breakYouthLoyalty(player)
  completeSigning(game, player, offer, team.name, answers)
  // 卖人的钱进对方账本（单机；联机由服务器记到共享账本）。
  const seller = game.aiClubs?.[clubId]
  const seasonIdx = game.world?.seasonIndex ?? game.season?.index ?? 1
  const round = game.season?.round ?? 1
  if (seller) {
    seller.economy.balance += offer
    seller.signings = seller.signings.filter((item) => item.id !== playerId)
    if (seller.fireSalePlayerIds) seller.fireSalePlayerIds = seller.fireSalePlayerIds.filter((id) => id !== playerId)
    seller.replacementNeeds = [
      ...(seller.replacementNeeds ?? []),
      { position: primaryPosition(player), season: seasonIdx, untilRound: Math.min(38, round + 6) },
    ].slice(-8)
    grantAISaleReplacementCredit(seller, seasonIdx, 1)
    if (terms.status === 'key') {
      const day = aiBuyDayOf(Date.now(), game.world?.clockShift ?? game.season?.clockShift ?? 0)
      recordAIStarterSale(seller, seasonIdx, day)
    }
  }
  team.players = team.players.filter((item) => item.id !== playerId)
  team.starPlayerIds = team.starPlayerIds.filter((id) => id !== playerId)
  team.playerNames = team.playerNames.filter((name) => name !== player.name)
  removeWorldClubStar(game.world, clubId, playerId)
  const repaired = repairLineup(team.players, team.lineup)
  if (validateLineup(team.players, repaired.lineup).valid) team.lineup = repaired.lineup
  if (game.world?.transferTeams?.[clubId]) game.world.transferTeams[clubId] = team
  return { ...result, club }
}

/** 单机跨赛区买人；复用俱乐部谈判，成功时仅保存卖方快照。 */
export function signWorldClubPlayer(game: GameState, teamId: string, playerId: string, offer: number, answers: NegotiationAnswers): NegotiationOutcome {
  if (game.roster.some((player) => player.id === playerId)) return fail('球员已在球队')
  if (game.aiTeams.some((team) => team.id === teamId)) return signClubPlayer(game, teamId, playerId, offer, answers)
  if (!game.world || game.shared) return fail('球员不在该球队')
  const team = worldTransferTeams(game).find((item) => item.id === teamId)
  if (!team || !team.players.some((player) => player.id === playerId)) return fail('球员不在该球队')
  const copy = structuredClone(team)
  const original = game.aiTeams
  try {
    game.aiTeams = [...original, copy]
    const result = signClubPlayer(game, teamId, playerId, offer, answers)
    if (result.ok) (game.world.transferTeams ??= {})[teamId] = copy
    return result
  } finally {
    game.aiTeams = original
  }
}

/** 直接按底价成交（跳过谈判）：AI 和内部流程用。 */
export function buyFreeAgent(game: GameState, playerId: string): MarketOutcome {
  if (game.activeMatch) return fail('比赛进行中不能交易')
  const market = game.market
  if (!validMarket(market) || !uniquePlayers(game, market)) return fail('市场数据无效或球员重复')
  const player = game.freeStars.find(p => p.id === playerId)
  if (!player) return fail('球员不存在')
  if (isRetiringThisSeason(game, player)) return fail(retiringLockReason(player))
  const price = basePlayerMarketValue(player, valuationSeasonOf(game))
  if (!positive(price)) return fail('无效的价格')
  if (!transferWindowOpen(game)) return fail('转会窗口已关闭')
  if (!isLocalFreeAgentAvailable(game, player, Date.now())) return fail(`${player.name} 现在不在市场，过些天再来看看`)
  const ffpErr = ffpTransferRestrictionError(game, { incoming: player })
  if (ffpErr) return fail(ffpErr)
  const economy = economyOf(game)
  if (!economy || !validBalance(economy.balance)) return fail('余额数据无效')
  const freeSigningFee = requiredFreeSigningFee(player, price)
  const buyerTax = computeBuyerTransferTax({ amount: price, tier: game.season?.tier, spentBefore: seasonTransferSpendOf(game) })
  const budgetCheck = checkTransferBudget(game, price + freeSigningFee + buyerTax.totalTax)
  if (!budgetCheck.ok) return fail(budgetCheck.error)
  const wageCheck = checkWageCapForSigning(game, player)
  if (!wageCheck.ok) return fail(wageCheck.error)
  completeSigning(game, player, price, undefined, undefined, freeSigningFee + buyerTax.totalTax, price + freeSigningFee)
  game.freeStars = game.freeStars.filter(p => p.id !== playerId)
  return { ok: true }
}

export function listPlayer(game: GameState, playerId: string, price: number): MarketOutcome {
  if (!positive(price)) return fail('无效的价格')
  if (!transferWindowOpen(game)) return fail('转会窗口已关闭')
  if (game.activeMatch) return fail('比赛进行中不能交易')
  if (game.season.finished) return fail('赛季已结束，无法挂牌')
  const market = game.market
  if (!validMarket(market) || !uniquePlayers(game, market)) return fail('市场数据无效或球员重复')
  const session = game.training[playerId]
  if (session && !session.completed) return fail('该球员正在培养')
  if (market?.listings.some(l => l.player.id === playerId)) return fail('球员已挂牌')
  const player = game.roster.find(p => p.id === playerId)
  if (!player) return fail('球员不存在')
  if (player.loan) return fail('租入球员不可挂牌出售')
  if (youthTransferBlocked(player)) return fail('在营青年或提拔未满一周的青训球员不能挂牌')
  if (isTsubasaPlayer(player)) return fail('足球小将联动球员不允许出售')
  if (isRetiringThisSeason(game, player)) return fail(retiringLockReason(player))
  const value = bestMarketValue(game, player)
  if (!positive(value)) return fail('球员数据无效')
  if (price > value * MAX_LISTING_RATIO) {
    return fail(`要价不能高于当前身价 ${value.toLocaleString()}：系统最高按动态身价收购`)
  }
  const flipAudit = antiFlipCapForPlayer(game, player, value)
  if (player.acquiredMeta?.bosman && flipAudit.blockedReason && price > Math.round(value * 0.50)) {
    return fail(`${flipAudit.blockedReason}（挂牌系统兜底上限 ${Math.round(value * 0.50).toLocaleString()}）`)
  }
  const round = game.season?.round ?? 1
  if (!positive(round)) return fail('赛季轮次无效')
  const roster = game.roster.filter(p => p.id !== playerId)
  if (roster.length < MIN_SQUAD) return fail(`阵容必须保留至少 ${MIN_SQUAD} 人`)
  const repaired = repairLineup(roster, game.lineup)
  if (!validateLineup(roster, repaired.lineup).valid) return fail('挂牌后无法组成合法阵容')
  // 培养刚结束的新卡已在库存；挂牌期间卡先留着（撤牌回队还能用），真卖出去时才全部销毁。
  closeFinishedTraining(game, playerId)
  game.roster = roster
  game.lineup = repaired.lineup
  if (game.autoSubs) game.autoSubs = sanitizeAutoSubPlan(game.roster, game.lineup, game.autoSubs)
  const escrow = market ?? (game.market = { listings: [], lastSettledRound: 0 })
  escrow.listings.push({ player, price, listedRound: round })
  return { ok: true }
}

export function cancelListing(game: GameState, playerId: string): MarketOutcome {
  if (game.activeMatch) return fail('比赛进行中不能交易')
  const market = game.market
  if (!validMarket(market) || !uniquePlayers(game, market)) return fail('市场数据无效或球员重复')
  const index = market?.listings.findIndex(l => l.player.id === playerId) ?? -1
  if (!market || index < 0) return fail('挂牌不存在')
  const [listing] = market.listings.splice(index, 1)
  if (listing.player.contract) listing.player.contract.clubId = 'player'
  else assignContract(game, listing.player)
  game.roster.push(listing.player)
  ensureClubShirtNumbers(game)
  return { ok: true }
}

/** Settle each increasing round once; returns total proceeds. */
export function settleMarket(game: GameState, round: number): number {
  const market = game.market
  if (!market || !validMarket(market) || !uniquePlayers(game, market) || !positive(round) || round <= market.lastSettledRound) return 0
  const economy = economyOf(game)
  if (!economy || !validBalance(economy.balance)) return 0
  let proceeds = 0
  let spent = 0
  let deals = 0
  const sold: Listing[] = []
  const soldIds = new Set<string>()
  for (const listing of market.listings) {
    if ((listing.listedRound ?? 1) > round) continue
    if (isTsubasaPlayer(listing.player)) continue
    if (deals >= NPC_MAX_DEALS) break
    const value = bestMarketValue(game, listing.player)
    const bosmanFlip = listing.player.acquiredMeta?.bosman ? antiFlipCapForPlayer(game, listing.player, value) : null
    const cappedPrice = bosmanFlip?.blockedReason ? Math.min(listing.price, Math.round(value * 0.50)) : listing.price
    const chance = saleChance(cappedPrice, value)
    if (chance <= 0) continue
    // 预算按轮共享；第一笔不受预算限制，免得贵球员永远卖不掉。
    if (deals > 0 && spent + cappedPrice > NPC_ROUND_BUDGET) continue
    if (chance < 1 && !derivedRng(game.seed, 'market', round, listing.player.id).chance(chance)) continue
    if (!Number.isSafeInteger(proceeds + cappedPrice) || !Number.isSafeInteger(economy.balance + proceeds + cappedPrice)) return 0
    listing.price = cappedPrice
    proceeds += cappedPrice
    spent += cappedPrice
    deals += 1
    sold.push(listing)
    soldIds.add(listing.player.id)
  }
  economy.balance += proceeds
  creditTransferSale(game, proceeds)
  if (proceeds > 0) creditSeasonTransferSale(game, proceeds)
  // 卖出去就是卖出去：他练出来的卡全部销毁，人回到原始属性，买回来也是白板，且永久失去忠臣青训资格。
  for (const listing of sold) {
    archiveDepartingLegend(game, listing.player, 'departed')
    creditFfpRecycledCap(game, listing.player)
    endSatisfactionMembership(game, listing.player.id)
    recordTransfer(game, listing.player, '市场买家', listing.price, 'listing', game.clubName)
    breakYouthLoyalty(listing.player)
    listing.player.contract = undefined
    delete listing.player.valuationSince
    destroyPlayerCards(game, listing.player)
  }
  game.freeStars.push(...sold.map(l => l.player))
  market.listings = market.listings.filter(l => !soldIds.has(l.player.id))
  market.lastSettledRound = round
  return proceeds
}


/** 直接按底价成交（跳过谈判）：AI 和内部流程用。 */
export function buyFromClub(game: GameState, clubId: string, playerId: string): MarketOutcome {
  if (game.activeMatch) return fail('比赛进行中不能交易')
  if (!transferWindowOpen(game)) return fail('转会窗口已关闭')
  const team = game.aiTeams.find((item) => item.id === clubId)
  const player = team?.players.find((item) => item.id === playerId)
  if (!team || !player) return fail('球员不在该球队')
  if (isTsubasaPlayer(player)) return fail('足球小将联动球员不允许出售')
  if (isRetiringThisSeason(game, player)) return fail(retiringLockReason(player))
  const ffpErr = ffpTransferRestrictionError(game, { incoming: player })
  if (ffpErr) return fail(ffpErr)
  if (aiUntouchableIds(team).has(player.id)) return fail(`${player.name} 是${team.name}的非卖品`)
  const price = applyStaffBuyDiscount(game, clubAsking(game, player)) ?? 0
  if (!positive(price)) return fail('该球员目前是非卖品')
  const economy = economyOf(game)
  if (!validBalance(economy.balance)) return fail('余额数据无效')
  const buyerTax = computeBuyerTransferTax({ amount: price, tier: game.season?.tier, spentBefore: seasonTransferSpendOf(game) })
  const budgetCheck = checkTransferBudget(game, buyerTax.totalCost)
  if (!budgetCheck.ok) return fail(budgetCheck.error)
  const wageCheck = checkWageCapForSigning(game, player)
  if (!wageCheck.ok) return fail(wageCheck.error)
  breakYouthLoyalty(player)
  completeSigning(game, player, price, team.name, undefined, buyerTax.totalTax, price)
  team.players = team.players.filter((item) => item.id !== playerId)
  team.starPlayerIds = team.starPlayerIds.filter((id) => id !== playerId)
  team.playerNames = team.playerNames.filter((name) => name !== player.name)
  // 下赛季 AI 球队按世界名单重建，这里不清掉他就会再出现一个。
  removeWorldClubStar(game.world, clubId, playerId)
  const repaired = repairLineup(team.players, team.lineup)
  if (validateLineup(team.players, repaired.lineup).valid) team.lineup = repaired.lineup
  return { ok: true }
}

export function renewContract(game: GameState, playerId: string, years?: number): MarketOutcome {
  if (years !== undefined && (!Number.isSafeInteger(years) || years < CONTRACT_RENEWAL_MIN_YEARS || years > CONTRACT_RENEWAL_MAX_YEARS)) {
    return fail(`球员要求签订 ${CONTRACT_RENEWAL_MIN_YEARS}-${CONTRACT_RENEWAL_MAX_YEARS} 年合同`)
  }
  if (game.activeMatch) return fail('比赛进行中不能续约')
  const player = game.roster.find((item) => item.id === playerId)
  if (!player) return fail('球员不在你的阵容')
  const preview = previewContractRenewal(game, player, years)
  if (!preview.canRenew) return fail(preview.reason ?? '合同已签满年限，暂无需续约')
  if (!preview.validYears) return fail(preview.reason ?? `新合同需为 ${CONTRACT_RENEWAL_MIN_YEARS}-${CONTRACT_RENEWAL_MAX_YEARS} 年且晚于当前到期赛季`)
  const wageCheck = checkWageCapForRenewal(game, playerId, preview.demandedWage)
  if (!wageCheck.ok) return fail(wageCheck.error)
  player.contract = {
    ...(player.contract ?? {}),
    clubId: 'player',
    wage: preview.demandedWage,
    expiresSeason: preview.nextExpiresSeason,
    renewals: (player.contract?.renewals ?? 0) + 1,
    lastRenewedSeason: game.world?.seasonIndex ?? game.season?.index ?? 1,
    lastRenewedRound: game.season?.round ?? 1,
  }
  applySatisfactionRenewal(game, player, `renew:${game.world?.seasonIndex ?? game.season?.index ?? 1}:${game.season?.round ?? 1}:${player.id}:${player.contract.renewals}`)
  delete player.unhappy
  return { ok: true }
}

export function releasePlayer(game: GameState, playerId: string): MarketOutcome {
  if (game.activeMatch) return fail('比赛进行中不能解约')
  if (game.roster.length <= MIN_SQUAD) return fail(`阵容必须保留至少 ${MIN_SQUAD} 人`)
  const player = game.roster.find((item) => item.id === playerId)
  if (!player) return fail('球员不在你的阵容')
  if (isYouthTrainee(player)) return fail('在营青年请在青训页面退回或解约')
  if (isRetiringThisSeason(game, player)) return fail(retiringLockReason(player))
  const roster = game.roster.filter((item) => item.id !== playerId)
  const repaired = repairLineup(roster, game.lineup)
  if (!validateLineup(roster, repaired.lineup).valid) return fail('解约后无法组成合法阵容')
  archiveDepartingLegend(game, player, 'departed')
  game.roster = roster
  game.lineup = repaired.lineup
  endSatisfactionMembership(game, playerId)
  if (game.autoSubs) game.autoSubs = sanitizeAutoSubPlan(roster, game.lineup, game.autoSubs)
  breakYouthLoyalty(player)
  player.contract = undefined
  delete player.marketDay
  delete player.valuationSince
  player.releasedToMarket = true
  game.freeStars.push(player)
  return { ok: true }
}

export function aiTeamSalary(team: { players: Player[] }): number {
  return team.players.reduce((sum, player) => sum + wageForPlayer(player), 0)
}
