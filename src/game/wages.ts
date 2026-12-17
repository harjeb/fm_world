import { caOf, equivalentCaForEconomy } from './ca.ts'
import { isTsubasaPlayer } from './data/tsubasa-specials.ts'
import { isRetiringThisSeason } from './retirement.ts'
import type { GameState, Player } from './types.ts'

/** 《足球小将》全明星球员统一周薪。 */
export const TSUBASA_WAGE = 1_000

/**
 * 11 人制每队 25 人（7 人制时 18 人）：单人工资按 18 / 25 缩放，整队工资总额和 7 人制时相当，
 * 经济系统（收入、设施、AI 账本）不用跟着重调。
 */
export const SQUAD_WAGE_SCALE = 18 / 25

/** 单名球员每轮初始工资封顶（与身价封顶 2000 万对齐，覆盖原始 CA ~300 顶级巨星并杜绝指数爆炸）。 */
export const WAGE_CAP = 25_000

/** 续约后允许的单人每轮工资封顶（支持顶级球星多次真实加薪同时防止指数爆炸）。 */
export const RENEWAL_WAGE_CAP = 45_000

/** 真实球星（带 starKey）的默认签约工资溢价与保底（避免 220–245 CA 球星只拿 1,000–2,000/轮）。 */
export const STAR_WAGE_MULTIPLIER = 1.8
export const STAR_WAGE_FLOOR = 4_000

/** 青训出身球员首次续约（从青训合同转首份职业长约）的母队折扣。 */
export const YOUTH_FIRST_RENEWAL_DISCOUNT = 0.75

/** 续约成长定价（按 1500 CA 尺度校准：首续涨幅约控制在 +30%–40%，与 fairWage 比例联动 + 封顶固定补贴）。 */
const RENEWAL_GROWTH_RATE_PER_1000_CA = 0.24
const RENEWAL_GROWTH_MAX_RATE = 0.28
const RENEWAL_GROWTH_FLAT_PER_CA = 0.35
const RENEWAL_GROWTH_FLAT_CAP = 350

/** 球员续约可接受的新合同年限区间（从当前赛季起算）。 */
export const CONTRACT_RENEWAL_MIN_YEARS = 3
export const CONTRACT_RENEWAL_MAX_YEARS = 5

const roundWage = (value: number): number => Math.max(500, Math.round(value / 50) * 50)
const renewalAgeFactor = (age: number): number => (age >= 32 ? 0.5 : age >= 30 ? 0.75 : 1)

export function wageForPlayer(player: Player): number {
  if (isTsubasaPlayer(player)) return TSUBASA_WAGE
  // 与身价（bestMarketValue）保持同一口径：只按原始属性（baseAttrs）计算，
  // 避免 AI 持续培养或装备高阶球员卡后把 CA 拉到 450–600 触发指数级天价工资。
  const attrs = player.baseAttrs ?? player.attrs
  const positions = player.basePositions ?? player.positions
  const isGk = positions.GK > 0
  const ca = equivalentCaForEconomy(caOf(attrs, isGk), isGk)
  const baseRaw = 800 * SQUAD_WAGE_SCALE * Math.pow(1.035, ca - 200)
  const raw = player.starKey ? Math.max(STAR_WAGE_FLOOR, baseRaw * STAR_WAGE_MULTIPLIER) : baseRaw
  return Math.min(WAGE_CAP, roundWage(raw))
}

/** 球员按年龄、星级与当前战力自然期望的新合同年限（3–5 年）。 */
export function preferredRenewalYears(player: Player): 3 | 4 | 5 {
  const age = player.age ?? 24
  const curCa = caOf(player.attrs, player.positions.GK > 0)
  if (age <= 24) return 5
  if (age <= 29) return (player.starKey || curCa >= 360) ? 5 : 4
  if (age <= 31) return 4
  return 3
}

export type ContractRenewalPreview = {
  /** 是否允许发起续约（合同尚未签满 5 年）。 */
  canRenew: boolean
  /** 请求的年限是否合法（3-5 年且晚于当前到期赛季）。 */
  validYears: boolean
  /** 是否属于提前续约（当前合同仍剩余 2 季及以上）。 */
  isEarlyRenewal: boolean
  /** 是否享受青训球员首次续约（母队 75 折）优惠。 */
  isYouthFirstRenewal: boolean
  /** 是否因球员已提出转会请求而被拒绝常规续约（需先处理诉求或面谈提议加薪续约）。 */
  blockedByTransferRequest?: boolean
  /** 因不满 / 转会请求产生的额外留人加薪溢价百分比（0 / 5 / 10 / 15）。 */
  satisfactionPremiumPct?: number
  currentSeason: number
  currentExpires: number
  remainingSeasons: number
  minYears: number
  maxYears: number
  /** 球员期望的新合同年限（已钳制在可选区间内）。 */
  preferredYears: number
  /** 本次预览采用的年限。 */
  years: number
  /** 所有合法可选年限（3-5 年内且能延长到期赛季）。 */
  availableYears: number[]
  nextExpiresSeason: number
  /** 续约前有效基础工资（异常天价存量合同会先回调至合理基准）。 */
  currentWage: number
  fairWage: number
  marketFairWage: number
  demandedWage: number
  raiseAmount: number
  raisePct: number
  reason?: string
}

/**
 * 计算球员续约 / 提前续约的条件与涨薪诉求（仿 FM）：
 * - 新合同固定为 3–5 年（从当前赛季起算），必须晚于现有到期赛季；
 * - 剩余 2 季及以上时视为「提前续约」，球员额外索要少量提前锁定溢价；
 * - 培养成长溢价按原始身价档位（fairWage）比例叠加并设固定托底上限，避免 1500 CA 体系下低薪阵容暴涨；
 * - 30 岁及以上逐步收窄涨薪系数；青训出身球员首次续约享母队 75 折优惠；
 * - 每次续约均在当前工资与成长后身价定位之间取高值，确保历次续约持续涨薪（封顶 RENEWAL_WAGE_CAP）。
 */
export function previewContractRenewal(
  game: Pick<GameState, 'season' | 'world'> & Partial<Pick<GameState, 'satisfaction'>>,
  player: Player,
  requestedYears?: number,
  options?: { allowTransferRequest?: boolean },
): ContractRenewalPreview {
  const currentSeason = game.world?.seasonIndex ?? game.season.index
  const currentExpires = player.contract?.expiresSeason ?? currentSeason
  const isRetiring = isRetiringThisSeason(currentSeason, player)
  const sat = game.satisfaction?.[player.id]
  const hasActiveTransferRequest = sat?.transferRequest?.status === 'active'
  const hasActiveRenewalPromise = Boolean(sat?.promises.renewals.some((promise) => promise.status === 'active'))
  const blockedByTransferRequest = Boolean(hasActiveTransferRequest && !hasActiveRenewalPromise && !options?.allowTransferRequest)
  const remainingSeasons = Math.max(0, currentExpires - currentSeason)
  const minYears = Math.max(CONTRACT_RENEWAL_MIN_YEARS, remainingSeasons + 1)
  const maxYears = CONTRACT_RENEWAL_MAX_YEARS
  const canRenew = !isRetiring && !blockedByTransferRequest && minYears <= maxYears
  const availableYears = canRenew
    ? Array.from({ length: maxYears - minYears + 1 }, (_, index) => minYears + index)
    : []
  const preferredYears = canRenew
    ? Math.min(maxYears, Math.max(minYears, preferredRenewalYears(player)))
    : maxYears
  const targetYears = requestedYears === undefined ? preferredYears : requestedYears
  const validYears = canRenew
    && Number.isSafeInteger(targetYears)
    && targetYears >= CONTRACT_RENEWAL_MIN_YEARS
    && targetYears <= CONTRACT_RENEWAL_MAX_YEARS
    && currentSeason + targetYears > currentExpires
  const effectiveYears = canRenew
    ? Math.min(maxYears, Math.max(minYears, Number.isSafeInteger(targetYears) ? targetYears : preferredYears))
    : maxYears
  const nextExpiresSeason = currentSeason + effectiveYears
  const isEarlyRenewal = remainingSeasons >= 2

  const tsubasa = isTsubasaPlayer(player)
  const isGk = player.positions.GK > 0
  const fairWage = wageForPlayer(player)
  const baseAttrs = player.baseAttrs ?? player.attrs
  const basePositions = player.basePositions ?? player.positions
  const baseCa = caOf(baseAttrs, basePositions.GK > 0)
  const curCa = caOf(player.attrs, isGk)
  const caGain = Math.max(0, curCa - baseCa)
  const ageFactor = renewalAgeFactor(player.age ?? 24)
  const growthMul = 1 + Math.min(RENEWAL_GROWTH_MAX_RATE, (caGain / 1000) * RENEWAL_GROWTH_RATE_PER_1000_CA) * ageFactor
  const growthFlat = Math.round((Math.min(RENEWAL_GROWTH_FLAT_CAP, caGain * RENEWAL_GROWTH_FLAT_PER_CA) * ageFactor) / 50) * 50
  const isYouthFirstRenewal = !tsubasa && Boolean(player.youthOrigin) && (player.contract?.renewals ?? 0) === 0
  const rawMarketFair = roundWage(fairWage * growthMul + growthFlat)
  const discountedMarketFair = isYouthFirstRenewal ? roundWage(rawMarketFair * YOUTH_FIRST_RENEWAL_DISCOUNT) : rawMarketFair
  const marketFairWage = tsubasa ? TSUBASA_WAGE : Math.min(RENEWAL_WAGE_CAP, discountedMarketFair)

  const rawCurrentWage = player.contract?.wage ?? 0
  const currentWage = rawCurrentWage <= RENEWAL_WAGE_CAP ? rawCurrentWage : fairWage
  const yearPremium = (effectiveYears - CONTRACT_RENEWAL_MIN_YEARS) * 0.025
  const earlyPremium = isEarlyRenewal ? 0.04 : 0
  const growthRate = caGain >= 500 ? 0.03 : 0
  const satisfactionPremium = hasActiveTransferRequest ? 0.15 : sat?.band === 'critical' ? 0.10 : sat?.band === 'unhappy' ? 0.05 : 0
  const raiseRate = (0.15 + growthRate + yearPremium + earlyPremium + satisfactionPremium) * ageFactor
  const minRaise = currentWage + Math.max(100, Math.round((currentWage * 0.10 * ageFactor) / 50) * 50)
  const raisedFromCurrent = roundWage(currentWage * (1 + raiseRate))
  const targetFromFair = roundWage(marketFairWage * (1.05 + yearPremium + earlyPremium + satisfactionPremium))
  const demandedWage = tsubasa ? TSUBASA_WAGE : Math.min(RENEWAL_WAGE_CAP, Math.max(minRaise, raisedFromCurrent, targetFromFair))
  const raiseAmount = Math.max(0, demandedWage - currentWage)
  const raisePct = currentWage > 0 ? Math.round((raiseAmount / currentWage) * 100) : 0

  let reason: string | undefined
  if (isRetiring) {
    reason = '已宣布本赛季末退役，无法续约'
  } else if (blockedByTransferRequest) {
    reason = '球员已提出转会请求，暂拒绝常规续约；请先在球员详情中处理诉求或提议加薪续约'
  } else if (!canRenew) {
    reason = `合同已签至第 ${currentExpires} 赛季（余 ${remainingSeasons} 季），已满 ${CONTRACT_RENEWAL_MAX_YEARS} 年无需续约`
  } else if (!validYears) {
    reason = `球员要求签订 ${CONTRACT_RENEWAL_MIN_YEARS}-${CONTRACT_RENEWAL_MAX_YEARS} 年新合同，且须晚于当前到期赛季（第 ${currentExpires} 赛季）`
  }

  return {
    canRenew,
    validYears,
    isEarlyRenewal,
    isYouthFirstRenewal,
    ...(blockedByTransferRequest ? { blockedByTransferRequest: true } : {}),
    ...(satisfactionPremium > 0 ? { satisfactionPremiumPct: Math.round(satisfactionPremium * 100) } : {}),
    currentSeason,
    currentExpires,
    remainingSeasons,
    minYears,
    maxYears,
    preferredYears,
    years: effectiveYears,
    availableYears,
    nextExpiresSeason,
    currentWage,
    fairWage,
    marketFairWage,
    demandedWage,
    raiseAmount,
    raisePct,
    reason,
  }
}

/**
 * 一次性存量续约回调：对曾按旧版线性 CA 加成（caGain * 4.5）续约过的球员，
 * 从其初始合理薪资按新公式重算同次数续约后的目标工资，只降不升。返回实际下调工资的球员数。
 */
export function recalibrateRenewedContractWages(
  game: Pick<GameState, 'roster' | 'season' | 'world'>,
  youthBaseWage = 100,
): number {
  const currentSeason = game.world?.seasonIndex ?? game.season.index
  let adjusted = 0
  for (const player of game.roster) {
    const contract = player?.contract
    if (!contract || contract.clubId !== 'player') continue
    if (isTsubasaPlayer(player)) continue
    const renewals = contract.renewals ?? 0
    if (!Number.isFinite(renewals) || renewals <= 0) continue

    const count = Math.min(5, Math.max(1, Math.floor(renewals)))
    const impliedYears = Math.min(
      CONTRACT_RENEWAL_MAX_YEARS,
      Math.max(CONTRACT_RENEWAL_MIN_YEARS, (contract.expiresSeason ?? currentSeason + CONTRACT_RENEWAL_MAX_YEARS) - currentSeason),
    )
    const simRemaining = impliedYears > CONTRACT_RENEWAL_MIN_YEARS ? 2 : 0
    let simulatedWage = player.youthOrigin ? youthBaseWage : wageForPlayer(player)
    for (let step = 0; step < count; step++) {
      const probe: Player = {
        ...player,
        contract: {
          clubId: 'player',
          wage: simulatedWage,
          expiresSeason: currentSeason + simRemaining,
          renewals: step,
        },
      }
      simulatedWage = previewContractRenewal(game, probe, impliedYears).demandedWage
    }
    if (simulatedWage < contract.wage) {
      contract.wage = simulatedWage
      adjusted++
    }
  }
  return adjusted
}

/**
 * 存量合同修复：旧版 wageForPlayer 按培养后 attrs 且无封顶计算，导致接管 AI 球队或续约时
 * 将单人每轮工资算到数万～数亿。凡超过续约封顶（RENEWAL_WAGE_CAP）的异常天价合同统一校正回正常值，
 * 保留正常的签约、历次渐进加薪续约与青训工资（100）。
 */
export function repairInflatedContractWages(roster: Player[]): boolean {
  let changed = false
  for (const player of roster) {
    if (!player?.contract || player.contract.clubId !== 'player') continue
    if (isTsubasaPlayer(player)) {
      if (player.contract.wage !== TSUBASA_WAGE) {
        player.contract.wage = TSUBASA_WAGE
        changed = true
      }
      continue
    }
    if (player.contract.wage > RENEWAL_WAGE_CAP) {
      player.contract.wage = wageForPlayer(player)
      changed = true
    }
  }
  return changed
}

export function isPlayerAutoRenew(player: Pick<Player, 'contract'>): boolean {
  return player.contract?.autoRenew !== false
}

/** 开关单名球员的到期自动续约（缺省默认开启，关闭后合同到期进入自由市场）。 */
export function setPlayerAutoRenew(
  game: Pick<GameState, 'roster'>,
  playerId: string,
  autoRenew: boolean,
): { ok: boolean; error?: string; playerId?: string; autoRenew?: boolean } {
  const player = game.roster.find((item) => item.id === playerId)
  if (!player) return { ok: false, error: '球员不在你的阵容' }
  if (player.youthOrigin && player.youthOrigin.promotedAt === undefined) {
    return { ok: false, error: '在营青训暂不参与合同自动续约' }
  }
  if (!player.contract || player.contract.clubId !== 'player') {
    return { ok: false, error: '该球员没有可设置的俱乐部合同' }
  }
  player.contract.autoRenew = autoRenew === true
  return { ok: true, playerId, autoRenew: player.contract.autoRenew }
}

export function rosterWageBill(players: readonly Pick<Player, 'contract'>[]): number {
  return players.reduce((sum, player) => sum + (player.contract?.wage ?? 0), 0)
}

export function worldWageBill(game: Pick<GameState, 'roster'>): number {
  return rosterWageBill(game.roster)
}
