import {
  canChooseStyleImprint,
  readStyleImprint,
  STYLE_IMPRINT_ACTION_HINTS,
  STYLE_IMPRINT_EFFECT_HINTS,
  STYLE_IMPRINT_GOLD_XP,
  STYLE_IMPRINT_GROUPS,
  STYLE_IMPRINT_MAX_XP,
  STYLE_IMPRINT_SEASON,
  styleImprintRoute,
  styleImprintTier,
  type StyleImprint,
  type StyleImprintGain,
  type StyleImprintId,
} from '../game/style-imprint.ts'
import { ROUTE_LABELS } from '../game/data/events.ts'
import type { Player } from '../game/types.ts'
import { isYouthTrainee } from '../game/youth.ts'
import { routeLabel, tag } from './components.ts'
import { esc } from './format.ts'
import { tipAttrs } from './tooltip.ts'

type ImprintOwner = Pick<Player, 'styleImprint'> & Partial<Pick<Player, 'routeId'>>

export function styleImprintTierLabel(xp: number): string {
  const tier = styleImprintTier(xp)
  return tier === 'rainbow' ? '彩色（满级）' : tier === 'gold' ? '金色' : '修习中'
}

/** 统一进度口径：未满 80 看金色门槛，80 以后看彩色门槛，240 封顶。 */
export function styleImprintProgressText(value: unknown): string {
  const imprint = readStyleImprint(value)
  if (!imprint) return ''
  if (imprint.xp >= STYLE_IMPRINT_MAX_XP) return `${STYLE_IMPRINT_MAX_XP}/${STYLE_IMPRINT_MAX_XP} 彩（满级）`
  if (imprint.xp >= STYLE_IMPRINT_GOLD_XP) return `${imprint.xp}/${STYLE_IMPRINT_MAX_XP} → 彩`
  return `${imprint.xp}/${STYLE_IMPRINT_GOLD_XP} → 金`
}

export function styleImprintSummary(player: ImprintOwner): string {
  const imprint = readStyleImprint(player.styleImprint)
  if (!imprint) {
    return player.routeId && ROUTE_LABELS[player.routeId] ? `${tag('旧卡银色基线', 'dim')} ${routeLabel(player.routeId)}` : ''
  }
  const tier = styleImprintTier(imprint.xp)
  const label = `《${styleImprintRoute(imprint.id).name}》 · ${styleImprintTierLabel(imprint.xp)}`
  return `${tag(`${label} ${styleImprintProgressText(imprint)}`, tier === 'gold' ? 'gold' : tier === 'rainbow' ? 'skill-rainbow' : '')}`
}

/** 表格里的精简标签，保留名称、品级和下一档进度。 */
export function styleImprintTableTag(player: ImprintOwner): string {
  const imprint = readStyleImprint(player.styleImprint)
  if (!imprint) return player.routeId && ROUTE_LABELS[player.routeId] ? tag(`旧卡银色 · ${esc(ROUTE_LABELS[player.routeId])}`, 'dim') : '<span class="muted small">未选</span>'
  const tier = styleImprintTier(imprint.xp)
  const tierLabel = tier === 'rainbow' ? '彩（满级）' : tier === 'gold' ? '金' : '修习中'
  const progress = tier === 'rainbow' ? `${STYLE_IMPRINT_MAX_XP}/${STYLE_IMPRINT_MAX_XP}` : styleImprintProgressText(imprint)
  return tag(`${styleImprintRoute(imprint.id).name} · ${tierLabel} ${progress}`, tier === 'gold' ? 'gold' : tier === 'rainbow' ? 'skill-rainbow' : 'dim')
}

/** 交易成交提示里的纯文本，明确随人保留的路线和进度。 */
export function styleImprintNotice(player: ImprintOwner): string {
  const imprint = readStyleImprint(player.styleImprint)
  if (!imprint) return ''
  const name = styleImprintRoute(imprint.id).name
  const tier = styleImprintTier(imprint.xp)
  return `随人保留《${name}》${tier === 'rainbow' ? '彩色（满级）' : tier === 'gold' ? '金色' : '修习中'} ${styleImprintProgressText(imprint)}`
}

const actionHints = STYLE_IMPRINT_ACTION_HINTS
const effectHints = STYLE_IMPRINT_EFFECT_HINTS

function imprintStatusLine(imprint: StyleImprint): string {
  const tier = styleImprintTier(imprint.xp)
  if (tier === 'rainbow') return `七彩满级 ${STYLE_IMPRINT_MAX_XP}/${STYLE_IMPRINT_MAX_XP} XP（+5.5 满档生效 · 身价 +6%）`
  if (tier === 'gold') return `黄金已激活 ${imprint.xp}/${STYLE_IMPRINT_MAX_XP} XP（+4.5 生效中 · 身价 +3%，距七彩差 ${STYLE_IMPRINT_MAX_XP - imprint.xp} XP）`
  return `修习中 ${imprint.xp}/${STYLE_IMPRINT_GOLD_XP} XP（满 80 升金后开始生效，还差 ${STYLE_IMPRINT_GOLD_XP - imprint.xp} XP）`
}

export function imprintEffect(id: StyleImprintId): string {
  return `${actionHints[id]} ${effectHints[id]}`
}

function imprintDescription(id: StyleImprintId, imprint?: StyleImprint): string {
  const route = styleImprintRoute(id)
  const tier = imprint ? styleImprintTier(imprint.xp) : null
  const lines: string[] = []
  if (imprint) lines.push(`当前进度：${imprintStatusLine(imprint)}`)
  lines.push(`${route.name}：${actionHints[id]}`)
  lines.push(`专项加成：${effectHints[id]}`)
  lines.push(
    tier === 'learning'
      ? '提升幅度：修习期（0–79）暂不加实战评分；达到 80 升金即开始生效。'
      : '提升幅度：仅在触发瞬间为对应动作叠加临时属性评分，升金/升彩另 +3% / +6% 身价。',
  )
  lines.push(`经验规则：正式联赛/杯赛（含外租）出场 ≥45 分钟保底 +8 XP（≥5 分钟 +5），成功做出该动作 +${route.xpPerAction} XP，单场封顶 20 XP；80 升金、240 满级七彩。`)
  lines.push('机制说明：不增加面板 CA 与常驻属性，不占 4+2 技能槽，也不额外占用 FFP 工资帽。')
  return lines.join('\n')
}

export function styleImprintConfirmMessage(player: Player, id: StyleImprintId): string {
  const warning = player.styleImprint ? '更换后当前烙印经验与金/彩进度将全部清 0。' : player.routeId ? '选定后，旧卡的银色烙印不再生效。' : ''
  return `为「${player.name}」选择《${styleImprintRoute(id).name}》？\n\n${imprintDescription(id)}${warning ? `\n\n${warning}` : ''}`
}

function imprintMenu(player: Player, reason: string): string {
  const imprint = readStyleImprint(player.styleImprint)
  const label = imprint ? `${styleImprintRoute(imprint.id).name}${canChooseStyleImprint(player, imprint.id) ? '' : '（当前，位置不足 85）'}` : '选择风格烙印'
  const groups = STYLE_IMPRINT_GROUPS.map(({ label: group, routes }) => {
    const options = routes.filter(([id]) => canChooseStyleImprint(player, id)).map(([id, name]) => {
      return `<button type="button" class="imprint-menu-option" data-action="style-imprint-select" data-player="${esc(player.id)}" data-imprint="${id}"><strong>${name}${imprint?.id === id ? ' · 当前' : ''}</strong><span>${esc(effectHints[id])}</span><small>${esc(actionHints[id])}</small></button>`
    }).join('')
    return options ? `<div class="imprint-menu-group"><div class="imprint-menu-heading">${group}</div>${options}</div>` : ''
  }).join('')
  const tier = imprint ? styleImprintTier(imprint.xp) : null
  const tierClass = tier === 'rainbow' ? ' is-rainbow' : tier === 'gold' ? ' is-gold' : ''
  const tipBadge = imprint ? `${styleImprintRoute(imprint.id).name} · ${styleImprintTierLabel(imprint.xp)}` : ''
  const tipTone = tier === 'rainbow' ? 'rainbow' : tier === 'gold' ? 'gold' : 'info'
  return `<div class="imprint-menu-wrap"><button type="button" class="imprint-menu-trigger${tierClass}" data-action="style-imprint-menu" data-style-imprint-player="${esc(player.id)}" aria-label="为${esc(player.name)}选择风格烙印" ${reason ? 'disabled' : ''}>${imprint ? `<span class="imprint-menu-label" ${tipAttrs('风格烙印说明', imprintDescription(imprint.id, imprint), { details: true, tone: tipTone, badge: tipBadge })}>${esc(label)}</span>` : esc(label)} <span aria-hidden="true">▾</span></button><div class="imprint-menu" popover="auto" data-morph-keep-style role="group" aria-label="可选风格烙印">${groups}</div></div>`
}

function hasEligibleImprint(player: Player): boolean {
  return STYLE_IMPRINT_GROUPS.some(group => canChooseStyleImprint(player, group.routes[0][0]))
}

export function renderStyleImprintInline(player: Player, season: number, locked: boolean): string {
  const reason = season < STYLE_IMPRINT_SEASON ? '第 5 赛季开放' : isYouthTrainee(player) ? '正式提拔后可选择' : locked ? '比赛进行中或阵容锁定时不可更换' : !hasEligibleImprint(player) ? '没有熟练度达到 85 的位置' : ''
  const imprint = readStyleImprint(player.styleImprint)
  const tier = imprint ? styleImprintTier(imprint.xp) : null
  const tierClass = tier === 'rainbow' ? ' is-rainbow' : tier === 'gold' ? ' is-gold' : ''
  const summary = imprint ? `${styleImprintTierLabel(imprint.xp)} · ${styleImprintProgressText(imprint)}` : styleImprintTableTag(player)
  return `<div class="imprint-inline"${reason ? ` title="${esc(reason)}"` : ''}>
    ${imprintMenu(player, reason)}
    <small class="imprint-inline-progress${tierClass}">${imprint ? summary : reason ? esc(reason) : summary}${reason && imprint ? ` · ${esc(reason)}` : ''}</small>
  </div>`
}

export function renderStyleImprintPicker(player: Player, locked: boolean): string {
  const imprint = readStyleImprint(player.styleImprint)
  const noEligible = !hasEligibleImprint(player)
  const threshold = imprint && imprint.xp >= STYLE_IMPRINT_GOLD_XP ? STYLE_IMPRINT_MAX_XP : STYLE_IMPRINT_GOLD_XP
  const legacy = !imprint && player.routeId && ROUTE_LABELS[player.routeId] ? `<p>${tag('旧卡银色基线', 'dim')} ${routeLabel(player.routeId)} <small class="muted">未选定新烙印前仍按旧卡效果触发</small></p>` : ''
  const progress = imprint
    ? `<div class="imprint-progress">${styleImprintSummary(player)} <progress value="${imprint.xp}" max="${threshold}" aria-label="风格烙印经验"></progress> <small>${styleImprintProgressText(imprint)}</small></div>`
    : legacy
  const warning = imprint
    ? '更换后当前烙印经验与金/彩进度将全部清 0。'
    : player.routeId ? '选定新烙印后，旧卡银色基线不再生效，经验从 0 开始。' : '正式比赛出场可累计烙印经验，经验随球员保留，换卡不受影响。'
  return `<section class="style-imprint-picker" aria-label="风格烙印">
    <h3>风格烙印</h3>
    ${progress || '<p class="hint">尚未选择风格烙印。</p>'}
    <div class="field-inline"><span>选择路线</span>${imprintMenu(player, locked || noEligible ? 'disabled' : '')}</div>
    <p class="hint">${locked ? '比赛进行中或阵容锁定时不可更换。' : noEligible ? '没有熟练度达到 85 的位置。' : warning}</p>
    <p class="hint">${imprint ? actionHints[imprint.id] : '正式比赛出场（联赛、正式杯赛）才会累计经验；友谊赛、传奇挑战和巅峰之路不加经验。'}</p>
    <p class="hint"><strong>提升幅度：</strong>0–79 为修习期不加战力；80 升金起触发对应动作临时 +4.5（240 七彩 +5.5，部分路线另 +2 副属性），实战约等于免费多带约 1 本专属技能书，同时不加 CA、不占 4+2 技能槽、不增 FFP 帽，升金/升彩分别 +3% / +6% 身价。</p>
  </section>`
}

/** 战报明细的统一格式：只展示实际获得的 XP，并按下一档门槛显示进度。 */
export function styleImprintGainText(gain: StyleImprintGain): { gained: number; detail: string; progress: string; promoted: 'gold' | 'rainbow' | null } {
  const gained = Math.max(0, gain.after - gain.before)
  const detail = (gain.base > 0 && gain.actions > 0
    ? `出场保底 +${gain.base}，动作 ×${gain.actions} +${gain.actionXp}`
    : gain.base > 0
      ? '出场保底'
      : gain.actions > 0 ? `动作 ×${gain.actions} +${gain.actionXp}` : '') + (gain.base + gain.actionXp > 20 ? '（单场封顶 20）' : '')
  const progress = gain.after >= STYLE_IMPRINT_MAX_XP
    ? `${STYLE_IMPRINT_MAX_XP}/${STYLE_IMPRINT_MAX_XP} 彩（满级）`
    : gain.after >= STYLE_IMPRINT_GOLD_XP
      ? `${gain.after}/${STYLE_IMPRINT_MAX_XP} → 彩`
      : `${gain.after}/${STYLE_IMPRINT_GOLD_XP} → 金`
  const beforeTier = styleImprintTier(gain.before)
  const afterTier = styleImprintTier(gain.after)
  const promoted = beforeTier === afterTier ? null : afterTier === 'rainbow' ? 'rainbow' : 'gold'
  return { gained, detail, progress, promoted }
}
