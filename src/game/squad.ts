import type { FormationId, Lineup, PitchPosition, Player, Position, PreferenceKey, PreferenceLevel, RoleId, SlotActionPreferences, Tactics, TacticPreset, TierId } from './types.ts'
import {
  cloneSlotPreferencesMap,
  compactOverridesForRole,
  isPreferenceLevel,
  isRoleId,
  normalizeSlotPreferences,
  preferenceKeysFor,
  preferenceLimits,
  roleDefaultPreference,
  validateLineupSlotPreferences,
} from './action-preferences.ts'
import { applyAITacticsToLineup } from './ai-tactics.ts'
import { ensureUniqueShirtNumbers } from './shirt-numbers.ts'
import {
  DETAILED_POSITION_LABELS,
  detailedPositionForSlot,
  detailedPositionValue,
  effectiveSlotPosition,
  isPitchPosition,
  isValidSlotPosition,
  slotPositionValue,
  zoneAt,
} from './detailed-positions.ts'
import { effectivePlayerFamiliarity, isHighIntensityTactics } from './age-profile.ts'
import { FORMATIONS, type FormationSlot } from './data/formations.ts'
import {
  ROLES,
  ROLES_BY_PITCH_POSITION,
  ROLES_BY_POSITION,
  defaultRoleForPitchPosition,
  isRoleValidForPitchPosition,
  roleFit,
  rolesForSlot,
} from './data/roles.ts'
import { PLAYABLE_PROFICIENCY, caOf, positionMultiplier } from './ca.ts'
import { matchAttrRating } from './scale.ts'
import {
  NEUTRAL_INSTRUCTIONS,
  cloneInstructions,
  isStyleId,
  legacyTacticsFromInstructions,
  sameInstructions,
  tryValidateInstructions,
} from './pes/tactics.ts'
import { isMatchPlanId } from './pes/match-plan.ts'
import { validateBackupTactics, validateMatchPlanRules, type BackupTactic } from './pes/tactical-plan.ts'

/** 11 人制：首发人数（每个阵型都是 11 个槽位）。 */
export const STARTERS = 11
/** 替补席位数。 */
export const BENCH_SIZE = 7
/** 一场比赛最多换几次人（手动和自动共用）。 */
export const MAX_SUBS = 5
/** 一场比赛的完整名单：首发 + 替补。补青训、AI 名单都以它为下限。 */
export const FULL_SQUAD = STARTERS + BENCH_SIZE
/** 卖人 / 解约后玩家至少要留几个人：一套完整的比赛名单（首发 + 替补）。 */
export const MIN_SQUAD = FULL_SQUAD
/** AI 球队纯现金放人的最低人数红线（低于此人数需通过 1 换 1 球员互换保持阵容底线）。 */
export const AI_MIN_SQUAD = 22
/** AI 球队日常建队、赛季补员与换血目标人数（维持 25 人双套+余量，为转会市场留出 3 人缓冲）。 */
export const AI_TARGET_SQUAD = 25

export type LineupSlotView = {
  slotId: string
  position: Position
  label: string
  player: Player | null
  role: RoleId
  fit: number
  effectiveLoss: number
}

export function playerById(roster: Player[], id: string): Player | undefined {
  return roster.find((player) => player.id === id)
}

export function bestRoleForPlayer(
  player: Player,
  position: Position,
  slot?: { position: Position; x: number; y?: number; id?: string; label?: string },
  lineup?: Pick<Lineup, 'customPositions' | 'slotPositions'>,
): { role: RoleId; fit: number } {
  const pitchPos = slot?.id
    ? (lineup ? effectiveSlotPosition(lineup, { id: slot.id, position: slot.position, label: slot.label, x: slot.x, y: slot.y }) : detailedPositionForSlot({ id: slot.id, position: slot.position, label: slot.label, x: slot.x, y: slot.y }))
    : undefined
  const roles = pitchPos ? ROLES_BY_PITCH_POSITION[pitchPos] : slot ? rolesForSlot(slot) : ROLES_BY_POSITION[position]
  let best = roles[0]
  let bestFit = -1
  for (const role of roles) {
    const proficiency = slot?.id
      ? slotPositionValue(player, { id: slot.id, position: slot.position, label: slot.label, x: slot.x, y: slot.y }, lineup)
      : player.positions[position]
    const fit = roleFit(player.attrs, role, player.positions.GK > 0) * positionMultiplier(proficiency)
    if (fit > bestFit) {
      bestFit = fit
      best = role
    }
  }
  return { role: best, fit: bestFit }
}

export function autoFillLineup(
  roster: Player[],
  formationId: FormationId,
  tactics?: Tactics,
  /** 旧阵容：同阵型时保留玩家自己摆的位置，并且总是保留命名预设。 */
  previous?: LineupLike,
): Lineup {
  const formation = FORMATIONS[formationId]
  const used = new Set<string>()
  const starters = [] as Lineup['starters']
  const orderedSlots = [...formation.slots].sort((a, b) => (a.position === 'GK' ? -1 : b.position === 'GK' ? 1 : 0))
  for (const slot of orderedSlots) {
    let bestPlayer: Player | null = null
    let bestRole: RoleId = slot.defaultRole
    let bestScore = -Infinity
    // 优先用学过这个位置的球员；实在没有，才让别的位置顶上（熟练度 0，属性折损最多）。
    const free = roster.filter((player) => !used.has(player.id))
    const learned = free.filter((player) => slotPositionValue(player, slot) >= PLAYABLE_PROFICIENCY)
    for (const player of learned.length ? learned : free) {
      const multiplier = positionMultiplier(slotPositionValue(player, slot))
      for (const role of rolesForSlot(slot)) {
        const score = roleFit(player.attrs, role, player.positions.GK > 0) * multiplier
        if (score > bestScore) {
          bestScore = score
          bestPlayer = player
          bestRole = role
        }
      }
    }
    if (bestPlayer) {
      used.add(bestPlayer.id)
      starters.push({ slotId: slot.id, playerId: bestPlayer.id, role: bestRole })
    }
  }
  const remaining = roster.filter((player) => !used.has(player.id))
  const bench = buildBench(remaining)
  const extras = preservedExtras(previous ?? rememberedExtras(roster), formationId)
  return {
    formationId,
    starters,
    bench,
    tactics: tactics ?? (extras.tacticalInstructions ? legacyTacticsFromInstructions(extras.tacticalInstructions) : { ...formation.defaultTactics }),
    ...extras,
  }
}

/** 从没上首发的人里挑替补：先按 GK / CB / ST / CM / W 覆盖全部 5 个位置（每位置先筛高熟练度 ≥80，再按体能/能力挑选），再补满剩余外场席位。 */
function buildBench(remaining: Player[], priority?: (a: Player, b: Player) => number): string[] {
  const ordered = priority ? [...remaining].sort(priority) : remaining
  const bench: string[] = []
  const gk = ordered.find((player) => player.positions.GK > 0)
  if (gk) bench.push(gk.id)

  const cover = (position: Position, fallbackScore: (player: Player) => number) => {
    const free = ordered.filter((player) => !bench.includes(player.id) && player.positions.GK <= 0)
    if (!free.length) return
    const learned = free.filter((player) => player.positions[position] >= PLAYABLE_PROFICIENCY)
    const playable = learned.length ? learned : free.filter((player) => player.positions[position] >= 70)
    const pool = playable.length ? playable : free
    const best = [...pool].sort((a, b) => {
      if (priority) {
        const profA = a.positions[position] ?? 0
        const profB = b.positions[position] ?? 0
        // 轮换模式下：先确保在达标池（≥80 或 ≥70）内优先高熟练度，再按体能与 CA 挑选
        if (playable.length && Math.abs(profB - profA) >= 10) return profB - profA
        const pri = priority(a, b)
        if (pri !== 0) return pri
        if (profB !== profA) return profB - profA
        return fallbackScore(b) - fallbackScore(a)
      }
      return (b.positions[position] ?? 0) - (a.positions[position] ?? 0) || fallbackScore(b) - fallbackScore(a)
    })[0]
    if (best) bench.push(best.id)
  }

  cover('CB', (player) => player.attrs.defPos + player.attrs.tackling)
  cover('ST', (player) => player.attrs.shooting + player.attrs.offBall)
  cover('CM', (player) => player.attrs.passing + player.attrs.vision)
  cover('W', (player) => player.attrs.speed + player.attrs.dribbling)

  // 剩余替补席优先补外场球员（避免在已有门将替补时再塞第 2 名门将挤占外场轮换位）
  for (const player of ordered) {
    if (bench.length >= BENCH_SIZE) break
    if (player.positions.GK > 0) continue
    if (!bench.includes(player.id)) bench.push(player.id)
  }
  for (const player of ordered) {
    if (bench.length >= BENCH_SIZE) break
    if (!bench.includes(player.id)) bench.push(player.id)
  }
  return bench
}

/* ---------------------------------------------------------------- 战术页的自动分配 */

/**
 * 战术页“自动填充”的三种方式：
 * best 按 CA 和位置熟练度排最强阵容（体能只作很小的参考）；
 * half 保留当前健康首发，优先把最疲劳的约一半主力换成体力更好的替补；伤停必须先换，不占轮换名额；
 * full 按健康、体能优先重排整套首发，体能相同时再比较 CA 和位置 / 职责适配，最后才参考出场分钟。
 */
export type AutoAssignMode = 'best' | 'half' | 'full'

export type AutoAssignContext = {
  /** 比赛体能 0–100。 */
  condition: (player: Player) => number
  /** 本赛季已上场分钟，仅在轮换候选人的体能、能力都相同时打破平局。 */
  minutes: (player: Player) => number
  /** 停赛的人不能进入首发或替补。 */
  suspended?: (player: Player) => boolean
  /** 受伤的人不能被自动排入首发或替补。 */
  injured?: (player: Player) => boolean
}

/** 一名球员放在某个位置、担任某个职责的得分：CA 和职责适配度各占一部分，再乘位置熟练度。 */
function assignScore(player: Player, slot: FormationSlot, role: RoleId, staminaWeight: number, context: AutoAssignContext): number {
  const gk = player.positions.GK > 0
  const fit = roleFit(player.attrs, role, gk)
  const ca = caOf(player.attrs, gk) / 5
  let score = (0.6 * fit + 0.4 * ca) * positionMultiplier(slotPositionValue(player, slot))
  const condition = assignCondition(player, context)
  score *= 1 - staminaWeight + (staminaWeight * condition) / 100
  if (context.injured?.(player)) score *= 0.7
  return score
}

function bestRoleFor(player: Player, slot: FormationSlot, staminaWeight: number, context: AutoAssignContext): { role: RoleId; score: number } {
  let best = slot.defaultRole
  let bestScore = -Infinity
  for (const role of rolesForSlot(slot)) {
    const score = assignScore(player, slot, role, staminaWeight, context)
    if (score > bestScore) {
      bestScore = score
      best = role
    }
  }
  return { role: best, score: bestScore }
}

/** 一个位置的候选人：排除伤停，优先用可踢这个位置的（熟练度 ≥ 80），实在没有才让别的位置顶上。 */
function candidatesFor(free: Player[], slot: FormationSlot, context: AutoAssignContext): Player[] {
  // 受伤的人不能被自动填充选中；宁可留空让玩家手动处理，也不静默把伤员排进首发。
  const healthy = free.filter((player) => !context.injured?.(player))
  if (!healthy.length) return []
  const available = healthy.filter((player) => !context.suspended?.(player))
  const learned = available.filter((player) => slotPositionValue(player, slot) >= PLAYABLE_PROFICIENCY)
  return learned.length ? learned : available
}

function assignCondition(player: Player, context: AutoAssignContext): number {
  return Math.max(0, Math.min(100, context.condition(player)))
}

/** 轮换用严格优先级，而不是把体能乘进能力分：高 CA 不能抵消疲劳。 */
function rotationPriority(a: Player, b: Player, context: AutoAssignContext): number {
  return assignCondition(b, context) - assignCondition(a, context)
    || caOf(b.attrs, b.positions.GK > 0) - caOf(a.attrs, a.positions.GK > 0)
}

function chooseAssignedPlayer(pool: Player[], slot: FormationSlot, rotation: boolean, context: AutoAssignContext) {
  let chosen: { player: Player; role: RoleId; score: number } | null = null
  for (const player of pool) {
    const { role, score } = bestRoleFor(player, slot, rotation ? 0 : 0.08, context)
    const priority = chosen && rotation ? rotationPriority(player, chosen.player, context) : 0
    if (!chosen || priority < 0 || (priority === 0 && (score > chosen.score
      || (rotation && score === chosen.score && context.minutes(player) < context.minutes(chosen.player))))) {
      chosen = { player, role, score }
    }
  }
  return chosen
}

export function autoAssignLineup(
  roster: Player[],
  formationId: FormationId,
  tactics: Tactics | undefined,
  previous: Lineup | undefined,
  mode: AutoAssignMode,
  context: AutoAssignContext,
): Lineup {
  const formation = FORMATIONS[formationId]
  const orderedSlots = [...formation.slots].sort((a, b) => (a.position === 'GK' ? -1 : b.position === 'GK' ? 1 : 0))
  const used = new Set<string>()
  const starters = [] as Lineup['starters']

  const keepCurrent = mode === 'half' && previous?.formationId === formationId
  if (keepCurrent) {
    // 先锁住当前健康首发，避免补空位时抢走别的位置的人，也不能按 CA 把满体力的现有首发重新洗掉。
    const byId = new Map(roster.map((player) => [player.id, player]))
    for (const slot of orderedSlots) {
      const starter = previous.starters.find((item) => item.slotId === slot.id)
      const player = starter && byId.get(starter.playerId)
      if (!starter || !player || used.has(player.id) || context.injured?.(player) || context.suspended?.(player)) continue
      const role = rolesForSlot(slot).includes(starter.role) ? starter.role : bestRoleFor(player, slot, 0, context).role
      used.add(player.id)
      starters.push({ ...starter, role })
    }
  }
  for (const slot of orderedSlots) {
    if (starters.some((starter) => starter.slotId === slot.id)) continue
    const free = roster.filter((player) => !used.has(player.id))
    // 部分轮换先补伤停 / 空缺，再做有名额限制的体能轮换；没有当前阵容时才以最强阵容为基准。
    const chosen = chooseAssignedPlayer(candidatesFor(free, slot, context), slot, mode === 'full' || keepCurrent, context)
    if (chosen) {
      used.add(chosen.player.id)
      starters.push({ slotId: slot.id, playerId: chosen.player.id, role: chosen.role })
    }
  }
  starters.sort((a, b) => orderedSlots.findIndex((slot) => slot.id === a.slotId) - orderedSlots.findIndex((slot) => slot.id === b.slotId))
  if (mode === 'half') rotateTiredStarters(roster, starters, used, formation.slots, context)

  const remaining = roster.filter((player) => !used.has(player.id) && !context.injured?.(player) && !context.suspended?.(player))
  const benchPriority = mode === 'best' ? undefined : (a: Player, b: Player) =>
    rotationPriority(a, b, context) || context.minutes(a) - context.minutes(b)
  const extras = preservedExtras(previous ?? rememberedExtras(roster), formationId)
  return {
    formationId,
    starters,
    bench: buildBench(remaining, benchPriority),
    tactics: tactics ?? (extras.tacticalInstructions ? legacyTacticsFromInstructions(extras.tacticalInstructions) : { ...formation.defaultTactics }),
    ...extras,
  }
}

/** 部分轮换：把体力最差的约一半主力换成同位置体力更好的替补；没有更新鲜的人就不换。 */
function rotateTiredStarters(
  roster: Player[],
  starters: Lineup['starters'],
  used: Set<string>,
  slots: (typeof FORMATIONS)[FormationId]['slots'],
  context: AutoAssignContext,
): void {
  const byId = new Map(roster.map((player) => [player.id, player]))
  const target = Math.round(starters.length / 2)
  const tired = starters
    .map((starter) => ({ starter, player: byId.get(starter.playerId)!, slot: slots.find((slot) => slot.id === starter.slotId)! }))
    .filter((item) => item.player && item.slot)
    .sort((a, b) => assignCondition(a.player, context) - assignCondition(b.player, context))
  let rotated = 0
  for (const item of tired) {
    if (rotated >= target) break
    const free = roster.filter((player) => !used.has(player.id) && assignCondition(player, context) > assignCondition(item.player, context))
    const pool = candidatesFor(free, item.slot, context).filter((player) => slotPositionValue(player, item.slot) >= PLAYABLE_PROFICIENCY)
    const chosen = chooseAssignedPlayer(pool, item.slot, true, context)
    if (!chosen) continue
    used.delete(item.player.id)
    used.add(chosen.player.id)
    item.starter.playerId = chosen.player.id
    item.starter.role = chosen.role
    rotated++
  }
}

/**
 * 重置阵容时该跟着留下的东西：同阵型的自定义位置、战术风格与十二项指令，以及所有命名预设。
 * 换阵型时自定义位置失效（槽位变了），但战术指令和预设必须保留。
 */
function preservedExtras(
  previous: LineupLike | undefined,
  formationId: FormationId,
): Pick<Lineup, 'customPositions' | 'slotPositions' | 'slotPreferences' | 'presets' | 'tacticalStyle' | 'tacticalInstructions' | 'matchPlan' | 'backupTactics' | 'matchPlanRules' | 'autoShout' | 'setPiecePlan' | 'setPieceRoutines'> {
  if (!previous) return {}
  const extras: Pick<Lineup, 'customPositions' | 'slotPositions' | 'slotPreferences' | 'presets' | 'tacticalStyle' | 'tacticalInstructions' | 'matchPlan' | 'backupTactics' | 'matchPlanRules' | 'autoShout' | 'setPiecePlan' | 'setPieceRoutines'> = {}
  if (previous.customPositions && previous.formationId === formationId) {
    const spots = Object.fromEntries(Object.entries(previous.customPositions).map(([slotId, spot]) => [slotId, { ...spot }]))
    if (Object.keys(spots).length) extras.customPositions = spots
  }
  if (previous.slotPositions && previous.formationId === formationId) {
    const overrides = Object.fromEntries(Object.entries(previous.slotPositions).filter(([, pos]) => isPitchPosition(pos))) as Partial<Record<string, PitchPosition>>
    if (Object.keys(overrides).length) extras.slotPositions = overrides
  }
  if (previous.slotPreferences && previous.formationId === formationId) {
    const prefs = cloneSlotPreferencesMap(previous.slotPreferences)
    if (prefs) extras.slotPreferences = prefs
  }
  if (previous.tacticalStyle) extras.tacticalStyle = previous.tacticalStyle
  if (previous.tacticalInstructions) extras.tacticalInstructions = cloneInstructions(previous.tacticalInstructions)
  if (previous.matchPlan) extras.matchPlan = previous.matchPlan
  if (previous.backupTactics?.length) extras.backupTactics = structuredClone(previous.backupTactics)
  if (previous.matchPlanRules?.length) extras.matchPlanRules = structuredClone(previous.matchPlanRules)
  if (previous.setPiecePlan) extras.setPiecePlan = structuredClone(previous.setPiecePlan)
  if (previous.setPieceRoutines) extras.setPieceRoutines = structuredClone(previous.setPieceRoutines)
  if (previous.autoShout) extras.autoShout = true
  if (previous.presets?.length) extras.presets = structuredClone(previous.presets)
  return extras
}

/** preservedExtras 只需要这几项，所以完整阵容和“记下的快照”都能传进来。 */
type LineupLike = Pick<Lineup, 'formationId' | 'customPositions' | 'slotPositions' | 'slotPreferences' | 'presets' | 'tacticalStyle' | 'tacticalInstructions' | 'matchPlan' | 'backupTactics' | 'matchPlanRules' | 'autoShout'> & { setPiecePlan?: Lineup['setPiecePlan']; setPieceRoutines?: Lineup['setPieceRoutines'] }

/**
 * 最近一次被校验过的阵容里的“额外东西”（自定义摆位、预设、战术风格与指令、比赛计划）。
 * 用 WeakMap 按首发球员对象索引，确保校验大量 AI 球队阵容时绝不会冲掉玩家球队的记忆快照，
 * 也不会跨队串数据（要求当时记录的全部首发球员仍在当前 roster 中）。
 */
const rememberedByStarter = new WeakMap<Player, LineupLike & { players: Player[] }>()

function rememberedExtras(roster: Player[]): LineupLike | undefined {
  for (const player of roster) {
    const entry = rememberedByStarter.get(player)
    if (entry && entry.players.length > 0 && entry.players.every((p) => roster.includes(p))) return entry
  }
  return undefined
}

/* ---------- 自由摆位 ---------- */

/**
 * 建队时要用的自定义位置按球员对象记；行动偏好优先走 MatchTeamInput，
 * 这里保留给只传球员对象的旧调用。写入点是 validateLineup。
 */
const customSpotByPlayer = new WeakMap<Player, { x: number; y: number }>()
const customPitchPosByPlayer = new WeakMap<Player, PitchPosition>()
const customPreferencesByPlayer = new WeakMap<Player, SlotActionPreferences>()

/** 这名球员当前是否被玩家摆到了自定义位置。 */
export function customSpotFor(player: Player): { x: number; y: number } | undefined {
  return customSpotByPlayer.get(player)
}

/** 这名球员当前是否有边界手动切换指定的实况位置。 */
export function customPitchPositionFor(player: Player): PitchPosition | undefined {
  return customPitchPosByPlayer.get(player)
}

/** 这名球员所在首发槽位是否有自定义行动偏好。 */
export function customPreferencesFor(player: Player): SlotActionPreferences | undefined {
  const pref = customPreferencesByPlayer.get(player)
  return pref ? { ...pref } : undefined
}

/** 记下这套阵容的自定义位置、边界手动切换与行动偏好；没摆过的首发球员清掉旧记录，避免换阵型后还在用旧配置。 */
export function rememberLineupPositions(roster: Player[], lineup: Lineup): void {
  const custom = lineup.customPositions ?? {}
  const overrides = lineup.slotPositions ?? {}
  const prefs = lineup.slotPreferences ?? {}
  const formation = FORMATIONS[lineup.formationId]
  const slotMap = new Map(formation?.slots.map((slot) => [slot.id, slot]) ?? [])
  for (const starter of lineup.starters) {
    const player = playerById(roster, starter.playerId)
    if (!player) continue
    const spot = custom[starter.slotId]
    if (spot && Number.isFinite(spot.x) && Number.isFinite(spot.y)) customSpotByPlayer.set(player, { x: spot.x, y: spot.y })
    else customSpotByPlayer.delete(player)
    const pos = overrides[starter.slotId]
    if (pos && isPitchPosition(pos)) customPitchPosByPlayer.set(player, pos)
    else customPitchPosByPlayer.delete(player)
    const slot = slotMap.get(starter.slotId)
    const normPref = normalizeSlotPreferences(prefs[starter.slotId], slot?.position === 'GK')
    if (normPref) customPreferencesByPlayer.set(player, normPref)
    else customPreferencesByPlayer.delete(player)
  }
  if (lineup.customPositions || lineup.slotPositions || lineup.slotPreferences || lineup.presets?.length || lineup.tacticalStyle || lineup.tacticalInstructions || lineup.matchPlan || lineup.backupTactics?.length || lineup.matchPlanRules?.length || lineup.setPiecePlan || lineup.setPieceRoutines || lineup.autoShout) {
    const players = lineup.starters.flatMap((starter) => playerById(roster, starter.playerId) ?? [])
    const entry: LineupLike & { players: Player[] } = {
      players,
      formationId: lineup.formationId,
      customPositions: lineup.customPositions ? structuredClone(lineup.customPositions) : undefined,
      slotPositions: lineup.slotPositions ? { ...lineup.slotPositions } : undefined,
      slotPreferences: cloneSlotPreferencesMap(lineup.slotPreferences),
      tacticalStyle: lineup.tacticalStyle,
      tacticalInstructions: lineup.tacticalInstructions ? cloneInstructions(lineup.tacticalInstructions) : undefined,
      matchPlan: lineup.matchPlan,
      backupTactics: lineup.backupTactics ? structuredClone(lineup.backupTactics) : undefined,
      matchPlanRules: lineup.matchPlanRules ? structuredClone(lineup.matchPlanRules) : undefined,
      ...(lineup.setPiecePlan ? { setPiecePlan: structuredClone(lineup.setPiecePlan) } : {}),
      ...(lineup.setPieceRoutines ? { setPieceRoutines: structuredClone(lineup.setPieceRoutines) } : {}),
      ...(lineup.autoShout ? { autoShout: true } : {}),
      presets: lineup.presets ? structuredClone(lineup.presets) : undefined,
    }
    for (const player of players) rememberedByStarter.set(player, entry)
  }
}

/** 某个首发位置现在的坐标：有自定义就用自定义，否则用阵型默认。 */
export function slotPosition(lineup: Lineup, slot: { id: string; x: number; y: number }): { x: number; y: number } {
  const custom = lineup.customPositions?.[slot.id]
  return custom && Number.isFinite(custom.x) && Number.isFinite(custom.y) ? { x: custom.x, y: custom.y } : { x: slot.x, y: slot.y }
}

/** 槽位生效实况位置变化后，确保当前职责属于新位置允许池；有名单时选最适配职责，否则取该位置默认职责。 */
function reconcileStarterRole(lineup: Lineup, slot: FormationSlot, roster?: Player[]): void {
  const starter = lineup.starters.find((item) => item.slotId === slot.id)
  if (!starter) return
  const effPos = effectiveSlotPosition(lineup, slot)
  const allowed = ROLES_BY_PITCH_POSITION[effPos]
  if (allowed.includes(starter.role)) return
  const player = roster ? playerById(roster, starter.playerId) : undefined
  starter.role = player ? bestRoleForPlayer(player, slot.position, slot, lineup).role : defaultRoleForPitchPosition(effPos)
}

/** 把某个首发位置摆到自定义坐标（原地修改 lineup）。拖离原过渡带时自动清理失效的边界切换覆盖。 */
export function setSlotPosition(lineup: Lineup, slotId: string, spot: { x: number; y: number }, roster?: Player[]): boolean {
  const slot = FORMATIONS[lineup.formationId]?.slots.find((item) => item.id === slotId)
  if (!slot || !Number.isFinite(spot.x) || !Number.isFinite(spot.y)) return false
  if (Math.abs(spot.x - slot.x) < 1e-6 && Math.abs(spot.y - slot.y) < 1e-6) {
    if (lineup.customPositions) {
      delete lineup.customPositions[slotId]
      if (!Object.keys(lineup.customPositions).length) delete lineup.customPositions
    }
  } else {
    lineup.customPositions = { ...(lineup.customPositions ?? {}), [slotId]: { x: spot.x, y: spot.y } }
  }
  const currentOverride = lineup.slotPositions?.[slotId]
  if (currentOverride) {
    const valid = isValidSlotPosition(spot.x, spot.y, currentOverride, slot.position === 'GK')
    const defaultPos = slot.position === 'GK' ? 'GK' : zoneAt(spot.x, spot.y)
    if (!valid || currentOverride === defaultPos) {
      delete lineup.slotPositions![slotId]
      if (!Object.keys(lineup.slotPositions!).length) delete lineup.slotPositions
    }
  }
  reconcileStarterRole(lineup, slot, roster)
  return true
}

/** 在边界过渡带内手动切换某槽位的实况位置（原地修改 lineup）。 */
export function setSlotPitchPosition(lineup: Lineup, slotId: string, position: PitchPosition, roster?: Player[]): boolean {
  const slot = FORMATIONS[lineup.formationId]?.slots.find((item) => item.id === slotId)
  if (!slot || !isPitchPosition(position)) return false
  const spot = slotPosition(lineup, slot)
  const isGk = slot.position === 'GK'
  if (!isValidSlotPosition(spot.x, spot.y, position, isGk)) return false
  const defaultPos = isGk ? 'GK' : zoneAt(spot.x, spot.y)
  if (position === defaultPos) {
    if (lineup.slotPositions) {
      delete lineup.slotPositions[slotId]
      if (!Object.keys(lineup.slotPositions).length) delete lineup.slotPositions
    }
  } else {
    lineup.slotPositions = { ...(lineup.slotPositions ?? {}), [slotId]: position }
  }
  reconcileStarterRole(lineup, slot, roster)
  return true
}

/**
 * 设置某个首发槽位的单项 5 档行动偏好。
 * 档位以「职责默认」为起点：设回职责默认档位时自动清理该键；超出职责硬约束的档位会被裁剪。
 */
export function setSlotPreference(
  lineup: Lineup,
  slotId: string,
  key: PreferenceKey,
  level: PreferenceLevel,
): boolean {
  const slot = FORMATIONS[lineup.formationId]?.slots.find((item) => item.id === slotId)
  if (!slot || !isPreferenceLevel(level)) return false
  const allowed = preferenceKeysFor(slot.position === 'GK')
  if (!allowed.includes(key)) return false
  const role = lineup.starters.find((item) => item.slotId === slotId)?.role
  const nextSlot: SlotActionPreferences = { ...(lineup.slotPreferences?.[slotId] ?? {}) }
  if (isRoleId(role)) {
    const { min, max } = preferenceLimits(role, key)
    const clamped = Math.max(min, Math.min(max, level)) as PreferenceLevel
    if (clamped === roleDefaultPreference(role, key)) delete nextSlot[key]
    else nextSlot[key] = clamped
  } else if (level === 0) delete nextSlot[key]
  else nextSlot[key] = level
  const cleaned = normalizeSlotPreferences(nextSlot, slot.position === 'GK')
  if (!cleaned) {
    if (lineup.slotPreferences) {
      delete lineup.slotPreferences[slotId]
      if (!Object.keys(lineup.slotPreferences).length) delete lineup.slotPreferences
    }
  } else {
    lineup.slotPreferences = { ...(lineup.slotPreferences ?? {}), [slotId]: cleaned }
  }
  return true
}

/** 将整套快捷偏好模板覆盖写入某首发槽位（模板未提到的项跟随职责默认）。 */
export function applySlotPreferenceValues(
  lineup: Lineup,
  slotId: string,
  values: SlotActionPreferences,
): boolean {
  const slot = FORMATIONS[lineup.formationId]?.slots.find((item) => item.id === slotId)
  if (!slot) return false
  const role = lineup.starters.find((item) => item.slotId === slotId)?.role
  const cleaned = isRoleId(role)
    ? compactOverridesForRole(role, values, slot.position === 'GK')
    : normalizeSlotPreferences(values, slot.position === 'GK')
  if (!cleaned) {
    if (lineup.slotPreferences) {
      delete lineup.slotPreferences[slotId]
      if (!Object.keys(lineup.slotPreferences).length) delete lineup.slotPreferences
    }
  } else {
    lineup.slotPreferences = { ...(lineup.slotPreferences ?? {}), [slotId]: cleaned }
  }
  return true
}

/** 清除某个槽位或全部槽位的自定义行动偏好。 */
export function clearSlotPreferences(lineup: Lineup, slotId?: string): boolean {
  if (!lineup.slotPreferences) return false
  if (slotId !== undefined) {
    if (!lineup.slotPreferences[slotId]) return false
    delete lineup.slotPreferences[slotId]
    if (!Object.keys(lineup.slotPreferences).length) delete lineup.slotPreferences
    return true
  }
  delete lineup.slotPreferences
  return true
}

/** 把所有位置和边界切换恢复成阵型默认。 */
export function clearSlotPositions(lineup: Lineup, roster?: Player[]): boolean {
  if (!lineup.customPositions && !lineup.slotPositions) return false
  delete lineup.customPositions
  delete lineup.slotPositions
  const formation = FORMATIONS[lineup.formationId]
  if (formation) {
    for (const slot of formation.slots) reconcileStarterRole(lineup, slot, roster)
  }
  return true
}

/* ---------- 命名预设 ---------- */

/** 战术名称的最大长度。 */
export const PRESET_NAME_LIMIT = 20

/** 单个账号最多保存的战术预设数量。 */
export const MAX_TACTIC_PRESETS = 30

export type PresetOutcome = { ok: boolean; error?: string; preset?: TacticPreset }

/** 预设名重复比较用的归一化形式：去首尾空格、忽略大小写。 */
export function normalizePresetName(name: string): string {
  return name.trim().toLowerCase()
}

export function findTacticPreset(lineup: Lineup, id: string): TacticPreset | undefined {
  return (lineup.presets ?? []).find((preset) => preset.id === id)
}

export function findTacticPresetByName(lineup: Lineup, name: string): TacticPreset | undefined {
  const wanted = normalizePresetName(name)
  if (!wanted) return undefined
  return (lineup.presets ?? []).find((preset) => normalizePresetName(preset.name) === wanted)
}

/** 名称校验：不能为空，同一存档内不能重名（exceptId 用于重命名自己）。 */
export function presetNameError(lineup: Lineup, name: string, exceptId?: string): string | null {
  const trimmed = name.trim()
  if (!trimmed) return '战术名称不能为空'
  if ([...trimmed].length > PRESET_NAME_LIMIT) return `战术名称最多 ${PRESET_NAME_LIMIT} 个字`
  const wanted = normalizePresetName(trimmed)
  const duplicate = (lineup.presets ?? []).find((preset) => preset.id !== exceptId && normalizePresetName(preset.name) === wanted)
  return duplicate ? `已经有叫“${duplicate.name}”的战术了，换一个名字` : null
}

/** 当前配置（阵型 + 首发 + 替补 + 战术 + 自定义位置）的快照，不含预设列表本身。 */
export function snapshotLineup(lineup: Lineup): Omit<Lineup, 'presets'> {
  const { presets: _presets, ...rest } = lineup
  const snapshot = structuredClone(rest)
  // 存档里可能留着换阵型前的旧槽位，存预设时只保留当前阵型还在用的。
  const slotIds = new Set(FORMATIONS[snapshot.formationId].slots.map((slot) => slot.id))
  if (snapshot.customPositions) {
    const kept = Object.entries(snapshot.customPositions).filter(([slotId]) => slotIds.has(slotId))
    if (kept.length) snapshot.customPositions = Object.fromEntries(kept)
    else delete snapshot.customPositions
  }
  if (snapshot.slotPositions) {
    const kept = Object.entries(snapshot.slotPositions).filter(([slotId, pos]) => slotIds.has(slotId) && isPitchPosition(pos))
    if (kept.length) snapshot.slotPositions = Object.fromEntries(kept)
    else delete snapshot.slotPositions
  }
  if (snapshot.slotPreferences) {
    const slotMap = new Map(FORMATIONS[snapshot.formationId].slots.map((slot) => [slot.id, slot]))
    const kept: [string, SlotActionPreferences][] = []
    for (const [slotId, entry] of Object.entries(snapshot.slotPreferences)) {
      const slot = slotMap.get(slotId)
      if (!slot) continue
      const clean = normalizeSlotPreferences(entry, slot.position === 'GK')
      if (clean) kept.push([slotId, clean])
    }
    if (kept.length) snapshot.slotPreferences = Object.fromEntries(kept)
    else delete snapshot.slotPreferences
  }
  return snapshot
}

function nextPresetId(lineup: Lineup, createdAt: number): string {
  const presets = lineup.presets ?? []
  let seq = presets.length + 1
  while (presets.some((preset) => preset.id === `preset-${createdAt.toString(36)}-${seq}`)) seq++
  return `preset-${createdAt.toString(36)}-${seq}`
}

/** 把指定阵容（默认当前配置）存成一个命名预设（原地修改 lineup.presets）。 */
export function saveTacticPreset(lineup: Lineup, name: string, createdAt = Date.now(), source: Lineup = lineup): PresetOutcome {
  if ((lineup.presets?.length ?? 0) >= MAX_TACTIC_PRESETS) {
    return { ok: false, error: `最多保存 ${MAX_TACTIC_PRESETS} 套战术预设` }
  }
  const error = presetNameError(lineup, name)
  if (error) return { ok: false, error }
  const presets = (lineup.presets ??= [])
  const preset: TacticPreset = { id: nextPresetId(lineup, createdAt), name: name.trim(), createdAt, lineup: snapshotLineup(source) }
  presets.push(preset)
  return { ok: true, preset }
}

/** 用指定阵容（默认当前配置）覆盖已有预设，可选同时改名（原地修改 lineup.presets）。 */
export function overwriteTacticPreset(
  lineup: Lineup,
  id: string,
  source: Lineup = lineup,
  options?: { name?: string; createdAt?: number },
): PresetOutcome {
  const preset = findTacticPreset(lineup, id)
  if (!preset) return { ok: false, error: '找不到这个战术预设' }
  if (options?.name !== undefined) {
    const error = presetNameError(lineup, options.name, id)
    if (error) return { ok: false, error }
    preset.name = options.name.trim()
  }
  preset.createdAt = options?.createdAt ?? Date.now()
  preset.lineup = snapshotLineup(source)
  return { ok: true, preset }
}

/** 改名；重名、空名都会被拒绝。 */
export function renameTacticPreset(lineup: Lineup, id: string, name: string): PresetOutcome {
  const preset = findTacticPreset(lineup, id)
  if (!preset) return { ok: false, error: '找不到这个战术预设' }
  const error = presetNameError(lineup, name, id)
  if (error) return { ok: false, error }
  preset.name = name.trim()
  return { ok: true, preset }
}

export function deleteTacticPreset(lineup: Lineup, id: string): boolean {
  if (!findTacticPreset(lineup, id)) return false
  lineup.presets = (lineup.presets ?? []).filter((preset) => preset.id !== id)
  return true
}

/**
 * 取一份可以直接写回 game.lineup 的阵容：预设里的配置 + 当前预设列表。
 * 预设本身不存别的预设，所以应用时要把列表接回来。
 */
export function applyTacticPreset(lineup: Lineup, id: string): Lineup | null {
  const preset = findTacticPreset(lineup, id)
  if (!preset) return null
  const next: Lineup = { ...structuredClone(preset.lineup) }
  if (lineup.presets?.length) next.presets = structuredClone(lineup.presets)
  if (!next.backupTactics?.length && lineup.backupTactics?.length) next.backupTactics = structuredClone(lineup.backupTactics)
  if (!next.matchPlanRules?.length && lineup.matchPlanRules?.length) next.matchPlanRules = structuredClone(lineup.matchPlanRules)
  if (!next.setPiecePlan && lineup.setPiecePlan) next.setPiecePlan = structuredClone(lineup.setPiecePlan)
  if (!next.setPieceRoutines && lineup.setPieceRoutines) next.setPieceRoutines = structuredClone(lineup.setPieceRoutines)
  return next
}

/**
 * 仅套用预设/备选槽的“纯战术结构”（阵型 + 自定义摆位 + 槽位职责 + 战术风格与十二项指令），
 * 自动把当前阵容名单排入新阵型（优先保留预设里仍在队的偏好球员），彻底解决卖人后预设无法应用的问题。
 */
export function applyTacticStructureToRoster(
  roster: Player[],
  currentLineup: Lineup,
  source: {
    formationId: FormationId
    tacticalStyle?: Lineup['tacticalStyle']
    tacticalInstructions?: Lineup['tacticalInstructions']
    tactics?: Tactics
    customPositions?: Record<string, { x: number; y: number }>
    slotPositions?: Partial<Record<string, PitchPosition>>
    slotPreferences?: Partial<Record<string, SlotActionPreferences>>
    slotRoles?: Record<string, RoleId>
    preferredPlayers?: Record<string, string>
    /** 可选：连同定位球战术一起套用（预设里有就带过来，没给就保留当前设置）。 */
    setPiecePlan?: Lineup['setPiecePlan']
    setPieceRoutines?: Lineup['setPieceRoutines']
  },
): Lineup {
  const formation = FORMATIONS[source.formationId]
  const virtualLineup = { customPositions: source.customPositions, slotPositions: source.slotPositions }
  const currentStarterIds = new Set(currentLineup.starters.map((s) => s.playerId))
  const byId = new Map(roster.map((p) => [p.id, p]))
  const used = new Set<string>()
  const starters: Lineup['starters'] = []
  const orderedSlots = [...formation.slots].sort((a, b) => (a.position === 'GK' ? -1 : b.position === 'GK' ? 1 : 0))

  // 第一步：仍在队中的偏好球员优先放进对应槽位
  if (source.preferredPlayers) {
    for (const slot of orderedSlots) {
      const pid = source.preferredPlayers[slot.id]
      if (!pid || used.has(pid)) continue
      const player = byId.get(pid)
      if (!player) continue
      const effPos = effectiveSlotPosition(virtualLineup, slot)
      const reqRole = source.slotRoles?.[slot.id]
      const role = reqRole && isRoleValidForPitchPosition(reqRole, effPos, slot.position)
        ? reqRole
        : bestRoleForPlayer(player, slot.position, slot, virtualLineup).role
      used.add(pid)
      starters.push({ slotId: slot.id, playerId: pid, role })
    }
  }

  // 第二步：其余空槽优先从当前首发里按最优适配填充，不足再从全队补足
  const currentStarterPlayers = roster.filter((p) => currentStarterIds.has(p.id))
  for (const slot of orderedSlots) {
    if (starters.some((s) => s.slotId === slot.id)) continue
    const effPos = effectiveSlotPosition(virtualLineup, slot)
    const freeStarters = currentStarterPlayers.filter((p) => !used.has(p.id))
    const freeAll = roster.filter((p) => !used.has(p.id))
    const pool = freeStarters.length ? freeStarters : freeAll
    const learned = pool.filter((p) => slotPositionValue(p, slot, virtualLineup) >= PLAYABLE_PROFICIENCY)
    const cands = learned.length ? learned : (pool === freeStarters && freeAll.some((p) => slotPositionValue(p, slot, virtualLineup) >= PLAYABLE_PROFICIENCY)
      ? freeAll.filter((p) => slotPositionValue(p, slot, virtualLineup) >= PLAYABLE_PROFICIENCY)
      : pool)
    let bestPlayer: Player | null = null
    const reqRole = source.slotRoles?.[slot.id]
    let bestRole: RoleId = reqRole && isRoleValidForPitchPosition(reqRole, effPos, slot.position)
      ? reqRole
      : defaultRoleForPitchPosition(effPos)
    let bestScore = -Infinity
    for (const player of cands) {
      const mult = positionMultiplier(slotPositionValue(player, slot, virtualLineup))
      const role = reqRole && isRoleValidForPitchPosition(reqRole, effPos, slot.position)
        ? reqRole
        : bestRoleForPlayer(player, slot.position, slot, virtualLineup).role
      const score = roleFit(player.attrs, role, player.positions.GK > 0) * mult
      if (score > bestScore) {
        bestScore = score
        bestPlayer = player
        bestRole = role
      }
    }
    if (bestPlayer) {
      used.add(bestPlayer.id)
      starters.push({ slotId: slot.id, playerId: bestPlayer.id, role: bestRole })
    }
  }

  const remaining = roster.filter((p) => !used.has(p.id))
  // 尽量保留原有替补顺序
  const keptBench = currentLineup.bench.filter((id) => !used.has(id) && byId.has(id)).slice(0, BENCH_SIZE)
  const bench = keptBench.length >= BENCH_SIZE
    ? keptBench
    : [...keptBench, ...buildBench(remaining.filter((p) => !keptBench.includes(p.id)))].slice(0, BENCH_SIZE)

  const instructions = source.tacticalInstructions ? cloneInstructions(source.tacticalInstructions) : undefined
  const tactics = instructions
    ? legacyTacticsFromInstructions(instructions)
    : source.tactics
      ? { ...source.tactics }
      : { ...formation.defaultTactics }

  const next: Lineup = {
    formationId: source.formationId,
    starters,
    bench,
    tactics,
    ...(source.tacticalStyle ? { tacticalStyle: source.tacticalStyle } : {}),
    ...(instructions ? { tacticalInstructions: instructions } : {}),
    ...(source.customPositions && Object.keys(source.customPositions).length ? { customPositions: structuredClone(source.customPositions) } : {}),
    ...(source.slotPositions && Object.keys(source.slotPositions).length ? { slotPositions: { ...source.slotPositions } } : {}),
    ...(cloneSlotPreferencesMap(source.slotPreferences) ? { slotPreferences: cloneSlotPreferencesMap(source.slotPreferences) } : {}),
    ...(currentLineup.matchPlan ? { matchPlan: currentLineup.matchPlan } : {}),
    ...(currentLineup.backupTactics?.length ? { backupTactics: structuredClone(currentLineup.backupTactics) } : {}),
    ...(currentLineup.matchPlanRules?.length ? { matchPlanRules: structuredClone(currentLineup.matchPlanRules) } : {}),
    ...(source.setPiecePlan ? { setPiecePlan: structuredClone(source.setPiecePlan) } : currentLineup.setPiecePlan ? { setPiecePlan: structuredClone(currentLineup.setPiecePlan) } : {}),
    ...(source.setPieceRoutines ? { setPieceRoutines: structuredClone(source.setPieceRoutines) } : currentLineup.setPieceRoutines ? { setPieceRoutines: structuredClone(currentLineup.setPieceRoutines) } : {}),
    ...(currentLineup.presets?.length ? { presets: structuredClone(currentLineup.presets) } : {}),
  }
  return next
}

export function applyTacticOnlyFromPreset(roster: Player[], currentLineup: Lineup, presetId: string): Lineup | null {
  const preset = findTacticPreset(currentLineup, presetId)
  if (!preset) return null
  const p = preset.lineup
  const slotRoles: Record<string, RoleId> = {}
  const preferredPlayers: Record<string, string> = {}
  for (const s of p.starters) {
    slotRoles[s.slotId] = s.role
    preferredPlayers[s.slotId] = s.playerId
  }
  return applyTacticStructureToRoster(roster, currentLineup, {
    formationId: p.formationId,
    tacticalStyle: p.tacticalStyle,
    tacticalInstructions: p.tacticalInstructions,
    tactics: p.tactics,
    customPositions: p.customPositions,
    slotPositions: p.slotPositions,
    slotPreferences: p.slotPreferences,
    slotRoles,
    preferredPlayers,
    ...(p.setPiecePlan ? { setPiecePlan: p.setPiecePlan } : {}),
    ...(p.setPieceRoutines ? { setPieceRoutines: p.setPieceRoutines } : {}),
  })
}

export function applyBackupTacticToLineup(roster: Player[], currentLineup: Lineup, backup: BackupTactic): Lineup {
  return applyTacticStructureToRoster(roster, currentLineup, {
    formationId: backup.formationId,
    tacticalStyle: backup.tacticalStyle,
    tacticalInstructions: backup.tacticalInstructions,
    customPositions: backup.customPositions,
    slotPositions: backup.slotPositions,
    slotPreferences: backup.slotPreferences,
    slotRoles: backup.slotRoles,
    preferredPlayers: backup.preferredPlayers,
  })
}

export type LineupValidation = {
  valid: boolean
  errors: string[]
  warnings: string[]
}

export function validateLineup(roster: Player[], lineup: Lineup): LineupValidation {
  // 校验是比赛建队的必经路径，顺手记下自定义摆位给 buildMatchTeam 用（见 customSpotFor）。
  rememberLineupPositions(roster, lineup)
  const errors: string[] = []
  const warnings: string[] = []
  const formation = FORMATIONS[lineup.formationId]
  if (!formation) errors.push('未知阵型')
  else if (formation.legacy) errors.push('旧的 7 人制阵型已经停用，请改用 11 人制阵型')
  if (lineup.starters.length !== STARTERS) errors.push(`首发必须是 ${STARTERS} 人`)
  const slotMap = new Map(formation?.slots.map((slot) => [slot.id, slot]) ?? [])
  const playerIds = new Set<string>()
  let gkCount = 0
  for (const starter of lineup.starters) {
    const slot = slotMap.get(starter.slotId)
    if (!slot) {
      errors.push(`阵型中没有位置 ${starter.slotId}`)
      continue
    }
    const player = playerById(roster, starter.playerId)
    if (!player) {
      errors.push(`${slot.label}：球员不存在`)
      continue
    }
    if (playerIds.has(player.id)) errors.push(`${player.name} 被重复安排`)
    playerIds.add(player.id)
    const effPos = effectiveSlotPosition(lineup, slot)
    const effLabel = DETAILED_POSITION_LABELS[effPos]
    const role = ROLES[starter.role]
    if (!role || !isRoleValidForPitchPosition(starter.role, effPos, slot.position)) {
      errors.push(`${player.name} 的职责与 ${effLabel} 不匹配`)
    }
    if (slot.position === 'GK') gkCount++
    // 任何人都能踢任何位置，代价是按熟练度折损属性。
    const prof = slotPositionValue(player, slot, lineup)
    if (slot.position === 'GK' && player.positions.GK <= 0) warnings.push(`${player.name} 不是门将，几乎扑不到球`)
    else if (prof < 65) warnings.push(`${player.name} 在 ${effLabel}（${effPos}）的熟练度仅 ${Math.round(prof)}，属性会明显折损`)
  }
  if (lineup.slotPositions !== undefined && formation) {
    for (const [slotId, pos] of Object.entries(lineup.slotPositions)) {
      const slot = slotMap.get(slotId)
      if (!slot) {
        errors.push(`边界位置覆盖包含未知槽位：${slotId}`)
        continue
      }
      if (!isPitchPosition(pos)) {
        errors.push(`${slot.label}：未知的实况位置 ${String(pos)}`)
        continue
      }
      const spot = slotPosition(lineup, slot)
      if (!isValidSlotPosition(spot.x, spot.y, pos, slot.position === 'GK')) {
        errors.push(`${slot.label}：当前站位不能切换为 ${DETAILED_POSITION_LABELS[pos]}（${pos}）`)
      }
    }
  }
  if (lineup.slotPreferences !== undefined && formation) {
    const prefCheck = validateLineupSlotPreferences(lineup.slotPreferences, lineup.formationId)
    if (!prefCheck.ok) errors.push(...prefCheck.errors)
  }
  if (gkCount !== 1) errors.push('阵容必须且只能有 1 名合法门将')
  if (formation) {
    const filled = new Set(lineup.starters.map((s) => s.slotId))
    for (const slot of formation.slots) {
      if (!filled.has(slot.id)) errors.push(`${slot.label} 无人`)
    }
  }
  if (lineup.bench.length > BENCH_SIZE) errors.push(`替补最多 ${BENCH_SIZE} 人`)
  const benchSet = new Set<string>()
  for (const id of lineup.bench) {
    if (playerIds.has(id)) errors.push('首发与替补不能重复')
    if (benchSet.has(id)) errors.push('替补重复')
    benchSet.add(id)
    if (!playerById(roster, id)) errors.push('替补球员不存在')
  }
  if (lineup.tacticalStyle !== undefined && !isStyleId(lineup.tacticalStyle)) {
    errors.push(`未知战术风格：${String(lineup.tacticalStyle)}`)
  }
  if (lineup.tacticalInstructions !== undefined) {
    const instCheck = tryValidateInstructions(lineup.tacticalInstructions)
    if (!instCheck.ok) errors.push(instCheck.error)
  }
  if (lineup.matchPlan !== undefined && !isMatchPlanId(lineup.matchPlan)) {
    errors.push(`未知比赛计划：${String(lineup.matchPlan)}`)
  }
  if (lineup.backupTactics !== undefined) {
    errors.push(...validateBackupTactics(lineup.backupTactics))
  }
  if (lineup.matchPlanRules !== undefined) {
    errors.push(...validateMatchPlanRules(lineup.matchPlanRules, lineup.backupTactics))
  }
  if (lineup.bench.length < BENCH_SIZE) warnings.push(`替补不足 ${BENCH_SIZE} 人，比赛中换人选择会受限`)
  return { valid: errors.length === 0, errors, warnings }
}

/**
 * 计算当前首发的战术执行熟练度（0.50–1.00）：
 * - 未启用十二项指令或全部处于中性档（空白模板）且未启用特殊比赛计划时为 1.0；
 * - 启用战术指令或比赛计划时，由首发位置熟练度（权重最高）、战术意识（决断 + 团队配合）与战术研究室阶段（1–25）共同决定。
 */
/** 不含年龄修正的球队基础战术熟练度 0.50–1.00。 */
export function computeBaseLineupFamiliarity(roster: Player[], lineup: Lineup, tacticsStage = 1): number {
  const neutralInst = !lineup.tacticalInstructions || sameInstructions(lineup.tacticalInstructions, NEUTRAL_INSTRUCTIONS)
  const neutralPlan = (!lineup.matchPlan || lineup.matchPlan === 'standard') && !lineup.matchPlanRules?.some((r) => r.enabled)
  if (neutralInst && neutralPlan) return 1
  const formation = FORMATIONS[lineup.formationId]
  if (!formation) return 0.75
  const totalSlots = Math.max(1, formation.slots.length)
  let profSum = 0
  let iqSum = 0
  for (const slot of formation.slots) {
    const starter = lineup.starters.find((item) => item.slotId === slot.id)
    const player = starter ? playerById(roster, starter.playerId) : undefined
    if (!player) continue
    const gk = player.positions.GK > 0
    profSum += Math.min(1, Math.max(0, slotPositionValue(player, slot, lineup) / 100))
    const dec = matchAttrRating('decisions', player.attrs.decisions, gk)
    const tw = matchAttrRating('teamwork', player.attrs.teamwork, gk)
    iqSum += Math.min(1, Math.max(0, (dec + tw) / 200))
  }
  const profScore = profSum / totalSlots
  const iqScore = iqSum / totalSlots
  const clampedStage = Number.isFinite(tacticsStage) ? Math.min(25, Math.max(1, tacticsStage)) : 1
  const facilityScore = (clampedStage - 1) / 24
  const raw = 0.44 + 0.34 * profScore + 0.12 * iqScore + 0.12 * facilityScore
  return Math.round(Math.min(1, Math.max(0.5, raw)) * 1000) / 1000
}

export function computeLineupFamiliarity(roster: Player[], lineup: Lineup, tacticsStage = 1): number {
  const neutralInst = !lineup.tacticalInstructions || sameInstructions(lineup.tacticalInstructions, NEUTRAL_INSTRUCTIONS)
  const neutralPlan = (!lineup.matchPlan || lineup.matchPlan === 'standard') && !lineup.matchPlanRules?.some((r) => r.enabled)
  if (neutralInst && neutralPlan) return 1
  const base = computeBaseLineupFamiliarity(roster, lineup, tacticsStage)
  const formation = FORMATIONS[lineup.formationId]
  if (!formation) return base
  const highIntensity = isHighIntensityTactics(lineup.tactics, lineup.tacticalInstructions)
  let sum = 0
  let count = 0
  for (const slot of formation.slots) {
    const starter = lineup.starters.find((item) => item.slotId === slot.id)
    const player = starter ? playerById(roster, starter.playerId) : undefined
    if (!player) continue
    const isGk = slot.position === 'GK' || player.positions.GK > 0
    sum += effectivePlayerFamiliarity(base, player.age, isGk, highIntensity)
    count++
  }
  if (count === 0) return base
  return Math.round(Math.min(1, Math.max(0.45, sum / count)) * 1000) / 1000
}

/**
 * 把球员放进首发位置（原地修改 lineup）。
 * 该球员若已在别的首发位置或替补席，就与这个位置原来的球员互换。
 */
export function assignStarter(lineup: Lineup, slotId: string, playerId: string): void {
  const formation = FORMATIONS[lineup.formationId]
  const slot = formation.slots.find((item) => item.id === slotId)
  if (!slot) return
  const here = lineup.starters.find((item) => item.slotId === slotId)
  const previous = here?.playerId
  if (previous === playerId) return
  const otherStarter = lineup.starters.find((item) => item.playerId === playerId)
  const benchFrom = lineup.bench.indexOf(playerId)
  if (here) here.playerId = playerId
  else lineup.starters.push({ slotId, playerId, role: slot.defaultRole })
  if (otherStarter && otherStarter !== here) {
    if (previous) otherStarter.playerId = previous
    else lineup.starters = lineup.starters.filter((item) => item !== otherStarter)
  }
  if (benchFrom >= 0) {
    if (previous) lineup.bench[benchFrom] = previous
    else lineup.bench.splice(benchFrom, 1)
  }
}

/** 把球员放进第 index 个替补位；已在替补席的球员与该位互换，数组不留空洞。 */
export function assignBench(lineup: Lineup, index: number, playerId: string): void {
  const other = lineup.bench.indexOf(playerId)
  if (other === index) return
  const previous = lineup.bench[index]
  if (other >= 0) {
    if (previous) lineup.bench[other] = previous
    else lineup.bench.splice(other, 1)
  }
  if (index < lineup.bench.length) lineup.bench[index] = playerId
  else lineup.bench.push(playerId)
}

/** 阵容里的一个去处：首发位置、第几个替补位，或者不进比赛名单。 */
export type LineupTarget = { slotId: string } | { benchIndex: number } | 'reserve'

/**
 * 把球员移到阵容的任意位置（原地修改 lineup），有人就互换；返回错误文案，成功时返回 null。
 * 首发挪到替补席时，替补席上原来的人顶上去；替补位是空的，这个首发位置就留空。
 */
export function movePlayer(roster: Player[], lineup: Lineup, playerId: string, target: LineupTarget): string | null {
  const player = playerById(roster, playerId)
  if (!player) return '球员不存在'
  if (target === 'reserve') {
    lineup.starters = lineup.starters.filter((item) => item.playerId !== playerId)
    lineup.bench = lineup.bench.filter((id) => id !== playerId)
    return null
  }
  if ('slotId' in target) {
    if (!FORMATIONS[lineup.formationId].slots.some((item) => item.id === target.slotId)) return '阵型中没有这个位置'
    assignStarter(lineup, target.slotId, playerId)
    return null
  }
  const index = Math.max(0, Math.min(target.benchIndex, BENCH_SIZE - 1))
  const starter = lineup.starters.find((item) => item.playerId === playerId)
  if (!starter) {
    assignBench(lineup, index, playerId)
    return null
  }
  const previous = lineup.bench[index]
  if (previous) starter.playerId = previous
  else lineup.starters = lineup.starters.filter((item) => item !== starter)
  if (index < lineup.bench.length) lineup.bench[index] = playerId
  else lineup.bench.push(playerId)
  return null
}

export function clearStarter(lineup: Lineup, slotId: string): void {
  lineup.starters = lineup.starters.filter((item) => item.slotId !== slotId)
}

export function clearBench(lineup: Lineup, index: number): void {
  lineup.bench.splice(index, 1)
}

export function lineupSlots(roster: Player[], lineup: Lineup): LineupSlotView[] {
  const formation = FORMATIONS[lineup.formationId]
  return formation.slots.map((slot) => {
    const starter = lineup.starters.find((entry) => entry.slotId === slot.id)
    const player = starter ? playerById(roster, starter.playerId) ?? null : null
    const role = starter?.role ?? slot.defaultRole
    const prof = player ? slotPositionValue(player, slot) : 0
    return {
      slotId: slot.id,
      position: slot.position,
      label: slot.label,
      player,
      role,
      fit: player ? roleFit(player.attrs, role, player.positions.GK > 0) * positionMultiplier(prof) : 0,
      effectiveLoss: player ? 1 - positionMultiplier(prof) : 0,
    }
  })
}

/** 替换/确认球员后，自动修复不再合法的首发与替补。 */
export function repairLineup(roster: Player[], lineup: Lineup): { lineup: Lineup; changed: boolean } {
  if (validateLineup(roster, lineup).valid) return { lineup, changed: false }
  const fixed = autoFillLineup(roster, lineup.formationId, lineup.tactics, lineup)
  return { lineup: fixed, changed: true }
}

/**
 * 电脑球队按当前名单重新排最强首发和替补。有人进队时必须用这个，不能用 repairLineup：
 * 原阵容仍然合法，repairLineup 什么都不改，买来的球星就一直坐在比赛名单外，
 * 放人规则把他算成“冷板凳”（球星身价只加 5%），原来的首发反而成了“主力”。
 * 返回阵容有没有变化。
 */
export type RefreshableAITeam = {
  players: Player[]
  lineup: Lineup
  formationId: FormationId
  tactics: Tactics
  style?: string
  strength?: number
  tier?: TierId
}

export function refreshAILineup(team: RefreshableAITeam): boolean {
  const numbersFixed = ensureUniqueShirtNumbers(team.players, { allowZero: false })
  // AI 偏好随阵容和联赛级别重新生成，不沿用上次生成的配置。
  const previous = team.lineup ? { ...team.lineup } : undefined
  if (previous) {
    delete previous.slotPreferences
    delete previous.autoShout
  }
  const next = autoFillLineup(team.players, team.lineup?.formationId ?? team.formationId, team.tactics, previous)
  applyAITacticsToLineup(next, {
    players: team.players,
    clubStyle: team.style,
    seedTactics: team.tactics,
    strength: team.strength,
    tier: team.tier,
  })
  if (!validateLineup(team.players, next).valid) return numbersFixed
  const changed = JSON.stringify(next) !== JSON.stringify(team.lineup)
  team.lineup = next
  return changed || numbersFixed
}


export type AIStartingLineupRepair = {
  lineup: Lineup
  changed: boolean
  gapSlots: string[]
  /** 没有完整合格 11 人（真实缺口、伤停或唯一多面手无法同时占两槽）。 */
  impossible: boolean
}

/** 匈牙利算法：n 行（首发槽位）到 m 列（可用球员）的最小代价一一匹配；无完整匹配返回 null。 */
function minCostAssignment(cost: readonly (readonly number[])[]): number[] | null {
  const n = cost.length
  const m = cost[0]?.length ?? 0
  if (n === 0 || m < n) return null
  const INF = 1_000_000_000
  const u = Array(n + 1).fill(0)
  const v = Array(m + 1).fill(0)
  const p = Array(m + 1).fill(0)
  const way = Array(m + 1).fill(0)
  for (let i = 1; i <= n; i++) {
    p[0] = i
    let j0 = 0
    const minv = Array(m + 1).fill(INF)
    const used = Array(m + 1).fill(false)
    do {
      used[j0] = true
      const i0 = p[j0]
      let delta = INF
      let j1 = 0
      for (let j = 1; j <= m; j++) {
        if (used[j]) continue
        const cur = cost[i0 - 1]![j - 1]! - u[i0]! - v[j]!
        if (cur < minv[j]!) {
          minv[j] = cur
          way[j] = j0
        }
        if (minv[j]! < delta) {
          delta = minv[j]!
          j1 = j
        }
      }
      if (!Number.isFinite(delta) || delta >= INF) return null
      for (let j = 0; j <= m; j++) {
        if (used[j]) {
          u[p[j]!] = u[p[j]!]! + delta
          v[j] = v[j]! - delta
        } else {
          minv[j] = minv[j]! - delta
        }
      }
      j0 = j1
    } while (p[j0] !== 0)
    do {
      const j1 = way[j0]!
      p[j0] = p[j1]!
      j0 = j1
    } while (j0)
  }
  const assignment = Array(n).fill(-1)
  for (let j = 1; j <= m; j++) {
    if (p[j]! >= 1 && p[j]! <= n) assignment[p[j]! - 1] = j - 1
  }
  return assignment.every(index => index >= 0) ? assignment : null
}

function playerFitsDetailedSlot(player: Player, slot: FormationSlot, lineup: Pick<Lineup, 'customPositions' | 'slotPositions'>): boolean {
  const pos = effectiveSlotPosition(lineup, slot)
  return (player.positions.GK > 0) === (pos === 'GK') && detailedPositionValue(player, pos) >= PLAYABLE_PROFICIENCY
}

/**
 * 最终 AI 首发修复：只使用本轮可出场球员，先看现有 11 人是否已经完整合格；
 * 全部合格时原样返回，不按 CA 重排。有错时用最小改动的一一匹配修复，
 * 允许连锁换位，但绝不让门将踢外场、重复球员或占用伤停/停赛球员。
 * 没有完整合格 11 人时返回原阵容并记录真实缺口；这里不买人、不造人。
 */
export function repairAIStartingLineup(
  team: Pick<RefreshableAITeam, 'players' | 'lineup'>,
  options: { available?: ReadonlySet<string> } = {},
): AIStartingLineupRepair {
  const formation = FORMATIONS[team.lineup.formationId]
  if (!formation) return { lineup: team.lineup, changed: false, gapSlots: [], impossible: true }
  const available = options.available
  const availablePlayers = available
    ? team.players.filter(player => available.has(player.id))
    : [...team.players]
  const byId = new Map(availablePlayers.map(player => [player.id, player]))
  const slotById = new Map(formation.slots.map(slot => [slot.id, slot]))

  const currentBySlot = new Map<string, Lineup['starters'][number]>()
  const usedCurrent = new Set<string>()
  let currentComplete = team.lineup.starters.length === formation.slots.length
  for (const starter of team.lineup.starters) {
    const slot = slotById.get(starter.slotId)
    const player = byId.get(starter.playerId)
    if (!slot || !player || usedCurrent.has(player.id)) {
      currentComplete = false
      continue
    }
    currentBySlot.set(starter.slotId, starter)
    usedCurrent.add(player.id)
    if (!playerFitsDetailedSlot(player, slot, team.lineup)) currentComplete = false
  }
  currentComplete = currentComplete && currentBySlot.size === formation.slots.length
  if (currentComplete) return { lineup: team.lineup, changed: false, gapSlots: [], impossible: false }

  const slotCount = formation.slots.length
  const playerCount = availablePlayers.length
  // 真实球员列：0=原槽位，1=连锁换位；每个槽位再加一列“不可避免缺口”，
  // 用很高的代价保证先尽量填满所有有合格人的槽位，再只留下真正填不了的槽位。
  const GAP_COST = 1_000
  const cost: number[][] = formation.slots.map((slot, slotIndex) => {
    const row: number[] = availablePlayers.map(player => {
      if (!playerFitsDetailedSlot(player, slot, team.lineup)) return 1_000_000_000
      return currentBySlot.get(slot.id)?.playerId === player.id ? 0 : 1
    })
    for (let dummy = 0; dummy < slotCount; dummy++) row.push(dummy === slotIndex ? GAP_COST : 1_000_000_000)
    return row
  })
  const assignment = minCostAssignment(cost)
  if (!assignment) return { lineup: team.lineup, changed: false, gapSlots: [], impossible: true }

  const used = new Set<string>()
  const assigned = new Map<string, Player>()
  const gapSlots: string[] = []
  for (let slotIndex = 0; slotIndex < slotCount; slotIndex++) {
    const playerIndex = assignment[slotIndex]!
    if (playerIndex < playerCount) {
      const player = availablePlayers[playerIndex]!
      assigned.set(formation.slots[slotIndex]!.id, player)
      used.add(player.id)
    } else {
      gapSlots.push(formation.slots[slotIndex]!.id)
    }
  }

  // 缺口槽位用可出场的同类别球员兜底：外场缺口绝不用门将凑；优先保留该槽位原球员。
  for (const slotId of gapSlots) {
    const slot = slotById.get(slotId)!
    const current = byId.get(team.lineup.starters.find(starter => starter.slotId === slotId)?.playerId ?? '')
    const sameKind = availablePlayers.find(player =>
      !used.has(player.id) && ((player.positions.GK > 0) === (slot.position === 'GK')),
    )
    const fallback = current && !used.has(current.id) && ((current.positions.GK > 0) === (slot.position === 'GK'))
      ? current
      : sameKind
    if (fallback) {
      assigned.set(slotId, fallback)
      used.add(fallback.id)
      continue
    }
    // 没有健康门将时，允许一名健康外场球员临时守门；引擎已有“不是门将”警告并按门将熟练度折损。
    // 这仍然保留 gk 缺口，不把门将放到外场，也不伪造第 11 人。
    if (slot.position === 'GK') {
      const emergency = availablePlayers
        .filter(player => !used.has(player.id) && player.positions.GK === 0)
        .sort((a, b) => caOf(a.attrs, false) - caOf(b.attrs, false))[0]
      if (emergency) {
        assigned.set(slotId, emergency)
        used.add(emergency.id)
      }
    }
  }

  const roleBySlot = new Map(team.lineup.starters.map(starter => [starter.slotId, starter.role]))
  const starters: Lineup['starters'] = formation.slots.flatMap(slot => {
    const player = assigned.get(slot.id)
    return player ? [{ slotId: slot.id, playerId: player.id, role: roleBySlot.get(slot.id) ?? slot.defaultRole }] : []
  })

  const bench: string[] = []
  for (const id of team.lineup.bench) {
    if (used.has(id) || !byId.has(id) || bench.includes(id)) continue
    bench.push(id)
    if (bench.length >= BENCH_SIZE) break
  }
  if (bench.length < BENCH_SIZE) {
    const remaining = availablePlayers.filter(player => !used.has(player.id) && !bench.includes(player.id))
    for (const id of buildBench(remaining)) {
      if (bench.length >= BENCH_SIZE) break
      if (!used.has(id) && !bench.includes(id)) bench.push(id)
    }
  }

  const changed = JSON.stringify(team.lineup.starters) !== JSON.stringify(starters)
    || JSON.stringify(team.lineup.bench) !== JSON.stringify(bench)
  return {
    lineup: changed ? { ...team.lineup, starters, bench } : team.lineup,
    changed,
    gapSlots,
    impossible: gapSlots.length > 0,
  }
}

/* ---------- 电脑球队按体能轮换 ---------- */

/** 电脑球队的球员体能低于这个就先休息（联赛踢满一场掉 70，见 condition.ts）。 */
export const AI_REST_BELOW = 80

const restedEnough = (player: Player, restBelow = AI_REST_BELOW): boolean => (player.condition ?? 100) >= restBelow

/** 这套首发里有没有该休息的人、受伤的人（或不在名单上的人）。 */
export function aiNeedsRotation(players: Player[], lineup: Lineup, injured?: ReadonlySet<string>, restBelow = AI_REST_BELOW): boolean {
  const byId = new Map(players.map((player) => [player.id, player]))
  return lineup.starters.some((starter) => {
    const player = byId.get(starter.playerId)
    return !player || !restedEnough(player, restBelow) || !!injured?.has(player.id)
  })
}

/**
 * 首发先限定体能池，再分位置：健康达标的人够十一名，不允许疲劳球员挤进首发（包括门将）。
 * 不足十一人才按剩余体能从高到低放宽，伤员排在所有健康人之后。只用于这一场。
 */
export function aiRotatedLineup(players: Player[], formationId: FormationId, tactics?: Tactics, previous?: LineupLike, injured?: ReadonlySet<string>, restBelow = AI_REST_BELOW): Lineup {
  const formation = FORMATIONS[formationId]
  const used = new Set<string>()
  const starters = [] as Lineup['starters']
  const orderedSlots = [...formation.slots].sort((a, b) => (a.position === 'GK' ? -1 : b.position === 'GK' ? 1 : 0))
  const fitness = (p: Player) => Math.min(restBelow, p.condition ?? 100) - (injured?.has(p.id) ? 200 : 0)
  const ranked = [...players].sort((a, b) => fitness(b) - fitness(a))
  const cutoff = ranked.length >= orderedSlots.length ? fitness(ranked[orderedSlots.length - 1]) : -Infinity
  const eligible = ranked.filter(p => fitness(p) >= cutoff)
  for (const slot of orderedSlots) {
    const free = eligible.filter(player => !used.has(player.id))
    // 高于入围边界的球员不能被多个同分压线人挤掉。
    const required = free.filter(p => fitness(p) > cutoff)
    const choices = required.length === orderedSlots.length - starters.length ? required : free
    const learned = choices.filter(p => slotPositionValue(p, slot) >= PLAYABLE_PROFICIENCY)
    const sameKind = choices.filter(p => (p.positions.GK > 0) === (slot.position === 'GK'))
    const pool = learned.length ? learned : sameKind.length ? sameKind : choices
    let bestPlayer: Player | null = null
    let bestRole: RoleId = slot.defaultRole
    let bestScore = -Infinity
    for (const player of pool) {
      const multiplier = positionMultiplier(slotPositionValue(player, slot))
      for (const role of rolesForSlot(slot)) {
        const score = roleFit(player.attrs, role, player.positions.GK > 0) * multiplier
        if (score > bestScore) {
          bestScore = score
          bestPlayer = player
          bestRole = role
        }
      }
    }
    if (bestPlayer) {
      used.add(bestPlayer.id)
      starters.push({ slotId: slot.id, playerId: bestPlayer.id, role: bestRole })
    }
  }
  const remaining = players.filter((player) => !used.has(player.id))
  const healthyRemaining = injured?.size ? remaining.filter((player) => !injured.has(player.id)) : remaining
  const freshBench = healthyRemaining.filter(restedEnough)
  const benchPool = freshBench.length >= BENCH_SIZE
    ? freshBench
    : [...freshBench, ...healthyRemaining.filter((player) => !restedEnough(player)), ...(injured?.size ? remaining.filter((player) => injured.has(player.id)) : [])]
  return {
    formationId,
    starters,
    bench: buildBench(benchPool),
    tactics: tactics ?? { ...formation.defaultTactics },
    ...preservedExtras(previous, formationId),
  }
}

/** 一批电脑球队都重排一次（读旧存档时用：修掉之前买进来却没进首发的球员）。返回有没有哪支队变了。 */
export function refreshAILineups(teams: readonly RefreshableAITeam[]): boolean {
  let changed = false
  for (const team of teams) if (team?.players?.length && team.lineup && refreshAILineup(team)) changed = true
  return changed
}
