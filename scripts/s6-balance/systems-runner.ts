/**
 * worker-systems 的实验运行器（只读，不写存档）。
 *
 * 与 server/match-job.ts 的正式初始化保持一致：
 * - 球队输入统一由 teamInputFromLineup 生成（和锁阵后送到引擎的是同一种 MatchTeamInput）；
 * - 快速模拟 = MatchEngine + rulesVersion 2 + keeperOnTargetXg/homeAtmosphereScale 0.5/rebalanceV2/normalShotGoalBase 0.28
 *   （与 server/match-job.ts 的 AI-vs-AI 分支、src/game/match/setup.ts 的 ABSTRACT_MATCH_BALANCE 相同）；
 * - 直播/真人引擎 = PesEngine（server/match-job.ts 的 live 分支，不传上述抽象参数）。
 *
 * 该文件是 scripts/s6-balance/matrices.ts 与 scripts/s6-balance/s6-systems.ts 共用的工具，
 * 不属于 worker-core 的 core.ts；若 core.ts 落地后提供等价 helper，则以 core.ts 为准。
 */
import { createInitialGame } from '../../src/game/state.ts'
import { autoFillLineup } from '../../src/game/squad.ts'
import { teamInputFromLineup } from '../../src/game/match/setup.ts'
import { MatchEngine } from '../../src/game/match/engine.ts'
import { PesEngine } from '../../src/game/pes/engine.ts'
import { LOGIC_MATCH_SECONDS } from '../../src/game/match/time.ts'
import {
  instructionsFromLegacyTactics,
  legacyTacticsFromInstructions,
  type StyleId,
  type TacticalInstructionsV2,
} from '../../src/game/pes/tactics.ts'
import type { MatchState, MatchSkillAggregate, MatchTeamInput } from '../../src/game/match/types.ts'
import type { MatchEnvironment } from '../../src/game/match/environment.ts'
import type {
  FormationId,
  MatchMentality,
  Player,
  PlayerMatchStats,
  Position,
  PositionFacilityId,
  SkillId,
  SkillTier,
  TraitId,
} from '../../src/game/types.ts'
import type { StyleImprint } from '../../src/game/style-imprint.ts'
import type { PairChemistryBond } from '../../src/game/types.ts'

export type EngineKind = 'pes' | 'fast'

export const ENGINE_KINDS: readonly EngineKind[] = ['pes', 'fast']

/** 单队实验输入（所有变量都在这里，其它一律保持基线）。 */
export type TeamSpec = {
  label: string
  formationId: FormationId
  /** 新十二项指令；给了就走新战术分支（和线上一样）。 */
  instructions?: TacticalInstructionsV2
  tacticalStyle?: StyleId
  /** 赛前心态（通过 setTactics 在开球时应用，等价于真人教练的赛前心态）。 */
  mentality?: MatchMentality
  positionComplex?: Partial<Record<PositionFacilityId, number>>
  weatherStage?: number
  stadiumStage?: number
  weatherHomeAdvantage?: boolean
  chemistry?: Record<string, number>
  chemistryBonds?: Record<string, PairChemistryBond>
  chemistryBondVersion?: 1
  /** 只施加给首发 11 人。 */
  skills?: SkillId[]
  /** 按球员主位置施加技能（模拟真实使用：技能只装在对应位置的人身上）。 */
  skillsByPosition?: Partial<Record<Position, SkillId[]>>
  /** 在原有技能基础上追加（保留名单自带技能，单变量实验用）。 */
  addSkills?: SkillId[]
  /** 在原有技能基础上按主位置追加。 */
  addSkillsByPosition?: Partial<Record<Position, SkillId[]>>
  /** 不去重地追加（只用于“重复施加”探针：模拟旧存档里同一技能出现两次）。 */
  appendRawSkillsByPosition?: Partial<Record<Position, SkillId[]>>
  skillTiers?: Partial<Record<SkillId, SkillTier>>
  traitId?: TraitId
  styleImprint?: StyleImprint
  /** 按球员主位置施加球风烙印。 */
  styleImprintByPosition?: Partial<Record<string, StyleImprint>>
  routeId?: string
  /** 战术研究室阶段（决定熟练度）；缺省 25 = 满级战术室。 */
  tacticsStage?: number
  /** 直接覆盖熟练度（0–1），用于熟练度专项；缺省由 tacticsStage 计算。 */
  familiarity?: number
}

export type MatchInputs = { home: MatchTeamInput; away: MatchTeamInput }

export type MatchOutcome = {
  engine: EngineKind
  seed: number
  score: { home: number; away: number }
  stats: MatchState['stats']
  playerStats: PlayerMatchStats[]
  skillStats: MatchSkillAggregate[]
  events: {
    goals: number
    shots: number
    shotsOnTarget: number
    saves: number
    spills: number
    tackles: number
    interceptions: number
    fouls: number
    corners: number
    passAttempts: number
    passCompleted: number
    styleImprintActions: number
    chemistryNotes: number
    /** 比赛日志里出现过的临场/战术事件条数（换人、喊话、计划切换）。 */
    tacticalLog: number
    /** 同一球员同一技能在 skills 数组里出现多次的条目（重复施加入口）。 */
    duplicateSkills: string[]
  }
  /** 按位置分组的球风烙印触发次数（位置 → 次数）。 */
  imprintByPosition: Record<string, number>
  /** 按位置分组的终场体力（位置 → 百分比；只统计主队/客队各自的场上球员）。 */
  staminaByPosition: Record<string, { home: number; away: number }>
  /** 每名首发球员的体力剩余（按 side+sourceId 索引）。 */
  staminaLeft: Record<string, number>
  /** 本场出场球员的场上位置/职责（按 match player id 索引）；用于按位置拆分技能触发。 */
  positions: Record<string, { side: 'home' | 'away'; position: string; role: string }>
  homePossession: number
  awayPossession: number
  wallMs: number
}

let rosterCache: { seed: number; players: Player[] } | null = null

/** 固定初始世界（只取 AI 名单做双方共用的“同实力”球员池）。 */
export function baseRoster(worldSeed = 20261218): Player[] {
  if (rosterCache?.seed === worldSeed) return structuredClone(rosterCache.players)
  const game = createInitialGame(worldSeed)
  const sorted = [...game.aiTeams].sort((a, b) => String(a.id).localeCompare(String(b.id)))
  const team = sorted[0]!
  const players = structuredClone(team.players)
  rosterCache = { seed: worldSeed, players }
  return structuredClone(players)
}

function identityOf(label: string, side: 'home' | 'away') {
  return {
    id: `${side}-${label}`,
    name: `${side === 'home' ? '主' : '客'}-${label}`,
    color: side === 'home' ? '#2b6cff' : '#e04040',
    accent: side === 'home' ? '#ffffff' : '#111111',
  }
}

function primaryPosition(player: Player): string {
  let best = 'CM'
  let value = -1
  for (const [position, score] of Object.entries(player.positions)) {
    if (typeof score === 'number' && score > value) {
      value = score
      best = position
    }
  }
  return best
}

/** 用同一位球员池为指定阵型/指令生成球队输入（双方共用同一名单 = 同实力）。 */
export function buildTeam(
  spec: TeamSpec,
  side: 'home' | 'away',
  roster: Player[] = baseRoster(),
): MatchTeamInput {
  const players = structuredClone(roster)
  for (const player of players) {
    const primary = primaryPosition(player)
    const positionalSkills = spec.skillsByPosition?.[primary as Position]
    if (spec.skills?.length || positionalSkills?.length) player.skills = [...(spec.skills ?? []), ...(positionalSkills ?? [])]
    const added = [...(spec.addSkills ?? []), ...(spec.addSkillsByPosition?.[primary as Position] ?? [])]
    if (added.length) {
      for (const skillId of added) if (!player.skills.includes(skillId)) player.skills.push(skillId)
    }
    const raw = spec.appendRawSkillsByPosition?.[primary as Position]
    if (raw?.length) player.skills.push(...raw)
    if (spec.skillTiers) player.skillTiers = { ...spec.skillTiers }
    if (spec.traitId) player.traitId = spec.traitId
    const positionalImprint = spec.styleImprintByPosition?.[primary]
    if (positionalImprint) player.styleImprint = structuredClone(positionalImprint)
    else if (spec.styleImprint) player.styleImprint = structuredClone(spec.styleImprint)
    if (spec.routeId) player.routeId = spec.routeId as Player['routeId']
  }
  const instructions = spec.instructions
  const tactics = instructions ? legacyTacticsFromInstructions(instructions) : undefined
  const lineup = autoFillLineup(players, spec.formationId, tactics)
  if (instructions) {
    lineup.tacticalInstructions = structuredClone(instructions)
    lineup.tacticalStyle = spec.tacticalStyle
    lineup.tactics = legacyTacticsFromInstructions(instructions)
  }
  const input = teamInputFromLineup(players, lineup, identityOf(spec.label, side), {
    tacticsStage: spec.tacticsStage ?? 25,
  })
  if (instructions && spec.familiarity !== undefined) input.familiarity = spec.familiarity
  if (spec.positionComplex && Object.keys(spec.positionComplex).length) input.positionComplex = { ...spec.positionComplex }
  if (typeof spec.weatherStage === 'number' && spec.weatherStage > 0) input.weatherStage = spec.weatherStage
  if (side === 'home' && typeof spec.stadiumStage === 'number' && spec.stadiumStage > 0) input.stadiumStage = spec.stadiumStage
  if (side === 'home' && spec.weatherHomeAdvantage) input.weatherHomeAdvantage = true
  if (spec.chemistry) input.chemistry = { ...spec.chemistry }
  if (spec.chemistryBonds) input.chemistryBonds = structuredClone(spec.chemistryBonds)
  if (spec.chemistryBondVersion) input.chemistryBondVersion = spec.chemistryBondVersion
  return input
}

export function buildInputs(homeSpec: TeamSpec, awaySpec: TeamSpec, roster = baseRoster()): MatchInputs {
  return { home: buildTeam(homeSpec, 'home', roster), away: buildTeam(awaySpec, 'away', roster) }
}

function collectOutcome(
  engine: EngineKind,
  seed: number,
  state: MatchState,
  wallMs: number,
): MatchOutcome {
  const playerStats: PlayerMatchStats[] = []
  for (const team of state.teams) {
    for (const player of [...team.players, ...team.bench]) playerStats.push(structuredClone(player.stats))
  }
  let saves = 0
  let spills = 0
  let tacticalLog = 0
  for (const entry of state.log) {
    if (entry.type === 'save') {
      saves++
      if (entry.text.includes('脱手') || entry.text.includes('没有抱稳')) spills++
    }
    if (entry.type === 'sub' || entry.type === 'shout' || entry.type === 'tactic') tacticalLog++
  }
  const staminaLeft: Record<string, number> = {}
  const positions: Record<string, { side: 'home' | 'away'; position: string; role: string }> = {}
  for (const team of state.teams) {
    for (const player of [...team.players, ...team.bench]) {
      staminaLeft[player.id] = Math.round((player.stamina / Math.max(1, player.maxStamina)) * 1000) / 10
      positions[player.id] = { side: player.side, position: player.position, role: player.role }
    }
  }
  const teamEvents = (stats: MatchState['stats']['home']) => ({
    goals: stats.goals,
    shots: stats.shots,
    shotsOnTarget: stats.shotsOnTarget,
    tackles: stats.tackles,
    interceptions: stats.interceptions,
    fouls: stats.fouls,
    corners: stats.corners,
    passAttempts: stats.passes,
    passCompleted: stats.passesCompleted,
  })
  const h = teamEvents(state.stats.home)
  const a = teamEvents(state.stats.away)
  let styleImprintActions = 0
  for (const ps of playerStats) styleImprintActions += ps.styleImprintActions ?? 0
  const imprintByPosition: Record<string, number> = {}
  const staminaByPosition: Record<string, { home: number; away: number }> = {}
  const staminaSums: Record<string, { home: number; homeN: number; away: number; awayN: number }> = {}
  for (const team of state.teams) {
    for (const player of team.players) {
      if (!player.onPitch) continue
      const bucket = (staminaSums[player.position] ??= { home: 0, homeN: 0, away: 0, awayN: 0 })
      const value = (player.stamina / Math.max(1, player.maxStamina)) * 100
      if (player.side === 'home') {
        bucket.home += value
        bucket.homeN++
      } else {
        bucket.away += value
        bucket.awayN++
      }
    }
  }
  for (const [position, bucket] of Object.entries(staminaSums)) {
    staminaByPosition[position] = {
      home: bucket.homeN ? Math.round((bucket.home / bucket.homeN) * 10) / 10 : Number.NaN,
      away: bucket.awayN ? Math.round((bucket.away / bucket.awayN) * 10) / 10 : Number.NaN,
    }
  }
  const duplicateSkills: string[] = []
  for (const team of state.teams) {
    for (const player of [...team.players, ...team.bench]) {
      const actions = player.stats.styleImprintActions ?? 0
      if (actions > 0) imprintByPosition[player.position] = (imprintByPosition[player.position] ?? 0) + actions
      const seen = new Set<string>()
      for (const skillId of player.skills) {
        if (seen.has(skillId)) duplicateSkills.push(`${player.side}:${player.sourceId}:${skillId}`)
        seen.add(skillId)
      }
    }
  }
  return {
    engine,
    seed,
    score: { ...state.score },
    stats: structuredClone(state.stats),
    playerStats,
    skillStats: structuredClone(state.skillStats),
    events: {
      goals: state.score.home + state.score.away,
      shots: h.shots + a.shots,
      shotsOnTarget: h.shotsOnTarget + a.shotsOnTarget,
      saves,
      spills,
      tackles: h.tackles + a.tackles,
      interceptions: h.interceptions + a.interceptions,
      fouls: h.fouls + a.fouls,
      corners: h.corners + a.corners,
      passAttempts: h.passAttempts + a.passAttempts,
      passCompleted: h.passCompleted + a.passCompleted,
      styleImprintActions,
      chemistryNotes: 0,
      tacticalLog,
      duplicateSkills,
    },
    staminaLeft,
    positions,
    imprintByPosition,
    staminaByPosition,
    homePossession: state.stats.home.possession,
    awayPossession: state.stats.away.possession,
    wallMs,
  }
}

export type RunOptions = {
  environment?: MatchEnvironment
  /** 赛前心态（等价真人教练锁阵后的 setTactics）。 */
  mentality?: { home?: MatchMentality; away?: MatchMentality }
}

/** 跑一场，引擎参数与 server/match-job.ts 对齐。 */
export function runMatch(
  engineKind: EngineKind,
  inputs: MatchInputs,
  seed: number,
  options: RunOptions = {},
): MatchOutcome {
  const startedAt = Date.now()
  const environment = options.environment ? { environment: structuredClone(options.environment) } : {}
  const engine = engineKind === 'pes'
    ? new PesEngine({
        seed,
        ...environment,
        home: structuredClone(inputs.home),
        away: structuredClone(inputs.away),
        knockout: false,
        durationSeconds: LOGIC_MATCH_SECONDS,
        offside: true,
        noInjuries: true,
      })
    : new MatchEngine({
        seed,
        ...environment,
        home: structuredClone(inputs.home),
        away: structuredClone(inputs.away),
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
  if (options.mentality?.home) engine.setTactics(options.mentality.home, 'home', 0)
  if (options.mentality?.away) engine.setTactics(options.mentality.away, 'away', 0)
  const state = engine.simulate()
  return collectOutcome(engineKind, seed, state, Date.now() - startedAt)
}

/** 主客互换：同一对输入交换 home/away 再踢一场，消除固定主队偏差。 */
export function swapInputs(inputs: MatchInputs): MatchInputs {
  return { home: structuredClone(inputs.away), away: structuredClone(inputs.home) }
}

/** 把互换后的比分写回“原始主客方向”（原 away 实际是 home）。 */
export function unswapScore(score: { home: number; away: number }) {
  return { home: score.away, away: score.home }
}
