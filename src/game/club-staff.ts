import { availableClubOperatingFunds, spendTransferFunds, transferBudgetAvailable } from './board-budget.ts'
import type { GameState } from './types.ts'

export const CLUB_STAFF_MIN_SEASON = 7

export type StaffRoleId =
  | 'assistant_coach'
  | 'chief_scout'
  | 'physio_director'
  | 'negotiation_director'

export type StaffStars = 1 | 2 | 3 | 4 | 5

export type StaffCandidate = {
  id: string
  name: string
  role: StaffRoleId
  stars: StaffStars
  contractSeasons: number
  signingFee: number
  seasonSalary: number
  specialty: string
}

export type HiredStaff = StaffCandidate & {
  hiredSeason: number
  expiresSeason: number
  /** Last season whose salary has been collected (inclusive). Missing on legacy saves = hiredSeason. */
  paidThroughSeason?: number
}

export type ClubStaffState = {
  slots: Partial<Record<StaffRoleId, HiredStaff>>
  market: StaffCandidate[]
  marketSeason: number
}

export type StaffRoleMeta = {
  id: StaffRoleId
  title: string
  shortDesc: string
  effectLabel: (stars: StaffStars) => string
}

export const STAFF_ROLE_ORDER: readonly StaffRoleId[] = [
  'assistant_coach',
  'chief_scout',
  'physio_director',
  'negotiation_director',
]

export const STAFF_SIGNING_FEE_BY_STARS: Readonly<Record<StaffStars, number>> = {
  1: 300_000,
  2: 800_000,
  3: 1_800_000,
  4: 2_200_000,
  5: 500_000,
}

export const STAFF_SEASON_SALARY_BY_STARS: Readonly<Record<StaffStars, number>> = {
  1: 200_000,
  2: 500_000,
  3: 1_100_000,
  4: 2_200_000,
  5: 4_500_000,
}

const AWAY_COMPOSURE_BY_STARS: Readonly<Record<StaffStars, number>> = {
  1: 0.004,
  2: 0.008,
  3: 0.012,
  4: 0.016,
  5: 0.02,
}

const SCOUT_TIME_CUT_BY_STARS: Readonly<Record<StaffStars, number>> = {
  1: 0.08,
  2: 0.14,
  3: 0.2,
  4: 0.25,
  5: 0.3,
}

const SCOUT_PRECISION_IMPROVE_BY_STARS: Readonly<Record<StaffStars, number>> = {
  1: 0.04,
  2: 0.08,
  3: 0.12,
  4: 0.16,
  5: 0.2,
}

const INJURY_DURATION_CUT_BY_STARS: Readonly<Record<StaffStars, number>> = {
  1: 0.05,
  2: 0.09,
  3: 0.13,
  4: 0.17,
  5: 0.2,
}

const INJURY_RISK_CUT_BY_STARS: Readonly<Record<StaffStars, number>> = {
  1: 0.04,
  2: 0.07,
  3: 0.1,
  4: 0.13,
  5: 0.15,
}

const BUY_DISCOUNT_BY_STARS: Readonly<Record<StaffStars, number>> = {
  1: 0.01,
  2: 0.02,
  3: 0.03,
  4: 0.04,
  5: 0.05,
}

const SELL_PREMIUM_BY_STARS: Readonly<Record<StaffStars, number>> = {
  1: 0.01,
  2: 0.018,
  3: 0.025,
  4: 0.033,
  5: 0.04,
}

export const STAFF_ROLE_META: Readonly<Record<StaffRoleId, StaffRoleMeta>> = {
  assistant_coach: {
    id: 'assistant_coach',
    title: '首席助教',
    shortDesc: '强化客场临场执行力与赛后战术诊断深度',
    effectLabel: (stars) => `客场临场抗压 +${(AWAY_COMPOSURE_BY_STARS[stars] * 100).toFixed(1)}%`,
  },
  chief_scout: {
    id: 'chief_scout',
    title: '球探总监',
    shortDesc: '缩短考察耗时、提升精度，并按星级提供队内小妖潜能评估与 3★+ 自由市场总监私推',
    effectLabel: (stars) => {
      const base = `考察耗时 -${Math.round(SCOUT_TIME_CUT_BY_STARS[stars] * 100)}% · 识别精度 +${Math.round(SCOUT_PRECISION_IMPROVE_BY_STARS[stars] * 100)}%`
      const talentPerk = stars >= 5
        ? '突破课题详解 + 市场高准私推'
        : stars === 4
          ? '历练窗口评估 + 市场私推'
          : stars === 3
            ? '队内突破方向 + 市场私推'
            : '队内新秀潜能风向'
      return `${base} · ${talentPerk}`
    },
  },
  physio_director: {
    id: 'physio_director',
    title: '体能与医疗主管',
    shortDesc: '加速轻伤恢复并降低高强度赛程伤病风险',
    effectLabel: (stars) => `恢复提速 -${Math.round(INJURY_DURATION_CUT_BY_STARS[stars] * 100)}% · 伤病率 -${Math.round(INJURY_RISK_CUT_BY_STARS[stars] * 100)}%`,
  },
  negotiation_director: {
    id: 'negotiation_director',
    title: '谈判总监',
    shortDesc: '降低买人要价摩擦并提升卖人推荐溢价',
    effectLabel: (stars) => `买人要价 -${Math.round(BUY_DISCOUNT_BY_STARS[stars] * 100)}% · 卖人溢价 +${(SELL_PREMIUM_BY_STARS[stars] * 100).toFixed(1)}%`,
  },
}

const STAFF_NAMES_BY_ROLE: Readonly<Record<StaffRoleId, readonly string[]>> = {
  assistant_coach: ['马可·贝利尼', '卡洛斯·门德斯', '托马斯·克劳斯', '保罗·桑托斯', '大卫·沃克', '卢卡斯·范德堡'],
  chief_scout: ['安德烈·莫雷蒂', '亨里克·拉尔森', '塞巴斯蒂安·科斯塔', '皮埃尔·杜兰', '里卡多·席尔瓦', '马丁·霍夫曼'],
  physio_director: ['埃琳娜·罗德里格斯', '汉斯·韦伯', '索菲亚·孔蒂', '米格尔·托雷斯', '克莱尔·贝内特', '健太·佐佐木'],
  negotiation_director: ['维克托·阿布拉莫夫', '乔瓦尼·费拉里', '奥利弗·哈里森', '路易斯·阿尔梅达', '马克·德容', '亚历山大·诺瓦克'],
}

const SPECIALTIES_BY_ROLE: Readonly<Record<StaffRoleId, readonly string[]>> = {
  assistant_coach: ['客场压迫稳态', '逆风局临场调整', '防线协同指挥'],
  chief_scout: ['南美与欧陆情报网', '高潜新星快速甄别', '合同年捡漏追踪'],
  physio_director: ['肌肉劳损预防', '赛后快速恢复方案', '多线轮换负荷控制'],
  negotiation_director: ['心理底价试探', '多方竞价促成', '转会结构优化'],
}

function hashSeed(input: string): number {
  let h = 2166136261 >>> 0
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i)
    h = Math.imul(h, 16777619) >>> 0
  }
  return h >>> 0
}

export function isClubStaffUnlocked(seasonIndex: number): boolean {
  return Number.isFinite(seasonIndex) && seasonIndex >= CLUB_STAFF_MIN_SEASON
}

export function isStaffRoleId(raw: unknown): raw is StaffRoleId {
  return typeof raw === 'string' && Object.prototype.hasOwnProperty.call(STAFF_ROLE_META, raw)
}

function buildSeasonStaffMarket(seed: number, seasonIndex: number): StaffCandidate[] {
  const market: StaffCandidate[] = []
  for (const role of STAFF_ROLE_ORDER) {
    const names = STAFF_NAMES_BY_ROLE[role]
    const specs = SPECIALTIES_BY_ROLE[role]
    const base = hashSeed(`${seed}:staff:s${seasonIndex}:${role}`)
    // 每个席位提供 3 名不同星级档位的候选（低星实用、中星主力、高星顶级）
    const starTiers: StaffStars[] = [
      (1 + (base % 2)) as StaffStars,
      (3 + ((base >>> 3) % 2)) as StaffStars,
      (4 + ((base >>> 5) % 2)) as StaffStars,
    ]
    const usedNames = new Set<string>()
    starTiers.forEach((stars, idx) => {
      let nameIdx = (base + idx * 2) % names.length
      while (usedNames.has(names[nameIdx])) nameIdx = (nameIdx + 1) % names.length
      usedNames.add(names[nameIdx])
      const contractSeasons = 1 + ((base >>> (idx * 3 + 2)) % 3) // 1..3 赛季
      market.push({
        id: `staff-s${seasonIndex}-${role}-${idx}`,
        name: names[nameIdx],
        role,
        stars,
        contractSeasons,
        signingFee: STAFF_SIGNING_FEE_BY_STARS[stars],
        seasonSalary: STAFF_SEASON_SALARY_BY_STARS[stars],
        specialty: specs[(base + idx) % specs.length],
      })
    })
  }
  return market
}

/**
 * 确保 S7+ 教练组市场已按当前赛季刷新，并自动清理已到期的在职教练。
 */
export function ensureStaffMarket(game: GameState): ClubStaffState {
  const seasonIndex = game.world?.seasonIndex ?? game.season.index
  if (!game.staff) {
    game.staff = {
      slots: {},
      market: isClubStaffUnlocked(seasonIndex) ? buildSeasonStaffMarket(game.seed, seasonIndex) : [],
      marketSeason: isClubStaffUnlocked(seasonIndex) ? seasonIndex : 0,
    }
  }
  const staff = game.staff
  // 清理已到期教练
  for (const role of STAFF_ROLE_ORDER) {
    const hired = staff.slots[role]
    if (hired && seasonIndex > hired.expiresSeason) {
      delete staff.slots[role]
    }
  }
  if (isClubStaffUnlocked(seasonIndex) && staff.marketSeason !== seasonIndex) {
    staff.market = buildSeasonStaffMarket(game.seed, seasonIndex)
    staff.marketSeason = seasonIndex
  }
  // Reprice saved offers without replacing the shortlist or touching active contracts.
  for (const candidate of staff.market) {
    candidate.signingFee = STAFF_SIGNING_FEE_BY_STARS[candidate.stars]
  }
  return staff
}

export function hireClubStaff(
  game: GameState,
  candidateId: string,
): { ok: true; staff: HiredStaff; cost: number } | { ok: false; error: string } {
  const seasonIndex = game.world?.seasonIndex ?? game.season.index
  if (!isClubStaffUnlocked(seasonIndex)) {
    return { ok: false, error: '教练组与助教团将在第 7 赛季开放。' }
  }
  const state = ensureStaffMarket(game)
  const idx = state.market.findIndex((c) => c.id === candidateId)
  if (idx < 0) {
    return { ok: false, error: '该候选教练已离开市场，请刷新查看。' }
  }
  const cand = state.market[idx]
  if (state.slots[cand.role]) return { ok: false, error: '该席位已有教练，请先解约。' }
  const totalCost = cand.signingFee + cand.seasonSalary
  const avail = availableClubOperatingFunds(game)
  if (avail < totalCost) {
    const label = transferBudgetAvailable(game) > 0 ? '转会预算与余额合计不足' : '余额不足'
    return { ok: false, error: `${label}：签约费与首季年薪合计需 ${totalCost.toLocaleString()} 金币。` }
  }
  spendTransferFunds(game, totalCost)
  const hired: HiredStaff = {
    ...cand,
    hiredSeason: seasonIndex,
    expiresSeason: seasonIndex + cand.contractSeasons - 1,
    paidThroughSeason: seasonIndex,
  }
  state.slots[cand.role] = hired
  state.market.splice(idx, 1)
  return { ok: true, staff: hired, cost: totalCost }
}

export function renewClubStaff(
  game: GameState,
  role: StaffRoleId,
): { ok: true; staff: HiredStaff; cost: number } | { ok: false; error: string } {
  const seasonIndex = game.world?.seasonIndex ?? game.season.index
  if (!isClubStaffUnlocked(seasonIndex)) {
    return { ok: false, error: '教练组将在第 7 赛季开放。' }
  }
  const state = ensureStaffMarket(game)
  const current = state.slots[role]
  if (!current) {
    return { ok: false, error: '该席位当前空缺，无法续约。' }
  }
  if (current.expiresSeason >= seasonIndex + 3) {
    return { ok: false, error: '该教练剩余合同已满 3 赛季，无需继续续约。' }
  }
  const cost = current.seasonSalary
  const avail = availableClubOperatingFunds(game)
  if (avail < cost) {
    const label = transferBudgetAvailable(game) > 0 ? '转会预算与余额合计不足' : '余额不足'
    return { ok: false, error: `${label}：续约 1 赛季需支付年薪 ${cost.toLocaleString()} 金币。` }
  }
  spendTransferFunds(game, cost)
  current.expiresSeason += 1
  current.paidThroughSeason = (current.paidThroughSeason ?? current.hiredSeason) + 1
  return { ok: true, staff: current, cost }
}

export function dismissClubStaff(
  game: GameState,
  role: StaffRoleId,
): { ok: true; buyout: number } | { ok: false; error: string } {
  const seasonIndex = game.world?.seasonIndex ?? game.season.index
  const state = ensureStaffMarket(game)
  const current = state.slots[role]
  if (!current) {
    return { ok: false, error: '该席位当前无人任职。' }
  }
  const seasonsLeft = Math.max(1, current.expiresSeason - seasonIndex + 1)
  const buyout = Math.round(seasonsLeft * current.seasonSalary * 0.3)
  const avail = availableClubOperatingFunds(game)
  if (avail < buyout) {
    const label = transferBudgetAvailable(game) > 0 ? '转会预算与余额合计不足' : '余额不足'
    return { ok: false, error: `${label}：解约违约金需 ${buyout.toLocaleString()} 金币。` }
  }
  spendTransferFunds(game, buyout)
  delete state.slots[role]
  return { ok: true, buyout }
}

function activeStaffOf(game: Pick<GameState, 'staff' | 'season' | 'world'>, role: StaffRoleId): HiredStaff | undefined {
  const seasonIndex = game.world?.seasonIndex ?? game.season?.index
  if (seasonIndex === undefined || !isClubStaffUnlocked(seasonIndex)) return undefined
  const hired = game.staff?.slots?.[role]
  if (!hired || seasonIndex < hired.hiredSeason || seasonIndex > hired.expiresSeason) return undefined
  if (hired.paidThroughSeason !== undefined && hired.paidThroughSeason < seasonIndex) return undefined
  return hired
}

/** 首席助教：客场临场抗压轻度加成（0 → +2.0%）。 */
export function staffAwayComposureBonus(game: Pick<GameState, 'staff' | 'season' | 'world'>): number {
  const s = activeStaffOf(game, 'assistant_coach')
  return s ? AWAY_COMPOSURE_BY_STARS[s.stars] : 0
}

/** 球探总监：球探考察耗时倍率（1.0 → 0.70）。 */
export function staffScoutingTimeMultiplier(game: Pick<GameState, 'staff' | 'season' | 'world'>): number {
  const s = activeStaffOf(game, 'chief_scout')
  return s ? 1 - SCOUT_TIME_CUT_BY_STARS[s.stars] : 1
}

/** Multiplier for uncertainty in scouting reports. */
export function staffScoutPrecisionMultiplier(game: Pick<GameState, 'staff' | 'season' | 'world'>): number {
  const s = activeStaffOf(game, 'chief_scout')
  return s ? 1 - SCOUT_PRECISION_IMPROVE_BY_STARS[s.stars] : 1
}

/** 体能与医疗主管：轻伤恢复耗时倍率（1.0 → 0.80）。 */
export function staffInjuryDurationMultiplier(game: Pick<GameState, 'staff' | 'season' | 'world'>): number {
  const s = activeStaffOf(game, 'physio_director')
  return s ? 1 - INJURY_DURATION_CUT_BY_STARS[s.stars] : 1
}

/** 体能与医疗主管：伤病发生概率倍率（1.0 → 0.85）。 */
export function staffInjuryRiskMultiplier(game: Pick<GameState, 'staff' | 'season' | 'world'>): number {
  const s = activeStaffOf(game, 'physio_director')
  return s ? 1 - INJURY_RISK_CUT_BY_STARS[s.stars] : 1
}

/** 谈判总监：买人要价松动倍率（1.0 → 0.95）。 */
export function staffBuyPriceMultiplier(game: Pick<GameState, 'staff' | 'season' | 'world'>): number {
  const s = activeStaffOf(game, 'negotiation_director')
  return s ? 1 - BUY_DISCOUNT_BY_STARS[s.stars] : 1
}

/** 谈判总监：卖人推荐溢价倍率（1.0 → 1.04）。 */
export function staffSellPriceMultiplier(game: Pick<GameState, 'staff' | 'season' | 'world'>): number {
  const s = activeStaffOf(game, 'negotiation_director')
  return s ? 1 + SELL_PREMIUM_BY_STARS[s.stars] : 1
}

/** Current assistant level, or zero if inactive. */
export function staffAssistantStars(game: Pick<GameState, 'staff' | 'season' | 'world'>): number {
  return activeStaffOf(game, 'assistant_coach')?.stars ?? 0
}

/** Current active chief scout stars (0..5). */
export function staffChiefScoutStars(game: Pick<GameState, 'staff' | 'season' | 'world'>): number {
  return activeStaffOf(game, 'chief_scout')?.stars ?? 0
}

/**
 * Signing and renewal each prepay one season.
 * Collect the remaining annual staff salaries outside the player wage cap.
 */
export function settleStaffSeasonSalaries(
  game: Pick<GameState, 'staff' | 'season' | 'world' | 'economy' | 'board'>,
  seasonIndex = game.world?.seasonIndex ?? game.season?.index,
): { charged: number; paid: Array<{ role: StaffRoleId; amount: number }> } {
  const result = { charged: 0, paid: [] as Array<{ role: StaffRoleId; amount: number }> }
  if (seasonIndex === undefined || !isClubStaffUnlocked(seasonIndex) || !game.staff) return result
  const economy = game.economy
  if (!economy || !Number.isSafeInteger(economy.balance)) return result
  for (const role of STAFF_ROLE_ORDER) {
    const hired = game.staff.slots[role]
    if (!hired || !Number.isFinite(hired.expiresSeason)) continue
    const paidThrough = Number.isFinite(hired.paidThroughSeason) ? Math.floor(hired.paidThroughSeason!) : hired.hiredSeason
    const dueThrough = Math.min(seasonIndex, hired.expiresSeason)
    if (dueThrough <= paidThrough) continue
    const due = Math.max(0, hired.seasonSalary) * (dueThrough - paidThrough)
    // An unpaid season suspends the benefit until the next successful payment.
    if (!Number.isSafeInteger(due) || availableClubOperatingFunds(game) < due) {
      hired.paidThroughSeason = paidThrough
      continue
    }
    const amount = due
    if (amount > 0) {
      spendTransferFunds(game, amount)
      result.charged += amount
      result.paid.push({ role, amount })
    }
    hired.paidThroughSeason = dueThrough
  }
  return result
}
