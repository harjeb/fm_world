import type { GameState, MatchRecord, PlayerMatchStats } from './types.ts'
import { isOfficialPlayerStatRecord, matchKeeperConceded } from './player-stats.ts'

export type PerformanceCompetition = 'all' | 'league' | 'cup'
export type PerformancePeriod = 'season' | 'career'

type Metric = 'goals' | 'assists' | 'shots' | 'passes' | 'passesCompleted' | 'tackles' | 'interceptions' | 'distance' | 'touches' | 'yellowCards' | 'redCards'
const metrics: Metric[] = ['goals', 'assists', 'shots', 'passes', 'passesCompleted', 'tackles', 'interceptions', 'distance', 'touches', 'yellowCards', 'redCards']
export type AdvancedMetric = 'shotsOnTarget' | 'xg' | 'chancesCreated' | 'chancesConverted' | 'xa' | 'tackleAttempts' | 'rating' | 'saves' | 'goalsConceded' | 'claims' | 'xgConceded'
const directAdvancedMetrics: Exclude<AdvancedMetric, 'goalsConceded'>[] = ['shotsOnTarget', 'xg', 'chancesCreated', 'chancesConverted', 'xa', 'tackleAttempts', 'rating', 'saves', 'claims', 'xgConceded']
const advancedMetrics: AdvancedMetric[] = [...directAdvancedMetrics, 'goalsConceded']
type RateTotals = { success: number; attempts: number; matches: number }
type DeltaTotals = { value: number; matches: number }
export type PerformanceTotals = {
  appearances: number
  minutes: number
  wins: number
  resultsKnown: number
  cleanSheets: number
  coverage: Record<AdvancedMetric, number>
  metricMinutes: { saves: number; goalsConceded: number }
  tackleRate: RateTotals
  chanceRate: RateTotals
  saveRate: RateTotals
  goalsPrevented: DeltaTotals
} & Record<Metric | AdvancedMetric, number | null>

export type PlayerCareerResponse = {
  playerId: string
  seasonIndex: number
  season: Record<PerformanceCompetition, PerformanceTotals>
  career: Record<PerformanceCompetition, PerformanceTotals>
}

export function playerStatsSourceId(stats: Pick<PlayerMatchStats, 'sourceId' | 'playerId'>): string {
  if (stats.sourceId != null && stats.sourceId !== '') return stats.sourceId
  // Engine IDs may have a side prefix; source IDs themselves can contain colons.
  const idx = stats.playerId.indexOf(':')
  return idx >= 0 ? stats.playerId.slice(idx + 1) : stats.playerId
}

export function emptyPerformanceTotals(): PerformanceTotals {
  return {
    appearances: 0,
    minutes: 0,
    wins: 0,
    resultsKnown: 0,
    cleanSheets: 0,
    ...Object.fromEntries(metrics.map(key => [key, null])),
    ...Object.fromEntries(advancedMetrics.map(key => [key, null])),
    coverage: Object.fromEntries(advancedMetrics.map(key => [key, 0])),
    metricMinutes: { saves: 0, goalsConceded: 0 },
    tackleRate: { success: 0, attempts: 0, matches: 0 },
    chanceRate: { success: 0, attempts: 0, matches: 0 },
    saveRate: { success: 0, attempts: 0, matches: 0 },
    goalsPrevented: { value: 0, matches: 0 },
  } as PerformanceTotals
}

function category(record: Pick<MatchRecord, 'isLeague'>): Exclude<PerformanceCompetition, 'all'> {
  return record.isLeague ? 'league' : 'cup'
}
function belongs(stats: PlayerMatchStats, id: string): boolean {
  if (stats.sourceId != null) return stats.sourceId === id
  return stats.playerId === id || stats.playerId.slice(stats.playerId.indexOf(':') + 1) === id
}
function valid(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

/** 将单场正式比赛的个人数据累加到 PerformanceTotals（服务端跨队生涯库与前端本地统计共用）。 */
export function accumulatePerformanceMatch(
  totals: PerformanceTotals,
  record: Pick<MatchRecord, 'score' | 'durationSeconds' | 'playbackSeconds' | 'goalDetails'>,
  stats: PlayerMatchStats,
): void {
  const firstMatch = totals.appearances === 0
  if (firstMatch) {
    for (const key of metrics) totals[key] = 0
  }
  totals.appearances++
  totals.minutes += stats.minutes
  if ((stats.side === 'home' || stats.side === 'away') && valid(record.score?.home) && valid(record.score?.away)) {
    totals.resultsKnown++
    if (record.score[stats.side] > record.score[stats.side === 'home' ? 'away' : 'home']) totals.wins++
  }
  for (const key of metrics) {
    // 两代引擎从初版起只在领牌时写入字段；缺省表示零，不能误当成旧数据缺失。
    const value = key === 'yellowCards' || key === 'redCards' ? stats[key] ?? 0 : stats[key]
    if (!valid(value)) totals[key] = null
    else if (totals[key] !== null) totals[key] += value
  }
  for (const key of directAdvancedMetrics) {
    const value = stats[key]
    if (!valid(value) || (key === 'rating' && (value < 1 || value > 10))) continue
    totals[key] = (totals[key] ?? 0) + value
    totals.coverage[key]++
  }
  if (valid(stats.saves)) totals.metricMinutes.saves += stats.minutes
  const { conceded, cleanSheet } = matchKeeperConceded(record as MatchRecord, stats)
  if (conceded !== null) {
    totals.goalsConceded = (totals.goalsConceded ?? 0) + conceded
    totals.coverage.goalsConceded++
    totals.metricMinutes.goalsConceded += stats.minutes
    if (cleanSheet) totals.cleanSheets++
  }
  if (valid(stats.saves) && conceded !== null) {
    totals.saveRate.success += stats.saves
    totals.saveRate.attempts += stats.saves + conceded
    totals.saveRate.matches++
  }
  if (valid(stats.xgConceded) && conceded !== null) {
    totals.goalsPrevented.value += stats.xgConceded - conceded
    totals.goalsPrevented.matches++
  }
  if (valid(stats.tackles) && valid(stats.tackleAttempts) && stats.tackles <= stats.tackleAttempts) {
    totals.tackleRate.success += stats.tackles
    totals.tackleRate.attempts += stats.tackleAttempts
    totals.tackleRate.matches++
  }
  if (valid(stats.chancesCreated) && valid(stats.chancesConverted) && stats.chancesConverted <= stats.chancesCreated) {
    totals.chanceRate.success += stats.chancesConverted
    totals.chanceRate.attempts += stats.chancesCreated
    totals.chanceRate.matches++
  }
}

/** 合并两份互斥比赛集合的 PerformanceTotals（如不同赛季或联赛+杯赛）。 */
export function mergePerformanceTotals(a: PerformanceTotals, b: PerformanceTotals): PerformanceTotals {
  if (!a.appearances) return structuredClone(b)
  if (!b.appearances) return structuredClone(a)
  const out = emptyPerformanceTotals()
  out.appearances = a.appearances + b.appearances
  out.minutes = a.minutes + b.minutes
  out.wins = a.wins + b.wins
  out.resultsKnown = a.resultsKnown + b.resultsKnown
  out.cleanSheets = a.cleanSheets + b.cleanSheets
  for (const key of metrics) {
    out[key] = a[key] !== null && b[key] !== null ? a[key]! + b[key]! : null
  }
  for (const key of advancedMetrics) {
    out.coverage[key] = a.coverage[key] + b.coverage[key]
    out[key] = a[key] === null && b[key] === null ? null : (a[key] ?? 0) + (b[key] ?? 0)
  }
  out.metricMinutes = {
    saves: a.metricMinutes.saves + b.metricMinutes.saves,
    goalsConceded: a.metricMinutes.goalsConceded + b.metricMinutes.goalsConceded,
  }
  out.tackleRate = {
    success: a.tackleRate.success + b.tackleRate.success,
    attempts: a.tackleRate.attempts + b.tackleRate.attempts,
    matches: a.tackleRate.matches + b.tackleRate.matches,
  }
  out.chanceRate = {
    success: a.chanceRate.success + b.chanceRate.success,
    attempts: a.chanceRate.attempts + b.chanceRate.attempts,
    matches: a.chanceRate.matches + b.chanceRate.matches,
  }
  out.saveRate = {
    success: a.saveRate.success + b.saveRate.success,
    attempts: a.saveRate.attempts + b.saveRate.attempts,
    matches: a.saveRate.matches + b.saveRate.matches,
  }
  out.goalsPrevented = {
    value: a.goalsPrevented.value + b.goalsPrevented.value,
    matches: a.goalsPrevented.matches + b.goalsPrevented.matches,
  }
  return out
}

/** Basic totals require complete history. New metrics use only recorded appearances and expose coverage. */
export function aggregatePerformance(state: Pick<GameState, 'matchHistory' | 'challengeHistory' | 'season'>, playerId: string, period: PerformancePeriod, competition: PerformanceCompetition): PerformanceTotals {
  const totals = emptyPerformanceTotals()
  const seen = new Set<string>()
  for (const record of [...(state.matchHistory ?? []), ...(state.challengeHistory ?? [])]) {
    if (!isOfficialPlayerStatRecord(record)) continue
    if (period === 'season' && (record.seasonIndex ?? 1) !== state.season.index) continue
    if (competition !== 'all' && category(record) !== competition) continue
    if (record.id && seen.has(record.id)) continue
    const stats = (record.playerStats ?? []).find(row => belongs(row, playerId) && valid(row.minutes) && row.minutes > 0)
    if (!stats) continue
    if (record.id) seen.add(record.id)
    accumulatePerformanceMatch(totals, record, stats)
  }
  return totals
}


export const averageRating = (total: PerformanceTotals): number | null => total.rating !== null && total.coverage.rating > 0 ? total.rating / total.coverage.rating : null
