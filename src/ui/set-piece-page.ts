import type { Lineup, Player } from '../game/types.ts'
import {
  ATTACK_FALLBACK_INSTRUCTIONS,
  ATTACK_INSTRUCTION_LABELS,
  ATTACK_INSTRUCTIONS,
  DEFENSE_FALLBACK_INSTRUCTIONS,
  DEFENSE_INSTRUCTION_LABELS,
  DEFENSE_INSTRUCTIONS,
  EXCLUSIVE_OUTLET_INSTRUCTIONS,
  MAX_ROUTINE_CANDIDATES,
  MAX_ROUTINE_NAME,
  MAX_ROUTINES_PER_CONTEXT,
  MAX_ROUTINE_SLOTS,
  ROUTINE_GROUP_LABELS,
  ROUTINE_KIND_LABELS,
  activeKey,
  activeRoutineFor,
  createRoutine,
  ensureSetPieceRoutines as ensureRoutines,
  metricsForPlayer,
  migrateSetPiecePlan,
  resolveSetPieceDeployment,
  type DefenseGroup,
  type ResolvedRoutine,
  type Routine,
  type RoutineCandidate,
  type RoutineDeployment,
  type RoutineGroup,
  type RoutineInstruction,
  type RoutineKind,
  type RoutinePhase,
  type RoutineSide,
  type RoutineSlot,
  type SetPieceRoutines,
  type SetPieceType,
} from '../game/set-piece-routines.ts'
import { caOf, isGoalkeeper } from '../game/ca.ts'
import { confirmModal, promptModal } from './dialog.ts'
import { esc, shortName } from './format.ts'
import { icon, panel, tag } from './components.ts'
import { ui } from './state.ts'

const ATTACK_KINDS: readonly RoutineKind[] = ['corner', 'wide_fk', 'deep_fk', 'shooting_fk']
const GROUPS: readonly RoutineGroup[] = ['aerial', 'finisher', 'creator', 'cover']
const DEF_GROUPS: readonly DefenseGroup[] = ['zone', 'man', 'post', 'wall', 'outlet', 'counter']
const GROUP_LETTER: Record<RoutineGroup | DefenseGroup, string> = {
  aerial: 'A', finisher: 'B', creator: 'C', cover: 'D',
  zone: 'Z', man: 'M', post: 'P', wall: 'W', outlet: 'O', counter: 'C',
}
let setPieceHandlersBound = false

function defenseGroupsFor(kind: RoutineKind): readonly DefenseGroup[] {
  return kind === 'corner' ? DEF_GROUPS.filter(group => group !== 'wall') : DEF_GROUPS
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

function previewCandidatesOf(draft: Lineup, roster: Player[]): RoutineCandidate[] {
  const byId = new Map(roster.map(player => [player.id, player]))
  const ids = [...new Set(draft.starters.map(starter => starter.playerId))]
  return ids.flatMap(id => {
    const player = byId.get(id)
    if (!player || player.positions.GK > 0) return []
    return [{ id, name: shortName(player.name), metrics: metricsForPlayer(player) }]
  })
}

function squadCandidatePlayers(draft: Lineup, roster: Player[]): { player: Player; starter: boolean }[] {
  const byId = new Map(roster.map(player => [player.id, player]))
  const starterIds = new Set(draft.starters.map(starter => starter.playerId))
  const orderedIds = [...new Set([...draft.starters.map(starter => starter.playerId), ...draft.bench])]
  return orderedIds.flatMap(id => {
    const player = byId.get(id)
    if (!player || player.positions.GK > 0) return []
    return [{ player, starter: starterIds.has(id) }]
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

function instructionText(instruction: RoutineInstruction): string {
  return ATTACK_INSTRUCTION_LABELS[instruction as keyof typeof ATTACK_INSTRUCTION_LABELS]
    ?? DEFENSE_INSTRUCTION_LABELS[instruction as keyof typeof DEFENSE_INSTRUCTION_LABELS]
    ?? instruction
}

function instructionOptions(
  group: RoutineGroup | DefenseGroup,
  phase: RoutinePhase,
  selected: string,
  selfCode: string,
  occupiedExclusive: Map<string, string>,
): string {
  if (phase === 'attack') {
    return (ATTACK_INSTRUCTIONS[group as RoutineGroup] ?? []).map(instruction => {
      const ownerCode = occupiedExclusive.get(instruction)
      const conflict = Boolean(ownerCode && ownerCode !== selfCode)
      const suffix = conflict ? `（已由 ${ownerCode} 使用）` : ''
      return `<option value="${esc(instruction)}" ${instruction === selected ? 'selected' : ''} ${conflict ? 'disabled' : ''}>${esc(ATTACK_INSTRUCTION_LABELS[instruction])}${esc(suffix)}</option>`
    }).join('')
  }
  return (DEFENSE_INSTRUCTIONS[group as DefenseGroup] ?? []).map(instruction =>
    `<option value="${esc(instruction)}" ${instruction === selected ? 'selected' : ''}>${esc(DEFENSE_INSTRUCTION_LABELS[instruction])}</option>`).join('')
}

function takerOptions(draft: Lineup, roster: Player[], selected: string | undefined, metric: 'creator' | 'finisher', exclude: ReadonlySet<string> = new Set()): string {
  const starterIds = new Set(draft.starters.map(starter => starter.playerId))
  return [...roster]
    .filter(player => player.positions.GK <= 0 && (player.id === selected || !exclude.has(player.id)))
    .sort((a, b) => Number(starterIds.has(b.id)) - Number(starterIds.has(a.id)) || metricsForPlayer(b)[metric] - metricsForPlayer(a)[metric])
    .map(player => `<option value="${esc(player.id)}" ${player.id === selected ? 'selected' : ''}>${esc(candidateLabel(player, metric))}${starterIds.has(player.id) ? '（首发）' : '（替补）'}</option>`).join('')
}

function routinePicker(draft: Lineup, kind: Exclude<RoutineKind, never>, phase: RoutinePhase, side: RoutineSide, routine: Routine, disabled: boolean): string {
  const routines = draftRoutines(draft).routines.filter(item => item.kind === kind && item.phase === phase)
  const active = draftRoutines(draft).active[activeKey(kind, phase, side)]
  const atLimit = routines.length >= MAX_ROUTINES_PER_CONTEXT
  const isSingle = routines.length <= 1
  return `<div class="sp2-schemes">
    ${routines.map(item => `<button type="button" class="btn small ${item.id === routine.id ? 'primary' : 'ghost'}" data-sp2-routine="${esc(item.id)}" title="${item.id === active ? '比赛启用方案' : '编辑草稿'}">${esc(item.name)}${item.id === active ? ' ✓' : ''}</button>`).join('')}
    <button type="button" class="btn small ghost" data-sp2-new title="${atLimit ? `同一场景最多 ${MAX_ROUTINES_PER_CONTEXT} 套方案` : '新增方案（仅新建草稿，不直接覆盖比赛启用方案）'}" ${disabled || atLimit ? 'disabled' : ''}>${icon('plus', 13)}新增</button>
    <button type="button" class="btn small ghost" data-sp2-copy title="${atLimit ? `同一场景最多 ${MAX_ROUTINES_PER_CONTEXT} 套方案` : '复制当前方案'}" ${disabled || atLimit ? 'disabled' : ''}>复制</button>
    <button type="button" class="btn small ghost" data-sp2-rename title="重命名当前方案" ${disabled ? 'disabled' : ''}>重命名</button>
    <button type="button" class="btn small ghost" data-sp2-delete title="${isSingle ? '重置当前方案为默认配置' : '删除当前方案'}" ${disabled ? 'disabled' : ''}>${isSingle ? '重置' : '删除'}</button>
    <button type="button" class="btn small ghost" data-sp2-activate ${disabled || routine.id === active ? 'disabled' : ''}>设为比赛方案</button>
    <button type="button" class="btn small ghost" data-sp2-mirror title="把当前侧镜像复制到另一侧" ${disabled ? 'disabled' : ''}>镜像到另一侧</button>
  </div>`
}

function slotRows(draft: Lineup, roster: Player[], routine: Routine, side: RoutineSide, disabled: boolean, preview: ReturnType<typeof resolveSetPieceDeployment>, phase: RoutinePhase): string {
  const deployment = deploymentOf(routine, side)
  const candidatePlayers = squadCandidatePlayers(draft, roster)
  const groups = phase === 'attack' ? GROUPS : defenseGroupsFor(routine.kind)
  const occupiedExclusive = new Map<string, string>()
  if (phase === 'attack') {
    for (const s of deployment.slots) {
      if ((EXCLUSIVE_OUTLET_INSTRUCTIONS as readonly string[]).includes(s.instruction)) {
        occupiedExclusive.set(s.instruction, slotCode(s, deployment.slots))
      }
    }
  }
  return groups.map(group => {
    const slots = deployment.slots.filter(slot => slot.group === group).sort((a, b) => a.priority - b.priority || a.slotId.localeCompare(b.slotId))
    const codeList = slots.map(slot => slotCode(slot, deployment.slots))
    const heading = phase === 'attack' ? ROUTINE_GROUP_LABELS[group] : `${GROUP_LETTER[group]} ${ROUTINE_GROUP_LABELS[group]}`
    return `<section class="sp2-group tone-${group}" data-sp2-group="${group}">
      <header class="sp2-group-head"><b>${esc(heading)}</b><span class="muted small">${slots.length} 人</span><button type="button" class="btn small ghost" data-sp2-slot-add="${group}" ${disabled || deployment.slots.length >= MAX_ROUTINE_SLOTS ? 'disabled' : ''}>＋</button></header>
      ${slots.map((slot, index) => {
        const code = codeList[index]
        const assigned = preview.assignments.find(item => item.slotId === slot.slotId)
        const chosen = slot.candidateIds[0]
        const chosenPlayer = chosen ? playerOf(roster, chosen) : undefined
        const showFallback = slot.instruction === 'stay_if_needed' && ((phase === 'attack' && slot.group === 'cover') || (phase === 'defend' && slot.group === 'counter'))
        const fallbackChoices = phase === 'attack' ? ATTACK_FALLBACK_INSTRUCTIONS : DEFENSE_FALLBACK_INSTRUCTIONS
        return `<div class="sp2-slot ${ui.spSelectedSlot === slot.slotId ? 'is-selected' : ''}" data-sp2-select-slot="${esc(slot.slotId)}" data-sp2-slot-row="${esc(slot.slotId)}">
          <div class="sp2-slot-code">${esc(code)}</div>
          <div class="sp2-slot-main">
            <div class="sp2-slot-line">
              <select class="compact" data-sp2-slot-instruction="${esc(slot.slotId)}" ${disabled ? 'disabled' : ''} aria-label="${esc(code)} 指令">${instructionOptions(group, phase, slot.instruction, code, occupiedExclusive)}</select>
              <select class="compact" data-sp2-slot-candidate="${esc(slot.slotId)}" ${disabled ? 'disabled' : ''} aria-label="${esc(code)} 执行人">
                <option value="" ${!chosen ? 'selected' : ''}>自动分配${assigned?.playerId ? ` · ${esc(shortName(playerOf(roster, assigned.playerId)?.name ?? ''))}` : ''}</option>
                ${candidatePlayers.map(({ player, starter }) => `<option value="${esc(player.id)}" ${player.id === chosen ? 'selected' : ''}>${esc(candidateLabel(player, groupMetric(group)))}${starter ? '（首发）' : '（替补）'}</option>`).join('')}
              </select>
            </div>
            ${showFallback ? `<div class="sp2-slot-line"><span class="muted small">否则</span><select class="compact" data-sp2-slot-fallback="${esc(slot.slotId)}" ${disabled ? 'disabled' : ''} aria-label="${esc(code)} 备用指令">
              <option value="" ${!slot.fallbackInstruction ? 'selected' : ''}>${phase === 'attack' ? '不执行备用（留守）' : '不执行备用（按条件回防）'}</option>
              ${fallbackChoices.map(item => `<option value="${esc(item)}" ${item === slot.fallbackInstruction ? 'selected' : ''}>${esc(instructionText(item))}</option>`).join('')}
            </select></div>` : ''}
            <div class="sp2-slot-meta"><span class="dim">${chosenPlayer ? `首选 ${esc(shortName(chosenPlayer.name))}` : '候选按推荐排序'}${assigned?.fallbackApplied ? ' · 条件触发备用' : ''}</span><span class="sp2-slot-actions">
              <button type="button" class="btn tiny" data-sp2-slot-up="${esc(slot.slotId)}" ${disabled || index === 0 ? 'disabled' : ''} title="组内上移">↑</button>
              <button type="button" class="btn tiny" data-sp2-slot-down="${esc(slot.slotId)}" ${disabled || index === slots.length - 1 ? 'disabled' : ''} title="组内下移">↓</button>
              <select class="compact tiny" data-sp2-slot-group="${esc(slot.slotId)}" ${disabled ? 'disabled' : ''} aria-label="${esc(code)} 移动到分组">${groups.map(item => `<option value="${item}" ${item === group ? 'selected' : ''}>${GROUP_LETTER[item]}</option>`).join('')}</select>
              <button type="button" class="btn tiny ghost" data-sp2-slot-remove="${esc(slot.slotId)}" ${disabled ? 'disabled' : ''} title="移除职责">✕</button>
            </span></div>
          </div>
        </div>`
      }).join('') || '<p class="hint flat">这一组还没有职责。</p>'}
    </section>`
  }).join('')
}

type PreviewPos = { x: number; y: number }

type PreviewBox = {
  slotId?: string
  x: number
  y: number
  halfW: number
  halfH: number
  fixed: boolean
}

function takerSpot(kind: RoutineKind, side: RoutineSide): { x: number; y: number; left: string; top: string } {
  const pos = kind === 'corner'
    ? (side === 'left' ? { x: 7, y: 4.5 } : { x: 93, y: 4.5 })
    : kind === 'wide_fk'
      ? (side === 'left' ? { x: 12, y: 22 } : { x: 88, y: 22 })
      : kind === 'deep_fk'
        ? (side === 'left' ? { x: 22, y: 54 } : { x: 78, y: 54 })
        : (side === 'left' ? { x: 38, y: 27 } : { x: 62, y: 27 })
  return { ...pos, left: `${pos.x}%`, top: `${pos.y}%` }
}

function labelHalfWidthPct(label: string, showStarters: boolean): number {
  if (!showStarters) return 6.2
  let units = 0
  for (const ch of label) {
    units += /[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]/.test(ch) ? 1.2 : 0.65
  }
  return Math.min(18, Math.max(9.5, 4.5 + units * 2.1))
}

function layoutPreviewPoints(
  routine: Routine,
  side: RoutineSide,
  preview: ResolvedRoutine,
  labels: ReadonlyMap<string, string>,
  showStarters: boolean,
): Map<string, PreviewPos> {
  const halfH = showStarters ? 3.8 : 4.6
  const clampBox = (box: PreviewBox) => {
    if (box.fixed) return
    box.x = Math.max(box.halfW + 2, Math.min(98 - box.halfW, box.x))
    box.y = Math.max(box.halfH + 2.5, Math.min(97.5 - box.halfH, box.y))
  }
  const boxes: PreviewBox[] = preview.assignments.map((item) => {
    const label = labels.get(item.slotId) ?? item.slotId
    const box: PreviewBox = {
      slotId: item.slotId,
      x: item.anchor.y * 100,
      y: (1 - item.anchor.x) * 100,
      halfW: labelHalfWidthPct(label, showStarters),
      halfH,
      fixed: false,
    }
    clampBox(box)
    return box
  })
  if (routine.phase === 'attack') {
    const spot = takerSpot(routine.kind, side)
    boxes.push({ x: spot.x, y: spot.y, halfW: 9.5, halfH: 3.8, fixed: true })
  }
  for (let pass = 0; pass < 24; pass++) {
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i]
        const b = boxes[j]
        let dx = a.x - b.x
        let dy = a.y - b.y
        const minDx = a.halfW + b.halfW
        const minDy = a.halfH + b.halfH
        if (Math.abs(dx) >= minDx || Math.abs(dy) >= minDy) continue
        if (Math.abs(dx) < 0.01 && Math.abs(dy) < 0.01) dx = i < j ? -1 : 1
        const overlapX = minDx - Math.abs(dx)
        const overlapY = minDy - Math.abs(dy)
        if (overlapX / minDx <= overlapY / minDy) {
          const sign = dx >= 0 ? 1 : -1
          const step = overlapX * 0.55
          if (a.fixed) b.x -= sign * overlapX * 1.05
          else if (b.fixed) a.x += sign * overlapX * 1.05
          else { a.x += sign * step; b.x -= sign * step }
        } else {
          const sign = dy >= 0 ? 1 : -1
          const step = overlapY * 0.55
          if (a.fixed) b.y -= sign * overlapY * 1.05
          else if (b.fixed) a.y += sign * overlapY * 1.05
          else { a.y += sign * step; b.y -= sign * step }
        }
        clampBox(a)
        clampBox(b)
      }
    }
  }
  const out = new Map<string, PreviewPos>()
  for (const box of boxes) {
    if (box.slotId) out.set(box.slotId, { x: box.x, y: box.y })
  }
  return out
}

function previewSvg(routine: Routine, side: RoutineSide, preview: ResolvedRoutine, positions: ReadonlyMap<string, PreviewPos>): string {
  const deployment = deploymentOf(routine, side)
  const paths: string[] = []
  if (routine.phase === 'attack' && deployment.delivery !== 'shot') {
    const cx = preview.target === 'near' ? (side === 'left' ? 40 : 60) : preview.target === 'far' ? (side === 'left' ? 60 : 40) : 50
    const cy = preview.target === 'near' ? 9 : preview.target === 'far' ? 11 : 13
    paths.push(`<ellipse class="sp2-target-zone" cx="${cx}" cy="${cy}" rx="10" ry="6" />`)
  }
  for (const item of preview.assignments) {
    const pos = positions.get(item.slotId)
    const x2 = pos ? pos.x : item.anchor.y * 100
    const y2 = pos ? pos.y : (1 - item.anchor.x) * 100
    if (item.fallbackApplied) {
      const x1 = routine.phase === 'attack' ? 50 : x2
      const y1 = routine.phase === 'attack' ? 66 : 75
      paths.push(`<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="rgba(251,191,36,0.75)" stroke-width="0.9" stroke-dasharray="2.4 1.8" marker-end="url(#sp2-arr-dash)" />`)
    } else if (item.path === 'run') {
      const y1 = Math.min(92, y2 + 9)
      paths.push(`<line x1="${x2.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="rgba(255,255,255,0.72)" stroke-width="0.9" marker-end="url(#sp2-arr-solid)" />`)
    } else if (item.instruction === 'stay_if_needed') {
      const y1 = Math.max(8, y2 - 6)
      paths.push(`<line x1="${x2.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="rgba(244,114,182,0.7)" stroke-width="0.85" stroke-dasharray="2.2 1.8" />`)
    }
  }
  return `<svg class="sp2-svg" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
    <defs>
      <marker id="sp2-arr-solid" viewBox="0 0 6 6" refX="5" refY="3" markerWidth="4" markerHeight="4" orient="auto"><path d="M0,0 L6,3 L0,6 z" fill="rgba(255,255,255,0.8)" /></marker>
      <marker id="sp2-arr-dash" viewBox="0 0 6 6" refX="5" refY="3" markerWidth="4" markerHeight="4" orient="auto"><path d="M0,0 L6,3 L0,6 z" fill="rgba(251,191,36,0.85)" /></marker>
    </defs>
    ${paths.join('')}
  </svg>`
}

function previewPitch(roster: Player[], routine: Routine, side: RoutineSide, preview: ReturnType<typeof resolveSetPieceDeployment>): string {
  const showStarters = ui.spShowStarters
  const byId = new Map(roster.map(player => [player.id, player]))
  const slots = deploymentOf(routine, side).slots
  const labels = new Map<string, string>()
  const codes = new Map<string, string>()
  for (const item of preview.assignments) {
    const slot = slots.find(s => s.slotId === item.slotId)
    const code = slot ? slotCode(slot, slots) : item.slotId
    codes.set(item.slotId, code)
    const player = byId.get(item.playerId)
    const label = showStarters ? (player ? `${player.number ?? ''} ${shortName(player.name)}`.trim() : item.playerId) : code
    labels.set(item.slotId, label)
  }
  const positions = layoutPreviewPoints(routine, side, preview, labels, showStarters)
  const points = preview.assignments.map(item => {
    const code = codes.get(item.slotId) ?? item.slotId
    const label = labels.get(item.slotId) ?? code
    const player = byId.get(item.playerId)
    const pos = positions.get(item.slotId)
    const leftPct = (pos ? pos.x : item.anchor.y * 100).toFixed(2)
    const topPct = (pos ? pos.y : (1 - item.anchor.x) * 100).toFixed(2)
    const fallbackCls = item.fallbackApplied ? ' is-fallback' : ''
    return `<button type="button" class="sp2-point ${showStarters ? 'is-named' : ''}${fallbackCls} ${ui.spSelectedSlot === item.slotId ? 'is-selected' : ''} path-${item.path}" style="left:${leftPct}%;top:${topPct}%" data-sp2-select-slot="${esc(item.slotId)}" title="${esc(code)} · ${esc(instructionText(item.instruction))} · ${esc(player?.name ?? item.playerId)}"><span>${esc(label)}</span></button>`
  }).join('')
  const taker = routine.phase === 'attack' && preview.takerId ? byId.get(preview.takerId) : undefined
  const tSpot = takerSpot(routine.kind, side)
  return `<div class="sp2-pitch-wrap">
    <div class="sp2-pitch">
      <div class="sp2-pitch-midline"></div>
      <div class="sp2-pitch-goal sp2-pitch-goal-top"></div>
      <div class="sp2-pitch-goal sp2-pitch-goal-bottom"></div>
      <div class="sp2-pitch-box sp2-pitch-box-top"></div>
      <div class="sp2-pitch-box sp2-pitch-box-bottom"></div>
      <div class="sp2-pitch-spot sp2-pitch-spot-top"></div>
      <div class="sp2-pitch-spot"></div>
      ${previewSvg(routine, side, preview, positions)}
      ${points}
      ${routine.phase === 'attack' ? `<div class="sp2-taker" style="left:${tSpot.left};top:${tSpot.top}" title="主罚点">${esc(taker ? shortName(taker.name) : '主罚')}</div>` : ''}
    </div>
    <div class="sp2-path-note">${routine.phase === 'attack' ? '上方为进攻球门 · ' : '下方为本方球门 · '}实线：跑位 · 虚线：条件/备用</div>
  </div>`
}

function deliveryEditor(draft: Lineup, roster: Player[], routine: Routine, side: RoutineSide, disabled: boolean): string {
  const deployment = deploymentOf(routine, side)
  const metric = routine.kind === 'shooting_fk' ? 'finisher' : 'creator'
  const taker = deployment.takerOrder[0]
  const backups = deployment.takerOrder.slice(1)
  const hasShort = deployment.slots.some(slot => slot.instruction === 'short_support')
  const deliveryChoices: readonly [RoutineDeployment['delivery'], string][] = routine.kind === 'shooting_fk'
    ? [['auto', '自动'], ['shot', '直接射门'], ['inswing', '内弧'], ['outswing', '外弧'], ['short', '短传']]
    : [['auto', '自动'], ['inswing', '内弧'], ['outswing', '外弧'], ['short', '短传']]
  const targetDisabled = disabled || deployment.delivery === 'shot' || deployment.delivery === 'short'
  const exclude = new Set(deployment.takerOrder)
  return `<div class="sp2-card">
    <div class="sp2-card-head"><b>主罚与球路</b><span class="muted small">${deployment.takerOrder.length} 顺位</span></div>
    <div class="sp2-form">
      <label><span>主罚第 1 顺位</span><select class="compact" data-sp2-taker ${disabled ? 'disabled' : ''}><option value="" ${!taker ? 'selected' : ''}>自动（按属性选择）</option>${takerOptions(draft, roster, taker, metric)}</select></label>
      ${backups.length ? `<div class="sp2-backup-list">${backups.map((id, i) => `<span class="tag">${i + 2}. ${esc(shortName(roster.find(player => player.id === id)?.name ?? id))} <button type="button" class="btn tiny ghost" data-sp2-taker-remove="${i + 1}" ${disabled ? 'disabled' : ''} title="移除该顺位">✕</button></span>`).join('')}</div>` : ''}
      ${deployment.takerOrder.length < 3 ? `<label><span>添加备用主罚顺位</span><select class="compact" data-sp2-taker-add ${disabled ? 'disabled' : ''}><option value="">＋ 添加第 ${deployment.takerOrder.length + 1} 顺位</option>${takerOptions(draft, roster, undefined, metric, exclude)}</select></label>` : ''}
      <label><span>传递</span><select class="compact" data-sp2-delivery ${disabled ? 'disabled' : ''}>${deliveryChoices.map(([value, label]) => `<option value="${value}" ${deployment.delivery === value ? 'selected' : ''}>${label}</option>`).join('')}</select></label>
      ${deployment.delivery === 'short' ? `<p class="hint flat">短传需要至少一个 C 组「接应短传」；当前${hasShort ? '已满足' : '缺少接应，保存前请补上'}。</p>` : ''}
      <label><span>瞄准</span><select class="compact" data-sp2-target ${targetDisabled ? 'disabled' : ''}>${([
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
  const instruction = instructionText(assigned.instruction)
  return `<div class="sp2-card">
    <div class="sp2-card-head"><b>${esc(slotCode(slot, deploymentOf(routine, side).slots))} · ${esc(instruction)}</b>${assigned.fallbackApplied ? tag('条件备用已触发', 'warn') : ''}</div>
    <p class="flat"><b>${esc(player?.name ?? assigned.playerId)}</b> <span class="muted">${player ? `CA ${Math.round(caOf(player.attrs, isGoalkeeper(player)))}` : ''}</span></p>
    <p class="hint flat">纵深 ${Math.round(assigned.anchor.x * 100)}% · 横向 ${Math.round(assigned.anchor.y * 100)}% · ${assigned.path === 'run' ? '启动跑位' : assigned.path === 'hold' ? '静态占位' : assigned.path === 'support' ? '接应/二点' : '反击保护'}</p>
    ${preview.reasons.length ? `<p class="hint flat warn-text">${preview.reasons.map(esc).join('；')}</p>` : ''}
  </div>`
}

function schemePreview(draft: Lineup, roster: Player[], routine: Routine, side: RoutineSide): string {
  const previewCandidates = previewCandidatesOf(draft, roster)
  const preview = resolveSetPieceDeployment(routine, previewCandidates, { side, opponentCounterCount: 1 })
  const deployment = deploymentOf(routine, side)
  return `<div class="sp2-preview">
    ${previewPitch(roster, routine, side, preview)}
    ${selectedSlotPanel(roster, routine, side, preview)}
    <div class="sp2-card"><div class="sp2-card-head"><b>分配与风险</b><span class="muted small">${preview.assignments.length} / ${deployment.slots.length} 人</span></div>
      <p class="hint flat">${preview.phase === 'attack' ? `主罚：${esc(preview.takerId ? shortName(roster.find(player => player.id === preview.takerId)?.name ?? preview.takerId) : '自动选择')} · 留守 ${preview.coverCount} 人` : `防守部署 ${preview.assignments.length} 人 · 门将固定`}</p>
      ${preview.phase === 'attack' && deployment.delivery === 'short' && !preview.shortReceiverId ? '<p class="hint flat warn-text">短传缺少接应，保存会被拦截。</p>' : ''}
      ${preview.reasons.length ? `<p class="hint flat warn-text">${preview.reasons.map(esc).join('；')}</p>` : '<p class="hint flat">分配顺序：主罚/门将 → 手动首选 → 职责优先级 → 推荐属性 → 稳定 ID。</p>'}
    </div>
    <p class="hint flat">预览仅按当前首发预测；换人、红牌、受伤在下一次定位球时生效。</p>
  </div>`
}

function penaltyPlanOf(draft: Lineup): { takerId?: string; shootoutOrder: string[] } {
  const v2 = draft.setPieceRoutines?.penalties
  const legacy = draft.setPiecePlan?.penalties
  if (v2 && (v2.takerId || v2.shootoutOrder.length)) return { ...v2, shootoutOrder: [...v2.shootoutOrder] }
  if (legacy) return { ...legacy, shootoutOrder: [...legacy.shootoutOrder] }
  return { shootoutOrder: [] }
}

function writePenaltyPlan(draft: Lineup, nextPen: { takerId?: string; shootoutOrder: string[] }): void {
  const clean: { takerId?: string; shootoutOrder: string[] } = {
    shootoutOrder: [...nextPen.shootoutOrder],
    ...(nextPen.takerId ? { takerId: nextPen.takerId } : {}),
  }
  const routines = draftRoutines(draft)
  routines.penalties = structuredClone(clean)
  if (clean.takerId || clean.shootoutOrder.length) {
    draft.setPiecePlan = { ...(draft.setPiecePlan ?? {}), penalties: structuredClone(clean) }
  } else if (draft.setPiecePlan?.penalties) {
    const { penalties: _drop, ...rest } = draft.setPiecePlan
    if (rest.corners || rest.freeKicks) draft.setPiecePlan = rest
    else delete draft.setPiecePlan
  }
}

function penaltyEditor(draft: Lineup, roster: Player[], disabled: boolean): string {
  const plan = penaltyPlanOf(draft)
  const starterIds = new Set(draft.starters.map(starter => starter.playerId))
  const order = plan.shootoutOrder ?? []
  return `<div class="sp2-card">
    <div class="sp2-card-head"><b>点球</b><span class="muted small">常规主罚与大战顺位分开</span></div>
    <label><span>常规点球主罚</span><select class="compact" data-sp2-penalty-taker ${disabled ? 'disabled' : ''}><option value="" ${!plan.takerId ? 'selected' : ''}>自动（射门 + 冷静）</option>${takerOptions(draft, roster, plan.takerId, 'finisher')}</select></label>
    <p class="hint flat">大战顺位只从终场仍在场的球员里选；替补未上场不会主罚。顺序不足时按射门 + 冷静自动补全。</p>
    ${order.map((id, index) => `<div class="sp2-order"><span>${index + 1}</span><select class="compact" data-sp2-order-index="${index}" ${disabled ? 'disabled' : ''}>${roster.filter(player => player.positions.GK <= 0 || player.id === id).map(player => `<option value="${esc(player.id)}" ${player.id === id ? 'selected' : ''}>${esc(shortName(player.name))}${starterIds.has(player.id) ? '（首发）' : '（替补）'}</option>`).join('')}</select><button type="button" class="btn tiny ghost" data-sp2-order-clear="${index}" ${disabled ? 'disabled' : ''}>✕</button></div>`).join('')}
    ${order.length < 5 ? `<select class="compact" data-sp2-order-add ${disabled ? 'disabled' : ''}><option value="">＋ 添加第 ${order.length + 1} 顺位</option>${roster.filter(player => player.positions.GK <= 0 && !order.includes(player.id)).map(player => `<option value="${esc(player.id)}">${esc(shortName(player.name))}${starterIds.has(player.id) ? '（首发）' : '（替补）'}</option>`).join('')}</select>` : ''}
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
  const previewCandidates = previewCandidatesOf(draft, roster)
  const preview = resolveSetPieceDeployment(routine, previewCandidates, { side, opponentCounterCount: 1 })
  return `<div class="sp2-page">
    <div class="sp2-top">
      <div class="sp2-type-tabs">${([...ATTACK_KINDS, 'penalty'] as const).map(value => `<button type="button" class="btn small ${ui.spKind === value ? 'primary' : 'ghost'}" data-sp2-kind="${value}">${value === 'penalty' ? '点球' : ROUTINE_KIND_LABELS[value]}</button>`).join('')}</div>
      <div class="sp2-side-tabs"><button type="button" class="btn small ${phase === 'attack' ? 'primary' : 'ghost'}" data-sp2-phase="attack">进攻</button><button type="button" class="btn small ${phase === 'defend' ? 'primary' : 'ghost'}" data-sp2-phase="defend">防守</button><button type="button" class="btn small ${side === 'left' ? 'primary' : 'ghost'}" data-sp2-side="left">左侧</button><button type="button" class="btn small ${side === 'right' ? 'primary' : 'ghost'}" data-sp2-side="right">右侧</button><label class="sp2-check"><input type="checkbox" data-sp2-show-starters ${ui.spShowStarters ? 'checked' : ''}>显示首发</label></div>
      <div class="sp2-narrow-toggle"><button type="button" class="btn tiny ${ui.spNarrowView !== 'pitch' ? 'primary' : 'ghost'}" data-sp2-narrow-view="commands">职责</button><button type="button" class="btn tiny ${ui.spNarrowView === 'pitch' ? 'primary' : 'ghost'}" data-sp2-narrow-view="pitch">球场预览</button></div>
    </div>
    ${routinePicker(draft, kind, phase, side, routine, disabled)}
    <div class="sp2-grid view-${ui.spNarrowView}">
      <div class="sp2-commands">
        ${phase === 'attack' ? deliveryEditor(draft, roster, routine, side, disabled) : `<div class="sp2-card"><div class="sp2-card-head"><b>防守部署</b>${tag('独立方案', 'info')}</div><p class="hint flat">区域、盯人、门柱保护与反击职责分开配置；门将不参与普通职责移动。</p></div>`}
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
  return panel('定位球战术 <small>独立子页</small>', `<p class="hint flat">定位球已移到独立子页，按方案、左右侧和逐人职责编辑；主页面只保留摘要。</p><ul class="sp2-summary-list">${summary || '<li>尚未配置方案</li>'}</ul><button type="button" class="btn primary wide" data-action="lineup-tab" data-tab="set-piece">${icon('tactics', 14)}${disabled ? '查看定位球战术（只读）' : '进入定位球战术'}</button>`)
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
  if (setPieceHandlersBound) return
  setPieceHandlersBound = true
  const guard = (): boolean => {
    if (!options.isLocked()) return false
    options.announce('阵容已锁定或比赛进行中，当前仅可只读查看定位球战术。')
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

  document.addEventListener('click', async event => {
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
    const narrowView = target.closest<HTMLElement>('[data-sp2-narrow-view]')?.dataset.sp2NarrowView
    if (narrowView === 'commands' || narrowView === 'pitch') {
      ui.spNarrowView = narrowView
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
    const pitchPoint = target.closest<HTMLElement>('.sp2-point[data-sp2-select-slot]')?.dataset.sp2SelectSlot
    if (pitchPoint) {
      ui.spSelectedSlot = pitchPoint
      options.refresh()
      return
    }
    const remove = target.closest<HTMLElement>('[data-sp2-slot-remove]')?.dataset.sp2SlotRemove
    const up = target.closest<HTMLElement>('[data-sp2-slot-up]')?.dataset.sp2SlotUp
    const down = target.closest<HTMLElement>('[data-sp2-slot-down]')?.dataset.sp2SlotDown
    const addGroup = target.closest<HTMLElement>('[data-sp2-slot-add]')?.dataset.sp2SlotAdd as RoutineGroup | DefenseGroup | undefined
    const removeTaker = target.closest<HTMLElement>('[data-sp2-taker-remove]')?.dataset.sp2TakerRemove
    const clearOrder = target.closest<HTMLElement>('[data-sp2-order-clear]')?.dataset.sp2OrderClear
    const isMutatingClick = Boolean(
      remove || up || down || addGroup || removeTaker !== undefined || clearOrder !== undefined
      || target.closest('[data-sp2-new],[data-sp2-copy],[data-sp2-rename],[data-sp2-delete],[data-sp2-activate],[data-sp2-mirror],[data-sp2-order-auto]'),
    )
    if (!isMutatingClick) {
      const slotRowSelected = target.closest<HTMLElement>('.sp2-slot[data-sp2-select-slot]')?.dataset.sp2SelectSlot
      if (slotRowSelected && !target.closest('select, option, input, button')) {
        ui.spSelectedSlot = slotRowSelected
        options.refresh()
      }
      return
    }
    if (guard()) return

    if (target.closest('[data-sp2-new]')) {
      edit((_draft, routines) => {
        const k = kindOf(ui.spKind)
        const existingCount = routines.routines.filter(item => item.kind === k && item.phase === ui.spPhase).length
        if (existingCount >= MAX_ROUTINES_PER_CONTEXT) return
        const created = createRoutine(k, ui.spPhase, `${ROUTINE_KIND_LABELS[k]}${ui.spPhase === 'defend' ? '防守' : ''}方案 ${existingCount + 1}`)
        routines.routines.push(created)
        ui.spRoutineId = created.id
        ui.spSelectedSlot = null
      })
      return
    }
    if (target.closest('[data-sp2-copy]')) {
      edit((_draft, routines, routine) => {
        if (routines.routines.filter(item => item.kind === routine.kind && item.phase === routine.phase).length >= MAX_ROUTINES_PER_CONTEXT) return
        const copy = structuredClone(routine)
        copy.id = `routine-${routine.kind}-copy-${Date.now().toString(36)}`
        copy.name = `${routine.name} 副本`.slice(0, MAX_ROUTINE_NAME)
        routines.routines.push(copy)
        ui.spRoutineId = copy.id
        ui.spSelectedSlot = null
      })
      return
    }
    if (target.closest('[data-sp2-rename]')) {
      const current = options.getDraft().setPieceRoutines?.routines.find(item => item.id === ui.spRoutineId)?.name ?? ''
      const name = await promptModal({
        kicker: '定位球方案',
        title: '重命名方案',
        message: `输入新的方案名称（最多 ${MAX_ROUTINE_NAME} 个字）`,
        defaultValue: current,
        maxLength: MAX_ROUTINE_NAME,
        confirmText: '保存名称',
        cancelText: '取消',
      })
      if (name !== null && name.trim()) edit((_draft, _routines, routine) => { routine.name = name.trim().slice(0, MAX_ROUTINE_NAME) })
      return
    }
    if (target.closest('[data-sp2-delete]')) {
      const routineId = ui.spRoutineId
      if (!routineId) return
      const curRoutines = options.getDraft().setPieceRoutines?.routines ?? []
      const targetRoutine = curRoutines.find(item => item.id === routineId)
      if (!targetRoutine) return
      const isLast = curRoutines.filter(item => item.kind === targetRoutine.kind && item.phase === targetRoutine.phase).length <= 1
      const ok = await confirmModal({
        kicker: '定位球方案',
        title: isLast ? '重置默认方案' : '删除方案',
        message: isLast
          ? `「${targetRoutine.name}」是当前场景的唯一方案，确认恢复为默认职责配置？`
          : `确认删除方案「${targetRoutine.name}」？`,
        confirmText: isLast ? '重置为默认' : '确认删除',
        confirmTone: 'danger',
        cancelText: '取消',
      })
      if (!ok) return
      edit((_draft, routines, routine) => {
        const sameCtx = routines.routines.filter(item => item.kind === routine.kind && item.phase === routine.phase)
        if (sameCtx.length <= 1) {
          const fresh = createRoutine(routine.kind, routine.phase, routine.name, routine.id)
          const idx = routines.routines.indexOf(routine)
          if (idx >= 0) routines.routines[idx] = fresh
          ui.spSelectedSlot = null
          return
        }
        routines.routines = routines.routines.filter(item => item.id !== routine.id)
        const fallbackRoutine = routines.routines.find(item => item.kind === routine.kind && item.phase === routine.phase)!
        for (const s of ['left', 'right'] as const) {
          const key = activeKey(routine.kind, routine.phase, s)
          if (routines.active[key] === routine.id) routines.active[key] = fallbackRoutine.id
        }
        ui.spRoutineId = fallbackRoutine.id
        ui.spSelectedSlot = null
      })
      return
    }
    if (target.closest('[data-sp2-activate]')) {
      edit((_draft, routines, routine, side) => { routines.active[activeKey(routine.kind, routine.phase, side)] = routine.id })
      return
    }
    if (target.closest('[data-sp2-mirror]')) {
      const fromSide = ui.spSide
      const ok = await confirmModal({
        kicker: '镜像部署',
        title: `复制${fromSide === 'left' ? '左侧' : '右侧'}到另一侧`,
        message: `将用当前${fromSide === 'left' ? '左' : '右'}侧的主罚顺位、球路与全部职责配置覆盖${fromSide === 'left' ? '右' : '左'}侧，确认继续？`,
        confirmText: '确认镜像',
        cancelText: '取消',
      })
      if (!ok) return
      edit((_draft, _routines, routine, side) => {
        const other: RoutineSide = side === 'left' ? 'right' : 'left'
        routine.sides[other] = structuredClone(routine.sides[side])
      })
      return
    }
    if (removeTaker !== undefined) {
      const idx = Number(removeTaker)
      edit((_draft, _routines, routine, side) => {
        const deployment = deploymentOf(routine, side)
        if (idx >= 0 && idx < deployment.takerOrder.length) deployment.takerOrder.splice(idx, 1)
      })
      return
    }
    if (addGroup) {
      edit((_draft, _routines, routine, side) => {
        const deployment = deploymentOf(routine, side)
        if (deployment.slots.length >= MAX_ROUTINE_SLOTS) return
        if (routine.phase === 'defend' && routine.kind === 'corner' && addGroup === 'wall') return
        const same = deployment.slots.filter(slot => slot.group === addGroup).length
        const slotId = `${addGroup[0]}${same + 1}${Date.now().toString(36).slice(-3)}`
        let instruction: RoutineInstruction = ui.spPhase === 'attack'
          ? ATTACK_INSTRUCTIONS[addGroup as RoutineGroup][0]
          : DEFENSE_INSTRUCTIONS[addGroup as DefenseGroup][0]
        if (ui.spPhase === 'attack') {
          const usedExcl = new Set(deployment.slots.map(s => s.instruction))
          if ((EXCLUSIVE_OUTLET_INSTRUCTIONS as readonly string[]).includes(instruction) && usedExcl.has(instruction)) {
            const avail = ATTACK_INSTRUCTIONS[addGroup as RoutineGroup].find(i => !usedExcl.has(i))
            if (avail) instruction = avail
          }
        }
        deployment.slots.push({ slotId, group: addGroup, instruction, candidateIds: [], priority: deployment.slots.length + 1 })
      })
      return
    }
    if (remove) {
      edit((_draft, _routines, routine, side) => {
        const deployment = deploymentOf(routine, side)
        deployment.slots = deployment.slots.filter(slot => slot.slotId !== remove)
        normalizePriorities(deployment)
        if (ui.spSelectedSlot === remove) ui.spSelectedSlot = null
      })
      return
    }
    if (up || down) {
      edit((_draft, _routines, routine, side) => {
        const deployment = deploymentOf(routine, side)
        const sorted = [...deployment.slots].sort((a, b) => a.priority - b.priority || a.slotId.localeCompare(b.slotId))
        const targetId = up ?? down
        const current = sorted.find(slot => slot.slotId === targetId)
        if (!current) return
        const sameGroup = sorted.filter(slot => slot.group === current.group)
        const groupIdx = sameGroup.findIndex(slot => slot.slotId === targetId)
        const swapGroupIdx = up ? groupIdx - 1 : groupIdx + 1
        if (groupIdx < 0 || swapGroupIdx < 0 || swapGroupIdx >= sameGroup.length) return
        const neighbor = sameGroup[swapGroupIdx]
        const globalA = sorted.indexOf(current)
        const globalB = sorted.indexOf(neighbor)
        if (globalA < 0 || globalB < 0) return
        ;[sorted[globalA], sorted[globalB]] = [sorted[globalB], sorted[globalA]]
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
        const current = penaltyPlanOf(draft)
        writePenaltyPlan(draft, { ...current, shootoutOrder: order })
      })
      options.refresh()
      return
    }
    if (clearOrder !== undefined) {
      options.updateDraft(draft => {
        const current = penaltyPlanOf(draft)
        const order = [...current.shootoutOrder]
        order.splice(Number(clearOrder), 1)
        writePenaltyPlan(draft, { ...current, shootoutOrder: order })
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
        const deployment = deploymentOf(routine, side)
        const slot = findSlot(routine, side, slotId ?? fallbackId ?? candidateId ?? group ?? '')
        if (!slot) return
        if (slotId) {
          const nextInst = target.value as RoutineInstruction
          if (routine.phase === 'attack' && (EXCLUSIVE_OUTLET_INSTRUCTIONS as readonly string[]).includes(nextInst)) {
            if (deployment.slots.some(other => other.slotId !== slot.slotId && other.instruction === nextInst)) return
          }
          slot.instruction = nextInst
          if (nextInst !== 'stay_if_needed') delete slot.fallbackInstruction
        } else if (fallbackId) {
          if (target.value) slot.fallbackInstruction = target.value as RoutineInstruction
          else delete slot.fallbackInstruction
        } else if (candidateId) {
          slot.candidateIds = target.value ? [target.value, ...slot.candidateIds.filter(id => id !== target.value)].slice(0, MAX_ROUTINE_CANDIDATES) : []
        } else if (group) {
          const allowedGroups = ui.spPhase === 'attack' ? GROUPS : defenseGroupsFor(routine.kind)
          if (!(allowedGroups as readonly string[]).includes(target.value)) return
          slot.group = target.value as RoutineGroup | DefenseGroup
          let nextInst: RoutineInstruction = ui.spPhase === 'attack'
            ? ATTACK_INSTRUCTIONS[target.value as RoutineGroup][0]
            : DEFENSE_INSTRUCTIONS[target.value as DefenseGroup][0]
          if (ui.spPhase === 'attack' && (EXCLUSIVE_OUTLET_INSTRUCTIONS as readonly string[]).includes(nextInst)) {
            const usedExcl = new Set(deployment.slots.filter(s => s.slotId !== slot.slotId).map(s => s.instruction))
            if (usedExcl.has(nextInst)) {
              nextInst = ATTACK_INSTRUCTIONS[target.value as RoutineGroup].find(i => !usedExcl.has(i)) ?? nextInst
            }
          }
          slot.instruction = nextInst
          delete slot.fallbackInstruction
        }
      })
      return
    }
    if (target.matches('[data-sp2-taker]')) {
      edit((_draft, _routines, routine, side) => {
        const deployment = deploymentOf(routine, side)
        if (!target.value) deployment.takerOrder = deployment.takerOrder.slice(1)
        else deployment.takerOrder = [target.value, ...deployment.takerOrder.slice(1).filter(id => id !== target.value)].slice(0, 3)
      })
      return
    }
    if (target.matches('[data-sp2-taker-add]')) {
      if (!target.value) return
      edit((_draft, _routines, routine, side) => {
        const deployment = deploymentOf(routine, side)
        if (!deployment.takerOrder.includes(target.value) && deployment.takerOrder.length < 3) {
          deployment.takerOrder.push(target.value)
        }
      })
      return
    }
    if (target.matches('[data-sp2-delivery]')) {
      edit((_draft, _routines, routine, side) => {
        const nextDelivery = target.value as RoutineDeployment['delivery']
        deploymentOf(routine, side).delivery = routine.kind !== 'shooting_fk' && nextDelivery === 'shot' ? 'auto' : nextDelivery
      })
      return
    }
    if (target.matches('[data-sp2-target]')) {
      edit((_draft, _routines, routine, side) => { deploymentOf(routine, side).target = target.value as RoutineDeployment['target'] })
      return
    }
    if (target.matches('[data-sp2-penalty-taker]')) {
      options.updateDraft(draft => {
        const current = penaltyPlanOf(draft)
        writePenaltyPlan(draft, { ...current, takerId: target.value || undefined })
      })
      options.refresh()
      return
    }
    const addIndex = target.dataset.sp2OrderAdd
    if (addIndex !== undefined) {
      if (!target.value) return
      options.updateDraft(draft => {
        const current = penaltyPlanOf(draft)
        const order = [...current.shootoutOrder]
        if (!order.includes(target.value) && order.length < 5) order.push(target.value)
        writePenaltyPlan(draft, { ...current, shootoutOrder: order })
      })
      options.refresh()
      return
    }
    const indexRaw = target.dataset.sp2OrderIndex
    if (indexRaw !== undefined) {
      options.updateDraft(draft => {
        const current = penaltyPlanOf(draft)
        const order = [...current.shootoutOrder]
        const index = Number(indexRaw)
        const existing = order.indexOf(target.value)
        if (index < 0 || index >= order.length || !target.value) return
        if (existing >= 0 && existing !== index) order[existing] = order[index]
        order[index] = target.value
        writePenaltyPlan(draft, { ...current, shootoutOrder: order })
      })
      options.refresh()
    }
  })
}

/** Keep the old field valid for old clients while the new page writes the v2 field. */
export function syncLegacyPenaltyPlan(draft: Lineup): void {
  if (!draft.setPieceRoutines && draft.setPiecePlan) draft.setPieceRoutines = migrateSetPiecePlan(draft.setPiecePlan)
}
