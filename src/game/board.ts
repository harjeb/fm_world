/**
 * 俱乐部董事会系统（第 2 赛季起生效；休赛期提前发布下赛季三档目标与预算预览）。
 *
 * 核心设计：
 * 1. 赛季目标：联赛排名目标（70% 权重）+ 本级正式赛季杯赛目标（30% 权重），提供三档雄心可选
 *    （稳妥 safe / 基准推荐 expected / 野心 ambitious）；休赛期可预选，开季第 1–6 轮可最后确认或切换，
 *    第 6 轮结束（进入第 7 轮）后自动锁定。
 * 2. 独立预算拨款：每赛季开启时董事会独立发放「转会预算」与「设施预算」（均不混入俱乐部余额）。
 *    - 买人/竞拍优先扣除「转会预算」（不扣俱乐部余额），预算不足或用完时自动使用俱乐部自有余额补足；卖人收入 100% 归入俱乐部余额。
 *    - 升级设施优先扣除「设施预算」（不扣俱乐部余额），预算不足或用完时自动使用俱乐部自有余额补足，两者均与自有资金互不冲突。
 *    - 每轮有效工资帽严格生效：签约新援与加薪续约超帽均会拦截。
 * 3. 转会预算 ↔ 工资帽双向滑块：按 38:1（每赛季 38 轮）在转会预算与基础工资帽之间精确互转；
 *    滑块严格不与「设施预算」互通。
 * 4. 赛季末考核奖惩闭环：按综合完成度评定 S/A/B/C/D，更新董事会信任度（15–100）、发放 S/A 达标奖金，
 *    并直接缩放下赛季转会预算、设施预算与工资帽（未达目标下赛季预算明显削减）。
 */
import type {
  AITeam,
  BoardAmbition,
  BoardCupId,
  BoardCupStage,
  BoardEvaluation,
  BoardFocus,
  BoardGoalOption,
  BoardGrade,
  BoardOffseasonPreview,
  BoardSeasonMandate,
  BoardState,
  EconomyState,
  GameState,
  Player,
  SeasonState,
  TierId,
  WorldState,
} from './types.ts'
import type { SeasonCups } from './season-cups.ts'
import { lineupRating } from './club-rating.ts'
import { economyOf, facilityRoundIncome } from './economy.ts'
import { FFP_HEAVY_BOARD_TRUST_ROUNDS, FFP_START_SEASON, isFfpActive } from './ffp.ts'
import { MIN_SQUAD } from './squad.ts'
import { wageForPlayer, worldWageBill } from './wages.ts'
import { hasDualD1, shouldUseDualD1 } from './world.ts'
import { checkFacilityBudget, facilityBudgetAvailable, isBoardBudgetActive, spendFacilityBudget } from './board-budget.ts'
export { checkFacilityBudget, facilityBudgetAvailable, isBoardBudgetActive, spendFacilityBudget } from './board-budget.ts'

export const BOARD_INITIAL_CONFIDENCE = 60
export const BOARD_MIN_CONFIDENCE = 15
export const BOARD_MAX_CONFIDENCE = 100
/** 选择「野心档」所需的最低董事会信任度。 */
export const BOARD_AMBITIOUS_MIN_CONFIDENCE = 45
/** 信任危机阈值（低于此值时停发下赛季全部独立转会与设施预算）。 */
export const BOARD_CRISIS_CONFIDENCE = 40
/** 转会预算 ↔ 每轮工资帽滑块换算比率：1 赛季 38 轮联赛。 */
export const BOARD_WAGE_SLIDER_ROUNDS = 38
/** 开季后允许确认/调整目标档位的最大轮次（第 1–6 轮可调，第 6 轮结束进入第 7 轮后锁定）。 */
export const BOARD_CHOICE_MAX_ROUND = 6
/** 球迷商店 + 赞助商每轮收入的 30% 折算为额外商业工资帽空间。 */
export const BOARD_COMMERCIAL_WAGE_SHARE = 0.30
const BOARD_HISTORY_LIMIT = 20

export const BOARD_AMBITION_ORDER: readonly BoardAmbition[] = ['safe', 'expected', 'ambitious']
export const BOARD_FOCUS_ORDER: readonly BoardFocus[] = ['balanced', 'league', 'cup']

export const BOARD_FOCUS_META: Record<BoardFocus, {
  label: string
  shortLabel: string
  tagline: string
  leagueWeight: number
  cupWeight: number
  cupBonusMul: number
}> = {
  balanced: {
    label: '均衡考核',
    shortLabel: '均衡 70/30',
    tagline: '默认标准：联赛 70% + 本级杯赛 30%，星联杯按标准系数荣誉加分',
    leagueWeight: 0.70,
    cupWeight: 0.30,
    cupBonusMul: 1.00,
  },
  league: {
    label: '联赛优先',
    shortLabel: '联赛 85/15',
    tagline: '重心放在联赛排位：联赛权重提至 85%、本级杯赛降至 15%（星联杯与无要求杯赛加分 ×0.80）',
    leagueWeight: 0.85,
    cupWeight: 0.15,
    cupBonusMul: 0.80,
  },
  cup: {
    label: '杯赛优先',
    shortLabel: '杯赛 50/50',
    tagline: '重心倾注杯赛争冠：本级杯赛权重提至 50%、联赛降至 50%（星联杯与无要求杯赛加分 ×1.25）',
    leagueWeight: 0.50,
    cupWeight: 0.50,
    cupBonusMul: 1.25,
  },
}

export const BOARD_AMBITION_META: Record<BoardAmbition, {
  label: string
  tagline: string
  budgetMul: number
  wageMul: number
  bonusMul: number
}> = {
  safe: {
    label: '稳妥档',
    tagline: '目标更宽松、保级/稳步发育优先，预算与工资帽略收缩',
    budgetMul: 0.85,
    wageMul: 0.90,
    bonusMul: 0.75,
  },
  expected: {
    label: '基准档',
    tagline: '匹配球队当前战力的董事会推荐方案，预算与风险均衡',
    budgetMul: 1.00,
    wageMul: 1.00,
    bonusMul: 1.00,
  },
  ambitious: {
    label: '野心档',
    tagline: '承诺更高联赛与杯赛目标，换取高额预算与丰厚奖金（失利扣更多信任度）',
    budgetMul: 1.25,
    wageMul: 1.12,
    bonusMul: 1.50,
  },
}

export const BOARD_TIER_BASE: Record<TierId, {
  transferGrant: number
  facilityGrant: number
  wageCap: number
  meetBonus: number
  exceedBonus: number
  cupId: BoardCupId
}> = {
  division2: {
    transferGrant: 1_200_000,
    facilityGrant: 300_000,
    wageCap: 55_000,
    meetBonus: 200_000,
    exceedBonus: 450_000,
    cupId: 'community',
  },
  division1: {
    transferGrant: 4_500_000,
    facilityGrant: 1_000_000,
    wageCap: 110_000,
    meetBonus: 800_000,
    exceedBonus: 1_800_000,
    cupId: 'league',
  },
  champions: {
    transferGrant: 14_000_000,
    facilityGrant: 2_500_000,
    wageCap: 240_000,
    meetBonus: 2_500_000,
    exceedBonus: 5_500_000,
    cupId: 'champions',
  },
}

export const BOARD_CUP_LABELS: Record<BoardCupId, string> = {
  community: '社区杯',
  league: '联盟杯',
  champions: '冠军杯',
}

/**
 * 星联杯（跨级杯）荣誉加分表（仅加分不扣分）：
 * - 冠联全员参赛，小组出局不白送分，淘汰赛 16 强起逐档加分，夺冠 +0.40；
 * - 精英/先锋获得星联杯席位及下克上晋级难度更高，同阶段享受更高荣誉加分；
 * - 即使在降级（leagueScore = 0）且本级杯赛夺冠的极端情景下，合计得分仍 < 0.90，守住降级不可评 A/S 的底线。
 */
export const BOARD_CROSS_CUP_BONUS: Record<TierId, Record<BoardCupStage, number>> = {
  champions: { none: 0, qualified: 0, r16: 0.04, qf: 0.08, sf: 0.16, final: 0.26, champion: 0.40 },
  division1: { none: 0, qualified: 0.03, r16: 0.08, qf: 0.14, sf: 0.22, final: 0.32, champion: 0.45 },
  division2: { none: 0, qualified: 0.05, r16: 0.12, qf: 0.20, sf: 0.28, final: 0.38, champion: 0.50 },
}

export function crossCupScoreBonus(tier: TierId, stage: BoardCupStage): number {
  return (BOARD_CROSS_CUP_BONUS[tier] ?? BOARD_CROSS_CUP_BONUS.division2)[stage] ?? 0
}

export const BOARD_CUP_STAGE_RANK: Record<BoardCupStage, number> = {
  none: 0,
  qualified: 1,
  r16: 2,
  qf: 3,
  sf: 4,
  final: 5,
  champion: 6,
}

export const BOARD_CUP_STAGE_LABELS: Record<BoardCupStage, string> = {
  none: '无硬性要求',
  qualified: '获得参赛资格',
  r16: '打进 16 强',
  qf: '打进 8 强',
  sf: '打进 4 强',
  final: '晋级决赛',
  champion: '夺得冠军',
}

/** 杯赛实际进度/最终战绩文案（区分目标「无硬性要求」与实际「未参赛」）。 */
export const BOARD_CUP_ACTUAL_STAGE_LABELS: Record<BoardCupStage, string> = {
  ...BOARD_CUP_STAGE_LABELS,
  none: '未参赛',
}

export const BOARD_GRADE_META: Record<BoardGrade, { label: string; tone: 'gold' | 'good' | 'info' | 'warn' | 'bad' }> = {
  S: { label: 'S · 大超预期', tone: 'gold' },
  A: { label: 'A · 达成目标', tone: 'good' },
  B: { label: 'B · 基本及格', tone: 'info' },
  C: { label: 'C · 未达目标', tone: 'warn' },
  D: { label: 'D · 严重失职', tone: 'bad' },
}

const GRADE_BUDGET_MUL: Record<BoardGrade, number> = {
  S: 1.06,
  A: 1.00,
  B: 0.90,
  C: 0.70,
  D: 0.50,
}

const GRADE_WAGE_MUL: Record<BoardGrade, number> = {
  S: 1.04,
  A: 1.00,
  B: 0.95,
  C: 0.84,
  D: 0.72,
}

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value))
const roundThousand = (value: number): number => Math.max(0, Math.round(value / 1000) * 1000)
const roundFifty = (value: number): number => Math.max(0, Math.round(value / 50) * 50)

export function isBoardAmbition(value: unknown): value is BoardAmbition {
  return value === 'safe' || value === 'expected' || value === 'ambitious'
}

export function isBoardFocus(value: unknown): value is BoardFocus {
  return value === 'balanced' || value === 'league' || value === 'cup'
}

export function resolveBoardFocus(focus?: BoardFocus): BoardFocus {
  return isBoardFocus(focus) ? focus : 'balanced'
}

export function effectiveCrossCupBonus(tier: TierId, stage: BoardCupStage, focus?: BoardFocus): number {
  const base = crossCupScoreBonus(tier, stage)
  if (base <= 0) return 0
  return Math.round(base * BOARD_FOCUS_META[resolveBoardFocus(focus)].cupBonusMul * 1000) / 1000
}

/** 获取或初始化董事会状态（不自动激活第 1 赛季预算限制，保证旧档与首赛季零侵入）。 */
export function ensureBoard(game: GameState): BoardState {
  if (!game.board || typeof game.board !== 'object') {
    game.board = {
      version: 1,
      confidence: BOARD_INITIAL_CONFIDENCE,
      history: [],
    }
  } else {
    if (game.board.version !== 1) game.board.version = 1
    if (!Number.isFinite(game.board.confidence)) game.board.confidence = BOARD_INITIAL_CONFIDENCE
    // 读档不削减已有高信任度；常规考核仍按原有上限结算。
    if (game.board.confidence <= BOARD_MAX_CONFIDENCE) {
      game.board.confidence = Math.max(BOARD_MIN_CONFIDENCE, Math.round(game.board.confidence))
    }
    if (!Array.isArray(game.board.history)) game.board.history = []
  }
  return game.board
}

export function isBoardTrustCrisis(confidence: number): boolean {
  return confidence < BOARD_CRISIS_CONFIDENCE
}

/**
 * 校验是否锁定「野心档」：
 * - 董事会信任度低于 45；或
 * - 上季考核评级为 C / D。
 */
export function ambitiousLockReason(confidence: number, lastGrade?: BoardGrade): string | null {
  const lowConf = confidence < BOARD_AMBITIOUS_MIN_CONFIDENCE
  const poorGrade = lastGrade === 'C' || lastGrade === 'D'
  if (!lowConf && !poorGrade) return null
  if (lowConf && poorGrade) {
    return `信任度低于 ${BOARD_AMBITIOUS_MIN_CONFIDENCE}（当前 ${Math.round(confidence)}）且上季考核为 ${lastGrade} 级，「野心档」已锁定`
  }
  if (lowConf) {
    return `信任度低于 ${BOARD_AMBITIOUS_MIN_CONFIDENCE}（当前 ${Math.round(confidence)}），「野心档」已锁定`
  }
  return `上季考核为 ${lastGrade} 级，「野心档」已锁定（需恢复至 B 级及以上）`
}

export function isAmbitiousAllowed(confidence: number, lastGrade?: BoardGrade): boolean {
  return ambitiousLockReason(confidence, lastGrade) === null
}

/** 信任度 + 上季评级决定的下赛季转会/设施预算系数（信任危机 <40 时为 0，其余 0.30× – 1.40×）。 */
export function confidenceBudgetMultiplier(confidence: number, lastGrade?: BoardGrade): number {
  const c = clamp(confidence, BOARD_MIN_CONFIDENCE, BOARD_MAX_CONFIDENCE)
  if (c < BOARD_CRISIS_CONFIDENCE) return 0
  // confidence=60 -> 1.00; 100 -> 1.32; 40 -> 0.70
  const confFactor = c >= BOARD_INITIAL_CONFIDENCE
    ? 1 + (c - BOARD_INITIAL_CONFIDENCE) * 0.008
    : 1 + (c - BOARD_INITIAL_CONFIDENCE) * 0.015
  const gradeFactor = lastGrade ? GRADE_BUDGET_MUL[lastGrade] : 1
  return Math.round(clamp(confFactor * gradeFactor, 0.30, 1.40) * 1000) / 1000
}

/** 信任度 + 上季评级决定的下赛季基础工资帽系数（0.60× – 1.25×）。 */
export function confidenceWageCapMultiplier(confidence: number, lastGrade?: BoardGrade): number {
  const c = clamp(confidence, BOARD_MIN_CONFIDENCE, BOARD_MAX_CONFIDENCE)
  // confidence=60 -> 1.00; 100 -> 1.20; 15 -> 0.64
  const confFactor = c >= BOARD_INITIAL_CONFIDENCE
    ? 1 + (c - BOARD_INITIAL_CONFIDENCE) * 0.005
    : 1 + (c - BOARD_INITIAL_CONFIDENCE) * 0.008
  const gradeFactor = lastGrade ? GRADE_WAGE_MUL[lastGrade] : 1
  return Math.round(clamp(confFactor * gradeFactor, 0.60, 1.25) * 1000) / 1000
}

/** 卖人收入回流至转会预算的比例：信任度 <40 为 50%，40–74 为 75%，>=75 为 85%。 */
export function transferRetentionRate(confidence: number): number {
  if (confidence >= 75) return 0.85
  if (confidence >= 40) return 0.75
  return 0.50
}

/** 球迷商店与赞助商每轮收入的 30% 转化为额外工资帽空间。 */
export function boardCommercialWageBonus(economy: EconomyState): number {
  const commercial = facilityRoundIncome(economy, 'shop') + facilityRoundIncome(economy, 'sponsor')
  return Math.round(commercial * BOARD_COMMERCIAL_WAGE_SHARE)
}

/** 第 5 赛季起全级别联赛（冠联 / 精英 / 先锋）薪资帽统一由 FFP 接管，不再使用旧董事会硬工资帽拦截。 */
export function isBoardWageCapReplacedByFfp(game: Pick<GameState, 'season' | 'world'>): boolean {
  const seasonIndex = game.world?.seasonIndex ?? game.season?.index ?? 1
  const tier = game.season?.tier ?? 'division2'
  return isFfpActive(seasonIndex, tier)
}

export function capturePreFfpWages(game: GameState) {
  if (game.season.index !== FFP_START_SEASON - 1) return undefined
  return { cap: boardEffectiveWageCap(game), wageBill: worldWageBill(game) }
}

/** 当前有效每轮工资帽（基础工资帽 + 商业分成加成）；非激活赛季或已由 FFP 统一接管（S5 起全级别）时返回 null。 */
export function boardEffectiveWageCap(game: GameState): number | null {
  if (!isBoardBudgetActive(game) || isBoardWageCapReplacedByFfp(game)) return null
  const mandate = game.board!.current!
  const economy = economyOf(game)
  return mandate.wageCap + boardCommercialWageBonus(economy)
}

/** 赛季是否仍处于开季目标确认/切换窗口（第 1–6 轮且未锁定且未结束）。 */
export function canSwitchCurrentBoardAmbition(game: Pick<GameState, 'board' | 'season'>): boolean {
  if (!isBoardBudgetActive(game)) return false
  const mandate = game.board!.current!
  if (mandate.locked || game.season?.finished) return false
  const round = game.season?.round ?? 1
  return round <= BOARD_CHOICE_MAX_ROUND
}

/** 第 6 轮结束（推进至第 7 轮）或赛季结束时自动锁定当季目标档位。 */
export function syncBoardLockState(game: Pick<GameState, 'board' | 'season'>): boolean {
  if (!isBoardBudgetActive(game)) return false
  const mandate = game.board!.current!
  if (!mandate.locked && ((game.season?.round ?? 1) > BOARD_CHOICE_MAX_ROUND || game.season?.finished)) {
    mandate.locked = true
    delete mandate.previewTargetBeforeRoll
    return true
  }
  return false
}

/* ---------- 预算与工资帽校验 & 记账 ---------- */

export function transferBudgetAvailable(game: Pick<GameState, 'board' | 'season'>): number {
  if (!isBoardBudgetActive(game)) return 0
  return Math.max(0, game.board!.current!.transferBudget)
}

/** 董事会转会预算 + 俱乐部自有余额合计（扣除领先竞拍占用资金），用于买人、周薪、分期、教练组与球探等支出。 */
export function availableClubOperatingFunds(
  game: Pick<GameState, 'board' | 'season' | 'economy'>,
  committedAuctions = 0,
): number {
  const balance = game.economy?.balance ?? economyOf(game as GameState).balance
  return Math.max(0, transferBudgetAvailable(game) + Math.max(0, balance) - Math.max(0, committedAuctions))
}

/**
 * 校验转会买人/竞拍及合同类支出资金是否充足：
 * 董事会转会预算为独立专用池（与俱乐部余额互不冲突），优先扣除转会预算，不足或用完时自动使用俱乐部余额补足。
 */
export function checkTransferBudget(
  game: Pick<GameState, 'board' | 'season' | 'economy'>,
  amount: number,
  committedAuctions = 0,
  extraFee = 0,
): { ok: true; fromBudget: number; fromBalance: number } | { ok: false; error: string } {
  const availBudget = transferBudgetAvailable(game)
  const balance = Math.max(0, game.economy?.balance ?? economyOf(game as GameState).balance)
  const committed = Math.max(0, committedAuctions)
  const fee = Math.max(0, extraFee)
  const needed = Math.max(0, amount) + fee
  const totalAvailable = availBudget + balance - committed
  if (totalAvailable < needed) {
    const feeNote = fee > 0 ? `（含跟价手续费 ${fee.toLocaleString()}）` : ''
    const extra = committed > 0 ? `：其他领先竞拍已占用 ${committed.toLocaleString()}` : ''
    const label = availBudget > 0 ? '转会预算与余额合计不足' : '余额不足'
    return { ok: false, error: `${label}${feeNote}${extra}` }
  }
  const usableBudget = Math.max(0, availBudget - committed)
  const fromBudget = Math.min(usableBudget, Math.max(0, amount))
  return { ok: true, fromBudget, fromBalance: Math.max(0, amount) - fromBudget }
}

export function spendTransferBudget(game: Pick<GameState, 'board' | 'season'>, amount: number): void {
  if (!isBoardBudgetActive(game)) return
  const mandate = game.board!.current!
  mandate.transferBudget = Math.max(0, mandate.transferBudget - Math.max(0, Math.round(amount)))
}

/** 买人、周薪、转会分期、教练组合同、球探等扣款：优先消耗独立转会预算（不扣余额），不足或用完时自动从俱乐部余额扣除差额。 */
export function spendTransferFunds(
  game: Pick<GameState, 'board' | 'season' | 'economy'>,
  amount: number,
): { fromBudget: number; fromBalance: number } {
  const cost = Math.max(0, Math.round(amount))
  const availBudget = transferBudgetAvailable(game)
  const fromBudget = Math.min(availBudget, cost)
  const fromBalance = cost - fromBudget
  if (fromBudget > 0) spendTransferBudget(game, fromBudget)
  if (fromBalance > 0) (game.economy ?? economyOf(game as GameState)).balance -= fromBalance
  return { fromBudget, fromBalance }
}

/** 卖人收入已 100% 归入俱乐部自有余额（与独立转会预算池解耦，不再重复叠加，防止刷钱）。 */
export function creditTransferSale(_game: GameState, _proceeds: number): number {
  return 0
}

/** 按已知每轮薪资校验签约后的工资帽；青训球员或阵容不足最低人数时豁免。 */
export function checkWageCapForAmount(
  game: GameState,
  incomingWage: number,
  exempt = false,
): { ok: true } | { ok: false; error: string } {
  const cap = boardEffectiveWageCap(game)
  if (cap === null) return { ok: true }
  if (exempt || game.roster.length < MIN_SQUAD) return { ok: true }
  const currentBill = worldWageBill(game)
  const projected = currentBill + incomingWage
  if (projected > cap) {
    return {
      ok: false,
      error: `超出每轮工资帽：签约后全队工资 ${projected.toLocaleString()}/轮（现 ${currentBill.toLocaleString()} + 新援 ${incomingWage.toLocaleString()}），高于有效工资帽 ${cap.toLocaleString()}/轮。请在「董事会」用预算滑块提高工资帽，或出售/解约高薪球员`,
    }
  }
  return { ok: true }
}

/** 签约新援前的每轮工资帽校验；青训球员或阵容不足最低人数时豁免。 */
export function checkWageCapForSigning(
  game: GameState,
  player: Pick<Player, 'attrs' | 'baseAttrs' | 'positions' | 'basePositions' | 'youthOrigin' | 'starKey'>,
): { ok: true } | { ok: false; error: string } {
  return checkWageCapForAmount(game, wageForPlayer(player as Player), !!player.youthOrigin)
}

/** 续约涨薪前的工资帽校验；未涨薪时放行。 */
export function checkWageCapForRenewal(
  game: GameState,
  playerId: string,
  nextWage: number,
): { ok: true } | { ok: false; error: string } {
  const cap = boardEffectiveWageCap(game)
  if (cap === null) return { ok: true }
  const player = game.roster.find((item) => item.id === playerId)
  if (!player) return { ok: true }
  const oldWage = player.contract?.wage ?? 0
  const delta = nextWage - oldWage
  if (delta <= 0) return { ok: true }
  const currentBill = worldWageBill(game)
  const projected = currentBill + delta
  if (projected > cap) {
    return {
      ok: false,
      error: `续约后超出工资帽：预计每轮工资 ${projected.toLocaleString()}（+${delta.toLocaleString()}），高于有效工资帽 ${cap.toLocaleString()}。请先在「董事会」用预算滑块上调工资帽或腾出薪资空间`,
    }
  }
  return { ok: true }
}

/* ---------- 战力排位、杯赛战绩与目标方案生成 ---------- */

function targetPairForRank(tier: TierId, powerRank: number, totalClubs: number): Record<BoardAmbition, { leagueTarget: number; cupTarget: BoardCupStage }> {
  const total = Math.max(2, totalClubs)
  // 不把 19–20 等垫底名次作为可选目标（20 队联赛最松止步于前 17 名保级线）。
  const cap = total >= 6 ? Math.max(3, total - 3) : Math.max(1, total - 1)
  // 按 20 队标准联赛映射相对排位（兼容任意分区规模），保证 RANK 越低要求越宽松、且三档严格递进。
  const rank20 = total === 20
    ? clamp(Math.round(powerRank), 1, 20)
    : clamp(1 + Math.round(((clamp(powerRank, 1, total) - 1) / Math.max(1, total - 1)) * 19), 1, 20)
  const scaleTarget = (target20: number): number => {
    if (total === 20) return clamp(target20, 1, cap)
    return clamp(Math.max(1, Math.round((target20 / 20) * total)), 1, cap)
  }
  const buildTargets = (
    amb20: number,
    exp20: number,
    safe20: number,
    ambCup: BoardCupStage,
    expCup: BoardCupStage,
    safeCup: BoardCupStage,
  ): Record<BoardAmbition, { leagueTarget: number; cupTarget: BoardCupStage }> => {
    const safe = scaleTarget(safe20)
    const expected = clamp(scaleTarget(exp20), 1, Math.max(1, safe - 1))
    const ambitious = clamp(scaleTarget(amb20), 1, Math.max(1, expected - 1))
    return {
      safe: { leagueTarget: safe, cupTarget: safeCup },
      expected: { leagueTarget: expected, cupTarget: expCup },
      ambitious: { leagueTarget: ambitious, cupTarget: ambCup },
    }
  }
  const d2 = tier === 'division2'

  // 按战力排位平滑映射并保留容错（20 队基准）：
  // - 稳妥档比当前战力排位多给 5 名容错（如第 6 名→前 11，保级线前 17 封顶）；
  // - 基准档比当前战力排位多给 2 名容错（第 1 名→前 3，第 6 名→前 8，最松止步前 15）；
  // - 野心档要求高于当前战力 2 名（第 1–3 名→第 1，第 6 名→前 4，最松止步前 12）。
  const safe20 = clamp(rank20 + 5, 6, 17)
  const exp20 = clamp(rank20 + 2, 3, 15)
  const amb20 = clamp(rank20 - 2, 1, 12)
  if (rank20 <= 3) return buildTargets(amb20, exp20, safe20, 'final', 'sf', 'qf')
  if (rank20 <= 6) return buildTargets(amb20, exp20, safe20, 'sf', 'qf', d2 ? 'qualified' : 'r16')
  if (rank20 <= 12) return buildTargets(amb20, exp20, safe20, 'qf', 'r16', d2 ? 'none' : 'qualified')
  return buildTargets(amb20, exp20, safe20, d2 ? 'qualified' : 'r16', d2 ? 'none' : 'qualified', 'none')
}

/**
 * 根据本队 RANK 与对手 RANK 分布估算有效战力排位（1 = 绝对最强，totalClubs = 最弱）：
 * 1. ±3%（至少 80 分）内的对手视作同档势均力敌，按中位分摊，避免仅领先十几分 RANK 就被直接归为第 1；
 * 2. 若本队 RANK 落后分区领头羊超过 15%，不强行划入第 1–6 争冠组（第一/前三/前六）。
 */
export function effectivePowerRankFromRatings(
  myRating: number,
  opponentRatings: readonly number[],
  totalClubs: number,
): number {
  const total = Math.max(2, totalClubs)
  const count = opponentRatings.length
  if (count === 0) return 1
  const peerBand = Math.max(80, myRating * 0.03)
  let clearlyStronger = 0
  let peers = 0
  let topRating = myRating
  for (const rating of opponentRatings) {
    if (rating > topRating) topRating = rating
    if (rating > myRating + peerBand) clearlyStronger += 1
    else if (rating >= myRating - peerBand) peers += 1
  }
  const rawEffective = 1 + clearlyStronger + Math.floor(peers / 2)
  const scaled = count === total - 1
    ? rawEffective
    : 1 + Math.round(((rawEffective - 1) / count) * (total - 1))
  let rank = clamp(scaled, 1, total)
  if (topRating > 0 && myRating < topRating * 0.85 && rank <= 6 && total >= 8) {
    rank = 7
  }
  return rank
}

/** 按联赛级别、一阵战力排位、信任度与上季考核评级生成三档董事会目标与预算方案。 */
export function buildBoardGoalOptions(
  tier: TierId,
  powerRank: number,
  totalClubs: number,
  confidence: number,
  lastGrade?: BoardGrade,
): BoardGoalOption[] {
  const base = BOARD_TIER_BASE[tier] ?? BOARD_TIER_BASE.division2
  const budgetMul = confidenceBudgetMultiplier(confidence, lastGrade)
  const wageMul = confidenceWageCapMultiplier(confidence, lastGrade)
  const targets = targetPairForRank(tier, clamp(powerRank, 1, Math.max(1, totalClubs)), Math.max(2, totalClubs))

  return BOARD_AMBITION_ORDER.map((ambition) => {
    const meta = BOARD_AMBITION_META[ambition]
    return {
      ambition,
      label: meta.label,
      leagueTarget: targets[ambition].leagueTarget,
      cupId: base.cupId,
      cupTarget: targets[ambition].cupTarget,
      transferGrant: roundThousand(base.transferGrant * budgetMul * meta.budgetMul),
      facilityGrant: roundThousand(base.facilityGrant * budgetMul * meta.budgetMul),
      wageCap: roundFifty(base.wageCap * wageMul * meta.wageMul),
      meetBonus: roundThousand(base.meetBonus * meta.bonusMul),
      exceedBonus: roundThousand(base.exceedBonus * meta.bonusMul),
    }
  })
}

/** 董事会旧问题补偿：仅免除第 2 赛季考核产生的「下季预算倍率」惩罚（只此一次）。 */
export const BOARD_MULTIPLIER_WAIVER_SEASON = 2

/**
 * 一次性免除董事会旧问题造成的「下季预算倍率」惩罚：
 * - 第 2 赛季考核记录里低于 100% 的倍率改按 100% 记录并打上免罚标记（原倍率另存，界面显示绿色 100% 与说明）；
 * - 若当前赛季董事会预算正是按该倍率发放，则把转会 / 设施预算按 100% 倍率补足（只补不扣，工资帽不动）。
 * 幂等：已免罚、倍率本就不低于 100% 的记录不会再动。返回是否有改动。
 */
export function waiveBoardBudgetMultiplierPenalty(game: GameState): boolean {
  const board = game.board
  if (!board || !Array.isArray(board.history)) return false
  const entry = board.history.find((item) => item.seasonIndex === BOARD_MULTIPLIER_WAIVER_SEASON)
  if (!entry || entry.budgetMultiplierWaived || !(entry.nextBudgetMultiplier < 1)) return false

  entry.originalBudgetMultiplier = entry.nextBudgetMultiplier
  entry.nextBudgetMultiplier = 1
  entry.budgetMultiplierWaived = true
  entry.summary = entry.summary
    .replace(/下季预算倍率 \d+%/, '下季预算倍率 100%（免罚）')
    .replace('信任危机停发下季独立预算', '下季预算倍率 100%（免罚）')

  const mandate = board.current
  if (mandate && mandate.seasonIndex === entry.seasonIndex + 1) {
    const full = buildBoardGoalOptions(mandate.tier, mandate.powerRank, mandate.totalClubs, BOARD_INITIAL_CONFIDENCE)
    const mine = full.find((option) => option.ambition === mandate.ambition)
    if (mine) {
      const transferDelta = Math.max(0, mine.transferGrant - mandate.initialTransferBudget)
      const facilityDelta = Math.max(0, mine.facilityGrant - mandate.initialFacilityBudget)
      mandate.initialTransferBudget += transferDelta
      mandate.transferBudget += transferDelta
      mandate.initialFacilityBudget += facilityDelta
      mandate.facilityBudget += facilityDelta
    }
    for (const option of mandate.options ?? []) {
      const target = full.find((item) => item.ambition === option.ambition)
      if (!target) continue
      option.transferGrant = Math.max(option.transferGrant, target.transferGrant)
      option.facilityGrant = Math.max(option.facilityGrant, target.facilityGrant)
    }
  }
  return true
}

/** 估算玩家球队在目标级别分区的一阵战力排位（1 = 最强）与当前球队 RANK。 */
export function estimateDivisionPowerRank(
  game: Pick<GameState, 'roster' | 'lineup' | 'cards' | 'aiTeams' | 'season' | 'world'>,
  tierOverride?: TierId,
  teamsById?: Record<string, AITeam>,
  ratingsById?: Readonly<Record<string, number>>,
): { powerRank: number; totalClubs: number; teamRating: number } {
  const myRating = game.roster?.length && game.lineup
    ? lineupRating(game.roster, game.lineup, game.cards)
    : 0
  const teamRating = Math.round(myRating)
  const world = game.world
  const currentTier = game.season?.tier ?? 'division2'
  const targetTier = tierOverride ?? currentTier
  const ratingOfOpponent = (id: string): number | null => {
    const override = ratingsById?.[id]
    if (typeof override === 'number' && Number.isFinite(override) && override > 0) return override
    const team = teamsById?.[id]
    if (team?.players?.length && team.lineup) return lineupRating(team.players, team.lineup)
    return null
  }

  // 1. 优先与目标级别的真实阵容对比（新赛季已建分区时最准确；若 world.divisions 已裁剪则回退 game.season.clubIds）
  if (teamsById || ratingsById) {
    const myClub = world?.clubs.find((club) => club.id === 'player')
    const myRealId = myClub?.squadKey ?? 'player'
    const ownDivision = world?.divisions?.find(
      (item) => item.tier === targetTier && item.clubIds?.some((id) => id === 'player' || id === myRealId),
    )
    const ownIds = ownDivision?.clubIds?.length
      ? ownDivision.clubIds
      : (targetTier === currentTier ? (game.season?.clubIds ?? []) : [])
    if (ownIds.length >= 2) {
      const opponentRatings: number[] = []
      let foundSelf = false
      for (const id of ownIds) {
        if (id === 'player' || id === myRealId) {
          foundSelf = true
        } else {
          const r = ratingOfOpponent(id)
          if (r !== null) opponentRatings.push(r)
        }
      }
      if (foundSelf && opponentRatings.length >= 1) {
        const powerRank = effectivePowerRankFromRatings(myRating, opponentRatings, ownIds.length)
        return { powerRank, totalClubs: ownIds.length, teamRating }
      }
    }

    // 1b. 跨级预览（如休赛期升班马预览精英/冠联，或降级预览下级联赛）：
    // 玩家尚未编入目标级别分区时，拿玩家真实一阵战力直接对比目标级别现有全部球队，
    // 再按目标分区规模映射到 1..totalClubs，避免硬编码兜底导致休赛期预览与开季目标严重脱节。
    const targetDivisions = world?.divisions?.filter((item) => item.tier === targetTier && (item.clubIds?.length ?? 0) >= 2) ?? []
    const targetClubIds = targetDivisions.length
      ? [...new Set(targetDivisions.flatMap((d) => d.clubIds ?? []))]
      : (world?.clubs.filter((club) => club.tier === targetTier).map((club) => club.squadKey ?? club.id) ?? [])
    const opponentRatings: number[] = []
    for (const id of targetClubIds) {
      if (id === 'player' || id === myRealId) continue
      const r = ratingOfOpponent(id)
      if (r !== null) opponentRatings.push(r)
    }
    if (opponentRatings.length >= 1) {
      const avgDivSize = targetDivisions.length
        ? Math.round(targetDivisions.reduce((sum, d) => sum + (d.clubIds?.length ?? 20), 0) / targetDivisions.length)
        : Math.max(2, Math.min(20, opponentRatings.length + 1))
      const totalClubs = Math.max(2, avgDivSize)
      const projectedRank = effectivePowerRankFromRatings(myRating, opponentRatings, totalClubs)
      return { powerRank: projectedRank, totalClubs, teamRating }
    }
  }

  // 2. 回退使用本分区当前 aiTeams（单机或休赛期同级对比）
  const sameTier = !tierOverride || tierOverride === currentTier
  if (sameTier && game.aiTeams?.length) {
    const opponentRatings = game.aiTeams.map((team) => lineupRating(team.players, team.lineup))
    const totalClubs = opponentRatings.length + 1
    const powerRank = effectivePowerRankFromRatings(myRating, opponentRatings, totalClubs)
    return { powerRank, totalClubs, teamRating }
  }

  // 3. 无对手阵容数据时的跨级兜底（如单机休赛期尚未生成目标级别球队）：新升班马保守排在下游，新降班马排在上游
  const order: Record<TierId, number> = { division2: 1, division1: 2, champions: 3 }
  if (order[targetTier] > order[currentTier]) return { powerRank: 16, totalClubs: 20, teamRating }
  if (order[targetTier] < order[currentTier]) return { powerRank: 4, totalClubs: 20, teamRating }
  return { powerRank: 10, totalClubs: 20, teamRating }
}

function promotionTargetTierOf(stayTier: TierId): TierId | undefined {
  return stayTier === 'division2' ? 'division1' : stayTier === 'division1' ? 'champions' : undefined
}

/** 推算俱乐部在常规赛结束后下赛季将身处的联赛级别及是否已最终锁定。 */
export function projectNextSeasonTier(
  game: Pick<GameState, 'season' | 'world'>,
  clubId?: string,
): { tier: TierId; confirmed: boolean } {
  const currentTier: TierId = game.season?.tier ?? 'division2'
  const finish = game.season?.playerFinish
    ?? (() => {
      const idx = (game.season?.table ?? []).findIndex((row) => row.teamId === 'player' || (clubId && row.teamId === clubId))
      return idx >= 0 ? idx + 1 : null
    })()
  const total = game.season?.table?.length ?? 20
  if (!game.season?.finished || !finish) {
    return { tier: currentTier, confirmed: false }
  }

  if (currentTier === 'champions') {
    return { tier: finish > total - 3 ? 'division1' : 'champions', confirmed: true }
  }
  if (currentTier === 'division1') {
    const dualD1 = game.world ? hasDualD1(game.world) : false
    if (!dualD1) {
      if (finish <= 3) return { tier: 'champions', confirmed: true }
      if (finish > total - 3) return { tier: 'division2', confirmed: true }
      return { tier: 'division1', confirmed: true }
    }
    if (finish === 1) return { tier: 'champions', confirmed: true }
    if (finish === 2) {
      const ownSet = new Set<string>(['player', ...(clubId ? [clubId] : [])])
      const sk = game.world?.clubs.find((c) => c.id === 'player')?.squadKey
      if (sk) ownSet.add(sk)
      const d1PromoCup = game.world?.seasonCups?.seasonIndex === game.season.index
        ? game.world.seasonCups.cups.find((cup) => cup.id === 'd1-promotion')
        : undefined
      if (d1PromoCup) {
        if (d1PromoCup.promotedIds?.some((id) => ownSet.has(id)) || (d1PromoCup.championId && ownSet.has(d1PromoCup.championId))) {
          return { tier: 'champions', confirmed: true }
        }
        if (d1PromoCup.championId) {
          return { tier: 'division1', confirmed: true }
        }
        return { tier: 'division1', confirmed: false }
      }
      const d1Playoff = game.world?.promotionPlayoff?.seasonIndex === game.season.index
        ? game.world.promotionPlayoff.d1Playoff
        : undefined
      if (d1Playoff?.finished) {
        return {
          tier: d1Playoff.winnerId && ownSet.has(d1Playoff.winnerId) ? 'champions' : 'division1',
          confirmed: true,
        }
      }
      return { tier: 'division1', confirmed: false }
    }
    if (finish > total - 3) return { tier: 'division2', confirmed: true }
    return { tier: 'division1', confirmed: true }
  }

  const maxPromoRank = game.world && shouldUseDualD1(game.world) ? 4 : 3
  if (finish > maxPromoRank) return { tier: 'division2', confirmed: true }

  const ids = new Set<string>(['player'])
  if (clubId) ids.add(clubId)
  const squadKey = game.world?.clubs.find((club) => club.id === 'player')?.squadKey
  if (squadKey) ids.add(squadKey)

  const promoCup = game.world?.seasonCups?.seasonIndex === game.season.index
    ? game.world.seasonCups.cups.find((cup) => cup.id === 'promotion')
    : undefined
  if (promoCup) {
    if (promoCup.promotedIds?.some((id) => ids.has(id))) {
      return { tier: 'division1', confirmed: true }
    }
    if (promoCup.championId) {
      return { tier: 'division2', confirmed: true }
    }
    // 升级杯仍在进行时，检查本队是否已经提前淘汰（资格赛落败或小组赛出局）
    const entered = promoCup.entrants.some((id) => ids.has(id))
    if (!entered) return { tier: 'division2', confirmed: true }
    if (promoCup.groups?.length) {
      const inGroup = promoCup.groups.some((group) => group.teamIds.some((id) => ids.has(id)))
      if (!inGroup) return { tier: 'division2', confirmed: true }
      const playoffFinal = promoCup.rounds.find((round) => round.round > 1 && round.stage === 'knockout')
      if (playoffFinal) {
        const inFinal = playoffFinal.fixtures.some((fixture) => ids.has(fixture.homeId) || ids.has(fixture.awayId))
        if (!inFinal) return { tier: 'division2', confirmed: true }
      }
    } else {
      const r1 = promoCup.rounds[0]
      const lostQualifier = r1?.fixtures.some(
        (fixture) => (ids.has(fixture.homeId) || ids.has(fixture.awayId)) && fixture.played && !!fixture.winnerId && !ids.has(fixture.winnerId),
      )
      if (lostQualifier) return { tier: 'division2', confirmed: true }
    }
    return { tier: 'division2', confirmed: false }
  }

  const playoff = game.world?.promotionPlayoff?.seasonIndex === game.season.index
    ? game.world.promotionPlayoff
    : undefined
  if (playoff?.finished) {
    return {
      tier: playoff.promoted.some((id) => ids.has(id)) ? 'division1' : 'division2',
      confirmed: true,
    }
  }
  return { tier: 'division2', confirmed: false }
}

/** 评估某俱乐部在本赛季指定正式杯赛（含星联杯 cross）中的最终成绩阶段。 */
export function evaluateClubCupStage(
  seasonCups: SeasonCups | undefined,
  clubIds: Iterable<string>,
  cupId: BoardCupId | 'cross',
): { stage: BoardCupStage; cupPresent: boolean } {
  if (!seasonCups) return { stage: 'none', cupPresent: false }
  const cup = seasonCups.cups.find((item) => item.id === cupId)
  if (!cup || cup.entrants.length === 0) return { stage: 'none', cupPresent: false }
  const idSet = new Set(clubIds)
  const entered = cup.entrants.some((id) => idSet.has(id))
  if (!entered) return { stage: 'none', cupPresent: true }
  if (cup.championId && idSet.has(cup.championId)) return { stage: 'champion', cupPresent: true }

  let deepestTeamsLeft = Infinity
  for (const round of cup.rounds) {
    if (round.stage === 'group') continue
    const appeared = round.byes.some((id) => idSet.has(id))
      || round.fixtures.some((fixture) => idSet.has(fixture.homeId) || idSet.has(fixture.awayId))
    if (!appeared) continue
    const teamsLeft = round.byes.length + round.fixtures.length * 2
    if (teamsLeft > 0 && teamsLeft < deepestTeamsLeft) deepestTeamsLeft = teamsLeft
  }

  if (!Number.isFinite(deepestTeamsLeft)) return { stage: 'qualified', cupPresent: true }
  if (deepestTeamsLeft <= 2) return { stage: 'final', cupPresent: true }
  if (deepestTeamsLeft <= 4) return { stage: 'sf', cupPresent: true }
  if (deepestTeamsLeft <= 8) return { stage: 'qf', cupPresent: true }
  if (deepestTeamsLeft <= 16) return { stage: 'r16', cupPresent: true }
  return { stage: 'qualified', cupPresent: true }
}

/**
 * 休赛期刷新下赛季董事会目标与预算预览（幂等，仅在预览变化时返回 true）。
 * 当常规赛结束（含升级杯期间）自动调用，让玩家可提前挑选下赛季目标档位。
 */
export function refreshOffseasonBoardPreview(
  game: GameState,
  clubId?: string,
  teamsById?: Record<string, AITeam>,
  ratingsById?: Readonly<Record<string, number>>,
): boolean {
  if (!game.season?.finished) return false
  const board = ensureBoard(game)
  // 若本赛季有激活的董事会目标，预览下赛季时按当前信任度与当前预计评级估算倍率
  const projection = projectNextSeasonTier(game, clubId)
  const { powerRank, totalClubs, teamRating } = estimateDivisionPowerRank(game, projection.tier, teamsById, ratingsById)

  // 预测考核后的信任度与评级（如当前赛季已有 mandate 则预演，否则保持现有信任度）
  let previewConfidence = board.confidence
  let previewGrade = board.lastGrade
  if (isBoardBudgetActive(game)) {
    const simulated = previewSeasonEvaluation(game, game.world?.seasonCups, clubId)
    if (simulated) {
      previewConfidence = simulated.confidenceAfter
      previewGrade = simulated.grade
    }
  }

  const nextSeasonIndex = (game.season.index ?? 1) + 1
  const budgetMultiplier = confidenceBudgetMultiplier(previewConfidence, previewGrade)
  const wageMultiplier = confidenceWageCapMultiplier(previewConfidence, previewGrade)
  const retentionRate = transferRetentionRate(previewConfidence)
  const lockReason = ambitiousLockReason(previewConfidence, previewGrade)
  const inTrustCrisis = isBoardTrustCrisis(previewConfidence)
  const options = buildBoardGoalOptions(projection.tier, powerRank, totalClubs, previewConfidence, previewGrade)
  let promotionOptions: BoardGoalOption[] | undefined
  let promotionPowerRank: number | undefined
  let promotionTotalClubs: number | undefined
  const promoTargetTier = !projection.confirmed ? promotionTargetTierOf(projection.tier) : undefined
  if (promoTargetTier) {
    const promotedRank = estimateDivisionPowerRank(game, promoTargetTier, teamsById, ratingsById)
    promotionPowerRank = promotedRank.powerRank
    promotionTotalClubs = promotedRank.totalClubs
    promotionOptions = buildBoardGoalOptions(promoTargetTier, promotedRank.powerRank, promotedRank.totalClubs, previewConfidence, previewGrade)
  }

  let syncedChoice = false
  if (lockReason) {
    if (board.pendingChoice === 'ambitious') {
      board.pendingChoice = 'expected'
      syncedChoice = true
    }
    if (board.pendingChoicesByTier) {
      for (const [tierKey, val] of Object.entries(board.pendingChoicesByTier) as [TierId, BoardAmbition][]) {
        if (val === 'ambitious') {
          board.pendingChoicesByTier[tierKey] = 'expected'
          syncedChoice = true
        }
      }
    }
  }
  if (projection.confirmed) {
    const tierPicked = board.pendingChoicesByTier?.[projection.tier]
    if (tierPicked && board.pendingChoice !== tierPicked) {
      board.pendingChoice = tierPicked
      syncedChoice = true
    } else if (!tierPicked && board.pendingChoice && board.pendingChoicesByTier && Object.keys(board.pendingChoicesByTier).length > 0) {
      // 曾只选了另一级别、未选当前已确认级别时，不跨级误套用
      delete board.pendingChoice
      syncedChoice = true
    }
    const tierFocus = board.pendingFocusByTier?.[projection.tier]
    if (tierFocus && board.pendingFocus !== tierFocus) {
      board.pendingFocus = tierFocus
      syncedChoice = true
    } else if (!tierFocus && board.pendingFocus && board.pendingFocusByTier && Object.keys(board.pendingFocusByTier).length > 0) {
      delete board.pendingFocus
      syncedChoice = true
    }
  } else {
    // 升级杯仍在进行：历史旧字段不再作为单一盲选，清空后交由 pendingChoicesByTier / pendingFocusByTier 按级别分别保存
    if (board.pendingChoice) {
      delete board.pendingChoice
      syncedChoice = true
    }
    if (board.pendingFocus) {
      delete board.pendingFocus
      syncedChoice = true
    }
  }

  const nextPreview: BoardOffseasonPreview = {
    nextSeasonIndex,
    projectedTier: projection.tier,
    confirmed: projection.confirmed,
    powerRank,
    totalClubs,
    teamRating,
    budgetMultiplier,
    wageMultiplier,
    retentionRate,
    options,
    ...(promotionOptions ? { promotionOptions, promotionPowerRank, promotionTotalClubs } : {}),
    ambitiousLocked: !!lockReason,
    ...(lockReason ? { ambitiousLockReason: lockReason } : {}),
    inTrustCrisis,
  }
  const prev = board.offseasonPreview
  const unchanged = !syncedChoice
    && !!prev
    && prev.nextSeasonIndex === nextPreview.nextSeasonIndex
    && prev.projectedTier === nextPreview.projectedTier
    && prev.confirmed === nextPreview.confirmed
    && prev.powerRank === nextPreview.powerRank
    && prev.totalClubs === nextPreview.totalClubs
    && (prev.teamRating ?? null) === (nextPreview.teamRating ?? null)
    && (prev.promotionPowerRank ?? null) === (nextPreview.promotionPowerRank ?? null)
    && (prev.promotionTotalClubs ?? null) === (nextPreview.promotionTotalClubs ?? null)
    && prev.budgetMultiplier === nextPreview.budgetMultiplier
    && prev.wageMultiplier === nextPreview.wageMultiplier
    && prev.retentionRate === nextPreview.retentionRate
    && !!prev.ambitiousLocked === !!nextPreview.ambitiousLocked
    && (prev.ambitiousLockReason ?? null) === (nextPreview.ambitiousLockReason ?? null)
    && !!prev.inTrustCrisis === !!nextPreview.inTrustCrisis
    && JSON.stringify(prev.options) === JSON.stringify(nextPreview.options)
    && JSON.stringify(prev.promotionOptions ?? null) === JSON.stringify(nextPreview.promotionOptions ?? null)
  if (unchanged) return false
  board.offseasonPreview = nextPreview
  return true
}

/* ---------- 玩家操作：选择目标档位 & 调整转会/工资帽滑块 ---------- */

export type BoardActionOutcome = { ok: boolean; error?: string }

/**
 * 选择或切换董事会目标档位：
 * - 休赛期（`season.finished` 或 `scope === 'offseason'`）：写入 `board.pendingChoice`，下赛季开赛生效；
 * - 开季第 1–6 轮（`scope === 'current'` 或当前赛季激活且未锁定）：按新旧档位差额精确调整预算与工资帽。
 */
export function isBoardTier(value: unknown): value is TierId {
  return value === 'division2' || value === 'division1' || value === 'champions'
}

export function chooseBoardFocus(
  game: GameState,
  focus: BoardFocus,
  options: { scope?: 'offseason' | 'current'; tier?: TierId; clubId?: string; teamsById?: Record<string, AITeam>; ratingsById?: Readonly<Record<string, number>> } = {},
): BoardActionOutcome {
  if (!isBoardFocus(focus)) return { ok: false, error: '无效的考核重心，请选择 balanced / league / cup' }
  const board = ensureBoard(game)
  syncBoardLockState(game)

  const useOffseason = options.scope === 'offseason' || (options.scope !== 'current' && !!game.season?.finished)
  if (useOffseason) {
    if (!game.season?.finished) return { ok: false, error: '当前尚未进入休赛期，无法预选下赛季考核重心' }
    refreshOffseasonBoardPreview(game, options.clubId, options.teamsById, options.ratingsById)
    const preview = board.offseasonPreview
    if (!preview) return { ok: false, error: '暂未生成休赛期目标方案' }
    if (!preview.confirmed) {
      const promoTargetTier = promotionTargetTierOf(preview.projectedTier)
      const targetTier: TierId = options.tier ?? preview.projectedTier
      const allowed = new Set<TierId>([preview.projectedTier, ...(preview.promotionOptions?.length && promoTargetTier ? [promoTargetTier] : [])])
      if (!allowed.has(targetTier)) {
        return {
          ok: false,
          error: promoTargetTier === 'champions'
            ? '无效的休赛期预选级别，请分别为冠军联赛或精英联赛方案选择'
            : '无效的休赛期预选级别，请分别为精英联赛或先锋联赛方案选择',
        }
      }
      ;(board.pendingFocusByTier ??= {})[targetTier] = focus
      return { ok: true }
    }
    if (options.tier && options.tier !== preview.projectedTier) {
      return { ok: false, error: '下赛季联赛级别已确定，请为对应级别选择考核重心' }
    }
    board.pendingFocus = focus
    ;(board.pendingFocusByTier ??= {})[preview.projectedTier] = focus
    return { ok: true }
  }

  if (!isBoardBudgetActive(game)) {
    return { ok: false, error: '当前赛季尚未启用董事会预算考核（第 2 赛季起生效，休赛期可提前预选下赛季重心）' }
  }
  const mandate = board.current!
  if (mandate.locked || (game.season?.round ?? 1) > BOARD_CHOICE_MAX_ROUND) {
    mandate.locked = true
    return { ok: false, error: `本赛季考核重心已锁定（仅第 1–${BOARD_CHOICE_MAX_ROUND} 轮可调整）` }
  }
  mandate.focus = focus
  return { ok: true }
}

export function chooseBoardAmbition(
  game: GameState,
  ambition: BoardAmbition,
  options: { scope?: 'offseason' | 'current'; tier?: TierId; focus?: BoardFocus; lock?: boolean; committedAuctions?: number; clubId?: string; teamsById?: Record<string, AITeam>; ratingsById?: Readonly<Record<string, number>> } = {},
): BoardActionOutcome {
  if (!isBoardAmbition(ambition)) return { ok: false, error: '无效的目标档位，请选择 safe / expected / ambitious' }
  if (options.focus !== undefined && !isBoardFocus(options.focus)) {
    return { ok: false, error: '无效的考核重心，请选择 balanced / league / cup' }
  }
  const board = ensureBoard(game)
  syncBoardLockState(game)

  const useOffseason = options.scope === 'offseason' || (options.scope !== 'current' && !!game.season?.finished)
  if (useOffseason) {
    if (!game.season?.finished) return { ok: false, error: '当前尚未进入休赛期，无法预选下赛季目标' }
    refreshOffseasonBoardPreview(game, options.clubId, options.teamsById, options.ratingsById)
    const preview = board.offseasonPreview
    if (!preview) return { ok: false, error: '暂未生成休赛期目标方案' }
    if (ambition === 'ambitious') {
      const lockError = preview.ambitiousLockReason ?? ambitiousLockReason(board.confidence, board.lastGrade)
      if (lockError) return { ok: false, error: lockError }
    }
    if (!preview.confirmed) {
      const promoTargetTier = promotionTargetTierOf(preview.projectedTier)
      const targetTier: TierId = options.tier ?? preview.projectedTier
      const allowed = new Set<TierId>([preview.projectedTier, ...(preview.promotionOptions?.length && promoTargetTier ? [promoTargetTier] : [])])
      if (!allowed.has(targetTier)) {
        return {
          ok: false,
          error: promoTargetTier === 'champions'
            ? '无效的休赛期预选级别，请分别为冠军联赛或精英联赛方案选择'
            : '无效的休赛期预选级别，请分别为精英联赛或先锋联赛方案选择',
        }
      }
      ;(board.pendingChoicesByTier ??= {})[targetTier] = ambition
      if (options.focus !== undefined) (board.pendingFocusByTier ??= {})[targetTier] = options.focus
      return { ok: true }
    }
    if (options.tier && options.tier !== preview.projectedTier) {
      return { ok: false, error: '下赛季联赛级别已确定，请选择对应级别的目标档位' }
    }
    board.pendingChoice = ambition
    ;(board.pendingChoicesByTier ??= {})[preview.projectedTier] = ambition
    if (options.focus !== undefined) {
      board.pendingFocus = options.focus
      ;(board.pendingFocusByTier ??= {})[preview.projectedTier] = options.focus
    }
    return { ok: true }
  }

  if (!isBoardBudgetActive(game)) {
    return { ok: false, error: '当前赛季尚未启用董事会预算考核（第 2 赛季起生效，休赛期可提前预选下赛季目标）' }
  }
  const mandate = board.current!
  if (mandate.locked || (game.season?.round ?? 1) > BOARD_CHOICE_MAX_ROUND) {
    mandate.locked = true
    return { ok: false, error: `本赛季目标已锁定（仅第 1–${BOARD_CHOICE_MAX_ROUND} 轮可调整）` }
  }
  if (ambition === 'ambitious') {
    const lockError = ambitiousLockReason(board.confidence, board.lastGrade)
    if (lockError) return { ok: false, error: lockError }
  }
  const picked = mandate.options.find((item) => item.ambition === ambition)
  if (!picked) return { ok: false, error: '找不到该档位方案' }

  if (mandate.ambition === ambition) {
    if (options.focus !== undefined) mandate.focus = options.focus
    if (options.lock) mandate.locked = true
    delete mandate.previewTargetBeforeRoll
    return { ok: true }
  }

  const economy = economyOf(game)
  const transferDelta = picked.transferGrant - mandate.initialTransferBudget
  const facilityDelta = picked.facilityGrant - mandate.initialFacilityBudget
  const wageDelta = picked.wageCap - mandate.initialWageCap
  // 切换档位按新旧档位差额调整两项独立预算与工资帽；若下调后已花预算超出新档位额度，允许用俱乐部自有余额补足差额。
  const committed = Math.max(0, options.committedAuctions ?? 0)

  const rawNextTransfer = mandate.transferBudget + transferDelta
  const rawNextFacility = mandate.facilityBudget + facilityDelta
  const nextWageCap = mandate.wageCap + wageDelta

  const transferShortfall = Math.max(0, -rawNextTransfer)
  const facilityShortfall = Math.max(0, -rawNextFacility)
  const balanceDeducted = transferShortfall + facilityShortfall
  const nextTransferBudget = Math.max(0, rawNextTransfer)
  const nextFacilityBudget = Math.max(0, rawNextFacility)

  if (economy.balance < balanceDeducted) {
    const reason = transferShortfall > 0 && facilityShortfall > 0
      ? `本季已花转会与设施预算共超出该档位 ${balanceDeducted.toLocaleString()}`
      : facilityShortfall > 0
        ? `本季已花掉的设施预算超出该档位 ${facilityShortfall.toLocaleString()}`
        : `本季已花掉的转会预算超出该档位 ${transferShortfall.toLocaleString()}`
    return {
      ok: false,
      error: `无法下调至「${picked.label}」：${reason}，当前余额 ${economy.balance.toLocaleString()} 不足补足`,
    }
  }
  const balanceAfter = economy.balance - balanceDeducted
  if (nextTransferBudget + balanceAfter < committed) {
    return {
      ok: false,
      error: `无法下调至「${picked.label}」：扣除差额后剩余转会预算与余额合计不足以覆盖领先竞拍占用（${committed.toLocaleString()}）`,
    }
  }
  if (!isBoardWageCapReplacedByFfp(game)) {
    const commercialBonus = boardCommercialWageBonus(economy)
    const currentBill = worldWageBill(game)
    const minAllowedWageCap = Math.round(picked.wageCap * 0.5)
    if (wageDelta < 0 && nextWageCap < minAllowedWageCap) {
      return { ok: false, error: `无法下调至「${picked.label}」：当前基础工资帽低于该档位最低下限` }
    }
    if (wageDelta < 0 && nextWageCap + commercialBonus < currentBill && mandate.wageCap + commercialBonus >= currentBill) {
      return { ok: false, error: `无法下调至「${picked.label}」：下调后有效工资帽 ${(nextWageCap + commercialBonus).toLocaleString()}/轮 低于当前全队工资 ${currentBill.toLocaleString()}/轮` }
    }
  }

  if (balanceDeducted > 0) {
    economy.balance = balanceAfter
  }
  mandate.ambition = picked.ambition
  if (options.focus !== undefined) mandate.focus = options.focus
  mandate.leagueTarget = picked.leagueTarget
  mandate.cupId = picked.cupId
  mandate.cupTarget = picked.cupTarget
  mandate.initialTransferBudget = picked.transferGrant
  mandate.transferBudget = nextTransferBudget
  mandate.initialFacilityBudget = picked.facilityGrant
  mandate.facilityBudget = nextFacilityBudget
  mandate.initialWageCap = picked.wageCap
  mandate.wageCap = nextWageCap
  mandate.meetBonus = picked.meetBonus
  mandate.exceedBonus = picked.exceedBonus
  delete mandate.previewTargetBeforeRoll
  if (options.lock) mandate.locked = true
  return { ok: true }
}

export type BoardSliderBounds = {
  /** 最小合法的 transferDelta（负值：把转会预算转成工资帽）。 */
  minTransferDelta: number
  /** 最大合法的 transferDelta（正值：把多余工资帽转成转会预算）。 */
  maxTransferDelta: number
  /** 最小合法的每轮工资帽变化量（与 maxTransferDelta 对应）。 */
  minWageDelta: number
  /** 最大合法的每轮工资帽变化量（与 minTransferDelta 对应）。 */
  maxWageDelta: number
  /** 当前全队每轮工资。 */
  currentWageBill: number
  /** 商业设施提供的额外每轮工资帽。 */
  commercialBonus: number
  /** 领先竞拍占用的转会预算。 */
  committedAuctions: number
}

/** 计算当前转会预算 ↔ 工资帽双向滑块的合法区间（绝不触碰设施预算；S5 起全级别由 FFP 接管薪资帽后停用返回 null）。 */
export function boardSliderBounds(game: GameState, committedAuctions = 0): BoardSliderBounds | null {
  if (!isBoardBudgetActive(game) || isBoardWageCapReplacedByFfp(game)) return null
  const mandate = game.board!.current!
  const economy = economyOf(game)
  const commercialBonus = boardCommercialWageBonus(economy)
  const currentWageBill = worldWageBill(game)
  const committed = Math.max(0, Math.round(committedAuctions))

  // 允许将多少转会预算转为工资帽（transferDelta < 0, wageDelta > 0）
  const maxTransferToWage = Math.max(0, mandate.transferBudget - committed)
  const maxWageIncrease = Math.floor(maxTransferToWage / BOARD_WAGE_SLIDER_ROUNDS)
  const minTransferDelta = -maxWageIncrease * BOARD_WAGE_SLIDER_ROUNDS

  // 允许将多少工资帽转为转会预算（transferDelta > 0, wageDelta < 0）
  const minBaseWageCap = Math.max(
    Math.round(mandate.initialWageCap * 0.5),
    Math.max(0, currentWageBill - commercialBonus),
  )
  const maxWageDecrease = Math.max(0, Math.floor(mandate.wageCap - minBaseWageCap))
  const maxTransferDelta = maxWageDecrease * BOARD_WAGE_SLIDER_ROUNDS

  return {
    minTransferDelta,
    maxTransferDelta,
    minWageDelta: -maxWageDecrease,
    maxWageDelta: maxWageIncrease,
    currentWageBill,
    commercialBonus,
    committedAuctions: committed,
  }
}

/**
 * 双向调整转会预算 ↔ 工资帽（38:1 严格整数可逆换算，绝不触碰设施预算与余额）：
 * - `transferDelta > 0`：降低基础工资帽，等额增加转会预算；
 * - `transferDelta < 0`：扣减转会预算，等额提高基础工资帽。
 */
export function adjustBoardBudgetSlider(
  game: GameState,
  transferDelta: number,
  committedAuctions = 0,
): BoardActionOutcome & { appliedTransferDelta?: number; appliedWageCapDelta?: number } {
  if (!isBoardBudgetActive(game)) {
    return { ok: false, error: '当前赛季尚未启用董事会预算系统（第 2 赛季起生效）' }
  }
  if (isBoardWageCapReplacedByFfp(game)) {
    return { ok: false, error: '第 5 赛季起全级别联赛薪资帽已统一由 FFP 接管，董事会转会↔工资帽滑块已停用；如需追加转会资金请使用「申请额外转会预算」' }
  }
  if (typeof transferDelta !== 'number' || !Number.isFinite(transferDelta) || !Number.isSafeInteger(transferDelta)) {
    return { ok: false, error: '调整额度必须是整数' }
  }
  if (transferDelta === 0) return { ok: true, appliedTransferDelta: 0, appliedWageCapDelta: 0 }

  const bounds = boardSliderBounds(game, committedAuctions)
  if (!bounds) return { ok: false, error: '预算滑块暂不可用' }

  // 以每轮工资帽整数变化量为准，严格按 38:1 换算，杜绝舍入套利
  const wageDelta = transferDelta > 0
    ? -Math.floor(transferDelta / BOARD_WAGE_SLIDER_ROUNDS)
    : Math.floor((-transferDelta) / BOARD_WAGE_SLIDER_ROUNDS)
  if (wageDelta === 0) {
    return { ok: false, error: `单次调整幅度需至少 ${BOARD_WAGE_SLIDER_ROUNDS}（对应每轮工资帽 ±1）` }
  }
  const appliedTransferDelta = -wageDelta * BOARD_WAGE_SLIDER_ROUNDS

  if (appliedTransferDelta < bounds.minTransferDelta) {
    return {
      ok: false,
      error: `可用转会预算不足：最多可将 ${(-bounds.minTransferDelta).toLocaleString()} 转会预算转为工资帽（+${bounds.maxWageDelta.toLocaleString()}/轮）`,
    }
  }
  if (appliedTransferDelta > bounds.maxTransferDelta) {
    return {
      ok: false,
      error: `超出工资帽下限：最多可将 ${(-bounds.minWageDelta).toLocaleString()}/轮 工资帽转为转会预算（+${bounds.maxTransferDelta.toLocaleString()}）`,
    }
  }

  const mandate = game.board!.current!
  mandate.transferBudget += appliedTransferDelta
  mandate.wageCap += wageDelta
  mandate.sliderShift += appliedTransferDelta
  return { ok: true, appliedTransferDelta, appliedWageCapDelta: wageDelta }
}

/* ---------- 赛季末考核 & 换季滚动 ---------- */

function scoreSeasonMandate(
  mandate: BoardSeasonMandate,
  leagueActual: number,
  totalTeams: number,
  cupActual: BoardCupStage,
  cupPresent: boolean,
  confidenceBefore: number,
  crossCupActual: BoardCupStage = 'none',
  crossCupPresent = false,
): BoardEvaluation {
  // 1. 联赛得分（杯赛有硬性要求时默认占 70% 权重，可按考核重心调整为 85% / 50%；杯赛无硬性要求或未启用时占 100% 基础权重）
  const relegated = mandate.tier !== 'division2' && leagueActual > totalTeams - 3
  const expectedRelegationAvoid = mandate.leagueTarget <= totalTeams - 3
  let leagueScore: number
  if (relegated && expectedRelegationAvoid) {
    leagueScore = 0
  } else if ((leagueActual === 1 && mandate.leagueTarget > 1) || leagueActual <= mandate.leagueTarget - 3) {
    leagueScore = 1.2
  } else if (mandate.leagueTarget === 1 && leagueActual === 1) {
    // 兑现「夺冠」最高目标：配杯赛决赛评 A，配杯赛夺冠（双冠王）或星联杯 8 强+可评 S
    leagueScore = 1.08
  } else if (mandate.leagueTarget <= 4 && leagueActual < mandate.leagueTarget) {
    // 前 2–4 的紧目标已无「-3」空间，实际高于目标（如目标前 3 拿第 2）记明显超额
    leagueScore = 1.12
  } else if (leagueActual < mandate.leagueTarget) {
    // 略高于目标（超 1–2 名）：单靠联赛不白送 S，但配杯赛超额或星联杯佳绩可稳定评 S
    leagueScore = 1.06
  } else if (leagueActual <= mandate.leagueTarget) {
    leagueScore = 1.0
  } else if (leagueActual === mandate.leagueTarget + 1) {
    // 仅差 1 名：避免「联赛差 1 名 + 杯赛差 1 轮」直接掉入 C 级
    leagueScore = 0.75
  } else if (leagueActual <= mandate.leagueTarget + 2) {
    leagueScore = 0.65
  } else if (leagueActual <= mandate.leagueTarget + 5) {
    leagueScore = 0.30
  } else {
    leagueScore = 0.0
  }

  // 2. 本级杯赛得分（有硬性要求时按所选重心分配联赛/杯赛权重：均衡 70/30、联赛优先 85/15、杯赛优先 50/50；
  //    无硬性要求时杯赛仅作额外加分，并按重心缩放加分倍率）
  const focus = resolveBoardFocus(mandate.focus)
  const focusMeta = BOARD_FOCUS_META[focus]
  const targetStageRank = BOARD_CUP_STAGE_RANK[mandate.cupTarget]
  const actualStageRank = BOARD_CUP_STAGE_RANK[cupActual]
  let totalScore: number
  if (!cupPresent) {
    totalScore = leagueScore
  } else if (targetStageRank === 0) {
    const rawCupBonus = actualStageRank >= BOARD_CUP_STAGE_RANK.champion ? 0.22
      : actualStageRank >= BOARD_CUP_STAGE_RANK.final ? 0.17
      : actualStageRank >= BOARD_CUP_STAGE_RANK.sf ? 0.13
      : actualStageRank >= BOARD_CUP_STAGE_RANK.qf ? 0.10
      : actualStageRank >= BOARD_CUP_STAGE_RANK.r16 ? 0.06
      : actualStageRank >= BOARD_CUP_STAGE_RANK.qualified ? 0.03
      : 0
    totalScore = leagueScore + Math.round(rawCupBonus * focusMeta.cupBonusMul * 1000) / 1000
  } else {
    let cupScore: number
    if (actualStageRank >= BOARD_CUP_STAGE_RANK.champion && targetStageRank < BOARD_CUP_STAGE_RANK.champion) {
      // 本级杯赛超额夺冠：含金量高于一般超额晋级
      cupScore = 1.35
    } else if (actualStageRank > targetStageRank || (actualStageRank === targetStageRank && targetStageRank >= BOARD_CUP_STAGE_RANK.champion)) {
      cupScore = 1.2
    } else if (actualStageRank === targetStageRank) {
      cupScore = 1.0
    } else if (actualStageRank === targetStageRank - 1) {
      cupScore = 0.55
    } else if (actualStageRank === targetStageRank - 2 && actualStageRank > 0) {
      cupScore = 0.25
    } else {
      cupScore = 0.15
    }
    totalScore = leagueScore * focusMeta.leagueWeight + cupScore * focusMeta.cupWeight
  }

  // 3. 星联杯（跨级杯）额外荣誉加分：仅加分不扣分，高含金量战绩与下克上可显著提振总评，并随考核重心缩放
  const crossCupBonus = crossCupPresent ? effectiveCrossCupBonus(mandate.tier, crossCupActual, focus) : 0
  totalScore += crossCupBonus

  // 降级底线守恒：若预期保级却遭遇降级，即使选择「杯赛优先」或杯赛夺冠，总评最高止步 B 级（不发 A/S 奖金、不涨信任度）
  if (relegated && expectedRelegationAvoid && totalScore >= 0.90) {
    totalScore = 0.89
  }

  let grade: BoardGrade
  let confidenceDelta: number
  let bonusPaid = 0
  const ambitious = mandate.ambition === 'ambitious'

  if (totalScore >= 1.10) {
    grade = 'S'
    confidenceDelta = ambitious ? 18 : 14
    bonusPaid = mandate.exceedBonus
  } else if (totalScore >= 0.90) {
    grade = 'A'
    confidenceDelta = ambitious ? 9 : 7
    bonusPaid = mandate.meetBonus
  } else if (totalScore >= 0.65) {
    grade = 'B'
    confidenceDelta = -4
  } else if (totalScore >= 0.40) {
    grade = 'C'
    confidenceDelta = ambitious ? -15 : -12
  } else {
    grade = 'D'
    confidenceDelta = ambitious ? -24 : -20
  }

  const confidenceAfter = clamp(confidenceBefore + confidenceDelta, BOARD_MIN_CONFIDENCE, BOARD_MAX_CONFIDENCE)
  const nextBudgetMultiplier = confidenceBudgetMultiplier(confidenceAfter, grade)
  const focusPrefix = focus !== 'balanced' ? `【${focusMeta.label}】` : ''
  const cupText = cupPresent
    ? `，${BOARD_CUP_LABELS[mandate.cupId]}目标「${BOARD_CUP_STAGE_LABELS[mandate.cupTarget]}」实际「${BOARD_CUP_ACTUAL_STAGE_LABELS[cupActual]}」`
    : ''
  const crossText = crossCupPresent && crossCupActual !== 'none'
    ? `，星联杯「${BOARD_CUP_ACTUAL_STAGE_LABELS[crossCupActual]}」${crossCupBonus > 0 ? `（荣誉加分 +${Math.round(crossCupBonus * 100)}）` : ''}`
    : ''
  const bonusText = bonusPaid > 0 ? `，发放奖金 ${bonusPaid.toLocaleString()}` : ''
  const nextBudgetNote = nextBudgetMultiplier === 0
    ? '信任危机停发下季独立预算'
    : `下季预算倍率 ${Math.round(nextBudgetMultiplier * 100)}%`
  const summary = `${focusPrefix}联赛目标前 ${mandate.leagueTarget} 实得第 ${leagueActual} 名${cupText}${crossText} → ${BOARD_GRADE_META[grade].label}（信任度 ${confidenceBefore}→${confidenceAfter}${bonusText}，${nextBudgetNote}）`

  return {
    seasonIndex: mandate.seasonIndex,
    tier: mandate.tier,
    ambition: mandate.ambition,
    ...(focus !== 'balanced' ? { focus } : {}),
    leagueTarget: mandate.leagueTarget,
    leagueActual,
    cupId: mandate.cupId,
    cupTarget: mandate.cupTarget,
    cupActual,
    ...(crossCupPresent && crossCupActual !== 'none' ? { crossCupActual, crossCupBonus } : {}),
    grade,
    confidenceBefore,
    confidenceAfter,
    bonusPaid,
    nextBudgetMultiplier,
    summary,
  }
}

/** 休赛期只读预演本季最终考核（不写入历史、不发奖金）。 */
export function previewSeasonEvaluation(
  game: GameState,
  seasonCups: SeasonCups | undefined,
  clubId?: string,
): BoardEvaluation | null {
  if (!isBoardBudgetActive(game) || !game.season?.finished) return null
  const board = ensureBoard(game)
  const mandate = board.current!
  const finish = game.season.playerFinish
    ?? (() => {
      const idx = game.season.table.findIndex((row) => row.teamId === 'player' || (clubId && row.teamId === clubId))
      return idx >= 0 ? idx + 1 : game.season.table.length
    })()
  const ids = new Set<string>(['player'])
  if (clubId) ids.add(clubId)
  const squadKey = game.world?.clubs.find((club) => club.id === 'player')?.squadKey
  if (squadKey) ids.add(squadKey)
  const cupResult = evaluateClubCupStage(seasonCups, ids, mandate.cupId)
  const crossResult = evaluateClubCupStage(seasonCups, ids, 'cross')
  return scoreSeasonMandate(
    mandate,
    finish,
    Math.max(1, game.season.table.length),
    cupResult.stage,
    cupResult.cupPresent,
    board.confidence,
    crossResult.stage,
    crossResult.cupPresent,
  )
}

export type OldBoardSeasonContext = {
  seasonIndex: number
  tier: TierId
  finish: number | null
  totalTeams: number
  seasonCups?: SeasonCups
  clubIds: string[]
}

/**
 * 换季结算董事会考核并开启新赛季董事会预算：
 * 1. 若上赛季存在激活的 `board.current`：评定 S/A/B/C/D、更新信任度、发放 S/A 奖金、写入 `board.history`；
 * 2. 新赛季 `seasonIndex >= 2` 时：按 `pendingChoice ?? 'expected'` 生成新赛季目标并直接向余额注入
 *    「独立转会预算 + 独立设施预算」，同步设定本季转会预算、设施预算与每轮工资帽。
 */
export function evaluateAndRollBoardSeason(
  game: GameState,
  oldContext: OldBoardSeasonContext,
  nextTeamsById?: Record<string, AITeam>,
  nextRatingsById?: Readonly<Record<string, number>>,
): { evaluation?: BoardEvaluation; mandate?: BoardSeasonMandate } {
  const board = ensureBoard(game)
  const economy = economyOf(game)
  let evaluation: BoardEvaluation | undefined

  if (board.current && board.current.seasonIndex === oldContext.seasonIndex) {
    const mandate = board.current
    const leagueActual = oldContext.finish && oldContext.finish > 0
      ? oldContext.finish
      : Math.max(1, oldContext.totalTeams)
    const cupResult = evaluateClubCupStage(oldContext.seasonCups, oldContext.clubIds, mandate.cupId)
    const crossResult = evaluateClubCupStage(oldContext.seasonCups, oldContext.clubIds, 'cross')
    evaluation = scoreSeasonMandate(
      mandate,
      leagueActual,
      Math.max(1, oldContext.totalTeams),
      cupResult.stage,
      cupResult.cupPresent,
      board.confidence,
      crossResult.stage,
      crossResult.cupPresent,
    )
    board.confidence = evaluation.confidenceAfter
    board.lastGrade = evaluation.grade
    const pendingFfpPenalty = game.ffp?.pendingBoardTrustPenalty?.seasonIndex === oldContext.seasonIndex
      ? game.ffp.pendingBoardTrustPenalty
      : (game.ffp && game.ffp.seasonIndex === oldContext.seasonIndex && (game.ffp.heavyOverCapRounds ?? 0) >= FFP_HEAVY_BOARD_TRUST_ROUNDS
        ? { seasonIndex: game.ffp.seasonIndex, amount: 5 }
        : null)
    if (pendingFfpPenalty && pendingFfpPenalty.amount > 0 && game.ffpTrustPenaltyAppliedSeason !== pendingFfpPenalty.seasonIndex) {
      board.confidence = Math.max(BOARD_MIN_CONFIDENCE, board.confidence - pendingFfpPenalty.amount)
      evaluation.confidenceAfter = board.confidence
      evaluation.nextBudgetMultiplier = confidenceBudgetMultiplier(board.confidence, evaluation.grade)
      evaluation.summary = `${evaluation.summary}；FFP 长期重度超帽信任度 -${pendingFfpPenalty.amount}`
      game.ffpTrustPenaltyAppliedSeason = pendingFfpPenalty.seasonIndex
    }
    if (game.ffp?.pendingBoardTrustPenalty?.seasonIndex === oldContext.seasonIndex) {
      delete game.ffp.pendingBoardTrustPenalty
    }
    if (evaluation.bonusPaid > 0 && Number.isSafeInteger(economy.balance + evaluation.bonusPaid)) {
      economy.balance += evaluation.bonusPaid
    }
    board.history = [evaluation, ...board.history.filter((entry) => entry.seasonIndex !== evaluation!.seasonIndex)].slice(0, BOARD_HISTORY_LIMIT)
  }

  const prevPreview = board.offseasonPreview
  const nextSeasonIndex = game.season?.index ?? 1
  delete board.offseasonPreview
  if (nextSeasonIndex < 2) {
    delete board.current
    delete board.pendingChoice
    delete board.pendingChoicesByTier
    delete board.pendingFocus
    delete board.pendingFocusByTier
    return { evaluation }
  }

  const nextTier: TierId = game.season?.tier ?? 'division2'
  const { powerRank, totalClubs, teamRating } = estimateDivisionPowerRank(game, nextTier, nextTeamsById, nextRatingsById)
  const options = buildBoardGoalOptions(nextTier, powerRank, totalClubs, board.confidence, board.lastGrade)
  const tierSpecific = board.pendingChoicesByTier?.[nextTier]
  let chosenAmbition: BoardAmbition = isBoardAmbition(tierSpecific)
    ? tierSpecific
    : isBoardAmbition(board.pendingChoice)
      ? board.pendingChoice
      : 'expected'
  if (chosenAmbition === 'ambitious' && !isAmbitiousAllowed(board.confidence, board.lastGrade)) {
    chosenAmbition = 'expected'
  }
  const tierFocusSpecific = board.pendingFocusByTier?.[nextTier]
  const chosenFocus: BoardFocus = isBoardFocus(tierFocusSpecific)
    ? tierFocusSpecific
    : isBoardFocus(board.pendingFocus)
      ? board.pendingFocus
      : 'balanced'
  const picked = options.find((item) => item.ambition === chosenAmbition) ?? options[1] ?? options[0]
  const retentionRate = transferRetentionRate(board.confidence)

  let previewTargetBeforeRoll: BoardSeasonMandate['previewTargetBeforeRoll']
  if (prevPreview && prevPreview.nextSeasonIndex === nextSeasonIndex) {
    const promoTargetTier = promotionTargetTierOf(prevPreview.projectedTier)
    const matchedList = prevPreview.projectedTier === nextTier
      ? prevPreview.options
      : (promoTargetTier && nextTier === promoTargetTier ? prevPreview.promotionOptions : undefined)
    const matchedRank = prevPreview.projectedTier === nextTier
      ? prevPreview.powerRank
      : (promoTargetTier && nextTier === promoTargetTier ? prevPreview.promotionPowerRank : undefined)
    const prevOpt = matchedList?.find((opt) => opt.ambition === picked.ambition)
    if (prevOpt && (prevOpt.leagueTarget !== picked.leagueTarget || prevOpt.cupTarget !== picked.cupTarget)) {
      previewTargetBeforeRoll = {
        powerRank: matchedRank ?? prevPreview.powerRank,
        leagueTarget: prevOpt.leagueTarget,
        cupTarget: prevOpt.cupTarget,
      }
    }
  }

  // 转会预算与设施预算均作为董事会独立专用池发放，不混入俱乐部自有余额（两者互不冲突）
  const mandate: BoardSeasonMandate = {
    seasonIndex: nextSeasonIndex,
    tier: nextTier,
    powerRank,
    totalClubs,
    teamRating,
    ambition: picked.ambition,
    focus: chosenFocus,
    leagueTarget: picked.leagueTarget,
    cupId: picked.cupId,
    cupTarget: picked.cupTarget,
    initialTransferBudget: picked.transferGrant,
    transferBudget: picked.transferGrant,
    initialFacilityBudget: picked.facilityGrant,
    facilityBudget: picked.facilityGrant,
    initialWageCap: picked.wageCap,
    wageCap: picked.wageCap,
    retentionRate,
    sliderShift: 0,
    meetBonus: picked.meetBonus,
    exceedBonus: picked.exceedBonus,
    locked: false,
    options,
    ...(previewTargetBeforeRoll ? { previewTargetBeforeRoll } : {}),
  }
  board.current = mandate
  delete board.pendingChoice
  delete board.pendingChoicesByTier
  delete board.pendingFocus
  delete board.pendingFocusByTier
  return { evaluation, mandate }
}

/**
 * 向董事会申请额外转会预算（每赛季最多 1 次）：
 * 要求信任度 ≥ 70、无 FFP/分期欠债且俱乐部余额充裕，批准追加本季初始转会预算的 20%。
 */
export function requestExtraTransferBudget(game: GameState): { ok: boolean; error?: string; added?: number } {
  const mandate = game.board?.current
  if (!isBoardBudgetActive(game) || !mandate || !game.board) {
    return { ok: false, error: '当前没有生效的董事会季度预算' }
  }
  const board = game.board
  const seasonIndex = game.world?.seasonIndex ?? game.season.index
  if (game.boardExtraBudgetSeason === seasonIndex) {
    return { ok: false, error: '本赛季已经申请过额外转会预算' }
  }
  if ((game.economy?.ffpTaxArrears ?? 0) > 0 || (game.economy?.transferDebtArrears ?? 0) > 0) {
    return { ok: false, error: '存在 FFP 或转会分期欠款，董事会暂不批准追加预算' }
  }
  if (board.confidence < 70) {
    return { ok: false, error: `董事会信任度需达到 70 以上（当前 ${board.confidence}）` }
  }
  const minHealthyBalance = mandate.tier === 'champions' ? 3_000_000 : mandate.tier === 'division1' ? 1_000_000 : 300_000
  const balance = economyOf(game).balance
  if (balance < minHealthyBalance) {
    return { ok: false, error: `俱乐部现金流不足（需保留至少 ${minHealthyBalance.toLocaleString()} 健康余额）` }
  }
  const rate = board.confidence >= 85 ? 0.25 : 0.15
  const added = Math.max(200_000, Math.round((Math.max(mandate.initialTransferBudget, 1_000_000) * rate) / 1000) * 1000)
  mandate.transferBudget += added
  game.boardExtraBudgetSeason = seasonIndex
  return { ok: true, added }
}

/**
 * 按球队当前真实 RANK 重校准本赛季进行中的董事会目标（供升级旧服一次性迁移使用）：
 * - 绝不改动已发放的转会预算、设施预算、工资帽、滑块偏移与奖金；
 * - 未锁定（第 1–6 轮）时同步更新三档选项与当前档目标；
 * - 已锁定（第 6 轮结束后）时只向更宽松方向放宽目标（绝不临时收紧或加压）。
 */
export function recalibrateActiveBoardMandate(
  game: GameState,
  teamsById?: Record<string, AITeam>,
  ratingsById?: Readonly<Record<string, number>>,
  options?: { unlockWithinWindow?: boolean },
): boolean {
  if (!isBoardBudgetActive(game) || game.season?.finished) return false
  const mandate = game.board!.current!
  const { powerRank, totalClubs, teamRating } = estimateDivisionPowerRank(game, mandate.tier, teamsById, ratingsById)
  const targets = targetPairForRank(mandate.tier, clamp(powerRank, 1, Math.max(1, totalClubs)), Math.max(2, totalClubs))

  let changed = false
  if (options?.unlockWithinWindow && mandate.locked && (game.season?.round ?? 1) <= BOARD_CHOICE_MAX_ROUND) {
    mandate.locked = false
    changed = true
  }
  if (mandate.powerRank !== powerRank) {
    mandate.powerRank = powerRank
    changed = true
  }
  if (mandate.totalClubs !== totalClubs) {
    mandate.totalClubs = totalClubs
    changed = true
  }
  if (mandate.teamRating !== teamRating) {
    mandate.teamRating = teamRating
    changed = true
  }
  for (const opt of mandate.options) {
    const next = targets[opt.ambition]
    if (!next) continue
    if (opt.leagueTarget !== next.leagueTarget) {
      opt.leagueTarget = next.leagueTarget
      changed = true
    }
    if (opt.cupTarget !== next.cupTarget) {
      opt.cupTarget = next.cupTarget
      changed = true
    }
  }
  const picked = targets[mandate.ambition]
  if (picked) {
    const nextLeague = mandate.locked ? Math.max(mandate.leagueTarget, picked.leagueTarget) : picked.leagueTarget
    const nextCup = mandate.locked
      ? (BOARD_CUP_STAGE_RANK[picked.cupTarget] < BOARD_CUP_STAGE_RANK[mandate.cupTarget] ? picked.cupTarget : mandate.cupTarget)
      : picked.cupTarget
    if (mandate.leagueTarget !== nextLeague) {
      mandate.leagueTarget = nextLeague
      changed = true
    }
    if (mandate.cupTarget !== nextCup) {
      mandate.cupTarget = nextCup
      changed = true
    }
  }
  if (
    mandate.previewTargetBeforeRoll
    && mandate.previewTargetBeforeRoll.leagueTarget === mandate.leagueTarget
    && mandate.previewTargetBeforeRoll.cupTarget === mandate.cupTarget
  ) {
    delete mandate.previewTargetBeforeRoll
    changed = true
  }
  return changed
}

/** 构造旧赛季上下文（供联机 advanceSharedAccountSeason 使用）。 */
export function oldBoardContextFromWorld(oldWorld: WorldState, clubId: string): OldBoardSeasonContext {
  const division = oldWorld.divisions.find((item) => item.clubIds?.includes(clubId) || item.clubIds?.includes('player'))
  const table = division?.table ?? []
  const finishIndex = table.findIndex((row) => row.teamId === clubId || row.teamId === 'player')
  const clubIds = [...new Set([clubId, 'player'])]
  return {
    seasonIndex: oldWorld.seasonIndex,
    tier: division?.tier ?? 'division2',
    finish: finishIndex >= 0 ? finishIndex + 1 : null,
    totalTeams: table.length || 20,
    seasonCups: oldWorld.seasonCups,
    clubIds,
  }
}

/** 构造旧赛季上下文（供单机 advanceWorldSeason 使用，需在 promoteAndRelegate / delete seasonCups 前调用）。 */
export function oldBoardContextFromSeason(season: SeasonState, world: WorldState): OldBoardSeasonContext {
  const squadKey = world.clubs.find((club) => club.id === 'player')?.squadKey
  const clubIds = [...new Set(['player', ...(squadKey ? [squadKey] : [])])]
  const finish = season.playerFinish
    ?? (() => {
      const idx = season.table.findIndex((row) => row.teamId === 'player')
      return idx >= 0 ? idx + 1 : null
    })()
  return {
    seasonIndex: season.index,
    tier: season.tier ?? 'division2',
    finish,
    totalTeams: season.table.length || 20,
    seasonCups: world.seasonCups,
    clubIds,
  }
}
