/** 只读导出 SQLite world_parts 为完整 world.json（运维导出 / 回滚到旧版本前使用）。 */
import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { ACCOUNT_DB_FILE } from '../server/account-store.ts'
import { writeJsonChunkedSync } from '../server/state-sync.ts'
import { unpackWorldParts } from '../server/world-parts.ts'

export function exportWorldJsonFromSqlite(dataDir: string, outputPath = path.join(dataDir, 'world.json')): { parts: number; bytes: number } {
  const dbPath = path.join(dataDir, ACCOUNT_DB_FILE)
  if (!fs.existsSync(dbPath)) {
    throw new Error(`找不到数据库文件：${dbPath}`)
  }
  const db = new DatabaseSync(dbPath, { readOnly: true })
  let rows: Array<{ name: string; data: string; updatedAt: number }>
  try {
    const hasTable = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='world_parts'").get()
    if (!hasTable) throw new Error('accounts.sqlite 尚未包含 world_parts 表')
    rows = db.prepare('SELECT name, data, updated_at FROM world_parts ORDER BY name').all().map((row) => ({
      name: row.name as string,
      data: row.data as string,
      updatedAt: row.updated_at as number,
    }))
  } finally {
    db.close()
  }
  if (!rows.length) throw new Error('world_parts 表为空，无可导出的世界数据')
  const { world } = unpackWorldParts(rows)
  if (!Array.isArray(world.world?.divisions) || world.world.divisions.length === 0) {
    throw new Error('world_parts 缺少有效的 world.divisions，中止导出')
  }
  fs.mkdirSync(path.dirname(path.resolve(outputPath)), { recursive: true })
  writeJsonChunkedSync(outputPath, world)
  const stat = fs.statSync(outputPath)
  return { parts: rows.length, bytes: stat.size }
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  const [dir = 'data', out] = process.argv.slice(2)
  const outputPath = out ?? path.join(dir, 'world.json')
  const { parts, bytes } = exportWorldJsonFromSqlite(dir, outputPath)
  console.log(`已从 ${path.join(dir, ACCOUNT_DB_FILE)} 导出 ${outputPath}（${parts} 个分节，${(bytes / 1024 / 1024).toFixed(2)} MB）`)
}
