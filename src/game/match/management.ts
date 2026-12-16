import type {
  AutoSubConditionRule,
  AutoSubDelegationMode,
  AutoSubPlan,
  AutoSubPreferBy,
  AutoSubScoreState,
  Lineup,
  MatchMentality,
  Player,
  Position,
  Tactics,
} from '../types.ts'
import { POSITIONS } from '../types.ts'
import { matchPlayerCa } from '../ai-tactics.ts'
import { FORMATIONS } from '../data/formations.ts'
import { detailedPositionValue } from '../detailed-positions.ts'
import type { MatchPlayerState, MatchTeamState } from './types.ts'
import { MATCH_DISPLAY_SECONDS } from './time.ts'
import { MAX_SUBS } from '../squad.ts'

export const MATCH_TACTICS: Record<MatchMentality, Tactics> = {
  attack: { attack: 'balanced', passing: 'direct', tempo: 'fast', line: 'high', press: 'high' },
  balanced: { attack: 'balanced', passing: 'mixed', tempo: 'normal', line: 'mid', press: 'mid' },
  defend: { attack: 'balanced', passing: 'short', tempo: 'slow', line: 'low', press: 'low' },
}
export const MATCH_MENTALITY_LABELS: Record<MatchMentality, string> = { attack: '全体进攻', balanced: '均衡', defend: '全体防守' }

export const AUTO_SUB_SCORE_LABELS: Record<AutoSubScoreState, string> = {
  any: '不限比分',
  leading: '领先时',
  drawing: '平局时',
  trailing: '落后时',
  not_leading: '未领先时',
}

export const AUTO_SUB_PREFER_LABELS: Record<AutoSubPreferBy, string> = {
  proficiency: '位置熟练优先',
  stamina: '充沛体力优先',
  ca: '综合能力优先',
}

export const AUTO_SUB_DELEGATION_LABELS: Record<AutoSubDelegationMode, string> = {
  half: '部分轮换',
  main: '主力优先',
  stamina: '体力优先',
}

export const AUTO_SUB_DELEGATION_DESC: Record<AutoSubDelegationMode, string> = {
  half: '赛前轮换最疲劳约一半主力并覆盖全位置替补；赛中 45\' 后体力 < 50% 按位置熟练优先换人（严格 ≥ 70）。',
  main: '赛前按最强主力排阵并覆盖全位置替补；赛中 55\' 后体力 < 38% 按综合能力优先换人（严格 ≥ 70）。',
  stamina: '赛前按充沛体能重排首发并覆盖全位置替补；赛中 35\' 后体力 < 58% 按充沛体力优先换人（严格 ≥ 70）。',
}

export const MAX_DELEGATION_MATCHES = 99
const VALID_DELEGATION_MODES = new Set<string>(['half', 'main', 'stamina'])
const VALID_DELEGATION_KEYS = new Set<string>(['enabled', 'mode', 'remainingMatches'])

export function isAutoSubDelegated(plan: AutoSubPlan | undefined): boolean {
  const d = plan?.delegation
  return Boolean(d?.enabled && (d.remainingMatches === null || d.remainingMatches > 0))
}

/** 根据托管策略生成赛中自动换人执行计划（严格位置熟练 ≥ 70 + 受伤自动换人，屏蔽手动定时/条件规则）。 */
export function effectiveInMatchAutoSubPlan(plan: AutoSubPlan | undefined): AutoSubPlan | undefined {
  if (!plan) return undefined
  if (!isAutoSubDelegated(plan)) return plan
  const mode = plan.delegation!.mode
  const outfield: Position[] = ['CB', 'W', 'CM', 'ST']
  if (mode === 'main') {
    return {
      timed: [],
      staminaBelow: 38,
      staminaMinMinute: 55,
      staminaPositions: outfield,
      preferBy: 'ca',
      strictProficiency: true,
      onInjury: true,
    }
  }
  if (mode === 'stamina') {
    return {
      timed: [],
      staminaBelow: 58,
      staminaMinMinute: 35,
      staminaPositions: outfield,
      preferBy: 'stamina',
      strictProficiency: true,
      onInjury: true,
    }
  }
  return {
    timed: [],
    staminaBelow: 50,
    staminaMinMinute: 45,
    staminaPositions: outfield,
    preferBy: 'proficiency',
    strictProficiency: true,
    onInjury: true,
  }
}

/** 正式赛完赛后扣减 1 场托管计数；若为「一直托管」（null）则保持不变，归 0 时自动关闭托管。返回是否有变更。 */
export function consumeAutoSubDelegation(plan: AutoSubPlan | undefined): boolean {
  const d = plan?.delegation
  if (!d?.enabled || d.remainingMatches === null) return false
  if (d.remainingMatches <= 1) {
    d.remainingMatches = 1
    d.enabled = false
    return true
  }
  d.remainingMatches -= 1
  return true
}

const VALID_PLAN_KEYS = new Set([
  'timed',
  'staminaBelow',
  'preMatchStaminaBelow',
  'preMatchReplaceInjured',
  'preMatchPool',
  'preMatchReserveIds',
  'preMatchPreferBy',
  'preMatchSlotRules',
  'staminaPositions',
  'staminaMinMinute',
  'preferBy',
  'strictProficiency',
  'conditionRules',
  'delegation',
  'onInjury',
])
const VALID_PRE_MATCH_POOLS = new Set<string>(['bench', 'selected', 'squad'])
const MAX_PRE_MATCH_RESERVE_IDS = 30
const VALID_PRE_MATCH_SLOT_RULE_KEYS = new Set<string>(['slotId', 'staminaBelow', 'priority', 'candidateIds', 'allowFallback'])
const MAX_PRE_MATCH_SLOT_RULES = 11
const MAX_PRE_MATCH_CANDIDATES = 5
const VALID_SCORE_STATES = new Set<string>(['any', 'leading', 'drawing', 'trailing', 'not_leading'])
const VALID_PREFER_BY = new Set<string>(['proficiency', 'stamina', 'ca'])
const VALID_TARGET_KINDS = new Set<string>(['any', 'position', 'slot', 'player'])
const VALID_POSITIONS = new Set<string>(POSITIONS)

export const DEFAULT_STAMINA_BELOW = 35
export const DEFAULT_PRE_MATCH_STAMINA_BELOW = 65

export function emptyAutoSubs(): AutoSubPlan {
  return {
    timed: [],
    staminaBelow: DEFAULT_STAMINA_BELOW,
    preMatchStaminaBelow: DEFAULT_PRE_MATCH_STAMINA_BELOW,
    onInjury: true,
  }
}

/** 阵容/转会变动后清理失效的球员引用，保留体力与伤病自动换人配置。 */
export function sanitizeAutoSubPlan(roster: Player[], lineup: Lineup, plan: AutoSubPlan | undefined): AutoSubPlan {
  if (!plan) return emptyAutoSubs()
  const next = structuredClone(plan)
  const starters = new Set(lineup.starters.map((s) => s.playerId))
  const bench = new Set(lineup.bench)
  const slotIds = new Set((FORMATIONS[lineup.formationId]?.slots ?? []).map((s) => s.id))
  next.timed = (next.timed ?? []).filter((r) => starters.has(r.outId) && bench.has(r.inId))
  if (next.conditionRules) {
    next.conditionRules = next.conditionRules.filter((r) => {
      if (r.targetKind === 'player' && (!r.targetValue || !starters.has(r.targetValue))) return false
      if (r.targetKind === 'slot' && (!r.targetValue || !slotIds.has(r.targetValue))) return false
      if (r.inId && !bench.has(r.inId)) return false
      return true
    })
  }
  const rosterIds = new Set(roster.map((p) => p.id))
  if (next.preMatchReserveIds) {
    next.preMatchReserveIds = [...new Set(next.preMatchReserveIds.filter((id) => rosterIds.has(id)))].slice(0, MAX_PRE_MATCH_RESERVE_IDS)
    if (next.preMatchReserveIds.length === 0) {
      delete next.preMatchReserveIds
      if (next.preMatchPool === 'selected') delete next.preMatchPool
    }
  }
  if (next.preMatchSlotRules) {
    const seenSlots = new Set<string>()
    next.preMatchSlotRules = next.preMatchSlotRules
      .filter((r) => {
        if (!r || !slotIds.has(r.slotId) || seenSlots.has(r.slotId)) return false
        seenSlots.add(r.slotId)
        return true
      })
      .map((r) => {
        const cleanedCands = r.candidateIds
          ? [...new Set(r.candidateIds.filter((id) => rosterIds.has(id)))].slice(0, MAX_PRE_MATCH_CANDIDATES)
          : undefined
        return {
          ...r,
          ...(cleanedCands?.length ? { candidateIds: cleanedCands } : { candidateIds: undefined }),
        }
      })
      .filter((r) =>
        r.staminaBelow !== undefined
        || (r.priority !== undefined && r.priority !== 3)
        || (r.candidateIds && r.candidateIds.length > 0)
        || r.allowFallback === false)
      .map((r) => {
        if (r.candidateIds === undefined) delete r.candidateIds
        return r
      })
    if (next.preMatchSlotRules.length === 0) delete next.preMatchSlotRules
  }
  return validateAutoSubPlan(roster, lineup, next).length === 0 ? next : emptyAutoSubs()
}

export function autoSubDisplaySeconds(rule: { atMinute?: number; atSeconds?: number }): number {
  if (rule.atMinute !== undefined) return rule.atMinute * 60
  // 旧档的 atSeconds 按旧 10 分钟比赛记录。
  if (rule.atSeconds !== undefined) return rule.atSeconds * (MATCH_DISPLAY_SECONDS / 600)
  return 0
}

function validateSharedPlanFields(p: Record<string, unknown>, errors: string[]): void {
  if (Object.keys(p).some((k) => !VALID_PLAN_KEYS.has(k))) errors.push('存在未知字段')
  if (typeof p.onInjury !== 'boolean') errors.push('onInjury 必须是布尔值')
  if (p.staminaBelow !== null && (typeof p.staminaBelow !== 'number' || !Number.isFinite(p.staminaBelow) || p.staminaBelow < 1 || p.staminaBelow > 99)) {
    errors.push('体力阈值必须为 null 或 1-99')
  }
  if (p.preMatchStaminaBelow !== undefined && p.preMatchStaminaBelow !== null && (typeof p.preMatchStaminaBelow !== 'number' || !Number.isFinite(p.preMatchStaminaBelow) || p.preMatchStaminaBelow < 1 || p.preMatchStaminaBelow > 99)) {
    errors.push('赛前体力阈值必须为 null 或 1-99')
  }
  if (p.preMatchReplaceInjured !== undefined && typeof p.preMatchReplaceInjured !== 'boolean') {
    errors.push('preMatchReplaceInjured 必须是布尔值')
  }
  if (p.preMatchPool !== undefined && (typeof p.preMatchPool !== 'string' || !VALID_PRE_MATCH_POOLS.has(p.preMatchPool))) {
    errors.push('赛前轮换可选人池无效')
  }
  if (p.preMatchPreferBy !== undefined && (typeof p.preMatchPreferBy !== 'string' || !VALID_PREFER_BY.has(p.preMatchPreferBy))) {
    errors.push('赛前轮换替补挑选策略无效')
  }
  if (p.staminaPositions !== undefined) {
    if (!Array.isArray(p.staminaPositions)) {
      errors.push('staminaPositions 必须是位置数组')
    } else {
      const seen = new Set<string>()
      for (const pos of p.staminaPositions) {
        if (typeof pos !== 'string' || !VALID_POSITIONS.has(pos)) errors.push(`无效的位置筛选：${String(pos)}`)
        else if (seen.has(pos)) errors.push('位置筛选不能重复')
        else seen.add(pos)
      }
    }
  }
  if (p.staminaMinMinute !== undefined && (typeof p.staminaMinMinute !== 'number' || !Number.isFinite(p.staminaMinMinute) || p.staminaMinMinute < 0 || p.staminaMinMinute >= 90)) {
    errors.push('全局体力换人最早分钟必须在 0 到 90 之间')
  }
  if (p.preferBy !== undefined && (typeof p.preferBy !== 'string' || !VALID_PREFER_BY.has(p.preferBy))) {
    errors.push('替补选择策略无效')
  }
  if (p.strictProficiency !== undefined && typeof p.strictProficiency !== 'boolean') {
    errors.push('strictProficiency 必须是布尔值')
  }
  if (p.delegation !== undefined) {
    if (!p.delegation || typeof p.delegation !== 'object' || Array.isArray(p.delegation)) {
      errors.push('换人托管配置格式错误')
    } else {
      const d = p.delegation as Record<string, unknown>
      if (Object.keys(d).some((k) => !VALID_DELEGATION_KEYS.has(k))) errors.push('换人托管存在未知字段')
      if (typeof d.enabled !== 'boolean') errors.push('换人托管开关必须是布尔值')
      if (typeof d.mode !== 'string' || !VALID_DELEGATION_MODES.has(d.mode)) errors.push('换人托管模式无效')
      if (d.remainingMatches !== null && (typeof d.remainingMatches !== 'number' || !Number.isInteger(d.remainingMatches) || d.remainingMatches < 1 || d.remainingMatches > MAX_DELEGATION_MATCHES)) {
        errors.push(`托管场次必须为 null（一直）或 1-${MAX_DELEGATION_MATCHES} 的整数`)
      }
    }
  }
}

export function validateAutoSubPlan(roster: Player[], lineup: Lineup, plan: unknown): string[] {
  const errors: string[] = []
  try {
    if (!plan || typeof plan !== 'object' || Array.isArray(plan)) return ['换人计划必须是对象']
    const p = plan as Record<string, unknown>
    validateSharedPlanFields(p, errors)
    if (!Array.isArray(p.timed)) return [...errors, 'timed 必须是数组']
    if (p.timed.length > MAX_SUBS) errors.push(`定时换人最多 ${MAX_SUBS} 条`)
    const outs = new Set<string>(), ins = new Set<string>()
    for (const item of p.timed) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) { errors.push('定时规则格式错误'); continue }
      const r = item as Record<string, unknown>
      if (Object.keys(r).some((k) => !['atMinute', 'atSeconds', 'outId', 'inId'].includes(k))) errors.push('定时规则存在未知字段')
      const hasMinute = typeof r.atMinute === 'number' && Number.isFinite(r.atMinute) && r.atMinute > 0 && r.atMinute < 90
      const hasSeconds = typeof r.atSeconds === 'number' && Number.isFinite(r.atSeconds) && r.atSeconds > 0 && r.atSeconds < 600
      if (!hasMinute && !hasSeconds) errors.push('换人时间必须在 0 到 90 分钟之间')
      if (typeof r.outId !== 'string' || typeof r.inId !== 'string') { errors.push('球员 ID 格式错误'); continue }
      if (outs.has(r.outId) || ins.has(r.inId)) errors.push('球员不能重复计划换人')
      outs.add(r.outId); ins.add(r.inId)
      const starter = lineup.starters.find((s) => s.playerId === r.outId)
      const incoming = roster.find((x) => x.id === r.inId)
      const outgoing = roster.find((x) => x.id === r.outId)
      const slot = FORMATIONS[lineup.formationId]?.slots.find((s) => s.id === starter?.slotId)
      if (!starter || !outgoing || !lineup.bench.includes(r.inId) || !incoming || !slot) errors.push('换下的球员要在首发里，换上的球员要在替补里')
    }

    if (p.conditionRules !== undefined) {
      if (!Array.isArray(p.conditionRules)) {
        errors.push('条件换人规则必须是数组')
      } else {
        if (p.conditionRules.length > MAX_SUBS) errors.push(`条件换人最多 ${MAX_SUBS} 条`)
        const slotIds = new Set((FORMATIONS[lineup.formationId]?.slots ?? []).map((s) => s.id))
        for (const item of p.conditionRules) {
          if (!item || typeof item !== 'object' || Array.isArray(item)) { errors.push('条件规则格式错误'); continue }
          const r = item as Record<string, unknown>
          if (Object.keys(r).some((k) => !['targetKind', 'targetValue', 'staminaBelow', 'minMinute', 'scoreState', 'inId'].includes(k))) {
            errors.push('条件规则存在未知字段')
          }
          if (typeof r.targetKind !== 'string' || !VALID_TARGET_KINDS.has(r.targetKind)) {
            errors.push('条件规则目标类型无效')
            continue
          }
          if (r.targetKind === 'position' && (typeof r.targetValue !== 'string' || !VALID_POSITIONS.has(r.targetValue))) {
            errors.push('条件规则需要合法的指定位置')
          }
          if (r.targetKind === 'slot' && (typeof r.targetValue !== 'string' || !slotIds.has(r.targetValue))) {
            errors.push('条件规则的阵型槽位不在当前阵型中')
          }
          if (r.targetKind === 'player' && (typeof r.targetValue !== 'string' || !lineup.starters.some((s) => s.playerId === r.targetValue))) {
            errors.push('条件规则指定的换下球员必须在首发名单中')
          }
          if (typeof r.staminaBelow !== 'number' || !Number.isFinite(r.staminaBelow) || r.staminaBelow < 1 || r.staminaBelow > 99) {
            errors.push('条件规则的体力阈值必须在 1-99 之间')
          }
          if (r.minMinute !== undefined && (typeof r.minMinute !== 'number' || !Number.isFinite(r.minMinute) || r.minMinute < 0 || r.minMinute >= 90)) {
            errors.push('条件规则的最早分钟必须在 0 到 90 之间')
          }
          if (r.scoreState !== undefined && (typeof r.scoreState !== 'string' || !VALID_SCORE_STATES.has(r.scoreState))) {
            errors.push('条件规则的比分状态无效')
          }
          if (r.inId !== undefined && r.inId !== '') {
            if (typeof r.inId !== 'string' || !lineup.bench.includes(r.inId) || !roster.some((x) => x.id === r.inId)) {
              errors.push('条件规则指定的替补球员必须在替补名单中')
            }
          }
        }
      }
    }
    const rosterIds = new Set(roster.map((x) => x.id))
    if (p.preMatchReserveIds !== undefined) {
      validatePreMatchReserveIds(p.preMatchReserveIds, rosterIds, errors)
    }
    if (p.preMatchSlotRules !== undefined) {
      validatePreMatchSlotRules(p.preMatchSlotRules, new Set((FORMATIONS[lineup.formationId]?.slots ?? []).map((s) => s.id)), rosterIds, errors)
    }
  } catch {
    errors.push('换人计划或阵容格式错误')
  }
  return errors
}

function validatePreMatchReserveIds(
  raw: unknown,
  rosterIds: ReadonlySet<string> | null,
  errors: string[],
): void {
  if (!Array.isArray(raw)) {
    errors.push('赛前指定未入选轮换名单必须是数组')
    return
  }
  if (raw.length > MAX_PRE_MATCH_RESERVE_IDS) {
    errors.push(`赛前指定未入选轮换名单最多 ${MAX_PRE_MATCH_RESERVE_IDS} 人`)
  }
  const seen = new Set<string>()
  for (const id of raw) {
    if (typeof id !== 'string' || !id) errors.push('赛前指定轮换球员 ID 无效')
    else if (seen.has(id)) errors.push('赛前指定轮换名单不能包含重复球员')
    else if (rosterIds && !rosterIds.has(id)) errors.push('赛前指定轮换球员不在当前一线队名单中')
    else seen.add(id)
  }
}

function validatePreMatchSlotRules(
  raw: unknown,
  slotIds: ReadonlySet<string>,
  rosterIds: ReadonlySet<string> | null,
  errors: string[],
): void {
  if (!Array.isArray(raw)) {
    errors.push('赛前位置轮换规则必须是数组')
    return
  }
  if (raw.length > MAX_PRE_MATCH_SLOT_RULES) {
    errors.push(`赛前位置轮换规则最多 ${MAX_PRE_MATCH_SLOT_RULES} 条`)
  }
  const seenSlots = new Set<string>()
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      errors.push('赛前位置轮换规则格式错误')
      continue
    }
    const r = item as Record<string, unknown>
    if (Object.keys(r).some((k) => !VALID_PRE_MATCH_SLOT_RULE_KEYS.has(k))) {
      errors.push('赛前位置轮换规则存在未知字段')
    }
    if (typeof r.slotId !== 'string' || !slotIds.has(r.slotId)) {
      errors.push('赛前位置轮换规则的阵型槽位不在当前阵型中')
    } else if (seenSlots.has(r.slotId)) {
      errors.push('赛前位置轮换规则不能包含重复槽位')
    } else {
      seenSlots.add(r.slotId)
    }
    if (r.staminaBelow !== undefined && r.staminaBelow !== null && (typeof r.staminaBelow !== 'number' || !Number.isFinite(r.staminaBelow) || r.staminaBelow < 1 || r.staminaBelow > 99)) {
      errors.push('赛前位置体力阈值必须为 null 或 1-99')
    }
    if (r.priority !== undefined && (typeof r.priority !== 'number' || !Number.isInteger(r.priority) || r.priority < 1 || r.priority > 5)) {
      errors.push('赛前位置优先级必须为 1-5 的整数')
    }
    if (r.allowFallback !== undefined && typeof r.allowFallback !== 'boolean') {
      errors.push('allowFallback 必须是布尔值')
    }
    if (r.candidateIds !== undefined) {
      if (!Array.isArray(r.candidateIds)) {
        errors.push('赛前位置候选顺位必须是数组')
      } else {
        if (r.candidateIds.length > MAX_PRE_MATCH_CANDIDATES) {
          errors.push(`每个位置最多指定 ${MAX_PRE_MATCH_CANDIDATES} 名替补顺位`)
        }
        const seenCands = new Set<string>()
        for (const id of r.candidateIds) {
          if (typeof id !== 'string' || !id) errors.push('赛前候选球员 ID 无效')
          else if (seenCands.has(id)) errors.push('同一位置的替补顺位不能重复')
          else if (rosterIds && !rosterIds.has(id)) errors.push('赛前候选球员不在当前一线队名单中')
          else seenCands.add(id)
        }
      }
    }
  }
}

/** 比赛进行中校验自动换人计划（基于当前场上球员与可用替补席）。 */
export function validateLiveAutoSubPlan(team: MatchTeamState, plan: unknown): string[] {
  const errors: string[] = []
  try {
    if (!plan || typeof plan !== 'object' || Array.isArray(plan)) return ['换人计划必须是对象']
    const p = plan as Record<string, unknown>
    validateSharedPlanFields(p, errors)
    if (!Array.isArray(p.timed)) return [...errors, 'timed 必须是数组']
    if (p.timed.length > MAX_SUBS) errors.push(`定时换人最多 ${MAX_SUBS} 条`)
    const onPitchIds = new Set(team.players.filter((x) => x.onPitch).map((x) => x.sourceId))
    const benchIds = new Set(team.bench.filter((x) => !x.cameOff && !x.onPitch).map((x) => x.sourceId))
    const slotIds = new Set((FORMATIONS[team.formationId]?.slots ?? []).map((s) => s.id))
    const outs = new Set<string>(), ins = new Set<string>()
    for (const item of p.timed) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) { errors.push('定时规则格式错误'); continue }
      const r = item as Record<string, unknown>
      if (Object.keys(r).some((k) => !['atMinute', 'atSeconds', 'outId', 'inId'].includes(k))) errors.push('定时规则存在未知字段')
      const hasMinute = typeof r.atMinute === 'number' && Number.isFinite(r.atMinute) && r.atMinute > 0 && r.atMinute < 90
      const hasSeconds = typeof r.atSeconds === 'number' && Number.isFinite(r.atSeconds) && r.atSeconds > 0 && r.atSeconds < 600
      if (!hasMinute && !hasSeconds) errors.push('换人时间必须在 0 到 90 分钟之间')
      if (typeof r.outId !== 'string' || typeof r.inId !== 'string') { errors.push('球员 ID 格式错误'); continue }
      if (outs.has(r.outId) || ins.has(r.inId)) errors.push('球员不能重复计划换人')
      outs.add(r.outId); ins.add(r.inId)
      if (!onPitchIds.has(r.outId) || !benchIds.has(r.inId)) {
        errors.push('换下的球员当前必须在场上，换上的球员必须在可用替补席')
      }
    }
    if (p.conditionRules !== undefined) {
      if (!Array.isArray(p.conditionRules)) {
        errors.push('条件换人规则必须是数组')
      } else {
        if (p.conditionRules.length > MAX_SUBS) errors.push(`条件换人最多 ${MAX_SUBS} 条`)
        for (const item of p.conditionRules) {
          if (!item || typeof item !== 'object' || Array.isArray(item)) { errors.push('条件规则格式错误'); continue }
          const r = item as Record<string, unknown>
          if (Object.keys(r).some((k) => !['targetKind', 'targetValue', 'staminaBelow', 'minMinute', 'scoreState', 'inId'].includes(k))) {
            errors.push('条件规则存在未知字段')
          }
          if (typeof r.targetKind !== 'string' || !VALID_TARGET_KINDS.has(r.targetKind)) {
            errors.push('条件规则目标类型无效')
            continue
          }
          if (r.targetKind === 'position' && (typeof r.targetValue !== 'string' || !VALID_POSITIONS.has(r.targetValue))) {
            errors.push('条件规则需要合法的指定位置')
          }
          if (r.targetKind === 'slot' && (typeof r.targetValue !== 'string' || !slotIds.has(r.targetValue))) {
            errors.push('条件规则的阵型槽位不在当前阵型中')
          }
          if (r.targetKind === 'player' && (typeof r.targetValue !== 'string' || !onPitchIds.has(r.targetValue))) {
            errors.push('条件规则指定的换下球员当前必须在场上')
          }
          if (typeof r.staminaBelow !== 'number' || !Number.isFinite(r.staminaBelow) || r.staminaBelow < 1 || r.staminaBelow > 99) {
            errors.push('条件规则的体力阈值必须在 1-99 之间')
          }
          if (r.minMinute !== undefined && (typeof r.minMinute !== 'number' || !Number.isFinite(r.minMinute) || r.minMinute < 0 || r.minMinute >= 90)) {
            errors.push('条件规则的最早分钟必须在 0 到 90 之间')
          }
          if (r.scoreState !== undefined && (typeof r.scoreState !== 'string' || !VALID_SCORE_STATES.has(r.scoreState))) {
            errors.push('条件规则的比分状态无效')
          }
          if (r.inId !== undefined && r.inId !== '' && (typeof r.inId !== 'string' || !benchIds.has(r.inId))) {
            errors.push('条件规则指定的替补球员必须在可用替补席')
          }
        }
      }
    }
    if (p.preMatchReserveIds !== undefined) {
      validatePreMatchReserveIds(p.preMatchReserveIds, null, errors)
    }
    if (p.preMatchSlotRules !== undefined) {
      validatePreMatchSlotRules(p.preMatchSlotRules, slotIds, null, errors)
    }
  } catch {
    errors.push('换人计划格式错误')
  }
  return errors
}

function matchesScoreState(scoreState: AutoSubScoreState | undefined, scoreDiff: number): boolean {
  switch (scoreState) {
    case 'leading':
      return scoreDiff > 0
    case 'drawing':
      return scoreDiff === 0
    case 'trailing':
      return scoreDiff < 0
    case 'not_leading':
      return scoreDiff <= 0
    case 'any':
    case undefined:
      return true
  }
}

function matchesConditionTarget(player: MatchPlayerState, rule: AutoSubConditionRule): boolean {
  switch (rule.targetKind) {
    case 'any':
      return true
    case 'position':
      return player.position === rule.targetValue
    case 'slot':
      return player.slotId === rule.targetValue
    case 'player':
      return player.sourceId === rule.targetValue
  }
}

export const AUTO_SUB_MIN_PROFICIENCY = 70

function pickBestBench(
  bench: MatchPlayerState[],
  out: MatchPlayerState,
  minStaminaPct: number | null,
  preferBy: AutoSubPreferBy = 'proficiency',
  allowOutOfPositionFallback = false,
): MatchPlayerState | undefined {
  const proficiency = (p: MatchPlayerState) => out.detailedPosition ? detailedPositionValue(p, out.detailedPosition) : p.positions[out.position]
  // 不论按位置熟练、充沛体力还是综合能力挑选，都先优先满足目标位置熟练度 ≥ 70；
  // 体力自动换人不允许跨线乱塞（无人 ≥ 70 时宁可不换，避免把后卫换去踢前锋），仅受伤强制换人时才回退其余位置 > 0 候选。
  const eligible = bench.filter(
    (p) =>
      !p.injured
      && proficiency(p) > 0
      && (minStaminaPct === null || (p.stamina / Math.max(1, p.maxStamina)) * 100 >= minStaminaPct),
  )
  const qualified = eligible.filter((p) => proficiency(p) >= AUTO_SUB_MIN_PROFICIENCY)
  const candidates = qualified.length > 0 ? qualified : allowOutOfPositionFallback ? eligible : []
  if (candidates.length === 0) return undefined
  candidates.sort((a, b) => {
    if (preferBy === 'stamina') {
      const diff = b.stamina / Math.max(1, b.maxStamina) - a.stamina / Math.max(1, a.maxStamina)
      if (Math.abs(diff) > 1e-6) return diff
    } else if (preferBy === 'ca') {
      const diff = matchPlayerCa(b) - matchPlayerCa(a)
      if (Math.abs(diff) > 1e-6) return diff
    }
    return proficiency(b) - proficiency(a)
  })
  return candidates[0]
}

/**
 * 统一的场内自动换人执行器（PesGame 与 MatchEngine 共用）：
 * 优先级：1. 受伤换人 → 2. 定时换人 → 3. 条件换人规则（位置/槽位/球员+体力+分钟+比分）→ 4. 全局体力阈值（支持位置筛选与最早分钟）。
 */
export function executeTeamAutoSubs(options: {
  team: MatchTeamState
  clockSeconds: number
  durationSeconds: number
  scoreDiff: number
  availableBench: () => MatchPlayerState[]
  substitute: (outId: string, inId: string, reason: 'injury' | 'timed' | 'stamina') => boolean
}): void {
  const { team, clockSeconds, durationSeconds, scoreDiff, availableBench, substitute } = options
  const plan = effectiveInMatchAutoSubPlan(team.autoSubs)
  if (!plan) return
  const displayMinute = durationSeconds > 0 ? (clockSeconds / durationSeconds) * 90 : 0
  const preferBy = plan.preferBy ?? 'proficiency'
  const allowOutOfPositionFallback = plan.strictProficiency === false

  // 1. 受伤自动换人（必须换下伤员，无人 ≥ 70 时允许兜底客串）
  if (plan.onInjury) {
    for (const out of team.players.filter((p) => p.onPitch && p.injured).sort((a, b) => a.stamina / a.maxStamina - b.stamina / b.maxStamina)) {
      if (team.subsUsed >= MAX_SUBS) break
      const incoming = pickBestBench(availableBench(), out, null, preferBy, true)
      if (incoming) substitute(out.id, incoming.id, 'injury')
    }
  }

  // 2. 定时换人
  plan.timed = plan.timed.filter((rule) => {
    const displayAt = autoSubDisplaySeconds(rule)
    const atLogic = durationSeconds > 0 ? (displayAt / 5400) * durationSeconds : 0
    if (atLogic > clockSeconds) return true
    const out = team.players.find((p) => p.sourceId === rule.outId && p.onPitch)
    const incoming = team.bench.find((p) => p.sourceId === rule.inId && !p.cameOff && !p.onPitch)
    if (!out || !incoming || incoming.injured || team.subsUsed >= MAX_SUBS) return false
    return !substitute(out.id, incoming.id, 'timed')
  })

  // 3. 条件换人规则（按体力 + 指定位置/槽位/球员 + 分钟 + 比分）
  if (plan.conditionRules?.length) {
    for (const rule of plan.conditionRules) {
      if (team.subsUsed >= MAX_SUBS) break
      if ((rule.minMinute ?? 0) > 0 && displayMinute < rule.minMinute!) continue
      if (!matchesScoreState(rule.scoreState, scoreDiff)) continue
      const tiredCandidates = team.players
        .filter((p) =>
          p.onPitch
          && (!p.subbedOn || rule.targetKind === 'player')
          && matchesConditionTarget(p, rule)
          && (p.stamina / Math.max(1, p.maxStamina)) * 100 < rule.staminaBelow,
        )
        .sort((a, b) => a.stamina / a.maxStamina - b.stamina / b.maxStamina)
      for (const out of tiredCandidates) {
        if (team.subsUsed >= MAX_SUBS) break
        const incoming = rule.inId
          ? availableBench().find(
              (b) => b.sourceId === rule.inId && !b.injured && (b.stamina / Math.max(1, b.maxStamina)) * 100 >= rule.staminaBelow,
            )
          : pickBestBench(availableBench(), out, rule.staminaBelow, preferBy, allowOutOfPositionFallback)
        if (incoming) substitute(out.id, incoming.id, 'stamina')
      }
    }
  }

  // 4. 全局体力阈值换人（支持生效位置筛选与最早分钟限制；已被专属条件规则覆盖的球员/槽位/位置不再被全局规则提前截胡）
  if (plan.staminaBelow !== null && displayMinute >= (plan.staminaMinMinute ?? 0)) {
    const allowedPositions = plan.staminaPositions !== undefined ? new Set(plan.staminaPositions) : null
    const specificRules = (plan.conditionRules ?? []).filter((r) => r.targetKind !== 'any')
    for (const out of team.players
      .filter(
        (p) =>
          p.onPitch
          && !p.subbedOn
          && (!allowedPositions || allowedPositions.has(p.position))
          && !specificRules.some((rule) => matchesConditionTarget(p, rule))
          && (p.stamina / Math.max(1, p.maxStamina)) * 100 < plan.staminaBelow!,
      )
      .sort((a, b) => a.stamina / a.maxStamina - b.stamina / b.maxStamina)) {
      if (team.subsUsed >= MAX_SUBS) break
      const incoming = pickBestBench(availableBench(), out, plan.staminaBelow!, preferBy, allowOutOfPositionFallback)
      if (incoming) substitute(out.id, incoming.id, 'stamina')
    }
  }
}
