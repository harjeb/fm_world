import { analyzeAIDepth } from './ai-depth.ts'
import { recordBosmanPoaching } from './rivalry.ts'
import { aiRecruitmentContext } from './ai-recruitment.ts'
import { availableClubOperatingFunds, spendTransferFunds, transferBudgetAvailable } from './board-budget.ts'
import { checkTransferBudget, checkWageCapForSigning } from './board.ts'
import { caOf } from './ca.ts'
import { destroyPlayerCards, untrainedPlayer } from './cards.ts'
import { isTsubasaPlayer } from './data/tsubasa-specials.ts'
import { isRetiringThisSeason, retiringLockReason } from './retirement.ts'
import { economyOf } from './economy.ts'
import { isTycoonActive } from './ai-tycoon.ts'
import {
  FFP_START_SEASON,
  aiFfpBudgetCap,
  consumeFfpTransferExemption,
  creditFfpRecycledCap,
  evaluateClubFfp,
  ffpTransferRestrictionError,
  isFfpActive,
} from './ffp.ts'
import { basePlayerMarketValue } from './pricing.ts'
import { lineupLockState } from './lineup-lock.ts'
import { sanitizeAutoSubPlan } from './match/management.ts'
import { derivedRng, splitSeed } from './rng.ts'
import { ensureClubShirtNumbers } from './shirt-numbers.ts'
import { archiveDepartingLegend } from './hall-of-fame.ts'
import { MIN_SQUAD, refreshAILineup, repairLineup, validateLineup } from './squad.ts'
import { primaryPosition, registerAIStar } from './ai-club.ts'
import { createContractPromise, negotiationDemands } from './negotiation.ts'
import { endSatisfactionMembership, ensureSatisfaction, resetSatisfactionAfterLoanReturn } from './satisfaction-game.ts'
import {
  BOSMAN_MIN_AGE,
  BOSMAN_OPEN_ROUND,
  MAX_BOSMAN_PRE_CONTRACTS_PER_SEASON,
  aiTermsForTarget,
  ensureTransferLedger,
} from './transfer-negotiation.ts'
import {
  YOUNG_STARTER_LOW_SHARE,
  aiUntouchableIds,
  computeBuyerTransferTax,
  noteAIBuy,
  recordSeasonTransferSpend,
  seasonTransferSpendOf,
  transferWindowOpen,
  type ReleaseAssessment,
} from './transfer-rules.ts'
import { recordTransfer } from './transfer-news.ts'
import { RENEWAL_WAGE_CAP, isPlayerAutoRenew, previewContractRenewal, wageForPlayer } from './wages.ts'
import { youthTransferBlocked } from './youth.ts'
import type {
  AIClubState,
  AITeam,
  GameState,
  LoanAgreement,
  Player,
  TierId,
  WorldState,
} from './types.ts'

export const MAX_LOAN_IN = 2
export const MAX_LOAN_OUT = 3
/** 每赛季开放租入 / 外租的截止轮次（覆盖夏窗与冬窗 R19–20 召回后的补租期，第 23 轮起关窗防赛季末临时租人）。 */
export const LOAN_DEADLINE_ROUND = 22

/** 校验当前是否处于允许租借的窗口期。 */
export function loanWindowError(game: Pick<GameState, 'season'>): string | null {
  if (!transferWindowOpen(game)) return '转会窗口已关闭'
  if (game.season?.finished) return '赛季已结束，请在下一赛季再操作租借'
  const round = game.season?.round ?? 1
  if (round > LOAN_DEADLINE_ROUND) {
    return `本季租借窗口已于第 ${LOAN_DEADLINE_ROUND} 轮关闭（第 1–${LOAN_DEADLINE_ROUND} 轮开放）`
  }
  return null
}

/** 统一判定一名 AI 球员是否满足租入条件（后端成交与前端雷达共用同一套口径）。 */
export function loanInRejectionReason(input: {
  player: Pick<Player, 'name' | 'age' | 'loan'>
  teamName?: string
  terms: Pick<ReleaseAssessment, 'status' | 'requiredPremium' | 'minutesShare' | 'depthShortage' | 'fireSale' | 'retiring' | 'reasons'>
  mandatoryBuy?: boolean
}): string | null {
  const { player, teamName = '对方俱乐部', terms, mandatoryBuy = false } = input
  if (player.loan) return `${player.name} 当前为租借加盟球员，不能再次转租`
  const age = player.age ?? 24
  if (terms.retiring) return terms.reasons[0] ?? `${player.name} 将在本赛季末退役，不可租借`
  if (terms.requiredPremium === null) {
    return `${player.name} 是 ${teamName} 的非卖品核心，对方拒绝外租`
  }
  if (terms.status === 'key') {
    return `${player.name} 目前是 ${teamName} 的主力球员，对方不愿外租`
  }
  if (terms.status === 'rotation') {
    if (age > 23 && !mandatoryBuy) {
      return `${player.name} 是 ${teamName} 的成熟轮换，不附带强制买断对方不愿外租`
    }
    if (terms.minutesShare >= YOUNG_STARTER_LOW_SHARE && !mandatoryBuy && !terms.fireSale) {
      return `${player.name} 近期在 ${teamName} 出场稳定，对方不愿外租`
    }
  }
  if (terms.depthShortage && !terms.fireSale) {
    return `${teamName} 在该位置阵容深度不足，暂不外租`
  }
  return null
}

/** 为全服 AI 球队所有缺合同的球员按确定性分布补齐真实合同年限与分层解约金。 */
export function ensureAIClubContracts(
  teams: Readonly<Record<string, AITeam>> | Iterable<AITeam>,
  clubs: ReadonlyMap<string, TierId> | ReadonlyArray<{ id: string; tier: TierId }>,
  seasonIndex: number,
  seed: number,
): boolean {
  const tierMap = clubs instanceof Map ? clubs : new Map((clubs as ReadonlyArray<{ id: string; tier: TierId }>).map(c => [c.id, c.tier] as const))
  let changed = false
  const list = Array.isArray(teams) || Symbol.iterator in Object(teams)
    ? [...(teams as Iterable<AITeam>)]
    : Object.values(teams as Record<string, AITeam>)

  for (const team of list) {
    const tier = tierMap.get(team.id) ?? team.tier ?? 'division2'
    const untouchables = aiUntouchableIds(team, undefined, seasonIndex)
    for (let idx = 0; idx < team.players.length; idx++) {
      const p = team.players[idx]
      if (!p) continue
      const needsInit = !p.contract || p.contract.clubId !== team.id || !Number.isSafeInteger(p.contract.expiresSeason)
      if (!needsInit) continue
      const rng = derivedRng(splitSeed(seed, 'ai-contract-init'), team.id, p.id)
      const age = p.age ?? 24
      // 老将偏短 1–2 年，年轻/核心偏长 2–4 年，使每季稳定有合理比例进入合同年
      const years = age >= 30
        ? (rng.chance(0.55) ? 1 : 2)
        : age <= 24
          ? (rng.chance(0.6) ? 4 : 3)
          : (1 + rng.int(4))
      const val = basePlayerMarketValue(p, seasonIndex)
      const isCore = untouchables.has(p.id) || (p.starKey && tier === 'champions')
      let releaseClause: number | undefined
      if (tier === 'champions') {
        if (!isCore && rng.chance(0.18)) releaseClause = Math.round((val * (1.75 + rng.float() * 0.25)) / 1000) * 1000
      } else {
        if (!isCore && rng.chance(0.36)) releaseClause = Math.round((val * (1.30 + rng.float() * 0.30)) / 1000) * 1000
      }
      let relegationReleaseClause: number | undefined
      if ((tier === 'champions' || tier === 'division1') && rng.chance(0.45)) {
        relegationReleaseClause = Math.round((val * (1.05 + rng.float() * 0.10)) / 1000) * 1000
      }
      p.contract = {
        clubId: team.id,
        wage: p.contract?.wage ?? wageForPlayer(p),
        expiresSeason: seasonIndex + years,
        ...(releaseClause ? { releaseClause } : {}),
        ...(relegationReleaseClause ? { relegationReleaseClause } : {}),
      }
      changed = true
    }
  }
  return changed
}

/**
 * 第 12–18 轮 AI 提前续约护核：
 * 优先续约年轻核心与当打主力，采用与真人同一套 CA 成长溢价定价（previewContractRenewal），
 * 并在 S5+ 冠联/甲级 FFP 预算内约束涨薪空间，让高龄老将或高薪替补自然到期流入 R20+ 免签池。
 */
export function aiRenewContractsRound(
  clubs: ReadonlyArray<{ id: string; tier: TierId; team: AITeam; state: AIClubState }>,
  seasonIndex: number,
  round: number,
): number {
  if (round < 12 || round > 18) return 0
  let renewed = 0
  const simSeason = { index: seasonIndex } as GameState['season']
  for (const club of clubs) {
    const tycoonActive = isTycoonActive(club.state, seasonIndex)
    const ffpTier = club.state.ffp?.history.at(-1)?.tierLevel ?? 0
    if (!tycoonActive && ffpTier >= 2 && club.state.economy.balance < 5_000_000) continue
    if (tycoonActive && club.state.economy.balance < 2_000_000) continue
    const starters = new Set(club.team.lineup.starters.map(s => s.playerId))
    const ffpEnforced = isFfpActive(seasonIndex, club.tier)
    const budgetCap = aiFfpBudgetCap(club.tier, club.state.economy.balance, club.state.ffp, { tycoonActive })
    const evalCur = ffpEnforced
      ? evaluateClubFfp({
          players: club.team.players,
          tier: club.tier,
          seasonIndex,
          round,
          clubId: club.id,
          isAI: true,
          ffp: club.state.ffp,
          lineup: club.team.lineup,
        })
      : null
    let currentCapHit = evalCur?.totalCapHit ?? 0
    const registeredIds = evalCur ? new Set(evalCur.registeredIds) : null
    const loyaltyById = evalCur ? new Map(evalCur.players.map(item => [item.playerId, item.homegrownLoyaltyDiscount])) : null

    const exp = club.team.players
      .filter(p => !p.loan && p.contract && p.contract.expiresSeason <= seasonIndex && !isRetiringThisSeason(seasonIndex, p))
      .sort((a, b) => Number(starters.has(b.id)) - Number(starters.has(a.id)) || (a.age ?? 24) - (b.age ?? 24) || caOf(b.baseAttrs ?? b.attrs, b.positions.GK > 0) - caOf(a.baseAttrs ?? a.attrs, a.positions.GK > 0))
    for (const p of exp.slice(0, 3)) {
      const age = p.age ?? 24
      const isStarter = starters.has(p.id)
      // 30 岁以上老将或替补在 FFP 紧缩下更倾向自然到期流入自由/免签池；但现金充足冲 2–3 档豪门保留替补深度
      if (age >= 30 && !isStarter && club.state.economy.balance < 100_000_000) continue
      if (ffpTier >= 3 && !isStarter && club.state.economy.balance < 80_000_000) continue
      const preview = previewContractRenewal({ season: simSeason }, p)
      if (!preview.canRenew) continue
      const oldWage = p.contract!.wage
      const growthWage = Math.min(RENEWAL_WAGE_CAP, Math.max(oldWage, preview.demandedWage))
      const mildWage = Math.min(RENEWAL_WAGE_CAP, Math.max(oldWage, Math.round((oldWage * 1.12) / 50) * 50))
      const discounted = Boolean(loyaltyById?.get(p.id))
      const inReg = !registeredIds || registeredIds.has(p.id)
      const capDeltaFor = (candidateWage: number) => {
        if (!inReg) return 0
        const raw = Math.max(0, candidateWage - oldWage)
        return discounted ? Math.round(raw * 0.5) : raw
      }
      let nextWage = growthWage
      if (ffpEnforced && currentCapHit + capDeltaFor(nextWage) > budgetCap) {
        if (!isStarter) continue
        const room = Math.max(0, budgetCap - currentCapHit)
        const maxAllowed = oldWage + (discounted ? room * 2 : room)
        nextWage = Math.min(growthWage, Math.max(Math.min(mildWage, maxAllowed), oldWage))
        nextWage = Math.round(nextWage / 50) * 50
      }
      currentCapHit += capDeltaFor(nextWage)
      p.contract!.expiresSeason = preview.nextExpiresSeason
      p.contract!.wage = nextWage
      p.contract!.renewals = (p.contract!.renewals ?? 0) + 1
      renewed++
    }
  }
  return renewed
}

/** R20+ 双向博斯曼：AI 对玩家未及时续约的本季到期核心发起预签挖角（已签则入账待换季带走）。 */
export function runAIBosmanTargetsOnPlayer(
  game: GameState,
  clubs: ReadonlyArray<{ id: string; name: string; tier: TierId; team: AITeam; state: AIClubState }>,
  seasonIndex: number,
  round: number,
  now = Date.now(),
): number {
  if (round < BOSMAN_OPEN_ROUND) return 0
  const ledger = ensureTransferLedger(game)
  const existingPre = new Set(ledger.preContracts.map(p => p.playerId))
  const notForSale = new Set(game.notForSalePlayerIds ?? [])
  const expiring = game.roster.filter(p =>
    p.contract
    && p.contract.expiresSeason <= seasonIndex
    && (p.age ?? 24) >= BOSMAN_MIN_AGE
    && !existingPre.has(p.id)
    && !notForSale.has(p.id)
    && !isPlayerAutoRenew(p)
    && !isTsubasaPlayer(p)
    && !isRetiringThisSeason(seasonIndex, p)
    && !youthTransferBlocked(p)
    && !p.loan,
  )
  if (!expiring.length) return 0
  let signed = 0
  const target = expiring.sort((a, b) => caOf(b.baseAttrs ?? b.attrs, b.positions.GK > 0) - caOf(a.baseAttrs ?? a.attrs, a.positions.GK > 0))[0]
  if (!target) return 0
  const needsClub = clubs.find(c => {
    const context = aiRecruitmentContext({ ...c, season: seasonIndex, settledRound: round, now })
    return context.maxBuysLeft > 0 && context.depth.improves(target)
  })
  if (!needsClub) return 0
  ledger.preContracts.push({
    id: `ai-bosman-${seasonIndex}-${needsClub.id}-${target.id}`,
    playerId: target.id,
    playerName: target.name,
    fromClubId: 'player',
    fromClubName: game.clubName,
    toClubId: needsClub.id,
    toClubName: needsClub.name,
    arrivesSeason: seasonIndex + 1,
    wage: target.contract?.wage ?? wageForPlayer(target),
    years: 3,
    signingFee: 0,
    role: 'first-team',
  })
  signed++
  return signed
}

/** 租入 AI 球队的冷板凳或 ≤23 岁年轻轮换球员（单赛季上限 2 人）。 */
export function loanInFromAIClub(input: {
  game: GameState
  team: AITeam
  player: Player
  wageShare: 0.5 | 0.75 | 1.0
  promisedRole: 'star' | 'first-team' | 'rotation'
  futureFee?: number
  mandatoryBuy?: boolean
  now?: number
}): { ok: boolean; error?: string; agreement?: LoanAgreement } {
  const { game, team, player, wageShare, promisedRole, futureFee, mandatoryBuy, now = Date.now() } = input
  const fail = (error: string) => ({ ok: false, error })
  if (game.activeMatch) return fail('比赛进行中不能租借')
  const windowErr = loanWindowError(game)
  if (windowErr) return fail(windowErr)
  const ffpErr = ffpTransferRestrictionError(game, { incoming: player, wageShare })
  if (ffpErr) return fail(ffpErr)
  if (isTsubasaPlayer(player)) return fail('足球小将联动球员不允许外租')
  if (player.loan) return fail(`${player.name} 当前为租借加盟球员，不能再次转租`)
  if (isRetiringThisSeason(game, player)) return fail(retiringLockReason(player))

  const ledger = ensureTransferLedger(game)
  const seasonIdx = game.world?.seasonIndex ?? game.season.index
  const activeLoansIn = ledger.activeLoans.filter(l => l.toClubId === 'player' && l.seasonIndex === seasonIdx)
  if (activeLoansIn.length >= MAX_LOAN_IN) {
    return fail(`每队同时最多租入 ${MAX_LOAN_IN} 名球员`)
  }
  if (game.roster.some(p => p.id === player.id)) return fail('该球员已在你的阵容中')

  const baseVal = basePlayerMarketValue(player, seasonIdx)
  const depth = analyzeAIDepth(team)
  const terms = aiTermsForTarget(game, team, player, game.aiClubs?.[team.id], depth)
  const age = player.age ?? 24
  const rejectReason = loanInRejectionReason({ player, teamName: team.name, terms, mandatoryBuy })
  if (rejectReason) return fail(rejectReason)

  const loanFee = terms.status === 'fringe' && age <= 23 && promisedRole !== 'rotation'
    ? 0
    : Math.round((baseVal * (mandatoryBuy ? 0.02 : 0.06)) / 1000) * 1000
  const budgetCheck = checkTransferBudget(game, loanFee)
  if (!budgetCheck.ok) return fail(budgetCheck.error)

  const baseWage = player.contract?.wage ?? wageForPlayer(player)
  const effectiveWage = Math.max(500, Math.round((baseWage * wageShare) / 50) * 50)
  const wagePreviewPlayer: Player = { ...player, contract: { clubId: 'player', wage: effectiveWage, expiresSeason: seasonIdx + 1 } }
  const wageCheck = checkWageCapForSigning(game, wagePreviewPlayer)
  if (!wageCheck.ok) return fail(wageCheck.error)

  const rest = team.players.filter(p => p.id !== player.id)
  if (rest.length < MIN_SQUAD) return fail(`${team.name} 一线队人手不足，暂不外租`)
  if (player.positions.GK > 0 && rest.filter(p => p.positions.GK > 0).length < 2) {
    return fail(`${team.name} 门将人手不足，暂不外租`)
  }
  const rep = repairLineup(rest, team.lineup)
  if (!validateLineup(rest, rep.lineup).valid) return fail(`${team.name} 放租后无法凑齐合法首发`)

  consumeFfpTransferExemption(game, { incoming: player, wageShare })
  if (loanFee > 0) spendTransferFunds(game, loanFee)
  team.players = rest
  team.lineup = rep.lineup
  const seller = game.aiClubs?.[team.id]
  if (seller && loanFee > 0) seller.economy.balance += loanFee

  const agreement: LoanAgreement = {
    id: `loan-in-${seasonIdx}-${team.id}-${player.id}-${now}`,
    playerId: player.id,
    playerName: player.name,
    fromClubId: team.id,
    fromClubName: team.name,
    toClubId: 'player',
    toClubName: game.clubName,
    seasonIndex: seasonIdx,
    wageShare,
    loanFee,
    promisedRole,
    ...(futureFee && futureFee > 0 ? { futureFee: Math.round(futureFee) } : {}),
    ...(mandatoryBuy ? { mandatoryBuy: true } : {}),
    recallAllowed: false,
    startedRound: game.season.round,
  }
  ledger.activeLoans.push(agreement)

  const clean = untrainedPlayer(player)
  clean.loan = {
    agreementId: agreement.id,
    fromClubId: team.id,
    fromClubName: team.name,
    toClubId: 'player',
    toClubName: game.clubName,
    seasonIndex: seasonIdx,
    wageShare,
    loanFee,
    promisedRole,
    ...(agreement.futureFee ? { futureFee: agreement.futureFee } : {}),
    ...(agreement.mandatoryBuy ? { mandatoryBuy: true } : {}),
    recallAllowed: false,
  }
  clean.contract = {
    clubId: 'player',
    wage: effectiveWage,
    expiresSeason: seasonIdx + 1,
    promise: createContractPromise(promisedRole, seasonIdx, game.season.round),
  }
  game.roster.push(clean)
  ensureClubShirtNumbers(game)
  if (game.satisfaction) ensureSatisfaction(game)
  return { ok: true, agreement }
}

/** 租出本队年轻球员或高薪冗余（单季上限 3 人：归队不丢青训忠臣、不占 FFP 帽且保留外租烙印 XP）。 */
export function offerLoanOutToAI(input: {
  game: GameState
  playerId: string
  clubs: ReadonlyArray<{ id: string; name: string; tier: TierId; team: AITeam; state: AIClubState }>
  now?: number
  recallAllowed?: boolean
  locked?: boolean
}): { ok: boolean; error?: string; agreement?: LoanAgreement } {
  const { game, playerId, clubs, now = Date.now(), recallAllowed = false, locked = false } = input
  const fail = (error: string) => ({ ok: false, error })
  if (game.activeMatch) return fail('比赛进行中不能外租')
  if (locked || (game.shared && lineupLockState(game, now).locked)) {
    return fail('阵容已锁定，开赛前 30 分钟内不能外租')
  }
  const windowErr = loanWindowError(game)
  if (windowErr) return fail(windowErr)
  const player = game.roster.find(p => p.id === playerId)
  if (!player) return fail('球员不在阵容中')
  if (isTsubasaPlayer(player)) return fail('足球小将联动球员不允许外租')
  if (player.loan) return fail(`${player.name} 当前为租借加盟球员，不能再次转租`)
  if (isRetiringThisSeason(game, player)) return fail(retiringLockReason(player))
  if (youthTransferBlocked(player, now)) return fail('在营青年或提拔未满一周的青训球员不能外租')
  if (player.loan) return fail('该球员本身为租入球员，不能转租')
  if (game.training[player.id] && !game.training[player.id].completed) return fail(`${player.name} 正在培养中`)

  const ledger = ensureTransferLedger(game)
  const seasonIdx = game.world?.seasonIndex ?? game.season.index
  const activeOut = ledger.activeLoans.filter(l => l.fromClubId === 'player' && l.seasonIndex === seasonIdx)
  if (activeOut.length >= MAX_LOAN_OUT) {
    return fail(`每队同时最多外租 ${MAX_LOAN_OUT} 名球员`)
  }
  const rest = game.roster.filter(p => p.id !== playerId)
  if (rest.length < MIN_SQUAD) return fail(`阵容至少保留 ${MIN_SQUAD} 人`)
  const rep = repairLineup(rest, game.lineup)
  if (!validateLineup(rest, rep.lineup).valid) return fail('外租后无法组成合法阵容')

  // 优先匹配缺位置、能负担分摊周薪且未陷入 FFP 3+ 档危机的 AI 俱乐部
  const pos = primaryPosition(player)
  const age = player.age ?? 24
  const fullWage = player.contract?.wage ?? wageForPlayer(player)
  const playerBaseCa = caOf(player.baseAttrs ?? player.attrs, player.positions.GK > 0)
  const shareForTier = (tier: TierId): 0.5 | 0.75 | 1.0 => (tier === 'champions' ? 1.0 : tier === 'division1' ? 0.75 : 0.5)
  const candidates = clubs
    .filter(c => {
      if (c.team.players.length >= 28 || c.team.players.some(p => p.id === playerId)) return false
      if (isFfpActive(seasonIdx, c.tier) && (c.state.ffp?.history.at(-1)?.tierLevel ?? 0) >= 3) return false
      const share = shareForTier(c.tier)
      const clubWage = Math.round(fullWage * share)
      if ((c.state.economy?.balance ?? 0) < clubWage * 10) return false
      return true
    })
    .map(c => {
      const depth = analyzeAIDepth(c.team)
      const improves = depth.improves(player)
      const posCount = c.team.players.filter(p => primaryPosition(p) === pos).length
      const cas = c.team.players
        .map(p => caOf(p.baseAttrs ?? p.attrs, p.positions.GK > 0))
        .sort((x, y) => x - y)
      const medianCa = cas.length ? cas[Math.floor(cas.length / 2)] : 0
      return { club: c, improves, posCount, medianCa }
    })
    .filter(item => age <= 23 || item.improves || item.posCount < 3 || playerBaseCa >= item.medianCa)
    .sort((a, b) => {
      if (a.improves !== b.improves) return a.improves ? -1 : 1
      if (a.posCount !== b.posCount) return a.posCount - b.posCount
      const tierScore = (t: TierId) => (t === 'division2' ? 0 : t === 'division1' ? 1 : 2)
      return tierScore(a.club.tier) - tierScore(b.club.tier)
    })
  const borrower = candidates[0]?.club
  if (!borrower) return fail('全服暂未找到有薪资预算且有位置需求接盘外租的 AI 俱乐部')

  const wageShare: 0.5 | 0.75 | 1.0 = shareForTier(borrower.tier)
  const baseVal = basePlayerMarketValue(player, seasonIdx)
  const loanFee = recallAllowed
    ? 0
    : borrower.state.economy.balance > baseVal * 0.15 ? Math.round((baseVal * 0.04) / 1000) * 1000 : 0
  const canRecall = recallAllowed || loanFee === 0
  if (loanFee > 0) {
    borrower.state.economy.balance -= loanFee
    economyOf(game).balance += loanFee
  }

  const agreement: LoanAgreement = {
    id: `loan-out-${seasonIdx}-${borrower.id}-${player.id}-${now}`,
    playerId: player.id,
    playerName: player.name,
    fromClubId: 'player',
    fromClubName: game.clubName,
    toClubId: borrower.id,
    toClubName: borrower.name,
    seasonIndex: seasonIdx,
    wageShare,
    loanFee,
    promisedRole: 'first-team',
    recallAllowed: canRecall,
    startedRound: game.season.round,
  }
  ledger.activeLoans.push(agreement)

  // 外租保留球员本人的风格烙印 XP、卡片库存（锁留在库存直至回归）与 continuousClubLoyalty！
  game.roster = rest
  game.lineup = rep.lineup
  if (game.autoSubs) game.autoSubs = sanitizeAutoSubPlan(game.roster, game.lineup, game.autoSubs)
  const loanedCopy = untrainedPlayer(player)
  loanedCopy.loan = {
    agreementId: agreement.id,
    fromClubId: 'player',
    fromClubName: game.clubName,
    toClubId: borrower.id,
    toClubName: borrower.name,
    seasonIndex: seasonIdx,
    wageShare,
    loanFee,
    promisedRole: 'first-team',
    recallAllowed: canRecall,
  }
  loanedCopy.contract = {
    ...(player.contract?.releaseClause ? { releaseClause: player.contract.releaseClause } : {}),
    ...(player.contract?.relegationReleaseClause ? { relegationReleaseClause: player.contract.relegationReleaseClause } : {}),
    ...(player.contract?.renewals ? { renewals: player.contract.renewals } : {}),
    ...(player.contract?.promise ? { promise: structuredClone(player.contract.promise) } : {}),
    clubId: borrower.id,
    wage: Math.round(fullWage * wageShare),
    expiresSeason: player.contract?.expiresSeason ?? seasonIdx + 2,
  }
  borrower.team.players.push(loanedCopy)
  refreshAILineup(borrower.team)
  return { ok: true, agreement }
}

/** 行使先租后买条款：直接按锁定买断费转为正式永久转会并保留全部已培养卡与风格烙印！ */
export function exerciseLoanBuyOption(
  game: GameState,
  agreementId: string,
  aiClubs?: Record<string, AIClubState>,
): { ok: boolean; error?: string } {
  const ledger = ensureTransferLedger(game)
  const idx = ledger.activeLoans.findIndex(l => l.id === agreementId && l.toClubId === 'player')
  if (idx < 0) return { ok: false, error: '找不到该租入协议' }
  const agreement = ledger.activeLoans[idx]
  if (!(agreement.futureFee && agreement.futureFee > 0)) return { ok: false, error: '该租借协议未约定买断条款' }
  const player = game.roster.find(p => p.id === agreement.playerId)
  if (!player) return { ok: false, error: '租入球员不在队中' }
  const ffpErr = ffpTransferRestrictionError(game, { incoming: player, outgoingPlayerIds: [player.id] })
  if (ffpErr) return { ok: false, error: ffpErr }
  const buyerTax = computeBuyerTransferTax({
    amount: agreement.futureFee,
    tier: game.season?.tier,
    spentBefore: seasonTransferSpendOf(game),
  })
  const budget = checkTransferBudget(game, buyerTax.totalCost)
  if (!budget.ok) return budget
  const wageCheck = checkWageCapForSigning(game, player)
  if (!wageCheck.ok) return wageCheck

  consumeFfpTransferExemption(game, { incoming: player, outgoingPlayerIds: [player.id] })
  spendTransferFunds(game, buyerTax.totalCost)
  recordSeasonTransferSpend(game, agreement.futureFee)
  const seller = (aiClubs ?? game.aiClubs)?.[agreement.fromClubId]
  if (seller) seller.economy.balance += agreement.futureFee

  const seasonIdx = game.world?.seasonIndex ?? game.season.index
  delete player.loan
  player.contract = {
    clubId: 'player',
    wage: wageForPlayer(player),
    expiresSeason: seasonIdx + 3,
    promise: createContractPromise(agreement.promisedRole, seasonIdx, game.season.round),
  }
  player.acquiredMeta = { acquiredFee: agreement.futureFee, acquiredSeason: seasonIdx, acquiredRound: game.season.round }
  ledger.activeLoans.splice(idx, 1)
  recordTransfer(game, player, game.clubName, agreement.futureFee, 'club', agreement.fromClubName)
  return { ok: true }
}

/** 冬窗（第 19–20 轮）召回无租借费的外租球员。 */
export function recallLoanOutPlayer(
  game: GameState,
  agreementId: string,
  aiTeams: AITeam[],
): { ok: boolean; error?: string } {
  const round = game.season?.round ?? 1
  if (round < 19 || round > 20) {
    return { ok: false, error: '冬窗召回仅在第 19–20 轮开放' }
  }
  const ledger = ensureTransferLedger(game)
  const idx = ledger.activeLoans.findIndex(l => l.id === agreementId && l.fromClubId === 'player')
  if (idx < 0) return { ok: false, error: '找不到该外租协议' }
  const agreement = ledger.activeLoans[idx]
  if (!agreement.recallAllowed) return { ok: false, error: '含租借费的外租协议不可提前召回' }
  const borrower = aiTeams.find(t => t.id === agreement.toClubId)
  const loaned = borrower?.players.find(p => p.id === agreement.playerId)
  if (!borrower || !loaned) return { ok: false, error: '借入球队中已找不到该球员' }

  borrower.players = borrower.players.filter(p => p.id !== loaned.id)
  const rep = repairLineup(borrower.players, borrower.lineup)
  if (validateLineup(borrower.players, rep.lineup).valid) borrower.lineup = rep.lineup
  const restored = untrainedPlayer(loaned)
  delete restored.loan
  restored.contract = {
    ...(loaned.contract?.releaseClause ? { releaseClause: loaned.contract.releaseClause } : {}),
    ...(loaned.contract?.relegationReleaseClause ? { relegationReleaseClause: loaned.contract.relegationReleaseClause } : {}),
    ...(loaned.contract?.renewals ? { renewals: loaned.contract.renewals } : {}),
    ...(loaned.contract?.promise ? { promise: structuredClone(loaned.contract.promise) } : {}),
    clubId: 'player',
    wage: wageForPlayer(restored),
    expiresSeason: Math.max((game.world?.seasonIndex ?? game.season.index) + 1, loaned.contract?.expiresSeason ?? 2),
  }
  game.roster.push(restored)
  ensureClubShirtNumbers(game)
  resetSatisfactionAfterLoanReturn(game, restored.id)
  ledger.activeLoans.splice(idx, 1)
  return { ok: true }
}

/**
 * 换季结算全服转会账本（必须在 retireAndRegen / expireContracts 后或无缝衔接执行）：
 * 1. 结清并归还本季到期的租借球员（保留风格烙印 XP 与忠臣资格，若含强制买断则自动扣款并转正）；
 * 2. 兑现博斯曼免签预签加盟（0 转会费、标记 acquiredMeta.bosman = true 锁 38 轮防倒卖）；
 * 3. 结算跨季分期收支，不足部分记入 transferDebtArrears 并锁死扩张买人。
 */
export function settleSeasonTransferLedger(input: {
  game: GameState
  nextSeasonIndex: number
  aiTeams: AITeam[]
  aiClubs?: Record<string, AIClubState>
  world?: Pick<WorldState, 'clubs' | 'starAges'>
  nextTier?: TierId | null
  nextTeamCount?: number
  /** 联机多账号换季第一轮结算时，若外租球员暂未归位（例如历史二次转租尚未结算），先保留协议供第二轮补结算。 */
  deferMissingLoanOut?: boolean
}): void {
  const { game, nextSeasonIndex, aiTeams, aiClubs, deferMissingLoanOut = false } = input
  const ledger = ensureTransferLedger(game)
  const economy = economyOf(game)
  const teamById = new Map(aiTeams.map(t => [t.id, t]))

  // 1. 租借结算：强制买断转正，其余自动归队（保留风格烙印，不破坏忠臣青训）
  const keptLoans: LoanAgreement[] = []
  for (const agreement of ledger.activeLoans) {
    if (agreement.seasonIndex >= nextSeasonIndex) {
      keptLoans.push(agreement)
      continue
    }
    if (agreement.toClubId === 'player') {
      const p = game.roster.find(x => x.id === agreement.playerId)
      if (!p) continue
      if (agreement.mandatoryBuy && agreement.futureFee && agreement.futureFee > 0) {
        const avail = availableClubOperatingFunds(game)
        if (avail >= agreement.futureFee) {
          spendTransferFunds(game, agreement.futureFee)
        } else {
          if (avail > 0) spendTransferFunds(game, avail)
          economy.transferDebtArrears = (economy.transferDebtArrears ?? 0) + (agreement.futureFee - avail)
        }
        delete p.loan
        p.contract = {
          clubId: 'player',
          wage: wageForPlayer(p),
          expiresSeason: nextSeasonIndex + 3,
          promise: p.contract?.promise ?? createContractPromise(agreement.promisedRole, nextSeasonIndex, 1),
        }
        p.acquiredMeta = { acquiredFee: agreement.futureFee, acquiredSeason: nextSeasonIndex, acquiredRound: 1 }
        const seller = aiClubs?.[agreement.fromClubId]
        if (seller) seller.economy.balance += agreement.futureFee
      } else {
        // 归还原 AI 球队：销毁租期内玩家练出来的临时卡，风格烙印 XP 随人带走
        archiveDepartingLegend(game, p, 'departed')
        game.roster = game.roster.filter(x => x.id !== p.id)
        endSatisfactionMembership(game, p.id)
        const returned = untrainedPlayer(p)
        destroyPlayerCards(game, p)
        delete returned.loan
        const parent = teamById.get(agreement.fromClubId)
        if (parent && !parent.players.some(x => x.id === returned.id)) {
          returned.contract = { clubId: parent.id, wage: wageForPlayer(returned), expiresSeason: nextSeasonIndex + 2 }
          parent.players.push(returned)
          refreshAILineup(parent)
        }
      }
    } else if (agreement.fromClubId === 'player') {
      const borrower = teamById.get(agreement.toClubId)
      const loaned = borrower?.players.find(x => x.id === agreement.playerId)
      if (borrower && loaned) {
        borrower.players = borrower.players.filter(x => x.id !== loaned.id)
        const rep = repairLineup(borrower.players, borrower.lineup)
        if (validateLineup(borrower.players, rep.lineup).valid) borrower.lineup = rep.lineup
        const restored = untrainedPlayer(loaned)
        delete restored.loan
        // 保留借出前原有的 originClubId & continuousClubLoyalty，同时保留在对方练出的风格烙印 XP
        restored.contract = {
          ...(loaned.contract?.releaseClause ? { releaseClause: loaned.contract.releaseClause } : {}),
          ...(loaned.contract?.relegationReleaseClause ? { relegationReleaseClause: loaned.contract.relegationReleaseClause } : {}),
          ...(loaned.contract?.renewals ? { renewals: loaned.contract.renewals } : {}),
          ...(loaned.contract?.autoRenew !== undefined ? { autoRenew: loaned.contract.autoRenew } : {}),
          ...(loaned.contract?.promise ? { promise: structuredClone(loaned.contract.promise) } : {}),
          clubId: 'player',
          wage: wageForPlayer(restored),
          expiresSeason: Math.max(nextSeasonIndex + 1, restored.contract?.expiresSeason ?? nextSeasonIndex + 1),
        }
        if (!game.roster.some(x => x.id === restored.id)) game.roster.push(restored)
        resetSatisfactionAfterLoanReturn(game, restored.id)
      } else if (deferMissingLoanOut) {
        keptLoans.push(agreement)
      }
    }
  }
  ledger.activeLoans = keptLoans

  // 2. 兑现博斯曼免签预签
  const pendingPre: typeof ledger.preContracts = []
  for (const pre of ledger.preContracts) {
    if (pre.arrivesSeason > nextSeasonIndex) {
      pendingPre.push(pre)
      continue
    }
    if (pre.toClubId === 'player') {
      const seller = teamById.get(pre.fromClubId)
      const source = seller?.players.find(p => p.id === pre.playerId)
      if (seller && source) {
        seller.players = seller.players.filter(p => p.id !== pre.playerId)
        const arrived = untrainedPlayer(source)
        arrived.contract = {
          clubId: 'player',
          wage: pre.wage,
          expiresSeason: nextSeasonIndex + pre.years - 1,
          ...(pre.releaseClause ? { releaseClause: pre.releaseClause } : {}),
          promise: createContractPromise(pre.role, nextSeasonIndex, 1, pre.goal ? {
            goal: pre.goal,
            tier: input.nextTier ?? game.world?.clubs.find(club => club.id === 'player')?.tier ?? game.season?.tier ?? null,
            teamCount: input.nextTeamCount ?? (game.season?.table?.length || 20),
            competitionId: 'league',
            remainingMatches: 38,
          } : undefined),
        }
        arrived.acquiredMeta = { acquiredFee: 0, acquiredSeason: nextSeasonIndex, acquiredRound: 1, bosman: true }
        if (!game.roster.some(p => p.id === arrived.id)) game.roster.push(arrived)
        if (game.satisfaction) ensureSatisfaction(game)
        recordTransfer(game, arrived, game.clubName, 0, 'club', pre.fromClubName)
      }
    } else if (pre.fromClubId === 'player') {
      const buyer = teamById.get(pre.toClubId)
      const source = game.roster.find(p => p.id === pre.playerId)
      if (buyer && source && game.roster.length > MIN_SQUAD) {
        recordBosmanPoaching(game, {
          opponentId: buyer.id, opponentName: buyer.name, seasonIndex: nextSeasonIndex,
          playerId: source.id, playerName: source.name,
          wasStarter: game.lineup.starters.some(slot => slot.playerId === source.id),
        })
        archiveDepartingLegend(game, source, 'departed')
        creditFfpRecycledCap(game, source)
        game.roster = game.roster.filter(p => p.id !== pre.playerId)
        endSatisfactionMembership(game, source.id)
        const departed = untrainedPlayer(source)
        destroyPlayerCards(game, source)
        departed.contract = { clubId: buyer.id, wage: pre.wage, expiresSeason: nextSeasonIndex + pre.years - 1 }
        buyer.players.push(departed)
        registerAIStar(input.world, buyer.id, buyer, departed)
        noteAIBuy(aiClubs?.[buyer.id]!, nextSeasonIndex)
        refreshAILineup(buyer)
      }
    }
  }
  ledger.preContracts = pendingPre

  // 3. 结算跨季分期应付款/应收款（优先扣董事会转会预算，不足再扣自有余额）
  const nextOut: typeof ledger.installmentsOut = []
  for (const inst of ledger.installmentsOut) {
    const avail = availableClubOperatingFunds(game)
    if (avail >= inst.perSeason) {
      spendTransferFunds(game, inst.perSeason)
    } else {
      if (avail > 0) spendTransferFunds(game, avail)
      const short = inst.perSeason - avail
      economy.transferDebtArrears = (economy.transferDebtArrears ?? 0) + short
    }
    const aiSeller = aiClubs?.[inst.toClubId]
    if (aiSeller) aiSeller.economy.balance += inst.perSeason
    if (inst.remainingSeasons > 1) {
      nextOut.push({ ...inst, remainingSeasons: inst.remainingSeasons - 1 })
    }
  }
  ledger.installmentsOut = nextOut

  const nextIn: typeof ledger.installmentsIn = []
  for (const inst of ledger.installmentsIn) {
    economy.balance += inst.perSeason
    if (inst.remainingSeasons > 1) {
      nextIn.push({ ...inst, remainingSeasons: inst.remainingSeasons - 1 })
    }
  }
  ledger.installmentsIn = nextIn

  // 清除借后/预签后可能遗留的阵型与号码问题
  ensureClubShirtNumbers(game)
  const myRep = repairLineup(game.roster, game.lineup)
  if (validateLineup(game.roster, myRep.lineup).valid) game.lineup = myRep.lineup
}

/** 玩家手动一键还清换季分期/强制买断产生的转会分期欠款（优先扣董事会转会预算，不足再扣余额），解除买人限制。 */
export function payTransferDebtArrears(game: GameState, committedAuctions = 0): { ok: boolean; error?: string; paid?: number } {
  const economy = economyOf(game)
  const owed = Math.max(0, Math.round(economy.transferDebtArrears ?? 0))
  if (owed <= 0) return { ok: false, error: '当前没有未还清的转会分期欠款' }
  const funding = checkTransferBudget(game, owed, committedAuctions)
  if (!funding.ok) {
    const avail = availableClubOperatingFunds(game, committedAuctions)
    const label = transferBudgetAvailable(game) > 0 ? '转会预算与余额合计不足' : '余额不足'
    return { ok: false, error: `${label}：尚欠分期款 ${owed.toLocaleString()}，还差 ${Math.max(0, owed - avail).toLocaleString()}` }
  }
  spendTransferFunds(game, owed)
  delete economy.transferDebtArrears
  return { ok: true, paid: owed }
}
