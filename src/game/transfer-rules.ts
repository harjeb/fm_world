/**
 * 转会规则：俱乐部肯不肯放人、AI 一赛季最多买几个人、拒绝高价报价后球员的不满。
 *
 * 放人看核心名额、角色、年龄、最近 20 场出场时间与对方给的溢价（报价 / 身价 − 1）：
 * - AI 球队最多保护一名未满 24 岁的真实球星；青训球员不占保护名额；
 * - 其余主力均可谈判：非核心年轻主力（24 岁及以下）至少多给 65%，当打之年主力（25–28 岁）至少多给 50%，老将主力（29 岁及以上）至少多给 30%；
 * - 轮换球员：要的溢价随出场时间涨（10%–40%），年轻的再多 10%；
 * - 冷板凳（最近几乎不上场）：身价多给 5% 就能谈；
 * - 两套阵容缺少替代者时（仍保有一套合法首发），需额外支付高溢价。
 * 达到要价也不是一定成交，溢价越多越容易；同一份报价的结果固定（种子 + 报价决定），换报价才重新判定。
 * 这里只有纯规则，存档读写在 market.ts / transfers.ts。
 *
 * AI 的赛季买人名额按赛季与每日限额放开：S1–S3 每队每赛季最多 5 人，S4 每队最多 10 人，S5 起半个赛季最多 10 人、全季共 20 人；
 * 同时每支 AI 球队每天（按北京时间 22:30 自由市场日界）最多买进 3 人。竞拍、直接签自由球员、挖人均共用该限额（见 aiSeasonBuyLimit）。
 */
import type { AIClubState, AITeam, GameState, Lineup, Player } from './types.ts'
import { caOf } from './ca.ts'
import { isTsubasaPlayer } from './data/tsubasa-specials.ts'
import { derivedRng, splitSeed } from './rng.ts'
import { GAME_DAY_MS, HOUR_MS, KICKOFF_UTC_HOURS, freeMarketDayIndex } from './calendar.ts'

/** S1–S3 赛季里 AI 俱乐部一赛季最多买进几个人（竞拍、直接签自由球员、挖人都算）。 */
export const AI_SEASON_BUY_LIMIT = 5
/** 从这一赛季起（S4）AI 的赛季买人名额放开至 10 人。 */
export const AI_BUY_LIMIT_EXPAND_SEASON = 4
/** S4 每个赛季 AI 俱乐部最多买进的人数。 */
export const AI_SEASON_BUY_LIMIT_EXPANDED = 10
/** 从第 5 赛季（S5）起 AI 改为半程 10 人、全季 20 人。 */
export const AI_HALF_SEASON_BUY_LIMIT_SEASON = 5
export const AI_HALF_SEASON_BUY_LIMIT = 10
export const AI_HALF_SEASON_TOTAL_LIMIT = 20
/** 第 20 轮起进入下半程（38 轮制：1–19 轮为上半程，20–38 轮及休赛为下半程）。 */
export const AI_SECOND_HALF_START_ROUND = 20
/** AI 球队每日（自由市场日周期）最多买进人数。 */
export const AI_DAILY_BUY_LIMIT = 3
/** Maximum number of protected prospects per AI club. */
export const AI_UNTOUCHABLE_LIMIT = 1
export const AI_PROSPECT_MAX_AGE_EXCLUSIVE = 24
/** 非保护年轻主力的起步溢价要求。 */
export const YOUNG_STARTER_PREMIUM = 0.65
/** 看最近多少场的出场时间。 */
export const RECENT_MATCHES = 20
/** 24 岁及以下算年轻球员。 */
export const YOUNG_MAX_AGE = 24
/** 29 岁及以上算老将。 */
export const VETERAN_MIN_AGE = 29
/** 最近出场时间占比低于这个就是冷板凳。 */
export const BENCH_WARMER_SHARE = 0.15
/** 年轻主力最近出场占比低于这个，就不再算“非卖品”。 */
export const YOUNG_STARTER_LOW_SHARE = 0.35
/** 两套阵容缺少替代者时（仍保有一套合法首发），替补球员需要额外支付的高溢价。 */
export const DEPTH_SHORTAGE_PREMIUM = 0.8
/** 报价不低于身价的这个倍数算“高价”（轮换/替补）：拒绝高价报价，球员会短暂不满。 */
export const HIGH_OFFER_RATIO = 1.6
/** 球队主力面对普通溢价报价不会闹情绪；只有极高溢价（不低于身价 1.8 倍）被拒才会短暂不满。 */
export const STARTER_HIGH_OFFER_RATIO = 1.8
/** 不满持续现实小时数（大幅缩短至 4 小时 = 1 轮联赛，避免长期卡死精力恢复）。 */
export const UNHAPPY_HOURS = 4
export const UNHAPPY_MS = UNHAPPY_HOURS * HOUR_MS
export const UNHAPPY_GAME_DAYS = UNHAPPY_MS / GAME_DAY_MS
/** 不满期间精力恢复倍率（保留 50% 恢复速度，而非锁死）。 */
export const UNHAPPY_ENERGY_RATE = 0.5
/** AI 给玩家球队的报价，现实 24 小时内不回复就算拒绝。 */
export const OFFER_RESPONSE_HOURS = 24
export const OFFER_RESPONSE_MS = OFFER_RESPONSE_HOURS * HOUR_MS
export const OFFER_RESPONSE_GAME_DAYS = OFFER_RESPONSE_MS / GAME_DAY_MS
/** 每轮向单个玩家最多生成的新报价数量。 */
export const MAX_OFFERS_PER_ROUND = 1
/** 玩家收件箱同时待处理（pending）的报价总数上限。 */
export const MAX_PENDING_OFFERS = 3
/** 某名球员的报价被拒绝或过期后，全服 AI 在此现实小时数内不再对其报价（48 小时 = 12 轮）。 */
export const OFFER_PLAYER_COOLDOWN_HOURS = 48
export const OFFER_PLAYER_COOLDOWN_MS = OFFER_PLAYER_COOLDOWN_HOURS * HOUR_MS

/** 汇总仍有效的玩家报价为 AI 俱乐部预留的资金。 */
export function collectAIOfferCommitments(
  game: Partial<Pick<GameState, 'transferOffers' | 'roster'>>,
  now: number,
  committed = new Map<string, number>(),
): Map<string, number> {
  for (const offer of game.transferOffers ?? []) {
    if (offer.status !== 'pending' || offer.expiresAt <= now) continue
    if (game.roster && !game.roster.some((player) => player.id === offer.playerId)) continue
    committed.set(offer.clubId, (committed.get(offer.clubId) ?? 0) + offer.amount)
  }
  return committed
}

export type SquadStatus = 'key' | 'rotation' | 'fringe'
export type AgeBand = 'young' | 'prime' | 'veteran'

export const SQUAD_STATUS_LABELS: Record<SquadStatus, string> = { key: '主力', rotation: '轮换', fringe: '冷板凳' }
export const AGE_BAND_LABELS: Record<AgeBand, string> = { young: '年轻', prime: '当打之年', veteran: '老将' }

export type ReleaseAssessment = {
  status: SquadStatus
  ageBand: AgeBand
  age: number
  /** 最近出场时间占比（0–1，按每场 90 分钟算）。 */
  minutesShare: number
  /** 有记录的场次；不足时按阵容角色估算。 */
  recorded: number
  /** 这名球员在首发里。 */
  starter: boolean
  /** 至少要多给多少溢价；null = 非卖品。 */
  requiredPremium: number | null
  /** 俱乐部要价（身价 × (1 + 要求的溢价)，取整到千）；非卖品为 null。 */
  asking: number | null
  value: number
  reasons: string[]
}

export function ageBandOf(age: number): AgeBand {
  if (age <= YOUNG_MAX_AGE) return 'young'
  if (age >= VETERAN_MIN_AGE) return 'veteran'
  return 'prime'
}

/** 没有出场记录时按阵容角色估算：首发几乎踢满，替补偶尔上，名单外不上。 */
function estimatedShare(lineup: Pick<Lineup, 'starters' | 'bench'>, playerId: string): number {
  if (lineup.starters.some((starter) => starter.playerId === playerId)) return 0.92
  if (lineup.bench.includes(playerId)) return 0.12
  return 0
}

/**
 * 最近的出场时间占比。有 5 场以上记录就用记录（最多最近 20 场），否则按阵容角色估算，
 * 记录不够 20 场时用估算补齐。
 */
export function minutesShareOf(minutes: readonly number[] | undefined, lineup: Pick<Lineup, 'starters' | 'bench'>, playerId: string): { share: number; recorded: number } {
  const recent = (minutes ?? []).slice(-RECENT_MATCHES)
  const estimate = estimatedShare(lineup, playerId)
  if (recent.length < 5) return { share: estimate, recorded: recent.length }
  const played = recent.reduce((sum, value) => sum + Math.max(0, Math.min(90, value)) / 90, 0)
  const padded = played + estimate * (RECENT_MATCHES - recent.length)
  return { share: Math.max(0, Math.min(1, padded / RECENT_MATCHES)), recorded: recent.length }
}

const roundPrice = (value: number): number => Math.ceil(value / 1000) * 1000

/** Only real stars under the age limit qualify. Academy graduates are never protected. */
export function aiUntouchableIds(team: Pick<AITeam, 'players'>): Set<string> {
  const ranked = team.players
    .filter(player => (player.age ?? AI_PROSPECT_MAX_AGE_EXCLUSIVE) < AI_PROSPECT_MAX_AGE_EXCLUSIVE
      && (player.starKey || (player.era && player.era !== 'random'))
      && !player.youthOrigin
      && !isTsubasaPlayer(player))
    .map(player => {
      const baseCa = caOf(player.baseAttrs ?? player.attrs, (player.basePositions ?? player.positions).GK > 0)
      return { id: player.id, baseCa, potential: Number.isFinite(player.pa) ? player.pa : baseCa }
    })
    .sort((a, b) => b.potential - a.potential || b.baseCa - a.baseCa || a.id.localeCompare(b.id))
  return new Set(ranked.slice(0, AI_UNTOUCHABLE_LIMIT).map(player => player.id))
}

/** 俱乐部对这名球员的态度：主力/轮换/冷板凳、要价、非卖品。 */
export function assessRelease(input: {
  player: Pick<Player, 'id' | 'age'>
  lineup: Pick<Lineup, 'starters' | 'bench'>
  minutes?: readonly number[]
  value: number
  /** 对方两套阵容缺少该位置替代者：可卖，但需要额外高额溢价。 */
  depthShortage?: boolean
  /** AI selling protection; omit only for the legacy human-club valuation path. */
  untouchable?: boolean
}): ReleaseAssessment {
  const age = input.player.age ?? 24
  const ageBand = ageBandOf(age)
  const starter = input.lineup.starters.some((starter) => starter.playerId === input.player.id)
  const { share, recorded } = minutesShareOf(input.minutes, input.lineup, input.player.id)
  const reasons: string[] = []
  let status: SquadStatus = starter ? 'key' : share < BENCH_WARMER_SHARE ? 'fringe' : 'rotation'
  // 首发但最近上场很少（刚伤愈、刚被换下来）：按轮换算。
  if (status === 'key' && share < 0.5) status = share < BENCH_WARMER_SHARE ? 'fringe' : 'rotation'
  let required: number | null
  if (input.untouchable === true) {
    required = null
    reasons.push(`未满 ${AI_PROSPECT_MAX_AGE_EXCLUSIVE} 岁的真实球星，俱乐部不出售`)
  } else if (status === 'key') {
    if (ageBand === 'young') {
      if (input.untouchable === false) {
        required = YOUNG_STARTER_PREMIUM
        reasons.push(`年轻主力：至少多给 ${Math.round(YOUNG_STARTER_PREMIUM * 100)}% 才肯放`)
      } else {
        required = null
        reasons.push('年轻主力，俱乐部不卖')
      }
    } else if (ageBand === 'veteran') {
      required = 0.3
      reasons.push(`${age} 岁的主力：至少多给 30% 才肯放`)
    } else {
      required = 0.5
      reasons.push(`当打之年的主力：至少多给 50% 才肯放`)
    }
  } else if (status === 'rotation') {
    required = 0.1 + 0.3 * share + (ageBand === 'young' ? 0.1 : 0)
    reasons.push(`轮换球员，最近出场 ${Math.round(share * 100)}%：至少多给 ${Math.round(required * 100)}%`)
  } else {
    required = 0.05
    reasons.push('坐冷板凳，身价多给一点就能谈')
  }
  // 年轻主力最近几乎不上场，俱乐部也愿意谈（按轮换算；已被列为队内核心非卖品除外）。
  if (input.untouchable !== true && status === 'key' && ageBand === 'young' && share < YOUNG_STARTER_LOW_SHARE) {
    status = 'rotation'
    required = 0.2 + 0.3 * share
    reasons.splice(0, reasons.length, `年轻主力但最近出场只有 ${Math.round(share * 100)}%：至少多给 ${Math.round(required * 100)}%`)
  }
  if (input.depthShortage && required !== null) {
    required += DEPTH_SHORTAGE_PREMIUM
    reasons.push(`两套阵容缺少替代者：需额外高溢价 +${Math.round(DEPTH_SHORTAGE_PREMIUM * 100)}% 才肯放人`)
  }
  const value = Math.max(0, Math.round(input.value))
  return {
    status,
    ageBand,
    age,
    minutesShare: share,
    recorded,
    starter,
    requiredPremium: required,
    asking: required === null || value <= 0 ? null : roundPrice(value * (1 + required)),
    value,
    reasons,
  }
}

/** 达到要价后俱乐部点头的概率：溢价超出要求越多越容易，冷板凳最好谈。 */
export function releaseChance(assessment: ReleaseAssessment, offer: number): number {
  if (assessment.requiredPremium === null || assessment.asking === null || assessment.value <= 0) return 0
  if (!Number.isSafeInteger(offer) || offer < assessment.asking) return 0
  const premium = offer / assessment.value - 1
  const base = assessment.status === 'fringe' ? 0.8 : assessment.status === 'rotation' ? 0.55 : 0.45
  return Math.max(0, Math.min(0.97, base + (premium - assessment.requiredPremium) * 2.5))
}

/** 俱乐部放不放人：同一份报价结果固定，换报价才重新判定。 */
export function releaseRoll(seed: number, playerId: string, offer: number, chance: number): boolean {
  if (!(chance > 0)) return false
  if (chance >= 0.97) return true
  return derivedRng(splitSeed(seed, 'club-release'), playerId, offer).chance(chance)
}

/* ---------- AI 一赛季的买人名额 ---------- */

/**
 * AI 一赛季最多可买几个人：S1–S3 每队 5 人，S4 每队 10 人，从第 5 赛季（S5）起半个赛季 10 人、全季共 20 人。
 * 传 `round` 且处于 S5+ 上半程（< 第 20 轮）时返回上半程限额 10；未传 `round` 返回整季上限。
 */
export function aiSeasonBuyLimit(season: number, round?: number): number {
  if (!Number.isFinite(season) || season < AI_BUY_LIMIT_EXPAND_SEASON) return AI_SEASON_BUY_LIMIT
  if (season < AI_HALF_SEASON_BUY_LIMIT_SEASON) return AI_SEASON_BUY_LIMIT_EXPANDED
  if (round !== undefined && Number.isFinite(round) && round < AI_SECOND_HALF_START_ROUND) return AI_HALF_SEASON_BUY_LIMIT
  return AI_HALF_SEASON_TOTAL_LIMIT
}

export function aiBuyHalfOf(round = 1): 1 | 2 {
  return Number.isFinite(round) && round >= AI_SECOND_HALF_START_ROUND ? 2 : 1
}

export function aiBuyDayOf(now = Date.now(), clockShift = 0): number {
  return freeMarketDayIndex(now + clockShift)
}

/** 仅传轮次而未传现实时间戳的离线循环（每 6 轮折算 1 天），保证多轮推进与测试不受同一现实时间戳卡死。 */
export function aiBuyDayForRound(round = 1, now?: number, clockShift = 0): number {
  return now !== undefined ? aiBuyDayOf(now, clockShift) : Math.floor(Math.max(0, round - 1) / KICKOFF_UTC_HOURS.length)
}

export function aiBuysUsed(state: Pick<AIClubState, 'transfers'> | undefined, season: number): number {
  return state?.transfers?.season === season ? state.transfers.bought : 0
}

export function aiHalfBuysUsed(state: Pick<AIClubState, 'transfers'> | undefined, season: number, half: 1 | 2): number {
  const transfers = state?.transfers
  if (!transfers || transfers.season !== season) return 0
  if (transfers.half === half) return transfers.halfBought ?? 0
  if (transfers.half === undefined) {
    return half === 1 ? transfers.bought : Math.max(0, transfers.bought - AI_HALF_SEASON_BUY_LIMIT)
  }
  return half === 2 ? 0 : transfers.bought
}

export function aiDayBuysUsed(
  state: Pick<AIClubState, 'transfers'> | undefined,
  day: number,
  season?: number,
): number {
  const transfers = state?.transfers
  if (!transfers || transfers.day === undefined) return 0
  const used = transfers.dayBought ?? 0
  if (transfers.day === day) return used
  if (day < transfers.day) return 0
  // 同赛季内（或未指定赛季）将超额占用的当日名额顺延扣减到次日及后续交易日；跨赛季不结转欠账。
  if (season !== undefined && transfers.season !== season) return 0
  const elapsedDays = day - transfers.day
  return Math.max(0, used - elapsedDays * AI_DAILY_BUY_LIMIT)
}

export type AIBuyCheckOptions = {
  round?: number
  day?: number
}

/** 仅检查当前周期（整季 / S5+ 半程）剩余买人名额，不含每日 3 人限制（供设施留底等资金规划使用）。 */
export function aiPeriodBuysLeft(
  state: Pick<AIClubState, 'transfers'> | undefined,
  season: number,
  pending = 0,
  round?: number,
): number {
  const seasonLeft = aiSeasonBuyLimit(season) - aiBuysUsed(state, season) - pending
  if (!Number.isFinite(season) || season < AI_HALF_SEASON_BUY_LIMIT_SEASON) return Math.max(0, seasonLeft)
  const half = aiBuyHalfOf(round ?? 1)
  const halfLeft = AI_HALF_SEASON_BUY_LIMIT - aiHalfBuysUsed(state, season, half) - pending
  return Math.max(0, Math.min(seasonLeft, halfLeft))
}

export function aiDailyBuysLeft(
  state: Pick<AIClubState, 'transfers'> | undefined,
  pending = 0,
  day = aiBuyDayOf(),
  season?: number,
): number {
  return Math.max(0, AI_DAILY_BUY_LIMIT - aiDayBuysUsed(state, day, season) - pending)
}

/** 还能买几个人（同时受整季 / S5+ 半程与每日 3 人限制约束；pending = 正领先竞拍等在途占用）。 */
export function aiBuysLeft(
  state: Pick<AIClubState, 'transfers'> | undefined,
  season: number,
  pending = 0,
  options?: AIBuyCheckOptions,
): number {
  const periodLeft = aiPeriodBuysLeft(state, season, pending, options?.round)
  const day = options?.day ?? aiBuyDayOf()
  const dailyLeft = aiDailyBuysLeft(state, pending, day, season)
  return Math.max(0, Math.min(periodLeft, dailyLeft))
}

export function noteAIBuy(
  state: AIClubState,
  season: number,
  options?: AIBuyCheckOptions,
): void {
  const half = aiBuyHalfOf(options?.round ?? 1)
  const day = options?.day ?? aiBuyDayOf()
  const seasonUsed = aiBuysUsed(state, season)
  const halfUsed = aiHalfBuysUsed(state, season, half)
  const dayUsed = aiDayBuysUsed(state, day, season)
  state.transfers = {
    season,
    bought: seasonUsed + 1,
    ...(Number.isFinite(season) && season >= AI_HALF_SEASON_BUY_LIMIT_SEASON ? { half, halfBought: halfUsed + 1 } : {}),
    day,
    dayBought: dayUsed + 1,
  }
}

/* ---------- 不满 ---------- */

/** 拒绝高价报价后球员短暂不满：之后 4 小时内精力恢复降至 50%。连续拒绝会把时间续满，不叠加。 */
export function makeUnhappy(player: Player, reason: string, now: number): void {
  const until = now + UNHAPPY_MS
  player.unhappy = { until: Math.max(player.unhappy?.until ?? 0, until), reason }
}

/**
 * [from, to] 这段时间的精力恢复倍率：落在不满期间的那部分按 UNHAPPY_ENERGY_RATE（50%）算。
 * 不满已经过去就顺手清掉。
 */
export function energyRateFactor(player: Player, from: number, to: number): number {
  const until = player.unhappy?.until
  if (until === undefined) return 1
  if (until <= to) delete player.unhappy
  if (!(to > from) || until <= from) return 1
  const unhappyPart = (Math.min(until, to) - from) / (to - from)
  return unhappyPart * UNHAPPY_ENERGY_RATE + (1 - unhappyPart)
}
