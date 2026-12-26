import { describe, expect, it, vi } from 'vitest'
import { BEIJING_OFFSET_MS, DAY_MS, HOUR_MS } from '../src/game/calendar.ts'
import { createWorldGame } from '../src/game/world.ts'
import { economyOf } from '../src/game/economy.ts'
import { achievementSummary, claimAchievement, ensureAchievements } from '../src/game/achievements.ts'
import { featuredEventForSeason } from '../src/game/events/season-events.ts'
import {
  PREDICTION_ACHIEVEMENT_FIRST_SWEEP,
  PREDICTION_ACHIEVEMENT_MASTER_SWEEP,
  PREDICTION_ACHIEVEMENT_PERFECT_SWEEP,
  PREDICTION_FREE_HIT_GOLD,
  PREDICTION_FREE_SWEEP_GOLD,
  PREDICTION_FREE_SWEEP_SHOP_POINTS,
  PREDICTION_GOALS_SWEEP_SHOP_POINTS,
  PREDICTION_MASTER_SWEEP_TARGET,
  PREDICTION_PERFECT_SWEEP_SHOP_POINTS,
  PREDICTION_TITLE_MASTER,
  PREDICTION_TITLE_PROPHET,
  beijingDateKey,
  beijingHourOf,
  buildPredictionLeaderboard,
  computePredictionOdds,
  ensurePlayerPredictions,
  goalsBandOf,
  isMatchPredictionUnlocked,
  outcomeOfScore,
  refreshWorldPredictionSlates,
  selectPredictionSlateFromWorld,
  settlePlayerPredictionTickets,
  settlePredictionSlateFromWorld,
  validateAndSubmitPredictionTicket,
  type DailyPredictionSlate,
} from '../src/game/events/match-prediction.ts'
import { renderMatchPredictionScreen } from '../src/ui/screens/match-prediction.ts'
import { setGame } from '../src/ui/state.ts'

function setupS7World(seed = 7001) {
  const game = createWorldGame(seed)
  game.season.index = 7
  game.season.tier = 'champions'
  if (game.world) game.world.seasonIndex = 7
  // 找一个同时包含北京时间 14:00 和 22:00 未开球轮次的自然日
  const world = game.world!
  const datesWith14 = new Set<string>()
  const datesWith22 = new Set<string>()
  for (const f of world.divisions[0].fixtures) {
    if (f.played || !Number.isFinite(f.kickoffAt)) continue
    const dk = beijingDateKey(f.kickoffAt!)
    const h = beijingHourOf(f.kickoffAt!)
    if (h === 14) datesWith14.add(dk)
    if (h === 22) datesWith22.add(dk)
  }
  const targetDate = [...datesWith14].find(d => datesWith22.has(d))!
  expect(targetDate).toBeTruthy()
  // 将 now 设为该日北京时间 10:30（两期均处于开盘未封盘状态）
  const [y, m, d] = targetDate.split('-').map(Number)
  const now = Date.UTC(y, m - 1, d, 10, 30, 0) - BEIJING_OFFSET_MS
  return { game, world, targetDate, now }
}

describe('S7 每日赛事预测（Match Prediction · 每日 2 期：14:00 & 22:00）', () => {
  it('S6 未开放，S7 起正式成为赛季主打活动', () => {
    expect(isMatchPredictionUnlocked(6)).toBe(false)
    expect(isMatchPredictionUnlocked(7)).toBe(true)
    expect(featuredEventForSeason(6)).toBe('pitch_cards')
    expect(featuredEventForSeason(7)).toBe('match_prediction')
  })

  it('每日生成白昼档（14:00）与夜场档（22:00）两期纯 AI vs AI 题单，严格过滤真人俱乐部且结果确定', () => {
    const { game, world, targetDate, now } = setupS7World(7002)
    const humanClubIds = new Set<string>(['player', world.clubs[0].id, world.clubs[1].id])

    const daySlate = selectPredictionSlateFromWorld({ world, teams: game.aiTeams, humanClubIds, dateKey: targetDate, slot: 'day', now })!
    const nightSlate = selectPredictionSlateFromWorld({ world, teams: game.aiTeams, humanClubIds, dateKey: targetDate, slot: 'night', now })!

    expect(daySlate).not.toBeNull()
    expect(nightSlate).not.toBeNull()
    expect(daySlate.slot).toBe('day')
    expect(nightSlate.slot).toBe('night')
    expect(daySlate.fixtures).toHaveLength(3)
    expect(nightSlate.fixtures).toHaveLength(3)

    // 每期覆盖三个级别，且全部为纯 AI vs AI、严格匹配 14:00 与 22:00 北京时间档期
    expect(daySlate.fixtures.map(f => f.tier)).toEqual(['champions', 'division1', 'division2'])
    expect(nightSlate.fixtures.map(f => f.tier)).toEqual(['champions', 'division1', 'division2'])
    for (const f of daySlate.fixtures) {
      expect(beijingHourOf(f.kickoffAt)).toBe(14)
      expect(humanClubIds.has(f.homeId)).toBe(false)
      expect(humanClubIds.has(f.awayId)).toBe(false)
      expect(f.lockAt).toBeLessThan(f.kickoffAt)
    }
    for (const f of nightSlate.fixtures) {
      expect(beijingHourOf(f.kickoffAt)).toBe(22)
      expect(humanClubIds.has(f.homeId)).toBe(false)
      expect(humanClubIds.has(f.awayId)).toBe(false)
    }

    // 确定性验证：同样输入生成完全相同的对阵与赔率
    const daySlate2 = selectPredictionSlateFromWorld({ world, teams: game.aiTeams, humanClubIds, dateKey: targetDate, slot: 'day', now })!
    expect(daySlate2.fixtures.map(f => f.matchId)).toEqual(daySlate.fixtures.map(f => f.matchId))
    expect(daySlate2.fixtures.map(f => f.odds)).toEqual(daySlate.fixtures.map(f => f.odds))

    // 赔率合理性与抽水检验（1/h + 1/d + 1/a > 1）
    const odds = computePredictionOdds(900, 900)
    expect(1 / odds.home + 1 / odds.draw + 1 / odds.away).toBeGreaterThan(1.03)
    expect(odds.home).toBeGreaterThanOrEqual(1.6)
    expect(odds.away).toBeLessThanOrEqual(4.2)
  })

  it.each(['division2', 'division1', 'champions'] as const)('%s: validates common stakes, arrears, refunds and lock time', tier => {
    const { game, world, targetDate, now } = setupS7World(7003)
    game.season.tier = tier
    const eco = economyOf(game)
    eco.balance = 500_000
    const slate = selectPredictionSlateFromWorld({ world, teams: game.aiTeams, humanClubIds: new Set(['player']), dateKey: targetDate, slot: 'day', now })!

    for (const stake of [5_000, 15_000, 20_000, 60_000]) {
      const result = validateAndSubmitPredictionTicket(game, slate, [
        { matchId: slate.fixtures[0].matchId, outcome: 'home', stake },
      ], now)
      expect(result.ok).toBe(false)
    }
    expect(eco.balance).toBe(500_000)

    // 1. 欠税俱乐部禁止使用金币档，但允许使用免费档
    eco.ffpTaxArrears = 10_000
    const blockedPaid = validateAndSubmitPredictionTicket(game, slate, [
      { matchId: slate.fixtures[0].matchId, outcome: 'home', stake: 50_000 },
    ], now)
    expect(blockedPaid.ok).toBe(false)
    const allowedFree = validateAndSubmitPredictionTicket(game, slate, [
      { matchId: slate.fixtures[0].matchId, outcome: 'home', goalsBand: '2-3', stake: 0 },
    ], now)
    expect(allowedFree.ok).toBe(true)
    expect(eco.balance).toBe(500_000)

    // 1b. 存在欠薪（wageArrears）时同样禁止金币档，允许免费档
    eco.ffpTaxArrears = 0
    eco.wageArrears = 5_000
    const blockedWage = validateAndSubmitPredictionTicket(game, slate, [
      { matchId: slate.fixtures[0].matchId, outcome: 'home', stake: 50_000 },
    ], now)
    expect(blockedWage.ok).toBe(false)
    eco.wageArrears = 0

    // 2. 清除欠税/欠薪后升级为金币档，再改回低档原子退还差额
    const upPaid = validateAndSubmitPredictionTicket(game, slate, [
      { matchId: slate.fixtures[0].matchId, outcome: 'home', stake: 150_000 },
      { matchId: slate.fixtures[1].matchId, outcome: 'draw', stake: 50_000 },
    ], now)
    expect(upPaid.ok).toBe(true)
    expect(eco.balance).toBe(300_000)

    const downPaid = validateAndSubmitPredictionTicket(game, slate, [
      { matchId: slate.fixtures[0].matchId, outcome: 'away', stake: 50_000 },
    ], now)
    expect(downPaid.ok).toBe(true)
    expect(eco.balance).toBe(450_000)

    // 3. 到达封盘时刻（开球前 30 分钟：13:30 / 21:30）后严格禁止提交或修改
    const afterLock = validateAndSubmitPredictionTicket(game, slate, [
      { matchId: slate.fixtures[0].matchId, outcome: 'home', stake: 0 },
    ], slate.lockAt)
    expect(afterLock.ok).toBe(false)
  })

  it('幂等结算：免费档 6/6 完美预言家发放点券与称号，累计 10 次三场全中解锁神机妙算', () => {
    const { game, world, targetDate, now } = setupS7World(7004)
    const eco = economyOf(game)
    eco.balance = 100_000
    const startPoints = game.shop?.points ?? 0
    const startRefreshTickets = game.youthRefreshTickets ?? 0
    const slate = selectPredictionSlateFromWorld({ world, teams: game.aiTeams, humanClubIds: new Set(['player']), dateKey: targetDate, slot: 'day', now })!

    // 提交 3 场免费档，预设与稍后赛果完全一致（6/6 完美预言家）
    const plannedScores: [number, number][] = [[2, 1], [1, 1], [0, 1]] // home 2-3, draw 2-3, away 0-1
    const picks = slate.fixtures.map((f, i) => ({
      matchId: f.matchId,
      outcome: outcomeOfScore(plannedScores[i][0], plannedScores[i][1]),
      goalsBand: goalsBandOf(plannedScores[i][0] + plannedScores[i][1]),
      stake: 0,
    }))
    const submitted = validateAndSubmitPredictionTicket(game, slate, picks, now)
    expect(submitted.ok).toBe(true)

    // 模拟 3 场联赛完赛并结算期次
    slate.fixtures.forEach((f, i) => {
      const match = world.divisions
        .flatMap(d => d.fixtures)
        .find(m => m.round === f.round && m.homeId === f.homeId && m.awayId === f.awayId)!
      match.played = true
      match.score = { home: plannedScores[i][0], away: plannedScores[i][1] }
    })
    expect(settlePredictionSlateFromWorld(slate, world, slate.kickoffAt + HOUR_MS)).toBe(true)
    expect(slate.settledAt).toBeTruthy()

    // 结算玩家预测单
    const settled = settlePlayerPredictionTickets(game, [slate], slate.kickoffAt + HOUR_MS)
    expect(settled).toHaveLength(1)
    const res = settled[0].settled!
    expect(res.outcomeHits).toBe(3)
    expect(res.goalsHits).toBe(3)
    expect(res.sweepHit).toBe(true)
    expect(res.goalsSweepHit).toBe(true)
    expect(res.perfectSweep).toBe(true)
    expect(res.payoutGold).toBe(PREDICTION_FREE_HIT_GOLD.champions * 3)
    expect(res.bonusGold).toBe(PREDICTION_FREE_SWEEP_GOLD.champions)
    expect(res.bonusShopPoints).toBe(
      5 * 3 + PREDICTION_FREE_SWEEP_SHOP_POINTS + PREDICTION_GOALS_SWEEP_SHOP_POINTS + PREDICTION_PERFECT_SWEEP_SHOP_POINTS,
    )
    expect(res.bonusYouthRefreshTickets).toBe(1)
    expect(game.youthRefreshTickets).toBe(startRefreshTickets + 1)
    expect(eco.balance).toBe(100_000 + res.payoutGold + res.bonusGold)
    expect(game.shop!.points).toBe(startPoints + res.bonusShopPoints)
    expect(game.cosmetics?.unlockedTitles).toContain(PREDICTION_TITLE_PROPHET)

    // 幂等校验：再次调用不会重复发奖
    const balanceAfter = eco.balance
    const pointsAfter = game.shop!.points
    const refreshAfter = game.youthRefreshTickets ?? 0
    expect(settlePlayerPredictionTickets(game, [slate], slate.kickoffAt + 2 * HOUR_MS)).toHaveLength(0)
    expect(eco.balance).toBe(balanceAfter)
    expect(game.shop!.points).toBe(pointsAfter)
    expect(game.youthRefreshTickets ?? 0).toBe(refreshAfter)

    // Both achievements unlock on a perfect ticket. Claim rewards separately.
    ensureAchievements(game, slate.kickoffAt + 2 * HOUR_MS)
    const achBefore = achievementSummary(game)
    const first = achBefore.items.find(i => i.id === PREDICTION_ACHIEVEMENT_FIRST_SWEEP)!
    const perfect = achBefore.items.find(i => i.id === PREDICTION_ACHIEVEMENT_PERFECT_SWEEP)!
    expect(first.unlocked).toBe(true)
    expect(first.claimable).toBe(true)
    expect(perfect.unlocked).toBe(true)
    expect(perfect.claimable).toBe(true)
    expect(perfect.reward.youthEliteGuidanceTickets).toBe(1)
    const guidanceBefore = game.youthEliteGuidanceTickets ?? 0
    const pointsBeforeAchievementClaims = game.shop!.points
    const firstClaim = claimAchievement(game, PREDICTION_ACHIEVEMENT_FIRST_SWEEP, slate.kickoffAt + 2 * HOUR_MS)
    expect(firstClaim.ok).toBe(true)
    if (firstClaim.ok) expect(firstClaim.shopPoints).toBe(30)
    const perfectClaim = claimAchievement(game, PREDICTION_ACHIEVEMENT_PERFECT_SWEEP, slate.kickoffAt + 2 * HOUR_MS)
    expect(perfectClaim.ok).toBe(true)
    expect(game.cosmetics?.unlockedTitles).toContain(PREDICTION_TITLE_PROPHET)
    expect(game.youthEliteGuidanceTickets).toBe(guidanceBefore + 1)
    expect(game.shop!.points).toBe(pointsBeforeAchievementClaims + 30)

    // 累计达到 10 次三场全中后解锁「神机妙算」称号
    const st = ensurePlayerPredictions(game)
    st.stats.threeOfThreeCount = PREDICTION_MASTER_SWEEP_TARGET - 1
    const slate2: DailyPredictionSlate = structuredClone(slate)
    slate2.slateId = `${targetDate}:night`
    slate2.slot = 'night'
    slate2.settledAt = undefined
    slate2.fixtures.forEach(f => { delete f.settled })
    expect(validateAndSubmitPredictionTicket(game, slate2, picks, now).ok).toBe(true)
    slate2.fixtures.forEach((f, i) => {
      f.settled = {
        homeGoals: plannedScores[i][0],
        awayGoals: plannedScores[i][1],
        outcome: outcomeOfScore(plannedScores[i][0], plannedScores[i][1]),
        goalsBand: goalsBandOf(plannedScores[i][0] + plannedScores[i][1]),
      }
    })
    slate2.settledAt = now + DAY_MS
    settlePlayerPredictionTickets(game, [slate2], now + DAY_MS)
    expect(game.cosmetics?.unlockedTitles).toContain(PREDICTION_TITLE_MASTER)
    ensureAchievements(game, now + DAY_MS)
    const master = achievementSummary(game).items.find(i => i.id === PREDICTION_ACHIEVEMENT_MASTER_SWEEP)!
    expect(master.unlocked).toBe(true)
    expect(master.claimable).toBe(true)
    expect(claimAchievement(game, PREDICTION_ACHIEVEMENT_MASTER_SWEEP, now + DAY_MS).ok).toBe(true)
  })

  it('首次三场全中单独解锁「预言新星」，未完美 6/6 时不触发「绿茵预言家」', () => {
    const { game, world, targetDate, now } = setupS7World(7006)
    const slate = selectPredictionSlateFromWorld({ world, teams: game.aiTeams, humanClubIds: new Set(['player']), dateKey: targetDate, slot: 'day', now })!
    const plannedScores: [number, number][] = [[2, 1], [1, 1], [0, 1]]
    const picks = slate.fixtures.map((f, i) => ({
      matchId: f.matchId,
      outcome: outcomeOfScore(plannedScores[i][0], plannedScores[i][1]),
      goalsBand: '4+' as const, // Deliberately wrong goals band: outcome sweep only.
      stake: 0,
    }))
    expect(validateAndSubmitPredictionTicket(game, slate, picks, now).ok).toBe(true)
    slate.fixtures.forEach((f, i) => {
      const match = world.divisions
        .flatMap(d => d.fixtures)
        .find(m => m.round === f.round && m.homeId === f.homeId && m.awayId === f.awayId)!
      match.played = true
      match.score = { home: plannedScores[i][0], away: plannedScores[i][1] }
    })
    settlePredictionSlateFromWorld(slate, world, slate.kickoffAt + HOUR_MS)
    settlePlayerPredictionTickets(game, [slate], slate.kickoffAt + HOUR_MS)
    ensureAchievements(game, slate.kickoffAt + HOUR_MS)
    const items = new Map(achievementSummary(game).items.map(i => [i.id, i]))
    expect(items.get(PREDICTION_ACHIEVEMENT_FIRST_SWEEP)?.unlocked).toBe(true)
    expect(items.get(PREDICTION_ACHIEVEMENT_FIRST_SWEEP)?.target).toBe(1)
    expect(items.get(PREDICTION_ACHIEVEMENT_PERFECT_SWEEP)?.unlocked).toBe(false)
    expect(items.get(PREDICTION_ACHIEVEMENT_MASTER_SWEEP)?.unlocked).toBe(false)
  })

  it('题单包含确定性球探简报，已公布赛事结算回填复盘记录并可从卡片直达复盘', () => {
    const { game, world, targetDate, now } = setupS7World(7007)
    const slate = selectPredictionSlateFromWorld({ world, teams: game.aiTeams, humanClubIds: new Set(['player']), dateKey: targetDate, slot: 'day', now })!
    const again = selectPredictionSlateFromWorld({ world, teams: game.aiTeams, humanClubIds: new Set(['player']), dateKey: targetDate, slot: 'day', now })!
    expect(slate.fixtures.every(f => typeof f.briefing === 'string' && f.briefing.length > 0)).toBe(true)
    expect(again.fixtures.map(f => f.briefing)).toEqual(slate.fixtures.map(f => f.briefing))

    const replayIds = slate.fixtures.map((_, i) => `q-replay-prediction-${i}`)
    slate.fixtures.forEach((f, i) => {
      const match = world.divisions
        .flatMap(d => d.fixtures)
        .find(m => m.round === f.round && m.homeId === f.homeId && m.awayId === f.awayId)!
      match.played = true
      match.score = { home: 1, away: 0 }
      match.matchId = replayIds[i]
      match.scorers = [{ name: '测试射手', goals: 1, playerId: 'scorer' }]
    })
    expect(settlePredictionSlateFromWorld(slate, world, slate.kickoffAt + HOUR_MS)).toBe(true)
    expect(slate.fixtures.map(f => f.replayRecordId)).toEqual(replayIds)
    ;(game as typeof game & { offlinePredictionSlates?: DailyPredictionSlate[] }).offlinePredictionSlates = [slate]
    game.season.tier = 'division2'
    const dateSpy = vi.spyOn(Date, 'now').mockReturnValue(now)
    try {
      setGame(game)
      const html = renderMatchPredictionScreen()
      expect(html).toContain('data-stake="0"')
      expect(html).toContain('data-stake="50000"')
      expect(html).toContain('data-stake="150000"')
      expect(html).toContain('球探简报')
      expect(html).toContain('查看赛后复盘')
      expect(html).toContain('测试射手 × 1')
      expect(html).not.toContain('data-action="open-review"')
    } finally {
      dateSpy.mockRestore()
    }
  })

  it('全服神预测榜排序与 S7 活动页 UI 渲染（双档期 14:00 & 22:00）', () => {
    const { game, world, now } = setupS7World(7005)
    const slates: DailyPredictionSlate[] = []
    refreshWorldPredictionSlates({ slates, world, teams: game.aiTeams, humanClubIds: new Set(['player']), now })
    expect(slates.some(s => s.slot === 'day')).toBe(true)
    expect(slates.some(s => s.slot === 'night')).toBe(true)

    const lb = buildPredictionLeaderboard([
      { accountId: 'a1', clubName: '阿森纳', stats: { totalPicks: 9, outcomeHits: 7, goalsHits: 3, threeOfThreeCount: 1, perfectSweepCount: 0, currentFullStreak: 1, bestFullStreak: 1 } },
      { accountId: 'a2', clubName: '曼城', stats: { totalPicks: 9, outcomeHits: 8, goalsHits: 4, threeOfThreeCount: 2, perfectSweepCount: 1, currentFullStreak: 2, bestFullStreak: 2 } },
    ], 7, 'a1', now)
    expect(lb.entries[0].clubName).toBe('曼城')
    expect(lb.entries[1].isSelf).toBe(true)

    setGame(game)
    const html = renderMatchPredictionScreen()
    expect(html).toContain('每日赛事预测')
    expect(html).toContain('白昼档 · 14:00')
    expect(html).toContain('夜场档 · 22:00')
    expect(html).toContain('全服神预测榜')
  })
})
