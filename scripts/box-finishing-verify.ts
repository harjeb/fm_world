/**
 * 禁区终结决策重构：配对验证与诊断基准脚本。
 *
 * 遵守 AGENTS.md 并发预算：使用 taskset -c 0-3 与至多 4 worker。
 * 用法示例：
 *   taskset -c 0-3 npx tsx scripts/box-finishing-verify.ts --pairs 120 --workers 4 --baseline-only --out analysis/box-baseline.json
 *   taskset -c 0-3 npx tsx scripts/box-finishing-verify.ts --pairs 520 --workers 4 --out /tmp/box-paired.json
 *   taskset -c 0-3 npx tsx scripts/box-finishing-verify.ts --compare-box --sweep-only --pairs 50 --out /tmp/box-forwards.json
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { FORMATIONS } from '../src/game/data/formations.ts'
import { createMatchRecord, playersAtPerformance, teamInputFromAI } from '../src/game/match/setup.ts'
import { LOGIC_MATCH_SECONDS } from '../src/game/match/time.ts'
import type { MatchEnvironment } from '../src/game/match/environment.ts'
import type { MatchTeamInput } from '../src/game/match/types.ts'
import { baselineTeams } from '../src/game/pes/baseline.ts'
import { PesGame } from '../src/game/pes/game.ts'
import type { BoxDecisionObservation } from '../src/game/pes/sim.ts'
import { GAME_RULES, type TeamIndex } from '../src/game/pes/spec.ts'
import { cloneInstructions, NEUTRAL_INSTRUCTIONS, STYLE_LIST } from '../src/game/pes/tactics.ts'
import {
  HIDDEN_ATTR_MAX,
  HIDDEN_ATTR_SCALE,
  MAIN_ATTR_SCALE,
  MATCH_HIDDEN_ATTR_MULTIPLIER,
  MATCH_HIDDEN_ATTR_RESTORE_POINT,
  attrHardLimit,
  isMainAttr,
  matchAttrRating,
} from '../src/game/scale.ts'
import { ALL_ATTRIBUTES, GK_ATTRIBUTES, type AttrKey, type ElevenFormationId } from '../src/game/types.ts'
import type { LockedTeam, MatchJob } from '../server/match-job.ts'

const self = fileURLToPath(import.meta.url)
const repoRoot = path.resolve(path.dirname(self), '..')
const snapshotFile = path.join(repoRoot, '.analysis/fm-balance-snapshot-20261207/recent-matches/league-and-cup-jobs.jsonl')

function argValue(name: string): string | undefined {
  const idx = process.argv.indexOf(`--${name}`)
  return idx >= 0 ? process.argv[idx + 1] : undefined
}
function intOption(name: string, fallback: number): number {
  const raw = argValue(name)
  if (!raw) return fallback
  const val = Number(raw)
  if (!Number.isFinite(val) || val <= 0) throw new Error(`--${name} 需要正整数`)
  return Math.floor(val)
}

function storageForMatchRating(key: AttrKey, targetMatchRating: number, gk: boolean): number {
  if (!gk && (GK_ATTRIBUTES as readonly string[]).includes(key)) return 0
  let raw: number
  if (isMainAttr(key, gk)) {
    raw = targetMatchRating * MAIN_ATTR_SCALE
  } else {
    const oldMaxRating = HIDDEN_ATTR_MAX * HIDDEN_ATTR_SCALE
    const ratingAt20 = oldMaxRating * MATCH_HIDDEN_ATTR_MULTIPLIER
    if (targetMatchRating <= ratingAt20) {
      raw = targetMatchRating / (HIDDEN_ATTR_SCALE * MATCH_HIDDEN_ATTR_MULTIPLIER)
    } else {
      const overflowSlope = (oldMaxRating - ratingAt20) / (MATCH_HIDDEN_ATTR_RESTORE_POINT - HIDDEN_ATTR_MAX)
      raw = HIDDEN_ATTR_MAX + (targetMatchRating - ratingAt20) / overflowSlope
    }
  }
  const hard = attrHardLimit(key, gk)
  const clamped = Math.max(0, Math.min(hard, raw))
  if (Math.abs(matchAttrRating(key, clamped, gk) - targetMatchRating) > 1e-6) {
    throw new Error(`逆换算校验失败: ${key}=${targetMatchRating}`)
  }
  return clamped
}

function buildUniformTeam(id: string, name: string, rating: number, formationId: ElevenFormationId = '4-3-3'): MatchTeamInput {
  const { home } = baselineTeams(1)
  const team = structuredClone(home)
  const form = FORMATIONS[formationId]
  team.id = id
  team.name = name
  team.formationId = formationId
  team.tactics = { ...form.defaultTactics }
  team.bench = []
  delete team.stadiumStage
  delete team.weatherStage
  delete team.weatherHomeAdvantage
  team.starters = team.starters.map((s, idx) => {
    const slot = form.slots[idx]
    const p = s.player
    const isGk = slot.position === 'GK'
    p.skills = []
    p.skillTiers = {}
    delete (p as { traitId?: unknown }).traitId
    delete p.routeId
    delete p.styleImprint
    p.condition = 100
    p.age = 25
    p.positions = {
      GK: isGk ? 100 : 0,
      CB: slot.position === 'CB' ? 100 : 0,
      CM: slot.position === 'CM' ? 100 : 0,
      W: slot.position === 'W' ? 100 : 0,
      ST: slot.position === 'ST' ? 100 : 0,
    }
    delete p.detailedPositions
    for (const k of ALL_ATTRIBUTES) p.attrs[k] = storageForMatchRating(k, rating, isGk)
    return { player: p, role: slot.defaultRole, slotId: slot.id }
  })
  return team
}

function lockedToTeamInput(locked: LockedTeam, job: MatchJob): MatchTeamInput {
  const factor = locked.performance ?? 1
  const squad = factor < 1 ? { ...locked.team, players: playersAtPerformance(locked.team.players, factor) } : locked.team
  const injured = new Set(Object.entries(locked.injuries || {}).filter(([, until]) => until > job.kickoffAt).map(([id]) => id))
  const team = teamInputFromAI(squad, new Set(locked.suspended || []), {
    rotate: !locked.lineupLocked && !!(locked.ai || locked.aiTakeover),
    tacticsStage: locked.tacticsStage,
    injured,
    aiCoach: !!(locked.ai || locked.aiTakeover),
    ...(locked.aiCeilingChase ? { aiCeilingChase: { ...locked.aiCeilingChase } } : {}),
    preserveLineupTactics: !!locked.aiTakeover || !!job.classicFixtureId,
    repairLineup: false,
    legendCoaches: job.legendCoachVersion === 1,
    ...(locked.coachBond?.length ? { coachBondIds: [...locked.coachBond] } : {}),
    ...(locked.satisfactionEffects ? { satisfactionEffects: locked.satisfactionEffects } : {}),
    ...(locked.setPieceRoutines ? { setPieceRoutines: locked.setPieceRoutines } : {}),
  })
  if (locked.chemistry) team.chemistry = { ...locked.chemistry }
  if (locked.autoSubs) team.autoSubs = structuredClone(locked.autoSubs)
  if (typeof locked.stadiumStage === 'number' && locked.stadiumStage > 0) team.stadiumStage = locked.stadiumStage
  if (typeof locked.weatherStage === 'number' && locked.weatherStage > 0) team.weatherStage = locked.weatherStage
  return team
}

type GroupKind =
  | 'mirror65'
  | 'mirror85'
  | 'strongVsWeak'
  | 'weakVsStrong'
  | 'tacticsPressVsLowShort'
  | 'formations'
  | 'shootPrefSweep'
  | 'realSnapshot'

type TaskSpec = {
  pairIndex: number
  variant: 'before' | 'after'
  compareBox?: boolean
  seed: number
  group: GroupKind
  shootPrefLevel?: -2 | -1 | 0 | 1 | 2
  formationPair?: [ElevenFormationId, ElevenFormationId]
  realJobIndex?: number
  swapRealSides?: boolean
}

type TeamBoxMetrics = {
  goals: number
  shots: number
  shotsOnTarget: number
  xg: number
  saves: number
  blockedShots: number
  openPlayShots: number
  shots6: number
  shots12: number
  shots165: number
  shots22: number
  shotsFar22: number
  boxEntries: number
  boxPossessions: number
  boxPossShots: number
  boxPossPasses: number
  boxPossBackpasses: number
  boxPossLeftBox: number
  boxPossClearLaneBackpasses: number
  boxPossPingPong: number
  boxCarryLosses: number
  boxMultiCarryLosses: number
  boxDecisionTicks: number
  boxTickShots: number
  boxTickPasses: number
  boxTickBackpasses: number
  boxTickLeftBox: number
  boxTickClearLaneBackpasses: number
  boxTickCarries: number
  breakawaySpells: number
  breakawayShots: number
  openGoalSpells: number
  openGoalShots: number
}

type ForwardMetrics = {
  boxPossessions: number
  boxShots: number
  boxPasses: number
  possessions11to16: number
  shots11to16: number
  openPlayShots: number
  openPlayXg: number
}

const emptyForward = (): ForwardMetrics => ({
  boxPossessions: 0, boxShots: 0, boxPasses: 0, possessions11to16: 0, shots11to16: 0, openPlayShots: 0, openPlayXg: 0,
})

type MatchRow = {
  pairIndex: number
  variant: 'before' | 'after'
  group: GroupKind
  seed: number
  shootPrefLevel?: number
  score: [number, number]
  teams: [TeamBoxMetrics, TeamBoxMetrics]
  forwards: [Record<string, ForwardMetrics>, Record<string, ForwardMetrics>]
}

const emptyTeamMetrics = (): TeamBoxMetrics => ({
  goals: 0,
  shots: 0,
  shotsOnTarget: 0,
  xg: 0,
  saves: 0,
  blockedShots: 0,
  openPlayShots: 0,
  shots6: 0,
  shots12: 0,
  shots165: 0,
  shots22: 0,
  shotsFar22: 0,
  boxEntries: 0,
  boxPossessions: 0,
  boxPossShots: 0,
  boxPossPasses: 0,
  boxPossBackpasses: 0,
  boxPossLeftBox: 0,
  boxPossClearLaneBackpasses: 0,
  boxPossPingPong: 0,
  boxCarryLosses: 0,
  boxMultiCarryLosses: 0,
  boxDecisionTicks: 0,
  boxTickShots: 0,
  boxTickPasses: 0,
  boxTickBackpasses: 0,
  boxTickLeftBox: 0,
  boxTickClearLaneBackpasses: 0,
  boxTickCarries: 0,
  breakawaySpells: 0,
  breakawayShots: 0,
  openGoalSpells: 0,
  openGoalShots: 0,
})

let cachedJobs: { input: MatchJob }[] | null = null
function getRealJobs() {
  if (!cachedJobs) cachedJobs = fs.readFileSync(snapshotFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l))
  return cachedJobs
}

function makeTaskTeams(task: TaskSpec): { home: MatchTeamInput; away: MatchTeamInput; env?: MatchEnvironment } {
  if (task.group === 'mirror65') {
    return { home: buildUniformTeam('H65', 'H65', 65, '4-3-3'), away: buildUniformTeam('A65', 'A65', 65, '4-3-3') }
  }
  if (task.group === 'mirror85') {
    return { home: buildUniformTeam('H85', 'H85', 85, '4-2-3-1'), away: buildUniformTeam('A85', 'A85', 85, '4-2-3-1') }
  }
  if (task.group === 'strongVsWeak') {
    return { home: buildUniformTeam('S86', 'Strong86', 86, '4-3-3'), away: buildUniformTeam('W60', 'Weak60', 60, '4-2-3-1') }
  }
  if (task.group === 'weakVsStrong') {
    return { home: buildUniformTeam('W60', 'Weak60', 60, '5-3-2'), away: buildUniformTeam('S86', 'Strong86', 86, '4-3-3') }
  }
  if (task.group === 'tacticsPressVsLowShort') {
    const highPressStyle = STYLE_LIST.find((s) => s.id === 'highPress')!.instructions
    const controlStyle = STYLE_LIST.find((s) => s.id === 'control')!.instructions
    const directStyle = STYLE_LIST.find((s) => s.id === 'directCounter')!.instructions
    const lowBlockStyle = STYLE_LIST.find((s) => s.id === 'catenaccio')!.instructions
    const counterVsCtrl = task.pairIndex % 2 === 1
    const home = buildUniformTeam('HP', counterVsCtrl ? 'DirectCounter' : 'HighPress', 76, '4-3-3')
    const away = buildUniformTeam('LS', counterVsCtrl ? 'ShortControl' : 'LowBlock', 76, '4-2-3-1')
    if (counterVsCtrl) {
      home.tactics = { ...home.tactics, passing: 'direct', line: 'mid', press: 'mid' }
      home.instructions = cloneInstructions(directStyle)
      away.tactics = { ...away.tactics, passing: 'short', line: 'high', press: 'high' }
      away.instructions = cloneInstructions(controlStyle)
    } else {
      home.tactics = { ...home.tactics, passing: 'direct', line: 'high', press: 'high' }
      home.instructions = cloneInstructions(highPressStyle)
      away.tactics = { ...away.tactics, passing: 'short', line: 'low', press: 'low' }
      away.instructions = {
        ...cloneInstructions(lowBlockStyle),
        possession: { ...cloneInstructions(NEUTRAL_INSTRUCTIONS).possession, passing: 'short' },
      }
    }
    return { home, away }
  }
  if (task.group === 'formations') {
    const [fH, fA] = task.formationPair ?? ['3-5-2', '5-3-2']
    return {
      home: buildUniformTeam('FH', fH, 76, fH),
      away: buildUniformTeam('FA', fA, 76, fA),
    }
  }
  if (task.group === 'shootPrefSweep') {
    const pref = task.shootPrefLevel ?? 0
    const home = buildUniformTeam('SP', `Pref${pref}`, 78, '3-5-2')
    const away = buildUniformTeam('OPP', 'Opp78', 78, '4-2-3-1')
    home.slotPreferences = {}
    for (const s of home.starters) {
      if (s.slotId === 'stl' || s.slotId === 'str') {
        home.slotPreferences[s.slotId] = { shoot: pref }
      }
    }
    return { home, away }
  }
  const job = getRealJobs()[task.realJobIndex!].input
  const h = lockedToTeamInput(job.home, job)
  const a = lockedToTeamInput(job.away, job)
  const home = task.swapRealSides ? a : h
  const away = task.swapRealSides ? h : a
  return { home, away, env: job.environment }
}

function runOne(task: TaskSpec): MatchRow {
  const { home, away, env } = makeTaskTeams(task)
  const rules = { ...GAME_RULES, boxFinishing: !!task.compareBox || task.variant === 'after', boxFinishingV2: task.variant === 'after' }
  const game = new PesGame({
    seed: task.seed,
    home,
    away,
    knockout: false,
    durationSeconds: LOGIC_MATCH_SECONDS,
    offside: true,
    noInjuries: true,
    ...(env ? { environment: env } : {}),
    rules,
  })
  const m = game.match
  const P = m.spec
  const stats: [TeamBoxMetrics, TeamBoxMetrics] = [emptyTeamMetrics(), emptyTeamMetrics()]
  const forwards: MatchRow['forwards'] = [{}, {}]
  const forwardFor = (ti: TeamIndex, pid: number) => {
    if (m.players[pid]?.role !== 'ST') return
    const slot = game.settlement.gamePlayer(pid).slotId
    return forwards[ti][slot] ??= emptyForward()
  }

  const inOppBox = (ti: TeamIndex, x: number, y: number): boolean => {
    const dir = m.teams[ti].dir
    return Math.abs(x) > P.HL - P.PEN_D && Math.abs(y) < P.PEN_W / 2 && (x > 0) === (dir > 0)
  }

  let activeBoxEntryTeam: TeamIndex | null = null
  let prevAttTeam: TeamIndex | null = null
  type PossTrack = {
    ti: TeamIndex
    pid: number
    hadCarry: number
    endedByAction: boolean
    sawPass: boolean
    sawBackpass: boolean
    sawLeftBox: boolean
    sawClearLaneBackpass: boolean
    sawPingPong: boolean
    sawShot: boolean
    saw11to16: boolean
  }
  let activePoss: PossTrack | null = null
  type AttackSpellTrack = { ti: TeamIndex; isBreakaway: boolean; isOpenGoal: boolean; endedInShot: boolean }
  let activeSpell: AttackSpellTrack | null = null
  const frameDecisions: BoxDecisionObservation[] = []

  const closeSpell = () => {
    if (!activeSpell) return
    if (activeSpell.isBreakaway) {
      stats[activeSpell.ti].breakawaySpells++
      if (activeSpell.endedInShot) stats[activeSpell.ti].breakawayShots++
    }
    if (activeSpell.isOpenGoal) {
      stats[activeSpell.ti].openGoalSpells++
      if (activeSpell.endedInShot) stats[activeSpell.ti].openGoalShots++
    }
    activeSpell = null
  }

  const closePoss = (reason: 'left' | 'lost' | 'action' | 'whistle') => {
    if (!activePoss) return
    if (reason === 'lost' && !activePoss.endedByAction && activePoss.hadCarry >= 1) {
      stats[activePoss.ti].boxCarryLosses++
      if (activePoss.hadCarry >= 2) stats[activePoss.ti].boxMultiCarryLosses++
    }
    activePoss = null
  }

  m.boxObserver = (obs) => { frameDecisions.push(obs) }

  let evIdx = 0
  while (!m.finished) {
    frameDecisions.length = 0
    game.step()

    // Process decisions recorded in this step
    for (const obs of frameDecisions) {
      // Attack spell tracking (within 24m of opp goal)
      if (!activeSpell || activeSpell.ti !== obs.ti) {
        closeSpell()
        activeSpell = { ti: obs.ti, isBreakaway: false, isOpenGoal: false, endedInShot: false }
      }
      if (obs.isBreakaway) activeSpell.isBreakaway = true
      if (obs.isOpenGoal) activeSpell.isOpenGoal = true

      if (!obs.inOppBox) {
        closePoss('left')
        continue
      }

      // Decision is inside opp box
      const forward = forwardFor(obs.ti, obs.pid)
      if (!activePoss || activePoss.ti !== obs.ti || activePoss.pid !== obs.pid) {
        closePoss(activePoss && activePoss.ti !== obs.ti ? 'lost' : 'action')
        stats[obs.ti].boxPossessions++
        if (forward) forward.boxPossessions++
        activePoss = {
          ti: obs.ti,
          pid: obs.pid,
          hadCarry: 0,
          endedByAction: false,
          sawPass: false,
          sawBackpass: false,
          sawLeftBox: false,
          sawClearLaneBackpass: false,
          sawPingPong: false,
          sawShot: false,
          saw11to16: false,
        }
      }

      const tm = stats[obs.ti]
      if (forward && obs.dGoal >= 11 * P.K && obs.dGoal <= 16 * P.K) {
        if (!activePoss.saw11to16) forward.possessions11to16++
        activePoss.saw11to16 = true
        if (obs.action === 'shoot' && !activePoss.sawShot) forward.shots11to16++
      }
      tm.boxDecisionTicks++
      if (obs.action === 'carry') {
        tm.boxTickCarries++
        activePoss.hadCarry++
      } else if (obs.action === 'shoot') {
        tm.boxTickShots++
        if (!activePoss.sawShot) {
          activePoss.sawShot = true
          tm.boxPossShots++
          if (forward) forward.boxShots++
        }
        activePoss.endedByAction = true
      } else if (obs.action === 'pass') {
        tm.boxTickPasses++
        if (!activePoss.sawPass) {
          activePoss.sawPass = true
          tm.boxPossPasses++
          if (forward) forward.boxPasses++
        }
        if (obs.isBackpass) {
          tm.boxTickBackpasses++
          if (!activePoss.sawBackpass) { activePoss.sawBackpass = true; tm.boxPossBackpasses++ }
        }
        if (obs.passLeftBox) {
          tm.boxTickLeftBox++
          if (!activePoss.sawLeftBox) { activePoss.sawLeftBox = true; tm.boxPossLeftBox++ }
        }
        if (obs.hasNeutralLane && (obs.isBackpass || obs.passLeftBox)) {
          tm.boxTickClearLaneBackpasses++
          if (!activePoss.sawClearLaneBackpass) { activePoss.sawClearLaneBackpass = true; tm.boxPossClearLaneBackpasses++ }
        }
        if (obs.isPingPong && !activePoss.sawPingPong) {
          activePoss.sawPingPong = true
          tm.boxPossPingPong++
        }
        activePoss.endedByAction = true
      } else if (obs.action === 'cross' || obs.action === 'clear') {
        activePoss.endedByAction = true
      }
    }

    // Process events emitted during this step
    for (; evIdx < m.events.length; evIdx++) {
      const e = m.events[evIdx]
      if (e.type === 'shot' && (e.ti === 0 || e.ti === 1)) {
        const tm = stats[e.ti]
        const shooter = m.players[e.actors[0]]
        const oppGoal = { x: m.teams[e.ti].dir * P.HL, y: 0 }
        const dGoal = shooter ? Math.hypot(shooter.pos.x - oppGoal.x, shooter.pos.y - oppGoal.y) : 20
        const xg = e.xg ?? 0
        const res = String(e.meta?.result ?? '')
        const isSetPiece = !!e.meta?.penalty || !!e.meta?.freeKick
        if (!isSetPiece) {
          tm.openPlayShots++
          const forward = forwardFor(e.ti, e.actors[0])
          if (forward) {
            forward.openPlayShots++
            forward.openPlayXg += xg
          }
          if (dGoal <= 6 * P.K) tm.shots6++
          if (dGoal <= 12 * P.K) tm.shots12++
          if (dGoal <= 16.5 * P.K) tm.shots165++
          else if (dGoal <= 22 * P.K) tm.shots22++
          else tm.shotsFar22++
        }
        if (res === 'block') tm.blockedShots++
        if (activePoss && activePoss.pid === shooter?.pid) activePoss.endedByAction = true
        if (activeSpell && activeSpell.ti === e.ti) {
          activeSpell.endedInShot = true
          closeSpell()
        }
      } else if ((e.type === 'tackle' || e.type === 'duel') && e.actors.length >= 2) {
        if (e.type === 'tackle' || e.meta?.outcome === 'loose') {
          if (activePoss && activePoss.pid === e.actors[1]) closePoss('lost')
        }
      } else if (e.type === 'foul' || e.type === 'offside' || e.type === 'goal' || e.type === 'save') {
        if (e.type === 'save' && !e.meta?.claim && (e.ti === 0 || e.ti === 1)) stats[e.ti].saves++
        if (e.type === 'save' && e.meta?.claim && activePoss) closePoss('lost')
        else closePoss('whistle')
        closeSpell()
        activeBoxEntryTeam = null
      }
    }

    // Track continuous box entries & clean ball-loss transitions
    const owner = m.ball.owner >= 0 && !m.ball.frozen ? m.players[m.ball.owner] : null
    if (owner) prevAttTeam = owner.ti
    if (m.phase !== 'play' || m.ball.frozen) {
      const lostOut = activePoss && !activePoss.endedByAction && activePoss.hadCarry >= 1
        && (Math.abs(m.ball.x) > P.HL - 0.5 || Math.abs(m.ball.y) > P.HW - 0.5)
      closePoss(lostOut ? 'lost' : 'whistle')
      closeSpell()
      activeBoxEntryTeam = null
    } else if (owner) {
      const ownerInBox = owner.slot !== 0 && inOppBox(owner.ti, owner.pos.x, owner.pos.y)
      if (ownerInBox) {
        if (activeBoxEntryTeam !== owner.ti) {
          activeBoxEntryTeam = owner.ti
          stats[owner.ti].boxEntries++
        }
      } else if (activeBoxEntryTeam !== null && owner.ti !== activeBoxEntryTeam) {
        activeBoxEntryTeam = null
      } else if (activeBoxEntryTeam === owner.ti && !ownerInBox) {
        activeBoxEntryTeam = null
      }
      if (activePoss && (owner.pid !== activePoss.pid || !ownerInBox)) {
        closePoss(owner.ti !== activePoss.ti ? 'lost' : 'left')
      }
      if (activeSpell && owner.ti !== activeSpell.ti) {
        closeSpell()
      }
    } else {
      if (activePoss && !activePoss.endedByAction && m.ball.meta?.type === 'loose' && m.ball.meta.from >= 0 && m.players[m.ball.meta.from]?.ti !== activePoss.ti) {
        closePoss('lost')
      }
      if (activeBoxEntryTeam !== null && !inOppBox(activeBoxEntryTeam, m.ball.x, m.ball.y)) {
        const mt = m.ball.meta
        if (!mt || (mt.type !== 'pass' && mt.type !== 'cross')) activeBoxEntryTeam = null
      }
      if (prevAttTeam !== null && m.ball.meta?.type === 'clear' && activeSpell) closeSpell()
    }
  }
  closePoss('whistle')
  closeSpell()

  const st = game.state
  const rec = createMatchRecord(
    {
      season: { index: 5 },
      lineup: {
        formationId: home.formationId,
        tactics: home.tactics,
        starters: home.starters.map((s) => ({ playerId: s.player.id, role: s.role, slotId: s.slotId })),
        bench: home.bench.map((p) => p.id),
      },
    },
    st,
    { isLeague: true, homeAway: 'home', opponentId: away.id, opponentName: away.name, seed: task.seed },
  )

  for (const [idx, side] of [[0, 'home'], [1, 'away']] as const) {
    stats[idx].goals = rec.score[side]
    stats[idx].shots = rec.stats[side].shots
    stats[idx].shotsOnTarget = rec.stats[side].shotsOnTarget
    stats[idx].xg = rec.stats[side].xg
  }

  return {
    pairIndex: task.pairIndex,
    variant: task.variant,
    group: task.group,
    seed: task.seed,
    shootPrefLevel: task.shootPrefLevel,
    score: [rec.score.home, rec.score.away],
    teams: stats,
    forwards,
  }
}

if (process.argv.includes('--child')) {
  const tasks = JSON.parse(fs.readFileSync(argValue('child-in')!, 'utf8')) as TaskSpec[]
  const rows = tasks.map((t, i) => {
    const row = runOne(t)
    if ((i + 1) % 40 === 0 || i + 1 === tasks.length) process.stderr.write(`  [box-worker] ${i + 1}/${tasks.length}\n`)
    return row
  })
  fs.writeFileSync(argValue('child-out')!, JSON.stringify(rows))
  process.exit(0)
}

function buildPairSpecs(totalPairs: number, sweepOnly: boolean): Omit<TaskSpec, 'variant'>[] {
  const jobsCount = sweepOnly ? 0 : getRealJobs().length
  const out: Omit<TaskSpec, 'variant'>[] = []
  const formPairs: [ElevenFormationId, ElevenFormationId][] = [['3-5-2', '5-3-2'], ['4-3-3', '4-2-3-1']]
  const prefLevels: (-2 | -1 | 0 | 1 | 2)[] = [-2, -1, 0, 1, 2]
  const groups: GroupKind[] = [
    'mirror65',
    'mirror85',
    'strongVsWeak',
    'weakVsStrong',
    'tacticsPressVsLowShort',
    'formations',
    'shootPrefSweep',
    'realSnapshot',
  ]
  for (let i = 0; i < totalPairs; i++) {
    const group = sweepOnly ? 'shootPrefSweep' : groups[i % groups.length]
    const slotInGroup = sweepOnly ? i : Math.floor(i / groups.length)
    out.push({
      pairIndex: i,
      seed: 90000 + (sweepOnly ? Math.floor(i / prefLevels.length) : i) * 17,
      group,
      ...(group === 'shootPrefSweep' ? { shootPrefLevel: prefLevels[slotInGroup % prefLevels.length] } : {}),
      ...(group === 'formations' ? { formationPair: formPairs[slotInGroup % formPairs.length] } : {}),
      ...(group === 'realSnapshot' ? { realJobIndex: (slotInGroup * 13) % jobsCount, swapRealSides: slotInGroup % 2 === 1 } : {}),
    })
  }
  return out
}

type Agg = {
  matches: number
  goalsPerMatch: number
  shotsPerMatch: number
  onTargetPerMatch: number
  xgPerMatch: number
  xgPerShot: number
  savesPerMatch: number
  gkSavePct: number
  blockedRatePct: number
  dist6Pct: number
  dist12Pct: number
  dist165Pct: number
  outsideBoxPct: number
  far22Pct: number
  boxEntriesPerMatch: number
  boxPossPerMatch: number
  boxPossShotRatePct: number
  boxPossBackpassRatePct: number
  boxPossLeftBoxRatePct: number
  boxPossClearLaneBackpassRatePct: number
  boxPossPingPongRatePct: number
  boxCarryLossRatePct: number
  boxMultiCarryLossRatePct: number
  breakawayShotRatePct: number
  openGoalShotRatePct: number
  homeWinPct: number
  drawPct: number
  awayWinPct: number
  scorelinesTop: Record<string, number>
  zeroZeroPct: number
  totals: TeamBoxMetrics
}

function summarize(rows: MatchRow[]): Agg {
  const mCount = rows.length
  const s = emptyTeamMetrics()
  let homeWins = 0, draws = 0, awayWins = 0
  const scorelines: Record<string, number> = {}
  for (const r of rows) {
    if (r.score[0] > r.score[1]) homeWins++
    else if (r.score[0] < r.score[1]) awayWins++
    else draws++
    const key = `${r.score[0]}-${r.score[1]}`
    scorelines[key] = (scorelines[key] ?? 0) + 1
    for (const t of r.teams) {
      for (const k of Object.keys(s) as (keyof TeamBoxMetrics)[]) s[k] += t[k]
    }
  }
  const pct = (num: number, den: number) => (den > 0 ? +((num / den) * 100).toFixed(2) : 0)
  const sortedScores = Object.entries(scorelines).sort((a, b) => b[1] - a[1]).slice(0, 8)
  return {
    matches: mCount,
    goalsPerMatch: +(s.goals / Math.max(1, mCount)).toFixed(3),
    shotsPerMatch: +(s.shots / Math.max(1, mCount)).toFixed(3),
    onTargetPerMatch: +(s.shotsOnTarget / Math.max(1, mCount)).toFixed(3),
    xgPerMatch: +(s.xg / Math.max(1, mCount)).toFixed(3),
    xgPerShot: +(s.xg / Math.max(1, s.shots)).toFixed(4),
    savesPerMatch: +(s.saves / Math.max(1, mCount)).toFixed(3),
    gkSavePct: pct(s.saves, s.saves + s.goals),
    blockedRatePct: pct(s.blockedShots, s.shots),
    dist6Pct: pct(s.shots6, s.openPlayShots),
    dist12Pct: pct(s.shots12, s.openPlayShots),
    dist165Pct: pct(s.shots165, s.openPlayShots),
    outsideBoxPct: pct(s.shots22 + s.shotsFar22, s.openPlayShots),
    far22Pct: pct(s.shotsFar22, s.openPlayShots),
    boxEntriesPerMatch: +(s.boxEntries / Math.max(1, mCount)).toFixed(2),
    boxPossPerMatch: +(s.boxPossessions / Math.max(1, mCount)).toFixed(2),
    boxPossShotRatePct: pct(s.boxPossShots, s.boxPossessions),
    boxPossBackpassRatePct: pct(s.boxPossBackpasses, s.boxPossessions),
    boxPossLeftBoxRatePct: pct(s.boxPossLeftBox, s.boxPossessions),
    boxPossClearLaneBackpassRatePct: pct(s.boxPossClearLaneBackpasses, s.boxPossessions),
    boxPossPingPongRatePct: pct(s.boxPossPingPong, s.boxPossessions),
    boxCarryLossRatePct: pct(s.boxCarryLosses, s.boxPossessions),
    boxMultiCarryLossRatePct: pct(s.boxMultiCarryLosses, s.boxPossessions),
    breakawayShotRatePct: pct(s.breakawayShots, s.breakawaySpells),
    openGoalShotRatePct: pct(s.openGoalShots, s.openGoalSpells),
    homeWinPct: pct(homeWins, mCount),
    drawPct: pct(draws, mCount),
    awayWinPct: pct(awayWins, mCount),
    zeroZeroPct: pct(scorelines['0-0'] ?? 0, mCount),
    scorelinesTop: Object.fromEntries(sortedScores),
    totals: s,
  }
}

function summarizeForwards(rows: MatchRow[], homeOnly = false) {
  const slots: Record<string, ForwardMetrics> = {}
  const total = emptyForward()
  for (const row of rows) {
    for (const side of homeOnly ? [row.forwards[0]] : row.forwards) {
      for (const [slot, metrics] of Object.entries(side)) {
        const player = slots[slot] ??= emptyForward()
        for (const key of Object.keys(metrics) as (keyof ForwardMetrics)[]) {
          player[key] += metrics[key]
          total[key] += metrics[key]
        }
      }
    }
  }
  const rate = (count: number, n: number) => n ? +(100 * count / n).toFixed(2) : null
  const format = (metrics: ForwardMetrics) => ({
    ...metrics,
    boxShotPct: rate(metrics.boxShots, metrics.boxPossessions),
    boxPassPct: rate(metrics.boxPasses, metrics.boxPossessions),
    shotPct11to16: rate(metrics.shots11to16, metrics.possessions11to16),
    openPlayShotsPerMatch: rows.length ? +(metrics.openPlayShots / rows.length).toFixed(3) : null,
    openPlayXgPerMatch: rows.length ? +(metrics.openPlayXg / rows.length).toFixed(3) : null,
  })
  return { total: format(total), bySlot: Object.fromEntries(Object.entries(slots).map(([slot, metrics]) => [slot, format(metrics)])) }
}

async function runBatch() {
  const pairs = intOption('pairs', 120)
  const workers = Math.min(4, intOption('workers', 4))
  const baselineOnly = process.argv.includes('--baseline-only')
  const outPath = argValue('out')

  const compareBox = process.argv.includes('--compare-box')
  const sweepOnly = process.argv.includes('--sweep-only')
  const baseSpecs = buildPairSpecs(pairs, sweepOnly)
  const tasks: TaskSpec[] = []
  for (const spec of baseSpecs) {
    tasks.push({ ...spec, compareBox, variant: 'before' })
    if (!baselineOnly) tasks.push({ ...spec, variant: 'after' })
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'box-finishing-'))
  const buckets: TaskSpec[][] = Array.from({ length: workers }, () => [])
  tasks.forEach((t, idx) => buckets[idx % workers].push(t))

  const started = Date.now()
  const rows: MatchRow[] = []
  await Promise.all(
    buckets.map((bucket, wi) => {
      if (!bucket.length) return Promise.resolve()
      const inFile = path.join(tmpDir, `in-${wi}.json`)
      const outFile = path.join(tmpDir, `out-${wi}.json`)
      fs.writeFileSync(inFile, JSON.stringify(bucket))
      return new Promise<void>((resolve, reject) => {
        const child = spawn(process.execPath, ['--import', 'tsx', self, '--child', '--child-in', inFile, '--child-out', outFile], {
          stdio: 'inherit',
        })
        child.on('exit', (code) => {
          if (code !== 0) return reject(new Error(`worker ${wi} exited ${code}`))
          rows.push(...(JSON.parse(fs.readFileSync(outFile, 'utf8')) as MatchRow[]))
          resolve()
        })
      })
    }),
  )
  fs.rmSync(tmpDir, { recursive: true, force: true })

  const beforeRows = rows.filter((r) => r.variant === 'before')
  const afterRows = rows.filter((r) => r.variant === 'after')
  const summary: Record<string, unknown> = {
    pairs,
    compareBox,
    sweepOnly,
    elapsedSec: +((Date.now() - started) / 1000).toFixed(2),
    overall: {
      before: summarize(beforeRows),
      ...(afterRows.length ? { after: summarize(afterRows) } : {}),
    },
    byGroup: {} as Record<string, unknown>,
    byShootPrefHome: {} as Record<string, unknown>,
  }
  const byGroup: Record<string, unknown> = {}
  for (const group of ['mirror65', 'mirror85', 'strongVsWeak', 'weakVsStrong', 'tacticsPressVsLowShort', 'formations', 'shootPrefSweep', 'realSnapshot'] as GroupKind[]) {
    const bg = beforeRows.filter((r) => r.group === group)
    const ag = afterRows.filter((r) => r.group === group)
    if (!bg.length) continue
    byGroup[group] = {
      before: { ...summarize(bg), forwards: summarizeForwards(bg) },
      ...(ag.length ? { after: { ...summarize(ag), forwards: summarizeForwards(ag) } } : {}),
    }
  }
  summary.byGroup = byGroup

  const byPref: Record<string, unknown> = {}
  const summarizeSide0 = (list: MatchRow[]) => {
    const agg = summarize(list.map((r) => ({ ...r, teams: [r.teams[0], emptyTeamMetrics()] as [TeamBoxMetrics, TeamBoxMetrics] })))
    return {
      ...agg,
      forwards: summarizeForwards(list, true),
      goalsScoredByTeam: +(agg.totals.goals / Math.max(1, agg.matches)).toFixed(3),
      shotsByTeam: +(agg.totals.shots / Math.max(1, agg.matches)).toFixed(3),
      xgByTeam: +(agg.totals.xg / Math.max(1, agg.matches)).toFixed(3),
    }
  }
  for (const level of [-2, -1, 0, 1, 2]) {
    const pick = (list: MatchRow[]) => list.filter((r) => r.group === 'shootPrefSweep' && r.shootPrefLevel === level)
    byPref[`shoot_${level}`] = {
      before: summarizeSide0(pick(beforeRows)),
      ...(afterRows.length ? { after: summarizeSide0(pick(afterRows)) } : {}),
    }
  }
  summary.byShootPrefHome = byPref

  if (outPath) {
    fs.mkdirSync(path.dirname(path.resolve(repoRoot, outPath)), { recursive: true })
    fs.writeFileSync(path.resolve(repoRoot, outPath), JSON.stringify(summary, null, 2))
  }
  console.log(JSON.stringify(summary.overall, null, 2))
}

runBatch().catch((err) => {
  console.error(err)
  process.exit(1)
})
