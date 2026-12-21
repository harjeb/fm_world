/**
 * S6 双引擎平衡性测试 · 夹具层。
 *
 * 目标：把「一场正式联赛」的输入完整、确定、可复现地构造出来，供 `core.ts` 的两套引擎使用。
 * 参数口径对齐 `server/match-job.ts` 的正式初始化：
 *   - 球队输入统一经 `teamInputFromLineup`（正式赛 `teamInputFromAI` 内部也走它）生成，
 *     带真实阵容/位置/职责/战术/技能/年龄/体能/默契/设施；
 *   - 设施阶段（球场 / 战术室 / 全天候训练基地 / S6 位置综合体）按锁定快照字段传入，
 *     由引擎自己决定是否生效（S6 位置综合体仅在 season >= 6 生效）；
 *   - 环境缺省为 `STANDARD_MATCH_ENVIRONMENT`（无风 · 晴 · 标准草皮），正式赛由 scheduler 冻结快照，
 *     这里允许测试显式传 `environment` 做 S6 天气/设施实验。
 *
 * 每场比赛的独立初始状态：`buildFixture` 每次都 `structuredClone` 底层阵容并重新
 * `teamInputFromLineup`，`core.ts` 的 `runPes` / `runFast` 再克隆一次输入。因此
 * 「同一 fixture 跑两次」「两个引擎跑同一 fixture」都不会共享可变状态。
 *
 * 不修改任何引擎参数，只读 src/game/**。
 */
import { createWorldGame } from '../../src/game/world.ts'
import { autoFillLineup } from '../../src/game/squad.ts'
import { teamInputFromLineup } from '../../src/game/match/setup.ts'
import { STANDARD_MATCH_ENVIRONMENT, type MatchEnvironment } from '../../src/game/match/environment.ts'
import type { MatchTeamInput } from '../../src/game/match/types.ts'
import { chemistryKey } from '../../src/game/chemistry.ts'
import {
  HIDDEN_ATTR_MAX,
  HIDDEN_ATTR_SCALE,
  MAIN_ATTR_SCALE,
  MATCH_HIDDEN_ATTR_MULTIPLIER,
  MATCH_HIDDEN_ATTR_RESTORE_POINT,
  attrHardLimit,
  attrLimit,
  isMainAttr,
  matchAttrRating,
} from '../../src/game/scale.ts'
import {
  ALL_ATTRIBUTES,
  GK_ATTRIBUTES,
  type AttrKey,
  type ChemistryBondEffectId,
  type ChemistryBondTier,
  type FormationId,
  type Lineup,
  type PairChemistryBond,
  type Player,
  type RoleId,
  type SkillId,
  type SkillTier,
  type Tactics,
} from '../../src/game/types.ts'
import type { StyleId, TacticalInstructionsV2 } from '../../src/game/pes/tactics.ts'

/** 夹具世界种子：和 `src/game/pes/baseline.ts` 的固定世界一致，保证名单可复现。 */
export const FIXTURE_WORLD_SEED = 2024
/** 夹具固定起始时间（0）：`createWorldGame` 默认用 Date.now()，这里必须固定。 */
export const FIXTURE_STARTED_AT = 0
/** 目标赛季：只有 >= 6 才启用 S6 位置综合体 / 温度。 */
export const S6_SEASON = 6

export const EXTRA_WORLD_CLUBS = { 'world-04': 'd2n_04', 'world-08': 'd2n_08', 'world-12': 'd2n_12' } as const
export type SquadId = 'mirror65' | 'world' | keyof typeof EXTRA_WORLD_CLUBS

export type Squad = {
  roster: Player[]
  lineup: Lineup
}

/** 精确把「比赛内评分」逆换算成存档值（同 scripts/rebalance-batch0-baseline.ts 的口径）。 */
export function storageForMatchRating(key: AttrKey, targetMatchRating: number, gk: boolean): number {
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
  if (raw > hard + 1e-6) throw new Error(`属性 ${key} 目标比赛评分 ${targetMatchRating} 超过硬上限 ${hard}`)
  const clamped = Math.max(0, Math.min(hard, raw))
  const check = matchAttrRating(key, clamped, gk)
  if (Math.abs(check - targetMatchRating) > 1e-6) {
    throw new Error(`比赛评分逆换算失败: ${key}=${targetMatchRating} -> raw=${clamped} -> ${check}`)
  }
  return clamped
}

export function isGoalkeeperPlayer(player: Player): boolean {
  return player.positions.GK > 0
}

const worldSquads = new Map<string, Squad>()
function worldGame(id: SquadId): Squad {
  const club = id === 'mirror65' || id === 'world' ? undefined : EXTRA_WORLD_CLUBS[id]
  const key = club ?? 'default'
  const cached = worldSquads.get(key)
  if (cached) return cached
  const { roster, lineup } = createWorldGame(FIXTURE_WORLD_SEED, club, undefined, FIXTURE_STARTED_AT)
  const squad = { roster, lineup }
  worldSquads.set(key, squad)
  return squad
}

/**
 * 基础名单：
 * - `world`：夹具种子里玩家俱乐部的真实阵容 / 阵容表 / 战术（真实属性、技能、年龄、体能）。
 * - `mirror65`：同一套位置与职责，但全员 18 项外场 / 4 项门将属性精确等于 65 比赛评分，
 *   清空技能 / 特性 / 球风烙印，年龄 25、体能 100 —— 对应
 *   docs/match-engine-attribute-skill-rebalance-plan.md §4.2 的「同 CA、65 比赛评分镜像队」。
 */
export function loadBaseSquad(id: SquadId): Squad {
  const game = worldGame(id)
  const roster = structuredClone(game.roster)
  if (id !== 'mirror65') {
    return { roster, lineup: structuredClone(game.lineup) }
  }
  for (const player of roster) {
    const gk = isGoalkeeperPlayer(player)
    player.skills = []
    player.skillTiers = {}
    delete (player as { traitId?: Player['traitId'] }).traitId
    delete player.routeId
    delete player.styleImprint
    player.condition = 100
    player.age = 25
    for (const key of ALL_ATTRIBUTES) {
      player.attrs[key] = storageForMatchRating(key, 65, gk)
    }
  }
  // 沿用俱乐部的保存阵容（与正式赛锁定阵容一致）；属性改到 65 评分不影响阵容合法性。
  return { roster, lineup: structuredClone(game.lineup) }
}

/* ------------------------------ 规格类型 ------------------------------ */

export type ChemistrySpec = {
  /** 给全部出场球员（首发 + 替补）统一设置默契值 0–100（正式赛由 chemistrySnapshot 生成）。 */
  score?: number
  /** 按球员 ID 覆盖默契值。 */
  scores?: Record<string, number>
  /** 双人默契羁绊（§六「默契技能」实验用）。 */
  bonds?: { a: string; b: string; effectId: ChemistryBondEffectId; tier?: ChemistryBondTier; label?: string; pct?: number }[]
  /** 锁定羁绊是否参与（对应 LockedTeam.chemistryBondVersion）。 */
  bondVersion?: 1
}

export type FacilitySpec = {
  /** 球场阶段 1–25（仅主队生效，正式赛 st=0 表示无主场加成）。 */
  stadiumStage?: number
  /** 战术研究室阶段 1–25（影响自定义比赛计划的熟练度，随 instructions 一起生效）。 */
  tacticsStage?: number
  /** 全天候训练基地阶段 1–25（S6 恶劣天气减免）。 */
  weatherStage?: number
  /** 是否己方正式主场（主场专属环境适应加深）。 */
  weatherHomeAdvantage?: boolean
  /** S6 绿茵专项训练综合体各位置馆等级 0–20。 */
  positionComplex?: Partial<Record<import('../../src/game/types.ts').PositionFacilityId, number>>
}

export type TeamSpec = {
  id?: string
  name?: string
  color?: string
  accent?: string
  /** 全队属性倍率（实力差距场景）：作用于 18+4 项属性的存档值，按可用上限裁剪。 */
  attrScale?: number
  /** 统一年龄覆盖（正式赛用锁定阵容里的真实年龄）。 */
  age?: number
  /** 统一体能覆盖 0–100（正式赛用锁定阵容里的 condition）。 */
  condition?: number
  /** 阵型（缺省沿用基础名单）。 */
  formationId?: FormationId
  /** 战术五项覆盖。 */
  tactics?: Partial<Tactics>
  /** 十二项战术指令；给了才走新战术引擎分支。 */
  instructions?: TacticalInstructionsV2
  /** 战术风格（仅与 instructions 一起生效）。 */
  tacticalStyle?: StyleId
  /** 赛前比赛计划（standard 以外才生效）。 */
  matchPlan?: MatchTeamInput['matchPlan']
  /** 直接指定完整阵容（优先级高于 formationId / tactics 派生）。 */
  lineup?: Lineup
  /** 技能覆盖：给数组 = 全部首发+替补替换为这些技能。 */
  skills?: SkillId[]
  /** 追加技能（与原有技能合并）。 */
  addSkills?: SkillId[]
  /** 移除技能。 */
  removeSkills?: SkillId[]
  /** 技能品阶（缺省银）。 */
  skillTiers?: Partial<Record<SkillId, SkillTier>>
  /** 特性（会覆盖原有 traitId）。 */
  traitId?: Player['traitId']
  chemistry?: ChemistrySpec
  facilities?: FacilitySpec
  /** 自定义换人计划（缺省不启用）。 */
  autoSubs?: MatchTeamInput['autoSubs']
}

export type FixtureSpec = {
  home: TeamSpec
  away: TeamSpec
  /** 基础名单，缺省 mirror65。 */
  squad?: SquadId
  /** 比赛环境，缺省 STANDARD_MATCH_ENVIRONMENT。 */
  environment?: MatchEnvironment
  /** 赛季号，缺省 6。 */
  season?: number
  /** 是否关闭新伤病（挑战赛口径）；正式联赛为 false。 */
  noInjuries?: boolean
}

export type Fixture = {
  home: MatchTeamInput
  away: MatchTeamInput
  environment: MatchEnvironment
  season: number
  noInjuries: boolean
  squad: SquadId
  /** 用于报告与排查的夹具摘要。 */
  meta: { home: TeamSpec; away: TeamSpec; squad: SquadId }
}

/* ------------------------------ 构造 ------------------------------ */

function scaleAttrs(roster: Player[], factor: number): void {
  if (factor === 1) return
  for (const player of roster) {
    const gk = isGoalkeeperPlayer(player)
    for (const key of ALL_ATTRIBUTES) {
      const limit = attrLimit(key, gk)
      if (limit <= 0) {
        player.attrs[key] = 0
        continue
      }
      player.attrs[key] = Math.max(0, Math.min(limit, Math.round(player.attrs[key] * factor)))
    }
  }
}

function applySkills(roster: Player[], spec: TeamSpec): void {
  for (const player of roster) {
    if (spec.skills) player.skills = [...spec.skills]
    if (spec.addSkills?.length) player.skills = [...new Set([...player.skills, ...spec.addSkills])]
    if (spec.removeSkills?.length) {
      const drop = new Set<string>(spec.removeSkills)
      player.skills = player.skills.filter((skill) => !drop.has(skill))
    }
    if (spec.skillTiers) {
      player.skillTiers = { ...(player.skillTiers ?? {}) }
      for (const [skill, tier] of Object.entries(spec.skillTiers)) {
        if (tier) player.skillTiers[skill as SkillId] = tier
      }
    }
  }
}

function chemistryInputs(
  roster: Player[],
  roleByPlayer: Readonly<Record<string, RoleId>>,
  spec?: ChemistrySpec,
  prefix = '',
): Pick<MatchTeamInput, 'chemistry' | 'chemistryBonds' | 'chemistryBondVersion'> {
  if (!spec) return {}
  const scores: Record<string, number> = {}
  for (const player of roster) {
    const baseId = prefix && player.id.startsWith(prefix) ? player.id.slice(prefix.length) : player.id
    const value = spec.scores?.[baseId] ?? spec.score
    if (value !== undefined) scores[player.id] = value
  }
  const bonds: Record<string, PairChemistryBond> = {}
  for (const bond of spec.bonds ?? []) {
    const tier = bond.tier ?? 3
    bonds[chemistryKey(prefix + bond.a, prefix + bond.b)] = {
      roles: [roleByPlayer[prefix + bond.a] ?? 'cm_organizer', roleByPlayer[prefix + bond.b] ?? 'st_finisher'],
      variantId: `s6-balance-${bond.effectId}`,
      effectId: bond.effectId,
      label: bond.label ?? bond.effectId,
      condition: 'S6 平衡测试夹具',
      desc: 'S6 平衡测试夹具',
      tier,
      pct: bond.pct ?? (tier === 3 ? 11.3 : tier === 2 ? 6.8 : 2.4),
    }
  }
  return {
    ...(Object.keys(scores).length ? { chemistry: scores } : {}),
    ...(Object.keys(bonds).length ? { chemistryBonds: bonds, chemistryBondVersion: spec.bondVersion ?? 1 } : {}),
  }
}

function facilitiesOf(spec?: FacilitySpec): Pick<MatchTeamInput, 'stadiumStage' | 'weatherStage' | 'weatherHomeAdvantage' | 'positionComplex' | 'tacticsStage'> {
  if (!spec) return {}
  return {
    ...(spec.stadiumStage ? { stadiumStage: spec.stadiumStage } : {}),
    ...(spec.weatherStage ? { weatherStage: spec.weatherStage } : {}),
    ...(spec.weatherHomeAdvantage ? { weatherHomeAdvantage: true } : {}),
    ...(spec.positionComplex && Object.keys(spec.positionComplex).length ? { positionComplex: { ...spec.positionComplex } } : {}),
    ...(spec.tacticsStage ? { tacticsStage: spec.tacticsStage } : {}),
  }
}

/**
 * 主客队球员 ID 必须全场唯一（正式赛两支球队来自不同俱乐部）。
 * 镜像夹具两侧来自同一份名单，所以客队统一加 `a:` 前缀（id + seedId 都加），
 * 否则 sourceId/personKey 在两队之间重复，会让引擎的内部按人索引互相覆盖
 * （实测同 ID 镜像会让客队系统性占优：PES 12 场 0 主胜 → 加前缀后 6 胜 5 负 1 平）。
 */
export const AWAY_ID_PREFIX = 'a:'

function remapLineup(lineup: Lineup, prefix: string): void {
  for (const starter of lineup.starters) starter.playerId = prefix + starter.playerId
  lineup.bench = lineup.bench.map((id) => prefix + id)
}

function remapAutoSubs(plan: MatchTeamInput['autoSubs'], prefix: string): MatchTeamInput['autoSubs'] {
  if (!plan || !prefix) return plan
  return {
    ...plan,
    timed: plan.timed.map((entry) => ({ ...entry, outId: prefix + entry.outId, inId: prefix + entry.inId })),
    ...(plan.preMatchReserveIds ? { preMatchReserveIds: plan.preMatchReserveIds.map((id) => prefix + id) } : {}),
  }
}

/** 由 TeamSpec 构造一份全新的 MatchTeamInput（每次调用都克隆底层球员，不共享状态）。 */
export function buildTeamInput(spec: TeamSpec, base: Squad, side: 'home' | 'away'): MatchTeamInput {
  const roster = structuredClone(base.roster)
  const prefix = side === 'away' ? AWAY_ID_PREFIX : ''
  if (spec.attrScale !== undefined && spec.attrScale !== 1) scaleAttrs(roster, spec.attrScale)
  if (spec.age !== undefined) for (const player of roster) player.age = spec.age
  if (spec.condition !== undefined) for (const player of roster) player.condition = spec.condition
  applySkills(roster, spec)
  if (spec.traitId !== undefined) for (const player of roster) player.traitId = spec.traitId

  const tactics: Tactics = { ...base.lineup.tactics, ...(spec.tactics ?? {}) }
  const lineup: Lineup = spec.lineup
    ? structuredClone(spec.lineup)
    : autoFillLineup(roster, spec.formationId ?? base.lineup.formationId, tactics)
  if (spec.instructions) {
    lineup.tacticalInstructions = structuredClone(spec.instructions)
    if (spec.tacticalStyle) lineup.tacticalStyle = spec.tacticalStyle
  }
  if (spec.matchPlan) lineup.matchPlan = spec.matchPlan
  // 先按原始 ID 组好阵容，再统一加客队前缀，避免 autoFillLineup 产出的阵容被二次加前缀。
  if (prefix) {
    for (const player of roster) {
      player.id = prefix + player.id
      if (player.seedId) player.seedId = prefix + player.seedId
    }
    remapLineup(lineup, prefix)
  }

  const id = spec.id ?? side
  const name = spec.name ?? (side === 'home' ? 'H' : 'A')
  const input = teamInputFromLineup(roster, lineup, {
    id,
    name,
    color: spec.color ?? (side === 'home' ? '#34d399' : '#f87171'),
    accent: spec.accent ?? (side === 'home' ? '#052e1b' : '#450a0a'),
  }, {
    tacticsStage: spec.facilities?.tacticsStage ?? 1,
  })
  const roleByPlayer: Record<string, RoleId> = {}
  for (const starter of input.starters) roleByPlayer[starter.player.id] = starter.role
  for (const benchPlayer of input.bench) roleByPlayer[benchPlayer.id] = roleByPlayer[benchPlayer.id] ?? 'cm_organizer'
  return {
    ...input,
    ...chemistryInputs([...input.starters.map((s) => s.player), ...input.bench], roleByPlayer, spec.chemistry, prefix),
    ...facilitiesOf(spec.facilities),
    ...(spec.autoSubs ? { autoSubs: remapAutoSubs(structuredClone(spec.autoSubs), prefix) } : {}),
  }
}

/**
 * 构造一场可复现正式赛输入。默认口径（对齐 server/match-job.ts 正式初始化）：
 * - 联赛（knockout=false）、90 分钟（LOGIC_MATCH_SECONDS=900 逻辑秒）、越位开；
 * - 标准晴夜草皮环境；无球场加成（stadiumStage 0）、无位置综合体、无默契加成；
 * - 体能/年龄/技能取基础名单原值（mirror65 除外，见 loadBaseSquad）。
 */
export function buildFixture(spec: FixtureSpec): Fixture {
  const squadId = spec.squad ?? 'mirror65'
  const base = loadBaseSquad(squadId)
  const season = spec.season ?? S6_SEASON
  const home = buildTeamInput(spec.home, base, 'home')
  const away = buildTeamInput(spec.away, base, 'away')
  return {
    home,
    away,
    environment: structuredClone(spec.environment ?? STANDARD_MATCH_ENVIRONMENT),
    season,
    noInjuries: spec.noInjuries ?? false,
    squad: squadId,
    meta: { home: spec.home, away: spec.away, squad: squadId },
  }
}

/**
 * 主客场互换：同一对球队、同一颗种子，交换 home/away 之后重新构造。
 * 只交换「谁是主队」，球员/战术/设施配置跟着自己那一侧走。
 */
export function swapFixture(spec: FixtureSpec): FixtureSpec {
  return { ...spec, home: spec.away, away: spec.home }
}
