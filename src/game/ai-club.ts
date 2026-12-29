import { analyzeAIDepth, analyzeAINaturalDepth, analyzeAIPositionBalance, type AIDepth } from './ai-depth.ts'
import { recordTransfer } from './transfer-news.ts'
import { caCeilingOf, caOf } from './ca.ts'
import { STAGES_PER_LEVEL, TIER_ROUND_INCOME, facilityLevel, facilityUpgradeCost, fanCapForSeason, isFacilityAvailable, payWageBill, projectedRoundIncome } from './economy.ts'
import { advanceAiPositionComplex } from './position-complex.ts'
import {
  AI_FFP_ZERO_PAYROLL_CA,
  FFP_CHAMPIONS_TIER2_MAX,
  FFP_SOFT_CAP,
  FFP_START_SEASON,
  aiFfpAllowsSigning,
  aiFfpBudgetCap,
  aiSeasonTargetCapFromBalance,
  breakYouthLoyalty,
  computeRoundIncomeWithholding,
  createInitialFfpState,
  evaluateClubFfp,
  isAITitlePushSeason,
  isFfpActive,
  selectAIFfpCardPlan,
  settleRoundFfp,
} from './ffp.ts'
import { AVERAGE_ROUND_GAME_DAYS } from './calendar.ts'
import { derivedRng, splitSeed } from './rng.ts'
import { basePlayerMarketValue, playerMarketValue } from './pricing.ts'
import { untrainedPlayer } from './cards.ts'
import { keeperLoadoutFor, upgradeKeeperSignature } from './keeper-profiles.ts'
import { isOnMarketToday } from './market-window.ts'
import { scoutKeepsOnMarket } from './scouting.ts'
import { TIER_RANK, negotiationDemands } from './negotiation.ts'
import { rosterWageBill, wageForPlayer } from './wages.ts'
import {
  ATTR_BREAKTHROUGH_AMOUNT,
  MAX_ATTR_BREAKTHROUGHS_PER_ATTR,
  MAX_TOTAL_CEILING_BONUS,
  attrHardLimit,
  attrMax,
  attrRating,
  hiddenOverflowGain,
  mainOverflowGain,
  isMainAttr,
  mainAttrsFor,
  playerAttrBreakthroughCount,
  playerEmbeddedCeilingBonus,
} from './scale.ts'
import { CUP_CEILING_BONUS, cupCeilingBonusFromClaims, effectiveClubCeilings } from './cup-rewards.ts'
import { ACHIEVEMENT_CEILING_BONUSES, achievementCeilingBonusFromClaims } from './data/achievement-rewards.ts'
import { ALL_ATTRIBUTES, type AICard, type AIClubState, type AITeam, type AttrKey, type Attributes, type FacilityId, type FfpState, type GameState, type LegendBook, type LegendSkillId, type Player, type Position, type SkillId, type SkillTier, type TierId, type WorldClub, type WorldState } from './types.ts'
import type { SeasonCupId } from './season-cups.ts'
import { AI_TARGET_SQUAD, FULL_SQUAD, refreshAILineup } from './squad.ts'
import { cachedOwnerlessTeams } from './world.ts'
import { aiBuyDayForRound, aiBuysLeft, aiPeriodBuysLeft, aiSaleReplacementCreditsOf, aiUntouchableIds, collectAIOfferCommitments, noteAIBuy } from './transfer-rules.ts'
import { aiAvailabilityFromGame } from './ai-competitiveness.ts'
import { TYCOON_EXTRA_UPGRADES_PER_ROUND, evaluateSeasonTycoonTakeovers, isTycoonActive } from './ai-tycoon.ts'
import { aiRecruitmentContext, rankAIRecruitmentCandidates, type AIRecruitmentPriority } from './ai-recruitment.ts'
import { aiOfferCommitments } from './ai-transfer-commitments.ts'
import { aiSkillCombatQuality, simulateAITrainingRound } from './ai-training.ts'
import { isMatchStaminaSkill } from './ai-tactics.ts'
import { SHOP_BREAKTHROUGH_BOOK_ATTRS, SHOP_BREAKTHROUGH_BOOK_SEASON_CAP, shopCatalog } from './shop.ts'
import { hasInventoryBookAtOrAbove, storeInventoryBook } from './legend-books.ts'
import { settleAIYouthGrowth } from './youth.ts'
import { CEILING_BREAK_GOLD_BONUS, LEGEND_SKILL_IDS } from './data/legend-skills.ts'
import { PEAK_SKILLS } from './data/peak-skills.ts'
import { legendValue } from './legend-bonus.ts'
import { legendCoachCeilingBonus, legendCoachForClub } from './legend-coaches.ts'
import { clampMainAttrsToCaps, effectiveMainCaps, maxTotalMainCaps } from './peak-reward.ts'

/**
 * 电脑球队的经营。
 *
 * 玩家有经济面板，电脑球队以前只有一份“强度”数字：不会买人、不升设施、也不培养。
 * 这里给每支球队补上一份自己的账本，规则照抄玩家的：收入看球迷和设施，升级要花钱，
 * 培养按设施阶段抽概率，练出来的卡只留评分最高的那张（等于自动装备最好的卡）。
 *
 * 全部是确定性的：同一份存档、同一个种子、同一天，结果完全一样。
 */

/** 设施列表，顺序也是电脑球队的升级偏好：先修球场，再修青训，中后期同步建全天候训练基地与实验室。 */
export const AI_FACILITIES: readonly FacilityId[] = ['stadium', 'academy', 'medical', 'psychology', 'tactics', 'shop', 'sponsor', 'weather', 'analytics']

type TierProfile = {
  /** 开局余额。 */
  balance: number
  fans: number
  /** 开局设施阶段区间（含两端）。 */
  stage: readonly [number, number]
  /** 所有设施开局至少几阶段：顶级球队一开局就是 3 级（第 11 阶段）以上。 */
  minStage: number
  /** 留底资金：低于这个数就不再买人。 */
  reserve: number
  /** 本赛季还有买人名额时，升设施前最少留下的钱占 reserve 的比例（>= 1，避免设施升级把转会预算抽干）。 */
  upgradeFloor: number
  /** 每轮最多升几次设施（小数按轮累计）：二级慢、一级积极、顶级最快。 */
  upgradePerRound: number
  /** 抢人时最多愿意出到估值的几倍。级别越高越敢花。 */
  overpay: number
  /** 每个游戏日的培养次数区间（含两端）。 */
  perDay: readonly [number, number]
}

const TIER_PROFILE: Record<TierId, TierProfile> = {
  champions: { balance: 12_000_000, fans: 44_000, stage: [12, 18], minStage: 11, reserve: 3_000_000, upgradeFloor: 2.5, upgradePerRound: 4, overpay: 1.2, perDay: [3, 5] },
  division1: { balance: 6_000_000, fans: 17_000, stage: [8, 13], minStage: 1, reserve: 1_500_000, upgradeFloor: 2, upgradePerRound: 2, overpay: 1.1, perDay: [3, 5] },
  division2: { balance: 2_500_000, fans: 6_000, stage: [3, 7], minStage: 1, reserve: 600_000, upgradeFloor: 1, upgradePerRound: 0.6, overpay: 1.0, perDay: [2, 3] },
}

export const aiTierProfile = (tier: TierId): TierProfile => TIER_PROFILE[tier]

/** 每个赛季初 AI 按联赛级别从当季商店货架领取的金色技能书数量（级别越高越多）。 */
export const AI_SEASON_SHOP_BOOKS: Record<TierId, number> = {
  division2: 2,
  division1: 4,
  champions: 6,
}

function shuffleWith<T>(items: readonly T[], rng: ReturnType<typeof derivedRng>): T[] {
  const out = [...items]
  for (let i = out.length - 1; i > 0; i--) {
    const j = rng.int(i + 1)
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

/**
 * 赛季初按联赛级别从当季商店货架（shopCatalog）为 AI 发放金色技能书（永久入库、幂等不重发）：
 * - 先锋联赛 2 本 / 季，精英联赛 4 本 / 季，冠军联赛 6 本 / 季；
 * - 自动跳过库存里已有的书；4 本及以上时保证外场、门将、辅助均衡覆盖；
 * - 冠军联赛另外按赛季解锁少量传奇挑战书，独立记账。
 */
export function grantAISeasonShopBooks(
  state: AIClubState,
  club: Pick<WorldClub, 'id' | 'tier'>,
  worldSeed: number,
  seasonIndex: number,
): number {
  const season = Math.max(1, Math.floor(Number.isFinite(seasonIndex) ? seasonIndex : 1))
  const advanced = grantAISeasonLegendBook(state, club, worldSeed, season)
  if ((state.booksSeason ?? 0) >= season) return advanced
  const count = AI_SEASON_SHOP_BOOKS[club.tier] ?? AI_SEASON_SHOP_BOOKS.division2
  const catalog = shopCatalog(worldSeed, season)
  const existing = state.books ?? []
  const available = catalog.filter((offer) => !hasInventoryBookAtOrAbove(existing, offer))
  const rng = derivedRng(worldSeed, 'ai-shop-books', club.id, season)
  const outfield = shuffleWith(available.filter((offer) => offer.category === 'main' && offer.scope === 'field'), rng)
  const gk = shuffleWith(available.filter((offer) => offer.category === 'main' && offer.scope === 'gk'), rng)
  const aux = shuffleWith(available.filter((offer) => offer.category === 'auxiliary'), rng)

  const picked: LegendBook[] = []
  const take = (pool: typeof available, max: number) => {
    while (picked.length < count && max > 0 && pool.length > 0) {
      const offer = pool.shift()!
      picked.push({ id: offer.id, tier: offer.tier })
      max--
    }
  }
  if (count >= 4) {
    take(gk, 1)
    take(aux, 1)
    take(outfield, count - picked.length)
  } else {
    take(outfield, 1)
  }
  if (picked.length < count) {
    const rest = shuffleWith([...outfield, ...gk, ...aux], rng)
    take(rest, count - picked.length)
  }
  for (const book of picked) storeInventoryBook(existing, book)
  if (picked.length) state.books = existing
  state.booksSeason = season
  return picked.length + advanced
}

/** 只取已开放的传奇挑战书，不把杯赛专属奖品或未开放商店商品放进池子。 */
function grantAISeasonLegendBook(
  state: AIClubState,
  club: Pick<WorldClub, 'id' | 'tier'>,
  worldSeed: number,
  season: number,
): number {
  if (club.tier !== 'champions' || season < 2 || (state.legendBooksSeason ?? 0) >= season) return 0
  const tier = season === 2 ? 'gold' : 'rainbow'
  const available = LEGEND_SKILL_IDS.map((id): LegendBook => ({ id, tier }))
    .filter((book) => !hasInventoryBookAtOrAbove(state.books, book))
  state.legendBooksSeason = season
  if (!available.length) return 0
  const rng = derivedRng(worldSeed, 'ai-legend-books', club.id, season)
  storeInventoryBook(state.books ??= [], available[rng.int(available.length)])
  return 1
}

const AI_PARITY_STAMINA_LEGEND_POOL: readonly LegendSkillId[] = [
  'lg_marathon',
  'lg_second_half_legs',
  'lg_stamina_regen',
  'lg_second_win',
  'lg_halftime_recovery',
  'lg_press_machine',
  'lg_off_ball_economy',
  'lg_defensive_economy',
  'lg_wing_engine',
  'lg_tackle_second_wind',
]

const AI_PARITY_COMBAT_LEGEND_POOL: readonly LegendSkillId[] = [
  'lg_slide_tackle',
  'lg_goal_line_clearance',
  'lg_vision_master',
  'lg_pass_vision',
  'lg_calm_mind',
  'lg_anticipate',
  'lg_opportunist',
  'lg_low_drive',
  'lg_off_ball_iq',
  'lg_leader',
  'lg_set_piece_iq',
  'lg_ceiling_break',
]

/**
 * 联机高阶 AI（冠联 / 精英）传奇书库对标与存量卡面技能重训（幂等）：
 * - 真人玩家从 S2 起通过 PvE 传奇挑战通常累积 20–50 本传奇书（含全套续航/经济书），而旧版 AI 仅靠每季 1 本随机书导致几乎零续航书；
 * - 本函数从完全相同的公开 LEGEND_SKILLS 池为 S4+ 冠联 / S5+ 精英无主 AI 补齐合理数量的比赛续航与核心战术传奇书（仍远低于真人书库规模）；
 * - 每赛季至多执行一次存量首发/核心替补技能重训：对缺少续航书或携带错位花活书的成品卡跑至多 2 次真实 simulateAITrainingRound，
 *   保留球员已合法获得的 CA 属性不赠免费属性，仅在真实训出更优实战技能组合时替换卡面技能并写回阵容。
 */
export function reconcileAILegendBookLibraries(
  world: Pick<WorldState, 'clubs' | 'seasonIndex'>,
  aiClubs: Record<string, AIClubState> | undefined,
  teams: Record<string, AITeam> | undefined,
  worldSeed: number,
  owners: Readonly<Record<string, string>> = {},
): { clubsWithBooks: number; playersRefreshed: number } {
  if (!aiClubs || world.seasonIndex < 4) return { clubsWithBooks: 0, playersRefreshed: 0 }
  const season = world.seasonIndex
  let clubsWithBooks = 0
  let playersRefreshed = 0

  for (const club of world.clubs) {
    if (club.isPlayer) continue
    const owner = owners[club.id]
    if (owner && !owner.startsWith('club:')) continue
    if (club.tier !== 'champions' && !(club.tier === 'division1' && season >= 5)) continue
    const state = aiClubs[club.id]
    if (!state) continue

    const books = (state.books ??= [])
    const rng = derivedRng(worldSeed, 'ai-legend-parity', club.id, season)
    const targetStamina = club.tier === 'champions' ? 4 : 2
    const targetTotalLegends = club.tier === 'champions'
      ? Math.min(12, season + 4)
      : Math.min(6, Math.max(2, season - 2))

    let added = 0
    const countOwnedStamina = () => books.filter((b) => AI_PARITY_STAMINA_LEGEND_POOL.includes(b.id as LegendSkillId) && b.tier === 'rainbow').length
    const countOwnedLegends = () => books.filter((b) => b.id.startsWith('lg_') && b.tier === 'rainbow').length

    if (countOwnedStamina() < targetStamina) {
      const missingStamina = shuffleWith(
        AI_PARITY_STAMINA_LEGEND_POOL.filter((id) => !hasInventoryBookAtOrAbove(books, { id, tier: 'rainbow' })),
        rng,
      )
      for (const id of missingStamina) {
        if (countOwnedStamina() >= targetStamina) break
        storeInventoryBook(books, { id, tier: 'rainbow' })
        added++
      }
    }
    if (countOwnedLegends() < targetTotalLegends) {
      const missingCombat = shuffleWith(
        AI_PARITY_COMBAT_LEGEND_POOL.filter((id) => !hasInventoryBookAtOrAbove(books, { id, tier: 'rainbow' })),
        rng,
      )
      for (const id of missingCombat) {
        if (countOwnedLegends() >= targetTotalLegends) break
        storeInventoryBook(books, { id, tier: 'rainbow' })
        added++
      }
    }
    if (added > 0) clubsWithBooks++

    const team = teams?.[club.id]
    if (!team?.players?.length || (state.skillRefreshSeason ?? 0) >= season) continue
    const starterIds = new Set(team.lineup.starters.map((s) => s.playerId))
    const benchTopIds = new Set(team.lineup.bench.slice(0, 3))
    const cupBonus = aiTrainingCeilingBonus(state)
    const coachId = legendCoachForClub(club.id) ? club.id : undefined

    for (let slot = 0; slot < team.players.length; slot++) {
      const player = team.players[slot]
      if (!player || player.positions.GK > 0) continue
      if (!starterIds.has(player.id) && !benchTopIds.has(player.id)) continue
      const owner = ownerOf(player)
      const cardEntry = Object.entries(state.cards).find(([k, c]) => c && (c.owner === owner || (c.owner === undefined && k === String(slot))))
      const cardKey = cardEntry?.[0] ?? String(slot)
      const card = cardEntry?.[1]
      if (!card || card.rating < 1000) continue
      const pos = primaryPosition(player)
      const currentSkills = card.skills ?? player.skills
      const currentTiers = card.skills ? card.skillTiers : player.skillTiers
      const hasStaminaSkill = currentSkills.some((id) => isMatchStaminaSkill(id))
      const hasMismatchSkill = currentSkills.some((id) => aiSkillCombatQuality(id, pos) < 0)
      if (hasStaminaSkill && !hasMismatchSkill) continue

      const oldScore = aiSkillScore(currentSkills, currentTiers, pos)
      const hadCeilingBreak = currentSkills.includes('lg_ceiling_break')
      let bestSkills: SkillId[] | null = null
      let bestTiers: Partial<Record<SkillId, SkillTier>> | null = null
      let bestRoute: Player['routeId'] | undefined
      let bestScore = oldScore

      for (let attempt = 0; attempt < 2; attempt++) {
        const trained = simulateAITrainingRound(
          player,
          splitSeed(worldSeed, `ai-skill-refresh-${club.id}-s${season}-${slot}-${attempt}`),
          state.economy,
          season,
          cupBonus,
          team.players,
          state.books,
          coachId,
        )
        const candSkills = [...trained.skills]
        const candTiers = trained.skillTiers ? { ...trained.skillTiers } : {}
        if (hadCeilingBreak && !candSkills.includes('lg_ceiling_break')) continue
        const candScore = aiSkillScore(candSkills, candTiers, pos)
        if (candScore >= bestScore + 4 && candSkills.some((id) => isMatchStaminaSkill(id))) {
          bestScore = candScore
          bestSkills = candSkills
          bestTiers = candTiers
          bestRoute = trained.routeId
        }
      }

      if (bestSkills && bestTiers) {
        const updatedCard: AICard = {
          ...card,
          skills: bestSkills,
          skillTiers: bestTiers,
          ...(bestRoute ? { routeId: bestRoute } : {}),
        }
        state.cards[cardKey] = updatedCard
        // 仅更新卡面技能与路线，保持玩家当前经 FFP 预算后的 attrs 不变，绝不赠送免费 CA 或破坏 FFP 计帽。
        if (applyCardSkills(player, updatedCard)) playersRefreshed++
      }
    }
    state.skillRefreshSeason = season
  }

  return { clubsWithBooks, playersRefreshed }
}

/** 给世界里全部非玩家（且联机无主）的 AI 俱乐部幂等发放当季商店技能书。 */
export function grantAllAISeasonShopBooks(
  world: Pick<WorldState, 'clubs' | 'seasonIndex'>,
  aiClubs: Record<string, AIClubState> | undefined,
  worldSeed: number,
  owners: Readonly<Record<string, string>> = {},
): number {
  if (!aiClubs) return 0
  let total = 0
  for (const club of world.clubs) {
    if (club.isPlayer || owners[club.id]) continue
    const state = aiClubs[club.id]
    if (!state) continue
    total += grantAISeasonShopBooks(state, club, worldSeed, world.seasonIndex)
  }
  return total
}

/**
 * 设施升级留底：本赛季还有买人名额且未满员时，按 `reserve * upgradeFloor` 先给转会留足可用现金；
 * 用完当季买人名额或阵容满员后，回落到 `reserve`（仍绝不低于买人留底线）。
 */
export function aiUpgradeFloor(
  state: Pick<AIClubState, 'transfers'>,
  tier: TierId,
  seasonIndex: number,
  squadSize = 0,
  round?: number,
): number {
  const profile = TIER_PROFILE[tier] ?? TIER_PROFILE.division2
  const canBuy = squadSize < AI_SQUAD_LIMIT && aiPeriodBuysLeft(state, seasonIndex, 0, round) > 0
  const multiplier = canBuy ? Math.max(1, profile.upgradeFloor) : 1
  return Math.round(profile.reserve * multiplier)
}

/**
 * 一次训练 = 玩家的一整轮培养（30 个时段），直接调用玩家同一套训练规则。
 * 每天练几个人由 perDay 决定；成长只受球员自己的 PA 上限约束，没有额外加成。
 */
/** 电脑球队阵容上限：比玩家的 25 人低，抢人时会留出位置。 */
/** 电脑球队名单上限：25 人名单再留 4 个签人的空位。 */
export const AI_SQUAD_LIMIT = 29
/** 补位最低基础 CA：低于这个值的人再便宜也不买，宁可留空等下一轮。 */
export const AI_FILL_MIN_CA = 220
/** 名单少于这个数就算“人手不够”，会去自由市场补人（保持 25 人目标，为 22 人放人红线留出 3 人缓冲）。 */
export const AI_DEPTH_TARGET = AI_TARGET_SQUAD
/** 一个赛季最多攒下几个外来球员，免得存档越滚越大。 */
const AI_SIGNING_LIMIT = 6

/** 是否为真实球星（含退役重生球星），与随机填充普通人区分。 */
export function isRealStar(player: Pick<Player, 'starKey' | 'era'>): boolean {
  return Boolean(player.starKey || (player.era && player.era !== 'random'))
}

/**
 * 同步 AI 俱乐部新签入/挖入的真实球星归属到 world.clubs[].starPlayerIds、team.starPlayerIds 与 world.starAges，
 * 避免跨赛季滚动时因未登记而被当成无效球星丢弃。
 */
export function registerAIStar(
  world: Pick<WorldState, 'clubs' | 'starAges'> | undefined,
  clubId: string,
  team: Pick<AITeam, 'starPlayerIds' | 'playerNames'> | undefined,
  player: Pick<Player, 'id' | 'name' | 'age' | 'starKey' | 'era'>,
): boolean {
  if (!isRealStar(player)) return false
  let changed = false
  if (team && !Object.isFrozen(team)) {
    if (!team.starPlayerIds.includes(player.id)) {
      team.starPlayerIds = [...team.starPlayerIds, player.id]
      changed = true
    }
    if (!team.playerNames.includes(player.name)) {
      team.playerNames = [...team.playerNames, player.name]
      changed = true
    }
  }
  if (world && !Object.isFrozen(world)) {
    let clubs = world.clubs
    const replaceClub = (index: number, nextClub: WorldClub) => {
      if (Object.isFrozen(clubs)) {
        clubs = [...clubs]
        world.clubs = clubs
      }
      clubs[index] = nextClub
    }
    for (let i = 0; i < clubs.length; i++) {
      const other = clubs[i]
      if (other.id === clubId) continue
      if (other.starPlayerIds.includes(player.id)) {
        const nextIds = other.starPlayerIds.filter((id) => id !== player.id)
        if (Object.isFrozen(other)) replaceClub(i, { ...other, starPlayerIds: nextIds })
        else other.starPlayerIds = nextIds
        changed = true
      }
    }
    const clubIdx = clubs.findIndex((item) => item.id === clubId)
    if (clubIdx >= 0) {
      const club = clubs[clubIdx]
      if (!club.starPlayerIds.includes(player.id)) {
        const nextIds = [...club.starPlayerIds, player.id]
        if (Object.isFrozen(club)) replaceClub(clubIdx, { ...club, starPlayerIds: nextIds })
        else club.starPlayerIds = nextIds
        changed = true
      }
    }
    if (world.starAges[player.id] === undefined) {
      if (Object.isFrozen(world.starAges)) {
        world.starAges = { ...world.starAges, [player.id]: player.age ?? 24 }
      } else {
        world.starAges[player.id] = player.age ?? 24
      }
      changed = true
    }
  }
  return changed
}

/** 电脑球队眼里的身价：和市场估值同一份曲线，出价才不会总是低于起拍价。 */
export function playerValue(player: Pick<Player, 'attrs' | 'positions'> & Partial<Pick<Player, 'era' | 'starKey' | 'youthOrigin' | 'age'>>, seasonIndex?: number): number {
  return playerMarketValue(player, seasonIndex)
}

export function playerCa(player: Pick<Player, 'attrs' | 'positions'>): number {
  return caOf(player.attrs, player.positions.GK > 0)
}

/** 位置分组：电脑球队按这五个位置比较“有没有更强的选择”。 */
export function AI_SLOT_ORDER(): readonly string[] {
  return ['GK', 'CB', 'W', 'CM', 'ST']
}

export function primaryPosition(player: Pick<Player, 'positions'>): Position {
  let best: keyof Player['positions'] = 'CM'
  let value = -1
  for (const key of AI_SLOT_ORDER() as (keyof Player['positions'])[]) {
    const score = player.positions[key] ?? 0
    if (score > value) {
      best = key
      value = score
    }
  }
  return best
}

/** 新存档里每支电脑球队的起步状态：级别越高，家底越厚、设施越好。 */
export function createAIClub(club: Pick<WorldClub, 'id' | 'tier'>, seed: number): AIClubState {
  const profile = TIER_PROFILE[club.tier] ?? TIER_PROFILE.division2
  const rng = derivedRng(seed, 'ai-club', club.id)
  const [low, high] = profile.stage
  const stage = low + rng.int(high - low + 1)
  const floor = Math.max(1, profile.minStage)
  return {
    economy: {
      balance: Math.round(profile.balance * (0.8 + rng.float() * 0.4)),
      fans: Math.round(profile.fans * (0.8 + rng.float() * 0.4)),
      stageVersion: 4,
      stadium: stage,
      academy: Math.max(floor, stage - rng.int(3)),
      medical: Math.max(floor, stage - rng.int(4)),
      shop: Math.max(floor, stage - rng.int(3)),
      sponsor: Math.max(floor, stage - rng.int(4)),
      psychology: Math.max(floor, stage - rng.int(3)),
      tactics: Math.max(floor, stage - rng.int(4)),
      // 两座赛季解锁型功能设施统一从 1 阶段起步，与老服迁移后的 AI 保持一致。
      analytics: 1,
      weather: 1,
      lastIncomeRound: 0,
    },
    progress: 0,
    cards: {},
    signings: [],
    trained: 0,
    upgrades: 0,
  }
}

/** 给整个世界的电脑球队补齐账本；已有的不覆盖。 */
export function seedAIClubs(world: WorldState, seed: number): Record<string, AIClubState> {
  const clubs: Record<string, AIClubState> = {}
  for (const club of world.clubs) {
    if (club.isPlayer) continue
    const state = createAIClub(club, splitSeed(seed, `ai-club-${club.id}`))
    grantAISeasonShopBooks(state, club, seed, world.seasonIndex)
    clubs[club.id] = state
  }
  return clubs
}

export function aiClubOf(aiClubs: Record<string, AIClubState> | undefined, world: WorldState, clubId: string, seed: number): AIClubState | undefined {
  const club = world.clubs.find((item) => item.id === clubId)
  if (!club) return undefined
  const book = (aiClubs ??= {})
  const state = (book[clubId] ??= createAIClub(club, splitSeed(seed, `ai-club-${clubId}`)))
  grantAISeasonShopBooks(state, club, seed, world.seasonIndex)
  return state
}

/* ---------------------------------------------------------------- 培养、装备 */

const ownerOf = (player: Pick<Player, 'id' | 'enName'>): string => `${player.id}|${player.enName}`

/**
 * 这个槽位上这名球员自己的卡。卡跟人走：槽位上换了人（签人、赛季重建），
 * 旧卡属于上一个人，不能套给新人，这里按新人现在的属性重新开一张。
 */
function cardOf(state: AIClubState, slot: number, base: Player): AICard {
  const key = String(slot)
  const owner = ownerOf(base)
  const existing = state.cards[key]
  // 老账本的卡没有 owner：认作槽位上现在这个人的。
  if (existing && (existing.owner === undefined || existing.owner === owner)) {
    existing.owner = owner
    const keeper = keeperLoadoutFor(base)
    if (keeper) upgradeKeeperSignature(existing, keeper)
    return existing
  }
  const card: AICard = { rating: playerCa(base), attrs: { ...base.attrs }, owner }
  state.cards[key] = card
  return card
}

const SKILL_TIER_SCORE: Record<SkillTier, number> = { silver: 6, gold: 10, rainbow: 15 }

function aiSkillScore(
  skills?: readonly SkillId[],
  skillTiers?: Partial<Record<SkillId, SkillTier>>,
  position?: Position,
): number {
  if (!skills?.length) return 0
  let total = 0
  for (const id of skills) {
    total += SKILL_TIER_SCORE[skillTiers?.[id] ?? 'silver'] + aiSkillCombatQuality(id, position)
  }
  return total
}

function sameSkills(
  a: readonly SkillId[] | undefined,
  aTiers: Partial<Record<SkillId, SkillTier>> | undefined,
  b: readonly SkillId[] | undefined,
  bTiers: Partial<Record<SkillId, SkillTier>> | undefined,
): boolean {
  const left = a ?? []
  const right = b ?? []
  if (left.length !== right.length) return false
  for (let i = 0; i < left.length; i++) {
    if (left[i] !== right[i]) return false
    if ((aTiers?.[left[i]] ?? 'silver') !== (bTiers?.[right[i]] ?? 'silver')) return false
  }
  return true
}

/** 把 AI 卡上学会的技能及球风路线同步到球员身上；首次改写前快照原始技能到 baseSkills，确保下次培养与转会还原不受污染。 */
function applyCardSkills(player: Player, card: AICard): boolean {
  let updated = false
  if (card.routeId !== undefined && (player.routeId ?? null) !== (card.routeId ?? null)) {
    if (card.routeId) player.routeId = card.routeId
    else delete player.routeId
    updated = true
  }
  if (!card.skills) return updated
  if (sameSkills(player.skills, player.skillTiers, card.skills, card.skillTiers)) return updated
  if (player.baseSkills === undefined) {
    player.baseSkills = [...player.skills]
    player.baseSkillTiers = player.skillTiers ? { ...player.skillTiers } : {}
  }
  player.skills = [...card.skills]
  player.skillTiers = card.skillTiers ? { ...card.skillTiers } : {}
  return true
}

function clampAttrs(attrs: Attributes, gk: boolean, clubBonus = 0): void {
  for (const key of ALL_ATTRIBUTES) {
    const max = isMainAttr(key, gk)
      ? (clubBonus > 0 ? attrHardLimit(key, gk) : attrMax(key, gk))
      : Math.max(attrMax(key, gk), attrHardLimit(key, gk))
    if (!Number.isFinite(attrs[key])) attrs[key] = 0
    if (attrs[key] > max) attrs[key] = max
    if (attrs[key] < 0) attrs[key] = 0
  }
}

function hasPlayerBreakthrough(
  player?: Pick<Player, 'attrBreakthroughCounts' | 'attrBreakthroughBonus'>,
): boolean {
  if (!player) return false
  for (const v of Object.values(player.attrBreakthroughCounts ?? {})) if ((v ?? 0) > 0) return true
  for (const v of Object.values(player.attrBreakthroughBonus ?? {})) if ((v ?? 0) > 0) return true
  return false
}

function aiCardCeilingBonus(
  state: AIClubState,
  clubId?: string,
  skills?: readonly SkillId[],
  skillTiers?: Partial<Record<SkillId, SkillTier>>,
  player?: Pick<Player, 'attrBreakthroughCounts' | 'attrBreakthroughBonus'>,
): number {
  const list: SkillId[] = skills ? [...skills] : []
  const skillBreak = legendValue({ skills: list, skillTiers }, 'lg_ceiling_break', CEILING_BREAK_GOLD_BONUS)
  const peakBreak = list.some((id) => Object.hasOwn(PEAK_SKILLS, id)) ? 50 : 0
  const playerBreak = hasPlayerBreakthrough(player) ? ATTR_BREAKTHROUGH_AMOUNT : 0
  return aiTrainingCeilingBonus(state) + legendCoachCeilingBonus(clubId) + skillBreak + peakBreak + playerBreak
}

/** 将 AI 球队中超限的培养卡、现役球员及新援（含《上限突破》回调与全上限奖励 +500 总封顶）夹回并重算卡评分。 */
export function reconcileAIClubCeilingBreak(clubId: string, state: AIClubState | undefined, team: AITeam | undefined): boolean {
  let changed = false
  const clubBonus = (state ? aiTrainingCeilingBonus(state) : 0) + legendCoachCeilingBonus(clubId)
  const players = team?.players ?? []
  const playerByOwner = new Map<string, Player>()
  for (const player of players) playerByOwner.set(ownerOf(player), player)
  if (state?.cards) {
    for (const [slotKey, card] of Object.entries(state.cards)) {
      if (!card) continue
      const player = (card.owner !== undefined ? playerByOwner.get(card.owner) : undefined) ?? players[Number(slotKey)]
      if (!player) continue
      const gk = player.positions.GK > 0
      const caps = card.skills?.includes('lg_ceiling_break')
        ? effectiveMainCaps(player.ceilings, gk, clubBonus, card, player)
        : maxTotalMainCaps(player, gk)
      if (clampMainAttrsToCaps(card.attrs, gk, caps)) {
        card.rating = playerCa({ attrs: card.attrs, positions: player.positions })
        changed = true
      }
    }
  }
  for (const player of players) {
    const gk = player.positions.GK > 0
    const caps = player.skills?.includes('lg_ceiling_break')
      ? effectiveMainCaps(player.ceilings, gk, clubBonus, player, player)
      : maxTotalMainCaps(player, gk)
    if (clampMainAttrsToCaps(player.attrs, gk, caps)) changed = true
  }
  for (const signing of state?.signings ?? []) {
    const gk = signing.positions.GK > 0
    const caps = signing.skills?.includes('lg_ceiling_break')
      ? effectiveMainCaps(signing.ceilings, gk, clubBonus, signing, signing)
      : maxTotalMainCaps(signing, gk)
    if (clampMainAttrsToCaps(signing.attrs, gk, caps)) changed = true
  }
  return changed
}

/**
 * 自动装备评分更高的卡：优先按球员身份（owner）跨槽位找回他自己练出的最强卡，
 * 避免换季或买卖球员导致槽位顺移时把球星/主力的培养卡清零；
 * 评分不高于现在的不装，球员比卡强时反过来更新卡；别人的卡一律不套给新人。
 */
export function equipAICards(state: AIClubState, players: Player[], clubId?: string): boolean {
  const byOwner = new Map<string, AICard>()
  const legacyBySlot = new Map<string, AICard>()
  for (const [key, card] of Object.entries(state.cards)) {
    if (!card) continue
    if (card.owner === undefined) {
      legacyBySlot.set(key, card)
      continue
    }
    const prev = byOwner.get(card.owner)
    if (
      !prev
      || card.rating > prev.rating + 0.5
      || (Math.abs(card.rating - prev.rating) <= 0.5 && aiSkillScore(card.skills, card.skillTiers) > aiSkillScore(prev.skills, prev.skillTiers))
    ) {
      byOwner.set(card.owner, card)
    }
  }
  const nextCards: Record<string, AICard> = {}
  let changed = false
  for (let slot = 0; slot < players.length; slot++) {
    const player = players[slot]
    if (!player) continue
    const key = String(slot)
    const owner = ownerOf(player)
    let card = byOwner.get(owner)
    if (!card) {
      const legacy = legacyBySlot.get(key)
      if (legacy) {
        legacy.owner = owner
        card = legacy
      }
    }
    const current = playerCa(player)
    if (card) {
      const keeper = keeperLoadoutFor(player)
      if (keeper && upgradeKeeperSignature(card, keeper)) changed = true
    }
    if (!card) {
      nextCards[key] = { rating: current, attrs: { ...player.attrs }, owner }
      continue
    }
    if (card.rating > current + 0.5) {
      const clubBonus = aiCardCeilingBonus(state, clubId, card.skills ?? player.skills, card.skills ? card.skillTiers : player.skillTiers, player)
      for (const attr of ALL_ATTRIBUTES) player.attrs[attr] = card.attrs[attr] ?? player.attrs[attr]
      clampAttrs(player.attrs, player.positions.GK > 0, clubBonus)
      applyCardSkills(player, card)
      nextCards[key] = card
      changed = true
    } else if (current > card.rating + 0.5) {
      nextCards[key] = {
        rating: current,
        attrs: { ...player.attrs },
        skills: [...player.skills],
        skillTiers: player.skillTiers ? { ...player.skillTiers } : {},
        owner,
      }
    } else {
      if (card.skills && aiSkillScore(card.skills, card.skillTiers) > aiSkillScore(player.skills, player.skillTiers)) {
        if (applyCardSkills(player, card)) changed = true
      }
      nextCards[key] = card
    }
  }
  state.cards = nextCards
  return changed
}

/** 仅 AI 花钱加练配置（S5 起生效；区分普通蓄力队与冲冠专项队，严格限制单季次数与留底资金）。 */
export const AI_PAID_TRAINING_CONFIG: Record<TierId, {
  cost: number
  minBalance: number
  floor: number
  maxPerSeason: number
  titlePushCost: number
  titlePushFloor: number
  titlePushMaxPerSeason: number
}> = {
  champions: {
    cost: 800_000,
    minBalance: 90_000_000,
    floor: 85_000_000,
    maxPerSeason: 6,
    titlePushCost: 1_000_000,
    titlePushFloor: 25_000_000,
    titlePushMaxPerSeason: 60,
  },
  division1: {
    cost: 400_000,
    minBalance: 45_000_000,
    floor: 40_000_000,
    maxPerSeason: 6,
    titlePushCost: 500_000,
    titlePushFloor: 18_000_000,
    titlePushMaxPerSeason: 14,
  },
  division2: {
    cost: 180_000,
    minBalance: 15_000_000,
    floor: 12_000_000,
    maxPerSeason: 4,
    titlePushCost: 180_000,
    titlePushFloor: 12_000_000,
    titlePushMaxPerSeason: 4,
  },
}

/**
 * AI 购入单属性上限突破书配置：
 * - 严格对齐玩家商店限制：每赛季每种主属性（SHOP_BREAKTHROUGH_BOOK_ATTRS 共 12 种）至多购入 1 本（SHOP_BREAKTHROUGH_BOOK_SEASON_CAP = 1）；
 * - 吃书后上限加成直接写入并永久绑定在该球员身上（player.ceilings / attrBreakthroughCounts / attrBreakthroughBonus），
 *   同样受每名球员单项 2 次与全来源 +500 总上限封顶约束。
 */
export const AI_TITLE_PUSH_BREAKTHROUGH_CONFIG: Record<'champions' | 'division1', {
  cost: number
  floor: number
  normalFloor: number
  maxPerSeason: number
  maxPerAttrPerSeason: number
  maxPerRound: number
}> = {
  champions: {
    cost: 1_800_000,
    floor: 30_000_000,
    normalFloor: 55_000_000,
    maxPerSeason: SHOP_BREAKTHROUGH_BOOK_ATTRS.length * SHOP_BREAKTHROUGH_BOOK_SEASON_CAP,
    maxPerAttrPerSeason: SHOP_BREAKTHROUGH_BOOK_SEASON_CAP,
    maxPerRound: 2,
  },
  division1: {
    cost: 1_200_000,
    floor: 18_000_000,
    normalFloor: 30_000_000,
    maxPerSeason: SHOP_BREAKTHROUGH_BOOK_ATTRS.length * SHOP_BREAKTHROUGH_BOOK_SEASON_CAP,
    maxPerAttrPerSeason: SHOP_BREAKTHROUGH_BOOK_SEASON_CAP,
    maxPerRound: 1,
  },
}

/** 仅 AI 冠联冲冠模式补齐成长类传奇书的配置（每季最多 1 本，且仅限常规传奇挑战池）。 */
export const AI_TITLE_PUSH_BOOK_CONFIG = {
  cost: 4_000_000,
  floor: 45_000_000,
  maxPerSeason: 1,
  books: [
    'lg_ceiling_break',
    'lg_fast_learner',
    'lg_drill_master',
    'lg_technical_gift',
    'lg_physical_gift',
    'lg_match_ready',
  ] as readonly LegendSkillId[],
} as const

function ensureAIFfpState(
  state: AIClubState,
  club: Pick<WorldClub, 'id' | 'tier'>,
  seasonIndex: number,
  world?: Pick<WorldState, 'promotedToChampionsIds'>,
): FfpState {
  const tycoonActive = isTycoonActive(state, seasonIndex)
  if (!state.ffp || state.ffp.seasonIndex !== seasonIndex) {
    const prevRep = state.ffp?.repeaterSeasons ?? 0
    const prevBalance = state.economy.balance
    const initial = createInitialFfpState(seasonIndex, prevRep, Boolean(world?.promotedToChampionsIds?.includes(club.id)))
    state.ffp = {
      ...initial,
      seasonStartBalance: prevBalance,
      seasonTargetCap: aiFfpBudgetCap(club.tier, prevBalance, initial, { tycoonActive }),
    }
  } else if (state.ffp.seasonTargetCap === undefined || tycoonActive) {
    if (state.ffp.seasonStartBalance === undefined) state.ffp.seasonStartBalance = state.economy.balance
    state.ffp.seasonTargetCap = aiFfpBudgetCap(club.tier, state.economy.balance, state.ffp, { tycoonActive })
  }
  return state.ffp
}

function ensureAIPaidInvestment(
  state: AIClubState,
  tier: TierId,
  seasonIndex: number,
  targetCap?: number,
): NonNullable<AIClubState['paidInvestment']> {
  const tycoonActive = isTycoonActive(state, seasonIndex)
  if (!state.paidInvestment || state.paidInvestment.season !== seasonIndex) {
    state.paidInvestment = {
      season: seasonIndex,
      paidTrainings: 0,
      breakthroughs: 0,
      breakthroughAttrsUsed: {},
      booksBought: 0,
      titlePush: tycoonActive || isAITitlePushSeason(tier, targetCap),
    }
  } else {
    state.paidInvestment.breakthroughAttrsUsed ??= {}
    if (tycoonActive) {
      state.paidInvestment.titlePush = true
    } else if (state.paidInvestment.titlePush === undefined && targetCap !== undefined) {
      state.paidInvestment.titlePush = isAITitlePushSeason(tier, targetCap)
    }
  }
  return state.paidInvestment
}

/**
 * 评估 AI 俱乐部当前是否已出现「主力快摸到当前天花板、原因在于俱乐部上限不足（< +500）」的瓶颈，
 * 并列出尚未获得过的杯赛上限目标（含未拿过的传奇杯彩书）与尚未解锁的成就上限目标，
 * 供比赛轮换、赛中战术、买上限书与冲冠策略统一决策，避免 AI 傻傻卡在当前上限原地空转。
 */
export function evaluateAICeilingGoal(
  state: AIClubState,
  club: Pick<WorldClub, 'id' | 'tier'>,
  team: AITeam | undefined,
  seasonIndex: number,
): NonNullable<AIClubState['ceilingGoal']> {
  const cupBonus = cupCeilingBonusFromClaims(state.cupCeilingClaims)
  const achBonus = achievementCeilingBonusFromClaims(state.achievements?.claimed)
  const coachBonus = legendCoachCeilingBonus(club.id)
  const clubBonus = cupBonus + achBonus + coachBonus
  const missingClubBonus = Math.max(0, MAX_TOTAL_CEILING_BONUS - clubBonus)

  const targetCups: SeasonCupId[] = []
  if (missingClubBonus > 0) {
    if (cupBonus < CUP_CEILING_BONUS.cross && !state.cupCeilingClaims?.cross) targetCups.push('cross')
    if (club.tier === 'champions' && cupBonus < CUP_CEILING_BONUS.champions && !state.cupCeilingClaims?.champions) targetCups.push('champions')
    if (club.tier === 'division1' && cupBonus < CUP_CEILING_BONUS.league && !state.cupCeilingClaims?.league) targetCups.push('league')
    if (club.tier === 'division2' && cupBonus < CUP_CEILING_BONUS.community && !state.cupCeilingClaims?.community) targetCups.push('community')
  }
  if (club.tier === 'champions' && !hasInventoryBookAtOrAbove(state.books, { id: 'lg_legend_star', tier: 'rainbow' })) {
    targetCups.push('legend')
  }

  const claimed = state.achievements?.claimed ?? {}
  const targetAchievements = missingClubBonus > 0
    ? Object.keys(ACHIEVEMENT_CEILING_BONUSES).filter((id) => !claimed[id])
    : []

  let bottlenecked = false
  if (missingClubBonus > 0 && team?.players?.length && team.lineup?.starters?.length) {
    const starterIds = new Set(team.lineup.starters.map(s => s.playerId))
    let totalStarters = 0
    let nearCeiling = 0
    for (let slot = 0; slot < team.players.length; slot++) {
      const p = team.players[slot]
      if (!starterIds.has(p.id)) continue
      totalStarters++
      const gk = p.positions.GK > 0
      const card = state.cards[String(slot)]
      const curAttrs = card?.attrs ?? p.attrs
      const curCa = card ? card.rating : playerCa(p)
      const skillBreak = gk
        ? 0
        : legendValue({ skills: [...(card?.skills ?? p.skills)], skillTiers: card ? card.skillTiers : p.skillTiers }, 'lg_ceiling_break', CEILING_BREAK_GOLD_BONUS)
      const eff = effectiveClubCeilings(p, clubBonus, skillBreak, 2)
      const mains = mainAttrsFor(gk)
      const cappedMains = mains.filter((attr) => (eff[attr] - (curAttrs[attr] ?? 0)) <= 65).length
      const effMaxCa = caCeilingOf(eff, gk)
      if (cappedMains >= Math.ceil(mains.length * 0.65) || curCa >= effMaxCa - 240) {
        nearCeiling++
      }
    }
    bottlenecked = totalStarters > 0 && nearCeiling >= Math.ceil(totalStarters * 0.45)
  }

  return {
    season: seasonIndex,
    bottlenecked,
    clubBonus,
    missingClubBonus,
    targetCups,
    targetAchievements,
  }
}

/**
 * 在 baseAttrs（t=0）与当前 attrs（t=1）之间按二分插值将属性平滑降配到不超过 targetCa，
 * 保留球员原有属性轮廓与技能，避免控帽时一刀切砍成 200+ 白板。
 */
function scaleAttrsToTargetCa(
  attrs: Attributes,
  baseAttrs: Attributes,
  isGk: boolean,
  targetCa: number,
): Attributes {
  if (caOf(attrs, isGk) <= targetCa + 0.5) return attrs
  if (targetCa <= caOf(baseAttrs, isGk) + 0.5) return { ...baseAttrs }
  let lo = 0
  let hi = 1
  for (let i = 0; i < 20; i++) {
    const mid = (lo + hi) * 0.5
    const probe = { ...attrs }
    for (const key of ALL_ATTRIBUTES) {
      probe[key] = baseAttrs[key] + (attrs[key] - baseAttrs[key]) * mid
    }
    if (caOf(probe, isGk) <= targetCa) lo = mid
    else hi = mid
  }
  const out = { ...attrs }
  for (const key of ALL_ATTRIBUTES) {
    out[key] = baseAttrs[key] + (attrs[key] - baseAttrs[key]) * lo
  }
  return out
}

/** S5+ 按 FFP 预算目标对 AI 非核心/超帽替补做分级柔降配卡（1500→1200 CA，保留 state.cards 成品卡与技能不销毁）。 */
export function applyAIFfpCardBudget(
  state: AIClubState,
  club: Pick<WorldClub, 'id' | 'tier'>,
  team: AITeam | undefined,
  seasonIndex: number,
  roundIndex: number,
): { changed: boolean; evaluation: ReturnType<typeof evaluateClubFfp> | null } {
  const players = team?.players
  if (!team || !players?.length || !isFfpActive(seasonIndex, club.tier)) {
    return { changed: false, evaluation: null }
  }
  const tycoonActive = isTycoonActive(state, seasonIndex)
  const ffp = ensureAIFfpState(state, club, seasonIndex)
  const plan = selectAIFfpCardPlan({
    players,
    cardMap: state.cards,
    clubId: club.id,
    tier: club.tier,
    seasonIndex,
    round: roundIndex,
    balance: state.economy.balance,
    lineup: team.lineup,
    ffp,
    tycoonActive,
  })
  let changed = false
  for (const player of players) {
    const decision = plan.get(player.id)
    if (!decision || decision === 'keep') continue
    const baseAttrs = player.baseAttrs ?? player.attrs
    const gk = player.positions.GK > 0
    if (decision === 'base') {
      if (caOf(player.attrs, gk) > caOf(baseAttrs, gk) + 1) {
        player.attrs = { ...baseAttrs }
        if (player.baseSkills) player.skills = [...player.baseSkills]
        if (player.baseSkillTiers) player.skillTiers = { ...player.baseSkillTiers }
        changed = true
      }
      continue
    }
    const targetCa = Math.max(caOf(baseAttrs, gk), decision.targetCa)
    if (caOf(player.attrs, gk) > targetCa + 0.5) {
      player.attrs = scaleAttrsToTargetCa(player.attrs, baseAttrs, gk, targetCa)
      changed = true
    }
  }
  const evaluation = evaluateClubFfp({
    players,
    tier: club.tier,
    seasonIndex,
    round: roundIndex,
    clubId: club.id,
    isAI: true,
    ffp,
    lineup: team.lineup,
  })
  return { changed, evaluation }
}

/**
 * 幂等修复存量被旧版 FFP 控帽砍回白卡（<1200 CA）但仓库里仍有 ≥1200 成品卡的 AI 俱乐部：
 * 先恢复全部成品卡并按真实战力重排首发（解放被锁死在板凳上的高卡球星），再按分级柔降重新控帽。
 */
export function reconcileAIFfpCardBudgets(
  world: Pick<WorldState, 'clubs' | 'seasonIndex'>,
  teams: Record<string, AITeam> | undefined,
  aiClubs: Record<string, AIClubState> | undefined,
  owners: Readonly<Record<string, string>> = {},
  roundIndex = 1,
): string[] {
  if (!teams || !aiClubs || world.seasonIndex < FFP_START_SEASON) return []
  const healed: string[] = []
  for (const club of world.clubs) {
    if (club.isPlayer || owners[club.id] || !isFfpActive(world.seasonIndex, club.tier)) continue
    const state = aiClubs[club.id]
    const team = teams[club.id]
    if (!state || !team?.players?.length) continue
    const byOwner = new Map<string, number>()
    const legacyBySlot = new Map<string, number>()
    for (const [slotKey, card] of Object.entries(state.cards)) {
      if (!card) continue
      if (card.owner === undefined) {
        legacyBySlot.set(slotKey, card.rating)
        continue
      }
      byOwner.set(card.owner, Math.max(byOwner.get(card.owner) ?? 0, card.rating))
    }
    const hasWhiteCardedHighCard = team.players.some((player, slot) => {
      const savedRating = byOwner.get(ownerOf(player)) ?? legacyBySlot.get(String(slot)) ?? 0
      return savedRating >= AI_FFP_ZERO_PAYROLL_CA && playerCa(player) < AI_FFP_ZERO_PAYROLL_CA - 10
    })
    const tycoonActive = isTycoonActive(state, world.seasonIndex)
    const ffp = ensureAIFfpState(state, club, world.seasonIndex)
    const budgetCap = aiFfpBudgetCap(club.tier, state.economy.balance, ffp, { tycoonActive })
    const hasUnderEquippedRoom = !hasWhiteCardedHighCard && team.players.some((player, slot) => {
      const savedRating = byOwner.get(ownerOf(player)) ?? legacyBySlot.get(String(slot)) ?? 0
      return savedRating > playerCa(player) + 25
    }) && evaluateClubFfp({
      players: team.players,
      tier: club.tier,
      seasonIndex: world.seasonIndex,
      round: Math.max(1, roundIndex),
      clubId: club.id,
      isAI: true,
      ffp,
      lineup: team.lineup,
    }).totalCapHit < budgetCap - 25_000
    if (!hasWhiteCardedHighCard && !hasUnderEquippedRoom) continue
    const beforeSnapshot = team.players.map((p) => Math.round(playerCa(p))).join(',')
    equipAICards(state, team.players, club.id)
    refreshAILineup(team)
    applyAIFfpCardBudget(state, club, team, world.seasonIndex, Math.max(1, roundIndex))
    refreshAILineup(team)
    const afterSnapshot = team.players.map((p) => Math.round(playerCa(p))).join(',')
    if (hasWhiteCardedHighCard || afterSnapshot !== beforeSnapshot) healed.push(club.id)
  }
  return healed
}

/** 只处理一个槽位（练完一张卡后用，不必把整个名单再过一遍）。 */
function equipSlot(state: AIClubState, players: Player[], slot: number, clubId?: string): boolean {
  const player = players[slot]
  if (!player) return false
  const card = cardOf(state, slot, player)
  const current = playerCa(player)
  const clubBonus = aiCardCeilingBonus(state, clubId, card.skills ?? player.skills, card.skills ? card.skillTiers : player.skillTiers, player)
  if (card.rating > current + 0.4) {
    for (const key of ALL_ATTRIBUTES) player.attrs[key] = card.attrs[key] ?? player.attrs[key]
    clampAttrs(player.attrs, player.positions.GK > 0, clubBonus)
    applyCardSkills(player, card)
    return true
  }
  if (current > card.rating + 0.5) {
    state.cards[String(slot)] = {
      rating: current,
      attrs: { ...player.attrs },
      skills: [...player.skills],
      skillTiers: player.skillTiers ? { ...player.skillTiers } : {},
      owner: ownerOf(player),
    }
    return false
  }
  const pos = primaryPosition(player)
  if (card.skills && aiSkillScore(card.skills, card.skillTiers, pos) > aiSkillScore(player.skills, player.skillTiers, pos)) {
    for (const key of ALL_ATTRIBUTES) player.attrs[key] = card.attrs[key] ?? player.attrs[key]
    clampAttrs(player.attrs, player.positions.GK > 0, clubBonus)
    return applyCardSkills(player, card)
  }
  return false
}

/** 把签下的球员塞进阵容：按原始 CA 与球星身份挑最弱的普通人换掉，避免未培养新援被已练过的普通人压制。 */
export function mergeSignings(state: AIClubState, players: Player[]): Player[] {
  if (!state.signings.length) return players
  const squad = [...players]
  const rankScore = (p: Player) => (isRealStar(p) ? 1000 : 0) + originalCa(p)
  const pending = [...state.signings].sort((a, b) => rankScore(b) - rankScore(a)).slice(0, AI_SIGNING_LIMIT)
  for (const signing of pending) {
    // 当季名单可能已经并入这笔签约，重建球队时不能重复添加同一名球员。
    if (squad.some((player) => player.id === signing.id)) continue
    if (squad.length < AI_SQUAD_LIMIT) {
      squad.push(signing)
      continue
    }
    const position = primaryPosition(signing)
    let weakestIndex = -1
    let weakestScore = Infinity
    for (let index = 0; index < squad.length; index++) {
      if (primaryPosition(squad[index]) !== position) continue
      const score = rankScore(squad[index])
      if (score < weakestScore) {
        weakestScore = score
        weakestIndex = index
      }
    }
    // 同位置全是更强球星时，若新援是真实球星，也允许替掉全队最弱的一名普通人（同场外/门将类别）。
    if ((weakestIndex < 0 || rankScore(signing) <= weakestScore) && isRealStar(signing)) {
      const signingGk = signing.positions.GK > 0
      weakestIndex = -1
      weakestScore = Infinity
      for (let index = 0; index < squad.length; index++) {
        const candidate = squad[index]
        if (isRealStar(candidate) || (candidate.positions.GK > 0) !== signingGk) continue
        const score = rankScore(candidate)
        if (score < weakestScore) {
          weakestScore = score
          weakestIndex = index
        }
      }
    }
    if (weakestIndex >= 0 && rankScore(signing) > weakestScore) squad[weakestIndex] = signing
  }
  return squad
}

/** 球员没培养过的样子的 CA（原始属性），不随已装备的培养卡变化。 */
function originalCa(player: Pick<Player, 'attrs' | 'baseAttrs' | 'positions' | 'basePositions'>): number {
  return caOf(player.baseAttrs ?? player.attrs, (player.basePositions ?? player.positions).GK > 0)
}

/**
 * 挑下一个要练的槽位：球队现在的人里，原始 CA 最高、且这一圈还没练过的那个。
 * 刚签进来的球星原始 CA 高又没练过，自然排在最前面；全队都练过一遍就清空，从头再来一圈。
 * 挑中的人当场记为“已练”，哪怕这次没练出更好的卡也不会原地重复。
 */
function pickSlot(state: AIClubState, players: Player[] | undefined): number {
  if (!players?.length) return -1
  const owners = new Set(players.map(ownerOf))
  // 已经离队的人不再占着记录。
  const trained = new Set((state.trainedOwners ?? []).filter((owner) => owners.has(owner)))
  // 超级AI 指定的培养重点：同一圈里先练这些人（仍然一圈每人一次，不增加训练次数）。
  const focus = state.superAi?.trainingFocus ?? []
  const pick = (): number => {
    for (const id of focus) {
      const slot = players.findIndex((player) => player.id === id)
      if (slot >= 0 && !trained.has(ownerOf(players[slot]))) return slot
    }
    let best = -1
    let bestCa = -Infinity
    players.forEach((player, slot) => {
      if (trained.has(ownerOf(player))) return
      const ca = originalCa(player)
      if (ca > bestCa) {
        best = slot
        bestCa = ca
      }
    })
    return best
  }
  let slot = pick()
  if (slot < 0) {
    trained.clear()
    slot = pick()
  }
  if (slot >= 0) trained.add(ownerOf(players[slot]))
  state.trainedOwners = [...trained]
  return slot
}

/** 每支球队每个游戏日培养次数：先锋（二级）2–3 次，精英（一级）与冠军（顶级）3–5 次。 */
export function aiTrainingPerDay(tier: TierId, rng: ReturnType<typeof derivedRng>): number {
  const [low, high] = (TIER_PROFILE[tier] ?? TIER_PROFILE.division2).perDay
  return low + rng.int(high - low + 1)
}

/* ------------------------------------------------------------------- 每轮推进 */

export type AIAdvanceResult = {
  trained: number
  upgrades: number
  paidTrained?: number
  paidTrainingSpent?: number
  breakthroughs?: number
  breakthroughSpent?: number
  booksBought?: number
}

function aiTrainingCeilingBonus(state: AIClubState): number {
  return cupCeilingBonusFromClaims(state.cupCeilingClaims) + achievementCeilingBonusFromClaims(state.achievements?.claimed)
}

function trainAISlot(
  state: AIClubState,
  club: Pick<WorldClub, 'id' | 'tier'>,
  players: Player[] | undefined,
  slot: number,
  seasonIndex: number,
  seed: number,
  applyToTeam: boolean,
  caFocus = false,
): boolean {
  if (slot < 0) return false
  const base = players?.[slot]
  if (!base) return false
  const card = cardOf(state, slot, base)
  const trainedPlayer = simulateAITrainingRound(
    base,
    seed,
    state.economy,
    seasonIndex,
    aiTrainingCeilingBonus(state),
    players,
    state.books,
    legendCoachForClub(club.id) ? club.id : undefined,
    caFocus,
  )
  const rating = playerCa(trainedPlayer)
  const trainedSkills = [...trainedPlayer.skills]
  const trainedSkillTiers = trainedPlayer.skillTiers ? { ...trainedPlayer.skillTiers } : {}
  const pos = primaryPosition(base)
  const oldSkills = card.skills ?? base.skills
  const oldSkillTiers = card.skills ? card.skillTiers : base.skillTiers
  const newSkillScore = aiSkillScore(trainedSkills, trainedSkillTiers, pos)
  const oldSkillScore = aiSkillScore(oldSkills, oldSkillTiers, pos)
  const preservesCeilingBreak = !oldSkills.includes('lg_ceiling_break') || trainedSkills.includes('lg_ceiling_break')
  const betterRating = caFocus
    ? (rating > card.rating + 12 || (rating > card.rating + 0.4 && (rating + newSkillScore * 0.5 >= card.rating + oldSkillScore * 0.5)))
    : (rating > card.rating + 0.4 && (rating + newSkillScore >= card.rating + oldSkillScore))
  const betterSkillsAtSameCa = rating >= card.rating - 0.4 && newSkillScore > oldSkillScore
  // 已打磨到高 CA 的成品卡允许通过真实培养迭代更优的实战/续航技能（保留原合法属性、不增 CA，且不丢失上限突破）。
  const betterSkillsForMatureCard =
    card.rating >= 1100
    && rating >= card.rating * 0.85
    && preservesCeilingBreak
    && newSkillScore >= oldSkillScore + 4
  const backfillLegacySkills = card.skills === undefined && newSkillScore > oldSkillScore
  if (betterRating || betterSkillsAtSameCa) {
    state.cards[String(slot)] = {
      rating,
      attrs: { ...trainedPlayer.attrs },
      skills: trainedSkills,
      skillTiers: trainedSkillTiers,
      ...(trainedPlayer.routeId ? { routeId: trainedPlayer.routeId } : {}),
      owner: card.owner,
    }
    if (applyToTeam && players && equipSlot(state, players, slot, club.id)) return true
  } else if (betterSkillsForMatureCard || backfillLegacySkills) {
    state.cards[String(slot)] = {
      ...card,
      skills: trainedSkills,
      skillTiers: trainedSkillTiers,
      ...(trainedPlayer.routeId ? { routeId: trainedPlayer.routeId } : {}),
    }
    if (applyToTeam && players && equipSlot(state, players, slot, club.id)) return true
  }
  return false
}

function totalBreakthroughsUsed(player: Pick<Player, 'attrBreakthroughCounts'>): number {
  let sum = 0
  for (const v of Object.values(player.attrBreakthroughCounts ?? {})) sum += Math.max(0, Math.floor(v ?? 0))
  return sum
}

/**
 * AI 购入并使用 1 本主属性上限突破书：
 * - 与玩家商店完全同权：同一赛季内每种主属性（SHOP_BREAKTHROUGH_BOOK_ATTRS）至多购入 1 本；
 * - 吃书后的 +100 上限直接写入并永久绑定到该球员对象上（ceilings / attrBreakthroughCounts / attrBreakthroughBonus）；
 * - 严格遵守每名球员单项 2 次与全来源 +500 总上限封顶规则。
 */
function applyAITitlePushBreakthrough(
  state: AIClubState,
  club: Pick<WorldClub, 'id' | 'tier'>,
  team: AITeam,
  inv: NonNullable<AIClubState['paidInvestment']>,
): AttrKey | null {
  const clubAndCoachBonus = aiTrainingCeilingBonus(state) + legendCoachCeilingBonus(club.id)
  if (clubAndCoachBonus >= MAX_TOTAL_CEILING_BONUS) return null
  const attrsUsed = (inv.breakthroughAttrsUsed ??= {})
  const starterIds = new Set(team.lineup.starters.map(s => s.playerId))
  const ordered = [...team.players]
    .sort((a, b) => {
      const aStart = starterIds.has(a.id) ? 1 : 0
      const bStart = starterIds.has(b.id) ? 1 : 0
      if (aStart !== bStart) return bStart - aStart
      const btDiff = totalBreakthroughsUsed(a) - totalBreakthroughsUsed(b)
      if (btDiff !== 0) return btDiff
      const sa = (isRealStar(a) ? 600 : 0) + ((a.age ?? 25) <= 28 ? 300 : 0) + originalCa(a)
      const sb = (isRealStar(b) ? 600 : 0) + ((b.age ?? 25) <= 28 ? 300 : 0) + originalCa(b)
      return sb - sa
    })
  for (const player of ordered) {
    const gk = player.positions.GK > 0
    let bestAttr: AttrKey | null = null
    let bestUsed = Infinity
    let bestRoom = 0
    for (const attr of mainAttrsFor(gk)) {
      if (!SHOP_BREAKTHROUGH_BOOK_ATTRS.includes(attr)) continue
      if ((attrsUsed[attr] ?? 0) >= SHOP_BREAKTHROUGH_BOOK_SEASON_CAP) continue
      const used = playerAttrBreakthroughCount(player, attr)
      if (used >= MAX_ATTR_BREAKTHROUGHS_PER_ATTR) continue
      const hard = attrHardLimit(attr, gk)
      const raw = player.ceilings?.[attr]
      const personal = Number.isFinite(raw) && raw > 0 ? Math.min(raw, hard) : hard
      if (personal >= hard) continue
      const embedded = playerEmbeddedCeilingBonus(player, attr, personal)
      const room = MAX_TOTAL_CEILING_BONUS - clubAndCoachBonus - embedded
      if (room <= 0) continue
      const effGain = Math.min(ATTR_BREAKTHROUGH_AMOUNT, hard - personal, room)
      if (effGain <= 0) continue
      if (used < bestUsed || (used === bestUsed && effGain > bestRoom)) {
        bestAttr = attr
        bestUsed = used
        bestRoom = effGain
      }
    }
    if (!bestAttr) continue
    const hard = attrHardLimit(bestAttr, gk)
    const raw = player.ceilings?.[bestAttr]
    const before = Number.isFinite(raw) && raw > 0 ? Math.min(raw, hard) : hard
    const amount = Math.min(ATTR_BREAKTHROUGH_AMOUNT, hard - before)
    const prevEmbedded = playerEmbeddedCeilingBonus(player, bestAttr, before)
    player.ceilings = { ...player.ceilings, [bestAttr]: Math.min(hard, before + amount) }
    player.attrBreakthroughCounts = { ...player.attrBreakthroughCounts, [bestAttr]: bestUsed + 1 }
    player.attrBreakthroughBonus = { ...player.attrBreakthroughBonus, [bestAttr]: prevEmbedded + amount }
    attrsUsed[bestAttr] = (attrsUsed[bestAttr] ?? 0) + 1
    return bestAttr
  }
  return null
}

/** 冲冠模式（仅冠联）：采购一本尚未拥有的成长类传奇书，提升冲冠 CA 特训转化效率（每季最多 1 本）。 */
function buyAITitlePushBook(state: AIClubState): boolean {
  const existing = (state.books ??= [])
  for (const id of AI_TITLE_PUSH_BOOK_CONFIG.books) {
    const book: LegendBook = { id, tier: 'rainbow' }
    if (hasInventoryBookAtOrAbove(existing, book)) continue
    storeInventoryBook(existing, book)
    return true
  }
  return false
}

/**
 * 计算某张 AI 卡在合法有效上限（effectiveClubCeilings）内的专项加练打磨目标上限：
 * - 主属性严格不超合法有效上限（受 +500 总上限与 2000 硬顶约束）；
 * - 隐藏属性在专项加练中至多打磨到 min(个人有效上限, 34/28)，不突破任何规则上限。
 */
function paidPolishEffectiveCeilings(
  state: AIClubState,
  club: Pick<WorldClub, 'id' | 'tier'>,
  player: Player,
  card: AICard,
): Attributes {
  const gk = player.positions.GK > 0
  const clubAndCoachBonus = aiTrainingCeilingBonus(state) + legendCoachCeilingBonus(club.id)
  const cardSkills = card.skills ?? player.skills
  const cardSkillTiers = card.skills ? card.skillTiers : player.skillTiers
  const skillBreak = gk
    ? 0
    : legendValue({ skills: [...cardSkills], skillTiers: cardSkillTiers }, 'lg_ceiling_break', CEILING_BREAK_GOLD_BONUS)
  return effectiveClubCeilings(player, clubAndCoachBonus, skillBreak, 2)
}

function paidPolishRoom(
  player: Player,
  card: AICard,
  eff: Attributes,
  intense: boolean,
): { room: number; hardCap: number; effMaxCa: number; needsBaseRoll: boolean } {
  const gk = player.positions.GK > 0
  const hardCap = gk ? 1520 : 1900
  const effMaxCa = caCeilingOf(eff, gk)
  const targetMax = Math.min(effMaxCa, hardCap)
  const hiddenCap = intense ? 36 : 26
  const mains = new Set(mainAttrsFor(gk))
  // 估算按当前打磨规则（隐藏属性封顶 36/26）能达到的实际理论 CA 上限
  const polishCeilingAttrs = { ...card.attrs }
  for (const attr of ALL_ATTRIBUTES) {
    const cap = mains.has(attr) ? eff[attr] : Math.min(eff[attr], hiddenCap)
    if (cap > (polishCeilingAttrs[attr] ?? 0)) polishCeilingAttrs[attr] = cap
  }
  const polishMaxCa = Math.min(targetMax, caOf(polishCeilingAttrs, gk))
  const room = Math.max(0, polishMaxCa - card.rating)
  const needsBaseRoll = card.rating < Math.min(effMaxCa - 360, gk ? 950 : 1280)
  return { room, hardCap, effMaxCa, needsBaseRoll }
}

/** 挑当前最值得花钱加练/打磨的 1 个槽位：首发绝对优先，并优先补齐仍有最大合法 CA 提升空间的短板主力。 */
function pickBestPaidTrainingSlot(
  state: AIClubState,
  club: Pick<WorldClub, 'id' | 'tier'>,
  team: AITeam,
  titlePush: boolean,
): number {
  const starterIds = new Set(team.lineup.starters.map(s => s.playerId))
  const minRoom = titlePush ? 12 : 45
  let bestSlot = -1
  let bestScore = -Infinity
  for (let slot = 0; slot < team.players.length; slot++) {
    const p = team.players[slot]
    const card = cardOf(state, slot, p)
    const eff = paidPolishEffectiveCeilings(state, club, p, card)
    const { room, needsBaseRoll } = paidPolishRoom(p, card, eff, titlePush)
    if (!needsBaseRoll && room < minRoom) continue
    const isStarter = starterIds.has(p.id)
    // 非冲冠模式不浪费钱打磨替补；冲冠模式首发绝对优先
    if (!titlePush && !isStarter) continue
    const score = (isStarter ? 100_000 : 0)
      + (needsBaseRoll ? 4_000 : 0)
      + room * 15
      + (isRealStar(p) ? 600 : 0)
      + originalCa(p)
    if (score > bestScore) {
      bestScore = score
      bestSlot = slot
    }
  }
  return bestSlot
}

/**
 * 花钱加练执行器：
 * - 若该球员尚无成熟培养卡（如新援白卡），先跑一轮完整 50 时段培养出带技能的底卡；
 * - 若已有成熟培养卡，则在严格不超合法上限（effectiveClubCeilings）的前提下，花钱打磨其短板主属性与隐藏属性，
 *   让冲冠队的资金投入真正转化为可见、稳定的 CA 提升，而不是反复重掷同一条 50 时段随机分布。
 */
function runAIPaidTrainingSession(
  state: AIClubState,
  club: Pick<WorldClub, 'id' | 'tier'>,
  players: Player[],
  slot: number,
  seasonIndex: number,
  seed: number,
  intense: boolean,
): boolean {
  const base = players[slot]
  if (!base) return false
  const card = cardOf(state, slot, base)
  const eff = paidPolishEffectiveCeilings(state, club, base, card)
  const { room, hardCap, needsBaseRoll } = paidPolishRoom(base, card, eff, intense)
  if (needsBaseRoll) {
    return trainAISlot(state, club, players, slot, seasonIndex, seed, true, intense)
  }
  if (room < 1 || card.rating >= hardCap) return false

  const gk = base.positions.GK > 0
  const mains = new Set(mainAttrsFor(gk))
  const hiddenCap = intense ? 36 : 26
  const nextAttrs: Attributes = { ...card.attrs }
  const picks: { attr: AttrKey; gain: number; delta: number }[] = []
  for (const attr of ALL_ATTRIBUTES) {
    const isMain = mains.has(attr)
    const cap = isMain ? eff[attr] : Math.min(eff[attr], hiddenCap)
    if (!(cap > 0)) continue
    const cur = nextAttrs[attr] ?? 0
    const attrRoom = Math.max(0, cap - cur)
    if (attrRoom < (isMain ? 4 : 0.15)) continue
    const step = isMain ? (intense ? 120 : 60) : (intense ? 3.0 : 1.4)
    const rawGain = isMain ? mainOverflowGain(attr, cur, step, gk) : hiddenOverflowGain(attr, cur, step, gk)
    const gain = Math.min(attrRoom, rawGain)
    const r0 = attrRating(attr, cur, gk) / 100
    const r1 = attrRating(attr, cur + gain, gk) / 100
    const delta = Math.max(0, r1 * r1 - r0 * r0)
    if (delta > 0) picks.push({ attr, gain, delta })
  }
  if (!picks.length) return false
  picks.sort((a, b) => b.delta - a.delta)
  const take = intense ? 6 : 3
  for (const item of picks.slice(0, take)) {
    const isMain = mains.has(item.attr)
    const cap = isMain ? eff[item.attr] : Math.min(eff[item.attr], hiddenCap)
    nextAttrs[item.attr] = Math.min(cap, Math.round(((nextAttrs[item.attr] ?? 0) + item.gain) * 10) / 10)
  }
  const nextRating = playerCa({ attrs: nextAttrs, positions: base.positions })
  if (nextRating <= card.rating + 0.5) return false
  state.cards[String(slot)] = {
    ...card,
    rating: nextRating,
    attrs: nextAttrs,
    owner: card.owner,
  }
  return equipSlot(state, players, slot, club.id)
}

/**
 * 推进一支电脑球队：收钱、涨球迷、按频率培养、偶尔升设施。
 * `rounds` 是这次补算了多少轮，每天的训练次数按 AVERAGE_ROUND_GAME_DAYS（一天两轮，平均一轮 2 个游戏日）折算。
 * `applyToTeam = false` 时只练卡片，不动当季名单（服务器用：名册改动要等赛季滚动再统一生效，
 * 否则每个 tick 都会改动全服名册、把每个教练的存档版本推高）。
 */
export function advanceAIClub(
  state: AIClubState,
  club: Pick<WorldClub, 'id' | 'tier'>,
  team: AITeam | undefined,
  rounds: number,
  seed: number,
  applyToTeam = true,
  seasonIndex = 1,
  worldSeed = seed,
  worldOrCommitted?: Pick<WorldState, 'ffpDeductionsByClub' | 'promotedToChampionsIds'> | number,
  roundIndex = 1,
  committedArg = 0,
): AIAdvanceResult {
  if (rounds <= 0) return { trained: 0, upgrades: 0 }
  const world = typeof worldOrCommitted === 'object' ? worldOrCommitted : undefined
  const committed = typeof worldOrCommitted === 'number' ? worldOrCommitted : committedArg
  grantAISeasonShopBooks(state, club, worldSeed, seasonIndex)
  const profile = TIER_PROFILE[club.tier] ?? TIER_PROFILE.division2
  const players = team?.players
  // 练出来的卡装到球员身上后，先按完整成品卡重排首发再做 FFP 控帽，避免更强的替补高卡被旧首发名单永久锁死在板凳上。
  let equipped = !!players?.length && applyToTeam && equipAICards(state, players, club.id)
  if (equipped && team) refreshAILineup(team)

  const grossPerRound = projectedRoundIncome(state.economy, club.tier)
  const wagePerRound = seasonIndex > 1 && applyToTeam && players?.length ? rosterWageBill(players) : 0
  const creditGrossAndPayWages = () => {
    for (let step = 0; step < rounds; step++) {
      state.economy.balance += grossPerRound
      if (wagePerRound > 0) payWageBill(state.economy, wagePerRound)
    }
  }
  const tycoonActive = isTycoonActive(state, seasonIndex)
  const useFfp = isFfpActive(seasonIndex, club.tier) && !!players?.length && applyToTeam
  if (useFfp) {
    const ffp = ensureAIFfpState(state, club, seasonIndex, world)
    const budgetCap = aiFfpBudgetCap(club.tier, state.economy.balance, ffp, { tycoonActive })
    if (tycoonActive || budgetCap > (ffp.seasonTargetCap ?? 0)) ffp.seasonTargetCap = budgetCap
    // 先把仓库成品卡恢复到场上，再按当前可负担的 FFP 档位上限柔降裁剪，确保有钱升档时立刻释放战力。
    if (equipAICards(state, players, club.id)) refreshAILineup(team!)
    const { evaluation } = applyAIFfpCardBudget(state, club, team, seasonIndex, roundIndex)
    if (evaluation) {
      for (let step = 0; step < rounds; step++) {
        const r = Math.min(38, Math.max(1, roundIndex - rounds + 1 + step))
        const { withheld, netIncome } = computeRoundIncomeWithholding(evaluation, ffp, r, grossPerRound)
        state.economy.balance += netIncome
        if (wagePerRound > 0) payWageBill(state.economy, wagePerRound)
        state.economy.lastFfpRevenueWithheld = withheld
        const entry = settleRoundFfp({
          ffp,
          economy: state.economy,
          evaluation,
          round: r,
          netIncome,
          revenueWithheld: withheld,
        })
        if (world && entry.pointsDeducted > 0) {
          ;(world.ffpDeductionsByClub ??= {})[club.id] = entry.pointsDeducted
        }
      }
      const tier2CashFloor = club.tier === 'champions' ? 12_000_000 : club.tier === 'division1' ? 6_000_000 : 3_000_000
      const tycoonSafeCashFloor = club.tier === 'champions' ? 3_000_000 : club.tier === 'division1' ? 1_500_000 : 800_000
      const shouldFireSale = tycoonActive
        ? (
          evaluation.tierLevel >= 4
          || evaluation.violationPointsAdded > 0
          || state.economy.balance < tycoonSafeCashFloor
          || (state.economy.ffpTaxArrears ?? 0) > 0
          || (state.economy.wageArrears ?? 0) > 0
        )
        : (
          evaluation.tierLevel >= 4
          || evaluation.totalCapHit > Math.max(budgetCap, FFP_CHAMPIONS_TIER2_MAX)
          || (evaluation.tierLevel >= 2 && state.economy.balance < tier2CashFloor)
          || state.economy.balance < profile.reserve * 1.5
          || (state.economy.ffpTaxArrears ?? 0) > 0
          || (state.economy.wageArrears ?? 0) > 0
        )
      if (shouldFireSale) {
        const starterIds = new Set(team?.lineup.starters.map(s => s.playerId) ?? [])
        const sortedIds = evaluation.players
          .filter(item => !starterIds.has(item.playerId) && !item.homegrownLoyaltyDiscount)
          .sort((a, b) => b.capHit - a.capHit)
          .slice(0, 3)
          .map(item => item.playerId)
        if (sortedIds.length) state.fireSalePlayerIds = sortedIds
        else delete state.fireSalePlayerIds
      } else {
        delete state.fireSalePlayerIds
      }
    } else {
      creditGrossAndPayWages()
    }
  } else {
    // 收入：和玩家同一套公式（基本收入 + 球迷 + 设施 + 级别转播分成），按轮结算，并从 S2 起按实发周薪扣款。
    creditGrossAndPayWages()
  }
  state.economy.fans = Math.min(fanCapForSeason(seasonIndex), Math.round(state.economy.fans * (1 + 0.006 * rounds)))

  const days = rounds * AVERAGE_ROUND_GAME_DAYS
  const rng = derivedRng(seed, 'ai-train', state.trained, rounds)
  state.progress += days * aiTrainingPerDay(club.tier, rng)
  let sessions = Math.floor(state.progress)
  state.progress -= sessions
  sessions = Math.min(sessions, days * profile.perDay[1])
  let trained = 0
  for (let step = 0; step < sessions; step++) {
    const slot = pickSlot(state, players)
    if (slot < 0 || !players?.[slot]) break
    if (trainAISlot(state, club, players, slot, seasonIndex, splitSeed(seed, `program-${state.trained}-${slot}`), applyToTeam)) {
      equipped = true
    }
    state.trained += 1
    trained += 1
  }

  // 更新 AI 对当前「上限瓶颈」与未获得杯赛/成就上限目标的自我感知（每轮刷新，供赛前轮换、赛中战术与买书决策共享）
  if (applyToTeam && team && players?.length) {
    state.ceilingGoal = evaluateAICeilingGoal(state, club, team, seasonIndex)
  }

  // S5+ AI 专项 CA 投入（限额花钱加练 + 与玩家同权的单季每项 1 本属性突破书 + 冲冠成长书投入）：
  // 1) 非冲冠队受严格单季加练上限与较高现金留底约束，避免盲目烧干余粮；
  // 2) 当 AI 意识到主力快触当前上限且俱乐部上限 < +500（bottlenecked）或进入冲冠模式时，会按与玩家完全一致的限额采购属性突破书（永久绑定球员）；
  // 3) 进入「冲冠 / 冲超模式」的富豪队把资金集中投向核心首发的 CA 专项打磨，真正靠战力冲冠并承接 FFP 2–3 档。
  let paidTrained = 0
  let paidTrainingSpent = 0
  let breakthroughs = 0
  let breakthroughSpent = 0
  let booksBought = 0
  if (seasonIndex >= FFP_START_SEASON && applyToTeam && team && players?.length) {
    const paidCfg = AI_PAID_TRAINING_CONFIG[club.tier] ?? AI_PAID_TRAINING_CONFIG.division2
    const activeBudgetCap = aiFfpBudgetCap(club.tier, state.economy.balance, state.ffp, { tycoonActive })
    const inv = ensureAIPaidInvestment(state, club.tier, seasonIndex, state.ffp?.seasonTargetCap ?? activeBudgetCap)
    const titlePush = Boolean(inv.titlePush) && activeBudgetCap > (FFP_SOFT_CAP[club.tier] ?? FFP_SOFT_CAP.division2)
    const ceilingBottlenecked = Boolean(state.ceilingGoal?.bottlenecked)
    const upgradeBaseFloor = aiUpgradeFloor(state, club.tier, seasonIndex, players.length) + Math.max(0, committed)
    const ffpNow = useFfp
      ? evaluateClubFfp({ players, tier: club.tier, seasonIndex, round: roundIndex, clubId: club.id, isAI: true, ffp: state.ffp, lineup: team.lineup })
      : null
    const belowTargetCap = !ffpNow || ffpNow.totalCapHit < activeBudgetCap * 0.97

    // 2a. 冠联冲冠队或上限受限的富豪冠联队：每季至多补齐 1 本常规成长类传奇书（含《上限突破》），提高特训 CA 转化率
    if (
      (titlePush || (ceilingBottlenecked && state.economy.balance >= 75_000_000))
      && club.tier === 'champions'
      && belowTargetCap
      && (inv.booksBought ?? 0) < AI_TITLE_PUSH_BOOK_CONFIG.maxPerSeason
    ) {
      const bookFloor = Math.max(AI_TITLE_PUSH_BOOK_CONFIG.floor, upgradeBaseFloor)
      if (state.economy.balance - AI_TITLE_PUSH_BOOK_CONFIG.cost >= bookFloor && buyAITitlePushBook(state)) {
        state.economy.balance -= AI_TITLE_PUSH_BOOK_CONFIG.cost
        inv.booksBought = (inv.booksBought ?? 0) + 1
        booksBought += 1
        paidTrainingSpent += AI_TITLE_PUSH_BOOK_CONFIG.cost
      }
    }

    // 2b. 冠联/甲级（冲冠队或已察觉上限瓶颈的球队）：按与玩家完全一致的「每季每种主属性限 1 本」购入属性突破书并绑定到核心球员
    if ((titlePush || ceilingBottlenecked) && belowTargetCap && (club.tier === 'champions' || club.tier === 'division1')) {
      const btCfg = AI_TITLE_PUSH_BREAKTHROUGH_CONFIG[club.tier]
      const btFloor = Math.max(titlePush ? btCfg.floor : btCfg.normalFloor, upgradeBaseFloor)
      const btRemaining = Math.max(0, btCfg.maxPerSeason - inv.breakthroughs)
      const btBudget = Math.min(btRemaining, rounds * btCfg.maxPerRound)
      for (let bStep = 0; bStep < btBudget; bStep++) {
        if (state.economy.balance - btCfg.cost < btFloor) break
        if (!applyAITitlePushBreakthrough(state, club, team, inv)) break
        state.economy.balance -= btCfg.cost
        inv.breakthroughs += 1
        breakthroughs += 1
        breakthroughSpent += btCfg.cost
      }
    }

    // 2c. 限额且首发优先的花钱加练/专项打磨（每步动态核对 FFP 上限，达到目标档位即停手）
    const sessionCost = titlePush ? paidCfg.titlePushCost : paidCfg.cost
    const seasonMax = titlePush ? paidCfg.titlePushMaxPerSeason : paidCfg.maxPerSeason
    const seasonRemaining = Math.max(0, seasonMax - inv.paidTrainings)
    const perRoundCap = titlePush && club.tier === 'champions' ? 3 : 1
    const maxPaid = Math.min(rounds * perRoundCap, seasonRemaining, 10)
    const cashFloor = Math.max(titlePush ? paidCfg.titlePushFloor : paidCfg.floor, upgradeBaseFloor)
    const minBalTrigger = titlePush ? cashFloor + sessionCost : paidCfg.minBalance
    if (maxPaid > 0 && belowTargetCap && state.economy.balance >= minBalTrigger && state.economy.balance - sessionCost >= cashFloor) {
      for (let pStep = 0; pStep < maxPaid; pStep++) {
        if (state.economy.balance - sessionCost < cashFloor) break
        if (useFfp && pStep > 0) {
          const liveFfp = evaluateClubFfp({ players, tier: club.tier, seasonIndex, round: roundIndex, clubId: club.id, isAI: true, ffp: state.ffp, lineup: team.lineup })
          if (liveFfp.totalCapHit >= activeBudgetCap * 0.97) break
        }
        const slot = pickBestPaidTrainingSlot(state, club, team, titlePush)
        if (slot < 0) break
        const upgraded = runAIPaidTrainingSession(
          state,
          club,
          players,
          slot,
          seasonIndex,
          splitSeed(seed, `paid-program-${seasonIndex}-${roundIndex}-${pStep}-${slot}`),
          titlePush,
        )
        if (!upgraded) break
        state.economy.balance -= sessionCost
        inv.paidTrainings += 1
        paidTrainingSpent += sessionCost
        paidTrained += 1
        equipped = true
      }
    }
  }
  if (applyToTeam && team && isFfpActive(seasonIndex, club.tier)) {
    if (applyAIFfpCardBudget(state, club, team, seasonIndex, roundIndex).changed) equipped = true
  }
  if (equipped && team) refreshAILineup(team)

  // 设施升级按级别限速：二级慢（约两轮升一次）、一级积极、顶级最快；名额按轮累计，钱不够就作废。
  // The extra allowance still respects transfer reservations.
  const tycoonUpgradeBoost = isTycoonActive(state, seasonIndex) ? TYCOON_EXTRA_UPGRADES_PER_ROUND : 0
  state.upgradeProgress = (state.upgradeProgress ?? 0) + (profile.upgradePerRound + tycoonUpgradeBoost) * rounds
  const allowance = Math.floor(state.upgradeProgress)
  state.upgradeProgress -= allowance
  const floor = aiUpgradeFloor(state, club.tier, seasonIndex, players?.length ?? 0, roundIndex) + Math.max(0, committed)
  const facilities = AI_FACILITIES.filter(id => isFacilityAvailable(id, seasonIndex))
  let upgrades = 0
  while (upgrades < allowance) {
    if (upgradeOneFacility(state, facilities, floor) === 0) break
    upgrades += 1
  }
  // S6 绿茵专项训练综合体：所有 AI 俱乐部按单施工队与相同费用/工期同步建设（每推进 1 轮折算 4 小时施工进度）
  const complexNow = Date.now()
  if (state.economy.positionComplex && rounds > 0) {
    const creditMs = rounds * 4 * 3_600_000
    if (Array.isArray(state.economy.positionComplex.activeJobs) && state.economy.positionComplex.activeJobs.length > 0) {
      for (const job of state.economy.positionComplex.activeJobs) {
        job.startedAt -= creditMs
        job.finishAt -= creditMs
      }
      state.economy.positionComplex.activeJob = state.economy.positionComplex.activeJobs[0]
    } else if (state.economy.positionComplex.activeJob) {
      state.economy.positionComplex.activeJob.startedAt -= creditMs
      state.economy.positionComplex.activeJob.finishAt -= creditMs
    }
  }
  advanceAiPositionComplex(state, seasonIndex, complexNow, floor, team?.lineup.tacticalStyle, team?.lineup.formationId)
  return {
    trained,
    upgrades,
    ...(paidTrained > 0 ? { paidTrained, paidTrainingSpent } : paidTrainingSpent > 0 ? { paidTrainingSpent } : {}),
    ...(breakthroughs > 0 ? { breakthroughs, breakthroughSpent } : {}),
    ...(booksBought > 0 ? { booksBought } : {}),
  }
}

/**
 * 换季扩编新球队（如精英联赛扩充南北双区时新增的 d1_21..d1_40）补齐历史赛季的
 * 设施升级、商店技能书与真实培养进度，使其开季战力与同级存量 AI 球队对齐。
 */
export function catchUpExpansionAIClub(
  state: AIClubState,
  club: Pick<WorldClub, 'id' | 'tier'>,
  team: AITeam | undefined,
  nextSeasonIndex: number,
  worldSeed: number,
  maxCatchupSeasons = 3,
): void {
  if (!team?.players?.length || nextSeasonIndex <= 1) return
  const priorSeasons = Math.min(nextSeasonIndex - 1, maxCatchupSeasons)
  const startSeason = Math.max(1, nextSeasonIndex - priorSeasons)
  const chunkRounds = [6, 6, 6, 6, 7, 7]
  for (let s = startSeason; s < nextSeasonIndex; s++) {
    let roundCursor = 0
    for (const chunk of chunkRounds) {
      roundCursor += chunk
      advanceAIClub(
        state,
        club,
        team,
        chunk,
        splitSeed(worldSeed, `ai-expand-catchup-${club.id}-s${s}-r${roundCursor}`),
        true,
        s,
        worldSeed,
      )
    }
  }
  refreshAILineup(team)
}

/**
 * 一次性存量修复：检测并定向恢复因历史换季 Bug 导致随机球员（尤其是替补席随机球员）
 * 培养卡被清空的存量 AI 球队。
 * 在不额外赠送资金与设施升级的前提下，按球队现有设施、技能书与历史平均每名球员培养次数，
 * 仅针对当前仍停留在原始未培养 CA 的随机球员补跑培养并装备回球队。幂等。
 */
export function recoverWipedAITeamCards(
  state: AIClubState,
  club: Pick<WorldClub, 'id' | 'tier'>,
  team: AITeam | undefined,
  seasonIndex: number,
  worldSeed: number,
): boolean {
  if (!team?.players?.length || seasonIndex <= 1 || state.trained < 40) return false
  const players = team.players
  equipAICards(state, players, club.id)
  const targetSlots: number[] = []
  for (let slot = 0; slot < players.length; slot++) {
    const p = players[slot]
    if (!p || isRealStar(p)) continue
    if (playerCa(p) <= originalCa(p) + 2) targetSlots.push(slot)
  }
  if (!targetSlots.length) return false

  const perPlayerSessions = Math.min(10, Math.max(4, Math.floor(state.trained / Math.max(1, players.length))))
  const cupBonus = aiTrainingCeilingBonus(state)
  const seed = splitSeed(worldSeed, `ai-recover-wiped-${club.id}-s${seasonIndex}`)
  let equipped = false
  for (const slot of targetSlots) {
    const base = players[slot]
    if (!base) continue
    for (let step = 0; step < perPlayerSessions; step++) {
      const card = cardOf(state, slot, base)
      const trainedPlayer = simulateAITrainingRound(
        base,
        splitSeed(seed, `program-${slot}-${step}`),
        state.economy,
        seasonIndex,
        cupBonus,
        players,
        state.books,
        legendCoachForClub(club.id) ? club.id : undefined,
      )
      const rating = playerCa(trainedPlayer)
      const trainedSkills = [...trainedPlayer.skills]
      const trainedSkillTiers = trainedPlayer.skillTiers ? { ...trainedPlayer.skillTiers } : {}
      const newSkillScore = aiSkillScore(trainedSkills, trainedSkillTiers)
      const oldSkillScore = aiSkillScore(card.skills ?? base.skills, card.skills ? card.skillTiers : base.skillTiers)
      const betterRating = rating > card.rating + 0.4 && (rating + newSkillScore >= card.rating + oldSkillScore)
      const betterSkillsAtSameCa = rating >= card.rating - 0.4 && newSkillScore > oldSkillScore
      if (betterRating || betterSkillsAtSameCa) {
        state.cards[String(slot)] = {
          rating,
          attrs: { ...trainedPlayer.attrs },
          skills: trainedSkills,
          skillTiers: trainedSkillTiers,
          ...(trainedPlayer.routeId ? { routeId: trainedPlayer.routeId } : {}),
          owner: card.owner,
        }
        if (equipSlot(state, players, slot, club.id)) equipped = true
      }
    }
  }
  if (equipped) refreshAILineup(team)
  return equipped
}

/**
 * 一次性存量迁移：为此前已练过卡、但旧版未保存技能的 AI 球员补跑一轮真实培养（含同队队友技能传承），
 * 保留其现有最高 CA 属性不回退，并把学会的技能写入卡片与现役名单。幂等。
 */
export function backfillAICardSkills(
  state: AIClubState,
  team: AITeam | undefined,
  seed: number,
  seasonIndex = 1,
): boolean {
  if (!team?.players?.length) return false
  const players = team.players
  let changed = equipAICards(state, players, team.id)
  // 先处理原本就带技能或 CA 更高的核心球员，便于后续队友传承。
  const slots = players
    .map((player, slot) => ({ slot, priority: (player.skills.length > 0 ? 10_000 : 0) + playerCa(player) }))
    .sort((a, b) => b.priority - a.priority)
    .map((item) => item.slot)
  const cupBonus = aiTrainingCeilingBonus(state)
  for (const slot of slots) {
    const player = players[slot]
    const card = state.cards[String(slot)]
    if (!player || !card || card.skills !== undefined) continue
    if (card.rating <= originalCa(player) + 5) continue
    const trained = simulateAITrainingRound(
      player,
      splitSeed(seed, `ai-card-skills-backfill-${team.id}-${slot}`),
      state.economy,
      seasonIndex,
      cupBonus,
      players,
      state.books,
      legendCoachForClub(team.id) ? team.id : undefined,
    )
    const trainedSkills = [...trained.skills]
    const trainedSkillTiers = trained.skillTiers ? { ...trained.skillTiers } : {}
    // 仅回填技能与档位，不额外赠送免费 CA 成长，保持对真人玩家公平。
    state.cards[String(slot)] = {
      ...card,
      skills: trainedSkills,
      skillTiers: trainedSkillTiers,
      ...(trained.routeId ? { routeId: trained.routeId } : {}),
    }
    if (equipSlot(state, players, slot, team.id)) changed = true
  }
  if (changed && team) refreshAILineup(team)
  return changed
}

/**
 * 一次性历史补发：此前 advanceAIClub 调用 projectedRoundIncome 时未传入 club.tier，
 * 导致顶级（60万/轮）与一级（15万/轮）无主 AI 球队每轮按二级（3万/轮）结算。
 * 按 world.history 逆推每支球队历季真实级别，补齐全部漏发的转播分成差额（不设余额上限）。
 */
export function backfillAITierIncome(
  world: Pick<WorldState, 'clubs' | 'seasonIndex' | 'history'>,
  aiClubs: Record<string, AIClubState> | undefined,
  aiRound: number,
  owners: Readonly<Record<string, string>> = {},
): { clubs: number; totalAmount: number } {
  if (!aiClubs) return { clubs: 0, totalAmount: 0 }
  const base = TIER_ROUND_INCOME.division2
  const deltaFor = (tier: TierId | undefined): number => Math.max(0, (TIER_ROUND_INCOME[tier ?? 'division2'] ?? base) - base)
  const currentRounds = Math.min(38, Math.max(0, Math.floor(aiRound)))
  const history = [...(world.history ?? [])].sort((a, b) => b.seasonIndex - a.seasonIndex)
  let clubs = 0
  let totalAmount = 0
  for (const club of world.clubs) {
    if (club.isPlayer || owners[club.id]) continue
    const state = aiClubs[club.id]
    if (!state) continue
    let tier: TierId = club.tier ?? 'division2'
    let missed = deltaFor(tier) * currentRounds
    for (const entry of history) {
      if (entry.seasonIndex >= world.seasonIndex) continue
      if (entry.promotions?.includes(club.id)) {
        tier = tier === 'champions' ? 'division1' : 'division2'
      } else if (entry.relegations?.includes(club.id)) {
        tier = tier === 'division2' ? 'division1' : 'champions'
      }
      missed += deltaFor(tier) * 38
    }
    if (missed <= 0) continue
    const before = state.economy.balance
    state.economy.balance = before + missed
    const added = state.economy.balance - before
    if (added > 0) {
      clubs++
      totalAmount += added
    }
  }
  return { clubs, totalAmount }
}

/** 升一次设施（挑阶段最低、优先级最高的那个），不会花到升级留底以下。 */
function upgradeOneFacility(state: AIClubState, facilities: readonly FacilityId[], floor: number): number {
  const budget = state.economy.balance - floor
  if (budget <= 0) return 0
  const priority = state.superAi?.facilityPriority ?? []
  const rank = (id: FacilityId) => {
    const index = priority.indexOf(id)
    return index < 0 ? priority.length : index
  }
  const options = facilities
    .map((id) => ({ id, stage: state.economy[id] ?? 1, cost: facilityUpgradeCost(id, state.economy[id] ?? 1) }))
    .filter((option) => option.cost != null && option.cost <= budget)
    // 超级AI 按自己定的设施顺序升级；普通电脑球队仍先补最低级的设施。
    .sort((a, b) => rank(a.id) - rank(b.id) || a.stage - b.stage || AI_FACILITIES.indexOf(a.id) - AI_FACILITIES.indexOf(b.id))
  if (!options.length) return 0
  const chosen = options[0]
  state.economy.balance -= chosen.cost!
  state.economy[chosen.id] = chosen.stage + 1
  state.upgrades += 1
  return 1
}

/**
 * 单机推进：玩家所在联赛那几支队直接练名单；其它联赛的队没有存档里的名单，
 * 就按世界种子复原一份名单当“靶子”，只练账本里的卡（不改名单），所以所有球队都会随时间变强。
 */
export function advanceAIClubs(
  game: Partial<Pick<GameState, 'world' | 'aiTeams' | 'aiClubs' | 'roster' | 'transferOffers'>>
    & { seed: number; season?: Pick<GameState['season'], 'round' | 'index'> },
  rounds = 1,
  now = Date.now(),
): boolean {
  if (!game.world || rounds <= 0) return false
  // 联机账号的 aiClubs 由服务器下发（初始是空对象），本地不要再算一份，否则会和全服名册打架。
  if (game.aiClubs && Object.keys(game.aiClubs).length === 0) return false
  const book = (game.aiClubs ??= seedAIClubs(game.world, game.seed))
  const teams = new Map((game.aiTeams ?? []).map((team) => [team.id, team]))
  const committed = collectAIOfferCommitments(game, now)
  let ownerless: Record<string, AITeam> | undefined
  for (const club of game.world.clubs) {
    if (club.isPlayer) continue
    const state = (book[club.id] ??= createAIClub(club, splitSeed(game.seed, `ai-club-${club.id}`)))
    const own = teams.get(club.id)
    // 其他分区没有存档名单：用种子复原的名单当培养对象，只练账本里的卡，不动任何名单。
    const team = own ?? (ownerless ??= cachedOwnerlessTeams(game.world, game.seed, game.aiClubs))[club.id]
    const seed = splitSeed(game.seed, `ai-advance-${club.id}-${game.season?.round ?? 1}-${rounds}`)
    advanceAIClub(state, club, team, rounds, seed, !!own, game.world.seasonIndex, game.seed, game.world, game.season?.round ?? 1, committed.get(club.id) ?? 0)
  }
  const superAiClubIds = new Set(
    Object.entries(book)
      .filter(([, state]) => Boolean(state?.superAi))
      .map(([clubId]) => clubId),
  )
  evaluateSeasonTycoonTakeovers({
    world: game.world,
    aiClubs: book,
    round: game.season?.round ?? 1,
    seed: game.seed,
    superAiClubIds,
  })
  return true
}

/* --------------------------------------------------------------------- 抢人 */

export type AIBidInput = {
  state: AIClubState
  tier: TierId
  player: Player
  squad: Player[]
  /** 市场估值，和挂牌/竞拍用的是同一个数。 */
  value: number
  /** 下一口至少出多少。 */
  minimum: number
  /** 目前最高价；没有出价时传 null。 */
  rival?: number | null
  /** 这支球队在别的竞拍里已经压着的钱。 */
  committed?: number
  /** 本赛季还能买几个人（S1–S3 每队最多 5 人，S4 起最多 10 人）；不传按不限。 */
  buysLeft?: number
  depth?: AIDepth
  /** 可选预聚合阵容统计，避免同一轮多候选重复扫全队。 */
  squadStats?: AISquadStats
  /** S5 引援入口已完成需求分档；出价只负责资金与估值约束。 */
  priority?: AIRecruitmentPriority
}

export type AISquadStats = {
  averageValue: number
  byPos: Record<string, { sameLen: number; weakest: number; weakestRandom: number }>
}

export function summarizeAISquadStats(squad: readonly Player[], seasonIndex?: number): AISquadStats {
  const byPos: AISquadStats['byPos'] = {}
  for (const item of squad) {
    const pos = primaryPosition(item)
    const ca = originalCa(item)
    const cur = (byPos[pos] ??= { sameLen: 0, weakest: Infinity, weakestRandom: Infinity })
    cur.sameLen++
    if (ca < cur.weakest) cur.weakest = ca
    if (!isRealStar(item) && ca < cur.weakestRandom) cur.weakestRandom = ca
  }
  let cachedAverageValue: number | undefined
  return {
    get averageValue() {
      if (cachedAverageValue !== undefined) return cachedAverageValue
      let totalValue = 0
      for (const item of squad) totalValue += basePlayerMarketValue(item, seasonIndex)
      cachedAverageValue = squad.length ? totalValue / squad.length : 0
      return cachedAverageValue
    },
    byPos,
  }
}

/** 单笔转会可用现金上限：两套阵容未齐时按剩余缺口均摊可用资金，补齐后单笔不超过可用资金的四成。 */
export function aiTransferCashBudget(state: AIClubState, tier: TierId, committed = 0, depth?: AIDepth): number {
  const profile = TIER_PROFILE[tier] ?? TIER_PROFILE.division2
  const spendable = state.economy.balance - profile.reserve - Math.max(0, committed)
  if (spendable <= 0) return 0
  // 补位时按剩余缺口均摊；其余情况统一使用单笔硬上限的现金比例。
  return depth?.missing ? Math.floor(spendable / depth.missing) : Math.floor(spendable * 0.65)
}

/** 单笔 AI 报价的统一双重硬上限：可用资金 65% 与 身价 × 级别溢价 × 2 × FFP 冲档倍率 取小。 */
export function aiMaxBid(state: AIClubState, tier: TierId, value: number, committed = 0): number {
  if (!(value > 0)) return 0
  const profile = TIER_PROFILE[tier] ?? TIER_PROFILE.division2
  const spendable = state.economy.balance - profile.reserve - Math.max(0, committed)
  if (spendable <= 0) return 0
  const targetCap = state.ffp?.seasonTargetCap
  const softCap = FFP_SOFT_CAP[tier] ?? FFP_SOFT_CAP.division2
  const bidScale = targetCap !== undefined && targetCap > softCap
    ? (targetCap >= softCap * 1.70 ? 1.28 : targetCap >= softCap * 1.35 ? 1.18 : 1.08)
    : 1
  return Math.floor(Math.min(spendable * 0.65, value * profile.overpay * 2 * bidScale))
}

/** 去除培养卡后的基础 CA；补位、挖人、报价、竞拍和自由签约共用。 */
export function aiBaseCa(player: Pick<Player, 'attrs' | 'baseAttrs' | 'positions' | 'basePositions'>): number {
  return originalCa(player)
}

export function aiFillEligible(player: Pick<Player, 'attrs' | 'baseAttrs' | 'positions' | 'basePositions'>): boolean {
  return aiBaseCa(player) >= AI_FILL_MIN_CA
}

/**
 * 电脑球队的出价策略。
 *
 * 两套阵容未齐前只给能填补空位的人出价，不设 CA 下限，并按「可用资金 ÷ 剩余缺口数」均摊单名额预算
 * 赛季引援规划负责候选排序；没有分档的旧赛季继续按原始 CA 挑选补缺人选。
 * 出价封顶是“估值 × 级别系数”，永远不动留底的钱；齐整后单笔不超过可用资金的四成；
 * 对手已经出到自己出不起的价就不再跟，绝不为了抬价乱加。
 */
export function aiBidFor(input: AIBidInput): number | null {
  const { state, tier, player, squad, value, minimum } = input
  const rival = input.rival ?? null
  if (!(value > 0) || !(minimum > 0)) return null
  if (input.buysLeft !== undefined && input.buysLeft <= 0) return null
  const profile = TIER_PROFILE[tier] ?? TIER_PROFILE.division2
  if (squad.length >= AI_SQUAD_LIMIT) return null
  const committed = Math.max(0, input.committed ?? 0)
  const spendable = state.economy.balance - profile.reserve - committed
  if (spendable < minimum) return null

  const fillsGap = input.priority === 'starter' || input.priority === 'backup' || (!input.priority && !!input.depth?.improves(player))
  if ((state.economy.wageArrears ?? 0) > 0 && !fillsGap && minimum > 500_000) return null
  if (!input.priority && input.depth?.missing && (!fillsGap || !aiFillEligible(player))) return null

  const hardCap = aiMaxBid(state, tier, value, committed)
  if (hardCap < minimum) return null
  if (rival != null && rival >= hardCap) return null
  // 补位按剩余缺口均摊可用资金；低 CA 不拦截，也不突破单名额预算或估值溢价上限。
  if (fillsGap) {
    // 补位仍按缺口均摊规划预算，但最终报价必须同时通过现金与身价两道硬上限；有对手跟价时允许按正常步幅竞价至上限。
    const cap = Math.min(aiTransferCashBudget(state, tier, committed, input.depth), hardCap)
    if (cap < minimum || (rival != null && rival >= cap)) return null
    return rival != null ? cap : minimum
  }

  // 转会不带培养卡：队内球员统一按原始 CA 与原始身价比较，避免练出培养卡的普通人把未培养的市场球星全部拦死。
  const ca = aiBaseCa(player)
  const position = primaryPosition(player)
  const stats = input.squadStats ?? summarizeAISquadStats(squad)
  const posStats = stats.byPos[position]
  const sameLen = posStats?.sameLen ?? 0
  const weakest = sameLen > 0 && Number.isFinite(posStats.weakest) ? posStats.weakest : 0
  const need = ca - weakest
  const starUpgradesRandom = isRealStar(player)
    && posStats !== undefined
    && Number.isFinite(posStats.weakestRandom)
    && ca > posStats.weakestRandom + 5
  const reasons: string[] = []
  if (sameLen === 0) reasons.push('missing')
  else if (input.priority === 'upgrade' || need >= Math.max(12, ca * 0.04) || starUpgradesRandom) reasons.push('upgrade')
  if (squad.length < AI_DEPTH_TARGET) reasons.push('depth')
  if (!reasons.length && stats.averageValue > 0 && value <= stats.averageValue * 0.8) {
    reasons.push('bargain')
  }
  if (!reasons.length) return null
  // 明显不如现有球员、也不缺人，就不花这个钱。
  if (!input.priority && need < -ca * 0.03 && !starUpgradesRandom && !reasons.includes('depth') && !reasons.includes('missing')) return null

  const big = reasons.includes('upgrade') || reasons.includes('missing')
  const want = big ? hardCap : Math.min(hardCap, value)
  const amount = rival != null ? Math.max(minimum, Math.min(hardCap, Math.ceil(rival * 1.05))) : Math.max(minimum, Math.min(hardCap, want))
  return Number.isSafeInteger(amount) && amount > 0 ? amount : null
}

/** 电脑球队把签下的人记进账本，赛季重建时并进名单。 */
export function recordAISigning(state: AIClubState, player: Player, amount: number): void {
  delete player.marketDay
  delete player.marketAvailableDay
  delete player.releasedToMarket
  if (state.signings.some((item) => item.id === player.id)) return
  state.economy.balance = Math.max(0, state.economy.balance - amount)
  const rankCa = (item: Player) => Math.max(playerCa(item), item.youthOrigin?.development?.targetCa ?? 0)
  state.signings = [...state.signings, player].sort((a, b) => rankCa(b) - rankCa(a)).slice(0, AI_SIGNING_LIMIT)
}

/**
 * 每队每轮最多释放一名冗员；绝不通过裁人减少两套阵容的实际覆盖数，也不把人数压到 25 人建队目标以下。
 * - 两套阵容尚有缺口（depth.missing > 0）时，释放可替代的非首发球员腾位置；
 * - 两套阵容已齐但阵容逼近上限（顶级/一级 ≥ 28 人、二级满编 29 人）时，
 *   同样释放最弱的非首发普通随机人（绝不释放真实球星），留出空位持续用市场球星替换普通人。
 */
export function releaseDepthSurplus(team: AITeam, state: AIClubState, club: WorldClub, pool: Player[], season: number, round: number): Player | undefined {
  if (team.players.length <= AI_DEPTH_TARGET || state.lastDepthRelease === `${season}:${round}`) return
  const depth = analyzeAIDepth(team)
  const naturalDepth = analyzeAINaturalDepth(team)
  const balance = analyzeAIPositionBalance(team, season)
  const hasHoardedSurplus = balance.surplusIds.size > 0 && (naturalDepth.missing > 0 || balance.shortBuckets.length > 0)
  const trimForUpgrade = !depth.missing && (
    team.players.length >= AI_SQUAD_LIMIT
    || (club.tier !== 'division2' && team.players.length >= AI_SQUAD_LIMIT - 1)
    || (hasHoardedSurplus && team.players.length >= AI_SQUAD_LIMIT - 2)
  )
  if (!depth.missing && !trimForUpgrade) return
  const starters = new Set(team.lineup.starters.map(s => s.playerId))
  const untouchables = aiUntouchableIds(team, undefined, season)
  const effectiveOriginalCa = (player: Player) => {
    const dev = player.youthOrigin?.development
    const growingTarget = dev && dev.settledAt < dev.endsAt ? dev.targetCa : 0
    return Math.max(originalCa(player), growingTarget)
  }
  const p = team.players.filter(p =>
    !p.loan
    && depth.expendable.has(p.id)
    && !untouchables.has(p.id)
    && !(p.youthOrigin?.aiIntake?.clubId === club.id && p.youthOrigin.aiIntake.seasonIndex === season)
    && !starters.has(p.id)
    && !pool.some(f => f.id === p.id)
    && (!trimForUpgrade || !isRealStar(p) || (hasHoardedSurplus && balance.surplusIds.has(p.id) && team.players.length >= AI_SQUAD_LIMIT)),
  )
    // 优先清理严重囤积位置（如 13 个边锋）的冗余球员，把阵容空间留给自然短板位置。
    .sort((a, b) =>
      Number(balance.surplusIds.has(b.id)) - Number(balance.surplusIds.has(a.id))
      || Number(isRealStar(a)) - Number(isRealStar(b))
      || effectiveOriginalCa(a) - effectiveOriginalCa(b)
      || a.id.localeCompare(b.id),
    )[0]
  if (!p) return
  team.players = team.players.filter(x => x.id !== p.id)
  team.starPlayerIds = team.starPlayerIds.filter(id => id !== p.id)
  club.starPlayerIds = club.starPlayerIds.filter(id => id !== p.id)
  team.playerNames = team.playerNames.filter(name => name !== p.name)
  state.signings = state.signings.filter(x => x.id !== p.id)
  state.lastDepthRelease = `${season}:${round}`
  refreshAILineup(team)
  const released = untrainedPlayer(p)
  breakYouthLoyalty(released)
  delete released.contract
  delete released.marketDay
  delete released.unhappy
  released.releasedToMarket = true
  pool.push(released)
  return released
}

/* ------------------------------------------------------------------ 单机整合 */

/**
 * 自由市场也会被电脑球队盯上：比本队同位置强、或者性价比高就签走。
 * 所有球队都可以签人，不因池内人数或其他球队已经成交而跳过。
 */
export function aiSignFreeAgents(
  game: Pick<GameState, 'transferNews' | 'transferOffers' | 'injuries' | 'suspensions'> & { scoutReports?: GameState['scoutReports']; world?: WorldState; createdAt?: number; aiClubs?: Record<string, AIClubState>; aiTeams?: AITeam[]; freeStars: Player[]; roster?: Player[]; seed: number; season?: { index: number; gameDayMs?: number; clockShift?: number } },
  round: number,
  now?: number,
  onSign?: (club: AITeam, state: AIClubState, player: Player) => void,
): number {
  if (!game.world || !game.aiClubs || !game.aiTeams?.length) return 0
  if (Object.keys(game.aiClubs).length === 0) return 0
  const effectiveNow = now ?? Date.now()
  const season = game.season?.index ?? game.world.seasonIndex
  const clockShift = game.world.clockShift ?? game.season?.clockShift ?? 0
  const buyDay = aiBuyDayForRound(round, now, clockShift)
  const buyOptions = { round, day: buyDay }
  const anchor = { world: game.world, createdAt: game.createdAt ?? effectiveNow }
  const scoutView = game.scoutReports ? { scoutReports: game.scoutReports, season: { gameDayMs: game.season?.gameDayMs } as GameState['season'] } : null
  const targets = game.freeStars
    .filter(p => isOnMarketToday(anchor, p, effectiveNow) && !(scoutView && scoutKeepsOnMarket(scoutView, p.id, effectiveNow)))
    .map(p => {
      const player = untrainedPlayer(p)
      return { player, price: basePlayerMarketValue(player, season), ca: originalCa(player) }
    })
  const holds = aiOfferCommitments({ roster: game.roster ?? [], transferOffers: game.transferOffers }, 'local', effectiveNow)
  const taken = new Set<string>()
  let signed = 0
  // 轮换先选的球队，S5 起放宽自由市场抢人到每轮 6 名，兼顾市场流动与防一次抽空高潜。
  const start = derivedRng(game.seed, 'free-buyers', round).int(game.aiTeams.length)
  for (let i = 0; i < game.aiTeams.length; i++) {
    const club = game.aiTeams[(start + i) % game.aiTeams.length], state = game.aiClubs[club.id]
    if (!state) continue
    const hasSaleCredit = aiSaleReplacementCreditsOf(state, season) > 0
    if (season >= FFP_START_SEASON && signed >= 6 && (!hasSaleCredit || signed >= 12)) continue
    const tier = club.tier ?? 'division2'
    const availability = aiAvailabilityFromGame(game, club, effectiveNow)
    const commitments = holds.filter(item => item.clubId === club.id)
    for (;;) {
      const creditNow = aiSaleReplacementCreditsOf(state, season) > 0
      if (season >= FFP_START_SEASON && signed >= 6 && (!creditNow || signed >= 12)) break
      const context = aiRecruitmentContext({ team: club, state, season, tier, settledRound: round, now: effectiveNow, buyDay, availability, commitments })
      if (!context.maxBuysLeft || context.projected.length >= AI_SQUAD_LIMIT) break
      const pick = rankAIRecruitmentCandidates(context, targets.filter(({ player }) => !taken.has(player.id)))
        .find(({ candidate: { player, price }, priority }) => {
          if (season >= FFP_START_SEASON) {
            if (!aiFfpAllowsSigning(state, player, priority === 'starter' || priority === 'backup')) return false
            const demands = negotiationDemands({ seed: game.seed, world: game.world, season: { index: season } as GameState['season'] }, player)
            if (demands.minTier && TIER_RANK[demands.minTier] > TIER_RANK[tier]) return false
          }
          return aiBidFor({
            state, tier, player, squad: context.projected, depth: context.depth, get squadStats() { return context.squadStats },
            value: price, minimum: price, buysLeft: context.buysLeft(player), committed: context.committedFunds, priority,
          }) !== null
        })?.candidate
      if (!pick) break
      pick.player.contract = { clubId: club.id, wage: wageForPlayer(pick.player), expiresSeason: season + 3 }
      pick.player.acquiredMeta = { acquiredFee: pick.price, acquiredSeason: season, acquiredRound: round }
      recordAISigning(state, pick.player, pick.price)
      recordTransfer(game, pick.player, club.name, pick.price, 'free', undefined, effectiveNow)
      noteAIBuy(state, season, { ...buyOptions, useReplacementCredit: context.usesReplacementCredit(pick.player) })
      if (state.replacementNeeds?.length) {
        const signedPos = primaryPosition(pick.player)
        const needIdx = state.replacementNeeds.findIndex((need) => need.season === season && need.position === signedPos)
        if (needIdx >= 0) state.replacementNeeds.splice(needIdx, 1)
      }
      taken.add(pick.player.id); signed++
      club.players = [...club.players, pick.player]
      registerAIStar(game.world, club.id, club, pick.player)
      refreshAILineup(club)
      onSign?.(club, state, pick.player)
      if (!context.usesPriorities && context.depth.missing > 0 && !analyzeAIDepth({ ...club, players: [...context.projected, pick.player] }).missing) break
    }
  }
  if (taken.size) game.freeStars = game.freeStars.filter(p => !taken.has(p.id))
  return signed
}

/** 一轮结束后的电脑球队行为：结算收入、培养、升级设施、抢自由球员。 */
export function runAIClubs(
  game: GameState,
  round: number,
  now?: number,
  onSign?: (club: AITeam, state: AIClubState, player: Player) => void,
): void {
  if (!game.world) return
  const at = now ?? Date.now()
  if (!game.shared) settleAIYouthGrowth(game, at)
  advanceAIClubs(game, 1, at)
  for (const team of game.aiTeams) {
    const state = game.aiClubs?.[team.id], club = game.world.clubs.find(c => c.id === team.id)
    if (state && club) releaseDepthSurplus(team, state, club, game.freeStars, game.season.index, round)
  }
  aiSignFreeAgents(game, round, now, onSign)
}
