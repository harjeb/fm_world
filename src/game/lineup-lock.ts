import type { Fixture, GameState } from './types.ts'
import { kickoffAtForRound, seasonRoundKickoff, SEASON_ROUNDS } from './calendar.ts'

export function playerFixture(game: GameState, round = game.season.round): Fixture | undefined {
  return game.season.fixtures.find((fixture) => fixture.round === round && fixture.isPlayer)
}

export function roundKickoffAt(game: GameState, round = game.season.round): number {
  return game.world?.seasonCups ? seasonRoundKickoff(game.season, round) : kickoffAtForRound(game.season.startedAt, round, game.season.clockShift)
}

/** 开赛前这么久锁定阵容：锁了之后不能再改首发 / 替补 / 职责 / 战术 / 自动换人。 */
export const LINEUP_LOCK_MS = 30 * 60_000

/**
 * 联机阵容锁：当前轮开赛前 30 分钟到本轮结算之前不能再改阵容。
 * 本轮已经结算（fixture.played）后立即解锁，方便准备下一轮。
 */
export function lineupLockState(game: GameState, now = Date.now()): { locked: boolean; lockAt: number; kickoffAt: number } {
  if (game.shared) {
    const future = game.season.fixtures.filter((fixture) => fixture.isPlayer && !fixture.played && roundKickoffAt(game, fixture.round) > now)
      .sort((a, b) => a.round - b.round)[0]
    const leagueAt = future ? roundKickoffAt(game, future.round) : undefined
    const clubId = game.world?.clubs.find(club => club.id === 'player')?.squadKey
    const cupAt = clubId ? game.world?.seasonCups?.cups.flatMap(cup => cup.rounds.flatMap(round => round.fixtures))
      .filter(fixture => !fixture.played && fixture.kickoffAt > now && (fixture.homeId === clubId || fixture.awayId === clubId))
      .map(fixture => fixture.kickoffAt).sort((a, b) => a - b)[0] : undefined
    const kickoffAt = Math.min(leagueAt ?? Infinity, cupAt ?? Infinity)
    if (!Number.isFinite(kickoffAt)) {
      const next = roundKickoffAt(game, Math.min(SEASON_ROUNDS, game.season.round + 1))
      return { locked: false, lockAt: next - LINEUP_LOCK_MS, kickoffAt: next }
    }
    const lockAt = kickoffAt - LINEUP_LOCK_MS
    // 已开球的场次输入已经持久化；即使重启恢复时尚在排队，也能准备下一场。
    return { locked: now >= lockAt, lockAt, kickoffAt }
  }
  const current = playerFixture(game, game.season.round)
  if (current && !current.played) {
    const kickoff = roundKickoffAt(game, game.season.round)
    return { locked: now >= kickoff - LINEUP_LOCK_MS, lockAt: kickoff - LINEUP_LOCK_MS, kickoffAt: kickoff }
  }
  // 本轮已结算时，锁的是下一轮：上一轮踢完后到下一轮开赛前 30 分钟之间仍然可以准备阵容。
  const next = Math.min(SEASON_ROUNDS, game.season.round + 1)
  const kickoff = roundKickoffAt(game, next)
  const target = playerFixture(game, next)
  const lockAt = kickoff - LINEUP_LOCK_MS
  return { locked: !!target && !target.played && now >= lockAt, lockAt, kickoffAt: kickoff }
}
