import { aiRecruitmentAvailable, type AITeamAvailability } from './ai-competitiveness.ts'
import { analyzeAIDepth } from './ai-depth.ts'
import { aiCommittedFunds, type AITransferCommitment } from './ai-transfer-commitments.ts'
import { caOf, PLAYABLE_PROFICIENCY } from './ca.ts'
import { FORMATIONS } from './data/formations.ts'
import { detailedPositionValue, effectiveSlotPosition } from './detailed-positions.ts'
import { repairAIStartingLineup } from './squad.ts'
import { AI_BUY_RESERVE_START_SEASON, aiBuyDayOf, aiBuysLeft, aiBuysUsed } from './transfer-rules.ts'
import { summarizeAISquadStats } from './ai-club.ts'
import type { AIClubState, AITeam, Player, SeasonState } from './types.ts'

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
  team: Pick<AITeam, 'players' | 'lineup'>
  state: AIClubState
  season: number
  settledRound?: number
  now: number
  /** 可选自由市场交易日（用于每日 3 人限额判断，缺省按 now 计算）。 */
  buyDay?: number
  /** 玩家接受待回复报价时允许透支当日 3 人限额（顺延次日扣减），仅受半程/总名额约束。 */
  ignoreDailyLimit?: boolean
  availability?: AITeamAvailability
  commitments?: readonly AITransferCommitment[]
}

export function aiRecruitmentContext({ team, state, season, settledRound, now, buyDay, ignoreDailyLimit = false, availability, commitments = [] }: RecruitmentInput) {
  const usesPriorities = season >= AI_BUY_RESERVE_START_SEASON
  const roundKnown = settledRound !== undefined && Number.isFinite(settledRound)
  // 旧档缺阶段时保留普通额度；缺任一账本或阶段时关闭紧急预留资格。
  const round = roundKnown ? settledRound : usesPriorities ? 0 : undefined
  const day = buyDay ?? aiBuyDayOf(now)
  const availabilityKnown = availability?.known === true
  const books = availability ?? { injuries: {}, suspensions: {} }
  const current = [...new Map(team.players.map(player => [player.id, player])).values()]
  // 旧档已付款但尚未入队的签约只占阵容位置，支出与已用名额已经记在账上。
  const incoming = [...commitments.map(item => item.player), ...(state.signings ?? [])]
  const projected = [...new Map([...incoming, ...current].map(player => [player.id, player])).values()]
  const projectedIds = new Set(projected.map(player => player.id))
  const isAvailable = (player: Player, longTerm = false) => aiRecruitmentAvailable(player, books, now, longTerm)
  const currentAvailable = current.filter(player => isAvailable(player))
  const projectedAvailable = projected.filter(player => isAvailable(player))
  const currentLong = current.filter(player => isAvailable(player, true))
  const projectedLong = projected.filter(player => isAvailable(player, true))
  const currentStarting = analyzeAIDepth({ ...team, players: currentAvailable }, 1)
  const projectedStarting = analyzeAIDepth({ ...team, players: projectedAvailable }, 1)
  const emergencyStarting = analyzeAIDepth({ ...team, players: projectedLong }, 1)
  const currentDepth = analyzeAIDepth({ ...team, players: usesPriorities ? currentLong : current }, AI_RECRUITMENT_POLICY.coverageWithBackups)
  const depth = analyzeAIDepth({ ...team, players: usesPriorities ? projectedLong : projected }, AI_RECRUITMENT_POLICY.coverageWithBackups)
  const committedFunds = aiCommittedFunds(commitments)
  const ordinaryBuysLeft = aiBuysLeft(state, season, commitments.length, { round, day, reserve: true, ignoreDaily: ignoreDailyLimit })
  const fillsStarting = (player: Player) => isAvailable(player) && projectedStarting.improves(player)
  const maxBuysLeft = usesPriorities && roundKnown && availabilityKnown && projectedStarting.missing && emergencyStarting.missing
    ? aiBuysLeft(state, season, commitments.length, { round, day, reserve: true, emergency: true, ignoreDaily: ignoreDailyLimit })
    : ordinaryBuysLeft
  const buysLeft = (player: Player) => {
    const emergency = maxBuysLeft > ordinaryBuysLeft && fillsStarting(player) && emergencyStarting.improves(player)
    return emergency ? maxBuysLeft : ordinaryBuysLeft
  }
  return {
    team, usesPriorities, availabilityKnown, settledRoundKnown: roundKnown, settledRound: round,
    season, balance: state.economy.balance, seasonTargetCap: state.ffp?.seasonTargetCap,
    current, projected, projectedIds, projectedAvailable, isAvailable,
    currentStarting, projectedStarting, currentDepth, depth, fillsStarting,
    squadStats: summarizeAISquadStats(projected),
    commitments, committedFunds, availableBudget: state.economy.balance - committedFunds,
    spentSlots: aiBuysUsed(state, season), ordinaryBuysLeft, maxBuysLeft, buysLeft,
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
  const ambitiousRich = context.season >= 5 && (
    (context.seasonTargetCap !== undefined && context.seasonTargetCap >= 980_000)
    || context.balance >= 80_000_000
  )
  return candidates.flatMap((candidate): { candidate: T; priority?: AIRecruitmentPriority; improvement: number }[] => {
    const { player, ca } = candidate
    if (context.projectedIds.has(player.id)) return []
    if (!context.usesPriorities) return [{ candidate, improvement: ca }]
    if (context.fillsStarting(player)) return [{ candidate, priority: 'starter', improvement: 1 }]
    if (context.currentStarting.improves(player) && context.projectedStarting.missing < context.currentStarting.missing) return []
    if (context.isAvailable(player, true) && context.depth.improves(player)) return [{ candidate, priority: 'backup', improvement: 1 }]
    if (context.currentDepth.improves(player) && context.depth.missing < context.currentDepth.missing) return []
    if (!context.isAvailable(player)) return []
    const matching = starters.filter(slot => (player.positions.GK > 0) === (slot.position === 'GK')
      && detailedPositionValue(player, slot.position) >= PLAYABLE_PROFICIENCY)
    const upgrade = Math.max(0, ...matching.map(slot => ca - slot.ca))
    const isStar = Boolean(player.starKey || (player.era && player.era !== 'random'))
    const richUpgradeOk = ambitiousRich && isStar && matching.some(slot =>
      ca - slot.ca >= 3 || (!slot.star && ca >= slot.ca - 3) || (slot.age >= 29 && (player.age ?? 24) <= 26 && ca >= slot.ca - 3))
    if (!richUpgradeOk && upgrade < Math.max(AI_RECRUITMENT_POLICY.minimumUpgradeCa, ca * AI_RECRUITMENT_POLICY.minimumUpgradeRatio)) return []
    return [{ candidate, priority: 'upgrade', improvement: Math.max(upgrade, richUpgradeOk ? 4 : 0) }]
  }).sort((a, b) => (a.priority && b.priority ? priorityOrder[a.priority] - priorityOrder[b.priority] : 0)
    || b.improvement - a.improvement || a.candidate.price - b.candidate.price || a.candidate.player.id.localeCompare(b.candidate.player.id))
}
