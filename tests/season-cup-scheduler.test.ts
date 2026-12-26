import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createOwnerlessWorld, buildOwnerlessTeams } from '../src/game/world.ts'
import { seedAIClubs } from '../src/game/ai-club.ts'
import { SEASON_CUP_REWARDS } from '../src/game/data/season-cup-rewards.ts'
import { crossCupLowerTierGateReceipt } from '../src/game/season-cup-rewards.ts'
import { kickoffAtForRound } from '../src/game/calendar.ts'
import { paysSeasonCupAppearanceGold, seasonRoundKickoff } from '../src/game/season-cups.ts'
import { MatchQueue } from '../server/match-queue.ts'
import { MatchScheduler } from '../server/match-scheduler.ts'
import { emptyMatchBook, seasonCupJobId, type MatchJob, type MatchJobResult } from '../server/match-job.ts'
import type { MatchRecord } from '../src/game/types.ts'

const dirs: string[] = []
const queues: MatchQueue[] = []
afterEach(() => {
  for (const queue of queues.splice(0)) queue.close()
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

function result(job: MatchJob): MatchJobResult {
  const players = [...job.home.team.players, ...job.away.team.players]
  const appearances = Object.fromEntries(players.map(player => [player.id, 0]))
  const conditionLoss = Object.fromEntries(players.map(player => [player.id, 0]))
  for (const locked of [job.home, job.away]) for (const starter of locked.team.lineup.starters) {
    appearances[starter.playerId] = 90
    conditionLoss[starter.playerId] = 70
  }
  const shootout = job.competition?.leg === 2 ? { home: 5, away: 4 } : undefined
  const record = { id: job.id, score: { home: 1, away: 0 }, ...(shootout ? { shootout } : {}), playerStats: [] } as unknown as MatchRecord
  return { id: job.id, record, fixture: { score: record.score, matchId: job.id }, injuries: {}, conditionLoss, appearances, cards: [] }
}

describe('赛季杯赛任务调度', () => {
  it('先公布较早联赛再锁杯赛；开球十分钟后统一公布，下一轮与体能只结算一次', async () => {
    const start = Date.UTC(2026, 10, 9, 12)
    const world = createOwnerlessWorld(19, start).world
    const teams = buildOwnerlessTeams(world, 19)
    for (const division of world.divisions) for (const fixture of division.fixtures) if (fixture.round <= 6) {
      fixture.played = true; fixture.score = { home: 1, away: 0 }
    }
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-season-cup-'))
    dirs.push(dir)
    const queue = new MatchQueue(dir, { intervalMs: 0, compute: async job => result(job) })
    queues.push(queue)
    const shared = { seed: 19, world, teams, matchBook: emptyMatchBook() }
    let persisted = 0
    const scheduler = new MatchScheduler(queue, shared, id => ({ team: structuredClone(teams[id]), injuries: {}, suspended: [], medical: 1, ai: true }), () => { persisted++ }, true)
    scheduler.refresh(kickoffAtForRound(start, 6) + 600_000)
    expect(world.seasonCups).toBeDefined()
    const cups = world.seasonCups!.cups
    const date = Math.min(...cups.map(cup => cup.dates[0]))
    const nextLeague = world.divisions[0].fixtures.find(f => f.kickoffAt! > date)!
    expect(seasonRoundKickoff(world.divisions[0], nextLeague.round)).toBe(date + 2 * 3600_000)
    const first = cups.flatMap(cup => cup.rounds[0].kickoffAt === date ? cup.rounds[0].fixtures : [])
    expect(first).toHaveLength(16)
    // 有更早的联赛未完成时不能锁杯赛。
    scheduler.refresh(date - 30 * 60_000)
    expect(first.every(fixture => !queue.entries.has(seasonCupJobId(world.seasonIndex, fixture.cupId, fixture.id)))).toBe(true)
    // 前序联赛在测试中手动标为已公布，清掉其模拟排队项。
    queue.entries.clear()
    for (const division of world.divisions) for (const fixture of division.fixtures) if (fixture.kickoffAt! < date) {
      fixture.played = true; fixture.score = { home: 1, away: 0 }
    }
    scheduler.refresh(date - 30 * 60_000)
    expect(queue.entries.size).toBe(16)
    for (let i = 0; i < 16; i++) await queue.pump(date - 30 * 60_000)
    expect([...queue.entries.values()].every(entry => entry.status === 'ready')).toBe(true)
    expect(first.every(fixture => !fixture.played && !fixture.score)).toBe(true)
    scheduler.refresh(date + 600_000 - 1)
    expect(first.every(fixture => !fixture.played && !fixture.score)).toBe(true)
    // 杯赛公布后才能锁定两小时后的联赛。
    scheduler.refresh(date + 90 * 60_000)
    expect(first.every(fixture => fixture.played && fixture.matchId)).toBe(true)
    expect(cups.filter(cup => cup.dates[0] === date).every(cup => cup.rounds.length === 2)).toBe(true)
    expect(first.every(fixture => queue.entries.get(seasonCupJobId(world.seasonIndex, fixture.cupId, fixture.id))?.status === 'published')).toBe(true)
    const chosen = first[0].homeId
    const locked = queue.read(first[0].matchId!).input.home
    const playerId = locked.team.lineup.starters[0].playerId
    const player = teams[chosen].players.find(item => item.id === playerId)!
    expect(player.condition).toBeLessThan(100)
    const condition = player.condition
    scheduler.refresh(date + 90 * 60_000)
    expect(player.condition).toBe(condition)
    expect(persisted).toBeGreaterThan(0)
  })

  it('十五个杯赛档期走完整届赛事，所有冠军、比赛数量与赛程均确定且不重复', async () => {
    const start = Date.UTC(2026, 10, 9, 12)
    const world = createOwnerlessWorld(25, start).world
    const teams = buildOwnerlessTeams(world, 25)
    for (const division of world.divisions) for (const fixture of division.fixtures) if (fixture.round <= 6) { fixture.played = true; fixture.score = { home: 1, away: 0 } }
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-season-cup-full-')); dirs.push(dir)
    const queue = new MatchQueue(dir, { intervalMs: 0, compute: async job => result(job) }); queues.push(queue)
    const aiClubs = seedAIClubs(world, 25)
    const shared = { seed: 25, world, teams, aiClubs, matchBook: emptyMatchBook() }
    const scheduler = new MatchScheduler(queue, shared, id => ({ team: structuredClone(teams[id]), injuries: {}, suspended: [], medical: 1, ai: true }), () => {}, true)
    scheduler.refresh(kickoffAtForRound(start, 6) + 600_000)
    const cups = world.seasonCups!.cups
    const dates = [...new Set(cups.flatMap(cup => cup.dates))].sort((a, b) => a - b)
    expect(dates).toHaveLength(15)
    for (const date of dates) {
      for (const division of world.divisions) for (const fixture of division.fixtures) if (fixture.kickoffAt! < date) { fixture.played = true; fixture.score ??= { home: 1, away: 0 } }
      scheduler.refresh(date - 30 * 60_000)
      const count = [...queue.entries.values()].filter(entry => entry.status === 'queued').length
      for (let i = 0; i < count; i++) await queue.pump(date - 30 * 60_000)
      scheduler.refresh(date + 600_000 - 1)
      expect(cups.flatMap(cup => cup.rounds).filter(round => round.kickoffAt === date).flatMap(round => round.fixtures).every(fixture => !fixture.played)).toBe(true)
      scheduler.refresh(date + 600_000)
      expect(cups.flatMap(cup => cup.rounds).filter(round => round.kickoffAt === date).flatMap(round => round.fixtures).every(fixture => fixture.played)).toBe(true)
    }
    expect(cups.every(cup => cup.championId && cup.entrants.includes(cup.championId))).toBe(true)
    for (const cup of cups) {
      const champion = aiClubs[cup.championId!]
      expect(champion.cupCeilingClaims?.[cup.id]).toBe(true)
      expect(champion.achievements?.claimed.trophy_1).toBeDefined()
      expect(champion.seasonCupGoldClaims?.[`champion:1:${cup.id}`]).toBe(SEASON_CUP_REWARDS[cup.id].champion)
      for (const round of cup.rounds) for (const fixture of round.fixtures) for (const club of [fixture.homeId, fixture.awayId]) {
        const opponent = fixture.homeId === club ? fixture.awayId : fixture.homeId
        const gate = crossCupLowerTierGateReceipt({
          cupId: cup.id, ownTier: world.clubs.find(c => c.id === club)?.tier,
          opponentTier: world.clubs.find(c => c.id === opponent)?.tier, opponentEconomy: aiClubs[opponent].economy,
        })
        const expected = paysSeasonCupAppearanceGold(fixture) ? SEASON_CUP_REWARDS[cup.id].appearance + gate : undefined
        expect(aiClubs[club].seasonCupGoldClaims?.[`match:${fixture.matchId}`]).toBe(expected)
      }
    }
    expect(cups.map(cup => cup.rounds.reduce((sum, round) => sum + round.fixtures.length, 0))).toEqual([15, 19, 19, 77])
    expect([...queue.entries.values()].filter(entry => entry.status === 'published')).toHaveLength(130)
    const cross = cups.find(cup => cup.id === 'cross')!
    for (const round of cross.rounds) for (const fixture of round.fixtures) {
      const { input } = queue.read(fixture.matchId!)
      const decisive = round.stage !== 'group' && round.leg !== 1
      expect(input.competition?.extraTimeVersion).toBe(decisive ? 1 : undefined)
      if (round.leg === 2) expect(fixture.shootout).toEqual({ home: 5, away: 4 })
    }
    const before = JSON.stringify({ cups: world.seasonCups, book: shared.matchBook, aiClubs })
    scheduler.refresh(dates.at(-1)! + 600_000)
    expect(JSON.stringify({ cups: world.seasonCups, book: shared.matchBook, aiClubs })).toBe(before)
  }, 120_000)

  it('S5+ 正式杯赛锁阵遵守 FFP 25 人注册名单：自动剔除未注册成年首发并清理 ffpMeta', async () => {
    const start = Date.UTC(2026, 10, 9, 12)
    const world = createOwnerlessWorld(23, start).world
    world.seasonIndex = 5
    const teams = buildOwnerlessTeams(world, 23)
    for (const division of world.divisions) for (const fixture of division.fixtures) if (fixture.round <= 6) {
      fixture.played = true; fixture.score = { home: 1, away: 0 }
    }
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-season-cup-ffp-'))
    dirs.push(dir)
    const queue = new MatchQueue(dir, { intervalMs: 0, compute: async job => result(job) })
    queues.push(queue)
    const shared = { seed: 23, world, teams, matchBook: emptyMatchBook() }
    const scheduler = new MatchScheduler(queue, shared, id => ({ team: structuredClone(teams[id]), injuries: {}, suspended: [], medical: 1, ai: true }), () => {}, true)
    scheduler.refresh(kickoffAtForRound(start, 6) + 600_000)
    const cups = world.seasonCups!.cups
    const date = Math.min(...cups.map(cup => cup.dates[0]))
    const first = cups.flatMap(cup => cup.rounds[0].kickoffAt === date ? cup.rounds[0].fixtures : [])
    const targetFixture = first[0]
    const clubId = targetFixture.homeId
    const team = teams[clubId]
    // 扩充到 26 名成年球员，并故意把原首发第 2 人排除出 FFP 注册名单
    while (team.players.length < 26) {
      const clone = structuredClone(team.players[team.players.length - 1])
      clone.id = `${clubId}-extra-${team.players.length}`
      clone.age = 24
      delete clone.youthOrigin
      team.players.push(clone)
    }
    for (const p of team.players) {
      p.age = 24
      delete p.youthOrigin
    }
    const unregisteredId = team.lineup.starters[1].playerId
    const registeredIds = team.players.map(p => p.id).filter(id => id !== unregisteredId).slice(0, 25)
    expect(registeredIds).not.toContain(unregisteredId)

    queue.entries.clear()
    for (const division of world.divisions) for (const fixture of division.fixtures) if (fixture.kickoffAt! < date) {
      fixture.played = true; fixture.score = { home: 1, away: 0 }
    }
    const clubTier = world.clubs.find(c => c.id === clubId)!.tier
    const ffpScheduler = new MatchScheduler(
      queue,
      shared,
      id => {
        const cloned = structuredClone(teams[id])
        if (id === clubId) {
          return {
            team: cloned,
            injuries: {},
            suspended: [],
            medical: 1,
            coachId: 'coach-1',
            ffpMeta: { tier: clubTier, accountId: 'coach-1', ffp: { seasonIndex: 5, registeredIds, history: [] } as any },
          }
        }
        return { team: cloned, injuries: {}, suspended: [], medical: 1, ai: true }
      },
      () => {},
      true,
    )
    ffpScheduler.refresh(date - 30 * 60_000)
    const count = [...queue.entries.values()].filter(entry => entry.status === 'queued').length
    for (let i = 0; i < count; i++) await queue.pump(date - 30 * 60_000)
    const jobId = seasonCupJobId(world.seasonIndex, targetFixture.cupId, targetFixture.id)
    const lockedHome = queue.read(jobId).input.home
    const usedIds = [...lockedHome.team.lineup.starters.map(s => s.playerId), ...lockedHome.team.lineup.bench]
    expect(usedIds).not.toContain(unregisteredId)
    expect(lockedHome.ffpMeta).toBeUndefined()
  })
})
