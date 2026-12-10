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

const PITCH_W = 300
const PITCH_H = 420
const PAD_X = 14
const PAD_Y = 16
const FIELD_W = PITCH_W - PAD_X * 2
const FIELD_H = PITCH_H - PAD_Y * 2

const GROUP_HEX: Record<RoutineGroup | DefenseGroup, string> = {
  aerial: '#fb923c',
  finisher: '#4ade80',
  creator: '#38bdf8',
  cover: '#f472b6',
  zone: '#38bdf8',
  man: '#a78bfa',
  post: '#2dd4bf',
  wall: '#f59e0b',
  outlet: '#a3e635',
  counter: '#f472b6',
}

const DELIVERY_LABELS: Record<RoutineDeployment['delivery'], string> = {
  auto: '自动传中',
  inswing: '内弧球',
  outswing: '外弧球',
  short: '短传配合',
  shot: '直接射门',
}

const TARGET_LABELS: Record<RoutineDeployment['target'], string> = {
  auto: '自动落点',
  near: '近门柱',
  far: '远门柱',
  central: '禁区中央',
}

function toSvgX(pctX: number): number {
  return PAD_X + (pctX / 100) * FIELD_W
}

function toSvgY(pctY: number): number {
  return PAD_Y + (pctY / 100) * FIELD_H
}

function toCssLeft(pctX: number): string {
  return `${((toSvgX(pctX) / PITCH_W) * 100).toFixed(2)}%`
}

function toCssTop(pctY: number): string {
  return `${((toSvgY(pctY) / PITCH_H) * 100).toFixed(2)}%`
}

function ballSpot(kind: RoutineKind, side: RoutineSide, phase: RoutinePhase): { x: number; y: number } {
  const atk = kind === 'corner'
    ? (side === 'left' ? { x: 0, y: 0 } : { x: 100, y: 0 })
    : kind === 'wide_fk'
      ? (side === 'left' ? { x: 6, y: 21 } : { x: 94, y: 21 })
      : kind === 'deep_fk'
        ? (side === 'left' ? { x: 18, y: 52 } : { x: 82, y: 52 })
        : (side === 'left' ? { x: 37, y: 27 } : { x: 63, y: 27 })
  return phase === 'attack' ? atk : { x: atk.x, y: 100 - atk.y }
}

function takerSpot(kind: RoutineKind, side: RoutineSide): { x: number; y: number; left: string; top: string } {
  const pos = kind === 'corner'
    ? (side === 'left' ? { x: 14, y: 5.5 } : { x: 86, y: 5.5 })
    : kind === 'wide_fk'
      ? (side === 'left' ? { x: 14, y: 26.5 } : { x: 86, y: 26.5 })
      : kind === 'deep_fk'
        ? (side === 'left' ? { x: 19, y: 57.5 } : { x: 81, y: 57.5 })
        : (side === 'left' ? { x: 37, y: 32.5 } : { x: 63, y: 32.5 })
  return { ...pos, left: toCssLeft(pos.x), top: toCssTop(pos.y) }
}

function labelHalfWidthPct(label: string, showStarters: boolean): number {
  if (!showStarters) return 6.2
  let units = 0
  for (const ch of label) {
    units += /[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]/.test(ch) ? 1.15 : 0.62
  }
  return Math.min(19.5, Math.max(13.5, 7.8 + units * 2.55))
}

function layoutPreviewPoints(
  routine: Routine,
  side: RoutineSide,
  preview: ResolvedRoutine,
  labels: ReadonlyMap<string, string>,
  showStarters: boolean,
): Map<string, PreviewPos> {
  const halfH = showStarters ? 3.5 : 4.2
  const clampBox = (box: PreviewBox) => {
    if (box.fixed) return
    box.x = Math.max(box.halfW + 1.5, Math.min(98.5 - box.halfW, box.x))
    box.y = Math.max(box.halfH + 2.2, Math.min(97.8 - box.halfH, box.y))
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
  const bSpot = ballSpot(routine.kind, side, routine.phase)
  boxes.push({ x: bSpot.x, y: bSpot.y, halfW: 4.5, halfH: 2.8, fixed: true })
  if (routine.phase === 'attack') {
    const spot = takerSpot(routine.kind, side)
    boxes.push({ x: spot.x, y: spot.y, halfW: 10.5, halfH: 3.6, fixed: true })
  }
  const pushAxis = (
    a: PreviewBox,
    b: PreviewBox,
    axis: 'x' | 'y',
    amount: number,
    sign: number,
    minBound: (box: PreviewBox) => number,
    maxBound: (box: PreviewBox) => number,
  ) => {
    const aMin = !a.fixed && a[axis] <= minBound(a) + 1.2
    const bMin = !b.fixed && b[axis] <= minBound(b) + 1.2
    const aMax = !a.fixed && a[axis] >= maxBound(a) - 1.2
    const bMax = !b.fixed && b[axis] >= maxBound(b) - 1.2
    if (a.fixed) b[axis] -= sign * amount * 1.05
    else if (b.fixed) a[axis] += sign * amount * 1.05
    else if (aMin && sign < 0) b[axis] += amount * 1.05
    else if (bMin && sign > 0) a[axis] += amount * 1.05
    else if (aMax && sign > 0) b[axis] -= amount * 1.05
    else if (bMax && sign < 0) a[axis] -= amount * 1.05
    else {
      a[axis] += sign * amount * 0.55
      b[axis] -= sign * amount * 0.55
    }
  }
  for (let pass = 0; pass < 80; pass++) {
    let moved = false
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i]
        const b = boxes[j]
        const dx = a.x - b.x
        const dy = a.y - b.y
        const minDx = a.halfW + b.halfW + 1.0
        const minDy = a.halfH + b.halfH + 0.7
        if (Math.abs(dx) >= minDx || Math.abs(dy) >= minDy) continue
        moved = true
        const overlapX = minDx - Math.abs(dx)
        const overlapY = minDy - Math.abs(dy)
        const signX = Math.abs(dx) > 0.05 ? (dx >= 0 ? 1 : -1) : ((i + j) % 2 === 0 ? -1 : 1)
        const signY = Math.abs(dy) > 0.05 ? (dy >= 0 ? 1 : -1) : (i < j ? -1 : 1)
        const aLeft = !a.fixed && a.x <= a.halfW + 2.5
        const bLeft = !b.fixed && b.x <= b.halfW + 2.5
        const aRight = !a.fixed && a.x >= 97.5 - a.halfW
        const bRight = !b.fixed && b.x >= 97.5 - b.halfW
        const horizJam = (aLeft && bLeft) || (aRight && bRight)
        const aTop = !a.fixed && a.y <= a.halfH + 3.2
        const bTop = !b.fixed && b.y <= b.halfH + 3.2
        const aBot = !a.fixed && a.y >= 96.8 - a.halfH
        const bBot = !b.fixed && b.y >= 96.8 - b.halfH
        const vertJam = (aTop && bTop) || (aBot && bBot)
        const moveHoriz = vertJam || (!horizJam && (overlapX * FIELD_W) <= (overlapY * FIELD_H))
        if (moveHoriz) {
          pushAxis(a, b, 'x', overlapX, signX, box => box.halfW + 1.5, box => 98.5 - box.halfW)
          if (pass < 45 && !vertJam) pushAxis(a, b, 'y', overlapY * 0.22, signY, box => box.halfH + 2.2, box => 97.8 - box.halfH)
        } else {
          pushAxis(a, b, 'y', overlapY, signY, box => box.halfH + 2.2, box => 97.8 - box.halfH)
          if (pass < 45 && !horizJam) pushAxis(a, b, 'x', overlapX * 0.25, signX, box => box.halfW + 1.5, box => 98.5 - box.halfW)
        }
        clampBox(a)
        clampBox(b)
      }
    }
    if (!moved) break
  }
  const out = new Map<string, PreviewPos>()
  for (const box of boxes) {
    if (box.slotId) out.set(box.slotId, { x: box.x, y: box.y })
  }
  return out
}

/** 纯几何箭头折线（不依赖 SVG marker，避免跨浏览器/变形问题）。 */
function chevronPath(x: number, y: number, angleRad: number, size = 6.5): string {
  const spread = 0.52
  const lx = x - size * Math.cos(angleRad - spread)
  const ly = y - size * Math.sin(angleRad - spread)
  const rx = x - size * Math.cos(angleRad + spread)
  const ry = y - size * Math.sin(angleRad + spread)
  return `M ${lx.toFixed(1)} ${ly.toFixed(1)} L ${x.toFixed(1)} ${y.toFixed(1)} L ${rx.toFixed(1)} ${ry.toFixed(1)}`
}

function pitchMarkingsLayer(routine: Routine, side: RoutineSide): string {
  const stripeH = FIELD_H / 10
  const stripes = Array.from({ length: 10 }, (_, idx) =>
    `<rect x="${PAD_X}" y="${(PAD_Y + idx * stripeH).toFixed(1)}" width="${FIELD_W}" height="${(stripeH + 0.3).toFixed(1)}" class="sp2-stripe${idx % 2 ? ' is-alt' : ''}" />`,
  ).join('')
  const isAtk = routine.phase === 'attack'
  const spotCy = isAtk ? 102 : 318
  // 禁区纵深 ~21%（82px），与 anchorFor 的 push_up(16%)/edge_run(22%)/central_outlet(28%) 对齐
  const boxX = 69
  const boxW = 162
  const boxH = 82
  const sixX = 108
  const sixW = 84
  const sixH = 33
  const goalX = 125
  const goalW = 50
  const goalH = 10
  const topY = PAD_Y
  const botY = PAD_Y + FIELD_H
  const midY = PAD_Y + FIELD_H / 2
  const activeCornerArc = routine.kind === 'corner'
    ? (isAtk
      ? (side === 'left' ? `M ${PAD_X} ${topY + 10} A 10 10 0 0 0 ${PAD_X + 10} ${topY}` : `M ${PAD_X + FIELD_W - 10} ${topY} A 10 10 0 0 0 ${PAD_X + FIELD_W} ${topY + 10}`)
      : (side === 'left' ? `M ${PAD_X} ${botY - 10} A 10 10 0 0 1 ${PAD_X + 10} ${botY}` : `M ${PAD_X + FIELD_W - 10} ${botY} A 10 10 0 0 1 ${PAD_X + FIELD_W} ${botY - 10}`))
    : ''

  return `<defs>
      <radialGradient id="sp2-turf-spot" cx="50%" cy="${isAtk ? '24%' : '76%'}" r="62%">
        <stop offset="0%" stop-color="rgba(110, 231, 183, 0.14)" />
        <stop offset="58%" stop-color="rgba(16, 185, 129, 0.03)" />
        <stop offset="100%" stop-color="rgba(4, 15, 10, 0.36)" />
      </radialGradient>
      <pattern id="sp2-net-pat" width="5" height="5" patternUnits="userSpaceOnUse">
        <path d="M 0 5 L 5 0 M 0 0 L 5 5" stroke="rgba(255,255,255,0.2)" stroke-width="0.6" />
      </pattern>
    </defs>
    <rect x="0" y="0" width="${PITCH_W}" height="${PITCH_H}" class="sp2-apron" />
    ${stripes}
    <rect x="${PAD_X}" y="${PAD_Y}" width="${FIELD_W}" height="${FIELD_H}" fill="url(#sp2-turf-spot)" />
    <rect x="${PAD_X}" y="${isAtk ? midY : topY}" width="${FIELD_W}" height="${FIELD_H / 2}" fill="rgba(4, 12, 9, 0.22)" />

    <g class="sp2-lines">
      <rect x="${PAD_X}" y="${topY}" width="${FIELD_W}" height="${FIELD_H}" />
      <line x1="${PAD_X}" y1="${midY}" x2="${PAD_X + FIELD_W}" y2="${midY}" />
      <circle cx="${PITCH_W / 2}" cy="${midY}" r="36" />
      <circle cx="${PITCH_W / 2}" cy="${midY}" r="2.1" class="sp2-line-spot" />

      <rect x="${boxX}" y="${topY}" width="${boxW}" height="${boxH}" />
      <rect x="${sixX}" y="${topY}" width="${sixW}" height="${sixH}" />
      <path d="M 122 ${topY + boxH} A 34 34 0 0 0 178 ${topY + boxH}" />
      <circle cx="${PITCH_W / 2}" cy="${topY + 56}" r="2.1" class="sp2-line-spot" />

      <rect x="${boxX}" y="${botY - boxH}" width="${boxW}" height="${boxH}" />
      <rect x="${sixX}" y="${botY - sixH}" width="${sixW}" height="${sixH}" />
      <path d="M 122 ${botY - boxH} A 34 34 0 0 1 178 ${botY - boxH}" />
      <circle cx="${PITCH_W / 2}" cy="${botY - 56}" r="2.1" class="sp2-line-spot" />

      <path d="M ${PAD_X} ${topY + 10} A 10 10 0 0 0 ${PAD_X + 10} ${topY}" />
      <path d="M ${PAD_X + FIELD_W - 10} ${topY} A 10 10 0 0 0 ${PAD_X + FIELD_W} ${topY + 10}" />
      <path d="M ${PAD_X} ${botY - 10} A 10 10 0 0 1 ${PAD_X + 10} ${botY}" />
      <path d="M ${PAD_X + FIELD_W - 10} ${botY} A 10 10 0 0 1 ${PAD_X + FIELD_W} ${botY - 10}" />
    </g>

    ${activeCornerArc ? `<path d="${activeCornerArc}" class="sp2-active-corner" />` : ''}

    <rect x="${goalX}" y="${topY - goalH}" width="${goalW}" height="${goalH}" fill="url(#sp2-net-pat)" class="sp2-goal-frame${isAtk ? ' is-active-atk' : ''}" />
    <rect x="${goalX}" y="${botY}" width="${goalW}" height="${goalH}" fill="url(#sp2-net-pat)" class="sp2-goal-frame${!isAtk ? ' is-active-def' : ''}" />

    <g class="sp2-gk-ref${isAtk ? ' is-opp' : ' is-own'}">
      <circle cx="${PITCH_W / 2}" cy="${isAtk ? topY + 12 : botY - 12}" r="9.5" />
      <text x="${PITCH_W / 2}" y="${isAtk ? topY + 15.2 : botY - 8.8}" text-anchor="middle">GK</text>
    </g>
    <circle cx="${PITCH_W / 2}" cy="${spotCy}" r="0.1" opacity="0" />`
}

function previewSvg(
  routine: Routine,
  side: RoutineSide,
  preview: ResolvedRoutine,
  positions: ReadonlyMap<string, PreviewPos>,
  slotGroups: ReadonlyMap<string, RoutineGroup | DefenseGroup>,
): string {
  const deployment = deploymentOf(routine, side)
  const isAtk = routine.phase === 'attack'
  const selectedId = ui.spSelectedSlot
  const layers: string[] = []
  const bPos = ballSpot(routine.kind, side, routine.phase)
  const bx = toSvgX(bPos.x)
  const by = toSvgY(bPos.y)

  if (isAtk) {
    if (deployment.delivery === 'shot') {
      const gx = PITCH_W / 2 + (side === 'left' ? 14 : -14)
      const gy = PAD_Y + 2
      const cx = (bx + gx) / 2 + (side === 'left' ? -24 : 24)
      const cy = (by + gy) / 2 - 12
      const endAngle = Math.atan2(gy - cy, gx - cx)
      layers.push(`<g class="sp2-delivery-shot">
        <path d="M ${bx.toFixed(1)} ${by.toFixed(1)} Q ${cx.toFixed(1)} ${cy.toFixed(1)} ${gx.toFixed(1)} ${gy.toFixed(1)}" class="sp2-ball-arc is-shot" />
        <path d="${chevronPath(gx, gy, endAngle, 7.5)}" class="sp2-ball-arrow is-shot" />
        <circle cx="${gx.toFixed(1)}" cy="${gy.toFixed(1)}" r="7" class="sp2-shot-reticle" />
      </g>`)
    } else if (deployment.delivery === 'short') {
      const shortSlot = preview.assignments.find(item => item.instruction === 'short_support')
      const targetPos = shortSlot ? positions.get(shortSlot.slotId) : undefined
      if (targetPos) {
        const sx = toSvgX(targetPos.x)
        const sy = toSvgY(targetPos.y)
        const ang = Math.atan2(sy - by, sx - bx)
        const dist = Math.hypot(sx - bx, sy - by)
        const trim = Math.min(18, dist * 0.35)
        const ex = sx - Math.cos(ang) * trim
        const ey = sy - Math.sin(ang) * trim
        layers.push(`<g class="sp2-delivery-short">
          <line x1="${bx.toFixed(1)}" y1="${by.toFixed(1)}" x2="${ex.toFixed(1)}" y2="${ey.toFixed(1)}" class="sp2-ball-arc is-short" />
          <path d="${chevronPath(ex, ey, ang, 6.5)}" class="sp2-ball-arrow is-short" />
        </g>`)
      }
    } else {
      const targetPctX = preview.target === 'near' ? (side === 'left' ? 39 : 61) : preview.target === 'far' ? (side === 'left' ? 61 : 39) : 50
      const targetPctY = preview.target === 'near' ? 9.5 : preview.target === 'far' ? 11.5 : 13
      const tx = toSvgX(targetPctX)
      const ty = toSvgY(targetPctY)
      const curveLift = deployment.delivery === 'inswing' ? -22 : deployment.delivery === 'outswing' ? 24 : -8
      const cx = (bx + tx) / 2
      const cy = Math.max(PAD_Y + 2, (by + ty) / 2 + curveLift)
      const endAngle = Math.atan2(ty - cy, tx - cx)
      layers.push(`<g class="sp2-delivery-cross">
        <ellipse class="sp2-target-zone-outer" cx="${tx.toFixed(1)}" cy="${ty.toFixed(1)}" rx="28" ry="18" />
        <ellipse class="sp2-target-zone" cx="${tx.toFixed(1)}" cy="${ty.toFixed(1)}" rx="17" ry="11" />
        <path d="M ${(tx - 4).toFixed(1)} ${ty.toFixed(1)} H ${(tx + 4).toFixed(1)} M ${tx.toFixed(1)} ${(ty - 4).toFixed(1)} V ${(ty + 4).toFixed(1)}" class="sp2-target-cross" />
        <path d="M ${bx.toFixed(1)} ${by.toFixed(1)} Q ${cx.toFixed(1)} ${cy.toFixed(1)} ${tx.toFixed(1)} ${ty.toFixed(1)}" class="sp2-ball-arc" />
        <path d="${chevronPath(tx, ty, endAngle, 6.8)}" class="sp2-ball-arrow" />
      </g>`)
    }
  } else {
    // 防守视角：标注对方罚球威胁来源、区域防区光晕、门柱锚点与人墙连线
    const gx = PITCH_W / 2
    const gy = PAD_Y + FIELD_H - 6
    const ang = Math.atan2(gy - by, gx - bx)
    const tx = bx + Math.cos(ang) * Math.min(72, Math.hypot(gx - bx, gy - by) * 0.55)
    const ty = by + Math.sin(ang) * Math.min(72, Math.hypot(gx - bx, gy - by) * 0.55)
    layers.push(`<g class="sp2-def-threat">
      <line x1="${bx.toFixed(1)}" y1="${by.toFixed(1)}" x2="${tx.toFixed(1)}" y2="${ty.toFixed(1)}" class="sp2-threat-line" />
      <path d="${chevronPath(tx, ty, ang, 5.5)}" class="sp2-threat-arrow" />
    </g>`)

    const wallPoints: { x: number; y: number }[] = []
    for (const item of preview.assignments) {
      const pos = positions.get(item.slotId)
      const sx = toSvgX(pos ? pos.x : item.anchor.y * 100)
      const sy = toSvgY(pos ? pos.y : (1 - item.anchor.x) * 100)
      const dimCls = selectedId && selectedId !== item.slotId ? ' is-dim' : ''
      if (item.instruction.startsWith('zone_')) {
        layers.push(`<circle cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="22" class="sp2-zone-aura${dimCls}" />`)
      } else if (item.instruction === 'post_near' || item.instruction === 'post_far') {
        layers.push(`<circle cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="14" class="sp2-post-aura${dimCls}" />`)
      } else if (item.instruction === 'wall') {
        wallPoints.push({ x: sx, y: sy })
      }
    }
    if (wallPoints.length >= 2) {
      wallPoints.sort((a, b) => a.x - b.x)
      const first = wallPoints[0]
      const last = wallPoints[wallPoints.length - 1]
      layers.push(`<line x1="${first.x.toFixed(1)}" y1="${first.y.toFixed(1)}" x2="${last.x.toFixed(1)}" y2="${last.y.toFixed(1)}" class="sp2-wall-bar" />`)
    }
  }

  // 逐人跑位 / 条件移位向量
  for (const item of preview.assignments) {
    const pos = positions.get(item.slotId)
    const x2 = toSvgX(pos ? pos.x : item.anchor.y * 100)
    const y2 = toSvgY(pos ? pos.y : (1 - item.anchor.x) * 100)
    const group = slotGroups.get(item.slotId) ?? (isAtk ? 'aerial' : 'zone')
    const color = GROUP_HEX[group] ?? '#5eead4'
    const isSel = selectedId === item.slotId
    const dimOpacity = selectedId && !isSel ? ' opacity="0.28"' : ''

    if (item.fallbackApplied) {
      const x1 = toSvgX(isAtk ? 50 : (pos ? pos.x : 50))
      const y1 = toSvgY(isAtk ? Math.min(44, (pos ? pos.y : 16) + 22) : Math.max(58, (pos ? pos.y : 85) - 20))
      const ang = Math.atan2(y2 - y1, x2 - x1)
      const dist = Math.hypot(x2 - x1, y2 - y1)
      if (dist > 18) {
        const ex = x2 - Math.cos(ang) * 16
        const ey = y2 - Math.sin(ang) * 16
        const cx = (x1 + ex) / 2 + (x2 >= x1 ? 10 : -10)
        const cy = (y1 + ey) / 2
        const endAng = Math.atan2(ey - cy, ex - cx)
        layers.push(`<g class="sp2-vec is-fallback"${dimOpacity}>
          <circle cx="${x1.toFixed(1)}" cy="${y1.toFixed(1)}" r="2.6" fill="#fbbf24" opacity="0.65" />
          <path d="M ${x1.toFixed(1)} ${y1.toFixed(1)} Q ${cx.toFixed(1)} ${cy.toFixed(1)} ${ex.toFixed(1)} ${ey.toFixed(1)}" fill="none" stroke="#fbbf24" stroke-width="${isSel ? 2.1 : 1.45}" stroke-dasharray="4 3" stroke-linecap="round" opacity="${isSel ? 0.95 : 0.7}" />
          <path d="${chevronPath(ex, ey, endAng, 5.5)}" fill="none" stroke="#fbbf24" stroke-width="${isSel ? 2 : 1.45}" stroke-linecap="round" stroke-linejoin="round" opacity="${isSel ? 0.95 : 0.78}" />
        </g>`)
      }
    } else if (item.path === 'run') {
      const lateralShift = item.instruction === 'near_post_run'
        ? (side === 'left' ? -14 : 14)
        : item.instruction === 'far_post_run'
          ? (side === 'left' ? 14 : -14)
          : 0
      const x1 = Math.max(PAD_X + 10, Math.min(PAD_X + FIELD_W - 10, x2 + lateralShift))
      const y1 = Math.min(PAD_Y + FIELD_H - 12, y2 + 34)
      const ang = Math.atan2(y2 - y1, x2 - x1)
      const ex = x2 - Math.cos(ang) * 16
      const ey = y2 - Math.sin(ang) * 16
      layers.push(`<g class="sp2-vec is-run"${dimOpacity}>
        <circle cx="${x1.toFixed(1)}" cy="${y1.toFixed(1)}" r="2.6" fill="${color}" opacity="0.65" />
        <line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${ex.toFixed(1)}" y2="${ey.toFixed(1)}" stroke="${color}" stroke-width="${isSel ? 2.2 : 1.6}" stroke-linecap="round" opacity="${isSel ? 0.98 : 0.82}" />
        <path d="${chevronPath(ex, ey, ang, 5.8)}" fill="none" stroke="${color}" stroke-width="${isSel ? 2.2 : 1.6}" stroke-linecap="round" stroke-linejoin="round" />
      </g>`)
    } else if (item.instruction === 'stay_if_needed') {
      const y1 = Math.max(PAD_Y + 14, y2 - 24)
      const ang = Math.atan2(y1 - y2, 0)
      const ex = x2
      const ey = y2 - 15
      layers.push(`<g class="sp2-vec is-cond"${dimOpacity}>
        <line x1="${x2.toFixed(1)}" y1="${ey.toFixed(1)}" x2="${ex.toFixed(1)}" y2="${y1.toFixed(1)}" stroke="${color}" stroke-width="${isSel ? 1.9 : 1.4}" stroke-dasharray="3.5 3" stroke-linecap="round" opacity="0.82" />
        <path d="${chevronPath(ex, y1, ang, 5)}" fill="none" stroke="${color}" stroke-width="${isSel ? 1.9 : 1.4}" stroke-linecap="round" stroke-linejoin="round" />
      </g>`)
    } else if (!isAtk && item.instruction === 'counter') {
      const yTarget = Math.max(PAD_Y + 20, y2 - 36)
      const sy = y2 - 15
      layers.push(`<g class="sp2-vec is-counter"${dimOpacity}>
        <line x1="${x2.toFixed(1)}" y1="${sy.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${yTarget.toFixed(1)}" stroke="${color}" stroke-width="${isSel ? 2.1 : 1.5}" stroke-dasharray="4 2.5" stroke-linecap="round" opacity="0.85" />
        <path d="${chevronPath(x2, yTarget, -Math.PI / 2, 5.5)}" fill="none" stroke="${color}" stroke-width="${isSel ? 2.1 : 1.5}" stroke-linecap="round" stroke-linejoin="round" />
      </g>`)
    }
  }

  // 足球点位图标（置于顶层）
  layers.push(`<g class="sp2-ball-icon${isAtk ? '' : ' is-threat'}">
    <circle cx="${bx.toFixed(1)}" cy="${by.toFixed(1)}" r="7.5" class="sp2-ball-halo" />
    <circle cx="${bx.toFixed(1)}" cy="${by.toFixed(1)}" r="4.4" class="sp2-ball-core" />
    <polygon points="${bx.toFixed(1)},${(by - 2).toFixed(1)} ${(bx + 1.9).toFixed(1)},${(by - 0.6).toFixed(1)} ${(bx + 1.2).toFixed(1)},${(by + 1.6).toFixed(1)} ${(bx - 1.2).toFixed(1)},${(by + 1.6).toFixed(1)} ${(bx - 1.9).toFixed(1)},${(by - 0.6).toFixed(1)}" class="sp2-ball-patch" />
  </g>`)

  return `<svg class="sp2-svg" viewBox="0 0 ${PITCH_W} ${PITCH_H}" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
    ${pitchMarkingsLayer(routine, side)}
    ${layers.join('')}
  </svg>`
}

function previewPitch(roster: Player[], routine: Routine, side: RoutineSide, preview: ReturnType<typeof resolveSetPieceDeployment>): string {
  const showStarters = ui.spShowStarters
  const byId = new Map(roster.map(player => [player.id, player]))
  const deployment = deploymentOf(routine, side)
  const slots = deployment.slots
  const labels = new Map<string, string>()
  const codes = new Map<string, string>()
  const slotGroups = new Map<string, RoutineGroup | DefenseGroup>()
  for (const item of preview.assignments) {
    const slot = slots.find(s => s.slotId === item.slotId)
    const code = slot ? slotCode(slot, slots) : item.slotId
    codes.set(item.slotId, code)
    if (slot) slotGroups.set(item.slotId, slot.group)
    const player = byId.get(item.playerId)
    const label = showStarters ? (player ? shortName(player.name) : item.playerId) : code
    labels.set(item.slotId, label)
  }
  const positions = layoutPreviewPoints(routine, side, preview, labels, showStarters)
  const hasSelection = Boolean(ui.spSelectedSlot && preview.assignments.some(item => item.slotId === ui.spSelectedSlot))
  const points = preview.assignments.map(item => {
    const code = codes.get(item.slotId) ?? item.slotId
    const label = labels.get(item.slotId) ?? code
    const player = byId.get(item.playerId)
    const group = slotGroups.get(item.slotId) ?? (routine.phase === 'attack' ? 'aerial' : 'zone')
    const pos = positions.get(item.slotId)
    const leftCss = toCssLeft(pos ? pos.x : item.anchor.y * 100)
    const topCss = toCssTop(pos ? pos.y : (1 - item.anchor.x) * 100)
    const fallbackCls = item.fallbackApplied ? ' is-fallback' : ''
    const selCls = ui.spSelectedSlot === item.slotId ? ' is-selected' : (hasSelection ? ' is-dimmed' : '')
    const inner = showStarters
      ? `<i class="sp2-pt-code">${esc(code)}</i><span class="sp2-pt-name">${esc(label)}</span>`
      : `<span>${esc(code)}</span>`
    return `<button type="button" class="sp2-point tone-${esc(group)} ${showStarters ? 'is-named' : ''}${fallbackCls}${selCls} path-${item.path}" style="left:${leftCss};top:${topCss}" data-sp2-select-slot="${esc(item.slotId)}" title="${esc(code)} · ${esc(instructionText(item.instruction))} · ${esc(player?.name ?? item.playerId)}">${inner}</button>`
  }).join('')
  const taker = routine.phase === 'attack' && preview.takerId ? byId.get(preview.takerId) : undefined
  const tSpot = takerSpot(routine.kind, side)
  const deliverySummary = routine.phase === 'attack'
    ? (deployment.delivery === 'shot' || deployment.delivery === 'short'
      ? DELIVERY_LABELS[deployment.delivery]
      : `${DELIVERY_LABELS[deployment.delivery]} → ${TARGET_LABELS[deployment.target]}`)
    : `门将固定 · ${preview.assignments.length} 人布防`
  const legendHtml = routine.phase === 'attack'
    ? `<span class="sp2-leg"><i class="sp2-leg-line is-ball"></i>球路</span>
      <span class="sp2-leg"><i class="sp2-leg-line is-run"></i>跑位</span>
      <span class="sp2-leg"><i class="sp2-leg-line is-cond"></i>条件/备用</span>
      <span class="sp2-leg-groups">
        <i class="sp2-leg-dot tone-aerial">A</i>
        <i class="sp2-leg-dot tone-finisher">B</i>
        <i class="sp2-leg-dot tone-creator">C</i>
        <i class="sp2-leg-dot tone-cover">D</i>
      </span>`
    : `<span class="sp2-leg"><i class="sp2-leg-zone"></i>区域覆盖</span>
      <span class="sp2-leg"><i class="sp2-leg-line is-counter"></i>反击</span>
      <span class="sp2-leg"><i class="sp2-leg-line is-cond"></i>备用</span>
      <span class="sp2-leg-groups">
        <i class="sp2-leg-dot tone-zone">Z</i>
        <i class="sp2-leg-dot tone-man">M</i>
        <i class="sp2-leg-dot tone-post">P</i>
        ${routine.kind !== 'corner' ? '<i class="sp2-leg-dot tone-wall">W</i>' : ''}
        <i class="sp2-leg-dot tone-counter">C</i>
      </span>`
  return `<div class="sp2-pitch-wrap">
    <div class="sp2-pitch-head">
      <div class="sp2-pitch-head-left">
        <span class="sp2-pitch-phase ${routine.phase === 'attack' ? 'is-atk' : 'is-def'}">${routine.phase === 'attack' ? '进攻' : '防守'}</span>
        <b>${esc(ROUTINE_KIND_LABELS[routine.kind])}</b>
        <span class="sp2-pitch-side-pill">${side === 'left' ? '左侧' : '右侧'}</span>
      </div>
      <span class="sp2-pitch-delivery">${esc(deliverySummary)}</span>
    </div>
    <div class="sp2-pitch">
      <div class="sp2-pitch-dir ${routine.phase === 'attack' ? 'is-top' : 'is-bottom'}" aria-hidden="true">${routine.phase === 'attack' ? '▲ 进攻方向' : '▼ 本方防守球门'}</div>
      ${previewSvg(routine, side, preview, positions, slotGroups)}
      ${points}
      ${routine.phase === 'attack' ? `<div class="sp2-taker" style="left:${tSpot.left};top:${tSpot.top}" title="主罚点"><i class="sp2-taker-dot"></i><span>${esc(taker ? shortName(taker.name) : '主罚')}</span></div>` : ''}
    </div>
    <div class="sp2-path-note">${legendHtml}</div>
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
