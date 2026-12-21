/**
 * S6 双引擎平衡性测试（§四 实力差距 / §五 核心统计 / §九 双引擎差值判定）。
 *
 *   npx tsx scripts/s6-engine-balance.ts --stage 1                 # 冒烟：每个场景 50 对 = 100 场/引擎
 *   npx tsx scripts/s6-engine-balance.ts --stage 2                 # 正式：核心场景 500 对 = 1000 场/引擎
 *   npx tsx scripts/s6-engine-balance.ts --stage 2 --resume        # 断点续跑（默认就续跑）
 *   npx tsx scripts/s6-engine-balance.ts --stage 1 --only mirror65 --pairs 4 --workers 1
 *   npx tsx scripts/s6-engine-balance.ts --stage 1 --ignore-raw     # 忽略已有原始记录，重跑做确定性校验
 *
 * 设计：
 * - 固定种子：seed = fnv1a(`${seedBase}:${scenario}:${pair}`)，同一 pair 的两条腿共用一颗种子，
 *   主客场互换只换方向不换随机序列；
 * - 每场比赛都是全新独立初始状态（见 scripts/s6-balance/fixtures.ts / core.ts）；
 * - 断点续跑：逐场 JSONL 追加写入 `out/raw/`，重启后只补未完成的 (scenario, pair)；
 * - 大文件不入 Git：`scripts/s6-balance/out/` 已被 .gitignore 忽略。
 *
 * 输出（都在 scripts/s6-balance/out/）：
 *   raw/part-*.jsonl  逐场原始记录（断点续跑依据）
 *   matches.csv       逐场明细
 *   summary.json      聚合结果（含 95% CI、p 值、Holm 修正、§九 判定、dataHash）
 *   summary.csv / deltas.csv  报告可直接引用的表格
 */
import { execSync, spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildFixture, EXTRA_WORLD_CLUBS, loadBaseSquad, S6_SEASON, type FixtureSpec, type SquadId, type TeamSpec } from './s6-balance/fixtures.ts'
import { playOne, flowVersion, type FastMode, type EngineId, type MatchRow } from './s6-balance/core.ts'
import {
  absoluteChecks,
  dataHash,
  deltasToCsv,
  deviationRanking,
  dualEngineDeltas,
  rowsToCsv,
  summarizeScenarioEngine,
  summaryToCsv,
  type AbsoluteCheck,
  type DeltaRow,
  type DeviationEntry,
  type ScenarioEngineSummary,
} from './s6-balance/stats.ts'

const self = fileURLToPath(import.meta.url)
const repoRoot = path.resolve(path.dirname(self), '..')
const DEFAULT_OUT = path.join(repoRoot, 'scripts/s6-balance/out')
const require = createRequire(import.meta.url)
const TSX_CLI = require.resolve('tsx/cli')

/* ------------------------------ 场景 ------------------------------ */

export type ScenarioDef = {
  id: string
  label: string
  squad: SquadId
  /** B 队（被比较的一方）全队属性倍率：1 = 同实力，<1 更弱。 */
  awayScale: number
  pairsStage1: number
  pairsStage2: number
  note: string
}

/** 10 档实力差距（目标队 A 对 B 的属性倍率）。 */
export const GAP_FACTORS = [0.70, 0.80, 0.90, 0.95, 1.00, 1.05, 1.10, 1.20, 1.30, 1.50] as const

export const SCENARIOS: ScenarioDef[] = [
  {
    id: 'mirror65',
    label: '65 比赛评分镜像（无球场加成）',
    squad: 'mirror65',
    awayScale: 1,
    pairsStage1: 50,
    pairsStage2: 500,
    note: '全员 18+4 项属性精确 65 比赛评分、无技能/特性、年龄 25、体能 100、st=0',
  },
  {
    id: 'world',
    label: '真实阵容镜像（玩家俱乐部名单）',
    squad: 'world',
    awayScale: 1,
    pairsStage1: 50,
    // stage 2 只扩核心镜像（mirror65 到 1000 场/引擎）；真实阵容镜像维持 stage 1 的 100 场/引擎。
    pairsStage2: 100,
    note: '夹具世界种子 2024 的玩家俱乐部真实属性/技能/年龄/体能',
  },
  ...GAP_FACTORS.map((factor): ScenarioDef => ({
    id: `gap-${factor.toFixed(2)}`,
    label: `实力差距 B 队 ×${factor.toFixed(2)}`,
    squad: 'mirror65',
    awayScale: factor,
    pairsStage1: 50,
    pairsStage2: 50,
    note: `A 队 65 比赛评分基准；B 队 18+4 项属性存档值 ×${factor.toFixed(2)}（按可用上限裁剪）`,
  })),
]

export function scenarioById(id: string): ScenarioDef {
  if (Object.hasOwn(EXTRA_WORLD_CLUBS, id)) {
    const squad = id as keyof typeof EXTRA_WORLD_CLUBS
    return { id, label: EXTRA_WORLD_CLUBS[squad], squad, awayScale: 1, pairsStage1: 50, pairsStage2: 100, note: '真实俱乐部阵容镜像' }
  }
  const found = SCENARIOS.find((scenario) => scenario.id === id)
  if (!found) throw new Error(`未知场景：${id}`)
  return found
}

/* ------------------------------ 种子 ------------------------------ */

function fnv1a(text: string): number {
  let hash = 2166136261
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

/** 固定 seed：同一 (seedBase, scenario, pair) 永远得到同一颗种子。 */
export function seedFor(seedBase: number, scenario: string, pair: number): number {
  return (fnv1a(`${seedBase}:${scenario}:${pair}`) % 0x7fffffff) || 1
}

/* ------------------------------ 夹具 ------------------------------ */

const TEAM_A: TeamSpec = { id: 'A', name: 'A', color: '#34d399', accent: '#052e1b' }
function teamB(scenario: ScenarioDef): TeamSpec {
  return { id: 'B', name: 'B', color: '#f87171', accent: '#450a0a', attrScale: scenario.awayScale }
}

/** leg 0 = A 队主场；leg 1 = A 队客场（主客场互换）。 */
export function specFor(scenario: ScenarioDef, leg: 0 | 1): FixtureSpec {
  const home = leg === 0 ? TEAM_A : teamB(scenario)
  const away = leg === 0 ? teamB(scenario) : TEAM_A
  return { home, away, squad: scenario.squad, season: S6_SEASON }
}

/* ------------------------------ 单场执行 ------------------------------ */

/** 跑一个 (scenario, pair)：两条腿 × 两套引擎 = 4 场。 */
export function runUnit(scenarioId: string, pair: number, seedBase: number, onRow?: (row: MatchRow) => void, candidate: FastMode = false): MatchRow[] {
  const scenario = scenarioById(scenarioId)
  const seed = seedFor(seedBase, scenario.id, pair)
  const rows: MatchRow[] = []
  for (const leg of [0, 1] as const) {
    const fixture = buildFixture(specFor(scenario, leg))
    for (const engine of ['pes', 'fast'] as const) {
      const row = playOne(fixture, scenario.id, pair, leg, seed, engine, candidate)
      rows.push(row)
      onRow?.(row)
    }
  }
  return rows
}

/* ------------------------------ 子进程模式 ------------------------------ */

type Chunk = { candidate: FastMode; seedBase: number; units: { scenario: string; pair: number }[] }

function runChild(): void {
  const chunkFile = argValue('chunk')
  if (!chunkFile) throw new Error('--child 需要 --chunk')
  const outDir = argValue('out') ?? DEFAULT_OUT
  const rawDir = path.join(outDir, 'raw')
  fs.mkdirSync(rawDir, { recursive: true })
  const chunk = JSON.parse(fs.readFileSync(chunkFile, 'utf8')) as Chunk
  const partFile = path.join(rawDir, `part-${process.pid}-${Date.now()}.jsonl`)
  const started = Date.now()
  let done = 0
  // 预热夹具（世界生成/镜像名单只做一次），避免第一场把建世界耗时算进单场速度。
  loadBaseSquad('mirror65')
  if (chunk.units.some((unit) => scenarioById(unit.scenario).squad === 'world')) loadBaseSquad('world')
  for (const unit of chunk.units) {
    const rows = runUnit(unit.scenario, unit.pair, chunk.seedBase, undefined, chunk.candidate)
    fs.appendFileSync(partFile, rows.map((row) => JSON.stringify(row)).join('\n') + '\n')
    done++
    if (done % 2 === 0 || done === chunk.units.length) {
      const elapsed = (Date.now() - started) / 1000
      const rate = done / Math.max(1e-9, elapsed)
      const eta = rate > 0 ? (chunk.units.length - done) / rate : 0
      process.stderr.write(`  [worker ${process.pid}] ${done}/${chunk.units.length} 对 · ${rate.toFixed(2)} 对/s · ETA ${eta.toFixed(0)}s\n`)
    }
  }
}

/* ------------------------------ 参数 ------------------------------ */

function argValue(name: string): string | undefined {
  // 同时支持 `--name value` 和 `--name=value`；后者以前会被静默忽略，
  // 导致 `--out=$TMPDIR/x` 实际写进默认输出目录、覆盖完整 summary。
  const prefix = `--${name}=`
  const inline = process.argv.find((arg) => arg.startsWith(prefix))
  if (inline) return inline.slice(prefix.length)
  const index = process.argv.indexOf(`--${name}`)
  return index >= 0 ? process.argv[index + 1] : undefined
}

function hasFlag(name: string): boolean {
  return process.argv.includes(`--${name}`)
}

function intOption(name: string, fallback: number): number {
  const raw = argValue(name)
  if (!raw) return fallback
  const value = Number(raw)
  if (!Number.isFinite(value) || value <= 0) throw new Error(`--${name} 需要正整数`)
  return Math.floor(value)
}

function maxWorkers(): number {
  const cpus = Math.max(1, os.availableParallelism())
  // 默认 4（12 核机器只占 1/3，留出余量给其他人的进程）；显式 --workers 最多 6，
  // 上限仍是 AGENTS.md 的「逻辑 CPU 一半」，避免默认值把整台机器占满。
  return Math.max(1, Math.min(4, Math.floor(cpus / 2)))
}

/** 显式 --workers 的上限：AGENTS.md 的逻辑 CPU 一半，最宽到 6。 */
function workerCap(): number {
  const cpus = Math.max(1, os.availableParallelism())
  return Math.max(1, Math.min(6, Math.floor(cpus / 2)))
}

/* ------------------------------ 原始记录 ------------------------------ */

// Only the parent owns the lock. Never try to take over a stale lock: surviving
// workers could still be appending records after a coordinator crash.
function acquireOutLock(outDir: string): void {
  const lockPath = path.join(outDir, '.lock')
  const owner = JSON.stringify({ pid: process.pid, host: os.hostname(), startedAt: new Date().toISOString() })
  try {
    fs.writeFileSync(lockPath, owner, { flag: 'wx' })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    throw new Error(`Output locked: ${lockPath}. Wait for the coordinator or choose a new --out.`)
  }
  process.once('exit', () => {
    try {
      if (fs.readFileSync(lockPath, 'utf8') === owner) fs.unlinkSync(lockPath)
    } catch { /* Do not touch an inaccessible or replaced lock. */ }
  })
}

const FINGERPRINT_VERSION = 2
const MANIFEST_FILE = 'manifest.json'

/**
 * 参与「原始记录是否仍有效」判定的仿真输入：直接读文件内容哈希，因此未提交的改动也会改变指纹。
 * 刻意不用 `git status` / commit 做指纹（未提交状态下会漂移，且覆盖不到 worktree 之外的改动）。
 */
const SIM_SOURCE_PATHS = [
  'src/game',
  'server/match-job.ts',
  'scripts/s6-balance/fixtures.ts',
  'scripts/s6-balance/core.ts',
  'scripts/s6-engine-balance.ts',
]

type SourceHash = { path: string; sha256: string; bytes: number }

type RawManifest = {
  candidate: FastMode
  fingerprintVersion: number
  fingerprint: string
  seed: number
  scenarios: { id: string; squad: string; awayScale: number }[]
  sources: SourceHash[]
  createdAt: string
  note: string
}

function collectFiles(absoluteDir: string, relativeDir: string, out: string[]): void {
  for (const entry of fs.readdirSync(absoluteDir, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue
    const relative = `${relativeDir}/${entry.name}`
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules') continue
      collectFiles(path.join(absoluteDir, entry.name), relative, out)
    } else if (entry.isFile()) {
      out.push(relative)
    }
  }
}

function sourceHashes(): SourceHash[] {
  const files: string[] = []
  for (const relative of SIM_SOURCE_PATHS) {
    const absolute = path.join(repoRoot, relative)
    if (!fs.existsSync(absolute)) continue
    if (fs.statSync(absolute).isDirectory()) collectFiles(absolute, relative, files)
    else files.push(relative)
  }
  return files
    .map((relative) => {
      const buffer = fs.readFileSync(path.join(repoRoot, relative))
      return { path: relative, sha256: crypto.createHash('sha256').update(buffer).digest('hex'), bytes: buffer.length }
    })
    .sort((a, b) => a.path.localeCompare(b.path))
}

function buildManifest(seedBase: number, candidate: FastMode): RawManifest {
  const sources = sourceHashes()
  const scenarios = SCENARIOS.map((scenario) => ({ id: scenario.id, squad: scenario.squad, awayScale: scenario.awayScale }))
  const fingerprint = crypto
    .createHash('sha256')
    .update(JSON.stringify({
      candidate,
      version: FINGERPRINT_VERSION,
      seed: seedBase,
      scenarios,
      sources: sources.map((source) => [source.path, source.sha256]),
    }))
    .digest('hex')
  return {
    candidate,
    fingerprintVersion: FINGERPRINT_VERSION,
    fingerprint,
    seed: seedBase,
    scenarios,
    sources,
    createdAt: new Date().toISOString(),
    note: '原始记录指纹 = 仿真源文件内容哈希（含未提交改动）+ seed + 场景定义；指纹不一致的 raw 拒绝复用。',
  }
}

function rawPartFiles(rawDir: string): string[] {
  return fs.existsSync(rawDir) ? fs.readdirSync(rawDir).filter((file) => file.endsWith('.jsonl')).sort() : []
}

function ensureRawManifest(rawDir: string, manifest: RawManifest): void {
  const file = path.join(rawDir, MANIFEST_FILE)
  if (fs.existsSync(file)) {
    const saved: RawManifest = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (saved.fingerprint === manifest.fingerprint) return
    throw new Error('Simulation fingerprint mismatch. Use a fresh --out for this source/seed.')
  }
  if (rawPartFiles(rawDir).length) throw new Error('Unversioned raw data. Use a fresh --out.')
  fs.writeFileSync(file, JSON.stringify(manifest, null, 2), { flag: 'wx' })
}

const rowKey = (row: MatchRow): string => `${row.scenario}|${row.pair}|${row.leg}|${row.engine}`

function isValidRow(value: unknown): value is MatchRow {
  const row = value as Partial<MatchRow> | null
  return !!row && typeof row === 'object'
    && typeof row.scenario === 'string' && row.scenario.length > 0
    && (row.engine === 'pes' || row.engine === 'fast')
    && (row.leg === 0 || row.leg === 1)
    && typeof row.pair === 'number' && Number.isInteger(row.pair) && row.pair >= 0
    && typeof row.seed === 'number'
    && typeof row.score?.home === 'number' && typeof row.score?.away === 'number'
    && !!row.stats?.home && !!row.stats?.away
}

const canonical = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(canonical)
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>
    return Object.fromEntries(Object.keys(record).sort().map((key) => [key, canonical(record[key])]))
  }
  return value
}

type RawLoad = { rows: MatchRow[]; duplicates: number; invalid: number }

// Only identical duplicates are safe to collapse. Never pick a winner on conflict.
function loadRawRows(rawDir: string, seedBase: number): RawLoad {
  const out: RawLoad = { rows: [], duplicates: 0, invalid: 0 }
  if (!fs.existsSync(rawDir)) return out
  const byKey = new Map<string, { row: MatchRow; json: string }>()
  for (const file of rawPartFiles(rawDir)) {
    const text = fs.readFileSync(path.join(rawDir, file), 'utf8')
    for (const line of text.split('\n')) {
      if (!line.trim()) continue
      let parsed: unknown
      try {
        parsed = JSON.parse(line)
      } catch {
        out.invalid++
        continue
      }
      if (!isValidRow(parsed)) {
        out.invalid++
        continue
      }
      if (parsed.seed !== seedFor(seedBase, parsed.scenario, parsed.pair)) {
        throw new Error(`Seed mismatch for ${rowKey(parsed)} in ${file}`)
      }
      const key = rowKey(parsed)
      const json = JSON.stringify(canonical(parsed))
      const prior = byKey.get(key)
      if (!prior) {
        byKey.set(key, { row: parsed, json })
        continue
      }
      out.duplicates++
      if (prior.json === json) continue
      throw new Error(`Conflicting duplicate for ${key} in ${file}; refusing to mix input data.`)
    }
  }
  out.rows = [...byKey.values()].map((entry) => entry.row)
  return out
}

type UnitGroup = { scenario: string; pair: number; rows: MatchRow[] }

function completeUnits(rows: MatchRow[]): UnitGroup[] {
  const byUnit = new Map<string, UnitGroup>()
  for (const row of rows) {
    const key = `${row.scenario}|${row.pair}`
    const unit = byUnit.get(key) ?? { scenario: row.scenario, pair: row.pair, rows: [] as MatchRow[] }
    unit.rows.push(row)
    byUnit.set(key, unit)
  }

  return [...byUnit.values()]
    .filter((unit) => unit.rows.length === 4)
    .sort((a, b) => a.scenario.localeCompare(b.scenario) || a.pair - b.pair)
}

function gitInfo(): { commit: string; branch: string; dirty: boolean } {
  const run = (args: string[]): string => {
    try {
      return execSync(`git ${args.join(' ')}`, { cwd: repoRoot, encoding: 'utf8' }).trim()
    } catch {
      return ''
    }
  }
  return { commit: run(['rev-parse', 'HEAD']), branch: run(['rev-parse', '--abbrev-ref', 'HEAD']), dirty: run(['status', '--porcelain']) !== '' }
}

/* ------------------------------ 主流程 ------------------------------ */

async function main(): Promise<void> {
  if (hasFlag('child')) {
    runChild()
    return
  }
  const startedAt = Date.now()
  const previous = (['v1', 'v2', 'v3', 'v4'] as const).filter(v => hasFlag(`candidate-${v}`))
  if (previous.length + Number(hasFlag('candidate')) > 1) throw new Error('Select a single FAST candidate')
  const candidate: FastMode = previous[0] ?? hasFlag('candidate')
  const seedBase = intOption('seed', 20261218)
  const stage = intOption('stage', 1)
  if (stage !== 1 && stage !== 2) throw new Error('--stage 只支持 1 或 2')
  const only = [...new Set((argValue('only') ?? '').split(',').map((value) => value.trim()).filter(Boolean))]
  const outArg = argValue('out')
  const outDir = path.resolve(repoRoot, outArg ?? DEFAULT_OUT)
  const defaultOut = path.resolve(DEFAULT_OUT)
  // `--only` 子集跑进默认输出目录时，不允许覆盖完整 summary（曾经把 600 对的聚合
  // 换成 4 对的子集）。显式 --out 子目录或 --allow-partial 才写标准文件名。
  const partial = only.length > 0 && outDir === defaultOut && !hasFlag('allow-partial')
  const fileSuffix = partial ? `-partial-${stage}-${only.join('_')}` : ''
  const summaryFile = `summary${fileSuffix}.json`
  const rawDir = path.join(outDir, 'raw')
  const tmpDir = path.join(outDir, '.tmp')
  fs.mkdirSync(outDir, { recursive: true })
  acquireOutLock(outDir)
  fs.mkdirSync(rawDir, { recursive: true })
  fs.mkdirSync(tmpDir, { recursive: true })

  const pairsOverride = argValue('pairs') ? intOption('pairs', 0) : null
  const scenarios = (only.length ? only.map(scenarioById) : SCENARIOS)
    .map((scenario) => ({
      ...scenario,
      pairs: pairsOverride ?? (stage === 2 ? scenario.pairsStage2 : scenario.pairsStage1),
    }))

  const workers = Math.min(intOption('workers', maxWorkers()), workerCap())
  const ignoreRaw = hasFlag('ignore-raw')
  const summarizeOnly = hasFlag('summarize')
  // Only allow historical, unversioned runs to be re-rendered, never extended.
  const legacyDigest = !candidate && summarizeOnly && !fs.existsSync(path.join(rawDir, MANIFEST_FILE)) && rawPartFiles(rawDir).length > 0
  const manifest = legacyDigest ? null : buildManifest(seedBase, candidate)
  if (manifest) ensureRawManifest(rawDir, manifest)
  if (ignoreRaw && rawPartFiles(rawDir).length) throw new Error('--ignore-raw requires a fresh --out')
  const priorRows = ignoreRaw ? [] : loadRawRows(rawDir, seedBase).rows
  const complete = new Set(completeUnits(priorRows).map(unit => `${unit.scenario}|${unit.pair}`))
  const pending: { scenario: string; pair: number }[] = []
  for (const scenario of scenarios) {
    for (let pair = 0; pair < scenario.pairs; pair++) {
      if (!complete.has(`${scenario.id}|${pair}`)) pending.push({ scenario: scenario.id, pair })
    }
  }
  const totalUnits = scenarios.reduce((sum, scenario) => sum + scenario.pairs, 0)
  console.log(`[S6 双引擎] FAST=${candidate ? 'v' + flowVersion(candidate) : 'current'} · stage ${stage} · seed ${seedBase} · 场景 ${scenarios.length} · 对 ${totalUnits}`)
  console.log(`[S6 双引擎] 每对 4 场（2 腿 × 2 引擎），预期 ${totalUnits * 4} 场 = 每引擎 ${totalUnits * 2} 场`)
  console.log(`[S6 双引擎] 已有完整对 ${totalUnits - pending.length}，待跑 ${pending.length} 对 · workers ${workers} · 输出 ${path.relative(repoRoot, outDir)}`)
  if (only.length) console.log(`[S6 双引擎] 仅运行：${scenarios.map((scenario) => scenario.id).join(', ')}`)
  if (partial) {
    console.log(`[S6 双引擎] 注意：--only 子集写入默认目录，聚合结果写 ${summaryFile}`)
    console.log('[S6 双引擎] （不会覆盖 summary.json；要写标准文件名请显式 --out <dir> 或加 --allow-partial）')
  }

  if (pending.length && !summarizeOnly) {
    const chunks: Chunk[] = Array.from({ length: workers }, () => ({ candidate, seedBase, units: [] }))
    pending.forEach((unit, index) => chunks[index % workers].units.push(unit))
    const active = chunks.filter((chunk) => chunk.units.length)
    const chunkFiles = active.map((chunk, index) => {
      const file = path.join(tmpDir, `chunk-${stage}-${process.pid}-${index}.json`)
      fs.writeFileSync(file, JSON.stringify(chunk))
      return file
    })
    await Promise.all(active.map((chunk, index) => runChildProcess(chunkFiles[index], chunk.units.length, outDir)))
  }

  if (summarizeOnly) console.log(`[S6 双引擎] --summarize：跳过仿真，直接用已有 ${pending.length ? `${pending.length} 对未完成` : '全部'}原始记录重算聚合`)

  if (manifest) ensureRawManifest(rawDir, buildManifest(seedBase, candidate))
  const loaded = loadRawRows(rawDir, seedBase)
  const requested = new Map(scenarios.map((scenario) => [scenario.id, scenario]))

  const inScope = (row: MatchRow): boolean => {
    const scenario = requested.get(row.scenario)
    return !!scenario && row.pair < scenario.pairs
  }
  const scopedRows = loaded.rows.filter(inScope)

  const units = completeUnits(scopedRows)
  const rows = units.flatMap((unit) => unit.rows)
  const skippedScenarios: string[] = []
  const summaries: ScenarioEngineSummary[] = []
  for (const scenario of scenarios) {
    const scenarioRows = rows.filter((row) => row.scenario === scenario.id)

    if (!scenarioRows.length) {
      skippedScenarios.push(scenario.id)
      continue
    }
    for (const engine of ['pes', 'fast'] as const) {
      const subset = scenarioRows.filter((row) => row.engine === engine)
      if (!subset.length) continue
      summaries.push(summarizeScenarioEngine(subset, scenario.id, engine))
    }
  }
  const deltas = dualEngineDeltas(rows, scenarios.map(scenario => scenario.id), candidate ? 'seed' : 'leg')
  const checks = absoluteChecks(
    summaries,
    (scenario) => scenario === 'mirror65' || scenario === 'world',
    // 真实阵容不是 65 评分镜像：按 §4.2 的「真实/高 CA 球队 2–5 红线」判定总进球。
    { redLineFor: (scenario) => scenario === 'world' },
  )
  const hash = dataHash(rows)
  const git = gitInfo()
  const wall = (Date.now() - startedAt) / 1000

  const expectedPairs = Object.fromEntries(scenarios.map((scenario) => [scenario.id, scenario.pairs]))
  const actualPairs = Object.fromEntries(scenarios.map((scenario) => [scenario.id, new Set(rows.filter((row) => row.scenario === scenario.id).map((row) => row.pair)).size]))
  const missing: string[] = []
  for (const [scenario, expected] of Object.entries(expectedPairs)) {
    const actual = actualPairs[scenario]
    if (actual < expected) missing.push(`${scenario}: ${actual}/${expected} 对`)
  }

  // 真实跑批时把「运行事实」单独记一份：--summarize 重渲染报告时沿用真实墙钟/commit，
  // 不会因为只做聚合而把 1304.7s 的仿真说成 0.6s。
  const runMetaFile = path.join(outDir, 'run-meta.json')
  let runFacts: Record<string, unknown> | null = null
  if (summarizeOnly && !partial && fs.existsSync(runMetaFile)) {
    try { runFacts = JSON.parse(fs.readFileSync(runMetaFile, 'utf8')) as Record<string, unknown> } catch { runFacts = null }
  }
  const facts = runFacts ?? {
    commit: git.commit,
    branch: git.branch,
    dirtyWorkingTree: git.dirty,
    stage,
    seed: seedBase,
    workers,
    cpuCount: os.availableParallelism(),
    node: process.version,
    platform: `${os.platform()} ${os.release()}`,
    wallTimeSeconds: Math.round(wall * 10) / 10,
    runFinishedAt: new Date().toISOString(),
  }
  if (!summarizeOnly && !partial) fs.writeFileSync(runMetaFile, JSON.stringify(facts, null, 2))

  const summary = {
    meta: {
      goal: 'S6 双引擎平衡性测试 §四/§五/§九',
      commit: facts.commit,
      branch: facts.branch,
      dirtyWorkingTree: facts.dirtyWorkingTree,
      candidate,
      rawFingerprint: manifest?.fingerprint ?? null,
      fixtureWorldSeed: 2024,
      season: S6_SEASON,
      seed: facts.seed,
      stage: facts.stage,
      workers: facts.workers,
      cpuCount: facts.cpuCount,
      node: facts.node,
      platform: facts.platform,
      generatedAt: facts.runFinishedAt,
      renderedAt: new Date().toISOString(),
      wallTimeSeconds: facts.wallTimeSeconds,
      ...(Array.isArray(facts.notes) ? { notes: facts.notes as string[] } : {}),
      scenarios: scenarios.map((scenario) => ({ id: scenario.id, label: scenario.label, squad: scenario.squad, awayScale: scenario.awayScale, pairs: scenario.pairs, note: scenario.note })),
      engineParams: {
        pes: 'new PesGame({seed,home,away,knockout:false,durationSeconds:900,offside:true,environment,noInjuries:false,metrics:true}) + PesEngine.simulate()',
        fast: 'new MatchEngine({seed,home,away,knockout:false,durationSeconds:900,offside:true,recordPlayback:false,rulesVersion:2,keeperOnTargetXg:true,homeAtmosphereScale:0.5,rebalanceV2:true,normalShotGoalBase:0.28})',
        fastFlowVersion: flowVersion(candidate) ?? null,
        source: 'server/match-job.ts computeMatchJobWithTrace（live→PES / AI→rulesVersion 2）',
      },
      knownGap: legacyDigest ? 'Historical raw records have no source fingerprint.' : null,
    },
    dataHash: hash,
    counts: {
      totalRows: loaded.rows.length,
      aggregatedRows: rows.length,
      expectedRows: totalUnits * 4,
      completeUnits: units.length,
      invalidLines: loaded.invalid,
      duplicateRows: loaded.duplicates,
      skippedScenarios,
      expectedUnits: totalUnits,
      missing,
      byScenario: Object.fromEntries(scenarios.map((scenario) => [scenario.id, {
        pairs: actualPairs[scenario.id],
        rowsPes: rows.filter((row) => row.scenario === scenario.id && row.engine === 'pes').length,
        rowsFast: rows.filter((row) => row.scenario === scenario.id && row.engine === 'fast').length,
      }])),
    },
    summaries,
    deltas,
    deviationRanking: deviationRanking(deltas),
    absoluteChecks: checks,
  }

  fs.writeFileSync(path.join(outDir, summaryFile), JSON.stringify(summary, null, 2))
  const digestPath = argValue('digest')
  if (digestPath) {
    fs.mkdirSync(path.dirname(path.resolve(repoRoot, digestPath)), { recursive: true })
    fs.writeFileSync(path.resolve(repoRoot, digestPath), renderDigest(summary as Parameters<typeof renderDigest>[0]))
  }
  fs.writeFileSync(path.join(outDir, `summary${fileSuffix}.csv`), summaryToCsv(summaries))
  fs.writeFileSync(path.join(outDir, `deltas${fileSuffix}.csv`), deltasToCsv(deltas))
  fs.writeFileSync(path.join(outDir, `matches${fileSuffix}.csv`), rowsToCsv(rows.filter((row) => scenarios.some((scenario) => scenario.id === row.scenario))))

  const fmt = (value: number, digits = 2) => value.toFixed(digits)
  for (const scenario of scenarios) {
    const pes = summaries.find((item) => item.scenario === scenario.id && item.engine === 'pes')
    const fast = summaries.find((item) => item.scenario === scenario.id && item.engine === 'fast')
    if (!pes || !fast) continue
    console.log(
      `  ${scenario.id.padEnd(10)} PES 进球 ${fmt(pes.totals.totalGoals.mean)} [${fmt(pes.totals.totalGoals.ci95[0])},${fmt(pes.totals.totalGoals.ci95[1])}] 射门 ${fmt(pes.totals.shots.mean, 1)}` +
      ` · fast 进球 ${fmt(fast.totals.totalGoals.mean)} [${fmt(fast.totals.totalGoals.ci95[0])},${fmt(fast.totals.totalGoals.ci95[1])}] 射门 ${fmt(fast.totals.shots.mean, 1)}` +
      ` · n=${pes.matches}/${fast.matches}`,
    )
  }
  console.log(`[S6 双引擎] dataHash ${hash}`)
  console.log(`[S6 双引擎] 完成：${(rows.length)} 条逐场记录 · 墙钟 ${wall.toFixed(1)}s · 未完成 ${missing.length ? missing.join('; ') : '无'}`)
  console.log(`[S6 双引擎] 输出：${path.relative(repoRoot, path.join(outDir, summaryFile))} / summary${fileSuffix}.csv / deltas${fileSuffix}.csv / matches${fileSuffix}.csv`)
  if (missing.length) process.exitCode = 2
}

const md = (value: number | null | undefined, digits = 2): string => (value === null || value === undefined ? '—' : value.toFixed(digits))
const mdCI = (ci: [number, number] | undefined, digits = 2): string => (ci ? `${ci[0].toFixed(digits)} ~ ${ci[1].toFixed(digits)}` : '—')

/** 把聚合结果渲染成可提交、可直接被报告引用的 Markdown（数字全部来自本次 summary.json）。 */
export function renderDigest(summary: {
  meta: Record<string, unknown>
  dataHash: string
  counts: { totalRows: number; missing: string[]; byScenario: Record<string, { pairs: number; rowsPes: number; rowsFast: number }> }
  summaries: ScenarioEngineSummary[]
  deltas: DeltaRow[]
  deviationRanking: DeviationEntry[]
  absoluteChecks: AbsoluteCheck[]
}): string {
  const scenarios = [...new Set(summary.summaries.map((item) => item.scenario))]
  const lines: string[] = []
  lines.push('# S6 双引擎平衡性测试 · §四/§五/§九 实测数据')
  lines.push('')
  lines.push('> 本文件由 `scripts/s6-engine-balance.ts --summarize --digest scripts/s6-balance/RESULTS.md` 生成，')
  lines.push('> 所有数字来自同一次真实运行；原始逐场记录在未跟踪的 `scripts/s6-balance/out/`。')
  lines.push('')
  lines.push('## 运行信息')
  lines.push('')
  lines.push(`- 代码：\`${String(summary.meta.commit)}\`（分支 ${String(summary.meta.branch)}，工作区干净=${!summary.meta.dirtyWorkingTree}）`)
  lines.push(`- 固定种子：${String(summary.meta.seed)}；stage ${String(summary.meta.stage)}；workers ${String(summary.meta.workers)}`)
  lines.push(`- 环境：${String(summary.meta.platform)} · node ${String(summary.meta.node)} · ${String(summary.meta.cpuCount)} 逻辑核`)
  lines.push(`- 真实跑批结束于 ${String(summary.meta.generatedAt)}；本文件由同批原始记录重渲染于 ${String(summary.meta.renderedAt)}（不重跑仿真）`)
  lines.push(`- 墙钟：${String(summary.meta.wallTimeSeconds)}s；逐场记录 ${summary.counts.totalRows} 条；dataHash \`${summary.dataHash}\``)
  lines.push(`- 缺失：${summary.counts.missing.length ? summary.counts.missing.join('；') : '无'}`)
  if (summary.meta.knownGap) lines.push(`- 已知缺口：${String(summary.meta.knownGap)}`)
  const notes = summary.meta.notes as string[] | undefined
  if (notes?.length) for (const note of notes) lines.push(`- 重渲染说明：${note}`)
  lines.push('')
  lines.push('引擎参数（对齐 `server/match-job.ts`）：')
  lines.push('')
  const params = summary.meta.engineParams as Record<string, string>
  if (params.fastFlowVersion) lines.push(`- FAST candidate: v${params.fastFlowVersion} (paired by seed)`)
  lines.push(`- PES：\`${params.pes}\``)
  lines.push(`- fast：\`${params.fast}\``)
  lines.push('')
  lines.push('## 1. 场景与样本量')
  lines.push('')
  lines.push('| 场景 | 球队 | 属性倍率 | 对 | PES 场次 | fast 场次 | 说明 |')
  lines.push('|---|---|---:|---:|---:|---:|---|')
  for (const scenario of summary.meta.scenarios as { id: string; label: string; squad: string; awayScale: number; pairs: number; note: string }[]) {
    const counts = summary.counts.byScenario[scenario.id]
    lines.push(`| ${scenario.id} | ${scenario.squad} | ×${scenario.awayScale.toFixed(2)} | ${counts?.pairs ?? 0} | ${counts?.rowsPes ?? 0} | ${counts?.rowsFast ?? 0} | ${scenario.note} |`)
  }
  lines.push('')
  lines.push('## 2. 核心统计（每场均值，95% CI）')
  lines.push('')
  lines.push('| 场景 | 引擎 | 场次 | 总进球 | 总射门 | 总射正 | 总 xG | 传球成功率 | 主/平/客胜率 | 主队净胜球 | 主−客胜率 | 门将抱稳率 | 场均点球 | 场均伤病 |')
  lines.push('|---|---|---:|---|---|---|---|---|---|---|---|---|---|---|')
  const ciFmt = (value: { mean: number; ci95: [number, number] }, digits = 2, suffix = '') =>
    `${value.mean.toFixed(digits)}${suffix} [${value.ci95[0].toFixed(digits)}, ${value.ci95[1].toFixed(digits)}]`
  const count = (value: { mean: number; ci95: [number, number] }) => ciFmt(value, 2)
  const pct = (value: { mean: number; ci95: [number, number] }) => ciFmt(value, 1, '%')
  const pp = (value: { mean: number; ci95: [number, number] }) => ciFmt(value, 1, 'pp')
  for (const scenario of scenarios) {
    for (const engine of ['pes', 'fast'] as const) {
      const item = summary.summaries.find((entry) => entry.scenario === scenario && entry.engine === engine)
      if (!item) continue
      lines.push(`| ${[
        scenario, engine, item.matches,
        count(item.totals.totalGoals), count(item.totals.shots), count(item.totals.shotsOnTarget), count(item.totals.xg),
        pct(item.totals.passAccuracy),
        `${item.winRates.home.mean.toFixed(0)}/${item.winRates.draw.mean.toFixed(0)}/${item.winRates.away.mean.toFixed(0)}`,
        count(item.winRates.homeGD), pp(item.winRates.homeMinusAway),
        item.gk.holdRate ? pct(item.gk.holdRate) : '—',
        item.totals.penalties.mean.toFixed(2), item.totals.injuries.mean.toFixed(2),
      ].join(' | ')} |`)
    }
  }
  lines.push('')
  lines.push('## 3. 实力差距曲线（A 队视角，主客各半）')
  lines.push('')
  lines.push('| 场景（B 队倍率） | 引擎 | A 胜/平/负 | A 净胜球 [95% CI] | A 场均进球 | B 场均进球 | 场均总进球 |')
  lines.push('|---|---|---|---|---|---|---|')
  for (const scenario of scenarios) {
    for (const engine of ['pes', 'fast'] as const) {
      const item = summary.summaries.find((entry) => entry.scenario === scenario && entry.engine === engine)
      if (!item) continue
      lines.push(`| ${scenario} | ${engine} | ${item.teamA.winPct.mean.toFixed(0)}/${item.teamA.drawPct.mean.toFixed(0)}/${item.teamA.lossPct.mean.toFixed(0)} | ${count(item.teamA.goalDiff)} | ${item.teamA.goalsFor.mean.toFixed(2)} | ${item.teamA.goalsAgainst.mean.toFixed(2)} | ${item.totals.totalGoals.mean.toFixed(2)} |`)
    }
  }
  lines.push('')
  lines.push('## 4. 双引擎差值（同场景同对同腿配对，PES − fast）')
  lines.push('')
  lines.push('判定口径：`|Δ|` 的 95% CI 整体落在容差内 = within；p 值为配对 t 的正态近似，`pAdj` 为全部 20 个指标的 Holm–Bonferroni 修正。')
  lines.push('')
  lines.push('| 场景 | 指标 | n | PES | fast | Δ | 95% CI | 相对差 | pAdj | 显著 | 容差 | 判定 |')
  lines.push('|---|---|---:|---|---|---|---|---|---:|---:|---|---|')
  for (const row of summary.deltas.filter((entry) => entry.scenario === 'mirror65' || entry.scenario === 'world')) {
    const relative = row.relativeDeltaPct === null ? '—' : `${row.relativeDeltaPct.toFixed(1)}% / ${row.relativeTolerance}%`
    lines.push(`| ${row.scenario} | ${row.label} | ${row.n} | ${row.pesMean} | ${row.fastMean} | ${row.delta} | ${mdCI(row.ci95)} | ${relative} | ${row.pAdjusted === null ? '—' : row.pAdjusted.toExponential(1)} | ${row.significant ? '是' : '否'} | ±${row.tolerance} | ${row.withinTolerance ? 'within' : 'OUT'} |`)
  }
  lines.push('')
  lines.push('## 5. §九 绝对目标判定（docs/match-engine-attribute-skill-rebalance-plan.md §4.2）')
  lines.push('')
  lines.push('| 场景 | 引擎 | 指标 | 实测 [95% CI] | 目标区间 | 判定 |')
  lines.push('|---|---|---|---|---|---|')
  for (const check of summary.absoluteChecks) {
    lines.push(`| ${check.scenario} | ${check.engine} | ${check.label} | ${check.observed.toFixed(2)} [${check.ci95[0].toFixed(2)}, ${check.ci95[1].toFixed(2)}] | ${check.min}–${check.max} | ${check.pass ? 'PASS' : 'FAIL'} |`)
  }
  lines.push('')
  lines.push('## 6. 偏差排行榜（\|Δ\| / 容差）')
  lines.push('')
  lines.push('| # | 指标 | 场景数 | 中位归一化 | 最差场景 | 最差 Δ [95% CI] | 显著场景 | within 场景 |')
  lines.push('|---:|---|---:|---:|---|---|---|---:|')
  summary.deviationRanking.forEach((entry, index) => {
    lines.push(`| ${index + 1} | ${entry.label} | ${entry.scenarios} | ${entry.medianNormalized} | ${entry.worstScenario} | ${entry.worstDelta} [${mdCI(entry.worstCi95)}] | ${entry.significantScenarios}/${entry.scenarios} | ${entry.withinToleranceScenarios}/${entry.scenarios} |`)
  })
  lines.push('')
  lines.push('## 7. PES 专属扩展埋点（metrics.ts，fast 引擎未采集 → UNTESTED）')
  lines.push('')
  for (const scenario of ['mirror65', 'world']) {
    const item = summary.summaries.find((entry) => entry.scenario === scenario && entry.engine === 'pes')
    if (!item) continue
    lines.push(`### ${scenario}（n=${item.matches} 场）`)
    lines.push('')
    lines.push('| 指标 | 均值 [95% CI] | n |')
    lines.push('|---|---|---:|')
    for (const [key, value] of Object.entries(item.extended)) {
      lines.push(`| ${key} | ${value ? `${value.mean.toFixed(4)} [${value.ci95[0].toFixed(4)}, ${value.ci95[1].toFixed(4)}]` : 'UNTESTED'} | ${value?.n ?? 0} |`)
    }
    lines.push('')
  }
  lines.push('fast 引擎未采集：' + (summary.summaries.find((entry) => entry.engine === 'fast')?.uncollected.join(', ') ?? ''))
  lines.push('')
  lines.push('## 8. 比分分布（mirror65）')
  lines.push('')
  for (const engine of ['pes', 'fast'] as const) {
    const item = summary.summaries.find((entry) => entry.scenario === 'mirror65' && entry.engine === engine)
    if (!item) continue
    const total = Object.entries(item.scoreDist.totalGoals).sort((a, b) => Number(a[0]) - Number(b[0]))
    lines.push(`**${engine}** 总进球分布：` + total.map(([goals, count]) => `${goals}球 ${count}场`).join(' · '))
    lines.push('')
    lines.push(`常见比分：` + item.scoreDist.scorelines.slice(0, 8).map((line) => `${line.score}（${line.count}，${line.pct}%）`).join(' · '))
    lines.push('')
  }
  lines.push('## 9. 复现命令')
  lines.push('')
  lines.push('```bash')
  lines.push('npm ci --ignore-scripts')
  lines.push('npx tsx scripts/s6-engine-balance.ts --stage 1 --seed 20261218 --workers 4   # 每引擎 1200 场')
  lines.push('npx tsx scripts/s6-engine-balance.ts --stage 2 --seed 20261218 --workers 4   # mirror65 → 每引擎 1000 场 + 其余场景')
  lines.push('npx tsx scripts/s6-engine-balance.ts --stage 2 --summarize --digest scripts/s6-balance/RESULTS.md')
  lines.push('```')
  lines.push('')
  lines.push('断点续跑是默认行为；`--ignore-raw` 会忽略已有逐场记录重跑（用于确定性校验）。')
  lines.push('')
  return lines.join('\n')
}

function runChildProcess(chunkFile: string, units: number, outDir: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [TSX_CLI, self, '--child', '--chunk', chunkFile, '--out', outDir], {
      cwd: repoRoot,
      stdio: ['ignore', 'inherit', 'inherit'],
    })
    child.on('error', reject)
    child.on('exit', (code) => {
      if (code === 0) resolve()
      else reject(new Error(`worker 退出码 ${code}（${units} 对）`))
    })
  })
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(self)) {
  main().catch((error) => {
    console.error('[S6 双引擎] 失败：', error)
    process.exit(1)
  })
}

export type { MatchRow, EngineId }
