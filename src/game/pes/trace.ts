/**
 * 服务端权威 2D 直播轨迹录制与解码（纯 TypeScript，前后端共用，无 Node 专属依赖）。
 *
 * 服务端在后台子进程运行 PesEngine 时，以 10 Hz（每 6 个物理步）采样球与 22 个场上槽位的位置/朝向/体力，
 * 连同稀疏的换人/红牌、死球、视觉涟漪、解说/事件和 UI 检查点一起打包成分块轨迹：
 * - 单场 10 分钟直播压缩后约 250 KB（每 20 秒一块仅 ~7.5 KB），服务端主进程零额外算力与内存压力；
 * - 浏览器只做 60fps 插值绘制与权威检查点读取，不再自行模拟物理，彻底杜绝跨浏览器/喊话/版本导致的比分分叉。
 */
import type {
  CommentaryEntry,
  DetailedPosition,
  FormationId,
  MatchLogEntry,
  MatchMentality,
  MatchShoutRecord,
  MatchTeamStats,
  PlayerMatchStats,
  PlayerShoutState,
  Position,
  RoleId,
  Tactics,
} from '../types.ts'
import type { MatchPlayerState, MatchSide, MatchState, MatchTeamState, ShootoutState } from '../match/types.ts'
import type { PesEngine } from './engine.ts'
import type { PesEvent, PesPhase, PitchSpec, RestartType } from './spec.ts'
import type { TacticalInstructionsV2 } from './tactics.ts'
import { ensureUniqueMatchNumbers, normalizeTraceRosterNumbers } from '../shirt-numbers.ts'

export const TRACE_FORMAT_VERSION = 1
/** 每 6 个 60Hz 物理步采一帧 = 10 Hz 模拟时间（10 分钟现实直播约 15 帧/现实秒，前端插值到 60 FPS）。 */
export const TRACE_STRIDE = 6
export const TRACE_HZ = 10
/** 坐标定点倍率：20 = 5 cm 精度（105m 球场在 1050px 画布上精度约 0.5 像素）。 */
export const TRACE_POS_SCALE = 20
/** 每块 300 帧 ≈ 30 模拟秒 ≈ 20 现实秒。 */
export const TRACE_CHUNK_FRAMES = 300
export const TRACE_MAX_SLOTS = 22

export type TracePitchSpec = Pick<PitchSpec, 'L' | 'W' | 'HL' | 'HW' | 'CIRCLE' | 'PEN_D' | 'PEN_W' | 'GOAL_HALF'>

export type TraceRosterPlayer = {
  pid: number
  ti: 0 | 1
  slot: number
  role: string
  num: number
  name: string
  ref: string
}

export type TraceLineupChange = {
  frame: number
  /** 长度固定 22：0..10 为主队槽位，11..21 为客队槽位；-1 表示红牌罚下空缺。 */
  slots: number[]
}

export type TraceRestartEvent = {
  frame: number
  phase: PesPhase
  type?: RestartType
  x?: number
  y?: number
}

export type TraceFxKind = 'shot' | 'block' | 'save' | 'tackle' | 'foul' | 'pass'

export type TraceFxEvent = {
  frame: number
  t: number
  kind: TraceFxKind
  x: number
  y: number
}

/** 紧凑球员实时统计元组：与 livePlayerRating / 进球标记所需字段逐项对齐，替代整份 30 字段 PlayerMatchStats。 */
export type TracePlayerStatsTuple = [
  goals: number,
  assists: number,
  shots: number,
  shotsOnTarget: number,
  passes: number,
  passesCompleted: number,
  tackles: number,
  tackleAttempts: number,
  interceptions: number,
  saves: number,
  onMinute: number,
]

export type TracePlayerUi = {
  id: string
  /** 角色、槽位、位置只在相对开球快照变化时记录。 */
  role?: RoleId
  slotId?: string
  stamina: number
  yellowCards?: number
  sentOff?: boolean
  cameOff?: boolean
  injured?: boolean
  shoutState?: PlayerShoutState
  /** 紧凑统计元组（全零时省略）；保留可选 stats 以兼容旧格式测试数据。 */
  s?: TracePlayerStatsTuple
  sourceId?: string
  name?: string
  number?: number
  position?: Position
  detailedPosition?: DetailedPosition
  maxStamina?: number
  stats?: PlayerMatchStats
}

type TracePlayerOrigin = Pick<MatchPlayerState, 'role' | 'slotId' | 'position' | 'detailedPosition'>

export type TraceTacticsPreset = {
  tactics: Tactics
  instructions?: TacticalInstructionsV2
}

export type TraceTeamUi = {
  subsUsed: number
  formationId: FormationId
  mentality?: MatchMentality
  /** 指向 TraceHeader.tacticsPool 的索引，整场去重避免每个检查点重复写入战术与指令对象。 */
  tacticsIdx?: number
  tactics?: Tactics
  instructions?: TacticalInstructionsV2
  activeRuleName?: string
  activePlanPhase?: string
  shoutsUsed?: number
  shoutCooldownUntil?: number
  players: TracePlayerUi[]
  /** 只需记录已离场或有状态变化的替补，其他替补沿用开球阵容。 */
  offPitch?: TracePlayerUi[]
}

export type TraceCheckpoint = {
  frame: number
  clock: number
  half: 1 | 2
  extraTimePlayed?: true
  finished: boolean
  step: number
  score: { home: number; away: number }
  shootout: ShootoutState | null
  stats: { home: MatchTeamStats; away: MatchTeamStats }
  logCount: number
  commentaryCount: number
  shoutCounts: [number, number]
  teams: [TraceTeamUi, TraceTeamUi]
}

export type TraceChunkMeta = {
  index: number
  startFrame: number
  endFrame: number
  startTime: number
  endTime: number
}

export type TraceHeader = {
  version: typeof TRACE_FORMAT_VERSION
  rev: string
  durationSeconds: number
  hz: number
  stride: number
  posScale: number
  chunkFrames: number
  frameCount: number
  pitch: TracePitchSpec
  roster: TraceRosterPlayer[]
  tacticsPool?: TraceTacticsPreset[]
  lineupChanges: TraceLineupChange[]
  restarts: TraceRestartEvent[]
  fx: TraceFxEvent[]
  log: MatchLogEntry[]
  commentary: CommentaryEntry[]
  shoutHistory: [MatchShoutRecord[], MatchShoutRecord[]]
  checkpoints: TraceCheckpoint[]
  chunks: TraceChunkMeta[]
}

export type TraceWindowMeta = TraceHeader & {
  allowedFrame: number
  allowedClock: number
  totalChunks: number
  complete: boolean
  recomputing: boolean
}

export type RawTraceFrame = {
  /** 0.01 秒定点比赛时钟 */
  time100: number
  /** bit0-1: half(1|2), bit2: flip(dir<0), bit3: ballFrozen, bit4: shotFlying */
  flags: number
  /** 0 表示无人持球 (-1)，1..255 表示 pid + 1 */
  owner: number
  bx: number
  by: number
  bz: number
  px: Int16Array
  py: Int16Array
  ang: Uint8Array
  stam: Uint8Array
}

export type DecodedTraceChunk = {
  count: number
  times: Float32Array
  flags: Uint8Array
  owner: Int16Array
  ballX: Float32Array
  ballY: Float32Array
  ballZ: Float32Array
  /** 长度 count * 22，按 frame * 22 + slot 排列（单位：米 / 弧度 / 0..1 体力） */
  px: Float32Array
  py: Float32Array
  ang: Float32Array
  stam: Float32Array
}

export type InterpolatedTracePlayer = {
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
}

export type InterpolatedTraceFrame = {
  frame: number
  time: number
  half: 1 | 2
  flip: boolean
  phase: PesPhase
  restart: { type: RestartType; x: number; y: number } | null
  ball: { x: number; y: number; z: number; vx: number; vy: number; owner: number; frozen: boolean; shotFlying: boolean }
  players: InterpolatedTracePlayer[]
  slotStamina: Float32Array
}

const round1 = (value: number): number => Math.round(value * 10) / 10
const round2 = (value: number): number => Math.round(value * 100) / 100
const clampInt16 = (value: number): number => (value < -32768 ? -32768 : value > 32767 ? 32767 : value)

/** 将一段连续采样帧编码为平面二阶差分字节流（高压缩比、零浮点漂移）。 */
export function encodeTraceChunk(samples: RawTraceFrame[]): Uint8Array {
  const n = samples.length
  if (n === 0 || n > 65535) throw new Error(`无效轨迹块帧数: ${n}`)
  // 头部 6B + timeDelta(n) + flags(n) + owner(n) + ball(3*2n) + 22*(pos 4n + ang n + stam n)
  const totalBytes = 6 + n * (3 + 6 + TRACE_MAX_SLOTS * 6)
  const out = new Uint8Array(totalBytes)
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength)
  view.setUint16(0, n, true)
  view.setUint32(2, samples[0].time100 >>> 0, true)
  let offset = 6

  // 1. time deltas (uint8, 0.01s units)
  let prevTime = samples[0].time100
  for (let i = 0; i < n; i++) {
    const rawDelta = samples[i].time100 - prevTime
    const clamped = rawDelta < 0 ? 0 : rawDelta > 255 ? 255 : rawDelta
    out[offset + i] = clamped
    prevTime += clamped
  }
  offset += n

  // 2. flags & owner
  for (let i = 0; i < n; i++) out[offset + i] = samples[i].flags & 0xff
  offset += n
  for (let i = 0; i < n; i++) out[offset + i] = samples[i].owner & 0xff
  offset += n

  // 3. 平面二阶预测差分（拆分为低字节平面 + 高字节平面，大幅提升 gzip 压缩率）
  const writeSeries = (getter: (frame: RawTraceFrame) => number) => {
    const loStart = offset
    const hiStart = offset + n
    let p1 = 0
    let p2 = 0
    for (let i = 0; i < n; i++) {
      const target = getter(samples[i])
      const pred = i >= 2 ? 2 * p1 - p2 : p1
      const err = clampInt16(target - pred)
      const recon = pred + err
      const u16 = err & 0xffff
      out[loStart + i] = u16 & 0xff
      out[hiStart + i] = (u16 >> 8) & 0xff
      p2 = p1
      p1 = recon
    }
    offset += n * 2
  }

  writeSeries((f) => f.bx)
  writeSeries((f) => f.by)
  writeSeries((f) => f.bz)

  for (let slot = 0; slot < TRACE_MAX_SLOTS; slot++) {
    writeSeries((f) => f.px[slot])
    writeSeries((f) => f.py[slot])
    let prevAng = 0
    for (let i = 0; i < n; i++) {
      const a = samples[i].ang[slot] & 63
      out[offset + i] = (a - prevAng) & 63
      prevAng = a
    }
    offset += n
    let prevStam = 0
    for (let i = 0; i < n; i++) {
      const s = samples[i].stam[slot] & 0xff
      out[offset + i] = (s - prevStam) & 0xff
      prevStam = s
    }
    offset += n
  }

  return out
}

/** 解码单个轨迹块字节流为 TypedArray，便于前端零分配 60fps 渲染。 */
export function decodeTraceChunk(bytes: Uint8Array, posScale = TRACE_POS_SCALE): DecodedTraceChunk {
  if (bytes.byteLength < 6) throw new Error('轨迹块数据过短')
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const n = view.getUint16(0, true)
  const t0 = view.getUint32(2, true)
  const expected = 6 + n * (3 + 6 + TRACE_MAX_SLOTS * 6)
  if (bytes.byteLength < expected) throw new Error(`轨迹块长度不匹配: ${bytes.byteLength} < ${expected}`)

  const invScale = 1 / posScale
  const times = new Float32Array(n)
  const flags = new Uint8Array(n)
  const owner = new Int16Array(n)
  const ballX = new Float32Array(n)
  const ballY = new Float32Array(n)
  const ballZ = new Float32Array(n)
  const px = new Float32Array(n * TRACE_MAX_SLOTS)
  const py = new Float32Array(n * TRACE_MAX_SLOTS)
  const ang = new Float32Array(n * TRACE_MAX_SLOTS)
  const stam = new Float32Array(n * TRACE_MAX_SLOTS)

  let offset = 6
  let curTime = t0
  for (let i = 0; i < n; i++) {
    curTime += bytes[offset + i]
    times[i] = curTime / 100
  }
  offset += n

  for (let i = 0; i < n; i++) flags[i] = bytes[offset + i]
  offset += n
  for (let i = 0; i < n; i++) owner[i] = bytes[offset + i] - 1
  offset += n

  const readSeries = (dest: Float32Array, stride: number, destOffset: number) => {
    const loStart = offset
    const hiStart = offset + n
    let p1 = 0
    let p2 = 0
    for (let i = 0; i < n; i++) {
      const u16 = bytes[loStart + i] | (bytes[hiStart + i] << 8)
      const err = u16 >= 0x8000 ? u16 - 0x10000 : u16
      const pred = i >= 2 ? 2 * p1 - p2 : p1
      const val = pred + err
      dest[i * stride + destOffset] = val * invScale
      p2 = p1
      p1 = val
    }
    offset += n * 2
  }

  readSeries(ballX, 1, 0)
  readSeries(ballY, 1, 0)
  readSeries(ballZ, 1, 0)

  const angScale = (Math.PI * 2) / 64
  for (let slot = 0; slot < TRACE_MAX_SLOTS; slot++) {
    readSeries(px, TRACE_MAX_SLOTS, slot)
    readSeries(py, TRACE_MAX_SLOTS, slot)
    let curAng = 0
    for (let i = 0; i < n; i++) {
      curAng = (curAng + bytes[offset + i]) & 63
      ang[i * TRACE_MAX_SLOTS + slot] = curAng * angScale - Math.PI
    }
    offset += n
    let curStam = 0
    for (let i = 0; i < n; i++) {
      curStam = (curStam + bytes[offset + i]) & 0xff
      stam[i * TRACE_MAX_SLOTS + slot] = Math.min(1, curStam / 100)
    }
    offset += n
  }

  return { count: n, times, flags, owner, ballX, ballY, ballZ, px, py, ang, stam }
}

function compactTeamStats(stats: MatchTeamStats): MatchTeamStats {
  return {
    ...stats,
    possession: round2(stats.possession),
    xg: round2(stats.xg),
    distance: round2(stats.distance),
  }
}

function captureTeamUi(
  team: MatchTeamState,
  originById: ReadonlyMap<string, TracePlayerOrigin>,
  internTactics: (team: MatchTeamState) => number,
): TraceTeamUi {
  const seen = new Set<string>()
  const players: TracePlayerUi[] = []
  const offPitch: TracePlayerUi[] = []
  for (const player of [...team.players, ...team.bench]) {
    if (seen.has(player.id)) continue
    seen.add(player.id)
    if (!player.onPitch && !player.cameOff && !player.injured) continue
    const origin = originById.get(player.id)
    const st = player.stats
    const statsTuple: TracePlayerStatsTuple = [
      st.goals,
      st.assists ?? 0,
      st.shots,
      st.shotsOnTarget ?? 0,
      st.passes,
      st.passesCompleted,
      st.tackles,
      st.tackleAttempts ?? st.tackles,
      st.interceptions,
      st.saves ?? 0,
      st.onMinute ?? 0,
    ]
    const hasStats = statsTuple.some((v) => v !== 0)
    const roster = player.onPitch ? players : offPitch
    roster.push({
      id: player.id,
      ...(origin?.role !== player.role ? { role: player.role } : {}),
      ...(origin?.slotId !== player.slotId ? { slotId: player.slotId } : {}),
      ...(origin?.position !== player.position ? { position: player.position } : {}),
      ...(origin?.detailedPosition !== player.detailedPosition ? { detailedPosition: player.detailedPosition } : {}),
      stamina: Math.round(player.stamina),
      ...(player.yellowCards > 0 ? { yellowCards: player.yellowCards } : {}),
      ...(player.sentOff ? { sentOff: true } : {}),
      ...(player.cameOff ? { cameOff: true } : {}),
      ...(player.injured ? { injured: true } : {}),
      ...(player.shoutState ? { shoutState: { ...player.shoutState } } : {}),
      ...(hasStats ? { s: statsTuple } : {}),
    })
  }
  return {
    subsUsed: team.subsUsed,
    formationId: team.formationId,
    ...(team.mentality ? { mentality: team.mentality } : {}),
    tacticsIdx: internTactics(team),
    ...(team.activeRuleName ? { activeRuleName: team.activeRuleName } : {}),
    ...(team.activePlanPhase ? { activePlanPhase: team.activePlanPhase } : {}),
    ...(team.shoutsUsed !== undefined && team.shoutsUsed > 0 ? { shoutsUsed: team.shoutsUsed } : {}),
    ...(team.shoutCooldownUntil !== undefined && team.shoutCooldownUntil > 0 ? { shoutCooldownUntil: team.shoutCooldownUntil } : {}),
    players,
    offPitch,
  }
}

function captureCheckpoint(
  engine: PesEngine,
  frame: number,
  originById: ReadonlyMap<string, TracePlayerOrigin>,
  internTactics: (team: MatchTeamState) => number,
): TraceCheckpoint {
  const g = engine.state
  return {
    frame,
    clock: g.clock,
    half: g.half,
    ...(g.extraTimePlayed ? { extraTimePlayed: true as const } : {}),
    finished: g.finished,
    step: g.step,
    score: { home: g.score.home, away: g.score.away },
    shootout: g.shootout ? { ...g.shootout } : null,
    stats: {
      home: compactTeamStats(g.stats.home),
      away: compactTeamStats(g.stats.away),
    },
    logCount: g.log.length,
    commentaryCount: g.commentary?.length ?? 0,
    shoutCounts: [g.teams[0].shoutHistory?.length ?? 0, g.teams[1].shoutHistory?.length ?? 0],
    teams: [
      captureTeamUi(g.teams[0], originById, internTactics),
      captureTeamUi(g.teams[1], originById, internTactics),
    ],
  }
}

function extractFxFromEvent(engine: PesEngine, ev: PesEvent, frame: number): TraceFxEvent | null {
  const m = engine.game.match
  const a0 = ev.actors[0] !== undefined ? m.players[ev.actors[0]] : undefined
  const a1 = ev.actors[1] !== undefined ? m.players[ev.actors[1]] : undefined
  if (ev.type === 'shot') {
    const isBlock = ev.meta?.result === 'block'
    const blk = isBlock && typeof ev.meta?.blocker === 'number' ? m.players[ev.meta.blocker] : undefined
    const pt = blk?.pos ?? a0?.pos ?? m.ball
    return { frame, t: round2(ev.t), kind: isBlock ? 'block' : 'shot', x: round1(pt.x), y: round1(pt.y) }
  }
  if (ev.type === 'save') {
    const pt = a0?.pos ?? m.ball
    return { frame, t: round2(ev.t), kind: 'save', x: round1(pt.x), y: round1(pt.y) }
  }
  if (ev.type === 'tackle') {
    const x = a0 && a1 ? (a0.pos.x + a1.pos.x) / 2 : (a0?.pos.x ?? m.ball.x)
    const y = a0 && a1 ? (a0.pos.y + a1.pos.y) / 2 : (a0?.pos.y ?? m.ball.y)
    return { frame, t: round2(ev.t), kind: 'tackle', x: round1(x), y: round1(y) }
  }
  if (ev.type === 'foul') {
    const x = typeof ev.meta?.x === 'number' ? ev.meta.x : (a1?.pos.x ?? a0?.pos.x ?? m.ball.x)
    const y = typeof ev.meta?.y === 'number' ? ev.meta.y : (a1?.pos.y ?? a0?.pos.y ?? m.ball.y)
    return { frame, t: round2(ev.t), kind: 'foul', x: round1(x), y: round1(y) }
  }
  if (ev.type === 'pass' && a0) {
    return { frame, t: round2(ev.t), kind: 'pass', x: round1(a0.pos.x), y: round1(a0.pos.y) }
  }
  return null
}

/**
 * 跑完一场 PesEngine 比赛并同步录制权威轨迹。
 * 只读引擎状态、绝不干预任何物理/随机数，产出与 `engine.simulate()` 逐比特一致。
 */
export function recordPesTrace(
  engine: PesEngine,
  rev: string,
): { state: MatchState; header: TraceHeader; rawChunks: Uint8Array[] } {
  const m = engine.game.match
  const rosterMap = new Map<number, TraceRosterPlayer>()
  const tacticsPool: TraceTacticsPreset[] = []
  const tacticsPoolIndex = new Map<string, number>()
  const internTactics = (team: MatchTeamState): number => {
    const key = JSON.stringify([team.tactics, team.instructions ?? null])
    const existing = tacticsPoolIndex.get(key)
    if (existing !== undefined) return existing
    const idx = tacticsPool.length
    tacticsPool.push({
      tactics: { ...team.tactics },
      ...(team.instructions ? { instructions: structuredClone(team.instructions) } : {}),
    })
    tacticsPoolIndex.set(key, idx)
    return idx
  }
  const initialPlayerOrigin = new Map<string, TracePlayerOrigin>()
  for (const team of engine.state.teams) {
    for (const p of [...team.players, ...team.bench]) {
      if (!initialPlayerOrigin.has(p.id)) {
        initialPlayerOrigin.set(p.id, { role: p.role, slotId: p.slotId, position: p.position, detailedPosition: p.detailedPosition })
      }
    }
  }
  const lineupChanges: TraceLineupChange[] = []
  const restarts: TraceRestartEvent[] = []
  const fx: TraceFxEvent[] = []
  const checkpoints: TraceCheckpoint[] = []
  const rawChunks: Uint8Array[] = []
  const chunkMetas: TraceChunkMeta[] = []
  let chunkSamples: RawTraceFrame[] = []
  let chunkStartFrame = 0

  const lastPx = new Int16Array(TRACE_MAX_SLOTS)
  const lastPy = new Int16Array(TRACE_MAX_SLOTS)
  const lastAng = new Uint8Array(TRACE_MAX_SLOTS)
  const lastStam = new Uint8Array(TRACE_MAX_SLOTS)
  let prevSlots: number[] | null = null
  let prevRestartSig = ''
  let eventSeen = m.events.length
  let lastCheckpointClock = -999
  let lastCheckpointSig = ''
  let frameIndex = 0

  const flushChunk = () => {
    if (chunkSamples.length === 0) return
    const index = rawChunks.length
    rawChunks.push(encodeTraceChunk(chunkSamples))
    chunkMetas.push({
      index,
      startFrame: chunkStartFrame,
      endFrame: chunkStartFrame + chunkSamples.length - 1,
      startTime: chunkSamples[0].time100 / 100,
      endTime: chunkSamples[chunkSamples.length - 1].time100 / 100,
    })
    chunkStartFrame += chunkSamples.length
    chunkSamples = []
  }

  const sampleFrame = (forceCheckpoint: boolean) => {
    const f = frameIndex++
    const slots = new Array<number>(TRACE_MAX_SLOTS).fill(-1)
    const px = new Int16Array(TRACE_MAX_SLOTS)
    const py = new Int16Array(TRACE_MAX_SLOTS)
    const ang = new Uint8Array(TRACE_MAX_SLOTS)
    const stam = new Uint8Array(TRACE_MAX_SLOTS)
    px.set(lastPx)
    py.set(lastPy)
    ang.set(lastAng)
    stam.set(lastStam)

    for (let ti = 0; ti < 2; ti++) {
      for (const p of m.teams[ti].players) {
        const slotIdx = ti * 11 + p.slot
        if (slotIdx < 0 || slotIdx >= TRACE_MAX_SLOTS) continue
        slots[slotIdx] = p.pid
        if (!rosterMap.has(p.pid)) {
          rosterMap.set(p.pid, {
            pid: p.pid,
            ti: ti as 0 | 1,
            slot: p.slot,
            role: p.role,
            num: Number.isFinite(p.num) && p.num >= 0 ? p.num : p.slot + 1,
            name: p.name,
            ref: p.ref,
          })
        }
        px[slotIdx] = clampInt16(Math.round(p.pos.x * TRACE_POS_SCALE))
        py[slotIdx] = clampInt16(Math.round(p.pos.y * TRACE_POS_SCALE))
        ang[slotIdx] = Math.round(((Math.atan2(p.facing.y, p.facing.x) + Math.PI) / (2 * Math.PI)) * 64) & 63
        stam[slotIdx] = Math.max(0, Math.min(100, Math.round(p.stamina * 100)))
      }
    }
    lastPx.set(px)
    lastPy.set(py)
    lastAng.set(ang)
    lastStam.set(stam)

    if (!prevSlots || slots.some((pid, i) => pid !== prevSlots![i])) {
      lineupChanges.push({ frame: f, slots })
      prevSlots = slots
    }

    const restartSig = (m.phase === 'restart' || m.phase === 'kickoff') && m.restart
      ? `${m.phase}:${m.restart.type}:${round1(m.restart.x)}:${round1(m.restart.y)}`
      : m.phase
    if (restartSig !== prevRestartSig) {
      restarts.push(
        (m.phase === 'restart' || m.phase === 'kickoff') && m.restart
          ? { frame: f, phase: m.phase, type: m.restart.type, x: round1(m.restart.x), y: round1(m.restart.y) }
          : { frame: f, phase: m.phase },
      )
      prevRestartSig = restartSig
    }

    for (; eventSeen < m.events.length; eventSeen++) {
      const fxItem = extractFxFromEvent(engine, m.events[eventSeen], f)
      if (fxItem) fx.push(fxItem)
    }

    const flags = (m.half & 3)
      | ((m.teams[0].dir < 0 ? 1 : 0) << 2)
      | ((m.ball.frozen ? 1 : 0) << 3)
      | ((m.ball.meta?.type === 'shot' && !m.ball.frozen && m.ball.owner < 0 ? 1 : 0) << 4)
    const owner = m.ball.owner >= 0 && m.ball.owner < 254 ? m.ball.owner + 1 : 0

    chunkSamples.push({
      time100: Math.max(0, Math.round(m.time * 100)),
      flags,
      owner,
      bx: clampInt16(Math.round(m.ball.x * TRACE_POS_SCALE)),
      by: clampInt16(Math.round(m.ball.y * TRACE_POS_SCALE)),
      bz: clampInt16(Math.round(m.ball.z * TRACE_POS_SCALE)),
      px,
      py,
      ang,
      stam,
    })

    const g = engine.state
    const cpSig = [
      g.score.home,
      g.score.away,
      g.half,
      g.finished ? 1 : 0,
      g.log.length,
      g.commentary?.length ?? 0,
      g.teams[0].subsUsed,
      g.teams[1].subsUsed,
      g.teams[0].shoutsUsed ?? 0,
      g.teams[1].shoutsUsed ?? 0,
      g.teams[0].formationId,
      g.teams[1].formationId,
      g.teams[0].mentality ?? '',
      g.teams[1].mentality ?? '',
      g.teams[0].activeRuleName ?? '',
      g.teams[1].activeRuleName ?? '',
      g.teams[0].activePlanPhase ?? '',
      g.teams[1].activePlanPhase ?? '',
      g.shootout ? `${g.shootout.home}:${g.shootout.away}:${g.shootout.attemptsHome}:${g.shootout.attemptsAway}:${g.shootout.current}` : '',
    ].join('|')
    if (forceCheckpoint || cpSig !== lastCheckpointSig || g.clock - lastCheckpointClock >= 12) {
      checkpoints.push(captureCheckpoint(engine, f, initialPlayerOrigin, internTactics))
      lastCheckpointClock = g.clock
      lastCheckpointSig = cpSig
    }

    if (chunkSamples.length >= TRACE_CHUNK_FRAMES) flushChunk()
  }

  sampleFrame(true)
  let tick = 0
  while (!engine.game.finished) {
    engine.game.step()
    tick++
    if (tick % TRACE_STRIDE === 0 || engine.game.finished) {
      sampleFrame(engine.game.finished)
    }
  }
  flushChunk()

  const P = m.spec
  const header: TraceHeader = {
    version: TRACE_FORMAT_VERSION,
    rev,
    durationSeconds: engine.state.durationSeconds,
    hz: TRACE_HZ,
    stride: TRACE_STRIDE,
    posScale: TRACE_POS_SCALE,
    chunkFrames: TRACE_CHUNK_FRAMES,
    frameCount: frameIndex,
    pitch: {
      L: P.L,
      W: P.W,
      HL: P.HL,
      HW: P.HW,
      CIRCLE: P.CIRCLE,
      PEN_D: P.PEN_D,
      PEN_W: P.PEN_W,
      GOAL_HALF: P.GOAL_HALF,
    },
    roster: normalizeTraceRosterNumbers([...rosterMap.values()].sort((a, b) => a.pid - b.pid)),
    tacticsPool,
    lineupChanges,
    restarts,
    fx,
    log: structuredClone(engine.state.log),
    commentary: structuredClone(engine.state.commentary ?? []),
    shoutHistory: [
      structuredClone(engine.state.teams[0].shoutHistory ?? []),
      structuredClone(engine.state.teams[1].shoutHistory ?? []),
    ],
    checkpoints,
    chunks: chunkMetas,
  }

  return { state: engine.state, header, rawChunks }
}

/** 二分查找 frame 不超过 target 的最后一条记录。 */
function findLastAtOrBefore<T extends { frame: number }>(items: T[], frame: number): T | null {
  if (items.length === 0) return null
  let lo = 0
  let hi = items.length - 1
  let ans = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (items[mid].frame <= frame) {
      ans = mid
      lo = mid + 1
    } else {
      hi = mid - 1
    }
  }
  return ans >= 0 ? items[ans] : items[0]
}

export function findCheckpointForFrame<T extends { frame: number }>(checkpoints: T[], frame: number): T | null {
  return findLastAtOrBefore(checkpoints, frame)
}

export function findCheckpointForClock(checkpoints: TraceCheckpoint[], clock: number): TraceCheckpoint | undefined {
  let lo = 0
  let hi = checkpoints.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (checkpoints[mid].clock <= clock) lo = mid + 1
    else hi = mid
  }
  return checkpoints[lo - 1]
}

export function findLineupSlotsForFrame(changes: TraceLineupChange[], frame: number): number[] {
  return findLastAtOrBefore(changes, frame)?.slots ?? []
}

export function findRestartForFrame(restarts: TraceRestartEvent[], frame: number): TraceRestartEvent | null {
  return findLastAtOrBefore(restarts, frame)
}

/** 在已加载块内根据逻辑时钟查找对应的帧号（二分）。 */
export function findFrameForClock(chunks: Map<number, DecodedTraceChunk>, meta: TraceWindowMeta, clock: number): number {
  const maxFrame = Math.min(meta.allowedFrame, Math.max(0, meta.frameCount - 1))
  if (clock <= 0) return 0
  // 先通过 chunkMetas 定位目标块
  let targetMeta = meta.chunks[0]
  for (const item of meta.chunks) {
    if (item.startTime <= clock) targetMeta = item
    if (item.endTime >= clock) {
      targetMeta = item
      break
    }
  }
  if (!targetMeta) return 0
  const decoded = chunks.get(targetMeta.index)
  if (!decoded || decoded.count === 0) {
    return Math.min(maxFrame, targetMeta.startFrame)
  }
  let lo = 0
  let hi = decoded.count - 1
  let ans = 0
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (decoded.times[mid] <= clock + 1e-4) {
      ans = mid
      lo = mid + 1
    } else {
      hi = mid - 1
    }
  }
  return Math.min(maxFrame, targetMeta.startFrame + ans)
}

/** 读取单帧对应的逻辑时钟（秒）；块未加载时返回 null。 */
export function traceFrameTime(chunks: Map<number, DecodedTraceChunk>, meta: TraceWindowMeta, frame: number): number | null {
  if (frame < 0 || frame >= meta.frameCount) return null
  const chunkIndex = Math.floor(frame / meta.chunkFrames)
  const chunk = chunks.get(chunkIndex)
  if (!chunk) return null
  const local = frame - chunkIndex * meta.chunkFrames
  if (local < 0 || local >= chunk.count) return null
  return chunk.times[local]
}

function lerpAngle(a0: number, a1: number, alpha: number): number {
  let diff = a1 - a0
  if (diff > Math.PI) diff -= Math.PI * 2
  else if (diff < -Math.PI) diff += Math.PI * 2
  return a0 + diff * alpha
}

/** 在任意浮点帧游标位置采样平滑插值后的球场画面状态。 */
export function sampleInterpolatedFrame(
  chunks: Map<number, DecodedTraceChunk>,
  meta: TraceWindowMeta,
  rosterByPid: Map<number, TraceRosterPlayer>,
  cursorFrame: number,
): InterpolatedTraceFrame | null {
  const maxFrame = Math.min(meta.allowedFrame, Math.max(0, meta.frameCount - 1))
  const clamped = Math.max(0, Math.min(maxFrame, cursorFrame))
  const f0 = Math.floor(clamped)
  const alphaRaw = clamped - f0
  const c0Idx = Math.floor(f0 / meta.chunkFrames)
  const c0 = chunks.get(c0Idx)
  if (!c0) return null
  const l0 = f0 - c0Idx * meta.chunkFrames
  if (l0 < 0 || l0 >= c0.count) return null

  const f1 = Math.min(maxFrame, f0 + 1)
  const c1Idx = Math.floor(f1 / meta.chunkFrames)
  const c1 = chunks.get(c1Idx)
  const l1 = c1 ? f1 - c1Idx * meta.chunkFrames : -1
  const hasNext = !!c1 && l1 >= 0 && l1 < c1.count && f1 > f0

  const fl0 = c0.flags[l0]
  const flip0 = (fl0 & 4) !== 0
  const half = ((fl0 & 3) === 2 ? 2 : 1) as 1 | 2
  const frozen = (fl0 & 8) !== 0
  const shotFlying = (fl0 & 16) !== 0
  const owner = c0.owner[l0]

  const bx0 = c0.ballX[l0]
  const by0 = c0.ballY[l0]
  const bz0 = c0.ballZ[l0]
  let bx = bx0
  let by = by0
  let bz = bz0
  let bvx = 0
  let bvy = 0
  let alpha = 0

  if (hasNext && c1) {
    const fl1 = c1.flags[l1]
    const flip1 = (fl1 & 4) !== 0
    const dx = c1.ballX[l1] - bx0
    const dy = c1.ballY[l1] - by0
    // 半场换边或瞬移开球重置时跳过插值，避免球和球员横穿球场
    if (flip0 === flip1 && Math.hypot(dx, dy) < 18) {
      alpha = alphaRaw
      bx = bx0 + dx * alpha
      by = by0 + dy * alpha
      bz = bz0 + (c1.ballZ[l1] - bz0) * alpha
      const stepDt = 1 / Math.max(1, meta.hz)
      bvx = dx / stepDt
      bvy = dy / stepDt
    }
  }

  const slots = findLineupSlotsForFrame(meta.lineupChanges, f0)
  const restartEv = findRestartForFrame(meta.restarts, f0)
  const players: InterpolatedTracePlayer[] = []
  const slotStamina = new Float32Array(TRACE_MAX_SLOTS)
  const stepDt = 1 / Math.max(1, meta.hz)

  for (let slot = 0; slot < TRACE_MAX_SLOTS; slot++) {
    const pid = slots[slot] ?? -1
    if (pid < 0) continue
    const info = rosterByPid.get(pid)
    if (!info) continue
    const o0 = l0 * TRACE_MAX_SLOTS + slot
    let x = c0.px[o0]
    let y = c0.py[o0]
    let angle = c0.ang[o0]
    let stamina = c0.stam[o0]
    let vx = 0
    let vy = 0
    if (alpha > 0 && c1) {
      const o1 = l1 * TRACE_MAX_SLOTS + slot
      const dx = c1.px[o1] - x
      const dy = c1.py[o1] - y
      if (Math.hypot(dx, dy) < 12) {
        x += dx * alpha
        y += dy * alpha
        vx = dx / stepDt
        vy = dy / stepDt
        angle = lerpAngle(angle, c1.ang[o1], alpha)
        stamina += (c1.stam[o1] - stamina) * alpha
      }
    }
    slotStamina[slot] = stamina
    players.push({
      pid: info.pid,
      ti: info.ti,
      slot: info.slot,
      role: info.role,
      num: info.num,
      name: info.name,
      ref: info.ref,
      x,
      y,
      vx,
      vy,
      fx: Math.cos(angle),
      fy: Math.sin(angle),
      stamina,
    })
  }

  const time0 = c0.times[l0]
  const time = alpha > 0 && c1 ? time0 + (c1.times[l1] - time0) * alpha : time0

  return {
    frame: f0,
    time,
    half,
    flip: flip0,
    phase: restartEv?.phase ?? 'play',
    restart: (restartEv?.phase === 'restart' || restartEv?.phase === 'kickoff') && restartEv.type
      ? { type: restartEv.type, x: restartEv.x ?? 0, y: restartEv.y ?? 0 }
      : null,
    ball: { x: bx, y: by, z: bz, vx: bvx, vy: bvy, owner, frozen, shotFlying },
    players,
    slotStamina,
  }
}

/**
 * 基于开球基础存档 + 服务端权威检查点构造只读 MatchState 视图，
 * 供比赛页计分板、数据条、场上球员表、场边喊话栏与文字直播直接渲染。
 */
export function buildTraceMatchState(
  baseState: MatchState,
  meta: TraceWindowMeta,
  frame: number,
  liveClock?: number,
  livePlayers?: InterpolatedTracePlayer[],
): MatchState {
  const cp = findCheckpointForFrame(meta.checkpoints, frame)
  if (!cp) return baseState
  const liveStamByRef = new Map<string, number>()
  if (livePlayers) {
    for (const item of livePlayers) liveStamByRef.set(item.ref, item.stamina)
  }

  const normalizedRoster = normalizeTraceRosterNumbers(meta.roster)
  const rosterNumByRef = new Map<string, number>()
  for (const item of normalizedRoster) rosterNumByRef.set(item.ref, item.num)

  const buildTeam = (idx: 0 | 1): MatchTeamState => {
    const baseTeam = baseState.teams[idx]
    const teamCp = cp.teams[idx]
    const preset = teamCp.tacticsIdx !== undefined ? meta.tacticsPool?.[teamCp.tacticsIdx] : undefined
    const baseById = new Map<string, MatchPlayerState>()
    for (const p of [...baseTeam.players, ...baseTeam.bench]) baseById.set(p.id, p)
    const buildPlayer = (up: TracePlayerUi, onPitch: boolean, cameOff: boolean): MatchPlayerState => {
      const origin = baseById.get(up.id)
      const maxStamina = up.maxStamina ?? origin?.maxStamina ?? 100
      const liveFrac = liveStamByRef.get(up.id)
      const stamina = liveFrac !== undefined ? liveFrac * maxStamina : up.stamina
      const baseStats = origin?.stats
      const stats: PlayerMatchStats = up.stats ?? {
        ...(baseStats ?? {
          playerId: up.id,
          sourceId: up.sourceId ?? origin?.sourceId ?? up.id,
          name: up.name ?? origin?.name ?? '',
          position: up.position ?? origin?.position ?? 'CM',
          side: baseTeam.side,
          minutes: 0,
          goals: 0,
          assists: 0,
          shots: 0,
          shotsOnTarget: 0,
          passes: 0,
          passesCompleted: 0,
          tackles: 0,
          tackleAttempts: 0,
          interceptions: 0,
          saves: 0,
          distance: 0,
          yellowCards: 0,
          redCards: 0,
          xg: 0,
          staminaLeft: 0,
          touches: 0,
        }),
        goals: up.s?.[0] ?? 0,
        assists: up.s?.[1] ?? 0,
        shots: up.s?.[2] ?? 0,
        shotsOnTarget: up.s?.[3] ?? 0,
        passes: up.s?.[4] ?? 0,
        passesCompleted: up.s?.[5] ?? 0,
        tackles: up.s?.[6] ?? 0,
        tackleAttempts: up.s?.[7] ?? 0,
        interceptions: up.s?.[8] ?? 0,
        saves: up.s?.[9] ?? 0,
        onMinute: up.s?.[10] ?? baseStats?.onMinute ?? 0,
        yellowCards: up.yellowCards ?? 0,
        redCards: up.sentOff ? 1 : 0,
      }
      return {
        ...(origin ?? {
          attrs: {} as MatchPlayerState['attrs'],
          positions: {} as MatchPlayerState['positions'],
          skills: [],
          traitId: '' as MatchPlayerState['traitId'],
          foot: 'R' as const,
          height: 180,
          x: 50,
          y: 34,
        }),
        id: up.id,
        sourceId: up.sourceId ?? origin?.sourceId ?? up.id,
        name: up.name ?? origin?.name ?? '',
        number: rosterNumByRef.get(up.id) ?? up.number ?? origin?.number ?? 0,
        side: baseTeam.side,
        position: up.position ?? origin?.position ?? 'CM',
        ...((up.detailedPosition ?? origin?.detailedPosition) ? { detailedPosition: up.detailedPosition ?? origin?.detailedPosition } : {}),
        role: up.role ?? origin?.role ?? baseTeam.players[0]?.role ?? ('cm_box' as RoleId),
        slotId: up.slotId ?? origin?.slotId ?? '',
        stamina,
        maxStamina,
        onPitch,
        cameOff,
        yellowCards: up.yellowCards ?? 0,
        sentOff: !!up.sentOff,
        injured: !!up.injured,
        ...(up.shoutState ? { shoutState: up.shoutState } : { shoutState: undefined }),
        stats,
      }
    }
    const players = teamCp.players.map((up) => buildPlayer(up, true, false))
    const onPitchIds = new Set(players.map((player) => player.id))
    const played = new Set(baseTeam.players.filter((player) => player.onPitch).map((player) => player.id))
    const offPitch = new Map(teamCp.offPitch?.map((player) => [player.id, player]))
    if (!teamCp.offPitch) {
      // 旧轨迹只记录场上球员，用已播出的阵容和红牌事件还原离场状态。
      for (const past of meta.checkpoints) {
        if (past.frame >= cp.frame) break
        for (const player of past.teams[idx].players) {
          played.add(player.id)
          if (!onPitchIds.has(player.id)) offPitch.set(player.id, player)
        }
      }
      for (const entry of meta.log.slice(0, cp.logCount)) {
        if (entry.team !== baseTeam.side || entry.card !== 'red' || !entry.playerId) continue
        const player = offPitch.get(entry.playerId) ?? baseById.get(entry.playerId)
        if (player) offPitch.set(entry.playerId, { ...player, sentOff: true })
      }
    }
    const bench = [...baseById.values()].filter((player) => !onPitchIds.has(player.id)).map((player) => {
      const update = offPitch.get(player.id)
      const cameOff = played.has(player.id) || (update?.cameOff ?? false)
      return update ? buildPlayer(update, false, cameOff) : { ...player, onPitch: false, cameOff }
    })
    ensureUniqueMatchNumbers([...players, ...bench])
    const tactics = preset?.tactics ?? teamCp.tactics ?? baseTeam.tactics
    const instructions = preset?.instructions ?? teamCp.instructions ?? baseTeam.instructions
    return {
      ...baseTeam,
      subsUsed: teamCp.subsUsed,
      formationId: teamCp.formationId,
      ...(teamCp.mentality ? { mentality: teamCp.mentality } : {}),
      tactics,
      ...(instructions ? { instructions } : {}),
      activeRuleName: teamCp.activeRuleName,
      activePlanPhase: teamCp.activePlanPhase,
      shoutsUsed: teamCp.shoutsUsed ?? 0,
      shoutCooldownUntil: teamCp.shoutCooldownUntil ?? 0,
      shoutHistory: meta.shoutHistory[idx].slice(0, cp.shoutCounts[idx]),
      players,
      bench,
    }
  }
  const teams: [MatchTeamState, MatchTeamState] = [buildTeam(0), buildTeam(1)]
  const pitchPhase = findRestartForFrame(meta.restarts, frame)?.phase
  const phase = cp.finished ? 'finished'
    : cp.shootout ? 'shootout'
    : pitchPhase === 'kickoff' ? 'kickoff'
    : pitchPhase === 'restart' ? 'setpiece' : 'open'

  return {
    ...baseState,
    step: cp.step,
    clock: liveClock ?? cp.clock,
    durationSeconds: meta.durationSeconds,
    half: cp.half,
    phase,
    ...(cp.extraTimePlayed ? { extraTimePlayed: true as const } : {}),
    score: cp.score,
    shootout: cp.shootout,
    finished: cp.finished,
    teams,
    stats: cp.stats,
    log: meta.log.slice(0, cp.logCount),
    commentary: meta.commentary.slice(0, cp.commentaryCount),
  }
}
