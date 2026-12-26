import { esc } from './format.ts'
import './stars.css'
import { youthStars } from '../game/youth-rating.ts'
export { youthStars } from '../game/youth-rating.ts'

function ratingIcons(stateAt: (index: number) => string): string {
  const icons = Array.from({ length: 5 }, (_, index) =>
    `<span class="rating-star rating-star--${stateAt(index)}" aria-hidden="true">★</span>`,
  ).join('')
  return `<span class="rating-stars" aria-hidden="true">${icons}</span>`
}

/** Shared five-star display. Namespaced states must never inherit the global .empty panel. */
export function starRating(value: number, label = '', showNumber = false): string {
  const stars = Number.isFinite(value) ? Math.max(0, Math.min(5, Math.round(value * 2) / 2)) : 0
  const icons = ratingIcons(index => stars >= index + 1 ? 'full' : stars >= index + 0.5 ? 'half' : 'empty')
  return `<span class="star-rating" role="img" aria-label="${esc(label ? `${label}：` : '')}${stars.toFixed(1)} 星（满分 5 星）">${icons}${showNumber ? `<b class="rating-number" aria-hidden="true">${stars.toFixed(1)}</b>` : ''}</span>`
}

function estimatedPotential({ lo, hi }: { lo: number; hi: number }): string {
  const icons = ratingIcons(index => {
    if (lo >= index + 1) return 'full'
    if (lo > index) return 'gold-unknown'
    if (hi >= index + 1) return 'unknown'
    if (hi > index) return 'unknown-outline'
    return 'outline'
  })
  const range = esc(`${lo}～${hi} 星`)
  return `<span class="star-rating youth-potential-range" role="img" aria-label="预估潜力：${range}" title="${range} · 金色为下限，深色部分待确认，空心超出预估上限">${icons}</span>`
}

export function youthRatingSummary(currentCA: number, ceiling: number): string {
  return youthStarSummary(youthStars(currentCA), youthStars(Math.max(currentCA, ceiling)))
}

export function youthStarSummary(ability: number, potential: number | { lo: number; hi: number }, showNumber = false): string {
  const rating = typeof potential === 'number'
    ? starRating(potential, '潜力', showNumber)
    : estimatedPotential(potential)
  return `<div class="youth-ratings">
    <div><span class="youth-rating-label">当前能力</span>${starRating(ability, '当前能力')}</div>
    <div><span class="youth-rating-label">${typeof potential === 'number' ? '潜力' : '预估潜力'}</span>${rating}</div>
  </div>`
}
