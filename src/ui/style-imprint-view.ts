import {
  canChooseStyleImprint,
  readStyleImprint,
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
  return `${tag(`${label} ${styleImprintProgressText(imprint)}`, tier === 'gold' ? 'gold' : tier === 'rainbow' ? 'purple' : '')}`
}

/** 表格里的精简标签，保留名称、品级和下一档进度。 */
export function styleImprintTableTag(player: ImprintOwner): string {
  const imprint = readStyleImprint(player.styleImprint)
  if (!imprint) return player.routeId && ROUTE_LABELS[player.routeId] ? tag(`旧卡银色 · ${esc(ROUTE_LABELS[player.routeId])}`, 'dim') : '<span class="muted small">未选</span>'
  const tier = styleImprintTier(imprint.xp)
  const tierLabel = tier === 'rainbow' ? '彩（满级）' : tier === 'gold' ? '金' : '修习中'
  const progress = tier === 'rainbow' ? `${STYLE_IMPRINT_MAX_XP}/${STYLE_IMPRINT_MAX_XP}` : styleImprintProgressText(imprint)
  return tag(`${styleImprintRoute(imprint.id).name} · ${tierLabel} ${progress}`, tier === 'gold' ? 'gold' : tier === 'rainbow' ? 'purple' : 'dim')
}

/** 交易成交提示里的纯文本，明确随人保留的路线和进度。 */
export function styleImprintNotice(player: ImprintOwner): string {
  const imprint = readStyleImprint(player.styleImprint)
  if (!imprint) return ''
  const name = styleImprintRoute(imprint.id).name
  const tier = styleImprintTier(imprint.xp)
  return `随人保留《${name}》${tier === 'rainbow' ? '彩色（满级）' : tier === 'gold' ? '金色' : '修习中'} ${styleImprintProgressText(imprint)}`
}

const actionHints: Record<NonNullable<Player['styleImprint']>['id'], string> = {
  'claim-cross': '在本方禁区摘住对手的活球高传中。彩色也覆盖边路斜吊。',
  'quick-release': '抱住对手的射门后，四秒内把第一脚球传给前方队友。',
  'box-wall': '在本方禁区站上射门线路，实际封堵对手的射门。',
  'chase-behind': '回追越过防线的身后球，抢在对手前夺回球权。',
  'clear-the-air': '在本方禁区赢下第一落点争顶，头球解围出禁区或顶给队友。',
  'overlap-outside': '从持球队友身后沿同侧外线套上，在队友前方接稳他的传球。',
  'byline-cutback': '在底线附近送出倒三角地滚球，让点球点附近的队友接稳。',
  'second-contact': '在解围、头球摆渡或封堵后的首次散球争抢中控住球。',
  'final-through': '从进攻三区送出地面直塞，让前插队友在禁区内控球。',
  'blindside-arrival': '从队友身后斜插进禁区，在持球者的另一侧接稳传球。',
  'drop-and-release': '从对方防线回撤至少四米接球，三秒内成功分给正在前插的队友。',
  'inside-strong-foot': '从边路持球内切至少五米，离开边线走廊后四秒内用惯用脚射正。',
  'touchline-carry': '沿同一侧边线连续向前冲刺带球十二米，并保住球权。',
  'early-far-cross': '在进攻三区下底前送高传中，直接找到后点队友。',
  'box-rebound': '队友射门形成反弹后，四秒内在禁区直接补射并射正。',
  'near-post-run': '迎着边路传中从外围抢到近门柱，用第一脚触球射正。',
  'layoff-wall': '在进攻三区背身接球，三秒内用第一脚短传成功回做。',
  'seal-angle': '近门单刀时强化扑救，扑住或扑出射正球可加快成长。',
  'touchline-lock': '本方半场靠近边线时强化一对一抢断，干净夺回球权可加快成长。',
  'half-turn': '贴身受压时接稳队友地滚球可加快成长。金色强化接球，彩色还强化接稳后的第一脚快速短传。',
  'one-touch-link': '接稳队友的地滚球后不带球，立即完成第一脚短传可加快成长。金色和彩色强化这脚出球。'
}

const effectHints: Record<NonNullable<Player['styleImprint']>['id'], string> = {
  'seal-angle': '金→彩：单刀扑救时，一对一 +4.5 → +5.5，扑救反应 +2。',
  'claim-cross': '金→彩：争抢高传中时，手控球 +4.5、出击 +2；彩色额外覆盖边路斜吊。',
  'quick-release': '金→彩：抱住射门后快速向前传球，传球 +4.5 → +5.5。',
  'box-wall': '金→彩：禁区内封堵射门时，防守站位 +4.5 → +5.5，预判 +2。',
  'chase-behind': '金→彩：回追身后球的前 3 秒，爆发 +4.5 → +5.5。',
  'clear-the-air': '金→彩：禁区内防守高球第一落点时，头球 +4.5 → +5.5，强壮 +2。',
  'touchline-lock': '金→彩：本方半场边线一对一抢断时，抢断 +4.5 → +5.5，防守站位 +2。',
  'overlap-outside': '金→彩：无球外侧套上前 3 秒，爆发 +4.5 → +5.5。',
  'byline-cutback': '金→彩：底线附近向禁区中央倒三角回传时，传球 +4.5 → +5.5。',
  'half-turn': '金色：受压接球时第一脚触球 +4.5、镇定 +2；彩色额外强化接稳后 2 秒内的首脚短传，传球 +1.5。',
  'one-touch-link': '金→彩：接球后 1.5 秒内未带球的首脚短传，传球 +4.5 → +5.5。',
  'second-contact': '金→彩：解围、头球摆渡或封堵后的首次散球争抢，预判 +4.5 → +5.5。',
  'final-through': '金→彩：进攻三区直塞给禁区内前插队友时，传球 +4.5 → +5.5，视野 +2。',
  'blindside-arrival': '金→彩：从队友身后斜插禁区的前 3 秒，无球跑位 +4.5 → +5.5。',
  'drop-and-release': '金→彩：回撤接球时第一脚触球 +2；3 秒内分球给前插队友时传球 +4.5 → +5.5。',
  'inside-strong-foot': '金→彩：边路内切后用惯用脚射门时，射门 +4.5 → +5.5。',
  'touchline-carry': '金→彩：贴线向前冲刺带球时，带球移速损失缩减 15% → 20%，最多返还基础速度的 3 个百分点。',
  'early-far-cross': '金→彩：进攻三区下底前高传后点时，传球 +4.5 → +5.5。',
  'box-rebound': '金→彩：队友射门产生反弹后 4 秒内禁区直接补射，射门 +4.5 → +5.5。',
  'near-post-run': '金→彩：抢近门柱接边路传中直接终结时，射门或头球评分 +4.5 → +5.5。',
  'layoff-wall': '金→彩：背身接球时第一脚触球 +2；3 秒内首脚短传回做时，传球 +4.5 → +5.5。',
}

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
  const tipBadge = imprint ? `${styleImprintRoute(imprint.id).name} · ${styleImprintTierLabel(imprint.xp)}` : ''
  const tipTone = tier === 'rainbow' ? 'rainbow' : tier === 'gold' ? 'gold' : 'info'
  return `<div class="imprint-menu-wrap"><button type="button" class="imprint-menu-trigger" data-action="style-imprint-menu" data-style-imprint-player="${esc(player.id)}" aria-label="为${esc(player.name)}选择风格烙印" ${reason ? 'disabled' : ''}>${imprint ? `<span ${tipAttrs('风格烙印说明', imprintDescription(imprint.id, imprint), { details: true, tone: tipTone, badge: tipBadge })}>${esc(label)}</span>` : esc(label)} <span aria-hidden="true">▾</span></button><div class="imprint-menu" popover="auto" data-morph-keep-style role="group" aria-label="可选风格烙印">${groups}</div></div>`
}

function hasEligibleImprint(player: Player): boolean {
  return STYLE_IMPRINT_GROUPS.some(group => canChooseStyleImprint(player, group.routes[0][0]))
}

export function renderStyleImprintInline(player: Player, season: number, locked: boolean): string {
  const reason = season < STYLE_IMPRINT_SEASON ? '第 5 赛季开放' : isYouthTrainee(player) ? '正式提拔后可选择' : locked ? '比赛进行中或阵容锁定时不可更换' : !hasEligibleImprint(player) ? '没有熟练度达到 85 的位置' : ''
  const imprint = readStyleImprint(player.styleImprint)
  const summary = imprint ? `${styleImprintTierLabel(imprint.xp)} · ${styleImprintProgressText(imprint)}` : styleImprintTableTag(player)
  return `<div class="imprint-inline"${reason ? ` title="${esc(reason)}"` : ''}>
    ${imprintMenu(player, reason)}
    <small class="imprint-inline-progress">${imprint ? summary : reason ? esc(reason) : summary}${reason && imprint ? ` · ${esc(reason)}` : ''}</small>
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
