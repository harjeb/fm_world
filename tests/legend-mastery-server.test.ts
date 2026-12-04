import { afterEach, beforeAll, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createAppServer, type AppServer } from '../server/app.ts'
import { finishMatch, restoreActiveEngine } from '../src/game/actions.ts'
import { ensureClubCosmetics } from '../src/game/club-cosmetics.ts'
import { SS_LEGEND_TEAMS, SSS_LEGEND_TEAMS } from '../src/game/data/legend-teams.ts'
import { LEGEND_KIT_REWARDS } from '../src/game/data/kit-rewards.ts'
import { loadPveContent } from '../src/game/pve-content.ts'
import { attrHardLimit } from '../src/game/scale.ts'
import { ALL_ATTRIBUTES, type GameState } from '../src/game/types.ts'
import { readStoredAccounts, writeStoredAccounts } from './account-storage-helpers.ts'
import { requestApp } from './in-memory-app.ts'

beforeAll(loadPveContent)

let app: AppServer | undefined
let dir: string | undefined
afterEach(async () => {
  await app?.shutdown()
  if (dir) fs.rmSync(dir, { recursive: true, force: true })
})

it('服务端保留权威传奇战绩，正常完赛才解锁荣誉并允许公开佩戴', async () => {
  const clock = Date.UTC(2026, 11, 2, 2)
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-legend-mastery-'))
  app = createAppServer({ dataDir: dir, tickMs: 0, now: () => clock })
  const register = (username: string) => requestApp(app!, '/api/register', { method: 'POST', body: { username, password: 'secret123' } })
  const owner = await register('legend_mastery')
  const viewer = await register('legend_viewer')
  expect(owner.status).toBe(201)
  expect(viewer.status).toBe(201)
  await app.shutdown()

  const stored = readStoredAccounts(dir)
  const { game } = stored.accounts.find(account => account.username === 'legend_mastery')!
  const ownId = game.world!.clubs.find(club => club.id === 'player')!.squadKey!
  const win = { played: 1, won: 1, drawn: 0, lost: 0, goals: 2, conceded: 1 }
  const classicId = 'barcelona-2010-11'
  const groups = [
    { teams: SS_LEGEND_TEAMS, equippedTitle: 'legend_ss_clear', equippedNameStyle: 'gold' },
    { teams: SSS_LEGEND_TEAMS, equippedTitle: 'legend_sss_clear', equippedNameStyle: 'rainbow' },
  ] as const
  game.pve!.legends[classicId] = win
  for (const { teams } of groups) {
    for (const { id } of teams.slice(0, -1)) game.pve!.legends[id] = win
  }
  // 使用有效阵容在正式挑战中模拟完赛，保留真实的比分、战报与比赛标识。
  for (const player of game.roster) {
    for (const key of ALL_ATTRIBUTES) player.attrs[key] = attrHardLimit(key, player.positions.GK > 0)
    player.baseAttrs = { ...player.attrs }
    player.ceilings = { ...player.attrs }
  }
  writeStoredAccounts(dir, stored)
  app = createAppServer({ dataDir: dir, tickMs: 0, now: () => clock })
  const token: string = owner.body.token
  const get = async (): Promise<{ game: GameState; revision: number }> => (await requestApp(app!, '/api/game', { token })).body
  const put = (state: { game: GameState; revision: number }) =>
    requestApp(app!, '/api/game', { method: 'PUT', token, body: { game: state.game, baseRevision: state.revision } })
  const post = (route: string, body: unknown) => requestApp(app!, route, { method: 'POST', token, body })
  const publicClub = () => requestApp(app!, `/api/world/club?id=${ownId}`, { token: viewer.body.token })

  const forged = await get()
  const forgedCosmetics = ensureClubCosmetics(forged.game)
  delete forged.game.pve!.legends[classicId]
  for (const { teams, equippedTitle, equippedNameStyle } of groups) {
    forged.game.pve!.legends[teams.at(-1)!.id] = win
    forgedCosmetics.unlockedTitles.push(equippedTitle)
    forgedCosmetics.unlockedNameStyles.push(equippedNameStyle)
    forgedCosmetics.equippedNameStyle = equippedNameStyle
    forgedCosmetics.equippedTitle = equippedTitle
  }
  expect(await put(forged)).toMatchObject({ status: 200, body: { resync: true } })
  const untouched = await get()
  expect(untouched.game.pve!.legends[classicId]).toEqual(win)
  expect(untouched.game.cosmetics?.equippedTitle).toBeUndefined()
  expect(untouched.game.cosmetics?.equippedNameStyle).toBeUndefined()
  for (const { teams, equippedTitle, equippedNameStyle } of groups) {
    expect(untouched.game.pve!.legends[teams.at(-1)!.id]).toBeUndefined()
    expect((await post('/api/club/cosmetics', { equippedTitle, equippedNameStyle })).status).toBe(400)
    const kit = LEGEND_KIT_REWARDS.get(teams.at(-1)!.id)!
    expect((await post('/api/club/cosmetics', kit.kind === 'pattern' ? { equippedKitPattern: kit.id } : { equippedKitDecal: kit.id })).status).toBe(400)
  }

  for (const { teams, equippedTitle, equippedNameStyle } of groups) {
    const legendId = teams.at(-1)!.id
    const kit = LEGEND_KIT_REWARDS.get(legendId)!
    const appearance = { equippedTitle, equippedNameStyle, ...(kit.kind === 'pattern' ? { equippedKitPattern: kit.id } : { equippedKitDecal: kit.id }) }
    let won = false
    for (let attempt = 0; attempt < 6 && !won; attempt++) {
      const start = await post('/api/legend/start', { legendId })
      expect(start.status).toBe(200)
      const before: GameState = start.body.game
      const engine = restoreActiveEngine(before)!
      engine.simulate()
      const record = finishMatch(before, engine, clock)!
      won = record.result === 'win'
      const state = { game: before, revision: start.body.revision }
      if (won) {
        const invalid = structuredClone(state)
        invalid.game.challengeHistory[0].seed++
        expect((await put(invalid)).status).toBe(409)
        const withoutRecord = structuredClone(state)
        // 即使暂不发送刚生成的战报，也不能从上传的 PvE 计数得到奖励。
        // 保留服务端开出的比赛，让后续真实完赛仍能正常提交。
        const active = await get()
        withoutRecord.game.activeMatch = active.game.activeMatch
        withoutRecord.game.challengeHistory.shift()
        const premature = await put(withoutRecord)
        expect(premature).toMatchObject({ status: 200, body: { resync: true } })
        state.revision = premature.body.revision
        expect((await post('/api/club/cosmetics', appearance)).status).toBe(400)
        // 同一场的真实结果也只能推进一次。
        before.pve!.legends[legendId].won += 10
      }
      expect((await put(state)).status).toBe(200)
    }
    expect(won).toBe(true)
    const settled = await get()
    expect(settled.game.pve!.legends[legendId].won).toBe(1)
    expect(settled.game.cosmetics?.unlockedTitles).toContain(equippedTitle)
    expect(settled.game.cosmetics?.unlockedNameStyles).toContain(equippedNameStyle)
    expect(kit.kind === 'pattern' ? settled.game.cosmetics?.unlockedKitPatterns : settled.game.cosmetics?.unlockedKitDecals).toContain(kit.id)
    const replay = structuredClone(settled)
    replay.game.pve!.legends[legendId].won++
    expect(await put(replay)).toMatchObject({ status: 200, body: { resync: true } })
    expect((await get()).game.pve!.legends[legendId].won).toBe(1)

    const equipped = await post('/api/club/cosmetics', appearance)
    expect(equipped).toMatchObject({ status: 200, body: { game: { cosmetics: appearance } } })
    const profile = await publicClub()
    expect(profile.body.club).toMatchObject(appearance)
    expect(profile.body.club).not.toHaveProperty('unlockedNameStyles')
  }

  const removed = await post('/api/club/cosmetics', { equippedTitle: null, equippedNameStyle: null })
  expect(removed.status).toBe(200)
  expect((await publicClub()).body.club).not.toHaveProperty('equippedNameStyle')
  await app.shutdown()
  const oldSave = readStoredAccounts(dir)
  delete oldSave.accounts.find(account => account.username === 'legend_mastery')!.game.cosmetics
  writeStoredAccounts(dir, oldSave)
  app = createAppServer({ dataDir: dir, tickMs: 0, now: () => clock })
  expect((await get()).game.cosmetics?.unlockedNameStyles).toEqual(['gold', 'rainbow'])
  expect((await get()).game.cosmetics?.unlockedTitles).toEqual(['legend_ss_clear', 'legend_sss_clear'])
})
