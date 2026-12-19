/**
 * S6 双引擎平衡性测试 · 统计层。
 *
 * 口径（与 docs/match-engine-attribute-skill-rebalance-plan.md §4.2 一致）：
 * - 换边对为统计单位：同一 seed 下 leg0 = A 队主场、leg1 = A 队客场；主客差、A 队差值都先按对平均；
 * - 均值给 95% 置信区间（双侧 Student-t，df=n−1）；
 * - 双引擎差值按 (scenario, pair, leg) 同种子配对，报 n / 均值 / 95% CI / p；
 * - 多重比较用 Holm–Bonferroni（α=0.05）修正 p 值后再判定是否显著；
 * - 引擎没有采集的指标为 null，从样本中剔除并记录 n，绝不按 0 参与统计。
 */
import crypto from 'node:crypto'
import type { EngineId, MatchRow } from './core.ts'

export type CI = { n: number; mean: number; sd: number; se: number; ci95: [number, number] }

export const EMPTY_CI: CI = { n: 0, mean: 0, sd: 0, se: 0, ci95: [0, 0] }

/** 双侧 95% Student-t 临界值（df 1..30 精确，>30 用分段近似）。 */
const T95: Record<number, number> = {
  1: 12.706, 2: 4.303, 3: 3.182, 4: 2.776, 5: 2.571, 6: 2.447, 7: 2.365, 8: 2.306, 9: 2.262, 10: 2.228,
  11: 2.201, 12: 2.179, 13: 2.160, 14: 2.145, 15: 2.131, 16: 2.120, 17: 2.110, 18: 2.101, 19: 2.093, 20: 2.086,
  21: 2.080, 22: 2.074, 23: 2.069, 24: 2.064, 25: 2.060, 26: 2.056, 27: 2.052, 28: 2.048, 29: 2.045, 30: 2.042,
}

export function tCrit(df: number): number {
  if (df <= 0) return 0
  if (T95[df]) return T95[df]
  if (df < 45) return 2.021
  if (df < 80) return 2.000
  return 1.960
}

const round = (value: number, digits = 4): number => {
  const scale = 10 ** digits
  return Math.round(value * scale) / scale
}

export function meanCI(values: number[]): CI {
  const n = values.length
  if (n === 0) return { ...EMPTY_CI }
  const mean = values.reduce((a, b) => a + b, 0) / n
  const sd = n > 1 ? Math.sqrt(values.reduce((s, v) => s + (v - mean) ** 2, 0) / (n - 1)) : 0
  const se = sd / Math.sqrt(n)
  const half = tCrit(n - 1) * se
  return { n, mean: round(mean), sd: round(sd), se: round(se), ci95: [round(mean - half), round(mean + half)] }
}

/**
 * 比例（胜/平/负率，单位 %）的 95% CI：Wilson 得分区间。
 * 不能用 t 区间——饱和比例（如 100%）的 t 区间会给出 [100.0, 100.0] 或上沿 100.4 这种越界值。
 */
export function wilsonPct(successes: number, n: number): CI {
  if (n <= 0) return { ...EMPTY_CI }
  const z = 1.959963984540054
  const p = successes / n
  const denom = 1 + (z * z) / n
  const center = (p + (z * z) / (2 * n)) / denom
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / denom
  const low = Math.max(0, center - half)
  const high = Math.min(1, center + half)
  return {
    n,
    mean: round(p * 100),
    sd: round(Math.sqrt(p * (1 - p)) * 100),
    se: round(Math.sqrt((p * (1 - p)) / n) * 100),
    ci95: [round(low * 100), round(high * 100)],
  }
}

const countWins = (rows: MatchRow[], fn: (row: MatchRow) => boolean): number => rows.reduce((sum, row) => (fn(row) ? sum + 1 : sum), 0)

/** 标准正态 CDF（Abramowitz–Stegun 7.1.26，绝对误差 < 1.5e-7）。 */
function erf(x: number): number {
  const sign = x < 0 ? -1 : 1
  const ax = Math.abs(x)
  const t = 1 / (1 + 0.3275911 * ax)
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-ax * ax)
  return sign * y
}

const normCdf = (z: number): number => 0.5 * (1 + erf(z / Math.SQRT2))

/** 配对差值的双侧 p 值（n≥30 时用正态近似；n 小的时候报告 CI 为主）。 */
export function pairedP(values: number[]): number | null {
  if (values.length < 2) return null
  const n = values.length
  const mean = values.reduce((a, b) => a + b, 0) / n
  const sd = Math.sqrt(values.reduce((s, v) => s + (v - mean) ** 2, 0) / (n - 1))
  if (sd === 0) return mean === 0 ? 1 : 0
  const se = sd / Math.sqrt(n)
  return Math.max(0, Math.min(1, 2 * (1 - normCdf(Math.abs(mean / se)))))
}

/** Holm–Bonferroni：返回按输入顺序的修正 p 值。 */
export function holmBonferroni(pValues: (number | null)[]): (number | null)[] {
  const items = pValues
    .map((p, index) => ({ p, index }))
    .filter((item): item is { p: number; index: number } => item.p !== null)
    .sort((a, b) => a.p - b.p)
  const adjusted = new Array<number | null>(pValues.length).fill(null)
  const m = items.length
  let running = 0
  items.forEach((item, order) => {
    const value = Math.min(1, Math.max(running, (m - order) * item.p))
    running = value
    adjusted[item.index] = value
  })
  return adjusted
}

/* ------------------------------ 指标 ------------------------------ */

export type MetricId =
  | 'totalGoals'
  | 'shotsTotal'
  | 'onTargetTotal'
  | 'xgTotal'
  | 'passesTotal'
  | 'passAccuracyTotal'
  | 'possessionHome'
  | 'tacklesTotal'
  | 'interceptionsTotal'
  | 'foulsTotal'
  | 'cornersTotal'
  | 'yellowTotal'
  | 'distanceTotalKm'
  | 'homeGD'
  | 'teamAWinPct'
  | 'homeWinPct'
  | 'awayWinPct'
  | 'drawPct'
  | 'gkSavesTotal'
  | 'gkHoldRatePooled'
  | 'penaltiesTotal'

export type MetricDef = {
  id: MetricId
  label: string
  unit: 'perMatch' | 'pct' | 'pp' | 'km'
  /** 单场取值；两套引擎都必须能算出来，否则返回 null。 */
  value: (row: MatchRow) => number | null
  /**
   * §九 双引擎偏差容差（同口径判定：|PES−fast| 的 95% CI 是否整个落在容差内）。
   * 来源：docs/match-engine-attribute-skill-rebalance-plan.md §4.2 的绝对目标 + 本测试提出的
   * 双引擎一致性容差（仓库里没有独立的 §九 数值表，报告里会明确标注这一点）。
   */
  tolerance: number
  /** 相对容差（%）：|Δ| / |PES 均值| 必须不超过它；用于 §九 的「射门差 ≤15%」类口径。 */
  relativeTolerance?: number
  toleranceNote: string
}

export const METRICS: MetricDef[] = [
  {
    id: 'totalGoals',
    label: '场均总进球',
    unit: 'perMatch',
    value: (row) => row.score.home + row.score.away,
    // §九（coordinator 转述）：两引擎场均总进球差 ≤ 0.20。
    tolerance: 0.2,
    toleranceNote: '§九：|Δ总进球| ≤ 0.20（coordinator 转述原目标文档）；§4.2 绝对目标 2.8–3.6 球',
  },
  {
    id: 'shotsTotal',
    label: '场均总射门',
    unit: 'perMatch',
    value: (row) => row.stats.home.shots + row.stats.away.shots,
    tolerance: 3,
    relativeTolerance: 15,
    toleranceNote: '§九：射门相对差 ≤ 15%（coordinator 转述）；绝对容差 ±3 脚（提议）；§4.2 目标 18–30 脚',
  },
  {
    id: 'onTargetTotal',
    label: '场均总射正',
    unit: 'perMatch',
    value: (row) => row.stats.home.shotsOnTarget + row.stats.away.shotsOnTarget,
    tolerance: 2,
    toleranceNote: '§4.2 目标 8–14 脚；差值容差 ±2 脚（提议）',
  },
  {
    id: 'xgTotal',
    label: '场均总 xG',
    unit: 'perMatch',
    value: (row) => row.stats.home.xg + row.stats.away.xg,
    tolerance: 0.4,
    toleranceNote: '与进球同量纲；差值容差 ±0.4（提议）',
  },
  {
    id: 'passesTotal',
    label: '场均总传球',
    unit: 'perMatch',
    value: (row) => row.stats.home.passes + row.stats.away.passes,
    tolerance: 60,
    toleranceNote: '两引擎传球口径差异大（PES 物理传球 vs v2 整步）；容差 ±60（提议）',
  },
  {
    id: 'passAccuracyTotal',
    label: '总传球成功率',
    unit: 'pct',
    value: (row) => {
      const passes = row.stats.home.passes + row.stats.away.passes
      if (!passes) return null
      return ((row.stats.home.passesCompleted + row.stats.away.passesCompleted) / passes) * 100
    },
    tolerance: 5,
    toleranceNote: '§4.2 要求"贴近 PES 体系"；差值容差 ±5pp（提议）',
  },
  {
    id: 'possessionHome',
    label: '主队控球率',
    unit: 'pct',
    value: (row) => row.stats.home.possession,
    tolerance: 4,
    toleranceNote: '差值容差 ±4pp（提议）',
  },
  {
    id: 'tacklesTotal',
    label: '场均总抢断',
    unit: 'perMatch',
    value: (row) => row.stats.home.tackles + row.stats.away.tackles,
    tolerance: 4,
    toleranceNote: '§4.2 指出两引擎抢断口径割裂（0.6 次）；差值容差 ±4（提议）',
  },
  {
    id: 'interceptionsTotal',
    label: '场均总拦截',
    unit: 'perMatch',
    value: (row) => row.stats.home.interceptions + row.stats.away.interceptions,
    tolerance: 8,
    toleranceNote: '差值容差 ±8（提议）',
  },
  {
    id: 'foulsTotal',
    label: '场均总犯规',
    unit: 'perMatch',
    value: (row) => row.stats.home.fouls + row.stats.away.fouls,
    tolerance: 3,
    toleranceNote: '差值容差 ±3（提议）',
  },
  {
    id: 'cornersTotal',
    label: '场均总角球',
    unit: 'perMatch',
    value: (row) => row.stats.home.corners + row.stats.away.corners,
    tolerance: 2,
    toleranceNote: '差值容差 ±2（提议）',
  },
  {
    id: 'yellowTotal',
    label: '场均总黄牌',
    unit: 'perMatch',
    value: (row) => row.stats.home.yellowCards + row.stats.away.yellowCards,
    tolerance: 1,
    toleranceNote: '差值容差 ±1（提议）',
  },
  {
    id: 'distanceTotalKm',
    label: '场均总跑动(km)',
    unit: 'km',
    value: (row) => (row.stats.home.distance + row.stats.away.distance) / 1000,
    tolerance: 2,
    toleranceNote: '两引擎跑动口径不同；差值容差 ±2 km（提议）',
  },
  {
    id: 'homeGD',
    label: '主队净胜球',
    unit: 'perMatch',
    value: (row) => row.score.home - row.score.away,
    tolerance: 0.4,
    toleranceNote: '§4.2 满级主场目标 +0.20~+0.45；差值容差 ±0.4（提议）',
  },
  {
    id: 'homeWinPct',
    label: '主胜率',
    unit: 'pp',
    value: (row) => (row.score.home > row.score.away ? 100 : 0),
    tolerance: 5,
    toleranceNote: '§4.2 无主场加成主客胜率差 ±5pp；单侧容差 ±5pp（提议）',
  },
  {
    id: 'awayWinPct',
    label: '客胜率',
    unit: 'pp',
    value: (row) => (row.score.home < row.score.away ? 100 : 0),
    tolerance: 5,
    toleranceNote: '同上（提议）',
  },
  {
    id: 'drawPct',
    label: '平局率',
    unit: 'pp',
    value: (row) => (row.score.home === row.score.away ? 100 : 0),
    tolerance: 5,
    toleranceNote: '差值容差 ±5pp（提议）',
  },
  {
    id: 'gkSavesTotal',
    label: '场均总扑救',
    unit: 'perMatch',
    value: (row) => row.gk.home.saves + row.gk.away.saves,
    tolerance: 2,
    toleranceNote: '差值容差 ±2（提议）',
  },
  {
    id: 'gkHoldRatePooled',
    label: '门将抱稳率',
    unit: 'pct',
    value: (row) => {
      const hold = row.gk.home.holdSaves + row.gk.away.holdSaves
      const denom = hold + row.gk.home.cornerParries + row.gk.home.looseParries
        + row.gk.away.cornerParries + row.gk.away.looseParries
      return denom > 0 ? (hold / denom) * 100 : null
    },
    tolerance: 8,
    toleranceNote: '§4.2 要求抱稳率正常（PES 45.5% / 抽象 38.9% 历史值）；差值容差 ±8pp（提议）',
  },
  {
    id: 'penaltiesTotal',
    label: '场均点球事件',
    unit: 'perMatch',
    value: (row) => row.events.penalty ?? 0,
    tolerance: 0.2,
    toleranceNote: '§4.2 历史 0.15–0.30 粒；差值容差 ±0.2（提议）',
  },
]

/* ------------------------------ 汇总 ------------------------------ */

export type WinRates = { home: CI; draw: CI; away: CI; homeMinusAway: CI; homeGD: CI }

export type GkSummary = {
  saves: CI
  holdSaves: CI
  cornerParries: CI
  looseParries: CI
  holdRate: CI | null
  claims: CI
  conceded: CI
  xgConceded: CI
  rating: CI | null
}

export type ScenarioEngineSummary = {
  scenario: string
  engine: EngineId
  matches: number
  pairs: number
  scoreDist: {
    totalGoals: Record<string, number>
    homeGoals: Record<string, number>
    awayGoals: Record<string, number>
    scorelines: { score: string; count: number; pct: number }[]
  }
  winRates: WinRates
  /** A 队（实力差距实验里的基准队）视角：leg0 = A 主场，leg1 = A 客场。 */
  teamA: {
    winPct: CI
    drawPct: CI
    lossPct: CI
    goalDiff: CI
    goalsFor: CI
    goalsAgainst: CI
    shotsFor: CI
    shotsOnTargetFor: CI
    xgFor: CI
    possessionFor: CI
    passAccuracyFor: CI
  }
  totals: Record<string, CI>
  home: Record<string, CI>
  gk: GkSummary
  player: Record<string, CI>
  extended: Record<string, { mean: number; ci95: [number, number]; n: number } | null>
  skillTriggers: Record<string, { conditions: number; applied: number; players: number; minutes: number; per90: number | null }>
  uncollected: string[]
}

const histogram = (values: number[]): Record<string, number> => {
  const out: Record<string, number> = {}
  for (const value of values) out[String(value)] = (out[String(value)] ?? 0) + 1
  return Object.fromEntries(Object.entries(out).sort((a, b) => Number(a[0]) - Number(b[0])))
}

function ciOrNull(values: (number | null)[]): CI {
  return meanCI(values.filter((v): v is number => v !== null))
}

const EXTENDED_KEYS = [
  'plMean', 'cfPct', 'widthMean', 'defensiveWidthMean', 'defLineMean', 'hlrPer10', 'efPct',
  'pressRate', 'pressAssignmentsPerMinute', 'decideIntervalSeconds', 'staminaEndOutfield',
  'possessionSeconds', 'oppPossessionSeconds',
] as const

/** 按 (pair, leg) 求换边对平均：leg0/leg1 各一条记录，先平均再进 CI。 */
function pairMeans(rows: MatchRow[], fn: (row: MatchRow) => number | null): number[] {
  const byPair = new Map<number, MatchRow[]>()
  for (const row of rows) {
    const list = byPair.get(row.pair) ?? []
    list.push(row)
    byPair.set(row.pair, list)
  }
  const out: number[] = []
  for (const list of byPair.values()) {
    const values = list.map(fn).filter((v): v is number => v !== null)
    if (values.length) out.push(values.reduce((a, b) => a + b, 0) / values.length)
  }
  return out
}

export function summarizeScenarioEngine(rows: MatchRow[], scenario: string, engine: EngineId): ScenarioEngineSummary {
  const matches = rows.length
  const pairs = new Set(rows.map((row) => row.pair)).size
  const totals: Record<string, CI> = {}
  const home: Record<string, CI> = {}
  const totalField = (pick: (row: MatchRow) => [number, number]) => rows.map((row) => pick(row)[0] + pick(row)[1])
  const homeField = (pick: (row: MatchRow) => [number, number]) => rows.map((row) => pick(row)[0])

  totals.totalGoals = meanCI(totalField((row) => [row.score.home, row.score.away]))
  totals.shots = meanCI(totalField((row) => [row.stats.home.shots, row.stats.away.shots]))
  totals.shotsOnTarget = meanCI(totalField((row) => [row.stats.home.shotsOnTarget, row.stats.away.shotsOnTarget]))
  totals.xg = meanCI(totalField((row) => [row.stats.home.xg, row.stats.away.xg]))
  totals.passes = meanCI(totalField((row) => [row.stats.home.passes, row.stats.away.passes]))
  totals.passAccuracy = meanCI(rows.map((row) => {
    const passes = row.stats.home.passes + row.stats.away.passes
    return passes ? ((row.stats.home.passesCompleted + row.stats.away.passesCompleted) / passes) * 100 : Number.NaN
  }).filter(Number.isFinite))
  totals.tackles = meanCI(totalField((row) => [row.stats.home.tackles, row.stats.away.tackles]))
  totals.interceptions = meanCI(totalField((row) => [row.stats.home.interceptions, row.stats.away.interceptions]))
  totals.fouls = meanCI(totalField((row) => [row.stats.home.fouls, row.stats.away.fouls]))
  totals.corners = meanCI(totalField((row) => [row.stats.home.corners, row.stats.away.corners]))
  totals.yellowCards = meanCI(totalField((row) => [row.stats.home.yellowCards, row.stats.away.yellowCards]))
  totals.redCards = meanCI(totalField((row) => [row.stats.home.redCards, row.stats.away.redCards]))
  totals.distanceKm = meanCI(rows.map((row) => (row.stats.home.distance + row.stats.away.distance) / 1000))
  totals.penalties = meanCI(rows.map((row) => row.events.penalty ?? 0))
  totals.injuries = meanCI(rows.map((row) => row.events.injury ?? 0))
  totals.substitutions = meanCI(rows.map((row) => row.events.sub ?? 0))

  home.possession = meanCI(homeField((row) => [row.stats.home.possession, row.stats.away.possession]))
  home.goals = meanCI(rows.map((row) => row.score.home))
  home.shots = meanCI(rows.map((row) => row.stats.home.shots))
  home.shotsOnTarget = meanCI(rows.map((row) => row.stats.home.shotsOnTarget))
  home.xg = meanCI(rows.map((row) => row.stats.home.xg))
  home.passAccuracy = meanCI(rows.map((row) => (row.stats.home.passes ? (row.stats.home.passesCompleted / row.stats.home.passes) * 100 : Number.NaN)).filter(Number.isFinite))

  const aIsHome = (row: MatchRow) => row.leg === 0
  const aGoals = (row: MatchRow) => (aIsHome(row) ? row.score.home : row.score.away)
  const bGoals = (row: MatchRow) => (aIsHome(row) ? row.score.away : row.score.home)
  const aStat = (row: MatchRow, pick: (side: MatchRow['stats']['home']) => number) => pick(aIsHome(row) ? row.stats.home : row.stats.away)
  const teamA: ScenarioEngineSummary['teamA'] = {
    // 胜/平/负是饱和比例：用 Wilson 区间，避免 t 区间越过 0–100。
    winPct: wilsonPct(countWins(rows, (row) => aGoals(row) > bGoals(row)), rows.length),
    drawPct: wilsonPct(countWins(rows, (row) => aGoals(row) === bGoals(row)), rows.length),
    lossPct: wilsonPct(countWins(rows, (row) => aGoals(row) < bGoals(row)), rows.length),
    goalDiff: meanCI(pairMeans(rows, (row) => aGoals(row) - bGoals(row))),
    goalsFor: meanCI(rows.map(aGoals)),
    goalsAgainst: meanCI(rows.map(bGoals)),
    shotsFor: meanCI(rows.map((row) => aStat(row, (side) => side.shots))),
    shotsOnTargetFor: meanCI(rows.map((row) => aStat(row, (side) => side.shotsOnTarget))),
    xgFor: meanCI(rows.map((row) => aStat(row, (side) => side.xg))),
    possessionFor: meanCI(rows.map((row) => aStat(row, (side) => side.possession))),
    passAccuracyFor: meanCI(rows.map((row) => {
      const side = aIsHome(row) ? row.stats.home : row.stats.away
      return side.passes ? (side.passesCompleted / side.passes) * 100 : Number.NaN
    }).filter(Number.isFinite)),
  }

  const winRates: WinRates = {
    home: wilsonPct(countWins(rows, (row) => row.score.home > row.score.away), rows.length),
    draw: wilsonPct(countWins(rows, (row) => row.score.home === row.score.away), rows.length),
    away: wilsonPct(countWins(rows, (row) => row.score.home < row.score.away), rows.length),
    homeMinusAway: meanCI(pairMeans(rows, (row) => (row.score.home > row.score.away ? 100 : 0) - (row.score.home < row.score.away ? 100 : 0))),
    homeGD: meanCI(pairMeans(rows, (row) => row.score.home - row.score.away)),
  }

  const gk: ScenarioEngineSummary['gk'] = {
    saves: meanCI(totalField((row) => [row.gk.home.saves, row.gk.away.saves])),
    holdSaves: meanCI(totalField((row) => [row.gk.home.holdSaves, row.gk.away.holdSaves])),
    cornerParries: meanCI(totalField((row) => [row.gk.home.cornerParries, row.gk.away.cornerParries])),
    looseParries: meanCI(totalField((row) => [row.gk.home.looseParries, row.gk.away.looseParries])),
    holdRate: ciOrNull(rows.map((row) => {
      const hold = row.gk.home.holdSaves + row.gk.away.holdSaves
      const denom = hold + row.gk.home.cornerParries + row.gk.home.looseParries + row.gk.away.cornerParries + row.gk.away.looseParries
      return denom ? (hold / denom) * 100 : null
    })),
    claims: meanCI(totalField((row) => [row.gk.home.claims, row.gk.away.claims])),
    conceded: meanCI(totalField((row) => [row.gk.home.conceded, row.gk.away.conceded])),
    xgConceded: meanCI(totalField((row) => [row.gk.home.xgConceded, row.gk.away.xgConceded])),
    rating: ciOrNull(rows.flatMap((row) => [row.gk.home.ratingCount ? row.gk.home.ratingSum / row.gk.home.ratingCount : null,
      row.gk.away.ratingCount ? row.gk.away.ratingSum / row.gk.away.ratingCount : null])),
  }

  const player: Record<string, CI> = {
    gkRating: ciOrNull(rows.map((row) => (row.player.home.gkRatingCount ? row.player.home.gkRatingSum / row.player.home.gkRatingCount : null))),
    outfieldRating: ciOrNull(rows.map((row) => (row.player.home.outfieldRatingCount ? row.player.home.outfieldRatingSum / row.player.home.outfieldRatingCount : null))),
    staminaEndOutfield: ciOrNull(rows.map((row) => (row.player.home.staminaEndOutfieldCount ? row.player.home.staminaEndOutfieldSum / row.player.home.staminaEndOutfieldCount : null))),
  }

  const extended: ScenarioEngineSummary['extended'] = {}
  for (const key of EXTENDED_KEYS) {
    const values: number[] = []
    for (const row of rows) {
      if (!row.extended) continue
      const a = row.extended.home[key]
      const b = row.extended.away[key]
      if (typeof a === 'number') values.push(a)
      if (typeof b === 'number') values.push(b)
    }
    if (!values.length) {
      extended[key] = null
      continue
    }
    const ci = meanCI(values)
    extended[key] = { mean: ci.mean, ci95: ci.ci95, n: ci.n }
  }
  // 没有 instructions 的比赛不会走无球压迫调度：pressRate 无分母（null），
  // 这时 pressAssignments 恒为 0，不能把「没采样」当成「压迫 0 次」。
  if (!extended.pressRate) extended.pressAssignmentsPerMinute = null

  const skills: ScenarioEngineSummary['skillTriggers'] = {}
  for (const row of rows) {
    for (const [skill, value] of Object.entries(row.skillTriggers ?? {})) {
      const entry = skills[skill] ?? (skills[skill] = { conditions: 0, applied: 0, players: 0, minutes: 0, per90: null })
      entry.conditions += value.conditions
      entry.applied += value.applied
      entry.players += value.players
      entry.minutes += value.minutes
    }
  }
  for (const entry of Object.values(skills)) entry.per90 = entry.minutes > 0 ? round((entry.applied / entry.minutes) * 90) : null

  const uncollected = [...new Set(rows.flatMap((row) => row.uncollected))].sort()
  const scoreCounts: Record<string, number> = {}
  for (const row of rows) {
    const key = `${row.score.home}-${row.score.away}`
    scoreCounts[key] = (scoreCounts[key] ?? 0) + 1
  }
  const scorelines = Object.entries(scoreCounts)
    .map(([score, count]) => ({ score, count, pct: round((count / Math.max(1, matches)) * 100) }))
    .sort((a, b) => b.count - a.count)

  return {
    scenario,
    engine,
    matches,
    pairs,
    scoreDist: {
      totalGoals: histogram(rows.map((row) => row.score.home + row.score.away)),
      homeGoals: histogram(rows.map((row) => row.score.home)),
      awayGoals: histogram(rows.map((row) => row.score.away)),
      scorelines,
    },
    winRates,
    teamA,
    totals,
    home,
    gk,
    player,
    extended,
    skillTriggers: skills,
    uncollected,
  }
}

/* ------------------------------ 双引擎差值 ------------------------------ */

export type DeltaRow = {
  scenario: string
  metric: MetricId
  label: string
  unit: MetricDef['unit']
  n: number
  pesMean: number
  fastMean: number
  delta: number
  ci95: [number, number]
  p: number | null
  pAdjusted: number | null
  significant: boolean
  tolerance: number
  /** |Δ| / |PES 均值| × 100；PES 均值为 0 或无相对容差时为 null。 */
  relativeDeltaPct: number | null
  relativeTolerance: number | null
  withinRelativeTolerance: boolean | null
  /** 绝对容差与相对容差同时满足才算 within。 */
  withinTolerance: boolean
  note: string
}

const teamAWin: MetricDef = {
  id: 'teamAWinPct',
  label: 'A 队换边胜率',
  unit: 'pp',
  value: (row) => (row.leg === 0 ? row.score.home > row.score.away : row.score.away > row.score.home) ? 100 : 0,
  tolerance: 5,
  toleranceNote: '同一种子互换主客场，A 队胜率差容差 ±5pp（提议）',
}

const LEGS = [0, 1] as const

// Swapped fixtures use one common random seed. Both legs must be observable.
function legPairMean(rows: MatchRow[], fn: (row: MatchRow) => number | null): number | null {
  const values: number[] = []
  for (const row of rows) {
    const value = fn(row)
    if (typeof value !== 'number' || !Number.isFinite(value)) return null
    values.push(value)
  }
  if (!values.length) return null
  return values.reduce((a, b) => a + b, 0) / values.length
}

// Keep legacy per-leg reporting; candidate comparisons use complete seed pairs.
export function dualEngineDeltas(rows: MatchRow[], scenarios: string[], unit: 'leg' | 'seed' = 'leg'): DeltaRow[] {
  const out: DeltaRow[] = []
  const metrics = unit === 'seed' ? [...METRICS, teamAWin] : METRICS
  for (const scenario of scenarios) {
    const groups = new Map<string, { pes: MatchRow[]; fast: MatchRow[] }>()
    for (const row of rows) {
      if (row.scenario !== scenario) continue
      const key = unit === 'seed' ? String(row.pair) : `${row.pair}|${row.leg}`
      const group = groups.get(key) ?? { pes: [], fast: [] }
      group[row.engine].push(row)
      groups.set(key, group)
    }
    const complete = (matches: MatchRow[]) => unit === 'leg' ? matches.length === 1
      : matches.length === 2 && LEGS.every(leg => matches.some(row => row.leg === leg))
    const pairs = [...groups.values()].filter(pair => complete(pair.pes) && complete(pair.fast))
    if (unit === 'seed' && !pairs.length) continue
    const raw = metrics.map((def) => {
      const values: number[] = []
      const pes: number[] = []
      const fast: number[] = []
      for (const pair of pairs) {
        const p = legPairMean(pair.pes, def.value)
        const f = legPairMean(pair.fast, def.value)
        if (p === null || f === null) continue
        pes.push(p)
        fast.push(f)
        values.push(p - f)
      }
      return { def, values, pes, fast }
    })
    // The normal approximation is unreliable for small numbers of independent seeds.
    const pValues = raw.map(({ values }) => unit === 'seed' && values.length < 30 ? null : pairedP(values))
    const adjusted = holmBonferroni(pValues)
    raw.forEach((item, index) => {
      const { def, values, pes, fast } = item
      const ci = meanCI(values)
      if (unit === 'seed' && !ci.n) return
      const p = pValues[index]
      const pAdjusted = adjusted[index]
      const pesMean = ci.n ? pes.reduce((a, b) => a + b, 0) / pes.length : 0
      const fastMean = ci.n ? fast.reduce((a, b) => a + b, 0) / fast.length : 0
      const relativeDeltaPct = def.relativeTolerance && pesMean !== 0 ? (Math.abs(ci.mean) / Math.abs(pesMean)) * 100 : null
      const withinAbsolute = ci.n >= (unit === 'seed' ? 2 : 1) && ci.ci95[0] >= -def.tolerance && ci.ci95[1] <= def.tolerance
      const withinRelative = def.relativeTolerance && relativeDeltaPct !== null ? relativeDeltaPct <= def.relativeTolerance : null
      out.push({
        scenario,
        metric: def.id,
        label: def.label,
        unit: def.unit,
        n: ci.n,
        pesMean: round(pesMean),
        fastMean: round(fastMean),
        delta: ci.mean,
        ci95: ci.ci95,
        p,
        pAdjusted,
        significant: pAdjusted !== null && pAdjusted < 0.05,
        tolerance: def.tolerance,
        relativeDeltaPct: relativeDeltaPct === null ? null : round(relativeDeltaPct),
        relativeTolerance: def.relativeTolerance ?? null,
        withinRelativeTolerance: withinRelative,
        withinTolerance: withinAbsolute && (withinRelative ?? true),
        note: def.toleranceNote,
      })
    })
  }
  return out
}

/**
 * 偏差排行榜：按 |PES−fast| / 容差 的**中位数**跨场景排序（同一指标在 10 档实力差距里
 * 重复出现，不按场景重复刷榜），同时给出最差场景与显著场景数，便于报告直接引用。
 */
export type DeviationEntry = {
  metric: MetricId
  label: string
  unit: MetricDef['unit']
  tolerance: number
  scenarios: number
  /** 各场景归一化偏差的中位数。 */
  medianNormalized: number
  /** 各场景归一化偏差的最大值。 */
  worstNormalized: number
  worstScenario: string
  /** 最差场景的 |Δ| 与 95% CI。 */
  worstDelta: number
  worstCi95: [number, number]
  /** 该指标在所有场景里的 n 之和（近似总配对样本；场景间 seed 不同）。 */
  totalPairs: number
  /** Holm 修正后仍显著的场景数 / 有数据的场景数。 */
  significantScenarios: number
  /** CI 整体落在容差内的场景数。 */
  withinToleranceScenarios: number
  /** 最差场景里 PES 与 fast 的均值。 */
  worstPesMean: number
  worstFastMean: number
  direction: 'PES 更高' | 'fast 更高' | '相同'
}

export function deviationRanking(deltas: DeltaRow[]): DeviationEntry[] {
  const byMetric = new Map<MetricId, DeltaRow[]>()
  for (const row of deltas) {
    const list = byMetric.get(row.metric) ?? []
    list.push(row)
    byMetric.set(row.metric, list)
  }
  const out: DeviationEntry[] = []
  for (const [metric, rows] of byMetric) {
    const usable = rows.filter((row) => row.n > 0)
    if (!usable.length) continue
    const normalized = usable.map((row) => Math.max(
      Math.abs(row.delta) / row.tolerance,
      row.relativeTolerance && row.relativeDeltaPct !== null ? row.relativeDeltaPct / row.relativeTolerance : 0,
    ))
    const sorted = [...normalized].sort((a, b) => a - b)
    const median = sorted.length % 2
      ? sorted[(sorted.length - 1) / 2]
      : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2
    const normOf = (row: DeltaRow) => Math.max(
      Math.abs(row.delta) / row.tolerance,
      row.relativeTolerance && row.relativeDeltaPct !== null ? row.relativeDeltaPct / row.relativeTolerance : 0,
    )
    const worst = usable.reduce((best, row) => (normOf(row) > normOf(best) ? row : best), usable[0])
    out.push({
      metric,
      label: usable[0].label,
      unit: usable[0].unit,
      tolerance: usable[0].tolerance,
      scenarios: usable.length,
      medianNormalized: round(median, 2),
      worstNormalized: round(normOf(worst), 2),
      worstScenario: worst.scenario,
      worstDelta: worst.delta,
      worstCi95: worst.ci95,
      totalPairs: usable.reduce((sum, row) => sum + row.n, 0),
      significantScenarios: usable.filter((row) => row.significant).length,
      withinToleranceScenarios: usable.filter((row) => row.withinTolerance).length,
      worstPesMean: worst.pesMean,
      worstFastMean: worst.fastMean,
      direction: (worst.delta > 0 ? 'PES 更高' : worst.delta < 0 ? 'fast 更高' : '相同') as DeviationEntry['direction'],
    })
  }
  return out.sort((a, b) => b.medianNormalized - a.medianNormalized)
}

/* ------------------------------ §九 绝对目标 ------------------------------ */

export type AbsoluteTarget = {
  id: 'totalGoals' | 'shotsTotal' | 'onTargetTotal' | 'homeAwayWinGap'
  label: string
  unit: 'perMatch' | 'pp'
  min: number
  max: number
  /** 真实/高 CA 球队的「红线」区间：§4.2 允许放宽到 2–5 球，不能要求每场都在理想带。 */
  redMin?: number
  redMax?: number
  source: string
}

/** docs/match-engine-attribute-skill-rebalance-plan.md §4.2 的绝对验收目标。 */
export const ABSOLUTE_TARGETS: AbsoluteTarget[] = [
  { id: 'totalGoals', label: '场均总进球', unit: 'perMatch', min: 2.8, max: 3.6, redMin: 2, redMax: 5, source: 'docs/match-engine-attribute-skill-rebalance-plan.md §4.2（镜像队 2.8–3.6 / 真实队 2–5 红线）' },
  { id: 'shotsTotal', label: '合计射门', unit: 'perMatch', min: 18, max: 30, source: '同上' },
  { id: 'onTargetTotal', label: '合计射正', unit: 'perMatch', min: 8, max: 14, source: '同上' },
  { id: 'homeAwayWinGap', label: '主胜率−客胜率', unit: 'pp', min: -5, max: 5, source: '同上（无球场加成 ±5pp 等效界限）' },
]

export type AbsoluteCheck = {
  scenario: string
  engine: EngineId
  id: AbsoluteTarget['id']
  label: string
  unit: AbsoluteTarget['unit']
  observed: number
  ci95: [number, number]
  n: number
  min: number
  max: number
  pass: boolean
  note: string
}

export function absoluteChecks(
  summaries: ScenarioEngineSummary[],
  scenarioFilter: (scenario: string) => boolean,
  options: { redLineFor?: (scenario: string) => boolean } = {},
): AbsoluteCheck[] {
  const out: AbsoluteCheck[] = []
  for (const summary of summaries) {
    if (!scenarioFilter(summary.scenario)) continue
    const redLine = options.redLineFor?.(summary.scenario) ?? false
    for (const target of ABSOLUTE_TARGETS) {
      const min = redLine && target.redMin !== undefined ? target.redMin : target.min
      const max = redLine && target.redMax !== undefined ? target.redMax : target.max
      let observed: number
      let ci95: [number, number]
      let n: number
      if (target.id === 'totalGoals') {
        observed = summary.totals.totalGoals.mean
        ci95 = summary.totals.totalGoals.ci95
        n = summary.totals.totalGoals.n
      } else if (target.id === 'shotsTotal') {
        observed = summary.totals.shots.mean
        ci95 = summary.totals.shots.ci95
        n = summary.totals.shots.n
      } else if (target.id === 'onTargetTotal') {
        observed = summary.totals.shotsOnTarget.mean
        ci95 = summary.totals.shotsOnTarget.ci95
        n = summary.totals.shotsOnTarget.n
      } else {
        observed = summary.winRates.homeMinusAway.mean
        ci95 = summary.winRates.homeMinusAway.ci95
        n = summary.winRates.homeMinusAway.n
      }
      out.push({
        scenario: summary.scenario,
        engine: summary.engine,
        id: target.id,
        label: target.label,
        unit: target.unit,
        observed: round(observed),
        ci95,
        n,
        min,
        max,
        pass: ci95[0] >= min && ci95[1] <= max,
        note: redLine && target.redMin !== undefined ? `${target.source}（真实/高 CA 队按红线段 2–5 判定）` : target.source,
      })
    }
  }
  return out
}

/* ------------------------------ 哈希 / CSV ------------------------------ */

const rowKey = (row: MatchRow) => `${row.scenario}|${row.pair}|${row.leg}|${row.engine}`

/** 对逐场记录做确定性哈希（排序 + 稳定 JSON），用于「同种子跑两次聚合一致」验收。 */
export function dataHash(rows: MatchRow[]): string {
  const sorted = [...rows].sort((a, b) => rowKey(a).localeCompare(rowKey(b)))
  return crypto.createHash('sha256').update(JSON.stringify(sorted)).digest('hex')
}

const csvCell = (value: unknown): string => {
  if (value === null || value === undefined) return ''
  const text = String(value)
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

export function rowsToCsv(rows: MatchRow[]): string {
  const header = [
    'scenario', 'engine', 'pair', 'leg', 'seed',
    'homeGoals', 'awayGoals', 'totalGoals',
    'homeShots', 'awayShots', 'homeShotsOnTarget', 'awayShotsOnTarget',
    'homeXg', 'awayXg', 'homePossession', 'homePasses', 'awayPasses',
    'homePassAccuracy', 'awayPassAccuracy', 'homeTackles', 'awayTackles',
    'homeInterceptions', 'awayInterceptions', 'homeFouls', 'awayFouls',
    'homeCorners', 'awayCorners', 'homeYellow', 'awayYellow', 'homeRed', 'awayRed',
    'homeDistanceKm', 'awayDistanceKm',
    'gkHomeSaves', 'gkAwaySaves', 'gkHomeHold', 'gkAwayHold', 'gkHomeConceded', 'gkAwayConceded',
    'gkHomeXgConceded', 'gkAwayXgConceded',
    'homeRatingMean', 'awayRatingMean', 'homeStaminaEnd', 'awayStaminaEnd',
    'extendedPl', 'extendedCf', 'extendedWidth', 'extendedDefLine', 'extendedHlr', 'extendedEf',
    'extendedPressRate', 'extendedDecideInterval',
    'skills', 'uncollected',
  ]
  const lines = [header.join(',')]
  for (const row of rows) {
    const h = row.stats.home
    const a = row.stats.away
    const ext = row.extended
    lines.push([
      row.scenario, row.engine, row.pair, row.leg, row.seed,
      row.score.home, row.score.away, row.score.home + row.score.away,
      h.shots, a.shots, h.shotsOnTarget, a.shotsOnTarget,
      h.xg, a.xg, h.possession, h.passes, a.passes,
      h.passAccuracy, a.passAccuracy, h.tackles, a.tackles,
      h.interceptions, a.interceptions, h.fouls, a.fouls,
      h.corners, a.corners, h.yellowCards, a.yellowCards, h.redCards, a.redCards,
      h.distance / 1000, a.distance / 1000,
      row.gk.home.saves, row.gk.away.saves, row.gk.home.holdSaves, row.gk.away.holdSaves,
      row.gk.home.conceded, row.gk.away.conceded, row.gk.home.xgConceded, row.gk.away.xgConceded,
      row.player.home.ratingCount ? row.player.home.ratingSum / row.player.home.ratingCount : '',
      row.player.away.ratingCount ? row.player.away.ratingSum / row.player.away.ratingCount : '',
      row.player.home.staminaEndOutfieldCount ? row.player.home.staminaEndOutfieldSum / row.player.home.staminaEndOutfieldCount : '',
      row.player.away.staminaEndOutfieldCount ? row.player.away.staminaEndOutfieldSum / row.player.away.staminaEndOutfieldCount : '',
      ext?.home.plMean ?? '', ext ? (ext.home.cfPct !== null ? ext.home.cfPct : '') : '',
      ext?.home.widthMean ?? '', ext?.home.defLineMean ?? '', ext?.home.hlrPer10 ?? '', ext?.home.efPct ?? '',
      ext?.home.pressRate ?? '', ext?.home.decideIntervalSeconds ?? '',
      row.skillTriggers ? Object.keys(row.skillTriggers).join('|') : '',
      row.uncollected.join('|'),
    ].map(csvCell).join(','))
  }
  return lines.join('\n')
}

export function summaryToCsv(summaries: ScenarioEngineSummary[]): string {
  const header = [
    'scenario', 'engine', 'matches', 'pairs',
    'totalGoals', 'totalGoalsCI', 'shots', 'shotsCI', 'shotsOnTarget', 'shotsOnTargetCI',
    'xg', 'passes', 'passAccuracy', 'tackles', 'interceptions', 'fouls', 'corners',
    'homeWinPct', 'drawPct', 'awayWinPct', 'homeAwayWinGap', 'homeAwayWinGapCI', 'homeGD', 'homeGDCI',
    'teamAWinPct', 'teamADrawPct', 'teamALossPct', 'teamAGoalDiff', 'teamAGoalDiffCI',
    'homePossession', 'gkHoldRate', 'gkSaves', 'penalties', 'injuries', 'substitutions', 'distanceKm',
    'extPl', 'extCf', 'extWidth', 'extDefLine', 'extHlr', 'extEf', 'extPressRate', 'extStaminaEnd',
    'uncollected',
  ]
  const lines = [header.join(',')]
  for (const s of summaries) {
    lines.push([
      s.scenario, s.engine, s.matches, s.pairs,
      s.totals.totalGoals.mean, s.totals.totalGoals.ci95.join('~'),
      s.totals.shots.mean, s.totals.shots.ci95.join('~'),
      s.totals.shotsOnTarget.mean, s.totals.shotsOnTarget.ci95.join('~'),
      s.totals.xg.mean, s.totals.passes.mean, s.totals.passAccuracy.mean,
      s.totals.tackles.mean, s.totals.interceptions.mean, s.totals.fouls.mean, s.totals.corners.mean,
      s.winRates.home.mean, s.winRates.draw.mean, s.winRates.away.mean,
      s.winRates.homeMinusAway.mean, s.winRates.homeMinusAway.ci95.join('~'),
      s.winRates.homeGD.mean, s.winRates.homeGD.ci95.join('~'),
      s.teamA.winPct.mean, s.teamA.drawPct.mean, s.teamA.lossPct.mean,
      s.teamA.goalDiff.mean, s.teamA.goalDiff.ci95.join('~'),
      s.home.possession.mean, ciMean(s.gk.holdRate), s.gk.saves.mean, s.totals.penalties.mean,
      s.totals.injuries.mean, s.totals.substitutions.mean, s.totals.distanceKm.mean,
      s.extended.plMean?.mean ?? '', s.extended.cfPct?.mean ?? '', s.extended.widthMean?.mean ?? '',
      s.extended.defLineMean?.mean ?? '', s.extended.hlrPer10?.mean ?? '', s.extended.efPct?.mean ?? '',
      s.extended.pressRate?.mean ?? '', s.extended.staminaEndOutfield?.mean ?? '',
      s.uncollected.join('|'),
    ].map(csvCell).join(','))
  }
  return lines.join('\n')
}

export function deltasToCsv(deltas: DeltaRow[]): string {
  const header = ['scenario', 'metric', 'label', 'unit', 'n', 'pesMean', 'fastMean', 'delta', 'ciLow', 'ciHigh', 'p', 'pAdjusted', 'significant', 'tolerance', 'relativeDeltaPct', 'relativeTolerance', 'withinTolerance']
  const lines = [header.join(',')]
  for (const row of deltas) {
    lines.push([
      row.scenario, row.metric, row.label, row.unit, row.n,
      row.pesMean, row.fastMean, row.delta, row.ci95[0], row.ci95[1], row.p ?? '', row.pAdjusted ?? '',
      row.significant ? 'yes' : 'no', row.tolerance, row.relativeDeltaPct ?? '', row.relativeTolerance ?? '',
      row.withinTolerance ? 'yes' : 'no',
    ].map(csvCell).join(','))
  }
  return lines.join('\n')
}

const ciMean = (value: CI | null): number | string => (value ? value.mean : '')

export type { EngineId }
