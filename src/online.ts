import { PUBLIC_CLUB_COSMETIC_FIELDS, publicClubCosmetics, type ClubCosmeticsChange, type PublicClubCosmetics } from './game/club-cosmetics.ts'
import type { AchievementClaimResult } from './game/achievements.ts'
import type { PeakBreakthroughResult } from './game/peak-milestones.ts'
import type { Auction, AuctionResult } from './game/auction.ts'
import type { DailyBestXISet } from './game/types.ts'
import type { ScoutExpeditionPosition, ScoutLevel, ScoutSource, VisibleScoutExpedition, VisibleScoutReport } from './game/scouting.ts'
import type { CupSeasonState } from './game/cup.ts'
import { CHAT_ASSISTANT_ID, CHAT_ASSISTANT_NAME, isChatClubMentionName } from './game/chat-mentions.ts'
import { CHAT_HISTORY_LIMIT, appendChatMessage, isValidChatMessage, type ChatMessage, type ChatShareRequest, type ChatSseMessage } from './game/chat.ts'
import type { PollBroadcastSummary, PollClientView, PollPublicSummary, SchedulePollOptionId } from './game/poll.ts'
import type { PlayerCareerResponse } from './game/player-performance.ts'
import type { AITeam, Attributes, DetailedPosition, FacilityId, GameState, MatchRecord, Player, PlayerCard, PublicClubHallOfFame, SeasonTableRow, Fixture, TierId, ConferenceId, TrainingSession } from './game/types.ts'
import type { TraceWindowMeta } from './game/pes/trace.ts'
import type { SpectateDanmaku, SpectateInfoResponse, SpectateListResponse, SpectateStateResponse } from './game/spectate.ts'
import { mergeSpectateDanmaku, resetSpectateStore, spectateStore } from './ui/spectate-store.ts'
import type { ReleaseAssessment } from './game/transfer-rules.ts'
import type { NegotiationDemands } from './game/negotiation.ts'
import { setRemoteSaver, saveGame, withoutDeferredCupPool } from './game/state.ts'
import { dueRound } from './game/season.ts'
import { applyTrainingCheckpoint, clearPendingTrainingSettlement, writePendingTrainingSettlement, type PendingTrainingSettlement } from './game/training-checkpoint.ts'

const TOKEN_KEY = 'fm-online-token'
const SAVE_TIMEOUT_MS = 35_000
const ACTION_TIMEOUT_MS = 25_000
const RECOVERY_TIMEOUT_MS = 30_000
const TRAINING_RECOVERY_TIMEOUT_MS = 30_000

/** 球队执教者：真人（human）、真人超过 3 天未上线由 AI 接管（takeover）、大模型执教的超级AI（superAi，不算真人）。 */
export type ClubCoachKind = 'human' | 'takeover' | 'superAi'
export type ClubCoaches = Record<string, ClubCoachKind>
type CoachSnapshot = { clubCoaches?: ClubCoaches }

export type OnlineUser = { id: string; username: string }
export type OnlineStatus = 'offline' | 'connecting' | 'online'
export type RestartNotice = { restartAt: number; reason: string; issuedAt: number }

export const onlineState: {
  status: OnlineStatus
  user: OnlineUser | null
  revision: number
  connected: boolean
  error: string
  lastSync: number
  clubCoaches: ClubCoaches | null
  restartNotice: RestartNotice | null
  poll: PollClientView | null
  updateAvailable: boolean
  serverBuildToken: string | null
} = {
  status: 'offline',
  user: null,
  revision: 0,
  connected: false,
  error: '',
  lastSync: 0,
  clubCoaches: null,
  restartNotice: null,
  poll: null,
  updateAvailable: false,
  serverBuildToken: null,
}

/** 全服自由市场。只有联机时有内容；单机还是用存档里的 freeStars。 */
export type WorldPublicPlayer = Pick<Player, 'talentWatch' | 'styleImprint' | 'youthOrigin' | 'retiringSeason' | 'loan' | 'id' | 'name' | 'enName' | 'country' | 'era' | 'age' | 'foot' | 'height' | 'positions' | 'detailedPositions' | 'traitId' | 'skills' | 'skillTiers'> & { primaryDetailedPosition?: import('./game/types.ts').DetailedPosition; attrs: Partial<Attributes>; ca: number; baseCa?: number; contract?: { expiresSeason?: number; releaseClause?: number; relegationReleaseClause?: number } }
export type AITransferOffer = {
  teamId: string
  teamName: string
  player: WorldPublicPlayer
  asking: number | null
  terms: ReleaseAssessment
  blocked: string | null
  /** 仅因对方人数/门将触底而被纯现金拦下：附带合规互换球员即可谈判。 */
  swapOnly?: boolean
  demands: NegotiationDemands
  /** 签约该球员后的每轮原始合同薪资（用于跨赛区谈判弹窗的工资帽校验）。 */
  wage?: number
}

/** 市场列表是临时公开快照，不加入账号的本赛区赛程或保存数据。 */
export const aiTransferMarket: { offers: AITransferOffer[]; loading: boolean; loaded: boolean; error: string } = { offers: [], loading: false, loaded: false, error: '' }
let aiTransferRequest = 0
export type WorldPublicClub = PublicClubCosmetics & Pick<AITeam, 'id' | 'name' | 'color' | 'formationId'> & { rosterDeferred?: true; tier: TierId; conference?: ConferenceId; managed?: boolean; /** 教练已超过 3 天未上线，当前由 AI 临时接管。 */ aiTakeover?: boolean; /** 由大模型执教的超级AI 球队（电脑球队，不算真人）。 */ superAi?: boolean; /** S7+ 处于顶级财团注资蜜月期的无主 AI 俱乐部档案。 */ tycoon?: import('./game/ai-tycoon.ts').AITycoonTakeover; /** RANK：首发 CA 之和。 */ rating?: number; players: WorldPublicPlayer[]; /** 设施阶段（1–25）；电脑球队公开，玩家管理的球队不公开。 */ facilities?: Partial<Record<FacilityId, number>>; aiAchievements?: string[]; /** 俱乐部名人堂与退役球衣号码（详情页公开展示）。 */ hallOfFame?: PublicClubHallOfFame }
export type WorldPublicSnapshot = {
  seasonIndex: number
  ownClubId: string | null
  clubs: WorldPublicClub[]
  divisions: { id: string; tier?: TierId; conference?: ConferenceId; round: number; table: SeasonTableRow[]; fixtures: Fixture[] }[]
  dailyBestXI?: DailyBestXISet
}

/** 只包含公开球员资料，不接收体能、精力或教练存档。 */
export let publicWorld: WorldPublicSnapshot | null = null
let publicWorldRequest = 0
let pendingWorld: { epoch: number; promise: Promise<void> } | undefined
let publicClubRequest = 0
const pushedClubCosmetics = new Map<string, PublicClubCosmetics>()

export function publicCosmeticsFor(id: string): PublicClubCosmetics | undefined {
  return pushedClubCosmetics.get(id)
}

function applyPublicCosmetics(club: WorldPublicClub, cosmetics: PublicClubCosmetics): WorldPublicClub {
  const fields = Object.fromEntries(PUBLIC_CLUB_COSMETIC_FIELDS.map((field) => [field, cosmetics[field]]))
  return { ...club, ...fields }
}

function withPushedCosmetics(club: WorldPublicClub): WorldPublicClub {
  const cosmetics = publicCosmeticsFor(club.id)
  return cosmetics ? applyPublicCosmetics(club, cosmetics) : club
}

let viewedClub: { epoch: number; seasonIndex: number; requested: string; club: WorldPublicClub } | undefined

export function loadedPublicClub(id: string, season: number): WorldPublicClub | undefined {
  return viewedClub?.epoch === sessionEpoch && viewedClub.seasonIndex === season && (viewedClub.requested === id || viewedClub.club.id === id) ? viewedClub.club : undefined
}

export async function refreshPublicClub(id: string): Promise<void> {
  if (!isOnlineMode()) return
  const request = ++publicClubRequest
  const epoch = sessionEpoch
  const data = await requestJson<{ club: WorldPublicClub; seasonIndex: number }>(`/api/world/club?id=${encodeURIComponent(id)}`, undefined, ACTION_TIMEOUT_MS)
  if (epoch !== sessionEpoch || request !== publicClubRequest || !isOnlineMode()) return
  if (!Number.isSafeInteger(data.seasonIndex) || !data.club || !Array.isArray(data.club.players) || (id !== 'player' && id !== data.club.id)) throw new Error('球队名单响应无效')
  viewedClub = { epoch, requested: id, ...data, club: withPushedCosmetics(data.club) }
  notify()
}

/** 注册前的空缺球队预览；球队仅在注册提交成功时分配。 */
export let registrationClubs: WorldPublicClub[] | null = null
let pendingRegistrationClubs: Promise<void> | null = null

export function refreshRegistrationClubs(): Promise<void> {
  if (pendingRegistrationClubs) return pendingRegistrationClubs
  pendingRegistrationClubs = requestJson<{ clubs: WorldPublicClub[] }>('/api/registration/clubs')
    .then((data) => {
      registrationClubs = data.clubs
      notify()
    })
    .finally(() => {
      pendingRegistrationClubs = null
    })
  return pendingRegistrationClubs
}

/**
 * 由公开世界快照重建执教者表：真人/接管来自 managed，超级AI 来自 superAi 标记；
 * 快照不带 superAi 标记的旧服务器也保留实时推送里已知的超级AI 球队，避免刷新世界页后 🤖 消失。
 */
export function worldClubCoaches(clubs: readonly Pick<WorldPublicClub, 'id' | 'managed' | 'aiTakeover' | 'superAi'>[], previous: ClubCoaches | null): ClubCoaches {
  const coaches: ClubCoaches = {}
  const snapshotFlagsSuperAi = clubs.some(club => club.superAi)
  for (const club of clubs) {
    if (club.managed) coaches[club.id] = club.aiTakeover ? 'takeover' : 'human'
    else if (club.superAi) coaches[club.id] = 'superAi'
  }
  if (!snapshotFlagsSuperAi) {
    for (const [id, kind] of Object.entries(previous ?? {})) {
      if (kind === 'superAi' && !coaches[id]) coaches[id] = 'superAi'
    }
  }
  return coaches
}

export function refreshPublicWorld(): Promise<void> {
  if (!isOnlineMode()) return Promise.resolve()
  const epoch = sessionEpoch
  if (pendingWorld?.epoch === epoch) return pendingWorld.promise
  const request = ++publicWorldRequest
  const promise = requestJson<WorldPublicSnapshot>('/api/world/teams', { headers: { 'X-FM-World-Summary': '1' } }, ACTION_TIMEOUT_MS).then(data => {
    if (request === publicWorldRequest && sessionEpoch === epoch && isOnlineMode() && Array.isArray(data.clubs) && Array.isArray(data.divisions)) {
      publicWorld = { ...data, clubs: data.clubs.map(withPushedCosmetics) }
      onlineState.clubCoaches = worldClubCoaches(data.clubs, onlineState.clubCoaches)
      notify()
    }
  }).catch(() => {
    // 网络中断时保留最近一次快照，下次打开世界页再重试。
  }).finally(() => { if (pendingWorld?.promise === promise) pendingWorld = undefined })
  pendingWorld = { epoch, promise }
  return promise
}

export const marketState = {
  pool: [] as Player[],
  auctions: [] as Auction[],
  log: [] as AuctionResult[],
  version: 0,
  serverOffset: 0,
}

type MarketMessage = { type: 'market'; auctions: Auction[]; log: AuctionResult[]; version: number; serverTime: number }

const marketListeners = new Set<(previous: Auction[], previousLog: AuctionResult[]) => void>()

export function subscribeMarket(listener: (previous: Auction[], previousLog: AuctionResult[]) => void): () => void {
  marketListeners.add(listener)
  return () => marketListeners.delete(listener)
}

/** 倒计时按服务器时间算，本机时钟不准也不会提前或拖后。 */
export function serverNow(): number {
  return Date.now() + marketState.serverOffset
}

const CHAT_SEEN_KEY = 'fm-chat-seen-at'

export const chatState = {
  messages: [] as ChatMessage[],
  unread: 0,
  mentionUnread: 0,
  mentionClubs: [] as string[],
  sending: false,
}

export type ChatUpdateEvent = { kind: 'snapshot' | 'append'; added?: ChatMessage }

const chatListeners = new Set<(event: ChatUpdateEvent) => void>()

export function subscribeChat(listener: (event: ChatUpdateEvent) => void): () => void {
  chatListeners.add(listener)
  return () => chatListeners.delete(listener)
}

function readChatSeenAt(): number {
  if (typeof localStorage === 'undefined') return 0
  const key = onlineState.user?.id ? `${CHAT_SEEN_KEY}:${onlineState.user.id}` : CHAT_SEEN_KEY
  const raw = Number(localStorage.getItem(key) ?? 0)
  return Number.isFinite(raw) && raw > 0 ? raw : 0
}

function writeChatSeenAt(at: number): void {
  if (typeof localStorage !== 'undefined' && Number.isFinite(at) && at > 0) {
    const key = onlineState.user?.id ? `${CHAT_SEEN_KEY}:${onlineState.user.id}` : CHAT_SEEN_KEY
    localStorage.setItem(key, String(Math.floor(at)))
  }
}

export function markChatSeen(): void {
  chatState.unread = 0
  chatState.mentionUnread = 0
  const latest = Math.max(readChatSeenAt(), chatState.messages.at(-1)?.at ?? 0, serverNow())
  writeChatSeenAt(latest)
}

export type RegistrationMode = 'open' | 'invite' | 'closed'

export type PublicConfig = {
  /** unknown 表示拿不到服务器配置（纯静态部署 / 离线）。 */
  registration: RegistrationMode | 'unknown'
  turnstileSiteKey: string
  /** 全服当前赛季号（用于登录前后判断是否展示临时公告）。 */
  seasonIndex: number | null
}

export const publicConfig: PublicConfig = { registration: 'unknown', turnstileSiteKey: '', seasonIndex: null }

/** 拉取注册入口配置。静态部署或服务器不可达时返回 unknown。 */
export async function loadPublicConfig(): Promise<PublicConfig> {
  try {
    const response = await fetch('/api/public-config', { headers: { Accept: 'application/json' } })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const data = (await response.json()) as { registration?: string; turnstileSiteKey?: string; seasonIndex?: unknown; buildToken?: string }
    publicConfig.registration = data.registration === 'invite' || data.registration === 'closed' ? data.registration : 'open'
    publicConfig.turnstileSiteKey = typeof data.turnstileSiteKey === 'string' ? data.turnstileSiteKey : ''
    publicConfig.seasonIndex = typeof data.seasonIndex === 'number' && Number.isSafeInteger(data.seasonIndex) ? data.seasonIndex : null
    syncServerBuild(data.buildToken)
  } catch {
    publicConfig.registration = 'unknown'
    publicConfig.turnstileSiteKey = ''
    publicConfig.seasonIndex = null
  }
  return publicConfig
}

type BuildTagged = { buildToken?: string }
type AuthResponse = CoachSnapshot & BuildTagged & { token: string; user: OnlineUser; revision: number; game: GameState; poll?: PollClientView | null }
type StateResponse = CoachSnapshot & BuildTagged & { type: 'state'; revision: number; serverTime?: number; game: GameState; source?: string }
type StateSyncResponse = CoachSnapshot & BuildTagged & { type: 'state-sync'; revision: number; serverTime?: number; source?: string }
type StatePatchResponse = CoachSnapshot & BuildTagged & {
  type: 'state-patch'
  baseRevision: number
  revision: number
  serverTime?: number
  patch: Record<string, unknown>
  prepend?: { matchHistory?: MatchRecord[]; challengeHistory?: MatchRecord[] }
  remove?: string[]
  source?: string
}
type StateStaleResponse = CoachSnapshot & BuildTagged & { type: 'state-stale'; revision: number; serverTime?: number; source?: string }
type AccountSseMessage = { type: 'account'; user: OnlineUser }
type AuthRevokedSseMessage = { type: 'auth-revoked'; reason?: string }
type RestartNoticeSseMessage = BuildTagged & { type: 'restart-notice'; notice: RestartNotice | null; serverTime?: number }
type PollSseMessage = BuildTagged & { type: 'poll'; poll: PollClientView | PollPublicSummary | null; serverTime?: number }
type ClubCosmeticsSseMessage = PublicClubCosmetics & { type: 'club-cosmetics'; clubId: string }
type SpectateDanmuSseMessage = { type: 'spectate-danmaku'; matchId: string; message: SpectateDanmaku; serverTime?: number }
type SpectateEndSseMessage = { type: 'spectate-end'; matchId: string; status: 'finished'; serverTime?: number }
type SsePayload = ClubCosmeticsSseMessage | StateResponse | StateSyncResponse | StatePatchResponse | StateStaleResponse | MarketMessage | ChatSseMessage | AccountSseMessage | AuthRevokedSseMessage | RestartNoticeSseMessage | PollSseMessage | SpectateDanmuSseMessage | SpectateEndSseMessage

const clientId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
let token = typeof localStorage === 'undefined' ? null : localStorage.getItem(TOKEN_KEY)
let sessionEpoch = 0
let eventSource: EventSource | null = null
let eventReconnectTimer: ReturnType<typeof setTimeout> | null = null
let eventReconnectDelayMs = 3_000
const clearEventReconnect = (): void => {
  if (eventReconnectTimer !== null) {
    clearTimeout(eventReconnectTimer)
    eventReconnectTimer = null
  }
}
let deferredState: StateResponse | null = null
let deferredPatches: StatePatchResponse[] = []
let deferredResync = false
let resyncIncomplete = false
let syncedGame: GameState | null = null
const syncedChallengeKeys = new Set<string>()
let resyncPending: Promise<void> | null = null
let pendingGame: GameState | null = null
let pendingRevision = 0
let pendingSaveDelayMs = 250
let pendingBatchTraining: { epoch: number; key: string; playerId: string; baseRevision: number; requestId: string; books: string[]; points: number } | null = null
let interruptedSave: { game: GameState; baseRevision: number; epoch: number; timedOut: boolean } | null = null
let saveConflictError = false
let saveErrorRetryable = false
let inFlightActionCount = 0
const inFlightActionWaiters = new Set<Promise<void>>()
let trainingRequestSeq = 0
let pendingSingleTraining: { key: string; baseRevision: number; requestId: string; epoch: number; books: string[]; points: number } | null = null
let saveTimer: number | null = null
let saving = false
let saveFinished: Promise<void> | null = null
let remoteGameHandler: ((game: GameState, notice?: string) => void) | null = null
const listeners = new Set<() => void>()

export function subscribeOnline(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function setRemoteGameHandler(handler: ((game: GameState, notice?: string) => void) | null): void {
  remoteGameHandler = handler
}

function notify(): void {
  for (const listener of listeners) listener()
}

function setToken(next: string | null): void {
  token = next
  if (typeof localStorage !== 'undefined') {
    if (next) localStorage.setItem(TOKEN_KEY, next)
    else localStorage.removeItem(TOKEN_KEY)
  }
}

function authHeaders(): Record<string, string> {
  return {
    'X-FM-Lazy-Cup': '1',
    'X-FM-Slim': '1',
    ...(token ? { Authorization: `Bearer ${token}`, 'X-FM-Client': clientId } : {}),
  }
}

/**
 * 联机存档上传可达数百 KB，手机上行常在 20 秒边缘。共享存档改用 gzip 请求体，
 * 体积通常降到十分之一；浏览器不支持或压缩失败时静默回退明文，服务端两种都接受。
 */
async function encodeSaveUpload(json: string): Promise<{ body: BodyInit; headers: Record<string, string> }> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json', 'X-FM-Slim': '1' }
  if (typeof CompressionStream === 'undefined') return { body: json, headers }
  try {
    const compressed = new Blob([json]).stream().pipeThrough(new CompressionStream('gzip'))
    const body = await new Response(compressed).arrayBuffer()
    return { body, headers: { ...headers, 'Content-Encoding': 'gzip' } }
  } catch {
    return { body: json, headers }
  }
}

function challengeSyncKey(item: Pick<MatchRecord, 'id' | 'createdAt'>): string {
  return `${item.id}|${item.createdAt ?? 0}`
}

function isOfficialSeasonCupRecord(item: Pick<MatchRecord, 'mode' | 'cupId'>): boolean {
  return item.mode === 'cup' && Boolean(item.cupId?.startsWith('season-'))
}

function pickBetterRecord(a: MatchRecord, b: MatchRecord): MatchRecord {
  const diff = (b.createdAt ?? 0) - (a.createdAt ?? 0)
  if (diff !== 0) return diff > 0 ? b : a
  if (Boolean(a.detailDeferred) !== Boolean(b.detailDeferred)) return a.detailDeferred ? b : a
  return a
}

function dedupeChallengeRecords(records: MatchRecord[]): MatchRecord[] {
  const byId = new Map<string, MatchRecord>()
  for (const item of records) {
    if (!item?.id) continue
    const prev = byId.get(item.id)
    byId.set(item.id, prev ? pickBetterRecord(prev, item) : item)
  }
  return [...byId.values()]
}

function noteSyncedGame(game: GameState | null | undefined): void {
  syncedGame = game ?? null
  if (Array.isArray(game?.challengeHistory)) {
    for (const item of game.challengeHistory) {
      if (item?.id) syncedChallengeKeys.add(challengeSyncKey(item))
    }
  }
}

/** 联机 PUT /api/game 上传前瘦身：省略服务端本就权威覆盖的共享大字段，并将已入库挑战战报压为轻量引用。 */
function prepareUploadGame(game: GameState): GameState {
  const base = withoutDeferredCupPool(game.activeMatch?.preplayed ? { ...game, activeMatch: undefined } : game)
  if (!base.shared) return base
  const playerClub = base.world?.clubs?.find((club) => club.id === 'player')
  const slimWorld = base.world
    ? {
        seasonIndex: base.world.seasonIndex,
        playerDivisionId: base.world.playerDivisionId,
        clubs: playerClub
          ? [{ id: 'player', squadKey: playerClub.squadKey, ...(playerClub.formationId ? { formationId: playerClub.formationId } : {}) }]
          : [],
        divisions: [],
      }
    : undefined
  const slimChallenges = dedupeChallengeRecords(base.challengeHistory ?? []).map((item) => {
    if (isOfficialSeasonCupRecord(item) || syncedChallengeKeys.has(challengeSyncKey(item))) {
      return {
        id: item.id,
        createdAt: item.createdAt,
        ...(item.mode ? { mode: item.mode } : {}),
        ...(item.cupId ? { cupId: item.cupId } : {}),
        detailDeferred: true as const,
      }
    }
    return item
  })
  return {
    ...base,
    aiTeams: [],
    matchHistory: [],
    seasonHistory: [],
    appearances: undefined,
    reserveStars: undefined,
    season: { ...base.season, fixtures: [] },
    ...(slimWorld ? { world: slimWorld as unknown as GameState['world'] } : {}),
    challengeHistory: slimChallenges as unknown as GameState['challengeHistory'],
  }
}

/** 还原联机精简模式省略的本赛区重复赛程与对手底表字段，并合并已按需加载的杯赛名单和战报明细。 */
export function hydrateOnlineGame<T extends GameState | null | undefined>(game: T): T {
  if (!game) return game
  if (game.world?.divisions && game.season?.fixtures) {
    for (const division of game.world.divisions) {
      if (division.fixturesFromSeason) {
        division.fixtures = game.season.fixtures
        delete division.fixturesFromSeason
      }
    }
  }
  if (Array.isArray(game.aiTeams)) {
    for (const team of game.aiTeams) {
      if (!Array.isArray(team?.players)) continue
      for (const player of team.players) {
        if (!player || Object.isFrozen(player)) continue
        if (!player.baseAttrs && player.attrs) player.baseAttrs = { ...player.attrs }
        if (!player.basePositions && player.positions) player.basePositions = { ...player.positions }
        if (!player.basePersonality && player.personality) player.basePersonality = { ...player.personality }
        if (!player.baseDetailedPositions && player.detailedPositions) player.baseDetailedPositions = { ...player.detailedPositions }
      }
    }
  }
  applyLoadedCupSeason(game)
  applyLoadedMatchRecords(game)
  return game
}

function applyStatePatch(base: GameState, data: StatePatchResponse, options: { incremental?: boolean } = {}): GameState {
  const incremental = options.incremental === true
  const raw = (data.patch ?? {}) as Record<string, unknown>
  const {
    training, candidates, trainingBooksByPlayer, trainingAutoByPlayer,
    players, cards, cardDelete, trainingDelete, candidateDelete,
    trainingReset, trainingAutoReset, recovery: _recovery, ...top
  } = raw
  const next = { ...base, ...(top as Partial<GameState>) } as GameState & Record<string, unknown>
  const mergeRecord = <T>(current: Record<string, T> | undefined, updates: unknown, reset = false): Record<string, T> => {
    // 普通 SSE patch 携带的是完整 map；轻量操作回包才按 ID 合并。
    const result = reset || !incremental ? {} : { ...(current ?? {}) }
    if (updates && typeof updates === 'object' && !Array.isArray(updates)) {
      for (const [id, value] of Object.entries(updates as Record<string, T | null>)) {
        if (value === null) delete result[id]
        else result[id] = value
      }
    }
    return result
  }
  if (trainingReset || training !== undefined || Array.isArray(trainingDelete)) {
    next.training = mergeRecord<TrainingSession>(base.training, training, trainingReset === true)
    for (const id of Array.isArray(trainingDelete) ? trainingDelete : []) delete next.training[id]
  }
  if (candidates !== undefined || Array.isArray(candidateDelete)) {
    next.candidates = mergeRecord<Player>(base.candidates, candidates)
    for (const id of Array.isArray(candidateDelete) ? candidateDelete : []) delete next.candidates[id]
  }
  if (trainingBooksByPlayer !== undefined) next.trainingBooksByPlayer = mergeRecord<string[]>(base.trainingBooksByPlayer, trainingBooksByPlayer)
  if (trainingAutoByPlayer !== undefined || trainingAutoReset) {
    next.trainingAutoByPlayer = mergeRecord<NonNullable<GameState['trainingAutoByPlayer']>[string]>(base.trainingAutoByPlayer, trainingAutoByPlayer, trainingAutoReset === true)
  }
  if (Array.isArray(players)) {
    const updates = new Map<string, Record<string, unknown>>()
    for (const entry of players) {
      if (entry && typeof entry === 'object' && typeof (entry as Record<string, unknown>).id === 'string') {
        updates.set(String((entry as Record<string, unknown>).id), entry as Record<string, unknown>)
      }
    }
    if (updates.size) next.roster = base.roster.map((player) => {
      const update = updates.get(player.id)
      if (!update) return player
      const merged = { ...player, ...update } as Player & Record<string, unknown>
      if (update.unhappy === null) delete merged.unhappy
      if (update.recoveryAt === null) delete merged.recoveryAt
      return merged
    })
  }
  if (Array.isArray(cards)) {
    // 兼容旧服务端把完整 cards 数组放在 patch 里。
    next.cards = cards as GameState['cards']
  } else if (cards !== undefined || Array.isArray(cardDelete)) {
    const byId = incremental
      ? new Map((base.cards ?? []).map((card) => [card.id, card]))
      : new Map<string, PlayerCard>()
    if (cards && typeof cards === 'object') {
      for (const [id, value] of Object.entries(cards as Record<string, PlayerCard | null>)) {
        if (value === null) byId.delete(id)
        else byId.set(id, value)
      }
    }
    for (const id of Array.isArray(cardDelete) ? cardDelete : []) byId.delete(id)
    next.cards = [...byId.values()]
  }
  if (data.prepend?.matchHistory?.length) {
    const existing = new Set((next.matchHistory ?? []).map((item) => item.id))
    const fresh = data.prepend.matchHistory.filter((item) => !existing.has(item.id))
    next.matchHistory = [...fresh, ...(next.matchHistory ?? [])]
  }
  if (data.prepend?.challengeHistory?.length) {
    const existing = new Set((next.challengeHistory ?? []).map((item) => item.id))
    const fresh = data.prepend.challengeHistory.filter((item) => !existing.has(item.id))
    next.challengeHistory = [...fresh, ...(next.challengeHistory ?? [])]
  }
  if (data.remove?.length) {
    for (const key of data.remove) delete next[key]
  }
  return hydrateOnlineGame(next as GameState)
}
function clearSyncError(options: { clearInterruptedIfAdvanced?: boolean; clearNonInterrupted?: boolean } = {}): void {
  if (options.clearInterruptedIfAdvanced && interruptedSave && onlineState.revision > interruptedSave.baseRevision) {
    interruptedSave = null
  }
  if (saveConflictError || onlineState.error.includes('另一设备')) {
    onlineState.error = ''
    saveConflictError = false
    saveErrorRetryable = false
    return
  }
  if (options.clearNonInterrupted && onlineState.error && (!interruptedSave || interruptedSave.epoch !== sessionEpoch)) {
    onlineState.error = ''
    saveErrorRetryable = false
  }
}

function sameLiveMatchSnapshot(a: GameState | null, b: GameState): boolean {
  const ma = a?.activeMatch
  const mb = b.activeMatch
  if (!ma && !mb) return true
  if (!ma || !mb) return false
  if (ma.startedAt !== mb.startedAt || ma.preplayed !== mb.preplayed ||
      ma.liveTraceRev !== mb.liveTraceRev || ma.liveJobId !== mb.liveJobId ||
      ma.context?.cupFixtureId !== mb.context?.cupFixtureId || ma.context?.round !== mb.context?.round ||
      ma.context?.seed !== mb.context?.seed || ma.context?.isLeague !== mb.context?.isLeague) {
    return false
  }
  const sa = ma.liveShouts ?? []
  const sb = mb.liveShouts ?? []
  if (sa.length !== sb.length) return false
  for (let i = 0; i < sa.length; i++) {
    if (sa[i]?.id !== sb[i]?.id) return false
  }
  return true
}

function triggerResyncFromServer(): void {
  if (!token || !isOnlineMode() || resyncPending) return
  const epoch = sessionEpoch
  const startedRevision = onlineState.revision
  let supersededDuringFetch = false
  let fetchFailed = false
  const run = requestJson<CoachSnapshot & { game: GameState; revision: number }>('/api/game', { cache: 'no-store' }, 20_000)
    .then((current) => {
      if (epoch !== sessionEpoch || !isOnlineMode() || !current.game || !Number.isSafeInteger(current.revision)) return
      hydrateOnlineGame(current.game)
      if (current.clubCoaches) onlineState.clubCoaches = current.clubCoaches
      if (saving || pendingGame) {
        if (!deferredState || current.revision >= deferredState.revision) {
          deferredState = { type: 'state', revision: current.revision, game: current.game, clubCoaches: current.clubCoaches }
        }
        return
      }
      if (current.revision >= onlineState.revision) {
        resyncIncomplete = false
        deferredResync = false
        onlineState.revision = current.revision
        onlineState.lastSync = Date.now()
        noteSyncedGame(current.game)
        clearSyncError({ clearInterruptedIfAdvanced: true, clearNonInterrupted: true })
        remoteGameHandler?.(current.game)
        if (publicWorld && current.game.world?.seasonIndex !== publicWorld.seasonIndex) void refreshPublicWorld()
        notify()
      } else if (resyncIncomplete && onlineState.revision > startedRevision) {
        supersededDuringFetch = true
      }
    })
    .catch(() => {
      fetchFailed = true
      if (epoch === sessionEpoch && isOnlineMode()) resyncIncomplete = true
      // 留到下一次 SSE 或用户手动刷新。
    })
    .finally(() => {
      if (resyncPending === run) resyncPending = null
      if (!fetchFailed && ((supersededDuringFetch && resyncIncomplete) || deferredResync) && epoch === sessionEpoch && isOnlineMode() && !saving && !pendingGame) {
        deferredResync = false
        triggerResyncFromServer()
      }
    })
  resyncPending = run
}

let serverClockSynced = false

/** 对准服务器时钟：首次或大跨度跳变直接对齐，常规回包低通平滑吸收 RTT 抖动，避免直播时钟倒跳造成画面定格。 */
function syncServerClock(serverTime: unknown): void {
  if (typeof serverTime !== 'number' || !Number.isFinite(serverTime)) return
  const sample = serverTime - Date.now()
  if (!serverClockSynced || Math.abs(sample - marketState.serverOffset) > 10_000) {
    marketState.serverOffset = sample
    serverClockSynced = true
    return
  }
  const delta = sample - marketState.serverOffset
  marketState.serverOffset += Math.max(-80, Math.min(80, delta * 0.15))
}

const SLIM_ACTION_ENDPOINTS = new Set(['/api/training/start', '/api/cards/recycle', '/api/training/cancel-unfinished', '/api/training/settle-round'])

type ActionPatchResult = {
  revision: number
  baseRevision?: number
  patch?: Record<string, unknown>
  remove?: string[]
  patchComplete?: boolean
  game?: GameState
  resync?: boolean
  recovery?: Record<string, unknown>
}

const DEFAULT_CLIENT_BUILD_TOKEN = typeof __BUILD_TOKEN__ === 'string' ? __BUILD_TOKEN__ : 'dev'
let clientBuildToken = DEFAULT_CLIENT_BUILD_TOKEN

/** 仅测试使用：覆盖当前页面构建标识并重置更新提示状态。 */
export function setClientBuildTokenForTest(next: string): void {
  clientBuildToken = next
  onlineState.updateAvailable = false
  onlineState.serverBuildToken = null
}

/** 对比服务端构建标识：发版更新后提示旧标签页刷新，避免直播回放与服务端引擎版本不一致。 */
function syncServerBuild(serverBuildToken: unknown): void {
  if (typeof serverBuildToken !== 'string' || !serverBuildToken) return
  onlineState.serverBuildToken = serverBuildToken
  if (clientBuildToken !== 'dev' && serverBuildToken !== clientBuildToken && !onlineState.updateAvailable) {
    onlineState.updateAvailable = true
    notify()
  }
}

class OnlineTimeoutError extends Error {
  constructor() { super('服务器响应超时，请检查网络连接。') }
}

export class OnlineUncertainError extends Error {}

async function withRequestTimeout<T>(ms: number, request: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(new OnlineTimeoutError()), ms)
  try {
    return await request(controller.signal)
  } catch (error) {
    controller.signal.throwIfAborted()
    throw error
  } finally {
    clearTimeout(timer)
  }
}

class HttpError extends Error {
  status: number
  payload?: Record<string, unknown>
  constructor(message: string, status: number, payload?: Record<string, unknown>) {
    super(message)
    this.status = status
    this.payload = payload
  }
}

function interruptedRequest(error: unknown): boolean {
  return error instanceof OnlineTimeoutError || error instanceof TypeError ||
    (error instanceof HttpError && [408, 502, 503, 504, 520, 521, 522, 523, 524].includes(error.status))
}

/** 判断批量培养联机调用的报错是否属于可自动同步重试的瞬断/版本滞后错误。 */
export function isBatchRetryableOnlineError(error: unknown): boolean {
  if (error instanceof TrainingSettlementClosedError) return false
  if (error instanceof OnlineUncertainError) return true
  if (interruptedRequest(error)) return true
  if (error instanceof HttpError) {
    if (error.status === 409) return error.payload?.settlementClosed !== true
    return error.status >= 500
  }
  return false
}

async function requestJson<T>(url: string, init?: RequestInit, timeoutMs?: number): Promise<T> {
  const request = async (signal = init?.signal) => {
    const response = await fetch(url, { ...init, signal, headers: { ...(init?.headers ?? {}), ...authHeaders() } })
    const data = await response.json().catch(() => ({}))
    signal?.throwIfAborted()
    syncServerClock((data as { serverTime?: unknown } | null)?.serverTime)
    syncServerBuild((data as { buildToken?: unknown } | null)?.buildToken)
    if (!response.ok) {
      const payload = data && typeof data === 'object' ? (data as Record<string, unknown>) : undefined
      throw new HttpError((payload?.error as string | undefined) ?? `请求失败 (${response.status})`, response.status, payload)
    }
    return data as T
  }
  return timeoutMs ? withRequestTimeout(timeoutMs, request) : request()
}

function clearAITransferMarket(): void {
  aiTransferRequest++
  Object.assign(aiTransferMarket, { offers: [], loading: false, loaded: false, error: '' })
}

/** 重新读取全世界 AI 报价；交易时服务器仍会复核球队、球员和价格。 */
export async function refreshAITransferMarket(): Promise<void> {
  if (!isOnlineMode()) return
  const request = ++aiTransferRequest
  const user = onlineState.user?.id
  aiTransferMarket.loading = true
  aiTransferMarket.error = ''
  notify()
  try {
    const data = await requestJson<{ offers: AITransferOffer[] }>('/api/transfer/ai-offers')
    if (request !== aiTransferRequest || !isOnlineMode() || onlineState.user?.id !== user) return
    aiTransferMarket.offers = data.offers
    aiTransferMarket.loaded = true
  } catch (error) {
    if (request !== aiTransferRequest) return
    aiTransferMarket.error = error instanceof Error ? error.message : '市场加载失败'
  } finally {
    if (request === aiTransferRequest) { aiTransferMarket.loading = false; notify() }
  }
}

/** 赛后 2D 重看：开球时的引擎初始状态（只给参赛的教练，比赛公布之后才有）。 */
export async function fetchMatchReplay(matchId: string): Promise<{ engineState: unknown; homeAway: 'home' | 'away'; durationSeconds: number; playbackSeconds?: number; liveTraceRev?: string }> {
  return requestJson(`/api/match/replay?id=${encodeURIComponent(matchId)}`)
}

/** 联机直播/赛后回放：拉取服务端权威 2D 轨迹窗口元数据（直播期间防剧透裁剪）。 */
export async function fetchLiveTraceMeta(matchId: string, full = false, spectate = false): Promise<TraceWindowMeta> {
  return requestJson<TraceWindowMeta>(`/api/match/live-trace?id=${encodeURIComponent(matchId)}${full ? '&full=1' : ''}${spectate ? '&spectate=1' : ''}`)
}

/** 联机直播/赛后回放：拉取单个预压缩二进制轨迹块（浏览器自动解压 gzip；若服务端已重算新版本返回 stale）。 */
export async function fetchLiveTraceChunk(
  matchId: string,
  chunkIndex: number,
  rev?: string,
  spectate = false,
): Promise<{ status: 'ok'; bytes: Uint8Array; rev?: string } | { status: 'stale'; rev?: string }> {
  const qs = new URLSearchParams({ id: matchId, chunk: String(chunkIndex) })
  if (rev) qs.set('rev', rev)
  if (spectate) qs.set('spectate', '1')
  const response = await fetch(`/api/match/live-trace-chunk?${qs.toString()}`, { headers: authHeaders() })
  if (response.status === 409) {
    const payload = await response.json().catch(() => ({})) as { rev?: string }
    return { status: 'stale', rev: typeof payload.rev === 'string' ? payload.rev : undefined }
  }
  if (!response.ok) {
    const payload = await response.json().catch(() => ({})) as { error?: string }
    throw new HttpError(payload.error ?? `轨迹块请求失败 (${response.status})`, response.status, payload as Record<string, unknown>)
  }
  const bytes = new Uint8Array(await response.arrayBuffer())
  const headerRev = response.headers.get('x-fm-trace-rev') ?? undefined
  return { status: 'ok', bytes, rev: headerRev }
}

/** 杯赛签表里的观战入口：只返回至少一方由真人执教的场次。 */
export async function fetchSpectateList(): Promise<SpectateListResponse> {
  return requestJson<SpectateListResponse>('/api/spectate/list')
}

export async function fetchSpectateInfo(matchId: string): Promise<SpectateInfoResponse> {
  return requestJson<SpectateInfoResponse>(`/api/spectate/info?id=${encodeURIComponent(matchId)}`)
}

/** 轻量状态接口：带版本和游标时只取新增比分/解说，进场时取当前窗口和下一片段所需元数据。 */
export async function fetchSpectateState(
  matchId: string,
  options: { sinceRev?: string; sinceLog?: number; sinceCommentary?: number; sinceFrame?: number } = {},
): Promise<SpectateStateResponse> {
  const qs = new URLSearchParams({ id: matchId })
  if (options.sinceRev) qs.set('sinceRev', options.sinceRev)
  if (options.sinceLog !== undefined) qs.set('sinceLog', String(options.sinceLog))
  if (options.sinceCommentary !== undefined) qs.set('sinceCommentary', String(options.sinceCommentary))
  if (options.sinceFrame !== undefined) qs.set('sinceFrame', String(options.sinceFrame))
  return requestJson<SpectateStateResponse>(`/api/spectate/state?${qs.toString()}`)
}

export async function subscribeSpectate(matchId: string): Promise<{ ok: true; status: string; messages: SpectateDanmaku[]; serverTime: number }> {
  return requestJson('/api/spectate/subscribe', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ matchId, client: clientId }),
  })
}

export async function unsubscribeSpectate(matchId: string): Promise<void> {
  try {
    await requestJson('/api/spectate/unsubscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ matchId, client: clientId }),
    })
  } catch {
    // 断线/离场时服务端会在 SSE 清理里取消订阅，这里不阻塞页面切换。
  }
}

export async function sendSpectateDanmaku(matchId: string, text: string): Promise<{ ok: true; message: SpectateDanmaku; messages: SpectateDanmaku[]; serverTime: number }> {
  return requestJson('/api/spectate/danmaku', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ matchId, text }),
  }, ACTION_TIMEOUT_MS)
}

export async function registerOnline(
  username: string,
  password: string,
  extra: { inviteCode?: string; turnstileToken?: string; clubId?: string } = {},
): Promise<AuthResponse> {
  const data = await requestJson<AuthResponse>('/api/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username,
      password,
      ...(extra.inviteCode ? { inviteCode: extra.inviteCode } : {}),
      ...(extra.turnstileToken ? { turnstileToken: extra.turnstileToken } : {}),
      ...(extra.clubId ? { clubId: extra.clubId } : {}),
    }),
  })
  acceptSession(data)
  return data
}

export async function loginOnline(username: string, password: string): Promise<AuthResponse> {
  const data = await requestJson<AuthResponse>('/api/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  })
  acceptSession(data)
  return data
}

export type UpdateCredentialsResult = {
  ok: true
  user: OnlineUser
  usernameChanged: boolean
  passwordChanged: boolean
  token?: string
}

export async function updateAccountCredentialsOnline(payload: {
  currentPassword: string
  username?: string
  newPassword?: string
}): Promise<UpdateCredentialsResult> {
  const data = await requestJson<UpdateCredentialsResult>('/api/account/credentials', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  }, ACTION_TIMEOUT_MS)
  onlineState.user = data.user
  if (data.token) {
    setToken(data.token)
    connectEvents()
  }
  notify()
  return data
}

function resetOnlineSessionBuffers(clearSynced = false): void {
  interruptedSave = null
  saveConflictError = false
  saveErrorRetryable = false
  pendingSingleTraining = null
  deferredState = null
  deferredPatches = []
  deferredResync = false
  resyncIncomplete = false
  if (clearSynced) {
    syncedGame = null
    serverClockSynced = false
  }
  pendingBatchTraining = null
  syncedChallengeKeys.clear()
  loadedMatchRecords.clear()
  playerCareerCache.clear()
  playerCareerInFlight.clear()
  matchRecordRequests.clear()
}

export async function logoutOnline(): Promise<void> {
  ++sessionEpoch
  await flushOnlineNow()
  try {
    await requestJson('/api/logout', { method: 'POST' })
  } catch {
    // 离线退出也要清掉本地令牌。
  }
  clearEventReconnect()
  eventSource?.close()
  eventSource = null
  resetSpectateStore()
  resetOnlineSessionBuffers(true)
  setRemoteSaver(null)
  setToken(null)
  onlineState.status = 'offline'
  onlineState.user = null
  onlineState.clubCoaches = null
  onlineState.connected = false
  onlineState.revision = 0
  onlineState.error = ''
  onlineState.restartNotice = null
  onlineState.poll = null
  Object.assign(marketState, { pool: [], auctions: [], log: [], version: 0 })
  clearAITransferMarket()
  Object.assign(chatState, { messages: [], unread: 0, mentionUnread: 0, mentionClubs: [], sending: false })
  ++publicWorldRequest
  publicWorld = null
  pushedClubCosmetics.clear()
  notify()
}

async function restoreSession(): Promise<GameState | null> {
  if (!token) return null
  ++sessionEpoch
  ++publicWorldRequest
  publicWorld = null
  pushedClubCosmetics.clear()
  resetOnlineSessionBuffers(false)
  onlineState.clubCoaches = null
  onlineState.status = 'connecting'
  notify()
  try {
    const snapshot = await requestJson<CoachSnapshot & { user?: OnlineUser; game: GameState; revision: number; poll?: PollClientView | null }>('/api/game', { cache: 'no-store' }, 30_000)
    if (!snapshot.game || !Number.isSafeInteger(snapshot.revision)) throw new Error('服务器返回的存档无效，请重试。')
    hydrateOnlineGame(snapshot.game)
    // 滚动更新期间旧服务端尚未在快照里附带账号信息。
    onlineState.user = snapshot.user ?? (await requestJson<{ user: OnlineUser }>('/api/me', undefined, ACTION_TIMEOUT_MS)).user
    applyTrainingCheckpoint(snapshot.game, onlineState.user?.id)
    onlineState.clubCoaches = snapshot.clubCoaches ?? null
    onlineState.poll = snapshot.poll ?? null
    onlineState.revision = snapshot.revision
    noteSyncedGame(snapshot.game)
    onlineState.error = ''
    onlineState.status = 'online'
    onlineState.lastSync = Date.now()
    setRemoteSaver(queueSave)
    connectEvents()
    notify()
    return snapshot.game
  } catch (error) {
    onlineState.status = 'offline'
    onlineState.error = error instanceof Error ? error.message : '连接服务器失败'
    if (onlineState.error.includes('请先登录')) {
      setToken(null)
      onlineState.user = null
    }
    notify()
    return null
  }
}

function acceptSession(data: AuthResponse): void {
  ++sessionEpoch
  ++publicWorldRequest
  publicWorld = null
  pushedClubCosmetics.clear()
  resetOnlineSessionBuffers(false)
  clearAITransferMarket()
  hydrateOnlineGame(data.game)
  setToken(data.token)
  onlineState.clubCoaches = data.clubCoaches ?? null
  onlineState.poll = data.poll ?? null
  onlineState.user = data.user
  applyTrainingCheckpoint(data.game, data.user.id)
  onlineState.revision = data.revision
  noteSyncedGame(data.game)
  onlineState.status = 'online'
  onlineState.connected = false
  onlineState.error = ''
  onlineState.lastSync = Date.now()
  setRemoteSaver(queueSave)
  connectEvents()
  notify()
}

function connectEvents(): void {
  if (!token || typeof EventSource === 'undefined') return
  clearEventReconnect()
  eventSource?.close()
  const epoch = sessionEpoch
  const closedState = typeof EventSource.CLOSED === 'number' ? EventSource.CLOSED : 2
  const params = new URLSearchParams({
    token,
    client: clientId,
    lazyCup: '1',
    slim: '1',
    delta: '1',
  })
  if (spectateStore.active && spectateStore.matchId) params.set('spectate', spectateStore.matchId)
  if (syncedGame && Number.isSafeInteger(onlineState.revision) && onlineState.revision > 0) {
    params.set('sinceRevision', String(onlineState.revision))
    params.set('hasLive', syncedGame.activeMatch?.preplayed ? '1' : '0')
    if (syncedGame.activeMatch?.preplayed) {
      params.set('liveShouts', (syncedGame.activeMatch.liveShouts ?? []).map((item) => item.id).join(','))
      params.set('liveTraceRev', syncedGame.activeMatch.liveTraceRev ?? '')
    }
  }
  const source = new EventSource(`/api/events?${params.toString()}`)
  eventSource = source
  source.onopen = () => {
    if (epoch !== sessionEpoch || source !== eventSource) return
    eventReconnectDelayMs = 3_000
    if (pushedClubCosmetics.size) pushedClubCosmetics.clear()
    if (publicWorld) void refreshPublicWorld()
    if (viewedClub) void refreshPublicClub(viewedClub.requested).catch(() => {})
    onlineState.connected = true
    // 自动重连后重新登记当前观战房间（查询参数覆盖首次连接，这里保证运行中换场）。
    if (spectateStore.active && spectateStore.matchId) {
      void subscribeSpectate(spectateStore.matchId).then((res) => {
        mergeSpectateDanmaku(res.messages)
        notify()
      }).catch(() => {})
    }
    notify()
  }
  source.onerror = () => {
    if (epoch !== sessionEpoch || source !== eventSource) return
    onlineState.connected = false
    notify()
    // Nginx/Cloudflare 返回 400/502/503 会将原生 EventSource 置为 CLOSED 并停止自动重连，需手动退避拉起。
    if (source.readyState === closedState && onlineState.status === 'online' && token) {
      source.close()
      eventSource = null
      clearEventReconnect()
      const delay = eventReconnectDelayMs
      eventReconnectDelayMs = Math.min(30_000, eventReconnectDelayMs * 2)
      eventReconnectTimer = setTimeout(() => {
        eventReconnectTimer = null
        if (epoch === sessionEpoch && token && onlineState.status === 'online' && !eventSource) connectEvents()
      }, delay)
    }
  }
  source.onmessage = (event) => {
    try {
      const parsed = JSON.parse(event.data) as SsePayload
      if (parsed.type === 'market') {
        applyMarket(parsed as MarketMessage)
        return
      }
      if (parsed.type === 'club-cosmetics') {
        if (typeof parsed.clubId !== 'string') return
        const cosmetics = publicClubCosmetics(parsed)
        pushedClubCosmetics.set(parsed.clubId, cosmetics)
        if (publicWorld) publicWorld = { ...publicWorld, clubs: publicWorld.clubs.map(club =>
          club.id === parsed.clubId ? applyPublicCosmetics(club, cosmetics) : club) }
        if (viewedClub?.club.id === parsed.clubId) viewedClub.club = applyPublicCosmetics(viewedClub.club, cosmetics)
        notify()
        return
      }
      if (parsed.type === 'chat') {
        applyChat(parsed as ChatSseMessage)
        return
      }
      if (parsed.type === 'spectate-danmaku') {
        if (parsed.matchId === spectateStore.matchId) {
          mergeSpectateDanmaku([parsed.message])
          notify()
        }
        return
      }
      if (parsed.type === 'spectate-end') {
        if (parsed.matchId === spectateStore.matchId && spectateStore.broadcast) {
          spectateStore.broadcast = { ...spectateStore.broadcast, status: 'finished', finished: true }
          spectateStore.status = 'finished'
          notify()
        }
        return
      }
      if (parsed.type === 'account' && parsed.user) {
        onlineState.user = parsed.user
        notify()
        return
      }
      if (parsed.type === 'restart-notice') {
        syncServerClock(parsed.serverTime)
        syncServerBuild(parsed.buildToken)
        onlineState.restartNotice = parsed.notice ?? null
        notify()
        return
      }
      if (parsed.type === 'poll') {
        syncServerClock(parsed.serverTime)
        syncServerBuild(parsed.buildToken)
        applyIncomingPoll(parsed.poll)
        if (onlineState.poll?.resultsVisible && !onlineState.poll.myVote && onlineState.poll.isOpen) {
          void refreshPollOnline().catch(() => {})
        }
        notify()
        return
      }
      if (parsed.type === 'auth-revoked') {
        ++sessionEpoch
        if (saveTimer !== null) {
          clearTimeout(saveTimer)
          saveTimer = null
        }
        pendingGame = null
        resetOnlineSessionBuffers(false)
        clearEventReconnect()
        eventSource?.close()
        eventSource = null
        setRemoteSaver(null)
        setToken(null)
        onlineState.status = 'offline'
        onlineState.user = null
        onlineState.clubCoaches = null
        onlineState.connected = false
        onlineState.revision = 0
        onlineState.poll = null
        onlineState.error = parsed.reason || '登录状态已失效，请重新登录'
        notify()
        return
      }
      if (parsed.type === 'state-sync') {
        syncServerClock(parsed.serverTime)
        syncServerBuild(parsed.buildToken)
        if (parsed.revision < onlineState.revision) return
        if (parsed.clubCoaches) onlineState.clubCoaches = parsed.clubCoaches
        onlineState.lastSync = Date.now()
        onlineState.connected = true
        if (parsed.revision > onlineState.revision || resyncIncomplete) {
          if (parsed.source === clientId && (saving || inFlightActionCount > 0)) {
            // 本端刚刚提交的保存/轻量操作 HTTP 响应仍在路上，跳过抢跑整档 GET，等本端回包应用轻量补丁。
          } else if (saving || pendingGame) {
            // 服务端版本已高于本地已确认快照时不能只推进版本号，避免后续保存拿旧快照覆盖服务端状态。
            deferredResync = true
          } else {
            triggerResyncFromServer()
          }
        }
        notify()
        return
      }
      if (parsed.type === 'state-stale') {
        syncServerClock(parsed.serverTime)
        syncServerBuild(parsed.buildToken)
        if (parsed.clubCoaches) onlineState.clubCoaches = parsed.clubCoaches
        onlineState.connected = true
        if (parsed.revision > onlineState.revision || !syncedGame || resyncIncomplete) {
          if (saving || pendingGame) deferredResync = true
          else triggerResyncFromServer()
        }
        notify()
        return
      }
      if (parsed.type === 'state-patch') {
        syncServerClock(parsed.serverTime)
        syncServerBuild(parsed.buildToken)
        if (parsed.revision < onlineState.revision) return
        // 同一版本、基于旧基线的迟到补丁已经被当前版本覆盖；不能因此再拉整档。
        if (parsed.revision === onlineState.revision && parsed.baseRevision !== onlineState.revision) {
          notify()
          return
        }
        if (parsed.clubCoaches) onlineState.clubCoaches = parsed.clubCoaches
        onlineState.lastSync = Date.now()
        onlineState.connected = true
        if (parsed.source === clientId) {
          if (parsed.revision > onlineState.revision) {
            if (saving || pendingGame) {
              deferredResync = true
            } else if (!resyncIncomplete && syncedGame && parsed.baseRevision === onlineState.revision) {
              const next = applyStatePatch(syncedGame, parsed)
              noteSyncedGame(next)
              onlineState.revision = parsed.revision
              clearSyncError({ clearInterruptedIfAdvanced: true, clearNonInterrupted: true })
              remoteGameHandler?.(next)
            } else {
              triggerResyncFromServer()
            }
          }
          notify()
          return
        }
        if (saving || pendingGame) {
          deferredPatches.push(parsed)
          notify()
          return
        }
        if (!syncedGame || resyncIncomplete || parsed.baseRevision !== onlineState.revision) {
          triggerResyncFromServer()
          notify()
          return
        }
        const next = applyStatePatch(syncedGame, parsed)
        noteSyncedGame(next)
        onlineState.revision = parsed.revision
        clearSyncError({ clearInterruptedIfAdvanced: true, clearNonInterrupted: true })
        remoteGameHandler?.(next)
        if (publicWorld && next.world?.seasonIndex !== publicWorld.seasonIndex) void refreshPublicWorld()
        notify()
        return
      }
      const data = parsed as StateResponse
      if (data.type !== 'state' || !data.game) return
      syncServerClock(data.serverTime)
      syncServerBuild(data.buildToken)
      if (data.revision < onlineState.revision) return
      hydrateOnlineGame(data.game)
      if (data.clubCoaches) onlineState.clubCoaches = data.clubCoaches
      onlineState.lastSync = Date.now()
      onlineState.connected = true
      if (data.source !== clientId && (saving || pendingGame)) {
        // 尚未应用的推送不能先提高本地版本，否则保存结束时会把它当作旧档丢掉。
        if (!deferredState || data.revision >= deferredState.revision) deferredState = data
        deferredPatches = []
      } else {
        const sameRevision = data.revision === onlineState.revision
        const canSkipOverwrite = sameRevision && !resyncIncomplete && !!syncedGame && !saveConflictError && !onlineState.error.includes('另一设备') && sameLiveMatchSnapshot(syncedGame, data.game)
        onlineState.revision = data.revision
        if (canSkipOverwrite) {
          if (data.source !== clientId) clearSyncError({ clearInterruptedIfAdvanced: true, clearNonInterrupted: true })
        } else {
          resyncIncomplete = false
          noteSyncedGame(data.game)
          if (data.source !== clientId) {
            clearSyncError({ clearInterruptedIfAdvanced: true, clearNonInterrupted: true })
            remoteGameHandler?.(data.game)
          }
        }
      }
      if (publicWorld && data.game.world?.seasonIndex !== publicWorld.seasonIndex) void refreshPublicWorld()
      notify()
    } catch {
      // 忽略心跳或损坏消息。
    }
  }
}

function applyMarket(data: MarketMessage): void {
  const previous = marketState.auctions
  const previousLog = marketState.log
  marketState.auctions = data.auctions
  marketState.log = data.log
  syncServerClock(data.serverTime)
  for (const listener of marketListeners) listener(previous, previousLog)
  if (data.version !== marketState.version) void refreshMarketPool()
  notify()
}

/** 球员池比较大，只在它变了的时候才拉。 */
async function refreshMarketPool(): Promise<void> {
  try {
    const data = await requestJson<MarketMessage & { pool: Player[] }>('/api/market')
    marketState.pool = data.pool
    marketState.version = data.version
    notify()
  } catch {
    // 下一条市场消息还会再试。
  }
}

function applyChat(data: ChatSseMessage): void {
  syncServerClock(data.serverTime)
  if (data.mode === 'snapshot') {
    chatState.messages = Array.isArray(data.messages)
      ? data.messages.filter(isValidChatMessage).slice(-CHAT_HISTORY_LIMIT)
      : []
    const seenAt = readChatSeenAt()
    if (seenAt <= 0) {
      writeChatSeenAt(Math.max(chatState.messages.at(-1)?.at ?? 0, serverNow()))
      chatState.unread = 0
      chatState.mentionUnread = 0
    } else {
      const me = onlineState.user?.id
      const unread = chatState.messages.filter(item => item.at > seenAt && item.accountId !== me)
      chatState.unread = unread.length
      chatState.mentionUnread = unread.filter(item => item.mentions?.some(mention => mention.accountId === me)).length
    }
    for (const listener of chatListeners) listener({ kind: 'snapshot' })
    notify()
    return
  }
  if (data.mode === 'append' && isValidChatMessage(data.message)) {
    const alreadyHad = chatState.messages.some((item) => item.id === data.message.id)
    chatState.messages = appendChatMessage(chatState.messages, data.message, CHAT_HISTORY_LIMIT)
    if (!alreadyHad) {
      const me = onlineState.user?.id
      if (data.message.accountId !== me) {
        chatState.unread = Math.min(CHAT_HISTORY_LIMIT, chatState.unread + 1)
        if (data.message.mentions?.some(mention => mention.accountId === me)) {
          chatState.mentionUnread = Math.min(CHAT_HISTORY_LIMIT, chatState.mentionUnread + 1)
        }
      }
      for (const listener of chatListeners) listener({ kind: 'append', added: data.message })
    }
    notify()
  }
}

export async function refreshChatOnline(): Promise<void> {
  if (onlineState.status !== 'online') return
  try {
    const data = await requestJson<{ messages: ChatMessage[]; serverTime?: number }>('/api/chat')
    applyChat({ type: 'chat', mode: 'snapshot', messages: data.messages, serverTime: data.serverTime ?? serverNow() })
  } catch {
    // 网络暂时中断时保留本地消息列表。
  }
}

function applyIncomingPoll(incoming: PollClientView | PollBroadcastSummary | PollPublicSummary | null | undefined): void {
  if (incoming === null) {
    onlineState.poll = null
    return
  }
  if (!incoming || typeof incoming !== 'object') return
  const current = onlineState.poll
  if (current && current.pollId === incoming.pollId && incoming.version < current.version) return
  if ('myVote' in incoming) {
    onlineState.poll = incoming
    return
  }
  const prevVote = current?.pollId === incoming.pollId ? current.myVote : null
  const resultsVisible = 'resultsVisible' in incoming
    ? (incoming.resultsVisible || Boolean(prevVote) || !incoming.isOpen)
    : (Boolean(prevVote) || !incoming.isOpen)
  const counts = 'resultsVisible' in incoming && !incoming.resultsVisible && current?.pollId === incoming.pollId && current.resultsVisible
    ? current.counts
    : incoming.counts
  onlineState.poll = { ...incoming, counts, resultsVisible, myVote: prevVote }
}

export async function refreshPollOnline(): Promise<PollClientView | null> {
  if (!isOnlineMode()) return null
  const data = await requestJson<{ poll: PollClientView | null }>('/api/poll', { cache: 'no-store' }, ACTION_TIMEOUT_MS)
  applyIncomingPoll(data.poll ?? null)
  notify()
  return onlineState.poll
}

export async function submitPollVoteOnline(
  pollId: string,
  optionId: SchedulePollOptionId,
  comment: string,
): Promise<{ updated: boolean; poll: PollClientView | null }> {
  const data = await requestJson<{ ok: boolean; updated: boolean; poll: PollClientView | null }>('/api/poll/vote', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pollId, optionId, comment }),
  }, ACTION_TIMEOUT_MS)
  applyIncomingPoll(data.poll ?? null)
  notify()
  return { updated: Boolean(data.updated), poll: onlineState.poll }
}

const PLAYER_CAREER_CACHE_TTL_MS = 30_000
const playerCareerCache = new Map<string, { data: PlayerCareerResponse; fetchedAt: number }>()
const playerCareerInFlight = new Map<string, Promise<PlayerCareerResponse | null>>()

export function cachedPlayerCareer(playerId: string): PlayerCareerResponse | null {
  return playerCareerCache.get(playerId)?.data ?? null
}

export async function fetchPlayerCareerOnline(playerId: string, force = false): Promise<PlayerCareerResponse | null> {
  if (!isOnlineMode() || !playerId) return null
  const cached = playerCareerCache.get(playerId)
  if (!force && cached && Date.now() - cached.fetchedAt < PLAYER_CAREER_CACHE_TTL_MS) {
    return cached.data
  }
  const existing = playerCareerInFlight.get(playerId)
  if (existing) return existing
  const epoch = sessionEpoch
  const run = requestJson<PlayerCareerResponse>(
    `/api/player/career?id=${encodeURIComponent(playerId)}`,
    { cache: 'no-store' },
    ACTION_TIMEOUT_MS,
  )
    .then((data) => {
      if (epoch !== sessionEpoch || !data || data.playerId !== playerId) return null
      if (playerCareerCache.size >= 120 && !playerCareerCache.has(playerId)) {
        const oldestKey = playerCareerCache.keys().next().value
        if (oldestKey) playerCareerCache.delete(oldestKey)
      }
      playerCareerCache.set(playerId, { data, fetchedAt: Date.now() })
      notify()
      return data
    })
    .catch(() => null)
    .finally(() => {
      if (playerCareerInFlight.get(playerId) === run) playerCareerInFlight.delete(playerId)
    })
  playerCareerInFlight.set(playerId, run)
  return run
}

export async function searchChatMentionsOnline(query: string, signal: AbortSignal): Promise<string[]> {
  if (!isOnlineMode()) return []
  const epoch = sessionEpoch
  const data = await requestJson<{ clubNames: string[] }>(`/api/chat/mentions?q=${encodeURIComponent(query)}`, { signal })
  if (epoch !== sessionEpoch || !Array.isArray(data.clubNames)) return []
  return data.clubNames.filter(name => typeof name === 'string' && isChatClubMentionName(name))
}

export async function sendChatOnline(text: string, share?: ChatShareRequest): Promise<{ message: ChatMessage; assistantNotice?: string }> {
  const epoch = sessionEpoch
  chatState.sending = true
  notify()
  try {
    if (share) await flushOnlineNow()
    if (epoch !== sessionEpoch) throw new Error('联机会话已变化')
    const data = await requestJson<{ message: ChatMessage; assistantNotice?: string; messages?: ChatMessage[] }>('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(share ? { text, share } : { text }),
    })
    if (epoch !== sessionEpoch) throw new Error('联机会话已变化')
    const incoming = Array.isArray(data.messages) && data.messages.some(item => item.id === data.message.id)
      ? data.messages.filter(isValidChatMessage)
      : [data.message]
    const seenIds = new Set(chatState.messages.map((item) => item.id))
    const appended: ChatMessage[] = []
    for (const msg of incoming) {
      chatState.messages = appendChatMessage(chatState.messages, msg, CHAT_HISTORY_LIMIT)
      if (!seenIds.has(msg.id)) {
        seenIds.add(msg.id)
        appended.push(msg)
      }
    }
    markChatSeen()
    for (const msg of appended) {
      for (const listener of chatListeners) listener({ kind: 'append', added: msg })
    }
    if (!onlineState.connected && text.includes(CHAT_ASSISTANT_NAME) && /[@＠]/.test(text) && !incoming.some(msg => msg.accountId === CHAT_ASSISTANT_ID && msg.at >= data.message.at)) {
      if (!eventSource && token) connectEvents()
      setTimeout(() => { if (epoch === sessionEpoch && !onlineState.connected) void refreshChatOnline() }, 2_000)
      setTimeout(() => { if (epoch === sessionEpoch && !onlineState.connected) void refreshChatOnline() }, 8_000)
    }
    return data
  } finally {
    if (epoch === sessionEpoch) {
      chatState.sending = false
      notify()
    }
  }
}

export async function bidOnline(playerId: string, amount: number): Promise<void> {
  await flushOnlineNow()
  const data = await requestJson<MarketMessage>('/api/market/bid', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ playerId, amount }),
  })
  applyMarket(data)
}

function scheduleSave(): void {
  if (saveTimer !== null) window.clearTimeout(saveTimer)
  saveTimer = window.setTimeout(() => {
    saveTimer = null
    void flushSave()
  }, pendingSaveDelayMs)
}

function queueSave(game: GameState, delayMs = 250): void {
  if (!token) return
  const hadPending = pendingGame !== null
  pendingGame = structuredClone(game)
  pendingRevision = onlineState.revision
  // 已有更紧急的保存（如终场 0ms 立即落盘）时，紧随其后的普通页面切换不能把计时器推迟回 250ms。
  pendingSaveDelayMs = hadPending ? Math.min(pendingSaveDelayMs, delayMs) : delayMs
  scheduleSave()
}

export function hasPendingOnlineSave(): boolean {
  return !!(pendingGame || saving)
}

async function flushSave(): Promise<'conflict' | void> {
  if (saving) {
    await saveFinished
    return
  }
  const epoch = sessionEpoch
  // 后台轻量操作（如批量培养开训/结算）在途时先等其回包并把增量补丁合入 pendingGame，
  // 避免 PUT /api/game 与 POST 携带同一 baseRevision 对撞 409 回滚已结束的本地挑战。
  while (inFlightActionWaiters.size > 0 && epoch === sessionEpoch && isOnlineMode()) {
    await Promise.all([...inFlightActionWaiters])
  }
  if (epoch !== sessionEpoch || !isOnlineMode()) return
  if (saving) {
    await saveFinished
    return
  }
  if (!token || !pendingGame) return
  if (saveTimer !== null) {
    window.clearTimeout(saveTimer)
    saveTimer = null
  }
  saving = true
  let finishSave!: () => void
  saveFinished = new Promise<void>((resolve) => { finishSave = resolve })
  const game = pendingGame
  const baseRevision = pendingRevision
  pendingGame = null
  try {
    // 联赛直播回放、服务端权威共享字段与已入库挑战战报不重复上传，避免大存档触发 413。
    const json = JSON.stringify({ game: prepareUploadGame(game), baseRevision })
    const upload = game.shared
      ? await encodeSaveUpload(json)
      : { body: json, headers: { 'Content-Type': 'application/json', 'X-FM-Slim': '1' } }
    if (epoch !== sessionEpoch || !isOnlineMode()) return
    const result = await requestJson<{ ok: boolean; revision: number; updatedAt: number; resync?: boolean; patchComplete?: boolean; baseRevision?: number; patch?: Record<string, unknown> }>('/api/game', {
      method: 'PUT',
      headers: upload.headers,
      body: upload.body,
    }, SAVE_TIMEOUT_MS)
    if (epoch !== sessionEpoch || !isOnlineMode()) return
    interruptedSave = null
    if (result.resync === true || result.patchComplete === false) {
      deferredResync = true
      resyncIncomplete = true
      if (result.revision >= onlineState.revision) {
        if (pendingGame && pendingRevision === baseRevision) pendingRevision = result.revision
        onlineState.revision = Math.max(onlineState.revision, result.revision)
        onlineState.lastSync = result.updatedAt
        onlineState.error = ''
        saveConflictError = false
        saveErrorRetryable = false
      }
      return
    }
    if (result.revision < onlineState.revision) return
    let savedGame = game
    if (result.patch) {
      savedGame = applyStatePatch(game, {
        type: 'state-patch',
        baseRevision: result.baseRevision ?? baseRevision,
        revision: result.revision,
        patch: result.patch,
      }, { incremental: true })
    }
    if (pendingGame && pendingRevision === baseRevision) {
      pendingGame = result.patch
        ? applyStatePatch(pendingGame, { type: 'state-patch', baseRevision: result.baseRevision ?? baseRevision, revision: result.revision, patch: result.patch }, { incremental: true })
        : pendingGame
      pendingRevision = result.revision
    }
    onlineState.revision = Math.max(onlineState.revision, result.revision)
    noteSyncedGame(savedGame)
    onlineState.lastSync = result.updatedAt
    onlineState.error = ''
    saveConflictError = false
    saveErrorRetryable = false
    if (result.patch) remoteGameHandler?.(pendingGame ?? savedGame)
  } catch (error) {
    if (epoch !== sessionEpoch || !isOnlineMode()) return
    // 保存失败不等于退出联机会话；保留服务器球队快照，不能切到本地推进逻辑。
    const message = error instanceof Error ? error.message : '同步失败'
    const status = error instanceof HttpError ? error.status : undefined
    const payload = error instanceof HttpError ? error.payload : undefined
    const isOtherDevice = message.includes('另一设备')
    const isConflict = status === 409 || isOtherDevice
    interruptedSave = interruptedRequest(error) ? { game, baseRevision, epoch, timedOut: error instanceof OnlineTimeoutError } : null
    saveConflictError = isConflict
    saveErrorRetryable = interruptedRequest(error) || (status !== undefined && status >= 500)
    onlineState.error = message
    if (isConflict) {
      try {
        const inline = payload?.game && typeof payload.revision === 'number' && Number.isSafeInteger(payload.revision)
          ? { game: payload.game as GameState, revision: payload.revision }
          : null
        const current = inline ?? await requestJson<{ game: GameState; revision: number }>('/api/game', { cache: 'no-store' }, RECOVERY_TIMEOUT_MS)
        if (epoch !== sessionEpoch || !isOnlineMode() || !current.game || !Number.isSafeInteger(current.revision)) return
        hydrateOnlineGame(current.game)
        resyncIncomplete = false
        onlineState.revision = current.revision
        onlineState.lastSync = Date.now()
        noteSyncedGame(current.game)
        if (pendingGame && pendingRevision <= baseRevision) {
          pendingGame = null
          if (saveTimer !== null) {
            clearTimeout(saveTimer)
            saveTimer = null
          }
        }
        onlineState.error = ''
        saveConflictError = false
        saveErrorRetryable = false
        const restoredChallenge = !game.activeMatch
          && !!current.game.activeMatch
          && !current.game.activeMatch.context.isLeague
          && !current.game.activeMatch.preplayed
        const conflictNotice = restoredChallenge
          ? `同步冲突：${message}，本场挑战结果未能保存，请重新进入比赛完成结算。`
          : undefined
        if (conflictNotice) remoteGameHandler?.(current.game, conflictNotice)
        else remoteGameHandler?.(current.game)
      } catch {
        // 留到下一次 SSE/手动刷新。
      }
      return 'conflict'
    }
  } finally {
    saving = false
    finishSave()
    saveFinished = null
    if (epoch !== sessionEpoch) return
    if (!pendingGame) {
      if (deferredState) {
        // 自己保存成功后，保存前收到的同版本 SSE 不能覆盖已推进的本地比赛。
        if (deferredState.revision > onlineState.revision) {
          onlineState.revision = deferredState.revision
          onlineState.lastSync = Date.now()
          noteSyncedGame(deferredState.game)
          clearSyncError({ clearInterruptedIfAdvanced: true, clearNonInterrupted: true })
          remoteGameHandler?.(deferredState.game)
          resyncIncomplete = false
        } else if (resyncIncomplete) {
          deferredResync = true
        }
        deferredState = null
      }
      if (deferredPatches.length) {
        const queued = deferredPatches
        deferredPatches = []
        let applied = false
        for (const patch of queued) {
          if (patch.revision <= onlineState.revision) {
            // 保存期间收到的服务端/对手直播状态变更（如开球推流、对手喊话）不能因本地保存递增版本而被吞掉。
            if (patch.revision >= baseRevision && ('activeMatch' in patch.patch || patch.remove?.includes('activeMatch'))) {
              deferredResync = true
            }
            continue
          }
          if (syncedGame && patch.baseRevision === onlineState.revision) {
            noteSyncedGame(applyStatePatch(syncedGame, patch))
            onlineState.revision = patch.revision
            applied = true
          } else {
            deferredResync = true
            break
          }
        }
        if (applied && !deferredResync && syncedGame) {
          clearSyncError({ clearInterruptedIfAdvanced: true, clearNonInterrupted: true })
          remoteGameHandler?.(syncedGame)
        }
      }
      if (deferredResync || (resyncIncomplete && !onlineState.error)) {
        if (!resyncPending) {
          deferredResync = false
          triggerResyncFromServer()
        } else {
          deferredResync = true
        }
      }
    }
    notify()
    if (pendingGame) scheduleSave()
  }
}

export async function flushOnlineNow(): Promise<void> {
  if (saveTimer !== null) window.clearTimeout(saveTimer)
  saveTimer = null
  while (token && (pendingGame || saving)) await flushSave()
}

async function ensureTrainingSynced(
  epoch: number,
  options: { canContinue?: () => boolean; cancelMessage?: string; conflictMessage: string; unconfirmedMessage: string },
): Promise<void> {
  const ensureActive = () => {
    if (epoch !== sessionEpoch || !isOnlineMode() || (options.canContinue && !options.canContinue())) {
      throw new Error(options.cancelMessage ?? '联机会话已变化')
    }
  }
  await flushOnlineNow()
  if (resyncPending) await resyncPending
  ensureActive()
  const interrupted = interruptedSave
  if (interrupted?.epoch === epoch) {
    pendingGame = interrupted.game
    pendingRevision = interrupted.baseRevision
    const result = await flushSave()
    ensureActive()
    if (result === 'conflict') throw new Error(options.conflictMessage)
    await flushOnlineNow()
  }
  ensureActive()
  if (onlineState.error) {
    if (interruptedSave?.epoch === epoch) throw new OnlineUncertainError(options.unconfirmedMessage)
    if (saveErrorRetryable) throw new OnlineUncertainError(onlineState.error)
    throw new Error(onlineState.error)
  }
}

/** 批量培养只重送一次中断的存档，必须使用原版本；不能把旧快照改成最新版本覆盖服务器。 */
async function syncBatchTrainingOnline(epoch: number, canStart: () => boolean): Promise<void> {
  await ensureTrainingSynced(epoch, {
    canContinue: canStart,
    cancelMessage: '本次操作已取消',
    conflictMessage: '存档版本已变化，请确认上一轮的球员卡后再继续。',
    unconfirmedMessage: '开训前的存档同步未确认，请稍后点「继续」。',
  })
}

export function clearPendingBatchTraining(): void {
  pendingBatchTraining = null
}

export function hasOnlineSession(): boolean {
  return !!token
}

/**
 * 本次是否已载入联机存档；临时断流或保存失败都不改变游戏模式。
 * 启动页选了「离线模式」时，本地令牌仍然保留（方便下次继续联机），
 * 但这一局的所有推进都必须走本地，不能因为“有令牌”就去请求服务器。
 */
export function isOnlineMode(): boolean {
  return onlineState.status === 'online'
}

/** 联机时本轮还没到全服开赛时间（服务器会拒绝 start_league）。用服务器时间判断，避免本机时钟偏差。 */
export function onlineKickoffPending(game: GameState): boolean {
  return isOnlineMode() && game.season.round > dueRound(game, serverNow())
}

export async function leagueActionOnline(body: Record<string, unknown>): Promise<GameState> {
  const endpoint = '/api/match/action'
  if (body.action !== 'match_shout' || !body.clientRequestId) return onlineGameAction(endpoint, body)
  const epoch = sessionEpoch
  await requireSyncedOnline()
  try {
    return await submitGameAction(endpoint, body, RECOVERY_TIMEOUT_MS)
  } catch (error) {
    const retryable = interruptedRequest(error) || (error instanceof HttpError && error.status >= 500)
    if (!retryable || epoch !== sessionEpoch || !isOnlineMode()) throw error
    return submitGameAction(endpoint, body, RECOVERY_TIMEOUT_MS)
  }
}

/** 巅峰次数由服务器原子扣除，避免多设备重复使用。 */
export async function startPeakOnline(stage: number): Promise<GameState> {
  const epoch = sessionEpoch
  try {
    return await onlineGameAction('/api/peak/start', { stage })
  } catch (error) {
    // 其他设备可能已经消耗次数，失败后拉回权威状态以更新页面。
    try {
      const current = await requestJson<{ game: GameState; revision: number }>('/api/game', { cache: 'no-store' }, RECOVERY_TIMEOUT_MS)
      if (epoch === sessionEpoch && isOnlineMode() && current.game && Number.isSafeInteger(current.revision) && current.revision >= onlineState.revision) {
        hydrateOnlineGame(current.game)
        resyncIncomplete = false
        onlineState.revision = current.revision
        onlineState.lastSync = Date.now()
        noteSyncedGame(current.game)
        remoteGameHandler?.(current.game)
        notify()
      }
    } catch { /* 保留原始错误 */ }
    throw error
  }
}

/** 巅峰之路第 50 关全明星奖励领取由服务器权威写入，避免受防抖保存与工资帽限制影响。 */
export async function claimPeakRewardOnline(templateId: string): Promise<GameState> {
  return protectedGameAction('/api/peak/claim-reward', { templateId })
}

/** 传奇挑战每日次数（现实日 20 次）由服务器原子扣除，避免多设备重复使用。 */
export async function startLegendOnline(legendId: string): Promise<GameState> {
  const epoch = sessionEpoch
  try {
    return await onlineGameAction('/api/legend/start', { legendId })
  } catch (error) {
    try {
      const current = await requestJson<{ game: GameState; revision: number }>('/api/game', { cache: 'no-store' }, RECOVERY_TIMEOUT_MS)
      if (epoch === sessionEpoch && isOnlineMode() && current.game && Number.isSafeInteger(current.revision) && current.revision >= onlineState.revision) {
        hydrateOnlineGame(current.game)
        resyncIncomplete = false
        onlineState.revision = current.revision
        onlineState.lastSync = Date.now()
        noteSyncedGame(current.game)
        remoteGameHandler?.(current.game)
        notify()
      }
    } catch { /* 保留原始错误 */ }
    throw error
  }
}

/** 联机改俱乐部名字：服务器检查字数和重名，成功后全服看到的新名字一起更新。 */
export async function renameClubOnline(name: string): Promise<GameState> {
  const game = await onlineGameAction('/api/club/rename', { name })
  if (publicWorld) void refreshPublicWorld()
  return game
}

/** 联机向 AI 球队买人：服务器按放人规则和球员诉求判定，成交后共享名册同步。失败时抛出原因。 */
export async function buyFromAIClubOnline(body: { teamId: string; playerId: string; offer: number; goal: string; role: string }): Promise<GameState> {
  return onlineGameAction('/api/transfer/ai-buy', body, ACTION_TIMEOUT_MS)
}

/** 联机回复 AI 俱乐部的报价；拒绝时可顺手设为非卖品。若报价已被自动撤回则一并同步最新存档。 */
export async function respondOfferOnline(offerId: string, accept: boolean, markNotForSale = false): Promise<GameState> {
  return protectedGameAction('/api/transfer/offer', { offerId, accept, ...(markNotForSale ? { markNotForSale: true } : {}) })
}

/** 联机设置或取消阵中球员的「非卖品」标记（AI 不再对其发报价）。 */
export async function setPlayerNotForSaleOnline(playerId: string, notForSale: boolean): Promise<GameState> {
  return onlineGameAction('/api/transfer/not-for-sale', { playerId, notForSale })
}

/** 联机开关阵中球员的「到期自动续约」（默认开启）。 */
export async function setPlayerAutoRenewOnline(playerId: string, autoRenew: boolean): Promise<GameState> {
  return onlineGameAction('/api/contract/auto-renew', { playerId, autoRenew })
}

export async function setFfpRegistrationOnline(registeredIds: string[]): Promise<GameState> {
  return onlineGameAction('/api/ffp/registration', { registeredIds })
}

export async function executeFfpComplianceResetOnline(playerIds?: string[]): Promise<GameState> {
  return onlineGameAction('/api/ffp/compliance-reset', playerIds ? { playerIds } : {})
}

export async function autoOptimizeFfpCardsOnline(targetLimit?: number): Promise<GameState> {
  return onlineGameAction('/api/ffp/auto-cards', targetLimit !== undefined ? { targetLimit } : {})
}

export async function payFfpTaxArrearsOnline(): Promise<GameState> {
  return onlineGameAction('/api/ffp/pay-arrears', {})
}

export async function payTransferDebtArrearsOnline(): Promise<GameState> {
  return onlineGameAction('/api/transfer/pay-debt-arrears', {})
}

export async function payWageArrearsOnline(): Promise<GameState> {
  return onlineGameAction('/api/club/pay-wage-arrears', {})
}

export async function requestExtraBudgetOnline(): Promise<GameState> {
  return onlineGameAction('/api/board/extra-budget', {})
}

export async function fetchTransferIntelOnline(teamId: string, playerId: string): Promise<{
  clubIntel: import('./game/transfer-negotiation.ts').ClubEnquiryIntel
  agentIntel: import('./game/transfer-negotiation.ts').AgentAvailabilityIntel
}> {
  return requestJson(`/api/transfer/intel?teamId=${encodeURIComponent(teamId)}&playerId=${encodeURIComponent(playerId)}`, { cache: 'no-store' })
}

export async function negotiateTransferOnline(body: Record<string, unknown>, onResult?: (res: unknown) => void): Promise<GameState> {
  return protectedGameAction('/api/transfer/negotiate', body, onResult)
}

export async function triggerReleaseClauseOnline(teamId: string, playerId: string, onResult?: (res: unknown) => void): Promise<GameState> {
  return protectedGameAction('/api/transfer/release-clause', { teamId, playerId }, onResult)
}

export async function signBosmanOnline(teamId: string, playerId: string, onResult?: (res: unknown) => void): Promise<GameState> {
  return protectedGameAction('/api/transfer/bosman', { teamId, playerId }, onResult)
}

export async function offerPlayerOutOnline(
  body: { playerId: string; askingPrice?: number; quickClear?: boolean },
  onResult?: (res: unknown) => void,
): Promise<GameState> {
  return protectedGameAction('/api/transfer/offer-out', body, onResult)
}

export async function offerBidwarOnline(offerId: string, onResult?: (res: unknown) => void): Promise<GameState> {
  return protectedGameAction('/api/transfer/offer-bidwar', { offerId }, onResult)
}

export async function counterOfferOnline(
  offerId: string,
  structured: import('./game/types.ts').StructuredOffer,
  onResult?: (res: unknown) => void,
): Promise<GameState> {
  return protectedGameAction('/api/transfer/counter', { offerId, structured }, onResult)
}

export async function setTransferStatusOnline(body: {
  playerId: string
  status: import('./game/types.ts').PlayerTransferStatus
  askingPrice?: number
  autoRejectBelow?: number
}): Promise<GameState> {
  return protectedGameAction('/api/transfer/status', body)
}

export async function resolveOfficeDialogOnline(
  choice: 'renew' | 'set-asking' | 'hard-reject',
  askingPrice?: number,
): Promise<GameState> {
  return protectedGameAction('/api/transfer/office-dialog', { choice, ...(askingPrice !== undefined ? { askingPrice } : {}) })
}

export async function resolveSatisfactionDialogueOnline(body: {
  playerId: string
  choice: 'explain' | 'promise-playing-time' | 'promise-release' | 'renew' | 'lower-role' | 'hard-reject'
  concernId: string
  askingPrice?: number
  newRole?: 'star' | 'first-team' | 'rotation' | 'prospect' | null
  membershipId?: string
  expectedRevision?: number
  requestId?: string
}): Promise<GameState> {
  const payload = {
    ...body,
    requestId: body.requestId ?? `sat-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
    ...(body.expectedRevision !== undefined
      ? { expectedRevision: body.expectedRevision }
      : onlineState.revision > 0 ? { expectedRevision: onlineState.revision } : {}),
  }
  return protectedGameAction('/api/satisfaction/dialogue', payload)
}

export async function loanActionOnline(body: Record<string, unknown>): Promise<GameState> {
  return protectedGameAction('/api/transfer/loan', body)
}

export async function proxyBidOnline(playerId: string, maxBid: number): Promise<MarketMessage & { proxyAutoOutbid?: boolean }> {
  await flushOnlineNow()
  const data = await requestJson<MarketMessage & { proxyAutoOutbid?: boolean }>('/api/market/proxy-bid', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ playerId, maxBid }),
  })
  applyMarket(data)
  return data
}

export async function listPlayerOnMarketOnline(playerId: string, askingPrice?: number): Promise<{ ok: boolean; error?: string; auction?: Auction }> {
  const data = await requestJson<{ ok: boolean; error?: string; auction?: Auction } & MarketMessage>('/api/market/list-player', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ playerId, ...(askingPrice !== undefined ? { askingPrice } : {}) }),
  })
  applyMarket(data)
  return data
}

export async function cancelPlayerListingOnline(playerId: string): Promise<{ ok: boolean; error?: string }> {
  const data = await requestJson<{ ok: boolean; error?: string } & MarketMessage>('/api/market/cancel-listing', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ playerId }),
  })
  applyMarket(data)
  return data
}

export async function directSignOnline(playerId: string): Promise<GameState> {
  await requireSyncedOnline()
  return submitGameAction('/api/market/direct-sign', { playerId }, ACTION_TIMEOUT_MS, (data) => {
    if (data && typeof data === 'object' && 'auctions' in data) applyMarket(data as MarketMessage)
  })
}

export async function setPlayerDisplayPositionOnline(playerId: string, position: DetailedPosition | null): Promise<GameState> {
  return onlineGameAction('/api/player/display-position', { playerId, position })
}

function applyRecoveredSnapshot(
  epoch: number,
  current: { game?: GameState; revision?: number },
  options: { requireClearQueue?: boolean } = {},
): GameState | null {
  if (epoch !== sessionEpoch || !isOnlineMode() || !current.game ||
      typeof current.revision !== 'number' || !Number.isSafeInteger(current.revision) ||
      current.revision < onlineState.revision) {
    return null
  }
  if (options.requireClearQueue && (saving || pendingGame)) return null
  hydrateOnlineGame(current.game)
  onlineState.revision = current.revision
  onlineState.lastSync = Date.now()
  noteSyncedGame(current.game)
  clearSyncError({ clearInterruptedIfAdvanced: true, clearNonInterrupted: true })
  remoteGameHandler?.(current.game)
  notify()
  return current.game
}

/** 响应丢失或并发失败时先取回权威状态：请求可能已提交，不能盲目在本地重做。 */
async function protectedGameAction(endpoint: string, body: Record<string, unknown> | (() => Record<string, unknown>), receive?: (result: unknown) => void): Promise<GameState> {
  const epoch = sessionEpoch
  await requireSyncedOnline()
  try {
    return await submitGameAction(endpoint, body, ACTION_TIMEOUT_MS, receive)
  } catch (error) {
    const handled = applyHttpRecovery(epoch, error)
    const recoveryPayload = error instanceof HttpError && !!error.payload && (!!error.payload.game || !!error.payload.patch || error.payload.resync === true)
    const shouldRecover = !handled && (!(error instanceof HttpError && error.status >= 400 && error.status < 500) || recoveryPayload)
    if (shouldRecover && !saving && !pendingGame) {
      try {
        const current = await requestJson<{ game: GameState; revision: number }>('/api/game', { cache: 'no-store' }, RECOVERY_TIMEOUT_MS)
        applyRecoveredSnapshot(epoch, current, { requireClearQueue: true })
      } catch { /* 保留原始错误，用户可手动刷新检查。 */ }
    }
    if (error instanceof OnlineTimeoutError) throw new OnlineUncertainError('服务器响应超时，操作结果尚未确认。请刷新检查后再操作。')
    throw error
  }
}

export async function recycleCardsOnline(cardIds: string[], baseRevision: number): Promise<GameState> {
  return protectedGameAction('/api/cards/recycle', { cardIds, baseRevision })
}

/** 批量培养自动分解使用：先等排队存档落盘，再按最新服务器 revision 原子回收新卡。 */
export async function autoRecycleCardsOnline(cardIds: string[]): Promise<GameState> {
  return protectedGameAction('/api/cards/recycle', () => ({ cardIds, baseRevision: onlineState.revision }))
}

export async function setCardRecycleLockOnline(cardId: string, locked: boolean): Promise<GameState> {
  return protectedGameAction('/api/cards/lock', { cardId, locked })
}

export async function renameCardOnline(cardId: string, name: string): Promise<GameState> {
  return protectedGameAction('/api/cards/rename', { cardId, name })
}

export async function startScoutingOnline(playerId: string, source: ScoutSource, level: ScoutLevel, clubId?: string): Promise<GameState> {
  return protectedGameAction('/api/scouting/start', { playerId, source, level, clubId })
}

export async function deleteScoutingOnline(reportId: string): Promise<GameState> {
  // 排队的普通存档可能先把 revision 推进，必须在 flush 后再取版本。
  return protectedGameAction('/api/scouting/delete', () => ({ reportId, baseRevision: onlineState.revision }))
}

export async function startScoutExpeditionOnline(position: ScoutExpeditionPosition, level: ScoutLevel): Promise<GameState> {
  return protectedGameAction('/api/scouting/expedition/start', { position, level })
}

export async function launchScoutExpeditionAuctionOnline(expeditionId: string, playerId: string, amount?: number): Promise<GameState> {
  return protectedGameAction(
    '/api/scouting/expedition/launch',
    { expeditionId, playerId, ...(amount !== undefined ? { amount } : {}) },
    (result) => {
      const payload = result as { market?: MarketMessage } | undefined
      if (payload?.market) applyMarket(payload.market)
    },
  )
}

export async function deleteScoutExpeditionOnline(expeditionId: string): Promise<GameState> {
  return protectedGameAction('/api/scouting/expedition/delete', () => ({ expeditionId, baseRevision: onlineState.revision }))
}

/** 只合并当前存档中仍存在的已完成报告与外派结果，不应用服务器存档快照。 */
export async function refreshGameOnline(currentGame: () => GameState): Promise<boolean> {
  const requestToken = token
  const user = onlineState.user?.id
  const epoch = sessionEpoch
  const currentSession = () => !!requestToken && token === requestToken && !!user && onlineState.user?.id === user && sessionEpoch === epoch && isOnlineMode()
  await flushOnlineNow()
  if (sessionEpoch !== epoch || token !== requestToken || onlineState.user?.id !== user) return false
  if (!currentSession() || onlineState.error) throw new Error(onlineState.error || '请先连接服务器')
  let result: { response: Response; data: { reports?: VisibleScoutReport[]; expeditions?: VisibleScoutExpedition[]; serverTime?: number; error?: string } }
  try {
    result = await withRequestTimeout(ACTION_TIMEOUT_MS, async (signal) => {
      const response = await fetch('/api/scouting/reports', { signal, headers: { Authorization: `Bearer ${requestToken}`, 'X-FM-Client': clientId } })
      return { response, data: await response.json() }
    })
  } catch (error) {
    if (!currentSession()) return false
    throw error
  }
  if (!currentSession()) return false
  const { response, data } = result
  if (!response.ok) throw new Error(data.error ?? `请求失败 (${response.status})`)
  if (!Array.isArray(data.reports) || typeof data.serverTime !== 'number' || !Number.isFinite(data.serverTime)) throw new Error('报告响应无效')
  const reports = data.reports
  const game = currentGame()
  if (Array.isArray(game.scoutReports)) {
    game.scoutReports = game.scoutReports.map(local => {
      const completed = reports.find(report => report.id === local.id && report.playerId === local.playerId && report.source === local.source && report.clubId === local.clubId && report.readyAt === local.readyAt && report.readyAt <= data.serverTime! && 'estimatedAttrs' in report && !!report.estimatedAttrs)
      return completed && 'estimatedAttrs' in completed ? completed : local
    })
  }
  if (Array.isArray(data.expeditions) && Array.isArray(game.scoutExpeditions)) {
    const expeditions = data.expeditions
    game.scoutExpeditions = game.scoutExpeditions.map(local => {
      const completed = expeditions.find(exp => exp.id === local.id && exp.readyAt === local.readyAt && exp.readyAt <= data.serverTime! && 'candidates' in exp && Array.isArray(exp.candidates))
      return completed && 'candidates' in completed ? completed : local
    })
  }
  syncServerClock(data.serverTime)
  notify()
  return true
}

let cupSnapshot: { epoch: number; value: CupSeasonState } | undefined
let cupRequest: { epoch: number; season: number; pending: Promise<void> } | undefined
const loadedMatchRecords = new Map<string, MatchRecord>()
const matchRecordRequests = new Map<string, Promise<MatchRecord>>()

/** Keep loaded match details across SSE updates, cleared on logout or account switch. */
export function applyLoadedMatchRecords(game: GameState): void {
  if (!loadedMatchRecords.size) return
  if (Array.isArray(game.matchHistory)) {
    for (let i = 0; i < game.matchHistory.length; i++) {
      const rec = game.matchHistory[i]
      if (rec?.detailDeferred) {
        const full = loadedMatchRecords.get(rec.id)
        if (full) game.matchHistory[i] = full
      }
    }
  }
  if (Array.isArray(game.challengeHistory)) {
    for (let i = 0; i < game.challengeHistory.length; i++) {
      const rec = game.challengeHistory[i]
      if (rec?.detailDeferred) {
        const full = loadedMatchRecords.get(rec.id)
        if (full) game.challengeHistory[i] = full
      }
    }
  }
}

export function isMatchRecordLoading(id: string): boolean {
  return matchRecordRequests.has(id)
}

export function loadMatchRecordOnline(id: string): Promise<MatchRecord> {
  const epoch = sessionEpoch
  if (!token || !isOnlineMode()) return Promise.reject(new Error('请先连接服务器'))
  const cached = loadedMatchRecords.get(id)
  if (cached) return Promise.resolve(cached)
  const existing = matchRecordRequests.get(id)
  if (existing) return existing
  const pending = requestJson<{ record: MatchRecord }>(`/api/match/record?id=${encodeURIComponent(id)}`, undefined, ACTION_TIMEOUT_MS)
    .then(({ record }) => {
      if (epoch !== sessionEpoch || !isOnlineMode()) throw new Error('会话已变化')
      if (!record || record.id !== id) throw new Error('战报响应无效')
      loadedMatchRecords.set(id, record)
      while (loadedMatchRecords.size > 16) loadedMatchRecords.delete(loadedMatchRecords.keys().next().value!)
      if (syncedGame) applyLoadedMatchRecords(syncedGame)
      return record
    })
    .finally(() => {
      if (matchRecordRequests.get(id) === pending) matchRecordRequests.delete(id)
      notify()
    })
  matchRecordRequests.set(id, pending)
  notify()
  return pending
}

/** Keep loaded opponents across state broadcasts, but never across a new login or season. */
export function applyLoadedCupSeason(game: GameState): void {
  if (game.pve?.cupSeasonDeferred && !game.pve.cupSeason && cupSnapshot?.epoch === sessionEpoch && cupSnapshot.value.seasonIndex === game.season.index) {
    game.pve.cupSeason = cupSnapshot.value
  }
}

export function loadCupSeasonOnline(season: number): Promise<void> {
  const epoch = sessionEpoch
  if (!token || !isOnlineMode()) return Promise.reject(new Error('请先连接服务器'))
  if (cupSnapshot?.epoch === epoch && cupSnapshot.value.seasonIndex === season) return Promise.resolve()
  if (cupRequest?.epoch === epoch && cupRequest.season === season) return cupRequest.pending
  const pending = requestJson<{ cupSeason: CupSeasonState }>(`/api/pve/cup-season?season=${season}`, undefined, ACTION_TIMEOUT_MS).then(({ cupSeason }) => {
    if (cupRequest?.pending !== pending || sessionEpoch !== epoch || !isOnlineMode()) return
    if (cupSeason?.version !== 1 || cupSeason.seasonIndex !== season || !cupSeason.fields || !cupSeason.worldTeams) throw new Error('杯赛对手数据无效')
    cupSnapshot = { epoch, value: cupSeason }
  }).finally(() => { if (cupRequest?.pending === pending) cupRequest = undefined })
  cupRequest = { epoch, season, pending }
  return pending
}

export async function selectStyleImprintOnline(playerId: string, id: import('./game/style-imprint.ts').StyleImprintId): Promise<GameState> {
  return protectedGameAction('/api/club/style-imprint', () => ({ playerId, id, baseRevision: onlineState.revision }))
}

export async function setShirtNumbersOnline(numbers: import('./game/shirt-numbers.ts').ShirtNumberChange[]): Promise<GameState> {
  return protectedGameAction('/api/club/shirt-numbers', () => ({ numbers, baseRevision: onlineState.revision }))
}

export async function inductHallOfFameOnline(playerId: string, tribute?: string): Promise<GameState> {
  return protectedGameAction('/api/club/hall-of-fame/induct', () => ({
    playerId,
    ...(tribute ? { tribute } : {}),
    baseRevision: onlineState.revision,
  }))
}

export async function retireShirtNumberOnline(playerId: string, number?: number, note?: string): Promise<GameState> {
  return protectedGameAction('/api/club/hall-of-fame/retire-number', () => ({
    playerId,
    ...(number !== undefined ? { number } : {}),
    ...(note ? { note } : {}),
    baseRevision: onlineState.revision,
  }))
}

export async function unretireShirtNumberOnline(number: number): Promise<GameState> {
  return protectedGameAction('/api/club/hall-of-fame/unretire-number', () => ({
    number,
    baseRevision: onlineState.revision,
  }))
}

export async function youthActionOnline(body: import('./game/youth-actions.ts').YouthAction): Promise<GameState> {
  return protectedGameAction('/api/youth/action', () => ({ ...body, baseRevision: onlineState.revision }))
}

export async function refreshMatchSnapshotOnline(): Promise<void> {
  await flushOnlineNow()
  triggerResyncFromServer()
  await resyncPending
}

export async function classicCupOnline(action?: import('./game/events/classic-cup.ts').ClassicCupAction): Promise<import('./game/events/classic-cup.ts').ClassicCupView> {
  const data = await requestJson<{ cup: import('./game/events/classic-cup.ts').ClassicCupView; serverTime: number }>('/api/season-events/classic',
    action ? { method: 'POST', body: JSON.stringify(action) } : { cache: 'no-store' })
  syncServerClock(data.serverTime)
  return data.cup
}

export async function pitchCardLeaderboardOnline(): Promise<import('./game/events/pitch-cards/index.ts').PitchCardLeaderboardView> {
  const data = await requestJson<{ leaderboard: import('./game/events/pitch-cards/index.ts').PitchCardLeaderboardView; serverTime: number }>(
    '/api/season-events/pitch-cards/leaderboard',
    { cache: 'no-store' },
  )
  syncServerClock(data.serverTime)
  return data.leaderboard
}

export async function fetchPredictionsOnline(): Promise<{
  slates: import('./game/events/match-prediction.ts').DailyPredictionSlate[]
  leaderboard: import('./game/events/match-prediction.ts').PredictionLeaderboardSnapshot
  game?: GameState
}> {
  const data = await requestJson<{
    slates: import('./game/events/match-prediction.ts').DailyPredictionSlate[]
    leaderboard: import('./game/events/match-prediction.ts').PredictionLeaderboardSnapshot
    revision?: number
    game?: GameState
    serverTime: number
  }>('/api/season-events/predictions', { cache: 'no-store' })
  syncServerClock(data.serverTime)
  if (typeof data.revision === 'number' && data.revision > onlineState.revision) {
    onlineState.revision = data.revision
  }
  return { slates: data.slates ?? [], leaderboard: data.leaderboard, game: data.game }
}

export async function submitPredictionOnline(
  slateId: string,
  picks: readonly import('./game/events/match-prediction.ts').PlayerPredictionPick[],
): Promise<{
  slates: import('./game/events/match-prediction.ts').DailyPredictionSlate[]
  leaderboard: import('./game/events/match-prediction.ts').PredictionLeaderboardSnapshot
  ticket: import('./game/events/match-prediction.ts').PlayerPredictionTicket
  deltaGold: number
  game: GameState
}> {
  const data = await requestJson<{
    ok: true
    ticket: import('./game/events/match-prediction.ts').PlayerPredictionTicket
    deltaGold: number
    slates: import('./game/events/match-prediction.ts').DailyPredictionSlate[]
    leaderboard: import('./game/events/match-prediction.ts').PredictionLeaderboardSnapshot
    revision: number
    game: GameState
    serverTime: number
  }>('/api/season-events/predictions/submit', {
    method: 'POST',
    body: JSON.stringify({ slateId, picks }),
  })
  syncServerClock(data.serverTime)
  onlineState.revision = data.revision
  return {
    slates: data.slates ?? [],
    leaderboard: data.leaderboard,
    ticket: data.ticket,
    deltaGold: data.deltaGold,
    game: data.game,
  }
}

export async function acceptSponsorBountyOnline(offerId: string): Promise<GameState> {
  const data = await requestJson<{
    ok: true
    revision: number
    game: GameState
    serverTime: number
  }>('/api/club/sponsor-bounty/accept', {
    method: 'POST',
    body: JSON.stringify({ offerId }),
  })
  syncServerClock(data.serverTime)
  onlineState.revision = data.revision
  return data.game
}

export async function declineSponsorBountyOnline(): Promise<GameState> {
  const data = await requestJson<{
    ok: true
    revision: number
    game: GameState
    serverTime: number
  }>('/api/club/sponsor-bounty/decline', {
    method: 'POST',
    body: JSON.stringify({}),
  })
  syncServerClock(data.serverTime)
  onlineState.revision = data.revision
  return data.game
}

export async function setYouthScoutRegionOnline(region: import('./game/youth-regions.ts').YouthScoutRegionId): Promise<{ game: GameState; cost: number }> {
  const data = await requestJson<{ ok: true; cost: number; revision: number; game: GameState; serverTime: number }>('/api/youth/scout-region', {
    method: 'POST',
    body: JSON.stringify({ region }),
  })
  syncServerClock(data.serverTime)
  onlineState.revision = data.revision
  return { game: data.game, cost: data.cost }
}

export async function hireClubStaffOnline(candidateId: string): Promise<{ game: GameState; cost: number }> {
  const data = await requestJson<{ ok: true; cost: number; revision: number; game: GameState; serverTime: number }>('/api/club/staff/hire', {
    method: 'POST',
    body: JSON.stringify({ candidateId }),
  })
  syncServerClock(data.serverTime)
  onlineState.revision = data.revision
  return { game: data.game, cost: data.cost }
}

export async function renewClubStaffOnline(role: import('./game/club-staff.ts').StaffRoleId): Promise<{ game: GameState; cost: number }> {
  const data = await requestJson<{ ok: true; cost: number; revision: number; game: GameState; serverTime: number }>('/api/club/staff/renew', {
    method: 'POST',
    body: JSON.stringify({ role }),
  })
  syncServerClock(data.serverTime)
  onlineState.revision = data.revision
  return { game: data.game, cost: data.cost }
}

export async function dismissClubStaffOnline(role: import('./game/club-staff.ts').StaffRoleId): Promise<{ game: GameState; buyout: number }> {
  const data = await requestJson<{ ok: true; buyout: number; revision: number; game: GameState; serverTime: number }>('/api/club/staff/dismiss', {
    method: 'POST',
    body: JSON.stringify({ role }),
  })
  syncServerClock(data.serverTime)
  onlineState.revision = data.revision
  return { game: data.game, buyout: data.buyout }
}

export async function seasonEventActionOnline(
  body: import('./game/events/season-events.ts').SeasonEventActionBody,
  onOutcome?: (outcome: import('./game/events/season-events.ts').SeasonEventActionResult) => void,
): Promise<GameState> {
  return protectedGameAction(
    '/api/season-events/action',
    () => ({ ...body, baseRevision: onlineState.revision }),
    onOutcome ? (result) => onOutcome(result as import('./game/events/season-events.ts').SeasonEventActionResult) : undefined,
  )
}

async function applyTrainingConflictSnapshot(
  epoch: number,
  current: { game?: GameState; revision?: number },
  hasTraining: (state: GameState) => boolean,
): Promise<GameState | null> {
  if (saving && saveFinished) {
    try { await saveFinished } catch { /* ignore */ }
  }
  if (epoch !== sessionEpoch || !isOnlineMode() || !current.game ||
      typeof current.revision !== 'number' || !Number.isSafeInteger(current.revision) ||
      current.revision < onlineState.revision) {
    return null
  }
  if (pendingGame) {
    const serverHasTraining = hasTraining(current.game)
    const staleQueue = pendingRevision < current.revision || (serverHasTraining && !hasTraining(pendingGame))
    if (staleQueue) {
      pendingGame = null
      if (saveTimer !== null) {
        clearTimeout(saveTimer)
        saveTimer = null
      }
    } else if (!serverHasTraining) {
      // 同版本且服务器尚未开训、本地恰有未落盘的新编辑时，不覆盖页面编辑，只返回权威校验结果。
      return current.game
    }
  }
  return applyRecoveredSnapshot(epoch, current)
}

async function resolveTrainingStartConflict(
  epoch: number,
  playerId: string,
  error: unknown,
): Promise<{ uncertain: boolean; recoveredGame: GameState | null; inProgress: boolean }> {
  const uncertain = interruptedRequest(error)
  const alreadyTraining = error instanceof HttpError && error.status === 400 && error.message === '该球员已有一轮培养'
  const versionConflict = error instanceof HttpError && error.status === 409
  const hasTraining = (current: GameState) => !!current.training?.[playerId] && !current.training[playerId].completed && !current.candidates?.[playerId]
  if (!uncertain && !alreadyTraining && !versionConflict) {
    return { uncertain: false, recoveredGame: null, inProgress: false }
  }
  try {
    if ((alreadyTraining || versionConflict) && error instanceof HttpError && error.payload) {
      const payload = error.payload
      let applied: GameState | null = null
      if (payload.game && typeof payload.revision === 'number') {
        applied = await applyTrainingConflictSnapshot(epoch, { game: payload.game as GameState, revision: payload.revision }, hasTraining)
      } else if (payload.patch && typeof payload.revision === 'number') {
        applied = applyActionResultPatch(epoch, {
          revision: payload.revision,
          baseRevision: typeof payload.baseRevision === 'number' && Number.isSafeInteger(payload.baseRevision) ? payload.baseRevision : undefined,
          patchComplete: false,
          patch: payload.patch as Record<string, unknown>,
        }, { advance: false })
      }
      if (applied && hasTraining(applied)) {
        if (onlineState.revision >= (typeof payload.revision === 'number' ? payload.revision : onlineState.revision)) {
          return { uncertain, recoveredGame: applied, inProgress: true }
        }
        // 局部恢复没有推进全局版本时，再取一次权威快照，确保后续保存/下一轮使用新版本。
        const current = await requestJson<{ game: GameState; revision: number }>('/api/game', { cache: 'no-store' }, TRAINING_RECOVERY_TIMEOUT_MS)
        const recovered = await applyTrainingConflictSnapshot(epoch, current, hasTraining)
        return { uncertain, recoveredGame: recovered ?? applied, inProgress: true }
      }
    }
    const current = await requestJson<{ game: GameState; revision: number }>('/api/game', { cache: 'no-store' }, TRAINING_RECOVERY_TIMEOUT_MS)
    const applied = await applyTrainingConflictSnapshot(epoch, current, hasTraining)
    return { uncertain, recoveredGame: applied, inProgress: !!(applied && hasTraining(applied)) }
  } catch {
    return { uncertain, recoveredGame: null, inProgress: false }
  }
}

export async function startTrainingOnline(playerId: string, bookKeys: string[], points: number): Promise<GameState> {
  const epoch = sessionEpoch
  const intentKey = `${playerId}|${points}|${bookKeys.join(',')}`
  let request = pendingSingleTraining?.epoch === epoch && pendingSingleTraining.key === intentKey ? pendingSingleTraining : null
  if (!request) {
    await ensureTrainingSynced(epoch, {
      conflictMessage: '存档版本已变化，请确认最新状态后再开始培养。',
      unconfirmedMessage: '培养前存档同步未确认，请稍后重试。',
    })
    if (syncedGame?.training?.[playerId] && !syncedGame.training[playerId].completed && !syncedGame.candidates?.[playerId]) {
      pendingSingleTraining = null
      remoteGameHandler?.(syncedGame)
      return syncedGame
    }
    request = {
      key: intentKey,
      baseRevision: onlineState.revision,
      requestId: `${clientId}-${++trainingRequestSeq}`,
      epoch,
      books: [...bookKeys],
      points,
    }
    pendingSingleTraining = request
  } else if (syncedGame?.training?.[playerId] && !syncedGame.training[playerId].completed && !syncedGame.candidates?.[playerId]) {
    pendingSingleTraining = null
    remoteGameHandler?.(syncedGame)
    return syncedGame
  }
  try {
    const nextGame = await submitGameAction('/api/training/start', {
      playerId, bookKeys: request.books, points: request.points, baseRevision: request.baseRevision, requestId: request.requestId,
    }, ACTION_TIMEOUT_MS)
    if (pendingSingleTraining === request) pendingSingleTraining = null
    return nextGame
  } catch (error) {
    const recovery = await resolveTrainingStartConflict(epoch, playerId, error)
    if (recovery.inProgress && recovery.recoveredGame) {
      if (pendingSingleTraining === request) pendingSingleTraining = null
      return recovery.recoveredGame
    }
    if (pendingSingleTraining === request) {
      if (!recovery.uncertain) pendingSingleTraining = null
      else if (recovery.recoveredGame && onlineState.revision > request.baseRevision) request.baseRevision = onlineState.revision
    }
    if (recovery.uncertain) throw new OnlineUncertainError('服务器响应超时，操作结果尚未确认。请刷新检查后再操作。')
    throw error
  }
}

/** 确认窗口必须预览服务器最新的全部培养，而不是只看页面里的缓存。 */
export async function prepareBatchTrainingOnline(): Promise<void> {
  const epoch = sessionEpoch
  await syncBatchTrainingOnline(epoch, () => true)
  const canReuseRevision = !deferredResync
    && !resyncIncomplete
    && !!syncedGame
    && Number.isSafeInteger(onlineState.revision)
    && onlineState.revision > 0
  const query = new URLSearchParams({ lazyCup: '1', slim: '1' })
  if (canReuseRevision) query.set('sinceRevision', String(onlineState.revision))
  const path = `/api/game?${query.toString()}`
  const fetchSnapshot = () =>
    requestJson<{ unchanged?: boolean; game?: GameState; revision: number; clubCoaches?: ClubCoaches; poll?: PollClientView | null }>(
      path,
      { cache: 'no-store' },
      TRAINING_RECOVERY_TIMEOUT_MS,
    )
  let current: { unchanged?: boolean; game?: GameState; revision: number; clubCoaches?: ClubCoaches; poll?: PollClientView | null }
  try {
    current = await fetchSnapshot()
  } catch (error) {
    if (!interruptedRequest(error) || epoch !== sessionEpoch || !isOnlineMode()) throw error
    current = await fetchSnapshot()
  }
  if (epoch !== sessionEpoch || !isOnlineMode()) throw new Error('联机会话已变化，请重新操作。')
  if (saving || pendingGame || onlineState.error || !Number.isSafeInteger(current.revision) || current.revision < onlineState.revision) {
    throw new Error('培养状态正在变化，请重新确认。')
  }
  if (current.clubCoaches) onlineState.clubCoaches = current.clubCoaches
  if (current.poll !== undefined) applyIncomingPoll(current.poll)
  if (current.unchanged && canReuseRevision && current.revision === onlineState.revision) {
    onlineState.lastSync = Date.now()
    notify()
    return
  }
  if (!current.game) throw new Error('培养状态正在变化，请重新确认。')
  hydrateOnlineGame(current.game)
  deferredResync = false
  resyncIncomplete = false
  onlineState.revision = current.revision
  onlineState.lastSync = Date.now()
  noteSyncedGame(current.game)
  remoteGameHandler?.(current.game)
  notify()
}

/** 只终止确认窗口展示过的服务器培养；版本或清单变化时不执行。 */
export async function cancelBatchUnfinishedOnline(
  sessions: import('./game/batch-training.ts').BatchUnfinishedTraining[], baseRevision: number,
): Promise<GameState> {
  return protectedGameAction('/api/training/cancel-unfinished', { sessions, baseRevision })
}

export async function startBatchTrainingRoundOnline(
  playerId: string, bookKeys: string[], points: number, canStart: () => boolean,
): Promise<'started' | 'resumed'> {
  const epoch = sessionEpoch
  const intentKey = `${playerId}|${points}|${bookKeys.join(',')}`
  let request = pendingBatchTraining?.epoch === epoch && pendingBatchTraining.key === intentKey ? pendingBatchTraining : null
  const inProgress = (current: GameState) => current.training?.[playerId] && !current.training[playerId].completed && !current.candidates?.[playerId]
  if (!request) {
    await syncBatchTrainingOnline(epoch, canStart)
    if (syncedGame && inProgress(syncedGame)) {
      // flush 后的同步快照可能不是页面当前对象，必须先交给页面，才能从已有进度继续。
      pendingBatchTraining = null
      remoteGameHandler?.(syncedGame)
      return 'resumed'
    }
    request = {
      epoch, key: intentKey, playerId, baseRevision: onlineState.revision,
      requestId: `${clientId}-b${++trainingRequestSeq}`, books: [...bookKeys], points,
    }
    pendingBatchTraining = request
  } else if (syncedGame && inProgress(syncedGame)) {
    pendingBatchTraining = null
    remoteGameHandler?.(syncedGame)
    return 'resumed'
  }
  try {
    await submitGameAction('/api/training/start', {
      playerId, bookKeys: request.books, points: request.points, baseRevision: request.baseRevision, requestId: request.requestId,
    }, ACTION_TIMEOUT_MS)
    if (pendingBatchTraining === request) pendingBatchTraining = null
    if (!canStart()) return 'started'
    return 'started'
  } catch (error) {
    const recovery = await resolveTrainingStartConflict(epoch, playerId, error)
    if (recovery.inProgress) {
      if (pendingBatchTraining === request) pendingBatchTraining = null
      return recovery.uncertain ? 'started' : 'resumed'
    }
    if (pendingBatchTraining === request) {
      if (!recovery.uncertain) pendingBatchTraining = null
      else if (recovery.recoveredGame && onlineState.revision > request.baseRevision) request.baseRevision = onlineState.revision
    }
    if (recovery.uncertain) throw new OnlineUncertainError('服务器开训结果尚未确认，请稍后点「继续」。')
    throw error
  }
}

export type TrainingSettlementResult = { cardId: string; recycled: boolean; points: number; ca?: number }
export class TrainingSettlementClosedError extends Error {}

export async function settleBatchTrainingRoundOnline(pending: PendingTrainingSettlement): Promise<TrainingSettlementResult> {
  const userId = onlineState.user?.id
  const scope = syncedGame
  if (!userId || !scope || !isOnlineMode()) throw new Error('请先连接服务器')
  writePendingTrainingSettlement(scope, userId, pending)
  let receipt: TrainingSettlementResult | undefined
  try {
    await protectedGameAction('/api/training/settle-round', () => ({
      playerId: pending.playerId, session: pending.session, card: { id: pending.cardId }, requestId: pending.requestId,
      recycleRule: pending.recycleRule, baseRevision: onlineState.revision,
    }), value => {
      const recovery = (value as ActionPatchResult).recovery
      if (!recovery || typeof recovery.cardId !== 'string' || typeof recovery.recycled !== 'boolean' ||
          typeof recovery.points !== 'number' || !Number.isSafeInteger(recovery.points) || recovery.points < 0) return
      receipt = {
        cardId: recovery.cardId, recycled: recovery.recycled, points: recovery.points,
        ...(typeof recovery.ca === 'number' && Number.isFinite(recovery.ca) ? { ca: recovery.ca } : {}),
      }
    })
  } catch (error) {
    if (error instanceof HttpError && error.payload?.settlementClosed === true) {
      clearPendingTrainingSettlement(scope, userId, pending.requestId)
      throw new TrainingSettlementClosedError(error.message)
    }
    throw error
  }
  if (!receipt) throw new Error('服务器尚未确认本轮培养结果')
  clearPendingTrainingSettlement(scope, userId, pending.requestId)
  return receipt
}

export async function buyShopBookOnline(skillId: string): Promise<GameState> {
  return protectedGameAction('/api/shop/buy', { skillId })
}

export function buyShopItemOnline(itemId: string): Promise<GameState> {
  return protectedGameAction('/api/shop/buy', { itemId })
}

export async function useAttrBreakthroughBookOnline(
  playerId: string,
  attr: import('./game/types.ts').AttrKey,
): Promise<Extract<PeakBreakthroughResult, { ok: true }>> {
  let outcome: PeakBreakthroughResult | undefined
  await protectedGameAction('/api/shop/use-breakthrough-book', { playerId, attr }, result => {
    outcome = result as PeakBreakthroughResult
  })
  if (!outcome?.ok) throw new Error('服务器未返回属性突破结果')
  return outcome
}

export function healMinorInjuryOnline(playerId: string): Promise<GameState> {
  return protectedGameAction('/api/injury/heal', { playerId })
}

export function useProMedicalTeamOnline(playerId: string): Promise<GameState> {
  return protectedGameAction('/api/injury/pro-medical-team', { playerId })
}

export function equipClubCosmeticsOnline(changes: ClubCosmeticsChange): Promise<GameState> {
  return protectedGameAction('/api/club/cosmetics', changes)
}

export async function claimAchievementOnline(id?: string): Promise<Extract<AchievementClaimResult, { ok: true }>> {
  let outcome: AchievementClaimResult | undefined
  await protectedGameAction('/api/achievements/claim', id ? { id } : { all: true }, result => {
    outcome = result as AchievementClaimResult
  })
  if (!outcome?.ok) throw new Error('服务器未返回成就领取结果')
  return outcome
}

export async function chooseBoardAmbitionOnline(
  ambition: import('./game/types.ts').BoardAmbition,
  options: { scope?: 'offseason' | 'current'; tier?: import('./game/types.ts').TierId; focus?: import('./game/types.ts').BoardFocus; lock?: boolean } = {},
): Promise<GameState> {
  return protectedGameAction('/api/board/choose', () => ({
    baseRevision: onlineState.revision,
    ambition,
    ...(options.scope ? { scope: options.scope } : {}),
    ...(options.tier ? { tier: options.tier } : {}),
    ...(options.focus ? { focus: options.focus } : {}),
    ...(options.lock ? { lock: true } : {}),
  }))
}

export async function chooseBoardFocusOnline(
  focus: import('./game/types.ts').BoardFocus,
  options: { scope?: 'offseason' | 'current'; tier?: import('./game/types.ts').TierId } = {},
): Promise<GameState> {
  return protectedGameAction('/api/board/choose', () => ({
    baseRevision: onlineState.revision,
    focus,
    ...(options.scope ? { scope: options.scope } : {}),
    ...(options.tier ? { tier: options.tier } : {}),
  }))
}

export async function adjustBoardBudgetOnline(transferDelta: number): Promise<GameState> {
  return protectedGameAction('/api/board/slider', () => ({ transferDelta, baseRevision: onlineState.revision }))
}

export async function upgradeFacilityOnline(facilityId: import('./game/types.ts').FacilityId): Promise<GameState> {
  return protectedGameAction('/api/club/upgrade', () => ({ facilityId, baseRevision: onlineState.revision }))
}

export async function upgradePositionWingOnline(wing: import('./game/types.ts').PositionFacilityId): Promise<GameState> {
  return protectedGameAction('/api/club/position-complex/upgrade', () => ({ wing, baseRevision: onlineState.revision }))
}

export async function unlockPositionBuilderOnline(): Promise<GameState> {
  return protectedGameAction('/api/club/position-complex/unlock-builder', () => ({ baseRevision: onlineState.revision }))
}

export async function nextWorldSeasonOnline(): Promise<GameState> {
  const next = await onlineGameAction('/api/world/next-season', {})
  if (publicWorld) void refreshPublicWorld()
  return next
}

async function requireSyncedOnline(): Promise<void> {
  const epoch = sessionEpoch
  const hadActiveSave = !!(pendingGame || saving)
  await flushOnlineNow()
  if (resyncPending) await resyncPending
  // 早前后台 PUT 超时中断，或本次排队 PUT 遇到 502/503/504/断网快败后，用原版本重试一次，避免页面被旧瞬断错误永久锁死。
  if (epoch === sessionEpoch && isOnlineMode() && interruptedSave?.epoch === epoch && (!hadActiveSave || !interruptedSave.timedOut)) {
    const retry = interruptedSave
    interruptedSave = null
    pendingGame = retry.game
    pendingRevision = retry.baseRevision
    await flushSave()
    await flushOnlineNow()
    if (resyncPending) await resyncPending
  }
  if (onlineState.status !== 'online') throw new Error('请先连接服务器')
  if (onlineState.error) {
    if (saveErrorRetryable) throw new OnlineUncertainError(onlineState.error)
    throw new Error(onlineState.error)
  }
}

export function submitTourOnline(action: import('./game/tours.ts').TourRequest) {
  return onlineGameAction('/api/tours', action, 60_000)
}

async function onlineGameAction(endpoint: string, body: Record<string, unknown>, timeoutMs?: number): Promise<GameState> {
  await requireSyncedOnline()
  return submitGameAction(endpoint, body, timeoutMs)
}

/** 把轻量操作回包按基线版本合并进当前权威快照；迟到/跳号响应不覆盖已推进的状态。 */
function applyActionResultPatch(epoch: number, result: ActionPatchResult, options: { advance?: boolean } = {}): GameState | null {
  if (epoch !== sessionEpoch || !isOnlineMode() || !syncedGame || !Number.isSafeInteger(result.revision)) return null
  if (result.revision < onlineState.revision) return syncedGame
  if (result.baseRevision !== undefined && onlineState.revision < result.baseRevision) return null
  if (result.revision === onlineState.revision && result.baseRevision !== undefined && result.baseRevision < onlineState.revision) return syncedGame
  if (!result.patch) return null
  const complete = result.patchComplete === true
  const allowPartialWithPending = options.advance !== false && !complete && !!pendingGame
  const advance = options.advance !== false && (complete || allowPartialWithPending)
  // 409 的局部卡片/训练信息只用于提示和恢复本次操作，不能把全局版本推进到不含对方战术变更的版本。
  if (options.advance !== false && !advance) return null
  const previousRevision = onlineState.revision
  const patchBase = result.baseRevision ?? previousRevision
  const patch: StatePatchResponse = {
    type: 'state-patch',
    baseRevision: patchBase,
    revision: result.revision,
    patch: result.patch,
    ...(result.remove?.length ? { remove: result.remove } : {}),
  }
  const next = applyStatePatch(syncedGame, patch, { incremental: true })
  noteSyncedGame(next)
  if (allowPartialWithPending) {
    deferredResync = true
    resyncIncomplete = true
  }
  let displayGame = next
  if (pendingGame) {
    // 后台轻量动作在途期间若有未落盘的本地保存（如刚跳过挑战的终场快照），
    // 把服务器增量补丁合并到 pendingGame 并推进基线版本，绝不拿仍含旧 activeMatch 的 syncedGame 覆写页面。
    if (pendingRevision >= patchBase && pendingRevision <= result.revision) {
      pendingGame = applyStatePatch(pendingGame, patch, { incremental: true })
      if (advance) pendingRevision = Math.max(pendingRevision, result.revision)
    }
    displayGame = pendingGame
  }
  if (advance) {
    onlineState.revision = Math.max(onlineState.revision, result.revision)
    onlineState.lastSync = Date.now()
    clearSyncError({ clearInterruptedIfAdvanced: true, clearNonInterrupted: true })
  }
  remoteGameHandler?.(displayGame)
  notify()
  return displayGame
}

function applyHttpRecovery(epoch: number, error: unknown): boolean {
  if (!(error instanceof HttpError) || !error.payload) return false
  const payload = error.payload
  if (payload.game && typeof payload.revision === 'number' && Number.isSafeInteger(payload.revision)) {
    return applyRecoveredSnapshot(epoch, { game: payload.game as GameState, revision: payload.revision }, { requireClearQueue: true }) !== null
  }
  if (payload.patch && typeof payload.revision === 'number' && Number.isSafeInteger(payload.revision)) {
    const complete = payload.patchComplete === true
    return applyActionResultPatch(epoch, {
      revision: payload.revision,
      baseRevision: typeof payload.baseRevision === 'number' && Number.isSafeInteger(payload.baseRevision) ? payload.baseRevision : undefined,
      patchComplete: complete,
      patch: payload.patch as Record<string, unknown>,
      ...(Array.isArray(payload.remove) ? { remove: payload.remove as string[] } : {}),
    }, { advance: complete }) !== null
  }
  return false
}

async function submitGameAction(endpoint: string, body: Record<string, unknown> | (() => Record<string, unknown>), timeoutMs?: number, receive?: (result: unknown) => void): Promise<GameState> {
  const epoch = sessionEpoch
  const slim = SLIM_ACTION_ENDPOINTS.has(endpoint)
  let releaseAction!: () => void
  const actionDone = new Promise<void>((resolve) => { releaseAction = resolve })
  inFlightActionCount++
  inFlightActionWaiters.add(actionDone)
  let result: ActionPatchResult
  let nextGame: GameState | null = null
  try {
    const actionHeaders: Record<string, string> = { 'Content-Type': 'application/json' }
    if (slim) actionHeaders['X-FM-Slim'] = '1'
    if (syncedGame && !resyncIncomplete && !pendingGame && Number.isSafeInteger(onlineState.revision) && onlineState.revision >= 0) {
      actionHeaders['X-FM-Base-Rev'] = String(onlineState.revision)
    }
    result = await requestJson<ActionPatchResult>(endpoint, {
      method: 'POST',
      headers: actionHeaders,
      body: JSON.stringify(typeof body === 'function' ? body() : body),
    }, timeoutMs)
    if (epoch !== sessionEpoch || !isOnlineMode()) throw new Error('联机会话已变化')
    if (!Number.isSafeInteger(result.revision)) throw new Error('服务器返回的存档无效，请刷新检查。')
    nextGame = result.game ?? null
    let appliedPatch = false
    if (!nextGame && result.patch) {
      nextGame = applyActionResultPatch(epoch, result)
      appliedPatch = !!nextGame
    }
    if (!nextGame && result.revision <= onlineState.revision && syncedGame) {
      // 迟到/重复响应：本地版本已经包含这次操作，不再回退覆盖。
      nextGame = syncedGame
    }
    if (!nextGame) {
      const current = await requestJson<{ game: GameState; revision: number }>('/api/game', undefined, slim ? TRAINING_RECOVERY_TIMEOUT_MS : RECOVERY_TIMEOUT_MS)
      if (current.game && Number.isSafeInteger(current.revision) && current.revision >= result.revision) {
        nextGame = current.game
        result.revision = current.revision
      }
    }
    if (!nextGame) throw new Error('服务器返回的存档无效，请刷新检查。')
    if (epoch !== sessionEpoch || !isOnlineMode()) throw new Error('联机会话已变化')
    hydrateOnlineGame(nextGame)
    if (!appliedPatch && result.revision >= onlineState.revision) {
      onlineState.revision = result.revision
      onlineState.lastSync = Date.now()
      noteSyncedGame(nextGame)
      clearSyncError({ clearInterruptedIfAdvanced: true, clearNonInterrupted: true })
      if (!pendingGame) remoteGameHandler?.(nextGame)
      notify()
    }
  } finally {
    inFlightActionCount = Math.max(0, inFlightActionCount - 1)
    inFlightActionWaiters.delete(actionDone)
    releaseAction()
  }
  receive?.(result)
  return nextGame
}

export async function initOnline(): Promise<GameState | null> {
  const game = await restoreSession()
  if (game) return game
  return null
}

/** 让本地离线流程也保留一份最新存档；联网时再由 remoteSaver 推送。 */
export function saveLocally(game: GameState): void {
  saveGame(game)
}

/** 联机友谊赛对手名单：服务器返回权威阵容（其他教练的球队也一样）。 */
export async function fetchFriendlyTeam(clubId: string): Promise<{ team: AITeam } | { error: string }> {
  const response = await fetch('/api/world/friendly-team', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders() },
    body: JSON.stringify({ clubId }),
  })
  const data = await response.json().catch(() => ({})) as { team?: AITeam; error?: string }
  return response.ok && data.team ? { team: data.team } : { error: data.error ?? '服务器没有返回对手名单' }
}

export async function createAgentTokenOnline(): Promise<string> {
  const data = await requestJson<{ token: string }>('/api/agent/token', { method: 'POST' })
  return data.token
}

export async function revokeAgentTokenOnline(): Promise<void> {
  await requestJson('/api/agent/revoke', { method: 'POST' })
}
