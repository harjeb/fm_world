/**
 * 球衣美术目录：花纹（满版底纹）与贴花（图案徽记）。
 *
 * - 所有图形都画在 100×100 的球衣坐标系里（花纹会被球衣轮廓裁切，贴花在自己的 100×100 盒子里居中绘制，
 *   再按贴花位置缩放平移到球衣上），SVG 与 Canvas 共用同一份路径数据。
 * - `starter: true` 表示新手赠送，所有俱乐部默认拥有（STARTER_KIT_PATTERNS / STARTER_KIT_DECALS）。
 * - `reserved: true` 表示已设计完成、但当前版本还没有投放获取途径的外观：可以预览，不能装备。
 *   The reward assignments determine which items are released.
 */
import { REWARDED_KIT_IDS } from './data/kit-rewards.ts'

type Pt = readonly [number, number]

const r1 = (n: number): number => Math.round(n * 10) / 10
const pt = ([x, y]: Pt): string => `${r1(x)} ${r1(y)}`
const poly = (pts: readonly Pt[]): string => `M${pts.map(pt).join('L')}Z`
const rect = (x: number, y: number, w: number, h: number): string => `M${r1(x)} ${r1(y)}h${r1(w)}v${r1(h)}h${r1(-w)}z`
/** 顺时针圆（y 轴向下的屏幕坐标）。 */
const circle = (cx: number, cy: number, r: number): string =>
  `M${r1(cx - r)} ${r1(cy)}a${r1(r)} ${r1(r)} 0 1 1 ${r1(2 * r)} 0a${r1(r)} ${r1(r)} 0 1 1 ${r1(-2 * r)} 0Z`
const ellipse = (cx: number, cy: number, rx: number, ry: number): string =>
  `M${r1(cx - rx)} ${r1(cy)}a${r1(rx)} ${r1(ry)} 0 1 1 ${r1(2 * rx)} 0a${r1(rx)} ${r1(ry)} 0 1 1 ${r1(-2 * rx)} 0Z`
const rotatePt = ([x, y]: Pt, cx: number, cy: number, deg: number): Pt => {
  const a = (deg * Math.PI) / 180
  const dx = x - cx
  const dy = y - cy
  return [cx + dx * Math.cos(a) - dy * Math.sin(a), cy + dx * Math.sin(a) + dy * Math.cos(a)]
}
const rotatePoly = (pts: readonly Pt[], cx: number, cy: number, deg: number): Pt[] => pts.map((p) => rotatePt(p, cx, cy, deg))
const mirror = (pts: readonly Pt[]): Pt[] => pts.map(([x, y]) => [100 - x, y] as Pt).reverse()
const polar = (cx: number, cy: number, r: number, deg: number): Pt => {
  const a = (deg * Math.PI) / 180
  return [cx + Math.cos(a) * r, cy + Math.sin(a) * r]
}
const starPts = (cx: number, cy: number, outer: number, inner: number, points = 5, rot = -90): Pt[] =>
  Array.from({ length: points * 2 }, (_, i) => polar(cx, cy, i % 2 ? inner : outer, rot + (i * 180) / points))

/** 叶片 / 花瓣：从 base 指向 angle 方向，长 len、半宽 w。 */
function leaf(base: Pt, len: number, w: number, deg: number, bulge = 0.45): string {
  const tip = polar(base[0], base[1], len, deg)
  const mid = polar(base[0], base[1], len * bulge, deg)
  const left = polar(mid[0], mid[1], w * 2, deg - 90)
  const right = polar(mid[0], mid[1], w * 2, deg + 90)
  return `M${pt(base)}Q${pt(left)} ${pt(tip)}Q${pt(right)} ${pt(base)}Z`
}

/** 可复现的伪随机数（mulberry32），保证每次构建生成的花纹完全一致。 */
function seeded(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** 圆润的不规则色块（迷彩 / 等高线）。 */
function blob(cx: number, cy: number, r: number, jitter: readonly number[]): string {
  const n = jitter.length
  const pts = jitter.map((j, i) => polar(cx, cy, r * j, (i * 360) / n))
  const mid = (a: Pt, b: Pt): Pt => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
  let d = `M${pt(mid(pts[n - 1], pts[0]))}`
  for (let i = 0; i < n; i++) d += `Q${pt(pts[i])} ${pt(mid(pts[i], pts[(i + 1) % n]))}`
  return `${d}Z`
}

/** 沿中心线生成带宽度（可渐细）的条带，可在外侧加背鳍尖刺。 */
function ribbon(center: readonly Pt[], width: (t: number) => number, spikes = 0): string {
  const left: Pt[] = []
  const right: Pt[] = []
  for (let i = 0; i < center.length; i++) {
    const a = center[Math.max(0, i - 1)]
    const b = center[Math.min(center.length - 1, i + 1)]
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
    const nx = -(b[1] - a[1]) / len
    const ny = (b[0] - a[0]) / len
    const w = width(i / (center.length - 1)) / 2
    const spike = spikes && i % spikes === spikes - 1 && i > 1 && i < center.length - 2 ? w * 1.1 : 0
    left.push([center[i][0] + nx * (w + spike), center[i][1] + ny * (w + spike)])
    right.push([center[i][0] - nx * w, center[i][1] - ny * w])
  }
  return poly([...left, ...right.reverse()])
}

function bezier(p0: Pt, p1: Pt, p2: Pt, p3: Pt, steps: number): Pt[] {
  return Array.from({ length: steps + 1 }, (_, i) => {
    const t = i / steps
    const u = 1 - t
    return [
      u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0],
      u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1],
    ] as Pt
  })
}

/* ---------------- 花纹 ---------------- */

export type KitPatternDef = {
  name: string
  /** 默认颜色；省略时根据球衣底色自动取对比色。 */
  color?: string
  path: string
  /** 设置后以描边方式绘制（线宽，球衣坐标单位）。 */
  stroke?: number
  opacity?: number
  /** 已设计但尚未投放获取途径。 */
  reserved?: true
  /** 新手赠送：所有俱乐部默认拥有。 */
  starter?: true
}

const repeat = (count: number, fn: (i: number) => string): string => Array.from({ length: count }, (_, i) => fn(i)).join('')

function checker(size: number): string {
  let d = ''
  for (let y = 0; y < 100; y += size) for (let x = 0; x < 100; x += size) if (((x + y) / size) % 2 === 0) d += rect(x, y, size, size)
  return d
}

function dotGrid(step: number, radius: (x: number, y: number) => number, top = 0): string {
  let d = ''
  for (let row = 0, y = top + step / 2; y < 104; row++, y += step) {
    for (let x = row % 2 ? step / 2 : 0; x < 104; x += step) {
      const r = radius(x, y)
      if (r > 0.25) d += circle(x, y, r)
    }
  }
  return d
}

function waveBand(y: number, amp: number, thick: number, period = 25): string {
  const top: string[] = []
  for (let x = 0; x < 100; x += period) top.push(`Q${r1(x + period / 2)} ${r1(y - amp * 2)} ${r1(x + period)} ${r1(y)}`)
  const bottom: string[] = []
  for (let x = 100; x > 0; x -= period) bottom.push(`Q${r1(x - period / 2)} ${r1(y + thick - amp * 2)} ${r1(x - period)} ${r1(y + thick)}`)
  return `M0 ${r1(y)}${top.join('')}L100 ${r1(y + thick)}${bottom.join('')}Z`
}

function waveLine(y: number, amp: number, period: number): string {
  let d = `M0 ${r1(y)}`
  for (let x = 0; x < 100; x += period) d += `Q${r1(x + period / 4)} ${r1(y - amp)} ${r1(x + period / 2)} ${r1(y)}T${r1(x + period)} ${r1(y)}`
  return d
}

function zigzagBand(y: number, amp: number, thick: number, step = 10): string {
  const top: Pt[] = []
  for (let x = 0, i = 0; x <= 100; x += step, i++) top.push([x, y + (i % 2 ? amp : -amp)])
  return poly([...top, ...top.map(([x, yy]) => [x, yy + thick] as Pt).reverse()])
}

function camo(seed: number, count: number, size: number): string {
  const rand = seeded(seed)
  return repeat(count, () => blob(rand() * 110 - 5, rand() * 110 - 5, size * (0.6 + rand() * 0.7), Array.from({ length: 7 }, () => 0.55 + rand() * 0.6)))
}

function pixels(seed: number, cell: number, density: (y: number) => number): string {
  const rand = seeded(seed)
  let d = ''
  for (let y = 0; y < 100; y += cell) for (let x = 0; x < 100; x += cell) if (rand() < density(y)) d += rect(x, y, cell, cell)
  return d
}

function flames(seed: number): string {
  const rand = seeded(seed)
  return repeat(8, (i) => {
    const left = i * 14 - 8
    const right = left + 20
    const tipX = left + 10 + (rand() - 0.5) * 8
    const tipY = 46 + rand() * 24
    return `M${r1(left)} 100C${r1(left)} ${r1((100 + tipY) / 2 + 6)} ${r1(tipX - 6)} ${r1(tipY + 14)} ${r1(tipX)} ${r1(tipY)}C${r1(tipX + 3)} ${r1(tipY + 16)} ${r1(right)} ${r1((100 + tipY) / 2)} ${r1(right)} 100Z`
  })
}

function sunburst(cx: number, cy: number, rays: number): string {
  return repeat(rays, (i) => {
    const a = (i * 360) / rays
    return poly([[cx, cy], polar(cx, cy, 150, a - 180 / rays / 2), polar(cx, cy, 150, a + 180 / rays / 2)])
  })
}

function honeycomb(r: number): string {
  const w = Math.sqrt(3) * r
  let d = ''
  for (let row = 0, y = 0; y < 110; row++, y += r * 1.5) {
    for (let x = row % 2 ? w / 2 : 0; x < 110; x += w) d += poly(Array.from({ length: 6 }, (_, k) => polar(x, y, r, 30 + k * 60)))
  }
  return d
}

function topo(): string {
  const jitter = [1, 0.86, 1.12, 0.94, 1.06, 0.82, 1.1, 0.97, 0.9]
  return repeat(11, (i) => blob(64, 58, 5 + i * 6.5, jitter.map((j, k) => j + Math.sin(i * 0.9 + k) * 0.05)))
}

function scales(): string {
  let d = ''
  for (let row = 0, y = 4; y < 104; row++, y += 7) {
    for (let x = row % 2 ? 5 : 0; x < 106; x += 10) d += `M${r1(x - 5)} ${r1(y)}A5 5 0 0 0 ${r1(x + 5)} ${r1(y)}`
  }
  return d
}

function greekKey(y: number, unit = 6): string {
  let d = `M0 ${r1(y + unit)}`
  for (let x = 0; x < 100; x += unit * 2) {
    d += `L${r1(x)} ${r1(y)}L${r1(x + unit * 1.5)} ${r1(y)}L${r1(x + unit * 1.5)} ${r1(y + unit * 0.75)}L${r1(x + unit * 0.75)} ${r1(y + unit * 0.75)}L${r1(x + unit * 0.75)} ${r1(y + unit * 0.4)}`
    d += `M${r1(x + unit * 1.5)} ${r1(y + unit)}L${r1(x + unit * 2)} ${r1(y + unit)}`
  }
  return `${d}M0 ${r1(y - 2)}H100M0 ${r1(y + unit + 1.5)}H100`
}

function barcode(seed: number): string {
  const rand = seeded(seed)
  let d = ''
  for (let x = 2; x < 100;) {
    const w = 0.8 + rand() * 2.6
    d += rect(x, 0, w, 100)
    x += w + 1.2 + rand() * 3.5
  }
  return d
}

function stars(seed: number, count: number): string {
  const rand = seeded(seed)
  return repeat(count, () => {
    const size = 2 + rand() * 3
    return poly(starPts(rand() * 100, rand() * 100, size, size * 0.42, 5, -90 + rand() * 40))
  })
}

function shards(seed: number): string {
  const rand = seeded(seed)
  return repeat(14, () => {
    const cx = rand() * 100
    const cy = rand() * 100
    const r = 6 + rand() * 12
    const a = rand() * 360
    return poly([polar(cx, cy, r, a), polar(cx, cy, r * (0.5 + rand() * 0.5), a + 110 + rand() * 30), polar(cx, cy, r * (0.4 + rand() * 0.5), a + 230 + rand() * 30)])
  })
}

function tiger(): string {
  const stripe = (y: number, len: number, rise: number): string =>
    `M0 ${r1(y)}Q${r1(len * 0.55)} ${r1(y + rise - 1)} ${r1(len)} ${r1(y + rise)}Q${r1(len * 0.5)} ${r1(y + rise + 3)} 0 ${r1(y + 7)}Z`
  const left = [[16, 40, 6], [30, 46, 4], [44, 38, 7], [57, 48, 3], [70, 40, 5], [84, 44, 4]] as const
  return left.map(([y, len, rise]) => {
    const l = stripe(y, len, rise)
    const r = stripe(y + 6, len * 0.9, rise)
    return l + r.replace(/(-?\d+(?:\.\d+)?) (-?\d+(?:\.\d+)?)/g, (_, x: string, yy: string) => `${r1(100 - Number(x))} ${yy}`)
  }).join('')
}

function lightningBolts(): string {
  const bolt = (x: number, y: number, s: number): string => poly([[x, y], [x + 6 * s, y], [x + 2 * s, y + 9 * s], [x + 7 * s, y + 9 * s], [x - 3 * s, y + 24 * s], [x, y + 12 * s], [x - 4 * s, y + 12 * s]])
  return bolt(16, 8, 1.1) + bolt(64, 30, 1.4) + bolt(36, 56, 1) + bolt(84, 70, 0.9) + bolt(10, 64, 0.8)
}

/** 已投放（成就奖励）的 6 款花纹：id、颜色与路径保持不变，保证老存档外观一致。 */
const ACHIEVEMENT_PATTERNS = {
  tour_away: { name:'超联客场球衣纹样', color:'#7beadb', path:'M0 14L50 42L100 14V23L50 51L0 23Z M0 32L50 60L100 32V35L50 63L0 35Z' },
  feat_season_champion: { name: '金星竖条纹', color: '#fbd469', path: 'M21 0h6v100h-6z M47 0h6v100h-6z M73 0h6v100h-6z' },
  feat_season_100_goals: { name: '烈焰斜绶带', color: '#ff865f', path: 'M0 9L100 71v20L0 29z M0 36L100 98v-3L0 33z' },
  feat_league_unbeaten_15: { name: '凯旋菱格纹', color: '#dcf6ff', path: 'M25 0l17 25-17 25L8 25z M75 0l17 25-17 25-17-25z M50 28l15 22-15 22-15-22z M25 50l17 25-17 25L8 75z M75 50l17 25-17 25-17-25z' },
  feat_legend_splus_win: { name: '传奇双环纹', color: '#eddaff', path: 'M0 37h100v8H0z M0 54h100v8H0z' },
  feat_rainbow_books_5: { name: '星辰细条纹', color: '#a9ebff', path: 'M20 0h2v100h-2z M34 0h2v100h-2z M49 0h2v100h-2z M64 0h2v100h-2z M78 0h2v100h-2z M50 27l2 5 5 2-5 2-2 5-2-5-5-2 5-2z' },
  feat_peak_80: { name: '荣耀 V 字翼', color: '#ffedaa', path: 'M0 22l50 30 50-30v12L50 64 0 34z M0 40l50 30 50-30v4L50 74 0 44z' },
} as const satisfies Record<string, KitPatternDef>

const EXTRA_PATTERNS = {
  kp_classic_stripes: { name: '经典宽竖条', path: repeat(7, (i) => rect(i * 18 - 8.5, 0, 9, 100)) },
  kp_pinstripe: { name: '绅士细条纹', path: repeat(21, (i) => rect(i * 5 - 0.4, 0, 0.8, 100)), opacity: 0.55 },
  kp_center_band: { name: '中轴宽带', path: rect(37, 0, 26, 100) },
  kp_hoops: { name: '经典横环纹', path: repeat(5, (i) => rect(0, 18 + i * 18, 100, 9)) },
  kp_chest_band: { name: '胸前横带', path: rect(0, 30, 100, 13) + rect(0, 26, 100, 1.6) + rect(0, 45.4, 100, 1.6) },
  kp_top_half: { name: '上下撞色', path: 'M0 0H100V44Q50 50 0 44Z' },
  kp_quarters: { name: '四分格', path: rect(50, 0, 50, 50) + rect(0, 50, 50, 50) },
  kp_nordic_cross: { name: '北欧十字', path: rect(32, 0, 10, 100) + rect(0, 40, 100, 10) },
  kp_sash: { name: '斜绶带', path: poly([[0, 74], [74, 0], [92, 0], [0, 92]]) },
  kp_cross_sash: { name: '交叉斜带', path: poly([[0, 0], [12, 0], [100, 88], [100, 100], [88, 100], [0, 12]]) + poly([[100, 0], [100, 12], [12, 100], [0, 100], [0, 88], [88, 0]]) },
  kp_chevron: { name: '胸前人字章', path: poly([[0, 24], [50, 50], [100, 24], [100, 37], [50, 63], [0, 37]]) },
  kp_triple_chevron: { name: '三重 V 纹', path: repeat(3, (i) => poly([[0, 30 + i * 9], [50, 54 + i * 9], [100, 30 + i * 9], [100, 33.5 + i * 9], [50, 57.5 + i * 9], [0, 33.5 + i * 9]])) },
  kp_shoulder_yoke: { name: '肩部拼接', path: 'M0 0H100V19Q50 27 0 19Z' + 'M0 22Q50 30 100 22V24Q50 32 0 24Z' },
  kp_side_panels: { name: '侧翼拼条', path: rect(25, 38, 6.5, 62) + rect(68.5, 38, 6.5, 62) + rect(33, 46, 1.6, 54) + rect(65.4, 46, 1.6, 54) },
  kp_diagonal: { name: '斜纹条', path: repeat(14, (i) => poly([[i * 16 - 100, 100], [i * 16, 0], [i * 16 + 7, 0], [i * 16 - 93, 100]])) },
  kp_checker: { name: '棋盘格', path: checker(10) },
  kp_dots: { name: '复古波点', path: dotGrid(10, () => 2.2) },
  kp_halftone: { name: '渐变网点', path: dotGrid(6.5, (_x, y) => Math.max(0, (y - 34) / 66) * 3, 30) },
  kp_fade_bars: { name: '渐层横纹', path: rect(0, 92, 100, 8) + rect(0, 84, 100, 5.5) + rect(0, 77.5, 100, 3.6) + rect(0, 72, 100, 2.4) + rect(0, 67.5, 100, 1.5) + rect(0, 64, 100, 0.9) },
  kp_zigzag: { name: '锯齿闪纹', path: zigzagBand(36, 4, 6) + zigzagBand(52, 4, 2.5) },
  kp_waves: { name: '海浪纹', path: [32, 50, 68, 86].map((y) => waveBand(y, 3, 5)).join('') },
  kp_wave_lines: { name: '流水细纹', path: repeat(16, (i) => waveLine(i * 6.5 + 2, 1.6, 20)), stroke: 0.9, opacity: 0.6 },
  kp_camo: { name: '丛林迷彩', path: camo(17, 34, 13), opacity: 0.7 },
  kp_pixel: { name: '数码迷彩', path: pixels(23, 5, (y) => 0.14 + (y / 100) * 0.36) },
  kp_flames: { name: '烈焰下摆', path: flames(5) },
  kp_lightning: { name: '雷霆闪电', path: lightningBolts() },
  kp_sunburst: { name: '放射光芒', path: sunburst(50, 30, 18), opacity: 0.32 },
  kp_ripple: { name: '同心涟漪', path: repeat(14, (i) => circle(50, 34, 6 + i * 5.2)), stroke: 1.1, opacity: 0.55 },
  kp_honeycomb: { name: '蜂巢网格', path: honeycomb(6), stroke: 0.9, opacity: 0.6 },
  kp_topo: { name: '山脉等高线', path: topo(), stroke: 0.9, opacity: 0.6 },
  kp_scales: { name: '龙鳞纹', path: scales(), stroke: 0.9, opacity: 0.6 },
  kp_greek_key: { name: '回纹饰带', path: greekKey(30) + greekKey(84), stroke: 1.2 },
  kp_tiger: { name: '猛虎斑纹', path: tiger() },
  kp_barcode: { name: '条码律动', path: barcode(41), opacity: 0.5 },
  kp_stars: { name: '漫天星辰', path: stars(9, 42) },
  kp_shards: { name: '几何碎片', path: shards(77), opacity: 0.5 },
} satisfies Record<string, KitPatternDef>

/** 新手赠送的花纹：所有俱乐部默认拥有。 */
export const STARTER_KIT_PATTERNS = ['kp_classic_stripes', 'kp_hoops', 'kp_sash'] as const satisfies readonly (keyof typeof EXTRA_PATTERNS)[]

for (const [id, def] of Object.entries(EXTRA_PATTERNS) as [string, KitPatternDef][]) {
  if ((STARTER_KIT_PATTERNS as readonly string[]).includes(id)) def.starter = true
  else if (!REWARDED_KIT_IDS.has(id)) def.reserved = true
}

export type KitPatternId = keyof typeof ACHIEVEMENT_PATTERNS | keyof typeof EXTRA_PATTERNS
export const KIT_PATTERN_CATALOG: Readonly<Record<KitPatternId, KitPatternDef>> = { ...ACHIEVEMENT_PATTERNS, ...EXTRA_PATTERNS }

/* ---------------- 贴花 ---------------- */

export type KitDecalDef = {
  name: string
  /** 默认颜色；省略时根据球衣底色自动取对比色。 */
  color?: string
  /** 每段单独以 evenodd 填充：段内的内轮廓形成镂空，段与段之间叠加。 */
  parts: readonly string[]
  reserved?: true
  starter?: true
}

const fan = (n: number, fn: (deg: number, i: number) => string, step = 360 / n, start = 0): string[] =>
  Array.from({ length: n }, (_, i) => fn(start + i * step, i))

function crescent(cx: number, cy: number, r: number, cx2: number, cy2: number, r2: number): string {
  const dx = cx2 - cx
  const dy = cy2 - cy
  const d = Math.hypot(dx, dy)
  const a = (r * r - r2 * r2 + d * d) / (2 * d)
  const h = Math.sqrt(Math.max(0, r * r - a * a))
  const mx = cx + (dx * a) / d
  const my = cy + (dy * a) / d
  const p1: Pt = [mx + (h * dy) / d, my - (h * dx) / d]
  const p2: Pt = [mx - (h * dy) / d, my + (h * dx) / d]
  return `M${pt(p1)}A${r1(r)} ${r1(r)} 0 1 0 ${pt(p2)}A${r1(r2)} ${r1(r2)} 0 1 1 ${pt(p1)}Z`
}

function sword(): Pt[] {
  return [[50, 4], [54, 12], [54, 62], [64, 62], [64, 67], [54, 67], [54, 82], [57, 86], [50, 94], [43, 86], [46, 82], [46, 67], [36, 67], [36, 62], [46, 62], [46, 12]]
}

const dragonSpine = [
  ...bezier([22, 20], [70, 6], [86, 40], [52, 50], 14),
  ...bezier([52, 50], [18, 60], [26, 96], [80, 88], 14).slice(1),
]

const RESERVED_DECALS = {
  kd_tour_shield: { name:'王者盾徽', color:'#eec67c', parts:[
    'M50 2L92 16V48Q90 79 50 98Q10 79 8 48V16Z M50 10L84 22V48Q82 74 50 88Q18 74 16 48V22Z',
    'M22 32L38 45L50 24L62 45L78 32L70 62H30Z M32 67H68V72H32Z',
  ] },
  kd_star: { name: '荣耀之星', parts: [poly(starPts(50, 52, 46, 19))] },
  kd_triple_star: { name: '三星闪耀', parts: [poly(starPts(50, 42, 22, 9)), poly(starPts(18, 60, 15, 6.2)), poly(starPts(82, 60, 15, 6.2))] },
  kd_crown: { name: '王者之冠', parts: [poly([[10, 76], [14, 34], [32, 54], [50, 22], [68, 54], [86, 34], [90, 76]]), rect(11, 81, 78, 9), circle(14, 30, 5), circle(50, 17, 5.5), circle(86, 30, 5)] },
  kd_lightning: { name: '霹雳闪电', parts: [poly([[60, 2], [22, 56], [46, 56], [36, 98], [80, 38], [55, 38], [70, 2]])] },
  kd_flame: { name: '烈焰之心', parts: ['M50 4C58 24 80 34 80 60C80 82 66 96 50 96C34 96 20 82 20 64C20 50 28 42 36 32C36 46 40 52 46 54C42 38 44 20 50 4Z M50 58C55 66 63 71 63 80C63 88 57 92 50 92C43 92 37 88 37 80C37 72 45 68 50 58Z'] },
  kd_wings: { name: '凌空双翼', parts: [
    'M47 42C38 28 20 20 2 24C8 28 12 30 15 33C8 35 5 39 3 43C11 43 17 43 21 45C15 49 11 53 9 58C21 56 31 53 39 51C43 49 46 46 47 42Z',
    'M53 42C62 28 80 20 98 24C92 28 88 30 85 33C92 35 95 39 97 43C89 43 83 43 79 45C85 49 89 53 91 58C79 56 69 53 61 51C57 49 54 46 53 42Z',
    poly([[50, 34], [56, 44], [50, 60], [44, 44]]),
  ] },
  kd_shield: { name: '守护之盾', parts: [
    'M50 6L88 18V46C88 70 72 86 50 96C28 86 12 70 12 46V18Z M50 15L79 25V46C79 64 67 77 50 86C33 77 21 64 21 46V25Z',
    poly([[30, 38], [50, 50], [70, 38], [70, 49], [50, 61], [30, 49]]),
  ] },
  kd_anchor: { name: '远航之锚', parts: [
    `${circle(50, 15, 10)}${circle(50, 15, 5.2)}`,
    rect(46, 25, 8, 62), rect(30, 32, 40, 7),
    'M12 58C14 82 34 95 50 95C66 95 86 82 88 58L96 62L85 46L74 61L80 60C77 76 64 87 50 87C36 87 23 76 20 60L26 61L15 46L4 62Z',
  ] },
  kd_compass: { name: '远征罗盘', parts: [
    poly(Array.from({ length: 16 }, (_, i) => polar(50, 50, i % 2 ? 8 : i % 4 === 0 ? 47 : 28, -90 + i * 22.5))),
    `${circle(50, 50, 34)}${circle(50, 50, 30)}`,
  ] },
  kd_mountain: { name: '巍峨群峰', parts: [`${poly([[4, 86], [34, 32], [45, 50], [62, 16], [96, 86]])}${poly([[62, 22], [69, 35], [65, 33], [61, 38], [57, 33], [55.5, 34.5]])}`, rect(4, 90, 92, 5)] },
  kd_wave: { name: '神奈川巨浪', parts: [
    'M4 84C10 62 28 40 52 33C72 28 90 38 93 54C95 66 86 74 76 72C67 70 64 61 69 55C72 51 77 51 79 54C77 45 67 42 58 46C44 53 40 70 47 84Z',
    waveBand(88, 1.6, 4, 16),
  ] },
  kd_sun: { name: '烈日骄阳', parts: [circle(50, 50, 19), ...fan(12, (a) => poly([polar(50, 50, 24, a - 7), polar(50, 50, 46, a), polar(50, 50, 24, a + 7)]))] },
  kd_moon_star: { name: '新月繁星', parts: [crescent(44, 52, 38, 58, 44, 31), poly(starPts(76, 30, 13, 5.4)), poly(starPts(86, 60, 7, 3))] },
  kd_sakura: { name: '樱花绽放', parts: [
    ...fan(5, (a) => {
      const p = (r: number, d: number): Pt => polar(50, 52, r, a - 90 + d)
      return `M${pt(p(4, 0))}C${pt(p(30, -34))} ${pt(p(48, -16))} ${pt(p(44, -5))}L${pt(p(38, 0))}L${pt(p(44, 5))}C${pt(p(48, 16))} ${pt(p(30, 34))} ${pt(p(4, 0))}Z`
    }),
    circle(50, 52, 5),
  ] },
  kd_lotus: { name: '静谧莲华', parts: [
    leaf([50, 82], 62, 9, -90), leaf([48, 84], 50, 8, -122), leaf([52, 84], 50, 8, -58),
    leaf([46, 86], 38, 7, -152), leaf([54, 86], 38, 7, -28), 'M14 88Q50 100 86 88Q50 94 14 88Z',
  ] },
  kd_laurel: { name: '冠军桂冠', parts: [
    ribbon(Array.from({ length: 15 }, (_, i) => polar(50, 50, 36, 100 + i * 9)), () => 2.4),
    ribbon(Array.from({ length: 15 }, (_, i) => polar(50, 50, 36, 80 - i * 9)), () => 2.4),
    ...fan(6, (a) => leaf(polar(50, 50, 36, a), 17, 4.2, a + 40), 21, 112),
    ...fan(6, (a) => leaf(polar(50, 50, 36, a), 15, 3.8, a + 140), 21, 112),
    ...fan(6, (a) => leaf(polar(50, 50, 36, a), 17, 4.2, a - 40), -21, 68),
    ...fan(6, (a) => leaf(polar(50, 50, 36, a), 15, 3.8, a - 140), -21, 68),
    leaf(polar(50, 50, 36, 232), 15, 4, 300), leaf(polar(50, 50, 36, -52), 15, 4, 240),
  ] },
  kd_eagle: { name: '雄鹰展翅', parts: [
    poly([[50, 28], [42, 24], [26, 18], [2, 16], [12, 26], [4, 30], [16, 36], [8, 42], [22, 46], [18, 52], [34, 52], [41, 58], [43, 78], [36, 92], [50, 86], [64, 92], [57, 78], [59, 58], [66, 52], [82, 52], [78, 46], [92, 42], [84, 36], [96, 30], [88, 26], [98, 16], [74, 18], [58, 24]]),
    poly([[44, 26], [50, 8], [57, 14], [64, 16], [56, 20], [56, 30], [44, 30]]),
  ] },
  kd_phoenix: { name: '浴火凤凰', parts: [
    ...fan(5, (a, i) => leaf([45, 46], 44 - i * 5, 6, a, 0.5), 13, -172),
    ...fan(5, (a, i) => leaf([55, 46], 44 - i * 5, 6, a, 0.5), -13, -8),
    leaf([50, 66], 40, 6.5, -90, 0.55),
    circle(50, 23, 5.5), poly([[54, 21], [62, 24], [54, 26]]),
    leaf([50, 22], 12, 2.2, -120), leaf([50, 22], 12, 2.2, -60),
    ribbon(bezier([50, 62], [36, 74], [60, 84], [44, 98], 18), (t) => 9 * (1 - t) + 1),
    ribbon(bezier([50, 62], [64, 70], [72, 84], [88, 92], 18), (t) => 7 * (1 - t) + 1),
    ribbon(bezier([50, 62], [36, 66], [26, 80], [12, 92], 18), (t) => 7 * (1 - t) + 1),
  ] },
  kd_dragon: { name: '腾云飞龙', parts: [
    ribbon(dragonSpine, (t) => 6 + Math.sin(t * Math.PI) * 8 - t * 5, 3),
    `${poly([[29, 12], [14, 8], [3, 14], [13, 18], [3, 24], [16, 27], [31, 27]])}${circle(17, 14, 1.8)}`,
    poly([[23, 11], [30, 0], [31, 12]]), poly([[16, 9], [17, 0], [22, 10]]),
    ribbon(bezier([7, 24], [1, 33], [10, 40], [3, 49], 10), (t) => 2.2 * (1 - t) + 0.4),
  ] },
  kd_wolf: { name: '孤狼之魂', parts: [
    `${poly([[20, 8], [36, 32], [50, 28], [64, 32], [80, 8], [84, 44], [72, 66], [57, 90], [50, 95], [43, 90], [28, 66], [16, 44]])}${poly([[32, 47], [44, 51], [35, 54]])}${poly([[68, 47], [65, 54], [56, 51]])}${poly([[45, 76], [55, 76], [50, 82]])}`,
  ] },
  kd_lion: { name: '雄狮之王', parts: [
    `${poly(starPts(50, 50, 48, 37, 14))}${circle(50, 52, 27)}`,
    poly([[37, 44], [46, 46], [38, 49]]), poly([[63, 44], [62, 49], [54, 46]]),
    poly([[44, 58], [56, 58], [50, 66]]), 'M41 70Q50 77 59 70Q50 81 41 70Z',
  ] },
  kd_bull: { name: '狂野公牛', parts: [
    `${poly([[33, 34], [67, 34], [63, 70], [55, 86], [45, 86], [37, 70]])}${circle(45, 76, 2.6)}${circle(55, 76, 2.6)}${poly([[40, 46], [47, 50], [41, 52]])}${poly([[60, 46], [59, 52], [53, 50]])}`,
    'M35 38C18 39 6 29 4 10C13 23 23 28 38 30Z', 'M65 38C82 39 94 29 96 10C87 23 77 28 62 30Z',
  ] },
  kd_paw: { name: '猎豹爪印', parts: [blob(50, 66, 22, [1, 0.92, 0.82, 0.92, 1.05, 1.12, 1.05, 0.92]), ellipse(22, 40, 8, 11), ellipse(40, 24, 8.5, 12), ellipse(60, 24, 8.5, 12), ellipse(78, 40, 8, 11)] },
  kd_claw: { name: '利爪撕裂', parts: [28, 47, 66].map((x) => `M${x} 6Q${x + 16} 50 ${x - 8} 94Q${x + 6} 50 ${x} 6Z`) },
  kd_trident: { name: '海神三叉戟', parts: [
    rect(46.5, 30, 7, 66), poly([[50, 2], [57, 16], [53.5, 16], [53.5, 32], [46.5, 32], [46.5, 16], [43, 16]]),
    'M18 12L28 24H25V36Q25 41 31 41H69Q75 41 75 36V24H72L82 12V38Q82 48 70 48H30Q18 48 18 38Z',
  ] },
  kd_swords: { name: '交锋双剑', parts: [poly(rotatePoly(sword(), 50, 50, -38)), poly(rotatePoly(sword(), 50, 50, 38))] },
  kd_trophy: { name: '冠军奖杯', parts: [
    'M28 8H72V22C72 40 62 52 54 54V68H64V76H36V68H46V54C38 52 28 40 28 22Z',
    'M28 14C12 14 10 36 31 41L32 35C20 32 20 20 28 20Z', 'M72 14C88 14 90 36 69 41L68 35C80 32 80 20 72 20Z',
    rect(28, 80, 44, 11),
  ] },
  kd_football: { name: '传奇足球', parts: [
    `${circle(50, 50, 45)}${circle(50, 50, 40)}`,
    poly(starPts(50, 50, 14, 14 * Math.cos(Math.PI / 5), 5).filter((_, i) => i % 2 === 0)),
    ...fan(5, (a) => poly(rotatePoly([[48.6, 36], [51.4, 36], [51.4, 18], [48.6, 18]], 50, 50, a))),
    ...fan(5, (a) => poly(rotatePoly([[40, 12], [60, 12], [56, 6], [44, 6]], 50, 50, a))),
  ] },
  kd_diamond: { name: '璀璨钻石', parts: [
    poly([[26, 26], [40, 26], [34, 38], [12, 38]]), poly([[43, 26], [57, 26], [64, 38], [36, 38]]), poly([[60, 26], [74, 26], [88, 38], [66, 38]]),
    poly([[12, 42], [34, 42], [47, 84]]), poly([[37, 42], [63, 42], [50, 88]]), poly([[66, 42], [88, 42], [53, 84]]),
  ] },
  kd_snowflake: { name: '冰霜雪花', parts: fan(6, (a) => poly(rotatePoly([[48.4, 50], [48.4, 6], [51.6, 6], [51.6, 50]], 50, 50, a)))
    .concat(fan(6, (a) => poly(rotatePoly([[50, 24], [62, 14], [64, 17], [50, 29], [36, 17], [38, 14]], 50, 50, a))))
    .concat([poly(Array.from({ length: 6 }, (_, k) => polar(50, 50, 9, 30 + k * 60)))]) },
  kd_heart: { name: '热血之心', parts: ['M50 90C20 68 6 50 6 32C6 18 18 8 30 8C40 8 46 14 50 22C54 14 60 8 70 8C82 8 94 18 94 32C94 50 80 68 50 90Z'] },
  kd_target: { name: '精准准星', parts: [`${circle(50, 50, 40)}${circle(50, 50, 35)}`, `${circle(50, 50, 23)}${circle(50, 50, 18)}`, circle(50, 50, 6), rect(48.5, 2, 3, 22), rect(48.5, 76, 3, 22), rect(2, 48.5, 22, 3), rect(76, 48.5, 22, 3)] },
  kd_globe: { name: '环球征程', parts: [`${circle(50, 50, 44)}${circle(50, 50, 39.5)}`, `${ellipse(50, 50, 20, 42)}${ellipse(50, 50, 16, 40)}`, rect(8, 48.4, 84, 3.2), rect(14, 30, 72, 2.6), rect(14, 67.4, 72, 2.6), rect(48.4, 8, 3.2, 84)] },
  kd_castle: { name: '王城堡垒', parts: [
    `${poly([[14, 92], [14, 30], [22, 30], [22, 22], [28, 22], [28, 30], [34, 30], [34, 44], [42, 44], [42, 36], [47, 36], [47, 44], [53, 44], [53, 36], [58, 36], [58, 44], [66, 44], [66, 30], [72, 30], [72, 22], [78, 22], [78, 30], [86, 30], [86, 92]])}M42 92V74Q50 62 58 74V92Z${rect(21, 48, 6, 10)}${rect(73, 48, 6, 10)}`,
    poly([[25, 22], [25, 6], [36, 10], [25, 14]]),
  ] },
  kd_hex: { name: '机甲六芒', parts: [
    `${poly(Array.from({ length: 6 }, (_, k) => polar(50, 50, 46, -90 + k * 60)))}${poly(Array.from({ length: 6 }, (_, k) => polar(50, 50, 39, -90 + k * 60)))}`,
    poly([[54, 22], [34, 54], [48, 54], [44, 78], [66, 44], [52, 44]]),
  ] },
  kd_feather: { name: '轻盈之羽', parts: [
    'M50 6C66 22 70 48 60 72L52 80L52 96H48L48 80L40 72C30 48 34 22 50 6Z M49.2 20V78H50.8V20Z',
  ] },
  kd_brawl_arc: { name: '狂乱电弧', parts: [
    'M16 74C24 44 42 24 72 16L62 34L84 28C72 52 54 70 28 84L38 64Z',
    poly([[52, 18], [34, 52], [49, 52], [44, 82], [68, 44], [53, 44]]),
  ] },
} satisfies Record<string, KitDecalDef>

/** 新手赠送的贴花：所有俱乐部默认拥有。 */
export const STARTER_KIT_DECALS = ['kd_star', 'kd_shield', 'kd_lightning'] as const satisfies readonly (keyof typeof RESERVED_DECALS)[]

for (const [id, def] of Object.entries(RESERVED_DECALS) as [string, KitDecalDef][]) {
  if ((STARTER_KIT_DECALS as readonly string[]).includes(id)) def.starter = true
  else if (!REWARDED_KIT_IDS.has(id)) def.reserved = true
}

export const KIT_DECALS: Readonly<Record<keyof typeof RESERVED_DECALS, KitDecalDef>> = RESERVED_DECALS
export type KitDecalId = keyof typeof KIT_DECALS

/** 贴花在球衣上的位置：中心点与尺寸都在 100×100 球衣坐标系里。 */
export const KIT_DECAL_PLACEMENTS = {
  chest: { name: '胸前', cx: 50, cy: 35, size: 26, opacity: 1 },
  badge: { name: '左胸徽章', cx: 62.5, cy: 25, size: 13, opacity: 1 },
  watermark: { name: '大幅暗纹', cx: 50, cy: 57, size: 64, opacity: 0.24 },
  hem: { name: '下摆角标', cx: 35, cy: 80, size: 15, opacity: 1 },
} as const
export type KitDecalPlacement = keyof typeof KIT_DECAL_PLACEMENTS

/** 改色面板的预设色板（另外可用取色器自由选色）。 */
export const KIT_COLOR_SWATCHES = [
  '#ffffff', '#e8e2d0', '#11151c', '#2b3442', '#d4af37', '#f2c94c', '#ff8a3d', '#e63946',
  '#9b1d3a', '#ff6fb1', '#8e5cff', '#3a5ccc', '#2f9bff', '#4dd6e8', '#2fbf71', '#1d6b45',
] as const

const HEX = /^#[\da-f]{6}$/i
export const isKitColor = (value: unknown): value is string => typeof value === 'string' && HEX.test(value)

function luminance(hex: string): number {
  const n = Number.parseInt(hex.slice(1), 16)
  const ch = (v: number): number => {
    const c = v / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * ch((n >> 16) & 255) + 0.7152 * ch((n >> 8) & 255) + 0.0722 * ch(n & 255)
}

function mixHex(a: string, b: string, t: number): string {
  const pa = Number.parseInt(a.slice(1), 16)
  const pb = Number.parseInt(b.slice(1), 16)
  const ch = (shift: number): number => Math.round(((pa >> shift) & 255) * (1 - t) + ((pb >> shift) & 255) * t)
  return `#${((ch(16) << 16) | (ch(8) << 8) | ch(0)).toString(16).padStart(6, '0')}`
}

/** 没有自定义颜色时的花纹 / 贴花默认色：浅色球衣用加深色，深色球衣用提亮色，保证可读。 */
export function autoKitAccent(base: string): string {
  const color = isKitColor(base) ? base : '#34d399'
  return luminance(color) > 0.42 ? mixHex(color, '#0b1220', 0.62) : mixHex(color, '#ffffff', 0.78)
}

/** 默认领口 / 袖口滚边色。 */
export function autoKitTrim(base: string): string {
  const color = isKitColor(base) ? base : '#34d399'
  return luminance(color) > 0.55 ? '#1b2433' : '#f4f7fb'
}
