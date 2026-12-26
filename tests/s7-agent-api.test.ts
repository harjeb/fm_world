import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { agentView, applyAgentAction } from '../server/agent.ts'
import { createAppServer } from '../server/app.ts'
import { seedAIClubs } from '../src/game/ai-club.ts'
import { economyOf } from '../src/game/economy.ts'
import { registerDynamicRivalry } from '../src/game/rivalry.ts'
import { buildOwnerlessTeams, createOwnerlessWorld, createWorldGame } from '../src/game/world.ts'
import { ensureYouth } from '../src/game/youth.ts'

describe('S7 Agent API（单机内核 + 联机 HTTP /api/agent/*）', () => {
  it('单机 agentView 与 applyAgentAction 完整覆盖 S7 视图、动作及防隐藏泄露约束', () => {
    const now = Date.UTC(2026, 11, 26, 4, 0, 0)
    const game = createWorldGame(7101)
    game.season.index = 7
    game.season.round = 3
    if (game.world) {
      game.world.seasonIndex = 7
      for (const div of game.world.divisions) div.index = 7
    }
    economyOf(game).balance = 30_000_000
    ensureYouth(game, now)

    // 注入 1 条带主属性与隐藏属性增量的觉醒记录及 19 岁值得跟踪标记，验证绝不泄露精确 hidden 增量
    const prospect = game.roster[0]
    prospect.age = 18
    prospect.talentWatch = true
    prospect.talentGrants = [{
      id: 'tg-1',
      name: '锋线破茧',
      seasonIndex: 7,
      at: now - 1000,
      main: { shooting: 80 },
      hidden: { composure: 4 },
      hiddenImproved: true,
    }]

    // 注入宿敌与 AI 财团
    const rivalTeam = game.aiTeams[0]
    registerDynamicRivalry(game, {
      opponentId: rivalTeam.id,
      opponentName: rivalTeam.name,
      label: '榜首死敌',
      reason: 'title_race',
      seasonIndex: 7,
    })
    game.aiClubs![rivalTeam.id].tycoon = {
      startedSeason: 7,
      expiresSeason: 8,
      sponsorName: '测试财团',
      grantAmount: 35_000_000,
      round: 3,
    }

    const state = agentView(game, now)
    // 1. 球员视图含 S7 年龄身价加权、公开值得跟踪、公开觉醒记录（不泄露精确 hidden 对象）
    const pView = state.roster.find((p) => p.id === prospect.id)!
    expect(pView.ageValuation.active).toBe(true)
    expect(pView.ageValuation.stage).toBe('youth')
    expect(pView.ageValuation.multiplier).toBeLessThan(1)
    expect(pView.talentWatch).toBe(true)
    expect(pView.talentGrants?.[0]).toMatchObject({ id: 'tg-1', name: '锋线破茧', main: { shooting: 80 }, hiddenImproved: true })
    expect('hidden' in (pView.talentGrants?.[0] as Record<string, unknown>)).toBe(false)

    // 2. 教练组视图与签约/续约/解约闭环
    expect(state.staff.unlocked).toBe(true)
    expect(state.staff.market.length).toBeGreaterThan(0)
    const cand = state.staff.market[0]
    const hired = applyAgentAction(game, { action: 'club_staff_action', staffAction: 'hire', candidateId: cand.id }, now)
    expect(hired.ok, hired.error).toBe(true)
    const renewed = applyAgentAction(game, { action: 'club_staff_action', staffAction: 'renew', role: cand.role }, now)
    expect(renewed.ok, renewed.error).toBe(true)
    const dismissed = applyAgentAction(game, { action: 'club_staff_action', staffAction: 'dismiss', role: cand.role }, now)
    expect(dismissed.ok, dismissed.error).toBe(true)

    // 3. 赞助商悬赏视图与接取/婉拒
    expect(state.sponsorBounty.unlocked).toBe(true)
    expect(state.sponsorBounty.offers.length).toBeGreaterThan(0)
    const accepted = applyAgentAction(game, { action: 'sponsor_bounty_action', bountyAction: 'accept', offerId: state.sponsorBounty.offers[0].id }, now)
    expect(accepted.ok, accepted.error).toBe(true)
    expect(agentView(game, now).sponsorBounty.active?.id).toBe(state.sponsorBounty.offers[0].id)

    // 4. 全球青训大区视图与切换（每季首次免费，再次付费）
    expect(state.youth?.scouting?.regions?.length).toBe(6)
    expect(state.youth?.scouting?.switchCost).toBe(0)
    const sw1 = applyAgentAction(game, { action: 'set_youth_scout_region', region: 'south_america' }, now)
    expect(sw1.ok, sw1.error).toBe(true)
    expect(agentView(game, now).youth?.scouting?.region).toBe('south_america')
    expect(agentView(game, now).youth?.scouting?.switchCost).toBe(200_000)

    // 5. 宿敌与财团视图
    expect(state.rivalries.unlocked).toBe(true)
    expect(state.rivalries.list.some((r) => r.opponentId === rivalTeam.id)).toBe(true)
    expect(state.teams.find((t) => t.id === rivalTeam.id)?.tycoon?.sponsorName).toBe('测试财团')
    const clubRes = applyAgentAction(game, { action: 'get_world_club', clubId: rivalTeam.id }, now)
    expect(clubRes.ok).toBe(true)
    expect((clubRes.result as { tycoon?: { sponsorName: string }; derby?: { label: string } }).tycoon?.sponsorName).toBe('测试财团')
    expect((clubRes.result as { derby?: { label: string } }).derby?.label).toBe('榜首死敌')

    // 6. 每日赛事预测读取与提交
    const preds = applyAgentAction(game, { action: 'get_match_predictions' }, now)
    expect(preds.ok).toBe(true)
    const predRes = preds.result as { unlocked: boolean; slates: Array<{ slateId: string; lockAt: number; fixtures: Array<{ matchId: string }> }> }
    expect(predRes.unlocked).toBe(true)
    const openSlate = predRes.slates.find((s) => now < s.lockAt && s.fixtures.length > 0)
    if (openSlate) {
      const sub = applyAgentAction(game, {
        action: 'submit_match_prediction',
        slateId: openSlate.slateId,
        picks: [{ matchId: openSlate.fixtures[0].matchId, outcome: 'home', goalsBand: '2-3', stake: 0 }],
      }, now)
      expect(sub.ok, sub.error).toBe(true)
    }
  })

  it('联机 /api/agent/state 与 /api/agent/action 完整支持 S7 赛事预测、教练组、悬赏、青训大区与财团/德比', async () => {
    const seed = 9199
    const startedAt = Date.UTC(2026, 11, 1, 2)
    const now = startedAt + 60_000
    const dir = mkdtempSync(join(tmpdir(), 'fm-s7-agent-'))
    const { world, freeStars, reserveStars } = createOwnerlessWorld(seed, startedAt)
    world.seasonIndex = 7
    for (const div of world.divisions) div.index = 7
    const teams = buildOwnerlessTeams(world, seed)
    const aiClubs = seedAIClubs(world, seed)
    const tycoonClubId = world.clubs.find((c) => c.tier === 'champions')!.id
    aiClubs[tycoonClubId].tycoon = { startedSeason: 7, expiresSeason: 8, sponsorName: '星海财团', grantAmount: 65_000_000, round: 3 }
    writeFileSync(join(dir, 'world.json'), JSON.stringify({
      seed, startedAt, owners: {}, world, freeStars, reserveStars, teams, aiClubs,
      aiRound: 38, aiRolloverRecoveryVersion: 2,
    }))

    const app = createAppServer({ dataDir: dir, now: () => now, tickMs: 0 })
    try {
      await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve))
      const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`

      const reg = await fetch(`${base}/api/register`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username: 's7agent', password: randomUUID().slice(0, 16) }),
      })
      expect(reg.status).toBe(201)
      const { token } = await reg.json() as { token: string }

      // 获取永久 Agent 令牌并给俱乐部充足余额用于教练组与大区测试
      const agentTokRes = await fetch(`${base}/api/agent/token`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: '{}',
      })
      expect(agentTokRes.status).toBe(200)
      const { token: agentToken } = await agentTokRes.json() as { token: string }

      const agentGet = async () => {
        const r = await fetch(`${base}/api/agent/state`, { headers: { authorization: `Bearer ${agentToken}` } })
        expect(r.status).toBe(200)
        return r.json() as Promise<{ game: ReturnType<typeof agentView> }>
      }
      const agentAct = async (body: Record<string, unknown>) => {
        const r = await fetch(`${base}/api/agent/action`, {
          method: 'POST',
          headers: { authorization: `Bearer ${agentToken}`, 'content-type': 'application/json' },
          body: JSON.stringify(body),
        })
        return { status: r.status, data: await r.json() as Record<string, unknown> }
      }

      const init = await agentGet()
      expect(init.game.staff.unlocked).toBe(true)
      expect(init.game.sponsorBounty.unlocked).toBe(true)
      expect(init.game.rivalries.unlocked).toBe(true)
      expect(init.game.youth?.scouting?.regions?.length).toBe(6)
      expect(init.game.seasonEvents?.matchPrediction?.unlocked).toBe(true)

      // 1. 联机切换青训大区（首次免费）
      const regRes = await agentAct({ action: 'set_youth_scout_region', region: 'west_europe' })
      expect(regRes.status, JSON.stringify(regRes.data)).toBe(200)
      expect((regRes.data.game as ReturnType<typeof agentView>).youth?.scouting?.region).toBe('west_europe')

      // 2. 联机每日赛事预测读取与免费档提交
      const preds = await agentAct({ action: 'get_match_predictions' })
      expect(preds.status).toBe(200)
      const predResult = preds.data.result as {
        unlocked: boolean
        slates: Array<{ slateId: string; lockAt: number; fixtures: Array<{ matchId: string }> }>
        stats: { totalPicks: number; outcomeHits: number; threeOfThreeCount: number }
        leaderboard: { seasonIndex: number; entries: unknown[] }
      }
      expect(predResult.unlocked).toBe(true)
      expect(predResult.slates.length).toBeGreaterThan(0)
      expect(predResult.stats.totalPicks).toBe(0)
      expect(predResult.leaderboard.seasonIndex).toBe(7)
      expect(Array.isArray(predResult.leaderboard.entries)).toBe(true)
      const openSlate = predResult.slates.find((s) => now < s.lockAt && s.fixtures.length > 0)!
      expect(openSlate).toBeTruthy()
      const sub = await agentAct({
        action: 'submit_match_prediction',
        slateId: openSlate.slateId,
        picks: [{ matchId: openSlate.fixtures[0].matchId, outcome: 'home', goalsBand: '2-3', stake: 0 }],
      })
      expect(sub.status, JSON.stringify(sub.data)).toBe(200)

      // 3. 联机教练组签约（选 1★ 便宜候选）与解约（预算不足则验证违约金校验）、赞助商悬赏接取
      const cheapStaff = [...init.game.staff.market].sort((a, b) => a.totalUpfrontCost - b.totalUpfrontCost)[0]
      expect(cheapStaff).toBeTruthy()
      if (cheapStaff && init.game.economy.balance >= cheapStaff.totalUpfrontCost) {
        const hire = await agentAct({ action: 'club_staff_action', staffAction: 'hire', candidateId: cheapStaff.id })
        expect(hire.status, JSON.stringify(hire.data)).toBe(200)
        const afterHire = hire.data.game as ReturnType<typeof agentView>
        const hiredSlot = afterHire.staff.slots[cheapStaff.role]
        expect(hiredSlot?.id).toBe(cheapStaff.id)
        const dismiss = await agentAct({ action: 'club_staff_action', staffAction: 'dismiss', role: cheapStaff.role })
        if (afterHire.economy.balance >= (hiredSlot?.buyout ?? 0)) {
          expect(dismiss.status, JSON.stringify(dismiss.data)).toBe(200)
        } else {
          expect(dismiss.status).toBe(400)
          expect(String(dismiss.data.error)).toContain('违约金')
        }
      }
      if (init.game.sponsorBounty.offers.length > 0) {
        const acc = await agentAct({ action: 'sponsor_bounty_action', bountyAction: 'accept', offerId: init.game.sponsorBounty.offers[0].id })
        expect(acc.status, JSON.stringify(acc.data)).toBe(200)
        expect((acc.data.game as ReturnType<typeof agentView>).sponsorBounty.active?.id).toBe(init.game.sponsorBounty.offers[0].id)
      }

      // 4. 联机 get_world_club 返回财团状态
      const clubInfo = await agentAct({ action: 'get_world_club', clubId: tycoonClubId })
      expect(clubInfo.status).toBe(200)
      expect((clubInfo.data.result as { tycoon?: { sponsorName: string } }).tycoon?.sponsorName).toBe('星海财团')
    } finally {
      await app.close()
      rmSync(dir, { recursive: true, force: true })
    }
  }, 30_000)
})
