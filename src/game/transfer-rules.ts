/**
 * 转会规则：俱乐部肯不肯放人、AI 一赛季最多买几个人、拒绝高价报价后球员的不满。
 *
 * 放人看核心名额、角色、年龄、最近 20 场出场时间与对方给的溢价（报价 / 身价 − 1）：
 * - AI 球队最多只保留 1 名未满 24 岁的真实球星作为非卖品（AI_UNTOUCHABLE_LIMIT = 1）；青训/随机人/联动不保护；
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
import { isRealStarValuation } from './pricing.ts'
import type { AIClubState, AITeam, GameState, Lineup, Player, TierId } from './types.ts'
import { caOf } from './ca.ts'
import { isTsubasaPlayer } from './data/tsubasa-specials.ts'
import { isRetiringThisSeason } from './retirement.ts'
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
/** 每支 AI 俱乐部最多保留 1 名未满 24 岁的真实球星作为非卖品。 */
export const AI_UNTOUCHABLE_LIMIT = 1
export const AI_PROSPECT_MAX_AGE_EXCLUSIVE = 24
/** 非核心年轻主力的起步溢价要求（S5 重构：由 65% 下调至 50%）。 */
export const YOUNG_STARTER_PREMIUM = 0.50
export const PRIME_STARTER_PREMIUM = 0.40
export const VETERAN_STARTER_PREMIUM = 0.20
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
/** 两套阵容缺少替代者时（仍保有一套合法首发），替补球员需额外支付的溢价（S5 重构：由 80% 下调至 45%，命中互换直接归 0）。 */
export const DEPTH_SHORTAGE_PREMIUM = 0.45
/** S5 真实 AI 转会成交统一扣除的团结机制与经纪人佣金（直接销毁回收）。 */
export const TRANSFER_SOLIDARITY_TAX_RATE = 0.08
/** 防短炒门槛：持有至少 20 轮或正式赛出场至少 10 场，否则 AI 最高出价封顶买入价 0.85 倍。 */
export const SHORT_FLIP_MIN_ROUNDS = 20
export const SHORT_FLIP_MIN_APPS = 10
/** 免签预签（Bosman）加盟后首个完整赛季 38 轮内禁止高价推荐卖给 AI。 */
export const BOSMAN_LOCK_ROUNDS = 38
/** 单人「向俱乐部推荐」冷却时间（12 小时）。 */
export const OFFER_OUT_COOLDOWN_MS = 12 * HOUR_MS
/** 谈判破裂或拒签冷却时间（12 小时）。 */
export const NEGOTIATION_COOLDOWN_MS = 12 * HOUR_MS
/** AI 分期总债上限占下季基础转播总收入比例。 */
export const INSTALLMENT_DEBT_INCOME_RATIO = 0.40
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
  /** 两套阵容缺少该位置替代者（出售加溢价，非甩卖时拒绝纯租借）。 */
  depthShortage?: boolean
  /** 是否进入 FFP / 清洗折价名单。 */
  fireSale?: boolean
  /** 若已知含解约金，记入评估以便直接触发突破非卖品限制。 */
  releaseClause?: number
  /** 是否已宣布将在当前赛季结束时退役。 */
  retiring?: boolean
  reasons: string[]
}

/** 转会窗口常开。 */
export function transferWindowOpen(_game: Pick<GameState, 'season'>): boolean {
  return true
}

export function ageBandOf(age: number): AgeBand {
  if (age <= YOUNG_MAX_AGE) return 'young'
  if (age >= VETERAN_MIN_AGE) return 'veteran'
  return 'prime'
}

/** 没有出场记录时按阵容角色估算：首发几乎踢满，比赛日替补算常规轮换，大名单外才是冷板凳。 */
function estimatedShare(lineup: Pick<Lineup, 'starters' | 'bench'>, playerId: string): number {
  if (lineup.starters.some((starter) => starter.playerId === playerId)) return 0.92
  if (lineup.bench.includes(playerId)) return 0.20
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

/** 选出 AI 球队未满 24 岁的保护真实球星非卖品（默认最多 AI_UNTOUCHABLE_LIMIT 名）；青训/随机人/联动不占名额。 */
export function aiUntouchableIds(
  team: Pick<AITeam, 'players'>,
  limit = AI_UNTOUCHABLE_LIMIT,
): Set<string> {
  if (limit <= 0 || !team.players?.length) return new Set()
  const ranked = team.players
    .filter(player =>
      (player.age ?? AI_PROSPECT_MAX_AGE_EXCLUSIVE) < AI_PROSPECT_MAX_AGE_EXCLUSIVE
      && (player.starKey || (player.era && player.era !== 'random'))
      && !player.youthOrigin
      && !isTsubasaPlayer(player),
    )
    .map(player => {
      const baseCa = caOf(player.baseAttrs ?? player.attrs, (player.basePositions ?? player.positions).GK > 0)
      return { id: player.id, baseCa, potential: Number.isFinite(player.pa) ? player.pa : baseCa }
    })
    .sort((a, b) => b.potential - a.potential || b.baseCa - a.baseCa || a.id.localeCompare(b.id))
  return new Set(ranked.slice(0, limit).map(player => player.id))
}

/** 俱乐部对这名球员的态度：主力/轮换/冷板凳、动态折扣/溢价、要价、非卖品（含 FFP/合同年/解约金解锁）。 */
export function assessRelease(input: {
  player: Pick<Player, 'id' | 'age' | 'contract' | 'retiringSeason'>
  lineup: Pick<Lineup, 'starters' | 'bench'>
  minutes?: readonly number[]
  value: number
  /** 对方两套阵容缺少该位置替代者：可卖，但需额外溢价（+45%，互换补位可抵消为 0）。 */
  depthShortage?: boolean
  /** 是否属于该 AI 球队核心非卖品。 */
  untouchable?: boolean
  /** AI 处于 FFP 2+ 档或主动清洗名单（放人折扣 -25%）。 */
  fireSale?: boolean
  /** AI 现金流吃紧或触发 FFP 轻微超帽压力（-15%）。 */
  ffpPressure?: boolean
  /** 俱乐部处于降级或 FFP 3–4 档危机（强制解除非卖品保护）。 */
  clubCrisis?: boolean
  /** 当前赛季与轮次，用于判定合同最后一年（-25%）与冬窗最后半年（-40%）自动降价。 */
  seasonIndex?: number
  round?: number
}): ReleaseAssessment {
  const age = input.player.age ?? 24
  const ageBand = ageBandOf(age)
  const starter = input.lineup.starters.some((starter) => starter.playerId === input.player.id)
  const { share, recorded } = minutesShareOf(input.minutes, input.lineup, input.player.id)
  if (input.seasonIndex !== undefined && isRetiringThisSeason(input.seasonIndex, input.player)) {
    return {
      status: starter ? 'key' : share < BENCH_WARMER_SHARE ? 'fringe' : 'rotation',
      ageBand,
      age,
      minutesShare: share,
      recorded,
      starter,
      requiredPremium: null,
      asking: null,
      value: input.value,
      retiring: true,
      reasons: ['已宣布本赛季末退役，退出转会市场'],
    }
  }
  const reasons: string[] = []
  let status: SquadStatus = starter ? 'key' : share < BENCH_WARMER_SHARE ? 'fringe' : 'rotation'
  if (status === 'key' && share < 0.5) status = share < BENCH_WARMER_SHARE ? 'fringe' : 'rotation'

  const remainingSeasons = input.seasonIndex !== undefined && input.player.contract?.expiresSeason !== undefined
    ? input.player.contract.expiresSeason - input.seasonIndex
    : undefined
  const contractExpiringSoon = remainingSeasons !== undefined && remainingSeasons <= 0
  const contractLastYear = remainingSeasons !== undefined && remainingSeasons <= 1
  const releaseClause = input.player.contract?.releaseClause
  const untouchableWaived = Boolean(input.clubCrisis || contractLastYear || (releaseClause && releaseClause > 0))
  const isUntouchable = input.untouchable === true && !untouchableWaived

  let required: number | null
  if (isUntouchable) {
    required = null
    reasons.push(`未满 ${AI_PROSPECT_MAX_AGE_EXCLUSIVE} 岁真实球星保护（每队最多 ${AI_UNTOUCHABLE_LIMIT} 个名额），俱乐部不卖`)
  } else if (status === 'key') {
    if (ageBand === 'young') {
      if (input.untouchable === false || untouchableWaived) {
        required = YOUNG_STARTER_PREMIUM
        reasons.push(`年轻主力：起步多给 ${Math.round(YOUNG_STARTER_PREMIUM * 100)}% 可谈`)
      } else {
        required = null
        reasons.push('年轻主力，俱乐部不卖')
      }
    } else if (ageBand === 'veteran') {
      required = VETERAN_STARTER_PREMIUM
      reasons.push(`${age} 岁老将主力：多给 ${Math.round(VETERAN_STARTER_PREMIUM * 100)}% 愿放行`)
    } else {
      required = PRIME_STARTER_PREMIUM
      reasons.push(`当打主力：至少多给 ${Math.round(PRIME_STARTER_PREMIUM * 100)}% 可谈`)
    }
  } else if (status === 'rotation') {
    required = 0.1 + 0.2 * share + (ageBand === 'young' ? 0.05 : 0)
    reasons.push(`轮换球员（近 20 场出场 ${Math.round(share * 100)}%）：起步溢价 +${Math.round(required * 100)}%`)
  } else {
    required = 0.03
    reasons.push('冷板凳球员，接近原价即可谈判')
  }

  if (!isUntouchable && status === 'key' && ageBand === 'young' && share < YOUNG_STARTER_LOW_SHARE) {
    status = 'rotation'
    required = 0.15 + 0.2 * share
    reasons.splice(0, reasons.length, `年轻主力近期出场仅 ${Math.round(share * 100)}%：按轮换溢价 +${Math.round(required * 100)}%`)
  }
  if (input.depthShortage && required !== null) {
    required += DEPTH_SHORTAGE_PREMIUM
    reasons.push(`两套阵容缺该位置替代者：附加 +${Math.round(DEPTH_SHORTAGE_PREMIUM * 100)}%（可用同位互换抵消归 0）`)
  }
  if (required !== null) {
    if (contractLastYear) {
      const discount = (contractExpiringSoon || (input.round ?? 1) >= 20) ? 0.40 : 0.25
      required -= discount
      reasons.push(`合同进入${discount >= 0.40 ? '最后半年' : '最后 1 季'}：俱乐部降价 -${Math.round(discount * 100)}%`)
    }
    if (input.fireSale) {
      required -= 0.25
      reasons.push('FFP 超帽 / 挂牌清洗特惠：放人折价 -25%')
    } else if (input.ffpPressure) {
      required -= 0.15
      reasons.push('对方财政吃紧 / FFP 承压：放人折价 -15%')
    }
    if (untouchableWaived && input.untouchable) {
      reasons.push(input.clubCrisis ? '俱乐部降级/FFP 危机解除核心锁定' : contractLastYear ? '合同年未续解除核心锁定' : '附带解约金可直达个人谈判')
    }
    required = Math.max(-0.30, required)
  }

  const value = Math.max(0, Math.round(input.value))
  const rawAsking = required === null || value <= 0 ? null : roundPrice(value * (1 + required))
  const asking = rawAsking !== null && releaseClause && releaseClause > 0 ? Math.min(rawAsking, roundPrice(releaseClause)) : rawAsking
  return {
    status,
    ageBand,
    age,
    minutesShare: share,
    recorded,
    starter,
    requiredPremium: required,
    asking,
    value,
    ...(input.depthShortage ? { depthShortage: true } : {}),
    ...(input.fireSale ? { fireSale: true } : {}),
    ...(releaseClause ? { releaseClause } : {}),
    reasons,
  }
}

/** 确定性放人进度（0–1）：达到俱乐部心理底价 `asking` 即 100% 放行至个人条款阶段（废除随机抽签）。 */
export function releaseChance(assessment: ReleaseAssessment, offer: number): number {
  if (assessment.requiredPremium === null || assessment.asking === null || assessment.value <= 0) return 0
  if (!Number.isSafeInteger(offer) || offer <= 0) return 0
  return offer >= assessment.asking ? 1 : Math.max(0, Math.min(0.95, (offer / assessment.asking) * 0.85))
}

/** 确定性放人判定：废除看脸掷骰，达到底价必放行。 */
export function releaseRoll(_seed: number, _playerId: string, _offer: number, chance: number): boolean {
  return chance >= 1
}

/** 短炒 / 免签转卖防套利出价封顶校验，返回允许 AI 支付的最高毛价。 */
export function antiFlipCapForPlayer(
  game: Pick<GameState, 'season' | 'world' | 'appearances'>,
  player: Player,
  effectiveValue: number,
): { maxAllowed: number; blockedReason: string | null } {
  const season = game.world?.seasonIndex ?? game.season?.index ?? 1
  const round = game.season?.round ?? 1
  const globalCap = Math.round(effectiveValue * (isRealStarValuation(player) ? 1.20 : 1.00) / 1_000) * 1_000
  const meta = player.acquiredMeta
  if (!meta) return { maxAllowed: globalCap, blockedReason: null }
  const roundsHeld = Math.max(0, (season - meta.acquiredSeason) * 38 + (round - meta.acquiredRound))
  if (meta.bosman && roundsHeld < BOSMAN_LOCK_ROUNDS) {
    return {
      maxAllowed: Math.round(effectiveValue * 0.50),
      blockedReason: `免签（Bosman）加盟未满 ${BOSMAN_LOCK_ROUNDS} 轮，首季禁止通过推荐/高价卖给 AI 套现`,
    }
  }
  const apps = (game.appearances?.[player.id] ?? []).filter(m => m > 0).length
  if (roundsHeld < SHORT_FLIP_MIN_ROUNDS || apps < SHORT_FLIP_MIN_APPS) {
    const flipCap = Math.max(1_000, Math.round((meta.acquiredFee * 0.85) / 1_000) * 1_000)
    return { maxAllowed: Math.min(globalCap, flipCap), blockedReason: null }
  }
  return { maxAllowed: globalCap, blockedReason: null }
}

/** 计算卖给真实 AI 俱乐部扣除 8% 团结费与佣金后的实际净入账。 */
export function applySolidarityTax(grossAmount: number): { gross: number; tax: number; net: number } {
  const gross = Math.max(0, Math.round(grossAmount))
  const tax = Math.round(gross * TRANSFER_SOLIDARITY_TAX_RATE)
  return { gross, tax, net: gross - tax }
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

/** S5 起，前半程保留的赛季买人名额数（供紧急首发缺位补员，第 19 轮结算后释放）。 */
export const AI_BUY_RESERVE_SLOTS = 2
/** 第 19 轮结算后释放前半程预留名额；第 20 轮锁阵前已生效。 */
export const AI_BUY_RESERVE_RELEASE_ROUND = 19
/** 预留规则从 S5 开始；S1–S4 保持旧规则。 */
export const AI_BUY_RESERVE_START_SEASON = 5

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
  /** 开启 S5 前半程（1–18 轮）2 个紧急补位预留名额（统一引援上下文默认启用）。 */
  reserve?: boolean
  /** 已经由真实首发缺位确认的紧急补位；允许动用预留额度，不增加总/半程上限。 */
  emergency?: boolean
  /** 玩家接受待回复 AI 报价时允许透支当日 3 人限额（顺延次日扣减），仅检查总/半程名额。 */
  ignoreDaily?: boolean
}
export type AIBuyQuotaOptions = AIBuyCheckOptions

/** 当前赛季在指定轮次允许使用的普通额度（S5 起前半程第 1–18 轮为上半程上限 − 2；第 19 轮释放至 10；第 20 轮起开放下半程至 20）。 */
export function aiSeasonBuyLimitForRound(season: number, round?: number): number {
  const full = aiSeasonBuyLimit(season, round)
  if (typeof round !== 'number' || !Number.isFinite(round) || !Number.isFinite(season) || season < AI_BUY_RESERVE_START_SEASON) return full
  return round >= AI_BUY_RESERVE_RELEASE_ROUND ? full : Math.max(0, full - AI_BUY_RESERVE_SLOTS)
}

/** 仅检查当前周期（整季 / S5+ 半程）剩余买人名额，不含每日 3 人限制（供设施留底等资金规划使用）。 */
export function aiPeriodBuysLeft(
  state: Pick<AIClubState, 'transfers'> | undefined,
  season: number,
  pending = 0,
  round?: number,
  options?: Pick<AIBuyCheckOptions, 'reserve' | 'emergency'>,
): number {
  const seasonLeft = aiSeasonBuyLimit(season) - aiBuysUsed(state, season) - pending
  if (!Number.isFinite(season) || season < AI_HALF_SEASON_BUY_LIMIT_SEASON) return Math.max(0, seasonLeft)
  const half = aiBuyHalfOf(round ?? 1)
  const reserveSlots = options?.reserve && !options.emergency && half === 1
    && typeof round === 'number' && Number.isFinite(round) && round < AI_BUY_RESERVE_RELEASE_ROUND
    ? AI_BUY_RESERVE_SLOTS
    : 0
  const halfLeft = AI_HALF_SEASON_BUY_LIMIT - reserveSlots - aiHalfBuysUsed(state, season, half) - pending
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
  const periodLeft = aiPeriodBuysLeft(state, season, pending, options?.round, options)
  if (options?.ignoreDaily) return periodLeft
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
