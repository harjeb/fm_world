import { caOf } from './ca.ts'
import { isTsubasaPlayer } from './data/tsubasa-specials.ts'
import { DAY_MS } from './calendar.ts'
import { economyOf } from './economy.ts'
import { wageForPlayer } from './wages.ts'
import { isYouthTrainee } from './youth.ts'
import type {
  EconomyState,
  FfpRoundLedgerEntry,
  FfpState,
  GameState,
  Lineup,
  MatchRecord,
  Player,
  PlayerCard,
  TierId,
} from './types.ts'

/** S5 起正式启用冠联/甲级 FFP 注册薪资帽。 */
export const FFP_START_SEASON = 5
export const FFP_MIN_REGISTERED = 18
export const FFP_MAX_REGISTERED = 25
export const FFP_MAX_LOYAL_YOUTH_DISCOUNTS = 4
export const FFP_PEAK_LOOKBACK_ROUNDS = 4
export const FFP_MAX_SEASON_DEDUCTION = 12
export const FFP_MAX_COMPLIANCE_RESETS = 2
export const FFP_COMPLIANCE_LOCK_ROUNDS = 6
export const FFP_GRACE_ROUNDS = 2
export const FFP_SETTLEMENT_INCOME_RATE = 0.30
export const FFP_HEAVY_BOARD_TRUST_ROUNDS = 19

export const FFP_SOFT_CAP: Record<TierId, number> = {
  champions: 750_000,
  division1: 350_000,
  division2: 200_000,
}

export const FFP_SAFETY_FLOOR: Record<TierId, number> = {
  champions: 800_000,
  division1: 300_000,
  division2: 0,
}

export type FfpTierLevel = 0 | 1 | 2 | 3 | 4

export const FFP_TIER_LABELS: Record<FfpTierLevel, string> = {
  0: '0 档 · 合规',
  1: '1 档 · 轻度超帽',
  2: '2 档 · 重度奢侈税',
  3: '3 档 · 财政违规红线',
  4: '4 档 · 严重违规熔断',
}

export type FfpPlayerBreakdown = {
  playerId: string
  playerName: string
  registered: boolean
  homegrownExempt: boolean
  youthTrainee: boolean
  currentCa: number
  rollingPeakCa: number
  effectiveCa: number
  contractWage: number
  caPayrollWage: number
  rawCapHit: number
  loyalHomegrownEligible: boolean
  homegrownLoyaltyDiscount: boolean
  capHit: number
  cardLockedUntilRound?: number
}

export type FfpEvaluation = {
  seasonIndex: number
  tier: TierId
  enforced: boolean
  capLimit: number
  registeredIds: string[]
  seniorRegisteredIds: string[]
  homegrownExemptIds: string[]
  totalCapHit: number
  ratio: number
  tierLevel: FfpTierLevel
  baseLuxuryTax: number
  luxuryTax: number
  revCutRate: number
  violationPointsAdded: number
  repeaterMultiplier: number
  transferBanned: boolean
  loyalDiscountCount: number
  players: FfpPlayerBreakdown[]
}

const round50 = (value: number): number => Math.max(0, Math.round(value / 50) * 50)

/** CA 战力附加周薪（连续分段指数曲线，取整到 50 的倍数）。 */
export function caPayroll(ca: number): number {
  if (!Number.isFinite(ca) || ca <= 1200) return 0
  if (ca <= 1500) {
    return round50(3_000 * Math.pow((ca - 1200) / 300, 1.6))
  }
  if (ca <= 1600) {
    return round50(3_000 + 17_000 * Math.pow((ca - 1500) / 100, 1.8))
  }
  return round50(20_000 * Math.pow(2, (ca - 1600) / 75))
}

/** 判定球员是否满足本队忠臣青训 50% FFP 减免条件（未计入每队 4 人名额封顶）。 */
export function isLoyalHomegrown(
  player: Pick<Player, 'youthOrigin'>,
  clubId: string,
  accountId?: string,
  isAI = false,
): boolean {
  const origin = player.youthOrigin
  if (!origin) return false
  if (origin.continuousClubLoyalty === false) return false
  if (isAI) {
    return origin.aiIntake?.clubId === clubId
  }
  if (origin.aiIntake) return false
  if (origin.originClubId && origin.originClubId !== clubId) {
    // 兼容旧单机切联机前先以 'player' 落盘的本队自培青训。
    if (!(origin.originClubId === 'player' && origin.continuousClubLoyalty === true)) return false
  }
  if (accountId && origin.originAccountId && origin.originAccountId !== accountId) return false
  return origin.continuousClubLoyalty === true || origin.originClubId === clubId || !origin.originClubId
}

/** 离队时永久取消连续效忠资格（撤牌未成交不调用此函数）。 */
export function breakYouthLoyalty(player: Pick<Player, 'youthOrigin'>): void {
  if (player.youthOrigin) {
    player.youthOrigin = { ...player.youthOrigin, continuousClubLoyalty: false }
  }
}

/** 存量老档与新晋青训一次性迁移忠臣资格标记；外购 AI 青训与市场自由人不享减免。 */
export function migrateYouthLoyalty(
  game: Pick<GameState, 'roster' | 'market' | 'freeStars' | 'world'>,
  accountId?: string,
): boolean {
  let changed = false
  const ownClubId = game.world?.clubs.find(c => c.id === 'player')?.squadKey ?? 'player'
  for (const player of game.roster ?? []) {
    if (!player.youthOrigin) continue
    if (player.youthOrigin.aiIntake) {
      if (player.youthOrigin.continuousClubLoyalty !== false) {
        player.youthOrigin = { ...player.youthOrigin, continuousClubLoyalty: false }
        changed = true
      }
      continue
    }
    if (player.youthOrigin.continuousClubLoyalty === undefined) {
      player.youthOrigin = {
        ...player.youthOrigin,
        originClubId: ownClubId,
        ...(accountId ? { originAccountId: accountId } : {}),
        continuousClubLoyalty: true,
      }
      changed = true
    } else if (!player.youthOrigin.originClubId && player.youthOrigin.continuousClubLoyalty) {
      player.youthOrigin = {
        ...player.youthOrigin,
        originClubId: ownClubId,
        ...(accountId ? { originAccountId: accountId } : {}),
      }
      changed = true
    }
  }
  for (const listing of game.market?.listings ?? []) {
    const p = listing.player
    if (p?.youthOrigin && !p.youthOrigin.aiIntake && p.youthOrigin.continuousClubLoyalty === undefined) {
      p.youthOrigin = {
        ...p.youthOrigin,
        originClubId: ownClubId,
        ...(accountId ? { originAccountId: accountId } : {}),
        continuousClubLoyalty: true,
      }
      changed = true
    }
  }
  for (const free of game.freeStars ?? []) {
    if (free?.youthOrigin && free.youthOrigin.continuousClubLoyalty !== false) {
      free.youthOrigin = { ...free.youthOrigin, continuousClubLoyalty: false }
      changed = true
    }
  }
  return changed
}

export function createInitialFfpState(seasonIndex: number, repeaterSeasons = 0, promotedGrace = false): FfpState {
  return {
    seasonIndex,
    violationPoints: 0,
    pointsDeducted: 0,
    consecutiveArrearsRounds: 0,
    heavyOverCapRounds: 0,
    graceRoundsUsed: 0,
    graceClosed: false,
    complianceResetsUsed: 0,
    repeaterSeasons,
    maxTierThisSeason: 0,
    ...(promotedGrace ? { promotedGrace: true } : {}),
    history: [],
  }
}

export function ensureFfpState(game: Pick<GameState, 'ffp' | 'season' | 'world'>, seasonIndex = game.world?.seasonIndex ?? game.season.index): FfpState {
  if (!game.ffp || game.ffp.seasonIndex !== seasonIndex) {
    const prevRepeater = game.ffp?.repeaterSeasons ?? 0
    const clubId = game.world?.clubs.find(c => c.id === 'player')?.squadKey ?? 'player'
    const promotedGrace = Boolean(game.world?.promotedToChampionsIds?.includes(clubId))
    game.ffp = createInitialFfpState(seasonIndex, prevRepeater, promotedGrace)
  }
  return game.ffp
}

export type FfpRegistrationContext = {
  clubId?: string
  accountId?: string
  isAI?: boolean
}

export type ResolvedFfpRegistration = {
  /** 成年/非本队青训球员 25 人注册名单（A 名单）。 */
  seniorIds: string[]
  /** 本队青训 B 名单（在营临时征召 + 本队连续效力自培青训）：免占 25 人名额，仍计入 FFP。 */
  exemptIds: string[]
  /** 所有具备正式联赛出场资格且计入 FFP 的球员 ID（A 名单 ∪ B 名单）。 */
  eligibleIds: string[]
  /** 成年/非本队青训总人数（≤ 25 时全员自动注册）。 */
  seniorCount: number
}

/** 从存档构造 FFP 俱乐部上下文，确保联机/单机一致识别本队青训归属。 */
export function ffpClubContext(
  game: Pick<GameState, 'world'>,
  accountId?: string,
): FfpRegistrationContext {
  return {
    clubId: game.world?.clubs.find(c => c.id === 'player')?.squadKey ?? 'player',
    ...(accountId ? { accountId } : {}),
    isAI: false,
  }
}

/** 判定球员是否作为本队青训 B 名单（在营临时征召 + 本队连续效力自培青训）免占 25 人注册名额。 */
export function isFfpHomegrownExempt(
  player: Pick<Player, 'youthOrigin'>,
  clubId: string,
  accountId?: string,
  isAI = false,
): boolean {
  return (!isAI && isYouthTrainee(player as Player)) || isLoyalHomegrown(player, clubId, accountId, isAI)
}

/** 拆分并解析 A 名单（至多 25 名成年/非青训）与 B 名单（本队青训免占名额）。 */
export function resolveFfpRegistration(
  players: readonly Player[],
  explicitIds?: readonly string[],
  lineup?: Pick<Lineup, 'starters' | 'bench'>,
  context?: FfpRegistrationContext,
): ResolvedFfpRegistration {
  const clubId = context?.clubId ?? 'player'
  const accountId = context?.accountId
  const isAI = context?.isAI ?? false
  const exempt = players.filter(p => isFfpHomegrownExempt(p, clubId, accountId, isAI))
  const exemptIds = exempt.map(p => p.id)
  const exemptSet = new Set(exemptIds)
  const senior = players.filter(p => !exemptSet.has(p.id))
  const seniorCount = senior.length
  if (seniorCount <= FFP_MAX_REGISTERED) {
    const seniorIds = senior.map(p => p.id)
    return { seniorIds, exemptIds, eligibleIds: [...seniorIds, ...exemptIds], seniorCount }
  }
  const seniorSet = new Set(senior.map(p => p.id))
  const seniorPicked: string[] = []
  const pushSenior = (id: string) => {
    if (seniorSet.has(id) && !seniorPicked.includes(id) && seniorPicked.length < FFP_MAX_REGISTERED) {
      seniorPicked.push(id)
    }
  }
  const hadLegacyExempt = Boolean(explicitIds?.some(id => exemptSet.has(id)))
  if (explicitIds !== undefined) {
    for (const id of explicitIds) pushSenior(id)
  }
  // 首次默认、旧版带青训占格列表迁移、或有效出场总人数不足 18 人时，按阵容与 CA 补齐至多 25 个成年名额。
  const minTotal = Math.min(FFP_MIN_REGISTERED, players.length)
  const needBackfill = explicitIds === undefined
    || hadLegacyExempt
    || (seniorPicked.length + exemptIds.length < minTotal)
  if (needBackfill && seniorPicked.length < FFP_MAX_REGISTERED && lineup) {
    for (const s of lineup.starters) pushSenior(s.playerId)
    for (const b of lineup.bench) pushSenior(b)
  }
  if (needBackfill && seniorPicked.length < FFP_MAX_REGISTERED) {
    const rest = [...senior]
      .filter(p => !seniorPicked.includes(p.id))
      .sort((a, b) => caOf(b.attrs, b.positions.GK > 0) - caOf(a.attrs, a.positions.GK > 0) || a.id.localeCompare(b.id))
    for (const p of rest) pushSenior(p.id)
  }
  return {
    seniorIds: seniorPicked,
    exemptIds,
    eligibleIds: [...seniorPicked, ...exemptIds],
    seniorCount,
  }
}

/** 获取所有具备正式联赛出场资格且计入 FFP 的球员 ID（A 名单 25 人上限 + B 名单本队青训免占名额）。 */
export function resolveRegisteredIds(
  players: readonly Player[],
  explicitIds?: readonly string[],
  lineup?: Pick<Lineup, 'starters' | 'bench'>,
  context?: FfpRegistrationContext,
): string[] {
  return resolveFfpRegistration(players, explicitIds, lineup, context).eligibleIds
}

/** 校验当前节点是否处于 FFP 25 人注册自由调整窗口（开季 R1 前 / 半程 R19 后 / 欠税应急减帽）。 */
export function registrationAdjustmentWindow(
  game: Pick<GameState, 'season' | 'economy' | 'world'>,
  round = game.season.round,
): { freeWindow: boolean; reason: string } {
  const arrears = game.economy?.ffpTaxArrears ?? 0
  if (arrears > 0) return { freeWindow: true, reason: '财政和解紧急减帽特权开放中' }
  const settled = game.economy?.lastIncomeRound ?? 0
  const r1Played = game.season.fixtures.some(f => f.round === 1 && f.played)
  if (!r1Played && round <= 1) return { freeWindow: true, reason: '开赛前注册窗口' }
  const r20Played = game.season.fixtures.some(f => f.round === 20 && f.played)
  if (settled >= 19 && round <= 20 && !r20Played) return { freeWindow: true, reason: '半程冬窗自由调整期' }
  return { freeWindow: false, reason: '常规轮次仅支持补录空位或长期伤停（≥4 轮）替换' }
}

/** 更新成年 25 人联赛注册名单（本队青训自动免占名额具备资格），校验窗口期、人数与比赛大名单覆盖。 */
export function setFfpRegistration(
  game: GameState,
  nextIds: readonly string[],
  now = Date.now(),
  accountId?: string,
): { ok: boolean; error?: string; registeredIds?: string[] } {
  const season = game.world?.seasonIndex ?? game.season.index
  const ffp = ensureFfpState(game, season)
  const ctx = ffpClubContext(game, accountId)
  const rosterMap = new Map(game.roster.map(p => [p.id, p]))
  const validNext = [...new Set(nextIds)].filter(id => rosterMap.has(id))
  const exemptIds = game.roster
    .filter(p => isFfpHomegrownExempt(p, ctx.clubId ?? 'player', ctx.accountId, false))
    .map(p => p.id)
  const exemptSet = new Set(exemptIds)
  const allSeniors = game.roster.filter(p => !exemptSet.has(p.id))
  const cleanSenior = allSeniors.length <= FFP_MAX_REGISTERED
    ? allSeniors.map(p => p.id)
    : validNext.filter(id => !exemptSet.has(id))

  if (allSeniors.length > FFP_MAX_REGISTERED && cleanSenior.length > FFP_MAX_REGISTERED) {
    return { ok: false, error: `成年非青训注册人数不能超过 ${FFP_MAX_REGISTERED} 人（本队青训不占名额）` }
  }
  const minTotal = Math.min(FFP_MIN_REGISTERED, game.roster.length)
  if (allSeniors.length > FFP_MAX_REGISTERED && cleanSenior.length + exemptIds.length < minTotal) {
    return { ok: false, error: `合计可出场人数需至少为 ${minTotal} 人（成年注册 ${cleanSenior.length} + 本队青训免额 ${exemptIds.length}）` }
  }
  const eligibleSet = new Set([...cleanSenior, ...exemptIds])
  const matchIds = [...game.lineup.starters.map(s => s.playerId), ...game.lineup.bench]
  const uncovered = matchIds.filter(id => rosterMap.has(id) && !eligibleSet.has(id))
  if (uncovered.length > 0) {
    return { ok: false, error: '当前联赛 18 人大名单中有未注册的成年球员，请先调整阵型或替补' }
  }

  const prev = resolveFfpRegistration(game.roster, ffp.registeredIds, game.lineup, ctx)
  const { freeWindow } = registrationAdjustmentWindow(game)
  if (!freeWindow && allSeniors.length > FFP_MAX_REGISTERED) {
    const roundMs = (game.season.roundGameDays || 2) * (game.season.gameDayMs || DAY_MS)
    const longTermThreshold = now + roundMs * 4
    const removedHealthy = prev.seniorIds.filter(id => {
      if (eligibleSet.has(id)) return false
      if (!rosterMap.has(id)) return false
      const injuredUntil = game.injuries?.[id] ?? 0
      return !(injuredUntil >= longTermThreshold)
    })
    if (removedHealthy.length > 0) {
      return { ok: false, error: '常规轮次仅允许补录空位或替换伤停 ≥4 轮的球员（自由调整窗口：开赛前与第 19 轮冬窗）' }
    }
  }
  ffp.registeredIds = cleanSenior
  return { ok: true, registeredIds: [...cleanSenior, ...exemptIds] }
}

/** 在正式联赛赛果公布后，记录当轮实际登场的球员 CA 作为 4 轮滚动峰值基准（仅正式联赛，不含 PvE/友谊赛/杯赛）。 */
export function recordLeagueMatchCa(
  ffp: FfpState,
  round: number,
  playerStats: MatchRecord['playerStats'] | undefined,
  players: readonly Player[],
  targetSide: 'home' | 'away',
): void {
  if (!playerStats?.length || round < 1) return
  const map = new Map(players.map(p => [p.id, p]))
  const store = (ffp.recentMatchCa ??= {})
  for (const stat of playerStats) {
    if (stat.side !== targetSide || !(stat.minutes > 0)) continue
    const prefix = `${stat.side}:`
    const id = stat.sourceId ?? (stat.playerId?.startsWith(prefix) ? stat.playerId.slice(prefix.length) : stat.playerId)
    const p = id ? map.get(id) : undefined
    if (!p) continue
    const ca = Math.round(caOf(p.attrs, p.positions.GK > 0) * 10) / 10
    const list = (store[id] ?? []).filter(entry => entry.round >= round - (FFP_PEAK_LOOKBACK_ROUNDS - 1) && entry.round !== round)
    list.push({ round, ca })
    store[id] = list.slice(-FFP_PEAK_LOOKBACK_ROUNDS)
  }
}

/** 玩家主动提交「FFP 降帽整改」：清零指定（或全部超配）球员的 4 轮 CA 峰值记忆并锁定其升卡 6 轮（每季最多 2 次）。 */
export function executeFfpComplianceReset(
  game: GameState,
  playerIds?: readonly string[],
): { ok: boolean; error?: string; affected?: number } {
  const season = game.world?.seasonIndex ?? game.season.index
  const ffp = ensureFfpState(game, season)
  if ((ffp.complianceResetsUsed ?? 0) >= FFP_MAX_COMPLIANCE_RESETS) {
    return { ok: false, error: `本赛季降帽整改次数已用完（最多 ${FFP_MAX_COMPLIANCE_RESETS} 次）` }
  }
  const round = game.season?.round ?? 1
  const targets = playerIds?.length
    ? playerIds.filter(id => game.roster.some(p => p.id === id))
    : game.roster.map(p => p.id)
  if (!targets.length) return { ok: false, error: '没有可整改的球员' }
  ffp.recentMatchCa ??= {}
  ffp.cardCapLocks ??= {}
  let affected = 0
  for (const id of targets) {
    const p = game.roster.find(x => x.id === id)
    if (!p) continue
    const currentCa = caOf(p.attrs, p.positions.GK > 0)
    const hadPeak = (ffp.recentMatchCa[id] ?? []).some(e => e.round >= round - (FFP_PEAK_LOOKBACK_ROUNDS - 1) && e.ca > currentCa + 0.5)
    delete ffp.recentMatchCa[id]
    if (hadPeak || playerIds?.includes(id)) {
      ffp.cardCapLocks[id] = { untilRound: round + FFP_COMPLIANCE_LOCK_ROUNDS, maxCa: currentCa }
      affected++
    }
  }
  if (affected === 0) return { ok: false, error: '当前没有被历史 4 轮峰值抬高的球员，请先为相关球员换穿低 CA 卡后再提交整改' }
  ffp.complianceResetsUsed = (ffp.complianceResetsUsed ?? 0) + 1
  return { ok: true, affected }
}

/** 校验在主动降帽 6 轮升卡锁定期内能否装备高阶卡。 */
export function ffpCardLockError(game: Pick<GameState, 'ffp' | 'season' | 'world'>, playerId: string, card: Pick<PlayerCard, 'attrs' | 'positions'>): string | null {
  const season = game.world?.seasonIndex ?? game.season.index
  if (season < FFP_START_SEASON || !game.ffp || game.ffp.seasonIndex !== season) return null
  const lock = game.ffp.cardCapLocks?.[playerId]
  if (!lock) return null
  const round = game.season?.round ?? 1
  if (round >= lock.untilRound) return null
  const nextCa = caOf(card.attrs, card.positions.GK > 0)
  if (nextCa > lock.maxCa + 1) {
    return `该球员处于 FFP 降帽整改 6 轮升卡锁定期内（至第 ${lock.untilRound} 轮前上限 CA ${Math.round(lock.maxCa)}），暂不可换回高 CA 卡`
  }
  return null
}

/** 单人及全队 FFP 计帽核算（纯粹无副作用，供 UI 预览、赛前锁阵和结算共用）。 */
export function evaluateClubFfp(input: {
  players: readonly Player[]
  tier: TierId
  seasonIndex: number
  round: number
  clubId: string
  accountId?: string
  isAI?: boolean
  ffp?: FfpState
  lineup?: Pick<Lineup, 'starters' | 'bench'>
}): FfpEvaluation {
  const { players, tier, seasonIndex, round, clubId, accountId, isAI = false, ffp, lineup } = input
  const enforced = seasonIndex >= FFP_START_SEASON
  const capLimit = FFP_SOFT_CAP[tier] ?? FFP_SOFT_CAP.division2
  const regSplit = resolveFfpRegistration(players, ffp?.registeredIds, lineup, { clubId, accountId, isAI })
  const registeredIds = regSplit.eligibleIds
  const seniorRegisteredIds = regSplit.seniorIds
  const homegrownExemptIds = regSplit.exemptIds
  const regSet = new Set(registeredIds)
  const exemptSet = new Set(homegrownExemptIds)
  const lookbackMinRound = Math.max(1, round - (FFP_PEAK_LOOKBACK_ROUNDS - 1))

  const drafts = players.map(player => {
    const gk = player.positions.GK > 0
    const currentCa = caOf(player.attrs, gk)
    const registered = regSet.has(player.id)
    const homegrownExempt = exemptSet.has(player.id)
    const youthTrainee = !isAI && isYouthTrainee(player)
    const peakEntries = (ffp?.recentMatchCa?.[player.id] ?? []).filter(e => e.round >= lookbackMinRound && e.round <= round)
    const rollingPeakCa = peakEntries.reduce((m, e) => Math.max(m, e.ca), currentCa)
    const effectiveCa = Math.max(currentCa, rollingPeakCa)
    const contractWage = player.contract?.wage ?? wageForPlayer(player)
    const caPayrollWage = caPayroll(effectiveCa)
    const rawCapHit = contractWage + caPayrollWage
    const loyalHomegrownEligible = !youthTrainee && isLoyalHomegrown(player, clubId, accountId, isAI)
    const lock = ffp?.cardCapLocks?.[player.id]
    return {
      playerId: player.id,
      playerName: player.name,
      registered,
      homegrownExempt,
      youthTrainee,
      currentCa,
      rollingPeakCa,
      effectiveCa,
      contractWage,
      caPayrollWage,
      rawCapHit,
      loyalHomegrownEligible,
      cardLockedUntilRound: lock && lock.untilRound > round ? lock.untilRound : undefined,
    }
  })

  // 合资格名单中至多 4 名正式提拔忠臣青训享 50% 减免（按绝对减免额降序自动选取最优前 4 名）。
  const eligibleReg = drafts
    .filter(d => d.registered && d.loyalHomegrownEligible)
    .sort((a, b) => b.rawCapHit - a.rawCapHit || a.playerId.localeCompare(b.playerId))
  const discountIds = new Set(eligibleReg.slice(0, FFP_MAX_LOYAL_YOUTH_DISCOUNTS).map(d => d.playerId))

  const breakdowns: FfpPlayerBreakdown[] = drafts.map(d => {
    const discounted = d.registered && discountIds.has(d.playerId)
    const capHit = !d.registered ? 0 : discounted ? Math.round(d.rawCapHit * 0.5) : d.rawCapHit
    return {
      ...d,
      homegrownLoyaltyDiscount: discounted,
      capHit,
    }
  })

  const totalCapHit = breakdowns.reduce((sum, item) => sum + item.capHit, 0)
  const ratio = capLimit > 0 ? totalCapHit / capLimit : 0

  if (!enforced || tier === 'division2') {
    return {
      seasonIndex,
      tier,
      enforced,
      capLimit,
      registeredIds,
      seniorRegisteredIds,
      homegrownExemptIds,
      totalCapHit,
      ratio,
      tierLevel: 0,
      baseLuxuryTax: 0,
      luxuryTax: 0,
      revCutRate: 0,
      violationPointsAdded: 0,
      repeaterMultiplier: 1,
      transferBanned: false,
      loyalDiscountCount: discountIds.size,
      players: breakdowns,
    }
  }

  // 升班马首季前 10 轮享 <=115% 免税宽容线
  const promotedGraceActive = tier === 'champions' && Boolean(ffp?.promotedGrace) && round <= 10 && ratio <= 1.15
  if (promotedGraceActive) {
    return {
      seasonIndex,
      tier,
      enforced,
      capLimit,
      registeredIds,
      seniorRegisteredIds,
      homegrownExemptIds,
      totalCapHit,
      ratio,
      tierLevel: 0,
      baseLuxuryTax: 0,
      luxuryTax: 0,
      revCutRate: 0,
      violationPointsAdded: 0,
      repeaterMultiplier: 1,
      transferBanned: false,
      loyalDiscountCount: discountIds.size,
      players: breakdowns,
    }
  }

  if (tier === 'division1') {
    const d1Cap = FFP_SOFT_CAP.division1
    const d1T1 = Math.round(d1Cap * 1.3)
    const d1T2 = Math.round(d1Cap * 1.7)
    let baseTax = 0
    let cut = 0
    let level: FfpTierLevel = 0
    if (totalCapHit > d1Cap) {
      const b1 = Math.min(totalCapHit, d1T1) - d1Cap
      baseTax += b1 * 0.6
      level = 1
      cut = 0.10
    }
    if (totalCapHit > d1T1) {
      const b2 = Math.min(totalCapHit, d1T2) - d1T1
      baseTax += b2 * 1.2
      level = 2
      cut = 0.25
    }
    if (totalCapHit > d1T2) {
      const b3 = totalCapHit - d1T2
      baseTax += b3 * 2.0
      level = 3
      cut = 0.40
    }
    const baseLuxuryTax = Math.round(baseTax)
    return {
      seasonIndex,
      tier,
      enforced,
      capLimit,
      registeredIds,
      seniorRegisteredIds,
      homegrownExemptIds,
      totalCapHit,
      ratio,
      tierLevel: level,
      baseLuxuryTax,
      luxuryTax: baseLuxuryTax,
      revCutRate: cut,
      violationPointsAdded: 0,
      repeaterMultiplier: 1,
      transferBanned: false,
      loyalDiscountCount: discountIds.size,
      players: breakdowns,
    }
  }

  // 冠军联赛五档累进税表（起征线 750,000）
  let baseTax = 0
  let cut = 0
  let level: FfpTierLevel = 0
  let vPts = 0
  if (totalCapHit > 750_000) {
    baseTax += (Math.min(totalCapHit, 975_000) - 750_000) * 1.0
    level = 1
    cut = 0.15
  }
  if (totalCapHit > 975_000) {
    baseTax += (Math.min(totalCapHit, 1_275_000) - 975_000) * 2.0
    level = 2
    cut = 0.35
  }
  if (totalCapHit > 1_275_000) {
    baseTax += (Math.min(totalCapHit, 1_650_000) - 1_275_000) * 3.5
    level = 3
    cut = 0.60
    vPts = 1
  }
  if (totalCapHit > 1_650_000) {
    baseTax += (totalCapHit - 1_650_000) * 5.0
    level = 4
    cut = 0.85
    vPts = 2
  }
  const baseLuxuryTax = Math.round(baseTax)
  const rep = (ffp?.repeaterSeasons ?? 0) >= 2 ? 1.5 : (ffp?.repeaterSeasons ?? 0) === 1 ? 1.25 : 1
  const luxuryTax = level >= 1 ? Math.round(baseLuxuryTax * rep) : 0
  const inS5HalfPeriod = seasonIndex === FFP_START_SEASON && round <= 10
  const transferBanned = enforced && !inS5HalfPeriod && level === 4

  return {
    seasonIndex,
    tier,
    enforced,
    capLimit,
    registeredIds,
    seniorRegisteredIds,
    homegrownExemptIds,
    totalCapHit,
    ratio,
    tierLevel: level,
    baseLuxuryTax,
    luxuryTax,
    revCutRate: cut,
    violationPointsAdded: vPts,
    repeaterMultiplier: rep,
    transferBanned,
    loyalDiscountCount: discountIds.size,
    players: breakdowns,
  }
}

/** 判定本轮是否处于新政软着陆过渡系数与首次越线 2 轮预警宽限。 */
export function resolveRoundFfpModifiers(
  evaluation: FfpEvaluation,
  ffp: FfpState,
  round: number,
  mutateGrace = false,
): { taxFactor: number; graceUsed: boolean; allowDeductions: boolean } {
  if (!evaluation.enforced || evaluation.tier === 'division2') {
    return { taxFactor: 0, graceUsed: false, allowDeductions: false }
  }
  let baseFactor = 1
  let allowDeductions = evaluation.tier === 'champions'
  if (evaluation.seasonIndex === FFP_START_SEASON) {
    if (round <= 4) {
      baseFactor = 0
      allowDeductions = false
    } else if (round <= 10) {
      baseFactor = 0.5
    }
  }
  if (baseFactor === 0) {
    return { taxFactor: 0, graceUsed: false, allowDeductions: false }
  }

  // 每季首次从 0 档进入 1–2 档超帽的前 2 轮免征税与收入扣缴；一旦回到 0 档或耗尽，同季关闭
  let graceUsed = false
  if (!ffp.graceClosed && ffp.graceRoundsUsed < FFP_GRACE_ROUNDS && (evaluation.tierLevel === 1 || evaluation.tierLevel === 2)) {
    graceUsed = true
    if (mutateGrace) {
      ffp.graceRoundsUsed++
      if (ffp.graceRoundsUsed >= FFP_GRACE_ROUNDS) ffp.graceClosed = true
    }
  } else if (mutateGrace) {
    if (evaluation.tierLevel === 0 && ffp.graceRoundsUsed > 0) ffp.graceClosed = true
    if (evaluation.tierLevel >= 3 && !ffp.graceClosed) ffp.graceClosed = true
  }

  return {
    taxFactor: graceUsed ? 0 : baseFactor,
    graceUsed,
    allowDeductions: graceUsed ? false : allowDeductions,
  }
}

/** 玩家/AI 俱乐部当前是否因 FFP 4 档熔断或存在欠税/转会欠债而被限制引援。 */
export function ffpTransferRestrictionError(game: Pick<GameState, 'roster' | 'lineup' | 'economy' | 'ffp' | 'season' | 'world'>): string | null {
  if ((game.economy?.transferDebtArrears ?? 0) > 0) {
    return `存在转会分期欠款 ${(game.economy!.transferDebtArrears!).toLocaleString()}，还清前仅可卖人或解约`
  }
  const arrears = game.economy?.ffpTaxArrears ?? 0
  if (arrears > 0) {
    return `处于 FFP 财政和解欠税状态（欠税 ${arrears.toLocaleString()}），还清或合规偿还前禁止买人/竞拍/租入`
  }
  const seasonIndex = game.world?.seasonIndex ?? game.season?.index ?? 1
  if (seasonIndex < FFP_START_SEASON) return null
  const tier = game.season?.tier ?? 'division2'
  if (tier !== 'champions') return null
  const evalNow = evaluateClubFfp({
    players: game.roster,
    tier,
    seasonIndex,
    round: game.season?.round ?? 1,
    clubId: game.world?.clubs.find(c => c.id === 'player')?.squadKey ?? 'player',
    ffp: game.ffp,
    lineup: game.lineup,
  })
  if (evalNow.transferBanned) {
    return `触发 FFP 4 档严重违规转会注册禁令（计帽 ${evalNow.totalCapHit.toLocaleString()} > 1,650,000），请先降卡/裁员至 ≤2 档`
  }
  return null
}

/** 联合计算单轮收入扣缴额（供 economy.ts / ai-club.ts 调用；真实扣税与扣分见 settleClubFfpLuxuryAndDeductions）。 */
export function computeRoundIncomeWithholding(
  evaluation: FfpEvaluation,
  ffp: FfpState,
  round: number,
  grossIncome: number,
): { withheld: number; netIncome: number; taxFactor: number } {
  const { taxFactor } = resolveRoundFfpModifiers(evaluation, ffp, round, false)
  const withheld = Math.max(0, Math.round(grossIncome * evaluation.revCutRate * taxFactor))
  return {
    withheld: Math.min(grossIncome, withheld),
    netIncome: Math.max(0, grossIncome - Math.min(grossIncome, withheld)),
    taxFactor,
  }
}

/**
 * 结算本轮 FFP 奢侈税、和解分期偿还与违规积分/联赛扣分（在发完合同基础周薪之后调用）。
 * 单机与联机共享幂等保证：同一轮写入 ledger 后绝不重复扣款或加点。
 */
export function settleRoundFfp(input: {
  ffp: FfpState
  economy: EconomyState
  evaluation: FfpEvaluation
  round: number
  netIncome: number
  revenueWithheld: number
}): FfpRoundLedgerEntry {
  const { ffp, economy, evaluation, round, netIncome, revenueWithheld } = input
  const existing = ffp.history.find(h => h.round === round)
  if (existing) return existing

  const { taxFactor, graceUsed, allowDeductions } = resolveRoundFfpModifiers(evaluation, ffp, round, true)
  if (evaluation.tierLevel > (ffp.maxTierThisSeason ?? 0)) {
    ffp.maxTierThisSeason = evaluation.tierLevel
  }
  if (evaluation.tier === 'champions' && evaluation.tierLevel >= 2 && taxFactor > 0) {
    ffp.heavyOverCapRounds = (ffp.heavyOverCapRounds ?? 0) + 1
  }

  const safetyFloor = FFP_SAFETY_FLOOR[evaluation.tier] ?? 0
  const dueNow = Math.round(evaluation.luxuryTax * taxFactor)
  const payable = Math.max(0, economy.balance - safetyFloor)
  const paidLuxuryTax = Math.min(payable, dueNow)
  economy.balance -= paidLuxuryTax
  economy.lastFfpTax = paidLuxuryTax
  economy.lastFfpRevenueWithheld = revenueWithheld

  const arrearsAdded = Math.max(0, dueNow - paidLuxuryTax)
  if (arrearsAdded > 0) {
    economy.ffpTaxArrears = (economy.ffpTaxArrears ?? 0) + arrearsAdded
  }

  let arrearsPaid = 0
  let vPtsAdded = allowDeductions ? evaluation.violationPointsAdded : 0
  const curArrears = economy.ffpTaxArrears ?? 0
  if (curArrears > 0) {
    const remainingPayable = Math.max(0, economy.balance - safetyFloor)
    if (evaluation.tierLevel === 0) {
      // 合规状态：温和划扣本轮净收入的 30%，绝不追加扣分
      const maxAutoPay = Math.max(0, Math.round(netIncome * FFP_SETTLEMENT_INCOME_RATE))
      arrearsPaid = Math.min(curArrears, remainingPayable, maxAutoPay)
    } else {
      arrearsPaid = Math.min(curArrears, remainingPayable)
    }
    economy.balance -= arrearsPaid
    const nextArrears = curArrears - arrearsPaid
    if (nextArrears > 0) economy.ffpTaxArrears = nextArrears
    else delete economy.ffpTaxArrears
  }

  if ((economy.ffpTaxArrears ?? 0) > 0 && evaluation.tierLevel >= 1 && evaluation.tier === 'champions' && taxFactor > 0) {
    ffp.consecutiveArrearsRounds = (ffp.consecutiveArrearsRounds ?? 0) + 1
    if (ffp.consecutiveArrearsRounds % 3 === 0) {
      vPtsAdded += 6
    }
  } else if (evaluation.tierLevel === 0 || !(economy.ffpTaxArrears && economy.ffpTaxArrears > 0)) {
    ffp.consecutiveArrearsRounds = 0
  }

  ffp.violationPoints = (ffp.violationPoints ?? 0) + vPtsAdded
  const targetDeducted = evaluation.tier === 'champions'
    ? Math.min(FFP_MAX_SEASON_DEDUCTION, Math.floor(ffp.violationPoints / 6))
    : 0
  ffp.pointsDeducted = Math.max(ffp.pointsDeducted ?? 0, targetDeducted)

  const entry: FfpRoundLedgerEntry = {
    round,
    tier: evaluation.tier,
    capLimit: evaluation.capLimit,
    totalCapHit: evaluation.totalCapHit,
    tierLevel: evaluation.tierLevel,
    revenueWithheld,
    luxuryTax: dueNow,
    paidLuxuryTax,
    arrearsAdded,
    arrearsPaid,
    violationPointsAdded: vPtsAdded,
    pointsDeducted: ffp.pointsDeducted,
    ...(graceUsed ? { graceUsed: true } : {}),
    ...(taxFactor !== 1 ? { transitionFactor: taxFactor } : {}),
  }
  ffp.history.push(entry)
  return entry
}

/** 联机/单机统一：发完合同基础周薪后结算玩家本轮 FFP 奢侈税、和解还税与积分扣除。 */
export function settleGameRoundFfp(
  game: GameState,
  round: number,
  options?: { evaluationOverride?: FfpEvaluation; revenueWithheld?: number; netIncome?: number; clubId?: string; accountId?: string },
): FfpRoundLedgerEntry | null {
  const seasonIndex = game.world?.seasonIndex ?? game.season.index
  if (seasonIndex < FFP_START_SEASON) return null
  const tier = game.season.tier ?? 'division2'
  if (tier === 'division2') return null
  const ffp = ensureFfpState(game, seasonIndex)
  const existing = ffp.history.find(h => h.round === round)
  if (existing) return existing
  const economy = economyOf(game)
  const squadKey = options?.clubId ?? game.world?.clubs.find(c => c.id === 'player')?.squadKey ?? 'player'
  const evaluation = options?.evaluationOverride ?? evaluateClubFfp({
    players: game.roster,
    tier,
    seasonIndex,
    round,
    clubId: squadKey,
    accountId: options?.accountId,
    ffp,
    lineup: game.lineup,
  })
  const entry = settleRoundFfp({
    ffp,
    economy,
    evaluation,
    round,
    netIncome: options?.netIncome ?? (economy.lastRoundIncome ?? 0),
    revenueWithheld: options?.revenueWithheld ?? (economy.lastFfpRevenueWithheld ?? 0),
  })
  if (game.world && entry.pointsDeducted > 0) {
    ;(game.world.ffpDeductionsByClub ??= {})[squadKey] = entry.pointsDeducted
  } else if (game.world?.ffpDeductionsByClub && entry.pointsDeducted === 0) {
    delete game.world.ffpDeductionsByClub[squadKey]
  }
  return entry
}

/** 构造适用于 computeWorldTable / computeTable 的扣分映射，兼容单机 `'player'` 键与 `squadKey`。 */
export function ffpDeductionsForTable(
  worldDeductions?: Readonly<Record<string, number>>,
  playerClubId?: string,
  playerDeducted?: number,
): ReadonlyMap<string, number> | undefined {
  const map = new Map<string, number>()
  if (worldDeductions) {
    for (const [id, pts] of Object.entries(worldDeductions)) {
      if (pts > 0) map.set(id, pts)
    }
  }
  if (playerClubId && map.has(playerClubId) && !map.has('player')) {
    map.set('player', map.get(playerClubId)!)
  }
  if ((playerDeducted ?? 0) > 0) {
    map.set('player', Math.max(map.get('player') ?? 0, playerDeducted!))
  }
  return map.size > 0 ? map : undefined
}

/** 玩家手动一键清缴全部或部分和解欠税。 */
export function payFfpTaxArrears(game: GameState): { ok: boolean; error?: string; paid?: number } {
  const economy = economyOf(game)
  const owed = Math.max(0, economy.ffpTaxArrears ?? 0)
  if (owed <= 0) return { ok: false, error: '当前没有未缴清的 FFP 欠税' }
  if (economy.balance < owed) {
    return { ok: false, error: `余额不足：尚欠税款 ${owed.toLocaleString()}，还差 ${(owed - economy.balance).toLocaleString()}` }
  }
  economy.balance -= owed
  delete economy.ffpTaxArrears
  if (game.ffp) game.ffp.consecutiveArrearsRounds = 0
  return { ok: true, paid: owed }
}

/** 换季结算累犯税状态并生成下一赛季 FFP 账本（保留历史 ffPTaxArrears 不清零）。 */
export function rollFfpForNextSeason(
  prev: FfpState | undefined,
  nextSeasonIndex: number,
  promotedToChampions: boolean,
): { next: FfpState; boardTrustPenalty: number } {
  let nextRepeater = prev?.repeaterSeasons ?? 0
  let trustPenalty = 0
  if (prev && prev.seasonIndex >= FFP_START_SEASON) {
    if ((prev.maxTierThisSeason ?? 0) === 0) {
      nextRepeater = 0
    } else if (prev.pointsDeducted > 0 || prev.violationPoints >= 12) {
      nextRepeater = Math.min(2, nextRepeater + 1)
    }
    if ((prev.heavyOverCapRounds ?? 0) >= FFP_HEAVY_BOARD_TRUST_ROUNDS) {
      trustPenalty = 5
    }
  }
  return {
    next: createInitialFfpState(nextSeasonIndex, nextRepeater, promotedToChampions),
    boardTrustPenalty: trustPenalty,
  }
}

/** 离线 / UI 「一键智能压帽配卡」：尝试将超过预算的替补或次要球员切换回低 CA 库存卡或原始状态，卡入 0 档红线。 */
export function autoOptimizeFfpCards(
  game: GameState,
  targetLimit?: number,
): { ok: boolean; changed: number; totalBefore: number; totalAfter: number; message: string } {
  const seasonIndex = game.world?.seasonIndex ?? game.season.index
  const tier = game.season?.tier ?? 'division2'
  const clubId = game.world?.clubs.find(c => c.id === 'player')?.squadKey ?? 'player'
  const beforeEval = evaluateClubFfp({
    players: game.roster,
    tier,
    seasonIndex,
    round: game.season.round,
    clubId,
    ffp: game.ffp,
    lineup: game.lineup,
  })
  const limit = targetLimit ?? beforeEval.capLimit
  if (beforeEval.totalCapHit <= limit) {
    return {
      ok: true,
      changed: 0,
      totalBefore: beforeEval.totalCapHit,
      totalAfter: beforeEval.totalCapHit,
      message: '当前注册计帽已处于目标红线内，无需压帽降卡。',
    }
  }
  const starterIds = new Set(game.lineup.starters.map(s => s.playerId))
  const benchIds = new Set(game.lineup.bench)
  const cards = game.cards ?? []
  const round = game.season.round

  // 排序：非首发、非替补优先降卡；同时跳过受近期 4 轮峰值限制（降了本轮立即仍按峰值算）以外仍有降幅空间的人。
  const priorityScore = (p: Player) => (starterIds.has(p.id) ? 200 : benchIds.has(p.id) ? 100 : 0)
  const candidates = [...game.roster]
    .filter(p => beforeEval.registeredIds.includes(p.id) && !isYouthTrainee(p))
    .sort((a, b) => priorityScore(a) - priorityScore(b) || caOf(b.attrs, b.positions.GK > 0) - caOf(a.attrs, a.positions.GK > 0))

  let changed = 0
  let currentTotal = beforeEval.totalCapHit
  for (const player of candidates) {
    if (currentTotal <= limit) break
    const gk = player.positions.GK > 0
    const curCa = caOf(player.attrs, gk)
    const lock = game.ffp?.cardCapLocks?.[player.id]
    if (lock && lock.untilRound > round) continue
    // 找一张同一球员更低 CA 的库存卡，或退回原始属性（version 0）
    const lowerCards = cards
      .filter(c => c.playerId === player.id && caOf(c.attrs, c.positions.GK > 0) < curCa - 1)
      .sort((a, b) => caOf(b.attrs, b.positions.GK > 0) - caOf(a.attrs, a.positions.GK > 0))
    const chosen = lowerCards[0]
    if (chosen) {
      player.attrs = { ...chosen.attrs }
      player.positions = { ...chosen.positions }
      if (chosen.detailedPositions) player.detailedPositions = { ...chosen.detailedPositions }
      player.skills = [...chosen.skills]
      if (chosen.skillTiers) player.skillTiers = { ...chosen.skillTiers }
      player.routeId = chosen.routeId
      player.equippedCardId = chosen.id
      player.version = chosen.version
      changed++
    } else if (curCa > caOf(player.baseAttrs ?? player.attrs, gk) + 1) {
      player.attrs = { ...(player.baseAttrs ?? player.attrs) }
      player.positions = { ...(player.basePositions ?? player.positions) }
      if (player.baseDetailedPositions) player.detailedPositions = { ...player.baseDetailedPositions }
      if (player.baseSkills) player.skills = [...player.baseSkills]
      if (player.baseSkillTiers) player.skillTiers = { ...player.baseSkillTiers }
      delete player.equippedCardId
      player.version = 0
      changed++
    } else {
      continue
    }
    const nextEval = evaluateClubFfp({
      players: game.roster,
      tier,
      seasonIndex,
      round,
      clubId,
      ffp: game.ffp,
      lineup: game.lineup,
    })
    currentTotal = nextEval.totalCapHit
  }
  return {
    ok: true,
    changed,
    totalBefore: beforeEval.totalCapHit,
    totalAfter: currentTotal,
    message: changed > 0
      ? `已调整 ${changed} 名球员配卡，预计注册计帽由 ${beforeEval.totalCapHit.toLocaleString()} 降至 ${currentTotal.toLocaleString()}`
      : '没有找到可降配的高 CA 球员卡',
  }
}

/**
 * 为 AI 俱乐部计算按 FFP 预算裁剪后的可装备属性（不销毁 `state.cards` 里的最强成品卡）：
 * - 核心与忠臣青训优先保留高卡；非忠臣替补/轮换在超帽时自动退回原始 CA 或控卡线。
 */
export function selectAIFfpCardPlan(input: {
  players: Player[]
  cardMap: Readonly<Record<string, { rating: number; attrs: Player['attrs']; skills?: Player['skills']; skillTiers?: Player['skillTiers']; routeId?: Player['routeId']; owner?: string }>>
  clubId: string
  tier: TierId
  seasonIndex: number
  round: number
  balance: number
  lineup?: Pick<Lineup, 'starters' | 'bench'>
  ffp?: FfpState
}): Map<string, 'keep' | 'base'> {
  const { players, clubId, tier, seasonIndex, round, balance, lineup, ffp } = input
  const plan = new Map<string, 'keep' | 'base'>()
  if (seasonIndex < FFP_START_SEASON || tier === 'division2') {
    for (const p of players) plan.set(p.id, 'keep')
    return plan
  }
  const softCap = FFP_SOFT_CAP[tier]
  // 冠联余额充裕且处于高投入争冠区间可上浮到 125%，否则严格卡在 100% 软帽内
  const budgetCap = tier === 'champions' && balance > 30_000_000 ? Math.round(softCap * 1.25) : softCap
  const evalCur = evaluateClubFfp({
    players,
    tier,
    seasonIndex,
    round,
    clubId,
    isAI: true,
    ffp,
    lineup,
  })
  for (const p of players) plan.set(p.id, 'keep')
  if (evalCur.totalCapHit <= budgetCap) return plan

  const starterIds = new Set(lineup?.starters.map(s => s.playerId) ?? [])
  const byId = new Map(evalCur.players.map(item => [item.playerId, item]))
  // 优先级低（替补 -> 次要主力、非忠臣、单人计帽最高）先下调到基础白卡属性
  const ordered = [...players]
    .filter(p => evalCur.registeredIds.includes(p.id))
    .sort((a, b) => {
      const ba = byId.get(a.id)!
      const bb = byId.get(b.id)!
      const sa = (starterIds.has(a.id) ? 2 : 0) + (ba.homegrownLoyaltyDiscount ? 3 : 0)
      const sb = (starterIds.has(b.id) ? 2 : 0) + (bb.homegrownLoyaltyDiscount ? 3 : 0)
      if (sa !== sb) return sa - sb
      return bb.capHit - ba.capHit
    })

  let simTotal = evalCur.totalCapHit
  for (const p of ordered) {
    if (simTotal <= budgetCap) break
    const gk = p.positions.GK > 0
    const baseCa = caOf(p.baseAttrs ?? p.attrs, gk)
    const curCa = caOf(p.attrs, gk)
    if (curCa <= baseCa + 5) continue
    const b = byId.get(p.id)!
    const baseCapHit = (p.contract?.wage ?? wageForPlayer(p)) + caPayroll(baseCa)
    const effectiveBaseHit = b.homegrownLoyaltyDiscount ? Math.round(baseCapHit * 0.5) : baseCapHit
    const saving = Math.max(0, b.capHit - effectiveBaseHit)
    if (saving <= 0) continue
    plan.set(p.id, 'base')
    simTotal -= saving
  }
  return plan
}
