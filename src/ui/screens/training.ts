import type { DetailedPosition, LegendBook, Player, Position, SkillId, SkillTier, TrainingLogEntry, TrainingSession } from '../../game/types.ts'
import { DETAILED_POSITIONS, DETAILED_POSITION_LABELS, POSITION_LINES, POSITION_LINE_LABELS, POSITIONS_BY_LINE, detailedPositionValue, isDetailedPosition } from '../../game/detailed-positions.ts'
import { eventById, ROUTE_EFFECT_DESC, ROUTE_LABELS } from '../../game/data/events.ts'
import { SKILLS, basicSkillsFor, canLearnSkill, skillCategory } from '../../game/data/skills.ts'
import { autoPresetLabel, autoTrainingConfig, autoTrainingPresetsFor, autoTrainingRunnable, maxTrainingBooks, previewTraining, resolveAutoPresetId, trainingBookLoadout, trainingSeasonIndex } from '../../game/actions.ts'
import { displayCA, initialDisplayCA, mainAttrsFor } from '../../game/rating.ts'
import { caCeilingOf } from '../../game/ca.ts'
import { clubCeilingBonus, effectiveClubCeilings, effectiveTrainingCeilings } from '../../game/cup-rewards.ts'
import { hiddenPotentialSummary } from '../../game/hidden-ceilings.ts'
import { legendCoachCeilingBonus, legendCoachClubId } from '../../game/legend-coaches.ts'
import { legendCoachPanel } from '../legend-coach.ts'
import { branchProbability, eventChance, eventGrowthScale, failureChance, planTraining, REST_PARTNER_RECOVERY, trainingActionsForSeason, trainingActionsTotal, trainingDaysForSeason, trainingMaxBooks, trainingQualityChances, TRAINING_ACTION_INFO, TRAINING_ENERGY_COST, TRAINING_POINT_TIERS, weekOfAction, type TrainingRequest } from '../../game/training.ts'
import { isOverseasCampAction, OVERSEAS_CAMP_MIN_ACTIONS, OVERSEAS_CAMP_MULTIPLIER, partnerAssignment, trainingDate, trainingOptions, type TrainingActivityId } from '../../game/training-calendar.ts'
import { baseBuild, playerCards, untrainedPlayer } from '../../game/cards.ts'
import { skillEffectText } from '../../game/data/skill-effects.ts'
import { getSkillTier } from '../../game/inheritance.ts'
import { bookKey, bookLearnChance, bookName, bookRequirementText, canChooseTrainingBook, eventForSession, legendStarTriggersUsed, trainingSkillChance } from '../../game/legend-learning.ts'
import { isPassiveTrainingBook, LEGEND_STAR_MAX_TRIGGERS } from '../../game/data/legend-cup-skill.ts'
import { keyAttrsOf } from '../../game/data/key-attrs.ts'
import { activityColor, assetUrl, attrBreakthroughBadge, attrColor, attributeRadar, attrHeat, bookArt, bookTitle, cardName, icon, mainAttrs, meter, pageHead, panel, playerPortrait, playerPositionBadge, playerPositionLabel, posBadge, skillGroups, tag, tile, traitLabel } from '../components.ts'
import { attrLabel, attrValue, caDelta, displayEventHint, esc, gainHtml, gainText, pct, playerCA, positionLabel, skillName, trainingLogText } from '../format.ts'
import { fmRich } from '../fm-text.ts'
import { renderTalentTrainingSnapshotNotice } from '../talent-view.ts'
import { game, ui } from '../state.ts'
import { currentEnergy } from '../../game/energy.ts'
import { serverNow } from '../../online.ts'
import { filterTrainingBookIds } from '../training-books.ts'
import { upgradeTrainingBookKeys } from '../../game/legend-books.ts'
import { MAX_TRAINING_BOOK_PRESETS, resolveTrainingBookPreset, TRAINING_BOOK_PRESET_NAME_LIMIT, trainingBookPresets } from '../../game/training-book-presets.ts'
import { isYouthTrainee } from '../../game/youth.ts'
import { youthBadge } from '../components.ts'
import {
  affordableNewRoundsForPlayer,
  BATCH_RECYCLE_PRESETS,
  BATCH_ROUND_OPTIONS,
  batchConfigFor,
  batchGlobalTargets,
  batchRunTotals,
  eligibleBatchPlayers,
  estimateBatchPlan,
  hasUnfinishedTrainingSession,
  type BatchEntryStatus,
  type BatchListFilter,
  type BatchQueueEntry,
} from '../../game/batch-training.ts'

const DAY_LABELS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日']

export function eligibleTrainingTeammates(session: TrainingSession): Player[] {
  return game.roster.filter((player) => {
    const other = game.training[player.id]
    return player.id !== session.playerId && !!other && !other.completed && !game.candidates[player.id] && !other.pendingEventId && other.action === session.action && other.scheduleVersion === session.scheduleVersion && (session.scheduleVersion !== 1 || other.scheduleSeed === session.scheduleSeed) && other.action < trainingActionsTotal(other)
  })
}

const TIER_ORDER: Record<'silver' | 'gold' | 'rainbow', number> = { silver: 0, gold: 1, rainbow: 2 }

export function buildTrainingRequest(): TrainingRequest {
  const session = ui.trainingPlayerId ? game.training[ui.trainingPlayerId] : undefined
  const eligible = session ? new Set(eligibleTrainingTeammates(session).map((player) => player.id)) : new Set<string>()
  ui.trainingTeammateIds = ui.trainingTeammateIds.filter((id) => eligible.has(id))
  const teammateIds = ui.trainingTeammateIds
  if (session?.scheduleVersion === 1) {
    const options = trainingOptions(session)
    const activity = options.find((option) => option.id === ui.trainingActivity) ?? options[0]
    if (activity) {
      ui.trainingActivity = activity.id as TrainingActivityId
      return {
        kind: 'activity',
        activityId: ui.trainingActivity,
        ...(activity.group ? { teammateIds } : {}),
        ...(activity.parameters === 'position' ? { position: ui.trainingPosition, detailed: true } : {}),
      }
    }
  }
  if (ui.trainingKind === 'drill') return { kind: 'drill', attr: ui.trainingAttr, teammateIds }
  if (ui.trainingKind === 'combo') return { kind: 'combo', focus: ui.trainingCombo, teammateIds }
  if (ui.trainingKind === 'match') return { kind: 'match', teammateIds }
  if (ui.trainingKind === 'position') return { kind: 'position', position: ui.trainingPosition, detailed: true }
  if (ui.trainingKind === 'rest') return { kind: 'rest' }
  if (ui.trainingKind === 'protection') return { kind: 'protection', focus: ui.trainingProtection }
  return { kind: 'mentor' }
}

function playerSelect(): string {
  return `<div class="training-head-actions">
    ${ui.trainingPlayerId ? `<button type="button" class="btn ghost small" data-action="training-back-batch">${icon('left', 14)}返回批量培养</button>` : ''}
    <label class="field-inline training-select"><span>单人培养</span>
      <select id="training-player-select">
        <option value="">— 批量培养总览 —</option>
        ${game.roster.map((player) => `<option value="${esc(player.id)}" ${ui.trainingPlayerId === player.id ? 'selected' : ''}>${esc(player.name)} · ${playerPositionLabel(player)} · CA ${playerCA(player).toFixed(1)}</option>`).join('')}
      </select>
    </label>
  </div>`
}

function sessionStrip(): string {
  const sessions = Object.values(game.training)
  if (sessions.length === 0) return ''
  return `<div class="session-strip">${sessions.map((session) => {
    const player = game.roster.find((item) => item.id === session.playerId)
    if (!player) return ''
    const total = trainingActionsTotal(session)
    return `<button class="session-chip ${ui.trainingPlayerId === player.id ? 'active' : ''} ${session.pendingEventId ? 'attention' : ''}" data-action="open-training" data-player="${esc(player.id)}">
      <b>${esc(player.name)}</b><small>${session.action}/${total}${session.pendingEventId ? ' · 待处理事件' : session.completed ? ' · 已完成 ✓' : ''}</small>
      <span class="progress-mini"><i style="width:${((session.action / total) * 100).toFixed(1)}%"></i></span>
    </button>`
  }).join('')}</div>`
}

function batchEntryStatusTag(status: BatchEntryStatus): string {
  switch (status) {
    case 'running': return tag('培养中', 'info')
    case 'done': return tag('已养好', 'good')
    case 'skipped': return tag('已跳过', 'gold')
    case 'stopped': return tag('已停止', '')
    default: return '<span class="muted small">排队中</span>'
  }
}

function matchesBatchFilter(entry: BatchQueueEntry, filter: BatchListFilter): boolean {
  if (filter === 'all') return true
  if (filter === 'running') return entry.status === 'running'
  if (filter === 'done') return entry.status === 'done' || entry.status === 'skipped' || entry.status === 'stopped'
  return entry.status === 'pending'
}

/** 串行批量培养进度条：默认收起为小进度条，可随时暂停/继续或展开查看全部球员状态。 */
export function renderBatchProgressBar(options: { compactShell?: boolean } = {}): string {
  const run = ui.batchRun
  if (!run) return ''
  if (options.compactShell && run.status === 'done') return ''
  const totals = batchRunTotals(run)
  const pctText = `${Math.round(totals.overallProgress * 100)}%`
  const statusLabel = run.status === 'running' ? '批量培养中' : run.status === 'paused' ? '已暂停' : '批量完成'
  const statusClass = run.status === 'running' ? 'is-running' : run.status === 'paused' ? 'is-paused' : 'is-done'
  const active = totals.activeEntry
  const roundLabel = active ? `<b>${esc(active.playerName)}</b> · 第 ${active.completedRounds + 1}/${active.plannedRounds === 'max' ? '最大' : active.plannedRounds} 次` : ''
  const activeSummary = run.status === 'paused'
    ? [roundLabel, run.pauseReason && esc(run.pauseReason)].filter(Boolean).join(' · ')
    : active
      ? active.currentActionTotal > 0
        ? `正在培养 ${roundLabel} · 行动 ${active.currentAction}/${active.currentActionTotal} · 约剩 ${totals.activeRemainingSec.toFixed(1)}s`
        : `准备开训 ${roundLabel}`
      : run.status === 'running' ? '等待开始下一轮' : `已完成 ${totals.donePlayers}/${totals.totalPlayers} 名球员 · 共 ${run.completedRounds} 次培养`

  const ruleText = run.recycleRule.enabled ? `CA < ${run.recycleRule.maxCa} 自动分解` : '不自动分解'
  const metaText = `已完成 ${run.completedRounds}/${totals.totalPlannedRounds} 次 · 保留 ${run.keptCount} · 分解 ${run.recycledCount}${run.recyclePointsGained > 0 ? ` (+${run.recyclePointsGained}点)` : ''}`

  const filteredEntries = run.entries.filter((entry) => matchesBatchFilter(entry, run.filter))
  const expandedHtml = run.expanded
    ? `<div class="batch-expand-body">
        <div class="batch-expand-meta">
          <div class="batch-expand-stats">
            <span>球员 <b>${totals.finishedPlayers}/${totals.totalPlayers}</b></span>
            <span>轮次 <b>${run.completedRounds}/${totals.totalPlannedRounds}</b></span>
            <span>保留 <b class="up">${run.keptCount}</b></span>
            <span>分解 <b class="warn-text">${run.recycledCount}</b>${run.recyclePointsGained > 0 ? ` <small class="up">(+${run.recyclePointsGained}点)</small>` : ''}</span>
            ${run.pointsSpentTotal > 0 ? `<span>消耗培养点 <b>${run.pointsSpentTotal}</b></span>` : ''}
            <span class="muted">${esc(ruleText)}</span>
          </div>
          <div class="seg batch-filter-seg" role="group" aria-label="筛选批量培养列表">
            <button type="button" class="${run.filter === 'all' ? 'active' : ''}" data-action="batch-filter" data-filter="all">全部 (${run.entries.length})</button>
            <button type="button" class="${run.filter === 'running' ? 'active' : ''}" data-action="batch-filter" data-filter="running">培养中 (${totals.activeEntry ? 1 : 0})</button>
            <button type="button" class="${run.filter === 'done' ? 'active' : ''}" data-action="batch-filter" data-filter="done">已养好 (${totals.finishedPlayers})</button>
            <button type="button" class="${run.filter === 'pending' ? 'active' : ''}" data-action="batch-filter" data-filter="pending">排队中 (${totals.pendingPlayers})</button>
          </div>
        </div>
        <div class="batch-queue-list">
          ${filteredEntries.length ? filteredEntries.map((entry) => {
            const isActive = entry.status === 'running'
            const roundPct = isActive ? Math.round(totals.activeRoundProgress * 100) : entry.status === 'done' ? 100 : 0
            const planLabel = entry.plannedRounds === 'max' ? '最大' : `${entry.plannedRounds}次`
            const resultsHtml = entry.results.length
              ? `<div class="batch-res-chips">${entry.results.map((r) => `<span class="batch-res-chip ${r.recycled ? 'recycled' : 'kept'}">第${r.round}次 CA ${r.ca.toFixed(0)} · ${r.recycled ? `已分解 +${r.recyclePoints}点` : '已保留'}${r.pointsSpent > 0 || entry.pointsPerRound > 0 ? ` · 用${r.pointsSpent}点` : ''}</span>`).join('')}</div>`
              : ''
            return `<div class="batch-queue-row is-${entry.status}" data-key="${esc(entry.playerId)}" data-batch-entry="${esc(entry.playerId)}">
              <div class="batch-queue-top">
                <div class="batch-queue-who">
                  ${posBadge(entry.pos)}
                  <b>${esc(entry.playerName)}</b>
                  ${isActive && run.status === 'paused' ? tag('已暂停', 'gold')
                    : isActive && !entry.currentActionTotal ? tag('准备开训', 'info')
                    : batchEntryStatusTag(entry.status)}
                  <span class="muted small">次数 ${entry.completedRounds}/${esc(planLabel)}</span>
                  ${entry.pointsPerRound > 0 ? `<span class="tag gold">${entry.pointsPerRound}点/次</span>` : ''}
                  ${entry.bookKeys.length > 0 ? `<span class="tag">${entry.bookKeys.length} 本书</span>` : ''}
                </div>
                ${entry.note ? `<span class="muted small">${esc(entry.note)}</span>` : ''}
              </div>
              ${isActive ? `<div class="batch-row-live">
                <span class="batch-mini-track"><i style="width:${roundPct}%"></i></span>
                <small class="num-text">${run.status === 'paused' ? '已暂停' : entry.currentActionTotal > 0
                  ? `第 ${entry.completedRounds + 1} 次 · 行动 ${entry.currentAction}/${entry.currentActionTotal} · 约剩 ${totals.activeRemainingSec.toFixed(1)}s`
                  : '准备开训'}</small>
              </div>` : ''}
              ${resultsHtml}
            </div>`
          }).join('') : '<p class="muted small pad">当前筛选条件下暂无球员。</p>'}
        </div>
      </div>`
    : ''

  return `<section class="batch-progress-card ${statusClass} ${options.compactShell ? 'in-shell' : ''}" role="region" aria-label="批量培养进度">
    <div class="batch-mini-bar">
      <div class="batch-mini-main">
        <div class="batch-mini-headline">
          <span class="batch-status-pill ${statusClass}"><i class="batch-dot"></i>${statusLabel}</span>
          <span class="batch-mini-current">${activeSummary}</span>
        </div>
        <div class="batch-mini-track-row">
          <div class="batch-track" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(totals.overallProgress * 100)}"><i style="width:${pctText}"></i></div>
          <span class="batch-mini-meta num-text">${pctText} · ${esc(metaText)}</span>
        </div>
      </div>
      <div class="batch-mini-actions">
        ${run.status === 'running' ? `<button type="button" class="btn small" data-action="batch-pause">${icon('pause', 13)}暂停</button>` : ''}
        ${run.status === 'paused' ? `<button type="button" class="btn primary small" data-action="batch-resume">${icon('play', 13)}继续</button>` : ''}
        ${run.status !== 'done' ? `<button type="button" class="btn ghost small" data-action="batch-stop">停止</button>` : `<button type="button" class="btn ghost small" data-action="batch-dismiss">关闭</button>`}
        <button type="button" class="btn ghost small" data-action="batch-toggle-expand" aria-expanded="${run.expanded}">${run.expanded ? '收起列表 ▴' : `展开列表 (${run.entries.length}) ▾`}</button>
        ${options.compactShell ? `<button type="button" class="btn ghost small" data-nav="training">培养页</button>` : ''}
      </div>
    </div>
    ${expandedHtml}
  </section>`
}

function batchBookSummary(player: Player): { count: number; max: number; label: string; title: string } {
  const max = maxTrainingBooks(game)
  const keys = filterTrainingBookIds(player, trainingBookLoadout(game, player.id))
  if (!keys.length) return { count: 0, max, label: `技能书 0/${max}`, title: '点击单独为该球员装备技能书' }
  const names = keys.map((key) => bookName(key.split(':')[0] as SkillId))
  const preview = names.length <= 2 ? names.join('、') : `${names.slice(0, 2).join('、')} +${names.length - 2}`
  return { count: keys.length, max, label: `${keys.length}/${max} · ${preview}`, title: `已装备：${names.join('、')}` }
}

function batchSetupPanel(): string {
  const now = serverNow()
  const players = eligibleBatchPlayers(game)
  const youthCount = game.roster.length - players.length
  const summary = estimateBatchPlan(game, ui.batchPlayerConfigs, now)
  const balance = game.trainingPoints ?? 0
  const running = ui.batchRun?.status === 'running'
  const paused = ui.batchRun?.status === 'paused'
  const busy = running || paused
  const rule = ui.batchRecycleRule
  const { targets: globalTargets } = batchGlobalTargets(players, ui.batchPlayerConfigs)
  const sharedPoints = globalTargets.length > 0 && globalTargets.every((p) => batchConfigFor(ui.batchPlayerConfigs, p.id).points === batchConfigFor(ui.batchPlayerConfigs, globalTargets[0].id).points)
    ? batchConfigFor(ui.batchPlayerConfigs, globalTargets[0].id).points
    : null
  const presets = trainingBookPresets(game)
  const activeGlobalPresetId = presets.some((p) => p.id === ui.batchGlobalPresetId)
    ? ui.batchGlobalPresetId
    : (presets[0]?.id ?? null)

  const toolbar = `<div class="batch-toolbar">
    <div class="batch-toolbar-row">
      <div class="batch-btn-group">
        <button type="button" class="btn small" data-action="batch-select-trainable" title="全选当前精力足够培养的球员">全选可培养</button>
        <button type="button" class="btn small" data-action="batch-select-all" title="全选所有可制卡球员">全选全部 (${players.length})</button>
        <button type="button" class="btn ghost small" data-action="batch-select-none" ${summary.selectedCount === 0 ? 'disabled' : ''}>清空选择</button>
        <span class="batch-sep" aria-hidden="true"></span>
        <span class="muted small">统一次数：</span>
        <div class="seg">
          <button type="button" data-action="batch-global-rounds" data-rounds="max" title="所选球员全部设为培养到精力不够">最大(耗尽精力)</button>
          <button type="button" data-action="batch-global-rounds" data-rounds="1">1次</button>
          <button type="button" data-action="batch-global-rounds" data-rounds="2">2次</button>
          <button type="button" data-action="batch-global-rounds" data-rounds="3">3次</button>
        </div>
      </div>
      <div class="batch-start-group">
        ${busy
          ? `<button type="button" class="btn ${paused ? 'primary' : ''}" data-action="${paused ? 'batch-resume' : 'batch-pause'}">${icon(paused ? 'play' : 'pause', 14)}${paused ? '继续批量培养' : '暂停批量培养'}</button>`
          : `<button type="button" class="btn primary batch-start-btn" data-action="batch-start" ${summary.estimatedRounds <= 0 ? 'disabled' : ''}>${icon('play', 14)}一键批量培养${summary.selectedCount > 0 ? `（${summary.selectedCount}人 · 约${summary.estimatedRounds}次）` : ''}</button>`}
      </div>
    </div>
    <div class="batch-toolbar-row">
      <div class="batch-btn-group">
        <span class="muted small">统一培养点：</span>
        <div class="seg" role="group" aria-label="一键设置培养点">
          ${TRAINING_POINT_TIERS.map(({ points }) => `<button type="button" class="${sharedPoints === points ? 'active' : ''}" data-action="batch-global-points" data-points="${points}" title="将已选球员（未选时为全队）每轮培养点统一设为 ${points} 点">${points === 0 ? '0点' : `${points}点`}</button>`).join('')}
        </div>
        <span class="batch-sep" aria-hidden="true"></span>
        <span class="muted small">统一技能书：</span>
        <button type="button" class="btn small" data-action="batch-global-books-open" title="一次勾选多本技能书并一键套用到已选球员（未选时为全队）">一键配书</button>
        ${presets.length ? `<select class="batch-select" data-batch-global-preset aria-label="选择批量技能书方案">${presets.map((preset) => `<option value="${preset.id}" ${preset.id === activeGlobalPresetId ? 'selected' : ''}>${esc(preset.name)} (${preset.bookIds.length}本)</option>`).join('')}</select><button type="button" class="btn small" data-action="batch-global-books-preset" ${activeGlobalPresetId === null ? 'disabled' : ''} title="将所选技能书方案一键套用到已选球员（未选时为全队）">套用方案</button>` : ''}
        <button type="button" class="btn ghost small" data-action="batch-global-books-clear" title="清空已选球员（未选时为全队）的技能书配置">清空技能书</button>
      </div>
    </div>
    <div class="batch-toolbar-row batch-rule-row">
      <div class="batch-recycle-bar">
        <span class="muted small">快捷分解：</span>
        <div class="seg">
          <button type="button" class="${!rule.enabled ? 'active' : ''}" data-action="batch-recycle-preset" data-ca="0">不分解</button>
          ${BATCH_RECYCLE_PRESETS.map((ca) => `<button type="button" class="${rule.enabled && rule.maxCa === ca ? 'active' : ''}" data-action="batch-recycle-preset" data-ca="${ca}">CA &lt; ${ca}</button>`).join('')}
        </div>
        <label class="batch-custom-ca" title="自定义自动分解 CA 阈值（新卡 CA 低于该值时自动分解，不影响已装备/已锁定的卡）">
          <input type="checkbox" id="batch-recycle-enabled" ${rule.enabled ? 'checked' : ''}>
          <span>CA &lt;</span>
          <input type="number" id="batch-recycle-ca" min="100" max="2000" step="50" value="${rule.maxCa}">
        </label>
      </div>
      <div class="batch-points-bar">
        <span class="muted small">指定目标 CA：</span>
        <label class="batch-custom-ca" title="指定培养目标 CA 上限（达到后自动停涨属性，综合收益与主要属性方向及技能书学习均照常生效；留空或 0 为不限）">
          <span>CA ≤</span>
          <input type="number" id="batch-target-ca-input" min="0" max="2000" step="10" placeholder="不限" value="${ui.batchTargetCa ?? ''}">
        </label>
        <button type="button" class="btn small" data-action="batch-target-ca-apply">套用到已选</button>
        <button type="button" class="btn ghost small" data-action="batch-target-ca-clear">清空已选</button>
      </div>
      <div class="batch-points-info small">
        <span>培养点余额 <b class="num-text">${balance}</b></span>
        ${summary.estimatedPoints > 0 ? `<span class="${summary.estimatedPoints > balance ? 'warn-text' : 'dim'}" title="自动分解新卡会实时补充培养点；余额不足时将自动降档使用">预计消耗 <b class="num-text">${summary.estimatedPoints}</b> 点</span>` : ''}
        <span class="muted">串行培养 · 每轮约 4 秒 · 随时暂停</span>
      </div>
    </div>
  </div>`

  const rows = players.map((player) => {
    const cfg = batchConfigFor(ui.batchPlayerConfigs, player.id)
    const energy = currentEnergy(player, now)
    const affordable = affordableNewRoundsForPlayer(player, now)
    const session = game.training[player.id]
    const candidate = game.candidates[player.id]
    const unfinished = hasUnfinishedTrainingSession(game, player.id)
    const bookInfo = batchBookSummary(player)
    const autoCfg = autoTrainingConfig(game, player.id)
    const presets = autoTrainingPresetsFor(player)
    const activePreset = resolveAutoPresetId(player, autoCfg)
    const stateTag = candidate || session?.completed
      ? tag('新卡待收', 'good')
      : unfinished
        ? tag(`进行中 ${session!.action}/${trainingActionsTotal(session!)}`, 'info')
        : ''
    const roundOptions = BATCH_ROUND_OPTIONS.map((opt) => {
      const value = opt === 'max' ? 'max' : String(opt)
      const label = opt === 'max' ? `最大 (${affordable}次)` : `${opt} 次`
      return `<option value="${value}" ${cfg.rounds === opt ? 'selected' : ''}>${label}</option>`
    }).join('')
    const customRoundOpt = typeof cfg.rounds === 'number' && !BATCH_ROUND_OPTIONS.includes(cfg.rounds)
      ? `<option value="${cfg.rounds}" selected>${cfg.rounds} 次</option>`
      : ''
    const pointsOptions = TRAINING_POINT_TIERS.map(({ points }) => `<option value="${points}" ${cfg.points === points ? 'selected' : ''}>${points === 0 ? '0 点' : `${points} 点`}</option>`).join('')
    const presetOptions = presets.map((p) => `<option value="${p.id}" ${activePreset === p.id ? 'selected' : ''}>${esc(p.label)}</option>`).join('')
      + (activePreset === 'custom' ? '<option value="custom" selected>自定义</option>' : '')

    return `<tr class="batch-row ${cfg.selected ? 'is-selected' : ''} ${affordable <= 0 ? 'is-low-energy' : ''}" data-key="${esc(player.id)}">
      <td class="batch-check-col"><input type="checkbox" data-batch-select="${esc(player.id)}" aria-label="选择 ${esc(player.name)}" ${cfg.selected ? 'checked' : ''}></td>
      <td>${playerPositionBadge(player)}</td>
      <td class="name-cell">
        <button type="button" class="link batch-player-link" data-action="open-training" data-player="${esc(player.id)}" title="进入该球员单人培养详情">${esc(player.name)}</button>
        <small>CA ${playerCA(player).toFixed(0)} / 原始 ${initialDisplayCA(player).toFixed(0)} ${stateTag}</small>
      </td>
      <td class="meter-cell">
        ${meter(energy, 100, { good: TRAINING_ENERGY_COST + 20, warn: TRAINING_ENERGY_COST })}
        <small class="muted batch-afford">可练 ${affordable} 次</small>
      </td>
      <td>
        <select class="batch-select" data-batch-rounds="${esc(player.id)}" aria-label="${esc(player.name)} 培养次数">${roundOptions}${customRoundOpt}</select>
      </td>
      <td>
        <select class="batch-select ${cfg.points > 0 ? 'is-accent' : ''}" data-batch-points="${esc(player.id)}" aria-label="${esc(player.name)} 培养点数">${pointsOptions}</select>
      </td>
      <td>
        <button type="button" class="btn small batch-book-btn ${bookInfo.count > 0 ? 'has-books' : 'ghost'}" data-action="batch-books-open" data-player="${esc(player.id)}" title="${esc(bookInfo.title)}">${esc(bookInfo.label)}</button>
      </td>
      <td>
        <select class="batch-select batch-preset-select" data-batch-preset="${esc(player.id)}" aria-label="${esc(player.name)} 培养方向">${presetOptions}</select>
      </td>
      <td>
        <input type="number" class="batch-select" data-batch-target-ca="${esc(player.id)}" min="0" max="2000" step="10" placeholder="不限" value="${autoCfg.targetCa ?? ''}" style="width:76px" aria-label="${esc(player.name)} 目标 CA">
      </td>
      <td>
        <button type="button" class="btn ghost small" data-action="open-training" data-player="${esc(player.id)}">单人</button>
      </td>
    </tr>`
  }).join('')

  const pointsNote = '<p class="hint pad">开始批量培养前须确认终止全队未完成的培养；每名球员可单独选择培养点档位，余额不足会自动降档。</p>'
  const footerNote = youthCount > 0 ? `<p class="hint pad">另有 ${youthCount} 名青训在营学员需在青训页正式提拔后才可参与培养制卡。</p>` : ''

  return panel(
    '一键批量培养',
    `${toolbar}${pointsNote}<div class="table-scroll"><table class="dt batch-table"><thead><tr><th class="batch-check-col"><input type="checkbox" id="batch-select-header" aria-label="全选或取消全选" ${players.length > 0 && summary.selectedCount === players.length ? 'checked' : ''}></th><th>位置</th><th>球员</th><th>精力</th><th>培养次数</th><th>培养点</th><th>技能书</th><th>方向</th><th>目标CA</th><th>详情</th></tr></thead><tbody>${rows}</tbody></table></div>${footerNote}`,
    { flush: true, className: 'batch-panel', aside: `<span class="muted small">每轮消耗 ${TRAINING_ENERGY_COST} 精力 · 勾选后即可串行批量培养</span>` },
  )
}

const TRAINING_BOOK_TIER_LABELS = { ALL: '全部', rainbow: '彩虹', gold: '金色', silver: '银色' } as const

function bookTierFilter(books: LegendBook[], selected: ReadonlySet<string>, tier: SkillTier | 'ALL', control: 'data-training-book-tier' | 'data-batch-book-tier' | 'data-batch-global-book-tier' | 'data-preset-book-tier') {
  const visible = tier === 'ALL' ? books : books.filter(book => book.tier === tier)
  const counts = { ALL: books.length, rainbow: 0, gold: 0, silver: 0 }
  let hiddenSelected = 0
  for (const book of books) {
    counts[book.tier]++
    if (tier !== 'ALL' && book.tier !== tier && selected.has(bookKey(book))) hiddenSelected++
  }
  const filters = books.length ? `<div class="toolbar${control === 'data-training-book-tier' ? ' in-panel' : ''}">
    <div class="seg" role="group" aria-label="技能卡稀有度">${(Object.keys(TRAINING_BOOK_TIER_LABELS) as (keyof typeof TRAINING_BOOK_TIER_LABELS)[]).map(value => `<button type="button" ${control}="${value}" class="${value === tier ? 'active' : ''}" aria-pressed="${value === tier}">${TRAINING_BOOK_TIER_LABELS[value]} ${counts[value]}</button>`).join('')}</div>
    ${hiddenSelected ? `<span class="muted small">另有 ${hiddenSelected} 张已选技能卡未显示，仍占用书槽。</span>` : ''}
  </div>` : ''
  return { visible, filters }
}

function bookPresetPicker(player: Player, keys: string[]): string {
  const presets = trainingBookPresets(game)
  const preset = presets.find(item => item.id === ui.trainingBookPresetId)
  const preview = preset ? resolveTrainingBookPreset(game, player, preset) : null
  return `<section class="book-presets" aria-label="技能书方案">
    <div class="book-preset-controls">
      ${presets.length ? `<label class="field-inline"><span>技能书方案</span><select data-book-preset-select>
        <option value="">选择方案</option>${presets.map(item => `<option value="${item.id}" ${item === preset ? 'selected' : ''}>${esc(item.name)}（${item.bookIds.length} 本）</option>`).join('')}
      </select></label>
      <button type="button" class="btn primary small" data-action="book-preset-apply" data-player="${esc(player.id)}" ${preview && !preview.errors.length ? '' : 'disabled'}>套用方案</button>` : ''}
      <button type="button" class="btn small" data-action="book-presets-open">${presets.length ? '管理方案' : '新建技能书方案'}</button>
      ${keys.length ? `<button type="button" class="btn ghost small" data-action="book-preset-copy" data-player="${esc(player.id)}">存为新方案</button>` : ''}
    </div>
    ${preset ? `<p class="muted small">${preset.bookIds.map(id => esc(bookName(id))).join('、')}</p>` : ''}
    ${preview?.errors.length ? `<p class="hint" role="status">不能套用：${preview.errors.map(esc).join('；')}。当前配置不变。</p>` : `<p class="hint">${presets.length ? '套用后会替换该球员下次培养的书槽，不改变已开始的培养。' : '可将常用搭配保存成有名字的方案，再给不同球员套用。'}</p>`}
  </section>`
}

export function renderTrainingBookPresetEditor(): string {
  const draft = ui.trainingBookPresetEditor
  if (!draft) return ''
  const presets = trainingBookPresets(game)
  const existing = presets.find(item => item.id === draft.id)
  const max = Math.max(maxTrainingBooks(game), existing?.bookIds.length ?? 0)
  const books = game.legendBooks ?? []
  const owned = new Set(books.map(book => book.id))
  const selected = new Set(draft.bookIds)
  const { visible, filters } = bookTierFilter(books, new Set(books.filter(book => selected.has(book.id)).map(bookKey)), draft.tier, 'data-preset-book-tier')
  const rows = visible.map(book => `<label class="check-field training-book-option tier-${book.tier}">
    <input type="checkbox" data-preset-book-toggle="${esc(book.id)}" ${selected.has(book.id) ? 'checked' : selected.size >= max ? 'disabled' : ''}>
    ${bookArt(book.tier, 32)}
    <span><span class="book-option-head">${bookTitle(bookName(book.id), book.tier)}</span><small>${esc(skillEffectText(book.id, book.tier))}</small></span>
  </label>`).join('')
  const missing = draft.bookIds.filter(id => !owned.has(id)).map(id => `<label class="check-field muted"><input type="checkbox" data-preset-book-toggle="${esc(id)}" checked><span>${esc(bookName(id))}（暂缺库存，可取消选择）</span></label>`).join('')
  return `<div class="overlay" data-action="book-presets-close" data-key="book-preset-overlay">
    <div class="modal batch-book-modal book-preset-editor" data-stop="true" role="dialog" aria-modal="true" aria-label="管理技能书方案">
      <button type="button" class="modal-close" data-action="book-presets-close" aria-label="关闭">${icon('close', 16)}</button>
      <div class="kicker">已保存 ${presets.length} / ${MAX_TRAINING_BOOK_PRESETS} 套</div>
      <h1>技能书方案</h1>
      <div class="book-preset-controls">
        <label class="field-inline"><span>编辑方案</span><select data-book-preset-edit>
          <option value="">新建方案</option>${presets.map(item => `<option value="${item.id}" ${item === existing ? 'selected' : ''}>${esc(item.name)}</option>`).join('')}
        </select></label>
        <label class="field-inline"><span>方案名称</span><input data-book-preset-name maxlength="${TRAINING_BOOK_PRESET_NAME_LIMIT}" placeholder="例如：边路进攻" value="${esc(draft.name)}"></label>
      </div>
      <p class="hint">已选 ${selected.size} / ${max} 本。保存方案不占用库存，也不会改变已套用给球员的配置。</p>
      ${filters}
      <div class="batch-book-list">${rows || missing ? `<div class="check-grid">${rows}${missing}</div>` : `<p class="muted pad">${books.length ? `没有${TRAINING_BOOK_TIER_LABELS[draft.tier]}技能卡。` : '库存还没有技能书。'}</p>`}</div>
      <div class="auto-modal-foot">
        ${existing ? '<button type="button" class="btn ghost small" data-action="book-preset-delete">删除方案</button>' : '<span></span>'}
        <div class="auto-modal-actions">
          <button type="button" class="btn ghost" data-action="book-presets-close">关闭</button>
          <button type="button" class="btn primary" data-action="book-preset-save">${existing ? '保存修改' : '保存新方案'}</button>
        </div>
      </div>
    </div>
  </div>`
}

/** 球员名单与批量培养共用弹窗；修改下一轮的书槽，不动当前培养快照。 */
export function renderBatchBookOverlay(): string {
  if (!ui.batchBookPlayerId) return ''
  const player = game.roster.find((item) => item.id === ui.batchBookPlayerId)
  if (!player || isYouthTrainee(player)) return ''
  const base = { ...player, ...baseBuild(player) }
  const basicIds = new Set<string>(basicSkillsFor(base))
  const books = (game.legendBooks ?? []).filter((book) => !basicIds.has(book.id))
  const maxBooks = maxTrainingBooks(game)
  const currentKeys = filterTrainingBookIds(player, trainingBookLoadout(game, player.id))
  const selected = new Set(currentKeys)
  const { visible, filters } = bookTierFilter(books, selected, ui.batchBookTier, 'data-batch-book-tier')

  const rows = visible.map((book) => {
    const key = bookKey(book)
    const check = canChooseTrainingBook(base, book)
    const checked = selected.has(key)
    const reason = !check.ok ? ` · ${check.reason}` : ''
    const passive = isPassiveTrainingBook(book.id)
    const metaText = passive
      ? `培养期携带生效 · 不占实战技能槽${reason}`
      : `${skillCategory(book.id) === 'auxiliary' ? '辅助技能槽' : '主技能槽'} · 要求 ${bookRequirementText(book)} · 起点成功率 ${Math.round(bookLearnChance(base, book) * 100)}%${reason}`
    return `<label class="check-field training-book-option tier-${book.tier} ${check.ok ? '' : 'muted'}" title="${esc(reason)}">
      <input type="checkbox" data-batch-book-toggle="${esc(key)}" data-player="${esc(player.id)}" ${checked ? 'checked' : ''} ${!checked && (!check.ok || selected.size >= maxBooks) ? 'disabled' : ''}>
      ${bookArt(book.tier, 32)}
      <span><span class="book-option-head">${bookTitle(bookName(book.id), book.tier)}</span><small>${esc(SKILLS[book.id]?.desc ?? '')} ${esc(skillEffectText(book.id, book.tier))}</small><small class="muted">${esc(metaText)}</small></span>
    </label>`
  }).join('')

  const empty = books.length ? `没有${TRAINING_BOOK_TIER_LABELS[ui.batchBookTier]}技能卡。`
    : (game.legendBooks ?? []).length ? '没有适合该球员装备的技能书。'
    : '还没有技能书（联赛掉落、传奇挑战和巅峰之路均可获得）。'

  return `<div class="overlay" data-action="batch-books-close">
    <div class="modal batch-book-modal" data-stop="true" role="dialog" aria-modal="true" aria-label="单独配置技能书">
      <button type="button" class="modal-close" data-action="batch-books-close" aria-label="关闭">${icon('close', 16)}</button>
      <div class="kicker">单独装备技能书 · ${selected.size} / ${maxBooks}</div>
      <h1>${playerPositionBadge(player)} ${esc(player.name)} <small class="muted">仅对这名球员生效，修改即自动保存</small></h1>
      <p class="hint">配置用于之后的单人和批量培养，不改变已开始的本轮培养。批量培养时，交流赛后若抽到已装备的技能书，会优先尝试学习。</p>
      ${bookPresetPicker(player, currentKeys)}
      ${filters}
      <div class="batch-book-list">
        ${visible.length ? `<div class="check-grid">${rows}</div>` : `<p class="muted pad">${empty}</p>`}
      </div>
      <div class="auto-modal-foot">
        <button type="button" class="btn ghost small" data-action="batch-books-clear" data-player="${esc(player.id)}" ${selected.size === 0 ? 'disabled' : ''}>清空该球员技能书</button>
        <div class="auto-modal-actions">
          <button type="button" class="btn primary" data-action="batch-books-close">${icon('check', 14)}完成</button>
        </div>
      </div>
    </div>
  </div>`
}

/** 批量培养一键配书弹窗：一次勾选技能书，一键应用到已选球员（或全队），按位置/基础池自动兼容过滤。 */
export function renderBatchGlobalBookOverlay(): string {
  if (!ui.batchGlobalBooksOpen) return ''
  const players = eligibleBatchPlayers(game)
  const { targets, usedSelection } = batchGlobalTargets(players, ui.batchPlayerConfigs)
  const books = game.legendBooks ?? []
  const maxBooks = maxTrainingBooks(game)
  const validKeySet = new Set(books.map(bookKey))
  const currentKeys = upgradeTrainingBookKeys(game, ui.batchGlobalBookKeys).filter((key) => validKeySet.has(key)).slice(0, maxBooks)
  const selected = new Set(currentKeys)
  const presets = trainingBookPresets(game)
  const activePresetId = presets.some((p) => p.id === ui.batchGlobalPresetId) ? ui.batchGlobalPresetId : (presets[0]?.id ?? null)
  const { visible, filters } = bookTierFilter(books, selected, ui.batchGlobalBookTier, 'data-batch-global-book-tier')

  const rows = visible.map((book) => {
    const key = bookKey(book)
    const checked = selected.has(key)
    const passive = isPassiveTrainingBook(book.id)
    const metaText = passive
      ? '培养期携带生效 · 不占实战技能槽'
      : `${skillCategory(book.id) === 'auxiliary' ? '辅助技能槽' : '主技能槽'} · 要求 ${bookRequirementText(book)}`
    return `<label class="check-field training-book-option tier-${book.tier}">
      <input type="checkbox" data-batch-global-book-toggle="${esc(key)}" ${checked ? 'checked' : ''} ${!checked && selected.size >= maxBooks ? 'disabled' : ''}>
      ${bookArt(book.tier, 32)}
      <span><span class="book-option-head">${bookTitle(bookName(book.id), book.tier)}</span><small>${esc(SKILLS[book.id]?.desc ?? '')} ${esc(skillEffectText(book.id, book.tier))}</small><small class="muted">${esc(metaText)}</small></span>
    </label>`
  }).join('')

  const empty = books.length ? `没有${TRAINING_BOOK_TIER_LABELS[ui.batchGlobalBookTier]}技能卡。`
    : '还没有技能书（联赛掉落、传奇挑战和巅峰之路均可获得）。'
  const targetLabel = usedSelection ? `已选 ${targets.length} 名球员` : `全队 ${targets.length} 名球员`
  const presetStrip = presets.length
    ? `<div class="book-preset-bar"><div class="book-preset-row"><label class="field-inline"><span>载入方案</span><select data-batch-global-preset>${presets.map((p) => `<option value="${p.id}" ${p.id === activePresetId ? 'selected' : ''}>${esc(p.name)} (${p.bookIds.length}本)</option>`).join('')}</select></label><button type="button" class="btn small" data-action="batch-global-books-load-preset" ${activePresetId === null ? 'disabled' : ''}>载入勾选</button></div></div>`
    : ''

  return `<div class="overlay" data-action="batch-global-books-close">
    <div class="modal batch-book-modal" data-stop="true" role="dialog" aria-modal="true" aria-label="一键批量配置技能书">
      <button type="button" class="modal-close" data-action="batch-global-books-close" aria-label="关闭">${icon('close', 16)}</button>
      <div class="kicker">一键批量配书 · ${selected.size} / ${maxBooks}</div>
      <h1>统一配置技能书 <small class="muted">将应用到${targetLabel}</small></h1>
      <p class="hint">勾选后点击「一键应用」即可批量覆盖目标球员的下一轮技能书槽（不改变进行中的培养）；门将/外场不符或已在基础技能池内的技能书会自动为对应球员跳过。</p>
      ${presetStrip}
      ${filters}
      <div class="batch-book-list">
        ${visible.length ? `<div class="check-grid">${rows}</div>` : `<p class="muted pad">${empty}</p>`}
      </div>
      <div class="auto-modal-foot">
        <button type="button" class="btn ghost small" data-action="batch-global-books-draft-clear" ${selected.size === 0 ? 'disabled' : ''}>清空已选</button>
        <div class="auto-modal-actions">
          <button type="button" class="btn ghost" data-action="batch-global-books-close">取消</button>
          <button type="button" class="btn primary" data-action="batch-global-books-apply" ${targets.length === 0 ? 'disabled' : ''}>${icon('check', 14)}一键应用（${targets.length}人）</button>
        </div>
      </div>
    </div>
  </div>`
}

export function renderBatchStartConfirm(): string {
  const preview = ui.batchStartConfirm
  if (!preview) return ''
  const count = preview.sessions.length
  const rows = preview.sessions.map((session, index) => {
    const label = preview.labels[index]
    return `<li><b>${esc(label?.name ?? session.playerId)}</b> · ${session.action}/${label?.total ?? '?'}${session.pendingEventId ? ' · 待处理事件' : ''}</li>`
  }).join('')
  return `<div class="overlay" data-action="batch-start-cancel">
    <div class="modal auto-modal" data-stop="true" role="dialog" aria-modal="true" aria-labelledby="batch-start-confirm-title">
      <button type="button" class="modal-close" data-action="batch-start-cancel" aria-label="关闭">${icon('close', 16)}</button>
      <div class="kicker">批量培养 · 开始前确认</div>
      <h1 id="batch-start-confirm-title">确认开始批量培养？</h1>
      <p>已选择 ${preview.selectedCount} 名球员，预计新开 ${preview.rounds} 次培养。</p>
      ${count ? `<p><strong>开始前将终止全队 ${count} 个未完成的培养（包括未勾选的球员）：</strong></p>
        <div class="batch-book-list"><ul>${rows}</ul></div>
        <p class="hint">终止后培养进度无法恢复，已消耗的精力和培养点不退还。已完成的球员卡和技能书会保留。</p>`
      : '<p class="hint">当前没有未完成的培养，可以直接开始。</p>'}
      <div class="auto-modal-foot"><div class="auto-modal-actions">
        <button type="button" class="btn ghost" data-action="batch-start-cancel">取消</button>
        <button type="button" class="btn primary" data-action="batch-start-confirm">${count ? '确认终止并开始' : '确认开始'}</button>
      </div></div>
    </div>
  </div>`
}

export function renderTraining(): string {
  const selected = ui.trainingPlayerId ? game.roster.find((player) => player.id === ui.trainingPlayerId) : null
  const session = selected ? game.training[selected.id] : undefined
  return `
    ${pageHead({
      kicker: '培养',
      title: '培养角色卡',
      actions: playerSelect(),
      banner: assetUrl('assets/banners/banner-training.webp'),
      bannerPosition: '76% 50%',
      accent: '#cdf33f',
    })}
    ${renderBatchProgressBar()}
    ${sessionStrip()}
    ${legendCoachPanel(session ? session.legendCoachClubId : legendCoachClubId(game), true)}
    ${selected ? renderTrainingPlayer(selected) : batchSetupPanel()}
  `
}

/**
 * 自动培养入口：
 * - 未开启时点击「自动培养」直接弹出一级简洁预设菜单（选好预设即可一键开练/启动，无需先点策略再开开关）；
 * - 开启中时点击开关可立即暂停，旁边提供当前预设按钮随时切换或进入二级细调。
 */
function autoControls(player: Player): string {
  const config = autoTrainingConfig(game, player.id)
  const on = config.autopilot === true
  const label = autoPresetLabel(player, config)
  const labelWithCa = config.targetCa ? `${label} · 控CA≤${config.targetCa}` : label
  if (!on) {
    return `<div class="train-auto">
      <button class="auto-switch" role="switch" aria-checked="false" data-action="training-auto-toggle" data-player="${esc(player.id)}"><i></i><span>${config.targetCa ? `自动培养 · 控CA≤${config.targetCa}` : '自动培养'}</span></button>
    </div>`
  }
  return `<div class="train-auto">
    <button class="auto-switch on" role="switch" aria-checked="true" data-action="training-auto-toggle" data-player="${esc(player.id)}" title="点击暂停自动培养"><i></i><span>自动培养中</span></button>
    <button class="btn ghost small" data-action="auto-strategy-open" data-player="${esc(player.id)}" title="切换预设或细调策略">${esc(labelWithCa)} ▾</button>
  </div>`
}

function targetCaControl(player: Player, config: ReturnType<typeof autoTrainingConfig>): string {
  const gk = player.positions.GK > 0
  const baseCa = Math.round(playerCA(untrainedPlayer(player)))
  const ceilingCa = Math.round(caCeilingOf(effectiveClubCeilings(player, clubCeilingBonus(game) + legendCoachCeilingBonus(legendCoachClubId(game))), gk))
  const value = config.targetCa ?? ''
  return `<div class="training-points" style="margin-top:10px">
    <div class="field-title">指定目标 CA（选填，留空或 0 为不限）</div>
    <div class="row-line" style="gap:8px;align-items:center;flex-wrap:wrap">
      <input id="training-auto-target-ca" data-auto-target-ca="${esc(player.id)}" type="number" min="0" max="2000" step="10" placeholder="不限（最高约 ${ceilingCa}）" value="${value}" style="max-width:190px">
      <button type="button" class="btn small ghost" data-action="training-auto-target-ca-clear" data-player="${esc(player.id)}" ${config.targetCa ? '' : 'disabled'}>不限</button>
      <span class="muted small">基础 CA ${baseCa} · 当前上限约 ${ceilingCa}</span>
    </div>
    <p class="hint">达到或即将超过目标 CA 时自动控体停涨（优先保留技能书事件），期间仍严格按所选「综合收益 / 主要属性」方向培养。</p>
  </div>`
}

function trainingPointsPicker(player: Player): string {
  const balance = game.trainingPoints ?? 0
  const selected = ui.trainingPointSpend
  const actual = trainingQualityChances({ candidate: untrainedPlayer(player), fatigue: 0, qualityBonusPoints: selected })
  return `<div class="training-points">
    <div class="field-title">培养点加成 · 余额 ${esc(String(balance))}</div>
    <p class="muted small">以下为各档基础概率，不含悟性技能。</p>
    <div class="btn-row">${TRAINING_POINT_TIERS.map(({ points, great, perfect }) => `<button type="button" class="btn small ${selected === points ? 'active' : ''}" aria-pressed="${selected === points}" data-action="training-points-select" data-points="${points}" data-player="${esc(player.id)}" ${points > balance ? 'disabled' : ''}>${points === 0 ? '无加成（0点）' : `${points}点`} · 大成功 ${pct(great, 0)} / 完美 ${pct(perfect, 0)}</button>`).join('')}</div>
    <p class="hint">以本轮初始技能、体力充足计算：大成功 ${pct(actual.great, 0)} / 完美 ${pct(actual.perfect, 0)}。培养中学会悟性时会再次叠加。</p>
    <p class="hint">体力≤30无大成功/完美；悟性可叠加；不保证最终CA；成功开始时扣除，不退</p>
  </div>`
}

function autoConfirmButton(player: Player): string {
  const session = game.training[player.id]
  const candidate = game.candidates[player.id]
  const config = autoTrainingConfig(game, player.id)
  if (autoTrainingRunnable(game, player.id)) {
    return `<button class="btn primary" data-action="training-auto-confirm" data-player="${esc(player.id)}">${icon(config.autopilot ? 'check' : 'play', 14)}${config.autopilot ? '应用并继续自动培养' : '开启自动培养'}</button>`
  }
  if (session?.completed || candidate) {
    return `<button class="btn" data-action="auto-strategy-close">保存策略（请先处理新卡）</button>`
  }
  const energy = currentEnergy(player, serverNow())
  const pendingConfirm = ui.trainingStartPendingPlayerId === player.id
  if (energy >= TRAINING_ENERGY_COST) {
    return `<button class="btn primary" data-action="training-auto-confirm" data-player="${esc(player.id)}" ${pendingConfirm ? 'disabled' : ''}>${pendingConfirm ? '服务器确认中…' : `${icon('play', 14)}开始并自动培养（-${TRAINING_ENERGY_COST} 精力）`}</button>`
  }
  return `<button class="btn" data-action="auto-strategy-close">保存策略（精力不足 ${TRAINING_ENERGY_COST}）</button>`
}

/**
 * 自动培养两级弹窗：
 * - 1 级菜单（简洁）：展示直观的流派预设卡片 + 一键启动按钮 + 「细调策略」入口；
 * - 2 级菜单（细调）：支持切换底层模式、调整属性优先级顺序或填写 0–2000 最低目标值。
 */
export function renderAutoStrategyOverlay(): string {
  if (!ui.autoStrategyOpen || !ui.trainingPlayerId) return ''
  const player = game.roster.find((item) => item.id === ui.trainingPlayerId)
  if (!player) return ''
  const config = autoTrainingConfig(game, player.id)
  const mains = mainAttrsFor(player.positions.GK > 0)
  const session = game.training[player.id]
  const keyAttrs = keyAttrsOf(player)

  if (!ui.autoStrategyDetail) {
    const presets = autoTrainingPresetsFor(player)
    const activePreset = resolveAutoPresetId(player, config)
    const customDesc = config.mode === 'targets'
      ? (() => {
          const entries = mains.filter((k) => (config.targets[k] ?? 0) > 0).map((k) => `${attrLabel(k)}≥${config.targets[k]}`)
          return entries.length ? `目标补齐：${entries.slice(0, 3).join('、')}${entries.length > 3 ? '…' : ''}` : '已选择最低目标模式（可在二级菜单设置数值）'
        })()
      : `自定义顺序：${config.priority.filter((k) => mains.includes(k)).slice(0, 3).map(attrLabel).join(' → ')}`
    const cards = presets.map((preset) => `
      <button type="button" class="auto-preset-card ${activePreset === preset.id ? 'active' : ''}" data-action="training-auto-preset" data-preset="${preset.id}" data-player="${esc(player.id)}">
        <span class="auto-preset-head">
          <b>${esc(preset.label)}</b>
          ${preset.tag ? `<span class="tag gold">${esc(preset.tag)}</span>` : ''}
        </span>
        <span class="auto-preset-desc">${esc(preset.summary)}</span>
      </button>`).join('')
    const customCard = activePreset === 'custom'
      ? `<button type="button" class="auto-preset-card active custom" data-action="auto-strategy-detail-open">
          <span class="auto-preset-head">
            <b>自定义细调方案</b>
            <span class="tag info">${config.mode === 'targets' ? '最低目标' : '自定义顺序'}</span>
          </span>
          <span class="auto-preset-desc">${esc(customDesc)} · 点击微调</span>
        </button>`
      : ''
    return `
      <div class="overlay" data-action="auto-strategy-close">
        <div class="modal auto-modal auto-modal-l1" data-stop="true" role="dialog" aria-modal="true" aria-label="自动培养">
          <button class="modal-close" data-action="auto-strategy-close" aria-label="关闭">${icon('close', 16)}</button>
          <div class="kicker">自动培养 · 快捷方向</div>
          <h1>${esc(player.name)} <small class="muted">${playerPositionLabel(player)} · 招牌：${keyAttrs.map(attrLabel).join(' / ')}</small></h1>
          <div class="auto-preset-grid">
            ${cards}
            ${customCard}
          </div>
          ${targetCaControl(player, config)}
          ${!session && !game.candidates[player.id] ? trainingPointsPicker(player) : ''}
          <div class="auto-modal-foot">
            <button type="button" class="btn ghost" data-action="auto-strategy-detail-open">细调属性与目标 ▸</button>
            <div class="auto-modal-actions">
              ${autoConfirmButton(player)}
            </div>
          </div>
        </div>
      </div>`
  }

  // 二级菜单：细调属性优先级或最低目标值（每轮从原始属性开始算起点）。
  const priority = config.priority.filter((key) => mains.includes(key))
  const priorityRows = priority.map((key, index) => {
    const start = session?.candidate.attrs[key] ?? player.baseAttrs?.[key] ?? player.attrs[key] ?? 0
    return `<div class="row-line" style="gap:8px">
      <span class="attr-name" style="flex:1;--attr-color:${attrColor(key)}">${index + 1}. ${attrLabel(key)} ${keyAttrs.includes(key) ? '<span class="tag gold">主要</span>' : ''} <span class="muted small">当前 ${Math.round(start)}</span></span>
      <button class="btn ghost" data-action="training-auto-priority" data-attr="${key}" data-dir="up" ${index === 0 ? 'disabled' : ''}>↑</button>
      <button class="btn ghost" data-action="training-auto-priority" data-attr="${key}" data-dir="down" ${index === priority.length - 1 ? 'disabled' : ''}>↓</button>
    </div>`
  }).join('')
  const targetRows = mains.map((key) => {
    const start = session?.candidate.attrs[key] ?? player.baseAttrs?.[key] ?? player.attrs[key] ?? 0
    return `<div class="form-row"><label class="attr-name" style="--attr-color:${attrColor(key)}" for="training-auto-target-${key}">${attrLabel(key)} <small class="muted">(${Math.round(start)})</small></label>
      <input id="training-auto-target-${key}" data-auto-target="${key}" type="number" min="0" max="2000" step="50" value="${config.targets[key] ?? 0}" style="max-width:140px">
    </div>`
  }).join('')
  const detailBody = config.mode === 'targets'
    ? `<div class="auto-detail-pane">
        <div class="field-title">最低目标（0–2000，优先补差距最大的属性）</div>
        <div class="auto-target-grid">${targetRows}</div>
        <div class="btn-row"><button class="btn small" data-action="training-auto-save">保存目标值</button></div>
      </div>`
    : config.mode === 'max'
      ? `<div class="auto-detail-pane">
          <p class="hint">每回合自动挑选实际可涨属性最多的课程，已满或接近上限的属性不会重复计分；该球员的招牌属性（<b>${keyAttrs.map(attrLabel).join('、')}</b>）按 3 倍权重计分，兼顾上限效率与球员定位。</p>
        </div>`
      : `<div class="auto-detail-pane">
          <div class="field-title">属性优先级（从上到下依次练满${player.positions.GK > 0 ? '' : '，主属性练满后自动补副属性'}）</div>
          <div class="rows">${priorityRows}</div>
          <div class="btn-row"><button class="btn ghost small" data-action="training-auto-reset">恢复默认优先级</button></div>
        </div>`
  return `
    <div class="overlay" data-action="auto-strategy-close">
      <div class="modal auto-modal auto-modal-l2" data-stop="true" role="dialog" aria-modal="true" aria-label="细调自动策略">
        <button class="modal-close" data-action="auto-strategy-close" aria-label="关闭">${icon('close', 16)}</button>
        <div class="auto-l2-nav">
          <button type="button" class="btn ghost small" data-action="auto-strategy-detail-back">← 返回简洁选项</button>
          <span class="kicker">二级细调 · ${esc(player.name)}</span>
        </div>
        <div class="btn-row" style="margin-top:6px">
          <div class="seg">
            <button class="${config.mode === 'priority' ? 'active' : ''}" data-action="training-auto-mode" data-mode="priority">属性优先</button>
            <button class="${config.mode === 'targets' ? 'active' : ''}" data-action="training-auto-mode" data-mode="targets">最低目标</button>
            <button class="${config.mode === 'max' ? 'active' : ''}" data-action="training-auto-mode" data-mode="max">自动选择</button>
          </div>
        </div>
        ${detailBody}
        ${targetCaControl(player, config)}
        ${!session && !game.candidates[player.id] ? trainingPointsPicker(player) : ''}
        <div class="auto-modal-foot">
          <button type="button" class="btn ghost" data-action="auto-strategy-detail-back">← 一级预设</button>
          <div class="auto-modal-actions">
            ${autoConfirmButton(player)}
          </div>
        </div>
      </div>
    </div>`
}

function attrCompareTable(current: Player, candidate: Player): string {
  const gk = current.positions.GK > 0
  const rows = mainAttrsFor(gk).map((key) => {
    const delta = candidate.attrs[key] - current.attrs[key]
    return `<tr><td class="attr-name" style="--attr-color:${attrColor(key)}">${attrLabel(key)} ${attrBreakthroughBadge(candidate, key)}</td><td class="num">${attrHeat(current.attrs[key])}</td><td class="num">${attrHeat(candidate.attrs[key])}</td><td class="num ${delta > 0 ? 'up' : delta < 0 ? 'down' : 'dim'}">${delta > 0 ? '+' : ''}${delta.toFixed(1)}</td></tr>`
  }).join('')
  return `<table class="dt"><thead><tr><th>属性</th><th class="num">当前</th><th class="num">新卡</th><th class="num">变化</th></tr></thead><tbody>${rows}</tbody></table>`
}

function bookPicker(player: Player): string {
  const base = { ...player, ...baseBuild(player) }
  const basic = basicSkillsFor(base)
  const basicIds = new Set<string>(basic)
  const books = (game.legendBooks ?? []).filter((book) => !basicIds.has(book.id))
  const maxBooks = maxTrainingBooks(game)
  ui.trainingBookIds = [...new Set(upgradeTrainingBookKeys(game, filterTrainingBookIds(player, ui.trainingBookIds)))]
  const selected = new Set(ui.trainingBookIds)
  const saved = trainingBookLoadout(game, player.id)
  const hiddenSaved = filterTrainingBookIds(player, saved).length !== saved.length
  const dirty = saved.length !== selected.size || saved.some((key) => !selected.has(key))
  const tier = ui.trainingBookTier
  const { visible, filters } = bookTierFilter(books, selected, tier, 'data-training-book-tier')
  const rows = visible.map((book) => {
    const key = bookKey(book)
    const check = canChooseTrainingBook(base, book)
    const checked = selected.has(key)
    const reason = !check.ok ? ` · ${check.reason}` : ''
    const passive = isPassiveTrainingBook(book.id)
    const metaText = passive
      ? `培养期携带生效 · 不占实战技能槽${reason}`
      : `${skillCategory(book.id) === 'auxiliary' ? '辅助技能槽' : '主技能槽'} · 要求 ${bookRequirementText(book)} · 起点成功率 ${Math.round(bookLearnChance(base, book) * 100)}%${reason}`
    return `<label class="check-field training-book-option tier-${book.tier} ${check.ok ? '' : 'muted'}" title="${esc(reason)}">
      <input type="checkbox" data-training-book="${esc(key)}" ${checked ? 'checked' : ''} ${!checked && (!check.ok || selected.size >= maxBooks) ? 'disabled' : ''}>
      ${bookArt(book.tier, 34)}
      <span><span class="book-option-head">${bookTitle(bookName(book.id), book.tier)}</span><small>${esc(SKILLS[book.id]?.desc ?? '')} ${esc(skillEffectText(book.id, book.tier))}</small><small class="muted">${esc(metaText)}</small></span>
    </label>`
  }).join('')
  const basicList = `<details class="training-basic-skills"><summary>本位置基础技能池（${basic.length} 项）</summary><div class="rows">${basic.map((id) => `<div class="row-line"><span><b>${esc(SKILLS[id].name)}</b> ${base.skills.includes(id) ? '<small class="muted">已掌握</small>' : ''}<small class="muted"> · ${esc(SKILLS[id].desc)} ${esc(skillEffectText(id, 'silver'))}</small></span></div>`).join('')}</div></details>`
  const missing = [...selected].filter((key) => !books.some((book) => bookKey(book) === key)).map((key) => `<label class="check-field muted"><input type="checkbox" data-training-book="${esc(key)}" checked><span>已不在库存：${esc(key)}（请取消选择）</span></label>`).join('')
  const empty = books.length ? `没有${TRAINING_BOOK_TIER_LABELS[tier]}技能卡。`
    : (game.legendBooks ?? []).length ? '没有可显示的技能卡。'
    : `还没有技能书（支持银、金、彩多种稀有度）。联赛比赛场上球员会随机掉落技能书，传奇挑战与巅峰之路也能获得。 <button class="link" data-nav="challenge">前往挑战 ${icon('right', 12)}</button>`
  const body = `${hiddenSaved ? '<p class="hint pad" role="status">旧配置中的本位置基础技能卡已从选择中移除，库存不受影响；请保存配置，或开始培养时保存。</p>' : ''}
    ${bookPresetPicker(player, [...selected])}
    ${filters}${!visible.length && (books.length || !missing) ? `<p class="muted pad">${empty}</p>` : ''}
    ${rows || missing ? `<div class="check-grid">${rows}${missing}</div>` : ''}
    ${books.length || missing || dirty ? `<div class="btn-row pad"><button class="btn small" data-action="training-books-save" data-player="${esc(player.id)}">保存当前配置</button><span class="muted small">${dirty ? '有未保存的修改；开始培养时也会保存' : '已保存，按球员分别记住'}</span></div>` : ''}`
  return panel(`装备技能卡 <small>${selected.size} / ${maxBooks}</small>`, `${basicList}${body}`, { flush: true, className: 'book-slot-panel' })
}

function bookLoadout(session: TrainingSession): string {
  const maxBooks = trainingMaxBooks(session)
  const names = (session.skillTeacherIds ?? []).map((id) => game.roster.find((player) => player.id === id)?.name).filter((name): name is string => !!name)
  const teachers = names.length ? `<p class="hint pad">本轮技能来源队友（随机最多 5 人）：${names.map(esc).join('、')}。只有当前仍参与培养的人可提供选项。</p>` : ''
  if (!session.books?.length) return panel(`本轮技能书槽 <small>0 / ${maxBooks}</small>`, `<p class="hint pad">本轮未装备技能卡；交流赛后仍可学习共同培养的队友或位置基础技能。</p>${teachers}`, { flush: true, className: 'book-slot-panel' })
  const rows = session.books.map((book) => {
    if (isPassiveTrainingBook(book.id)) {
      const used = legendStarTriggersUsed(session)
      return `<div class="row-line"><span>${bookTitle(bookName(book.id), book.tier)} <small class="muted">携带生效 · 不占技能槽</small></span><b>${used}/${LEGEND_STAR_MAX_TRIGGERS} 次</b></div>`
    }
    const check = canChooseTrainingBook(session.candidate, book)
    return `<div class="row-line"><span>${bookTitle(bookName(book.id), book.tier)} <small class="muted">${skillCategory(book.id) === 'auxiliary' ? '辅助槽' : '主技能槽'} · ${check.ok ? esc(bookRequirementText(book)) : esc(check.reason ?? '')}</small></span><b>${check.ok ? `${Math.round(bookLearnChance(session.candidate, book) * 100)}%` : '—'}</b></div>`
  }).join('')
  return panel(`本轮技能书槽 <small>${session.books.length} / ${maxBooks}</small>`, `<div class="rows">${rows}</div>${teachers}`, { flush: true, className: 'book-slot-panel' })
}

function renderTrainingStart(player: Player): string {
  const energy = currentEnergy(player, serverNow())
  const enough = energy >= TRAINING_ENERGY_COST
  const pendingConfirm = ui.trainingStartPendingPlayerId === player.id
  const base = { ...baseBuild(player) }
  const gk = player.positions.GK > 0
  const ceilingCa = caCeilingOf(effectiveClubCeilings(player, clubCeilingBonus(game) + legendCoachCeilingBonus(legendCoachClubId(game))), gk)
  const intangible = hiddenPotentialSummary(player)
  const seasonIndex = trainingSeasonIndex(game)
  const days = trainingDaysForSeason(seasonIndex)
  const slots = trainingActionsForSeason(seasonIndex)
  const daysHint = seasonIndex >= 3 ? `含第2季+5天、第3季+5天 · 第3周非比赛日国外特训 ×${OVERSEAS_CAMP_MULTIPLIER}` : seasonIndex === 2 ? '含第2季+5天（第3季再+5天+国外特训）' : '第2季+5天 · 第3季再+5天+国外特训'
  return `<div class="grid two">
    ${panel(esc(player.name), `
      <div class="tile-grid">
        ${tile('当前 CA', playerCA(player).toFixed(1), `原始 ${initialDisplayCA(player).toFixed(0)} · 上限 ${ceilingCa.toFixed(0)}`)}
        ${tile('无形天花板', intangible.label, intangible.strengths.length ? `突出：${intangible.strengths.map(k => attrLabel(k)).join('、')}` : '球商与精神潜力')}
        ${tile('本轮时长', `${days} 天 · ${slots} 时段`, daysHint)}
        ${tile('精力', String(Math.round(energy)), `开始消耗 ${TRAINING_ENERGY_COST}`)}
      </div>
      ${trainingPointsPicker(player)}
      <div class="btn-row">
        <button class="btn primary" data-action="start-training" data-player="${esc(player.id)}" ${enough && !pendingConfirm ? '' : 'disabled'}>${pendingConfirm ? '服务器确认中…' : enough ? `${icon('play', 14)}开始培养` : '精力不足，等待恢复'}</button>
        ${autoControls(player)}
      </div>
    `, { className: 'training-start', aside: playerPositionBadge(player) })}
    ${panel('培养起点：原始属性', `<div class="radar-pair">${attributeRadar(base, undefined, 208, true)}<div>${attrList({ ...base, attrBreakthroughCounts: player.attrBreakthroughCounts })}</div></div>`)}
  </div>
  ${bookPicker(player)}`
}

function attrList(player: Pick<Player, 'attrs' | 'positions' | 'attrBreakthroughCounts'>): string {
  return `<table class="dt plain"><tbody>${mainAttrs(player).map((key) => `<tr><td class="attr-name" style="--attr-color:${attrColor(key)}">${attrLabel(key)}</td><td class="num">${attrHeat(player.attrs[key])}</td><td class="num">${attrBreakthroughBadge(player, key)}</td></tr>`).join('')}</tbody></table>`
}

function renderTrainingPlayer(player: Player): string {
  if (isYouthTrainee(player)) return panel(`${esc(player.name)}${youthBadge(player)}`, `<p class="hint">在营青年继续培养基础能力，正式提拔后才能制作球员卡。</p><button class="btn primary" data-nav="youth">前往青训</button>`)
  const session = game.training[player.id]
  const candidate = game.candidates[player.id]
  if (!session && !candidate) return renderTrainingStart(player)
  const currentSession = session!
  const cand = candidate ?? currentSession.candidate
  const pendingEvent = currentSession.pendingEventId ? eventForSession(currentSession, currentSession.pendingEventId) : null
  const showAction = !pendingEvent && !currentSession.completed && !candidate
  return `
    ${trainingHeader(player, currentSession, cand)}
    ${renderTalentTrainingSnapshotNotice(player, currentSession)}
    ${currentSession.scheduleVersion === 1 ? trainingCalendar(currentSession) : ''}
    ${pendingEvent ? eventPanel(currentSession, pendingEvent) : ''}
    ${currentSession.completed || candidate ? candidatePanel(player, cand, currentSession) : ''}
    <div class="train-grid">
      <div class="train-main">
        ${showAction ? (currentSession.scheduleVersion === 1 ? calendarActionPanel(currentSession) : legacyActionPanel(currentSession)) : ''}
        ${panel(`行动日志 <small>${currentSession.log.length}</small>`, logList(currentSession, player), { flush: true })}
      </div>
      <div class="train-side">
        ${panel('当前与培养中', `
          <div class="radar-block">${attributeRadar(cand, player, 208, true)}
            <div class="legend radar-legend"><span class="legend-item"><i class="swatch radar-swatch-base"></i>当前</span><span class="legend-item"><i class="swatch radar-swatch-top"></i>培养中</span></div>
          </div>
          ${currentSession.completed || candidate ? '' : `${attrCompareTable(player, cand)}<div class="side-skills">${skillGroups(cand)}</div>`}
        `, { aside: `<span class="muted small">CA ${playerCA(player).toFixed(1)} → ${playerCA(cand).toFixed(1)}</span>` })}
        ${bookLoadout(currentSession)}
        ${currentSession.scheduleVersion === 1 && currentSession.exchangeMatches?.length ? panel('交流赛记录', `<div class="rows">${currentSession.exchangeMatches.map((match) => `<div class="row-line"><span>第 ${match.week} 周 · ${esc(match.opponentName)}${match.ownRating !== undefined ? ` <small class="muted">RANK ${match.ownRating} 对 ${match.opponentRating}</small>` : ''}</span><b>${match.homeScore}:${match.awayScore}</b><span class="form f-${match.result === 'win' ? 'W' : match.result === 'loss' ? 'L' : 'D'}">${{ win: '胜', draw: '平', loss: '负' }[match.result]}</span></div>`).join('')}</div>`, { flush: true }) : ''}
      </div>
    </div>
  `
}

function trainingHeader(current: Player, session: TrainingSession, cand: Player): string {
  const fatigue = Math.round(session.fatigue)
  const stamina = 100 - fatigue
  const total = trainingActionsTotal(session)
  const route = session.routeId ? `${ROUTE_LABELS[session.routeId]} · ${session.routePoints}/2` : '未选择路线'
  const routeTip = session.routeId ? ` title="${esc(`球风烙印：${ROUTE_EFFECT_DESC[session.routeId]}`)}"` : ''
  const eventP = eventChance(session, session.action + 1)
  const quality = trainingQualityChances(session)
  const currentAction = Math.min(total, session.action + 1)
  const campNow = !session.completed && isOverseasCampAction(session, currentAction)
  const when = session.scheduleVersion === 1
    ? (() => { const date = trainingDate(currentAction); return `第 ${date.week} 周 · ${date.dayLabel} ${date.slot}` })()
    : `第 ${weekOfAction(Math.max(1, session.action))} 周`
  return `<section class="train-head">
    <div class="train-lead">
      <div class="train-id">
        ${playerPortrait(current, 50)}
        ${playerPositionBadge(current)}
        <div>
          <h2>${esc(current.name)} <small>${esc(current.enName)}</small>${campNow ? ` ${tag(`国外特训 ×${OVERSEAS_CAMP_MULTIPLIER}`, 'gold')}` : ''}</h2>
          <p class="muted small">${when} · 行动 ${session.action}/${total} · ${traitLabel(current.traitId)} · 无形天花板：${esc(hiddenPotentialSummary(current).label)} · <span${routeTip}>${esc(route)}</span></p>
        </div>
      </div>
      ${autoControls(current)}
    </div>
    <p class="hint">本轮培养点投入 ${esc(String(session.qualityBonusPoints ?? 0))} · ${session.legendCoachClubId ? '通用' : '当前'}品质概率：失败 ${pct(quality.failure, 2)} / 一般 ${pct(quality.plain, 2)} / 成功 ${pct(quality.success, 2)} / 大成功 ${pct(quality.great, 2)} / 完美 ${pct(quality.perfect, 2)}</p>
    <div class="train-stats">
      <div class="stat-box"><span>当前 CA</span><b>${playerCA(current).toFixed(1)}</b></div>
      <div class="stat-box"><span>培养中 CA</span><b>${playerCA(cand).toFixed(1)}</b><small class="${playerCA(cand) >= playerCA(current) ? 'up' : 'down'}">${caDelta(current, cand)} · 上限 ${Math.round(caCeilingOf(effectiveTrainingCeilings(session), current.positions.GK > 0))}</small></div>
      <div class="stat-box"><span>训练体力</span>${meter(stamina)}</div>
      ${(session.cupCeilingBonus ?? 0) > 0 ? `<div class="stat-box"><span>上限加成</span><b>+${session.cupCeilingBonus}</b></div>` : ''}
      <div class="stat-box"><span>剩余精力</span>${meter(currentEnergy(current, serverNow()))}</div>
      <div class="stat-box"><span>下次事件</span><b>${session.action >= total ? '—' : pct(eventP)}</b></div>
    </div>
    <div class="train-progress" role="progressbar" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${session.action}"><i style="width:${((session.action / total) * 100).toFixed(1)}%"></i></div>
  </section>`
}

/** 培养日历（15 / 20 / 25 天）：一周 7 列，每天上午/下午两格；已完成格显示实际项目与品质。 */
function trainingCalendar(session: TrainingSession): string {
  const total = trainingActionsTotal(session)
  const hasCamp = total >= OVERSEAS_CAMP_MIN_ACTIONS
  const actionLog = new Map<number, TrainingLogEntry>()
  const eventActions = new Set<number>()
  for (const entry of session.log) {
    if (entry.kind === 'action') actionLog.set(entry.action, entry)
    if (entry.kind === 'event') eventActions.add(entry.action)
  }
  const weeks = Math.ceil(total / 14)
  const fixedLabel = (action: number, day: number, slot: number) => (day === 1 && slot === 0 ? '交流赛' : day === 5 ? (slot === 0 ? '队内比赛' : '休整') : isOverseasCampAction(session, action) ? '国外特训' : '')
  const cell = (action: number, day: number, slot: number) => {
    if (action > total) return '<div class="cal-slot none"></div>'
    const entry = actionLog.get(action)
    const done = action <= session.action
    const current = !session.completed && action === session.action + 1
    const camp = isOverseasCampAction(session, action)
    const match = entry ? /^(.+?)（(.+)）$/.exec(entry.title) : null
    const label = entry ? match?.[1] ?? entry.title : fixedLabel(action, day, slot)
    const quality = match?.[2] ?? ''
    const qualityClass = quality === '完美成功' ? 'q-perfect' : quality === '大成功' ? 'q-great' : quality === '一般' ? 'q-plain' : ''
    const tipBase = entry ? entry.title : current ? '当前时段' : label
    const tip = camp ? `${tipBase ? `${tipBase} · ` : ''}国外特训（仅训练属性 ×${OVERSEAS_CAMP_MULTIPLIER}）` : tipBase
    return `<div class="cal-slot ${camp ? 'camp' : ''} ${done ? 'done' : ''} ${current ? 'current' : ''} ${qualityClass}" title="${esc(tip)}">
      <span>${esc(label) || (current ? '当前' : '')}</span>${eventActions.has(action) ? '<i class="cal-event" title="触发事件"></i>' : ''}
    </div>`
  }
  const rows: string[] = []
  for (let week = 1; week <= weeks; week++) {
    const start = (week - 1) * 14
    if (start >= total) break
    rows.push(`<div class="cal-week"><span class="cal-week-label">第 ${week} 周</span>${DAY_LABELS.map((_, dayIndex) => {
      const am = start + dayIndex * 2 + 1
      if (am > total) return '<div class="cal-day none"></div>'
      return `<div class="cal-day">${cell(am, dayIndex + 1, 0)}${cell(am + 1, dayIndex + 1, 1)}</div>`
    }).join('')}</div>`)
  }
  return panel('培养日历', `<div class="calendar">
      <div class="cal-week cal-head"><span class="cal-week-label"></span>${DAY_LABELS.map((label) => `<span>${label}</span>`).join('')}</div>
      ${rows.join('')}
    </div>
    <div class="legend cal-legend">
      <span class="legend-item"><i class="swatch cal-swatch-done"></i>已完成</span>
      ${hasCamp ? `<span class="legend-item"><i class="swatch cal-swatch-camp"></i>国外特训 ×${OVERSEAS_CAMP_MULTIPLIER}</span>` : ''}
      <span class="legend-item"><i class="swatch cal-swatch-great"></i>大成功</span>
      <span class="legend-item"><i class="swatch cal-swatch-perfect"></i>完美成功</span>
      <span class="legend-item"><i class="swatch cal-swatch-current"></i>当前时段</span>
      <span class="legend-item"><i class="cal-event static"></i>触发事件</span>
    </div>`, { aside: '<span class="muted small">每格上为上午、下为下午</span>' })
}

function logList(session: TrainingSession, player: Player): string {
  const gk = player.positions.GK > 0
  return `<div class="log">${session.log.slice(-24).reverse().map((entry) => `
    <div class="log-row log-${entry.kind}">
      <div class="log-head"><b>${esc(entry.title)}</b><span class="muted small">行动 ${entry.action} · 第 ${entry.week} 周${entry.fatigue ? ` · 训练体力 ${entry.fatigue > 0 ? '-' : '+'}${Math.abs(entry.fatigue)}` : ''}</span></div>
      <p>${esc(trainingLogText(entry, gk))}</p>
      ${entry.gains ? `<div class="gains">${gainText(entry.gains, gk)}</div>` : ''}
    </div>`).join('')}</div>`
}

function previewBox(session: TrainingSession, plan: ReturnType<typeof planTraining>, isGk: boolean): string {
  const stamina = 100 - session.fatigue
  const failP = failureChance(stamina)
  const riskAction = plan.fatigue > 0 || Object.keys(plan.gains).length > 0
  return `<div class="preview">
    <div class="preview-grid">
      <div class="preview-cell wide"><span>属性成长</span><b class="${gainText(plan.gains, isGk) ? 'up' : ''}">${gainHtml(plan.gains, isGk) || '—'}</b></div>
      <div class="preview-cell"><span>CA</span><b>${displayCA(plan.caBefore).toFixed(1)} → ${displayCA(plan.caAfter).toFixed(1)}</b></div>
      <div class="preview-cell training-stamina-preview"><span>训练体力</span><b>${stamina} → ${100 - Math.max(0, Math.min(100, session.fatigue + plan.fatigue))}</b></div>
    </div>
    ${riskAction && failP > 0 ? `<p class="warn-text small">体力偏低（≤30）：当前失败率 ${pct(failP, 0)}，且无法触发大成功/完美成功，建议先恢复。</p>` : ''}
    ${plan.note ? `<p class="hint">${esc(plan.note)}</p>` : ''}
  </div>`
}

/** 这个选项上有哪些陪练（每个时段 6 人随机分到各个选项）。 */
function optionPartners(session: TrainingSession, optionId: string): Player[] {
  return (partnerAssignment(session)[optionId] ?? [])
    .map((id) => game.roster.find((item) => item.id === id))
    .filter((item): item is Player => !!item)
}

function optionPartnerList(session: TrainingSession, optionId: string): string {
  if (!session.partnerIds?.length) return ''
  const players = optionPartners(session, optionId)
  return `<div class="training-teammates"><span class="field-title">本项陪练 ${players.length}/${session.partnerIds.length}</span>
    <div class="check-grid">${players.map((mate) => `<span class="check-field muted"><span>${playerPositionBadge(mate)} ${esc(mate.name)}</span></span>`).join('') || '<span class="muted small">无</span>'}</div>
  </div>`
}

/** 小队模式：显示固定阵容，不能再临时勾人。 */
function squadRoster(session: TrainingSession): string {
  const ids = session.partnerIds ?? []
  if (!ids.length) return ''
  const players = ids.map((id) => game.roster.find((item) => item.id === id)).filter((item): item is Player => !!item)
  return `<div class="training-teammates"><span class="field-title">陪练队友（整轮固定，只给主角加成长）</span>
    <div class="check-grid">${players.map((mate) => `<span class="check-field muted"><span>${playerPositionBadge(mate)} ${esc(mate.name)}</span></span>`).join('')}</div>
  </div>`
}

function teammatePicker(teammates: Player[]): string {
  return `<div class="training-teammates"><span class="field-title">共同训练队友</span>
    <div class="check-grid">${teammates.map((mate) => `<label class="check-field"><input type="checkbox" data-training-teammate="${esc(mate.id)}" value="${esc(mate.id)}" ${ui.trainingTeammateIds.includes(mate.id) ? 'checked' : ''}><span>${esc(mate.name)} · 体力 ${Math.round(100 - game.training[mate.id].fatigue)}</span></label>`).join('') || '<span class="muted small">暂无可选队友。</span>'}</div>
  </div>`
}

function pickTrainablePosition(session: TrainingSession, isGk: boolean, current: Position | DetailedPosition): DetailedPosition {
  if (isGk) return 'GK'
  const choices: readonly DetailedPosition[] = DETAILED_POSITIONS.filter(pos => pos !== 'GK')
  if (isDetailedPosition(current) && choices.includes(current) && detailedPositionValue(session.candidate, current) < 100) return current
  return choices.find(pos => detailedPositionValue(session.candidate, pos) < 100) ?? 'CMF'
}

function positionField(session: TrainingSession, isGk: boolean): string {
  if (isGk) {
    const val = Math.round(detailedPositionValue(session.candidate, 'GK'))
    const maxed = val >= 100
    return `<div class="form-row"><label for="training-position">位置</label><select id="training-position"><option value="GK" ${ui.trainingPosition === 'GK' ? 'selected' : ''} ${maxed ? 'disabled' : ''}>${DETAILED_POSITION_LABELS.GK}（GK）· 当前 ${val}${maxed ? '（已满）' : ''}</option></select></div>`
  }
  const groups = POSITION_LINES.filter((line) => line !== 'GK').map((line) => {
    const opts = POSITIONS_BY_LINE[line].map((pos) => {
      const val = Math.round(detailedPositionValue(session.candidate, pos))
      const maxed = val >= 100
      return `<option value="${pos}" ${ui.trainingPosition === pos ? 'selected' : ''} ${maxed ? 'disabled' : ''}>${DETAILED_POSITION_LABELS[pos]}（${pos}）· 当前 ${val}${maxed ? '（已满）' : ''}</option>`
    }).join('')
    return `<optgroup label="${POSITION_LINE_LABELS[line]}">${opts}</optgroup>`
  }).join('')
  return `<div class="form-row"><label for="training-position">位置</label><select id="training-position">${groups}</select></div>`
}

/** 选项按钮上的陪练人数徽标，悬停看名字。 */
function activityMates(session: TrainingSession, optionId: string): string {
  const players = optionPartners(session, optionId)
  if (!players.length) return ''
  return `<span class="act-mates" title="${esc(`陪练：${players.map((mate) => mate.name).join('、')}`)}">${players.length}</span>`
}

/** 恢复上站着陪练时，显示加成后的恢复量。 */
function activityStamina(session: TrainingSession, item: { id: string; stamina: string; noRecovery?: boolean }): string {
  if (item.id !== 'rest' || item.noRecovery) return item.stamina
  return `+${30 + REST_PARTNER_RECOVERY * optionPartners(session, item.id).length}`
}

function calendarActionPanel(session: TrainingSession): string {
  const options = trainingOptions(session)
  const selected = options.find((item) => item.id === ui.trainingActivity) ?? options[0]
  if (!selected) return panel('本次行动', '<p class="muted">当前没有可用行动。</p>')
  ui.trainingActivity = selected.id as TrainingActivityId
  const isGk = session.candidate.positions.GK > 0
  if (selected.parameters === 'position') {
    ui.trainingPosition = pickTrainablePosition(session, isGk, ui.trainingPosition)
  }
  const request = buildTrainingRequest()
  const preview = previewTraining(game, session.playerId, request, true)
  const plan = preview.plan
  const date = trainingDate(session.action + 1)
  const camp = isOverseasCampAction(session, session.action + 1)
  const lowMood = date.day <= 3 && (session.lowMoodWeeks ?? []).includes(date.week)
  const teammates = eligibleTrainingTeammates(session)
  return panel(`第 ${date.week} 周 · ${date.dayLabel} ${date.slot}${camp ? ` · 国外特训 ×${OVERSEAS_CAMP_MULTIPLIER}` : ''}`, `<div class="action-layout">
      <div class="activity-list" role="group" aria-label="训练项目">
        ${options.map((item) => `<button class="activity ${item.id === selected.id ? 'active' : ''}" style="--act-color:${activityColor(isGk ? item.goalkeeperGains ?? item.gains : item.gains, isGk)}" data-training-activity="${esc(item.id)}"><b>${esc(item.label)}</b><span class="act-right">${activityMates(session, item.id)}<small class="${item.stamina.startsWith('+') ? 'up' : 'muted'}">${esc(activityStamina(session, item))}</small></span></button>`).join('')}
      </div>
      <div class="action-detail">
        <p class="action-desc small">${fmRich(selected.desc)}</p>
        ${camp ? `<p class="camp-hint small">国外特训：本时段常规训练属性成长 ×${OVERSEAS_CAMP_MULTIPLIER}（事件不翻倍）。</p>` : ''}
        ${lowMood ? '<p class="warn-text small">低落情绪：本周一至周三成长 -50%。</p>' : ''}
        ${selected.parameters === 'position' ? positionField(session, isGk) : ''}
        ${session.partnerIds?.length ? optionPartnerList(session, selected.id) : selected.group ? teammatePicker(teammates) : ''}
        ${plan ? previewBox(session, plan as ReturnType<typeof planTraining>, isGk) : ''}
        ${preview.error ? `<p class="warn-text training-error small" role="alert">${esc(preview.error)}</p>` : ''}
        <button class="btn primary wide" data-action="training-execute" ${preview.error || !plan ? 'disabled' : ''}>${preview.error || !plan ? '无法执行' : `${icon('play', 14)}执行行动`}</button>
      </div>
    </div>`, { aside: `<span class="muted small">行动 ${session.action + 1}/${trainingActionsTotal(session)}</span>`, className: 'action-panel' })
}

function legacyActionPanel(session: TrainingSession): string {
  const isGk = session.candidate.positions.GK > 0
  if (ui.trainingKind === 'drill' && !mainAttrsFor(isGk).includes(ui.trainingAttr)) ui.trainingAttr = 'passing'
  if (ui.trainingKind === 'position') {
    ui.trainingPosition = pickTrainablePosition(session, isGk, ui.trainingPosition)
  }
  const request = buildTrainingRequest()
  const preview = previewTraining(game, session.playerId, request, true)
  const plan = preview.plan ?? planTraining(session, request, undefined, 0, true)
  const error = preview.error
  const teammates = eligibleTrainingTeammates(session)
  const groupAction = ui.trainingKind === 'drill' || ui.trainingKind === 'combo' || ui.trainingKind === 'match'
  const staminaText = (id: string) => (id === 'rest' ? '+30' : id === 'mentor' ? '+5' : `-${id === 'drill' ? 12 : id === 'combo' ? 16 : id === 'match' ? 25 : 8}`)
  return panel('本次行动', `<div class="action-layout">
      <div class="activity-list" role="group" aria-label="训练项目">
        ${TRAINING_ACTION_INFO.map((item) => `<button class="activity ${ui.trainingKind === item.id ? 'active' : ''}" data-training-kind="${item.id}"><b>${item.label}</b><small class="${staminaText(item.id).startsWith('+') ? 'up' : 'muted'}">${staminaText(item.id)}</small></button>`).join('')}
      </div>
      <div class="action-detail">
        ${ui.trainingKind === 'drill' ? `<div class="attr-picker">${mainAttrsFor(isGk).map((key) => `<button class="attr-chip ${ui.trainingAttr === key ? 'active' : ''}" data-training-attr="${key}"><span>${attrLabel(key)}</span><b>${attrValue(session.candidate, key).toFixed(0)}</b></button>`).join('')}</div>` : ''}
        ${ui.trainingKind === 'combo' ? `<div class="seg"><button class="${ui.trainingCombo === 'attack' ? 'active' : ''}" data-training-combo="attack">进攻配合</button><button class="${ui.trainingCombo === 'defense' ? 'active' : ''}" data-training-combo="defense">防守配合</button></div>` : ''}
        ${ui.trainingKind === 'position' ? positionField(session, isGk) : ''}
        ${ui.trainingKind === 'protection' ? `<div class="form-row"><label for="training-protection">防护方向</label><select id="training-protection"><option value="prevention" ${ui.trainingProtection === 'prevention' ? 'selected' : ''}>伤病预防</option><option value="resilience" ${ui.trainingProtection === 'resilience' ? 'selected' : ''}>伤病韧性</option></select></div>` : ''}
        ${session.partnerIds?.length ? squadRoster(session) : groupAction ? teammatePicker(teammates) : ''}
        ${previewBox(session, plan, isGk)}
        ${error ? `<p class="warn-text training-error small" role="alert">${esc(error)}</p>` : ''}
        <button class="btn primary wide" data-action="training-execute" ${error ? 'disabled' : ''}>${error ? '无法执行' : `${icon('play', 14)}执行行动`}</button>
      </div>
    </div>`, { aside: `<span class="muted small">行动 ${session.action + 1}/${trainingActionsTotal(session)}</span>`, className: 'action-panel' })
}

function eventPanel(session: TrainingSession, event: NonNullable<ReturnType<typeof eventById>>): string {
  const isGk = session.candidate.positions.GK > 0
  const isRainbow = event.rarity === 'rainbow'
  return panel(esc(event.title), `
    <p class="event-text">${fmRich(event.text, { people: [session.candidate.name] })}</p>
    <div class="options">
      ${event.options.map((option) => {
        const choice = option.trainingSkill
        const inherit = option.rainbowInherit
        const p = inherit ? 1 : choice ? trainingSkillChance(session, choice) : option.book ? bookLearnChance(session.candidate, option.book) : option.branch ? branchProbability(session, option.branch.check, option.branch.p) : undefined
        const replaceTarget = choice?.id ?? (inherit && !session.candidate.skills.includes(inherit.skill) ? inherit.skill : undefined)
        const replaceable = replaceTarget && !canLearnSkill(session.candidate.skills, replaceTarget) ? session.candidate.skills.filter((id) => skillCategory(id) === skillCategory(replaceTarget)).sort((a, b) => TIER_ORDER[getSkillTier(session.candidate, a)] - TIER_ORDER[getSkillTier(session.candidate, b)]) : []
        const saved = ui.trainingEventReplacements[option.id]
        const replacement = saved && replaceable.includes(saved) ? saved : replaceable[0]
        const select = replacement ? `<label class="field-inline"><span>槽位已满，成功后替换</span><select data-event-replace="${esc(option.id)}">${replaceable.map((id) => `<option value="${esc(id)}" ${id === replacement ? 'selected' : ''}>${esc(skillName(id))} · ${{ silver: '银', gold: '金', rainbow: '彩' }[getSkillTier(session.candidate, id)]}</option>`).join('')}</select></label>` : ''
        const hintText = choice || inherit || isRainbow || option.effect?.flatAttrs ? option.hint : displayEventHint(option.hint, isGk, eventGrowthScale(session))
        const optionHeadHtml = choice?.source === 'book'
          ? bookTitle(SKILLS[choice.id].name, choice.tier)
          : option.book
            ? bookTitle(bookName(option.book.id), option.book.tier)
            : `<b>${esc(option.label)}</b>`
        return `<div class="skill-choice"><button class="option${isRainbow ? ' option-rainbow' : ''}" data-action="event-option" data-option="${esc(option.id)}">
          <span class="option-head">${optionHeadHtml}${p !== undefined ? `<span class="prob">${inherit ? '必成' : choice || option.book ? '成功率' : esc(option.branch?.chanceText ?? '成功率')} ${pct(p, 0)}</span>` : ''}</span>
          <span class="option-hint">${fmRich(hintText)}</span>
          ${choice ? `<span class="option-hint">${esc(skillEffectText(choice.id, choice.source === 'book' ? choice.tier : choice.source === 'teammate' ? getSkillTier(choice.mentor, choice.id) : 'silver'))}</span>` : ''}
          ${inherit ? `<span class="option-hint">${esc(skillEffectText(inherit.skill, 'rainbow'))}</span>` : ''}
          ${option.branch ? `<span class="branch-preview"><span class="up">成功：${fmRich(option.branch.success.text ?? '')}</span><span class="down">失败：${fmRich(option.branch.failure.text ?? '')}</span></span>` : choice || option.book ? `<span class="branch-preview"><span class="up">成功：学会技能${replacement ? '并替换所选技能' : ''}</span><span class="down">失败：保留原技能和技能书</span></span>` : ''}
        </button>${select}</div>`
      }).join('')}
    </div>
  `, {
    className: isRainbow ? 'event-panel event-rainbow' : 'event-panel',
    aside: isRainbow
      ? tag('彩色事件 · 传奇之星', 'skill-rainbow')
      : tag(event.category === 'mainline' ? '主线' : event.category === 'chain' ? `事件链 ${event.stage}/3` : '训练事件', event.category === 'mainline' ? 'gold' : ''),
  })
}

function candidatePanel(current: Player, cand: Player, session: TrainingSession): string {
  const card = playerCards(game, current.id).find((item) => item.id === session.cardId)
  return panel(`新球员卡${card ? ` · ${esc(cardName(card))}` : ''}`, `
    <p>本轮培养已结束，新卡已进入库存。现在换上，还是先留在库存？换卡不影响体能和精力。</p>
    <div class="candidate-layout">
      <div>${attrCompareTable(current, cand)}</div>
      <div class="candidate-side">
        <div class="tile-grid">
          ${tile('CA', `${playerCA(current).toFixed(1)} → ${playerCA(cand).toFixed(1)}`, caDelta(current, cand))}
          ${tile('球风路线', session.routeId ? esc(ROUTE_LABELS[session.routeId]) : '未选择', session.routeId ? esc(ROUTE_EFFECT_DESC[session.routeId]) : '未锁定专属球风烙印')}
        </div>
        ${skillGroups(cand)}
      </div>
    </div>
    <div class="btn-row">
      <button class="btn primary" data-action="confirm-candidate" data-player="${esc(current.id)}" ${game.activeMatch ? 'disabled title="比赛进行中不能换卡"' : ''}>${icon('check', 14)}装备新卡</button>
      <button class="btn" data-action="keep-candidate" data-player="${esc(current.id)}">留在库存</button>
      <button class="btn ghost" data-action="discard-candidate" data-player="${esc(current.id)}">丢弃这张卡</button>
    </div>
  `, { className: 'candidate-panel', aside: tag('已入库', 'good') })
}

