/**
 * worker-systems 自检（只读）：验证 harness 的确定性、配对、口径与统计工具。
 *
 *   npx tsx scripts/s6-balance/systems-selftest.ts
 *
 * 覆盖：
 * 1. 同种子两次 → 比分/统计逐位一致（确定性）；
 * 2. 手工按 server/match-job.ts 构造的 MatchEngine 与 runner 逐位一致（口径）；
 * 3. 客队球员 id 加 `a:` 前缀后，聚合分布仍在噪声内（重复 sourceId 不产生方向性偏差）；
 * 4. 同一技能写两次不会翻倍生效（重复施加探针）；
 * 5. Holm / Wilson / bootstrap 统计工具数值自检；
 * 6. 两套引擎都能跑完并产出统计。
 */
import { MatchEngine } from '../../src/game/match/engine.ts'
import { teamInputFromLineup } from '../../src/game/match/setup.ts'
import { autoFillLineup } from '../../src/game/squad.ts'
import { LOGIC_MATCH_SECONDS } from '../../src/game/match/time.ts'
import { NEUTRAL_INSTRUCTIONS, type TacticalInstructionsV2 } from '../../src/game/pes/tactics.ts'
import type { Player, SkillId } from '../../src/game/types.ts'
import { baseRoster, buildInputs, buildTeam, runMatch, type EngineKind } from './systems-runner.ts'
import { holm, wilson, binomialTwoSided, bootstrapMeanCI } from './systems-stats.ts'

const NEUTRAL: TacticalInstructionsV2 = structuredClone(NEUTRAL_INSTRUCTIONS)
const roster = baseRoster()
const spec = (label: string) => ({
  label,
  formationId: '4-3-3' as const,
  instructions: structuredClone(NEUTRAL),
  tacticalStyle: 'blank' as const,
})

let failures = 0
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`)
  if (!ok) failures++
}

// 1) 确定性
const inputs = buildInputs(spec('a'), spec('b'), roster)
const first = runMatch('fast', inputs, 777001)
const second = runMatch('fast', inputs, 777001)
check(
  'determinism (fast)',
  first.score.home === second.score.home && first.score.away === second.score.away
    && first.stats.home.xg === second.stats.home.xg && first.events.passAttempts === second.events.passAttempts,
  `score ${first.score.home}-${first.score.away}`,
)

// 2) 手工 match-job 口径一致
const manualRoster = structuredClone(roster)
const manualInput = (label: string) => teamInputFromLineup(
  manualRoster,
  { ...autoFillLineup(manualRoster, '4-3-3', undefined), tacticalInstructions: structuredClone(NEUTRAL), tacticalStyle: 'blank' },
  { id: label, name: label, color: '#000', accent: '#fff' },
  { tacticsStage: 25 },
)
const manual = new MatchEngine({
  seed: 424242,
  home: structuredClone(manualInput('h')),
  away: structuredClone(manualInput('a')),
  knockout: false,
  durationSeconds: LOGIC_MATCH_SECONDS,
  offside: true,
  noInjuries: true,
  recordPlayback: false,
  rulesVersion: 2,
  keeperOnTargetXg: true,
  homeAtmosphereScale: 0.5,
  rebalanceV2: true,
  normalShotGoalBase: 0.28,
})
const manualState = manual.simulate()
const runner = runMatch('fast', buildInputs(spec('h'), spec('a'), roster), 424242)
check(
  'match-job parity (fast)',
  manualState.score.home === runner.score.home && manualState.score.away === runner.score.away
    && manualState.stats.home.xg === runner.stats.home.xg
    && manualState.stats.away.passes === runner.stats.away.passes,
  `manual ${manualState.score.home}-${manualState.score.away} vs runner ${runner.score.home}-${runner.score.away}`,
)

// 3) 客队 id 前缀不改变分布（只改变随机流）
function prefixed(players: Player[]): Player[] {
  return players.map((player) => ({ ...player, id: `a:${player.id}` }))
}
function sample(usePrefix: boolean, n: number) {
  let wins = 0
  let draws = 0
  let losses = 0
  let goalsFor = 0
  let goalsAgainst = 0
  for (let i = 0; i < n; i++) {
    const awaySpec = spec('b')
    const awayRoster = usePrefix ? prefixed(roster) : roster
    const pair = { home: buildTeam(spec('a'), 'home', roster), away: buildTeam(awaySpec, 'away', awayRoster) }
    const out = runMatch('fast', pair, 800000 + i)
    goalsFor += out.score.home
    goalsAgainst += out.score.away
    if (out.score.home > out.score.away) wins++
    else if (out.score.home === out.score.away) draws++
    else losses++
  }
  const nAll = wins + draws + losses
  return { n: nAll, winRate: wins / nAll, goalsFor: goalsFor / nAll, goalsAgainst: goalsAgainst / nAll }
}
const plain = sample(false, 120)
const withPrefix = sample(true, 120)
const gdPlain = plain.goalsFor - plain.goalsAgainst
const gdPrefixed = withPrefix.goalsFor - withPrefix.goalsAgainst
check(
  'away-id-prefix distribution',
  Math.abs(plain.winRate - withPrefix.winRate) < 0.15 && Math.abs(gdPlain - gdPrefixed) < 0.6,
  `plain w=${plain.winRate.toFixed(3)} gd=${gdPlain.toFixed(2)} | prefixed w=${withPrefix.winRate.toFixed(3)} gd=${gdPrefixed.toFixed(2)} (n=120 each)`,
)

// 4) 重复技能不翻倍
const baseSkills = spec('dup-base')
const dupSkills = { ...spec('dup-raw'), appendRawSkillsByPosition: { CM: ['through_ball', 'through_ball'] as SkillId[] } }
const singleSkills = { ...spec('dup-single'), addSkillsByPosition: { CM: ['through_ball'] as SkillId[] } }
const triggerOf = (out: { skillStats: { skillId: string; conditions: number }[] }) => out.skillStats.filter((entry) => entry.skillId === 'through_ball').reduce((sum, entry) => sum + entry.conditions, 0)
let dupTriggers = 0
let singleTriggers = 0
let sameScores = true
for (let i = 0; i < 6; i++) {
  const seed = 515151 + i
  const dupOut = runMatch('fast', buildInputs(dupSkills, spec('n'), roster), seed)
  const singleOut = runMatch('fast', buildInputs(singleSkills, spec('n'), roster), seed)
  dupTriggers += triggerOf(dupOut)
  singleTriggers += triggerOf(singleOut)
  if (dupOut.score.home !== singleOut.score.home || dupOut.score.away !== singleOut.score.away) sameScores = false
}
check(
  'duplicate skill does not double',
  sameScores && dupTriggers === singleTriggers && singleTriggers > 0,
  `6 matches: dup triggers ${dupTriggers} vs single ${singleTriggers}, same scores ${sameScores}`,
)
void baseSkills

// 5) 统计工具
const holmResult = holm([0.01, 0.04, 0.03])
check('holm', holmResult[0] === 0.03 && holmResult[1] === 0.06 && holmResult[2] === 0.06, JSON.stringify(holmResult))
const w = wilson(5, 16)
check('wilson', Math.abs(w.p - 0.3125) < 1e-6 && w.lo < w.p && w.hi > w.p, JSON.stringify(w))
check('binomial', Math.abs(binomialTwoSided(5, 11) - binomialTwoSided(11, 5)) < 1e-12 && binomialTwoSided(0, 10) < 0.01, `p(0/10)=${binomialTwoSided(0, 10).toExponential(2)}`)
const ci = bootstrapMeanCI([1, 2, 3, 4, 5], 42, 500)
check('bootstrap', ci.mean === 3 && ci.lo <= ci.mean && ci.hi >= ci.mean, JSON.stringify(ci))

// 6) 两套引擎冒烟
for (const engine of ['pes', 'fast'] as EngineKind[]) {
  const out = runMatch(engine, buildInputs(spec('x'), spec('y'), roster), 606060)
  const passes = out.stats.home.passes + out.stats.away.passes
  check(`${engine} smoke`, out.events.shots > 0 && passes > 0 && out.events.goals >= 0, `shots ${out.events.shots} passes ${passes} score ${out.score.home}-${out.score.away} wall ${out.wallMs}ms`)
}

console.log(failures === 0 ? 'ALL PASS' : `${failures} FAILED`)
process.exit(failures === 0 ? 0 : 1)
