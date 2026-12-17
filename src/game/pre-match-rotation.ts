import { matchPlayerCa } from './ai-tactics.ts'
import { PLAYABLE_PROFICIENCY } from './ca.ts'
import { FORMATIONS } from './data/formations.ts'
import { slotPositionValue } from './detailed-positions.ts'
import { isAutoSubDelegated } from './match/management.ts'
import { autoAssignLineup, type AutoAssignMode } from './squad.ts'
import { POSITIONS, type AutoSubPlan, type AutoSubPreferBy, type Lineup, type Player, type Position, type PreMatchSlotRotationRule } from './types.ts'

export const PRE_MATCH_DEFAULT_PRIORITY = 3
export const PRE_MATCH_MAX_CANDIDATES = 5
/** 玩家手动指定的候选顺位允许稍宽的客串熟练度（≥ 60），避免主动指定多面手被 80 卡死；自动兜底仍要求 ≥ 80。 */
export const PRE_MATCH_EXPLICIT_MIN_PROFICIENCY = 60

const validPreMatchThreshold = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 1 && value <= 99

/** 判断赛前轮换计划是否处于激活状态（换人托管 / 全局阈值 / 单槽位阈值 / 伤病自动顶替任一生效即可）。 */
export function hasPreMatchRotation(plan: AutoSubPlan | undefined): boolean {
  if (!plan) return false
  if (isAutoSubDelegated(plan)) return true
  if (validPreMatchThreshold(plan.preMatchStaminaBelow)) return true
  if (plan.preMatchReplaceInjured) return true
  return Boolean(plan.preMatchSlotRules?.some((rule) => validPreMatchThreshold(rule.staminaBelow)))
}

/**
 * 战术页「自动填充（部分轮换 / 全部轮换）」与「切换阵型」的选人池：
 * 严格遵守玩家在自动换人设置中配置的选人范围（仅替补席 / 替补席 + 指定未入选白名单 / 全队合资格名单），
 * 避免未勾选的低 CA 青训或非轮换未入选球员被体能优先逻辑塞进首发或替补席；
 * 仅在受限池内健康可用人数不足 11 人或缺少可用门将（而全队存在可用门将）时安全回退全队。
 */
export function rotationRosterPoolForPlan(
  roster: Player[],
  baseLineup: Pick<Lineup, 'starters' | 'bench'> | undefined,
  plan: AutoSubPlan | undefined,
  options?: {
    unavailable?: ReadonlySet<string>
    eligibleIds?: ReadonlySet<string>
  },
): { pool: Player[]; scope: 'bench' | 'selected' | 'squad'; reserveCount: number; fellBack: boolean } {
  const eligibleBase = options?.eligibleIds
    ? roster.filter((p) => options.eligibleIds!.has(p.id))
    : roster
  const baseRoster = eligibleBase.length >= 11 ? eligibleBase : roster
  const poolMode = plan?.preMatchPool ?? 'bench'
  if (poolMode === 'squad' || !baseLineup) {
    return { pool: baseRoster, scope: 'squad', reserveCount: 0, fellBack: false }
  }
  const in18 = new Set<string>([
    ...baseLineup.starters.map((s) => s.playerId),
    ...baseLineup.bench,
  ])
  const selectedReserves = poolMode === 'selected'
    ? new Set((plan?.preMatchReserveIds ?? []).filter((id) => !in18.has(id)))
    : new Set<string>()
  const restricted = baseRoster.filter((p) => in18.has(p.id) || selectedReserves.has(p.id))
  const unavailable = options?.unavailable
  const isAvailable = (p: Player) => !unavailable?.has(p.id)
  const healthyRestricted = restricted.filter(isAvailable)
  const fullHasGk = baseRoster.some((p) => p.positions.GK > 0 && isAvailable(p))
  const restrictedHasGk = healthyRestricted.some((p) => p.positions.GK > 0)
  if (healthyRestricted.length < 11 || (fullHasGk && !restrictedHasGk)) {
    return {
      pool: baseRoster,
      scope: poolMode === 'selected' ? 'selected' : 'bench',
      reserveCount: restricted.filter((p) => selectedReserves.has(p.id)).length,
      fellBack: true,
    }
  }
  return {
    pool: restricted,
    scope: poolMode === 'selected' ? 'selected' : 'bench',
    reserveCount: restricted.filter((p) => selectedReserves.has(p.id)).length,
    fellBack: false,
  }
}

export type RepairSuspendedOptions = {
  plan?: AutoSubPlan
  eligibleIds?: ReadonlySet<string>
}

/** 为停赛首发补人时保留其他首发、职责与整套战术；优先从替补席与已允许的轮换白名单挑人，绝不越权拉入未勾选的未入选球员（除非允许池内无人可补）。 */
export function repairSuspendedLineup(
  roster: Player[],
  lineup: Lineup,
  suspended: ReadonlySet<string>,
  unavailable: ReadonlySet<string>,
  options?: RepairSuspendedOptions,
): Lineup {
  const result = structuredClone(lineup)
  result.bench = result.bench.filter((id) => !suspended.has(id))
  const occupied = new Set(result.starters.filter((starter) => !suspended.has(starter.playerId)).map((starter) => starter.playerId))
  const slots = FORMATIONS[result.formationId]?.slots ?? []
  const poolMode = options?.plan?.preMatchPool ?? 'bench'
  const selectedReserveSet = poolMode === 'selected' ? new Set(options?.plan?.preMatchReserveIds ?? []) : null
  const eligibleIds = options?.eligibleIds
  const isAllowedReserve = (id: string) =>
    poolMode === 'squad' || (poolMode === 'selected' && Boolean(selectedReserveSet?.has(id)))

  for (const starter of result.starters) {
    if (!suspended.has(starter.playerId)) continue
    const slot = slots.find((item) => item.id === starter.slotId)
    if (!slot) continue
    const bench = new Set(result.bench)
    const candidates = roster.filter((player) => !suspended.has(player.id) && !occupied.has(player.id))
      .sort((a, b) => {
        const typeFit = (player: Player) => slot.position === 'GK' ? player.positions.GK > 0 : player.positions.GK <= 0
        const eligibleFit = (player: Player) => !eligibleIds || eligibleIds.has(player.id)
        const inAllowedPool = (player: Player) => bench.has(player.id) || isAllowedReserve(player.id)
        return Number(!unavailable.has(b.id)) - Number(!unavailable.has(a.id))
          || Number(eligibleFit(b)) - Number(eligibleFit(a))
          || Number(typeFit(b)) - Number(typeFit(a))
          || Number(inAllowedPool(b)) - Number(inAllowedPool(a))
          || Number(slotPositionValue(b, slot) >= PLAYABLE_PROFICIENCY) - Number(slotPositionValue(a, slot) >= PLAYABLE_PROFICIENCY)
          || Number(bench.has(b.id)) - Number(bench.has(a.id))
          || slotPositionValue(b, slot) - slotPositionValue(a, slot)
          || matchPlayerCa(b) - matchPlayerCa(a)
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
 *   每位置 1→N 替补候选顺位、伤病首发自动顶替、替补席/指定未入选白名单/全队大名单可选池与兜底挑人偏好；
 * - 启用指定未入选白名单或全队大名单池时，除顶替疲劳/伤病首发外，还会把替补席上的疲劳/伤停成员自动替换为允许轮换的健康未入选球员，
 *   保障赛中自动换人也能用上新鲜替补；
 * - 未配置新字段时与旧版行为 100% 一致；绝不修改输入参数。
 */
export function rotatePreMatch(
  roster: Player[],
  lineup: Lineup,
  plan: AutoSubPlan | undefined,
  unavailable: ReadonlySet<string> = new Set(),
  options?: PreMatchRotateOptions,
): {
  lineup: Lineup
  autoSubs: AutoSubPlan | undefined
  changes: { outId: string; inId: string; slotId: string }[]
  benchChanges: { outId: string; inId: string; benchIndex: number }[]
} {
  const result = structuredClone(lineup)
  const autoSubs = plan === undefined ? undefined : structuredClone(plan)
  const changes: { outId: string; inId: string; slotId: string }[] = []
  const benchChanges: { outId: string; inId: string; benchIndex: number }[] = []
  if (!hasPreMatchRotation(plan)) {
    return { lineup: result, autoSubs, changes, benchChanges }
  }

  // 顶部「换人托管」接管赛前首发与替补席排布（复用新版 autoAssignLineup + 全位置覆盖替补逻辑，屏蔽手动轮换规则）
  if (isAutoSubDelegated(plan)) {
    const modeMap: Record<'half' | 'main' | 'stamina', AutoAssignMode> = {
      half: 'half',
      main: 'best',
      stamina: 'full',
    }
    const assignMode = modeMap[plan!.delegation!.mode]
    const eligiblePool = options?.eligibleIds
      ? roster.filter((p) => options.eligibleIds!.has(p.id))
      : roster
    const healthyEligible = eligiblePool.filter((p) => !unavailable.has(p.id))
    const pool = healthyEligible.length >= 11 ? eligiblePool : roster
    const assigned = autoAssignLineup(pool, lineup.formationId, lineup.tactics, lineup, assignMode, {
      condition: (p) => p.condition ?? 100,
      minutes: () => 0,
      suspended: (p) => unavailable.has(p.id),
    })
    if (assigned.starters.length === lineup.starters.length) {
      for (const starter of assigned.starters) {
        const prev = lineup.starters.find((s) => s.slotId === starter.slotId)
        if (prev && prev.playerId !== starter.playerId) {
          changes.push({ outId: prev.playerId, inId: starter.playerId, slotId: starter.slotId })
        }
      }
      assigned.bench.forEach((inId, benchIndex) => {
        const outId = lineup.bench[benchIndex]
        if (outId && outId !== inId) benchChanges.push({ outId, inId, benchIndex })
      })
      return { lineup: assigned, autoSubs, changes, benchChanges }
    }
  }

  const globalThreshold = validPreMatchThreshold(plan?.preMatchStaminaBelow) ? plan!.preMatchStaminaBelow! : null
  const replaceInjured = Boolean(plan?.preMatchReplaceInjured)
  const poolMode = plan?.preMatchPool ?? 'bench'
  const selectedReserveSet = poolMode === 'selected' ? new Set(plan?.preMatchReserveIds ?? []) : null
  const allowReservePlayer = (playerId: string): boolean => {
    if (poolMode === 'squad') return true
    if (poolMode === 'selected') return selectedReserveSet!.has(playerId)
    return false
  }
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
  const benchedStarterThreshold = new Map<string, number | null>()

  for (const { starter, index, player, rule, slotThreshold, isInjured } of tasks) {
    const slot = slots.find((s) => s.id === starter.slotId)
    if (!slot) continue

    const canUseCandidate = (cand: Player | undefined, explicit: boolean): cand is Player => {
      if (!cand) return false
      if (used.has(cand.id) || occupiedStarters.has(cand.id) || unavailable.has(cand.id)) return false
      if (!originalBenchSet.has(cand.id) && !allowReservePlayer(cand.id)) return false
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
      if (poolMode === 'squad' || poolMode === 'selected') {
        roster.forEach((p, rosterIndex) => {
          if (!seen.has(p.id) && !originalBenchSet.has(p.id) && allowReservePlayer(p.id)) {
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
      benchedStarterThreshold.set(starter.playerId, slotThreshold)
    }
    changes.push({ outId: starter.playerId, inId: selected.id, slotId: starter.slotId })
  }

  // 2. 当开启指定未入选白名单或全队大名单池时，把替补席上的低体能/伤停成员自动补位为健康的可轮换未入选球员，
  //    保障连续夜场（如 02:00 / 06:00 / 10:00）在赛中自动换人时替补席同样具备充沛体力。
  if (poolMode === 'squad' || poolMode === 'selected') {
    const primaryPosOf = (player: Player): Position => {
      let best: Position = 'CM'
      let score = -1
      for (const pos of POSITIONS) {
        const val = player.positions[pos] ?? 0
        if (val > score) {
          score = val
          best = pos
        }
      }
      return best
    }
    const currentBenchSet = new Set(result.bench)
    for (let benchIndex = 0; benchIndex < result.bench.length; benchIndex++) {
      const outId = result.bench[benchIndex]
      const bp = players.get(outId)
      const threshold = globalThreshold ?? benchedStarterThreshold.get(outId) ?? null
      const bpUnavailable = !bp || unavailable.has(bp.id)
      const shouldReplaceUnavailable = bpUnavailable && (replaceInjured || threshold !== null)
      const shouldReplaceTired = bp != null && threshold !== null && bp.condition < threshold
      if (!shouldReplaceUnavailable && !shouldReplaceTired) continue

      const needGk = bp ? bp.positions.GK > 0 : false
      const originalPos: Position = bp ? primaryPosOf(bp) : 'CM'
      // 检查除当前被换下者外，替补席是否已经缺少某个外场基础位置（CB / W / CM / ST 均无 ≥ 70 熟练度），
      // 若原位置已被其他替补覆盖且存在缺失位置，优先补齐缺失位置，尽量让替补席覆盖全位置。
      const remainingBenchPlayers = result.bench
        .filter((id) => id !== outId)
        .map((id) => players.get(id))
        .filter((p): p is Player => Boolean(p && !unavailable.has(p.id)))
      const coveredByRemaining = (pos: Position) => remainingBenchPlayers.some((p) => (p.positions[pos] ?? 0) >= 70)
      const outfieldOrder: Position[] = ['ST', 'W', 'CM', 'CB']
      const missingOutfieldPos = !needGk && coveredByRemaining(originalPos)
        ? outfieldOrder.find((pos) => !coveredByRemaining(pos))
        : undefined
      const targetPos: Position = missingOutfieldPos ?? originalPos
      const benchCandidates = roster
        .map((cand, rosterIndex) => ({ player: cand, order: rosterIndex }))
        .filter(({ player: cand }) => {
          if (!allowReservePlayer(cand.id)) return false
          if (occupiedStarters.has(cand.id) || currentBenchSet.has(cand.id) || used.has(cand.id) || unavailable.has(cand.id)) return false
          if (eligibleIds && !eligibleIds.has(cand.id)) return false
          if (needGk ? cand.positions.GK <= 0 : cand.positions.GK > 0) return false
          if (shouldReplaceUnavailable) {
            const minHealthyCond = Math.min(threshold ?? 50, 50)
            return cand.condition >= minHealthyCond
          }
          return threshold !== null && cand.condition >= threshold && cand.condition > bp!.condition
        })
        .sort((a, b) => {
          const fitA = Number((a.player.positions[targetPos] ?? 0) >= PLAYABLE_PROFICIENCY)
          const fitB = Number((b.player.positions[targetPos] ?? 0) >= PLAYABLE_PROFICIENCY)
          if (fitB !== fitA) return fitB - fitA
          const profDiff = (b.player.positions[targetPos] ?? 0) - (a.player.positions[targetPos] ?? 0)
          const condDiff = b.player.condition - a.player.condition
          const caDiff = matchPlayerCa(b.player) - matchPlayerCa(a.player)
          if (preferBy === 'ca') return caDiff || profDiff || condDiff || a.order - b.order
          if (preferBy === 'stamina') return condDiff || profDiff || caDiff || a.order - b.order
          return profDiff || condDiff || caDiff || a.order - b.order
        })

      const replacement = benchCandidates[0]?.player
      if (!replacement) continue
      currentBenchSet.delete(outId)
      currentBenchSet.add(replacement.id)
      used.add(replacement.id)
      result.bench[benchIndex] = replacement.id
      benchChanges.push({ outId, inId: replacement.id, benchIndex })
    }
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
  return { lineup: result, autoSubs, changes, benchChanges }
}
