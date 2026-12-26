import { DETAILED_POSITION_LABELS } from '../game/detailed-positions.ts'
import type { YouthScoutBrief } from '../game/youth.ts'
import { icon, playerPortrait } from './components.ts'
import { attrLabel, esc } from './format.ts'
import { youthStarSummary } from './stars.ts'

export function scoutIdentity(brief: YouthScoutBrief, detail = false): string {
  const { id, name, age, country, position } = brief
  return `<div class="youth-card-id">${playerPortrait(brief, detail ? 56 : 44, { youth: true })}
    <div class="youth-card-title">${detail ? `<h2>${esc(name)}</h2>` : `<button class="name-btn" data-action="detail" data-player="${esc(id)}">${esc(name)}</button>`}
      <small>${age} 岁 · ${esc(country)} · ${DETAILED_POSITION_LABELS[position]} (${position})</small>
    </div>
  </div>`
}

export function scoutFindings(brief: YouthScoutBrief): string {
  const ranges = (hidden: boolean) => brief.ranges.filter(r => r.hidden === hidden).map(r =>
    `<div><dt>${esc(attrLabel(r.key))}</dt><dd class="num-text">${r.lo}–${r.hi}</dd></div>`,
  ).join('')
  return `${youthStarSummary(brief.abilityStars, brief.detailed ? brief.potentialStars : brief.potentialRange, brief.detailed)}
    <p class="hint">球探点评：<b>${esc(attrLabel(brief.strength))}</b>突出，${esc(attrLabel(brief.weakness))}有待加强。</p>
    <h4 class="s7-range-label">${brief.detailed ? '主属性上限' : '部分属性上限'} · 预估</h4>
    <dl class="s7-cap-ranges">${ranges(false)}</dl>
    ${brief.detailed ? `<h4 class="s7-range-label">隐藏属性上限 · 预估</h4><dl class="s7-cap-ranges is-hidden-attr">${ranges(true)}</dl>` : ''}`
}

export function renderScoutDetail(brief: YouthScoutBrief): string {
  const title = brief.detailed ? '详细报告' : '球探初报'
  return `<div class="overlay" data-action="close-detail"><div class="modal profile s7-scout-detail" data-stop="true" role="dialog" aria-modal="true" aria-label="${esc(brief.name)} ${title}">
    <button class="modal-close" data-action="close-detail" aria-label="关闭">${icon('close', 16)}</button>
    <div class="s7-scout-heading">${icon('search', 15)}${title}</div>
    ${scoutIdentity(brief, true)}
    ${scoutFindings(brief)}
    <p class="hint">${brief.detailed ? '' : '金星表示潜力下限，深色星表示待确认的部分。详细调查 36 小时后可确认潜力星级。'}属性区间是对成长上限的估计，不是当前值，也不保证能练到上限。</p>
  </div></div>`
}
