/**
 * 巅峰之路 · 无尽之路的关卡/环境/引擎对照。
 *
 * 用法（环境变量）：
 *   PEAK_STAGES=150,175,200,201,220  要测的关卡
 *   PEAK_SEEDS=20                    每格种子数（主客镜像，同种子重复跑）
 *   PEAK_ENGINES=pes,abstract        参与对照的引擎
 *   PEAK_MODE=mirror|squad           镜像（关卡球队打自己）或用真实存档阵容打关卡
 *   PEAK_SAVE=/path/to/save.json     PEAK_MODE=squad 时的存档
 *
 * 输出每格的场均进球、场均 xG、胜平负和通关率，以及环境参数，
 * 用于 docs/peak-endless-acceptance.md 的验收表。脚本只读，不写存档。
 */
import fs from 'node:fs'
import { createInitialGame } from '../src/game/state.ts'
import { buildPeakTeam, peakStageDef } from '../src/game/peak.ts'
import { MatchEngine } from '../src/game/match/engine.ts'
import { PesEngine } from '../src/game/pes/engine.ts'
import { STANDARD_MATCH_ENVIRONMENT, matchEnvironmentPhysics, peakStageEnvironment } from '../src/game/match/environment.ts'
import { startingCa } from '../src/game/pve-strength.ts'
import { loadPveContent } from '../src/game/pve-content.ts'
import type { MatchTeamInput } from '../src/game/match/types.ts'
import type { MatchEnvironment } from '../src/game/match/environment.ts'
import type { AITeam, GameState } from '../src/game/types.ts'

const stages = (process.env.PEAK_STAGES ?? '101,150,175,200,201,220')
  .split(',').map((value) => Math.round(Number(value))).filter((value) => Number.isFinite(value) && value >= 1)
const seeds = Math.max(1, Math.min(200, Math.round(Number(process.env.PEAK_SEEDS) || 20)))
const engines = (process.env.PEAK_ENGINES ?? 'pes,abstract').split(',').map((value) => value.trim()) as ('pes' | 'abstract')[]
const mode = process.env.PEAK_MODE === 'squad' ? 'squad' : 'mirror'
const savePath = process.env.PEAK_SAVE

/** 把关卡球队转成比赛输入（镜像对照用）。 */
function aiTeamInput(team: AITeam): MatchTeamInput {
  return {
    id: team.id,
    name: team.name,
    color: team.color,
    accent: team.accent,
    formationId: team.formationId,
    tactics: { ...team.tactics },
    starters: team.lineup.starters.map((starter) => ({
      player: team.players.find((player) => player.id === starter.playerId)!,
      role: starter.role,
      slotId: starter.slotId,
    })),
    bench: team.lineup.bench.map((id) => team.players.find((player) => player.id === id)!),
  }
}

/** 从存档读玩家阵容（真实对照用）。 */
function squadInput(): MatchTeamInput {
  if (!savePath) throw new Error('PEAK_MODE=squad 需要 PEAK_SAVE 指向存档 JSON')
  const raw = JSON.parse(fs.readFileSync(savePath, 'utf8')) as GameState
  const game: GameState = 'game' in (raw as unknown as { game: GameState }) ? (raw as unknown as { game: GameState }).game : raw
  const lineup = game.lineup
  const players = new Map(game.roster.map((player) => [player.id, player]))
  return {
    id: 'player',
    name: game.clubName,
    color: '#34d399',
    accent: '#052e1b',
    formationId: lineup.formationId,
    tactics: { ...lineup.tactics },
    starters: lineup.starters.map((starter) => ({ player: players.get(starter.playerId)!, role: starter.role, slotId: starter.slotId })),
    bench: lineup.bench.map((id) => players.get(id)!),
  }
}

type Cell = { goals: number; xg: number; wins: number; draws: number; losses: number }

function cell(kind: 'pes' | 'abstract', stage: number, environment: MatchEnvironment): Cell {
  const ai = aiTeamInput(buildPeakTeam(stage))
  const mine = mode === 'squad' ? squadInput() : structuredClone(ai)
  const out: Cell = { goals: 0, xg: 0, wins: 0, draws: 0, losses: 0 }
  for (let index = 1; index <= seeds; index++) {
    // 同一种子主客各一场，抵消主场优势。
    for (const swap of [false, true]) {
      const seed = index * 2 + (swap ? 1 : 0)
      const home = structuredClone(swap ? ai : mine)
      const away = structuredClone(swap ? mine : ai)
      const engine = kind === 'pes'
        ? new PesEngine({ seed, home, away, knockout: false, durationSeconds: 900, environment })
        : new MatchEngine({ seed, home, away, knockout: false, environment })
      const state = engine.simulate()
      const scored = swap ? state.score.away : state.score.home
      const conceded = swap ? state.score.home : state.score.away
      out.goals += state.score.home + state.score.away
      out.xg += (state.stats.home.xg ?? 0) + (state.stats.away.xg ?? 0)
      if (scored === conceded) out.draws++
      else if (scored > conceded) out.wins++
      else out.losses++
    }
  }
  return out
}

await loadPveContent()
console.log(`模式 ${mode} · 每格 ${seeds} 个种子 × 主客两场`)
for (const stage of stages) {
  const def = peakStageDef(stage)
  const env = peakStageEnvironment(stage)
  const physics = matchEnvironmentPhysics(env)
  console.log(`\n=== 第 ${stage} 关 · ${def.team.club} · ${def.team.formationId} · 目标 ${def.targetCa} · 实际 ${startingCa(buildPeakTeam(stage)).toFixed(0)}`)
  console.log(`环境 ${env.surface}/${env.weather}/${env.windDir} ${env.windSpeed}m/s · 减速×${physics.groundDecelScale} · 接球×${physics.receptionScale} · 起步×${physics.playerStartScale} · 门将抱球${physics.keeperCatchDelta}`)
  for (const kind of engines) {
    for (const [label, environment] of [['标准', STANDARD_MATCH_ENVIRONMENT], ['关卡环境', env]] as const) {
      const result = cell(kind, stage, environment)
      const total = result.wins + result.draws + result.losses
      const per = (value: number) => (value / total).toFixed(2)
      console.log(
        `  ${kind.padEnd(8)} ${label.padEnd(4)} 进球 ${per(result.goals)} · xG ${per(result.xg)} · 胜 ${result.wins} 平 ${result.draws} 负 ${result.losses} · 胜率 ${((result.wins / total) * 100).toFixed(0)}%`,
      )
    }
  }
}
