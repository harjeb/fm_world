import { lineupLockState } from './lineup-lock.ts'
import type { GameState, Player } from './types.ts'
import type { MatchState } from './match/types.ts'
import { INJURY_PROFILES } from './data/injury-profiles.ts'
import { derivedRng, type PCG32 } from './rng.ts'
import { economyOf, facilityLevel } from './economy.ts'
import { matchRealSeconds } from './match/time.ts'
import { DAY_MS } from './calendar.ts'

export function personKey(player: Pick<Player, 'id' | 'seedId'>): string {
  return player.seedId || player.id
}

export function injuryProneness(personId: string): number {
  if (Object.hasOwn(INJURY_PROFILES, personId)) return INJURY_PROFILES[personId]
  // 未收录的人物（虚构球员、档案缺失的真实球员）按人物键稳定散列，同一人物始终一致。
  return 5 + derivedRng(0, 'injury-proneness', personId).int(13)
}

export function injuryRisk(prone: number, fatigue: number, prevention: boolean): number {
  const boundedProne = Math.max(1, Math.min(20, prone))
  const boundedFatigue = Math.max(0, Math.min(1, fatigue))
  return (0.012 + boundedFatigue * 0.025) * (0.5 + boundedProne / 20) * (prevention ? 0.7 : 1)
}

// Most injuries are short; 3% last 30–60 game days.
export function injuryRecoveryDays(rng: Pick<PCG32, 'int'>, resilience: boolean): number {
  const tier = rng.int(100)
  const days = tier < 70 ? 1 + rng.int(5) : tier < 90 ? 6 + rng.int(9) : tier < 97 ? 15 + rng.int(15) : 30 + rng.int(31)
  return resilience ? Math.max(1, Math.ceil(days * 0.7)) : days
}

export function injuryUntil(game: Pick<GameState, 'injuries'>, player: Pick<Player, 'id' | 'seedId'>, now = Date.now()): number | null {
  const until = game.injuries?.[personKey(player)]
  return typeof until === 'number' && Number.isFinite(until) && Number.isFinite(now) && until > now ? until : null
}

export function minorInjuryHealIssue(game: GameState, player: Player, now: number, locked = false): string | undefined {
  if (game.activeMatch || locked || lineupLockState(game, now).locked) return '比赛进行中或阵容已锁定，暂不能理疗'
  if ((game.suspensions?.[player.id]?.matches ?? 0) > 0 || (game.suspensions?.[personKey(player)]?.matches ?? 0) > 0) return '停赛球员不可使用理疗券'
  const until = injuryUntil(game, player, now)
  if (until === null) return '该球员当前没有伤停'
  if (!(until - now <= 6 * game.season.gameDayMs)) return '剩余伤停超过 6 游戏日，暂不能使用理疗券'
  if ((game.minorInjuryHealTickets ?? 0) <= 0) return '没有轻伤快速理疗券'
}

export function healMinorInjury(game: GameState, playerId: string, now = Date.now(), locked = false):
  { ok: true; playerId: string } | { ok: false; error: string } {
  const player = game.roster.find(item => item.id === playerId)
  if (!player) return { ok: false, error: '只能为本队一线队球员理疗' }
  const error = minorInjuryHealIssue(game, player, now, locked)
  if (error) return { ok: false, error }
  delete game.injuries![personKey(player)]
  game.minorInjuryHealTickets!--
  return { ok: true, playerId }
}

/** 专业医疗团队：把剩余伤停缩短到从当前时刻起 24 小时现实时间。 */
export const PRO_MEDICAL_TEAM_RECOVERY_MS = DAY_MS

export function proMedicalTeamUseIssue(
  game: GameState,
  player: Player,
  now: number,
  locked = false,
): string | undefined {
  if (!game.roster.some(item => item.id === player.id)) return '只能为本队一线队球员使用专业医疗团队'
  if (game.activeMatch || locked || lineupLockState(game, now).locked) return '比赛进行中或阵容已锁定，暂不能使用专业医疗团队'
  const until = injuryUntil(game, player, now)
  if (until === null) return '该球员当前没有伤停'
  if (until - now <= PRO_MEDICAL_TEAM_RECOVERY_MS) return '剩余伤停不超过 24 小时，无需使用专业医疗团队'
  if ((game.proMedicalTeamTickets ?? 0) <= 0) return '没有专业医疗团队'
}

export function useProMedicalTeam(
  game: GameState,
  playerId: string,
  now = Date.now(),
  locked = false,
): { ok: true; playerId: string; until: number } | { ok: false; error: string } {
  const player = game.roster.find(item => item.id === playerId)
  if (!player) return { ok: false, error: '只能为本队一线队球员使用专业医疗团队' }
  const error = proMedicalTeamUseIssue(game, player, now, locked)
  if (error) return { ok: false, error }
  const until = now + PRO_MEDICAL_TEAM_RECOVERY_MS
  game.injuries ??= {}
  game.injuries[personKey(player)] = until
  game.proMedicalTeamTickets!--
  return { ok: true, playerId, until }
}

export function prepareMatchInjuries(state: MatchState, injuries: GameState['injuries'], now: number): void {
  for (const team of state.teams) {
    for (const player of [...team.players, ...team.bench]) {
      const until = injuries?.[player.personId ?? player.sourceId]
      if (typeof until === 'number' && Number.isFinite(until) && Number.isFinite(now) && until > now) player.injured = true
    }
  }
}

export function recordMatchInjuries(game: GameState, state: MatchState, baseTime: number, useMatchClock: boolean): void {
  for (const entry of state.log) {
    const injury = entry.type === 'injury' ? entry.injury : undefined
    if (!injury || !injury.personId || !Number.isFinite(injury.recoveryDays) || injury.recoveryDays <= 0) continue
    let until = injury.recoverAt
    if (until === undefined) {
      const team = state.teams.find(team => team.side === entry.team)
      if (team?.id === 'player') {
        const level = facilityLevel(economyOf(game).medical)
        injury.recoveryDays = Math.max(1, Math.ceil(injury.recoveryDays * (1 - 0.08 * (level - 1))))
      }
      const time = baseTime + (useMatchClock ? matchRealSeconds(entry.clock, state.durationSeconds) * 1000 : 0)
      until = time + game.season.gameDayMs * injury.recoveryDays
      if (!Number.isFinite(until) || !Number.isFinite(game.season.gameDayMs) || game.season.gameDayMs <= 0) continue
      injury.recoverAt = until
    }
    if (!Number.isFinite(until)) continue
    game.injuries ??= {}
    const previous = game.injuries[injury.personId]
    if (!Number.isFinite(previous) || until > previous) game.injuries[injury.personId] = until
  }
}
