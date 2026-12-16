import './pitch-card-art.css'
import { defenderGuardValue } from '../game/events/pitch-cards/engine.ts'
import type { PitchCardDef } from '../game/events/pitch-cards/types.ts'
import { hashString } from '../game/rng.ts'
import { assetUrl } from './components.ts'
import { esc } from './format.ts'

const portraits = ['ea-field-1', 'eu-field-1', 'lat-field-1', 'af-field-1', 'mena-field-1', 'ea-field-2', 'eu-field-2', 'lat-field-2']
const keepers = ['lat-gk-1', 'eu-gk-1', 'ea-gk-1']
const positions = { GK: '门将', DEF: '后卫', MID: '中场', FWD: '前锋' }

export function cardPortrait(card: PitchCardDef): string {
  const group = card.pos === 'GK' ? keepers : portraits
  return assetUrl(`assets/portraits/portrait-${group[hashString(card.id) % group.length]}.webp`)
}

export function emblem(card: PitchCardDef): string {
  const kind = card.actionEffect?.kind
  const motif = card.type === 'shout'
    ? '<path d="M25 40h22L81 21v59L47 61H25Q12 51 25 40ZM34 62l6 19h11l-5-19M90 40q8 10 0 20M98 31q15 20 0 38"/><path d="M48 40v21M73 28v46"/>'
    : kind === 'shot'
      ? '<circle cx="67" cy="48" r="31"/><path d="M40 35l16-9 15 9-5 17-18 1ZM48 53l-1 13 18 12 13-14-12-12M71 35l17-5 9 17-9 14-10 3M56 26l2-7M8 44l25-6M3 58l28-6M16 71l21-5"/>'
      : kind === 'steal' || kind === 'clear_ball'
        ? '<path d="M60 12 95 25Q95 65 60 86Q25 65 25 25ZM60 23v50M38 38l22 12 22-12M42 53l18 11 18-11"/>'
        : '<circle cx="26" cy="73" r="9"/><circle cx="91" cy="72" r="7"/><path d="M26 56Q34 17 84 26M70 12l17 14-19 14M56 49l12 12m0-12L56 61M39 72h6m7 0h6m7 0h6"/>'
  return `<svg class="pc-emblem" viewBox="0 0 120 100" fill="none" stroke="currentColor" stroke-width="4" stroke-linejoin="round" stroke-linecap="round">${motif}</svg>`
}

export function foilCard(card: PitchCardDef, cost = card.cost): string {
  const number = hashString(card.id)
  const type = card.pos ? positions[card.pos] : card.type === 'shout' ? '喊话' : '动作'
  const rank = { common: '普通', rare: '稀有', epic: '史诗' }[card.rarity]
  const guard = defenderGuardValue(card)
  const stat = card.pos === 'GK' ? `扑救 ${card.save}`
    : card.pos ? `战力 ${card.power} · 体能 ${card.stamina}${guard ? ` · 协防+${guard}` : ''}`
      : card.type === 'shout' ? '全队指令' : '赛场动作'
  const art = card.pos
    ? `<img src="${cardPortrait(card)}" alt="" draggable="false" loading="lazy">`
    : emblem(card)
  return `<span class="pc-foil rarity-${card.rarity}" data-foil="${card.id}" data-card-type="${card.type}"${card.pos ? ` data-card-pos="${card.pos}"` : ''} data-morph-keep-style>
    <span class="pc-laminate">
      <span class="pc-print" aria-hidden="true" style="--ink:${number % 360}deg">
        <i class="pc-orbit"></i><i class="pc-etch">${card.pos ?? (card.type === 'action' ? 'ACT' : 'CMD')}</i>
        ${art}<i class="pc-diffraction"></i>
      </span>
      <span class="pc-card-copy"><strong>${esc(card.name)}</strong><b>${stat}</b><span>${esc(card.desc)}</span></span>
      <span class="pc-card-grade">${rank}</span>
    </span>
    <span class="pc-gem ${cost < card.cost ? 'discount' : ''}" aria-label="消耗 ${cost} AP">${cost}</span>
    <span class="pc-role">${type}</span>
  </span>`
}

export function cardTilt(u: number, v: number) {
  const clamp = (n: number) => Math.max(0, Math.min(1, n))
  return { x: 10 - 20 * clamp(v), y: 24 * clamp(u) - 12 }
}

// Measure the stationary holder, not the rotating face.
export function installCardTilt(root: HTMLElement): void {
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
  let current: HTMLElement | undefined
  function reset() {
    current?.removeAttribute('style')
    current = undefined
  }
  function tilt(event: PointerEvent) {
    if (!event.isPrimary || reduced.matches || !(event.target instanceof Element)) return
    const holder = event.target.closest<HTMLElement>('[data-card-tilt]')
    const face = holder?.querySelector<HTMLElement>('.pc-foil')
    if (face !== current) reset()
    if (!holder || !face) return
    const box = holder.getBoundingClientRect()
    const u = (event.clientX - box.left) / box.width
    const v = (event.clientY - box.top) / box.height
    const { x, y } = cardTilt(u, v)
    current = face
    face.style.cssText = `--rx:${x}deg;--ry:${y}deg;--mx:${u * 100}%;--my:${v * 100}%;--shift:${y / 3}px;--lift:-4px`
  }
  root.addEventListener('pointermove', tilt, { passive: true })
  root.addEventListener('pointerdown', tilt, { passive: true })
  root.addEventListener('pointerup', e => { if (e.pointerType !== 'mouse') reset() })
  root.addEventListener('pointercancel', reset)
  root.addEventListener('pointerout', e => {
    if (current && (!(e.relatedTarget instanceof Node) || !current.parentElement?.contains(e.relatedTarget))) reset()
  })
  root.addEventListener('pointerleave', reset)
  window.addEventListener('blur', reset)
}
