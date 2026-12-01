import type { PlayerMatchStats } from '../types.ts'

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

/**
 * A transparent, game-specific 1–10 event rating, not an external provider's rating.
 * Calculated only for full recordings; legacy/in-progress old matches remain unknown.
 */
export function performanceRating(stats: PlayerMatchStats): number | undefined {
  const { minutes, goals, assists, shots, shotsOnTarget, passes, passesCompleted, tackles, tackleAttempts, interceptions, saves } = stats
  const values = [minutes, goals, assists, shots, shotsOnTarget, passes, passesCompleted, tackles, tackleAttempts, interceptions, saves]
  if (values.some(value => typeof value !== 'number' || !Number.isFinite(value) || value < 0) || minutes <= 0 || shotsOnTarget! > shots || passesCompleted > passes || tackles > tackleAttempts!) return undefined
  if (![stats.yellowCards ?? 0, stats.redCards ?? 0].every(value => Number.isFinite(value) && value >= 0)) return undefined
  const score = 6 + goals * 0.8 + assists! * 0.5 + shotsOnTarget! * 0.1 + tackles * 0.07 + interceptions * 0.05 + saves! * 0.08
    + Math.min(0.4, passesCompleted * 0.01) - (shots - shotsOnTarget!) * 0.025 - (stats.yellowCards ?? 0) * 0.15 - (stats.redCards ?? 0) * 0.6
  return Math.round(Math.max(1, Math.min(10, score)) * 10) / 10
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
