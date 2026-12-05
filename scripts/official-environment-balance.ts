/**
 * S5 正式赛环境平衡对照（只读，不写存档）。
 *
 * 用法：
 *   ENV_BALANCE_SEEDS=60     每个环境组的种子数；每组同时踢主客两场，所以每组场次 = seeds * 2
 *   ENV_BALANCE_SEED=2026    世界/排期种子
 *   ENV_BALANCE_JSON=1       输出 JSON
 *
 * 固定两支球队与阵容，只切换环境；标准场、常规异常场和最高风档分别单列。
 * 样本不足时明确输出「机制已通过，平衡待验」，不拿单元测试代替平衡结论。
 */
import { createInitialGame } from '../src/game/state.ts'
import { MatchEngine } from '../src/game/match/engine.ts'
import { teamInputFromAI } from '../src/game/match/setup.ts'
import { LOGIC_MATCH_SECONDS } from '../src/game/match/time.ts'
import {
  buildLeagueEnvironmentPlan,
  OFFICIAL_GALE_WIND_SPEED,
} from '../src/game/match/official-environment.ts'
import type { MatchEnvironment } from '../src/game/match/environment.ts'
import type { MatchTeamInput } from '../src/game/match/types.ts'
import type { AITeam } from '../src/game/types.ts'

declare const process: { env: Record<string, string | undefined>; stdout: { write: (value: string) => void } }

const seeds = Math.max(1, Math.min(1000, Math.round(Number(process.env.ENV_BALANCE_SEEDS) || 60)))
const worldSeed = Math.round(Number(process.env.ENV_BALANCE_SEED) || 2026)
const jsonOutput = process.env.ENV_BALANCE_JSON === '1'

type Metrics = {
  label: string
  environment: MatchEnvironment | null
  matches: number
  goals: number
  xg: number
  passes: number
  passesCompleted: number
  saves: number
  spills: number
  homeWins: number
  draws: number
  awayWins: number
}

function emptyMetrics(label: string, environment: MatchEnvironment | null): Metrics {
  return { label, environment, matches: 0, goals: 0, xg: 0, passes: 0, passesCompleted: 0, saves: 0, spills: 0, homeWins: 0, draws: 0, awayWins: 0 }
}

function teamInput(team: AITeam): MatchTeamInput {
  return teamInputFromAI(structuredClone(team), undefined, { rotate: false, preserveLineupTactics: true })
}

function addMatch(target: Metrics, home: MatchTeamInput, away: MatchTeamInput, seed: number, environment: MatchEnvironment): void {
  const engine = new MatchEngine({
    seed,
    home: structuredClone(home),
    away: structuredClone(away),
    knockout: false,
    durationSeconds: LOGIC_MATCH_SECONDS,
    offside: true,
    recordPlayback: false,
    rulesVersion: 2,
    environment,
  })
  const state = engine.simulate()
  target.matches++
  target.goals += state.score.home + state.score.away
  target.xg += state.stats.home.xg + state.stats.away.xg
  target.passes += state.stats.home.passes + state.stats.away.passes
  target.passesCompleted += state.stats.home.passesCompleted + state.stats.away.passesCompleted
  for (const entry of state.log) {
    if (entry.type !== 'save') continue
    target.saves++
    if (entry.text.includes('没有抱稳') || entry.text.includes('脱手')) target.spills++
  }
  if (state.score.home > state.score.away) target.homeWins++
  else if (state.score.home < state.score.away) target.draws++
  else target.awayWins++
}

function rate(value: number, total: number): number {
  return total > 0 ? Math.round((value / total) * 1000) / 10 : 0
}

function average(value: number, total: number): number {
  return total > 0 ? Math.round((value / total) * 100) / 100 : 0
}

function summarize(metrics: Metrics): Record<string, number | string> {
  return {
    label: metrics.label,
    environment: metrics.environment ? `${metrics.environment.weather}/${metrics.environment.surface}/${metrics.environment.windDir}${metrics.environment.windSpeed}m/s` : 'standard',
    matches: metrics.matches,
    goalsPerMatch: average(metrics.goals, metrics.matches),
    xgPerMatch: average(metrics.xg, metrics.matches),
    passSuccessPct: rate(metrics.passesCompleted, metrics.passes),
    keeperSpillPct: rate(metrics.spills, metrics.saves),
    homeWinPct: rate(metrics.homeWins, metrics.matches),
    drawPct: rate(metrics.draws, metrics.matches),
    awayWinPct: rate(metrics.awayWins, metrics.matches),
    saves: metrics.saves,
  }
}

function main(): void {
  const game = createInitialGame(20260418)
  // 固定两支球队与阵容；主客互换抵消球队强弱差。
  const first = game.aiTeams[0]!
  const second = game.aiTeams[1]!
  const home = teamInput(first)
  const away = teamInput(second)

  const plan = buildLeagueEnvironmentPlan({ worldSeed, seasonIndex: 5, divisionId: 'balance' })!
  const standard = plan.rounds.find((environment) => environment.windSpeed <= 0.1 && environment.weather === 'clear' && environment.surface === 'grass')!
  const gale = plan.rounds[plan.galeRounds[0]! - 1]!
  const anomalyOf = (predicate: (environment: MatchEnvironment) => boolean): MatchEnvironment | undefined => {
    const round = plan.anomalyRounds.find((value) => predicate(plan.rounds[value - 1]!))
    return round ? plan.rounds[round - 1] : undefined
  }
  const anomalies = [
    anomalyOf((environment) => environment.weather === 'rain'),
    anomalyOf((environment) => environment.surface === 'mud'),
    anomalyOf((environment) => environment.surface === 'snow'),
    anomalyOf((environment) => environment.weather === 'sandstorm'),
  ].filter((environment): environment is MatchEnvironment => !!environment)
    .filter((environment, index, list) => list.findIndex((item) => item.id === environment.id) === index)

  const arms: Metrics[] = [
    emptyMetrics('标准场', standard),
    emptyMetrics('常规异常场', null),
    emptyMetrics('最高风档 11m/s', gale),
  ]

  for (let index = 0; index < seeds; index++) {
    const seed = 100_000 + index
    addMatch(arms[0]!, structuredClone(home), structuredClone(away), seed, standard)
    addMatch(arms[0]!, structuredClone(away), structuredClone(home), seed + 1, standard)
    for (const environment of anomalies) {
      addMatch(arms[1]!, structuredClone(home), structuredClone(away), seed, environment)
      addMatch(arms[1]!, structuredClone(away), structuredClone(home), seed + 1, environment)
    }
    addMatch(arms[2]!, structuredClone(home), structuredClone(away), seed, gale)
    addMatch(arms[2]!, structuredClone(away), structuredClone(home), seed + 1, gale)
  }

  const report = arms.map(summarize)
  const enough = arms[0]!.matches >= 400 && arms[2]!.matches >= 400
  const verdict = enough ? '样本量达到 400 场/组，仍只作方向性参考。' : '机制已通过，平衡待验（样本不足 400 场/组）。'
  if (jsonOutput) {
    process.stdout.write(`${JSON.stringify({ seeds, worldSeed, galeWindSpeed: OFFICIAL_GALE_WIND_SPEED, verdict, report }, null, 2)}\n`)
    return
  }
  process.stdout.write(`S5 正式赛环境平衡对照 · 种子 ${worldSeed} · 每组 ${seeds * 2} 场（主客互换）\n`)
  process.stdout.write('组别\t场次\t进球/场\txG/场\t传球成功率\t门将脱手率\t主胜\t平\t客胜\n')
  for (const row of report) {
    process.stdout.write(`${row.label}\t${row.matches}\t${row.goalsPerMatch}\t${row.xgPerMatch}\t${row.passSuccessPct}%\t${row.keeperSpillPct}%\t${row.homeWinPct}%\t${row.drawPct}%\t${row.awayWinPct}%\n`)
  }
  process.stdout.write(`${verdict}\n`)
  for (const environment of anomalies) {
    process.stdout.write(`异常组合：${environment.weather}/${environment.surface}/${environment.windDir} ${environment.windSpeed}m/s\n`)
  }
}

main()
