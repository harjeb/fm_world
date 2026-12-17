import type { Position } from '../types.ts'
import type { MatchPlayerState, MatchSide } from './types.ts'
import { GOAL_Y, PITCH_LENGTH, PITCH_WIDTH } from './team.ts'

/**
 * 球场几何与概率换算的小函数。原先写在 engine.ts 顶部，结算内核（resolution.ts）、
 * 评分（ratings.ts）和引擎都要用，所以单独成文件。函数体与搬出前完全一致。
 */

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

export function distance(a: { x: number; y: number }, b: { x: number; y: number }): number {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

export function distanceToSegment(point: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }): number {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const lengthSq = dx * dx + dy * dy
  if (lengthSq <= 1e-9) return distance(point, a)
  const t = clamp(((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSq, 0, 1)
  return Math.hypot(point.x - (a.x + t * dx), point.y - (a.y + t * dy))
}

export function sigmoid(z: number): number {
  return 1 / (1 + Math.exp(-z))
}

export function logit(p: number): number {
  const safe = clamp(p, 0.001, 0.999)
  return Math.log(safe / (1 - safe))
}

export function dirOf(side: MatchSide): number {
  return side === 'home' ? 1 : -1
}

export function goalXOf(side: MatchSide): number {
  return side === 'home' ? PITCH_LENGTH : 0
}

export function ownGoalXOf(side: MatchSide): number {
  return side === 'home' ? 0 : PITCH_LENGTH
}

export function progressOf(side: MatchSide, x: number): number {
  return clamp(side === 'home' ? x / PITCH_LENGTH : (PITCH_LENGTH - x) / PITCH_LENGTH, 0, 1)
}

export function inBox(side: MatchSide, point: { x: number; y: number }): boolean {
  const x = side === 'home' ? point.x : PITCH_LENGTH - point.x
  return x >= 84 && point.y >= 18 && point.y <= 46
}

export function wideZone(point: { x: number; y: number }): boolean {
  return point.y < 17 || point.y > 47
}

export function weakFoot(player: MatchPlayerState): boolean {
  if (player.foot === 'B') return false
  const offensiveLeft = player.side === 'home' ? player.y < GOAL_Y : player.y > GOAL_Y
  return (player.foot === 'L') !== offensiveLeft
}

/* ---------- 无球站位/跑位目标 ---------- */

/** 防线高度（本方球门到防线的距离，米）。与引擎战术线的 low/mid/high 对应。 */
export const DEFENSIVE_LINE_X = { low: 16, mid: 27, high: 39 } as const

export type OffBallRole = {
  holdBack: boolean
  forwardRun: number
  pressBias: number
  supportBias: number
  widthBias: number
}

export type OffBallOpponent = {
  id: string
  x: number
  y: number
  position?: string
}

export type OffBallContext = {
  side: MatchSide
  position: Position
  roleId: string
  role: OffBallRole
  /** 阵型槽位在本方视角下的绝对坐标（已按主客场翻转）。 */
  anchor: { x: number; y: number }
  ball: { x: number; y: number }
  carrier: { id: string; x: number; y: number; side: MatchSide }
  line: 'low' | 'mid' | 'high'
  mentalityShift?: number
  /** 有效无球跑位属性（0–100）。 */
  offBall?: number
  /** 有效防守站位属性（0–100）。 */
  defPos?: number
  /** 进攻偏好带来的额外前插倾向（0–1 左右）。 */
  runPreference?: number
  /** 场上对手（用于识别中路前插的跑动者）。 */
  opponents?: OffBallOpponent[]
  /** 该球员当前盯防的对手位置（引擎 buildMarking 的结果）。 */
  marked?: { x: number; y: number } | null
}

const BACK_ROLE_IDS = new Set(['w_back', 'w_cover_back', 'w_wingback'])

const smoothstep = (value: number): number => {
  const t = clamp(value, 0, 1)
  return t * t * (3 - 2 * t)
}

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t

const clampTarget = (x: number, y: number): { x: number; y: number } => ({
  x: clamp(x, 4, PITCH_LENGTH - 4),
  y: clamp(y, 3, PITCH_WIDTH - 3),
})

function isFullback(ctx: OffBallContext): boolean {
  if (ctx.position !== 'W') return false
  if (BACK_ROLE_IDS.has(ctx.roleId)) return true
  // 三后卫/五后卫里的翼卫没有专属职责 id，按站位深度区分边后卫与边锋（0.46 的翼卫归入边后卫，0.50 的边前卫仍是边锋）。
  return progressOf(ctx.side, ctx.anchor.x) <= 0.48
}

/** 找出对方最靠前、位于中路走廊的跑动者（不含持球人与门将）。 */
function findCentralRunner(ctx: OffBallContext): OffBallOpponent | null {
  let best: OffBallOpponent | null = null
  let bestProgress = Infinity
  for (const opponent of ctx.opponents ?? []) {
    if (opponent.id === ctx.carrier.id || opponent.position === 'GK') continue
    if (Math.abs(opponent.y - GOAL_Y) > 18) continue
    const progress = progressOf(ctx.side, opponent.x)
    if (progress > 0.62) continue
    if (progress < bestProgress) {
      bestProgress = progress
      best = opponent
    }
  }
  return best
}

/**
 * 进攻方无球目标：整条阵线随球平滑前压，前锋/边锋的前插只作为“向前的地板”，
 * 不会因为球还在后场就把前锋目标拽回中场。
 */
export function attackingOffBallTarget(ctx: OffBallContext): { x: number; y: number } {
  const { side, position, role, anchor, ball } = ctx
  const dir = dirOf(side)
  const progress = progressOf(side, ball.x)
  const mentalityShift = ctx.mentalityShift ?? 0
  const runPreference = ctx.runPreference ?? 0
  const run = clamp(role.forwardRun + 0.14 * runPreference, 0, 1.3)

  // 连续的前压曲线：替代原来在 progress 0.35 / 0.42 处的两次跳变。
  const push = 2 + 10 * progress + 18 * progress * progress
  let x = anchor.x + dir * push
  const widthBlend = 0.18 + role.widthBias * 0.1 * smoothstep((progress - 0.3) / 0.3)
  let y = anchor.y + (ball.y - anchor.y) * widthBlend

  if (position === 'ST') {
    // 前锋按职责分开站位：终结者贴最后防线/进禁区抢点，跑位前锋冲击身后并走肋部，
    // 支点回撤到中场背身接应但更靠前居中，影锋回撤更深并在防线与中场之间游弋，
    // 逼抢前锋保持高位并朝球侧压迫。
    const offBall = ctx.offBall ?? 50
    const anchorDepthM = progressOf(side, anchor.x) * PITCH_LENGTH
    const ballDepthM = progress * PITCH_LENGTH
    // 对方最后一条防线在本方进攻方向上的深度（米）。
    let offsideLineM: number | null = null
    for (const opponent of ctx.opponents ?? []) {
      if (opponent.position === 'GK') continue
      const depthM = progressOf(side, opponent.x) * PITCH_LENGTH
      if (offsideLineM === null || depthM > offsideLineM) offsideLineM = depthM
    }
    if (offsideLineM !== null) offsideLineM = clamp(offsideLineM, 25, 88)
    const runRamp = smoothstep((progress - 0.3) / 0.28)
    const boxRamp = smoothstep((progress - 0.52) / 0.2)
    const dropRamp = 1 - smoothstep((progress - 0.34) / 0.24)
    const channelSign = anchor.y >= GOAL_Y ? 1 : -1
    let depthM: number
    let lateralY: number

    if (ctx.roleId === 'st_runner') {
      // 冲击身后：越过最后防线要空间，从肋部通道斜插禁区。
      const behind = offsideLineM !== null ? offsideLineM + 8 + 6 * runRamp : 0
      depthM = Math.max(
        anchorDepthM + 3 + push * 0.72,
        ballDepthM + 12 + role.forwardRun * 12 + offBall / 25,
        behind,
      )
      depthM = clamp(depthM, 30, 95)
      const channelOffset = 7 + role.widthBias * 8
      const channelY = GOAL_Y + (anchor.y - GOAL_Y) * 0.4 + channelSign * channelOffset
      const cutY = GOAL_Y + (anchor.y - GOAL_Y) * 0.2 + channelSign * 2.5
      lateralY = lerp(channelY, cutY, smoothstep((depthM - 82) / 12))
    } else if (ctx.roleId === 'st_finisher') {
      // 抢点型：贴着最后一名后卫的肩线，始终留在高位；球进前场后压入禁区中央。
      const shoulder = offsideLineM !== null ? offsideLineM + 2 : 0
      const hold = Math.max(anchorDepthM + push * 0.35, shoulder)
      depthM = lerp(hold, Math.max(hold, 88), boxRamp)
      lateralY = lerp(GOAL_Y + (anchor.y - GOAL_Y) * 0.4, GOAL_Y + (anchor.y - GOAL_Y) * 0.15, boxRamp)
    } else if (ctx.roleId === 'st_target') {
      // 支点：球在后场时回撤到中场背身做墙（比影锋更靠前、更居中），前场压入禁区。
      const holdDepth = 47 + role.supportBias * 7
      const attackDepth = Math.min(
        Math.max(
          anchorDepthM + push * 0.55,
          offsideLineM !== null ? offsideLineM + 3 : 0,
          ballDepthM + 2 + role.supportBias * 2,
          lerp(0, 84, boxRamp),
        ),
        88,
      )
      depthM = clamp(lerp(attackDepth, holdDepth, dropRamp), 38, 92)
      lateralY = GOAL_Y + (anchor.y - GOAL_Y) * 0.35 + (ball.y - GOAL_Y) * 0.1
    } else if (ctx.roleId === 'ss_shadow') {
      // 影锋：回撤到防线与中场之间的空当串联，向球侧横向接应，前场在禁区弧顶游弋。
      const holeDepth = 37 + role.supportBias * 7
      const supportDepth = clamp(ballDepthM + 6 + role.supportBias * 5, 56, 80)
      const runDepth = Math.max(offsideLineM !== null ? offsideLineM + 1 : 0, supportDepth)
      depthM = clamp(lerp(runDepth, holeDepth, dropRamp), 32, 86)
      lateralY = GOAL_Y + (anchor.y - GOAL_Y) * 0.25 + (ball.y - GOAL_Y) * 0.38
    } else if (ctx.roleId === 'st_pressing') {
      // 逼抢前锋：进攻时保持高位并跟随球侧，为丢球后的就地反抢保持距离。
      depthM = clamp(Math.max(anchorDepthM + push * 0.45, ballDepthM + 14 + role.forwardRun * 8 + offBall / 30), 36, 90)
      lateralY = GOAL_Y + (anchor.y - GOAL_Y) * 0.3 + (ball.y - GOAL_Y) * 0.25
    } else {
      const offsideLine = offsideLineM ?? anchorDepthM + push
      depthM = clamp(lerp(anchorDepthM + push, Math.max(offsideLine + 2, ballDepthM + 14), runRamp), 30, 92)
      lateralY = GOAL_Y + (anchor.y - GOAL_Y) * 0.35
    }
    x = ownGoalXOf(side) + dir * depthM
    y = lateralY
  } else if (position === 'W') {
    if (run > 0.45) {
      const offBall = ctx.offBall ?? 50
      const runRamp = smoothstep((progress - 0.3) / 0.25)
      const depth = 7 + run * 14 + offBall / 20
      const runX = ball.x + dir * depth
      const ahead = (runX - x) * dir
      if (ahead > 0) x += dir * ahead * runRamp
      if (runRamp > 0) {
        const runY =
          position === 'W'
            ? anchor.y * 0.5 + ball.y * 0.5 + (anchor.y - GOAL_Y) * 0.3
            : GOAL_Y + (anchor.y - GOAL_Y) * 0.35
        y = lerp(y, runY, runRamp)
      }
    }
  } else if (position === 'CM') {
    const support = role.supportBias
    const advanced = ctx.roleId === 'cm_box2box' || ctx.roleId === 'cm_organizer'
    const advanceRamp = advanced ? smoothstep((progress - 0.35) / 0.3) : 0
    const behindX = ball.x - dir * (3 + support * 6)
    const aheadX = ball.x + dir * (4 + support * 3)
    x = lerp(behindX, aheadX, advanceRamp)
    x += dir * runPreference * 2
    y = ball.y * 0.45 + anchor.y * 0.55 + (ctx.roleId === 'cm_destroyer' ? (GOAL_Y - ball.y) * 0.15 : 0)
  } else if (position === 'CB') {
    if (role.holdBack) x = side === 'home' ? Math.min(x, 53) : Math.max(x, 47)
    else x = side === 'home' ? Math.min(x, 42) : Math.max(x, 58)
    y = anchor.y * 0.7 + ball.y * 0.3
  }

  if (position === 'W' && role.holdBack) {
    x = side === 'home' ? Math.min(x, 48) : Math.max(x, 52)
    if (role.widthBias <= 0.45) y = anchor.y * 0.6 + GOAL_Y * 0.4
  }
  if (position === 'CB' && role.holdBack && progress < 0.55) {
    x = side === 'home' ? Math.min(x, 45) : Math.max(x, 55)
  }

  return clampTarget(x + dir * mentalityShift, y)
}

/**
 * 防守方无球目标：
 * - 防线（中卫 + 边后卫）共用同一条高度线，随球移动保持纵向紧凑；
 * - 边后卫不再钉死在边线：球进入中路/本方半场后向内收，远端边后卫收得更深保护后点；
 * - 中卫按上抢/拖后职责保持前后层次，中路被穿透时拖后中卫退到跑动者身后（goal-side）；
 * - 前锋留作中线附近的反击出口，不会被防线高度拖进本方禁区，也不会整场飘在中场；
 * - 边锋/中场回收到防线身前的第二道线，而不是和后卫站成一条平线。
 */
export function defendingOffBallTarget(ctx: OffBallContext): { x: number; y: number } {
  const { side, position, roleId, role, anchor, ball, line } = ctx
  const dir = dirOf(side)
  const progress = progressOf(side, ball.x)
  const mentalityShift = ctx.mentalityShift ?? 0

  const ownGoal = ownGoalXOf(side)
  const linePos = side === 'home' ? DEFENSIVE_LINE_X[line] : PITCH_LENGTH - DEFENSIVE_LINE_X[line]
  const lineShift = (ball.x - linePos) * 0.18
  const lowBound = ownGoal + dir * 8
  const highBound = ownGoal + dir * 50
  const lineX = clamp(linePos + lineShift, Math.min(lowBound, highBound), Math.max(lowBound, highBound))

  const centralFactor = clamp(1 - Math.max(0, Math.abs(ball.y - GOAL_Y) - 14) / 18, 0, 1)
  // 球越接近本方球门，防守收缩程度越高（0.62 之前开始收，0.32 后收满）。
  const danger = clamp((0.62 - progress) / 0.3, 0, 1)
  const runner = findCentralRunner(ctx)
  const runnerThreat = runner ? clamp((0.6 - progressOf(side, runner.x)) / 0.3, 0, 1) : 0

  if (position === 'ST') {
    const halfway = PITCH_LENGTH / 2
    const drop = clamp((0.5 - progress) / 0.35, 0, 1)
    let x = halfway + dir * (2 - 10 * drop) + (ball.x - halfway) * 0.12
    let y = GOAL_Y + (anchor.y - GOAL_Y) * 0.45 + (ball.y - GOAL_Y) * 0.15
    if (roleId === 'st_pressing') {
      // 高位反抢：丢球后仍顶在对方半场，并朝球侧压迫出球点。
      x = halfway + dir * (9 - 5 * drop) + (ball.x - halfway) * 0.22
      y = GOAL_Y + (anchor.y - GOAL_Y) * 0.3 + (ball.y - GOAL_Y) * 0.4
    } else if (roleId === 'st_runner') {
      // 反击箭头：顶在中线前方并拉边，等待身后球。
      const channelSign = anchor.y >= GOAL_Y ? 1 : -1
      x = halfway + dir * (5.5 - 8 * drop) + (ball.x - halfway) * 0.14
      y = GOAL_Y + (anchor.y - GOAL_Y) * 0.35 + channelSign * 5
    } else if (roleId === 'ss_shadow') {
      // 影锋：回收到中场线附近串联，站位比支点更深、更靠球侧。
      x = halfway + dir * (-1 - 9 * drop) + (ball.x - halfway) * 0.1
      y = GOAL_Y + (anchor.y - GOAL_Y) * 0.3 + (ball.y - GOAL_Y) * 0.3
    } else if (roleId === 'st_target') {
      // 支点：留在中线附近作护球出口，站位居中、回撤较浅。
      x = halfway + dir * (3 - 6.5 * drop) + (ball.x - halfway) * 0.1
      y = GOAL_Y + (anchor.y - GOAL_Y) * 0.3 + (ball.y - GOAL_Y) * 0.1
    }
    return clampTarget(x + dir * mentalityShift, y)
  }

  if (position === 'CB') {
    // 拖后中卫比防线略深，上抢中卫略靠前，形成层次/补位阴影。
    const depthOffset = roleId === 'cb_cover' ? -1.5 : roleId === 'cb_stopper' ? 1 : 0
    let x = lineX + dir * depthOffset
    let y = anchor.y + (ball.y - anchor.y) * 0.36
    const compactY = GOAL_Y + (anchor.y - GOAL_Y) * 0.6
    y = lerp(y, compactY, danger * centralFactor * (runner ? 0.55 : 0.35))
    if (ctx.marked) {
      const goalSide = side === 'home' ? -2.2 : 2.2
      const blend = clamp(0.5 + (ctx.defPos ?? 50) / 220, 0.55, 0.95)
      x = x * (1 - blend) + (ctx.marked.x + goalSide) * blend
      y = y * (1 - blend) + ctx.marked.y * blend
    }
    if (runner && (!ctx.marked || roleId === 'cb_cover')) {
      const coverX = runner.x - dir * 2.5
      const behind = (lineX - coverX) * dir > 0
      const coverBlend = roleId === 'cb_cover' ? 0.8 : 0.35
      if (behind) x = lerp(x, coverX, runnerThreat * coverBlend)
    }
    return clampTarget(x + dir * mentalityShift, y)
  }

  if (position === 'CM') {
    const baseX = anchor.x + (ball.x - anchor.x) * 0.18
    const drop = clamp((0.62 - progress) / 0.32, 0, 1)
    const lineOffset = role.holdBack ? 4.5 : 7
    let x = lerp(baseX, lineX + dir * lineOffset, drop)
    let y = anchor.y + (ball.y - anchor.y) * 0.36
    const compactY = GOAL_Y + (anchor.y - GOAL_Y) * 0.65
    y = lerp(y, compactY, danger * centralFactor * 0.35)
    if (ctx.marked) {
      const goalSide = side === 'home' ? -2.2 : 2.2
      const blend = clamp(0.5 + (ctx.defPos ?? 50) / 220, 0.55, 0.95)
      x = x * (1 - blend) + (ctx.marked.x + goalSide) * blend
      y = y * (1 - blend) + ctx.marked.y * blend
    }
    return clampTarget(x + dir * mentalityShift, y)
  }

  if (isFullback(ctx)) {
    const sideSign = anchor.y < GOAL_Y ? -1 : 1
    const farSide = (ball.y - GOAL_Y) * sideSign < 0
    const ballWide = Math.abs(ball.y - GOAL_Y) > 17
    let x = lineX + dir * 1.5
    if (runner) {
      const coverX = runner.x - dir * 3
      const behind = (lineX - coverX) * dir > 0
      if (behind) x = lerp(x, coverX, runnerThreat * 0.85)
    }
    const wideY = anchor.y + (ball.y - anchor.y) * 0.36
    // 边后卫内收由两部分驱动：球进入本方半场后的整体收缩（danger），
    // 以及已经穿透中卫线/中场线的中路跑动者（runnerThreat）。
    // 后者必须独立于球的位置生效：即使球还在前场/边路，只要对方前锋已经
    // 从中路插到防线身后，边后卫也要立刻收进中路保护。
    const baseTuck = danger * (0.36 + 0.58 * centralFactor)
    const runnerTuck = runner ? runnerThreat * (0.55 + 0.25 * centralFactor) : 0
    const nearTuck = !farSide && ballWide ? baseTuck * 0.55 : baseTuck
    const farTuck = farSide ? baseTuck + 0.22 * Math.max(danger, runner ? runnerThreat : 0) : baseTuck
    let tuck = Math.max(nearTuck, farTuck, runnerTuck)
    if (roleId === 'w_cover_back') tuck += 0.35
    tuck = clamp(tuck, 0, 0.95)
    // 内收目标：距离中路约 10.5 米，并根据球在哪一侧微调（远端更靠后点）。
    const tuckedY = GOAL_Y + sideSign * 10.5 + (ball.y - GOAL_Y) * (farSide ? 0.05 : 0.12)
    const y = lerp(wideY, tuckedY, tuck)
    return clampTarget(x + dir * mentalityShift, y)
  }

  // 边锋/边前卫：回收到防线身前的第二道线，保持边路宽度但不和后卫站成一条线。
  const drop = clamp((0.62 - progress) / 0.32, 0, 1)
  const baseX = anchor.x + (ball.x - anchor.x) * 0.18
  const bankX = lineX + dir * (10 + (role.holdBack ? 0 : 2))
  let x = lerp(baseX, bankX, drop)
  let y = anchor.y + (ball.y - anchor.y) * 0.28
  if (role.holdBack && role.widthBias <= 0.45) {
    y = y * 0.55 + GOAL_Y * 0.45
    x -= dir * 3
  }
  if (danger > 0 && centralFactor > 0) {
    const sideSign = anchor.y < GOAL_Y ? -1 : 1
    const compactY = GOAL_Y + sideSign * 17 + (ball.y - GOAL_Y) * 0.1
    y = lerp(y, compactY, danger * centralFactor * 0.5)
  }
  return clampTarget(x + dir * mentalityShift, y)
}

/** 进攻/防守统一的非持球人站位目标。 */
export function offBallPositionTarget(ctx: OffBallContext & { attacking: boolean }): { x: number; y: number } {
  return ctx.attacking ? attackingOffBallTarget(ctx) : defendingOffBallTarget(ctx)
}
