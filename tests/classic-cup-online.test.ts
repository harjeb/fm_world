import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { createAppServer } from '../server/app.ts'
import { computeMatchJob, type MatchJob } from '../server/match-job.ts'
import { buildOwnerlessTeams, createOwnerlessWorld } from '../src/game/world.ts'
import { CLASSIC_CUP_ID, CLASSIC_CUP_LOCK_MS, createClassicCup, type ClassicCupView } from '../src/game/events/classic-cup.ts'
import { HOUR_MS, roundsKickedOff } from '../src/game/calendar.ts'
import { LEAGUE_REALTIME_MS } from '../src/game/match/time.ts'
import type { GameState } from '../src/game/types.ts'
import { fastMatchResult } from './queued-server-helpers.ts'

it('联机活动走独立报名和锁阵队列，赛后只写参赛者战报，重启不重复恢复体能', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'fm-classic-online-'))
  const seed = 9172, startedAt = Date.UTC(2026, 10, 1, 2)
  const schedule = createClassicCup({ index: 5, startedAt }, seed)
  const eventAt = schedule.kickoffs[0]
  let clock = schedule.enrollmentCloses - 60_000
  const { world, freeStars, reserveStars } = createOwnerlessWorld(seed, startedAt)
  world.seasonIndex = 5
  for (const d of world.divisions) {
    d.index = 5
    for (const f of d.fixtures) if (f.kickoffAt! < eventAt + HOUR_MS) { f.played = true; f.score = { home: 0, away: 0 } }
  }
  writeFileSync(join(dir, 'world.json'), JSON.stringify({
    seed, startedAt, owners: {}, world, freeStars, reserveStars, teams: buildOwnerlessTeams(world, seed), aiRound: roundsKickedOff(startedAt, eventAt + HOUR_MS), aiRolloverRecoveryVersion: 2,
  }))
  const compute = async (job: MatchJob) => {
    if (job.classicFixtureId && (job.home.coachId || job.away.coachId)) return computeMatchJob(job)
    const result = await fastMatchResult(job)
    if (job.classicFixtureId) Object.assign(result.record, { isLeague: false, mode: 'cup', cupId: CLASSIC_CUP_ID, cupFixtureId: job.classicFixtureId })
    return result
  }
  const create = () => createAppServer({ dataDir: dir, now: () => clock, tickMs: 0, matchQueue: { intervalMs: 0, compute } })
  let app = create()
  const listen = async () => {
    await new Promise<void>(resolve => app.server.listen(0, '127.0.0.1', resolve))
    return `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
  }
  try {
    let base = await listen()
    const register = async (username: string, clubId: string) => {
      const res = await fetch(`${base}/api/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password: 'secret123', clubId }) })
      expect(res.status).toBe(201)
      return (await res.json() as { token: string }).token
    }
    const request = (token: string, path: string, body?: object) => fetch(`${base}${path}`, { headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}) })
    const event = async (token: string, body?: object) => {
      const response = await request(token, '/api/season-events/classic', body)
      expect(response.status).toBe(200)
      return (await response.json() as { cup: ClassicCupView }).cup
    }
    const load = async (token: string) => (await (await request(token, '/api/game')).json() as { game: GameState }).game
    const alice = await register('classic_probe_1', 'd2n_01'), bob = await register('classic_probe_2', 'd2n_02'), charlie = await register('classic_probe_3', 'd2n_03')
    await event(alice, { action: 'enroll', templateId: 'bra', roster: [{ id: 'tampered' }], condition: 999 })
    await event(bob, { action: 'enroll', templateId: 'bra' })
    const before = await event(alice)
    expect(before.registered).toBe(2)
    expect(before).toMatchObject({ canEnroll: true, canEdit: true })
    expect(before.opponent).toBeUndefined()
    expect(before.own!.team.players.every(p => p.condition === 100 && p.id !== 'tampered')).toBe(true)
    expect(before.own!.entry).not.toHaveProperty('coachId')
    const main = await load(alice)
    expect(main.roster.every(p => !p.id.startsWith('nc5'))).toBe(true)
    clock = schedule.enrollmentCloses
    expect(eventAt - CLASSIC_CUP_LOCK_MS).toBe(clock)
    const draw = await event(alice)
    expect(draw).toMatchObject({ canEnroll: false, canEdit: false })
    expect(draw.opponent).toBeDefined()
    const wrong = await request(alice, '/api/season-events/classic', { action: 'lineup', lineup: before.own!.team.lineup, expected: before.own!.entry.lineage })
    expect(wrong.status).toBe(400)
    for (let i = 0; i < 22; i++) await app.runMatchQueue()
    const locked = await event(alice)
    expect(locked.canEdit).toBe(false)
    expect(locked.table!.seats).toHaveLength(32)
    expect(locked.table!.fixtures).toHaveLength(48)
    expect(locked.table!.fixtures.every(f => !f.score)).toBe(true)
    const aliceClubName = main.clubName
    const bobClubName = (await load(bob)).clubName
    const humanTeams = locked.teams.filter(team => !team.ai)
    expect(humanTeams).toHaveLength(2)
    expect(humanTeams.map(team => team.clubName).sort()).toEqual([aliceClubName, bobClubName].sort())
    expect(locked.teams.filter(team => team.ai).every(team => team.clubName === undefined)).toBe(true)

    // 未报名玩家 charlie 在报名截止后也能看到公开赛程、积分榜与玩家世界球队名
    const spectator = await event(charlie)
    expect(spectator.own).toBeUndefined()
    expect(spectator.opponent).toBeUndefined()
    expect(spectator.canEnroll).toBe(false)
    expect(spectator.canEdit).toBe(false)
    expect(spectator.table!.seats).toHaveLength(32)
    expect(spectator.table!.fixtures).toHaveLength(48)
    expect(spectator.standings).toHaveLength(8)
    expect(spectator.teams.filter(team => !team.ai).map(team => team.clubName).sort()).toEqual([aliceClubName, bobClubName].sort())
    expect((await load(alice)).activeMatch).toBeUndefined()
    clock = eventAt
    const live = (await load(alice)).activeMatch
    expect(live?.context.cupId).toBe(CLASSIC_CUP_ID)
    expect(live?.preplayed).toBe(true)
    clock = eventAt + LEAGUE_REALTIME_MS
    await app.runMatchQueue()
    const after = await event(alice)
    expect(after.table!.round).toBe(2)
    const archive = await load(alice)
    const ownRecords = archive.challengeHistory.filter(r => r.cupId === CLASSIC_CUP_ID)
    expect(ownRecords).toHaveLength(1)
    expect(ownRecords[0].id).toBe(live!.liveJobId)
    expect((await request(alice, `/api/match/replay?id=${ownRecords[0].id}`)).status).toBe(200)
    expect((await request(bob, `/api/match/replay?id=${ownRecords[0].id}`)).status).toBe(404)
    expect(archive.matchHistory).toEqual(main.matchHistory)
    expect(archive.injuries).toEqual(main.injuries)
    await app.shutdown()
    app = create()
    base = await listen()
    await app.runMatchQueue()
    const restored = await event(alice)
    expect(restored.own!.entry.condition).toEqual(after.own!.entry.condition)
    expect((await load(alice)).challengeHistory.filter(r => r.cupId === CLASSIC_CUP_ID)).toHaveLength(1)
  } finally {
    await app.shutdown()
    rmSync(dir, { recursive: true, force: true })
  }
})
