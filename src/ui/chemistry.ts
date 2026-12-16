import type { Player } from '../game/types.ts'
import { CHEMISTRY_PASS_MAX_BONUS, chemistryKey, chemistryOf, chemistryTierLabel } from '../game/chemistry.ts'
import { serverNow } from '../online.ts'
import { game } from './state.ts'
import { esc } from './format.ts'

export function chemistryPartners(player: Player, candidates: Player[] = game.roster): string {
  const now = serverNow()
  const partners = candidates.filter(p => p.id !== player.id)
    .map(partner => ({ partner, value: chemistryOf(game.chemistry, player.id, partner.id, now, game.season.gameDayMs) }))
    .filter(pair => pair.value > 0).sort((a, b) => b.value - a.value).slice(0, 5)
  if (!partners.length) return '<p class="hint">共同上场或参加配合训练后建立默契。</p>'
  return partners.map(({ partner, value }) => {
    const pair = game.chemistry![chemistryKey(player.id, partner.id)]
    const tier = chemistryTierLabel(value)
    return `<div class="row-line"><button class="name-btn" data-action="chemistry-detail" data-player="${esc(partner.id)}">${esc(partner.name)}${tier ? ` <small class="muted">· ${tier}</small>` : ''}</button><span title="共同上场 ${Math.round(pair.minutes)} 分钟；双人传球配合评分最多 +${(CHEMISTRY_PASS_MAX_BONUS * value / 100).toFixed(1)}（传中 85%、长传 60%），在场队友平均默契另提供最高 +4% 实时有效属性">${value.toFixed(1)} <small class="muted">/ 100 · ${Math.round(pair.minutes)} 分钟</small></span></div>`
  }).join('')
}
