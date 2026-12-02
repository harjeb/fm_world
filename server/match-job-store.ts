import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { MatchJob, MatchJobResult } from './match-job.ts'
import type { JobEntry } from './match-queue.ts'

export const QUEUE_DB_FILE = 'jobs.sqlite'
export function checkJobId(id: string): string {
  if (!/^q-[a-f0-9]{64}$/.test(id)) throw new Error('无效比赛任务 ID')
  return id
}

/** 索引与重快照分表；读队列、更新状态不扫描或复制球队和赛果。轨迹仍按块随机读文件。 */
export class MatchJobStore {
  private readonly db: DatabaseSync
  constructor(dir: string) {
    fs.mkdirSync(dir, { recursive: true })
    const file = path.join(dir, QUEUE_DB_FILE)
    this.db = new DatabaseSync(file)
    try {
      fs.chmodSync(file, 0o600)
      this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;
        CREATE TABLE IF NOT EXISTS queue_entries(id TEXT PRIMARY KEY, entry TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS job_payloads(id TEXT NOT NULL, kind TEXT NOT NULL, data TEXT NOT NULL CHECK(json_valid(data)), PRIMARY KEY(id,kind));`)
      const version = this.db.prepare('PRAGMA user_version').get()!.user_version
      if (version === 0) this.importLegacy(dir)
      else if (version !== 1) throw new Error(`未知的比赛任务库版本 ${version}`)
    } catch (error) { this.db.close(); throw error }
  }

  transaction(run: () => void): void {
    this.db.exec('BEGIN IMMEDIATE')
    try { run(); this.db.exec('COMMIT') }
    catch (error) { try { this.db.exec('ROLLBACK') } catch { /* SQLite may already have rolled back */ } throw error }
  }

  private importLegacy(dir: string): void {
    // 不删旧目录；包括旧版在写索引之前崩溃遗留的首份锁阵输入。一次只读一个重快照。
    this.transaction(() => {
      const insert = this.db.prepare('INSERT INTO job_payloads(id,kind,data) VALUES (?,?,?)')
      for (const name of fs.readdirSync(dir)) {
        const match = /^(q-[a-f0-9]{64})\.(input|result)\.json$/u.exec(name)
        if (match) insert.run(match[1], match[2], fs.readFileSync(path.join(dir, name), 'utf8'))
      }
      const index = path.join(dir, 'index.json')
      if (fs.existsSync(index)) {
        const rows = JSON.parse(fs.readFileSync(index, 'utf8')) as JobEntry[]
        if (!Array.isArray(rows)) throw new Error('旧比赛任务索引损坏')
        const add = this.db.prepare('INSERT INTO queue_entries(id,entry) VALUES (?,?)')
        for (const row of rows) {
          checkJobId(row.id)
          if (!['queued','running','ready','published','pruning'].includes(row.status)) throw new Error('旧比赛任务状态无效')
          if (row.status !== 'pruning' && (!this.has(row.id,'input') || (['ready','published'].includes(row.status) && !this.has(row.id,'result')))) throw new Error(`旧比赛任务缺少快照 ${row.id}`)
          add.run(row.id, JSON.stringify(row))
        }
      }
      this.db.exec('PRAGMA user_version=1')
    })
  }

  entries(): JobEntry[] {
    return this.db.prepare('SELECT entry FROM queue_entries ORDER BY rowid').all().map(row => JSON.parse(String(row.entry)) as JobEntry)
  }
  save(entry: JobEntry): void {
    this.db.prepare('INSERT INTO queue_entries(id,entry) VALUES (?,?) ON CONFLICT(id) DO UPDATE SET entry=excluded.entry').run(entry.id, JSON.stringify(entry))
  }
  has(id: string, kind: 'input' | 'result'): boolean {
    return !!this.db.prepare('SELECT 1 FROM job_payloads WHERE id=? AND kind=?').get(id, kind)
  }
  load(id: string, kind: 'input'): MatchJob
  load(id: string, kind: 'result'): MatchJobResult
  load(id: string, kind: 'input' | 'result'): MatchJob | MatchJobResult {
    const row = this.db.prepare('SELECT data FROM job_payloads WHERE id=? AND kind=?').get(id, kind)
    if (!row) throw new Error(`找不到比赛快照 ${id} (${kind})`)
    return JSON.parse(String(row.data))
  }
  put(id: string, kind: 'input' | 'result', value: MatchJob | MatchJobResult): void {
    this.db.prepare('INSERT INTO job_payloads(id,kind,data) VALUES (?,?,?) ON CONFLICT(id,kind) DO UPDATE SET data=excluded.data').run(id, kind, JSON.stringify(value))
  }
  remove(id: string): void {
    this.transaction(() => {
      this.db.prepare('DELETE FROM job_payloads WHERE id=?').run(id)
      this.db.prepare('DELETE FROM queue_entries WHERE id=?').run(id)
    })
  }
  close(): void { this.db.close() }
}
