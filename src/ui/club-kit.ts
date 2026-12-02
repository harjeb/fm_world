import { kitPattern, kitTemplate, type PublicClubCosmetics } from '../game/club-cosmetics.ts'
import { esc } from './format.ts'

export type ClubKit = Pick<PublicClubCosmetics, 'equippedKitPattern' | 'equippedKitTemplate'>
export type MatchKits = { home: string; away: string; homeCosmetics?: ClubKit; awayCosmetics?: ClubKit }

export function kitBaseOverlay(kit: ClubKit) {
  switch (kit.equippedKitTemplate) {
    case 'kit_royal_gold': return { color: '#101925', opacity: 0.55 }
    case 'kit_night_aurora': return { color: '#080d20', opacity: 0.72 }
    case 'kit_centennial': return { color: '#262020', opacity: 0.24 }
  }
}

export function kitSvgLayers(kit: ClubKit): string {
  const pattern = kitPattern(kit.equippedKitPattern)
  const template = kitTemplate(kit.equippedKitTemplate)
  const base = kitBaseOverlay(kit)
  return `${base ? `<path d="M0 0h100v100H0z" fill="${base.color}" opacity="${base.opacity}"/>` : ''}
    ${template ? `<path d="${template.cut}" fill="${template.trim}" opacity="${kit.equippedKitTemplate === 'kit_split_home' ? 0.78 : 0.9}"/>` : ''}
    ${pattern ? `<path d="${pattern.path}" fill="${pattern.color}" opacity=".66"/>` : ''}`
}

export function jerseyPreview(color: string, kit: ClubKit, id: string, label: string): string {
  const primary = /^#[a-f\d]{6}$/i.test(color) ? color : '#34d399'
  const clipId = `jersey-clip-${esc(id)}`
  const shadeId = `jersey-shade-${esc(id)}`
  const shape = 'M30 8L39 4Q50 18 61 4L70 8 97 21 89 46 74 41 76 94Q50 99 24 94L26 41 11 46 3 21Z'
  const aurora = kit.equippedKitTemplate === 'kit_night_aurora'
  return `<svg class="club-jersey" viewBox="0 0 100 100" role="img" aria-label="${esc(label)}">
    <defs>
      <clipPath id="${clipId}"><path d="${shape}"/></clipPath>
      <linearGradient id="${shadeId}" x2="1" y2="1">
        <stop stop-color="${aurora ? '#74ffe3' : '#fff'}" stop-opacity=".24"/><stop offset=".5" stop-opacity="0"/><stop offset="1" stop-opacity=".26"/>
      </linearGradient>
    </defs>
    <path d="${shape}" fill="${primary}"/>
    <g clip-path="url(#${clipId})">${kitSvgLayers(kit)}<path d="M0 0h100v100H0z" fill="url(#${shadeId})"/></g>
    <path d="M38 5Q50 23 62 5M23 91Q50 96 77 91M9 39l17-4m48 0 17 4" fill="none" stroke="${kitTemplate(kit.equippedKitTemplate)?.trim ?? '#eef5ff'}" stroke-opacity=".83" stroke-width="2.2"/>
    <path d="${shape}" fill="none" stroke="#0c1423" stroke-opacity=".76" stroke-width="1.6"/>
  </svg>`
}

const kitPaths = new Map<string, Path2D>()

/** Overlays the club artwork inside an already clipped jersey or player marker. */
export function paintKitLayers(ctx: CanvasRenderingContext2D, kit: ClubKit | undefined, x: number, y: number, width: number, height: number, opacity = 1): void {
  if (!kit?.equippedKitPattern && !kit?.equippedKitTemplate) return
  const pattern = kitPattern(kit.equippedKitPattern)
  const template = kitTemplate(kit.equippedKitTemplate)
  const base = kitBaseOverlay(kit)
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(width / 100, height / 100)
  if (base) {
    ctx.globalAlpha = opacity * base.opacity
    ctx.fillStyle = base.color
    ctx.fillRect(0, 0, 100, 100)
  }
  const fill = (path: string, color: string, alpha: number) => {
    let drawable = kitPaths.get(path)
    if (!drawable) {
      drawable = new Path2D(path)
      kitPaths.set(path, drawable)
    }
    ctx.globalAlpha = opacity * alpha
    ctx.fillStyle = color
    ctx.fill(drawable)
  }
  if (template) fill(template.cut, template.trim, 0.7)
  if (pattern) fill(pattern.path, pattern.color, 0.66)
  ctx.restore()
}

export function paintKitMarker(ctx: CanvasRenderingContext2D, kit: ClubKit | undefined, x: number, y: number, radius: number): void {
  if (!kit?.equippedKitPattern && !kit?.equippedKitTemplate) return
  ctx.save()
  ctx.clip()
  paintKitLayers(ctx, kit, x - radius, y - radius, radius * 2, radius * 2, 0.62)
  ctx.restore()
}
