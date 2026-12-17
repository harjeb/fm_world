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
import { auditRoleData, ROLE_GROUPS, runProbe, type Args, type RoleMetrics } from '../scripts/role-differentiation.ts'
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

  it('W/CM/CB/FB 数据字段与职责描述一致', () => {
    const CM = ROLE_GROUPS.CM
    const CB = ROLE_GROUPS.CB
    // W：w_winger/w_wingback 拉满宽度，w_inside 收窄，w_cover_back 留后，w_support 偏接应。
    expect(ROLES.w_winger.widthBias).toBe(1)
    expect(ROLES.w_wingback.widthBias).toBe(1)
    expect(ROLES.w_inside.widthBias).toBeLessThan(ROLES.w_winger.widthBias)
    expect(ROLES.w_support.supportBias).toBeGreaterThan(ROLES.w_winger.supportBias)
    expect(ROLES.w_cover_back.holdBack).toBe(true)
    expect(ROLES.w_back.holdBack).toBe(false)
    expect(ROLES.w_wingback.forwardRun).toBeGreaterThan(ROLES.w_back.forwardRun)
    // CM：destroyer 压迫最高且留后；organizer 接应最高；box2box 前插最多；regista 留后组织；mezzala 最拉边/肋部且不锁后。
    const maxCmPress = Math.max(...CM.map((r) => ROLES[r].pressBias))
    expect(ROLES.cm_destroyer.pressBias).toBe(maxCmPress)
    expect(ROLES.cm_destroyer.holdBack).toBe(true)
    expect(ROLES.cm_organizer.supportBias).toBe(Math.max(...CM.map((r) => ROLES[r].supportBias)))
    expect(ROLES.cm_box2box.forwardRun).toBeGreaterThan(ROLES.cm_organizer.forwardRun)
    expect(ROLES.cm_box2box.forwardRun).toBeGreaterThan(ROLES.cm_regista.forwardRun)
    expect(ROLES.cm_regista.holdBack).toBe(true)
    expect(ROLES.cm_mezzala.widthBias).toBe(Math.max(...CM.map((r) => ROLES[r].widthBias)))
    expect(ROLES.cm_mezzala.holdBack).toBe(false)
    // CB：stopper 上抢、cover 留后、ball 出球支援。
    expect(ROLES.cb_stopper.pressBias).toBeGreaterThan(ROLES.cb_cover.pressBias)
    expect(ROLES.cb_stopper.holdBack).toBe(false)
    expect(ROLES.cb_cover.holdBack).toBe(true)
    expect(ROLES.cb_ball.supportBias).toBe(Math.max(...CB.map((r) => ROLES[r].supportBias)))
    expect(ROLES.cb_ball.forwardRun).toBeGreaterThan(ROLES.cb_cover.forwardRun)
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
      matches: 4,
      seed: 1,
      duration: 900,
      roles: [...ST_ROLES, 'w_winger', 'w_cover_back'],
      json: true,
      sampleSec: 0.5,
      all: false,
    }
    const result = runProbe(args)
    byRole = new Map(result.metrics.map((metric) => [metric.role, metric]))
  }, 180_000)

  it('探针跑通真实 MatchEngine 并产出可解释的采样与动作数据', () => {
    expect(byRole.size).toBe(7)
    for (const metric of byRole.values()) {
      expect(metric.matches).toBe(4)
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
    // 支援动作：影锋接到的队友传球明显多于终结前锋，禁区存在感与前插低于终结前锋。
    expect(ss.actions.passTargetsPerMatch).toBeGreaterThan(finisher.actions.passTargetsPerMatch * 1.5)
    expect(finisher.attacking.depthRunShare).toBeGreaterThan(ss.attacking.depthRunShare + 0.2)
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
    expect(target.actions.centralTargetsPerMatch).toBeGreaterThan(target.actions.channelTargetsPerMatch)
    expect(ss.actions.channelTargetsPerMatch).toBeGreaterThan(target.actions.channelTargetsPerMatch + 0.2)
    expect(ss.actions.passTargetsPerMatch).toBeGreaterThan(finisher.actions.passTargetsPerMatch * 1.5)
    expect(target.actions.passTargetsPerMatch).toBeGreaterThan(finisher.actions.passTargetsPerMatch * 1.5)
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

describe('W/CM/CB/FB 真实引擎职责行为分离（探针）', () => {
  let byRole: Map<RoleId, RoleMetrics>
  let byLb: Map<RoleId, RoleMetrics>

  beforeAll(() => {
    const args: Args = {
      matches: 4,
      seed: 1,
      duration: 900,
      roles: [...ROLE_GROUPS.W, ...ROLE_GROUPS.CM, ...ROLE_GROUPS.CB],
      json: true,
      sampleSec: 0.5,
      all: false,
    }
    byRole = new Map(runProbe(args).metrics.map((metric) => [metric.role, metric]))
    const lbArgs: Args = {
      matches: 2,
      seed: 1,
      duration: 900,
      roles: ROLE_GROUPS.FB,
      json: true,
      sampleSec: 0.5,
      all: false,
      slot: 'lb',
    }
    byLb = new Map(runProbe(lbArgs).metrics.map((metric) => [metric.role, metric]))
  }, 180_000)

  it('探针为 W/CM/CB 每个职责产出完整的宽度/肋部/下底/防守/传球指标', () => {
    expect(byRole.size).toBe(14)
    for (const metric of byRole.values()) {
      expect(metric.matches).toBe(4)
      expect(metric.attacking.samples).toBeGreaterThan(100)
      expect(metric.defending.samples).toBeGreaterThan(100)
      for (const value of [
        metric.attacking.halfSpaceShare, metric.attacking.wideShare, metric.attacking.bylineShare,
        metric.attacking.boxShare, metric.attacking.dropToOwnHalfShare, metric.attacking.lowBallMeanDepth,
        metric.defending.meanWidth, metric.defending.tuckShare, metric.defending.ownThirdShare,
        metric.defending.wideDefShare, metric.defending.meanDistanceToNearestOpponent,
        metric.defending.presserShare, metric.defending.presserActionsPerMatch,
        metric.actions.crossPassesPerMatch, metric.actions.bylineCrossesPerMatch, metric.actions.longPassesPerMatch,
        metric.actions.progressivePassesPerMatch, metric.actions.meanPassForward, metric.actions.meanPassDistance,
        metric.actions.cutInsideDribblesPerMatch, metric.actions.bylineDribblesPerMatch,
        metric.actions.crossTargetsPerMatch, metric.actions.halfSpaceTargetsPerMatch,
        metric.actions.wideTargetsPerMatch, metric.actions.boxTargetsPerMatch,
        metric.actions.wideActionShare, metric.actions.halfSpaceActionShare, metric.actions.finalThirdActionShare,
        metric.actions.meanActionWidth, metric.actions.meanActionDepth,
        metric.perPlayerPerMatch.tackles, metric.perPlayerPerMatch.tackleAttempts, metric.perPlayerPerMatch.interceptions,
      ]) {
        expect(Number.isFinite(value)).toBe(true)
      }
      expect(metric.actions.wideActionShare + metric.actions.halfSpaceActionShare).toBeLessThanOrEqual(1.0001)
      expect(metric.actions.finalThirdActionShare).toBeGreaterThanOrEqual(0)
      expect(metric.actions.finalThirdActionShare).toBeLessThanOrEqual(1)
    }
  })

  it('W：内收边卫 w_cover_back 明显留后收中，边锋/接应/内切压上拉宽', () => {
    const winger = byRole.get('w_winger')!
    const support = byRole.get('w_support')!
    const inside = byRole.get('w_inside')!
    const back = byRole.get('w_back')!
    const coverBack = byRole.get('w_cover_back')!
    const wingback = byRole.get('w_wingback')!
    for (const attacker of [winger, support, inside]) {
      expect(attacker.attacking.meanDepth).toBeGreaterThan(coverBack.attacking.meanDepth + 0.1)
      expect(attacker.attacking.finalThirdShare).toBeGreaterThan(coverBack.attacking.finalThirdShare + 0.3)
    }
    // 边锋与内切边锋会进禁区；接应型边路按 motion 约束留在禁区外缘，只要求略高于留后边卫。
    expect(winger.attacking.boxShare).toBeGreaterThan(coverBack.attacking.boxShare + 0.02)
    expect(inside.attacking.boxShare).toBeGreaterThan(coverBack.attacking.boxShare + 0.05)
    expect(support.attacking.boxShare).toBeGreaterThan(coverBack.attacking.boxShare)
    // 内收边卫：更靠中路、回撤本方半场、进攻留后、防守退到本方后场并收中。
    expect(coverBack.attacking.meanWidth).toBeLessThan(back.attacking.meanWidth - 1.5)
    expect(coverBack.attacking.meanWidth).toBeLessThan(wingback.attacking.meanWidth - 1.5)
    expect(coverBack.attacking.dropToOwnHalfShare).toBeGreaterThan(0.5)
    expect(coverBack.attacking.dropToOwnHalfShare).toBeGreaterThan(back.attacking.dropToOwnHalfShare + 0.2)
    expect(coverBack.attacking.boxShare).toBeLessThan(0.05)
    expect(coverBack.defending.meanDepth).toBeLessThan(back.defending.meanDepth - 0.05)
    expect(coverBack.defending.ownThirdShare).toBeGreaterThan(back.defending.ownThirdShare + 0.05)
    expect(coverBack.defending.tuckShare).toBeGreaterThan(0.6)
    // 作为后场接应点，内收边卫接到的传球明显多于压上的边后卫。
    expect(coverBack.actions.passTargetsPerMatch).toBeGreaterThan(back.actions.passTargetsPerMatch + 1)
  })

  it('W：w_winger 拉边前插、w_support 收肋接应回防、w_inside 内收进禁区', () => {
    const winger = byRole.get('w_winger')!
    const support = byRole.get('w_support')!
    const inside = byRole.get('w_inside')!
    const coverBack = byRole.get('w_cover_back')!
    // 突击边路更贴边、更靠前、更多前插；边路接应收进肋部、接应传球更多、回防压迫高于留后边卫。
    expect(winger.attacking.wideShare).toBeGreaterThan(support.attacking.wideShare + 0.03)
    expect(winger.attacking.meanWidth).toBeGreaterThan(support.attacking.meanWidth + 0.8)
    expect(winger.attacking.depthRunShare).toBeGreaterThan(support.attacking.depthRunShare + 0.05)
    expect(support.attacking.halfSpaceShare).toBeGreaterThan(winger.attacking.halfSpaceShare + 0.02)
    expect(support.actions.passActionsPerMatch).toBeGreaterThan(winger.actions.passActionsPerMatch + 1)
    expect(support.actions.passTargetsPerMatch).toBeGreaterThan(winger.actions.passTargetsPerMatch + 0.5)
    expect(support.defending.presserShare).toBeGreaterThan(coverBack.defending.presserShare + 0.05)
    expect(winger.defending.presserShare).toBeGreaterThan(coverBack.defending.presserShare + 0.05)
    // 内切边锋明显收窄并更多进入禁区/接禁区传球，更多内切而非下底；突击边路更多下底。
    expect(inside.attacking.meanWidth).toBeLessThan(support.attacking.meanWidth - 1)
    expect(inside.attacking.meanWidth).toBeLessThan(winger.attacking.meanWidth - 2)
    expect(inside.attacking.boxShare).toBeGreaterThan(winger.attacking.boxShare + 0.02)
    expect(inside.actions.boxTargetsPerMatch).toBeGreaterThan(winger.actions.boxTargetsPerMatch + 0.2)
    expect(inside.actions.cutInsideDribblesPerMatch).toBeGreaterThanOrEqual(winger.actions.cutInsideDribblesPerMatch)
    expect(inside.actions.cutInsideDribblesPerMatch).toBeGreaterThan(support.actions.cutInsideDribblesPerMatch + 0.5)
    expect(inside.actions.cutInsideDribblesPerMatch).toBeGreaterThan(coverBack.actions.cutInsideDribblesPerMatch + 0.2)
    expect(winger.actions.bylineDribblesPerMatch).toBeGreaterThan(inside.actions.bylineDribblesPerMatch)
    expect(winger.attacking.bylineShare).toBeGreaterThan(inside.attacking.bylineShare)
  })

  it('W/FB：在边后卫槽位 lb 上，w_wingback 压上套边、w_cover_back 收中、w_back 守宽', () => {
    const back = byLb.get('w_back')!
    const coverBack = byLb.get('w_cover_back')!
    const wingback = byLb.get('w_wingback')!
    expect(byLb.size).toBe(3)
    expect(wingback.attacking.meanDepth).toBeGreaterThan(back.attacking.meanDepth + 0.05)
    expect(wingback.attacking.finalThirdShare).toBeGreaterThan(back.attacking.finalThirdShare + 0.03)
    expect(wingback.attacking.meanDepth).toBeGreaterThan(coverBack.attacking.meanDepth + 0.08)
    expect(wingback.attacking.wideShare).toBeGreaterThan(back.attacking.wideShare + 0.05)
    expect(wingback.attacking.bylineShare).toBeGreaterThan(back.attacking.bylineShare + 0.01)
    expect(coverBack.attacking.meanWidth).toBeLessThan(back.attacking.meanWidth - 2)
    expect(coverBack.attacking.wideShare).toBeLessThan(back.attacking.wideShare - 0.1)
    expect(coverBack.attacking.halfSpaceShare).toBeGreaterThan(back.attacking.halfSpaceShare + 0.05)
    expect(coverBack.defending.meanDepth).toBeLessThan(wingback.defending.meanDepth - 0.05)
    expect(coverBack.defending.tuckShare).toBeGreaterThan(back.defending.tuckShare + 0.1)
    // lw 槽位上翼卫同样以宽度/下底占比与普通边后卫拉开差距。
    const lwWingback = byRole.get('w_wingback')!
    const lwBack = byRole.get('w_back')!
    expect(lwWingback.attacking.wideShare).toBeGreaterThan(lwBack.attacking.wideShare + 0.05)
    expect(lwWingback.attacking.bylineShare).toBeGreaterThan(lwBack.attacking.bylineShare)
    expect(lwWingback.attacking.meanWidth).toBeGreaterThan(lwBack.attacking.meanWidth + 0.3)
  })

  it('CM：cm_regista 拖后调度、cm_destroyer 防守拦截、cm_box2box 后上进禁区、cm_organizer 串联出球', () => {
    const organizer = byRole.get('cm_organizer')!
    const destroyer = byRole.get('cm_destroyer')!
    const box2box = byRole.get('cm_box2box')!
    const regista = byRole.get('cm_regista')!
    // 节拍器：站位最深、回撤接球最深、压迫最少。
    expect(regista.attacking.meanDepth).toBeLessThan(organizer.attacking.meanDepth - 0.03)
    expect(regista.attacking.meanDepth).toBeLessThan(box2box.attacking.meanDepth - 0.1)
    expect(regista.attacking.lowBallMeanDepth).toBeLessThan(organizer.attacking.lowBallMeanDepth - 0.02)
    expect(regista.attacking.lowBallMeanDepth).toBeLessThan(box2box.attacking.lowBallMeanDepth - 0.1)
    expect(regista.attacking.dropToOwnHalfShare).toBeGreaterThan(0.95)
    // 节拍器调度：长传转移/向前传球风险高于组织中场、前插中场与防守中场。
    expect(regista.actions.longPassesPerMatch).toBeGreaterThan(organizer.actions.longPassesPerMatch + 0.2)
    expect(regista.actions.longPassesPerMatch).toBeGreaterThan(box2box.actions.longPassesPerMatch + 0.1)
    expect(regista.actions.longPassesPerMatch).toBeGreaterThan(destroyer.actions.longPassesPerMatch)
    expect(regista.actions.meanPassForward).toBeGreaterThan(box2box.actions.meanPassForward + 0.02)
    expect(regista.actions.meanPassForward).toBeGreaterThan(destroyer.actions.meanPassForward + 0.02)
    expect(regista.defending.presserShare).toBeLessThan(destroyer.defending.presserShare)
    expect(regista.defending.presserShare).toBeLessThan(box2box.defending.presserShare)
    // 防守中场：站在禁区外护防线、对抗参与最多、比节拍器/组织中场更积极压迫。
    expect(destroyer.attacking.boxShare).toBeLessThan(box2box.attacking.boxShare - 0.02)
    expect(destroyer.attacking.meanDepth).toBeLessThan(box2box.attacking.meanDepth - 0.05)
    expect(destroyer.perPlayerPerMatch.tackleAttempts).toBeGreaterThan(organizer.perPlayerPerMatch.tackleAttempts + 0.2)
    expect(destroyer.perPlayerPerMatch.tackleAttempts).toBeGreaterThan(regista.perPlayerPerMatch.tackleAttempts + 0.2)
    expect(destroyer.defending.presserShare).toBeGreaterThan(regista.defending.presserShare + 0.02)
    expect(destroyer.defending.presserActionsPerMatch).toBeGreaterThan(organizer.defending.presserActionsPerMatch * 1.2)
    // 前插中场：最靠前、禁区到达、禁区接球与射门最多。
    expect(box2box.attacking.meanDepth).toBeGreaterThan(destroyer.attacking.meanDepth + 0.05)
    expect(box2box.attacking.meanDepth).toBeGreaterThan(regista.attacking.meanDepth + 0.1)
    expect(box2box.attacking.boxShare).toBeGreaterThan(destroyer.attacking.boxShare + 0.03)
    expect(box2box.attacking.boxShare).toBeGreaterThan(regista.attacking.boxShare + 0.03)
    expect(box2box.actions.boxTargetsPerMatch).toBeGreaterThan(destroyer.actions.boxTargetsPerMatch + 0.2)
    expect(box2box.actions.boxTargetsPerMatch).toBeGreaterThan(regista.actions.boxTargetsPerMatch + 0.2)
    expect(box2box.attacking.finalThirdShare).toBeGreaterThan(destroyer.attacking.finalThirdShare + 0.05)
    expect(box2box.attacking.finalThirdShare).toBeGreaterThan(regista.attacking.finalThirdShare + 0.05)
    expect(box2box.perPlayerPerMatch.shots).toBeGreaterThan(regista.perPlayerPerMatch.shots + 0.2)
    // 组织中场：比前插中场更多回撤串联且不早进禁区，比防守中场更靠外/肋部、压迫更少、传球更向前、不黏球。
    expect(organizer.attacking.linkUpShare).toBeGreaterThan(box2box.attacking.linkUpShare + 0.05)
    expect(organizer.attacking.meanDepth).toBeLessThan(box2box.attacking.meanDepth - 0.1)
    expect(organizer.attacking.boxShare).toBeLessThan(box2box.attacking.boxShare - 0.03)
    expect(organizer.attacking.meanWidth).toBeGreaterThan(destroyer.attacking.meanWidth + 0.5)
    expect(organizer.attacking.halfSpaceShare).toBeGreaterThan(destroyer.attacking.halfSpaceShare)
    expect(organizer.defending.presserShare).toBeLessThan(destroyer.defending.presserShare - 0.02)
    expect(organizer.actions.meanPassForward).toBeGreaterThan(destroyer.actions.meanPassForward + 0.01)
    expect(organizer.actions.dribbleActionsPerMatch).toBeLessThan(destroyer.actions.dribbleActionsPerMatch * 0.7)
  })

  it('CM：cm_mezzala 固定拉向肋部半空间，与中路组织/防守/前插中场明显不同', () => {
    const mezzala = byRole.get('cm_mezzala')!
    const others = ['cm_organizer', 'cm_destroyer', 'cm_box2box', 'cm_regista'].map((role) => byRole.get(role as RoleId)!)
    const maxWidth = Math.max(...others.map((m) => m.attacking.meanWidth))
    const maxHalfSpace = Math.max(...others.map((m) => m.attacking.halfSpaceShare))
    const maxHalfSpaceTargets = Math.max(...others.map((m) => m.actions.halfSpaceTargetsPerMatch))
    const maxHalfSpaceAction = Math.max(...others.map((m) => m.actions.halfSpaceActionShare))
    const organizer = byRole.get('cm_organizer')!
    const destroyer = byRole.get('cm_destroyer')!
    const regista = byRole.get('cm_regista')!
    expect(mezzala.attacking.meanWidth).toBeGreaterThan(maxWidth + 3)
    expect(mezzala.attacking.halfSpaceShare).toBeGreaterThan(maxHalfSpace + 0.15)
    expect(mezzala.actions.halfSpaceTargetsPerMatch).toBeGreaterThan(maxHalfSpaceTargets + 2)
    expect(mezzala.actions.halfSpaceActionShare).toBeGreaterThan(maxHalfSpaceAction + 0.05)
    // 半空间接球后也能进入禁区形成威胁，而不是只横在中场。
    expect(mezzala.attacking.boxShare).toBeGreaterThan(organizer.attacking.boxShare + 0.02)
    expect(mezzala.attacking.boxShare).toBeGreaterThan(regista.attacking.boxShare + 0.02)
    expect(mezzala.attacking.boxShare).toBeGreaterThan(destroyer.attacking.boxShare + 0.02)
    expect(mezzala.actions.boxTargetsPerMatch).toBeGreaterThan(organizer.actions.boxTargetsPerMatch + 0.2)
    expect(mezzala.actions.boxTargetsPerMatch).toBeGreaterThan(regista.actions.boxTargetsPerMatch + 0.2)
    expect(mezzala.actions.boxTargetsPerMatch).toBeGreaterThan(destroyer.actions.boxTargetsPerMatch + 0.2)
    expect(mezzala.perPlayerPerMatch.shots).toBeGreaterThan(organizer.perPlayerPerMatch.shots + 0.2)
    expect(mezzala.perPlayerPerMatch.shots).toBeGreaterThan(regista.perPlayerPerMatch.shots + 0.2)
    expect(mezzala.attacking.finalThirdShare).toBeGreaterThan(organizer.attacking.finalThirdShare + 0.05)
    expect(mezzala.attacking.finalThirdShare).toBeGreaterThan(destroyer.attacking.finalThirdShare + 0.05)
  })

  it('CB：cb_stopper 上抢高于防线、cb_cover 拖后补位/收中/盯人更紧', () => {
    const stopper = byRole.get('cb_stopper')!
    const cover = byRole.get('cb_cover')!
    const ball = byRole.get('cb_ball')!
    // 上抢中卫：防线更靠前、更少退到本方后场、更多成为第一压迫者。
    expect(stopper.defending.meanDepth).toBeGreaterThan(cover.defending.meanDepth + 0.03)
    expect(stopper.defending.ownThirdShare).toBeLessThan(cover.defending.ownThirdShare - 0.03)
    expect(stopper.defending.presserShare).toBeGreaterThan(cover.defending.presserShare + 0.005)
    expect(stopper.defending.presserShare).toBeGreaterThan(ball.defending.presserShare + 0.005)
    expect(stopper.defending.presserActionsPerMatch).toBeGreaterThan(cover.defending.presserActionsPerMatch + 1)
    expect(stopper.defending.presserActionsPerMatch).toBeGreaterThan(ball.defending.presserActionsPerMatch + 1)
    // 拖后中卫：防线最深、收中比例高、更靠近对手盯人。
    expect(cover.defending.meanDepth).toBeLessThan(stopper.defending.meanDepth - 0.03)
    expect(cover.defending.meanDepth).toBeLessThan(ball.defending.meanDepth - 0.02)
    expect(cover.defending.ownThirdShare).toBeGreaterThan(ball.defending.ownThirdShare + 0.02)
    expect(cover.defending.meanWidth).toBeLessThan(ball.defending.meanWidth - 0.3)
    expect(cover.defending.tuckShare).toBeGreaterThan(stopper.defending.tuckShare)
    expect(cover.defending.tuckShare).toBeGreaterThan(0.88)
    expect(cover.defending.meanDistanceToNearestOpponent).toBeLessThan(ball.defending.meanDistanceToNearestOpponent - 0.1)
  })

  it('CB：cb_ball 控球时向边路/肋部前压支援出球，比 stopper/cover 更宽更靠前', () => {
    const stopper = byRole.get('cb_stopper')!
    const cover = byRole.get('cb_cover')!
    const ball = byRole.get('cb_ball')!
    expect(ball.attacking.meanWidth).toBeGreaterThan(stopper.attacking.meanWidth + 1.5)
    expect(ball.attacking.meanWidth).toBeGreaterThan(cover.attacking.meanWidth + 1.5)
    expect(ball.attacking.halfSpaceShare).toBeGreaterThan(stopper.attacking.halfSpaceShare + 0.05)
    expect(ball.attacking.halfSpaceShare).toBeGreaterThan(cover.attacking.halfSpaceShare + 0.1)
    expect(ball.actions.meanActionWidth).toBeGreaterThan(stopper.actions.meanActionWidth + 1)
    expect(ball.actions.meanActionWidth).toBeGreaterThan(cover.actions.meanActionWidth + 0.8)
    // 出球中卫：更常长传、平均传球距离更长、在肋部半空间接应/出球更多。
    const maxCbLong = Math.max(stopper.actions.longPassesPerMatch, cover.actions.longPassesPerMatch)
    const maxCbDist = Math.max(stopper.actions.meanPassDistance, cover.actions.meanPassDistance)
    const maxCbHalfSpaceTargets = Math.max(stopper.actions.halfSpaceTargetsPerMatch, cover.actions.halfSpaceTargetsPerMatch)
    const maxCbTargets = Math.max(stopper.actions.passTargetsPerMatch, cover.actions.passTargetsPerMatch)
    expect(ball.actions.longPassesPerMatch).toBeGreaterThan(maxCbLong)
    expect(ball.actions.meanPassDistance).toBeGreaterThan(maxCbDist + 0.5)
    expect(ball.actions.halfSpaceTargetsPerMatch).toBeGreaterThan(maxCbHalfSpaceTargets + 0.5)
    expect(ball.actions.passTargetsPerMatch).toBeGreaterThan(maxCbTargets + 0.5)
  })

  it('跨大区层次清晰：W 压上拉宽、CM 居中、CB 最深最窄', () => {
    const winger = byRole.get('w_winger')!
    const organizer = byRole.get('cm_organizer')!
    const box2box = byRole.get('cm_box2box')!
    const ball = byRole.get('cb_ball')!
    const cover = byRole.get('cb_cover')!
    expect(winger.attacking.meanDepth).toBeGreaterThan(organizer.attacking.meanDepth + 0.25)
    expect(box2box.attacking.meanDepth).toBeGreaterThan(ball.attacking.meanDepth + 0.05)
    expect(winger.attacking.meanWidth).toBeGreaterThan(organizer.attacking.meanWidth + 5)
    expect(cover.defending.meanWidth).toBeLessThan(organizer.defending.meanWidth - 1)
  })
})
