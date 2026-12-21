/**
 * worker-systems 的 cell 执行与汇总（只读，不写存档）。
 *
 * 一个 cell = 一对球队输入（A 为实验组，B 为对照组）+ 固定环境；
 * 每个种子跑主客两个方向（A 主 / B 主），所以样本量 = 2 × n，主客场偏差被抵消；
 * 每场比赛都从 structuredClone 的初始状态开始（runMatch 内部再克隆一次）。
 *
 * 断点续跑：每个 cell 一个 JSON，按 (engine, experiment, cell) 落盘；补跑只追加缺失种子。
 */
import { mkdirSync, readdirSync } from 'node:fs'
import type { MatchEnvironment } from '../../src/game/match/environment.ts'
import type { MatchSkillAggregate, MatchState } from '../../src/game/match/types.ts'
import {
  derivedSeed,
  bootstrapMeanCI,
  winSummary,
  addResult,
  emptyRecord,
  readJson,
  writeJsonAtomic,
  ensureDir,
  progress,
  log,
  type CliOptions,
} from './systems-stats.ts'
import {
  buildInputs,
  runMatch,
  swapInputs,
  type EngineKind,
  type MatchOutcome,
  type TeamSpec,
} from './systems-runner.ts'
import { join } from 'node:path'

export type { EngineKind } from './systems-runner.ts'

export type CellSpec = {
  experiment: string
  /** 稳定、可读、可作文件名。 */
  id: string
  /** 实验组（A）。 */
  teamA: TeamSpec
  /** 对照组（B）。 */
  teamB: TeamSpec
  environment?: MatchEnvironment
}

export type SkillTrigger = {
  skillId: string
  side: 'home' | 'away'
  position: string
  role: string
  conditions: number
  applied: number
}

export type MatchRow = {
  seed: number
  /** 0 = A 主，1 = A 客（同一 seed 两个方向配对）。 */
  dir: 0 | 1
  goalsA: number
  goalsB: number
  xgA: number
  xgB: number
  shotsA: number
  shotsB: number
  sotA: number
  sotB: number
  passesA: number
  passesB: number
  passCompletedA: number
  passCompletedB: number
  tacklesA: number
  tacklesB: number
  interceptionsA: number
  interceptionsB: number
  foulsA: number
  foulsB: number
  cornersA: number
  cornersB: number
  possessionA: number
  possessionB: number
  staminaA: number
  staminaB: number
  minStaminaA: number
  minStaminaB: number
  distanceA: number
  distanceB: number
  saves: number
  spills: number
  tacticalLog: number
  skill: SkillTrigger[]
  imprintActions: number
  imprintByPosition: Record<string, number>
  /** 主队按位置的终场体力（位置 → %）。 */
  staminaByPosition: Record<string, number>
  duplicateSkills: string[]
  wallMs: number
}

export type CellFile = {
  experiment: string
  cell: string
  engine: EngineKind
  rows: MatchRow[]
  /** 已跑过的补跑次数（诊断用）。 */
  runs?: number
}

export type CellRunSummary = {
  experiment: string
  cell: string
  engine: EngineKind
  n: number
  rows: number
}

function pickSide(stats: MatchState['stats']['home']) {
  return {
    xg: stats.xg,
    shots: stats.shots,
    sot: stats.shotsOnTarget,
    passes: stats.passes,
    passCompleted: stats.passesCompleted,
    tackles: stats.tackles,
    interceptions: stats.interceptions,
    fouls: stats.fouls,
    corners: stats.corners,
    possession: stats.possession,
    distance: stats.distance,
  }
}

function meanStamina(stamina: Record<string, number>, side: 'home' | 'away'): { mean: number; min: number } {
  const values: number[] = []
  for (const [id, value] of Object.entries(stamina)) if (id.startsWith(`${side}:`)) values.push(value)
  if (!values.length) return { mean: Number.NaN, min: Number.NaN }
  const mean = values.reduce((a, b) => a + b, 0) / values.length
  return { mean: Math.round(mean * 10) / 10, min: Math.min(...values) }
}

function sideSkill(
  skills: MatchSkillAggregate[],
  side: 'home' | 'away',
  positions: MatchOutcome['positions'],
): SkillTrigger[] {
  return skills
    .filter((entry) => entry.side === side && (entry.conditions > 0 || entry.applied > 0))
    .map((entry) => ({
      skillId: entry.skillId,
      side: entry.side,
      position: positions[entry.playerId]?.position ?? '',
      role: positions[entry.playerId]?.role ?? '',
      conditions: entry.conditions,
      applied: entry.applied,
    }))
}

function toRow(
  outcome: MatchOutcome,
  direction: 0 | 1,
  aSide: 'home' | 'away',
): MatchRow {
  const a = pickSide(outcome.stats[aSide])
  const bSide = aSide === 'home' ? 'away' : 'home'
  const b = pickSide(outcome.stats[bSide])
  const stampA = meanStamina(outcome.staminaLeft, aSide)
  const stampB = meanStamina(outcome.staminaLeft, bSide)
  const skillA = sideSkill(outcome.skillStats, aSide, outcome.positions)
  const skillB = sideSkill(outcome.skillStats, bSide, outcome.positions)
  const skills = [...skillA, ...skillB]
  return {
    seed: outcome.seed,
    dir: direction,
    goalsA: aSide === 'home' ? outcome.score.home : outcome.score.away,
    goalsB: bSide === 'home' ? outcome.score.home : outcome.score.away,
    xgA: a.xg,
    xgB: b.xg,
    shotsA: a.shots,
    shotsB: b.shots,
    sotA: a.sot,
    sotB: b.sot,
    passesA: a.passes,
    passesB: b.passes,
    passCompletedA: a.passCompleted,
    passCompletedB: b.passCompleted,
    tacklesA: a.tackles,
    tacklesB: b.tackles,
    interceptionsA: a.interceptions,
    interceptionsB: b.interceptions,
    foulsA: a.fouls,
    foulsB: b.fouls,
    cornersA: a.corners,
    cornersB: b.corners,
    possessionA: a.possession,
    possessionB: b.possession,
    staminaA: stampA.mean,
    staminaB: stampB.mean,
    minStaminaA: stampA.min,
    minStaminaB: stampB.min,
    distanceA: a.distance,
    distanceB: b.distance,
    saves: outcome.events.saves,
    spills: outcome.events.spills,
    tacticalLog: outcome.events.tacticalLog,
    skill: skills,
    imprintActions: outcome.events.styleImprintActions,
    imprintByPosition: { ...outcome.imprintByPosition },
    staminaByPosition: Object.fromEntries(Object.entries(outcome.staminaByPosition).map(([position, value]) => [position, aSide === 'home' ? value.home : value.away])),
    duplicateSkills: [...outcome.events.duplicateSkills],
    wallMs: outcome.wallMs,
  }
}

export function cellDir(opt: CliOptions, engine: EngineKind, experiment: string): string {
  return join(opt.outDir, 'cells', engine, experiment)
}

function cellPath(opt: CliOptions, engine: EngineKind, cell: CellSpec): string {
  return join(cellDir(opt, engine, cell.experiment), `${cell.id}.json`)
}

function seedsFor(opt: CliOptions, cell: CellSpec, _engine: EngineKind, n: number): number[] {
  const seeds: number[] = []
  // 种子只依赖 (基础种子, 实验, 序号)：同一 cell 的 fast/pes 用同一批种子，
  // 才能做配对的跨引擎差；同一实验内所有 cell 共享种子集，arm 之间也是配对比较。
  for (let i = 0; i < n; i++) seeds.push(derivedSeed(opt.seed, cell.experiment, i))
  return seeds
}

/** 跑一个 cell（含续跑），返回已累计的行。 */
export function runCell(
  opt: CliOptions,
  cell: CellSpec,
  engine: EngineKind,
  n: number,
): { rows: MatchRow[]; ran: number; skipped: boolean } {
  const path = cellPath(opt, engine, cell)
  const existing = opt.resume ? readJson<CellFile>(path) : null
  const rows: MatchRow[] = existing?.cell === cell.id ? existing.rows : []
  const seeds = seedsFor(opt, cell, engine, n)
  const have = new Set(rows.map((row) => `${row.seed}:${row.dir}`))
  const todo = seeds.filter((seed) => !have.has(`${seed}:0`) || !have.has(`${seed}:1`))
  if (!todo.length) return { rows, ran: 0, skipped: true }
  const inputs = buildInputs(cell.teamA, cell.teamB)
  const mentality = cell.teamA.mentality || cell.teamB.mentality
    ? { home: cell.teamA.mentality, away: cell.teamB.mentality }
    : undefined
  let ran = 0
  for (const seed of todo) {
    if (!have.has(`${seed}:0`)) {
      const out = runMatch(engine, inputs, seed, {
        ...(cell.environment ? { environment: cell.environment } : {}),
        ...(mentality ? { mentality: { home: mentality.home, away: mentality.away } } : {}),
      })
      rows.push(toRow(out, 0, 'home'))
      have.add(`${seed}:0`)
    }
    if (!have.has(`${seed}:1`)) {
      const swapped = swapInputs(inputs)
      const out = runMatch(engine, swapped, seed, {
        ...(cell.environment ? { environment: cell.environment } : {}),
        ...(mentality ? { mentality: { home: mentality.away, away: mentality.home } } : {}),
      })
      // swap 后原 A 在客场：outcome 的 away 是 A。
      rows.push(toRow(out, 1, 'away'))
      have.add(`${seed}:1`)
    }
    ran++
  }
  writeJsonAtomic(path, { experiment: cell.experiment, cell: cell.id, engine, rows, runs: (existing?.runs ?? 0) + 1 })
  return { rows, ran, skipped: false }
}

export type RunPlan = {
  cells: CellSpec[]
  /** 每个 cell 的样本量（每方向）。 */
  nByEngine: (engine: EngineKind) => number
  label: string
}

export function shouldRunShard(opt: CliOptions, key: string): boolean {
  if (opt.shard.count <= 1) return true
  // 稳定散列分片，避免按顺序分片时每个分片都集中在某些实验。
  let h = 0
  for (let i = 0; i < key.length; i++) h = (Math.imul(h, 31) + key.charCodeAt(i)) >>> 0
  return h % opt.shard.count === opt.shard.index
}

/** 跑完一个实验集合：顺序执行 + 进度 + 分片。 */
export function runPlan(opt: CliOptions, plan: RunPlan): Map<string, CellFile> {
  const outputs = new Map<string, CellFile>()
  const startedAt = Date.now()
  const cells = plan.cells.filter((cell) => shouldRunShard(opt, `${cell.experiment}|${cell.id}`))
  let done = 0
  for (const cell of cells) {
    for (const engine of opt.engines) {
      const n = plan.nByEngine(engine)
      const { rows, ran } = runCell(opt, cell, engine, n)
      outputs.set(`${engine}|${cell.experiment}|${cell.id}`, { experiment: cell.experiment, cell: cell.id, engine, rows })
      done++
      if (done % 5 === 0 || ran === 0) progress(done, cells.length * opt.engines.length, `${plan.label} ${cell.id}/${engine}`, startedAt)
    }
  }
  return outputs
}

export function loadCells(opt: CliOptions, experiment: string): Map<EngineKind, Map<string, CellFile>> {
  const files = new Map<EngineKind, Map<string, CellFile>>()
  for (const engine of ['pes', 'fast'] as EngineKind[]) {
    const map = new Map<string, CellFile>()
    const dir = cellDir(opt, engine, experiment)
    ensureDir(dir)
    for (const name of listJson(dir)) {
      const file = readJson<CellFile>(join(dir, name))
      if (file?.cell) map.set(file.cell, file)
    }
    files.set(engine, map)
  }
  return files
}

export function listJson(dir: string): string[] {
  return readdirSync(dir).filter((name) => name.endsWith('.json'))
}

/* ---------- 汇总 ---------- */

export type AggregatedMetrics = {
  n: number
  winRate: number
  winRateCI: [number, number]
  drawRate: number
  lossRate: number
  pointsPerMatch: number
  goalsFor: number
  goalsAgainst: number
  gd: number
  xgFor: number
  xgAgainst: number
  shotsFor: number
  shotsAgainst: number
  sotFor: number
  sotAgainst: number
  passRate: number
  passRateCI: [number, number]
  tackles: number
  interceptions: number
  corners: number
  fouls: number
  possession: number
  stamina: number
  minStamina: number
  distance: number
  saves: number
  spills: number
  tacticalLog: number
  imprintActions: number
  imprintByPosition: Record<string, number>
  staminaByPosition: Record<string, number>
  duplicateSkillInstances: number
  skills: Record<string, { conditions: number; applied: number }>
  skillByPosition: Record<string, { conditions: number; applied: number }>
}

function ciOf(values: number[], seed: number) {
  return bootstrapMeanCI(values, seed)
}

export function aggregate(rows: MatchRow[], seed: number): AggregatedMetrics {
  const record = emptyRecord()
  const passAttempts: number[] = []
  const passRates: number[] = []
  const xgFor: number[] = []
  const xgAgainst: number[] = []
  const shotsFor: number[] = []
  const shotsAgainst: number[] = []
  const sotFor: number[] = []
  const sotAgainst: number[] = []
  const tackles: number[] = []
  const interceptions: number[] = []
  const corners: number[] = []
  const fouls: number[] = []
  const possession: number[] = []
  const stamina: number[] = []
  const minStamina: number[] = []
  const distance: number[] = []
  let saves = 0
  let spills = 0
  let tacticalLog = 0
  let imprintActions = 0
  const skills: Record<string, { conditions: number; applied: number }> = {}
  const skillByPosition: Record<string, { conditions: number; applied: number }> = {}
  const imprintByPosition: Record<string, number> = {}
  const staminaByPositionSums: Record<string, number> = {}
  let staminaPositionRows = 0
  let duplicateSkillInstances = 0
  for (const row of rows) {
    addResult(record, row.goalsA, row.goalsB)
    const attempts = row.passesA
    const completed = row.passCompletedA
    passAttempts.push(attempts)
    if (attempts > 0) passRates.push(completed / attempts)
    xgFor.push(row.xgA)
    xgAgainst.push(row.xgB)
    shotsFor.push(row.shotsA)
    shotsAgainst.push(row.shotsB)
    sotFor.push(row.sotA)
    sotAgainst.push(row.sotB)
    tackles.push(row.tacklesA)
    interceptions.push(row.interceptionsA)
    corners.push(row.cornersA)
    fouls.push(row.foulsA)
    possession.push(row.possessionA)
    stamina.push(row.staminaA)
    minStamina.push(row.minStaminaA)
    distance.push(row.distanceA)
    saves += row.saves
    spills += row.spills
    tacticalLog += row.tacticalLog
    imprintActions += row.imprintActions
    for (const [position, count] of Object.entries(row.imprintByPosition)) {
      imprintByPosition[position] = (imprintByPosition[position] ?? 0) + count
    }
    duplicateSkillInstances += row.duplicateSkills.length
    for (const [position, value] of Object.entries(row.staminaByPosition ?? {})) {
      if (!Number.isFinite(value)) continue
      staminaByPositionSums[position] = (staminaByPositionSums[position] ?? 0) + value
    }
    staminaPositionRows++
    for (const entry of row.skill) {
      const key = entry.skillId
      const bucket = (skills[key] ??= { conditions: 0, applied: 0 })
      bucket.conditions += entry.conditions
      bucket.applied += entry.applied
      const posKey = `${entry.skillId}@${entry.position || '?'}`
      const posBucket = (skillByPosition[posKey] ??= { conditions: 0, applied: 0 })
      posBucket.conditions += entry.conditions
      posBucket.applied += entry.applied
    }
  }
  const summary = winSummary(record)
  const passRate = passAttempts.reduce((a, b) => a + b, 0) > 0
    ? rows.reduce((a, row) => a + row.passCompletedA, 0) / passAttempts.reduce((a, b) => a + b, 0)
    : Number.NaN
  return {
    n: summary.n,
    winRate: summary.winRate,
    winRateCI: summary.winRateCI,
    drawRate: summary.drawRate,
    lossRate: summary.lossRate,
    pointsPerMatch: summary.pointsPerMatch,
    goalsFor: record.goalsFor,
    goalsAgainst: record.goalsAgainst,
    gd: summary.gdPerMatch,
    xgFor: roundN(mean(xgFor)),
    xgAgainst: roundN(mean(xgAgainst)),
    shotsFor: roundN(mean(shotsFor)),
    shotsAgainst: roundN(mean(shotsAgainst)),
    sotFor: roundN(mean(sotFor)),
    sotAgainst: roundN(mean(sotAgainst)),
    passRate: Number.isFinite(passRate) ? roundN(passRate * 100) : passRate,
    passRateCI: [roundN(ciOf(passRates, seed).lo * 100), roundN(ciOf(passRates, seed).hi * 100)],
    tackles: roundN(mean(tackles)),
    interceptions: roundN(mean(interceptions)),
    corners: roundN(mean(corners)),
    fouls: roundN(mean(fouls)),
    possession: roundN(mean(possession)),
    stamina: roundN(mean(stamina), 2),
    minStamina: roundN(mean(minStamina), 2),
    distance: roundN(mean(distance)),
    saves: saves / Math.max(1, rows.length),
    spills: spills / Math.max(1, rows.length),
    tacticalLog: tacticalLog / Math.max(1, rows.length),
    imprintActions: imprintActions / Math.max(1, rows.length),
    imprintByPosition,
    staminaByPosition: Object.fromEntries(
      Object.entries(staminaByPositionSums).map(([position, sum]) => [position, roundN(sum / Math.max(1, staminaPositionRows), 2)]),
    ),
    duplicateSkillInstances,
    skills,
    skillByPosition,
  }
}

function mean(values: number[]): number {
  if (!values.length) return Number.NaN
  let sum = 0
  for (const value of values) sum += value
  return sum / values.length
}

function roundN(value: number, digits = 3): number {
  if (!Number.isFinite(value)) return value
  const f = 10 ** digits
  return Math.round(value * f) / f
}

/** 两套引擎的相对产出差（同种子配对）：fast − pes，bootstrap 95% CI。 */
export function pairedEngineDelta(
  fastRows: MatchRow[],
  pesRows: MatchRow[],
  seed: number,
): { n: number; fast: number; pes: number; delta: number; ci: [number, number] } {
  const key = (row: MatchRow) => `${row.seed}:${row.dir}`
  const pesByKey = new Map(pesRows.map((row) => [key(row), row]))
  const diffs: number[] = []
  let fastPoints = 0
  let pesPoints = 0
  for (const row of fastRows) {
    const other = pesByKey.get(key(row))
    if (!other) continue
    fastPoints += row.goalsA > row.goalsB ? 3 : row.goalsA === row.goalsB ? 1 : 0
    pesPoints += other.goalsA > other.goalsB ? 3 : other.goalsA === other.goalsB ? 1 : 0
    diffs.push((row.goalsA > row.goalsB ? 3 : row.goalsA === row.goalsB ? 1 : 0)
      - (other.goalsA > other.goalsB ? 3 : other.goalsA === other.goalsB ? 1 : 0))
  }
  const ci = bootstrapMeanCI(diffs, seed)
  return {
    n: diffs.length,
    fast: roundN(fastPoints / Math.max(1, diffs.length)),
    pes: roundN(pesPoints / Math.max(1, diffs.length)),
    delta: roundN(mean(diffs)),
    ci: [ci.lo, ci.hi],
  }
}

export function logSummary(label: string, metrics: AggregatedMetrics): void {
  log(`  ${label}: n=${metrics.n} 胜率 ${(metrics.winRate * 100).toFixed(1)}% [${(metrics.winRateCI[0] * 100).toFixed(1)}, ${(metrics.winRateCI[1] * 100).toFixed(1)}] xG ${metrics.xgFor}/${metrics.xgAgainst}`)
}
