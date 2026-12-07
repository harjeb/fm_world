import { PLAYABLE_PROFICIENCY } from './ca.ts'
import { effectiveSlotPosition, detailedPositionValue } from './detailed-positions.ts'
import { FORMATIONS } from './data/formations.ts'
import { repairAIStartingLineup } from './squad.ts'
import { AI_BUY_RESERVE_START_SEASON } from './transfer-rules.ts'
import { GAME_DAY_MS } from './calendar.ts'
import { injuryUntil } from './injury.ts'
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

/** 引援上下文：缺阵/停赛与在途承诺必须来自同一份可用名单；未知上下文不得伪装成“健康”或“紧急”。 */
export type AITeamAvailability = {
  available: ReadonlySet<string>
  injuries: Record<string, number>
  known: boolean
}

export function aiAvailabilityFromGame(
  game: Pick<import('./types.ts').GameState, 'injuries' | 'suspensions'>,
  team: Pick<AITeam, 'players'>,
  now: number,
): AITeamAvailability {
  const injuries = game.injuries ?? {}
  const suspended = new Set(Object.entries(game.suspensions ?? {}).filter(([, value]) => value.matches > 0).map(([id]) => id))
  const available = new Set(team.players
    .filter(player => injuryUntil(game, player, now) === null && !suspended.has(player.id) && !suspended.has(player.seedId ?? ''))
    .map(player => player.id))
  return { available, injuries, known: true }
}

export function aiAvailabilityFromMatchBook(
  team: Pick<AITeam, 'players'>,
  book: { injuries?: Record<string, number>; suspensions?: Record<string, { matches: number }> } | undefined,
  now: number,
): AITeamAvailability {
  if (!book) return { available: new Set(team.players.map(player => player.id)), injuries: {}, known: false }
  const injuries = book.injuries ?? {}
  const suspended = new Set(Object.entries(book.suspensions ?? {}).filter(([, value]) => value.matches > 0).map(([id]) => id))
  const available = new Set(team.players
    .filter(player => injuryUntil({ injuries }, player, now) === null && !suspended.has(player.id) && !suspended.has(player.seedId ?? ''))
    .map(player => player.id))
  return { available, injuries, known: true }
}


/** S5 起才启用真实首发缺位紧急资格；S1–S4 返回空缺口，保持旧引援策略。 */
export function aiS5StartingGapSlots(
  season: number,
  team: Pick<AITeam, 'players' | 'lineup'>,
  available?: ReadonlySet<string>,
): string[] {
  return Number.isFinite(season) && season >= AI_BUY_RESERVE_START_SEASON
    ? aiStartingGapSlots(team, available)
    : []
}

/** 短期伤停不触发紧急预留：至少预计缺阵 2 个游戏日（约一轮）才进入长期缺位评估。 */
export const AI_EMERGENCY_MIN_ABSENCE_GAME_DAYS = 2

/** S5 紧急资格：只有“长期缺阵后仍无法排出发首发”的 gap 才允许动用预留。 */
export function aiS5EmergencyGapSlots(
  season: number,
  team: Pick<AITeam, 'players' | 'lineup'>,
  injuries: Record<string, number> | undefined,
  now: number,
  gameDayMs = GAME_DAY_MS,
): string[] {
  if (!Number.isFinite(season) || season < AI_BUY_RESERVE_START_SEASON) return []
  const ids = new Set(team.players.map(player => player.id))
  const active = new Set(Object.entries(injuries ?? {}).filter(([id, until]) => ids.has(id) && until > now).map(([id]) => id))
  const longActive = new Set(Object.entries(injuries ?? {}).filter(([id, until]) => ids.has(id) && until > now + AI_EMERGENCY_MIN_ABSENCE_GAME_DAYS * gameDayMs).map(([id]) => id))
  const available = new Set(team.players.filter(player => !active.has(player.id)).map(player => player.id))
  const longAvailable = new Set(team.players.filter(player => !longActive.has(player.id)).map(player => player.id))
  const gap = aiStartingGapSlots(team, available)
  const longGap = aiStartingGapSlots(team, longAvailable)
  return longGap.length ? gap : []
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
