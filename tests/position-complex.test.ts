import { describe, expect, it } from 'vitest'
import { HOUR_MS } from '../src/game/calendar.ts'
import { settleCondition } from '../src/game/condition.ts'
import { availableFacilityIds, economyOf, MAX_FACILITY_STAGE } from '../src/game/economy.ts'
import { createInitialGame } from '../src/game/state.ts'
import { applyMatchConditions, settleGameConditions } from '../src/game/season.ts'
import { MatchEngine } from '../src/game/match/engine.ts'
import { teamInputFromAI } from '../src/game/match/setup.ts'
import { buildMatchTeam } from '../src/game/match/team.ts'
import { PesEngine } from '../src/game/pes/engine.ts'
import {
  advanceAiPositionComplex,
  availablePositionWings,
  CONDITIONING_WING_UNLOCK_SEASON,
  conditioningConditionLossScale,
  conditioningHalftimeRecovery,
  conditioningHighPressRelief,
  conditioningLateFadeRelief,
  conditioningRecoveryMultiplier,
  conditioningStaminaDrainScale,
  isPositionComplexUnlocked,
  POSITION_FACILITIES,
  POSITION_FACILITY_IDS,
  POSITION_FACILITY_MAX_LEVEL,
  POSITION_WING_COSTS,
  POSITION_WING_HOURS,
  positionComplexActiveJobs,
  positionComplexBonusFor,
  positionComplexBuilders,
  positionComplexMaxTotalLevel,
  positionComplexSnapshot,
  positionComplexTotalLevel,
  positionWingLevel,
  settlePositionComplex,
  startPositionWingUpgrade,
  unlockPositionBuilder,
} from '../src/game/position-complex.ts'
import { agentView, applyAgentAction } from '../server/agent.ts'
import { renderClub } from '../src/ui/screens/club.ts'
import { setGame, ui } from '../src/ui/state.ts'
import type { AIClubState } from '../src/game/types.ts'

describe('S6 绿茵专项训练综合体（Position Performance Complex）', () => {
  it('费用与工期严格咬合：单馆 1 亿 / 200h，首批 5 馆全满 5 亿 / 1,000h，S8 新增第 6 馆（体能与恢复科学馆）', () => {
    expect(POSITION_FACILITY_IDS).toEqual(['st', 'cb', 'cm', 'w', 'gk', 'conditioning'])
    expect(POSITION_WING_COSTS).toHaveLength(POSITION_FACILITY_MAX_LEVEL)
    expect(POSITION_WING_HOURS).toHaveLength(POSITION_FACILITY_MAX_LEVEL)
    const wingCost = POSITION_WING_COSTS.reduce((a, b) => a + b, 0)
    const wingHours = POSITION_WING_HOURS.reduce((a, b) => a + b, 0)
    expect(wingCost).toBe(100_000_000)
    expect(wingHours).toBe(200)
    expect(wingCost * availablePositionWings(6).length).toBe(500_000_000)
    expect(wingHours * availablePositionWings(6).length).toBe(1000)
    expect(wingCost * availablePositionWings(8).length).toBe(600_000_000)
    expect(wingHours * availablePositionWings(8).length).toBe(1200)
  })

  it('S5 未解锁，S6-S7 仅开放 5 座位置专项馆不剧透 S8 体能馆，S8 起开放体能与恢复科学馆', () => {
    expect(isPositionComplexUnlocked(5)).toBe(false)
    expect(availablePositionWings(5)).toEqual([])
    expect(isPositionComplexUnlocked(6)).toBe(true)
    expect(availablePositionWings(6)).toEqual(['st', 'cb', 'cm', 'w', 'gk'])
    expect(availablePositionWings(7)).toEqual(['st', 'cb', 'cm', 'w', 'gk'])
    expect(positionComplexMaxTotalLevel(7)).toBe(100)
    expect(CONDITIONING_WING_UNLOCK_SEASON).toBe(8)
    expect(availablePositionWings(8)).toEqual(['st', 'cb', 'cm', 'w', 'gk', 'conditioning'])
    expect(positionComplexMaxTotalLevel(8)).toBe(120)
  })

  it('单施工队互斥、工资安全线校验与到期完工结算', () => {
    const game = createInitialGame(901)
    game.season.index = 6
    game.economy.balance = 1_000_000
    const t0 = 1_700_000_000_000

    // 工资安全线拦截（余额 100 万，LV1 费用 30 万，若需保留 80 万工资安全线则拒绝）
    const blocked = startPositionWingUpgrade(game, 'st', t0, 800_000)
    expect(blocked.ok).toBe(false)
    expect(game.economy.balance).toBe(1_000_000)

    // 正常开工 LV0 -> LV1（30 万，2 小时）
    const started = startPositionWingUpgrade(game, 'st', t0, 200_000)
    expect(started.ok).toBe(true)
    expect(started.targetLevel).toBe(1)
    expect(game.economy.balance).toBe(700_000)
    expect(game.economy.positionComplex?.activeJob?.wing).toBe('st')

    // 单工位互斥：施工中无法开启第二个场馆
    const busy = startPositionWingUpgrade(game, 'cb', t0 + HOUR_MS, 0)
    expect(busy.ok).toBe(false)
    expect(busy.error).toContain('施工队正在扩建')

    // 未到期前不完工
    expect(settlePositionComplex(game.economy, t0 + HOUR_MS).completed).toBe(false)
    expect(positionWingLevel(game.economy.positionComplex, 'st')).toBe(0)

    // 到期后自动完工并释放施工队
    const done = settlePositionComplex(game.economy, t0 + 2 * HOUR_MS)
    expect(done).toEqual({ completed: true, wing: 'st', level: 1 })
    expect(positionWingLevel(game.economy.positionComplex, 'st')).toBe(1)
    expect(game.economy.positionComplex?.activeJob).toBeUndefined()
    expect(positionComplexSnapshot(game.economy, 6)).toEqual({ st: 1 })
  })

  it('所有 AI 俱乐部按单施工队、风格优先级与最多领先 5 级约束同步建设', () => {
    const ai: AIClubState = {
      economy: {
        balance: 50_000_000,
        fans: 40_000,
        stadium: 20,
        academy: 20,
        medical: 20,
        shop: 20,
        sponsor: 20,
        psychology: 20,
        tactics: 20,
        analytics: 20,
        weather: 20,
        lastIncomeRound: 1,
      },
      trainingCount: 0,
      lastAdvanceRound: 1,
    }
    let clock = 1_700_000_000_000
    // 铁桶防反 AI 优先建 cb 馆，连续推进 6 轮完成后，cb 升至 5 级时会转去补次优先的 gk 馆（不超过最低馆 +5 级）
    for (let step = 0; step < 7; step++) {
      advanceAiPositionComplex(ai, 6, clock, 3_000_000, 'catenaccio', '5-3-2')
      clock += 24 * HOUR_MS
    }
    settlePositionComplex(ai.economy, clock)
    expect(positionWingLevel(ai.economy.positionComplex, 'cb')).toBe(5)
    expect(positionWingLevel(ai.economy.positionComplex, 'gk')).toBeGreaterThanOrEqual(1)
    expect(positionComplexTotalLevel(ai.economy.positionComplex, 6)).toBeGreaterThanOrEqual(6)
  })

  it('比赛加成系数：LV0 严格中性，LV20 按实际位置生效且不改面板属性', () => {
    const zero = positionComplexBonusFor(undefined, 'ST')
    expect(zero.exec).toBe(0)
    expect(zero.wStaminaScale).toBe(1)

    const full = { st: 20, cb: 20, cm: 20, w: 20, gk: 20 }
    expect(positionComplexBonusFor(full, 'ST').exec).toBeCloseTo(0.05, 5)
    expect(positionComplexBonusFor(full, 'ST').stBoxOnTarget).toBeGreaterThan(0)
    expect(positionComplexBonusFor(full, 'ST').cbBoxBlock).toBe(0)
    expect(positionComplexBonusFor(full, 'W').wStaminaScale).toBe(0.93)
    expect(positionComplexBonusFor({ w: 10 }, 'W').wStaminaScale).toBe(0.96)
    expect(positionComplexBonusFor(full, 'GK').gkParryReduction).toBe(0.08)
  })

  it('collapses only a fully upgraded facility group by default and respects manual expansion', () => {
    const game = createInitialGame(906)
    const previous = { clubTab: ui.clubTab, facilityCollapsed: ui.facilityCollapsed }
    try {
      game.season.index = 7
      setGame(game)
      ui.clubTab = 'facilities'
      ui.facilityCollapsed = { complex: false }
      const ids = availableFacilityIds(7)
      const economy = economyOf(game)
      for (const id of ids) economy[id] = MAX_FACILITY_STAGE
      economy[ids[0]]--
      expect(renderClub()).toContain('data-section="basic" aria-expanded="true"')
      economy[ids[0]]++
      const html = renderClub()
      expect(html).toContain('data-section="basic" aria-expanded="false"')
      expect(html).toContain('id="facility-basic" hidden')
      expect(html).toContain('pos-complex-cards')
      ui.facilityCollapsed.basic = false
      expect(renderClub()).toContain('class="facility-cards"')
    } finally {
      Object.assign(ui, previous)
    }
  })

  it('俱乐部设施页 UI：S5 隐藏综合体，S6 展示全部 5 座专项馆与施工状态', () => {
    const game = createInitialGame(902)
    const prevTab = ui.clubTab
    const previousCollapse = ui.facilityCollapsed
    try {
      ui.facilityCollapsed = { basic: false, complex: false }
      ui.clubTab = 'facilities'
      game.season.index = 5
      setGame(game)
      expect(renderClub()).not.toContain('绿茵专项训练综合体')

      game.season.index = 6
      game.economy.balance = 20_000_000
      setGame(game)
      const html = renderClub()
      expect(html).toContain('绿茵专项训练综合体')
      for (const id of availablePositionWings(6)) {
        expect(html).toContain(POSITION_FACILITIES[id].name)
      }
      expect(html).not.toContain('定位球战术专精馆')
      expect(html).not.toContain('体能与恢复科学馆')
      expect(html.match(/data-action="toggle-facility-panel"/g)).toHaveLength(2)
      ui.facilityCollapsed.basic = true
      const basicClosed = renderClub()
      expect(basicClosed).toContain('id="facility-basic" hidden')
      expect(basicClosed).toContain('data-action="chat-share-facilities"')
      expect(basicClosed).toContain('pos-complex-cards')
      ui.facilityCollapsed = { basic: false, complex: true }
      const complexClosed = renderClub()
      expect(complexClosed).toContain('id="facility-complex" hidden')
      expect(complexClosed).toContain('class="facility-cards"')
      expect(complexClosed).not.toContain('pos-complex-cards')
    } finally {
      ui.facilityCollapsed = previousCollapse
      ui.clubTab = prevTab
    }
  })

  it('支持付费解锁第 2 支（300 万）与第 3 支（500 万）施工队，最多 3 座场馆并行施工与分别完工结算', () => {
    const game = createInitialGame(60606, '三施工队俱乐部')
    game.season.index = 6
    game.economy.balance = 12_000_000
    const t0 = 1_800_000_000_000

    expect(positionComplexBuilders(game.economy.positionComplex)).toBe(1)
    expect(startPositionWingUpgrade(game, 'st', t0).ok).toBe(true)
    expect(startPositionWingUpgrade(game, 'cb', t0).ok).toBe(false)

    // 解锁第 2 支施工队：扣 300 万
    const balBefore2 = game.economy.balance
    const u2 = unlockPositionBuilder(game)
    expect(u2.ok).toBe(true)
    expect(u2.builders).toBe(2)
    expect(u2.cost).toBe(3_000_000)
    expect(game.economy.balance).toBe(balBefore2 - 3_000_000)

    // 同一场馆不可重复并发；不同场馆可同时施工 2 座
    expect(startPositionWingUpgrade(game, 'st', t0 + 1_000).ok).toBe(false)
    expect(startPositionWingUpgrade(game, 'cb', t0 + 1_000).ok).toBe(true)
    expect(startPositionWingUpgrade(game, 'cm', t0 + 1_000).ok).toBe(false)
    expect(positionComplexActiveJobs(game.economy.positionComplex)).toHaveLength(2)

    // 解锁第 3 支施工队：扣 500 万，之后不可再解锁
    const balBefore3 = game.economy.balance
    const u3 = unlockPositionBuilder(game)
    expect(u3.ok).toBe(true)
    expect(u3.builders).toBe(3)
    expect(u3.cost).toBe(5_000_000)
    expect(game.economy.balance).toBe(balBefore3 - 5_000_000)
    expect(unlockPositionBuilder(game).ok).toBe(false)

    // 可并行施工第 3 座场馆，第 4 座被拦
    expect(startPositionWingUpgrade(game, 'cm', t0 + 2_000).ok).toBe(true)
    expect(startPositionWingUpgrade(game, 'w', t0 + 2_000).ok).toBe(false)
    expect(positionComplexActiveJobs(game.economy.positionComplex)).toHaveLength(3)

    // 到达完工时间后全部结算升至 LV1
    const settled = settlePositionComplex(game.economy, t0 + 3 * HOUR_MS)
    expect(settled.completed).toBe(true)
    expect(settled.completedJobs).toHaveLength(3)
    expect(positionWingLevel(game.economy.positionComplex, 'st')).toBe(1)
    expect(positionWingLevel(game.economy.positionComplex, 'cb')).toBe(1)
    expect(positionWingLevel(game.economy.positionComplex, 'cm')).toBe(1)
    expect(positionComplexActiveJobs(game.economy.positionComplex)).toHaveLength(0)
  })

  it('S8 体能与恢复科学馆：解锁门控、UI/Agent 展示、AI 同步建设与数值系数全档位校验', () => {
    const game = createInitialGame(80801, '体能科学队')
    const t0 = 1_850_000_000_000
    game.economy.balance = 30_000_000

    // S7 未解锁：升级被拒、快照不暴露、Agent 视图隐藏、恢复倍率恒为 1
    game.season.index = 7
    expect(startPositionWingUpgrade(game, 'conditioning', t0).ok).toBe(false)
    expect(agentView(game, t0).economy.positionComplex.wings.map((w) => w.id)).toEqual(['st', 'cb', 'cm', 'w', 'gk'])
    expect(conditioningRecoveryMultiplier({ conditioning: 20 }, 7)).toBe(1)
    expect(positionComplexSnapshot({ ...game.economy, positionComplex: { levels: { conditioning: 20 } } }, 7)).toBeUndefined()

    // S8 解锁：可开工升级、Agent 视图暴露、UI 渲染卡片
    game.season.index = 8
    expect(agentView(game, t0).economy.positionComplex.wings.map((w) => w.id)).toEqual(['st', 'cb', 'cm', 'w', 'gk', 'conditioning'])
    const up = applyAgentAction(game, { action: 'upgrade_position_complex', wing: 'conditioning' }, t0)
    expect(up.ok, up.error).toBe(true)
    settlePositionComplex(game.economy, t0 + 2 * HOUR_MS)
    expect(positionWingLevel(game.economy.positionComplex, 'conditioning')).toBe(1)
    expect(positionComplexSnapshot(game.economy, 8)).toEqual({ conditioning: 1 })

    const prevTab = ui.clubTab
    const prevCollapse = ui.facilityCollapsed
    try {
      ui.clubTab = 'facilities'
      ui.facilityCollapsed = { basic: true, complex: false }
      setGame(game)
      const html = renderClub()
      expect(html).toContain('体能与恢复科学馆')
      expect(html).toContain('data-position-wing="conditioning"')
      expect(html).toContain('全队体能保持')
    } finally {
      ui.clubTab = prevTab
      ui.facilityCollapsed = prevCollapse
    }

    // 阶梯系数检查（LV0 严格中性，LV5/10/15/20 逐档生效且全位置共享）
    expect(conditioningStaminaDrainScale(0)).toBe(1)
    expect(conditioningStaminaDrainScale(20)).toBeCloseTo(0.95, 6)
    expect(conditioningLateFadeRelief(4)).toBe(0)
    expect(conditioningLateFadeRelief(5)).toBe(0.12)
    expect(conditioningLateFadeRelief(20)).toBe(0.20)
    expect(conditioningHighPressRelief(9)).toBe(0)
    expect(conditioningHighPressRelief(10)).toBe(0.25)
    expect(conditioningHalftimeRecovery(14)).toBe(0)
    expect(conditioningHalftimeRecovery(15)).toBe(0.03)
    expect(conditioningConditionLossScale(14)).toBe(1)
    expect(conditioningConditionLossScale(15)).toBe(0.94)
    expect(conditioningConditionLossScale(20)).toBe(0.90)
    expect(conditioningRecoveryMultiplier({ conditioning: 19 }, 8)).toBe(1)
    expect(conditioningRecoveryMultiplier({ conditioning: 20 }, 8)).toBe(1.15)

    const bonus = positionComplexBonusFor({ conditioning: 20 }, 'CM')
    expect(bonus.conditioningLevel).toBe(20)
    expect(bonus.conditioningDrainScale).toBeCloseTo(0.95, 6)
    expect(bonus.conditioningLateFadeRelief).toBe(0.20)
    expect(bonus.conditioningHighPressRelief).toBe(0.25)
    expect(bonus.conditioningHalftimeRecovery).toBe(0.03)
    expect(bonus.conditioningConditionLossScale).toBe(0.90)

    // S8 高压风格 AI 会自动将体能馆纳入建设
    const ai: AIClubState = {
      economy: {
        balance: 50_000_000, fans: 40_000,
        stadium: 20, academy: 20, medical: 20, shop: 20, sponsor: 20, psychology: 20, tactics: 20, analytics: 20, weather: 20,
        lastIncomeRound: 1,
      },
      trainingCount: 0,
      lastAdvanceRound: 1,
    }
    let clock = t0
    for (let step = 0; step < 8; step++) {
      advanceAiPositionComplex(ai, 8, clock, 3_000_000, 'highPress', '4-3-3')
      clock += 24 * HOUR_MS
    }
    settlePositionComplex(ai.economy, clock)
    expect(positionWingLevel(ai.economy.positionComplex, 'conditioning')).toBeGreaterThanOrEqual(1)
  })

  it('S8 体能与恢复科学馆：赛后体能扣除减免、自然恢复加速以及双引擎比赛内体能保持生效', () => {
    // 1. 赛后自然恢复速度：LV20 提供 +15%（每小时 15 -> 17.25）
    const pBase = { condition: 40, recoveryAt: 1_000_000 }
    const pCond = { condition: 40, recoveryAt: 1_000_000 }
    settleCondition(pBase, 1_000_000 + HOUR_MS)
    settleCondition(pCond, 1_000_000 + HOUR_MS, undefined, undefined, conditioningRecoveryMultiplier({ conditioning: 20 }, 8))
    expect(pBase.condition).toBeCloseTo(55, 5)
    expect(pCond.condition).toBeCloseTo(57.25, 5)

    // 单机整队结算（settleGameConditions）按赛季门控生效
    const gLocal = createInitialGame(80802)
    gLocal.season.index = 8
    gLocal.economy.positionComplex = { levels: { conditioning: 20 } }
    gLocal.roster[0].condition = 40
    gLocal.roster[0].recoveryAt = 2_000_000
    settleGameConditions(gLocal, 2_000_000 + HOUR_MS)
    expect(gLocal.roster[0].condition).toBeCloseTo(57.25, 5)

    // 2. 赛后正式赛体能扣除：LV20 减免 10%（70 -> 63）
    const gLossBase = createInitialGame(80803)
    const gLossCond = createInitialGame(80803)
    gLossBase.roster[0].condition = 100
    gLossCond.roster[0].condition = 100
    const stats = [{
      playerId: `home:${gLossBase.roster[0].id}`,
      sourceId: gLossBase.roster[0].id,
      side: 'home' as const,
      name: gLossBase.roster[0].name,
      position: gLossBase.roster[0].positions.GK > 0 ? 'GK' as const : 'CM' as const,
      minutes: 90,
      goals: 0, assists: 0, shots: 0, passes: 0, passesCompleted: 0, tackles: 0, interceptions: 0, dribbles: 0, dribblesCompleted: 0, distance: 0,
    }]
    applyMatchConditions(gLossBase, stats, [{}, {}], null)
    applyMatchConditions(gLossCond, stats, [{ positionComplex: { conditioning: 20 } }, {}], null)
    expect(gLossBase.roster[0].condition).toBeCloseTo(30, 5)
    expect(gLossCond.roster[0].condition).toBeCloseTo(37, 5)

    // 3. FAST 引擎：同种子高压战术下，满级体能馆全队剩余体力高于 0 级对照组
    const gMatch = createInitialGame(80804)
    const sampleTeam = structuredClone(gMatch.aiTeams[0])
    sampleTeam.lineup.tacticalStyle = 'highPress'
    const mkInput = (conditioning: number) => {
      const base = teamInputFromAI(sampleTeam, undefined, { preserveLineupTactics: true })
      return conditioning > 0 ? { ...base, positionComplex: { conditioning } } : base
    }
    const fast0 = new MatchEngine({ home: mkInput(0), away: mkInput(0), seed: 88001, durationSeconds: 900 })
    const fast20 = new MatchEngine({ home: mkInput(20), away: mkInput(0), seed: 88001, durationSeconds: 900 })
    fast0.simulate()
    fast20.simulate()
    const avgStam = (eng: MatchEngine) => {
      const ps = eng.state.teams[0].players.filter((p) => p.onPitch && p.position !== 'GK')
      return ps.reduce((s, p) => s + p.stamina / p.maxStamina, 0) / ps.length
    }
    expect(avgStam(fast20)).toBeGreaterThan(avgStam(fast0))

    // 4. PES 2D 引擎：同种子高压战术下，满级体能馆主队全队终场平均体力显著高于 0 级对照组
    const pes0 = new PesEngine({ home: mkInput(0), away: mkInput(0), seed: 88002, durationSeconds: 900 })
    const pes20 = new PesEngine({ home: mkInput(20), away: mkInput(0), seed: 88002, durationSeconds: 900 })
    pes0.simulate()
    pes20.simulate()
    const avgPesStam = (eng: PesEngine) => {
      const ps = eng.state.teams[0].players.filter((p) => p.onPitch && p.position !== 'GK')
      return ps.reduce((s, p) => s + p.stamina / p.maxStamina, 0) / ps.length
    }
    expect(avgPesStam(pes20)).toBeGreaterThan(avgPesStam(pes0))

    // 验证 buildMatchTeam 保留 conditioning 快照
    const built = buildMatchTeam(mkInput(15), 'home')
    expect(built.positionComplex).toEqual({ conditioning: 15 })
  })
})
