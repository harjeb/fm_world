import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { fork, type ChildProcess } from 'node:child_process'
import { matchPublicationAt, type MatchJob, type MatchJobResult } from './match-job.ts'
import { writeMatchTraceAtomic } from './match-trace-store.ts'
import { checkJobId, MatchJobStore } from './match-job-store.ts'

export type JobEntry = Pick<MatchJob, 'id' | 'season' | 'divisionId' | 'round' | 'kickoffAt' | 'lockedAt'> & {
  status: 'queued' | 'running' | 'ready' | 'published' | 'pruning'
  attempts: number
  /** 延长场次的最早公开时刻；每次重算随赛果更新。 */
  publishAt?: number
  retryAt?: number
  error?: string
  /** 直播中途收到新喊话后置为 true：保持直播可读的同时优先重算，重算完成前阻止发布旧结果。 */
  pendingRecompute?: boolean
}
export type MatchQueueComputeOutput =
  | MatchJobResult
  | { result: MatchJobResult; trace?: Buffer | Uint8Array }

export type MatchQueueOptions = {
  intervalMs?: number
  /** 测试用确定性执行器；生产默认由唯一的低优先级子进程计算。 */
  compute?: (job: MatchJob) => Promise<MatchQueueComputeOutput>
  /** 任务结果被写入/重算覆盖后触发，用于刷新服务器直播缓存。 */
  onResultUpdated?: (id: string) => void
}

/** SQLite 存放任务状态与输入/赛果，已发布比分以持久化的共享世界为准。 */
export class MatchQueue {
  readonly entries = new Map<string, JobEntry>()
  private readonly store: MatchJobStore
  private busy = false
  private recomputingId: string | null = null
  private readonly recomputeGen = new Map<string, number>()
  private closed = false
  /** 已入队但尚未与输入快照一起提交的任务；一个轮次只开一个写事务。 */
  private readonly pendingWrites: { input: MatchJob; entry: JobEntry; existing: boolean }[] = []
  private nextRunAt = 0
  private child: ChildProcess | null = null
  private cancelCompute: ((error: Error) => void) | null = null
  private readonly intervalMs: number

  constructor(private readonly dir: string, private readonly options: MatchQueueOptions = {}) {
    this.store = new MatchJobStore(dir)
    this.intervalMs = options.intervalMs ?? 1000
    try {
      for (const entry of this.store.entries()) {
        if (entry.status !== 'published' && entry.status !== 'pruning') {
          const recovered = this.store.has(entry.id, 'result') ? 'ready' : 'queued'
          if (recovered !== entry.status) { entry.status = recovered; this.store.save(entry) }
        }
        this.entries.set(entry.id, entry)
      }
      this.finishPruning()
    } catch (error) { this.store.close(); throw error }
  }

  prunePublishedBefore(season: number): void {
    const expired = [...this.entries.values()].filter(entry => entry.status === 'published' && entry.season < season)
    if (expired.length) {
      for (const entry of expired) entry.status = 'pruning'
      // 删除授权先原子写入索引；中途退出不会把半删的任务重新排队。
      try { this.store.transaction(() => expired.forEach(entry => this.store.save(entry))) } catch (error) {
        for (const entry of expired) entry.status = 'published'
        throw error
      }
    }
    this.finishPruning()
  }

  private finishPruning(): void {
    for (const entry of this.entries.values()) {
      if (entry.status !== 'pruning') continue
      try {
        fs.rmSync(this.tracePath(entry.id), { force: true })
        this.store.remove(entry.id)
        this.entries.delete(entry.id)
        this.recomputeGen.delete(entry.id)
      } catch (error) { console.error(`旧比赛任务 ${entry.id} 清理失败，下次重试`, error) }
    }
  }

  private tracePath(id: string): string { return path.join(this.dir, `${checkJobId(id)}.trace`) }

  /** 返回该任务已落盘的权威轨迹文件路径（纯 AI 赛或旧版任务不存在，返回 null）。 */
  traceFile(id: string): string | null {
    try {
      const target = this.tracePath(id)
      return fs.existsSync(target) ? target : null
    } catch {
      return null
    }
  }

  /** 是否存在待完成或正在执行中的直播喊话重算。 */
  isRecomputing(id: string): boolean {
    const entry = this.entries.get(id)
    return !!entry?.pendingRecompute || this.recomputingId === id
  }

  enqueue(input: MatchJob, deferPersist = false): boolean {
    const id = checkJobId(input.id)
    if (this.entries.has(id)) return false
    const existing = this.store.has(id, 'input')
    if (existing) input = this.store.load(id, 'input') // 旧版中断的首次锁阵快照
    const { season, divisionId, round, kickoffAt, lockedAt } = input
    const entry: JobEntry = { id, season, divisionId, round, kickoffAt, lockedAt, status: this.store.has(id, 'result') ? 'ready' : 'queued', attempts: 0 }
    this.entries.set(id, entry)
    this.pendingWrites.push({ input, entry, existing })
    if (!deferPersist) this.flushPendingWrites()
    return true
  }

  /** 把本轮全部锁阵输入与任务状态在同一个事务内提交。 */
  flushIndex(): void {
    this.flushPendingWrites()
  }

  private flushPendingWrites(): void {
    if (!this.pendingWrites.length) return
    const writes = this.pendingWrites.splice(0)
    this.store.transaction(() => {
      for (const { input, entry, existing } of writes) {
        if (!existing) this.store.put(entry.id, 'input', input)
        this.store.save(entry)
      }
    })
  }

  readInput(id: string): MatchJob { return this.store.load(id, 'input') }

  ready(id: string): boolean {
    const entry = this.entries.get(id)
    if (!entry) return false
    if (entry.status === 'ready' || entry.status === 'published') return true
    return !!entry.pendingRecompute && this.store.has(id, 'result')
  }
  /** 可正式发布到积分榜/战报的判定：必须已完成全部直播重算，绝不发布过期赛果。 */
  publishReady(id: string): boolean {
    const entry = this.entries.get(id)
    if (!entry || entry.pendingRecompute || this.recomputingId === id) return false
    return entry.status === 'ready' || entry.status === 'published'
  }
  /** 直播中途更新任务输入（如写入带时间戳的喊话），立刻标记高优重算并保持当前直播不断流。 */
  recomputeLive(id: string, mutate: (job: MatchJob) => void): MatchJob {
    const entry = this.entries.get(id)
    if (!entry) throw new Error('比赛任务不存在')
    if (entry.status === 'published' || entry.status === 'pruning') throw new Error('比赛已公布赛果，无法再调整')
    const input = this.readInput(id)
    mutate(input)
    const next = { ...entry, pendingRecompute: true }
    delete next.retryAt
    this.store.transaction(() => { this.store.put(id, 'input', input); this.store.save(next) })
    entry.pendingRecompute = true
    delete entry.retryAt
    this.recomputeGen.set(id, (this.recomputeGen.get(id) ?? 0) + 1)
    void this.pump(Date.now())
    return input
  }
  read(id: string): { input: MatchJob; result: MatchJobResult } {
    return {
      input: this.readInput(id),
      result: this.store.load(id, 'result'),
    }
  }
  published(ids: string[]): void {
    const changed = ids.flatMap(id => { const entry = this.entries.get(id); return entry && entry.status !== 'published' ? [entry] : [] })
    if (!changed.length) return
    this.store.transaction(() => changed.forEach(entry => this.store.save({ ...entry, status: 'published' })))
    for (const entry of changed) entry.status = 'published'
  }

  /** 每次最多启动一场，任务之间留出空隙；直播重算任务（pendingRecompute）最高优先且不等空隙。 */
  async pump(now: number): Promise<void> {
    if (this.busy || this.closed) return
    let entry: JobEntry | undefined
    for (const item of this.entries.values()) {
      if (item.pendingRecompute && item.status !== 'published' && item.status !== 'pruning' && (item.retryAt ?? -Infinity) <= now) {
        if (!entry || !entry.pendingRecompute || item.kickoffAt < entry.kickoffAt || (item.kickoffAt === entry.kickoffAt && item.id.localeCompare(entry.id) < 0)) {
          entry = item
        }
        continue
      }
      if (entry?.pendingRecompute) continue
      if (item.status !== 'queued' || (item.retryAt ?? -Infinity) > now) continue
      if (!entry || item.kickoffAt < entry.kickoffAt || (item.kickoffAt === entry.kickoffAt && item.id.localeCompare(entry.id) < 0)) {
        entry = item
      }
    }
    if (!entry) { this.stopWorker(); return }
    if (!entry.pendingRecompute && performance.now() < this.nextRunAt) return
    this.busy = true
    const wasRecompute = !!entry.pendingRecompute
    const startGen = this.recomputeGen.get(entry.id) ?? 0
    if (wasRecompute) {
      this.recomputingId = entry.id
    } else {
      entry.status = 'running'
    }
    entry.attempts++
    try {
      if (!this.options.compute) this.store.save(entry)
      const input = this.readInput(entry.id)
      const raw = await (this.options.compute ? this.options.compute(input) : this.computeInWorker(input))
      if (this.closed) return
      const unpacked = raw && typeof raw === 'object' && 'result' in raw
        ? raw
        : { result: raw as MatchJobResult, trace: undefined }
      const { result, trace } = unpacked
      if (result.id !== entry.id || result.record.id !== entry.id || !Number.isFinite(result.record.score.home) || !Number.isFinite(result.record.score.away)) throw new Error('比赛计算结果与任务不一致')
      if (trace && trace.byteLength > 0) {
        writeMatchTraceAtomic(this.tracePath(entry.id), Buffer.isBuffer(trace) ? trace : Buffer.from(trace))
      }
      if (result.record.playbackSeconds !== undefined) entry.publishAt = matchPublicationAt(input, result.record)
      else delete entry.publishAt
      entry.status = 'ready'
      if (wasRecompute && (this.recomputeGen.get(entry.id) ?? 0) === startGen) {
        entry.pendingRecompute = false
      }
      delete entry.error
      delete entry.retryAt
      const finished = entry
      this.store.transaction(() => { this.store.put(finished.id, 'result', result); this.store.save(finished) })
      this.options.onResultUpdated?.(entry.id)
    } catch (error) {
      if (this.closed) return
      if (wasRecompute) entry.pendingRecompute = true
      else entry.status = 'queued'
      entry.error = error instanceof Error ? error.message : String(error)
      entry.retryAt = now + 10_000
      this.store.save(entry)
      console.error(`比赛任务 ${entry.id} 计算失败，将使用原快照重试：${entry.error}`)
      this.stopWorker()
    } finally {
      this.recomputingId = null
      this.busy = false
      this.nextRunAt = performance.now() + this.intervalMs
      if (!this.closed && [...this.entries.values()].some((item) => item.pendingRecompute)) {
        void this.pump(Date.now())
      }
    }
  }

  private computeInWorker(input: MatchJob): Promise<{ result: MatchJobResult; trace?: Buffer }> {
    if (!this.child) {
      const compiled = import.meta.url.endsWith('.mjs') || import.meta.url.endsWith('.js')
      const workerUrl = new URL(compiled ? './match-worker.mjs' : './match-worker.ts', import.meta.url)
      this.child = fork(workerUrl, [], {
        execArgv: compiled ? ['--max-old-space-size=256'] : ['--import', 'tsx', '--max-old-space-size=256'],
        stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
        env: { PATH: process.env.PATH, LANG: process.env.LANG, TZ: process.env.TZ, NODE_ENV: 'production', UV_THREADPOOL_SIZE: '1', GOMAXPROCS: '1', RAYON_NUM_THREADS: '1' },
      })
      try { if (this.child.pid) os.setPriority(this.child.pid, 19) } catch { /* 非 POSIX 平台仍保持单任务、限内存。 */ }
      this.child.stderr?.on('data', (data) => console.error(String(data).trim()))
    }
    const child = this.child
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => fail(new Error('单场计算超过 120 秒')), 120_000)
      const cleanup = () => {
        clearTimeout(timeout)
        child.off('message', message)
        child.off('exit', exit)
        child.off('error', fail)
        this.cancelCompute = null
      }
      const fail = (error: Error) => { cleanup(); reject(error) }
      const exit = (code: number | null) => fail(new Error(`计算子进程退出 (${code})`))
      const message = (reply: { ok: boolean; result?: MatchJobResult; traceBase64?: string; error?: string }) => {
        cleanup()
        if (reply.ok && reply.result) {
          resolve({
            result: reply.result,
            ...(reply.traceBase64 ? { trace: Buffer.from(reply.traceBase64, 'base64') } : {}),
          })
        } else {
          reject(new Error(reply.error ?? '比赛计算失败'))
        }
      }
      this.cancelCompute = fail
      child.once('message', message)
      child.once('exit', exit)
      child.once('error', fail)
      child.send(input, (error) => { if (error) fail(error) })
    })
  }

  private stopWorker(): void {
    const child = this.child
    this.child = null
    if (child) { child.removeAllListeners('exit'); child.kill() }
  }
  close(): void {
    if (this.closed) return
    this.closed = true
    this.flushPendingWrites()
    this.store.close()
    this.cancelCompute?.(new Error('比赛队列关闭'))
    this.stopWorker()
  }
}
