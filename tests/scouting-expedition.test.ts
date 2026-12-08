import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { createAppServer, type AppServer } from '../server/app.ts'
import { readStoredAccounts, readStoredWorld, writeStoredAccounts } from './account-storage-helpers.ts'
import { applyAgentAction, agentView } from '../server/agent.ts'
import { createFmMcpServer } from '../mcp/server.ts'
import { AUCTION_DURATION_MS } from '../src/game/auction.ts'
import { GAME_DAY_MS } from '../src/game/calendar.ts'
import { economyOf } from '../src/game/economy.ts'
import { createPlayerFromSeed, seedById } from '../src/game/data/players.ts'
import { loadPveContent } from '../src/game/pve-content.ts'
import { isLocalFreeAgentAvailable } from '../src/game/free-market.ts'
import { mainDetailedPosition, POSITION_LINE_OF } from '../src/game/detailed-positions.ts'
import { leaguePositionSubjects, positionReferences, preferredRatingsWithReferences } from '../src/game/scout-rating.ts'
import { attrStorage, mainAttrsFor } from '../src/game/scale.ts'
import { FIELD_ATTRIBUTES, GK_ATTRIBUTES, type AttrKey, type GameState, type Player } from '../src/game/types.ts'
import { personalHiddenCeilingsOf } from '../src/game/hidden-ceilings.ts'
import { ownPlayerAnalyticsReport } from '../src/game/analytics-lab.ts'
import { untrainedPlayer } from '../src/game/cards.ts'
import {
  SCOUT_EXPEDITION_DAILY_LIMIT,
  SCOUT_EXPEDITION_LEVELS,
  SCOUT_LEVELS,
  deleteScoutExpedition,
  scoutExpeditionQuota,
  startScoutExpedition,
  startScouting,
  visibleScoutExpeditions,
  visibleScoutReports,
} from '../src/game/scouting.ts'
import { createWorldGame } from '../src/game/world.ts'
import { skipToMatchday } from '../src/game/season.ts'
import { matchesPositionFilter } from '../src/ui/components.ts'
import { renderScoutControls, renderScoutExpeditionCard, renderScoutPanel, renderScoutReport } from '../src/ui/screens/scouting.ts'
import { game as originalGame, setGame, ui } from '../src/ui/state.ts'

beforeAll(loadPveContent)

let app: AppServer | undefined
let dir = ''
const oldUi = { ...ui }

afterEach(async () => {
  if (app) await app.shutdown()
  if (dir) fs.rmSync(dir, { recursive: true, force: true })
  app = undefined
  dir = ''
  setGame(originalGame)
  Object.assign(ui, oldUi)
})

describe('球探升级：分级主属性基础上限 + 15/30 分钟快检 + 市场外外派（方案 A）', () => {
  it('4–5 级球探耗时远短于 60 分钟竞拍；1–5 级按梯度展示主属性上限并在完成前严格脱敏', () => {
    const level4 = SCOUT_LEVELS.find((item) => item.level === 4)!
    const level5 = SCOUT_LEVELS.find((item) => item.level === 5)!
    expect(Math.round(level4.days * GAME_DAY_MS)).toBe(30 * 60_000)
    expect(Math.round(level5.days * GAME_DAY_MS)).toBe(15 * 60_000)
    expect(Math.round(level5.days * GAME_DAY_MS)).toBeLessThan(AUCTION_DURATION_MS)

    const game = createWorldGame(20261206)
    economyOf(game).balance = 1_000_000
    const target = game.aiTeams[0].players.find((p) => p.positions.GK === 0)!
    // 模拟已使用 1 次属性突破（+100）的球员：球探仍应还原其纯基础上限
    const pureShootingCap = Math.round(target.ceilings.shooting)
    const boosted = structuredClone(target)
    boosted.ceilings.shooting = Math.min(2000, pureShootingCap + 100)
    boosted.attrBreakthroughCounts = { shooting: 1 }
    boosted.attrBreakthroughBonus = { shooting: 100 }

    const now = 1_765_000_000_000
    for (const cfg of SCOUT_LEVELS) {
      const g = structuredClone(game)
      const res = startScouting(g, boosted, { source: 'club', clubId: game.aiTeams[0].id }, cfg.level, now)
      expect(res.ok, res.error).toBe(true)
      const pending = visibleScoutReports(g, res.report!.readyAt - 1)[0]
      expect(pending).not.toHaveProperty('mainCeilings')
      expect(pending).not.toHaveProperty('estimatedAttrs')
      expect(pending).not.toHaveProperty('hiddenCeilings')

      const done = visibleScoutReports(g, res.report!.readyAt)[0]
      expect('mainCeilings' in done && done.mainCeilings).toBeTruthy()
      expect('hiddenCeilings' in done && done.hiddenCeilings).toBeTruthy()
      const mc = (done as typeof res.report)!.mainCeilings!
      expect(mc.mode).toBe(cfg.ceilingMode)
      if (cfg.level <= 2) {
        expect(mc.attrs).toBeUndefined()
        expect(mc.peakCaMax).toBeGreaterThanOrEqual(mc.peakCaMin)
      } else {
        expect(mc.attrs).toBeDefined()
        for (const key of mainAttrsFor(false)) {
          const entry = mc.attrs![key]!
          const expectedBase = Math.round(target.ceilings[key])
          expect(entry.min).toBeLessThanOrEqual(expectedBase)
          expect(entry.max).toBeGreaterThanOrEqual(expectedBase)
          if (cfg.level === 5) {
            expect(entry.value).toBe(expectedBase)
            expect(entry.min).toBe(expectedBase)
            expect(entry.max).toBe(expectedBase)
          }
        }
      }
      // UI 渲染验证
      const html = renderScoutReport(done, g.roster, res.report!.readyAt)
      expect(html).toContain('基础满练参考峰值 CA')
      if (cfg.level === 5) expect(html).toContain('主属性精确基础上限')
      if (cfg.level === 4) expect(html).toContain('±20')
      if (cfg.level === 3) expect(html).toContain('±50')
    }

    setGame(game)
    const controls = renderScoutControls(target.id, 'club', game.aiTeams[0].id)
    expect(controls).toContain('15分钟')
    expect(controls).toContain('主属性精确上限')
  })

  it('单机球探外派限次、脱敏、可随日历快进完成，支持 Agent/MCP 引入市场并签约', async () => {
    const now = Date.now()
    const game = createWorldGame(20261207, undefined, '外派测试队', now)
    economyOf(game).balance = 50_000_000
    const offMarketPool = [
      ...game.freeStars.filter((p) => !isLocalFreeAgentAvailable(game, p, now)),
      ...(game.reserveStars ?? []),
    ]
    expect(offMarketPool.length).toBeGreaterThan(20)

    const exp1 = startScoutExpedition(game, offMarketPool, 'FW', 5, now)
    expect(exp1.ok, exp1.error).toBe(true)
    expect(exp1.expedition!.candidates.length).toBeGreaterThanOrEqual(1)
    expect(exp1.expedition!.candidates.length).toBeLessThanOrEqual(3)
    expect(exp1.expedition!.candidates.every((c) => {
      const det = mainDetailedPosition({
        positions: c.positions,
        detailedPositions: c.detailedPositions,
        primaryDetailedPosition: c.primaryDetailedPosition,
      })
      return det ? POSITION_LINE_OF[det] === 'FW' : c.positions.ST > 0
    })).toBe(true)
    expect(scoutExpeditionQuota(game, now).remaining).toBe(SCOUT_EXPEDITION_DAILY_LIMIT - 1)

    // 未完成前脱敏，且禁止并发开启第 2 个外派
    expect(visibleScoutExpeditions(game, exp1.expedition!.readyAt - 1)[0]).not.toHaveProperty('candidates')
    expect(startScoutExpedition(game, offMarketPool, 'ALL', 3, now + 1000).ok).toBe(false)

    // UI 渲染外派面板
    setGame(game)
    const panelHtml = renderScoutPanel()
    expect(panelHtml).toContain('球探外派寻人')
    expect(panelHtml).toContain('外派寻人中')

    // 完成后可见候选人与精确上限，并通过 Agent 动作引入市场并底价签下
    const readyAt = exp1.expedition!.readyAt
    const visible = visibleScoutExpeditions(game, readyAt)[0]
    expect('candidates' in visible && visible.candidates.length).toBe(exp1.expedition!.candidates.length)
    const pick = exp1.expedition!.candidates[0]
    const launch = applyAgentAction(game, {
      action: 'launch_scout_expedition_auction',
      expeditionId: exp1.expedition!.id,
      playerId: pick.playerId,
    }, readyAt)
    expect(launch.ok, launch.error).toBe(true)
    expect(game.roster.some((p) => p.id === pick.playerId)).toBe(true)
    expect(game.freeStars.some((p) => p.id === pick.playerId)).toBe(false)
    expect((game.reserveStars ?? []).some((p) => p.id === pick.playerId)).toBe(false)

    // 同日再派第 2 次消耗完当日额度，第 3 次被拒
    const exp2 = startScoutExpedition(game, offMarketPool, 'ALL', 1, readyAt)
    expect(exp2.ok, exp2.error).toBe(true)
    expect(scoutExpeditionQuota(game, readyAt).remaining).toBe(0)
    // 快进比赛日推进外派完成
    game.season.round = 2
    expect(skipToMatchday(game, readyAt).ok).toBe(true)
    expect(startScoutExpedition(game, offMarketPool, 'ALL', 1, readyAt).ok).toBe(false)

    // 删除已完成外派记录
    expect(deleteScoutExpedition(game, exp1.expedition!.id, readyAt).ok).toBe(true)
    expect(agentView(game, readyAt).scouting.expeditionLevels).toEqual(
      SCOUT_EXPEDITION_LEVELS.map((item) => ({ ...item, effectiveFee: item.fee })),
    )

    // MCP 工具暴露检查
    const server = createFmMcpServer({ server: 'http://example.test', token: 'test' })
    const client = new Client({ name: 'test', version: '1' })
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    try {
      await Promise.all([server.connect(serverTransport), client.connect(clientTransport)])
      const tools = (await client.listTools()).tools
      for (const name of ['start_scout_expedition', 'launch_scout_expedition_auction', 'delete_scout_expedition']) {
        expect(tools.some((tool) => tool.name === name)).toBe(true)
      }
    } finally {
      await client.close()
      await server.close()
    }
  })

  it('联机方案 A 全闭环：外派发掘不在市场的球星 → 独占查看上限 → 引爆全服公开首拍（免手续费）→ 其他玩家可见并竞拍', async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-scout-exp-online-'))
    let clock = Date.UTC(2026, 11, 6, 4)
    app = createAppServer({ dataDir: dir, tickMs: 0, now: () => clock })
    await new Promise<void>((resolve) => app!.server.listen(0, '127.0.0.1', resolve))
    const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`

    const register = async (username: string) => {
      const r = await fetch(`${base}/api/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password: 'secret123' }),
      })
      expect(r.status).toBe(201)
      return (await r.json() as { token: string }).token
    }
    const tokenA = await register('exp_scout_a')
    const tokenB = await register('exp_scout_b')
    const hdr = (token: string) => ({ Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' })
    const getGame = async (token: string) => await (await fetch(`${base}/api/game`, { headers: hdr(token) })).json() as { game: GameState; revision: number }

    // 1. 先给账号 A 充裕资金，发起 5 级市场外球探外派
    const initA = await getGame(tokenA)
    const fundedA = structuredClone(initA.game)
    fundedA.economy!.balance = 50_000_000
    expect((await fetch(`${base}/api/game`, {
      method: 'PUT',
      headers: hdr(tokenA),
      body: JSON.stringify({ game: fundedA, baseRevision: initA.revision }),
    })).status).toBe(200)
    const beforeA = await getGame(tokenA)
    const expFee = SCOUT_EXPEDITION_LEVELS.find((x) => x.level === 5)!.fee
    const startedRes = await fetch(`${base}/api/scouting/expedition/start`, {
      method: 'POST',
      headers: hdr(tokenA),
      body: JSON.stringify({ position: 'ALL', level: 5 }),
    })
    expect(startedRes.status).toBe(200)
    const started = await startedRes.json() as { game: GameState; revision: number }
    expect(started.game.economy!.balance).toBe(beforeA.game.economy!.balance - expFee)
    expect(started.game.scoutExpeditions).toHaveLength(1)
    const pendingExp = started.game.scoutExpeditions![0]
    expect(pendingExp).not.toHaveProperty('candidates')

    // 伪造 PUT /api/game 无法篡改外派结果或重置每日次数
    const forged = structuredClone(started.game)
    forged.scoutExpeditionDaily = { day: 0, used: 0 }
    forged.scoutExpeditions = [{ ...pendingExp, readyAt: 0 } as typeof pendingExp]
    const putRes = await fetch(`${base}/api/game`, {
      method: 'PUT',
      headers: hdr(tokenA),
      body: JSON.stringify({ game: forged, baseRevision: started.revision }),
    })
    expect(putRes.status).toBe(200)
    const afterPut = await getGame(tokenA)
    expect(afterPut.game.scoutExpeditions![0].readyAt).toBe(pendingExp.readyAt)
    expect(afterPut.game.scoutExpeditionDaily?.used).toBe(1)

    // 2. 推进时钟至外派返回，通过 /api/scouting/reports 拉回市场外候选人（含精确主属性上限）
    clock = pendingExp.readyAt
    const reportsRes = await fetch(`${base}/api/scouting/reports`, { headers: hdr(tokenA) })
    expect(reportsRes.status).toBe(200)
    const reportsData = await reportsRes.json() as { expeditions: NonNullable<GameState['scoutExpeditions']> }
    expect(reportsData.expeditions).toHaveLength(1)
    const completedExp = reportsData.expeditions[0]
    expect(completedExp.candidates.length).toBeGreaterThanOrEqual(1)
    const discovered = completedExp.candidates[0]
    expect(discovered.mainCeilings.mode).toBe('exact')

    // 发起前：该球员不在公开自由市场列表里，且玩家 B 看不到玩家 A 的外派发现
    const marketBefore = await (await fetch(`${base}/api/market`, { headers: hdr(tokenB) })).json() as { pool: Player[]; auctions: { playerId: string }[] }
    expect(marketBefore.pool.some((p) => p.id === discovered.playerId)).toBe(false)
    expect((await getGame(tokenB)).game.scoutExpeditions ?? []).toHaveLength(0)

    // 3. 玩家 A 点击「发起公开首拍（方案 A）」：免手续费把球员引入自由市场并开启 1 小时公开竞拍
    const balanceBeforeLaunch = (await getGame(tokenA)).game.economy!.balance
    const launchRes = await fetch(`${base}/api/scouting/expedition/launch`, {
      method: 'POST',
      headers: hdr(tokenA),
      body: JSON.stringify({ expeditionId: completedExp.id, playerId: discovered.playerId }),
    })
    const launched = await launchRes.json() as { ok: boolean; error?: string; auction: { playerId: string; endsAt: number; bids: { amount: number }[] }; game: GameState }
    expect(launchRes.status, launched.error).toBe(200)
    expect(launched.ok).toBe(true)
    expect(launched.auction.playerId).toBe(discovered.playerId)
    expect(launched.auction.endsAt).toBe(clock + AUCTION_DURATION_MS)
    // 首拍免手续费，余额不变
    expect(launched.game.economy!.balance).toBe(balanceBeforeLaunch)
    expect(launched.game.scoutExpeditions![0].candidates.find((c) => c.playerId === discovered.playerId)?.launchedAt).toBe(clock)

    // 4. 全服公开市场立即出现该球员与竞拍，玩家 B 可看到并加价竞拍；玩家 A 不可重复引爆
    const marketAfter = await (await fetch(`${base}/api/market`, { headers: hdr(tokenB) })).json() as { pool: Player[]; auctions: { playerId: string; bids: { amount: number }[] }[] }
    expect(marketAfter.pool.some((p) => p.id === discovered.playerId)).toBe(true)
    expect(marketAfter.auctions.some((a) => a.playerId === discovered.playerId)).toBe(true)
    const repeatLaunch = await fetch(`${base}/api/scouting/expedition/launch`, {
      method: 'POST',
      headers: hdr(tokenA),
      body: JSON.stringify({ expeditionId: completedExp.id, playerId: discovered.playerId }),
    })
    expect(repeatLaunch.status).toBe(400)

    // 5. 删除已完成的外派记录
    const latestA = await getGame(tokenA)
    const delRes = await fetch(`${base}/api/scouting/expedition/delete`, {
      method: 'POST',
      headers: hdr(tokenA),
      body: JSON.stringify({ expeditionId: completedExp.id, baseRevision: latestA.revision }),
    })
    expect(delRes.status).toBe(200)
    expect((await getGame(tokenA)).game.scoutExpeditions).toHaveLength(0)
  }, 120_000)

  it('每个球员只允许按唯一最佳位置被找到：后卫外派保留主位置，不显示或归类为边锋', () => {
    const game = createWorldGame(20261207)
    economyOf(game).balance = 50_000_000
    const allWorldPlayers = [
      ...game.roster,
      ...game.freeStars,
      ...(game.reserveStars ?? []),
      ...game.aiTeams.flatMap((t) => t.players),
    ]
    const carvajal = allWorldPlayers.find((p) => p.id === 'p244')!
    const james = allWorldPlayers.find((p) => p.id === 'p230')!
    const saka = allWorldPlayers.find((p) => p.id === 'p090')!
    expect(mainDetailedPosition(carvajal)).toBe('RB')
    expect(carvajal.detailedPositions!.RWF).toBeGreaterThan(carvajal.detailedPositions!.RB!)
    expect(mainDetailedPosition(james)).toBe('RB')
    expect(mainDetailedPosition(saka)).toBe('RWF')
    expect(saka.detailedPositions!.LB).toBeGreaterThanOrEqual(80)

    // 市场/球员卡筛选与球探筛选同样严格遵循“仅最佳位置可被找到”
    expect(matchesPositionFilter(carvajal, 'DF')).toBe(true)
    expect(matchesPositionFilter(carvajal, 'RB')).toBe(true)
    expect(matchesPositionFilter(carvajal, 'FW')).toBe(false)
    expect(matchesPositionFilter(carvajal, 'RWF')).toBe(false)
    expect(matchesPositionFilter(carvajal, 'RMF')).toBe(false)
    expect(matchesPositionFilter(saka, 'FW')).toBe(true)
    expect(matchesPositionFilter(saka, 'RWF')).toBe(true)
    expect(matchesPositionFilter(saka, 'DF')).toBe(false)
    expect(matchesPositionFilter(saka, 'LB')).toBe(false)

    // 1. 球探外派找 DF：只能刷出 Carvajal/Reece James，绝不会混入可客串 LB 的边锋 Saka
    const now = 1_765_000_000_000
    const dfRes = startScoutExpedition(game, [carvajal, james, saka], 'DF', 5, now)
    expect(dfRes.ok, dfRes.error).toBe(true)
    const exp = dfRes.expedition!
    expect(exp.candidates.map((c) => c.playerId)).not.toContain(saka.id)
    expect(exp.candidates.length).toBeGreaterThanOrEqual(1)
    for (const c of exp.candidates) {
      expect(c.primaryDetailedPosition).toBe('RB')
    }

    // 完成后渲染外派卡片：徽章必须是「右后卫」，不能回退成「右边锋/左边锋」；联赛最佳位置也不能写边锋
    const pool = leaguePositionSubjects(game)
    setGame(game)
    const visibleDone = visibleScoutExpeditions(game, exp.readyAt)[0]
    const html = renderScoutExpeditionCard(visibleDone, pool, exp.readyAt)
    expect(html).toContain('右后卫')
    expect(html).not.toContain('>右边锋<')
    expect(html).not.toContain('>左边锋<')
    expect(html).not.toContain('最佳位置（有联赛参照）：</strong>右边锋')
    expect(html).not.toContain('最佳位置（有联赛参照）：</strong>左边锋')

    // 2. 兼容历史存档（未保存 primaryDetailedPosition 的外派候选）：visibleScoutExpeditions 自动补回真实主位置
    const legacyGame = structuredClone(game)
    for (const cand of legacyGame.scoutExpeditions![0].candidates) {
      delete cand.primaryDetailedPosition
    }
    const rescued = visibleScoutExpeditions(legacyGame, exp.readyAt)[0]
    expect('candidates' in rescued && rescued.candidates.every((c) => c.primaryDetailedPosition === 'RB')).toBe(true)
    const rescuedHtml = renderScoutExpeditionCard(rescued, pool, exp.readyAt)
    expect(rescuedHtml).toContain('右后卫')
    expect(rescuedHtml).not.toContain('>右边锋<')

    // 3. 单人球探考察报告在完成前同样不泄露 primaryDetailedPosition，完成后保留真实主位置
    const gReport = createWorldGame(20261208)
    economyOf(gReport).balance = 1_000_000
    const reportTarget = [
      ...gReport.roster,
      ...gReport.freeStars,
      ...(gReport.reserveStars ?? []),
      ...gReport.aiTeams.flatMap((t) => t.players),
    ].find((p) => p.id === 'p244')!
    const scRes = startScouting(gReport, reportTarget, { source: 'market' }, 5, now)
    expect(scRes.ok, scRes.error).toBe(true)
    expect(scRes.report!.primaryDetailedPosition).toBe('RB')
    const pendingReport = visibleScoutReports(gReport, scRes.report!.readyAt - 1)[0]
    expect(pendingReport).not.toHaveProperty('primaryDetailedPosition')
    const readyReport = visibleScoutReports(gReport, scRes.report!.readyAt)[0]
    expect('primaryDetailedPosition' in readyReport && readyReport.primaryDetailedPosition).toBe('RB')
    const reportHtml = renderScoutReport(readyReport, leaguePositionSubjects(gReport), scRes.report!.readyAt)
    expect(reportHtml).not.toContain('最佳位置（有联赛参照）：</strong>右边锋')
    expect(reportHtml).not.toContain('最佳位置（有联赛参照）：</strong>左边锋')
  })
  it('报告完成后展示隐藏属性个人上限；旧报告从权威存档补算，找不到球员显示 —', () => {
    const game = createWorldGame(20261209)
    economyOf(game).balance = 1_000_000
    const target = game.aiTeams[0].players.find((player) => player.positions.GK === 0)!
    const now = 1_765_000_000_000
    const started = startScouting(game, target, { source: 'club', clubId: game.aiTeams[0].id }, 1, now)
    expect(started.ok, started.error).toBe(true)
    const report = structuredClone(started.report!)
    report.readyAt = now
    report.estimatedAttrs.teamwork = 9
    report.hiddenCeilings = { ...report.hiddenCeilings, teamwork: 32 }
    setGame(game)
    const html = renderScoutReport(report, leaguePositionSubjects(game), now)
    expect(html).toContain('隐藏属性个人上限')
    expect(html).toContain('团队合作上限 <b>32</b>')
    expect(html).not.toContain('团队合作 <b>9</b>')

    // 旧报告没有上限字段：用当前权威球员补算，和实验室同口径。
    const legacy = structuredClone(report)
    delete legacy.hiddenCeilings
    const expected = personalHiddenCeilingsOf(target).teamwork!
    const expectedText = Number.isInteger(expected) ? String(expected) : expected.toFixed(1)
    const legacyHtml = renderScoutReport(legacy, leaguePositionSubjects(game), now)
    expect(legacyHtml).toContain(`团队合作上限 <b>${expectedText}</b>`)
    const legacyVisible = visibleScoutReports({ ...game, scoutReports: [legacy] }, now)[0]
    expect('hiddenCeilings' in legacyVisible && legacyVisible.hiddenCeilings?.teamwork).toBe(expected)

    // 原球员资料已找不到：逐项显示 —，不猜测。
    const orphan = structuredClone(legacy)
    orphan.playerId = 'missing-scout-player'
    const orphanHtml = renderScoutReport(orphan, leaguePositionSubjects(game), now)
    expect(orphanHtml).toContain('团队合作上限 <b>—</b>')
    const orphanVisible = visibleScoutReports({ ...game, scoutReports: [orphan] }, now)[0]
    expect(orphanVisible).not.toHaveProperty('hiddenCeilings')

    // 外派候选同样携带独立上限字段，完成前不可见。
    const expedition = startScoutExpedition(game, [target], 'ALL', 1, now)
    expect(expedition.ok, expedition.error).toBe(true)
    const pending = visibleScoutExpeditions(game, expedition.expedition!.readyAt - 1)[0]
    expect(pending).not.toHaveProperty('candidates')
    const done = visibleScoutExpeditions(game, expedition.expedition!.readyAt)[0]
    const candidate = 'candidates' in done ? done.candidates[0]! : undefined
    expect(candidate?.hiddenCeilings).toEqual(personalHiddenCeilingsOf(target))
    const candidateHtml = renderScoutExpeditionCard(done, leaguePositionSubjects(game), expedition.expedition!.readyAt)
    expect(candidateHtml).toContain('隐藏属性个人上限')
    expect(candidateHtml).toContain('团队合作上限')

    // 旧外派记录缺少候选上限字段时，同样从权威存档补算。
    const legacyExp = structuredClone(expedition.expedition!)
    delete legacyExp.candidates[0]!.hiddenCeilings
    const legacyDone = visibleScoutExpeditions({ ...game, scoutExpeditions: [legacyExp] }, legacyExp.readyAt)[0]
    expect('candidates' in legacyDone && legacyDone.candidates[0]!.hiddenCeilings).toEqual(personalHiddenCeilingsOf(target))

    // 签下后（无卡原始版本）在实验室查看同一球员，个人基础上限保持一致。
    const signed = untrainedPlayer(target)
    const labGame = structuredClone(game)
    labGame.season.index = 4
    economyOf(labGame).analytics = 16
    labGame.roster.push(signed)
    const lab = ownPlayerAnalyticsReport(labGame, signed)!
    for (const entry of lab.hiddenAttrs) {
      expect(entry.baseCeiling, entry.key).toBe(candidate!.hiddenCeilings![entry.key])
    }
  })

  it('联机启动与读取支持跨赛区球队、他队阵容、共享市场与静态球星种子的旧球探上限补算', async () => {
    const baseTime = Date.UTC(2026, 11, 7, 3, 0, 0)
    let fakeNow = baseTime
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-scout-backfill-'))
    app = createAppServer({ dataDir: dir, staticDir: path.resolve('dist'), tickMs: 0, now: () => fakeNow })
    await new Promise<void>((resolve) => app!.server.listen(0, '127.0.0.1', resolve))
    const baseUrl = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`

    const regA = await (await fetch(`${baseUrl}/api/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'scout_backfill_a', password: 'secret123' }),
    })).json() as { token: string; game: GameState }
    const regB = await (await fetch(`${baseUrl}/api/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'scout_backfill_b', password: 'secret123' }),
    })).json() as { token: string; game: GameState }
    const agentTokRes = await (await fetch(`${baseUrl}/api/agent/token`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${regA.token}`, 'Content-Type': 'application/json' },
    })).json() as { token: string }
    await app.shutdown()
    app = undefined

    const stored = readStoredAccounts(dir)
    const accA = stored.accounts.find((a) => a.username === 'scout_backfill_a')!
    const accB = stored.accounts.find((a) => a.username === 'scout_backfill_b')!
    const worldStore = readStoredWorld<{
      world: { clubs: { id: string; isPlayer?: boolean }[] }
      owners: Record<string, string>
      teams: Record<string, { id: string; players: Player[] }>
      freeStars: Player[]
    }>(dir)

    const localTeamIds = new Set(accA.game.aiTeams.map((t) => t.id))
    const crossTeam = Object.values(worldStore.teams).find(
      (t) => !localTeamIds.has(t.id) && !worldStore.owners[t.id] && t.players.some((p) => p.positions.GK === 0),
    )!
    const crossPlayer = crossTeam.players.find((p) => p.positions.GK === 0 && !/^p\d+$/.test(p.id))
      ?? crossTeam.players.find((p) => p.positions.GK === 0)!
    const otherCoachPlayer = accB.game.roster.find((p) => p.positions.GK === 0)!
    const marketPlayer = worldStore.freeStars.find((p) => p.positions.GK === 0)!
    const starOnly = createPlayerFromSeed(seedById('p244')!)

    // 单机/静态种子兜底：即使 p244 不在本地任何名单里，也能从静态球星种子还原个人隐藏上限。
    const seedOnlyGame = createWorldGame(888)
    economyOf(seedOnlyGame).balance = 1_000_000
    const seedRepRes = startScouting(seedOnlyGame, starOnly, { source: 'market' }, 5, baseTime)
    expect(seedRepRes.ok, seedRepRes.error).toBe(true)
    const seedRep = seedRepRes.report!
    delete seedRep.hiddenCeilings
    seedRep.readyAt = baseTime
    const strippedGame: GameState = {
      ...seedOnlyGame,
      roster: seedOnlyGame.roster.filter((p) => p.id !== 'p244'),
      aiTeams: seedOnlyGame.aiTeams.map((t) => ({ ...t, players: t.players.filter((p) => p.id !== 'p244') })),
      freeStars: seedOnlyGame.freeStars.filter((p) => p.id !== 'p244'),
      reserveStars: (seedOnlyGame.reserveStars ?? []).filter((p) => p.id !== 'p244'),
      scoutReports: [seedRep],
    }
    const seedVisible = visibleScoutReports(strippedGame, baseTime)[0]
    expect('hiddenCeilings' in seedVisible && seedVisible.hiddenCeilings).toEqual(personalHiddenCeilingsOf(starOnly))
    setGame(strippedGame)
    const expectedStarTeamwork = personalHiddenCeilingsOf(starOnly).teamwork!
    const expectedStarText = Number.isInteger(expectedStarTeamwork) ? String(expectedStarTeamwork) : expectedStarTeamwork.toFixed(1)
    expect(renderScoutReport(seedVisible, leaguePositionSubjects(strippedGame), baseTime)).toContain(`团队合作上限 <b>${expectedStarText}</b>`)

    // 为联机账号写入缺 hiddenCeilings 的跨区/他队/市场(进行中)/外派旧记录
    const mkLegacyReport = (id: string, player: Player, source: 'club' | 'transfer' | 'market', clubId: string | undefined, readyAt: number) => {
      const g = structuredClone(accA.game)
      economyOf(g).balance = 1_000_000
      const res = startScouting(g, player, { source, ...(clubId ? { clubId } : {}) }, 4, baseTime - 60_000)
      expect(res.ok, res.error).toBe(true)
      const rep = res.report!
      delete rep.hiddenCeilings
      rep.id = id
      rep.readyAt = readyAt
      return rep
    }
    const crossRep = mkLegacyReport('legacy-cross-1', crossPlayer, 'transfer', crossTeam.id, baseTime - 1_000)
    const coachRep = mkLegacyReport('legacy-coach-1', otherCoachPlayer, 'club', accB.game.world?.clubs.find((c) => c.id === 'player')?.squadKey ?? 'coach-b', baseTime - 1_000)
    const pendingMarketRep = mkLegacyReport('legacy-pending-market-1', marketPlayer, 'market', undefined, baseTime + 30_000)
    accA.game.scoutReports = [crossRep, coachRep, pendingMarketRep]

    const expRes = startScoutExpedition(structuredClone(accA.game), [crossPlayer], 'ALL', 1, baseTime - 60_000)
    expect(expRes.ok, expRes.error).toBe(true)
    const legacyExp = expRes.expedition!
    legacyExp.readyAt = baseTime - 1_000
    delete legacyExp.candidates[0]!.hiddenCeilings
    accA.game.scoutExpeditions = [legacyExp]
    writeStoredAccounts(dir, stored)

    // 重启服务端：启动自动为全部已完成与待完成旧记录补齐 hiddenCeilings，同时对未到期报告严格脱敏
    app = createAppServer({ dataDir: dir, staticDir: path.resolve('dist'), tickMs: 0, now: () => fakeNow })
    await new Promise<void>((resolve) => app!.server.listen(0, '127.0.0.1', resolve))
    const baseUrl2 = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`

    const gameSnap = await (await fetch(`${baseUrl2}/api/game`, {
      headers: { Authorization: `Bearer ${regA.token}` },
    })).json() as { game: GameState }
    const repCross = gameSnap.game.scoutReports?.find((r) => r.id === crossRep.id)
    const repCoach = gameSnap.game.scoutReports?.find((r) => r.id === coachRep.id)
    const repPending = gameSnap.game.scoutReports?.find((r) => r.id === pendingMarketRep.id)
    expect(repCross?.hiddenCeilings).toEqual(personalHiddenCeilingsOf(crossPlayer))
    expect(repCoach?.hiddenCeilings).toEqual(personalHiddenCeilingsOf(otherCoachPlayer))
    expect(repPending).not.toHaveProperty('hiddenCeilings')
    expect(gameSnap.game.scoutExpeditions?.[0]?.candidates?.[0]?.hiddenCeilings).toEqual(personalHiddenCeilingsOf(crossPlayer))

    const reportsRes = await (await fetch(`${baseUrl2}/api/scouting/reports`, {
      headers: { Authorization: `Bearer ${regA.token}` },
    })).json() as { reports: typeof gameSnap.game.scoutReports; expeditions: typeof gameSnap.game.scoutExpeditions }
    expect(reportsRes.reports?.find((r) => r.id === crossRep.id)?.hiddenCeilings).toEqual(personalHiddenCeilingsOf(crossPlayer))
    expect(reportsRes.expeditions?.[0]?.candidates?.[0]?.hiddenCeilings).toEqual(personalHiddenCeilingsOf(crossPlayer))

    const agentRes = await (await fetch(`${baseUrl2}/api/agent/state`, {
      headers: { Authorization: `Bearer ${agentTokRes.token}` },
    })).json() as { game: { scoutReports: { id: string; hiddenCeilings?: Record<string, number> }[] } }
    expect(agentRes.game.scoutReports.find((r) => r.id === crossRep.id)?.hiddenCeilings).toEqual(personalHiddenCeilingsOf(crossPlayer))

    // 时间推进到期后，进行中旧市场报告也展示正确的个人隐藏上限
    fakeNow = baseTime + 35_000
    const matureRes = await (await fetch(`${baseUrl2}/api/scouting/reports`, {
      headers: { Authorization: `Bearer ${regA.token}` },
    })).json() as { reports: { id: string; hiddenCeilings?: Record<string, number> }[] }
    expect(matureRes.reports.find((r) => r.id === pendingMarketRep.id)?.hiddenCeilings).toEqual(personalHiddenCeilingsOf(marketPlayer))

    // 确认启动补算已落盘进 SQLite（即使重启前玩家日后离队也不再丢失）
    await app.shutdown()
    app = undefined
    const persisted = readStoredAccounts(dir).accounts.find((a) => a.username === 'scout_backfill_a')!
    expect(persisted.game.scoutReports?.find((r) => r.id === pendingMarketRep.id)?.hiddenCeilings).toEqual(personalHiddenCeilingsOf(marketPlayer))
  }, 30_000)

  it('原始版本考察与外派按联赛基础属性参照打星，俱乐部版本保持当前装备卡参照', () => {
    const game = createWorldGame(20261210)
    economyOf(game).balance = 1_000_000
    for (const member of [...game.roster, ...game.aiTeams.flatMap((team) => team.players)]) {
      const isGk = member.positions.GK > 0
      for (const key of [...FIELD_ATTRIBUTES, ...GK_ATTRIBUTES] as AttrKey[]) {
        if (!isGk && (GK_ATTRIBUTES as readonly string[]).includes(key)) continue
        member.baseAttrs[key] = attrStorage(key, 38, isGk)
        member.attrs[key] = attrStorage(key, 100, isGk)
      }
      member.version = 1
    }

    const marketStar = untrainedPlayer(
      [...(game.freeStars ?? []), ...(game.reserveStars ?? [])].find((p) => p.positions.GK === 0 && (p.detailedPositions?.CF ?? 0) >= 80)!,
    )
    const expStar = untrainedPlayer(
      (game.reserveStars ?? []).find((p) => p.id !== marketStar.id && p.positions.GK === 0)!,
    )
    for (const p of [marketStar, expStar]) {
      for (const key of FIELD_ATTRIBUTES) {
        p.attrs[key] = attrStorage(key, 48, false)
        p.baseAttrs[key] = attrStorage(key, 48, false)
      }
    }
    const clubTarget = game.aiTeams[0].players.find((p) => p.positions.GK === 0)!
    for (const key of FIELD_ATTRIBUTES) {
      clubTarget.attrs[key] = attrStorage(key, 110, false)
    }
    const now = 1_765_000_000_000
    const mRes = startScouting(game, marketStar, { source: 'market' }, 5, now)
    const cRes = startScouting(game, clubTarget, { source: 'club', clubId: game.aiTeams[0].id }, 5, now + 1)
    const eRes = startScoutExpedition(game, [expStar], 'ALL', 5, now + 2)
    expect(mRes.ok && cRes.ok && eRes.ok).toBe(true)

    const mature = Math.max(mRes.report!.readyAt, cRes.report!.readyAt, eRes.expedition!.readyAt)
    const pool = leaguePositionSubjects(game)
    setGame(game)

    const mHtml = renderScoutReport(mRes.report!, pool, mature)
    expect(mHtml).toContain('相对当前联赛（基础属性对比）：')
    expect(mHtml).toContain('<b class="rating-number" aria-hidden="true">5.0</b>')

    const cHtml = renderScoutReport(cRes.report!, pool, mature)
    expect(cHtml).toContain('相对当前联赛：')
    expect(cHtml).not.toContain('基础属性对比')
    expect(cHtml).toContain('<b class="rating-number" aria-hidden="true">5.0</b>')

    const expHtml = renderScoutExpeditionCard(eRes.expedition!, pool, mature)
    expect(expHtml).toContain('相对当前联赛（基础属性对比）：')
    expect(expHtml).toContain('<b class="rating-number" aria-hidden="true">5.0</b>')

    const panelHtml = renderScoutPanel()
    expect(panelHtml).toContain('相对当前联赛（基础属性对比）：')
    expect(panelHtml).toContain('相对当前联赛：')
    expect(panelHtml).not.toContain('百分位 0.0%')
  })

})
