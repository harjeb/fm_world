import { ALL_ATTRIBUTES, GK_ATTRIBUTES, POSITIONS, type AttrKey, type Attributes, type DetailedPosition, type DetailedPositionTable, type GameState, type Player, type PositionLine, type PositionTable } from './types.ts'
import { beijingDayIndex, GAME_DAY_MS, nextBeijingMidnight } from './calendar.ts'
import type { StyleImprint } from './style-imprint.ts'
import { caOf } from './ca.ts'
import { untrainedPlayer } from './cards.ts'
import { NATURAL_STAR_POSITIONS } from './data/natural-star-positions.ts'
import { createPlayerFromSeed, seedById } from './data/players.ts'
import { mainDetailedPosition, POSITION_LINE_OF } from './detailed-positions.ts'
import { activeFacilityStage, analyticsBonusExpeditions, analyticsScoutFeeScale, economyOf } from './economy.ts'
import { availableClubOperatingFunds, spendTransferFunds, transferBudgetAvailable } from './board-budget.ts'
import { staffScoutPrecisionMultiplier, staffScoutingTimeMultiplier } from './club-staff.ts'
import { hiddenPotentialSummary, personalHiddenCeilingsOf, type HiddenPotentialSummary } from './hidden-ceilings.ts'
import { basePlayerMarketValue, valuationSeasonOf } from './pricing.ts'
import { initialDisplayCA } from './rating.ts'
import { derivedRng } from './rng.ts'
import {
  attrHardLimit,
  attrLimit,
  basePeakHiddenAttr,
  CA_MAX,
  HIDDEN_ATTR_HARD_MAX,
  HIDDEN_ATTR_MAX,
  isMainAttr,
  mainAttrsFor,
  playerEmbeddedCeilingBonus,
} from './scale.ts'

export type ScoutLevel = 1 | 2 | 3 | 4 | 5
export type ScoutSource = 'club' | 'transfer' | 'market'
export type ScoutTarget = { source: ScoutSource; clubId?: string }
export type ScoutCeilingMode = 'ca_range' | 'range' | 'approx' | 'exact'
export type ScoutCeilingEntry = {
  value: number
  min: number
  max: number
}
export type ScoutMainCeilingReport = {
  mode: ScoutCeilingMode
  /** 基础满练参考峰值 CA（不含俱乐部奖杯/成就/教练/突破加成）。 */
  peakCaMin: number
  peakCaMax: number
  /** 4–5 级提供单值参考（5 级为精确基础峰值 CA）。 */
  peakCa?: number
  /** 3–5 级提供各主属性基础上限（1–2 级省略）。 */
  attrs?: Partial<Record<AttrKey, ScoutCeilingEntry>>
}
export type ScoutReport = {
  talentWatch?: boolean
  id: string; playerId: string; playerName: string; source: ScoutSource; clubId?: string
  level: ScoutLevel; fee: number; startedAt: number; readyAt: number
  positions: PositionTable; detailedPositions?: DetailedPositionTable; primaryDetailedPosition?: DetailedPosition; isGk: boolean
  estimatedAttrs: Attributes; snapshotLabel: string
  /** 考察开始时的风格烙印公开进度；旧报告没有该字段。 */
  styleImprint?: StyleImprint
  /** S5 FM 转会情报：考察俱乐部/转会目标时顺带查清解约金与合同到期。 */
  intel?: {
    releaseClause?: number
    relegationReleaseClause?: number
    expiresSeason?: number
  }
  /** 完成后公开的主属性基础上限与峰值 CA 报告（按球探等级梯度展示）。 */
  mainCeilings?: ScoutMainCeilingReport
  /** 完成后公开的定性无形天赋（隐藏属性天花板）评语。 */
  hiddenPotential?: HiddenPotentialSummary
  /** 报告中每项隐藏属性自己的基础培养上限；与运动科学实验室同口径。 */
  hiddenCeilings?: Partial<Record<AttrKey, number>>
}

export type ScoutLevelConfig = {
  level: ScoutLevel
  fee: number
  days: number
  hours: number
  minutes: number
  maxError: number
  ceilingMode: ScoutCeilingMode
  peakCaError: number
  ceilingError: number | null
}

/** 球探考察耗时：days 为内部 2h 基准倍率；4–5 级缩短至 30/15 分钟，远短于 60 分钟竞拍倒计时。 */
export const SCOUT_LEVELS: readonly ScoutLevelConfig[] = [
  { level: 1, fee: 1_000, days: 1, hours: 2, minutes: 120, maxError: 5, ceilingMode: 'ca_range', peakCaError: 70, ceilingError: null },
  { level: 2, fee: 3_000, days: 0.75, hours: 1.5, minutes: 90, maxError: 4, ceilingMode: 'ca_range', peakCaError: 45, ceilingError: null },
  { level: 3, fee: 8_000, days: 0.5, hours: 1, minutes: 60, maxError: 3, ceilingMode: 'range', peakCaError: 35, ceilingError: 50 },
  { level: 4, fee: 30_000, days: 0.25, hours: 0.5, minutes: 30, maxError: 2, ceilingMode: 'approx', peakCaError: 20, ceilingError: 20 },
  { level: 5, fee: 60_000, days: 0.125, hours: 0.25, minutes: 15, maxError: 1, ceilingMode: 'exact', peakCaError: 0, ceilingError: 0 },
]

export function effectiveScoutFee(game: Pick<GameState, 'economy' | 'season'>, baseFee: number): number {
  const scale = analyticsScoutFeeScale(activeFacilityStage(game, 'analytics'))
  return scale === 1 ? baseFee : Math.round((baseFee * scale) / 100) * 100
}

/** Apply the scouting precision bonus to non-exact reports. */
export function staffAdjustedScoutConfig(
  game: Pick<GameState, 'staff' | 'season' | 'world'>,
  config: ScoutLevelConfig,
): ScoutLevelConfig {
  const precision = staffScoutPrecisionMultiplier(game)
  if (precision >= 1) return config
  const shrinkError = (error: number | null): number | null => {
    if (error === null || error <= 0) return error
    return Math.max(1, Math.round(error * precision))
  }
  return {
    ...config,
    maxError: config.maxError > 0 ? config.maxError * precision : config.maxError,
    peakCaError: config.peakCaError > 0 ? Math.max(1, Math.round(config.peakCaError * precision)) : config.peakCaError,
    ceilingError: shrinkError(config.ceilingError),
  }
}

export function formatScoutDuration(minutes: number): string {
  if (minutes < 60) return `${minutes}分钟`
  const hours = minutes / 60
  return Number.isInteger(hours) ? `${hours}小时` : `${hours.toFixed(1)}小时`
}

export function scoutCeilingTierLabel(config: Pick<ScoutLevelConfig, 'ceilingMode' | 'peakCaError' | 'ceilingError'>): string {
  if (config.ceilingMode === 'exact') return '主属性精确上限'
  if (config.ceilingMode === 'approx') return `主属性上限±${config.ceilingError}`
  if (config.ceilingMode === 'range') return `主属性上限区间±${config.ceilingError}`
  return `峰值CA区间±${config.peakCaError}`
}

/** 自由市场考察完成后保留时长倍率：6 × 2h = 现实 12 小时。 */
export const SCOUT_MARKET_GRACE_UNITS = 6
export function scoutMarketGraceMs(gameDayMs = GAME_DAY_MS): number {
  return Math.round(SCOUT_MARKET_GRACE_UNITS * gameDayMs)
}
/** Total stored reports, including completed reports. No reports are silently deleted. */
export const MAX_SCOUT_REPORTS = 500

/* ---------- 球探外派寻人（市场外发掘 · 方案 A：先验货再引爆公开竞拍） ---------- */

export type ScoutExpeditionPosition = 'ALL' | PositionLine
export type ScoutExpeditionLevelConfig = {
  level: ScoutLevel
  fee: number
  days: number
  minutes: number
  count: number
  caWeightPower: number
}

export const SCOUT_EXPEDITION_DAILY_LIMIT = 2
/** 外派完成后专属查看并可发起公开首拍的窗口期：6 × 2h = 现实 12 小时。 */
export const SCOUT_EXPEDITION_WINDOW_UNITS = 6
export const MAX_SCOUT_EXPEDITIONS = 30

export function scoutExpeditionWindowMs(gameDayMs = GAME_DAY_MS): number {
  return Math.round(SCOUT_EXPEDITION_WINDOW_UNITS * gameDayMs)
}

export const SCOUT_EXPEDITION_LEVELS: readonly ScoutExpeditionLevelConfig[] = [
  { level: 1, fee: 5_000, days: 2, minutes: 240, count: 1, caWeightPower: 0 },
  { level: 2, fee: 12_000, days: 1.5, minutes: 180, count: 2, caWeightPower: 0.6 },
  { level: 3, fee: 30_000, days: 1, minutes: 120, count: 2, caWeightPower: 1.2 },
  { level: 4, fee: 80_000, days: 0.75, minutes: 90, count: 3, caWeightPower: 2.0 },
  { level: 5, fee: 150_000, days: 0.5, minutes: 60, count: 3, caWeightPower: 3.0 },
]

export type ScoutExpeditionCandidate = {
  playerId: string
  playerName: string
  enName: string
  country: string
  era: string
  age: number
  foot: Player['foot']
  height: number
  traitId?: Player['traitId']
  skills: Player['skills']
  skillTiers?: Player['skillTiers']
  baseCa: number
  openingBid: number
  positions: PositionTable
  detailedPositions?: DetailedPositionTable
  primaryDetailedPosition?: DetailedPosition
  isGk: boolean
  estimatedAttrs: Attributes
  talentWatch?: boolean
  mainCeilings: ScoutMainCeilingReport
  hiddenPotential: HiddenPotentialSummary
  /** 每项隐藏属性自己的基础培养上限；与运动科学实验室同口径。 */
  hiddenCeilings?: Partial<Record<AttrKey, number>>
  /** 已由本俱乐部发起公开竞拍（联机）或底价签约（单机）的时间戳。 */
  launchedAt?: number
}

export type ScoutExpedition = {
  id: string
  position: ScoutExpeditionPosition
  level: ScoutLevel
  fee: number
  startedAt: number
  readyAt: number
  expiresAt: number
  candidates: ScoutExpeditionCandidate[]
}

export type VisibleScoutExpedition = ScoutExpedition | Omit<ScoutExpedition, 'candidates'>

function clampInt(value: number, min: number, max: number): number {
  return Math.round(Math.max(min, Math.min(max, value)))
}

function baseMainAttrCeiling(player: Player, key: AttrKey, isGk: boolean): number {
  const baseLimit = attrLimit(key, isGk)
  const hardLimit = attrHardLimit(key, isGk)
  const raw = player.ceilings?.[key]
  const current = Number.isFinite(raw) && raw > 0 ? Math.min(hardLimit, raw) : baseLimit
  const embedded = playerEmbeddedCeilingBonus(player, key, current)
  const baseFloor = Math.round(player.baseAttrs?.[key] ?? player.attrs[key] ?? 0)
  return clampInt(current - embedded, baseFloor, baseLimit)
}

function buildScoutEstimatedAttrs(
  player: Player,
  isGk: boolean,
  config: ScoutLevelConfig,
  rng: ReturnType<typeof derivedRng>,
): Attributes {
  const estimatedAttrs = {} as Attributes
  for (const key of ALL_ATTRIBUTES) {
    const value = player.attrs[key]
    if (!isGk && (GK_ATTRIBUTES as readonly string[]).includes(key)) estimatedAttrs[key] = 0
    else if (isMainAttr(key, isGk)) estimatedAttrs[key] = value
    else {
      const min = Math.max(0, Math.ceil(value - config.maxError))
      // 老范围仍沿用原来的报告分布；实际突破 20 后才使用新上限。
      const max = Math.min(value <= HIDDEN_ATTR_MAX ? HIDDEN_ATTR_MAX : HIDDEN_ATTR_HARD_MAX, Math.floor(value + config.maxError))
      estimatedAttrs[key] = min + rng.int(max - min + 1)
    }
  }
  return estimatedAttrs
}

/** 计算主属性基础上限与无加成参考峰值 CA（不泄露个人隐藏属性上限数值）。 */
export function buildScoutMainCeilings(
  player: Player,
  isGk: boolean,
  config: ScoutLevelConfig,
  rng: ReturnType<typeof derivedRng>,
): ScoutMainCeilingReport {
  const mainKeys = mainAttrsFor(isGk)
  const exactMain: Partial<Record<AttrKey, number>> = {}
  const peakAttrs = {} as Attributes
  for (const key of ALL_ATTRIBUTES) {
    if (!isGk && (GK_ATTRIBUTES as readonly string[]).includes(key)) {
      peakAttrs[key] = 0
    } else if (isMainAttr(key, isGk)) {
      const cap = baseMainAttrCeiling(player, key, isGk)
      exactMain[key] = cap
      peakAttrs[key] = cap
    } else {
      peakAttrs[key] = basePeakHiddenAttr(player, key)
    }
  }
  const exactPeakCa = clampInt(caOf(peakAttrs, isGk), 100, CA_MAX)

  if (config.ceilingMode === 'exact') {
    const attrs: Partial<Record<AttrKey, ScoutCeilingEntry>> = {}
    for (const key of mainKeys) {
      const exact = exactMain[key]!
      attrs[key] = { value: exact, min: exact, max: exact }
    }
    return { mode: 'exact', peakCa: exactPeakCa, peakCaMin: exactPeakCa, peakCaMax: exactPeakCa, attrs }
  }

  if (config.ceilingMode === 'approx') {
    const caErr = config.peakCaError
    const caOffset = rng.int(caErr * 2 + 1) - caErr
    const estPeakCa = clampInt(exactPeakCa + caOffset, 100, CA_MAX)
    const err = config.ceilingError ?? 20
    const attrs: Partial<Record<AttrKey, ScoutCeilingEntry>> = {}
    for (const key of mainKeys) {
      const exact = exactMain[key]!
      const floor = Math.round(player.baseAttrs?.[key] ?? player.attrs[key] ?? 0)
      const maxLim = attrLimit(key, isGk)
      const offset = rng.int(err * 2 + 1) - err
      const est = clampInt(exact + offset, floor, maxLim)
      attrs[key] = {
        value: est,
        min: clampInt(est - err, floor, maxLim),
        max: clampInt(est + err, floor, maxLim),
      }
    }
    return {
      mode: 'approx',
      peakCa: estPeakCa,
      peakCaMin: clampInt(estPeakCa - caErr, 100, CA_MAX),
      peakCaMax: clampInt(estPeakCa + caErr, 100, CA_MAX),
      attrs,
    }
  }

  if (config.ceilingMode === 'range') {
    const caErr = config.peakCaError
    const caJitterMax = Math.floor(caErr / 2)
    const caCenter = clampInt(exactPeakCa + (rng.int(caJitterMax * 2 + 1) - caJitterMax), 100, CA_MAX)
    const err = config.ceilingError ?? 50
    const jitterMax = Math.floor(err / 2)
    const attrs: Partial<Record<AttrKey, ScoutCeilingEntry>> = {}
    for (const key of mainKeys) {
      const exact = exactMain[key]!
      const floor = Math.round(player.baseAttrs?.[key] ?? player.attrs[key] ?? 0)
      const maxLim = attrLimit(key, isGk)
      const center = clampInt(exact + (rng.int(jitterMax * 2 + 1) - jitterMax), floor, maxLim)
      attrs[key] = {
        value: center,
        min: clampInt(center - err, floor, maxLim),
        max: clampInt(center + err, floor, maxLim),
      }
    }
    return {
      mode: 'range',
      peakCaMin: clampInt(caCenter - caErr, 100, CA_MAX),
      peakCaMax: clampInt(caCenter + caErr, 100, CA_MAX),
      attrs,
    }
  }

  // Level 1-2: 仅提供峰值 CA 区间（确保真实值严格落入区间且中点带抖动，避免反推）
  const caErr = config.peakCaError
  const caJitterMax = Math.floor(caErr / 2)
  const caCenter = clampInt(exactPeakCa + (rng.int(caJitterMax * 2 + 1) - caJitterMax), 100, CA_MAX)
  return {
    mode: 'ca_range',
    peakCaMin: clampInt(caCenter - caErr, 100, CA_MAX),
    peakCaMax: clampInt(caCenter + caErr, 100, CA_MAX),
  }
}

function cloneMainCeilings(ceilings: ScoutMainCeilingReport): ScoutMainCeilingReport {
  return {
    mode: ceilings.mode,
    peakCaMin: ceilings.peakCaMin,
    peakCaMax: ceilings.peakCaMax,
    ...(ceilings.peakCa !== undefined ? { peakCa: ceilings.peakCa } : {}),
    ...(ceilings.attrs
      ? {
          attrs: Object.fromEntries(
            Object.entries(ceilings.attrs).map(([key, entry]) => [key, entry ? { ...entry } : entry]),
          ) as Partial<Record<AttrKey, ScoutCeilingEntry>>,
        }
      : {}),
  }
}

function cloneHiddenPotential(potential: HiddenPotentialSummary): HiddenPotentialSummary {
  return {
    ...potential,
    strengths: [...potential.strengths],
    ...(potential.limits ? { limits: [...potential.limits] } : {}),
  }
}

export type ScoutPlayerResolver = (playerId: string) => Player | undefined

function findLocalScoutPlayer(game: Partial<GameState>, playerId: string): Player | undefined {
  for (const player of game.roster ?? []) {
    if (player.id === playerId) return player
  }
  for (const team of game.aiTeams ?? []) {
    for (const player of team.players ?? []) {
      if (player.id === playerId) return player
    }
  }
  for (const player of game.freeStars ?? []) {
    if (player.id === playerId) return player
  }
  for (const player of game.reserveStars ?? []) {
    if (player.id === playerId) return player
  }
  for (const listing of game.market?.listings ?? []) {
    if (listing.player.id === playerId) return listing.player
  }
  for (const team of Object.values(game.world?.transferTeams ?? {})) {
    for (const player of team.players ?? []) {
      if (player.id === playerId) return player
    }
  }
  return undefined
}

/** 按静态球星种子 ID 补算个人隐藏属性上限（用于已离队或跨池的真实球星旧报告）。 */
export function seedHiddenCeilingsFor(playerId: string): Partial<Record<AttrKey, number>> | undefined {
  const seed = seedById(playerId)
  return seed ? personalHiddenCeilingsOf(createPlayerFromSeed(seed)) : undefined
}

/** 判断保存的隐藏属性个人上限是否已覆盖当前球员全部应展示维度。 */
export function hasCompleteHiddenCeilings(
  ceilings: Partial<Record<AttrKey, number>> | undefined,
  isGk: boolean,
): boolean {
  if (!ceilings) return false
  for (const key of ALL_ATTRIBUTES) {
    if (isMainAttr(key, isGk) || (!isGk && (GK_ATTRIBUTES as readonly string[]).includes(key))) continue
    const val = ceilings[key]
    if (typeof val !== 'number' || !Number.isFinite(val)) return false
  }
  return true
}

/** 旧报告补算：优先从当前权威存档找原球员，其次使用外部跨区解析器，最后回落静态球星种子。 */
export function scoutHiddenCeilingsFor(
  game: GameState,
  playerId: string,
  resolvePlayer?: ScoutPlayerResolver,
): Partial<Record<AttrKey, number>> | undefined {
  const player = findLocalScoutPlayer(game, playerId) ?? resolvePlayer?.(playerId)
  return player ? personalHiddenCeilingsOf(player) : seedHiddenCeilingsFor(playerId)
}

function resolveVisibleHiddenCeilings(
  game: GameState,
  playerId: string,
  isGk: boolean,
  stored: Partial<Record<AttrKey, number>> | undefined,
  resolvePlayer?: ScoutPlayerResolver,
): Partial<Record<AttrKey, number>> | undefined {
  if (hasCompleteHiddenCeilings(stored, isGk)) return stored
  const fallback = scoutHiddenCeilingsFor(game, playerId, resolvePlayer)
  if (!stored) return fallback
  if (!fallback) return stored
  return { ...fallback, ...stored }
}

/** 为缺少隐藏属性上限的旧球探报告与旧外派候选补全落盘，避免跨区/离队/过期后显示为 —。 */
export function backfillScoutHiddenCeilings(
  game: GameState,
  now: number,
  resolvePlayer?: ScoutPlayerResolver,
  options: { includePending?: boolean } = {},
): boolean {
  let changed = false
  const includePending = options.includePending === true
  for (const report of game.scoutReports ?? []) {
    if (!includePending && (!Number.isFinite(now) || report.readyAt > now)) continue
    const isGk = report.isGk === true || (report.positions?.GK ?? 0) > 0
    if (hasCompleteHiddenCeilings(report.hiddenCeilings, isGk)) continue
    const resolved = resolveVisibleHiddenCeilings(game, report.playerId, isGk, report.hiddenCeilings, resolvePlayer)
    if (!resolved) continue
    report.hiddenCeilings = { ...resolved }
    changed = true
  }
  for (const exp of game.scoutExpeditions ?? []) {
    if (!includePending && (!Number.isFinite(now) || exp.readyAt > now)) continue
    for (const candidate of exp.candidates ?? []) {
      const isGk = candidate.isGk === true || (candidate.positions?.GK ?? 0) > 0
      if (hasCompleteHiddenCeilings(candidate.hiddenCeilings, isGk)) continue
      const resolved = resolveVisibleHiddenCeilings(game, candidate.playerId, isGk, candidate.hiddenCeilings, resolvePlayer)
      if (!resolved) continue
      candidate.hiddenCeilings = { ...resolved }
      changed = true
    }
  }
  return changed
}

function resolveExpeditionCandidatePrimary(
  candidate: Pick<ScoutExpeditionCandidate, 'playerId' | 'enName' | 'era' | 'positions' | 'detailedPositions' | 'primaryDetailedPosition'>,
): DetailedPosition | undefined {
  if (candidate.primaryDetailedPosition) return candidate.primaryDetailedPosition
  if (candidate.era !== 'random' && /^p\d+$/.test(candidate.playerId) && Object.hasOwn(NATURAL_STAR_POSITIONS, candidate.enName)) {
    return NATURAL_STAR_POSITIONS[candidate.enName][0]
  }
  return mainDetailedPosition({ positions: candidate.positions, detailedPositions: candidate.detailedPositions })
}

function primaryLineOf(player: Pick<Player, 'positions' | 'detailedPositions' | 'positionProfile'>): PositionLine {
  if (player.positions.GK > 0) return 'GK'
  const detailed = mainDetailedPosition(player)
  if (detailed) return POSITION_LINE_OF[detailed]
  if (player.positions.ST >= player.positions.CM && player.positions.ST >= player.positions.CB && player.positions.ST >= player.positions.W) return 'FW'
  if (player.positions.CB >= player.positions.CM && player.positions.CB >= player.positions.W) return 'DF'
  return 'MF'
}

/** 删除只针对当前存档且到期的报告，不返还费用。 */
export function deleteScoutReport(game: GameState, reportId: unknown, now: number): { ok: boolean; error?: string } {
  if (typeof reportId !== 'string' || !reportId || !Number.isSafeInteger(now) || now < 0 || !Array.isArray(game.scoutReports)) return { ok: false, error: '报告或时间无效' }
  const report = game.scoutReports.find(r => r.id === reportId)
  if (!report) return { ok: false, error: '报告不存在' }
  if (!Number.isFinite(report.readyAt) || report.readyAt > now) return { ok: false, error: '进行中的报告不能删除' }
  game.scoutReports = game.scoutReports.filter(r => r.id !== reportId)
  return { ok: true }
}

export function startScouting(game: GameState, player: Player, target: ScoutTarget, level: unknown, now: number): { ok: boolean; error?: string; report?: ScoutReport } {
  const fail = (error: string) => ({ ok: false, error })
  const config = SCOUT_LEVELS.find(item => item.level === level)
  if (!config) return fail('球探等级无效')
  if (!game || !Number.isSafeInteger(game.seed) || !Array.isArray(game.roster)) return fail('存档无效')
  const gameDayMs = game.season?.gameDayMs ?? GAME_DAY_MS
  const durationMs = Math.max(1, Math.round(config.days * gameDayMs * staffScoutingTimeMultiplier(game)))
  if (!Number.isSafeInteger(gameDayMs) || gameDayMs <= 0 || durationMs <= 0 || !Number.isSafeInteger(now) || now < 0 || !Number.isSafeInteger(now + durationMs)) return fail('时间无效')
  if (!player || typeof player.id !== 'string' || !player.id.trim() || typeof player.name !== 'string' || !player.attrs || !player.positions) return fail('球员无效')
  if (game.roster.some(own => own.id === player.id)) return fail('不能考察本队球员')
  if (!target || !['club', 'transfer', 'market'].includes(target.source) || (target.clubId !== undefined && (typeof target.clubId !== 'string' || !target.clubId.trim()))) return fail('目标无效')
  const clubId = target.clubId?.trim()
  if (target.source === 'club' && !clubId) return fail('俱乐部目标缺少俱乐部 ID')
  const reports = game.scoutReports ?? []
  if (!Array.isArray(reports) || reports.length >= MAX_SCOUT_REPORTS) return fail('球探报告已满或无效')
  if (reports.some(r => r && r.source === target.source && (r.clubId?.trim() || undefined) === clubId && r.playerId === player.id && r.readyAt > now)) return fail('已有未完成的球探报告')
  if (!POSITIONS.every(key => Number.isFinite(player.positions[key]) && player.positions[key] >= 0 && player.positions[key] <= 100)) return fail('位置无效')
  const isGk = player.positions.GK > 0
  if (!ALL_ATTRIBUTES.every(key => Number.isFinite(player.attrs[key]) && player.attrs[key] >= 0 && (isMainAttr(key, isGk) || (!isGk && (GK_ATTRIBUTES as readonly string[]).includes(key)) || player.attrs[key] <= HIDDEN_ATTR_HARD_MAX))) return fail('属性无效')
  const detached = { ...game, economy: game.economy && { ...game.economy } }
  const economy = economyOf(detached)
  const fee = effectiveScoutFee(detached, config.fee)
  if (!Number.isSafeInteger(economy.balance) || availableClubOperatingFunds(detached) < fee) return fail('余额不足或无效')
  const snapshot = ALL_ATTRIBUTES.map(key => player.attrs[key])
  const seedKey = JSON.stringify([player.id, target.source, clubId ?? null, config.level, player.version ?? 0, isGk, snapshot])
  const effectiveConfig = staffAdjustedScoutConfig(game, config)
  const rng = derivedRng(game.seed, seedKey)
  const estimatedAttrs = buildScoutEstimatedAttrs(player, isGk, effectiveConfig, rng)
  const ceilingRng = derivedRng(game.seed, `${seedKey}:main-ceilings`)
  const mainCeilings = buildScoutMainCeilings(player, isGk, effectiveConfig, ceilingRng)
  const ledger = game as GameState & { scoutReportSeq?: number }
  const sequence = Number.isSafeInteger(ledger.scoutReportSeq) && (ledger.scoutReportSeq ?? 0) >= 0 ? ledger.scoutReportSeq! + 1 : 1
  if (!Number.isSafeInteger(sequence)) return fail('球探报告编号已耗尽')
  const hiddenPotential = hiddenPotentialSummary(player, { includeLimits: config.level >= 3 })
  const primaryDetailedPosition = mainDetailedPosition(player)
  const report: ScoutReport = {
    id: `scout-seq-${game.seed}-${now}-${sequence}`, playerId: player.id, playerName: player.name,
    source: target.source, ...(clubId ? { clubId } : {}), level: config.level, fee,
    startedAt: now, readyAt: now + durationMs,
    positions: { ...player.positions },
    ...(player.detailedPositions ? { detailedPositions: { ...player.detailedPositions } } : {}),
    ...(primaryDetailedPosition ? { primaryDetailedPosition } : {}),
    isGk, estimatedAttrs, snapshotLabel: player.version > 0 ? `装备版本 v${player.version}` : '原始版本',
    ...(player.styleImprint ? { styleImprint: { ...player.styleImprint } } : {}),
    ...((target.source === 'club' || target.source === 'transfer') && (player.contract?.releaseClause || player.contract?.relegationReleaseClause || player.contract?.expiresSeason)
      ? {
          intel: {
            ...(player.contract?.releaseClause ? { releaseClause: player.contract.releaseClause } : {}),
            ...(player.contract?.relegationReleaseClause ? { relegationReleaseClause: player.contract.relegationReleaseClause } : {}),
            ...(player.contract?.expiresSeason ? { expiresSeason: player.contract.expiresSeason } : {}),
          },
        }
      : {}),
    mainCeilings,
    hiddenPotential,
    hiddenCeilings: personalHiddenCeilingsOf(player),
    ...(player.talentWatch && (player.age ?? 99) <= 19 ? { talentWatch: true } : {}),
  }
  game.economy = economy
  spendTransferFunds(game, fee)
  ledger.scoutReportSeq = sequence
  game.scoutReports = [...reports, report]
  return { ok: true, report }
}

/** 球探外派每日剩余次数（按北京时间 00:00 重置；运动科学实验室满级 25/25 额外 +1 次）。 */
export function scoutExpeditionQuota(
  game: Pick<GameState, 'scoutExpeditionDaily' | 'economy' | 'season'>,
  now = Date.now(),
): { used: number; remaining: number; limit: number; resetAt: number } {
  const day = beijingDayIndex(now)
  const limit = SCOUT_EXPEDITION_DAILY_LIMIT + analyticsBonusExpeditions(activeFacilityStage(game, 'analytics'))
  const used = game.scoutExpeditionDaily?.day === day && Number.isFinite(game.scoutExpeditionDaily.used)
    ? Math.max(0, Math.floor(game.scoutExpeditionDaily.used))
    : 0
  return {
    used,
    remaining: Math.max(0, limit - used),
    limit,
    resetAt: nextBeijingMidnight(now),
  }
}

export function isScoutExpeditionPosition(value: unknown): value is ScoutExpeditionPosition {
  return value === 'ALL' || value === 'GK' || value === 'DF' || value === 'MF' || value === 'FW'
}

/** 派球探主动发掘不在当前自由市场的候选球员（方案 A：先独占验货，看中后再发起公开首拍）。 */
export function startScoutExpedition(
  game: GameState,
  offMarketPool: readonly Player[],
  position: unknown,
  level: unknown,
  now: number,
): { ok: boolean; error?: string; expedition?: ScoutExpedition } {
  const fail = (error: string) => ({ ok: false, error })
  if (!isScoutExpeditionPosition(position)) return fail('外派目标位置无效')
  const expConfig = SCOUT_EXPEDITION_LEVELS.find((item) => item.level === level)
  const scoutConfig = SCOUT_LEVELS.find((item) => item.level === level)
  if (!expConfig || !scoutConfig) return fail('球探等级无效')
  if (!game || !Number.isSafeInteger(game.seed) || !Array.isArray(game.roster)) return fail('存档无效')
  const gameDayMs = game.season?.gameDayMs ?? GAME_DAY_MS
  const durationMs = Math.max(1, Math.round(expConfig.days * gameDayMs * staffScoutingTimeMultiplier(game)))
  const windowMs = scoutExpeditionWindowMs(gameDayMs)
  if (
    !Number.isSafeInteger(gameDayMs) ||
    gameDayMs <= 0 ||
    durationMs <= 0 ||
    !Number.isSafeInteger(now) ||
    now < 0 ||
    !Number.isSafeInteger(now + durationMs + windowMs)
  ) {
    return fail('时间无效')
  }
  const existing = Array.isArray(game.scoutExpeditions) ? game.scoutExpeditions : []
  if (existing.some((exp) => exp && Number.isFinite(exp.readyAt) && exp.readyAt > now)) {
    return fail('已有进行中的球探外派任务，请等待本次外派返回')
  }
  const quota = scoutExpeditionQuota(game, now)
  if (quota.remaining <= 0) {
    return fail(`今日球探外派次数已用完（每日 ${quota.limit} 次，北京时间 00:00 刷新）`)
  }
  const detached = { ...game, economy: game.economy && { ...game.economy } }
  const economy = economyOf(detached)
  const fee = effectiveScoutFee(detached, expConfig.fee)
  if (!Number.isSafeInteger(economy.balance) || availableClubOperatingFunds(detached) < fee) {
    const label = transferBudgetAvailable(detached) > 0 ? '转会预算与余额合计不足' : '余额不足'
    return fail(`${label}：${expConfig.level}级外派需要 ${fee.toLocaleString()}`)
  }

  const ownIds = new Set(game.roster.map((p) => p.id))
  const recentIds = new Set<string>()
  for (const exp of existing) {
    if (!exp || exp.expiresAt <= now) continue
    for (const c of exp.candidates ?? []) recentIds.add(c.playerId)
  }

  const eligible: Player[] = []
  const seen = new Set<string>()
  for (const raw of offMarketPool) {
    if (!raw || typeof raw.id !== 'string' || !raw.id || seen.has(raw.id) || ownIds.has(raw.id) || recentIds.has(raw.id)) continue
    if (!raw.attrs || !raw.positions || !POSITIONS.every((k) => Number.isFinite(raw.positions[k]) && raw.positions[k] >= 0 && raw.positions[k] <= 100)) continue
    if (position !== 'ALL' && primaryLineOf(raw) !== position) continue
    seen.add(raw.id)
    eligible.push(raw)
  }
  if (eligible.length === 0) {
    return fail(position === 'ALL' ? '当前暂无不在市场的候选球员，请稍后再试' : '当前该位置暂无不在市场的候选球员，请换个位置或选择「不限位置」')
  }

  const ledger = game as GameState & { scoutExpeditionSeq?: number }
  const sequence = Number.isSafeInteger(ledger.scoutExpeditionSeq) && (ledger.scoutExpeditionSeq ?? 0) >= 0 ? ledger.scoutExpeditionSeq! + 1 : 1
  if (!Number.isSafeInteger(sequence)) return fail('球探外派编号已耗尽')

  const pickRng = derivedRng(game.seed, JSON.stringify(['scout-expedition-pick', sequence, now, position, expConfig.level, eligible.length]))
  const poolCopy = [...eligible]
  const picked: Player[] = []
  const targetCount = Math.min(expConfig.count, poolCopy.length)
  for (let i = 0; i < targetCount; i++) {
    const weights = poolCopy.map((p) => {
      if (expConfig.caWeightPower <= 0) return 1
      const ca = initialDisplayCA(p)
      return Math.pow(Math.max(10, ca - 140), expConfig.caWeightPower)
    })
    const totalWeight = weights.reduce((sum, w) => sum + w, 0)
    let roll = pickRng.float() * totalWeight
    let chosenIdx = poolCopy.length - 1
    for (let j = 0; j < poolCopy.length; j++) {
      roll -= weights[j]
      if (roll <= 0) {
        chosenIdx = j
        break
      }
    }
    picked.push(poolCopy.splice(chosenIdx, 1)[0])
  }

  const effectiveScoutConfig = staffAdjustedScoutConfig(game, scoutConfig)
  const candidates: ScoutExpeditionCandidate[] = picked.map((raw) => {
    const base = untrainedPlayer(raw)
    const isGk = base.positions.GK > 0
    const snapshot = ALL_ATTRIBUTES.map((key) => base.attrs[key])
    const seedKey = JSON.stringify([base.id, 'expedition', expConfig.level, isGk, snapshot])
    const estimatedAttrs = buildScoutEstimatedAttrs(base, isGk, effectiveScoutConfig, derivedRng(game.seed, seedKey))
    const mainCeilings = buildScoutMainCeilings(base, isGk, effectiveScoutConfig, derivedRng(game.seed, `${seedKey}:main-ceilings`))
    const hiddenPotential = hiddenPotentialSummary(base, { includeLimits: scoutConfig.level >= 3 })
    const primaryDetailedPosition = mainDetailedPosition(base) ?? mainDetailedPosition(raw)
    return {
      playerId: base.id,
      playerName: base.name,
      enName: base.enName,
      country: base.country,
      era: base.era,
      age: base.age ?? 24,
      foot: base.foot,
      height: base.height,
      ...(base.traitId ? { traitId: base.traitId } : {}),
      skills: [...base.skills],
      ...(base.skillTiers ? { skillTiers: { ...base.skillTiers } } : {}),
      baseCa: Math.round(initialDisplayCA(base) * 10) / 10,
      openingBid: basePlayerMarketValue(base, valuationSeasonOf(game)),
      positions: { ...base.positions },
      ...(base.detailedPositions ? { detailedPositions: { ...base.detailedPositions } } : {}),
      ...(primaryDetailedPosition ? { primaryDetailedPosition } : {}),
      isGk,
      estimatedAttrs,
      mainCeilings,
      hiddenPotential,
      hiddenCeilings: personalHiddenCeilingsOf(base),
      ...(base.talentWatch && (base.age ?? 99) <= 19 ? { talentWatch: true } : {}),
    }
  })

  const readyAt = now + durationMs
  const expedition: ScoutExpedition = {
    id: `exp-seq-${game.seed}-${now}-${sequence}`,
    position,
    level: expConfig.level,
    fee,
    startedAt: now,
    readyAt,
    expiresAt: readyAt + windowMs,
    candidates,
  }

  game.economy = economy
  spendTransferFunds(game, fee)
  ledger.scoutExpeditionSeq = sequence
  game.scoutExpeditionDaily = { day: beijingDayIndex(now), used: quota.used + 1 }
  // 保留最新记录并裁剪过期历史，避免存档无限膨胀
  const retained = [...existing, expedition]
  while (retained.length > MAX_SCOUT_EXPEDITIONS) {
    const expiredIdx = retained.findIndex((item) => item.expiresAt <= now)
    if (expiredIdx >= 0) retained.splice(expiredIdx, 1)
    else retained.shift()
  }
  game.scoutExpeditions = retained
  return { ok: true, expedition }
}

/** 校验某条外派发现候选人是否可发起公开竞拍（联机）或签约（单机）。 */
export function validateScoutExpeditionLaunch(
  game: Pick<GameState, 'scoutExpeditions'>,
  expeditionId: unknown,
  playerId: unknown,
  now: number,
): { ok: true; expedition: ScoutExpedition; candidate: ScoutExpeditionCandidate } | { ok: false; error: string } {
  if (typeof expeditionId !== 'string' || !expeditionId || typeof playerId !== 'string' || !playerId) {
    return { ok: false, error: '外派任务或球员 ID 无效' }
  }
  const expedition = (game.scoutExpeditions ?? []).find((item) => item.id === expeditionId)
  if (!expedition) return { ok: false, error: '找不到该球探外派记录' }
  if (!Number.isFinite(expedition.readyAt) || expedition.readyAt > now) {
    return { ok: false, error: '球探尚未返回，完成后才能操作' }
  }
  if (!Number.isFinite(expedition.expiresAt) || now >= expedition.expiresAt) {
    return { ok: false, error: '本次球探外派推荐已超过 12 小时有效期，请重新外派' }
  }
  const candidate = (expedition.candidates ?? []).find((item) => item.playerId === playerId)
  if (!candidate) return { ok: false, error: '该球员不在本次外派发现名单中' }
  if (candidate.launchedAt !== undefined) {
    return { ok: false, error: '你已对该推荐球员发起过操作' }
  }
  return { ok: true, expedition, candidate }
}

/** 删除已完成或过期的球探外派记录，不退费。 */
export function deleteScoutExpedition(game: GameState, expeditionId: unknown, now: number): { ok: boolean; error?: string } {
  if (typeof expeditionId !== 'string' || !expeditionId || !Number.isSafeInteger(now) || now < 0 || !Array.isArray(game.scoutExpeditions)) {
    return { ok: false, error: '外派记录或时间无效' }
  }
  const exp = game.scoutExpeditions.find((item) => item.id === expeditionId)
  if (!exp) return { ok: false, error: '外派记录不存在' }
  if (!Number.isFinite(exp.readyAt) || exp.readyAt > now) return { ok: false, error: '进行中的球探外派不能删除' }
  game.scoutExpeditions = game.scoutExpeditions.filter((item) => item.id !== expeditionId)
  return { ok: true }
}

/** 市场考察从开始到报告完成后 12 小时内有效；只影响仍在市场池中的球员。 */
export function scoutKeepsOnMarket(game: Pick<GameState, 'scoutReports' | 'season'>, playerId: string, now: number): boolean {
  const day = game.season?.gameDayMs ?? GAME_DAY_MS
  if (!Number.isFinite(now) || !Number.isSafeInteger(day) || day <= 0 || !Array.isArray(game.scoutReports)) return false
  const grace = scoutMarketGraceMs(day)
  return game.scoutReports.some(r => r?.source === 'market' && r.playerId === playerId &&
    Number.isFinite(r.startedAt) && Number.isFinite(r.readyAt) && r.startedAt <= now && now < r.readyAt + grace)
}

/** Pending reports intentionally have no position data, ceilings, intel, or estimates. All returned objects are detached. */
export type VisibleScoutReport = ScoutReport | Omit<ScoutReport, 'positions' | 'detailedPositions' | 'primaryDetailedPosition' | 'estimatedAttrs' | 'isGk' | 'intel' | 'mainCeilings' | 'hiddenPotential' | 'hiddenCeilings'>
export function visibleScoutReports(
  game: GameState,
  now: number,
  resolvePlayer?: ScoutPlayerResolver,
): VisibleScoutReport[] {
  if (!Array.isArray(game.scoutReports)) return []
  return game.scoutReports.map(report => {
    const { positions, detailedPositions, primaryDetailedPosition, estimatedAttrs, isGk, intel, mainCeilings, hiddenPotential, hiddenCeilings, ...metadata } = report
    if (!Number.isFinite(now) || now < report.readyAt) return metadata
    const gkFlag = isGk === true || (positions?.GK ?? 0) > 0
    const resolvedHiddenCeilings = resolveVisibleHiddenCeilings(game, report.playerId, gkFlag, hiddenCeilings, resolvePlayer)
    return {
      ...metadata,
      positions: { ...positions },
      ...(detailedPositions ? { detailedPositions: { ...detailedPositions } } : {}),
      ...(primaryDetailedPosition ? { primaryDetailedPosition } : {}),
      estimatedAttrs: { ...estimatedAttrs },
      isGk,
      ...(intel ? { intel: { ...intel } } : {}),
      ...(mainCeilings ? { mainCeilings: cloneMainCeilings(mainCeilings) } : {}),
      ...(hiddenPotential ? { hiddenPotential: cloneHiddenPotential(hiddenPotential) } : {}),
      ...(resolvedHiddenCeilings ? { hiddenCeilings: { ...resolvedHiddenCeilings } } : {}),
    }
  })
}

/** 进行中的球探外派不泄露任何发掘出的候选人；完成后返回分离副本。 */
export function visibleScoutExpeditions(
  game: GameState,
  now: number,
  resolvePlayer?: ScoutPlayerResolver,
): VisibleScoutExpedition[] {
  if (!Array.isArray(game.scoutExpeditions)) return []
  return game.scoutExpeditions.map((exp) => {
    const { candidates, ...metadata } = exp
    if (!Number.isFinite(now) || now < exp.readyAt) return metadata
    return {
      ...metadata,
      candidates: (candidates ?? []).map((c) => {
        const primaryDetailedPosition = resolveExpeditionCandidatePrimary(c)
        const gkFlag = c.isGk === true || (c.positions?.GK ?? 0) > 0
        const resolvedHiddenCeilings = resolveVisibleHiddenCeilings(game, c.playerId, gkFlag, c.hiddenCeilings, resolvePlayer)
        return {
          ...c,
          skills: [...c.skills],
          ...(c.skillTiers ? { skillTiers: { ...c.skillTiers } } : {}),
          positions: { ...c.positions },
          ...(c.detailedPositions ? { detailedPositions: { ...c.detailedPositions } } : {}),
          ...(primaryDetailedPosition ? { primaryDetailedPosition } : {}),
          estimatedAttrs: { ...c.estimatedAttrs },
          mainCeilings: cloneMainCeilings(c.mainCeilings),
          hiddenPotential: cloneHiddenPotential(c.hiddenPotential),
          ...(resolvedHiddenCeilings ? { hiddenCeilings: { ...resolvedHiddenCeilings } } : {}),
        }
      }),
    }
  })
}
