import './pitch-card-art.css'
import type { LaneEffect, PitchCardDef } from '../game/events/pitch-cards/types.ts'
import { hashString } from '../game/rng.ts'
import { assetUrl } from './components.ts'
import { esc } from './format.ts'

const portraits = ['ea-field-1', 'eu-field-1', 'lat-field-1', 'af-field-1', 'mena-field-1', 'ea-field-2', 'eu-field-2', 'lat-field-2']
const keepers = ['lat-gk-1', 'eu-gk-1', 'ea-gk-1']
const effectLabels: Record<LaneEffect, string> = {
  solid: '稳定', wing: '边路', center: '中路', team: '配合', rally: '反击',
  press: '压制', shield: '保护', solo: '独守', draw: '抽牌',
}

export function cardPortrait(card: PitchCardDef): string {
  const group = card.pos === 'GK' ? keepers : portraits
  return assetUrl(`assets/portraits/portrait-${group[hashString(card.id) % group.length]}.webp`)
}

// Shared artwork for the hand, collection, and compact pitch tokens.
const ball = '<circle r="22" fill="#fff3d7" stroke="#483221"/><path fill="#493020" stroke="none" d="M0-9 9-3 5 7H-5L-9-3ZM-8-21H8L5-16H-5ZM-21-7-17-14-15-4-21 0ZM21-7 17-14 15-4 21 0ZM-17 14-11 12-5 20ZM17 14 11 12 5 20Z"/><path stroke="#745231" stroke-width="1.6" d="M0-9V-16M9-3 15-4M-9-3-15-4M5 7 11 12M-5 7-11 12"/>'

export function emblem(card: PitchCardDef): string {
  let art: string
  if (card.type === 'shout') {
    if (card.id === 'sh_rest') {
      art = '<path fill="#502d38" d="M48 12H72V26L81 35V85H39V35L48 26Z"/><path fill="#fff1d9" d="M45 9H75V20H45ZM39 49H81V72H39Z"/><path fill="#ac4e40" stroke="none" d="M60 50Q47 67 60 68Q73 67 60 50"/>'
    } else if (card.id === 'sh_tactical_pause' || card.id === 'sh_regroup') {
      art = '<rect x="30" y="12" width="60" height="77" rx="6" fill="#512c38"/><path d="M47 11H73V20H47ZM42 39 52 49M52 39 42 49M43 72Q73 72 73 36M63 44 73 34 82 44"/><circle cx="43" cy="72" r="5" fill="#fff1d9"/>'
    } else {
      art = '<path fill="#552537" d="M31 55H48L56 83H42Z"/><path fill="#ffb492" d="M18 36H42L82 13V77L42 55H18Q7 46 18 36Z"/><path d="M42 36V55M75 19V72" stroke="#893e3a"/><path d="M94 42H111M92 28 104 18M93 57 105 67"/>'
    }
  } else if (card.effect === 'press') {
    art = '<path fill="#604222" d="M60 9 96 22Q96 68 60 91Q24 68 24 22Z"/><path fill="#ffdd8a" stroke="none" d="M60 18 86 28Q84 64 60 80Z"/><path d="M52 29 37 51H52L46 68" stroke-width="5"/>'
  } else if (card.effect === 'team' || card.effect === 'wing') {
    art = '<path d="M23 76Q16 29 77 26" stroke-dasharray="6 7"/><path d="M72 15 88 26 74 39M61 51 77 67M77 51 61 67"/><g transform="translate(28 70) scale(.76)">' + ball + '</g>'
  } else {
    art = '<path d="M12 63 47 29M27 78 67 44M52 80 96 36" stroke-width="6"/><g transform="translate(73 39) rotate(14) scale(1.3)">' + ball + '</g>'
  }
  return `<svg class="pc-emblem" viewBox="0 0 120 100" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="4" stroke-linejoin="round" stroke-linecap="round">${art}</svg>`
}

export function pitchArtwork(card: PitchCardDef) {
  return card.pos ? `<img src="${cardPortrait(card)}" alt="" draggable="false" loading="lazy">` : emblem(card)
}

export function pitchType(card: PitchCardDef) {
  return card.type === 'player' ? '球员' : card.type === 'action' ? '动作' : '喊话'
}

export function effectLabel(card: PitchCardDef): string {
  return effectLabels[card.effect]
}

export function effectBadge(card: PitchCardDef): string {
  const label = effectLabel(card)
  return `<span class="pc-effect pc-effect-${card.effect}">${label}</span>`
}

export function foilCard(card: PitchCardDef, cost = card.cost): string {
  const type = pitchType(card)
  const rank = { common: '普通', rare: '稀有', epic: '史诗' }[card.rarity]
  const art = pitchArtwork(card)
  return `<span class="pc-foil rarity-${card.rarity}" data-foil="${card.id}" data-card-type="${card.type}" data-morph-keep-style>
    <span class="pc-laminate">
      <span class="pc-print" aria-hidden="true">
        <i class="pc-orbit"></i>
        ${art}<i class="pc-diffraction"></i>
      </span>
      <span class="pc-card-copy"><strong>${esc(card.name)}</strong><b><span>战力</span> ${card.power}${effectBadge(card)}</b><span>${esc(card.desc)}</span></span>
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
