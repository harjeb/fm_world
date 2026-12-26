import { analyzeAIDepth, analyzeAIPositionBalance, playerPrimaryBucket, type AIDepth } from './ai-depth.ts'
import { isRealStar, primaryPosition, registerAIStar } from './ai-club.ts'
import { checkTransferBudget, checkWageCapForSigning, spendTransferFunds } from './board.ts'
import { caOf } from './ca.ts'
import { destroyPlayerCards, untrainedPlayer } from './cards.ts'
import { isTsubasaPlayer } from './data/tsubasa-specials.ts'
import { isRetiringThisSeason, retiringLockReason } from './retirement.ts'
import { TIER_ROUND_INCOME, economyOf } from './economy.ts'
import { breakYouthLoyalty, consumeFfpTransferExemption, ffpTransferRestrictionError } from './ffp.ts'
import {
  NEGOTIATION_COOLDOWN_MS,
  INSTALLMENT_DEBT_INCOME_RATIO,
  aiBuyDayOf,
  aiStarterSalesOf,
  aiUntouchableIds,
  applySolidarityTax,
  assessRelease,
  computeBuyerTransferTax,
  grantAISaleReplacementCredit,
  isSwapOnlySquadBlock,
  recordAIStarterSale,
  recordSeasonTransferSpend,
  requiredFreeSigningFee,
  seasonTransferSpendOf,
  sellerSquadError,
  type ReleaseAssessment,
} from './transfer-rules.ts'
import {
  TIER_LABELS,
  createContractPromise,
  negotiationDemands,
  negotiationFailure,
  negotiationTerms,
  type NegotiationAnswers,
  type NegotiationDemands,
} from './negotiation.ts'
import { basePlayerMarketValue, isRealStarValuation, valuationSeasonOf } from './pricing.ts'
import { endSatisfactionMembership, ensureSatisfaction } from './satisfaction-game.ts'
import { ensureClubShirtNumbers } from './shirt-numbers.ts'
import { archiveDepartingLegend } from './hall-of-fame.ts'
import { MIN_SQUAD, repairLineup, validateLineup } from './squad.ts'
import { sanitizeAutoSubPlan } from './match/management.ts'
import { recordTransfer } from './transfer-news.ts'
import { wageForPlayer } from './wages.ts'
import { youthTransferBlocked } from './youth.ts'
import { staffBuyPriceMultiplier } from './club-staff.ts'
import type {
  AIClubState,
  AITeam,
  GameState,
  Player,
  StructuredOffer,
  TierId,
  TransferLedger,
  TransferNegotiationSession,
} from './types.ts'

export const MAX_BOSMAN_PRE_CONTRACTS_PER_SEASON = 2
export const BOSMAN_OPEN_ROUND = 20
export const BOSMAN_MIN_AGE = 23

export function ensureTransferLedger(store: { transferLedger?: TransferLedger }): TransferLedger {
  return (store.transferLedger ??= {
    installmentsOut: [],
    installmentsIn: [],
    addOnsPending: [],
    sellOnClauses: [],
    preContracts: [],
    activeLoans: [],
  })
}

export function maxInstallmentDebt(tier: TierId | undefined): number {
  const income = TIER_ROUND_INCOME[tier ?? 'division2'] ?? TIER_ROUND_INCOME.division2
  return Math.round(income * 38 * INSTALLMENT_DEBT_INCOME_RATIO)
}

export function currentInstallmentDebt(ledger: TransferLedger | undefined): number {
  return (ledger?.installmentsOut ?? []).reduce((sum, item) => sum + item.perSeason * item.remainingSeasons, 0)
}

/** 找出 AI 球队当前阵容最缺的 1–2 个位置分组，供询价提示与球员互换抵价。 */
export function aiWantedPositions(team: Pick<AITeam, 'players' | 'lineup'>): string[] {
  const depth = analyzeAIDepth(team)
  const balance = analyzeAIPositionBalance(team)
  const wanted: string[] = []
  for (const bucket of balance.shortBuckets) {
    const coarse = bucket === 'FB' ? 'W' : bucket
    if (!wanted.includes(coarse)) wanted.push(coarse)
  }
  for (const pos of ['GK', 'CB', 'W', 'CM', 'ST'] as const) {
    const count = team.players.filter(p => primaryPosition(p) === pos).length
    const target = pos === 'GK' ? 2 : 4
    if (count < target && !wanted.includes(pos)) wanted.push(pos)
  }
  if (!wanted.length && depth.missing > 0) {
    const weakest = (['GK', 'CB', 'W', 'CM', 'ST'] as const)
      .map(pos => ({ pos, count: team.players.filter(p => primaryPosition(p) === pos).length }))
      .sort((a, b) => a.count - b.count)[0]
    if (weakest) wanted.push(weakest.pos)
  }
  return wanted.slice(0, 2)
}

export function isScoutReportReady(game: Pick<GameState, 'scoutReports'>, playerId: string, now: number): boolean {
  return Boolean(game.scoutReports?.some(r => r.playerId === playerId && Number.isFinite(r.readyAt) && r.readyAt <= now))
}

export type AgentAvailabilityIntel = {
  playerId: string
  playerName: string
  interestLevel: 'eager' | 'interested' | 'hesitant' | 'uninterested'
  interestLabel: string
  demands: NegotiationDemands
  wageRange: [number, number]
  signingFeeRange: [number, number]
  asksReleaseClause: boolean
  scouted: boolean
  knownReleaseClause?: number
  knownRelegationReleaseClause?: number
  expiresSeason?: number
}

export function askAgentAvailability(
  game: Pick<GameState, 'seed' | 'world' | 'season' | 'scoutReports'>,
  player: Player,
  now = Date.now(),
): AgentAvailabilityIntel {
  const demands = negotiationDemands(game, player)
  const scouted = isScoutReportReady(game, player.id, now)
  const tol = scouted ? 0.05 : 0.20
  const myTier = game.season?.tier ?? 'division2'
  const tierOrder: Record<TierId, number> = { division2: 1, division1: 2, champions: 3 }
  const gap = demands.minTier ? Math.max(0, tierOrder[demands.minTier] - tierOrder[myTier]) : 0
  let interestLevel: AgentAvailabilityIntel['interestLevel'] = 'interested'
  let interestLabel = '感兴趣（配合定位可谈）'
  if (gap === 0 && demands.role !== 'star') {
    interestLevel = 'eager'
    interestLabel = '热切加盟'
  } else if (gap === 1) {
    interestLevel = 'hesitant'
    interestLabel = `谨慎观望（期望 ${TIER_LABELS[demands.minTier!]}，需核心定位与违约金跳板）`
  } else if (gap >= 2) {
    interestLevel = 'hesitant'
    interestLabel = `门槛很高（跨多级，须绝对核心+签字费+解约金）`
  }
  const roundW = (v: number) => Math.max(500, Math.round(v / 50) * 50)
  const roundK = (v: number) => Math.max(0, Math.round(v / 1000) * 1000)
  const seasonIdx = game.world?.seasonIndex ?? game.season?.index ?? 1
  const relegatedClauseActive = Boolean(player.contract?.relegationReleaseClause && game.world?.relegatedClubIds?.includes(player.contract.clubId))
  return {
    playerId: player.id,
    playerName: player.name,
    interestLevel,
    interestLabel,
    demands,
    wageRange: [roundW(demands.expectedWage * (1 - tol)), roundW(demands.expectedWage * (1 + tol))],
    signingFeeRange: [roundK(demands.expectedSigningFee * (1 - tol)), roundK(demands.expectedSigningFee * (1 + tol))],
    asksReleaseClause: demands.asksReleaseClause,
    scouted,
    ...(scouted && player.contract?.releaseClause ? { knownReleaseClause: player.contract.releaseClause } : {}),
    ...(scouted && relegatedClauseActive ? { knownRelegationReleaseClause: player.contract!.relegationReleaseClause } : {}),
    ...(scouted && player.contract?.expiresSeason ? { expiresSeason: player.contract.expiresSeason } : {}),
  }
}

export type ClubEnquiryIntel = {
  clubId: string
  clubName: string
  playerId: string
  stance: 'for-sale' | 'reluctant' | 'not-for-sale'
  stanceLabel: string
  askingRange: [number, number] | null
  wantedPositions: string[]
  terms: ReleaseAssessment
  bosmanEligible: boolean
  activeReleaseClause?: number
  scouted: boolean
  /** 各位置最低原始 CA（供联机前端精准预览球员互换能否升级对方名单）。 */
  weakestBaseCaByPos?: Record<string, number>
  /** 若互换命中紧缺位置免除 +45% 溢价后的心理底价。 */
  askingWithSwapWaiver?: number | null
  /** 仅因对方阵容人数/门将触底而被纯现金拦下：附带合规互换球员即可谈判。 */
  swapOnly?: boolean
}

export function isClubRelegatedInWorld(game: Pick<GameState, 'world'>, clubId: string): boolean {
  return Boolean(game.world?.relegatedClubIds?.includes(clubId))
}

export function isClubUnderFfpCrisis(aiClub: AIClubState | undefined): boolean {
  const lastTier = aiClub?.ffp?.history.at(-1)?.tierLevel ?? 0
  return lastTier >= 3
}

/** Discount the selling club asking price only. */
export function applyStaffBuyDiscount(
  game: Pick<GameState, 'staff' | 'season' | 'world'>,
  asking: number | null,
): number | null {
  if (asking === null || !Number.isFinite(asking)) return asking
  const multiplier = staffBuyPriceMultiplier(game)
  if (multiplier === 1) return asking
  return Math.max(1, Math.round(asking * multiplier))
}

export function aiTermsForTarget(
  game: Pick<GameState, 'appearances' | 'cards' | 'season' | 'world' | 'aiClubs' | 'staff'>,
  team: AITeam,
  player: Player,
  aiClub?: AIClubState,
  depth?: AIDepth,
  untouchables?: ReadonlySet<string>,
  now = Date.now(),
): ReleaseAssessment {
  const seasonIndex = game.world?.seasonIndex ?? game.season?.index ?? 1
  const round = game.season?.round ?? 1
  const d = depth ?? analyzeAIDepth(team)
  const untouchableSet = untouchables ?? aiUntouchableIds(team, undefined, seasonIndex)
  const untouchable = untouchableSet.has(player.id)
  const balance = analyzeAIPositionBalance(team, seasonIndex)
  const bucket = playerPrimaryBucket(player)
  const positionSurplus = !untouchable
    && d.expendable.has(player.id)
    && balance.surplusIds.has(player.id)
    && balance.counts[bucket] >= balance.hoardThresholds[bucket] + 1
  const fireSale = Boolean(aiClub?.fireSalePlayerIds?.includes(player.id)) || positionSurplus
  const ffpPressure = Boolean(!fireSale && (aiClub?.ffp?.history.at(-1)?.tierLevel ?? 0) >= 2)
  const clubCrisis = isClubRelegatedInWorld(game, team.id) || isClubUnderFfpCrisis(aiClub)
  const day = aiBuyDayOf(now, game.world?.clockShift ?? game.season?.clockShift ?? 0)
  const outflow = aiStarterSalesOf(aiClub, seasonIndex, day)
  const terms = assessRelease({
    player,
    lineup: team.lineup,
    minutes: game.appearances?.[player.id],
    value: basePlayerMarketValue(player, seasonIndex),
    depthShortage: untouchable ? false : !d.expendable.has(player.id),
    untouchable,
    fireSale,
    ffpPressure,
    clubCrisis,
    seasonIndex,
    round,
    starterOutflowSeason: outflow.seasonCount,
    starterOutflowDay: outflow.dayCount,
  })
  const asking = applyStaffBuyDiscount(game, terms.asking)
  return asking === terms.asking ? terms : { ...terms, asking }
}

export function enquireClubTransfer(
  game: GameState,
  team: AITeam,
  player: Player,
  now = Date.now(),
): ClubEnquiryIntel {
  const aiClub = game.aiClubs?.[team.id]
  const depth = analyzeAIDepth(team)
  const terms = aiTermsForTarget(game, team, player, aiClub, depth, undefined, now)
  const swapOnly = Boolean(
    !player.loan
    && terms.asking !== null
    && sellerSquadError(team, player, depth, game) !== null
    && isSwapOnlySquadBlock(team, player, depth, game),
  )
  const scouted = isScoutReportReady(game, player.id, now)
  const wantedPositions = aiWantedPositions(team)
  const seasonIdx = game.world?.seasonIndex ?? game.season?.index ?? 1
  const round = game.season?.round ?? 1
  const isLoanedPlayer = Boolean(player.loan)
  const bosmanEligible = Boolean(
    !isLoanedPlayer
    && round >= BOSMAN_OPEN_ROUND
    && (player.age ?? 24) >= BOSMAN_MIN_AGE
    && player.contract?.expiresSeason !== undefined
    && player.contract.expiresSeason <= seasonIdx,
  )
  const relClause = !isLoanedPlayer && player.contract?.relegationReleaseClause && round <= 10 && isClubRelegatedInWorld(game, team.id)
    ? player.contract.relegationReleaseClause
    : undefined
  const activeReleaseClause = isLoanedPlayer ? undefined : (relClause ?? player.contract?.releaseClause)

  let stance: ClubEnquiryIntel['stance'] = 'reluctant'
  let stanceLabel = '非主动兜售（高价/互换可谈）'
  if (isLoanedPlayer) {
    stance = 'not-for-sale'
    stanceLabel = '租借加盟球员（不可转会/转租）'
  } else if (terms.asking === null) {
    stance = 'not-for-sale'
    stanceLabel = terms.reasons[0] ?? '球队核心非卖品'
  } else if (swapOnly) {
    stance = 'reluctant'
    stanceLabel = '仅限互换（对方阵容已触底，附带同位/升级互换球员可谈）'
  } else if (terms.fireSale || terms.status === 'fringe' || (terms.requiredPremium ?? 1) <= 0.15) {
    stance = 'for-sale'
    stanceLabel = terms.fireSale ? 'FFP 清洗 / 特惠出售中' : '欢迎报价出售'
  }
  const tol = scouted ? 0.05 : 0.15
  const askingRange: [number, number] | null = !isLoanedPlayer && terms.asking
    ? [Math.round(terms.asking * (1 - tol) / 1000) * 1000, Math.round(terms.asking * (1 + tol) / 1000) * 1000]
    : null
  const weakestBaseCaByPos: Record<string, number> = {}
  for (const tp of team.players) {
    const pos = primaryPosition(tp)
    const ca = caOf(tp.baseAttrs ?? tp.attrs, tp.positions.GK > 0)
    if (weakestBaseCaByPos[pos] === undefined || ca < weakestBaseCaByPos[pos]) {
      weakestBaseCaByPos[pos] = ca
    }
  }
  const askingWithSwapWaiver = isLoanedPlayer || terms.asking === null
    ? null
    : reservationPriceWithSwap(game, team, player, true, now).asking
  return {
    clubId: team.id,
    clubName: team.name,
    playerId: player.id,
    stance,
    stanceLabel,
    askingRange,
    wantedPositions,
    terms,
    bosmanEligible,
    ...(scouted && activeReleaseClause ? { activeReleaseClause } : {}),
    scouted,
    weakestBaseCaByPos,
    askingWithSwapWaiver,
    ...(swapOnly ? { swapOnly: true } : {}),
  }
}

export type EvaluatedStructuredOffer = {
  valid: boolean
  error?: string
  effectiveValue: number
  cashTotal: number
  upfront: number
  installmentsTotal: number
  swapCredit: number
  swapWaivesDepthShortage: boolean
  addOnsCredit: number
  sellOnCredit: number
  acceptedSwaps: Player[]
}

/** 计算组合报价在 AI 眼中的「综合等效估值」与互换校验（同时校验首付 ≥ 50% 与分期总额上限）。 */
export function evaluateStructuredOffer(input: {
  game: GameState
  targetTeam?: AITeam
  targetPlayer?: Player
  offer: StructuredOffer
  wantedPositions?: readonly string[]
  baseTargetValue?: number
  targetAge?: number
  targetPrimaryPos?: string
  weakestBaseCaByPos?: Readonly<Record<string, number>>
}): EvaluatedStructuredOffer {
  const { game, targetTeam, targetPlayer, offer } = input
  const fail = (error: string): EvaluatedStructuredOffer => ({
    valid: false,
    error,
    effectiveValue: 0,
    cashTotal: 0,
    upfront: 0,
    installmentsTotal: 0,
    swapCredit: 0,
    swapWaivesDepthShortage: false,
    addOnsCredit: 0,
    sellOnCredit: 0,
    acceptedSwaps: [],
  })

  const upfront = Math.max(0, Math.round(offer.upfront || 0))
  const instTotal = offer.installments ? Math.max(0, Math.round(offer.installments.total || 0)) : 0
  if (instTotal > 0 && offer.installments!.seasons !== 2) {
    return fail('分期付款仅支持 2 个赛季期数')
  }
  const cashTotal = upfront + instTotal
  if (cashTotal > 0 && upfront < Math.floor(cashTotal * 0.5)) {
    return fail('首付现金不得低于现金总价的 50%')
  }

  const tier = game.season?.tier ?? 'division2'
  if (instTotal > 0) {
    const ledger = ensureTransferLedger(game)
    const maxDebt = maxInstallmentDebt(tier)
    const nextDebt = currentInstallmentDebt(ledger) + instTotal
    if (nextDebt > maxDebt) {
      return fail(`分期总欠款超出上限（上限 ${maxDebt.toLocaleString()}，当前+本次合计 ${nextDebt.toLocaleString()}）`)
    }
  }

  const wanted = input.wantedPositions ?? (targetTeam ? aiWantedPositions(targetTeam) : [])
  const swapIds = [...new Set(offer.swapPlayerIds ?? [])]
  if (swapIds.length > 2) return fail('每次互换最多附带 2 名球员')

  const acceptedSwaps: Player[] = []
  let swapCredit = 0
  let swapWaivesDepthShortage = false
  const restRoster = game.roster.filter(p => !swapIds.includes(p.id))
  if (swapIds.length > 0) {
    if (restRoster.length < MIN_SQUAD) return fail(`互换离队后阵容人数不能少于 ${MIN_SQUAD} 人`)
    const repaired = repairLineup(restRoster, game.lineup)
    if (!validateLineup(restRoster, repaired.lineup).valid) {
      return fail('互换离队后我方无法组成合法阵容')
    }
  }

  const seasonIndex = valuationSeasonOf(game)
  const baseTargetVal = targetPlayer ? basePlayerMarketValue(targetPlayer, seasonIndex) : Math.max(0, Math.round(input.baseTargetValue ?? 0))
  const targetPrimaryPos = targetPlayer ? primaryPosition(targetPlayer) : input.targetPrimaryPos
  for (const sid of swapIds) {
    const p = game.roster.find(item => item.id === sid)
    if (!p) return fail('互换球员不在本队阵容内')
    if (youthTransferBlocked(p) || isTsubasaPlayer(p)) return fail(`${p.name} 不可用于转会互换`)
    if (isRetiringThisSeason(game, p)) return fail(retiringLockReason(p))
    if (game.training[p.id] && !game.training[p.id].completed) return fail(`${p.name} 正在培养中`)
    if (p.loan) return fail(`${p.name} 处于租借期，不可互换`)
    const pos = primaryPosition(p)
    const val = basePlayerMarketValue(p, seasonIndex)
    const hitsWanted = wanted.includes(pos) || (targetPrimaryPos !== undefined && pos === targetPrimaryPos)
    const myBaseCa = caOf(p.baseAttrs ?? p.attrs, p.positions.GK > 0)
    let upgradesSamePos = true
    if (targetTeam) {
      const targetPosPlayers = targetTeam.players.filter(tp => primaryPosition(tp) === pos)
      const weakestSamePos = targetPosPlayers.length ? Math.min(...targetPosPlayers.map(tp => caOf(tp.baseAttrs ?? tp.attrs, tp.positions.GK > 0))) : 0
      upgradesSamePos = targetPosPlayers.length === 0 || myBaseCa > weakestSamePos + 6
    } else if (input.weakestBaseCaByPos) {
      const weakestSamePos = input.weakestBaseCaByPos[pos]
      upgradesSamePos = weakestSamePos === undefined || myBaseCa > weakestSamePos + 6
    }
    if (hitsWanted) {
      swapCredit += val
      swapWaivesDepthShortage = true
      acceptedSwaps.push(p)
    } else if (upgradesSamePos) {
      swapCredit += Math.round(val * 0.85)
      acceptedSwaps.push(p)
    } else {
      return fail(`对方不缺 ${pos} 位置且 ${p.name} 无法升级对方名单，无法折抵转会费`)
    }
  }

  const appAddon = Math.min(Math.round(upfront * 0.25), Math.max(0, Math.round(offer.addOns?.appearances?.amount ?? 0)))
  const titleAddon = Math.min(Math.round(upfront * 0.25), Math.max(0, Math.round(offer.addOns?.titleOrPromotion?.amount ?? 0)))
  const titleDiscount = tier === 'champions' ? 0.50 : tier === 'division1' ? 0.40 : 0.30
  const addOnsCredit = Math.round(appAddon * 0.75 + titleAddon * titleDiscount)

  const sellPct = Math.max(0, Math.min(0.25, offer.sellOnProfitPct ?? 0))
  const targetAge = targetPlayer ? (targetPlayer.age ?? 24) : (input.targetAge ?? 24)
  const ageWeight = targetAge <= 24 ? 0.80 : targetAge <= 28 ? 0.40 : 0
  const sellOnCredit = Math.round(baseTargetVal * sellPct * ageWeight)

  const instCredit = Math.round(instTotal * 0.88)
  const effectiveValue = upfront + instCredit + addOnsCredit + sellOnCredit + swapCredit

  return {
    valid: true,
    effectiveValue,
    cashTotal,
    upfront,
    installmentsTotal: instTotal,
    swapCredit,
    swapWaivesDepthShortage,
    addOnsCredit,
    sellOnCredit,
    acceptedSwaps,
  }
}

function reservationPriceWithSwap(
  game: GameState,
  team: AITeam,
  player: Player,
  swapWaivesDepth: boolean,
  now = Date.now(),
): { asking: number | null; terms: ReleaseAssessment } {
  const aiClub = game.aiClubs?.[team.id]
  const depth = analyzeAIDepth(team)
  const seasonIndex = game.world?.seasonIndex ?? game.season?.index ?? 1
  const untouchables = aiUntouchableIds(team, undefined, seasonIndex)
  const round = game.season?.round ?? 1
  const fireSale = Boolean(aiClub?.fireSalePlayerIds?.includes(player.id))
  const ffpPressure = Boolean(!fireSale && (aiClub?.ffp?.history.at(-1)?.tierLevel ?? 0) >= 2)
  const clubCrisis = isClubRelegatedInWorld(game, team.id) || isClubUnderFfpCrisis(aiClub)
  const untouchable = untouchables.has(player.id)
  const day = aiBuyDayOf(now, game.world?.clockShift ?? game.season?.clockShift ?? 0)
  const outflow = aiStarterSalesOf(aiClub, seasonIndex, day)
  const terms = assessRelease({
    player,
    lineup: team.lineup,
    minutes: game.appearances?.[player.id],
    value: basePlayerMarketValue(player, seasonIndex),
    depthShortage: untouchable || swapWaivesDepth ? false : !depth.expendable.has(player.id),
    untouchable,
    fireSale,
    ffpPressure,
    clubCrisis,
    seasonIndex,
    round,
    starterOutflowSeason: outflow.seasonCount,
    starterOutflowDay: outflow.dayCount,
  })
  const asking = applyStaffBuyDiscount(game, terms.asking)
  return { asking, terms: asking === terms.asking ? terms : { ...terms, asking } }
}

/** 发起并推进多轮谈判（阶段 1 俱乐部间谈判）。 */
export function submitClubNegotiationRound(input: {
  game: GameState
  team: AITeam
  player: Player
  offer: StructuredOffer
  lockedFields?: TransferNegotiationSession['lockedFields']
  sessionId?: string
  now?: number
}): { ok: boolean; error?: string; session?: TransferNegotiationSession } {
  const { game, team, player, offer, lockedFields, now = Date.now() } = input
  const fail = (error: string) => ({ ok: false, error })
  if (game.activeMatch) return fail('比赛进行中不能谈判')
  const ffpErr = ffpTransferRestrictionError(game, { incoming: player, outgoingPlayerIds: offer.swapPlayerIds })
  if (ffpErr) return fail(ffpErr)
  if (isTsubasaPlayer(player)) return fail('足球小将联动球员不允许出售')
  if (player.loan) return fail(`${player.name} 当前为租借加盟球员，不可直接谈判转会`)
  if (isRetiringThisSeason(game, player)) return fail(retiringLockReason(player))

  const ledger = ensureTransferLedger(game)
  const coolKey = `club:${team.id}:${player.id}`
  const coolUntil = ledger.negotiationCooldowns?.[coolKey] ?? 0
  if (coolUntil > now) {
    return fail(`与 ${team.name} 关于 ${player.name} 的谈判处于冷却期（请稍后再试）`)
  }

  let session = input.sessionId
    ? (game.negotiationSessions ??= []).find(s => s.id === input.sessionId && s.stage === 'club')
    : undefined

  const wanted = aiWantedPositions(team)
  const evaluated = evaluateStructuredOffer({ game, targetTeam: team, targetPlayer: player, offer, wantedPositions: wanted })
  if (!evaluated.valid) return fail(evaluated.error ?? '报价结构无效')

  const upfrontTax = computeBuyerTransferTax({
    amount: evaluated.upfront,
    tier: game.season?.tier,
    spentBefore: seasonTransferSpendOf(game),
  })
  const budgetCheck = checkTransferBudget(game, upfrontTax.totalCost)
  if (!budgetCheck.ok) {
    const taxNote = upfrontTax.totalTax > 0
      ? `（首付 ${evaluated.upfront.toLocaleString()} + 买方转会税 ${upfrontTax.totalTax.toLocaleString()} = ${upfrontTax.totalCost.toLocaleString()}）`
      : ''
    return fail(`${budgetCheck.error}${taxNote}`)
  }

  const { asking, terms } = reservationPriceWithSwap(game, team, player, evaluated.swapWaivesDepthShortage, now)
  if (asking === null) return fail(`${player.name} 暂不可谈：${terms.reasons[0]}`)

  const squadErr = sellerSquadError(team, player, undefined, game, evaluated.acceptedSwaps)
  if (squadErr) return fail(squadErr)

  if (!session) {
    session = {
      id: `nego-${game.seed}-${player.id}-${now}`,
      direction: 'buy',
      stage: 'club',
      clubId: team.id,
      clubName: team.name,
      playerId: player.id,
      playerName: player.name,
      baseValue: basePlayerMarketValue(player, valuationSeasonOf(game)),
      reservationPrice: asking,
      patience: 3,
      maxPatience: 3,
      round: 0,
      currentOffer: structuredClone(offer),
      lockedFields,
      wantedPositions: wanted,
      aiFeedback: '',
      expiresAt: now + 24 * 3600_000,
    }
    ;(game.negotiationSessions ??= []).unshift(session)
    game.negotiationSessions = game.negotiationSessions.slice(0, 20)
  } else {
    session.reservationPrice = asking
    session.currentOffer = structuredClone(offer)
    session.lockedFields = lockedFields
  }

  session.round += 1
  if (evaluated.effectiveValue >= asking) {
    session.stage = 'player'
    session.aiFeedback = `${team.name} 接受了这套报价结构，正式准许与 ${player.name} 商谈个人条款！`
    const demands = negotiationDemands(game, player)
    session.playerDemandPreview = {
      role: demands.role === 'star' ? 'star' : demands.role === 'first-team' ? 'first-team' : 'rotation',
      minYears: 3,
      wage: demands.expectedWage,
      signingFee: demands.expectedSigningFee,
      needsReleaseClause: demands.asksReleaseClause,
    }
    return { ok: true, session }
  }

  const ratio = asking > 0 ? evaluated.effectiveValue / asking : 0
  const patienceDrop = ratio < 0.70 ? 2 : 1
  session.patience = Math.max(0, session.patience - patienceDrop)
  if (session.patience <= 0 || session.round >= 4) {
    session.stage = 'collapsed'
    session.aiFeedback = ratio < 0.70
      ? `报价过低（仅心理底价的 ${Math.round(ratio * 100)}%），${team.name} 耗尽耐心中止了谈判（12 小时冷却）。`
      : `多轮拉锯未达成一致，${team.name} 暂时退出谈判（12 小时冷却）。`
    ;(ledger.negotiationCooldowns ??= {})[coolKey] = now + NEGOTIATION_COOLDOWN_MS
    return { ok: true, session }
  }

  // 生成刚好满足底线的可执行还价方案（尊重 lockedFields）
  const shortfall = asking - evaluated.effectiveValue
  const counter = structuredClone(offer)
  const locked = new Set(lockedFields ?? [])
  if (!locked.has('upfront')) {
    counter.upfront = Math.round((counter.upfront + shortfall) / 1000) * 1000
  } else if (!locked.has('installments')) {
    const neededInst = Math.round((shortfall / 0.88) / 1000) * 1000
    counter.installments = { seasons: 2, total: Math.min(counter.upfront, (counter.installments?.total ?? 0) + neededInst) }
  } else {
    counter.sellOnProfitPct = Math.min(0.25, (counter.sellOnProfitPct ?? 0) + 0.15)
    counter.upfront = Math.round((counter.upfront + Math.max(0, shortfall - Math.round(session.baseValue * 0.12))) / 1000) * 1000
  }
  session.counterOffer = counter
  session.aiFeedback = `${team.name} 还价：综合等效估值还差 ${shortfall.toLocaleString()}（可用现金/分期/二次分成或命中其缺位 ${wanted.join('/')} 的互换抵扣）。`
  return { ok: true, session }
}

/** 阶段 2：提交球员个人条款，完成转会、分期入账、二次分成登记及互换离队。 */
export function submitPlayerContractStage(input: {
  game: GameState
  team: AITeam | undefined
  player: Player
  session: TransferNegotiationSession
  answers: NegotiationAnswers
  freePoolRemover?: () => void
  onSellerProceeds?: (sellerId: string, upfront: number, team: AITeam) => void
  now?: number
}): { ok: boolean; error?: string; session: TransferNegotiationSession } {
  const { game, team, player, session, answers, now = Date.now() } = input
  if (session.stage !== 'player') return { ok: false, error: '谈判尚未进入个人条款阶段', session }
  const ffpCtx = session.direction === 'pre-contract'
    ? undefined
    : { incoming: player, incomingWage: answers.wage, outgoingPlayerIds: session.currentOffer.swapPlayerIds }
  if (ffpCtx) {
    const ffpErr = ffpTransferRestrictionError(game, ffpCtx)
    if (ffpErr) return { ok: false, error: ffpErr, session }
  }
  const wageCheck = checkWageCapForSigning(game, player)
  if (!wageCheck.ok) return { ok: false, error: wageCheck.error, session }

  const offerCash = session.direction === 'pre-contract' ? 0 : Math.max(0, session.currentOffer.upfront)
  const signingFee = Math.max(0, Math.round(answers.signingFee ?? 0))
  const tier = game.season?.tier ?? 'division2'
  const buyerTax = session.direction === 'buy'
    ? computeBuyerTransferTax({ amount: offerCash, tier, spentBefore: seasonTransferSpendOf(game) })
    : null
  const totalUpfrontNeeded = offerCash + signingFee + (buyerTax?.totalTax ?? 0)
  const budgetCheck = checkTransferBudget(game, totalUpfrontNeeded)
  if (!budgetCheck.ok) {
    const taxNote = (buyerTax?.totalTax ?? 0) > 0
      ? `（首付 ${offerCash.toLocaleString()} + 签字费 ${signingFee.toLocaleString()} + 买方转会税 ${buyerTax!.totalTax.toLocaleString()} = ${totalUpfrontNeeded.toLocaleString()}）`
      : ''
    return { ok: false, error: `${budgetCheck.error}${taxNote}`, session }
  }

  const evaluated = team && session.direction === 'buy'
    ? evaluateStructuredOffer({ game, targetTeam: team, targetPlayer: player, offer: session.currentOffer, wantedPositions: session.wantedPositions })
    : null
  if (evaluated && !evaluated.valid) return { ok: false, error: evaluated.error ?? '互换或报价状态已变更', session }
  if (team && evaluated && session.direction === 'buy' && !session.id.startsWith('clause-')) {
    const squadErr = sellerSquadError(team, player, undefined, game, evaluated.acceptedSwaps)
    if (squadErr) return { ok: false, error: squadErr, session }
  }

  const seasonIndex = valuationSeasonOf(game)
  const value = basePlayerMarketValue(player, seasonIndex)
  const demands = negotiationDemands(game, player)
  const minFreeSigningFee = session.direction === 'pre-contract' ? requiredFreeSigningFee(player, undefined, seasonIndex) : 0
  const terms = negotiationTerms({
    demands,
    value,
    asking: session.direction === 'pre-contract' ? value : Math.max(1, session.reservationPrice || value),
    offer: session.direction === 'pre-contract' ? value : Math.max(1, evaluated?.effectiveValue ?? session.currentOffer.upfront),
    answers,
    clubTier: tier,
    clubId: 'player',
    minFreeSigningFee,
  })

  session.round += 1
  if (!terms.satisfied) {
    session.patience = Math.max(0, session.patience - 1)
    const feedback = negotiationFailure({
      demands,
      value,
      asking: session.reservationPrice || value,
      offer: session.currentOffer.upfront || value,
      answers,
      clubTier: tier,
      clubId: 'player',
    }, terms)
    if (session.patience <= 0) {
      session.stage = 'collapsed'
      session.aiFeedback = `${feedback}（已耗尽耐心，12 小时冷却）`
      const ledger = ensureTransferLedger(game)
      ;(ledger.negotiationCooldowns ??= {})[`player:${player.id}`] = now + NEGOTIATION_COOLDOWN_MS
    } else {
      session.aiFeedback = `${feedback}（要求周薪 ≥ ${terms.requiredWage.toLocaleString()}，签字费 ≥ ${terms.requiredSigningFee.toLocaleString()}）`
    }
    return { ok: false, error: session.aiFeedback, session }
  }

  const seasonIdx = game.world?.seasonIndex ?? game.season.index
  const round = game.season?.round ?? 1
  const goalTier = game.season?.tier ?? game.world?.clubs.find(club => club.id === 'player')?.tier ?? null
  const goalTeamCount = game.season?.table?.length || 20
  const goalRemaining = game.season?.fixtures?.filter(fixture => fixture.isPlayer && !fixture.played).length ?? 38
  const goalCompetition = 'league'
  const promiseOptions = {
    goal: answers.goal,
    tier: goalTier,
    teamCount: goalTeamCount,
    remainingMatches: goalRemaining,
    competitionId: goalCompetition,
  }
  const ledger = ensureTransferLedger(game)
  const years = Math.max(2, Math.min(5, Math.round(answers.years ?? 3)))
  const wage = Math.max(500, Math.round((answers.wage ?? wageForPlayer(player)) / 50) * 50)

  if (session.direction === 'pre-contract') {
    if (!team) return { ok: false, error: '找不到对方俱乐部', session }
    const countThisSeason = ledger.preContracts.filter(p => p.fromClubId !== 'player' && p.arrivesSeason === seasonIdx + 1).length
    if (countThisSeason >= MAX_BOSMAN_PRE_CONTRACTS_PER_SEASON) {
      return { ok: false, error: `每赛季最多签订 ${MAX_BOSMAN_PRE_CONTRACTS_PER_SEASON} 份免签预签协议`, session }
    }
    if (signingFee > 0) {
      spendTransferFunds(game, signingFee)
      recordSeasonTransferSpend(game, signingFee)
    }
    ledger.preContracts.push({
      id: `bosman-${seasonIdx}-${player.id}`,
      playerId: player.id,
      playerName: player.name,
      fromClubId: team.id,
      fromClubName: team.name,
      toClubId: 'player',
      toClubName: game.clubName,
      arrivesSeason: seasonIdx + 1,
      wage,
      years,
      signingFee,
      role: answers.role,
      ...(answers.releaseClause ? { releaseClause: answers.releaseClause } : {}),
      ...(answers.goal ? { goal: answers.goal } : {}),
    })
    session.stage = 'agreed'
    session.playerTerms = { role: answers.role, years, wage, signingFee, releaseClause: answers.releaseClause, ...(answers.goal ? { goal: answers.goal } : {}) }
    session.aiFeedback = `已与 ${player.name} 达成免签预签协议！他将在第 ${seasonIdx + 1} 赛季初以 0 转会费正式加盟。`
    return { ok: true, session }
  }

  // 立即成交
  if (ffpCtx) consumeFfpTransferExemption(game, ffpCtx)
  if (totalUpfrontNeeded > 0) spendTransferFunds(game, totalUpfrontNeeded)
  if (offerCash + signingFee > 0) recordSeasonTransferSpend(game, offerCash + signingFee)
  const signed = untrainedPlayer(player)
  if (team) breakYouthLoyalty(signed)
  delete signed.marketDay
  delete signed.marketAvailableDay
  delete signed.releasedToMarket
  signed.acquiredMeta = {
    acquiredFee: evaluated?.effectiveValue ?? offerCash,
    acquiredSeason: seasonIdx,
    acquiredRound: round,
  }
  signed.contract = {
    clubId: 'player',
    wage,
    expiresSeason: seasonIdx + years,
    ...(answers.releaseClause ? { releaseClause: answers.releaseClause } : {}),
    promise: createContractPromise(answers.role, seasonIdx, round, promiseOptions),
  }

  if (team && evaluated) {
    // 处理分期 / 浮动奖金 / 二次分成 / 互换球员
    const inst = session.currentOffer.installments
    if (inst && inst.total > 0) {
      const perSeason = Math.round(inst.total / 2)
      ledger.installmentsOut.push({
        id: `inst-${seasonIdx}-${player.id}`,
        toClubId: team.id,
        toClubName: team.name,
        playerId: player.id,
        playerName: player.name,
        perSeason,
        remainingSeasons: 2,
      })
    }
    if (session.currentOffer.addOns?.appearances?.amount) {
      ledger.addOnsPending.push({
        id: `addon-app-${seasonIdx}-${player.id}`,
        toClubId: team.id,
        playerId: player.id,
        type: 'appearances',
        targetSeason: seasonIdx + 1,
        targetAppearances: session.currentOffer.addOns.appearances.target || 20,
        amount: session.currentOffer.addOns.appearances.amount,
      })
    }
    if (session.currentOffer.addOns?.titleOrPromotion?.amount) {
      ledger.addOnsPending.push({
        id: `addon-title-${seasonIdx}-${player.id}`,
        toClubId: team.id,
        playerId: player.id,
        type: 'titleOrPromotion',
        targetSeason: seasonIdx + 1,
        amount: session.currentOffer.addOns.titleOrPromotion.amount,
      })
    }
    if (session.currentOffer.sellOnProfitPct && session.currentOffer.sellOnProfitPct > 0) {
      ledger.sellOnClauses.push({
        playerId: player.id,
        beneficiaryClubId: team.id,
        beneficiaryClubName: team.name,
        baseFee: evaluated.upfront + evaluated.installmentsTotal,
        profitPct: session.currentOffer.sellOnProfitPct,
      })
    }

    // 先在改动对方阵容前记录目标是否为主力，用于主力流失计数与防挖空保护。
    const sellerTermsBeforeSale = aiTermsForTarget(game, team, player, game.aiClubs?.[team.id], undefined, undefined, now)
    const wasKeyStarter = sellerTermsBeforeSale.status === 'key'

    // 卖方移除目标球员并接收互换球员与现金
    team.players = team.players.filter(item => item.id !== player.id)
    team.starPlayerIds = team.starPlayerIds.filter(id => id !== player.id)
    team.playerNames = team.playerNames.filter(name => name !== player.name)
    const worldClub = game.world?.clubs.find(c => c.id === team.id)
    if (worldClub) worldClub.starPlayerIds = worldClub.starPlayerIds.filter(id => id !== player.id)

    for (const swapP of evaluated.acceptedSwaps) {
      archiveDepartingLegend(game, swapP, 'departed', now)
      breakYouthLoyalty(swapP)
      game.roster = game.roster.filter(item => item.id !== swapP.id)
      endSatisfactionMembership(game, swapP.id)
      destroyPlayerCards(game, swapP)
      const cleanSwap = untrainedPlayer(swapP)
      cleanSwap.contract = {
        clubId: team.id,
        wage: swapP.contract?.wage ?? wageForPlayer(swapP),
        expiresSeason: seasonIdx + 3,
      }
      team.players.push(cleanSwap)
      registerAIStar(game.world, team.id, team, cleanSwap)
    }

    const seller = game.aiClubs?.[team.id]
    const sellerProceeds = applySolidarityTax(offerCash).net
    if (seller) {
      seller.economy.balance += sellerProceeds
      seller.signings = seller.signings.filter(item => item.id !== player.id)
      if (seller.fireSalePlayerIds) seller.fireSalePlayerIds = seller.fireSalePlayerIds.filter(id => id !== player.id)
      seller.replacementNeeds = [
        ...(seller.replacementNeeds ?? []),
        { position: primaryPosition(player), season: seasonIdx, untilRound: Math.min(38, round + 6) },
      ].slice(-8)
      if (evaluated.acceptedSwaps.length === 0) {
        grantAISaleReplacementCredit(seller, seasonIdx, 1)
      }
      if (wasKeyStarter) {
        const day = aiBuyDayOf(now, game.world?.clockShift ?? game.season?.clockShift ?? 0)
        recordAIStarterSale(seller, seasonIdx, day)
      }
    }
    input.onSellerProceeds?.(team.id, sellerProceeds, team)
    const rep = repairLineup(team.players, team.lineup)
    if (validateLineup(team.players, rep.lineup).valid) team.lineup = rep.lineup
    if (game.world?.transferTeams?.[team.id]) game.world.transferTeams[team.id] = team
  } else {
    input.freePoolRemover?.()
  }

  game.roster.push(signed)
  ensureClubShirtNumbers(game)
  if (game.satisfaction) ensureSatisfaction(game)
  const myRep = repairLineup(game.roster, game.lineup)
  if (game.roster.length >= MIN_SQUAD && validateLineup(game.roster, myRep.lineup).valid) {
    game.lineup = myRep.lineup
    if (game.autoSubs) game.autoSubs = sanitizeAutoSubPlan(game.roster, game.lineup, game.autoSubs)
  }
  recordTransfer(game, signed, game.clubName, evaluated?.effectiveValue ?? offerCash, team ? 'club' : 'free', team?.name, now)

  session.stage = 'agreed'
  session.playerTerms = { role: answers.role, years, wage, signingFee, releaseClause: answers.releaseClause, ...(answers.goal ? { goal: answers.goal } : {}) }
  const taxNote = buyerTax && buyerTax.totalTax > 0
    ? `（含买方转会税 ${buyerTax.totalTax.toLocaleString()}${buyerTax.seasonalSurtax > 0 ? `，其中超额附加税 ${buyerTax.seasonalSurtax.toLocaleString()}` : ''}）`
    : ''
  session.aiFeedback = `双方正式签字！${signed.name} 加盟本队（合同至第 ${seasonIdx + years} 赛季）${taxNote}。`
  return { ok: true, session }
}

/** 直接用现金触发 AI 球员解约金（或降级解约金），绕过俱乐部谈判直达阶段 2。 */
export function startReleaseClauseNegotiation(input: {
  game: GameState
  team: AITeam
  player: Player
  now?: number
}): { ok: boolean; error?: string; session?: TransferNegotiationSession; clause?: number } {
  const { game, team, player, now = Date.now() } = input
  if (game.activeMatch) return { ok: false, error: '比赛进行中不能触发解约金' }
  const ffpErr = ffpTransferRestrictionError(game, { incoming: player })
  if (ffpErr) return { ok: false, error: ffpErr }
  if (isRetiringThisSeason(game, player)) return { ok: false, error: retiringLockReason(player) }
  if (player.loan) return { ok: false, error: `${player.name} 当前为租借加盟球员，不可触发解约金` }
  const round = game.season?.round ?? 1
  const relClause = player.contract?.relegationReleaseClause && round <= 10 && isClubRelegatedInWorld(game, team.id)
    ? player.contract.relegationReleaseClause
    : undefined
  const clause = relClause ?? player.contract?.releaseClause
  if (!(clause && clause > 0)) {
    return { ok: false, error: `${player.name} 当前合同没有生效的解约金条款` }
  }
  const clauseTax = computeBuyerTransferTax({
    amount: clause,
    tier: game.season?.tier,
    spentBefore: seasonTransferSpendOf(game),
  })
  const budgetCheck = checkTransferBudget(game, clauseTax.totalCost)
  if (!budgetCheck.ok) return { ok: false, error: budgetCheck.error }
  const demands = negotiationDemands(game, player)
  const session: TransferNegotiationSession = {
    id: `clause-${game.seed}-${player.id}-${now}`,
    direction: 'buy',
    stage: 'player',
    clubId: team.id,
    clubName: team.name,
    playerId: player.id,
    playerName: player.name,
    baseValue: basePlayerMarketValue(player, valuationSeasonOf(game)),
    reservationPrice: clause,
    patience: 3,
    maxPatience: 3,
    round: 1,
    currentOffer: { upfront: clause },
    playerDemandPreview: {
      role: demands.role,
      minYears: 3,
      wage: demands.expectedWage,
      signingFee: demands.expectedSigningFee,
      needsReleaseClause: demands.asksReleaseClause,
    },
    aiFeedback: `已激活 ${clause.toLocaleString()} ${relClause ? '降级解约金' : '违约金'} 条款，直接进入球员个人条款谈判！`,
    expiresAt: now + 24 * 3600_000,
  }
  ;(game.negotiationSessions ??= []).unshift(session)
  game.negotiationSessions = game.negotiationSessions.slice(0, 20)
  return { ok: true, session, clause }
}

/** 合同年免签预签直通阶段 2（第 20–38 轮，年满 23 岁，单季上限 2 人）。 */
export function startBosmanNegotiation(input: {
  game: GameState
  team: AITeam
  player: Player
  now?: number
}): { ok: boolean; error?: string; session?: TransferNegotiationSession } {
  const { game, team, player, now = Date.now() } = input
  const round = game.season?.round ?? 1
  const seasonIdx = game.world?.seasonIndex ?? game.season.index
  if (isRetiringThisSeason(seasonIdx, player)) {
    return { ok: false, error: `${player.name} 已宣布将在本赛季末退役，不可免签预签` }
  }
  if (player.loan) {
    return { ok: false, error: `${player.name} 当前为租借加盟球员，不可免签预签` }
  }
  if (round < BOSMAN_OPEN_ROUND) {
    return { ok: false, error: `博斯曼免签预签将于第 ${BOSMAN_OPEN_ROUND} 轮（半程冬窗）起开放` }
  }
  if ((player.age ?? 24) < BOSMAN_MIN_AGE) {
    return { ok: false, error: `保护青训机制：仅年满 ${BOSMAN_MIN_AGE} 岁以上到期球员开放免签预签` }
  }
  if (!player.contract || player.contract.expiresSeason > seasonIdx) {
    return { ok: false, error: `${player.name} 合同尚未进入最后一年` }
  }
  const ledger = ensureTransferLedger(game)
  if (ledger.preContracts.some(item => item.playerId === player.id)) {
    return { ok: false, error: `${player.name} 已经签下预签协议` }
  }
  const countThisSeason = ledger.preContracts.filter(p => p.fromClubId !== 'player' && p.arrivesSeason === seasonIdx + 1).length
  if (countThisSeason >= MAX_BOSMAN_PRE_CONTRACTS_PER_SEASON) {
    return { ok: false, error: `每赛季最多签订 ${MAX_BOSMAN_PRE_CONTRACTS_PER_SEASON} 份免签预签协议` }
  }
  const demands = negotiationDemands(game, player)
  const freeSigningFloor = requiredFreeSigningFee(player, undefined, seasonIdx)
  const previewSigningFee = Math.max(demands.expectedSigningFee, freeSigningFloor)
  const session: TransferNegotiationSession = {
    id: `bosman-nego-${game.seed}-${player.id}-${now}`,
    direction: 'pre-contract',
    stage: 'player',
    clubId: team.id,
    clubName: team.name,
    playerId: player.id,
    playerName: player.name,
    baseValue: basePlayerMarketValue(player, seasonIdx),
    reservationPrice: 0,
    patience: 3,
    maxPatience: 3,
    round: 1,
    currentOffer: { upfront: 0 },
    playerDemandPreview: {
      role: demands.role,
      minYears: 3,
      wage: demands.expectedWage,
      signingFee: previewSigningFee,
      needsReleaseClause: demands.asksReleaseClause,
    },
    aiFeedback: freeSigningFloor > 0
      ? `${player.name} 合同将于本季末到期，0 转会费商谈下季免签（高基础 CA 球星需签字费 ≥ ${freeSigningFloor.toLocaleString()}）！`
      : `${player.name} 合同将于本季末到期，0 转会费直接商谈下季免签条款！`,
    expiresAt: now + 24 * 3600_000,
  }
  ;(game.negotiationSessions ??= []).unshift(session)
  game.negotiationSessions = game.negotiationSessions.slice(0, 20)
  return { ok: true, session }
}

/** 统计当前俱乐部在自由市场是否属于「常规球员可直接个人条款秒签」的类别（CA < 238 且非稀有高潜）。 */
export function requiresFreeAgentAuction(player: Pick<Player, 'baseAttrs' | 'attrs' | 'basePositions' | 'positions' | 'era' | 'starKey'>): boolean {
  const baseCa = caOf(player.baseAttrs ?? player.attrs, (player.basePositions ?? player.positions).GK > 0)
  if (baseCa >= 238) return true
  if (player.era && player.era !== 'random' && baseCa >= 228) return true
  return false
}

export { isRealStar, isRealStarValuation }
