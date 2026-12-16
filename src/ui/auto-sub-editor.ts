import {
  POSITIONS,
  type AutoSubConditionRule,
  type AutoSubDelegationMode,
  type AutoSubPlan,
  type AutoSubPreferBy,
  type AutoSubScoreState,
  type FormationId,
  type Position,
  type PreMatchRotationPool,
  type PreMatchSlotRotationRule,
} from '../game/types.ts'
import { FORMATIONS } from '../game/data/formations.ts'
import {
  AUTO_SUB_DELEGATION_DESC,
  AUTO_SUB_DELEGATION_LABELS,
  AUTO_SUB_PREFER_LABELS,
  AUTO_SUB_SCORE_LABELS,
  autoSubDisplaySeconds,
  isAutoSubDelegated,
  MAX_DELEGATION_MATCHES,
} from '../game/match/management.ts'
import { PRE_MATCH_DEFAULT_PRIORITY, PRE_MATCH_EXPLICIT_MIN_PROFICIENCY, PRE_MATCH_MAX_CANDIDATES } from '../game/pre-match-rotation.ts'
import { MAX_SUBS } from '../game/squad.ts'
import { esc, positionLabel } from './format.ts'
import { icon } from './icons.ts'

export type AutoSubScope = 'lineup' | 'match'

export type AutoSubStarterOption = {
  slotId: string
  slotLabel: string
  playerId: string
  name: string
  position: Position
  staminaPct?: number
  injured?: boolean
}

export type AutoSubBenchOption = {
  playerId: string
  name: string
  position: Position
  proficiency?: number
  staminaPct?: number
  injured?: boolean
}

export type AutoSubSquadOption = {
  playerId: string
  name: string
  position: Position
  detailedPos?: string
  staminaPct?: number
  ca?: number
  inBench?: boolean
  inStarters?: boolean
  injured?: boolean
  unregistered?: boolean
  slotProf?: Record<string, number>
}

const MINUTE_PRESETS = [0, 30, 45, 55, 60, 65, 70, 75, 80] as const
const SCORE_STATES: readonly AutoSubScoreState[] = ['any', 'leading', 'drawing', 'trailing', 'not_leading']
const PREFER_MODES: readonly AutoSubPreferBy[] = ['proficiency', 'stamina', 'ca']
const TARGET_POS_ORDER: readonly Position[] = ['ST', 'W', 'CM', 'CB', 'GK']
const RESERVE_POS_ORDER: Record<Position, number> = { GK: 0, CB: 1, CM: 2, W: 3, ST: 4 }
const PRE_MATCH_PRIORITY_LABELS: Record<number, string> = {
  1: 'P1 最高',
  2: 'P2 较高',
  3: 'P3 普通',
  4: 'P4 较低',
  5: 'P5 最低',
}

let preMatchSlotsExpanded: boolean | null = null

function isSlotRuleEmpty(rule: PreMatchSlotRotationRule): boolean {
  return rule.staminaBelow === undefined
    && (rule.priority === undefined || rule.priority === PRE_MATCH_DEFAULT_PRIORITY)
    && (!rule.candidateIds || rule.candidateIds.length === 0)
    && rule.allowFallback !== false
}

function upsertPreMatchSlotRule(
  plan: AutoSubPlan,
  slotId: string,
  mutate: (rule: PreMatchSlotRotationRule) => void,
): void {
  const list = (plan.preMatchSlotRules ??= [])
  let rule = list.find((r) => r.slotId === slotId)
  if (!rule) {
    rule = { slotId }
    list.push(rule)
  }
  mutate(rule)
  if (rule.candidateIds) {
    rule.candidateIds = [...new Set(rule.candidateIds.filter(Boolean))].slice(0, PRE_MATCH_MAX_CANDIDATES)
    if (rule.candidateIds.length === 0) delete rule.candidateIds
  }
  if (rule.priority === PRE_MATCH_DEFAULT_PRIORITY) delete rule.priority
  if (rule.allowFallback === true) delete rule.allowFallback
  plan.preMatchSlotRules = list.filter((r) => !isSlotRuleEmpty(r))
  if (plan.preMatchSlotRules.length === 0) delete plan.preMatchSlotRules
}

function minuteSelectOptions(current: number | undefined): string {
  const val = current ?? 0
  const choices = MINUTE_PRESETS.includes(val as (typeof MINUTE_PRESETS)[number])
    ? [...MINUTE_PRESETS]
    : [...MINUTE_PRESETS, val].sort((a, b) => a - b)
  return choices
    .map((m) => `<option value="${m}" ${val === m ? 'selected' : ''}>${m === 0 ? '不限时间' : `${m}′ 后`}</option>`)
    .join('')
}

function encodeConditionTarget(rule: AutoSubConditionRule): string {
  return rule.targetKind === 'any' ? 'any:' : `${rule.targetKind}:${rule.targetValue ?? ''}`
}

function decodeConditionTarget(encoded: string): Pick<AutoSubConditionRule, 'targetKind' | 'targetValue'> {
  const sep = encoded.indexOf(':')
  if (sep < 0) return { targetKind: 'any' }
  const kind = encoded.slice(0, sep)
  const val = encoded.slice(sep + 1)
  if (kind === 'position' && (POSITIONS as readonly string[]).includes(val)) {
    return { targetKind: 'position', targetValue: val }
  }
  if (kind === 'slot' && val) return { targetKind: 'slot', targetValue: val }
  if (kind === 'player' && val) return { targetKind: 'player', targetValue: val }
  return { targetKind: 'any' }
}

const DELEGATION_MODES: readonly AutoSubDelegationMode[] = ['half', 'main', 'stamina']

/** 战术页顶部「换人托管」快捷条：支持下 N 场或一直托管，开启后接管赛前/赛中换人并屏蔽手动设置界面。 */
export function renderAutoSubDelegationBar(plan: AutoSubPlan, disabled = false): string {
  const dis = disabled ? 'disabled' : ''
  const active = isAutoSubDelegated(plan)
  const mode: AutoSubDelegationMode = plan.delegation?.mode ?? 'half'
  const remaining = plan.delegation?.remainingMatches === undefined ? null : plan.delegation.remainingMatches
  const scopeVal = remaining === null ? 'always' : 'count'
  const countVal = remaining ?? 3
  const statusTag = active
    ? `<span class="tag good">${esc(AUTO_SUB_DELEGATION_LABELS[mode])} · ${remaining === null ? '一直托管' : `剩余 ${remaining} 场`}</span>`
    : '<span class="tag">未开启</span>'
  return `<section class="panel delegation-bar${active ? ' is-active' : ''}" aria-label="换人托管">
    <div class="delegation-bar-row">
      <label class="field-inline check-field delegation-toggle" for="lineup-delegation-enabled">
        <input type="checkbox" id="lineup-delegation-enabled" data-as-scope="lineup" data-as-field="delegationEnabled" ${active ? 'checked' : ''} ${dis}>
        <b>换人托管</b>
      </label>
      ${statusTag}
      <label class="field-inline"><span>策略</span>
        <select class="compact" aria-label="换人托管策略" data-as-scope="lineup" data-as-field="delegationMode" ${dis}>
          ${DELEGATION_MODES.map((m) => `<option value="${m}" ${mode === m ? 'selected' : ''}>${AUTO_SUB_DELEGATION_LABELS[m]}</option>`).join('')}
        </select>
      </label>
      <label class="field-inline"><span>范围</span>
        <select class="compact" aria-label="换人托管范围" data-as-scope="lineup" data-as-field="delegationScope" ${dis}>
          <option value="always" ${scopeVal === 'always' ? 'selected' : ''}>一直托管</option>
          <option value="count" ${scopeVal === 'count' ? 'selected' : ''}>下 N 场</option>
        </select>
      </label>
      ${scopeVal === 'count' ? `<label class="field-inline"><span>场次</span><input class="compact delegation-count-input" type="number" min="1" max="${MAX_DELEGATION_MATCHES}" step="1" aria-label="换人托管场次" data-as-scope="lineup" data-as-field="delegationCount" value="${countVal}" ${dis}></label>` : ''}
    </div>
    <p class="delegation-bar-hint">${active
      ? `${esc(AUTO_SUB_DELEGATION_DESC[mode])} 已屏蔽手动换人设置（原有手动规则保留），修改后点「保存阵容」生效。`
      : '开启后自动接管赛前排阵/替补全位置补位与赛中换人（严格位置熟练 ≥ 70），并屏蔽手动换人设置界面。'}</p>
  </section>`
}

export function renderAutoSubEditor(options: {
  scope: AutoSubScope
  plan: AutoSubPlan
  formationId: FormationId
  starters: AutoSubStarterOption[]
  bench: AutoSubBenchOption[]
  squad?: AutoSubSquadOption[]
  disabled?: boolean
}): string {
  const { scope, plan, formationId, starters, bench, squad, disabled = false } = options
  const dis = disabled ? 'disabled' : ''
  if (isAutoSubDelegated(plan)) {
    const mode = plan.delegation!.mode
    const remaining = plan.delegation!.remainingMatches
    const durationText = remaining === null ? '一直托管' : `剩余 ${remaining} 场正式赛`
    return `<div class="auto-sub-editor delegation-masked" data-as-editor="${scope}">
      <div class="delegation-masked-head">
        <span class="tag good">换人托管已启用</span>
        <b>${esc(AUTO_SUB_DELEGATION_LABELS[mode])} · ${durationText}</b>
      </div>
      <p class="hint flat">${esc(AUTO_SUB_DELEGATION_DESC[mode])}</p>
      <p class="hint flat">已屏蔽手动赛前轮换与赛中换人设置界面；你原有的手动规则已保留，关闭托管或场次结束后自动恢复。</p>
      <div class="btn-row compact">
        <button type="button" class="btn small ghost" data-action="auto-sub-delegation-off" data-as-scope="${scope}" ${dis}>关闭托管，恢复手动设置</button>
      </div>
    </div>`
  }
  const staminaId = scope === 'lineup' ? 'auto-sub-stamina' : 'match-auto-sub-stamina'
  const injuryId = scope === 'lineup' ? 'auto-sub-injury' : 'match-auto-sub-injury'
  const activePositions = new Set<Position>(plan.staminaPositions ?? POSITIONS)
  const slots = FORMATIONS[formationId]?.slots ?? []
  const condRules = plan.conditionRules ?? []
  const pmRules = plan.preMatchSlotRules ?? []
  const pmRuleBySlot = new Map(pmRules.map((r) => [r.slotId, r]))
  const pmPool: AutoSubSquadOption[] = squad ?? bench.map((b) => ({
    playerId: b.playerId,
    name: b.name,
    position: b.position,
    staminaPct: b.staminaPct,
    inBench: true,
    injured: b.injured,
  }))
  const pmExpanded = preMatchSlotsExpanded ?? (pmRules.length > 0)

  const preMatchSection = scope === 'lineup'
    ? (() => {
        const globalStaminaLabel = plan.preMatchStaminaBelow != null ? `${plan.preMatchStaminaBelow}%` : '关闭'
        const poolMode: PreMatchRotationPool = plan.preMatchPool ?? 'bench'
        const selectedReserveSet = new Set(plan.preMatchReserveIds ?? [])
        const reserves = pmPool
          .filter((opt) => !opt.inStarters && !opt.inBench)
          .sort((a, b) => RESERVE_POS_ORDER[a.position] - RESERVE_POS_ORDER[b.position] || (b.ca ?? 0) - (a.ca ?? 0))
        const isReserveActive = (id: string) => poolMode === 'squad' || (poolMode === 'selected' && selectedReserveSet.has(id))
        const slotRows = starters.map((s) => {
          const rule = pmRuleBySlot.get(s.slotId)
          const prio = rule?.priority ?? PRE_MATCH_DEFAULT_PRIORITY
          const thresholdVal = rule && 'staminaBelow' in rule
            ? (rule.staminaBelow === null ? 'lock' : String(rule.staminaBelow))
            : 'inherit'
          const cands = rule?.candidateIds ?? []
          const visibleCandCount = Math.min(PRE_MATCH_MAX_CANDIDATES, Math.max(2, cands.length + 1))
          const isGkSlot = s.position === 'GK'
          const eligibleCands = pmPool
            .filter((opt) => opt.playerId !== s.playerId && (isGkSlot ? opt.position === 'GK' : opt.position !== 'GK'))
            .sort((a, b) => {
              const pa = a.slotProf?.[s.slotId] ?? (a.position === s.position ? 85 : 0)
              const pb = b.slotProf?.[s.slotId] ?? (b.position === s.position ? 85 : 0)
              return Number(pb >= PRE_MATCH_EXPLICIT_MIN_PROFICIENCY) - Number(pa >= PRE_MATCH_EXPLICIT_MIN_PROFICIENCY)
                || pb - pa
                || Number(Boolean(b.inBench)) - Number(Boolean(a.inBench))
                || (b.ca ?? 0) - (a.ca ?? 0)
            })
          const candSelects = Array.from({ length: visibleCandCount }, (_, ci) => {
            const currentId = cands[ci] ?? ''
            const chosenElsewhere = new Set(cands.filter((id, idx) => idx !== ci && id))
            const opts = eligibleCands
              .filter((opt) => !chosenElsewhere.has(opt.playerId) || opt.playerId === currentId)
              .map((opt) => {
                const prof = opt.slotProf?.[s.slotId]
                const isReserve = !opt.inBench && !opt.inStarters
                const reserveAllowed = !isReserve || isReserveActive(opt.playerId)
                const tagText = opt.inBench ? '替' : opt.inStarters ? '首' : (reserveAllowed ? '队' : '队·未勾')
                const meta = [
                  prof !== undefined ? `熟${Math.round(prof)}` : positionLabel(opt.position),
                  opt.ca !== undefined ? `CA${Math.round(opt.ca)}` : '',
                  opt.staminaPct !== undefined ? `体${opt.staminaPct}%` : '',
                ].filter(Boolean).join('·')
                return `<option value="${esc(opt.playerId)}" ${isReserve ? 'data-reserve="1"' : ''} ${currentId === opt.playerId ? 'selected' : ''}>${tagText}·${esc(opt.name)} (${meta})</option>`
              }).join('')
            return `<select class="compact pm-cand-select" aria-label="${esc(s.slotLabel)} 第${ci + 1}替补顺位" data-as-scope="lineup" data-as-pm-cand="${esc(s.slotId)}" data-cand-index="${ci}" ${dis}><option value="">顺位${ci + 1}：自动</option>${opts}</select>`
          }).join('')
          return `<div class="pm-slot-row ${rule ? 'is-custom' : ''}" data-key="pm-slot-${esc(s.slotId)}">
            <div class="pm-slot-head">
              <b>${esc(s.slotLabel)}</b>
              <small>${esc(s.name)}${s.staminaPct !== undefined ? ` · 体${s.staminaPct}%` : ''}</small>
            </div>
            <select class="compact pm-prio-select" aria-label="${esc(s.slotLabel)} 抢人优先级" title="多个位置同时缺体能且共用同一替补时，优先级越高越先挑人" data-as-scope="lineup" data-as-pm-prio="${esc(s.slotId)}" ${dis}>
              ${[1, 2, 3, 4, 5].map((p) => `<option value="${p}" ${prio === p ? 'selected' : ''}>${PRE_MATCH_PRIORITY_LABELS[p]}</option>`).join('')}
            </select>
            <select class="compact pm-stamina-select" aria-label="${esc(s.slotLabel)} 赛前体能阈值" data-as-scope="lineup" data-as-pm-stamina="${esc(s.slotId)}" ${dis}>
              <option value="inherit" ${thresholdVal === 'inherit' ? 'selected' : ''}>全局(${globalStaminaLabel})</option>
              <option value="lock" ${thresholdVal === 'lock' ? 'selected' : ''}>锁定不换</option>
              ${Array.from({ length: 99 }, (_, i) => i + 1).map((v) => `<option value="${v}" ${thresholdVal === String(v) ? 'selected' : ''}>低于 ${v}%</option>`).join('')}
            </select>
            <div class="pm-cand-group">${candSelects}</div>
            <label class="pm-fallback-check" title="优先顺位均不可用时，是否自动匹配其他同位置健康替补">
              <input type="checkbox" data-as-scope="lineup" data-as-pm-fallback="${esc(s.slotId)}" ${rule?.allowFallback !== false ? 'checked' : ''} ${dis}>
              <span>兜底</span>
            </label>
          </div>`
        }).join('')

        const activeReserveCount = reserves.filter((opt) => isReserveActive(opt.playerId)).length
        const allReserveIdsAttr = reserves.map((opt) => opt.playerId).join(',')
        const reserveSection = reserves.length
          ? `<div class="pm-reserve-box">
            <div class="pm-reserve-head">
              <span class="pm-reserve-title">
                <b>未入选 18 人轮换白名单</b>
                <small>${activeReserveCount}/${reserves.length} 人参与 · ${poolMode === 'squad' ? '当前全队开放，点击球员可切换为指定白名单' : '勾选后可在首发低体能/伤停时自动上场，或顶替低体能替补进入替补席'}</small>
              </span>
              <div class="btn-row compact">
                <button type="button" class="btn small ghost" data-action="auto-sub-pm-reserve-preset" data-as-scope="lineup" data-preset="all" data-ids="${esc(allReserveIdsAttr)}" ${dis}>全选</button>
                <button type="button" class="btn small ghost" data-action="auto-sub-pm-reserve-preset" data-as-scope="lineup" data-preset="none" ${dis}>清空</button>
              </div>
            </div>
            <div class="pm-reserve-grid" role="group" aria-label="未入选大名单可参与自动轮换的球员">${reserves.map((opt) => {
              const active = isReserveActive(opt.playerId)
              const posText = opt.detailedPos ?? positionLabel(opt.position)
              const metaParts = [
                opt.ca !== undefined ? `CA${Math.round(opt.ca)}` : '',
                opt.staminaPct !== undefined ? `体${opt.staminaPct}%` : '',
                opt.injured ? '伤' : '',
                opt.unregistered ? '未注册' : '',
              ].filter(Boolean).join('·')
              const tip = opt.unregistered
                ? `${opt.name} 当前未注册联赛名单（FFP 生效联赛中不会上场，杯赛或补录后可用）`
                : `${active ? '已允许参与' : '点击允许参与'}低体能自动轮换（可顶替疲劳首发，也可顶替疲劳替补进替补席供赛中换人）`
              return `<button type="button" class="pm-reserve-chip ${active ? 'active' : ''}${opt.unregistered ? ' is-unreg' : ''}" data-action="auto-sub-pm-reserve-toggle" data-as-scope="lineup" data-player="${esc(opt.playerId)}" data-all-ids="${esc(allReserveIdsAttr)}" aria-pressed="${active}" title="${esc(tip)}" ${dis}><span class="pm-reserve-pos">${esc(posText)}</span><span class="pm-reserve-name">${esc(opt.name)}</span>${metaParts ? `<small class="pm-reserve-meta">${esc(metaParts)}</small>` : ''}</button>`
            }).join('')}</div>
          </div>`
          : ''

        return `<div class="pre-match-panel">
          <div class="auto-sub-rules">
            <label class="field-inline" for="auto-sub-pre-match-stamina"><span>赛前轮换：体能低于</span><select id="auto-sub-pre-match-stamina" class="compact" data-as-scope="lineup" data-as-field="preMatchStaminaBelow" ${dis}><option value="" ${plan.preMatchStaminaBelow == null ? 'selected' : ''}>关闭</option>${Array.from({ length: 99 }, (_, i) => i + 1).map((value) => `<option value="${value}" ${plan.preMatchStaminaBelow === value ? 'selected' : ''}>${value}%</option>`).join('')}</select></label>
            <label class="field-inline"><span>选人范围</span><select class="compact" aria-label="赛前轮换可选人池" data-as-scope="lineup" data-as-field="preMatchPool" ${dis}>
              <option value="bench" ${poolMode === 'bench' ? 'selected' : ''}>仅替补席</option>
              <option value="selected" ${poolMode === 'selected' ? 'selected' : ''}>替补席 + 指定未入选</option>
              <option value="squad" ${poolMode === 'squad' ? 'selected' : ''}>全队合资格名单</option>
            </select></label>
            <label class="field-inline"><span>兜底策略</span><select class="compact" aria-label="赛前轮换兜底挑人策略" data-as-scope="lineup" data-as-field="preMatchPreferBy" ${dis}>${PREFER_MODES.map(
              (mode) => `<option value="${mode}" ${(plan.preMatchPreferBy ?? 'proficiency') === mode ? 'selected' : ''}>${AUTO_SUB_PREFER_LABELS[mode]}</option>`,
            ).join('')}</select></label>
            <label class="field-inline check-field" for="auto-sub-pre-match-injured"><input type="checkbox" id="auto-sub-pre-match-injured" data-as-scope="lineup" data-as-field="preMatchReplaceInjured" ${plan.preMatchReplaceInjured ? 'checked' : ''} ${dis}><span>伤病首发自动顶替</span></label>
          </div>
          ${reserveSection}
          ${starters.length ? `<div class="pm-slots-bar">
            <button type="button" class="btn small ghost" data-action="auto-sub-pm-toggle" data-as-scope="lineup" aria-expanded="${pmExpanded}">
              ${pmExpanded ? '收起' : '展开'}按位置精细设置（体力阈值 · 抢人优先级 · 替补顺位）${pmRules.length ? ` · 已配 ${pmRules.length}/${starters.length}` : ''}
            </button>
            <div class="btn-row compact">
              <button type="button" class="btn small ghost" data-action="auto-sub-pm-preset" data-as-scope="lineup" data-formation="${esc(formationId)}" data-preset="overnight" title="开启全队选人池与伤病自动顶替，门将锁定、中卫 68%、中前场 78%" ${dis}>一键通宵托管</button>
              <button type="button" class="btn small ghost" data-action="auto-sub-pm-preset" data-as-scope="lineup" data-formation="${esc(formationId)}" data-preset="front78" title="中前场边锋/中场/前锋体能低于 78% 自动轮换，门将锁定不换" ${dis}>中前场 78%</button>
              ${pmRules.length ? `<button type="button" class="btn small ghost" data-action="auto-sub-pm-preset" data-as-scope="lineup" data-formation="${esc(formationId)}" data-preset="reset" ${dis}>重置位置</button>` : ''}
            </div>
          </div>
          ${pmExpanded ? `<div class="pm-slot-list">${slotRows}</div>` : ''}` : ''}
        </div>`
      })()
    : ''

  const posChips = POSITIONS.map((pos) => {
    const active = activePositions.has(pos)
    return `<button type="button" class="pos-chip ${active ? 'active' : ''}" data-action="auto-sub-pos-toggle" data-as-scope="${scope}" data-pos="${pos}" aria-pressed="${active}" ${dis}>${esc(positionLabel(pos))} <small>${pos}</small></button>`
  }).join('')

  const condRows = condRules
    .map((rule, index) => {
      const selectedTarget = encodeConditionTarget(rule)
      const targetOptions = [
        `<option value="any:" ${selectedTarget === 'any:' ? 'selected' : ''}>任意场上球员</option>`,
        `<optgroup label="按指定位置">${TARGET_POS_ORDER.map((pos) => {
          const v = `position:${pos}`
          return `<option value="${v}" ${selectedTarget === v ? 'selected' : ''}>位置 · ${esc(positionLabel(pos))} (${pos})</option>`
        }).join('')}</optgroup>`,
        slots.length
          ? `<optgroup label="按阵型槽位">${slots
              .map((slot) => {
                const v = `slot:${slot.id}`
                return `<option value="${v}" ${selectedTarget === v ? 'selected' : ''}>槽位 · ${esc(slot.label)}</option>`
              })
              .join('')}</optgroup>`
          : '',
        starters.length
          ? `<optgroup label="按指定球员">${starters
              .map((s) => {
                const v = `player:${s.playerId}`
                const extra = s.staminaPct !== undefined ? ` · 体力${s.staminaPct}%` : ''
                return `<option value="${v}" ${selectedTarget === v ? 'selected' : ''}>球员 · ${esc(s.name)} (${esc(positionLabel(s.position))}${extra})</option>`
              })
              .join('')}</optgroup>`
          : '',
      ].join('')

      return `<div class="auto-sub-cond-row" data-key="cond-${index}">
        <select aria-label="条件换人目标" data-as-scope="${scope}" data-as-cond-target="${index}" ${dis}>${targetOptions}</select>
        <label class="cond-inline"><span>体力&lt;</span><select aria-label="条件换人体力阈值" data-as-scope="${scope}" data-as-cond-stamina="${index}" ${dis}>${Array.from({ length: 99 }, (_, i) => i + 1)
          .map((v) => `<option value="${v}" ${rule.staminaBelow === v ? 'selected' : ''}>${v}%</option>`)
          .join('')}</select></label>
        <select aria-label="条件换人最早分钟" data-as-scope="${scope}" data-as-cond-minute="${index}" ${dis}>${minuteSelectOptions(rule.minMinute)}</select>
        <select aria-label="条件换人比分状态" data-as-scope="${scope}" data-as-cond-score="${index}" ${dis}>${SCORE_STATES.map(
          (st) => `<option value="${st}" ${(rule.scoreState ?? 'any') === st ? 'selected' : ''}>${AUTO_SUB_SCORE_LABELS[st]}</option>`,
        ).join('')}</select>
        <span class="auto-sub-arrow">${icon('swap', 13)}</span>
        <select aria-label="条件换上替补" data-as-scope="${scope}" data-as-cond-in="${index}" ${dis}>
          <option value="" ${!rule.inId ? 'selected' : ''}>自动匹配同位置替补</option>
          ${bench
            .map((b) => {
              const info = [positionLabel(b.position), b.staminaPct !== undefined ? `体力${b.staminaPct}%` : ''].filter(Boolean).join(' · ')
              return `<option value="${esc(b.playerId)}" ${rule.inId === b.playerId ? 'selected' : ''}>${esc(b.name)}${info ? ` · ${esc(info)}` : ''}</option>`
            })
            .join('')}
        </select>
        <button type="button" class="btn small ghost" data-action="auto-sub-cond-remove" data-as-scope="${scope}" data-index="${index}" aria-label="删除条件规则" ${dis}>${icon('close', 13)}</button>
      </div>`
    })
    .join('')

  const timedRows = plan.timed
    .map((rule, index) => {
      const legacyTimeAttr = scope === 'lineup' ? `data-auto-sub-time="${index}"` : ''
      const legacyOutAttr = scope === 'lineup' ? `data-auto-sub-out="${index}"` : ''
      const legacyInAttr = scope === 'lineup' ? `data-auto-sub-in="${index}"` : ''
      return `<div class="auto-sub-row" data-key="timed-${index}">
        <label>分钟 <input aria-label="定时换人时间（分钟）" type="number" min="0.1" max="89.9" step="0.1" ${legacyTimeAttr} data-as-scope="${scope}" data-as-timed-time="${index}" value="${Math.round((autoSubDisplaySeconds(rule) / 60) * 10) / 10}" ${dis}></label>
        <select aria-label="定时换下球员" ${legacyOutAttr} data-as-scope="${scope}" data-as-timed-out="${index}" ${dis}>
          <option value="">— ${scope === 'match' ? '换下场上球员' : '换下首发'} —</option>
          ${starters
            .map((s) => {
              const detail = [s.slotLabel || positionLabel(s.position), s.staminaPct !== undefined ? `体力${s.staminaPct}%` : ''].filter(Boolean).join(' · ')
              return `<option value="${esc(s.playerId)}" ${rule.outId === s.playerId ? 'selected' : ''}>${esc(s.name)}${detail ? ` · ${esc(detail)}` : ''}</option>`
            })
            .join('')}
        </select>
        <span class="auto-sub-arrow">${icon('swap', 14)}</span>
        <select aria-label="定时换上球员" ${legacyInAttr} data-as-scope="${scope}" data-as-timed-in="${index}" ${dis}>
          <option value="">— 换上替补 —</option>
          ${bench
            .map((b) => {
              const detail = [positionLabel(b.position), b.staminaPct !== undefined ? `体力${b.staminaPct}%` : ''].filter(Boolean).join(' · ')
              return `<option value="${esc(b.playerId)}" ${rule.inId === b.playerId ? 'selected' : ''}>${esc(b.name)}${detail ? ` · ${esc(detail)}` : ''}</option>`
            })
            .join('')}
        </select>
        <button type="button" class="btn small ghost" data-action="auto-sub-remove" data-as-scope="${scope}" data-index="${index}" aria-label="删除这条规则" ${dis}>${icon('close', 13)}</button>
      </div>`
    })
    .join('')

  return `<div class="auto-sub-editor" data-as-root="${scope}">
    ${preMatchSection}
    <div class="auto-sub-rules">
      <label class="field-inline" for="${staminaId}"><span>全局体力低于</span><select id="${staminaId}" class="compact" data-as-scope="${scope}" data-as-field="staminaBelow" ${dis}><option value="">关闭</option>${Array.from({ length: 99 }, (_, i) => i + 1)
        .map((value) => `<option value="${value}" ${plan.staminaBelow === value ? 'selected' : ''}>${value}%</option>`)
        .join('')}</select></label>
      <label class="field-inline"><span>最早触发</span><select class="compact" aria-label="全局体力最早触发分钟" data-as-scope="${scope}" data-as-field="staminaMinMinute" ${dis}>${minuteSelectOptions(plan.staminaMinMinute)}</select></label>
      <label class="field-inline"><span>替补挑选</span><select class="compact" aria-label="自动换人替补挑选策略" title="优先挑选目标位置熟练度 ≥ 70 的替补；右侧可切换是否严格限制熟练度 ≥ 70" data-as-scope="${scope}" data-as-field="preferBy" ${dis}>${PREFER_MODES.map(
        (mode) => `<option value="${mode}" ${(plan.preferBy ?? 'proficiency') === mode ? 'selected' : ''}>${AUTO_SUB_PREFER_LABELS[mode]}</option>`,
      ).join('')}</select></label>
      <label class="field-inline check-field" for="${scope}-strict-prof" title="开启（默认）：体力自动换人仅派上目标位置熟练度 ≥ 70 的替补，无人达标时不跨线乱换（如不把后卫换去踢前锋）；关闭：无人达标时允许其他位置替补客串。受伤强制换人不受此限制。"><input type="checkbox" id="${scope}-strict-prof" data-as-scope="${scope}" data-as-field="strictProficiency" ${plan.strictProficiency !== false ? 'checked' : ''} ${dis}><span>严格位置熟练(≥70)</span></label>
      <label class="field-inline check-field" for="${injuryId}"><input type="checkbox" id="${injuryId}" data-as-scope="${scope}" data-as-field="onInjury" ${plan.onInjury ? 'checked' : ''} ${dis}><span>受伤自动换人</span></label>
    </div>
    <div class="auto-sub-pos-bar">
      <span class="pos-bar-label">体力换人位置：</span>
      <div class="pos-chip-group" role="group" aria-label="全局体力换人生效位置">${posChips}</div>
      <div class="pos-quick">
        <button type="button" class="btn small ghost" data-action="auto-sub-pos-preset" data-as-scope="${scope}" data-preset="all" ${dis}>全位置</button>
        <button type="button" class="btn small ghost" data-action="auto-sub-pos-preset" data-as-scope="${scope}" data-preset="front" ${dis}>仅中前场</button>
      </div>
    </div>
    <div class="auto-sub-section-bar">
      <span class="muted small">精细规则：按「受伤 → 定时 → 条件规则 → 全局体力」优先级依次检查（共用 ${MAX_SUBS} 次换人名额；已设专属条件规则的球员/槽位/位置不再被全局体力规则提前截胡）</span>
      <div class="btn-row compact">
        <button type="button" class="btn small" data-action="auto-sub-cond-add" data-as-scope="${scope}" ${disabled || condRules.length >= MAX_SUBS ? 'disabled' : ''}>${icon('plus', 13)}条件换人</button>
        <button type="button" class="btn small" data-action="auto-sub-add" data-as-scope="${scope}" ${disabled || plan.timed.length >= MAX_SUBS ? 'disabled' : ''}>${icon('plus', 13)}定时换人</button>
      </div>
    </div>
    ${condRows ? `<div class="auto-sub-cond-list">${condRows}</div>` : ''}
    ${timedRows ? `<div class="auto-sub-timed-list">${timedRows}</div>` : ''}
  </div>`
}

/** 处理自动换人编辑器的点击动作；若命中返回对应的 scope，否则返回 null。 */
export function applyAutoSubAction(
  action: string,
  actionEl: HTMLElement,
  getDraft: (scope: AutoSubScope) => AutoSubPlan | null,
): AutoSubScope | null {
  const scope = (actionEl.dataset.asScope === 'match' ? 'match' : 'lineup') as AutoSubScope
  switch (action) {
    case 'auto-sub-delegation-off': {
      const plan = getDraft(scope)
      if (!plan) return null
      if (plan.delegation) plan.delegation.enabled = false
      return scope
    }
    case 'auto-sub-add': {
      const plan = getDraft(scope)
      if (!plan || plan.timed.length >= MAX_SUBS) return null
      plan.timed.push({ atMinute: 60, outId: '', inId: '' })
      return scope
    }
    case 'auto-sub-remove': {
      const plan = getDraft(scope)
      if (!plan) return null
      plan.timed.splice(Number(actionEl.dataset.index), 1)
      return scope
    }
    case 'auto-sub-cond-add': {
      const plan = getDraft(scope)
      if (!plan) return null
      const list = (plan.conditionRules ??= [])
      if (list.length >= MAX_SUBS) return null
      list.push({ targetKind: 'position', targetValue: 'ST', staminaBelow: 65, minMinute: 60, scoreState: 'any' })
      return scope
    }
    case 'auto-sub-cond-remove': {
      const plan = getDraft(scope)
      if (!plan?.conditionRules) return null
      plan.conditionRules.splice(Number(actionEl.dataset.index), 1)
      if (plan.conditionRules.length === 0) delete plan.conditionRules
      return scope
    }
    case 'auto-sub-pos-toggle': {
      const plan = getDraft(scope)
      const pos = actionEl.dataset.pos as Position | undefined
      if (!plan || !pos || !(POSITIONS as readonly string[]).includes(pos)) return null
      const set = new Set<Position>(plan.staminaPositions ?? POSITIONS)
      if (set.has(pos)) set.delete(pos)
      else set.add(pos)
      if (set.size === POSITIONS.length) delete plan.staminaPositions
      else plan.staminaPositions = POSITIONS.filter((p) => set.has(p))
      return scope
    }
    case 'auto-sub-pos-preset': {
      const plan = getDraft(scope)
      if (!plan) return null
      const preset = actionEl.dataset.preset
      if (preset === 'all') delete plan.staminaPositions
      else if (preset === 'front') plan.staminaPositions = ['W', 'CM', 'ST']
      return scope
    }
    case 'auto-sub-pm-toggle': {
      if (scope !== 'lineup') return null
      const plan = getDraft(scope)
      const currentlyOpen = preMatchSlotsExpanded ?? Boolean(plan?.preMatchSlotRules?.length)
      preMatchSlotsExpanded = !currentlyOpen
      return scope
    }
    case 'auto-sub-pm-reserve-toggle': {
      if (scope !== 'lineup' || (actionEl as HTMLButtonElement).disabled) return null
      const plan = getDraft(scope)
      const playerId = actionEl.dataset.player ?? ''
      if (!plan || !playerId) return null
      const allIds = (actionEl.dataset.allIds ?? '').split(',').filter(Boolean)
      if (plan.preMatchPool === 'squad') {
        const next = allIds.filter((id) => id !== playerId)
        if (next.length > 0) {
          plan.preMatchPool = 'selected'
          plan.preMatchReserveIds = next
        } else {
          delete plan.preMatchReserveIds
          delete plan.preMatchPool
        }
        return scope
      }
      const currentIds = plan.preMatchPool === 'selected' ? (plan.preMatchReserveIds ?? []) : []
      const allowedSet = allIds.length > 0 ? new Set(allIds) : null
      const nextSet = new Set(allowedSet ? currentIds.filter((id) => allowedSet.has(id)) : currentIds)
      if (nextSet.has(playerId)) nextSet.delete(playerId)
      else nextSet.add(playerId)
      const next = [...nextSet]
      if (next.length > 0) {
        plan.preMatchPool = 'selected'
        plan.preMatchReserveIds = next
      } else {
        delete plan.preMatchReserveIds
        delete plan.preMatchPool
      }
      return scope
    }
    case 'auto-sub-pm-reserve-preset': {
      if (scope !== 'lineup' || (actionEl as HTMLButtonElement).disabled) return null
      const plan = getDraft(scope)
      if (!plan) return null
      const preset = actionEl.dataset.preset
      if (preset === 'none') {
        delete plan.preMatchReserveIds
        delete plan.preMatchPool
        return scope
      }
      if (preset === 'all') {
        const allIds = [...new Set((actionEl.dataset.ids ?? '').split(',').filter(Boolean))]
        if (allIds.length > 0) {
          plan.preMatchPool = 'selected'
          plan.preMatchReserveIds = allIds
        } else {
          delete plan.preMatchReserveIds
          delete plan.preMatchPool
        }
        return scope
      }
      return null
    }
    case 'auto-sub-pm-preset': {
      if (scope !== 'lineup') return null
      const plan = getDraft(scope)
      if (!plan) return null
      const preset = actionEl.dataset.preset
      const formationId = actionEl.dataset.formation as FormationId | undefined
      const fSlots = formationId ? (FORMATIONS[formationId]?.slots ?? []) : []
      if (preset === 'reset') {
        delete plan.preMatchSlotRules
        return scope
      }
      if (preset === 'front78' || preset === 'overnight') {
        if (preset === 'overnight') {
          if (!(plan.preMatchPool === 'selected' && (plan.preMatchReserveIds?.length ?? 0) > 0)) {
            plan.preMatchPool = 'squad'
          }
          plan.preMatchReplaceInjured = true
          if (plan.preMatchStaminaBelow == null) plan.preMatchStaminaBelow = 68
        }
        for (const slot of fSlots) {
          if (slot.position === 'GK') {
            upsertPreMatchSlotRule(plan, slot.id, (r) => { r.staminaBelow = null })
          } else if (slot.position === 'ST' || slot.position === 'W' || slot.position === 'CM') {
            upsertPreMatchSlotRule(plan, slot.id, (r) => {
              r.staminaBelow = 78
              if (preset === 'overnight' && slot.position === 'ST') r.priority = 1
              else if (preset === 'overnight' && slot.position === 'W') r.priority = 2
            })
          } else if (preset === 'overnight' && slot.position === 'CB') {
            upsertPreMatchSlotRule(plan, slot.id, (r) => { r.staminaBelow = 68 })
          }
        }
        preMatchSlotsExpanded = true
        return scope
      }
      return null
    }
    default:
      return null
  }
}

/** 处理自动换人编辑器的表单变更；若命中返回对应的 scope，否则返回 null。 */
export function applyAutoSubFieldChange(
  target: HTMLSelectElement | HTMLInputElement,
  getDraft: (scope: AutoSubScope) => AutoSubPlan | null,
): AutoSubScope | null {
  const rawScope = target.dataset.asScope
  const isLegacyLineup =
    !rawScope
    && (target.id === 'auto-sub-stamina'
      || target.id === 'auto-sub-injury'
      || target.dataset.autoSubTime !== undefined
      || target.dataset.autoSubOut !== undefined
      || target.dataset.autoSubIn !== undefined)
  if (!rawScope && !isLegacyLineup) return null
  const scope: AutoSubScope = rawScope === 'match' ? 'match' : 'lineup'
  const field = target.dataset.asField
  const isPreMatchTarget =
    field === 'preMatchStaminaBelow'
    || field === 'preMatchPool'
    || field === 'preMatchPreferBy'
    || field === 'preMatchReplaceInjured'
    || target.dataset.asPmPrio !== undefined
    || target.dataset.asPmStamina !== undefined
    || target.dataset.asPmCand !== undefined
    || target.dataset.asPmFallback !== undefined
  if (isPreMatchTarget && (rawScope !== 'lineup' || target.disabled)) return null
  const plan = getDraft(scope)
  if (!plan) return null

  if (field === 'delegationEnabled') {
    const enabled = (target as HTMLInputElement).checked
    const prev = plan.delegation
    plan.delegation = {
      enabled,
      mode: prev?.mode ?? 'half',
      remainingMatches: prev ? prev.remainingMatches : null,
    }
    return scope
  }
  if (field === 'delegationMode') {
    const val = target.value as AutoSubDelegationMode
    if (val !== 'half' && val !== 'main' && val !== 'stamina') return null
    const prev = plan.delegation
    plan.delegation = {
      enabled: prev?.enabled ?? true,
      mode: val,
      remainingMatches: prev ? prev.remainingMatches : null,
    }
    return scope
  }
  if (field === 'delegationScope') {
    const prev = plan.delegation
    const isCount = target.value === 'count'
    plan.delegation = {
      enabled: prev?.enabled ?? true,
      mode: prev?.mode ?? 'half',
      remainingMatches: isCount ? (prev?.remainingMatches ?? 3) : null,
    }
    return scope
  }
  if (field === 'delegationCount') {
    const raw = Math.round(Number(target.value))
    const clamped = Number.isFinite(raw) ? Math.max(1, Math.min(MAX_DELEGATION_MATCHES, raw)) : 3
    const prev = plan.delegation
    plan.delegation = {
      enabled: prev?.enabled ?? true,
      mode: prev?.mode ?? 'half',
      remainingMatches: clamped,
    }
    return scope
  }

  if (field === 'preMatchStaminaBelow') {
    if (target.value === '') plan.preMatchStaminaBelow = null
    else {
      const value = Number(target.value)
      if (!Number.isInteger(value) || value < 1 || value > 99) return null
      plan.preMatchStaminaBelow = value
    }
    return scope
  }
  if (field === 'preMatchPool') {
    const val = target.value as PreMatchRotationPool
    if (val === 'squad' || val === 'selected') {
      plan.preMatchPool = val
    } else {
      delete plan.preMatchPool
      delete plan.preMatchReserveIds
    }
    return scope
  }
  if (field === 'preMatchPreferBy') {
    const val = target.value as AutoSubPreferBy
    if (!val || val === 'proficiency') delete plan.preMatchPreferBy
    else plan.preMatchPreferBy = val
    return scope
  }
  if (field === 'preMatchReplaceInjured') {
    if ((target as HTMLInputElement).checked) plan.preMatchReplaceInjured = true
    else delete plan.preMatchReplaceInjured
    return scope
  }

  if (target.dataset.asPmPrio !== undefined) {
    const slotId = target.dataset.asPmPrio
    const prio = Number(target.value)
    if (!Number.isInteger(prio) || prio < 1 || prio > 5) return null
    upsertPreMatchSlotRule(plan, slotId, (r) => { r.priority = prio })
    return scope
  }
  if (target.dataset.asPmStamina !== undefined) {
    const slotId = target.dataset.asPmStamina
    if (target.value === 'inherit') {
      upsertPreMatchSlotRule(plan, slotId, (r) => { delete r.staminaBelow })
      return scope
    }
    if (target.value === 'lock') {
      upsertPreMatchSlotRule(plan, slotId, (r) => { r.staminaBelow = null })
      return scope
    }
    const val = Number(target.value)
    if (!Number.isInteger(val) || val < 1 || val > 99) return null
    upsertPreMatchSlotRule(plan, slotId, (r) => { r.staminaBelow = val })
    return scope
  }
  if (target.dataset.asPmCand !== undefined) {
    const slotId = target.dataset.asPmCand
    const candIndex = Number(target.dataset.candIndex)
    if (!Number.isInteger(candIndex) || candIndex < 0 || candIndex >= PRE_MATCH_MAX_CANDIDATES) return null
    upsertPreMatchSlotRule(plan, slotId, (r) => {
      const next = [...(r.candidateIds ?? [])]
      while (next.length <= candIndex) next.push('')
      next[candIndex] = target.value
      r.candidateIds = next.filter(Boolean)
    })
    // 玩家在单位置顺位主动选中某名未入选大名单球员时，自动将其纳入轮换白名单，确保所选即生效。
    const selectedOpt = (target as HTMLSelectElement).selectedOptions?.[0]
    if (target.value && selectedOpt?.dataset?.reserve === '1' && plan.preMatchPool !== 'squad') {
      const merged = [...new Set([...(plan.preMatchReserveIds ?? []), target.value])]
      plan.preMatchPool = 'selected'
      plan.preMatchReserveIds = merged
    }
    return scope
  }
  if (target.dataset.asPmFallback !== undefined) {
    const slotId = target.dataset.asPmFallback
    upsertPreMatchSlotRule(plan, slotId, (r) => {
      r.allowFallback = (target as HTMLInputElement).checked
    })
    return scope
  }
  if (field === 'staminaBelow' || target.id === 'auto-sub-stamina') {
    plan.staminaBelow = target.value ? Number(target.value) : null
    return scope
  }
  if (field === 'onInjury' || target.id === 'auto-sub-injury') {
    plan.onInjury = (target as HTMLInputElement).checked
    return scope
  }
  if (field === 'staminaMinMinute') {
    const val = Number(target.value)
    if (!val || val <= 0) delete plan.staminaMinMinute
    else plan.staminaMinMinute = val
    return scope
  }
  if (field === 'preferBy') {
    const val = target.value as AutoSubPreferBy
    if (!val || val === 'proficiency') delete plan.preferBy
    else plan.preferBy = val
    return scope
  }
  if (field === 'strictProficiency') {
    if ((target as HTMLInputElement).checked) delete plan.strictProficiency
    else plan.strictProficiency = false
    return scope
  }

  const tTime = target.dataset.asTimedTime ?? target.dataset.autoSubTime
  const tOut = target.dataset.asTimedOut ?? target.dataset.autoSubOut
  const tIn = target.dataset.asTimedIn ?? target.dataset.autoSubIn
  if (tTime !== undefined || tOut !== undefined || tIn !== undefined) {
    const index = Number(tTime ?? tOut ?? tIn)
    const rule = plan.timed[index]
    if (rule) {
      if (tTime !== undefined) {
        rule.atMinute = Math.round(Number(target.value) * 10) / 10
        delete rule.atSeconds
      }
      if (tOut !== undefined) rule.outId = target.value
      if (tIn !== undefined) rule.inId = target.value
    }
    return scope
  }

  const cTarget = target.dataset.asCondTarget
  const cStamina = target.dataset.asCondStamina
  const cMin = target.dataset.asCondMinute
  const cScore = target.dataset.asCondScore
  const cIn = target.dataset.asCondIn
  if (cTarget !== undefined || cStamina !== undefined || cMin !== undefined || cScore !== undefined || cIn !== undefined) {
    const index = Number(cTarget ?? cStamina ?? cMin ?? cScore ?? cIn)
    const rule = plan.conditionRules?.[index]
    if (rule) {
      if (cTarget !== undefined) {
        const decoded = decodeConditionTarget(target.value)
        rule.targetKind = decoded.targetKind
        if (decoded.targetValue) rule.targetValue = decoded.targetValue
        else delete rule.targetValue
      }
      if (cStamina !== undefined) {
        rule.staminaBelow = Math.max(1, Math.min(99, Math.round(Number(target.value) || 65)))
      }
      if (cMin !== undefined) {
        const v = Number(target.value)
        if (!v || v <= 0) delete rule.minMinute
        else rule.minMinute = v
      }
      if (cScore !== undefined) {
        const v = target.value as AutoSubScoreState
        if (!v || v === 'any') delete rule.scoreState
        else rule.scoreState = v
      }
      if (cIn !== undefined) {
        if (!target.value) delete rule.inId
        else rule.inId = target.value
      }
    }
    return scope
  }

  return null
}
