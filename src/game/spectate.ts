import type { CommentaryEntry, MatchLogEntry } from './types.ts'
import type { MatchEnvironment } from './match/environment.ts'
import type { ShootoutState } from './match/types.ts'
import type { SeasonCupId, SeasonCupStage } from './season-cups.ts'

/** 杯赛直播观战的共享协议：服务端与浏览器只通过这里定义的字段对齐。 */
export type SpectateStatus = 'scheduled' | 'preparing' | 'live' | 'finished'

export type SpectateTeam = {
  id: string
  name: string
  color: string
  /** 锁阵快照里这支队是否有真人教练（AI 临时接管仍算真人参与）。 */
  human: boolean
  /** 这支队由大模型执教（超级AI）。旧服务器不发此字段，界面再用联机执教者表兜底。 */
  superAi?: boolean
}

export type SpectateBroadcast = {
  matchId: string
  cupId: SeasonCupId
  cupName: string
  fixtureId: string
  round: number
  stage?: SeasonCupStage
  leg?: 1 | 2
  kickoffAt: number
  home: SpectateTeam
  away: SpectateTeam
  hasHuman: boolean
  status: SpectateStatus
  durationSeconds: number
  extendedLive?: true
  startedAt: number
  traceRev?: string
  score?: { home: number; away: number }
  shootout?: { home: number; away: number }
  clock?: number
  finished?: boolean
  environment?: MatchEnvironment
}

export type SpectateDanmaku = {
  id: string
  matchId: string
  userId: string
  userName: string
  clubName: string
  text: string
  at: number
}

export type SpectateListResponse = {
  broadcasts: SpectateBroadcast[]
  serverTime: number
}

export type SpectateInfoResponse = {
  broadcast: SpectateBroadcast
  serverTime: number
}

export type SpectateCheckpointSummary = {
  frame: number
  clock: number
  half: 1 | 2
  extraTimePlayed?: true
  finished: boolean
  score: { home: number; away: number }
  shootout?: ShootoutState
  logCount: number
  commentaryCount: number
}

export type SpectateStateResponse = SpectateInfoResponse & {
  traceRev?: string
  /** 服务端当前可播放到的逻辑时钟（含防剧透窗口）。 */
  allowedClock: number
  allowedFrame: number
  totalChunks: number
  complete: boolean
  recomputing: boolean
  score: { home: number; away: number }
  shootout?: { home: number; away: number }
  clock: number
  half: 1 | 2
  phase: string
  finished: boolean
  /** 增量解说：客户端带 sinceRev/sinceLog/sinceCommentary，版本不变只返回尾巴。 */
  reset: boolean
  logIndex: number
  commentaryIndex: number
  /** 已公开的比分检查点摘要，按 frame 增量合并；比分/点球只取播放帧之前的最后一条。 */
  timeline: SpectateCheckpointSummary[]
  log: MatchLogEntry[]
  commentary: CommentaryEntry[]
  danmaku: SpectateDanmaku[]
}

/** 客户端只用于画面状态缓存键，不暴露官方比赛种子。 */
export function spectateSeedOf(matchId: string): number {
  let hash = 2166136261
  for (let i = 0; i < matchId.length; i++) {
    hash ^= matchId.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0 || 1
}

export const SPECTATE_DANMAKU_MAX = 60
export const SPECTATE_DANMAKU_MIN_INTERVAL_MS = 1_500
export const SPECTATE_DANMAKU_WINDOW_MS = 10_000
export const SPECTATE_DANMAKU_WINDOW_MAX = 5
export const SPECTATE_ROOM_MESSAGE_LIMIT = 100
export const SPECTATE_STATE_DANMAKU_LIMIT = 30

/** 弹幕文本只保留可打印字符；长度按 Unicode 码点计算，避免拆开代理对。 */
export function normalizeSpectateDanmaku(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const text = raw.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim()
  if (!text) return null
  const chars = [...text]
  if (chars.length > SPECTATE_DANMAKU_MAX) return null
  return chars.join('')
}

export function isValidSpectateDanmakuLength(raw: unknown): boolean {
  return normalizeSpectateDanmaku(raw) !== null
}
