import { PLAYABLE_PROFICIENCY } from './ca.ts'
import { effectiveSlotPosition, detailedPositionValue } from './detailed-positions.ts'
import { FORMATIONS } from './data/formations.ts'
import { repairAIStartingLineup } from './squad.ts'
import { AI_BUY_RESERVE_START_SEASON } from './transfer-rules.ts'
import { GAME_DAY_MS } from './calendar.ts'
import { injuryUntil, personKey } from './injury.ts'
import type { AITeam, Player, Suspension } from './types.ts'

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
  suspensions: Readonly<Record<string, Pick<Suspension, 'matches'>>>
  known: boolean
}

/** 至少两场停赛才视为持续缺阵。单场停赛与短伤都只影响当前可用阵容。 */
export const AI_EMERGENCY_MIN_SUSPENSION_MATCHES = 2

export function aiRecruitmentAvailable(player: Player, availability: Pick<AITeamAvailability, 'injuries' | 'suspensions'>, now: number, longTerm = false): boolean {
  const at = longTerm ? now + AI_EMERGENCY_MIN_ABSENCE_GAME_DAYS * GAME_DAY_MS : now
  const suspensions = Math.max(availability.suspensions[player.id]?.matches ?? 0, availability.suspensions[personKey(player)]?.matches ?? 0)
  return injuryUntil(availability, player, at) === null && suspensions < (longTerm ? AI_EMERGENCY_MIN_SUSPENSION_MATCHES : 1)
}

export function aiAvailabilityFromGame(
  game: Pick<import('./types.ts').GameState, 'injuries' | 'suspensions'>,
  team: Pick<AITeam, 'players'>,
  now: number,
): AITeamAvailability {
  return aiAvailabilityFromMatchBook(team, game, now)
}

function hasAnyAvailabilityRecord(records: Pick<AITeamAvailability, 'injuries' | 'suspensions'>): boolean {
  for (const _ in records.injuries) return true
  for (const _ in records.suspensions) return true
  return false
}

export function aiAvailabilityFromMatchBook(
  team: Pick<AITeam, 'players'>,
  book: { injuries?: Record<string, number>; suspensions?: Record<string, { matches: number }> } | undefined,
  now: number,
): AITeamAvailability {
  const records = { injuries: book?.injuries ?? {}, suspensions: book?.suspensions ?? {} }
  const checkEach = hasAnyAvailabilityRecord(records)
  const available = new Set<string>()
  for (const player of team.players) {
    if (!checkEach || aiRecruitmentAvailable(player, records, now)) available.add(player.id)
  }
  return { ...records, available, known: book?.injuries !== undefined && book?.suspensions !== undefined }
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
  const injuryBook = { injuries }
  const available = new Set(team.players.filter(player => injuryUntil(injuryBook, player, now) === null).map(player => player.id))
  const longAvailable = new Set(team.players.filter(player => injuryUntil(injuryBook, player, now + AI_EMERGENCY_MIN_ABSENCE_GAME_DAYS * gameDayMs) === null).map(player => player.id))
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
