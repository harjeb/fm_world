import { analyzeAIDepth, type AIDepth } from './ai-depth.ts'
import { recordTransfer } from './transfer-news.ts'
import { caOf } from './ca.ts'
import { STAGES_PER_LEVEL, TIER_ROUND_INCOME, facilityLevel, facilityUpgradeCost, fanCapForSeason, isFacilityAvailable, projectedRoundIncome } from './economy.ts'
import { AVERAGE_ROUND_GAME_DAYS } from './calendar.ts'
import { derivedRng, splitSeed } from './rng.ts'
import { basePlayerMarketValue, playerMarketValue } from './pricing.ts'
import { untrainedPlayer } from './cards.ts'
import { keeperLoadoutFor, upgradeKeeperSignature } from './keeper-profiles.ts'
import { isOnMarketToday } from './market-window.ts'
import { attrHardLimit, attrMax, isMainAttr } from './scale.ts'
import { cupCeilingBonusFromClaims } from './cup-rewards.ts'
import { achievementCeilingBonusFromClaims } from './data/achievement-rewards.ts'
import { ALL_ATTRIBUTES, type AICard, type AIClubState, type AITeam, type AttrKey, type Attributes, type FacilityId, type GameState, type LegendBook, type Player, type SkillId, type SkillTier, type TierId, type WorldClub, type WorldState } from './types.ts'
import { AI_MIN_SQUAD, FULL_SQUAD, refreshAILineup } from './squad.ts'
import { cachedOwnerlessTeams } from './world.ts'
import { aiBuyDayForRound, aiBuysLeft, aiPeriodBuysLeft, aiUntouchableIds, collectAIOfferCommitments, noteAIBuy } from './transfer-rules.ts'
import { simulateAITrainingRound } from './ai-training.ts'
import { shopCatalog } from './shop.ts'
import { hasInventoryBookAtOrAbove, storeInventoryBook } from './legend-books.ts'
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
  division1: { balance: 6_000_000, fans: 17_000, stage: [8, 13], minStage: 1, reserve: 1_500_000, upgradeFloor: 2, upgradePerRound: 2, overpay: 1.1, perDay: [2, 3] },
  division2: { balance: 2_500_000, fans: 6_000, stage: [3, 7], minStage: 1, reserve: 600_000, upgradeFloor: 1, upgradePerRound: 0.6, overpay: 1.0, perDay: [1, 1] },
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
/** 名单少于这个数就算“人手不够”，会去自由市场补人（比赛名单 18 人再多几个轮换）。 */
export const AI_DEPTH_TARGET = AI_MIN_SQUAD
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
export function playerValue(player: Pick<Player, 'attrs' | 'positions'>): number {
  return playerMarketValue(player)
}

export function playerCa(player: Pick<Player, 'attrs' | 'positions'>): number {
  return caOf(player.attrs, player.positions.GK > 0)
}

/** 位置分组：电脑球队按这五个位置比较“有没有更强的选择”。 */
export function AI_SLOT_ORDER(): readonly string[] {
  return ['GK', 'CB', 'W', 'CM', 'ST']
}

export function primaryPosition(player: Pick<Player, 'positions'>): string {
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

function aiSkillScore(skills?: readonly SkillId[], skillTiers?: Partial<Record<SkillId, SkillTier>>): number {
  if (!skills?.length) return 0
  let total = 0
  for (const id of skills) total += SKILL_TIER_SCORE[skillTiers?.[id] ?? 'silver']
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

function aiCardCeilingBonus(
  state: AIClubState,
  clubId?: string,
  skills?: readonly SkillId[],
  skillTiers?: Partial<Record<SkillId, SkillTier>>,
): number {
  const list: SkillId[] = skills ? [...skills] : []
  const skillBreak = legendValue({ skills: list, skillTiers }, 'lg_ceiling_break', CEILING_BREAK_GOLD_BONUS)
  const peakBreak = list.some((id) => Object.hasOwn(PEAK_SKILLS, id)) ? 50 : 0
  return aiTrainingCeilingBonus(state) + legendCoachCeilingBonus(clubId) + skillBreak + peakBreak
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
      const clubBonus = aiCardCeilingBonus(state, clubId, card.skills ?? player.skills, card.skills ? card.skillTiers : player.skillTiers)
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

/** 只处理一个槽位（练完一张卡后用，不必把整个名单再过一遍）。 */
function equipSlot(state: AIClubState, players: Player[], slot: number, clubId?: string): boolean {
  const player = players[slot]
  if (!player) return false
  const card = cardOf(state, slot, player)
  const current = playerCa(player)
  const clubBonus = aiCardCeilingBonus(state, clubId, card.skills ?? player.skills, card.skills ? card.skillTiers : player.skillTiers)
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
  if (card.skills && aiSkillScore(card.skills, card.skillTiers) > aiSkillScore(player.skills, player.skillTiers)) {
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
  const pick = (): number => {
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

/** 每支球队每天练几次。二级约 1 次，一级 2–3 次，顶级 3–5 次。 */
export function aiTrainingPerDay(tier: TierId, rng: ReturnType<typeof derivedRng>): number {
  const [low, high] = (TIER_PROFILE[tier] ?? TIER_PROFILE.division2).perDay
  return low + rng.int(high - low + 1)
}

/* ------------------------------------------------------------------- 每轮推进 */

export type AIAdvanceResult = { trained: number; upgrades: number }

function aiTrainingCeilingBonus(state: AIClubState): number {
  return cupCeilingBonusFromClaims(state.cupCeilingClaims) + achievementCeilingBonusFromClaims(state.achievements?.claimed)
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
  committed = 0,
  round?: number,
): AIAdvanceResult {
  if (rounds <= 0) return { trained: 0, upgrades: 0 }
  grantAISeasonShopBooks(state, club, worldSeed, seasonIndex)
  const profile = TIER_PROFILE[club.tier] ?? TIER_PROFILE.division2
  // 收入：和玩家同一套公式（基本收入 + 球迷 + 设施 + 级别转播分成），按轮结算。
  state.economy.balance += projectedRoundIncome(state.economy, club.tier) * rounds
  state.economy.fans = Math.min(fanCapForSeason(seasonIndex), Math.round(state.economy.fans * (1 + 0.006 * rounds)))
  const players = team?.players
  // 练出来的卡装到球员身上后，首发要跟着重排：评分更高的人才会把原来的主力换下来。
  let equipped = !!players?.length && applyToTeam && equipAICards(state, players, club.id)

  const days = rounds * AVERAGE_ROUND_GAME_DAYS
  const rng = derivedRng(seed, 'ai-train', state.trained, rounds)
  state.progress += days * aiTrainingPerDay(club.tier, rng)
  let sessions = Math.floor(state.progress)
  state.progress -= sessions
  sessions = Math.min(sessions, days * profile.perDay[1])
  let trained = 0
  for (let step = 0; step < sessions; step++) {
    const slot = pickSlot(state, players)
    if (slot < 0) break
    const base = players?.[slot]
    // 没有当季名单（其他分区）就不练：账本里的卡等下赛季随名单重建，免得把 GK 属性练到场上球员身上。
    if (!base) break
    const card = cardOf(state, slot, base)
    // 真实培养：从原始属性开始跑完当季培养时段（30 / 40 / 50）、6 名正常陪练、商店技能书、事件与周一交流赛技能学习。
    const trainedPlayer = simulateAITrainingRound(
      base,
      splitSeed(seed, `program-${state.trained}-${slot}`),
      state.economy,
      seasonIndex,
      aiTrainingCeilingBonus(state),
      players,
      state.books,
      legendCoachForClub(club.id) ? club.id : undefined,
    )
    state.trained += 1
    trained += 1
    const rating = playerCa(trainedPlayer)
    const trainedSkills = [...trainedPlayer.skills]
    const trainedSkillTiers = trainedPlayer.skillTiers ? { ...trainedPlayer.skillTiers } : {}
    const newSkillScore = aiSkillScore(trainedSkills, trainedSkillTiers)
    const oldSkillScore = aiSkillScore(card.skills ?? base.skills, card.skills ? card.skillTiers : base.skillTiers)
    const betterRating = rating > card.rating + 0.4 && (rating + newSkillScore >= card.rating + oldSkillScore)
    const betterSkillsAtSameCa = rating >= card.rating - 0.4 && newSkillScore > oldSkillScore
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
      // 按名单下标装这个槽位自己的卡（不能拿一个人当 0 号槽位去套）。
      if (applyToTeam && players && equipSlot(state, players, slot, club.id)) equipped = true
    } else if (backfillLegacySkills) {
      // 老账本无技能字段的旧卡：保留高 CA 属性，补上本轮真实培养学到的技能。
      state.cards[String(slot)] = {
        ...card,
        skills: trainedSkills,
        skillTiers: trainedSkillTiers,
        ...(trainedPlayer.routeId ? { routeId: trainedPlayer.routeId } : {}),
      }
      if (applyToTeam && players && equipSlot(state, players, slot, club.id)) equipped = true
    }
  }
  if (equipped && team) refreshAILineup(team)

  // 设施升级按级别限速：二级慢（约两轮升一次）、一级积极、顶级最快；名额按轮累计，钱不够就作废。
  // 设施升级须同时保留可用的转会留底和报价/竞拍已预留的资金。
  state.upgradeProgress = (state.upgradeProgress ?? 0) + profile.upgradePerRound * rounds
  const allowance = Math.floor(state.upgradeProgress)
  state.upgradeProgress -= allowance
  const floor = aiUpgradeFloor(state, club.tier, seasonIndex, players?.length ?? 0, round) + Math.max(0, committed)
  const facilities = AI_FACILITIES.filter(id => isFacilityAvailable(id, seasonIndex))
  let upgrades = 0
  while (upgrades < allowance) {
    if (upgradeOneFacility(state, facilities, floor) === 0) break
    upgrades += 1
  }
  return { trained, upgrades }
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
  const options = facilities
    .map((id) => ({ id, stage: state.economy[id] ?? 1, cost: facilityUpgradeCost(id, state.economy[id] ?? 1) }))
    .filter((option) => option.cost != null && option.cost <= budget)
    .sort((a, b) => a.stage - b.stage || AI_FACILITIES.indexOf(a.id) - AI_FACILITIES.indexOf(b.id))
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
    advanceAIClub(state, club, team, rounds, seed, !!own, game.world.seasonIndex, game.seed, committed.get(club.id))
  }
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
}

/** 单笔转会可用现金上限：两套阵容未齐时按剩余缺口均摊可用资金，补齐后单笔不超过可用资金的四成。 */
export function aiTransferCashBudget(state: AIClubState, tier: TierId, committed = 0, depth?: AIDepth): number {
  const profile = TIER_PROFILE[tier] ?? TIER_PROFILE.division2
  const spendable = state.economy.balance - profile.reserve - Math.max(0, committed)
  if (spendable <= 0) return 0
  // 补位时按剩余缺口均摊；其余情况统一使用单笔硬上限的现金比例。
  return depth?.missing ? Math.floor(spendable / depth.missing) : Math.floor(spendable * 0.65)
}

/** 单笔 AI 报价的统一双重硬上限：可用资金 65% 与 身价 × 级别溢价 × 2 取小。 */
export function aiMaxBid(state: AIClubState, tier: TierId, value: number, committed = 0): number {
  if (!(value > 0)) return 0
  const profile = TIER_PROFILE[tier] ?? TIER_PROFILE.division2
  const spendable = state.economy.balance - profile.reserve - Math.max(0, committed)
  if (spendable <= 0) return 0
  return Math.floor(Math.min(spendable * 0.65, value * profile.overpay * 2))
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
 * （配合 strongestFirst 在预算内挑原始 CA 最高的球员）；两套齐整后才按升级或性价比逐渐考虑补强。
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

  const fillsGap = !!input.depth?.improves(player)
  // 两套阵容有缺口时，候选人既要能实际减少缺口，也要达到基础 CA 门槛。
  if (input.depth?.missing && (!fillsGap || !aiFillEligible(player))) return null

  const hardCap = aiMaxBid(state, tier, value, committed)
  if (hardCap < minimum) return null
  if (rival != null && rival >= hardCap) return null

  if (fillsGap) {
    // 补位仍按缺口均摊规划预算，但最终报价必须同时通过现金与身价两道硬上限。
    const cap = Math.min(aiTransferCashBudget(state, tier, committed, input.depth), hardCap)
    if (cap < minimum || (rival != null && rival >= cap)) return null
    return minimum
  }

  // 转会不带培养卡：队内球员统一按原始 CA 与原始身价比较，避免练出培养卡的普通人把未培养的市场球星全部拦死。
  const ca = aiBaseCa(player)
  const position = primaryPosition(player)
  const same = squad.filter((item) => primaryPosition(item) === position)
  const weakest = same.length ? Math.min(...same.map((item) => originalCa(item))) : 0
  const need = ca - weakest
  const randomsAtPos = same.filter((item) => !isRealStar(item))
  const starUpgradesRandom = isRealStar(player)
    && randomsAtPos.length > 0
    && ca > Math.min(...randomsAtPos.map((item) => originalCa(item))) + 5
  const averageValue = squad.length ? squad.reduce((sum, item) => sum + basePlayerMarketValue(item), 0) / squad.length : 0

  const reasons: string[] = []
  if (same.length === 0) reasons.push('missing')
  else if (need >= Math.max(12, ca * 0.04) || starUpgradesRandom) reasons.push('upgrade')
  if (averageValue > 0 && value <= averageValue * 0.8) reasons.push('bargain')
  if (squad.length < AI_DEPTH_TARGET) reasons.push('depth')
  if (!reasons.length) return null
  // 明显不如现有球员、也不缺人，就不花这个钱。
  if (need < -ca * 0.03 && !starUpgradesRandom && !reasons.includes('depth') && !reasons.includes('missing')) return null

  const big = reasons.includes('upgrade') || reasons.includes('missing')
  const want = big ? hardCap : Math.min(hardCap, value)
  const amount = rival != null ? Math.max(minimum, Math.min(hardCap, Math.ceil(rival * 1.05))) : Math.max(minimum, Math.min(hardCap, want))
  return Number.isSafeInteger(amount) && amount > 0 ? amount : null
}

/** 电脑球队把签下的人记进账本，赛季重建时并进名单。 */
export function recordAISigning(state: AIClubState, player: Player, amount: number): void {
  delete player.marketDay
  delete player.releasedToMarket
  if (state.signings.some((item) => item.id === player.id)) return
  state.economy.balance = Math.max(0, state.economy.balance - amount)
  state.signings = [...state.signings, player].sort((a, b) => playerCa(b) - playerCa(a)).slice(0, AI_SIGNING_LIMIT)
}

/** 原始 CA 高优先，同 CA 价格低优先；id 仅让完全相同的候选排序可复现。 */
export function strongestFirst(a: { price: number; ca: number; player: Player }, b: { price: number; ca: number; player: Player }): number {
  return b.ca - a.ca || a.price - b.price || a.player.id.localeCompare(b.player.id)
}

/**
 * 每队每轮最多释放一名冗员；绝不通过裁人减少两套阵容的实际覆盖数。
 * - 两套阵容尚有缺口（depth.missing > 0）时，释放可替代的非首发球员腾位置；
 * - 两套阵容已齐但阵容逼近上限（顶级/一级 ≥ 27 人、二级满编 29 人）时，
 *   同样释放最弱的非首发普通随机人（绝不释放真实球星），留出空位持续用市场球星替换普通人。
 */
export function releaseDepthSurplus(team: AITeam, state: AIClubState, club: WorldClub, pool: Player[], season: number, round: number): Player | undefined {
  if (team.players.length <= AI_MIN_SQUAD || state.lastDepthRelease === `${season}:${round}`) return
  const depth = analyzeAIDepth(team)
  const trimForUpgrade = !depth.missing && (
    team.players.length >= AI_SQUAD_LIMIT
    || (club.tier !== 'division2' && team.players.length >= AI_SQUAD_LIMIT - 2)
  )
  if (!depth.missing && !trimForUpgrade) return
  const starters = new Set(team.lineup.starters.map(s => s.playerId))
  const untouchables = aiUntouchableIds(team)
  const p = team.players.filter(p =>
    depth.expendable.has(p.id)
    && !untouchables.has(p.id)
    && !(p.youthOrigin?.aiIntake?.clubId === club.id && p.youthOrigin.aiIntake.seasonIndex === season)
    && !starters.has(p.id)
    && !pool.some(f => f.id === p.id)
    && (!trimForUpgrade || !isRealStar(p)),
  )
    .sort((a, b) => Number(isRealStar(a)) - Number(isRealStar(b)) || originalCa(a) - originalCa(b) || a.id.localeCompare(b.id))[0]
  if (!p) return
  team.players = team.players.filter(x => x.id !== p.id)
  team.starPlayerIds = team.starPlayerIds.filter(id => id !== p.id)
  club.starPlayerIds = club.starPlayerIds.filter(id => id !== p.id)
  team.playerNames = team.playerNames.filter(name => name !== p.name)
  state.signings = state.signings.filter(x => x.id !== p.id)
  state.lastDepthRelease = `${season}:${round}`
  refreshAILineup(team)
  const released = untrainedPlayer(p)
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
  game: Pick<GameState, 'transferNews'> & { world?: WorldState; createdAt?: number; aiClubs?: Record<string, AIClubState>; aiTeams?: AITeam[]; freeStars: Player[]; seed: number; season?: { index: number; clockShift?: number }; transferOffers?: GameState['transferOffers']; roster?: GameState['roster'] },
  round: number,
  now?: number,
  onSign?: (club: AITeam, state: AIClubState, player: Player) => void,
): number {
  if (!game.world || !game.aiClubs || !game.aiTeams?.length) return 0
  if (Object.keys(game.aiClubs).length === 0) return 0
  const effectiveNow = now ?? Date.now()
  const clockShift = game.world.clockShift ?? game.season?.clockShift ?? 0
  const buyOptions = { round, day: aiBuyDayForRound(round, now, clockShift) }
  // 未回复的玩家报价属于已预留资金：自由市场签约不能把它花掉。
  const reserved = collectAIOfferCommitments(game, effectiveNow)
  const anchor = { world: game.world, createdAt: game.createdAt ?? effectiveNow }
  const targets = game.freeStars.filter(p => isOnMarketToday(anchor, p, effectiveNow)).map(p => {
    const player = untrainedPlayer(p)
    return { player, price: basePlayerMarketValue(player), ca: originalCa(player) }
  }).sort(strongestFirst)
  const taken = new Set<string>()
  let signed = 0
  // 轮换先选的球队，但不限制多少家可在同一轮签约。
  const start = derivedRng(game.seed, 'free-buyers', round).int(game.aiTeams.length)
  for (let i = 0; i < game.aiTeams.length; i++) {
    const club = game.aiTeams[(start + i) % game.aiTeams.length], state = game.aiClubs[club.id]
    if (!state) continue
    const season = game.season?.index ?? game.world.seasonIndex
    let depth = analyzeAIDepth(club)
    for (;;) {
      const buysLeft = aiBuysLeft(state, season, 0, buyOptions)
      if (!buysLeft || club.players.length >= AI_SQUAD_LIMIT) break
      const pick = targets.find(({ player, price }) =>
        !taken.has(player.id)
        && aiBidFor({ state, tier: club.tier ?? 'division2', player, squad: club.players, depth, value: price, minimum: price, buysLeft, committed: reserved.get(club.id) ?? 0 }) !== null,
      )
      if (!pick) break
      const fillingGap = depth.missing > 0
      recordAISigning(state, pick.player, pick.price)
      recordTransfer(game, pick.player, club.name, pick.price, 'free', undefined, effectiveNow)
      noteAIBuy(state, season, buyOptions)
      taken.add(pick.player.id); signed++
      club.players = [...club.players, pick.player]
      registerAIStar(game.world, club.id, club, pick.player)
      refreshAILineup(club)
      onSign?.(club, state, pick.player)
      depth = analyzeAIDepth(club)
      if (fillingGap && !depth.missing) break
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
  advanceAIClubs(game, 1, now ?? Date.now())
  for (const team of game.aiTeams) {
    const state = game.aiClubs?.[team.id], club = game.world.clubs.find(c => c.id === team.id)
    if (state && club) releaseDepthSurplus(team, state, club, game.freeStars, game.season.index, round)
  }
  aiSignFreeAgents(game, round, now, onSign)
}
