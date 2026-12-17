import { describe, expect, it } from 'vitest'
import { createInitialGame } from '../src/game/state.ts'
import { buildMatchEngineForGame, preparePlayerMatch } from '../src/game/match/setup.ts'
import {
  consumeAutoSubDelegation,
  effectiveInMatchAutoSubPlan,
  emptyAutoSubs,
  isAutoSubDelegated,
  validateAutoSubPlan,
} from '../src/game/match/management.ts'
import { hasPreMatchRotation, rotatePreMatch } from '../src/game/pre-match-rotation.ts'
import type { AutoSubPlan, MatchContext } from '../src/game/types.ts'
import { renderAutoSubDelegationBar, renderAutoSubEditor } from '../src/ui/auto-sub-editor.ts'

describe('顶部换人托管（赛前 + 赛中 + 场次扣减 + 屏蔽手动界面）', () => {
  it('校验合法与非法的 delegation 配置', () => {
    const game = createInitialGame(901)
    expect(validateAutoSubPlan(game.roster, game.lineup, {
      ...emptyAutoSubs(),
      delegation: { enabled: true, mode: 'half', remainingMatches: 3 },
    })).toEqual([])
    expect(validateAutoSubPlan(game.roster, game.lineup, {
      ...emptyAutoSubs(),
      delegation: { enabled: true, mode: 'main', remainingMatches: null },
    })).toEqual([])
    expect(validateAutoSubPlan(game.roster, game.lineup, {
      ...emptyAutoSubs(),
      delegation: { enabled: true, mode: 'invalid' as never, remainingMatches: 3 },
    }).length).toBeGreaterThan(0)
    expect(validateAutoSubPlan(game.roster, game.lineup, {
      ...emptyAutoSubs(),
      delegation: { enabled: true, mode: 'stamina', remainingMatches: 0 },
    }).length).toBeGreaterThan(0)
  })

  it('场次扣减：下 N 场逐场减 1 归 0 自动关闭，一直托管（null）永不关闭', () => {
    const planCount: AutoSubPlan = {
      ...emptyAutoSubs(),
      delegation: { enabled: true, mode: 'half', remainingMatches: 2 },
    }
    expect(isAutoSubDelegated(planCount)).toBe(true)
    expect(consumeAutoSubDelegation(planCount)).toBe(true)
    expect(planCount.delegation).toEqual({ enabled: true, mode: 'half', remainingMatches: 1 })
    expect(consumeAutoSubDelegation(planCount)).toBe(true)
    expect(planCount.delegation?.enabled).toBe(false)
    expect(isAutoSubDelegated(planCount)).toBe(false)

    const planAlways: AutoSubPlan = {
      ...emptyAutoSubs(),
      delegation: { enabled: true, mode: 'stamina', remainingMatches: null },
    }
    expect(consumeAutoSubDelegation(planAlways)).toBe(false)
    expect(isAutoSubDelegated(planAlways)).toBe(true)
    expect(planAlways.delegation).toEqual({ enabled: true, mode: 'stamina', remainingMatches: null })
  })

  it('赛前托管：三种模式均触发赛前排阵，且体力优先会把疲劳首发换成新鲜替补并覆盖全位置替补席', () => {
    const game = createInitialGame(902)
    // 让当前全部首发体能偏低，替补与其余球员体能充沛
    const starterIds = new Set(game.lineup.starters.map((s) => s.playerId))
    for (const p of game.roster) {
      p.condition = starterIds.has(p.id) ? 35 : 98
    }

    const planHalf: AutoSubPlan = {
      ...emptyAutoSubs(),
      preMatchStaminaBelow: null,
      delegation: { enabled: true, mode: 'half', remainingMatches: 3 },
    }
    expect(hasPreMatchRotation(planHalf)).toBe(true)
    const rotatedHalf = rotatePreMatch(game.roster, game.lineup, planHalf)
    expect(rotatedHalf.changes.length).toBeGreaterThan(0)
    expect(rotatedHalf.changes.length).toBeLessThanOrEqual(Math.round(game.lineup.starters.length / 2))

    const planStamina: AutoSubPlan = {
      ...emptyAutoSubs(),
      preMatchStaminaBelow: null,
      delegation: { enabled: true, mode: 'stamina', remainingMatches: null },
    }
    const rotatedStamina = rotatePreMatch(game.roster, game.lineup, planStamina)
    expect(rotatedStamina.changes.length).toBeGreaterThanOrEqual(rotatedHalf.changes.length)

    const planMain: AutoSubPlan = {
      ...emptyAutoSubs(),
      preMatchStaminaBelow: null,
      delegation: { enabled: true, mode: 'main', remainingMatches: 1 },
    }
    const rotatedMain = rotatePreMatch(game.roster, game.lineup, planMain)
    expect(rotatedMain.lineup.starters).toHaveLength(11)
    expect(rotatedMain.lineup.bench.length).toBeGreaterThan(0)
  })

  it('赛中托管：屏蔽手写定时/条件规则，严格限制位置熟练 ≥ 70，不把后卫换去踢前锋', () => {
    const game = createInitialGame(903)
    const ctx: MatchContext = { isLeague: true, seed: 903, round: 1, homeAway: 'home', opponentId: game.aiTeams[0].id }
    game.autoSubs = {
      timed: [{ atMinute: 1, outId: game.lineup.starters[1].playerId, inId: game.lineup.bench[1] }],
      staminaBelow: 90,
      strictProficiency: false,
      onInjury: true,
      delegation: { enabled: true, mode: 'half', remainingMatches: 2 },
    }
    const prepared = preparePlayerMatch(game, ctx, Date.now())
    const engine = buildMatchEngineForGame(game, ctx, game.aiTeams[0], Date.now(), undefined, undefined, prepared)
    const team = engine.getTeam('home')
    const eff = effectiveInMatchAutoSubPlan(team.autoSubs)!
    expect(eff.timed).toEqual([])
    expect(eff.strictProficiency).toBe(true)
    expect(eff.staminaBelow).toBe(50)
    expect(eff.staminaMinMinute).toBe(45)

    // 即使到了第 2 分钟，手写的 1 分钟定时换人也不应触发
    engine.state.clock = (engine.state.durationSeconds * 2) / 90
    engine.step()
    expect(team.subsUsed).toBe(0)

    // 下半场 50 分钟，前锋极度疲劳但替补席只剩后卫（CF 熟练度 38 < 70），不得把后卫换去踢前锋
    for (const p of team.players) p.stamina = p.maxStamina * 0.95
    const st = team.players.find((p) => p.position === 'ST')!
    st.stamina = st.maxStamina * 0.2
    for (const b of team.bench) {
      b.stamina = b.maxStamina
      b.positions = { GK: 0, CB: 96, W: 50, CM: 45, ST: 38 }
      b.detailedPositions = { GK: 0, CB: 96, LB: 55, RB: 55, LWB: 50, RWB: 50, DM: 55, CM: 45, AM: 35, LW: 38, RW: 38, CF: 38 }
    }
    engine.state.half = 2
    engine.state.clock = (engine.state.durationSeconds * 50) / 90
    engine.step()
    expect(team.subsUsed).toBe(0)
    expect(team.players.some((p) => p.id === st.id && p.onPitch)).toBe(true)
  })

  it('界面渲染：启用托管后顶部显示策略与剩余场次，下方手动换人设置界面被屏蔽', () => {
    const game = createInitialGame(904)
    const activePlan: AutoSubPlan = {
      ...emptyAutoSubs(),
      delegation: { enabled: true, mode: 'main', remainingMatches: 5 },
    }
    const barHtml = renderAutoSubDelegationBar(activePlan, false)
    expect(barHtml).toContain('换人托管')
    expect(barHtml).toContain('主力优先')
    expect(barHtml).toContain('剩余 5 场')

    const editorHtml = renderAutoSubEditor({
      scope: 'lineup',
      plan: activePlan,
      formationId: game.lineup.formationId,
      starters: [],
      bench: [],
    })
    expect(editorHtml).toContain('换人托管已启用')
    expect(editorHtml).toContain('关闭托管，恢复手动设置')
    expect(editorHtml).not.toContain('id="auto-sub-stamina"')
    expect(editorHtml).not.toContain('data-action="auto-sub-cond-add"')

    const offPlan: AutoSubPlan = {
      ...emptyAutoSubs(),
      delegation: { enabled: false, mode: 'main', remainingMatches: 5 },
    }
    const manualHtml = renderAutoSubEditor({
      scope: 'lineup',
      plan: offPlan,
      formationId: game.lineup.formationId,
      starters: [],
      bench: [],
    })
    expect(manualHtml).toContain('id="auto-sub-stamina"')
    expect(manualHtml).not.toContain('换人托管已启用')
  })
})
