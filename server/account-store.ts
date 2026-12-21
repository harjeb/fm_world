import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Worker } from 'node:worker_threads'
import type { GameState, MatchRecord } from '../src/game/types.ts'
import { CHAT_HISTORY_LIMIT, isValidChatMessage, type ChatMessage } from '../src/game/chat.ts'
import { isOfficialPlayerStatRecord } from '../src/game/player-stats.ts'
import {
  accumulatePerformanceMatch,
  emptyPerformanceTotals,
  mergePerformanceTotals,
  playerStatsSourceId,
  type PerformanceTotals,
  type PlayerCareerResponse,
} from '../src/game/player-performance.ts'
import {
  extractAccountColdData,
  packAccountGame,
  unpackAccountGame,
  type AccountPart,
  type MatchDetailWrite,
  type SeasonFixturesWrite,
  type UnpackAccountMeta,
} from './account-parts.ts'
import { prepareAccountParts, prepareColdDataWriters, prepareWorldPartsWriter } from './account-parts-sql.mjs'
import type { WorldPartRow } from './world-parts.ts'
import { HistoryPlayerStats, type StatsRef } from './history-player-stats.ts'

function releaseCommittedStats(refs: StatsRef[]): void { for (const ref of refs) delete ref.pending }

export type SuperAiMemoryKind = 'chat' | 'transfer_talk' | 'transfer_action' | 'match' | 'note'

export type SuperAiMemoryRecord = {
  id: number
  clubId: string
  counterpartAccountId: string
  counterpartClubId: string
  counterpartName: string
  kind: SuperAiMemoryKind
  seasonIndex: number
  round: number
  summary: string
  data?: Record<string, unknown>
  importance: number
  createdAt: number
}

export type SuperAiMemoryInput = {
  clubId: string
  counterpartAccountId?: string
  counterpartClubId?: string
  counterpartName?: string
  kind: SuperAiMemoryKind
  seasonIndex: number
  round?: number
  summary: string
  data?: Record<string, unknown>
  importance?: number
  createdAt: number
  dedupeKey?: string
}

export type SuperAiThreadRole = 'user' | 'assistant'

export type SuperAiThreadMessage = {
  id: number
  clubId: string
  role: SuperAiThreadRole
  content: string
  estTokens: number
  seasonIndex: number
  createdAt: number
}

export type SuperAiThreadTurnInput = {
  userContent: string
  assistantContent: string
  userTokens: number
  assistantTokens: number
  seasonIndex: number
  createdAt: number
}

export type Account = {
  id: string
  username: string
  salt: string
  passwordHash: string
  agentToken?: string
  game: GameState
  revision: number
  lastUserRevision?: number
  /** 与账号原子保存，重启不重复发钱 / 记战报。 */
  appliedMatchIds?: string[]
  /** 最近一次 AI 报价的“赛季:轮次”。 */
  offerKey?: string
  lastOnlineAt?: number
  lastOnlineSeason?: number
  aiTakeoverKey?: string
  /** 永久保留标记（在全服聊天发过言或列入保留名单后自动绑定到账号 ID，改名不失效）。 */
  protected?: boolean
  createdAt: number
  updatedAt: number
}

/** 无登录凭据的俱乐部托管席。它走原球队的比赛/经营路径，但不是玩家账号。 */
export const vacantSeatId = (clubId: string) => `club:${clubId}`
export const isVacantSeat = (id: string | undefined) => id?.startsWith('club:') === true

export const ACCOUNT_DB_FILE = 'accounts.sqlite'
/** Keep serialization/worker copies bounded when a recovery tick dirties every large save. */
export const ACCOUNT_WRITE_BATCH_SIZE = 2
const ACCOUNT_SQL = `INSERT INTO accounts
  (id, username, username_key, salt, password_hash, agent_token, game_json, revision,
   last_user_revision, applied_match_ids, offer_key, last_online_at, ai_takeover_key, created_at, updated_at, last_online_season, protected)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(id) DO UPDATE SET
    username=excluded.username, username_key=excluded.username_key, salt=excluded.salt,
    password_hash=excluded.password_hash, agent_token=excluded.agent_token,
    game_json=excluded.game_json, revision=excluded.revision,
    last_user_revision=excluded.last_user_revision, applied_match_ids=excluded.applied_match_ids,
    offer_key=excluded.offer_key, last_online_at=excluded.last_online_at, ai_takeover_key=excluded.ai_takeover_key,
    created_at=excluded.created_at, updated_at=excluded.updated_at, last_online_season=excluded.last_online_season,
    protected=excluded.protected`
const SESSION_SQL = 'INSERT INTO sessions (token, account_id) VALUES (?, ?) ON CONFLICT(token) DO UPDATE SET account_id=excluded.account_id'
const DELETE_SESSION_SQL = 'DELETE FROM sessions WHERE token = ?'
type ClubHandover = { club_id: string; holder: string; initial_name: string }
type Values = Array<string | number | null>
type AccountWrite = {
  id: string
  values: Values
  parts: AccountPart[]
  matchDetails: MatchDetailWrite[]
  prunedMatchIds: string[]
  seasonFixtures: SeasonFixturesWrite[]
}
type Batch = {
  id: number
  accounts: Account[]
  sessions: Map<string, string | null>
  matchDetails: Map<string, Map<string, string>>
  prunedMatchIds: Map<string, Set<string>>
  seasonFixtures: Map<string, Map<number, string>>
  status: Int32Array
  done: Promise<void>
  complete: () => void
  error?: string
  worldOnly?: boolean
  onSettled?: (ok: boolean) => void
}

function accountValues(account: Account, gameJson: string): Values {
  return [account.id, account.username, account.username.toLowerCase(), account.salt, account.passwordHash,
    account.agentToken ?? null, gameJson, account.revision,
    account.lastUserRevision ?? null, account.appliedMatchIds ? JSON.stringify(account.appliedMatchIds) : null,
    account.offerKey ?? null, account.lastOnlineAt ?? null, account.aiTakeoverKey ?? null, account.createdAt, account.updatedAt, account.lastOnlineSeason ?? null,
    account.protected ? 1 : null]
}

function transaction(db: DatabaseSync, run: () => void): void {
  db.exec('BEGIN IMMEDIATE')
  try {
    run()
    db.exec('COMMIT')
  } catch (error) {
    try { db.exec('ROLLBACK') } catch { /* SQLite may auto-rollback on FULL/IOERR */ }
    throw error
  }
}

/**
 * 账号仍在内存中参与游戏逻辑；落盘只处理显式标脏的账号，不扫描 / 重写其他账号。
 * 战报重明细（解说/关键事件/技能统计）与历年旧赛程拆至 SQLite 冷表按需读取；
 * 共享只读世界/球队部件按内容哈希在内存中共享同一副本，避免多账号重复驻留。
 */
export class AccountStore {
  readonly accounts: Account[]
  readonly sessions: Record<string, string>
  private readonly db: DatabaseSync
  private readonly historyStats: HistoryPlayerStats
  private readonly filename: string
  private readonly retired = new WeakSet<Account>()
  private readonly dirty = new Map<string, Account>()
  private readonly dirtySessions = new Map<string, string | null>()
  private readonly pendingMatchDetails = new Map<string, Map<string, string>>()
  private readonly pendingPrunedMatchIds = new Map<string, Set<string>>()
  private readonly pendingSeasonFixtures = new Map<string, Map<number, string>>()
  private readonly priorityFlushCounts = new Map<string, number>()
  private readonly committedPartHashes = new Map<string, Map<string, string>>()
  private timer: ReturnType<typeof setTimeout> | null = null
  private worker: Worker | null = null
  private inFlight: Batch | null = null
  private nextBatchId = 0
  private closed = false

  constructor(dataDir: string, private readonly saveDelayMs = 1000, private readonly compactWrites = true) {
    fs.mkdirSync(dataDir, { recursive: true })
    this.filename = path.join(dataDir, ACCOUNT_DB_FILE)
    this.db = new DatabaseSync(this.filename)
    try {
      fs.chmodSync(this.filename, 0o600)
      this.db.exec(`PRAGMA busy_timeout=5000;
        PRAGMA journal_mode=WAL;
        PRAGMA synchronous=FULL;
        PRAGMA foreign_keys=ON;
        CREATE TABLE IF NOT EXISTS metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS chat_messages (seq INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, message TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS accounts (
          id TEXT PRIMARY KEY,
          username TEXT NOT NULL,
          username_key TEXT NOT NULL UNIQUE,
          salt TEXT NOT NULL,
          password_hash TEXT NOT NULL,
          agent_token TEXT UNIQUE,
          game_json TEXT NOT NULL,
          revision INTEGER NOT NULL,
          last_user_revision INTEGER,
          applied_match_ids TEXT,
          offer_key TEXT,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS sessions (
          token TEXT PRIMARY KEY,
          account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS sessions_account ON sessions(account_id);
        CREATE TABLE IF NOT EXISTS club_handovers (
          club_id TEXT PRIMARY KEY, holder TEXT UNIQUE NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
          initial_name TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS account_game_parts (hash TEXT PRIMARY KEY, json TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS account_game_refs (
          account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
          slot TEXT NOT NULL,
          hash TEXT NOT NULL REFERENCES account_game_parts(hash),
          PRIMARY KEY (account_id, slot)
        );
        CREATE INDEX IF NOT EXISTS account_game_refs_hash ON account_game_refs(hash);
        CREATE TABLE IF NOT EXISTS match_record_details (
          account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
          match_id TEXT NOT NULL,
          detail_json TEXT NOT NULL,
          PRIMARY KEY (account_id, match_id)
        );
        CREATE TABLE IF NOT EXISTS season_history_fixtures (
          account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
          season_index INTEGER NOT NULL,
          fixtures_json TEXT NOT NULL,
          PRIMARY KEY (account_id, season_index)
        );
        CREATE TABLE IF NOT EXISTS world_parts (
          name TEXT PRIMARY KEY,
          data TEXT NOT NULL,
          updated_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS registration_history (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          ip TEXT NOT NULL,
          account_id TEXT NOT NULL,
          created_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS registration_history_ip ON registration_history(ip, created_at);
        CREATE INDEX IF NOT EXISTS registration_history_created ON registration_history(created_at);
        CREATE TABLE IF NOT EXISTS poll_votes (
          poll_id TEXT NOT NULL,
          account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
          club_name TEXT NOT NULL DEFAULT '',
          option_id TEXT NOT NULL,
          comment TEXT NOT NULL DEFAULT '',
          voted_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          PRIMARY KEY (poll_id, account_id)
        );
        CREATE TABLE IF NOT EXISTS player_career_matches (
          match_id TEXT PRIMARY KEY,
          season_index INTEGER NOT NULL,
          competition TEXT NOT NULL,
          recorded_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS player_career_stats (
          player_id TEXT NOT NULL,
          season_index INTEGER NOT NULL,
          competition TEXT NOT NULL,
          stats_json TEXT NOT NULL CHECK(json_valid(stats_json)),
          PRIMARY KEY (player_id, season_index, competition)
        );
        CREATE INDEX IF NOT EXISTS idx_player_career_stats_player ON player_career_stats(player_id);
        CREATE TABLE IF NOT EXISTS super_ai_memories (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          club_id TEXT NOT NULL,
          counterpart_account_id TEXT NOT NULL DEFAULT '',
          counterpart_club_id TEXT NOT NULL DEFAULT '',
          counterpart_name TEXT NOT NULL DEFAULT '',
          kind TEXT NOT NULL,
          season_index INTEGER NOT NULL,
          round INTEGER NOT NULL DEFAULT 0,
          summary TEXT NOT NULL,
          data_json TEXT,
          importance INTEGER NOT NULL DEFAULT 1,
          dedupe_key TEXT,
          created_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_super_ai_memories_club ON super_ai_memories(club_id, created_at DESC, id DESC);
        CREATE INDEX IF NOT EXISTS idx_super_ai_memories_pair ON super_ai_memories(club_id, counterpart_account_id, created_at DESC, id DESC);
        CREATE UNIQUE INDEX IF NOT EXISTS idx_super_ai_memories_dedupe ON super_ai_memories(club_id, dedupe_key) WHERE dedupe_key IS NOT NULL;
        CREATE TABLE IF NOT EXISTS super_ai_thread_messages (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          club_id TEXT NOT NULL,
          role TEXT NOT NULL,
          content TEXT NOT NULL,
          est_tokens INTEGER NOT NULL DEFAULT 0,
          season_index INTEGER NOT NULL DEFAULT 1,
          created_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_super_ai_thread_club ON super_ai_thread_messages(club_id, id ASC);`)
      const columns = new Set(this.db.prepare('PRAGMA table_info(accounts)').all().map((row) => row.name as string))
      if (!columns.has('last_online_at')) this.db.exec('ALTER TABLE accounts ADD COLUMN last_online_at INTEGER')
      if (!columns.has('ai_takeover_key')) this.db.exec('ALTER TABLE accounts ADD COLUMN ai_takeover_key TEXT')
      if (!columns.has('last_online_season')) this.db.exec('ALTER TABLE accounts ADD COLUMN last_online_season INTEGER')
      if (!columns.has('protected')) this.db.exec('ALTER TABLE accounts ADD COLUMN protected INTEGER')
      this.migrateLegacy(dataDir)

      const accountIds = this.db.prepare('SELECT id FROM accounts ORDER BY rowid').all().map((row) => row.id as string)
      const loadAccount = this.db.prepare('SELECT * FROM accounts WHERE id = ?')
      const loadStats = this.db.prepare('SELECT json FROM account_game_parts WHERE hash = ?')
      this.historyStats = new HistoryPlayerStats(hash => {
        const row = loadStats.get(hash)
        if (typeof row?.json !== 'string') throw new Error('逐人统计快照缺失，请检查 SQLite 备份')
        return row.json
      })
      // 冷统计只读引用；不能在 SQL 的结果集中把全部统计正文先读出来再丢弃。
      const loadParts = this.db.prepare(`SELECT refs.slot, parts.hash, CASE WHEN ? AND refs.slot GLOB 'stats/*' THEN '' ELSE parts.json END AS json FROM account_game_refs refs
        JOIN account_game_parts parts ON refs.hash = parts.hash WHERE refs.account_id = ? ORDER BY refs.slot`)
      const loadMatchDetail = this.db.prepare('SELECT detail_json FROM match_record_details WHERE account_id = ? AND match_id = ?')
      const listMatchDetailIds = this.db.prepare('SELECT match_id FROM match_record_details WHERE account_id = ?')
      const saveAccountStmt = this.db.prepare(ACCOUNT_SQL)
      const saveParts = prepareAccountParts(this.db)
      const saveColdData = prepareColdDataWriters(this.db)

      // 共享只读部件（杯赛池、AI 球队、储备球星、其他赛区、赛季杯赛快照）按内容哈希复用同一只读实例，避免多账号内存倍增。
      const sharedPartPool = new Map<string, unknown>()
      this.accounts = []
      for (const accountId of accountIds) {
        const row = loadAccount.get(accountId) as Record<string, unknown> | undefined
        if (!row) continue
        const loadedSlots = new Map<string, string>()
        const partRows = (function* (rows: Iterable<{ slot: string; hash: string; json: string }>) {
          for (const part of rows) {
            loadedSlots.set(part.slot, part.hash)
            yield part
          }
        })(loadParts.iterate(this.compactWrites ? 1 : 0, accountId) as Iterable<{ slot: string; hash: string; json: string }>)
        const meta: UnpackAccountMeta = { hasUnsplitWorldParts: false }
        const game = unpackAccountGame(
          row.game_json as string,
          partRows,
          sharedPartPool,
          meta,
          this.compactWrites ? this.historyStats : undefined,
        )
        if (loadedSlots.size > 0) this.committedPartHashes.set(accountId, loadedSlots)
        const account: Account = {
          id: row.id as string,
          username: row.username as string,
          salt: row.salt as string,
          passwordHash: row.password_hash as string,
          ...(row.agent_token !== null ? { agentToken: row.agent_token as string } : {}),
          game,
          revision: row.revision as number,
          ...(row.last_user_revision !== null ? { lastUserRevision: row.last_user_revision as number } : {}),
          ...(row.applied_match_ids !== null ? { appliedMatchIds: JSON.parse(row.applied_match_ids as string) as string[] } : {}),
          ...(row.offer_key !== null ? { offerKey: row.offer_key as string } : {}),
          ...(row.last_online_at !== null ? { lastOnlineAt: row.last_online_at as number } : {}),
          ...(row.last_online_season !== null ? { lastOnlineSeason: row.last_online_season as number } : {}),
          ...(row.ai_takeover_key !== null ? { aiTakeoverKey: row.ai_takeover_key as string } : {}),
          ...(row.protected ? { protected: true } : {}),
          createdAt: row.created_at as number,
          updatedAt: row.updated_at as number,
        }
        // 逐账号就地裁减超期/超量历史战报并拆离战报重明细（含冗余 playerStats）与历年赛程，同步清理冷表孤儿行。
        if (this.compactWrites && game.shared) {
          const extracted = extractAccountColdData(game, (matchId) => {
            const detailRow = loadMatchDetail.get(account.id, matchId) as { detail_json?: string } | undefined
            return typeof detailRow?.detail_json === 'string' ? detailRow.detail_json : null
          })
          const retainedIds = new Set<string>()
          for (const rec of game.matchHistory ?? []) if (rec?.id) retainedIds.add(rec.id)
          for (const rec of game.challengeHistory ?? []) if (rec?.id) retainedIds.add(rec.id)
          const prunedSet = new Set(extracted.prunedMatchIds)
          for (const detailRow of listMatchDetailIds.iterate(account.id)) {
            const matchId = detailRow.match_id as string
            if (!retainedIds.has(matchId)) prunedSet.add(matchId)
          }
          const prunedIds = [...prunedSet]
          const needRewriteAccount = extracted.mutated || meta.hasUnsplitWorldParts || meta.hasInlineHistoryStats
          if (needRewriteAccount || prunedIds.length > 0) {
            const committing: StatsRef[] = []
            const packed = needRewriteAccount
              ? packAccountGame(game, true, this.historyStats, committing, this.committedPartHashes.get(account.id))
              : null
            // 顺手把刚拆出的 seasonCups / seasonCupHistory 纳入共享冻结池，确保本次启动立刻生效。
            if (packed && meta.hasUnsplitWorldParts && game.world) {
              for (const part of packed.parts) {
                if (part.slot === 'season-cups') {
                  const key = `season-cups:${part.hash}`
                  let shared = sharedPartPool.get(key)
                  if (!shared) {
                    shared = Object.freeze(game.world.seasonCups!)
                    sharedPartPool.set(key, shared)
                  }
                  game.world.seasonCups = shared as typeof game.world.seasonCups
                } else if (part.slot === 'season-cup-history') {
                  const key = `season-cup-history:${part.hash}`
                  let shared = sharedPartPool.get(key)
                  if (!shared) {
                    shared = Object.freeze(game.world.seasonCupHistory!)
                    sharedPartPool.set(key, shared)
                  }
                  game.world.seasonCupHistory = shared as typeof game.world.seasonCupHistory
                }
              }
            }
            transaction(this.db, () => {
              if (packed) {
                saveAccountStmt.run(...accountValues(account, packed.json))
                saveParts(account.id, packed.parts)
              }
              saveColdData(account.id, extracted.matchDetails, extracted.seasonFixtures, prunedIds)
            })
            if (packed) this.setCommittedPartHashes(account.id, packed.parts.map(p => [p.slot, p.hash] as const))
            releaseCommittedStats(committing)
          }
        }
        this.accounts.push(account)
      }
      this.sessions = Object.fromEntries(this.db.prepare('SELECT token, account_id FROM sessions').all()
        .map((row) => [row.token as string, row.account_id as string]))
    } catch (error) {
      this.db.close()
      throw error
    }
  }

  /** 旧聊天文件只导入一次；保留原件用于离线核对，后续以 SQLite 为准。 */
  loadChat(dataDir: string): ChatMessage[] {
    if (!this.db.prepare("SELECT 1 FROM metadata WHERE key='chat-imported'").get()) {
      const file = path.join(dataDir, 'chat.json')
      if (fs.existsSync(file)) {
        const legacy: unknown = JSON.parse(fs.readFileSync(file, 'utf8'))
        if (!Array.isArray(legacy)) throw new Error('chat.json 不是聊天记录数组')
        transaction(this.db, () => {
          const insert = this.db.prepare('INSERT INTO chat_messages(id,message) VALUES (?,?)')
          for (const msg of legacy.filter(isValidChatMessage).slice(-CHAT_HISTORY_LIMIT)) insert.run(msg.id, JSON.stringify(msg))
          this.db.exec("INSERT INTO metadata VALUES ('chat-imported','1')")
        })
      }
    }
    return this.db.prepare('SELECT message FROM chat_messages ORDER BY seq').all().map(row => JSON.parse(String(row.message)) as ChatMessage)
  }

  appendChat(msg: ChatMessage): void {
    transaction(this.db, () => {
      this.db.prepare('INSERT INTO chat_messages(id,message) VALUES (?,?)').run(msg.id, JSON.stringify(msg))
      this.db.prepare('DELETE FROM chat_messages WHERE seq <= (SELECT seq FROM chat_messages ORDER BY seq DESC LIMIT 1 OFFSET ?)').run(CHAT_HISTORY_LIMIT)
      this.db.exec("INSERT OR IGNORE INTO metadata VALUES ('chat-imported','1')")
    })
  }

  updateChat(messages: ChatMessage[]): void {
    transaction(this.db, () => {
      const update = this.db.prepare('UPDATE chat_messages SET message=? WHERE id=?')
      for (const msg of messages) update.run(JSON.stringify(msg), msg.id)
    })
  }

  private migrateLegacy(dataDir: string): void {
    if (this.db.prepare("SELECT value FROM metadata WHERE key='legacy-json-imported'").get()) return
    // 损坏 / 无权限的旧存档必须让启动失败，不能静默当成空数据库。
    const accountPath = path.join(dataDir, 'accounts.json')
    const sessionPath = path.join(dataDir, 'sessions.json')
    const legacy = fs.existsSync(accountPath)
      ? JSON.parse(fs.readFileSync(accountPath, 'utf8')) as { accounts: Account[] }
      : { accounts: [] }
    if (!Array.isArray(legacy.accounts)) throw new Error('accounts.json 缺少 accounts 数组，无法迁移')
    const sessions: unknown = fs.existsSync(sessionPath) ? JSON.parse(fs.readFileSync(sessionPath, 'utf8')) : {}
    if (!sessions || typeof sessions !== 'object' || Array.isArray(sessions)) throw new Error('sessions.json 格式错误，无法迁移')
    transaction(this.db, () => {
      const insert = this.db.prepare(ACCOUNT_SQL)
      for (const account of legacy.accounts) {
        if (!account || typeof account.id !== 'string' || !account.id
          || typeof account.username !== 'string' || !account.username
          || typeof account.salt !== 'string' || !account.salt
          || typeof account.passwordHash !== 'string'
          || !account.game || typeof account.game !== 'object' || Array.isArray(account.game)
          || !Number.isInteger(account.revision) || !Number.isFinite(account.createdAt) || !Number.isFinite(account.updatedAt)) {
          throw new Error('accounts.json 含无效账号，无法迁移')
        }
        insert.run(...accountValues(account, JSON.stringify(account.game)))
      }
      const ids = new Set(legacy.accounts.map((account) => account.id))
      const insertSession = this.db.prepare(SESSION_SQL)
      for (const [token, id] of Object.entries(sessions)) {
        if (typeof id !== 'string') throw new Error('sessions.json 含无效会话，无法迁移')
        if (ids.has(id)) insertSession.run(token, id)
      }
      // 即使全新安装也写标记：以后不能因为遗留 JSON 的存在而覆盖 SQLite。
      this.db.prepare("INSERT INTO metadata (key, value) VALUES ('legacy-json-imported', '1')").run()
    })
  }

  private stageColdData(account: Account): void {
    if (!this.compactWrites || !account.game?.shared) return
    const extracted = extractAccountColdData(account.game, (matchId) => this.getMatchDetail(account.id, matchId))
    if (extracted.prunedMatchIds.length) {
      let pruned = this.pendingPrunedMatchIds.get(account.id)
      if (!pruned) { pruned = new Set(); this.pendingPrunedMatchIds.set(account.id, pruned) }
      const pendingDetails = this.pendingMatchDetails.get(account.id)
      for (const matchId of extracted.prunedMatchIds) {
        pruned.add(matchId)
        pendingDetails?.delete(matchId)
      }
      if (pendingDetails && pendingDetails.size === 0) this.pendingMatchDetails.delete(account.id)
    }
    if (extracted.matchDetails.length) {
      let bucket = this.pendingMatchDetails.get(account.id)
      if (!bucket) { bucket = new Map(); this.pendingMatchDetails.set(account.id, bucket) }
      const pruned = this.pendingPrunedMatchIds.get(account.id)
      for (const { matchId, detailJson } of extracted.matchDetails) {
        bucket.set(matchId, detailJson)
        pruned?.delete(matchId)
      }
      if (pruned && pruned.size === 0) this.pendingPrunedMatchIds.delete(account.id)
    }
    if (extracted.seasonFixtures.length) {
      let bucket = this.pendingSeasonFixtures.get(account.id)
      if (!bucket) { bucket = new Map(); this.pendingSeasonFixtures.set(account.id, bucket) }
      for (const { seasonIndex, fixturesJson } of extracted.seasonFixtures) bucket.set(seasonIndex, fixturesJson)
    }
  }

  private setCommittedPartHashes(accountId: string, entries: Iterable<readonly [string, string]>): void {
    const map = new Map<string, string>()
    for (const [slot, hash] of entries) map.set(slot, hash)
    if (map.size > 0) this.committedPartHashes.set(accountId, map)
    else this.committedPartHashes.delete(accountId)
  }

  private prepareWrite(account: Account, committing: StatsRef[]): AccountWrite {
    this.stageColdData(account)
    const { json, parts } = packAccountGame(
      account.game,
      this.compactWrites,
      this.historyStats,
      committing,
      this.committedPartHashes.get(account.id),
    )
    const matchMap = this.pendingMatchDetails.get(account.id)
    const seasonMap = this.pendingSeasonFixtures.get(account.id)
    const prunedSet = this.pendingPrunedMatchIds.get(account.id)
    const matchDetails: MatchDetailWrite[] = matchMap
      ? Array.from(matchMap, ([matchId, detailJson]) => ({ matchId, detailJson }))
      : []
    const seasonFixtures: SeasonFixturesWrite[] = seasonMap
      ? Array.from(seasonMap, ([seasonIndex, fixturesJson]) => ({ seasonIndex, fixturesJson }))
      : []
    const prunedMatchIds = prunedSet ? [...prunedSet] : []
    return { id: account.id, values: accountValues(account, json), parts, matchDetails, prunedMatchIds, seasonFixtures }
  }

  /** 按需读取单场战报详情 JSON（优先读未落盘缓冲，再查 SQLite，保证写后立即可读、裁减后不可读）。 */
  getMatchDetail(accountId: string, matchId: string): string | null {
    const pending = this.pendingMatchDetails.get(accountId)?.get(matchId)
    if (pending !== undefined) return pending
    if (this.pendingPrunedMatchIds.get(accountId)?.has(matchId)) return null
    const inFlight = this.inFlight?.matchDetails.get(accountId)?.get(matchId)
    if (inFlight !== undefined) return inFlight
    if (this.inFlight?.prunedMatchIds.get(accountId)?.has(matchId)) return null
    if (this.closed) return null
    const row = this.db.prepare('SELECT detail_json FROM match_record_details WHERE account_id = ? AND match_id = ?').get(accountId, matchId) as { detail_json?: string } | undefined
    return typeof row?.detail_json === 'string' ? row.detail_json : null
  }

  /** 仅用于兼容非精简旧接口的全量战报回填。 */
  getAllMatchDetails(accountId: string): Map<string, string> {
    const out = new Map<string, string>()
    if (!this.closed) {
      for (const row of this.db.prepare('SELECT match_id, detail_json FROM match_record_details WHERE account_id = ?').iterate(accountId)) {
        out.set(row.match_id as string, row.detail_json as string)
      }
    }
    const inFlightPruned = this.inFlight?.prunedMatchIds.get(accountId)
    if (inFlightPruned) for (const matchId of inFlightPruned) out.delete(matchId)
    const inFlight = this.inFlight?.matchDetails.get(accountId)
    if (inFlight) for (const [matchId, detailJson] of inFlight) out.set(matchId, detailJson)
    const pendingPruned = this.pendingPrunedMatchIds.get(accountId)
    if (pendingPruned) for (const matchId of pendingPruned) out.delete(matchId)
    const pending = this.pendingMatchDetails.get(accountId)
    if (pending) for (const [matchId, detailJson] of pending) out.set(matchId, detailJson)
    return out
  }

  /** 按需读取某往季完整赛程 JSON。 */
  getSeasonHistoryFixtures(accountId: string, seasonIndex: number): string | null {
    const pending = this.pendingSeasonFixtures.get(accountId)?.get(seasonIndex)
    if (pending !== undefined) return pending
    const inFlight = this.inFlight?.seasonFixtures.get(accountId)?.get(seasonIndex)
    if (inFlight !== undefined) return inFlight
    if (this.closed) return null
    const row = this.db.prepare('SELECT fixtures_json FROM season_history_fixtures WHERE account_id = ? AND season_index = ?').get(accountId, seasonIndex) as { fixtures_json?: string } | undefined
    return typeof row?.fixtures_json === 'string' ? row.fixtures_json : null
  }

  /** 仅用于兼容非精简旧接口的历年赛程回填。 */
  getAllSeasonHistoryFixtures(accountId: string): Map<number, string> {
    const out = new Map<number, string>()
    if (!this.closed) {
      for (const row of this.db.prepare('SELECT season_index, fixtures_json FROM season_history_fixtures WHERE account_id = ?').iterate(accountId)) {
        out.set(row.season_index as number, row.fixtures_json as string)
      }
    }
    const inFlight = this.inFlight?.seasonFixtures.get(accountId)
    if (inFlight) for (const [seasonIndex, fixturesJson] of inFlight) out.set(seasonIndex, fixturesJson)
    const pending = this.pendingSeasonFixtures.get(accountId)
    if (pending) for (const [seasonIndex, fixturesJson] of pending) out.set(seasonIndex, fixturesJson)
    return out
  }

  save(account: Account): void {
    this.assertOpen()
    if (this.retired.has(account)) return
    this.stageColdData(account)
    this.dirty.set(account.id, account)
    this.schedule()
  }

  setSession(token: string, accountId: string | null): void {
    this.assertOpen()
    this.dirtySessions.set(token, accountId)
    this.schedule()
  }

  loadRegistrationHistory(): Array<{ ip: string; accountId: string; createdAt: number }> {
    if (this.closed) return []
    const rows = this.db
      .prepare('SELECT ip, account_id, created_at FROM registration_history ORDER BY created_at ASC, id ASC')
      .all() as Array<{ ip: string; account_id: string; created_at: number }>
    return rows.map((row) => ({ ip: row.ip, accountId: row.account_id, createdAt: row.created_at }))
  }

  recordRegistration(ip: string, accountId: string, createdAt: number): void {
    this.assertOpen()
    this.db
      .prepare('INSERT INTO registration_history (ip, account_id, created_at) VALUES (?, ?, ?)')
      .run(ip, accountId, createdAt)
  }

  /** 读取或首次锁定全服投票窗口；重启后保留首次开投时刻与截止时间，绝不重置 48 小时倒计时。 */
  ensurePollWindow(pollId: string, now: number, durationMs: number): { startsAt: number; closesAt: number } {
    this.assertOpen()
    const key = `poll:${pollId}`
    const row = this.db.prepare('SELECT value FROM metadata WHERE key = ?').get(key) as { value?: string } | undefined
    if (typeof row?.value === 'string') {
      try {
        const parsed = JSON.parse(row.value) as { startsAt?: unknown; closesAt?: unknown }
        if (
          typeof parsed.startsAt === 'number' && Number.isFinite(parsed.startsAt)
          && typeof parsed.closesAt === 'number' && Number.isFinite(parsed.closesAt)
        ) {
          return { startsAt: parsed.startsAt, closesAt: parsed.closesAt }
        }
      } catch {
        // 元数据损坏时按当前时刻重新建立有效窗口。
      }
    }
    const window = { startsAt: now, closesAt: now + durationMs }
    this.db
      .prepare('INSERT INTO metadata (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run(key, JSON.stringify(window))
    return window
  }

  loadPollVotes(pollId: string): Array<{
    accountId: string
    clubName: string
    optionId: string
    comment: string
    votedAt: number
    updatedAt: number
  }> {
    if (this.closed) return []
    const rows = this.db
      .prepare('SELECT account_id, club_name, option_id, comment, voted_at, updated_at FROM poll_votes WHERE poll_id = ? ORDER BY updated_at DESC')
      .all(pollId) as Array<{
        account_id: string
        club_name: string
        option_id: string
        comment: string
        voted_at: number
        updated_at: number
      }>
    return rows.map((row) => ({
      accountId: row.account_id,
      clubName: row.club_name,
      optionId: row.option_id,
      comment: row.comment,
      votedAt: row.voted_at,
      updatedAt: row.updated_at,
    }))
  }

  upsertPollVote(
    pollId: string,
    accountId: string,
    clubName: string,
    optionId: string,
    comment: string,
    at: number,
  ): { votedAt: number; updatedAt: number } {
    this.assertOpen()
    this.db.prepare(`
      INSERT INTO poll_votes (poll_id, account_id, club_name, option_id, comment, voted_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(poll_id, account_id) DO UPDATE SET
        club_name = excluded.club_name,
        option_id = excluded.option_id,
        comment = excluded.comment,
        updated_at = excluded.updated_at
    `).run(pollId, accountId, clubName, optionId, comment, at, at)
    const row = this.db
      .prepare('SELECT voted_at, updated_at FROM poll_votes WHERE poll_id = ? AND account_id = ?')
      .get(pollId, accountId) as { voted_at: number; updated_at: number }
    return { votedAt: row.voted_at, updatedAt: row.updated_at }
  }

  hasMetadataFlag(key: string): boolean {
    if (this.closed) return false
    return !!this.db.prepare('SELECT 1 FROM metadata WHERE key = ?').get(key)
  }

  /** 写入一条超级AI 持久化记忆（支持 dedupeKey 幂等去重，并按重要度/时间限制单队总条数）。 */
  addSuperAiMemory(entry: SuperAiMemoryInput, maxPerClub = 200): number | null {
    if (this.closed) return null
    const clubId = entry.clubId.trim()
    const summary = entry.summary.trim()
    if (!clubId || !summary) return null
    const importance = Math.max(1, Math.min(3, Math.round(entry.importance ?? 1)))
    const round = Math.max(0, Math.floor(entry.round ?? 0))
    const seasonIndex = Math.max(1, Math.floor(entry.seasonIndex))
    const dataJson = entry.data ? JSON.stringify(entry.data) : null
    const dedupeKey = entry.dedupeKey?.trim() || null
    const sql = dedupeKey
      ? `INSERT OR IGNORE INTO super_ai_memories
          (club_id, counterpart_account_id, counterpart_club_id, counterpart_name, kind, season_index, round, summary, data_json, importance, dedupe_key, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      : `INSERT INTO super_ai_memories
          (club_id, counterpart_account_id, counterpart_club_id, counterpart_name, kind, season_index, round, summary, data_json, importance, dedupe_key, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    const res = this.db.prepare(sql).run(
      clubId,
      entry.counterpartAccountId?.trim() ?? '',
      entry.counterpartClubId?.trim() ?? '',
      entry.counterpartName?.trim() ?? '',
      entry.kind,
      seasonIndex,
      round,
      summary,
      dataJson,
      importance,
      dedupeKey,
      Math.floor(entry.createdAt),
    )
    if (!res.changes) return null
    const limit = Math.max(20, Math.floor(maxPerClub))
    const countRow = this.db.prepare('SELECT COUNT(*) AS cnt FROM super_ai_memories WHERE club_id = ?').get(clubId) as { cnt?: number } | undefined
    const total = Number(countRow?.cnt ?? 0)
    if (total > limit) {
      const excess = total - limit
      this.db.prepare(`
        DELETE FROM super_ai_memories
        WHERE id IN (
          SELECT id FROM super_ai_memories
          WHERE club_id = ?
          ORDER BY importance ASC, created_at ASC, id ASC
          LIMIT ?
        )
      `).run(clubId, excess)
    }
    return Number(res.lastInsertRowid)
  }

  /** 读取某支超级AI 的持久化记忆（可按对话玩家过滤，或拉取全队近期重要记忆）。 */
  listSuperAiMemories(
    clubId: string,
    options?: { counterpartAccountId?: string; limit?: number; minSeason?: number },
  ): SuperAiMemoryRecord[] {
    if (this.closed || !clubId) return []
    const limit = Math.max(1, Math.min(100, Math.floor(options?.limit ?? 15)))
    const minSeason = options?.minSeason !== undefined ? Math.floor(options.minSeason) : 0
    const counterpart = options?.counterpartAccountId?.trim()
    const rows = (counterpart
      ? this.db.prepare(`
          SELECT id, club_id, counterpart_account_id, counterpart_club_id, counterpart_name,
                 kind, season_index, round, summary, data_json, importance, created_at
          FROM super_ai_memories
          WHERE club_id = ? AND counterpart_account_id = ? AND season_index >= ?
          ORDER BY created_at DESC, id DESC
          LIMIT ?
        `).all(clubId, counterpart, minSeason, limit)
      : this.db.prepare(`
          SELECT id, club_id, counterpart_account_id, counterpart_club_id, counterpart_name,
                 kind, season_index, round, summary, data_json, importance, created_at
          FROM super_ai_memories
          WHERE club_id = ? AND season_index >= ?
          ORDER BY created_at DESC, id DESC
          LIMIT ?
        `).all(clubId, minSeason, limit)
    ) as Array<{
      id: number
      club_id: string
      counterpart_account_id: string
      counterpart_club_id: string
      counterpart_name: string
      kind: string
      season_index: number
      round: number
      summary: string
      data_json: string | null
      importance: number
      created_at: number
    }>
    return rows.map((row) => {
      let data: Record<string, unknown> | undefined
      if (row.data_json) {
        try {
          const parsed = JSON.parse(row.data_json)
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) data = parsed as Record<string, unknown>
        } catch { /* ignore malformed legacy json */ }
      }
      return {
        id: row.id,
        clubId: row.club_id,
        counterpartAccountId: row.counterpart_account_id,
        counterpartClubId: row.counterpart_club_id,
        counterpartName: row.counterpart_name,
        kind: row.kind as SuperAiMemoryKind,
        seasonIndex: row.season_index,
        round: row.round,
        summary: row.summary,
        ...(data ? { data } : {}),
        importance: row.importance,
        createdAt: row.created_at,
      }
    })
  }

  /** 读取某支超级AI 独立单对话线程的完整历史消息（按插入顺序，严格保持前缀稳定以最大化 KV 缓存命中）。 */
  listSuperAiThreadMessages(clubId: string): SuperAiThreadMessage[] {
    if (this.closed || !clubId) return []
    const rows = this.db.prepare(`
      SELECT id, club_id, role, content, est_tokens, season_index, created_at
      FROM super_ai_thread_messages
      WHERE club_id = ?
      ORDER BY id ASC
    `).all(clubId.trim()) as Array<{
      id: number
      club_id: string
      role: string
      content: string
      est_tokens: number
      season_index: number
      created_at: number
    }>
    return rows
      .filter((r) => r.role === 'user' || r.role === 'assistant')
      .map((r) => ({
        id: r.id,
        clubId: r.club_id,
        role: r.role as SuperAiThreadRole,
        content: r.content,
        estTokens: Math.max(0, Math.floor(r.est_tokens ?? 0)),
        seasonIndex: Math.max(1, Math.floor(r.season_index ?? 1)),
        createdAt: Math.floor(r.created_at ?? 0),
      }))
  }

  /** 追加一轮（user + assistant）到指定超级AI 的独立对话线程（原子事务，保证交替成对）。 */
  appendSuperAiThreadTurn(clubId: string, turn: SuperAiThreadTurnInput): void {
    if (this.closed || !clubId.trim()) return
    const cid = clubId.trim()
    const seasonIndex = Math.max(1, Math.floor(turn.seasonIndex))
    const createdAt = Math.floor(turn.createdAt)
    const stmt = this.db.prepare(`
      INSERT INTO super_ai_thread_messages (club_id, role, content, est_tokens, season_index, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `)
    this.db.exec('BEGIN IMMEDIATE')
    try {
      stmt.run(cid, 'user', turn.userContent, Math.max(0, Math.floor(turn.userTokens)), seasonIndex, createdAt)
      stmt.run(cid, 'assistant', turn.assistantContent, Math.max(0, Math.floor(turn.assistantTokens)), seasonIndex, createdAt)
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  /** 上下文逼近 1M 窗口上限时，原子替换为压缩后的新起点消息序列。 */
  replaceSuperAiThread(
    clubId: string,
    messages: readonly { role: SuperAiThreadRole; content: string; estTokens: number; seasonIndex: number; createdAt: number }[],
  ): void {
    if (this.closed || !clubId.trim()) return
    const cid = clubId.trim()
    const del = this.db.prepare('DELETE FROM super_ai_thread_messages WHERE club_id = ?')
    const ins = this.db.prepare(`
      INSERT INTO super_ai_thread_messages (club_id, role, content, est_tokens, season_index, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `)
    this.db.exec('BEGIN IMMEDIATE')
    try {
      del.run(cid)
      for (const m of messages) {
        ins.run(cid, m.role, m.content, Math.max(0, Math.floor(m.estTokens)), Math.max(1, Math.floor(m.seasonIndex)), Math.floor(m.createdAt))
      }
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  clearSuperAiThread(clubId: string): void {
    if (this.closed || !clubId.trim()) return
    this.db.prepare('DELETE FROM super_ai_thread_messages WHERE club_id = ?').run(clubId.trim())
  }

  setMetadataFlag(key: string, value = '1'): void {
    this.assertOpen()
    this.db
      .prepare('INSERT INTO metadata (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run(key, value)
  }

  hasRecordedCareerMatch(matchId: string): boolean {
    if (this.closed || !matchId) return false
    return !!this.db.prepare('SELECT 1 FROM player_career_matches WHERE match_id = ?').get(matchId)
  }

  /**
   * 将正式比赛（联赛 / 赛季杯赛）的双方全部出场球员统计增量累计进全服跨队生涯表。
   * 按 match_id 幂等去重，重启或重复回填绝不重复计入。
   */
  recordOfficialMatchCareerStats(records: readonly MatchRecord[], at = Date.now()): number {
    if (this.closed || !records.length) return 0
    let recorded = 0
    transaction(this.db, () => {
      const insertMatch = this.db.prepare(
        'INSERT OR IGNORE INTO player_career_matches (match_id, season_index, competition, recorded_at) VALUES (?, ?, ?, ?)',
      )
      const selectStat = this.db.prepare(
        'SELECT stats_json FROM player_career_stats WHERE player_id = ? AND season_index = ? AND competition = ?',
      )
      const upsertStat = this.db.prepare(`
        INSERT INTO player_career_stats (player_id, season_index, competition, stats_json)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(player_id, season_index, competition) DO UPDATE SET stats_json = excluded.stats_json
      `)
      const cache = new Map<string, PerformanceTotals>()
      const dirty = new Map<string, { playerId: string; seasonIndex: number; competition: 'league' | 'cup'; totals: PerformanceTotals }>()

      for (const record of records) {
        if (!record?.id || !isOfficialPlayerStatRecord(record) || !Array.isArray(record.playerStats) || record.playerStats.length === 0) continue
        const seasonIndex = Number.isSafeInteger(record.seasonIndex) && (record.seasonIndex ?? 0) > 0 ? record.seasonIndex! : 1
        const competition: 'league' | 'cup' = record.isLeague ? 'league' : 'cup'
        const res = insertMatch.run(record.id, seasonIndex, competition, at)
        if (!res.changes) continue
        recorded++
        const seenPlayers = new Set<string>()
        for (const stats of record.playerStats) {
          if (!stats || typeof stats.minutes !== 'number' || !Number.isFinite(stats.minutes) || !(stats.minutes > 0)) continue
          const playerId = playerStatsSourceId(stats)
          if (!playerId || seenPlayers.has(playerId)) continue
          seenPlayers.add(playerId)
          const key = `${playerId}\0${seasonIndex}\0${competition}`
          let totals = cache.get(key)
          if (!totals) {
            const row = selectStat.get(playerId, seasonIndex, competition) as { stats_json?: string } | undefined
            if (row?.stats_json) {
              try { totals = JSON.parse(row.stats_json) as PerformanceTotals }
              catch { totals = emptyPerformanceTotals() }
            } else {
              totals = emptyPerformanceTotals()
            }
            cache.set(key, totals)
          }
          accumulatePerformanceMatch(totals, record, stats)
          dirty.set(key, { playerId, seasonIndex, competition, totals })
        }
      }

      for (const entry of dirty.values()) {
        upsertStat.run(entry.playerId, entry.seasonIndex, entry.competition, JSON.stringify(entry.totals))
      }
    })
    return recorded
  }

  /** 读取单名球员的全服跨队本赛季与生涯统计（按联赛 / 赛季杯赛 / 全部正式赛汇总）。 */
  loadPlayerCareer(playerId: string, currentSeasonIndex: number): PlayerCareerResponse {
    let seasonLeague = emptyPerformanceTotals()
    let seasonCup = emptyPerformanceTotals()
    let careerLeague = emptyPerformanceTotals()
    let careerCup = emptyPerformanceTotals()
    if (!this.closed && playerId) {
      const rows = this.db
        .prepare('SELECT season_index, competition, stats_json FROM player_career_stats WHERE player_id = ?')
        .all(playerId) as Array<{ season_index: number; competition: string; stats_json: string }>
      for (const row of rows) {
        let parsed: PerformanceTotals
        try { parsed = JSON.parse(row.stats_json) as PerformanceTotals }
        catch { continue }
        if (row.competition === 'league') {
          careerLeague = mergePerformanceTotals(careerLeague, parsed)
          if (row.season_index === currentSeasonIndex) seasonLeague = mergePerformanceTotals(seasonLeague, parsed)
        } else if (row.competition === 'cup') {
          careerCup = mergePerformanceTotals(careerCup, parsed)
          if (row.season_index === currentSeasonIndex) seasonCup = mergePerformanceTotals(seasonCup, parsed)
        }
      }
    }
    return {
      playerId,
      seasonIndex: currentSeasonIndex,
      season: {
        all: mergePerformanceTotals(seasonLeague, seasonCup),
        league: seasonLeague,
        cup: seasonCup,
      },
      career: {
        all: mergePerformanceTotals(careerLeague, careerCup),
        league: careerLeague,
        cup: careerCup,
      },
    }
  }

  /** SQLite 是交接的提交点；若随后更新 world.json 前宕机，启动时按此表修复归属。 */
  handovers(): ClubHandover[] {
    return this.db.prepare('SELECT * FROM club_handovers').all() as ClubHandover[]
  }

  replaceHolder(previous: Account, next: Account, clubId: string, initialName: string): void {
    this.assertOpen()
    this.flushSync() // 不允许在途 worker 的旧快照复活已删除的账号。
    const index = this.accounts.indexOf(previous)
    if (index < 0 || this.accounts.some(account => account.id === next.id)) throw new Error('球队归属已变化')
    const committing: StatsRef[] = []
    const write = this.prepareWrite(next, committing)
    transaction(this.db, () => {
      this.db.prepare(ACCOUNT_SQL).run(...write.values)
      prepareAccountParts(this.db)(next.id, write.parts)
      // 交接席位时先把原教练已落盘的战报明细和历年赛程过户给新持有人，再写入新明细并删除裁减行，避免过户复活已删行或级联丢失历史。
      this.db.prepare('UPDATE OR IGNORE match_record_details SET account_id = ? WHERE account_id = ?').run(next.id, previous.id)
      this.db.prepare('UPDATE OR IGNORE season_history_fixtures SET account_id = ? WHERE account_id = ?').run(next.id, previous.id)
      prepareColdDataWriters(this.db)(next.id, write.matchDetails, write.seasonFixtures, write.prunedMatchIds)
      // 先为新持有人记录部件引用，再清旧引用，仍共享的部件不能删。
      prepareAccountParts(this.db)(previous.id, [])
      this.db.prepare('DELETE FROM accounts WHERE id=?').run(previous.id)
      this.db.prepare('INSERT INTO club_handovers (club_id, holder, initial_name) VALUES (?, ?, ?)').run(clubId, next.id, initialName)
    })
    releaseCommittedStats(committing)
    this.committedPartHashes.delete(previous.id)
    this.setCommittedPartHashes(next.id, write.parts.map(p => [p.slot, p.hash] as const))
    this.dirty.delete(previous.id)
    this.pendingMatchDetails.delete(next.id)
    this.pendingPrunedMatchIds.delete(next.id)
    this.pendingSeasonFixtures.delete(next.id)
    this.pendingMatchDetails.delete(previous.id)
    this.pendingPrunedMatchIds.delete(previous.id)
    this.pendingSeasonFixtures.delete(previous.id)
    this.retired.add(previous)
    this.accounts[index] = next
    for (const [token, id] of Object.entries(this.sessions)) if (id === previous.id) delete this.sessions[token]
  }

  /** 彻底删除无归属球队的长期离线/孤儿账号及其会话和附属部件。 */
  deleteAccount(account: Account): void {
    this.assertOpen()
    this.flushSync()
    const index = this.accounts.indexOf(account)
    if (index < 0) return
    transaction(this.db, () => {
      prepareAccountParts(this.db)(account.id, [])
      this.db.prepare('DELETE FROM accounts WHERE id=?').run(account.id)
    })
    this.committedPartHashes.delete(account.id)
    this.dirty.delete(account.id)
    this.pendingMatchDetails.delete(account.id)
    this.pendingPrunedMatchIds.delete(account.id)
    this.pendingSeasonFixtures.delete(account.id)
    this.retired.add(account)
    this.accounts.splice(index, 1)
    for (const [token, id] of Object.entries(this.sessions)) if (id === account.id) delete this.sessions[token]
  }

  private assertOpen(): void {
    if (this.closed) throw new Error('账号数据库已关闭')
  }

  private schedule(): void {
    if (this.timer || this.closed) return
    // 不重置已有定时器，连续保存也不会无限延后落盘。
    this.timer = setTimeout(() => {
      this.timer = null
      void this.flush().catch((error) => {
        console.error('账号 SQLite 写入失败，将重试', error)
        this.schedule()
      })
    }, this.saveDelayMs)
    this.timer.unref()
  }

  private clearTimer(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
  }

  private getWorker(): Worker {
    if (this.worker) return this.worker
    const worker = new Worker(new URL('./account-writer.mjs', import.meta.url), {
      workerData: { filename: this.filename, accountSql: ACCOUNT_SQL, sessionSql: SESSION_SQL, deleteSessionSql: DELETE_SESSION_SQL },
      // Worker 是原生 JS，不继承 tsx / 测试 runner 的加载钩子。
      execArgv: [],
    })
    worker.on('message', (message: { id: number; error?: string }) => {
      if (this.inFlight?.id === message.id) {
        this.inFlight.error = message.error
        this.inFlight.complete()
      }
    })
    worker.on('error', (error) => this.workerFailed(worker, error.message))
    worker.on('exit', (code) => {
      if (!this.closed) this.workerFailed(worker, `SQLite worker 退出 (${code})`)
    })
    worker.unref()
    this.worker = worker
    return worker
  }

  private workerFailed(worker: Worker, error: string): void {
    if (this.worker !== worker) return
    this.worker = null
    if (this.inFlight) {
      this.inFlight.error = error
      Atomics.store(this.inFlight.status, 0, -1)
      Atomics.notify(this.inFlight.status, 0)
      this.inFlight.complete()
    }
  }

  private finishBatch(batch: Batch): boolean {
    if (this.inFlight !== batch) return Atomics.load(batch.status, 0) === 1
    const ok = Atomics.load(batch.status, 0) === 1
    this.inFlight = null
    if (!ok) {
      for (const account of batch.accounts) if (!this.dirty.has(account.id)) this.dirty.set(account.id, account)
      for (const [token, id] of batch.sessions) if (!this.dirtySessions.has(token)) this.dirtySessions.set(token, id)
      for (const [accountId, map] of batch.matchDetails) {
        let bucket = this.pendingMatchDetails.get(accountId)
        const pendingPruned = this.pendingPrunedMatchIds.get(accountId)
        for (const [matchId, detailJson] of map) {
          if (pendingPruned?.has(matchId)) continue
          if (!bucket) { bucket = new Map(); this.pendingMatchDetails.set(accountId, bucket) }
          if (!bucket.has(matchId)) bucket.set(matchId, detailJson)
        }
      }
      for (const [accountId, set] of batch.prunedMatchIds) {
        let bucket = this.pendingPrunedMatchIds.get(accountId)
        const pendingDetails = this.pendingMatchDetails.get(accountId)
        for (const matchId of set) {
          if (pendingDetails?.has(matchId)) continue
          if (!bucket) { bucket = new Set(); this.pendingPrunedMatchIds.set(accountId, bucket) }
          bucket.add(matchId)
        }
      }
      for (const [accountId, map] of batch.seasonFixtures) {
        let bucket = this.pendingSeasonFixtures.get(accountId)
        if (!bucket) { bucket = new Map(); this.pendingSeasonFixtures.set(accountId, bucket) }
        for (const [seasonIndex, fixturesJson] of map) if (!bucket.has(seasonIndex)) bucket.set(seasonIndex, fixturesJson)
      }
      this.schedule()
    }
    batch.onSettled?.(ok)
    this.worker?.unref()
    batch.complete()
    return ok
  }

  /** 是否已在 SQLite 中初始化 world_parts（空表代表尚未迁移，应回退导入 world.json）。 */
  hasWorldParts(): boolean {
    this.assertOpen()
    return this.db.prepare('SELECT 1 FROM world_parts LIMIT 1').get() !== undefined
  }

  /** 读取当前 SQLite 中的全部 world_parts 分节。 */
  loadWorldParts(): WorldPartRow[] {
    this.assertOpen()
    return this.db.prepare('SELECT name, data, updated_at FROM world_parts ORDER BY name').all().map((row) => ({
      name: row.name as string,
      data: row.data as string,
      updatedAt: row.updated_at as number,
    }))
  }

  /** 等待正在执行的后台 SQLite worker 事务结束（同步屏障）。 */
  waitForInFlightSync(): void {
    if (this.closed || !this.inFlight) return
    const batch = this.inFlight
    const deadline = Date.now() + 15_000
    while (Atomics.load(batch.status, 0) === 0) {
      const remaining = deadline - Date.now()
      if (remaining <= 0) throw new Error('等待账号 SQLite 后台写入超时')
      Atomics.wait(batch.status, 0, 0, remaining)
    }
    this.finishBatch(batch)
  }

  /** 同步提交关联的世界和账号改动，避免伤停清除与扣券在重启后分离。 */
  writeWorldPartsSync(upserts: readonly WorldPartRow[], deletes: readonly string[], account?: Account): void {
    this.assertOpen()
    if (!upserts.length && !deletes.length && !account) return
    this.waitForInFlightSync()
    const committing: StatsRef[] = []
    let committedParts: Array<readonly [string, string]> | null = null
    transaction(this.db, () => {
      prepareWorldPartsWriter(this.db)(upserts, deletes)
      if (account) {
        const { id, values, parts, matchDetails, seasonFixtures, prunedMatchIds } = this.prepareWrite(account, committing)
        this.db.prepare(ACCOUNT_SQL).run(...values)
        prepareAccountParts(this.db)(id, parts)
        prepareColdDataWriters(this.db)(id, matchDetails, seasonFixtures, prunedMatchIds)
        committedParts = parts.map(p => [p.slot, p.hash] as const)
      }
    })
    releaseCommittedStats(committing)
    if (account) {
      if (committedParts) this.setCommittedPartHashes(account.id, committedParts)
      this.dirty.delete(account.id)
      this.pendingMatchDetails.delete(account.id)
      this.pendingPrunedMatchIds.delete(account.id)
      this.pendingSeasonFixtures.delete(account.id)
    }
  }

  /**
   * 复用单线程 SQLite worker 异步提交世界脏分节，与账号事务串行避免锁竞争。
   * `prepare` 仅在无在途批次时同步执行，保证不会拿旧快照覆盖已完成的同步写入。
   */
  async writeWorldPartsAsync(
    prepare: () => { upserts: WorldPartRow[]; deletes: string[]; onSettled?: (ok: boolean) => void } | null,
  ): Promise<boolean> {
    if (this.closed) return false
    while (!this.closed) {
      if (this.inFlight) {
        const current = this.inFlight
        await current.done
        this.finishBatch(current)
        continue
      }
      const prepared = prepare()
      if (!prepared || (!prepared.upserts.length && !prepared.deletes.length)) return false
      const worker = this.getWorker()
      worker.ref()
      let complete!: () => void
      const done = new Promise<void>((resolve) => { complete = resolve })
      const status = new Int32Array(new SharedArrayBuffer(4))
      const id = ++this.nextBatchId
      const batch: Batch = {
        id,
        accounts: [],
        sessions: new Map(),
        matchDetails: new Map(),
        prunedMatchIds: new Map(),
        seasonFixtures: new Map(),
        status,
        done,
        complete,
        worldOnly: true,
        onSettled: prepared.onSettled,
      }
      this.inFlight = batch
      try {
        worker.postMessage({
          id,
          accounts: [],
          sessions: [],
          worldParts: prepared.upserts,
          deletedWorldParts: prepared.deletes,
          status: status.buffer,
        })
      } catch (error) {
        this.workerFailed(worker, String(error))
      }
      await batch.done
      if (!this.finishBatch(batch)) throw new Error(batch.error ?? 'SQLite 世界分节写入失败')
      return true
    }
    return false
  }

  private takeNextAccounts(): Account[] {
    const accounts: Account[] = []
    for (const id of this.priorityFlushCounts.keys()) {
      const account = this.dirty.get(id)
      if (account) {
        accounts.push(account)
        if (accounts.length >= ACCOUNT_WRITE_BATCH_SIZE) return accounts
      }
    }
    // 关键操作优先单独落盘，避免捆绑其他大存档拖慢当前玩家确认响应。
    if (accounts.length > 0) return accounts
    for (const account of this.dirty.values()) {
      accounts.push(account)
      if (accounts.length >= ACCOUNT_WRITE_BATCH_SIZE) break
    }
    return accounts
  }

  private dispatchNextAccountBatch(): Batch | null {
    if (this.inFlight || (!this.dirty.size && !this.dirtySessions.size)) return null
    const accounts = this.takeNextAccounts()
    // Session foreign keys may refer to accounts in a later batch: commit them last.
    const sessions = accounts.length === this.dirty.size ? new Map(this.dirtySessions) : new Map<string, string | null>()
    // 先序列化成功再清脏标记，异常不会吞掉待保存数据。
    const committing: StatsRef[] = []
    const values = accounts.map(account => this.prepareWrite(account, committing))
    const committedPartEntries = values.map(write => [write.id, write.parts.map(p => [p.slot, p.hash] as const)] as const)
    const batchMatchDetails = new Map<string, Map<string, string>>()
    const batchPrunedMatchIds = new Map<string, Set<string>>()
    const batchSeasonFixtures = new Map<string, Map<number, string>>()
    for (const write of values) {
      if (write.matchDetails.length) {
        batchMatchDetails.set(write.id, new Map(write.matchDetails.map(d => [d.matchId, d.detailJson])))
      }
      if (write.prunedMatchIds.length) {
        batchPrunedMatchIds.set(write.id, new Set(write.prunedMatchIds))
      }
      if (write.seasonFixtures.length) {
        batchSeasonFixtures.set(write.id, new Map(write.seasonFixtures.map(s => [s.seasonIndex, s.fixturesJson])))
      }
    }
    const worker = this.getWorker()
    worker.ref() // 显式 await flush 时，进程必须等这笔事务完成。
    let complete!: () => void
    const done = new Promise<void>((resolve) => { complete = resolve })
    const status = new Int32Array(new SharedArrayBuffer(4))
    for (const account of accounts) {
      this.dirty.delete(account.id)
      this.pendingMatchDetails.delete(account.id)
      this.pendingPrunedMatchIds.delete(account.id)
      this.pendingSeasonFixtures.delete(account.id)
    }
    for (const token of sessions.keys()) this.dirtySessions.delete(token)
    const id = ++this.nextBatchId
    const batch: Batch = { id, accounts, sessions, matchDetails: batchMatchDetails, prunedMatchIds: batchPrunedMatchIds, seasonFixtures: batchSeasonFixtures, status, done, complete,
      onSettled: ok => {
        if (ok) {
          releaseCommittedStats(committing)
          for (const [accountId, entries] of committedPartEntries) this.setCommittedPartHashes(accountId, entries)
        }
      },
    }
    this.inFlight = batch
    try { worker.postMessage({ id, accounts: values, sessions: [...sessions], status: status.buffer }) }
    catch (error) { this.workerFailed(worker, String(error)) }
    return batch
  }

  /**
   * 落盘脏账号：无参数时等到全部脏账号落盘；传入 accountId 时优先并仅等到该账号落盘，
   * 避免单玩家确认动作被无关后台脏账号队列拖慢。
   */
  async flush(priorityAccountId?: string): Promise<void> {
    if (this.closed) return
    if (priorityAccountId) {
      this.priorityFlushCounts.set(priorityAccountId, (this.priorityFlushCounts.get(priorityAccountId) ?? 0) + 1)
    } else {
      this.clearTimer()
    }
    try {
      while (!this.closed) {
        if (priorityAccountId) {
          const hasDirty = this.dirty.has(priorityAccountId)
          const inFlightTarget = !!this.inFlight && !this.inFlight.worldOnly && this.inFlight.accounts.some(a => a.id === priorityAccountId)
          if (!hasDirty && !inFlightTarget) {
            if (this.dirty.size || this.dirtySessions.size) this.schedule()
            return
          }
          if (!this.inFlight) this.clearTimer()
        }
        if (!this.inFlight && !this.dispatchNextAccountBatch()) return
        const batch = this.inFlight!
        await batch.done
        const ok = this.finishBatch(batch)
        if (!ok && !batch.worldOnly) throw new Error(batch.error ?? 'SQLite 写入失败')
      }
    } finally {
      if (priorityAccountId) {
        const count = this.priorityFlushCounts.get(priorityAccountId) ?? 0
        if (count <= 1) this.priorityFlushCounts.delete(priorityAccountId)
        else this.priorityFlushCounts.set(priorityAccountId, count - 1)
      }
    }
  }

  /** 停服同步屏障：先等后台事务结束，再提交最后一份状态，不会被旧快照覆盖。 */
  flushSync(): void {
    if (this.closed) return
    this.clearTimer()
    this.waitForInFlightSync()
    const accounts = [...this.dirty.values()]
    const sessions = [...this.dirtySessions]
    if (!accounts.length && !sessions.length) return
    const committing: StatsRef[] = []
    const committedPartEntries: Array<readonly [string, Array<readonly [string, string]>]> = []
    transaction(this.db, () => {
      const save = this.db.prepare(ACCOUNT_SQL)
      const saveParts = prepareAccountParts(this.db)
      const saveColdData = prepareColdDataWriters(this.db)
      // Serialize one save at a time, not the entire account database in memory.
      for (const account of accounts) {
        const { id, values, parts, matchDetails, prunedMatchIds, seasonFixtures } = this.prepareWrite(account, committing)
        save.run(...values)
        saveParts(id, parts)
        saveColdData(id, matchDetails, seasonFixtures, prunedMatchIds)
        committedPartEntries.push([id, parts.map(p => [p.slot, p.hash] as const)])
      }
      const set = this.db.prepare(SESSION_SQL)
      const remove = this.db.prepare(DELETE_SESSION_SQL)
      for (const [token, id] of sessions) {
        if (id === null) remove.run(token)
        else set.run(token, id)
      }
    })
    for (const [accountId, entries] of committedPartEntries) this.setCommittedPartHashes(accountId, entries)
    releaseCommittedStats(committing)
    this.dirty.clear()
    this.dirtySessions.clear()
    this.pendingMatchDetails.clear()
    this.pendingPrunedMatchIds.clear()
    this.pendingSeasonFixtures.clear()
  }

  close(): void {
    if (this.closed) return
    this.flushSync()
    if (this.worker) {
      // 确认连接关闭后才返回，调用方可立即重启或备份数据库。
      const status = new Int32Array(new SharedArrayBuffer(4))
      this.worker.postMessage({ close: true, status: status.buffer })
      if (Atomics.wait(status, 0, 0, 10_000) === 'timed-out' || Atomics.load(status, 0) !== 1) {
        throw new Error('关闭账号 SQLite 后台连接失败')
      }
      void this.worker.terminate()
      this.worker = null
    }
    this.db.close()
    this.closed = true
  }
}
