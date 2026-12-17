import { beforeAll, describe, expect, it } from 'vitest'
import {
  ROLES,
  ROLES_BY_PITCH_POSITION,
  ROLES_BY_POSITION,
  defaultRoleForPitchPosition,
  isRoleValidForPitchPosition,
  roleFit,
  rolesForSlot,
} from '../src/game/data/roles.ts'
import { auditRoleData, runProbe, type Args, type RoleMetrics } from '../scripts/role-differentiation.ts'
import { attrRating } from '../src/game/scale.ts'
import type { AttrKey, RoleId } from '../src/game/types.ts'

const ST_ROLES: RoleId[] = ['st_finisher', 'st_runner', 'st_target', 'st_pressing', 'ss_shadow']

describe('职责数据语义审计', () => {
  it('所有职责权重为正且和=1，无球/压迫/宽度参数都在 0..1 内', () => {
    const audit = auditRoleData()
    expect(audit.weightErrors).toEqual([])
    expect(audit.coverageErrors).toEqual([])
    expect(audit.semanticNotes).toEqual([])
    for (const role of Object.values(ROLES)) {
      const total = Object.values(role.weights).reduce((sum, weight) => sum + (weight ?? 0), 0)
      expect(total).toBeCloseTo(1, 6)
      expect(Object.keys(role.weights).length).toBeGreaterThanOrEqual(4)
      expect(role.forwardRun).toBeGreaterThanOrEqual(0)
      expect(role.forwardRun).toBeLessThanOrEqual(1)
      expect(role.pressBias).toBeGreaterThanOrEqual(0)
      expect(role.pressBias).toBeLessThanOrEqual(1)
      expect(role.supportBias).toBeGreaterThanOrEqual(0)
      expect(role.supportBias).toBeLessThanOrEqual(1)
      expect(role.widthBias).toBeGreaterThanOrEqual(0)
      expect(role.widthBias).toBeLessThanOrEqual(1)
    }
    // 回归：st_runner 曾因 composure/dribbling 各 0.1 导致权重和=1.1。
    expect(ROLES.st_runner.weights).toMatchObject({ acceleration: 0.25, speed: 0.2, offBall: 0.25, shooting: 0.2 })
    const runnerWeight = Object.values(ROLES.st_runner.weights).reduce((sum, weight) => sum + (weight ?? 0), 0)
    expect(runnerWeight).toBeCloseTo(1, 6)
  })

  it('职责按位置与实况位置完整覆盖，默认职责是合法列表第一项', () => {
    const allRoles = Object.keys(ROLES) as RoleId[]
    const byPosition = Object.values(ROLES_BY_POSITION).flat()
    expect([...byPosition].sort()).toEqual([...allRoles].sort())
    for (const [pitchPosition, roles] of Object.entries(ROLES_BY_PITCH_POSITION)) {
      expect(roles.length).toBeGreaterThan(0)
      expect(isRoleValidForPitchPosition(defaultRoleForPitchPosition(pitchPosition as keyof typeof ROLES_BY_PITCH_POSITION), pitchPosition as keyof typeof ROLES_BY_PITCH_POSITION)).toBe(true)
    }
    expect(ROLES_BY_PITCH_POSITION.SS[0]).toBe('ss_shadow')
    expect(rolesForSlot({ position: 'ST', x: 0.7 })).toEqual(ROLES_BY_POSITION.ST)
  })

  it('ST/SS 数据字段与角色描述一致', () => {
    // 终结前锋/跑位前锋：最高前插；支点回撤做球；影锋支援串联；逼抢前锋压迫最高。
    expect(ROLES.st_finisher.forwardRun).toBe(1)
    expect(ROLES.st_runner.forwardRun).toBe(1)
    expect(ROLES.st_target.forwardRun).toBeLessThan(ROLES.st_runner.forwardRun)
    expect(ROLES.ss_shadow.supportBias).toBeGreaterThan(ROLES.st_finisher.supportBias)
    expect(ROLES.ss_shadow.supportBias).toBeGreaterThan(ROLES.st_target.supportBias)
    const maxPress = Math.max(...ST_ROLES.map((role) => ROLES[role].pressBias))
    expect(ROLES.st_pressing.pressBias).toBe(maxPress)
    expect(ROLES.st_pressing.pressBias).toBeGreaterThanOrEqual(0.9)
    expect(ROLES.st_pressing.pressBias).toBeGreaterThan(ROLES.st_finisher.pressBias + 0.3)
    // 留后职责必须 holdBack，边路攻击手不应被锁在后场。
    for (const role of ['cb_cover', 'w_cover_back', 'cm_destroyer', 'cm_regista'] as RoleId[]) {
      expect(ROLES[role].holdBack).toBe(true)
    }
    for (const role of ['w_winger', 'w_wingback', 'cm_box2box', 'st_runner'] as RoleId[]) {
      expect(ROLES[role].holdBack).toBe(false)
    }
    expect(ROLES.w_winger.widthBias).toBe(1)
    expect(ROLES.cm_organizer.supportBias).toBe(1)
  })

  it('roleFit 按权重归一化，不会因权重和偏差放大评分', () => {
    const attrs = Object.fromEntries(Object.keys(ROLES.st_runner.weights).map((key) => [key, 60]))
    const expected = Object.entries(ROLES.st_runner.weights).reduce(
      (sum, [key, weight]) => sum + attrRating(key as AttrKey, 60, false) * (weight ?? 0),
      0,
    )
    expect(roleFit(attrs, 'st_runner', false)).toBeCloseTo(expected, 6)
    const scaled = { ...attrs, shooting: 90 }
    const fit = roleFit(scaled, 'st_runner', false)
    expect(fit).toBeGreaterThan(expected)
    expect(fit).toBeCloseTo(expected + (attrRating('shooting', 90, false) - attrRating('shooting', 60, false)) * ROLES.st_runner.weights.shooting!, 6)
  })
})

describe('真实引擎职责行为分离（探针）', () => {
  let byRole: Map<RoleId, RoleMetrics>

  beforeAll(() => {
    const args: Args = {
      matches: 2,
      seed: 1,
      duration: 450,
      roles: [...ST_ROLES, 'w_winger', 'w_cover_back'],
      json: true,
      sampleSec: 0.5,
      all: false,
    }
    const result = runProbe(args)
    byRole = new Map(result.metrics.map((metric) => [metric.role, metric]))
  })

  it('探针跑通真实 MatchEngine 并产出可解释的采样与动作数据', () => {
    expect(byRole.size).toBe(7)
    for (const metric of byRole.values()) {
      expect(metric.matches).toBe(2)
      expect(metric.attacking.samples).toBeGreaterThan(100)
      expect(metric.defending.samples).toBeGreaterThan(100)
      expect(Number.isFinite(metric.attacking.meanDepth)).toBe(true)
      expect(metric.attacking.depthRunShare).toBeGreaterThanOrEqual(0)
      expect(metric.attacking.linkUpShare).toBeGreaterThanOrEqual(0)
      expect(metric.attacking.channelShare).toBeGreaterThanOrEqual(0)
      expect(Number.isFinite(metric.actions.channelTargetsPerMatch)).toBe(true)
      expect(Number.isFinite(metric.actions.centralTargetsPerMatch)).toBe(true)
      expect(Number.isFinite(metric.actions.linkPassesPerMatch)).toBe(true)
      expect(metric.attacking.depthBands['65-80 final third']).toBeGreaterThanOrEqual(0)
      expect(metric.perPlayerPerMatch.touches).toBeGreaterThan(0)
    }
  })

  it('ss_shadow 明显回撤串联：比终结前锋更深回撤、更少进禁区、更多参与传球接应', () => {
    const ss = byRole.get('ss_shadow')!
    const finisher = byRole.get('st_finisher')!
    // 进攻无球深度：终结前锋压在前场，影锋落在中场/防线之间。
    expect(finisher.attacking.meanDepth).toBeGreaterThan(ss.attacking.meanDepth + 0.12)
    expect(finisher.attacking.finalThirdShare).toBeGreaterThan(0.6)
    expect(ss.attacking.finalThirdShare).toBeLessThan(0.45)
    // 热区：终结前锋占据禁区，影锋更多出现在 35-65 米组织/肋部区域。
    expect(finisher.attacking.boxShare).toBeGreaterThan(ss.attacking.boxShare + 0.08)
    expect(ss.attacking.depthBands['35-50 build-up'] + ss.attacking.depthBands['50-65 middle']).toBeGreaterThan(0.45)
    // 回撤：球在己方后场/中场组织时，影锋明显回撤到本方半场，终结前锋留在高位。
    expect(ss.attacking.dropToOwnHalfShare).toBeGreaterThan(0.5)
    expect(ss.attacking.dropToOwnHalfShare).toBeGreaterThan(finisher.attacking.dropToOwnHalfShare + 0.35)
    expect(ss.attacking.lowBallMeanDepth).toBeLessThan(finisher.attacking.lowBallMeanDepth - 0.15)
    // 支援动作：影锋接到的队友传球明显多于终结前锋，射门/禁区存在感低于终结前锋。
    expect(ss.actions.passTargetsPerMatch).toBeGreaterThan(finisher.actions.passTargetsPerMatch * 1.5)
    expect(finisher.perPlayerPerMatch.shots).toBeGreaterThan(ss.perPlayerPerMatch.shots)
  })

  it('st_runner 冲击身后，st_target 回撤做支点，与 ss_shadow 明显不同', () => {
    const ss = byRole.get('ss_shadow')!
    const runner = byRole.get('st_runner')!
    const target = byRole.get('st_target')!
    const finisher = byRole.get('st_finisher')!
    expect(runner.attacking.meanDepth).toBeGreaterThan(ss.attacking.meanDepth + 0.12)
    expect(runner.attacking.finalThirdShare).toBeGreaterThan(0.6)
    expect(runner.attacking.boxShare).toBeGreaterThan(ss.attacking.boxShare + 0.08)
    expect(runner.attacking.aheadOfBallMean).toBeGreaterThan(ss.attacking.aheadOfBallMean + 0.1)
    // 跑位前锋拉边/走通道，终结前锋更居中。
    expect(runner.attacking.channelShare).toBeGreaterThan(finisher.attacking.channelShare)
    expect(runner.attacking.depthRunShare).toBeGreaterThan(ss.attacking.depthRunShare + 0.15)

    // pitch.ts 单一真源：支点更高位背身做支点（~53m），影锋回撤更深进空当（~43m）。
    expect(target.attacking.lowBallMeanDepth).toBeLessThan(0.65)
    expect(target.attacking.lowBallMeanDepth).toBeGreaterThan(ss.attacking.lowBallMeanDepth + 0.03)
    // 支点/影锋回撤到中场串联：linkUp 与后中场发起传球明显高于终结前锋。
    expect(target.attacking.linkUpShare).toBeGreaterThan(finisher.attacking.linkUpShare + 0.2)
    expect(target.actions.linkPassesPerMatch).toBeGreaterThan(finisher.actions.linkPassesPerMatch * 1.5)
    expect(ss.attacking.linkUpShare).toBeGreaterThan(finisher.attacking.linkUpShare + 0.2)
    expect(ss.actions.linkPassesPerMatch).toBeGreaterThan(finisher.actions.linkPassesPerMatch * 1.5)
    expect(target.attacking.lowBallMeanDepth).toBeLessThan(0.55)
    expect(target.actions.passTargetsPerMatch).toBeGreaterThan(runner.actions.passTargetsPerMatch * 1.5)
  })

  it('st_target 高位中路支点 vs ss_shadow 深回撤+肋部游弋，二者行为明显不同', () => {
    const target = byRole.get('st_target')!
    const ss = byRole.get('ss_shadow')!
    const finisher = byRole.get('st_finisher')!
    const runner = byRole.get('st_runner')!
    // 影锋比支点回撤更深、更多进入本方半场；支点保持更高位作为中路接应点，仍低于 65m。
    expect(ss.attacking.dropToOwnHalfShare).toBeGreaterThan(target.attacking.dropToOwnHalfShare + 0.15)
    expect(target.attacking.lowBallMeanDepth).toBeGreaterThan(ss.attacking.lowBallMeanDepth + 0.03)
    expect(target.attacking.lowBallMeanDepth).toBeLessThan(0.65)
    // 支点更居中，影锋更多拉边/走肋部通道。
    expect(target.attacking.centralShare).toBeGreaterThan(ss.attacking.centralShare)
    expect(ss.attacking.channelShare).toBeGreaterThan(target.attacking.channelShare)
    expect(ss.attacking.channelShare).toBeGreaterThan(finisher.attacking.channelShare + 0.05)
    // 支援动作：两者都明显比终结/跑位前锋更多回撤串联与接球；支点更多接中路传球，影锋更多接通道传球。
    expect(target.attacking.linkUpShare).toBeGreaterThan(runner.attacking.linkUpShare + 0.2)
    expect(ss.attacking.linkUpShare).toBeGreaterThan(runner.attacking.linkUpShare + 0.2)
    expect(target.actions.centralTargetsPerMatch).toBeGreaterThan(finisher.actions.centralTargetsPerMatch * 1.2)
    expect(ss.actions.channelTargetsPerMatch).toBeGreaterThan(target.actions.channelTargetsPerMatch)
    expect(ss.actions.passTargetsPerMatch).toBeGreaterThan(finisher.actions.passTargetsPerMatch * 1.5)
    expect(target.actions.passTargetsPerMatch).toBeGreaterThan(runner.actions.passTargetsPerMatch * 1.5)
    expect(target.actions.linkPassesPerMatch).toBeGreaterThan(finisher.actions.linkPassesPerMatch * 1.5)
    expect(ss.actions.linkPassesPerMatch).toBeGreaterThan(finisher.actions.linkPassesPerMatch * 1.5)
  })

  it('st_pressing 比终结前锋更多被选为第一压迫者，且压迫发生在高位', () => {
    const pressing = byRole.get('st_pressing')!
    const finisher = byRole.get('st_finisher')!
    expect(pressing.defending.presserShare).toBeGreaterThan(finisher.defending.presserShare + 0.03)
    expect(pressing.defending.presserActionsPerMatch).toBeGreaterThan(finisher.defending.presserActionsPerMatch * 1.2)
    expect(pressing.defending.highPressShare).toBeGreaterThan(0.8)
  })

  it('跨大区职责同样拉开站位差距：边锋压上拉宽，内收边卫留后', () => {
    const winger = byRole.get('w_winger')!
    const coverBack = byRole.get('w_cover_back')!
    expect(winger.attacking.meanDepth).toBeGreaterThan(coverBack.attacking.meanDepth + 0.1)
    expect(winger.attacking.finalThirdShare).toBeGreaterThan(coverBack.attacking.finalThirdShare + 0.15)
    // 边锋更贴边，内收边卫更靠中路。
    expect(winger.attacking.meanWidth).toBeGreaterThan(coverBack.attacking.meanWidth)
  })
})
