/**
 * 2D 球场环境视觉层：场地纹理底色（草皮 / 泥泞 / 积雪 / 沙地）与动态天气动画（飘雪 / 暴雨 / 扬沙 / 大风流线）。
 *
 * - 纯展示层演出，不修改任何比赛物理或判定；
 * - 场地底色与斑块随 `pv.ground` 离屏缓存，仅切换场地或画布尺寸时重绘，零逐帧开销；
 * - 天气粒子采用模块级预生成定长种子表与无状态相位计算，每帧零堆分配、适配实时/观战/2D 回放与缩放；
 * - 遵循 `prefers-reduced-motion`，减弱动态模式下保持静态氛围不闪烁；标准晴天草皮无风时零开销直接跳过。
 */
import {
  isStandardMatchEnvironment,
  matchEnvironmentPhysics,
  type MatchEnvironment,
  type SurfaceId,
  type WeatherId,
} from '../game/match/environment.ts'
import type { PitchSpec } from '../game/pes/spec.ts'
import type { TracePitchSpec } from '../game/pes/trace.ts'

export type PitchSurfacePalette = {
  top: string
  bottom: string
  stripe: string
  line: string
  goalNet: string
  goalLine: string
  goalGlow: string
}

const STANDARD_GRASS_PALETTE: PitchSurfacePalette = {
  top: '#15502f',
  bottom: '#0d3a26',
  stripe: 'rgba(255,255,255,0.032)',
  line: 'rgba(255,255,255,0.66)',
  goalNet: 'rgba(255,255,255,0.2)',
  goalLine: 'rgba(255,255,255,0.95)',
  goalGlow: 'rgba(255,255,255,0.10)',
}

const WET_GRASS_PALETTE: PitchSurfacePalette = {
  top: '#11442a',
  bottom: '#092e1f',
  stripe: 'rgba(200,232,255,0.034)',
  line: 'rgba(240,248,255,0.72)',
  goalNet: 'rgba(215,236,255,0.22)',
  goalLine: 'rgba(245,250,255,0.95)',
  goalGlow: 'rgba(180,224,255,0.11)',
}

const MUD_PALETTE: PitchSurfacePalette = {
  top: '#2e4427',
  bottom: '#1f301b',
  stripe: 'rgba(255,244,224,0.026)',
  line: 'rgba(246,248,244,0.72)',
  goalNet: 'rgba(235,240,235,0.22)',
  goalLine: 'rgba(250,252,248,0.95)',
  goalGlow: 'rgba(220,236,216,0.09)',
}

const SNOW_PALETTE: PitchSurfacePalette = {
  top: '#71899c',
  bottom: '#586f82',
  stripe: 'rgba(236,247,255,0.09)',
  line: 'rgba(255,255,255,0.88)',
  goalNet: 'rgba(240,248,255,0.3)',
  goalLine: 'rgba(255,255,255,0.98)',
  goalGlow: 'rgba(230,245,255,0.16)',
}

const SAND_PALETTE: PitchSurfacePalette = {
  top: '#7d633d',
  bottom: '#5d482a',
  stripe: 'rgba(255,235,192,0.055)',
  line: 'rgba(255,250,238,0.78)',
  goalNet: 'rgba(255,245,222,0.24)',
  goalLine: 'rgba(255,252,244,0.95)',
  goalGlow: 'rgba(255,232,188,0.12)',
}

export function pitchSurfacePalette(surface: SurfaceId = 'grass', weather: WeatherId = 'clear'): PitchSurfacePalette {
  if (surface === 'snow') return SNOW_PALETTE
  if (surface === 'mud') return MUD_PALETTE
  if (surface === 'sand') return SAND_PALETTE
  if (weather === 'rain') return WET_GRASS_PALETTE
  return STANDARD_GRASS_PALETTE
}

/** 积雪球场或降雪天气启用高可视橙色冬季用球，与引擎 `hiVisBall` 一致。 */
export function usesHiVisBall(environment?: MatchEnvironment | null): boolean {
  return Boolean(environment && (environment.surface === 'snow' || environment.weather === 'snow'))
}

/**
 * 将球场物理风向量（+x 北、+y 东）映射为 2D 球场屏幕方向向量（m/s）：
 * - `flip = false`：屏幕 +X 同世界 +x，屏幕 +Y 同世界 +y；
 * - `flip = true`（下半场镜头镜像使主队仍攻向右）：双轴同步取反，与画面内真实吹风方向一致。
 */
export function resolveScreenWindVector(
  environment?: MatchEnvironment | null,
  flip = false,
): { vx: number; vy: number; speed: number } {
  const physics = matchEnvironmentPhysics(environment)
  const sign = flip ? -1 : 1
  const vx = physics.windX * sign
  const vy = physics.windY * sign
  return { vx, vy, speed: Math.hypot(vx, vy) }
}

/** 确定性伪随机表（避免每帧分配对象与 GC）。 */
function makeSeedTable(count: number, seed: number): Float32Array {
  const table = new Float32Array(count)
  let state = seed >>> 0
  for (let i = 0; i < count; i++) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    table[i] = state / 0x1_0000_0000
  }
  return table
}

const SNOW_COUNT = 112
const RAIN_COUNT = 110
const SPLASH_COUNT = 16
const SAND_SPECK_COUNT = 84
const SAND_GUST_COUNT = 22
const WIND_GUST_COUNT = 14
const PATCH_COUNT = 26

const SNOW_SEEDS = makeSeedTable(SNOW_COUNT * 5, 0x510a2d91)
const RAIN_SEEDS = makeSeedTable(RAIN_COUNT * 4, 0x29a7c311)
const SPLASH_SEEDS = makeSeedTable(SPLASH_COUNT * 3, 0x71e4b209)
const SAND_SPECK_SEEDS = makeSeedTable(SAND_SPECK_COUNT * 4, 0x8d52f107)
const SAND_GUST_SEEDS = makeSeedTable(SAND_GUST_COUNT * 4, 0x42c90e53)
const WIND_GUST_SEEDS = makeSeedTable(WIND_GUST_COUNT * 4, 0x63b7a11f)
const SURFACE_PATCH_SEEDS = makeSeedTable(PATCH_COUNT * 5, 0x1f9c4e77)

function wrap01(value: number): number {
  const mod = value % 1
  return mod < 0 ? mod + 1 : mod
}

/** 在离屏 `pv.ground` 上绘制泥泞/积雪/沙地的细节质感（仅重绘底图时执行一次）。 */
export function drawPitchSurfaceOverlay(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  P: TracePitchSpec | PitchSpec,
  s: number,
  centerX: number,
  surface: SurfaceId = 'grass',
  weather: WeatherId = 'clear',
): void {
  if (surface === 'grass' && weather !== 'snow') return
  const X = (x: number) => w / 2 + (x - centerX) * s
  const Y = (y: number) => h / 2 + y * s
  const left = X(-P.HL)
  const top = Y(-P.HW)
  const pitchW = P.L * s
  const pitchH = P.W * s

  ctx.save()
  if (surface === 'snow') {
    // 柔和雪堆与禁区/中圈轻微露草痕，保留真实雪战层次同时不影响球员与白线可读性
    for (let i = 0; i < PATCH_COUNT; i++) {
      const o = i * 5
      const px = left + SURFACE_PATCH_SEEDS[o] * pitchW
      const py = top + SURFACE_PATCH_SEEDS[o + 1] * pitchH
      const rx = (2.6 + SURFACE_PATCH_SEEDS[o + 2] * 5.8) * s
      const ry = (1.6 + SURFACE_PATCH_SEEDS[o + 3] * 3.4) * s
      const rot = SURFACE_PATCH_SEEDS[o + 4] * Math.PI
      ctx.beginPath()
      ctx.ellipse(px, py, rx, ry, rot, 0, Math.PI * 2)
      ctx.fillStyle = i % 3 === 0 ? 'rgba(235, 246, 255, 0.14)' : 'rgba(54, 88, 76, 0.11)'
      ctx.fill()
    }
    // 边线与底线外围轻微积雪压边
    const frost = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.34, w / 2, h / 2, Math.max(w, h) * 0.68)
    frost.addColorStop(0, 'rgba(230, 244, 255, 0)')
    frost.addColorStop(1, 'rgba(220, 240, 255, 0.18)')
    ctx.fillStyle = frost
    ctx.fillRect(0, 0, w, h)
  } else if (surface === 'mud') {
    // 泥泞草地：禁区门前与中路高频踩踏泥斑 + 微弱湿润反光
    for (let i = 0; i < PATCH_COUNT; i++) {
      const o = i * 5
      const u = i < 8 ? (i < 4 ? 0.06 + SURFACE_PATCH_SEEDS[o] * 0.14 : 0.8 + SURFACE_PATCH_SEEDS[o] * 0.14) : SURFACE_PATCH_SEEDS[o]
      const v = i < 8 ? 0.28 + SURFACE_PATCH_SEEDS[o + 1] * 0.44 : SURFACE_PATCH_SEEDS[o + 1]
      const px = left + u * pitchW
      const py = top + v * pitchH
      const rx = (2.2 + SURFACE_PATCH_SEEDS[o + 2] * 4.8) * s
      const ry = (1.3 + SURFACE_PATCH_SEEDS[o + 3] * 2.8) * s
      const rot = SURFACE_PATCH_SEEDS[o + 4] * Math.PI
      ctx.beginPath()
      ctx.ellipse(px, py, rx, ry, rot, 0, Math.PI * 2)
      ctx.fillStyle = i % 5 === 0 ? 'rgba(135, 178, 210, 0.08)' : 'rgba(78, 54, 34, 0.26)'
      ctx.fill()
    }
  } else if (surface === 'sand') {
    // 松软沙地：风蚀波纹与深浅沙斑
    for (let i = 0; i < PATCH_COUNT; i++) {
      const o = i * 5
      const px = left + SURFACE_PATCH_SEEDS[o] * pitchW
      const py = top + SURFACE_PATCH_SEEDS[o + 1] * pitchH
      const rx = (3.4 + SURFACE_PATCH_SEEDS[o + 2] * 6.5) * s
      const ry = (1.0 + SURFACE_PATCH_SEEDS[o + 3] * 2.2) * s
      const rot = -0.18 + SURFACE_PATCH_SEEDS[o + 4] * 0.36
      ctx.beginPath()
      ctx.ellipse(px, py, rx, ry, rot, 0, Math.PI * 2)
      ctx.fillStyle = i % 2 === 0 ? 'rgba(255, 224, 168, 0.09)' : 'rgba(62, 42, 18, 0.16)'
      ctx.fill()
    }
  } else if (surface === 'grass' && weather === 'snow') {
    // 标准草皮遇飘雪：场边略带薄霜氛围
    for (let i = 0; i < 14; i++) {
      const o = i * 5
      const px = left + SURFACE_PATCH_SEEDS[o] * pitchW
      const py = top + SURFACE_PATCH_SEEDS[o + 1] * pitchH
      const rx = (2.0 + SURFACE_PATCH_SEEDS[o + 2] * 4.2) * s
      const ry = (1.2 + SURFACE_PATCH_SEEDS[o + 3] * 2.4) * s
      ctx.beginPath()
      ctx.ellipse(px, py, rx, ry, SURFACE_PATCH_SEEDS[o + 4] * Math.PI, 0, Math.PI * 2)
      ctx.fillStyle = 'rgba(232, 245, 255, 0.08)'
      ctx.fill()
    }
  }
  ctx.restore()
}

function drawSnowOverlay(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  windVx: number,
  windVy: number,
  unit: number,
  tSec: number,
): void {
  // 轻度冬日冷色氛围层
  ctx.fillStyle = 'rgba(205, 232, 255, 0.065)'
  ctx.fillRect(0, 0, w, h)

  // 雪花同时受风向水平/纵向漂移 + 柔和下落趋势驱动
  const driftX = windVx * 0.022 + 0.014
  const driftY = 0.085 + windVy * 0.018
  const scaleFactor = Math.min(1, Math.max(0.55, (w * h) / (780 * 500)))
  const count = Math.round(SNOW_COUNT * scaleFactor)

  // 分 3 档透明度合批绘制（前景大雪花 / 中景雪花 / 背景微雪）
  const buckets = [
    { start: 0, end: Math.floor(count * 0.42), alpha: 'rgba(235, 246, 255, 0.42)', rMin: 1.0, rSpan: 0.9, speedMul: 0.72 },
    { start: Math.floor(count * 0.42), end: Math.floor(count * 0.78), alpha: 'rgba(244, 250, 255, 0.68)', rMin: 1.6, rSpan: 1.1, speedMul: 1.0 },
    { start: Math.floor(count * 0.78), end: count, alpha: 'rgba(255, 255, 255, 0.90)', rMin: 2.3, rSpan: 1.35, speedMul: 1.28 },
  ]

  for (const bucket of buckets) {
    ctx.fillStyle = bucket.alpha
    ctx.beginPath()
    for (let i = bucket.start; i < bucket.end; i++) {
      const o = i * 5
      const sx = SNOW_SEEDS[o]
      const sy = SNOW_SEEDS[o + 1]
      const speed = (0.78 + SNOW_SEEDS[o + 2] * 0.46) * bucket.speedMul
      const r = (bucket.rMin + SNOW_SEEDS[o + 3] * bucket.rSpan) * unit
      const phase = SNOW_SEEDS[o + 4] * Math.PI * 2
      const sway = Math.sin(tSec * (1.35 + SNOW_SEEDS[o + 2] * 1.1) + phase) * 0.012
      const u = wrap01(sx + driftX * speed * tSec + sway)
      const v = wrap01(sy + driftY * speed * tSec)
      const px = u * w
      const py = v * h
      ctx.moveTo(px + r, py)
      ctx.arc(px, py, r, 0, Math.PI * 2)
    }
    ctx.fill()
  }
}

function drawRainOverlay(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  windVx: number,
  windVy: number,
  unit: number,
  tSec: number,
): void {
  // 阴雨冷暗氛围层
  ctx.fillStyle = 'rgba(12, 32, 54, 0.11)'
  ctx.fillRect(0, 0, w, h)

  const vx = windVx * 0.055 + 0.08
  const vy = 0.72 + Math.max(-0.28, windVy * 0.045)
  const norm = Math.hypot(vx * w, vy * h) || 1
  const dirX = (vx * w) / norm
  const dirY = (vy * h) / norm
  const scaleFactor = Math.min(1, Math.max(0.55, (w * h) / (780 * 500)))
  const count = Math.round(RAIN_COUNT * scaleFactor)
  const split = Math.floor(count * 0.62)

  // 背景细雨丝 + 前景亮雨线（共 2 次 stroke）
  const layers = [
    { start: 0, end: split, color: 'rgba(180, 218, 250, 0.28)', width: 0.9 * unit, lenMin: 11, lenSpan: 7, speedMul: 0.85 },
    { start: split, end: count, color: 'rgba(216, 238, 255, 0.50)', width: 1.3 * unit, lenMin: 15, lenSpan: 9, speedMul: 1.15 },
  ]
  ctx.lineCap = 'round'
  for (const layer of layers) {
    ctx.strokeStyle = layer.color
    ctx.lineWidth = layer.width
    ctx.beginPath()
    for (let i = layer.start; i < layer.end; i++) {
      const o = i * 4
      const speed = (0.82 + RAIN_SEEDS[o + 2] * 0.38) * layer.speedMul
      const u = wrap01(RAIN_SEEDS[o] + vx * speed * tSec)
      const v = wrap01(RAIN_SEEDS[o + 1] + vy * speed * tSec)
      const len = (layer.lenMin + RAIN_SEEDS[o + 3] * layer.lenSpan) * unit
      const px = u * w
      const py = v * h
      ctx.moveTo(px, py)
      ctx.lineTo(px - dirX * len, py - dirY * len)
    }
    ctx.stroke()
  }

  // 地面水花涟漪（俯视角雨战质感）
  ctx.lineWidth = 1.0 * unit
  for (let i = 0; i < SPLASH_COUNT; i++) {
    const o = i * 3
    const life = wrap01(SPLASH_SEEDS[o + 2] + tSec * 1.45)
    if (life > 0.72) continue
    const progress = life / 0.72
    const alpha = (1 - progress) * 0.26
    const px = (0.06 + SPLASH_SEEDS[o] * 0.88) * w
    const py = (0.08 + SPLASH_SEEDS[o + 1] * 0.84) * h
    const rx = (2.2 + progress * 6.4) * unit
    const ry = rx * 0.52
    ctx.strokeStyle = `rgba(195, 228, 255, ${alpha.toFixed(3)})`
    ctx.beginPath()
    ctx.ellipse(px, py, rx, ry, 0, 0, Math.PI * 2)
    ctx.stroke()
  }
  ctx.lineCap = 'butt'
}

function drawSandstormOverlay(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  windVx: number,
  windVy: number,
  windSpeed: number,
  unit: number,
  tSec: number,
): void {
  // 暖黄沙尘薄雾层
  ctx.fillStyle = 'rgba(198, 148, 76, 0.13)'
  ctx.fillRect(0, 0, w, h)

  const hasWind = windSpeed > 0.4
  const vx = hasWind ? windVx * 0.048 : 0.34
  const vy = hasWind ? windVy * 0.048 : 0.07
  const norm = Math.hypot(vx * w, vy * h) || 1
  const dirX = (vx * w) / norm
  const dirY = (vy * h) / norm

  // 1. 掠过球场的半透明沙风条带
  ctx.lineCap = 'round'
  ctx.strokeStyle = 'rgba(242, 206, 146, 0.22)'
  ctx.lineWidth = 2.0 * unit
  ctx.beginPath()
  for (let i = 0; i < SAND_GUST_COUNT; i++) {
    const o = i * 4
    const speed = 0.72 + SAND_GUST_SEEDS[o + 2] * 0.6
    const u = wrap01(SAND_GUST_SEEDS[o] + vx * speed * tSec)
    const v = wrap01(SAND_GUST_SEEDS[o + 1] + vy * speed * tSec)
    const len = (36 + SAND_GUST_SEEDS[o + 3] * 56) * unit
    const px = u * w
    const py = v * h
    ctx.moveTo(px - dirX * len * 0.5, py - dirY * len * 0.5)
    ctx.lineTo(px + dirX * len * 0.5, py + dirY * len * 0.5)
  }
  ctx.stroke()
  ctx.lineCap = 'butt'

  // 2. 飞扬沙砾颗粒（2 档亮度）
  const scaleFactor = Math.min(1, Math.max(0.55, (w * h) / (780 * 500)))
  const count = Math.round(SAND_SPECK_COUNT * scaleFactor)
  const split = Math.floor(count * 0.6)
  const specks = [
    { start: 0, end: split, color: 'rgba(230, 188, 124, 0.45)', rMin: 1.0, rSpan: 1.0, speedMul: 0.9 },
    { start: split, end: count, color: 'rgba(250, 224, 174, 0.70)', rMin: 1.4, rSpan: 1.2, speedMul: 1.2 },
  ]
  for (const layer of specks) {
    ctx.fillStyle = layer.color
    ctx.beginPath()
    for (let i = layer.start; i < layer.end; i++) {
      const o = i * 4
      const speed = (0.75 + SAND_SPECK_SEEDS[o + 2] * 0.5) * layer.speedMul
      const swirl = Math.sin(tSec * 2.4 + SAND_SPECK_SEEDS[o + 3] * Math.PI * 2) * 0.01
      const u = wrap01(SAND_SPECK_SEEDS[o] + vx * speed * tSec - dirY * swirl)
      const v = wrap01(SAND_SPECK_SEEDS[o + 1] + vy * speed * tSec + dirX * swirl)
      const r = (layer.rMin + SAND_SPECK_SEEDS[o + 3] * layer.rSpan) * unit
      const px = u * w
      const py = v * h
      ctx.moveTo(px + r, py)
      ctx.arc(px, py, r, 0, Math.PI * 2)
    }
    ctx.fill()
  }
}

function drawWindGustOverlay(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  windVx: number,
  windVy: number,
  windSpeed: number,
  unit: number,
  tSec: number,
): void {
  if (windSpeed < 3.5) return
  const intensity = Math.min(1, (windSpeed - 3) / 11)
  const vx = windVx * 0.032
  const vy = windVy * 0.032
  const norm = Math.hypot(vx * w, vy * h) || 1
  const dirX = (vx * w) / norm
  const dirY = (vy * h) / norm

  ctx.lineCap = 'round'
  ctx.lineWidth = (1.1 + intensity * 0.6) * unit
  ctx.strokeStyle = `rgba(220, 240, 255, ${(0.10 + intensity * 0.14).toFixed(3)})`
  ctx.beginPath()
  for (let i = 0; i < WIND_GUST_COUNT; i++) {
    const o = i * 4
    const speed = 0.75 + WIND_GUST_SEEDS[o + 2] * 0.55
    const u = wrap01(WIND_GUST_SEEDS[o] + vx * speed * tSec)
    const v = wrap01(WIND_GUST_SEEDS[o + 1] + vy * speed * tSec)
    const len = (28 + WIND_GUST_SEEDS[o + 3] * 42 * (0.7 + intensity * 0.5)) * unit
    const px = u * w
    const py = v * h
    ctx.moveTo(px - dirX * len * 0.5, py - dirY * len * 0.5)
    ctx.lineTo(px + dirX * len * 0.5, py + dirY * len * 0.5)
  }
  ctx.stroke()
  ctx.lineCap = 'butt'
}

/** 在 2D 球场画面上绘制实时天气与风向动画（标准晴天无风时直接跳过）。 */
export function drawPitchWeatherOverlay(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  environment: MatchEnvironment | null | undefined,
  flip: boolean,
  unit: number,
  nowMs: number,
  reducedMotion = false,
): void {
  if (isStandardMatchEnvironment(environment)) return
  const env = environment!
  const { vx, vy, speed } = resolveScreenWindVector(env, flip)
  const tSec = reducedMotion ? 0 : (nowMs * 0.001) % 3600

  ctx.save()
  if (env.weather === 'snow') {
    drawSnowOverlay(ctx, w, h, vx, vy, unit, tSec)
  } else if (env.weather === 'rain') {
    drawRainOverlay(ctx, w, h, vx, vy, unit, tSec)
  } else if (env.weather === 'sandstorm') {
    drawSandstormOverlay(ctx, w, h, vx, vy, speed, unit, tSec)
  } else if (speed >= 3.5) {
    drawWindGustOverlay(ctx, w, h, vx, vy, speed, unit, tSec)
  }
  ctx.restore()
}
