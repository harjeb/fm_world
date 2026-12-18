import { paintKitMarker, type MatchKits } from './club-kit.ts'
/**
 * 新引擎的球场（docs/pes2d-migration-plan.md，路线 C）：直接画 pes2d 的物理比赛。
 *
 * 和旧的 v3 画法最大的区别：
 *   - 不再有“动作队列 + 10 Hz 圆点追目标”。球员和球的位置就是物理比赛每一步（1/60 秒）算出来的，
 *     球员有加速度、转向、体力，球有滚动、飞行高度和落地弹跳，画面每帧直接读它们；
 *   - 友谊赛：画面循环按“速度档”推进比赛，本地引擎就是画面引擎；
 *   - 联赛：浏览器里另有一份画面引擎，从权威存档复制出来，按现实时钟追赶比赛时间（看不到未来的事件）。
 *     教练换人 / 改战术、断线重连这些让两份引擎对不上的时候，画面引擎重新从权威存档复制一份。
 *
 * 这里不判定任何比赛结果；只读状态、画图、推进到“该播到的时刻”。
 */
import { displayClock, EXTRA_TIME_FACTOR, LEAGUE_REALTIME_SECONDS, LOGIC_MATCH_SECONDS } from '../game/match/time.ts'
import { SHOUT_META, SHOUT_MOOD_META } from '../game/match/shouts.ts'
import { convexHull } from '../game/match/visualization.ts'
import type { MatchSide, MatchState, ShootoutState } from '../game/match/types.ts'
import { PesEngine, type GameEngine } from '../game/pes/engine.ts'
import type { PesMatch } from '../game/pes/sim.ts'
import type { PesPhase, PitchSpec, RestartType } from '../game/pes/spec.ts'
import {
  buildTraceMatchState,
  decodeTraceChunk,
  findCheckpointForFrame,
  findFrameForClock,
  findRestartForFrame,
  sampleInterpolatedFrame,
  traceFrameTime,
  type DecodedTraceChunk,
  type InterpolatedTraceFrame,
  type TraceFxKind,
  type TracePitchSpec,
  type TraceRosterPlayer,
  type TraceWindowMeta,
} from '../game/pes/trace.ts'
import { leagueClockNow, leagueMatchClock } from '../game/realtime.ts'
import type { ActiveMatchSave, CommentaryEntry, MatchLogEntry } from '../game/types.ts'
import { fetchLiveTraceChunk, fetchLiveTraceMeta, isOnlineMode } from '../online.ts'
import { inkOn } from './components.ts'
import { clockText, shortName } from './format.ts'
import { game, ui } from './state.ts'
import { spectateActiveMatch, spectateKits, spectateStore } from './spectate-store.ts'
import { spectateSeedOf } from '../game/spectate.ts'
import { normalizeTraceRosterNumbers } from '../game/shirt-numbers.ts'
import type { MatchEnvironment } from '../game/match/environment.ts'
import { drawPitchSurfaceOverlay, drawPitchWeatherOverlay, pitchSurfacePalette, usesHiVisBall } from './pitch-weather.ts'

const fonts = 'Bahnschrift, "Segoe UI", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif'
const GOALKEEPER_FILL = '#f4f6f8'

export interface PesViewHooks {
  /** 整页重绘：比分、文字直播、数据条都在 HTML 里 */
  refresh(): void
  /** 友谊赛踢完了，该进入赛后页 */
  finished(): void
  /** 友谊赛进行中定期存档（受伤记录、断线续赛） */
  save(engine: GameEngine): void
}

let hooks: PesViewHooks | null = null

export function setPesViewHooks(next: PesViewHooks | null): void {
  hooks = next
}

/** 友谊赛播放速度：每现实秒推进多少模拟秒。三档对应以前一场约 14 / 9 / 5 分钟（含死球时间）。 */
const FRIENDLY_RATE: Record<number, number> = { 4000: 1.15, 2700: 1.7, 1350: 3.4 }
/** 一帧里最多推进多少个物理步，防止切回标签页后一次算太久。 */
const MAX_STEPS_PER_FRAME = 600
/** 联赛画面落后现实时钟超过这么多模拟秒（比如标签页挂在后台），直接复制权威存档，不逐帧追。 */
const RESYNC_LAG = 20
const BANNER_MS = 2600
/** 第三方杯赛观战（只读无喊话）滞后 5 现实秒播放，配合服务端 0 前瞻防剧透确保平稳帧缓冲；开球前 15 秒平滑建满缓冲，避免 00:00 干等。 */
const SPECTATE_BUFFER_MS = 5_000
const SPECTATE_BUFFER_RAMP_MS = 15_000
/** 局部截断分片续拉的最小冷却（避免边界帧差引发 60fps 重复请求）。 */
const PARTIAL_CHUNK_REFETCH_COOLDOWN_MS = 1_500

const RESTART_LABEL: Record<RestartType, string> = {
  kickoff: '开球',
  throwin: '界外球',
  corner: '角球',
  goalkick: '球门球',
  fk: '任意球',
  penalty: '点球',
}

interface Banner {
  text: string
  tone: 'goal' | 'save' | 'yellow' | 'red' | 'whistle' | 'shout'
  since: number
  until: number
}

type BannerNotice = Pick<Banner, 'text' | 'tone'> & { duration: number }

interface ShootoutImpact {
  kind: 'goal' | 'save' | 'post' | 'wide'
  y: number
  since: number
  dur: number
}

interface ShoutBubble {
  playerId: string
  icon: string
  label: string
  color: string
  since: number
  until: number
}

interface PitchFx {
  x: number
  y: number
  color: string
  r0: number
  r1: number
  alpha: number
  width: number
  since: number
  dur: number
}

export interface PesTraceLoader {
  fetchMeta(matchId: string, full?: boolean): Promise<TraceWindowMeta>
  fetchChunk(matchId: string, chunkIndex: number, rev?: string): Promise<{ status: 'ok'; bytes: Uint8Array; rev?: string } | { status: 'stale'; rev?: string }>
}

let traceLoaderOverride: PesTraceLoader | null = null

export function setPesTraceLoaderForTest(loader: PesTraceLoader | null): void {
  traceLoaderOverride = loader
}

interface TracePlaybackState {
  jobId: string
  advertisedRev: string
  targetRev: string
  requestGeneration: number
  meta: TraceWindowMeta | null
  rosterByPid: Map<number, TraceRosterPlayer>
  chunks: Map<number, DecodedTraceChunk>
  loadingChunks: Set<number>
  chunkFetchedAt: Map<number, number>
  chunkFetchedFrames: Map<number, number>
  loadingMeta: boolean
  pendingMeta: TraceWindowMeta | null
  pendingChunks: Map<number, DecodedTraceChunk>
  pendingLoadingChunks: Set<number>
  pendingChunkFetchedAt: Map<number, number>
  pendingChunkFetchedFrames: Map<number, number>
  lastMetaFetchAt: number
  cursorFrame: number
  maxTargetClock: number
  initialized: boolean
  fxSeen: number
  logSeen: number
  lastSample: InterpolatedTraceFrame | null
  viewKey: string
  viewEngine: GameEngine | null
  retryAfter: number
  consecutiveErrors: number
  fallbackToLocal: boolean
  missing: boolean
}

const pv = {
  key: '',
  /** 画面推进、绘制的那份引擎：友谊赛 = ui.matchEngine 本身，联赛 = 私有副本 */
  sim: null as PesEngine | null,
  owned: false,
  /** 服务端权威 2D 直播轨迹状态（存在 liveTraceRev 时优先使用，避免跨浏览器分叉）。 */
  trace: null as TracePlaybackState | null,
  /** 上一次和哪份权威存档核对过（引擎对象 + 指令数 + 事件数），没变就不用再核对 */
  authRef: null as PesEngine | null,
  authSig: '',
  liveShoutsSig: '',
  frame: null as number | null,
  last: 0,
  /** 不足一个物理步的零头 */
  acc: 0,
  logSeen: 0,
  eventSeen: 0,
  scoreKey: '',
  refreshAt: 0,
  saveAt: 0,
  paintAt: 0,
  endAt: 0,
  banner: null as Banner | null,
  bannerQueue: [] as BannerNotice[],
  bubbles: [] as ShoutBubble[],
  fx: [] as PitchFx[],
  trail: [] as { x: number; y: number; at: number }[],
  shootoutImpact: null as ShootoutImpact | null,
  shootoutWasFrozen: false,
  shootoutLastBallY: 0,
  ground: null as HTMLCanvasElement | null,
  groundKey: '',
  kits: { home: '#4f9dff', away: '#ff5a5f' } as MatchKits,
  frames: 0,
  /** 缓存当前画布的布局宽度，避免 60fps 每帧读取 canvas.clientWidth 触发强制同步布局回流。 */
  measuredCanvas: null as HTMLCanvasElement | null,
  measuredClientWidth: 0,
  resizeObserver: null as ResizeObserver | null,
}

function cachedCanvasClientWidth(canvas: HTMLCanvasElement): number {
  if (typeof ResizeObserver === 'undefined') return canvas.clientWidth
  if (pv.measuredCanvas !== canvas) {
    pv.resizeObserver?.disconnect()
    pv.measuredCanvas = canvas
    pv.measuredClientWidth = canvas.clientWidth
    const observer = new ResizeObserver((entries) => {
      const entry = entries[entries.length - 1]
      const width = entry?.contentRect?.width
      pv.measuredClientWidth = width && width > 0 ? width : canvas.clientWidth
    })
    observer.observe(canvas)
    pv.resizeObserver = observer
  } else if (pv.measuredClientWidth <= 0) {
    pv.measuredClientWidth = canvas.clientWidth
  }
  return pv.measuredClientWidth
}

export function isPesEngine(engine: GameEngine | null | undefined): engine is PesEngine {
  return !!engine && engine.ruleSet === 'pes'
}

function reducedMotion(): boolean {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
}

/** 比赛正在走：联赛一直走，友谊赛没暂停就走。 */
function isLive(): boolean {
  if (ui.screen === 'spectate') return spectateStore.broadcast?.status === 'live' || spectateStore.broadcast?.status === 'finished'
  return ui.screen === 'match' && (!!game.activeMatch?.context.isLeague || !!game.activeMatch?.preplayed || ui.matchPlaying)
}

/** 当前画面所属的比赛：观战页用独立只读视图，绝不借用玩家自己的 game.activeMatch。 */
function viewMatch(): ActiveMatchSave | undefined {
  return ui.screen === 'spectate' ? spectateActiveMatch() : game.activeMatch
}

function keyOf(engine: PesEngine): string {
  return `${viewMatch()?.startedAt}|${engine.state.seed}|${engine.state.teams.map((team) => team.id).join('|')}`
}

function clearView(): void {
  if (pv.frame !== null) window.cancelAnimationFrame(pv.frame)
  pv.frame = null
  pv.sim = null
  pv.owned = false
  pv.trace = null
  pv.authRef = null
  pv.authSig = ''
  pv.liveShoutsSig = ''
  pv.last = 0
  pv.acc = 0
  pv.logSeen = 0
  pv.eventSeen = 0
  pv.scoreKey = ''
  pv.refreshAt = 0
  pv.saveAt = 0
  pv.endAt = 0
  pv.banner = null
  pv.bannerQueue = []
  pv.bubbles = []
  pv.fx = []
  pv.trail = []
  pv.shootoutImpact = null
  pv.shootoutWasFrozen = false
  pv.shootoutLastBallY = 0
  pv.resizeObserver?.disconnect()
  pv.resizeObserver = null
  pv.measuredCanvas = null
  pv.measuredClientWidth = 0
  if (liveRefreshTimer !== null) {
    globalThis.clearTimeout(liveRefreshTimer)
    liveRefreshTimer = null
  }
}

/** 离开比赛或换一场时清空。 */
export function resetPesView(): void {
  clearView()
  pv.key = ''
}

function wantsServerTrace(): { jobId: string; rev: string } | null {
  const active = viewMatch()
  if (!active?.preplayed || !active.liveJobId || !active.liveTraceRev) return null
  if (!isOnlineMode() && !traceLoaderOverride) return null
  return { jobId: active.liveJobId, rev: active.liveTraceRev }
}

function activeTraceLoader(): PesTraceLoader {
  if (traceLoaderOverride) return traceLoaderOverride
  if (ui.screen === 'spectate') {
    return {
      fetchMeta: (matchId, full) => fetchLiveTraceMeta(matchId, full, true),
      fetchChunk: (matchId, chunkIndex, rev) => fetchLiveTraceChunk(matchId, chunkIndex, rev, true),
    }
  }
  return { fetchMeta: fetchLiveTraceMeta, fetchChunk: fetchLiveTraceChunk }
}

function chunkIndexForClock(meta: TraceWindowMeta, clock: number): number {
  let picked = meta.chunks[0]?.index ?? 0
  for (const item of meta.chunks) {
    if (item.startTime <= clock) picked = item.index
    if (item.endTime >= clock) return item.index
  }
  return picked
}

function countFxAtOrBefore(meta: TraceWindowMeta, frame: number): number {
  let lo = 0
  let hi = meta.fx.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (meta.fx[mid].frame <= frame) lo = mid + 1
    else hi = mid
  }
  return lo
}

function makeTraceState(jobId: string, rev: string): TracePlaybackState {
  return {
    jobId,
    advertisedRev: rev,
    targetRev: rev,
    requestGeneration: 0,
    meta: null,
    rosterByPid: new Map(),
    chunks: new Map(),
    loadingChunks: new Set(),
    chunkFetchedAt: new Map(),
    chunkFetchedFrames: new Map(),
    loadingMeta: false,
    pendingMeta: null,
    pendingChunks: new Map(),
    pendingLoadingChunks: new Set(),
    pendingChunkFetchedAt: new Map(),
    pendingChunkFetchedFrames: new Map(),
    lastMetaFetchAt: 0,
    cursorFrame: 0,
    maxTargetClock: 0,
    initialized: false,
    fxSeen: 0,
    logSeen: 0,
    lastSample: null,
    viewKey: '',
    viewEngine: null,
    retryAfter: 0,
    consecutiveErrors: 0,
    fallbackToLocal: false,
    missing: false,
  }
}

function isUsingServerTrace(tr: TracePlaybackState | null): tr is TracePlaybackState {
  return !!tr && !tr.fallbackToLocal
}

let liveRefreshTimer: ReturnType<typeof setTimeout> | null = null

function scheduleLiveRefresh(): void {
  if (!hooks || liveRefreshTimer !== null) return
  liveRefreshTimer = globalThis.setTimeout(() => {
    liveRefreshTimer = null
    hooks?.refresh()
  }, 0)
}

/** 直播播映目标逻辑时钟：自己参赛保持 0 延迟（喊话实时显示）；第三方观战滞后 5 现实秒提供平滑缓冲。 */
function playbackTargetClock(active: ActiveMatchSave): number {
  if (ui.screen === 'spectate') {
    const nowMs = leagueClockNow()
    const elapsedMs = Math.max(0, nowMs - active.startedAt)
    const bufferMs = Math.min(SPECTATE_BUFFER_MS, (elapsedMs / SPECTATE_BUFFER_RAMP_MS) * SPECTATE_BUFFER_MS)
    return leagueMatchClock(active, nowMs - bufferMs)
  }
  return leagueMatchClock(active)
}

/** 同一次播放流内单调非递减目标时钟：吸收微小抖动，防止时钟倒退导致动画定格。 */
function monotonicTargetClock(tr: TracePlaybackState, active: ActiveMatchSave): number {
  const raw = playbackTargetClock(active)
  if (raw < tr.maxTargetClock && tr.maxTargetClock - raw < 15) {
    return tr.maxTargetClock
  }
  tr.maxTargetClock = raw
  return raw
}

function scheduleNextFrameIfNeeded(): void {
  if (pv.frame === null && (isLive() || pv.banner || pv.bubbles.length > 0)) {
    pv.frame = window.requestAnimationFrame(frame)
  }
}

function resetTraceRequests(tr: TracePlaybackState): void {
  tr.requestGeneration++
  tr.loadingMeta = false
  tr.loadingChunks.clear()
  tr.pendingMeta = null
  tr.pendingChunks = new Map()
  tr.pendingLoadingChunks = new Set()
  tr.pendingChunkFetchedAt = new Map()
  tr.pendingChunkFetchedFrames = new Map()
  tr.lastMetaFetchAt = 0
}

function traceRequestFailed(tr: TracePlaybackState, error: unknown): void {
  tr.missing = (error as { status?: number } | null)?.status === 404
  tr.consecutiveErrors++
  tr.retryAfter = performance.now() + Math.min(8000, 1200 * tr.consecutiveErrors)
  if (!tr.missing && tr.consecutiveErrors < 3 && !tr.fallbackToLocal) return
  resetTraceRequests(tr)
  if (!tr.fallbackToLocal) {
    tr.fallbackToLocal = true
    hooks?.refresh()
  }
}

function requestTraceChunk(tr: TracePlaybackState, meta: TraceWindowMeta, chunkIndex: number, isPending: boolean, now: number): void {
  const chunkMeta = meta.chunks.find((item) => item.index === chunkIndex)
  if (now < tr.retryAfter || !chunkMeta) return
  const targetMap = isPending ? tr.pendingChunks : tr.chunks
  const loadingSet = isPending ? tr.pendingLoadingChunks : tr.loadingChunks
  const fetchedAtMap = isPending ? tr.pendingChunkFetchedAt : tr.chunkFetchedAt
  const fetchedFramesMap = isPending ? tr.pendingChunkFetchedFrames : tr.chunkFetchedFrames
  // 跨越播出边界的当前分片会随服务器时钟增长：已缓存前缀不够长时允许重新拉取并覆盖；
  // 若服务器上次返回的前缀少于当前 meta 预期帧数，加冷却避免 60fps 无限死循环重拉。
  const availableFrames = Math.min(meta.chunkFrames, chunkMeta.endFrame - chunkMeta.startFrame + 1)
  const cached = targetMap.get(chunkIndex)
  if (loadingSet.has(chunkIndex) || (cached && cached.count >= availableFrames)) return
  if (cached && cached.count > 0) {
    const lastFetchedAt = fetchedAtMap.get(chunkIndex) ?? 0
    const lastExpected = fetchedFramesMap.get(chunkIndex) ?? 0
    const metaExpanded = availableFrames > lastExpected
    const curChunk = Math.floor(tr.cursorFrame / meta.chunkFrames)
    const localCursor = tr.cursorFrame - chunkIndex * meta.chunkFrames
    const runningDry = !isPending && curChunk === chunkIndex && cached.count - localCursor <= 20
    if (!metaExpanded && !runningDry && now - lastFetchedAt < PARTIAL_CHUNK_REFETCH_COOLDOWN_MS) return
  }
  loadingSet.add(chunkIndex)
  fetchedAtMap.set(chunkIndex, now)
  fetchedFramesMap.set(chunkIndex, availableFrames)
  const expectedRev = meta.rev
  const generation = tr.requestGeneration
  const isCurrent = () => pv.trace === tr && tr.requestGeneration === generation &&
    (isPending ? tr.pendingChunks === targetMap : tr.chunks === targetMap)
  void activeTraceLoader().fetchChunk(tr.jobId, chunkIndex, expectedRev).then((res) => {
    if (!isCurrent()) return
    loadingSet.delete(chunkIndex)
    if (res.status === 'stale') {
      if (!isPending && res.rev && tr.pendingMeta?.rev === res.rev) return
      resetTraceRequests(tr)
      tr.targetRev = res.rev ?? ''
      tr.retryAfter = 0
      scheduleNextFrameIfNeeded()
      return
    }
    const decoded = decodeTraceChunk(res.bytes, meta.posScale)
    fetchedAtMap.set(chunkIndex, performance.now())
    if (isPending) {
      targetMap.set(chunkIndex, decoded)
      tryCommitPendingTrace(tr)
    } else if (tr.meta?.rev === expectedRev) {
      targetMap.set(chunkIndex, decoded)
      tr.consecutiveErrors = 0
      tr.retryAfter = 0
    }
    scheduleNextFrameIfNeeded()
  }).catch((error) => {
    if (!isCurrent()) return
    loadingSet.delete(chunkIndex)
    traceRequestFailed(tr, error)
  })
}

function tryCommitPendingTrace(tr: TracePlaybackState): boolean {
  const pending = tr.pendingMeta
  const active = viewMatch()
  if (!pending || !active) return false
  // 直播分片的公开时钟停在请求时刻，浏览器时钟在等待响应时仍会前进。
  const targetClock = Math.min(playbackTargetClock(active), pending.allowedClock)
  const needChunk = chunkIndexForClock(pending, targetClock)
  if (!tr.pendingChunks.get(needChunk)?.count) return false

  const prevRev = tr.meta?.rev ?? ''
  const wasLocal = tr.fallbackToLocal
  tr.fallbackToLocal = false
  tr.consecutiveErrors = 0
  tr.retryAfter = 0
  tr.meta = pending
  tr.chunks = tr.pendingChunks
  tr.loadingChunks = tr.pendingLoadingChunks
  tr.chunkFetchedAt = tr.pendingChunkFetchedAt
  tr.chunkFetchedFrames = tr.pendingChunkFetchedFrames
  tr.rosterByPid = new Map(normalizeTraceRosterNumbers(pending.roster).map((item) => [item.pid, item]))
  tr.pendingMeta = null
  tr.pendingChunks = new Map()
  tr.pendingLoadingChunks = new Set()
  tr.pendingChunkFetchedAt = new Map()
  tr.pendingChunkFetchedFrames = new Map()
  tr.maxTargetClock = targetClock

  const nextFrame = findFrameForClock(tr.chunks, tr.meta, targetClock)
  tr.cursorFrame = nextFrame
  const cp = playbackCheckpointForFrame(tr.meta, nextFrame)
  const checkpointLogs = cp?.logCount ?? 0
  if (wasLocal && pv.sim) {
    tr.initialized = true
    tr.logSeen = targetClock - pv.sim.state.clock > RESYNC_LAG ? checkpointLogs : Math.min(pv.logSeen, checkpointLogs)
    tr.fxSeen = countFxAtOrBefore(tr.meta, nextFrame)
    pv.sim = null
    pv.owned = false
  } else if (!tr.initialized) {
    tr.initialized = true
    tr.logSeen = checkpointLogs
    tr.fxSeen = countFxAtOrBefore(tr.meta, nextFrame)
  } else if (prevRev !== tr.meta.rev) {
    // 喊话重算切换到新轨迹：保留较小的 logSeen 让新触发的喊话/进球正常弹横幅，不重播更早的旧横幅
    tr.logSeen = Math.min(tr.logSeen, checkpointLogs)
    tr.fxSeen = countFxAtOrBefore(tr.meta, nextFrame)
  }
  tr.lastSample = null
  tr.viewKey = ''
  tr.viewEngine = null
  pv.fx = []
  pv.trail = []
  hooks?.refresh()
  return true
}

function requestTraceMeta(tr: TracePlaybackState, now: number): void {
  if (tr.loadingMeta || now < tr.retryAfter) return
  tr.loadingMeta = true
  tr.lastMetaFetchAt = now
  const generation = tr.requestGeneration
  void activeTraceLoader().fetchMeta(tr.jobId, false).then((nextMeta) => {
    if (pv.trace !== tr || tr.requestGeneration !== generation) return
    tr.loadingMeta = false
    const active = viewMatch()
    const targetClock = active ? playbackTargetClock(active) : 0
    tr.targetRev = nextMeta.rev
    if (!tr.fallbackToLocal && tr.meta && tr.meta.rev === nextMeta.rev) {
      // 同版本窗口向后推进：无缝保留已缓存帧块，只追加新解锁的窗口与下一块
      tr.meta = nextMeta
      if (tr.rosterByPid.size !== nextMeta.roster.length) {
        tr.rosterByPid = new Map(normalizeTraceRosterNumbers(nextMeta.roster).map((item) => [item.pid, item]))
      }
      const needChunk = chunkIndexForClock(nextMeta, targetClock)
      if (tr.chunks.has(needChunk)) tr.consecutiveErrors = 0
      requestTraceChunk(tr, nextMeta, needChunk, false, performance.now())
      requestTraceChunk(tr, nextMeta, needChunk + 1, false, performance.now())
    } else {
      // 首次载入或喊话重算产出新版本：先在后台拉取新版本当前块，就绪后原子切换
      tr.pendingMeta = nextMeta
      tr.pendingChunks = new Map()
      tr.pendingLoadingChunks = new Set()
      tr.pendingChunkFetchedAt = new Map()
      tr.pendingChunkFetchedFrames = new Map()
      const needChunk = chunkIndexForClock(nextMeta, Math.min(targetClock, nextMeta.allowedClock))
      requestTraceChunk(tr, nextMeta, needChunk, true, performance.now())
    }
    scheduleNextFrameIfNeeded()
  }).catch((error) => {
    if (pv.trace !== tr || tr.requestGeneration !== generation) return
    tr.loadingMeta = false
    traceRequestFailed(tr, error)
  })
}

function ensureTracePlayback(engine: PesEngine, now: number): TracePlaybackState | null {
  const key = keyOf(engine)
  if (pv.key !== key) {
    clearView()
    pv.key = key
  }
  const want = wantsServerTrace()
  if (!want) {
    pv.trace = null
    return null
  }
  if (!pv.trace || pv.trace.jobId !== want.jobId) {
    pv.trace = makeTraceState(want.jobId, want.rev)
  }
  const tr = pv.trace
  if (tr.advertisedRev !== want.rev) {
    tr.advertisedRev = want.rev
    tr.targetRev = want.rev
    resetTraceRequests(tr)
    tr.missing = false
    tr.consecutiveErrors = 0
    tr.retryAfter = 0
  }
  if (tr.missing) return null
  const active = viewMatch()
  const targetClock = active ? monotonicTargetClock(tr, active) : 0

  // 需要首次加载或切换到新版本
  if (tr.fallbackToLocal || !tr.meta || tr.meta.rev !== tr.targetRev) {
    if (tr.pendingMeta) {
      if (!tryCommitPendingTrace(tr)) {
        const need = chunkIndexForClock(tr.pendingMeta, Math.min(targetClock, tr.pendingMeta.allowedClock))
        requestTraceChunk(tr, tr.pendingMeta, need, true, now)
      }
    } else if (now - tr.lastMetaFetchAt >= 1200 || tr.lastMetaFetchAt === 0) {
      requestTraceMeta(tr, now)
    }
  }
  if (tr.fallbackToLocal) return null

  // 稳态播映：预取当前块与下一块，接近防剧透窗口边缘时提前拉新窗口，释放更早的旧块
  if (tr.meta?.rev === tr.targetRev) {
    const curChunk = Math.floor(tr.cursorFrame / tr.meta.chunkFrames)
    const needChunk = chunkIndexForClock(tr.meta, targetClock)
    requestTraceChunk(tr, tr.meta, curChunk, false, now)
    requestTraceChunk(tr, tr.meta, needChunk, false, now)
    requestTraceChunk(tr, tr.meta, needChunk + 1, false, now)
    const keepFrom = Math.max(0, Math.min(curChunk, needChunk) - 2)
    for (const cachedIdx of tr.chunks.keys()) {
      if (cachedIdx < keepFrom) {
        tr.chunks.delete(cachedIdx)
        tr.chunkFetchedAt.delete(cachedIdx)
        tr.chunkFetchedFrames.delete(cachedIdx)
      }
    }
    const bufferLeft = tr.meta.allowedClock - targetClock
    const hasMoreFrames = tr.meta.allowedFrame < Math.max(0, tr.meta.frameCount - 1)
    const nearEdge = (!tr.meta.complete || hasMoreFrames) && (
      bufferLeft < 14
      || needChunk >= tr.meta.chunks.length
      || tr.meta.recomputing
    )
    const urgentEdge = tr.meta.recomputing
      || bufferLeft < (ui.screen === 'spectate' ? 2.5 : 4)
      || (!!active?.extendedLive && targetClock >= tr.meta.durationSeconds * EXTRA_TIME_FACTOR - 2)
    const refreshMs = urgentEdge ? 500 : 2000
    if (nearEdge && now - tr.lastMetaFetchAt >= refreshMs) {
      requestTraceMeta(tr, now)
    }
  }
  return tr
}

function advanceTrace(tr: TracePlaybackState, dt: number, targetClock: number): void {
  const meta = tr.meta
  if (!meta || !tr.initialized) return
  const maxAllowed = Math.min(meta.allowedFrame, Math.max(0, meta.frameCount - 1))
  const curIdx = Math.min(maxAllowed, Math.max(0, Math.floor(tr.cursorFrame)))
  const curTime = traceFrameTime(tr.chunks, meta, curIdx)
  if (curTime === null) {
    const needChunk = chunkIndexForClock(meta, targetClock)
    if (tr.chunks.has(needChunk)) {
      const jumped = findFrameForClock(tr.chunks, meta, targetClock)
      tr.cursorFrame = jumped
      const cp = playbackCheckpointForFrame(meta, jumped)
      if (cp) tr.logSeen = cp.logCount
      tr.fxSeen = countFxAtOrBefore(meta, jumped)
      pv.fx = []
    }
    return
  }

  const lag = Math.min(targetClock, meta.allowedClock) - curTime
  if (lag > RESYNC_LAG) {
    const needChunk = chunkIndexForClock(meta, targetClock)
    if (tr.chunks.has(needChunk)) {
      const jumped = findFrameForClock(tr.chunks, meta, targetClock)
      tr.cursorFrame = jumped
      const cp = playbackCheckpointForFrame(meta, jumped)
      if (cp) tr.logSeen = cp.logCount
      tr.fxSeen = countFxAtOrBefore(meta, jumped)
      pv.fx = []
      return
    }
  }

  const phase = findRestartForFrame(meta.restarts, curIdx)?.phase ?? 'play'
  const base = (meta.durationSeconds / LEAGUE_REALTIME_SECONDS) * meta.hz
  const boost = Math.min(5, (phase === 'play' ? 1 : 1.35) * (1 + 0.25 * Math.max(0, Math.min(8, lag))))
  let budget = dt * base * boost
  let cursor = tr.cursorFrame
  let guard = 0

  while (budget > 1e-6 && guard++ < 80) {
    const f = Math.floor(cursor)
    if (f >= maxAllowed) {
      cursor = maxAllowed
      break
    }
    const nextF = f + 1
    const t0 = traceFrameTime(tr.chunks, meta, f)
    const t1 = traceFrameTime(tr.chunks, meta, nextF)
    if (t0 === null || t1 === null) break

    if (t0 >= targetClock - 1e-4 && t1 > targetClock + 1e-4) {
      break
    }
    const toNext = nextF - cursor
    if (t1 > targetClock + 1e-4 && t1 > t0 + 1e-4) {
      const fracCap = Math.max(0, Math.min(1, (targetClock - t0) / (t1 - t0)))
      const maxCursor = f + fracCap
      cursor = Math.min(maxCursor, cursor + budget)
      break
    }
    if (budget >= toNext) {
      cursor = nextF
      budget -= toNext
    } else {
      cursor += budget
      budget = 0
    }
  }

  tr.cursorFrame = Math.min(maxAllowed, Math.max(0, cursor))
}

function traceViewEngineOf(baseEngine: PesEngine, tr: TracePlaybackState): GameEngine {
  const meta = tr.meta
  if (!meta || !tr.initialized) return baseEngine
  const frameIdx = Math.floor(tr.cursorFrame)
  const cp = findCheckpointForFrame(meta.checkpoints, frameIdx)
  // 检查点变化（进球/红黄牌/换人/喊话/战术）会立刻击穿缓存；常规体力采样放宽到 ~1.6 秒一桶减少高频重建开销。
  const bucket = Math.floor(frameIdx / 25)
  const key = `${meta.rev}|${cp?.frame ?? -1}|${bucket}`
  if (tr.viewEngine && tr.viewKey === key) return tr.viewEngine
  const state = buildTraceMatchState(baseEngine.state, meta, frameIdx, tr.lastSample?.time, tr.lastSample?.players)
  const view = {
    kind: 'pes' as const,
    ruleSet: 'pes' as const,
    state,
    getTeam: (side: MatchSide) => state.teams[side === 'home' ? 0 : 1],
    availableBench: () => [],
  } as unknown as GameEngine
  tr.viewKey = key
  tr.viewEngine = view
  return view
}

/**
 * 比赛页 HTML 应该读哪份引擎：
 * - 服务端权威轨迹流生效时直接读服务端检查点构造的视图（100% 与终场赛果对齐）；
 * - 本地预模拟/联赛则取画面引擎和权威存档中“事件较少”的那份。
 */
export function pesViewEngine(engine: GameEngine): GameEngine {
  if (!isPesEngine(engine)) return engine
  if (pv.key === keyOf(engine) && isUsingServerTrace(pv.trace) && pv.trace.initialized && pv.trace.meta) {
    return traceViewEngineOf(engine, pv.trace)
  }
  if (!pv.owned || !pv.sim || pv.key !== keyOf(engine)) return engine
  // 服务器预先算好的直播回放（无轨迹时的降级路径）：权威存档永远停在开球那一刻，直接读画面引擎。
  if (game.activeMatch?.preplayed) return pv.sim
  return pv.sim.game.match.events.length <= engine.game.match.events.length ? pv.sim : engine
}

/** 球场正在推进 / 绘制的那份引擎（排查和测试用）。 */
export function pesDisplayEngine(): PesEngine | null {
  return pv.sim
}

export type SpectatePlaybackSnapshot = {
  rev: string
  frame: number
  clock: number
  half: 1 | 2
  score: { home: number; away: number }
  shootout?: ShootoutState
  extraTimePlayed: boolean
  finished: boolean
  phase: 'play' | 'extra' | 'shootout' | 'finished'
  log: MatchLogEntry[]
  commentary: CommentaryEntry[]
}

function playbackCheckpointForFrame(meta: TraceWindowMeta, frame: number) {
  const traceCheckpoint = findCheckpointForFrame(meta.checkpoints, frame)
  const timeline = spectateStore.timeline
  if (ui.screen !== 'spectate' || spectateStore.lastStateRev !== meta.rev || !timeline.length || timeline[0].frame > frame) {
    return traceCheckpoint
  }
  const checkpoint = findCheckpointForFrame(timeline, frame)
  return checkpoint && (!traceCheckpoint || checkpoint.frame >= traceCheckpoint.frame) ? checkpoint : traceCheckpoint
}

function playbackLog(meta: TraceWindowMeta, logCount: number): MatchLogEntry[] {
  return ui.screen === 'spectate' && spectateStore.lastStateRev === meta.rev && spectateStore.log.length >= logCount
    ? spectateStore.log
    : meta.log
}

/** 观战页比分/文字直播必须读取当前播放帧对应的权威检查点，而不是独立轮询的服务器未来状态。 */
export function spectatePlaybackSnapshot(): SpectatePlaybackSnapshot | null {
  const tr = pv.trace
  if (!isUsingServerTrace(tr) || !tr?.meta || !tr.initialized) return null
  const frame = Math.min(tr.meta.allowedFrame, Math.max(0, Math.floor(tr.cursorFrame)))
  const cp = playbackCheckpointForFrame(tr.meta, frame)
  if (!cp) return null
  const commentarySource = spectateStore.lastStateRev === tr.meta.rev && spectateStore.commentary.length >= cp.commentaryCount
    ? spectateStore.commentary
    : tr.meta.commentary
  return {
    rev: tr.meta.rev,
    frame,
    clock: cp.clock,
    half: cp.half,
    score: { ...cp.score },
    ...(cp.shootout ? { shootout: { ...cp.shootout } } : {}),
    extraTimePlayed: !!cp.extraTimePlayed,
    finished: cp.finished,
    phase: cp.finished ? 'finished' : cp.shootout ? 'shootout' : cp.extraTimePlayed ? 'extra' : 'play',
    log: playbackLog(tr.meta, cp.logCount).slice(0, cp.logCount),
    commentary: commentarySource.slice(0, cp.commentaryCount),
  }
}

/** 服务端轨迹流当前播放状态（排查和测试用）。 */
export function pesTraceStatus(): {
  active: boolean
  rev: string | null
  frame: number
  loadedChunks: number
  score: { home: number; away: number } | null
} {
  const tr = pv.trace
  if (!isUsingServerTrace(tr) || !tr.meta || !tr.initialized) {
    return { active: false, rev: tr?.meta?.rev ?? null, frame: 0, loadedChunks: tr?.chunks.size ?? 0, score: null }
  }
  const frameIdx = Math.floor(tr.cursorFrame)
  const cp = findCheckpointForFrame(tr.meta.checkpoints, frameIdx)
  return {
    active: true,
    rev: tr.meta.rev,
    frame: frameIdx,
    loadedChunks: tr.chunks.size,
    score: cp ? { ...cp.score } : null,
  }
}

/** 教练的手动指令数；自动换人、比赛计划阶段与 AI 教练调整都由比赛时钟/比分确定性触发，画面引擎自己会走到同一刻，不算。 */
function commandCount(engine: PesEngine): number {
  return engine.state.instructions.filter((item) => !item.autoReason).length
}

/**
 * 画面引擎和权威存档在“已经发生的部分”必须一致：指令数相同，事件流的末尾几条（类型、时刻、球员）逐条相同。
 * 不一致就是教练刚做了调整、断线重连，或者浏览器和服务器的浮点实现不同导致比赛分叉——这时重新从权威存档复制。
 */
function inSync(view: PesEngine, auth: PesEngine): boolean {
  if (commandCount(view) !== commandCount(auth)) return false
  const a = view.game.match.events
  const b = auth.game.match.events
  const n = Math.min(a.length, b.length)
  for (let index = Math.max(0, n - 4); index < n; index++) {
    if (a[index].type !== b[index].type || a[index].t !== b[index].t || a[index].actors.join() !== b[index].actors.join()) return false
  }
  return true
}

function copyOf(engine: PesEngine): PesEngine {
  const copy = PesEngine.restore(engine.serialize())
  const liveShouts = game.activeMatch?.liveShouts
  if (game.activeMatch?.preplayed && liveShouts?.length) {
    copy.scheduleShouts(liveShouts)
    pv.liveShoutsSig = liveShouts.map((item) => item.id).join(',')
  } else {
    pv.liveShoutsSig = ''
  }
  pv.logSeen = copy.state.log.length
  pv.eventSeen = copy.game.match.events.length
  pv.bubbles = []
  pv.fx = []
  pv.acc = 0
  return copy
}

/** 取得这一帧要画的引擎。 */
function prepare(engine: PesEngine): PesEngine {
  const key = keyOf(engine)
  if (pv.key !== key) {
    clearView()
    pv.key = key
  }
  if (!game.activeMatch?.context.isLeague && !game.activeMatch?.preplayed) {
    // 第一次接手这场比赛：已有的文字直播不再弹横幅
    if (!pv.sim) {
      pv.logSeen = engine.state.log.length
      pv.eventSeen = engine.game.match.events.length
    }
    pv.sim = engine
    pv.owned = false
    return engine
  }
  if (game.activeMatch?.preplayed) {
    // 联机预模拟直播：engine 始终是开球初始快照，不能拿 commandCount 跟已推进的 pv.sim 比较，否则每次 SSE 都会重置画面。
    if (!pv.sim || !pv.owned) {
      pv.sim = copyOf(engine)
      pv.owned = true
    } else {
      // 联机直播中途收到新喊话：只有生效整数秒严格晚于当前画面整数秒，才能无缝注入；
      // 否则当前整数秒的 applyShouts() 已经执行过，必须从开球快照重演到当前时刻以保证与服务器逐帧一致。
      const liveShouts = game.activeMatch.liveShouts ?? []
      const nextSig = liveShouts.map((item) => item.id).join(',')
      if (nextSig !== pv.liveShoutsSig) {
        const sim = pv.sim
        const currentScheduled = sim.state.scheduledShouts ?? []
        const known = new Set(currentScheduled.map((item) => item.id))
        const liveIds = new Set(liveShouts.map((item) => item.id))
        const removed = currentScheduled.some((item) => !liveIds.has(item.id))
        const added = liveShouts.filter((item) => !known.has(item.id))
        const nowClock = Math.floor(sim.game.match.time)
        const canInject = added.every((item) => {
          if (item.atClock <= nowClock) return false
          const requested = item.requestedAtClock
          return requested === undefined || !sim.getTeam(item.side).shoutHistory?.some((record) => record.auto && record.clock > requested)
        })
        if (!removed && canInject) {
          sim.scheduleShouts(liveShouts)
          pv.liveShoutsSig = nextSig
        } else {
          const resumeTo = sim.game.match.time
          pv.sim = copyOf(engine)
          pv.sim.advanceTo(resumeTo)
          pv.logSeen = pv.sim.state.log.length
          pv.eventSeen = pv.sim.game.match.events.length
        }
      }
    }
    pv.authRef = engine
    pv.authSig = pv.liveShoutsSig
    return pv.sim!
  }
  const sig = `${commandCount(engine)}:${engine.game.match.events.length}`
  if (!pv.sim || !pv.owned || ((pv.authRef !== engine || pv.authSig !== sig) && !inSync(pv.sim, engine))) {
    pv.sim = copyOf(engine)
    pv.owned = true
  }
  pv.authRef = engine
  pv.authSig = sig
  return pv.sim!
}

/** 友谊赛：按速度档推进。 */
function advanceFriendly(sim: PesEngine, dt: number): void {
  const g = sim.game
  const rate = FRIENDLY_RATE[ui.matchSpeed] ?? 1.7
  pv.acc += (dt * rate) / g.match.spec.DT
  let steps = Math.floor(pv.acc)
  pv.acc -= steps
  if (steps > MAX_STEPS_PER_FRAME) steps = MAX_STEPS_PER_FRAME
  for (let index = 0; index < steps && !g.finished; index++) g.step()
}

/**
 * 联赛：追现实时钟对应的比赛时刻，绝不超过它。
 * 死球（界外、角球、中圈开球）期间比赛时钟不走，球员却要走到位，所以落后的时候适当加快，
 * 这样画面不会越落越远；追上之后回到正常速度。
 */
function advanceLeague(sim: PesEngine, dt: number): void {
  const active = game.activeMatch
  if (!active) return
  const g = sim.game
  const m = g.match
  const target = leagueMatchClock(active)
  const lag = target - m.time
  // 预先算好的回放：中途打开页面、切回标签页时落后很多，一口气算到现在这一刻（整场约 1 秒），
  // 不再用 5 倍速在画面上快进；已经发生的进球、红黄牌也不再弹横幅。
  if (active.preplayed && lag > RESYNC_LAG) {
    sim.advanceTo(target)
    pv.acc = 0
    pv.logSeen = sim.state.log.length
    pv.eventSeen = sim.game.match.events.length
    pv.fx = []
    return
  }
  // 落后太多且权威存档确实走在前面：直接复制。权威存档也落后（断线、没更新）时复制没有意义，照常加速追
  const auth = ui.matchEngine
  if (lag > RESYNC_LAG && isPesEngine(auth) && auth.game.match.time > m.time + RESYNC_LAG / 2) {
    pv.sim = copyOf(auth)
    return
  }
  chase(sim, dt, target)
}

/**
 * 把画面引擎追到比赛时刻 target，绝不超过它；speed 是回放倍速（联赛直播固定 1）。
 * 死球期间比赛时钟不走，球员却要走到位，所以落后时适当加快，追上之后回到正常速度。
 */
function chase(sim: PesEngine, dt: number, target: number, speed = 1): void {
  const g = sim.game
  const m = g.match
  const lag = target - m.time
  const base = (sim.state.durationSeconds / LEAGUE_REALTIME_SECONDS) * speed
  const boost = Math.min(5, (m.phase === 'play' ? 1 : 1.35) * (1 + 0.25 * Math.max(0, Math.min(8, lag))))
  pv.acc += (dt * base * boost) / m.spec.DT
  let steps = Math.floor(pv.acc)
  pv.acc -= steps
  if (steps > MAX_STEPS_PER_FRAME) steps = MAX_STEPS_PER_FRAME
  for (let index = 0; index < steps && !g.finished; index++) {
    // The clock stays capped while a pre-whistle shot finishes. Keep animating
    // that flight at the cap, but never advance into play beyond the wall clock.
    const closingHalf = m.phase !== 'shootout' && target >= m.time && m.time >= m.periodEnd()
    if (!m.clockPaused && (m.phase === 'play' || m.phase === 'shootout') && m.time >= target && !closingHalf) break
    g.step()
  }
}

function shootoutOutcomeOf(entry: MatchLogEntry): 'goal' | 'save' | 'post' | 'wide' {
  if (entry.shootoutKick?.outcome) return entry.shootoutKick.outcome
  if (entry.shootoutKick?.goal) return 'goal'
  if (entry.text.includes('扑出')) return 'save'
  if (entry.text.includes('门柱')) return 'post'
  return 'wide'
}

function bannerOf(entry: MatchLogEntry, teams: GameEngine['state']['teams']): Pick<Banner, 'text' | 'tone'> | null {
  switch (entry.type) {
    case 'goal': return { text: `⚽ ${entry.text}`, tone: 'goal' }
    case 'penalty': {
      if (!entry.shootoutKick) return null
      const outcome = shootoutOutcomeOf(entry)
      if (outcome === 'goal') return { text: `⚽ ${entry.text}`, tone: 'goal' }
      if (outcome === 'save') return { text: `🧤 神扑！${entry.text}`, tone: 'save' }
      if (outcome === 'post') return { text: `💥 中柱！${entry.text}`, tone: 'red' }
      return { text: `✖ ${entry.text}`, tone: 'red' }
    }
    case 'foul': return entry.card ? { text: entry.text, tone: entry.card === 'yellow' ? 'yellow' : 'red' } : null
    case 'shout': {
      const label = entry.shout ? SHOUT_META[entry.shout.kind]?.label : '喊话'
      const who = entry.shout?.targetName ? `→ ${entry.shout.targetName}` : '全队'
      const team = entry.team === 'home' ? teams[0].name : entry.team === 'away' ? teams[1].name : ''
      const side = entry.team === 'home' ? '主队' : entry.team === 'away' ? '客队' : ''
      return { text: `📢 ${side} ${team} · 喊话「${label}」（${who}）`, tone: 'shout' }
    }
    case 'half':
    case 'full': return { text: entry.text, tone: 'whistle' }
    default: return null
  }
}

function advanceBanner(now: number): void {
  if (pv.banner && now < pv.banner.until) return
  const next = pv.bannerQueue.shift()
  pv.banner = next ? { ...next, since: now, until: now + next.duration } : null
}

function applyLogEntryUi(entry: MatchLogEntry, teams: GameEngine['state']['teams'], now: number, pitchHl = 52.5): void {
  const banner = bannerOf(entry, teams)
  if (banner) {
    advanceBanner(now)
    const notice = { ...banner, duration: entry.shootoutKick ? 1350 : BANNER_MS }
    if (pv.banner?.tone === 'shout' || pv.bannerQueue.length) {
      const last = pv.bannerQueue.at(-1)
      if (last && last.tone !== 'shout' && notice.tone !== 'shout') pv.bannerQueue.pop()
      pv.bannerQueue.push(notice)
    } else {
      pv.banner = { ...notice, since: now, until: now + notice.duration }
    }
  }
  if (entry.shootoutKick) {
    const kind = shootoutOutcomeOf(entry)
    const impactY = typeof entry.shootoutKick.targetY === 'number' ? entry.shootoutKick.targetY : pv.shootoutLastBallY
    pv.shootoutImpact = { kind, y: impactY, since: now, dur: kind === 'goal' ? 1280 : 980 }
    if (kind === 'goal') {
      pv.fx.push({ x: pitchHl + 0.55, y: impactY, color: '#ffe066', r0: 0.4, r1: 3.8, alpha: 0.9, width: 2.6, since: now, dur: 620 })
      pv.fx.push({ x: pitchHl + 0.55, y: impactY, color: '#ffffff', r0: 0.25, r1: 2.1, alpha: 0.85, width: 1.8, since: now, dur: 380 })
    } else if (kind === 'save') {
      pv.fx.push({ x: pitchHl - 0.9, y: impactY, color: '#66e3ff', r0: 0.5, r1: 3.9, alpha: 0.92, width: 2.6, since: now, dur: 540 })
      pv.fx.push({ x: pitchHl - 0.9, y: impactY, color: '#ffffff', r0: 0.2, r1: 1.9, alpha: 0.85, width: 1.8, since: now, dur: 320 })
    } else if (kind === 'post') {
      pv.fx.push({ x: pitchHl - 0.1, y: impactY, color: '#ff9f43', r0: 0.35, r1: 3.4, alpha: 0.92, width: 2.6, since: now, dur: 500 })
      pv.fx.push({ x: pitchHl - 0.1, y: impactY, color: '#fff3b0', r0: 0.15, r1: 1.7, alpha: 0.9, width: 2.0, since: now, dur: 280 })
    } else {
      pv.fx.push({ x: pitchHl, y: impactY, color: '#f2706a', r0: 0.4, r1: 2.2, alpha: 0.72, width: 2.0, since: now, dur: 420 })
    }
    if (pv.fx.length > 24) pv.fx.splice(0, pv.fx.length - 24)
  }
  if (entry.type === 'shout' && entry.shout?.reactions?.length) {
    for (const reaction of entry.shout.reactions) {
      const meta = SHOUT_MOOD_META[reaction.mood]
      pv.bubbles = pv.bubbles.filter((item) => item.playerId !== reaction.playerId)
      pv.bubbles.push({
        playerId: reaction.playerId,
        icon: meta.icon,
        label: meta.shortLabel,
        color: meta.bubbleColor,
        since: now,
        until: now + 3800,
      })
    }
  }
}

function pushFxRipple(kind: TraceFxKind, x: number, y: number, now: number): void {
  if (kind === 'block') pv.fx.push({ x, y, color: '#ffae42', r0: 0.5, r1: 2.4, alpha: 0.78, width: 2.2, since: now, dur: 340 })
  else if (kind === 'shot') pv.fx.push({ x, y, color: '#ffe894', r0: 0.5, r1: 2.2, alpha: 0.72, width: 2.0, since: now, dur: 280 })
  else if (kind === 'save') pv.fx.push({ x, y, color: '#78e3ff', r0: 0.7, r1: 3.3, alpha: 0.85, width: 2.4, since: now, dur: 420 })
  else if (kind === 'tackle') pv.fx.push({ x, y, color: '#ffd166', r0: 0.45, r1: 2.3, alpha: 0.75, width: 2.0, since: now, dur: 320 })
  else if (kind === 'foul') pv.fx.push({ x, y, color: '#f26d6a', r0: 0.6, r1: 3.0, alpha: 0.82, width: 2.2, since: now, dur: 460 })
  else if (kind === 'pass') pv.fx.push({ x, y, color: '#ffffff', r0: 0.4, r1: 1.45, alpha: 0.30, width: 1.3, since: now, dur: 200 })
}

/** 服务端轨迹流：同步当前帧对应的文字直播横幅、喊话气泡与球场涟漪；返回文字直播是否增长。 */
function noteTraceEvents(tr: TracePlaybackState, teams: GameEngine['state']['teams'], now: number): boolean {
  const meta = tr.meta
  if (!meta || !tr.initialized) return false
  const frameIdx = Math.floor(tr.cursorFrame)
  const cp = playbackCheckpointForFrame(meta, frameIdx)
  const logCount = cp?.logCount ?? 0
  const log = playbackLog(meta, logCount)
  const logLen = Math.min(log.length, logCount)
  let grew = false
  if (logLen < tr.logSeen) {
    tr.logSeen = logLen
  } else if (logLen > tr.logSeen) {
    grew = true
    for (; tr.logSeen < logLen; tr.logSeen++) {
      applyLogEntryUi(log[tr.logSeen], teams, now, meta.pitch.HL)
    }
  }
  const fxLimit = countFxAtOrBefore(meta, frameIdx)
  if (fxLimit < tr.fxSeen) {
    tr.fxSeen = fxLimit
    pv.fx = []
  } else if (fxLimit - tr.fxSeen > 12) {
    tr.fxSeen = fxLimit
  } else {
    for (; tr.fxSeen < fxLimit; tr.fxSeen++) {
      const item = meta.fx[tr.fxSeen]
      pushFxRipple(item.kind, item.x, item.y, now)
    }
    if (pv.fx.length > 24) pv.fx.splice(0, pv.fx.length - 24)
  }
  return grew
}

/** 看一眼新出现的文字直播与动作事件，决定弹横幅和球场视觉反馈；返回文字直播有没有新条目。 */
function noteEvents(sim: PesEngine, now: number): boolean {
  const log = sim.state.log
  const grew = log.length > pv.logSeen
  for (; pv.logSeen < log.length; pv.logSeen++) {
    applyLogEntryUi(log[pv.logSeen], sim.state.teams, now, sim.game.match.spec.HL)
  }
  const m = sim.game.match
  const evs = m.events
  if (evs.length < pv.eventSeen) {
    pv.eventSeen = evs.length
    pv.fx = []
  } else if (evs.length - pv.eventSeen > 12) {
    pv.eventSeen = evs.length
  } else {
    for (; pv.eventSeen < evs.length; pv.eventSeen++) {
      const ev = evs[pv.eventSeen]
      const a0 = ev.actors[0] !== undefined ? m.players[ev.actors[0]] : undefined
      const a1 = ev.actors[1] !== undefined ? m.players[ev.actors[1]] : undefined
      if (ev.type === 'shot') {
        const isBlock = ev.meta?.result === 'block'
        const blk = isBlock && typeof ev.meta?.blocker === 'number' ? m.players[ev.meta.blocker] : undefined
        const pt = blk?.pos ?? a0?.pos ?? m.ball
        pushFxRipple(isBlock ? 'block' : 'shot', pt.x, pt.y, now)
      } else if (ev.type === 'save') {
        const pt = a0?.pos ?? m.ball
        pushFxRipple('save', pt.x, pt.y, now)
      } else if (ev.type === 'tackle') {
        const x = a0 && a1 ? (a0.pos.x + a1.pos.x) / 2 : (a0?.pos.x ?? m.ball.x)
        const y = a0 && a1 ? (a0.pos.y + a1.pos.y) / 2 : (a0?.pos.y ?? m.ball.y)
        pushFxRipple('tackle', x, y, now)
      } else if (ev.type === 'foul') {
        const x = typeof ev.meta?.x === 'number' ? ev.meta.x : (a1?.pos.x ?? a0?.pos.x ?? m.ball.x)
        const y = typeof ev.meta?.y === 'number' ? ev.meta.y : (a1?.pos.y ?? a0?.pos.y ?? m.ball.y)
        pushFxRipple('foul', x, y, now)
      } else if (ev.type === 'pass' && a0) {
        pushFxRipple('pass', a0.pos.x, a0.pos.y, now)
      }
    }
    if (pv.fx.length > 24) pv.fx.splice(0, pv.fx.length - 24)
  }
  return grew
}

/* ------------------------------ 绘制 ------------------------------ */

interface RenderPlayer {
  pid: number
  ti: 0 | 1
  slot: number
  role: string
  num: number
  name: string
  ref: string
  x: number
  y: number
  vx: number
  vy: number
  fx: number
  fy: number
  stamina: number
  bobPhase: number
}

interface ShootoutHud {
  homeName: string
  awayName: string
  homeScore: number
  awayScore: number
  attemptsHome: number
  attemptsAway: number
  current: MatchSide
  suddenDeath: boolean
  finished: boolean
  homeKicks: ('goal' | 'miss')[]
  awayKicks: ('goal' | 'miss')[]
}

interface RenderScene {
  pitch: TracePitchSpec
  flip: boolean
  phase: PesPhase
  restart: { type: RestartType; x: number; y: number } | null
  ball: { x: number; y: number; z: number; vx: number; vy: number; owner: number; frozen: boolean; shotFlying: boolean }
  players: RenderPlayer[]
  shootoutHud?: ShootoutHud | null
  environment?: MatchEnvironment | null
}

function drawGround(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  P: TracePitchSpec | PitchSpec,
  s: number,
  centerX = 0,
  environment?: MatchEnvironment | null,
): void {
  const X = (x: number) => w / 2 + (x - centerX) * s
  const Y = (y: number) => h / 2 + y * s
  const surface = environment?.surface ?? 'grass'
  const weather = environment?.weather ?? 'clear'
  const palette = pitchSurfacePalette(surface, weather)
  const grass = ctx.createLinearGradient(0, 0, 0, h)
  grass.addColorStop(0, palette.top)
  grass.addColorStop(1, palette.bottom)
  ctx.fillStyle = grass
  ctx.fillRect(0, 0, w, h)
  const stripes = 10
  ctx.fillStyle = palette.stripe
  for (let index = 0; index < stripes; index += 2) ctx.fillRect(X(-P.HL + (index * P.L) / stripes), Y(-P.HW), (P.L / stripes) * s, P.W * s)
  drawPitchSurfaceOverlay(ctx, w, h, P, s, centerX, surface, weather)

  ctx.strokeStyle = palette.line
  ctx.fillStyle = palette.line
  ctx.lineWidth = Math.max(1.6, s * 0.12)
  ctx.strokeRect(X(-P.HL), Y(-P.HW), P.L * s, P.W * s)
  ctx.beginPath(); ctx.moveTo(X(0), Y(-P.HW)); ctx.lineTo(X(0), Y(P.HW)); ctx.stroke()
  ctx.beginPath(); ctx.arc(X(0), Y(0), P.CIRCLE * s, 0, Math.PI * 2); ctx.stroke()
  ctx.beginPath(); ctx.arc(X(0), Y(0), Math.max(2, s * 0.2), 0, Math.PI * 2); ctx.fill()

  const box6 = P.PEN_D * (5.5 / 16.5)
  const wide6 = P.PEN_W * (18.32 / 40.32)
  const spotDepth = P.PEN_D * (11 / 16.5)
  const arc = Math.acos(Math.min(1, Math.max(-1, (P.PEN_D - spotDepth) / P.CIRCLE)))
  for (const side of [-1, 1]) {
    const gx = side * P.HL
    ctx.strokeRect(X(side > 0 ? gx - P.PEN_D : gx), Y(-P.PEN_W / 2), P.PEN_D * s, P.PEN_W * s)
    ctx.strokeRect(X(side > 0 ? gx - box6 : gx), Y(-wide6 / 2), box6 * s, wide6 * s)
    const spot = gx - side * spotDepth
    ctx.beginPath(); ctx.arc(X(spot), Y(0), Math.max(2, s * 0.18), 0, Math.PI * 2); ctx.fill()
    const mid = side > 0 ? Math.PI : 0
    ctx.beginPath(); ctx.arc(X(spot), Y(0), P.CIRCLE * s, mid - arc, mid + arc); ctx.stroke()
    // 球网在场外，球门线加粗
    ctx.save()
    ctx.strokeStyle = palette.goalNet
    ctx.lineWidth = 1
    const depth = 1.7 * s
    for (let index = 0; index <= 6; index++) {
      const yy = Y(-P.GOAL_HALF + (index * P.GOAL_HALF * 2) / 6)
      ctx.beginPath(); ctx.moveTo(X(gx), yy); ctx.lineTo(X(gx) + side * depth, yy); ctx.stroke()
    }
    ctx.beginPath(); ctx.moveTo(X(gx) + side * depth, Y(-P.GOAL_HALF)); ctx.lineTo(X(gx) + side * depth, Y(P.GOAL_HALF)); ctx.stroke()
    ctx.strokeStyle = palette.goalLine
    ctx.lineWidth = Math.max(3, s * 0.24)
    ctx.beginPath(); ctx.moveTo(X(gx), Y(-P.GOAL_HALF)); ctx.lineTo(X(gx), Y(P.GOAL_HALF)); ctx.stroke()
    ctx.restore()
    // 球门口的微光，让进攻方向一眼看得出
    const glow = ctx.createRadialGradient(X(gx), Y(0), 2, X(gx), Y(0), s * 8)
    glow.addColorStop(0, palette.goalGlow)
    glow.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = glow
    ctx.fillRect(X(gx) - s * 8, Y(0) - s * 8, s * 16, s * 16)
    ctx.fillStyle = palette.line
  }
  const corner = Math.max(1, s * 0.9)
  for (const [cx, cy, start] of [[-P.HL, -P.HW, 0], [P.HL, -P.HW, Math.PI / 2], [P.HL, P.HW, Math.PI], [-P.HL, P.HW, Math.PI * 1.5]] as [number, number, number][]) {
    ctx.beginPath(); ctx.arc(X(cx), Y(cy), corner, start, start + Math.PI / 2); ctx.stroke()
  }
}

function paintPlayer(
  ctx: CanvasRenderingContext2D,
  p: Pick<RenderPlayer, 'pid' | 'ti' | 'slot' | 'role' | 'num' | 'name' | 'stamina'>,
  owner: number,
  px: number,
  py: number,
  face: { x: number; y: number },
  unit: number,
  showNames: boolean,
  diveAngle: number | null = null,
): void {
  const kit = p.ti === 0 ? pv.kits.home : pv.kits.away
  const isGk = p.role === 'GK'
  const fill = isGk ? GOALKEEPER_FILL : kit
  const radius = 12 * unit
  ctx.beginPath()
  if (diveAngle !== null) {
    ctx.ellipse(px, py + radius * 0.75, radius * 1.45, radius * 0.42, diveAngle, 0, Math.PI * 2)
  } else {
    ctx.ellipse(px, py + radius * 0.9, radius * 0.9, radius * 0.34, 0, 0, Math.PI * 2)
  }
  ctx.fillStyle = 'rgba(0,0,0,.3)'
  ctx.fill()
  if (p.pid === owner) {
    ctx.beginPath()
    ctx.arc(px, py, radius + 6 * unit, 0, Math.PI * 2)
    ctx.strokeStyle = 'rgba(255,235,120,.92)'
    ctx.lineWidth = 1.8 * unit
    ctx.stroke()
  }
  ctx.beginPath()
  if (diveAngle !== null) {
    ctx.ellipse(px, py, radius * 1.42, radius * 0.80, diveAngle, 0, Math.PI * 2)
  } else {
    ctx.arc(px, py, radius, 0, Math.PI * 2)
  }
  ctx.fillStyle = fill
  ctx.fill()
  const appearance = p.ti === 0 ? pv.kits.homeCosmetics : pv.kits.awayCosmetics
  if (!isGk) paintKitMarker(ctx, appearance, px, py, radius, fill)
  ctx.lineWidth = (isGk ? 2 : 1.2) * unit
  ctx.strokeStyle = isGk ? kit : 'rgba(10,14,18,.75)'
  ctx.stroke()
  // 朝向：圆边上的一小段
  const fl = Math.hypot(face.x, face.y)
  if (fl > 0.01) {
    const ux = face.x / fl
    const uy = face.y / fl
    ctx.beginPath()
    ctx.moveTo(px + ux * radius * 0.72, py + uy * radius * 0.72)
    ctx.lineTo(px + ux * (radius + 4 * unit), py + uy * (radius + 4 * unit))
    ctx.strokeStyle = 'rgba(255,255,255,.82)'
    ctx.lineWidth = 2.2 * unit
    ctx.lineCap = 'round'
    ctx.stroke()
    ctx.lineCap = 'butt'
  }
  const stamina = Math.max(0, Math.min(100, p.stamina * 100))
  ctx.beginPath()
  ctx.arc(px, py, radius + 3 * unit, -Math.PI / 2, -Math.PI / 2 + (Math.PI * 2 * stamina) / 100)
  ctx.strokeStyle = stamina > 55 ? 'rgba(160,240,190,.9)' : stamina > 30 ? 'rgba(242,184,75,.95)' : 'rgba(242,112,106,.95)'
  ctx.lineWidth = 1.8 * unit
  ctx.stroke()
  const number = Number.isFinite(p.num) && p.num >= 0 ? p.num : p.slot + 1
  ctx.fillStyle = inkOn(fill)
  ctx.font = `700 ${12 * unit}px ${fonts}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  if (!isGk && (appearance?.equippedKitPattern || appearance?.equippedKitTemplate)) {
    ctx.strokeStyle = fill
    ctx.lineWidth = 2.2 * unit
    ctx.strokeText(String(number), px, py + 1)
  }
  ctx.fillText(String(number), px, py + 1)
  if (showNames) {
    const labelY = py + radius + 11 * unit
    ctx.font = `500 ${11.5 * unit}px ${fonts}`
    ctx.lineWidth = 2.5 * unit
    ctx.lineJoin = 'round'
    ctx.strokeStyle = 'rgba(8,14,10,.8)'
    const label = shortName(p.name)
    ctx.strokeText(label, px, labelY)
    ctx.fillStyle = '#f2f5f7'
    ctx.fillText(label, px, labelY)
  }
}

function drawBanner(ctx: CanvasRenderingContext2D, w: number, unit: number, now: number, topOffset = 22 * unit): void {
  advanceBanner(now)
  const banner = pv.banner
  if (!banner) return
  const age = now - banner.since
  const alpha = Math.min(1, age / 140, (banner.until - now) / 420)
  const tone = {
    goal: '#f2b84b',
    save: '#4cd7f6',
    yellow: '#e8c53a',
    red: '#e5534b',
    whistle: '#9fb4c7',
    shout: '#36c97f',
  }[banner.tone]
  const pop = age < 180 ? 0.94 + 0.06 * Math.sin((age / 180) * Math.PI * 0.5) : 1
  ctx.save()
  ctx.globalAlpha = Math.max(0, alpha)
  ctx.font = `700 ${18 * unit}px ${fonts}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const text = banner.text.length > 44 ? `${banner.text.slice(0, 43)}…` : banner.text
  const width = Math.min(w - 36 * unit, ctx.measureText(text).width + 38 * unit)
  const height = 36 * unit
  const cy = topOffset + height / 2
  ctx.translate(w / 2, cy)
  ctx.scale(pop, pop)
  ctx.beginPath()
  ctx.roundRect(-width / 2, -height / 2, width, height, 10 * unit)
  ctx.fillStyle = 'rgba(8,14,10,.86)'
  ctx.fill()
  ctx.lineWidth = 2 * unit
  ctx.strokeStyle = tone
  ctx.stroke()
  ctx.fillStyle = '#f6f8fa'
  ctx.fillText(text, 0, 1)
  ctx.restore()
}

function buildShootoutHud(
  teams: readonly [{ name: string }, { name: string }],
  shootout: ShootoutState | null | undefined,
  log: readonly MatchLogEntry[],
): ShootoutHud | null {
  if (!shootout) return null
  const homeKicks: ('goal' | 'miss')[] = []
  const awayKicks: ('goal' | 'miss')[] = []
  for (const entry of log) {
    if (!entry.shootoutKick) continue
    if (entry.team === 'home') homeKicks.push(entry.shootoutKick.goal ? 'goal' : 'miss')
    else if (entry.team === 'away') awayKicks.push(entry.shootoutKick.goal ? 'goal' : 'miss')
  }
  return {
    homeName: teams[0].name,
    awayName: teams[1].name,
    homeScore: shootout.home,
    awayScore: shootout.away,
    attemptsHome: shootout.attemptsHome,
    attemptsAway: shootout.attemptsAway,
    current: shootout.current,
    suddenDeath: shootout.suddenDeath,
    finished: shootout.finished,
    homeKicks,
    awayKicks,
  }
}

function fitText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (maxWidth <= 0) return ''
  if (ctx.measureText(text).width <= maxWidth) return text
  let end = text.length
  while (end > 1 && ctx.measureText(`${text.slice(0, end)}…`).width > maxWidth) end--
  return `${text.slice(0, Math.max(1, end))}…`
}

function drawShootoutPreKickCue(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  P: TracePitchSpec,
  X: (x: number) => number,
  Y: (y: number) => number,
  s: number,
  unit: number,
  kicker: RenderPlayer | null,
  keeper: RenderPlayer | null,
  ballFrozen: boolean,
  now: number,
): void {
  // 轻微四周暗角，突出点球决胜舞台
  const vig = ctx.createRadialGradient(w * 0.54, h * 0.5, Math.min(w, h) * 0.25, w * 0.5, h * 0.5, Math.max(w, h) * 0.72)
  vig.addColorStop(0, 'rgba(0,0,0,0)')
  vig.addColorStop(1, 'rgba(4,10,8,0.34)')
  ctx.fillStyle = vig
  ctx.fillRect(0, 0, w, h)

  const spotX = X(P.HL - 11)
  const spotY = Y(0)
  const pulse = 0.5 + 0.5 * Math.sin(now / 190)

  if (ballFrozen) {
    ctx.save()
    // 助跑张力虚线（指向球门中路，不剧透实际射角）
    ctx.setLineDash([5 * unit, 6 * unit])
    ctx.strokeStyle = 'rgba(255, 240, 170, 0.16)'
    ctx.lineWidth = 1.6 * unit
    ctx.beginPath()
    ctx.moveTo(spotX + 12 * unit, spotY)
    ctx.lineTo(X(P.HL - 1.2), spotY)
    ctx.stroke()
    ctx.setLineDash([])

    // 点球点脉动金环
    ctx.beginPath()
    ctx.arc(spotX, spotY, (10 + 3.2 * pulse) * unit, 0, Math.PI * 2)
    ctx.strokeStyle = `rgba(255, 224, 118, ${0.42 + 0.36 * pulse})`
    ctx.lineWidth = 1.9 * unit
    ctx.stroke()

    if (kicker) {
      const kit = kicker.ti === 0 ? pv.kits.home : pv.kits.away
      ctx.beginPath()
      ctx.arc(X(kicker.x), Y(kicker.y), (18 + 2.5 * pulse) * unit, 0, Math.PI * 2)
      ctx.strokeStyle = kit
      ctx.globalAlpha = 0.5 + 0.28 * pulse
      ctx.lineWidth = 2.2 * unit
      ctx.stroke()
      ctx.globalAlpha = 1
    }

    if (keeper) {
      // 门将门线警戒弧
      ctx.beginPath()
      ctx.arc(X(keeper.x), Y(keeper.y), (18 + 2 * (1 - pulse)) * unit, Math.PI * 0.65, Math.PI * 1.35)
      ctx.strokeStyle = `rgba(102, 227, 255, ${0.42 + 0.3 * (1 - pulse)})`
      ctx.lineWidth = 2.2 * unit
      ctx.stroke()
    }
    ctx.restore()
  }

  // 球门柱金属高光小点，让击中门柱的落点一眼可辨
  ctx.save()
  for (const postSign of [-1, 1]) {
    ctx.beginPath()
    ctx.arc(X(P.HL), Y(postSign * P.GOAL_HALF), Math.max(2.6 * unit, s * 0.16), 0, Math.PI * 2)
    ctx.fillStyle = '#ffffff'
    ctx.fill()
    ctx.lineWidth = 1.2 * unit
    ctx.strokeStyle = 'rgba(10,16,20,0.65)'
    ctx.stroke()
  }
  ctx.restore()
}

function drawShootoutNetAndImpact(
  ctx: CanvasRenderingContext2D,
  P: TracePitchSpec,
  X: (x: number) => number,
  Y: (y: number) => number,
  s: number,
  unit: number,
  now: number,
): void {
  const impact = pv.shootoutImpact
  if (!impact) return
  if (now - impact.since >= impact.dur) {
    pv.shootoutImpact = null
    return
  }
  const p = Math.max(0, Math.min(1, (now - impact.since) / impact.dur))
  const gx = X(P.HL)
  const depth = 1.7 * s
  const topY = Y(-P.GOAL_HALF)
  const botY = Y(P.GOAL_HALF)
  const impY = Y(impact.y)

  ctx.save()
  if (impact.kind === 'goal') {
    const env = Math.exp(-p * 2.3)
    const swell = Math.sin(Math.min(1, p * 4.5) * Math.PI * 0.5) * env
    const ripple = Math.sin(p * Math.PI * 6.5) * Math.exp(-p * 3.0)
    const maxBulge = (0.95 * swell + 0.32 * ripple) * 1.35 * s
    const bulgeAt = (yy: number) => {
      const dist = (yy - impY) / (2.5 * s)
      const gauss = Math.exp(-(dist * dist))
      const wave = 0.14 * ripple * s * Math.sin(((yy - topY) / Math.max(1, botY - topY)) * Math.PI * 3)
      return Math.max(0, maxBulge * gauss + wave)
    }

    // 球网膨胀区域金色微光
    const steps = 16
    ctx.beginPath()
    ctx.moveTo(gx, topY)
    for (let i = 0; i <= steps; i++) {
      const yy = topY + ((botY - topY) * i) / steps
      ctx.lineTo(gx + depth + bulgeAt(yy), yy)
    }
    ctx.lineTo(gx, botY)
    ctx.closePath()
    ctx.fillStyle = `rgba(242, 184, 75, ${(0.34 * (1 - p)).toFixed(3)})`
    ctx.fill()

    // 动态波动球网网格（横线 + 纵波线）
    ctx.strokeStyle = `rgba(255, 248, 212, ${(0.32 + 0.52 * (1 - p)).toFixed(3)})`
    ctx.lineWidth = Math.max(1.1, 1.35 * unit)
    for (let i = 0; i <= 6; i++) {
      const yy = topY + ((botY - topY) * i) / 6
      const b = bulgeAt(yy)
      ctx.beginPath()
      ctx.moveTo(gx, yy)
      ctx.quadraticCurveTo(gx + depth * 0.55 + b * 0.45, yy + (yy - impY) * 0.04 * swell, gx + depth + b, yy)
      ctx.stroke()
    }
    for (const frac of [0.45, 0.74, 1]) {
      ctx.beginPath()
      for (let i = 0; i <= steps; i++) {
        const yy = topY + ((botY - topY) * i) / steps
        const xx = gx + depth * frac + bulgeAt(yy) * frac
        if (i === 0) ctx.moveTo(xx, yy)
        else ctx.lineTo(xx, yy)
      }
      ctx.stroke()
    }

    // 重描球门线保持清晰层次
    ctx.strokeStyle = 'rgba(255,255,255,0.95)'
    ctx.lineWidth = Math.max(3, s * 0.24)
    ctx.beginPath()
    ctx.moveTo(gx, topY)
    ctx.lineTo(gx, botY)
    ctx.stroke()
  } else if (impact.kind === 'save' && p < 0.48) {
    const sp = p / 0.48
    const ox = X(P.HL - 0.9)
    const oy = impY
    ctx.globalAlpha = (1 - sp) * 0.92
    ctx.strokeStyle = '#78e8ff'
    ctx.lineCap = 'round'
    ctx.lineWidth = 2.4 * unit
    for (let i = 0; i < 6; i++) {
      const ang = Math.PI * (0.58 + (i / 5) * 0.84)
      const r0 = (0.35 + sp * 1.15) * s
      const r1 = (1.1 + sp * 2.15) * s
      ctx.beginPath()
      ctx.moveTo(ox + Math.cos(ang) * r0, oy + Math.sin(ang) * r0)
      ctx.lineTo(ox + Math.cos(ang) * r1, oy + Math.sin(ang) * r1)
      ctx.stroke()
    }
  } else if (impact.kind === 'post' && p < 0.52) {
    const sp = p / 0.52
    const ox = gx
    const oy = impY
    ctx.globalAlpha = (1 - sp) * 0.96
    // 门柱撞击火花放射线
    ctx.strokeStyle = '#ffe27a'
    ctx.lineCap = 'round'
    ctx.lineWidth = 2.3 * unit
    for (let i = 0; i < 8; i++) {
      const ang = (i * Math.PI * 2) / 8 + 0.22
      const r0 = (0.25 + sp * 0.9) * s
      const r1 = (0.85 + sp * 1.95) * s
      ctx.beginPath()
      ctx.moveTo(ox + Math.cos(ang) * r0, oy + Math.sin(ang) * r0)
      ctx.lineTo(ox + Math.cos(ang) * r1, oy + Math.sin(ang) * r1)
      ctx.stroke()
    }
    ctx.beginPath()
    ctx.arc(ox, oy, (0.55 + sp * 0.65) * s, 0, Math.PI * 2)
    ctx.fillStyle = `rgba(255, 240, 175, ${(0.55 * (1 - sp)).toFixed(3)})`
    ctx.fill()
  }
  ctx.restore()
}

function drawShootoutOverlays(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  hud: ShootoutHud | null | undefined,
  kicker: RenderPlayer | null,
  keeper: RenderPlayer | null,
  unit: number,
  now: number,
): number {
  const sc = unit * Math.max(0.74, Math.min(1, (h / Math.max(1, unit)) / 380))

  // 1. 顶部左右对决卡：主罚 vs 守门
  const drawDuelPill = (side: 'left' | 'right', tag: string, player: RenderPlayer, accent: string) => {
    const padX = 12 * sc
    const pillH = 28 * sc
    const maxW = Math.min(230 * sc, (w - 32 * sc) * 0.48)
    const num = Number.isFinite(player.num) && player.num > 0 ? player.num : player.slot + 1
    ctx.save()
    ctx.font = `700 ${11 * sc}px ${fonts}`
    const tagW = ctx.measureText(tag).width + 10 * sc
    ctx.font = `600 ${12 * sc}px ${fonts}`
    const nameMaxW = Math.max(36 * sc, maxW - tagW - 26 * sc)
    const nameText = fitText(ctx, `#${num} ${shortName(player.name)}`, nameMaxW)
    const nameW = ctx.measureText(nameText).width
    const pillW = Math.min(maxW, tagW + nameW + 24 * sc)
    const px = side === 'left' ? padX : w - padX - pillW
    const py = 12 * sc

    ctx.beginPath()
    ctx.roundRect(px, py, pillW, pillH, 8 * sc)
    ctx.fillStyle = 'rgba(8, 14, 18, 0.84)'
    ctx.fill()
    ctx.lineWidth = 1.4 * sc
    ctx.strokeStyle = accent
    ctx.stroke()

    // 左侧球衣色条
    ctx.beginPath()
    ctx.roundRect(px + 4 * sc, py + 5 * sc, 3.5 * sc, pillH - 10 * sc, 2 * sc)
    ctx.fillStyle = accent
    ctx.fill()

    // 角色标签
    ctx.font = `700 ${10.5 * sc}px ${fonts}`
    ctx.textAlign = 'left'
    ctx.textBaseline = 'middle'
    ctx.fillStyle = accent
    ctx.fillText(tag, px + 11 * sc, py + pillH / 2 + 0.5)

    // 号码 + 姓名
    ctx.font = `600 ${12 * sc}px ${fonts}`
    ctx.fillStyle = '#f3f6f8'
    ctx.fillText(nameText, px + 11 * sc + tagW - 4 * sc, py + pillH / 2 + 0.5)
    ctx.restore()
  }

  if (kicker) drawDuelPill('left', '主罚', kicker, kicker.ti === 0 ? pv.kits.home : pv.kits.away)
  if (keeper) drawDuelPill('right', '守门', keeper, '#66e3ff')

  // 2. 底部广播式点球记分条
  if (hud) {
    const activeSide: MatchSide = kicker ? (kicker.ti === 0 ? 'home' : 'away') : hud.current
    const round = hud.finished
      ? Math.max(1, hud.attemptsHome, hud.attemptsAway)
      : activeSide === 'home'
        ? hud.attemptsHome + (hud.attemptsHome <= hud.attemptsAway ? 1 : 0)
        : hud.attemptsAway + (hud.attemptsAway < hud.attemptsHome ? 1 : 0)
    const homePending = !hud.finished && activeSide === 'home' && hud.attemptsHome <= hud.attemptsAway
    const awayPending = !hud.finished && activeSide === 'away' && hud.attemptsAway < hud.attemptsHome
    const isSudden = hud.suddenDeath || round > 5

    const barW = Math.min(w - 22 * sc, 530 * sc)
    const barH = 54 * sc
    const bx = (w - barW) / 2
    const by = h - barH - 10 * sc
    const cx = w / 2
    const pulse = 0.5 + 0.5 * Math.sin(now / 170)

    ctx.save()
    ctx.beginPath()
    ctx.roundRect(bx, by, barW, barH, 11 * sc)
    ctx.fillStyle = 'rgba(8, 14, 18, 0.88)'
    ctx.fill()
    ctx.lineWidth = 1.4 * sc
    ctx.strokeStyle = isSudden && !hud.finished ? 'rgba(255, 209, 102, 0.7)' : 'rgba(255, 255, 255, 0.18)'
    ctx.stroke()

    // 顶行轮次标识
    const headerText = hud.finished
      ? '点球大战结束'
      : isSudden
        ? `⚡ 突然死亡 · 第 ${round} 轮`
        : `点球大战 · 第 ${round} 轮`
    ctx.font = `700 ${10.5 * sc}px ${fonts}`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillStyle = hud.finished ? '#d7e2ec' : isSudden ? '#ffd166' : '#9fb4c7'
    ctx.fillText(headerText, cx, by + 11.5 * sc)

    // 轻微分隔线
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)'
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.moveTo(bx + 12 * sc, by + 20.5 * sc)
    ctx.lineTo(bx + barW - 12 * sc, by + 20.5 * sc)
    ctx.stroke()

    const rowY = by + 37.5 * sc

    // 中央点球比分
    ctx.font = `800 ${18 * sc}px ${fonts}`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillStyle = '#ffffff'
    ctx.fillText(`${hud.homeScore} : ${hud.awayScore}`, cx, rowY + 0.5)

    // 绘制一侧 5 颗（突然死亡滑窗展示最新 5 颗）点球点位
    const dotR = 4.2 * sc
    const dotGap = 12 * sc
    const drawDots = (kicks: ('goal' | 'miss')[], pending: boolean, startX: number) => {
      const totalShown = 5
      const activeTotal = kicks.length + (pending ? 1 : 0)
      const offset = Math.max(0, activeTotal - totalShown)
      for (let i = 0; i < totalShown; i++) {
        const idx = offset + i
        const dx = startX + i * dotGap
        if (idx < kicks.length) {
          const hit = kicks[idx] === 'goal'
          ctx.beginPath()
          ctx.arc(dx, rowY, dotR, 0, Math.PI * 2)
          ctx.fillStyle = hit ? '#38d97c' : '#e85858'
          ctx.fill()
          if (!hit) {
            ctx.strokeStyle = '#ffffff'
            ctx.lineWidth = 1.4 * sc
            const cr = dotR * 0.48
            ctx.beginPath()
            ctx.moveTo(dx - cr, rowY - cr); ctx.lineTo(dx + cr, rowY + cr)
            ctx.moveTo(dx + cr, rowY - cr); ctx.lineTo(dx - cr, rowY + cr)
            ctx.stroke()
          }
        } else if (pending && idx === kicks.length) {
          ctx.beginPath()
          ctx.arc(dx, rowY, dotR + (1.2 + 1.1 * pulse) * sc, 0, Math.PI * 2)
          ctx.strokeStyle = `rgba(255, 209, 102, ${0.45 + 0.5 * pulse})`
          ctx.lineWidth = 1.6 * sc
          ctx.stroke()
          ctx.beginPath()
          ctx.arc(dx, rowY, dotR * 0.72, 0, Math.PI * 2)
          ctx.fillStyle = '#ffd166'
          ctx.fill()
        } else {
          ctx.beginPath()
          ctx.arc(dx, rowY, dotR - 0.5 * sc, 0, Math.PI * 2)
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.24)'
          ctx.lineWidth = 1.3 * sc
          ctx.stroke()
        }
      }
    }

    const scoreHalf = 30 * sc
    const dotsSpan = 4 * dotGap + dotR * 2
    const homeDotsStart = cx - scoreHalf - dotsSpan + dotR
    const awayDotsStart = cx + scoreHalf + dotR

    // 主队色条 + 队名 + 点球点
    ctx.beginPath()
    ctx.roundRect(bx + 8 * sc, rowY - 9 * sc, 4 * sc, 18 * sc, 2 * sc)
    ctx.fillStyle = pv.kits.home
    ctx.fill()
    if (activeSide === 'home' && !hud.finished) {
      ctx.strokeStyle = 'rgba(255, 232, 130, 0.9)'
      ctx.lineWidth = 1.2 * sc
      ctx.stroke()
    }
    const homeNameMaxW = Math.max(24 * sc, homeDotsStart - dotR - (bx + 20 * sc))
    ctx.font = `700 ${12 * sc}px ${fonts}`
    ctx.textAlign = 'left'
    ctx.textBaseline = 'middle'
    ctx.fillStyle = activeSide === 'home' && !hud.finished ? '#fff5cc' : '#e5edf3'
    ctx.fillText(fitText(ctx, hud.homeName, homeNameMaxW), bx + 16 * sc, rowY + 0.5)
    drawDots(hud.homeKicks, homePending, homeDotsStart)

    // 客队点球点 + 队名 + 色条
    drawDots(hud.awayKicks, awayPending, awayDotsStart)
    const awayNameMaxW = Math.max(24 * sc, (bx + barW - 20 * sc) - (awayDotsStart + 4 * dotGap + dotR))
    ctx.font = `700 ${12 * sc}px ${fonts}`
    ctx.textAlign = 'right'
    ctx.textBaseline = 'middle'
    ctx.fillStyle = activeSide === 'away' && !hud.finished ? '#fff5cc' : '#e5edf3'
    ctx.fillText(fitText(ctx, hud.awayName, awayNameMaxW), bx + barW - 16 * sc, rowY + 0.5)
    ctx.beginPath()
    ctx.roundRect(bx + barW - 12 * sc, rowY - 9 * sc, 4 * sc, 18 * sc, 2 * sc)
    ctx.fillStyle = pv.kits.away
    ctx.fill()
    if (activeSide === 'away' && !hud.finished) {
      ctx.strokeStyle = 'rgba(255, 232, 130, 0.9)'
      ctx.lineWidth = 1.2 * sc
      ctx.stroke()
    }
    ctx.restore()
  }

  return 46 * sc
}

function sceneFromSim(sim: PesEngine): RenderScene {
  const m: PesMatch = sim.game.match
  const players: RenderPlayer[] = []
  for (const team of m.teams) {
    for (const p of team.players) {
      players.push({
        pid: p.pid,
        ti: p.ti as 0 | 1,
        slot: p.slot,
        role: p.role,
        num: p.num,
        name: p.name,
        ref: p.ref,
        x: p.pos.x,
        y: p.pos.y,
        vx: p.vel.x,
        vy: p.vel.y,
        fx: p.facing.x,
        fy: p.facing.y,
        stamina: p.stamina,
        bobPhase: p.distance * 3.2,
      })
    }
  }
  const b = m.ball
  return {
    pitch: m.spec,
    flip: m.teams[0].dir < 0,
    phase: m.phase,
    restart: (m.phase === 'restart' || m.phase === 'kickoff') && m.restart
      ? { type: m.restart.type, x: m.restart.x, y: m.restart.y }
      : null,
    ball: {
      x: b.x,
      y: b.y,
      z: b.z,
      vx: b.vx,
      vy: b.vy,
      owner: b.owner,
      frozen: b.frozen,
      shotFlying: b.meta?.type === 'shot' && !b.frozen && b.owner < 0,
    },
    players,
    shootoutHud: m.phase === 'shootout' ? buildShootoutHud(sim.state.teams, sim.state.shootout, sim.state.log) : null,
    environment: sim.state.environment ?? (ui.screen === 'match' ? game.activeMatch?.context.environment : undefined),
  }
}

function sceneFromTrace(sampled: InterpolatedTraceFrame, meta: TraceWindowMeta, baseEngine: PesEngine): RenderScene {
  let shootoutHud: ShootoutHud | null = null
  if (sampled.phase === 'shootout') {
    const cp = playbackCheckpointForFrame(meta, sampled.frame)
    if (cp?.shootout) {
      shootoutHud = buildShootoutHud(baseEngine.state.teams, cp.shootout, playbackLog(meta, cp.logCount).slice(0, cp.logCount))
    }
  }
  return {
    pitch: meta.pitch,
    flip: sampled.flip,
    phase: sampled.phase,
    restart: sampled.restart,
    ball: sampled.ball,
    players: sampled.players.map((p) => ({
      ...p,
      bobPhase: sampled.frame * 0.45 + p.pid * 0.7,
    })),
    shootoutHud,
    environment: baseEngine.state.environment ?? (ui.screen === 'spectate' ? spectateStore.broadcast?.environment : game.activeMatch?.context.environment),
  }
}

function paintScene(canvas: HTMLCanvasElement, scene: RenderScene, now: number): void {
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const P = scene.pitch
  const w = canvas.width
  const h = canvas.height
  const pad = 30
  const shootout = scene.phase === 'shootout'
  const s = shootout ? Math.min((w - pad * 2) / 28, (h - pad * 2) / 18) : Math.min((w - pad * 2) / P.L, (h - pad * 2) / P.W)
  const centerX = shootout ? P.HL - 6 : 0
  // 常规画面让主队始终从左往右；点球大战双方在同一端罚球，切到固定的近景。
  const flip = !shootout && scene.flip
  const X = (x: number) => w / 2 + ((flip ? -x : x) - centerX) * s
  const Y = (y: number) => h / 2 + (flip ? -y : y) * s
  const clientWidth = cachedCanvasClientWidth(canvas)
  const unit = clientWidth > 0 ? w / clientWidth : 1
  const showNames = shootout || clientWidth >= 520

  const envSurface = scene.environment?.surface ?? 'grass'
  const envWeather = scene.environment?.weather ?? 'clear'
  const groundKey = `${w}x${h}|${P.L}x${P.W}|${centerX}|${envSurface}|${envWeather}`
  if (!pv.ground || pv.groundKey !== groundKey) {
    pv.ground = document.createElement('canvas')
    pv.ground.width = w
    pv.ground.height = h
    const layer = pv.ground.getContext('2d')
    if (layer) drawGround(layer, w, h, P, s, centerX, scene.environment)
    pv.groundKey = groundKey
    pv.trail = []
  }
  ctx.drawImage(pv.ground, 0, 0)

  let activeKicker: RenderPlayer | null = null
  let activeKeeper: RenderPlayer | null = null
  if (shootout) {
    for (const p of scene.players) {
      if (p.role === 'GK' && p.x > P.HL - 4) activeKeeper = p
      else if (p.x > P.HL - 18 && p.x < P.HL - 6) activeKicker = p
    }
    if (pv.shootoutWasFrozen && !scene.ball.frozen) {
      pv.fx.push({ x: P.HL - 11, y: 0, color: '#ffe894', r0: 0.25, r1: 2.4, alpha: 0.85, width: 2.2, since: now, dur: 320 })
      if (pv.fx.length > 24) pv.fx.splice(0, pv.fx.length - 24)
    } else if (!pv.shootoutWasFrozen && scene.ball.frozen) {
      pv.trail = []
      pv.shootoutImpact = null
    }
    pv.shootoutWasFrozen = scene.ball.frozen
    if (!scene.ball.frozen) pv.shootoutLastBallY = scene.ball.y
    drawShootoutPreKickCue(ctx, w, h, P, X, Y, s, unit, activeKicker, activeKeeper, scene.ball.frozen, now)
    drawShootoutNetAndImpact(ctx, P, X, Y, s, unit, now)
  } else {
    pv.shootoutWasFrozen = false
  }

  // 死球：标出球会在哪里重新开出
  if ((scene.phase === 'restart' || scene.phase === 'kickoff') && scene.restart) {
    const rx = X(scene.restart.x)
    const ry = Y(scene.restart.y)
    const pulse = 1 + 0.12 * Math.sin(now / 170)
    ctx.beginPath()
    ctx.arc(rx, ry, 11 * unit * pulse, 0, Math.PI * 2)
    ctx.strokeStyle = 'rgba(255,235,120,.8)'
    ctx.lineWidth = 2 * unit
    ctx.stroke()
    ctx.font = `600 ${11.5 * unit}px ${fonts}`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.lineWidth = 3 * unit
    ctx.strokeStyle = 'rgba(8,14,10,.85)'
    const label = RESTART_LABEL[scene.restart.type]
    ctx.strokeText(label, rx, ry - 20 * unit)
    ctx.fillStyle = '#ffe98a'
    ctx.fillText(label, rx, ry - 20 * unit)
  }

  if (!shootout && ui.pitchView === 'tracking') {
    // 战术轨迹：阵型包络 + 速度箭头，只解释已经算好的跑位
    for (const ti of [0, 1] as const) {
      const color = ti === 0 ? pv.kits.home : pv.kits.away
      const hull = convexHull(scene.players.filter((p) => p.ti === ti && p.role !== 'GK').map((p) => ({ x: X(p.x), y: Y(p.y) })))
      if (hull.length < 3) continue
      ctx.beginPath()
      hull.forEach((point, index) => (index ? ctx.lineTo(point.x, point.y) : ctx.moveTo(point.x, point.y)))
      ctx.closePath()
      ctx.fillStyle = color
      ctx.globalAlpha = 0.12
      ctx.fill()
      ctx.globalAlpha = 0.45
      ctx.strokeStyle = color
      ctx.lineWidth = 1.2 * unit
      ctx.stroke()
      ctx.globalAlpha = 1
    }
    ctx.strokeStyle = 'rgba(255,255,255,.7)'
    ctx.lineWidth = 1.3 * unit
    const sign = flip ? -1 : 1
    for (const p of scene.players) {
      const speed = Math.hypot(p.vx, p.vy)
      if (speed < 0.8) continue
      const px = X(p.x)
      const py = Y(p.y)
      const tx = px + sign * p.vx * s * 0.42
      const ty = py + sign * p.vy * s * 0.42
      const angle = Math.atan2(ty - py, tx - px)
      ctx.beginPath()
      ctx.moveTo(px, py)
      ctx.lineTo(tx, ty)
      ctx.moveTo(tx - Math.cos(angle - 0.5) * 5 * unit, ty - Math.sin(angle - 0.5) * 5 * unit)
      ctx.lineTo(tx, ty)
      ctx.lineTo(tx - Math.cos(angle + 0.5) * 5 * unit, ty - Math.sin(angle + 0.5) * 5 * unit)
      ctx.stroke()
    }
  }

  // 动作视觉反馈（传球/射门/扑救/抢断/封堵/犯规涟漪，纯画面演出）
  if (pv.fx.length) {
    pv.fx = pv.fx.filter((fx) => now - fx.since < fx.dur)
    for (const fx of pv.fx) {
      const progress = Math.max(0, Math.min(1, (now - fx.since) / fx.dur))
      const r = (fx.r0 + (fx.r1 - fx.r0) * (1 - (1 - progress) * (1 - progress))) * s
      ctx.save()
      ctx.globalAlpha = fx.alpha * (1 - progress)
      ctx.beginPath()
      ctx.arc(X(fx.x), Y(fx.y), Math.max(2, r), 0, Math.PI * 2)
      ctx.strokeStyle = fx.color
      ctx.lineWidth = fx.width * unit
      ctx.stroke()
      ctx.restore()
    }
  }

  // 球员：按真实物理坐标直接绘制（允许人物自然重叠），先画远端（y 小）再画近端，重叠时靠下的盖在上面
  const sign = flip ? -1 : 1
  const shotFlying = scene.ball.shotFlying
  const everyone = [...scene.players].sort((a, b) => (flip ? -a.y : a.y) - (flip ? -b.y : b.y))
  for (const p of everyone) {
    let gkDive: number | null = null
    if (p.role === 'GK' && (!shootout || p.x > P.HL - 4)) {
      if (shotFlying && Math.hypot(p.vx, p.vy) > (shootout ? 1.8 : 2.2)) {
        gkDive = Math.atan2(sign * p.vy, sign * p.vx)
      } else if (shootout && !scene.ball.frozen && p.x > P.HL - 4 && Math.abs(p.y) > 0.9) {
        // 点球扑救落地后保持侧扑伸展姿态直到下一球就位
        gkDive = Math.atan2(p.y >= 0 ? 1 : -1, -0.3)
      }
    }
    paintPlayer(ctx, p, scene.ball.owner, X(p.x), Y(p.y), { x: sign * p.fx, y: sign * p.fy }, unit, showNames, gkDive)
  }

  // 球：落地影子 + 离地高度；快球拖一段尾迹；带球时加轻微推球律动（仅视觉）
  const b = scene.ball
  let bwx = b.x
  let bwy = b.y
  if (b.owner >= 0 && !b.frozen) {
    const carrier = scene.players.find((item) => item.pid === b.owner)
    if (carrier) {
      const bob = Math.hypot(carrier.vx, carrier.vy) > 0.6
        ? 0.48 + 0.14 * Math.sin(carrier.bobPhase)
        : 0.5
      bwx = carrier.x + carrier.fx * bob
      bwy = carrier.y + carrier.fy * bob
    }
  }
  const bx = X(bwx)
  const lift = Math.min(18 * unit, b.z * s * 0.55)
  const by = Y(bwy)
  const radius = (shootout ? 5.2 : 4.6) * unit * (1 + Math.min(0.5, b.z * 0.08))
  const speed = Math.hypot(b.vx, b.vy)
  if (speed > (shootout ? 3.5 : 5) && !b.frozen) pv.trail.push({ x: bx, y: by - lift, at: now })
  const trailMs = shootout ? 340 : 260
  while (pv.trail.length && (now - pv.trail[0].at > trailMs || pv.trail.length > (shootout ? 24 : 18))) pv.trail.shift()
  const hiVisBall = usesHiVisBall(scene.environment)
  if (pv.trail.length > 1) {
    for (let index = 1; index < pv.trail.length; index++) {
      const age = Math.max(0, 1 - (now - pv.trail[index].at) / trailMs)
      const frac = index / (pv.trail.length - 1)
      ctx.beginPath()
      ctx.moveTo(pv.trail[index - 1].x, pv.trail[index - 1].y)
      ctx.lineTo(pv.trail[index].x, pv.trail[index].y)
      ctx.strokeStyle = shootout
        ? `rgba(255, 240, 178, ${(age * 0.72).toFixed(3)})`
        : hiVisBall
          ? `rgba(255, 162, 68, ${Math.max(0, age * 0.62).toFixed(3)})`
          : `rgba(255,255,255,${Math.max(0, age * 0.5)})`
      ctx.lineWidth = shootout ? radius * (0.3 + 0.85 * frac) : radius * 0.9
      ctx.lineCap = 'round'
      ctx.stroke()
    }
    ctx.lineCap = 'butt'
  }
  ctx.beginPath()
  ctx.ellipse(bx, by + radius * 0.55, radius * 0.95, radius * 0.4, 0, 0, Math.PI * 2)
  ctx.fillStyle = `rgba(0,0,0,${Math.max(0.18, 0.4 - b.z * 0.05)})`
  ctx.fill()
  ctx.beginPath()
  ctx.arc(bx, by - lift, radius, 0, Math.PI * 2)
  ctx.fillStyle = hiVisBall ? '#ff7a18' : '#ffffff'
  ctx.fill()
  ctx.strokeStyle = hiVisBall ? '#241206' : '#10141a'
  ctx.lineWidth = 1.4 * unit
  ctx.stroke()

  // 天气与风向粒子层（飘雪 / 斜雨与水花 / 狂沙 / 大风流线），绘于球场与球员之上、横幅与喊话气泡之下
  drawPitchWeatherOverlay(ctx, w, h, scene.environment, flip, unit, now, reducedMotion())

  // 场边喊话头顶情绪气泡（3.8 秒平滑浮起淡出）
  if (pv.bubbles.length) {
    pv.bubbles = pv.bubbles.filter((bubble) => now < bubble.until)
    if (pv.bubbles.length) {
      const byRef = new Map(everyone.map((p) => [p.ref, p]))
      ctx.save()
      ctx.font = `700 ${11 * unit}px ${fonts}`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      for (const bubble of pv.bubbles) {
        const p = byRef.get(bubble.playerId)
        if (!p) continue
        const age = now - bubble.since
        const remain = bubble.until - now
        const alpha = Math.min(1, age / 180, remain / 550)
        const rise = Math.min(12 * unit, (age / 3800) * 14 * unit)
        const bxPos = X(p.x)
        const byPos = Y(p.y) - 24 * unit - rise
        const text = `${bubble.icon} ${bubble.label}`
        const bw = ctx.measureText(text).width + 12 * unit
        const bh = 20 * unit
        ctx.globalAlpha = Math.max(0, alpha)
        ctx.beginPath()
        ctx.roundRect(bxPos - bw / 2, byPos - bh / 2, bw, bh, 9 * unit)
        ctx.fillStyle = 'rgba(10,16,20,.88)'
        ctx.fill()
        ctx.lineWidth = 1.5 * unit
        ctx.strokeStyle = bubble.color
        ctx.stroke()
        ctx.fillStyle = '#f5f8fa'
        ctx.fillText(text, bxPos, byPos + 0.5)
      }
      ctx.restore()
    }
  }

  const bannerTop = shootout
    ? drawShootoutOverlays(ctx, w, h, scene.shootoutHud, activeKicker, activeKeeper, unit, now)
    : 22 * unit
  drawBanner(ctx, w, unit, now, bannerTop)
  pv.frames++
}

function paint(canvas: HTMLCanvasElement, sim: PesEngine, now: number): void {
  paintScene(canvas, sceneFromSim(sim), now)
}

/* ------------------------------ 循环 ------------------------------ */

let spectateEngineCache: { key: string; engine: GameEngine } | null = null

/**
 * 观战页只读轨迹的极小基础状态：真正的比分、阵型和事件全部来自服务端检查点，
 * 这里只提供队名/队色和 buildTraceMatchState 需要的空壳，不加载玩家自己的比赛引擎。
 */
export function spectateBaseEngine(): GameEngine | null {
  const broadcast = spectateStore.broadcast
  if (!broadcast || (broadcast.status !== 'live' && broadcast.status !== 'finished')) return null
  const envKey = broadcast.environment ? `${broadcast.environment.weather}|${broadcast.environment.surface}|${broadcast.environment.windDir}|${broadcast.environment.windSpeed}` : ''
  const key = `${broadcast.matchId}|${broadcast.home.name}|${broadcast.away.name}|${envKey}`
  if (spectateEngineCache?.key === key) return spectateEngineCache.engine
  const stats = () => ({ possession: 50, passes: 0, passesCompleted: 0, shots: 0, shotsOnTarget: 0, goals: 0, interceptions: 0, tackles: 0, fouls: 0, corners: 0, xg: 0, distance: 0, yellowCards: 0, redCards: 0 })
  const team = (side: 'home' | 'away', info: typeof broadcast.home) => ({
    id: info.id,
    name: info.name,
    short: info.name.slice(0, 4),
    color: info.color,
    accent: info.color,
    side,
    players: [],
    bench: [],
    subsUsed: 0,
    formationId: '4-4-2' as const,
    tactics: {} as never,
    stats: stats(),
  })
  const state = {
    seed: spectateSeedOf(broadcast.matchId),
    durationSeconds: broadcast.durationSeconds || LOGIC_MATCH_SECONDS,
    clock: 0,
    half: 1,
    phase: 'open',
    score: { home: 0, away: 0 },
    shootout: null,
    extraTimePlayed: undefined,
    finished: false,
    step: 0,
    stats: { home: stats(), away: stats() },
    teams: [team('home', broadcast.home), team('away', broadcast.away)],
    log: [],
    commentary: [],
    instructions: [],
    ...(broadcast.environment ? { environment: broadcast.environment } : {}),
  } as unknown as MatchState
  const engine = {
    kind: 'pes' as const,
    ruleSet: 'pes' as const,
    state,
    getTeam: (side: MatchSide) => state.teams[side === 'home' ? 0 : 1],
    availableBench: () => [],
  } as unknown as GameEngine
  spectateEngineCache = { key, engine }
  return engine
}

function frame(now: number): void {
  pv.frame = null
  const canvas = document.getElementById('pitch') as HTMLCanvasElement | null
  const engine = ui.screen === 'spectate' ? spectateBaseEngine() : ui.matchEngine
  if (!canvas || !isPesEngine(engine) || (ui.screen !== 'match' && ui.screen !== 'spectate')) {
    pv.last = 0
    return
  }
  const dt = pv.last ? Math.min(0.1, Math.max(0, (now - pv.last) / 1000)) : 0
  pv.last = now
  const live = isLive()

  const trace = ensureTracePlayback(engine, now)
  if (trace) {
    const active = viewMatch()
    if (!active) {
      pv.last = 0
      return
    }
    const target = monotonicTargetClock(trace, active)
    if (live && trace.initialized && trace.meta) {
      advanceTrace(trace, dt, target)
    }
    const sampled = trace.initialized && trace.meta
      ? sampleInterpolatedFrame(trace.chunks, trace.meta, trace.rosterByPid, trace.cursorFrame)
      : null
    if (sampled && trace.meta) {
      trace.lastSample = sampled
      const grew = noteTraceEvents(trace, engine.state.teams, now)
      if (!reducedMotion() || now - pv.paintAt > 250) {
        pv.paintAt = now
        paintScene(canvas, sceneFromTrace(sampled, trace.meta, engine), now)
      }
      const clock = document.querySelector<HTMLElement>('[data-pes-clock]')
      if (clock) clock.textContent = clockText(displayClock(sampled.time, trace.meta.durationSeconds))
      if (hooks) {
        const cp = playbackCheckpointForFrame(trace.meta, sampled.frame)
        let scoreKey = cp ? `${cp.score.home}:${cp.score.away}:${cp.half}:${cp.extraTimePlayed ?? ''}:${cp.clock >= trace.meta.durationSeconds * 7 / 6}:${cp.shootout?.attemptsHome ?? ''}:${cp.shootout?.attemptsAway ?? ''}:${cp.finished}` : pv.scoreKey
        if (cp && ui.screen === 'spectate') scoreKey += `:${cp.logCount}:${cp.commentaryCount}`
        const scoreChanged = pv.scoreKey !== '' && scoreKey !== pv.scoreKey
        pv.scoreKey = scoreKey
        if (scoreChanged || (grew && now - pv.refreshAt > 600) || (now - pv.refreshAt > 2500)) {
          pv.refreshAt = now
          scheduleLiveRefresh()
        }
      }
    } else if (ui.screen !== 'spectate' && (!reducedMotion() || now - pv.paintAt > 250)) {
      // 首块轨迹加载中的极短窗口（通常 < 100ms）：先画出开球阵型，不启动本地重算
      pv.paintAt = now
      paint(canvas, engine, now)
    }
    scheduleNextFrameIfNeeded()
    return
  }
  if (ui.screen === 'spectate') {
    scheduleNextFrameIfNeeded()
    return
  }

  const isLeague = !!viewMatch()?.context.isLeague || !!viewMatch()?.preplayed
  let sim = prepare(engine)
  if (live && !sim.state.finished) {
    if (isLeague) advanceLeague(sim, dt)
    else advanceFriendly(sim, dt)
    sim = pv.sim ?? sim
  }
  const grew = noteEvents(sim, now)
  // 减少动态效果：画面降到 4 帧每秒，比赛仍照常推进
  if (!reducedMotion() || now - pv.paintAt > 250) {
    pv.paintAt = now
    paint(canvas, sim, now)
  }

  const clock = document.querySelector<HTMLElement>('[data-pes-clock]')
  if (clock) clock.textContent = clockText(displayClock(sim.game.match.time, sim.state.durationSeconds))
  const state = sim.state
  const scoreKey = `${state.score.home}:${state.score.away}:${state.half}:${state.extraTimePlayed ?? ''}:${state.clock >= state.durationSeconds * 7 / 6}:${state.shootout?.attemptsHome ?? ''}:${state.shootout?.attemptsAway ?? ''}:${state.finished}`

  if (!isLeague && hooks) {
    const changed = grew || scoreKey !== pv.scoreKey
    pv.scoreKey = scoreKey
    if (!pv.saveAt) pv.saveAt = now
    if (live && now - pv.saveAt > 4000) {
      pv.saveAt = now
      hooks.save(sim)
    }
    if (sim.state.finished) {
      if (!pv.endAt) pv.endAt = now
      if (now - pv.endAt > 1800 && !ui.completing) {
        ui.matchPlaying = false
        hooks.finished()
        return
      }
    }
    if ((changed && now - pv.refreshAt > 450) || now - pv.refreshAt > 2000) {
      pv.refreshAt = now
      scheduleLiveRefresh()
    }
  } else if (isLeague && hooks) {
    const scoreChanged = pv.scoreKey !== '' && scoreKey !== pv.scoreKey
    pv.scoreKey = scoreKey
    if (scoreChanged || (grew && now - pv.refreshAt > 600)) {
      pv.refreshAt = now
      scheduleLiveRefresh()
    }
  }
  scheduleNextFrameIfNeeded()
}

/** 画一帧；比赛在走的话顺带保证循环在跑。 */
export function drawPesPitch(canvas: HTMLCanvasElement, engine: PesEngine, kits: MatchKits): void {
  pv.kits = kits
  const now = performance.now()
  const trace = ensureTracePlayback(engine, now)
  if (trace) {
    const sampled = trace.initialized && trace.meta
      ? sampleInterpolatedFrame(trace.chunks, trace.meta, trace.rosterByPid, trace.cursorFrame)
      : null
    if (sampled && trace.meta) {
      trace.lastSample = sampled
      paintScene(canvas, sceneFromTrace(sampled, trace.meta, engine), now)
    } else if (ui.screen !== 'spectate') {
      paint(canvas, engine, now)
    }
    if (pv.frame === null && (isLive() || pv.banner)) pv.frame = window.requestAnimationFrame(frame)
    return
  }
  if (ui.screen === 'spectate') return
  const sim = prepare(engine)
  paint(canvas, sim, now)
  if (pv.frame === null && (isLive() || pv.banner)) pv.frame = window.requestAnimationFrame(frame)
}

/** 当前画面里每名球员的位置与速度，给冒烟测试和排查用。 */
export function pesMotionSnapshot(): { id: string; x: number; y: number; speed: number }[] {
  if (isUsingServerTrace(pv.trace) && pv.trace.lastSample) {
    return pv.trace.lastSample.players.map((p) => ({
      id: p.ref || String(p.pid),
      x: p.x,
      y: p.y,
      speed: Math.hypot(p.vx, p.vy),
    }))
  }
  const m = pv.sim?.game.match
  if (!m) return []
  return m.teams.flatMap((team) => team.players.map((p) => ({ id: p.ref || String(p.pid), x: p.pos.x, y: p.pos.y, speed: Math.hypot(p.vel.x, p.vel.y) })))
}

/** 已经画了多少帧。 */
export function pesFrameCount(): number {
  return pv.frames
}

/* ------------------------------ 赛后 2D 重看 ------------------------------ */

/**
 * 复盘页的 2D 重看用自己的一份引擎，画面状态（球迹、进球横幅）借用同一套；
 * 复盘页和比赛页不会同时出现，进出时都会重置。
 */
export function chaseReplayClock(sim: PesEngine, dt: number, target: number, speed: number): void {
  chase(sim, dt, target, speed)
}

export function paintReplay(canvas: HTMLCanvasElement, sim: PesEngine, kits: MatchKits, now: number): void {
  pv.kits = kits
  noteEvents(sim, now)
  paint(canvas, sim, now)
}

/** 换了引擎或跳转之后：已经发生的进球不再弹横幅，球迹清空。 */
export function resetReplayPaint(sim: PesEngine | null): void {
  clearView()
  pv.key = ''
  pv.logSeen = sim?.state.log.length ?? 0
  pv.eventSeen = sim?.game.match.events.length ?? 0
}

/** 当前横幅还在显示吗（循环要等它消失才停）。 */
export function replayBannerActive(now: number): boolean {
  advanceBanner(now)
  return !!pv.banner
}
