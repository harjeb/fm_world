import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { readStoredWorld } from './account-storage-helpers.ts'
import { createRandomPlayer } from '../src/game/data/random-players.ts'
import { drawMarketTalents, startTalentSeason } from '../src/game/talents.ts'
import { MatchQueue } from '../server/match-queue.ts'
import { createAppServer } from '../server/app.ts'
import { HOUR_MS, seasonEndAt } from '../src/game/calendar.ts'
import { ensureStaffMarket } from '../src/game/club-staff.ts'
import { seedAIClubs } from '../src/game/ai-club.ts'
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
  const teams = buildOwnerlessTeams(world, seed)
  const aiClubs = seedAIClubs(world, seed)
  const funded = world.clubs.find(c => c.tier === 'champions')!.id
  aiClubs[funded].tycoon = { startedSeason: 7, expiresSeason: 8, sponsorName: 'Test', grantAmount: 65_000_000, round: 4 }
  const ledger = startTalentSeason(undefined, 7, 80)
  const p = createRandomPlayer({ seed: 123, position: 'ST', detailedPosition: 'CF', tier: 2, targetBaseCa: 210 })
  p.marketDay = 1
  p.age = 17
  drawMarketTalents(ledger, 1, [p], () => 0, () => 0.99)
  delete p.marketDay
  const team = Object.values(teams).at(-1)!
  const slot = team.players.findIndex(q => !q.starKey && q.positions.GK <= 0)
  const replaced = team.players[slot]
  for (const starter of team.lineup.starters) if (starter.playerId === replaced.id) starter.playerId = p.id
  team.players[slot] = p
  writeFileSync(join(dir, 'world.json'), JSON.stringify({
    seed, startedAt, owners: {}, world, freeStars, reserveStars, teams, aiClubs, talentLedger: ledger,
    // Skip catch-up training for unowned clubs. Their matches still go through the scheduler.
    aiRound: 38, aiRolloverRecoveryVersion: 2,
  }))
  let staffLocked = false
  const app = createAppServer({
    dataDir: dir, now: () => now, tickMs: 0, matchQueue: {
      intervalMs: 0, compute: async job => {
        if ([job.home, job.away].some(t => t.coachId && (t.staffEffects?.injuryRiskMultiplier ?? 1) < 1)) staffLocked = true
        const result = await fastMatchResult(job)
        for (const side of ['home', 'away'] as const) {
          if (!job[side].team.players.some(q => q.id === p.id)) continue
          result.record.playerStats.push({
            playerId: side + ':' + p.id, sourceId: p.id, side, minutes: 90, goals: 4, name: p.name,
            passes: 4, passesCompleted: 4, shots: 4, tackles: 0, interceptions: 0, distance: 5000,
            staminaLeft: 50, touches: 8, rating: 9,
          })
        }
        return result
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
      const data = await response.json() as { game: GameState; revision: number; slates: DailyPredictionSlate[]; error?: string }
      expect(response.status, path + ' ' + (data.error ?? '')).toBe(200)
      return data
    }
    const { game, slates } = await call('season-events/predictions')
    expect(game.season.index).toBe(7)
    expect(JSON.stringify(game)).not.toMatch(/"localTalents"|"talentLedger"|"assignment"/)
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
    expect(synced.youth?.scoutReport).toBeUndefined()
    expect(synced.predictions?.tickets[0].settled?.outcomeHits).toBe(3)
    expect((await call('game')).game.predictions?.stats.threeOfThreeCount).toBe(1)
    now = startedAt + 23 * HOUR_MS
    await drainServerQueue(app, dir, now)
    const { game: scouted, revision } = await call('game')
    const report = scouted.youth!.scoutReport!
    expect(report.region).toBe('africa')
    expect(report.candidates).toHaveLength(0)
    expect(report.briefs).toHaveLength(4)
    for (const brief of report.briefs!) {
      expect(brief).not.toHaveProperty('potentialStars')
      expect(brief).toHaveProperty('potentialRange')
    }
    const playerId = report.briefs![0].id
    expect(report.briefs![0].ranges).toHaveLength(3)
    await call('youth/action', { action: 'investigate', playerId, baseRevision: revision })
    now += 36 * HOUR_MS
    await drainServerQueue(app, dir, now)
    const detailed = await call('game')
    const investigation = detailed.game.youth!.scoutInvestigation!
    expect(investigation.retained).toBeUndefined()
    expect(investigation.brief).toHaveProperty('potentialStars')
    expect(investigation.brief).not.toHaveProperty('potentialRange')
    expect(investigation.brief?.ranges.some(r => r.hidden)).toBe(true)
    await call('youth/action', { action: 'sign', playerId, baseRevision: detailed.revision })
    const afterSigning = (await call('game')).game.youth!
    expect(afterSigning.members.some(m => m.player.id === playerId)).toBe(true)
    expect(afterSigning.scoutReport?.briefs).toHaveLength(4)
    expect(afterSigning.scoutInvestigation).toBeUndefined()
    expect(afterSigning.intake.signed).toHaveLength(0)
    now = seasonEndAt(world.seasonStartedAt)
    await drainServerQueue(app, dir, now)
    const next = (await call('game')).game
    expect(next.season.index).toBe(8)
    const stored = readStoredWorld(dir)
    expect(stored.aiClubs?.[funded]?.tycoon?.lastGrantSeason).toBe(8)
    expect(stored.world.tycoons?.[funded]?.lastGrantSeason).toBe(8)
    expect(stored.talentLedger?.entries[p.id]?.assignment.grants).toHaveLength(1)
    expect(JSON.stringify(next)).not.toMatch(/"localTalents"|"talentLedger"|"assignment"/)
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
