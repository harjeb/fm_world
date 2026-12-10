/**
 * Batch 0 可复现基线与观测脚本（对应 docs/match-engine-attribute-skill-rebalance-plan.md 第 4.1–4.3 节）。
 *
 * 用法（遵循 AGENTS.md CPU 预算，限制在可用核数一半以内）：
 *   taskset -c 0-3 npx tsx scripts/rebalance-batch0-baseline.ts               # 全量（30 对 = 60 场/组）
 *   taskset -c 0-3 npx tsx scripts/rebalance-batch0-baseline.ts --pairs 2     # 快速冒烟
 *
 * 输出到 analysis/rebalance-batch0/：
 *   - summary.json  完整配置、快照分层核验、各组均值与 95% CI
 *   - matches.jsonl 逐场仿真明细（用于复核与后续对照）
 *   - report.md     人类可读 Batch 0 基线报告
 */
import { execSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { caOf, isGoalkeeper } from '../src/game/ca.ts'
import { FORMATIONS } from '../src/game/data/formations.ts'
import { MatchEngine } from '../src/game/match/engine.ts'
import { createMatchRecord, playersAtPerformance, teamInputFromAI } from '../src/game/match/setup.ts'
import { LOGIC_MATCH_SECONDS } from '../src/game/match/time.ts'
import type { MatchEnvironment } from '../src/game/match/environment.ts'
import type { MatchTeamInput } from '../src/game/match/types.ts'
import { baselineTeams } from '../src/game/pes/baseline.ts'
import { PesGame } from '../src/game/pes/game.ts'
import { GAME_RULES, makeGamePitch, type PesRules } from '../src/game/pes/spec.ts'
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
import { ALL_ATTRIBUTES, FIELD_ATTRIBUTES, GK_ATTRIBUTES, type AttrKey, type FormationId, type SkillId, type TraitId } from '../src/game/types.ts'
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

/** 精确将目标“比赛内评分”(matchAttrRating) 逆换算为存档存储值。 */
export function storageForMatchRating(key: AttrKey, targetMatchRating: number, gk: boolean): number {
  if (!gk && (GK_ATTRIBUTES as readonly string[]).includes(key)) return 0
  let raw: number
  if (isMainAttr(key, gk)) {
    raw = targetMatchRating * MAIN_ATTR_SCALE
  } else {
    const oldMaxRating = HIDDEN_ATTR_MAX * HIDDEN_ATTR_SCALE
    const ratingAt20 = oldMaxRating * MATCH_HIDDEN_ATTR_MULTIPLIER // 70
    if (targetMatchRating <= ratingAt20) {
      raw = targetMatchRating / (HIDDEN_ATTR_SCALE * MATCH_HIDDEN_ATTR_MULTIPLIER)
    } else {
      const overflowSlope = (oldMaxRating - ratingAt20) / (MATCH_HIDDEN_ATTR_RESTORE_POINT - HIDDEN_ATTR_MAX) // 2
      raw = HIDDEN_ATTR_MAX + (targetMatchRating - ratingAt20) / overflowSlope
    }
  }
  const hard = attrHardLimit(key, gk)
  if (raw > hard + 1e-6) throw new Error(`${key} 目标比赛评分 ${targetMatchRating} 超过硬上限 ${hard}`)
  const clamped = Math.max(0, Math.min(hard, raw))
  const check = matchAttrRating(key, clamped, gk)
  if (Math.abs(check - targetMatchRating) > 1e-6) {
    throw new Error(`逆换算校验失败: ${key}=${targetMatchRating} -> raw=${clamped} -> ${check}`)
  }
  return clamped
}

function buildMirrorTeam65(id: string, name: string, stadiumStage = 0): MatchTeamInput {
  const { home } = baselineTeams(1)
  const team = structuredClone(home)
  team.id = id
  team.name = name
  team.bench = []
  if (stadiumStage > 0) team.stadiumStage = stadiumStage
  else delete team.stadiumStage
  delete team.weatherStage
  delete team.weatherHomeAdvantage
  for (const s of team.starters) {
    const p = s.player
    const isGk = s.slotId === 'gk' || p.positions.GK > 0
    p.skills = []
    p.skillTiers = {}
    delete (p as { traitId?: TraitId }).traitId
    delete p.routeId
    delete p.styleImprint
    p.condition = 100
    p.age = 25
    for (const k of ALL_ATTRIBUTES) {
      p.attrs[k] = storageForMatchRating(k, 65, isGk)
    }
  }
  return team
}

function applyAttrMatchDelta(team: MatchTeamInput, attr: AttrKey, deltaMatchRating: number, target: 'outfield' | 'gk'): void {
  for (const s of team.starters) {
    const isGk = s.slotId === 'gk' || s.player.positions.GK > 0
    if (target === 'outfield' && isGk) continue
    if (target === 'gk' && !isGk) continue
    s.player.attrs[attr] = storageForMatchRating(attr, 65 + deltaMatchRating, isGk)
  }
}

function applySkillToPositions(team: MatchTeamInput, skill: SkillId, target: 'gk' | 'winger' | 'mid' | 'forward' | 'def'): void {
  for (const s of team.starters) {
    const isGk = s.slotId === 'gk' || s.player.positions.GK > 0
    const sid = s.slotId.toLowerCase()
    const ok =
      (target === 'gk' && isGk) ||
      (target === 'def' && !isGk && (sid.includes('cb') || sid.includes('lb') || sid.includes('rb') || sid.includes('dm'))) ||
      (target === 'mid' && !isGk && (sid.includes('cm') || sid.includes('dm') || sid.includes('am') || sid.includes('lm') || sid.includes('rm'))) ||
      (target === 'winger' && !isGk && (sid.includes('lw') || sid.includes('rw') || sid.includes('lm') || sid.includes('rm'))) ||
      (target === 'forward' && !isGk && (sid.includes('st') || sid.includes('cf') || sid.includes('lw') || sid.includes('rw')))
    if (ok) {
      s.player.skills = [skill]
      s.player.skillTiers = { [skill]: 'gold' }
    }
  }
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

type MatchOutcomeRow = {
  batch: string
  pairIndex: number
  leg: 0 | 1
  seed: number
  engine: 'pes' | 'abs'
  scoreHome: number
  scoreAway: number
  shotsHome: number
  shotsAway: number
  onTargetHome: number
  onTargetAway: number
  xgHome: number
  xgAway: number
  passesHome: number
  passesAway: number
  passOkHome: number
  passOkAway: number
  tacklesHome: number
  tacklesAway: number
  interceptionsHome: number
  interceptionsAway: number
  foulsHome: number
  foulsAway: number
  cornersHome: number
  cornersAway: number
  possHome: number
  gkSaves: number
  gkHoldSaves: number
  gkCornerParries: number
  gkLooseParries: number
  gkClaims: number
  gkConceded: number
  gkXgConceded: number
  gkRatingSum: number
  gkCount: number
  outRatingSum: number
  outCount: number
  staminaEndOutMean: number
  skillWatch?: Record<string, { homeCond: number; homeApp: number; homeMin: number; awayCond: number; awayApp: number; awayMin: number }>
}

function summarizeMatchState(
  batch: string,
  pairIndex: number,
  leg: 0 | 1,
  seed: number,
  engineKind: 'pes' | 'abs',
  homeInput: MatchTeamInput,
  state: any,
  watchSkills: readonly string[] = [],
): MatchOutcomeRow {
  const rec = createMatchRecord(
    { season: { index: 4 }, lineup: { formationId: homeInput.formationId, tactics: homeInput.tactics, starters: homeInput.starters.map(s => ({ playerId: s.player.id, role: s.role, slotId: s.slotId })), bench: homeInput.bench.map(p => p.id) } },
    state,
    { isLeague: true, homeAway: 'home', opponentId: state.teams?.[1]?.id ?? 'away', opponentName: state.teams?.[1]?.name ?? 'A', seed },
  )
  let gkSaves = 0, gkHoldSaves = 0, gkCornerParries = 0, gkLooseParries = 0, gkClaims = 0
  let gkConceded = 0, gkXgConceded = 0, gkRatingSum = 0, gkCount = 0
  let outRatingSum = 0, outCount = 0, stamSum = 0, stamN = 0

  for (const ev of state.log || []) {
    if (ev.type === 'save') {
      const tx = ev.text || ''
      if (tx.includes('稳稳抱住')) gkHoldSaves++
      else if (tx.includes('托出底线')) gkCornerParries++
      else if (tx.includes('没有抱稳')) gkLooseParries++
    }
  }

  const minutesById = new Map<string, number>()
  for (const ps of rec.playerStats || []) {
    minutesById.set(ps.playerId, ps.minutes || 0)
    if (ps.position === 'GK') {
      gkSaves += ps.saves || 0
      gkClaims += ps.claims || 0
      gkConceded += ps.goalsConceded || 0
      gkXgConceded += ps.xgConceded || 0
      if (typeof ps.rating === 'number') { gkRatingSum += ps.rating; gkCount++ }
    } else if ((ps.minutes || 0) >= 45) {
      if (typeof ps.rating === 'number') { outRatingSum += ps.rating; outCount++ }
      if (ps.onMinute === 0 && ps.offMinute === 90 && typeof ps.staminaLeft === 'number') {
        stamSum += ps.staminaLeft; stamN++
      }
    }
  }

  const skillWatch: MatchOutcomeRow['skillWatch'] = {}
  if (watchSkills.length > 0) {
    for (const sid of watchSkills) skillWatch[sid] = { homeCond: 0, homeApp: 0, homeMin: 0, awayCond: 0, awayApp: 0, awayMin: 0 }
    for (const ss of rec.skillStats || []) {
      const row = skillWatch[ss.skillId]
      if (!row) continue
      const mins = minutesById.get(ss.playerId) ?? 0
      if (ss.side === 'home') { row.homeCond += ss.conditions || 0; row.homeApp += ss.applied || 0; row.homeMin += mins }
      else { row.awayCond += ss.conditions || 0; row.awayApp += ss.applied || 0; row.awayMin += mins }
    }
  }

  return {
    batch, pairIndex, leg, seed, engine: engineKind,
    scoreHome: rec.score.home, scoreAway: rec.score.away,
    shotsHome: rec.stats.home.shots, shotsAway: rec.stats.away.shots,
    onTargetHome: rec.stats.home.shotsOnTarget, onTargetAway: rec.stats.away.shotsOnTarget,
    xgHome: rec.stats.home.xg, xgAway: rec.stats.away.xg,
    passesHome: rec.stats.home.passes, passesAway: rec.stats.away.passes,
    passOkHome: rec.stats.home.passesCompleted, passOkAway: rec.stats.away.passesCompleted,
    tacklesHome: rec.stats.home.tackles, tacklesAway: rec.stats.away.tackles,
    interceptionsHome: rec.stats.home.interceptions, interceptionsAway: rec.stats.away.interceptions,
    foulsHome: rec.stats.home.fouls, foulsAway: rec.stats.away.fouls,
    cornersHome: rec.stats.home.corners, cornersAway: rec.stats.away.corners,
    possHome: rec.stats.home.possession,
    gkSaves, gkHoldSaves, gkCornerParries, gkLooseParries, gkClaims, gkConceded, gkXgConceded,
    gkRatingSum, gkCount, outRatingSum, outCount,
    staminaEndOutMean: stamN > 0 ? stamSum / stamN : 0,
    ...(watchSkills.length > 0 ? { skillWatch } : {}),
  }
}

export type TaskSpec = {
  batch: string
  pairIndex: number
  leg: 0 | 1
  seed: number
  engine: 'pes' | 'abs'
  rules?: Partial<PesRules>
  kind: 'mirror65' | 'attr' | 'skill' | 'real'
  stHome?: number
  stAway?: number
  attr?: AttrKey
  delta?: number
  skill?: SkillId
  skillTarget?: 'gk' | 'winger' | 'mid' | 'forward' | 'def'
  realJobIndex?: number
  environment?: MatchEnvironment
  offside?: boolean
}

// Cache loaded snapshot real sample jobs
let cachedJobs: any[] | null = null
function getRealSampleJobs(): any[] {
  if (cachedJobs) return cachedJobs
  const lines = fs.readFileSync(snapshotFile, 'utf8').trim().split('\n')
  cachedJobs = lines.map(l => JSON.parse(l))
  return cachedJobs
}

function runOneTask(task: TaskSpec): MatchOutcomeRow {
  let home: MatchTeamInput
  let away: MatchTeamInput
  let env: MatchEnvironment | undefined = task.environment
  if (task.kind === 'mirror65') {
    home = buildMirrorTeam65('home', 'H', task.stHome ?? 0)
    away = buildMirrorTeam65('away', 'A', task.stAway ?? 0)
  } else if (task.kind === 'attr') {
    const aIsHome = task.leg === 0
    const teamA = buildMirrorTeam65('teamA', 'TeamA', 0)
    const teamB = buildMirrorTeam65('teamB', 'TeamB', 0)
    applyAttrMatchDelta(teamA, task.attr!, task.delta!, 'outfield')
    home = aIsHome ? teamA : teamB
    away = aIsHome ? teamB : teamA
  } else if (task.kind === 'skill') {
    const aIsHome = task.leg === 0
    const teamA = buildMirrorTeam65('teamA', 'TeamA', 0)
    const teamB = buildMirrorTeam65('teamB', 'TeamB', 0)
    applySkillToPositions(teamA, task.skill!, task.skillTarget!)
    home = aIsHome ? teamA : teamB
    away = aIsHome ? teamB : teamA
  } else {
    const jobs = getRealSampleJobs()
    const raw = jobs[task.realJobIndex!]
    const job: MatchJob = raw.input
    const origHome = lockedToTeamInput(job.home, job)
    const origAway = lockedToTeamInput(job.away, job)
    env = job.environment
    if (task.leg === 0) {
      home = origHome; away = origAway
    } else {
      home = origAway; away = origHome
    }
    if (home.weatherStage && home.weatherStage > 0) home.weatherHomeAdvantage = true
    else delete home.weatherHomeAdvantage
    delete away.weatherHomeAdvantage
  }

  const watchSkills = task.skill ? [task.skill] : []
  if (task.engine === 'pes') {
    const g = new PesGame({
      seed: task.seed,
      home,
      away,
      knockout: false,
      durationSeconds: LOGIC_MATCH_SECONDS,
      offside: task.offside ?? true,
      noInjuries: true,
      ...(env ? { environment: env } : {}),
      rules: { ...GAME_RULES, ...(task.rules ?? {}) },
    })
    const st = g.run()
    return summarizeMatchState(task.batch, task.pairIndex, task.leg, task.seed, 'pes', home, st, watchSkills)
  } else {
    const eng = new MatchEngine({
      seed: task.seed,
      home,
      away,
      knockout: false,
      durationSeconds: LOGIC_MATCH_SECONDS,
      offside: task.offside ?? true,
      noInjuries: true,
      ...(env ? { environment: env } : {}),
      recordPlayback: false,
      rulesVersion: 2,
    })
    const st = eng.simulate()
    return summarizeMatchState(task.batch, task.pairIndex, task.leg, task.seed, 'abs', home, st, watchSkills)
  }
}

/* ------------------------------ Child Worker Mode ------------------------------ */
if (process.argv.includes('--child')) {
  const inFile = argValue('child-in')!
  const outFile = argValue('child-out')!
  const tasks = JSON.parse(fs.readFileSync(inFile, 'utf8')) as TaskSpec[]
  const out: MatchOutcomeRow[] = []
  for (let i = 0; i < tasks.length; i++) {
    out.push(runOneTask(tasks[i]))
    if ((i + 1) % 30 === 0 || i + 1 === tasks.length) {
      process.stderr.write(`  [worker] ${i + 1}/${tasks.length}\n`)
    }
  }
  fs.writeFileSync(outFile, JSON.stringify(out))
  process.exit(0)
}

/* ------------------------------ Parent Coordinator ------------------------------ */

// Two-sided 95% Student-t critical values for df = 1..60
const T95: Record<number, number> = {
  1: 12.706, 2: 4.303, 3: 3.182, 4: 2.776, 5: 2.571, 6: 2.447, 7: 2.365, 8: 2.306, 9: 2.262, 10: 2.228,
  11: 2.201, 12: 2.179, 13: 2.160, 14: 2.145, 15: 2.131, 16: 2.120, 17: 2.110, 18: 2.101, 19: 2.093, 20: 2.086,
  21: 2.080, 22: 2.074, 23: 2.069, 24: 2.064, 25: 2.060, 26: 2.056, 27: 2.052, 28: 2.048, 29: 2.045, 30: 2.042,
}
function tCrit(df: number): number {
  if (df <= 0) return 0
  if (T95[df]) return T95[df]
  if (df < 45) return 2.021
  if (df < 80) return 2.000
  return 1.960
}

function statsCI(vals: number[]) {
  const n = vals.length
  if (n === 0) return { n: 0, mean: 0, sd: 0, se: 0, ci95: [0, 0] as [number, number] }
  const mean = vals.reduce((a, b) => a + b, 0) / n
  const sd = n > 1 ? Math.sqrt(vals.reduce((s, v) => s + (v - mean) ** 2, 0) / (n - 1)) : 0
  const se = sd / Math.sqrt(n)
  const half = tCrit(n - 1) * se
  return {
    n,
    mean: Number(mean.toFixed(4)),
    sd: Number(sd.toFixed(4)),
    se: Number(se.toFixed(4)),
    ci95: [Number((mean - half).toFixed(4)), Number((mean + half).toFixed(4))] as [number, number],
  }
}

function runSnapshotAudit() {
  const lines = fs.readFileSync(snapshotFile, 'utf8').trim().split('\n')
  const groups: Record<string, any> = {}
  const initBucket = () => ({
    n: 0, goals: 0, shots: 0, onTarget: 0, xg: 0,
    passes: 0, passOk: 0, tackles: 0, interceptions: 0, fouls: 0, corners: 0, penalties: 0,
    homeWins: 0, draws: 0, awayWins: 0,
    closeCA_n: 0, closeCA_hw: 0, closeCA_d: 0, closeCA_aw: 0, closeCA_gd: 0,
    gkSaves: 0, gkHoldSaves: 0, gkCornerParries: 0, gkLooseParries: 0, gkClaims: 0,
    gkConceded: 0, gkXgConceded: 0, gkRatingSum: 0, gkCount: 0,
    outRatingSum: 0, outCount: 0,
    skillMap: {} as Record<string, { eq: number; cond: number; app: number }>,
  })

  const caOfInput = (sideInput: any) => {
    const team = sideInput.team
    const pMap = new Map<string, any>()
    for (const p of team.players) pMap.set(p.id, p)
    const form = FORMATIONS[(team.lineup?.formationId || team.formationId) as FormationId]
    let sum = 0, c = 0
    for (const st of team.lineup?.starters || []) {
      const p = pMap.get(st.playerId)
      if (!p) continue
      const slot = form?.slots.find((sl: any) => sl.id === st.slotId)
      const isGk = (slot?.position || (p.positions?.GK > 0 ? 'GK' : 'CM')) === 'GK' || isGoalkeeper(p)
      sum += caOf(p.attrs, isGk); c++
    }
    return sum / Math.max(1, c)
  }

  const realPesIndices: { idx: number; div: string; dCA: number; absDCA: number }[] = []

  for (let idx = 0; idx < lines.length; idx++) {
    const job = JSON.parse(lines[idx])
    const rec = job.result.record
    const pesRules = job.result.initialState?.pes?.snapshot?.rules
    const isPes = Boolean(pesRules)
    const keys = isPes
      ? ['pes_all', pesRules.forwardProgression ? 'pes_withFP' : 'pes_noFP']
      : ['abs_v2']

    const hCA = caOfInput(job.input.home)
    const aCA = caOfInput(job.input.away)
    const dCA = hCA - aCA
    if (isPes) realPesIndices.push({ idx, div: job.entry.divisionId, dCA, absDCA: Math.abs(dCA) })

    for (const k of keys) {
      if (!groups[k]) groups[k] = initBucket()
      const b = groups[k]
      b.n++
      const hg = rec.score.home, ag = rec.score.away
      b.goals += hg + ag
      if (hg > ag) b.homeWins++; else if (hg === ag) b.draws++; else b.awayWins++
      if (Math.abs(dCA) <= 50) {
        b.closeCA_n++
        b.closeCA_gd += hg - ag
        if (hg > ag) b.closeCA_hw++; else if (hg === ag) b.closeCA_d++; else b.closeCA_aw++
      }
      const hs = rec.stats.home, as = rec.stats.away
      b.shots += (hs.shots || 0) + (as.shots || 0)
      b.onTarget += (hs.shotsOnTarget || 0) + (as.shotsOnTarget || 0)
      b.xg += (hs.xg || 0) + (as.xg || 0)
      b.passes += (hs.passes || 0) + (as.passes || 0)
      b.passOk += (hs.passesCompleted || 0) + (as.passesCompleted || 0)
      b.tackles += (hs.tackles || 0) + (as.tackles || 0)
      b.interceptions += (hs.interceptions || 0) + (as.interceptions || 0)
      b.fouls += (hs.fouls || 0) + (as.fouls || 0)
      b.corners += (hs.corners || 0) + (as.corners || 0)
      for (const ev of rec.keyEvents || []) {
        if (ev.type === 'penalty') b.penalties++
        if (ev.type === 'save') {
          const tx = ev.text || ''
          if (tx.includes('稳稳抱住')) b.gkHoldSaves++
          else if (tx.includes('托出底线')) b.gkCornerParries++
          else if (tx.includes('没有抱稳')) b.gkLooseParries++
        }
      }
      for (const ps of rec.playerStats || []) {
        if (ps.position === 'GK') {
          b.gkSaves += ps.saves || 0
          b.gkClaims += ps.claims || 0
          b.gkConceded += ps.goalsConceded || 0
          b.gkXgConceded += ps.xgConceded || 0
          if (typeof ps.rating === 'number') { b.gkRatingSum += ps.rating; b.gkCount++ }
        } else if ((ps.minutes || 0) >= 45) {
          if (typeof ps.rating === 'number') { b.outRatingSum += ps.rating; b.outCount++ }
        }
      }
      for (const ss of rec.skillStats || []) {
        if (!b.skillMap[ss.skillId]) b.skillMap[ss.skillId] = { eq: 0, cond: 0, app: 0 }
        b.skillMap[ss.skillId].eq++
        b.skillMap[ss.skillId].cond += ss.conditions || 0
        b.skillMap[ss.skillId].app += ss.applied || 0
      }
    }
  }

  // Deterministically select 30 representative PES jobs sorted by division & abs(dCA) evenly spaced
  realPesIndices.sort((a, b) => a.div.localeCompare(b.div) || a.absDCA - b.absDCA || a.idx - b.idx)

  const summary: Record<string, any> = {}
  for (const [k, b] of Object.entries(groups)) {
    const n = b.n
    const watchIds = ['gk_high_ball', 'wing_cross', 'through_ball', 'box_hunter', 'sweeper', 'lg_calm_mind', 'sh_ball_magnet', 'lg_vision_master', 'penalty_specialist']
    const skillWatch: Record<string, any> = {}
    for (const sid of watchIds) {
      const s = b.skillMap[sid]
      skillWatch[sid] = s ? { eq: s.eq, condPerEq: +(s.cond / s.eq).toFixed(3), appPerEq: +(s.app / s.eq).toFixed(3) } : { eq: 0, condPerEq: 0, appPerEq: 0 }
    }
    summary[k] = {
      n,
      goalsPerMatch: +(b.goals / n).toFixed(3),
      shotsPerMatch: +(b.shots / n).toFixed(2),
      onTargetPerMatch: +(b.onTarget / n).toFixed(2),
      teamXgPerMatch: +(b.xg / n).toFixed(3),
      passesPerMatch: +(b.passes / n).toFixed(1),
      passAccPct: +(b.passOk / Math.max(1, b.passes) * 100).toFixed(2),
      tacklesPerMatch: +(b.tackles / n).toFixed(2),
      interceptionsPerMatch: +(b.interceptions / n).toFixed(2),
      foulsPerMatch: +(b.fouls / n).toFixed(2),
      cornersPerMatch: +(b.corners / n).toFixed(2),
      penaltiesPerMatch: +(b.penalties / n).toFixed(3),
      homeWinPct: +(b.homeWins / n * 100).toFixed(1),
      drawPct: +(b.draws / n * 100).toFixed(1),
      awayWinPct: +(b.awayWins / n * 100).toFixed(1),
      closeCA: {
        n: b.closeCA_n,
        homeWinPct: b.closeCA_n ? +(b.closeCA_hw / b.closeCA_n * 100).toFixed(1) : 0,
        drawPct: b.closeCA_n ? +(b.closeCA_d / b.closeCA_n * 100).toFixed(1) : 0,
        awayWinPct: b.closeCA_n ? +(b.closeCA_aw / b.closeCA_n * 100).toFixed(1) : 0,
        meanGD: b.closeCA_n ? +(b.closeCA_gd / b.closeCA_n).toFixed(3) : 0,
      },
      goalkeeper: {
        savesTotal: b.gkSaves,
        holdSaves: b.gkHoldSaves,
        holdPctOfSaves: b.gkSaves ? +(b.gkHoldSaves / b.gkSaves * 100).toFixed(2) : 0,
        cornerParryPct: b.gkSaves ? +(b.gkCornerParries / b.gkSaves * 100).toFixed(2) : 0,
        looseParryPct: b.gkSaves ? +(b.gkLooseParries / b.gkSaves * 100).toFixed(2) : 0,
        claimsTotal: b.gkClaims,
        claimsPerMatch: +(b.gkClaims / n).toFixed(3),
        concededTotal: b.gkConceded,
        xgConcededTotal: +b.gkXgConceded.toFixed(2),
        xgConcededRatio: +(b.gkXgConceded / Math.max(1, b.gkConceded)).toFixed(3),
        avgRating: b.gkCount ? +(b.gkRatingSum / b.gkCount).toFixed(3) : 0,
        outfieldAvgRating: b.outCount ? +(b.outRatingSum / b.outCount).toFixed(3) : 0,
      },
      skillWatch,
    }
  }
  return { summary, realPesIndices }
}

function gitStatusInfo() {
  try {
    const commit = execSync('git rev-parse --short HEAD', { cwd: repoRoot, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim()
    const dirty = execSync('git status --porcelain -- src scripts server', { cwd: repoRoot, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim()
    return { commit, dirtyFiles: dirty ? dirty.split('\n') : [] }
  } catch {
    return { commit: 'unknown', dirtyFiles: [] }
  }
}

async function runWorkers(tasks: TaskSpec[], workers: number, workDir: string): Promise<MatchOutcomeRow[]> {
  if (workers <= 1 || tasks.length <= 4) {
    return tasks.map(runOneTask)
  }
  const chunks: TaskSpec[][] = Array.from({ length: workers }, () => [])
  tasks.forEach((t, i) => chunks[i % workers].push(t))
  const nonEmpty = chunks.filter(c => c.length > 0)
  const tmpDir = path.join(workDir, '.tmp-workers')
  fs.mkdirSync(tmpDir, { recursive: true })

  const results = await Promise.all(nonEmpty.map((chunk, idx) => new Promise<MatchOutcomeRow[]>((resolve, reject) => {
    const inFile = path.join(tmpDir, `in-${idx}.json`)
    const outFile = path.join(tmpDir, `out-${idx}.json`)
    fs.writeFileSync(inFile, JSON.stringify(chunk))
    const child = spawn(process.execPath, [...process.execArgv, self, '--child', '--child-in', inFile, '--child-out', outFile], {
      cwd: repoRoot,
      stdio: ['ignore', 'inherit', 'inherit'],
    })
    child.on('error', reject)
    child.on('close', code => {
      if (code !== 0) reject(new Error(`child ${idx} exited with ${code}`))
      else {
        const parsed = JSON.parse(fs.readFileSync(outFile, 'utf8')) as MatchOutcomeRow[]
        resolve(parsed)
      }
    })
  })))

  fs.rmSync(tmpDir, { recursive: true, force: true })
  const merged = results.flat()
  const orderMap = new Map<string, number>()
  tasks.forEach((t, i) => orderMap.set(`${t.batch}:${t.pairIndex}:${t.leg}`, i))
  merged.sort((a, b) => (orderMap.get(`${a.batch}:${a.pairIndex}:${a.leg}`) ?? 0) - (orderMap.get(`${b.batch}:${b.pairIndex}:${b.leg}`) ?? 0))
  return merged
}

async function runParent() {
  const started = Date.now()
  const pairs = intOption('pairs', 30)
  const maxAllowedWorkers = Math.max(1, Math.floor(os.cpus().length / 2))
  const workers = Math.min(maxAllowedWorkers, intOption('workers', Math.min(4, maxAllowedWorkers)))
  const outDir = path.resolve(repoRoot, argValue('out-dir') || 'analysis/rebalance-batch0')
  fs.mkdirSync(outDir, { recursive: true })

  console.log(`[Batch 0] 核验 732 场快照并运行基准实验（pairs=${pairs}, 每组=${pairs * 2}场, workers=${workers}）...`)
  const audit = runSnapshotAudit()

  // Pick evenly spaced `pairs` matches across realPesIndices
  const pool = audit.realPesIndices
  const realPickIndices: number[] = []
  for (let i = 0; i < pairs; i++) {
    const pos = Math.min(pool.length - 1, Math.floor((i + 0.5) * pool.length / pairs))
    realPickIndices.push(pool[pos].idx)
  }

  const tasks: TaskSpec[] = []
  const seedBase = 800000
  const seedStride = 100

  // 1. PES rule ablation & mirror baselines (each batch has `pairs * 2` matches: leg 0 + leg 1 on same seed_p, or consecutive seeds for pure mirror)
  const addMirrorBatch = (batch: string, engine: 'pes' | 'abs', rules: Partial<PesRules> | undefined, stHome: number, stAway: number, batchIdx: number) => {
    for (let p = 0; p < pairs; p++) {
      // For pure identical teams, leg 0 uses seedA, leg 1 uses seedB so we get `pairs * 2` independent matches AND can inspect paired means
      const s0 = seedBase + batchIdx * 10000 + p * seedStride
      const s1 = s0 + 1
      tasks.push({ batch, pairIndex: p, leg: 0, seed: s0, engine, rules, kind: 'mirror65', stHome, stAway })
      tasks.push({ batch, pairIndex: p, leg: 1, seed: s1, engine, rules, kind: 'mirror65', stHome, stAway })
    }
  }

  addMirrorBatch('pes_mirror65_snap_noFP', 'pes', { forwardProgression: false, pauseSetPieceClock: false }, 0, 0, 1)
  addMirrorBatch('pes_mirror65_snap_FP', 'pes', { forwardProgression: true, pauseSetPieceClock: false }, 0, 0, 2)
  addMirrorBatch('pes_mirror65_cur_st0', 'pes', {}, 0, 0, 3)
  addMirrorBatch('pes_mirror65_cur_st25', 'pes', {}, 25, 25, 4)

  // 2. Real snapshot 30 pairs swapped under current PES GAME_RULES
  for (let p = 0; p < pairs; p++) {
    const seed = seedBase + 5 * 10000 + p * seedStride
    tasks.push({ batch: 'pes_real_swapped', pairIndex: p, leg: 0, seed, engine: 'pes', kind: 'real', realJobIndex: realPickIndices[p] })
    tasks.push({ batch: 'pes_real_swapped', pairIndex: p, leg: 1, seed, engine: 'pes', kind: 'real', realJobIndex: realPickIndices[p] })
  }

  // 3. Abstract MatchEngine baselines (mirror st=0, mirror st=25, real swapped)
  addMirrorBatch('abs_mirror65_st0', 'abs', undefined, 0, 0, 6)
  addMirrorBatch('abs_mirror65_st25', 'abs', undefined, 25, 25, 7)
  for (let p = 0; p < pairs; p++) {
    const seed = seedBase + 8 * 10000 + p * seedStride
    tasks.push({ batch: 'abs_real_swapped', pairIndex: p, leg: 0, seed, engine: 'abs', kind: 'real', realJobIndex: realPickIndices[p] })
    tasks.push({ batch: 'abs_real_swapped', pairIndex: p, leg: 1, seed, engine: 'abs', kind: 'real', realJobIndex: realPickIndices[p] })
  }

  // 4. Single-attribute sensitivity (+25 matchRating on outfielders, paired home/away swap at same seed!)
  const attrTests: AttrKey[] = ['vision', 'offBall', 'agility', 'passing', 'tackling']
  attrTests.forEach((attr, idx) => {
    for (let p = 0; p < pairs; p++) {
      const seed = seedBase + (10 + idx) * 10000 + p * seedStride
      tasks.push({ batch: `pes_attr_${attr}_p25`, pairIndex: p, leg: 0, seed, engine: 'pes', kind: 'attr', attr, delta: 25 })
      tasks.push({ batch: `pes_attr_${attr}_p25`, pairIndex: p, leg: 1, seed, engine: 'pes', kind: 'attr', attr, delta: 25 })
    }
  })

  // 5. Key skill baseline (Gold tier on target positions, paired home/away swap at same seed!)
  const skillTests: { skill: SkillId; target: TaskSpec['skillTarget'] }[] = [
    { skill: 'gk_high_ball', target: 'gk' },
    { skill: 'wing_cross', target: 'winger' },
    { skill: 'through_ball', target: 'mid' },
    { skill: 'box_hunter', target: 'forward' },
    { skill: 'sweeper', target: 'def' },
  ]
  skillTests.forEach((st, idx) => {
    for (let p = 0; p < pairs; p++) {
      const seed = seedBase + (20 + idx) * 10000 + p * seedStride
      tasks.push({ batch: `pes_skill_${st.skill}`, pairIndex: p, leg: 0, seed, engine: 'pes', kind: 'skill', skill: st.skill, skillTarget: st.target })
      tasks.push({ batch: `pes_skill_${st.skill}`, pairIndex: p, leg: 1, seed, engine: 'pes', kind: 'skill', skill: st.skill, skillTarget: st.target })
    }
  })

  console.log(`[Batch 0] 共排入 ${tasks.length} 场仿真任务，开始执行...`)
  const rows = await runWorkers(tasks, workers, outDir)

  // Write matches.jsonl
  fs.writeFileSync(path.join(outDir, 'matches.jsonl'), rows.map(r => JSON.stringify(r)).join('\n') + '\n')

  // Summarize by batch
  const byBatch = new Map<string, MatchOutcomeRow[]>()
  for (const r of rows) {
    if (!byBatch.has(r.batch)) byBatch.set(r.batch, [])
    byBatch.get(r.batch)!.push(r)
  }

  const batchSummaries: Record<string, any> = {}
  for (const [batch, list] of byBatch.entries()) {
    const byPair = new Map<number, MatchOutcomeRow[]>()
    for (const r of list) {
      if (!byPair.has(r.pairIndex)) byPair.set(r.pairIndex, [])
      byPair.get(r.pairIndex)!.push(r)
    }

    const totalGoals = list.map(r => r.scoreHome + r.scoreAway)
    const totalShots = list.map(r => r.shotsHome + r.shotsAway)
    const totalOnTarget = list.map(r => r.onTargetHome + r.onTargetAway)
    const totalXg = list.map(r => r.xgHome + r.xgAway)
    const totalPasses = list.map(r => r.passesHome + r.passesAway)
    const totalPassOk = list.map(r => r.passOkHome + r.passOkAway)

    // Home vs Away across pairs (for mirror & real_swapped)
    const pairHomeGD: number[] = []
    const pairHomeWin: number[] = []
    const pairAwayWin: number[] = []
    const pairHomeMinusAwayWin: number[] = []
    const pairTeamADeltaGD: number[] = []
    const pairTeamAWin: number[] = []
    const pairTeamAPossDiff: number[] = []
    const pairTeamAPassAccDiff: number[] = []
    const pairTeamAShotsDiff: number[] = []

    // Skill tracking for skill batches
    let skillCondSum = 0, skillAppSum = 0, skillMinSum = 0, skillCarrierMatchCount = 0

    for (const pRows of byPair.values()) {
      const r0 = pRows.find(x => x.leg === 0)
      const r1 = pRows.find(x => x.leg === 1)
      if (!r0 || !r1) continue

      const gdH0 = r0.scoreHome - r0.scoreAway
      const gdH1 = r1.scoreHome - r1.scoreAway
      pairHomeGD.push((gdH0 + gdH1) / 2)

      const hw0 = r0.scoreHome > r0.scoreAway ? 1 : 0
      const aw0 = r0.scoreHome < r0.scoreAway ? 1 : 0
      const hw1 = r1.scoreHome > r1.scoreAway ? 1 : 0
      const aw1 = r1.scoreHome < r1.scoreAway ? 1 : 0
      pairHomeWin.push((hw0 + hw1) / 2)
      pairAwayWin.push((aw0 + aw1) / 2)
      pairHomeMinusAwayWin.push(((hw0 - aw0) + (hw1 - aw1)) / 2)

      // Team A = home in leg 0, away in leg 1
      const gdA0 = r0.scoreHome - r0.scoreAway
      const gdA1 = r1.scoreAway - r1.scoreHome
      pairTeamADeltaGD.push((gdA0 + gdA1) / 2)
      const winA0 = r0.scoreHome > r0.scoreAway ? 1 : r0.scoreHome === r0.scoreAway ? 0.5 : 0
      const winA1 = r1.scoreAway > r1.scoreHome ? 1 : r1.scoreAway === r1.scoreHome ? 0.5 : 0
      pairTeamAWin.push((winA0 + winA1) / 2)
      pairTeamAPossDiff.push(((r0.possHome - (100 - r0.possHome)) + ((100 - r1.possHome) - r1.possHome)) / 2)
      const pAccA0 = r0.passOkHome / Math.max(1, r0.passesHome) - r0.passOkAway / Math.max(1, r0.passesAway)
      const pAccA1 = r1.passOkAway / Math.max(1, r1.passesAway) - r1.passOkHome / Math.max(1, r1.passesHome)
      pairTeamAPassAccDiff.push((pAccA0 + pAccA1) / 2 * 100)
      pairTeamAShotsDiff.push(((r0.shotsHome - r0.shotsAway) + (r1.shotsAway - r1.shotsHome)) / 2)

      for (const [row, isHomeA] of [[r0, true], [r1, false]] as const) {
        if (!row.skillWatch) continue
        for (const sw of Object.values(row.skillWatch)) {
          skillCondSum += isHomeA ? sw.homeCond : sw.awayCond
          skillAppSum += isHomeA ? sw.homeApp : sw.awayApp
          skillMinSum += isHomeA ? sw.homeMin : sw.awayMin
          skillCarrierMatchCount++
        }
      }
    }

    const n = list.length
    const hw = list.filter(r => r.scoreHome > r.scoreAway).length
    const dr = list.filter(r => r.scoreHome === r.scoreAway).length
    const aw = list.filter(r => r.scoreHome < r.scoreAway).length
    const saves = list.reduce((s, r) => s + r.gkSaves, 0)
    const holdSaves = list.reduce((s, r) => s + r.gkHoldSaves, 0)
    const claims = list.reduce((s, r) => s + r.gkClaims, 0)
    const conceded = list.reduce((s, r) => s + r.gkConceded, 0)
    const xgConceded = list.reduce((s, r) => s + r.gkXgConceded, 0)
    const gkRatingSum = list.reduce((s, r) => s + r.gkRatingSum, 0)
    const gkCount = list.reduce((s, r) => s + r.gkCount, 0)
    const outRatingSum = list.reduce((s, r) => s + r.outRatingSum, 0)
    const outCount = list.reduce((s, r) => s + r.outCount, 0)
    const stamList = list.filter(r => r.staminaEndOutMean > 0).map(r => r.staminaEndOutMean)

    const passSum = totalPasses.reduce((a, b) => a + b, 0)
    const passOkSum = totalPassOk.reduce((a, b) => a + b, 0)

    batchSummaries[batch] = {
      matches: n,
      pairs: byPair.size,
      goals: statsCI(totalGoals),
      shots: statsCI(totalShots),
      onTarget: statsCI(totalOnTarget),
      teamXg: statsCI(totalXg),
      passesMean: +(passSum / n).toFixed(1),
      passAccPct: +(passOkSum / Math.max(1, passSum) * 100).toFixed(2),
      tacklesMean: +(list.reduce((s, r) => s + r.tacklesHome + r.tacklesAway, 0) / n).toFixed(2),
      interceptionsMean: +(list.reduce((s, r) => s + r.interceptionsHome + r.interceptionsAway, 0) / n).toFixed(2),
      foulsMean: +(list.reduce((s, r) => s + r.foulsHome + r.foulsAway, 0) / n).toFixed(2),
      cornersMean: +(list.reduce((s, r) => s + r.cornersHome + r.cornersAway, 0) / n).toFixed(2),
      homeWinPct: +(hw / n * 100).toFixed(1),
      drawPct: +(dr / n * 100).toFixed(1),
      awayWinPct: +(aw / n * 100).toFixed(1),
      pairedHomeGD: statsCI(pairHomeGD),
      pairedHomeWinPct: statsCI(pairHomeWin.map(v => v * 100)),
      pairedAwayWinPct: statsCI(pairAwayWin.map(v => v * 100)),
      pairedHomeMinusAwayWinPp: statsCI(pairHomeMinusAwayWin.map(v => v * 100)),
      pairedTeamA_GD: statsCI(pairTeamADeltaGD),
      pairedTeamA_WinPct: statsCI(pairTeamAWin.map(v => v * 100)),
      pairedTeamA_PossDiff: statsCI(pairTeamAPossDiff),
      pairedTeamA_PassAccDiffPp: statsCI(pairTeamAPassAccDiff),
      pairedTeamA_ShotsDiff: statsCI(pairTeamAShotsDiff),
      goalkeeper: {
        savesTotal: saves,
        holdSaves,
        holdPctOfSaves: saves ? +(holdSaves / saves * 100).toFixed(2) : 0,
        claimsTotal: claims,
        concededTotal: conceded,
        xgConcededTotal: +xgConceded.toFixed(2),
        xgConcededRatio: +(xgConceded / Math.max(1, conceded)).toFixed(3),
        avgRating: gkCount ? +(gkRatingSum / gkCount).toFixed(3) : 0,
        outfieldAvgRating: outCount ? +(outRatingSum / outCount).toFixed(3) : 0,
      },
      outfieldFull90StaminaMean: stamList.length ? +(stamList.reduce((a, b) => a + b, 0) / stamList.length).toFixed(1) : null,
      ...(skillCarrierMatchCount > 0 ? {
        skillStats: {
          carrierMatches: skillCarrierMatchCount,
          condPerMatch: +(skillCondSum / skillCarrierMatchCount).toFixed(2),
          appPerMatch: +(skillAppSum / skillCarrierMatchCount).toFixed(2),
          carrierMinutesMean: +(skillMinSum / skillCarrierMatchCount).toFixed(1),
        },
      } : {}),
    }
  }

  const meta = {
    schema: 1,
    generatedAt: new Date().toISOString(),
    durationSec: Number(((Date.now() - started) / 1000).toFixed(1)),
    git: gitStatusInfo(),
    node: process.version,
    cpusAvailable: os.cpus().length,
    workersUsed: workers,
    pairsPerBatch: pairs,
    matchesPerBatch: pairs * 2,
    durationSeconds: LOGIC_MATCH_SECONDS,
    pitch: makeGamePitch(LOGIC_MATCH_SECONDS),
    currentGameRules: GAME_RULES,
    mirrorRatingProtocol: 'all 18 outfield & 4 GK attrs set to exact matchAttrRating = 65.0 via storageForMatchRating (main=975, hidden=18.5714); +25 attr = 90.0 matchAttrRating (main=1350, hidden=30.0)',
    realSampleIndices: realPickIndices,
  }

  const reportData = { meta, snapshotAudit: audit.summary, batches: batchSummaries }
  fs.writeFileSync(path.join(outDir, 'summary.json'), JSON.stringify(reportData, null, 2) + '\n')

  // Write human-readable report.md
  const md = formatReport(reportData)
  fs.writeFileSync(path.join(outDir, 'report.md'), md)
  console.log(`[Batch 0] 完成！耗时 ${meta.durationSec}s，输出目录: ${path.relative(repoRoot, outDir)}`)
}

function fmtCI(ci: { mean: number; ci95: [number, number] }, digits = 2, suffix = ''): string {
  return `${ci.mean.toFixed(digits)}${suffix} [${ci.ci95[0].toFixed(digits)}, ${ci.ci95[1].toFixed(digits)}]`
}

function formatReport(data: any): string {
  const { meta, snapshotAudit, batches } = data
  const lines: string[] = [
    `# Batch 0 可复现基线与快照审计报告`,
    ``,
    `- **生成时间**：${meta.generatedAt}`,
    `- **代码提交**：\`${meta.git.commit}\`（工作区未提交改动：${meta.git.dirtyFiles.length ? meta.git.dirtyFiles.join(', ') : '无'}）`,
    `- **规则快照**：\`${JSON.stringify(meta.currentGameRules)}\``,
    `- **场地与时长**：${meta.pitch.L}×${meta.pitch.W}m，\`durationSeconds = ${meta.durationSeconds}\``,
    `- **配对规模**：每组 ${meta.pairsPerBatch} 对（${meta.matchesPerBatch} 场），95% 置信区间基于配对样本 t 分布`,
    ``,
    `## 1. 732 场快照分层审计（含门将与技能埋点核验）`,
    ``,
    `| 分层 | 场数 | 场均进球 | 射门 / 射正 | 传球 (成功率) | 抢断 / 拦截 | 点球/场 | 主/平/客胜率 | 近CA(\|dCA\|<=50)主/客 | 门将抱稳(\`hold/save\`) | 门将\`xgConceded/丢球\` | 门将/外场均分 |`,
    `|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|`,
  ]
  for (const k of ['pes_noFP', 'pes_withFP', 'pes_all', 'abs_v2']) {
    const s = snapshotAudit[k]
    if (!s) continue
    lines.push(`| ${k} | ${s.n} | ${s.goalsPerMatch.toFixed(2)} | ${s.shotsPerMatch.toFixed(1)} / ${s.onTargetPerMatch.toFixed(1)} | ${s.passesPerMatch.toFixed(0)} (${s.passAccPct.toFixed(1)}%) | ${s.tacklesPerMatch.toFixed(1)} / ${s.interceptionsPerMatch.toFixed(1)} | ${s.penaltiesPerMatch.toFixed(2)} | ${s.homeWinPct}/${s.drawPct}/${s.awayWinPct}% | ${s.closeCA.homeWinPct}/${s.closeCA.awayWinPct}% (n=${s.closeCA.n}) | ${s.goalkeeper.holdPctOfSaves}% (${s.goalkeeper.holdSaves}/${s.goalkeeper.savesTotal}) | ${s.goalkeeper.xgConcededRatio} (${s.goalkeeper.xgConcededTotal}/${s.goalkeeper.concededTotal}) | ${s.goalkeeper.avgRating.toFixed(2)} / ${s.goalkeeper.outfieldAvgRating.toFixed(2)} |`)
  }

  lines.push(``, `## 2. PES 2D 与抽象引擎配对基线（均值与 95% CI）`, ``)
  lines.push(`| 组别 | 场数 | 场均总进球 [95% CI] | 场均总射门 [95% CI] | 主队净胜球 [95% CI] | 主胜−客胜(pp) [95% CI] | 主/平/客胜率 | 门将抱稳(\`hold/save\`) | 门将均分/外场 |`)
  lines.push(`|---|---:|---:|---:|---:|---:|---:|---:|---:|`)
  for (const k of ['pes_mirror65_snap_noFP', 'pes_mirror65_snap_FP', 'pes_mirror65_cur_st0', 'pes_mirror65_cur_st25', 'pes_real_swapped', 'abs_mirror65_st0', 'abs_mirror65_st25', 'abs_real_swapped']) {
    const b = batches[k]
    if (!b) continue
    lines.push(`| ${k} | ${b.matches} | ${fmtCI(b.goals, 2)} | ${fmtCI(b.shots, 1)} | ${fmtCI(b.pairedHomeGD, 2)} | ${fmtCI(b.pairedHomeMinusAwayWinPp, 1)} | ${b.homeWinPct}/${b.drawPct}/${b.awayWinPct}% | ${b.goalkeeper.holdPctOfSaves}% | ${b.goalkeeper.avgRating.toFixed(2)}/${b.goalkeeper.outfieldAvgRating.toFixed(2)} |`)
  }

  lines.push(``, `## 3. 单属性 +25 比赛评分因果基线（换边配对，A队+25 vs B队65）`, ``)
  lines.push(`| 属性 | 配对数 | A−B 净胜球 [95% CI] | A 胜率% [95% CI] | 射门差 [95% CI] | 控球差% [95% CI] | 传球成功率差(pp) [95% CI] |`)
  lines.push(`|---|---:|---:|---:|---:|---:|---:|`)
  for (const attr of ['vision', 'offBall', 'agility', 'passing', 'tackling']) {
    const b = batches[`pes_attr_${attr}_p25`]
    if (!b) continue
    lines.push(`| ${attr} (+25) | ${b.pairs} | ${fmtCI(b.pairedTeamA_GD, 2)} | ${fmtCI(b.pairedTeamA_WinPct, 1, '%')} | ${fmtCI(b.pairedTeamA_ShotsDiff, 2)} | ${fmtCI(b.pairedTeamA_PossDiff, 2, '%')} | ${fmtCI(b.pairedTeamA_PassAccDiffPp, 2)} |`)
  }

  lines.push(``, `## 4. 关键技能定向基线（金色，换边配对，A队携带 vs B队无技能）`, ``)
  lines.push(`| 技能 | 配对数 | A−B 净胜球 [95% CI] | A 胜率% [95% CI] | 条件触发/场 | 实际应用/场 | 携带总分钟/场 |`)
  lines.push(`|---|---:|---:|---:|---:|---:|---:|`)
  for (const sid of ['gk_high_ball', 'wing_cross', 'through_ball', 'box_hunter', 'sweeper']) {
    const b = batches[`pes_skill_${sid}`]
    if (!b) continue
    lines.push(`| ${sid} | ${b.pairs} | ${fmtCI(b.pairedTeamA_GD, 2)} | ${fmtCI(b.pairedTeamA_WinPct, 1, '%')} | ${b.skillStats?.condPerMatch ?? 0} | ${b.skillStats?.appPerMatch ?? 0} | ${b.skillStats?.carrierMinutesMean ?? 0} |`)
  }
  lines.push(``)
  return lines.join('\n')
}

if (!process.argv.includes('--child')) {
  await runParent()
}

