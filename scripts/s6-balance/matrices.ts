/**
 * S6 双引擎平衡性测试 · §六 战术矩阵（只读，不写存档）。
 *
 * 覆盖游戏真实支持的全部阵型与战术风格，双方使用同一份球员名单（同实力、同熟练度），
 * 每个种子主客互换各跑一场：快速模拟 = rulesVersion 2 MatchEngine，直播/真人引擎 = PesEngine。
 *
 * 用法（在仓库根目录）：
 *   npx tsx scripts/s6-balance/matrices.ts --quick
 *   npx tsx scripts/s6-balance/matrices.ts --seed=20261218 --n-pes=8 --n-fast=40 --shard=0/6
 *   npx tsx scripts/s6-balance/matrices.ts --only=style --quick
 *
 * 续跑：每个 cell 落盘 scripts/s6-balance/out-systems/cells/<engine>/<experiment>/<cell>.json，
 * 补跑只追加缺失种子；最终汇总 JSON/CSV 写 scripts/s6-balance/out-systems/（不入 Git）。
 */
import { STYLE_LIST_REV3, NEUTRAL_INSTRUCTIONS, type StyleId, type TacticalInstructionsV2 } from '../../src/game/pes/tactics.ts'
import { FORMATION_LIST } from '../../src/game/data/formations.ts'
import type { FormationId, MatchMentality } from '../../src/game/types.ts'
import {
  parseCli,
  nFor,
  writeJsonAtomic,
  writeCsv,
  log,
  round,
  bootstrapMeanCI,
  derivedSeed,
  binomialTwoSided,
  holm,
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
import { baseRoster, type TeamSpec } from './systems-runner.ts'
import { join } from 'node:path'

const FORMATIONS: FormationId[] = FORMATION_LIST.map((item) => item.id)
const STYLES: StyleId[] = STYLE_LIST_REV3.map((item) => item.id)
const NEUTRAL: TacticalInstructionsV2 = structuredClone(NEUTRAL_INSTRUCTIONS)

type ArmKind = 'formation' | 'style' | 'axis' | 'mentality' | 'baseline'

type Arm = {
  kind: ArmKind
  /** 稳定 id（文件名/表格键）。 */
  id: string
  /** 中文标签（报告用）。 */
  label: string
  /** 变体说明。 */
  variant: string
  /** 构造实验组输入。 */
  spec: () => TeamSpec
}

function styleInstructions(style: StyleId): TacticalInstructionsV2 {
  return structuredClone(STYLE_LIST_REV3.find((item) => item.id === style)!.instructions)
}

function neutralSpec(label: string, formation: FormationId = '4-3-3'): TeamSpec {
  return { label, formationId: formation, instructions: structuredClone(NEUTRAL), tacticalStyle: 'blank' }
}

function axisSpec(axis: string, value: string, formation: FormationId = '4-3-3'): TeamSpec {
  const instructions = structuredClone(NEUTRAL)
  if (axis.startsWith('advanced.possession.')) {
    const key = axis.slice('advanced.possession.'.length)
    instructions.advanced = {
      ...instructions.advanced,
      possession: { ...instructions.advanced?.possession, [key]: value } as never,
    }
  } else if (axis.startsWith('advanced.defense.')) {
    const key = axis.slice('advanced.defense.'.length)
    instructions.advanced = {
      ...instructions.advanced,
      defense: { ...instructions.advanced?.defense, [key]: value } as never,
    }
  } else {
    const [group, key] = axis.split('.')
    const target = (instructions as unknown as Record<string, Record<string, string>>)[group!]!
    target[key!] = value
  }
  return { label: `${axis}=${value}`, formationId: formation, instructions, tacticalStyle: 'blank' }
}

const AXES: { axis: string; label: string; levels: string[] }[] = [
  { axis: 'possession.focus', label: '进攻方向', levels: ['middle', 'wing'] },
  { axis: 'possession.passing', label: '传球倾向', levels: ['short', 'direct'] },
  { axis: 'possession.tempo', label: '比赛节奏', levels: ['slow', 'fast'] },
  { axis: 'possession.width', label: '持球宽度', levels: ['narrow', 'wide'] },
  { axis: 'transition.onGain', label: '得球后', levels: ['hold', 'counter'] },
  { axis: 'transition.onLoss', label: '丢球后', levels: ['regroup', 'counterpress'] },
  { axis: 'defense.line', label: '防线高度', levels: ['low', 'high'] },
  { axis: 'defense.engagement', label: '逼抢起始位置', levels: ['low', 'high'] },
  { axis: 'defense.intensity', label: '逼抢强度', levels: ['low', 'high'] },
  { axis: 'advanced.possession.receiving', label: '接球方式', levels: ['feet', 'space'] },
  { axis: 'advanced.possession.crossTiming', label: '传中时机', levels: ['balanced', 'early'] },
  { axis: 'advanced.defense.width', label: '防守宽度', levels: ['narrow', 'wide'] },
]

const MENTALITIES: { value: MatchMentality; label: string }[] = [
  { value: 'attack', label: '全力进攻' },
  { value: 'defend', label: '低位防守' },
]

/** 中文别名（报告 §六 用词，仅展示用；引擎值仍是 StyleId）。 */
const STYLE_LABELS: Record<StyleId, string> = {
  blank: '空白/自定义',
  control: '控制球权（控球）',
  highPress: '高位压迫（高位逼抢）',
  tikiTaka: '密集短传（中路渗透）',
  verticalTiki: '垂直密集短传（中路渗透）',
  wingPlay: '双翼齐飞（边路进攻）',
  longBall: '长传冲吊',
  fluidCounter: '灵活防反（防守反击）',
  directCounter: '快速防反（防守反击）',
  catenaccio: '链式防守（低位防守）',
  parkBus: '摆大巴（低位防守）',
}

function armList(): Arm[] {
  const arms: Arm[] = [
    { kind: 'baseline', id: 'baseline:neutral', label: '基线（空白战术 4-3-3）', variant: 'neutral', spec: () => neutralSpec('baseline') },
  ]
  for (const formation of FORMATIONS) {
    arms.push({
      kind: 'formation',
      id: `formation:${formation}`,
      label: `阵型 ${formation}`,
      variant: 'neutral',
      spec: () => neutralSpec(`f-${formation}`, formation),
    })
  }
  for (const style of STYLES) {
    if (style === 'blank') continue
    arms.push({
      kind: 'style',
      id: `style:${style}`,
      label: STYLE_LABELS[style]!,
      variant: `instructions=${style}`,
      spec: () => ({ label: `s-${style}`, formationId: '4-3-3', instructions: styleInstructions(style), tacticalStyle: style }),
    })
  }
  for (const axis of AXES) {
    for (const level of axis.levels) {
      arms.push({
        kind: 'axis',
        id: `axis:${axis.axis}=${level}`,
        label: axis.label,
        variant: `${axis.axis}=${level}`,
        spec: () => axisSpec(axis.axis, level),
      })
    }
  }
  for (const mentality of MENTALITIES) {
    arms.push({
      kind: 'mentality',
      id: `mentality:${mentality.value}`,
      label: mentality.label,
      variant: `setTactics(${mentality.value})`,
      spec: () => ({ ...neutralSpec(`m-${mentality.value}`), mentality: mentality.value }),
    })
  }
  return arms
}

function pairCells(experiment: string, kind: 'formation' | 'style'): CellSpec[] {
  const entities: string[] = kind === 'formation' ? FORMATIONS : [...STYLES]
  const specOf = (entity: string, label: string): TeamSpec =>
    kind === 'formation'
      ? neutralSpec(`f-${label}`, entity as FormationId)
      : {
          label: `s-${label}`,
          formationId: '4-3-3',
          instructions: styleInstructions(entity as StyleId),
          tacticalStyle: entity as StyleId,
        }
  const cells: CellSpec[] = []
  for (let i = 0; i < entities.length; i++) {
    for (let j = i + 1; j < entities.length; j++) {
      const a = entities[i]!
      const b = entities[j]!
      cells.push({ experiment, id: `${slug(a)}_vs_${slug(b)}`, teamA: specOf(a, a), teamB: specOf(b, b) })
    }
  }
  return cells
}

function slug(value: string): string {
  return value.replace(/[^a-zA-Z0-9._-]+/g, '-')
}

function armCells(): CellSpec[] {
  const neutral = neutralSpec('neutral')
  return armList().map((arm) => ({ experiment: 'arm', id: slug(arm.id), teamA: arm.spec(), teamB: neutral }))
}

function flip(row: MatchRow): MatchRow {
  return {
    ...row,
    goalsA: row.goalsB,
    goalsB: row.goalsA,
    xgA: row.xgB,
    xgB: row.xgA,
    shotsA: row.shotsB,
    shotsB: row.shotsA,
    sotA: row.sotB,
    sotB: row.sotA,
    passesA: row.passesB,
    passesB: row.passesA,
    passCompletedA: row.passCompletedB,
    passCompletedB: row.passCompletedA,
    tacklesA: row.tacklesB,
    tacklesB: row.tacklesA,
    interceptionsA: row.interceptionsB,
    interceptionsB: row.interceptionsA,
    foulsA: row.foulsB,
    foulsB: row.foulsA,
    cornersA: row.cornersB,
    cornersB: row.cornersA,
    possessionA: row.possessionB,
    possessionB: row.possessionA,
    staminaA: row.staminaB,
    staminaB: row.staminaA,
    minStaminaA: row.minStaminaB,
    minStaminaB: row.minStaminaA,
    distanceA: row.distanceB,
    distanceB: row.distanceA,
    skill: row.skill.map((entry) => ({ ...entry, side: entry.side === 'home' ? 'away' : 'home' })),
  }
}

type CellMetrics = { a: AggregatedMetrics; b: AggregatedMetrics; rows: MatchRow[] }

function metricsOf(file: CellFile | undefined, seed: number): CellMetrics | null {
  if (!file?.rows.length) return null
  return {
    a: aggregate(file.rows, seed),
    b: aggregate(file.rows.map(flip), seed ^ 0x9e3779b9),
    rows: file.rows,
  }
}

function pointsPerMatchCI(rows: MatchRow[], seed: number): { mean: number; lo: number; hi: number } {
  const points = rows.map((row) => (row.goalsA > row.goalsB ? 3 : row.goalsA === row.goalsB ? 1 : 0))
  return bootstrapMeanCI(points, seed)
}

function main(): void {
  const opt: CliOptions = parseCli()
  const only = opt.only.length ? new Set(opt.only) : null
  const experiments = {
    formation: !only || only.has('formation'),
    style: !only || only.has('style'),
    arm: !only || only.has('arm') || only.has('stamina') || only.has('delta'),
  }
  const started = Date.now()
  const observed: Record<string, { cells: number; minRows: number; maxRows: number }> = {}
  const meta = {
    generatedAt: new Date().toISOString(),
    baseSeed: opt.seed,
    nFast: opt.nFast,
    nPes: opt.nPes,
    engines: opt.engines,
    shard: opt.shard,
    outDir: opt.outDir,
    formations: FORMATIONS,
    styles: STYLES.map((style) => ({ id: style, label: STYLE_LABELS[style] })),
    axes: AXES,
    mentalities: MENTALITIES,
    method: {
      equalStrength: '双方使用同一份 AI 球员名单（createInitialGame(20261218).aiTeams 排序后第一队），同熟练度 tacticsStage=25',
      swap: '每个种子 A 主 / A 客各一场，胜率按 A 视角合并',
      fastEngine: 'MatchEngine rulesVersion=2, keeperOnTargetXg, homeAtmosphereScale=0.5, rebalanceV2, normalShotGoalBase=0.28',
      pesEngine: 'PesEngine（server/match-job.ts live 分支，未传抽象参数）',
      environment: '标准晴夜草场（无风/晴天/草皮）',
    },
  }

  const cells: CellSpec[] = [
    ...(experiments.formation ? pairCells('pair-formation', 'formation') : []),
    ...(experiments.style ? pairCells('pair-style', 'style') : []),
    ...(experiments.arm ? armCells() : []),
  ]
  const plan = {
    cells,
    nByEngine: (engine: EngineKind) => nFor(opt, engine),
    label: 'matrices',
  }
  log(`matrices: ${cells.length} cells × ${opt.engines.length} engines, nFast=${opt.nFast}, nPes=${opt.nPes}, shard=${opt.shard.index}/${opt.shard.count}`)
  runPlan(opt, plan)

  const armFiles = loadCells(opt, 'arm')
  // 汇总永远覆盖全部实验：只跑了其中一部分时，其它格子按 unsampled 标注，避免把上一次的
  // 完整结果覆盖成“只剩本次 --only 的子集”。
  const formationFiles = loadCells(opt, 'pair-formation')
  const styleFiles = loadCells(opt, 'pair-style')

  /* ---------- 阵型/风格胜率矩阵 ---------- */
  const matrixOf = (files: Map<EngineKind, Map<string, CellFile>>, experiment: string, entities: string[], kind: 'formation' | 'style') => {
    const output: Record<string, unknown> = { entities, cells: [] as unknown[], unsampled: [] as string[] }
    const cellsOut: unknown[] = []
    const unsampled: string[] = []
    // 同一对球队的两个方向不是独立样本：按“对”做两侧二项检验（胜/负，平局不计），
    // 再对全部对做 Holm–Bonferroni 校正，避免 45/55 个格子刷出假显著。
    const pairTests = new Map<string, { wins: number; losses: number }>()
    for (let i = 0; i < entities.length; i++) {
      for (let j = 0; j < entities.length; j++) {
        if (i === j) continue
        const a = entities[i]!
        const b = entities[j]!
        const forward = i < j
        const id = forward ? `${slug(a)}_vs_${slug(b)}` : `${slug(b)}_vs_${slug(a)}`
        const entry: Record<string, unknown> = { a, b, kind } as unknown as Record<string, unknown> & Record<EngineKind, Record<string, unknown>>
        let sampledAny = false
        for (const engine of ['pes', 'fast'] as EngineKind[]) {
          const file = files.get(engine)?.get(id)
          const metrics = metricsOf(file, derivedSeed(opt.seed, experiment, id, engine))
          if (!metrics) {
            entry[engine] = { sampled: false }
            unsampled.push(`${experiment}|${engine}|${id}`)
            continue
          }
          sampledAny = true
          const winsA = metrics.rows.filter((row) => row.goalsA > row.goalsB).length
          const lossesA = metrics.rows.filter((row) => row.goalsA < row.goalsB).length
          pairTests.set(`${engine}|${id}`, { wins: winsA, losses: lossesA })
          const target = forward ? metrics.a : metrics.b
          const opponent = forward ? metrics.b : metrics.a
          const pts = forward ? pointsPerMatchCI(metrics.rows, derivedSeed(opt.seed, 'pts', id, engine)) : pointsPerMatchCI(metrics.rows.map(flip), derivedSeed(opt.seed, 'pts', id, engine) ^ 7)
          entry[engine] = {
            sampled: true,
            n: target.n,
            winRate: target.winRate,
            winRateCI: target.winRateCI,
            drawRate: target.drawRate,
            lossRate: target.lossRate,
            pointsPerMatch: target.pointsPerMatch,
            pointsPerMatchCI: [round(pts.lo), round(pts.hi)],
            xgFor: target.xgFor,
            xgAgainst: target.xgAgainst,
            goalsFor: round(target.goalsFor / Math.max(1, target.n)),
            goalsAgainst: round(target.goalsAgainst / Math.max(1, target.n)),
            opponentXgFor: opponent.xgFor,
            stamina: target.stamina,
            possession: target.possession,
            passRate: target.passRate,
          }
        }
        if (!sampledAny) continue
        cellsOut.push(entry)
      }
    }
    // Holm 校正：每个引擎内把所有 unordered pair 的 p 值一起校正，再回填到两个方向。
    for (const engine of ['pes', 'fast'] as EngineKind[]) {
      const keys = [...pairTests.keys()].filter((key) => key.startsWith(`${engine}|`))
      const raw = keys.map((key) => {
        const test = pairTests.get(key)!
        return binomialTwoSided(test.wins, test.losses)
      })
      const adjusted = holm(raw)
      const map = new Map<string, { p: number; pAdj: number }>()
      keys.forEach((key, index) => map.set(key.slice(engine.length + 1), { p: raw[index]!, pAdj: adjusted[index]! }))
      for (const cell of cellsOut as Record<string, unknown>[]) {
        const a = String(cell.a)
        const b = String(cell.b)
        const id = entities.indexOf(a) < entities.indexOf(b) ? `${slug(a)}_vs_${slug(b)}` : `${slug(b)}_vs_${slug(a)}`
        const data = cell[engine] as Record<string, unknown> | undefined
        const test = map.get(id)
        if (data && test) {
          data.p = round(test.p, 6)
          data.pAdj = round(test.pAdj, 6)
          data.symmetric = test.pAdj >= 0.05
        }
      }
    }
    output.cells = cellsOut
    output.unsampled = unsampled
    output.symmetryRanking = (cellsOut as Record<string, unknown>[])
      .flatMap((cell) => {
        const a = String(cell.a)
        const b = String(cell.b)
        const rows: Record<string, unknown>[] = []
        for (const engine of ['pes', 'fast'] as EngineKind[]) {
          const data = cell[engine] as Record<string, unknown> | undefined
          if (!data?.sampled) continue
          rows.push({
            engine,
            a,
            b,
            n: data.n,
            winRate: data.winRate,
            winRateCI: data.winRateCI,
            p: data.p,
            pAdj: data.pAdj,
            deviationPp: round((Number(data.winRate) - 0.5) * 100, 2),
            verdict: data.pAdj !== undefined && Number(data.pAdj) < 0.05 ? (Number(data.winRate) > 0.5 ? 'a-dominant' : 'b-dominant') : 'symmetric',
          })
        }
        return rows
      })
      .sort((x, y) => Math.abs(Number(y.pAdj === undefined ? 1 : (y as Record<string, unknown>).pAdj)) - Math.abs(Number(x.pAdj === undefined ? 1 : (x as Record<string, unknown>).pAdj)) || Math.abs(Number(y.deviationPp)) - Math.abs(Number(x.deviationPp)))
    return output
  }

  const formationMatrix = matrixOf(formationFiles, 'pair-formation', FORMATIONS, 'formation')
  const styleMatrix = matrixOf(styleFiles, 'pair-style', [...STYLES], 'style')

  /* ---------- 克制矩阵（得分份额 − 50%）---------- */
  const counterMatrix = (matrix: { cells?: unknown[] }) => {
    const cells = (matrix.cells ?? []) as { a: string; b: string; pes?: Record<string, number | boolean | unknown>; fast?: Record<string, number | boolean | unknown> }[]
    return cells
      .map((entry) => {
        const out: Record<string, unknown> = { a: entry.a, b: entry.b }
        for (const engine of ['pes', 'fast'] as EngineKind[]) {
          const data = entry[engine] as { sampled?: boolean; pointsPerMatch?: number; pointsPerMatchCI?: [number, number]; n?: number } | undefined
          if (!data?.sampled) {
            out[engine] = { sampled: false }
            continue
          }
          out[engine] = {
            sampled: true,
            n: data.n,
            pointsShare: round((data.pointsPerMatch ?? 0) / 3),
            pointsShareDelta: round((data.pointsPerMatch ?? 0) / 3 - 0.5),
            // 得分份额 95% CI 下界 > 0.5 → 有统计意义的克制；上界 < 0.5 → 被克制。
            verdict: (data.pointsPerMatchCI?.[0] ?? 0) / 3 > 0.5 ? 'counter' : (data.pointsPerMatchCI?.[1] ?? 3) / 3 < 0.5 ? 'countered' : 'inconclusive',
          }
        }
        return out
      })
      .sort((x, y) => String(x.a).localeCompare(String(y.a)) || String(x.b).localeCompare(String(y.b)))
  }

  /* ---------- 体能成本（相对基线的终场体力差）---------- */
  const armRows = (engine: EngineKind, id: string): MatchRow[] => armFiles.get(engine)?.get(id)?.rows ?? []
  const baseline = (engine: EngineKind) => {
    const rows = armRows(engine, 'baseline-neutral')
    return rows.length ? aggregate(rows, derivedSeed(opt.seed, 'arm', 'baseline-neutral', engine)) : null
  }
  const staminaRows: Record<string, unknown>[] = []
  for (const arm of armList()) {
    if (arm.kind === 'baseline') continue
    for (const engine of opt.engines) {
      const rows = armRows(engine, slug(arm.id))
      const base = baseline(engine)
      if (!rows.length || !base) {
        staminaRows.push({ arm: arm.id, label: arm.label, kind: arm.kind, variant: arm.variant, engine, sampled: false })
        continue
      }
      const metrics = aggregate(rows, derivedSeed(opt.seed, 'arm', slug(arm.id), engine))
      staminaRows.push({
        arm: arm.id,
        label: arm.label,
        kind: arm.kind,
        variant: arm.variant,
        engine,
        sampled: true,
        n: metrics.n,
        winRate: metrics.winRate,
        winRateCI: metrics.winRateCI,
        staminaPct: metrics.stamina,
        staminaDeltaPp: round(metrics.stamina - base.stamina, 2),
        minStaminaPct: metrics.minStamina,
        distanceKm: metrics.distance,
        distanceDeltaKm: round(metrics.distance - base.distance, 3),
        xgFor: metrics.xgFor,
        xgAgainst: metrics.xgAgainst,
        shotRate: metrics.shotsFor,
        defenseYield: metrics.xgAgainst,
        passRate: metrics.passRate,
      })
    }
  }

  /* ---------- 双引擎相对产出差（同种子配对）---------- */
  const dualDelta: Record<string, unknown>[] = []
  for (const arm of armList()) {
    if (arm.kind === 'baseline') continue
    const id = slug(arm.id)
    const fastRows = armRows('fast', id)
    const pesRows = armRows('pes', id)
    const paired = fastRows.length && pesRows.length
      ? pairedEngineDelta(fastRows, pesRows, derivedSeed(opt.seed, 'delta', id))
      : null
    dualDelta.push({
      arm: arm.id,
      label: arm.label,
      kind: arm.kind,
      variant: arm.variant,
      fastN: fastRows.length,
      pesN: pesRows.length,
      ...(paired ?? { n: 0, fast: null, pes: null, delta: null, ci: [null, null] }),
      verdict: !paired
        ? 'unsampled'
        : paired.ci[0]! > 0
          ? 'fast-better'
          : paired.ci[1]! < 0
            ? 'pes-better'
            : 'within-noise',
    })
  }

  const output = {
    meta,
    formationMatrix,
    styleMatrix,
    counterMatrix: {
      formation: counterMatrix(formationMatrix as { cells?: unknown[] }),
      style: counterMatrix(styleMatrix as { cells?: unknown[] }),
    },
    staminaCost: staminaRows,
    dualEngineDelta: dualDelta,
    unsampled: [
      ...((formationMatrix as { unsampled?: string[] }).unsampled ?? []),
      ...((styleMatrix as { unsampled?: string[] }).unsampled ?? []),
    ],
    wallMs: Date.now() - started,
  }
  // 实际落盘的样本量（CLI 的 n 只是目标值；续跑/分片后以磁盘为准）。
  for (const engine of ['pes', 'fast'] as EngineKind[]) {
    const counts: number[] = []
    for (const files of [formationFiles, styleFiles, armFiles]) {
      for (const file of files.get(engine)?.values() ?? []) counts.push(file.rows.length)
    }
    observed[engine] = counts.length
      ? { cells: counts.length, minRows: Math.min(...counts), maxRows: Math.max(...counts) }
      : { cells: 0, minRows: 0, maxRows: 0 }
  }
  ;(output.meta as Record<string, unknown>).observed = observed
  writeJsonAtomic(join(opt.outDir, opt.shard.count > 1 ? `matrices.shard${opt.shard.index}.json` : 'matrices.json'), output)
  if (opt.shard.count === 1) {
    writeCsv(join(opt.outDir, 'stamina-cost.csv'), [
      ['arm', 'label', 'kind', 'variant', 'engine', 'sampled', 'n', 'winRate', 'winRateLo', 'winRateHi', 'staminaPct', 'staminaDeltaPp', 'minStaminaPct', 'distanceKm', 'distanceDeltaKm', 'xgFor', 'xgAgainst', 'shotRate', 'passRate'],
      ...staminaRows.map((row) => [
        String(row.arm ?? ''), String(row.label ?? ''), String(row.kind ?? ''), String(row.variant ?? ''), String(row.engine ?? ''),
        Boolean(row.sampled), Number(row.n ?? 0), Number(row.winRate ?? 0),
        Number((row.winRateCI as [number, number] | undefined)?.[0] ?? 0), Number((row.winRateCI as [number, number] | undefined)?.[1] ?? 0),
        Number(row.staminaPct ?? 0), Number(row.staminaDeltaPp ?? 0), Number(row.minStaminaPct ?? 0), Number(row.distanceKm ?? 0), Number(row.distanceDeltaKm ?? 0),
        Number(row.xgFor ?? 0), Number(row.xgAgainst ?? 0), Number(row.shotRate ?? 0), Number(row.passRate ?? 0),
      ]),
    ])
    writeCsv(join(opt.outDir, 'dual-engine-delta.csv'), [
      ['arm', 'label', 'kind', 'variant', 'fastN', 'pesN', 'n', 'fastPoints', 'pesPoints', 'delta', 'ciLo', 'ciHi', 'verdict'],
      ...dualDelta.map((row) => [
        String(row.arm ?? ''), String(row.label ?? ''), String(row.kind ?? ''), String(row.variant ?? ''),
        Number(row.fastN ?? 0), Number(row.pesN ?? 0), Number(row.n ?? 0), Number(row.fast ?? 0), Number(row.pes ?? 0), Number(row.delta ?? 0),
        Number((row.ci as [number | null, number | null] | undefined)?.[0] ?? 0), Number((row.ci as [number | null, number | null] | undefined)?.[1] ?? 0),
        String(row.verdict ?? 'unsampled'),
      ]),
    ])
    if ((formationMatrix as { cells?: unknown[] }).cells) writeMatrixCsv(opt, 'formation-matrix.csv', formationMatrix as MatrixLike)
    if ((styleMatrix as { cells?: unknown[] }).cells) writeMatrixCsv(opt, 'style-matrix.csv', styleMatrix as MatrixLike)
    const counter = output.counterMatrix
    writeCsv(join(opt.outDir, 'counter-matrix.csv'), [
      ['kind', 'a', 'b', 'engine', 'sampled', 'n', 'pointsShare', 'pointsShareDelta', 'verdict'],
      ...Object.entries(counter).flatMap(([kind, list]) => {
        if (!Array.isArray(list)) return []
        return (list as Record<string, Record<string, unknown>>[]).flatMap((entry) =>
          (['pes', 'fast'] as EngineKind[]).map((engine) => {
            const data = entry[engine] ?? {}
            return [
              String(kind), String(entry.a ?? ''), String(entry.b ?? ''), String(engine),
              Boolean(data.sampled), Number(data.n ?? 0), Number(data.pointsShare ?? 0),
              Number(data.pointsShareDelta ?? 0), String(data.verdict ?? 'unsampled'),
            ]
          }),
        )
      }),
    ])
  }
  log(`matrices done in ${Math.round((Date.now() - started) / 1000)}s`)
  if (opt.shard.count === 1) log(`输出：${join(opt.outDir, 'matrices.json')}`)
}

type MatrixLike = { entities?: string[]; cells?: Record<string, unknown>[] }

function writeMatrixCsv(opt: CliOptions, name: string, matrix: MatrixLike): void {
  const rows: (string | number | boolean | null | undefined)[][] = [
    ['a', 'b', 'engine', 'sampled', 'n', 'winRate', 'winRateLo', 'winRateHi', 'drawRate', 'lossRate', 'pointsPerMatch', 'pointsLo', 'pointsHi', 'xgFor', 'xgAgainst', 'stamina', 'passRate'],
  ]
  for (const cell of matrix.cells ?? []) {
    for (const engine of ['pes', 'fast'] as EngineKind[]) {
      const data = (cell[engine] ?? {}) as Record<string, unknown>
      const ci = (data.winRateCI ?? []) as number[]
      const pts = (data.pointsPerMatchCI ?? []) as number[]
      rows.push([
        cell.a as string, cell.b as string, engine, data.sampled as boolean, data.n as number,
        data.winRate as number, ci[0], ci[1], data.drawRate as number, data.lossRate as number,
        data.pointsPerMatch as number, pts[0], pts[1], data.xgFor as number, data.xgAgainst as number,
        data.stamina as number, data.passRate as number,
      ])
    }
  }
  writeCsv(join(opt.outDir, name), rows)
}

main()
