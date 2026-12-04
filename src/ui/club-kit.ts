import { kitDecal, kitPattern, kitTemplate, KIT_DECAL_PLACEMENTS, type PublicClubCosmetics } from '../game/club-cosmetics.ts'
import { autoKitAccent, autoKitTrim, isKitColor, type KitDecalDef, type KitPatternDef } from '../game/kit-catalog.ts'
import { esc } from './format.ts'

export type ClubKit = Pick<PublicClubCosmetics,
  'equippedKitPattern' | 'equippedKitTemplate' | 'equippedKitDecal' | 'kitDecalPlacement' | 'kitPatternColor' | 'kitDecalColor' | 'kitTrimColor'>
export type MatchKits = { home: string; away: string; homeCosmetics?: ClubKit; awayCosmetics?: ClubKit }

const FALLBACK_BASE = '#34d399'

export function kitBaseOverlay(kit: ClubKit) {
  switch (kit.equippedKitTemplate) {
    case 'kit_royal_gold': return { color: '#101925', opacity: 0.55 }
    case 'kit_night_aurora': return { color: '#080d20', opacity: 0.72 }
    case 'kit_centennial': return { color: '#262020', opacity: 0.24 }
  }
}

function mix(a: string, b: string, t: number): string {
  const pa = Number.parseInt(a.slice(1), 16)
  const pb = Number.parseInt(b.slice(1), 16)
  const ch = (shift: number) => Math.round(((pa >> shift) & 255) * (1 - t) + ((pb >> shift) & 255) * t)
  return `#${((ch(16) << 16) | (ch(8) << 8) | ch(0)).toString(16).padStart(6, '0')}`
}

/** 判断球衣上是否有任何自定义美术（花纹 / 模板 / 贴花）。 */
export function hasKitArt(kit: ClubKit | undefined): boolean {
  return !!(kit?.equippedKitPattern || kit?.equippedKitTemplate || kit?.equippedKitDecal)
}

type ResolvedKit = {
  /** 球衣底色（叠加模板压暗后的实际观感色，用于自动配色）。 */
  tone: string
  overlay?: { color: string; opacity: number }
  template?: { cut: string; trim: string; opacity: number }
  pattern?: { def: KitPatternDef; color: string; opacity: number }
  decal?: { def: KitDecalDef; color: string; cx: number; cy: number; size: number; opacity: number }
  trim: string
}

export function resolveKit(color: string, kit: ClubKit | undefined): ResolvedKit {
  const base = isKitColor(color) ? color : FALLBACK_BASE
  const overlay = kit ? kitBaseOverlay(kit) : undefined
  const tone = overlay ? mix(base, overlay.color, overlay.opacity) : base
  const template = kitTemplate(kit?.equippedKitTemplate)
  const patternDef = kitPattern(kit?.equippedKitPattern)
  const decalDef = kitDecal(kit?.equippedKitDecal)
  const placement = KIT_DECAL_PLACEMENTS[kit?.kitDecalPlacement ?? 'chest'] ?? KIT_DECAL_PLACEMENTS.chest
  const accent = autoKitAccent(tone)
  return {
    tone,
    overlay,
    template: template && { cut: template.cut, trim: template.trim, opacity: kit?.equippedKitTemplate === 'kit_split_home' ? 0.78 : 0.9 },
    pattern: patternDef && { def: patternDef, color: kit?.kitPatternColor ?? patternDef.color ?? accent, opacity: patternDef.opacity ?? (patternDef.color ? 0.66 : 0.82) },
    decal: decalDef && { def: decalDef, color: kit?.kitDecalColor ?? decalDef.color ?? accent, ...placement },
    trim: kit?.kitTrimColor ?? template?.trim ?? autoKitTrim(tone),
  }
}

/* ---------------- SVG ---------------- */

const patternSvg = (r: ResolvedKit): string => {
  const p = r.pattern
  if (!p) return ''
  return p.def.stroke
    ? `<path d="${p.def.path}" fill="none" stroke="${p.color}" stroke-width="${p.def.stroke}" stroke-linecap="round" stroke-linejoin="round" opacity="${p.opacity}"/>`
    : `<path d="${p.def.path}" fill="${p.color}" opacity="${p.opacity}"/>`
}

export function decalSvg(def: KitDecalDef, color: string, cx = 50, cy = 50, size = 100, opacity = 1): string {
  const s = size / 100
  return `<g transform="translate(${cx - size / 2} ${cy - size / 2}) scale(${s})" fill="${color}" fill-rule="evenodd" opacity="${opacity}">${def.parts.map((d) => `<path d="${d}"/>`).join('')}</g>`
}

/** 队徽珐琅层等小面积场景：只叠加底色压暗 + 模板 + 花纹（不含贴花）。 */
export function kitSvgLayers(kit: ClubKit, color = FALLBACK_BASE): string {
  const r = resolveKit(color, kit)
  return `${r.overlay ? `<path d="M0 0h100v100H0z" fill="${r.overlay.color}" opacity="${r.overlay.opacity}"/>` : ''}
    ${r.template ? `<path d="${r.template.cut}" fill="${r.template.trim}" opacity="${r.template.opacity}"/>` : ''}
    ${patternSvg(r)}`
}

/* 球衣轮廓（100×100）：衣身 + 两袖分开绘制，便于做袖口、肩缝与明暗。 */
const BODY = 'M32 8.5L40 5Q50 12.5 60 5L68 8.5C71 10 73 13 74 18L74.5 40C74.5 58 75.5 76 77 93Q50 98.5 23 93C24.5 76 25.5 58 25.5 40L26 18C27 13 29 10 32 8.5Z'
const SLEEVE_L = 'M32 8.5C22 11 12 16 3.5 23L12 46C17 44 21.5 42.5 25.5 41L26 18C27 13 29 10 32 8.5Z'
const SLEEVE_R = 'M68 8.5C78 11 88 16 96.5 23L88 46C83 44 78.5 42.5 74.5 41L74 18C73 13 71 10 68 8.5Z'
const OUTLINE = 'M40 5Q50 12.5 60 5L68 8.5C78 11 88 16 96.5 23L88 46C83 44 78.5 42.5 74.5 41C74.5 58 75.5 76 77 93Q50 98.5 23 93C24.5 76 25.5 58 25.5 41C21.5 42.5 17 44 12 46L3.5 23C12 16 22 11 32 8.5Z'
const CUFFS = 'M96.5 23L88 46L83.9 44.4L92.3 21.5Z M3.5 23L12 46L16.1 44.4L7.7 21.5Z'
const HEM = 'M23.3 90.2Q50 95.6 76.7 90.2L77 93Q50 98.5 23 93Z'
const NECK_INNER = 'M40 5Q50 12.5 60 5Q50 8.4 40 5Z'
const COLLAR_FRONT = 'M39.2 5.3Q50 14.6 60.8 5.3'
const COLLAR_BACK = 'M39.2 5.3Q50 9.4 60.8 5.3'
const COLLAR_POLO = 'M38.5 4.6L50 13.4L45.6 19.6L35.4 9.4Z M61.5 4.6L50 13.4L54.4 19.6L64.6 9.4Z'
const FOLDS = 'M35 52Q37.5 72 34 92 M66 50Q63 70 66.5 91 M44 62Q46 78 43 93 M17 30Q20 37 19.5 43.5 M83 30Q80 37 80.5 43.5'
const SEAMS = 'M26 18L25.5 41 M74 18L74.5 41'

export type JerseyOptions = {
  view?: 'front' | 'back'
  /** 背面视图的球员号码 / 姓名。 */
  number?: number | string
  name?: string
  /** 精简模式（小尺寸战术板 token）：去掉褶皱高光等细节。 */
  compact?: boolean
}

function jerseyInner(color: string, kit: ClubKit, id: string, options: JerseyOptions = {}): string {
  const r = resolveKit(color, kit)
  const base = isKitColor(color) ? color : FALLBACK_BASE
  const back = options.view === 'back'
  const clipId = `jc-${id}`
  const shadeId = `js-${id}`
  const glowId = `jg-${id}`
  const aurora = kit.equippedKitTemplate === 'kit_night_aurora'
  const polo = kit.equippedKitTemplate === 'kit_retro_collar' || kit.equippedKitTemplate === 'kit_centennial'
  const ink = r.trim
  const decal = r.decal && (!back || r.decal.size >= 60)
    ? decalSvg(r.decal.def, r.decal.color, r.decal.cx, back ? 50 : r.decal.cy, r.decal.size, r.decal.opacity) : ''
  const numberText = back && options.number != null && options.number !== ''
    ? `${options.name ? `<text x="50" y="27" text-anchor="middle" font-size="8.5" font-weight="800" letter-spacing=".6" fill="${ink}" stroke="${r.tone}" stroke-width=".6" paint-order="stroke">${esc(options.name.toUpperCase().slice(0, 12))}</text>` : ''}
       <text x="50" y="${options.name ? 71 : 66}" text-anchor="middle" font-size="${options.name ? 40 : 46}" font-weight="900" fill="${ink}" stroke="${r.tone}" stroke-width="1.2" paint-order="stroke">${esc(String(options.number))}</text>`
    : ''
  return `<defs>
      <clipPath id="${clipId}"><path d="${BODY}"/><path d="${SLEEVE_L}"/><path d="${SLEEVE_R}"/></clipPath>
      <linearGradient id="${shadeId}" x1="0" x2="1" y1="0" y2="0">
        <stop offset="0" stop-color="#000" stop-opacity=".28"/><stop offset=".26" stop-color="#000" stop-opacity="0"/>
        <stop offset=".46" stop-color="#fff" stop-opacity=".1"/><stop offset=".62" stop-color="#fff" stop-opacity="0"/>
        <stop offset=".78" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".3"/>
      </linearGradient>
      <radialGradient id="${glowId}" cx=".42" cy=".22" r=".7">
        <stop offset="0" stop-color="${aurora ? '#74ffe3' : '#fff'}" stop-opacity="${aurora ? '.22' : '.16'}"/><stop offset="1" stop-color="#fff" stop-opacity="0"/>
      </radialGradient>
    </defs>
    <path d="${OUTLINE}" fill="${base}"/>
    <g clip-path="url(#${clipId})">
      ${r.overlay ? `<path d="M0 0h100v100H0z" fill="${r.overlay.color}" opacity="${r.overlay.opacity}"/>` : ''}
      ${r.template ? `<path d="${r.template.cut}" fill="${r.template.trim}" opacity="${r.template.opacity}"/>` : ''}
      ${patternSvg(r)}
      ${decal}
      <path d="${SLEEVE_L}" fill="#000" opacity=".07"/><path d="${SLEEVE_R}" fill="#000" opacity=".07"/>
      <path d="M0 0h100v100H0z" fill="url(#${shadeId})"/>
      <path d="M0 0h100v100H0z" fill="url(#${glowId})"/>
      ${options.compact ? '' : `<path d="${FOLDS}" fill="none" stroke="#000" stroke-opacity=".09" stroke-width="1.4" stroke-linecap="round"/>`}
      <path d="${CUFFS}" fill="${r.trim}"/>
      <path d="${HEM}" fill="${r.trim}" opacity=".9"/>
      ${numberText}
    </g>
    ${back ? '' : `<path d="${NECK_INNER}" fill="#000" opacity=".38"/>`}
    ${polo && !back
      ? `<path d="${COLLAR_POLO}" fill="${r.trim}" stroke="#0c1423" stroke-opacity=".35" stroke-width=".6"/><path d="M48.7 13.4h2.6v9h-2.6z" fill="#0c1423" opacity=".22"/>`
      : `<path d="${back ? COLLAR_BACK : COLLAR_FRONT}" fill="none" stroke="${r.trim}" stroke-width="2.8" stroke-linecap="round"/>`}
    <path d="${SEAMS}" fill="none" stroke="#0c1423" stroke-opacity=".18" stroke-width=".8"/>
    <path d="${OUTLINE}" fill="none" stroke="#0c1423" stroke-opacity=".78" stroke-width="${options.compact ? 2.6 : 1.5}" stroke-linejoin="round"/>`
}

export function jerseyPreview(color: string, kit: ClubKit, id: string, label: string, options: JerseyOptions = {}): string {
  return `<svg class="club-jersey" viewBox="0 0 100 100" role="img" aria-label="${esc(label)}">${jerseyInner(color, kit, esc(id), options)}</svg>`
}

/**
 * 战术板等需要重复出现十余次的小球衣：先输出一次 <symbol>，每个球员用 <use> 引用，
 * 避免同一套花纹路径在 DOM 里重复几十份。
 */
export function jerseySymbol(symbolId: string, color: string, kit: ClubKit): string {
  const id = esc(symbolId)
  return `<svg class="kit-symbols" aria-hidden="true" focusable="false" width="0" height="0" style="position:absolute;width:0;height:0;overflow:hidden"><symbol id="${id}" viewBox="0 0 100 100">${jerseyInner(color, kit, id, { compact: true })}</symbol></svg>`
}

export function jerseyToken(symbolId: string, color: string, kit: ClubKit, label: string | number): string {
  const r = resolveKit(color, kit)
  const chestDecal = r.decal && r.decal.size < 60 && r.decal.cy < 50
  return `<svg class="kit-token" viewBox="0 0 100 100" aria-hidden="true"><use href="#${esc(symbolId)}"/><text x="50" y="${chestDecal ? 80 : 68}" text-anchor="middle" font-size="${chestDecal ? 30 : 36}" font-weight="900" fill="${r.trim}" stroke="${r.tone}" stroke-width="5" stroke-linejoin="round" paint-order="stroke">${esc(String(label))}</text></svg>`
}

/* ---------------- Canvas ---------------- */

const kitPaths = new Map<string, Path2D>()
const path2d = (d: string): Path2D => {
  let drawable = kitPaths.get(d)
  if (!drawable) {
    drawable = new Path2D(d)
    kitPaths.set(d, drawable)
  }
  return drawable
}

export type PaintKitOptions = { base?: string; decal?: boolean }

/** Overlays the club artwork inside an already clipped jersey or player marker. */
export function paintKitLayers(ctx: CanvasRenderingContext2D, kit: ClubKit | undefined, x: number, y: number, width: number, height: number, opacity = 1, options: PaintKitOptions = {}): void {
  if (!hasKitArt(kit)) return
  const r = resolveKit(options.base ?? FALLBACK_BASE, kit)
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(width / 100, height / 100)
  if (r.overlay) {
    ctx.globalAlpha = opacity * r.overlay.opacity
    ctx.fillStyle = r.overlay.color
    ctx.fillRect(0, 0, 100, 100)
  }
  if (r.template) {
    ctx.globalAlpha = opacity * 0.7
    ctx.fillStyle = r.template.trim
    ctx.fill(path2d(r.template.cut))
  }
  if (r.pattern) {
    ctx.globalAlpha = opacity * r.pattern.opacity
    if (r.pattern.def.stroke) {
      ctx.strokeStyle = r.pattern.color
      ctx.lineWidth = r.pattern.def.stroke
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      ctx.stroke(path2d(r.pattern.def.path))
    } else {
      ctx.fillStyle = r.pattern.color
      ctx.fill(path2d(r.pattern.def.path))
    }
  }
  if (r.decal && options.decal) {
    const { def, color, cx, cy, size } = r.decal
    ctx.globalAlpha = opacity * r.decal.opacity
    ctx.fillStyle = color
    ctx.translate(cx - size / 2, cy - size / 2)
    ctx.scale(size / 100, size / 100)
    for (const part of def.parts) ctx.fill(path2d(part), 'evenodd')
  }
  ctx.restore()
}

export function paintKitMarker(ctx: CanvasRenderingContext2D, kit: ClubKit | undefined, x: number, y: number, radius: number, base?: string): void {
  if (!kit?.equippedKitPattern && !kit?.equippedKitTemplate) return
  ctx.save()
  ctx.clip()
  paintKitLayers(ctx, kit, x - radius, y - radius, radius * 2, radius * 2, 0.62, { base })
  ctx.restore()
}
