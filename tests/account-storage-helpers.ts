import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { ACCOUNT_DB_FILE, AccountStore, type Account } from '../server/account-store.ts'
import { diffWorldParts, unpackWorldParts, type SharedWorld } from '../server/world-parts.ts'

/** 用于旧版本游戏迁移的测试夹具；调用前应先 flush 或关闭服务器。 */
export function readStoredAccounts(dataDir: string): { accounts: Account[] } {
  const store = new AccountStore(dataDir)
  try { return { accounts: structuredClone(store.accounts) } } finally { store.close() }
}

export function writeStoredAccounts(dataDir: string, db: { accounts: Account[] }): void {
  const store = new AccountStore(dataDir)
  try { for (const account of db.accounts) store.save(account) } finally { store.close() }
}

/** 读取已落盘的共享世界（优先读 SQLite world_parts，兼容仅含 world.json 的旧目录）。 */
export function readStoredWorld<T = SharedWorld>(dataDir: string): T {
  const dbPath = path.join(dataDir, ACCOUNT_DB_FILE)
  if (fs.existsSync(dbPath)) {
    const db = new DatabaseSync(dbPath, { readOnly: true })
    try {
      const hasTable = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='world_parts'").get()
      if (hasTable) {
        const rows = db.prepare('SELECT name, data, updated_at FROM world_parts ORDER BY name').all().map((row) => ({
          name: row.name as string,
          data: row.data as string,
          updatedAt: row.updated_at as number,
        }))
        if (rows.length > 0) return unpackWorldParts(rows).world as T
      }
    } finally {
      db.close()
    }
  }
  return JSON.parse(fs.readFileSync(path.join(dataDir, 'world.json'), 'utf8')) as T
}

/** 仅读取 world 分节（跳过球队与默契反序列化，用于队列轮询等热路径测试）。 */
export function readStoredWorldState(dataDir: string): SharedWorld['world'] {
  const dbPath = path.join(dataDir, ACCOUNT_DB_FILE)
  if (fs.existsSync(dbPath)) {
    const db = new DatabaseSync(dbPath, { readOnly: true })
    try {
      const hasTable = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='world_parts'").get()
      if (hasTable) {
        const row = db.prepare("SELECT data FROM world_parts WHERE name = 'world'").get() as { data?: string } | undefined
        if (row?.data) {
          const world = JSON.parse(row.data) as SharedWorld['world']
          const hist = db.prepare("SELECT data FROM world_parts WHERE name = 'world:seasonCupHistory'").get() as { data?: string } | undefined
          if (hist?.data) world.seasonCupHistory = JSON.parse(hist.data)
          return world
        }
      }
    } finally {
      db.close()
    }
  }
  return (JSON.parse(fs.readFileSync(path.join(dataDir, 'world.json'), 'utf8')) as { world: SharedWorld['world'] }).world
}

/** 将修改后的共享世界写入已停服目录的 SQLite world_parts（供迁移与故障恢复测试使用）。 */
export function writeStoredWorld(dataDir: string, world: Record<string, unknown>): void {
  const store = new AccountStore(dataDir)
  try {
    const existingRows = store.loadWorldParts()
    const existingHashes = existingRows.length ? unpackWorldParts(existingRows).hashes : new Map<string, string>()
    const diff = diffWorldParts(world as Partial<SharedWorld>, existingHashes, { fullScan: true, includeChemistry: true }, Date.now())
    store.writeWorldPartsSync(diff.upserts, diff.deletes)
  } finally {
    store.close()
  }
}
