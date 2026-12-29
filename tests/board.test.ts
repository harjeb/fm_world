import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { createAppServer, type AppServer } from '../server/app.ts'
import { agentView, applyAgentAction } from '../server/agent.ts'
import { payClubWageBill, payWageArrears } from '../src/game/economy.ts'
import { dismissClubStaff, ensureStaffMarket, hireClubStaff, renewClubStaff, settleStaffSeasonSalaries } from '../src/game/club-staff.ts'
import { payTransferDebtArrears, settleSeasonTransferLedger } from '../src/game/transfer-contracts-loans.ts'
import { startScouting } from '../src/game/scouting.ts'
import { setYouthScoutRegion } from '../src/game/youth-regions.ts'
import {
  BOARD_AMBITIOUS_MIN_CONFIDENCE,
  BOARD_CHOICE_MAX_ROUND,
  BOARD_CRISIS_CONFIDENCE,
  BOARD_CUP_ACTUAL_STAGE_LABELS,
  BOARD_CUP_STAGE_LABELS,
  BOARD_INITIAL_CONFIDENCE,
  BOARD_TIER_BASE,
  BOARD_WAGE_SLIDER_ROUNDS,
  adjustBoardBudgetSlider,
  ambitiousLockReason,
  boardCommercialWageBonus,
  boardEffectiveWageCap,
  boardSliderBounds,
  buildBoardGoalOptions,
  checkWageCapForSigning,
  chooseBoardAmbition,
  chooseBoardFocus,
  confidenceBudgetMultiplier,
  confidenceWageCapMultiplier,
  crossCupScoreBonus,
  effectivePowerRankFromRatings,
  ensureBoard,
  estimateDivisionPowerRank,
  evaluateAndRollBoardSeason,
  evaluateClubCupStage,
  isAmbitiousAllowed,
  isBoardBudgetActive,
  isBoardTrustCrisis,
  previewSeasonEvaluation,
  recalibrateActiveBoardMandate,
  refreshOffseasonBoardPreview,
  syncBoardLockState,
  transferRetentionRate,
  type OldBoardSeasonContext,
} from '../src/game/board.ts'
import { lineupRating } from '../src/game/club-rating.ts'
import { economyOf, facilityUpgradeCost, upgradeFacility } from '../src/game/economy.ts'
import { bestMarketValue, buyFreeAgent, listPlayer, renewContract, settleMarket } from '../src/game/market.ts'
import { isOnMarketToday } from '../src/game/market-window.ts'
import { minimumBid, placeBid, settleAuctions, type FreeMarket } from '../src/game/auction.ts'
import { respondToOffer, type MarketClub } from '../src/game/transfers.ts'
import { applySolidarityTax } from '../src/game/transfer-rules.ts'
import { MIN_SQUAD } from '../src/game/squad.ts'
import { advanceWorldSeason, createWorldGame, ensurePromotionPlayoff, simulateOtherDivisions, syncPlayerDivision, wageForPlayer, worldWageBill } from '../src/game/world.ts'
import { createAIClub } from '../src/game/ai-club.ts'
import type { SeasonCups } from '../src/game/season-cups.ts'
import type { GameState, Player, TierId } from '../src/game/types.ts'
import { renderClub } from '../src/ui/screens/club.ts'
import { renderHome } from '../src/ui/screens/home.ts'
import { renderTransfer } from '../src/ui/screens/transfer.ts'
import { setGame, ui } from '../src/ui/state.ts'

function makeSeason2Game(tier: TierId = 'division2', ambition: 'safe' | 'expected' | 'ambitious' = 'expected', seed = 202611): GameState {
  const game = createWorldGame(seed)
  game.season.index = 2
  game.season.tier = tier
  game.season.round = 1
  game.season.finished = false
  if (game.world) game.world.seasonIndex = 2
  const board = ensureBoard(game)
  board.pendingChoice = ambition
  evaluateAndRollBoardSeason(game, {
    seasonIndex: 1,
    tier: 'division2',
    finish: 5,
    totalTeams: 20,
    clubIds: ['player'],
  })
  return game
}

function makeTestCup(cupId: 'community' | 'league' | 'champions', clubId: string, reached: 'none' | 'r16' | 'qf' | 'sf' | 'final' | 'champion'): SeasonCups {
  const fillers = Array.from({ length: 16 }, (_, idx) => `c${idx + 1}`)
  const entrants = reached === 'none' ? fillers : [clubId, ...fillers.slice(0, 15)]
  const rounds = []
  if (reached !== 'none') {
    rounds.push({
      round: 1,
      kickoffAt: 1000,
      byes: [],
      fixtures: Array.from({ length: 8 }, (_, idx) => ({
        id: `r1-${idx}`,
        cupId,
        round: 1,
        homeId: entrants[idx * 2],
        awayId: entrants[idx * 2 + 1],
        kickoffAt: 1000,
        played: true,
        score: { home: 2, away: 0 },
        winnerId: entrants[idx * 2],
      })),
    })
  }
  if (['qf', 'sf', 'final', 'champion'].includes(reached)) {
    rounds.push({
      round: 2,
      kickoffAt: 2000,
      byes: [],
      fixtures: Array.from({ length: 4 }, (_, idx) => ({
        id: `r2-${idx}`,
        cupId,
        round: 2,
        homeId: idx === 0 ? clubId : `q${idx}a`,
        awayId: `q${idx}b`,
        kickoffAt: 2000,
        played: true,
        score: { home: 2, away: 1 },
        winnerId: idx === 0 ? clubId : `q${idx}a`,
      })),
    })
  }
  if (['sf', 'final', 'champion'].includes(reached)) {
    rounds.push({
      round: 3,
      kickoffAt: 3000,
      byes: [],
      fixtures: Array.from({ length: 2 }, (_, idx) => ({
        id: `r3-${idx}`,
        cupId,
        round: 3,
        homeId: idx === 0 ? clubId : `s${idx}a`,
        awayId: `s${idx}b`,
        kickoffAt: 3000,
        played: true,
        score: { home: 1, away: 0 },
        winnerId: idx === 0 ? clubId : `s${idx}a`,
      })),
    })
  }
  if (['final', 'champion'].includes(reached)) {
    rounds.push({
      round: 4,
      kickoffAt: 4000,
      byes: [],
      fixtures: [{
        id: 'r4-0',
        cupId,
        round: 4,
        homeId: clubId,
        awayId: 'final-opp',
        kickoffAt: 4000,
        played: true,
        score: reached === 'champion' ? { home: 2, away: 0 } : { home: 0, away: 2 },
        winnerId: reached === 'champion' ? clubId : 'final-opp',
      }],
    })
  }
  return {
    version: 1,
    seasonIndex: 2,
    qualificationRound: 6,
    createdAt: 500,
    delayedLeagueRounds: [],
    cups: [{
      id: cupId,
      name: cupId,
      entrants,
      dates: [1000, 2000, 3000, 4000],
      rounds,
      championId: reached === 'champion' ? clubId : 'final-opp',
    }],
  }
}

describe('董事会核心公式与目标生成', () => {
  it('三档方案目标单调严格、预算单调递增，且低信任度/未达标评级显著削减预算', () => {
    for (const tier of ['division2', 'division1', 'champions'] as TierId[]) {
      const options = buildBoardGoalOptions(tier, 4, 20, BOARD_INITIAL_CONFIDENCE)
      expect(options.map((opt) => opt.ambition)).toEqual(['safe', 'expected', 'ambitious'])
      const [safe, expected, ambitious] = options
      expect(ambitious.leagueTarget).toBeLessThan(expected.leagueTarget)
      expect(expected.leagueTarget).toBeLessThan(safe.leagueTarget)
      expect(safe.transferGrant).toBeLessThan(expected.transferGrant)
      expect(expected.transferGrant).toBeLessThan(ambitious.transferGrant)
      expect(safe.facilityGrant).toBeLessThan(expected.facilityGrant)
      expect(expected.facilityGrant).toBeLessThan(ambitious.facilityGrant)
      expect(safe.wageCap).toBeLessThan(expected.wageCap)
      expect(expected.wageCap).toBeLessThan(ambitious.wageCap)
    }

    expect(confidenceBudgetMultiplier(60)).toBe(1)
    expect(confidenceBudgetMultiplier(90, 'S')).toBeGreaterThan(1.25)
    expect(confidenceBudgetMultiplier(48, 'C')).toBeLessThan(0.80)
    expect(confidenceBudgetMultiplier(40, 'D')).toBeLessThan(0.65)
    expect(confidenceWageCapMultiplier(40, 'D')).toBeLessThan(0.85)
    expect(transferRetentionRate(35)).toBe(0.50)
    expect(transferRetentionRate(60)).toBe(0.75)
    expect(transferRetentionRate(80)).toBe(0.85)
  })

  it('按球队真实 RANK 动态定档：弱队不要求保底 6 强，各排位稳妥档均带容错，且支持旧档温和重校准', () => {
    // 1. 全 20 排位三档严格递进且随排位单调放宽，前 12 名稳妥档均比战力排位多留 5 名容错（保级线前 17 封顶）
    let prevAmb = 0
    let prevExp = 0
    let prevSafe = 0
    for (let r = 1; r <= 20; r++) {
      const [safe, expected, ambitious] = buildBoardGoalOptions('division1', r, 20, BOARD_INITIAL_CONFIDENCE)
      expect(ambitious.leagueTarget).toBeLessThan(expected.leagueTarget)
      expect(expected.leagueTarget).toBeLessThan(safe.leagueTarget)
      expect(ambitious.leagueTarget).toBeGreaterThanOrEqual(prevAmb)
      expect(expected.leagueTarget).toBeGreaterThanOrEqual(prevExp)
      expect(safe.leagueTarget).toBeGreaterThanOrEqual(prevSafe)
      if (r <= 12) {
        expect(safe.leagueTarget).toBe(Math.min(17, r + 5))
        expect(expected.leagueTarget).toBe(Math.min(15, Math.max(3, r + 2)))
      }
      prevAmb = ambitious.leagueTarget
      prevExp = expected.leagueTarget
      prevSafe = safe.leagueTarget
    }

    const rank1 = buildBoardGoalOptions('champions', 1, 20, BOARD_INITIAL_CONFIDENCE)
    expect(rank1.map((o) => o.leagueTarget)).toEqual([6, 3, 1])
    expect(rank1.map((o) => o.cupTarget)).toEqual(['qf', 'sf', 'final'])

    const rank6 = buildBoardGoalOptions('champions', 6, 20, BOARD_INITIAL_CONFIDENCE)
    expect(rank6.map((o) => o.leagueTarget)).toEqual([11, 8, 4])
    expect(rank6.map((o) => o.cupTarget)).toEqual(['r16', 'qf', 'sf'])

    const rank6D2 = buildBoardGoalOptions('division2', 6, 20, BOARD_INITIAL_CONFIDENCE)
    expect(rank6D2.map((o) => o.leagueTarget)).toEqual([11, 8, 4])
    expect(rank6D2.map((o) => o.cupTarget)).toEqual(['qualified', 'qf', 'sf'])

    const midGroup = buildBoardGoalOptions('champions', 10, 20, BOARD_INITIAL_CONFIDENCE)
    expect(midGroup.map((o) => o.leagueTarget)).toEqual([15, 12, 8])
    expect(midGroup.map((o) => o.cupTarget)).toEqual(['qualified', 'r16', 'qf'])

    const midGroupD2 = buildBoardGoalOptions('division2', 10, 20, BOARD_INITIAL_CONFIDENCE)
    expect(midGroupD2.map((o) => o.leagueTarget)).toEqual([15, 12, 8])
    expect(midGroupD2.map((o) => o.cupTarget)).toEqual(['none', 'r16', 'qf'])

    const lowerGroup = buildBoardGoalOptions('champions', 16, 20, BOARD_INITIAL_CONFIDENCE)
    expect(lowerGroup.map((o) => o.leagueTarget)).toEqual([17, 15, 12])

    const bottom20 = buildBoardGoalOptions('champions', 20, 20, BOARD_INITIAL_CONFIDENCE)
    expect(bottom20.map((o) => o.leagueTarget)).toEqual([17, 15, 12])
    expect(bottom20.every((o) => o.leagueTarget <= 17)).toBe(true)
    expect(bottom20.find((o) => o.ambition === 'safe')!.cupTarget).toBe('none')
    expect(bottom20.find((o) => o.ambition === 'expected')!.cupTarget).toBe('qualified')

    // 2. effectivePowerRankFromRatings：
    // - 真正断层第 1 仍为第 1
    expect(effectivePowerRankFromRatings(9500, Array(19).fill(6500), 20)).toBe(1)
    // - 仅领先十几分（与 9 队同档 ±3% 内）不再被硬算作第 1
    const clusteredOpps = [...Array(9).fill(2305), ...Array(10).fill(2160)]
    expect(effectivePowerRankFromRatings(2324, clusteredOpps, 20)).toBeGreaterThanOrEqual(4)
    // - 虽然排第 3，但 RANK 落后榜首 15% 以上，落入第 7–12 组而不强迫进争冠组（第一/前三/前六）
    const behindWhales = [9500, 9000, ...Array(17).fill(4200)]
    expect(effectivePowerRankFromRatings(5500, behindWhales, 20)).toBe(7)
    // - RANK 全分区垫底 -> 第 20
    expect(effectivePowerRankFromRatings(2200, Array.from({ length: 19 }, (_, i) => 3500 + i * 250), 20)).toBe(20)
    // - 20 队 RANK 完全相同 -> 中游第 10（不受 clubId 字母序偏置）
    expect(effectivePowerRankFromRatings(4000, Array(19).fill(4000), 20)).toBe(10)

    // 3. recalibrateActiveBoardMandate：弱队旧档被错误定为前 6 时立即放宽且不动预算；已锁定强队不被临时收紧
    const weakGame = makeSeason2Game('division1', 'safe', 909)
    for (const p of weakGame.roster) {
      for (const k of Object.keys(p.attrs) as (keyof typeof p.attrs)[]) p.attrs[k] = 10
    }
    weakGame.cards = []
    const weakMandate = weakGame.board!.current!
    weakMandate.powerRank = 1
    weakMandate.leagueTarget = 6
    weakMandate.cupTarget = 'qf'
    weakMandate.locked = true
    const savedTransfer = weakMandate.transferBudget
    const savedFacility = weakMandate.facilityBudget
    const savedWage = weakMandate.wageCap

    const highRatings: Record<string, number> = Object.fromEntries(
      weakGame.aiTeams.map((t, idx) => [t.id, 6000 + idx * 100]),
    )
    expect(recalibrateActiveBoardMandate(weakGame, undefined, highRatings)).toBe(true)
    expect(weakMandate.powerRank).toBe(20)
    expect(weakMandate.leagueTarget).toBe(17)
    expect(weakMandate.cupTarget).toBe('none')
    expect(weakMandate.transferBudget).toBe(savedTransfer)
    expect(weakMandate.facilityBudget).toBe(savedFacility)
    expect(weakMandate.wageCap).toBe(savedWage)

    // 已锁定的宽松目标不会因为球队变强而被中途收紧
    weakMandate.leagueTarget = 16
    const lowRatings: Record<string, number> = Object.fromEntries(weakGame.aiTeams.map((t) => [t.id, 100]))
    recalibrateActiveBoardMandate(weakGame, undefined, lowRatings)
    expect(weakMandate.leagueTarget).toBe(16)

    // 未锁定第 1 轮第 6 名旧档（前 6 / 8 强）重校准后放宽到前 11 / 16 强，且不动预算、若与旧预览一致则清除提示
    const rank6Game = makeSeason2Game('division1', 'safe', 910)
    const rank6Mandate = rank6Game.board!.current!
    const myRating = lineupRating(rank6Game.roster, rank6Game.lineup, rank6Game.cards)
    rank6Mandate.powerRank = 6
    rank6Mandate.leagueTarget = 6
    rank6Mandate.cupTarget = 'qf'
    rank6Mandate.locked = false
    rank6Mandate.previewTargetBeforeRoll = { powerRank: 6, leagueTarget: 11, cupTarget: 'r16' }
    const savedR6Transfer = rank6Mandate.transferBudget
    const savedR6Facility = rank6Mandate.facilityBudget
    const savedR6Wage = rank6Mandate.wageCap
    const rank6Ratings: Record<string, number> = Object.fromEntries(
      rank6Game.aiTeams.map((t, idx) => [t.id, idx < 5 ? Math.round(myRating * 1.1) : Math.max(100, Math.round(myRating * 0.85))]),
    )
    expect(recalibrateActiveBoardMandate(rank6Game, undefined, rank6Ratings)).toBe(true)
    expect(rank6Mandate.powerRank).toBe(6)
    expect(rank6Mandate.leagueTarget).toBe(11)
    expect(rank6Mandate.cupTarget).toBe('r16')
    expect(rank6Mandate.options.map((o) => o.leagueTarget)).toEqual([11, 8, 4])
    expect(rank6Mandate.previewTargetBeforeRoll).toBeUndefined()
    expect(rank6Mandate.transferBudget).toBe(savedR6Transfer)
    expect(rank6Mandate.facilityBudget).toBe(savedR6Facility)
    expect(rank6Mandate.wageCap).toBe(savedR6Wage)
  })

  it('杯赛战绩阶段解析覆盖未入围到夺冠全部阶段', () => {
    expect(evaluateClubCupStage(makeTestCup('community', 'player', 'none'), ['player'], 'community')).toEqual({ stage: 'none', cupPresent: true })
    expect(evaluateClubCupStage(makeTestCup('community', 'player', 'r16'), ['player'], 'community')).toEqual({ stage: 'r16', cupPresent: true })
    expect(evaluateClubCupStage(makeTestCup('community', 'player', 'qf'), ['player'], 'community')).toEqual({ stage: 'qf', cupPresent: true })
    expect(evaluateClubCupStage(makeTestCup('community', 'player', 'sf'), ['player'], 'community')).toEqual({ stage: 'sf', cupPresent: true })
    expect(evaluateClubCupStage(makeTestCup('community', 'player', 'final'), ['player'], 'community')).toEqual({ stage: 'final', cupPresent: true })
    expect(evaluateClubCupStage(makeTestCup('community', 'player', 'champion'), ['player'], 'community')).toEqual({ stage: 'champion', cupPresent: true })
  })
})

describe('第 1 赛季兼容、休赛期预选与换季激活', () => {
  it('第 1 赛季不限制预算；常规赛结束后生成休赛期预选并在换季时直接注入独立转会/设施预算', () => {
    const game = createWorldGame(202601)
    expect(isBoardBudgetActive(game)).toBe(false)
    // 第 1 赛季大余额可直接升级设施（不触发董事会拦截）
    economyOf(game).balance = 20_000_000
    expect(upgradeFacility(game, 'academy').ok).toBe(true)

    // 模拟常规赛 38 轮全部踢完进入休赛期
    for (const fixture of game.season.fixtures) {
      fixture.played = true
      fixture.score = { home: 1, away: 0 }
    }
    syncPlayerDivision(game)
    simulateOtherDivisions(game, 38)
    ensurePromotionPlayoff(game)
    refreshOffseasonBoardPreview(game)
    expect(game.season.finished).toBe(true)
    expect(game.board?.offseasonPreview?.nextSeasonIndex).toBe(2)
    expect(game.board?.offseasonPreview?.confirmed).toBe(true)

    // 休赛期预选野心档
    const pick = chooseBoardAmbition(game, 'ambitious', { scope: 'offseason' })
    expect(pick.ok).toBe(true)
    expect(game.board?.pendingChoice).toBe('ambitious')

    const balanceBeforeRoll = economyOf(game).balance
    const rolled = advanceWorldSeason(game, Date.now() + 20 * 86_400_000)
    expect(rolled.ok).toBe(true)
    expect(game.season.index).toBe(2)
    expect(isBoardBudgetActive(game)).toBe(true)

    const mandate = game.board!.current!
    expect(mandate.seasonIndex).toBe(2)
    expect(mandate.ambition).toBe('ambitious')
    expect(mandate.transferBudget).toBe(mandate.initialTransferBudget)
    expect(mandate.facilityBudget).toBe(mandate.initialFacilityBudget)
    expect(mandate.initialTransferBudget).toBeGreaterThan(BOARD_TIER_BASE[mandate.tier].transferGrant)
    // 转会预算与设施预算均作为董事会独立专用池，不混入俱乐部自有余额
    expect(economyOf(game).balance).toBe(balanceBeforeRoll)
    expect(game.board?.pendingChoice).toBeUndefined()
    expect(game.board?.offseasonPreview).toBeUndefined()
  })

  it('正在参加实时升级杯且未分胜负时支持分别为一级/二级各预选一套方案，换季按最终真实级别自动生效', () => {
    const game = createWorldGame(202609)
    game.season.finished = true
    game.season.playerFinish = 1
    game.season.tier = 'division2'
    const clubId = 'd2n_05'
    const playerClub = game.world!.clubs.find((c) => c.id === 'player')!
    playerClub.squadKey = clubId
    game.world!.seasonCups = {
      version: 1,
      seasonIndex: 1,
      qualificationRound: 6,
      createdAt: 1000,
      delayedLeagueRounds: [],
      cups: [{
        id: 'promotion',
        name: '升级杯',
        entrants: [clubId, 'c2', 'c3', 'c4', 'c5', 'c6'],
        dates: [1000, 2000, 3000, 4000, 5000],
        rounds: [
          { round: 1, kickoffAt: 1000, byes: [clubId], fixtures: [{ id: 'q1', cupId: 'promotion', round: 1, homeId: 'c2', awayId: 'c3', kickoffAt: 1000, played: true, score: { home: 2, away: 0 }, winnerId: 'c2' }] },
          { round: 2, kickoffAt: 2000, stage: 'group', byes: [], fixtures: [{ id: 'g1', cupId: 'promotion', round: 2, stage: 'group', groupIndex: 0, homeId: clubId, awayId: 'c2', kickoffAt: 2000, played: false }] },
        ],
        groups: [
          { index: 0, name: 'A 组', teamIds: [clubId, 'c2', 'c4'], table: [] },
          { index: 1, name: 'B 组', teamIds: ['c5', 'c6', 'c7'], table: [] },
        ],
        promotedIds: [],
      }],
    }

    // 1. 升级杯小组赛进行中：级别待定，同时展示一级与二级方案且两套均可分别预选
    refreshOffseasonBoardPreview(game, clubId)
    expect(game.board?.offseasonPreview?.confirmed).toBe(false)
    expect(game.board?.offseasonPreview?.promotionOptions?.length).toBe(3)
    expect(game.board?.offseasonPreview?.promotionOptions?.[1].transferGrant).toBe(BOARD_TIER_BASE.division1.transferGrant)

    expect(chooseBoardAmbition(game, 'safe', { scope: 'offseason', tier: 'division1', clubId }).ok).toBe(true)
    expect(chooseBoardAmbition(game, 'ambitious', { scope: 'offseason', tier: 'division2', clubId }).ok).toBe(true)
    expect(game.board?.pendingChoicesByTier).toEqual({ division1: 'safe', division2: 'ambitious' })

    // 禁止选择不存在的冠联情景
    expect(chooseBoardAmbition(game, 'safe', { scope: 'offseason', tier: 'champions', clubId }).ok).toBe(false)

    // 前端 UI 应同时展示两套可交互选档卡片
    setGame(game)
    ui.clubTab = 'board'
    const pendingHtml = renderClub()
    expect(pendingHtml).toContain('支持双情景提前预选')
    expect(pendingHtml).toContain('data-tier="division1"')
    expect(pendingHtml).toContain('data-tier="division2"')

    // 2. 换季若真正升入一级联赛：自动生效 division1 的预选（safe），绝不误用 division2 的 ambitious
    const promotedClone = structuredClone(game)
    promotedClone.season.index = 2
    promotedClone.season.tier = 'division1'
    promotedClone.season.finished = false
    const rolledD1 = evaluateAndRollBoardSeason(promotedClone, {
      seasonIndex: 1, tier: 'division2', finish: 1, totalTeams: 20, clubIds: [clubId, 'player'],
    })
    expect(rolledD1.mandate?.tier).toBe('division1')
    expect(rolledD1.mandate?.ambition).toBe('safe')
    expect(promotedClone.board?.pendingChoicesByTier).toBeUndefined()

    // 3. 换季若最终留在二级联赛：自动生效 division2 的预选（ambitious）
    const stayedClone = structuredClone(game)
    stayedClone.season.index = 2
    stayedClone.season.tier = 'division2'
    stayedClone.season.finished = false
    const rolledD2 = evaluateAndRollBoardSeason(stayedClone, {
      seasonIndex: 1, tier: 'division2', finish: 1, totalTeams: 20, clubIds: [clubId, 'player'],
    })
    expect(rolledD2.mandate?.tier).toBe('division2')
    expect(rolledD2.mandate?.ambition).toBe('ambitious')

    // 4. 小组赛结束本队提前锁定升级（进入 promotedIds）：立刻确认一级并沿用之前为一级预选的 safe
    game.world!.seasonCups.cups[0].promotedIds = [clubId]
    refreshOffseasonBoardPreview(game, clubId)
    expect(game.board?.offseasonPreview?.confirmed).toBe(true)
    expect(game.board?.offseasonPreview?.projectedTier).toBe('division1')
    expect(game.board?.pendingChoice).toBe('safe')

    // 5. 若在资格赛已淘汰（不在 groups 中）：立刻确认留级二级并沿用之前为二级预选的 ambitious
    game.world!.seasonCups.cups[0].promotedIds = []
    game.world!.seasonCups.cups[0].groups![0].teamIds = ['c2', 'c4', 'c8']
    refreshOffseasonBoardPreview(game, clubId)
    expect(game.board?.offseasonPreview?.confirmed).toBe(true)
    expect(game.board?.offseasonPreview?.projectedTier).toBe('division2')
    expect(game.board?.pendingChoice).toBe('ambitious')
  })
})

describe('独立设施预算、独立转会预算与严格工资帽', () => {
  it('设施预算优先抵扣且不扣余额，预算不足或用完后可无缝使用自有余额继续升级', () => {
    const game = makeSeason2Game('division2', 'expected')
    const economy = economyOf(game)
    const mandate = game.board!.current!

    // 1. 即使俱乐部余额为 0，仍可直接使用独立设施预算升级设施（两者互不冲突）
    economy.balance = 0
    const cost1 = facilityUpgradeCost('academy', economy.academy)!
    expect(mandate.facilityBudget).toBeGreaterThanOrEqual(cost1)
    const beforeBudget1 = mandate.facilityBudget
    expect(upgradeFacility(game, 'academy').ok).toBe(true)
    expect(economy.balance).toBe(0)
    expect(mandate.facilityBudget).toBe(beforeBudget1 - cost1)

    // 2. 设施预算不足单次费用时，自动耗尽剩余预算并用余额补足差额
    const cost2 = facilityUpgradeCost('academy', economy.academy)!
    mandate.facilityBudget = Math.floor(cost2 / 2)
    const partialBudget = mandate.facilityBudget
    economy.balance = 500_000
    expect(upgradeFacility(game, 'academy').ok).toBe(true)
    expect(mandate.facilityBudget).toBe(0)
    expect(economy.balance).toBe(500_000 - (cost2 - partialBudget))

    // 3. 设施预算为 0 后，依然可以使用自有余额继续升级
    const cost3 = facilityUpgradeCost('academy', economy.academy)!
    const balBefore3 = economy.balance
    expect(upgradeFacility(game, 'academy').ok).toBe(true)
    expect(mandate.facilityBudget).toBe(0)
    expect(economy.balance).toBe(balBefore3 - cost3)

    // 4. 设施预算与余额合计不足时才拦截
    const cost4 = facilityUpgradeCost('academy', economy.academy)!
    economy.balance = Math.max(0, cost4 - 1)
    const blocked = upgradeFacility(game, 'academy')
    expect(blocked.ok).toBe(false)
    expect(blocked.error).toContain('余额不足')
  })

  it('转会预算优先抵扣且与余额互不冲突，用完可直接用余额买人；工资帽仍严格限制且卖人不重复加预算', () => {
    const game = makeSeason2Game('division2', 'expected')
    const economy = economyOf(game)
    const mandate = game.board!.current!
    const onMarket = game.freeStars.filter((p) => isOnMarketToday(game, p))
    const nonStar = onMarket.filter((p) => !p.starKey)
    const pool = [...nonStar, ...onMarket.filter((p) => p.starKey)].slice(0, 4)
    expect(pool.length).toBe(4)
    const [p1, p2, p3, p4] = pool
    const price1 = bestMarketValue(game, p1)
    const price2 = bestMarketValue(game, p2)
    const price3 = bestMarketValue(game, p3)
    const price4 = bestMarketValue(game, p4)

    // 1. 余额为 0 但独立转会预算足够时：直接花转会预算签约成功，余额保持 0
    mandate.wageCap = 300_000
    economy.balance = 0
    mandate.transferBudget = price1 + 1_000_000
    const before1 = mandate.transferBudget
    expect(buyFreeAgent(game, p1.id).ok).toBe(true)
    expect(mandate.transferBudget).toBe(before1 - price1)
    expect(economy.balance).toBe(0)

    // 2. 转会预算不足单笔转会费时：自动耗尽转会预算并用自有余额补足差额
    const partialBudget = Math.min(1_000, Math.floor(price2 / 2))
    mandate.transferBudget = partialBudget
    economy.balance = price2 + 5_000_000
    const balBefore2 = economy.balance
    expect(buyFreeAgent(game, p2.id).ok).toBe(true)
    expect(mandate.transferBudget).toBe(0)
    expect(economy.balance).toBe(balBefore2 - (price2 - partialBudget))

    // 3. 转会预算为 0 后，仍可直接使用俱乐部自有余额买人（预算不拦自有资金）
    economy.balance = price3 + 5_000_000
    const balBefore3 = economy.balance
    expect(buyFreeAgent(game, p3.id).ok).toBe(true)
    expect(mandate.transferBudget).toBe(0)
    expect(economy.balance).toBe(balBefore3 - price3)

    // 4. 转会预算与自有余额合计不足时才拦截
    mandate.transferBudget = Math.floor(price4 / 4)
    economy.balance = Math.floor(price4 / 4)
    const blockedByFunds = buyFreeAgent(game, p4.id)
    expect(blockedByFunds.ok).toBe(false)
    expect(blockedByFunds.error).toContain('不足')

    // 5. 工资帽依然严格拦截：哪怕余额 5000 万 + 转会预算 500 万，超帽依然买不了
    economy.balance = 50_000_000
    mandate.transferBudget = price4 + 5_000_000
    mandate.wageCap = 1_000
    const blockedByWage = buyFreeAgent(game, p4.id)
    expect(blockedByWage.ok).toBe(false)
    expect(blockedByWage.error).toContain('工资帽')

    // 6. 青训球员豁免工资帽
    const youthClone: Player = { ...structuredClone(p4), youthOrigin: { club: 'player', enrolledAt: 1, transferAfter: 100, promotedAt: 2 } }
    expect(checkWageCapForSigning(game, youthClone).ok).toBe(true)

    // 7. 本地挂牌卖出：收入 100% 进俱乐部余额，不再重复叠加转会预算（防止刷钱）
    const seller = game.roster[game.roster.length - 1]
    const listPrice = 20_000
    expect(listPlayer(game, seller.id, listPrice).ok).toBe(true)
    const balBeforeSale = economy.balance
    const transferBeforeSale = mandate.transferBudget
    const proceeds = settleMarket(game, 1)
    expect(proceeds).toBe(listPrice)
    expect(economy.balance).toBe(balBeforeSale + listPrice)
    expect(mandate.transferBudget).toBe(transferBeforeSale)

    // 8. 接受 AI 报价卖出同样 100% 进俱乐部余额，不重复叠加转会预算
    const offerTarget = game.roster[game.roster.length - 1]
    const buyerTeam = structuredClone(game.aiTeams[0])
    const buyer: MarketClub = {
      id: buyerTeam.id,
      name: buyerTeam.name,
      tier: 'division2',
      team: buyerTeam,
      state: createAIClub({ id: buyerTeam.id, tier: 'division2' }, 1),
    }
    buyer.state.economy.balance = 5_000_000
    game.transferOffers = [{
      id: 'offer-board-test',
      clubId: buyer.id,
      clubName: buyer.name,
      tier: 'division2',
      playerId: offerTarget.id,
      playerName: offerTarget.name,
      amount: 100_000,
      value: 80_000,
      createdAt: 1000,
      expiresAt: 100_000,
      status: 'pending',
    }]
    const balBeforeOffer = economy.balance
    const beforeOfferBudget = mandate.transferBudget
    const offerRes = respondToOffer(game, 'offer-board-test', true, 2000, buyer, 2)
    expect(offerRes.ok).toBe(true)
    expect(economy.balance).toBe(balBeforeOffer + applySolidarityTax(100_000).net)
    expect(mandate.transferBudget).toBe(beforeOfferBudget)
  })

  it('续约加薪校验工资帽；全服竞拍优先用转会预算、用完可用余额，超工资帽仍严格拦截', () => {
    const game = makeSeason2Game('division2', 'expected')
    const economy = economyOf(game)
    const mandate = game.board!.current!
    economy.balance = 50_000_000

    // 续约加薪超帽被拦
    const target = game.roster[0]
    const currentBill = worldWageBill(game)
    const commercial = boardCommercialWageBonus(economy)
    // 让有效工资帽正好等于当前工资，任何加薪都会超帽
    mandate.wageCap = Math.max(0, currentBill - commercial)
    target.contract = { clubId: 'player', wage: 500, expiresSeason: 2 }
    const blockedRenew = renewContract(game, target.id, 3)
    expect(blockedRenew.ok).toBe(false)
    expect(blockedRenew.error).toContain('工资帽')

    // 联机竞拍：预算与余额合计不足才拦截
    const marketPlayer = structuredClone(game.freeStars[0])
    const market: FreeMarket = { pool: [marketPlayer], auctions: [], log: [], version: 1 }
    const opening = minimumBid(marketPlayer)
    mandate.transferBudget = Math.max(1, Math.floor(opening / 2) - 1_000)
    economy.balance = Math.floor(opening / 2)
    mandate.wageCap = 200_000
    const bidBlockedBudget = placeBid(market, game, 'acc-1', marketPlayer.id, opening, 1000)
    expect(bidBlockedBudget.ok).toBe(false)
    if (!bidBlockedBudget.ok) expect(bidBlockedBudget.error).toContain('不足')

    // 超工资帽：即使预算 + 余额远超起拍价也严格拦截
    mandate.transferBudget = opening + 5_000_000
    economy.balance = 50_000_000
    mandate.wageCap = 1_000
    const bidBlockedWage = placeBid(market, game, 'acc-1', marketPlayer.id, opening, 1000)
    expect(bidBlockedWage.ok).toBe(false)
    if (!bidBlockedWage.ok) expect(bidBlockedWage.error).toContain('工资帽')

    // 工资帽放开、余额为 0 但转会预算充足：竞拍与结算只扣转会预算，不动余额
    mandate.wageCap = 200_000
    economy.balance = 0
    const beforeSettleTransfer = mandate.transferBudget
    const bidOk = placeBid(market, game, 'acc-1', marketPlayer.id, opening, 1000)
    expect(bidOk.ok).toBe(true)
    const settled = settleAuctions(market, (id) => (id === 'acc-1' ? game : undefined), 1000 + 7_200_000)
    expect(settled.length).toBe(1)
    expect(settled[0].winnerId).toBe('acc-1')
    expect(mandate.transferBudget).toBe(beforeSettleTransfer - opening)
    expect(economy.balance).toBe(0)

    // 转会预算为 0、自有余额充足：竞拍与结算无缝改用自有余额
    const secondPlayer = structuredClone(game.freeStars[1])
    market.pool.push(secondPlayer)
    const opening2 = minimumBid(secondPlayer)
    mandate.transferBudget = 0
    economy.balance = opening2 + 500_000
    expect(placeBid(market, game, 'acc-1', secondPlayer.id, opening2, 2000).ok).toBe(true)
    const settled2 = settleAuctions(market, (id) => (id === 'acc-1' ? game : undefined), 2000 + 7_200_000)
    expect(settled2.length).toBe(1)
    expect(settled2[0].winnerId).toBe('acc-1')
    expect(mandate.transferBudget).toBe(0)
    expect(economy.balance).toBe(500_000)
  })
})

describe('转会预算 ↔ 工资帽 38:1 双向滑块与开季档位切换', () => {
  it('滑块严格按 38:1 双向无损互转，绝不触碰设施预算，并遵守竞拍占用与工资底线', () => {
    const game = makeSeason2Game('division2', 'expected')
    const mandate = game.board!.current!
    const origTransfer = mandate.transferBudget
    const origFacility = mandate.facilityBudget
    const origWageCap = mandate.wageCap
    const origBalance = economyOf(game).balance

    // 把 380,000 转会预算转为 +10,000/轮 工资帽
    const toWage = adjustBoardBudgetSlider(game, -10_000 * BOARD_WAGE_SLIDER_ROUNDS)
    expect(toWage.ok).toBe(true)
    expect(toWage.appliedTransferDelta).toBe(-380_000)
    expect(toWage.appliedWageCapDelta).toBe(10_000)
    expect(mandate.transferBudget).toBe(origTransfer - 380_000)
    expect(mandate.wageCap).toBe(origWageCap + 10_000)
    expect(mandate.facilityBudget).toBe(origFacility)
    expect(economyOf(game).balance).toBe(origBalance)

    // 反向转回同样额度，精确复原（无舍入漏水）
    const back = adjustBoardBudgetSlider(game, 10_000 * BOARD_WAGE_SLIDER_ROUNDS)
    expect(back.ok).toBe(true)
    expect(mandate.transferBudget).toBe(origTransfer)
    expect(mandate.wageCap).toBe(origWageCap)
    expect(mandate.sliderShift).toBe(0)
    expect(mandate.facilityBudget).toBe(origFacility)

    // 领先竞拍占用了大部分转会预算时，禁止把占用部分滑走
    const committed = mandate.transferBudget - 38_000
    const bounds = boardSliderBounds(game, committed)!
    expect(bounds.minTransferDelta).toBe(-38_000)
    const tooMuchToWage = adjustBoardBudgetSlider(game, -76_000, committed)
    expect(tooMuchToWage.ok).toBe(false)
    expect(tooMuchToWage.error).toContain('可用转会预算不足')

    // 禁止把工资帽压低到当前全队工资或初始工资帽 50% 以下
    const overPull = adjustBoardBudgetSlider(game, 50_000 * BOARD_WAGE_SLIDER_ROUNDS)
    expect(overPull.ok).toBe(false)
    expect(overPull.error).toContain('工资帽下限')
  })

  it('开季第 1–6 轮可切换目标档位：未超支不动余额，已花超设施/转会预算可用余额补足（且不重复扣款）；余额不足或第 6 轮结束后拦截', () => {
    expect(BOARD_CHOICE_MAX_ROUND).toBe(6)
    const game = makeSeason2Game('division2', 'expected')
    const economy = economyOf(game)
    const mandate = game.board!.current!
    const ambitiousOpt = mandate.options.find((o) => o.ambition === 'ambitious')!
    const expectedOpt = mandate.options.find((o) => o.ambition === 'expected')!
    const safeOpt = mandate.options.find((o) => o.ambition === 'safe')!
    const balBefore = economy.balance

    // 第 6 轮仍未结束，允许升级至野心档（不动余额）
    game.season.round = BOARD_CHOICE_MAX_ROUND
    expect(syncBoardLockState(game)).toBe(false)
    expect(chooseBoardAmbition(game, 'ambitious', { scope: 'current' }).ok).toBe(true)
    expect(mandate.ambition).toBe('ambitious')
    expect(mandate.transferBudget).toBe(ambitiousOpt.transferGrant)
    expect(mandate.facilityBudget).toBe(ambitiousOpt.facilityGrant)
    expect(economy.balance).toBe(balBefore)

    // 花掉全部设施预算后：余额不足时仍不允许下调
    mandate.facilityBudget = 0
    const shortfallToExpected = ambitiousOpt.facilityGrant - expectedOpt.facilityGrant
    const shortfallExpectedToSafe = expectedOpt.facilityGrant - safeOpt.facilityGrant
    economy.balance = Math.max(0, shortfallToExpected - 1)
    const blockedLowBal = chooseBoardAmbition(game, 'expected', { scope: 'current' })
    expect(blockedLowBal.ok).toBe(false)
    expect(blockedLowBal.error).toContain('设施预算')
    expect(blockedLowBal.error).toContain('余额')

    // 余额充足时，允许从野心档下调至基准档并用余额补足设施预算差额
    economy.balance = 5_000_000
    const okExpected = chooseBoardAmbition(game, 'expected', { scope: 'current' })
    expect(okExpected.ok, okExpected.error).toBe(true)
    expect(mandate.ambition).toBe('expected')
    expect(mandate.facilityBudget).toBe(0)
    expect(mandate.initialFacilityBudget).toBe(expectedOpt.facilityGrant)
    expect(economy.balance).toBe(5_000_000 - shortfallToExpected)

    // 再从基准档下调至稳妥档，且转会预算也已花完：两项超支一并用余额补足且不重复扣前一次设施差额
    mandate.transferBudget = 0
    const transferShortfallToSafe = expectedOpt.transferGrant - safeOpt.transferGrant
    const balBeforeSafe = 20_000_000
    economy.balance = balBeforeSafe
    // 若同时存在高额领先竞拍，扣除差额后总资金不足以覆盖竞拍时拦截
    const blockedByAuction = chooseBoardAmbition(game, 'safe', {
      scope: 'current',
      committedAuctions: balBeforeSafe - shortfallExpectedToSafe - transferShortfallToSafe + 1,
    })
    expect(blockedByAuction.ok).toBe(false)
    expect(blockedByAuction.error).toContain('竞拍')

    const okSafe = chooseBoardAmbition(game, 'safe', { scope: 'current' })
    expect(okSafe.ok, okSafe.error).toBe(true)
    expect(mandate.ambition).toBe('safe')
    expect(mandate.facilityBudget).toBe(0)
    expect(mandate.transferBudget).toBe(0)
    expect(economy.balance).toBe(balBeforeSafe - shortfallExpectedToSafe - transferShortfallToSafe)

    // 第 6 轮结束推进至第 7 轮后自动锁定
    game.season.round = BOARD_CHOICE_MAX_ROUND + 1
    expect(syncBoardLockState(game)).toBe(true)
    expect(mandate.locked).toBe(true)
    const lockedRes = chooseBoardAmbition(game, 'expected', { scope: 'current' })
    expect(lockedRes.ok).toBe(false)
    expect(lockedRes.error).toContain('已锁定')
  })
})

describe('赛季末考核奖惩与下赛季预算变化', () => {
  it('大超预期获 S 级：涨信任度、发超额奖金、下季预算上调；未达标获 D 级：扣信任度、下季预算大幅削减', () => {
    // 场景 A：大超预期（S 级）
    const winGame = makeSeason2Game('division2', 'expected', 111)
    const winMandate = winGame.board!.current!
    const winOldGrant = winMandate.initialTransferBudget
    const balBeforeWinRoll = economyOf(winGame).balance
    winGame.season.index = 3
    winGame.season.tier = 'division2'
    const oldWinCtx: OldBoardSeasonContext = {
      seasonIndex: 2,
      tier: 'division2',
      finish: 1,
      totalTeams: 20,
      seasonCups: makeTestCup('community', 'player', 'champion'),
      clubIds: ['player'],
    }
    const winRoll = evaluateAndRollBoardSeason(winGame, oldWinCtx)
    expect(winRoll.evaluation?.grade).toBe('S')
    expect(winRoll.evaluation?.bonusPaid).toBe(winMandate.exceedBonus)
    expect(winGame.board!.confidence).toBeGreaterThan(BOARD_INITIAL_CONFIDENCE)
    expect(winRoll.mandate!.initialTransferBudget).toBeGreaterThan(winOldGrant)
    expect(economyOf(winGame).balance).toBe(balBeforeWinRoll + winMandate.exceedBonus)
    expect(winRoll.mandate!.facilityBudget).toBe(winRoll.mandate!.initialFacilityBudget)

    // 场景 B：严重失职（D 级）
    const failGame = makeSeason2Game('division2', 'ambitious', 222)
    const failMandate = failGame.board!.current!
    failMandate.leagueTarget = 3
    failMandate.cupTarget = 'sf'
    const failOldGrant = BOARD_TIER_BASE.division2.transferGrant
    failGame.season.index = 3
    failGame.season.tier = 'division2'
    const oldFailCtx: OldBoardSeasonContext = {
      seasonIndex: 2,
      tier: 'division2',
      finish: 19,
      totalTeams: 20,
      seasonCups: makeTestCup('community', 'player', 'none'),
      clubIds: ['player'],
    }
    const failRoll = evaluateAndRollBoardSeason(failGame, oldFailCtx)
    expect(failRoll.evaluation?.grade).toBe('D')
    expect(failRoll.evaluation?.bonusPaid).toBe(0)
    expect(failGame.board!.confidence).toBeLessThan(BOARD_INITIAL_CONFIDENCE - 15)
    // 未达标下赛季转会与设施预算明显低于正常基准（削减超 30%）
    expect(failRoll.mandate!.initialTransferBudget).toBeLessThan(failOldGrant * 0.72)
    expect(failRoll.mandate!.initialFacilityBudget).toBeLessThan(BOARD_TIER_BASE.division2.facilityGrant * 0.72)
    expect(failGame.board!.history.length).toBe(1)
  })

  it('降级导致工资帽低于现工资时：不强行解约球员，但阻止签入新援，待卖人或滑块调回后恢复', () => {
    const game = makeSeason2Game('division1', 'expected', 333)
    const rosterCountBefore = game.roster.length
    // 抬高现有工资模拟降级宽限
    for (const p of game.roster) {
      if (p.contract) p.contract.wage = 4_000
    }
    game.season.index = 3
    game.season.tier = 'division2'
    evaluateAndRollBoardSeason(game, {
      seasonIndex: 2,
      tier: 'division1',
      finish: 20,
      totalTeams: 20,
      clubIds: ['player'],
    })
    expect(game.roster.length).toBe(rosterCountBefore)
    const cap = boardEffectiveWageCap(game)!
    expect(worldWageBill(game)).toBeGreaterThan(cap)
    const freePlayer = game.freeStars[0]
    expect(checkWageCapForSigning(game, freePlayer).ok).toBe(false)
    // 阵容人数低于底线时豁免工资帽
    game.roster = game.roster.slice(0, MIN_SQUAD - 1)
    expect(checkWageCapForSigning(game, freePlayer).ok).toBe(true)
  })

  it('信任度 < 45 或上季 C/D 级时锁定「野心档」，并自动把已预选的野心档降级为基准档', () => {
    // 1. 仅信任度低于 45（哪怕上季无 C/D 级）即锁定野心档
    const lowConfGame = makeSeason2Game('division2', 'expected', 701)
    lowConfGame.board!.confidence = BOARD_AMBITIOUS_MIN_CONFIDENCE - 1
    expect(isAmbitiousAllowed(lowConfGame.board!.confidence, lowConfGame.board!.lastGrade)).toBe(false)
    expect(ambitiousLockReason(lowConfGame.board!.confidence, lowConfGame.board!.lastGrade)).toContain('信任度低于 45')
    const curBlocked = chooseBoardAmbition(lowConfGame, 'ambitious', { scope: 'current' })
    expect(curBlocked.ok).toBe(false)
    expect(curBlocked.error).toContain('野心档')
    expect(agentView(lowConfGame).board.ambitiousLocked).toBe(true)

    // 2. 信任度 >= 45 但上季评级为 C 级同样锁定野心档
    const gradeCGame = makeSeason2Game('division2', 'expected', 702)
    gradeCGame.board!.confidence = 55
    gradeCGame.board!.lastGrade = 'C'
    expect(isAmbitiousAllowed(55, 'C')).toBe(false)
    expect(chooseBoardAmbition(gradeCGame, 'ambitious', { scope: 'current' }).ok).toBe(false)
    expect(chooseBoardAmbition(gradeCGame, 'safe', { scope: 'current' }).ok).toBe(true)

    // 3. 休赛期预选校验、自动降级与换季兜底（以第 2 赛季末模拟 C 级收官、信任度仍 >= 45 为例）
    gradeCGame.board!.confidence = 65
    gradeCGame.board!.current!.leagueTarget = 10
    gradeCGame.board!.current!.cupTarget = 'qualified'
    gradeCGame.world!.seasonCups = makeTestCup('community', 'player', 'r16')
    gradeCGame.season.playerFinish = 13
    gradeCGame.season.finished = true
    gradeCGame.board!.pendingChoice = 'ambitious'
    gradeCGame.board!.pendingChoicesByTier = { division2: 'ambitious' }
    refreshOffseasonBoardPreview(gradeCGame)
    expect(gradeCGame.board!.offseasonPreview?.ambitiousLocked).toBe(true)
    expect(gradeCGame.board!.pendingChoice).toBe('expected')
    expect(gradeCGame.board!.pendingChoicesByTier?.division2).toBe('expected')
    expect(chooseBoardAmbition(gradeCGame, 'ambitious', { scope: 'offseason' }).ok).toBe(false)

    // 前端渲染锁定样式与禁用按钮
    setGame(gradeCGame)
    ui.clubTab = 'board'
    const html = renderClub()
    expect(html).toMatch(/class="board-opt\s+locked"/)
    expect(html).toContain('已锁定（不可选）')

    // 换季兜底：即使外部遗留 pendingChoice='ambitious'，也会强制回退为 expected
    gradeCGame.board!.pendingChoice = 'ambitious'
    gradeCGame.season.index = 3
    gradeCGame.season.finished = false
    const rolled = evaluateAndRollBoardSeason(gradeCGame, {
      seasonIndex: 2,
      tier: 'division2',
      finish: 13,
      totalTeams: 20,
      seasonCups: makeTestCup('community', 'player', 'r16'),
      clubIds: ['player'],
    })
    expect(rolled.evaluation?.grade).toBe('C')
    expect(rolled.mandate?.ambition).toBe('expected')
  })

  it('信任危机（信任度 < 40）时停发下赛季全部独立转会与设施预算，大幅下调工资帽，恢复后解禁', () => {
    expect(isBoardTrustCrisis(BOARD_CRISIS_CONFIDENCE - 1)).toBe(true)
    expect(isBoardTrustCrisis(BOARD_CRISIS_CONFIDENCE)).toBe(false)
    expect(confidenceBudgetMultiplier(BOARD_CRISIS_CONFIDENCE - 1, 'D')).toBe(0)
    expect(confidenceBudgetMultiplier(15, 'D')).toBe(0)
    expect(confidenceWageCapMultiplier(15, 'D')).toBe(0.60)

    const crisisGame = makeSeason2Game('division2', 'ambitious', 703)
    crisisGame.board!.confidence = 50
    crisisGame.board!.current!.leagueTarget = 2
    crisisGame.board!.current!.cupTarget = 'sf'
    crisisGame.season.index = 3
    crisisGame.season.tier = 'division2'
    const rollCrisis = evaluateAndRollBoardSeason(crisisGame, {
      seasonIndex: 2,
      tier: 'division2',
      finish: 19,
      totalTeams: 20,
      seasonCups: makeTestCup('community', 'player', 'none'),
      clubIds: ['player'],
    })
    expect(rollCrisis.evaluation?.grade).toBe('D')
    expect(crisisGame.board!.confidence).toBeLessThan(BOARD_CRISIS_CONFIDENCE)
    expect(rollCrisis.evaluation?.nextBudgetMultiplier).toBe(0)
    expect(rollCrisis.evaluation?.summary).toContain('信任危机停发下季独立预算')
    expect(rollCrisis.mandate?.initialTransferBudget).toBe(0)
    expect(rollCrisis.mandate?.transferBudget).toBe(0)
    expect(rollCrisis.mandate?.initialFacilityBudget).toBe(0)
    expect(rollCrisis.mandate?.facilityBudget).toBe(0)
    expect(rollCrisis.mandate?.initialWageCap).toBeLessThan(Math.round(BOARD_TIER_BASE.division2.wageCap * 0.72))
    expect(agentView(crisisGame).board.inTrustCrisis).toBe(true)

    setGame(crisisGame)
    ui.clubTab = 'board'
    expect(renderClub()).toContain('信任危机（信任度 &lt; 40）')

    // 下一季大超预期拿 S 级使信任度回升至 >= 40 后，独立预算恢复发放
    crisisGame.board!.confidence = 36
    crisisGame.board!.current!.leagueTarget = 12
    crisisGame.board!.current!.cupTarget = 'qualified'
    crisisGame.season.index = 4
    crisisGame.season.tier = 'division2'
    const rollRecover = evaluateAndRollBoardSeason(crisisGame, {
      seasonIndex: 3,
      tier: 'division2',
      finish: 1,
      totalTeams: 20,
      seasonCups: makeTestCup('community', 'player', 'champion'),
      clubIds: ['player'],
    })
    expect(crisisGame.board!.confidence).toBeGreaterThanOrEqual(BOARD_CRISIS_CONFIDENCE)
    expect(rollRecover.mandate!.initialTransferBudget).toBeGreaterThan(0)
    expect(rollRecover.mandate!.initialFacilityBudget).toBeGreaterThan(0)
  })

  it('跨级休赛期预览用真实阵容对比目标级别球队，且换季目标变化时在前 3 轮给出核对提醒', () => {
    const game = createWorldGame(202618)
    game.season.finished = true
    game.season.playerFinish = 1
    game.season.tier = 'division2'
    const clubId = 'd2n_05'
    const playerClub = game.world!.clubs.find((c) => c.id === 'player')!
    playerClub.squadKey = clubId
    // 抬高玩家全队属性，使其一阵战力远高于目标级别所有球队
    for (const p of game.roster) {
      for (const k of Object.keys(p.attrs) as (keyof typeof p.attrs)[]) {
        p.attrs[k] = 95
      }
    }
    const d1Div = game.world!.divisions.find((d) => d.tier === 'division1')!
    const teamsById = Object.fromEntries(
      (d1Div.clubIds ?? []).map((id) => [
        id,
        {
          ...structuredClone(game.aiTeams[0]),
          id,
        },
      ]),
    )

    // 传入 teamsById 时，跨级预览应直接评为第 1 名，而非旧版硬编码 powerRank=16
    const projected = estimateDivisionPowerRank(game, 'division1', teamsById)
    expect(projected.powerRank).toBe(1)
    expect(projected.totalClubs).toBe(d1Div.clubIds!.length)

    // 升级杯进行中的双情景预览应把一级联赛情景一同步评为第 1 名（野心档第 1 名）
    game.world!.seasonCups = {
      version: 1,
      seasonIndex: 1,
      qualificationRound: 6,
      createdAt: 1000,
      delayedLeagueRounds: [],
      cups: [{
        id: 'promotion',
        name: '升级杯',
        entrants: [clubId, 'c2', 'c3', 'c4', 'c5', 'c6'],
        dates: [1000, 2000],
        rounds: [
          { round: 1, kickoffAt: 1000, byes: [clubId], fixtures: [] },
          { round: 2, kickoffAt: 2000, stage: 'group', byes: [], fixtures: [{ id: 'g1', cupId: 'promotion', round: 2, stage: 'group', groupIndex: 0, homeId: clubId, awayId: 'c2', kickoffAt: 2000, played: false }] },
        ],
        groups: [{ index: 0, name: 'A 组', teamIds: [clubId, 'c2', 'c4'], table: [] }],
        promotedIds: [],
      }],
    }
    refreshOffseasonBoardPreview(game, clubId, teamsById)
    expect(game.board!.offseasonPreview?.promotionPowerRank).toBe(1)
    expect(game.board!.offseasonPreview?.promotionOptions?.find((o) => o.ambition === 'ambitious')?.leagueTarget).toBe(1)

    // 若休赛期预览时尚未拿到对手数据（兜底为前 12 名），换季进入精英后实测第 1 名：应记录 previewTargetBeforeRoll 并在 UI 提醒
    const shiftGame = structuredClone(game)
    shiftGame.board!.offseasonPreview = undefined
    refreshOffseasonBoardPreview(shiftGame, clubId)
    expect(ensureBoard(shiftGame).offseasonPreview?.promotionPowerRank).toBe(16)
    expect(chooseBoardAmbition(shiftGame, 'ambitious', { scope: 'offseason', tier: 'division1', clubId }).ok).toBe(true)
    shiftGame.season.index = 2
    shiftGame.season.tier = 'division1'
    shiftGame.season.round = 1
    shiftGame.season.finished = false
    d1Div.clubIds![0] = clubId
    shiftGame.world!.divisions.find((d) => d.tier === 'division1')!.clubIds![0] = clubId
    const rolled = evaluateAndRollBoardSeason(shiftGame, {
      seasonIndex: 1,
      tier: 'division2',
      finish: 1,
      totalTeams: 20,
      clubIds: [clubId, 'player'],
    }, teamsById)
    expect(rolled.mandate?.leagueTarget).toBe(1)
    expect(rolled.mandate?.previewTargetBeforeRoll).toEqual({
      powerRank: 16,
      leagueTarget: 12,
      cupTarget: 'r16',
    })

    setGame(shiftGame)
    ui.clubTab = 'board'
    expect(renderClub()).toContain('换季分完组后战力排位变化，开季目标已按新分区重算')
    expect(renderHome()).toContain('换季分完组后目标由前 12 名调整为前 1 名')

    // 玩家在第 1 轮改选档位后，变动提醒自动清除
    expect(chooseBoardAmbition(shiftGame, 'expected', { scope: 'current' }).ok).toBe(true)
    expect(shiftGame.board!.current!.previewTargetBeforeRoll).toBeUndefined()
  })

  it('修复考核评分边界（第 1 名双冠可评 S、前 3 拿第 2 可评 S、杯赛无硬性要求按 100% 联赛权重）与「未参赛」文案', () => {
    expect(BOARD_CUP_STAGE_LABELS.none).toBe('无硬性要求')
    expect(BOARD_CUP_ACTUAL_STAGE_LABELS.none).toBe('未参赛')

    // 1. 目标第 1 名 + 杯赛决赛：联赛+杯赛双冠王评 S；精准达标（联赛第 1 + 决赛）评 A
    const doubleGame = makeSeason2Game('division1', 'ambitious', 811)
    doubleGame.board!.current!.leagueTarget = 1
    doubleGame.board!.current!.cupTarget = 'final'
    doubleGame.season.index = 3
    const doubleRoll = evaluateAndRollBoardSeason(doubleGame, {
      seasonIndex: 2,
      tier: 'division1',
      finish: 1,
      totalTeams: 20,
      seasonCups: makeTestCup('league', 'player', 'champion'),
      clubIds: ['player'],
    })
    expect(doubleRoll.evaluation?.grade).toBe('S')

    const exactTopGame = makeSeason2Game('division1', 'ambitious', 812)
    exactTopGame.board!.current!.leagueTarget = 1
    exactTopGame.board!.current!.cupTarget = 'final'
    exactTopGame.season.index = 3
    const exactTopRoll = evaluateAndRollBoardSeason(exactTopGame, {
      seasonIndex: 2,
      tier: 'division1',
      finish: 1,
      totalTeams: 20,
      seasonCups: makeTestCup('league', 'player', 'final'),
      clubIds: ['player'],
    })
    expect(exactTopRoll.evaluation?.grade).toBe('A')

    // 2. 目标前 3 + 杯赛 4 强：实际联赛第 2 + 杯赛决赛（双双超额）应评 S
    const top3Game = makeSeason2Game('division2', 'expected', 813)
    top3Game.board!.current!.leagueTarget = 3
    top3Game.board!.current!.cupTarget = 'sf'
    top3Game.season.index = 3
    const top3Roll = evaluateAndRollBoardSeason(top3Game, {
      seasonIndex: 2,
      tier: 'division2',
      finish: 2,
      totalTeams: 20,
      seasonCups: makeTestCup('community', 'player', 'final'),
      clubIds: ['player'],
    })
    expect(top3Roll.evaluation?.grade).toBe('S')

    // 3. 目标前 3 + 社区杯无硬性要求：实际第 2 + 未参赛不应被杯赛权重稀释，且文案必须显示「未参赛」而非「无硬性要求」
    const noCupReqGame = makeSeason2Game('division2', 'expected', 814)
    noCupReqGame.board!.current!.leagueTarget = 3
    noCupReqGame.board!.current!.cupTarget = 'none'
    noCupReqGame.season.index = 3
    const noCupReqRoll = evaluateAndRollBoardSeason(noCupReqGame, {
      seasonIndex: 2,
      tier: 'division2',
      finish: 2,
      totalTeams: 20,
      seasonCups: makeTestCup('community', 'player', 'none'),
      clubIds: ['player'],
    })
    expect(noCupReqRoll.evaluation?.grade).toBe('S')
    expect(noCupReqRoll.evaluation?.summary).toContain('目标「无硬性要求」实际「未参赛」')

    // 前端历史表与当前进度均把 cupActual='none' 渲染为「未参赛」
    noCupReqGame.world!.seasonCups = makeTestCup('community', 'player', 'none')
    noCupReqGame.board!.current!.cupTarget = 'none'
    setGame(noCupReqGame)
    ui.clubTab = 'board'
    const html = renderClub()
    expect(html).toContain('联赛目标（权重 100%）')
    expect(html).toContain('当前进度：未参赛')
    expect(html).toContain('社区杯 无硬性要求 / <b>未参赛</b>')

    // 4. 目标前 14 + 杯赛无硬性要求：仅超 1 名（第 13）未参赛评 A；加杯赛 16 强评 S；惨败第 18 未参赛评 D（不虚抬）
    const midA = makeSeason2Game('division2', 'safe', 815)
    midA.board!.current!.leagueTarget = 14
    midA.board!.current!.cupTarget = 'none'
    midA.season.index = 3
    expect(evaluateAndRollBoardSeason(midA, {
      seasonIndex: 2, tier: 'division2', finish: 13, totalTeams: 20,
      seasonCups: makeTestCup('community', 'player', 'none'), clubIds: ['player'],
    }).evaluation?.grade).toBe('A')

    const midS = makeSeason2Game('division2', 'safe', 816)
    midS.board!.current!.leagueTarget = 14
    midS.board!.current!.cupTarget = 'none'
    midS.season.index = 3
    expect(evaluateAndRollBoardSeason(midS, {
      seasonIndex: 2, tier: 'division2', finish: 13, totalTeams: 20,
      seasonCups: makeTestCup('community', 'player', 'r16'), clubIds: ['player'],
    }).evaluation?.grade).toBe('S')

    const midD = makeSeason2Game('division2', 'safe', 817)
    midD.board!.current!.leagueTarget = 14
    midD.board!.current!.cupTarget = 'none'
    midD.season.index = 3
    expect(evaluateAndRollBoardSeason(midD, {
      seasonIndex: 2, tier: 'division2', finish: 18, totalTeams: 20,
      seasonCups: makeTestCup('community', 'player', 'none'), clubIds: ['player'],
    }).evaluation?.grade).toBe('D')
  })
})

describe('Agent API 与前端 UI 渲染', () => {
  it('Agent state 暴露完整 board 视图，且支持 board_choose_ambition 与 board_adjust_budget', () => {
    const game = makeSeason2Game('division2', 'expected', 444)
    const view = agentView(game)
    expect(view.board.active).toBe(true)
    expect(view.board.confidence).toBe(BOARD_INITIAL_CONFIDENCE)
    expect(view.board.current?.transferBudget).toBe(game.board!.current!.transferBudget)
    expect(view.board.current?.sliderBounds).toBeTruthy()

    const switched = applyAgentAction(game, { action: 'board_choose_ambition', ambition: 'ambitious', scope: 'current' })
    expect(switched.ok).toBe(true)
    expect(game.board!.current!.ambition).toBe('ambitious')

    const slid = applyAgentAction(game, { action: 'board_adjust_budget', transferDelta: -38_000 })
    expect(slid.ok).toBe(true)
    expect(game.board!.current!.sliderShift).toBe(-38_000)

    const invalid = applyAgentAction(game, { action: 'board_choose_ambition', ambition: 'invalid' })
    expect(invalid.ok).toBe(false)
  })

  it('俱乐部「董事会」页签与转会页预算条正常渲染（含滑块与休赛期预选卡片）', () => {
    const game = makeSeason2Game('division2', 'expected', 555)
    setGame(game)
    ui.clubTab = 'board'
    const clubHtml = renderClub()
    expect(clubHtml).toContain('董事会信任度与政策')
    expect(clubHtml).toContain('board-budget-slider')
    expect(clubHtml).toContain('独立设施预算')
    expect(clubHtml).toContain('历年董事会考核')

    ui.clubTab = 'facilities'
    const facHtml = renderClub()
    expect(facHtml).toContain('本赛季独立设施预算')

    ui.transferTab = 'market'
    const transferHtml = renderTransfer()
    expect(transferHtml).toContain('board-budget-strip')
    expect(transferHtml).toContain('可用转会预算')

    // 休赛期预览视图
    game.season.finished = true
    refreshOffseasonBoardPreview(game)
    ui.clubTab = 'board'
    const offHtml = renderClub()
    expect(offHtml).toContain('休赛期通知')
    expect(offHtml).toContain('稳妥档')
    expect(offHtml).toContain('野心档')
  })
})

const servers: AppServer[] = []
const dirs: string[] = []
afterEach(() => {
  while (servers.length) servers.pop()!.close()
  while (dirs.length) fs.rmSync(dirs.pop()!, { recursive: true, force: true })
})

async function startServer() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-board-'))
  dirs.push(dataDir)
  const app = createAppServer({ dataDir, staticDir: path.resolve('dist'), tickMs: 0 })
  servers.push(app)
  await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve))
  return `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
}

describe('联机服务器董事会接口与权威防篡改', () => {
  it('/api/club/upgrade、/api/board/choose、/api/board/slider 与 PUT /api/game 权威保护生效', async () => {
    const base = await startServer()
    const reg = await (await fetch(`${base}/api/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'boardboss', password: 'secret123' }),
    })).json() as { token: string; game: GameState; revision: number }
    const headers = { Authorization: `Bearer ${reg.token}`, 'Content-Type': 'application/json' }

    // 第 1 赛季 /api/club/upgrade 正常升级设施（普通模式返回完整 game，精简模式 X-FM-Slim: 1 返回轻量 patch）
    const up = await fetch(`${base}/api/club/upgrade`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ facilityId: 'medical' }),
    })
    expect(up.status).toBe(200)
    const upBody = await up.json() as { game: GameState; revision: number }
    expect(upBody.game.economy!.medical).toBe(2)

    const upSlim = await fetch(`${base}/api/club/upgrade`, {
      method: 'POST',
      headers: { ...headers, 'X-FM-Slim': '1' },
      body: JSON.stringify({ facilityId: 'medical' }),
    })
    expect(upSlim.status).toBe(200)
    const upSlimBody = await upSlim.json() as { ok: boolean; revision: number; patch?: { economy?: { medical: number } }; game?: unknown }
    expect(upSlimBody.ok).toBe(true)
    expect(upSlimBody.game).toBeUndefined()
    expect(upSlimBody.patch?.economy?.medical).toBe(3)
    upBody.revision = upSlimBody.revision
    upBody.game.economy!.medical = 3

    // 第 1 赛季常规赛未结束时，/api/board/slider 与 /api/board/choose 应返回 400（而非崩溃）
    const sliderEarly = await fetch(`${base}/api/board/slider`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ transferDelta: -38_000 }),
    })
    expect(sliderEarly.status).toBe(400)

    const chooseEarly = await fetch(`${base}/api/board/choose`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ ambition: 'ambitious', scope: 'offseason' }),
    })
    expect(chooseEarly.status).toBe(400)

    const focusInvalid = await fetch(`${base}/api/board/choose`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ focus: 'invalid' }),
    })
    expect(focusInvalid.status).toBe(400)

    const focusEarly = await fetch(`${base}/api/board/choose`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ focus: 'cup', scope: 'current' }),
    })
    expect(focusEarly.status).toBe(400)

    // PUT /api/game 篡改 game.board 不会覆盖服务器权威状态
    const tampered = structuredClone(upBody.game)
    tampered.board = {
      version: 1,
      confidence: 100,
      history: [],
    }
    const put = await fetch(`${base}/api/game`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ game: tampered, baseRevision: upBody.revision }),
    })
    expect(put.status).toBe(200)
    const reloaded = await (await fetch(`${base}/api/game`, { headers })).json() as { game: GameState; revision: number }
    expect(reloaded.game.board?.confidence ?? 60).not.toBe(100)

    // PUT /api/game 不允许旧页面（stageVersion 过低或建筑阶段低于服务端）回退已升级的设施
    const staleVersion = structuredClone(reloaded.game)
    staleVersion.economy = { ...staleVersion.economy!, stageVersion: 3, medical: 1 }
    const staleRes = await fetch(`${base}/api/game`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ game: staleVersion, baseRevision: reloaded.revision }),
    })
    expect(staleRes.status).toBe(409)

    const droppedFacility = structuredClone(reloaded.game)
    droppedFacility.economy = { ...droppedFacility.economy!, medical: 1 }
    const dropRes = await fetch(`${base}/api/game`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ game: droppedFacility, baseRevision: reloaded.revision }),
    })
    expect(dropRes.status).toBe(409)

    const afterReject = await (await fetch(`${base}/api/game`, { headers })).json() as { game: GameState }
    expect(afterReject.game.economy?.medical).toBe(3)
    expect(afterReject.game.economy?.stageVersion).toBe(4)

    // Agent API /api/agent/state 包含 board 视图
    const tok = await (await fetch(`${base}/api/agent/token`, { method: 'POST', headers })).json() as { token: string }
    const agentRes = await fetch(`${base}/api/agent/state`, {
      headers: { Authorization: `Bearer ${tok.token}` },
    })
    expect(agentRes.status).toBe(200)
    const agentBody = await agentRes.json() as { game: { board: { confidence: number; active: boolean } } }
    expect(agentBody.game.board.confidence).toBe(BOARD_INITIAL_CONFIDENCE)
    expect(agentBody.game.board.active).toBe(false)
  })
})

function makeCrossCup(
  clubId: string,
  reached: 'none' | 'qualified' | 'r16' | 'qf' | 'sf' | 'final' | 'champion',
): SeasonCups['cups'][number] {
  const fillers = Array.from({ length: 32 }, (_, idx) => `x${idx + 1}`)
  const entrants = reached === 'none' ? fillers : [clubId, ...fillers.slice(0, 31)]
  const rounds: SeasonCups['cups'][number]['rounds'] = []
  // 模拟新版 8×4 小组赛（3 轮，每轮 16 场）
  for (let gr = 1; gr <= 3; gr++) {
    rounds.push({
      round: gr,
      kickoffAt: gr * 1000,
      stage: 'group',
      byes: [],
      fixtures: Array.from({ length: 16 }, (_, idx) => ({
        id: `cross-g${gr}-${idx}`,
        cupId: 'cross',
        round: gr,
        stage: 'group',
        groupIndex: Math.floor(idx / 2),
        homeId: entrants[idx * 2],
        awayId: entrants[idx * 2 + 1],
        kickoffAt: gr * 1000,
        played: true,
        score: { home: 2, away: 1 },
      })),
    })
  }
  const addTwoLeg = (roundBase: number, count: number) => {
    for (const leg of [1, 2] as const) {
      rounds.push({
        round: roundBase + leg - 1,
        kickoffAt: (roundBase + leg) * 1000,
        stage: 'knockout',
        leg,
        byes: [],
        fixtures: Array.from({ length: count }, (_, idx) => ({
          id: `cross-r${roundBase}-l${leg}-${idx}`,
          cupId: 'cross',
          round: roundBase + leg - 1,
          stage: 'knockout',
          leg,
          homeId: idx === 0 ? (leg === 1 ? clubId : `opp-${roundBase}`) : `k${roundBase}-${idx}a`,
          awayId: idx === 0 ? (leg === 1 ? `opp-${roundBase}` : clubId) : `k${roundBase}-${idx}b`,
          kickoffAt: (roundBase + leg) * 1000,
          played: true,
          score: { home: 2, away: 1 },
          ...(leg === 2 ? { winnerId: idx === 0 ? clubId : `k${roundBase}-${idx}a` } : {}),
        })),
      })
    }
  }
  if (['r16', 'qf', 'sf', 'final', 'champion'].includes(reached)) addTwoLeg(4, 8)
  if (['qf', 'sf', 'final', 'champion'].includes(reached)) addTwoLeg(6, 4)
  if (['sf', 'final', 'champion'].includes(reached)) addTwoLeg(8, 2)
  if (['final', 'champion'].includes(reached)) {
    rounds.push({
      round: 10,
      kickoffAt: 10_000,
      stage: 'knockout',
      byes: [],
      fixtures: [{
        id: 'cross-final',
        cupId: 'cross',
        round: 10,
        stage: 'knockout',
        homeId: clubId,
        awayId: 'opp-final',
        kickoffAt: 10_000,
        played: true,
        score: { home: reached === 'champion' ? 2 : 0, away: reached === 'champion' ? 0 : 2 },
        winnerId: reached === 'champion' ? clubId : 'opp-final',
      }],
    })
  }
  return {
    id: 'cross',
    name: '星联杯',
    entrants,
    dates: rounds.map((r) => r.kickoffAt),
    rounds,
    crossFormatVersion: 1,
    ...(reached === 'champion' ? { championId: clubId } : { championId: 'opp-final' }),
  }
}

describe('星联杯纳入董事会评分与梯度优化', () => {
  it('evaluateClubCupStage 精准识别新版 8×4 小组赛 + 两回合淘汰赛星联杯全部阶段', () => {
    const wrap = (cup: SeasonCups['cups'][number]): SeasonCups => ({
      version: 1,
      seasonIndex: 4,
      qualificationRound: 6,
      createdAt: 1000,
      delayedLeagueRounds: [],
      cups: [cup],
    })
    expect(evaluateClubCupStage(wrap(makeCrossCup('player', 'none')), ['player'], 'cross')).toEqual({ stage: 'none', cupPresent: true })
    expect(evaluateClubCupStage(wrap(makeCrossCup('player', 'qualified')), ['player'], 'cross')).toEqual({ stage: 'qualified', cupPresent: true })
    expect(evaluateClubCupStage(wrap(makeCrossCup('player', 'r16')), ['player'], 'cross')).toEqual({ stage: 'r16', cupPresent: true })
    expect(evaluateClubCupStage(wrap(makeCrossCup('player', 'qf')), ['player'], 'cross')).toEqual({ stage: 'qf', cupPresent: true })
    expect(evaluateClubCupStage(wrap(makeCrossCup('player', 'sf')), ['player'], 'cross')).toEqual({ stage: 'sf', cupPresent: true })
    expect(evaluateClubCupStage(wrap(makeCrossCup('player', 'final')), ['player'], 'cross')).toEqual({ stage: 'final', cupPresent: true })
    expect(evaluateClubCupStage(wrap(makeCrossCup('player', 'champion')), ['player'], 'cross')).toEqual({ stage: 'champion', cupPresent: true })
  })

  it('冠联球队夺得星联杯冠军可挽救联赛波动（原 C 级升为 A 级，且休赛期预演与正式结算一致）', () => {
    const game = makeSeason2Game('champions', 'ambitious', 9101)
    game.board!.confidence = 100
    game.board!.current!.leagueTarget = 3
    game.board!.current!.cupTarget = 'sf'
    const baseCup = makeTestCup('champions', 'player', 'sf')
    const cupsWithCross: SeasonCups = {
      ...baseCup,
      cups: [...baseCup.cups, makeCrossCup('player', 'champion')],
    }
    game.world!.seasonCups = cupsWithCross
    game.season.finished = true
    game.season.playerFinish = 8

    // 休赛期只读预演应已计入星联杯冠军加分：评 A，不锁定野心档
    const preview = previewSeasonEvaluation(game, cupsWithCross)
    expect(preview?.grade).toBe('A')
    expect(preview?.crossCupActual).toBe('champion')
    expect(preview?.crossCupBonus).toBe(crossCupScoreBonus('champions', 'champion'))
    expect(preview?.summary).toContain('星联杯「夺得冠军」（荣誉加分 +40）')
    refreshOffseasonBoardPreview(game)
    expect(game.board!.offseasonPreview?.ambitiousLocked).toBe(false)

    // 正式换季考核与预演一致，并写入 history
    game.season.index = 3
    game.season.finished = false
    const rolled = evaluateAndRollBoardSeason(game, {
      seasonIndex: 2,
      tier: 'champions',
      finish: 8,
      totalTeams: 20,
      seasonCups: cupsWithCross,
      clubIds: ['player'],
    })
    expect(rolled.evaluation?.grade).toBe('A')
    expect(rolled.evaluation?.bonusPaid).toBe(game.board!.history[0].bonusPaid)
    expect(rolled.evaluation?.bonusPaid).toBeGreaterThan(0)
    expect(rolled.evaluation?.crossCupActual).toBe('champion')
    expect(rolled.evaluation?.crossCupBonus).toBe(0.4)

    // UI 与 Agent state 正确展示星联杯荣誉加分卡片与历史考核列
    game.world!.seasonCups = cupsWithCross
    setGame(game)
    ui.clubTab = 'board'
    const html = renderClub()
    expect(html).toContain('星联杯（荣誉加分 · 不扣分）')
    expect(html).toContain('当前评分加成 +40 分')
    expect(html).toContain('星联杯 <b>夺得冠军</b>')
    const view = agentView(game)
    expect(view.board.current?.crossCupStage).toBe('champion')
    expect(view.board.current?.crossCupBonus).toBe(0.4)
    expect(view.board.history[0]?.crossCupActual).toBe('champion')
  })

  it('精英/先锋跨级星联杯享更高下克上加分，冠联小组出局不白送分，降级队双冠仍守住不可评 A/S 底线', () => {
    // 1. 精英双达标 + 星联杯 8 强 → S
    const d1 = makeSeason2Game('division1', 'expected', 9102)
    d1.board!.current!.leagueTarget = 6
    d1.board!.current!.cupTarget = 'qf'
    d1.season.index = 3
    const d1Cups: SeasonCups = {
      ...makeTestCup('league', 'player', 'qf'),
      cups: [...makeTestCup('league', 'player', 'qf').cups, makeCrossCup('player', 'qf')],
    }
    const d1Roll = evaluateAndRollBoardSeason(d1, {
      seasonIndex: 2, tier: 'division1', finish: 6, totalTeams: 20, seasonCups: d1Cups, clubIds: ['player'],
    })
    expect(d1Roll.evaluation?.grade).toBe('S')
    expect(d1Roll.evaluation?.crossCupBonus).toBe(0.14)

    // 2. 先锋双达标 + 星联杯 16 强 → S
    const d2 = makeSeason2Game('division2', 'expected', 9103)
    d2.board!.current!.leagueTarget = 8
    d2.board!.current!.cupTarget = 'r16'
    d2.season.index = 3
    const d2Cups: SeasonCups = {
      ...makeTestCup('community', 'player', 'r16'),
      cups: [...makeTestCup('community', 'player', 'r16').cups, makeCrossCup('player', 'r16')],
    }
    const d2Roll = evaluateAndRollBoardSeason(d2, {
      seasonIndex: 2, tier: 'division2', finish: 8, totalTeams: 20, seasonCups: d2Cups, clubIds: ['player'],
    })
    expect(d2Roll.evaluation?.grade).toBe('S')
    expect(d2Roll.evaluation?.crossCupBonus).toBe(0.12)

    // 3. 冠联全员参赛，小组出局不加分（精确达标联赛第 1 + 冠军杯决赛仍评 A，不白送 S）
    const cGroup = makeSeason2Game('champions', 'ambitious', 9104)
    cGroup.board!.current!.leagueTarget = 1
    cGroup.board!.current!.cupTarget = 'final'
    cGroup.season.index = 3
    const cGroupCups: SeasonCups = {
      ...makeTestCup('champions', 'player', 'final'),
      cups: [...makeTestCup('champions', 'player', 'final').cups, makeCrossCup('player', 'qualified')],
    }
    const cGroupRoll = evaluateAndRollBoardSeason(cGroup, {
      seasonIndex: 2, tier: 'champions', finish: 1, totalTeams: 20, seasonCups: cGroupCups, clubIds: ['player'],
    })
    expect(cGroupRoll.evaluation?.grade).toBe('A')
    expect(cGroupRoll.evaluation?.crossCupBonus).toBe(0)

    // 4. 降级底线守恒：精英队惨遭降级（第 19 名），即便联盟杯+星联杯双冠最高也仅 B 级（不发奖金、扣信任度）
    const rel = makeSeason2Game('division1', 'expected', 9105)
    rel.board!.current!.leagueTarget = 10
    rel.board!.current!.cupTarget = 'r16'
    rel.season.index = 3
    const relCups: SeasonCups = {
      ...makeTestCup('league', 'player', 'champion'),
      cups: [...makeTestCup('league', 'player', 'champion').cups, makeCrossCup('player', 'champion')],
    }
    const relRoll = evaluateAndRollBoardSeason(rel, {
      seasonIndex: 2, tier: 'division1', finish: 19, totalTeams: 20, seasonCups: relCups, clubIds: ['player'],
    })
    expect(relRoll.evaluation?.grade).toBe('B')
    expect(relRoll.evaluation?.bonusPaid).toBe(0)
    expect(relRoll.evaluation!.confidenceAfter).toBeLessThan(relRoll.evaluation!.confidenceBefore)

    // 5. 评分梯度优化：联赛仅差 1 名（前 5 实得第 6）+ 杯赛仅差 1 轮（4 强实得 8 强）→ B · 基本及格（不再误判 C 级锁野心档）
    const nearMiss = makeSeason2Game('division1', 'expected', 9106)
    nearMiss.board!.current!.leagueTarget = 5
    nearMiss.board!.current!.cupTarget = 'sf'
    nearMiss.season.index = 3
    const nearRoll = evaluateAndRollBoardSeason(nearMiss, {
      seasonIndex: 2, tier: 'division1', finish: 6, totalTeams: 20,
      seasonCups: makeTestCup('league', 'player', 'qf'), clubIds: ['player'],
    })
    expect(nearRoll.evaluation?.grade).toBe('B')
  })

  it('玩家可选择考核重心（均衡 70/30、联赛优先 85/15、杯赛优先 50/50）：显著改变评分权重，第 7 轮锁定，降级底线守恒', () => {
    // 1. 联赛优先（85/15）：联赛稳达标（第 5 / 前 5）但杯赛差 1 轮（8 强 / 4 强）→ 均衡下 0.865(B)，联赛优先下 0.9325(A)
    const leaguePref = makeSeason2Game('division1', 'expected', 9201)
    leaguePref.board!.current!.leagueTarget = 5
    leaguePref.board!.current!.cupTarget = 'sf'
    expect(chooseBoardFocus(leaguePref, 'league', { scope: 'current' })).toEqual({ ok: true })
    expect(leaguePref.board!.current!.focus).toBe('league')
    leaguePref.season.index = 3
    const leagueRoll = evaluateAndRollBoardSeason(leaguePref, {
      seasonIndex: 2, tier: 'division1', finish: 5, totalTeams: 20,
      seasonCups: makeTestCup('league', 'player', 'qf'), clubIds: ['player'],
    })
    expect(leagueRoll.evaluation?.grade).toBe('A')
    expect(leagueRoll.evaluation?.focus).toBe('league')
    expect(leagueRoll.evaluation?.summary).toContain('【联赛优先】')

    // 2. 杯赛优先（50/50，星联杯 ×1.25）：冠联联赛第 8（前 3）+ 冠军杯 4 强 + 星联杯冠军 → 均衡下 A(0.91)，杯赛优先下 S(1.15)
    const cupPref = makeSeason2Game('champions', 'ambitious', 9202)
    cupPref.board!.current!.leagueTarget = 3
    cupPref.board!.current!.cupTarget = 'sf'
    expect(chooseBoardFocus(cupPref, 'cup', { scope: 'current' })).toEqual({ ok: true })
    const cupSet: SeasonCups = {
      ...makeTestCup('champions', 'player', 'sf'),
      cups: [...makeTestCup('champions', 'player', 'sf').cups, makeCrossCup('player', 'champion')],
    }
    cupPref.world!.seasonCups = cupSet
    // 验证前端卡片权重与星联杯倍率实时同步、Agent 暴露权重
    setGame(cupPref)
    ui.clubTab = 'board'
    const html = renderClub()
    expect(html).toContain('联赛目标（权重 50%）')
    expect(html).toContain('冠军杯目标（权重 50%）')
    expect(html).toContain('星联杯（荣誉加分 ×1.25 · 不扣分）')
    expect(html).toContain('当前评分加成 +50 分')
    expect(html).toContain('data-action="board-choose-focus"')
    const view = agentView(cupPref)
    expect(view.board.current?.focus).toBe('cup')
    expect(view.board.current?.leagueWeight).toBe(0.5)
    expect(view.board.current?.cupWeight).toBe(0.5)
    expect(view.board.current?.cupBonusMultiplier).toBe(1.25)
    expect(view.board.current?.crossCupBonus).toBe(0.5)

    cupPref.season.index = 3
    const cupRoll = evaluateAndRollBoardSeason(cupPref, {
      seasonIndex: 2, tier: 'champions', finish: 8, totalTeams: 20, seasonCups: cupSet, clubIds: ['player'],
    })
    expect(cupRoll.evaluation?.grade).toBe('S')
    expect(cupRoll.evaluation?.focus).toBe('cup')
    expect(cupRoll.evaluation?.crossCupBonus).toBe(0.5)
    expect(cupRoll.evaluation?.summary).toContain('【杯赛优先】')

    // 3. 降级底线守恒：即便选了杯赛优先（50/50）且国内杯赛+星联杯双冠，降级队仍止步 B 级（绝不评 A/S）
    const relCup = makeSeason2Game('division1', 'expected', 9203)
    relCup.board!.current!.leagueTarget = 10
    relCup.board!.current!.cupTarget = 'r16'
    expect(chooseBoardFocus(relCup, 'cup', { scope: 'current' }).ok).toBe(true)
    const relCups: SeasonCups = {
      ...makeTestCup('league', 'player', 'champion'),
      cups: [...makeTestCup('league', 'player', 'champion').cups, makeCrossCup('player', 'champion')],
    }
    relCup.season.index = 3
    const relRoll = evaluateAndRollBoardSeason(relCup, {
      seasonIndex: 2, tier: 'division1', finish: 19, totalTeams: 20, seasonCups: relCups, clubIds: ['player'],
    })
    expect(relRoll.evaluation?.grade).toBe('B')
    expect(relRoll.evaluation?.bonusPaid).toBe(0)

    // 4. 第 7 轮锁定后不可马后炮改重心；休赛期预选重心可在换季后生效；Agent board_choose_focus 生效
    const lockGame = makeSeason2Game('division2', 'expected', 9204)
    expect(applyAgentAction(lockGame, { action: 'board_choose_focus', focus: 'cup', scope: 'current' }).ok).toBe(true)
    expect(lockGame.board!.current!.focus).toBe('cup')
    lockGame.season.round = BOARD_CHOICE_MAX_ROUND + 1
    expect(chooseBoardFocus(lockGame, 'league', { scope: 'current' }).ok).toBe(false)
    expect(lockGame.board!.current!.focus).toBe('cup')

    // 休赛期预选 league → 换季后自动继承到新 mandate
    lockGame.season.finished = true
    lockGame.season.playerFinish = 10
    refreshOffseasonBoardPreview(lockGame)
    expect(chooseBoardFocus(lockGame, 'league', { scope: 'offseason' }).ok).toBe(true)
    expect(lockGame.board!.pendingFocus).toBe('league')
    lockGame.season.index = 3
    lockGame.season.finished = false
    const rolledNext = evaluateAndRollBoardSeason(lockGame, {
      seasonIndex: 2, tier: 'division2', finish: 10, totalTeams: 20, clubIds: ['player'],
    })
    expect(rolledNext.mandate?.focus).toBe('league')
    expect(lockGame.board!.pendingFocus).toBeUndefined()
  })

  it('董事会转会预算全面覆盖周薪、分期欠款、教练组合同与球探支出（优先扣转会预算，不足扣余额并遵守竞拍占用）', () => {
    const g = makeSeason2Game('champions', 'expected', 9301)
    g.season.index = 7
    if (g.world) g.world.seasonIndex = 7
    g.board!.current!.seasonIndex = 7
    g.board!.current!.transferBudget = 5_000_000
    g.economy!.balance = 100_000

    // 1. 每轮周薪优先消耗转会预算，不动余额
    const paidWage = payClubWageBill(g, 300_000)
    expect(paidWage).toBe(300_000)
    expect(g.board!.current!.transferBudget).toBe(4_700_000)
    expect(g.economy!.balance).toBe(100_000)

    // 2. 手动补发欠薪优先消耗转会预算，且受竞拍占用保护
    g.economy!.wageArrears = 500_000
    expect(payWageArrears(g, 4_500_000).ok).toBe(false)
    expect(payWageArrears(g, 0).ok).toBe(true)
    expect(g.economy!.wageArrears).toBeUndefined()
    expect(g.board!.current!.transferBudget).toBe(4_200_000)
    expect(g.economy!.balance).toBe(100_000)

    // 3. 转会分期欠款还清优先消耗转会预算
    g.economy!.transferDebtArrears = 600_000
    expect(payTransferDebtArrears(g, 4_000_000).ok).toBe(false)
    expect(payTransferDebtArrears(g, 0).ok).toBe(true)
    expect(g.economy!.transferDebtArrears).toBeUndefined()
    expect(g.board!.current!.transferBudget).toBe(3_600_000)
    expect(g.economy!.balance).toBe(100_000)

    // 4. 换季分期付款优先消耗转会预算
    g.transferLedger = {
      activeLoans: [],
      preContracts: [],
      installmentsOut: [{
        id: 'inst-1', playerId: 'p001', playerName: '测试', toClubId: 'ai_01', toClubName: '对手',
        perSeason: 400_000, remainingSeasons: 1,
      }],
      installmentsIn: [],
      sellOnClauses: [],
      addOnsPending: [],
    }
    settleSeasonTransferLedger({ game: g, nextSeasonIndex: 7, aiTeams: [] })
    expect(g.economy!.transferDebtArrears ?? 0).toBe(0)
    expect(g.board!.current!.transferBudget).toBe(3_200_000)
    expect(g.economy!.balance).toBe(100_000)

    // 5. 教练组签约/续约/跨季年薪/解约优先消耗转会预算
    ensureStaffMarket(g)
    const cand = g.staff!.market[0]
    const hireCost = cand.signingFee + cand.seasonSalary
    const tbBeforeHire = g.board!.current!.transferBudget
    const hireRes = hireClubStaff(g, cand.id)
    expect(hireRes.ok).toBe(true)
    expect(g.board!.current!.transferBudget).toBe(tbBeforeHire - hireCost)
    expect(g.economy!.balance).toBe(100_000)

    const renewRes = renewClubStaff(g, cand.role)
    expect(renewRes.ok).toBe(true)
    g.staff!.slots[cand.role]!.paidThroughSeason = 6
    const settleRes = settleStaffSeasonSalaries(g, 7)
    expect(settleRes.charged).toBe(cand.seasonSalary)
    const dismissRes = dismissClubStaff(g, cand.role)
    expect(dismissRes.ok).toBe(true)
    expect(g.economy!.balance).toBe(100_000)

    // 6. 青训球探大区二次切换收费优先消耗转会预算
    g.youth = { ...g.youth!, scoutRegion: 'balanced', scoutRegionFreeSeason: 7 }
    const tbBeforeRegion = g.board!.current!.transferBudget
    const regionRes = setYouthScoutRegion(g, 'south_america')
    expect(regionRes.ok).toBe(true)
    if (regionRes.ok) {
      expect(regionRes.cost).toBeGreaterThan(0)
      expect(g.board!.current!.transferBudget).toBe(tbBeforeRegion - regionRes.cost)
      expect(g.economy!.balance).toBe(100_000)
    }

    // 7. 球探考察优先消耗转会预算；超出转会预算时自动从余额扣差额（4 级球探费高于 5,000）
    g.board!.current!.transferBudget = 5_000
    g.economy!.balance = 100_000
    const targetPlayer = g.aiTeams[0].players[0]
    const scoutRes = startScouting(g, targetPlayer, { source: 'club', clubId: g.aiTeams[0].id }, 4, Date.now())
    expect(scoutRes.ok).toBe(true)
    expect(g.board!.current!.transferBudget).toBe(0)
    expect(g.economy!.balance).toBeLessThan(100_000)
  })
})
