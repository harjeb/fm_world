import { HOUR_MS } from './calendar.ts'
import { economyOf } from './economy.ts'
import type {
  AIClubState,
  EconomyState,
  FormationId,
  GameState,
  Position,
  PositionComplexState,
  PositionFacilityId,
  PositionFacilityUpgradeJob,
} from './types.ts'
import type { StyleId } from './pes/tactics.ts'

export const POSITION_FACILITY_IDS: readonly PositionFacilityId[] = ['st', 'cb', 'cm', 'w', 'gk', 'conditioning']
export const POSITION_FACILITY_MAX_LEVEL = 20
export const POSITION_COMPLEX_UNLOCK_SEASON = 6
export const CONDITIONING_WING_UNLOCK_SEASON = 8
export const POSITION_COMPLEX_MAX_BUILDERS = 3
/** 解锁第 2 支施工队 300 万，第 3 支施工队 500 万（永久生效）。 */
export const POSITION_COMPLEX_BUILDER_COSTS: readonly number[] = [3_000_000, 5_000_000]

/** 单馆 LV1–LV20 逐级费用（金币）：单馆合计 1.00 亿，5 馆全满 5.00 亿。 */
export const POSITION_WING_COSTS: readonly number[] = [
  300_000, 500_000, 700_000, 1_000_000, 1_500_000, // LV1-5: 400 万
  1_800_000, 2_200_000, 2_600_000, 3_200_000, 4_200_000, // LV6-10: 1,400 万
  4_800_000, 5_400_000, 6_000_000, 6_800_000, 8_000_000, // LV11-15: 3,100 万
  8_600_000, 9_400_000, 10_200_000, 11_000_000, 11_800_000, // LV16-20: 5,100 万
]

/** 单馆 LV1–LV20 逐级施工工期（小时）：单馆合计 200 小时，5 馆全满 1,000 小时（约 6 赛季）。 */
export const POSITION_WING_HOURS: readonly number[] = [
  2, 2, 3, 3, 4, // LV1-5: 14h
  5, 6, 7, 8, 9, // LV6-10: 35h
  10, 11, 12, 13, 15, // LV11-15: 61h
  16, 17, 18, 19, 20, // LV16-20: 90h
]

export interface PositionMilestoneDef {
  level: 5 | 10 | 15 | 20
  title: string
  desc: string
}

export interface PositionFacilityDef {
  id: PositionFacilityId
  name: string
  shortName: string
  position: Position | 'ALL'
  badge: string
  image: string
  unlockSeason: number
  shortDesc: string
  mainEffectLabel: string
  milestones: readonly PositionMilestoneDef[]
}

export const POSITION_FACILITIES: Readonly<Record<PositionFacilityId, PositionFacilityDef>> = {
  st: {
    id: 'st',
    name: '锋线终结射击馆',
    shortName: '锋线馆',
    position: 'ST',
    badge: 'ST · 锋线终结',
    image: 'assets/facilities/facility-wing-st.webp',
    unlockSeason: 6,
    shortDesc: '提升禁区射正转化、抗干扰终结与单刀第一脚处理',
    mainEffectLabel: '射门与终结执行',
    milestones: [
      { level: 5, title: '射正校准', desc: '禁区内射门射正率 +4%' },
      { level: 10, title: '抗干扰终结', desc: '受贴身干扰起脚的终结衰减减免 +4%' },
      { level: 15, title: '单刀第一脚', desc: '反越位/直塞单刀起脚稳定性提升（失误率 -5%）' },
      { level: 20, title: '禁区大师', desc: '禁区内抢点头球与不停球攻门转化率额外 +3.5%' },
    ],
  },
  cb: {
    id: 'cb',
    name: '防线协同训练馆',
    shortName: '防线馆',
    position: 'CB',
    badge: 'CB · 防线协同',
    image: 'assets/facilities/facility-wing-cb.webp',
    unlockSeason: 6,
    shortDesc: '提升禁区封堵概率、干净抢断率与防空争顶胜率',
    mainEffectLabel: '封堵与抢断执行',
    milestones: [
      { level: 5, title: '禁区封堵', desc: '本方禁区封堵对手射门的有效封堵率 +4%' },
      { level: 10, title: '干净断球', desc: '对抗断球干净率 +3.5%，降低禁区前沿犯规风险' },
      { level: 15, title: '禁区防空', desc: '本方禁区高空争顶胜率 +5%' },
      { level: 20, title: '协同补位', desc: '拖后补位中卫的拦截与协防成功率额外 +4%' },
    ],
  },
  cm: {
    id: 'cm',
    name: '中场节拍战术馆',
    shortName: '中场馆',
    position: 'CM',
    badge: 'CM · 中场节拍',
    image: 'assets/facilities/facility-wing-cm.webp',
    unlockSeason: 6,
    shortDesc: '提升受压出球、直塞转移穿透与二点球控制',
    mainEffectLabel: '传控与拦截执行',
    milestones: [
      { level: 5, title: '受压出球', desc: '受压迫状态下的短传/出球成功率 +4%' },
      { level: 10, title: '二点嗅觉', desc: '中场无球二点球与散球抢占权重 +5%' },
      { level: 15, title: '纵深穿透', desc: '向前直塞与大范围转移穿透率 +4.5%' },
      { level: 20, title: '攻防转换', desc: '由守转攻首脚推进传球稳定性提升（失误率 -6%）' },
    ],
  },
  w: {
    id: 'w',
    name: '两翼走廊冲刺馆',
    shortName: '两翼馆',
    position: 'W',
    badge: 'W · 两翼走廊',
    image: 'assets/facilities/facility-wing-w.webp',
    unlockSeason: 6,
    shortDesc: '提升边路传中到位、1v1 摆脱与往返跑动体能经济性',
    mainEffectLabel: '传中与突破执行',
    milestones: [
      { level: 5, title: '精准传中', desc: '进攻三区边路传中到位率 +4%' },
      { level: 10, title: '走廊续航', desc: '边路球员比赛往返跑动体力消耗 -4%' },
      { level: 15, title: '边路摆脱', desc: '边路 1v1 盘带摆脱与内切抗干扰率 +4%' },
      { level: 20, title: '两翼大师', desc: '边路传中/倒三角衔接攻门稳定性 +4%，耗体总减免 -7%' },
    ],
  },
  gk: {
    id: 'gk',
    name: '门将反应实验室',
    shortName: '门将馆',
    position: 'GK',
    badge: 'GK · 门将反应',
    image: 'assets/facilities/facility-wing-gk.webp',
    unlockSeason: 6,
    shortDesc: '降低扑救脱手风险，提升远射/单刀扑救与高球摘球稳健度',
    mainEffectLabel: '扑救综合执行',
    milestones: [
      { level: 5, title: '稳健没收', desc: '扑救后脱手/二次补射风险 -4%' },
      { level: 10, title: '远射预判', desc: '面对禁区外远射的扑救稳定性额外 +3%' },
      { level: 15, title: '制空出击', desc: '高空传中入小禁区时的出击摘球成功率 +5%' },
      { level: 20, title: '单刀门神', desc: '面对干净单刀极限扑救概率额外 +3.5%，脱手风险总计 -8%' },
    ],
  },
  conditioning: {
    id: 'conditioning',
    name: '体能与恢复科学馆',
    shortName: '体能馆',
    position: 'ALL',
    badge: 'ALL · 体能恢复',
    image: 'assets/facilities/facility-wing-conditioning.jpg',
    unlockSeason: CONDITIONING_WING_UNLOCK_SEASON,
    shortDesc: '降低全队比赛体能消耗与末段疲劳掉速，优化中场回气与赛后自然恢复',
    mainEffectLabel: '全队体能保持',
    milestones: [
      { level: 5, title: '末段抗衰', desc: '全队低体力跑动掉速与末段疲劳衰减幅度减免 12%（满级 20%）' },
      { level: 10, title: '高压节能', desc: '高压逼抢 / 反抢 / 高防线 / 快节奏的额外战术耗体减免 25%' },
      { level: 15, title: '中场回气', desc: '中场休息额外回气 +3%（5%→8%），正式赛赛后体能消耗 -6%（满级 -10%）' },
      { level: 20, title: '科学恢复', desc: '赛后自然体能恢复速度 +15%，末段抗衰升至 20%、赛后耗体总计 -10%' },
    ],
  },
}

const POSITION_TO_WING: Readonly<Record<Position, PositionFacilityId>> = {
  ST: 'st',
  CB: 'cb',
  CM: 'cm',
  W: 'w',
  GK: 'gk',
}

export function wingForPosition(pos: Position): PositionFacilityId {
  return POSITION_TO_WING[pos]
}

export function isPositionFacilityId(value: string): value is PositionFacilityId {
  return Object.hasOwn(POSITION_FACILITIES, value)
}

export function isPositionComplexUnlocked(seasonIndex = 1): boolean {
  return seasonIndex >= POSITION_COMPLEX_UNLOCK_SEASON
}

export function availablePositionWings(seasonIndex = 1): PositionFacilityId[] {
  return POSITION_FACILITY_IDS.filter((id) => seasonIndex >= POSITION_FACILITIES[id].unlockSeason)
}

function clampWingLevel(level: unknown): number {
  if (typeof level !== 'number' || !Number.isFinite(level)) return 0
  return Math.max(0, Math.min(POSITION_FACILITY_MAX_LEVEL, Math.floor(level)))
}

function clampBuilders(builders: unknown): number {
  if (typeof builders !== 'number' || !Number.isFinite(builders)) return 1
  return Math.max(1, Math.min(POSITION_COMPLEX_MAX_BUILDERS, Math.floor(builders)))
}

function normalizeJob(job: PositionFacilityUpgradeJob | undefined | null): PositionFacilityUpgradeJob | undefined {
  if (!job || !isPositionFacilityId(job.wing) || !Number.isFinite(job.finishAt) || !Number.isFinite(job.targetLevel)) {
    return undefined
  }
  return {
    wing: job.wing,
    targetLevel: clampWingLevel(job.targetLevel),
    startedAt: Number.isFinite(job.startedAt) ? job.startedAt : job.finishAt,
    finishAt: job.finishAt,
  }
}

export function positionComplexBuilders(complex?: PositionComplexState | null): number {
  return clampBuilders(complex?.builders)
}

export function nextPositionBuilderCost(complex?: PositionComplexState | null): number | null {
  const current = positionComplexBuilders(complex)
  if (current >= POSITION_COMPLEX_MAX_BUILDERS) return null
  return POSITION_COMPLEX_BUILDER_COSTS[current - 1] ?? null
}

export function positionComplexActiveJobs(complex?: PositionComplexState | null): PositionFacilityUpgradeJob[] {
  if (!complex) return []
  const rawList = Array.isArray(complex.activeJobs) && complex.activeJobs.length > 0
    ? complex.activeJobs
    : complex.activeJob
      ? [complex.activeJob]
      : []
  const seen = new Set<PositionFacilityId>()
  const out: PositionFacilityUpgradeJob[] = []
  for (const item of rawList) {
    const valid = normalizeJob(item)
    if (!valid || seen.has(valid.wing)) continue
    seen.add(valid.wing)
    out.push(valid)
  }
  return out
}

export function positionComplexOf(economy?: EconomyState | null): PositionComplexState {
  const raw = economy?.positionComplex
  const levels: Partial<Record<PositionFacilityId, number>> = {}
  if (raw?.levels) {
    for (const id of POSITION_FACILITY_IDS) {
      const lv = clampWingLevel(raw.levels[id])
      if (lv > 0) levels[id] = lv
    }
  }
  const builders = clampBuilders(raw?.builders)
  const activeJobs = positionComplexActiveJobs(raw)
  return {
    levels,
    ...(builders > 1 ? { builders } : {}),
    ...(activeJobs.length ? { activeJob: activeJobs[0], activeJobs } : {}),
  }
}

export function positionWingLevel(
  complexOrLevels: PositionComplexState | Partial<Record<PositionFacilityId, number>> | undefined | null,
  wing: PositionFacilityId,
): number {
  if (!complexOrLevels) return 0
  const map = 'levels' in complexOrLevels
    ? (complexOrLevels as PositionComplexState).levels
    : (complexOrLevels as Partial<Record<PositionFacilityId, number>>)
  return clampWingLevel(map?.[wing])
}

export function positionComplexTotalLevel(
  complexOrLevels: PositionComplexState | Partial<Record<PositionFacilityId, number>> | undefined | null,
  seasonIndex = 6,
): number {
  let sum = 0
  for (const id of availablePositionWings(seasonIndex)) {
    sum += positionWingLevel(complexOrLevels, id)
  }
  return sum
}

export function positionComplexMaxTotalLevel(seasonIndex = 6): number {
  return availablePositionWings(seasonIndex).length * POSITION_FACILITY_MAX_LEVEL
}

export function positionWingUpgradeCost(nextLevel: number): number {
  if (nextLevel < 1 || nextLevel > POSITION_FACILITY_MAX_LEVEL) return 0
  return POSITION_WING_COSTS[nextLevel - 1]!
}

export function positionWingUpgradeHours(nextLevel: number): number {
  if (nextLevel < 1 || nextLevel > POSITION_FACILITY_MAX_LEVEL) return 0
  return POSITION_WING_HOURS[nextLevel - 1]!
}

/** 供比赛引擎使用的位置综合体快照（仅当已解锁且至少有 1 级时返回）。 */
export function positionComplexSnapshot(
  economy: EconomyState | undefined | null,
  seasonIndex: number,
): Partial<Record<PositionFacilityId, number>> | undefined {
  if (!isPositionComplexUnlocked(seasonIndex) || !economy?.positionComplex) return undefined
  const out: Partial<Record<PositionFacilityId, number>> = {}
  let any = false
  for (const id of availablePositionWings(seasonIndex)) {
    const lv = positionWingLevel(economy.positionComplex, id)
    if (lv > 0) {
      out[id] = lv
      any = true
    }
  }
  return any ? out : undefined
}

export type PositionComplexSettlement = {
  completed: boolean
  wing?: PositionFacilityId
  level?: number
  completedJobs?: Array<{ wing: PositionFacilityId; level: number }>
}

/** 检查并结算已完工的专项场馆施工任务（单机按存档时间、联机按服务器时间，支持多施工队并发）。 */
export function settlePositionComplex(economy: EconomyState | undefined | null, now = Date.now()): PositionComplexSettlement {
  if (!economy?.positionComplex) return { completed: false }
  const jobs = positionComplexActiveJobs(economy.positionComplex)
  if (!jobs.length) {
    delete economy.positionComplex.activeJob
    delete economy.positionComplex.activeJobs
    return { completed: false }
  }
  const remaining: PositionFacilityUpgradeJob[] = []
  const completedJobs: Array<{ wing: PositionFacilityId; level: number }> = []
  const nextLevels: Partial<Record<PositionFacilityId, number>> = { ...economy.positionComplex.levels }
  for (const job of jobs) {
    if (now >= job.finishAt) {
      const nextLv = clampWingLevel(Math.max(clampWingLevel(nextLevels[job.wing]) + 1, job.targetLevel))
      nextLevels[job.wing] = nextLv
      completedJobs.push({ wing: job.wing, level: nextLv })
    } else {
      remaining.push(job)
    }
  }
  if (!completedJobs.length) return { completed: false }
  economy.positionComplex.levels = nextLevels
  if (remaining.length) {
    economy.positionComplex.activeJobs = remaining
    economy.positionComplex.activeJob = remaining[0]
  } else {
    delete economy.positionComplex.activeJobs
    delete economy.positionComplex.activeJob
  }
  const last = completedJobs[completedJobs.length - 1]!
  return { completed: true, wing: last.wing, level: last.level, ...(completedJobs.length > 1 ? { completedJobs } : {}) }
}

/**
 * 玩家永久解锁额外施工队（默认 1 支，第 2 支 300 万，第 3 支 500 万，消耗俱乐部现金）。
 */
export function unlockPositionBuilder(
  game: GameState,
  minCashReserve = 0,
): { ok: boolean; error?: string; builders?: number; cost?: number } {
  const seasonIndex = game.season?.index ?? 1
  if (!isPositionComplexUnlocked(seasonIndex)) {
    return { ok: false, error: '绿茵专项训练综合体暂未开放' }
  }
  const eco = economyOf(game)
  const complex = positionComplexOf(eco)
  const current = positionComplexBuilders(complex)
  const cost = nextPositionBuilderCost(complex)
  if (cost === null || current >= POSITION_COMPLEX_MAX_BUILDERS) {
    return { ok: false, error: `已解锁全部 ${POSITION_COMPLEX_MAX_BUILDERS} 支施工队` }
  }
  const reserve = Math.max(0, minCashReserve)
  if (eco.balance < cost) {
    return { ok: false, error: `俱乐部现金不足（解锁第 ${current + 1} 支施工队需 ${cost.toLocaleString()}，当前余额 ${Math.floor(eco.balance).toLocaleString()}）` }
  }
  if (reserve > 0 && eco.balance - cost < reserve) {
    return { ok: false, error: `解锁后余额将低于工资安全线（至少需预留 ${Math.ceil(reserve).toLocaleString()} 支付下轮工资）` }
  }
  const nextBuilders = current + 1
  eco.balance -= cost
  const jobs = positionComplexActiveJobs(complex)
  eco.positionComplex = {
    levels: { ...complex.levels },
    builders: nextBuilders,
    ...(jobs.length ? { activeJob: jobs[0], activeJobs: jobs } : {}),
  }
  return { ok: true, builders: nextBuilders, cost }
}

/**
 * 玩家发起专项位置馆升级（按已解锁施工队数量支持最多 3 项并行施工，同一场馆不可重复并发；消耗俱乐部现金）。
 * @param minCashReserve 欠薪防线：升级后至少保留的现金（如 1 轮工资）。
 */
export function startPositionWingUpgrade(
  game: GameState,
  wing: PositionFacilityId,
  now = Date.now(),
  minCashReserve = 0,
): { ok: boolean; error?: string; wing?: PositionFacilityId; targetLevel?: number; cost?: number; finishAt?: number } {
  const seasonIndex = game.season?.index ?? 1
  if (!isPositionComplexUnlocked(seasonIndex) || seasonIndex < POSITION_FACILITIES[wing].unlockSeason) {
    return { ok: false, error: '该专项训练场馆暂未开放' }
  }
  const eco = economyOf(game)
  settlePositionComplex(eco, now)
  const complex = positionComplexOf(eco)
  const builders = positionComplexBuilders(complex)
  const jobs = positionComplexActiveJobs(complex)
  if (jobs.some((item) => item.wing === wing)) {
    return { ok: false, error: `${POSITION_FACILITIES[wing].name}正在施工扩建中` }
  }
  if (jobs.length >= builders) {
    if (builders === 1) {
      const busyDef = POSITION_FACILITIES[jobs[0]!.wing]
      return { ok: false, error: `施工队正在扩建${busyDef.name}（LV${jobs[0]!.targetLevel}），完工后或解锁更多施工队方可开启下一项施工` }
    }
    return { ok: false, error: `全部 ${builders} 支施工队均在施工中，完工后方可开启下一项施工` }
  }
  const current = positionWingLevel(complex, wing)
  if (current >= POSITION_FACILITY_MAX_LEVEL) {
    return { ok: false, error: `${POSITION_FACILITIES[wing].name}已升至满级` }
  }
  const targetLevel = current + 1
  const cost = positionWingUpgradeCost(targetLevel)
  const reserve = Math.max(0, minCashReserve)
  if (eco.balance < cost) {
    return { ok: false, error: `俱乐部现金不足（需要 ${cost.toLocaleString()}，当前余额 ${Math.floor(eco.balance).toLocaleString()}）` }
  }
  if (reserve > 0 && eco.balance - cost < reserve) {
    return { ok: false, error: `升级后余额将低于工资安全线（至少需预留 ${Math.ceil(reserve).toLocaleString()} 支付下轮工资）` }
  }
  const hours = positionWingUpgradeHours(targetLevel)
  const finishAt = now + hours * HOUR_MS
  eco.balance -= cost
  const nextJobs: PositionFacilityUpgradeJob[] = [...jobs, { wing, targetLevel, startedAt: now, finishAt }]
  eco.positionComplex = {
    levels: { ...complex.levels },
    ...(builders > 1 ? { builders } : {}),
    activeJob: nextJobs[0],
    activeJobs: nextJobs,
  }
  return { ok: true, wing, targetLevel, cost, finishAt }
}

/** 按 AI 战术风格与阵型确定子馆优先级顺序。 */
function aiWingPriority(style?: StyleId, formationId?: FormationId): PositionFacilityId[] {
  if (style === 'wingPlay' || style === 'fluidCounter') return ['w', 'st', 'conditioning', 'cm', 'cb', 'gk']
  if (style === 'highPress' || style === 'directCounter' || style === 'longBall') return ['st', 'conditioning', 'cb', 'w', 'cm', 'gk']
  if (style === 'catenaccio' || style === 'parkBus') return ['cb', 'gk', 'cm', 'conditioning', 'st', 'w']
  if (style === 'tikiTaka' || style === 'control' || style === 'verticalTiki') return ['cm', 'st', 'w', 'conditioning', 'cb', 'gk']
  if (formationId === '5-3-2' || formationId === '4-1-4-1') return ['cb', 'gk', 'w', 'conditioning', 'cm', 'st']
  return ['st', 'cm', 'cb', 'w', 'conditioning', 'gk']
}

/**
 * 所有 AI 俱乐部同步推进专项训练综合体（与玩家同套单施工队、真实工期与费用规则）。
 * 限制单馆领先其他已解锁馆不超过 5 级，避免偏科。
 */
export function advanceAiPositionComplex(
  ai: AIClubState,
  seasonIndex: number,
  now: number,
  cashReserve: number,
  style?: StyleId,
  formationId?: FormationId,
): { completed: boolean; started?: PositionFacilityId } {
  if (!isPositionComplexUnlocked(seasonIndex)) return { completed: false }
  const eco = ai.economy
  const settled = settlePositionComplex(eco, now)
  const complex = positionComplexOf(eco)
  if (complex.activeJob) return { completed: settled.completed }
  const wings = availablePositionWings(seasonIndex)
  if (wings.length === 0) return { completed: settled.completed }

  const levels = wings.map((w) => positionWingLevel(complex, w))
  const minLv = Math.min(...levels)
  const order = aiWingPriority(style, formationId).filter((w) => wings.includes(w))
  // 优先选未满级、且不领先最低馆超过 5 级的场馆
  const candidate = order.find((w) => {
    const lv = positionWingLevel(complex, w)
    return lv < POSITION_FACILITY_MAX_LEVEL && lv - minLv < 5
  })
  if (!candidate) return { completed: settled.completed }

  const targetLevel = positionWingLevel(complex, candidate) + 1
  const cost = positionWingUpgradeCost(targetLevel)
  if (eco.balance - cost < Math.max(0, cashReserve)) return { completed: settled.completed }

  const hours = positionWingUpgradeHours(targetLevel)
  eco.balance -= cost
  eco.positionComplex = {
    levels: { ...complex.levels },
    activeJob: { wing: candidate, targetLevel, startedAt: now, finishAt: now + hours * HOUR_MS },
  }
  return { completed: settled.completed, started: candidate }
}

/**
 * 比赛内核非属性微调系数（按球员场上实际大位置计算，严格控制在 5 馆全满 ≈ +10% 综合强度）。
 * 所有返回值均在 LV0 时退化为 0（或乘法系数 1），绝不改变面板属性、CA 与 FFP。
 */
export interface PositionComplexMatchBonus {
  level: number
  /** 主线性执行增量（0..0.05，对应 +0.25%/级，满级 +5.0%）。 */
  exec: number
  // ST
  stBoxOnTarget: number
  stPressRelief: number
  stOneVOneBoost: number
  stBoxVolleyGoal: number
  // CB
  cbBoxBlock: number
  cbCleanTackle: number
  cbAerialDef: number
  cbCoverIntercept: number
  // CM
  cmPressPass: number
  cmSecondBall: number
  cmThroughLong: number
  cmTransitionPass: number
  // W
  wCrossAcc: number
  wStaminaScale: number
  wWideDribble: number
  wCrossAssist: number
  // GK
  gkParryReduction: number
  gkLongShotSave: number
  gkCrossClaim: number
  gkOneVOneSave: number
  // Conditioning (S8 全队通用体能与恢复科学馆)
  conditioningLevel: number
  conditioningDrainScale: number
  conditioningLateFadeRelief: number
  conditioningHighPressRelief: number
  conditioningHalftimeRecovery: number
  conditioningConditionLossScale: number
}

const ZERO_BONUS: PositionComplexMatchBonus = {
  level: 0,
  exec: 0,
  stBoxOnTarget: 0,
  stPressRelief: 0,
  stOneVOneBoost: 0,
  stBoxVolleyGoal: 0,
  cbBoxBlock: 0,
  cbCleanTackle: 0,
  cbAerialDef: 0,
  cbCoverIntercept: 0,
  cmPressPass: 0,
  cmSecondBall: 0,
  cmThroughLong: 0,
  cmTransitionPass: 0,
  wCrossAcc: 0,
  wStaminaScale: 1,
  wWideDribble: 0,
  wCrossAssist: 0,
  gkParryReduction: 0,
  gkLongShotSave: 0,
  gkCrossClaim: 0,
  gkOneVOneSave: 0,
  conditioningLevel: 0,
  conditioningDrainScale: 1,
  conditioningLateFadeRelief: 0,
  conditioningHighPressRelief: 0,
  conditioningHalftimeRecovery: 0,
  conditioningConditionLossScale: 1,
}

// Shared by the movement hot paths without allocating a full bonus object per tick.
export function wingStaminaScale(level: number): number {
  return level >= 20 ? 0.93 : level >= 10 ? 0.96 : 1
}

/** S8 体能与恢复科学馆：主线性比赛体能消耗倍率（每级 -0.25%，满级 -5.0%）。 */
export function conditioningStaminaDrainScale(level: number): number {
  const lv = clampWingLevel(level)
  return lv > 0 ? 1 - lv * 0.0025 : 1
}

/** S8 体能与恢复科学馆：LV5 末段抗衰（12%），LV20 升至 20%。 */
export function conditioningLateFadeRelief(level: number): number {
  const lv = clampWingLevel(level)
  return lv >= 20 ? 0.20 : lv >= 5 ? 0.12 : 0
}

/** S8 体能与恢复科学馆：LV10 高压/快节奏/反抢/高防线额外战术耗体减免（25%）。 */
export function conditioningHighPressRelief(level: number): number {
  return clampWingLevel(level) >= 10 ? 0.25 : 0
}

/** S8 体能与恢复科学馆：LV15 中场休息额外回气（+3%，0..1 归一化体力）。 */
export function conditioningHalftimeRecovery(level: number): number {
  return clampWingLevel(level) >= 15 ? 0.03 : 0
}

/** S8 体能与恢复科学馆：正式赛赛后 condition 体能扣除倍率（LV15 为 0.94，LV20 为 0.90）。 */
export function conditioningConditionLossScale(level: number): number {
  const lv = clampWingLevel(level)
  return lv >= 20 ? 0.90 : lv >= 15 ? 0.94 : 1
}

/** S8 体能与恢复科学馆：LV20 赛后自然体能恢复速度倍率（+15%，S8 前恒为 1）。 */
export function conditioningRecoveryMultiplier(
  complexOrLevels: PositionComplexState | Partial<Record<PositionFacilityId, number>> | undefined | null,
  seasonIndex = CONDITIONING_WING_UNLOCK_SEASON,
): number {
  if (seasonIndex < CONDITIONING_WING_UNLOCK_SEASON) return 1
  return positionWingLevel(complexOrLevels, 'conditioning') >= 20 ? 1.15 : 1
}

export function positionComplexBonusFor(
  levels: Partial<Record<PositionFacilityId, number>> | undefined | null,
  position: Position,
): PositionComplexMatchBonus {
  if (!levels) return ZERO_BONUS
  const wing = wingForPosition(position)
  const lv = clampWingLevel(levels[wing])
  const condLv = clampWingLevel(levels.conditioning)
  if (lv <= 0 && condLv <= 0) return ZERO_BONUS
  const exec = lv * 0.0025 // 满级 +5.0%
  const m5 = lv >= 5
  const m10 = lv >= 10
  const m15 = lv >= 15
  const m20 = lv >= 20
  return {
    level: lv,
    exec,
    stBoxOnTarget: wing === 'st' && m5 ? 0.020 : 0,
    stPressRelief: wing === 'st' && m10 ? 0.04 : 0,
    stOneVOneBoost: wing === 'st' && m15 ? 0.022 : 0,
    stBoxVolleyGoal: wing === 'st' && m20 ? 0.020 : 0,
    cbBoxBlock: wing === 'cb' && m5 ? 0.022 : 0,
    cbCleanTackle: wing === 'cb' && m10 ? 0.020 : 0,
    cbAerialDef: wing === 'cb' && m15 ? 0.028 : 0,
    cbCoverIntercept: wing === 'cb' && m20 ? 0.022 : 0,
    cmPressPass: wing === 'cm' && m5 ? 0.022 : 0,
    cmSecondBall: wing === 'cm' && m10 ? 0.05 : 0,
    cmThroughLong: wing === 'cm' && m15 ? 0.024 : 0,
    cmTransitionPass: wing === 'cm' && m20 ? 0.024 : 0,
    wCrossAcc: wing === 'w' && m5 ? 0.024 : 0,
    wStaminaScale: wing === 'w' ? wingStaminaScale(lv) : 1,
    wWideDribble: wing === 'w' && m15 ? 0.022 : 0,
    wCrossAssist: wing === 'w' && m20 ? 0.04 : 0,
    gkParryReduction: wing === 'gk' ? (m20 ? 0.08 : m5 ? 0.04 : 0) : 0,
    gkLongShotSave: wing === 'gk' && m10 ? 0.018 : 0,
    gkCrossClaim: wing === 'gk' && m15 ? 0.030 : 0,
    gkOneVOneSave: wing === 'gk' && m20 ? 0.022 : 0,
    conditioningLevel: condLv,
    conditioningDrainScale: conditioningStaminaDrainScale(condLv),
    conditioningLateFadeRelief: conditioningLateFadeRelief(condLv),
    conditioningHighPressRelief: conditioningHighPressRelief(condLv),
    conditioningHalftimeRecovery: conditioningHalftimeRecovery(condLv),
    conditioningConditionLossScale: conditioningConditionLossScale(condLv),
  }
}

/** 格式化剩余施工时间（例如 "14 小时 30 分" 或 "45 分钟"）。 */
export function formatConstructionRemaining(ms: number): string {
  const clamped = Math.max(0, Math.ceil(ms / 60_000))
  const hours = Math.floor(clamped / 60)
  const mins = clamped % 60
  if (hours <= 0) return `${Math.max(1, mins)} 分钟`
  return mins > 0 ? `${hours} 小时 ${mins} 分` : `${hours} 小时`
}
