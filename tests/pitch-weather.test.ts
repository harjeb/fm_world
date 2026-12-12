import { describe, expect, it, vi } from 'vitest'
import {
  MATCH_ENVIRONMENT_VERSION,
  STANDARD_MATCH_ENVIRONMENT,
  matchEnvironmentPhysics,
  type MatchEnvironment,
} from '../src/game/match/environment.ts'
import {
  drawPitchSurfaceOverlay,
  drawPitchWeatherOverlay,
  pitchSurfacePalette,
  resolveScreenWindVector,
  usesHiVisBall,
} from '../src/ui/pitch-weather.ts'

function mockCanvasContext() {
  const calls: string[] = []
  const gradient = { addColorStop: vi.fn() }
  const ctx = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineCap: 'butt',
    save: vi.fn(() => calls.push('save')),
    restore: vi.fn(() => calls.push('restore')),
    fillRect: vi.fn(() => calls.push('fillRect')),
    beginPath: vi.fn(() => calls.push('beginPath')),
    moveTo: vi.fn(() => calls.push('moveTo')),
    lineTo: vi.fn(() => calls.push('lineTo')),
    arc: vi.fn(() => calls.push('arc')),
    ellipse: vi.fn(() => calls.push('ellipse')),
    fill: vi.fn(() => calls.push('fill')),
    stroke: vi.fn(() => calls.push('stroke')),
    createRadialGradient: vi.fn(() => gradient),
  }
  return { ctx: ctx as unknown as CanvasRenderingContext2D, raw: ctx, calls }
}

const makeEnv = (patch: Partial<MatchEnvironment>): MatchEnvironment => ({
  ...STANDARD_MATCH_ENVIRONMENT,
  version: MATCH_ENVIRONMENT_VERSION,
  ...patch,
})

describe('2D 球场场地质感与动态天气动画（pitch-weather）', () => {
  it('标准晴天无风草皮保持原版深绿配色且天气叠加层零绘制开销', () => {
    const base = pitchSurfacePalette('grass', 'clear')
    expect(base.top).toBe('#15502f')
    expect(base.bottom).toBe('#0d3a26')
    expect(usesHiVisBall(STANDARD_MATCH_ENVIRONMENT)).toBe(false)
    expect(usesHiVisBall(null)).toBe(false)

    const { ctx, calls } = mockCanvasContext()
    drawPitchWeatherOverlay(ctx, 800, 520, STANDARD_MATCH_ENVIRONMENT, false, 1, 12_345, false)
    drawPitchWeatherOverlay(ctx, 800, 520, undefined, false, 1, 12_345, false)
    expect(calls).toHaveLength(0)

    drawPitchSurfaceOverlay(ctx, 800, 520, { L: 105, W: 68, HL: 52.5, HW: 34, PEN_D: 16.5, PEN_W: 40.32, GOAL_HALF: 3.66, CIRCLE: 9.15 }, 6, 0, 'grass', 'clear')
    expect(calls).toHaveLength(0)
  })

  it('积雪 / 泥泞 / 沙地拥有差异化底色；雪地或降雪启用高可视冬季用球', () => {
    const grass = pitchSurfacePalette('grass', 'clear')
    const wet = pitchSurfacePalette('grass', 'rain')
    const mud = pitchSurfacePalette('mud', 'rain')
    const snow = pitchSurfacePalette('snow', 'snow')
    const sand = pitchSurfacePalette('sand', 'sandstorm')

    expect(new Set([grass.top, wet.top, mud.top, snow.top, sand.top]).size).toBe(5)
    expect(usesHiVisBall(makeEnv({ surface: 'snow', weather: 'clear' }))).toBe(true)
    expect(usesHiVisBall(makeEnv({ surface: 'grass', weather: 'snow' }))).toBe(true)
    expect(usesHiVisBall(makeEnv({ surface: 'mud', weather: 'rain' }))).toBe(false)
  })

  it('屏幕风向向量严格对齐引擎物理风向，下半场镜像（flip=true）时双轴取反', () => {
    const env = makeEnv({ windDir: 'NE', windSpeed: 11, weather: 'snow', surface: 'snow' })
    const phys = matchEnvironmentPhysics(env)
    const firstHalf = resolveScreenWindVector(env, false)
    const secondHalf = resolveScreenWindVector(env, true)

    expect(firstHalf.vx).toBeCloseTo(phys.windX, 6)
    expect(firstHalf.vy).toBeCloseTo(phys.windY, 6)
    expect(firstHalf.speed).toBeCloseTo(11, 6)
    expect(secondHalf.vx).toBeCloseTo(-phys.windX, 6)
    expect(secondHalf.vy).toBeCloseTo(-phys.windY, 6)
  })

  it('飘雪 / 暴雨 / 扬沙 / 晴天大风均可稳定合批绘制，并支持减弱动态与场地斑块纹理', () => {
    const pitch = { L: 105, W: 68, HL: 52.5, HW: 34, PEN_D: 16.5, PEN_W: 40.32, GOAL_HALF: 3.66, CIRCLE: 9.15 }

    // 1. 下雪天（含积雪球场）
    const snowSurface = mockCanvasContext()
    drawPitchSurfaceOverlay(snowSurface.ctx, 840, 540, pitch, 6.5, 0, 'snow', 'snow')
    expect(snowSurface.raw.ellipse).toHaveBeenCalled()
    expect(snowSurface.raw.createRadialGradient).toHaveBeenCalled()

    const snowAnim = mockCanvasContext()
    drawPitchWeatherOverlay(snowAnim.ctx, 840, 540, makeEnv({ weather: 'snow', surface: 'snow', windDir: 'NW', windSpeed: 10 }), false, 1, 2500, false)
    expect(snowAnim.raw.fillRect).toHaveBeenCalledTimes(1)
    expect(snowAnim.raw.fill).toHaveBeenCalledTimes(3) // 3 档透明度合批绘制雪花
    expect(snowAnim.raw.arc.mock.calls.length).toBeGreaterThan(50)

    // 2. 下雨天（含泥泞场地 + 地面水花涟漪）
    const mudSurface = mockCanvasContext()
    drawPitchSurfaceOverlay(mudSurface.ctx, 840, 540, pitch, 6.5, 0, 'mud', 'rain')
    expect(mudSurface.raw.ellipse).toHaveBeenCalled()

    const rainAnim = mockCanvasContext()
    drawPitchWeatherOverlay(rainAnim.ctx, 840, 540, makeEnv({ weather: 'rain', surface: 'mud', windDir: 'SE', windSpeed: 8 }), true, 1, 4100, false)
    expect(rainAnim.raw.stroke).toHaveBeenCalled()
    expect(rainAnim.raw.ellipse).toHaveBeenCalled()

    // 3. 沙尘暴（含沙地纹理 + 风沙条带 + 沙砾）
    const sandSurface = mockCanvasContext()
    drawPitchSurfaceOverlay(sandSurface.ctx, 840, 540, pitch, 6.5, 0, 'sand', 'sandstorm')
    expect(sandSurface.raw.ellipse).toHaveBeenCalled()

    const sandAnim = mockCanvasContext()
    drawPitchWeatherOverlay(sandAnim.ctx, 840, 540, makeEnv({ weather: 'sandstorm', surface: 'sand', windDir: 'E', windSpeed: 11 }), false, 1, 8800, false)
    expect(sandAnim.raw.stroke).toHaveBeenCalledTimes(1)
    expect(sandAnim.raw.fill).toHaveBeenCalledTimes(2)

    // 4. 晴天大风（流线提示风向）与减弱动态静态帧
    const windAnim = mockCanvasContext()
    drawPitchWeatherOverlay(windAnim.ctx, 840, 540, makeEnv({ weather: 'clear', surface: 'grass', windDir: 'W', windSpeed: 9 }), false, 1, 5000, true)
    expect(windAnim.raw.stroke).toHaveBeenCalledTimes(1)
    expect(windAnim.raw.fillRect).not.toHaveBeenCalled()
  })
})
