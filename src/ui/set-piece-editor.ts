/**
 * 定位球战术编辑器（角球 / 任意球 / 点球）。
 *
 * 与 tactical-plan-editor.ts / auto-sub-editor.ts 一致：无状态渲染 + 事件委托，
 * 所有修改只写 `ui.lineupDraft`，玩家点「保存阵容」时才落库。
 *
 * 定位球部署只做路径选择（谁主罚、球往哪儿发、任意球打门还是传中、点球大战顺位），
 * 不加任何成功率；具体效果见 docs/set-piece-tactics-design.md。
 */
import type { Lineup, Player } from '../game/types.ts'
import {
  CORNER_DELIVERY_CHOICES,
  DEFAULT_CORNER_PLAN,
  DEFAULT_FREE_KICK_PLAN,
  DEFAULT_PENALTY_PLAN,
  FREE_KICK_PREFERENCE_CHOICES,
  FREE_KICK_TARGET_CHOICES,
  MAX_SHOOTOUT_ORDER,
  type SetPiecePlan,
} from '../game/pes/set-piece-plan.ts'
import { starTraitOf } from '../game/data/star-traits.ts'
import { esc, shortName, skillName } from './format.ts'
import { panel, tag } from './components.ts'

type PlanMetric = 'corner' | 'fkShot' | 'fkCross' | 'penalty'

/** 与这个定位球角色相关的技能 / 特性标签。 */
function metricTags(player: Player, metric: PlanMetric): string[] {
  const tags: string[] = []
  const skills = player.skills ?? []
  const trait = starTraitOf(player.traitId)
  if (metric === 'corner' || metric === 'fkCross') {
    if (skills.includes('sh_dead_ball')) tags.push(skillName('sh_dead_ball'))
    if (skills.includes('lg_set_piece_iq')) tags.push(skillName('lg_set_piece_iq'))
    if (trait?.kind === 'pass' && trait.scope === 'freeKick') tags.push('任意球传中特性')
  } else if (metric === 'fkShot') {
    if (skills.includes('sh_free_kick')) tags.push(skillName('sh_free_kick'))
    if (skills.includes('lg_knuckleball')) tags.push(skillName('lg_knuckleball'))
    if (trait?.kind === 'shot' && trait.scope === 'freeKick') tags.push('直接任意球特性')
  } else {
    if (skills.includes('penalty_specialist')) tags.push(skillName('penalty_specialist'))
    if (skills.includes('sh_aux_penalty_calm')) tags.push(skillName('sh_aux_penalty_calm'))
    if (trait?.kind === 'shot' && (trait.scope === 'penalty' || trait.scope === 'any')) tags.push('点球特性')
  }
  return tags
}

/** 下拉选项里的属性摘要：只给主罚人最该被比较的两项，避免整表铺开。 */
function metricSummary(player: Player, metric: PlanMetric): string {
  const attrs = metric === 'corner' || metric === 'fkCross'
    ? `传球 ${Math.round(player.attrs.passing)}`
    : `射门 ${Math.round(player.attrs.shooting)} · 冷静 ${Math.round(player.attrs.composure)}`
  const tags = metricTags(player, metric)
  return `${attrs}${tags.length ? ` · ${tags.join(' / ')}` : ''}`
}

function playerOption(player: Player, metric: PlanMetric, selected: boolean, starter: boolean): string {
  return `<option value="${esc(player.id)}" ${selected ? 'selected' : ''}>${esc(shortName(player.name))}${starter ? '（首发）' : '（替补）'} · ${esc(metricSummary(player, metric))}</option>`
}

/** 「自动」永远是第一项，并标注当前引擎会选谁，方便玩家对照后再决定要不要指定。 */
function takerSelect(options: {
  attr: string
  label: string
  value: string | undefined
  metric: PlanMetric
  roster: Player[]
  starterIds: Set<string>
  autoHint: string
  disabled: boolean
}): string {
  const { attr, label, value, metric, roster, starterIds, autoHint, disabled } = options
  const sorted = [...roster].sort((a, b) => {
    const sa = metric === 'corner' || metric === 'fkCross' ? a.attrs.passing : a.attrs.shooting + a.attrs.composure
    const sb = metric === 'corner' || metric === 'fkCross' ? b.attrs.passing : b.attrs.shooting + b.attrs.composure
    return sb - sa
  })
  const known = value ? roster.some((player) => player.id === value) : false
  const missing = value && !known
  return `<label class="sp-field"><span>${esc(label)}</span>
    <select class="compact" data-sp-taker="${esc(attr)}" aria-label="${esc(label)}" ${disabled ? 'disabled' : ''}>
      <option value="" ${!value ? 'selected' : ''}>自动 · ${esc(autoHint)}</option>
      ${missing ? `<option value="${esc(value)}" selected>已离队（自动回退）</option>` : ''}
      ${sorted.map((player) => playerOption(player, metric, player.id === value, starterIds.has(player.id))).join('')}
    </select>
  </label>`
}

function segmented(attr: string, label: string, choices: readonly { value: string; label: string }[], value: string, disabled: boolean): string {
  return `<div class="sp-field"><span>${esc(label)}</span>
    <div class="seg seg-compact sp-seg" role="group" aria-label="${esc(label)}">
      ${choices.map((choice) => `<button type="button" class="${choice.value === value ? 'active' : ''}" data-sp-pick="${esc(attr)}" data-sp-value="${esc(choice.value)}" ${disabled ? 'disabled' : ''}>${esc(choice.label)}</button>`).join('')}
    </div>
  </div>`
}

/** 自动顺位的推荐值：按射门 + 冷静排序，只考虑当前首发（点球大战只踢到终场哨时在场的人）。 */
function recommendedOrder(draft: Lineup, roster: Player[]): string[] {
  const byId = new Map(roster.map((player) => [player.id, player]))
  return draft.starters
    .map((starter) => byId.get(starter.playerId))
    .filter((player): player is Player => !!player && player.positions.GK <= 0)
    .sort((a, b) => (b.attrs.shooting + b.attrs.composure) - (a.attrs.shooting + a.attrs.composure))
    .slice(0, MAX_SHOOTOUT_ORDER)
    .map((player) => player.id)
}

function shootoutOrderBlock(draft: Lineup, roster: Player[], order: string[], disabled: boolean): string {
  const byId = new Map(roster.map((player) => [player.id, player]))
  const starterIds = new Set(draft.starters.map((starter) => starter.playerId))
  const used = new Set(order)
  const rows: string[] = []
  for (let index = 0; index < MAX_SHOOTOUT_ORDER; index++) {
    const current = order[index]
    if (current) {
      const player = byId.get(current)
      rows.push(`<div class="sp-order-row">
        <span class="sp-order-rank">${index + 1}</span>
        <select class="compact" data-sp-order-index="${index}" aria-label="点球大战第 ${index + 1} 顺位" ${disabled ? 'disabled' : ''}>
          ${roster.map((candidate) => `<option value="${esc(candidate.id)}" ${candidate.id === current ? 'selected' : ''}>${esc(shortName(candidate.name))}${starterIds.has(candidate.id) ? '（首发）' : '（替补）'}</option>`).join('')}
        </select>
        <button type="button" class="btn small ghost" data-sp-order-clear="${index}" title="移除这一顺位（后面的顺位自动前移）" ${disabled ? 'disabled' : ''}>✕</button>
      </div>`)
      continue
    }
    if (index === order.length) {
      const remaining = roster.filter((player) => !used.has(player.id))
      rows.push(`<div class="sp-order-row">
        <span class="sp-order-rank">${index + 1}</span>
        <select class="compact" data-sp-order-add aria-label="添加点球大战第 ${index + 1} 顺位" ${disabled || !remaining.length ? 'disabled' : ''}>
          <option value="">＋ 添加第 ${index + 1} 位（其余按射门+冷静自动补全）</option>
          ${remaining.map((player) => `<option value="${esc(player.id)}">${esc(shortName(player.name))}${starterIds.has(player.id) ? '（首发）' : '（替补）'} · 射门 ${Math.round(player.attrs.shooting)} · 冷静 ${Math.round(player.attrs.composure)}</option>`).join('')}
        </select>
      </div>`)
      continue
    }
    rows.push(`<div class="sp-order-row is-empty"><span class="sp-order-rank">${index + 1}</span><span class="muted small">— 未指定（自动补全）</span></div>`)
  }
  const missing = order.filter((id) => !byId.has(id))
  return `<div class="sp-order">
    <div class="sp-order-head">
      <span>点球大战顺位</span>
      <button type="button" class="btn small ghost" data-sp-order-auto title="按射门 + 冷静把当前首发排成推荐顺位，之后可继续微调" ${disabled ? 'disabled' : ''}>一键推荐</button>
    </div>
    ${rows.join('')}
    ${missing.length ? '<p class="hint flat warn-text">有球员已离队，对应顺位会在比赛时自动跳过。</p>' : ''}
    <p class="hint flat">只算终场哨时还在场上的球员；被换下或红牌罚下的会被自动跳过，缺的轮次按射门 + 冷静补全。</p>
  </div>`
}

export function renderSetPiecePanel(options: { draft: Lineup; roster: Player[]; disabled: boolean }): string {
  const { draft, roster, disabled } = options
  const plan: SetPiecePlan = draft.setPiecePlan ?? {}
  const corner = plan.corners ?? DEFAULT_CORNER_PLAN
  const freeKick = plan.freeKicks ?? DEFAULT_FREE_KICK_PLAN
  const penalty = plan.penalties ?? DEFAULT_PENALTY_PLAN
  const starterIds = new Set(draft.starters.map((starter) => starter.playerId))
  const autoCorner = [...roster].sort((a, b) => b.attrs.passing - a.attrs.passing)[0]
  const autoFkShot = [...roster].sort((a, b) => (b.attrs.shooting + b.attrs.composure) - (a.attrs.shooting + a.attrs.composure))[0]
  const autoPenalty = autoFkShot

  const configured = [plan.corners, plan.freeKicks, plan.penalties].filter(Boolean).length
  const aside = configured
    ? tag(`已部署 ${configured} 项`, 'good')
    : '<span class="muted small">未配置：全部走引擎自动选择</span>'

  const body = `
    <div class="sp-panel">
      <p class="hint flat">定位球部署只决定「谁主罚、球往哪儿发」，不改变任何成功率——落点质量仍由主罚人自己的传球 / 射门 / 冷静决定。人阵解耦：卖人、停赛、红牌后自动回退到下面的自动选择，不会报错。</p>
      <div class="sp-grid">
        <div class="sp-card">
          <div class="sp-card-head">${tag('角球')}<b>角球战术</b></div>
          ${takerSelect({ attr: 'corner-taker', label: '主罚人', value: corner.takerId, metric: 'corner', roster, starterIds, autoHint: autoCorner ? shortName(autoCorner.name) : '按传球自动选', disabled })}
          ${segmented('corner-delivery', '发球套路', CORNER_DELIVERY_CHOICES, corner.delivery, disabled)}
          <p class="hint flat">近门柱更早进入门将和后卫的解围范围；远门柱飞行更久、更容易被顶出；短角配合放弃一次传中换取控球。</p>
        </div>
        <div class="sp-card">
          <div class="sp-card-head">${tag('任意球')}<b>任意球战术</b></div>
          ${takerSelect({ attr: 'fk-direct-taker', label: '直接打门主罚人', value: freeKick.directTakerId, metric: 'fkShot', roster, starterIds, autoHint: autoFkShot ? shortName(autoFkShot.name) : '按射门自动选', disabled })}
          ${takerSelect({ attr: 'fk-delivery-taker', label: '传中 / 快发主罚人', value: freeKick.deliveryTakerId, metric: 'fkCross', roster, starterIds, autoHint: autoCorner ? shortName(autoCorner.name) : '按传球自动选', disabled })}
          ${segmented('fk-preference', '处理方式', FREE_KICK_PREFERENCE_CHOICES, freeKick.preference, disabled)}
          ${segmented('fk-target', '传中落点', FREE_KICK_TARGET_CHOICES, freeKick.crossTarget, disabled)}
          <p class="hint flat">「偏直接打门」只在原有射程内生效，不会扩大射程；超出射程仍按距离走传中或快发。</p>
        </div>
        <div class="sp-card">
          <div class="sp-card-head">${tag('点球')}<b>点球战术</b></div>
          ${takerSelect({ attr: 'penalty-taker', label: '常规点球主罚人', value: penalty.takerId, metric: 'penalty', roster, starterIds, autoHint: autoPenalty ? shortName(autoPenalty.name) : '按射门自动选', disabled })}
          ${shootoutOrderBlock(draft, roster, penalty.shootoutOrder, disabled)}
        </div>
      </div>
    </div>
  `
  return panel('定位球战术 <small>角球 · 任意球 · 点球</small>', body, { aside })
}

/* ---------- 委托事件绑定（只在 lineup 页挂载一次） ---------- */

let bound = false

export function bindSetPieceHandlers(options: {
  isActiveScreen: () => boolean
  isLocked: () => boolean
  getDraft: () => Lineup
  getRoster: () => Player[]
  updateDraft: (mutator: (draft: Lineup) => void) => void
  announce: (msg: string) => void
}): void {
  if (bound || typeof document === 'undefined') return
  bound = true

  const guardLock = (): boolean => {
    if (!options.isLocked()) return false
    options.announce('阵容已锁定：开赛前 30 分钟内不能修改定位球战术。')
    return true
  }

  /** 拿到（必要时创建）草稿里的定位球配置，避免到处写 `??=`。 */
  const editPlan = (mutator: (plan: Required<SetPiecePlan>, draft: Lineup) => void): void => {
    options.updateDraft((draft) => {
      const plan = draft.setPiecePlan ?? {}
      plan.corners = { ...DEFAULT_CORNER_PLAN, ...plan.corners }
      plan.freeKicks = { ...DEFAULT_FREE_KICK_PLAN, ...plan.freeKicks }
      plan.penalties = { shootoutOrder: [], ...plan.penalties }
      mutator(plan as Required<SetPiecePlan>, draft)
      // 全部回落到默认值时清空，避免存档里留下无意义的空对象。
      if (
        !plan.corners?.takerId && plan.corners?.delivery === 'auto'
        && !plan.freeKicks?.directTakerId && !plan.freeKicks?.deliveryTakerId
        && plan.freeKicks?.preference === 'auto' && plan.freeKicks?.crossTarget === 'auto'
        && !plan.penalties?.takerId && !plan.penalties?.shootoutOrder.length
      ) {
        delete draft.setPiecePlan
        return
      }
      draft.setPiecePlan = plan
    })
  }

  const setShootoutOrder = (order: string[]): void => {
    editPlan((plan) => {
      plan.penalties.shootoutOrder = order.slice(0, MAX_SHOOTOUT_ORDER)
    })
  }

  document.addEventListener('click', (event) => {
    if (!options.isActiveScreen()) return
    const target = event.target as HTMLElement
    if (!target.closest('.sp-panel')) return

    const pick = target.closest<HTMLElement>('[data-sp-pick]')
    if (pick) {
      if (guardLock()) return
      const field = pick.dataset.spPick
      const value = pick.dataset.spValue
      if (!field || !value) return
      editPlan((plan) => {
        if (field === 'corner-delivery') plan.corners.delivery = value as typeof plan.corners.delivery
        else if (field === 'fk-preference') plan.freeKicks.preference = value as typeof plan.freeKicks.preference
        else if (field === 'fk-target') plan.freeKicks.crossTarget = value as typeof plan.freeKicks.crossTarget
      })
      return
    }

    const clear = target.closest<HTMLElement>('[data-sp-order-clear]')
    if (clear) {
      if (guardLock()) return
      const index = Number(clear.dataset.spOrderClear)
      const order = options.getDraft().setPiecePlan?.penalties?.shootoutOrder ?? []
      if (!Number.isInteger(index) || index < 0 || index >= order.length) return
      setShootoutOrder(order.filter((_, i) => i !== index))
      return
    }

    if (target.closest('[data-sp-order-auto]')) {
      if (guardLock()) return
      const draft = options.getDraft()
      setShootoutOrder(recommendedOrder(draft, options.getRoster()))
      return
    }
  })

  document.addEventListener('change', (event) => {
    if (!options.isActiveScreen()) return
    const element = event.target as HTMLSelectElement
    if (!element.closest('.sp-panel')) return
    if (guardLock()) return

    const taker = element.dataset.spTaker
    if (taker) {
      const value = element.value || undefined
      editPlan((plan) => {
        if (taker === 'corner-taker') plan.corners.takerId = value
        else if (taker === 'fk-direct-taker') plan.freeKicks.directTakerId = value
        else if (taker === 'fk-delivery-taker') plan.freeKicks.deliveryTakerId = value
        else if (taker === 'penalty-taker') plan.penalties.takerId = value
      })
      return
    }

    const addIndex = element.dataset.spOrderAdd
    if (addIndex !== undefined) {
      const id = element.value
      if (!id) return
      const order = options.getDraft().setPiecePlan?.penalties?.shootoutOrder ?? []
      if (order.length >= MAX_SHOOTOUT_ORDER || order.includes(id)) return
      setShootoutOrder([...order, id])
      return
    }

    const indexRaw = element.dataset.spOrderIndex
    if (indexRaw !== undefined) {
      const index = Number(indexRaw)
      const id = element.value
      if (!id || !Number.isInteger(index)) return
      const order = [...(options.getDraft().setPiecePlan?.penalties?.shootoutOrder ?? [])]
      if (index < 0 || index >= order.length) return
      const existing = order.indexOf(id)
      // 选到别的顺位已经用过的球员：两者互换，保证不重复。
      if (existing >= 0 && existing !== index) order[existing] = order[index]
      order[index] = id
      setShootoutOrder(order)
    }
  })
}
