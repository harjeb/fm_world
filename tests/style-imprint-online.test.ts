import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { createAppServer } from '../server/app.ts'
import type { MatchJob } from '../server/match-job.ts'
import { emptyPlayerStats } from '../src/game/match/team.ts'
import { LEAGUE_REALTIME_MS } from '../src/game/match/time.ts'
import { LINEUP_LOCK_MS } from '../src/game/season.ts'
import type { GameState } from '../src/game/types.ts'
import { buildOwnerlessTeams, createOwnerlessWorld } from '../src/game/world.ts'
import { drainServerQueue, fastMatchResult } from './queued-server-helpers.ts'

it('联机烙印只走校验接口，锁阵时不可换，公布后只结算一次并抵御旧存档和重连', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'fm-imprint-online-'))
  const seed = 9189, startedAt = Date.UTC(2026, 11, 1, 6)
  let clock = startedAt - LINEUP_LOCK_MS - 60_000
  const { world, freeStars, reserveStars } = createOwnerlessWorld(seed, startedAt)
  world.seasonIndex = 5
  for (const division of world.divisions) division.index = 5
  const clubId = 'd2n_01'
  const division = world.divisions.find(d => d.clubIds?.includes(clubId))!
  const firstLeague = division.fixtures.find(f => f.round === 1 && (f.homeId === clubId || f.awayId === clubId))!
  const cupAt = firstLeague.kickoffAt! + 60 * 60_000
  const cupFixture = { id: 'style-imprint-cup', cupId: 'community' as const, round: 1, homeId: firstLeague.homeId, awayId: firstLeague.awayId, kickoffAt: cupAt, played: false }
  world.seasonCupMode = 1
  world.seasonCups = {
    version: 1, seasonIndex: 5, qualificationRound: 1, createdAt: startedAt, drawSeed: seed, delayedLeagueRounds: [],
    cups: [{ id: 'community', name: '社区杯', entrants: [cupFixture.homeId, cupFixture.awayId], dates: [cupAt], rounds: [{ round: 1, kickoffAt: cupAt, fixtures: [cupFixture], byes: [] }] }],
  }
  writeFileSync(join(dir, 'world.json'), JSON.stringify({
    seed, startedAt, owners: {}, world, freeStars, reserveStars, teams: buildOwnerlessTeams(world, seed), aiRolloverRecoveryVersion: 2,
  }))
  const compute = async (job: MatchJob) => {
    const result = await fastMatchResult(job)
    if (job.competition) {
      Object.assign(result.record, { isLeague: false, mode: 'cup', cupId: `season-${job.competition.cupId}`, score: { home: 1, away: 0 } })
      result.fixture.score = result.record.score
    }
    for (const [side, locked] of [['home', job.home], ['away', job.away]] as const) {
      const starter = locked.team.players.find(p => p.id === locked.team.lineup.starters[0]?.playerId)
      if (!starter?.styleImprint) continue
      result.record.playerStats.push({ ...emptyPlayerStats(starter, side), minutes: 90, position: 'GK', styleImprintId: starter.styleImprint.id })
    }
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
    const register = await fetch(`${base}/api/register`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'style_imprint_coach', password: randomUUID(), clubId }),
    })
    expect(register.status).toBe(201)
    const { token } = await register.json() as { token: string }
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
    type Snapshot = { game: GameState; revision: number }
    const load = async (): Promise<Snapshot> => (await fetch(`${base}/api/game`, { headers })).json()
    const request = (path: string, method: string, body: object) => fetch(`${base}${path}`, { method, headers, body: JSON.stringify(body) })
    const initial = await load()
    expect(initial.game.season.index).toBe(5)
    const playerId = initial.game.lineup.starters[0].playerId
    const own = (game: GameState) => game.roster.find(p => p.id === playerId)!
    const change = (id: string, baseRevision: number) => request('/api/club/style-imprint', 'POST', { playerId, id, baseRevision, xp: 240 })
    const fixture = initial.game.season.fixtures.find(f => f.isPlayer && !f.played)!
    const at = fixture.kickoffAt!
    clock = at - LINEUP_LOCK_MS - 1
    const invalid = await change('box-wall', initial.revision)
    expect(invalid.status).toBe(400)
    expect(await invalid.text()).toContain('85')
    expect(own((await load()).game).styleImprint).toEqual(own(initial.game).styleImprint)
    const selected = await change('seal-angle', initial.revision)
    expect(selected.status, selected.status === 200 ? '' : await selected.clone().text()).toBe(200)
    const snapshot = await selected.json() as Snapshot
    expect(own(snapshot.game).styleImprint).toEqual({ id: 'seal-angle', xp: 0 })
    expect((await change('claim-cross', initial.revision)).status).toBe(409)
    own(snapshot.game).styleImprint!.xp = 240
    const put = (value: Snapshot) => request('/api/game', 'PUT', { game: value.game, baseRevision: value.revision })
    const forged = await put(snapshot)
    expect(forged.status).toBe(200)
    expect(await forged.json()).toMatchObject({ resync: true })
    const before = await load()
    expect(own(before.game).styleImprint).toEqual({ id: 'seal-angle', xp: 0 })
    clock = at - LINEUP_LOCK_MS
    expect((await change('claim-cross', before.revision)).status).toBe(400)
    await app.runMatchQueue()
    clock = at + LEAGUE_REALTIME_MS - 1
    expect(own((await load()).game).styleImprint?.xp).toBe(0)
    clock++
    await drainServerQueue(app, dir, clock)
    const after = await load()
    expect(own(after.game).styleImprint).toEqual({ id: 'seal-angle', xp: 8 })
    expect(after.game.matchHistory[0].styleImprintGains).toEqual([expect.objectContaining({ playerId, after: 8, base: 8 })])
    const opponentId = fixture.homeId === 'player' ? fixture.awayId : fixture.homeId
    const opponent = (game: GameState) => game.aiTeams.find(team => team.id === opponentId)!
    expect(opponent(after.game).players.filter(p => p.styleImprint?.xp === 8)).toHaveLength(1)
    const report = await fetch(`${base}/api/match/record?id=${after.game.matchHistory[0].id}`, { headers })
    expect(report.status).toBe(200)
    expect(await report.json()).toMatchObject({ record: { styleImprintGains: after.game.matchHistory[0].styleImprintGains } })
    // With the current revision but the old field, a stale client still cannot roll back progress.
    delete own(after.game).styleImprint
    expect((await put(after)).status).toBe(200)
    expect(own((await load()).game).styleImprint?.xp).toBe(8)
    await app.flush(); await app.shutdown()
    app = create()
    base = await listen()
    await app.runMatchQueue()
    const reloaded = await load()
    expect(own(reloaded.game).styleImprint?.xp).toBe(8)
    expect(opponent(reloaded.game).players.filter(p => p.styleImprint?.xp === 8)).toHaveLength(1)
    expect(reloaded.game.matchHistory.filter(record => record.id === after.game.matchHistory[0].id)).toHaveLength(1)
    const switched = await change('claim-cross', reloaded.revision)
    expect(switched.status).toBe(200)
    expect(own((await switched.json() as Snapshot).game).styleImprint).toEqual({ id: 'claim-cross', xp: 0 })
    clock = cupAt + LEAGUE_REALTIME_MS
    for (let i = 0; i < 8; i++) await app.runMatchQueue()
    const cupResult = await load()
    expect(own(cupResult.game).styleImprint).toEqual({ id: 'claim-cross', xp: 8 })
    expect(cupResult.game.challengeHistory.find(record => record.cupId === 'season-community')?.styleImprintGains).toEqual([expect.objectContaining({ id: 'claim-cross', playerId, before: 0, after: 8 })])
    expect(own((await load()).game).styleImprint?.xp).toBe(8)
  } finally {
    await app.shutdown()
    rmSync(dir, { recursive: true, force: true })
  }
})
