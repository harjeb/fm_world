/**
 * 职责行为差异探针：跑真实 MatchEngine（v3 连续仿真），量化不同职责在
 * 无球跑位/热区深度、回撤 vs 前插、触球与射门参与、压迫防守、支援动作上的差异。
 *
 * 用法：
 *   npx tsx scripts/role-differentiation.ts
 *   npx tsx scripts/role-differentiation.ts --matches=12 --seed=1
 *   npx tsx scripts/role-differentiation.ts --roles=st_finisher,st_runner,st_target,st_pressing,ss_shadow
 *   npx tsx scripts/role-differentiation.ts --json
 *
 * 所有对比都在同一份阵容、同一阵型（4-3-3，单 ST 槽位）、同一战术、同一批随机种子上进行，
 * 只替换 ST 槽位的职责，因此指标差异只来自职责行为，而非球员属性或队友配置。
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
}

const ST_DEPTH_BANDS = [
  { key: '0-35 own third', min: 0, max: 0.35 },
  { key: '35-50 build-up', min: 0.35, max: 0.5 },
  { key: '50-65 middle', min: 0.5, max: 0.65 },
  { key: '65-80 final third', min: 0.65, max: 0.8 },
  { key: '80-100 box', min: 0.8, max: 1.01 },
] as const

const DEFAULT_ROLES: RoleId[] = ['st_finisher', 'st_runner', 'st_target', 'st_pressing', 'ss_shadow']

function parseArgs(): Args {
  let matches = 8
  let seed = 1
  let duration = 900
  let roles = DEFAULT_ROLES
  let json = false
  let sampleSec = 0.5
  let all = false
  for (const arg of process.argv.slice(2)) {
    if (arg.startsWith('--matches=')) matches = Math.max(1, Number(arg.split('=')[1]) || 1)
    else if (arg.startsWith('--seed=')) seed = Number(arg.split('=')[1]) || 1
    else if (arg.startsWith('--duration=')) duration = Math.max(10, Number(arg.split('=')[1]) || 900)
    else if (arg.startsWith('--sample=')) sampleSec = Math.max(0.05, Number(arg.split('=')[1]) || 0.5)
    else if (arg.startsWith('--roles=')) {
      roles = arg.split('=')[1].split(',').map((item) => item.trim()).filter(Boolean) as RoleId[]
      for (const role of roles) {
        if (!ROLES[role]) throw new Error(`未知职责：${role}`)
      }
    } else if (arg === '--json') json = true
    else if (arg === '--all') all = true
  }
  if (all) roles = Object.keys(ROLES) as RoleId[]
  return { matches, seed, duration, roles, json, sampleSec, all }
}

export type RoleMetrics = {
  role: RoleId
  matches: number
  /** 每场每名 ST 球员平均数据（两队 ST 合计 / (2 * matches)）。 */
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
    finalThirdShare: number // 深度 >= 0.66
    boxShare: number // 深度 >= 0.80 且 |y-GOAL_Y| <= 18
    depthRunShare: number // 深度 >= 0.72 且领先球（前插/冲击身后）
    linkUpShare: number // 深度 <= 0.60 且 |y-GOAL_Y| <= 10（回撤到中路空当串联）
    aheadOfBallMean: number // 平均领先球的距离（归一化深度差）
    aheadOfBallShare: number // 领先球超过 0.08（约 8 米）
    lowBallSamples: number // 球在本方半场/后场组织（球深度 < 0.55）
    lowBallMeanDepth: number // 此时 ST 的平均深度
    dropToOwnHalfShare: number // 此时 ST 深度 < 0.5（回撤到中场线后）
    highBallSamples: number // 球进入前场（球深度 >= 0.55）
    highBallMeanDepth: number
    depthBands: Record<string, number> // 进攻采样深度分布（占比）
  }
  /** 防守阶段（对方控球）采样。 */
  defending: {
    samples: number
    meanDepth: number
    opponentHalfShare: number // ST 站在对方半场（深度 >= 0.5）
    presserShare: number // ST 是引擎选定的第一压迫者
    presserActionsPerMatch: number // 不同动作里被选为 presser 的次数/场
    presserMeanBallDepth: number // 压迫时球的位置深度
    highPressShare: number // 压迫时球在对方半场
    meanDistanceToBall: number
  }
  /** 动作参与（按 action.id 去重）。 */
  actions: {
    passTargetsPerMatch: number // 队友传球找 ST 的次数/场
    throughTargetsPerMatch: number // 直塞找 ST 的次数/场
    channelTargetsPerMatch: number // 传球找 ST 且落点在边路/肋部通道（|y-GOAL_Y| >= 10）/场
    centralTargetsPerMatch: number // 传球找 ST 且落点在中路（|y-GOAL_Y| < 10）/场
    passActionsPerMatch: number // ST 发起的传球/场
    throughPassesPerMatch: number // ST 送出的直塞/场
    linkPassesPerMatch: number // ST 在后场/中场（深度 <= 0.60）发起的传球/场
    dribbleActionsPerMatch: number // ST 持球突破/场
    shotActionsPerMatch: number // ST 射门/场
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
    finalThird: number
    box: number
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
    oppHalf: number
    presser: number
    presserBallDepthSum: number
    presserHigh: number
    distToBallSum: number
  }
  presserActionIds: Set<string>
  passTargetActionIds: Set<string>
  throughTargetActionIds: Set<string>
  channelTargetActionIds: Set<string>
  centralTargetActionIds: Set<string>
  passActionIds: Set<string>
  throughPassActionIds: Set<string>
  linkPassActionIds: Set<string>
  dribbleActionIds: Set<string>
  shotActionIds: Set<string>
}

function createAccumulator(): RawAccumulator {
  return {
    matches: 0,
    players: 0,
    stSamples: 0,
    statSum: {},
    attacking: {
      samples: 0, depthSum: 0, depthSqSum: 0, widthSum: 0, central: 0, channel: 0, finalThird: 0, box: 0, depthRun: 0, linkUp: 0,
      aheadSum: 0, aheadCount: 0, lowSamples: 0, lowDepthSum: 0, dropCount: 0, highSamples: 0, highDepthSum: 0,
      bands: ST_DEPTH_BANDS.map(() => 0),
    },
    defending: { samples: 0, depthSum: 0, oppHalf: 0, presser: 0, presserBallDepthSum: 0, presserHigh: 0, distToBallSum: 0 },
    presserActionIds: new Set(),
    passTargetActionIds: new Set(),
    throughTargetActionIds: new Set(),
    channelTargetActionIds: new Set(),
    centralTargetActionIds: new Set(),
    passActionIds: new Set(),
    throughPassActionIds: new Set(),
    linkPassActionIds: new Set(),
    dribbleActionIds: new Set(),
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
  if (action && actionKey && !seen.has(actionKey)) {
    seen.add(actionKey)
    const actor = action.actorId
    const receiver = action.receiverId
    const choice = action.choice
    if (action.presserId && stIds.has(action.presserId)) acc.presserActionIds.add(actionKey)
    if (actor && stIds.has(actor)) {
      if (choice?.kind === 'pass') {
        acc.passActionIds.add(actionKey)
        if (choice.type === 'through') acc.throughPassActionIds.add(actionKey)
        const actorPlayer = state.teams.flatMap((team) => team.players).find((player) => player.id === actor)
        if (actorPlayer && progressOf(actorPlayer.side, actorPlayer.x) <= 0.6) acc.linkPassActionIds.add(actionKey)
      } else if (choice?.kind === 'dribble') {
        acc.dribbleActionIds.add(actionKey)
      } else if (choice?.kind === 'shoot') {
        acc.shotActionIds.add(actionKey)
      }
    }
    if (choice?.kind === 'pass' && receiver && stIds.has(receiver) && actor !== receiver) {
      acc.passTargetActionIds.add(actionKey)
      if (choice.type === 'through') acc.throughTargetActionIds.add(actionKey)
      if (Math.abs(choice.point.y - GOAL_Y) >= 10) acc.channelTargetActionIds.add(actionKey)
      else acc.centralTargetActionIds.add(actionKey)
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
      if (depth >= 0.66) a.finalThird++
      if (depth >= 0.8 && width <= 18) a.box++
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
      if (depth >= 0.5) d.oppHalf++
      d.distToBallSum += Math.hypot(st.x - state.ball.x, st.y - state.ball.y)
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
  const targetSlot = slotForRole(role)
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
      finalThirdShare: round3(safeDiv(a.finalThird, a.samples)),
      boxShare: round3(safeDiv(a.box, a.samples)),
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
      opponentHalfShare: round3(safeDiv(d.oppHalf, d.samples)),
      presserShare: round3(safeDiv(d.presser, d.samples)),
      presserActionsPerMatch: round3(safeDiv(acc.presserActionIds.size, acc.matches)),
      presserMeanBallDepth: round3(safeDiv(d.presserBallDepthSum, d.presser)),
      highPressShare: round3(safeDiv(d.presserHigh, d.presser)),
      meanDistanceToBall: round3(safeDiv(d.distToBallSum, d.samples)),
    },
    actions: {
      passTargetsPerMatch: round3(safeDiv(acc.passTargetActionIds.size, acc.matches)),
      throughTargetsPerMatch: round3(safeDiv(acc.throughTargetActionIds.size, acc.matches)),
      channelTargetsPerMatch: round3(safeDiv(acc.channelTargetActionIds.size, acc.matches)),
      centralTargetsPerMatch: round3(safeDiv(acc.centralTargetActionIds.size, acc.matches)),
      passActionsPerMatch: round3(safeDiv(acc.passActionIds.size, acc.matches)),
      throughPassesPerMatch: round3(safeDiv(acc.throughPassActionIds.size, acc.matches)),
      linkPassesPerMatch: round3(safeDiv(acc.linkPassActionIds.size, acc.matches)),
      dribbleActionsPerMatch: round3(safeDiv(acc.dribbleActionIds.size, acc.matches)),
      shotActionsPerMatch: round3(safeDiv(acc.shotActionIds.size, acc.matches)),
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
  return { weightErrors, coverageErrors, semanticNotes }
}

function printTable(metrics: RoleMetrics[]): void {
  const header = ['role', 'depth', 'width', 'final3', 'box', 'depthRun', 'linkUp', 'channel', 'lowBallDepth', 'dropOwnHalf', 'press%', 'pressAct', 'touches', 'passTgt', 'shots', 'xg']
  const rows = metrics.map((m) => [
    m.role,
    fmt(m.attacking.meanDepth),
    fmt(m.attacking.meanWidth, 1),
    pct(m.attacking.finalThirdShare),
    pct(m.attacking.boxShare),
    pct(m.attacking.depthRunShare),
    pct(m.attacking.linkUpShare),
    pct(m.attacking.channelShare),
    fmt(m.attacking.lowBallMeanDepth),
    pct(m.attacking.dropToOwnHalfShare),
    pct(m.defending.presserShare),
    fmt(m.defending.presserActionsPerMatch),
    fmt(m.perPlayerPerMatch.touches, 1),
    fmt(m.actions.passTargetsPerMatch),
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
  console.log('阵型 4-3-3，只替换该职责对应槽位（ST=st / CM=cm / W=lw / CB=cbl / GK=gk）；每项为两队该槽位球员平均。')
  console.log('—'.repeat(110))
  printTable(metrics)
  console.log('—'.repeat(110))
  console.log('热区深度分布（进攻持球阶段采样占比）：')
  for (const m of metrics) {
    console.log(`  ${m.role.padEnd(12)} ${Object.entries(m.attacking.depthBands).map(([k, v]) => `${k}=${pct(v)}`).join(' · ')}`)
  }
  console.log('压迫与支援动作：')
  for (const m of metrics) {
    console.log(`  ${m.role.padEnd(12)} presser%=${pct(m.defending.presserShare)} (${fmt(m.defending.presserActionsPerMatch)} 次/场) 高位压迫=${pct(m.defending.highPressShare)} · 传球找目标=${fmt(m.actions.passTargetsPerMatch)} (直塞 ${fmt(m.actions.throughTargetsPerMatch)} / 通道 ${fmt(m.actions.channelTargetsPerMatch)} / 中路 ${fmt(m.actions.centralTargetsPerMatch)}) · 目标传球=${fmt(m.actions.passActionsPerMatch)} (直塞 ${fmt(m.actions.throughPassesPerMatch)} / 后中场发起 ${fmt(m.actions.linkPassesPerMatch)}) · 射门动作=${fmt(m.actions.shotActionsPerMatch)}`)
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
