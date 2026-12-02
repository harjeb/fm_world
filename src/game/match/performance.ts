import type { DailySlotRole, DetailedPosition, PlayerMatchStats, Position } from '../types.ts'

export type PerformanceRole = DailySlotRole

export type PerformanceRatingContext = {
  role?: PerformanceRole
  position?: Position
  slotId?: string
  detailedPosition?: DetailedPosition
  /** 本方球队本场总失球数（用于评估门将/后卫/中场防守表现）。 */
  teamGoalsConceded?: number
  /** 本方球队本场总进球数。 */
  teamGoalsScored?: number
}

const FB_SLOTS = new Set(['lb', 'rb', 'lwb', 'rwb'])
const FB_DETAILED = new Set<DetailedPosition>(['DL', 'DR', 'WBL', 'WBR'])

/** 根据槽位或位置推导用于评分的场上角色（GK / CB / FB / CM / WING / ST）。 */
export function performanceRoleFor(input?: {
  role?: PerformanceRole
  position?: Position
  slotId?: string
  detailedPosition?: DetailedPosition
}): PerformanceRole | undefined {
  if (!input) return undefined
  if (input.role) return input.role
  if (input.slotId) {
    if (input.slotId === 'gk') return 'GK'
    if (input.slotId === 'cbl' || input.slotId === 'cbc' || input.slotId === 'cbr') return 'CB'
    if (FB_SLOTS.has(input.slotId)) return 'FB'
    if (input.slotId === 'lm' || input.slotId === 'rm' || input.slotId === 'lw' || input.slotId === 'rw') return 'WING'
    if (input.slotId === 'st' || input.slotId === 'stl' || input.slotId === 'str') return 'ST'
    if (input.slotId === 'dm' || input.slotId === 'dml' || input.slotId === 'dmr' || input.slotId === 'cm' || input.slotId === 'cml' || input.slotId === 'cmr' || input.slotId === 'am') return 'CM'
  }
  if (input.detailedPosition) {
    if (input.detailedPosition === 'GK') return 'GK'
    if (input.detailedPosition === 'DC') return 'CB'
    if (FB_DETAILED.has(input.detailedPosition)) return 'FB'
    if (input.detailedPosition === 'DM' || input.detailedPosition === 'MC' || input.detailedPosition === 'AMC') return 'CM'
    if (input.detailedPosition === 'ST') return 'ST'
    return 'WING'
  }
  if (input.position === 'GK') return 'GK'
  if (input.position === 'CB') return 'CB'
  if (input.position === 'CM') return 'CM'
  if (input.position === 'ST') return 'ST'
  if (input.position === 'W') return 'WING'
  return undefined
}

/** Optional fields are deliberately not initialized here: a resumed old match is incomplete. */
export function recordShot(stats: PlayerMatchStats, xg: number, onTarget: boolean): void {
  if (stats.xg !== undefined) stats.xg += xg
  if (stats.shotsOnTarget !== undefined && onTarget) stats.shotsOnTarget++
}

/** A created chance is the final completed pass before a teammate's shot. */
export function recordChance(stats: PlayerMatchStats, xg: number): void {
  if (stats.chancesCreated !== undefined) stats.chancesCreated++
  if (stats.xa !== undefined) stats.xa += xg
}

export function recordChanceGoal(stats: PlayerMatchStats): void {
  if (stats.chancesConverted !== undefined) stats.chancesConverted++
}

export function recordTackleAttempt(stats: PlayerMatchStats): void {
  if (stats.tackleAttempts !== undefined) stats.tackleAttempts++
}

export function recordSave(stats: PlayerMatchStats, xg = 0): void {
  if (stats.saves !== undefined) stats.saves++
  if (stats.xgConceded !== undefined && Number.isFinite(xg) && xg > 0) stats.xgConceded += xg
}

export function recordConceded(stats: PlayerMatchStats, xg = 0): void {
  if (stats.goalsConceded !== undefined) stats.goalsConceded++
  if (stats.xgConceded !== undefined && Number.isFinite(xg) && xg > 0) stats.xgConceded += xg
}

export function recordClaim(stats: PlayerMatchStats): void {
  if (stats.claims !== undefined) stats.claims++
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

/**
 * 分位置 1–10 分赛后事件评分：
 * - 门将（GK）：看重零封、失球控制、扑救率、扑救量、门线阻止超预期失球与出击摘球，大比分丢球明显扣分；
 * - 中卫（CB）：看重零封/低失球防线稳健度、抢断与拦截，进球/助攻仅作适度加成；
 * - 边后卫/翼卫（FB）：兼顾防线稳健/抢断拦截与边路组织助攻；
 * - 中场（CM）：综合传控组织、创造机会、防守拦截与攻防参与；
 * - 边锋/前锋（WING / ST）：以进球、助攻、创造机会与射正效率为核心。
 * 仅对完整记录的比赛计算；旧快照或缺失字段返回 undefined。
 */
export function performanceRating(
  stats: PlayerMatchStats,
  context?: PerformanceRatingContext,
): number | undefined {
  const { minutes, goals, assists, shots, shotsOnTarget, passes, passesCompleted, tackles, tackleAttempts, interceptions, saves } = stats
  const values = [minutes, goals, assists, shots, shotsOnTarget, passes, passesCompleted, tackles, tackleAttempts, interceptions, saves]
  if (values.some(value => typeof value !== 'number' || !Number.isFinite(value) || value < 0) || minutes <= 0 || shotsOnTarget! > shots || passesCompleted > passes || tackles > tackleAttempts!) return undefined
  if (![stats.yellowCards ?? 0, stats.redCards ?? 0].every(value => Number.isFinite(value) && value >= 0)) return undefined

  const inferredGk = (saves! > 0 || (stats.claims ?? 0) > 0 || (stats.goalsConceded ?? 0) > 0)
  const role: PerformanceRole = performanceRoleFor(context) ?? (inferredGk ? 'GK' : 'CM')

  const cc = Number.isFinite(stats.chancesCreated) ? stats.chancesCreated! : 0
  const xa = Number.isFinite(stats.xa) ? stats.xa! : 0
  const xgc = Number.isFinite(stats.xgConceded) ? stats.xgConceded! : 0
  const claims = Number.isFinite(stats.claims) ? stats.claims! : 0
  const teamGa = typeof context?.teamGoalsConceded === 'number' && Number.isFinite(context.teamGoalsConceded) && context.teamGoalsConceded >= 0
    ? context.teamGoalsConceded
    : undefined
  const conceded = typeof stats.goalsConceded === 'number' && Number.isFinite(stats.goalsConceded) && stats.goalsConceded >= 0
    ? stats.goalsConceded
    : teamGa

  const minShare = clamp(minutes / 90, 0, 1)
  const missedShots = Math.max(0, shots - shotsOnTarget!)
  const cardPenalty = (stats.yellowCards ?? 0) * 0.15 + (stats.redCards ?? 0) * 0.65
  const passAccAdj = passes >= 5 ? clamp(((passesCompleted / passes) - 0.75) * 0.8, -0.25, 0.25) : 0

  let score = 6.0

  if (role === 'GK') {
    const gc = conceded ?? 0
    const shotsFaced = saves! + gc
    const hasConcededContext = conceded !== undefined
    const saveRate = shotsFaced >= 3 ? saves! / shotsFaced : (gc === 0 ? 0.85 : 0.6)
    const cleanBonus = hasConcededContext && minutes >= 60
      ? (gc === 0 ? 1.15 : gc === 1 ? 0.55 : gc === 2 ? 0.15 : 0) * minShare
      : 0
    const concededPenalty = hasConcededContext && gc >= 3 ? Math.min(2.6, (gc - 2) * 0.25) : 0
    const saveRateAdj = hasConcededContext && shotsFaced >= 3 ? clamp((saveRate - 0.64) * 3.0, -1.0, 1.2) * minShare : 0
    const saveVol = Math.min(0.65, saves! * 0.065)
    const preventedBonus = hasConcededContext && xgc > 0 ? clamp((xgc - gc) * 0.2, -0.35, 0.45) : 0
    const claimBonus = Math.min(0.35, claims * 0.12)
    score = 6.0 + cleanBonus - concededPenalty + saveRateAdj + saveVol + preventedBonus + claimBonus
      + Math.min(0.2, passesCompleted * 0.01) + goals * 0.4 + assists! * 0.15 - cardPenalty
  } else if (role === 'CB') {
    const defClean = teamGa !== undefined
      ? (teamGa === 0 ? 1.1 : teamGa === 1 ? 0.58 : teamGa === 2 ? 0.2 : teamGa >= 4 ? -Math.min(1.4, (teamGa - 3) * 0.22) : 0) * minShare
      : 0
    const defActions = Math.min(1.4, tackles * 0.18 + interceptions * 0.13)
    const failedTacklePen = Math.max(0, tackleAttempts! - tackles) * 0.02
    score = 6.0 + defClean + defActions - failedTacklePen + Math.min(0.35, passesCompleted * 0.015) + passAccAdj
      + goals * 0.38 + assists! * 0.28 + cc * 0.08 - missedShots * 0.03 - cardPenalty
  } else if (role === 'FB') {
    const defClean = teamGa !== undefined
      ? (teamGa === 0 ? 0.95 : teamGa === 1 ? 0.5 : teamGa === 2 ? 0.18 : teamGa >= 4 ? -Math.min(1.25, (teamGa - 3) * 0.19) : 0) * minShare
      : 0
    const defActions = Math.min(1.15, tackles * 0.2 + interceptions * 0.15)
    score = 6.0 + defClean + defActions + Math.min(0.4, passesCompleted * 0.018) + passAccAdj
      + cc * 0.18 + Math.min(0.3, xa * 0.35) + assists! * 0.42 + goals * 0.45 + shotsOnTarget! * 0.06
      - missedShots * 0.03 - cardPenalty
  } else if (role === 'CM') {
    const defSupport = teamGa !== undefined
      ? (teamGa === 0 ? 0.38 : teamGa === 1 ? 0.16 : teamGa >= 5 ? -Math.min(0.5, (teamGa - 4) * 0.1) : 0) * minShare
      : 0
    const defActions = Math.min(1.0, tackles * 0.14 + interceptions * 0.1)
    score = 6.0 + defSupport + defActions + Math.min(0.45, passesCompleted * 0.016) + passAccAdj
      + cc * 0.15 + Math.min(0.3, xa * 0.3) + assists! * 0.48 + goals * 0.6 + shotsOnTarget! * 0.08
      - missedShots * 0.03 - cardPenalty
  } else if (role === 'WING') {
    score = 6.0 + goals * 0.68 + assists! * 0.5 + cc * 0.15 + Math.min(0.3, xa * 0.28) + shotsOnTarget! * 0.1
      + Math.min(0.55, tackles * 0.08 + interceptions * 0.06) + Math.min(0.35, passesCompleted * 0.012) + passAccAdj * 0.5
      - missedShots * 0.03 - cardPenalty
  } else {
    // ST
    score = 6.0 + goals * 0.66 + assists! * 0.44 + cc * 0.1 + shotsOnTarget! * 0.1
      + Math.min(0.35, tackles * 0.05 + interceptions * 0.04) + Math.min(0.25, passesCompleted * 0.01)
      - missedShots * 0.035 - cardPenalty
  }

  return Math.round(clamp(score, 1, 10) * 10) / 10
}
