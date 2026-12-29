import { caOf, equivalentCaForEconomy } from './ca.ts'
import { isTsubasaPlayer } from './data/tsubasa-specials.ts'
import { DAY_MS, SEASON_ROUNDS } from './calendar.ts'
import { economyOf } from './economy.ts'
import {
  applyFinancialDistressSatisfaction,
  FINANCIAL_FFP_ARREARS_ROOT,
  resolveFinancialDistressSatisfaction,
} from './satisfaction-game.ts'
import { wageForPlayer } from './wages.ts'
import { isYouthTrainee } from './youth.ts'
import type {
  EconomyState,
  FfpRoundLedgerEntry,
  FfpState,
  GameState,
  Lineup,
  MatchRecord,
  Player,
  PlayerCard,
  TierId,
} from './types.ts'

/** S5 起全级别联赛（冠联 / 精英 / 先锋）统一启用 FFP 注册薪资帽。 */
export const FFP_START_SEASON = 5
export const FFP_MIN_REGISTERED = 18
export const FFP_MAX_REGISTERED = 25
/** 开季后 FFP 注册名单允许自由调整的最大轮次（第 1–6 轮可调，第 6 轮后锁定）。 */
export const FFP_FREE_REG_MAX_ROUND = 6
/** 半程冬窗 FFP 注册名单自由调整区间（第 19–24 轮共 6 轮可调，第 24 轮后锁定）。 */
export const FFP_WINTER_REG_START_ROUND = 19
export const FFP_WINTER_REG_MAX_ROUND = 24
/** 20 岁及以下（U20）球员与本队青训一样免占 25 人成年注册名额（仍计入 FFP 计帽）。 */
export const FFP_U20_EXEMPT_MAX_AGE = 20
export const FFP_MAX_LOYAL_YOUTH_DISCOUNTS = 4
export const FFP_PEAK_LOOKBACK_ROUNDS = 4
export const FFP_MAX_SEASON_DEDUCTION = 12
export const FFP_MAX_COMPLIANCE_RESETS = 2
export const FFP_COMPLIANCE_LOCK_ROUNDS = 6
export const FFP_GRACE_ROUNDS = 2
export const FFP_SETTLEMENT_INCOME_RATE = 0.30
export const FFP_HEAVY_BOARD_TRUST_ROUNDS = 19
/** 连续重度超帽累犯上限层数（0 = 初犯，1/2/3 = 连超第 2/3/4+ 季）。 */
export const FFP_MAX_REPEATER_SEASONS = 3
/** 单季 0 档合规轮次达到该阈值且无重度超帽/扣分时，换季清零累犯层数。 */
export const FFP_REPEATER_RESET_COMPLIANT_ROUNDS = 30
export const FFP_RECYCLED_CAP_RATE = 0.75
export const FFP_MIN_EXCEPTION_WAGE = 6_000
export const FFP_MIN_EXCEPTION_CAP = 12_000
export const FFP_MIN_EXCEPTION_MAX_PER_SEASON = 2
export const AI_FFP_TIER4_LOW_CAP = 25_000

export function isFfpActive(seasonIndex: number, tier?: TierId): boolean {
  return seasonIndex >= FFP_START_SEASON && (tier === undefined || tier === 'champions' || tier === 'division1' || tier === 'division2')
}

export function ffpPlanningRound(game: Pick<GameState, 'season' | 'ffp'>): number {
  const settled = game.ffp && game.ffp.seasonIndex === game.season?.index ? game.ffp.history.at(-1)?.round ?? 0 : 0
  return Math.min(SEASON_ROUNDS, Math.max(game.season?.round ?? 1, settled + 1))
}

const FFP_INACTIVE_MESSAGE = '当前联赛未启用 FFP 注册薪资帽，无需调整注册或压帽。'

export const FFP_SOFT_CAP: Record<TierId, number> = {
  champions: 750_000,
  division1: 350_000,
  division2: 200_000,
}

/** 冠军联赛 FFP 分档边界：1 档封顶 97.5 万、2 档重度奢侈税封顶 165 万（无扣分，允许全轮换 1700–1775 冲冠）、3 档红线封顶 240 万（允许全轮换 1775–1815 豪赌冲冠，超线进 4 档熔断）。 */
export const FFP_CHAMPIONS_TIER1_MAX = 975_000
export const FFP_CHAMPIONS_TIER2_MAX = 1_650_000
export const FFP_CHAMPIONS_TIER3_MAX = 2_400_000

export const FFP_SAFETY_FLOOR: Record<TierId, number> = {
  champions: 800_000,
  division1: 300_000,
  division2: 100_000,
}

export type FfpTierLevel = 0 | 1 | 2 | 3 | 4

export const FFP_TIER_LABELS: Record<FfpTierLevel, string> = {
  0: '0 档 · 合规',
  1: '1 档 · 轻度超帽',
  2: '2 档 · 重度奢侈税',
  3: '3 档 · 财政违规红线',
  4: '4 档 · 严重违规熔断',
}

export type FfpPlayerBreakdown = {
  playerId: string
  playerName: string
  registered: boolean
  homegrownExempt: boolean
  u20Exempt: boolean
  youthTrainee: boolean
  currentCa: number
  rollingPeakCa: number
  effectiveCa: number
  contractWage: number
  caPayrollWage: number
  rawCapHit: number
  loyalHomegrownEligible: boolean
  homegrownLoyaltyDiscount: boolean
  capHit: number
  cardLockedUntilRound?: number
}

export type FfpEvaluation = {
  seasonIndex: number
  tier: TierId
  enforced: boolean
  capLimit: number
  registeredIds: string[]
  seniorRegisteredIds: string[]
  homegrownExemptIds: string[]
  totalCapHit: number
  ratio: number
  tierLevel: FfpTierLevel
  baseLuxuryTax: number
  luxuryTax: number
  revCutRate: number
  violationPointsAdded: number
  repeaterMultiplier: number
  transferBanned: boolean
  loyalDiscountCount: number
  players: FfpPlayerBreakdown[]
}

/** 连年超帽（累犯）税率倍率与额外联赛收入扣成曲线（仅在超帽档位生效，降回 0 档休整免受影响）。 */
export function ffpRepeaterCurve(tier: TierId, repeaterSeasons: number): { taxMultiplier: number; extraRevCut: number } {
  const rep = Math.max(0, Math.min(FFP_MAX_REPEATER_SEASONS, Math.floor(repeaterSeasons || 0)))
  if (tier === 'champions') {
    if (rep >= 3) return { taxMultiplier: 2.5, extraRevCut: 0.30 }
    if (rep === 2) return { taxMultiplier: 1.85, extraRevCut: 0.20 }
    if (rep === 1) return { taxMultiplier: 1.35, extraRevCut: 0.10 }
    return { taxMultiplier: 1, extraRevCut: 0 }
  }
  if (rep >= 3) return { taxMultiplier: 2.0, extraRevCut: 0.15 }
  if (rep === 2) return { taxMultiplier: 1.6, extraRevCut: 0.10 }
  if (rep === 1) return { taxMultiplier: 1.25, extraRevCut: 0.05 }
  return { taxMultiplier: 1, extraRevCut: 0 }
}

const round50 = (value: number): number => Math.max(0, Math.round(value / 50) * 50)

/** CA 战力附加周薪（连续分段指数曲线，取整到 50 的倍数；门将按对等经济 CA 换算，与外场完全对等）。 */
export function caPayroll(ca: number, isGk = false): number {
  const effCa = equivalentCaForEconomy(ca, isGk)
  if (!Number.isFinite(effCa) || effCa <= 1200) return 0
  if (effCa <= 1500) {
    return round50(3_000 * Math.pow((effCa - 1200) / 300, 1.6))
  }
  if (effCa <= 1600) {
    return round50(3_000 + 17_000 * Math.pow((effCa - 1500) / 100, 1.8))
  }
  return round50(20_000 * Math.pow(2, (effCa - 1600) / 75))
}

/** 判定球员是否满足本队忠臣青训 50% FFP 减免条件（未计入每队 4 人名额封顶）。 */
export function isLoyalHomegrown(
  player: Pick<Player, 'youthOrigin'>,
  clubId: string,
  accountId?: string,
  isAI = false,
): boolean {
  const origin = player.youthOrigin
  if (!origin) return false
  if (origin.continuousClubLoyalty === false) return false
  if (isAI) {
    return origin.aiIntake?.clubId === clubId
  }
  if (origin.aiIntake) return false
  if (origin.originClubId && origin.originClubId !== clubId) {
    // 兼容旧单机切联机前先以 'player' 落盘的本队自培青训。
    if (!(origin.originClubId === 'player' && origin.continuousClubLoyalty === true)) return false
  }
  if (accountId && origin.originAccountId && origin.originAccountId !== accountId) return false
  return origin.continuousClubLoyalty === true || origin.originClubId === clubId || !origin.originClubId
}

/** 离队时永久取消连续效忠资格（撤牌未成交不调用此函数）。 */
export function breakYouthLoyalty(player: Pick<Player, 'youthOrigin'>): void {
  if (player.youthOrigin) {
    player.youthOrigin = { ...player.youthOrigin, continuousClubLoyalty: false }
  }
}

/** 存量老档与新晋青训一次性迁移忠臣资格标记；外购 AI 青训与市场自由人不享减免。 */
export function migrateYouthLoyalty(
  game: Pick<GameState, 'roster' | 'market' | 'freeStars' | 'world'>,
  accountId?: string,
): boolean {
  let changed = false
  const ownClubId = game.world?.clubs.find(c => c.id === 'player')?.squadKey ?? 'player'
  for (const player of game.roster ?? []) {
    if (!player.youthOrigin) continue
    if (player.youthOrigin.aiIntake) {
      if (player.youthOrigin.continuousClubLoyalty !== false) {
        player.youthOrigin = { ...player.youthOrigin, continuousClubLoyalty: false }
        changed = true
      }
      continue
    }
    if (player.youthOrigin.continuousClubLoyalty === undefined) {
      player.youthOrigin = {
        ...player.youthOrigin,
        originClubId: ownClubId,
        ...(accountId ? { originAccountId: accountId } : {}),
        continuousClubLoyalty: true,
      }
      changed = true
    } else if (!player.youthOrigin.originClubId && player.youthOrigin.continuousClubLoyalty) {
      player.youthOrigin = {
        ...player.youthOrigin,
        originClubId: ownClubId,
        ...(accountId ? { originAccountId: accountId } : {}),
      }
      changed = true
    }
  }
  for (const listing of game.market?.listings ?? []) {
    const p = listing.player
    if (p?.youthOrigin && !p.youthOrigin.aiIntake && p.youthOrigin.continuousClubLoyalty === undefined) {
      p.youthOrigin = {
        ...p.youthOrigin,
        originClubId: ownClubId,
        ...(accountId ? { originAccountId: accountId } : {}),
        continuousClubLoyalty: true,
      }
      changed = true
    }
  }
  for (const free of game.freeStars ?? []) {
    if (free?.youthOrigin && free.youthOrigin.continuousClubLoyalty !== false) {
      free.youthOrigin = { ...free.youthOrigin, continuousClubLoyalty: false }
      changed = true
    }
  }
  return changed
}

export function createInitialFfpState(seasonIndex: number, repeaterSeasons = 0, promotedGrace = false): FfpState {
  return {
    seasonIndex,
    violationPoints: 0,
    pointsDeducted: 0,
    consecutiveArrearsRounds: 0,
    heavyOverCapRounds: 0,
    graceRoundsUsed: 0,
    graceClosed: false,
    complianceResetsUsed: 0,
    repeaterSeasons,
    maxTierThisSeason: 0,
    ...(promotedGrace ? { promotedGrace: true } : {}),
    history: [],
  }
}

export function ensureFfpState(game: Pick<GameState, 'ffp' | 'season' | 'world'>, seasonIndex = game.world?.seasonIndex ?? game.season.index): FfpState {
  if (!game.ffp || game.ffp.seasonIndex !== seasonIndex) {
    const prevRepeater = game.ffp?.repeaterSeasons ?? 0
    const clubId = game.world?.clubs.find(c => c.id === 'player')?.squadKey ?? 'player'
    const promotedGrace = Boolean(game.world?.promotedToChampionsIds?.includes(clubId))
    game.ffp = createInitialFfpState(seasonIndex, prevRepeater, promotedGrace)
  }
  return game.ffp
}

export type FfpRegistrationContext = {
  clubId?: string
  accountId?: string
  isAI?: boolean
}

export type ResolvedFfpRegistration = {
  /** 成年（21 岁及以上且非本队青训）球员 25 人注册名单（A 名单）。 */
  seniorIds: string[]
  /** 免占 25 人成年名额的 B 名单（本队青训 + U20 20 岁及以下）：免占名额，仍计入 FFP。 */
  exemptIds: string[]
  /** 所有具备正式联赛出场资格且计入 FFP 的球员 ID（A 名单 ∪ B 名单）。 */
  eligibleIds: string[]
  /** 占 25 人成年名额的球员总人数（≤ 25 时全员自动注册）。 */
  seniorCount: number
}

/** 从存档构造 FFP 俱乐部上下文，确保联机/单机一致识别本队青训归属。 */
export function ffpClubContext(
  game: Pick<GameState, 'world'>,
  accountId?: string,
): FfpRegistrationContext {
  return {
    clubId: game.world?.clubs.find(c => c.id === 'player')?.squadKey ?? 'player',
    ...(accountId ? { accountId } : {}),
    isAI: false,
  }
}

/** 判定球员是否作为本队青训 B 名单（在营临时征召 + 本队连续效力自培青训）免占 25 人注册名额。 */
export function isFfpHomegrownExempt(
  player: Pick<Player, 'youthOrigin'>,
  clubId: string,
  accountId?: string,
  isAI = false,
): boolean {
  return (!isAI && isYouthTrainee(player as Player)) || isLoyalHomegrown(player, clubId, accountId, isAI)
}

/** 判定球员是否属于 U20（20 岁及以下）免占 25 人成年注册名额（仍照常计入 FFP 计帽）。 */
export function isFfpU20Exempt(player: Pick<Player, 'age'>): boolean {
  return typeof player.age === 'number' && Number.isFinite(player.age) && player.age <= FFP_U20_EXEMPT_MAX_AGE
}

/** 判定球员是否免占 25 人成年注册名额（本队青训 B 名单或 U20 20 岁及以下）。 */
export function isFfpSlotExempt(
  player: Pick<Player, 'youthOrigin' | 'age'>,
  clubId: string,
  accountId?: string,
  isAI = false,
): boolean {
  return isFfpHomegrownExempt(player, clubId, accountId, isAI) || isFfpU20Exempt(player)
}

/** 拆分并解析 A 名单（至多 25 名成年非青训）与 B 名单（本队青训 + U20 免占名额）。 */
export function resolveFfpRegistration(
  players: readonly Player[],
  explicitIds?: readonly string[],
  lineup?: Pick<Lineup, 'starters' | 'bench'>,
  context?: FfpRegistrationContext,
): ResolvedFfpRegistration {
  const clubId = context?.clubId ?? 'player'
  const accountId = context?.accountId
  const isAI = context?.isAI ?? false
  const list = Array.isArray(players) ? players : []
  const exempt = list.filter(p => isFfpSlotExempt(p, clubId, accountId, isAI))
  const exemptIds = exempt.map(p => p.id)
  const exemptSet = new Set(exemptIds)
  const senior = list.filter(p => !exemptSet.has(p.id))
  const seniorCount = senior.length
  if (seniorCount <= FFP_MAX_REGISTERED) {
    const seniorIds = senior.map(p => p.id)
    return { seniorIds, exemptIds, eligibleIds: [...seniorIds, ...exemptIds], seniorCount }
  }
  const seniorSet = new Set(senior.map(p => p.id))
  const seniorPicked: string[] = []
  const pushSenior = (id: string) => {
    if (seniorSet.has(id) && !seniorPicked.includes(id) && seniorPicked.length < FFP_MAX_REGISTERED) {
      seniorPicked.push(id)
    }
  }
  const hadLegacyExempt = Boolean(explicitIds?.some(id => exemptSet.has(id)))
  if (explicitIds !== undefined) {
    for (const id of explicitIds) pushSenior(id)
  }
  // 首次默认、旧版带青训占格列表迁移、或有效出场总人数不足 18 人时，按阵容与 CA 补齐至多 25 个成年名额。
  const minTotal = Math.min(FFP_MIN_REGISTERED, players.length)
  const needBackfill = explicitIds === undefined
    || hadLegacyExempt
    || (seniorPicked.length + exemptIds.length < minTotal)
  if (needBackfill && seniorPicked.length < FFP_MAX_REGISTERED && lineup) {
    for (const s of lineup.starters) pushSenior(s.playerId)
    for (const b of lineup.bench) pushSenior(b)
  }
  if (needBackfill && seniorPicked.length < FFP_MAX_REGISTERED) {
    const rest = [...senior]
      .filter(p => !seniorPicked.includes(p.id))
      .sort((a, b) => caOf(b.attrs, b.positions.GK > 0) - caOf(a.attrs, a.positions.GK > 0) || a.id.localeCompare(b.id))
    for (const p of rest) pushSenior(p.id)
  }
  return {
    seniorIds: seniorPicked,
    exemptIds,
    eligibleIds: [...seniorPicked, ...exemptIds],
    seniorCount,
  }
}

/** 获取所有具备正式联赛出场资格且计入 FFP 的球员 ID（A 名单 25 人上限 + B 名单本队青训免占名额）。 */
export function resolveRegisteredIds(
  players: readonly Player[],
  explicitIds?: readonly string[],
  lineup?: Pick<Lineup, 'starters' | 'bench'>,
  context?: FfpRegistrationContext,
): string[] {
  return resolveFfpRegistration(players, explicitIds, lineup, context).eligibleIds
}

/** 校验当前节点是否处于 FFP 25 人注册自由调整窗口（开季第 1–6 轮 / 半程冬窗第 19–24 轮 / 欠税应急减帽）。 */
export function registrationAdjustmentWindow(
  game: Pick<GameState, 'season' | 'economy' | 'world'>,
  round = game.season.round,
): { freeWindow: boolean; reason: string } {
  const arrears = game.economy?.ffpTaxArrears ?? 0
  if (arrears > 0) return { freeWindow: true, reason: '财政和解紧急减帽特权开放中' }
  const settled = game.economy?.lastIncomeRound ?? 0
  const r6Played = game.season.fixtures.some(f => f.round === FFP_FREE_REG_MAX_ROUND && f.played)
  if (!r6Played && round <= FFP_FREE_REG_MAX_ROUND) {
    return { freeWindow: true, reason: `开季注册窗口（第 1–${FFP_FREE_REG_MAX_ROUND} 轮自由调整，第 ${FFP_FREE_REG_MAX_ROUND} 轮后锁定）` }
  }
  const rWinterEndPlayed = game.season.fixtures.some(f => f.round === FFP_WINTER_REG_MAX_ROUND && f.played)
  if ((round >= FFP_WINTER_REG_START_ROUND || settled >= FFP_WINTER_REG_START_ROUND) && round <= FFP_WINTER_REG_MAX_ROUND && !rWinterEndPlayed) {
    return { freeWindow: true, reason: `半程冬窗注册窗口（第 ${FFP_WINTER_REG_START_ROUND}–${FFP_WINTER_REG_MAX_ROUND} 轮自由调整，第 ${FFP_WINTER_REG_MAX_ROUND} 轮后锁定）` }
  }
  return { freeWindow: false, reason: `当前注册名单已锁定（仅支持补录空位、第 ${FFP_WINTER_REG_START_ROUND}–${FFP_WINTER_REG_MAX_ROUND} 轮冬窗或长期伤停 ≥4 轮替换）` }
}

/** 更新成年 25 人联赛注册名单（本队青训与 U20 自动免占名额具备资格），校验窗口期、人数与比赛大名单覆盖。 */
export function setFfpRegistration(
  game: GameState,
  nextIds: readonly string[],
  now = Date.now(),
  accountId?: string,
): { ok: boolean; error?: string; registeredIds?: string[] } {
  const season = game.world?.seasonIndex ?? game.season.index
  if (!isFfpActive(season, game.season.tier)) return { ok: false, error: FFP_INACTIVE_MESSAGE }
  const ffp = ensureFfpState(game, season)
  const ctx = ffpClubContext(game, accountId)
  const rosterMap = new Map(game.roster.map(p => [p.id, p]))
  const validNext = [...new Set(nextIds)].filter(id => rosterMap.has(id))
  const exemptIds = game.roster
    .filter(p => isFfpSlotExempt(p, ctx.clubId ?? 'player', ctx.accountId, false))
    .map(p => p.id)
  const exemptSet = new Set(exemptIds)
  const allSeniors = game.roster.filter(p => !exemptSet.has(p.id))
  const cleanSenior = allSeniors.length <= FFP_MAX_REGISTERED
    ? allSeniors.map(p => p.id)
    : validNext.filter(id => !exemptSet.has(id))

  if (allSeniors.length > FFP_MAX_REGISTERED && cleanSenior.length > FFP_MAX_REGISTERED) {
    return { ok: false, error: `成年非免额球员注册人数不能超过 ${FFP_MAX_REGISTERED} 人（本队青训与 U20 不占名额）` }
  }
  const minTotal = Math.min(FFP_MIN_REGISTERED, game.roster.length)
  if (allSeniors.length > FFP_MAX_REGISTERED && cleanSenior.length + exemptIds.length < minTotal) {
    return { ok: false, error: `合计可出场人数需至少为 ${minTotal} 人（成年注册 ${cleanSenior.length} + 青训/U20 免额 ${exemptIds.length}）` }
  }
  const eligibleSet = new Set([...cleanSenior, ...exemptIds])
  const matchIds = [...game.lineup.starters.map(s => s.playerId), ...game.lineup.bench]
  const uncovered = matchIds.filter(id => rosterMap.has(id) && !eligibleSet.has(id))
  if (uncovered.length > 0) {
    return { ok: false, error: '当前联赛 18 人大名单中有未注册的成年球员，请先调整阵型或替补' }
  }

  const prev = resolveFfpRegistration(game.roster, ffp.registeredIds, game.lineup, ctx)
  const { freeWindow } = registrationAdjustmentWindow(game)
  if (!freeWindow && allSeniors.length > FFP_MAX_REGISTERED) {
    const roundMs = (game.season.roundGameDays || 2) * (game.season.gameDayMs || DAY_MS)
    const longTermThreshold = now + roundMs * 4
    const removedHealthy = prev.seniorIds.filter(id => {
      if (eligibleSet.has(id)) return false
      if (!rosterMap.has(id)) return false
      const injuredUntil = game.injuries?.[id] ?? 0
      return !(injuredUntil >= longTermThreshold)
    })
    if (removedHealthy.length > 0) {
      return { ok: false, error: `注册名单当前已锁定，常规轮次仅允许补录空位或替换伤停 ≥4 轮的球员（自由窗口：开季第 1–${FFP_FREE_REG_MAX_ROUND} 轮与第 ${FFP_WINTER_REG_START_ROUND}–${FFP_WINTER_REG_MAX_ROUND} 轮冬窗）` }
    }
  }
  ffp.registeredIds = cleanSenior
  return { ok: true, registeredIds: [...cleanSenior, ...exemptIds] }
}

/** 在正式联赛或正式杯赛（星联/传奇/升级杯）赛果公布后，记录实际登场的球员 CA 作为 4 轮滚动峰值基准（同轮取最高值；不含离线 PvE/友谊赛）。 */
export function recordLeagueMatchCa(
  ffp: FfpState,
  round: number,
  playerStats: MatchRecord['playerStats'] | undefined,
  players: readonly Player[],
  targetSide: 'home' | 'away',
): void {
  if (!playerStats?.length || round < 1) return
  const map = new Map(players.map(p => [p.id, p]))
  const store = (ffp.recentMatchCa ??= {})
  for (const stat of playerStats) {
    if (stat.side !== targetSide || !(stat.minutes > 0)) continue
    const prefix = `${stat.side}:`
    const id = stat.sourceId ?? (stat.playerId?.startsWith(prefix) ? stat.playerId.slice(prefix.length) : stat.playerId)
    const p = id ? map.get(id) : undefined
    if (!p) continue
    const ca = Math.round(caOf(p.attrs, p.positions.GK > 0) * 10) / 10
    const existing = (store[id] ?? []).find(entry => entry.round === round)
    const nextCa = existing ? Math.max(existing.ca, ca) : ca
    const list = (store[id] ?? []).filter(entry => entry.round >= round - (FFP_PEAK_LOOKBACK_ROUNDS - 1) && entry.round !== round)
    list.push({ round, ca: nextCa })
    store[id] = list.slice(-FFP_PEAK_LOOKBACK_ROUNDS)
  }
}

/** 玩家主动提交「FFP 降帽整改」：清零指定（或全部超配）球员的 4 轮 CA 峰值记忆并锁定其升卡 6 轮（每季最多 2 次）。 */
export function executeFfpComplianceReset(
  game: GameState,
  playerIds?: readonly string[],
): { ok: boolean; error?: string; affected?: number } {
  const season = game.world?.seasonIndex ?? game.season.index
  if (!isFfpActive(season, game.season.tier)) return { ok: false, error: FFP_INACTIVE_MESSAGE }
  const ffp = ensureFfpState(game, season)
  if ((ffp.complianceResetsUsed ?? 0) >= FFP_MAX_COMPLIANCE_RESETS) {
    return { ok: false, error: `本赛季降帽整改次数已用完（最多 ${FFP_MAX_COMPLIANCE_RESETS} 次）` }
  }
  const round = ffpPlanningRound(game)
  const targets = playerIds?.length
    ? playerIds.filter(id => game.roster.some(p => p.id === id))
    : game.roster.map(p => p.id)
  if (!targets.length) return { ok: false, error: '没有可整改的球员' }
  ffp.recentMatchCa ??= {}
  ffp.cardCapLocks ??= {}
  let affected = 0
  for (const id of targets) {
    const p = game.roster.find(x => x.id === id)
    if (!p) continue
    const currentCa = caOf(p.attrs, p.positions.GK > 0)
    const hadPeak = (ffp.recentMatchCa[id] ?? []).some(e => e.round >= round - (FFP_PEAK_LOOKBACK_ROUNDS - 1) && e.ca > currentCa + 0.5)
    delete ffp.recentMatchCa[id]
    if (hadPeak || playerIds?.includes(id)) {
      ffp.cardCapLocks[id] = { untilRound: round + FFP_COMPLIANCE_LOCK_ROUNDS, maxCa: currentCa }
      affected++
    }
  }
  if (affected === 0) return { ok: false, error: '当前没有被历史 4 轮峰值抬高的球员，请先为相关球员换穿低 CA 卡后再提交整改' }
  ffp.complianceResetsUsed = (ffp.complianceResetsUsed ?? 0) + 1
  return { ok: true, affected }
}

/** 校验在主动降帽 6 轮升卡锁定期内能否装备高阶卡。 */
export function ffpCardLockError(game: Pick<GameState, 'ffp' | 'season' | 'world'>, playerId: string, card: Pick<PlayerCard, 'attrs' | 'positions'>): string | null {
  const season = game.world?.seasonIndex ?? game.season.index
  if (!isFfpActive(season, game.season.tier) || !game.ffp || game.ffp.seasonIndex !== season) return null
  const lock = game.ffp.cardCapLocks?.[playerId]
  if (!lock) return null
  const round = ffpPlanningRound(game)
  if (round >= lock.untilRound) return null
  const nextCa = caOf(card.attrs, card.positions.GK > 0)
  if (nextCa > lock.maxCa + 1) {
    return `该球员处于 FFP 降帽整改 6 轮升卡锁定期内（至第 ${lock.untilRound} 轮前上限 CA ${Math.round(lock.maxCa)}），暂不可换回高 CA 卡`
  }
  return null
}

/** 单人及全队 FFP 计帽核算（纯粹无副作用，供 UI 预览、赛前锁阵和结算共用）。 */
export function evaluateClubFfp(input: {
  players: readonly Player[]
  tier: TierId
  seasonIndex: number
  round: number
  clubId: string
  accountId?: string
  isAI?: boolean
  ffp?: FfpState
  lineup?: Pick<Lineup, 'starters' | 'bench'>
}): FfpEvaluation {
  const { players, tier, seasonIndex, round, clubId, accountId, isAI = false, ffp, lineup } = input
  const enforced = isFfpActive(seasonIndex, tier)
  const capLimit = FFP_SOFT_CAP[tier] ?? FFP_SOFT_CAP.division2
  const regSplit = resolveFfpRegistration(players, ffp?.registeredIds, lineup, { clubId, accountId, isAI })
  const registeredIds = regSplit.eligibleIds
  const seniorRegisteredIds = regSplit.seniorIds
  const homegrownExemptIds = regSplit.exemptIds
  const regSet = new Set(registeredIds)
  const exemptSet = new Set(homegrownExemptIds)
  const lookbackMinRound = Math.max(1, round - (FFP_PEAK_LOOKBACK_ROUNDS - 1))

  const drafts = players.map(player => {
    const gk = player.positions.GK > 0
    const currentCa = caOf(player.attrs, gk)
    const registered = regSet.has(player.id)
    const homegrownExempt = exemptSet.has(player.id)
    const u20Exempt = isFfpU20Exempt(player)
    const youthTrainee = !isAI && isYouthTrainee(player)
    const peakEntries = (ffp?.recentMatchCa?.[player.id] ?? []).filter(e => e.round >= lookbackMinRound && e.round <= round)
    const rollingPeakCa = peakEntries.reduce((m, e) => Math.max(m, e.ca), currentCa)
    const effectiveCa = Math.max(currentCa, rollingPeakCa)
    const contractWage = player.contract?.wage ?? wageForPlayer(player)
    const caPayrollWage = caPayroll(effectiveCa, player.positions.GK > 0)
    const rawCapHit = contractWage + caPayrollWage
    const loyalHomegrownEligible = !youthTrainee && isLoyalHomegrown(player, clubId, accountId, isAI)
    const lock = ffp?.cardCapLocks?.[player.id]
    return {
      playerId: player.id,
      playerName: player.name,
      registered,
      homegrownExempt,
      u20Exempt,
      youthTrainee,
      currentCa,
      rollingPeakCa,
      effectiveCa,
      contractWage,
      caPayrollWage,
      rawCapHit,
      loyalHomegrownEligible,
      cardLockedUntilRound: lock && lock.untilRound > round ? lock.untilRound : undefined,
    }
  })

  // 合资格名单中至多 4 名正式提拔忠臣青训享 50% 减免（按绝对减免额降序自动选取最优前 4 名）。
  const eligibleReg = drafts
    .filter(d => d.registered && d.loyalHomegrownEligible)
    .sort((a, b) => b.rawCapHit - a.rawCapHit || a.playerId.localeCompare(b.playerId))
  const discountIds = new Set(eligibleReg.slice(0, FFP_MAX_LOYAL_YOUTH_DISCOUNTS).map(d => d.playerId))

  const breakdowns: FfpPlayerBreakdown[] = drafts.map(d => {
    const discounted = d.registered && discountIds.has(d.playerId)
    const capHit = !d.registered ? 0 : discounted ? Math.round(d.rawCapHit * 0.5) : d.rawCapHit
    return {
      ...d,
      homegrownLoyaltyDiscount: discounted,
      capHit,
    }
  })

  const totalCapHit = breakdowns.reduce((sum, item) => sum + item.capHit, 0)
  const ratio = capLimit > 0 ? totalCapHit / capLimit : 0

  if (!enforced) {
    return {
      seasonIndex,
      tier,
      enforced,
      capLimit,
      registeredIds,
      seniorRegisteredIds,
      homegrownExemptIds,
      totalCapHit,
      ratio,
      tierLevel: 0,
      baseLuxuryTax: 0,
      luxuryTax: 0,
      revCutRate: 0,
      violationPointsAdded: 0,
      repeaterMultiplier: 1,
      transferBanned: false,
      loyalDiscountCount: discountIds.size,
      players: breakdowns,
    }
  }

  // 升班马首季前 10 轮享 <=115% 免税宽容线
  const promotedGraceActive = tier === 'champions' && Boolean(ffp?.promotedGrace) && round <= 10 && ratio <= 1.15
  if (promotedGraceActive) {
    return {
      seasonIndex,
      tier,
      enforced,
      capLimit,
      registeredIds,
      seniorRegisteredIds,
      homegrownExemptIds,
      totalCapHit,
      ratio,
      tierLevel: 0,
      baseLuxuryTax: 0,
      luxuryTax: 0,
      revCutRate: 0,
      violationPointsAdded: 0,
      repeaterMultiplier: 1,
      transferBanned: false,
      loyalDiscountCount: discountIds.size,
      players: breakdowns,
    }
  }

  if (tier === 'division2') {
    const d2Cap = FFP_SOFT_CAP.division2
    const d2T1 = Math.round(d2Cap * 1.3)
    const d2T2 = Math.round(d2Cap * 1.7)
    let baseTax = 0
    let cut = 0
    let level: FfpTierLevel = 0
    if (totalCapHit > d2Cap) {
      const b1 = Math.min(totalCapHit, d2T1) - d2Cap
      baseTax += b1 * 0.4
      level = 1
      cut = 0.05
    }
    if (totalCapHit > d2T1) {
      const b2 = Math.min(totalCapHit, d2T2) - d2T1
      baseTax += b2 * 0.8
      level = 2
      cut = 0.15
    }
    if (totalCapHit > d2T2) {
      const b3 = totalCapHit - d2T2
      baseTax += b3 * 1.5
      level = 3
      cut = 0.30
    }
    const baseLuxuryTax = Math.round(baseTax)
    const { taxMultiplier: rep, extraRevCut } = ffpRepeaterCurve(tier, ffp?.repeaterSeasons ?? 0)
    const luxuryTax = level >= 1 ? Math.round(baseLuxuryTax * rep) : 0
    const revCutRate = level >= 1 ? Math.min(0.90, Math.round((cut + extraRevCut) * 100) / 100) : 0
    return {
      seasonIndex,
      tier,
      enforced,
      capLimit,
      registeredIds,
      seniorRegisteredIds,
      homegrownExemptIds,
      totalCapHit,
      ratio,
      tierLevel: level,
      baseLuxuryTax,
      luxuryTax,
      revCutRate,
      violationPointsAdded: 0,
      repeaterMultiplier: rep,
      transferBanned: false,
      loyalDiscountCount: discountIds.size,
      players: breakdowns,
    }
  }

  if (tier === 'division1') {
    const d1Cap = FFP_SOFT_CAP.division1
    const d1T1 = Math.round(d1Cap * 1.3)
    const d1T2 = Math.round(d1Cap * 1.7)
    let baseTax = 0
    let cut = 0
    let level: FfpTierLevel = 0
    if (totalCapHit > d1Cap) {
      const b1 = Math.min(totalCapHit, d1T1) - d1Cap
      baseTax += b1 * 0.6
      level = 1
      cut = 0.10
    }
    if (totalCapHit > d1T1) {
      const b2 = Math.min(totalCapHit, d1T2) - d1T1
      baseTax += b2 * 1.2
      level = 2
      cut = 0.25
    }
    if (totalCapHit > d1T2) {
      const b3 = totalCapHit - d1T2
      baseTax += b3 * 2.0
      level = 3
      cut = 0.40
    }
    const baseLuxuryTax = Math.round(baseTax)
    const { taxMultiplier: rep, extraRevCut } = ffpRepeaterCurve(tier, ffp?.repeaterSeasons ?? 0)
    const luxuryTax = level >= 1 ? Math.round(baseLuxuryTax * rep) : 0
    const revCutRate = level >= 1 ? Math.min(0.90, Math.round((cut + extraRevCut) * 100) / 100) : 0
    return {
      seasonIndex,
      tier,
      enforced,
      capLimit,
      registeredIds,
      seniorRegisteredIds,
      homegrownExemptIds,
      totalCapHit,
      ratio,
      tierLevel: level,
      baseLuxuryTax,
      luxuryTax,
      revCutRate,
      violationPointsAdded: 0,
      repeaterMultiplier: rep,
      transferBanned: false,
      loyalDiscountCount: discountIds.size,
      players: breakdowns,
    }
  }

  // 冠军联赛五档累进税表（起征线 750,000；2 档扩展至 1,650,000、3 档扩展至 2,400,000 以支持不降白替补的 1700–1800 冲冠阵容）
  let baseTax = 0
  let cut = 0
  let level: FfpTierLevel = 0
  let vPts = 0
  if (totalCapHit > FFP_SOFT_CAP.champions) {
    baseTax += (Math.min(totalCapHit, FFP_CHAMPIONS_TIER1_MAX) - FFP_SOFT_CAP.champions) * 1.0
    level = 1
    cut = 0.15
  }
  if (totalCapHit > FFP_CHAMPIONS_TIER1_MAX) {
    baseTax += (Math.min(totalCapHit, FFP_CHAMPIONS_TIER2_MAX) - FFP_CHAMPIONS_TIER1_MAX) * 2.0
    level = 2
    cut = 0.35
  }
  if (totalCapHit > FFP_CHAMPIONS_TIER2_MAX) {
    baseTax += (Math.min(totalCapHit, FFP_CHAMPIONS_TIER3_MAX) - FFP_CHAMPIONS_TIER2_MAX) * 3.5
    level = 3
    cut = 0.60
    vPts = 1
  }
  if (totalCapHit > FFP_CHAMPIONS_TIER3_MAX) {
    baseTax += (totalCapHit - FFP_CHAMPIONS_TIER3_MAX) * 5.0
    level = 4
    cut = 0.85
    vPts = 2
  }
  const baseLuxuryTax = Math.round(baseTax)
  const { taxMultiplier: rep, extraRevCut } = ffpRepeaterCurve(tier, ffp?.repeaterSeasons ?? 0)
  const luxuryTax = level >= 1 ? Math.round(baseLuxuryTax * rep) : 0
  const revCutRate = level >= 1 ? Math.min(0.90, Math.round((cut + extraRevCut) * 100) / 100) : 0
  const inS5HalfPeriod = seasonIndex === FFP_START_SEASON && round <= 10
  const transferBanned = enforced && !inS5HalfPeriod && level === 4

  return {
    seasonIndex,
    tier,
    enforced,
    capLimit,
    registeredIds,
    seniorRegisteredIds,
    homegrownExemptIds,
    totalCapHit,
    ratio,
    tierLevel: level,
    baseLuxuryTax,
    luxuryTax,
    revCutRate,
    violationPointsAdded: vPts,
    repeaterMultiplier: rep,
    transferBanned,
    loyalDiscountCount: discountIds.size,
    players: breakdowns,
  }
}

/** 判定本轮是否处于新政软着陆过渡系数与首次越线 2 轮预警宽限。 */
export function resolveRoundFfpModifiers(
  evaluation: FfpEvaluation,
  ffp: FfpState,
  round: number,
  mutateGrace = false,
): { taxFactor: number; graceUsed: boolean; allowDeductions: boolean } {
  if (!evaluation.enforced) {
    return { taxFactor: 0, graceUsed: false, allowDeductions: false }
  }
  let baseFactor = 1
  let allowDeductions = evaluation.tier === 'champions'
  if (evaluation.seasonIndex === FFP_START_SEASON) {
    if (round <= 4) {
      baseFactor = 0
      allowDeductions = false
    } else if (round <= 10) {
      baseFactor = 0.5
    }
  }
  if (baseFactor === 0) {
    return { taxFactor: 0, graceUsed: false, allowDeductions: false }
  }

  // 每季首次从 0 档进入 1–2 档超帽的前 2 轮免征税与收入扣缴；一旦回到 0 档或耗尽，同季关闭
  let graceUsed = false
  if (!ffp.graceClosed && ffp.graceRoundsUsed < FFP_GRACE_ROUNDS && (evaluation.tierLevel === 1 || evaluation.tierLevel === 2)) {
    graceUsed = true
    if (mutateGrace) {
      ffp.graceRoundsUsed++
      if (ffp.graceRoundsUsed >= FFP_GRACE_ROUNDS) ffp.graceClosed = true
    }
  } else if (mutateGrace) {
    if (evaluation.tierLevel === 0 && ffp.graceRoundsUsed > 0) ffp.graceClosed = true
    if (evaluation.tierLevel >= 3 && !ffp.graceClosed) ffp.graceClosed = true
  }

  return {
    taxFactor: graceUsed ? 0 : baseFactor,
    graceUsed,
    allowDeductions: graceUsed ? false : allowDeductions,
  }
}

export function previewGameFfp(
  game: Pick<GameState, 'roster' | 'lineup' | 'season' | 'world' | 'ffp'>,
  accountId?: string,
  clubId = ffpClubContext(game).clubId ?? 'player',
  registeredIds?: string[],
) {
  const seasonIndex = game.world?.seasonIndex ?? game.season.index
  const round = ffpPlanningRound(game)
  const state = game.ffp?.seasonIndex === seasonIndex
    ? game.ffp
    : createInitialFfpState(seasonIndex, 0, game.world?.promotedToChampionsIds?.includes(clubId))
  const evaluation = evaluateClubFfp({
    players: game.roster,
    tier: game.season.tier ?? 'division2',
    seasonIndex,
    round,
    clubId,
    accountId,
    lineup: game.lineup,
    ffp: registeredIds ? { ...state, registeredIds } : state,
  })
  const { taxFactor, graceUsed, allowDeductions } = resolveRoundFfpModifiers(evaluation, state, round)
  const settled = game.season.finished || state.history.some(entry => entry.round === round)
  return {
    ...evaluation,
    forecast: !evaluation.enforced || settled ? null : {
      round,
      taxFactor,
      graceUsed,
      luxuryTax: Math.round(evaluation.luxuryTax * taxFactor),
      revCutRate: evaluation.revCutRate * taxFactor,
      violationPointsAdded: allowDeductions ? evaluation.violationPointsAdded : 0,
    },
  }
}

export type FfpTierImpactSummary = {
  tierLabel: string
  tierTone: 'good' | 'info' | 'warn' | 'bad'
  penaltyLabel: string
  penaltyTone: 'good' | 'info' | 'warn' | 'bad'
  summary: string
}

/** 将某次 FFP 评估结果转成面向玩家的档位与具体影响说明（税额、收入预扣、违规点/扣分、引援限制）。 */
export function describeFfpTierImpact(
  evaluation: Pick<FfpEvaluation, 'tierLevel' | 'luxuryTax' | 'revCutRate' | 'violationPointsAdded' | 'transferBanned'>,
): FfpTierImpactSummary {
  const cutPct = Number((evaluation.revCutRate * 100).toFixed(1))
  const taxText = evaluation.luxuryTax.toLocaleString()
  if (evaluation.tierLevel === 0) {
    return {
      tierLabel: '0 档合规',
      tierTone: 'good',
      penaltyLabel: '无扣分 · 引援不受限',
      penaltyTone: 'good',
      summary: '处于 0 档合规线内：不缴奢侈税、无收入预扣、不记违规点，引援不受限。',
    }
  }
  const tierLabel = `${evaluation.tierLevel} 档超帽`
  const tierTone: 'info' | 'warn' | 'bad' = evaluation.tierLevel === 1 ? 'info' : evaluation.tierLevel === 2 ? 'warn' : 'bad'
  const parts = [`常规每轮奢侈税 ${taxText}`, `收入预扣 ${cutPct}%`]
  let penaltyLabel = '无扣分 · 引援不受限'
  let penaltyTone: 'good' | 'info' | 'warn' | 'bad' = 'info'
  if (evaluation.violationPointsAdded > 0 && evaluation.transferBanned) {
    penaltyLabel = `每轮 +${evaluation.violationPointsAdded} 违规点 · 4 档引援受限`
    penaltyTone = 'bad'
    parts.push(`每轮记 +${evaluation.violationPointsAdded} 违规点（累计每满 3 点扣 1 联赛积分，单季最多扣 6 分）`)
    parts.push('触发 4 档引援受限（仅支持净降帽互换、卖人回血 75% 或底薪特例）')
  } else if (evaluation.violationPointsAdded > 0) {
    penaltyLabel = `每轮 +${evaluation.violationPointsAdded} 违规点（满3点扣1分）`
    penaltyTone = 'bad'
    parts.push(`每轮记 +${evaluation.violationPointsAdded} 违规点（累计每满 3 点扣 1 联赛积分，单季最多扣 6 分）`)
    parts.push('引援不受限')
  } else if (evaluation.transferBanned) {
    penaltyLabel = '4 档引援受限'
    penaltyTone = 'bad'
    parts.push('触发 4 档引援受限')
  } else {
    parts.push('不记违规点、不扣分，引援不受限')
  }
  return {
    tierLabel,
    tierTone,
    penaltyLabel,
    penaltyTone,
    summary: `处于 ${tierLabel}：${parts.join('，')}。`,
  }
}

/**
 * 试算「全员装备仓库最高 CA 卡」时的最强阵容 FFP 档位与影响（纯只读预估，不修改存档或球员卡）。
 */
export function previewStrongestSquadFfp(
  game: Pick<GameState, 'roster' | 'lineup' | 'season' | 'world' | 'ffp' | 'cards'>,
  accountId?: string,
  clubId = ffpClubContext(game).clubId ?? 'player',
  registeredIds?: string[],
) {
  const bestCardByPlayer = new Map<string, { ca: number; attrs: Player['attrs'] }>()
  for (const card of game.cards ?? []) {
    const player = game.roster.find(p => p.id === card.playerId)
    if (!player) continue
    const gk = player.positions.GK > 0
    const ca = caOf(card.attrs, gk)
    const prev = bestCardByPlayer.get(card.playerId)
    if (!prev || ca > prev.ca) {
      bestCardByPlayer.set(card.playerId, { ca, attrs: card.attrs })
    }
  }
  let upgradedPlayers = 0
  const strongestRoster = game.roster.map((player) => {
    const best = bestCardByPlayer.get(player.id)
    if (!best) return player
    const curCa = caOf(player.attrs, player.positions.GK > 0)
    if (best.ca <= curCa + 0.5) return player
    upgradedPlayers++
    return { ...player, attrs: { ...best.attrs } }
  })
  const preview = previewGameFfp(
    { ...game, roster: strongestRoster },
    accountId,
    clubId,
    registeredIds,
  )
  const upgradedRegisteredPlayers = preview.players.filter((row) => {
    if (!row.registered) return false
    const best = bestCardByPlayer.get(row.playerId)
    const cur = game.roster.find(p => p.id === row.playerId)
    if (!best || !cur) return false
    return best.ca > caOf(cur.attrs, cur.positions.GK > 0) + 0.5
  }).length
  const impact = describeFfpTierImpact(preview)
  return {
    ...preview,
    upgradedPlayers,
    upgradedRegisteredPlayers,
    impact,
  }
}

export type FfpOverviewAlert = {
  severity: 'bad' | 'warn'
  inOpeningWindow: boolean
  roundsUntilLock: number
  unregisteredInLineup: string[]
  underMinRegistered: boolean
  seniorCount: number
  seniorRegisteredCount: number
  exemptCount: number
  unregisteredSeniorCount: number
  tierLevel: number
  totalCapHit: number
  capLimit: number
  overCapAmount: number
  ratioPct: number
  forecastLuxuryTax: number
  taxArrears: number
  title: string
  detail: string
  inboxTitle: string
  inboxDetail: string
}

/**
 * 计算总览页 FFP 注册与薪资帽提示状态：
 * - 第 1–6 轮开季注册窗口内：只要存在大名单含未注册成年球员、注册人数不足、成年非免额 > 25 人（存在未注册球员）、超帽或欠税，就持续提示直到第 6 轮结束后锁定；
 * - 第 6 轮锁定后：仅在存在大名单含未注册成年球员、人数不足、超帽或欠税时继续提示。
 */
export function ffpOverviewAlert(
  game: Pick<GameState, 'roster' | 'lineup' | 'season' | 'world' | 'ffp' | 'economy'>,
  accountId?: string,
): FfpOverviewAlert | null {
  const seasonIndex = game.world?.seasonIndex ?? game.season.index
  if (!isFfpActive(seasonIndex, game.season.tier) || game.season.finished) return null
  const ctx = ffpClubContext(game, accountId)
  const evalRes = previewGameFfp(game, accountId, ctx.clubId ?? 'player')
  const regSplit = resolveFfpRegistration(game.roster, game.ffp?.registeredIds, game.lineup, ctx)
  const eligibleSet = new Set(regSplit.eligibleIds)
  const rosterMap = new Map(game.roster.map(p => [p.id, p]))
  const matchIds = [...game.lineup.starters.map(s => s.playerId), ...game.lineup.bench]
  const unregisteredInLineup = [...new Set(matchIds.filter(id => rosterMap.has(id) && !eligibleSet.has(id)))]
    .map(id => rosterMap.get(id)!.name)
  const unregisteredSeniorCount = Math.max(0, regSplit.seniorCount - regSplit.seniorIds.length)
  const minTotal = Math.min(FFP_MIN_REGISTERED, game.roster.length)
  const underMinRegistered = regSplit.seniorCount > FFP_MAX_REGISTERED && regSplit.eligibleIds.length < minTotal
  const r6Played = game.season.fixtures.some(f => f.round === FFP_FREE_REG_MAX_ROUND && f.played)
  const inOpeningWindow = !r6Played && game.season.round <= FFP_FREE_REG_MAX_ROUND
  const rWinterEndPlayed = game.season.fixtures.some(f => f.round === FFP_WINTER_REG_MAX_ROUND && f.played)
  const settled = game.economy?.lastIncomeRound ?? 0
  const inWinterWindow = !inOpeningWindow && !rWinterEndPlayed
    && (game.season.round >= FFP_WINTER_REG_START_ROUND || settled >= FFP_WINTER_REG_START_ROUND)
    && game.season.round <= FFP_WINTER_REG_MAX_ROUND
  const inFreeRegWindow = inOpeningWindow || inWinterWindow
  const lockRound = inOpeningWindow ? FFP_FREE_REG_MAX_ROUND : inWinterWindow ? FFP_WINTER_REG_MAX_ROUND : 0
  const roundsUntilLock = inFreeRegWindow ? Math.max(1, lockRound - game.season.round + 1) : 0
  const taxArrears = game.economy?.ffpTaxArrears ?? 0
  const tierLevel = evalRes.tierLevel
  const overCapAmount = Math.max(0, evalRes.totalCapHit - evalRes.capLimit)
  const ratioPct = Math.round(evalRes.ratio * 100)
  const forecastLuxuryTax = evalRes.forecast?.luxuryTax ?? evalRes.luxuryTax

  const hasLineupIssue = unregisteredInLineup.length > 0
  const hasMinIssue = underMinRegistered
  const hasArrears = taxArrears > 0
  const hasOverCap = tierLevel >= 1
  const hasWindowUnregistered = inFreeRegWindow && unregisteredSeniorCount > 0

  if (!hasLineupIssue && !hasMinIssue && !hasArrears && !hasOverCap && !hasWindowUnregistered) {
    return null
  }

  const severity: 'bad' | 'warn' = (hasLineupIssue || hasMinIssue || hasArrears || tierLevel >= 2) ? 'bad' : 'warn'
  const lockSuffix = inFreeRegWindow ? ` · 第 ${lockRound} 轮结束后锁定` : ''
  const lockRemainText = `第 ${lockRound} 轮结束前（还剩 ${roundsUntilLock} 轮）可自由调整`
  const winterRangeLabel = `第 ${FFP_WINTER_REG_START_ROUND}–${FFP_WINTER_REG_MAX_ROUND} 轮冬窗`

  let title = ''
  let detail = ''
  let inboxTitle = ''
  let inboxDetail = ''

  if (hasLineupIssue) {
    const names = `${unregisteredInLineup.slice(0, 3).join('、')}${unregisteredInLineup.length > 3 ? ` 等 ${unregisteredInLineup.length} 人` : ''}`
    title = `FFP 注册异常 · 比赛名单含 ${unregisteredInLineup.length} 名未注册成年球员${lockSuffix}`
    const extra: string[] = [`${names} 未进入 25 人成年注册名单，无法出战联赛`]
    if (hasOverCap) extra.push(`同时 FFP ${tierLevel} 档超帽（${ratioPct}%，超 ${overCapAmount.toLocaleString()}）`)
    if (hasArrears) extra.push(`FFP 欠税 ${taxArrears.toLocaleString()}`)
    extra.push(inFreeRegWindow ? `${lockRemainText}注册名单或换下该球员` : `请调整比赛名单，或通过空位/${winterRangeLabel}补录`)
    detail = extra.join('；')
    inboxTitle = `比赛名单含 ${unregisteredInLineup.length} 名未注册球员`
    inboxDetail = `${names} 无法出战联赛，${inFreeRegWindow ? `第 ${lockRound} 轮前可调注册` : '请调整阵容或补录'}`
  } else if (hasMinIssue) {
    title = `FFP 注册人数不足 · 可出场仅 ${regSplit.eligibleIds.length} / ${minTotal} 人${lockSuffix}`
    detail = `当前成年注册 ${regSplit.seniorIds.length}/${FFP_MAX_REGISTERED} + 青训/U20 免额 ${regSplit.exemptIds.length} 人，请至少补足至 ${minTotal} 人。`
    inboxTitle = `FFP 注册人数不足（${regSplit.eligibleIds.length}/${minTotal}）`
    inboxDetail = `请前往 FFP 薪资帽页补足注册名单`
  } else if (hasArrears) {
    title = `FFP 欠税 ${taxArrears.toLocaleString()} 待清偿${hasOverCap ? ` · 当前 ${tierLevel} 档超帽（${ratioPct}%）` : ''}`
    detail = `已临时开放紧急减帽注册权限；请尽快压帽或筹资还清欠税，避免触发后续处罚。`
    inboxTitle = `FFP 欠税 ${taxArrears.toLocaleString()}`
    inboxDetail = hasOverCap ? `当前 ${tierLevel} 档超帽，已开放紧急减帽调整权限` : '请尽快补足余额清偿 FFP 欠税'
  } else if (hasOverCap) {
    title = `FFP 薪资帽超标 · ${tierLevel} 档（${ratioPct}%，超 ${overCapAmount.toLocaleString()}）${lockSuffix}`
    const extra: string[] = [
      `计帽 ${evalRes.totalCapHit.toLocaleString()} / ${evalRes.capLimit.toLocaleString()}${forecastLuxuryTax > 0 ? `，预估本轮奢侈税 ${forecastLuxuryTax.toLocaleString()}` : ''}`,
    ]
    if (unregisteredSeniorCount > 0) {
      extra.push(`成年非免额 ${regSplit.seniorCount} 人（已注 ${regSplit.seniorIds.length}/${FFP_MAX_REGISTERED}，${unregisteredSeniorCount} 人未注册）`)
    }
    extra.push(inFreeRegWindow ? `${lockRemainText}注册名单、降配角色卡或出售球员减帽` : `可降配角色卡、出售高薪球员或在${winterRangeLabel}调整注册减帽`)
    detail = extra.join('；')
    inboxTitle = `FFP ${tierLevel} 档超帽（${ratioPct}%）`
    inboxDetail = `超帽 ${overCapAmount.toLocaleString()}${forecastLuxuryTax > 0 ? ` · 预估税 ${forecastLuxuryTax.toLocaleString()}/轮` : ''}${inFreeRegWindow ? ` · 第 ${lockRound} 轮前可调注册` : ''}`
  } else {
    const windowTitle = inWinterWindow ? '冬窗' : `第 ${seasonIndex} 赛季`
    title = `${windowTitle} FFP 25 人注册待确认 · 有 ${unregisteredSeniorCount} 名成年球员未注册（第 ${lockRound} 轮结束后锁定）`
    detail = `队内成年非免额共 ${regSplit.seniorCount} 人（已注 ${regSplit.seniorIds.length}/${FFP_MAX_REGISTERED}，青训/U20 免额 ${regSplit.exemptIds.length} 人），未注册成年球员无法出战联赛；${lockRemainText}，请尽快核对。`
    inboxTitle = `FFP 注册待确认（${unregisteredSeniorCount} 名成年球员未注册）`
    inboxDetail = `成年 ${regSplit.seniorIds.length}/${FFP_MAX_REGISTERED} · 第 ${lockRound} 轮结束后锁定（剩 ${roundsUntilLock} 轮）`
  }

  return {
    severity,
    inOpeningWindow,
    roundsUntilLock,
    unregisteredInLineup,
    underMinRegistered,
    seniorCount: regSplit.seniorCount,
    seniorRegisteredCount: regSplit.seniorIds.length,
    exemptCount: regSplit.exemptIds.length,
    unregisteredSeniorCount,
    tierLevel,
    totalCapHit: evalRes.totalCapHit,
    capLimit: evalRes.capLimit,
    overCapAmount,
    ratioPct,
    forecastLuxuryTax,
    taxArrears,
    title,
    detail,
    inboxTitle,
    inboxDetail,
  }
}

export type FfpTransferContext = {
  /** 拟签入/租入的球员。 */
  incoming?: Pick<Player, 'id' | 'attrs' | 'baseAttrs' | 'positions' | 'basePositions' | 'contract' | 'youthOrigin' | 'age'>
  /** 拟议周薪（如第 2 阶段个人条款填报周薪或续约谈判薪资）。 */
  incomingWage?: number
  /** 租借承担周薪比例（默认 1）。 */
  wageShare?: number
  /** 阶段 1 球员互换中拟送出的本队球员 ID。 */
  outgoingPlayerIds?: readonly string[]
}

export type FfpTransferExemptionResult =
  | { allowed: true; mode: 'none' | 'swap' | 'recycled' | 'min-exception'; incomingCap: number; outCap: number }
  | { allowed: false; incomingCap: number; outCap: number }

export function incomingTransferCapHit(
  incoming: Pick<Player, 'attrs' | 'baseAttrs' | 'positions' | 'basePositions' | 'contract'>,
  incomingWage?: number,
  wageShare = 1,
): number {
  const gk = (incoming.basePositions ?? incoming.positions).GK > 0
  const baseCa = caOf(incoming.baseAttrs ?? incoming.attrs, gk)
  const baseWage = incomingWage !== undefined && Number.isFinite(incomingWage) && incomingWage > 0
    ? Math.round(incomingWage)
    : (incoming.contract?.wage ?? wageForPlayer(incoming as Player))
  return Math.max(0, Math.round(baseWage * wageShare)) + caPayroll(baseCa, gk)
}

/** 计算拟引援在 FFP 受限期（欠税 / 4 档熔断）下是否触发净降帽互换、卖人回血额度或底薪特例豁免。 */
export function evaluateFfpTransferExemption(
  game: Pick<GameState, 'roster' | 'lineup' | 'economy' | 'ffp' | 'season' | 'world'>,
  ctx?: FfpTransferContext,
): FfpTransferExemptionResult {
  if (!ctx?.incoming) return { allowed: false, incomingCap: 0, outCap: 0 }
  const seasonIndex = game.world?.seasonIndex ?? game.season?.index ?? 1
  const tier = game.season?.tier ?? 'division2'
  const round = ffpPlanningRound(game)
  const clubId = game.world?.clubs.find(c => c.id === 'player')?.squadKey ?? 'player'
  const evalNow = evaluateClubFfp({
    players: game.roster,
    tier,
    seasonIndex,
    round,
    clubId,
    ffp: game.ffp,
    lineup: game.lineup,
  })
  const wageShare = ctx.wageShare ?? 1
  const rawWage = ctx.incomingWage !== undefined && Number.isFinite(ctx.incomingWage) && ctx.incomingWage > 0
    ? Math.round(ctx.incomingWage)
    : (ctx.incoming.contract?.wage ?? wageForPlayer(ctx.incoming as Player))
  const effectiveWage = Math.round(rawWage * wageShare)
  const incomingCap = incomingTransferCapHit(ctx.incoming, rawWage, wageShare)

  // 1) 球员互换净降帽 / 等额置换直通
  let outCap = 0
  if (ctx.outgoingPlayerIds?.length) {
    const byId = new Map(evalNow.players.map(item => [item.playerId, item.capHit]))
    for (const id of ctx.outgoingPlayerIds) outCap += byId.get(id) ?? 0
    if (incomingCap <= outCap) {
      return { allowed: true, mode: 'swap', incomingCap, outCap }
    }
  }

  // 2) 卖人回血计帽额度池（差额也允许先按互换抵扣一部分，再用回血额度补齐）
  const neededAfterSwap = Math.max(0, incomingCap - outCap)
  const ffp = game.ffp?.seasonIndex === seasonIndex ? game.ffp : undefined
  const recycled = Math.max(0, ffp?.recycledTransferCap ?? 0)
  if (recycled >= neededAfterSwap && neededAfterSwap > 0) {
    return { allowed: true, mode: 'recycled', incomingCap: neededAfterSwap, outCap }
  }

  // 3) 底薪替补 / 小妖特例（防 4 档/欠税俱乐部连廉价替补都签不进）
  const minUsed = ffp?.minExceptionUsed ?? 0
  if (
    (game.roster.length < FFP_MAX_REGISTERED || game.roster.length < 22)
    && effectiveWage <= FFP_MIN_EXCEPTION_WAGE
    && incomingCap <= FFP_MIN_EXCEPTION_CAP
    && (minUsed < FFP_MIN_EXCEPTION_MAX_PER_SEASON || game.roster.length < 22)
  ) {
    return { allowed: true, mode: 'min-exception', incomingCap, outCap }
  }

  return { allowed: false, incomingCap, outCap }
}

/** 玩家永久卖人/离队时记录 75% FFP 回血计帽额度（供受限期先卖后买使用）。 */
export function creditFfpRecycledCap(
  game: Pick<GameState, 'roster' | 'lineup' | 'ffp' | 'season' | 'world'>,
  leavingPlayer: Player,
): number {
  const seasonIndex = game.world?.seasonIndex ?? game.season?.index ?? 1
  const tier = game.season?.tier ?? 'division2'
  if (!isFfpActive(seasonIndex, tier)) return 0
  const round = ffpPlanningRound(game)
  const clubId = game.world?.clubs.find(c => c.id === 'player')?.squadKey ?? 'player'
  const rosterForEval = game.roster.some(p => p.id === leavingPlayer.id)
    ? game.roster
    : [...game.roster, leavingPlayer]
  const evalNow = evaluateClubFfp({
    players: rosterForEval,
    tier,
    seasonIndex,
    round,
    clubId,
    ffp: game.ffp,
    lineup: game.lineup,
  })
  const hit = evalNow.players.find(item => item.playerId === leavingPlayer.id)?.capHit ?? 0
  const credit = Math.round(hit * FFP_RECYCLED_CAP_RATE)
  if (credit <= 0) return 0
  const ffp = ensureFfpState(game, seasonIndex)
  ffp.recycledTransferCap = (ffp.recycledTransferCap ?? 0) + credit
  return credit
}

/** 玩家在 FFP 受限期通过豁免条款完成引援时，扣除已消耗的回血额度或特例次数。 */
export function consumeFfpTransferExemption(
  game: Pick<GameState, 'roster' | 'lineup' | 'economy' | 'ffp' | 'season' | 'world'>,
  ctx: FfpTransferContext,
): void {
  const seasonIndex = game.world?.seasonIndex ?? game.season?.index ?? 1
  const tier = game.season?.tier ?? 'division2'
  if (!isFfpActive(seasonIndex, tier)) return
  const arrears = game.economy?.ffpTaxArrears ?? 0
  const round = ffpPlanningRound(game)
  const clubId = game.world?.clubs.find(c => c.id === 'player')?.squadKey ?? 'player'
  const evalNow = evaluateClubFfp({
    players: game.roster,
    tier,
    seasonIndex,
    round,
    clubId,
    ffp: game.ffp,
    lineup: game.lineup,
  })
  if (arrears <= 0 && !evalNow.transferBanned) return
  const res = evaluateFfpTransferExemption(game, ctx)
  if (!res.allowed) return
  const ffp = ensureFfpState(game, seasonIndex)
  if (res.mode === 'recycled') {
    ffp.recycledTransferCap = Math.max(0, (ffp.recycledTransferCap ?? 0) - res.incomingCap)
  } else if (res.mode === 'min-exception') {
    ffp.minExceptionUsed = (ffp.minExceptionUsed ?? 0) + 1
  }
}

/** 玩家/AI 俱乐部当前是否因 FFP 4 档熔断或存在欠税/转会欠债而被限制引援（支持净降帽互换、卖人回血与底薪特例豁免）。 */
export function ffpTransferRestrictionError(
  game: Pick<GameState, 'roster' | 'lineup' | 'economy' | 'ffp' | 'season' | 'world'>,
  ctx?: FfpTransferContext,
): string | null {
  if ((game.economy?.transferDebtArrears ?? 0) > 0) {
    return `存在转会分期欠款 ${(game.economy!.transferDebtArrears!).toLocaleString()}，还清前仅可卖人或解约（可在首页或转会中心顶部一键还清）`
  }
  const arrears = game.economy?.ffpTaxArrears ?? 0
  const seasonIndex = game.world?.seasonIndex ?? game.season?.index ?? 1
  const tier = game.season?.tier ?? 'division2'
  const evalNow = seasonIndex >= FFP_START_SEASON && tier === 'champions'
    ? evaluateClubFfp({
        players: game.roster,
        tier,
        seasonIndex,
        round: ffpPlanningRound(game),
        clubId: game.world?.clubs.find(c => c.id === 'player')?.squadKey ?? 'player',
        ffp: game.ffp,
        lineup: game.lineup,
      })
    : null
  const restricted = arrears > 0 || Boolean(evalNow?.transferBanned)
  if (!restricted) return null

  if (ctx?.incoming) {
    const exemption = evaluateFfpTransferExemption(game, ctx)
    if (exemption.allowed) return null
    const recycled = game.ffp?.seasonIndex === seasonIndex ? Math.max(0, game.ffp.recycledTransferCap ?? 0) : 0
    const prefix = arrears > 0
      ? `处于 FFP 财政和解欠税状态（欠税 ${arrears.toLocaleString()}）`
      : `触发 FFP 4 档严重违规限制（计帽 ${evalNow!.totalCapHit.toLocaleString()} > ${FFP_CHAMPIONS_TIER3_MAX.toLocaleString()}）`
    return `${prefix}：新援占帽 ${exemption.incomingCap.toLocaleString()}，超过可用卖人回血额度 ${recycled.toLocaleString()}（可用高帽球员互换、先卖高薪释放额度，或使用周薪 ≤ ${FFP_MIN_EXCEPTION_WAGE.toLocaleString()} 的底薪特例）`
  }

  if (arrears > 0) {
    return `处于 FFP 财政和解欠税状态（欠税 ${arrears.toLocaleString()}），还清前仅支持净降帽互换、卖人回血或底薪特例补员`
  }
  return `触发 FFP 4 档严重违规限制（计帽 ${evalNow!.totalCapHit.toLocaleString()} > ${FFP_CHAMPIONS_TIER3_MAX.toLocaleString()}），仅支持净降帽互换、卖人回血或底薪特例补员`
}

/** AI 俱乐部在处于 FFP 4 档超帽期间仍允许补缺或低占帽年轻换血（避免彻底停摆）。 */
export function aiFfpAllowsSigning(
  state: { ffp?: FfpState },
  player: Pick<Player, 'attrs' | 'baseAttrs' | 'positions' | 'basePositions' | 'contract' | 'age'>,
  fillsGap = false,
): boolean {
  const tierLevel = state.ffp?.history.at(-1)?.tierLevel ?? 0
  if (tierLevel < 4) return true
  if (fillsGap) return true
  return (player.age ?? 25) <= 25 && incomingTransferCapHit(player) <= AI_FFP_TIER4_LOW_CAP
}

/** 联合计算单轮收入扣缴额（供 economy.ts / ai-club.ts 调用；真实扣税与扣分见 settleClubFfpLuxuryAndDeductions）。 */
export function computeRoundIncomeWithholding(
  evaluation: FfpEvaluation,
  ffp: FfpState,
  round: number,
  grossIncome: number,
): { withheld: number; netIncome: number; taxFactor: number } {
  const { taxFactor } = resolveRoundFfpModifiers(evaluation, ffp, round, false)
  const withheld = Math.max(0, Math.round(grossIncome * evaluation.revCutRate * taxFactor))
  return {
    withheld: Math.min(grossIncome, withheld),
    netIncome: Math.max(0, grossIncome - Math.min(grossIncome, withheld)),
    taxFactor,
  }
}

/**
 * 结算本轮 FFP 奢侈税、和解分期偿还与违规积分/联赛扣分（在发完合同基础周薪之后调用）。
 * 单机与联机共享幂等保证：同一轮写入 ledger 后绝不重复扣款或加点。
 */
export function settleRoundFfp(input: {
  ffp: FfpState
  economy: EconomyState
  evaluation: FfpEvaluation
  round: number
  netIncome: number
  revenueWithheld: number
}): FfpRoundLedgerEntry {
  const { ffp, economy, evaluation, round, netIncome, revenueWithheld } = input
  const existing = ffp.history.find(h => h.round === round)
  if (existing) return existing

  const { taxFactor, graceUsed, allowDeductions } = resolveRoundFfpModifiers(evaluation, ffp, round, true)
  if (evaluation.tierLevel > (ffp.maxTierThisSeason ?? 0)) {
    ffp.maxTierThisSeason = evaluation.tierLevel
  }
  if (evaluation.tierLevel >= 2 && taxFactor > 0) {
    ffp.heavyOverCapRounds = (ffp.heavyOverCapRounds ?? 0) + 1
  }

  // 常规保留 1~2 轮安全垫；若连续欠税已满 2 轮且仍超帽拒不降帽，第 3 轮起取消安全垫（余额仍不扣负，扣至 0），
  // 让俱乐部真正面临交不起下轮工资、触发欠薪罢工的现实压力。
  const safetyFloor = (ffp.consecutiveArrearsRounds ?? 0) >= 2
    && (economy.ffpTaxArrears ?? 0) > 0
    && evaluation.tierLevel >= 1
    ? 0
    : (FFP_SAFETY_FLOOR[evaluation.tier] ?? 0)
  const dueNow = Math.round(evaluation.luxuryTax * taxFactor)
  const payable = Math.max(0, economy.balance - safetyFloor)
  const paidLuxuryTax = Math.min(payable, dueNow)
  economy.balance -= paidLuxuryTax
  economy.lastFfpTax = paidLuxuryTax
  economy.lastFfpRevenueWithheld = revenueWithheld

  const arrearsAdded = Math.max(0, dueNow - paidLuxuryTax)
  if (arrearsAdded > 0) {
    economy.ffpTaxArrears = (economy.ffpTaxArrears ?? 0) + arrearsAdded
  }

  let arrearsPaid = 0
  let vPtsAdded = allowDeductions ? evaluation.violationPointsAdded : 0
  const curArrears = economy.ffpTaxArrears ?? 0
  if (curArrears > 0) {
    const remainingPayable = Math.max(0, economy.balance - safetyFloor)
    if (evaluation.tierLevel === 0) {
      // 合规状态：温和划扣本轮净收入的 30%，绝不追加扣分
      const maxAutoPay = Math.max(0, Math.round(netIncome * FFP_SETTLEMENT_INCOME_RATE))
      arrearsPaid = Math.min(curArrears, remainingPayable, maxAutoPay)
    } else {
      arrearsPaid = Math.min(curArrears, remainingPayable)
    }
    economy.balance -= arrearsPaid
    const nextArrears = curArrears - arrearsPaid
    if (nextArrears > 0) economy.ffpTaxArrears = nextArrears
    else delete economy.ffpTaxArrears
  }

  if ((economy.ffpTaxArrears ?? 0) > 0 && evaluation.tierLevel >= 1 && evaluation.tier === 'champions' && taxFactor > 0) {
    ffp.consecutiveArrearsRounds = (ffp.consecutiveArrearsRounds ?? 0) + 1
    if (ffp.consecutiveArrearsRounds % 3 === 0) {
      vPtsAdded += 6
    }
  } else if (evaluation.tierLevel === 0 || !(economy.ffpTaxArrears && economy.ffpTaxArrears > 0)) {
    ffp.consecutiveArrearsRounds = 0
  }

  ffp.violationPoints = (ffp.violationPoints ?? 0) + vPtsAdded
  const targetDeducted = evaluation.tier === 'champions'
    ? Math.min(FFP_MAX_SEASON_DEDUCTION, Math.floor(ffp.violationPoints / 6))
    : 0
  ffp.pointsDeducted = Math.max(ffp.pointsDeducted ?? 0, targetDeducted)

  const entry: FfpRoundLedgerEntry = {
    round,
    tier: evaluation.tier,
    capLimit: evaluation.capLimit,
    totalCapHit: evaluation.totalCapHit,
    tierLevel: evaluation.tierLevel,
    revenueWithheld,
    luxuryTax: dueNow,
    paidLuxuryTax,
    arrearsAdded,
    arrearsPaid,
    violationPointsAdded: vPtsAdded,
    pointsDeducted: ffp.pointsDeducted,
    ...(graceUsed ? { graceUsed: true } : {}),
    ...(taxFactor !== 1 ? { transitionFactor: taxFactor } : {}),
  }
  ffp.history.push(entry)
  return entry
}

/** 联机/单机统一：发完合同基础周薪后结算玩家本轮 FFP 奢侈税、和解还税与积分扣除。 */
export function settleGameRoundFfp(
  game: GameState,
  round: number,
  options?: { evaluationOverride?: FfpEvaluation; revenueWithheld?: number; netIncome?: number; clubId?: string; accountId?: string },
): FfpRoundLedgerEntry | null {
  const seasonIndex = game.world?.seasonIndex ?? game.season.index
  const tier = game.season.tier ?? 'division2'
  if (!isFfpActive(seasonIndex, tier)) return null
  const ffp = ensureFfpState(game, seasonIndex)
  const existing = ffp.history.find(h => h.round === round)
  if (existing) return existing
  const economy = economyOf(game)
  const squadKey = options?.clubId ?? game.world?.clubs.find(c => c.id === 'player')?.squadKey ?? 'player'
  const evaluation = options?.evaluationOverride ?? evaluateClubFfp({
    players: game.roster,
    tier,
    seasonIndex,
    round,
    clubId: squadKey,
    accountId: options?.accountId,
    ffp,
    lineup: game.lineup,
  })
  if (!ffp.registeredIds && evaluation.players.length - evaluation.homegrownExemptIds.length > FFP_MAX_REGISTERED) {
    ffp.registeredIds = [...evaluation.seniorRegisteredIds]
  }
  const entry = settleRoundFfp({
    ffp,
    economy,
    evaluation,
    round,
    netIncome: options?.netIncome ?? (economy.lastRoundIncome ?? 0),
    revenueWithheld: options?.revenueWithheld ?? (economy.lastFfpRevenueWithheld ?? 0),
  })
  if (game.world && entry.pointsDeducted > 0) {
    ;(game.world.ffpDeductionsByClub ??= {})[squadKey] = entry.pointsDeducted
  } else if (game.world?.ffpDeductionsByClub && entry.pointsDeducted === 0) {
    delete game.world.ffpDeductionsByClub[squadKey]
  }
  applyFinancialDistressSatisfaction(game, {
    season: seasonIndex,
    round,
    hasWageArrears: (economy.wageArrears ?? 0) > 0,
    hasFfpArrears: (economy.ffpTaxArrears ?? 0) > 0 && evaluation.tierLevel >= 1,
  })
  return entry
}

/** 构造适用于 computeWorldTable / computeTable 的扣分映射，兼容单机 `'player'` 键与 `squadKey`。 */
export function ffpDeductionsForTable(
  worldDeductions?: Readonly<Record<string, number>>,
  playerClubId?: string,
  playerDeducted?: number,
): ReadonlyMap<string, number> | undefined {
  const map = new Map<string, number>()
  if (worldDeductions) {
    for (const [id, pts] of Object.entries(worldDeductions)) {
      if (pts > 0) map.set(id, pts)
    }
  }
  if (playerClubId && map.has(playerClubId) && !map.has('player')) {
    map.set('player', map.get(playerClubId)!)
  }
  if ((playerDeducted ?? 0) > 0) {
    map.set('player', Math.max(map.get('player') ?? 0, playerDeducted!))
  }
  return map.size > 0 ? map : undefined
}

/** 玩家手动一键清缴全部或部分和解欠税。 */
export function payFfpTaxArrears(game: GameState): { ok: boolean; error?: string; paid?: number } {
  const economy = economyOf(game)
  const owed = Math.max(0, economy.ffpTaxArrears ?? 0)
  if (owed <= 0) return { ok: false, error: '当前没有未缴清的 FFP 欠税' }
  if (economy.balance < owed) {
    return { ok: false, error: `余额不足：尚欠税款 ${owed.toLocaleString()}，还差 ${(owed - economy.balance).toLocaleString()}` }
  }
  economy.balance -= owed
  delete economy.ffpTaxArrears
  if (game.ffp) game.ffp.consecutiveArrearsRounds = 0
  resolveFinancialDistressSatisfaction(game, FINANCIAL_FFP_ARREARS_ROOT)
  return { ok: true, paid: owed }
}

/** 换季结算累犯税状态并生成下一赛季 FFP 账本（保留历史 ffPTaxArrears 不清零）。 */
export function rollFfpForNextSeason(
  prev: FfpState | undefined,
  nextSeasonIndex: number,
  promotedToChampions: boolean,
): { next: FfpState; boardTrustPenalty: number } {
  let nextRepeater = prev?.repeaterSeasons ?? 0
  let trustPenalty = 0
  if (prev && prev.seasonIndex >= FFP_START_SEASON) {
    const heavyRounds = prev.heavyOverCapRounds ?? 0
    const compliantRounds = (prev.history ?? []).filter(entry => entry.tierLevel === 0).length
    const fullyRested = (prev.maxTierThisSeason ?? 0) === 0
      || (compliantRounds >= FFP_REPEATER_RESET_COMPLIANT_ROUNDS && prev.pointsDeducted === 0 && heavyRounds === 0)
    const triggeredRepeater = prev.pointsDeducted > 0
      || prev.violationPoints >= 12
      || heavyRounds >= FFP_HEAVY_BOARD_TRUST_ROUNDS
    if (fullyRested) {
      nextRepeater = 0
    } else if (triggeredRepeater) {
      nextRepeater = Math.min(FFP_MAX_REPEATER_SEASONS, nextRepeater + 1)
    }
    if (heavyRounds >= FFP_HEAVY_BOARD_TRUST_ROUNDS) {
      trustPenalty = nextRepeater >= 3 ? 12 : nextRepeater === 2 ? 8 : 5
    }
  }
  const next = createInitialFfpState(nextSeasonIndex, nextRepeater, promotedToChampions)
  if (trustPenalty > 0 && prev) {
    next.pendingBoardTrustPenalty = { seasonIndex: prev.seasonIndex, amount: trustPenalty }
  }
  return {
    next,
    boardTrustPenalty: trustPenalty,
  }
}

/** 离线 / UI 「一键智能压帽配卡」：尝试将超过预算的替补或次要球员切换回低 CA 库存卡或原始状态，卡入 0 档红线。 */
export function autoOptimizeFfpCards(
  game: GameState,
  targetLimit?: number,
): { ok: boolean; changed: number; totalBefore: number; totalAfter: number; message: string } {
  const seasonIndex = game.world?.seasonIndex ?? game.season.index
  const tier = game.season?.tier ?? 'division2'
  if (!isFfpActive(seasonIndex, tier)) {
    return { ok: false, changed: 0, totalBefore: 0, totalAfter: 0, message: FFP_INACTIVE_MESSAGE }
  }
  const clubId = game.world?.clubs.find(c => c.id === 'player')?.squadKey ?? 'player'
  const round = ffpPlanningRound(game)
  const beforeEval = evaluateClubFfp({
    players: game.roster,
    tier,
    seasonIndex,
    round,
    clubId,
    ffp: game.ffp,
    lineup: game.lineup,
  })
  const limit = targetLimit ?? beforeEval.capLimit
  if (beforeEval.totalCapHit <= limit) {
    return {
      ok: true,
      changed: 0,
      totalBefore: beforeEval.totalCapHit,
      totalAfter: beforeEval.totalCapHit,
      message: '当前注册计帽已处于目标红线内，无需压帽降卡。',
    }
  }
  const starterIds = new Set(game.lineup.starters.map(s => s.playerId))
  const benchIds = new Set(game.lineup.bench)
  const cards = game.cards ?? []

  // 排序：非首发、非替补优先降卡；跳过已被近 4 轮出战峰值锁定或 CA 附加工资已为 0 的球员，避免降卡却零减帽。
  const breakdownById = new Map(beforeEval.players.map(item => [item.playerId, item]))
  const priorityScore = (p: Player) => (starterIds.has(p.id) ? 200 : benchIds.has(p.id) ? 100 : 0)
  const candidates = [...game.roster]
    .filter(p => beforeEval.registeredIds.includes(p.id) && !isYouthTrainee(p))
    .sort((a, b) => priorityScore(a) - priorityScore(b) || caOf(b.attrs, b.positions.GK > 0) - caOf(a.attrs, a.positions.GK > 0))

  let changed = 0
  let currentTotal = beforeEval.totalCapHit
  for (const player of candidates) {
    if (currentTotal <= limit) break
    const gk = player.positions.GK > 0
    const curCa = caOf(player.attrs, gk)
    const breakdown = breakdownById.get(player.id)
    if (breakdown && breakdown.caPayrollWage <= 0) continue
    const lookbackMinRound = Math.max(1, round - FFP_PEAK_LOOKBACK_ROUNDS)
    const recordedPeakCa = (game.ffp?.recentMatchCa?.[player.id] ?? [])
      .filter(e => e.round >= lookbackMinRound && e.round <= round)
      .reduce((m, e) => Math.max(m, e.ca), 0)
    if (recordedPeakCa >= curCa - 0.5) continue
    const lock = game.ffp?.cardCapLocks?.[player.id]
    if (lock && lock.untilRound > round) continue

    const snapshot = {
      attrs: { ...player.attrs },
      positions: { ...player.positions },
      detailedPositions: player.detailedPositions ? { ...player.detailedPositions } : undefined,
      skills: [...player.skills],
      skillTiers: player.skillTiers ? { ...player.skillTiers } : undefined,
      routeId: player.routeId,
      equippedCardId: player.equippedCardId,
      version: player.version,
    }
    // 找一张同一球员更低 CA 的库存卡，或退回原始属性（version 0）
    const lowerCards = cards
      .filter(c => c.playerId === player.id && caOf(c.attrs, c.positions.GK > 0) < curCa - 1)
      .sort((a, b) => caOf(b.attrs, b.positions.GK > 0) - caOf(a.attrs, a.positions.GK > 0))
    const chosen = lowerCards[0]
    if (chosen) {
      player.attrs = { ...chosen.attrs }
      player.positions = { ...chosen.positions }
      if (chosen.detailedPositions) player.detailedPositions = { ...chosen.detailedPositions }
      player.skills = [...chosen.skills]
      if (chosen.skillTiers) player.skillTiers = { ...chosen.skillTiers }
      player.routeId = chosen.routeId
      player.equippedCardId = chosen.id
      player.version = chosen.version
    } else if (curCa > caOf(player.baseAttrs ?? player.attrs, gk) + 1) {
      player.attrs = { ...(player.baseAttrs ?? player.attrs) }
      player.positions = { ...(player.basePositions ?? player.positions) }
      if (player.baseDetailedPositions) player.detailedPositions = { ...player.baseDetailedPositions }
      if (player.baseSkills) player.skills = [...player.baseSkills]
      if (player.baseSkillTiers) player.skillTiers = { ...player.baseSkillTiers }
      delete player.equippedCardId
      player.version = 0
    } else {
      continue
    }
    const nextEval = evaluateClubFfp({
      players: game.roster,
      tier,
      seasonIndex,
      round,
      clubId,
      ffp: game.ffp,
      lineup: game.lineup,
    })
    if (nextEval.totalCapHit >= currentTotal) {
      // 受近 4 轮出战峰值或其他规则锁定导致本次降卡未产生实际降帽效果时，回滚该球员当前配卡
      player.attrs = snapshot.attrs
      player.positions = snapshot.positions
      if (snapshot.detailedPositions) player.detailedPositions = snapshot.detailedPositions
      else delete player.detailedPositions
      player.skills = snapshot.skills
      if (snapshot.skillTiers) player.skillTiers = snapshot.skillTiers
      else delete player.skillTiers
      player.routeId = snapshot.routeId
      if (snapshot.equippedCardId) player.equippedCardId = snapshot.equippedCardId
      else delete player.equippedCardId
      player.version = snapshot.version
      continue
    }
    changed++
    currentTotal = nextEval.totalCapHit
  }
  return {
    ok: true,
    changed,
    totalBefore: beforeEval.totalCapHit,
    totalAfter: currentTotal,
    message: changed > 0
      ? `已调整 ${changed} 名球员配卡，预计注册计帽由 ${beforeEval.totalCapHit.toLocaleString()} 降至 ${currentTotal.toLocaleString()}`
      : '未找到本轮可立即降低计帽的球员卡（部分球员可能受 6 轮换卡锁或近 4 轮出战峰值锁定）',
  }
}

/**
 * 仅 AI 使用：依据「上赛季期末余额」与连续超帽累犯次数决定本赛季 FFP 目标档位上限。
 * - 冠联（将冲冠资格收窄到真正攒足 ≥ 1.15 亿弹药的少数头部豪门，避免拉高普通保级队）：
 *   - 连续超帽 ≥ 2 季且现金 < 1.6 亿时触发冷静重置季（回归 0 档 750,000 清零累犯并蓄力）；
/**
 * 计算 AI 俱乐部在 S5+ 的 FFP 目标配卡上限：有钱就允许主动升档冲强，不把富裕 AI 卡死在 0 档。
 * - 冠联（0 档 750k / 1 档顶 975k / 2 档顶 1,650k / 3 档顶 2,400k）：
 *   - 连续超帽 ≥2 季（累犯系数 ×1.5）时略保守一档：≥1亿 → 1,650,000，≥4,500万 → 1,350,000，≥2,000万 → 975,000，其余 750,000；
 *   - 常规分档：≥8,000万 → 2,150,000（3 档豪赌冲冠）；≥4,500万 → 1,650,000（2 档顶段无扣分）；
 *     ≥2,500万 → 1,350,000（2 档强攻）；≥1,000万 → 975,000（1 档满额）；<1,000万 → 750,000（0 档保本）。
 * - 甲级（0 档 350k / 1 档顶 450k / 2 档顶 600k）：
 *   - ≥3,500万 → 600,000（2 档顶段冲超）；≥1,800万 → 520,000（2 档冲超）；≥800万 → 450,000（1 档满额）；其余 350,000。
 * - 先锋（0 档 200k / 1 档顶 260k / 2 档顶 340k）：
 *   - ≥1,200万 → 340,000（2 档）；≥500万 → 260,000（1 档）；其余 200,000。
 */
export function aiSeasonTargetCapFromBalance(tier: TierId, prevBalance: number, repeaterSeasons = 0): number {
  const softCap = FFP_SOFT_CAP[tier] ?? FFP_SOFT_CAP.division2
  if (tier === 'champions') {
    if (repeaterSeasons >= 3) {
      if (prevBalance >= 150_000_000) return 1_350_000
      if (prevBalance >= 80_000_000) return FFP_CHAMPIONS_TIER1_MAX
      return softCap
    }
    if (repeaterSeasons >= 2) {
      if (prevBalance >= 100_000_000) return FFP_CHAMPIONS_TIER2_MAX
      if (prevBalance >= 55_000_000) return 1_350_000
      if (prevBalance >= 25_000_000) return FFP_CHAMPIONS_TIER1_MAX
      return softCap
    }
    if (prevBalance >= 80_000_000) return 2_150_000
    if (prevBalance >= 45_000_000) return FFP_CHAMPIONS_TIER2_MAX
    if (prevBalance >= 25_000_000) return 1_350_000
    if (prevBalance >= 10_000_000) return FFP_CHAMPIONS_TIER1_MAX
    return softCap
  }
  if (tier === 'division1') {
    if (repeaterSeasons >= 2 && prevBalance < 40_000_000) return softCap
    if (prevBalance >= 35_000_000) return 600_000
    if (prevBalance >= 18_000_000) return 520_000
    if (prevBalance >= 8_000_000) return 450_000
    return softCap
  }
  if (repeaterSeasons >= 2 && prevBalance < 15_000_000) return softCap
  if (prevBalance >= 12_000_000) return 340_000
  if (prevBalance >= 5_000_000) return 260_000
  return softCap
}

/** 判定该 AI 本赛季是否进入「冲冠 / 冲超 CA 专项投入」模式（进入 2 档及以上预算即开启）。 */
export function isAITitlePushSeason(tier: TierId, seasonTargetCap: number | undefined): boolean {
  if (seasonTargetCap === undefined) return false
  if (tier === 'champions') return seasonTargetCap >= 1_350_000
  if (tier === 'division1') return seasonTargetCap >= 520_000
  return false
}

/** 各级别不触发联赛扣分的 FFP 最高预算上限（财团俱乐部在无扣分与不欠薪前提下可释放至该上限，不再被压死在 1 档）。 */
export function aiNoDeductionFfpCap(tier: TierId): number {
  if (tier === 'champions') return FFP_CHAMPIONS_TIER2_MAX
  if (tier === 'division1') return 1_200_000
  return 800_000
}

/** AI 俱乐部按赛季目标与实时现金动态计算 FFP 配卡/续约上限：有钱可盘中随时升档，仅跌破安全底线才回落保本；财团蜜月期内只要不扣分（冠联最高至 2 档封顶 165 万、甲级/先锋无扣分红线）均可放开配卡，不压死在 1 档。 */
export function aiFfpBudgetCap(
  tier: TierId,
  liveBalance: number,
  ffp?: Pick<FfpState, 'seasonTargetCap' | 'repeaterSeasons'>,
  options?: { tycoonActive?: boolean },
): number {
  const softCap = FFP_SOFT_CAP[tier] ?? FFP_SOFT_CAP.division2
  if (options?.tycoonActive) {
    const tycoonFloor = tier === 'champions' ? 3_000_000 : tier === 'division1' ? 1_500_000 : 800_000
    const noDeductionCap = aiNoDeductionFfpCap(tier)
    if (liveBalance >= tycoonFloor) {
      return noDeductionCap
    }
    return Math.min(noDeductionCap, Math.max(softCap, aiSeasonTargetCapFromBalance(tier, liveBalance, ffp?.repeaterSeasons ?? 0)))
  }
  const liveCap = aiSeasonTargetCapFromBalance(tier, liveBalance, ffp?.repeaterSeasons ?? 0)
  if (ffp?.seasonTargetCap === undefined) return liveCap
  const emergencyFloor = tier === 'champions' ? 6_000_000 : tier === 'division1' ? 3_000_000 : 1_500_000
  if (liveBalance < emergencyFloor) return Math.min(ffp.seasonTargetCap, liveCap)
  return Math.max(softCap, ffp.seasonTargetCap, liveCap)
}

export type AIFfpCardTarget = 'keep' | 'base' | { targetCa: number }

/** AI FFP 控帽时的分级柔降目标：优先保住替补 1500 CA 轮换战力，极端紧缩最多降到 1200 CA（caPayroll=0，与白卡计帽完全一致）。 */
export const AI_FFP_SOFT_TRIM_CA = 1500
export const AI_FFP_ZERO_PAYROLL_CA = 1200
const AI_FFP_STARTER_TRIM_STEPS = [1650, 1600, 1550, AI_FFP_SOFT_TRIM_CA, AI_FFP_ZERO_PAYROLL_CA] as const

/**
 * 为 AI 俱乐部计算按 FFP 预算裁剪后的可装备属性（不销毁 `state.cards` 里的最强成品卡）：
 * - 优先裁剪预备队 → 替补席 → 仅在仍超帽时温和下调主力；忠臣青训始终排在同位置之后；
 * - 裁剪采用 1500 CA（低计帽 3,000）→ 1200 CA（零战力附加帽，与白卡计帽完全等价）分级柔降，
 *   绝不把高卡球员一刀切砍回 200+ 白板，保障体能轮换与替补登场战力。
 */
export function selectAIFfpCardPlan(input: {
  players: Player[]
  cardMap: Readonly<Record<string, { rating: number; attrs: Player['attrs']; skills?: Player['skills']; skillTiers?: Player['skillTiers']; routeId?: Player['routeId']; owner?: string }>>
  clubId: string
  tier: TierId
  seasonIndex: number
  round: number
  balance: number
  lineup?: Pick<Lineup, 'starters' | 'bench'>
  ffp?: FfpState
  tycoonActive?: boolean
}): Map<string, AIFfpCardTarget> {
  const { players, clubId, tier, seasonIndex, round, balance, lineup, ffp, tycoonActive } = input
  const plan = new Map<string, AIFfpCardTarget>()
  if (!isFfpActive(seasonIndex, tier)) {
    for (const p of players) plan.set(p.id, 'keep')
    return plan
  }
  const budgetCap = aiFfpBudgetCap(tier, balance, ffp, { tycoonActive })
  const evalCur = evaluateClubFfp({
    players,
    tier,
    seasonIndex,
    round,
    clubId,
    isAI: true,
    ffp,
    lineup,
  })
  for (const p of players) plan.set(p.id, 'keep')
  if (evalCur.totalCapHit <= budgetCap) return plan

  const starterIds = new Set(lineup?.starters.map(s => s.playerId) ?? [])
  const benchIds = new Set(lineup?.bench ?? [])
  const byId = new Map(evalCur.players.map(item => [item.playerId, item]))
  const lookbackMinRound = Math.max(1, round - (FFP_PEAK_LOOKBACK_ROUNDS - 1))

  const priorityOf = (p: Player): number => {
    const b = byId.get(p.id)!
    const roleRank = starterIds.has(p.id) ? 2 : benchIds.has(p.id) ? 1 : 0
    return roleRank + (b.homegrownLoyaltyDiscount ? 4 : 0)
  }

  const registeredPlayers = players.filter(p => evalCur.registeredIds.includes(p.id))
  const sortByTrimPriority = (list: Player[]): Player[] => [...list].sort((a, b) => {
    const pa = priorityOf(a)
    const pb = priorityOf(b)
    if (pa !== pb) return pa - pb
    return byId.get(b.id)!.capHit - byId.get(a.id)!.capHit
  })

  const nonStarters = sortByTrimPriority(registeredPlayers.filter(p => !starterIds.has(p.id)))
  const starters = sortByTrimPriority(registeredPlayers.filter(p => starterIds.has(p.id)))

  const plannedCa = new Map<string, number>()
  const plannedHit = new Map<string, number>()
  for (const p of registeredPlayers) {
    const b = byId.get(p.id)!
    plannedCa.set(p.id, b.currentCa)
    plannedHit.set(p.id, b.capHit)
  }

  let simTotal = evalCur.totalCapHit
  const applyTrimStep = (group: Player[], stepTargetCa: number): void => {
    for (const p of group) {
      if (simTotal <= budgetCap) return
      const gk = p.positions.GK > 0
      const baseCa = caOf(p.baseAttrs ?? p.attrs, gk)
      const curCa = plannedCa.get(p.id) ?? caOf(p.attrs, gk)
      const targetCa = Math.max(baseCa, stepTargetCa)
      if (curCa <= targetCa + 5) continue
      const b = byId.get(p.id)!
      const peakFloor = (ffp?.recentMatchCa?.[p.id] ?? [])
        .filter(e => e.round >= lookbackMinRound && e.round <= round)
        .reduce((m, e) => Math.max(m, e.ca), 0)
      const effectiveTargetCa = Math.max(targetCa, peakFloor)
      const rawTargetHit = (p.contract?.wage ?? wageForPlayer(p)) + caPayroll(effectiveTargetCa, gk)
      const effectiveTargetHit = b.homegrownLoyaltyDiscount ? Math.round(rawTargetHit * 0.5) : rawTargetHit
      const curHit = plannedHit.get(p.id) ?? b.capHit
      const saving = Math.max(0, curHit - effectiveTargetHit)
      if (saving <= 0) continue
      plan.set(p.id, targetCa <= baseCa + 0.5 ? 'base' : { targetCa })
      plannedCa.set(p.id, targetCa)
      plannedHit.set(p.id, effectiveTargetHit)
      simTotal -= saving
    }
  }

  // 第 1 阶段：预备队 → 替补席柔和降到 1500 CA（保留强力轮换与技能，每名仅占 3,000 战力帽）
  applyTrimStep(nonStarters, AI_FFP_SOFT_TRIM_CA)
  // 第 2 阶段：若仍超帽，预备队 → 替补席降到 1200 CA（caPayroll=0，与白卡计帽完全一致）
  if (simTotal > budgetCap) applyTrimStep(nonStarters, AI_FFP_ZERO_PAYROLL_CA)
  // 第 3 阶段：若仅靠非首发仍超帽，再对主力按阶梯温和控帽，尽量保住最高首发战力
  for (const stepCa of AI_FFP_STARTER_TRIM_STEPS) {
    if (simTotal <= budgetCap) break
    applyTrimStep(starters, stepCa)
  }

  // 第 4 阶段（余量回填）：若下调高帽主力后腾出了充裕空间，优先把被压到 1200 的替补/预备队回填到 1500 CA，再尽量回升被裁主力的 CA 档位
  const tryRaiseTo = (p: Player, raiseCa: number): void => {
    const decision = plan.get(p.id)
    if (!decision || decision === 'keep') return
    const b = byId.get(p.id)!
    const curPlanned = plannedCa.get(p.id) ?? b.currentCa
    const nextCa = Math.min(b.currentCa, raiseCa)
    if (nextCa <= curPlanned + 5) return
    const peakFloor = (ffp?.recentMatchCa?.[p.id] ?? [])
      .filter(e => e.round >= lookbackMinRound && e.round <= round)
      .reduce((m, e) => Math.max(m, e.ca), 0)
    const gk = p.positions.GK > 0
    const rawNextHit = (p.contract?.wage ?? wageForPlayer(p)) + caPayroll(Math.max(nextCa, peakFloor), gk)
    const nextHit = b.homegrownLoyaltyDiscount ? Math.round(rawNextHit * 0.5) : rawNextHit
    const prevHit = plannedHit.get(p.id) ?? b.capHit
    const cost = Math.max(0, nextHit - prevHit)
    if (simTotal + cost > budgetCap) return
    plan.set(p.id, nextCa >= b.currentCa - 0.5 ? 'keep' : { targetCa: nextCa })
    plannedCa.set(p.id, nextCa)
    plannedHit.set(p.id, nextHit)
    simTotal += cost
  }
  if (simTotal < budgetCap) {
    // 替补优先于预备队回填到 1500 CA
    const backfillNonStarters = [...nonStarters].sort((a, b) => priorityOf(b) - priorityOf(a) || byId.get(b.id)!.currentCa - byId.get(a.id)!.currentCa)
    for (const p of backfillNonStarters) tryRaiseTo(p, AI_FFP_SOFT_TRIM_CA)
    // 若仍有余量，再把被阶梯下调的主力尽量往高一档回填
    for (const stepCa of [1750, 1700, 1650, 1600, 1550, AI_FFP_SOFT_TRIM_CA]) {
      for (const p of starters) tryRaiseTo(p, stepCa)
    }
  }

  return plan
}
