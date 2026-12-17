/**
 * 职责行为差异探针：跑真实 MatchEngine（v3 连续仿真），量化不同职责在
 * 无球跑位/热区深度、宽度/肋部/下底、回撤 vs 前插、禁区到达、触球与射门参与、
 * 传中/内切/套边、压迫/抢断/盯人/补位、传球目标与串联上的差异。
 *
 * 用法：
 *   npx tsx scripts/role-differentiation.ts
 *   npx tsx scripts/role-differentiation.ts --matches=12 --seed=1
 *   npx tsx scripts/role-differentiation.ts --roles=st_finisher,st_runner,st_target,st_pressing,ss_shadow
 *   npx tsx scripts/role-differentiation.ts --slot=lb --roles=w_back,w_cover_back,w_wingback
 *   npx tsx scripts/role-differentiation.ts --json
 *
 * 所有对比都在同一份阵容、同一阵型（4-3-3，单目标槽位）、同一战术、同一批随机种子上进行，
 * 只替换目标槽位的职责，因此指标差异只来自职责行为，而非球员属性或队友配置。
 * 目标槽位按职责大区自动选择（ST=st / CM=cm / W=lw / CB=cbl / GK=gk），
 * 也可用 --slot= 指定槽位（例如把 W 组放到 lb 观察边后卫/翼卫行为）。
 */
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { PLAYER_SEEDS, createPlayerFromSeed } from '../src/game/data/players.ts'
import { autoFillLineup } from '../src/game/squad.ts'
import { ROLES, ROLES_BY_POSITION, ROLES_BY_PITCH_POSITION } from '../src/game/data/roles.ts'
import { MatchEngine } from '../src/game/match/engine.ts'
import { teamInputFromLineup } from '../src/game/match/setup.ts'
import { GOAL_Y, PITCH_LENGTH } from '../src/game/match/team.ts'
import { progressOf } from '../src/game/match/pitch.ts'
import type { MatchPlayerState, MatchState, MatchTeamInput } from '../src/game/match/types.ts'
import type { RoleId } from '../src/game/types.ts'

declare const process: { argv: string[]; exitCode?: number }

export type Args = {
  matches: number
  seed: number
  duration: number
  roles: RoleId[]
  json: boolean
  sampleSec: number
  all: boolean
  /** 覆盖默认槽位（例如 lb），用于在同一槽位上对比边后卫/翼卫职责。 */
  slot?: string
}

const ST_DEPTH_BANDS = [
  { key: '0-35 own third', min: 0, max: 0.35 },
  { key: '35-50 build-up', min: 0.35, max: 0.5 },
  { key: '50-65 middle', min: 0.5, max: 0.65 },
  { key: '65-80 final third', min: 0.65, max: 0.8 },
  { key: '80-100 box', min: 0.8, max: 1.01 },
] as const

/** 职责分组：FB 是 W 大区里承担边后卫/翼卫职责的角色，但按大区仍归在 W。 */
export const ROLE_GROUPS: Record<'ST' | 'W' | 'FB' | 'CM' | 'CB' | 'GK', RoleId[]> = {
  ST: ['st_finisher', 'st_runner', 'st_target', 'st_pressing', 'ss_shadow'],
  W: ['w_winger', 'w_support', 'w_inside', 'w_back', 'w_cover_back', 'w_wingback'],
  FB: ['w_back', 'w_cover_back', 'w_wingback'],
  CM: ['cm_organizer', 'cm_destroyer', 'cm_box2box', 'cm_regista', 'cm_mezzala'],
  CB: ['cb_stopper', 'cb_cover', 'cb_ball'],
  GK: ['gk_line', 'gk_sweeper'],
}

const DEFAULT_ROLES: RoleId[] = [...ROLE_GROUPS.ST, ...ROLE_GROUPS.W, ...ROLE_GROUPS.CM, ...ROLE_GROUPS.CB]

function parseArgs(): Args {
  let matches = 8
  let seed = 1
  let duration = 900
  let roles = DEFAULT_ROLES
  let json = false
  let sampleSec = 0.5
  let all = false
  let slot: string | undefined
  for (const arg of process.argv.slice(2)) {
    if (arg.startsWith('--matches=')) matches = Math.max(1, Number(arg.split('=')[1]) || 1)
    else if (arg.startsWith('--seed=')) seed = Number(arg.split('=')[1]) || 1
    else if (arg.startsWith('--duration=')) duration = Math.max(10, Number(arg.split('=')[1]) || 900)
    else if (arg.startsWith('--sample=')) sampleSec = Math.max(0.05, Number(arg.split('=')[1]) || 0.5)
    else if (arg.startsWith('--slot=')) slot = arg.split('=')[1].trim() || undefined
    else if (arg.startsWith('--roles=')) {
      roles = arg.split('=')[1].split(',').map((item) => item.trim()).filter(Boolean) as RoleId[]
      for (const role of roles) {
        if (!ROLES[role]) throw new Error(`未知职责：${role}`)
      }
    } else if (arg === '--json') json = true
    else if (arg === '--all') all = true
  }
  if (all) roles = Object.keys(ROLES) as RoleId[]
  return { matches, seed, duration, roles, json, sampleSec, all, slot }
}

export type RoleMetrics = {
  role: RoleId
  matches: number
  /** 每场每名目标球员平均数据（两队目标槽位合计 / (2 * matches)）。 */
  perPlayerPerMatch: {
    touches: number
    passes: number
    passAccuracy: number
    shots: number
    shotsOnTarget: number
    xg: number
    goals: number
    assists: number
    chancesCreated: number
    tackleAttempts: number
    tackles: number
    interceptions: number
    distance: number
  }
  /** 进攻持球阶段（本方控球）采样。 */
  attacking: {
    samples: number
    meanDepth: number // 0..1，本方球门线到对方球门线
    stdDepth: number
    meanWidth: number // 距中路轴线的平均距离（米）
    centralShare: number // |y-GOAL_Y| <= 12
    channelShare: number // |y-GOAL_Y| >= 10（拉边/肋部通道）
    halfSpaceShare: number // 10 <= |y-GOAL_Y| < 20（肋部/半空间）
    wideShare: number // |y-GOAL_Y| >= 20（紧贴边线）
    finalThirdShare: number // 深度 >= 0.66
    boxShare: number // 深度 >= 0.80 且 |y-GOAL_Y| <= 18
    bylineShare: number // 深度 >= 0.82 且 |y-GOAL_Y| >= 16（下底区域）
    depthRunShare: number // 深度 >= 0.72 且领先球（前插/冲击身后）
    linkUpShare: number // 深度 <= 0.60 且 |y-GOAL_Y| <= 10（回撤到中路空当串联）
    aheadOfBallMean: number // 平均领先球的距离（归一化深度差）
    aheadOfBallShare: number // 领先球超过 0.08（约 8 米）
    lowBallSamples: number // 球在本方半场/后场组织（球深度 < 0.55）
    lowBallMeanDepth: number // 此时目标球员的平均深度
    dropToOwnHalfShare: number // 此时目标球员深度 < 0.5（回撤到中场线后）
    highBallSamples: number // 球进入前场（球深度 >= 0.55）
    highBallMeanDepth: number
    depthBands: Record<string, number> // 进攻采样深度分布（占比）
  }
  /** 防守阶段（对方控球）采样。 */
  defending: {
    samples: number
    meanDepth: number
    meanWidth: number // 防守时距中路轴线的平均距离（越小越内收/收中）
    opponentHalfShare: number // 目标球员站在对方半场（深度 >= 0.5）
    ownThirdShare: number // 深度 <= 0.35（退到本方后场保护）
    tuckShare: number // |y-GOAL_Y| <= 14（内收补中路）
    wideDefShare: number // |y-GOAL_Y| >= 20（守住边路宽度）
    presserShare: number // 引擎选定的第一压迫者
    presserActionsPerMatch: number // 不同动作里被选为 presser 的次数/场
    presserMeanBallDepth: number // 压迫时球的位置深度
    highPressShare: number // 压迫时球在对方半场
    meanDistanceToBall: number
    meanDistanceToNearestOpponent: number // 盯人/贴身距离（越小越紧）
  }
  /** 动作参与（按 action.id:startedAt 去重）。 */
  actions: {
    passTargetsPerMatch: number // 队友传球找目标球员的次数/场
    throughTargetsPerMatch: number // 直塞找目标球员的次数/场
    crossTargetsPerMatch: number // 传中找目标球员的次数/场
    channelTargetsPerMatch: number // 传球找目标且落点在边路/肋部通道（|y-GOAL_Y| >= 10）/场
    halfSpaceTargetsPerMatch: number // 传球目标落点在肋部/半空间（10..20）/场
    wideTargetsPerMatch: number // 传球目标落点在边路（|y-GOAL_Y| >= 20）/场
    boxTargetsPerMatch: number // 传球目标落点在禁区（深度 >= 0.80 且 |y-GOAL_Y| <= 18）/场
    centralTargetsPerMatch: number // 传球找目标且落点在中路（|y-GOAL_Y| < 10）/场
    passActionsPerMatch: number // 目标球员发起的传球/场
    shortPassesPerMatch: number // 目标球员送出的短传/场
    longPassesPerMatch: number // 目标球员送出的长传/场
    throughPassesPerMatch: number // 目标球员送出的直塞/场
    crossPassesPerMatch: number // 目标球员送出的传中/场
    bylineCrossesPerMatch: number // 目标球员在底线/边路深处送出的传中/场
    linkPassesPerMatch: number // 目标球员在后场/中场（深度 <= 0.60）发起的传球/场
    finalThirdPassesPerMatch: number // 目标球员在前场（深度 >= 0.66）发起的传球/场
    progressivePassesPerMatch: number // 向前推进 >= 8 米（归一化深度差 >= 0.08）的传球/场
    meanPassForward: number // 每次传球的平均向前深度差（负值 = 回传）
    meanPassDistance: number // 每次传球的平均距离（米）
    dribbleActionsPerMatch: number // 目标球员持球突破/场
    cutInsideDribblesPerMatch: number // 从边路/肋部向中路内切的持球突破/场
    bylineDribblesPerMatch: number // 带到底线/边路深处的突破/场
    shotActionsPerMatch: number // 目标球员射门/场
    wideActionShare: number // 持球动作发生在边路（|y-GOAL_Y| >= 20）占比
    halfSpaceActionShare: number // 持球动作发生在肋部/半空间（10..20）占比
    finalThirdActionShare: number // 持球动作发生在深度 >= 0.66 占比
    meanActionDepth: number // 持球动作平均发起深度
    meanActionWidth: number // 持球动作平均发起宽度
  }
}

type RawAccumulator = {
  matches: number
  players: number
  stSamples: number
  statSum: Record<string, number>
  attacking: {
    samples: number
    depthSum: number
    depthSqSum: number
    widthSum: number
    central: number
    channel: number
    halfSpace: number
    wide: number
    finalThird: number
    box: number
    byline: number
    depthRun: number
    linkUp: number
    aheadSum: number
    aheadCount: number
    lowSamples: number
    lowDepthSum: number
    dropCount: number
    highSamples: number
    highDepthSum: number
    bands: number[]
  }
  defending: {
    samples: number
    depthSum: number
    widthSum: number
    oppHalf: number
    ownThird: number
    tuck: number
    wideDef: number
    presser: number
    presserBallDepthSum: number
    presserHigh: number
    distToBallSum: number
    nearestOppSum: number
  }
  actionSamples: number
  actionDepthSum: number
  actionWidthSum: number
  actionWide: number
  actionHalfSpace: number
  actionFinalThird: number
  passDistanceSum: number
  passForwardSum: number
  progressivePassActionIds: Set<string>
  presserActionIds: Set<string>
  passTargetActionIds: Set<string>
  throughTargetActionIds: Set<string>
  crossTargetActionIds: Set<string>
  channelTargetActionIds: Set<string>
  halfSpaceTargetActionIds: Set<string>
  wideTargetActionIds: Set<string>
  boxTargetActionIds: Set<string>
  centralTargetActionIds: Set<string>
  passActionIds: Set<string>
  shortPassActionIds: Set<string>
  longPassActionIds: Set<string>
  throughPassActionIds: Set<string>
  crossPassActionIds: Set<string>
  bylineCrossActionIds: Set<string>
  linkPassActionIds: Set<string>
  finalThirdPassActionIds: Set<string>
  dribbleActionIds: Set<string>
  cutInsideDribbleActionIds: Set<string>
  bylineDribbleActionIds: Set<string>
  shotActionIds: Set<string>
}

function createAccumulator(): RawAccumulator {
  return {
    matches: 0,
    players: 0,
    stSamples: 0,
    statSum: {},
    attacking: {
      samples: 0, depthSum: 0, depthSqSum: 0, widthSum: 0, central: 0, channel: 0, halfSpace: 0, wide: 0,
      finalThird: 0, box: 0, byline: 0, depthRun: 0, linkUp: 0,
      aheadSum: 0, aheadCount: 0, lowSamples: 0, lowDepthSum: 0, dropCount: 0, highSamples: 0, highDepthSum: 0,
      bands: ST_DEPTH_BANDS.map(() => 0),
    },
    defending: {
      samples: 0, depthSum: 0, widthSum: 0, oppHalf: 0, ownThird: 0, tuck: 0, wideDef: 0,
      presser: 0, presserBallDepthSum: 0, presserHigh: 0, distToBallSum: 0, nearestOppSum: 0,
    },
    actionSamples: 0,
    actionDepthSum: 0,
    actionWidthSum: 0,
    actionWide: 0,
    actionHalfSpace: 0,
    actionFinalThird: 0,
    passDistanceSum: 0,
    passForwardSum: 0,
    progressivePassActionIds: new Set(),
    presserActionIds: new Set(),
    passTargetActionIds: new Set(),
    throughTargetActionIds: new Set(),
    crossTargetActionIds: new Set(),
    channelTargetActionIds: new Set(),
    halfSpaceTargetActionIds: new Set(),
    wideTargetActionIds: new Set(),
    boxTargetActionIds: new Set(),
    centralTargetActionIds: new Set(),
    passActionIds: new Set(),
    shortPassActionIds: new Set(),
    longPassActionIds: new Set(),
    throughPassActionIds: new Set(),
    crossPassActionIds: new Set(),
    bylineCrossActionIds: new Set(),
    linkPassActionIds: new Set(),
    finalThirdPassActionIds: new Set(),
    dribbleActionIds: new Set(),
    cutInsideDribbleActionIds: new Set(),
    bylineDribbleActionIds: new Set(),
    shotActionIds: new Set(),
  }
}

/** 4-3-3 里与该职责大区匹配的槽位，单职责探针只替换这个槽位。 */
function slotForRole(role: RoleId): string {
  switch (ROLES[role].position) {
    case 'GK': return 'gk'
    case 'CB': return 'cbl'
    case 'W': return 'lw'
    case 'CM': return 'cm'
    case 'ST': return 'st'
  }
}

function targetPlayerOf(team: MatchState['teams'][number], slotId: string): MatchPlayerState | undefined {
  return team.players.find((player) => player.onPitch && player.slotId === slotId)
}

function sampleState(acc: RawAccumulator, state: MatchState, stIds: Set<string>, seenActionIds: Set<number>, targetSlot = 'st'): void {
  const action = state.action ?? null
  const actionKey = action ? `${action.id}:${action.startedAt}` : null
  const seen = seenActionIds as unknown as Set<string>
  const allPlayers = state.teams.flatMap((team) => team.players)
  if (action && actionKey && !seen.has(actionKey)) {
    seen.add(actionKey)
    const actor = action.actorId
    const receiver = action.receiverId
    const choice = action.choice
    if (action.presserId && stIds.has(action.presserId)) acc.presserActionIds.add(actionKey)
    const actorPlayer = actor ? allPlayers.find((player) => player.id === actor) : undefined
    const origin = action.from ?? (actorPlayer ? { x: actorPlayer.x, y: actorPlayer.y } : undefined)
    const originSide = actorPlayer?.side ?? state.possession ?? 'home'
    const originDepth = origin ? progressOf(originSide, origin.x) : 0
    const originWidth = origin ? Math.abs(origin.y - GOAL_Y) : 0
    const destWidth = choice ? Math.abs(choice.point.y - GOAL_Y) : 0
    const destDepth = choice ? progressOf(originSide, choice.point.x) : 0
    if (actor && stIds.has(actor)) {
      if (choice && (choice.kind === 'pass' || choice.kind === 'dribble' || choice.kind === 'shoot')) {
        acc.actionSamples++
        acc.actionDepthSum += originDepth
        acc.actionWidthSum += originWidth
        if (originWidth >= 20) acc.actionWide++
        else if (originWidth >= 10) acc.actionHalfSpace++
        if (originDepth >= 0.66) acc.actionFinalThird++
      }
      if (choice?.kind === 'pass') {
        acc.passActionIds.add(actionKey)
        if (choice.type === 'short') acc.shortPassActionIds.add(actionKey)
        else if (choice.type === 'long') acc.longPassActionIds.add(actionKey)
        else if (choice.type === 'through') acc.throughPassActionIds.add(actionKey)
        else if (choice.type === 'cross') {
          acc.crossPassActionIds.add(actionKey)
          if (originDepth >= 0.78 && originWidth >= 16) acc.bylineCrossActionIds.add(actionKey)
        }
        if (originDepth <= 0.6) acc.linkPassActionIds.add(actionKey)
        if (originDepth >= 0.66) acc.finalThirdPassActionIds.add(actionKey)
        if (origin) {
          const forward = destDepth - originDepth
          const dist = Math.hypot(choice.point.x - origin.x, choice.point.y - origin.y)
          acc.passForwardSum += forward
          acc.passDistanceSum += dist
          if (forward >= 0.08) acc.progressivePassActionIds.add(actionKey)
        }
      } else if (choice?.kind === 'dribble') {
        acc.dribbleActionIds.add(actionKey)
        if (originWidth >= 8 && destWidth <= originWidth - 2 && destDepth >= originDepth - 0.03) acc.cutInsideDribbleActionIds.add(actionKey)
        if (destDepth >= 0.82 && destWidth >= 16) acc.bylineDribbleActionIds.add(actionKey)
      } else if (choice?.kind === 'shoot') {
        acc.shotActionIds.add(actionKey)
      }
    }
    if (choice?.kind === 'pass' && receiver && stIds.has(receiver) && actor !== receiver) {
      acc.passTargetActionIds.add(actionKey)
      if (choice.type === 'through') acc.throughTargetActionIds.add(actionKey)
      if (choice.type === 'cross') acc.crossTargetActionIds.add(actionKey)
      if (Math.abs(choice.point.y - GOAL_Y) >= 10) acc.channelTargetActionIds.add(actionKey)
      else acc.centralTargetActionIds.add(actionKey)
      if (destWidth >= 10 && destWidth < 20) acc.halfSpaceTargetActionIds.add(actionKey)
      if (destWidth >= 20) acc.wideTargetActionIds.add(actionKey)
      if (destDepth >= 0.8 && destWidth <= 18) acc.boxTargetActionIds.add(actionKey)
    }
  }
  if (!state.possession || state.phase !== 'open') return
  const attackingSide = state.possession
  for (const team of state.teams) {
    const st = targetPlayerOf(team, targetSlot)
    if (!st || !stIds.has(st.id)) continue
    const ballDepth = progressOf(team.side, state.ball.x)
    const depth = progressOf(team.side, st.x)
    const width = Math.abs(st.y - GOAL_Y)
    if (team.side === attackingSide) {
      const a = acc.attacking
      a.samples++
      a.depthSum += depth
      a.depthSqSum += depth * depth
      a.widthSum += width
      if (width <= 12) a.central++
      if (width >= 10) a.channel++
      if (width >= 10 && width < 20) a.halfSpace++
      if (width >= 20) a.wide++
      if (depth >= 0.66) a.finalThird++
      if (depth >= 0.8 && width <= 18) a.box++
      if (depth >= 0.82 && width >= 16) a.byline++
      if (depth >= 0.72 && depth - ballDepth > 0.02) a.depthRun++
      if (depth <= 0.6 && width <= 10) a.linkUp++
      a.aheadSum += depth - ballDepth
      if (depth - ballDepth > 0.08) a.aheadCount++
      for (let i = 0; i < ST_DEPTH_BANDS.length; i++) {
        const band = ST_DEPTH_BANDS[i]
        if (depth >= band.min && depth < band.max) a.bands[i]++
      }
      if (ballDepth < 0.55) {
        a.lowSamples++
        a.lowDepthSum += depth
        if (depth < 0.5) a.dropCount++
      } else {
        a.highSamples++
        a.highDepthSum += depth
      }
    } else {
      const d = acc.defending
      d.samples++
      d.depthSum += depth
      d.widthSum += width
      if (depth >= 0.5) d.oppHalf++
      if (depth <= 0.35) d.ownThird++
      if (width <= 14) d.tuck++
      if (width >= 20) d.wideDef++
      d.distToBallSum += Math.hypot(st.x - state.ball.x, st.y - state.ball.y)
      let nearest = Infinity
      for (const other of state.teams) {
        if (other.side === team.side) continue
        for (const opp of other.players) {
          if (!opp.onPitch || opp.position === 'GK') continue
          const dist = Math.hypot(st.x - opp.x, st.y - opp.y)
          if (dist < nearest) nearest = dist
        }
      }
      if (Number.isFinite(nearest)) d.nearestOppSum += nearest
      if (action?.presserId === st.id) {
        d.presser++
        d.presserBallDepthSum += ballDepth
        if (ballDepth >= 0.5) d.presserHigh++
      }
    }
  }
}

function collectRole(role: RoleId, args: Args, roster: ReturnType<typeof createPlayerFromSeed>[], baseLineup: ReturnType<typeof autoFillLineup>): RoleMetrics {
  const acc = createAccumulator()
  const targetSlot = args.slot ?? slotForRole(role)
  const lineup = structuredClone(baseLineup)
  for (const starter of lineup.starters) {
    if (starter.slotId === targetSlot) starter.role = role
  }
  const makeInput = (id: string, name: string, color: string, accent: string): MatchTeamInput =>
    teamInputFromLineup(roster, structuredClone(lineup), { id, name, color, accent })

  for (let i = 0; i < args.matches; i++) {
    const seed = args.seed + i
    const engine = new MatchEngine({
      seed,
      home: makeInput('home', 'Home', '#34d399', '#052e1b'),
      away: makeInput('away', 'Away', '#f87171', '#450a0a'),
      knockout: false,
      durationSeconds: args.duration,
      recordPlayback: false,
    })
    const stIds = new Set<string>()
    for (const team of engine.state.teams) {
      const st = targetPlayerOf(team, targetSlot)
      if (st) stIds.add(st.id)
    }
    const seenActionIds = new Set<number>() as unknown as Set<string>
    let guard = 0
    while (!engine.state.finished && engine.state.clock < args.duration - 1e-6 && guard++ < 100000) {
      engine.advanceTo(Math.min(args.duration, engine.state.clock + args.sampleSec))
      sampleState(acc, engine.state, stIds, seenActionIds as unknown as Set<number>, targetSlot)
    }
    // 结束时也采样一次，确保终场动作被计入。
    sampleState(acc, engine.state, stIds, seenActionIds as unknown as Set<number>, targetSlot)

    acc.matches++
    for (const team of engine.state.teams) {
      const st = targetPlayerOf(team, targetSlot)
      if (!st) continue
      acc.players++
      const stats = st.stats as unknown as Record<string, number>
      for (const key of [
        'touches', 'passes', 'passesCompleted', 'shots', 'shotsOnTarget', 'xg', 'goals', 'assists',
        'chancesCreated', 'tackleAttempts', 'tackles', 'interceptions', 'distance',
      ]) {
        acc.statSum[key] = (acc.statSum[key] ?? 0) + (stats[key] ?? 0)
      }
    }
  }
  return toMetrics(role, acc)
}

function safeDiv(a: number, b: number): number {
  return b > 0 ? a / b : 0
}

const round3 = (value: number) => Math.round(value * 1000) / 1000

function toMetrics(role: RoleId, acc: RawAccumulator): RoleMetrics {
  const players = Math.max(1, acc.players)
  const a = acc.attacking
  const d = acc.defending
  const meanDepth = safeDiv(a.depthSum, a.samples)
  const stdDepth = Math.sqrt(Math.max(0, safeDiv(a.depthSqSum, a.samples) - meanDepth * meanDepth))
  const bands: Record<string, number> = {}
  for (let i = 0; i < ST_DEPTH_BANDS.length; i++) bands[ST_DEPTH_BANDS[i].key] = round3(safeDiv(a.bands[i], a.samples))
  const passes = acc.statSum.passes ?? 0
  const completed = acc.statSum.passesCompleted ?? 0
  return {
    role,
    matches: acc.matches,
    perPlayerPerMatch: {
      touches: round3(safeDiv(acc.statSum.touches ?? 0, players)),
      passes: round3(safeDiv(passes, players)),
      passAccuracy: round3(safeDiv(completed, passes)),
      shots: round3(safeDiv(acc.statSum.shots ?? 0, players)),
      shotsOnTarget: round3(safeDiv(acc.statSum.shotsOnTarget ?? 0, players)),
      xg: round3(safeDiv(acc.statSum.xg ?? 0, players)),
      goals: round3(safeDiv(acc.statSum.goals ?? 0, players)),
      assists: round3(safeDiv(acc.statSum.assists ?? 0, players)),
      chancesCreated: round3(safeDiv(acc.statSum.chancesCreated ?? 0, players)),
      tackleAttempts: round3(safeDiv(acc.statSum.tackleAttempts ?? 0, players)),
      tackles: round3(safeDiv(acc.statSum.tackles ?? 0, players)),
      interceptions: round3(safeDiv(acc.statSum.interceptions ?? 0, players)),
      distance: round3(safeDiv(acc.statSum.distance ?? 0, players)),
    },
    attacking: {
      samples: a.samples,
      meanDepth: round3(meanDepth),
      stdDepth: round3(stdDepth),
      meanWidth: round3(safeDiv(a.widthSum, a.samples)),
      centralShare: round3(safeDiv(a.central, a.samples)),
      channelShare: round3(safeDiv(a.channel, a.samples)),
      halfSpaceShare: round3(safeDiv(a.halfSpace, a.samples)),
      wideShare: round3(safeDiv(a.wide, a.samples)),
      finalThirdShare: round3(safeDiv(a.finalThird, a.samples)),
      boxShare: round3(safeDiv(a.box, a.samples)),
      bylineShare: round3(safeDiv(a.byline, a.samples)),
      depthRunShare: round3(safeDiv(a.depthRun, a.samples)),
      linkUpShare: round3(safeDiv(a.linkUp, a.samples)),
      aheadOfBallMean: round3(safeDiv(a.aheadSum, a.samples)),
      aheadOfBallShare: round3(safeDiv(a.aheadCount, a.samples)),
      lowBallSamples: a.lowSamples,
      lowBallMeanDepth: round3(safeDiv(a.lowDepthSum, a.lowSamples)),
      dropToOwnHalfShare: round3(safeDiv(a.dropCount, a.lowSamples)),
      highBallSamples: a.highSamples,
      highBallMeanDepth: round3(safeDiv(a.highDepthSum, a.highSamples)),
      depthBands: bands,
    },
    defending: {
      samples: d.samples,
      meanDepth: round3(safeDiv(d.depthSum, d.samples)),
      meanWidth: round3(safeDiv(d.widthSum, d.samples)),
      opponentHalfShare: round3(safeDiv(d.oppHalf, d.samples)),
      ownThirdShare: round3(safeDiv(d.ownThird, d.samples)),
      tuckShare: round3(safeDiv(d.tuck, d.samples)),
      wideDefShare: round3(safeDiv(d.wideDef, d.samples)),
      presserShare: round3(safeDiv(d.presser, d.samples)),
      presserActionsPerMatch: round3(safeDiv(acc.presserActionIds.size, acc.matches)),
      presserMeanBallDepth: round3(safeDiv(d.presserBallDepthSum, d.presser)),
      highPressShare: round3(safeDiv(d.presserHigh, d.presser)),
      meanDistanceToBall: round3(safeDiv(d.distToBallSum, d.samples)),
      meanDistanceToNearestOpponent: round3(safeDiv(d.nearestOppSum, d.samples)),
    },
    actions: {
      passTargetsPerMatch: round3(safeDiv(acc.passTargetActionIds.size, acc.matches)),
      throughTargetsPerMatch: round3(safeDiv(acc.throughTargetActionIds.size, acc.matches)),
      crossTargetsPerMatch: round3(safeDiv(acc.crossTargetActionIds.size, acc.matches)),
      channelTargetsPerMatch: round3(safeDiv(acc.channelTargetActionIds.size, acc.matches)),
      halfSpaceTargetsPerMatch: round3(safeDiv(acc.halfSpaceTargetActionIds.size, acc.matches)),
      wideTargetsPerMatch: round3(safeDiv(acc.wideTargetActionIds.size, acc.matches)),
      boxTargetsPerMatch: round3(safeDiv(acc.boxTargetActionIds.size, acc.matches)),
      centralTargetsPerMatch: round3(safeDiv(acc.centralTargetActionIds.size, acc.matches)),
      passActionsPerMatch: round3(safeDiv(acc.passActionIds.size, acc.matches)),
      shortPassesPerMatch: round3(safeDiv(acc.shortPassActionIds.size, acc.matches)),
      longPassesPerMatch: round3(safeDiv(acc.longPassActionIds.size, acc.matches)),
      throughPassesPerMatch: round3(safeDiv(acc.throughPassActionIds.size, acc.matches)),
      crossPassesPerMatch: round3(safeDiv(acc.crossPassActionIds.size, acc.matches)),
      bylineCrossesPerMatch: round3(safeDiv(acc.bylineCrossActionIds.size, acc.matches)),
      linkPassesPerMatch: round3(safeDiv(acc.linkPassActionIds.size, acc.matches)),
      finalThirdPassesPerMatch: round3(safeDiv(acc.finalThirdPassActionIds.size, acc.matches)),
      progressivePassesPerMatch: round3(safeDiv(acc.progressivePassActionIds.size, acc.matches)),
      meanPassForward: round3(safeDiv(acc.passForwardSum, acc.passActionIds.size)),
      meanPassDistance: round3(safeDiv(acc.passDistanceSum, acc.passActionIds.size)),
      dribbleActionsPerMatch: round3(safeDiv(acc.dribbleActionIds.size, acc.matches)),
      cutInsideDribblesPerMatch: round3(safeDiv(acc.cutInsideDribbleActionIds.size, acc.matches)),
      bylineDribblesPerMatch: round3(safeDiv(acc.bylineDribbleActionIds.size, acc.matches)),
      shotActionsPerMatch: round3(safeDiv(acc.shotActionIds.size, acc.matches)),
      wideActionShare: round3(safeDiv(acc.actionWide, acc.actionSamples)),
      halfSpaceActionShare: round3(safeDiv(acc.actionHalfSpace, acc.actionSamples)),
      finalThirdActionShare: round3(safeDiv(acc.actionFinalThird, acc.actionSamples)),
      meanActionDepth: round3(safeDiv(acc.actionDepthSum, acc.actionSamples)),
      meanActionWidth: round3(safeDiv(acc.actionWidthSum, acc.actionSamples)),
    },
  }
}

function fmt(value: number, digits = 2): string {
  return Number.isFinite(value) ? value.toFixed(digits) : '—'
}

function pct(value: number): string {
  return `${(value * 100).toFixed(1)}%`
}

export function auditRoleData(): { weightErrors: string[]; coverageErrors: string[]; semanticNotes: string[] } {
  const weightErrors: string[] = []
  const coverageErrors: string[] = []
  const semanticNotes: string[] = []
  const allRoles = Object.keys(ROLES) as RoleId[]
  for (const roleId of allRoles) {
    const role = ROLES[roleId]
    const total = Object.values(role.weights).reduce((sum, weight) => sum + (weight ?? 0), 0)
    if (Math.abs(total - 1) > 1e-6) weightErrors.push(`${roleId} weights sum=${total}`)
    for (const [key, weight] of Object.entries(role.weights)) {
      if ((weight ?? 0) < 0) weightErrors.push(`${roleId}.${key} weight<0`)
    }
    for (const key of ['forwardRun', 'pressBias', 'supportBias', 'widthBias'] as const) {
      const value = role[key]
      if (value < 0 || value > 1) weightErrors.push(`${roleId}.${key}=${value} 超出 0..1`)
    }
  }
  const listed = new Map<RoleId, number>()
  for (const roles of Object.values(ROLES_BY_POSITION)) {
    for (const role of roles) listed.set(role, (listed.get(role) ?? 0) + 1)
  }
  for (const roleId of allRoles) {
    if (!listed.has(roleId)) coverageErrors.push(`${roleId} 不在 ROLES_BY_POSITION`)
    else if (listed.get(roleId)! > 1) coverageErrors.push(`${roleId} 在 ROLES_BY_POSITION 重复`)
  }
  for (const [pitchPosition, roles] of Object.entries(ROLES_BY_PITCH_POSITION)) {
    if (!roles.length) coverageErrors.push(`ROLES_BY_PITCH_POSITION.${pitchPosition} 为空`)
    for (const roleId of roles) {
      const role = ROLES[roleId]
      if (!role) coverageErrors.push(`ROLES_BY_PITCH_POSITION.${pitchPosition} 含未知职责 ${roleId}`)
      else if (pitchPosition === 'GK' && role.position !== 'GK') coverageErrors.push(`${pitchPosition} 含非门将职责 ${roleId}`)
      else if (pitchPosition !== 'GK' && role.position === 'GK') coverageErrors.push(`${pitchPosition} 含门将职责 ${roleId}`)
    }
  }
  const stRoles = ROLES_BY_POSITION.ST
  const highPress = stRoles.filter((role) => ROLES[role].pressBias >= 0.8)
  if (!highPress.includes('st_pressing')) semanticNotes.push('没有任何 ST 职责把 pressBias 设到高位（>=0.8）')
  if (ROLES.st_pressing.pressBias < Math.max(...stRoles.filter((r) => r !== 'st_pressing').map((r) => ROLES[r].pressBias))) {
    semanticNotes.push('st_pressing 的 pressBias 不是 ST 中最高，与“逼抢前锋”语义不一致')
  }
  if (ROLES.ss_shadow.supportBias <= ROLES.st_finisher.supportBias) {
    semanticNotes.push('ss_shadow 的 supportBias 不高于 st_finisher，与“回撤串联”语义不一致')
  }
  if (ROLES.st_target.forwardRun >= ROLES.st_runner.forwardRun) {
    semanticNotes.push('st_target 的 forwardRun 不低于 st_runner，与“支点/冲击身后”语义不一致')
  }
  const wRoles = ROLES_BY_POSITION.W
  const maxW = (pick: (role: RoleId) => number) => Math.max(...wRoles.map((r) => pick(r)))
  if (ROLES.w_inside.widthBias >= maxW((r) => ROLES[r].widthBias)) {
    semanticNotes.push('w_inside 的 widthBias 不是 W 中最低，与“内切收窄”语义不一致')
  }
  if (ROLES.w_winger.widthBias < ROLES.w_inside.widthBias) {
    semanticNotes.push('w_winger 的 widthBias 不高于 w_inside，与“拉边”语义不一致')
  }
  if (ROLES.w_cover_back.holdBack !== true || ROLES.w_wingback.holdBack !== false) {
    semanticNotes.push('w_cover_back 应留后、w_wingback 应压上，与 holdBack 语义不一致')
  }
  if (ROLES.w_wingback.forwardRun <= ROLES.w_back.forwardRun) {
    semanticNotes.push('w_wingback 的 forwardRun 不高于 w_back，与“大幅压上套边”语义不一致')
  }
  if (ROLES.w_support.supportBias <= ROLES.w_winger.supportBias) {
    semanticNotes.push('w_support 的 supportBias 不高于 w_winger，与“接应”语义不一致')
  }
  const cmRoles = ROLES_BY_POSITION.CM
  const maxCm = (pick: (role: RoleId) => number) => Math.max(...cmRoles.map((r) => pick(r)))
  if (ROLES.cm_destroyer.pressBias < maxCm((r) => ROLES[r].pressBias) || ROLES.cm_destroyer.holdBack !== true) {
    semanticNotes.push('cm_destroyer 应是 CM 中压迫最高且留后，与“防守中场/截断反击”语义不一致')
  }
  if (ROLES.cm_organizer.supportBias < maxCm((r) => ROLES[r].supportBias)) {
    semanticNotes.push('cm_organizer 的 supportBias 不是 CM 中最高，与“接应组织”语义不一致')
  }
  if (ROLES.cm_box2box.forwardRun <= ROLES.cm_organizer.forwardRun || ROLES.cm_box2box.forwardRun <= ROLES.cm_regista.forwardRun) {
    semanticNotes.push('cm_box2box 的 forwardRun 不高于组织/节拍器职责，与“后上进禁区”语义不一致')
  }
  if (ROLES.cm_regista.holdBack !== true || ROLES.cm_regista.forwardRun > ROLES.cm_box2box.forwardRun) {
    semanticNotes.push('cm_regista 应留后拖后组织，与“节拍器”语义不一致')
  }
  if (ROLES.cm_mezzala.widthBias < maxCm((r) => ROLES[r].widthBias) || ROLES.cm_mezzala.holdBack !== false) {
    semanticNotes.push('cm_mezzala 应是 CM 中最拉向肋部半空间且不锁后，与“肋部前腰”语义不一致')
  }
  const cbRoles = ROLES_BY_POSITION.CB
  const maxCb = (pick: (role: RoleId) => number) => Math.max(...cbRoles.map((r) => pick(r)))
  if (ROLES.cb_stopper.pressBias < maxCb((r) => ROLES[r].pressBias) || ROLES.cb_stopper.holdBack !== false) {
    semanticNotes.push('cb_stopper 应是 CB 中压迫最高且可上抢，与“上抢中卫”语义不一致')
  }
  if (ROLES.cb_cover.holdBack !== true || ROLES.cb_cover.pressBias > ROLES.cb_stopper.pressBias) {
    semanticNotes.push('cb_cover 应留后且压迫低于 stopper，与“拖后中卫”语义不一致')
  }
  if (ROLES.cb_ball.supportBias < maxCb((r) => ROLES[r].supportBias) || ROLES.cb_ball.forwardRun <= ROLES.cb_cover.forwardRun) {
    semanticNotes.push('cb_ball 的 supportBias/forwardRun 不突出，与“出球中卫”语义不一致')
  }
  return { weightErrors, coverageErrors, semanticNotes }
}

function printTable(metrics: RoleMetrics[]): void {
  const header = ['role', 'depth', 'width', 'halfSp', 'wide', 'byline', 'box', 'depthRun', 'linkUp', 'lowBallDepth', 'dropOwnHalf', 'defDepth', 'defWidth', 'tuck', 'ownThird', 'press%', 'pressAct', 'touches', 'passTgt', 'passAct', 'cross', 'cutIn', 'shots', 'xg']
  const rows = metrics.map((m) => [
    m.role,
    fmt(m.attacking.meanDepth),
    fmt(m.attacking.meanWidth, 1),
    pct(m.attacking.halfSpaceShare),
    pct(m.attacking.wideShare),
    pct(m.attacking.bylineShare),
    pct(m.attacking.boxShare),
    pct(m.attacking.depthRunShare),
    pct(m.attacking.linkUpShare),
    fmt(m.attacking.lowBallMeanDepth),
    pct(m.attacking.dropToOwnHalfShare),
    fmt(m.defending.meanDepth),
    fmt(m.defending.meanWidth, 1),
    pct(m.defending.tuckShare),
    pct(m.defending.ownThirdShare),
    pct(m.defending.presserShare),
    fmt(m.defending.presserActionsPerMatch),
    fmt(m.perPlayerPerMatch.touches, 1),
    fmt(m.actions.passTargetsPerMatch),
    fmt(m.actions.passActionsPerMatch),
    fmt(m.actions.crossPassesPerMatch),
    fmt(m.actions.cutInsideDribblesPerMatch),
    fmt(m.perPlayerPerMatch.shots),
    fmt(m.perPlayerPerMatch.xg),
  ])
  const widths = header.map((name, i) => Math.max(name.length, ...rows.map((row) => row[i].length)))
  const line = (cells: string[]) => cells.map((cell, i) => cell.padEnd(widths[i])).join('  ')
  console.log(line(header))
  console.log(widths.map((w) => '-'.repeat(w)).join('  '))
  for (const row of rows) console.log(line(row))
}

export function runProbe(args: Args): { elapsedSeconds: number; metrics: RoleMetrics[]; audit: ReturnType<typeof auditRoleData> } {
  const roster = PLAYER_SEEDS.map(createPlayerFromSeed)
  const baseLineup = autoFillLineup(roster, '4-3-3')
  const t0 = Date.now()
  const metrics = args.roles.map((role) => collectRole(role, args, roster, baseLineup))
  const elapsedSeconds = Number(((Date.now() - t0) / 1000).toFixed(1))
  return { elapsedSeconds, metrics, audit: auditRoleData() }
}

function printProbe(args: Args, result: ReturnType<typeof runProbe>): void {
  const { elapsedSeconds, metrics, audit } = result
  if (args.json) {
    console.log(JSON.stringify({ args, elapsedSeconds, audit, metrics }, null, 2))
    return
  }
  console.log(`职责行为差异探针 · ${args.matches} 场镜像/职责 · seed ${args.seed}..${args.seed + args.matches - 1} · 逻辑时长 ${args.duration}s · ${elapsedSeconds}s`)
  console.log('阵型 4-3-3，只替换该职责对应槽位（ST=st / CM=cm / W=lw / CB=cbl / GK=gk，可用 --slot= 覆盖）；每项为两队该槽位球员平均。')
  console.log('—'.repeat(110))
  printTable(metrics)
  console.log('—'.repeat(110))
  console.log('热区深度分布（进攻持球阶段采样占比）：')
  for (const m of metrics) {
    console.log(`  ${m.role.padEnd(12)} ${Object.entries(m.attacking.depthBands).map(([k, v]) => `${k}=${pct(v)}`).join(' · ')}`)
  }
  console.log('压迫、传球与持球动作：')
  for (const m of metrics) {
    console.log(`  ${m.role.padEnd(12)} presser%=${pct(m.defending.presserShare)} (${fmt(m.defending.presserActionsPerMatch)} 次/场) 高位压迫=${pct(m.defending.highPressShare)} 盯人距离=${fmt(m.defending.meanDistanceToNearestOpponent, 1)}m 抢断=${fmt(m.perPlayerPerMatch.tackles, 1)}/拦截=${fmt(m.perPlayerPerMatch.interceptions, 1)} · 传球找目标=${fmt(m.actions.passTargetsPerMatch)} (直塞 ${fmt(m.actions.throughTargetsPerMatch)} / 传中 ${fmt(m.actions.crossTargetsPerMatch)} / 肋部 ${fmt(m.actions.halfSpaceTargetsPerMatch)} / 边路 ${fmt(m.actions.wideTargetsPerMatch)} / 禁区 ${fmt(m.actions.boxTargetsPerMatch)} / 中路 ${fmt(m.actions.centralTargetsPerMatch)}) · 目标传球=${fmt(m.actions.passActionsPerMatch)} (短 ${fmt(m.actions.shortPassesPerMatch)} / 长 ${fmt(m.actions.longPassesPerMatch)} / 直塞 ${fmt(m.actions.throughPassesPerMatch)} / 传中 ${fmt(m.actions.crossPassesPerMatch)} 下底 ${fmt(m.actions.bylineCrossesPerMatch)} / 后中场发起 ${fmt(m.actions.linkPassesPerMatch)} / 前场 ${fmt(m.actions.finalThirdPassesPerMatch)} / 向前推进 ${fmt(m.actions.progressivePassesPerMatch)} 均前推 ${fmt(m.actions.meanPassForward)} 均距 ${fmt(m.actions.meanPassDistance, 1)}m) · 持球动作宽度=${fmt(m.actions.meanActionWidth, 1)}m 深度=${fmt(m.actions.meanActionDepth)} 边路占比=${pct(m.actions.wideActionShare)} 肋部占比=${pct(m.actions.halfSpaceActionShare)} · 突破=${fmt(m.actions.dribbleActionsPerMatch)} (内切 ${fmt(m.actions.cutInsideDribblesPerMatch)} / 下底 ${fmt(m.actions.bylineDribblesPerMatch)}) · 射门动作=${fmt(m.actions.shotActionsPerMatch)}`)
  }
  const ss = metrics.find((m) => m.role === 'ss_shadow')
  if (ss) {
    console.log('相对 ss_shadow 的关键差值（角色 - ss_shadow）：')
    for (const m of metrics) {
      if (m.role === 'ss_shadow') continue
      console.log(`  ${m.role.padEnd(12)} 进攻深度=${fmt(m.attacking.meanDepth - ss.attacking.meanDepth)} · 禁区占比=${pct(m.attacking.boxShare - ss.attacking.boxShare)} · 回撤本方半场=${pct(m.attacking.dropToOwnHalfShare - ss.attacking.dropToOwnHalfShare)} · 前插占比=${pct(m.attacking.depthRunShare - ss.attacking.depthRunShare)} · 通道占比=${pct(m.attacking.channelShare - ss.attacking.channelShare)} · 传球找目标=${fmt(m.actions.passTargetsPerMatch - ss.actions.passTargetsPerMatch)} · 射门=${fmt(m.perPlayerPerMatch.shots - ss.perPlayerPerMatch.shots)} · 压迫占比=${pct(m.defending.presserShare - ss.defending.presserShare)}`)
    }
  }
  console.log('数据审计：', audit.weightErrors.length || audit.coverageErrors.length || audit.semanticNotes.length
    ? `${audit.weightErrors.length} 权重/范围问题，${audit.coverageErrors.length} 覆盖问题，${audit.semanticNotes.length} 语义提示`
    : '通过（权重和=1、范围合法、覆盖完整、语义一致）')
  for (const note of [...audit.weightErrors, ...audit.coverageErrors, ...audit.semanticNotes]) console.log(`  ! ${note}`)
  console.log('—'.repeat(110))
}

const isMain = process.argv[1] !== undefined && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))
if (isMain) {
  const args = parseArgs()
  const result = runProbe(args)
  printProbe(args, result)
  const audit = result.audit
  if (!args.json && (audit.weightErrors.length || audit.coverageErrors.length)) process.exitCode = 1
}
