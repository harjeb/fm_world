import { boardEffectiveWageCap, isBoardWageCapReplacedByFfp } from '../game/board.ts'
import { FFP_START_SEASON, previewGameFfp } from '../game/ffp.ts'
import type { GameState } from '../game/types.ts'
import { worldWageBill } from '../game/wages.ts'

export function wageCapSummary(game: GameState, accountId?: string): string {
  const season = game.world?.seasonIndex ?? game.season.index
  const previous = season === FFP_START_SEASON ? game.ffp?.previousBoardWages : undefined
  const before = previous
    ? `S4 末：${previous.cap === null ? '未启用董事会硬帽' : `硬帽 ${previous.cap.toLocaleString()}`}，周薪 ${previous.wageBill.toLocaleString()}。`
    : ''
  const wages = worldWageBill(game)
  const current = `S${season} 当前：周薪 ${wages.toLocaleString()}`
  if (isBoardWageCapReplacedByFfp(game)) {
    const evaluation = previewGameFfp(game, accountId)
    const space = evaluation.capLimit - evaluation.totalCapHit
    return `${before}${current}，FFP 计帽 ${evaluation.totalCapHit.toLocaleString()} / ${evaluation.capLimit.toLocaleString()}，${space >= 0 ? '软帽剩余' : '超出软帽'} ${Math.abs(space).toLocaleString()}。计帽额不是实际发薪额。`
  }
  const cap = boardEffectiveWageCap(game)
  if (cap === null) return `${before}${current}，未启用董事会硬帽。`
  const room = cap - wages
  return `${before}${current}，董事会硬帽 ${cap.toLocaleString()}，${room >= 0 ? '剩余' : '超出'} ${Math.abs(room).toLocaleString()}。${room < 0 ? '超帽会限制签约和加薪续约，可在董事会调拨预算。' : ''}`
}
