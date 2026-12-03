import {
  canChooseStyleImprint,
  readStyleImprint,
  STYLE_IMPRINT_GOLD_XP,
  STYLE_IMPRINT_GROUPS,
  STYLE_IMPRINT_MAX_XP,
  styleImprintRoute,
  styleImprintTier,
  type StyleImprintGain,
} from '../game/style-imprint.ts'
import { ROUTE_LABELS } from '../game/data/events.ts'
import type { Player } from '../game/types.ts'
import { routeLabel, tag } from './components.ts'
import { esc } from './format.ts'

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

export function renderStyleImprintPicker(player: Player, locked: boolean): string {
  const imprint = readStyleImprint(player.styleImprint)
  const threshold = imprint && imprint.xp >= STYLE_IMPRINT_GOLD_XP ? STYLE_IMPRINT_MAX_XP : STYLE_IMPRINT_GOLD_XP
  const groups = STYLE_IMPRINT_GROUPS.map(({ label, routes }) => {
    const options = routes.filter(([id]) => canChooseStyleImprint(player, id)).map(([id, name]) => `<option value="${id}"${imprint?.id === id ? ' selected' : ''}>${name}</option>`).join('')
    return options ? `<optgroup label="${label}">${options}</optgroup>` : ''
  }).join('')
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
    <label class="field-inline"><span>选择路线</span><select data-style-imprint-player="${esc(player.id)}" ${locked ? 'disabled' : ''}>
      <option value="" disabled${imprint ? '' : ' selected'}>选择风格烙印</option>${groups}
    </select></label>
    <p class="hint">${locked ? '比赛进行中或阵容锁定时不可更换。' : warning}</p>
    <p class="hint">${imprint ? actionHints[imprint.id] : '正式比赛出场（联赛、正式杯赛）才会累计经验；友谊赛、传奇挑战和巅峰之路不加经验。'}</p>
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
