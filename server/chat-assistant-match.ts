import zlib from 'node:zlib'
import { isChatUsername } from '../src/game/chat-mentions.ts'
import type { GoalDetail, MatchLogEntry, MatchRecord, MatchTeamStats } from '../src/game/types.ts'
import { FORMATIONS } from '../src/game/data/formations.ts'
import { displayClock, LOGIC_MATCH_SECONDS } from '../src/game/match/time.ts'
import { decodeTraceChunk, findCheckpointForFrame, findLineupSlotsForFrame, findRestartForFrame, TRACE_MAX_SLOTS, type DecodedTraceChunk, type TraceRosterPlayer } from '../src/game/pes/trace.ts'
import { assistantInstructionLabels } from './chat-assistant-context.ts'
import { readTraceChunkGz, readTraceHeader, type StoredTraceHeader } from './match-trace-store.ts'

type Side = 'home' | 'away'
const SIDE_LABEL = { home: '主队', away: '客队' } as const
type PlayerRef = { label: string; side: Side; number?: number; initialPosition?: string }
type TraceSource = { file: string; header: StoredTraceHeader; dataStart: number }
export type AssistantMatchEvidence = ReturnType<typeof buildAssistantMatchEvidence>

const finite = (v: unknown): number | undefined => typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 100) / 100 : undefined
const side = (v: unknown): Side | undefined => v === 'home' || v === 'away' ? v : undefined
const round1 = (v: number): number => Math.round(v * 10) / 10
const oneOf = <T extends string>(value: unknown, choices: readonly T[]): T | undefined =>
  typeof value === 'string' && (choices as readonly string[]).includes(value) ? value as T : undefined
const CHANCES = ['open_goal', 'clear_chance', 'box_open', 'normal', 'difficult', 'penalty', 'free_kick', 'header'] as const
const atMinute = (clock: number, duration: number): string => `${Math.max(1, Math.min(clock > duration ? 120 : 90, Math.floor(displayClock(Number.isFinite(clock) ? clock : 0, duration) / 60) + 1))}'`

function safeTeamStats(stats?: MatchTeamStats) {
  if (!stats) return undefined
  return {
    goals: finite(stats.goals), xg: finite(stats.xg), shots: finite(stats.shots), shotsOnTarget: finite(stats.shotsOnTarget),
    possession: finite(stats.possession), passes: finite(stats.passes), passesCompleted: finite(stats.passesCompleted),
    tackles: finite(stats.tackles), interceptions: finite(stats.interceptions), fouls: finite(stats.fouls),
    yellowCards: finite(stats.yellowCards), redCards: finite(stats.redCards),
  }
}

/** 匿名编号绑定真实球员；名字仅用于本人球员和分享卡已公开的进球／助攻者。 */
function playerRefs(record: MatchRecord, roster: readonly TraceRosterPlayer[]) {
  const refs = new Map<string, PlayerRef>()
  const names: Record<string, string> = {}
  const safeName = (name: unknown) => typeof name === 'string' && /^[\p{L}\p{M}\p{N} .·'’\-]{1,32}$/u.test(name) ? name : undefined
  const traceByPid = new Map<number, PlayerRef>()
  const players: (PlayerRef & { minutes?: number; staminaLeft?: number; shots?: number; goals?: number; saves?: number })[] = []
  let next = 1
  for (const stat of record.playerStats ?? []) {
    const team = side(stat.side)
    if (!team) continue
    const jersey = finite(stat.number)
    const ref: PlayerRef = { label: `P${next++}`, side: team, ...(jersey !== undefined && jersey >= 0 ? { number: jersey } : {}) }
    const name = safeName(stat.name)
    if (name) names[ref.label] = name
    for (const id of [stat.playerId, stat.sourceId, stat.sourceId && `${team}:${stat.sourceId}`]) if (id) refs.set(id, ref)
    players.push({ ...ref, minutes: finite(stat.minutes), ...(team === ownSideOf(record) ? { staminaLeft: finite(stat.staminaLeft) } : {}), shots: finite(stat.shots), goals: finite(stat.goals), saves: finite(stat.saves) })
  }
  for (const item of roster) {
    const team: Side = item.ti === 0 ? 'home' : 'away'
    const ref = refs.get(item.ref) ?? { label: `P${next++}`, side: team }
    const name = safeName(item.name)
    if (name && !names[ref.label]) names[ref.label] = name
    // 轨迹的 num 在缺少真实号码时可能由槽位生成，因此不能当作球衣号。
    if (/^[A-Za-z0-9_-]{1,16}$/u.test(item.role)) ref.initialPosition = item.role
    refs.set(item.ref, ref)
    traceByPid.set(item.pid, ref)
    const row = players.find(p => p.label === ref.label)
    if (row) row.initialPosition = ref.initialPosition
    else players.push({ ...ref })
  }
  return { refs, traceByPid, players, names }
}

function ownSideOf(record: MatchRecord): Side | undefined {
  const home = record.homeId === 'player', away = record.awayId === 'player'
  return home === away ? undefined : home ? 'home' : 'away'
}

function goalData(goal: GoalDetail, log: readonly MatchLogEntry[], refs: Map<string, PlayerRef>, duration: number, index: number) {
  const scoreEvent = log.find(entry => entry.type === 'goal' && entry.team === goal.side && Math.abs(entry.clock - goal.clock) < 0.2)
  return {
    id: `G${index + 1}`, minute: atMinute(goal.clock, duration), simulationClock: finite(goal.clock), side: goal.side,
    scorer: refs.get(goal.playerId)?.label, assist: goal.assistId ? refs.get(goal.assistId)?.label : undefined,
    origin: { x: finite(goal.origin?.x), y: finite(goal.origin?.y) }, distance: finite(goal.distance),
    situation: oneOf(goal.situation, ['open', 'penalty', 'free_kick'] as const), chance: oneOf(goal.chance, CHANCES),
    bodyPart: oneOf(goal.bodyPart, ['left', 'right', 'head'] as const), technique: oneOf(goal.technique, ['power', 'placed', 'header'] as const),
    shotXg: finite(scoreEvent?.probabilities?.goal),
  }
}

function openVerifiedTrace(file: string | undefined, record: MatchRecord): TraceSource | undefined {
  if (!file) return undefined
  try {
    const parsed = readTraceHeader(file)
    if (!parsed) return undefined
    const last = parsed.header.checkpoints.at(-1)
    // 只分析已结束、比分与分享战报一致的轨迹，不能读取直播未来数据或别的场次。
    if (!last?.finished || last.score.home !== record.score.home || last.score.away !== record.score.away) return undefined
    const loggedGoals = parsed.header.log.filter(entry => entry.type === 'goal' && entry.goal).map(entry => entry.goal!)
    if (record.goalDetails?.length && (record.goalDetails.length !== loggedGoals.length ||
      record.goalDetails.some((goal, index) => goal.side !== loggedGoals[index].side || Math.abs(goal.clock - loggedGoals[index].clock) > 0.2))) return undefined
    return { file, ...parsed }
  } catch { return undefined }
}

/** 从已压缩的权威比赛轨迹读取进球前几帧；返回的只是观测，不预设因果。 */
function traceFrames(trace: TraceSource, goal: GoalDetail, ownSide: Side | undefined, byPid: Map<number, PlayerRef>, duration: number, scorer?: string) {
  const chunks = new Map<number, DecodedTraceChunk>()
  function frameAt(time: number) {
    const target = Math.max(0, time)
    const meta = trace.header.chunks.find(item => item.startTime <= target && target <= item.endTime)
    if (!meta) return undefined
    let chunk = chunks.get(meta.index)
    if (!chunk) {
      const raw = readTraceChunkGz(trace.file, trace.header, trace.dataStart, meta.index)
      if (!raw) return undefined
      chunk = decodeTraceChunk(zlib.gunzipSync(raw), trace.header.posScale)
      chunks.set(meta.index, chunk)
    }
    let i = 0
    while (i + 1 < chunk.count && chunk.times[i + 1] <= target + 0.0001) i++
    const frame = meta.startFrame + i
    const slots = findLineupSlotsForFrame(trace.header.lineupChanges, frame)
    const checkpoint = findCheckpointForFrame(trace.header.checkpoints, frame)
    const phase = findRestartForFrame(trace.header.restarts, frame)
    const owner = byPid.get(chunk.owner[i])
    const players = slots.flatMap((pid, slot) => {
      const player = byPid.get(pid)
      if (!player || slot >= TRACE_MAX_SLOTS) return []
      const offset = i * TRACE_MAX_SLOTS + slot
      return [{ player: player.label, side: player.side, ...(player.initialPosition ? { initialPosition: player.initialPosition } : {}),
        x: round1(chunk!.px[offset]), y: round1(chunk!.py[offset]),
        ...(player.side === ownSide ? { staminaPct: Math.round(chunk!.stam[offset] * 100) } : {}) }]
    })
    const attacker = players.find(player => player.player === scorer)
    const nearest = attacker ? players.filter(player => player.side !== attacker.side)
      .map(player => ({ player: player.player, distance: Math.hypot(player.x - attacker.x, player.y - attacker.y) }))
      .sort((a, b) => a.distance - b.distance)[0] : undefined
    const ownTeam = ownSide && checkpoint ? checkpoint.teams[ownSide === 'home' ? 0 : 1] : undefined
    const preset = ownTeam?.tacticsIdx !== undefined ? trace.header.tacticsPool?.[ownTeam.tacticsIdx] : undefined
    const instructions = preset?.instructions ? assistantInstructionLabels(preset.instructions) : undefined
    return {
      simulationSecondsBeforeGoal: round1(goal.clock - chunk.times[i]),
      matchSecondsBeforeGoal: round1(displayClock(goal.clock, duration) - displayClock(chunk.times[i], duration)),
      simulationTime: round1(chunk.times[i]), half: (chunk.flags[i] & 3) === 2 ? 2 : 1,
      homeAttacks: (chunk.flags[i] & 4) ? 'negative_x' : 'positive_x',
      ball: { x: round1(chunk.ballX[i]), y: round1(chunk.ballY[i]), owner: owner?.label ?? null, ...(owner ? { ownerSide: owner.side } : {}) },
      ...(phase ? { phase: phase.phase, restart: phase.type } : {}),
      ...(ownTeam ? { ownFormation: ownTeam.formationId, ownInstructions: instructions } : {}),
      ...(nearest ? { nearestOpponentToScorer: { player: nearest.player, meters: round1(nearest.distance) } } : {}),
      players,
    }
  }
  const frames = [20, 15, 10, 6, 3, 1, 0.6, 0.1].flatMap(offset => {
    const frame = frameAt(goal.clock - offset)
    return frame ? [frame] : []
  })
  const actions = trace.header.fx
    .filter(item => item.t >= goal.clock - 20 && item.t <= goal.clock && ['pass', 'shot', 'save', 'tackle', 'block', 'foul'].includes(item.kind))
    .map(item => {
      const before = frameAt(item.t - 0.2)
      const after = frameAt(Math.min(goal.clock, item.t + 0.6))
      return { simulationSecondsBeforeGoal: round1(goal.clock - item.t),
        matchSecondsBeforeGoal: round1(displayClock(goal.clock, duration) - displayClock(item.t, duration)), type: item.kind, x: finite(item.x), y: finite(item.y),
        ...(before ? { ballBefore: before.ball } : {}), ...(after ? { ballAfter: after.ball } : {}) }
    })
  return { frames, actions }
}

/** 接收调用方已核验归属且已结束的战报；只输出供公开复盘的结构化事实。 */
export function buildAssistantMatchEvidence(record: MatchRecord, traceFile?: string, goalIndex?: number, source: 'published_job' | 'account_archive' = 'account_archive', publicSharerUsername?: string) {
  const duration = record.durationSeconds && record.durationSeconds > 0 ? record.durationSeconds : LOGIC_MATCH_SECONDS
  const own = ownSideOf(record)
  const trace = openVerifiedTrace(traceFile, record)
  const log = trace?.header.log ?? record.keyEvents ?? []
  const { refs, traceByPid, players, names } = playerRefs(record, trace?.header.roster ?? [])
  const recordedGoals = record.goalDetails?.length ? record.goalDetails : trace?.header.log.flatMap(entry => entry.type === 'goal' && entry.goal ? [entry.goal] : []) ?? []
  const goals = recordedGoals.filter(goal => side(goal.side) && Number.isFinite(goal.clock) && goal.origin)
    .map((goal, index) => {
      let observedSequence: ReturnType<typeof traceFrames> | undefined
      if (trace && (goalIndex === undefined || goalIndex === index)) {
        try { observedSequence = traceFrames(trace, goal, own, traceByPid, duration, refs.get(goal.playerId)?.label) } catch { /* 损坏的轨迹不能冒充完整证据 */ }
      }
      return { ...goalData(goal, log, refs, duration, index), ...(observedSequence ? { observedSequence } : {}) }
    })
  const events = log.filter(entry => Number.isFinite(entry.clock) && ['goal', 'save', 'block', 'miss', 'penalty', 'foul', 'injury', 'sub', 'tactic', 'setpiece'].includes(entry.type))
    .map(entry => ({ minute: atMinute(entry.clock, duration), simulationClock: finite(entry.clock), type: entry.type, side: side(entry.team),
      player: entry.playerId ? refs.get(entry.playerId)?.label : undefined, card: oneOf(entry.card, ['yellow', 'red'] as const),
      shotXg: finite(entry.probabilities?.goal), chance: oneOf(entry.shotChance?.type, CHANCES), distance: finite(entry.shotChance?.distance),
      pressure: finite(entry.shotChance?.pressure), blockers: finite(entry.shotChance?.blockers),
    }))
  const lineup = own ? record.lineup : undefined
  const formation = lineup && Object.hasOwn(FORMATIONS, lineup.formationId) ? lineup.formationId : undefined
  const instructions = lineup?.tacticalInstructions ? assistantInstructionLabels(lineup.tacticalInstructions) : undefined
  // 只公布本人球员，以及战报分享卡前 12 粒进球的进球者和助攻者；对手其余球员继续匿名。
  const publicLabels = new Set([
    ...players.filter(player => own && player.side === own).map(player => player.label),
    ...goals.slice(0, 12).flatMap(goal => [goal.scorer, goal.assist].filter((label): label is string => !!label)),
  ])
  const publicPlayers = Object.fromEntries(Object.entries(names).filter(([label]) => publicLabels.has(label)))
  const goalsWithTrace = goals.filter(goal => (goal.observedSequence?.frames.length ?? 0) > 0).length
  const facts = {
    source, ownSide: own, ownSideLabel: own ? SIDE_LABEL[own] : undefined,
    ...(publicSharerUsername && isChatUsername(publicSharerUsername) ? { publicSharerUsername } : {}),
    playedAt: finite(record.createdAt), result: own ? oneOf(record.result, ['win', 'draw', 'loss'] as const) : undefined, score: { home: finite(record.score.home), away: finite(record.score.away) },
    ...(Number.isInteger(goalIndex) && goalIndex! >= 0 && goalIndex! < goals.length ? { requestedGoalId: goals[goalIndex!].id } : {}),
    matchKind: record.isLeague ? 'league' : oneOf(record.mode, ['friendly', 'legend', 'cup', 'peak'] as const) ?? 'challenge', round: finite(record.round),
    stats: { home: safeTeamStats(record.stats?.home), away: safeTeamStats(record.stats?.away) },
    ownLineup: { formation, instructions },
    players, publicPlayers, goals, events,
    trace: trace && (goals.length === 0 || goalsWithTrace > 0) ? { available: true, goalsWithTrace, pitchMeters: { length: finite(trace.header.pitch.L), width: finite(trace.header.pitch.W) },
      coordinates: '轨迹坐标以中场为原点，x 为球场纵向，y 为横向；homeAttacks 表示主队进攻方向。射门 origin 采用另一套结算坐标，不可与轨迹坐标直接比较。',
      timeScale: 'simulationTime 和 simulationSecondsBeforeGoal 是引擎秒；matchSecondsBeforeGoal 已换算为界面显示的 90 分钟比赛时钟秒数。' }
      : { available: false },
    detailDeferred: record.detailDeferred === true,
  }
  return facts
}

/** 显式发战报时，用分享卡已经公开的账号名标出你方，不用模型猜。 */
export function namedMatchPerspective(match?: AssistantMatchEvidence): string | undefined {
  if (!match?.ownSideLabel || !match.publicSharerUsername) return undefined
  return `${match.ownSideLabel}：${match.publicSharerUsername}（你方）。`
}

/** 无模型时只复述记录中可直接验证的情况，不把经验猜测包装成进球原因。 */
export function fallbackMatchEvidence(matches: readonly AssistantMatchEvidence[]): string | undefined {
  const match = matches[0]
  if (!match) return undefined
  const opponent = match.ownSide === 'home' ? 'away' : match.ownSide === 'away' ? 'home' : undefined
  const conceded = opponent ? match.goals.filter(goal => goal.side === opponent) : []
  const requested = match.requestedGoalId ? match.goals.find(goal => goal.id === match.requestedGoalId) : undefined
  const perspective = namedMatchPerspective(match) ?? (match.ownSideLabel ? `你方是${match.ownSideLabel}。` : '')
  const pieces = [`${perspective}本场比分 ${match.score.home ?? '未知'}–${match.score.away ?? '未知'}（主队在前）。`]
  const goals = requested ? [requested] : conceded
  if (goals.length) {
    for (const goal of goals) {
      const scorer = goal.scorer ? match.publicPlayers[goal.scorer] : undefined
      pieces.push(`${goal.minute}${scorer ?? (goal.side === 'home' ? '主队球员' : '客队球员')}${goal.situation === 'penalty' ? '主罚点球' : goal.situation === 'free_kick' ? '主罚任意球' : '运动战射门'}得分${goal.distance !== undefined ? `，射门距离约 ${goal.distance} 米` : ''}${goal.shotXg !== undefined ? `，该次进球的 xG 为 ${goal.shotXg}` : ''}。`)
      const frames = goal.observedSequence?.frames ?? []
      const early = frames.find(frame => frame.simulationSecondsBeforeGoal >= 5 && frame.simulationSecondsBeforeGoal <= 7 && frame.nearestOpponentToScorer)
      const late = frames.find(frame => frame.simulationSecondsBeforeGoal >= 1 && frame.simulationSecondsBeforeGoal < 1.5 && frame.nearestOpponentToScorer)
      if (early?.nearestOpponentToScorer && late?.nearestOpponentToScorer) {
        const earlyPlayer = match.publicPlayers[early.nearestOpponentToScorer.player] ?? '最近防守球员'
        const latePlayer = match.publicPlayers[late.nearestOpponentToScorer.player] ?? '最近防守球员'
        pieces.push(`轨迹采样显示：按比赛时钟，进球前约 ${early.matchSecondsBeforeGoal} 秒，${earlyPlayer}距射手 ${early.nearestOpponentToScorer.meters} 米；前约 ${late.matchSecondsBeforeGoal} 秒，${latePlayer}距射手 ${late.nearestOpponentToScorer.meters} 米。`)
      } else if (!frames.length) pieces.push('这场未保存可用的进球前轨迹，不能据此还原进攻线路。')
    }
  } else {
    const concededEvents = opponent ? match.events.filter(event => event.type === 'goal' && event.side === opponent) : []
    if (concededEvents.length) pieces.push(`记录到对方在 ${concededEvents.map(event => event.minute).join('、')} 进球，但该战报未保存可用射门明细。`)
    const home = match.stats.home, away = match.stats.away
    if (home?.shots !== undefined && away?.shots !== undefined) pieces.push(`双方射门 ${home.shots}–${away.shots}，xG ${home.xg ?? '未知'}–${away.xg ?? '未知'}。`)
  }
  if (matches.length > 1) pieces.push(`另外取得 ${matches.length - 1} 场已结束战报；需要模型服务才能综合逐场分析。`)
  return pieces.join('')
}
