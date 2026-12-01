import { createHash } from 'node:crypto'
import type { MatchRecord, PlayerMatchStats } from '../src/game/types.ts'

/** 内容寻址、不可变的战报统计。未提交的 JSON 只活到 SQLite 成功提交；失败可重试。 */
export type StatsRef = { hash: string; pending?: string }
const bindings = new WeakMap<MatchRecord, { store: HistoryPlayerStats; ref: StatsRef }>()
export const hasColdStats = (record: MatchRecord): boolean => bindings.has(record)

/** 同一个账号的赛季/生涯/成就会反复读取相同战报；只在一个有界热缓存中保留解码数组。 */
export class HistoryPlayerStats {
  private readonly hot = new Map<string, { rows: PlayerMatchStats[]; bytes: number }>()
  private bytes = 0
  constructor(private readonly readPart: (hash: string) => string, private readonly budget = 2 * 1024 * 1024) {}

  private read(ref: StatsRef): PlayerMatchStats[] {
    const hit = this.hot.get(ref.hash)
    if (hit) {
      this.hot.delete(ref.hash)
      this.hot.set(ref.hash, hit)
      return hit.rows
    }
    const json = ref.pending ?? this.readPart(ref.hash)
    const rows: PlayerMatchStats[] = JSON.parse(json)
    if (!Array.isArray(rows)) throw new Error('逐人统计快照损坏')
    rows.forEach(Object.freeze)
    Object.freeze(rows)
    const bytes = Buffer.byteLength(json)
    if (bytes <= this.budget) {
      while (this.hot.size && (this.bytes + bytes > this.budget || this.hot.size >= 128)) {
        const key = this.hot.keys().next().value!
        this.bytes -= this.hot.get(key)!.bytes
        this.hot.delete(key)
      }
      this.hot.set(ref.hash, { rows, bytes })
      this.bytes += bytes
    }
    return rows
  }

  bind(record: MatchRecord, ref: StatsRef): void {
    bindings.set(record, { store: this, ref })
    // enumerable 保持原有接口/structuredClone 语义。写库时走下面的摘要投影，跳过 getter。
    Object.defineProperty(record, 'playerStats', {
      configurable: true, enumerable: true,
      get: () => this.read(ref),
      set(rows: PlayerMatchStats[]) {
        bindings.delete(this)
        Object.defineProperty(this, 'playerStats', { value: rows, writable: true, enumerable: true, configurable: true })
      },
    })
  }

  ref(record: MatchRecord): StatsRef | undefined {
    const previous = bindings.get(record)
    if (previous?.store === this) return previous.ref
    if (!record.playerStats?.length) return undefined
    const pending = JSON.stringify(record.playerStats)
    const ref = { hash: createHash('sha256').update(pending).digest('hex'), pending }
    this.bind(record, ref)
    return ref
  }
}

/** 不能 {...record, playerStats: []}：展开会先触发 getter，普通保存便会逐场查库。 */
export function summaryWithoutStats(record: MatchRecord): MatchRecord {
  const summary = Object.create(null) as Record<string, unknown>
  for (const key of Object.keys(record) as (keyof MatchRecord)[]) summary[key] = key === 'playerStats' ? [] : record[key]
  return summary as MatchRecord
}
