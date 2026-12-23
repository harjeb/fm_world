import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { createHash, randomUUID } from 'node:crypto'
import { createAppServer, type AppServer } from '../server/app.ts'
import { createPlayerFromSeed, PLAYER_SEEDS } from '../src/game/data/players.ts'
import { LEGEND_CUP_TEAM_IDS, legendCupTeamById } from '../src/game/data/legend-cup-teams.ts'
import { buildMaturedDraftPlayer, draftThemeForSeason } from '../src/game/events/draft-cup.ts'
import { createInitialGame, loadGame, saveGame } from '../src/game/state.ts'
import { addTrainedCard, equipCard } from '../src/game/cards.ts'
import { caOf, costAttrs } from '../src/game/ca.ts'
import { createTrainingSession, performTrainingAction, planTraining, resolveTrainingEvent } from '../src/game/training.ts'
import { legendStarEventFor } from '../src/game/legend-learning.ts'
import { LEGEND_CUP_REWARD_BOOK, LEGEND_STAR_EVENT_ID } from '../src/game/data/legend-cup-skill.ts'
import { effectiveTrainingCeilings } from '../src/game/cup-rewards.ts'
import { HIDDEN_ATTR_HARD_MAX, HIDDEN_ATTR_MAX, attrHardLimit, attrRating, attrStorage, hiddenOverflowGain, isMainAttr, mainOverflowGain } from '../src/game/scale.ts'
import { ALL_ATTRIBUTES, type Attributes, type GameState } from '../src/game/types.ts'
import { toMatchPlayer } from '../src/game/match/team.ts'
import { startScouting } from '../src/game/scouting.ts'
import { economyOf } from '../src/game/economy.ts'
import { loadPveContent } from '../src/game/pve-content.ts'

beforeAll(loadPveContent)
let app: AppServer | undefined
let dir: string | undefined
afterEach(async () => {
  vi.unstubAllGlobals()
  if (app) await app.shutdown()
  if (dir) fs.rmSync(dir, { recursive: true, force: true })
  app = undefined
  dir = undefined
})

function legacyCa(attrs: Attributes, gk: boolean): number {
  const keys = costAttrs(gk)
  let sum = 0
  for (const key of keys) sum += ((isMainAttr(key, gk) ? attrs[key] / 15 : attrs[key] * 5) / 100) ** 2
  return 1500 * sum / keys.length
}

describe('隐藏属性 40 上限与历史兼容', () => {
  it('0–20 的旧评分逐位不变，20 以上单调递减并能互逆，门将主属性仍走原刻度', () => {
    for (let n = 0; n <= 200; n++) {
      const value = n / 10
      expect(attrRating('vision', value, false)).toBe(value * 5)
      expect(attrRating('acceleration', value, true)).toBe(value * 5)
      expect(attrStorage('vision', value * 5, false)).toBe(value)
    }
    for (const [raw, score] of [[20, 100], [25, 102.5], [30, 105], [40, 110]] as const) {
      expect(attrRating('teamwork', raw, false)).toBe(score)
      expect(attrStorage('teamwork', score, false)).toBe(raw)
    }
    expect(attrRating('composure', 900, true)).toBe(60)
    expect(attrRating('composure', 20, false)).toBe(100)
    expect(attrHardLimit('composure', true)).toBe(2000)
    expect(attrHardLimit('composure', false)).toBe(40)
    expect(attrHardLimit('reflexes', false)).toBe(0)
    expect(hiddenOverflowGain('vision', 10, 3, false)).toBe(3)
    expect(hiddenOverflowGain('vision', 19, 4, false)).toBeCloseTo(2.95)
    expect(hiddenOverflowGain('vision', 25, 4, false)).toBeCloseTo(2.6)
    expect(hiddenOverflowGain('composure', 900, 30, true)).toBe(30)
  })

  it('主属性 1200 后超出部分按 60% 成长，副属性仍走原有 20 后 65%', () => {
    expect(mainOverflowGain('passing', 1000, 100, false)).toBe(100)
    expect(mainOverflowGain('passing', 1150, 100, false)).toBeCloseTo(80)
    expect(mainOverflowGain('passing', 1300, 100, false)).toBeCloseTo(60)
    expect(mainOverflowGain('composure', 1300, 100, true)).toBeCloseTo(60)
    expect(mainOverflowGain('vision', 30, 100, false)).toBe(100)

    // 端到端：新课程预览与执行一致且只衰减一次，旧课程不受主属性软上限影响。
    const player = createInitialGame(305).roster.find(item => item.positions.GK === 0)!
    const fresh = createTrainingSession(player, 19)
    delete fresh.scheduleVersion
    fresh.candidate.attrs.passing = 1300
    fresh.candidate.ceilings.passing = 1800
    const legacy = structuredClone(fresh)
    delete legacy.hiddenCeilingVersion
    const req = { kind: 'drill', attr: 'passing' } as const
    const freshPlan = planTraining(fresh, req, undefined, 0, true)
    const legacyPlan = planTraining(legacy, req, undefined, 0, true)
    expect(freshPlan.gains.passing!).toBeCloseTo(legacyPlan.gains.passing! * 0.6, 5)
    const actualPlan = planTraining(fresh, req)
    expect(actualPlan.gains.passing!).toBeGreaterThan(0)
    expect(performTrainingAction(fresh, req).ok).toBe(true)
    expect(fresh.candidate.attrs.passing - 1300).toBeCloseTo(actualPlan.gains.passing!, 5)

    // 《传奇之星》彩色事件的 flatAttrs（+100）在 1200 以上仍精确净增 +100，与选项提示一致。
    const starSession = createTrainingSession(player, 101, undefined, 1, [LEGEND_CUP_REWARD_BOOK], 50)
    starSession.cupCeilingBonus = 300
    for (const key of ['passing', 'shooting', 'dribbling', 'tackling', 'strength', 'speed', 'acceleration'] as const) {
      starSession.candidate.ceilings[key] = 1500
      starSession.candidate.attrs[key] = 1350
    }
    starSession.pendingEventId = LEGEND_STAR_EVENT_ID
    starSession.pendingEventAction = 10
    const starEvent = legendStarEventFor(starSession, 10)!
    const option = starEvent.options[0]
    const chosenAttr = option.id.replace('legend-star-', '') as keyof typeof starSession.candidate.attrs
    expect(option.hint).toContain('预计净增 +100')
    const resolved = resolveTrainingEvent(starSession, option.id)
    expect(resolved.ok).toBe(true)
    expect(starSession.candidate.attrs[chosenAttr] - 1350).toBeCloseTo(100, 5)
  })

  it('全部种子球员及旧满值卡属性、CA 不变；比赛中的隐藏属性统一按七折生效', () => {
    for (const seed of PLAYER_SEEDS) {
      const player = createPlayerFromSeed(seed)
      const gk = player.positions.GK > 0
      for (const useCap of [false, true]) {
        const p = structuredClone(player)
        if (useCap) for (const key of costAttrs(gk)) if (!isMainAttr(key, gk)) p.attrs[key] = 20
        const before = structuredClone(p.attrs)
        expect(caOf(p.attrs, gk), `${p.id} gk=${gk}`).toBe(legacyCa(p.attrs, gk))
        const match = toMatchPlayer(p, 'home', gk ? 'gk_sweeper' : 'st_finisher', 'slot', gk ? 'GK' : 'ST')
        for (const key of ALL_ATTRIBUTES) {
          const oldRating = isMainAttr(key, gk) ? p.attrs[key] / 15 : p.attrs[key] * 5
          expect(match.attrs[key], `${p.id}/${key}`).toBe(isMainAttr(key, gk) ? oldRating : oldRating * 0.7)
        }
        expect(p.attrs).toEqual(before)
      }
    }
  })

  it('新卡突破 20 后比赛入参和 CA 只增加递减后的收益', () => {
    const player = createPlayerFromSeed(PLAYER_SEEDS.find(seed => seed.pos !== 'GK')!)
    const rate = () => toMatchPlayer(player, 'home', 'st_finisher', 'slot', 'ST').attrs.teamwork
    player.attrs.teamwork = 20
    const oldCa = caOf(player.attrs, false)
    expect(rate()).toBe(70)
    player.attrs.teamwork = 30
    const newCa = caOf(player.attrs, false)
    expect(rate()).toBe(90)
    expect(newCa).toBeGreaterThan(oldCa)
    player.attrs.teamwork = 40
    expect(rate()).toBe(110)
    expect(caOf(player.attrs, false)).toBeGreaterThan(newCa)
  })

  it('现有 500 名球星、12 支传奇杯队和固定种子轮抽的属性与 CA 与旧版完全一致', () => {
    const summary = (p: ReturnType<typeof createPlayerFromSeed>) => ({ attrs: p.attrs, baseAttrs: p.baseAttrs, ceilings: p.ceilings, positions: p.positions, ca: caOf(p.attrs, p.positions.GK > 0) })
    const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
    const seeds = PLAYER_SEEDS.slice(0, 500).map(seed => summary(createPlayerFromSeed(seed)))
    const legends = LEGEND_CUP_TEAM_IDS.map(id => ({ id, players: legendCupTeamById(id)!.players.map(summary) }))
    const drafts = Array.from({ length: 15 }, (_, i) => summary(buildMaturedDraftPlayer({ seed: 101 + i, detailedPosition: (['GK', 'CB', 'CMF', 'CF', 'LB'] as const)[i % 5], theme: draftThemeForSeason(2), targetCa: 800 + i * 35, usedNames: new Set(), idPrefix: 'test' })))
    // 对照修改前的同一版本与种子生成的快照；确保不因为上限变化重写现有 PvE 内容。
    expect(hash(seeds)).toBe('8b29c3c56525e0d90bc25c7a61e803ec9bda5cb48a89de0944cc15d073feeb84')
    expect(hash(legends)).toBe('be05c8a688ab6683e53c0b35c4861f9324ece79d64356e61f1f30bbd32b6f175')
    expect(hash(drafts)).toBe('25d70dabfce94d4386d21b016e8c625e9cfd54ec20a2e1f15f802de06150e822')
  })

  it('已有角色卡离线保存、读取和装备后保持每项属性与 CA，不重新生成', () => {
    const store = new Map<string, string>()
    vi.stubGlobal('localStorage', { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => store.set(key, value) })
    const game = createInitialGame(187)
    const player = game.roster.find(item => item.positions.GK === 0)!
    const session = createTrainingSession(player, 188)
    for (const key of costAttrs(false)) if (!isMainAttr(key, false)) session.candidate.attrs[key] = 20
    const card = addTrainedCard(game, session)
    expect(equipCard(game, player.id, card.id).ok).toBe(true)
    const beforeAttrs = structuredClone(card.attrs)
    const oldCa = legacyCa(card.attrs, false)
    expect(saveGame(game)).toBe(true)
    const loaded = loadGame()!
    const savedCard = loaded.cards!.find(item => item.id === card.id)!
    expect(savedCard.attrs).toEqual(beforeAttrs)
    expect(caOf(savedCard.attrs, false)).toBe(oldCa)
    expect(loaded.roster.find(item => item.id === player.id)!.attrs).toEqual(beforeAttrs)
    expect(caOf(loaded.roster.find(item => item.id === player.id)!.attrs, false)).toBe(oldCa)
  })

  it('旧课程原上限不变；新课程可超过 20，预览与实际一致且上限 40', () => {
    const player = createInitialGame(301).roster.find(item => item.positions.GK === 0)!
    const fresh = createTrainingSession(player, 11)
    fresh.hiddenCeilingVersion = 1
    delete fresh.scheduleVersion
    fresh.candidate.attrs.firstTouch = 19.9
    const legacy = structuredClone(fresh)
    delete legacy.hiddenCeilingVersion
    expect(effectiveTrainingCeilings(legacy).firstTouch).toBe(20)
    expect(effectiveTrainingCeilings(fresh).firstTouch).toBe(HIDDEN_ATTR_HARD_MAX)
    const req = { kind: 'combo', focus: 'attack' } as const
    const oldPlan = planTraining(legacy, req)
    const newPlan = planTraining(fresh, req)
    expect(newPlan.gains.firstTouch!).toBeGreaterThan(oldPlan.gains.firstTouch!)
    expect(performTrainingAction(legacy, req).ok).toBe(true)
    expect(performTrainingAction(fresh, req).ok).toBe(true)
    expect(legacy.candidate.attrs.firstTouch).toBe(20)
    expect(fresh.candidate.attrs.firstTouch).toBeCloseTo(19.9 + newPlan.gains.firstTouch!)
    expect(fresh.candidate.attrs.firstTouch).toBeGreaterThan(20)
    expect(fresh.candidate.attrs.firstTouch).toBeLessThanOrEqual(40)
    expect(legacy.candidate.attrs.passing).toBe(fresh.candidate.attrs.passing)
    fresh.candidate.attrs.firstTouch = 39.9
    fresh.pendingEventId = null
    const finishing = planTraining(fresh, req)
    expect(finishing.gains.firstTouch).toBeCloseTo(0.1)
    expect(performTrainingAction(fresh, req).ok).toBe(true)
    expect(fresh.candidate.attrs.firstTouch).toBe(40)
  })

  it('球探能考察突破 20 的真实球员，报告误差和硬上限正确', () => {
    const g = createInitialGame(32)
    const p = structuredClone(g.aiTeams[0].players.find(item => item.positions.GK === 0)!)
    economyOf(g).balance = 100_000
    p.attrs.teamwork = 39.9
    p.attrs.vision = 28
    const result = startScouting(g, p, { source: 'club', clubId: 'test' }, 5, 100)
    expect(result.ok, result.error).toBe(true)
    expect(result.report!.estimatedAttrs.teamwork).toBeLessThanOrEqual(40)
    expect(result.report!.estimatedAttrs.teamwork).toBeGreaterThan(20)
    expect(result.report!.estimatedAttrs.vision).toBeGreaterThan(20)
    p.attrs.teamwork = 40.1
    expect(startScouting(g, p, { source: 'club', clubId: 'test' }, 5, result.report!.readyAt).ok).toBe(false)
  })
})

it('真实服务器重启保存保留旧卡数值和 CA，旧/新课程版本不能被普通存档篡改', async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-hidden-compat-'))
  app = createAppServer({ dataDir: dir, tickMs: 0 })
  await new Promise<void>(resolve => app!.server.listen(0, '127.0.0.1', resolve))
  let base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
  const registration = await fetch(`${base}/api/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'hidden-compat', password: randomUUID().slice(0, 16) }) })
  const { token } = await registration.json() as { token: string }
  const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }
  const get = async () => await (await fetch(`${base}/api/game`, { headers })).json() as { game: GameState; revision: number }
  // Drain large responses before restarting the local server to avoid blocking shutdown.
  const save = async (state: { game: GameState; revision: number }) => {
    const response = await fetch(`${base}/api/game`, { method: 'PUT', headers, body: JSON.stringify({ game: state.game, baseRevision: state.revision }) })
    await response.arrayBuffer()
    return response
  }
  let state = await get()
  const oldPlayer = state.game.roster.find(p => p.positions.GK === 0)!
  const oldSession = createTrainingSession(oldPlayer, 91)
  delete oldSession.hiddenCeilingVersion
  for (const key of costAttrs(false)) if (!isMainAttr(key, false)) oldSession.candidate.attrs[key] = 20
  const card = addTrainedCard(state.game, oldSession)
  expect(equipCard(state.game, oldPlayer.id, card.id).ok).toBe(true)
  const cardId = card.id, cardAttrs = structuredClone(card.attrs), oldCa = legacyCa(cardAttrs, false)
  const localPlayer = state.game.roster.find(p => p.id !== oldPlayer.id && !p.positions.GK)!
  const legacy = createTrainingSession(localPlayer, 92)
  delete legacy.hiddenCeilingVersion
  state.game.training[localPlayer.id] = legacy
  expect((await save(state)).status).toBe(200)
  state = await get()
  expect(state.game.training[localPlayer.id].hiddenCeilingVersion).toBeUndefined()
  state.game.training[localPlayer.id].hiddenCeilingVersion = 1
  expect((await save(state)).status).toBe(200)
  state = await get()
  expect(state.game.training[localPlayer.id].hiddenCeilingVersion).toBeUndefined()
  state.game.training[localPlayer.id].hiddenCeilingVersion = 2
  expect((await save(state)).status).toBe(200)
  state = await get()
  expect(state.game.training[localPlayer.id].hiddenCeilingVersion).toBeUndefined()
  const newPlayer = state.game.roster.find(p => !p.positions.GK && p.id !== oldPlayer.id && p.id !== localPlayer.id)!
  const start = await fetch(`${base}/api/training/start`, { method: 'POST', headers, body: JSON.stringify({ playerId: newPlayer.id, bookKeys: [], points: 0 }) })
  await start.arrayBuffer()
  expect(start.status).toBe(200)
  state = await get()
  expect(state.game.training[newPlayer.id].hiddenCeilingVersion).toBe(2)
  state.game.training[newPlayer.id].candidate.attrs.teamwork = 35.5
  const newCard = addTrainedCard(state.game, state.game.training[newPlayer.id])
  expect(equipCard(state.game, newPlayer.id, newCard.id).ok).toBe(true)
  const newCardId = newCard.id
  const newCardCA = caOf(newCard.attrs, false)
  delete state.game.training[newPlayer.id].hiddenCeilingVersion
  expect((await save(state)).status).toBe(200)
  state = await get()
  expect(state.game.training[newPlayer.id].hiddenCeilingVersion).toBe(2)
  expect(state.game.training[newPlayer.id].candidate.attrs.teamwork).toBe(35.5)
  expect(state.game.cards!.find(item => item.id === newCardId)!.attrs.teamwork).toBe(35.5)
  expect(caOf(state.game.cards!.find(item => item.id === newCardId)!.attrs, false)).toBe(newCardCA)
  expect(state.game.roster.find(item => item.id === newPlayer.id)!.attrs.teamwork).toBe(35.5)
  expect(state.game.cards!.find(item => item.id === cardId)!.attrs).toEqual(cardAttrs)
  expect(caOf(state.game.cards!.find(item => item.id === cardId)!.attrs, false)).toBe(oldCa)
  await app.shutdown()
  app = createAppServer({ dataDir: dir, tickMs: 0 })
  await new Promise<void>(resolve => app!.server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
  state = await get()
  expect(state.game.cards!.find(item => item.id === cardId)!.attrs).toEqual(cardAttrs)
  expect(caOf(state.game.cards!.find(item => item.id === cardId)!.attrs, false)).toBe(oldCa)
  expect(state.game.training[newPlayer.id].hiddenCeilingVersion).toBe(2)
  expect(state.game.training[newPlayer.id].candidate.attrs.teamwork).toBe(35.5)
  expect(state.game.cards!.find(item => item.id === newCardId)!.attrs.teamwork).toBe(35.5)
  expect(caOf(state.game.cards!.find(item => item.id === newCardId)!.attrs, false)).toBe(newCardCA)
  expect(state.game.roster.find(item => item.id === newPlayer.id)!.attrs.teamwork).toBe(35.5)
  expect(state.game.training[localPlayer.id].hiddenCeilingVersion).toBeUndefined()
}, 120_000)
