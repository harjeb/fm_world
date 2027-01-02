import { createHash } from 'node:crypto'
import type { Auction, AuctionResult } from '../src/game/auction.ts'
import type { AIClubState, AITeam, Chemistry, Player, WorldState } from '../src/game/types.ts'
import type { MatchBook } from './match-job.ts'

export type SharedWorld = {
  talentLedger?: import('../src/game/talents.ts').TalentLedger
  seed: number
  startedAt: number
  owners: Record<string, string>
  world: WorldState
  classicCup?: import('../src/game/events/classic-cup.ts').ClassicCup
  predictions?: import('../src/game/events/match-prediction.ts').DailyPredictionSlate[]
  /** 全服唯一的球队名册；已接管球队的名单由教练存档同步回来。 */
  teams?: Record<string, AITeam>
  /** Opening rosters shared by all cup draws, including coaches joining midseason. */
  cupOpening?: { seasonIndex: number; teams: Record<string, AITeam> }
  /** 全服共用的自由球员池，只有服务器能改。 */
  freeStars: Player[]
  reserveStars: Player[]
  auctions?: Auction[]
  auctionLog?: AuctionResult[]
  marketVersion?: number
  positionProfilesVersion?: 1 | 2 | 3 | 4 | 5
  keeperProfilesVersion?: 1
  randomBaseCaVersion?: 1
  /** 自由市场每日随机补充球员基础 CA 升级版本（2 = 200-230 区间，小概率 230.5-240）。 */
  marketRandomCaVersion?: 2
  /** 自由市场每日补充位置配比升级版本（1 = 单列并提高边后卫/翼卫占比与下限）。 */
  marketPositionBalanceVersion?: 1
  /** 自由市场高库存保底每日新秀投放版本（1 = 即使存量满 200 人，每天仍固定补充一批新随机球员以保障 S7 潜力新秀供给）。 */
  marketDailyFreshVersion?: 1
  /** 自由市场存量非球星结构精简版本（1 = 大幅清理非 16–19 岁且 CA ≤ 220 的滞销冗员，使该区间约 75% 为 16–19 岁小妖）。 */
  marketStagnantPruneVersion?: 1
  /** 自由市场存量 16–19 岁新秀隐藏天赋与值得跟踪一次性补抽版本（1 = 已补抽）。 */
  marketTalentBackfillVersion?: 1
  /** AI 培养卡补齐技能版本（1 = 为历史已练卡但无技能字段的 AI 球员补齐培养技能）。 */
  aiCardSkillsVersion?: 1
  /** AI 历史级别转播分成差额补发版本（1 = 按历季真实级别补齐漏发的顶级/一级转播分成）。 */
  aiTierIncomeBackfillVersion?: 1
  /** 历史换季 AI 培养卡重置与高级别扩编新队补训一次性修复版本（2 = 含全量随机替补卡恢复）。 */
  aiRolloverRecoveryVersion?: 1 | 2
  /** 按球队真实 RANK 动态校准董事会目标的一次性迁移版本（3 = 稳妥+5/基准+2平滑容错档位）。 */
  boardRankCalibrationVersion?: 1 | 2 | 3
  /** 一次性清理历史堆积的重复/过量 AI 报价与旧规则遗留的长期不满状态（1 = 已清理）。 */
  offerFloodCleanupVersion?: 1
  /** 一次性修复旧版偏科青训球员（自由池/球队名册/签约缓存）的属性分布版本（1 = 已修复）。 */
  youthAttrBalanceVersion?: 1
  /** S5 开赛前一次性按 CA 蛇形重排同级别多赛区并采用随机配对重建赛程的版本标记（1 = 已完成）。 */
  s5ZoneFixtureRebalanceVersion?: 1
  /** 电脑球队的钱、设施和培养成果；全服一份，跟着赛季一起滚。 */
  aiClubs?: Record<string, AIClubState>
  /** 超级AI：本赛季由 LLM 接管的电脑球队与其赛前决策。 */
  superAi?: import('../src/game/super-ai.ts').SuperAiWorldState
  /** 自由市场最近一次每日补充是第几个游戏日。 */
  freeMarketDay?: number
  /** 仅含已经公布的比赛影响；未公布结果永远留在私有任务目录。 */
  matchBook?: MatchBook
  /** 电脑球队已经算到第几轮，防止每个 tick 都推进一次。 */
  aiRound?: number
}

export type WorldPartRow = {
  name: string
  data: string
  updatedAt: number
}

export type WorldPartScope =
  | 'meta'
  | 'owners'
  | 'auctions'
  | 'auctionLog'
  | 'world'
  | 'world:seasonCupHistory'
  | 'teams'
  | 'cupOpening'
  | 'aiClubs'
  | 'freeStars'
  | 'reserveStars'
  | 'matchBook'
  | 'matchBook:chemistry'

export type WorldDiffOptions = {
  /**
   * 为 true 时扫描全部分节并用内容哈希比较兜底，确保任何未标脏的原地修改都不漏落盘。
   * 为 false 时仅扫描指定的 scopes / teamIds / aiClubIds（用于明确审计过的热路径与低优先级路径）。
   */
  fullScan: boolean
  /** fullScan=true 时是否包含 matchBook:chemistry 32 桶扫描（默认 true）。 */
  includeChemistry?: boolean
  scopes?: ReadonlySet<WorldPartScope>
  teamIds?: ReadonlySet<string>
  aiClubIds?: ReadonlySet<string>
}

export type WorldPartsDiff = {
  upserts: WorldPartRow[]
  deletes: string[]
  nextHashes: Map<string, string>
}

export const CHEMISTRY_BUCKETS = 32
const TEAM_PREFIX = 'team:'
const CUP_OPENING_TEAM_PREFIX = 'cupOpening:team:'
const AI_CLUB_PREFIX = 'aiClub:'
const CHEM_PREFIX = 'matchBook:chem:'
const TEAMS_EMPTY_PART = 'teams:empty'
const AI_CLUBS_EMPTY_PART = 'aiClubs:empty'

const DEDICATED_TOP_KEYS = new Set([
  'world',
  'teams',
  'cupOpening',
  'matchBook',
  'aiClubs',
  'freeStars',
  'reserveStars',
  'owners',
  'auctions',
  'auctionLog',
])

/** 冻结部件（如 cupOpening.teams[id]）的哈希缓存：只存 64 字节 SHA-256 哈希，不常驻 JSON 原文。 */
const frozenWorldPartCache = new WeakMap<object, string>()

export function hashWorldPart(json: string): string {
  return createHash('sha256').update(json).digest('hex')
}

export function chemistryBucket(key: string): number {
  let h = 5381
  for (let i = 0; i < key.length; i++) {
    h = ((h << 5) + h + key.charCodeAt(i)) | 0
  }
  return (h >>> 0) & (CHEMISTRY_BUCKETS - 1)
}

function chemBucketName(index: number): string {
  return `${CHEM_PREFIX}${String(index).padStart(2, '0')}`
}

function buildMetaPayload(shared: Partial<SharedWorld> & Record<string, unknown>): Record<string, unknown> {
  const meta: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(shared)) {
    if (DEDICATED_TOP_KEYS.has(key) || value === undefined) continue
    meta[key] = value
  }
  return meta
}

function defineOwn(target: Record<string, unknown>, key: string, value: unknown): void {
  Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true })
}

/**
 * 比较共享世界与已提交分节哈希集合，仅输出内容发生变更或已删除的分节。
 * - fullScan=true（默认兜底路径）：扫描全部分节，任何未显式标脏的原地修改都会被内容哈希捕获。
 * - fullScan=false（明确审计过的热路径/低优先级路径）：仅扫描传入的 scopes / teamIds / aiClubIds。
 */
export function diffWorldParts(
  shared: Partial<SharedWorld>,
  committedHashes: ReadonlyMap<string, string>,
  options: WorldDiffOptions,
  updatedAt: number,
): WorldPartsDiff {
  const upserts: WorldPartRow[] = []
  const deletes: string[] = []
  const nextHashes = new Map(committedHashes)

  // 数据库尚未初始化任何分节时强制走全量，防止只写入半份世界。
  const fullScan = options.fullScan || committedHashes.size === 0
  const scopes = options.scopes
  const hasScope = (scope: WorldPartScope) => fullScan || scopes?.has(scope) === true

  const removePart = (name: string) => {
    if (!nextHashes.has(name)) return
    nextHashes.delete(name)
    deletes.push(name)
  }

  const removeByPrefix = (prefix: string, keep?: ReadonlySet<string>) => {
    for (const name of [...nextHashes.keys()]) {
      if (!name.startsWith(prefix)) continue
      if (keep && keep.has(name)) continue
      removePart(name)
    }
  }

  const checkPart = (name: string, value: unknown) => {
    if (value === undefined) {
      removePart(name)
      return
    }
    const isFrozen = Boolean(value && typeof value === 'object' && Object.isFrozen(value))
    if (isFrozen) {
      const cachedHash = frozenWorldPartCache.get(value as object)
      if (cachedHash !== undefined && nextHashes.get(name) === cachedHash) return
    }
    const json = JSON.stringify(value)
    const hash = hashWorldPart(json)
    if (isFrozen) frozenWorldPartCache.set(value as object, hash)
    if (nextHashes.get(name) === hash) return
    nextHashes.set(name, hash)
    upserts.push({ name, data: json, updatedAt })
  }

  if (hasScope('meta')) {
    checkPart('meta', buildMetaPayload(shared as Partial<SharedWorld> & Record<string, unknown>))
  }
  if (hasScope('owners')) {
    checkPart('owners', shared.owners)
  }
  if (hasScope('auctions')) {
    checkPart('auctions', shared.auctions)
  }
  if (hasScope('auctionLog')) {
    checkPart('auctionLog', shared.auctionLog)
  }
  if (hasScope('freeStars')) {
    checkPart('freeStars', shared.freeStars)
  }
  if (hasScope('reserveStars')) {
    checkPart('reserveStars', shared.reserveStars)
  }

  if (hasScope('world') || hasScope('world:seasonCupHistory')) {
    if (shared.world === undefined) {
      if (hasScope('world')) removePart('world')
      if (hasScope('world:seasonCupHistory')) removePart('world:seasonCupHistory')
    } else {
      if (hasScope('world')) {
        const { seasonCupHistory: _omit, ...worldCore } = shared.world
        checkPart('world', worldCore)
      }
      if (hasScope('world:seasonCupHistory')) {
        checkPart('world:seasonCupHistory', shared.world.seasonCupHistory)
      }
    }
  }

  if (hasScope('teams')) {
    if (shared.teams === undefined) {
      removePart(TEAMS_EMPTY_PART)
      removeByPrefix(TEAM_PREFIX)
    } else {
      const entries = Object.entries(shared.teams).filter(([, team]) => team !== undefined)
      if (entries.length === 0) {
        removeByPrefix(TEAM_PREFIX)
        checkPart(TEAMS_EMPTY_PART, {})
      } else {
        removePart(TEAMS_EMPTY_PART)
        const kept = new Set<string>()
        for (const [clubId, team] of entries) {
          const name = `${TEAM_PREFIX}${clubId}`
          kept.add(name)
          checkPart(name, team)
        }
        removeByPrefix(TEAM_PREFIX, kept)
      }
    }
  } else if (options.teamIds?.size) {
    if (shared.teams) {
      let hasAny = false
      for (const clubId of options.teamIds) {
        const team = shared.teams[clubId]
        const name = `${TEAM_PREFIX}${clubId}`
        if (team === undefined) removePart(name)
        else {
          hasAny = true
          checkPart(name, team)
        }
      }
      if (hasAny) removePart(TEAMS_EMPTY_PART)
    }
  }

  if (hasScope('cupOpening')) {
    if (shared.cupOpening === undefined) {
      removePart('cupOpening')
      removeByPrefix(CUP_OPENING_TEAM_PREFIX)
    } else {
      checkPart('cupOpening', { seasonIndex: shared.cupOpening.seasonIndex })
      const kept = new Set<string>()
      for (const [clubId, team] of Object.entries(shared.cupOpening.teams ?? {})) {
        if (team === undefined) continue
        const name = `${CUP_OPENING_TEAM_PREFIX}${clubId}`
        kept.add(name)
        checkPart(name, team)
      }
      removeByPrefix(CUP_OPENING_TEAM_PREFIX, kept)
    }
  }

  if (hasScope('aiClubs')) {
    if (shared.aiClubs === undefined) {
      removePart(AI_CLUBS_EMPTY_PART)
      removeByPrefix(AI_CLUB_PREFIX)
    } else {
      const entries = Object.entries(shared.aiClubs).filter(([, club]) => club !== undefined)
      if (entries.length === 0) {
        removeByPrefix(AI_CLUB_PREFIX)
        checkPart(AI_CLUBS_EMPTY_PART, {})
      } else {
        removePart(AI_CLUBS_EMPTY_PART)
        const kept = new Set<string>()
        for (const [clubId, club] of entries) {
          const name = `${AI_CLUB_PREFIX}${clubId}`
          kept.add(name)
          checkPart(name, club)
        }
        removeByPrefix(AI_CLUB_PREFIX, kept)
      }
    }
  } else if (options.aiClubIds?.size) {
    if (shared.aiClubs) {
      let hasAny = false
      for (const clubId of options.aiClubIds) {
        const club = shared.aiClubs[clubId]
        const name = `${AI_CLUB_PREFIX}${clubId}`
        if (club === undefined) removePart(name)
        else {
          hasAny = true
          checkPart(name, club)
        }
      }
      if (hasAny) removePart(AI_CLUBS_EMPTY_PART)
    }
  }

  const checkMatchBookCore = hasScope('matchBook')
  const checkChemistry = fullScan
    ? (options.includeChemistry !== false || scopes?.has('matchBook:chemistry') === true || scopes?.has('matchBook') === true)
    : (scopes?.has('matchBook:chemistry') === true || scopes?.has('matchBook') === true)

  if (checkMatchBookCore || checkChemistry) {
    if (shared.matchBook === undefined) {
      if (checkMatchBookCore) removePart('matchBook')
      if (checkChemistry) removeByPrefix(CHEM_PREFIX)
    } else {
      if (checkMatchBookCore) {
        const { chemistry: _omit, ...matchBookCore } = shared.matchBook
        checkPart('matchBook', matchBookCore)
      }
      if (checkChemistry) {
        const chemistry = shared.matchBook.chemistry
        if (chemistry === undefined) {
          removeByPrefix(CHEM_PREFIX)
        } else {
          const buckets: Array<Chemistry | null> = Array.from({ length: CHEMISTRY_BUCKETS }, () => null)
          let totalKeys = 0
          for (const key in chemistry) {
            if (!Object.hasOwn(chemistry, key)) continue
            const pair = chemistry[key]
            if (pair === undefined) continue
            const idx = chemistryBucket(key)
            const bucket = (buckets[idx] ??= {})
            defineOwn(bucket as Record<string, unknown>, key, pair)
            totalKeys++
          }
          if (totalKeys === 0) {
            const zeroName = chemBucketName(0)
            checkPart(zeroName, {})
            removeByPrefix(CHEM_PREFIX, new Set([zeroName]))
          } else {
            const kept = new Set<string>()
            for (let i = 0; i < CHEMISTRY_BUCKETS; i++) {
              const bucket = buckets[i]
              if (!bucket) continue
              const name = chemBucketName(i)
              kept.add(name)
              checkPart(name, bucket)
            }
            removeByPrefix(CHEM_PREFIX, kept)
          }
        }
      }
    }
  }

  return { upserts, deletes, nextHashes }
}

/** 将 SQLite world_parts 行集合重组为完整的 SharedWorld，同时返回各分节内容哈希表。 */
export function unpackWorldParts(
  rows: Iterable<Pick<WorldPartRow, 'name' | 'data'>>,
): { world: Partial<SharedWorld>; hashes: Map<string, string> } {
  const hashes = new Map<string, string>()
  const result: Record<string, unknown> = {}
  let worldCore: WorldState | undefined
  let seasonCupHistory: WorldState['seasonCupHistory'] | undefined
  let teams: Record<string, AITeam> | undefined
  let cupOpeningMeta: { seasonIndex: number } | undefined
  let cupOpeningTeams: Record<string, AITeam> | undefined
  let aiClubs: Record<string, AIClubState> | undefined
  let matchBookCore: MatchBook | undefined
  let chemistry: Chemistry | undefined

  for (const { name, data } of rows) {
    const hash = hashWorldPart(data)
    hashes.set(name, hash)

    if (name === 'meta') {
      const meta = JSON.parse(data) as Record<string, unknown>
      if (!meta || typeof meta !== 'object' || Array.isArray(meta)) {
        throw new Error('world_parts.meta 格式错误')
      }
      for (const [k, v] of Object.entries(meta)) {
        if (!DEDICATED_TOP_KEYS.has(k)) defineOwn(result, k, v)
      }
      continue
    }
    if (name === 'owners' || name === 'auctions' || name === 'auctionLog' || name === 'freeStars' || name === 'reserveStars') {
      defineOwn(result, name, JSON.parse(data))
      continue
    }
    if (name === 'world') {
      worldCore = JSON.parse(data) as WorldState
      continue
    }
    if (name === 'world:seasonCupHistory') {
      seasonCupHistory = JSON.parse(data) as WorldState['seasonCupHistory']
      continue
    }
    if (name === TEAMS_EMPTY_PART) {
      teams ??= {}
      continue
    }
    if (name.startsWith(TEAM_PREFIX)) {
      teams ??= {}
      defineOwn(teams as Record<string, unknown>, name.slice(TEAM_PREFIX.length), JSON.parse(data))
      continue
    }
    if (name === 'cupOpening') {
      cupOpeningMeta = JSON.parse(data) as { seasonIndex: number }
      continue
    }
    if (name.startsWith(CUP_OPENING_TEAM_PREFIX)) {
      cupOpeningTeams ??= {}
      const team = Object.freeze(JSON.parse(data) as AITeam)
      frozenWorldPartCache.set(team, hash)
      defineOwn(cupOpeningTeams as Record<string, unknown>, name.slice(CUP_OPENING_TEAM_PREFIX.length), team)
      continue
    }
    if (name === AI_CLUBS_EMPTY_PART) {
      aiClubs ??= {}
      continue
    }
    if (name.startsWith(AI_CLUB_PREFIX)) {
      aiClubs ??= {}
      defineOwn(aiClubs as Record<string, unknown>, name.slice(AI_CLUB_PREFIX.length), JSON.parse(data))
      continue
    }
    if (name === 'matchBook') {
      matchBookCore = JSON.parse(data) as MatchBook
      continue
    }
    if (name.startsWith(CHEM_PREFIX)) {
      chemistry ??= {}
      const bucket = JSON.parse(data) as Record<string, unknown>
      for (const [k, v] of Object.entries(bucket)) {
        defineOwn(chemistry as Record<string, unknown>, k, v)
      }
      continue
    }
    throw new Error(`未知的 world_parts 分节名：${name}`)
  }

  if (worldCore !== undefined) {
    if (seasonCupHistory !== undefined) worldCore.seasonCupHistory = seasonCupHistory
    result.world = worldCore
  }
  if (teams !== undefined) result.teams = teams
  if (cupOpeningMeta !== undefined) {
    result.cupOpening = { seasonIndex: cupOpeningMeta.seasonIndex, teams: cupOpeningTeams ?? {} }
  }
  if (aiClubs !== undefined) result.aiClubs = aiClubs
  if (matchBookCore !== undefined) {
    if (chemistry !== undefined) matchBookCore.chemistry = chemistry
    result.matchBook = matchBookCore
  }

  return { world: result as Partial<SharedWorld>, hashes }
}
