import {
  SPECTATE_DANMAKU_MIN_INTERVAL_MS,
  SPECTATE_DANMAKU_WINDOW_MAX,
  SPECTATE_DANMAKU_WINDOW_MS,
  SPECTATE_ROOM_MESSAGE_LIMIT,
  type SpectateDanmaku,
} from '../src/game/spectate.ts'

type Room<TClient> = {
  clients: Set<TClient>
  messages: SpectateDanmaku[]
  lastAt: number
  finished?: true
}

/** 杯赛直播弹幕房间：每场只在内存保留有上限的近期消息，客户端离场即取消订阅。 */
export class SpectateRooms<TClient> {
  private readonly rooms = new Map<string, Room<TClient>>()
  private readonly sentAt = new Map<string, number[]>()

  join(matchId: string, client: TClient, at = Date.now()): SpectateDanmaku[] {
    const room = this.room(matchId)
    room.clients.add(client)
    room.lastAt = at
    return [...room.messages]
  }

  leave(matchId: string, client: TClient): void {
    const room = this.rooms.get(matchId)
    if (!room) return
    room.clients.delete(client)
  }

  subscribers(matchId: string): Iterable<TClient> {
    return this.rooms.get(matchId)?.clients ?? []
  }

  recent(matchId: string): SpectateDanmaku[] {
    return [...(this.rooms.get(matchId)?.messages ?? [])]
  }

  /** 校验同一账号在同一场的发送频率；成功后才写入队列，失败不占额度。 */
  checkRate(matchId: string, userId: string, at: number): { ok: true } | { ok: false; error: string; retryAfterMs: number } {
    const key = `${matchId}:${userId}`
    const recent = (this.sentAt.get(key) ?? []).filter((stamp) => at - stamp < SPECTATE_DANMAKU_WINDOW_MS)
    const last = recent.at(-1)
    if (last !== undefined && at - last < SPECTATE_DANMAKU_MIN_INTERVAL_MS) {
      this.sentAt.set(key, recent)
      return { ok: false, error: '发送太快了，请稍后再发', retryAfterMs: SPECTATE_DANMAKU_MIN_INTERVAL_MS - (at - last) }
    }
    if (recent.length >= SPECTATE_DANMAKU_WINDOW_MAX) {
      this.sentAt.set(key, recent)
      return { ok: false, error: '弹幕发送过于频繁，请稍后再试', retryAfterMs: SPECTATE_DANMAKU_WINDOW_MS - (at - recent[0]) }
    }
    recent.push(at)
    this.sentAt.set(key, recent)
    return { ok: true }
  }

  append(matchId: string, message: SpectateDanmaku): void {
    const room = this.room(matchId)
    room.lastAt = message.at || Date.now()
    room.messages.push(message)
    if (room.messages.length > SPECTATE_ROOM_MESSAGE_LIMIT) {
      room.messages.splice(0, room.messages.length - SPECTATE_ROOM_MESSAGE_LIMIT)
    }
  }

  private clearRateHistory(matchId: string): void {
    const prefix = `${matchId}:`
    for (const key of this.sentAt.keys()) if (key.startsWith(prefix)) this.sentAt.delete(key)
  }

  /** Close subscriptions at full time, but retain bounded history for refreshed viewers. */
  finish(matchId: string, at: number): void {
    const room = this.rooms.get(matchId)
    if (!room || room.finished) return
    this.clearRateHistory(matchId)
    if (room.messages.length === 0) {
      this.rooms.delete(matchId)
      return
    }
    room.clients.clear()
    room.finished = true
    room.lastAt = at
  }

  /** Expire inactive rooms, including completed rooms with retained messages. */
  pruneStale(now: number, maxAgeMs = 2 * 3600_000): void {
    for (const [matchId, room] of this.rooms) {
      if (room.clients.size || now - room.lastAt <= maxAgeMs) continue
      this.rooms.delete(matchId)
      this.clearRateHistory(matchId)
    }
  }

  *activeMatchIds(): IterableIterator<string> {
    for (const [matchId, room] of this.rooms) if (!room.finished) yield matchId
  }

  get size(): number { return this.rooms.size }

  private room(matchId: string): Room<TClient> {
    let room = this.rooms.get(matchId)
    if (!room) {
      room = { clients: new Set(), messages: [], lastAt: Date.now() }
      this.rooms.set(matchId, room)
    }
    return room
  }
}
