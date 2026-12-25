import type { Chemistry, GameState, Lineup, MatchContext, MatchRecord, MatchTeamStats, Player, RoleId } from '../types.ts'
import { chemistryBondSnapshot, chemistrySnapshot, inferPlayerPrimaryRole, sanitizeChemistryLocks } from '../chemistry.ts'
import { isPositionComplexUnlocked, positionComplexSnapshot, settlePositionComplex } from '../position-complex.ts'
import { GAME_DAY_MS } from '../calendar.ts'
import { findClassicDerby, isRivalryUnlocked, resolveDerbyInfo } from '../rivalry.ts'
import type { AITeam } from '../types.ts'
import type { MatchTeamInput } from './types.ts'
import { FORMATIONS } from '../data/formations.ts'
import { MatchEngine, normalizePossession } from './engine.ts'
import { PesEngine, type GameEngine } from '../pes/engine.ts'
import { cloneInstructions, instructionsFromLegacyTactics, legacyTacticsFromInstructions } from '../pes/tactics.ts'
import { aiNeedsRotation, aiRotatedLineup, autoFillLineup, computeBaseLineupFamiliarity, computeLineupFamiliarity, repairAIStartingLineup, STARTERS, validateLineup } from '../squad.ts'
import { applyAITacticsToLineup, applyEliteAICoaching, defaultAIAutoSubs, defaultAITacticsStage, hasEliteAICoaching } from '../ai-tactics.ts'
import { cloneSlotPreferencesMap } from '../action-preferences.ts'
import { sanitizeSetPiecePlan } from '../pes/set-piece-plan.ts'
import { injuryUntil, prepareMatchInjuries } from '../injury.ts'
import { suspendedPlayerIds } from '../discipline.ts'
import { relationshipStrikeIds } from '../satisfaction-game.ts'
import { satisfactionMatchEffects } from '../satisfaction-effects.ts'
import { routinesForLineup } from '../set-piece-routines.ts'
import { hasPreMatchRotation, rotatePreMatch } from '../pre-match-rotation.ts'
import { ffpClubContext, isFfpActive, resolveRegisteredIds } from '../ffp.ts'
import { emptyAutoSubs } from './management.ts'
import { LOGIC_MATCH_SECONDS } from './time.ts'
import { isOfficialEnvironmentContext } from './official-environment.ts'
import { isFacilityAvailable, matchPerformanceOf } from '../economy.ts'
import { performanceRating, performanceRoleFor } from './performance.ts'
import { legendCoachClubId, legendCoachForClub } from '../legend-coaches.ts'
import { coachBondIdsFor } from '../legend-coach-bond.ts'
import { staffAwayComposureBonus, staffInjuryDurationMultiplier, staffInjuryRiskMultiplier } from '../club-staff.ts'

// Shared by automatic league fixtures and AI matches, not by saved replays or PES.
const ABSTRACT_MATCH_BALANCE = {
  keeperOnTargetXg: true,
  homeAtmosphereScale: 0.5,
  rebalanceV2: true,
  normalShotGoalBase: 0.28,
} as const

export type TeamIdentity = { id: string; name: string; color: string; accent: string }

export function withChemistry(
  input: MatchTeamInput,
  store: Chemistry | undefined,
  now: number,
  gameDayMs = GAME_DAY_MS,
  locks?: Record<string, string[]>,
): MatchTeamInput {
  const ids = [...input.starters.map(p => p.player.id), ...input.bench.map(p => p.id)]
  const rolesByPlayer: Record<string, RoleId> = {}
  for (const s of input.starters) rolesByPlayer[s.player.id] = s.role
  for (const b of input.bench) if (!rolesByPlayer[b.id]) rolesByPlayer[b.id] = inferPlayerPrimaryRole(b)
  const scores = chemistrySnapshot(store, ids, now, gameDayMs)
  const bonds = chemistryBondSnapshot(store, ids, now, gameDayMs, rolesByPlayer)
  const cleanLocks = sanitizeChemistryLocks(locks, new Set(ids))
  if (Object.keys(scores).length) input.chemistry = scores
  if (Object.keys(bonds).length) input.chemistryBonds = bonds
  if (cleanLocks) input.chemistryLocks = cleanLocks
  input.chemistryBondVersion = 1
  return input
}

export function teamInputFromLineup(
  roster: Player[],
  lineup: Lineup,
  identity: TeamIdentity,
  options?: {
    tacticsStage?: number
    legendCoachClubId?: string
    coachBondIds?: readonly string[]
    satisfactionEffects?: Readonly<Record<string, import('../satisfaction-effects.ts').SatisfactionMatchEffect>>
    setPieceRoutines?: import('../set-piece-routines.ts').SetPieceRoutines
  },
): MatchTeamInput {
  const check = validateLineup(roster, lineup)
  if (!check.valid) throw new Error(`阵容不合法：${check.errors.join('；')}`)
  const formation = FORMATIONS[lineup.formationId]
  const starters = lineup.starters.map((starter) => {
    const slot = formation.slots.find((item) => item.id === starter.slotId)
    const player = roster.find((item) => item.id === starter.playerId)
    if (!slot || !player) throw new Error('阵容缺少球员或位置')
    return { player, role: starter.role, slotId: starter.slotId }
  })
  const bench = lineup.bench.map((id) => {
    const player = roster.find((item) => item.id === id)
    if (!player) throw new Error('替补球员不存在')
    return player
  })
  const activePlan = lineup.matchPlan && lineup.matchPlan !== 'standard' ? lineup.matchPlan : undefined
  const hasCustomRules = !!(lineup.matchPlanRules?.some((r) => r.enabled))
  const setPiecePlan = sanitizeSetPiecePlan(lineup.setPiecePlan, new Set(roster.map((player) => player.id)))
  const instructions = lineup.tacticalInstructions
    ? cloneInstructions(lineup.tacticalInstructions)
    : activePlan || hasCustomRules
      ? instructionsFromLegacyTactics(lineup.tactics)
      : undefined
  const tactics = instructions ? legacyTacticsFromInstructions(instructions) : { ...lineup.tactics }
  return {
    ...identity,
    ...(options?.legendCoachClubId ? { legendCoachClubId: options.legendCoachClubId } : {}),
    ...(options?.coachBondIds?.length ? { coachBondIds: [...options.coachBondIds] } : {}),
    ...(options?.satisfactionEffects ? { satisfactionEffects: options.satisfactionEffects } : {}),
    formationId: lineup.formationId,
    tactics,
    ...(activePlan ? { matchPlan: activePlan } : {}),
    ...(lineup.autoShout ? { autoShout: true } : {}),
    ...(lineup.slotPreferences ? { slotPreferences: cloneSlotPreferencesMap(lineup.slotPreferences) } : {}),
    ...(setPiecePlan ? { setPiecePlan: structuredClone(setPiecePlan) } : {}),
    ...(options?.setPieceRoutines ? { setPieceRoutines: structuredClone(options.setPieceRoutines) } : lineup.setPieceRoutines ? { setPieceRoutines: structuredClone(lineup.setPieceRoutines) } : {}),
    ...(hasCustomRules
      ? {
          ...(lineup.backupTactics?.length ? { backupTactics: structuredClone(lineup.backupTactics) } : {}),
          matchPlanRules: structuredClone(lineup.matchPlanRules!),
          ...(lineup.customPositions && Object.keys(lineup.customPositions).length
            ? { baseCustomPositions: structuredClone(lineup.customPositions) }
            : {}),
          tacticsStage: options?.tacticsStage ?? 1,
        }
      : {}),
    ...(instructions
      ? {
          ...(lineup.tacticalStyle ? { tacticalStyle: lineup.tacticalStyle } : {}),
          instructions,
          familiarity: computeLineupFamiliarity(roster, lineup, options?.tacticsStage ?? 1),
          baseFamiliarity: computeBaseLineupFamiliarity(roster, lineup, options?.tacticsStage ?? 1),
        }
      : {}),
    starters,
    bench,
  }
}

/**
 * 电脑球队（或 AI 接管球队）这一场的首发和替补。rotate：体能低于 80 或受伤的先休息（联赛用；在线教练自己排的阵容不传）。
 * 轮换只影响这一场，存档里的阵容不变。停赛的人先剔除；剔除后阵容不完整时也按轮换重排
 * （不能退回“只看实力”的自动填充，否则体能低的人会被排进首发）。
 */
export function aiMatchLineup(
  ai: AITeam,
  suspended?: Set<string>,
  rotate = false,
  injured?: ReadonlySet<string>,
  repair = false,
  restBelow?: number,
): Lineup {
  const players = suspended?.size ? ai.players.filter((player) => !suspended.has(player.id)) : ai.players
  const tactics = ai.lineup?.tactics ?? ai.tactics
  const intact = players.length === ai.players.length || validateLineup(players, ai.lineup).valid
  const baseLineup = rotate && (!intact || aiNeedsRotation(players, ai.lineup, injured, restBelow))
    ? aiRotatedLineup(players, ai.lineup?.formationId ?? ai.formationId, tactics, ai.lineup, injured, restBelow)
    : intact ? ai.lineup : autoFillLineup(players, ai.formationId, ai.tactics, ai.lineup)
  if (!repair) return baseLineup
  const available = new Set(players.filter(player => !injured?.has(player.id)).map(player => player.id))
  const repaired = repairAIStartingLineup({ players, lineup: baseLineup }, { available }).lineup
  const missing = STARTERS - repaired.starters.length
  if (missing <= 0 || !rotate || !injured?.size) return repaired
  // Keep the rotation policy's injury fallback only when the healthy XI is impossible.
  // Suspended players were already excluded. Match preparation still applies injury penalties.
  const emergency = players.filter(player => injured.has(player.id))
    .sort((a, b) => Number(a.positions.GK > 0) - Number(b.positions.GK > 0) || (b.condition ?? 100) - (a.condition ?? 100))
  for (const player of emergency.slice(0, missing)) available.add(player.id)
  return repairAIStartingLineup({ players, lineup: baseLineup }, { available }).lineup
}

/** 电脑球队（或锁定比赛阵容）的比赛输入（见 aiMatchLineup）。 */
export function teamInputFromAI(
  ai: AITeam,
  suspended?: Set<string>,
  options: {
    rotate?: boolean
    /** 可选体能轮换阈值（默认 80；追杯赛/护连胜时可适当降低以派强阵）。 */
    restBelow?: number
    tacticsStage?: number
    injured?: ReadonlySet<string>
    aiCoach?: boolean
    /** AI 本场追逐未解锁杯赛/成就上限的目标意图。 */
    aiCeilingChase?: import('../types.ts').AICeilingChase
    preserveLineupTactics?: boolean
    /** 正式联赛 AI 的最终首发修复；AI 接管真人队时必须保持 false。 */
    repairLineup?: boolean
    /** 旧队列任务显式传 false，直播重算沿用锁定时的规则。 */
    legendCoaches?: boolean
    /** 内部机制：本赛季教练磨合名单（见 legend-coach-bond.ts），由知道赛季号的调用方解析后传入。 */
    coachBondIds?: readonly string[]
    /** 锁阵时冻结的满意度效应；AI 球队通常不传。 */
    satisfactionEffects?: Readonly<Record<string, import('../satisfaction-effects.ts').SatisfactionMatchEffect>>
    /** 锁阵时冻结的定位球 v2 方案。 */
    setPieceRoutines?: import('../set-piece-routines.ts').SetPieceRoutines
  } = {},
): MatchTeamInput {
  const boundCoachId = options.legendCoaches !== false && legendCoachForClub(ai.legendCoachClubId)
    ? ai.legendCoachClubId : undefined
  const aiCoach = boundCoachId !== undefined || (options.aiCoach ?? true)
  const players = suspended?.size ? ai.players.filter((player) => !suspended.has(player.id)) : ai.players
  const baseLineup = aiMatchLineup(ai, suspended, options.rotate, options.injured, options.repairLineup ?? false, options.restBelow)
  let effectiveLineup = baseLineup
  if (aiCoach && !options.preserveLineupTactics && (baseLineup !== ai.lineup || !baseLineup.tacticalInstructions)) {
    effectiveLineup = baseLineup === ai.lineup ? structuredClone(baseLineup) : baseLineup
    applyAITacticsToLineup(effectiveLineup, {
      players,
      clubStyle: ai.style,
      seedTactics: ai.tactics,
      strength: ai.strength,
      tier: ai.tier,
    })
  } else if (aiCoach && !options.preserveLineupTactics && hasEliteAICoaching(ai)
    && (!baseLineup.autoShout || !baseLineup.slotPreferences)) {
    // 旧阵容已有战术指令但还没保存 AI 行动偏好；只补新字段，不动锁定的战术。
    effectiveLineup = { ...baseLineup }
    applyEliteAICoaching(effectiveLineup, { ...ai, clubStyle: ai.style, seedTactics: ai.tactics })
  }
  const tacticsStage = options.tacticsStage ?? (aiCoach ? defaultAITacticsStage({ ...ai, players, lineup: effectiveLineup }) : 1)
  const coachClubId = boundCoachId ?? (options.legendCoaches !== false && legendCoachForClub(ai.id) ? ai.id : undefined)
  // 旧队列兼容开关（legendCoaches: false）同时关闭磨合：没有教练就没有名单。
  const coachBondIds = coachClubId && options.coachBondIds?.length ? options.coachBondIds : undefined
  return {
    ...teamInputFromLineup(players, effectiveLineup, { id: ai.id, name: ai.name, color: ai.color, accent: ai.accent }, {
      tacticsStage,
      legendCoachClubId: coachClubId,
      ...(coachBondIds ? { coachBondIds } : {}),
      ...(options.satisfactionEffects ? { satisfactionEffects: options.satisfactionEffects } : {}),
      ...(options.setPieceRoutines ? { setPieceRoutines: options.setPieceRoutines } : {}),
    }),
    // 巅峰之旅 221 关起：对手教练给在场球员加属性点（只影响本场比赛）。
    ...(ai.coachBonus ? { coachBonus: structuredClone(ai.coachBonus) } : {}),
    ...(aiCoach
      ? {
          aiCoach: true,
          ...(options.aiCeilingChase ? { aiCeilingChase: { ...options.aiCeilingChase } } : {}),
          autoSubs: defaultAIAutoSubs(),
          ...(boundCoachId || (coachClubId && !options.preserveLineupTactics) ? { autoShout: true } : {}),
        }
      : { autoSubs: { timed: [], staminaBelow: null, onInjury: true } }),
  }
}

/**
 * 两支电脑球队的比赛（联赛、升级附加赛）：体能低于 80 的先休息（rotate 默认开）。
 * seasonIndex（可选）是当前赛季号：给了才解析并应用教练磨合名单，不给则不生效。
 */
export function simulateAIvsAIState(
  home: AITeam,
  away: AITeam,
  seed: number,
  durationSeconds = LOGIC_MATCH_SECONDS,
  injuries?: GameState['injuries'],
  now = Date.now(),
  suspended?: Set<string>,
  rotate = true,
  chemistry?: Chemistry,
  gameDayMs = GAME_DAY_MS,
  homeStadiumStage?: number,
  seasonIndex?: number,
  knockoutOptions?: { knockout?: boolean; shootoutOffset?: { home: number; away: number }; extraTimeVersion?: 1 },
  /** 正式赛环境（S5+）；缺省 = 标准环境，旧比赛逐位不变。 */
  environment?: import('./environment.ts').MatchEnvironment,
  /** 兼容两类调用方：传入对象表示双方全天候训练基地阶段，传入布尔值表示旧版 repairLineup。 */
  weatherStagesOrRepair?: { home?: number; away?: number } | boolean,
  /** 由知道赛事类型的调用方显式开启；默认 false，保持升级附加赛/旧入口行为。 */
  repairLineupArg = false,
) {
  const weatherStages = typeof weatherStagesOrRepair === 'object' ? weatherStagesOrRepair : undefined
  const repairLineup = typeof weatherStagesOrRepair === 'boolean' ? weatherStagesOrRepair : repairLineupArg
  const injuredFor = (team: AITeam) => new Set(
    Object.entries(injuries ?? {})
      .filter(([id, until]) => until > now && team.players.some(player => player.id === id))
      .map(([id]) => id),
  )
  const bondOptions = (team: AITeam) => {
    const ids = coachBondIdsFor(team.id, team, team.players, seasonIndex ?? 0)
    return ids.length ? { coachBondIds: ids } : {}
  }
  const homeInput = withChemistry(teamInputFromAI(home, suspended, { rotate, injured: injuredFor(home), repairLineup, ...bondOptions(home) }), chemistry, now, gameDayMs)
  const awayInput = withChemistry(teamInputFromAI(away, suspended, { rotate, injured: injuredFor(away), repairLineup, ...bondOptions(away) }), chemistry, now, gameDayMs)
  if (typeof homeStadiumStage === 'number' && homeStadiumStage > 0) homeInput.stadiumStage = homeStadiumStage
  if (isFacilityAvailable('weather', seasonIndex ?? 1)) {
    if (typeof weatherStages?.home === 'number' && weatherStages.home > 0) {
      homeInput.weatherStage = weatherStages.home
      homeInput.weatherHomeAdvantage = true
    }
    if (typeof weatherStages?.away === 'number' && weatherStages.away > 0) awayInput.weatherStage = weatherStages.away
  }
  const knockout = Boolean(knockoutOptions?.knockout)
  const engine = new MatchEngine({
    seed,
    ...(environment ? { environment } : {}),
    home: homeInput,
    away: awayInput,
    knockout,
    ...(knockoutOptions?.shootoutOffset ? { shootoutOffset: knockoutOptions.shootoutOffset } : {}),
    ...(knockout && knockoutOptions?.extraTimeVersion === 1 ? { extraTimeVersion: 1 as const } : {}),
    durationSeconds,
    offside: true,
    // 世界后台的批量比赛不需要球场回放，避免给每支 AI 队逐帧复制坐标。
    recordPlayback: false,
    // 后台只产出赛果：用 v2 的整步模拟，避免几百场比赛按 0.1 秒重算跑位。
    // 需要展示的比赛（用户自己的联赛/友谊赛）仍走 v3。
    rulesVersion: 2,
    ...ABSTRACT_MATCH_BALANCE,
  })
  if (isRivalryUnlocked(seasonIndex ?? 0) && findClassicDerby(home, away)) {
    for (const team of engine.state.teams) team.derby = true
  }
  prepareMatchInjuries(engine.state, injuries, now)
  return engine.simulate()
}

export function simulateAIvsAI(home: AITeam, away: AITeam, seed: number): { home: number; away: number } {
  return { ...simulateAIvsAIState(home, away, seed).score }
}

export function createMatchRecord(game: { season?: { index: number }; lineup: Lineup }, state: ReturnType<MatchEngine['serialize']>, context: MatchContext): MatchRecord {
  normalizePossession(state)
  const home = state.teams[0]
  const away = state.teams[1]
  const shootout = state.shootout ? { home: state.shootout.home, away: state.shootout.away } : undefined
  const playerSide = context.homeAway === 'home' ? 'home' : 'away'
  const opponentSide = playerSide === 'home' ? 'away' : 'home'
  let result: MatchRecord['result'] = 'draw'
  if (!context.isLeague && shootout) {
    result = shootout[playerSide] > shootout[opponentSide] ? 'win' : shootout[playerSide] < shootout[opponentSide] ? 'loss' : 'draw'
  } else {
    result = state.score[playerSide] > state.score[opponentSide] ? 'win' : state.score[playerSide] < state.score[opponentSide] ? 'loss' : 'draw'
  }
  const playerStats = state.teams.flatMap((team) => {
    const oppSide = team.side === 'home' ? 'away' : 'home'
    const teamGoalsConceded = state.score[oppSide]
    const teamGoalsScored = state.score[team.side]
    return [...team.players, ...team.bench]
      .filter((player) => player.stats.minutes > 0 || player.stats.touches > 0)
      .map((player) => {
        const stats = { ...player.stats }
        if (stats.number !== undefined && !Number.isFinite(stats.number)) stats.number = 0
        if (!stats.position) stats.position = player.detailedPosition ?? player.position
        const role = performanceRoleFor({
          slotId: player.slotId !== 'bench' ? player.slotId : undefined,
          position: player.position,
          detailedPosition: player.detailedPosition,
        })
        const rating = performanceRating(stats, { role, teamGoalsConceded, teamGoalsScored })
        if (rating !== undefined) stats.rating = rating
        return stats
      })
  })
  const failureStats = (Object.entries(state.failures) as [keyof typeof state.failures, { count: number; examples: string[] }][]).map(
    ([reason, aggregate]) => ({ reason, count: aggregate.count, examples: [...aggregate.examples] }),
  )
  const keyTypes = new Set(['goal', 'penalty', 'save', 'block', 'foul', 'injury', 'sub', 'tactic', 'half', 'full', 'kickoff', 'setpiece'])
  const keyEvents = state.log.filter((entry) => keyTypes.has(entry.type) || (entry.type === 'shout' && entry.shout?.legendCoach))
  return {
    id: `m-${context.recordKey ?? context.seed}-${context.isLeague ? `L${context.round ?? 0}` : 'C'}`,
    seed: context.seed,
    createdAt: Date.now(),
    seasonIndex: game.season?.index ?? 1,
    durationSeconds: state.durationSeconds,
    ...(state.extraTimePlayed ? { playbackSeconds: state.clock } : {}),
    isLeague: context.isLeague,
    mode: context.mode,
    stage: context.stage,
    cupId: context.cupId,
    cupFixtureId: context.cupFixtureId,
    ...(state.environment && isOfficialEnvironmentContext(context) ? { environment: structuredClone(state.environment) } : {}),
    ...(context.shootoutOffset ? { aggregateScore: { home: state.score.home + context.shootoutOffset.home, away: state.score.away + context.shootoutOffset.away } } : {}),
    round: context.round,
    homeId: home.id,
    awayId: away.id,
    homeName: home.name,
    awayName: away.name,
    score: { ...state.score },
    shootout,
    result,
    stats: {
      home: cloneStats(state.stats.home),
      away: cloneStats(state.stats.away),
    },
    playerStats,
    skillStats: state.skillStats.map((skill) => ({ ...skill })),
    failureStats,
    keyEvents: keyEvents.map((entry) => ({ ...entry })),
    commentary: state.commentary?.map((entry) => ({ ...entry, score: { ...entry.score }, ...(entry.shootoutScore ? { shootoutScore: { ...entry.shootoutScore } } : {}) })),
    goalDetails: (() => {
      const mpLookup = new Map<string, { appearanceId?: string; height: number; number: number }>()
      for (const team of state.teams) {
        for (const mp of [...team.players, ...team.bench]) {
          const info = { appearanceId: mp.stats.appearanceId, height: mp.height, number: mp.number }
          mpLookup.set(mp.id, info)
          mpLookup.set(mp.sourceId, info)
        }
      }
      return state.log.flatMap((entry) => {
        if (!entry.goal) return []
        const g = entry.goal
        const sc = mpLookup.get(g.playerId)
        const ast = g.assistId ? mpLookup.get(g.assistId) : undefined
        return [{
          ...g,
          origin: { ...g.origin },
          ...(sc?.appearanceId ? { appearanceId: sc.appearanceId } : {}),
          ...(sc?.height ? { height: sc.height } : {}),
          ...(sc?.number !== undefined ? { number: sc.number } : {}),
          ...(ast?.appearanceId ? { assistAppearanceId: ast.appearanceId } : {}),
          ...(ast?.height ? { assistHeight: ast.height } : {}),
          ...(ast?.number !== undefined ? { assistNumber: ast.number } : {}),
        }]
      })
    })(),
    instructions: [...state.instructions],
    lineup: structuredClone(game.lineup),
    opponentId: context.opponentId,
  }
}

function cloneStats(stats: MatchTeamStats): MatchTeamStats {
  return { ...stats }
}

/**
 * 从比赛状态里抽出本场进球/助攻，写进 Fixture 供射手榜统计。
 * 用 sourceId（球员 ID），这样跨赛季对得回同一个人的数据。
 */
export function fixtureScorers(state: ReturnType<MatchEngine['serialize']>): {
  scorers: { playerId: string; name: string; goals: number; teamId: string }[]
  assisters: { playerId: string; name: string; assists: number; teamId: string }[]
} {
  const scorers = new Map<string, { playerId: string; name: string; goals: number; teamId: string }>()
  const assisters = new Map<string, { playerId: string; name: string; assists: number; teamId: string }>()
  for (const team of state.teams) {
    for (const player of [...team.players, ...team.bench]) {
      const id = player.stats.sourceId ?? player.sourceId
      if (player.stats.goals > 0) {
        const entry = scorers.get(id) ?? { playerId: id, name: player.name, goals: 0, teamId: team.id }
        entry.goals += player.stats.goals
        scorers.set(id, entry)
      }
      const assists = player.stats.assists ?? 0
      if (assists > 0) {
        const entry = assisters.get(id) ?? { playerId: id, name: player.name, assists: 0, teamId: team.id }
        entry.assists += assists
        assisters.set(id, entry)
      }
    }
  }
  return {
    scorers: [...scorers.values()].sort((a, b) => b.goals - a.goals),
    assisters: [...assisters.values()].sort((a, b) => b.assists - a.assists),
  }
}

/**
 * 创建一场比赛的引擎。没有指定 rulesVersion 时用新引擎（pes2d 物理 + 现有结算内核）；
 * 指定了就用对应版本的现有引擎（后台 AI 对 AI 用 v2，只要赛果）。
 */
/**
 * 比赛里按 factor 发挥的球员副本：所有比赛属性同比例打折（欠薪时 0.5）。存档里的球员不变。
 * 要在建队（校验阵容）之前替换整份名单，自定义摆位按球员对象记，用副本校验就会记到副本上。
 */
export function playersAtPerformance(players: Player[], factor: number): Player[] {
  if (!(factor > 0) || factor >= 1) return players
  return players.map((player) => ({
    ...player,
    attrs: Object.fromEntries(Object.entries(player.attrs).map(([key, value]) => [key, value * factor])) as Player['attrs'],
  }))
}

/** 挑战赛不继承赛前体能，也不让赛前伤病标记进入比赛。 */
function playersAtFullCondition(players: Player[]): Player[] {
  return players.map((player) => ({ ...player, condition: 100 }))
}

/** 联赛按开球前已结算的体能轮换；挑战赛本来就是满体能，不需要轮换。 */
export function preparePlayerMatch(game: GameState, context: MatchContext, now: number): ReturnType<typeof rotatePreMatch> {
  const effectivePlan = game.autoSubs ?? emptyAutoSubs()
  if (!context.isLeague || !hasPreMatchRotation(effectivePlan)) return { lineup: game.lineup, autoSubs: effectivePlan, changes: [], benchChanges: [] }
  const unavailable = suspendedPlayerIds(game)
  for (const id of relationshipStrikeIds(game)) unavailable.add(id)
  for (const player of game.roster) if (injuryUntil(game, player, now) !== null) unavailable.add(player.id)
  const seasonIdx = game.world?.seasonIndex ?? game.season.index
  const eligibleIds = isFfpActive(seasonIdx, game.season.tier)
    && game.roster.length > 25
    ? new Set(resolveRegisteredIds(game.roster, game.ffp?.registeredIds, game.lineup, ffpClubContext(game)))
    : undefined
  return rotatePreMatch(game.roster, game.lineup, effectivePlan, unavailable, eligibleIds ? { eligibleIds } : undefined)
}

export function buildMatchEngineForGame(game: GameState, context: MatchContext, ai: AITeam, now = Date.now(), suspended?: Set<string>, rulesVersion?: number, prepared = preparePlayerMatch(game, context, now)): GameEngine {
  // 欠薪：一线队在比赛里只能发挥一半（见 economy.ts）。
  const challenge = !context.isLeague
  const baseRoster = playersAtPerformance(game.roster, matchPerformanceOf(game))
  // 所有非联赛挑战都从满状态开始；联赛仍按存档体能。
  const roster = challenge ? playersAtFullCondition(baseRoster) : baseRoster
  // 内部机制（见 legend-coach-bond.ts）：按当前赛季解析双方的教练磨合名单；名单评选用原始名单，
  // 与欠薪打折副本无关。没有传奇教练的俱乐部恒为空。
  const seasonIndex = game.season?.index ?? 1
  const playerCoachClubId = legendCoachClubId(game)
  const playerBondIds = playerCoachClubId ? coachBondIdsFor(playerCoachClubId, game, game.roster, seasonIndex) : []
  const aiBondIds = coachBondIdsFor(ai.id, ai, ai.players, seasonIndex)

  const playerEffects = context.isLeague ? satisfactionMatchEffects(game) : undefined
  const playerInput = teamInputFromLineup(
    roster,
    prepared.lineup,
    {
      id: 'player',
      name: game.clubName,
      color: '#34d399',
      accent: '#052e1b',
    },
    {
      tacticsStage: game.economy?.tactics ?? 1,
      legendCoachClubId: legendCoachClubId(game),
      ...(playerBondIds.length ? { coachBondIds: playerBondIds } : {}),
      ...(playerEffects ? { satisfactionEffects: playerEffects } : {}),
      setPieceRoutines: routinesForLineup(prepared.lineup),
    },
  )
  playerInput.autoSubs = structuredClone(prepared.autoSubs ?? game.autoSubs ?? emptyAutoSubs())
  // Freeze staff effects for this match.
  const assistantAwayBonus = context.homeAway === 'away' && (context.isLeague || context.mode === 'cup') ? staffAwayComposureBonus(game) : 0
  if (assistantAwayBonus > 0) playerInput.awayComposureBonus = assistantAwayBonus
  const staffRisk = staffInjuryRiskMultiplier(game)
  if (staffRisk !== 1) playerInput.injuryRiskMultiplier = staffRisk
  const staffDuration = staffInjuryDurationMultiplier(game)
  if (staffDuration !== 1) playerInput.injuryDurationMultiplier = staffDuration
  // 对手是电脑球队：体能低于 80 的先休息，并按俱乐部战术室阶段（或阵容强度估算）计算战术熟练度。
  const aiClubTactics = game.aiClubs?.[ai.id]?.economy.tactics
  const aiInjured = new Set(
    Object.entries(game.injuries ?? {})
      .filter(([id, until]) => until > now && ai.players.some(player => player.id === id))
      .map(([id]) => id),
  )
  const aiInput = teamInputFromAI(ai, suspended, { rotate: true, injured: aiInjured, repairLineup: context.isLeague, tacticsStage: aiClubTactics, ...(aiBondIds.length ? { coachBondIds: aiBondIds } : {}) })
  withChemistry(playerInput, game.chemistry, now, game.season.gameDayMs, game.chemistryLocks)
  withChemistry(aiInput, game.chemistry, now, game.season.gameDayMs)
  // 联赛与杯赛启用主队球场氛围加成；中立挑战赛/巅峰之路不施加。
  if (context.isLeague || context.mode === 'cup') {
    if (context.homeAway === 'home') playerInput.stadiumStage = game.economy?.stadium ?? 1
    else aiInput.stadiumStage = game.aiClubs?.[ai.id]?.economy.stadium ?? 1
  }
  // 全天候训练基地：玩家全模式（含巅峰之路无尽环境）生效；联赛与杯赛中按主客队分别启用，主队独享 LV4+ 主场适应加深。
  if (isFacilityAvailable('weather', seasonIndex)) {
    if (typeof game.economy?.weather === 'number' && game.economy.weather > 0) {
      playerInput.weatherStage = game.economy.weather
    }
    if (context.isLeague || context.mode === 'cup') {
      const aiWeather = game.aiClubs?.[ai.id]?.economy.weather
      if (typeof aiWeather === 'number' && aiWeather > 0) aiInput.weatherStage = aiWeather
      if (context.homeAway === 'home') playerInput.weatherHomeAdvantage = true
      else aiInput.weatherHomeAdvantage = true
    }
  }
  // S6 绿茵专项训练综合体：联赛、杯赛、友谊赛、传奇挑战与巅峰之路生效；经典杯等独立公平模式不经过此入口。
  if (isPositionComplexUnlocked(seasonIndex)) {
    settlePositionComplex(game.economy, now)
    const playerComplex = positionComplexSnapshot(game.economy, seasonIndex)
    if (playerComplex) playerInput.positionComplex = playerComplex
    const aiEco = game.aiClubs?.[ai.id]?.economy
    if (aiEco) {
      settlePositionComplex(aiEco, now)
      const aiComplex = positionComplexSnapshot(aiEco, seasonIndex)
      if (aiComplex) aiInput.positionComplex = aiComplex
    }
  }
  const derby = context.isLeague && resolveDerbyInfo(game, context.opponentId)
  if (rulesVersion === undefined) {
    const pes = new PesEngine({
      seed: context.seed,
      ...(context.environment ? { environment: context.environment } : {}),
      home: context.homeAway === 'home' ? playerInput : aiInput,
      away: context.homeAway === 'home' ? aiInput : playerInput,
      knockout: context.knockout ?? (!context.isLeague && !context.allowDraw),
      shootoutOffset: context.shootoutOffset,
      ...(context.mode === 'cup' && context.knockout ? { extraTimeVersion: 1 as const } : {}),
      durationSeconds: context.durationSeconds,
      offside: context.offside ?? false,
      noInjuries: context.noInjuries ?? challenge,
    })
    if (derby) for (const team of pes.state.teams) team.derby = true
    if (!challenge && !context.noInjuries) prepareMatchInjuries(pes.state, game.injuries, now)
    return pes
  }
  const engine = new MatchEngine({
    seed: context.seed,
    ...(context.environment ? { environment: context.environment } : {}),
    home: context.homeAway === 'home' ? playerInput : aiInput,
    away: context.homeAway === 'home' ? aiInput : playerInput,
    knockout: context.knockout ?? (!context.isLeague && !context.allowDraw),
    shootoutOffset: context.shootoutOffset,
    durationSeconds: context.durationSeconds,
    offside: context.offside ?? false,
    noInjuries: context.noInjuries ?? challenge,
    ...ABSTRACT_MATCH_BALANCE,
    ...(rulesVersion === undefined ? {} : { rulesVersion }),
  })
  if (derby) for (const team of engine.state.teams) team.derby = true
  if (!challenge && !context.noInjuries) prepareMatchInjuries(engine.state, game.injuries, now)
  return engine
}

