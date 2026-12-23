import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { MatchQueue } from '../server/match-queue.ts'
import { createAppServer } from '../server/app.ts'
import { seasonEndAt } from '../src/game/calendar.ts'
import { ensureStaffMarket } from '../src/game/club-staff.ts'
import type { DailyPredictionSlate } from '../src/game/events/match-prediction.ts'
import type { GameState } from '../src/game/types.ts'
import { buildOwnerlessTeams, createOwnerlessWorld } from '../src/game/world.ts'
import { drainServerQueue, fastMatchResult } from './queued-server-helpers.ts'

it('keeps S7 staff, region and prediction settlement across server sync and the season rollover', async () => {
  const seed = 9124
  const startedAt = Date.UTC(2026, 11, 1, 2)
  let now = startedAt
  const dir = mkdtempSync(join(tmpdir(), 'fm-s7-online-'))
  const { world, freeStars, reserveStars } = createOwnerlessWorld(seed, startedAt)
  world.seasonIndex = 7
  for (const division of world.divisions) division.index = 7
  writeFileSync(join(dir, 'world.json'), JSON.stringify({
    seed, startedAt, owners: {}, world, freeStars, reserveStars, teams: buildOwnerlessTeams(world, seed),
    // Skip catch-up training for unowned clubs. Their matches still go through the scheduler.
    aiRound: 38, aiRolloverRecoveryVersion: 2,
  }))
  let staffLocked = false
  const app = createAppServer({
    dataDir: dir, now: () => now, tickMs: 0, matchQueue: {
      intervalMs: 0, compute: async job => {
        if ([job.home, job.away].some(t => t.coachId && (t.staffEffects?.injuryRiskMultiplier ?? 1) < 1)) staffLocked = true
        return fastMatchResult(job)
      },
    },
  })
  // Run a round of deterministic jobs per scheduler tick, retaining real storage and publication.
  const pump = MatchQueue.prototype.pump
  const batch = vi.spyOn(MatchQueue.prototype, 'pump').mockImplementation(async function (this: MatchQueue, at: number) {
    for (let i = 0; i < 40; i++) await pump.call(this, at)
  })
  try {
    await new Promise<void>(resolve => app.server.listen(0, '127.0.0.1', resolve))
    const base = 'http://127.0.0.1:' + (app.server.address() as AddressInfo).port
    const session = await fetch(base + '/api/register', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 's7probe', password: randomUUID().slice(0, 16) }),
    })
    expect(session.status).toBe(201)
    const { token } = await session.json() as { token: string }
    const call = async (path: string, body?: object) => {
      const response = await fetch(base + '/api/' + path, {
        method: body ? 'POST' : 'GET',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: body && JSON.stringify(body),
      })
      const data = await response.json() as { game: GameState; slates: DailyPredictionSlate[]; error?: string }
      expect(response.status, path + ' ' + (data.error ?? '')).toBe(200)
      return data
    }
    const { game, slates } = await call('season-events/predictions')
    expect(game.season.index).toBe(7)
    const medic = ensureStaffMarket(game).market.find(c => c.role === 'physio_director')!
    await call('club/staff/hire', { candidateId: medic.id })
    await call('youth/scout-region', { region: 'africa' })
    const slate = slates.find(s => s.lockAt > now)!
    expect(slate?.fixtures).toHaveLength(3)
    await call('season-events/predictions/submit', {
      slateId: slate.slateId,
      picks: slate.fixtures.map(f => ({ matchId: f.matchId, stake: 0, outcome: 'draw' })),
    })
    now = slate.kickoffAt + 11 * 60_000
    await drainServerQueue(app, dir, now)
    const synced = (await call('game')).game
    expect(staffLocked).toBe(true)
    expect(synced.youth?.scoutRegion).toBe('africa')
    expect(synced.predictions?.tickets[0].settled?.outcomeHits).toBe(3)
    expect((await call('game')).game.predictions?.stats.threeOfThreeCount).toBe(1)
    now = seasonEndAt(world.seasonStartedAt)
    await drainServerQueue(app, dir, now)
    const next = (await call('game')).game
    expect(next.season.index).toBe(8)
    expect(next.world?.history.some(s => s.seasonIndex === 7)).toBe(true)
    expect(next.youth?.scoutRegion).toBe('africa')
    if (medic.contractSeasons > 1) expect(next.staff?.slots.physio_director?.paidThroughSeason).toBe(8)
    else expect(next.staff?.slots.physio_director).toBeUndefined()
  } finally {
    batch.mockRestore()
    app.close()
    rmSync(dir, { recursive: true, force: true })
  }
}, 300_000)
