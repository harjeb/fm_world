/**
 * S6 双引擎平衡性测试 · §七 系统专项（只读，不写存档）。
 *
 * 单变量对照：每个实验组 arm 对同一个“空白战术 4-3-3”基线，双方同名单（同实力），
 * 每个种子主客互换各一场；每场都从独立初始状态开始。
 *
 * 覆盖：
 * - 五大专项训练馆（锋线终结馆 st / 防线协同馆 cb / 中场调度馆 cm / 两翼走廊冲刺馆 w / 门将反应实验室 gk），Lv.0/5/10/15/20
 * - 默契档位（50/80/100）与双人默契技能（chemistryBonds）
 * - 普通/彩色/传奇技能（无星级 / gold / rainbow / 传奇技能）、专属特性、球风烙印
 * - 天气 / 场地 / 大风 / 气温、主场设施（球场阶段、全天候训练基地阶段）
 * - 位置泄漏探针（同一个 ST 馆 Lv20 放在 1 前锋与 2 前锋阵型上，看收益是否随该位置人数变化）
 *
 * 用法（仓库根目录）：
 *   npx tsx scripts/s6-balance/s6-systems.ts --quick
 *   npx tsx scripts/s6-balance/s6-systems.ts --seed=20261218 --n-pes=8 --n-fast=40 --shard=0/6
 *   npx tsx scripts/s6-balance/s6-systems.ts --only=complex,chemistry --quick
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import {
  STYLE_LIST_REV3,
  NEUTRAL_INSTRUCTIONS,
  type TacticalInstructionsV2,
} from '../../src/game/pes/tactics.ts'
import { chemistryKey } from '../../src/game/chemistry.ts'
import { POSITION_FACILITY_IDS } from '../../src/game/position-complex.ts'
import { MATCH_ENVIRONMENT_VERSION, type MatchEnvironment } from '../../src/game/match/environment.ts'
import type {
  FormationId,
  PairChemistryBond,
  Position,
  PositionFacilityId,
  SkillId,
  SkillTier,
  TraitId,
} from '../../src/game/types.ts'
import type { StyleImprint } from '../../src/game/style-imprint.ts'
import {
  parseCli,
  nFor,
  writeJsonAtomic,
  writeCsv,
  log,
  derivedSeed,
  round,
  bootstrapMeanCI,
  type CliOptions,
} from './systems-stats.ts'
import {
  type CellFile,
  type CellSpec,
  type MatchRow,
  type EngineKind,
  runPlan,
  loadCells,
  aggregate,
  pairedEngineDelta,
  logSummary,
  type AggregatedMetrics,
} from './systems-experiment.ts'
import { baseRoster, buildTeam, type TeamSpec } from './systems-runner.ts'

const NEUTRAL: TacticalInstructionsV2 = structuredClone(NEUTRAL_INSTRUCTIONS)
const FORMATION: FormationId = '4-3-3'

const WING_LABELS: Record<PositionFacilityId, string> = {
  st: '锋线终结馆',
  cb: '防线协同馆',
  cm: '中场调度馆',
  w: '两翼走廊冲刺馆',
  gk: '门将反应实验室',
}

type Category = 'baseline' | 'complex' | 'chemistry' | 'skill' | 'trait' | 'imprint' | 'weather' | 'facility' | 'leakage'

type Arm = {
  id: string
  category: Category
  label: string
  variant: string
  spec: () => TeamSpec
  /** 配对比较的基线 arm（默认 baseline-neutral）。 */
  baselineId?: string
}

function neutralSpec(label = 'neutral', formation: FormationId = FORMATION): TeamSpec {
  return { label, formationId: formation, instructions: structuredClone(NEUTRAL), tacticalStyle: 'blank' }
}

function rosterIds(): string[] {
  const team = buildTeam(neutralSpec('ids'), 'home')
  return team.starters.map((starter) => starter.player.id)
}

function chemistryTable(value: number): Record<string, number> {
  const ids = rosterIds()
  const table: Record<string, number> = {}
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) table[chemistryKey(ids[i]!, ids[j]!)] = value
  }
  return table
}

function duoBond(value: number): { chemistry: Record<string, number>; bonds: Record<string, PairChemistryBond>; locks: Record<string, string[]> } {
  const team = buildTeam(neutralSpec('bond'), 'home')
  const cms = team.starters.filter((starter) => starter.role.startsWith('cm_')).slice(0, 2)
  const pair = cms.length === 2 ? cms : team.starters.slice(1, 3)
  const a = pair[0]!
  const b = pair[1]!
  const bond: PairChemistryBond = {
    roles: [a.role, b.role],
    variantId: 'test_one_two_wall',
    effectId: 'one_two_wall',
    label: '撞墙二过一',
    condition: '20m 内短传互传',
    desc: '短传避拦截与小范围摆脱',
    tier: 3,
    pct: 13,
  }
  return {
    chemistry: { [chemistryKey(a.player.id, b.player.id)]: value },
    bonds: { [chemistryKey(a.player.id, b.player.id)]: bond },
    locks: { [a.player.id]: [chemistryKey(a.player.id, b.player.id)] },
  }
}

const SKILL_ARMS: { skill: SkillId; label: string; position?: Position; tiers: (SkillTier | 'none')[] }[] = [
  { skill: 'through_ball', label: '穿线者（直塞）', position: 'CM', tiers: ['none', 'gold', 'rainbow'] },
  { skill: 'wing_cross', label: '精准传中', position: 'W', tiers: ['none', 'rainbow'] },
  { skill: 'iron_lung', label: '铁肺（体能）', tiers: ['none', 'rainbow'] },
  { skill: 'cb_intercept', label: '拦截', position: 'CB', tiers: ['none', 'rainbow'] },
  { skill: 'st_breakaway', label: '反越位单刀', position: 'ST', tiers: ['none', 'rainbow'] },
  { skill: 'sh_box_defense', label: '禁区防守', position: 'CB', tiers: ['none', 'rainbow'] },
]

const TRAIT_ARMS: { trait: TraitId; label: string }[] = [
  { trait: 'finisher', label: '终结者' },
  { trait: 'metronome', label: '节拍器' },
  { trait: 'wall', label: '铁壁' },
  { trait: 'pace', label: '速度型' },
  { trait: 'engine', label: '永动机' },
  { trait: 'crosser', label: '传中手' },
]

const IMPRINT_ARMS: { id: string; label: string; byPosition: Partial<Record<Position, StyleImprint>> }[] = [
  { id: 'box-rebound', label: '门前捡漏（ST）', byPosition: { ST: { id: 'box-rebound', xp: 240 } as StyleImprint } },
  { id: 'box-wall', label: '禁区壁垒（CB）', byPosition: { CB: { id: 'box-wall', xp: 240 } as StyleImprint } },
  { id: 'claim-cross', label: '高球裁决（GK）', byPosition: { GK: { id: 'claim-cross', xp: 240 } as StyleImprint } },
  { id: 'final-through', label: '最后一传（CM）', byPosition: { CM: { id: 'final-through', xp: 240 } as StyleImprint } },
]

function env(weather: MatchEnvironment['weather'], surface: MatchEnvironment['surface'], windSpeed = 0, temperature?: number): MatchEnvironment {
  return {
    version: MATCH_ENVIRONMENT_VERSION,
    id: `sys-${weather}-${surface}-${windSpeed}-${temperature ?? 'na'}`,
    label: `${weather}/${surface}`,
    subtitle: `${weather} · ${surface}`,
    windDir: 'S',
    windSpeed,
    weather,
    surface,
    ...(temperature !== undefined ? { temperature } : {}),
  }
}

const WEATHER_ARMS: { id: string; label: string; environment: MatchEnvironment }[] = [
  { id: 'rain', label: '降雨·草皮', environment: env('rain', 'grass') },
  { id: 'snow', label: '降雪·草皮', environment: env('snow', 'grass') },
  { id: 'sandstorm', label: '扬沙·草皮', environment: env('sandstorm', 'grass') },
  { id: 'wind8', label: '8m/s 大风', environment: env('clear', 'grass', 8) },
  { id: 'mud', label: '泥地', environment: env('clear', 'mud') },
  { id: 'hot34', label: '34°C 炎热', environment: env('clear', 'grass', 0, 34) },
]

const LEVELS = [5, 10, 15, 20] as const

function arms(): Arm[] {
  const list: Arm[] = [
    { id: 'baseline-neutral', category: 'baseline', label: '基线（空白战术 4-3-3）', variant: 'neutral', spec: () => neutralSpec() },
  ]

  // 五大专项训练馆：单馆等级 0/5/10/15/20（0 = 基线）。
  for (const wing of POSITION_FACILITY_IDS) {
    for (const level of LEVELS) {
      list.push({
        id: `complex:${wing}:L${level}`,
        category: 'complex',
        label: `${WING_LABELS[wing]} Lv.${level}`,
        variant: `${wing}=${level}`,
        spec: () => ({ ...neutralSpec(`complex-${wing}-${level}`), positionComplex: { [wing]: level } }),
      })
    }
  }

  // 默契档位；100 档再加双人默契技能。
  for (const tier of [50, 80, 100]) {
    list.push({
      id: `chem:${tier}`,
      category: 'chemistry',
      label: `全队双人默契 ${tier}`,
      variant: `chemistry=${tier}`,
      spec: () => ({ ...neutralSpec(`chem-${tier}`), chemistry: chemistryTable(tier) }),
    })
  }
  {
    const duo = duoBond(100)
    list.push({
      id: 'chem:duo:one_two_wall',
      category: 'chemistry',
      label: '双人默契技能·撞墙二过一（tier3 +13%）',
      variant: 'chemistryBonds=one_two_wall',
      spec: () => ({
        ...neutralSpec('chem-duo'),
        chemistry: duo.chemistry,
        chemistryBonds: duo.bonds,
        chemistryBondVersion: 1,
      }),
    })
  }

  // 技能：普通 / 彩色（gold）/ 传奇（rainbow + lg_*）+ 重复施加探针。
  for (const arm of SKILL_ARMS) {
    for (const tier of arm.tiers) {
      const id = `skill:${arm.skill}:${tier}`
      list.push({
        id,
        category: 'skill',
        label: `${arm.label}（${tier === 'none' ? '普通' : tier === 'gold' ? '彩色' : '传奇'}）`,
        variant: `${arm.skill}${tier === 'none' ? '' : `@${tier}`}${arm.position ? `/${arm.position}` : '/全员'}`,
        spec: () => ({
          ...neutralSpec(`skill-${arm.skill}-${tier}`),
          ...(arm.position ? { addSkillsByPosition: { [arm.position]: [arm.skill] } } : { addSkills: [arm.skill] }),
          ...(tier === 'none' ? {} : { skillTiers: { [arm.skill]: tier as SkillTier } }),
        }),
      })
    }
  }
  // 全员版本：提高触发次数，检查技能是否只在对应位置生效。
  for (const arm of SKILL_ARMS) {
    list.push({
      id: `skill:${arm.skill}:squad`,
      category: 'skill',
      label: `${arm.label}（全员·普通）`,
      variant: `${arm.skill}/all-11`,
      spec: () => ({ ...neutralSpec(`skill-all-${arm.skill}`), addSkills: [arm.skill] }),
    })
  }
  list.push({
    id: 'skill:through_ball:dup',
    category: 'skill',
    label: '穿线者 ×2（重复施加探针）',
    variant: 'through_ball twice in skills[]',
    spec: () => ({ ...neutralSpec('skill-dup'), appendRawSkillsByPosition: { CM: ['through_ball', 'through_ball'] } }),
  })
  list.push({
    id: 'skill:lg_pass_vision',
    category: 'skill',
    label: '传奇技能·直塞视野（rainbow）',
    variant: 'lg_pass_vision@rainbow',
    spec: () => ({
      ...neutralSpec('skill-lg-pass'),
      addSkillsByPosition: { CM: ['lg_pass_vision'] },
      skillTiers: { lg_pass_vision: 'rainbow' },
    }),
  })

  for (const trait of TRAIT_ARMS) {
    list.push({
      id: `trait:${trait.trait}`,
      category: 'trait',
      label: `专属特性·${trait.label}`,
      variant: `traitId=${trait.trait}`,
      spec: () => ({ ...neutralSpec(`trait-${trait.trait}`), traitId: trait.trait }),
    })
  }

  for (const imprint of IMPRINT_ARMS) {
    list.push({
      id: `imprint:${imprint.id}`,
      category: 'imprint',
      label: `球风烙印·${imprint.label}`,
      variant: `styleImprint=${imprint.id}@240`,
      spec: () => ({ ...neutralSpec(`imprint-${imprint.id}`), styleImprintByPosition: imprint.byPosition }),
    })
  }

  for (const weather of WEATHER_ARMS) {
    list.push({
      id: `weather:${weather.id}`,
      category: 'weather',
      label: `天气/场地·${weather.label}`,
      variant: weather.id,
      spec: () => neutralSpec(`weather-${weather.id}`),
      baselineId: 'baseline-neutral',
      ...(weather.environment ? {} : {}),
    })
  }

  for (const level of [10, 20, 25]) {
    list.push({
      id: `facility:weatherStage:${level}`,
      category: 'facility',
      label: `全天候训练基地 Lv.${level}（雨战·主队）`,
      variant: `weatherStage=${level} under rain`,
      spec: () => ({ ...neutralSpec(`facility-weather-${level}`), weatherStage: level, weatherHomeAdvantage: true }),
    })
  }
  for (const level of [10, 25]) {
    list.push({
      id: `facility:stadium:${level}`,
      category: 'facility',
      label: `球场阶段 Lv.${level}（主队氛围）`,
      variant: `stadiumStage=${level}`,
      spec: () => ({ ...neutralSpec(`facility-stadium-${level}`), stadiumStage: level }),
    })
  }

  // 位置泄漏探针：ST 馆 Lv20 在 2 前锋（4-4-2）与 1 前锋（4-1-4-1）上的收益。
  for (const formation of ['4-4-2', '4-1-4-1'] as FormationId[]) {
    list.push({
      id: `leak:baseline:${formation}`,
      category: 'leakage',
      label: `${formation} 基线（无专项馆）`,
      variant: `formation=${formation}`,
      spec: () => neutralSpec(`leak-base-${formation}`, formation),
    })
    list.push({
      id: `leak:st20:${formation}`,
      category: 'leakage',
      label: `${formation} + 锋线终结馆 Lv.20`,
      variant: `formation=${formation}, st=20`,
      spec: () => ({ ...neutralSpec(`leak-st20-${formation}`, formation), positionComplex: { st: 20 } }),
      baselineId: `leak:baseline:${formation}`,
    })
  }

  return list
}

const ARM_ENV = new Map<string, MatchEnvironment>()
for (const weather of WEATHER_ARMS) ARM_ENV.set(`weather:${weather.id}`, weather.environment)
// 主场设施实验在雨战环境下测（weatherStage 只在恶劣环境才有减免）。
ARM_ENV.set('facility:weatherStage:10', WEATHER_ARMS[0]!.environment)
ARM_ENV.set('facility:weatherStage:20', WEATHER_ARMS[0]!.environment)
ARM_ENV.set('facility:weatherStage:25', WEATHER_ARMS[0]!.environment)

function cells(): CellSpec[] {
  return arms().map((arm) => ({
    experiment: 'systems',
    id: arm.id.replace(/[^a-zA-Z0-9._-]+/g, '-'),
    teamA: arm.spec(),
    teamB: neutralSpec('neutral'),
    ...(ARM_ENV.has(arm.id) ? { environment: ARM_ENV.get(arm.id)! } : {}),
  }))
}

/* ---------- 源码审计（file:line 由本次工作树实时扫描，避免抄错行号） ---------- */
type AuditHit = { file: string; line: number; text: string }
type AuditEntry = { effect: string; note: string; needles: { file: string; pattern: string; limit?: number }[]; hits: AuditHit[] }

function scanAudit(): AuditEntry[] {
  const defs: { effect: string; note: string; needles: { file: string; pattern: string; limit?: number }[] }[] = [
    {
      effect: 'positionComplex（五大专项馆）',
      note: '两套引擎都通过共享结算内核 SettlementKernel 的 positionComplexOf 钩子读取；PES 另有边路体力减免直连 sim.ts。',
      needles: [
        { file: 'src/game/match/resolution.ts', pattern: 'positionComplexBonusFor', limit: 8 },
        { file: 'src/game/pes/settle.ts', pattern: 'positionComplexOf', limit: 2 },
        { file: 'src/game/pes/sim.ts', pattern: 'positionComplex', limit: 3 },
      ],
    },
    {
      effect: 'chemistry（双人默契/羁绊）',
      note: 'pairChemistry/chemistryBondBonusPct 在共享结算内核里参与传球与射门评分。',
      needles: [
        { file: 'src/game/match/resolution.ts', pattern: 'CHEMISTRY_PASS_MAX_BONUS', limit: 2 },
        { file: 'src/game/match/resolution.ts', pattern: 'chemistryBondBonusPct', limit: 6 },
        { file: 'src/game/match/ratings.ts', pattern: 'pairChemistry', limit: 3 },
      ],
    },
    {
      effect: 'skills（技能）',
      note: '技能的触发/生效由共享内核 markSkill 记录；skillStats 里 conditions/applied 是本报告的实测触发来源。',
      needles: [
        { file: 'src/game/match/resolution.ts', pattern: 'markSkill', limit: 6 },
        { file: 'src/game/pes/settle.ts', pattern: 'markSkill', limit: 3 },
      ],
    },
    {
      effect: 'traits（专属特性）',
      note: 'MatchRatings.eff 读取 traitConditionMet，两套引擎共用同一评分器。',
      needles: [
        { file: 'src/game/match/ratings.ts', pattern: 'traitConditionMet', limit: 5 },
        { file: 'src/game/match/engine.ts', pattern: 'new MatchRatings', limit: 2 },
        { file: 'src/game/pes/settle.ts', pattern: 'new MatchRatings', limit: 2 },
      ],
    },
    {
      effect: 'styleImprint（球风烙印）',
      note: '快速引擎在结算内核里读 styleImprint；PES 另有接球/摘高球的烙印钩子。',
      needles: [
        { file: 'src/game/match/resolution.ts', pattern: 'styleImprint', limit: 6 },
        { file: 'src/game/pes/sim.ts', pattern: 'styleImprint', limit: 4 },
      ],
    },
    {
      effect: 'weather/surface/wind/temperature（天气环境）',
      note: '环境只作用于空中球与接球/门将判定；PES 用 envPhysics 直接改物理。',
      needles: [
        { file: 'src/game/match/resolution.ts', pattern: 'effectiveWeather', limit: 4 },
        { file: 'src/game/pes/sim.ts', pattern: 'envPhysics', limit: 5 },
      ],
    },
    {
      effect: 'home facilities（球场阶段/训练基地阶段）',
      note: '球场氛围只在主队评分里加；训练基地阶段减免恶劣天气惩罚（两引擎都读 team.weatherStage）。',
      needles: [
        { file: 'src/game/match/ratings.ts', pattern: 'homeAtmosphereBonus', limit: 3 },
        { file: 'src/game/match/resolution.ts', pattern: 'weatherHomeAdvantage', limit: 4 },
        { file: 'src/game/pes/sim.ts', pattern: 'weatherHomeAdvantage', limit: 4 },
      ],
    },
  ]
  return defs.map((def) => ({
    ...def,
    hits: def.needles.flatMap((needle) => {
      const abs = resolve(process.cwd(), needle.file)
      const lines = readFileSync(abs, 'utf8').split('\n')
      const hits: AuditHit[] = []
      for (let i = 0; i < lines.length; i++) {
        if (!lines[i]!.includes(needle.pattern)) continue
        hits.push({ file: needle.file, line: i + 1, text: lines[i]!.trim().slice(0, 160) })
        if (hits.length >= (needle.limit ?? 10)) break
      }
      return hits
    }),
  }))
}

/**
 * 专项馆 bonus 字段的“引擎是否真的读”审计：
 * 在 src/game 里（排除 position-complex.ts 自身与测试）统计每个字段名的引用次数。
 * 0 = 定义了但没人读（里程碑文案是 UI-only）；>0 = 至少一处引擎读取。
 */
const POSITION_COMPLEX_FIELDS = [
  'exec',
  'stBoxOnTarget', 'stPressRelief', 'stOneVOneBoost', 'stBoxVolleyGoal',
  'cbBoxBlock', 'cbCleanTackle', 'cbAerialDef', 'cbCoverIntercept',
  'cmPressPass', 'cmSecondBall', 'cmThroughLong', 'cmTransitionPass',
  'wCrossAcc', 'wStaminaScale', 'wWideDribble', 'wCrossAssist',
  'gkParryReduction', 'gkLongShotSave', 'gkCrossClaim', 'gkOneVOneSave',
] as const

function scanBonusFieldUsage(): { field: string; engineRefs: number; consumed: boolean }[] {
  const root = resolve(process.cwd(), 'src/game')
  const files: string[] = []
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) walk(path)
      else if (entry.name.endsWith('.ts') && !entry.name.includes('.test.')) files.push(path)
    }
  }
  walk(root)
  const sources = files
    .filter((path) => !path.endsWith('position-complex.ts') && !path.endsWith('types.ts'))
    .map((path) => ({ path: path.replace(`${process.cwd()}\\`, '').replace(`${process.cwd()}/`, '').replace(/\\/g, '/'), text: readFileSync(path, 'utf8') }))
  return POSITION_COMPLEX_FIELDS.map((field) => {
    const pattern = new RegExp(`\\b${field}\\b`, 'g')
    let engineRefs = 0
    for (const source of sources) engineRefs += source.text.match(pattern)?.length ?? 0
    return { field, engineRefs, consumed: engineRefs > 0 }
  })
}

/* ---------- 汇总 ---------- */

type PairDelta = { n: number; mean: number; ci: [number, number] }

function pairedDiff(armRows: MatchRow[], baseRows: MatchRow[], seed: number, pick: (row: MatchRow) => number): PairDelta | null {
  const key = (row: MatchRow) => `${row.seed}:${row.dir}`
  const base = new Map(baseRows.map((row) => [key(row), row]))
  const diffs: number[] = []
  for (const row of armRows) {
    const other = base.get(key(row))
    if (!other) continue
    diffs.push(pick(row) - pick(other))
  }
  if (!diffs.length) return null
  const ci = bootstrapMeanCI(diffs, seed)
  return { n: diffs.length, mean: round(ci.mean, 3), ci: [round(ci.lo, 3), round(ci.hi, 3)] }
}

function armMetrics(
  opt: CliOptions,
  files: Map<EngineKind, Map<string, CellFile>>,
  arm: Arm,
  engine: EngineKind,
  baselineRows: MatchRow[],
): Record<string, unknown> | null {
  const file = files.get(engine)?.get(arm.id.replace(/[^a-zA-Z0-9._-]+/g, '-'))
  if (!file?.rows.length) return null
  const metrics = aggregate(file.rows, derivedSeed(opt.seed, 'systems', arm.id, engine))
  const baseMetrics = baselineRows.length
    ? aggregate(baselineRows, derivedSeed(opt.seed, 'baseline', engine))
    : null
  // 天气/场地对双方同时生效，胜负率按构造≈50%，真正要看的是比赛级总量（进球/xG/射门/传球成功率）。
  const total = (pick: (row: MatchRow) => number) => {
    let sum = 0
    for (const row of file.rows) sum += pick(row)
    return round(sum / Math.max(1, file.rows.length))
  }
  const baseTotal = (pick: (row: MatchRow) => number) => {
    if (!baselineRows.length) return null
    let sum = 0
    for (const row of baselineRows) sum += pick(row)
    return round(sum / Math.max(1, baselineRows.length))
  }
  const points = pairedDiff(file.rows, baselineRows, derivedSeed(opt.seed, 'points', arm.id, engine), (row) =>
    row.goalsA > row.goalsB ? 3 : row.goalsA === row.goalsB ? 1 : 0,
  )
  const xg = pairedDiff(file.rows, baselineRows, derivedSeed(opt.seed, 'xg', arm.id, engine), (row) => row.xgA)
  const xgAgainst = pairedDiff(file.rows, baselineRows, derivedSeed(opt.seed, 'xga', arm.id, engine), (row) => row.xgB)
  const passRate = pairedDiff(file.rows, baselineRows, derivedSeed(opt.seed, 'pass', arm.id, engine), (row) =>
    row.passesA > 0 ? row.passCompletedA / row.passesA : 0,
  )
  return {
    sampled: true,
    n: metrics.n,
    winRate: metrics.winRate,
    winRateCI: metrics.winRateCI,
    winRateDeltaPp: baseMetrics ? round((metrics.winRate - baseMetrics.winRate) * 100, 2) : null,
    pointsPerMatch: metrics.pointsPerMatch,
    pointsDelta: points,
    xgFor: metrics.xgFor,
    xgAgainst: metrics.xgAgainst,
    xgDelta: xg,
    xgAgainstDelta: xgAgainst,
    goalsFor: round(metrics.goalsFor / Math.max(1, metrics.n)),
    goalsAgainst: round(metrics.goalsAgainst / Math.max(1, metrics.n)),
    shotsFor: metrics.shotsFor,
    sotFor: metrics.sotFor,
    passRate: metrics.passRate,
    passRateDeltaPp: passRate ? round(passRate.mean * 100, 2) : null,
    tackles: metrics.tackles,
    interceptions: metrics.interceptions,
    fouls: metrics.fouls,
    corners: metrics.corners,
    saves: round(metrics.saves, 3),
    spills: round(metrics.spills, 3),
    possession: metrics.possession,
    stamina: metrics.stamina,
    minStamina: metrics.minStamina,
    distanceM: metrics.distance,
    triggerCounts: Object.fromEntries(
      Object.entries(metrics.skills).map(([skillId, value]) => [skillId, { conditions: value.conditions, applied: value.applied }]),
    ),
    triggerByPosition: metrics.skillByPosition,
    duplicateSkillInstances: metrics.duplicateSkillInstances,
    imprintByPosition: metrics.imprintByPosition,
    staminaByPosition: metrics.staminaByPosition,
    staminaByPositionDelta: Object.fromEntries(
      Object.entries(metrics.staminaByPosition).map(([position, value]) => [
        position,
        round(value - (baseMetrics?.staminaByPosition[position] ?? value), 2),
      ]),
    ),
    matchTotals: {
      goals: total((row) => row.goalsA + row.goalsB),
      goalsDelta: baseTotal((row) => row.goalsA + row.goalsB) === null ? null : round(total((row) => row.goalsA + row.goalsB) - (baseTotal((row) => row.goalsA + row.goalsB) ?? 0)),
      xg: total((row) => row.xgA + row.xgB),
      xgDelta: baseTotal((row) => row.xgA + row.xgB) === null ? null : round(total((row) => row.xgA + row.xgB) - (baseTotal((row) => row.xgA + row.xgB) ?? 0)),
      shots: total((row) => row.shotsA + row.shotsB),
      passRate: round(
        100 * (file.rows.reduce((acc, row) => acc + row.passCompletedA + row.passCompletedB, 0)
          / Math.max(1, file.rows.reduce((acc, row) => acc + row.passesA + row.passesB, 0))),
        2,
      ),
    },
  }
}

function main(): void {
  const opt: CliOptions = parseCli()
  const only = opt.only.length ? new Set(opt.only) : null
  const all = arms()
  const selected = all.filter((arm) => !only || only.has('all') || only.has(arm.category) || (arm.category === 'leakage' && only.has('complex')))
  const cellsById = new Map(cells().map((cell) => [cell.id, cell]))
  const planCells = selected
    .map((arm) => cellsById.get(arm.id.replace(/[^a-zA-Z0-9._-]+/g, '-')))
    .filter((cell): cell is CellSpec => !!cell)
  log(`s6-systems: ${planCells.length} cells × ${opt.engines.length} engines, nFast=${opt.nFast}, nPes=${opt.nPes}, shard=${opt.shard.index}/${opt.shard.count}`)
  const started = Date.now()
  runPlan(opt, {
    cells: planCells,
    nByEngine: (engine: EngineKind) => nFor(opt, engine),
    label: 'systems',
  })

  const files = loadCells(opt, 'systems')
  const baselineRowsByEngine = (engine: EngineKind) => files.get(engine)?.get('baseline-neutral')?.rows ?? []

  // 汇总永远覆盖全部 arm：这次 --only 没跑的 arm 若磁盘上已有 cell 仍然汇总，
  // 完全没有样本的 arm 标 sampled:false（绝不用 0 填充）。
  const rows: Record<string, unknown>[] = []
  const unsampled: string[] = []
  for (const arm of all) {
    const entry: Record<string, unknown> = {
      id: arm.id,
      category: arm.category,
      label: arm.label,
      variant: arm.variant,
      baselineId: arm.baselineId ?? 'baseline-neutral',
      engines: {} as Record<string, unknown>,
    }
    for (const engine of opt.engines) {
      const engineBase = arm.baselineId
        ? files.get(engine)?.get(arm.baselineId.replace(/[^a-zA-Z0-9._-]+/g, '-'))?.rows ?? []
        : baselineRowsByEngine(engine)
      const metrics = armMetrics(opt, files, arm, engine, engineBase)
      if (metrics) (entry.engines as Record<string, unknown>)[engine] = metrics
      else {
        (entry.engines as Record<string, unknown>)[engine] = { sampled: false }
        unsampled.push(`${engine}|${arm.id}`)
      }
    }
    const fastRows = files.get('fast')?.get(arm.id.replace(/[^a-zA-Z0-9._-]+/g, '-'))?.rows ?? []
    const pesRows = files.get('pes')?.get(arm.id.replace(/[^a-zA-Z0-9._-]+/g, '-'))?.rows ?? []
    const paired = fastRows.length && pesRows.length
      ? pairedEngineDelta(fastRows, pesRows, derivedSeed(opt.seed, 'systems-delta', arm.id))
      : null
    entry.dualEngineDelta = paired
      ? {
          ...paired,
          verdict: paired.ci[0]! > 0 ? 'fast-better' : paired.ci[1]! < 0 ? 'pes-better' : 'within-noise',
        }
      : { n: 0, verdict: 'unsampled' }
    rows.push(entry)
  }

  // 位置泄漏探针：同一个 ST 馆 Lv20 在 1 前锋/2 前锋阵型上的收益倍数（收益应大致与前锋人数同向）。
  const leakage = rows
    .filter((row) => String(row.id).startsWith('leak:st20:'))
    .map((row) => {
      const formation = String(row.id).split(':').pop()
      const engines = row.engines as Record<string, Record<string, unknown>>
      const pick = (engine: EngineKind) => {
        const data = engines[engine]
        if (!data?.sampled) return { sampled: false }
        const xg = data.xgDelta as PairDelta | null
        const points = data.pointsDelta as PairDelta | null
        return {
          sampled: true,
          n: data.n,
          xgDelta: xg?.mean ?? null,
          xgDeltaCI: xg?.ci ?? null,
          pointsDelta: points?.mean ?? null,
          pointsDeltaCI: points?.ci ?? null,
          winRateDeltaPp: data.winRateDeltaPp,
        }
      }
      return { formation, stCount: formation === '4-4-2' ? 2 : 1, pes: pick('pes'), fast: pick('fast') }
    })

  const output = {
    meta: {
      generatedAt: new Date().toISOString(),
      baseSeed: opt.seed,
      nFast: opt.nFast,
      nPes: opt.nPes,
      engines: opt.engines,
      shard: opt.shard,
      outDir: opt.outDir,
      method: {
        equalStrength: '双方同一份 AI 名单（createInitialGame(20261218)），同熟练度 tacticsStage=25，空白战术 4-3-3 基线',
        swap: '每个种子主客互换各一场，主客场偏差对冲',
        positionComplex: '单馆等级，其余馆 0；positionComplex 只在 S6 起由 match-job 下发（server/match-job.ts:194-197）',
        chemistry: 'chemistryKey 全队两两配对；duo 档额外挂 chemistryBonds（one_two_wall, tier3, 13%）',
        skills: '技能只装到对应主位置球员；重复施加探针把同一技能写两次',
        engineParams: 'fast=MatchEngine rulesVersion 2 + ABSTRACT_MATCH_BALANCE；pes=PesEngine match-job live 分支',
      },
    },
    arms: rows,
    leakage,
    sourceAudit: scanAudit(),
    positionComplexFieldUsage: scanBonusFieldUsage(),
    unsampled,
    wallMs: Date.now() - started,
  }
  const outFile = join(opt.outDir, opt.shard.count > 1 ? `systems.shard${opt.shard.index}.json` : 'systems.json')
  writeJsonAtomic(outFile, output)
  if (opt.shard.count === 1) {
    writeCsv(join(opt.outDir, 'systems-arms.csv'), [
      ['id', 'category', 'label', 'variant', 'engine', 'sampled', 'n', 'winRate', 'winRateLo', 'winRateHi', 'winRateDeltaPp', 'pointsDelta', 'pointsDeltaLo', 'pointsDeltaHi', 'xgFor', 'xgAgainst', 'xgDelta', 'xgDeltaLo', 'xgDeltaHi', 'xgAgainstDelta', 'xgAgainstDeltaLo', 'xgAgainstDeltaHi', 'passRate', 'passRateDeltaPp', 'shotsFor', 'sotFor', 'stamina', 'minStamina', 'distanceM', 'duplicateSkillInstances', 'dualEngineVerdict'],
      ...rows.flatMap((row) =>
        (['pes', 'fast'] as EngineKind[]).map((engine) => {
          const data = (row.engines as Record<string, Record<string, unknown>>)[engine] ?? {}
          const ci = (data.winRateCI ?? []) as number[]
          const points = (data.pointsDelta ?? null) as PairDelta | null
          const xg = (data.xgDelta ?? null) as PairDelta | null
          const xga = (data.xgAgainstDelta ?? null) as PairDelta | null
          const dual = row.dualEngineDelta as Record<string, unknown>
          return [
            row.id as string, row.category as string, row.label as string, row.variant as string, engine,
            data.sampled as boolean, data.n as number, data.winRate as number, ci[0], ci[1],
            data.winRateDeltaPp as number, points?.mean ?? null, points?.ci[0] ?? null, points?.ci[1] ?? null,
            data.xgFor as number, data.xgAgainst as number, xg?.mean ?? null, xg?.ci[0] ?? null, xg?.ci[1] ?? null,
            xga?.mean ?? null, xga?.ci[0] ?? null, xga?.ci[1] ?? null,
            data.passRate as number, data.passRateDeltaPp as number, data.shotsFor as number, data.sotFor as number,
            data.stamina as number, data.minStamina as number, data.distanceM as number,
            data.duplicateSkillInstances as number, String(dual?.verdict ?? 'unsampled'),
          ] as (string | number | boolean | null)[]
        }),
      ),
    ])
  }
  log(`s6-systems done in ${Math.round((Date.now() - started) / 1000)}s → ${outFile}`)
}

main()
