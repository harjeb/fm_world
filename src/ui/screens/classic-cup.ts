import { renderTacticalInstructionRow } from '../tactical-instruction-row.ts'
import { jerseySymbol, jerseyToken } from '../club-kit.ts'
import {
  CLASSIC_CUP_ID,
  CLASSIC_FINISH,
  CLASSIC_FINISH_REWARDS,
  CLASSIC_REWARD_TIERS,
  CLASSIC_ROUNDS,
  applyClassicCupAction,
  closeClassicCupEnrollment,
  projectClassicCup,
  type ClassicCupAction,
  type ClassicCupView,
  type ClassicEntry,
  type ClassicFixture,
  type ClassicFinish,
} from '../../game/events/classic-cup.ts'
import { ensureOfflineClassicCup, LOCAL_CLASSIC_COACH } from '../../game/events/classic-cup-offline.ts'
import { DUPLICATE_ALL_BOOKS_SHOP_POINTS } from '../../game/events/season-events.ts'
import { CLASSIC_CUP_REWARD_BOOK, CLASSIC_CUP_REWARD_BOOK_ID, SPECIAL_BOOK_SKILLS } from '../../game/data/legend-cup-skill.ts'
import { skillEffectText } from '../../game/data/skill-effects.ts'
import { hasLegendBook, legendBookLabel } from '../../game/legend-books.ts'
import { NATIONAL_TEMPLATE_IDS, NATIONAL_TEMPLATES, nationalTeam, type NationalTemplateId } from '../../game/events/national-templates.ts'
import { FORMATIONS, FORMATION_LIST } from '../../game/data/formations.ts'
import { PLAYER_STYLE_LABEL } from '../../game/data/players.ts'
import { ROLES, rolesForSlot } from '../../game/data/roles.ts'
import { caOf } from '../../game/ca.ts'
import { effectiveSlotPosition, mainDetailedPosition } from '../../game/detailed-positions.ts'
import { isValidSlotPosition, PITCH_POSITIONS, type PitchPosition } from '../../game/pitch-zones.ts'
import { BENCH_SIZE } from '../../game/squad.ts'
import { emptyAutoSubs, sanitizeAutoSubPlan } from '../../game/match/management.ts'
import { autoFillLineup, movePlayer, setSlotPitchPosition, setSlotPosition, setSlotPreference, slotPosition } from '../../game/squad.ts'
import { PREFERENCE_LEVELS, PREFERENCE_META, effectivePreferenceValue, preferenceLevelLabel, preferenceLimits, rolePreferenceKeys } from '../../game/action-preferences.ts'
import { INSTRUCTION_GROUPS, cloneInstructions, STYLE_META, isStyleId, setInstructionField, styleByRevision, STYLES_REV3, type InstructionFieldId } from '../../game/pes/tactics.ts'
import { MATCH_PLAN_LIST, isMatchPlanId } from '../../game/pes/match-plan.ts'
import type { AITeam, AutoSubPlan, FormationId, Lineup, Player, PreferenceKey, PreferenceLevel, RoleId } from '../../game/types.ts'
import { classicCupOnline, isOnlineMode, onlineState, serverNow } from '../../online.ts'
import { game, ui } from '../state.ts'
import { boardMarkings, boardSpot, bookTitle, distinctKit, icon, pageHead, panel, pick, tag } from '../components.ts'
import { environmentCompactLabel, environmentTag, environmentTooltip, esc, pitchPositionClass, shortName } from '../format.ts'
import { tipAttrs } from '../tooltip.ts'

let remote: { key: string; view: ClassicCupView } | undefined
let draft: { key: string; lineup: Lineup; autoSubs: AutoSubPlan } | undefined
let loading = false
let lastFetch = -Infinity
let previewTemplate: NationalTemplateId | undefined
const openSections = new Set<string>()
let selectedSlot = 'gk'
let workspaceKey = ''

export function selectClassicSlot(slotId: string | undefined): void {
  if (slotId) selectedSlot = slotId
}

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
  return projectClassicCup(cup, LOCAL_CLASSIC_COACH, now, { clubNameOf: (id) => (id === LOCAL_CLASSIC_COACH ? game.clubName : undefined) })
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
  if (!draft || !view?.own || !view.canEdit || ui.completing || draft.key !== editKey(view)) return
  return { action: 'lineup', expected: view.own.entry.lineage, lineup: draft.lineup, autoSubs: sanitizeAutoSubPlan(view.own.team.players, draft.lineup, draft.autoSubs) }
}

const option = (value: string | number, current: string | number, name: string | number) => `<option value="${esc(String(value))}"${value === current ? ' selected' : ''}>${esc(String(name))}</option>`
const Beijing = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })

export function changeClassicCupDraft(target: { dataset: { classicField?: string }; value: string; checked?: boolean }): boolean {
  const field = target.dataset.classicField
  if (!field) return false
  rememberClassicEditorSections()
  const view = classicView()
  if (!view?.own || !view.canEdit || ui.completing) return true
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
    if (oldId && !onBench && !lineup.starters.some(p => p.playerId === oldId) && lineup.bench.length < BENCH_SIZE) lineup.bench.push(oldId)
  } else if (kind === 'bench') movePlayer(team.players, lineup, value, { benchIndex: Number(slotId) })
  else if (kind === 'role' && starter) starter.role = value as RoleId
  else if (kind === 'style' && isStyleId(value)) {
    lineup.tacticalStyle = value
    lineup.tacticalInstructions = cloneInstructions(styleByRevision(value, 3).instructions)
  }
  else if (kind === 'position' && slot) setSlotPitchPosition(lineup, slotId, value as PitchPosition, team.players)
  else if ((kind === 'x' || kind === 'y') && slot && value && Number.isFinite(Number(value))) setSlotPosition(lineup, slotId, { ...slotPosition(lineup, slot), [kind]: Number(value) / 100 }, team.players)
  else if (kind === 'pref' && slot) setSlotPreference(lineup, slotId, key as PreferenceKey, Number(value) as PreferenceLevel)
  else if (kind === 'instruction') {
    lineup.tacticalInstructions = setInstructionField(lineup.tacticalInstructions ?? cloneInstructions(styleByRevision(lineup.tacticalStyle ?? 'blank', 3).instructions), slotId as InstructionFieldId, value)
    lineup.tacticalStyle = 'blank'
  } else if (kind === 'plan' && isMatchPlanId(value)) lineup.matchPlan = value
  else if ((kind === 'stamina' || kind === 'preMatch') && (!value || Number(value) >= 1 && Number(value) <= 99)) {
    if (kind === 'preMatch') plan.preMatchStaminaBelow = value ? Number(value) : null
    else plan.staminaBelow = value ? Number(value) : null
  }
  else if (kind === 'injury' && typeof target.checked === 'boolean') plan.onInjury = target.checked
  else if (kind === 'timed') {
    const current = plan.timed[0] ?? { atMinute: 60, inId: lineup.bench[0], outId: lineup.starters.find(p => p.slotId !== 'gk')?.playerId ?? lineup.starters[0].playerId }
    if (slotId === 'enabled') plan.timed = value === 'yes' ? [current] : []
    if (slotId === 'minute' && Number(value) >= 1 && Number(value) <= 89) plan.timed = [{ ...current, atMinute: Number(value) }]
    if (slotId === 'out') plan.timed = [{ ...current, outId: value }]
    if (slotId === 'in') plan.timed = [{ ...current, inId: value }]
  }
  return true
}

/* ---------- 国家队预览与公平信息 ---------- */

const previewCache = new Map<NationalTemplateId, AITeam>()
function nationalPreview(id: NationalTemplateId): AITeam {
  let team = previewCache.get(id)
  if (!team) {
    team = nationalTeam(id, `preview-${id}`)
    previewCache.set(id, team)
  }
  return team
}

const ratingOf = (player: Player) => Math.round(caOf(player.attrs, player.positions.GK > 0))
const average = (values: number[]) => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0
const teamRating = (team: AITeam, startersOnly = false) => average((startersOnly
  ? team.lineup.starters.map(starter => team.players.find(player => player.id === starter.playerId)).filter((player): player is Player => !!player)
  : team.players).map(ratingOf))
const styleName = (style: string) => STYLES_REV3[style as keyof typeof STYLES_REV3]?.name ?? style
const planName = (plan: string | undefined) => MATCH_PLAN_LIST.find(item => item.id === (plan ?? 'standard'))?.name ?? plan ?? '标准'
const finishTone = (finish: ClassicFinish | undefined): 'gold' | 'good' | 'info' | 'dim' => finish === 'champion' ? 'gold' : finish === 'runner-up' || finish === 'semi-final' ? 'good' : finish === 'group' ? 'dim' : 'info'
const isOwn = (view: ClassicCupView, id: string | undefined) => !!id && id === view.own?.entry.id

function templateCard(view: ClassicCupView, id: NationalTemplateId, selected: boolean): string {
  const def = NATIONAL_TEMPLATES[id]
  const team = nationalPreview(id)
  const owns = view.own?.entry.templateId === id
  return `<button type="button" class="classic-template-card${selected ? ' selected' : ''}${owns ? ' owns' : ''}" data-action="classic-preview" data-template="${id}" aria-pressed="${selected}">
    <span class="classic-kit" style="background:${def.color};border-color:${def.accent}" aria-hidden="true"></span>
    <span class="classic-template-main">
      <b>${esc(def.name)}</b>
      <small>${esc(def.formation)} · ${esc(styleName(def.style))}</small>
      <small class="muted">${esc(def.blurb)}</small>
    </span>
    <span class="classic-template-rating"><b>${Math.round(teamRating(team, true))}</b><small>首发均分</small></span>
    ${owns ? tag('已报名', 'gold') : view.canEnroll ? '<span class="classic-pick-hint">报名</span>' : ''}
  </button>`
}

function previewPanel(view: ClassicCupView): string {
  const selected = previewTemplate ?? view.own?.entry.templateId ?? 'bra'
  const def = NATIONAL_TEMPLATES[selected]
  const team = nationalPreview(selected)
  const starters = new Map(team.lineup.starters.map(starter => [starter.playerId, starter]))
  const rows = team.players.map(player => {
    const starter = starters.get(player.id)
    const slot = starter && FORMATIONS[team.lineup.formationId].slots.find(item => item.id === starter.slotId)
    const detailed = slot ? effectiveSlotPosition(team.lineup, slot) : mainDetailedPosition(player) ?? (player.positions.GK > 0 ? 'GK' : 'CMF')
    return `<tr class="${starter ? 'me' : ''}">
      <td class="num">${player.number}</td>
      <td class="name-cell"><b>${esc(player.name)}</b><small>${esc(player.enName)}</small></td>
      <td>${esc(DETAILED_LABEL(detailed))}</td>
      <td>${esc(PLAYER_STYLE_LABEL[player.style] ?? player.style)}</td>
      <td class="num strong">${ratingOf(player)}</td>
      <td>${starter ? tag(ROLES[starter.role]?.label ?? starter.role, 'gold') : tag('替补', 'dim')}</td>
    </tr>`
  }).join('')
  return `<div class="classic-preview">
    <div class="classic-template-list">${NATIONAL_TEMPLATE_IDS.map(id => templateCard(view, id, id === selected)).join('')}</div>
    <div class="classic-preview-detail">
      <div class="classic-preview-head"><span class="classic-kit large" style="background:${def.color};border-color:${def.accent}"></span><div><h3>${esc(def.name)} · ${esc(def.formation)}</h3><p>${esc(def.blurb)}</p><p class="muted small">${esc(styleName(def.style))} · 20 人平均 ${Math.round(teamRating(team))} · 首发平均 ${Math.round(teamRating(team, true))}</p></div>${view.canEnroll ? `<button class="btn primary" data-action="classic-cup-enroll" data-template="${selected}"${view.own?.entry.templateId === selected || ui.completing ? ' disabled' : ''}>${view.own?.entry.templateId === selected ? '已报名' : view.own ? '改选此队' : '报名此队'}</button>` : ''}</div>
      <p class="hint">同一国家队模板对所有玩家完全一致；报名后只管理自己这份副本的阵型、职责、行动偏好与战术。</p>
      <div class="table-scroll"><table class="dt classic-preview-table"><thead><tr><th class="num">#</th><th>球员</th><th>细分位置</th><th>球风</th><th class="num">评分</th><th>默认首发</th></tr></thead><tbody>${rows}</tbody></table></div>
    </div>
  </div>`
}

const DETAILED_LABEL = (position: string) => {
  const labels: Record<string, string> = {
    GK: '门将', CB: '中卫', LB: '左后卫', RB: '右后卫', DMF: '后腰', CMF: '中前卫', AMF: '前腰', SS: '影锋',
    LMF: '左前卫', RMF: '右前卫', LWF: '左边锋', RWF: '右边锋', CF: '中锋',
  }
  return labels[position] ?? position
}

/* ---------- 阵容编辑器 ---------- */

function statusBadges(entry: ClassicEntry, player: Player): string {
  const badges: string[] = []
  const condition = Math.round(entry.condition?.[player.id] ?? 100)
  badges.push(`<span class="classic-stat ${condition < 50 ? 'bad' : condition < 70 ? 'warn' : ''}">体 ${condition}</span>`)
  const yellow = entry.yellowCounts?.[player.id] ?? 0
  if (yellow > 0) badges.push(`<span class="classic-card yellow" title="累计 ${yellow} 张黄牌">黄 ${yellow}</span>`)
  const injury = entry.injuryDays?.[player.id]
  if (injury) badges.push(`<span class="classic-card red" title="伤停 ${injury} 天">伤 ${injury}</span>`)
  const ban = entry.suspensions?.[player.id]
  if (ban) badges.push(`<span class="classic-card red" title="停赛至第 ${ban.atRound} 轮">停 ${ban.matches}</span>`)
  return badges.join('')
}

function nationalJersey(player: Player, entry: ClassicEntry): string {
  const def = NATIONAL_TEMPLATES[entry.templateId]
  const keeper = player.positions.GK > 0
  return jerseyToken(keeper ? 'classic-kit-keeper' : 'classic-kit-outfield', keeper ? distinctKit('#f2b632', def.color) : def.color, {}, player.number, { text: String(ratingOf(player)) })
}

function visualBoard(team: AITeam, lineup: Lineup, entry: ClassicEntry, disabled: boolean): string {
  const formation = FORMATIONS[lineup.formationId]
  const def = NATIONAL_TEMPLATES[entry.templateId]
  const dis = disabled ? ' disabled' : ''
  const slots = formation.slots.map(slot => {
    const starter = lineup.starters.find(item => item.slotId === slot.id)
    const player = starter ? team.players.find(item => item.id === starter.playerId) : undefined
    const spot = slotPosition(lineup, slot)
    const { left, top } = boardSpot(spot.x, spot.y)
    const position = effectiveSlotPosition(lineup, slot)
    const role = starter?.role ?? slot.defaultRole
    const warning = player && (entry.injuryDays?.[player.id] || entry.suspensions?.[player.id])
    return `<div class="slot ${selectedSlot === slot.id ? 'selected' : ''} ${warning ? 'warn' : ''}" data-key="classic-slot-${esc(slot.id)}" style="left:${left.toFixed(1)}%;top:${top.toFixed(1)}%">
      <span class="slot-pos-tag ${pitchPositionClass(position)}" title="${esc(DETAILED_LABEL(position))}">${position}</span>
      <button type="button" class="slot-dot${player ? ' kit' : ''}" data-action="classic-slot" data-slot="${esc(slot.id)}" aria-pressed="${selectedSlot === slot.id}" aria-label="${esc(`${slot.label} · ${player?.name ?? '空位'}`)}" title="点击编辑职责与行动偏好；球衣下方显示评分">${player ? nationalJersey(player, entry) : '+'}</button>
      ${pick(esc(ROLES[role].label), `<select data-classic-field="role:${slot.id}" aria-label="${esc(slot.label)}职责"${dis}>${rolesForSlot(slot, position).map(id => option(id, role, ROLES[id].label)).join('')}</select>`, 'slot-role')}
      ${pick(esc(player ? shortName(player.name) : '空位'), `<select data-classic-field="starter:${slot.id}" aria-label="${esc(slot.label)}球员"${dis}>${team.players.map(p => option(p.id, player?.id ?? '', `${p.name} · 体能 ${Math.round(entry.condition?.[p.id] ?? 100)}${entry.injuryDays?.[p.id] ? ' · 伤' : ''}${entry.suspensions?.[p.id] ? ' · 停' : ''}`)).join('')}</select>`, 'slot-player')}
    </div>`
  }).join('')
  return `<div class="tac-board" aria-label="首发阵型可视化"><div class="board">
    ${jerseySymbol('classic-kit-outfield', def.color, {})}${jerseySymbol('classic-kit-keeper', distinctKit('#f2b632', def.color), {})}${boardMarkings()}${slots}
  </div></div>`
}

function teamStatusTable(team: AITeam, lineup: Lineup, entry: ClassicEntry): string {
  const starterOf = new Map(lineup.starters.map(starter => [starter.playerId, starter]))
  const bench = new Set(lineup.bench)
  const rows = team.players.map(player => {
    const starter = starterOf.get(player.id)
    const slot = starter && FORMATIONS[lineup.formationId].slots.find(item => item.id === starter.slotId)
    const position = slot ? effectiveSlotPosition(lineup, slot) : mainDetailedPosition(player) ?? (player.positions.GK > 0 ? 'GK' : 'CMF')
    return `<tr class="${starter ? 'me' : ''}">
      <td class="num">${player.number}</td>
      <td class="name-cell"><b>${esc(player.name)}</b><small>${esc(player.enName)}</small></td>
      <td>${esc(DETAILED_LABEL(position))}</td>
      <td>${esc(PLAYER_STYLE_LABEL[player.style] ?? player.style)}</td>
      <td class="num strong">${ratingOf(player)}</td>
      <td>${starter ? tag('首发', 'gold') : bench.has(player.id) ? tag('替补', 'info') : tag('未入选', 'dim')}</td>
      <td>${statusBadges(entry, player)}</td>
    </tr>`
  }).join('')
  return `<details class="classic-team-status" ${section('team-status')}><summary>20 人全队状态表</summary>
    <div class="table-scroll"><table class="dt"><thead><tr><th class="num">#</th><th>球员</th><th>位置</th><th>球风</th><th class="num">评分</th><th>名单</th><th>体能 / 牌 / 伤停</th></tr></thead><tbody>${rows}</tbody></table></div>
  </details>`
}

function lineupEditor(view: ClassicCupView): string {
  if (!view.own) return ''
  const { entry, team } = view.own
  const editing = view.canEdit && draft?.key === editKey(view) ? draft : undefined
  const lineup = editing?.lineup ?? team.lineup
  const plan = editing?.autoSubs ?? entry.autoSubs ?? { ...emptyAutoSubs(), staminaBelow: 45 }
  const labels = (ids: string[], selected: string) => ids.map(id => {
    const p = team.players.find(p => p.id === id)!
    return option(id, selected, `#${p.number} ${p.name} · 体能 ${Math.round(entry.condition?.[id] ?? p.condition ?? 100)}${entry.injuryDays?.[id] ? ' · 伤' : ''}${entry.suspensions?.[id] ? ' · 停' : ''}`)
  }).join('')
  const f = FORMATIONS[lineup.formationId]
  const navigationKey = `${isOnlineMode() ? onlineKey() : game.seed}:${view.seasonIndex}:${entry.id}:${entry.templateId}`
  if (workspaceKey !== navigationKey) {
    workspaceKey = navigationKey
    selectedSlot = 'gk'
  }
  const slot = f.slots.find(item => item.id === selectedSlot) ?? f.slots[0]
  selectedSlot = slot.id
  const starter = lineup.starters.find(item => item.slotId === slot.id)
  const player = team.players.find(item => item.id === starter?.playerId)
  const spot = slotPosition(lineup, slot)
  const position = effectiveSlotPosition(lineup, slot)
  const gk = slot.position === 'GK'
  const disabled = !view.canEdit || ui.completing
  const dis = disabled ? ' disabled' : ''
  const locked = ui.completing ? '正在处理，请稍候' : entry.finish ? `本季${CLASSIC_FINISH[entry.finish]} · 只读` : '本轮阵容已锁定 · 只读'
  const activePlan = MATCH_PLAN_LIST.find(item => item.id === (lineup.matchPlan ?? 'standard'))!
  const controls = (content: string) => `<fieldset class="classic-controls"${dis}>${content}</fieldset>`
  const playerEditor = `<section class="pref-panel classic-player-inspector" data-key="classic-inspector-${esc(slot.id)}" aria-label="球员职责编辑">
    <div class="pref-head"><h3>${esc(player?.name ?? '空位')} <small>${esc(slot.label)}</small></h3>${player ? statusBadges(entry, player) : ''}</div>
    ${controls(`<div class="classic-form-grid">
      <label class="classic-full">首发球员<select data-classic-field="starter:${slot.id}">${labels(team.players.map(p => p.id), starter?.playerId ?? '')}</select></label>
      <label class="classic-full">职责<select data-classic-field="role:${slot.id}">${rolesForSlot(slot, position).map(role => option(role, starter?.role ?? '', ROLES[role].label)).join('')}</select><small>${esc(starter ? ROLES[starter.role].desc : '')}</small></label>
      ${gk ? '' : `<label>纵深 %<input type="number" min="0" max="100" step="1" data-classic-field="x:${slot.id}" value="${Math.round(spot.x * 100)}"></label><label>宽度 %<input type="number" min="0" max="100" step="1" data-classic-field="y:${slot.id}" value="${Math.round(spot.y * 100)}"></label>
      <label class="classic-full">细分位置<select data-classic-field="position:${slot.id}">${PITCH_POSITIONS.filter(p => isValidSlotPosition(spot.x, spot.y, p, false)).map(p => option(p, position, DETAILED_LABEL(p))).join('')}</select></label>`}
    </div><h4>个人行动偏好</h4><div class="classic-form-grid">${rolePreferenceKeys(starter?.role, gk).map(key => {
      const limits = preferenceLimits(starter?.role, key)
      const value = effectivePreferenceValue(starter?.role, lineup.slotPreferences?.[slot.id], key)
      return `<label>${PREFERENCE_META[key].label}<select data-classic-field="pref:${slot.id}:${key}" title="${esc(PREFERENCE_META[key].desc)}">${PREFERENCE_LEVELS.filter(n => n >= limits.min && n <= limits.max).map(n => option(n, value, preferenceLevelLabel(key, n))).join('')}</select></label>`
    }).join('')}</div>`)}
  </section>`
  const activeInstructions = lineup.tacticalInstructions ?? styleByRevision(lineup.tacticalStyle ?? 'blank', 3).instructions
  const instructions = INSTRUCTION_GROUPS.map(group => `<section class="tac-phase"><h3>${esc(group.title)}</h3>${group.fields.map(field => renderTacticalInstructionRow(activeInstructions, field, disabled, 'classic-instruction')).join('')}</section>`).join('')
  const benchCards = lineup.bench.map((id, index) => {
    const player = team.players.find(p => p.id === id)!
    return `<div class="bench-slot" data-key="classic-bench-${index}"><div class="slot-dot kit">${nationalJersey(player, entry)}</div>${pick(esc(shortName(player.name)), `<select data-classic-field="bench:${index}" aria-label="替补 ${index + 1}"${dis}>${labels(team.players.filter(p => !lineup.starters.some(s => s.playerId === p.id)).map(p => p.id), id)}</select>`, 'slot-player')}<small>${statusBadges(entry, player)}</small></div>`
  }).join('')
  const bench = `<section class="panel"><header class="panel-head"><h2>自动换人</h2></header><div class="panel-body">${controls(`<div class="classic-bench-grid">
      <p><label>赛前轮换阈值 <input type="number" min="1" max="99" data-classic-field="preMatch" value="${plan.preMatchStaminaBelow ?? ''}" placeholder="留空关闭"></label></p>
      <p><label>体力换人阈值 <input type="number" min="1" max="99" data-classic-field="stamina" value="${plan.staminaBelow ?? ''}" placeholder="留空关闭"></label> <label><input type="checkbox" data-classic-field="injury"${plan.onInjury ? ' checked' : ''}>受伤自动换人</label></p>
      <label>定时换人 <select data-classic-field="timed:enabled">${option('no', plan.timed.length ? 'yes' : 'no', '关闭')}${option('yes', plan.timed.length ? 'yes' : 'no', '开启')}</select></label>
      ${plan.timed[0] ? `<label>分钟 <input type="number" min="1" max="89" data-classic-field="timed:minute" value="${plan.timed[0].atMinute ?? 60}"></label><label>换下 <select data-classic-field="timed:out">${labels(lineup.starters.map(s => s.playerId), plan.timed[0].outId)}</select></label><label>换上 <select data-classic-field="timed:in">${labels(lineup.bench, plan.timed[0].inId)}</select></label>` : ''}
    </div>`)}</div></section>`
  const style = STYLE_META[lineup.tacticalStyle ?? 'blank']
  const save = `<button type="button" class="btn primary" data-action="classic-cup-save"${disabled || !editing ? ' disabled' : ''}>${ui.completing ? '处理中…' : '保存活动战术'}</button>`
  return `<section class="classic-tactics-workspace" aria-label="国家队战术">
    <div class="page-head"><div class="page-title"><h2>${esc(team.name)} · 国家队战术 ${editing ? '<span class="tag gold head-tag">有未保存更改</span>' : ''}</h2><p class="page-sub">独立 20 人名单 · 活动战术独立保存，不改变主俱乐部阵容。</p></div><div class="page-actions">${save}</div></div>
    ${disabled ? `<div class="banner warn">${locked}</div>` : ''}
    <div class="tactics classic-event-tactics"><div class="tac-main"><section class="panel">
      <header class="tac-bar"><div class="seg" role="group" aria-label="活动阵型">${FORMATION_LIST.filter(item => !item.legacy).map(item => `<button type="button" class="${lineup.formationId === item.id ? 'active' : ''}" aria-pressed="${lineup.formationId === item.id}" data-action="classic-formation" data-formation="${item.id}" title="${esc(item.desc)}"${dis}>${esc(item.label)}</button>`).join('')}</div></header>
      <div class="tac-style-bar"><div class="tac-style-pick"><label class="tac-style-label" for="classic-style">战术风格</label><select id="classic-style" class="compact tac-style-select" data-classic-field="style"${dis}>${Object.values(STYLES_REV3).map(item => option(item.id, lineup.tacticalStyle ?? 'blank', item.name)).join('')}</select></div><div class="tac-style-meta"><span class="tac-style-tagline">${esc(style.tagline)}</span><span class="tac-style-tradeoff"><b class="good-text">优</b> ${esc(style.pros)} · <b class="warn-text">忌</b> ${esc(style.cons)}</span></div></div>
      <div class="tac-style-bar tac-plan-bar"><div class="tac-style-pick"><label class="tac-style-label" for="classic-plan">下场计划</label><select id="classic-plan" class="compact tac-style-select" data-classic-field="plan"${dis}>${MATCH_PLAN_LIST.map(p => option(p.id, lineup.matchPlan ?? 'standard', p.name)).join('')}</select></div><div class="tac-style-meta"><span class="tac-style-tagline">${esc(activePlan.tagline)}</span><span class="tac-style-tradeoff">${esc(activePlan.triggerSummary)}</span></div></div>
      <div class="tac-body"><aside class="tac-plan">${instructions}<section class="tac-phase"><h3>阵型特点</h3><p class="hint flat">${esc(f.desc)}</p></section></aside><div class="tac-pitch">${visualBoard(team, lineup, entry, disabled)}${playerEditor}<p class="hint flat">点击球衣选中球员；球衣下方可直接调整职责与首发。体能、黄牌、伤停只在本活动内生效。</p></div><aside class="tac-bench"><h3>替补 <small>${lineup.bench.length} / ${BENCH_SIZE}</small></h3>${benchCards}</aside></div>
    </section></div><div class="tac-side">${bench}${panel('球员', teamStatusTable(team, lineup, entry))}</div></div>
  </section>`
}

/* ---------- 对手情报与淘汰赛对阵图 ---------- */

function opponentPanel(view: ClassicCupView): string {
  if (!view.opponent) return ''
  const def = NATIONAL_TEMPLATES[view.opponent.templateId]
  const team = nationalTeam(view.opponent.templateId, view.opponent.id)
  const lineup = view.opponent.lineup
  const players = new Map(team.players.map(player => [player.id, player]))
  const formation = FORMATIONS[lineup.formationId]
  const rows = lineup.starters.map(starter => {
    const player = players.get(starter.playerId)
    const slot = formation.slots.find(item => item.id === starter.slotId)
    const position = slot ? effectiveSlotPosition(lineup, slot) : player ? mainDetailedPosition(player) ?? (player.positions.GK > 0 ? 'GK' : 'CMF') : '—'
    return player
      ? `<tr><td class="num">${player.number}</td><td><b>${esc(player.name)}</b></td><td>${esc(DETAILED_LABEL(position))}</td><td>${esc(ROLES[starter.role]?.label ?? starter.role)}</td><td class="num">${player ? ratingOf(player) : '—'}</td></tr>`
      : ''
  }).join('')
  const oppTeam = view.teams.find(item => item.id === view.opponent!.id)
  return panel('下轮对手 · 公开情报', `<div class="classic-opponent-head"><span class="classic-kit large" style="background:${def.color};border-color:${def.accent}"></span><div><h3>${esc(def.name)}${oppTeam ? renderClassicHumanMark(oppTeam) : ''} · ${esc(lineup.formationId)}</h3><p>${esc(def.blurb)}</p><p class="muted small">战术风格：${esc(styleName(lineup.tacticalStyle ?? def.style))} · 比赛计划：${esc(planName(lineup.matchPlan))} · 首发平均 ${Math.round(average(lineup.starters.flatMap(starter => { const player = players.get(starter.playerId); return player ? [ratingOf(player)] : [] })))}</p></div></div>
    <div class="table-scroll"><table class="dt"><thead><tr><th class="num">#</th><th>姓名</th><th>细分位置</th><th>职责</th><th class="num">评分</th></tr></thead><tbody>${rows}</tbody></table></div>
    <p class="hint flat">对手名单为本轮锁定时的公开阵容；只公开国家队模板、阵型、职责和首发，不公开球员体能或伤病。</p>`)
}

function fixtureButton(view: ClassicCupView, fixture: ClassicFixture): string {
  if (!fixture.matchId || ![fixture.homeId, fixture.awayId].includes(view.own?.entry.id ?? '')) return ''
  if (!game.challengeHistory.some(record => record.id === fixture.matchId)) return ''
  return `<button class="btn small ghost" data-action="open-review" data-record="${esc(fixture.matchId)}">战报 / 2D 回放</button>`
}

function renderClassicHumanMark(team: ClassicCupView['teams'][number]): string {
  if (team.ai) return ''
  const country = NATIONAL_TEMPLATES[team.templateId].name
  const club = team.clubName?.trim() || '世界球队'
  return `<span class="human-mark classic-human-mark" ${tipAttrs(`${country} · 真实玩家`, `世界球队：${club}`, { tone: 'good' })}>${icon('user', 12)}</span>`
}

function renderTeamLabel(view: ClassicCupView, id: string): string {
  const team = view.teams.find(item => item.id === id)
  if (!team) return `<span class="classic-team-text">${esc(id)}</span>`
  const name = `${NATIONAL_TEMPLATES[team.templateId].name}${team.id === view.own?.entry.id ? '（你）' : ''}`
  return `<span class="classic-team-label"><span class="classic-team-text">${esc(name)}</span>${renderClassicHumanMark(team)}</span>`
}

function bracketCard(view: ClassicCupView, fixture: ClassicFixture | undefined, placeholderHome: string, placeholderAway: string, round: number): string {
  const home = fixture ? renderTeamLabel(view, fixture.homeId) : `<span class="classic-team-text">${esc(placeholderHome)}</span>`
  const away = fixture ? renderTeamLabel(view, fixture.awayId) : `<span class="classic-team-text">${esc(placeholderAway)}</span>`
  const played = !!fixture?.score
  const homeWin = played && fixture?.winnerId === fixture.homeId
  const awayWin = played && fixture?.winnerId === fixture.awayId
  return `<div class="classic-bracket-match${played ? ' played' : ''}">
    <div class="classic-bracket-team${homeWin ? ' winner' : ''}"><span class="classic-bracket-name">${home}</span><b>${fixture?.score ? fixture.score.home : '—'}</b></div>
    <div class="classic-bracket-team${awayWin ? ' winner' : ''}"><span class="classic-bracket-name">${away}</span><b>${fixture?.score ? fixture.score.away : '—'}</b></div>
    <div class="classic-bracket-meta"><span>${esc(CLASSIC_ROUNDS[round - 1])}${fixture?.shootout ? ` · 点球 ${fixture.shootout.home}:${fixture.shootout.away}` : ''}${view.environments?.[round - 1] ? ` · ${esc(environmentCompactLabel(view.environments[round - 1]))}` : ''}</span>${fixture ? fixtureButton(view, fixture) : ''}</div>
  </div>`
}

function bracketPanel(view: ClassicCupView): string {
  const table = view.table
  if (!table) return ''
  const fixtureOf = (round: number, index: number) => table.fixtures.find(fixture => fixture.round === round && fixture.id === `${table.id}-${round}-${index}`)
  const r16 = ['A1', 'B2', 'C1', 'D2', 'E1', 'F2', 'G1', 'H2', 'B1', 'A2', 'D1', 'C2', 'F1', 'E2', 'H1', 'G2']
  const slot = (index: number) => ({
    home: r16[index * 2] ?? '待定', away: r16[index * 2 + 1] ?? '待定',
  })
  const card = (round: number, index: number, placeholders?: { home: string; away: string }) => {
    const fallback = placeholders ?? slot(index)
    return bracketCard(view, fixtureOf(round, index), fallback.home, fallback.away, round)
  }
  const half = (title: string, offset: number) => `<div class="classic-bracket-half"><h3>${title}</h3><div class="classic-bracket-grid">
    <div class="classic-bracket-column"><h4>16 强</h4>${[0, 1, 2, 3].map(index => card(4, offset + index)).join('')}</div>
    <div class="classic-bracket-column"><h4>8 强</h4>${[0, 1].map(index => card(5, offset / 2 + index, { home: `${title}胜者`, away: `${title}胜者` })).join('')}</div>
    <div class="classic-bracket-column"><h4>半决赛</h4>${card(6, offset / 4, { home: `${title}胜者`, away: `${title}胜者` })}</div>
  </div></div>`
  return panel('淘汰赛对阵图 · 双半区', `<div class="classic-bracket">
    ${half('上半区', 0)}
    ${half('下半区', 4)}
    <div class="classic-bracket-final"><h3>决赛</h3>${card(7, 0, { home: '半决赛胜者', away: '半决赛胜者' })}</div>
  </div><p class="hint flat">16 强按 A1/B2 · C1/D2 · E1/F2 · G1/H2 与 B1/A2 · D1/C2 · F1/E2 · H1/G2 交叉落位；同组前两名在决赛前不会再次相遇。</p>`)
}

/* ---------- 奖励与积分榜 ---------- */

function rewardBonusSummary(finish: ClassicFinish): string {
  const reward = CLASSIC_FINISH_REWARDS[finish]
  if (reward.book) {
    const owned = hasLegendBook(game, reward.book.id, reward.book.tier)
    const name = legendBookLabel(reward.book)
    return owned ? `唯一彩书《${name}》（已拥有，重复夺冠折算商店积分 ${DUPLICATE_ALL_BOOKS_SHOP_POINTS}）` : `唯一彩色技能书《${name}》`
  }
  return `商店积分 ${reward.shopPoints}`
}

function rewardRecord(view: ClassicCupView, seasonIndex: number, finish: ClassicFinish, recordedAt: number, rewardClaimedAt?: number): string {
  const reward = CLASSIC_FINISH_REWARDS[finish]
  const claimed = rewardClaimedAt !== undefined
  const pending = recordedAt <= 0
  const currentSeason = seasonIndex === view.seasonIndex
  return `<div class="classic-reward-record${claimed ? ' claimed' : ' unclaimed'}${currentSeason ? ' current' : ''}">
    <div class="classic-reward-record-main"><b>第 ${seasonIndex} 赛季${currentSeason ? ' · 当前赛季' : ''}</b><span>${tag(CLASSIC_FINISH[finish], finishTone(finish))}</span><small class="muted">${currentSeason ? '本季战绩' : recordedAt ? `记录于 ${new Date(recordedAt).toLocaleDateString('zh-CN')}` : '战绩同步中'} · 金币 ${reward.money.toLocaleString()} + ${esc(rewardBonusSummary(finish))}</small></div>
    ${claimed
      ? tag(`已领取${rewardClaimedAt ? ` · ${new Date(rewardClaimedAt).toLocaleDateString('zh-CN')}` : ''}`, 'good')
      : pending
        ? tag('战绩同步中', 'dim')
        : `<button class="btn small primary" data-action="classic-cup-claim" data-season="${seasonIndex}" ${ui.completing ? 'disabled' : ''}>${ui.completing ? '领取中…' : '领取奖励'}</button>`}
  </div>`
}

function rewardsPanel(view: ClassicCupView): string {
  const records = new Map<number, { finish: ClassicFinish; recordedAt: number; rewardClaimedAt?: number }>()
  for (const [key, record] of Object.entries(game.classicCupFinishes ?? {})) {
    const seasonIndex = Number(key)
    if (Number.isSafeInteger(seasonIndex) && record) records.set(seasonIndex, record)
  }
  // 服务端/单机通常会在同一轮同步写入；若界面先看到 finish，先展示“同步中”，不伪造可领取状态。
  if (view.own?.entry.finish && !records.has(view.seasonIndex)) records.set(view.seasonIndex, { finish: view.own.entry.finish, recordedAt: 0 })
  const sorted = [...records.entries()].sort((a, b) => b[0] - a[0])
  const unclaimed = sorted.filter(([, record]) => record.rewardClaimedAt === undefined && record.recordedAt > 0).length
  const ownFinish = view.own?.entry.finish
  const ownSeason = sorted.find(([season]) => season === view.seasonIndex)?.[1]
  const bookSkill = SPECIAL_BOOK_SKILLS[CLASSIC_CUP_REWARD_BOOK_ID]
  const bookEffect = skillEffectText(CLASSIC_CUP_REWARD_BOOK.id, CLASSIC_CUP_REWARD_BOOK.tier)
  const tableRows = CLASSIC_REWARD_TIERS.map(finish => {
    const reward = CLASSIC_FINISH_REWARDS[finish]
    const active = ownFinish === finish || ownSeason?.finish === finish
    const extraCell = reward.book
      ? `<span class="tip" ${tipAttrs(`唯一彩色技能书 ·《${bookSkill.name}》`, `${bookEffect} 重复夺冠自动折算 ${DUPLICATE_ALL_BOOKS_SHOP_POINTS} 商店积分。`)}>${bookTitle(bookSkill.name, reward.book.tier)}</span>`
      : `商店积分 ${reward.shopPoints}`
    return `<tr class="${active ? 'me' : ''}"><td>${tag(CLASSIC_FINISH[finish], finishTone(finish))}</td><td class="num strong">${reward.money.toLocaleString()}</td><td>${extraCell}</td><td>${active ? '<b>本季战绩</b>' : ''}</td></tr>`
  }).join('')
  return panel('六档奖励 · 赛季末幂等领取', `<div class="classic-reward-layout">
    <div class="table-scroll"><table class="dt"><thead><tr><th>名次</th><th class="num">金币</th><th>附加奖励</th><th>你的战绩</th></tr></thead><tbody>${tableRows}</tbody></table></div>
    <div class="classic-reward-records">${sorted.length ? sorted.map(([season, record]) => rewardRecord(view, season, record.finish, record.recordedAt, record.rewardClaimedAt)).join('') : '<p class="hint">本季尚未产生战绩；小组赛出局或淘汰赛结束后可领取对应档位。</p>'}</div>
  </div>
  <p class="hint flat"><b>冠军唯一彩书《${esc(bookSkill.name)}》</b>：${esc(bookEffect)}（仅本活动冠军获得，重复夺冠自动折算 ${DUPLICATE_ALL_BOOKS_SHOP_POINTS} 商店积分）。</p>
  <p class="hint flat">单账号每赛季仅能领取一档最高名次奖励；历史未领赛季可跨赛季补领。奖励只通过服务端结算，重复请求会被拒绝。${unclaimed ? ` <b>有 ${unclaimed} 个赛季的奖励待领取。</b>` : ''}</p>`)
}

function standingsPanel(view: ClassicCupView): string {
  if (!view.standings.length) return ''
  return panel('A–H 组积分榜', `<div class="grid two pad">${view.standings.map(({ group, rows }) => `<div><h3>${group} 组</h3><table class="dt"><thead><tr><th>队伍</th><th class="num">场</th><th class="num">胜</th><th class="num">平</th><th class="num">负</th><th class="num">进</th><th class="num">失</th><th class="num">净</th><th class="num">分</th></tr></thead><tbody>${rows.map(row => `<tr class="${isOwn(view, row.teamId) ? 'me' : ''}"><td>${renderTeamLabel(view, row.teamId)}</td><td class="num">${row.played}</td><td class="num">${row.won}</td><td class="num">${row.drawn}</td><td class="num">${row.lost}</td><td class="num">${row.gf}</td><td class="num">${row.ga}</td><td class="num">${row.gf - row.ga}</td><td class="num strong">${row.points}</td></tr>`).join('')}</tbody></table></div>`).join('')}</div>`)
}

function fixturesPanel(view: ClassicCupView): string {
  const table = view.table
  if (!table) return ''
  const rounds = [1, 2, 3, 4, 5, 6, 7].map(round => ({ round, fixtures: table.fixtures.filter(fixture => fixture.round === round) })).filter(item => item.fixtures.length)
  return panel('本轮与历史对阵', `<div class="classic-fixture-rounds">${rounds.map(({ round, fixtures }) => `<section class="classic-fixture-round"><h4>${esc(CLASSIC_ROUNDS[round - 1])}</h4>${view.environments?.[round - 1] ? `<div class="muted small" title="${esc(environmentTooltip(view.environments[round - 1]))}">${esc(environmentCompactLabel(view.environments[round - 1]))}</div>` : ''}${fixtures.map(fixture => `<div class="row-line classic-fixture${isOwn(view, fixture.homeId) || isOwn(view, fixture.awayId) ? ' mine' : ''}"><span class="classic-fixture-match">${fixture.group ? `<small class="muted classic-fixture-group">${esc(fixture.group)}组</small>` : ''}${renderTeamLabel(view, fixture.homeId)} <b>${fixture.score ? `${fixture.score.home}:${fixture.score.away}` : 'vs'}</b> ${renderTeamLabel(view, fixture.awayId)}${fixture.shootout ? ` · 点球 ${fixture.shootout.home}:${fixture.shootout.away}` : ''}</span>${fixtureButton(view, fixture)}</div>`).join('')}</section>`).join('')}</div>`, { flush: true })
}

/* ---------- 页面 ---------- */

export function renderClassicCup(): string {
  const view = classicView()
  const now = isOnlineMode() ? serverNow() : Date.now()
  const shift = isOnlineMode() ? 0 : game.season.clockShift ?? 0
  const date = (time: number) => Beijing.format(time + shift)
  const online = isOnlineMode() || game.shared
  const head = pageHead({ kicker: `S${game.season.index} · 赛季活动`, title: '02 经典国家队杯', sub: '8 支固定预设国家队 · 32 队小组赛与淘汰赛 · 不使用主俱乐部卡片、设施或烙印 · 六档奖励赛季末领取' })
  if (!view) return `${head}<p class="hint pad">${loading ? '正在加载活动赛程…' : '载入活动报名与赛程。'} <button class="btn" data-action="classic-cup-refresh">刷新</button></p>`
  const table = view.table
  const own = view.own?.entry
  const active = game.activeMatch?.context.cupId === CLASSIC_CUP_ID
  const next = own ? table?.fixtures.find(fixture => !fixture.score && (fixture.homeId === own.id || fixture.awayId === own.id)) : undefined
  const due = next && now >= view.kickoffs[next.round - 1]
  const register = view.canEnroll
    ? `<div class="pad"><p class="hint">报名截止前可重复换队；换队会以新国家队的默认首发和战术重置活动阵型。同一国家队可被多名玩家同时选择，各自独立。</p><div class="classic-preview-wrap">${previewPanel(view)}</div></div>`
    : `<div class="pad"><p class="hint">${own ? '报名已锁定，以下为赛前预览与公开名单。' : table ? '本期报名已截止；未报名仍可查看上方公开赛程、积分榜与以下 8 支国家队固定名单。' : '本期报名未开放或已截止，仍可查看 8 支国家队的固定名单。'}</p>${previewPanel(view)}</div>`
  const schedulePanel = panel('七轮开球时间 · 全部 :30 档', `<div class="rows">${view.kickoffs.map((time, i) => `<div class="row-line"><b>${CLASSIC_ROUNDS[i]}</b><span>${date(time)}</span>${view.environments?.[i] ? environmentTag(view.environments[i]) : ''}</div>`).join('')}</div>`, { flush: true })
  const registerPanel = panel('选队报名 · 8 选 1', register)
  const drawClosed = !view.canEnroll && !!table
  return `${head}<div class="toolbar classic-toolbar"><b>报名至 ${date(view.enrollmentCloses)}（北京时间） · ${view.registered} 名报名</b>
    ${online ? '<button class="btn" data-action="classic-cup-refresh">刷新赛程</button>' : ''}
    ${online && (active || due) ? '<button class="btn primary" data-action="classic-cup-live">查看 2D 直播</button>' : ''}
    ${!online && due && !own?.finish ? `<button class="btn primary" data-action="classic-cup-settle"${ui.completing ? ' disabled' : ''}>${ui.completing ? '正在模拟本轮…' : '结算到期比赛'}</button>` : ''}
    ${!own && table ? tag('未报名 · 观赛赛程', 'dim') : ''}
    ${own?.finish ? tag(`本季 ${CLASSIC_FINISH[own.finish]}`, finishTone(own.finish)) : ''}</div>
    ${lineupEditor(view)}
    ${drawClosed
      ? `${opponentPanel(view)}
        ${fixturesPanel(view)}
        ${standingsPanel(view)}
        ${bracketPanel(view)}
        ${schedulePanel}
        ${rewardsPanel(view)}
        ${registerPanel}`
      : `${registerPanel}
        ${rewardsPanel(view)}
        ${opponentPanel(view)}
        ${schedulePanel}
        ${bracketPanel(view)}
        ${standingsPanel(view)}
        ${fixturesPanel(view)}`}`
}

export function classicEnrollAction(templateId: NationalTemplateId): ClassicCupAction {
  return { action: 'enroll', templateId, expected: classicView()?.own?.entry.lineage }
}

/** 报名页切换预览：只影响本地展示，不写活动阵容。 */
export function setClassicPreview(templateId: NationalTemplateId | undefined): void {
  previewTemplate = templateId
}
