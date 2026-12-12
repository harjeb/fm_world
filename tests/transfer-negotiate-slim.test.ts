import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createAppServer } from '../server/app.ts'
import { primaryPosition } from '../src/game/ai-club.ts'
import { basePlayerMarketValue } from '../src/game/pricing.ts'
import { createInitialGame } from '../src/game/state.ts'
import { enquireClubTransfer, evaluateStructuredOffer } from '../src/game/transfer-negotiation.ts'
import type { GameState } from '../src/game/types.ts'
import { buildOwnerlessTeams, createOwnerlessWorld } from '../src/game/world.ts'

describe('transfer negotiate slim patch, broadcast source, and seasonCupHistory slimming', () => {
  it('returns slim patches for negotiate/400, suppresses same-client SSE bounce, and slims seasonCupHistory', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'fm-nego-slim-'))
    const seed = 7331
    const startedAt = Date.UTC(2026, 11, 1, 6)
    const clock = startedAt + 60_000
    const { world, freeStars, reserveStars } = createOwnerlessWorld(seed, startedAt)
    world.seasonIndex = 5
    for (const division of world.divisions) division.index = 5
    const ownClubId = 'd2n_01'
    const otherClubId = 'd2n_02'
    const thirdClubId = 'd2n_03'
    world.seasonCupHistory = [
      {
        version: 1,
        seasonIndex: 4,
        qualificationRound: 6,
        createdAt: startedAt - 86_400_000,
        delayedLeagueRounds: [],
        cups: [
          {
            id: 'cross',
            name: '星联杯',
            entrants: [ownClubId, otherClubId, thirdClubId],
            dates: [startedAt - 80_000_000],
            championId: ownClubId,
            rounds: [
              {
                round: 1,
                kickoffAt: startedAt - 80_000_000,
                byes: [],
                fixtures: [
                  {
                    id: 'hist-own-1',
                    cupId: 'cross',
                    round: 1,
                    homeId: ownClubId,
                    awayId: otherClubId,
                    kickoffAt: startedAt - 80_000_000,
                    played: true,
                    score: { home: 2, away: 1 },
                    winnerId: ownClubId,
                    matchId: 'm-own-1',
                    scorers: [{ playerId: 'p-own-scorer', name: 'Own', teamId: ownClubId, goals: 2 }],
                    assisters: [{ playerId: 'p-own-assist', name: 'Assist', teamId: ownClubId, assists: 1 }],
                    playerStats: [{ id: 'p-own-scorer', name: 'Own', side: 'home', position: 'ST', minutes: 90, goals: 2, assists: 0, shots: 4, shotsOnTarget: 3, passes: 20, passesCompleted: 18, tackles: 0, tacklesWon: 0, saves: 0, fouls: 0, yellowCards: 0, redCards: 0, rating: 8.4 }],
                  },
                  {
                    id: 'hist-ai-2',
                    cupId: 'cross',
                    round: 1,
                    homeId: otherClubId,
                    awayId: thirdClubId,
                    kickoffAt: startedAt - 80_000_000,
                    played: true,
                    score: { home: 1, away: 0 },
                    winnerId: otherClubId,
                    matchId: 'm-ai-2',
                    scorers: [{ playerId: 'p-ai-scorer', name: 'AI', teamId: otherClubId, goals: 1 }],
                    assisters: [{ playerId: 'p-ai-assist', name: 'AIAssist', teamId: otherClubId, assists: 1 }],
                    playerStats: [{ id: 'p-ai-scorer', name: 'AI', side: 'home', position: 'ST', minutes: 90, goals: 1, assists: 0, shots: 3, shotsOnTarget: 2, passes: 15, passesCompleted: 12, tackles: 1, tacklesWon: 1, saves: 0, fouls: 0, yellowCards: 0, redCards: 0, rating: 7.5 }],
                  },
                ],
              },
            ],
          },
        ],
      },
    ]
    const teams = buildOwnerlessTeams(world, seed)
    writeFileSync(join(dir, 'world.json'), JSON.stringify({
      seed, startedAt, owners: {}, world, freeStars, reserveStars, teams, aiRolloverRecoveryVersion: 2,
    }))

    const app = createAppServer({ dataDir: dir, now: () => clock, tickMs: 0 })
    await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve))
    const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`

    try {
      const regRes = await fetch(`${base}/api/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'nego_slim_coach', password: randomUUID(), clubId: ownClubId }),
      })
      expect(regRes.status).toBe(201)
      const { token } = await regRes.json() as { token: string }
      const clientId = 'tab-nego-1'
      const slimHeaders = {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'X-FM-Slim': '1',
        'X-FM-Lazy-Cup': '1',
        'X-FM-Client': clientId,
      }

      // 1. Slim GET /api/game strips playerStats/assisters from seasonCupHistory & non-own scorers, keeps own scorers + championId
      const snapRes = await fetch(`${base}/api/game`, { headers: slimHeaders })
      expect(snapRes.status).toBe(200)
      const snap = await snapRes.json() as { game: GameState; revision: number }
      const histFixtures = snap.game.world?.seasonCupHistory?.[0]?.cups?.[0]?.rounds?.[0]?.fixtures ?? []
      expect(histFixtures).toHaveLength(2)
      const ownHist = histFixtures.find((f) => f.id === 'hist-own-1')!
      const aiHist = histFixtures.find((f) => f.id === 'hist-ai-2')!
      expect(ownHist.playerStats).toBeUndefined()
      expect(ownHist.assisters).toBeUndefined()
      expect(ownHist.scorers).toHaveLength(1)
      expect(aiHist.playerStats).toBeUndefined()
      expect(aiHist.assisters).toBeUndefined()
      expect(aiHist.scorers).toBeUndefined()
      expect(snap.game.world?.seasonCupHistory?.[0]?.cups?.[0]?.championId).toBe(ownClubId)

      // Pick a real sellable target from ai-offers
      const offersRes = await fetch(`${base}/api/transfer/ai-offers`, { headers: slimHeaders })
      expect(offersRes.status).toBe(200)
      const { offers } = await offersRes.json() as { offers: Array<{ teamId: string; asking: number | null; player: { id: string; name: string } }> }
      const target = offers.find((o) => o.asking !== null && o.asking > 0 && o.asking < 50_000_000) ?? offers[0]!
      expect(target).toBeTruthy()

      // Open SSE stream for the same clientId and observe events
      const sseAbort = new AbortController()
      const sseRes = await fetch(
        `${base}/api/events?token=${encodeURIComponent(token)}&client=${encodeURIComponent(clientId)}&lazyCup=1&slim=1&delta=1&sinceRevision=${snap.revision}`,
        { signal: sseAbort.signal },
      )
      expect(sseRes.status).toBe(200)
      const sseReader = sseRes.body!.getReader()
      const decoder = new TextDecoder()
      const sseEvents: Array<{ type?: string; source?: string; revision?: number }> = []
      const drainSseUntil = async (targetRev: number, timeoutMs = 1500) => {
        const deadline = Date.now() + timeoutMs
        let buf = ''
        while (Date.now() < deadline) {
          const timer = setTimeout(() => {}, 50)
          const chunk = await Promise.race([
            sseReader.read(),
            new Promise<{ done: true; value: undefined }>((resolve) => setTimeout(() => resolve({ done: true, value: undefined }), 120)),
          ])
          clearTimeout(timer)
          if (chunk.value) {
            buf += decoder.decode(chunk.value, { stream: true })
            for (const part of buf.split('\n\n')) {
              const line = part.split('\n').find((l) => l.startsWith('data: '))
              if (line) {
                try { sseEvents.push(JSON.parse(line.slice(6))) } catch { /* ignore */ }
              }
            }
            const lastSep = buf.lastIndexOf('\n\n')
            if (lastSep >= 0) buf = buf.slice(lastSep + 2)
          }
          if (sseEvents.some((e) => (e.revision ?? 0) >= targetRev)) break
        }
      }
      // Wait briefly for initial SSE handshake
      await drainSseUntil(snap.revision, 250)

      // 2. 400 validation error on /api/transfer/negotiate returns NO full game payload
      const badRes = await fetch(`${base}/api/transfer/negotiate`, {
        method: 'POST',
        headers: { ...slimHeaders, 'X-FM-Base-Rev': String(snap.revision) },
        body: JSON.stringify({
          stage: 'club',
          teamId: target.teamId,
          playerId: target.player.id,
          structured: { upfront: 10_000, installments: { seasons: 2, total: 500_000 } }, // < 50% upfront -> 400
        }),
      })
      expect(badRes.status).toBe(400)
      const badText = await badRes.text()
      const badJson = JSON.parse(badText) as { ok?: boolean; error?: string; game?: unknown }
      expect(badJson.ok).toBe(false)
      expect(badJson.game).toBeUndefined()
      expect(badText.length).toBeLessThan(2000)

      // 3. Stage 1 negotiation with matching X-FM-Base-Rev returns tiny slim patch (not full game)
      const stage1Offer = Math.max(10_000, Math.round((target.asking ?? 100_000) * 0.85))
      const stage1Res = await fetch(`${base}/api/transfer/negotiate`, {
        method: 'POST',
        headers: { ...slimHeaders, 'X-FM-Base-Rev': String(snap.revision) },
        body: JSON.stringify({
          stage: 'club',
          teamId: target.teamId,
          playerId: target.player.id,
          structured: { upfront: stage1Offer },
        }),
      })
      expect(stage1Res.status).toBe(200)
      const stage1Text = await stage1Res.text()
      const stage1Json = JSON.parse(stage1Text) as {
        ok: boolean
        revision: number
        baseRevision?: number
        patchComplete?: boolean
        patch?: Record<string, unknown>
        game?: unknown
        session?: { id: string; stage: string }
      }
      expect(stage1Json.ok).toBe(true)
      expect(stage1Json.game).toBeUndefined()
      expect(stage1Json.patchComplete).toBe(true)
      expect(stage1Json.baseRevision).toBe(snap.revision)
      expect(stage1Json.revision).toBe(snap.revision + 1)
      expect(stage1Json.patch).toBeTruthy()
      expect(Object.keys(stage1Json.patch!).sort()).toEqual(['negotiationSessions', 'transferLedger'])
      expect(stage1Text.length).toBeLessThan(8000)

      // 4. Same-client SSE receives state-sync with matching source (NO state-patch or full state bounce)
      await drainSseUntil(stage1Json.revision, 1000)
      const revEvent = sseEvents.find((e) => e.revision === stage1Json.revision)
      expect(revEvent?.type).toBe('state-sync')
      expect(revEvent?.source).toBe(clientId)
      expect(sseEvents.some((e) => e.revision === stage1Json.revision && (e.type === 'state' || e.type === 'state-patch'))).toBe(false)

      // 5. Stale/missing X-FM-Base-Rev falls back cleanly to full game snapshot for backward compatibility
      const fallbackRes = await fetch(`${base}/api/transfer/negotiate`, {
        method: 'POST',
        headers: slimHeaders, // no X-FM-Base-Rev
        body: JSON.stringify({
          stage: 'club',
          teamId: target.teamId,
          playerId: target.player.id,
          sessionId: stage1Json.session?.id,
          structured: { upfront: Math.max(stage1Offer, target.asking ?? stage1Offer) },
        }),
      })
      expect(fallbackRes.status).toBe(200)
      const fallbackJson = await fallbackRes.json() as { ok: boolean; game?: GameState; revision: number }
      expect(fallbackJson.ok).toBe(true)
      expect(fallbackJson.game).toBeTruthy()
      expect(fallbackJson.revision).toBe(stage1Json.revision + 1)

      await sseReader.cancel().catch(() => {})
      sseAbort.abort()
    } finally {
      await app.shutdown()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('rebalances unplayed S5 divisions by CA and rebuilds randomized fixtures once on startup migration', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'fm-s5-rebal-'))
    const seed = 7555
    const startedAt = Date.UTC(2026, 11, 12, 14) // 22:00 CST
    const clock = startedAt - 90 * 60_000 // 20:30 CST (before 21:30 lock)
    const { world, freeStars, reserveStars } = createOwnerlessWorld(seed, startedAt)
    world.seasonIndex = 5
    for (const division of world.divisions) division.index = 5
    // Corrupt D2 conferences so all strong clubs sit in north and weak in south, and create fixed non-random R1 pairings
    const d2Clubs = world.clubs.filter((c) => c.tier === 'division2')
    d2Clubs.forEach((c, idx) => { c.conference = idx < 20 ? 'north' : 'south' })
    const teams = buildOwnerlessTeams(world, seed)
    // Make first 20 D2 teams super strong and last 20 weak so CA snake rebalance MUST redistribute them
    d2Clubs.forEach((c, idx) => {
      const team = teams[c.id]
      if (!team) return
      const targetVal = idx < 20 ? 1100 : 300
      for (const p of team.players) {
        for (const k of ['passing', 'shooting', 'dribbling', 'tackling', 'strength', 'speed', 'acceleration'] as const) {
          p.attrs[k] = targetVal
        }
      }
    })
    writeFileSync(join(dir, 'world.json'), JSON.stringify({
      seed, startedAt, owners: {}, world, freeStars, reserveStars, teams, aiRolloverRecoveryVersion: 2, s5ZoneFixtureRebalanceVersion: 1,
    }))

    // First boot registers a coach (with version=1 so migration doesn't run yet)
    let app = createAppServer({ dataDir: dir, now: () => clock, tickMs: 0 })
    await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve))
    let base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
    let token = ''
    let beforeChampSig = ''
    try {
      const regRes = await fetch(`${base}/api/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 's5_rebal_coach', password: randomUUID(), clubId: d2Clubs[0].id }),
      })
      expect(regRes.status).toBe(201)
      token = (await regRes.json() as { token: string }).token
      // Manually overwrite champions R1 fixtures order in sqlite to simulate pre-7d91b91 fixed fixtures and clear migration flag
      await app.flush()
      await app.shutdown()
      const { DatabaseSync } = await import('node:sqlite')
      const db = new DatabaseSync(join(dir, 'accounts.sqlite'))
      const metaRow = db.prepare("SELECT data FROM world_parts WHERE name = 'meta'").get() as { data: string }
      const meta = JSON.parse(metaRow.data)
      delete meta.s5ZoneFixtureRebalanceVersion
      db.prepare("UPDATE world_parts SET data = ? WHERE name = 'meta'").run(JSON.stringify(meta))
      const worldRow = db.prepare("SELECT data FROM world_parts WHERE name = 'world'").get() as { data: string }
      const storedWorld = JSON.parse(worldRow.data)
      // Reverse champions fixtures as legacy fixed order marker
      storedWorld.divisions[0].fixtures.reverse()
      beforeChampSig = storedWorld.divisions[0].fixtures.map((f: { round: number; homeId: string; awayId: string }) => `${f.round}:${f.homeId}>${f.awayId}`).join(',')
      db.prepare("UPDATE world_parts SET data = ? WHERE name = 'world'").run(JSON.stringify(storedWorld))
      db.close()

      // Second boot: triggers one-time S5 pre-kickoff CA rebalance + randomized fixture rebuild!
      app = createAppServer({ dataDir: dir, now: () => clock, tickMs: 0 })
      await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve))
      base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`

      const snapRes = await fetch(`${base}/api/game`, {
        headers: { Authorization: `Bearer ${token}`, 'X-FM-Slim': '1', 'X-FM-Lazy-Cup': '1' },
      })
      expect(snapRes.status).toBe(200)
      const snap = await snapRes.json() as { game: GameState; revision: number }
      // D2 north & south should now be balanced (10 strong + 10 weak each instead of 20 strong in north!)
      const strongSet = new Set(d2Clubs.slice(0, 20).map((c) => c.id))
      const northStrong = snap.game.world!.clubs.filter((c) => c.tier === 'division2' && c.conference === 'north' && strongSet.has(c.squadKey ?? c.id)).length
      const southStrong = snap.game.world!.clubs.filter((c) => c.tier === 'division2' && c.conference === 'south' && strongSet.has(c.squadKey ?? c.id)).length
      expect(northStrong).toBe(10)
      expect(southStrong).toBe(10)

      // Champions division fixtures rebuilt with new buildLeagueFixtures (different from reversed legacy order)
      const champDiv = snap.game.world!.divisions.find((d) => d.divisionId === 'champions')!
      const afterChampSig = champDiv.fixtures.map((f) => `${f.round}:${f.homeId}>${f.awayId}`).join(',')
      expect(afterChampSig).not.toBe(beforeChampSig)

      // Account's own season & aiTeams match its post-rebalance division
      expect(snap.game.season.clubIds).toContain('player')
      expect(snap.game.season.fixtures.length).toBe(380)
      expect(snap.game.aiTeams).toHaveLength(19)
      for (const team of snap.game.aiTeams) {
        expect(snap.game.season.clubIds).toContain(team.id)
      }
    } finally {
      await app.shutdown()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('evaluates structured swap/sell-on/installment offers identically in online preview without full seller team', () => {
    const game = createInitialGame(7339)
    const seller = game.aiTeams[0]
    const target = seller.players.find((p) => !p.positions.GK)!
    const intel = enquireClubTransfer(game, seller, target)
    expect(intel.weakestBaseCaByPos).toBeDefined()
    expect(Object.keys(intel.weakestBaseCaByPos!).length).toBeGreaterThan(0)

    const wantedPos = intel.wantedPositions[0] ?? primaryPosition(target)
    const swapCandidate = game.roster.find((p) => !p.positions.GK && primaryPosition(p) === wantedPos)
      ?? game.roster.find((p) => !p.positions.GK)!
    const offer = {
      upfront: 683_000,
      installments: { seasons: 2 as const, total: 200_000 },
      sellOnProfitPct: 0.1,
      swapPlayerIds: [swapCandidate.id],
    }

    const serverEval = evaluateStructuredOffer({
      game,
      targetTeam: seller,
      targetPlayer: target,
      offer,
      wantedPositions: intel.wantedPositions,
    })
    const onlinePreviewEval = evaluateStructuredOffer({
      game,
      offer,
      wantedPositions: intel.wantedPositions,
      baseTargetValue: basePlayerMarketValue(target),
      targetAge: target.age,
      targetPrimaryPos: primaryPosition(target),
      weakestBaseCaByPos: intel.weakestBaseCaByPos,
    })
    expect(onlinePreviewEval).toEqual(serverEval)
    expect(onlinePreviewEval.valid).toBe(true)
    expect(onlinePreviewEval.effectiveValue).toBeGreaterThan(offer.upfront)
  })
})
