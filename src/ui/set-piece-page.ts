import type { Lineup, Player } from '../game/types.ts'
import {
  ATTACK_INSTRUCTION_LABELS,
  ATTACK_INSTRUCTIONS,
  DEFENSE_INSTRUCTION_LABELS,
  MAX_ROUTINE_CANDIDATES,
  MAX_ROUTINE_NAME,
  MAX_ROUTINE_SLOTS,
  DEFENSE_INSTRUCTIONS,
  ROUTINE_GROUP_LABELS,
  ROUTINE_KIND_LABELS,
  activeKey,
  activeRoutineFor,
  createRoutine,
  defaultAttackDeployment,
  ensureSetPieceRoutines,
  metricsForPlayer,
  migrateSetPiecePlan,
  resolveSetPieceDeployment,
  sanitizeSetPieceRoutines,
  type Routine,
  type RoutineCandidate,
  type RoutineDeployment,
  type RoutineGroup,
  type RoutineInstruction,
  type DefenseGroup,
  type RoutineKind,
  type RoutinePhase,
  type RoutineSide,
  type RoutineSlot,
  type SetPieceRoutines,
  type SetPieceType,
} from '../game/set-piece-routines.ts'
import { ensureSetPieceRoutines as ensureRoutines } from '../game/set-piece-routines.ts'
import { esc, shortName } from './format.ts'
import { icon, panel, tag } from './components.ts'
import { game, ui } from './state.ts'

const ATTACK_KINDS: readonly RoutineKind[] = ['corner', 'wide_fk', 'deep_fk', 'shooting_fk']
const GROUPS: readonly RoutineGroup[] = ['aerial', 'finisher', 'creator', 'cover']
const DEF_GROUPS: readonly DefenseGroup[] = ['zone', 'man', 'post', 'wall', 'outlet', 'counter']
const GROUP_LETTER: Record<RoutineGroup | DefenseGroup, string> = {
  aerial: 'A', finisher: 'B', creator: 'C', cover: 'D',
  zone: 'Z', man: 'M', post: 'P', wall: 'W', outlet: 'O', counter: 'C',
}

function draftRoutines(draft: Lineup): SetPieceRoutines {
  if (!draft.setPieceRoutines || draft.setPieceRoutines.version !== 2) ensureRoutines(draft)
  return draft.setPieceRoutines!
}

function kindOf(kind: string): Exclude<RoutineKind, never> {
  return (ATTACK_KINDS.includes(kind as never) ? kind : 'corner') as Exclude<RoutineKind, never>
}

function activeOrDraftRoutine(draft: Lineup, kind: RoutineKind, phase: RoutinePhase, side: RoutineSide): Routine {
  const routines = draftRoutines(draft)
  const selected = ui.spRoutineId ? routines.routines.find(routine => routine.id === ui.spRoutineId && routine.kind === kind && routine.phase === phase) : undefined
  const active = selected ?? activeRoutineFor(routines, kind, phase, side)
  if (active) {
    ui.spRoutineId = active.id
    return active
  }
  const created = createRoutine(kind, phase)
  routines.routines.push(created)
  for (const s of ['left', 'right'] as const) routines.active[activeKey(kind, phase, s)] = created.id
  ui.spRoutineId = created.id
  return created
}

function deploymentOf(routine: Routine, side: RoutineSide): RoutineDeployment {
  return routine.sides[side]
}

function candidatesOf(draft: Lineup, roster: Player[]): RoutineCandidate[] {
  const byId = new Map(roster.map(player => [player.id, player]))
  const ids = [...new Set([...draft.starters.map(starter => starter.playerId), ...draft.bench])]
  return ids.flatMap(id => {
    const player = byId.get(id)
    if (!player || player.positions.GK > 0) return []
    return [{ id, name: shortName(player.name), metrics: metricsForPlayer(player) }]
  })
}

function playerOf(roster: Player[], id: string): Player | undefined {
  return roster.find(player => player.id === id)
}

function candidateLabel(player: Player, metric: 'aerial' | 'finisher' | 'creator' | 'cover'): string {
  const metrics = metricsForPlayer(player)
  return `${shortName(player.name)} · ${metric === 'aerial' ? '争顶' : metric === 'finisher' ? '终结' : metric === 'creator' ? '组织' : '防反'} ${Math.round(metrics[metric])}`
}

function groupMetric(group: RoutineGroup | DefenseGroup): 'aerial' | 'finisher' | 'creator' | 'cover' {
  if (group === 'outlet') return 'creator'
  if (group === 'counter') return 'cover'
  if (group === 'zone' || group === 'man' || group === 'post' || group === 'wall') return 'aerial'
  return group
}

function slotCode(slot: RoutineSlot, slots: RoutineSlot[]): string {
  const group = slot.group
  const index = slots.filter(item => item.group === group).indexOf(slot)
  return `${GROUP_LETTER[group] ?? '?'}${Math.max(0, index) + 1}`
}

function instructionOptions(group: RoutineGroup | DefenseGroup, phase: RoutinePhase, selected: string): string {
  if (phase === 'attack') return (ATTACK_INSTRUCTIONS[group as RoutineGroup] ?? []).map(instruction =>
    `<option value="${esc(instruction)}" ${instruction === selected ? 'selected' : ''}>${esc(ATTACK_INSTRUCTION_LABELS[instruction])}</option>`).join('')
  return (DEFENSE_INSTRUCTIONS[group as DefenseGroup] ?? []).map(instruction =>
    `<option value="${esc(instruction)}" ${instruction === selected ? 'selected' : ''}>${esc(DEFENSE_INSTRUCTION_LABELS[instruction])}</option>`).join('')
}

function takerOptions(draft: Lineup, roster: Player[], selected: string | undefined, metric: 'creator' | 'finisher'): string {
  const starterIds = new Set(draft.starters.map(starter => starter.playerId))
  return [...roster]
    .filter(player => player.positions.GK <= 0)
    .sort((a, b) => metricsForPlayer(b)[metric] - metricsForPlayer(a)[metric])
    .map(player => `<option value="${esc(player.id)}" ${player.id === selected ? 'selected' : ''}>${esc(candidateLabel(player, metric))}${starterIds.has(player.id) ? '（首发）' : '（替补）'}</option>`).join('')
}

function routinePicker(draft: Lineup, kind: Exclude<RoutineKind, never>, phase: RoutinePhase, side: RoutineSide, routine: Routine): string {
  const routines = draftRoutines(draft).routines.filter(item => item.kind === kind && item.phase === phase)
  const active = draftRoutines(draft).active[activeKey(kind, phase, side)]
  return `<div class="sp2-schemes">
    ${routines.map(item => `<button type="button" class="btn small ${item.id === routine.id ? 'primary' : 'ghost'}" data-sp2-routine="${esc(item.id)}" title="${item.id === active ? '比赛启用方案' : '编辑草稿'}">${esc(item.name)}${item.id === active ? ' ✓' : ''}</button>`).join('')}
    <button type="button" class="btn small ghost" data-sp2-new title="新增方案">${icon('plus', 13)}新增</button>
    <button type="button" class="btn small ghost" data-sp2-copy title="复制当前方案">复制</button>
    <button type="button" class="btn small ghost" data-sp2-rename title="重命名当前方案">重命名</button>
    <button type="button" class="btn small ghost" data-sp2-delete title="删除当前方案" ${routines.length <= 1 ? 'disabled' : ''}>删除</button>
    <button type="button" class="btn small ghost" data-sp2-activate ${routine.id === active ? 'disabled' : ''}>设为比赛方案</button>
    <button type="button" class="btn small ghost" data-sp2-mirror title="把当前侧镜像复制到另一侧">镜像到另一侧</button>
  </div>`
}

function slotRows(draft: Lineup, roster: Player[], routine: Routine, side: RoutineSide, disabled: boolean, preview: ReturnType<typeof resolveSetPieceDeployment>, phase: RoutinePhase): string {
  const deployment = deploymentOf(routine, side)
  const candidates = candidatesOf(draft, roster)
  const groups = phase === 'attack' ? GROUPS : DEF_GROUPS
  return groups.map(group => {
    const slots = deployment.slots.filter(slot => slot.group === group).sort((a, b) => a.priority - b.priority || a.slotId.localeCompare(b.slotId))
    const codeList = slots.map(slot => slotCode(slot, deployment.slots))
    return `<section class="sp2-group" data-sp2-group="${group}">
      <header class="sp2-group-head"><b>${GROUP_LETTER[group]} ${ROUTINE_GROUP_LABELS[group]}</b><span class="muted small">${slots.length} 人</span><button type="button" class="btn small ghost" data-sp2-slot-add="${group}" ${disabled || deployment.slots.length >= MAX_ROUTINE_SLOTS ? 'disabled' : ''}>＋</button></header>
      ${slots.map((slot, index) => {
        const code = codeList[index]
        const assigned = preview.assignments.find(item => item.slotId === slot.slotId)
        const chosen = slot.candidateIds[0]
        const chosenPlayer = chosen ? playerOf(roster, chosen) : undefined
        const fallback = slot.group === 'cover' && slot.instruction === 'stay_if_needed'
        return `<div class="sp2-slot ${ui.spSelectedSlot === slot.slotId ? 'is-selected' : ''}" data-sp2-select-slot="${esc(slot.slotId)}" data-sp2-slot-row="${esc(slot.slotId)}">
          <div class="sp2-slot-code">${esc(code)}</div>
          <div class="sp2-slot-main">
            <div class="sp2-slot-line">
              <select class="compact" data-sp2-slot-instruction="${esc(slot.slotId)}" ${disabled ? 'disabled' : ''} aria-label="${esc(code)} 指令">${instructionOptions(group, phase, slot.instruction)}</select>
              <select class="compact" data-sp2-slot-candidate="${esc(slot.slotId)}" ${disabled ? 'disabled' : ''} aria-label="${esc(code)} 执行人">
                <option value="" ${!chosen ? 'selected' : ''}>自动分配${assigned?.playerId ? ` · ${esc(shortName(playerOf(roster, assigned.playerId)?.name ?? ''))}` : ''}</option>
                ${candidates.map(candidate => `<option value="${esc(candidate.id)}" ${candidate.id === chosen ? 'selected' : ''}>${esc(candidateLabel(playerOf(roster, candidate.id)!, groupMetric(group)))}</option>`).join('')}
              </select>
            </div>
            ${fallback ? `<div class="sp2-slot-line"><span class="muted small">否则</span><select class="compact" data-sp2-slot-fallback="${esc(slot.slotId)}" ${disabled ? 'disabled' : ''} aria-label="${esc(code)} 备用指令">
              <option value="" ${!slot.fallbackInstruction ? 'selected' : ''}>不执行备用（留守）</option>
              ${ATTACK_INSTRUCTIONS.cover.filter(item => item !== 'stay_if_needed').map(item => `<option value="${esc(item)}" ${item === slot.fallbackInstruction ? 'selected' : ''}>${esc(ATTACK_INSTRUCTION_LABELS[item])}</option>`).join('')}
            </select></div>` : ''}
            <div class="sp2-slot-meta"><span class="dim">${chosenPlayer ? `首选 ${esc(shortName(chosenPlayer.name))}` : '候选按推荐排序'}${assigned?.fallbackApplied ? ' · 条件触发备用' : ''}</span><span class="sp2-slot-actions">
              <button type="button" class="btn tiny" data-sp2-slot-up="${esc(slot.slotId)}" ${disabled ? 'disabled' : ''} title="上移">↑</button>
              <button type="button" class="btn tiny" data-sp2-slot-down="${esc(slot.slotId)}" ${disabled ? 'disabled' : ''} title="下移">↓</button>
              <select class="compact tiny" data-sp2-slot-group="${esc(slot.slotId)}" ${disabled ? 'disabled' : ''} aria-label="${esc(code)} 移动到分组">${groups.map(item => `<option value="${item}" ${item === group ? 'selected' : ''}>${GROUP_LETTER[item]}</option>`).join('')}</select>
              <button type="button" class="btn tiny ghost" data-sp2-slot-remove="${esc(slot.slotId)}" ${disabled ? 'disabled' : ''} title="移除职责">✕</button>
            </span></div>
          </div>
        </div>`
      }).join('') || '<p class="hint flat">这一组还没有职责。</p>'}
    </section>`
  }).join('')
}

function previewPitch(draft: Lineup, roster: Player[], routine: Routine, side: RoutineSide, preview: ReturnType<typeof resolveSetPieceDeployment>): string {
  const showStarters = ui.spShowStarters
  const byId = new Map(roster.map(player => [player.id, player]))
  const slotMap = new Map(preview.assignments.map(item => [item.slotId, item]))
  const slots = deploymentOf(routine, side).slots
  const points = preview.assignments.map(item => {
    const code = slotCode(slots.find(slot => slot.slotId === item.slotId)!, slots)
    const player = byId.get(item.playerId)
    const label = showStarters ? (player ? `${player.number ?? ''} ${shortName(player.name)}` : item.playerId) : code
    return `<button type="button" class="sp2-point ${ui.spSelectedSlot === item.slotId ? 'is-selected' : ''} path-${item.path}" style="left:${(item.anchor.x * 100).toFixed(2)}%;top:${(item.anchor.y * 100).toFixed(2)}%" data-sp2-select-slot="${esc(item.slotId)}" title="${esc(code)} · ${esc(ATTACK_INSTRUCTION_LABELS[item.instruction as keyof typeof ATTACK_INSTRUCTION_LABELS] ?? item.instruction)} · ${esc(player?.name ?? item.playerId)}"><span>${esc(label)}</span></button>`
  }).join('')
  const taker = preview.takerId ? byId.get(preview.takerId) : undefined
  return `<div class="sp2-pitch">
    <div class="sp2-pitch-goal sp2-pitch-goal-top"></div>
    <div class="sp2-pitch-goal sp2-pitch-goal-bottom"></div>
    <div class="sp2-pitch-box sp2-pitch-box-top"></div>
    <div class="sp2-pitch-box sp2-pitch-box-bottom"></div>
    <div class="sp2-pitch-spot"></div>
    ${points}
    <div class="sp2-taker" title="主罚点">${esc(taker ? shortName(taker.name) : '主罚')}</div>
    <div class="sp2-path-note">实线：启动跑位 · 虚线：条件/备用 · 圆点：职责锚点</div>
  </div>`
}

function deliveryEditor(draft: Lineup, roster: Player[], routine: Routine, side: RoutineSide, disabled: boolean): string {
  const deployment = deploymentOf(routine, side)
  const starterIds = new Set(draft.starters.map(starter => starter.playerId))
  const metric = routine.kind === 'shooting_fk' ? 'finisher' : 'creator'
  const taker = deployment.takerOrder[0]
  const hasShort = deployment.slots.some(slot => slot.instruction === 'short_support')
  return `<div class="sp2-card">
    <div class="sp2-card-head"><b>主罚与球路</b><span class="muted small">${deployment.takerOrder.length} 顺位</span></div>
    <div class="sp2-form">
      <label><span>主罚优先</span><select class="compact" data-sp2-taker ${disabled ? 'disabled' : ''}><option value="" ${!taker ? 'selected' : ''}>自动（按属性选择）</option>${takerOptions(draft, roster, taker, metric)}</select></label>
      ${deployment.takerOrder.length > 1 ? `<p class="hint flat">备用顺位：${deployment.takerOrder.slice(1).map(id => esc(shortName(roster.find(player => player.id === id)?.name ?? id))).join(' → ')}</p>` : ''}
      <label><span>传递</span><select class="compact" data-sp2-delivery ${disabled ? 'disabled' : ''}>${([
        ['auto', '自动'], ['inswing', '内弧'], ['outswing', '外弧'], ['short', '短传'], ['shot', '直接射门'],
      ] as const).map(([value, label]) => `<option value="${value}" ${deployment.delivery === value ? 'selected' : ''}>${label}</option>`).join('')}</select></label>
      ${deployment.delivery === 'short' ? `<p class="hint flat">短传需要至少一个 C 组「接应短传」；当前${hasShort ? '已满足' : '缺少接应，保存前请补上'}。</p>` : ''}
      <label><span>瞄准</span><select class="compact" data-sp2-target ${disabled || deployment.delivery === 'shot' ? 'disabled' : ''}>${([
        ['auto', '自动'], ['near', '近门柱'], ['far', '远门柱'], ['central', '禁区中央'],
      ] as const).map(([value, label]) => `<option value="${value}" ${deployment.target === value ? 'selected' : ''}>${label}</option>`).join('')}</select></label>
      <p class="hint flat">内/外弧只改变球路，不直接增加成功率；脚型不匹配只提示，不阻止保存。</p>
    </div>
  </div>`
}

function selectedSlotPanel(roster: Player[], routine: Routine, side: RoutineSide, preview: ReturnType<typeof resolveSetPieceDeployment>): string {
  const slotId = ui.spSelectedSlot
  const slot = slotId ? deploymentOf(routine, side).slots.find(item => item.slotId === slotId) : undefined
  const assigned = slotId ? preview.assignments.find(item => item.slotId === slotId) : undefined
  if (!slot || !assigned) return '<div class="sp2-card"><p class="hint flat">点击左侧职责或球场圆点查看执行人、锚点与回退原因。</p></div>'
  const player = playerOf(roster, assigned.playerId)
  const instruction = (preview.phase === 'attack'
    ? ATTACK_INSTRUCTION_LABELS[assigned.instruction as keyof typeof ATTACK_INSTRUCTION_LABELS]
    : DEFENSE_INSTRUCTION_LABELS[assigned.instruction as keyof typeof DEFENSE_INSTRUCTION_LABELS]) ?? assigned.instruction
  return `<div class="sp2-card">
    <div class="sp2-card-head"><b>${esc(slotCode(slot, deploymentOf(routine, side).slots))} · ${esc(instruction)}</b>${assigned.fallbackApplied ? tag('条件备用已触发', 'warn') : ''}</div>
    <p class="flat"><b>${esc(player?.name ?? assigned.playerId)}</b> <span class="muted">${player ? `CA ${Math.round(player.attrs.shooting + player.attrs.passing + player.attrs.heading) / 3}` : ''}</span></p>
    <p class="hint flat">锚点 ${Math.round(assigned.anchor.x * 100)}% / ${Math.round(assigned.anchor.y * 100)}% · ${assigned.path === 'run' ? '启动跑位' : assigned.path === 'hold' ? '静态占位' : assigned.path === 'support' ? '接应/二点' : '反击保护'}</p>
    ${preview.reasons.length ? `<p class="hint flat warn-text">${preview.reasons.map(esc).join('；')}</p>` : ''}
  </div>`
}

function schemePreview(draft: Lineup, roster: Player[], routine: Routine, side: RoutineSide): string {
  const candidates = candidatesOf(draft, roster)
  const preview = resolveSetPieceDeployment(routine, candidates, { side, autoTakerId: candidates[0]?.id, opponentCounterCount: 1 })
  return `<div class="sp2-preview">
    ${previewPitch(draft, roster, routine, side, preview)}
    ${selectedSlotPanel(roster, routine, side, preview)}
    <div class="sp2-card"><div class="sp2-card-head"><b>分配与风险</b><span class="muted small">${preview.assignments.length} / ${deploymentOf(routine, side).slots.length} 人</span></div>
      <p class="hint flat">${preview.phase === 'attack' ? `主罚：${esc(preview.takerId ? shortName(roster.find(player => player.id === preview.takerId)?.name ?? preview.takerId) : '自动选择')} · 留守 ${preview.coverCount} 人` : `防守部署 ${preview.assignments.length} 人 · 门将固定`}</p>
      ${preview.delivery === 'short' && !preview.shortReceiverId ? '<p class="hint flat warn-text">短传缺少接应，保存会被拦截。</p>' : ''}
      ${preview.reasons.length ? `<p class="hint flat warn-text">${preview.reasons.map(esc).join('；')}</p>` : '<p class="hint flat">分配顺序：主罚/门将 → 手动首选 → 职责优先级 → 推荐属性 → 稳定 ID。</p>'}
    </div>
    <p class="hint flat">预览与实战共用同一个 resolver；换人、红牌、受伤只在下一次定位球部署时重新解析，不回写草稿。</p>
  </div>`
}

function penaltyEditor(draft: Lineup, roster: Player[], disabled: boolean): string {
  const plan = draft.setPiecePlan?.penalties ?? { shootoutOrder: [] }
  const starterIds = new Set(draft.starters.map(starter => starter.playerId))
  const order = plan.shootoutOrder ?? []
  return `<div class="sp2-card">
    <div class="sp2-card-head"><b>点球</b><span class="muted small">常规主罚与大战顺位分开</span></div>
    <label><span>常规点球主罚</span><select class="compact" data-sp2-penalty-taker ${disabled ? 'disabled' : ''}><option value="" ${!plan.takerId ? 'selected' : ''}>自动（射门 + 冷静）</option>${takerOptions(draft, roster, plan.takerId, 'finisher')}</select></label>
    <p class="hint flat">大战顺位只从终场仍在场的球员里选；替补未上场不会主罚。顺序不足时按射门 + 冷静自动补全。</p>
    ${order.map((id, index) => `<div class="sp2-order"><span>${index + 1}</span><select class="compact" data-sp2-order-index="${index}" ${disabled ? 'disabled' : ''}>${roster.map(player => `<option value="${esc(player.id)}" ${player.id === id ? 'selected' : ''}>${esc(shortName(player.name))}${starterIds.has(player.id) ? '（首发）' : '（替补）'}</option>`).join('')}</select><button type="button" class="btn tiny ghost" data-sp2-order-clear="${index}" ${disabled ? 'disabled' : ''}>✕</button></div>`).join('')}
    ${order.length < 5 ? `<select class="compact" data-sp2-order-add ${disabled ? 'disabled' : ''}><option value="">＋ 添加第 ${order.length + 1} 顺位</option>${roster.filter(player => !order.includes(player.id)).map(player => `<option value="${esc(player.id)}">${esc(shortName(player.name))}${starterIds.has(player.id) ? '（首发）' : '（替补）'}</option>`).join('')}</select>` : ''}
    <button type="button" class="btn small ghost" data-sp2-order-auto ${disabled ? 'disabled' : ''}>一键推荐</button>
  </div>`
}

export function renderSetPiecePage(options: { draft: Lineup; roster: Player[]; disabled: boolean }): string {
  const { draft, roster, disabled } = options
  draftRoutines(draft)
  const kind = kindOf(ui.spKind as string) as RoutineKind
  const phase = ui.spPhase
  const side = ui.spSide
  if (ui.spKind === 'penalty') {
    return `<div class="sp2-page"><div class="sp2-top"><div class="sp2-type-tabs">${([...ATTACK_KINDS, 'penalty'] as const).map(value => `<button type="button" class="btn small ${ui.spKind === value ? 'primary' : 'ghost'}" data-sp2-kind="${value}">${value === 'penalty' ? '点球' : ROUTINE_KIND_LABELS[value]}</button>`).join('')}</div></div>${penaltyEditor(draft, roster, disabled)}</div>`
  }
  const routine = activeOrDraftRoutine(draft, kind, phase, side)
  const previewCandidates = candidatesOf(draft, roster)
  const preview = resolveSetPieceDeployment(routine, previewCandidates, { side, autoTakerId: previewCandidates[0]?.id, opponentCounterCount: 1 })
  return `<div class="sp2-page">
    <div class="sp2-top">
      <div class="sp2-type-tabs">${([...ATTACK_KINDS, 'penalty'] as const).map(value => `<button type="button" class="btn small ${ui.spKind === value ? 'primary' : 'ghost'}" data-sp2-kind="${value}">${value === 'penalty' ? '点球' : ROUTINE_KIND_LABELS[value]}</button>`).join('')}</div>
      <div class="sp2-side-tabs"><button type="button" class="btn small ${phase === 'attack' ? 'primary' : 'ghost'}" data-sp2-phase="attack">进攻</button><button type="button" class="btn small ${phase === 'defend' ? 'primary' : 'ghost'}" data-sp2-phase="defend">防守</button><button type="button" class="btn small ${side === 'left' ? 'primary' : 'ghost'}" data-sp2-side="left">左侧</button><button type="button" class="btn small ${side === 'right' ? 'primary' : 'ghost'}" data-sp2-side="right">右侧</button><label class="sp2-check"><input type="checkbox" data-sp2-show-starters ${ui.spShowStarters ? 'checked' : ''}>显示首发</label></div>
    </div>
    ${routinePicker(draft, kind, phase, side, routine)}
    <div class="sp2-grid">
      <div class="sp2-commands">
        ${phase === 'attack' ? deliveryEditor(draft, roster, routine, side, disabled) : `<div class="sp2-card"><div class="sp2-card-head"><b>防守部署</b>${tag('独立方案', 'info')}</div><p class="hint flat">区域、盯人、门柱保护与反击职责分开配置；门将不参与普通职责拖拽。人墙与合法性检查沿用比赛规则。</p></div>`}
        ${slotRows(draft, roster, routine, side, disabled, preview, phase)}
      </div>
      <aside class="sp2-preview-col">${schemePreview(draft, roster, routine, side)}</aside>
    </div>
  </div>`
}

export function renderSetPieceSummary(options: { draft: Lineup; disabled: boolean }): string {
  const { draft, disabled } = options
  const routines = draftRoutines(draft)
  const summary = routines.routines.map(routine => `<li>${esc(routine.name)} · ${esc(ROUTINE_KIND_LABELS[routine.kind])} · ${routineSummaryText(routine)}</li>`).join('')
  return panel('定位球战术 <small>独立子页</small>', `<p class="hint flat">定位球已移到独立子页，按方案、左右侧和逐人职责编辑；主页面只保留摘要。</p><ul class="sp2-summary-list">${summary || '<li>尚未配置方案</li>'}</ul><button type="button" class="btn primary wide" data-action="lineup-tab" data-tab="set-piece" ${disabled ? 'disabled' : ''}>${icon('tactics', 14)}进入定位球战术</button>`)
}

export function routineSummaryText(routine: Routine): string {
  const count = (side: RoutineSide) => routine.sides[side].slots.length
  return `左 ${count('left')} 人 / 右 ${count('right')} 人`
}

export function bindSetPiecePageHandlers(options: {
  isActiveScreen: () => boolean
  isLocked: () => boolean
  getDraft: () => Lineup
  getRoster: () => Player[]
  updateDraft: (mutator: (draft: Lineup) => void) => void
  refresh: () => void
  announce: (msg: string) => void
}): void {
  if (typeof document === 'undefined') return
  let bound = false
  if (bound) return
  bound = true
  const guard = (): boolean => {
    if (!options.isLocked()) return false
    options.announce('阵容已锁定：开赛前 30 分钟内不能修改定位球战术。')
    return true
  }
  const edit = (mutator: (draft: Lineup, routines: SetPieceRoutines, routine: Routine, side: RoutineSide) => void): void => {
    options.updateDraft(draft => {
      const routines = draftRoutines(draft)
      const kind = kindOf(ui.spKind as string) as RoutineKind
      const routine = activeOrDraftRoutine(draft, kind, ui.spPhase, ui.spSide)
      mutator(draft, routines, routine, ui.spSide)
      draft.setPieceRoutines = routines
    })
    options.refresh()
  }
  const findSlot = (routine: Routine, side: RoutineSide, slotId: string): RoutineSlot | undefined =>
    deploymentOf(routine, side).slots.find(slot => slot.slotId === slotId)
  const normalizePriorities = (deployment: RoutineDeployment): void => {
    deployment.slots.forEach((slot, index) => { slot.priority = index + 1 })
  }

  document.addEventListener('click', event => {
    if (!options.isActiveScreen() || ui.lineupTab !== 'set-piece') return
    const target = event.target as HTMLElement
    const kind = target.closest<HTMLElement>('[data-sp2-kind]')?.dataset.sp2Kind
    if (kind) {
      ui.spKind = kind as SetPieceType
      ui.spRoutineId = null
      ui.spSelectedSlot = null
      options.refresh()
      return
    }
    const phase = target.closest<HTMLElement>('[data-sp2-phase]')?.dataset.sp2Phase
    if (phase === 'attack' || phase === 'defend') {
      ui.spPhase = phase
      ui.spRoutineId = null
      ui.spSelectedSlot = null
      options.refresh()
      return
    }
    const side = target.closest<HTMLElement>('[data-sp2-side]')?.dataset.sp2Side
    if (side === 'left' || side === 'right') {
      ui.spSide = side
      ui.spSelectedSlot = null
      options.refresh()
      return
    }
    const routineId = target.closest<HTMLElement>('[data-sp2-routine]')?.dataset.sp2Routine
    if (routineId) {
      ui.spRoutineId = routineId
      ui.spSelectedSlot = null
      options.refresh()
      return
    }
    const selected = target.closest<HTMLElement>('[data-sp2-select-slot]')?.dataset.sp2SelectSlot
    if (selected) {
      ui.spSelectedSlot = selected
      options.refresh()
      return
    }
    if (guard()) return
    if (target.closest('[data-sp2-new]')) {
      edit((draft, routines, _routine, side) => {
        const created = createRoutine(kindOf(ui.spKind), ui.spPhase)
        routines.routines.push(created)
        routines.active[activeKey(created.kind, created.phase, side)] = created.id
        ui.spRoutineId = created.id
      })
      return
    }
    if (target.closest('[data-sp2-copy]')) {
      edit((_draft, routines, routine) => {
        const copy = structuredClone(routine)
        copy.id = `routine-${routine.kind}-copy-${Date.now().toString(36)}`
        copy.name = `${routine.name} 副本`.slice(0, MAX_ROUTINE_NAME)
        routines.routines.push(copy)
        ui.spRoutineId = copy.id
      })
      return
    }
    if (target.closest('[data-sp2-rename]')) {
      const name = typeof window !== 'undefined' ? window.prompt('方案名称', options.getDraft().setPieceRoutines?.routines.find(item => item.id === ui.spRoutineId)?.name ?? '') : null
      if (name !== null && name.trim()) edit((_draft, _routines, routine) => { routine.name = name.trim().slice(0, MAX_ROUTINE_NAME) })
      return
    }
    if (target.closest('[data-sp2-delete]')) {
      const routineId = ui.spRoutineId
      if (!routineId) return
      if (typeof window !== 'undefined' && !window.confirm('删除这套定位球方案？')) return
      edit((_draft, routines, routine) => {
        if (routines.routines.filter(item => item.kind === routine.kind && item.phase === routine.phase).length <= 1) return
        routines.routines = routines.routines.filter(item => item.id !== routine.id)
        for (const side of ['left', 'right'] as const) {
          const key = activeKey(routine.kind, routine.phase, side)
          if (routines.active[key] === routine.id) routines.active[key] = routines.routines.find(item => item.kind === routine.kind && item.phase === routine.phase)!.id
        }
        ui.spRoutineId = routines.routines.find(item => item.kind === routine.kind && item.phase === routine.phase)?.id ?? null
      })
      return
    }
    if (target.closest('[data-sp2-activate]')) {
      edit((_draft, routines, routine, side) => { routines.active[activeKey(routine.kind, routine.phase, side)] = routine.id })
      return
    }
    if (target.closest('[data-sp2-mirror]')) {
      edit((_draft, _routines, routine, side) => {
        const other: RoutineSide = side === 'left' ? 'right' : 'left'
        routine.sides[other] = structuredClone(routine.sides[side])
      })
      return
    }
    const addGroup = target.closest<HTMLElement>('[data-sp2-slot-add]')?.dataset.sp2SlotAdd as RoutineGroup | DefenseGroup | undefined
    if (addGroup) {
      edit((_draft, _routines, routine, side) => {
        const deployment = deploymentOf(routine, side)
        if (deployment.slots.length >= MAX_ROUTINE_SLOTS) return
        const same = deployment.slots.filter(slot => slot.group === addGroup).length
        const slotId = `${addGroup[0]}${same + 1}${Date.now().toString(36).slice(-3)}`
        const instruction = ui.spPhase === 'attack' ? ATTACK_INSTRUCTIONS[addGroup as RoutineGroup][0] : DEFENSE_INSTRUCTIONS[addGroup as DefenseGroup][0]
        deployment.slots.push({ slotId, group: addGroup, instruction, candidateIds: [], priority: deployment.slots.length + 1 })
      })
      return
    }
    const remove = target.closest<HTMLElement>('[data-sp2-slot-remove]')?.dataset.sp2SlotRemove
    if (remove) {
      edit((_draft, _routines, routine, side) => {
        const deployment = deploymentOf(routine, side)
        deployment.slots = deployment.slots.filter(slot => slot.slotId !== remove)
        normalizePriorities(deployment)
        if (ui.spSelectedSlot === remove) ui.spSelectedSlot = null
      })
      return
    }
    const up = target.closest<HTMLElement>('[data-sp2-slot-up]')?.dataset.sp2SlotUp
    const down = target.closest<HTMLElement>('[data-sp2-slot-down]')?.dataset.sp2SlotDown
    if (up || down) {
      edit((_draft, _routines, routine, side) => {
        const deployment = deploymentOf(routine, side)
        const sorted = [...deployment.slots].sort((a, b) => a.priority - b.priority)
        const index = sorted.findIndex(slot => slot.slotId === (up ?? down))
        const swap = up ? index - 1 : index + 1
        if (index < 0 || swap < 0 || swap >= sorted.length) return
        ;[sorted[index], sorted[swap]] = [sorted[swap], sorted[index]]
        deployment.slots = sorted.map((slot, i) => ({ ...slot, priority: i + 1 }))
      })
      return
    }
    if (target.closest('[data-sp2-order-auto]')) {
      options.updateDraft(draft => {
        const roster = options.getRoster()
        const order = [...draft.starters.map(starter => starter.playerId)]
          .map(id => roster.find(player => player.id === id))
          .filter((player): player is Player => !!player && player.positions.GK <= 0)
          .sort((a, b) => (b.attrs.shooting + b.attrs.composure) - (a.attrs.shooting + a.attrs.composure))
          .slice(0, 5)
          .map(player => player.id)
        draft.setPiecePlan = { ...(draft.setPiecePlan ?? {}), penalties: { ...(draft.setPiecePlan?.penalties ?? { shootoutOrder: [] }), shootoutOrder: order } }
      })
      options.refresh()
      return
    }
    const clear = target.closest<HTMLElement>('[data-sp2-order-clear]')?.dataset.sp2OrderClear
    if (clear !== undefined) {
      options.updateDraft(draft => {
        const order = [...(draft.setPiecePlan?.penalties?.shootoutOrder ?? [])]
        order.splice(Number(clear), 1)
        draft.setPiecePlan = { ...(draft.setPiecePlan ?? {}), penalties: { ...(draft.setPiecePlan?.penalties ?? { shootoutOrder: [] }), shootoutOrder: order } }
      })
      options.refresh()
    }
  })

  document.addEventListener('change', event => {
    if (!options.isActiveScreen() || ui.lineupTab !== 'set-piece') return
    const target = event.target as HTMLInputElement | HTMLSelectElement
    if (target.matches('[data-sp2-show-starters]')) {
      ui.spShowStarters = (target as HTMLInputElement).checked
      options.refresh()
      return
    }
    if (guard()) return
    const slotId = target.dataset.sp2SlotInstruction
    const fallbackId = target.dataset.sp2SlotFallback
    const candidateId = target.dataset.sp2SlotCandidate
    const group = target.dataset.sp2SlotGroup
    if (slotId || fallbackId || candidateId || group) {
      edit((_draft, _routines, routine, side) => {
        const slot = findSlot(routine, side, slotId ?? fallbackId ?? candidateId ?? group ?? '')
        if (!slot) return
        if (slotId) slot.instruction = target.value as RoutineInstruction
        else if (fallbackId) {
          if (target.value) slot.fallbackInstruction = target.value as RoutineInstruction
          else delete slot.fallbackInstruction
        } else if (candidateId) {
          slot.candidateIds = target.value ? [target.value, ...slot.candidateIds.filter(id => id !== target.value)].slice(0, MAX_ROUTINE_CANDIDATES) : []
        } else if (group && GROUPS.includes(target.value as RoutineGroup)) {
          slot.group = target.value as RoutineGroup | DefenseGroup
          slot.instruction = ui.spPhase === 'attack'
            ? ATTACK_INSTRUCTIONS[target.value as RoutineGroup][0]
            : DEFENSE_INSTRUCTIONS[target.value as DefenseGroup][0]
          delete slot.fallbackInstruction
        }
      })
      return
    }
    if (target.matches('[data-sp2-taker]')) {
      edit((_draft, _routines, routine, side) => {
        const deployment = deploymentOf(routine, side)
        deployment.takerOrder = target.value ? [target.value] : []
      })
      return
    }
    if (target.matches('[data-sp2-delivery]')) {
      edit((_draft, _routines, routine, side) => { deploymentOf(routine, side).delivery = target.value as RoutineDeployment['delivery'] })
      return
    }
    if (target.matches('[data-sp2-target]')) {
      edit((_draft, _routines, routine, side) => { deploymentOf(routine, side).target = target.value as RoutineDeployment['target'] })
      return
    }
    if (target.matches('[data-sp2-penalty-taker]')) {
      options.updateDraft(draft => {
        draft.setPiecePlan = { ...(draft.setPiecePlan ?? {}), penalties: { ...(draft.setPiecePlan?.penalties ?? { shootoutOrder: [] }), ...(target.value ? { takerId: target.value } : {}) } }
        if (!target.value && draft.setPiecePlan?.penalties) delete draft.setPiecePlan.penalties.takerId
      })
      options.refresh()
      return
    }
    const addIndex = target.dataset.sp2OrderAdd
    if (addIndex !== undefined) {
      if (!target.value) return
      options.updateDraft(draft => {
        const order = [...(draft.setPiecePlan?.penalties?.shootoutOrder ?? [])]
        if (!order.includes(target.value) && order.length < 5) order.push(target.value)
        draft.setPiecePlan = { ...(draft.setPiecePlan ?? {}), penalties: { ...(draft.setPiecePlan?.penalties ?? { shootoutOrder: [] }), shootoutOrder: order } }
      })
      options.refresh()
      return
    }
    const indexRaw = target.dataset.sp2OrderIndex
    if (indexRaw !== undefined) {
      options.updateDraft(draft => {
        const order = [...(draft.setPiecePlan?.penalties?.shootoutOrder ?? [])]
        const index = Number(indexRaw)
        const existing = order.indexOf(target.value)
        if (index < 0 || index >= order.length || !target.value) return
        if (existing >= 0 && existing !== index) order[existing] = order[index]
        order[index] = target.value
        draft.setPiecePlan = { ...(draft.setPiecePlan ?? {}), penalties: { ...(draft.setPiecePlan?.penalties ?? { shootoutOrder: [] }), shootoutOrder: order } }
      })
      options.refresh()
    }
  })
}

/** Keep the old field valid for old clients while the new page writes the v2 field. */
export function syncLegacyPenaltyPlan(draft: Lineup): void {
  if (!draft.setPieceRoutines && draft.setPiecePlan) draft.setPieceRoutines = migrateSetPiecePlan(draft.setPiecePlan)
}
