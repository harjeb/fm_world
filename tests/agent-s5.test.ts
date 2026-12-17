import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { agentView, applyAgentAction } from '../server/agent.ts'
import { createAppServer, type AppServer } from '../server/app.ts'
import { AccountStore } from '../server/account-store.ts'
import { readStoredWorld, writeStoredWorld } from './account-storage-helpers.ts'
import { createWorldGame } from '../src/game/world.ts'
import { buildLeagueEnvironmentPlan } from '../src/game/match/official-environment.ts'
import { defaultSetPieceRoutines } from '../src/game/set-piece-routines.ts'
import { ensureSatisfaction } from '../src/game/satisfaction-game.ts'
import { openSatisfactionConcern } from '../src/game/satisfaction.ts'
import { createClassicCup } from '../src/game/events/classic-cup.ts'

const servers: AppServer[] = []
const dirs: string[] = []

afterEach(async () => {
  for (const app of servers.splice(0)) await app.shutdown()
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

describe('Agent API S5 新功能（定位球、风格烙印、满意度、经典杯、技能书方案、球场环境、单队详情）', () => {
  it('单机 Agent 支持定位球 v2/简化/点球/预设、风格烙印、满意度对话、技能书方案与批量配书、S5 环境预告', () => {
    const start = Date.UTC(2026, 10, 14, 14)
    const now = start - 3 * 3600_000
    const game = createWorldGame(5501, 'north', 'S5测试队', start)
    game.season.index = 5
    game.world!.seasonIndex = 5
    game.season.environmentPlan = buildLeagueEnvironmentPlan({ worldSeed: 5501, seasonIndex: 5, divisionId: game.season.divisionId ?? 'd2-north' })!

    const outfield = game.roster.find((p) => p.positions.GK === 0)!
    const gk = game.roster.find((p) => p.positions.GK > 0)!
    const outfield2 = game.roster.find((p) => p.positions.GK === 0 && p.id !== outfield.id)!

    // 1. agentView 完整暴露 S5 目录与环境排期
    const view = agentView(game, now)
    expect(view.styleImprints.open).toBe(true)
    expect(view.styleImprints.groups).toHaveLength(7)
    expect(view.setPieceCatalog.version).toBe(2)
    expect(view.setPieceCatalog.kinds.map((k) => k.id)).toEqual(['corner', 'wide_fk', 'deep_fk', 'shooting_fk'])
    expect(view.season.environmentPlan?.rounds).toHaveLength(38)
    expect(view.season.currentFixture?.environment).toBeTruthy()
    expect(view.seasonEvents?.classic.open).toBe(true)
    expect(view.seasonEvents?.classic.templates).toHaveLength(8)

    // 2. 风格烙印：选定合法路线成功、不合法位置被拒、切换清零 XP
    const rosterEntry = view.roster.find((p) => p.id === outfield.id)!
    expect(rosterEntry.eligibleStyleImprints?.length).toBeGreaterThan(0)
    const pickedImprint = rosterEntry.eligibleStyleImprints![0]
    const sel = applyAgentAction(game, { action: 'select_style_imprint', playerId: outfield.id, imprintId: pickedImprint }, now)
    expect(sel.ok, sel.error).toBe(true)
    expect(agentView(game, now).roster.find((p) => p.id === outfield.id)?.styleImprint).toMatchObject({
      id: pickedImprint,
      tier: 'learning',
      xp: 0,
    })
    // 外场球员不可选门将烙印
    expect(applyAgentAction(game, { action: 'select_style_imprint', playerId: outfield.id, imprintId: 'seal-angle' }, now).ok).toBe(false)

    // 3. 定位球：v2 方案、点球快捷配置、简化方案迁移、set_lineup / preset 携带、reset
    const customRoutines = defaultSetPieceRoutines()
    customRoutines.routines[0].sides.left.takerOrder = [outfield.id]
    customRoutines.routines[0].sides.left.delivery = 'inswing'
    customRoutines.routines[0].sides.left.target = 'near'
    customRoutines.penalties = { takerId: outfield.id, shootoutOrder: [outfield.id, outfield2.id] }
    const spRes = applyAgentAction(game, { action: 'set_set_pieces', setPieceRoutines: customRoutines }, now)
    expect(spRes.ok, spRes.error).toBe(true)
    expect(game.lineup.setPieceRoutines?.routines[0].sides.left.takerOrder).toEqual([outfield.id])
    expect(game.lineup.setPieceRoutines?.penalties).toEqual({ takerId: outfield.id, shootoutOrder: [outfield.id, outfield2.id] })

    // 快捷更新点球顺位
    const penRes = applyAgentAction(game, { action: 'set_set_pieces', penalties: { takerId: outfield2.id, shootoutOrder: [outfield2.id, outfield.id] } }, now)
    expect(penRes.ok, penRes.error).toBe(true)
    expect(game.lineup.setPieceRoutines?.penalties?.takerId).toBe(outfield2.id)

    // 简化 setPiecePlan 自动同步 v2
    const planRes = applyAgentAction(game, { action: 'set_set_pieces', setPiecePlan: { corners: { takerId: outfield2.id, delivery: 'far_post' } } }, now)
    expect(planRes.ok, planRes.error).toBe(true)
    expect(game.lineup.setPieceRoutines?.routines.find((r) => r.kind === 'corner' && r.phase === 'attack')?.sides.left.takerOrder).toEqual([outfield2.id])
    expect(game.lineup.setPieceRoutines?.routines.find((r) => r.kind === 'corner' && r.phase === 'attack')?.sides.left.target).toBe('far')

    // set_lineup 直接携带 setPieceRoutines
    const lineupWithSp = applyAgentAction(game, {
      action: 'set_lineup',
      lineup: {
        formationId: game.lineup.formationId,
        starters: game.lineup.starters,
        bench: game.lineup.bench,
        setPieceRoutines: customRoutines,
      },
    }, now)
    expect(lineupWithSp.ok, lineupWithSp.error).toBe(true)
    expect(game.lineup.setPieceRoutines?.routines[0].sides.left.takerOrder).toEqual([outfield.id])

    // 一键重置定位球
    expect(applyAgentAction(game, { action: 'set_set_pieces', reset: true }, now).ok).toBe(true)
    expect(game.lineup.setPieceRoutines?.routines[0].sides.left.takerOrder).toEqual([])

    // 4. 球员满意度查看与沟通对话
    ensureSatisfaction(game)
    const sat = game.satisfaction![outfield.id]!
    openSatisfactionConcern(sat, { kind: 'playing-time', rootCauseId: 'test-root', sourceEventId: 'test-src', respondByMatches: 3 })
    const satDetail = applyAgentAction(game, { action: 'get_player_satisfaction', playerId: outfield.id }, now)
    expect(satDetail.ok).toBe(true)
    const detailObj = satDetail.result as { state: { concerns: Array<{ id: string }> }; optionsByConcern: Record<string, Array<{ choice: string; enabled: boolean }>> }
    const concernId = detailObj.state.concerns[0].id
    expect(detailObj.optionsByConcern[concernId]?.length).toBeGreaterThan(0)
    expect(agentView(game, now).satisfactionSummary.playersWithConcerns.some((item) => item.playerId === outfield.id)).toBe(true)
    const dialogRes = applyAgentAction(game, {
      action: 'resolve_satisfaction_dialogue',
      playerId: outfield.id,
      choice: 'explain',
      concernId,
    }, now)
    expect(dialogRes.ok, dialogRes.error).toBe(true)

    // 5. 技能书方案与批量统一配书
    game.legendBooks = [
      { id: 'lg_drill_master', tier: 'rainbow' },
      { id: 'lg_physical_gift', tier: 'gold' },
    ]
    const savePreset = applyAgentAction(game, {
      action: 'save_training_book_preset',
      name: '全队默认',
      bookIds: ['lg_drill_master', 'lg_physical_gift'],
    }, now)
    expect(savePreset.ok, savePreset.error).toBe(true)
    const presetId = (savePreset.result as { preset: { id: number } }).preset.id
    expect(agentView(game, now).trainingBookPresets).toHaveLength(1)

    const applyOne = applyAgentAction(game, { action: 'apply_training_book_preset', playerId: outfield.id, presetId }, now)
    expect(applyOne.ok, applyOne.error).toBe(true)
    expect(game.trainingBooksByPlayer?.[outfield.id]).toEqual(['lg_drill_master:rainbow', 'lg_physical_gift:gold'])

    // 批量配置：GK 自动跳过外场专属书
    const batchApply = applyAgentAction(game, { action: 'set_batch_training_books', playerIds: [gk.id, outfield2.id], presetId }, now)
    expect(batchApply.ok, batchApply.error).toBe(true)
    expect(game.trainingBooksByPlayer?.[gk.id]).toEqual(['lg_drill_master:rainbow'])
    expect(game.trainingBooksByPlayer?.[outfield2.id]).toEqual(['lg_drill_master:rainbow', 'lg_physical_gift:gold'])

    // 批量清空
    expect(applyAgentAction(game, { action: 'set_batch_training_books', playerIds: [gk.id, outfield2.id], bookKeys: [] }, now).ok).toBe(true)
    expect(game.trainingBooksByPlayer?.[gk.id]).toEqual([])
    expect(applyAgentAction(game, { action: 'delete_training_book_preset', id: presetId }, now).ok).toBe(true)
    expect(agentView(game, now).trainingBookPresets).toHaveLength(0)

    // 6. 单机经典国家队杯报名与调阵 + 单队查询
    const cupNow = start + 60_000
    const cupInfo = applyAgentAction(game, { action: 'get_classic_cup' }, cupNow)
    expect(cupInfo.ok, cupInfo.error).toBe(true)
    const enrolled = applyAgentAction(game, { action: 'classic_cup_action', cupAction: 'enroll', templateId: 'bra' }, cupNow)
    expect(enrolled.ok, enrolled.error).toBe(true)
    const enrolledView = enrolled.result as { own: { entry: { templateId: string; lineage: number }; team: { lineup: any } } }
    expect(enrolledView.own.entry.templateId).toBe('bra')
    const cupLineupRes = applyAgentAction(game, {
      action: 'classic_cup_action',
      cupAction: 'lineup',
      lineup: enrolledView.own.team.lineup,
    }, cupNow)
    expect(cupLineupRes.ok, cupLineupRes.error).toBe(true)

    const aiClubId = game.aiTeams[0].id
    const clubRes = applyAgentAction(game, { action: 'get_world_club', clubId: aiClubId }, now)
    expect(clubRes.ok, clubRes.error).toBe(true)
    expect((clubRes.result as { players: unknown[] }).players.length).toBeGreaterThan(0)
  })

  it('联机 /api/agent/action 权威支持风格烙印、定位球、经典国家队杯、单队详情与满意度对话', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-agent-s5-online-'))
    dirs.push(dir)
    const start = Date.UTC(2026, 10, 14, 14)
    let clock = start + 60_000
    const app1 = createAppServer({ dataDir: dir, staticDir: path.resolve('dist'), tickMs: 0, now: () => clock })
    await new Promise<void>((resolve) => app1.server.listen(0, '127.0.0.1', resolve))
    const base1 = `http://127.0.0.1:${(app1.server.address() as AddressInfo).port}`

    const reg = await fetch(`${base1}/api/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 's5agent', password: 'secret123' }),
    })
    expect(reg.status).toBe(201)
    const { token, user } = await reg.json() as { token: string; user: { id: string } }
    const agentTokRes = await fetch(`${base1}/api/agent/token`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    })
    expect(agentTokRes.status).toBe(200)
    const { token: agentToken } = await agentTokRes.json() as { token: string }
    await app1.shutdown()

    // 把服务端世界设为 S5（确保经典杯、风格烙印、S5 环境均已开启），且开球在 3 小时后避免锁阵
    const rawWorld = readStoredWorld<any>(dir)
    rawWorld.world.seasonIndex = 5
    rawWorld.world.seasonStartedAt = start + 3 * 3600_000
    for (const div of rawWorld.world.divisions) {
      div.index = 5
      div.startedAt = start + 3 * 3600_000
      for (const fx of div.fixtures) fx.kickoffAt = (fx.kickoffAt ?? start) + 3 * 3600_000
    }
    rawWorld.classicCup = createClassicCup({ index: 5, startedAt: start }, rawWorld.seed)
    writeStoredWorld(dir, rawWorld)

    const store = new AccountStore(dir)
    const acct = store.accounts.find((a) => a.id === user.id)!
    acct.game.season.index = 5
    acct.game.season.startedAt = start + 3 * 3600_000
    for (const fx of acct.game.season.fixtures) fx.kickoffAt = (fx.kickoffAt ?? start) + 3 * 3600_000
    if (acct.game.world) acct.game.world.seasonIndex = 5
    store.save(acct)
    store.flushSync()
    store.close()

    const app2 = createAppServer({ dataDir: dir, staticDir: path.resolve('dist'), tickMs: 0, now: () => clock })
    servers.push(app2)
    await new Promise<void>((resolve) => app2.server.listen(0, '127.0.0.1', resolve))
    const base2 = `http://127.0.0.1:${(app2.server.address() as AddressInfo).port}`

    const callAgent = async (body: Record<string, unknown>) => {
      const res = await fetch(`${base2}/api/agent/action`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${agentToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      return { status: res.status, data: await res.json() as any }
    }

    const stateRes = await fetch(`${base2}/api/agent/state`, { headers: { Authorization: `Bearer ${agentToken}` } })
    expect(stateRes.status).toBe(200)
    const state = await stateRes.json() as { revision: number; game: any }
    const p1 = state.game.roster.find((p: any) => p.eligibleStyleImprints?.length > 0)
    expect(p1).toBeTruthy()

    // 1. 联机 select_style_imprint 权威写入
    const imp = await callAgent({ action: 'select_style_imprint', playerId: p1.id, imprintId: p1.eligibleStyleImprints[0] })
    expect(imp.status, JSON.stringify(imp.data)).toBe(200)
    expect(imp.data.result.styleImprint.id).toBe(p1.eligibleStyleImprints[0])

    // 2. 联机 set_set_pieces 写入
    const sp = await callAgent({ action: 'set_set_pieces', penalties: { takerId: p1.id, shootoutOrder: [p1.id] } })
    expect(sp.status, JSON.stringify(sp.data)).toBe(200)
    expect(sp.data.result.setPieceRoutines.penalties.takerId).toBe(p1.id)

    // 3. 联机 get_classic_cup & classic_cup_action (enroll + lineup)
    const cupBefore = await callAgent({ action: 'get_classic_cup' })
    expect(cupBefore.status, JSON.stringify(cupBefore.data)).toBe(200)
    expect(cupBefore.data.result.canEnroll).toBe(true)

    const enroll = await callAgent({ action: 'classic_cup_action', cupAction: 'enroll', templateId: 'esp' })
    expect(enroll.status, JSON.stringify(enroll.data)).toBe(200)
    expect(enroll.data.result.own.entry.templateId).toBe('esp')

    const cupLineup = await callAgent({
      action: 'classic_cup_action',
      cupAction: 'lineup',
      lineup: enroll.data.result.own.team.lineup,
    })
    expect(cupLineup.status, JSON.stringify(cupLineup.data)).toBe(200)
    expect(cupLineup.data.result.own.entry.lineage).toBe(2)

    // 4. 联机 get_world_club（只读，不涨 revision）
    const revBeforeRead = cupLineup.data.revision
    const otherClubId = state.game.teams[0].id
    const club = await callAgent({ action: 'get_world_club', clubId: otherClubId })
    expect(club.status, JSON.stringify(club.data)).toBe(200)
    expect(club.data.result.id).toBe(otherClubId)
    expect(club.data.result.players.length).toBeGreaterThan(0)
    expect(club.data.revision).toBe(revBeforeRead)

    // 5. 联机 get_player_satisfaction（只读，不涨 revision）
    const sat = await callAgent({ action: 'get_player_satisfaction', playerId: p1.id })
    expect(sat.status, JSON.stringify(sat.data)).toBe(200)
    expect(sat.data.result.state.playerId).toBe(p1.id)
    expect(sat.data.revision).toBe(revBeforeRead)
  })
})
