import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { createAppServer, type AppServer } from '../server/app.ts'
import { computeMatchJob, computeMatchJobWithTrace, matchPublicationAt, type MatchJob, type MatchJobResult } from '../server/match-job.ts'
import { createOwnerlessWorld, buildOwnerlessTeams, computeWorldTable } from '../src/game/world.ts'
import { kickoffAtForRound } from '../src/game/calendar.ts'
import { advanceSeasonCup, applySeasonCupPlan, planSeasonCups } from '../src/game/season-cups.ts'
import { PesEngine } from '../src/game/pes/engine.ts'
import type { GameState } from '../src/game/types.ts'
import type { TraceWindowMeta } from '../src/game/pes/trace.ts'
import { matchPlaybackRealSeconds } from '../src/game/match/time.ts'
import { leagueMatchClock } from '../src/game/realtime.ts'
import { fastMatchResult } from './queued-server-helpers.ts'

const dirs: string[] = []
const servers: AppServer[] = []
afterEach(() => {
  for (const app of servers.splice(0)) app.close()
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

async function compute(job: MatchJob): Promise<MatchJobResult> {
  if (job.home.coachId || job.away.coachId) return computeMatchJob(job)
  const result = await fastMatchResult(job)
  result.record.score = { home: 1, away: 0 }
  result.fixture.score = { home: 1, away: 0 }
  return result
}

describe('联机赛季杯赛', () => {
  it('双方共享同一场直播与赛后战报，联赛不顺延且重启幂等', async () => {
    const seed = 319, start = Date.UTC(2026, 10, 9, 12)
    const { world, freeStars, reserveStars } = createOwnerlessWorld(seed, start)
    for (const division of world.divisions) for (const fixture of division.fixtures) if (fixture.round <= 6) {
      fixture.played = true; fixture.score = { home: 1, away: 0 }
    }
    const plan = planSeasonCups(world, seed, kickoffAtForRound(start, 6) + 600_000)!
    applySeasonCupPlan(world, plan)
    world.seasonCupMode = 1
    // 注册只能选先锋队；用社区杯测试双真人。若星联杯较早，补齐前序赛事的公布状态。
    const firstCup = world.seasonCups!.cups.find(cup => cup.id === 'community')!
    const cupFixture = firstCup.rounds[0].fixtures[0]
    const cupAt = cupFixture.kickoffAt
    const cross = world.seasonCups!.cups.find(cup => cup.id === 'cross')!
    for (const date of cross.dates.filter(date => date < cupAt)) {
      const round = cross.rounds.at(-1)!
      expect(round.kickoffAt).toBe(date)
      expect(round.stage).toBe('group')
      for (const fixture of round.fixtures) Object.assign(fixture, { played: true, score: { home: 0, away: 0 } })
      advanceSeasonCup(cross, world.seasonIndex, seed)
    }
    // 前序联赛已公布，后续联赛维持原时刻。
    const names = new Map(world.clubs.map(club => [club.id, club.name]))
    for (const division of world.divisions) {
      for (const fixture of division.fixtures) if (fixture.kickoffAt! < cupAt) { fixture.played = true; fixture.score = { home: 1, away: 0 } }
      division.table = computeWorldTable(division.clubIds!, division.fixtures, names)
    }
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-season-cup-server-'))
    dirs.push(dir)
    fs.writeFileSync(path.join(dir, 'world.json'), JSON.stringify({ seed, startedAt: start, owners: {}, world, teams: buildOwnerlessTeams(world, seed), freeStars, reserveStars }))
    let clock = cupAt - 31 * 60_000
    let app = createAppServer({ dataDir: dir, tickMs: 0, now: () => clock, seasonCups: true, matchQueue: { intervalMs: 0, compute } })
    servers.push(app)
    await new Promise<void>(resolve => app.server.listen(0, '127.0.0.1', resolve))
    let base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
    const register = async (username: string, clubId: string) => {
      const response = await fetch(`${base}/api/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password: 'secret123', clubId }) })
      expect(response.status).toBe(201)
      return response.json() as Promise<{ token: string }>
    }
    const home = await register('cup_home', cupFixture.homeId)
    const away = await register('cup_away', cupFixture.awayId)
    const headers = (token: string) => ({ Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' })
    const load = async (token: string) => (await (await fetch(`${base}/api/game`, { headers: headers(token) })).json()) as { game: GameState; revision: number }
    const stale = await load(home.token)
    const agentToken = (await (await fetch(`${base}/api/agent/token`, { method: 'POST', headers: headers(home.token) })).json() as { token: string }).token
    const agentHeaders = headers(agentToken)
    const agentPlan = { timed: [], staminaBelow: null, onInjury: false, preMatchStaminaBelow: 75 }
    const configured = await fetch(`${base}/api/agent/action`, { method: 'POST', headers: agentHeaders, body: JSON.stringify({ action: 'set_auto_subs', plan: agentPlan }) })
    expect(configured.status).toBe(200)
    // 模拟尚未收到杯赛赛程的旧页面；锁阵仍以服务器世界为准。
    delete stale.game.world!.seasonCups
    stale.game.lineup.tactics.tempo = stale.game.lineup.tactics.tempo === 'fast' ? 'slow' : 'fast'
    clock = cupAt - 30 * 60_000
    const lockedSave = await fetch(`${base}/api/game`, { method: 'PUT', headers: headers(home.token), body: JSON.stringify({ game: stale.game, baseRevision: stale.revision }) })
    expect(lockedSave.status).toBe(409)
    const lockedAgent = await fetch(`${base}/api/agent/action`, { method: 'POST', headers: agentHeaders, body: JSON.stringify({ action: 'set_auto_subs', plan: { ...agentPlan, preMatchStaminaBelow: 50 } }) })
    expect(lockedAgent.status).toBe(400)
    expect((await lockedAgent.json()).error).toContain('阵容已锁定')
    expect((await load(home.token)).game.autoSubs?.preMatchStaminaBelow).toBe(75)
    for (let i = 0; i < 40; i++) await app.runMatchQueue()
    let one = await load(home.token), two = await load(away.token)
    const fixtures = one.game.world!.seasonCups!.cups.flatMap(cup => cup.rounds.flatMap(round => round.fixtures))
    expect(fixtures.filter(fixture => fixture.kickoffAt >= cupAt).every(fixture => !fixture.played && !fixture.score)).toBe(true)
    const nextLeague = one.game.season.fixtures.find(fixture => fixture.kickoffAt! > cupAt)!
    expect(nextLeague.kickoffAt).toBe(cupAt + 2 * 3600_000)
    expect(one.game.challengeHistory).toHaveLength(0)
    clock = cupAt
    one = await load(home.token); two = await load(away.token)
    const beforeHome = structuredClone(one), beforeAway = structuredClone(two)
    expect(one.game.activeMatch).toMatchObject({ preplayed: true, context: { mode: 'cup', isLeague: false, cupFixtureId: cupFixture.id } })
    expect(two.game.activeMatch!.context.homeAway).not.toBe(one.game.activeMatch!.context.homeAway)
    expect(one.game.activeMatch!.context.seed).toBe(two.game.activeMatch!.context.seed)
    const replay = PesEngine.restore(one.game.activeMatch!.engineState as never)
    replay.simulate()
    const expected = replay.state.score
    clock = cupAt + 600_000 - 1
    await app.runMatchQueue()
    expect((await load(home.token)).game.challengeHistory).toHaveLength(0)
    clock++
    await app.runMatchQueue()
    one = await load(home.token); two = await load(away.token)
    expect(one.game.challengeHistory).toHaveLength(1)
    expect(two.game.challengeHistory).toHaveLength(1)
    expect(one.game.challengeHistory[0].id).toBe(two.game.challengeHistory[0].id)
    expect(one.game.challengeHistory[0].score).toEqual(expected)
    expect(two.game.challengeHistory[0].score).toEqual(expected)
    expect(one.game.challengeHistory[0].hasReplay).toBe(true)
    expect((await fetch(`${base}/api/match/replay?id=${one.game.challengeHistory[0].id}`, { headers: headers(home.token) })).status).toBe(200)
    expect([one.game.challengeHistory[0].result, two.game.challengeHistory[0].result].sort()).toEqual(expected.home === expected.away ? ['draw', 'draw'] : ['loss', 'win'])
    expect(one.game.economy!.balance).toBe(beforeHome.game.economy!.balance + 50_000)
    expect(two.game.economy!.balance).toBe(beforeAway.game.economy!.balance + 50_000)
    const oldSave = await fetch(`${base}/api/game`, { method: 'PUT', headers: headers(home.token), body: JSON.stringify({ game: beforeHome.game, baseRevision: beforeHome.revision }) })
    expect(oldSave.status).toBe(409)
    expect((await load(home.token)).game.economy!.balance).toBe(one.game.economy!.balance)
    const publishedCup = one.game.world!.seasonCups!.cups.find(cup => cup.id === firstCup.id)!
    expect(publishedCup.rounds).toHaveLength(2)
    const savedFixture = publishedCup.rounds[0].fixtures.find(fixture => fixture.id === cupFixture.id)!
    expect(savedFixture.playerStats!.length).toBeGreaterThan(0)
    expect(savedFixture.scorers).toBeDefined()
    expect(savedFixture.assisters).toBeDefined()
    const before = structuredClone(one.game.challengeHistory)
    const tampered = structuredClone(one.game)
    tampered.challengeHistory = []
    const saved = await fetch(`${base}/api/game`, { method: 'PUT', headers: headers(home.token), body: JSON.stringify({ game: tampered, baseRevision: one.revision }) })
    expect(saved.status).toBe(200)
    expect((await load(home.token)).game.challengeHistory).toEqual(before)
    await app.flush(); await app.shutdown(); servers.pop()
    app = createAppServer({ dataDir: dir, tickMs: 0, now: () => clock, seasonCups: true, matchQueue: { intervalMs: 0, compute } })
    servers.push(app)
    await new Promise<void>(resolve => app.server.listen(0, '127.0.0.1', resolve))
    base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
    await app.runMatchQueue()
    expect((await load(home.token)).game.challengeHistory).toEqual(before)
  }, 120_000)

  it('决赛加时与逐球点球结束才公布，双方回放一致，奖项重启后不重复发放', async () => {
    const seed = 712, start = Date.UTC(2026, 10, 9, 10), cupAt = Date.UTC(2026, 10, 15, 12)
    const { world, freeStars, reserveStars } = createOwnerlessWorld(seed, start)
    const [homeId, awayId] = world.divisions.find(division => division.divisionId === 'd2-north')!.clubIds!.slice(0, 2)
    for (const division of world.divisions) {
      for (const fixture of division.fixtures) if (fixture.kickoffAt! < cupAt) { fixture.played = true; fixture.score = { home: 1, away: 0 } }
      division.table = computeWorldTable(division.clubIds!, division.fixtures, new Map(world.clubs.map(club => [club.id, club.name])))
    }
    world.seasonCupMode = 1
    world.seasonCups = { version: 1, seasonIndex: 1, qualificationRound: 6, createdAt: cupAt - 24 * 3600_000, delayedLeagueRounds: [], cups: [{
      id: 'community', name: '社区杯', entrants: [homeId, awayId], dates: [cupAt], rounds: [{ round: 1, kickoffAt: cupAt, byes: [], fixtures: [{ id: 'final', cupId: 'community', round: 1, homeId, awayId, kickoffAt: cupAt, played: false }] }],
    }] }
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-season-cup-final-')); dirs.push(dir)
    fs.writeFileSync(path.join(dir, 'world.json'), JSON.stringify({ seed, startedAt: start, owners: {}, world, teams: buildOwnerlessTeams(world, seed), freeStars, reserveStars }))
    let clock = cupAt - 31 * 60_000
    let selected: { job: MatchJob; result: MatchJobResult } | undefined
    const computeFinal = async (job: MatchJob) => {
      if (job.competition?.fixtureId !== 'final') return compute(job)
      expect(job.competition.extraTimeVersion).toBe(1)
      // Reproducible fixture with a shootout, without hand-writing its outcome or trace.
      for (let seed = 1; seed <= 24; seed++) {
        const trial = { ...job, seed }
        if (!computeMatchJob(trial).record.shootout) continue
        const played = computeMatchJobWithTrace(trial)
        selected = { job: trial, result: played.result }
        return played
      }
      throw new Error('test fixture did not reach a shootout')
    }
    let app = createAppServer({ dataDir: dir, tickMs: 0, now: () => clock, seasonCups: true, matchQueue: { intervalMs: 0, compute: computeFinal } }); servers.push(app)
    await new Promise<void>(resolve => app.server.listen(0, '127.0.0.1', resolve))
    let base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
    const register = async (username: string, clubId: string) => {
      const response = await fetch(`${base}/api/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password: 'secret123', clubId }) })
      expect(response.status).toBe(201)
      return response.json() as Promise<{ token: string }>
    }
    const home = await register('final_home', homeId), away = await register('final_away', awayId)
    const headers = (token: string) => ({ Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Connection: 'close' })
    const load = async (token: string) => (await (await fetch(`${base}/api/game`, { headers: headers(token) })).json()) as { game: GameState; revision: number }
    const beforeHome = await load(home.token), beforeAway = await load(away.token)
    clock = cupAt - 30 * 60_000
    for (let i = 0; i < 5; i++) await app.runMatchQueue()
    expect(selected).toBeDefined()
    const { job, result } = selected!
    const finishAt = matchPublicationAt(job, result.record)
    expect(finishAt).toBeGreaterThan(cupAt + 800_000)
    const kicks = result.record.keyEvents.filter(entry => entry.shootoutKick)
    expect(kicks.length).toBeGreaterThan(1)
    for (const at of [cupAt + 600_000, cupAt + Math.ceil(matchPlaybackRealSeconds(kicks[0].clock) * 1000) + 120, finishAt - 1]) {
      clock = at
      await app.runMatchQueue()
      const live = await load(home.token), other = await load(away.token)
      expect(live.game.challengeHistory).toHaveLength(0)
      expect(other.game.challengeHistory).toHaveLength(0)
      expect(live.game.activeMatch).toMatchObject({ extendedLive: true, liveJobId: job.id })
      expect(other.game.activeMatch?.liveJobId).toBe(job.id)
      expect(leagueMatchClock(live.game.activeMatch!, at)).toBeGreaterThanOrEqual(900)
      const loadTrace = async (token: string) => (await (await fetch(`${base}/api/match/live-trace?id=${job.id}&full=1`, { headers: headers(token) })).json()) as TraceWindowMeta
      const meta = await loadTrace(home.token)
      expect(meta.log).toEqual((await loadTrace(away.token)).log)
      const visibleKicks = meta.log.filter(entry => entry.shootoutKick)
      if (at === cupAt + 600_000) expect(visibleKicks).toHaveLength(0)
      else if (at < finishAt - 1) expect(visibleKicks.map(entry => entry.shootoutKick)).toEqual([kicks[0].shootoutKick])
      expect((await fetch(`${base}/api/match/replay?id=${job.id}`, { headers: headers(home.token) })).status).toBe(404)
    }
    clock = finishAt
    await app.runMatchQueue()
    const one = await load(home.token), two = await load(away.token)
    expect(one.game.challengeHistory[0]).toMatchObject({ score: result.record.score, shootout: result.record.shootout, playbackSeconds: result.record.playbackSeconds })
    expect(two.game.challengeHistory[0].shootout).toEqual(result.record.shootout)
    const replayResponse = await fetch(`${base}/api/match/replay?id=${job.id}`, { headers: headers(home.token) })
    expect(replayResponse.status).toBe(200)
    const replayData = await replayResponse.json()
    const replay = PesEngine.restore(replayData.engineState)
    replay.advanceTo(replayData.playbackSeconds)
    expect(replay.state.finished).toBe(true)
    expect(replay.state.shootout).toMatchObject(result.record.shootout!)
    expect(replay.state.log.filter(entry => entry.shootoutKick)).toEqual(kicks)
    const homeWon = one.game.challengeHistory[0].result === 'win'
    const winner = homeWon ? one : two, loser = homeWon ? two : one
    const winnerBefore = homeWon ? beforeHome : beforeAway, loserBefore = homeWon ? beforeAway : beforeHome
    expect(winner.game.economy!.balance).toBe(winnerBefore.game.economy!.balance + 50_000 + 300_000)
    expect(loser.game.economy!.balance).toBe(loserBefore.game.economy!.balance + 50_000)
    expect(winner.game.pve!.cupCeilingClaims?.community).toBe(true)
    expect(winner.game.pve!.trophies).toEqual(expect.arrayContaining([expect.objectContaining({ cupId: 'season-community', ceilingBonus: 100, goldPrize: 300_000 })]))
    expect(loser.game.pve!.trophies.filter(item => item.cupId === 'season-community')).toHaveLength(0)
    const snapshot = { balance: winner.game.economy!.balance, trophies: structuredClone(winner.game.pve!.trophies), claims: structuredClone(winner.game.pve!.seasonCupGoldClaims) }
    await app.flush(); await app.shutdown(); servers.pop()
    app = createAppServer({ dataDir: dir, tickMs: 0, now: () => clock, seasonCups: true, matchQueue: { intervalMs: 0, compute } }); servers.push(app)
    await new Promise<void>(resolve => app.server.listen(0, '127.0.0.1', resolve))
    base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
    await app.runMatchQueue()
    const restored = await load(homeWon ? home.token : away.token)
    expect(restored.game.economy!.balance).toBe(snapshot.balance)
    expect(restored.game.pve!.trophies).toEqual(snapshot.trophies)
    expect(restored.game.pve!.seasonCupGoldClaims).toEqual(snapshot.claims)
  }, 120_000)
})
