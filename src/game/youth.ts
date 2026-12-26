import type { AIClubState, AITeam, AttrKey, Attributes, DetailedPosition, GameState, MatchRecord, Player, PlayerMatchStats, Position, SeasonState } from './types.ts'
import { ALL_ATTRIBUTES } from './types.ts'
import { caOf, costAttrs } from './ca.ts'
import { attrHardLimit, attrLimit, attrRating, attrStorage, isMainAttr, mainAttrsFor, HIDDEN_ATTR_CEILING_MIN, HIDDEN_ATTR_HARD_MAX, MAIN_ATTR_HARD_MAX, MAIN_ATTR_MAX, playerEmbeddedCeilingBonus } from './scale.ts'
import { personalHiddenCeilingsOf } from './hidden-ceilings.ts'
import { DAY_MS, HOUR_MS, seasonEndAt } from './calendar.ts'
import { derivedRng } from './rng.ts'
import { createRandomPlayer } from './data/random-players.ts'
import { DETAILED_POSITIONS, DETAILED_TO_POSITION } from './detailed-positions.ts'
import { settleCondition } from './condition.ts'
import { refreshAILineup } from './squad.ts'
import { youthStars } from './youth-rating.ts'
import { activeYouthScoutRegion, applyYouthRegionProfile, isYouthRegionUnlocked, pickYouthIntakePositions, YOUTH_SCOUT_REGIONS, type YouthScoutRegionId } from './youth-regions.ts'

export const YOUTH_CAPACITY = 8
export const YOUTH_INITIAL_SIZE = 6
export const YOUTH_INTAKE_SIZE = 5
export const YOUTH_INTAKE_KEEP = 2
export const YOUTH_SCOUT_INTERVAL_MS = 23 * HOUR_MS
export const YOUTH_INVESTIGATION_MS = 36 * HOUR_MS
export const YOUTH_WEEK_MS = 7 * DAY_MS
export const YOUTH_WAGE = 100
/** Calibrated over the 1–5 remaining weekly seasons so academy prospects reliably approach potential before graduation. */
export const YOUTH_BASE_GROWTH = 6.0
export const YOUTH_ADVANCED_GUIDANCE_MULTIPLIER = 3
/** 原宕机补偿：仅在联机账号下一期招募生效一次。 */
export const YOUTH_DOWNTIME_COMPENSATION_ID = 'downtime-2026-11'
export const YOUTH_DOWNTIME_COMPENSATION = {
  age: 17,
  initialCa: 230,
  ceiling: 268,
  minSpeed: 1.0,
} as const
export const S4_YOUTH_COMPENSATION_SEASON = 4
export const S4_YOUTH_COMPENSATION_ID = 'downtime-s4'
const S4_YOUTH_COMPENSATION = { age: 18, initialCa: 230, ceiling: 268, minSpeed: 1.0 } as const
export const YOUTH_TIERS = {
  ordinary: { label: '普通苗子', min: 190, max: 210 },
  promising: { label: '有前途', min: 200, max: 220 },
  excellent: { label: '优秀苗子', min: 210, max: 230 },
  genius: { label: '天才苗子', min: 230, max: 240 },
} as const
export type YouthTier = keyof typeof YOUTH_TIERS

export const YOUTH_FOCUSES = {
  balanced: { label: '均衡发展', attrs: [] },
  pace: { label: '速度爆发', attrs: ['speed', 'acceleration'] },
  strength: { label: '身体对抗', attrs: ['strength', 'heading'] },
  endurance: { label: '体能耐力', attrs: ['endurance', 'strength'] },
  dribbling: { label: '盘带突破', attrs: ['dribbling', 'firstTouch', 'agility'] },
  passing: { label: '传球组织', attrs: ['passing', 'vision', 'decisions'] },
  finishing: { label: '射门终结', attrs: ['shooting', 'offBall', 'composure'] },
  defending: { label: '防守拦截', attrs: ['tackling', 'anticipation', 'defPos'] },
  saves: { label: '门线扑救', attrs: ['reflexes', 'oneOnOne'] },
  handling: { label: '高球控制', attrs: ['handling', 'rushing', 'anticipation'] },
  distribution: { label: '门将出球', attrs: ['passing', 'decisions', 'rushing'] },
} satisfies Record<string, { label: string; attrs: AttrKey[] }>
export type YouthFocus = keyof typeof YOUTH_FOCUSES
export type YouthPlan = { position: DetailedPosition; focus: YouthFocus }
export type YouthDevelopment = {
  /** 原定青训基础 CA 目标上限（来自青训营 member.ceiling，绝非 1500 标尺的 player.pa）。 */
  targetCa: number
  /** 入营初始基础 CA（用于成长进度曲线）。 */
  initialCa: number
  /** 个人成长速度系数（0.8–1.2，补偿青训 1.0–1.2）。 */
  speed: number
  /** 青训基础成长截止时间戳（18 岁所在赛季结束）。 */
  endsAt: number
  /** 上一次基础成长结算时间戳。 */
  settledAt: number
  /** 已结算周期数（延续 youthDailyRoll 的确定性序列号）。 */
  periods: number
  /** 提拔时延续的青训培养方向。 */
  plan: YouthPlan
  /** 确定性每日掷骰种子（跨队/AI 购入后仍保持稳定）。 */
  seed: number
}
export type YouthOrigin = {
  talentCohort?: true
  talentSeason?: number
  talentWindow?: number
  club: string
  enrolledAt: number
  transferAfter: number
  promotedAt?: number
  /** 在营时设定的显示名，在转会和存档迁移后保留。 */
  customName?: true
  /** 无主 AI 赛季初直接提拔的青训球员。 */
  aiIntake?: { clubId: string; seasonIndex: number; stars: number }
  /** 新版青训主属性平衡标记（1 = 已按均衡范围缩放）。 */
  attrBalanceVersion?: 1
  /** Region at recruitment, independent of subsequent scouting assignments. */
  scoutRegion?: YouthScoutRegionId
  /** 产出该青训的俱乐部稳定 ID（单机为 'player'，联机为注册球队 clubId；AI 青训沿用 aiIntake.clubId）。 */
  originClubId?: string
  /** 联机产出账号 ID（避免无主托管换手后错认）。 */
  originAccountId?: string
  /** 自青训提拔以来是否从未离开过母队（离开母队即永久置为 false，买回不恢复）。 */
  continuousClubLoyalty?: boolean
  /** 正式提拔后保留的原定青训基础 CA 目标与未完成的青训成长进度（旧档可确定性恢复）。 */
  development?: YouthDevelopment
}
export type YouthOriginSource = Pick<GameState, 'seed' | 'createdAt' | 'clubName' | 'season'> & {
  economy?: GameState['economy']
  world?: GameState['world']
  youth?: GameState['youth']
  accountId?: string
}
export type SettleYouthOptions = {
  originSources?: readonly YouthOriginSource[]
}
export type YouthGrowth = { at: number; caBefore: number; caAfter: number; minutes: number; matchFactor: number; plan: YouthPlan }
export type YouthMember = {
  /** 2: ordinary potential raised to 190–210; legacy cohorts migrate only once. */
  balanceVersion?: 2
  /** 特殊活动或补偿来源标识（如服务器宕机补偿），用于界面标记，不影响结算权限。 */
  compensationId?: string
  /** 仅对该球员本次在营培养生效，高级指导按购买时间计算。 */
  guidance?: { advancedAt?: number; elite?: true }
  player: Player
  initialCa: number
  ceiling: number
  tier: YouthTier
  speed: number
  initialAge: number
  joinedSeason: number
  enrolledAt: number
  endsAt: number
  settledAt: number
  calledUp: boolean
  plan: YouthPlan
  plans: { at: number; plan: YouthPlan }[]
  growth: YouthGrowth[]
}
export type YouthMatch = { id: string; at: number; playerId: string; minutes: number; bonus: number }
export type YouthScoutBrief = Pick<Player, 'id' | 'name' | 'country' | 'age'> & {
  position: DetailedPosition
  abilityStars: number
  strength: AttrKey
  weakness: AttrKey
  ranges: { key: AttrKey; lo: number; hi: number; hidden: boolean }[]
} & (
  | { detailed: false; potentialRange: { lo: number; hi: number } }
  | { detailed: true; potentialStars: number }
)
export type YouthScoutReport = {
  period: number
  region: YouthScoutRegionId
  candidates: YouthMember[]
  /** Client projection only; the server keeps the actual candidates. */
  briefs?: YouthScoutBrief[]
  signedName?: string
}
export type YouthScoutInvestigation = {
  playerId: string
  period: number
  readyAt: number
  completed?: boolean
  /** Move the selected candidate here when the original report expires. */
  retained?: YouthMember
  brief?: YouthScoutBrief
}
export type YouthState = {
  version: 1
  startedAt: number
  members: YouthMember[]
  intake: { period: number; candidates: YouthMember[]; signed: string[]; refreshCount?: number }
  recruitPosition: DetailedPosition
  facilities: { at: number; stage: number }[]
  matches: YouthMatch[]
  /** 已发放的一次性招募补偿活动 ID 账本（幂等防重发）。 */
  compensations?: Record<string, true>
  /** S7 全球地区青训球探网选定的派驻大区（缺省 balanced）。 */
  scoutRegion?: import('./youth-regions.ts').YouthScoutRegionId
  /** 本赛季已使用过免费切换青训大区的赛季号。 */
  scoutRegionFreeSeason?: number
  scoutStartedAt?: number
  scoutReport?: YouthScoutReport
  scoutInvestigation?: YouthScoutInvestigation
}

const POSITION_ATTRS: Record<DetailedPosition, AttrKey[]> = {
  GK: ['reflexes', 'handling', 'oneOnOne', 'defPos'],
  CB: ['tackling', 'heading', 'strength', 'defPos'],
  LB: ['speed', 'endurance', 'tackling', 'passing'],
  RB: ['speed', 'endurance', 'tackling', 'passing'],
  DMF: ['tackling', 'defPos', 'passing', 'decisions'],
  CMF: ['passing', 'vision', 'teamwork', 'endurance'],
  AMF: ['passing', 'dribbling', 'vision', 'offBall'],
  LMF: ['passing', 'speed', 'endurance', 'dribbling'],
  RMF: ['passing', 'speed', 'endurance', 'dribbling'],
  LWF: ['speed', 'acceleration', 'dribbling', 'passing'],
  RWF: ['speed', 'acceleration', 'dribbling', 'passing'],
  SS: ['shooting', 'dribbling', 'offBall', 'passing'],
  CF: ['shooting', 'offBall', 'heading', 'composure'],
}
const INITIAL_POSITIONS: DetailedPosition[] = ['GK', 'CB', 'LB', 'CMF', 'RWF', 'CF']
const clamp = (value: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, value))
export const youthCA = (player: Player): number => caOf(player.baseAttrs, player.basePositions.GK > 0)
export const isYouthTrainee = (player: Player): boolean => !!player.youthOrigin && player.youthOrigin.promotedAt === undefined
export const youthTransferBlocked = (player: Player, now = Date.now()): boolean => !!player.youthOrigin && (isYouthTrainee(player) || now < player.youthOrigin.transferAfter)
/** 对外展示与共享世界公开视图使用：剥离内部成长数值，避免暴露原始目标 CA 或速度系数。 */
export function publicYouthOrigin(origin: YouthOrigin | undefined): YouthOrigin | undefined {
  if (!origin) return undefined
  if (!origin.development) return origin
  const { development: _hidden, ...rest } = origin
  return rest
}
/** 正式提拔的青训球员是否仍处于原定青训基础成长窗口内。 */
export function isPromotedYouthGrowing(player: Player, now = Date.now()): boolean {
  const dev = player.youthOrigin?.development
  return Boolean(
    player.youthOrigin
    && player.youthOrigin.promotedAt !== undefined
    && !player.youthOrigin.aiIntake
    && dev
    && dev.settledAt < dev.endsAt
    && now < dev.endsAt
    && youthCA(player) < dev.targetCa - 1e-6,
  )
}
export function youthPlayer(game: GameState, member: YouthMember): Player {
  return member.calledUp ? game.roster.find(p => p.id === member.player.id) ?? member.player : member.player
}
export function validYouthPlan(player: Player, plan: unknown): plan is YouthPlan {
  if (!plan || typeof plan !== 'object') return false
  const { position, focus } = plan as YouthPlan
  if (!DETAILED_POSITIONS.includes(position) || !Object.hasOwn(YOUTH_FOCUSES, focus)) return false
  const gk = player.basePositions.GK > 0
  return (position === 'GK') === gk && (gk || !['saves', 'handling', 'distribution'].includes(focus))
}

/** CA is quadratic: scale real attributes, not just the number shown in the UI. */
export function scaleYouthAttributes(player: Player, target: number): void {
  const gk = player.positions.GK > 0
  const actual = caOf(player.attrs, gk)
  const factor = actual > 0 ? Math.sqrt(target / actual) : 0
  let clamped = false
  for (const key of ALL_ATTRIBUTES) {
    const raw = player.attrs[key] * factor
    const limit = attrLimit(key, gk)
    if (raw > limit) clamped = true
  }
  if (!clamped) {
    for (const key of ALL_ATTRIBUTES) player.attrs[key] *= factor
  } else {
    const base = { ...player.attrs }
    const scaled = (k: number): Attributes => Object.fromEntries(
      ALL_ATTRIBUTES.map(key => [key, Math.min(attrLimit(key, gk), base[key] * k)]),
    ) as Attributes
    let lo = factor
    let hi = Math.max(factor * 2, 2)
    while (caOf(scaled(hi), gk) < target && hi < 64) hi *= 2
    for (let step = 0; step < 60; step++) {
      const mid = (lo + hi) / 2
      if (caOf(scaled(mid), gk) <= target) lo = mid
      else hi = mid
    }
    player.attrs = scaled(lo)
  }
  player.baseAttrs = { ...player.attrs }
}
type IntakeStarTarget = 'regular' | 'star40' | 'star45' | 'star50'
type YouthCompensationId = typeof YOUTH_DOWNTIME_COMPENSATION_ID | typeof S4_YOUTH_COMPENSATION_ID

type AcademyIntakeProfile = {
  guaranteed45: boolean
  first45Chance: number
  second45Chance: number
  star50Chance: number
  youngAgeChance: number
  goldenYoungAgeChance: number
}

/** Private academy-level intake tuning (LV1–LV5). Never exposed as exact numbers in UI. */
const ACADEMY_INTAKE_PROFILES: Record<1 | 2 | 3 | 4 | 5, AcademyIntakeProfile> = {
  1: { guaranteed45: false, first45Chance: 0.20, second45Chance: 0, star50Chance: 0.01, youngAgeChance: 0.40, goldenYoungAgeChance: 0.45 },
  2: { guaranteed45: false, first45Chance: 0.35, second45Chance: 0, star50Chance: 0.015, youngAgeChance: 0.44, goldenYoungAgeChance: 0.50 },
  3: { guaranteed45: false, first45Chance: 0.50, second45Chance: 0.05, star50Chance: 0.025, youngAgeChance: 0.52, goldenYoungAgeChance: 0.60 },
  4: { guaranteed45: false, first45Chance: 0.65, second45Chance: 0.12, star50Chance: 0.035, youngAgeChance: 0.62, goldenYoungAgeChance: 0.70 },
  5: { guaranteed45: false, first45Chance: 0.80, second45Chance: 0.20, star50Chance: 0.05, youngAgeChance: 0.72, goldenYoungAgeChance: 0.82 },
}

/** v0.4.29–v1.2.13 旧版设施梯度（仅用于旧存档已提拔青训的确定性恢复）。 */
const LEGACY_ACADEMY_INTAKE_PROFILES_V1: Record<1 | 2 | 3 | 4 | 5, AcademyIntakeProfile> = {
  1: { guaranteed45: false, first45Chance: 0.25, second45Chance: 0, star50Chance: 0.04, youngAgeChance: 0.40, goldenYoungAgeChance: 0.45 },
  2: { guaranteed45: false, first45Chance: 0.40, second45Chance: 0, star50Chance: 0.06, youngAgeChance: 0.44, goldenYoungAgeChance: 0.50 },
  3: { guaranteed45: true, first45Chance: 1, second45Chance: 0.25, star50Chance: 0.10, youngAgeChance: 0.52, goldenYoungAgeChance: 0.60 },
  4: { guaranteed45: true, first45Chance: 1, second45Chance: 0.55, star50Chance: 0.20, youngAgeChance: 0.62, goldenYoungAgeChance: 0.70 },
  5: { guaranteed45: true, first45Chance: 1, second45Chance: 0.80, star50Chance: 0.35, youngAgeChance: 0.72, goldenYoungAgeChance: 0.82 },
}

function academyLevelForStage(stage: number): 1 | 2 | 3 | 4 | 5 {
  const clamped = clamp(Math.round(Number.isFinite(stage) ? stage : 1), 1, 25)
  return Math.ceil(clamped / 5) as 1 | 2 | 3 | 4 | 5
}

function planIntakeTargets(
  rng: ReturnType<typeof derivedRng>,
  count: number,
  profile: AcademyIntakeProfile,
  preferSlotZero: boolean,
): IntakeStarTarget[] {
  const targets: IntakeStarTarget[] = Array.from({ length: count }, () => 'regular')
  if (count <= 0) return targets
  const spotlights: IntakeStarTarget[] = []
  const r50 = rng.float()
  const r45 = rng.float()
  const r2 = rng.float()
  if (r50 < profile.star50Chance) {
    spotlights.push('star50')
  } else {
    const cond45 = profile.guaranteed45
      ? 1
      : (profile.first45Chance - profile.star50Chance) / Math.max(1e-9, 1 - profile.star50Chance)
    spotlights.push(r45 < cond45 ? 'star45' : 'star40')
  }
  if (count >= 2 && spotlights[0] !== 'star40' && r2 < profile.second45Chance) {
    spotlights.push('star45')
  }
  const slots = Array.from({ length: count }, (_, i) => i)
  // 定向寻找槽（0 号位）享有略高的头号苗子命中率，同时保留其他位置出高星的惊喜感。
  const firstIdx = preferSlotZero && count > 1 && rng.float() < 0.35 ? 0 : rng.int(slots.length)
  const chosenFirst = slots.splice(firstIdx, 1)[0]
  targets[chosenFirst] = spotlights[0]
  for (let i = 1; i < spotlights.length && slots.length > 0; i++) {
    const pick = slots.splice(rng.int(slots.length), 1)[0]
    targets[pick] = spotlights[i]
  }
  return targets
}

function rollYouthAge(rng: ReturnType<typeof derivedRng>, youngChance?: number): number {
  if (youngChance === undefined) return 14 + rng.int(5)
  return rng.float() < youngChance ? 14 + rng.int(2) : 16 + rng.int(3)
}

function generateYouth(
  game: GameState,
  at: number,
  slot: string,
  position: DetailedPosition,
  used: Set<string>,
  target: IntakeStarTarget,
  profile: AcademyIntakeProfile,
  compensationId?: YouthCompensationId,
  region: YouthScoutRegionId = 'balanced',
  nameCountries?: readonly string[],
): YouthMember {
  const identity = `${game.createdAt}:${game.world?.clubs.find(c => c.id === 'player')?.squadKey ?? game.clubName}`
  const rng = derivedRng(game.seed, 'youth-v1', identity, slot)
  let tier: YouthTier
  let ceiling: number
  let age: number
  let initial: number | undefined
  let speed: number | undefined
  if (compensationId) {
    const spec = compensationId === S4_YOUTH_COMPENSATION_ID ? S4_YOUTH_COMPENSATION : YOUTH_DOWNTIME_COMPENSATION
    tier = 'genius'
    ceiling = spec.ceiling
    age = spec.age
    initial = spec.initialCa
    speed = spec.minSpeed + rng.float() * 0.2
  } else if (target === 'star50') {
    // 5.0★ 黄金苗子：潜力上限 230–240（最高 240），必显 5.0★。
    tier = 'genius'
    ceiling = 230 + rng.float() * 10
    age = rollYouthAge(rng, profile.goldenYoungAgeChance)
  } else if (target === 'star45') {
    // 4.5★ 优秀苗子：220–229.9，必显 4.5★ 且位于 excellent 区间内。
    tier = 'excellent'
    ceiling = 220 + rng.float() * 9.9
    age = rollYouthAge(rng, profile.youngAgeChance)
  } else if (target === 'star40') {
    // 4.0★ 保底苗子：210–219.9，必显 4.0★。
    if (rng.float() < 0.5) {
      tier = 'promising'
      ceiling = 210 + rng.float() * 5
    } else {
      tier = 'excellent'
      ceiling = 215 + rng.float() * 4.9
    }
    age = rollYouthAge(rng)
  } else {
    // 其余背景位封顶 4.0★（3.0★–4.0★），控制每期 4.5★+ 总人数稳定在 1–2 名、避免膨胀。
    if (rng.float() < 0.35) {
      tier = 'promising'
      ceiling = 200 + rng.float() * 19.5
    } else {
      tier = 'ordinary'
      ceiling = 190 + rng.float() * 19.5
    }
    age = rollYouthAge(rng)
  }
  const initialCa = initial ?? (age <= 15 ? 60 + rng.float() * 30 : age <= 17 ? 85 + rng.float() * 30 : 105 + rng.float() * 20)
  const player = createRandomPlayer({ seed: rng.int(0x7fffffff), position: DETAILED_TO_POSITION[position], detailedPosition: position, tier: 2, usedNames: used, nameCountries, idPrefix: `academy-${game.seed}-${slot}` })
  scaleYouthAttributes(player, initialCa)
  player.age = age
  player.number = 30 + rng.int(60)
  player.pa = Math.max(player.pa, ceiling)
  player.positions[DETAILED_TO_POSITION[position]] = 90
  player.detailedPositions = { ...player.detailedPositions, [position]: Math.max(90, player.detailedPositions?.[position] ?? 0) }
  player.basePositions = { ...player.positions }
  player.baseDetailedPositions = { ...player.detailedPositions }
  player.condition = 100
  player.recoveryAt = at
  player.energyAt = at
  const originClubId = game.world?.clubs.find(c => c.id === 'player')?.squadKey ?? 'player'
  player.youthOrigin = {
    ...(game.season.index >= 7 && !compensationId ? { talentCohort: true } : {}),
    club: game.clubName,
    enrolledAt: at,
    transferAfter: at + YOUTH_WEEK_MS,
    attrBalanceVersion: 1,
    originClubId,
    continuousClubLoyalty: true,
  }
  capYouthTrainingCeilings(player, target)
  if (region !== 'balanced' && !compensationId) {
    applyYouthRegionProfile(player, region, { maxMainCeiling: youthMainCeilingCap(target) })
  }
  const plan: YouthPlan = { position, focus: 'balanced' }
  const currentSeasonEnd = seasonEndAt(game.season.startedAt, game.season.clockShift ?? 0)
  return { balanceVersion: 2, ...(compensationId ? { compensationId } : {}), player, initialCa: youthCA(player), ceiling, tier, speed: speed ?? (0.8 + rng.float() * 0.4), initialAge: age, joinedSeason: game.season.index, enrolledAt: at, endsAt: Math.max(at, currentSeasonEnd) + (18 - age) * YOUTH_WEEK_MS, settledAt: at, calledUp: false, plan, plans: [{ at, plan: { ...plan } }], growth: [] }
}
/**
 * 限制青训毕业生的个人主属性训练上限分层（不修改 in-academy `member.ceiling`）：
 * 3.0★–4.0★ 满训集中在 1350–1520，4.5★ 在 1520–1620，5.0★ 可逼近 1650–1700，
 * 使 1750+ 巅峰档位仍主要由真实足坛球星与传奇主导。
 */
export function youthMainCeilingCap(target: IntakeStarTarget | number): number {
  if (typeof target === 'number') return target >= 230 ? 1480 : target >= 220 ? 1390 : 1270
  return target === 'star50' ? 1480 : target === 'star45' ? 1390 : 1270
}
export function capYouthTrainingCeilings(player: Player, target: IntakeStarTarget | number): void {
  if (!player.ceilings) return
  const isGk = (player.basePositions?.GK ?? player.positions.GK) > 0
  const maxMainCeiling = youthMainCeilingCap(target)
  const mains: AttrKey[] = isGk
    ? ['reflexes', 'handling', 'rushing', 'oneOnOne', 'passing', 'composure']
    : ['passing', 'shooting', 'dribbling', 'tackling', 'strength', 'speed', 'acceleration']
  for (const key of mains) {
    if (Number.isFinite(player.ceilings[key]) && player.ceilings[key] > maxMainCeiling) {
      player.ceilings[key] = Math.max(player.baseAttrs[key] ?? 0, maxMainCeiling)
    }
  }
}

function generateYouthBatch(
  game: GameState,
  at: number,
  batchKey: string,
  positions: readonly DetailedPosition[],
  academyStage: number,
  preferSlotZero: boolean,
  region: YouthScoutRegionId = 'balanced',
  compensationSlot0?: YouthCompensationId,
  retained: readonly YouthMember[] = [],
): YouthMember[] {
  const used = usedNames(game)
  for (const { player } of retained) {
    used.add(player.name)
    used.add(player.enName)
  }
  const identity = `${game.createdAt}:${game.world?.clubs.find(c => c.id === 'player')?.squadKey ?? game.clubName}`
  const profile = ACADEMY_INTAKE_PROFILES[academyLevelForStage(academyStage)]
  const planRng = derivedRng(game.seed, 'youth-intake-plan-v2', identity, batchKey)
  const targets = planIntakeTargets(planRng, positions.length, profile, preferSlotZero)
  return positions.map((pos, i) => generateYouth(game, at, `${batchKey}-${i}`, pos, used, targets[i], profile, i === 0 ? compensationSlot0 : undefined, region))
}
function usedNames(game: GameState): Set<string> {
  const pending = game.youth?.intake.candidates.find(candidate => candidate.compensationId === S4_YOUTH_COMPENSATION_ID)
  const retained = game.youth?.scoutInvestigation?.retained
  return new Set([...game.roster, ...(game.youth?.members.map(m => m.player) ?? []), ...(pending ? [pending.player] : []), ...(retained ? [retained.player] : [])].flatMap(p => [p.name, p.enName]))
}
export function ensureYouth(game: GameState, now = Date.now()): boolean {
  if (game.youth) return false
  const stage = clamp(game.economy?.academy ?? 1, 1, 25)
  game.youth = { version: 1, startedAt: now, members: generateYouthBatch(game, now, 'initial', INITIAL_POSITIONS, stage, false), intake: { period: 0, candidates: [], signed: [] }, recruitPosition: 'CMF', facilities: [{ at: now, stage }], matches: [] }
  // First batch is immediately usable; subsequent recruitment begins one real week later.
  return true
}
/** S4 的额外候选人不替换普通招募，也不会在下一次招募时消失。 */
export function grantS4YouthCompensation(game: GameState, now: number): boolean {
  if (!game.shared || game.season.index !== S4_YOUTH_COMPENSATION_SEASON) return false
  ensureYouth(game, now)
  const youth = game.youth!
  if (youth.compensations?.[S4_YOUTH_COMPENSATION_ID]) return false
  const profile = ACADEMY_INTAKE_PROFILES[academyLevelForStage(game.economy?.academy ?? 1)]
  const names = usedNames(game)
  for (const { player } of youth.intake.candidates) {
    names.add(player.name)
    names.add(player.enName)
  }
  const candidate = generateYouth(game, now, S4_YOUTH_COMPENSATION_ID, youth.recruitPosition, names, 'regular', profile, S4_YOUTH_COMPENSATION_ID)
  youth.intake.candidates.unshift(candidate)
  youth.compensations = { ...youth.compensations, [S4_YOUTH_COMPENSATION_ID]: true }
  return true
}
function intakePositions(youth: YouthState, period: number, seasonIndex: number): DetailedPosition[] {
  return pickYouthIntakePositions(youth, period, YOUTH_INTAKE_SIZE, seasonIndex)
}

export function refreshYouthIntake(game: GameState): void {
  const youth = game.youth!
  const intake = youth.intake
  const count = (intake.refreshCount ?? 0) + 1
  const at = youth.startedAt + intake.period * YOUTH_WEEK_MS
  const seasonIndex = game.world?.seasonIndex ?? game.season.index
  const region = activeYouthScoutRegion(youth, seasonIndex)
  const compensation = intake.candidates.filter(candidate => candidate.compensationId && !intake.signed.includes(candidate.player.id))
  const candidates = generateYouthBatch(game, at, `intake-${intake.period}-refresh-${count}`,
    intakePositions(youth, intake.period + count, seasonIndex), game.economy?.academy ?? 1, true, region, undefined, compensation)
  intake.candidates = [...compensation, ...candidates]
  intake.refreshCount = count
}

export function youthNextIntakeAt(game: GameState): number {
  const youth = game.youth!
  return youth.startedAt + (youth.intake.period + 1) * YOUTH_WEEK_MS
}
export function youthNextScoutAt(youth: YouthState): number {
  return (youth.scoutStartedAt ?? youth.startedAt) + ((youth.scoutReport?.period ?? 0) + 1) * YOUTH_SCOUT_INTERVAL_MS
}

/** One live shortlist, independent of weekly intake and refresh tickets. */
function settleScoutReport(game: GameState, now: number): boolean {
  const season = game.world?.seasonIndex ?? game.season.index
  if (!isYouthRegionUnlocked(season)) return false
  const youth = game.youth!
  // A new league can have its season start set to a future kickoff. Scouting is already available.
  const starting = youth.scoutStartedAt === undefined || (!youth.scoutReport && youth.scoutStartedAt > now)
  if (starting) youth.scoutStartedAt = Math.min(now, Math.max(youth.startedAt, game.season.startedAt))
  const investigation = youth.scoutInvestigation
  const completed = !!investigation && !investigation.completed && now >= investigation.readyAt
  if (completed) investigation.completed = true
  if (now < youthNextScoutAt(youth)) return starting || completed

  // Investigation takes longer than one report, including when several reports were missed.
  if (investigation && investigation.period === youth.scoutReport?.period) {
    investigation.retained = youth.scoutReport.candidates.find(m => m.player.id === investigation.playerId)
  }

  const start = youth.scoutStartedAt ?? youth.startedAt
  const period = Math.floor((now - start) / YOUTH_SCOUT_INTERVAL_MS)
  const at = start + period * YOUTH_SCOUT_INTERVAL_MS
  const stage = [...youth.facilities].reverse().find(f => f.at <= at)?.stage ?? game.economy?.academy ?? 1
  const profile = ACADEMY_INTAKE_PROFILES[academyLevelForStage(stage)]
  const region = activeYouthScoutRegion(youth, season)
  const { countries, positionPool } = YOUTH_SCOUT_REGIONS[region]
  const positions = [youth.recruitPosition, ...Array.from({ length: 3 }, (_, i) => positionPool[(period - 1 + i) % positionPool.length])]
  // Spread one academy quality roll across seven reports instead of guaranteeing a star each time.
  const plan = derivedRng(game.seed, 'youth-scout-week', game.createdAt, Math.floor((period - 1) / 7))
  const targets = planIntakeTargets(plan, 7 * positions.length, profile, false)
  const offset = ((period - 1) % 7) * positions.length
  const names = usedNames(game)
  for (const { player } of youth.intake.candidates) {
    names.add(player.name)
    names.add(player.enName)
  }
  const candidates = positions.map((pos, i) => generateYouth(
    game, at, `scout-${period}-${i}`, pos, names, targets[offset + i], profile, undefined, region, countries,
  ))
  youth.scoutReport = { period, region, candidates }
  return true
}

export function youthScoutAssessment(member: YouthMember): { strength: AttrKey; weakness: AttrKey } {
  const gk = member.plan.position === 'GK'
  const score = (key: AttrKey) => attrRating(key, member.player.baseAttrs[key], gk)
  const keys = [...POSITION_ATTRS[member.plan.position]].sort((a, b) => score(b) - score(a))
  return { strength: keys[0], weakness: keys[keys.length - 1] }
}

/** Pick a stable, overlapping half-star band instead of centring it on the exact rating. */
function scoutPotentialRange(member: YouthMember, potential: number) {
  const rng = derivedRng(0, 'youth-scout-potential', member.player.id, member.ceiling)
  const width = rng.int(3) === 0 ? 2 : 1.5
  const min = Math.max(2, potential - width)
  const max = Math.min(potential, 5 - width)
  const lo = min + rng.int((max - min) * 2 + 1) / 2
  return { lo, hi: lo + width }
}

function scoutBrief(member: YouthMember, detailed = false): YouthScoutBrief {
  const { player, plan: { position } } = member
  const gk = position === 'GK'
  const ca = youthCA(player)
  const priority = POSITION_ATTRS[position]
  const main = [...new Set([...priority, ...mainAttrsFor(gk)])].filter(key => isMainAttr(key, gk))
  const width = detailed ? 100 : 200
  const ranges = (detailed ? main : main.slice(0, 3)).map(key => {
    const cap = Math.max(player.baseAttrs[key], player.ceilings?.[key] ?? attrLimit(key, gk))
    const lo = Math.min(Math.floor(cap / width) * width, MAIN_ATTR_HARD_MAX - width)
    return { key, lo, hi: lo + width, hidden: false }
  })
  if (detailed) {
    const hidden = personalHiddenCeilingsOf(player)
    const keys = [...new Set([...priority, ...ALL_ATTRIBUTES])].filter(key => (hidden[key] ?? 0) > 0)
    for (const key of keys.slice(0, Math.ceil(keys.length * 0.75))) {
      const lo = clamp(Math.floor(hidden[key]! / 3) * 3, HIDDEN_ATTR_CEILING_MIN, HIDDEN_ATTR_HARD_MAX - 3)
      ranges.push({ key, lo, hi: lo + 3, hidden: true })
    }
  }
  const potentialStars = youthStars(Math.max(ca, member.ceiling))
  const brief = {
    id: player.id, name: player.name, age: player.age, country: player.country, position,
    abilityStars: youthStars(ca), ...youthScoutAssessment(member), ranges,
  }
  return detailed
    ? { ...brief, detailed: true, potentialStars }
    : { ...brief, detailed: false, potentialRange: scoutPotentialRange(member, potentialStars) }
}

/** Share the same cap estimates offline, online and with the agent, never the unsigned players. */
export function publicYouthScouting(youth: YouthState) {
  const report = youth.scoutReport
  const investigation = youth.scoutInvestigation
  const retained = investigation?.retained
  return {
    scoutReport: report && {
      ...report, candidates: [], briefs: report.briefs ?? report.candidates.map(m => scoutBrief(m)),
    },
    scoutInvestigation: investigation && {
      playerId: investigation.playerId, period: investigation.period,
      readyAt: investigation.readyAt, completed: investigation.completed,
      brief: retained ? scoutBrief(retained, investigation.completed) : investigation.brief,
    },
  }
}

export function youthScoutBriefFor(youth: YouthState | undefined, id: string): YouthScoutBrief | undefined {
  if (!youth) return
  const { scoutReport, scoutInvestigation } = youth
  if (scoutInvestigation?.brief?.id === id) return scoutInvestigation.brief
  if (scoutInvestigation?.retained?.player.id === id) return scoutBrief(scoutInvestigation.retained, scoutInvestigation.completed)
  const member = scoutReport?.candidates.find(m => m.player.id === id)
  return member ? scoutBrief(member) : scoutReport?.briefs?.find(b => b.id === id)
}
export function observeYouthFacility(game: GameState, now: number): boolean {
  const youth = game.youth
  if (!youth) return false
  const stage = clamp(game.economy?.academy ?? 1, 1, 25)
  if (youth.facilities.at(-1)?.stage === stage) return false
  youth.facilities.push({ at: now, stage })
  return true
}

/** Private balance tuning. No probability/upgrade-effect copy is exposed by the UI. */
export function youthDailyRoll(seed: number, id: string, periodAt: number, facilityStage: number): number {
  const rng = derivedRng(seed, 'youth-daily-v1', id, periodAt)
  const progress = (clamp(facilityStage, 1, 25) - 1) / 24
  const breakthrough = 0.03 + progress * 0.04
  const good = 0.17 + progress * 0.11
  const roll = rng.float()
  return roll < breakthrough ? 1.8 + rng.float() * 0.4 : roll < breakthrough + good ? 1.3 + rng.float() * 0.3 : 0.9 + rng.float() * 0.2
}

/** Position-aware event evaluation; minutes scale influence, not per-90 stat inflation. */
export function youthPerformanceBonus(stats: PlayerMatchStats, position: Position): number {
  if (!Number.isFinite(stats.minutes) || stats.minutes <= 0) return 0
  if (stats.rating === undefined || !Number.isFinite(stats.rating)) return 0.2 // legacy: appearance only
  const defensive = position === 'GK' ? Math.min(0.8, (stats.saves ?? 0) * 0.12)
    : position === 'CB' ? Math.min(0.7, stats.tackles * 0.08 + stats.interceptions * 0.08)
    : position === 'CM' ? Math.min(0.5, (stats.chancesCreated ?? 0) * 0.1 + stats.interceptions * 0.04) : 0
  return clamp(0.2 + (stats.rating + defensive - 6.5) * 0.2, -0.1, 0.5)
}
export function recordYouthMatch(game: GameState, record: MatchRecord): boolean {
  const youth = game.youth
  if (!youth || !(record.isLeague || (record.mode === 'cup' && record.cupId?.startsWith('season-')))) return false
  let changed = false
  const seen = new Set<string>()
  const maybeRecord = (player: Player, enrolledAt: number, settledAt: number, endsAt: number) => {
    if (seen.has(player.id)) return
    seen.add(player.id)
    if (record.createdAt < settledAt || record.createdAt < enrolledAt || record.createdAt >= endsAt || youth.matches.some(m => m.id === record.id && m.playerId === player.id)) return
    const stats = record.playerStats.find(s => s.sourceId === player.id)
    if (!stats || !Number.isFinite(stats.minutes) || stats.minutes <= 0) return
    const position = (Object.keys(player.positions) as Position[]).sort((a, b) => player.positions[b] - player.positions[a])[0]
    youth.matches.push({ id: record.id, at: record.createdAt, playerId: player.id, minutes: Math.min(90, stats.minutes), bonus: youthPerformanceBonus(stats, position) })
    changed = true
  }
  for (const member of youth.members) {
    maybeRecord(youthPlayer(game, member), member.enrolledAt, member.settledAt, member.endsAt)
  }
  for (const player of game.roster ?? []) {
    const origin = player.youthOrigin
    const dev = origin?.development
    if (!origin || origin.promotedAt === undefined || origin.aiIntake || !dev || dev.settledAt >= dev.endsAt) continue
    maybeRecord(player, origin.enrolledAt, dev.settledAt, dev.endsAt)
  }
  return changed
}
export function youthMatchFactor(youth: YouthState, playerId: string, from: number, to: number): { factor: number; minutes: number } {
  const matches = youth.matches.filter(m => m.playerId === playerId && m.at >= from && m.at < to).sort((a, b) => a.at - b.at || a.id.localeCompare(b.id))
  let minutes = 0, bonus = 0
  for (const match of matches) {
    const counted = Math.min(90 - minutes, match.minutes)
    bonus += match.bonus * counted / 90
    minutes += counted
    if (minutes >= 90) break
  }
  return { factor: 1 + bonus, minutes }
}

/** Spend a CA budget across a full-attribute base floor plus gentle position/focus emphasis. */
export function growYouthAttributes(player: Player, plan: YouthPlan, budget: number, ceiling: number, syncCurrentAttrs = true): number {
  const gk = player.basePositions.GK > 0
  const before = youthCA(player)
  const target = Math.min(ceiling, before + Math.max(0, budget))
  if (target <= before) return 0
  const active = costAttrs(gk)
  const available = active.filter(key => player.baseAttrs[key] < attrLimit(key, gk))
  if (!available.length) return 0
  const primarySet = new Set(POSITION_ATTRS[plan.position])
  const isBalanced = plan.focus === 'balanced'
  const focusSet = new Set<AttrKey>(isBalanced ? [] : YOUTH_FOCUSES[plan.focus].attrs)
  const meanRating = active.reduce((sum, key) => sum + attrRating(key, player.baseAttrs[key], gk), 0) / active.length
  const catchup = isBalanced ? 2.2 : 1.5
  const primaryBonus = isBalanced ? 0.10 : 0.08
  const focusBonus = isBalanced ? 0 : 0.50
  const rawWeights: Partial<Record<AttrKey, number>> = {}
  let totalWeight = 0
  for (const key of available) {
    const rating = attrRating(key, player.baseAttrs[key], gk)
    let weight = clamp(1 + catchup * (meanRating - rating) / Math.max(10, meanRating), 0.15, 2.5)
    if (primarySet.has(key)) weight += primaryBonus
    if (focusSet.has(key)) weight += focusBonus
    rawWeights[key] = weight
    totalWeight += weight
  }
  const weights: Partial<Record<AttrKey, number>> = {}
  for (const key of available) weights[key] = (rawWeights[key] ?? 0) / totalWeight
  const build = (amount: number): Attributes => Object.fromEntries(ALL_ATTRIBUTES.map(key => [
    key, Math.max(player.baseAttrs[key], Math.min(attrLimit(key, gk), player.baseAttrs[key] + attrStorage(key, amount * (weights[key] ?? 0), gk))),
  ])) as Attributes
  let lo = 0, hi = 3000
  for (let step = 0; step < 60; step++) {
    const mid = (lo + hi) / 2
    if (caOf(build(mid), gk) <= target) lo = mid
    else hi = mid
  }
  player.baseAttrs = build(lo)
  if (syncCurrentAttrs) player.attrs = { ...player.baseAttrs }
  syncYouthCeilings(player, gk)
  return Math.max(0, youthCA(player) - before)
}

function rebalanceLegacyYouthBaseAttrs(baseAttrs: Attributes, gk: boolean, isSpecialized: boolean): Attributes {
  const keys = costAttrs(gk)
  const oldCa = caOf(baseAttrs, gk)
  if (!(oldCa > 1e-6)) return { ...baseAttrs }
  const ratings = Object.fromEntries(keys.map(key => [key, attrRating(key, baseAttrs[key], gk)])) as Record<AttrKey, number>
  const meanRating = keys.reduce((sum, key) => sum + ratings[key], 0) / keys.length
  const alpha = isSpecialized ? 0.28 : 0.12
  const shrunk = Object.fromEntries(keys.map(key => [key, Math.max(1, meanRating + alpha * (ratings[key] - meanRating))])) as Record<AttrKey, number>
  const build = (scale: number): Attributes => Object.fromEntries(ALL_ATTRIBUTES.map(key => [
    key,
    !gk && !(key in shrunk) ? 0 : Math.min(attrLimit(key, gk), attrStorage(key, shrunk[key] * scale, gk)),
  ])) as Attributes
  let lo = 0.1, hi = 4
  for (let step = 0; step < 60; step++) {
    const mid = (lo + hi) / 2
    if (caOf(build(mid), gk) <= oldCa) lo = mid
    else hi = mid
  }
  return build(lo)
}

function shiftAttrsByBaseDelta(attrs: Attributes, oldBase: Attributes, newBase: Attributes, gk: boolean): Attributes {
  return Object.fromEntries(ALL_ATTRIBUTES.map(key => {
    const delta = (attrs[key] ?? 0) - (oldBase[key] ?? 0)
    return [key, Math.max(0, Math.min(attrHardLimit(key, gk), newBase[key] + delta))]
  })) as Attributes
}

export function syncYouthCeilings(player: Player, gk: boolean): void {
  if (!player.ceilings) return
  player.ceilings = Object.fromEntries(ALL_ATTRIBUTES.map(key => {
    const raw = player.ceilings[key] ?? 0
    const cap = isMainAttr(key, gk)
      ? Math.min(MAIN_ATTR_HARD_MAX, MAIN_ATTR_MAX + playerEmbeddedCeilingBonus(player, key, Math.min(MAIN_ATTR_MAX, raw)))
      : attrLimit(key, gk)
    return [key, Math.min(cap, Math.max(raw, player.baseAttrs[key] ?? 0))]
  })) as Attributes
}

type ParsedAcademyId =
  | { kind: 's4'; gameSeed: number; slot: string; playerSeed: number }
  | { kind: 'initial'; gameSeed: number; slot: string; batchKey: 'initial'; slotIndex: number; count: number; preferSlotZero: false; playerSeed: number }
  | { kind: 'intake'; gameSeed: number; slot: string; batchKey: string; period: number; refreshCount?: number; slotIndex: number; count: number; preferSlotZero: true; playerSeed: number }

function parseAcademyPlayerId(id: string): ParsedAcademyId | null {
  const s4 = /^academy-(-?\d+)-(downtime-s4)-([0-9a-z]+)$/.exec(id)
  if (s4) {
    const gameSeed = Number(s4[1])
    const playerSeed = parseInt(s4[3], 36)
    if (Number.isSafeInteger(gameSeed) && Number.isSafeInteger(playerSeed) && playerSeed >= 0 && playerSeed < 0x7fffffff) {
      return { kind: 's4', gameSeed, slot: s4[2], playerSeed }
    }
    return null
  }
  const initial = /^academy-(-?\d+)-initial-(\d+)-([0-9a-z]+)$/.exec(id)
  if (initial) {
    const gameSeed = Number(initial[1])
    const slotIndex = Number(initial[2])
    const playerSeed = parseInt(initial[3], 36)
    if (Number.isSafeInteger(gameSeed) && Number.isSafeInteger(slotIndex) && slotIndex >= 0 && slotIndex < INITIAL_POSITIONS.length
      && Number.isSafeInteger(playerSeed) && playerSeed >= 0 && playerSeed < 0x7fffffff) {
      return { kind: 'initial', gameSeed, slot: `initial-${slotIndex}`, batchKey: 'initial', slotIndex, count: INITIAL_POSITIONS.length, preferSlotZero: false, playerSeed }
    }
    return null
  }
  const refresh = /^academy-(-?\d+)-(intake-(\d+)-refresh-(\d+))-(\d+)-([0-9a-z]+)$/.exec(id)
  if (refresh) {
    const gameSeed = Number(refresh[1])
    const batchKey = refresh[2]
    const period = Number(refresh[3])
    const refreshCount = Number(refresh[4])
    const slotIndex = Number(refresh[5])
    const playerSeed = parseInt(refresh[6], 36)
    if (Number.isSafeInteger(gameSeed) && Number.isSafeInteger(period) && period >= 0
      && Number.isSafeInteger(refreshCount) && refreshCount >= 1
      && Number.isSafeInteger(slotIndex) && slotIndex >= 0 && slotIndex < YOUTH_INTAKE_SIZE
      && Number.isSafeInteger(playerSeed) && playerSeed >= 0 && playerSeed < 0x7fffffff) {
      return { kind: 'intake', gameSeed, slot: `${batchKey}-${slotIndex}`, batchKey, period, refreshCount, slotIndex, count: YOUTH_INTAKE_SIZE, preferSlotZero: true, playerSeed }
    }
    return null
  }
  const intake = /^academy-(-?\d+)-(intake-(\d+))-(\d+)-([0-9a-z]+)$/.exec(id)
  if (intake) {
    const gameSeed = Number(intake[1])
    const batchKey = intake[2]
    const period = Number(intake[3])
    const slotIndex = Number(intake[4])
    const playerSeed = parseInt(intake[5], 36)
    if (Number.isSafeInteger(gameSeed) && Number.isSafeInteger(period) && period >= 0
      && Number.isSafeInteger(slotIndex) && slotIndex >= 0 && slotIndex < YOUTH_INTAKE_SIZE
      && Number.isSafeInteger(playerSeed) && playerSeed >= 0 && playerSeed < 0x7fffffff) {
      return { kind: 'intake', gameSeed, slot: `${batchKey}-${slotIndex}`, batchKey, period, slotIndex, count: YOUTH_INTAKE_SIZE, preferSlotZero: true, playerSeed }
    }
  }
  return null
}

function defaultYouthPlan(player: Player): YouthPlan {
  const gk = (player.basePositions?.GK ?? player.positions.GK) > 0
  if (gk) return { position: 'GK', focus: 'balanced' }
  const detailed = player.baseDetailedPositions ?? player.detailedPositions
  let best: DetailedPosition | undefined
  let bestVal = -1
  if (detailed) {
    for (const pos of DETAILED_POSITIONS) {
      if (pos === 'GK') continue
      const val = detailed[pos] ?? 0
      if (val > bestVal) {
        bestVal = val
        best = pos
      }
    }
  }
  if (best && bestVal > 0) return { position: best, focus: 'balanced' }
  const posMap = player.basePositions ?? player.positions
  const coarse = (['CB', 'W', 'CM', 'ST'] as ('CB' | 'W' | 'CM' | 'ST')[]).sort((a, b) => (posMap[b] ?? 0) - (posMap[a] ?? 0))[0]
  const fallback: Record<'CB' | 'W' | 'CM' | 'ST', DetailedPosition> = { CB: 'CB', W: 'RWF', CM: 'CMF', ST: 'CF' }
  return { position: fallback[coarse], focus: 'balanced' }
}

function attrsClose(a: Attributes | undefined, b: Attributes | undefined): boolean {
  if (!a || !b) return true
  for (const key of ALL_ATTRIBUTES) {
    if (Math.abs((a[key] ?? 0) - (b[key] ?? 0)) > 1e-4) return false
  }
  return true
}

function seasonEndForTimestamp(anchorAt: number, season: Pick<SeasonState, 'startedAt' | 'clockShift' | 'index'> | undefined): number {
  if (!season || !Number.isFinite(season.startedAt)) return anchorAt + YOUTH_WEEK_MS
  const currentEnd = seasonEndAt(season.startedAt, season.clockShift ?? 0)
  if (anchorAt >= currentEnd) return anchorAt
  if (anchorAt >= season.startedAt) return currentEnd
  const maxSeasonsBefore = Math.max(0, (season.index ?? 1) - 1)
  const rawSeasonsBefore = Math.ceil((season.startedAt - anchorAt) / YOUTH_WEEK_MS)
  const seasonsBefore = Math.min(maxSeasonsBefore, Math.max(1, rawSeasonsBefore))
  return currentEnd - seasonsBefore * YOUTH_WEEK_MS
}

function rollAgeFromFloats(f1: number, f2: number, youngChance?: number): number {
  if (youngChance === undefined) return 14 + Math.min(4, Math.floor(f2 * 5))
  return f1 < youngChance ? 14 + Math.min(1, Math.floor(f2 * 2)) : 16 + Math.min(2, Math.floor(f2 * 3))
}

function evalGeneratedSpecV3(target: IntakeStarTarget, profile: AcademyIntakeProfile, f0: number, f1: number, f2: number, f3: number) {
  let ceiling: number
  let initialAge: number
  if (target === 'star50') {
    ceiling = 230 + f0 * 10
    initialAge = rollAgeFromFloats(f1, f2, profile.goldenYoungAgeChance)
  } else if (target === 'star45') {
    ceiling = 220 + f0 * 9.9
    initialAge = rollAgeFromFloats(f1, f2, profile.youngAgeChance)
  } else if (target === 'star40') {
    ceiling = f0 < 0.5 ? 210 + f1 * 5 : 215 + f1 * 4.9
    initialAge = rollAgeFromFloats(f1, f2)
  } else {
    ceiling = f0 < 0.35 ? 200 + f1 * 19.5 : 190 + f1 * 19.5
    initialAge = rollAgeFromFloats(f1, f2)
  }
  const initialCa = initialAge <= 15 ? 60 + f3 * 30 : initialAge <= 17 ? 85 + f3 * 30 : 105 + f3 * 20
  return { ceiling, initialAge, initialCa }
}

function evalGeneratedSpecV2(target: IntakeStarTarget, profile: AcademyIntakeProfile, f0: number, f1: number, f2: number, f3: number) {
  let ceiling: number
  let initialAge: number
  if (target === 'star50') {
    ceiling = 266 + f0 * 8
    initialAge = rollAgeFromFloats(f1, f2, profile.goldenYoungAgeChance)
  } else if (target === 'star45') {
    ceiling = 238 + f0 * 17
    initialAge = rollAgeFromFloats(f1, f2, profile.youngAgeChance)
  } else if (target === 'star40') {
    ceiling = f0 < 0.5 ? 210 + f1 * 15 : 220 + f1 * 17.5
    initialAge = rollAgeFromFloats(f1, f2)
  } else {
    ceiling = f0 < 0.35 ? 190 + f1 * 35 : 190 + f1 * 19.5
    initialAge = rollAgeFromFloats(f1, f2)
  }
  const initialCa = initialAge <= 15 ? 75 + f3 * 35 : initialAge <= 17 ? 105 + f3 * 30 : 125 + f3 * 20
  return { ceiling, initialAge, initialCa }
}

function evalGeneratedSpecV1(f0: number, f1: number, f2: number, f3: number) {
  const range = f0 < 0.01 ? { min: 250, max: 280 }
    : f0 < 0.06 ? { min: 220, max: 255 }
    : f0 < 0.30 ? { min: 190, max: 225 }
    : { min: 190, max: 210 }
  const ceiling = range.min + f1 * (range.max - range.min)
  const initialAge = 14 + Math.min(4, Math.floor(f2 * 5))
  const initialCa = initialAge <= 15 ? 60 + f3 * 40 : initialAge <= 17 ? 80 + f3 * 45 : 100 + f3 * 45
  return { ceiling, initialAge, initialCa }
}

/**
 * 一次性为旧存档已正式提拔（但当年提拔时删除了青训营记录）的青训球员恢复原定基础 CA 目标与成长进度。
 * 优先按原始生成种子与设施记录精确重演，绝不拿 1500 标尺的 player.pa 充当青训目标。
 */
export function recoverLegacyPromotedYouthDevelopment(
  player: Player,
  originSources: readonly YouthOriginSource[],
  fallback?: { season?: Pick<SeasonState, 'startedAt' | 'clockShift' | 'index'>; seed?: number; now?: number },
): boolean {
  const origin = player?.youthOrigin
  if (!origin || origin.promotedAt === undefined || origin.aiIntake || origin.development) return false
  const currentCa = youthCA(player)
  const parsed = parseAcademyPlayerId(player.id)
  const plan = defaultYouthPlan(player)
  const promotedAt = Math.max(origin.enrolledAt, origin.promotedAt)
  const basePeriods = Math.max(0, Math.floor((promotedAt - origin.enrolledAt) / DAY_MS))

  if (parsed) {
    const rankedSources = [...originSources]
      .filter((source) => source && source.seed === parsed.gameSeed)
      .sort((a, b) => {
        const score = (source: YouthOriginSource) => {
          let s = 0
          if (origin.originAccountId && source.accountId === origin.originAccountId) s += 4
          const squadKey = source.world?.clubs.find((c) => c.id === 'player')?.squadKey ?? 'player'
          if (origin.originClubId && squadKey === origin.originClubId) s += 2
          if (source.clubName === origin.club) s += 1
          return s
        }
        return score(b) - score(a)
      })

    for (const source of rankedSources) {
      const squadKey = source.world?.clubs.find((c) => c.id === 'player')?.squadKey
      const identities = [...new Set([
        `${source.createdAt}:${squadKey ?? source.clubName}`,
        `${source.createdAt}:${source.clubName}`,
        ...(origin.originClubId ? [`${source.createdAt}:${origin.originClubId}`] : []),
        ...(origin.club ? [`${source.createdAt}:${origin.club}`] : []),
      ])]
      for (const identity of identities) {
        const rng = derivedRng(parsed.gameSeed, 'youth-v1', identity, parsed.slot)
        const f0 = rng.float()
        const f1 = rng.float()
        const f2 = rng.float()
        const f3 = rng.float()
        const f4 = rng.float()
        rng.float() // player.number
        const f6 = rng.float() // speed
        const seedAtStep2 = Math.min(0x7fffffff - 1, Math.floor(f1 * 0x7fffffff))
        const seedAtStep5 = Math.min(0x7fffffff - 1, Math.floor(f4 * 0x7fffffff))

        if ((parsed.kind === 's4' || parsed.slotIndex === 0) && seedAtStep2 === parsed.playerSeed) {
          const isS4 = parsed.kind === 's4'
          const spec = isS4 ? S4_YOUTH_COMPENSATION : YOUTH_DOWNTIME_COMPENSATION
          const anchorAt = isS4
            ? origin.enrolledAt
            : parsed.kind === 'intake' && source.youth
              ? source.youth.startedAt + parsed.period * YOUTH_WEEK_MS
              : origin.enrolledAt
          const anchorSeasonEnd = seasonEndForTimestamp(anchorAt, source.season)
          const endsAt = isS4
            ? Math.max(origin.enrolledAt + 1, anchorSeasonEnd)
            : Math.max(anchorAt, anchorSeasonEnd) + (18 - spec.age) * YOUTH_WEEK_MS
          player.youthOrigin = {
            ...origin,
            development: {
              targetCa: Math.max(currentCa, spec.ceiling),
              initialCa: spec.initialCa,
              speed: spec.minSpeed + f0 * 0.2,
              endsAt,
              settledAt: promotedAt,
              periods: basePeriods,
              plan,
              seed: parsed.gameSeed,
            },
          }
          return true
        }

        if (parsed.kind !== 's4' && seedAtStep5 === parsed.playerSeed) {
          const anchorAt = parsed.kind === 'initial'
            ? (source.youth?.startedAt ?? origin.enrolledAt)
            : parsed.refreshCount === undefined && source.youth
              ? source.youth.startedAt + parsed.period * YOUTH_WEEK_MS
              : origin.enrolledAt
          const facilities = source.youth?.facilities ?? []
          const stageAtGeneration = [...facilities].reverse().find((f) => f.at <= anchorAt)?.stage
            ?? facilities[0]?.stage
            ?? source.economy?.academy
            ?? 1
          const level = academyLevelForStage(stageAtGeneration)
          const resolveTarget = (profiles: Record<1 | 2 | 3 | 4 | 5, AcademyIntakeProfile>, lvl: 1 | 2 | 3 | 4 | 5) => {
            const planRng = derivedRng(parsed.gameSeed, 'youth-intake-plan-v2', identity, parsed.batchKey)
            return planIntakeTargets(planRng, parsed.count, profiles[lvl], parsed.preferSlotZero)[parsed.slotIndex]
          }
          let spec = evalGeneratedSpecV3(resolveTarget(ACADEMY_INTAKE_PROFILES, level), ACADEMY_INTAKE_PROFILES[level], f0, f1, f2, f3)
          if (currentCa > spec.ceiling + 0.5) {
            const v2 = evalGeneratedSpecV2(resolveTarget(LEGACY_ACADEMY_INTAKE_PROFILES_V1, level), LEGACY_ACADEMY_INTAKE_PROFILES_V1[level], f0, f1, f2, f3)
            if (currentCa <= v2.ceiling + 0.5) {
              spec = v2
            } else {
              const v1 = evalGeneratedSpecV1(f0, f1, f2, f3)
              spec = v1.ceiling >= v2.ceiling ? v1 : v2
            }
          }
          const anchorSeasonEnd = seasonEndForTimestamp(anchorAt, source.season)
          const endsAt = Math.max(anchorAt, anchorSeasonEnd) + Math.max(0, 18 - spec.initialAge) * YOUTH_WEEK_MS
          player.youthOrigin = {
            ...origin,
            development: {
              targetCa: Math.max(currentCa, spec.ceiling),
              initialCa: Math.min(currentCa, spec.initialCa),
              speed: 0.8 + f6 * 0.4,
              endsAt,
              settledAt: promotedAt,
              periods: basePeriods,
              plan,
              seed: parsed.gameSeed,
            },
          }
          return true
        }
      }
    }
  }

  // 无匹配原账号（如联机原账号已清理或测试合成球员）：绝不用 player.pa，仅对明确未达最低毕业线的球员保守恢复。
  if (parsed?.kind === 's4') {
    const anchorSeasonEnd = seasonEndForTimestamp(origin.enrolledAt, fallback?.season)
    player.youthOrigin = {
      ...origin,
      development: {
        targetCa: Math.max(currentCa, S4_YOUTH_COMPENSATION.ceiling),
        initialCa: S4_YOUTH_COMPENSATION.initialCa,
        speed: S4_YOUTH_COMPENSATION.minSpeed,
        endsAt: Math.max(origin.enrolledAt + 1, anchorSeasonEnd),
        settledAt: promotedAt,
        periods: basePeriods,
        plan,
        seed: parsed.gameSeed,
      },
    }
    return true
  }

  if (currentCa >= YOUTH_TIERS.ordinary.min - 1e-6) {
    player.youthOrigin = {
      ...origin,
      development: {
        targetCa: currentCa,
        initialCa: currentCa,
        speed: 1,
        endsAt: promotedAt,
        settledAt: promotedAt,
        periods: basePeriods,
        plan,
        seed: parsed?.gameSeed ?? fallback?.seed ?? 1,
      },
    }
    return true
  }

  const refNow = fallback?.now ?? promotedAt
  const seasonsSinceEnrolled = Math.max(0, Math.floor((refNow - origin.enrolledAt) / YOUTH_WEEK_MS))
  const estimatedInitialAge = clamp((player.age ?? 18) - seasonsSinceEnrolled, 14, 18)
  const anchorSeasonEnd = seasonEndForTimestamp(origin.enrolledAt, fallback?.season)
  const endsAt = Math.max(origin.enrolledAt, anchorSeasonEnd) + Math.max(0, 18 - estimatedInitialAge) * YOUTH_WEEK_MS
  player.youthOrigin = {
    ...origin,
    development: {
      targetCa: YOUTH_TIERS.ordinary.min,
      initialCa: currentCa,
      speed: 1,
      endsAt,
      settledAt: promotedAt,
      periods: basePeriods,
      plan,
      seed: parsed?.gameSeed ?? fallback?.seed ?? 1,
    },
  }
  return true
}

export function settlePromotedYouthPlayer(
  player: Player,
  now: number,
  options: {
    facilityStage?: number
    facilityStageAt?: (at: number) => number
    seed?: number
    matchFactorFor?: (from: number, to: number) => { factor: number; minutes: number }
    pendingMatch?: (from: number, to: number) => boolean
    isUntrained?: (player: Player, baseAttrs: Attributes) => boolean
  } = {},
): { changed: boolean; currentAttrsChanged: boolean } {
  const origin = player?.youthOrigin
  const dev = origin?.development
  if (!origin || origin.promotedAt === undefined || origin.aiIntake || !dev) {
    return { changed: false, currentAttrsChanged: false }
  }
  if (dev.settledAt >= dev.endsAt) return { changed: false, currentAttrsChanged: false }
  const plan = validYouthPlan(player, dev.plan) ? dev.plan : defaultYouthPlan(player)
  const syncCurrentAttrs = options.isUntrained
    ? options.isUntrained(player, player.baseAttrs)
    : (!player.equippedCardId && player.version === 0 && attrsClose(player.attrs, player.baseAttrs))
  let changed = false
  let currentAttrsChanged = false
  for (let steps = 0; steps < 40 && dev.settledAt < dev.endsAt; steps++) {
    const from = dev.settledAt
    const to = Math.min(from + DAY_MS, dev.endsAt)
    if (to > now || options.pendingMatch?.(from, to)) break
    const stage = options.facilityStageAt ? options.facilityStageAt(from) : (options.facilityStage ?? 1)
    const before = youthCA(player)
    const progress = clamp((before - dev.initialCa) / Math.max(1, dev.targetCa - dev.initialCa), 0, 1)
    const potentialScale = clamp((dev.targetCa - dev.initialCa) / 120, 0.95, 1.52)
    const daysRemaining = (dev.endsAt - from) / DAY_MS
    const trainingAge = 18 - Math.max(0, Math.ceil(daysRemaining / 7) - 1)
    const ageFactor = trainingAge >= 18 ? 1.45 : trainingAge >= 16 ? 1.18 : 1.0
    const match = options.matchFactorFor ? options.matchFactorFor(from, to) : { factor: 1, minutes: 0 }
    const growthDays = (to - from) / DAY_MS
    const rollSeed = Number.isFinite(dev.seed) ? dev.seed : (options.seed ?? 1)
    const budget = YOUTH_BASE_GROWTH * potentialScale * dev.speed * ageFactor * (1 - 0.35 * progress) * youthDailyRoll(rollSeed, player.id, dev.periods, stage) * match.factor * growthDays
    const gained = growYouthAttributes(player, plan, budget, dev.targetCa, syncCurrentAttrs)
    const coarse = DETAILED_TO_POSITION[plan.position]
    const proficiency = Math.min(100, (player.baseDetailedPositions?.[plan.position] ?? 0) + 3 * growthDays)
    player.baseDetailedPositions = { ...player.baseDetailedPositions, [plan.position]: proficiency }
    player.basePositions[coarse] = Math.max(player.basePositions[coarse], proficiency)
    if (syncCurrentAttrs) {
      player.detailedPositions = { ...player.baseDetailedPositions }
      player.positions = { ...player.basePositions }
    } else {
      if (player.detailedPositions) {
        player.detailedPositions = { ...player.detailedPositions, [plan.position]: Math.max(player.detailedPositions[plan.position] ?? 0, proficiency) }
      }
      player.positions[coarse] = Math.max(player.positions[coarse], proficiency)
    }
    const after = youthCA(player)
    if (player.pa < Math.max(dev.targetCa, after)) player.pa = Math.max(player.pa, dev.targetCa, after)
    dev.periods += 1
    dev.settledAt = to
    changed = true
    if (syncCurrentAttrs && gained > 1e-8) currentAttrsChanged = true
  }
  return { changed, currentAttrsChanged }
}

function syncPromotedYouthMirror(target: Player, source: Player): void {
  const wasUntrained = !target.equippedCardId && target.version === 0 && attrsClose(target.attrs, target.baseAttrs)
  target.baseAttrs = { ...source.baseAttrs }
  target.basePositions = { ...source.basePositions }
  target.baseDetailedPositions = source.baseDetailedPositions ? { ...source.baseDetailedPositions } : target.baseDetailedPositions
  if (wasUntrained) {
    target.attrs = { ...source.baseAttrs }
    target.positions = { ...source.basePositions }
    target.detailedPositions = source.baseDetailedPositions ? { ...source.baseDetailedPositions } : target.detailedPositions
  } else {
    for (const pos of Object.keys(source.basePositions) as Position[]) {
      target.positions[pos] = Math.max(target.positions[pos] ?? 0, source.basePositions[pos] ?? 0)
    }
    if (target.detailedPositions && source.baseDetailedPositions) {
      for (const pos of DETAILED_POSITIONS) {
        if (source.baseDetailedPositions[pos] !== undefined) {
          target.detailedPositions[pos] = Math.max(target.detailedPositions[pos] ?? 0, source.baseDetailedPositions[pos] ?? 0)
        }
      }
    }
  }
  if (source.ceilings) syncYouthCeilings(target, (target.basePositions?.GK ?? target.positions.GK) > 0)
  target.pa = Math.max(target.pa, source.pa)
  if (source.youthOrigin) target.youthOrigin = structuredClone(source.youthOrigin)
}

/** 结算单支 AI 球队（含其 signings 账本）购入或租入的已提拔青训球员的每日基础成长。 */
export function settleAIYouthGrowthForClub(
  team: AITeam | undefined,
  state: AIClubState | undefined,
  now: number,
  options: {
    originSources?: readonly YouthOriginSource[]
    season?: Pick<SeasonState, 'startedAt' | 'clockShift' | 'index'>
    seed?: number
  } = {},
): boolean {
  const stage = clamp(state?.economy?.academy ?? 1, 1, 25)
  const originSources = options.originSources ?? []
  const fallback = { season: options.season, seed: options.seed, now }
  const handled = new Set<string>()
  let changed = false
  let lineupRefreshNeeded = false

  if (team?.players?.length) {
    for (const player of team.players) {
      if (!player?.youthOrigin || player.youthOrigin.promotedAt === undefined || player.youthOrigin.aiIntake) continue
      handled.add(player.id)
      const recovered = recoverLegacyPromotedYouthDevelopment(player, originSources, fallback)
      const oldBaseCa = youthCA(player)
      const result = settlePromotedYouthPlayer(player, now, { facilityStage: stage, seed: options.seed })
      if (recovered || result.changed) {
        changed = true
        if (result.currentAttrsChanged) {
          lineupRefreshNeeded = true
          if (state?.cards) {
            const owner = `${player.id}|${player.enName}`
            const newCa = caOf(player.attrs, player.positions.GK > 0)
            for (const card of Object.values(state.cards)) {
              if (!card || card.owner !== owner) continue
              if (card.rating <= oldBaseCa + 0.5) {
                card.rating = newCa
                card.attrs = { ...player.attrs }
              }
            }
          }
        }
        const signing = state?.signings?.find((item) => item.id === player.id)
        if (signing && signing !== player) syncPromotedYouthMirror(signing, player)
      }
    }
    if (lineupRefreshNeeded) refreshAILineup(team)
  }

  if (state?.signings?.length) {
    for (const signing of state.signings) {
      if (handled.has(signing.id)) continue
      if (!signing?.youthOrigin || signing.youthOrigin.promotedAt === undefined || signing.youthOrigin.aiIntake) continue
      const recovered = recoverLegacyPromotedYouthDevelopment(signing, originSources, fallback)
      const result = settlePromotedYouthPlayer(signing, now, { facilityStage: stage, seed: options.seed })
      if (recovered || result.changed) changed = true
    }
  }

  return changed
}

/** 单机世界：结算所有 AI 球队（本分区、跨区快照及账本签约）持有的已提拔青训成长。 */
export function settleAIYouthGrowth(game: GameState, now = Date.now(), options?: SettleYouthOptions): boolean {
  const originSources = options?.originSources ?? [game]
  const handledClubs = new Set<string>()
  let changed = false
  for (const team of game.aiTeams ?? []) {
    handledClubs.add(team.id)
    const state = game.aiClubs?.[team.id]
    if (settleAIYouthGrowthForClub(team, state, now, { originSources, season: game.season, seed: game.seed })) {
      changed = true
    }
  }
  for (const [clubId, team] of Object.entries(game.world?.transferTeams ?? {})) {
    if (handledClubs.has(clubId)) continue
    handledClubs.add(clubId)
    const state = game.aiClubs?.[clubId]
    if (settleAIYouthGrowthForClub(team, state, now, { originSources, season: game.season, seed: game.seed })) {
      changed = true
    }
  }
  for (const [clubId, state] of Object.entries(game.aiClubs ?? {})) {
    if (handledClubs.has(clubId)) continue
    if (settleAIYouthGrowthForClub(undefined, state, now, { originSources, season: game.season, seed: game.seed })) {
      changed = true
    }
  }
  return changed
}

/**
 * 一次性修复旧版偏科青训球员的基础属性分布（保留原基础 CA 与已获得的一线队培养差额）。
 * 适用于共享世界自由池、球队名册等独立 Player 对象。
 */
export function repairLegacyYouthPlayer(player: Player, options?: { isSpecialized?: boolean; skipRebalance?: boolean }): boolean {
  if (!player?.youthOrigin || player.youthOrigin.attrBalanceVersion === 1) return false
  const gk = (player.basePositions?.GK ?? player.positions?.GK ?? 0) > 0
  if (!options?.skipRebalance) {
    const oldBase = { ...(player.baseAttrs ?? player.attrs) }
    const nextBase = rebalanceLegacyYouthBaseAttrs(oldBase, gk, Boolean(options?.isSpecialized))
    player.baseAttrs = nextBase
    player.attrs = shiftAttrsByBaseDelta(player.attrs ?? oldBase, oldBase, nextBase, gk)
    syncYouthCeilings(player, gk)
  }
  player.youthOrigin = { ...player.youthOrigin, attrBalanceVersion: 1 }
  return true
}

function memberMostlySpecialized(member: YouthMember): boolean {
  let totalCa = 0
  let specCa = 0
  for (const entry of member.growth ?? []) {
    const gain = Math.max(0, entry.caAfter - entry.caBefore)
    totalCa += gain
    if (entry.plan?.focus && entry.plan.focus !== 'balanced') specCa += gain
  }
  if (totalCa > 1e-6) return specCa > totalCa * 0.4
  return member.plan?.focus !== 'balanced'
}

/**
 * 一次性修复存档内所有旧版在营、征召、已提拔（含球员卡/培养中/待确认）以及自由市场/挂牌中的青训球员偏科属性。
 * 严格保持原基础 CA 不变，不削减老球员潜力上限，且对新招募青训自动跳过。
 */
export function repairLegacyYouthAttributes(game: GameState): boolean {
  let changed = false
  const youth = game.youth
  if (youth) {
    for (const member of youth.members ?? []) {
      const live = youthPlayer(game, member)
      const grown = (member.growth?.length ?? 0) > 0
      const repaired = repairLegacyYouthPlayer(live, {
        isSpecialized: memberMostlySpecialized(member),
        skipRebalance: !grown,
      })
      if (repaired) {
        if (!live.equippedCardId && live.version === 0) live.attrs = { ...live.baseAttrs }
        member.player = live
        changed = true
      } else if (member.player !== live && member.player.youthOrigin?.attrBalanceVersion !== 1) {
        member.player = live
        changed = true
      }
    }
    for (const candidate of youth.intake?.candidates ?? []) {
      if (repairLegacyYouthPlayer(candidate.player, { skipRebalance: true })) changed = true
    }
  }
  for (const player of game.roster ?? []) {
    if (!player?.youthOrigin || player.youthOrigin.attrBalanceVersion === 1) continue
    const gk = (player.basePositions?.GK ?? player.positions?.GK ?? 0) > 0
    const oldBase = { ...(player.baseAttrs ?? player.attrs) }
    const nextBase = rebalanceLegacyYouthBaseAttrs(oldBase, gk, false)
    player.baseAttrs = nextBase
    syncYouthCeilings(player, gk)
    player.youthOrigin = { ...player.youthOrigin, attrBalanceVersion: 1 }
    let matchedEquipped = false
    for (const card of game.cards ?? []) {
      if (card.playerId !== player.id) continue
      card.attrs = shiftAttrsByBaseDelta(card.attrs, oldBase, nextBase, gk)
      if (player.equippedCardId && card.id === player.equippedCardId) {
        player.attrs = { ...card.attrs }
        matchedEquipped = true
      }
    }
    if (!matchedEquipped) {
      player.attrs = shiftAttrsByBaseDelta(player.attrs ?? oldBase, oldBase, nextBase, gk)
    }
    const session = game.training?.[player.id]
    if (session?.candidate) {
      session.candidate.baseAttrs = { ...nextBase }
      session.candidate.attrs = shiftAttrsByBaseDelta(session.candidate.attrs, oldBase, nextBase, gk)
      syncYouthCeilings(session.candidate, gk)
      if (session.candidate.youthOrigin) {
        session.candidate.youthOrigin = { ...session.candidate.youthOrigin, attrBalanceVersion: 1 }
      }
    }
    const pendingCandidate = game.candidates?.[player.id]
    if (pendingCandidate) {
      pendingCandidate.baseAttrs = { ...nextBase }
      pendingCandidate.attrs = shiftAttrsByBaseDelta(pendingCandidate.attrs, oldBase, nextBase, gk)
      syncYouthCeilings(pendingCandidate, gk)
      if (pendingCandidate.youthOrigin) {
        pendingCandidate.youthOrigin = { ...pendingCandidate.youthOrigin, attrBalanceVersion: 1 }
      }
    }
    changed = true
  }
  for (const list of [game.freeStars ?? [], game.reserveStars ?? []]) {
    for (const player of list) {
      if (repairLegacyYouthPlayer(player)) changed = true
    }
  }
  for (const listing of game.market?.listings ?? []) {
    if (repairLegacyYouthPlayer(listing.player)) changed = true
  }
  return changed
}
/** 到期兑现潜力，优先按培养方向分配；该方向点满后用其他可成长属性补足。 */
function completeYouthPotential(player: Player, plan: YouthPlan, ceiling: number): void {
  growYouthAttributes(player, plan, ceiling - youthCA(player), ceiling)
  if (youthCA(player) >= ceiling - 1e-8) return

  const gk = player.basePositions.GK > 0
  const base = player.baseAttrs
  const attrsAt = (fraction: number): Attributes => Object.fromEntries(ALL_ATTRIBUTES.map(key => [
    key, base[key] + Math.max(0, attrLimit(key, gk) - base[key]) * fraction,
  ])) as Attributes
  let lo = 0, hi = 1
  for (let step = 0; step < 60; step++) {
    const mid = (lo + hi) / 2
    if (caOf(attrsAt(mid), gk) <= ceiling) lo = mid
    else hi = mid
  }
  player.baseAttrs = attrsAt(lo)
  player.attrs = { ...player.baseAttrs }
}

function pendingOfficialMatch(game: GameState, from: number, to: number): boolean {
  if (game.activeMatch?.context.isLeague && game.activeMatch.startedAt >= from && game.activeMatch.startedAt < to) return true
  if (game.season.fixtures.some(f => f.isPlayer && !f.played && f.kickoffAt !== undefined && f.kickoffAt >= from && f.kickoffAt < to)) return true
  const clubId = game.world?.clubs.find(c => c.id === 'player')?.squadKey ?? 'player'
  return game.world?.seasonCups?.cups.some(c => c.rounds.some(r => r.fixtures.some(f => !f.played && (f.homeId === clubId || f.awayId === clubId || f.homeId === 'player' || f.awayId === 'player') && f.kickoffAt >= from && f.kickoffAt < to))) ?? false
}
export function settleYouth(game: GameState, now = Date.now(), options?: SettleYouthOptions): boolean {
  let changed = ensureYouth(game, now)
  if (repairLegacyYouthAttributes(game)) changed = true
  const youth = game.youth!
  const originSources = options?.originSources ?? [game]
  const fallback = { season: game.season, seed: game.seed, now }
  // 一次性为旧存档已提拔青训（一线队、市场挂牌及自由池）找回原定基础 CA 目标。
  for (const player of [...(game.roster ?? []), ...(game.freeStars ?? []), ...(game.market?.listings.map(l => l.player) ?? [])]) {
    if (recoverLegacyPromotedYouthDevelopment(player, originSources, fallback)) changed = true
  }
  // Reuse each existing ordinary prospect's percentile; no reroll, no current-attribute boost.
  for (const member of [...youth.members, ...youth.intake.candidates]) {
    if (member.balanceVersion === 2) continue
    if (member.tier === 'ordinary') {
      const percentile = clamp((member.ceiling - 160) / 35, 0, 1)
      member.ceiling = Math.max(member.ceiling, 190 + percentile * 20)
    }
    member.balanceVersion = 2
    changed = true
  }
  // Observe upgrades at their actual effective time, never apply them retroactively.
  if (observeYouthFacility(game, now)) changed = true
  if (game.shared) for (const record of [...game.matchHistory, ...game.challengeHistory]) if (recordYouthMatch(game, record)) changed = true
  for (const member of youth.members) {
    const player = youthPlayer(game, member)
    if (!member.calledUp && settleCondition(player, now)) changed = true
    // Age remains aligned with the club season, including offline catch-up.
    const age = Math.min(19, member.initialAge + Math.max(0, game.season.index - member.joinedSeason))
    if (player.age !== age) { player.age = age; changed = true }
    // S4 补偿随日常训练成长，留营到当季结束时免费补足剩余潜力。
    const guaranteeDue = now >= member.endsAt && (member.guidance?.elite === true || member.compensationId === S4_YOUTH_COMPENSATION_ID)
    for (let steps = 0; steps < 40 && member.settledAt < member.endsAt; steps++) {
      const from = member.settledAt
      // 到期保底不等尚未公布的比赛；旧档遇到超长未结算周期也在本次收尾。
      const to = guaranteeDue && steps === 39 ? member.endsAt : Math.min(from + DAY_MS, member.endsAt)
      if (to > now || (!guaranteeDue && pendingOfficialMatch(game, from, to))) break
      const plan = [...member.plans].reverse().find(p => p.at <= from)?.plan ?? member.plans[0].plan
      const stage = [...youth.facilities].reverse().find(f => f.at <= from)?.stage ?? 1
      const before = youthCA(player)
      const progress = clamp((before - member.initialCa) / Math.max(1, member.ceiling - member.initialCa), 0, 1)
      const potentialScale = clamp((member.ceiling - member.initialCa) / 120, 0.95, 1.52)
      const daysRemaining = (member.endsAt - from) / DAY_MS
      const trainingAge = 18 - Math.max(0, Math.ceil(daysRemaining / 7) - 1)
      const ageFactor = trainingAge >= 18 ? 1.45 : trainingAge >= 16 ? 1.18 : 1.0
      const match = youthMatchFactor(youth, player.id, from, to)
      const advancedAt = member.guidance?.advancedAt
      const boostedMs = advancedAt === undefined ? 0 : Math.max(0, to - Math.max(from, advancedAt))
      const growthDays = (to - from + (YOUTH_ADVANCED_GUIDANCE_MULTIPLIER - 1) * boostedMs) / DAY_MS
      const budget = YOUTH_BASE_GROWTH * potentialScale * member.speed * ageFactor * (1 - 0.35 * progress) * youthDailyRoll(game.seed, player.id, member.growth.length, stage) * match.factor * growthDays
      if (guaranteeDue && to === member.endsAt) completeYouthPotential(player, plan, member.ceiling)
      else growYouthAttributes(player, plan, budget, member.ceiling)
      const coarse = DETAILED_TO_POSITION[plan.position]
      const proficiency = Math.min(100, (player.baseDetailedPositions?.[plan.position] ?? 0) + 3 * growthDays)
      player.baseDetailedPositions = { ...player.baseDetailedPositions, [plan.position]: proficiency }
      player.detailedPositions = { ...player.baseDetailedPositions }
      player.basePositions[coarse] = Math.max(player.basePositions[coarse], proficiency)
      player.positions = { ...player.basePositions }
      member.growth.push({ at: to, caBefore: before, caAfter: youthCA(player), minutes: match.minutes, matchFactor: match.factor, plan: { ...plan } })
      member.settledAt = to
      changed = true
    }
    member.player = player
  }
  // 正式提拔后尚未到达毕业期的青训球员，仍按原定青训潜力目标每日继续成长基础属性。
  for (const player of game.roster ?? []) {
    if (!player?.youthOrigin || player.youthOrigin.promotedAt === undefined || player.youthOrigin.aiIntake) continue
    const result = settlePromotedYouthPlayer(player, now, {
      facilityStageAt: (from) => [...youth.facilities].reverse().find(f => f.at <= from)?.stage ?? (game.economy?.academy ?? 1),
      seed: game.seed,
      matchFactorFor: (from, to) => youthMatchFactor(youth, player.id, from, to),
      pendingMatch: (from, to) => pendingOfficialMatch(game, from, to),
      isUntrained: (p) => !p.equippedCardId && p.version === 0,
    })
    if (result.changed) changed = true
  }
  if (!game.shared && settleAIYouthGrowth(game, now, { originSources })) changed = true
  const period = Math.max(0, Math.floor((now - youth.startedAt) / YOUTH_WEEK_MS))
  if (period > youth.intake.period) {
    const at = youth.startedAt + period * YOUTH_WEEK_MS
    const stageAtIntake = [...youth.facilities].reverse().find(f => f.at <= at)?.stage ?? game.economy?.academy ?? 1
    const seasonIndex = game.world?.seasonIndex ?? game.season.index
    const region = activeYouthScoutRegion(youth, seasonIndex)
    const positions = intakePositions(youth, period, seasonIndex)
    const grantDowntimeComp = Boolean(game.shared && !youth.compensations?.[YOUTH_DOWNTIME_COMPENSATION_ID])
    const s4Compensation = youth.intake.candidates.find(candidate => candidate.compensationId === S4_YOUTH_COMPENSATION_ID)
    const candidates = generateYouthBatch(game, now, `intake-${period}`, positions, stageAtIntake, true, region, grantDowntimeComp ? YOUTH_DOWNTIME_COMPENSATION_ID : undefined)
    youth.intake = { period, signed: [], candidates }
    if (grantDowntimeComp) {
      youth.compensations = { ...youth.compensations, [YOUTH_DOWNTIME_COMPENSATION_ID]: true }
    }
    // Candidates are generated once per period; appearance time doesn't change their identity or rolls.
    for (const candidate of candidates) {
      candidate.enrolledAt = at
      candidate.player.youthOrigin!.enrolledAt = at
    }
    if (s4Compensation) candidates.unshift(s4Compensation)
    changed = true
  }
  if (grantS4YouthCompensation(game, now)) changed = true
  if (settleScoutReport(game, now)) changed = true
  // Keep only appearances still needed by a pending daily settlement.
  youth.matches = youth.matches.filter(m =>
    youth.members.some(member => member.player.id === m.playerId && m.at >= member.settledAt)
    || (game.roster ?? []).some(player => {
      const dev = player.youthOrigin?.development
      return player.id === m.playerId && !!dev && dev.settledAt < dev.endsAt && m.at >= dev.settledAt
    }),
  )
  return changed
}

/** Offline fast-forward moves all academy anchors together without rerolling outcomes. */
export function shiftYouthClock(game: GameState, delta: number): void {
  const youth = game.youth
  if (!youth || !(delta > 0)) return
  youth.startedAt -= delta
  if (youth.scoutStartedAt !== undefined) youth.scoutStartedAt -= delta
  const prospects = [...(youth.scoutReport?.candidates ?? [])]
  if (youth.scoutInvestigation) {
    youth.scoutInvestigation.readyAt -= delta
    if (youth.scoutInvestigation.retained) prospects.push(youth.scoutInvestigation.retained)
  }
  for (const event of youth.facilities) event.at -= delta
  for (const match of youth.matches) match.at -= delta
  for (const member of [...youth.members, ...youth.intake.candidates, ...prospects]) {
    member.enrolledAt -= delta
    member.settledAt -= delta
    member.endsAt -= delta
    if (member.guidance?.advancedAt !== undefined) member.guidance.advancedAt -= delta
    for (const plan of member.plans) plan.at -= delta
    for (const growth of member.growth) growth.at -= delta
    if (!member.calledUp && member.player.recoveryAt !== undefined) member.player.recoveryAt -= delta
  }
  const players = new Set<Player>([
    ...game.roster,
    ...youth.members.map(m => m.player),
    ...youth.intake.candidates.map(m => m.player),
    ...prospects.map(m => m.player),
    ...(game.freeStars ?? []),
    ...(game.market?.listings.map(l => l.player) ?? []),
    ...(game.aiTeams?.flatMap(t => t.players) ?? []),
    ...Object.values(game.world?.transferTeams ?? {}).flatMap(t => t.players),
    ...Object.values(game.aiClubs ?? {}).flatMap(c => c.signings ?? []),
  ])
  for (const player of players) if (player.youthOrigin) {
    player.youthOrigin.enrolledAt -= delta
    player.youthOrigin.transferAfter -= delta
    if (player.youthOrigin.promotedAt !== undefined) player.youthOrigin.promotedAt -= delta
    if (player.youthOrigin.development) {
      player.youthOrigin.development.endsAt -= delta
      player.youthOrigin.development.settledAt -= delta
    }
  }
}

/** 联机账号是否尚有待发放的一次性服务器宕机青训补偿（将在下一期招募生效）。 */
export function pendingYouthDowntimeCompensation(game: GameState): boolean {
  return Boolean(game.shared && game.youth && !game.youth.compensations?.[YOUTH_DOWNTIME_COMPENSATION_ID])
}

/** Public view omits facility probability mechanics and hidden daily rolls. */
export function youthView(game: GameState, now = Date.now()) {
  const youth = game.youth
  if (!youth) return null
  const view = (member: YouthMember) => {
    const player = youthPlayer(game, member)
    return { id: player.id, name: player.name, age: player.age, youthOrigin: publicYouthOrigin(player.youthOrigin), ...(member.compensationId ? { compensation: true } : {}), abilityStars: youthStars(youthCA(player)), potentialStars: youthStars(Math.max(youthCA(player), member.ceiling)), plan: member.plan, calledUp: member.calledUp, ...(member.guidance ? { guidance: { advanced: member.guidance.advancedAt !== undefined, elite: member.guidance.elite === true } } : {}), endsAt: member.endsAt, nextGrowthAt: member.settledAt < member.endsAt ? Math.min(member.settledAt + DAY_MS, member.endsAt) : null, completed: now >= member.endsAt, growth: member.growth.slice(-7).map(g => ({ at: g.at, abilityStars: youthStars(g.caAfter), improved: g.caAfter > g.caBefore + 1e-8, minutes: g.minutes, matchFactor: g.matchFactor, plan: g.plan })) }
  }
  const { scoutReport: report, scoutInvestigation } = publicYouthScouting(youth)
  return {
    capacity: YOUTH_CAPACITY, wage: YOUTH_WAGE, pendingCompensation: pendingYouthDowntimeCompensation(game),
    members: youth.members.map(view), recruitPosition: youth.recruitPosition,
    intake: { period: youth.intake.period, remaining: Math.max(0, YOUTH_INTAKE_KEEP - youth.intake.signed.length), nextAt: youthNextIntakeAt(game), candidates: youth.intake.candidates.filter(m => !youth.intake.signed.includes(m.player.id)).map(view) },
    ...(isYouthRegionUnlocked(game.world?.seasonIndex ?? game.season.index) ? {
      scouting: {
        region: activeYouthScoutRegion(youth, game.world?.seasonIndex ?? game.season.index),
        nextAt: youthNextScoutAt(youth),
        report: report && { period: report.period, region: report.region, signedName: report.signedName, candidates: report.briefs },
        investigation: scoutInvestigation,
      },
    } : {}),
  }
}
