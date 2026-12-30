import { describe, expect, it } from 'vitest'
import { createWorldGame } from '../src/game/world.ts'
import {
  applyDoubleClutchScoring,
  BRAWL_DECAL_ARC,
  BRAWL_DUPLICATE_BOOKS_SHOP_POINTS,
  BRAWL_GRADE_REWARDS,
  BRAWL_LIVE_CUP_ID,
  BRAWL_MATCH_DURATION,
  BRAWL_MODIFIERS,
  BRAWL_REWARD_BOOKS,
  BRAWL_SQUAD_SIZE,
  BRAWL_TITLE_CHAOS_LORD,
  buildBrawlMatchConfig,
  generateBrawlScheduleModifiers,
  gradeForBrawlScore,
  isMutationBrawlUnlocked,
  MUTATION_BRAWL_PERIODS,
  MUTATION_BRAWL_ROUNDS,
  sanitizeMutationBrawlState,
  type MutationModifierId,
} from '../src/game/events/mutation-brawl.ts'
import { isMatchPredictionUnlocked } from '../src/game/events/match-prediction.ts'
import {
  applySeasonEventAction,
  enabledSeasonEventModesForSeason,
  featuredEventForSeason,
  isSeasonEventModeEnabled,
} from '../src/game/events/season-events.ts'
import {
  isStandardMatchEnvironment,
  matchEnvironmentPhysics,
  STANDARD_MATCH_ENVIRONMENT,
} from '../src/game/match/environment.ts'
import { PesEngine } from '../src/game/pes/engine.ts'
import { teamInputFromLineup } from '../src/game/match/setup.ts'
import { restoreActiveEngine } from '../src/game/actions.ts'
import { finishActiveMatch } from '../src/game/season.ts'
import { addLegendBook, hasLegendBook } from '../src/game/legend-books.ts'
import { ensureShop, shopPointsOf } from '../src/game/shop.ts'
import { economyOf } from '../src/game/economy.ts'
import { agentView, applyAgentAction } from '../server/agent.ts'
import { game as uiGame, startOfflineGame, ui } from '../src/ui/state.ts'
import { renderSeasonEvents } from '../src/ui/screens/events.ts'
import type { GameState, MatchRecord } from '../src/game/types.ts'

function makeSeasonGame(seasonIndex: number, seed = 880101): GameState {
  const g = createWorldGame({ seed, clubName: '星火联', now: 1_780_000_000_000 })
  g.seasonIndex = seasonIndex
  g.season.index = seasonIndex
  if (g.world) g.world.seasonIndex = seasonIndex
  return g
}

describe('S8 赛季活动开关：关闭 S7 赛事预测，启用绿茵变异大乱斗', () => {
  it('S7 开放 match_prediction，S8 起关闭并切换为主打 mutation_brawl', () => {
    expect(isMatchPredictionUnlocked(6)).toBe(false)
    expect(isMatchPredictionUnlocked(7)).toBe(true)
    expect(isMatchPredictionUnlocked(8)).toBe(false)
    expect(isMatchPredictionUnlocked(9)).toBe(false)

    expect(isMutationBrawlUnlocked(7)).toBe(false)
    expect(isMutationBrawlUnlocked(8)).toBe(true)
    expect(isMutationBrawlUnlocked(9)).toBe(true)

    expect(featuredEventForSeason(7)).toBe('match_prediction')
    expect(featuredEventForSeason(8)).toBe('mutation_brawl')
    expect(enabledSeasonEventModesForSeason(8)).toContain('mutation_brawl')
    expect(enabledSeasonEventModesForSeason(8)).not.toContain('match_prediction')
    expect(isSeasonEventModeEnabled('match_prediction', 7)).toBe(true)
    expect(isSeasonEventModeEnabled('match_prediction', 8)).toBe(false)
    expect(isSeasonEventModeEnabled('mutation_brawl', 7)).toBe(false)
    expect(isSeasonEventModeEnabled('mutation_brawl', 8)).toBe(true)
  })

  it('S7 下调用大乱斗动作应被拒绝', () => {
    const g = makeSeasonGame(7)
    const r = applySeasonEventAction(g, { action: 'brawl_start_period' }, 1_780_000_000_000)
    expect(r.ok).toBe(false)
  })
})

describe('S8 绿茵变异大乱斗：10 大词条配置、排期正交性与引擎物理验证', () => {
  it('60 组随机种子：第 1–3 轮单词条互不重复，第 4 轮 physical × rules 正交且永不出现酷热+永动冲突', () => {
    for (let i = 0; i < 60; i++) {
      const sched = generateBrawlScheduleModifiers(810000 + i * 37)
      expect(Object.keys(sched).map(Number).sort()).toEqual([1, 2, 3, 4])
      expect(sched[1]).toHaveLength(1)
      expect(sched[2]).toHaveLength(1)
      expect(sched[3]).toHaveLength(1)
      expect(sched[4]).toHaveLength(2)

      const all = [...sched[1]!, ...sched[2]!, ...sched[3]!, ...sched[4]!]
      expect(new Set(all).size).toBe(5)

      const r4Groups = sched[4]!.map((m) => BRAWL_MODIFIERS[m].group).sort()
      expect(r4Groups).toEqual(['physical', 'rules'])

      const r4Set = new Set<MutationModifierId>(sched[4]!)
      expect(r4Set.has('furnace_heat') && r4Set.has('infinite_stamina')).toBe(false)
    }
  })

  it('物理与规则词条正确构造参数，且标准比赛环境不受任何影响', () => {
    expect(isStandardMatchEnvironment(STANDARD_MATCH_ENVIRONMENT)).toBe(true)
    const stdPhys = matchEnvironmentPhysics(STANDARD_MATCH_ENVIRONMENT)
    expect(stdPhys.windX).toBe(0)
    expect(stdPhys.windY).toBe(0)
    expect(stdPhys.windAccel).toBe(0)

    const typhoon = buildBrawlMatchConfig(['typhoon'], 101, BRAWL_MATCH_DURATION)
    expect(isStandardMatchEnvironment(typhoon.environment)).toBe(false)
    const typhoonPhys = matchEnvironmentPhysics(typhoon.environment)
    expect(Math.abs(typhoonPhys.windX)).toBe(32)
    expect(typhoonPhys.windAccel).toBeCloseTo(0.085, 4)

    const giant = buildBrawlMatchConfig(['giant_goal'], 102, BRAWL_MATCH_DURATION)
    expect(giant.pitchSpec.GOAL_HALF).toBeCloseTo(5.20, 2)
    expect(giant.pitchSpec.GOAL_H).toBeCloseTo(2.95, 2)
    expect(giant.brawlMeta.pitchDims?.goalHalf).toBeCloseTo(5.20, 2)

    const cage = buildBrawlMatchConfig(['cage_pitch'], 103, BRAWL_MATCH_DURATION)
    expect(cage.pitchSpec.L).toBe(80)
    expect(cage.pitchSpec.W).toBe(54)
    expect(cage.pitchSpec.K).toBeLessThan(1)

    const rulesCombo = buildBrawlMatchConfig(['no_offside', 'long_shot_night', 'infinite_stamina', 'double_clutch'], 104, BRAWL_MATCH_DURATION)
    expect(rulesCombo.pesRules.offside).toBe(false)
    expect(rulesCombo.pesRules.longShotBoost).toBe(true)
    expect(rulesCombo.pesRules.fatiguePerMeter).toBe(0)
    expect(rulesCombo.brawlMeta.doubleClutchAfterClock).toBe(Math.round((BRAWL_MATCH_DURATION * 80) / 90))
  })

  it('真实 PesEngine 验证：no_offside 零越位 & infinite_stamina 终场满体力', () => {
    const g = makeSeasonGame(8, 880202)
    for (const p of [...g.roster, ...g.aiTeams[0]!.players]) p.condition = 100
    const home = teamInputFromLineup(g.roster, g.lineup, { id: 'h', name: '主队', color: '#e11d48', accent: '#ffffff' })
    const away = teamInputFromLineup(g.aiTeams[0]!.players, g.aiTeams[0]!.lineup, { id: 'a', name: '客队', color: '#2563eb', accent: '#ffffff' })
    const cfg = buildBrawlMatchConfig(['no_offside', 'infinite_stamina'], 9901, BRAWL_MATCH_DURATION)

    const engine = new PesEngine({
      seed: 9901,
      home,
      away,
      knockout: false,
      durationSeconds: BRAWL_MATCH_DURATION,
      offside: cfg.pesRules.offside ?? true,
      noInjuries: true,
      environment: cfg.environment,
      pitchSpec: cfg.pitchSpec,
      pesRules: cfg.pesRules,
      brawlMeta: cfg.brawlMeta,
    })
    const finalState = engine.simulate()
    expect(finalState.finished).toBe(true)
    expect(finalState.log.filter((e) => e.type === 'offside')).toHaveLength(0)
    for (const team of finalState.teams) {
      for (const p of team.players.filter((x) => x.onPitch)) {
        expect(p.stamina / p.maxStamina).toBeGreaterThanOrEqual(0.99)
      }
    }
  })

  it('读秒双倍绝杀（double_clutch）：80 分钟后进球精确按 2 球结算', () => {
    const cutoff = Math.round((BRAWL_MATCH_DURATION * 80) / 90)
    const fakeRecord = {
      durationSeconds: BRAWL_MATCH_DURATION,
      score: { home: 2, away: 1 },
      goalDetails: [
        { playerId: 'p1', playerName: 'A', side: 'home', clock: 120, half: 1, origin: { x: 40, y: 0 }, distance: 12, xg: 0.25 },
        { playerId: 'p2', playerName: 'B', side: 'home', clock: cutoff + 10, half: 2, origin: { x: 42, y: 2 }, distance: 11, xg: 0.3 },
        { playerId: 'p3', playerName: 'C', side: 'away', clock: cutoff + 25, half: 2, origin: { x: -41, y: -1 }, distance: 13, xg: 0.22 },
      ],
    } as unknown as MatchRecord

    const res = applyDoubleClutchScoring(fakeRecord, ['double_clutch'])
    expect(res.doubleClutchGoals).toEqual({ home: 1, away: 1 })
    expect(res.score).toEqual({ home: 3, away: 2 })
    expect(fakeRecord.score).toEqual({ home: 3, away: 2 })
  })
})

describe('S8 绿茵变异大乱斗：完整 4 轮期次、2D 实时观赛、零污染与奖励账本', () => {
  it('完整跑通 4 轮闯关（选队→调阵→模拟→奇兵 3 选 1→双词条压轴）、防剧透脱敏与主队零污染', () => {
    const g = makeSeasonGame(8, 880303)
    const now = 1_780_000_000_000
    const rosterBefore = g.roster.map((p) => ({ id: p.id, cond: p.condition, inj: p.injuryUntil, ca: p.attrs.shooting }))
    const balanceBefore = economyOf(g).balance
    const pointsBefore = shopPointsOf(g)

    // 1. 开启第 1 期
    const startRes = applySeasonEventAction(g, { action: 'brawl_start_period' }, now)
    expect(startRes.ok).toBe(true)
    const brawl = g.seasonEvents!.mutationBrawl!
    expect(brawl.periodsStarted).toBe(1)
    expect(brawl.activePeriod?.phase).toBe('pick_archetype')
    expect(brawl.activePeriod?.archetypeChoices).toHaveLength(3)

    // 防剧透脱敏：第 1 轮期间只能看到第 1 轮词条，隐藏第 2–4 轮
    const sanitizedR1 = sanitizeMutationBrawlState(brawl)
    expect(sanitizedR1.activePeriod!.scheduleModifiers[1]).toHaveLength(1)
    expect(sanitizedR1.activePeriod!.scheduleModifiers[2]).toBeUndefined()
    expect(sanitizedR1.activePeriod!.scheduleModifiers[4]).toBeUndefined()

    // 2. 选流派队
    const archId = brawl.activePeriod!.archetypeChoices[0]!.id
    const chooseRes = applySeasonEventAction(g, { action: 'brawl_choose_archetype', archetypeId: archId }, now + 1000)
    expect(chooseRes.ok).toBe(true)
    expect(brawl.activePeriod!.phase).toBe('prep')
    expect(brawl.activePeriod!.squad).toHaveLength(BRAWL_SQUAD_SIZE)
    expect(brawl.activePeriod!.lineup!.starters).toHaveLength(11)
    expect(brawl.activePeriod!.lineup!.bench).toHaveLength(7)

    // 3. 测试一键推荐布阵 + 手动互换首发与替补
    const autoRes = applySeasonEventAction(g, { action: 'brawl_set_lineup', autoRecommend: true }, now + 2000)
    expect(autoRes.ok).toBe(true)
    const stId = brawl.activePeriod!.lineup!.starters[10]!.playerId
    const bnId = brawl.activePeriod!.lineup!.bench[0]!
    const swapRes = applySeasonEventAction(g, { action: 'brawl_set_lineup', swapPlayerIds: [stId, bnId] }, now + 3000)
    expect(swapRes.ok).toBe(true)
    expect(brawl.activePeriod!.lineup!.starters.some((s) => s.playerId === bnId)).toBe(true)

    // 4. 逐轮推进第 1–4 轮（第 1–3 轮赛后先揭晓下轮词条 + 选奇兵）
    for (let round = 1; round <= MUTATION_BRAWL_ROUNDS; round++) {
      expect(brawl.activePeriod!.round).toBe(round)
      const simRes = applySeasonEventAction(g, { action: 'brawl_sim_round' }, now + round * 10_000)
      expect(simRes.ok).toBe(true)
      expect(brawl.activePeriod!.roundHistory).toHaveLength(round)
      const last = brawl.activePeriod!.roundHistory[round - 1]!
      expect(last.modifiers).toHaveLength(round === 4 ? 2 : 1)
      expect(last.record).toBeDefined()

      if (round < MUTATION_BRAWL_ROUNDS) {
        expect(brawl.activePeriod!.phase).toBe('pick_ringer')
        expect(brawl.activePeriod!.round).toBe(round + 1)
        const choices = brawl.activePeriod!.ringerChoices!
        expect(choices).toHaveLength(3)
        // 至少有 1 名奇兵与下轮已揭示词条存在协同
        const nextMods = brawl.activePeriod!.scheduleModifiers[round + 1]!
        expect(choices.some((c) => c.synergyModifiers.some((m) => nextMods.includes(m)))).toBe(true)

        // 脱敏视图现在应揭示到 round + 1，但仍隐藏更后面的轮次
        const sanitizedMid = sanitizeMutationBrawlState(brawl)
        expect(sanitizedMid.activePeriod!.scheduleModifiers[round + 1]).toBeDefined()
        if (round + 2 <= MUTATION_BRAWL_ROUNDS) {
          expect(sanitizedMid.activePeriod!.scheduleModifiers[round + 2]).toBeUndefined()
        }

        const pickRes = applySeasonEventAction(
          g,
          { action: 'brawl_pick_ringer', templateId: choices[0]!.templateId },
          now + round * 10_000 + 500,
        )
        expect(pickRes.ok).toBe(true)
        expect(brawl.activePeriod!.squad).toHaveLength(BRAWL_SQUAD_SIZE)
        expect(brawl.activePeriod!.phase).toBe('prep')
      }
    }

    // 5. 完赛检查：积分榜 8 队完整、结算补差奖励、主俱乐部零污染
    expect(brawl.activePeriod!.phase).toBe('finished')
    expect(brawl.activePeriod!.standings).toHaveLength(8)
    expect(brawl.periodSummaries).toHaveLength(1)
    expect(brawl.bestGrade).toBeDefined()
    const rewardDef = BRAWL_GRADE_REWARDS[brawl.bestGrade!]
    expect(economyOf(g).balance - balanceBefore).toBe(rewardDef.gold)
    expect(shopPointsOf(g) - pointsBefore).toBe(rewardDef.shopPoints)

    // 主俱乐部球员体能/伤病/属性零变化
    expect(g.roster.map((p) => ({ id: p.id, cond: p.condition, inj: p.injuryUntil, ca: p.attrs.shooting }))).toEqual(rosterBefore)
  })

  it('2D 实时观赛闭环：brawl_live_start → restoreActiveEngine → finishActiveMatch 自动结算乱斗轮次', () => {
    const g = makeSeasonGame(8, 880404)
    const now = 1_780_000_000_000
    expect(applySeasonEventAction(g, { action: 'brawl_start_period' }, now).ok).toBe(true)
    const archId = g.seasonEvents!.mutationBrawl!.activePeriod!.archetypeChoices[0]!.id
    expect(applySeasonEventAction(g, { action: 'brawl_choose_archetype', archetypeId: archId }, now + 100).ok).toBe(true)

    const liveRes = applySeasonEventAction(g, { action: 'brawl_live_start' }, now + 200)
    expect(liveRes.ok).toBe(true)
    expect(g.activeMatch).toBeDefined()
    expect(g.activeMatch!.context.cupId).toBe(BRAWL_LIVE_CUP_ID)
    expect(g.activeMatch!.context.knockout).toBe(false)
    expect(g.seasonEvents!.mutationBrawl!.activePeriod!.phase).toBe('live')

    const engine = restoreActiveEngine(g)
    expect(engine).not.toBeNull()
    expect(engine!.state.brawlMeta?.modifiers).toHaveLength(1)
    engine!.simulate()

    const rec = finishActiveMatch(g, engine!, now + 10_000)
    expect(rec).not.toBeNull()
    expect(g.activeMatch).toBeUndefined()
    expect(g.seasonEvents!.mutationBrawl!.activePeriod!.roundHistory).toHaveLength(1)
    expect(g.seasonEvents!.mutationBrawl!.activePeriod!.phase).toBe('pick_ringer')
    expect(g.seasonEvents!.mutationBrawl!.activePeriod!.round).toBe(2)
  })

  it('每季限开 3 期，彩书二选一与重复拥有折算 300 商店点正常生效', () => {
    const g = makeSeasonGame(8, 880505)
    const now = 1_780_000_000_000
    // 连续开满 3 期并放弃
    for (let i = 1; i <= MUTATION_BRAWL_PERIODS; i++) {
      expect(applySeasonEventAction(g, { action: 'brawl_start_period' }, now + i * 1000).ok).toBe(true)
      expect(applySeasonEventAction(g, { action: 'brawl_abandon_period' }, now + i * 1000 + 500).ok).toBe(true)
    }
    const fourth = applySeasonEventAction(g, { action: 'brawl_start_period' }, now + 9000)
    expect(fourth.ok).toBe(false)

    // 彩书未解锁时不能领
    const beforeUnlock = applySeasonEventAction(g, { action: 'brawl_claim_book', bookId: 'lg_super_long_shot' }, now + 10_000)
    expect(beforeUnlock.ok).toBe(false)

    // 评级函数检查（D/C/B/A/S）
    expect(gradeForBrawlScore(20, 7)).toBe('D')
    expect(gradeForBrawlScore(BRAWL_GRADE_REWARDS.C.minScore, 5)).toBe('C')
    expect(gradeForBrawlScore(BRAWL_GRADE_REWARDS.B.minScore, 4)).toBe('B')
    expect(gradeForBrawlScore(BRAWL_GRADE_REWARDS.A.minScore, 2)).toBe('A')
    expect(gradeForBrawlScore(BRAWL_GRADE_REWARDS.S.minScore, 1)).toBe('S')
    expect(gradeForBrawlScore(135, 1)).toBe('S')

    // 解锁后领取彩书二选一
    const brawl = g.seasonEvents!.mutationBrawl!
    brawl.bookUnlocked = true
    const claimRes = applySeasonEventAction(g, { action: 'brawl_claim_book', bookId: 'lg_bicycle' }, now + 11_000)
    expect(claimRes.ok).toBe(true)
    expect(hasLegendBook(g, 'lg_bicycle', 'rainbow')).toBe(true)
    expect(brawl.bookClaimed).toBe(true)

    // 重复拥有两本主题彩书时折算 +300 商店点
    const g2 = makeSeasonGame(8, 880606)
    ensureShop(g2)
    for (const id of BRAWL_REWARD_BOOKS) addLegendBook(g2, id, 'rainbow')
    expect(applySeasonEventAction(g2, { action: 'brawl_start_period' }, now).ok).toBe(true)
    g2.seasonEvents!.mutationBrawl!.bookUnlocked = true
    const ptsBefore = shopPointsOf(g2)
    const fallbackRes = applySeasonEventAction(g2, { action: 'brawl_claim_book' }, now + 100)
    expect(fallbackRes.ok).toBe(true)
    expect(shopPointsOf(g2) - ptsBefore).toBe(BRAWL_DUPLICATE_BOOKS_SHOP_POINTS)
    expect(g2.seasonEvents!.mutationBrawl!.shopFallbackClaimed).toBe(true)
    expect(BRAWL_DECAL_ARC).toBe('kd_brawl_arc')
    expect(BRAWL_TITLE_CHAOS_LORD).toBe('event_brawl_chaos_lord')
  })

  it('Agent API 与前端赛季活动界面在 S8 正确渲染绿茵变异大乱斗且隐藏未揭示词条', () => {
    const g = makeSeasonGame(8, 880707)
    const view0 = agentView(g)
    expect(view0.seasonEvents?.featuredMode).toBe('mutation_brawl')
    expect(view0.seasonEvents?.mutationBrawl?.unlocked).toBe(true)
    expect(view0.seasonEvents?.mutationBrawl?.periodsLimit).toBe(MUTATION_BRAWL_PERIODS)

    const act = applyAgentAction(g, { action: 'season_event_action', event: { action: 'brawl_start_period' } })
    expect(act.ok).toBe(true)
    const view1 = agentView(g)
    const active = view1.seasonEvents?.mutationBrawl?.state?.activePeriod
    expect(active?.phase).toBe('pick_archetype')
    expect(active?.revealedModifiers[1]).toHaveLength(1)
    expect(active?.revealedModifiers[2]).toBeUndefined()

    // 前端界面渲染
    startOfflineGame({ clubName: '星火联', seed: 880808, now: 1_780_000_000_000 })
    uiGame.seasonIndex = 8
    uiGame.season.index = 8
    if (uiGame.world) uiGame.world.seasonIndex = 8
    ui.screen = 'events'
    ui.eventTab = 'mutation_brawl'
    const html = renderSeasonEvents()
    expect(html).toContain('绿茵变异大乱斗')
    expect(html).toContain('brawl-start-period')
    expect(html).not.toContain('每日赛事预测')
  })
})
