import { describe, expect, it } from 'vitest'
import { buildBoardGoalOptions, confidenceBudgetMultiplier, ensureBoard, waiveBoardBudgetMultiplierPenalty } from '../src/game/board.ts'
import { createInitialGame } from '../src/game/state.ts'
import type { BoardEvaluation, BoardSeasonMandate, GameState } from '../src/game/types.ts'

function penalizedGame(seed: number, confidence: number, grade: 'B' | 'C' | 'D', ambition: 'safe' | 'expected' | 'ambitious' = 'expected'): GameState {
  const game = createInitialGame(seed)
  const board = ensureBoard(game)
  const mul = confidenceBudgetMultiplier(confidence, grade)
  const options = buildBoardGoalOptions('division2', 10, 20, confidence, grade)
  const picked = options.find((option) => option.ambition === ambition)!
  const mandate: BoardSeasonMandate = {
    seasonIndex: 3, tier: 'division2', powerRank: 10, totalClubs: 20, ambition,
    leagueTarget: picked.leagueTarget, cupId: picked.cupId, cupTarget: picked.cupTarget,
    initialTransferBudget: picked.transferGrant, transferBudget: picked.transferGrant - 100_000,
    initialFacilityBudget: picked.facilityGrant, facilityBudget: picked.facilityGrant,
    initialWageCap: picked.wageCap, wageCap: picked.wageCap, retentionRate: 0.75, sliderShift: 0,
    meetBonus: picked.meetBonus, exceedBonus: picked.exceedBonus, locked: false, options,
  }
  const entry: BoardEvaluation = {
    seasonIndex: 2, tier: 'division2', ambition, leagueTarget: 8, leagueActual: 17, cupId: picked.cupId,
    cupTarget: picked.cupTarget, cupActual: 'none', grade, confidenceBefore: 60, confidenceAfter: confidence,
    bonusPaid: 0, nextBudgetMultiplier: mul,
    summary: `联赛目标前 8 实得第 17 名 → ${grade}（信任度 60→${confidence}，下季预算倍率 ${Math.round(mul * 100)}%）`,
  }
  board.confidence = confidence
  board.lastGrade = grade
  board.current = mandate
  board.history = [entry]
  return game
}

describe('董事会下季预算倍率一次性免罚', () => {
  it('把被压低的倍率按 100% 记录并补足当前赛季预算，幂等且只补不扣', () => {
    const game = penalizedGame(3001, 40, 'D')
    const before = structuredClone(game.board!)
    const originalMul = before.history[0]!.nextBudgetMultiplier
    expect(originalMul).toBeLessThan(1)

    expect(waiveBoardBudgetMultiplierPenalty(game)).toBe(true)
    const board = game.board!
    const entry = board.history[0]!
    expect(entry.nextBudgetMultiplier).toBe(1)
    expect(entry.budgetMultiplierWaived).toBe(true)
    expect(entry.originalBudgetMultiplier).toBe(originalMul)
    expect(entry.summary).toContain('下季预算倍率 100%（免罚）')

    const full = buildBoardGoalOptions('division2', 10, 20, 60).find((option) => option.ambition === 'expected')!
    const mandate = board.current!
    expect(mandate.initialTransferBudget).toBe(full.transferGrant)
    expect(mandate.initialFacilityBudget).toBe(full.facilityGrant)
    // 已花掉的部分保持不变：剩余 = 新初始 - 已花
    expect(mandate.transferBudget).toBe(full.transferGrant - 100_000)
    expect(mandate.facilityBudget).toBe(full.facilityGrant)
    // 工资帽、信任度、评级不动
    expect(mandate.wageCap).toBe(before.current!.wageCap)
    expect(board.confidence).toBe(before.confidence)
    expect(board.lastGrade).toBe('D')
    // 三档方案快照同步抬到 100% 倍率
    for (const option of mandate.options) {
      expect(option.transferGrant).toBe(buildBoardGoalOptions('division2', 10, 20, 60).find((item) => item.ambition === option.ambition)!.transferGrant)
    }

    const snapshot = structuredClone(board)
    expect(waiveBoardBudgetMultiplierPenalty(game)).toBe(false)
    expect(game.board).toEqual(snapshot)
  })

  it('倍率本就不低于 100%、没有第 2 赛季记录或没有董事会的账号不受影响', () => {
    const noBoard = createInitialGame(3002)
    delete noBoard.board
    expect(waiveBoardBudgetMultiplierPenalty(noBoard)).toBe(false)

    const bonus = penalizedGame(3003, 60, 'B')
    bonus.board!.history[0]!.nextBudgetMultiplier = 1.056
    const snapshot = structuredClone(bonus.board)
    expect(waiveBoardBudgetMultiplierPenalty(bonus)).toBe(false)
    expect(bonus.board).toEqual(snapshot)

    const otherSeason = penalizedGame(3004, 40, 'D')
    otherSeason.board!.history[0]!.seasonIndex = 3
    expect(waiveBoardBudgetMultiplierPenalty(otherSeason)).toBe(false)
  })
})
