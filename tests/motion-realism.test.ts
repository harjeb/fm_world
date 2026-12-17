import { describe, expect, it } from 'vitest'
import { FORMATION_LIST, FORMATIONS } from '../src/game/data/formations.ts'
import { ROLES } from '../src/game/data/roles.ts'
import {
  attackingOffBallTarget,
  defendingOffBallTarget,
  offBallPositionTarget,
  progressOf,
  type OffBallContext,
} from '../src/game/match/pitch.ts'
import { GOAL_Y, PITCH_LENGTH, PITCH_WIDTH } from '../src/game/match/team.ts'
import type { MatchSide } from '../src/game/match/types.ts'
import type { FormationId, RoleId } from '../src/game/types.ts'

const formation = (id: FormationId) => FORMATIONS[id]

function slotOf(id: FormationId, slotId: string) {
  const slot = formation(id).slots.find((item) => item.id === slotId)
  if (!slot) throw new Error(`missing slot ${slotId} in ${id}`)
  return slot
}

/** 把阵型槽位换算成与引擎一致的、按主客场翻转后的绝对锚点。 */
function anchorOf(side: MatchSide, formationId: FormationId, slotId: string) {
  const slot = slotOf(formationId, slotId)
  return {
    x: side === 'home' ? slot.x * PITCH_LENGTH : PITCH_LENGTH - slot.x * PITCH_LENGTH,
    y: side === 'home' ? slot.y * PITCH_WIDTH : PITCH_WIDTH - slot.y * PITCH_WIDTH,
  }
}

type ContextOverrides = Partial<Omit<OffBallContext, 'anchor' | 'role' | 'position' | 'roleId'>> & {
  side?: MatchSide
  formationId?: FormationId
  slotId: string
  roleId: RoleId
}

function context(overrides: ContextOverrides): OffBallContext {
  const side = overrides.side ?? 'home'
  const formationId = overrides.formationId ?? '4-3-3'
  const slot = slotOf(formationId, overrides.slotId)
  const role = ROLES[overrides.roleId]
  const anchor = anchorOf(side, formationId, overrides.slotId)
  const ball = overrides.ball ?? { x: 50, y: GOAL_Y }
  return {
    side,
    position: slot.position,
    roleId: overrides.roleId,
    role,
    anchor,
    ball,
    carrier: overrides.carrier ?? { id: 'carrier', x: ball.x, y: ball.y, side: side === 'home' ? 'away' : 'home' },
    line: overrides.line ?? 'mid',
    mentalityShift: overrides.mentalityShift ?? 0,
    offBall: overrides.offBall ?? 60,
    defPos: overrides.defPos ?? 60,
    runPreference: overrides.runPreference ?? 0,
    opponents: overrides.opponents,
    marked: overrides.marked ?? null,
  }
}

const distToCenter = (y: number) => Math.abs(y - GOAL_Y)

describe('进攻无球跑位目标', () => {
  it('前锋目标随球推进平滑移动，不会在 progress≈0.35 处被拽回中场', () => {
    const targets: { progress: number; x: number; y: number }[] = []
    for (let progress = 0.2; progress <= 0.75 + 1e-9; progress += 0.01) {
      const ball = { x: progress * PITCH_LENGTH, y: GOAL_Y }
      const target = attackingOffBallTarget(context({ slotId: 'st', roleId: 'st_finisher', ball, carrier: { id: 'c', x: ball.x, y: ball.y, side: 'home' }, line: 'mid' }))
      targets.push({ progress, x: target.x, y: target.y })
    }
    let maxJump = 0
    for (let i = 1; i < targets.length; i++) {
      const dx = targets[i].x - targets[i - 1].x
      expect(dx).toBeGreaterThan(-0.05)
      maxJump = Math.max(maxJump, Math.abs(targets[i].x - targets[i - 1].x), Math.abs(targets[i].y - targets[i - 1].y))
    }
    expect(maxJump).toBeLessThan(2.5)
    // 0.36 附近球仍在后场，中锋必须留在高位，而不是落回中场。
    const at036 = targets.find((item) => Math.abs(item.progress - 0.36) < 1e-6)!
    expect(at036.x).toBeGreaterThan(70)
    expect(at036.x).toBeLessThan(90)
  })

  it('中场前插/回撤同样连续，不在 progress≈0.45 处瞬移', () => {
    let previous: { x: number; y: number } | null = null
    for (let progress = 0.38; progress <= 0.55 + 1e-9; progress += 0.005) {
      const ball = { x: progress * PITCH_LENGTH, y: GOAL_Y }
      const target = attackingOffBallTarget(context({ formationId: '4-3-3', slotId: 'cml', roleId: 'cm_box2box', ball, carrier: { id: 'c', x: ball.x, y: ball.y, side: 'home' } }))
      if (previous) {
        expect(Math.hypot(target.x - previous.x, target.y - previous.y)).toBeLessThan(2.5)
      }
      previous = target
    }
  })
})

describe('防守无球站位目标', () => {
  it('对手前锋从中路插入时，两名边后卫内收保护并回收到跑动者身后', () => {
    const ball = { x: 28, y: GOAL_Y }
    const runner = { id: 'opp-st', x: 20, y: GOAL_Y, position: 'ST' }
    const opponents = [runner]
    const lb = defendingOffBallTarget(context({ slotId: 'lb', roleId: 'w_back', ball, opponents }))
    const rb = defendingOffBallTarget(context({ slotId: 'rb', roleId: 'w_back', ball, opponents }))

    for (const target of [lb, rb]) {
      expect(distToCenter(target.y)).toBeLessThanOrEqual(14)
      // 不再贴着边线（距边线至少 9 米）。
      expect(target.y).toBeGreaterThanOrEqual(9)
      expect(target.y).toBeLessThanOrEqual(PITCH_WIDTH - 9)
      // 回收到中路跑动者的球门侧。
      expect(target.x).toBeLessThan(runner.x)
    }
  })

  it('球在边路时：远端边后卫内收保护后点，近端边后卫保持宽度覆盖传中', () => {
    const ball = { x: 25, y: 8 }
    const lb = defendingOffBallTarget(context({ slotId: 'lb', roleId: 'w_back', ball }))
    const rb = defendingOffBallTarget(context({ slotId: 'rb', roleId: 'w_back', ball }))
    // 近端（左路，球侧）保持一定宽度，不会内收到中路；但也不能钉死在边线（锚点 y=6.4）。
    expect(lb.y).toBeGreaterThan(9)
    expect(lb.y).toBeLessThan(17)
    // 远端（右路）明显内收保护后点。
    expect(distToCenter(rb.y)).toBeLessThanOrEqual(14)
    expect(lb.y).toBeLessThan(rb.y)
  })

  it('球在肋部中路时，近端边后卫也会收窄到 14 米内，不给中路直塞留通道', () => {
    const ball = { x: 30, y: 46 }
    const lb = defendingOffBallTarget(context({ slotId: 'lb', roleId: 'w_back', ball }))
    const rb = defendingOffBallTarget(context({ slotId: 'rb', roleId: 'w_back', ball }))
    expect(distToCenter(lb.y)).toBeLessThanOrEqual(14)
    expect(distToCenter(rb.y)).toBeLessThanOrEqual(14)
  })

  it('中场保护落在防线身前，边锋回收到第二道线而非与后卫重合', () => {
    const ball = { x: 30, y: GOAL_Y }
    const dm = defendingOffBallTarget(context({ slotId: 'cm', roleId: 'cm_destroyer', ball }))
    const lw = defendingOffBallTarget(context({ slotId: 'lw', roleId: 'w_winger', ball }))
    expect(dm.x).toBeGreaterThanOrEqual(30)
    expect(dm.x).toBeLessThanOrEqual(38)
    expect(lw.x).toBeGreaterThanOrEqual(35)
    expect(lw.x).toBeLessThanOrEqual(45)
    expect(lw.x).toBeGreaterThan(dm.x)
  })

  it('球还在前场/边路但对方中锋已从中路插到防线身后时，边后卫仍立即内收', () => {
    // 复现 triage 报告：home RB 原目标 (22.9,51.1)，runner ST (23.6,39.2)，ball (84.7,39.1)。
    const ball = { x: 84.7, y: 39.1 }
    const opponents = [{ id: 'opp-st', x: 23.6, y: 39.2, position: 'ST' }]
    const lb = defendingOffBallTarget(context({ slotId: 'lb', roleId: 'w_back', ball, opponents }))
    const rb = defendingOffBallTarget(context({ slotId: 'rb', roleId: 'w_back', ball, opponents }))
    for (const target of [lb, rb]) {
      expect(distToCenter(target.y)).toBeLessThanOrEqual(14)
    }
    // 球在另一侧（右侧）时，左路远端边后卫仍内收保护后点。
    expect(distToCenter(lb.y)).toBeLessThanOrEqual(14)
  })

  it('防线保持同一高度且落在战术线上，不塌回各自锚点', () => {
    const ball = { x: 30, y: GOAL_Y }
    const cbl = defendingOffBallTarget(context({ slotId: 'cbl', roleId: 'cb_cover', ball }))
    const cbr = defendingOffBallTarget(context({ slotId: 'cbr', roleId: 'cb_stopper', ball }))
    const lb = defendingOffBallTarget(context({ slotId: 'lb', roleId: 'w_back', ball }))
    const rb = defendingOffBallTarget(context({ slotId: 'rb', roleId: 'w_back', ball }))
    const line = [cbl.x, cbr.x, lb.x, rb.x]
    expect(Math.max(...line) - Math.min(...line)).toBeLessThanOrEqual(4.5)
    // 中线高度 27，球在 30 时防线应在 23–33 米区间，而不是缩到 20 米。
    for (const x of line) {
      expect(x).toBeGreaterThan(22)
      expect(x).toBeLessThan(34)
    }
  })

  it('中路被穿透时，拖后中卫退到跑动者球门侧，上抢中卫保持层次', () => {
    const ball = { x: 35, y: GOAL_Y }
    const runner = { id: 'opp-st', x: 18, y: GOAL_Y, position: 'ST' }
    const cover = defendingOffBallTarget(context({ slotId: 'cbl', roleId: 'cb_cover', ball, opponents: [runner] }))
    const stopper = defendingOffBallTarget(context({ slotId: 'cbr', roleId: 'cb_stopper', ball, opponents: [runner] }))
    expect(cover.x).toBeLessThan(runner.x)
    expect(Math.abs(cover.x - runner.x)).toBeLessThanOrEqual(4)
    // 拖后中卫必须比上抢中卫更深，形成补位阴影。
    expect(cover.x).toBeLessThan(stopper.x)
    expect(distToCenter(cover.y)).toBeLessThanOrEqual(distToCenter(stopper.y) + 4)
  })

  it('防守时前锋留在中线附近作为反击出口，不会被防线高度拖进本方三区', () => {
    for (const line of ['low', 'mid', 'high'] as const) {
      for (const ballX of [80, 60, 35, 12]) {
        const ball = { x: ballX, y: GOAL_Y }
        const st = defendingOffBallTarget(context({ slotId: 'st', roleId: 'st_finisher', ball, line }))
        const progress = st.x / PITCH_LENGTH
        // 绝不掉进本方三区（progress < 1/3）。
        expect(progress).toBeGreaterThanOrEqual(1 / 3)
        if (ballX >= 60) {
          // 对手在后场组织时，前锋留在中线附近/对方半场，而不是回撤到本方禁区。
          expect(st.x).toBeGreaterThanOrEqual(45)
        }
      }
    }
  })

  it('客队镜像站位同样生效：边后卫内收、前锋保持出口位置', () => {
    const ball = { x: 72, y: GOAL_Y }
    const runner = { id: 'home-st', x: 80, y: GOAL_Y, position: 'ST' }
    const lb = defendingOffBallTarget(context({ side: 'away', slotId: 'lb', roleId: 'w_back', ball, opponents: [runner] }))
    const rb = defendingOffBallTarget(context({ side: 'away', slotId: 'rb', roleId: 'w_back', ball, opponents: [runner] }))
    for (const target of [lb, rb]) {
      expect(distToCenter(target.y)).toBeLessThanOrEqual(14)
      // 客队球门在右侧（x=100），回收到跑动者（x=80）的球门侧意味着 x > runner.x。
      expect(target.x).toBeGreaterThan(runner.x)
    }
    const st = defendingOffBallTarget(context({ side: 'away', slotId: 'st', roleId: 'st_finisher', ball: { x: 25, y: GOAL_Y }, line: 'low' }))
    // 客队 progress = (100 - x) / 100，需留在中线附近，不能掉进本方三区。
    expect((PITCH_LENGTH - st.x) / PITCH_LENGTH).toBeGreaterThanOrEqual(1 / 3)
    expect(st.x).toBeLessThanOrEqual(55)
  })

  it('所有 11 人制阵型/主客场：中路被穿透时后防四人保持紧凑且边后卫内收', () => {
    const ball = { x: 28, y: GOAL_Y }
    const runner = { id: 'opp-st', x: 20, y: GOAL_Y, position: 'ST' }
    for (const def of FORMATION_LIST) {
      for (const side of ['home', 'away'] as const) {
        const attackDir = side === 'home' ? 1 : -1
        const mirrorBall = side === 'home' ? ball : { x: PITCH_LENGTH - ball.x, y: ball.y }
        const mirrorRunner = side === 'home' ? runner : { ...runner, x: PITCH_LENGTH - runner.x }
        const backLine: number[] = []
        for (const slot of def.slots) {
          if (slot.position === 'GK') continue
          const anchor = anchorOf(side, def.id, slot.id)
          const contextBase = context({
            side,
            formationId: def.id,
            slotId: slot.id,
            roleId: slot.defaultRole,
            ball: mirrorBall,
            opponents: [mirrorRunner],
            line: 'mid',
          })
          const target = defendingOffBallTarget(contextBase)
          const isCenterBack = slot.position === 'CB'
          const isFullback =
            slot.position === 'W' &&
            (['w_back', 'w_cover_back', 'w_wingback'].includes(slot.defaultRole) || progressOf(side, anchor.x) <= 0.48)
          if (isCenterBack || isFullback) backLine.push(target.x)
          if (isFullback) {
            expect(distToCenter(target.y), `${def.id} ${side} ${slot.id}`).toBeLessThanOrEqual(14)
            // 回收到跑动者球门侧
            expect((mirrorRunner.x - target.x) * attackDir, `${def.id} ${side} ${slot.id}`).toBeGreaterThan(0)
          }
        }
        expect(backLine.length, `${def.id} ${side}`).toBeGreaterThanOrEqual(4)
        expect(Math.max(...backLine) - Math.min(...backLine), `${def.id} ${side}`).toBeLessThanOrEqual(6.5)
      }
    }
  })

  it('统一入口按攻防分派，并保持心态平移', () => {
    const ball = { x: 50, y: GOAL_Y }
    const attackCtx = context({ slotId: 'cml', roleId: 'cm_box2box', ball, carrier: { id: 'c', x: 50, y: 32, side: 'home' }, mentalityShift: 5 })
    const defendCtx = context({ slotId: 'cml', roleId: 'cm_box2box', ball, carrier: { id: 'c', x: 50, y: 32, side: 'away' }, mentalityShift: -5 })
    const attack = offBallPositionTarget({ ...attackCtx, attacking: true })
    const defend = offBallPositionTarget({ ...defendCtx, attacking: false })
    expect(attack).toEqual(attackingOffBallTarget(attackCtx))
    expect(defend).toEqual(defendingOffBallTarget(defendCtx))
    expect(attack.x).toBeGreaterThan(defend.x + 10)
    // 同一战术场景下，心态只造成 ±5 米的纵向平移。
    const neutral = attackingOffBallTarget({ ...attackCtx, mentalityShift: 0 })
    expect(attack.x).toBeCloseTo(neutral.x + 5, 1)
    const defendNeutral = defendingOffBallTarget({ ...defendCtx, mentalityShift: 0 })
    expect(defend.x).toBeCloseTo(defendNeutral.x - 5, 1)
  })

  it('边后卫分配到盯防目标时向球门侧贴合，但中路单刀时仍优先内收保护', () => {
    const winger = { id: 'rw', x: 34, y: 10, position: 'W' }
    const ball = { x: 46, y: 24 }
    const base = context({
      side: 'home',
      formationId: '4-4-2',
      slotId: 'lb',
      roleId: 'w_back',
      ball,
      opponents: [winger],
      line: 'mid',
    })
    const unmarked = defendingOffBallTarget({ ...base, marked: null })
    const markedWinger = defendingOffBallTarget({ ...base, marked: { x: winger.x, y: winger.y } })
    // 有边锋盯防目标且无中路单刀时，边后卫目标更贴近边锋球门侧
    expect(Math.hypot(markedWinger.x - (winger.x - 2.2), markedWinger.y - winger.y))
      .toBeLessThan(Math.hypot(unmarked.x - (winger.x - 2.2), unmarked.y - winger.y))

    // 若同时出现中路单刀跑动者，边后卫不会死贴边锋，仍明显向中路内收
    const centralRunner = { id: 'st', x: 22, y: GOAL_Y, position: 'ST' }
    const markedWithRunner = defendingOffBallTarget({
      ...base,
      opponents: [winger, centralRunner],
      marked: { x: winger.x, y: winger.y },
    })
    expect(distToCenter(markedWithRunner.y)).toBeLessThan(distToCenter(markedWinger.y))
  })
})
