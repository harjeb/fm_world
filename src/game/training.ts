import { ALL_ATTRIBUTES } from './types.ts'
import type {
  AttrKey,
  EventDef,
  EventEffect,
  EventOption,
  GameState,
  Player,
  Position,
  DetailedPosition,
  RouteId,
  TrainingSession,
  TrainingExchange,
  SkillId,
} from './types.ts'
import { ATTR_META, RELATED_ATTRS, attrLabel } from './data/attributes.ts'
import { EVENTS, ROUTE_LABELS, ROUTE_SKILL, eventById } from './data/events.ts'
import { SKILLS, canLearnSkill } from './data/skills.ts'
import { applyGains, attrText, caOf, isGoalkeeper } from './ca.ts'
import { derivedRng } from './rng.ts'
import { PLAYER_COUNT } from './data/players.ts'
import { FACILITY_STAGE_VERSION, MAX_FACILITY_LEVEL, MAX_FACILITY_STAGE, STAGES_PER_LEVEL, facilityLevel, facilityStageChance, type FacilityId } from './economy.ts'
import { addTrainedCard, closeFinishedTraining, deleteCard, equipCard } from './cards.ts'
import { attrMax, attrRating, CA_MAX, HIDDEN_ATTR_HARD_MAX, HIDDEN_ATTR_MAX, MAIN_ATTR_MAX, displayGain, isMainAttr, scaleAuthoredGains } from './rating.ts'
import { inheritanceChances } from './inheritance.ts'
import { bookLearnChance, canTriggerLegendStarEvent, canTriggerLegendStarInherit, drawTrainingSkills, eventForSession, grantBookSkill, grantRainbowInheritSkill, grantTrainingSkill, legendStarEventFor, legendStarInheritEventFor, rainbowInheritReplacementError, skillChoiceReplacementError, trainingSkillChance, bookTierLabel, MAX_SKILL_TEACHERS, MATCH_BOOK_EVENT_ID } from './legend-learning.ts'
import { LEGEND_STAR_EVENT_CHANCE, LEGEND_STAR_EVENT_ID, LEGEND_STAR_INHERIT_CHANCE, LEGEND_STAR_INHERIT_EVENT_ID } from './data/legend-cup-skill.ts'
import { MAX_BOOKS, SEASON3_MAX_BOOKS } from './data/legend-skills.ts'
import { effectiveTrainingCeilings } from './cup-rewards.ts'
import { legendCoachTrainingSkill } from './legend-coaches.ts'
import { legendMultiplier, legendValue } from './legend-bonus.ts'
import { isOverseasCampAction, OVERSEAS_CAMP_MIN_ACTIONS, OVERSEAS_CAMP_MULTIPLIER, partnerAssignment, trainingDate, trainingLowMood, trainingOptions, type TrainingActivityId } from './training-calendar.ts'
import { ROLES } from './data/roles.ts'
import { trainingGainAfterCaps, mainAttrsFor } from './scale.ts'
import { DETAILED_TO_POSITION, POSITION_TO_DETAILED, detailedPositionValue, isDetailedPosition, readDetailedPositions } from './detailed-positions.ts'

export const BASE_TRAINING_DAYS = 15
export const SEASON2_BONUS_DAYS = 5
export const SEASON3_BONUS_DAYS = 5
export const ACTIONS_PER_ROUTE = BASE_TRAINING_DAYS * 2
export const ACTIONS_PER_WEEK = 3

/** 建筑每等级提供的主属性成长加成（球场作用于全属性，分项建筑作用于对应属性）。 */
export const STADIUM_BONUS_PER_LEVEL = 4
export const CATEGORY_BONUS_PER_LEVEL = 10

/** 按赛季返回单轮培养天数：第 1 赛季 15 天，第 2 赛季 +5 天（20 天），第 3 赛季起再 +5 天（25 天，含第 3 周非比赛日国外特训）。 */
export function trainingDaysForSeason(seasonIndex = 1): number {
  const s = Number.isFinite(seasonIndex) ? Math.max(1, Math.floor(seasonIndex)) : 1
  return BASE_TRAINING_DAYS + (s >= 2 ? SEASON2_BONUS_DAYS : 0) + (s >= 3 ? SEASON3_BONUS_DAYS : 0)
}

/** 按赛季返回单轮培养总时段数（每天上/下午 2 个时段：30 / 40 / 50）。 */
export function trainingActionsForSeason(seasonIndex = 1): number {
  return trainingDaysForSeason(seasonIndex) * 2
}

export function trainingActionsTotal(session: TrainingSession): number {
  return session.actionsTotal ?? 18
}

/** 返回本轮培养对应的技能卡装备上限（第 3 赛季 50 时段起为 5 张，其余为 4 张）。 */
export function trainingMaxBooks(session: Pick<TrainingSession, 'actionsTotal' | 'books'>): number {
  const total = session.actionsTotal ?? 18
  return Math.max(total >= OVERSEAS_CAMP_MIN_ACTIONS ? SEASON3_MAX_BOOKS : MAX_BOOKS, session.books?.length ?? 0)
}

/** 事件给的属性成长是事件数据里写的数值乘这个系数：新培养曾是 ×0.5，现在整体放大 4 倍（×2）。旧课程不变。 */
export function eventGrowthScale(session: TrainingSession): number {
  return session.actionsTotal === undefined ? 1 : 2
}

/** 导师复盘（没有额外事件时）的决策成长，保持原来的 ×0.5，不跟事件一起放大。 */
function mentorReviewScale(session: TrainingSession): number {
  return session.actionsTotal === undefined ? 1 : 0.5
}

const ROUTE_CHAIN: Record<RouteId, string> = {
  safe_organization: 'passing',
  through_passing: 'passing',
  hold_shape: 'defending',
  press_hunt: 'defending',
  calm_finish: 'finishing',
  long_range: 'finishing',
  wing_overdrive: 'wing',
  pinpoint_cross: 'wing',
  target_pivot: 'aerial',
  power_shield: 'aerial',
  shot_stopper: 'goalkeeping',
  sweeper_keeper: 'goalkeeping',
}

export type TrainingActionId = 'drill' | 'combo' | 'match' | 'position' | 'rest' | 'mentor' | 'protection' | 'inherit'

export type TrainingRequest =
  | { kind: 'activity'; activityId: TrainingActivityId; teammateIds?: string[]; position?: Position | DetailedPosition; detailed?: boolean; mentorId?: string; skill?: SkillId; replaceSkill?: SkillId }
  | { kind: 'drill'; attr: AttrKey; teammateIds?: string[] }
  | { kind: 'combo'; focus: 'attack' | 'defense'; teammateIds?: string[] }
  | { kind: 'match'; teammateIds?: string[] }
  | { kind: 'position'; position: Position | DetailedPosition; detailed?: boolean }
  | { kind: 'rest' }
  | { kind: 'mentor' }
  | { kind: 'protection'; focus: 'prevention' | 'resilience' }
  | { kind: 'inherit'; mentorId: string; skill: SkillId; replaceSkill?: SkillId }

/** GK and CB are shared identifiers between legacy coarse Position and PES PitchPosition. */
function trainingPositionValue(player: Player, pos: Position | DetailedPosition, detailed = false): number {
  if (pos === 'CB' && detailed) return detailedPositionValue(player, pos)
  return pos === 'CB' || pos === 'W' || pos === 'CM' || pos === 'GK' || pos === 'ST'
    ? player.positions[pos] : detailedPositionValue(player, pos)
}

function setTrainingPosition(player: Player, pos: Position | DetailedPosition, value: number, detailed = false): void {
  // Capture legacy coarse values before training changes them and marks the table final.
  if (!player.detailedPositions) player.detailedPositions = readDetailedPositions(player)
  // Once trained, even a uniform group can represent intentional training.
  player.detailedPositionsVersion = 2
  if (pos === 'CB' && detailed) {
    player.detailedPositions = { ...readDetailedPositions(player), CB: value }
    player.positions = { ...player.positions, CB: Math.max(player.positions.CB, value) }
  } else if (pos === 'CB' || pos === 'W' || pos === 'CM' || pos === 'GK' || pos === 'ST') {
    if (player.detailedPositions) {
      player.detailedPositions = readDetailedPositions(player)
      const delta = value - player.positions[pos]
      for (const detail of POSITION_TO_DETAILED[pos]) {
        player.detailedPositions[detail] = Math.max(0, Math.min(100, player.detailedPositions[detail]! + delta))
      }
    }
    player.positions = { ...player.positions, [pos]: value }
  } else {
    player.detailedPositions = { ...readDetailedPositions(player), [pos]: value }
    const coarse = DETAILED_TO_POSITION[pos]
    player.positions = { ...player.positions, [coarse]: Math.max(player.positions[coarse], value) }
  }
}

export type TrainingPlan = {
  kind: TrainingActionId | 'activity'
  label: string
  text: string
  gains: Partial<Record<AttrKey, number>>
  fatigue: number
  energyCost: number
  error: boolean
  caBefore: number
  caAfter: number
  scale: number
  cappedByCeiling: boolean
  cappedMain?: boolean
  cappedHidden?: boolean
  cappedByPa: boolean
  quality?: { label: string; multiplier: number }
  invalid?: boolean
  note?: string
}

function ceilingCapNote(result: { cappedByCeiling: boolean; cappedMain?: boolean; cappedHidden?: boolean }): string | undefined {
  if (!result.cappedByCeiling) return undefined
  if (result.cappedMain && result.cappedHidden) return '部分主属性与无形特质（球商/精神）已触及个人天花板'
  if (result.cappedHidden) return '部分无形特质（球商/精神）已触及个人天花板'
  return '部分主属性已达各自上限'
}

export const TRAINING_ACTION_INFO: { id: TrainingActionId; label: string; desc: string; fatigue: string; energy: string }[] = [
  { id: 'drill', label: '专项训练', desc: '重点提高一项主属性，相关属性也可能成长。', fatigue: '+12', energy: '不耗精力' },
  { id: 'combo', label: '配合训练', desc: '进攻或防守配合，提升多项相关能力。', fatigue: '+16', energy: '不耗精力' },
  { id: 'match', label: '队内比赛', desc: '高强度综合练习，多项属性成长较多。', fatigue: '+25', energy: '不耗精力' },
  { id: 'position', label: '位置训练', desc: '学习一个未解锁位置，或提高现有位置熟练度。不消耗 CA。', fatigue: '约 +8', energy: '不耗精力' },
  { id: 'protection', label: '伤病防护', desc: '学习银色伤病预防或伤病韧性辅助技能。', fatigue: '约 +8', energy: '不耗精力' },
  { id: 'rest', label: '休息', desc: '恢复 30 点训练体力。', fatigue: '-30', energy: '不耗精力' },
  { id: 'mentor', label: '导师活动', desc: '不直接成长，但保证触发一次当前可用的事件，适合推进路线。', fatigue: '约 -5', energy: '不耗精力' },
]

/** 开始一轮培养消耗的精力，与课程内训练体力分开。 */
export const TRAINING_ENERGY_COST = 30

/**
 * 训练精力按时间连续恢复：每现实小时恢复 25 点（2 小时恢复 50 点，4 小时回满 100 点）：
 * 精力从 0 到够开一轮培养（30 点）约 72 分钟。见 energy.ts。
 */
export const ENERGY_RECOVERY_PER_HOUR = 25
export const ENERGY_RECOVERY_PER_GAME_DAY = 50
export const GAME_MINUTES_PER_DAY = 24 * 60
export const REAL_MINUTES_PER_GAME_DAY = 2 * 60
export const ENERGY_RECOVERY_PER_GAME_MINUTE = ENERGY_RECOVERY_PER_GAME_DAY / GAME_MINUTES_PER_DAY
export const ENERGY_RECOVERY_PER_REAL_MINUTE = ENERGY_RECOVERY_PER_GAME_DAY / REAL_MINUTES_PER_GAME_DAY

export function weekOfAction(action: number): number {
  return Math.max(1, Math.ceil(action / ACTIONS_PER_WEEK))
}

export function nextWeek(session: TrainingSession): number {
  if (session.scheduleVersion === 1) return trainingDate(Math.min(trainingActionsTotal(session), session.action + 1)).week
  return Math.min(weekOfAction(trainingActionsTotal(session)), Math.floor(session.action / ACTIONS_PER_WEEK) + 1)
}

function sessionWeek(session: TrainingSession, action: number): number {
  return session.scheduleVersion === 1 ? trainingDate(action).week : weekOfAction(action)
}

/** 没有显式快照时的默认阶段：1 级满阶段，保留旧课程测试的满额加成。 */
const DEFAULT_STAGE = STAGES_PER_LEVEL

export function createTrainingSession(player: Player, seed: number, snapshot: TrainingSession['facilityLevels'] | number = { stadium: DEFAULT_STAGE, academy: DEFAULT_STAGE, medical: DEFAULT_STAGE, shop: DEFAULT_STAGE, sponsor: DEFAULT_STAGE, psychology: DEFAULT_STAGE, tactics: DEFAULT_STAGE }, stadiumLevel = 1, books?: TrainingSession['books'], actionsTotal = ACTIONS_PER_ROUTE): TrainingSession {
  // 旧的三参数写法传的是等级，换算成阶段后与新的存档格式一致。
  const levels = typeof snapshot === 'number'
    ? { stadium: stadiumLevel * STAGES_PER_LEVEL, academy: snapshot * STAGES_PER_LEVEL, medical: DEFAULT_STAGE, shop: DEFAULT_STAGE, sponsor: DEFAULT_STAGE, psychology: DEFAULT_STAGE, tactics: DEFAULT_STAGE }
    : snapshot!
  const totalSlots = Number.isFinite(actionsTotal) && actionsTotal > 0 ? Math.round(actionsTotal) : ACTIONS_PER_ROUTE
  const totalDays = Math.round(totalSlots / 2)
  const maxBooks = totalSlots >= OVERSEAS_CAMP_MIN_ACTIONS ? SEASON3_MAX_BOOKS : MAX_BOOKS
  const candidate: Player = {
    ...player,
    attrs: { ...player.attrs },
    ceilings: { ...player.ceilings },
    attrBreakthroughCounts: player.attrBreakthroughCounts && { ...player.attrBreakthroughCounts },
    attrBreakthroughBonus: player.attrBreakthroughBonus && { ...player.attrBreakthroughBonus },
    positions: { ...player.positions },
    detailedPositions: player.detailedPositions && { ...player.detailedPositions },
    baseDetailedPositions: player.baseDetailedPositions && { ...player.baseDetailedPositions },
    personality: { ...player.personality },
    baseAttrs: { ...player.baseAttrs },
    basePositions: { ...player.basePositions },
    basePersonality: { ...player.basePersonality },
    history: player.history?.map(entry => ({ ...entry, gains: entry.gains && { ...entry.gains } })),
    skills: [...player.skills],
    skillTiers: player.skillTiers && { ...player.skillTiers },
    version: player.version + 1,
  }
  return {
    scheduleVersion: 1,
    hiddenCeilingVersion: 2,
    scheduleSeed: seed,
    playerId: player.id,
    seed,
    ...(books?.length ? { books: books.slice(0, maxBooks) } : {}),
    candidate,
    facilityLevels: { ...levels },
    facilityStageVersion: FACILITY_STAGE_VERSION,
    academyLevel: levels.academy,
    stadiumLevel: levels.stadium,
    baseVersion: player.version,
    actionsTotal: totalSlots,
    action: 0,
    fatigue: 0,
    energy: Math.max(0, Math.min(100, player.energy ?? 100)),
    routeId: null,
    routePoints: 0,
    flags: [],
    eventCounts: {},
    lastEventAction: {},
    trained: {},
    trainedSinceEvent: {},
    focusHistory: [],
    pendingEventId: null,
    pendingEventAction: null,
    log: [
      {
        action: 0,
        week: 1,
        kind: 'system',
        title: '开始新一轮培养',
        text: `从原始属性开始培养。本轮 ${totalDays} 天，每天上午和下午各练一次；每周一上午交流赛，周五上午队内比赛、下午恢复${totalSlots >= OVERSEAS_CAMP_MIN_ACTIONS ? `；第 3 周非比赛日（周二至周四、周六至周日）为国外特训，常规训练属性成长 ×${OVERSEAS_CAMP_MULTIPLIER}` : ''}。结束后产出一张新卡进入库存，和之前的卡互不影响。基础上限 1500，奖励/技能可把上限推到 2000。`,
      },
    ],
    completed: false,
    startedAt: Date.now(),
  }
}

export function candidateIsGk(session: TrainingSession): boolean {
  return isGoalkeeper(session.candidate)
}

function actionRng(session: TrainingSession, nextAction: number, label: string) {
  return derivedRng(session.seed, 'training-action', session.playerId, nextAction, label)
}

const FACILITY_CATEGORY: Record<AttrKey, 'medical' | 'academy' | 'psychology' | 'tactics'> = {
  acceleration: 'medical', speed: 'medical', agility: 'medical', strength: 'medical', endurance: 'medical',
  passing: 'academy', firstTouch: 'academy', dribbling: 'academy', shooting: 'academy', tackling: 'academy', heading: 'academy', reflexes: 'academy', handling: 'academy', rushing: 'academy', oneOnOne: 'academy',
  teamwork: 'psychology', composure: 'psychology', decisions: 'psychology',
  vision: 'tactics', anticipation: 'tactics', offBall: 'tactics', defPos: 'tactics',
}

const FACILITY_IDS: FacilityId[] = ['stadium', 'academy', 'medical', 'shop', 'sponsor', 'psychology', 'tactics']

/** 旧培养快照存的是 1–5 级，就地换成阶段，保留原有等级与满级加成。 */
function stageSnapshot(session: TrainingSession): TrainingSession['facilityLevels'] {
  const levels = session.facilityLevels
  if (!levels) return undefined
  if ((session.facilityStageVersion ?? 1) < 3) {
    for (const id of FACILITY_IDS) {
      if (id === 'psychology' || id === 'tactics') continue
      const value = levels[id]
      const legacy = Number.isInteger(value) && (value as number) >= 1 && (value as number) <= MAX_FACILITY_LEVEL ? (value as number) : 1
      levels[id] = Math.min(MAX_FACILITY_STAGE, legacy * STAGES_PER_LEVEL)
    }
    // 旧培养快照里的商店/赞助商同时包含培养加成，拆出来以后由新设施继承。
    levels.psychology ??= levels.shop
    levels.tactics ??= levels.sponsor
    session.facilityStageVersion = FACILITY_STAGE_VERSION
  } else if (session.facilityStageVersion !== FACILITY_STAGE_VERSION) {
    session.facilityStageVersion = FACILITY_STAGE_VERSION
  }
  return levels
}

export type FacilityRolls = { stadium: number; category: number }

/**
 * 设施提供的成长加成。阶段 1–5 依次有 20%/40%/60%/80%/100% 的概率触发，
 * 因此没触发时这次行动就没有建筑加成；等级决定加成数值。
 */
export function facilityGrowthBonus(session: TrainingSession, key: AttrKey, rolls?: FacilityRolls): number {
  const levels = stageSnapshot(session)
  if (!levels) return 0 // Old in-progress saves have no facility snapshot.
  const category = FACILITY_CATEGORY[key]
  const roll = (id: FacilityId, slot: keyof FacilityRolls): number => rolls
    ? rolls[slot]
    : derivedRng(session.seed, 'facility-bonus', session.playerId, session.action + 1, key, id).float()
  const stadiumStage = levels.stadium
  const categoryStage = levels[category]
  // 旧课程快照里可能没有新增设施：那种情况只算球场。
  if (stadiumStage === undefined) return 0
  const stadium = roll('stadium', 'stadium') < facilityStageChance(stadiumStage) ? STADIUM_BONUS_PER_LEVEL * facilityLevel(stadiumStage) : 0
  if (categoryStage === undefined) return stadium
  const bonus = roll(category, 'category') < facilityStageChance(categoryStage) ? CATEGORY_BONUS_PER_LEVEL * facilityLevel(categoryStage) : 0
  return stadium + bonus
}

/**
 * 每名队友/陪练给每个正成长属性额外加多少点：取这轮开始时七座设施里**最低的等级**——
 * 没全到 2 级是 1 点，全到 2 级后 2 点，全到 3 级后 3 点……全满级 5 点。
 * 旧课程没有设施快照，仍按原来的 2 点。
 */
export function partnerBonusPerMate(session: TrainingSession): number {
  const levels = stageSnapshot(session)
  if (!levels) return 2
  const lowest = Math.min(...FACILITY_IDS.map((id) => (levels[id] === undefined ? 1 : facilityLevel(levels[id]!))))
  return Math.max(1, Math.min(MAX_FACILITY_LEVEL, lowest))
}

function trainingCeilings(session: TrainingSession): Player['ceilings'] {
  // 奖杯是俱乐部实时加成，不写进球员个人 ceilings；旧培养/新培养统一走这里。
  return effectiveTrainingCeilings(session)
}

// Authored gains are already in storage units. The facility bonus replaces the
// old academy percentage multiplier and is added only to requested growth.
function facilityGains(session: TrainingSession, gains: Partial<Record<AttrKey, number>>): Partial<Record<AttrKey, number>> {
  const gk = candidateIsGk(session)
  // 旧课程仍按隐藏属性 20 上限换算；新培养的隐藏上限是 40，设施加成同比放大，
  // 否则满级设施对副属性只相当于主属性的 1/2 效率。
  const hiddenMax = (session.hiddenCeilingVersion ?? 0) >= 1 ? HIDDEN_ATTR_HARD_MAX : HIDDEN_ATTR_MAX
  return Object.fromEntries((Object.entries(gains) as [AttrKey, number][]).map(([key, value]) =>
    [key, value > 0 ? value + facilityGrowthBonus(session, key) * (isMainAttr(key, gk) ? 1 : hiddenMax / MAIN_ATTR_MAX) : value]))
}

function applyPlannedTrainingGains(session: TrainingSession, gains: Partial<Record<AttrKey, number>>) {
  return applyGains(session.candidate.attrs, trainingCeilings(session), CA_MAX, gains, candidateIsGk(session))
}

function applyTrainingGains(session: TrainingSession, gains: Partial<Record<AttrKey, number>>) {
  const gk = candidateIsGk(session)
  const adjusted = (session.hiddenCeilingVersion ?? 0) >= 1
    ? Object.fromEntries((Object.entries(gains) as [AttrKey, number][]).map(([key, gain]) =>
      [key, trainingGainAfterCaps(key, session.candidate.attrs[key], gain, gk)]))
    : gains
  return applyPlannedTrainingGains(session, adjusted)
}

function moodGains(session: TrainingSession, gains: Partial<Record<AttrKey, number>>, action: number) {
  if (!trainingLowMood(session, action)) return gains
  return Object.fromEntries((Object.entries(gains) as [AttrKey, number][]).map(([key, value]) => [key, value > 0 ? value * 0.5 : value]))
}

/** 国外特训仅放大常规训练属性成长（×3），事件、导师复盘与比赛日不受影响。 */
function campGains(session: TrainingSession, gains: Partial<Record<AttrKey, number>>, action: number, kind: string) {
  if (kind === 'match' || !isOverseasCampAction(session, action)) return gains
  return Object.fromEntries((Object.entries(gains) as [AttrKey, number][]).map(([key, value]) => [key, value > 0 ? value * OVERSEAS_CAMP_MULTIPLIER : value]))
}

/** 培养品质的倍数：只乘主属性/隐藏属性的基础值，不乘建筑和队友加成。 */
const QUALITY_MULTIPLIER = { failure: 0, plain: 0.7, success: 1, great: 1.3, perfect: 1.6 } as const
/** 体力（100 − 已消耗的疲劳）达到这个值就不会出“一般”；低于它，每低一点“一般”的概率就升一点。 */
export const PLAIN_FREE_STAMINA = 60
/** “一般”的概率上限：体力 30 以下不再继续升高，把余量让给“失败”。 */
export const PLAIN_MAX_CHANCE = 0.4
/** 大成功、完美成功的概率；体力 30 及以下直接关掉。 */
export const GREAT_CHANCE = 0.08
export const PERFECT_CHANCE = 0.01
/** 消耗点数与基础品质概率；界面和结算共用。 */
export const TRAINING_POINT_TIERS = [
  { points: 0, great: GREAT_CHANCE, perfect: PERFECT_CHANCE },
  { points: 10, great: 0.12, perfect: 0.02 },
  { points: 20, great: 0.16, perfect: 0.03 },
  { points: 30, great: 0.20, perfect: 0.05 },
] as const
/** 体力 30 及以下不再有大成功/完美，并开始出现“失败”（不涨属性）。 */
export const FAILURE_STAMINA = 30
/** 刚好 30 体力时的失败概率。 */
export const FAILURE_BASE_CHANCE = 0.05
/** 体力 0 时的失败概率。 */
export const FAILURE_MAX_CHANCE = 0.5
/** 主属性的基础值每次在 ±10% 内浮动（隐藏属性不浮动）。 */
export const GAIN_SPREAD = 0.1

/** 这个体力下出“一般”的概率：≥ 60 为 0，往下线性升到 30 体力时的 40%，之后不再升高。 */
export function plainChance(stamina: number): number {
  if (!(stamina < PLAIN_FREE_STAMINA)) return 0
  return Math.min(PLAIN_MAX_CHANCE, (PLAIN_FREE_STAMINA - Math.max(0, stamina)) / PLAIN_FREE_STAMINA * PLAIN_MAX_CHANCE)
}

/** 这个体力下出“失败”的概率：≥ 30 为 0，30 体力 5%，线性升到 0 体力时的 50%。 */
export function failureChance(stamina: number): number {
  if (!(stamina <= FAILURE_STAMINA)) return 0
  const low = (FAILURE_STAMINA - Math.max(0, stamina)) / FAILURE_STAMINA
  return Math.min(FAILURE_MAX_CHANCE, FAILURE_BASE_CHANCE + (FAILURE_MAX_CHANCE - FAILURE_BASE_CHANCE) * low)
}

/** 品质概率：点数与悟性只挤占普通成功，体力 30 及以下不触发大成功/完美。 */
export function trainingQualityChances(session: Pick<TrainingSession, 'candidate' | 'fatigue' | 'qualityBonusPoints' | 'legendCoachClubId'>, stamina = 100 - session.fatigue, activityId?: TrainingActivityId): { failure: number; plain: number; success: number; great: number; perfect: number } {
  const failure = failureChance(stamina)
  const plain = plainChance(stamina)
  const tier = TRAINING_POINT_TIERS.find((item) => item.points === (session.qualityBonusPoints ?? 0)) ?? TRAINING_POINT_TIERS[0]
  const fastLearner = legendValue(session.candidate, 'lg_fast_learner', 0.05)
  const great = stamina > FAILURE_STAMINA ? tier.great + fastLearner : 0
  const basePerfect = stamina > FAILURE_STAMINA ? tier.perfect + fastLearner : 0
  const coachBonus = stamina >= PLAIN_FREE_STAMINA ? legendCoachTrainingSkill(session, activityId)?.perfectBonus ?? 0 : 0
  const perfect = basePerfect + Math.min(coachBonus, Math.max(0, 0.15 - basePerfect))
  return { failure, plain, success: 1 - failure - plain - great - perfect, great, perfect }
}

/** 同一球员的同一行动只掷一个确定性骰子，换课程不能重抽。 */
export function trainingQuality(session: TrainingSession, activityId?: TrainingActivityId): { label: string; multiplier: number } {
  const roll = derivedRng(session.seed, 'training-quality', session.playerId, session.action + 1).float()
  const { failure, plain, great, perfect } = trainingQualityChances(session, undefined, activityId)
  if (roll < failure) return { label: '失败', multiplier: QUALITY_MULTIPLIER.failure }
  if (roll >= 1 - perfect) return { label: '完美成功', multiplier: QUALITY_MULTIPLIER.perfect }
  if (roll >= 1 - perfect - great) return { label: '大成功', multiplier: QUALITY_MULTIPLIER.great }
  if (roll < failure + plain) return { label: '一般', multiplier: QUALITY_MULTIPLIER.plain }
  return { label: '成功', multiplier: QUALITY_MULTIPLIER.success }
}

/**
 * 主属性基础值的浮动系数（0.9–1.1）。由培养种子、第几次行动和属性决定：
 * 预览和实际结算一致，换课程也不能重抽。
 */
function gainSpread(session: TrainingSession, key: AttrKey): number {
  const roll = derivedRng(session.seed, 'training-gain-spread', session.playerId, session.action + 1, key).float()
  return 1 + (roll * 2 - 1) * GAIN_SPREAD
}

/** 当前体力下的期望品质倍率（综合失败 ×0、一般 ×0.7、成功 ×1、大成功 ×1.3、完美 ×1.6 与球员天赋）。 */
export function expectedQualityMultiplier(session: TrainingSession, stamina = 100 - session.fatigue): number {
  const { plain, success, great, perfect } = trainingQualityChances(session, stamina)
  return (
    plain * QUALITY_MULTIPLIER.plain +
    success * QUALITY_MULTIPLIER.success +
    great * QUALITY_MULTIPLIER.great +
    perfect * QUALITY_MULTIPLIER.perfect
  )
}

export function trainingFatigueCost(session: TrainingSession, base: number): number {
  return Math.max(0, Math.round(base * (1 - legendValue(session.candidate, 'lg_iron_constitution', 0.2))))
}

function legendGrowthMultiplier(session: TrainingSession, key: AttrKey, kind: string): number {
  const candidate = session.candidate
  let multiplier = 1
  if (kind === 'drill') multiplier += legendValue(candidate, 'lg_drill_master', 0.12)
  if (kind === 'match') multiplier += legendValue(candidate, 'lg_match_ready', 0.25)
  if ((['acceleration', 'speed', 'agility', 'strength'] as AttrKey[]).includes(key)) multiplier += legendValue(candidate, 'lg_physical_gift', 0.2)
  if ((['passing', 'shooting', 'dribbling', 'firstTouch'] as AttrKey[]).includes(key)) multiplier += legendValue(candidate, 'lg_technical_gift', 0.2)
  return multiplier
}

function actionGains(session: TrainingSession, gains: Partial<Record<AttrKey, number>>, multiplier: number, teammates: number, kind = 'other', activityId?: TrainingActivityId) {
  // 失败：这次行动没有任何属性成长（队友、设施、心情加成也一并免谈）。
  if (!(multiplier > 0)) return applyTrainingGains(session, {})
  const gk = candidateIsGk(session)
  const scaled = scaleAuthoredGains(gains, gk)
  const coach = legendCoachTrainingSkill(session, activityId)
  // 教练与原有成长倍率加算；不乘设施、陪练或事件收益。
  const withTeam = Object.fromEntries((Object.entries(scaled) as [AttrKey, number][]).map(([key, value]) =>
    [key, value > 0 ? value * (isMainAttr(key, gk) ? gainSpread(session, key) : 1) * multiplier * (legendGrowthMultiplier(session, key, kind) + (coach?.attrs.includes(key) ? coach.growth : 0)) + partnerBonusPerMate(session) * teammates * attrMax(key, gk) / MAIN_ATTR_MAX : value]))
  return applyTrainingGains(session, campGains(session, moodGains(session, facilityGains(session, withTeam), session.action + 1), session.action + 1, kind))
}

/** 站在“恢复”上的每名陪练额外恢复的训练体力（比练其他项目时每人带来的成长更大一些）。 */
export const REST_PARTNER_RECOVERY = 4

/**
 * 这次行动有几名陪练站在所选项目上。日历课程里 6 名陪练每个时段随机分到各个选项，
 * 选了哪个选项才拿哪个选项上的人；旧课程没有日历，仍然全员加成。
 */
export function partnersAt(session: TrainingSession, request: TrainingRequest): number {
  const total = session.partnerIds?.length ?? 0
  if (!total) return 0
  if (session.scheduleVersion !== 1) return total
  if (request.kind !== 'activity') return 0
  return partnerAssignment(session)[request.activityId]?.length ?? 0
}

/**
 * 预览：hideQuality 为 true 时按“成功”档算成长，不泄露这一次掷出的品质（界面在执行后才揭晓）。
 * 真正结算始终不传它。
 */
export function planTraining(session: TrainingSession, request: TrainingRequest, mentor?: Player, teammateCount = 0, hideQuality = false): TrainingPlan {
  const before = caOf(session.candidate.attrs, candidateIsGk(session))
  if (request.kind === 'inherit' || (request.kind === 'activity' && request.activityId === 'inherit')) return emptyPlan('技能学习', '技能传承已合并至交流赛后的技能学习。', before)
  if (session.scheduleVersion === 1) {
    if (session.completed || session.action >= trainingActionsTotal(session)) return emptyPlan('课程', '本轮培养已经结束。', before)
    if (session.pendingEventId) return emptyPlan('课程', '请先处理当前事件。', before)
    if (request.kind !== 'activity') return emptyPlan('课程', '请选择当前时段提供的课程。', before)
    const activity = trainingOptions(session).find(item => item.id === request.activityId)
    if (!activity) return emptyPlan('课程', '当前时段没有提供该课程。', before)
    const legacy: TrainingRequest | undefined = activity.id === 'position' ? { kind: 'position', position: request.position!, detailed: request.detailed } :
      activity.id === 'prevention' || activity.id === 'resilience' ? { kind: 'protection', focus: activity.id } :
      activity.id === 'rest' ? { kind: 'rest' } : activity.id === 'mentor' ? { kind: 'mentor' } :
      activity.id === 'match' || activity.id === 'exchange' ? { kind: 'match' } : undefined
    if (legacy) {
      const plan = planLegacyTraining(session, legacy, mentor, teammateCount, hideQuality)
      return { ...plan, label: activity.label, text: activity.desc, ...(activity.noRecovery ? { fatigue: 0, note: undefined } : {}) }
    }
    const cost = trainingFatigueCost(session, activity.cost!)
    if (session.fatigue + cost > 100) return emptyPlan(activity.label, `训练体力不足，需要 ${cost} 点，请先休息。`, before)
    const quality = hideQuality ? { label: '成功', multiplier: QUALITY_MULTIPLIER.success } : trainingQuality(session, activity.id)
    const gains = candidateIsGk(session) ? activity.goalkeeperGains ?? activity.gains! : activity.gains!
    const result = actionGains(session, gains, quality.multiplier, teammateCount, 'other', activity.id)
    return { kind: 'activity', label: activity.label, text: activity.desc, gains: result.actual, fatigue: cost, energyCost: 0, error: false, quality, caBefore: result.caBefore, caAfter: result.caAfter, scale: result.scale, cappedByCeiling: result.cappedByCeiling, cappedMain: result.cappedMain, cappedHidden: result.cappedHidden, cappedByPa: result.cappedByPa, note: ceilingCapNote(result) }
  }
  if (request.kind === 'activity') return emptyPlan('培养', '旧课程不支持日历项目。', before)
  return planLegacyTraining(session, request, mentor, teammateCount, hideQuality)
}

const MATCH_POSITION_FOCUS: Record<Position, readonly AttrKey[]> = {
  GK: ['reflexes', 'handling', 'oneOnOne', 'composure', 'rushing', 'passing'],
  CB: ['tackling', 'strength', 'speed', 'acceleration'],
  W: ['dribbling', 'acceleration', 'speed', 'passing'],
  CM: ['passing', 'tackling', 'dribbling', 'acceleration'],
  ST: ['shooting', 'acceleration', 'speed', 'strength'],
}

function calendarMatchIndex(session: TrainingSession): number {
  const date = trainingDate(session.action + 1)
  return (date.week - 1) * 2 + (date.day === 5 ? 1 : 0)
}

function calendarMatchFocus(session: TrainingSession): [AttrKey, AttrKey] {
  const gk = candidateIsGk(session)
  const savedRole = session.matchRole && ROLES[session.matchRole]
  const role = savedRole && (savedRole.position === 'GK') === gk ? savedRole : undefined
  const positions: Position[] = ['CB', 'W', 'CM', 'ST']
  const position = gk ? 'GK' : role?.position ?? positions.sort((a, b) => session.candidate.positions[b] - session.candidate.positions[a])[0]
  const main = mainAttrsFor(gk)
  const roleFocus = main.filter(key => (role?.weights[key] ?? 0) > 0).sort((a, b) => (role?.weights[b] ?? 0) - (role?.weights[a] ?? 0))
  const pool = [...new Set([...roleFocus, ...MATCH_POSITION_FOCUS[position]])].slice(0, gk ? 6 : 4)
  const matchIndex = calendarMatchIndex(session)
  return [pool[matchIndex * 2 % pool.length], pool[(matchIndex * 2 + 1) % pool.length]]
}

/** 每场固定比赛在团队合作之外轮换练习的副属性，避免所有比赛都只堆团队合作。 */
const MATCH_HIDDEN_ROTATION: readonly AttrKey[] = ['teamwork', 'anticipation', 'composure', 'offBall', 'firstTouch', 'endurance', 'decisions']
/** 门将固定比赛的副属性轮换池：只落在门将相关的防守/指挥/心理维度，不混入外场专属属性。 */
const GK_MATCH_HIDDEN_ROTATION: readonly AttrKey[] = ['teamwork', 'anticipation', 'defPos', 'decisions']

function planLegacyTraining(session: TrainingSession, request: Exclude<TrainingRequest, { kind: 'activity' }>, mentor?: Player, teammateCount = 0, hideQuality = false): TrainingPlan {
  const nextAction = session.action + 1
  const isGk = candidateIsGk(session)
  const before = caOf(session.candidate.attrs, isGk)
  const requestedCost = request.kind === 'drill' ? 12 : request.kind === 'combo' ? 16 : request.kind === 'match' ? 25 :
    request.kind === 'position' || request.kind === 'protection' || request.kind === 'inherit' ? 8 : 0
  // 新课程里的交流赛和队内比赛是必须参加的，不消耗训练体力；作为交换，周五下午的休整不恢复体力。
  const cost = session.scheduleVersion === 1 && request.kind === 'match' ? 0 : trainingFatigueCost(session, requestedCost)
  if (session.fatigue + cost > 100) return emptyPlan('训练体力不足', `训练体力不足，需要 ${cost} 点，请先休息。`, before)
  if (request.kind === 'drill') {
    const attr = request.attr
    if (!ALL_ATTRIBUTES.includes(attr)) return emptyPlan('专项训练', '无效的训练属性。', before)
    if (!isGk && (attr === 'reflexes' || attr === 'handling' || attr === 'rushing' || attr === 'oneOnOne')) {
      return emptyPlan('专项训练', '外场球员不能训练门将专属属性。', before)
    }
    if (!isMainAttr(attr, isGk)) {
      return emptyPlan('专项训练', `${attrLabel(attr)} 暂不支持专项训练，可通过事件、配合或测验成长。`, before)
    }
    const rng = actionRng(session, nextAction, `drill-${attr}`)
    const professionalism = session.candidate.personality.professionalism
    const mainGain = 1 + rng.int(2)
    const ceilings = trainingCeilings(session)
    const relatedOptions = RELATED_ATTRS[attr].filter(
      (key) => (isGk || !['reflexes', 'handling', 'rushing', 'oneOnOne'].includes(key)) && session.candidate.attrs[key] < ceilings[key],
    )
    const related = relatedOptions.length > 0 && rng.chance(0.55 + professionalism / 500) ? rng.pick(relatedOptions) : null
    const gains: Partial<Record<AttrKey, number>> = { [attr]: mainGain }
    if (related) gains[related] = 1
    const quality = hideQuality ? { label: '成功', multiplier: QUALITY_MULTIPLIER.success } : trainingQuality(session)
    const result = actionGains(session, gains, quality.multiplier, teammateCount, 'drill')
    const fatigue = trainingFatigueCost(session, 12)
    const noteParts: string[] = []
    const capHint = ceilingCapNote(result)
    if (capHint) noteParts.push(capHint)
    if (related) noteParts.push(`相关属性：${attrLabel(related)}`)
    return {
      kind: 'drill',
      label: `专项训练 · ${attrLabel(attr)}`,
      text: `重点练习${attrLabel(attr)}。${ATTR_META[attr].desc}。`,
      gains: result.actual,
      fatigue,
      energyCost: 0,
      error: false,
      quality,
      caBefore: result.caBefore,
      caAfter: result.caAfter,
      scale: result.scale,
      cappedByCeiling: result.cappedByCeiling,
      cappedMain: result.cappedMain,
      cappedHidden: result.cappedHidden,
      cappedByPa: result.cappedByPa,
      note: noteParts.join('；'),
    }
  }
  if (request.kind === 'combo') {
    if (request.focus !== 'attack' && request.focus !== 'defense') return emptyPlan('配合训练', '无效的配合方向。', before)
    const rng = actionRng(session, nextAction, `combo-${request.focus}`)
    const attack = request.focus === 'attack'
    const pool = attack ? ['passing', 'firstTouch', 'offBall', 'teamwork'] : ['defPos', 'tackling', 'anticipation', 'teamwork']
    const first = pool[0] as AttrKey
    const second = pool[1] as AttrKey
    const third = pool[3] as AttrKey
    const gains: Partial<Record<AttrKey, number>> = {
      [first]: 0.5 + rng.int(2) * 0.5,
      [second]: 0.5 + rng.int(2) * 0.5,
      [third]: 0.5,
    }
    const quality = hideQuality ? { label: '成功', multiplier: QUALITY_MULTIPLIER.success } : trainingQuality(session)
    const result = actionGains(session, gains, quality.multiplier, teammateCount, 'combo')
    return {
      kind: 'combo',
      label: attack ? '配合训练 · 进攻' : '配合训练 · 防守',
      text: attack ? '短传、接应、跑位与团队合作同步练习。' : '站位、抢断、预判与补位同步练习。',
      gains: result.actual,
      fatigue: trainingFatigueCost(session, 16),
      energyCost: 0,
      error: false,
      quality,
      caBefore: result.caBefore,
      caAfter: result.caAfter,
      scale: result.scale,
      cappedByCeiling: result.cappedByCeiling,
      cappedMain: result.cappedMain,
      cappedHidden: result.cappedHidden,
      cappedByPa: result.cappedByPa,
      note: ceilingCapNote(result),
    }
  }
  if (request.kind === 'match') {
    const key: AttrKey = isGk ? 'reflexes' : 'speed'
    const focus = session.scheduleVersion === 1 ? calendarMatchFocus(session) : ['passing', key] as const
    const rotation = (isGk ? GK_MATCH_HIDDEN_ROTATION : MATCH_HIDDEN_ROTATION).filter(item => !isMainAttr(item, isGk))
    const hiddenFocus = session.scheduleVersion === 1 ? rotation[calendarMatchIndex(session) % rotation.length] : 'teamwork'
    const gains: Partial<Record<AttrKey, number>> = { [focus[0]]: 2, [focus[1]]: 2, teamwork: hiddenFocus === 'teamwork' ? 1 : 0.5 }
    if (hiddenFocus !== 'teamwork') gains[hiddenFocus] = (gains[hiddenFocus] ?? 0) + 0.5
    const quality = hideQuality ? { label: '成功', multiplier: QUALITY_MULTIPLIER.success } : trainingQuality(session)
    const result = actionGains(session, gains, quality.multiplier, teammateCount, 'match')
    const hiddenText = hiddenFocus === 'teamwork' ? '团队合作' : `团队合作与${attrLabel(hiddenFocus)}`
    return {
      kind: 'match', label: '队内比赛', text: `按位置与职责练习${attrLabel(focus[0])}、${attrLabel(focus[1])}，并练习${hiddenText}。`,
      gains: result.actual, fatigue: cost, energyCost: 0, error: false, quality,
      caBefore: result.caBefore, caAfter: result.caAfter, scale: result.scale,
      cappedByCeiling: result.cappedByCeiling, cappedMain: result.cappedMain, cappedHidden: result.cappedHidden, cappedByPa: result.cappedByPa,
      note: ceilingCapNote(result),
    }
  }
  if (request.kind === 'position') {
    const player = session.candidate
    const pos = request.position
    if ((!isDetailedPosition(pos) && !['CB', 'W', 'CM', 'ST'].includes(pos)) || (request.detailed && !isDetailedPosition(pos))) return emptyPlan('位置训练', '无效的位置。', before)
    if (!isGk && pos === 'GK') return emptyPlan('位置训练', '外场球员不能转职门将。', before)
    if (isGk && pos !== 'GK') return emptyPlan('位置训练', '首版门将不能转职外场。', before)
    if (trainingPositionValue(player, pos, request.detailed) >= 100) return emptyPlan('位置训练', `${pos} 熟练度已达 100。`, before)
    const rng = actionRng(session, nextAction, `position-${pos}`)
    const adaptability = player.personality.adaptability
    const current = trainingPositionValue(player, pos, request.detailed)
    const amount = current <= 0 ? 35 + adaptability * 0.15 : 6 + adaptability / 18 + rng.int(3)
    return {
      kind: 'position',
      label: `位置训练 · ${pos}`,
      text: current <= 0 ? `从零学习 ${pos} 的基本站位与任务。` : `提高 ${pos} 的熟练度，减少比赛中的属性折损。`,
      gains: {},
      fatigue: 8,
      energyCost: 0,
      error: false,
      caBefore: before,
      caAfter: before,
      scale: 1,
      cappedByCeiling: false,
      cappedByPa: false,
      note: `熟练度 ${Math.round(current)} → ${Math.min(100, Math.round(current + amount))}`,
    }
  }
  if (request.kind === 'protection') {
    if (request.focus !== 'prevention' && request.focus !== 'resilience') return emptyPlan('伤病防护', '无效的防护方向。', before)
    const skill: SkillId = request.focus === 'prevention' ? 'injury_prevention' : 'injury_resilience'
    if (!canLearnSkill(session.candidate.skills, skill)) {
      return emptyPlan('伤病防护', session.candidate.skills.includes(skill) ? '技能已掌握。' : '辅助技能槽已满。', before)
    }
    return { kind: 'protection', label: `伤病防护 · ${SKILLS[skill].name}`, text: `学习${SKILLS[skill].name}。`, gains: {}, fatigue: 8, energyCost: 0, error: false, caBefore: before, caAfter: before, scale: 1, cappedByCeiling: false, cappedByPa: false }
  }
  if (request.kind === 'rest') {
    // 站在恢复上的陪练：每人多恢复一点训练体力。
    const recovery = (30 + REST_PARTNER_RECOVERY * teammateCount) * (1 + legendValue(session.candidate, 'lg_recovery_pro', 0.3))
    return {
      kind: 'rest',
      label: '休息',
      text: '主动恢复，降低培养期疲劳。',
      gains: {},
      fatigue: -recovery,
      energyCost: 0,
      error: false,
      caBefore: before,
      caAfter: before,
      scale: 1,
      cappedByCeiling: false,
      cappedByPa: false,
      note: `疲劳 ${Math.round(session.fatigue)} → ${Math.round(Math.max(0, session.fatigue - recovery))}`,
    }
  }
  if (request.kind !== 'mentor') return emptyPlan('培养', '无效的培养行动。', before)
  return {
    kind: 'mentor',
    label: '导师活动',
    text: '与导师交流，保证触发一次当前可用事件。',
    gains: {},
    fatigue: -5,
    energyCost: 0,
    error: false,
    caBefore: before,
    caAfter: before,
    scale: 1,
    cappedByCeiling: false,
    cappedByPa: false,
    note: eligibleEventCount(session) > 0 ? '当前有可用事件，将优先触发路线/主线事件' : '当前没有特殊事件，会做一次基础复盘',
  }
}

function emptyPlan(label: string, text: string, ca: number): TrainingPlan {
  return {
    kind: 'drill',
    label,
    text,
    gains: {},
    fatigue: 0,
    energyCost: 0,
    error: false,
    caBefore: ca,
    caAfter: ca,
    scale: 1,
    cappedByCeiling: false,
    cappedByPa: false,
    invalid: true,
    note: text,
  }
}

const GUARANTEED_EVENTS = EVENTS.filter((event) => event.mainline || event.trigger.latestAction !== undefined)

function isEventEligible(session: TrainingSession, event: EventDef, action: number, isGk: boolean): boolean {
  const trigger = event.trigger
  if (event.once !== false) {
    if (session.flags.includes(event.id)) return false
  } else {
    const last = session.lastEventAction[event.id]
    if (last !== undefined && action - last <= (event.cooldown ?? 0)) return false
  }
  if (event.maxTimes !== undefined && (session.eventCounts[event.id] ?? 0) >= event.maxTimes) return false
  if (event.mutex?.some((id) => session.flags.includes(id))) return false
  const minAction = event.id === 'main_graduation' ? trainingActionsTotal(session) : trigger.minAction
  const maxAction = event.id === 'main_graduation' ? trainingActionsTotal(session) : trigger.maxAction
  if (minAction !== undefined && action < minAction) return false
  if (maxAction !== undefined && action > maxAction) return false
  if (trigger.minFatigue !== undefined && session.fatigue < trigger.minFatigue) return false
  if (trigger.playerCategory === 'gk' && !isGk) return false
  if (trigger.playerCategory === 'field' && isGk) return false
  if (trigger.playerCategory === undefined && event.id === 'train_gk' && !isGk) return false
  if (trigger.route && session.routeId !== trigger.route) return false
  if (trigger.noRoute && session.routeId !== null) return false
  if (trigger.routeMin !== undefined) {
    if (!session.routeId || session.routePoints < trigger.routeMin) return false
  }
  if (trigger.flag && !session.flags.includes(trigger.flag)) return false
  if (trigger.prior && !trigger.prior.every((id) => session.flags.includes(id))) return false
  if (trigger.minAttrs) {
    for (const [key, value] of Object.entries(trigger.minAttrs) as [AttrKey, number][]) {
      if (attrRating(key, session.candidate.attrs[key], isGk) < value) return false
    }
  }
  if (trigger.trained) {
    for (const [key, value] of Object.entries(trigger.trained) as [AttrKey, number][]) {
      if ((session.trained[key] ?? 0) < value) return false
    }
  }
  if (trigger.trainedAny) {
    const entries = Object.entries(trigger.trainedAny) as [AttrKey, number][]
    if (!entries.some(([key, value]) => (session.trained[key] ?? 0) >= value)) return false
  }
  if (trigger.trainedSince) {
    for (const [key, value] of Object.entries(trigger.trainedSince) as [AttrKey, number][]) {
      if ((session.trainedSinceEvent[key] ?? 0) < value) return false
    }
  }
  if (trigger.trainedSinceAny) {
    const entries = Object.entries(trigger.trainedSinceAny) as [AttrKey, number][]
    if (!entries.some(([key, value]) => (session.trainedSinceEvent[key] ?? 0) >= value)) return false
  }
  return true
}

export function eligibleEvents(session: TrainingSession, action = session.action): EventDef[] {
  const isGk = candidateIsGk(session)
  return EVENTS.filter((event) => isEventEligible(session, event, action, isGk))
}

export function eligibleEventCount(session: TrainingSession, action = session.action): number {
  return eligibleEvents(session, action).length
}

function chainTrainScore(session: TrainingSession, chain: string | undefined): number {
  const t = session.trained
  switch (chain) {
    case 'passing': return (t.passing ?? 0) + (t.vision ?? 0) * 0.5
    case 'defending': return (t.tackling ?? 0) + (t.defPos ?? 0)
    case 'finishing': return (t.shooting ?? 0) + (t.offBall ?? 0) * 0.5
    case 'wing': return (t.dribbling ?? 0) + (t.acceleration ?? 0) * 0.35 + (t.speed ?? 0) * 0.35
    case 'aerial': return (t.heading ?? 0) * 1.4 + (t.strength ?? 0)
    case 'goalkeeping': return (t.reflexes ?? 0) + (t.handling ?? 0) + (t.rushing ?? 0) + (t.oneOnOne ?? 0)
    default: return 0
  }
}

export function guaranteedEvent(session: TrainingSession, action = session.action): EventDef | null {
  const isGk = candidateIsGk(session)
  const total = trainingActionsTotal(session)
  let bestOverdue: EventDef | null = null
  for (const event of GUARANTEED_EVENTS) {
    if (!isEventEligible(session, event, action, isGk)) continue
    if (event.mainline && (event.id === 'main_graduation' ? total : event.trigger.minAction) === action) return event
    if (event.trigger.latestAction !== undefined && action >= event.trigger.latestAction) {
      const pCur = event.priority ?? 0
      const pBest = bestOverdue?.priority ?? 0
      const sCur = event.stage ?? 0
      const sBest = bestOverdue?.stage ?? 0
      if (
        !bestOverdue
        || pCur > pBest
        || (pCur === pBest && sCur > sBest)
        || (pCur === pBest && sCur === sBest && event.trigger.noRoute && bestOverdue.trigger.noRoute && chainTrainScore(session, event.chain) > chainTrainScore(session, bestOverdue.chain))
      ) {
        bestOverdue = event
      }
    }
  }
  return bestOverdue
}

/** 没有保底事件时，每次行动后出现事件的概率。保底事件（主线、路线入口等）仍是 100%。 */
export const EVENT_BASE_CHANCE = 0.1

export function pickEvent(session: TrainingSession, force = false): EventDef | null {
  const action = session.action
  const guaranteed = guaranteedEvent(session, action)
  if (guaranteed) return guaranteed
  if (!force && canTriggerLegendStarInherit(session)) {
    if (derivedRng(session.seed, 'legend-star-easter', session.playerId, action).float() < LEGEND_STAR_INHERIT_CHANCE) {
      const easter = legendStarInheritEventFor(session, action)
      if (easter) return easter
    }
  }
  if (!force && canTriggerLegendStarEvent(session)) {
    if (derivedRng(session.seed, 'legend-star-trigger', session.playerId, action).float() < LEGEND_STAR_EVENT_CHANCE) {
      const rainbow = legendStarEventFor(session, action)
      if (rainbow) return rainbow
    }
  }
  // 非强制触发时先掷 10% 概率骰子，再扫描普通事件池（无副作用且与先扫后掷完全等价）。
  if (!force && derivedRng(session.seed, 'event-trigger', session.playerId, action).float() >= EVENT_BASE_CHANCE) return null
  const eligible = eligibleEvents(session, action).filter((event) => !event.mainline)
  if (eligible.length === 0) return null
  if (force) {
    eligible.sort((a, b) => b.weight - a.weight)
    return eligible[0]
  }
  const rng = derivedRng(session.seed, 'event-select', session.playerId, action)
  return rng.weighted(eligible, eligible.map((event) => eventWeight(session, event)))
}

function eventWeight(session: TrainingSession, event: EventDef): number {
  if (!event.chain || !session.routeId) return event.weight
  return event.weight * (ROUTE_CHAIN[session.routeId] === event.chain ? 1.25 : 1)
}

export function eventChance(session: TrainingSession, action = session.action): number {
  const date = trainingDate(action)
  if (session.scheduleVersion === 1 && date.slot === '上午' && date.day === 1 && drawTrainingSkills(session).length) return 1
  if (guaranteedEvent(session, action)) return 1
  const baseP = eligibleEvents(session, action).some((event) => !event.mainline) ? EVENT_BASE_CHANCE : 0
  const starP = canTriggerLegendStarEvent(session) ? LEGEND_STAR_EVENT_CHANCE : 0
  return 1 - (1 - baseP) * (1 - starP)
}

export type PerformResult = {
  ok: boolean
  error?: string
  event?: EventDef | null
  completed: boolean
  exchange?: TrainingExchange
}

/** Applies a session action only; callers must simulate and persist calendar exchange results via trainingAction. */
export function performTrainingAction(session: TrainingSession, request: TrainingRequest, mentor?: Player, teammateCount = 0, options: { silent?: boolean; skillTeammates?: Player[] } = {}): PerformResult {
  if (session.completed) return { ok: false, error: '本轮培养已经结束', completed: true }
  if (session.pendingEventId) return { ok: false, error: '请先处理当前事件', completed: false }
  if (session.action >= trainingActionsTotal(session)) return { ok: false, error: '本轮培养的时段已用完', completed: true }
  const plan = planTraining(session, request, mentor, teammateCount)
  if (plan.invalid) return { ok: false, error: plan.note, completed: false }
  if (request.kind === 'activity') {
    const id = request.activityId
    if (id === 'position') {
      const pos = request.position!
      const current = trainingPositionValue(session.candidate, pos, request.detailed)
      const amount = current <= 0 ? 35 + session.candidate.personality.adaptability * 0.15 : 6 + session.candidate.personality.adaptability / 18 + actionRng(session, session.action + 1, `position-${pos}`).int(3)
      setTrainingPosition(session.candidate, pos, Math.min(100, current + amount), request.detailed)
      plan.text += ` 熟练度 ${Math.round(current)} → ${Math.round(Math.min(100, current + amount))}。`
    } else if (id === 'prevention' || id === 'resilience') {
      session.candidate.skills = [...session.candidate.skills, id === 'prevention' ? 'injury_prevention' : 'injury_resilience']
    }
    // 预览已经换算过软上限（主属性 1200+ / 隐藏属性 20+），落地不能再衰减一次。
    const result = applyPlannedTrainingGains(session, plan.gains)
    session.candidate.attrs = result.attrs
    for (const key of Object.keys(plan.gains) as AttrKey[]) {
      session.trained[key] = (session.trained[key] ?? 0) + 1
      session.trainedSinceEvent[key] = (session.trainedSinceEvent[key] ?? 0) + 1
      session.focusHistory.push(key)
    }
    const logText = plan.cappedHidden ? `${plan.text} 部分无形特质（球商/精神）已触及个人天花板。` : plan.text
    session.log.push({ action: session.action + 1, week: sessionWeek(session, session.action + 1), kind: 'action', title: `${plan.label}${plan.quality ? `（${plan.quality.label}）` : ''}`, text: logText, gains: result.actual, fatigue: plan.fatigue })
  } else if (request.kind === 'drill') {
    const result = applyPlannedTrainingGains(session, plan.gains)
    session.candidate.attrs = result.attrs
    session.trained[request.attr] = (session.trained[request.attr] ?? 0) + 1
    session.trainedSinceEvent[request.attr] = (session.trainedSinceEvent[request.attr] ?? 0) + 1
    session.focusHistory.push(request.attr)
    session.log.push({
      action: session.action + 1,
      week: weekOfAction(session.action + 1),
      kind: 'action',
      title: `${plan.label}（${plan.quality!.label}）`,
      text: plan.text,
      gains: result.actual,
      fatigue: plan.fatigue,
    })
  } else if (request.kind === 'combo' || request.kind === 'match') {
    const result = applyPlannedTrainingGains(session, plan.gains)
    session.candidate.attrs = result.attrs
    const keys = Object.keys(plan.gains) as AttrKey[]
    for (const key of keys) {
      session.trained[key] = (session.trained[key] ?? 0) + 1
      session.trainedSinceEvent[key] = (session.trainedSinceEvent[key] ?? 0) + 1
      session.focusHistory.push(key)
    }
    session.log.push({
      action: session.action + 1,
      week: weekOfAction(session.action + 1),
      kind: 'action',
      title: `${plan.label}（${plan.quality!.label}）`,
      text: plan.text,
      gains: result.actual,
      fatigue: plan.fatigue,
    })
  } else if (request.kind === 'position') {
    const pos = request.position
    const current = trainingPositionValue(session.candidate, pos, request.detailed)
    const amount = current <= 0 ? 35 + session.candidate.personality.adaptability * 0.15 : 6 + session.candidate.personality.adaptability / 18 + actionRng(session, session.action + 1, `position-${pos}`).int(3)
    setTrainingPosition(session.candidate, pos, Math.min(100, current + amount), request.detailed)
    session.log.push({
      action: session.action + 1,
      week: weekOfAction(session.action + 1),
      kind: 'action',
      title: plan.label,
      text: plan.text + ` 熟练度 ${Math.round(current)} → ${Math.round(Math.min(100, current + amount))}。`,
      fatigue: plan.fatigue,
    })
  } else if (request.kind === 'protection') {
    const skill: SkillId = request.focus === 'prevention' ? 'injury_prevention' : 'injury_resilience'
    session.candidate.skills = [...session.candidate.skills, skill]
    session.log.push({ action: session.action + 1, week: weekOfAction(session.action + 1), kind: 'action', title: plan.label, text: plan.text, fatigue: plan.fatigue })
  } else if (request.kind === 'rest') {
    session.log.push({
      action: session.action + 1,
      week: weekOfAction(session.action + 1),
      kind: 'action',
      title: plan.label,
      text: plan.text,
      fatigue: plan.fatigue,
    })
  } else {
    session.log.push({
      action: session.action + 1,
      week: weekOfAction(session.action + 1),
      kind: 'action',
      title: plan.label,
      text: plan.text,
      fatigue: plan.fatigue,
    })
  }
  session.fatigue = Math.max(0, Math.min(100, session.fatigue + plan.fatigue))
  session.action += 1
  const mentorAction = request.kind === 'mentor' || (request.kind === 'activity' && request.activityId === 'mentor')
  const exchange = request.kind === 'activity' && request.activityId === 'exchange'
  const event = options.silent ? null : pickEvent(session, mentorAction)
  const available = options.skillTeammates ?? []
  if (!options.silent && exchange) {
    session.skillTeacherIds ??= []
    const candidates = [...new Set(available.map((player) => player.id).filter((id) => id !== session.playerId && !session.skillTeacherIds!.includes(id)))]
    const rng = derivedRng(session.seed, 'training-skill-teammates', session.playerId, session.action)
    while (candidates.length && session.skillTeacherIds.length < MAX_SKILL_TEACHERS) session.skillTeacherIds.push(candidates.splice(rng.int(candidates.length), 1)[0])
  }
  const teachers = available.filter((player) => session.skillTeacherIds?.includes(player.id))
  const choices = !options.silent && exchange ? drawTrainingSkills(session, teachers) : []
  if (choices.length) {
    session.pendingSkillChoices = choices
    // 主线/普通事件不能被赛后学习覆盖。
    if (event) session.queuedEventId = event.id
    session.pendingEventId = MATCH_BOOK_EVENT_ID
    session.pendingEventAction = session.action
    return { ok: true, event: eventForSession(session, MATCH_BOOK_EVENT_ID), completed: false }
  }
  if (event) {
    session.pendingEventId = event.id
    session.pendingEventAction = session.action
    return { ok: true, event, completed: false }
  }
  if (mentorAction) {
    const isGk = candidateIsGk(session)
    const result = applyTrainingGains(session, moodGains(session, facilityGains(session, scaleAuthoredGains({ decisions: mentorReviewScale(session) }, isGk)), session.action))
    session.candidate.attrs = result.attrs
    session.log.push({
      action: session.action,
      week: sessionWeek(session, session.action),
      kind: 'event',
      title: '导师复盘',
      text: result.actual.decisions ? '没有额外事件，导师和你复盘了最近几堂训练的选择。' : '没有额外事件，导师复盘没有带来属性增长（决策已达上限）。',
      gains: result.actual,
    })
  }
  if (session.action >= trainingActionsTotal(session)) completeSession(session)
  return { ok: true, event: null, completed: session.completed }
}

export type ResolveResult = {
  ok: boolean
  error?: string
  event?: EventDef
  option?: EventOption
  success?: boolean
  probability?: number
  roll?: number
  text?: string
  gains?: Partial<Record<AttrKey, number>>
  completed: boolean
}

export function resolveTrainingEvent(session: TrainingSession, optionId: string, replaceSkill?: SkillId): ResolveResult {
  if (!session.pendingEventId) return { ok: false, error: '当前没有待处理事件', completed: session.completed }
  const event = eventForSession(session, session.pendingEventId)
  if (!event) return { ok: false, error: '未知事件配置', completed: session.completed }
  const option = event.options.find((item) => item.id === optionId)
  if (!option) return { ok: false, error: '未知选项', completed: session.completed }
  if (option.trainingSkill) {
    const error = skillChoiceReplacementError(session, option.trainingSkill, replaceSkill)
    if (error) return { ok: false, error, completed: session.completed }
  }
  if (option.rainbowInherit) {
    const error = rainbowInheritReplacementError(session, option.rainbowInherit.skill, replaceSkill)
    if (error) return { ok: false, error, completed: session.completed }
  }
  const rng = derivedRng(session.seed, 'event-outcome', session.playerId, event.id, option.id, session.action)
  let effect: EventEffect = option.effect ?? {}
  let success: boolean | undefined
  let probability: number | undefined
  let roll: number | undefined
  if (option.rainbowInherit) {
    const granted = grantRainbowInheritSkill(session, option.rainbowInherit.skill, replaceSkill)
    if (!granted.ok) return { ok: false, error: granted.reason, completed: session.completed }
    success = true
    probability = 1
    effect = {
      text: granted.upgraded
        ? `在《传奇之星》的指引下，继承 ${option.rainbowInherit.starName} 的真传，《${SKILLS[option.rainbowInherit.skill].name}》直接升格为彩虹档！`
        : `在《传奇之星》的指引下，继承 ${option.rainbowInherit.starName} 的彩虹招牌技能《${SKILLS[option.rainbowInherit.skill].name}》${replaceSkill ? `，替换《${SKILLS[replaceSkill].name}》` : ''}！`,
    }
  } else if (option.trainingSkill) {
    const choice = option.trainingSkill
    probability = trainingSkillChance(session, choice)
    roll = rng.float()
    success = roll < probability
    if (success) {
      let tier: import('./types.ts').SkillTier = choice.source === 'book' ? choice.tier : 'silver'
      if (choice.source === 'teammate') {
        const chances = inheritanceChances(session, choice.mentor, choice.id)
        const tierRoll = rng.float()
        tier = tierRoll < chances.rainbow ? 'rainbow' : tierRoll < chances.rainbow + chances.gold ? 'gold' : 'silver'
      }
      const granted = grantTrainingSkill(session, choice, tier, replaceSkill)
      if (!granted.ok) return { ok: false, error: granted.reason, completed: session.completed }
      effect = { text: `学会${{ silver: '银色', gold: '金色', rainbow: '彩色' }[tier]}《${SKILLS[choice.id].name}》${replaceSkill ? `，替换《${SKILLS[replaceSkill].name}》` : ''}。` }
    } else {
      effect = { text: `《${SKILLS[choice.id].name}》学习未成功，原有技能和技能书都保留。`, ...(choice.source === 'book' ? { fatigue: 6 } : {}) }
    }
    probability = Math.round(probability * 1000) / 1000
    roll = Math.round(roll * 1000) / 1000
  } else if (option.book) {
    // 书用平方曲线，不能复用 branchProbability 的线性公式。
    const chance = bookLearnChance(session.candidate, option.book)
    probability = chance
    roll = rng.float()
    success = roll < chance
    effect = success
      ? { text: `你照着书练成了${bookTierLabel(option.book.tier)}《${SKILLS[option.book.id].name}》。`, bookSkill: option.book }
      : { text: `这本${bookTierLabel(option.book.tier)}《${SKILLS[option.book.id].name}》的动作没做顺，书还在包里。`, fatigue: 6 }
    probability = Math.round(probability * 1000) / 1000
    roll = Math.round(roll * 1000) / 1000
  } else if (option.branch) {
    probability = branchProbability(session, option.branch.check, option.branch.p)
    roll = rng.float()
    success = roll < probability
    effect = success ? option.branch.success : option.branch.failure
    probability = Math.round(probability * 1000) / 1000
    roll = Math.round(roll * 1000) / 1000
  }
  const applied = applyEventEffect(session, effect)
  const baseText = effect.text ?? option.label
  const summary = formatGains(applied.gains, candidateIsGk(session))
  const noteText = applied.notes.length > 0 ? ` ${applied.notes.join('；')}。` : ''
  const text = baseText + noteText + (summary ? `（${summary}）` : '')
  session.log.push({
    action: session.action,
    week: sessionWeek(session, Math.max(1, session.action)),
    kind: 'event',
    title: `${event.title} · ${option.label}`,
    text,
    gains: applied.gains,
  })
  session.flags.push(event.id)
  session.eventCounts[event.id] = (session.eventCounts[event.id] ?? 0) + 1
  session.lastEventAction[event.id] = session.action
  // 交流赛额外插入的技能选择与传奇之星彩色事件不清空普通事件的训练计数。
  if (event.id !== MATCH_BOOK_EVENT_ID && event.id !== LEGEND_STAR_EVENT_ID && event.id !== LEGEND_STAR_INHERIT_EVENT_ID) session.trainedSinceEvent = {}
  if (event.id === MATCH_BOOK_EVENT_ID) {
    delete session.pendingBookChoices
    delete session.pendingSkillChoices
  }
  session.pendingEventId = session.queuedEventId ?? null
  delete session.queuedEventId
  session.pendingEventAction = session.pendingEventId ? session.action : null
  if (!session.pendingEventId && session.action >= trainingActionsTotal(session)) completeSession(session)
  return {
    ok: true,
    event,
    option,
    success,
    probability,
    roll,
    text,
    gains: applied.gains,
    completed: session.completed,
  }
}

export function branchProbability(
  session: TrainingSession,
  check: { attrs: AttrKey[]; base?: number; scale?: number } | undefined,
  fixed?: number,
): number {
  if (fixed !== undefined) return Math.max(0.05, Math.min(0.95, fixed))
  if (!check) return 0.5
  const isGk = candidateIsGk(session)
  const values = check.attrs.map((attr) => attrRating(attr, session.candidate.attrs[attr] ?? 0, isGk))
  const avg = values.reduce((sum, value) => sum + value, 0) / Math.max(1, values.length)
  const p = (check.base ?? 0.5) + (check.scale ?? 0.008) * (avg - 50)
  return Math.max(0.12, Math.min(0.9, p))
}

function applyEventEffect(session: TrainingSession, effect: EventEffect): { gains: Partial<Record<AttrKey, number>>; notes: string[] } {
  const notes: string[] = []
  const gains: Partial<Record<AttrKey, number>> = { ...(effect.attrs ?? {}) }
  const isGk = candidateIsGk(session)
  let grantSkill: SkillId | null = null
  if (effect.skill) grantSkill = effect.skill
  if (effect.routeSkill) {
    if (session.routeId) grantSkill = ROUTE_SKILL[session.routeId]
    else {
      gains.decisions = (gains.decisions ?? 0) + 1
      notes.push('尚未选择路线，改为提升决策')
    }
  }
  if (grantSkill) {
    if (session.candidate.skills.includes(grantSkill)) {
      gains.decisions = (gains.decisions ?? 0) + 1
      notes.push('技能已掌握，改为提升决策')
    } else if (!canLearnSkill(session.candidate.skills, grantSkill)) {
      gains.decisions = (gains.decisions ?? 0) + 1
      notes.push('技能槽已满，改为提升决策')
    } else {
      session.candidate.skills = [...session.candidate.skills, grantSkill]
      notes.push(`学会技能`)
    }
  }
  if (effect.bookSkill) {
    const granted = grantBookSkill(session, effect.bookSkill)
    if (granted.ok) notes.push(granted.upgraded ? '技能升档成功' : '学会技能')
    else {
      gains.decisions = (gains.decisions ?? 0) + 1
      notes.push(`${granted.reason ?? '无法学习'}，改为提升决策`)
    }
  }
  const eventGains = Object.fromEntries((Object.entries(gains) as [AttrKey, number][]).map(([key, value]) => [key, value * eventGrowthScale(session)]))
  const scaled = moodGains(session, facilityGains(session, scaleAuthoredGains(eventGains, isGk)), session.pendingEventAction ?? session.action)
  const adjusted: Partial<Record<AttrKey, number>> = (session.hiddenCeilingVersion ?? 0) >= 1
    ? Object.fromEntries((Object.entries(scaled) as [AttrKey, number][]).map(([key, gain]) =>
      [key, trainingGainAfterCaps(key, session.candidate.attrs[key], gain, isGk)]))
    : { ...scaled }
  // flatAttrs（如《传奇之星》+100）为直接净增，不叠加设施/心情，也不受软上限衰减，仅受个人上限约束。
  for (const [key, value] of Object.entries(effect.flatAttrs ?? {}) as [AttrKey, number][]) {
    if (value > 0) adjusted[key] = (adjusted[key] ?? 0) + value
  }
  const result = applyPlannedTrainingGains(session, adjusted)
  const capHint = ceilingCapNote(result)
  if (capHint) notes.push(capHint)
  session.candidate.attrs = result.attrs
  if (effect.fatigue) session.fatigue = Math.max(0, Math.min(100, session.fatigue + effect.fatigue))
  if (effect.personality) {
    for (const [key, value] of Object.entries(effect.personality) as [keyof Player['personality'], number][]) {
      session.candidate.personality[key] = Math.max(1, Math.min(99, session.candidate.personality[key] + value))
    }
  }
  if (effect.position) {
    const pos = effect.position.pos
    const current = session.candidate.positions[pos]
    setTrainingPosition(session.candidate, pos, current <= 0 ? Math.min(100, Math.max(35, effect.position.amount)) : Math.min(100, current + effect.position.amount))
  }
  if (effect.route) {
    if (session.routeId && session.routeId !== effect.route.id) {
      notes.push(`已有路线 ${ROUTE_LABELS[session.routeId]}，本效果只增加路线熟练度`)
      session.routePoints += effect.route.points
    } else {
      session.routeId = effect.route.id
      session.routePoints += effect.route.points
    }
    session.candidate.routeId = session.routeId
  }
  if (effect.routeOwn && session.routeId) session.routePoints += effect.routeOwn
  if (effect.flags) session.flags.push(...effect.flags)
  if (grantSkill) notes.push(`技能：${SKILLS[grantSkill].name}`)
  return { gains: result.actual, notes }
}

export function formatGains(gains: Partial<Record<AttrKey, number>> | undefined, gk = false): string {
  if (!gains) return ''
  return (Object.entries(gains) as [AttrKey, number][])
    .filter(([, value]) => value > 0.01)
    .map(([key, value]) => `${attrLabel(key)} +${attrText(displayGain(key, value, gk))}`)
    .join('，')
}

function completeSession(session: TrainingSession): void {
  if (session.completed) return
  session.completed = true
  session.candidate.version = session.baseVersion + 1
  if (session.routeId) session.candidate.routeId = session.routeId
  else delete session.candidate.routeId
  session.log.push({
    action: trainingActionsTotal(session),
    week: sessionWeek(session, trainingActionsTotal(session)),
    kind: 'system',
    title: '培养完成',
    text: '本轮培养结束。新球员卡已进入库存，换上之前球员仍使用原来的卡。',
  })
}

/** 培养结果页的“装备新卡”：换上刚练出来的卡并收起结果页。 */
export function confirmCandidate(game: GameState, playerId: string): { ok: boolean; error?: string; replaced?: Player } {
  const session = game.training[playerId]
  if (!game.candidates[playerId] || !session) return { ok: false, error: '没有刚完成培养的新卡' }
  const player = game.roster.find((item) => item.id === playerId)
  if (!player) return { ok: false, error: '原球员不存在' }
  const card = addTrainedCard(game, session)
  const result = equipCard(game, playerId, card.id)
  if (!result.ok) return result
  closeFinishedTraining(game, playerId)
  return { ok: true, replaced: player }
}

/** 培养结果页的“丢弃”：这张新卡不要了，球员继续用原来的卡。 */
export function discardCandidate(game: GameState, playerId: string): { ok: boolean; error?: string } {
  const session = game.training[playerId]
  if (!game.candidates[playerId] || !session) return { ok: false, error: '没有刚完成培养的新卡' }
  return deleteCard(game, addTrainedCard(game, session).id)
}

/** 培养结果页的“留在库存”：卡已入库，球员继续用原来的卡。 */
export function keepCandidate(game: GameState, playerId: string): { ok: boolean; error?: string } {
  const session = game.training[playerId]
  if (!game.candidates[playerId] || !session) return { ok: false, error: '没有刚完成培养的新卡' }
  addTrainedCard(game, session)
  closeFinishedTraining(game, playerId)
  return { ok: true }
}

export function trainingPlayerCount(): number {
  return PLAYER_COUNT
}
