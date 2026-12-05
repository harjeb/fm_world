import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { AccountStore } from '../server/account-store.ts'
import { createAppServer, type AppServer } from '../server/app.ts'
import { readStoredWorld, writeStoredWorld } from './account-storage-helpers.ts'
import { loadPveContent } from '../src/game/pve-content.ts'
beforeAll(loadPveContent)
import { caOf } from '../src/game/ca.ts'
import { createInitialGame } from '../src/game/state.ts'
import { buildPeakTeam } from '../src/game/peak.ts'
import { claimPeakReward, peakRewardReady, repairPeakRewardBaseAttrs, scaledPeakRewardAttrs } from '../src/game/peak-reward.ts'
import { addTrainedCard, equipCard } from '../src/game/cards.ts'
import { createTrainingSession } from '../src/game/training.ts'
import { SQUAD_LIMIT } from '../src/game/market.ts'
import { boardEffectiveWageCap, ensureBoard, evaluateAndRollBoardSeason } from '../src/game/board.ts'
import { TSUBASA_WAGE, previewContractRenewal, repairInflatedContractWages, wageForPlayer, worldWageBill } from '../src/game/wages.ts'

function setupPeak50TightBoardAccount(dir: string, userId: string): void {
  const rawWorld = readStoredWorld<any>(dir)
  rawWorld.world.seasonIndex = 2
  writeStoredWorld(dir, rawWorld)

  const store = new AccountStore(dir)
  const account = store.accounts.find((a) => a.id === userId)!
  account.game.season.index = 2
  if (account.game.world) account.game.world.seasonIndex = 2
  account.game.pve!.peak.cleared = 50
  ensureBoard(account.game)
  evaluateAndRollBoardSeason(account.game, {
    seasonIndex: 1,
    tier: account.game.season.tier ?? 'division2',
    finish: 5,
    totalTeams: 20,
    clubIds: ['player'],
  })
  const tightBill = worldWageBill(account.game)
  const effectiveBefore = boardEffectiveWageCap(account.game)!
  account.game.board!.current!.wageCap = Math.max(0, account.game.board!.current!.wageCap - (effectiveBefore - tightBill))
  account.game.board!.current!.locked = true
  store.save(account)
  store.flushSync()
  store.close()
}

const servers: AppServer[] = []
const dirs: string[] = []

afterEach(async () => {
  for (const app of servers.splice(0)) await app.shutdown()
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

const boss = () => buildPeakTeam(50)
const tsubasa = () => boss().players.find((player) => player.name === '大空翼')!

function readyGame(seed = 12345) {
  const game = createInitialGame(seed)
  game.pve!.peak.cleared = 50
  return game
}

describe('第 50 关全明星奖励', () => {
  it('通关后可选一名球员，大空翼降至 270 且不设计全满，全员平衡在 220–270 且核心球员紧贴大空翼、门将约 245', () => {
    const templateTeam = boss()
    const rawTsubasa = tsubasa()
    expect(caOf(rawTsubasa.attrs, false)).toBeGreaterThan(800)

    const game = readyGame()
    expect(peakRewardReady(game)).toBe(true)
    const result = claimPeakReward(game, rawTsubasa.id)
    expect(result.ok, result.ok ? '' : result.error).toBe(true)
    if (!result.ok) return
    const added = result.player
    expect(added.name).toBe('大空翼')
    expect(added.id).not.toBe(rawTsubasa.id)
    expect(added.id.startsWith('reward-')).toBe(true)
    const startCa = caOf(added.attrs, false)
    expect(startCa).toBeGreaterThanOrEqual(269)
    expect(startCa).toBeLessThanOrEqual(270.5)
    expect(caOf(added.baseAttrs, false)).toBeCloseTo(startCa, 5)
    // 大空翼重设画像：10 号组织核心（传球/盘带 > 射门 > 速度 > 抢断/力量），不再平齐或 7×1500 全满
    expect(added.attrs.passing).toBeGreaterThan(added.attrs.shooting)
    expect(added.attrs.dribbling).toBeGreaterThan(added.attrs.shooting)
    expect(added.attrs.shooting).toBeGreaterThan(added.attrs.speed)
    expect(added.attrs.speed).toBeGreaterThan(added.attrs.tackling)
    expect(added.attrs.tackling).toBeGreaterThan(added.attrs.strength)
    expect(added.pa).toBeGreaterThanOrEqual(1380)
    expect(added.pa).toBeLessThan(1410)
    expect(added.ceilings.passing).toBe(1485)
    expect(added.ceilings.tackling).toBeLessThan(1200)
    expect(added.ceilings.strength).toBeLessThan(1200)
    expect(added.ceilings).toEqual(rawTsubasa.ceilings)
    expect(added.contract?.wage).toBe(TSUBASA_WAGE)
    expect(TSUBASA_WAGE).toBe(1000)
    expect(game.roster.at(-1)!.id).toBe(added.id)
    expect(game.pve!.peak.reward50?.playerId).toBe(added.id)
    expect(peakRewardReady(game)).toBe(false)

    // 全部 16 名全明星入队起步 CA 严格平衡在 220–270 区间
    for (const star of templateTeam.players) {
      const scaled = scaledPeakRewardAttrs(star)
      const ca = caOf(scaled, star.positions.GK > 0)
      expect(ca, star.name).toBeGreaterThanOrEqual(220)
      expect(ca, star.name).toBeLessThanOrEqual(270.5)
    }
    // 核心外场强力球员（日向/岬太郎/三杉淳）紧贴大空翼（差距 <= 5 CA）
    for (const enName of ['Kojiro Hyuga', 'Taro Misaki', 'Jun Misugi']) {
      const star = templateTeam.players.find((p) => p.enName === enName)!
      const ca = caOf(scaledPeakRewardAttrs(star), false)
      expect(startCa - ca, enName).toBeGreaterThan(0)
      expect(startCa - ca, enName).toBeLessThanOrEqual(5.5)
    }
    // 门将平衡至 245 左右，避免超过 5 星真实门神
    const wakabayashi = templateTeam.players.find((p) => p.enName === 'Genzo Wakabayashi')!
    const wakashimazu = templateTeam.players.find((p) => p.enName === 'Ken Wakashimazu')!
    expect(caOf(scaledPeakRewardAttrs(wakabayashi), true)).toBeCloseTo(246, 0)
    expect(caOf(scaledPeakRewardAttrs(wakashimazu), true)).toBeCloseTo(236, 0)
    const taki = templateTeam.players.find((p) => p.enName === 'Hajime Taki')!
    expect(caOf(scaledPeakRewardAttrs(taki), false)).toBeLessThan(startCa)
  })

  it('存量修复：将旧版高起跑线与全满上限回调至新平衡，并同步将已培养库存卡与现役属性夹回新有效上限（保留突破卡与俱乐部加成）', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-peak-repair-'))
    dirs.push(dir)
    const app1 = createAppServer({ dataDir: dir, staticDir: path.resolve('dist'), tickMs: 0 })
    await new Promise<void>((resolve) => app1.server.listen(0, '127.0.0.1', resolve))
    const base1 = `http://127.0.0.1:${(app1.server.address() as AddressInfo).port}`

    const reg = await fetch(`${base1}/api/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'legacy_tsubasa_holder', password: 'secret123' }),
    })
    expect(reg.status).toBe(201)
    const auth = await reg.json() as { token: string; user: { id: string } }
    await app1.shutdown()

    // 构造旧版按 7×1500 全满上限（另含 1 张射门突破卡 +100 -> 1600）与旧 1068 CA 入队、并练出 1650 全满成品卡的老账号
    const rawTsubasa = tsubasa()
    const store = new AccountStore(dir)
    const account = store.accounts.find((a) => a.id === auth.user.id)!
    const legacyPlayer = structuredClone(rawTsubasa)
    legacyPlayer.id = 'reward-legacy-tsubasa'
    legacyPlayer.seedId = rawTsubasa.id
    for (const k of ['passing', 'shooting', 'dribbling', 'tackling', 'strength', 'speed', 'acceleration'] as const) {
      legacyPlayer.ceilings[k] = k === 'shooting' ? 1600 : 1500
      legacyPlayer.baseAttrs[k] = 1100
      legacyPlayer.attrs[k] = 1100
    }
    legacyPlayer.pa = 1500
    account.game.pve!.peak.cleared = 50
    account.game.roster.pop()
    account.game.roster.push(legacyPlayer)
    const sess = createTrainingSession(legacyPlayer, 777)
    for (const k of ['passing', 'shooting', 'dribbling', 'tackling', 'strength', 'speed', 'acceleration'] as const) {
      sess.candidate.attrs[k] = 1650
    }
    sess.completed = true
    const trainedCard = addTrainedCard(account.game, sess)
    expect(equipCard(account.game, legacyPlayer.id, trainedCard.id).ok).toBe(true)
    expect(caOf(legacyPlayer.baseAttrs, false)).toBeGreaterThan(700)

    // 另有未培养过的新增第 50 关全明星样本验证单机/未练状态修复与严格幂等
    const untouched = { ...structuredClone(rawTsubasa), id: 'reward-untouched-tsubasa', seedId: rawTsubasa.id }
    untouched.ceilings = { ...untouched.ceilings, passing: 1500, shooting: 1500, dribbling: 1500, tackling: 1500, strength: 1500, speed: 1500, acceleration: 1500 }
    untouched.pa = 1500
    expect(repairPeakRewardBaseAttrs([untouched])).toBe(true)
    expect(caOf(untouched.baseAttrs, false)).toBeCloseTo(270, 0)
    expect(caOf(untouched.attrs, false)).toBeCloseTo(270, 0)
    expect(untouched.ceilings.tackling).toBe(1185)
    expect(untouched.ceilings.strength).toBe(1165)
    expect(repairPeakRewardBaseAttrs([untouched])).toBe(false)

    // 验证俱乐部上限加成（如 5 连胜成就 +50）在夹紧已培养卡时被正确计入
    const bonusGame = readyGame(44556)
    const bonusClaim = claimPeakReward(bonusGame, rawTsubasa.id)
    expect(bonusClaim.ok).toBe(true)
    if (bonusClaim.ok) {
      bonusGame.achievements = { version: 1, unlocked: { feat_league_streak_5: 1 }, claimed: { feat_league_streak_5: { claimedAt: 1 } } }
      const bSess = createTrainingSession(bonusClaim.player, 888)
      bSess.candidate.attrs.tackling = 1500
      bSess.candidate.attrs.passing = 1600
      bSess.completed = true
      const bCard = addTrainedCard(bonusGame, bSess)
      expect(equipCard(bonusGame, bonusClaim.player.id, bCard.id).ok).toBe(true)
      expect(repairPeakRewardBaseAttrs(bonusGame.roster, bonusGame)).toBe(true)
      expect(bCard.attrs.tackling).toBe(1185 + 50)
      expect(bCard.attrs.passing).toBe(1485 + 50)
      expect(bonusClaim.player.attrs.tackling).toBe(1185 + 50)
      expect(repairPeakRewardBaseAttrs(bonusGame.roster, bonusGame)).toBe(false)
    }

    store.save(account)
    store.flushSync()
    store.close()

    // 服务器启动后：baseAttrs 回调至 ~270，个人上限回到新 5 星有形上限（保留射门突破卡 +100 -> 1545），
    // 且已培养库存卡与现役装备属性全部同步夹回新有效上限
    const app2 = createAppServer({ dataDir: dir, staticDir: path.resolve('dist'), tickMs: 0 })
    servers.push(app2)
    await new Promise<void>((resolve) => app2.server.listen(0, '127.0.0.1', resolve))
    const base2 = `http://127.0.0.1:${(app2.server.address() as AddressInfo).port}`

    const snap = await fetch(`${base2}/api/game`, { headers: { Authorization: `Bearer ${auth.token}` } })
      .then((r) => r.json() as Promise<{ game: any; revision: number }>)
    const livePlayer = snap.game.roster.find((p: any) => p.id === 'reward-legacy-tsubasa')
    const liveCard = snap.game.cards.find((c: any) => c.id === trainedCard.id)
    expect(caOf(livePlayer.baseAttrs, false)).toBeGreaterThanOrEqual(269)
    expect(caOf(livePlayer.baseAttrs, false)).toBeLessThanOrEqual(270.5)
    expect(livePlayer.ceilings.passing).toBe(1485)
    expect(livePlayer.ceilings.shooting).toBe(1545)
    expect(livePlayer.ceilings.tackling).toBe(1185)
    expect(livePlayer.ceilings.strength).toBe(1165)
    expect(liveCard.attrs.passing).toBe(1485)
    expect(liveCard.attrs.shooting).toBe(1545)
    expect(liveCard.attrs.tackling).toBe(1185)
    expect(liveCard.attrs.strength).toBe(1165)
    expect(livePlayer.attrs.tackling).toBe(1185)
    expect(livePlayer.attrs.shooting).toBe(1545)

    // 模拟旧浏览器标签页上传未修复的 baseAttrs 与旧全满卡：服务器保存时继续拦住并同步夹回上限
    const staleGame = structuredClone(snap.game)
    const stalePlayer = staleGame.roster.find((p: any) => p.id === 'reward-legacy-tsubasa')
    stalePlayer.baseAttrs = structuredClone(rawTsubasa.attrs)
    stalePlayer.attrs.tackling = 1650
    const putRes = await fetch(`${base2}/api/game`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${auth.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ game: staleGame, baseRevision: snap.revision }),
    })
    expect(putRes.status).toBe(200)
    const afterPut = await fetch(`${base2}/api/game`, { headers: { Authorization: `Bearer ${auth.token}` } })
      .then((r) => r.json() as Promise<{ game: any }>)
    const savedPlayer = afterPut.game.roster.find((p: any) => p.id === 'reward-legacy-tsubasa')
    expect(caOf(savedPlayer.baseAttrs, false)).toBeLessThanOrEqual(270.5)
    expect(savedPlayer.attrs.tackling).toBe(1185)
  })

  it('每个账号只能领取一次', () => {
    const game = readyGame(12346)
    expect(claimPeakReward(game, tsubasa().id).ok).toBe(true)
    const again = claimPeakReward(game, tsubasa().id)
    expect(again.ok).toBe(false)
    if (!again.ok) expect(again.error).toContain('已经领取')
  })

  it('阵容满 30 人时拒绝领取，不悄悄替换球员', () => {
    const game = readyGame(12347)
    const fill = game.roster[0]
    while (game.roster.length < SQUAD_LIMIT) {
      game.roster.push({ ...structuredClone(fill), id: `fill-${game.roster.length}` })
    }
    const result = claimPeakReward(game, tsubasa().id)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error).toContain('阵容已满')
    expect(game.roster).toHaveLength(SQUAD_LIMIT)
  })

  it('联机环境下即使工资帽已满，权威领取接口 /api/peak/claim-reward 也可正确落盘且不再显示待领取', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-peak-claim-'))
    dirs.push(dir)
    const app1 = createAppServer({ dataDir: dir, staticDir: path.resolve('dist'), tickMs: 0 })
    await new Promise<void>((resolve) => app1.server.listen(0, '127.0.0.1', resolve))
    const base1 = `http://127.0.0.1:${(app1.server.address() as AddressInfo).port}`

    const reg = await fetch(`${base1}/api/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'tsubasaclaimer', password: 'secret123' }),
    })
    expect(reg.status).toBe(201)
    const auth = await reg.json() as { token: string; user: { id: string; agentToken: string } }
    await app1.shutdown()

    // 构造 S2+ 董事会满工资帽且已通关第 50 关的服务端账号存档（大空翼 25,000 周薪必然超过当前有效工资帽）
    setupPeak50TightBoardAccount(dir, auth.user.id)

    const app2 = createAppServer({ dataDir: dir, staticDir: path.resolve('dist'), tickMs: 0 })
    servers.push(app2)
    await new Promise<void>((resolve) => app2.server.listen(0, '127.0.0.1', resolve))
    const base2 = `http://127.0.0.1:${(app2.server.address() as AddressInfo).port}`

    const tsubasaTemplate = tsubasa()
    const claimRes = await fetch(`${base2}/api/peak/claim-reward`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${auth.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ templateId: tsubasaTemplate.id }),
    })
    expect(claimRes.status).toBe(200)
    const claimBody = await claimRes.json() as { ok: boolean; playerName: string; game: any }
    expect(claimBody.ok).toBe(true)
    expect(claimBody.playerName).toBe('大空翼')
    expect(claimBody.game.pve.peak.reward50?.templateId).toBe(tsubasaTemplate.id)

    // GET /api/game 与 Agent get_pve 均已确认落盘，不再显示待领取
    const gameRes = await fetch(`${base2}/api/game`, { headers: { Authorization: `Bearer ${auth.token}` } })
    const gameJson = await gameRes.json() as { game: any }
    expect(peakRewardReady(gameJson.game)).toBe(false)
    expect(gameJson.game.roster.some((p: any) => p.name === '大空翼')).toBe(true)

    const tokRes = await fetch(`${base2}/api/agent/token`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${auth.token}` },
    })
    const { token: agentToken } = await tokRes.json() as { token: string }
    const pveRes = await fetch(`${base2}/api/agent/action`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${agentToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'get_pve' }),
    })
    const pveJson = await pveRes.json() as { result: any }
    expect(pveJson.result.peak.reward50Ready).toBe(false)
    expect(pveJson.result.peak.reward50?.templateId).toBe(tsubasaTemplate.id)

    // 重复领取被拒绝
    const dupRes = await fetch(`${base2}/api/peak/claim-reward`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${auth.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ templateId: tsubasaTemplate.id }),
    })
    expect(dupRes.status).toBe(400)
  })

  it('旧版客户端通过 PUT /api/game 在满工资帽下补存第 50 关大空翼也可放行，普通超帽加薪仍拦截 409', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-peak-legacy-put-'))
    dirs.push(dir)
    const app1 = createAppServer({ dataDir: dir, staticDir: path.resolve('dist'), tickMs: 0 })
    await new Promise<void>((resolve) => app1.server.listen(0, '127.0.0.1', resolve))
    const base1 = `http://127.0.0.1:${(app1.server.address() as AddressInfo).port}`

    const reg = await fetch(`${base1}/api/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'legacyclaimer', password: 'secret123' }),
    })
    expect(reg.status).toBe(201)
    const auth = await reg.json() as { token: string; user: { id: string } }
    await app1.shutdown()

    setupPeak50TightBoardAccount(dir, auth.user.id)

    const app2 = createAppServer({ dataDir: dir, staticDir: path.resolve('dist'), tickMs: 0 })
    servers.push(app2)
    await new Promise<void>((resolve) => app2.server.listen(0, '127.0.0.1', resolve))
    const base2 = `http://127.0.0.1:${(app2.server.address() as AddressInfo).port}`

    const snapRes = await fetch(`${base2}/api/game`, { headers: { Authorization: `Bearer ${auth.token}` } })
    const snap = await snapRes.json() as { game: any; revision: number }

    // 1. 普通擅自涨薪仍应返回 409
    const badGame = structuredClone(snap.game)
    badGame.roster[0].contract = { clubId: 'player', wage: 999_999, expiresSeason: 6 }
    const rejectRes = await fetch(`${base2}/api/game`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${auth.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ game: badGame, baseRevision: snap.revision }),
    })
    expect(rejectRes.status).toBe(409)

    // 2. 第 50 关奖励领取大空翼即使超出工资帽也应成功落盘 200
    const claimGame = structuredClone(snap.game)
    expect(claimPeakReward(claimGame, tsubasa().id).ok).toBe(true)
    const okRes = await fetch(`${base2}/api/game`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${auth.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ game: claimGame, baseRevision: snap.revision }),
    })
    expect(okRes.status).toBe(200)
    const afterRes = await fetch(`${base2}/api/game`, { headers: { Authorization: `Bearer ${auth.token}` } })
    const afterJson = await afterRes.json() as { game: any }
    expect(peakRewardReady(afterJson.game)).toBe(false)
    expect(afterJson.game.pve.peak.reward50?.name).toBe('大空翼')
  })

  it('16 名《足球小将》全明星周薪在签约、续约与存量存档修复时统一为 1000', () => {
    const game = readyGame(22334)
    const allStars = boss().players
    expect(allStars).toHaveLength(16)
    for (const star of allStars) {
      expect(wageForPlayer(star)).toBe(1000)
    }

    const claimed = claimPeakReward(game, tsubasa().id)
    expect(claimed.ok).toBe(true)
    if (!claimed.ok) return
    const player = claimed.player
    expect(player.contract?.wage).toBe(1000)

    // 续约预览仍保持周薪 1000
    const preview = previewContractRenewal(game, player, 4)
    expect(preview.fairWage).toBe(1000)
    expect(preview.marketFairWage).toBe(1000)
    expect(preview.demandedWage).toBe(1000)

    // 已有存量旧高薪（如 25,000）在加载/启动修复时回调为 1000
    player.contract!.wage = 25_000
    expect(repairInflatedContractWages(game.roster)).toBe(true)
    expect(player.contract?.wage).toBe(1000)
    expect(repairInflatedContractWages(game.roster)).toBe(false)
  })
})
