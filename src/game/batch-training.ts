import type { GameState, LegendBook, Player, PlayerCard, Position, TrainingSession } from './types.ts'
import { caOf } from './ca.ts'
import { cardsOf, untrainedPlayer } from './cards.ts'
import { currentEnergy } from './energy.ts'
import { isYouthTrainee } from './youth.ts'
import { TRAINING_ENERGY_COST, TRAINING_POINT_TIERS, trainingActionsTotal } from './training.ts'
import { autoTrainingConfig, autoTrainingStep, maxTrainingBooks, trainingBookLoadout } from './actions.ts'
import { basicSkillsFor } from './data/skills.ts'
import { bookKey, upgradeTrainingBookKeys } from './legend-books.ts'
import { canChooseTrainingBook } from './legend-learning.ts'
import { trainingBookPresets } from './training-book-presets.ts'
import { saveGame } from './state.ts'

/** 每培养好一名球员的一轮需要等待的串行时长（毫秒），非瞬间完成。 */
export const BATCH_ROUND_DURATION_MS = 4000
/** 串行推进的刷新步长（毫秒）。 */
export const BATCH_TICK_MS = 200
/** 联机批量培养遇到可恢复瞬断/版本滞后错误时的有限退避重试间隔（毫秒）。 */
export const BATCH_ONLINE_RETRY_DELAYS_MS = [600, 1500, 3000] as const
/** 快捷自动分解 CA 阈值预设。 */
export const BATCH_RECYCLE_PRESETS = [500, 650, 800, 1000] as const
/** 单名球员快捷培养次数选项。 */
export const BATCH_ROUND_OPTIONS: readonly BatchRoundsSetting[] = ['max', 1, 2, 3, 4, 5]

export type BatchRoundsSetting = 'max' | number
export type BatchPointsSetting = 0 | 10 | 20 | 30

export type BatchPlayerConfig = {
  selected: boolean
  /** 'max' 表示培养到精力不足为止；正整数表示最多培养 N 次。 */
  rounds: BatchRoundsSetting
  /** 该球员每轮消耗的共享培养点（0 / 10 / 20 / 30）。 */
  points: BatchPointsSetting
}

export type BatchRecycleRule = {
  enabled: boolean
  /** 新产出球员卡 CA 低于此值时自动分解（不含已装备和已锁定卡）。 */
  maxCa: number
}

export type BatchRoundResult = {
  round: number
  cardId: string
  cardName: string
  ca: number
  pointsSpent: number
  recycled: boolean
  recyclePoints: number
  note?: string
}

export type BatchEntryStatus = 'pending' | 'running' | 'done' | 'skipped' | 'stopped'

export type BatchQueueEntry = {
  playerId: string
  playerName: string
  pos: Position
  plannedRounds: BatchRoundsSetting
  estimatedRounds: number
  pointsPerRound: BatchPointsSetting
  bookKeys: string[]
  completedRounds: number
  status: BatchEntryStatus
  /** 当前轮已走过的串行耗时（暂停时冻结，恢复时接着走）。 */
  roundElapsedMs: number
  currentAction: number
  currentActionTotal: number
  results: BatchRoundResult[]
  note?: string
}

export type BatchRunStatus = 'running' | 'paused' | 'done'
export type BatchListFilter = 'all' | 'done' | 'running' | 'pending'

export type BatchRunState = {
  id: number
  status: BatchRunStatus
  /** 默认收起为小进度条；用户可随时展开全部列表。 */
  expanded: boolean
  filter: BatchListFilter
  recycleRule: BatchRecycleRule
  roundDurationMs: number
  entries: BatchQueueEntry[]
  activeIndex: number
  completedRounds: number
  keptCount: number
  recycledCount: number
  recyclePointsGained: number
  pointsSpentTotal: number
  startedAt: number
  finishedAt?: number
  pauseReason?: string
}

const POS_ORDER: readonly Position[] = ['GK', 'CB', 'W', 'CM', 'ST']

function primaryPosOf(player: Pick<Player, 'positions'>): Position {
  return POS_ORDER.reduce((best, pos) => (player.positions[pos] > player.positions[best] ? pos : best), 'CM' as Position)
}

export function defaultBatchPlayerConfig(): BatchPlayerConfig {
  return { selected: false, rounds: 'max', points: 0 }
}

export function normalizeBatchRounds(value: unknown): BatchRoundsSetting {
  if (value === 'max') return 'max'
  const num = Number(value)
  if (!Number.isFinite(num)) return 'max'
  return Math.max(1, Math.min(20, Math.floor(num)))
}

export function normalizeBatchPoints(value: unknown): BatchPointsSetting {
  const num = Number(value)
  const hit = TRAINING_POINT_TIERS.find((tier) => tier.points === num)
  return (hit?.points ?? 0) as BatchPointsSetting
}

export function normalizeRecycleRule(rule: BatchRecycleRule): BatchRecycleRule {
  const num = Number(rule.maxCa)
  const maxCa = Number.isFinite(num) ? Math.max(100, Math.min(2000, Math.round(num))) : 500
  return { enabled: !!rule.enabled, maxCa }
}

/** 可参与批量制作球员卡的阵容球员（排除未提拔青训营学员），按当前 CA 降序。 */
export function eligibleBatchPlayers(game: GameState): Player[] {
  return game.roster
    .filter((player) => !isYouthTrainee(player))
    .sort((a, b) => caOf(b.attrs, b.positions.GK > 0) - caOf(a.attrs, a.positions.GK > 0))
}

export function hasUnfinishedTrainingSession(game: GameState, playerId: string): boolean {
  const session = game.training[playerId]
  return !!session && !session.completed && !game.candidates[playerId]
}

/** 开始新批量前会终止旧培养，预计次数只计算当前精力能新开的轮次。 */
export function affordableNewRoundsForPlayer(player: Player, now: number): number {
  return Math.floor(Math.max(0, currentEnergy(player, now)) / TRAINING_ENERGY_COST)
}

/** 包括未完成培养，用于支持接续已有课程的 Agent 接口。 */
export function affordableRoundsForPlayer(game: GameState, player: Player, now: number): number {
  return affordableNewRoundsForPlayer(player, now) + (hasUnfinishedTrainingSession(game, player.id) ? 1 : 0)
}

/** 确认窗口展示的未完成培养快照，用于防止误终止确认后新开的培养。 */
export type BatchUnfinishedTraining = {
  playerId: string
  seed: number | null
  startedAt: number | null
  action: number
  pendingEventId: string | null
}

export function unfinishedTrainingSnapshot(game: GameState): BatchUnfinishedTraining[] {
  return Object.entries(game.training ?? {})
    .filter(([, session]) => !!session && !session.completed)
    .map(([playerId, session]) => ({
      playerId,
      seed: session.seed ?? null,
      startedAt: session.startedAt ?? null,
      action: session.action,
      pendingEventId: session.pendingEventId ?? null,
    }))
    .sort((a, b) => a.playerId.localeCompare(b.playerId))
}

/** 只终止确认过且仍完全匹配的未完成培养；完成的结果和库存卡一律保留。 */
export function cancelUnfinishedTraining(game: GameState, expected: unknown): { ok: boolean; error?: string } {
  if (!Array.isArray(expected) || expected.some((item) => !item || typeof item !== 'object' || Array.isArray(item) ||
      typeof item.playerId !== 'string' || (typeof item.seed !== 'number' && item.seed !== null) ||
      (typeof item.startedAt !== 'number' && item.startedAt !== null) || !Number.isSafeInteger(item.action) ||
      (typeof item.pendingEventId !== 'string' && item.pendingEventId !== null))) {
    return { ok: false, error: '培养确认清单无效，请重新确认。' }
  }
  const actual = unfinishedTrainingSnapshot(game)
  const confirmed = expected.map(({ playerId, seed, startedAt, action, pendingEventId }) => ({ playerId, seed, startedAt, action, pendingEventId }))
    .sort((a, b) => a.playerId.localeCompare(b.playerId))
  if (JSON.stringify(actual) !== JSON.stringify(confirmed)) return { ok: false, error: '培养状态已变化，请重新确认。' }
  if (actual.some(({ playerId }) => !!game.candidates?.[playerId])) {
    return { ok: false, error: '培养结果状态异常，请先检查单人培养结果后再开始批量培养。' }
  }
  for (const { playerId } of actual) {
    const config = autoTrainingConfig(game, playerId)
    if (config.autopilot) game.trainingAutoByPlayer = { ...(game.trainingAutoByPlayer ?? {}), [playerId]: { ...config, autopilot: false } }
    delete game.training[playerId]
  }
  return { ok: true }
}

export function plannedRoundsEstimate(game: GameState, player: Player, setting: BatchRoundsSetting, now: number): number {
  const affordable = affordableNewRoundsForPlayer(player, now)
  if (setting === 'max') return affordable
  return Math.min(setting, affordable)
}

export function batchConfigFor(configs: Record<string, BatchPlayerConfig>, playerId: string): BatchPlayerConfig {
  return configs[playerId] ?? defaultBatchPlayerConfig()
}

export type BatchPlanSummary = {
  selectedCount: number
  trainablePlayerCount: number
  estimatedRounds: number
  estimatedPoints: number
}

export function estimateBatchPlan(
  game: GameState,
  configs: Record<string, BatchPlayerConfig>,
  now: number,
): BatchPlanSummary {
  let selectedCount = 0
  let trainablePlayerCount = 0
  let estimatedRounds = 0
  let estimatedPoints = 0
  for (const player of eligibleBatchPlayers(game)) {
    const cfg = batchConfigFor(configs, player.id)
    if (!cfg.selected) continue
    selectedCount += 1
    const rounds = plannedRoundsEstimate(game, player, cfg.rounds, now)
    if (rounds > 0) trainablePlayerCount += 1
    estimatedRounds += rounds
    estimatedPoints += rounds * cfg.points
  }
  return { selectedCount, trainablePlayerCount, estimatedRounds, estimatedPoints }
}

/** 共享培养点余额不足设定档位时，自动降档到当前可支付的最高档（最低 0 点）。 */
export function resolveEffectiveBatchPoints(desired: BatchPointsSetting, availablePoints: number): BatchPointsSetting {
  if (desired <= 0) return 0
  const balance = Math.max(0, Math.floor(availablePoints))
  let best: BatchPointsSetting = 0
  for (const tier of TRAINING_POINT_TIERS) {
    if (tier.points <= desired && tier.points <= balance) best = tier.points as BatchPointsSetting
  }
  return best
}

export function cardDisplayCA(card: Pick<PlayerCard, 'attrs' | 'positions'>): number {
  return caOf(card.attrs, card.positions.GK > 0)
}

/** 仅对刚结算入库、未锁定、未装备且不在 pending 中的新卡执行 CA 阈值自动分解判断。 */
export function shouldAutoRecycleCard(
  game: GameState,
  card: PlayerCard | undefined,
  rule: BatchRecycleRule,
): boolean {
  if (!rule.enabled || !card) return false
  if (card.recycleLocked) return false
  if (game.roster.some((player) => player.equippedCardId === card.id)) return false
  if (game.training[card.playerId]?.cardId === card.id) return false
  return cardDisplayCA(card) < rule.maxCa
}

export function createBatchRun(
  game: GameState,
  configs: Record<string, BatchPlayerConfig>,
  recycleRule: BatchRecycleRule,
  now: number,
  options?: {
    runId?: number
    roundDurationMs?: number
    bookKeysFor?: (playerId: string) => string[]
  },
): { ok: true; run: BatchRunState } | { ok: false; error: string } {
  const players = eligibleBatchPlayers(game)
  const selected = players.filter((player) => batchConfigFor(configs, player.id).selected)
  if (selected.length === 0) {
    return { ok: false, error: '请先至少选择一名球员再开始批量培养。' }
  }
  const normalizedRule = normalizeRecycleRule(recycleRule)
  const roundDurationMs = Math.max(200, Math.round(options?.roundDurationMs ?? BATCH_ROUND_DURATION_MS))
  const entries: BatchQueueEntry[] = selected.map((player) => {
    const cfg = batchConfigFor(configs, player.id)
    const planned = normalizeBatchRounds(cfg.rounds)
    const affordable = affordableNewRoundsForPlayer(player, now)
    const est = planned === 'max' ? affordable : Math.min(planned, affordable)
    const books = options?.bookKeysFor ? options.bookKeysFor(player.id) : trainingBookLoadout(game, player.id)
    return {
      playerId: player.id,
      playerName: player.name,
      pos: primaryPosOf(player),
      plannedRounds: planned,
      estimatedRounds: est,
      pointsPerRound: normalizeBatchPoints(cfg.points),
      bookKeys: [...books],
      completedRounds: 0,
      status: 'pending',
      roundElapsedMs: 0,
      currentAction: 0,
      currentActionTotal: 0,
      results: [],
    }
  })
  if (entries.every((entry) => entry.estimatedRounds <= 0)) {
    return { ok: false, error: `所选球员当前精力都不足以开始培养（每轮需要 ${TRAINING_ENERGY_COST} 精力）。` }
  }
  return {
    ok: true,
    run: {
      id: options?.runId ?? now,
      status: 'running',
      expanded: false,
      filter: 'all',
      recycleRule: normalizedRule,
      roundDurationMs,
      entries,
      activeIndex: 0,
      completedRounds: 0,
      keptCount: 0,
      recycledCount: 0,
      recyclePointsGained: 0,
      pointsSpentTotal: 0,
      startedAt: now,
    },
  }
}

export function hasMoreRoundsForEntry(
  game: GameState,
  entry: BatchQueueEntry,
  now: number,
): { more: boolean; reason?: string } {
  if (entry.plannedRounds !== 'max' && entry.completedRounds >= entry.plannedRounds) {
    return { more: false, reason: `已完成 ${entry.plannedRounds} 次` }
  }
  const player = game.roster.find((item) => item.id === entry.playerId)
  if (!player) return { more: false, reason: '球员已离队' }
  if (hasUnfinishedTrainingSession(game, entry.playerId)) return { more: true }
  if (currentEnergy(player, now) >= TRAINING_ENERGY_COST) return { more: true }
  return { more: false, reason: entry.completedRounds > 0 ? '精力不足停止' : '精力不足跳过' }
}

export function findNextPendingEntryIndex(run: BatchRunState, fromIndex = 0): number {
  for (let i = Math.max(0, fromIndex); i < run.entries.length; i++) {
    if (run.entries[i].status === 'pending') return i
  }
  return -1
}

/** 同步正在执行的这一轮已耗时（若接续旧的半途培养，按当前行动占比衔接）。 */
export function syncActiveRoundClock(run: BatchRunState, entry: BatchQueueEntry, action: number, total: number): void {
  entry.currentAction = action
  entry.currentActionTotal = Math.max(1, total)
  if (action > 0 && entry.roundElapsedMs === 0) {
    entry.roundElapsedMs = Math.min(
      Math.max(0, run.roundDurationMs - BATCH_TICK_MS),
      Math.floor((action / Math.max(1, total)) * run.roundDurationMs),
    )
  }
}

/**
 * 推进当前活跃球员的一个串行计时步长：
 * - 在累计耗时达到 roundDurationMs 之前，只推进到总行动数的对应比例（最多 total - 1），确保每轮真实等待 N 秒；
 * - 达到 roundDurationMs 时，把剩余行动和事件完整结算至 session.completed。
 */
export function advanceBatchRoundTick(
  game: GameState,
  run: BatchRunState,
  tickMs = BATCH_TICK_MS,
  persist = true,
): { stepped: boolean; completedRound: boolean; error?: string } {
  const entry = run.entries[run.activeIndex]
  if (!entry || entry.status !== 'running') return { stepped: false, completedRound: false }
  const session = game.training[entry.playerId]
  if (!session) return { stepped: false, completedRound: false, error: '当前培养会话不存在' }
  if (session.completed) {
    entry.currentAction = session.action
    entry.currentActionTotal = trainingActionsTotal(session)
    entry.roundElapsedMs = run.roundDurationMs
    return { stepped: false, completedRound: true }
  }

  const total = Math.max(1, trainingActionsTotal(session))
  entry.currentActionTotal = total
  entry.roundElapsedMs = Math.min(run.roundDurationMs, entry.roundElapsedMs + Math.max(1, tickMs))
  const finishNow = entry.roundElapsedMs >= run.roundDurationMs
  const targetAction = finishNow
    ? total
    : Math.min(Math.max(0, total - 1), Math.floor((entry.roundElapsedMs / Math.max(1, run.roundDurationMs)) * total))

  let stepped = false
  const stepBudget = finishNow ? 160 : 16
  for (let i = 0; i < stepBudget; i++) {
    const live = game.training[entry.playerId]
    if (!live) return { stepped, completedRound: false, error: '培养会话意外丢失' }
    if (live.completed) {
      entry.currentAction = live.action
      return { stepped, completedRound: true }
    }
    if (!finishNow && !live.pendingEventId && live.action >= targetAction) break
    const res = autoTrainingStep(game, entry.playerId, { preferEquippedBooks: true, persist })
    if (!res.ok) {
      return { stepped, completedRound: false, error: res.error ?? '自动培养推进失败' }
    }
    stepped = true
    const after = game.training[entry.playerId]
    entry.currentAction = after?.action ?? total
    if (res.completed || after?.completed) {
      entry.roundElapsedMs = run.roundDurationMs
      return { stepped, completedRound: true }
    }
  }
  const latest = game.training[entry.playerId]
  entry.currentAction = latest?.action ?? entry.currentAction
  return { stepped, completedRound: !!latest?.completed }
}

export type BatchRunTotals = {
  totalPlayers: number
  finishedPlayers: number
  donePlayers: number
  skippedPlayers: number
  pendingPlayers: number
  totalPlannedRounds: number
  overallProgress: number
  activeEntry: BatchQueueEntry | null
  activeRoundProgress: number
  activeRemainingSec: number
}

export function batchRunTotals(run: BatchRunState): BatchRunTotals {
  let donePlayers = 0
  let skippedPlayers = 0
  let pendingPlayers = 0
  let totalPlannedRounds = 0
  for (const entry of run.entries) {
    if (entry.status === 'done') donePlayers += 1
    else if (entry.status === 'skipped' || entry.status === 'stopped') skippedPlayers += 1
    else if (entry.status === 'pending') pendingPlayers += 1
    if (entry.status === 'done' || entry.status === 'skipped' || entry.status === 'stopped') {
      totalPlannedRounds += entry.completedRounds
    } else {
      totalPlannedRounds += Math.max(entry.completedRounds + (entry.status === 'running' ? 1 : 0), entry.estimatedRounds)
    }
  }
  const activeEntry = run.entries[run.activeIndex]?.status === 'running' ? run.entries[run.activeIndex] : null
  const activeRoundProgress = activeEntry
    ? Math.max(0, Math.min(1, activeEntry.roundElapsedMs / Math.max(1, run.roundDurationMs)))
    : 0
  const activeRemainingSec = activeEntry
    ? Math.max(0, (run.roundDurationMs - activeEntry.roundElapsedMs) / 1000)
    : 0
  const effectiveDoneRounds = run.completedRounds + (activeEntry ? activeRoundProgress : 0)
  const overallProgress = run.status === 'done'
    ? 1
    : totalPlannedRounds > 0
      ? Math.max(0, Math.min(1, effectiveDoneRounds / totalPlannedRounds))
      : 0
  return {
    totalPlayers: run.entries.length,
    finishedPlayers: donePlayers + skippedPlayers,
    donePlayers,
    skippedPlayers,
    pendingPlayers,
    totalPlannedRounds: Math.max(run.completedRounds, totalPlannedRounds),
    overallProgress,
    activeEntry,
    activeRoundProgress,
    activeRemainingSec,
  }
}

/**
 * 合并远端快照时保留活跃批量任务中更靠前的本地进度：
 * - 进行中的轮次直接保留本地 session；
 * - 已完成待结算的轮次必须连同本地预览卡和 candidates 一起保留；若预览卡缺失则不回贴无卡的 completed: true，
 *   让批量循环从远端未完成会话重新跑完本地收尾并生成预览卡。
 */
export function preserveBatchTrainingProgress(
  current: GameState,
  next: GameState,
  run: BatchRunState | null | undefined,
): void {
  if (!run || run.status === 'done') return
  for (const entry of run.entries) {
    const local = current.training?.[entry.playerId]
    const remote = next.training?.[entry.playerId]
    if (!local || !remote || remote.seed !== local.seed || remote.startedAt !== local.startedAt || remote.completed) continue
    if (remote.action < local.action || (local.completed && remote.action === local.action)) {
      if (local.completed) {
        const localCard = local.cardId ? cardsOf(current).find((item) => item.id === local.cardId) : undefined
        if (!localCard) continue
        next.training = { ...next.training, [entry.playerId]: local }
        if (!cardsOf(next).some((item) => item.id === localCard.id)) {
          next.cards = [...cardsOf(next), localCard]
        }
        const localCandidate = current.candidates?.[entry.playerId]
        if (localCandidate && !next.candidates?.[entry.playerId]) {
          next.candidates = { ...next.candidates, [entry.playerId]: localCandidate }
        }
      } else {
        next.training = { ...next.training, [entry.playerId]: local }
      }
    }
  }
}

/** 构造轮末结算待确认期间的安全普通保存快照：恢复未完成会话存根，防止并发 PUT /api/game 冲掉服务端 trainingStarts。 */
export function buildPendingSettleUploadSnapshot(
  game: GameState,
  pending: { playerId: string; sessionStub: TrainingSession } | null | undefined,
): GameState {
  if (!pending) return game
  return {
    ...game,
    training: {
      ...game.training,
      [pending.playerId]: pending.sessionStub,
    },
  }
}

/** 从已完成的本地批量会话构造未完成存根，用于并发 PUT 期间保活服务端 trainingStarts。 */
export function createPendingSettleSessionStub(session: TrainingSession): TrainingSession {
  const stub: TrainingSession = {
    ...structuredClone(session),
    completed: false,
    action: Math.max(0, session.action - 1),
  }
  delete stub.cardId
  return stub
}

/** 联机模式下仅在存在进行中的本地非预模拟比赛且无待确认轮末结算时，pagehide/beforeunload 才触发全量 PUT /api/game。 */
export function shouldFlushActiveMatchOnline(game: GameState, hasPendingBatchSettle: boolean): boolean {
  return !!(game.activeMatch && !game.activeMatch.preplayed) && !hasPendingBatchSettle
}

/** 一键为已勾选球员（若未勾选则为全部可培养球员）统一设置每轮培养点。 */
export function applyBatchGlobalPoints(
  configs: Record<string, BatchPlayerConfig>,
  players: readonly Player[],
  rawPoints: unknown,
): { configs: Record<string, BatchPlayerConfig>; points: BatchPointsSetting; targetIds: string[]; usedSelection: boolean } {
  const points = normalizeBatchPoints(rawPoints)
  const hasSelected = players.some((player) => batchConfigFor(configs, player.id).selected)
  const next: Record<string, BatchPlayerConfig> = { ...configs }
  const targetIds: string[] = []
  for (const player of players) {
    const cur = batchConfigFor(next, player.id)
    if (!hasSelected || cur.selected) {
      next[player.id] = { ...cur, points }
      targetIds.push(player.id)
    }
  }
  return { configs: next, points, targetIds, usedSelection: hasSelected }
}

/** 返回当前一键操作（次数/培养点/技能书）的作用对象：有勾选则仅作用于已勾选球员，否则作用于全部可制卡球员。 */
export function batchGlobalTargets(
  players: readonly Player[],
  configs: Record<string, BatchPlayerConfig>,
): { targets: Player[]; usedSelection: boolean } {
  const selected = players.filter((player) => batchConfigFor(configs, player.id).selected)
  return selected.length > 0
    ? { targets: selected, usedSelection: true }
    : { targets: [...players], usedSelection: false }
}

export type BatchBookApplyResult = {
  ok: true
  updatedCount: number
  partialCount: number
  skippedCount: number
  chosenCount: number
}

/**
 * 一键批量配置技能书：自动按当前库存升级稀有度并按每名球员的位置/基础技能池过滤，
 * 不适用的技能书只对该球员自动跳过，不会阻断整批配置。
 */
export function applyBatchTrainingBooks(
  game: GameState,
  playerIds: readonly string[],
  rawKeys: readonly string[],
  persist = true,
): BatchBookApplyResult {
  const maxBooks = maxTrainingBooks(game)
  const upgraded = upgradeTrainingBookKeys(game, [...rawKeys])
  const chosen: LegendBook[] = []
  const seenSkillIds = new Set<string>()
  for (const key of upgraded) {
    const found = game.legendBooks?.find((book) => bookKey(book) === key)
    if (!found || seenSkillIds.has(found.id)) continue
    seenSkillIds.add(found.id)
    chosen.push(found)
    if (chosen.length >= maxBooks) break
  }

  const nextByPlayer: Record<string, string[]> = { ...(game.trainingBooksByPlayer ?? {}) }
  let updatedCount = 0
  let partialCount = 0
  let skippedCount = 0
  for (const playerId of playerIds) {
    const player = game.roster.find((item) => item.id === playerId)
    if (!player || isYouthTrainee(player)) continue
    const base = untrainedPlayer(player)
    const basic = new Set<string>(basicSkillsFor(base))
    const compatible = chosen
      .filter((book) => !basic.has(book.id) && canChooseTrainingBook(base, book).ok)
      .slice(0, maxBooks)
      .map(bookKey)
    nextByPlayer[player.id] = compatible
    updatedCount++
    if (chosen.length > 0) {
      if (compatible.length === 0) skippedCount++
      else if (compatible.length < chosen.length) partialCount++
    }
  }
  game.trainingBooksByPlayer = nextByPlayer
  if (persist) saveGame(game)
  return { ok: true, updatedCount, partialCount, skippedCount, chosenCount: chosen.length }
}

/** 一键将已保存的技能书方案批量套用到多名球员（自动跳过某球员不适用的书）。 */
export function applyBatchTrainingBookPreset(
  game: GameState,
  playerIds: readonly string[],
  presetId: number,
  persist = true,
): (BatchBookApplyResult & { presetName: string; missingCount: number }) | { ok: false; error: string } {
  const preset = trainingBookPresets(game).find((item) => item.id === presetId)
  if (!preset) return { ok: false, error: '技能书方案已不存在' }
  const ownedKeys: string[] = []
  let missingCount = 0
  for (const skillId of preset.bookIds) {
    const found = game.legendBooks?.find((book) => book.id === skillId)
    if (found) ownedKeys.push(bookKey(found))
    else missingCount++
  }
  if (!ownedKeys.length) return { ok: false, error: `方案「${preset.name}」中的技能书当前库存均缺失` }
  const result = applyBatchTrainingBooks(game, playerIds, ownedKeys, persist)
  return { ...result, presetName: preset.name, missingCount }
}

export async function runBatchOnlineWithRetry<T>(
  action: (attempt: number) => Promise<T>,
  options: {
    delaysMs?: readonly number[]
    isRetryable: (error: unknown) => boolean
    canContinue: () => boolean
    sleep: (ms: number) => Promise<boolean>
    onRetry?: (retryNumber: number, maxRetries: number, error: unknown) => void
  },
): Promise<T> {
  const delays = options.delaysMs ?? BATCH_ONLINE_RETRY_DELAYS_MS
  let attempt = 0
  while (true) {
    try {
      return await action(attempt)
    } catch (error) {
      if (attempt >= delays.length || !options.isRetryable(error) || !options.canContinue()) {
        throw error
      }
      const retryNumber = attempt + 1
      options.onRetry?.(retryNumber, delays.length, error)
      const waited = await options.sleep(delays[attempt])
      if (!waited || !options.canContinue()) throw error
      attempt++
    }
  }
}
