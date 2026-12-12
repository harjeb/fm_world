import type { DailySlotRole, DetailedPosition, PlayerMatchStats, Position } from '../types.ts'
import type { MatchPlayerState } from './types.ts'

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
const FB_DETAILED = new Set<DetailedPosition>(['LB', 'RB'])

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
    if (input.slotId === 'st' || input.slotId === 'stl' || input.slotId === 'str' || input.slotId === 'ss' || input.slotId === 'ssl' || input.slotId === 'ssr') return 'ST'
    if (input.slotId === 'dm' || input.slotId === 'dml' || input.slotId === 'dmr' || input.slotId === 'cm' || input.slotId === 'cml' || input.slotId === 'cmr' || input.slotId === 'am') return 'CM'
  }
  if (input.detailedPosition) {
    if (input.detailedPosition === 'GK') return 'GK'
    if (input.detailedPosition === 'CB') return 'CB'
    if (FB_DETAILED.has(input.detailedPosition)) return 'FB'
    if (input.detailedPosition === 'DMF' || input.detailedPosition === 'CMF' || input.detailedPosition === 'AMF') return 'CM'
    if (input.detailedPosition === 'CF' || input.detailedPosition === 'SS') return 'ST'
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

/** 喊话反应继续使用射前 xG；只在新统计口径中调用，并在更新正式统计之前调用。 */
export function recordKeeperShoutXg(player: MatchPlayerState, xg: number): void {
  if (player.stats.xgConceded === undefined) return
  const current = player.shoutXgConceded ?? player.stats.xgConceded
  player.shoutXgConceded = current + (Number.isFinite(xg) && xg > 0 ? xg : 0)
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

/** 按次数阶梯累和：支持帽子戏法等里程碑加权，并对 4 次及以上的超高频事件按末尾权重封顶。 */
function tieredSum(count: number, weights: readonly number[]): number {
  const n = Math.max(0, Math.floor(count))
  let sum = 0
  for (let i = 0; i < n; i++) sum += weights[Math.min(i, weights.length - 1)]
  return sum
}

/** 凹函数饱和曲线：兼顾低频与高频比赛节奏，既给顶级防守/组织留足高光空间又避免线性膨胀。 */
function softCap(value: number, cap: number, scale: number): number {
  if (!(value > 0) || !(cap > 0) || !(scale > 0)) return 0
  return cap * (1 - Math.exp(-value / scale))
}

/**
 * 分位置 1–10 分赛后事件评分：
 * - 门将（GK）：看重零封、失球控制、按射正样本置信度加权的扑救率、扑救量、门线阻止超预期失球与出击摘球，大比分丢球明显扣分；
 * - 中卫（CB）：看重零封/低失球防线稳健度、抢断拦截与出球质量，高光防守可突破 8.8–10.0 参与 MVP 竞争；
 * - 边后卫/翼卫（FB）：兼顾防线稳健、边路断拦、出球推进与助攻/关键传球；
 * - 中场（CM）：综合传控组织、创造机会、防守拦截与攻防参与；
 * - 边锋/前锋（WING / ST）：消除进球/射正与助攻/造机会双重计分，对哑火与浪射适度问责，同时确保帽子戏法（≥3 球）达到 9.7–10.0 档位。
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

  const inferredRoleFromStats = stats.position
    ? performanceRoleFor(
        stats.position === 'GK' || stats.position === 'CB' || stats.position === 'W' || stats.position === 'CM' || stats.position === 'ST'
          ? { position: stats.position }
          : { detailedPosition: stats.position },
      )
    : undefined
  const inferredGk = (saves! > 0 || (stats.claims ?? 0) > 0 || (stats.goalsConceded ?? 0) > 0)
  const role: PerformanceRole = performanceRoleFor(context) ?? inferredRoleFromStats ?? (inferredGk ? 'GK' : 'CM')

  const cc = Number.isFinite(stats.chancesCreated) ? stats.chancesCreated! : 0
  const xa = Number.isFinite(stats.xa) ? stats.xa! : 0
  const xgc = Number.isFinite(stats.xgConceded) ? stats.xgConceded! : 0
  const claims = Number.isFinite(stats.claims) ? stats.claims! : 0
  const teamGa = typeof context?.teamGoalsConceded === 'number' && Number.isFinite(context.teamGoalsConceded) && context.teamGoalsConceded >= 0
    ? context.teamGoalsConceded
    : undefined
  const teamGs = typeof context?.teamGoalsScored === 'number' && Number.isFinite(context.teamGoalsScored) && context.teamGoalsScored >= 0
    ? context.teamGoalsScored
    : undefined
  const conceded = typeof stats.goalsConceded === 'number' && Number.isFinite(stats.goalsConceded) && stats.goalsConceded >= 0
    ? stats.goalsConceded
    : teamGa

  const minShare = clamp(minutes / 90, 0, 1)
  // 剔除已转化为进球/助攻的射正与造机会，避免同一事件被双重计分放大前锋优势。
  const otherSot = Math.max(0, shotsOnTarget! - goals)
  const otherCc = Math.max(0, cc - assists!)
  const missedShots = Math.max(0, shots - shotsOnTarget!)
  const cardPenalty = (stats.yellowCards ?? 0) * 0.15 + (stats.redCards ?? 0) * 0.65
  const passAccAdj = passes >= 4 ? clamp(((passesCompleted / passes) - 0.74) * 0.85, -0.25, 0.28) : 0
  const won = teamGs !== undefined && teamGa !== undefined && teamGs > teamGa
  const drew = teamGs !== undefined && teamGa !== undefined && teamGs === teamGa

  let score = 6.0

  if (role === 'GK') {
    const gc = conceded ?? 0
    const shotsFaced = saves! + gc
    const hasConcededContext = conceded !== undefined
    const saveRate = shotsFaced >= 2 ? saves! / shotsFaced : (gc === 0 ? 0.8 : 0.55)
    const rateConfidence = clamp(shotsFaced / 7, 0, 1)
    const cleanBonus = hasConcededContext && minutes >= 60
      ? (gc === 0 ? 0.84 : gc === 1 ? 0.46 : gc === 2 ? 0.22 : 0) * minShare
      : 0
    const concededPenalty = hasConcededContext && gc >= 3 ? Math.min(2.5, (gc - 2) * 0.21) : 0
    const saveRateAdj = hasConcededContext && shotsFaced >= 2
      ? clamp((saveRate - 0.64) * 2.3, -0.95, 0.88) * rateConfidence * minShare
      : 0
    const saveVol = softCap(saves! * 0.14, 1.15, 1.0)
    const preventedBonus = hasConcededContext && xgc > 0 ? clamp((xgc - gc) * 0.24, -0.4, 0.55) : 0
    const claimBonus = Math.min(0.35, claims * 0.12)
    score = 6.0 + cleanBonus - concededPenalty + saveRateAdj + saveVol + preventedBonus + claimBonus
      + Math.min(0.18, passesCompleted * 0.01) + tieredSum(goals, [0.75, 0.70, 1.20]) + tieredSum(assists!, [0.35, 0.28]) - cardPenalty
  } else if (role === 'CB') {
    const defClean = teamGa !== undefined
      ? (teamGa === 0 ? 0.84 : teamGa === 1 ? 0.48 : teamGa === 2 ? 0.22 : teamGa >= 4 ? -Math.min(1.5, (teamGa - 3) * 0.26) : 0) * minShare
      : 0
    const solidityWin = teamGa !== undefined && won && teamGa <= 1 ? 0.16 * minShare
      : teamGa !== undefined && won && teamGa === 2 ? 0.10 * minShare
      : teamGa !== undefined && drew && teamGa <= 1 ? 0.04 * minShare : 0
    // 取消按物理对抗原始次数扣分对活跃中卫的误伤，用凹函数提升铁闸高光防守天花板。
    const defActions = softCap(tackles * 0.30 + interceptions * 0.18, 2.75, 2.25)
    const buildUp = softCap(passesCompleted * 0.02, 0.30, 0.30) + passAccAdj
    const goalWeight = teamGa !== undefined && teamGa >= 4 ? [0.40, 0.32, 0.30] : [0.88, 0.84, 1.38, 0.30]
    const attack = tieredSum(goals, goalWeight) + tieredSum(assists!, [0.58, 0.45])
      + Math.min(0.34, otherCc * 0.16) + Math.min(0.18, otherSot * 0.07)
    score = 6.0 + defClean + solidityWin + defActions + buildUp + attack - missedShots * 0.025 - cardPenalty
  } else if (role === 'FB') {
    const defClean = teamGa !== undefined
      ? (teamGa === 0 ? 0.76 : teamGa === 1 ? 0.44 : teamGa === 2 ? 0.20 : teamGa >= 4 ? -Math.min(1.35, (teamGa - 3) * 0.22) : 0) * minShare
      : 0
    const solidityWin = teamGa !== undefined && won && teamGa <= 1 ? 0.15 * minShare
      : teamGa !== undefined && won && teamGa === 2 ? 0.10 * minShare
      : teamGa !== undefined && drew && teamGa <= 1 ? 0.04 * minShare : 0
    const defActions = softCap(tackles * 0.39 + interceptions * 0.24, 2.30, 1.70)
    const buildUp = softCap(passesCompleted * 0.022, 0.32, 0.30) + passAccAdj
    const attack = tieredSum(goals, [0.95, 0.90, 1.50, 0.30]) + tieredSum(assists!, [0.62, 0.48, 0.36])
      + softCap(otherCc * 0.24, 0.56, 0.50) + Math.min(0.30, xa * 0.36) + Math.min(0.22, otherSot * 0.08)
    score = 6.0 + defClean + solidityWin + defActions + buildUp + attack - missedShots * 0.025 - cardPenalty
  } else if (role === 'CM') {
    const defSupport = teamGa !== undefined
      ? (teamGa === 0 ? 0.48 : teamGa === 1 ? 0.26 : teamGa === 2 ? 0.10 : teamGa >= 5 ? -Math.min(0.55, (teamGa - 4) * 0.12) : 0) * minShare
      : 0
    const defActions = softCap(tackles * 0.28 + interceptions * 0.175, 1.80, 1.50)
    const buildUp = softCap(passesCompleted * 0.024, 0.44, 0.38) + passAccAdj
    const attack = tieredSum(goals, [0.98, 0.96, 1.66, 0.25]) + tieredSum(assists!, [0.62, 0.48, 0.38, 0.26])
      + softCap(otherCc * 0.25, 0.62, 0.50) + Math.min(0.32, xa * 0.35) + Math.min(0.25, otherSot * 0.08)
    score = 6.0 + defSupport + defActions + buildUp + attack - missedShots * 0.03 - cardPenalty
  } else if (role === 'WING') {
    const attack = tieredSum(goals, [1.00, 0.98, 1.62, 0.25, 0.15]) + tieredSum(assists!, [0.62, 0.48, 0.38, 0.24, 0.16])
      + softCap(otherCc * 0.23, 0.55, 0.50) + Math.min(0.30, xa * 0.30) + Math.min(0.28, otherSot * 0.08)
    const support = softCap(tackles * 0.14 + interceptions * 0.10, 0.44, 0.52)
      + softCap(passesCompleted * 0.016, 0.28, 0.30) + passAccAdj * 0.6
    const winBoost = won ? 0.10 * minShare : 0
    score = 6.06 + attack + support + winBoost - missedShots * 0.03 - cardPenalty
  } else {
    // ST
    const attack = tieredSum(goals, [1.06, 1.02, 1.54, 0.25, 0.15]) + tieredSum(assists!, [0.58, 0.44, 0.30, 0.18])
      + softCap(otherCc * 0.13, 0.30, 0.36) + Math.min(0.26, otherSot * 0.075)
    const support = softCap(tackles * 0.065 + interceptions * 0.045, 0.20, 0.36)
      + softCap(passesCompleted * 0.008, 0.18, 0.26) + passAccAdj * 0.32
    const blankPen = goals === 0 && assists === 0 && minutes >= 45
      ? (0.07 + Math.min(0.14, Math.max(0, shots - 2) * 0.035)) * minShare
      : 0
    const winBoost = won ? 0.10 * minShare : 0
    score = 6.0 + attack + support + winBoost - blankPen - missedShots * 0.035 - cardPenalty
  }

  return Math.round(clamp(score, 1, 10) * 10) / 10
}

/** 优先读取已落盘的本场评分，缺失时回退用完整统计实时计算（旧版缺字段战报保持 undefined）。 */
export function resolvePlayerMatchRating(stats: PlayerMatchStats): number | undefined {
  if (typeof stats.rating === 'number' && Number.isFinite(stats.rating)) {
    return Math.round(Math.max(1, Math.min(10, stats.rating)) * 10) / 10
  }
  return performanceRating(stats)
}

/** 结合出场位置或门将专项数据判断本场是否按门将视角展示简要数据。 */
export function isGoalkeeperMatchStats(stats: PlayerMatchStats): boolean {
  if (stats.position === 'GK') return true
  if (stats.position) return false
  if ((stats.saves ?? 0) > 0 || (stats.claims ?? 0) > 0) return true
  if (typeof stats.goalsConceded === 'number' && Number.isFinite(stats.goalsConceded) && stats.goalsConceded > 0 && stats.shots === 0) return true
  return stats.number === 1 && stats.shots === 0
}

/** 生成单名球员本场可读的一行简要数据（按位置自动突出进球/助攻/射正/扑救/传球/防守）。 */
export function formatPlayerBriefStats(
  stats: PlayerMatchStats,
  options: { maxItems?: number; includeCards?: boolean } = {},
): string {
  const maxItems = Math.max(1, options.maxItems ?? 5)
  const includeCards = options.includeCards ?? true
  const isGk = isGoalkeeperMatchStats(stats)
  const parts: string[] = []

  if (isGk) {
    if ((stats.saves ?? 0) > 0) parts.push(`${stats.saves}扑救`)
    if (typeof stats.goalsConceded === 'number' && Number.isFinite(stats.goalsConceded)) {
      parts.push(stats.goalsConceded === 0 && stats.minutes >= 60 ? '零封' : `失${stats.goalsConceded}球`)
    }
    if ((stats.claims ?? 0) > 0) parts.push(`${stats.claims}摘球`)
    if (stats.goals > 0) parts.push(`${stats.goals}球`)
    if ((stats.assists ?? 0) > 0) parts.push(`${stats.assists}助`)
    if (stats.passes > 0) parts.push(`传${stats.passesCompleted}/${stats.passes}`)
  } else {
    if (stats.goals > 0) parts.push(`${stats.goals}球`)
    if ((stats.assists ?? 0) > 0) parts.push(`${stats.assists}助`)
    if (stats.shots > 0) {
      if (typeof stats.shotsOnTarget === 'number' && Number.isFinite(stats.shotsOnTarget)) {
        parts.push(`射${stats.shots}(正${stats.shotsOnTarget})`)
      } else {
        parts.push(`射${stats.shots}`)
      }
    }
    if ((stats.chancesCreated ?? 0) > 0) parts.push(`造机会${stats.chancesCreated}`)
    if (stats.passes > 0) parts.push(`传${stats.passesCompleted}/${stats.passes}`)
    if (stats.tackles > 0 && stats.interceptions > 0 && parts.length >= maxItems - 1) {
      parts.push(`断${stats.tackles}/拦${stats.interceptions}`)
    } else {
      if (stats.tackles > 0) parts.push(`抢断${stats.tackles}`)
      if (stats.interceptions > 0) parts.push(`拦截${stats.interceptions}`)
    }
  }

  if (includeCards) {
    if ((stats.redCards ?? 0) > 0) parts.push('红牌')
    else if ((stats.yellowCards ?? 0) > 0) parts.push('黄牌')
  }

  if (parts.length === 0) {
    if (stats.touches > 0) return `触球${stats.touches}`
    return `出场${Math.max(1, Math.round(stats.minutes))}'`
  }

  return parts.slice(0, maxItems).join(' · ')
}

/** 悬停提示用的更完整数据摘要（含 xG、传球成功率、跑动距离、剩余体力等）。 */
export function formatPlayerMatchDetailLine(stats: PlayerMatchStats): string {
  const items: string[] = [`出场 ${Math.round(stats.minutes)} 分钟`]
  if (stats.goals > 0 || (stats.assists ?? 0) > 0) {
    items.push(`进球 ${stats.goals}${typeof stats.assists === 'number' ? ` / 助攻 ${stats.assists}` : ''}`)
  }
  if (stats.shots > 0) {
    const onTarget = typeof stats.shotsOnTarget === 'number' ? `（射正 ${stats.shotsOnTarget}）` : ''
    const xg = typeof stats.xg === 'number' && Number.isFinite(stats.xg) ? ` · xG ${stats.xg.toFixed(2)}` : ''
    items.push(`射门 ${stats.shots}${onTarget}${xg}`)
  }
  if ((stats.chancesCreated ?? 0) > 0) {
    const xa = typeof stats.xa === 'number' && Number.isFinite(stats.xa) && stats.xa > 0 ? `（xA ${stats.xa.toFixed(2)}）` : ''
    items.push(`创造机会 ${stats.chancesCreated}${xa}`)
  }
  if (stats.passes > 0) {
    const pct = Math.round((stats.passesCompleted / stats.passes) * 100)
    items.push(`传球 ${stats.passesCompleted}/${stats.passes}（${pct}%）`)
  }
  if (stats.tackles > 0 || stats.interceptions > 0) {
    const attemptText = typeof stats.tackleAttempts === 'number' && stats.tackleAttempts > stats.tackles
      ? `${stats.tackles}/${stats.tackleAttempts}`
      : `${stats.tackles}`
    items.push(`抢断 ${attemptText} · 拦截 ${stats.interceptions}`)
  }
  if ((stats.saves ?? 0) > 0 || (stats.goalsConceded ?? 0) > 0 || (stats.claims ?? 0) > 0) {
    const gkParts: string[] = []
    if ((stats.saves ?? 0) > 0) gkParts.push(`扑救 ${stats.saves}`)
    if (typeof stats.goalsConceded === 'number') gkParts.push(`失球 ${stats.goalsConceded}`)
    if ((stats.claims ?? 0) > 0) gkParts.push(`摘球 ${stats.claims}`)
    items.push(gkParts.join(' · '))
  }
  if (stats.distance > 0) items.push(`跑动 ${Math.round(stats.distance)}m`)
  items.push(`剩余体力 ${Math.round(stats.staminaLeft)}%`)
  return items.join(' · ')
}
