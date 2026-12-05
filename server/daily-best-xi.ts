import { beijingDayIndex } from '../src/game/calendar.ts'
import {
  DAILY_BEST_XI_VERSION,
  extractMatchPerfs,
  findLatestSettledBeijingDay,
  fixtureKickoffMs,
  selectTierDailyBestXI,
  WORLD_TIERS,
} from '../src/game/daily-best-xi.ts'
import type { DailyMatchPlayerPerf, WorldState } from '../src/game/types.ts'
import type { MatchQueue } from './match-queue.ts'

function sameRounds(a: readonly number[], b: readonly number[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i])
}

/**
 * 全服共享世界的「每日最佳阵容」定稿（按冠军/精英/先锋三个级别分别评选）：
 * - 每天北京时间 22:30 统一公布，汇总当日（北京时间 02:00–22:00）该级别全部已赛场次评分并更新 11 人最佳阵容；
 * - 22:30 之前或比赛尚在直播窗口时绝不提前剧透，继续展示上一已结算日；
 * - 写时复制更新 `world.dailyBestXI`，不修改已分发给在线账号的只读快照引用。
 */
export function publishDailyBestXI(world: WorldState, matchQueue: MatchQueue, now: number): boolean {
  const clubsById = new Map(world.clubs.map((club) => [club.id, club]))
  let changed = false

  for (const tier of WORLD_TIERS) {
    const settled = findLatestSettledBeijingDay(world, tier, now, { checkRealtime: true })
    if (!settled) continue

    const current = world.dailyBestXI?.[tier]
    if (
      current &&
      current.version === DAILY_BEST_XI_VERSION &&
      current.seasonIndex === world.seasonIndex &&
      current.dayIndex === settled.dayIndex &&
      sameRounds(current.rounds, settled.rounds)
    ) {
      continue
    }

    const tierDivisions = world.divisions.filter(
      (division) => division.tier === tier && division.index === world.seasonIndex,
    )
    const perfs: DailyMatchPlayerPerf[] = []
    let blocked = false

    for (const division of tierDivisions) {
      for (const fixture of division.fixtures) {
        if (!fixture.played || !fixture.score) continue
        const kickoff = fixtureKickoffMs(division, fixture)
        if (beijingDayIndex(kickoff) !== settled.dayIndex) continue
        if (!fixture.matchId) continue
        if (!matchQueue.ready(fixture.matchId)) {
          blocked = true
          break
        }
        try {
          const { input, result } = matchQueue.read(fixture.matchId)
          const homeClub = clubsById.get(input.home.team.id)
          const awayClub = clubsById.get(input.away.team.id)
          perfs.push(
            ...extractMatchPerfs({
              tier,
              divisionId: division.divisionId ?? tier,
              round: fixture.round,
              dayIndex: settled.dayIndex,
              homeTeam: {
                ...input.home.team,
                name: homeClub?.name ?? input.home.team.name,
                color: homeClub?.color ?? input.home.team.color,
              },
              awayTeam: {
                ...input.away.team,
                name: awayClub?.name ?? input.away.team.name,
                color: awayClub?.color ?? input.away.team.color,
              },
              score: result.record.score,
              playerStats: result.record.playerStats ?? [],
            }),
          )
        } catch {
          // 历史比赛任务已被外部清理时容错跳过，避免阻塞其余场次。
        }
      }
      if (blocked) break
    }

    if (blocked || perfs.length === 0) continue

    const best = selectTierDailyBestXI({
      tier,
      seasonIndex: world.seasonIndex,
      dayIndex: settled.dayIndex,
      rounds: settled.rounds,
      updatedAt: settled.settledAt,
      perfs,
    })
    if (!best) continue

    world.dailyBestXI = { ...world.dailyBestXI, [tier]: best }
    changed = true
  }

  return changed
}
