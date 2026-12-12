import type { ActiveMatchSave, GameState } from '../src/game/types.ts'
import { awardPeakMilestone } from '../src/game/peak-milestones.ts'

/** 客户端可保存比赛过程，但不能通过普通存档创建巅峰比赛或覆盖服务器次数。 */
function peakMatchId(active: ActiveMatchSave): string {
  return `m-${active.context.recordKey ?? active.context.seed}-C`
}

/**
 * 巅峰/无尽进度的服务端轻量校验（不做服务端 2D 引擎复算，避免阻塞主线程）：
 * - `cleared` 不能回退，也不能一次跳多关；
 * - 每次 +1 必须有「服务器授权的这一关开赛」产生的、id 对得上的新胜利战报；
 * - 由服务器按战报一次性写入最高挑战、最高通关与首通奖励（账本幂等）。
 */
export function validatePeakSave(previous: GameState, incoming: GameState): string | undefined {
  const savedPeak = previous.pve?.peak
  const nextPeak = incoming.pve?.peak
  const previousCleared = Number.isSafeInteger(savedPeak?.cleared) && savedPeak!.cleared! >= 0 ? savedPeak!.cleared! : 0
  const claimedCleared = Number.isSafeInteger(nextPeak?.cleared) && nextPeak!.cleared! >= 0 ? nextPeak!.cleared! : previousCleared
  if (claimedCleared < previousCleared) {
    return '存档已在另一设备更新：巅峰之路进度不能回退，请刷新页面后重试'
  }
  if (claimedCleared > previousCleared + 1) {
    return '存档已在另一设备更新：巅峰之路进度异常，请刷新页面后重试'
  }
  if (savedPeak?.stageRewardVersion === 2 && (nextPeak?.stageRewardVersion !== 2 || !Array.isArray(nextPeak.claimedStageRewards) ||
      (savedPeak.claimedStageRewards ?? []).some(stage => !nextPeak.claimedStageRewards!.includes(stage)))) {
    return '存档已在另一设备更新：巅峰奖励规则已升级，请刷新页面后重试'
  }
  const before = previous.activeMatch?.context?.mode === 'peak' ? previous.activeMatch : undefined
  const after = incoming.activeMatch?.context?.mode === 'peak' ? incoming.activeMatch : undefined
  if (after && (!before || after.context.isLeague || after.context.seed !== before.context.seed ||
      after.context.stage !== before.context.stage || after.context.recordKey !== before.context.recordKey)) {
    return '存档已在另一设备更新：巅峰挑战必须通过服务器开始，请刷新页面后重试'
  }
  if (incoming.challengeHistory != null && !Array.isArray(incoming.challengeHistory)) return '无效的挑战战报'
  const oldIds = new Set((previous.challengeHistory ?? []).filter(record => record?.mode === 'peak').map(record => record.id))
  let confirmedCleared = previousCleared
  for (const record of incoming.challengeHistory ?? []) {
    if (record?.mode !== 'peak' || record.detailDeferred || oldIds.has(record.id)) continue
    if (!before || record.id !== peakMatchId(before) || record.stage !== before.context.stage) {
      return '存档已在另一设备更新：巅峰战报与服务器正在进行的比赛不一致，请刷新页面'
    }
    if (!nextPeak) continue
    const stage = typeof record.stage === 'number' ? record.stage : undefined
    if (!stage) continue
    // 服务器确认的同一场比赛一次性写入：最高挑战、最高通关与首通奖励（账本幂等）。
    nextPeak.challenged = Math.max(nextPeak.challenged ?? 0, stage)
    if (record.result === 'win') {
      confirmedCleared = Math.max(confirmedCleared, stage)
      nextPeak.cleared = confirmedCleared
      awardPeakMilestone(incoming, stage)
    }
  }
  if (confirmedCleared < claimedCleared) {
    return '存档已在另一设备更新：巅峰进度必须由服务器结算的比赛推进，请刷新页面后重试'
  }
  if (nextPeak) nextPeak.cleared = confirmedCleared
  preservePeakAttempts(previous, incoming)
  return undefined
}

/**
 * 旧页面和客户端存档不能清空或改写服务器的游戏日次数、比赛序号与最高挑战。
 * 最高挑战只取「服务器已知的上限」：已通关进度、上一版存档里的值、以及服务器正在进行的这一关。
 */
export function preservePeakAttempts(previous: GameState, incoming: GameState): void {
  const source = previous.pve?.peak
  const target = incoming.pve?.peak
  if (!target) return
  if (source?.dailyAttempts) target.dailyAttempts = { ...source.dailyAttempts }
  else delete target.dailyAttempts
  if (source?.attemptCounter !== undefined) target.attemptCounter = source.attemptCounter
  else delete target.attemptCounter

  const activeStage = previous.activeMatch?.context?.mode === 'peak' ? previous.activeMatch.context.stage : undefined
  const clearedNow = Math.max(
    Number.isSafeInteger(target.cleared) && target.cleared > 0 ? target.cleared : 0,
    Number.isSafeInteger(source?.cleared) && source!.cleared! > 0 ? source!.cleared! : 0,
  )
  const savedChallenged = Number.isSafeInteger(source?.challenged) && source!.challenged! > 0 ? source!.challenged! : 0
  const activeStageNum = Number.isSafeInteger(activeStage) && activeStage! > 0 ? activeStage! : 0
  const trusted = Math.max(
    0,
    clearedNow,
    savedChallenged,
    activeStageNum,
  )
  if (trusted > 0) target.challenged = trusted
  else delete target.challenged
}
