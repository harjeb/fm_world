import type { AITeam, Player, MatchContext } from '../types.ts'
import { FORMATION_LIST, FORMATIONS } from '../data/formations.ts'
import { splitSeed } from '../rng.ts'
import { autoFillLineup, BENCH_SIZE, validateLineup } from '../squad.ts'
import { MatchEngine } from '../match/engine.ts'
import { LOGIC_MATCH_SECONDS } from '../match/time.ts'
import { matchConditionLoss } from '../condition.ts'
import type { MatchState, MatchTeamState } from '../match/types.ts'
import { STANDARD_MATCH_ENVIRONMENT, matchEnvironmentPhysics, type MatchEnvironment } from '../match/environment.ts'
import { createMatchRecord, teamInputFromAI } from '../match/setup.ts'
import { PesEngine } from '../pes/engine.ts'
import { isStyleId, STYLES_REV3, legacyTacticsFromInstructions } from '../pes/tactics.ts'
import { isMatchPlanId } from '../pes/match-plan.ts'
import { effectiveMatchConditionFactor } from '../pes/tactical-plan.ts'
import { sanitizeSetPieceRoutines } from '../set-piece-routines.ts'
import { sanitizeSetPiecePlan } from '../pes/set-piece-plan.ts'
import { attrHardLimit } from '../scale.ts'
import {
  requireTour,
  unavailable,
  type BaseTour,
  type Expedition,
  type League,
  type FitnessMap,
  type TourAction,
  type TourMode,
  type Tours,
} from './model.ts'
import { buildSquad, chapter, expeditionOpponent, expeditionResult, playerCa, tourPlayer } from './expedition.ts'
import { leaguePairs, legendOpponent, PLAYER_SLOT, leagueHonours } from './league.ts'

export function tourEnvironment(run: League | Expedition): MatchEnvironment {
  const env = { ...STANDARD_MATCH_ENVIRONMENT, temperature: 18 }
  if ('round' in run) {
    if (run.round === 1) return { ...env, id: 'tour-rain', weather: 'rain', label: '雨战' }
    if (run.round === 3) return { ...env, id: 'tour-wind', windDir: 'E', windSpeed: 8, label: '横风' }
    if (run.round === 4) env.temperature = 30
    if (run.round === 7) env.temperature = 26
    if (run.round === 9) env.temperature = 20
  } else if (run.matches > 0) {
    if (run.volume === 2 && chapter(run) === 2)
      return { ...env, id: 'tour-gale', windDir: 'E', windSpeed: 8, label: '强横风' }
    if (run.volume === 1 && chapter(run) === 2) env.temperature = 32
    if (chapter(run) === 1)
      return { ...env, id: 'tour-snow', weather: 'snow', surface: 'snow', temperature: 0, label: '风雪客场' }
  }
  return env
}

export function nextPair(run: League): [number, number] {
  if (run.practice !== undefined) return [PLAYER_SLOT, run.practice]
  const pair = leaguePairs(run.round).find((pair) => pair.includes(PLAYER_SLOT))
  requireTour(pair, '该轮没有比赛')
  return pair
}

export function availablePlayers(team: AITeam, fitness: FitnessMap): Player[] {
  const roster = team.players.filter((p) => !unavailable(fitness[p.id]))
  for (const keeper of [true, false]) {
    const group = team.players.filter((p) => p.positions.GK > 0 === keeper)
    const mean = group.reduce((s, p) => s + playerCa(p), 0) / Math.max(1, group.length)
    const need = (keeper ? 1 : 10) - roster.filter((p) => p.positions.GK > 0 === keeper).length
    for (let i = 0; i < need; i++) {
      const p = tourPlayer(
        splitSeed(55, team.id + keeper + i),
        keeper ? 'GK' : 'CMF',
        80 + roster.length,
        Math.max(100, mean * 0.7),
      )
      p.name = '应急 · ' + p.name
      roster.push(p)
    }
  }
  return roster
}

export function arrangeTour(run: BaseTour, a?: TourAction) {
  const team = run.team,
    players = availablePlayers(team, run.fitness)
  const prev = team.lineup
  const formation = a?.formation ?? prev.formationId
  requireTour(
    FORMATION_LIST.some((f) => f.id === formation),
    '阵型无效',
  )
  const valid = new Set(players.map((p) => p.id))
  const current = prev.starters.map((s) => s.playerId)
  const useOld = formation === prev.formationId && current.every((id) => valid.has(id))
  const next = autoFillLineup(players, formation, prev.tactics)
  if (useOld && !a?.formation) {
    next.starters = structuredClone(prev.starters)
    next.bench = [...new Set([...prev.bench, ...next.bench, ...players.map((p) => p.id)])]
      .filter((id) => valid.has(id) && !current.includes(id))
      .slice(0, BENCH_SIZE)
  }
  if (a?.lineup !== undefined) {
    const ids = a.lineup
    requireTour(
      Array.isArray(ids) &&
        ids.length >= 11 &&
        ids.length <= 11 + BENCH_SIZE &&
        ids.every((id) => valid.has(id)) &&
        new Set(ids).size === ids.length,
      '出场名单重复或含有伤停球员',
    )
    next.starters = next.starters.map((s, i) => ({ ...s, playerId: ids[i] }))
    next.bench = ids.slice(11)
  }
  const style = a?.style ?? prev.tacticalStyle
  if (style) {
    requireTour(isStyleId(style))
    next.tacticalStyle = style
    next.tacticalInstructions = structuredClone(
      a?.style || !prev.tacticalInstructions ? STYLES_REV3[style].instructions : prev.tacticalInstructions,
    )
    next.tactics = legacyTacticsFromInstructions(next.tacticalInstructions)
  }
  const plan = a?.plan ?? prev.matchPlan ?? 'standard'
  requireTour(isMatchPlanId(plan))
  next.matchPlan = plan
  next.autoShout = true
  const onPitch = new Set(next.starters.map((s) => s.playerId))
  const keeper = next.starters.find(
    (s) => FORMATIONS[formation].slots.find((slot) => slot.id === s.slotId)?.position === 'GK',
  )
  requireTour(players.find((p) => p.id === keeper?.playerId)?.positions.GK, '门将位必须安排门将')
  requireTour(players.filter((p) => onPitch.has(p.id) && p.positions.GK > 0).length === 1, '请只安排一名首发门将')
  const custom = a && (a.corner !== undefined || a.freeKick !== undefined || a.penalty !== undefined)
  next.setPieceRoutines = sanitizeSetPieceRoutines(prev.setPieceRoutines, onPitch)
  if (custom) {
    requireTour(
      [a.corner, a.penalty, a.freeKick].every((id) => !id || onPitch.has(id)),
      '主罚人须在首发阵容',
    )
    next.setPiecePlan = sanitizeSetPiecePlan(
      {
        corners: { takerId: a.corner, delivery: 'auto' },
        freeKicks: { directTakerId: a.freeKick, deliveryTakerId: a.freeKick, preference: 'auto', crossTarget: 'auto' },
        penalties: { takerId: a.penalty, shootoutOrder: [] },
      },
      onPitch,
    )
  } else {
    next.setPiecePlan = sanitizeSetPiecePlan(prev.setPiecePlan, onPitch)
  }
  const check = validateLineup(players, next)
  requireTour(check.valid, check.errors.join('；'))
  team.lineup = next
  team.formationId = formation
  team.tactics = next.tactics
}

function prepareSide(team: AITeam, fitness: FitnessMap, player = false) {
  const players = availablePlayers(team, fitness)
  if (!player && (players.length !== team.players.length || Object.values(fitness).some(unavailable))) {
    const fresh = autoFillLineup(players, team.lineup.formationId, team.tactics)
    team.lineup = { ...team.lineup, starters: fresh.starters, bench: fresh.bench }
  }
  return teamInputFromAI({ ...team, players }, undefined, {
    rotate: !player,
    repairLineup: !player,
    aiCoach: true,
    preserveLineupTactics: player || !!team.lineup.tacticalStyle || !!team.lineup.matchPlan,
    tacticsStage: 1,
  })
}

function opponent(league: League, slot: number) {
  const team = legendOpponent(slot)
  const fitness = (league.opponents[slot] ??= {})
  for (const p of team.players) p.condition = fitness[p.id]?.condition ?? 100
  return prepareSide(team, fitness)
}

function manualTeam(run: Expedition) {
  const team = structuredClone(run.team)
  for (const p of team.players) {
    const bench = team.lineup.bench.includes(p.id)
    const buff = (k: keyof Player['attrs'], pct: number) => {
      p.attrs[k] = Math.min(attrHardLimit(k, p.positions.GK > 0), p.attrs[k] * (1 + pct / 100))
    }
    for (const id of run.equipped) {
      if (id === 0 && p.positions.W >= 80) buff('passing', 4)
      if (id === 1 && p.positions.ST >= 80) buff('acceleration', 5)
      if (id === 2 && p.positions.ST >= 80) buff('heading', 6)
      if (id === 3 && p.positions.CB >= 80) buff('tackling', 5)
      if (id === 5 && p.positions.GK) buff('reflexes', 4)
      if (id === 8 && bench && p.positions.ST >= 80) buff('offBall', 5)
    }
  }
  return team
}

function settleFitness(map: FitnessMap, side: MatchTeamState, state: MatchState, exp?: Expedition) {
  let penalty = 0
  const factor = effectiveMatchConditionFactor(side) * matchEnvironmentPhysics(state.environment).conditionLossScale
  const initial = new Map(Object.entries(map).map(([id, f]) => [id, f.condition]))
  for (const f of Object.values(map)) {
    f.injured = Math.max(0, f.injured - 1)
    f.missed = Math.max(0, f.missed - 1)
    f.condition = Math.min(100, f.condition + 55)
  }
  for (const p of [...side.players, ...side.bench]) {
    const id = p.sourceId,
      stats = p.stats
    const prev = map[id] ?? { yellows: 0, missed: 0, injured: 0, condition: 100 }
    const started = exp?.team.lineup.starters.some((s) => s.playerId === id)
    const sub = !started && stats.minutes >= 10 && (stats.onMinute ?? 0) >= 60
    const extra = exp
      ? Math.min(
          10,
          (sub && exp.equipped.includes(4) ? 10 : 0) +
            (started && !p.positions.GK && exp.equipped.includes(6) ? 5 : 0) +
            (exp.equipped.includes(7) && exp.rotated ? 8 : 0),
        )
      : 0
    const before = initial.get(id) ?? 100
    const condition = Math.min(100, Math.max(1, before - matchConditionLoss(stats.minutes, factor)) + 55 + extra)
    const yellow = stats.yellowCards ?? p.yellowCards ?? 0,
      red = !!stats.redCards || p.sentOff
    const double = red && yellow >= 2
    const yellowCount = exp ? 0 : prev.yellows + (double ? 0 : yellow)
    penalty += double ? 3 : yellow + (red ? 4 : 0)
    const severe = state.log.some((e) => e.injury?.personId === p.personId && e.injury && e.injury.recoveryDays > 3)
    map[id] = {
      condition,
      missed: red || yellowCount >= 2 ? 1 : 0,
      yellows: yellowCount % 2,
      injured: p.injured ? (severe && !exp ? 2 : 1) : 0,
    }
    if (exp && exp.team.players.some((row) => row.id === id)) {
      exp.goals[id] = (exp.goals[id] ?? 0) + stats.goals
      exp.assists ??= {}
      exp.assists[id] = (exp.assists[id] ?? 0) + (stats.assists ?? 0)
    }
  }
  return penalty
}

function settleRound(run: League, own?: MatchState) {
  const r = run.round
  const bySlot = (slot: number) => (slot === PLAYER_SLOT ? run.fitness : (run.opponents[slot] ??= {}))
  for (const [home, away] of leaguePairs(r)) {
    const player = home === PLAYER_SLOT || away === PLAYER_SLOT
    const state = player
      ? own
      : new MatchEngine({
          seed: splitSeed(run.seed, `round:${r}:${home}`),
          home: opponent(run, home),
          away: opponent(run, away),
          environment: tourEnvironment(run),
          offside: true,
          knockout: false,
          recordPlayback: false,
          rulesVersion: 2,
          durationSeconds: LOGIC_MATCH_SECONDS,
          keeperOnTargetXg: true,
          homeAtmosphereScale: 0.5,
          rebalanceV2: true,
          normalShotGoalBase: 0.28,
        }).simulate()
    requireTour(state?.finished, '本轮比赛尚未完成')
    const discipline: [number, number] = [
      settleFitness(bySlot(home), state.teams[0], state),
      settleFitness(bySlot(away), state.teams[1], state),
    ]
    run.results.push({ round: r, home, away, hg: state.score.home, ag: state.score.away, discipline })
  }
  for (const f of Object.values(bySlot(r))) f.condition = Math.min(100, f.condition + 75)
  run.round++
  if (run.round === 11) {
    run.stage = 'ended'
    const award = leagueHonours(run)!
    run.reason = `赛季完赛 · 第 ${award.rank} 名 · ${award.points} 分`
  } else if (run.round === PLAYER_SLOT) settleRound(run)
}

function start(run: League | Expedition) {
  const expedition = 'matches' in run
  const seed = splitSeed(run.seed, 'match:' + (expedition ? run.matches : run.round))
  const home = expedition ? chapter(run) !== 1 : nextPair(run)[0] === PLAYER_SLOT
  const side = home ? 'home' : 'away'
  const rival = expedition ? expeditionOpponent(run) : undefined
  const ai = expedition
    ? prepareSide(buildSquad(splitSeed(seed, 'ai'), 'dynasty-ai', rival!.name, rival!.target, rival!.style), {})
    : opponent(run, nextPair(run)[home ? 1 : 0])
  const starters = run.team.lineup.starters.map((s) => s.playerId)
  if (expedition) {
    run.rotated = !!run.previous && starters.filter((id) => !run.previous!.includes(id)).length >= 4
    run.previous = starters
  }
  for (const p of run.team.players) {
    const f = run.fitness[p.id]
    if (f) f.condition = p.condition ?? 100
  }
  const team = prepareSide(expedition ? manualTeam(run) : run.team, run.fitness, true)
  const engine = new PesEngine({
    seed,
    home: home ? team : ai,
    away: home ? ai : team,
    knockout: rival?.boss ?? false,
    durationSeconds: LOGIC_MATCH_SECONDS,
    offside: true,
    environment: tourEnvironment(run),
  })
  return { engine, side } as const
}

export function play(tours: Tours, mode: TourMode, run: League | Expedition, a: TourAction) {
  requireTour(run.stage === 'ready' && (!tours.live || tours.live.mode === mode), '请先完成当前比赛或路线选择')
  const live = tours.live
  const { engine, side } = live ? { engine: PesEngine.restore(live.state), side: live.side } : start(run)
  if (!live) tours.replay = { state: engine.serialize(), id: '' }
  if (a.mentality || a.out || a.sub) {
    requireTour(live)
    if (a.mentality) {
      requireTour(['attack', 'balanced', 'defend'].includes(a.mentality))
      const result = engine.setTactics(a.mentality, side)
      requireTour(result.ok, result.error)
    }
    if (a.out || a.sub) {
      requireTour(typeof a.out === 'string' && typeof a.sub === 'string', '请选择换下和换上的球员')
      const result = engine.substitute(a.out, a.sub, side)
      requireTour(result.ok, result.error)
    }
    delete tours.replay
  }
  const segment = (live?.segment ?? 0) + 1
  if (a.segment && segment < 3) {
    engine.advanceTo((LOGIC_MATCH_SECONDS * segment) / 3)
    if (!engine.state.finished) {
      tours.live = { mode, state: engine.serialize(), side, lineup: run.team.lineup, segment }
      return
    }
  }
  const state = engine.simulate()
  requireTour(state.finished, '比赛尚未完成')
  const idx = side === 'home' ? 1 : 0
  const other = state.teams[idx]
  const ctx: MatchContext = {
    isLeague: false,
    opponentId: other.id,
    opponentName: other.name,
    homeAway: side,
    seed: state.seed,
    recordKey: `tour-${run.season}-${mode}-${run.seed}-${run.history.length}`,
  }
  const record = createMatchRecord({ lineup: run.team.lineup, season: { index: run.season } }, state, ctx)
  record.cupId = 'tour-' + mode
  record.environment = state.environment
  const title =
    'matches' in run
      ? `第 ${run.matches + 1} 场 · ${expeditionOpponent(run).boss ? '章主' : expeditionOpponent(run).elite ? '精英' : '普通'}`
      : run.practice !== undefined
        ? '超联演练'
        : `超联 · 第 ${run.round + 1} 轮`
  const { id, result, score, shootout, homeName, awayName, environment } = record
  run.history.push({ id, result, score, shootout, homeName, awayName, title, environment, home: idx === 1 })
  if (tours.replay) tours.replay.id = id
  delete tours.live
  delete record.commentary
  tours.records = [record, ...tours.records].slice(0, 10)
  if ('matches' in run) {
    settleFitness(run.fitness, state.teams[1 - idx], state, run)
    refreshConditions(run)
    expeditionResult(run, result)
    if (mode === 'expedition') tours.scores[run.volume] = run.cleared
  } else if (run.practice !== undefined) {
    run.stage = 'ended'
    run.reason = '演练结束 · 不计成绩'
  } else {
    settleRound(run, state)
    refreshConditions(run)
  }
  if ((run as League | Expedition).stage !== 'ended') arrangeTour(run)
}

function refreshConditions(run: BaseTour) {
  for (const p of run.team.players) p.condition = run.fitness[p.id]?.condition ?? 100
}
