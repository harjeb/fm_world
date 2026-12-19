import { describe, expect, it } from 'vitest'
import { agentView, applyAgentAction } from '../server/agent.ts'
import { createWorldGame } from '../src/game/world.ts'
import { buildLeagueEnvironmentPlan } from '../src/game/match/official-environment.ts'
import { economyOf } from '../src/game/economy.ts'
import { chemistryKey } from '../src/game/chemistry.ts'
import { HOF_MIN_APPS, archiveDepartingLegend } from '../src/game/hall-of-fame.ts'
import { recordSeasonTransferSpend } from '../src/game/transfer-rules.ts'

describe('Agent API S6 新功能（专项馆、职责默契锁、名人堂、绿茵牌局、传奇超联、税费与气温视图）', () => {
  it('agentView 完整暴露 S6 状态，且绿茵牌局不泄露对手未亮出手牌', () => {
    const start = Date.UTC(2026, 11, 18, 14)
    const now = start - 3 * 3600_000
    const game = createWorldGame(6601, 'north', 'S6代理测试队', start)
    game.season.index = 6
    game.world!.seasonIndex = 6
    game.season.environmentPlan = buildLeagueEnvironmentPlan({
      worldSeed: 6601,
      seasonIndex: 6,
      divisionId: game.season.divisionId ?? 'd2-north',
    })!
    economyOf(game).balance = 50_000_000
    recordSeasonTransferSpend(game, 2_500_000)

    const view = agentView(game, now)

    // 1. S6 五大新职责在 state.roles 中完整暴露
    expect(view.roles.W).toContain('w_cover_back')
    expect(view.roles.W).toContain('w_wingback')
    expect(view.roles.CM).toContain('cm_regista')
    expect(view.roles.CM).toContain('cm_mezzala')
    expect(view.roles.ST).toContain('st_pressing')

    // 2. 气温与档位在环境排期中暴露
    const round1 = view.season.environmentPlan?.rounds[0]
    expect(typeof round1?.temperature).toBe('number')
    expect(round1?.temperatureBand).toBeTruthy()
    expect(view.season.awardRace).toBeNull()
    expect(view.season.honours).toBeNull()

    // 3. S6 专项训练综合体 + 买方转会税费摘要
    expect(view.economy.positionComplex.unlocked).toBe(true)
    expect(view.economy.positionComplex.wings.map((w) => w.id)).toEqual(['st', 'cb', 'cm', 'w', 'gk'])
    expect(view.economy.transferTax.seasonNetSpend).toBe(2_500_000)
    expect(view.economy.transferTax.surtaxRate).toBe(0.18)
    expect(view.economy.transferTax.remainingAllowance).toBe(view.economy.transferTax.seasonAllowance - 2_500_000)

    // 4. 升级专项馆（施工中拒绝同时建第二座）
    const up1 = applyAgentAction(game, { action: 'upgrade_position_complex', wing: 'st' }, now)
    expect(up1.ok, up1.error).toBe(true)
    expect(agentView(game, now).economy.positionComplex.activeJob?.wing).toBe('st')
    const up2 = applyAgentAction(game, { action: 'upgrade_position_complex', wing: 'gk' }, now)
    expect(up2.ok).toBe(false)

    // 5. 职责默契手动锁定（最多 3 人，可覆盖与切换）
    const [p1, p2, p3, p4, p5] = game.roster
    game.chemistry = {
      [chemistryKey(p1.id, p2.id)]: { minutes: 9000, training: 50, lastAt: now },
    }
    const lockOk = applyAgentAction(game, { action: 'set_chemistry_locks', playerId: p1.id, partnerIds: [p2.id, p3.id, p4.id] }, now)
    expect(lockOk.ok, lockOk.error).toBe(true)
    expect(agentView(game, now).chemistry.locks[p1.id]).toEqual([p2.id, p3.id, p4.id])
    expect(agentView(game, now).chemistry.pairs.some((pair) => pair.value > 50)).toBe(true)
    // 超出 3 人被拒
    const lockTooMany = applyAgentAction(game, { action: 'set_chemistry_locks', playerId: p1.id, partnerId: p5.id, locked: true }, now)
    expect(lockTooMany.ok).toBe(false)
    // 解锁 1 人成功
    const unlockOne = applyAgentAction(game, { action: 'set_chemistry_locks', playerId: p1.id, partnerId: p4.id, locked: false }, now)
    expect(unlockOne.ok, unlockOne.error).toBe(true)
    expect(agentView(game, now).chemistry.locks[p1.id]).toEqual([p2.id, p3.id])

    // 6. 名人堂授勋与球衣退役/解封（退役号码拦截 set_shirt_numbers）
    const retiredNum = p1.number
    game.matchHistory = Array.from({ length: HOF_MIN_APPS + 5 }, (_, i) => ({
      id: `m-${i}`,
      seasonIndex: 5,
      createdAt: now - (i + 1) * 1000,
      isLeague: true,
      round: (i % 38) + 1,
      homeId: 'player',
      awayId: game.aiTeams[0].id,
      homeName: game.clubName,
      awayName: game.aiTeams[0].name,
      score: { home: 2, away: 0 },
      result: 'win' as const,
      playerStats: [{
        sourceId: p1.id,
        playerId: `home:${p1.id}`,
        name: p1.name,
        side: 'home' as const,
        position: 'ST' as const,
        number: retiredNum,
        minutes: 90,
        goals: 1,
        assists: 0,
        rating: 7.8,
      }],
    })) as unknown as typeof game.matchHistory
    const inducted = applyAgentAction(game, { action: 'hall_of_fame_action', hofAction: 'induct', playerId: p1.id, tribute: '俱乐部旗帜' }, now)
    expect(inducted.ok, inducted.error).toBe(true)
    expect(agentView(game, now).hallOfFame.entries.some((i) => i.playerId === p1.id)).toBe(true)
    // 仍在队效力时不可封存号码；退役离队后可封存，且 set_shirt_numbers 不得占用
    expect(applyAgentAction(game, { action: 'hall_of_fame_action', hofAction: 'retire_number', playerId: p1.id }, now).ok).toBe(false)
    archiveDepartingLegend(game, p1, 'retired', now)
    game.roster = game.roster.filter((p) => p.id !== p1.id)
    const retired = applyAgentAction(game, { action: 'hall_of_fame_action', hofAction: 'retire_number', playerId: p1.id, note: '永存传奇' }, now)
    expect(retired.ok, retired.error).toBe(true)
    expect(agentView(game, now).hallOfFame.retiredNumbers.some((r) => r.number === retiredNum)).toBe(true)
    const takeRetired = applyAgentAction(game, { action: 'set_shirt_numbers', numbers: { [p2.id]: retiredNum } }, now)
    expect(takeRetired.ok).toBe(false)
    const unretired = applyAgentAction(game, { action: 'hall_of_fame_action', hofAction: 'unretire_number', number: retiredNum }, now)
    expect(unretired.ok, unretired.error).toBe(true)

    // 7. S6 绿茵牌局：领取每日包、开包、开局、出牌且严格屏蔽对手未亮出手牌
    expect(agentView(game, now).seasonEvents?.featuredMode).toBe('pitch_cards')
    expect(agentView(game, now).seasonEvents?.pitchCards.rankedUnlocked).toBe(true)
    const claimDaily = applyAgentAction(game, { action: 'season_event_action', event: { action: 'pitch_cards_claim_daily_packs' } }, now)
    expect(claimDaily.ok, claimDaily.error).toBe(true)
    const openPack = applyAgentAction(game, { action: 'season_event_action', event: { action: 'pitch_cards_open_pack', count: 1 } }, now)
    expect(openPack.ok, openPack.error).toBe(true)
    const startPc = applyAgentAction(game, { action: 'season_event_action', event: { action: 'pitch_cards_start', mode: 'ranked' } }, now)
    expect(startPc.ok, startPc.error).toBe(true)
    const pcMatch = agentView(game, now).seasonEvents?.pitchCards.state?.activeMatch
    expect(pcMatch).toBeTruthy()
    expect(pcMatch!.player.hand.length).toBeGreaterThan(0)
    expect('hand' in pcMatch!.opponent).toBe(false)
    expect('deck' in pcMatch!.opponent).toBe(false)
    expect(pcMatch!.opponent.handCount).toBeGreaterThan(0)
    const endTurn = applyAgentAction(game, {
      action: 'season_event_action',
      event: {
        action: 'pitch_cards_move',
        move: { type: 'end_turn', matchId: pcMatch!.matchId, round: pcMatch!.round, pendingCount: 0 },
      },
    }, now)
    expect(endTurn.ok, endTurn.error).toBe(true)

    // 8. S6 传奇超级联赛（pve.tours 摘要）
    expect(agentView(game, now).pve.tours.season).toBe(6)
    expect(agentView(game, now).pve.tours.clubs).toHaveLength(11)
  })
})
