import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { agentView, applyAgentAction } from '../server/agent.ts'
import { createAppServer, type AppServer } from '../server/app.ts'
import { createInitialGame } from '../src/game/state.ts'
import { ensureShop } from '../src/game/shop.ts'
import { ensurePve } from '../src/game/pve.ts'
import { personKey } from '../src/game/injury.ts'
import { KIT_TEMPLATES } from '../src/game/club-cosmetics.ts'

const servers: AppServer[] = []
const dirs: string[] = []

afterEach(() => {
  while (servers.length) servers.pop()!.close()
  while (dirs.length) fs.rmSync(dirs.pop()!, { recursive: true, force: true })
})

describe('S4 Agent API 视图与离线动作', () => {
  it('暴露 S4 球迷上限、道具券、外观、显示位置、商店道具/球衣与无尽之路环境', () => {
    const game = createInitialGame(104)
    game.season.index = 4
    ensureShop(game)
    game.shop!.points = 2000
    ensurePve(game)
    game.pve!.peak.cleared = 100

    const view = agentView(game)
    expect(view.economy.fanCap).toBe(500_000)
    expect(view.tickets).toEqual({
      youthRefreshTickets: 0,
      minorInjuryHealTickets: 0,
      proMedicalTeamTickets: 0,
      youthEliteGuidanceTickets: 0,
      attrBreakthroughBooks: {},
    })
    expect(view.cosmetics.catalogs.kitTemplates.length).toBeGreaterThan(0)
    expect(view.shop.tickets.map((t) => t.id)).toEqual(['youth_refresh_ticket', 'minor_injury_heal_ticket', 'pro_medical_team'])
    expect(view.shop.kitTemplates.length).toBe(Object.keys(KIT_TEMPLATES).length)
    expect(view.roster[0].displayPosition).toBeNull()

    // 无尽之路第 101 关预览含球场环境、战术与注释，且支持开赛
    const pveRes = applyAgentAction(game, { action: 'get_pve', stage: 101 })
    expect(pveRes.ok).toBe(true)
    const preview = (pveRes.result as { preview: { stage: number; tactics: unknown; note: string; environment: { surface: string; summary: string } } }).preview
    expect(preview.stage).toBe(101)
    expect(preview.tactics).toBeTruthy()
    expect(typeof preview.note).toBe('string')
    expect(preview.environment).toMatchObject({ surface: expect.any(String), summary: expect.any(String) })

    const start101 = applyAgentAction(game, { action: 'start_peak_challenge', stage: 101 })
    expect(start101.ok).toBe(true)
    expect(game.activeMatch?.context.stage).toBe(101)
  })

  it('支持商店兑换道具/球衣模板、轻伤理疗、球衣号码、外观装备与自定义显示位置', () => {
    const game = createInitialGame(105)
    const now = game.season.startedAt - 2 * 3600 * 1000
    game.season.index = 4
    ensureShop(game)
    game.shop!.points = 2000

    // 1. 购买青训刷新券、轻伤理疗券和一套球衣模板
    expect(applyAgentAction(game, { action: 'buy_shop_item', itemId: 'youth_refresh_ticket' }, now).ok).toBe(true)
    expect(applyAgentAction(game, { action: 'buy_shop_item', itemId: 'minor_injury_heal_ticket' }, now).ok).toBe(true)
    expect(applyAgentAction(game, { action: 'buy_shop_item', itemId: 'pro_medical_team' }, now).ok).toBe(true)
    const firstKitId = Object.keys(KIT_TEMPLATES)[0]!
    expect(applyAgentAction(game, { action: 'buy_shop_item', itemId: firstKitId }, now).ok).toBe(true)
    const afterShop = agentView(game, now)
    expect(afterShop.tickets.youthRefreshTickets).toBe(1)
    expect(afterShop.tickets.minorInjuryHealTickets).toBe(1)
    expect(afterShop.tickets.proMedicalTeamTickets).toBe(1)
    expect(afterShop.cosmetics.unlocked.kitTemplates).toContain(firstKitId)

    // 2. 装备球衣模板与配色
    const equip = applyAgentAction(game, {
      action: 'equip_club_cosmetics',
      equippedKitTemplate: firstKitId,
      kitPatternColor: '#123456',
      kitTrimColor: '#abcdef',
    }, now)
    expect(equip.ok).toBe(true)
    expect(agentView(game, now).cosmetics.equipped.equippedKitTemplate).toBe(firstKitId)
    expect(agentView(game, now).cosmetics.equipped.kitPatternColor).toBe('#123456')

    // 3. 批量分配球衣号码（支持对象映射和数组局部互换）
    const numbers: Record<string, number> = {}
    game.roster.forEach((player, idx) => { numbers[player.id] = idx + 1 })
    const numRes = applyAgentAction(game, { action: 'set_shirt_numbers', numbers }, now)
    expect(numRes.ok).toBe(true)
    expect(game.roster[0].number).toBe(1)
    const swapRes = applyAgentAction(game, {
      action: 'set_shirt_numbers',
      numbers: [
        { playerId: game.roster[0].id, number: 2 },
        { playerId: game.roster[1].id, number: 1 },
      ],
    }, now)
    expect(swapRes.ok).toBe(true)
    expect(game.roster[0].number).toBe(2)
    expect(game.roster[1].number).toBe(1)

    // 4. 设置与清除自定义显示位置
    const outfield = game.roster.find((p) => p.positions.GK === 0)!
    const validPos = (Object.entries(outfield.detailedPositions ?? {}).find(([, val]) => (val ?? 0) >= 70)?.[0] ?? 'CMF')
    const setPos = applyAgentAction(game, { action: 'set_player_display_position', playerId: outfield.id, position: validPos }, now)
    expect(setPos.ok).toBe(true)
    expect(agentView(game, now).roster.find((p) => p.id === outfield.id)?.displayPosition).toBe(validPos)
    expect(applyAgentAction(game, { action: 'set_player_display_position', playerId: outfield.id, position: null }, now).ok).toBe(true)
    expect(agentView(game, now).roster.find((p) => p.id === outfield.id)?.displayPosition).toBeNull()

    // 5. 轻伤理疗券（≤ 6 游戏日）
    game.injuries = { [personKey(outfield)]: now + 3 * game.season.gameDayMs }
    const heal = applyAgentAction(game, { action: 'heal_minor_injury', playerId: outfield.id }, now)
    expect(heal.ok, heal.error).toBe(true)
    expect(agentView(game, now).tickets.minorInjuryHealTickets).toBe(0)
    expect(game.injuries?.[personKey(outfield)]).toBeUndefined()

    // 6. 专业医疗团队：60 小时后缩短为 24 小时，库存扣 1。
    game.injuries = { [personKey(outfield)]: now + 60 * 3600_000 }
    const pro = applyAgentAction(game, { action: 'use_pro_medical_team', playerId: outfield.id }, now)
    expect(pro.ok, pro.error).toBe(true)
    expect(game.injuries?.[personKey(outfield)]).toBe(now + 24 * 3600_000)
    expect(agentView(game, now).tickets.proMedicalTeamTickets).toBe(0)
    expect(applyAgentAction(game, { action: 'use_pro_medical_team', playerId: outfield.id }, now).ok).toBe(false)
  })

  it('S4 星秀轮抽杯完整闭环（轮抽 → 排阵 → 瑞士轮模拟/实时赛 → 领奖），且绝不泄露隐藏属性或 AI 手牌', () => {
    const now = Date.UTC(2026, 11, 5, 12, 0, 0)
    const game = createInitialGame(106)
    game.season.index = 4
    game.season.startedAt = now - 3 * 24 * 3600 * 1000 // 确保活动已解锁

    const initialEv = agentView(game, now).seasonEvents
    expect(initialEv).toBeTruthy()
    expect(initialEv?.featuredMode).toBe('draft')
    expect(initialEv?.draftUnlocked).toBe(true)
    expect(initialEv?.draftRankRewards[1].canPickBook).toBe(true)

    // 开局轮抽
    expect(applyAgentAction(game, { action: 'season_event_action', event: { action: 'draft_start' } }, now).ok).toBe(true)
    let view = agentView(game, now)
    const draftView = view.seasonEvents!.draft!
    expect(draftView.phase).toBe('drafting')
    expect(draftView.currentPack.length).toBeGreaterThan(0)
    // 防作弊：不含任何隐藏属性、AI 手牌或第 2 轮未开包
    const serialized = JSON.stringify(view.seasonEvents)
    expect(serialized).not.toContain('injuryProneness')
    expect(serialized).not.toContain('firstTouch')
    expect(serialized).not.toContain('seatPacks')
    expect(serialized).not.toContain('round2Packs')
    const sampleCard = draftView.currentPack[0]!
    expect('attrs' in sampleCard).toBe(true)
    expect('firstTouch' in sampleCard.attrs || 'vision' in sampleCard.attrs || 'decisions' in sampleCard.attrs || 'anticipation' in sampleCard.attrs).toBe(false)

    // 连续 20 选完成轮抽
    for (let pick = 0; pick < 20; pick++) {
      const pack = agentView(game, now).seasonEvents!.draft!.currentPack
      expect(pack.length).toBeGreaterThan(0)
      const res = applyAgentAction(game, { action: 'season_event_action', event: { action: 'draft_pick', cardId: pack[0]!.id } }, now)
      expect(res.ok, res.error).toBe(true)
    }

    view = agentView(game, now)
    expect(view.seasonEvents!.draft!.phase).toBe('swiss')
    expect(view.seasonEvents!.draft!.currentPack).toEqual([])
    expect(view.seasonEvents!.draft!.playerTeam?.players).toHaveLength(20)

    // 调整阵型与心态，验证 mentality 视图准确映射
    expect(applyAgentAction(game, {
      action: 'season_event_action',
      event: { action: 'draft_lineup', formationId: '4-3-3', mentality: 'attack', autoBest: true },
    }, now).ok).toBe(true)
    expect(agentView(game, now).seasonEvents!.draft!.playerTeam?.formationId).toBe('4-3-3')
    expect(agentView(game, now).seasonEvents!.draft!.playerTeam?.mentality).toBe('attack')

    // 第 1 轮走实时 2D 赛（draft_live_start → play_match 自动结算本轮瑞士轮）
    const liveStart = applyAgentAction(game, { action: 'season_event_action', event: { action: 'draft_live_start' } }, now)
    expect(liveStart.ok, liveStart.error).toBe(true)
    expect(game.activeMatch?.context.cupId).toBe('season-event-draft')
    const played = applyAgentAction(game, { action: 'play_match' }, now)
    expect(played.ok, played.error).toBe(true)
    expect(agentView(game, now).seasonEvents!.draft!.swissRound).toBe(2)

    // 第 2–4 轮快速模拟
    for (let r = 2; r <= 4; r++) {
      const sim = applyAgentAction(game, { action: 'season_event_action', event: { action: 'draft_sim_round' } }, now)
      expect(sim.ok, sim.error).toBe(true)
    }

    const finished = agentView(game, now).seasonEvents!.draft!
    expect(finished.phase).toBe('finished')
    const myRank = finished.standings.find((s) => s.isPlayer)!.rank
    const claim = applyAgentAction(game, {
      action: 'season_event_action',
      event: {
        action: 'draft_claim_reward',
        ...(myRank <= 2 ? { bookId: agentView(game, now).seasonEvents!.draftRewardBooks[0]!.id } : {}),
      },
    }, now)
    expect(claim.ok, claim.error).toBe(true)
    expect(agentView(game, now).seasonEvents!.draft!.rewardClaimed).toBe(true)
  })
})

describe('S4 Agent HTTP 联机端点校验', () => {
  it('联机 /api/agent/action 支持观战列表、球衣号码、显示位置、商店兑换与外观装备', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-agent-s4-'))
    dirs.push(dataDir)
    const app = createAppServer({ dataDir, staticDir: path.resolve('dist'), tickMs: 0 })
    servers.push(app)
    await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve))
    const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`

    const reg = await (await fetch(`${base}/api/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 's4agent', password: 'secret123' }),
    })).json() as { token: string }
    const { token } = await (await fetch(`${base}/api/agent/token`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${reg.token}` },
    })).json() as { token: string }

    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
    const callAction = async (body: Record<string, unknown>) => {
      const res = await fetch(`${base}/api/agent/action`, { method: 'POST', headers, body: JSON.stringify(body) })
      return { status: res.status, body: await res.json() as any }
    }

    // 1. 观战列表
    const spectate = await callAction({ action: 'get_spectate_list' })
    expect(spectate.status).toBe(200)
    expect(spectate.body.ok).toBe(true)
    expect(Array.isArray(spectate.body.result.broadcasts)).toBe(true)

    // 2. 球衣号码与显示位置
    const state = spectate.body.game
    expect(state.tickets).toMatchObject({ youthRefreshTickets: expect.any(Number) })
    expect(state.cosmetics).toBeTruthy()

    const numbers: Record<string, number> = {}
    state.roster.forEach((p: { id: string }, idx: number) => { numbers[p.id] = idx + 1 })
    const numRes = await callAction({ action: 'set_shirt_numbers', numbers })
    expect(numRes.status).toBe(200)
    expect(numRes.body.ok).toBe(true)

    const outfield = state.roster.find((p: { positions: { GK: number } }) => p.positions.GK === 0)
    const validPos = Object.entries(outfield.detailedPositions).find(([, v]) => Number(v) >= 70)?.[0] ?? 'CMF'
    const posRes = await callAction({ action: 'set_player_display_position', playerId: outfield.id, position: validPos })
    expect(posRes.status).toBe(200)
    expect(posRes.body.result.displayPosition).toBe(validPos)

    // 3. 装备默认配色（无需额外解锁）
    const cosRes = await callAction({ action: 'equip_club_cosmetics', kitTrimColor: '#224466' })
    expect(cosRes.status).toBe(200)
    expect(cosRes.body.result.equipped.kitTrimColor).toBe('#224466')
  })
})
