import type { ActiveMatchSave } from '../game/types.ts'
import type { MatchKits } from './club-kit.ts'
import type { CommentaryEntry, MatchLogEntry } from '../game/types.ts'
import { LOGIC_MATCH_SECONDS } from '../game/match/time.ts'
import { spectateSeedOf, type SpectateBroadcast, type SpectateCheckpointSummary, type SpectateDanmaku, type SpectateStateResponse } from '../game/spectate.ts'

export type SpectateStore = {
  active: boolean
  matchId: string | null
  broadcast: SpectateBroadcast | null
  /** 交给 pes-pitch 的只读比赛视图；与玩家自己的 game.activeMatch 完全独立。 */
  match: ActiveMatchSave | null
  state: SpectateStateResponse | null
  commentary: CommentaryEntry[]
  log: MatchLogEntry[]
  /** 状态接口下发的已公开检查点摘要，独立于轨迹分片刷新。 */
  timeline: SpectateCheckpointSummary[]
  timelineFrame: number
  messages: SpectateDanmaku[]
  danmakuHidden: boolean
  error: string
  loading: boolean
  status: SpectateBroadcast['status'] | 'idle'
  lastStateAt: number
  lastStateRev: string
  logIndex: number
  commentaryIndex: number
}

export const spectateStore: SpectateStore = {
  active: false,
  matchId: null,
  broadcast: null,
  match: null,
  state: null,
  commentary: [],
  log: [],
  timeline: [],
  timelineFrame: -1,
  messages: [],
  danmakuHidden: false,
  error: '',
  loading: false,
  status: 'idle',
  lastStateAt: 0,
  lastStateRev: '',
  logIndex: 0,
  commentaryIndex: 0,
}

export function resetSpectateStore(): void {
  spectateStore.active = false
  spectateStore.matchId = null
  spectateStore.broadcast = null
  spectateStore.match = null
  spectateStore.state = null
  spectateStore.commentary = []
  spectateStore.log = []
  spectateStore.timeline = []
  spectateStore.timelineFrame = -1
  spectateStore.messages = []
  spectateStore.danmakuHidden = false
  spectateStore.error = ''
  spectateStore.loading = false
  spectateStore.status = 'idle'
  spectateStore.lastStateAt = 0
  spectateStore.lastStateRev = ''
  spectateStore.logIndex = 0
  spectateStore.commentaryIndex = 0
}

export function spectateActiveMatch(): ActiveMatchSave | undefined {
  return spectateStore.active ? spectateStore.match ?? undefined : undefined
}

export function spectateKits(): MatchKits {
  const broadcast = spectateStore.broadcast
  return {
    home: broadcast?.home.color ?? '#4f9dff',
    away: broadcast?.away.color ?? '#ff5a5f',
  }
}

export function makeSpectateMatch(broadcast: SpectateBroadcast): ActiveMatchSave {
  const match: ActiveMatchSave = {
    context: {
      isLeague: false,
      mode: 'cup',
      cupId: `season-${broadcast.cupId}`,
      cupFixtureId: broadcast.fixtureId,
      round: broadcast.round,
      opponentId: broadcast.away.id,
      opponentName: broadcast.away.name,
      seed: spectateSeedOf(broadcast.matchId),
      homeAway: 'home',
      durationSeconds: broadcast.durationSeconds || LOGIC_MATCH_SECONDS,
      offside: true,
      ...(broadcast.environment ? { environment: broadcast.environment } : {}),
    },
    engineState: null,
    instructions: [],
    lineup: {} as ActiveMatchSave['lineup'],
    startedAt: broadcast.startedAt || broadcast.kickoffAt,
    coachPausesLeft: 0,
    preplayed: true,
    liveJobId: broadcast.matchId,
    ...(broadcast.traceRev ? { liveTraceRev: broadcast.traceRev } : {}),
    ...(broadcast.extendedLive ? { extendedLive: true as const } : {}),
  }
  return match
}

/** 进入/刷新观战页时，用服务端下发的最新比赛信息同步只读视图。 */
export function setSpectateBroadcast(broadcast: SpectateBroadcast, traceRev?: string): void {
  const changedMatch = spectateStore.matchId !== broadcast.matchId
  const rev = traceRev ?? broadcast.traceRev
  if (changedMatch || !spectateStore.match) {
    spectateStore.match = makeSpectateMatch({ ...broadcast, ...(rev ? { traceRev: rev } : {}) })
  } else {
    if (rev && spectateStore.match.liveTraceRev !== rev) spectateStore.match.liveTraceRev = rev
    if (broadcast.extendedLive) spectateStore.match.extendedLive = true
    if (broadcast.environment) spectateStore.match.context.environment = broadcast.environment
  }
  spectateStore.broadcast = broadcast
  spectateStore.status = broadcast.status
}

export function applySpectateState(state: SpectateStateResponse): void {
  const prevStatus = spectateStore.broadcast?.status
  setSpectateBroadcast(state.broadcast, state.traceRev)
  spectateStore.state = state
  spectateStore.lastStateAt = Date.now()
  const reset = state.reset || state.traceRev !== spectateStore.lastStateRev
  const timeline = state.timeline ?? []
  if (reset) {
    spectateStore.commentary = [...state.commentary]
    spectateStore.log = [...state.log]
    spectateStore.timeline = [...timeline]
  } else {
    if (state.commentary.length) spectateStore.commentary.push(...state.commentary)
    if (state.log.length) spectateStore.log.push(...state.log)
    if (timeline.length) {
      const byFrame = new Map(spectateStore.timeline.map((checkpoint) => [checkpoint.frame, checkpoint]))
      for (const checkpoint of timeline) byFrame.set(checkpoint.frame, checkpoint)
      spectateStore.timeline = [...byFrame.values()].sort((a, b) => a.frame - b.frame)
    }
  }
  const lastTimelineFrame = spectateStore.timeline.at(-1)?.frame
  spectateStore.timelineFrame = lastTimelineFrame ?? (reset ? -1 : spectateStore.timelineFrame)
  spectateStore.lastStateRev = state.traceRev ?? ''
  spectateStore.logIndex = state.logIndex
  spectateStore.commentaryIndex = state.commentaryIndex
  if (state.danmaku.length) mergeSpectateDanmaku(state.danmaku)
  if (prevStatus !== state.broadcast.status) spectateStore.status = state.broadcast.status
}

export function mergeSpectateDanmaku(messages: readonly SpectateDanmaku[]): void {
  if (!spectateStore.active || !spectateStore.matchId) return
  const seen = new Set(spectateStore.messages.map((item) => item.id))
  const additions: SpectateDanmaku[] = []
  for (const message of messages) {
    if (message.matchId !== spectateStore.matchId || seen.has(message.id)) continue
    seen.add(message.id)
    additions.push(message)
  }
  if (additions.length) spectateStore.messages = [...spectateStore.messages, ...additions].sort((a, b) => a.at - b.at).slice(-200)
}
