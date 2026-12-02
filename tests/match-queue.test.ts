import { afterEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildOwnerlessTeams, createOwnerlessWorld } from '../src/game/world.ts'
import { computeMatchJob, matchJobId, recordForClub, type MatchJob, type MatchJobResult } from '../server/match-job.ts'
import { MatchQueue } from '../server/match-queue.ts'
import { MatchJobStore } from '../server/match-job-store.ts'

const dirs: string[] = [], queues: MatchQueue[] = []
afterEach(() => {
  while (queues.length) queues.pop()!.close()
  while (dirs.length) fs.rmSync(dirs.pop()!, { recursive: true, force: true })
  vi.restoreAllMocks()
})
const makeDir = () => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-queue-')); dirs.push(dir); return dir }
const makeQueue = (dir: string, compute?: (job: MatchJob) => Promise<MatchJobResult>) => {
  const queue = new MatchQueue(dir, { intervalMs: 0, compute }); queues.push(queue); return queue
}
function makeJob(): MatchJob {
  const kickoffAt = Date.UTC(2026, 10, 9, 12)
  const { world } = createOwnerlessWorld(17, kickoffAt)
  const teams = buildOwnerlessTeams(world, 17)
  const division = world.divisions[0], fixture = division.fixtures[0]
  return {
    id: matchJobId(1, division.divisionId!, fixture), season: 1, divisionId: division.divisionId!, round: 1,
    kickoffAt, lockedAt: kickoffAt - 30 * 60_000, seed: 71, gameDayMs: division.gameDayMs,
    home: { team: teams[fixture.homeId], injuries: {}, suspended: [], medical: 1 },
    away: { team: teams[fixture.awayId], injuries: {}, suspended: [], medical: 1 },
  }
}

describe('持久化比赛任务队列', () => {
  it('相同快照和种子产生完全相同的结果，不修改快照，也不依赖计算时的真实时间', () => {
    const job = makeJob(), before = structuredClone(job)
    const first = computeMatchJob(job)
    vi.spyOn(Date, 'now').mockReturnValue(job.kickoffAt + 1_000_000)
    expect(computeMatchJob(job)).toEqual(first)
    expect(job).toEqual(before)
    expect(first.record.createdAt).toBe(job.kickoffAt)
    expect(first.id).toBe(job.id)
    expect(first.record.playerStats.length).toBeGreaterThan(20)
    for (const stat of first.record.playerStats.filter(row => row.minutes > 0)) {
      expect(stat.rating).toBeGreaterThanOrEqual(1)
      expect(stat.shotsOnTarget).toBeGreaterThanOrEqual(0)
      expect(stat.tackleAttempts).toBeGreaterThanOrEqual(stat.tackles)
    }
    expect(recordForClub(job, first, job.home.team.id).playerStats).toEqual(first.record.playerStats)
    expect(recordForClub(job, first, job.away.team.id).playerStats).toEqual(first.record.playerStats)
  })

  it('最多一场在计算；快照和已计算结果重启后复用，不受后来改阵容/属性影响', async () => {
    const dir = makeDir(), job = makeJob(), frozen = structuredClone(job)
    let finish!: (value: MatchJobResult) => void
    const compute = vi.fn(() => new Promise<MatchJobResult>((resolve) => { finish = resolve }))
    const queue = makeQueue(dir, compute)
    queue.enqueue(job)
    job.home.team.players[0].attrs.passing += 100
    const first = queue.pump(job.lockedAt)
    await queue.pump(job.lockedAt)
    expect(compute).toHaveBeenCalledTimes(1)
    expect(queue.entries.get(job.id)!.status).toBe('running')
    finish(computeMatchJob(frozen)); await first
    expect(queue.read(job.id).input).toEqual(JSON.parse(JSON.stringify(frozen)))
    const result = queue.read(job.id).result
    queue.close()
    const never = vi.fn(async () => { throw new Error('已算好的结果不能重算') })
    const restored = makeQueue(dir, never)
    expect(restored.enqueue(job)).toBe(false)
    await restored.pump(job.kickoffAt)
    expect(never).not.toHaveBeenCalled()
    expect(restored.read(job.id).result).toEqual(result)
    expect(restored.entries.get(job.id)!.attempts).toBe(1)
  })

  it('在结果落盘而索引尚未更新时崩溃，重启仍直接恢复结果', async () => {
    const dir = makeDir(), job = makeJob()
    const queue = makeQueue(dir, async (input) => computeMatchJob(input))
    queue.enqueue(job); await queue.pump(job.lockedAt); queue.close()
    expect(fs.readdirSync(dir).filter(name => name.endsWith('.json'))).toEqual([])
    const store = new MatchJobStore(dir)
    try { store.save({ ...store.entries()[0], status: 'running' }) } finally { store.close() }
    const restored = makeQueue(dir)
    expect(restored.ready(job.id)).toBe(true)
    expect(restored.entries.get(job.id)!.attempts).toBe(1)
  })

  it('失败只重试同一份快照和种子，不重新抽取比赛输入', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const dir = makeDir(), job = makeJob()
    const compute = vi.fn(async (input: MatchJob) => {
      if (compute.mock.calls.length === 1) throw new Error('临时失败')
      return computeMatchJob(input)
    })
    const queue = makeQueue(dir, compute)
    queue.enqueue(job); await queue.pump(job.lockedAt)
    expect(queue.entries.get(job.id)!.status).toBe('queued')
    await queue.pump(job.lockedAt + 10_001)
    expect(queue.ready(job.id)).toBe(true)
    expect(compute.mock.calls[1][0]).toEqual(compute.mock.calls[0][0])
  })

  it('仅清早于新赛季的 published 项，半删后重启不重算', () => {
    const dir = makeDir()
    const entry = (n: number, season: number, status: string) => ({ id: 'q-' + String(n).padStart(64, '0'), season, status })
    const rows = [entry(1, 1, 'published'), entry(2, 1, 'ready'), entry(3, 1, 'queued'), entry(4, 2, 'published'), entry(5, 3, 'published'), entry(6, 1, 'pruning')]
    for (const row of rows) {
      fs.writeFileSync(path.join(dir, row.id + '.input.json'), '{}')
      if (!['queued', 'pruning'].includes(row.status)) fs.writeFileSync(path.join(dir, row.id + '.result.json'), '{}')
    }
    fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify(rows))
    const queue = makeQueue(dir)
    expect(queue.entries.has(rows[5].id)).toBe(false)
    queue.prunePublishedBefore(2); queue.prunePublishedBefore(2)
    const restored = makeQueue(dir)
    expect([...restored.entries.keys()]).toEqual(rows.slice(1, 5).map(item => item.id))
    const store = new MatchJobStore(dir)
    try {
      for (const row of [rows[0], rows[5]]) for (const kind of ['input','result'] as const) expect(store.has(row.id, kind)).toBe(false)
      for (const row of rows.slice(1, 5)) expect(store.has(row.id, 'input')).toBe(true)
    } finally { store.close() }
    expect(fs.existsSync(path.join(dir, 'index.json'))).toBe(true) // 保留迁移原件，但重启不二次导入。
  })

  it('索引损坏时明确报错，不静默丢弃锁定快照', () => {
    const dir = makeDir()
    fs.writeFileSync(path.join(dir, 'index.json'), '{invalid')
    expect(() => new MatchQueue(dir)).toThrow()
  })
})
