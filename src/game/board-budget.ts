import type { GameState } from './types.ts'

/**
 * 当前存档是否处于董事会预算/工资帽管控下：
 * 仅当存在与当前赛季编号匹配的 `board.current`（第 2 赛季起自动建立）时返回 true。
 * 第 1 赛季及不含 board 状态的旧测试用例不受限制。
 */
export function isBoardBudgetActive(game: Pick<GameState, 'board' | 'season'>): boolean {
  const current = game.board?.current
  return !!current && current.seasonIndex === (game.season?.index ?? 1)
}

export function facilityBudgetAvailable(game: Pick<GameState, 'board' | 'season'>): number {
  if (!isBoardBudgetActive(game)) return 0
  return Math.max(0, game.board!.current!.facilityBudget)
}

/** 校验升级设施资金是否充足：优先使用独立设施预算，不足或用完时自动使用俱乐部余额补足，两者互不冲突。 */
export function checkFacilityBudget(
  game: Pick<GameState, 'board' | 'season' | 'economy'>,
  cost: number,
): { ok: true; fromBudget: number; fromBalance: number } | { ok: false; error: string } {
  const availBudget = facilityBudgetAvailable(game)
  const balance = Math.max(0, game.economy?.balance ?? 0)
  if (availBudget + balance < cost) {
    return {
      ok: false,
      error: availBudget > 0 ? '设施预算与余额合计不足' : '余额不足',
    }
  }
  const fromBudget = Math.min(availBudget, cost)
  return { ok: true, fromBudget, fromBalance: cost - fromBudget }
}

export function spendFacilityBudget(game: Pick<GameState, 'board' | 'season'>, cost: number): void {
  if (!isBoardBudgetActive(game)) return
  const mandate = game.board!.current!
  mandate.facilityBudget = Math.max(0, mandate.facilityBudget - Math.max(0, Math.round(cost)))
}

export function transferBudgetAvailable(game: Pick<GameState, 'board' | 'season'>): number {
  if (!isBoardBudgetActive(game)) return 0
  return Math.max(0, game.board!.current!.transferBudget)
}

/** 董事会转会预算 + 俱乐部自有余额合计（扣除领先竞拍占用资金），用于买人、周薪、分期、教练组与球探等支出。 */
export function availableClubOperatingFunds(
  game: Pick<GameState, 'board' | 'season' | 'economy'>,
  committedAuctions = 0,
): number {
  const balance = game.economy?.balance ?? 0
  return Math.max(0, transferBudgetAvailable(game) + Math.max(0, balance) - Math.max(0, committedAuctions))
}

export function spendTransferBudget(game: Pick<GameState, 'board' | 'season'>, amount: number): void {
  if (!isBoardBudgetActive(game)) return
  const mandate = game.board!.current!
  mandate.transferBudget = Math.max(0, mandate.transferBudget - Math.max(0, Math.round(amount)))
}

/** 买人、周薪、转会分期、教练组合同、球探等扣款：优先消耗独立转会预算（不扣余额），不足或用完时自动从俱乐部余额扣除差额。 */
export function spendTransferFunds(
  game: Pick<GameState, 'board' | 'season' | 'economy'>,
  amount: number,
): { fromBudget: number; fromBalance: number } {
  const cost = Math.max(0, Math.round(amount))
  const availBudget = transferBudgetAvailable(game)
  const fromBudget = Math.min(availBudget, cost)
  const fromBalance = cost - fromBudget
  if (fromBudget > 0) spendTransferBudget(game, fromBudget)
  if (fromBalance > 0 && game.economy) game.economy.balance -= fromBalance
  return { fromBudget, fromBalance }
}
