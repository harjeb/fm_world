import { describe, expect, it } from 'vitest'
import { ROLES } from '../src/game/data/roles.ts'
import {
  attackingOffBallTarget,
  defendingOffBallTarget,
  progressOf,
  type OffBallContext,
  type OffBallOpponent,
} from '../src/game/match/pitch.ts'
import { GOAL_Y, PITCH_LENGTH, PITCH_WIDTH } from '../src/game/match/team.ts'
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

type PosOverrides = {
  side?: MatchSide
  ball?: { x: number; y: number }
  offBall?: number
  runPreference?: number
  opponents?: OffBallOpponent[]
  marked?: { x: number; y: number } | null
  line?: 'low' | 'mid' | 'high'
}

function posContext(
  roleId: RoleId,
  position: OffBallContext['position'],
  anchor: { x: number; y: number },
  overrides: PosOverrides = {},
): OffBallContext {
  const side = overrides.side ?? 'home'
  const ball = overrides.ball ?? { x: 50, y: GOAL_Y }
  return {
    side,
    position,
    roleId,
    role: ROLES[roleId],
    anchor,
    ball,
    carrier: { id: 'carrier', x: ball.x, y: ball.y, side },
    line: overrides.line ?? 'mid',
    mentalityShift: 0,
    offBall: overrides.offBall ?? 60,
    defPos: 60,
    runPreference: overrides.runPreference ?? 0,
    opponents: overrides.opponents,
    marked: overrides.marked ?? null,
  }
}

/** 4-3-3 各槽位锚点（主队视角）：左边锋、左后卫、后腰、左中卫。 */
const LW_ANCHOR = { x: 0.64 * PITCH_LENGTH, y: 0.14 * PITCH_WIDTH }
const LB_ANCHOR = { x: 0.22 * PITCH_LENGTH, y: 0.1 * PITCH_WIDTH }
const CM_ANCHOR = { x: 0.35 * PITCH_LENGTH, y: GOAL_Y }
const CBL_ANCHOR = { x: 0.19 * PITCH_LENGTH, y: 0.37 * PITCH_WIDTH }

function attackingProfile(
  roleId: RoleId,
  position: OffBallContext['position'],
  anchor: { x: number; y: number },
  progresses: number[],
  ballY = GOAL_Y,
) {
  const targets = progresses.map((progress) =>
    attackingOffBallTarget(posContext(roleId, position, anchor, { ball: { x: progress * PITCH_LENGTH, y: ballY } })),
  )
  return {
    depth: mean(targets.map((target) => progressOf('home', target.x))),
    width: mean(targets.map((target) => Math.abs(target.y - GOAL_Y))),
    targets,
  }
}

function defendingProfile(
  roleId: RoleId,
  position: OffBallContext['position'],
  anchor: { x: number; y: number },
  balls: { x: number; y: number }[],
  opponents: OffBallOpponent[] = [],
) {
  const targets = balls.map((ball) => defendingOffBallTarget(posContext(roleId, position, anchor, { ball, opponents })))
  return {
    depth: mean(targets.map((target) => progressOf('home', target.x))),
    width: mean(targets.map((target) => Math.abs(target.y - GOAL_Y))),
    targets,
  }
}

describe('W/CM/CB/FB 职责无球站位差异（pitch.ts）', () => {
  it('W 进攻：翼卫套边重叠、突击边路拉宽下底、接应内收支援、内切边锋进入肋部与禁区', () => {
    const progresses = [0.35, 0.5, 0.65, 0.78, 0.88]
    const p = (roleId: RoleId) => attackingProfile(roleId, 'W', LW_ANCHOR, progresses)
    const winger = p('w_winger')
    const support = p('w_support')
    const inside = p('w_inside')
    const back = p('w_back')
    const wingback = p('w_wingback')
    const coverBack = p('w_cover_back')
    // eslint-disable-next-line no-console
    console.log('W attack profile (depth / width m):', {
      winger: [winger.depth, winger.width],
      support: [support.depth, support.width],
      inside: [inside.depth, inside.width],
      back: [back.depth, back.width],
      wingback: [wingback.depth, wingback.width],
      coverBack: [coverBack.depth, coverBack.width],
    })

    // 翼卫套边压得比边后卫更深，边后卫又明显高于留后的内收边卫。
    expect(wingback.depth).toBeGreaterThan(back.depth + 0.02)
    expect(back.depth).toBeGreaterThan(coverBack.depth + 0.08)
    // 突击边路比接应更靠前、更贴边；接应收进肋部，内切边锋进一步占据半空间。
    expect(winger.depth).toBeGreaterThan(support.depth + 0.02)
    expect(winger.width).toBeGreaterThan(support.width + 3)
    expect(support.width).toBeGreaterThan(inside.width + 2)
    expect(inside.width).toBeGreaterThanOrEqual(9)
    expect(inside.width).toBeLessThanOrEqual(15)
    // 内收边卫进攻时收中留后，不贴边，也不越过中线太多。
    expect(coverBack.depth).toBeLessThan(0.5)
    expect(coverBack.width).toBeLessThan(back.width - 6)

    // 前场高球：突击边路压到底线附近并保持宽度；内切边锋进入禁区肋部；翼卫高过边后卫套边。
    const high = (roleId: RoleId) => attackingProfile(roleId, 'W', LW_ANCHOR, [0.85]).targets[0]
    const wingerHigh = high('w_winger')
    const insideHigh = high('w_inside')
    const backHigh = high('w_back')
    const wingbackHigh = high('w_wingback')
    expect(progressOf('home', wingerHigh.x)).toBeGreaterThanOrEqual(0.82)
    expect(Math.abs(wingerHigh.y - GOAL_Y)).toBeGreaterThanOrEqual(16)
    expect(progressOf('home', insideHigh.x)).toBeGreaterThanOrEqual(0.8)
    expect(Math.abs(insideHigh.y - GOAL_Y)).toBeGreaterThanOrEqual(10)
    expect(Math.abs(insideHigh.y - GOAL_Y)).toBeLessThanOrEqual(18)
    expect(Math.abs(wingbackHigh.y - GOAL_Y)).toBeGreaterThanOrEqual(20)
    expect(progressOf('home', wingbackHigh.x)).toBeGreaterThan(progressOf('home', backHigh.x) + 0.02)
  })

  it('W 防守：突击边路保持宽度，接应回防更深并向内收，内切边锋收回肋部', () => {
    const balls = [0.2, 0.35, 0.5].map((progress) => ({ x: progress * PITCH_LENGTH, y: GOAL_Y }))
    const winger = defendingProfile('w_winger', 'W', LW_ANCHOR, balls)
    const support = defendingProfile('w_support', 'W', LW_ANCHOR, balls)
    const inside = defendingProfile('w_inside', 'W', LW_ANCHOR, balls)
    // eslint-disable-next-line no-console
    console.log('W defend profile (depth / width m):', {
      winger: [winger.depth, winger.width],
      support: [support.depth, support.width],
      inside: [inside.depth, inside.width],
    })
    expect(support.depth).toBeLessThanOrEqual(winger.depth + 1e-9)
    expect(support.width).toBeLessThan(winger.width - 2)
    expect(inside.width).toBeLessThan(winger.width - 1.5)
    expect(inside.depth).toBeLessThan(winger.depth)
  })

  it('CM 进攻：节拍器/防守中场深位，组织中场串联，前插中场与肋部前腰后上进入禁区', () => {
    const progresses = [0.3, 0.45, 0.6, 0.75, 0.85]
    const p = (roleId: RoleId) => attackingProfile(roleId, 'CM', CM_ANCHOR, progresses)
    const organizer = p('cm_organizer')
    const regista = p('cm_regista')
    const destroyer = p('cm_destroyer')
    const box2box = p('cm_box2box')
    const mezzala = p('cm_mezzala')
    // eslint-disable-next-line no-console
    console.log('CM attack profile (depth / width m):', {
      organizer: [organizer.depth, organizer.width],
      regista: [regista.depth, regista.width],
      destroyer: [destroyer.depth, destroyer.width],
      box2box: [box2box.depth, box2box.width],
      mezzala: [mezzala.depth, mezzala.width],
    })

    // 节拍器比防守中场更靠后，且每个球况都在防线身前；中场屏障不压进禁区。
    expect(destroyer.depth).toBeGreaterThan(regista.depth + 0.02)
    for (let index = 0; index < progresses.length; index++) {
      expect(regista.targets[index].x).toBeLessThan(destroyer.targets[index].x - 2)
    }
    expect(organizer.depth).toBeGreaterThan(destroyer.depth + 0.1)
    // 前插中场与肋部前腰明显高于组织/拦截组。
    expect(box2box.depth).toBeGreaterThan(organizer.depth + 0.08)
    expect(mezzala.depth).toBeGreaterThan(organizer.depth + 0.08)
    // 肋部前腰落在半空间，前插中场居中后上。
    expect(mezzala.width).toBeGreaterThanOrEqual(10)
    expect(mezzala.width).toBeLessThanOrEqual(16)
    expect(mezzala.width).toBeGreaterThan(box2box.width + 5)
    // 球到前场后两者都形成禁区后上威胁。
    for (const roleId of ['cm_box2box', 'cm_mezzala'] as RoleId[]) {
      for (const progress of [0.8, 0.85, 0.9]) {
        const target = attackingOffBallTarget(posContext(roleId, 'CM', CM_ANCHOR, { ball: { x: progress * PITCH_LENGTH, y: GOAL_Y } }))
        expect(progressOf('home', target.x)).toBeGreaterThanOrEqual(0.8)
        expect(Math.abs(target.y - GOAL_Y)).toBeLessThanOrEqual(18)
      }
    }
    // 深位组不形成禁区后上；球在边路时防守中场最居中封堵弧顶。
    const wideBall = { x: 50 * 1, y: GOAL_Y - 22 }
    const destroyerWide = attackingOffBallTarget(posContext('cm_destroyer', 'CM', CM_ANCHOR, { ball: wideBall }))
    const organizerWide = attackingOffBallTarget(posContext('cm_organizer', 'CM', CM_ANCHOR, { ball: wideBall }))
    const mezzalaWide = attackingOffBallTarget(posContext('cm_mezzala', 'CM', CM_ANCHOR, { ball: wideBall }))
    expect(Math.abs(destroyerWide.y - GOAL_Y)).toBeLessThan(Math.abs(organizerWide.y - GOAL_Y) - 2)
    expect(Math.abs(destroyerWide.y - GOAL_Y)).toBeLessThan(Math.abs(mezzalaWide.y - GOAL_Y) - 5)
  })

  it('CM 防守：防守中场最靠后居中屏障，组织/节拍器层次分明，肋部前腰封肋部', () => {
    const ball = { x: 30, y: GOAL_Y }
    const destroyer = defendingOffBallTarget(posContext('cm_destroyer', 'CM', CM_ANCHOR, { ball }))
    const regista = defendingOffBallTarget(posContext('cm_regista', 'CM', CM_ANCHOR, { ball }))
    const organizer = defendingOffBallTarget(posContext('cm_organizer', 'CM', CM_ANCHOR, { ball }))
    const mezzala = defendingOffBallTarget(posContext('cm_mezzala', 'CM', CM_ANCHOR, { ball }))
    const box2box = defendingOffBallTarget(posContext('cm_box2box', 'CM', CM_ANCHOR, { ball }))
    expect(destroyer.x).toBeLessThan(regista.x - 0.5)
    expect(regista.x).toBeLessThan(organizer.x - 0.5)
    expect(organizer.x).toBeLessThan(mezzala.x + 1e-9)
    expect(mezzala.x).toBeLessThan(box2box.x)
    expect(Math.abs(destroyer.y - GOAL_Y)).toBeLessThanOrEqual(3)
    expect(Math.abs(mezzala.y - GOAL_Y)).toBeGreaterThanOrEqual(10)
    expect(Math.abs(mezzala.y - GOAL_Y)).toBeGreaterThan(Math.abs(destroyer.y - GOAL_Y) + 8)
  })

  it('CB 进攻：出球中卫前压支援并拉开角度，上抢中卫越过中场，拖后中卫留后保护', () => {
    const progresses = [0.25, 0.4, 0.55, 0.7, 0.85]
    const p = (roleId: RoleId) => attackingProfile(roleId, 'CB', CBL_ANCHOR, progresses)
    const cover = p('cb_cover')
    const stopper = p('cb_stopper')
    const ball = p('cb_ball')
    // eslint-disable-next-line no-console
    console.log('CB attack profile (depth / width m):', {
      cover: [cover.depth, cover.width],
      stopper: [stopper.depth, stopper.width],
      ball: [ball.depth, ball.width],
    })
    expect(ball.depth).toBeGreaterThan(stopper.depth + 0.05)
    expect(stopper.depth).toBeGreaterThan(cover.depth + 0.02)
    expect(ball.width).toBeGreaterThan(cover.width + 3)
    for (let index = 0; index < progresses.length; index++) {
      expect(ball.targets[index].x).toBeGreaterThan(stopper.targets[index].x + 1)
      expect(stopper.targets[index].x).toBeGreaterThan(cover.targets[index].x)
      // 拖后中卫始终留在后场保护。
      expect(progressOf('home', cover.targets[index].x)).toBeLessThan(0.34)
    }
  })

  it('CB 防守：上抢中卫顶出防线，拖后中卫回撤补位并在中路形成补位阴影，出球中卫居中', () => {
    const ball = { x: 30, y: GOAL_Y }
    const cover = defendingOffBallTarget(posContext('cb_cover', 'CB', CBL_ANCHOR, { ball }))
    const ballCb = defendingOffBallTarget(posContext('cb_ball', 'CB', CBL_ANCHOR, { ball }))
    const stopper = defendingOffBallTarget(posContext('cb_stopper', 'CB', CBL_ANCHOR, { ball }))
    expect(cover.x).toBeLessThan(ballCb.x)
    expect(ballCb.x).toBeLessThan(stopper.x)
    expect(stopper.x - cover.x).toBeGreaterThanOrEqual(3.5)

    // 中路跑动者穿透时拖后中卫退到其球门侧，上抢中卫仍保持更高层次。
    const runner = { id: 'opp-st', x: 18, y: GOAL_Y, position: 'ST' }
    const throughBall = { x: 35, y: GOAL_Y }
    const coverThreat = defendingOffBallTarget(posContext('cb_cover', 'CB', CBL_ANCHOR, { ball: throughBall, opponents: [runner] }))
    const stopperThreat = defendingOffBallTarget(posContext('cb_stopper', 'CB', CBL_ANCHOR, { ball: throughBall, opponents: [runner] }))
    expect(coverThreat.x).toBeLessThan(runner.x)
    expect(coverThreat.x).toBeLessThan(stopperThreat.x - 5)

    // 补位阴影：球在边路时拖后中卫比上抢中卫更靠中路。
    const wideBall = { x: 30, y: GOAL_Y - 22 }
    const coverWide = defendingOffBallTarget(posContext('cb_cover', 'CB', CBL_ANCHOR, { ball: wideBall }))
    const stopperWide = defendingOffBallTarget(posContext('cb_stopper', 'CB', CBL_ANCHOR, { ball: wideBall }))
    expect(Math.abs(coverWide.y - GOAL_Y)).toBeLessThan(Math.abs(stopperWide.y - GOAL_Y) - 1.5)
  })

  it('FB 进攻：翼卫压上套边最深，边后卫稳健压上，内收边卫收中留后不压上', () => {
    const progresses = [0.35, 0.5, 0.65, 0.78, 0.88]
    const p = (roleId: RoleId) => attackingProfile(roleId, 'W', LB_ANCHOR, progresses)
    const back = p('w_back')
    const wingback = p('w_wingback')
    const coverBack = p('w_cover_back')
    // eslint-disable-next-line no-console
    console.log('FB attack profile (depth / width m):', {
      back: [back.depth, back.width],
      wingback: [wingback.depth, wingback.width],
      coverBack: [coverBack.depth, coverBack.width],
    })
    expect(wingback.depth).toBeGreaterThan(back.depth + 0.04)
    expect(back.depth).toBeGreaterThan(coverBack.depth + 0.06)
    expect(coverBack.width).toBeLessThan(back.width - 8)
    expect(wingback.width).toBeGreaterThanOrEqual(back.width)

    // 前场套边重叠：翼卫明显高过边后卫，同时保持边路宽度。
    const high = (roleId: RoleId) => attackingProfile(roleId, 'W', LB_ANCHOR, [0.85]).targets[0]
    const wingbackHigh = high('w_wingback')
    const backHigh = high('w_back')
    expect(progressOf('home', wingbackHigh.x)).toBeGreaterThan(progressOf('home', backHigh.x) + 0.04)
    expect(Math.abs(wingbackHigh.y - GOAL_Y)).toBeGreaterThanOrEqual(18)
  })

  it('FB 防守：内收边卫最深最收中，边后卫居中，翼卫高位宽防并在中路威胁时回收', () => {
    const wideBalls = [
      { x: 40, y: GOAL_Y - 22 },
      { x: 50, y: GOAL_Y - 12 },
      { x: 30, y: GOAL_Y + 18 },
    ]
    const back = defendingProfile('w_back', 'W', LB_ANCHOR, wideBalls)
    const wingback = defendingProfile('w_wingback', 'W', LB_ANCHOR, wideBalls)
    const coverBack = defendingProfile('w_cover_back', 'W', LB_ANCHOR, wideBalls)
    // eslint-disable-next-line no-console
    console.log('FB defend wide profile (depth / width m):', {
      back: [back.depth, back.width],
      wingback: [wingback.depth, wingback.width],
      coverBack: [coverBack.depth, coverBack.width],
    })
    expect(wingback.depth).toBeGreaterThan(back.depth + 0.015)
    expect(back.depth).toBeGreaterThan(coverBack.depth + 0.02)
    expect(wingback.width).toBeGreaterThan(back.width + 1)
    expect(back.width).toBeGreaterThan(coverBack.width + 1.5)

    // 中路威胁出现时三人都回收到跑动者球门侧并内收，但翼卫仍比边后卫更靠前更宽。
    const runner = { id: 'opp-st', x: 20, y: GOAL_Y, position: 'ST' }
    const threatBall = { x: 28, y: GOAL_Y }
    const backT = defendingProfile('w_back', 'W', LB_ANCHOR, [threatBall], [runner]).targets[0]
    const wingbackT = defendingProfile('w_wingback', 'W', LB_ANCHOR, [threatBall], [runner]).targets[0]
    const coverT = defendingProfile('w_cover_back', 'W', LB_ANCHOR, [threatBall], [runner]).targets[0]
    for (const target of [backT, wingbackT, coverT]) {
      expect(target.x).toBeLessThan(runner.x)
      expect(Math.abs(target.y - GOAL_Y)).toBeLessThanOrEqual(14)
    }
    expect(coverT.x).toBeLessThan(backT.x)
    expect(backT.x).toBeLessThan(wingbackT.x)
    expect(Math.abs(wingbackT.y - GOAL_Y)).toBeGreaterThan(Math.abs(backT.y - GOAL_Y) + 0.5)
  })

  it('主客场镜像：W/CM/CB 职责相对深度与横向宽度保持一致', () => {
    const mirror = (point: { x: number; y: number }) => ({ x: PITCH_LENGTH - point.x, y: PITCH_WIDTH - point.y })
    const awayAnchor = (anchor: { x: number; y: number }) => mirror(anchor)
    const mirrorDepth = (side: MatchSide, roleId: RoleId, position: OffBallContext['position'], anchor: { x: number; y: number }, progresses: number[]) => {
      const targets = progresses.map((progress) => {
        const ball = mirror({ x: progress * PITCH_LENGTH, y: GOAL_Y })
        return attackingOffBallTarget(posContext(roleId, position, awayAnchor(anchor), { side, ball }))
      })
      return {
        depth: mean(targets.map((target) => progressOf('away', target.x))),
        width: mean(targets.map((target) => Math.abs(target.y - GOAL_Y))),
      }
    }
    const progresses = [0.35, 0.55, 0.75, 0.85]
    for (const [roleId, position, anchor] of [
      ['w_wingback', 'W', LB_ANCHOR],
      ['w_inside', 'W', LW_ANCHOR],
      ['cm_mezzala', 'CM', CM_ANCHOR],
      ['cb_ball', 'CB', CBL_ANCHOR],
    ] as [RoleId, OffBallContext['position'], { x: number; y: number }][]) {
      const home = attackingProfile(roleId, position, anchor, progresses)
      const away = mirrorDepth('away', roleId, position, anchor, progresses)
      expect(away.depth, roleId).toBeCloseTo(home.depth, 1)
      expect(away.width, roleId).toBeCloseTo(home.width, 0)
    }
  })
})
