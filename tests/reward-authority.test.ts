import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createAppServer, type AppServer } from '../server/app.ts'
import { emptyMatchBook } from '../server/match-job.ts'
import { loadPveContent } from '../src/game/pve-content.ts'
import { personKey } from '../src/game/injury.ts'
import { lineupLockState } from '../src/game/season.ts'
import { readStoredAccounts, readStoredWorld, writeStoredAccounts, writeStoredWorld } from './account-storage-helpers.ts'
import { openAppEvents, requestApp } from './in-memory-app.ts'

beforeAll(loadPveContent)

const directories: string[] = []
const servers: AppServer[] = []
function start(dir: string, now: () => number) {
  const app = createAppServer({ dataDir: dir, tickMs: 0, now })
  servers.push(app)
  return app
}

async function stop(app: AppServer) {
  await app.shutdown()
  servers.splice(servers.indexOf(app), 1)
}

afterEach(async () => {
  for (const app of servers.splice(0)) await app.shutdown()
  for (const dir of directories.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

describe('权威成就、票券与俱乐部外观', () => {
  it('uses authenticated actions and survives restarts, concurrent requests, and stale client saves', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-reward-authority-'))
    directories.push(dir)
    let clock = Date.UTC(2026, 11, 2, 2)
    const first = start(dir, () => clock)
    const register = (username: string) => requestApp(first, '/api/register', { method: 'POST', body: { username, password: 'secret123' } })
    const alice = await register('reward_alice')
    const bob = await register('reward_bob')
    expect(alice.status).toBe(201)
    expect(bob.status).toBe(201)
    await stop(first)

    const state = readStoredAccounts(dir)
    const owner = state.accounts.find(account => account.username === 'reward_alice')!
    owner.game.shop = { points: 1360, seasonClaims: {}, peakClaimedStages: [] }
    owner.game.achievements!.unlocked = {
      feat_tackle_8: clock, feat_season_invincible: clock, feat_peak_80: clock, youth_promote_1: clock,
    }
    owner.game.legendBooks = [{ id: 'sh_mid_destroyer', tier: 'rainbow' }]
    owner.game.cosmetics = { unlockedTitles: [], unlockedKitPatterns: [], unlockedKitTemplates: [], unlockedNameStyles: ['gold'] }
    const [player, heavy] = owner.game.roster
    player.condition = 66
    player.energy = 25
    player.recoveryAt = player.energyAt = clock
    const key = personKey(player)
    const heavyKey = personKey(heavy)
    const until = clock + 6 * owner.game.season.gameDayMs
    const world = readStoredWorld(dir)
    world.matchBook ??= emptyMatchBook()
    world.matchBook.injuries = { [key]: until, [heavyKey]: until + 1 }
    writeStoredWorld(dir, world)
    writeStoredAccounts(dir, state)

    const app = start(dir, () => clock)
    const token = alice.body.token
    const ownId = owner.game.world!.clubs.find(club => club.id === 'player')!.squadKey!
    const get = (route = '/api/game', auth = token) => requestApp(app, route, { token: auth, headers: { 'x-fm-world-summary': '1' } })
    const post = (route: string, body: unknown) => requestApp(app, route, { method: 'POST', token, body })
    const buy = (itemId: string) => post('/api/shop/buy', { itemId })
    const heal = (playerId: string) => post('/api/injury/heal', { playerId })
    const initial = await get()
    expect(initial.body.game.injuries[key]).toBe(until)

    const forged = initial.body.game
    forged.youthEliteGuidanceTickets = forged.youthRefreshTickets = forged.minorInjuryHealTickets = 999
    forged.shop.seasonItemPurchases = { [forged.season.index]: { youth_refresh_ticket: -100 } }
    forged.cosmetics.unlockedKitTemplates = ['kit_retro_collar']
    forged.cosmetics.equippedTitle = 'feat_season_invincible'
    forged.injuries[key] = clock + 1
    delete forged.injuries[heavyKey]
    forged.legendBooks.push({ id: 'sh_lane_cut', tier: 'rainbow' })
    expect((await requestApp(app, '/api/game', {
      method: 'PUT', token, body: { game: forged, baseRevision: initial.body.revision },
    })).status).toBe(200)
    let latest = (await get()).body
    expect(latest.game.injuries).toMatchObject({ [key]: until, [heavyKey]: until + 1 })
    expect(latest.game.shop.seasonItemPurchases).toBeUndefined()
    expect(latest.game.youthRefreshTickets).toBeUndefined()
    expect(latest.game.cosmetics.equippedTitle).toBeUndefined()
    expect(latest.game.legendBooks).toEqual([{ id: 'sh_mid_destroyer', tier: 'rainbow' }])
    expect((await post('/api/club/cosmetics', { equippedTitle: 'feat_season_invincible' })).status).toBe(400)

    const duplicate = await post('/api/achievements/claim', { id: 'feat_tackle_8' })
    expect(duplicate.status).toBe(200)
    expect(duplicate.body).toMatchObject({ youthRefreshTickets: 1, duplicateSkillBooks: [{ id: 'sh_mid_destroyer', tier: 'rainbow' }] })
    for (const id of ['feat_season_invincible', 'feat_peak_80', 'youth_promote_1']) {
      expect((await post('/api/achievements/claim', { id })).status).toBe(200)
    }
    expect((await buy('kit_retro_collar')).status).toBe(200)
    expect((await buy('kit_retro_collar')).status).toBe(400)
    const appearance = { equippedTitle: 'feat_season_invincible', equippedKitTemplate: 'kit_retro_collar', equippedKitPattern: 'feat_peak_80', equippedNameStyle: 'gold' }
    const bobState = (await get('/api/game', bob.body.token)).body
    const feed = openAppEvents(app, bob.body.token, bobState.revision)
    expect((await post('/api/club/cosmetics', appearance)).status).toBe(200)
    await vi.waitFor(() => expect(feed.events()).toContainEqual({ type: 'club-cosmetics', clubId: ownId, ...appearance }), { timeout: 5000 })
    const profile = await get(`/api/world/club?id=${ownId}`, bob.body.token)
    expect(profile.body.club).toMatchObject(appearance)
    expect(profile.body.club).not.toHaveProperty('unlockedTitles')
    const snapshot = await get('/api/world/teams', bob.body.token)
    expect(snapshot.body.clubs.find((club: { id: string }) => club.id === ownId)).toMatchObject(appearance)
    const sent = await post('/api/chat', { text: '俱乐部外观上线', share: { kind: 'honors' }, equippedTitle: 'forged' })
    expect(sent.status).toBe(200)
    expect(sent.body.message).toMatchObject({ ...appearance, share: { kind: 'honors' } })
    await vi.waitFor(() => expect(feed.events()).toContainEqual(expect.objectContaining({
      type: 'chat', mode: 'append', message: expect.objectContaining({ ...appearance, text: '俱乐部外观上线' }),
    })), { timeout: 5000 })
    const unequip = await post('/api/club/cosmetics', { equippedTitle: null })
    expect(unequip.body.game.cosmetics.equippedTitle).toBeUndefined()
    const changed = await get(`/api/world/club?id=${ownId}`, bob.body.token)
    expect(changed.body.club.equippedTitle).toBeUndefined()
    expect(changed.body.club.equippedKitTemplate).toBe(appearance.equippedKitTemplate)
    await vi.waitFor(() => {
      const latestCosmeticEvent = feed.events().filter(event => event.type === 'club-cosmetics').at(-1)
      expect(latestCosmeticEvent).toMatchObject({ clubId: ownId, equippedKitTemplate: 'kit_retro_collar' })
      expect(latestCosmeticEvent).not.toHaveProperty('equippedTitle')
    }, { timeout: 5000 })
    feed.close()

    for (let attempt = 0; attempt < 4; attempt++) {
      const purchase = await buy('youth_refresh_ticket')
      expect(purchase.status).toBe(200)
      expect(purchase.body.price).toBe(150)
    }
    expect((await buy('youth_refresh_ticket')).status).toBe(400)
    for (let attempt = 0; attempt < 3; attempt++) {
      const purchase = await buy('minor_injury_heal_ticket')
      expect(purchase.status).toBe(200)
      expect(purchase.body.price).toBe(120)
    }
    expect((await buy('minor_injury_heal_ticket')).status).toBe(400)
    latest = (await get()).body
    expect(latest.game.shop.points).toBe(0)
    const member = latest.game.youth.members[1]
    const guidance = await post('/api/youth/action', {
      action: 'buy_guidance', guidanceId: 'elite', playerId: member.player.id, baseRevision: latest.revision,
    })
    expect(guidance.status).toBe(200)
    expect(guidance.body).toMatchObject({ price: 0, usedTicket: true, game: { youthEliteGuidanceTickets: 0 } })
    const outcomes = await Promise.all(Array.from({ length: 2 }, () =>
      post('/api/youth/action', { action: 'refresh_intake', baseRevision: guidance.body.revision })))
    expect(outcomes.map(result => result.status).sort()).toEqual([200, 409])
    expect(outcomes.find(result => result.status === 200)?.body.game).toMatchObject({
      youthRefreshTickets: 4, youth: { intake: { refreshCount: 1 } },
    })

    const beforeHeal = (await get()).body
    expect((await heal(heavy.id)).status).toBe(400)
    expect((await heal(bob.body.game.roster[0].id)).status).toBe(400)
    const healed = await heal(player.id)
    expect(healed.status).toBe(200)
    expect(healed.body.game.minorInjuryHealTickets).toBe(2)
    expect(healed.body.game.injuries[key]).toBeUndefined()
    expect(healed.body.game.roster.find((item: { id: string }) => item.id === player.id)).toMatchObject({ condition: 66, energy: 25 })
    expect(readStoredWorld(dir).matchBook?.injuries[key]).toBeUndefined()
    expect((await heal(player.id)).status).toBe(400)
    const stale = healed.body.game
    stale.injuries = beforeHeal.game.injuries
    expect((await requestApp(app, '/api/game', { method: 'PUT', token, body: { game: stale, baseRevision: healed.body.revision } })).status).toBe(200)
    expect((await get()).body.game.injuries[key]).toBeUndefined()
    expect((await get('/api/game', bob.body.token)).body.game.injuries[key]).toBeUndefined()

    const kickoff = lineupLockState((await get()).body.game, clock).kickoffAt
    clock++
    const challenge = await post('/api/peak/start', { stage: 1 })
    expect(challenge.status).toBe(200)
    const active = await heal(heavy.id)
    expect(active.status).toBe(400)
    expect(active.body.error).toContain('比赛进行中')
    delete challenge.body.game.activeMatch
    expect((await requestApp(app, '/api/game', {
      method: 'PUT', token, body: { game: challenge.body.game, baseRevision: challenge.body.revision },
    })).status).toBe(200)
    clock = kickoff - 5 * 60_000
    const locked = await heal(heavy.id)
    expect(locked.status).toBe(400)
    expect(locked.body.error).toContain('阵容已锁定')
    await stop(app)

    const reopened = start(dir, () => clock)
    const saved = (await requestApp(reopened, '/api/game', { token })).body.game
    expect(saved.injuries[key]).toBeUndefined()
    expect(saved.minorInjuryHealTickets).toBe(2)
    expect(saved.cosmetics.equippedKitTemplate).toBe('kit_retro_collar')
    expect(saved.shop.seasonItemPurchases[saved.season.index]).toEqual({ youth_refresh_ticket: 4, minor_injury_heal_ticket: 3 })
  }, 90_000)
})
