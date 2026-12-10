/**
 * 综合平衡更新 v2（Batch 1 + Batch 2 + Batch 3）配对验证脚本。
 *
 * 用法（遵循 AGENTS.md CPU 预算）：
 *   taskset -c 0-3 npx tsx scripts/rebalance-verify-v2.ts --pairs 10 --workers 4 --out-dir analysis/rebalance-v2-probe
 *   taskset -c 0-3 npx tsx scripts/rebalance-verify-v2.ts --pairs 30 --workers 4 --out-dir analysis/rebalance-v2-final
 */
import { execSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { FORMATIONS } from '../src/game/data/formations.ts'
import { MatchEngine } from '../src/game/match/engine.ts'
import { createMatchRecord, playersAtPerformance, teamInputFromAI } from '../src/game/match/setup.ts'
import { LOGIC_MATCH_SECONDS } from '../src/game/match/time.ts'
import type { MatchEnvironment } from '../src/game/match/environment.ts'
import type { MatchTeamInput } from '../src/game/match/types.ts'
import { baselineTeams } from '../src/game/pes/baseline.ts'
import { PesGame } from '../src/game/pes/game.ts'
import { GAME_RULES, makeGamePitch } from '../src/game/pes/spec.ts'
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
import { ALL_ATTRIBUTES, GK_ATTRIBUTES, type AttrKey, type SkillId, type TraitId } from '../src/game/types.ts'
import type { LockedTeam, MatchJob } from '../server/match-job.ts'

const self = fileURLToPath(import.meta.url)
const repoRoot = path.resolve(path.dirname(self), '..')
const snapshotFile = path.join(repoRoot, '.analysis/fm-balance-snapshot-20261207/recent-matches/league-and-cup-jobs.jsonl')
const batch0SummaryFile = path.join(repoRoot, 'analysis/rebalance-batch0/summary.json')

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
    for (const k of ALL_ATTRIBUTES) p.attrs[k] = storageForMatchRating(k, 65, isGk)
  }
  return team
}

function buildFormationMirror65(id: string, name: string, formationId: '4-1-4-1' | '4-4-2'): MatchTeamInput {
  const team = buildMirrorTeam65(id, name, 0)
  const form = FORMATIONS[formationId]
  team.formationId = formationId
  team.tactics = { ...form.defaultTactics }
  team.starters = team.starters.map((s, idx) => {
    const slot = form.slots[idx]
    const p = s.player
    const isGk = slot.position === 'GK'
    p.positions = { GK: isGk ? 100 : 0, CB: slot.position === 'CB' ? 100 : 0, CM: slot.position === 'CM' ? 100 : 0, W: slot.position === 'W' ? 100 : 0, ST: slot.position === 'ST' ? 100 : 0 }
    delete p.detailedPosition
    for (const k of ALL_ATTRIBUTES) p.attrs[k] = storageForMatchRating(k, 65, isGk)
    return { player: p, role: slot.defaultRole, slotId: slot.id }
  })
  return team
}

function applyAttrMatchDelta(team: MatchTeamInput, attr: AttrKey, delta: number): void {
  for (const s of team.starters) {
    const isGk = s.slotId === 'gk' || s.player.positions.GK > 0
    if (isGk) continue
    s.player.attrs[attr] = storageForMatchRating(attr, 65 + delta, false)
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

type TaskSpec = {
  batch: string
  pairIndex: number
  leg: 0 | 1
  seed: number
  engine: 'pes' | 'abs'
  kind: 'mirror65' | 'attr' | 'skill' | 'real' | 'tactics_short_vs_direct' | 'formation_4141_vs_442'
  stHome?: number
  stAway?: number
  attr?: AttrKey
  delta?: number
  skill?: SkillId
  skillTarget?: 'gk' | 'winger' | 'mid' | 'forward' | 'def'
  realJobIndex?: number
}

type Row = {
  batch: string
  pairIndex: number
  leg: 0 | 1
  seed: number
  scoreHome: number
  scoreAway: number
  shotsHome: number
  shotsAway: number
  onTargetHome: number
  onTargetAway: number
  passesHome: number
  passesAway: number
  passOkHome: number
  passOkAway: number
  tacklesHome: number
  tacklesAway: number
  penalties: number
  possHome: number
  gkConceded: number
  gkXgConceded: number
  gkRatingSum: number
  gkCount: number
  outRatingSum: number
  outCount: number
  fwdStamSum: number
  fwdStamN: number
  midStamSum: number
  midStamN: number
  defStamSum: number
  defStamN: number
  skillCondA: number
  skillAppA: number
}

let cachedJobs: { input: MatchJob }[] | null = null
function getRealJobs() {
  if (!cachedJobs) cachedJobs = fs.readFileSync(snapshotFile, 'utf8').trim().split('\n').map(l => JSON.parse(l))
  return cachedJobs
}

function runOne(task: TaskSpec): Row {
  let home: MatchTeamInput
  let away: MatchTeamInput
  let env: MatchEnvironment | undefined
  if (task.kind === 'mirror65') {
    home = buildMirrorTeam65('home', 'H', task.stHome ?? 0)
    away = buildMirrorTeam65('away', 'A', task.stAway ?? 0)
  } else if (task.kind === 'attr') {
    const teamA = buildMirrorTeam65('teamA', 'A', 0)
    const teamB = buildMirrorTeam65('teamB', 'B', 0)
    applyAttrMatchDelta(teamA, task.attr!, task.delta!)
    home = task.leg === 0 ? teamA : teamB
    away = task.leg === 0 ? teamB : teamA
  } else if (task.kind === 'skill') {
    const teamA = buildMirrorTeam65('teamA', 'A', 0)
    const teamB = buildMirrorTeam65('teamB', 'B', 0)
    applySkillToPositions(teamA, task.skill!, task.skillTarget!)
    home = task.leg === 0 ? teamA : teamB
    away = task.leg === 0 ? teamB : teamA
  } else if (task.kind === 'tactics_short_vs_direct') {
    const teamShort = buildMirrorTeam65('short', 'Short', 0)
    const teamDirect = buildMirrorTeam65('direct', 'Direct', 0)
    teamShort.tactics = { ...teamShort.tactics, passing: 'short', line: 'mid', press: 'mid' }
    teamDirect.tactics = { ...teamDirect.tactics, passing: 'direct', line: 'high', press: 'high' }
    home = task.leg === 0 ? teamShort : teamDirect
    away = task.leg === 0 ? teamDirect : teamShort
  } else if (task.kind === 'formation_4141_vs_442') {
    const team4141 = buildFormationMirror65('f4141', '4-1-4-1', '4-1-4-1')
    const team442 = buildFormationMirror65('f442', '4-4-2', '4-4-2')
    team4141.tactics = { ...team442.tactics }
    home = task.leg === 0 ? team4141 : team442
    away = task.leg === 0 ? team442 : team4141
  } else {
    const job = getRealJobs()[task.realJobIndex!].input
    const origH = lockedToTeamInput(job.home, job)
    const origA = lockedToTeamInput(job.away, job)
    env = job.environment
    home = task.leg === 0 ? origH : origA
    away = task.leg === 0 ? origA : origH
    if (home.weatherStage && home.weatherStage > 0) home.weatherHomeAdvantage = true
    else delete home.weatherHomeAdvantage
    delete away.weatherHomeAdvantage
  }

  let st: any
  if (task.engine === 'pes') {
    const g = new PesGame({
      seed: task.seed, home, away, knockout: false, durationSeconds: LOGIC_MATCH_SECONDS, offside: true, noInjuries: true,
      ...(env ? { environment: env } : {}),
      rules: { ...GAME_RULES },
    })
    st = g.run()
  } else {
    const e = new MatchEngine({
      seed: task.seed, home, away, knockout: false, durationSeconds: LOGIC_MATCH_SECONDS, offside: true, noInjuries: true,
      ...(env ? { environment: env } : {}),
      recordPlayback: false, rulesVersion: 2, keeperOnTargetXg: true, homeAtmosphereScale: 0.5, rebalanceV2: true, normalShotGoalBase: 0.28,
    })
    st = e.simulate()
  }

  const rec = createMatchRecord(
    { season: { index: 4 }, lineup: { formationId: home.formationId, tactics: home.tactics, starters: home.starters.map(s => ({ playerId: s.player.id, role: s.role, slotId: s.slotId })), bench: home.bench.map(p => p.id) } },
    st,
    { isLeague: true, homeAway: 'home', opponentId: away.id, opponentName: away.name, seed: task.seed },
  )

  let gkConceded = 0, gkXgConceded = 0, gkRatingSum = 0, gkCount = 0
  let outRatingSum = 0, outCount = 0
  let fwdStamSum = 0, fwdStamN = 0, midStamSum = 0, midStamN = 0, defStamSum = 0, defStamN = 0
  const penalties = (st.log || []).filter((ev: any) => ev.type === 'penalty').length

  for (const ps of rec.playerStats || []) {
    if (ps.position === 'GK') {
      gkConceded += ps.goalsConceded || 0
      gkXgConceded += ps.xgConceded || 0
      if (typeof ps.rating === 'number') { gkRatingSum += ps.rating; gkCount++ }
    } else if ((ps.minutes || 0) >= 45) {
      if (typeof ps.rating === 'number') { outRatingSum += ps.rating; outCount++ }
      if (ps.onMinute === 0 && ps.offMinute === 90 && typeof ps.staminaLeft === 'number') {
        const pos = ps.position || ''
        if (['CF', 'SS', 'LWF', 'RWF', 'AMF', 'ST'].includes(pos)) { fwdStamSum += ps.staminaLeft; fwdStamN++ }
        else if (['CMF', 'DMF', 'LMF', 'RMF', 'CM', 'W'].includes(pos)) { midStamSum += ps.staminaLeft; midStamN++ }
        else { defStamSum += ps.staminaLeft; defStamN++ }
      }
    }
  }

  let skillCondA = 0, skillAppA = 0
  if (task.skill) {
    const sideA = task.leg === 0 ? 'home' : 'away'
    for (const ss of rec.skillStats || []) {
      if (ss.skillId === task.skill && ss.side === sideA) {
        skillCondA += ss.conditions || 0
        skillAppA += ss.applied || 0
      }
    }
  }

  return {
    batch: task.batch, pairIndex: task.pairIndex, leg: task.leg, seed: task.seed,
    scoreHome: rec.score.home, scoreAway: rec.score.away,
    shotsHome: rec.stats.home.shots, shotsAway: rec.stats.away.shots,
    onTargetHome: rec.stats.home.shotsOnTarget, onTargetAway: rec.stats.away.shotsOnTarget,
    passesHome: rec.stats.home.passes, passesAway: rec.stats.away.passes,
    passOkHome: rec.stats.home.passesCompleted, passOkAway: rec.stats.away.passesCompleted,
    tacklesHome: rec.stats.home.tackles, tacklesAway: rec.stats.away.tackles,
    penalties, possHome: rec.stats.home.possession,
    gkConceded, gkXgConceded, gkRatingSum, gkCount, outRatingSum, outCount,
    fwdStamSum, fwdStamN, midStamSum, midStamN, defStamSum, defStamN,
    skillCondA, skillAppA,
  }
}

if (process.argv.includes('--child')) {
  const tasks = JSON.parse(fs.readFileSync(argValue('child-in')!, 'utf8')) as TaskSpec[]
  const out: Row[] = []
  for (let i = 0; i < tasks.length; i++) {
    out.push(runOne(tasks[i]))
    if ((i + 1) % 30 === 0 || i + 1 === tasks.length) process.stderr.write(`  [v2-worker] ${i + 1}/${tasks.length}\n`)
  }
  fs.writeFileSync(argValue('child-out')!, JSON.stringify(out))
  process.exit(0)
}

const T95: Record<number, number> = {
  1: 12.706, 2: 4.303, 3: 3.182, 4: 2.776, 5: 2.571, 6: 2.447, 7: 2.365, 8: 2.306, 9: 2.262, 10: 2.228,
  11: 2.201, 12: 2.179, 13: 2.160, 14: 2.145, 15: 2.131, 16: 2.120, 17: 2.110, 18: 2.101, 19: 2.093, 20: 2.086,
  21: 2.080, 22: 2.074, 23: 2.069, 24: 2.064, 25: 2.060, 26: 2.056, 27: 2.052, 28: 2.048, 29: 2.045, 30: 2.042,
}
function ci95(vals: number[]) {
  const n = vals.length
  const mean = vals.reduce((a, b) => a + b, 0) / Math.max(1, n)
  const sd = n > 1 ? Math.sqrt(vals.reduce((s, v) => s + (v - mean) ** 2, 0) / (n - 1)) : 0
  const half = (T95[n - 1] ?? 1.96) * sd / Math.sqrt(Math.max(1, n))
  return { n, mean: +mean.toFixed(3), ci95: [+(mean - half).toFixed(3), +(mean + half).toFixed(3)] as [number, number] }
}

async function main() {
  const started = Date.now()
  const pairs = intOption('pairs', 10)
  const maxW = Math.max(1, Math.floor(os.cpus().length / 2))
  const workers = Math.min(maxW, intOption('workers', Math.min(4, maxW)))
  const outDir = path.resolve(repoRoot, argValue('out-dir') || 'analysis/rebalance-v2-probe')
  fs.mkdirSync(outDir, { recursive: true })

  const realIndices = (JSON.parse(fs.readFileSync(batch0SummaryFile, 'utf8')).meta.realSampleIndices as number[]).slice(0, pairs)
  const tasks: TaskSpec[] = []
  const baseSeed = 800000

  const addMirror = (batch: string, engine: 'pes' | 'abs', stH: number, stA: number, bIdx: number) => {
    for (let p = 0; p < pairs; p++) {
      const s = baseSeed + bIdx * 10000 + p * 100
      tasks.push({ batch, pairIndex: p, leg: 0, seed: s, engine, kind: 'mirror65', stHome: stH, stAway: stA })
      tasks.push({ batch, pairIndex: p, leg: 1, seed: s + 1, engine, kind: 'mirror65', stHome: stH, stAway: stA })
    }
  }
  addMirror('pes_mirror65_st0', 'pes', 0, 0, 3)
  addMirror('pes_mirror65_st25', 'pes', 25, 25, 4)
  for (let p = 0; p < pairs; p++) {
    const s = baseSeed + 5 * 10000 + p * 100
    tasks.push({ batch: 'pes_real_swapped', pairIndex: p, leg: 0, seed: s, engine: 'pes', kind: 'real', realJobIndex: realIndices[p] })
    tasks.push({ batch: 'pes_real_swapped', pairIndex: p, leg: 1, seed: s, engine: 'pes', kind: 'real', realJobIndex: realIndices[p] })
  }
  addMirror('abs_mirror65_st0', 'abs', 0, 0, 6)
  addMirror('abs_mirror65_st25', 'abs', 25, 25, 7)
  for (let p = 0; p < pairs; p++) {
    const s = baseSeed + 8 * 10000 + p * 100
    tasks.push({ batch: 'abs_real_swapped', pairIndex: p, leg: 0, seed: s, engine: 'abs', kind: 'real', realJobIndex: realIndices[p] })
    tasks.push({ batch: 'abs_real_swapped', pairIndex: p, leg: 1, seed: s, engine: 'abs', kind: 'real', realJobIndex: realIndices[p] })
  }
  for (let p = 0; p < pairs; p++) {
    const s = baseSeed + 9 * 10000 + p * 100
    tasks.push({ batch: 'pes_short_vs_direct', pairIndex: p, leg: 0, seed: s, engine: 'pes', kind: 'tactics_short_vs_direct' })
    tasks.push({ batch: 'pes_short_vs_direct', pairIndex: p, leg: 1, seed: s, engine: 'pes', kind: 'tactics_short_vs_direct' })
  }
  for (let p = 0; p < pairs; p++) {
    const s = baseSeed + 19 * 10000 + p * 100
    tasks.push({ batch: 'pes_4141_vs_442', pairIndex: p, leg: 0, seed: s, engine: 'pes', kind: 'formation_4141_vs_442' })
    tasks.push({ batch: 'pes_4141_vs_442', pairIndex: p, leg: 1, seed: s, engine: 'pes', kind: 'formation_4141_vs_442' })
  }
  ;(['vision', 'offBall', 'agility', 'passing', 'tackling'] as AttrKey[]).forEach((attr, idx) => {
    for (let p = 0; p < pairs; p++) {
      const s = baseSeed + (10 + idx) * 10000 + p * 100
      tasks.push({ batch: `pes_attr_${attr}`, pairIndex: p, leg: 0, seed: s, engine: 'pes', kind: 'attr', attr, delta: 25 })
      tasks.push({ batch: `pes_attr_${attr}`, pairIndex: p, leg: 1, seed: s, engine: 'pes', kind: 'attr', attr, delta: 25 })
    }
  })
  const skills: { skill: SkillId; target: TaskSpec['skillTarget'] }[] = [
    { skill: 'gk_high_ball', target: 'gk' },
    { skill: 'wing_cross', target: 'winger' },
    { skill: 'through_ball', target: 'mid' },
    { skill: 'box_hunter', target: 'forward' },
    { skill: 'sweeper', target: 'def' },
    { skill: 'lg_vision_master', target: 'mid' },
    { skill: 'lg_off_ball_iq', target: 'forward' },
  ]
  skills.forEach((st, idx) => {
    for (let p = 0; p < pairs; p++) {
      const s = baseSeed + (20 + idx) * 10000 + p * 100
      tasks.push({ batch: `pes_skill_${st.skill}`, pairIndex: p, leg: 0, seed: s, engine: 'pes', kind: 'skill', skill: st.skill, skillTarget: st.target })
      tasks.push({ batch: `pes_skill_${st.skill}`, pairIndex: p, leg: 1, seed: s, engine: 'pes', kind: 'skill', skill: st.skill, skillTarget: st.target })
    }
  })

  console.log(`[Rebalance V2] 共 ${tasks.length} 场（pairs=${pairs}, workers=${workers}）...`)
  const tmpDir = path.join(outDir, '.tmp')
  fs.mkdirSync(tmpDir, { recursive: true })
  const chunks: TaskSpec[][] = Array.from({ length: workers }, () => [])
  tasks.forEach((t, i) => chunks[i % workers].push(t))
  const outputs = await Promise.all(chunks.filter(c => c.length > 0).map((chunk, idx) => new Promise<Row[]>((resolve, reject) => {
    const inF = path.join(tmpDir, `in-${idx}.json`)
    const outF = path.join(tmpDir, `out-${idx}.json`)
    fs.writeFileSync(inF, JSON.stringify(chunk))
    const child = spawn(process.execPath, [...process.execArgv, self, '--child', '--child-in', inF, '--child-out', outF], { cwd: repoRoot, stdio: 'inherit' })
    child.on('error', reject)
    child.on('close', code => code === 0 ? resolve(JSON.parse(fs.readFileSync(outF, 'utf8'))) : reject(new Error(`child ${idx} exit ${code}`)))
  })))
  fs.rmSync(tmpDir, { recursive: true, force: true })
  const rows = outputs.flat()
  fs.writeFileSync(path.join(outDir, 'matches.jsonl'), rows.map(r => JSON.stringify(r)).join('\n') + '\n')

  const byBatch = new Map<string, Row[]>()
  for (const r of rows) {
    if (!byBatch.has(r.batch)) byBatch.set(r.batch, [])
    byBatch.get(r.batch)!.push(r)
  }

  const summary: Record<string, any> = {}
  for (const [batch, list] of byBatch.entries()) {
    const byPair = new Map<number, Row[]>()
    for (const r of list) {
      if (!byPair.has(r.pairIndex)) byPair.set(r.pairIndex, [])
      byPair.get(r.pairIndex)!.push(r)
    }
    const pairGoals: number[] = [], pairShots: number[] = [], pairHomeGD: number[] = [], pairHminusA: number[] = []
    const pairTeamAGD: number[] = [], pairTeamAWin: number[] = [], pairTeamAPassPp: number[] = [], pairTeamAPoss: number[] = []
    for (const pr of byPair.values()) {
      const r0 = pr.find(x => x.leg === 0)!, r1 = pr.find(x => x.leg === 1)!
      pairGoals.push((r0.scoreHome + r0.scoreAway + r1.scoreHome + r1.scoreAway) / 2)
      pairShots.push((r0.shotsHome + r0.shotsAway + r1.shotsHome + r1.shotsAway) / 2)
      pairHomeGD.push((r0.scoreHome - r0.scoreAway + r1.scoreHome - r1.scoreAway) / 2)
      pairHminusA.push((Math.sign(r0.scoreHome - r0.scoreAway) + Math.sign(r1.scoreHome - r1.scoreAway)) / 2 * 100)
      const gdA = ((r0.scoreHome - r0.scoreAway) + (r1.scoreAway - r1.scoreHome)) / 2
      pairTeamAGD.push(gdA)
      const wA0 = r0.scoreHome > r0.scoreAway ? 1 : r0.scoreHome === r0.scoreAway ? 0.5 : 0
      const wA1 = r1.scoreAway > r1.scoreHome ? 1 : r1.scoreAway === r1.scoreHome ? 0.5 : 0
      pairTeamAWin.push((wA0 + wA1) / 2 * 100)
      const pa0 = r0.passOkHome / Math.max(1, r0.passesHome) - r0.passOkAway / Math.max(1, r0.passesAway)
      const pa1 = r1.passOkAway / Math.max(1, r1.passesAway) - r1.passOkHome / Math.max(1, r1.passesHome)
      pairTeamAPassPp.push((pa0 + pa1) / 2 * 100)
      pairTeamAPoss.push(((r0.possHome - (100 - r0.possHome)) + ((100 - r1.possHome) - r1.possHome)) / 2)
    }
    const n = list.length
    const hw = list.filter(r => r.scoreHome > r.scoreAway).length
    const dr = list.filter(r => r.scoreHome === r.scoreAway).length
    const aw = list.filter(r => r.scoreHome < r.scoreAway).length
    const gkConc = list.reduce((s, r) => s + r.gkConceded, 0)
    const gkXgc = list.reduce((s, r) => s + r.gkXgConceded, 0)
    const fwdN = list.reduce((s, r) => s + r.fwdStamN, 0)
    const midN = list.reduce((s, r) => s + r.midStamN, 0)
    const defN = list.reduce((s, r) => s + r.defStamN, 0)
    summary[batch] = {
      matches: n,
      goals: ci95(pairGoals),
      shots: ci95(pairShots),
      onTargetMean: +(list.reduce((s, r) => s + r.onTargetHome + r.onTargetAway, 0) / n).toFixed(1),
      tacklesMean: +(list.reduce((s, r) => s + r.tacklesHome + r.tacklesAway, 0) / n).toFixed(1),
      penaltiesPerMatch: +(list.reduce((s, r) => s + r.penalties, 0) / n).toFixed(3),
      homeWinPct: +(hw / n * 100).toFixed(1),
      drawPct: +(dr / n * 100).toFixed(1),
      awayWinPct: +(aw / n * 100).toFixed(1),
      homeGD: ci95(pairHomeGD),
      homeMinusAwayPp: ci95(pairHminusA),
      teamA_GD: ci95(pairTeamAGD),
      teamA_WinPct: ci95(pairTeamAWin),
      teamA_PassAccPp: ci95(pairTeamAPassPp),
      teamA_PossDiff: ci95(pairTeamAPoss),
      gkXgConcededRatio: +(gkXgc / Math.max(1, gkConc)).toFixed(3),
      gkAvgRating: +(list.reduce((s, r) => s + r.gkRatingSum, 0) / Math.max(1, list.reduce((s, r) => s + r.gkCount, 0))).toFixed(2),
      outAvgRating: +(list.reduce((s, r) => s + r.outRatingSum, 0) / Math.max(1, list.reduce((s, r) => s + r.outCount, 0))).toFixed(2),
      fwdStamMean: fwdN ? +(list.reduce((s, r) => s + r.fwdStamSum, 0) / fwdN).toFixed(1) : null,
      midStamMean: midN ? +(list.reduce((s, r) => s + r.midStamSum, 0) / midN).toFixed(1) : null,
      defStamMean: defN ? +(list.reduce((s, r) => s + r.defStamSum, 0) / defN).toFixed(1) : null,
      skillCondPerMatch: +(list.reduce((s, r) => s + r.skillCondA, 0) / n).toFixed(2),
      skillAppPerMatch: +(list.reduce((s, r) => s + r.skillAppA, 0) / n).toFixed(2),
    }
  }

  const commit = execSync('git rev-parse --short HEAD', { cwd: repoRoot }).toString().trim()
  const report = { meta: { commit, generatedAt: new Date().toISOString(), durationSec: +((Date.now() - started) / 1000).toFixed(1), pairs, pitch: makeGamePitch(LOGIC_MATCH_SECONDS), rules: GAME_RULES }, summary }
  fs.writeFileSync(path.join(outDir, 'summary.json'), JSON.stringify(report, null, 2) + '\n')

  console.log(`\n=== Rebalance V2 Summary (${report.meta.durationSec}s, pairs=${pairs}) ===`)
  for (const k of ['pes_mirror65_st0', 'pes_mirror65_st25', 'pes_real_swapped', 'abs_mirror65_st0', 'abs_mirror65_st25', 'abs_real_swapped', 'pes_short_vs_direct', 'pes_4141_vs_442']) {
    const s = summary[k]
    console.log(`${k.padEnd(22)} G=${s.goals.mean.toFixed(2)} Sh=${s.shots.mean.toFixed(1)} OnT=${s.onTargetMean} Tkl=${s.tacklesMean} Pen=${s.penaltiesPerMatch} H/D/A=${s.homeWinPct}/${s.drawPct}/${s.awayWinPct}% hGD=${s.homeGD.mean.toFixed(2)} (${s.homeMinusAwayPp.mean.toFixed(1)}pp) gkXgc/G=${s.gkXgConcededRatio} gkR=${s.gkAvgRating}/${s.outAvgRating} stam(F/M/D)=${s.fwdStamMean}/${s.midStamMean}/${s.defStamMean}`)
    if (k === 'pes_short_vs_direct') console.log(`  short_vs_direct: teamA(short) GD=${s.teamA_GD.mean.toFixed(2)} Win=${s.teamA_WinPct.mean.toFixed(1)}% PossDiff=${s.teamA_PossDiff.mean.toFixed(1)}%`)
    if (k === 'pes_4141_vs_442') console.log(`  4141_vs_442: teamA(4-1-4-1) GD=${s.teamA_GD.mean.toFixed(2)} Win=${s.teamA_WinPct.mean.toFixed(1)}% PossDiff=${s.teamA_PossDiff.mean.toFixed(1)}%`)
  }
  console.log('\n--- Single Attr (+25) ---')
  for (const attr of ['vision', 'offBall', 'agility', 'passing', 'tackling']) {
    const s = summary[`pes_attr_${attr}`]
    console.log(`  ${attr.padEnd(10)} GD=${s.teamA_GD.mean.toFixed(2)} [${s.teamA_GD.ci95[0].toFixed(2)}, ${s.teamA_GD.ci95[1].toFixed(2)}] Win=${s.teamA_WinPct.mean.toFixed(1)}% PassAcc=${s.teamA_PassAccPp.mean.toFixed(2)}pp Poss=${s.teamA_PossDiff.mean.toFixed(2)}%`)
  }
  console.log('\n--- Skills (Gold) ---')
  for (const { skill } of skills) {
    const s = summary[`pes_skill_${skill}`]
    console.log(`  ${skill.padEnd(18)} GD=${s.teamA_GD.mean.toFixed(2)} [${s.teamA_GD.ci95[0].toFixed(2)}, ${s.teamA_GD.ci95[1].toFixed(2)}] Win=${s.teamA_WinPct.mean.toFixed(1)}% cond/场=${s.skillCondPerMatch} app/场=${s.skillAppPerMatch}`)
  }
}

await main()
