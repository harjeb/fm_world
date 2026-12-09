/**
 * D5 满意度比赛效应消融脚本（docs/player-satisfaction-design.md 第 19/23 节）。
 *
 * 四组固定种子配对：关闭 / 仅执行 / 仅随机 / 执行+随机。
 * 默认 40 场，可用 `--matches=1000` 做正式消融；报告不写账号凭据。
 */
import { createInitialGame } from '../src/game/state.ts'
import { teamInputFromAI, teamInputFromLineup } from '../src/game/match/setup.ts'
import { PesEngine } from '../src/game/pes/engine.ts'
import {
  SATISFACTION_MAX_COMBINED_BUDGET,
  SATISFACTION_EFFECTS_VERSION,
  satisfactionEffectForScore,
  satisfactionVariance,
  setSatisfactionExecutionEnabled,
  setSatisfactionVarianceEnabled,
  type SatisfactionMatchEffect,
} from '../src/game/satisfaction-effects.ts'
import type { MatchPlayerState } from '../src/game/match/types.ts'


type Config = 'off' | 'execution' | 'variance' | 'both'

const args = new Map(process.argv.slice(2).map(arg => {
  const [key, value] = arg.replace(/^--/, '').split('=')
  return [key, value ?? 'true']
}))
const matches = Math.max(1, Math.min(1000, Number(args.get('matches') ?? 40) || 40))
const baseSeed = Number(args.get('seed') ?? 20261208) || 20261208

function flags(config: Config): { execution: boolean; variance: boolean } {
  return {
    execution: config === 'execution' || config === 'both',
    variance: config === 'variance' || config === 'both',
  }
}

function effectsFor(config: Config, ids: readonly string[]): Record<string, SatisfactionMatchEffect> | undefined {
  if (config === 'off') return undefined
  const effect = satisfactionEffectForScore(0)!
  const out: Record<string, SatisfactionMatchEffect> = {}
  for (const id of ids) out[id] = { ...effect }
  return out
}

function summarize(config: Config) {
  const game = createInitialGame(baseSeed)
  const baseHome = teamInputFromLineup(game.roster, game.lineup, { id: 'player', name: game.clubName, color: '#34d399', accent: '#052e1b' })
  const opponent = game.aiTeams.find(team => team.id === game.season.fixtures.find(fixture => fixture.isPlayer)?.homeId || '') ?? game.aiTeams[0]
  const baseAway = teamInputFromAI(opponent, undefined, { rotate: false, repairLineup: false })
  const ids = [...baseHome.starters.map(item => item.player.id), ...baseHome.bench.map(player => player.id)]
  const effects = effectsFor(config, ids)
  const start = performance.now()
  let homeWins = 0
  let draws = 0
  let awayWins = 0
  let goalsFor = 0
  let goalsAgainst = 0
  let xgFor = 0
  let xgAgainst = 0
  let passes = 0
  let passesCompleted = 0
  let shots = 0
  let replayConsistent = true
  for (let i = 0; i < matches; i++) {
    const seed = baseSeed + i * 7919
    const home = { ...baseHome, ...(effects ? { satisfactionEffects: effects } : {}) }
    const engine = new PesEngine({ seed, home, away: baseAway, knockout: false, durationSeconds: 900, offside: true, noInjuries: true })
    const initialSnapshot = i === 0 ? engine.serialize() : null
    const state = engine.simulate()
    const score = state.score
    goalsFor += score.home
    goalsAgainst += score.away
    if (score.home > score.away) homeWins++
    else if (score.home === score.away) draws++
    else awayWins++
    xgFor += state.stats.home.xg
    xgAgainst += state.stats.away.xg
    passes += state.stats.home.passes
    passesCompleted += state.stats.home.passesCompleted
    shots += state.stats.home.shots
    if (i === 0 && initialSnapshot) {
      const restored = PesEngine.restore(initialSnapshot)
      const replay = restored.simulate()
      replayConsistent = replay.score.home === score.home && replay.score.away === score.away
    }
  }
  const elapsed = performance.now() - start
  return {
    config,
    matches,
    homeWins,
    draws,
    awayWins,
    goalsFor,
    goalsAgainst,
    xgFor: Number((xgFor / matches).toFixed(3)),
    xgAgainst: Number((xgAgainst / matches).toFixed(3)),
    passRate: passes ? Number((passesCompleted / passes).toFixed(4)) : null,
    shotsPerMatch: Number((shots / matches).toFixed(2)),
    replayConsistent,
    ms: Math.round(elapsed),
    effectsVersion: SATISFACTION_EFFECTS_VERSION,
    maxSingleActionCorrection: SATISFACTION_MAX_COMBINED_BUDGET,
  }
}

function varianceStats() {
  const effect = satisfactionEffectForScore(0)!
  const player = { id: 'ablation', sourceId: 'ablation', satisfaction: effect } as MatchPlayerState
  const values: number[] = []
  for (let i = 0; i < 10_000; i++) values.push(satisfactionVariance(baseSeed, player, 'pass', i) ?? 0)
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length
  const variance = values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length
  return { samples: values.length, mean: Number(mean.toFixed(4)), variance: Number(variance.toFixed(4)) }
}

const configs: Config[] = ['off', 'execution', 'variance', 'both']
const rows: unknown[] = []
for (const config of configs) {
  const mode = flags(config)
  setSatisfactionExecutionEnabled(mode.execution)
  setSatisfactionVarianceEnabled(mode.variance)
  rows.push(summarize(config))
}
setSatisfactionExecutionEnabled(true)
setSatisfactionVarianceEnabled(true)
const variance = varianceStats()
setSatisfactionVarianceEnabled(false)
console.log(JSON.stringify({ seed: baseSeed, matchesPerConfig: matches, variance, configs: rows }, null, 2))
