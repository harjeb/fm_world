import type { Contract, GameState, Player, TierId } from './types.ts'
import { derivedRng, splitSeed } from './rng.ts'
import { caOf } from './ca.ts'
import { wageForPlayer } from './wages.ts'
import { goalCriterionFor, goalSeasonFor } from './satisfaction-goals.ts'

/** 谈判里可以承诺的赛季目标。 */
export type SeasonGoal = 'title' | 'promotion' | 'top-half' | 'survival'
/** 谈判里可以承诺的队内位置。 */
export type SquadRole = 'star' | 'first-team' | 'rotation'

export const SEASON_GOAL_LABELS: Record<SeasonGoal, string> = {
  title: '争冠 / 升级',
  promotion: '冲击上游',
  'top-half': '稳居前半区',
  survival: '保级为主',
}

export const SQUAD_ROLE_LABELS: Record<SquadRole, string> = {
  star: '绝对核心',
  'first-team': '常规首发',
  rotation: '重要轮换',
}

export const TIER_LABELS: Record<TierId, string> = {
  champions: '冠军联赛',
  division1: '精英联赛',
  division2: '先锋联赛',
}

export const TIER_RANK: Record<TierId, number> = { division2: 1, division1: 2, champions: 3 }
export const GOAL_RANK: Record<SeasonGoal, number> = { survival: 1, 'top-half': 2, promotion: 3, title: 4 }
export const ROLE_RANK: Record<SquadRole, number> = { rotation: 1, 'first-team': 2, star: 3 }

/** 球员本人的确定性谈判诉求（废除随机 wantsClubId 盲盒锁）。 */
export type NegotiationDemands = {
  goal: SeasonGoal
  role: SquadRole
  /** 期望踢的理想级别（低级别球队可通过高定位 + 解约金“跳板”达成）。 */
  minTier: TierId | null
  wantsClubId: string | null
  wantsClubName: string | null
  /** 0.7–1.3：个人看重合同与野心的系数。 */
  greed: number
  /** 期望周薪与建议签字费。 */
  expectedWage: number
  expectedSigningFee: number
  /** 跨级低级别掘金时要求加入合理违约金作为跳板。 */
  asksReleaseClause: boolean
}

export type NegotiationAnswers = {
  goal: SeasonGoal
  role: SquadRole
  wage?: number
  signingFee?: number
  years?: number
  releaseClause?: number
}

export type NegotiationInput = {
  demands: NegotiationDemands
  /** 市场估值。 */
  value: number
  /** 对方底价：低于这个数直接免谈。 */
  asking: number
  offer: number
  answers: NegotiationAnswers
  clubTier: TierId
  clubId: string
  /** 博斯曼免签 / 自由市场按基础 CA 计算的硬性最低签字费（与跨级要求取最大值）。 */
  minFreeSigningFee?: number
}

export type NegotiationTerms = {
  /** 0–1 确定性条款满足度（>= 1 即 100% 签字；废除随机失败）。 */
  chance: number
  satisfied: boolean
  reasons: string[]
  hard: string[]
  requiredWage: number
  requiredSigningFee: number
}

export function negotiationKey(player: Pick<Player, 'id' | 'starKey'>): string {
  return player.starKey || player.id
}

/** 这些诉求由球员本人原始 CA、年龄和存档种子确定性决定（已移除 wantsClubId 盲盒惩罚；高龄老将与超新星会按年龄合理下调核心定位与联赛门槛）。 */
export function negotiationDemands(game: Pick<GameState, 'seed' | 'world' | 'season'>, player: Player): NegotiationDemands {
  const rng = derivedRng(splitSeed(game.seed, 'negotiation-demands'), negotiationKey(player))
  const ca = caOf(player.baseAttrs ?? player.attrs, (player.basePositions ?? player.positions).GK > 0)
  const age = typeof player.age === 'number' && Number.isFinite(player.age) ? player.age : 25

  const rawGoal: SeasonGoal = ca >= 262
    ? 'title'
    : ca >= 246
      ? (rng.chance(0.65) ? 'title' : 'promotion')
      : ca >= 230
        ? (rng.chance(0.5) ? 'promotion' : 'top-half')
        : (rng.chance(0.6) ? 'top-half' : 'survival')
  const rawRole: SquadRole = ca >= 252 ? 'star' : ca >= 236 ? 'first-team' : 'rotation'
  const rawMinTier: TierId | null = ca >= 268 ? 'champions' : ca >= 255 ? (rng.chance(0.35) ? 'division1' : null) : null

  // 年龄修正：36+ 岁临近退役的老将即便 290 CA 也接受重要轮换，不再强求核心/顶级联赛；
  // 32–35 岁逐级下调核心定位预期；20 岁及以下年轻小将也适当降低核心与争冠硬门槛。
  let role: SquadRole = rawRole
  if (age >= 36) {
    role = 'rotation'
  } else if (age >= 34) {
    role = rawRole === 'star' ? 'first-team' : (rawRole === 'first-team' && ca < 248 ? 'rotation' : rawRole)
  } else if (age >= 32) {
    role = rawRole === 'star' && ca < 272
      ? 'first-team'
      : (rawRole === 'first-team' && ca < 242 ? 'rotation' : rawRole)
  } else if (age <= 20) {
    role = rawRole === 'star' && ca < 270
      ? 'first-team'
      : (rawRole === 'first-team' && ca < 244 ? 'rotation' : rawRole)
  }

  let goal: SeasonGoal = rawGoal
  if (age >= 36) {
    goal = ca >= 255 ? 'top-half' : 'survival'
  } else if (age >= 34) {
    if (rawGoal === 'title' && ca < 276) goal = 'promotion'
  } else if (age <= 20) {
    if (rawGoal === 'title' && ca < 272) goal = 'promotion'
  }

  let minTier: TierId | null = rawMinTier
  if (age >= 35) {
    minTier = null
  } else if (age >= 33) {
    minTier = rawMinTier === 'champions' ? (ca >= 280 ? 'champions' : 'division1') : null
  } else if (age <= 20) {
    minTier = rawMinTier === 'champions' ? (ca >= 278 ? 'champions' : 'division1') : null
  }

  const greed = 0.75 + rng.int(46) / 100
  const ageWageFactor = age >= 36 ? 0.70 : age >= 34 ? 0.82 : age >= 32 ? 0.90 : 1
  const baseWage = wageForPlayer(player)
  const expectedWage = Math.max(500, Math.round((baseWage * (0.95 + (greed - 0.75) * 0.25) * ageWageFactor) / 50) * 50)
  const expectedSigningFee = Math.round((expectedWage * 38 * 0.15) / 1000) * 1000
  return {
    goal,
    role,
    minTier,
    wantsClubId: null,
    wantsClubName: null,
    greed,
    expectedWage,
    expectedSigningFee,
    asksReleaseClause: Boolean(minTier),
  }
}

/**
 * 确定性个人条款评估（Stage 2）：
 * - 承诺队内定位/赛季目标、周薪（可 80%–150%）、签字费（至多单季年薪 50%，不计入 FFP 帽）、违约金折扣（降周薪诉求 8%–15%）；
 * - 跨级签人不再随机归零，只要定位与出路（合理违约金 + 诚意周薪/签字费）给足即可签约。
 */
export function negotiationTerms(input: NegotiationInput): NegotiationTerms {
  const { demands, value, asking, offer, answers, clubTier } = input
  const reasons: string[] = []
  const hard: string[] = []
  if (!(value > 0) || !(asking > 0) || !Number.isSafeInteger(offer) || offer <= 0) {
    return { chance: 0, satisfied: false, reasons: ['报价无效'], hard: ['报价无效'], requiredWage: demands.expectedWage, requiredSigningFee: 0 }
  }
  if (offer < asking) {
    reasons.push(`对方底价 ${asking.toLocaleString()}，转会费尚未达成一致`)
    return { chance: 0, satisfied: false, reasons, hard: ['报价低于底价'], requiredWage: demands.expectedWage, requiredSigningFee: 0 }
  }

  const myRank = TIER_RANK[clubTier] ?? 1
  const wantRank = demands.minTier ? (TIER_RANK[demands.minTier] ?? 1) : myRank
  const tierGap = Math.max(0, wantRank - myRank)

  // 主动写入合理违约金（≤ 1.8× 身价）可降低球员周薪要求 10%（跨级跳板最高降 15%）。
  const hasSweetReleaseClause = answers.releaseClause !== undefined && answers.releaseClause > 0 && answers.releaseClause <= Math.round(value * 1.85)
  const clauseDiscount = hasSweetReleaseClause ? (tierGap > 0 ? 0.15 : 0.10) : 0
  const tierWageMult = 1 + tierGap * 0.15
  const requiredWage = Math.max(500, Math.round((demands.expectedWage * tierWageMult * (1 - clauseDiscount)) / 50) * 50)
  const tierSigningFee = tierGap > 0 ? Math.max(demands.expectedSigningFee, Math.round(requiredWage * 38 * 0.20 / 1000) * 1000) : 0
  const freeSigningFloor = Math.max(0, Math.round(input.minFreeSigningFee ?? 0))
  const requiredSigningFee = Math.max(tierSigningFee, freeSigningFloor)

  const offeredWage = answers.wage ?? demands.expectedWage
  const offeredSigningFee = answers.signingFee ?? requiredSigningFee

  const goalDiff = GOAL_RANK[answers.goal] - GOAL_RANK[demands.goal]
  const roleDiff = ROLE_RANK[answers.role] - ROLE_RANK[demands.role]

  let score = 0
  if (goalDiff >= 0) {
    score += 0.30 + Math.min(0.08, goalDiff * 0.04)
    reasons.push(`球队目标「${SEASON_GOAL_LABELS[answers.goal]}」符合预期`)
  } else {
    score -= 0.18 + (-goalDiff - 1) * 0.08
    reasons.push(`更希望听到「${SEASON_GOAL_LABELS[demands.goal]}」的建队规划`)
  }

  if (roleDiff >= 0) {
    score += 0.35 + Math.min(0.10, roleDiff * 0.05)
    reasons.push(`定位「${SQUAD_ROLE_LABELS[answers.role]}」满足出场诉求`)
  } else {
    score -= 0.25 + (-roleDiff - 1) * 0.12
    hard.push(`要求至少「${SQUAD_ROLE_LABELS[demands.role]}」定位`)
    reasons.push(`定位「${SQUAD_ROLE_LABELS[answers.role]}」低于他要求的「${SQUAD_ROLE_LABELS[demands.role]}」`)
  }

  const wageRatio = offeredWage / Math.max(500, requiredWage)
  if (wageRatio >= 1) {
    score += 0.35 + Math.min(0.15, (wageRatio - 1) * 0.4)
    reasons.push(`周薪 ${offeredWage.toLocaleString()}/轮 达到要求（≥ ${requiredWage.toLocaleString()}）`)
  } else if (wageRatio >= 0.85) {
    score += 0.20 * (wageRatio - 0.85) / 0.15
    reasons.push(`周薪略低，建议提高至 ${requiredWage.toLocaleString()}/轮 或加入违约金减薪`)
  } else {
    score -= 0.30
    reasons.push(`周薪明显低于期望（要求 ≥ ${requiredWage.toLocaleString()}/轮）`)
  }

  if (offeredSigningFee >= requiredSigningFee && requiredSigningFee > 0) {
    score += 0.08
    reasons.push(
      freeSigningFloor > tierSigningFee
        ? `签字费 ${offeredSigningFee.toLocaleString()} 满足高阶球星免签诉求`
        : `签字费 ${offeredSigningFee.toLocaleString()} 满足跨级加盟诚意`,
    )
  } else if (requiredSigningFee > 0) {
    score -= 0.18
    if (freeSigningFloor > tierSigningFee) {
      hard.push(`高阶球星免签需支付至少 ${requiredSigningFee.toLocaleString()} 签字费`)
      reasons.push(`高基础 CA 球星免签要求一次性签字费 ≥ ${requiredSigningFee.toLocaleString()}`)
    } else {
      hard.push(`低级别跳板需附带至少 ${requiredSigningFee.toLocaleString()} 签字费`)
      reasons.push(`期望踢${TIER_LABELS[demands.minTier!]}：需提供 ${requiredSigningFee.toLocaleString()} 签字费与核心定位`)
    }
  }

  if (tierGap > 0) {
    if (answers.role !== 'star') {
      score -= 0.25
      hard.push(`跨级挖角要求「${SQUAD_ROLE_LABELS.star}」核心承诺`)
      reasons.push(`当前级别低于${TIER_LABELS[demands.minTier!]}，需承诺「绝对核心」并附违约金作为跳板`)
    } else if (!hasSweetReleaseClause) {
      score -= 0.15
      reasons.push(`建议写入合理违约金（≤ ${Math.round(value * 1.8).toLocaleString()}）作为高一级跳板保障`)
    } else {
      score += 0.10
      reasons.push(`已设合理违约金跳板，降低周薪诉求 15%`)
    }
  } else if (hasSweetReleaseClause) {
    reasons.push('合理违约金条款降低周薪诉求 10%')
  }

  const clamped = Math.max(0, Math.min(1, score))
  const satisfied = clamped >= 0.999 || (goalDiff >= 0 && roleDiff >= 0 && offeredWage >= requiredWage && offeredSigningFee >= requiredSigningFee && (tierGap === 0 || (answers.role === 'star' && (hasSweetReleaseClause || wageRatio >= 1.15))))
  return {
    chance: satisfied ? 1 : Number(clamped.toFixed(3)),
    satisfied,
    reasons,
    hard,
    requiredWage,
    requiredSigningFee,
  }
}

/** 确定性个人条款通过判定（不再随机丢骰子）。 */
export function negotiationRoll(
  _seed: number,
  _player: Player,
  _offer: number,
  _answers: NegotiationAnswers,
  chance: number,
): boolean {
  return chance >= 0.999
}

/** 失败时给出清晰可执行的原因与建议。 */
export function negotiationFailure(input: NegotiationInput, terms: NegotiationTerms): string {
  const { demands, answers, offer, asking } = input
  if (offer < asking) return `报价低于底价 ${asking.toLocaleString()}，对方拒绝开启谈判。`
  if (ROLE_RANK[answers.role] < ROLE_RANK[demands.role]) {
    return `他要求「${SQUAD_ROLE_LABELS[demands.role]}」定位，「${SQUAD_ROLE_LABELS[answers.role]}」未能满足条件。`
  }
  if (GOAL_RANK[answers.goal] < GOAL_RANK[demands.goal]) {
    return `他希望听到的建队目标是「${SEASON_GOAL_LABELS[demands.goal]}」。`
  }
  if ((answers.wage ?? demands.expectedWage) < terms.requiredWage) {
    return `当前周薪未达他要求的 ${terms.requiredWage.toLocaleString()}/轮（可加薪或加入合理违约金抵减周薪）。`
  }
  if (terms.hard.length > 0) return terms.hard[0]
  return '条款尚差一点火候：请调高周薪/签字费或补全违约金条款后再试。'
}

/** 签约承诺 15 轮履约检查辅助；轮换与培养定位同样持久化，赛季目标按具体条件保存。 */
export function createContractPromise(
  role: SquadRole | 'prospect',
  seasonIndex: number,
  round: number,
  options?: {
    goal?: SeasonGoal
    tier?: TierId | null
    teamCount?: number
    competitionId?: string
    remainingMatches?: number
    goalSeason?: number
  },
): Contract['promise'] | undefined {
  if (role !== 'star' && role !== 'first-team' && role !== 'rotation' && role !== 'prospect') return undefined
  if (!Number.isSafeInteger(seasonIndex) || seasonIndex < 1 || !Number.isSafeInteger(round) || round < 1) return undefined
  const promise: NonNullable<Contract['promise']> = {
    role,
    startSeason: seasonIndex,
    startRound: round,
    targetRounds: 15,
    playedRounds: 0,
    eligibleRounds: 0,
  }
  if (options?.goal) {
    const remaining = options.remainingMatches ?? 38
    const season = options.goalSeason ?? goalSeasonFor(remaining, seasonIndex)
    const teamCount = options.teamCount ?? 20
    promise.goal = {
      option: options.goal,
      criterion: goalCriterionFor(options.goal, options.tier ?? null, teamCount),
      season,
      competitionId: options.competitionId ?? 'league',
      rulesVersion: 1,
    }
  }
  return promise
}
