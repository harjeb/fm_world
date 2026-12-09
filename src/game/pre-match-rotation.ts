import { matchPlayerCa } from './ai-tactics.ts'
import { PLAYABLE_PROFICIENCY } from './ca.ts'
import { FORMATIONS } from './data/formations.ts'
import { slotPositionValue } from './detailed-positions.ts'
import type { AutoSubPlan, AutoSubPreferBy, Lineup, Player, PreMatchSlotRotationRule } from './types.ts'

export const PRE_MATCH_DEFAULT_PRIORITY = 3
export const PRE_MATCH_MAX_CANDIDATES = 5
/** 玩家手动指定的候选顺位允许稍宽的客串熟练度（≥ 60），避免主动指定多面手被 80 卡死；自动兜底仍要求 ≥ 80。 */
export const PRE_MATCH_EXPLICIT_MIN_PROFICIENCY = 60

const validPreMatchThreshold = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 1 && value <= 99

/** 判断赛前轮换计划是否处于激活状态（全局阈值 / 单槽位阈值 / 伤病自动顶替任一生效即可）。 */
export function hasPreMatchRotation(plan: AutoSubPlan | undefined): boolean {
  if (!plan) return false
  if (validPreMatchThreshold(plan.preMatchStaminaBelow)) return true
  if (plan.preMatchReplaceInjured) return true
  return Boolean(plan.preMatchSlotRules?.some((rule) => validPreMatchThreshold(rule.staminaBelow)))
}

/** 为停赛首发补人时保留其他首发、职责与整套战术；此改动只用于本场快照。 */
export function repairSuspendedLineup(
  roster: Player[], lineup: Lineup, suspended: ReadonlySet<string>, unavailable: ReadonlySet<string>,
): Lineup {
  const result = structuredClone(lineup)
  result.bench = result.bench.filter((id) => !suspended.has(id))
  const occupied = new Set(result.starters.filter((starter) => !suspended.has(starter.playerId)).map((starter) => starter.playerId))
  const slots = FORMATIONS[result.formationId]?.slots ?? []
  for (const starter of result.starters) {
    if (!suspended.has(starter.playerId)) continue
    const slot = slots.find((item) => item.id === starter.slotId)
    if (!slot) continue
    const bench = new Set(result.bench)
    const candidates = roster.filter((player) => !suspended.has(player.id) && !occupied.has(player.id))
      .sort((a, b) => {
        const typeFit = (player: Player) => slot.position === 'GK' ? player.positions.GK > 0 : player.positions.GK <= 0
        return Number(!unavailable.has(b.id)) - Number(!unavailable.has(a.id))
          || Number(typeFit(b)) - Number(typeFit(a))
          || Number(slotPositionValue(b, slot) >= PLAYABLE_PROFICIENCY) - Number(slotPositionValue(a, slot) >= PLAYABLE_PROFICIENCY)
          || Number(bench.has(b.id)) - Number(bench.has(a.id))
          || slotPositionValue(b, slot) - slotPositionValue(a, slot)
          || (b.condition ?? 100) - (a.condition ?? 100)
      })
    const replacement = candidates[0]
    if (!replacement) continue
    starter.playerId = replacement.id
    occupied.add(replacement.id)
    result.bench = result.bench.filter((id) => id !== replacement.id)
  }
  return result
}

export type PreMatchRotateOptions = {
  /** S5+ 正式联赛允许出场的 FFP 合资格球员 ID 集合（传入时绝不从大名单拉入未注册成年球员）。 */
  eligibleIds?: ReadonlySet<string>
}

/**
 * 赛前自动轮换：
 * - 支持全局体能阈值、按首发槽位独立体能阈值（或 null 锁定）、槽位抢人优先级（1 最高 – 5 最低）、
 *   每位置 1→N 替补候选顺位、伤病首发自动顶替、替补席/全队大名单可选池与兜底挑人偏好；
 * - 未配置新字段时与旧版行为 100% 一致；绝不修改输入参数。
 */
export function rotatePreMatch(
  roster: Player[],
  lineup: Lineup,
  plan: AutoSubPlan | undefined,
  unavailable: ReadonlySet<string> = new Set(),
  options?: PreMatchRotateOptions,
): { lineup: Lineup; autoSubs: AutoSubPlan | undefined; changes: { outId: string; inId: string; slotId: string }[] } {
  const result = structuredClone(lineup)
  const autoSubs = plan === undefined ? undefined : structuredClone(plan)
  const changes: { outId: string; inId: string; slotId: string }[] = []
  if (!hasPreMatchRotation(plan)) {
    return { lineup: result, autoSubs, changes }
  }

  const globalThreshold = validPreMatchThreshold(plan?.preMatchStaminaBelow) ? plan!.preMatchStaminaBelow! : null
  const replaceInjured = Boolean(plan?.preMatchReplaceInjured)
  const useSquadPool = plan?.preMatchPool === 'squad'
  const preferBy: AutoSubPreferBy = plan?.preMatchPreferBy ?? 'proficiency'
  const eligibleIds = options?.eligibleIds
  const ruleBySlot = new Map<string, PreMatchSlotRotationRule>()
  for (const rule of plan?.preMatchSlotRules ?? []) ruleBySlot.set(rule.slotId, rule)

  const players = new Map(roster.map((player) => [player.id, player]))
  const slots = FORMATIONS[lineup.formationId]?.slots ?? []

  type StarterTask = {
    starter: Lineup['starters'][number]
    index: number
    player: Player
    rule?: PreMatchSlotRotationRule
    slotThreshold: number | null
    priority: number
    isInjured: boolean
  }

  const tasks: StarterTask[] = []
  lineup.starters.forEach((starter, index) => {
    const player = players.get(starter.playerId)
    if (!player) return
    const rule = ruleBySlot.get(starter.slotId)
    const slotThreshold = rule && 'staminaBelow' in rule
      ? (validPreMatchThreshold(rule.staminaBelow) ? rule.staminaBelow : null)
      : globalThreshold
    const isInjured = replaceInjured && unavailable.has(player.id)
    const isTired = slotThreshold !== null && player.condition < slotThreshold
    if (!isInjured && !isTired) return
    const priority = typeof rule?.priority === 'number' && Number.isInteger(rule.priority) && rule.priority >= 1 && rule.priority <= 5
      ? rule.priority
      : PRE_MATCH_DEFAULT_PRIORITY
    tasks.push({ starter, index, player, rule, slotThreshold, priority, isInjured })
  })

  // 排序：伤病首发优先 -> 槽位优先级数字越小越先挑（1 > 2 > 3 > 4 > 5）-> 同优先级最疲劳优先 -> 阵型槽位顺序
  tasks.sort((a, b) =>
    Number(b.isInjured) - Number(a.isInjured)
    || a.priority - b.priority
    || a.player.condition - b.player.condition
    || a.index - b.index,
  )

  const occupiedStarters = new Set(result.starters.map((s) => s.playerId))
  const used = new Set<string>()
  const originalBenchSet = new Set(lineup.bench)

  for (const { starter, index, player, rule, slotThreshold, isInjured } of tasks) {
    const slot = slots.find((s) => s.id === starter.slotId)
    if (!slot) continue

    const canUseCandidate = (cand: Player | undefined, explicit: boolean): cand is Player => {
      if (!cand) return false
      if (used.has(cand.id) || occupiedStarters.has(cand.id) || unavailable.has(cand.id)) return false
      if (eligibleIds && !eligibleIds.has(cand.id)) return false
      if (slot.position === 'GK' ? cand.positions.GK <= 0 : cand.positions.GK > 0) return false
      const minProf = explicit ? PRE_MATCH_EXPLICIT_MIN_PROFICIENCY : PLAYABLE_PROFICIENCY
      if (slotPositionValue(cand, slot) < minProf) return false
      if (isInjured) {
        const minHealthyCond = Math.min(slotThreshold ?? 50, 50)
        return cand.condition >= minHealthyCond
      }
      return slotThreshold !== null && cand.condition >= slotThreshold && cand.condition > player.condition
    }

    let selected: Player | undefined
    // 1. 严格按玩家配置的 1 → N 候选顺位挑选
    if (rule?.candidateIds?.length) {
      for (const candId of rule.candidateIds) {
        const cand = players.get(candId)
        if (canUseCandidate(cand, true)) {
          selected = cand
          break
        }
      }
    }

    // 2. 若未指定候选或候选均不可用，按策略自动兜底（除非该槽位显式关闭自动兜底）
    if (!selected && rule?.allowFallback !== false) {
      const poolEntries: { player: Player; order: number }[] = []
      const seen = new Set<string>()
      lineup.bench.forEach((id, benchIndex) => {
        const p = players.get(id)
        if (p && !seen.has(p.id)) {
          seen.add(p.id)
          poolEntries.push({ player: p, order: benchIndex })
        }
      })
      if (useSquadPool) {
        roster.forEach((p, rosterIndex) => {
          if (!seen.has(p.id) && !originalBenchSet.has(p.id)) {
            seen.add(p.id)
            poolEntries.push({ player: p, order: 1000 + rosterIndex })
          }
        })
      }
      const optionsSorted = poolEntries
        .filter((entry) => canUseCandidate(entry.player, false))
        .sort((a, b) => {
          const profDiff = slotPositionValue(b.player, slot) - slotPositionValue(a.player, slot)
          const condDiff = b.player.condition - a.player.condition
          const caDiff = matchPlayerCa(b.player) - matchPlayerCa(a.player)
          if (preferBy === 'ca') return caDiff || profDiff || condDiff || a.order - b.order
          if (preferBy === 'stamina') return condDiff || profDiff || caDiff || a.order - b.order
          return profDiff || condDiff || a.order - b.order
        })
      selected = optionsSorted[0]?.player
    }

    if (!selected) continue
    used.add(selected.id)
    used.add(starter.playerId)
    occupiedStarters.delete(starter.playerId)
    occupiedStarters.add(selected.id)
    result.starters[index].playerId = selected.id
    const benchIdx = result.bench.indexOf(selected.id)
    if (benchIdx >= 0) {
      result.bench[benchIdx] = starter.playerId
    }
    changes.push({ outId: starter.playerId, inId: selected.id, slotId: starter.slotId })
  }

  // 锁定前可能还剔除了停赛球员；即使没有体能轮换，也不能保留本场已失效的规则。
  if (autoSubs) {
    const starters = new Set(result.starters.map((starter) => starter.playerId))
    const bench = new Set(result.bench)
    autoSubs.timed = autoSubs.timed.filter((rule) => starters.has(rule.outId) && bench.has(rule.inId))
    if (autoSubs.conditionRules) {
      autoSubs.conditionRules = autoSubs.conditionRules.filter((rule) =>
        (rule.targetKind !== 'player' || (rule.targetValue !== undefined && starters.has(rule.targetValue)))
        && (!rule.inId || bench.has(rule.inId)))
    }
  }
  return { lineup: result, autoSubs, changes }
}
