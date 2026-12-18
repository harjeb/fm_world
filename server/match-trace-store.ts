/**
 * 服务端分块轨迹存储与窗口切片（仅后端使用，依赖 node:fs / node:zlib）。
 *
 * 二进制文件格式 `q-<id>.trace`：
 *   [0..4)  ASCII 魔数 'FMT1'
 *   [4..8)  uint32 LE：gzip 压缩后的头部 JSON 长度 headerGzLen
 *   [8 .. 8 + headerGzLen)  gzip(JSON(StoredTraceHeader))
 *   [8 + headerGzLen .. EOF) 依次拼接的各个独立 gzip(chunkRawBytes)
 *
 * 优势：
 * - 单场完整文件仅 ~250 KB（写盘由后台 worker 算完后一次性完成）；
 * - 服务端主进程查头只读前几十 KB，响应单个直播块只 `fs.readSync` ~7.5 KB 原样以 Content-Encoding: gzip 透传，
 *   主进程几乎零 CPU、零解压、零常驻内存压力；
 * - 直播期间严格按当前服务器时钟 + 缓冲窗口截断元数据与块索引，防止抓包提前剧透后续进球。
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import zlib from 'node:zlib'
import type { ScheduledMatchShout } from '../src/game/types.ts'
import { TRACE_MAX_SLOTS, decodeTraceChunk, encodeTraceChunk, type RawTraceFrame, type TraceChunkMeta, type TraceHeader, type TraceWindowMeta } from '../src/game/pes/trace.ts'
import { normalizeTraceRosterNumbers } from '../src/game/shirt-numbers.ts'

const TRACE_MAGIC = Buffer.from('FMT1', 'ascii')

export type StoredTraceChunkOffset = {
  offset: number
  length: number
}

export type StoredTraceHeader = TraceHeader & {
  chunkOffsets: StoredTraceChunkOffset[]
}

/** 按已排期的直播喊话列表生成确定性版本指纹，用于前后端快速对齐重算后的轨迹流。 */
export function traceRevOf(liveShouts?: ScheduledMatchShout[]): string {
  if (!liveShouts || liveShouts.length === 0) return 'base'
  const sig = liveShouts.map((item) => `${item.id}@${item.atClock}`).join(',')
  return `s${liveShouts.length}-${crypto.createHash('sha1').update(sig).digest('hex').slice(0, 8)}`
}

/** 把轨迹头与所有原始块打包为可直接落盘的单一分块二进制 Buffer。 */
export function packMatchTrace(header: TraceHeader, rawChunks: Uint8Array[]): Buffer {
  if (rawChunks.length !== header.chunks.length) {
    throw new Error(`轨迹块数量不匹配: ${rawChunks.length} !== ${header.chunks.length}`)
  }
  const gzChunks = rawChunks.map((chunk) => zlib.gzipSync(chunk, { level: 6 }))
  // 先计算相对数据区起点的长度，构造 headerGz 后再回填绝对文件偏移量并不需要两遍压缩：
  // 直接存相对数据区起点 (offset = 0, len0, len0+len1, ...)，读块时加上 dataStart = 8 + headerGzLen 即可！
  const chunkOffsets: StoredTraceChunkOffset[] = []
  let relOffset = 0
  for (const gz of gzChunks) {
    chunkOffsets.push({ offset: relOffset, length: gz.length })
    relOffset += gz.length
  }
  const storedHeader: StoredTraceHeader = { ...header, chunkOffsets }
  const headerGz = zlib.gzipSync(Buffer.from(JSON.stringify(storedHeader), 'utf8'), { level: 6 })
  const prefix = Buffer.allocUnsafe(8)
  TRACE_MAGIC.copy(prefix, 0)
  prefix.writeUInt32LE(headerGz.length, 4)
  return Buffer.concat([prefix, headerGz, ...gzChunks])
}

/** 原子写入轨迹文件。 */
export function writeMatchTraceAtomic(filePath: string, packed: Buffer): void {
  const tmp = `${filePath}.tmp`
  fs.writeFileSync(tmp, packed)
  fs.renameSync(tmp, filePath)
}

/** 仅读取轨迹文件头部（不读取后续帧块字节），返回解析后的 StoredTraceHeader 与数据区起始偏移。 */
export function readTraceHeader(filePath: string): { header: StoredTraceHeader; dataStart: number } | null {
  if (!fs.existsSync(filePath)) return null
  let fd: number | null = null
  try {
    fd = fs.openSync(filePath, 'r')
    const prefix = Buffer.allocUnsafe(8)
    const n1 = fs.readSync(fd, prefix, 0, 8, 0)
    if (n1 < 8 || !prefix.subarray(0, 4).equals(TRACE_MAGIC)) return null
    const headerGzLen = prefix.readUInt32LE(4)
    if (headerGzLen === 0 || headerGzLen > 32 * 1024 * 1024) return null
    const headerGz = Buffer.allocUnsafe(headerGzLen)
    const n2 = fs.readSync(fd, headerGz, 0, headerGzLen, 8)
    if (n2 < headerGzLen) return null
    const header = JSON.parse(zlib.gunzipSync(headerGz).toString('utf8')) as StoredTraceHeader
    return { header, dataStart: 8 + headerGzLen }
  } catch {
    return null
  } finally {
    if (fd !== null) {
      try { fs.closeSync(fd) } catch { /* ignore */ }
    }
  }
}

/** 直接按字节范围读取单个已预压缩的 gzip 块（零解压、零全文件读盘）。 */
export function readTraceChunkGz(
  filePath: string,
  header: StoredTraceHeader,
  dataStart: number,
  chunkIndex: number,
): Buffer | null {
  const loc = header.chunkOffsets[chunkIndex]
  if (!loc || loc.length <= 0) return null
  let fd: number | null = null
  try {
    fd = fs.openSync(filePath, 'r')
    const buf = Buffer.allocUnsafe(loc.length)
    const read = fs.readSync(fd, buf, 0, loc.length, dataStart + loc.offset)
    return read === loc.length ? buf : null
  } catch {
    return null
  } finally {
    if (fd !== null) {
      try { fs.closeSync(fd) } catch { /* ignore */ }
    }
  }
}

/** 分片内逻辑时钟对应的最后一帧（闭区间）；用于把跨截止点的分片截成已播出前缀。 */
export function traceFrameAtClock(chunk: TraceChunkMeta, clock: number): number {
  if (clock <= chunk.startTime) return chunk.startFrame
  if (clock >= chunk.endTime) return chunk.endFrame
  const span = chunk.endTime - chunk.startTime
  if (!(span > 0)) return chunk.startFrame
  const frames = chunk.endFrame - chunk.startFrame + 1
  // 截断分片时保守地少给一帧：编码分片的采样时间并非严格线性，宁可慢 0.1 秒也不越过播出时刻。
  const frame = chunk.startFrame + Math.floor(((clock - chunk.startTime) / span) * frames) - 1
  return Math.max(chunk.startFrame, Math.min(chunk.endFrame, frame))
}

/** 把已压缩分片按帧号截断为前缀；解码后再编码，保留原文件格式，供越过播出边界的当前分片使用。 */
export function truncateTraceChunkGz(
  gz: Buffer,
  header: StoredTraceHeader,
  chunk: TraceChunkMeta,
  cutFrame: number,
): Buffer {
  if (cutFrame >= chunk.endFrame) return gz
  const decoded = decodeTraceChunk(zlib.gunzipSync(gz), header.posScale)
  const keep = Math.max(1, Math.min(decoded.count, cutFrame - chunk.startFrame + 1))
  if (keep >= decoded.count) return gz
  const scale = header.posScale
  const angScale = (Math.PI * 2) / 64
  const frames: RawTraceFrame[] = []
  for (let i = 0; i < keep; i++) {
    const px = new Int16Array(TRACE_MAX_SLOTS)
    const py = new Int16Array(TRACE_MAX_SLOTS)
    const ang = new Uint8Array(TRACE_MAX_SLOTS)
    const stam = new Uint8Array(TRACE_MAX_SLOTS)
    for (let slot = 0; slot < TRACE_MAX_SLOTS; slot++) {
      const offset = i * TRACE_MAX_SLOTS + slot
      px[slot] = Math.round(decoded.px[offset] * scale)
      py[slot] = Math.round(decoded.py[offset] * scale)
      const quantized = Math.round((decoded.ang[offset] + Math.PI) / angScale)
      ang[slot] = ((quantized % 64) + 64) % 64
      stam[slot] = Math.max(0, Math.min(255, Math.round(decoded.stam[offset] * 100)))
    }
    frames.push({
      time100: Math.round(decoded.times[i] * 100),
      flags: decoded.flags[i],
      owner: decoded.owner[i] + 1,
      bx: Math.round(decoded.ballX[i] * scale),
      by: Math.round(decoded.ballY[i] * scale),
      bz: Math.round(decoded.ballZ[i] * scale),
      px,
      py,
      ang,
      stam,
    })
  }
  return zlib.gzipSync(encodeTraceChunk(frames), { level: 6 })
}

/**
 * 按当前允许观看的逻辑时钟裁剪轨迹窗口元数据（直播防剧透；赛后 full=true 返回全量）。
 *
 * `allowedClock` 是旧调用的分片窗口上限；观战路径会同时传 `visibleClock` 和实际解码出的
 * `visibleFrame`，不再向观众预缓冲未来帧。比分检查点、进球、解说、换人和点球结果都只到
 * 服务端当前播出时刻。
 */
export function sliceTraceWindowMeta(
  header: StoredTraceHeader,
  allowedClock: number,
  full: boolean,
  recomputing: boolean,
  /** 事件公开时钟；缺省等于 allowedClock 对应的窗口（兼容旧调用）。 */
  visibleClock?: number,
  /** 服务端从实际分片解码出的最后可公开帧；提供时与二进制帧严格对齐。 */
  visibleFrame?: number,
  /** 该帧的真实采样时间。 */
  visibleFrameTime?: number,
): TraceWindowMeta {
  const { chunkOffsets: _offsets, ...baseHeader } = header
  const normalizedRoster = normalizeTraceRosterNumbers(header.roster)
  const totalChunks = header.chunks.length
  if (full || totalChunks === 0) {
    return {
      ...baseHeader,
      roster: normalizedRoster,
      allowedFrame: Math.max(0, header.frameCount - 1),
      allowedClock: header.chunks.at(-1)?.endTime ?? header.durationSeconds,
      totalChunks,
      complete: true,
      recomputing,
    }
  }

  // 观战路径以 visibleClock 同时封住事件和二进制帧；旧调用方不传时保留原窗口语义。
  const chunkCeiling = visibleClock ?? allowedClock
  const revealedChunks = header.chunks.filter((chunk, index) => index === 0 || chunk.startTime <= chunkCeiling)
  const lastChunk = revealedChunks[revealedChunks.length - 1] ?? header.chunks[0]
  let chunks = revealedChunks
  let allowedFrame = lastChunk ? lastChunk.endFrame : 0
  let allowedClockOut = lastChunk ? lastChunk.endTime : 0
  if (lastChunk && lastChunk.endFrame > 0 && (visibleClock !== undefined || visibleFrame !== undefined)) {
    const exactCut = visibleFrame !== undefined
    const cutFrame = exactCut
      ? Math.max(lastChunk.startFrame, Math.min(lastChunk.endFrame, visibleFrame!))
      : traceFrameAtClock(lastChunk, visibleClock!)
    if (cutFrame < lastChunk.endFrame || exactCut) {
      allowedFrame = cutFrame
      allowedClockOut = visibleClock !== undefined
        ? Math.min(visibleClock, visibleFrameTime ?? lastChunk.endTime)
        : (visibleFrameTime ?? Math.min(allowedClock, lastChunk.endTime))
      chunks = [...revealedChunks.slice(0, -1), { ...lastChunk, endFrame: cutFrame, endTime: allowedClockOut }]
    }
  }
  // 检查点按自己的 clock 裁剪，避免跨截止分片的未来比分层被客户端看到。
  const checkpoints = header.checkpoints.filter((cp) =>
    cp.frame <= allowedFrame && (visibleClock === undefined || cp.clock <= visibleClock),
  )
  const eventFrame = visibleClock === undefined
    ? allowedFrame
    : Math.min(allowedFrame, checkpoints.at(-1)?.frame ?? 0)
  // 名单只包含已公开首发和已发生的换人；未上场的替补名字不随轨迹头部下发。
  const roster = visibleClock === undefined
    ? normalizedRoster
    : (() => {
        const appeared = new Set<number>()
        for (const change of header.lineupChanges) {
          if (change.frame > eventFrame) break
          for (const pid of change.slots) if (pid >= 0) appeared.add(pid)
        }
        return normalizedRoster.filter((player) => appeared.has(player.pid))
      })()
  const fullLastFrame = Math.max(0, header.frameCount - 1)
  const reachedEnd = allowedFrame >= fullLastFrame && (visibleClock === undefined || visibleClock >= (lastChunk?.endTime ?? 0) - 1e-6)
  const complete = revealedChunks.length >= totalChunks && reachedEnd && (visibleClock === undefined || checkpoints.at(-1)?.finished === true)
  const lastCp = checkpoints[checkpoints.length - 1]
  const maxLogCount = lastCp?.logCount ?? 0
  const maxCommentaryCount = lastCp?.commentaryCount ?? 0
  const maxHomeShouts = lastCp?.shoutCounts[0] ?? 0
  const maxAwayShouts = lastCp?.shoutCounts[1] ?? 0
  let maxTacticsIdx = -1
  for (const cp of checkpoints) {
    for (const team of cp.teams) {
      if (team.tacticsIdx !== undefined && team.tacticsIdx > maxTacticsIdx) maxTacticsIdx = team.tacticsIdx
    }
  }
  const tacticsPool = header.tacticsPool
    ? header.tacticsPool.slice(0, maxTacticsIdx + 1)
    : undefined

  return {
    ...baseHeader,
    roster,
    ...(tacticsPool ? { tacticsPool } : {}),
    chunks,
    checkpoints,
    log: header.log.slice(0, maxLogCount),
    commentary: header.commentary.slice(0, maxCommentaryCount),
    shoutHistory: [
      header.shoutHistory[0].slice(0, maxHomeShouts),
      header.shoutHistory[1].slice(0, maxAwayShouts),
    ],
    fx: header.fx.filter((item) => item.frame <= eventFrame),
    restarts: header.restarts.filter((item) => item.frame <= eventFrame),
    lineupChanges: header.lineupChanges.filter((item) => item.frame <= eventFrame),
    allowedFrame,
    allowedClock: allowedClockOut,
    ...(visibleClock !== undefined && !complete ? { frameCount: allowedFrame + 1 } : {}),
    totalChunks: visibleClock === undefined || complete ? totalChunks : revealedChunks.length,
    complete,
    recomputing,
  }
}
