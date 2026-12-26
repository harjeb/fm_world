import { aiRecruitmentAvailable, type AITeamAvailability } from './ai-competitiveness.ts'
import { analyzeAIDepth, analyzeAINaturalDepth, analyzeAIPositionBalance, playerPrimaryBucket, type AIDepth, type AIPositionBalance } from './ai-depth.ts'
import { isTycoonActive, tycoonWeakestPositions } from './ai-tycoon.ts'
import { aiCommittedFunds, type AITransferCommitment } from './ai-transfer-commitments.ts'
import { caOf, PLAYABLE_PROFICIENCY } from './ca.ts'
import { FORMATIONS } from './data/formations.ts'
import { detailedPositionValue, effectiveSlotPosition } from './detailed-positions.ts'
import { AI_TARGET_SQUAD, repairAIStartingLineup } from './squad.ts'
import { AI_BUY_RESERVE_START_SEASON, aiBuyDayOf, aiBuysLeft, aiBuysUsed, aiSaleReplacementCreditsOf } from './transfer-rules.ts'
import { AI_FILL_MIN_CA, primaryPosition, summarizeAISquadStats } from './ai-club.ts'
import type { AIClubState, AITeam, Player, SeasonState, TierId } from './types.ts'

export const AI_RECRUITMENT_POLICY = {
  // 每个战术槽位需要一个独立备选，包括门将；优先级按修复一套或两套阵容的覆盖率区分。
  coverageWithBackups: 2,
  // 升级必须达到两者中的较高值，比较候选和同一战术槽位首发的原始 CA。
  minimumUpgradeCa: 12,
  minimumUpgradeRatio: 0.04,
} as const

export type AIRecruitmentPriority = 'starter' | 'backup' | 'upgrade'

export function settledLocalRecruitmentRound(season: Pick<SeasonState, 'fixtures'>): number {
  let settled = 0
  for (let round = 1; round <= 38; round++) {
    const fixtures = season.fixtures.filter(fixture => fixture.round === round)
    if (!fixtures.length || !fixtures.every(fixture => fixture.played && fixture.score)) break
    settled = round
  }
  return settled
}

type RecruitmentInput = {
  team: Pick<AITeam, 'players' | 'lineup'> & { tier?: TierId }
  state: AIClubState
  season: number
  tier?: TierId
  settledRound?: number
  now: number
  /** 可选自由市场交易日（用于每日 3 人限额判断，缺省按 now 计算）。 */
  buyDay?: number
  /** 玩家接受待回复报价时允许透支当日 3 人限额（顺延次日扣减），仅受半程/总名额约束。 */
  ignoreDailyLimit?: boolean
  availability?: AITeamAvailability
  commitments?: readonly AITransferCommitment[]
}

export function aiRecruitmentContext({ team, state, season, tier, settledRound, now, buyDay, ignoreDailyLimit = false, availability, commitments = [] }: RecruitmentInput) {
  const clubTier: TierId | undefined = tier ?? team.tier
  const usesPriorities = season >= AI_BUY_RESERVE_START_SEASON
  const roundKnown = settledRound !== undefined && Number.isFinite(settledRound)
  // 旧档缺阶段时保留普通额度；缺任一账本或阶段时关闭紧急预留资格。
  const round = roundKnown ? settledRound : usesPriorities ? 0 : undefined
  const day = buyDay ?? aiBuyDayOf(now)
  const availabilityKnown = availability?.known === true
  const books = availability ?? { injuries: {}, suspensions: {} }
  const current = [...new Map(team.players.map(player => [player.id, player])).values()]
  // 旧档已付款但尚未入队的签约只占阵容位置，支出与已用名额已经记在账上。
  const signings = state.signings ?? []
  const projected = commitments.length === 0 && signings.length === 0
    ? current
    : [...new Map([...commitments.map(item => item.player), ...signings, ...current].map(player => [player.id, player])).values()]
  const projectedIds = new Set(projected.map(player => player.id))
  const isAvailable = (player: Player, longTerm = false) => aiRecruitmentAvailable(player, books, now, longTerm)
  let hasBooks = false
  for (const _ in books.injuries) { hasBooks = true; break }
  if (!hasBooks) for (const _ in books.suspensions) { hasBooks = true; break }

  // 伤停筛选与深度图匹配按需懒算并复用相同名单的结果，避免额度为 0 或无伤停时重复 5 次二分图匹配与全队估值。
  let cachedCurrentAvailable: Player[] | undefined
  let cachedProjectedAvailable: Player[] | undefined
  let cachedCurrentLong: Player[] | undefined
  let cachedProjectedLong: Player[] | undefined
  const getCurrentAvailable = (): Player[] => {
    if (cachedCurrentAvailable) return cachedCurrentAvailable
    if (!hasBooks) return (cachedCurrentAvailable = current)
    const filtered = current.filter(player => isAvailable(player))
    cachedCurrentAvailable = filtered.length === current.length ? current : filtered
    if (cachedCurrentAvailable === current) cachedCurrentLong = current
    return cachedCurrentAvailable
  }
  const getProjectedAvailable = (): Player[] => {
    if (cachedProjectedAvailable) return cachedProjectedAvailable
    if (projected === current) return (cachedProjectedAvailable = getCurrentAvailable())
    if (!hasBooks) return (cachedProjectedAvailable = projected)
    const filtered = projected.filter(player => isAvailable(player))
    cachedProjectedAvailable = filtered.length === projected.length ? projected : filtered
    if (cachedProjectedAvailable === projected) cachedProjectedLong = projected
    return cachedProjectedAvailable
  }
  const getCurrentLong = (): Player[] => {
    if (cachedCurrentLong) return cachedCurrentLong
    if (!hasBooks) return (cachedCurrentLong = current)
    const filtered = current.filter(player => isAvailable(player, true))
    cachedCurrentLong = filtered.length === current.length ? current : filtered
    return cachedCurrentLong
  }
  const getProjectedLong = (): Player[] => {
    if (cachedProjectedLong) return cachedProjectedLong
    if (projected === current) return (cachedProjectedLong = getCurrentLong())
    if (!hasBooks) return (cachedProjectedLong = projected)
    const filtered = projected.filter(player => isAvailable(player, true))
    cachedProjectedLong = filtered.length === projected.length ? projected : filtered
    return cachedProjectedLong
  }

  const depthCache1: Array<{ players: Player[]; result: AIDepth }> = []
  const depthCache2: Array<{ players: Player[]; result: AIDepth }> = []
  const samePlayers = (a: Player[], b: Player[]) => a === b || (a.length === b.length && a.every((p, i) => p === b[i]))
  const getDepth = (players: Player[], copies: 1 | 2): AIDepth => {
    const cache = copies === 1 ? depthCache1 : depthCache2
    for (let i = 0; i < cache.length; i++) {
      if (samePlayers(cache[i].players, players)) return cache[i].result
    }
    const result = analyzeAIDepth({ ...team, players }, copies)
    cache.push({ players, result })
    return result
  }
  const getCurrentStarting = () => getDepth(getCurrentAvailable(), 1)
  const getProjectedStarting = () => getDepth(getProjectedAvailable(), 1)
  const getEmergencyStarting = () => getDepth(getProjectedLong(), 1)
  const getCurrentDepth = () => getDepth(usesPriorities ? getCurrentLong() : current, AI_RECRUITMENT_POLICY.coverageWithBackups)
  const getProjectedDepth = () => getDepth(usesPriorities ? getProjectedLong() : projected, AI_RECRUITMENT_POLICY.coverageWithBackups)

  const tycoonActive = isTycoonActive(state, season)
  const tycoonFocusPositions: string[] = tycoonActive ? tycoonWeakestPositions(projected) : []
  const committedFunds = aiCommittedFunds(commitments)
  const ordinaryBuysLeft = aiBuysLeft(state, season, commitments.length, { round, day, reserve: true, ignoreDaily: ignoreDailyLimit })
  const fillsStarting = (player: Player) => isAvailable(player) && getProjectedStarting().improves(player)
  const emergencyBuysLeft = usesPriorities && roundKnown && availabilityKnown
    ? aiBuysLeft(state, season, commitments.length, { round, day, reserve: true, emergency: true, ignoreDaily: ignoreDailyLimit })
    : ordinaryBuysLeft
  const saleCredits = aiSaleReplacementCreditsOf(state, season)
  const effectiveRound = roundKnown ? settledRound! : (round ?? 1)
  const activeReplacementPositions = new Set(
    (state.replacementNeeds ?? [])
      .filter((item) => item.season === season && item.untilRound >= Math.max(1, effectiveRound))
      .map((item) => item.position),
  )
  const replacementEligible = saleCredits > 0 && (
    projected.length < AI_TARGET_SQUAD
    || activeReplacementPositions.size > 0
    || getProjectedDepth().missing > 0
  )
  const replacementBuysLeft = replacementEligible ? Math.max(0, saleCredits - commitments.length) : 0
  const baseMaxBuysLeft = emergencyBuysLeft > ordinaryBuysLeft && getProjectedStarting().missing && getEmergencyStarting().missing
    ? emergencyBuysLeft
    : ordinaryBuysLeft
  const maxBuysLeft = Math.max(baseMaxBuysLeft, replacementBuysLeft)
  const replacementMatches = (player: Player) =>
    replacementBuysLeft > 0 && (
      projected.length < AI_TARGET_SQUAD
      || activeReplacementPositions.has(primaryPosition(player))
      || (isAvailable(player, true) && getProjectedDepth().improves(player))
    )
  const buysLeft = (player: Player) => {
    const emergency = emergencyBuysLeft > ordinaryBuysLeft && fillsStarting(player) && getEmergencyStarting().improves(player)
    const normal = emergency ? emergencyBuysLeft : ordinaryBuysLeft
    return replacementMatches(player) ? Math.max(normal, replacementBuysLeft) : normal
  }
  const usesReplacementCredit = (player: Player) => replacementMatches(player)
  let cachedSquadStats: ReturnType<typeof summarizeAISquadStats> | undefined
  let cachedNaturalDepth: AIDepth | undefined
  let cachedPositionBalance: AIPositionBalance | undefined
  return {
    team, tier: clubTier, usesPriorities, availabilityKnown, settledRoundKnown: roundKnown, settledRound: round,
    season, balance: state.economy.balance, seasonTargetCap: state.ffp?.seasonTargetCap,
    tycoonActive, tycoonFocusPositions,
    current, projected, projectedIds, saleCredits, activeReplacementPositions,
    get projectedAvailable() { return getProjectedAvailable() },
    isAvailable,
    get currentStarting() { return getCurrentStarting() },
    get projectedStarting() { return getProjectedStarting() },
    get currentDepth() { return getCurrentDepth() },
    get depth() { return getProjectedDepth() },
    get naturalDepth() { return (cachedNaturalDepth ??= analyzeAINaturalDepth({ ...team, players: usesPriorities ? getProjectedLong() : projected }, AI_RECRUITMENT_POLICY.coverageWithBackups)) },
    get positionBalance() { return (cachedPositionBalance ??= analyzeAIPositionBalance({ ...team, players: projected }, season)) },
    fillsStarting,
    get squadStats() { return (cachedSquadStats ??= summarizeAISquadStats(projected, season)) },
    commitments, committedFunds, availableBudget: state.economy.balance - committedFunds,
    spentSlots: aiBuysUsed(state, season), ordinaryBuysLeft, maxBuysLeft, buysLeft, usesReplacementCredit,
  }
}

type RecruitmentContext = ReturnType<typeof aiRecruitmentContext>
type Candidate = { player: Player; price: number; ca: number }

/** 需求优先，随后看实际增加的可用槽位/原始 CA、费用和稳定 ID。 */
export function rankAIRecruitmentCandidates<T extends Candidate>(context: RecruitmentContext, candidates: readonly T[]) {
  const priorityOrder = { starter: 0, backup: 1, upgrade: 2 }
  const projectedLineup = context.usesPriorities
    ? repairAIStartingLineup({ ...context.team, players: context.projectedAvailable }).lineup
    : undefined
  const currentPlayers = new Map(context.projectedAvailable.map(player => [player.id, player]))
  const starters = projectedLineup ? FORMATIONS[projectedLineup.formationId].slots.flatMap(slot => {
    const playerId = projectedLineup.starters.find(starter => starter.slotId === slot.id)?.playerId
    const player = playerId ? currentPlayers.get(playerId) : undefined
    const position = effectiveSlotPosition(projectedLineup, slot)
    if (!player || (player.positions.GK > 0) !== (position === 'GK') || detailedPositionValue(player, position) < PLAYABLE_PROFICIENCY) return []
    return [{
      position,
      ca: caOf(player.baseAttrs ?? player.attrs, player.positions.GK > 0),
      age: player.age ?? 24,
      star: Boolean(player.starKey || (player.era && player.era !== 'random')),
    }]
  }) : []
  const eliteStarCount = context.projected.filter((player) =>
    Boolean(player.starKey || (player.era && player.era !== 'random'))
    && caOf(player.baseAttrs ?? player.attrs, (player.basePositions ?? player.positions).GK > 0) >= 260,
  ).length
  const topFlight = context.tier === 'champions' || context.tier === 'division1'
  const ambitiousRich = context.season >= 5 && (
    (context.seasonTargetCap !== undefined && context.seasonTargetCap >= 980_000)
    || context.balance >= 80_000_000
    || (topFlight && context.balance >= 25_000_000)
    || (topFlight && eliteStarCount < 4 && context.balance >= 12_000_000)
  )
  const isFinishedLowYouth = (player: Player, ca: number): boolean => {
    if (!player.youthOrigin) return false
    const dev = player.youthOrigin.development
    const growingTarget = dev && dev.settledAt < dev.endsAt ? dev.targetCa : 0
    return Math.max(ca, growingTarget) < AI_FILL_MIN_CA
  }
  const squadAvgBaseCa = context.projected.length
    ? context.projected.reduce((sum, player) => sum + caOf(player.baseAttrs ?? player.attrs, (player.basePositions ?? player.positions).GK > 0), 0) / context.projected.length
    : AI_FILL_MIN_CA
  const backupMinCa = Math.min(AI_FILL_MIN_CA, Math.max(150, Math.round(squadAvgBaseCa - 45)))
  const naturalDepth = context.usesPriorities ? context.naturalDepth : undefined
  const positionBalance = context.usesPriorities ? context.positionBalance : undefined
  const shortBucketSet = positionBalance ? new Set(positionBalance.shortBuckets) : undefined
  const focusWeakest = new Map<string, number>()
  if (context.tycoonActive) {
    for (const player of context.projected) {
      const pos = primaryPosition(player)
      const baseCa = caOf(player.baseAttrs ?? player.attrs, (player.basePositions ?? player.positions).GK > 0)
      const prev = focusWeakest.get(pos)
      if (prev === undefined || baseCa < prev) focusWeakest.set(pos, baseCa)
    }
  }
  return candidates.flatMap((candidate): { candidate: T; priority?: AIRecruitmentPriority; improvement: number }[] => {
    const { player, ca } = candidate
    if (context.projectedIds.has(player.id)) return []
    if (!context.usesPriorities) return [{ candidate, improvement: ca }]
    const isStar = Boolean(player.starKey || (player.era && player.era !== 'random'))
    const position = primaryPosition(player)
    const tycoonFocus = context.tycoonActive && context.tycoonFocusPositions.includes(position)
    const matchesReplacementPos = context.activeReplacementPositions.has(position)
    const bucket = playerPrimaryBucket(player)
    const fillsNaturalGap = Boolean(
      (naturalDepth && naturalDepth.missing > 0 && naturalDepth.improves(player))
      || (shortBucketSet?.has(bucket)),
    )
    const qualityScore = Math.round(ca) + (isStar ? 18 : 0) + (matchesReplacementPos ? 14 : 0) + (fillsNaturalGap ? 22 : 0) + (tycoonFocus ? 20 : 0)
    if (context.fillsStarting(player)) return [{ candidate, priority: 'starter', improvement: qualityScore }]
    if (context.currentStarting.improves(player) && context.projectedStarting.missing < context.currentStarting.missing) return []
    if (context.isAvailable(player, true) && context.depth.improves(player) && !isFinishedLowYouth(player, ca) && ca >= backupMinCa) {
      return [{ candidate, priority: 'backup', improvement: qualityScore }]
    }
    if (context.currentDepth.improves(player) && context.depth.missing < context.currentDepth.missing) return []
    if (!context.isAvailable(player)) return []
    // 自然位置存在真实短板（例如全队仅 2-3 名正印中场/中锋，但此前被 60 分边锋客串掩盖）：优先按替补补位引进自然位置球员。
    if (fillsNaturalGap && !isFinishedLowYouth(player, ca) && ca >= backupMinCa) {
      return [{ candidate, priority: 'backup', improvement: qualityScore }]
    }
    // 位置冗余囤积拦截：若该位置大类已明显溢出（如囤了 6+ 边锋），禁止继续买同位置普通替补/小幅升级，把预算留给真正短板。
    const hoarded = Boolean(positionBalance?.isHoarded(player))
    const extremeHoard = Boolean(positionBalance && positionBalance.counts[bucket] >= positionBalance.hoardThresholds[bucket] + 2)
    const blockForHoarding = hoarded && (extremeHoard || (positionBalance?.shortBuckets.length ?? 0) > 0)
    if (!blockForHoarding && (context.projected.length < AI_TARGET_SQUAD || context.saleCredits > 0) && matchesReplacementPos && ca >= AI_FILL_MIN_CA) {
      return [{ candidate, priority: 'backup', improvement: qualityScore }]
    }
    if (!blockForHoarding && context.projected.length < AI_TARGET_SQUAD && context.saleCredits > 0 && ca >= AI_FILL_MIN_CA) {
      return [{ candidate, priority: 'backup', improvement: qualityScore }]
    }
    const matching = starters.filter(slot => (player.positions.GK > 0) === (slot.position === 'GK')
      && detailedPositionValue(player, slot.position) >= PLAYABLE_PROFICIENCY)
    const upgrade = Math.max(0, ...matching.map(slot => ca - slot.ca))
    // 若该位置已严重囤积，除非对首发有极显著巨星级提升（>= +35 CA），否则拒绝再囤同位置。
    if (blockForHoarding && upgrade < 35) return []
    const tycoonFocusUpgrade = tycoonFocus
      && ca >= AI_FILL_MIN_CA
      && ca > (focusWeakest.get(position) ?? 0) + 1
    const richUpgradeOk = ambitiousRich && isStar && ca >= 235 && matching.some(slot =>
      (ca >= 245 && ca - slot.ca >= 3)
      || (!slot.star && ca >= slot.ca - 3)
      || (ca >= 245 && slot.age >= 29 && (player.age ?? 24) <= 26 && ca >= slot.ca - 3))
    if (!richUpgradeOk && !tycoonFocusUpgrade && upgrade < Math.max(AI_RECRUITMENT_POLICY.minimumUpgradeCa, ca * AI_RECRUITMENT_POLICY.minimumUpgradeRatio)) return []
    const eliteStarBonus = isStar && ca >= 260 ? Math.round((ca - 250) * 0.6) : 0
    return [{ candidate, priority: 'upgrade', improvement: Math.max(upgrade, richUpgradeOk ? 4 : 0, tycoonFocusUpgrade ? 3 : 0) + eliteStarBonus + (tycoonFocus ? 15 : 0) }]
  }).sort((a, b) => (a.priority && b.priority ? priorityOrder[a.priority] - priorityOrder[b.priority] : 0)
    || (context.tycoonActive
      ? Number(!context.tycoonFocusPositions.includes(primaryPosition(a.candidate.player)))
        - Number(!context.tycoonFocusPositions.includes(primaryPosition(b.candidate.player)))
      : 0)
    || b.improvement - a.improvement || a.candidate.price - b.candidate.price || a.candidate.player.id.localeCompare(b.candidate.player.id))
}
