/**
 * worker-systems 的统计与落盘工具（只读，不写存档）。
 *
 * - 固定种子派生：所有随机都来自 `derivedSeed(base, keys...)`，不用 Math.random；
 * - 95% 置信区间：胜率用 Wilson 区间，连续指标用固定种子的 bootstrap；
 * - 落盘：每个 cell 一个 JSON（断点续跑 + 分片），最终汇总 JSON/CSV 写 out-systems/（不入 Git）。
 */
import { mkdirSync, existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

declare const process: {
  argv: string[]
  env: Record<string, string | undefined>
  cwd: () => string
  stdout: { write: (value: string) => void }
  stderr: { write: (value: string) => void }
}

export const OUT_ROOT = resolve(process.cwd(), 'scripts/s6-balance/out-systems')

/** 32 位 FNV-1a，用于把字符串键稳定地变成种子。 */
export function hash32(text: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h >>> 0
}

export function derivedSeed(base: number, ...keys: (string | number)[]): number {
  let h = hash32(String(base))
  for (const key of keys) h = hash32(`${h}|${key}`)
  return (h % 2_000_000_000) + 1
}

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function mean(values: readonly number[]): number {
  if (!values.length) return Number.NaN
  let sum = 0
  for (const value of values) sum += value
  return sum / values.length
}

export function round(value: number, digits = 4): number {
  if (!Number.isFinite(value)) return value
  const f = 10 ** digits
  return Math.round(value * f) / f
}

export function quantile(sorted: readonly number[], q: number): number {
  if (!sorted.length) return Number.NaN
  const pos = (sorted.length - 1) * q
  const lo = Math.floor(pos)
  const hi = Math.ceil(pos)
  if (lo === hi) return sorted[lo]!
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo)
}

/** 均值 + bootstrap 95% 置信区间（固定种子，可复现）。 */
export function bootstrapMeanCI(
  values: readonly number[],
  seed: number,
  iterations = 1000,
): { mean: number; lo: number; hi: number; n: number } {
  if (!values.length) return { mean: Number.NaN, lo: Number.NaN, hi: Number.NaN, n: 0 }
  const rand = mulberry32(seed)
  const means: number[] = []
  for (let it = 0; it < iterations; it++) {
    let sum = 0
    for (let i = 0; i < values.length; i++) sum += values[Math.floor(rand() * values.length)]!
    means.push(sum / values.length)
  }
  means.sort((a, b) => a - b)
  return { mean: round(mean(values)), lo: round(quantile(means, 0.025)), hi: round(quantile(means, 0.975)), n: values.length }
}

/** 胜率 Wilson 95% 区间。 */
export function wilson(wins: number, n: number): { p: number; lo: number; hi: number } {
  if (n <= 0) return { p: Number.NaN, lo: Number.NaN, hi: Number.NaN }
  const z = 1.96
  const p = wins / n
  const denom = 1 + (z * z) / n
  const center = p + (z * z) / (2 * n)
  const spread = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))
  return { p: round(p), lo: round((center - spread) / denom), hi: round((center + spread) / denom) }
}

export type WinRecord = { wins: number; draws: number; losses: number; goalsFor: number; goalsAgainst: number }

export function winSummary(record: WinRecord) {
  const n = record.wins + record.draws + record.losses
  const win = wilson(record.wins, n)
  const draw = wilson(record.draws, n)
  const loss = wilson(record.losses, n)
  return {
    n,
    winRate: win.p, winRateCI: [win.lo, win.hi] as [number, number],
    drawRate: draw.p,
    lossRate: loss.p,
    pointsPerMatch: n ? round((record.wins * 3 + record.draws) / n) : Number.NaN,
    goalsForPerMatch: n ? round(record.goalsFor / n) : Number.NaN,
    goalsAgainstPerMatch: n ? round(record.goalsAgainst / n) : Number.NaN,
    gdPerMatch: n ? round((record.goalsFor - record.goalsAgainst) / n) : Number.NaN,
  }
}

/** 从任意行里按 A 视角累加胜负（A 得分、B 得分）。 */
export function addResult(record: WinRecord, aGoals: number, bGoals: number): void {
  record.goalsFor += aGoals
  record.goalsAgainst += bGoals
  if (aGoals > bGoals) record.wins++
  else if (aGoals === bGoals) record.draws++
  else record.losses++
}

export function emptyRecord(): WinRecord {
  return { wins: 0, draws: 0, losses: 0, goalsFor: 0, goalsAgainst: 0 }
}

/* ---------- CLI / IO ---------- */

export type CliOptions = {
  seed: number
  nFast: number
  nPes: number
  engines: ('pes' | 'fast')[]
  only: string[]
  quick: boolean
  shard: { index: number; count: number }
  resume: boolean
  outDir: string
}

export function parseCli(argv = process.argv.slice(2)): CliOptions {
  const opt: CliOptions = {
    seed: 20261218,
    nFast: 40,
    nPes: 8,
    engines: ['pes', 'fast'],
    only: [],
    quick: false,
    shard: { index: 0, count: 1 },
    resume: true,
    outDir: OUT_ROOT,
  }
  for (const raw of argv) {
    const [flag, value] = raw.split('=')
    switch (flag) {
      case '--seed': opt.seed = Number(value) || opt.seed; break
      case '--n-fast': opt.nFast = Math.max(1, Number(value) || opt.nFast); break
      case '--n-pes': opt.nPes = Math.max(1, Number(value) || opt.nPes); break
      case '--engine': opt.engines = (value === 'both' || !value ? ['pes', 'fast'] : [value as 'pes' | 'fast']); break
      case '--only': opt.only = (value ?? '').split(',').filter(Boolean); break
      case '--quick': opt.quick = value === '1' || value === undefined; break
      case '--shard': {
        const [i, c] = (value ?? '0/1').split('/')
        opt.shard = { index: Number(i) || 0, count: Math.max(1, Number(c) || 1) }
        break
      }
      case '--no-resume': opt.resume = false; break
      case '--out': opt.outDir = resolve(process.cwd(), value ?? opt.outDir); break
      default: break
    }
  }
  if (opt.quick) {
    opt.nFast = Math.min(opt.nFast, 4)
    opt.nPes = Math.min(opt.nPes, 2)
  }
  if (opt.shard.index >= opt.shard.count) opt.shard.index = 0
  return opt
}

export function nFor(opt: CliOptions, engine: 'pes' | 'fast'): number {
  return engine === 'pes' ? opt.nPes : opt.nFast
}

export function ensureDir(path: string): void {
  mkdirSync(path, { recursive: true })
}

export function readJson<T>(path: string): T | null {
  if (!existsSync(path)) return null
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as T
  } catch {
    return null
  }
}

export function writeJsonAtomic(path: string, value: unknown): void {
  ensureDir(dirname(path))
  const tmp = `${path}.tmp`
  writeFileSync(tmp, JSON.stringify(value, null, 2))
  renameSync(tmp, path)
}

export function writeCsv(path: string, rows: (string | number | boolean | null | undefined)[][]): void {
  ensureDir(dirname(path))
  const escape = (value: string | number | boolean | null | undefined) => {
    if (value === null || value === undefined) return ''
    const text = String(value)
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
  }
  writeFileSync(path, rows.map((row) => row.map(escape).join(',')).join('\n') + '\n')
}

export function log(message: string): void {
  process.stderr.write(`${message}\n`)
}

export function progress(done: number, total: number, label: string, startedAt: number): void {
  const elapsed = (Date.now() - startedAt) / 1000
  const rate = done > 0 ? done / elapsed : 0
  const eta = rate > 0 ? Math.round((total - done) / rate) : -1
  log(`[${new Date().toISOString().slice(11, 19)}] ${label} ${done}/${total} (${Math.round((done / Math.max(1, total)) * 100)}%) ${rate.toFixed(2)} cell/s ETA ${eta}s`)
}

/* ---------- 显著性检验（用于多格矩阵的多重比较校正） ---------- */

function logGamma(x: number): number {
  // Lanczos 近似（g=7），足够 p 值精度。
  const cof = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313,
    -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7]
  if (x < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * x)) - logGamma(1 - x)
  x -= 1
  let a = cof[0]!
  const t = x + 7.5
  for (let i = 1; i < 9; i++) a += cof[i]! / (x + i)
  return 0.5 * Math.log(2 * Math.PI) + (x + 0.5) * Math.log(t) - t + Math.log(a)
}

function logChoose(n: number, k: number): number {
  return logGamma(n + 1) - logGamma(k + 1) - logGamma(n - k + 1)
}

/** 两侧精确二项检验（H0: p = 0.5），k = 胜场，n = 胜+负（平局不计）。 */
export function binomialTwoSided(wins: number, losses: number): number {
  const n = wins + losses
  if (n === 0) return 1
  const k = Math.min(wins, losses)
  let tail = 0
  for (let i = 0; i <= k; i++) tail += Math.exp(logChoose(n, i) + n * Math.log(0.5))
  return Math.min(1, 2 * tail)
}

/** Holm–Bonferroni 校正后的 p 值（保持原顺序）。 */
export function holm(pvalues: readonly number[]): number[] {
  const order = pvalues.map((p, index) => ({ p, index })).sort((a, b) => a.p - b.p)
  const adjusted = new Array<number>(pvalues.length).fill(1)
  let running = 0
  for (let i = 0; i < order.length; i++) {
    const value = Math.min(1, (order[i]!.p * (order.length - i)))
    running = Math.max(running, value)
    adjusted[order[i]!.index] = running
  }
  return adjusted
}
