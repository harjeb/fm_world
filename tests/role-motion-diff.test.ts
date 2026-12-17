import { describe, expect, it } from 'vitest'
import { ROLES } from '../src/game/data/roles.ts'
import {
  attackingOffBallTarget,
  defendingOffBallTarget,
  progressOf,
  type OffBallContext,
  type OffBallOpponent,
} from '../src/game/match/pitch.ts'
import { GOAL_Y, PITCH_LENGTH } from '../src/game/match/team.ts'
import type { MatchSide } from '../src/game/match/types.ts'
import type { RoleId } from '../src/game/types.ts'

/** 4-3-3 单前锋槽位的绝对锚点（与引擎一致：主队 0.73*100，客队镜像）。 */
function stAnchor(side: MatchSide): { x: number; y: number } {
  return side === 'home' ? { x: 0.73 * PITCH_LENGTH, y: GOAL_Y } : { x: PITCH_LENGTH - 0.73 * PITCH_LENGTH, y: GOAL_Y }
}

type Overrides = {
  side?: MatchSide
  ball?: { x: number; y: number }
  offBall?: number
  runPreference?: number
  opponents?: OffBallOpponent[]
  anchor?: { x: number; y: number }
}

function context(roleId: RoleId, overrides: Overrides = {}): OffBallContext {
  const side = overrides.side ?? 'home'
  const ball = overrides.ball ?? { x: 50, y: GOAL_Y }
  return {
    side,
    position: 'ST',
    roleId,
    role: ROLES[roleId],
    anchor: overrides.anchor ?? stAnchor(side),
    ball,
    carrier: { id: 'carrier', x: ball.x, y: ball.y, side },
    line: 'mid',
    mentalityShift: 0,
    offBall: overrides.offBall ?? 60,
    defPos: 60,
    runPreference: overrides.runPreference ?? 0,
    opponents: overrides.opponents,
    marked: null,
  }
}

const depthOf = (side: MatchSide, x: number) => progressOf(side, x) * PITCH_LENGTH

function mean(values: number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / Math.max(1, values.length)
}

/** 沿进攻方向扫过一串球的位置，返回平均推进深度（0..100 米）。 */
function meanAttackingDepth(roleId: RoleId, progressSamples: number[], side: MatchSide = 'home'): number {
  const depths = progressSamples.map((progress) => {
    const ball = { x: side === 'home' ? progress * PITCH_LENGTH : PITCH_LENGTH - progress * PITCH_LENGTH, y: GOAL_Y }
    const target = attackingOffBallTarget(context(roleId, { side, ball }))
    return depthOf(side, target.x)
  })
  return mean(depths)
}

function meanDefendingDepth(roleId: RoleId, progressSamples: number[], side: MatchSide = 'home'): number {
  const depths = progressSamples.map((progress) => {
    const ball = { x: side === 'home' ? progress * PITCH_LENGTH : PITCH_LENGTH - progress * PITCH_LENGTH, y: GOAL_Y }
    const target = defendingOffBallTarget(context(roleId, { side, ball }))
    return depthOf(side, target.x)
  })
  return mean(depths)
}

describe('前锋职责无球站位差异（pitch.ts）', () => {
  it('后场组织阶段：影锋回撤最深，支点作为更靠前的中路接应点，差距可观测', () => {
    const lowBall = [0.2, 0.26, 0.32, 0.38]
    const shadow = meanAttackingDepth('ss_shadow', lowBall)
    const target = meanAttackingDepth('st_target', lowBall)
    const finisher = meanAttackingDepth('st_finisher', lowBall)
    const runner = meanAttackingDepth('st_runner', lowBall)

    // 影锋落到中场线附近（约 40-46 米），支点回撤较浅（约 50-58 米）。
    expect(shadow).toBeGreaterThan(36)
    expect(shadow).toBeLessThan(47)
    expect(target).toBeGreaterThan(49)
    expect(target).toBeLessThan(60)
    expect(target - shadow).toBeGreaterThanOrEqual(6)

    // 终结者/跑位前锋不参与后场组织，留在高位。
    expect(finisher).toBeGreaterThan(target + 12)
    expect(runner).toBeGreaterThan(target + 10)

    // 影锋回撤时横向游弋接应，支点更居中。
    const ballWide = { x: 0.3 * PITCH_LENGTH, y: GOAL_Y + 10 }
    const shadowWide = attackingOffBallTarget(context('ss_shadow', { ball: ballWide }))
    const targetWide = attackingOffBallTarget(context('st_target', { ball: ballWide }))
    const shadowSide = attackingOffBallTarget(context('ss_shadow', { ball: { x: 30, y: GOAL_Y - 10 } }))
    expect(Math.abs(shadowWide.y - GOAL_Y)).toBeGreaterThan(Math.abs(targetWide.y - GOAL_Y) + 2)
    // 影锋会跟着球换侧，支点横向变化很小。
    expect(shadowWide.y - shadowSide.y).toBeGreaterThan(6)
    expect(Math.abs(targetWide.y - GOAL_Y)).toBeLessThan(5)
  })

  it('前场进攻：跑位前锋冲得最深，终结者居中抢点，支点压入禁区，影锋留在弧顶支援', () => {
    const highBall = [0.66, 0.72, 0.78, 0.84]
    const runner = meanAttackingDepth('st_runner', highBall)
    const finisher = meanAttackingDepth('st_finisher', highBall)
    const target = meanAttackingDepth('st_target', highBall)
    const shadow = meanAttackingDepth('ss_shadow', highBall)

    expect(runner).toBeGreaterThan(finisher + 2)
    expect(finisher).toBeGreaterThan(target + 1)
    expect(target).toBeGreaterThan(shadow + 2)
    expect(shadow).toBeGreaterThan(68)
    expect(shadow).toBeLessThan(82)

    // 跑位前锋从肋部起跑（比终结者的平均站位更靠边），进禁区后内切。
    const wideBall = { x: 0.74 * PITCH_LENGTH, y: GOAL_Y }
    const runnerMid = attackingOffBallTarget(context('st_runner', { ball: { x: 0.58 * PITCH_LENGTH, y: GOAL_Y } }))
    const finisherMid = attackingOffBallTarget(context('st_finisher', { ball: { x: 0.58 * PITCH_LENGTH, y: GOAL_Y } }))
    expect(Math.abs(runnerMid.y - GOAL_Y)).toBeGreaterThan(Math.abs(finisherMid.y - GOAL_Y) + 3)
    const runnerBox = attackingOffBallTarget(context('st_runner', { ball: wideBall }))
    const finisherBox = attackingOffBallTarget(context('st_finisher', { ball: wideBall }))
    // 抢点时两者都收在中路禁区（距中路 <= 8 米）。
    expect(Math.abs(runnerBox.y - GOAL_Y)).toBeLessThanOrEqual(8)
    expect(Math.abs(finisherBox.y - GOAL_Y)).toBeLessThanOrEqual(6)
    // 终结者在禁区内；跑位前锋已经在最后防线身后。
    expect(depthOf('home', finisherBox.x)).toBeGreaterThanOrEqual(82)
    expect(depthOf('home', runnerBox.x)).toBeGreaterThan(depthOf('home', finisherBox.x))
  })

  it('有对手防线时：终结者贴最后一名后卫肩线，跑位前锋越线冲击身后', () => {
    const lineX = 0.74 * PITCH_LENGTH
    const opponents: OffBallOpponent[] = [
      { id: 'gk', x: 94, y: GOAL_Y, position: 'GK' },
      { id: 'cbl', x: lineX, y: 42, position: 'CB' },
      { id: 'cbr', x: lineX - 2, y: 58, position: 'CB' },
      { id: 'lb', x: lineX - 4, y: 18, position: 'W' },
    ]
    const ball = { x: 0.52 * PITCH_LENGTH, y: GOAL_Y }
    const finisher = attackingOffBallTarget(context('st_finisher', { ball, opponents }))
    const runner = attackingOffBallTarget(context('st_runner', { ball, opponents }))
    // 终结者保持在最后一条防线肩线上（不越线太多，也不回撤）。
    expect(finisher.x - lineX).toBeGreaterThanOrEqual(0)
    expect(finisher.x - lineX).toBeLessThanOrEqual(4)
    // 跑位前锋要的是防线身后的空间。
    expect(runner.x - lineX).toBeGreaterThanOrEqual(7)
    expect(runner.x).toBeGreaterThan(finisher.x + 5)
    // 门将不应被当作最后防线。
    const deepGk = [{ id: 'gk', x: 96, y: GOAL_Y, position: 'GK' }]
    const vsGkOnly = attackingOffBallTarget(context('st_finisher', { ball, opponents: deepGk }))
    expect(vsGkOnly.x).toBeLessThan(94)
  })

  it('防守站位：逼抢前锋顶得最高并靠向球侧，影锋回撤比支点更深，跑位前锋拉边', () => {
    const balls = [0.15, 0.3, 0.45, 0.6, 0.75, 0.85]
    const pressing = meanDefendingDepth('st_pressing', balls)
    const runner = meanDefendingDepth('st_runner', balls)
    const target = meanDefendingDepth('st_target', balls)
    const shadow = meanDefendingDepth('ss_shadow', balls)
    const finisher = meanDefendingDepth('st_finisher', balls)

    expect(pressing).toBeGreaterThan(runner + 2)
    expect(runner).toBeGreaterThan(target + 1)
    expect(target).toBeGreaterThan(finisher + 1)
    expect(target).toBeGreaterThan(shadow + 1.5)
    expect(shadow).toBeGreaterThan(33)

    // 对手在后场出球（球推进到 0.8）时，逼抢前锋已经压到对方半场。
    const highBall = { x: 0.8 * PITCH_LENGTH, y: GOAL_Y }
    const pressingHigh = defendingOffBallTarget(context('st_pressing', { ball: highBall }))
    const finisherHigh = defendingOffBallTarget(context('st_finisher', { ball: highBall }))
    expect(depthOf('home', pressingHigh.x)).toBeGreaterThan(60)
    expect(depthOf('home', pressingHigh.x)).toBeGreaterThan(depthOf('home', finisherHigh.x) + 6)

    // 逼抢前锋在中路防守时顶得更高，并朝球侧横向压迫持球人。
    const sideBall = { x: 0.55 * PITCH_LENGTH, y: GOAL_Y + 10 }
    const pressingSide = defendingOffBallTarget(context('st_pressing', { ball: sideBall }))
    const finisherSide = defendingOffBallTarget(context('st_finisher', { ball: sideBall }))
    expect(depthOf('home', pressingSide.x)).toBeGreaterThan(depthOf('home', finisherSide.x) + 4)
    expect(Math.abs(pressingSide.y - sideBall.y)).toBeLessThan(Math.abs(finisherSide.y - sideBall.y) - 1.5)

    // 跑位前锋防守时拉边等待反击，终结者居中。
    const runnerBall = { x: 0.45 * PITCH_LENGTH, y: GOAL_Y + 10 }
    const runnerDef = defendingOffBallTarget(context('st_runner', { ball: runnerBall }))
    const finisherDef = defendingOffBallTarget(context('st_finisher', { ball: runnerBall }))
    expect(Math.abs(runnerDef.y - GOAL_Y)).toBeGreaterThan(Math.abs(finisherDef.y - GOAL_Y) + 3)
    // 支点和影锋在防守时都保持在中路走廊。
    const targetDef = defendingOffBallTarget(context('st_target', { ball: runnerBall }))
    const shadowDef = defendingOffBallTarget(context('ss_shadow', { ball: runnerBall }))
    expect(Math.abs(targetDef.y - GOAL_Y)).toBeLessThanOrEqual(3)
    expect(Math.abs(shadowDef.y - GOAL_Y)).toBeLessThanOrEqual(3)
  })

  it('主客场镜像：相对纵深与左右关系保持一致', () => {
    const balls = [0.2, 0.35, 0.65, 0.82]
    for (const side of ['home', 'away'] as const) {
      const shadow = meanAttackingDepth('ss_shadow', balls, side)
      const target = meanAttackingDepth('st_target', balls, side)
      expect(target - shadow).toBeGreaterThanOrEqual(5)
      const runner = meanAttackingDepth('st_runner', balls, side)
      const finisher = meanAttackingDepth('st_finisher', balls, side)
      expect(runner).toBeGreaterThan(finisher)
      const defPressing = meanDefendingDepth('st_pressing', balls, side)
      const defShadow = meanDefendingDepth('ss_shadow', balls, side)
      expect(defPressing).toBeGreaterThan(defShadow + 4)
    }
  })

  it('所有新分支随球推进平滑连续，不出现瞬移跳变', () => {
    const roles: RoleId[] = ['st_finisher', 'st_runner', 'st_target', 'st_pressing', 'ss_shadow']
    for (const roleId of roles) {
      let prevAttack: { x: number; y: number } | null = null
      let prevDefend: { x: number; y: number } | null = null
      for (let progress = 0.1; progress <= 0.9 + 1e-9; progress += 0.01) {
        const ball = { x: progress * PITCH_LENGTH, y: GOAL_Y }
        const attack = attackingOffBallTarget(context(roleId, { ball }))
        const defend = defendingOffBallTarget(context(roleId, { ball }))
        if (prevAttack) {
          expect(Math.hypot(attack.x - prevAttack.x, attack.y - prevAttack.y), `${roleId} attack @${progress.toFixed(2)}`).toBeLessThan(2.5)
        }
        if (prevDefend) {
          expect(Math.hypot(defend.x - prevDefend.x, defend.y - prevDefend.y), `${roleId} defend @${progress.toFixed(2)}`).toBeLessThan(2.5)
        }
        prevAttack = attack
        prevDefend = defend
      }
    }
  })

  it('五名前锋职责在相同球况下占据可区分的站位区间', () => {
    const states = [0.2, 0.32, 0.45, 0.58, 0.7, 0.82]
    const attackProfile = (['st_finisher', 'st_runner', 'st_target', 'st_pressing', 'ss_shadow'] as RoleId[]).map((roleId) => {
      const x = attackProfileValue(roleId, states, 'x')
      const y = attackProfileValue(roleId, states, 'y')
      return { roleId, x: Math.round(x * 10) / 10, width: Math.round(y * 10) / 10 }
    })
    // eslint-disable-next-line no-console
    console.log('role attack profile (mean depth m / mean |y-50| m):', attackProfile)
    const byRole = Object.fromEntries(attackProfile.map((item) => [item.roleId, item]))
    expect(byRole.st_runner.x).toBeGreaterThan(byRole.st_finisher.x)
    expect(byRole.st_finisher.x).toBeGreaterThan(byRole.st_target.x)
    expect(byRole.st_target.x).toBeGreaterThan(byRole.ss_shadow.x)
    expect(byRole.st_target.x - byRole.ss_shadow.x).toBeGreaterThanOrEqual(3)
    expect(byRole.st_runner.width).toBeGreaterThan(byRole.st_finisher.width)
    expect(byRole.ss_shadow.width).toBeGreaterThan(byRole.st_target.width)
  })
})

function attackProfileValue(roleId: RoleId, progressSamples: number[], axis: 'x' | 'y'): number {
  const values = progressSamples.map((progress, index) => {
    const ball = { x: progress * PITCH_LENGTH, y: GOAL_Y + (index % 2 === 0 ? 8 : -8) }
    const target = attackingOffBallTarget(context(roleId, { ball }))
    return axis === 'x' ? progressOf('home', target.x) * PITCH_LENGTH : Math.abs(target.y - GOAL_Y)
  })
  return mean(values)
}
