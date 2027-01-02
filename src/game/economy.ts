import type { EconomyState, FacilityId, GameState, MatchRecord, TierId } from './types.ts'
import { opponentRankShare } from './club-rating.ts'
import { availableClubOperatingFunds, checkFacilityBudget, spendFacilityBudget, spendTransferFunds, transferBudgetAvailable } from './board-budget.ts'
import { computeRoundIncomeWithholding, ensureFfpState, evaluateClubFfp, isFfpActive, type FfpEvaluation } from './ffp.ts'
import { FINANCIAL_WAGE_ARREARS_ROOT, resolveFinancialDistressSatisfaction } from './satisfaction-game.ts'
import { observeYouthFacility } from './youth.ts'
import { evaluateSeasonEndRivalries, recordRivalryMatchResult } from './rivalry.ts'
import { settleStaffSeasonSalaries } from './club-staff.ts'
import { advanceSponsorBountyOnRound } from './sponsor-bounty.ts'
export type { EconomyState, FacilityId } from './types.ts'

/** 每个等级拆成 5 个阶段，所以五个等级一共 25 个阶段。 */
export const STAGES_PER_LEVEL = 5
export const MAX_FACILITY_LEVEL = 5
export const MAX_FACILITY_STAGE = STAGES_PER_LEVEL * MAX_FACILITY_LEVEL
/** 存档里的设施数值从“等级”改成“阶段”的版本号；3 加了心理/战术两座设施；4 加了运动科学实验室与全天候训练基地。 */
export const FACILITY_STAGE_VERSION = 4

export const STARTING_FANS = 1200

export function fanCapForSeason(seasonIndex = 1): number {
  return seasonIndex >= 4 ? 500_000 : 150_000
}

/** 发放粉丝奖励并返回实际增加的人数。 */
export function awardFans(economy: EconomyState, amount: number, seasonIndex?: number): number {
  const awarded = Math.min(amount, Math.max(0, fanCapForSeason(seasonIndex) - economy.fans))
  economy.fans += awarded
  return awarded
}

/** 新球队的启动资金按所在联赛级别给：二级只够买一两个能打的，顶级才有本钱谈大牌。 */
export const STARTING_BALANCE_BY_TIER: Record<TierId, number> = {
  champions: 15_000_000,
  division1: 3_000_000,
  division2: 500_000,
}

export function startingBalance(tier: TierId | undefined): number {
  return STARTING_BALANCE_BY_TIER[tier ?? 'division2'] ?? STARTING_BALANCE_BY_TIER.division2
}
export const BASE_ROUND_INCOME = 1500
export const LEAGUE_WIN_BONUS = 1000
export const GOAL_INCOME_BONUS = 500
/** 主场基础氛围加成（比赛评分 0–100 尺度，约合主属性 +15）。 */
export const HOME_ATMOSPHERE_BASE = 1.0
/** 满级球场（25 阶段 / LV5）额外提供的最高主场氛围加成（比赛评分尺度，约合主属性 +30）。 */
export const HOME_STADIUM_MAX_BONUS = 2.0

/**
 * 转播/联赛分成：级别越高每轮越多。球员身价现在是十万到千万级，
 * 光靠门票和设施收入买不起人，所以按级别给一笔固定分成。
 */
export const TIER_ROUND_INCOME: Record<TierId, number> = {
  champions: 600_000,
  division1: 150_000,
  division2: 30_000,
}

/**
 * 各级别每轮参与门票计收的有效球迷数上限：
 * 保留玩家已积累的粉丝总数（降级不扣粉丝、升级后自动释放），仅按当前联赛级别限制每轮可计收的有效球迷规模。
 */
export const TIER_EFFECTIVE_FAN_CAP: Record<TierId, number> = {
  champions: 500_000,
  division1: 150_000,
  division2: 50_000,
}

/**
 * 球迷基础门票贡献的分段边际递减档位（单位：每名有效球迷每轮贡献金币）：
 * - 0 – 5 万：2.0/人（满段 10 万）
 * - 5 – 15 万：1.2/人（满段 +12 万，累计 22 万）
 * - 15 – 30 万：0.7/人（满段 +10.5 万，累计 32.5 万）
 * - 30 – 50 万：0.4/人（满段 +8 万，累计 40.5 万）
 */
export const FAN_INCOME_BRACKETS: ReadonlyArray<{ readonly upTo: number; readonly rate: number }> = [
  { upTo: 50_000, rate: 2.0 },
  { upTo: 150_000, rate: 1.2 },
  { upTo: 300_000, rate: 0.7 },
  { upTo: Infinity, rate: 0.4 },
]

/** 按分段边际递减曲线计算给定有效球迷数对应的每轮基础贡献。 */
function fanIncomeFromEffectiveFans(effectiveFans: number): number {
  let remaining = Math.max(0, effectiveFans)
  let prev = 0
  let total = 0
  for (const bracket of FAN_INCOME_BRACKETS) {
    if (remaining <= 0) break
    const span = bracket.upTo === Infinity ? remaining : Math.max(0, bracket.upTo - prev)
    const take = Math.min(remaining, span)
    total += take * bracket.rate
    remaining -= take
    prev = bracket.upTo
  }
  return Math.round(total)
}

/** 各级别每轮球迷门票基础贡献上限（由 TIER_EFFECTIVE_FAN_CAP 经分段递减曲线算出）。 */
export const TIER_FAN_INCOME_CAP: Record<TierId, number> = {
  champions: fanIncomeFromEffectiveFans(TIER_EFFECTIVE_FAN_CAP.champions),
  division1: fanIncomeFromEffectiveFans(TIER_EFFECTIVE_FAN_CAP.division1),
  division2: fanIncomeFromEffectiveFans(TIER_EFFECTIVE_FAN_CAP.division2),
}

/** 当前联赛级别下每轮球迷门票基础收入（先按联赛级别封顶有效球迷，再按分段边际递减计收）。 */
export function fanRoundIncome(fans: number, tier: TierId | undefined = 'division2'): number {
  const capFans = TIER_EFFECTIVE_FAN_CAP[tier ?? 'division2'] ?? TIER_EFFECTIVE_FAN_CAP.division2
  return fanIncomeFromEffectiveFans(Math.min(capFans, Math.max(0, fans)))
}

/** 赛季排名奖金：第一名的金额，按名次逐位衰减（0.92 缓衰减，20 队总奖池与旧版基本持平，头尾比由 ~14:1 收窄至 ~4.9:1）。 */
export const SEASON_PRIZE_TOP: Record<TierId, number> = {
  champions: 14_250_000,
  division1: 4_275_000,
  division2: 427_500,
}
export const SEASON_PRIZE_DECAY = 0.92

/** 第 rank 名的赛季奖金（每赛季只发一次）。 */
export function seasonPrize(tier: TierId | undefined, rank: number): number {
  if (!Number.isSafeInteger(rank) || rank < 1) return 0
  const top = SEASON_PRIZE_TOP[tier ?? 'division2'] ?? SEASON_PRIZE_TOP.division2
  return Math.round(top * Math.pow(SEASON_PRIZE_DECAY, Math.min(19, rank - 1)))
}

export const FACILITIES: Record<FacilityId, { label: string; baseCost: number; incomePerLevel: number }> = {
  stadium: { label: '球场', baseCost: 18000, incomePerLevel: 5000 },
  academy: { label: '青训学院', baseCost: 11000, incomePerLevel: 0 },
  medical: { label: '医疗中心', baseCost: 9000, incomePerLevel: 0 },
  // 球迷商店和赞助商只提收收入（余额），不再提供属性成长。
  shop: { label: '球迷商店', baseCost: 11000, incomePerLevel: 3000 },
  sponsor: { label: '赞助商', baseCost: 13000, incomePerLevel: 4000 },
  // 取代它们原来培养加成的两座设施：同样消耗余额，但只影响培养。
  psychology: { label: '心理辅导室', baseCost: 11000, incomePerLevel: 0 },
  tactics: { label: '战术研究室', baseCost: 12000, incomePerLevel: 0 },
  // 高阶功能建筑：不直接膨胀培养成长或商业工资帽，提供本队上限透视/球探协同与比赛场地天气适应。
  analytics: { label: '运动科学实验室', baseCost: 24000, incomePerLevel: 0 },
  weather: { label: '全天候训练基地', baseCost: 26000, incomePerLevel: 0 },
}

/** 阶段在等级内的费用倍率：第 5 阶段会升到下个等级，所以明显更贵。 */
const STAGE_COST_MULTIPLIER = [1, 1.3, 1.7, 2.2, 3.4]

/**
 * 每个等级第 1 阶段的触发概率；同名次阶段按等级递增，避免升级后概率倒挂。
 * 等级内概率从该下限线性升到第 5 阶段的 100%。
 */
const LEVEL_CHANCE_FLOOR = [0.2, 0.5, 0.7, 0.8, 0.85]

/** 未升级过的设施从第 1 阶段（1 级第 1 阶段）开始。 */
export const STARTING_FACILITY_STAGE = 1

const ids = Object.keys(FACILITIES) as FacilityId[]
const FACILITY_UNLOCK_SEASON: Partial<Record<FacilityId, number>> = { analytics: 4, weather: 5 }

export function isFacilityAvailable(id: FacilityId, seasonIndex: number): boolean {
  const unlockSeason = FACILITY_UNLOCK_SEASON[id]
  return unlockSeason === undefined || seasonIndex >= unlockSeason
}

export function availableFacilityIds(seasonIndex: number): FacilityId[] {
  return ids.filter(id => isFacilityAvailable(id, seasonIndex))
}

export function activeFacilityStage(game: Pick<GameState, 'economy'> & Partial<Pick<GameState, 'season'>>, id: FacilityId): number | undefined {
  return isFacilityAvailable(id, game.season?.index ?? 1) ? game.economy?.[id] : undefined
}

const validId = (id: unknown): id is FacilityId => typeof id === 'string' && Object.hasOwn(FACILITIES, id)
const whole = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max

const clampStage = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) ? Math.min(MAX_FACILITY_STAGE, Math.max(1, Math.round(value))) : 1

/** 阶段对应的等级（LV1–LV5）。 */
export function facilityLevel(stage: number): number {
  return Math.ceil(clampStage(stage) / STAGES_PER_LEVEL)
}

/** 当前等级内的第几个阶段（1–5）。 */
export function facilityStageInLevel(stage: number): number {
  return ((clampStage(stage) - 1) % STAGES_PER_LEVEL) + 1
}

/**
 * 该阶段每次培养/事件触发属性成长的概率。
 * 每个等级的第 5 阶段必定触发；等级内其余阶段从该等级的下限线性上升，
 * 且下限随等级提高，所以升级不会让期望成长倒退。
 */
export function facilityStageChance(stage: number): number {
  const level = facilityLevel(stage)
  const step = facilityStageInLevel(stage)
  if (step === STAGES_PER_LEVEL) return 1
  const floor = LEVEL_CHANCE_FLOOR[level - 1]
  return floor + (1 - floor) * (step - 1) / (STAGES_PER_LEVEL - 1)
}

export const validEconomy = (e: EconomyState, seasonIndex?: number): boolean =>
  !!e && typeof e === 'object' && whole(e.balance, 0, Number.MAX_SAFE_INTEGER) &&
  whole(e.fans, 0, fanCapForSeason(seasonIndex)) && whole(e.lastIncomeRound, 0, Number.MAX_SAFE_INTEGER) &&
  ids.every(id => whole(e[id], 1, MAX_FACILITY_STAGE))

/** 旧存档的迁移：1–5 级换成阶段；v2→v3 拆出心理/战术；v3→v4 补齐运动科学实验室与全天候训练基地。 */
function migrateStages(e: EconomyState): boolean {
  if (e.stageVersion === FACILITY_STAGE_VERSION) {
    let fixed = false
    if (!whole(e.analytics, 1, MAX_FACILITY_STAGE)) { e.analytics = STARTING_FACILITY_STAGE; fixed = true }
    if (!whole(e.weather, 1, MAX_FACILITY_STAGE)) { e.weather = STARTING_FACILITY_STAGE; fixed = true }
    return fixed
  }
  const prevVersion = whole(e.stageVersion, 1, Number.MAX_SAFE_INTEGER) ? e.stageVersion : 1
  // 已有新设施字段或任一设施值大于 5 时，说明已是阶段制存档；即使 stageVersion 意外丢失也不得按 v1 整数等级重算。
  const hasStageFacilities = e.psychology !== undefined || e.tactics !== undefined || e.analytics !== undefined || e.weather !== undefined
    || ids.some((id) => typeof e[id] === 'number' && Number.isFinite(e[id]) && e[id] > MAX_FACILITY_LEVEL)
  if (prevVersion === 2 || (prevVersion < 2 && !hasStageFacilities)) {
    const fromLevels = prevVersion !== 2
    for (const id of ids) {
      if (id === 'psychology' || id === 'tactics' || id === 'analytics' || id === 'weather') continue
      const value = e[id]
      e[id] = fromLevels
        ? (whole(value, 1, MAX_FACILITY_LEVEL) ? value : 1) * STAGES_PER_LEVEL
        : clampStage(value)
    }
    // v2 存档里商店/赞助商同时管收入和培养；拆出来以后由新设施接管培养部分。
    e.psychology = clampStage(e.shop)
    e.tactics = clampStage(e.sponsor)
  } else if (prevVersion < 3) {
    for (const id of ids) {
      if (id === 'psychology' || id === 'tactics' || id === 'analytics' || id === 'weather') continue
      if (!whole(e[id], 1, MAX_FACILITY_STAGE)) e[id] = clampStage(e[id])
    }
    if (!whole(e.psychology, 1, MAX_FACILITY_STAGE)) e.psychology = clampStage(e.shop)
    if (!whole(e.tactics, 1, MAX_FACILITY_STAGE)) e.tactics = clampStage(e.sponsor)
  }
  e.analytics = whole(e.analytics, 1, MAX_FACILITY_STAGE) ? e.analytics : STARTING_FACILITY_STAGE
  e.weather = whole(e.weather, 1, MAX_FACILITY_STAGE) ? e.weather : STARTING_FACILITY_STAGE
  e.stageVersion = FACILITY_STAGE_VERSION
  return true
}

/** Returns the live economy, creating defaults for a save without one. */
export function economyOf(game: GameState): EconomyState {
  if (game.economy == null) {
    let completed = 0
    while (true) {
      const fixtures = game.season.fixtures.filter(fixture => fixture.round === completed + 1)
      if (!fixtures.length || fixtures.some(fixture => !fixture.played)) break
      completed++
    }
    game.economy = {
      balance: startingBalance(game.season?.tier),
      fans: STARTING_FANS,
      stageVersion: FACILITY_STAGE_VERSION,
      stadium: STARTING_FACILITY_STAGE,
      academy: STARTING_FACILITY_STAGE,
      medical: STARTING_FACILITY_STAGE,
      shop: STARTING_FACILITY_STAGE,
      sponsor: STARTING_FACILITY_STAGE,
      psychology: STARTING_FACILITY_STAGE,
      tactics: STARTING_FACILITY_STAGE,
      analytics: STARTING_FACILITY_STAGE,
      weather: STARTING_FACILITY_STAGE,
      lastIncomeRound: completed,
    }
  } else {
    migrateStages(game.economy)
    if (game.economy.fans === undefined) {
      // 旧存档没有球迷字段：按已完成的赛季/轮数给予温和起始规模，不倒补旧收入。
      const rounds = Math.max(0, (Math.max(1, game.season?.index ?? 1) - 1) * 38 + game.economy.lastIncomeRound)
      game.economy.fans = Math.min(fanCapForSeason(game.season?.index), Math.round(STARTING_FANS * 1.04 ** Math.min(120, rounds)))
    }
  }
  return game.economy
}

/**
 * 全部设施费用的整体倍率：原来 7 座设施从头升满合计约 2900 万，乘 1.7243 后约 5000 万。
 * 想调整总价只改这一个数。
 */
export const FACILITY_COST_SCALE = 1.7243

/** 从当前阶段升到下一阶段的费用（取整到百位）；已满级或数据无效时返回 null。 */
export function facilityUpgradeCost(id: FacilityId, stage: number): number | null {
  if (!validId(id) || !whole(stage, 1, MAX_FACILITY_STAGE - 1)) return null
  const level = facilityLevel(stage)
  const multiplier = STAGE_COST_MULTIPLIER[facilityStageInLevel(stage) - 1]
  return Math.round(FACILITIES[id].baseCost * level ** 1.8 * multiplier * FACILITY_COST_SCALE / 100) * 100
}

/** 当前球迷规模下该设施每轮提供的收入；球场门票仅联赛主场发放。 */
export function facilityRoundIncome(economy: EconomyState, id: FacilityId): number {
  if (!validId(id)) return 0
  const stage = clampStage(economy[id])
  return Math.round(FACILITIES[id].incomePerLevel * stage / STAGES_PER_LEVEL * Math.min(4, economy.fans / 5000))
}

/**
 * 联赛/杯赛主队在 2D 引擎中获得的主场氛围加成（评分尺度 0–100）：
 * - 缺省或 <= 0（旧回放、中立/挑战赛）：0；
 * - 1 阶段（LV1 1/5）：+1.0（约合主属性 +15）；
 * - 25 阶段（LV5 5/5）：+3.0（约合主属性 +45）。
 */
export function homeAtmosphereBonus(stadiumStage?: number): number {
  if (typeof stadiumStage !== 'number' || !Number.isFinite(stadiumStage) || stadiumStage <= 0) return 0
  const clamped = clampStage(stadiumStage)
  const ratio = (clamped - 1) / (MAX_FACILITY_STAGE - 1)
  return HOME_ATMOSPHERE_BASE + ratio * HOME_STADIUM_MAX_BONUS
}

/** 运动科学实验室等级提供的球探费用折扣（LV5 即 21 阶段起享 8 折，0.8）。 */
export function analyticsScoutFeeScale(analyticsStage?: number): number {
  if (typeof analyticsStage !== 'number' || !Number.isFinite(analyticsStage)) return 1
  return facilityLevel(analyticsStage) >= 5 ? 0.8 : 1
}

/** 运动科学实验室满级（25 阶段 / LV5 5/5）额外提供的每日球探外派次数（+1 次）。 */
export function analyticsBonusExpeditions(analyticsStage?: number): number {
  if (typeof analyticsStage !== 'number' || !Number.isFinite(analyticsStage)) return 0
  return clampStage(analyticsStage) >= MAX_FACILITY_STAGE ? 1 : 0
}

/** 全天候训练基地提供的场地起步惩罚减免（stage 1 为 4% → stage 25 为 40%，与个人场地适应技能乘法叠加）。 */
export function weatherFacilitySurfaceMitigation(weatherStage?: number): number {
  if (typeof weatherStage !== 'number' || !Number.isFinite(weatherStage) || weatherStage <= 0) return 0
  const clamped = clampStage(weatherStage)
  return 0.04 + ((clamped - 1) / (MAX_FACILITY_STAGE - 1)) * 0.36
}

/** 全天候训练基地提供的恶劣天气接球/门将脱手/沙尘衰减减免（LV2 / 6 阶段起 10% → 25 阶段 50%）。 */
export function weatherFacilityWeatherMitigation(weatherStage?: number): number {
  if (typeof weatherStage !== 'number' || !Number.isFinite(weatherStage) || weatherStage < STAGES_PER_LEVEL + 1) return 0
  const clamped = clampStage(weatherStage)
  const span = MAX_FACILITY_STAGE - (STAGES_PER_LEVEL + 1)
  return 0.10 + ((clamped - (STAGES_PER_LEVEL + 1)) / span) * 0.40
}

/** 全天候训练基地提供的强风高空球适应减免（LV3 / 11 阶段起 10% → 25 阶段 45%）。 */
export function weatherFacilityWindMitigation(weatherStage?: number): number {
  if (typeof weatherStage !== 'number' || !Number.isFinite(weatherStage) || weatherStage < STAGES_PER_LEVEL * 2 + 1) return 0
  const clamped = clampStage(weatherStage)
  const minStage = STAGES_PER_LEVEL * 2 + 1
  return 0.10 + ((clamped - minStage) / (MAX_FACILITY_STAGE - minStage)) * 0.35
}

/** 全天候训练基地提供的极端温度（高耗体 / 低温降速 / 极温伤病）减免（LV2 / 6 阶段起 10% → 25 阶段 50%）。 */
export function weatherFacilityTemperatureMitigation(weatherStage?: number): number {
  return weatherFacilityWeatherMitigation(weatherStage)
}

/**
 * 全天候训练基地提供的「主场专属环境适应加深」（仅联赛/杯赛主队生效，与基础减免乘法叠加，客队不享受）：
 * - LV4（16–20 阶段）：+15%；
 * - LV5 1–4 阶（21–24 阶段）：+25%；
 * - LV5 满级（25 阶段）：+35%。
 */
export function weatherFacilityHomeMastery(weatherStage?: number): number {
  if (typeof weatherStage !== 'number' || !Number.isFinite(weatherStage) || weatherStage < STAGES_PER_LEVEL * 3 + 1) return 0
  const clamped = clampStage(weatherStage)
  if (clamped >= MAX_FACILITY_STAGE) return 0.35
  if (clamped >= STAGES_PER_LEVEL * 4 + 1) return 0.25
  return 0.15
}

/** 尚未踢本轮比赛时的预计收入（home=false 为客场，不计球场门票）；进球及赢球奖金结算时另加。 */
export function projectedRoundIncome(
  economy: EconomyState,
  tier: TierId | undefined = 'division2',
  home = true,
): number {
  return Math.round(BASE_ROUND_INCOME + fanRoundIncome(economy.fans, tier) + (TIER_ROUND_INCOME[tier ?? 'division2'] ?? 0))
    + ids.reduce((sum, id) => sum + (!home && id === 'stadium' ? 0 : facilityRoundIncome(economy, id)), 0)
}

/** 输球掉球迷的力度：输给联赛里最强的一队只掉一点，输给最弱的一队掉得最多。 */
export const LOSS_WEIGHT_VS_STRONGEST = 0.1
export const LOSS_WEIGHT_VS_WEAKEST = 1.6

/** rankShare：对手评分排位，0 最强、1 最弱。 */
export function lossWeightByRank(rankShare: number): number {
  const share = Math.max(0, Math.min(1, rankShare))
  return LOSS_WEIGHT_VS_STRONGEST + (LOSS_WEIGHT_VS_WEAKEST - LOSS_WEIGHT_VS_STRONGEST) * share
}

/**
 * 真实联赛赛果决定球迷变化：赢球涨、平局基本不动、输球会掉。
 * 涨跌都带一部分按现有球迷数的比例，所以球迷越多输一场掉得越多；
 * 输球的力度再乘 lossWeight（见 lossWeightByRank）：输给强队情有可原，输给弱队球迷才真生气。
 * 一支只能赢三分之一的球队球迷大致持平，常输的球队会一路流失。
 * 进球多/赢得多涨得更快、输得惨掉得更多；比分按 8 球、净胜 4 球封顶，不让异常大比分刷爆经济。
 */
export function fansAfterResult(fans: number, scored: number, conceded: number, lossWeight = 1, seasonIndex?: number): number {
  const goals = Math.min(8, scored)
  const against = Math.min(8, conceded)
  const margin = Math.min(4, Math.abs(goals - against))
  let change: number
  if (scored > conceded) change = 60 + fans * 0.03 + goals * 30 + margin * 30
  else if (scored === conceded) change = goals * 15
  else change = -(40 + fans * (0.025 + margin * 0.005)) * Math.max(0, lossWeight)
  return Math.max(200, Math.min(fanCapForSeason(seasonIndex), Math.round(fans + change)))
}

export function upgradeFacility(game: GameState, id: FacilityId): { ok: boolean; error?: string } {
  if (!validId(id)) return { ok: false, error: '无效的设施' }
  const seasonIndex = game.season?.index ?? 1
  if (!isFacilityAvailable(id, seasonIndex)) return { ok: false, error: '该设施暂未开放' }
  const economy = economyOf(game)
  if (!validEconomy(economy, seasonIndex)) return { ok: false, error: '经济数据无效' }
  const cost = facilityUpgradeCost(id, economy[id])
  if (cost === null) return { ok: false, error: '设施已达到最高等级' }
  const funding = checkFacilityBudget(game, cost)
  if (!funding.ok) return funding
  if (funding.fromBudget > 0) spendFacilityBudget(game, funding.fromBudget)
  if (funding.fromBalance > 0) economy.balance -= funding.fromBalance
  economy[id]++
  if (id === 'academy') observeYouthFacility(game, Date.now())
  return { ok: true }
}

/** 赛季排名奖金：常规赛结束、名次确定后发放一次。 */
export function awardSeasonPrize(game: GameState): number {
  const season = game.season
  if (!season?.finished || !Number.isSafeInteger(season.playerFinish ?? 0) || !(season.playerFinish! > 0)) return 0
  const economy = economyOf(game)
  if (economy.prizeSeason === season.index) return 0
  const amount = seasonPrize(season.tier ?? 'division2', season.playerFinish!)
  if (!Number.isSafeInteger(economy.balance + amount)) return 0
  economy.balance += amount
  economy.prizeSeason = season.index
  economy.lastPrize = amount
  evaluateSeasonEndRivalries(game)
  return amount
}

/** Call once for each completed round, in increasing order. Skipped rounds are not paid retroactively. */
export function awardRoundIncome(game: GameState, round: number, ffpEvaluationOverride?: FfpEvaluation, stats?: MatchRecord['playerStats']): number {
  const economy = economyOf(game)
  const seasonIndex = game.world?.seasonIndex ?? game.season.index
  if (!validEconomy(economy, seasonIndex) || !whole(round, 1, Number.MAX_SAFE_INTEGER) || round <= economy.lastIncomeRound) return 0
  const fixture = game.season.fixtures.find(item => item.round === round && item.isPlayer === true && item.played === true &&
    (item.homeId === 'player') !== (item.awayId === 'player') && item.score &&
    whole(item.score.home, 0, Number.MAX_SAFE_INTEGER) && whole(item.score.away, 0, Number.MAX_SAFE_INTEGER))
  const scored = fixture ? (fixture.homeId === 'player' ? fixture.score!.home : fixture.score!.away) : 0
  const conceded = fixture ? (fixture.homeId === 'player' ? fixture.score!.away : fixture.score!.home) : 0
  const oldFans = economy.fans
  // 对手越弱，输球掉得越多；对手评分排位未知（旧存档、数据缺失）时按中性力度算。
  const opponentId = fixture ? (fixture.homeId === 'player' ? fixture.awayId : fixture.homeId) : undefined
  const opponentName = opponentId
    ? (game.world?.clubs.find((c) => c.id === opponentId)?.name ?? game.aiTeams.find((t) => t.id === opponentId)?.name ?? opponentId)
    : undefined
  const rankShare = opponentId ? opponentRankShare(game, opponentId) : null
  const isHome = fixture ? fixture.homeId === 'player' : true
  const won = !!fixture && scored > conceded
  const derby = fixture && opponentId ? recordRivalryMatchResult(game, opponentId, opponentName ?? opponentId, scored, conceded) : null
  let nextFans = fixture ? fansAfterResult(oldFans, scored, conceded, rankShare === null ? 1 : lossWeightByRank(rankShare), seasonIndex) : oldFans
  if (derby && won && nextFans > oldFans) {
    const extraFans = Math.round((nextFans - oldFans) * derby.winFanBonusRate)
    nextFans = Math.min(fanCapForSeason(seasonIndex), nextFans + extraFans)
  }
  const baseProjected = projectedRoundIncome({ ...economy, fans: nextFans }, game.season.tier, isHome)
  const derbyHomeBonus = derby && isHome ? Math.round(baseProjected * derby.homeTicketBonusRate) : 0
  const grossIncome = baseProjected + derbyHomeBonus + Math.min(8, scored) * GOAL_INCOME_BONUS +
    (won ? LEAGUE_WIN_BONUS + Math.floor(nextFans * 0.35) : 0)
  let netIncome = grossIncome
  let withheld = 0
  const tier = game.season.tier ?? 'division2'
  if (isFfpActive(seasonIndex, tier) && Array.isArray(game.roster)) {
    const ffp = ensureFfpState(game, seasonIndex)
    const clubId = game.world?.clubs.find(c => c.id === 'player')?.squadKey ?? 'player'
    const evaluation = ffpEvaluationOverride ?? evaluateClubFfp({
      players: game.roster,
      tier,
      seasonIndex,
      round,
      clubId,
      ffp,
      lineup: game.lineup,
    })
    const res = computeRoundIncomeWithholding(evaluation, ffp, round, grossIncome)
    withheld = res.withheld
    netIncome = res.netIncome
    economy.lastFfpRevenueWithheld = withheld
  }
  if (!Number.isSafeInteger(economy.balance + netIncome)) return 0
  economy.balance += netIncome
  economy.fans = nextFans
  economy.lastFanChange = nextFans - oldFans
  economy.lastRoundIncome = netIncome
  economy.lastIncomeRound = round
  if (fixture) {
    const oppIdx = opponentId ? game.season.table.findIndex((r) => r.teamId === opponentId) : -1
    advanceSponsorBountyOnRound(game, {
      round,
      stats: stats ?? (fixture.matchId ? game.matchHistory.find(m => m.id === fixture.matchId)?.playerStats : undefined),
      scored,
      conceded,
      isHome,
      opponentRank: oppIdx >= 0 ? oppIdx + 1 : null,
      onReward: (gold, fans) => {
        if (Number.isSafeInteger(economy.balance + gold)) economy.balance += gold
        awardFans(economy, fans, seasonIndex)
      },
    })
  }
  settleStaffSeasonSalaries(game, seasonIndex)
  return netIncome
}

/* ---------- 欠薪 ---------- */

/** 欠薪期间球员在比赛里只能发挥这么多（比赛属性按这个比例打折）。 */
export const UNPAID_PERFORMANCE = 0.5

/**
 * 发工资：先补以前的欠薪，再发这一轮的；余额不够的部分记成欠薪（wageArrears），下次发薪或手动补发时再还。
 * 单机每轮结束和联机服务器结算共用。返回实付金额。
 */
export function payWageBill(economy: EconomyState, total: number): number {
  const due = Math.max(0, Math.round(total)) + Math.max(0, economy.wageArrears ?? 0)
  if (due <= 0) return 0
  const paid = Math.min(Math.max(0, economy.balance), due)
  economy.balance -= paid
  const owed = due - paid
  if (owed > 0) economy.wageArrears = owed
  else delete economy.wageArrears
  return paid
}

/**
 * 玩家俱乐部发工资（优先消耗董事会转会预算，不足再扣俱乐部自有余额，仍不够的记成欠薪 wageArrears）。
 * 单机每轮结束和联机服务器结算共用，返回实付金额。
 */
export function payClubWageBill(game: Pick<GameState, 'economy' | 'board' | 'season'>, total: number): number {
  const economy = game.economy ?? economyOf(game as GameState)
  if (!game.economy) game.economy = economy
  const due = Math.max(0, Math.round(total)) + Math.max(0, economy.wageArrears ?? 0)
  if (due <= 0) return 0
  const avail = transferBudgetAvailable(game) + Math.max(0, economy.balance)
  const paid = Math.min(avail, due)
  if (paid > 0) spendTransferFunds(game, paid)
  const owed = due - paid
  if (owed > 0) economy.wageArrears = owed
  else delete economy.wageArrears
  return paid
}

/** 还欠球员多少工资（0 = 没有欠薪）。 */
export function wageArrearsOf(game: Pick<GameState, 'economy'>): number {
  return Math.max(0, game.economy?.wageArrears ?? 0)
}

/** 这支球队现在在比赛里能发挥几成：欠薪时只有一半。 */
export function matchPerformanceOf(game: Pick<GameState, 'economy'>): number {
  return wageArrearsOf(game) > 0 ? UNPAID_PERFORMANCE : 1
}

/** 手动补发全部欠薪：优先消耗董事会转会预算，不足再扣余额，合计必须够一次还清。 */
export function payWageArrears(game: GameState, committedAuctions = 0): { ok: boolean; error?: string; paid?: number } {
  const owed = wageArrearsOf(game)
  if (owed <= 0) return { ok: false, error: '没有欠薪' }
  const economy = economyOf(game)
  const avail = availableClubOperatingFunds(game, committedAuctions)
  if (avail < owed) {
    const label = transferBudgetAvailable(game) > 0 ? '转会预算与余额合计不足' : '余额不足'
    return { ok: false, error: `${label}：欠薪 ${owed.toLocaleString()}，还差 ${(owed - avail).toLocaleString()}` }
  }
  spendTransferFunds(game, owed)
  delete economy.wageArrears
  resolveFinancialDistressSatisfaction(game, FINANCIAL_WAGE_ARREARS_ROOT)
  return { ok: true, paid: owed }
}
