import { PLAYABLE_PROFICIENCY } from './ca.ts'
import { effectiveSlotPosition, detailedPositionValue } from './detailed-positions.ts'
import { FORMATIONS } from './data/formations.ts'
import { repairAIStartingLineup } from './squad.ts'
import type { AITeam, Player } from './types.ts'

/**
 * 真实首发缺位：只使用本轮可出场球员，按实际战术位置和“一人一槽”完整匹配后仍有空槽。
 * 普通的两套十一人深度不足不算；错位能通过重排解决也不算。
 */
export function aiStartingGapSlots(team: Pick<AITeam, 'players' | 'lineup'>, available?: ReadonlySet<string>): string[] {
  const repaired = repairAIStartingLineup(
    { players: team.players, lineup: team.lineup },
    available ? { available } : {},
  )
  return repaired.gapSlots
}

/** 候选球员是否真正能填上已识别的首发空槽；不使用默认位置，不把门将放到外场。 */
export function aiPlayerFitsStartingGap(
  team: Pick<AITeam, 'lineup'>,
  player: Player,
  gapSlots: readonly string[],
): boolean {
  if (!gapSlots.length) return true
  const formation = FORMATIONS[team.lineup.formationId]
  return gapSlots.some(slotId => {
    const slot = formation.slots.find(item => item.id === slotId)
    if (!slot) return false
    const pos = effectiveSlotPosition(team.lineup, slot)
    return (player.positions.GK > 0) === (pos === 'GK')
      && detailedPositionValue(player, pos) >= PLAYABLE_PROFICIENCY
  })
}
