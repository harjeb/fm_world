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
import type { TraceHeader, TraceWindowMeta } from '../src/game/pes/trace.ts'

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

/**
 * 按当前允许观看的逻辑时钟裁剪轨迹窗口元数据（直播防剧透；赛后 full=true 返回全量）。
 */
export function sliceTraceWindowMeta(
  header: StoredTraceHeader,
  allowedClock: number,
  full: boolean,
  recomputing: boolean,
  /** For new knockout broadcasts, buffer video but only expose scores/events as their clock arrives. */
  visibleClock?: number,
): TraceWindowMeta {
  const { chunkOffsets: _offsets, ...baseHeader } = header
  const totalChunks = header.chunks.length
  if (full || totalChunks === 0) {
    return {
      ...baseHeader,
      allowedFrame: Math.max(0, header.frameCount - 1),
      allowedClock: header.chunks.at(-1)?.endTime ?? header.durationSeconds,
      totalChunks,
      complete: true,
      recomputing,
    }
  }

  const revealedChunks = header.chunks.filter((chunk, index) => index === 0 || chunk.startTime <= allowedClock)
  const lastChunk = revealedChunks[revealedChunks.length - 1] ?? header.chunks[0]
  const allowedFrame = lastChunk ? lastChunk.endFrame : 0
  const checkpoints = header.checkpoints.filter((cp) => cp.frame <= allowedFrame && (visibleClock === undefined || cp.clock < header.durationSeconds || cp.clock <= visibleClock))
  const complete = revealedChunks.length >= totalChunks && (visibleClock === undefined || checkpoints.at(-1)?.finished === true)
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
    ...(tacticsPool ? { tacticsPool } : {}),
    chunks: revealedChunks,
    checkpoints,
    log: header.log.slice(0, maxLogCount),
    commentary: header.commentary.slice(0, maxCommentaryCount),
    shoutHistory: [
      header.shoutHistory[0].slice(0, maxHomeShouts),
      header.shoutHistory[1].slice(0, maxAwayShouts),
    ],
    fx: header.fx.filter((item) => item.frame <= allowedFrame),
    restarts: header.restarts.filter((item) => item.frame <= allowedFrame),
    lineupChanges: header.lineupChanges.filter((item) => item.frame <= allowedFrame),
    allowedFrame,
    allowedClock: lastChunk ? lastChunk.endTime : 0,
    ...(visibleClock !== undefined && !complete ? { frameCount: allowedFrame + 1 } : {}),
    totalChunks: visibleClock === undefined || complete ? totalChunks : revealedChunks.length,
    complete,
    recomputing,
  }
}
