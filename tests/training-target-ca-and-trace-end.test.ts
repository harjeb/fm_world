import { describe, expect, it } from 'vitest'
import { sliceTraceWindowMeta, type StoredTraceHeader } from '../server/match-trace-store.ts'
import { createInitialGame } from '../src/game/state.ts'
import {
  autoTrainingConfig,
  runAutoTraining,
  setAutoTrainingConfig,
  startTraining,
} from '../src/game/actions.ts'
import { caOf, isGoalkeeper } from '../src/game/ca.ts'

describe('直播轨迹最后几分钟防卡死修复（sliceTraceWindowMeta）', () => {
  const header: StoredTraceHeader = {
    version: 1,
    rev: 'r1',
    durationSeconds: 900,
    hz: 10,
    posScale: 10,
    frameCount: 9001,
    chunkFrames: 3000,
    roster: [],
    chunks: [
      { index: 0, startFrame: 0, endFrame: 2999, startTime: 0, endTime: 300 },
      { index: 1, startFrame: 3000, endFrame: 5999, startTime: 300, endTime: 600 },
      { index: 2, startFrame: 6000, endFrame: 9000, startTime: 600, endTime: 900 },
    ],
    chunkOffsets: [0, 100, 200],
    checkpoints: [
      { frame: 0, clock: 0, half: 1, finished: false, score: { home: 0, away: 0 }, stats: { home: {} as never, away: {} as never }, logCount: 0, commentaryCount: 0, shoutCounts: [0, 0], teams: [] },
      { frame: 9000, clock: 900, half: 2, finished: true, score: { home: 1, away: 0 }, stats: { home: {} as never, away: {} as never }, logCount: 1, commentaryCount: 1, shoutCounts: [0, 0], teams: [] },
    ],
    log: [],
    commentary: [],
    shoutHistory: [[], []],
    fx: [],
    restarts: [],
    lineupChanges: [],
  }

  it('常规联赛直播进入最后一块分片但被 visibleFrame 截断在 87 分钟时，complete 必须为 false', () => {
    const midLastChunk = sliceTraceWindowMeta(header, 870, false, false, undefined, 8700, 870)
    expect(midLastChunk.allowedFrame).toBe(8700)
    expect(midLastChunk.allowedClock).toBe(870)
    expect(midLastChunk.complete).toBe(false)

    const atEnd = sliceTraceWindowMeta(header, 920, false, false, undefined, 9000, 900)
    expect(atEnd.allowedFrame).toBe(9000)
    expect(atEnd.complete).toBe(true)
  })
})

describe('培养指定目标 CA（保留综合收益 / 主要属性优先）', () => {
  it('指定 targetCa 后，综合收益(max)与属性优先(priority)模式均可保存并在达标时控体停涨', () => {
    const game = createInitialGame(99911)
    game.season.index = 3
    if (game.world) game.world.seasonIndex = 3
    game.economy.stadium = 20
    game.economy.academy = 20
    game.economy.medical = 20
    game.economy.psychology = 20
    game.economy.tactics = 20

    const outfield = game.roster.find((p) => !isGoalkeeper(p))!
    outfield.energy = 100
    const baseCa = caOf(outfield.baseAttrs ?? outfield.attrs, false)
    const desiredCa = Math.round(baseCa + 60)

    // 1. 不限 CA 跑一轮，确认正常能涨远超 +60 CA
    const unlimitedGame = structuredClone(game)
    setAutoTrainingConfig(unlimitedGame, outfield.id, { mode: 'max', targetCa: undefined })
    expect(startTraining(unlimitedGame, outfield.id, 777, [], 0, false).ok).toBe(true)
    const unlimitedRun = runAutoTraining(unlimitedGame, outfield.id, 200, { persist: false })
    expect(unlimitedRun.ok).toBe(true)
    expect(unlimitedRun.completed).toBe(true)
    const unlimitedFinalCa = caOf(unlimitedGame.candidates[outfield.id]!.attrs, false)
    expect(unlimitedFinalCa).toBeGreaterThan(desiredCa + 20)

    // 2. 指定 targetCa = desiredCa + mode='max'（综合收益），终盘 CA 被精准控制在目标附近
    const cappedMaxGame = structuredClone(game)
    setAutoTrainingConfig(cappedMaxGame, outfield.id, { mode: 'max', targetCa: desiredCa })
    expect(autoTrainingConfig(cappedMaxGame, outfield.id)).toMatchObject({ mode: 'max', targetCa: desiredCa })
    expect(startTraining(cappedMaxGame, outfield.id, 777, [], 0, false).ok).toBe(true)
    const cappedMaxRun = runAutoTraining(cappedMaxGame, outfield.id, 200, { persist: false })
    expect(cappedMaxRun.ok).toBe(true)
    expect(cappedMaxRun.completed).toBe(true)
    const cappedMaxFinalCa = caOf(cappedMaxGame.candidates[outfield.id]!.attrs, false)
    expect(cappedMaxFinalCa).toBeGreaterThan(baseCa)
    expect(cappedMaxFinalCa).toBeLessThan(unlimitedFinalCa)
    // 精准贴合目标 CA（不超过 targetCa）
    expect(cappedMaxFinalCa).toBeLessThanOrEqual(desiredCa + 0.1)
    expect(cappedMaxFinalCa).toBeGreaterThanOrEqual(desiredCa - 1)

    // 3. 指定 targetCa = desiredCa + mode='priority'（主要属性优先），优先级仍生效
    const cappedPrioGame = structuredClone(game)
    setAutoTrainingConfig(cappedPrioGame, outfield.id, {
      mode: 'priority',
      priority: ['shooting', 'speed', 'acceleration', 'dribbling', 'passing', 'strength', 'tackling'],
      targetCa: desiredCa,
    })
    expect(autoTrainingConfig(cappedPrioGame, outfield.id)).toMatchObject({ mode: 'priority', targetCa: desiredCa })
    expect(startTraining(cappedPrioGame, outfield.id, 777, [], 0, false).ok).toBe(true)
    const cappedPrioRun = runAutoTraining(cappedPrioGame, outfield.id, 200, { persist: false })
    expect(cappedPrioRun.ok).toBe(true)
    expect(cappedPrioRun.completed).toBe(true)
    const cand = cappedPrioGame.candidates[outfield.id]!
    const cappedPrioFinalCa = caOf(cand.attrs, false)
    expect(cappedPrioFinalCa).toBeLessThan(unlimitedFinalCa)
    expect(cappedPrioFinalCa).toBeLessThanOrEqual(desiredCa + 0.1)
    expect(cappedPrioFinalCa).toBeGreaterThanOrEqual(desiredCa - 1)
    expect(cand.attrs.shooting).toBeGreaterThan((outfield.baseAttrs ?? outfield.attrs).shooting)
  })
})
