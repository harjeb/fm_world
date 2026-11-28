import { economyOf } from './economy.ts'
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
