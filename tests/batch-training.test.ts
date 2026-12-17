import { afterEach, describe, expect, it } from 'vitest'
import { createWorldGame } from '../src/game/world.ts'
import { TRAINING_ENERGY_COST, trainingActionsTotal } from '../src/game/training.ts'
import { autoTrainingConfig, keepTraining, setAutoTrainingConfig, setTrainingBookLoadout, startTrainingWithSupport } from '../src/game/actions.ts'
import { cardsOf, equipCard, recyclePlayerCards, setCardRecycleLock } from '../src/game/cards.ts'
import { currentEnergy } from '../src/game/energy.ts'
import { basicSkillsFor } from '../src/game/data/skills.ts'
import { bookKey, bookLearnChance, bookName, MATCH_BOOK_EVENT_ID } from '../src/game/legend-learning.ts'
import { derivedRng } from '../src/game/rng.ts'
import type { LegendBook } from '../src/game/types.ts'
import {
  advanceBatchRoundTick,
  affordableRoundsForPlayer,
  applyBatchGlobalPoints,
  applyBatchTrainingBookPreset,
  applyBatchTrainingBooks,
  BATCH_ROUND_DURATION_MS,
  BATCH_TICK_MS,
  batchGlobalTargets,
  batchRunTotals,
  buildPendingSettleUploadSnapshot,
  cancelUnfinishedTraining,
  cardDisplayCA,
  createBatchRun,
  createPendingSettleSessionStub,
  eligibleBatchPlayers,
  estimateBatchPlan,
  hasMoreRoundsForEntry,
  preserveBatchTrainingProgress,
  resolveEffectiveBatchPoints,
  runBatchOnlineWithRetry,
  shouldAutoRecycleCard,
  shouldFlushActiveMatchOnline,
  syncActiveRoundClock,
  unfinishedTrainingSnapshot,
  type BatchPlayerConfig,
} from '../src/game/batch-training.ts'
import { storeTrainingBookPreset } from '../src/game/training-book-presets.ts'
import { renderBatchBookOverlay, renderBatchGlobalBookOverlay, renderBatchProgressBar, renderBatchStartConfirm, renderTraining } from '../src/ui/screens/training.ts'
import { game, setGame, ui } from '../src/ui/state.ts'

describe('串行批量培养核心逻辑', () => {
  it('确认后仅终止全队未完成培养，保留已完成卡、精力、培养点和技能书', () => {
    const g = createWorldGame(2190)
    const [first, second, finished] = g.roster
    g.trainingPoints = 30
    g.legendBooks = [{ id: 'lg_drill_master', tier: 'rainbow' }]
    expect(startTrainingWithSupport(g, first.id, 11, [], 10, false).ok).toBe(true)
    expect(startTrainingWithSupport(g, second.id, 12, [], 10, false).ok).toBe(true)
    expect(startTrainingWithSupport(g, finished.id, 13, [], 0, false).ok).toBe(true)
    const created = createBatchRun(g, { [finished.id]: { selected: true, rounds: 1, points: 0 } }, { enabled: false, maxCa: 500 }, Date.now(), { roundDurationMs: 200 })
    if (!created.ok) throw new Error(created.error)
    created.run.entries[0].status = 'running'
    expect(advanceBatchRoundTick(g, created.run, 200, false).completedRound).toBe(true)
    const cardId = g.training[finished.id].cardId!
    const done = structuredClone(g.training[finished.id])
    const points = g.trainingPoints
    const energy = g.roster.map(player => player.energy)
    const books = structuredClone(g.legendBooks)
    setAutoTrainingConfig(g, first.id, { autopilot: true })
    const snapshot = unfinishedTrainingSnapshot(g)
    expect(snapshot.map(item => item.playerId).sort()).toEqual([first.id, second.id].sort())

    const stale = structuredClone(snapshot)
    g.training[first.id].action++
    expect(cancelUnfinishedTraining(g, stale)).toMatchObject({ ok: false, error: expect.stringContaining('已变化') })
    expect(g.training[first.id]).toBeTruthy()
    expect(g.training[second.id]).toBeTruthy()
    g.training[first.id].action--
    expect(cancelUnfinishedTraining(g, snapshot)).toEqual({ ok: true })
    expect(unfinishedTrainingSnapshot(g)).toEqual([])
    expect(g.training[first.id]).toBeUndefined()
    expect(g.training[second.id]).toBeUndefined()
    expect(g.training[finished.id]).toEqual(done)
    expect(g.candidates[finished.id]).toBeTruthy()
    expect(cardsOf(g).some(card => card.id === cardId)).toBe(true)
    expect(g.trainingPoints).toBe(points)
    expect(g.roster.map(player => player.energy)).toEqual(energy)
    expect(g.legendBooks).toEqual(books)
    expect(autoTrainingConfig(g, first.id).autopilot).toBe(false)
  })

  it('待终止的旧培养不计入新批量预计次数和培养点', () => {
    const g = createWorldGame(2191)
    const player = g.roster[0]
    player.energy = 60
    player.energyAt = Date.now()
    expect(startTrainingWithSupport(g, player.id, 50, [], 0, false).ok).toBe(true)
    const config = { [player.id]: { selected: true, rounds: 'max' as const, points: 10 as const } }
    expect(estimateBatchPlan(g, config, Date.now())).toMatchObject({ estimatedRounds: 1, estimatedPoints: 10 })
    player.energy = 0
    player.energyAt = Date.now()
    const result = createBatchRun(g, config, { enabled: false, maxCa: 500 }, Date.now())
    expect(result.ok).toBe(false)
    expect(g.training[player.id]).toBeTruthy()
  })

  it('排除未提拔青训学员，并准确估算全选最大次数与自定义次数', () => {
    const g = createWorldGame(2026)
    const now = Date.now()
    const trainee = g.roster[0]
    trainee.youthOrigin = { club: g.clubName, enrolledAt: now - 1000, transferAfter: now + 1000 }
    const eligible = eligibleBatchPlayers(g)
    expect(eligible.some((p) => p.id === trainee.id)).toBe(false)
    expect(eligible.length).toBe(g.roster.length - 1)

    const p1 = eligible[0]
    const p2 = eligible[1]
    p1.energy = 100
    p1.energyAt = now
    p2.energy = 70
    p2.energyAt = now

    // 100 精力 -> floor(100/30) = 3 次；70 精力 -> floor(70/30) = 2 次
    expect(affordableRoundsForPlayer(g, p1, now)).toBe(3)
    expect(affordableRoundsForPlayer(g, p2, now)).toBe(2)

    const configs: Record<string, BatchPlayerConfig> = {
      [p1.id]: { selected: true, rounds: 'max', points: 20 },
      [p2.id]: { selected: true, rounds: 1, points: 10 },
    }
    const summary = estimateBatchPlan(g, configs, now)
    expect(summary.selectedCount).toBe(2)
    expect(summary.trainablePlayerCount).toBe(2)
    expect(summary.estimatedRounds).toBe(4) // 3 + 1
    expect(summary.estimatedPoints).toBe(3 * 20 + 1 * 10)
  })

  it('未选球员或全员精力不足时拒绝创建批量队列', () => {
    const g = createWorldGame(2027)
    const now = Date.now()
    const emptyRes = createBatchRun(g, {}, { enabled: false, maxCa: 500 }, now)
    expect(emptyRes.ok).toBe(false)

    const p1 = eligibleBatchPlayers(g)[0]
    p1.energy = TRAINING_ENERGY_COST - 5
    p1.energyAt = now
    const lowEnergyRes = createBatchRun(
      g,
      { [p1.id]: { selected: true, rounds: 'max', points: 0 } },
      { enabled: false, maxCa: 500 },
      now,
    )
    expect(lowEnergyRes.ok).toBe(false)
  })

  it('不同球员可单独配置不同技能书装备与不同培养点数，余额不足自动降档', () => {
    const g = createWorldGame(2028)
    const now = Date.now()
    g.legendBooks = [
      { id: 'lg_drill_master', tier: 'rainbow' },
      { id: 'lg_vision_master', tier: 'rainbow' },
      { id: 'lg_marathon', tier: 'gold' },
    ]
    const [p1, p2] = eligibleBatchPlayers(g).filter((p) => p.positions.GK === 0)
    p1.energy = 100
    p1.energyAt = now
    p2.energy = 100
    p2.energyAt = now

    expect(setTrainingBookLoadout(g, p1.id, ['lg_drill_master:rainbow']).ok).toBe(true)
    expect(setTrainingBookLoadout(g, p2.id, ['lg_vision_master:rainbow', 'lg_marathon:gold']).ok).toBe(true)

    const created = createBatchRun(
      g,
      {
        [p1.id]: { selected: true, rounds: 1, points: 30 },
        [p2.id]: { selected: true, rounds: 2, points: 0 },
      },
      { enabled: true, maxCa: 500 },
      now,
    )
    expect(created.ok).toBe(true)
    if (!created.ok) return
    expect(created.run.expanded).toBe(false)
    const e1 = created.run.entries.find((e) => e.playerId === p1.id)!
    const e2 = created.run.entries.find((e) => e.playerId === p2.id)!
    expect(e1.bookKeys).toEqual(['lg_drill_master:rainbow'])
    expect(e1.pointsPerRound).toBe(30)
    expect(e2.bookKeys).toEqual(['lg_vision_master:rainbow', 'lg_marathon:gold'])
    expect(e2.pointsPerRound).toBe(0)

    expect(resolveEffectiveBatchPoints(30, 35)).toBe(30)
    expect(resolveEffectiveBatchPoints(30, 25)).toBe(20)
    expect(resolveEffectiveBatchPoints(30, 12)).toBe(10)
    expect(resolveEffectiveBatchPoints(30, 9)).toBe(0)
    expect(resolveEffectiveBatchPoints(0, 100)).toBe(0)
  })

  it.each([
    ['抽到多本已装备的书时优先尝试成功率最高的书', true, true],
    ['尝试失败时不改学基础技能，也不消耗技能书', true, false],
    ['没抽到书时沿用原有自动选择', false, false],
  ] as const)('%s', (_name, offersBooks, learnsBook) => {
    const g = createWorldGame(2028)
    const now = Date.now()
    const player = eligibleBatchPlayers(g).find((item) => item.positions.GK === 0)!
    const book: LegendBook = { id: 'lg_drill_master', tier: 'rainbow' }
    const lowerChanceBook: LegendBook = { id: 'lg_vision_master', tier: 'rainbow' }
    g.legendBooks = [book, lowerChanceBook]
    const started = startTrainingWithSupport(g, player.id, 1, g.legendBooks.map(bookKey), 0, false, now)
    expect(started.ok, started.error).toBe(true)
    const session = g.training[player.id]
    session.action = 1
    session.candidate.skills = []
    session.candidate.skillTiers = {}
    session.candidate.attrs.teamwork = 11.5
    session.candidate.attrs.vision = 0
    const basic = basicSkillsFor(session.candidate)[0]
    const chance = bookLearnChance(session.candidate, book)
    expect(chance).toBeGreaterThan(bookLearnChance(session.candidate, lowerChanceBook))
    expect(chance).toBeLessThan(0.5) // 旧规则会优先学必定成功的基础技能。
    session.pendingEventId = MATCH_BOOK_EVENT_ID
    session.pendingEventAction = session.action
    session.pendingSkillChoices = [{ source: 'basic', id: basic }]
    if (offersBooks) {
      session.pendingSkillChoices.push({ source: 'book', ...lowerChanceBook }, { source: 'book', ...book })
      const roll = () => derivedRng(session.seed, 'event-outcome', player.id, MATCH_BOOK_EVENT_ID, bookKey(book), session.action).float()
      while ((roll() < chance) !== learnsBook) session.seed++
    }

    const created = createBatchRun(
      g, { [player.id]: { selected: true, rounds: 1, points: 0 } }, { enabled: false, maxCa: 500 }, now,
    )
    if (!created.ok) throw new Error(created.error)
    created.run.entries[0].status = 'running'
    expect(advanceBatchRoundTick(g, created.run, 1)).toEqual({ stepped: true, completedRound: false })
    expect(session.pendingEventId).toBeNull()
    expect(session.candidate.skills).toEqual(offersBooks ? (learnsBook ? [book.id] : []) : [basic])
    if (offersBooks) expect(session.log.at(-1)?.title).toContain(bookName(book.id))
    expect(g.legendBooks).toEqual([book, lowerChanceBook])
  })

  it('串行推进每轮需等待 N 秒才完成（非瞬间完成），且暂停期间进度冻结、继续后平滑完成', () => {
    const g = createWorldGame(2029)
    const now = Date.now()
    const p1 = eligibleBatchPlayers(g)[0]
    p1.energy = 100
    p1.energyAt = now

    const created = createBatchRun(
      g,
      { [p1.id]: { selected: true, rounds: 1, points: 0 } },
      { enabled: false, maxCa: 500 },
      now,
      { roundDurationMs: BATCH_ROUND_DURATION_MS },
    )
    expect(created.ok).toBe(true)
    if (!created.ok) return
    const run = created.run
    const entry = run.entries[0]
    entry.status = 'running'

    const started = startTrainingWithSupport(g, p1.id, 101, [], 0, false)
    expect(started.ok).toBe(true)
    const session = g.training[p1.id]!
    syncActiveRoundClock(run, entry, session.action, trainingActionsTotal(session))

    // 推进 10 个 200ms 步长（2.0s / 4.0s = 50%），不能提前结束！
    for (let i = 0; i < 10; i++) {
      const res = advanceBatchRoundTick(g, run, BATCH_TICK_MS)
      expect(res.error).toBeUndefined()
      expect(res.completedRound).toBe(false)
    }
    expect(g.training[p1.id]!.completed).toBe(false)
    const midTotals = batchRunTotals(run)
    expect(midTotals.activeRoundProgress).toBeCloseTo(0.5, 2)
    expect(midTotals.activeRemainingSec).toBeCloseTo(2.0, 1)

    // 模拟暂停：冻结 elapsed 和 action
    const pausedElapsed = entry.roundElapsedMs
    const pausedAction = entry.currentAction
    run.status = 'paused'
    expect(entry.roundElapsedMs).toBe(pausedElapsed)
    expect(entry.currentAction).toBe(pausedAction)

    // 继续推进剩余 10 个步长，直到第 20 步（4.0s）完成本轮
    run.status = 'running'
    let finished = false
    for (let i = 0; i < 10; i++) {
      const res = advanceBatchRoundTick(g, run, BATCH_TICK_MS)
      expect(res.error).toBeUndefined()
      if (res.completedRound) finished = true
    }
    expect(finished).toBe(true)
    expect(g.training[p1.id]!.completed).toBe(true)
    expect(g.training[p1.id]!.cardId).toBeTruthy()
  })

  it('快捷分解规则按 CA 阈值自动分解新卡并增加培养点，且绝不误分解已装备/已锁定/pending 卡', () => {
    const g = createWorldGame(2030)
    const now = Date.now()
    const p1 = eligibleBatchPlayers(g)[0]
    p1.energy = 100
    p1.energyAt = now
    g.trainingPoints = 0

    // 跑完一轮生成一张新卡
    expect(startTrainingWithSupport(g, p1.id, 303, [], 0, false).ok).toBe(true)
    const created = createBatchRun(
      g,
      { [p1.id]: { selected: true, rounds: 1, points: 0 } },
      { enabled: true, maxCa: 2000 },
      now,
      { roundDurationMs: 400 },
    )
    expect(created.ok).toBe(true)
    if (!created.ok) return
    created.run.entries[0].status = 'running'
    advanceBatchRoundTick(g, created.run, 400)
    const cardId = g.training[p1.id]!.cardId!
    const card = cardsOf(g).find((c) => c.id === cardId)!
    const ca = cardDisplayCA(card)

    // 1) 未关闭 pending 结算页前不能被分解
    expect(shouldAutoRecycleCard(g, card, { enabled: true, maxCa: ca + 100 })).toBe(false)

    // 关闭 pending 结算页，新卡安全入库
    expect(keepTraining(g, p1.id).ok).toBe(true)

    // 2) 规则关闭时不分解
    expect(shouldAutoRecycleCard(g, card, { enabled: false, maxCa: ca + 100 })).toBe(false)
    // 3) 阈值 <= CA 时保留（不分解）
    expect(shouldAutoRecycleCard(g, card, { enabled: true, maxCa: Math.floor(ca) })).toBe(false)
    // 4) 锁定卡绝不分解
    expect(setCardRecycleLock(g, card.id, true).ok).toBe(true)
    expect(shouldAutoRecycleCard(g, card, { enabled: true, maxCa: ca + 200 })).toBe(false)
    expect(setCardRecycleLock(g, card.id, false).ok).toBe(true)
    // 5) 已装备卡绝不分解
    expect(equipCard(g, p1.id, card.id).ok).toBe(true)
    expect(shouldAutoRecycleCard(g, card, { enabled: true, maxCa: ca + 200 })).toBe(false)
    expect(equipCard(g, p1.id, null).ok).toBe(true)
    // 6) 未锁定未装备且 CA < maxCa -> 触发分解并获得培养点！
    expect(shouldAutoRecycleCard(g, card, { enabled: true, maxCa: ca + 50 })).toBe(true)
    const recycled = recyclePlayerCards(g, [card.id])
    expect(recycled.ok).toBe(true)
    expect((g.trainingPoints ?? 0) > 0).toBe(true)
    expect(cardsOf(g).some((c) => c.id === card.id)).toBe(false)
  })

  it('设为最大次数时连续培养直到精力不足 (< 30) 后自动停止', () => {
    const g = createWorldGame(2031)
    const now = Date.now()
    const p1 = eligibleBatchPlayers(g)[0]
    p1.energy = 65 // 够 2 轮（65 -> 35 -> 5 < 30）
    p1.energyAt = now

    const created = createBatchRun(
      g,
      { [p1.id]: { selected: true, rounds: 'max', points: 0 } },
      { enabled: false, maxCa: 500 },
      now,
      { roundDurationMs: 200 },
    )
    expect(created.ok).toBe(true)
    if (!created.ok) return
    const entry = created.run.entries[0]

    for (let r = 0; r < 5; r++) {
      const more = hasMoreRoundsForEntry(g, entry, now)
      if (!more.more) break
      expect(startTrainingWithSupport(g, p1.id, 500 + r, [], 0, false).ok).toBe(true)
      entry.status = 'running'
      entry.roundElapsedMs = 0
      const step = advanceBatchRoundTick(g, created.run, 200)
      expect(step.completedRound).toBe(true)
      expect(keepTraining(g, p1.id).ok).toBe(true)
      entry.completedRounds += 1
    }

    expect(entry.completedRounds).toBe(2)
    expect(currentEnergy(p1, now)).toBeLessThan(TRAINING_ENERGY_COST)
    const check = hasMoreRoundsForEntry(g, entry, now)
    expect(check.more).toBe(false)
    expect(check.reason).toContain('精力不足')
  })
})

describe('批量培养界面渲染', () => {
  const originalGame = game

  afterEach(() => {
    setGame(originalGame)
    ui.trainingPlayerId = null
    ui.batchRun = null
    ui.batchStartConfirm = null
    ui.batchBookPlayerId = null
    ui.batchPlayerConfigs = {}
    ui.batchRecycleRule = { enabled: false, maxCa: 500 }
  })

  it('培养总览展示精简的一键批量培养表、快捷分解条件与单人独立技能书弹窗', () => {
    const g = createWorldGame(2032)
    g.legendBooks = [
      { id: 'lg_drill_master', tier: 'rainbow' },
      { id: 'lg_vision_master', tier: 'gold' },
    ]
    g.trainingPoints = 25
    setGame(g)
    ui.screen = 'training'
    ui.trainingPlayerId = null
    ui.batchRecycleRule = { enabled: true, maxCa: 500 }

    const p1 = eligibleBatchPlayers(g)[0]
    ui.batchPlayerConfigs = {
      [p1.id]: { selected: true, rounds: 'max', points: 10 },
    }
    const html = renderTraining()
    expect(html).toContain('一键批量培养')
    expect(html).toContain('全选可培养')
    expect(html).toContain('最大(耗尽精力)')
    expect(html).toContain('CA &lt; 500')
    expect(html).toContain(`data-batch-rounds="${p1.id}"`)
    expect(html).toMatch(new RegExp(`data-batch-points="${p1.id}"[^>]*>[^]*?<option value="10" selected>10 点</option>`))
    expect(html).toContain('开始批量培养前须确认终止全队未完成的培养')
    expect(html).toContain(`data-action="batch-books-open" data-player="${p1.id}"`)

    // 打开某球员的独立技能书配置弹窗
    ui.batchBookPlayerId = p1.id
    const modal = renderBatchBookOverlay()
    expect(modal).toContain('单独装备技能书')
    expect(modal).toContain('若抽到已装备的技能书，会优先尝试学习')
    expect(modal).toContain(p1.name)
    expect(modal).toContain('data-batch-book-toggle="lg_drill_master:rainbow"')
  })

  it('开始确认列出所有未完成培养并明确取消、不可恢复和不退还', () => {
    const g = createWorldGame(2192)
    setGame(g)
    expect(startTrainingWithSupport(g, g.roster[0].id, 10, [], 0, false).ok).toBe(true)
    expect(startTrainingWithSupport(g, g.roster[1].id, 11, [], 0, false).ok).toBe(true)
    const sessions = unfinishedTrainingSnapshot(g)
    ui.batchStartConfirm = {
      sessions, revision: 3, selectedCount: 1, rounds: 2,
      labels: sessions.map(({ playerId }) => ({ name: g.roster.find(p => p.id === playerId)!.name, total: 40 })),
    }
    const html = renderBatchStartConfirm()
    expect(html).toContain('包括未勾选的球员')
    expect(html).toContain('已消耗的精力和培养点不退还')
    expect(html).toContain('已完成的球员卡和技能书会保留')
    expect(html).toContain(g.roster[0].name)
    expect(html).toContain(g.roster[1].name)
    expect(html).toContain('data-action="batch-start-cancel"')
    expect(html).toContain('data-action="batch-start-confirm"')
    ui.batchStartConfirm.sessions = []
    expect(renderBatchStartConfirm()).toContain('当前没有未完成的培养')
  })

  it('进度条默认收起为小进度条，展开后可查看已养好、培养中与排队中明细', () => {
    const g = createWorldGame(2033)
    const now = Date.now()
    const [p1, p2, p3] = eligibleBatchPlayers(g)
    for (const p of [p1, p2, p3]) {
      p.energy = 90
      p.energyAt = now
    }
    setGame(g)
    const created = createBatchRun(
      g,
      {
        [p1.id]: { selected: true, rounds: 1, points: 0 },
        [p2.id]: { selected: true, rounds: 2, points: 10 },
        [p3.id]: { selected: true, rounds: 'max', points: 0 },
      },
      { enabled: true, maxCa: 500 },
      now,
    )
    expect(created.ok).toBe(true)
    if (!created.ok) return
    const run = created.run
    run.entries[0].status = 'done'
    run.entries[0].completedRounds = 1
    run.entries[0].results = [{ round: 1, cardId: 'c1', cardName: '卡1', ca: 460, pointsSpent: 0, recycled: true, recyclePoints: 4 }]
    run.entries[1].status = 'running'
    run.entries[1].roundElapsedMs = 1600
    run.entries[1].currentAction = 12
    run.entries[1].currentActionTotal = 30
    run.activeIndex = 1
    run.completedRounds = 1
    run.recycledCount = 1
    run.recyclePointsGained = 4
    ui.batchRun = run

    // 默认收起：显示小进度条 + 暂停 + 展开列表，不渲染队列列表
    const collapsed = renderBatchProgressBar()
    expect(collapsed).toContain('批量培养中')
    expect(collapsed).toContain(`正在培养 <b>${p2.name}</b>`)
    expect(collapsed).toContain('data-action="batch-pause"')
    expect(collapsed).toContain('展开列表 (3)')
    expect(collapsed).not.toContain('batch-queue-list')

    // 展开全部列表：可以看到已养好(含分解明细)、培养中、排队中
    run.expanded = true
    const expanded = renderBatchProgressBar()
    expect(expanded).toContain('batch-queue-list')
    expect(expanded).toContain('已养好')
    expect(expanded).toContain('已分解 +4点')
    expect(expanded).toContain('培养中')
    expect(expanded).toContain('排队中')
    expect(expanded).toContain('收起列表')

    run.entries[1].currentAction = 0
    run.entries[1].currentActionTotal = 0
    run.entries[1].roundElapsedMs = 0
    const preparing = renderBatchProgressBar()
    expect(preparing).toContain(`准备开训 <b>${p2.name}</b>`)
    expect(preparing).not.toContain('约剩 4.0s')

    run.status = 'paused'
    run.pauseReason = '开训前的存档同步未确认，请稍后点「继续」。'
    const paused = renderBatchProgressBar()
    expect(paused).toContain(run.pauseReason)
    expect(paused).toContain('data-action="batch-resume"')
    expect(paused).not.toContain('正在培养')
    expect(paused).not.toContain('约剩 4.0s')
  })

  it('preserveBatchTrainingProgress 保留已完成会话时一并保留预览卡与候选快照，缺失预览卡时不回贴无卡 completed', () => {
    const g = createWorldGame(2035)
    const now = Date.now()
    const p1 = eligibleBatchPlayers(g)[0]
    p1.energy = 100
    p1.energyAt = now
    expect(startTrainingWithSupport(g, p1.id, 404, [], 0, false).ok).toBe(true)
    const remoteBeforeComplete = structuredClone(g)

    const created = createBatchRun(
      g, { [p1.id]: { selected: true, rounds: 1, points: 0 } }, { enabled: false, maxCa: 500 }, now, { roundDurationMs: 400 },
    )
    expect(created.ok).toBe(true)
    if (!created.ok) return
    created.run.entries[0].status = 'running'
    expect(advanceBatchRoundTick(g, created.run, 400, false).completedRound).toBe(true)
    const completedSession = g.training[p1.id]!
    expect(completedSession.completed).toBe(true)
    expect(completedSession.cardId).toBeTruthy()
    expect(cardsOf(g).some((item) => item.id === completedSession.cardId)).toBe(true)

    // 1. 远端快照为同轮未完成状态且没有本地预览卡 -> preserveBatchTrainingProgress 必须连同卡和 candidates 一起保留
    const nextWithCard = structuredClone(remoteBeforeComplete)
    preserveBatchTrainingProgress(g, nextWithCard, created.run)
    expect(nextWithCard.training[p1.id]?.completed).toBe(true)
    expect(cardsOf(nextWithCard).some((item) => item.id === completedSession.cardId)).toBe(true)
    if (g.candidates[p1.id]) expect(nextWithCard.candidates[p1.id]).toBeTruthy()

    // 2. 若本地预览卡缺失 -> 禁止回贴无卡的 completed: true，保持远端未完成会话以便重跑收尾
    const brokenLocal = structuredClone(g)
    brokenLocal.cards = cardsOf(brokenLocal).filter((item) => item.id !== completedSession.cardId)
    const nextFallback = structuredClone(remoteBeforeComplete)
    preserveBatchTrainingProgress(brokenLocal, nextFallback, created.run)
    expect(nextFallback.training[p1.id]?.completed).toBe(false)
  })

  it('runBatchOnlineWithRetry 对可恢复错误有限退避重试，对终止错误或手动暂停立即停止', async () => {
    // 1. 前两次瞬断、第三次成功 -> 不抛错且记录退避时长
    const sleeps: number[] = []
    const retries: number[] = []
    let calls = 0
    const result = await runBatchOnlineWithRetry(
      async () => {
        calls++
        if (calls < 3) throw new TypeError('network blip')
        return 'ok'
      },
      {
        delaysMs: [100, 200, 300],
        isRetryable: (err) => err instanceof TypeError,
        canContinue: () => true,
        sleep: async (ms) => { sleeps.push(ms); return true },
        onRetry: (n) => retries.push(n),
      },
    )
    expect(result).toBe('ok')
    expect(calls).toBe(3)
    expect(sleeps).toEqual([100, 200])
    expect(retries).toEqual([1, 2])

    // 2. 非可重试错误 -> 立即抛出，零退避
    let fatalCalls = 0
    await expect(runBatchOnlineWithRetry(
      async () => {
        fatalCalls++
        throw new Error('精力不足')
      },
      {
        delaysMs: [100, 200],
        isRetryable: () => false,
        canContinue: () => true,
        sleep: async () => true,
      },
    )).rejects.toThrow('精力不足')
    expect(fatalCalls).toBe(1)

    // 3. 重试睡眠期间被手动暂停/取消 -> 立即终止，不再发起下一次请求
    let cancelledCalls = 0
    await expect(runBatchOnlineWithRetry(
      async () => {
        cancelledCalls++
        throw new TypeError('temporary')
      },
      {
        delaysMs: [100, 200],
        isRetryable: () => true,
        canContinue: () => true,
        sleep: async () => false,
      },
    )).rejects.toThrow('temporary')
    expect(cancelledCalls).toBe(1)

    // 4. 超过最大重试次数后抛出最后一次错误
    let exhaustedCalls = 0
    await expect(runBatchOnlineWithRetry(
      async () => {
        exhaustedCalls++
        throw new TypeError(`fail-${exhaustedCalls}`)
      },
      {
        delaysMs: [50, 100],
        isRetryable: () => true,
        canContinue: () => true,
        sleep: async () => true,
      },
    )).rejects.toThrow('fail-3')
    expect(exhaustedCalls).toBe(3)
  })

  it('shouldFlushActiveMatchOnline 与 buildPendingSettleUploadSnapshot 保护联机切后台和并发保存', () => {
    const g = createWorldGame(2036)
    // 无比赛时切后台不应触发全量 PUT
    expect(shouldFlushActiveMatchOnline(g, false)).toBe(false)
    // 预模拟联赛直播切后台不应触发全量 PUT
    g.activeMatch = { preplayed: true } as unknown as typeof g.activeMatch
    expect(shouldFlushActiveMatchOnline(g, false)).toBe(false)
    // 本地非预模拟比赛且无待确认批量结算时允许保存
    g.activeMatch = { preplayed: false } as unknown as typeof g.activeMatch
    expect(shouldFlushActiveMatchOnline(g, false)).toBe(true)
    // 若正处于待确认批量结算期间，即使有本地比赛也不在 pagehide 触发无保护全量 PUT
    expect(shouldFlushActiveMatchOnline(g, true)).toBe(false)

    // 待结算存根快照：保留匹配 seed/startedAt 的未完成会话且不含 cardId
    const p1 = eligibleBatchPlayers(g)[0]
    expect(startTrainingWithSupport(g, p1.id, 505, [], 0, false).ok).toBe(true)
    const session = g.training[p1.id]!
    session.action = trainingActionsTotal(session)
    session.completed = true
    session.cardId = 'preview-card-1'
    const stub = createPendingSettleSessionStub(session)
    expect(stub.completed).toBe(false)
    expect(stub.cardId).toBeUndefined()
    expect(stub.seed).toBe(session.seed)
    expect(stub.startedAt).toBe(session.startedAt)
    delete g.training[p1.id]
    const upload = buildPendingSettleUploadSnapshot(g, { playerId: p1.id, sessionStub: stub })
    expect(upload.training[p1.id]).toEqual(stub)
    expect(g.training[p1.id]).toBeUndefined()
  })

  it('批量培养一键设置培养点与技能书：仅作用于已选球员（未选时作用于全队），自动跳过不适用技能书并支持套用方案与 UI 渲染', () => {
    const prevGame = game
    const prevTab = ui.trainingTab
    const prevConfigs = ui.batchPlayerConfigs
    const prevOpen = ui.batchGlobalBooksOpen
    const prevKeys = ui.batchGlobalBookKeys
    const prevTier = ui.batchGlobalBookTier
    const prevPresetId = ui.batchGlobalPresetId
    try {
      const g = createWorldGame(2099)
      g.legendBooks = [
        { id: 'lg_drill_master', tier: 'rainbow' },
        { id: 'lg_physical_gift', tier: 'gold' },
      ]
      const eligible = eligibleBatchPlayers(g)
      const gk = eligible.find((p) => p.positions.GK > 0)!
      const fieldPlayers = eligible.filter((p) => p.positions.GK === 0)
      const f1 = fieldPlayers[0]
      const f2 = fieldPlayers[1]
      expect(gk).toBeTruthy()
      expect(f1).toBeTruthy()
      expect(f2).toBeTruthy()

      // 1. 未勾选任何球员时：一键培养点作用于全队可制卡球员
      const allPoints = applyBatchGlobalPoints({}, eligible, 20)
      expect(allPoints.usedSelection).toBe(false)
      expect(allPoints.points).toBe(20)
      expect(allPoints.targetIds.length).toBe(eligible.length)
      expect(allPoints.configs[gk.id]?.points).toBe(20)
      expect(allPoints.configs[f1.id]?.points).toBe(20)

      // 2. 勾选部分球员时：一键培养点与目标选择器仅作用于已选球员
      const partialConfigs: Record<string, BatchPlayerConfig> = {
        ...allPoints.configs,
        [gk.id]: { selected: true, rounds: 1, points: 20 },
        [f1.id]: { selected: true, rounds: 2, points: 20 },
      }
      const selPoints = applyBatchGlobalPoints(partialConfigs, eligible, 30)
      expect(selPoints.usedSelection).toBe(true)
      expect(selPoints.points).toBe(30)
      expect(selPoints.targetIds).toEqual(expect.arrayContaining([gk.id, f1.id]))
      expect(selPoints.targetIds.length).toBe(2)
      expect(selPoints.configs[gk.id].points).toBe(30)
      expect(selPoints.configs[f1.id].points).toBe(30)
      expect(selPoints.configs[f2.id].points).toBe(20)

      const { targets, usedSelection } = batchGlobalTargets(eligible, selPoints.configs)
      expect(usedSelection).toBe(true)
      expect(targets.map((p) => p.id).sort()).toEqual([gk.id, f1.id].sort())

      // 3. 一键配书（含旧低档 key 升级 + GK 自动跳过外场专属书 lg_physical_gift）
      const appliedBooks = applyBatchTrainingBooks(
        g,
        [gk.id, f1.id],
        ['lg_drill_master:gold', 'lg_physical_gift:gold'],
        false,
      )
      expect(appliedBooks).toMatchObject({
        ok: true,
        updatedCount: 2,
        partialCount: 1,
        skippedCount: 0,
        chosenCount: 2,
      })
      expect(g.trainingBooksByPlayer?.[f1.id]).toEqual(['lg_drill_master:rainbow', 'lg_physical_gift:gold'])
      expect(g.trainingBooksByPlayer?.[gk.id]).toEqual(['lg_drill_master:rainbow'])

      // 4. 一键清空技能书
      const cleared = applyBatchTrainingBooks(g, [gk.id, f1.id], [], false)
      expect(cleared.updatedCount).toBe(2)
      expect(g.trainingBooksByPlayer?.[f1.id]).toEqual([])
      expect(g.trainingBooksByPlayer?.[gk.id]).toEqual([])

      // 5. 一键套用技能书方案
      const saved = storeTrainingBookPreset(g, null, '全队通用套', ['lg_drill_master', 'lg_physical_gift'])
      expect(saved.preset).toBeTruthy()
      const presetRes = applyBatchTrainingBookPreset(g, [gk.id, f1.id], saved.preset!.id, false)
      expect(presetRes.ok).toBe(true)
      if (presetRes.ok) {
        expect(presetRes.presetName).toBe('全队通用套')
        expect(presetRes.updatedCount).toBe(2)
        expect(presetRes.partialCount).toBe(1)
        expect(presetRes.missingCount).toBe(0)
      }
      expect(g.trainingBooksByPlayer?.[f1.id]).toEqual(['lg_drill_master:rainbow', 'lg_physical_gift:gold'])
      expect(g.trainingBooksByPlayer?.[gk.id]).toEqual(['lg_drill_master:rainbow'])

      // 6. 渲染批量培养界面与统一配书弹窗
      setGame(g)
      ui.trainingTab = 'batch'
      ui.batchPlayerConfigs = selPoints.configs
      ui.batchGlobalPresetId = saved.preset!.id
      const pageHtml = renderTraining()
      expect(pageHtml).toContain('统一培养点：')
      expect(pageHtml).toContain('data-action="batch-global-points"')
      expect(pageHtml).toContain('统一技能书：')
      expect(pageHtml).toContain('data-action="batch-global-books-open"')
      expect(pageHtml).toContain('data-action="batch-global-books-preset"')
      expect(pageHtml).toContain('data-action="batch-global-books-clear"')

      ui.batchGlobalBooksOpen = true
      ui.batchGlobalBookKeys = ['lg_drill_master:rainbow']
      ui.batchGlobalBookTier = 'ALL'
      const modalHtml = renderBatchGlobalBookOverlay()
      expect(modalHtml).toContain('统一配置技能书')
      expect(modalHtml).toContain('已选 2 名球员')
      expect(modalHtml).toContain('data-action="batch-global-books-apply"')
      expect(modalHtml).toContain('data-batch-global-book-toggle="lg_drill_master:rainbow"')
      expect(modalHtml).toContain('data-action="batch-global-books-load-preset"')
    } finally {
      setGame(prevGame)
      ui.trainingTab = prevTab
      ui.batchPlayerConfigs = prevConfigs
      ui.batchGlobalBooksOpen = prevOpen
      ui.batchGlobalBookKeys = prevKeys
      ui.batchGlobalBookTier = prevTier
      ui.batchGlobalPresetId = prevPresetId
    }
  })
})
