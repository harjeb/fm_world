import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { createAppServer, type AppServer } from '../server/app.ts'
import { AccountStore } from '../server/account-store.ts'
import { addTrainedCard, equipCard } from '../src/game/cards.ts'
import { createTrainingSession } from '../src/game/training.ts'
import { skillCategory } from '../src/game/data/skills.ts'
import { caOf } from '../src/game/ca.ts'
import type { GameState, SkillId } from '../src/game/types.ts'

const apps: AppServer[] = []
const dirs: string[] = []
async function start(dir?: string) {
  const dataDir = dir ?? fs.mkdtempSync(path.join(os.tmpdir(), 'fm-recovery-aux-'))
  if (!dirs.includes(dataDir)) dirs.push(dataDir)
  const app = createAppServer({ dataDir, staticDir: path.resolve('dist'), tickMs: 0 })
  apps.push(app)
  await new Promise<void>(resolve => app.server.listen(0, '127.0.0.1', resolve))
  return { app, dir: dataDir, base: `http://127.0.0.1:${(app.server.address() as AddressInfo).port}` }
}
async function stop(app: AppServer) { await app.shutdown(); apps.splice(apps.indexOf(app), 1) }
afterEach(async () => { for (const app of apps.splice(0)) await app.shutdown(); for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true }) })

describe('已有联机球员卡的恢复技能分类兼容', () => {
  it('服务端旧卡重启、装备中与未装备状态均不丢技能、档位、属性及 CA', async () => {
    const first = await start()
    const registered = await fetch(`${first.base}/api/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'recoverycoach', password: 'secret123' }) })
    expect(registered.status).toBe(201)
    const alice = await registered.json() as { token: string; user: { id: string } }
    await stop(first.app)
    const store = new AccountStore(first.dir)
    const account = store.accounts.find(item => item.id === alice.user.id)!
    const game = account.game
    const player = game.roster.find(p => p.positions.GK === 0)!
    const session = createTrainingSession(player, 992)
    const skills: SkillId[] = ['through_ball', 'safe_pass', 'lg_marathon', 'lg_goal_second_wind', 'sh_aux_comeback', 'injury_prevention']
    const tiers = { through_ball: 'silver', safe_pass: 'gold', lg_marathon: 'rainbow', lg_goal_second_wind: 'gold', sh_aux_comeback: 'gold', injury_prevention: 'silver' } as const
    session.candidate.skills = [...skills]
    session.candidate.skillTiers = { ...tiers }
    const equipped = addTrainedCard(game, session)
    const other = addTrainedCard(game, createTrainingSession(player, 993))
    other.skills = [...skills]
    other.skillTiers = { ...tiers }
    expect(equipCard(game, player.id, equipped.id).ok).toBe(true)
    game.legendBooks = [{ id: 'lg_marathon', tier: 'rainbow' }]
    const expected = structuredClone({ equipped, other })
    const expectedCa = caOf(equipped.attrs, false)
    store.save(account); store.flushSync(); store.close()
    const live = await start(first.dir)
    const headers = { Authorization: `Bearer ${alice.token}`, 'Content-Type': 'application/json' }
    const fetchGame = async () => await (await fetch(`${live.base}/api/game`, { headers })).json() as { revision: number; game: GameState }
    const snapshot = await fetchGame()
    const assertCards = (value: GameState) => {
      const p = value.roster.find(item => item.id === player.id)!
      expect(p.skills).toEqual(skills)
      expect(p.skillTiers).toEqual(tiers)
      expect(caOf(p.attrs, false)).toBe(expectedCa)
      expect(p.skills.filter(id => skillCategory(id) === 'auxiliary')).toHaveLength(4)
      expect(value.cards!.find(card => card.id === equipped.id)).toEqual(expected.equipped)
      expect(value.cards!.find(card => card.id === other.id)).toEqual(expected.other)
      expect(value.legendBooks).toContainEqual({ id: 'lg_marathon', tier: 'rainbow' })
    }
    assertCards(snapshot.game)
    const saved = await fetch(`${live.base}/api/game`, { method: 'PUT', headers, body: JSON.stringify({ game: snapshot.game, baseRevision: snapshot.revision }) })
    expect(saved.status).toBe(200)
    await stop(live.app)
    const restarted = await start(first.dir)
    const read = await (await fetch(`${restarted.base}/api/game`, { headers })).json() as { game: GameState }
    assertCards(read.game)
  })
})
