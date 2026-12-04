import './kit-showcase.css'
import { jerseyPreview, type ClubKit, type JerseyOptions } from './club-kit.ts'
import { esc, shortName } from './format.ts'

/**
 * 球衣展示位（球员详情、总览、比赛记分牌、聊天名片等）共用的小工具。
 * 球衣都是 SVG 字符串；界面每 30 秒左右整页重绘一次，这里按「颜色 + 球衣外观 + 选项」缓存生成结果，
 * 避免每次重绘都重新拼接整套花纹路径。
 */

const KIT_KEYS = ['equippedKitPattern', 'equippedKitTemplate', 'equippedKitDecal', 'kitDecalPlacement', 'kitPatternColor', 'kitDecalColor', 'kitTrimColor'] as const

/** 只挑出球衣相关的外观字段（ClubLook / 公开外观 / 聊天快照都可以直接传进来）。 */
export function kitOf(source: Partial<ClubKit> | null | undefined): ClubKit {
  const kit: Record<string, unknown> = {}
  if (!source) return kit as ClubKit
  for (const key of KIT_KEYS) {
    const value = (source as Record<string, unknown>)[key]
    if (value != null && value !== '') kit[key] = value
  }
  return kit as ClubKit
}

function hashOf(text: string): string {
  let hash = 2166136261
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(36)
}

/** SVG 内部 clipPath / 渐变 id 只允许 [a-z0-9-]；附带原始 id 的短哈希，避免清洗后撞名。 */
export function kitDomId(raw: string): string {
  const clean = raw.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40)
  return `${clean || 'kit'}-${hashOf(raw)}`
}

const JERSEY_CACHE_LIMIT = 120
const jerseyCache = new Map<string, string>()

/** 带缓存的 jerseyPreview：同一颜色、外观、号码与 id 只生成一次 SVG。 */
export function showcaseJersey(color: string, source: Partial<ClubKit> | null | undefined, id: string, label: string, options: JerseyOptions = {}): string {
  const kit = kitOf(source)
  const domId = kitDomId(id)
  const key = [color, domId, label, JSON.stringify(kit), options.view ?? 'front', options.number ?? '', options.name ?? '', options.compact ? 1 : 0].join('|')
  const hit = jerseyCache.get(key)
  if (hit !== undefined) {
    jerseyCache.delete(key)
    jerseyCache.set(key, hit)
    return hit
  }
  const svg = jerseyPreview(color, kit, domId, label, options)
  jerseyCache.set(key, svg)
  if (jerseyCache.size > JERSEY_CACHE_LIMIT) {
    const oldest = jerseyCache.keys().next().value
    if (oldest !== undefined) jerseyCache.delete(oldest)
  }
  return svg
}

/** 测试用：当前缓存条目数。 */
export function showcaseJerseyCacheSize(): number {
  return jerseyCache.size
}

/** 背号上方的名字：优先英文名去掉名字（De Bruyne / Messi），过长取最后一段；没有英文名用中文简称。 */
export function jerseyBackName(player: { name: string; enName?: string }): string {
  const en = (player.enName ?? '').trim()
  if (en && /^[\x20-\x7e\u00c0-\u024f]+$/.test(en)) {
    const parts = en.split(/\s+/)
    const surname = parts.length > 1 ? parts.slice(1).join(' ') : en
    return surname.length > 12 ? parts[parts.length - 1] : surname
  }
  return shortName(player.name).slice(0, 6)
}

/** 球员详情：背面球衣（姓名 + 号码）+ 所属俱乐部名。 */
export function playerBackJersey(player: { id: string; name: string; enName?: string; number?: number }, look: { color: string; name: string } & Partial<ClubKit>): string {
  const number = Number.isFinite(player.number) && (player.number ?? 0) > 0 ? player.number : undefined
  const svg = showcaseJersey(look.color, look, `profile-${player.id}`, `${look.name} 球衣 · ${player.name}${number ? ` ${number} 号` : ''}`, number ? {
    view: 'back',
    number,
    name: jerseyBackName(player),
  } : { view: 'front' })
  return `<figure class="kit-show kit-show-profile">${svg}<figcaption title="${esc(look.name)}">${esc(look.name)}</figcaption></figure>`
}

export type KitSide = { color: string; kit?: Partial<ClubKit> | null; name: string }

/** 对阵卡：主客队正面球衣并排（颜色由调用方给出，需与球场 2D 颜色一致）。 */
export function kitDuel(home: KitSide, away: KitSide, idPrefix: string, center = ''): string {
  return `<div class="kit-show kit-show-duel" role="group" aria-label="双方球衣">
    <span class="kit-show-side home">${showcaseJersey(home.color, home.kit, `${idPrefix}-home`, `${home.name} 球衣`)}</span>
    ${center}
    <span class="kit-show-side away">${showcaseJersey(away.color, away.kit, `${idPrefix}-away`, `${away.name} 球衣`)}</span>
  </div>`
}

/** 队徽右下角的小球衣角标（记分牌等空间紧张的位置）。 */
export function crestWithKit(crestHtml: string, side: KitSide, id: string): string {
  return `<span class="kit-show kit-show-crest">${crestHtml}<span class="kit-show-badge">${showcaseJersey(side.color, side.kit, id, `${side.name} 球衣`, { compact: true })}</span></span>`
}

/** 卡片里的小号正面球衣（俱乐部名片、总览抬头等）。 */
export function miniJersey(side: KitSide, id: string, className = ''): string {
  return `<span class="kit-show kit-show-mini${className ? ` ${className}` : ''}">${showcaseJersey(side.color, side.kit, id, `${side.name} 球衣`)}</span>`
}
