import { CLASSIC_CUP_ID, CLASSIC_FINISH, CLASSIC_ROUNDS, applyClassicCupAction, closeClassicCupEnrollment, projectClassicCup, type ClassicCupAction, type ClassicCupView } from '../../game/events/classic-cup.ts'
import { ensureOfflineClassicCup, LOCAL_CLASSIC_COACH } from '../../game/events/classic-cup-offline.ts'
import { NATIONAL_TEMPLATE_IDS, NATIONAL_TEMPLATES, type NationalTemplateId } from '../../game/events/national-templates.ts'
import { FORMATIONS, FORMATION_LIST } from '../../game/data/formations.ts'
import { ROLES, rolesForSlot } from '../../game/data/roles.ts'
import { effectiveSlotPosition } from '../../game/detailed-positions.ts'
import { isValidSlotPosition, PITCH_POSITIONS, type PitchPosition } from '../../game/pitch-zones.ts'
import { emptyAutoSubs, sanitizeAutoSubPlan } from '../../game/match/management.ts'
import { autoFillLineup, movePlayer, setSlotPitchPosition, setSlotPosition, setSlotPreference, slotPosition } from '../../game/squad.ts'
import { PREFERENCE_LEVELS, PREFERENCE_LEVEL_LABELS, PREFERENCE_META, preferenceKeysFor } from '../../game/action-preferences.ts'
import { INSTRUCTION_GROUPS, getInstructionField, setInstructionField, type InstructionFieldId } from '../../game/pes/tactics.ts'
import { MATCH_PLAN_LIST, isMatchPlanId } from '../../game/pes/match-plan.ts'
import type { AutoSubPlan, FormationId, Lineup, PreferenceKey, PreferenceLevel, RoleId } from '../../game/types.ts'
import { classicCupOnline, isOnlineMode, onlineState, serverNow } from '../../online.ts'
import { game, ui } from '../state.ts'
import { pageHead, panel, tag } from '../components.ts'
import { esc } from '../format.ts'

let remote: { key: string; view: ClassicCupView } | undefined
let draft: { key: string; lineup: Lineup; autoSubs: AutoSubPlan } | undefined
let loading = false
let lastFetch = -Infinity
const openSections = new Set<string>()

export function rememberClassicEditorSections(): void {
  for (const section of document.querySelectorAll<HTMLDetailsElement>('[data-classic-section]')) {
    const id = section.dataset.classicSection!
    if (section.open) openSections.add(id)
    else openSections.delete(id)
  }
}

const section = (id: string) => `data-classic-section="${id}"${openSections.has(id) ? ' open' : ''}`
const onlineKey = () => `${onlineState.user?.id ?? ''}:${game.season.index}`
const editKey = (view: ClassicCupView) => `${isOnlineMode() ? onlineKey() : game.seed}:${view.seasonIndex}:${view.own?.entry.id}:${view.own?.entry.lineage}`

export function classicView(): ClassicCupView | undefined {
  if (isOnlineMode() || game.shared) return remote?.key === onlineKey() ? remote.view : undefined
  const cup = ensureOfflineClassicCup(game)
  if (!cup) return
  const now = Date.now()
  // After the deadline the UI can show the deterministic draw without playing a fixture.
  closeClassicCupEnrollment(cup, now)
  return projectClassicCup(cup, LOCAL_CLASSIC_COACH, now)
}

export async function fetchClassicView(action?: ClassicCupAction): Promise<void> {
  const key = onlineKey()
  loading = true
  lastFetch = Date.now()
  try {
    const view = await classicCupOnline(action)
    if (key === onlineKey()) {
      remote = { key, view }
      if (draft && (action || draft.key !== editKey(view))) draft = undefined
    }
  } finally { loading = false }
}

export function shouldPollClassicView(): boolean {
  return isOnlineMode() && !loading && !draft && Date.now() - lastFetch >= 30_000
}

export function applyOfflineClassicAction(action: ClassicCupAction): { ok: boolean; error?: string } {
  const cup = ensureOfflineClassicCup(game)
  if (!cup) return { ok: false, error: '活动尚未开放' }
  const result = applyClassicCupAction(cup, LOCAL_CLASSIC_COACH, action, Date.now())
  if (result.ok) draft = undefined
  return result
}

export function classicSaveAction(): ClassicCupAction | undefined {
  const view = classicView()
  if (!draft || !view?.own || draft.key !== editKey(view)) return
  return { action: 'lineup', expected: view.own.entry.lineage, lineup: draft.lineup, autoSubs: sanitizeAutoSubPlan(view.own.team.players, draft.lineup, draft.autoSubs) }
}

const option = (value: string | number, current: string | number, name: string | number) => `<option value="${esc(String(value))}"${value === current ? ' selected' : ''}>${esc(String(name))}</option>`
const Beijing = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })

export function changeClassicCupDraft(target: HTMLInputElement | HTMLSelectElement): boolean {
  const field = target.dataset.classicField
  if (!field) return false
  rememberClassicEditorSections()
  const view = classicView()
  if (!view?.own || !view.canEdit) return true
  const { team, entry } = view.own
  if (draft?.key !== editKey(view)) draft = { key: editKey(view), lineup: structuredClone(team.lineup), autoSubs: structuredClone(entry.autoSubs ?? { ...emptyAutoSubs(), staminaBelow: 45 }) }
  const { value } = target
  const [kind, slotId = '', key] = field.split(':')
  const lineup = draft.lineup, plan = draft.autoSubs
  const slot = FORMATIONS[lineup.formationId].slots.find(slot => slot.id === slotId)
  const starter = lineup.starters.find(starter => starter.slotId === slotId)
  if (kind === 'formation' && FORMATION_LIST.some(f => f.id === value)) draft.lineup = autoFillLineup(team.players, value as FormationId, lineup.tactics, lineup)
  else if (kind === 'starter' && slot) {
    const oldId = starter?.playerId
    const onBench = lineup.bench.includes(value)
    movePlayer(team.players, lineup, value, { slotId })
    if (oldId && !onBench && !lineup.starters.some(p => p.playerId === oldId) && lineup.bench.length < 7) lineup.bench.push(oldId)
  } else if (kind === 'bench') movePlayer(team.players, lineup, value, { benchIndex: Number(slotId) })
  else if (kind === 'role' && starter) starter.role = value as RoleId
  else if (kind === 'position' && slot) setSlotPitchPosition(lineup, slotId, value as PitchPosition, team.players)
  else if ((kind === 'x' || kind === 'y') && slot && value && Number.isFinite(Number(value))) setSlotPosition(lineup, slotId, { ...slotPosition(lineup, slot), [kind]: Number(value) / 100 }, team.players)
  else if (kind === 'pref' && slot) setSlotPreference(lineup, slotId, key as PreferenceKey, Number(value) as PreferenceLevel)
  else if (kind === 'instruction' && lineup.tacticalInstructions) {
    lineup.tacticalInstructions = setInstructionField(lineup.tacticalInstructions, slotId as InstructionFieldId, value)
    lineup.tacticalStyle = 'blank'
  } else if (kind === 'plan' && isMatchPlanId(value)) lineup.matchPlan = value
  else if ((kind === 'stamina' || kind === 'preMatch') && (!value || Number(value) >= 1 && Number(value) <= 99)) {
    if (kind === 'preMatch') plan.preMatchStaminaBelow = value ? Number(value) : null
    else plan.staminaBelow = value ? Number(value) : null
  }
  else if (kind === 'injury' && target instanceof HTMLInputElement) plan.onInjury = target.checked
  else if (kind === 'timed') {
    const current = plan.timed[0] ?? { atMinute: 60, inId: lineup.bench[0], outId: lineup.starters.find(p => p.slotId !== 'gk')?.playerId ?? lineup.starters[0].playerId }
    if (slotId === 'enabled') plan.timed = value === 'yes' ? [current] : []
    if (slotId === 'minute' && Number(value) >= 1 && Number(value) <= 89) plan.timed = [{ ...current, atMinute: Number(value) }]
    if (slotId === 'out') plan.timed = [{ ...current, outId: value }]
    if (slotId === 'in') plan.timed = [{ ...current, inId: value }]
  }
  return true
}

function lineupEditor(view: ClassicCupView): string {
  if (!view.own) return ''
  const { entry, team } = view.own
  const editing = draft?.key === editKey(view) ? draft : undefined
  const lineup = editing?.lineup ?? team.lineup
  const plan = editing?.autoSubs ?? entry.autoSubs ?? { ...emptyAutoSubs(), staminaBelow: 45 }
  const labels = (ids: string[], selected: string) => ids.map(id => {
    const p = team.players.find(p => p.id === id)!
    return option(id, selected, `#${p.number} ${p.name} · 体能 ${Math.round(p.condition)}${entry.injuryDays?.[id] ? ' · 伤' : ''}${entry.suspensions?.[id] ? ' · 停' : ''}`)
  }).join('')
  const f = FORMATIONS[lineup.formationId]
  const editor = `<div class="pad">
    <label>阵型 <select data-classic-field="formation">${FORMATION_LIST.map(f => option(f.id, lineup.formationId, f.id)).join('')}</select></label>
    <label>比赛计划 <select data-classic-field="plan">${MATCH_PLAN_LIST.map(p => option(p.id, lineup.matchPlan ?? 'standard', p.name)).join('')}</select></label>
    <details ${section('starters')}><summary>首发 · 位置与职责 · 行动偏好</summary>${f.slots.map(slot => {
      const starter = lineup.starters.find(s => s.slotId === slot.id)
      const spot = slotPosition(lineup, slot)
      const position = effectiveSlotPosition(lineup, slot)
      const gk = slot.position === 'GK'
      return `<fieldset class="pad"><legend>${slot.label}</legend><label>首发 <select data-classic-field="starter:${slot.id}">${labels(team.players.map(p => p.id), starter?.playerId ?? '')}</select></label>
        <label>职责 <select data-classic-field="role:${slot.id}">${rolesForSlot(slot, position).map(role => option(role, starter?.role ?? '', ROLES[role].label)).join('')}</select></label>
        ${gk ? '' : `<label>纵深% <input type="number" min="0" max="100" step="1" data-classic-field="x:${slot.id}" value="${Math.round(spot.x * 100)}"></label><label>宽度% <input type="number" min="0" max="100" step="1" data-classic-field="y:${slot.id}" value="${Math.round(spot.y * 100)}"></label>
          <label>细分位置 <select data-classic-field="position:${slot.id}">${PITCH_POSITIONS.filter(p => isValidSlotPosition(spot.x, spot.y, p, false)).map(p => option(p, position, p)).join('')}</select></label>`}
        ${preferenceKeysFor(gk).map(k => `<label>${PREFERENCE_META[k].label} <select data-classic-field="pref:${slot.id}:${k}">${PREFERENCE_LEVELS.map(n => option(n, lineup.slotPreferences?.[slot.id]?.[k] ?? 0, PREFERENCE_LEVEL_LABELS[n])).join('')}</select></label>`).join('')}
      </fieldset>`
    }).join('')}</details>
    <details ${section('bench')}><summary>替补顺序与自动换人</summary>
      ${lineup.bench.map((pid, index) => `<label>替补 ${index + 1} <select data-classic-field="bench:${index}">${labels(team.players.filter(p => !lineup.starters.some(s => s.playerId === p.id)).map(p => p.id), pid)}</select></label>`).join('')}
      <p><label>赛前轮换阈值 <input type="number" min="1" max="99" data-classic-field="preMatch" value="${plan.preMatchStaminaBelow ?? ''}" placeholder="留空关闭"></label></p>
      <p><label>体力换人阈值 <input type="number" min="1" max="99" data-classic-field="stamina" value="${plan.staminaBelow ?? ''}" placeholder="留空关闭"></label> <label><input type="checkbox" data-classic-field="injury"${plan.onInjury ? ' checked' : ''}>受伤自动换人</label></p>
      <label>定时换人 <select data-classic-field="timed:enabled">${option('no', plan.timed.length ? 'yes' : 'no', '关闭')}${option('yes', plan.timed.length ? 'yes' : 'no', '开启')}</select></label>
      ${plan.timed[0] ? `<label>分钟 <input type="number" min="1" max="89" data-classic-field="timed:minute" value="${plan.timed[0].atMinute ?? 60}"></label><label>换下 <select data-classic-field="timed:out">${labels(lineup.starters.map(s => s.playerId), plan.timed[0].outId)}</select></label><label>换上 <select data-classic-field="timed:in">${labels(lineup.bench, plan.timed[0].inId)}</select></label>` : ''}
    </details>
    <details ${section('instructions')}><summary>战术板</summary>${lineup.tacticalInstructions ? INSTRUCTION_GROUPS.map(group => `<fieldset class="pad"><legend>${group.title}</legend>${group.fields.map(field => `<label>${field.label} <select data-classic-field="instruction:${field.id}">${field.options.map(v => option(v.value, getInstructionField(lineup.tacticalInstructions!, field.id), v.label)).join('')}</select></label>`).join('')}</fieldset>`).join('') : ''}</details>
    <button class="btn primary" data-action="classic-cup-save"${!editing ? ' disabled' : ''}>保存活动阵容</button>
  </div>`
  return panel(`${esc(team.name)} · 独立 20 人名单`, view.canEdit && (!view.own || (isOnlineMode() ? serverNow() : Date.now()) < (view.table ? (view.kickoffs[view.table.round - 1] - 30 * 60_000) : view.enrollmentCloses)) ? editor : `<p class="hint pad">${entry.finish ? CLASSIC_FINISH[entry.finish] : '本轮阵容已锁定'} · ${esc(lineup.formationId)}</p>`)
}

export function renderClassicCup(): string {
  const view = classicView()
  const now = isOnlineMode() ? serverNow() : Date.now()
  const shift = isOnlineMode() ? 0 : game.season.clockShift ?? 0
  const date = (time: number) => Beijing.format(time + shift)
  const online = isOnlineMode() || game.shared
  const head = pageHead({ kicker: `S${game.season.index} · 赛季活动`, title: '02 经典国家队杯', sub: '8 支固定预设国家队 · 32 队小组赛与淘汰赛 · 不使用主俱乐部卡片、设施或烙印' })
  if (!view) return `${head}<p class="hint pad">${loading ? '正在加载活动赛程…' : '载入活动报名与赛程。'} <button class="btn" data-action="classic-cup-refresh">刷新</button></p>`
  const teams = new Map(view.teams.map(t => [t.id, t]))
  const label = (id: string) => {
    const t = teams.get(id)
    return t ? `${NATIONAL_TEMPLATES[t.templateId].name} · ${t.id === view.own?.entry.id ? '你' : t.id.split('-').at(-1)}` : id
  }
  const table = view.table
  const own = view.own?.entry
  const active = game.activeMatch?.context.cupId === CLASSIC_CUP_ID
  const next = table?.fixtures.find(f => !f.score && (f.homeId === own?.id || f.awayId === own?.id))
  const due = next && now >= view.kickoffs[next.round - 1]
  const register = view.canEnroll ? `<div class="grid two pad">${NATIONAL_TEMPLATE_IDS.map(id => {
    const t = NATIONAL_TEMPLATES[id]
    return `<div class="row-line"><span><b>${t.name}</b> · ${t.formation}</span><button class="btn" data-action="classic-cup-enroll" data-template="${id}"${own?.templateId === id || ui.completing ? ' disabled' : ''}>${own?.templateId === id ? '已报名' : own ? '改选' : '报名'}</button></div>`
  }).join('')}</div>` : `<p class="hint pad">${own ? '报名已锁定。' : '本期报名未开放或已截止。'}</p>`
  const fixtures = table ? table.fixtures.map(f => `<div class="row-line"><span>${tag(CLASSIC_ROUNDS[f.round - 1])} ${esc(label(f.homeId))} <b>${f.score ? `${f.score.home}:${f.score.away}` : 'vs'}</b> ${esc(label(f.awayId))}${f.shootout ? ` · 点球 ${f.shootout.home}:${f.shootout.away}` : ''}</span>${f.matchId && [f.homeId, f.awayId].includes(own?.id ?? '') && game.challengeHistory.some(r => r.id === f.matchId) ? `<button class="btn small" data-action="open-review" data-record="${esc(f.matchId)}">战报 / 2D 回放</button>` : ''}</div>`).join('') : ''
  return `${head}<div class="toolbar"><b>报名至 ${date(view.enrollmentCloses)}（北京时间） · ${view.registered} 名报名</b>
    ${online ? '<button class="btn" data-action="classic-cup-refresh">刷新赛程</button>' : ''}
    ${online && (active || due) ? '<button class="btn primary" data-action="classic-cup-live">查看 2D 直播</button>' : ''}
    ${!online && due && !own?.finish ? `<button class="btn primary" data-action="classic-cup-settle"${ui.completing ? ' disabled' : ''}>${ui.completing ? '正在模拟本轮…' : '结算到期比赛'}</button>` : ''}
    ${own?.finish ? tag(CLASSIC_FINISH[own.finish], 'gold') : ''}</div>
    ${panel('选队报名', register)}${lineupEditor(view)}
    ${view.opponent ? panel('下轮对手 · 公开阵型', `<p class="pad"><b>${NATIONAL_TEMPLATES[view.opponent.templateId].name}</b> · ${esc(view.opponent.lineup.formationId)} · ${view.opponent.lineup.starters.map(p => esc(ROLES[p.role]?.label ?? p.role)).join(' / ')}</p>`) : ''}
    ${panel('七轮开球时间', `<div class="rows">${view.kickoffs.map((time, i) => `<div class="row-line"><b>${CLASSIC_ROUNDS[i]}</b><span>${date(time)}</span></div>`).join('')}</div>`, { flush: true })}
    ${table ? panel(`${table.id.split('-').at(-1)?.replace('t', '第 ')} 桌 · A–H 组积分榜`, `<div class="grid two pad">${view.standings.map(({ group, rows }) => `<div><h3>${group} 组</h3><table class="dt"><thead><tr><th>队伍</th><th>场</th><th>净胜</th><th>分</th></tr></thead><tbody>${rows.map(r => `<tr><td>${esc(label(r.teamId))}</td><td>${r.played}</td><td>${r.gf - r.ga}</td><td>${r.points}</td></tr>`).join('')}</tbody></table></div>`).join('')}</div>`) : ''}
    ${fixtures ? panel('本桌对阵', `<div class="rows">${fixtures}</div>`, { flush: true }) : ''}`
}

export function classicEnrollAction(templateId: NationalTemplateId): ClassicCupAction {
  return { action: 'enroll', templateId, expected: classicView()?.own?.entry.lineage }
}
