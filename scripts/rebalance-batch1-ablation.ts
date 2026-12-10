/**
 * Batch 1 开关消融：相同球队、随机种子和换边输入，仅改变一个或两个规则。
 * 用法：taskset -c 0-3 node --import tsx scripts/rebalance-batch1-ablation.ts --pairs 30 --workers 4
 * 受阻射门 / 主场加成梯度：增加 --calibration，写入独立目录。
 * 按机会类型审计射门：增加 --shot-audit，写入独立目录。
 * 普通射门基础转化率梯度：增加 --conversion，写入独立目录。
 * 使用 Batch 0 保存的真实阵容索引；输出独立目录，不覆盖 Batch 0。
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { playersAtPerformance, teamInputFromAI } from '../src/game/match/setup.ts'
import { LOGIC_MATCH_SECONDS } from '../src/game/match/time.ts'
import type { MatchTeamInput } from '../src/game/match/types.ts'
import { baselineTeams } from '../src/game/pes/baseline.ts'
import { PesGame } from '../src/game/pes/game.ts'
import { GAME_RULES, type PesRules } from '../src/game/pes/spec.ts'
import { attrHardLimit, isMainAttr, matchAttrRating } from '../src/game/scale.ts'
import { ALL_ATTRIBUTES, GK_ATTRIBUTES, type AttrKey } from '../src/game/types.ts'
import type { LockedTeam, MatchJob } from '../server/match-job.ts'

const self = fileURLToPath(import.meta.url)
const root = path.resolve(path.dirname(self), '..')
const snapshotPath = path.join(root, '.analysis/fm-balance-snapshot-20261207/recent-matches/league-and-cup-jobs.jsonl')
const shotAudit = process.argv.includes('--shot-audit')
const conversion = process.argv.includes('--conversion')
const calibration = process.argv.includes('--calibration') || shotAudit || conversion
const outIndex = process.argv.indexOf('--out-dir')
const outDir = outIndex >= 0
  ? path.resolve(root, process.argv[outIndex + 1])
  : path.join(root, conversion ? 'analysis/rebalance-batch1-conversion' : shotAudit ? 'analysis/rebalance-batch1-shot-audit' : calibration ? 'analysis/rebalance-batch1-calibration' : 'analysis/rebalance-batch1-ablation')
const option = (name: string, fallback: number) => {
  const index = process.argv.indexOf(`--${name}`)
  const value = index < 0 ? fallback : Number(process.argv[index + 1])
  if (!Number.isInteger(value) || value < 1) throw new Error(`--${name} 必须为正整数`)
  return value
}

// 与 Batch 0 使用相同的比赛评分换算；检查硬上限和逆换算结果。
function storage65(key: AttrKey, keeper: boolean): number {
  if (!keeper && (GK_ATTRIBUTES as readonly string[]).includes(key)) return 0
  const value = isMainAttr(key, keeper) ? 65 * 15 : 65 / 3.5
  if (value > attrHardLimit(key, keeper) || Math.abs(matchAttrRating(key, value, keeper) - 65) > 1e-6) throw new Error(`属性换算错误: ${key}`)
  return value
}

function mirror(id: string): MatchTeamInput {
  const team = structuredClone(baselineTeams(1).home)
  team.id = id
  team.name = id
  team.bench = []
  delete team.stadiumStage
  delete team.weatherStage
  delete team.weatherHomeAdvantage
  for (const starter of team.starters) {
    const player = starter.player
    const keeper = starter.slotId === 'gk' || player.positions.GK > 0
    player.skills = []
    player.skillTiers = {}
    delete (player as { traitId?: unknown }).traitId
    delete player.routeId
    delete player.styleImprint
    player.condition = 100
    player.age = 25
    for (const key of ALL_ATTRIBUTES) player.attrs[key] = storage65(key, keeper)
  }
  return team
}

function lockedInput(locked: LockedTeam, job: MatchJob): MatchTeamInput {
  const factor = locked.performance ?? 1
  const squad = factor < 1 ? { ...locked.team, players: playersAtPerformance(locked.team.players, factor) } : locked.team
  const injured = new Set(Object.entries(locked.injuries || {}).filter(([, until]) => until > job.kickoffAt).map(([id]) => id))
  const team = teamInputFromAI(squad, new Set(locked.suspended || []), {
    rotate: !locked.lineupLocked && !!(locked.ai || locked.aiTakeover),
    tacticsStage: locked.tacticsStage,
    injured,
    aiCoach: !!(locked.ai || locked.aiTakeover),
    ...(locked.aiCeilingChase ? { aiCeilingChase: { ...locked.aiCeilingChase } } : {}),
    preserveLineupTactics: !!locked.aiTakeover || !!job.classicFixtureId,
    repairLineup: false,
    legendCoaches: job.legendCoachVersion === 1,
    ...(locked.coachBond?.length ? { coachBondIds: [...locked.coachBond] } : {}),
    ...(locked.satisfactionEffects ? { satisfactionEffects: locked.satisfactionEffects } : {}),
    ...(locked.setPieceRoutines ? { setPieceRoutines: locked.setPieceRoutines } : {}),
  })
  if (locked.chemistry) team.chemistry = { ...locked.chemistry }
  if (locked.autoSubs) team.autoSubs = structuredClone(locked.autoSubs)
  if (typeof locked.stadiumStage === 'number' && locked.stadiumStage > 0) team.stadiumStage = locked.stadiumStage
  if (typeof locked.weatherStage === 'number' && locked.weatherStage > 0) team.weatherStage = locked.weatherStage
  return team
}

const variants: Record<string, Partial<PesRules>> = conversion ? {
  current: { shotDecisionCaution: 1 },
  normal31: { shotDecisionCaution: 1, normalShotGoalBase: 0.31 },
  normal20: { shotDecisionCaution: 1, normalShotGoalBase: 0.20 },
} : calibration ? {
  current: {},
  caution50: { shotDecisionCaution: 0.5 },
  caution100: { shotDecisionCaution: 1 },
  atmosphere50: { homeAtmosphereScale: 0.5 },
  atmosphere33: { homeAtmosphereScale: 1 / 3 },
} : {
  fp0_df0: { forwardProgression: false, directFinishing: false },
  fp0_df1: { forwardProgression: false, directFinishing: true },
  fp1_df0: { forwardProgression: true, directFinishing: false },
  current: { forwardProgression: true, directFinishing: true },
  clock0: { forwardProgression: true, directFinishing: true, pauseSetPieceClock: false },
  old_kickoff: { forwardProgression: true, directFinishing: true, alternateHalfKickoff: false },
}
type Task = { group: 'mirror' | 'real' | 'stadium'; variant: string; pair: number; leg: 0 | 1; seed: number; jobIndex?: number }
type ShotBreakdown = Record<string, { shots: number; onTarget: number; goals: number; xg: number; distanceTotal: number }>
type Row = Task & { goals: number; shots: number; onTarget: number; xg: number; homeGD: number; winDiff: number; passes: number; meanDistance: number; normalShots: number; clearShots: number; shotBreakdown: ShotBreakdown }
let jobs: { input: MatchJob }[] | undefined

function run(task: Task): Row {
  let a: MatchTeamInput
  let b: MatchTeamInput
  let job: MatchJob | undefined
  if (task.group !== 'real') {
    a = mirror('team-a')
    b = mirror('team-b')
    if (task.group === 'stadium') a.stadiumStage = b.stadiumStage = 25
  } else {
    jobs ??= fs.readFileSync(snapshotPath, 'utf8').trim().split('\n').map(line => JSON.parse(line))
    job = jobs[task.jobIndex!].input
    a = lockedInput(job.home, job)
    b = lockedInput(job.away, job)
  }
  const home = task.leg === 0 ? a : b
  const away = task.leg === 0 ? b : a
  if (home.weatherStage && home.weatherStage > 0) home.weatherHomeAdvantage = true
  else delete home.weatherHomeAdvantage
  delete away.weatherHomeAdvantage
  const match = new PesGame({
    seed: task.seed, home, away, knockout: false, durationSeconds: LOGIC_MATCH_SECONDS,
    offside: true, noInjuries: true, ...(job?.environment ? { environment: job.environment } : {}),
    rules: { ...GAME_RULES, ...variants[task.variant] },
  })
  const state = match.run()
  const h = state.stats.home
  const v = state.stats.away
  const shots = match.match.events.filter(event => event.type === 'shot')
  const shotBreakdown: ShotBreakdown = {}
  for (const event of shots) {
    const kind = typeof event.meta?.chance === 'string' ? event.meta.chance : 'unknown'
    const row = shotBreakdown[kind] ??= { shots: 0, onTarget: 0, goals: 0, xg: 0, distanceTotal: 0 }
    row.shots++
    if (event.meta?.result === 'goal' || event.meta?.result === 'save') row.onTarget++
    if (event.meta?.result === 'goal') row.goals++
    row.xg += event.xg ?? 0
    row.distanceTotal += typeof event.meta?.distance === 'number' ? event.meta.distance : 0
  }
  return {
    ...task, goals: state.score.home + state.score.away, shots: h.shots + v.shots,
    onTarget: h.shotsOnTarget + v.shotsOnTarget, xg: h.xg + v.xg,
    homeGD: state.score.home - state.score.away,
    winDiff: Math.sign(state.score.home - state.score.away), passes: h.passes + v.passes,
    meanDistance: shots.length ? shots.reduce((sum, event) => sum + (typeof event.meta?.distance === 'number' ? event.meta.distance : 0), 0) / shots.length : 0,
    normalShots: shots.filter(event => event.meta?.chance === 'normal').length,
    clearShots: shots.filter(event => event.meta?.chance === 'clear_chance' || event.meta?.chance === 'box_open').length,
    shotBreakdown,
  }
}

if (process.argv.includes('--child')) {
  const index = process.argv.indexOf('--child')
  const tasks = JSON.parse(fs.readFileSync(process.argv[index + 1], 'utf8')) as Task[]
  const rows: Row[] = []
  for (const task of tasks) rows.push(run(task))
  fs.writeFileSync(process.argv[index + 2], JSON.stringify(rows))
  process.exit(0)
}

const pairs = option('pairs', 30)
const workers = option('workers', 4)
const indices = JSON.parse(fs.readFileSync(path.join(root, 'analysis/rebalance-batch0/summary.json'), 'utf8')).meta.realSampleIndices as number[]
if (pairs > indices.length) throw new Error(`真实阵容样本仅有 ${indices.length} 对`)
const groups: { group: Task['group']; variants: string[] }[] = conversion
  ? [{ group: 'mirror', variants: Object.keys(variants) }, { group: 'real', variants: Object.keys(variants) }]
  : shotAudit
  ? [{ group: 'mirror', variants: ['current', 'caution100'] }, { group: 'real', variants: ['current', 'caution100'] }]
  : calibration
  ? [{ group: 'mirror', variants: ['current', 'caution50', 'caution100'] }, { group: 'real', variants: ['current', 'caution50', 'caution100'] }, { group: 'stadium', variants: ['current', 'atmosphere50', 'atmosphere33'] }]
  : [{ group: 'mirror', variants: Object.keys(variants) }, { group: 'real', variants: Object.keys(variants) }]
const tasks: Task[] = []
for (const { group, variants: groupVariants } of groups) for (const variant of groupVariants) {
  for (let pair = 0; pair < pairs; pair++) for (const leg of [0, 1] as const) {
    tasks.push({ group, variant, pair, leg, seed: 920000 + pair * 100 + (group === 'real' ? 0 : leg), ...(group === 'real' ? { jobIndex: indices[pair] } : {}) })
  }
}
fs.mkdirSync(outDir, { recursive: true })
const chunks = Array.from({ length: Math.min(workers, tasks.length) }, () => [] as Task[])
tasks.forEach((task, index) => chunks[index % chunks.length].push(task))
console.log(`Batch 1: ${tasks.length} 场，${pairs} 对，${chunks.length} 个工作进程`)
const started = Date.now()
const outputs = await Promise.all(chunks.map((chunk, index) => new Promise<Row[]>((resolve, reject) => {
  const input = path.join(outDir, `.tasks-${index}.json`)
  const output = path.join(outDir, `.results-${index}.json`)
  fs.writeFileSync(input, JSON.stringify(chunk))
  const child = spawn(process.execPath, [...process.execArgv, self, ...(conversion ? ['--conversion'] : shotAudit ? ['--shot-audit'] : calibration ? ['--calibration'] : []), '--child', input, output], { cwd: root, stdio: 'inherit' })
  child.on('error', reject)
  child.on('close', code => {
    if (code !== 0) { reject(new Error(`工作进程 ${index} 退出 ${code}`)); return }
    const rows = JSON.parse(fs.readFileSync(output, 'utf8')) as Row[]
    fs.rmSync(input); fs.rmSync(output)
    console.log(`工作进程 ${index} 完成 ${rows.length} 场`)
    resolve(rows)
  })
})))
const rows = outputs.flat().sort((a, b) => a.group.localeCompare(b.group) || a.variant.localeCompare(b.variant) || a.pair - b.pair || a.leg - b.leg)
fs.writeFileSync(path.join(outDir, 'matches.jsonl'), rows.map(row => JSON.stringify(row)).join('\n') + '\n')
const crit: Record<number, number> = { 1: 12.706, 2: 4.303, 3: 3.182, 4: 2.776, 5: 2.571, 6: 2.447, 7: 2.365, 8: 2.306, 9: 2.262, 10: 2.228, 11: 2.201, 12: 2.179, 13: 2.16, 14: 2.145, 15: 2.131, 16: 2.12, 17: 2.11, 18: 2.101, 19: 2.093, 20: 2.086, 21: 2.08, 22: 2.074, 23: 2.069, 24: 2.064, 25: 2.06, 26: 2.056, 27: 2.052, 28: 2.048, 29: 2.045 }
function ci(values: number[]) {
  const n = values.length
  const mean = values.reduce((a, b) => a + b, 0) / n
  const variance = n > 1 ? values.reduce((sum, x) => sum + (x - mean) ** 2, 0) / (n - 1) : 0
  const half = n > 1 ? (crit[n - 1] ?? 1.96) * Math.sqrt(variance / n) : 0
  return { n, mean, ci95: [mean - half, mean + half] }
}
const summary: Record<string, unknown> = {}
for (const { group, variants: groupVariants } of groups) {
  const groupRows = rows.filter(row => row.group === group)
  const baseline = groupRows.filter(row => row.variant === 'current')
  for (const variant of groupVariants) {
    const sample = groupRows.filter(row => row.variant === variant)
    const metrics = ['goals', 'shots', 'onTarget', 'xg', 'homeGD', 'winDiff', 'passes', 'meanDistance', 'normalShots', 'clearShots'] as const
    summary[`${group}_${variant}`] = Object.fromEntries(metrics.map(metric => {
      const byPair = Array.from({ length: pairs }, (_, pair) => sample.filter(row => row.pair === pair).reduce((s, row) => s + row[metric], 0) / 2)
      const deltas = Array.from({ length: pairs }, (_, pair) => {
        const x = sample.filter(row => row.pair === pair)
        const y = baseline.filter(row => row.pair === pair)
        return (x[0][metric] + x[1][metric] - y[0][metric] - y[1][metric]) / 2
      })
      return [metric, { value: ci(byPair), versusCurrent: ci(deltas) }]
    }))
  }
}
fs.writeFileSync(path.join(outDir, 'summary.json'), JSON.stringify({ generatedAt: new Date().toISOString(), durationSec: (Date.now() - started) / 1000, pairs, workers: chunks.length, rules: GAME_RULES, variants, realSampleIndices: indices.slice(0, pairs), seedFormula: '920000 + pair * 100 + (real ? 0 : leg)', summary }, null, 2) + '\n')
console.log(`完成：${path.relative(root, outDir)}，耗时 ${((Date.now() - started) / 1000).toFixed(1)} 秒`)
