import { economyOf } from './economy.ts'
import { ensureBoard } from './board.ts'
import { recalibrateRenewedContractWages } from './wages.ts'
import { YOUTH_WAGE } from './youth.ts'
import type { GameState } from './types.ts'

/** 董事会等问题的一次性资金补偿活动标识与数值配置（全体既有教练账号各发放一次）。 */
export const BOARD_BUG_COMPENSATION_ID = 'board-bug-20261128'
export const BOARD_BUG_COMPENSATION_MONEY = 1_000_000
/** 仅补偿该时间点（2026-11-29 00:00 北京时间）前已注册的账号，此后新注册账号不发放。 */
export const BOARD_BUG_COMPENSATION_CUTOFF = Date.UTC(2026, 10, 28, 16, 0, 0)

/**
 * 给账号一次性补发董事会等问题补偿金。账本写在服务器私有的 achievements.compensations，
 * 存档保存时会被服务器覆盖回去，所以重复调用、重启或旧客户端回传都不会重复发放。
 * 返回本次实际发放的金额（已发放过或不符合条件返回 0）。
 */
export function grantBoardBugCompensation(game: GameState, accountCreatedAt: number, at: number): number {
  if (!game.achievements || accountCreatedAt > BOARD_BUG_COMPENSATION_CUTOFF) return 0
  const ledger = game.achievements.compensations ?? (game.achievements.compensations = {})
  if (ledger[BOARD_BUG_COMPENSATION_ID]) return 0
  const economy = economyOf(game)
  if (!Number.isSafeInteger(economy.balance + BOARD_BUG_COMPENSATION_MONEY)) return 0
  economy.balance += BOARD_BUG_COMPENSATION_MONEY
  ledger[BOARD_BUG_COMPENSATION_ID] = at
  return BOARD_BUG_COMPENSATION_MONEY
}

/** 上赛季董事会异常的一次性信任度补偿，与此前的资金、预算补偿分别记账。 */
export const BOARD_TRUST_RECOVERY_ID = 'board-trust-recovery-s2'
const BOARD_TRUST_RECOVERY_FLOOR = 100

export function markBoardTrustRecoveryProcessed(game: GameState, at: number): boolean {
  const achievements = (game.achievements ??= { version: 1, claimed: {} })
  const ledger = (achievements.compensations ??= {})
  if (Object.hasOwn(ledger, BOARD_TRUST_RECOVERY_ID)) return false
  ledger[BOARD_TRUST_RECOVERY_ID] = at
  return true
}

/** 只提高信任度，不重算历史考核或已发放的预算；无须提高的账号也要记账。 */
export function restoreBoardTrustAfterBug(game: GameState, at: number): boolean {
  if (!markBoardTrustRecoveryProcessed(game, at)) return false
  const board = ensureBoard(game)
  board.confidence = Math.max(board.confidence, BOARD_TRUST_RECOVERY_FLOOR)
  return true
}

/** 2026-11-29 10:43 BJT 信任度恢复上线后，此前空闲/托管席位在后续交接时未补至 100；对此类 S2 遗漏账号一次性补回。 */
export const BOARD_TRUST_RECOVERY_DEPLOYMENT = Date.UTC(2026, 10, 29, 4, 30, 0)
export const BOARD_TRUST_HANDOVER_BACKFILL_ID = 'board-trust-recovery-s2-handover'

export function markMissedBoardTrustRecoveryProcessed(game: GameState, at: number): boolean {
  const achievements = (game.achievements ??= { version: 1, claimed: {} })
  const ledger = (achievements.compensations ??= {})
  if (Object.hasOwn(ledger, BOARD_TRUST_HANDOVER_BACKFILL_ID)) return false
  ledger[BOARD_TRUST_HANDOVER_BACKFILL_ID] = at
  return true
}

/** 仅补回因接手 S2 历史托管席位而遗漏信任度恢复的账号（S2 受影响且在恢复批处理之后才记账，且尚无 S3+ 考核记录）。 */
export function restoreMissedBoardTrustAfterHandover(game: GameState, at: number): boolean {
  if (!markMissedBoardTrustRecoveryProcessed(game, at)) return false
  const board = ensureBoard(game)
  if (board.confidence >= BOARD_TRUST_RECOVERY_FLOOR) return false
  const ledger = game.achievements?.compensations ?? {}
  const history = board.history ?? []
  if (history.some((entry) => entry.seasonIndex >= 3)) return false
  const penalizedByS2 = history.some((entry) => entry.seasonIndex <= 2 && entry.confidenceAfter < BOARD_TRUST_RECOVERY_FLOOR)
  const s2RecoveryAt = ledger[BOARD_TRUST_RECOVERY_ID]
  const missedPreRecovery = Object.hasOwn(ledger, BOARD_BUG_COMPENSATION_ID)
    && (s2RecoveryAt === undefined || s2RecoveryAt > BOARD_TRUST_RECOVERY_DEPLOYMENT)
  if (!penalizedByS2 && !missedPreRecovery) return false
  board.confidence = BOARD_TRUST_RECOVERY_FLOOR
  return true
}

/** 2026-11-29 联机直播比分不一致与批量培养技能书等问题的一次性资金补偿（全体既有教练账号各发放 100 万）。 */
export const LIVE_MATCH_BUG_COMPENSATION_ID = 'live-match-bug-20261129'
export const LIVE_MATCH_BUG_COMPENSATION_MONEY = 1_000_000
/** 仅补偿该时间点（2026-11-29 21:00 北京时间）前已注册的账号，此后新注册账号不发放。 */
export const LIVE_MATCH_BUG_COMPENSATION_CUTOFF = Date.UTC(2026, 10, 29, 13, 0, 0)

export function markLiveMatchBugCompensationProcessed(game: GameState, at: number): boolean {
  const achievements = (game.achievements ??= { version: 1, claimed: {} })
  const ledger = (achievements.compensations ??= {})
  if (Object.hasOwn(ledger, LIVE_MATCH_BUG_COMPENSATION_ID)) return false
  ledger[LIVE_MATCH_BUG_COMPENSATION_ID] = at
  return true
}

export function grantLiveMatchBugCompensation(game: GameState, accountCreatedAt: number, at: number): number {
  if (!game.achievements || accountCreatedAt > LIVE_MATCH_BUG_COMPENSATION_CUTOFF) return 0
  const ledger = game.achievements.compensations ?? (game.achievements.compensations = {})
  if (Object.hasOwn(ledger, LIVE_MATCH_BUG_COMPENSATION_ID)) return 0
  const economy = economyOf(game)
  if (!Number.isSafeInteger(economy.balance + LIVE_MATCH_BUG_COMPENSATION_MONEY)) return 0
  economy.balance += LIVE_MATCH_BUG_COMPENSATION_MONEY
  ledger[LIVE_MATCH_BUG_COMPENSATION_ID] = at
  return LIVE_MATCH_BUG_COMPENSATION_MONEY
}

/** 2026-12-01 续约工资公式校准的一次性存量回调（对已按旧版高额线性 CA 加成提前续约的合同只降不升）。 */
export const RENEWAL_WAGE_RECALIBRATION_ID = 'renewal-wage-recalibration-20261201'

export function markRenewalWageRecalibrationProcessed(game: GameState, at: number): boolean {
  const achievements = (game.achievements ??= { version: 1, claimed: {} })
  const ledger = (achievements.compensations ??= {})
  if (Object.hasOwn(ledger, RENEWAL_WAGE_RECALIBRATION_ID)) return false
  ledger[RENEWAL_WAGE_RECALIBRATION_ID] = at
  return true
}

/** 对既有账号中曾按旧公式续约的合同做一次只降不升的工资回调，并在成就补偿账本中记账确保幂等。 */
export function recalibrateLegacyRenewalWages(game: GameState, at: number): { processed: boolean; adjusted: number } {
  if (!markRenewalWageRecalibrationProcessed(game, at)) return { processed: false, adjusted: 0 }
  const adjusted = recalibrateRenewedContractWages(game, YOUTH_WAGE)
  return { processed: true, adjusted }
}
