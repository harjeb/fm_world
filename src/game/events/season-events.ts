// Unified Season Events Hub (S3+):
// - S3: 3D Penalty Shootout ("十二码之夜" · 9 stages + unified season environment)
// - S4: 2D TCG Draft Swiss Cup ("星秀轮抽杯" · 8-player pod draft + 4-round Swiss)

import { CLASSIC_CUP_MIN_SEASON, CLASSIC_FINISH_REWARDS, CLASSIC_REWARD_TIERS, type ClassicFinish } from './classic-cup.ts'
import type { GameState, LegendBook, SkillBookId } from '../types.ts'
import { beijingDayIndex, nextBeijingMidnight } from '../calendar.ts'
import { economyOf } from '../economy.ts'
import { addLegendBook, ensureLegendBooks, hasLegendBook } from '../legend-books.ts'
import { ensureShop } from '../shop.ts'
import { seasonEnvironmentFor, type PitchEnvironment } from '../penalty/environment.ts'
import { STANDARD, type Kick, type Point, type Result } from '../penalty/practice.ts'
import {
  computeDraftStandings,
  createDraftCupRun,
  DRAFT_POOL_THEMES,
  draftThemeForSeason,
  pickDraftCard,
  simulateCurrentSwissRound,
  startLiveSwissMatch,
  updateDraftPlayerLineup,
  type DraftCupState,
  type DraftPoolThemeId,
} from './draft-cup.ts'

import {
  claimDailyPitchCardPacks,
  claimPitchCardBookReward,
  craftPitchCard,
  createInitialPitchCardLadder,
  dismissFinishedPitchCardMatch,
  ensurePitchCardCollection,
  forfeitPitchCardMatch,
  openPitchCardPacks,
  PITCH_CARDS_DECK_SIZE,
  PITCH_CARDS_MIN_SEASON,
  savePitchCardDeck,
  startPitchCardMatch,
  stepPitchCardPlayerMove,
  type PitchCardCoachStyle,
  type PitchCardGhostSnapshot,
  type PitchCardLadderState,
  type PitchCardMove,
  type PitchCardPackPull,
} from './pitch-cards/index.ts'

import { MATCH_PREDICTION_MIN_SEASON } from './match-prediction.ts'
import {
  abandonBrawlPeriod,
  chooseBrawlArchetype,
  claimBrawlBookReward,
  ensureMutationBrawlState,
  isMutationBrawlUnlocked,
  MUTATION_BRAWL_MIN_SEASON,
  pickBrawlRinger,
  simulateBrawlRound,
  startBrawlLiveMatch,
  startBrawlPeriod,
  updateBrawlLineup,
  type BrawlArchetypeId,
  type MutationBrawlState,
} from './mutation-brawl.ts'

export const EVENT_DAILY_LIMIT = 4
export const EVENT_STAGE_COUNT = 9
export const MAX_STAGES_PER_PLAYER = 3
export const STAGE_3_REWARD_COINS = 350_000
export const STAGE_6_REWARD_COINS = 650_000
export const DUPLICATE_ALL_BOOKS_SHOP_POINTS = 300

export type SeasonEventMode = 'penalty' | 'draft' | 'classic' | 'pitch_cards' | 'match_prediction' | 'mutation_brawl'

/** 正式挑战使用同一名对手；不读取俱乐部阵容或门将属性。 */
export const PENALTY_EVENT_KEEPER = {
  id: 'event-penalty-keeper',
  name: '活动专用门将',
  number: 1,
  height: 190,
  ability: { ...STANDARD },
} as const

export const PENALTY_GRAND_REWARD_BOOK: SkillBookId = 'lg_low_drive'
export const PENALTY_REWARD_BOOKS: readonly SkillBookId[] = [PENALTY_GRAND_REWARD_BOOK]
export const DRAFT_REWARD_BOOKS: readonly SkillBookId[] = ['lg_calm_mind', 'lg_vision_master', 'lg_peak_striker']

export interface StageTrackProgress {
  cleared: number
  stage3Claimed?: boolean
  stage6Claimed?: boolean
  chosenBook?: SkillBookId
  shopFallbackClaimed?: boolean
  /** Distinct stage numbers (1..9) each player has participated in (capped at MAX_STAGES_PER_PLAYER). */
  playerStages?: Record<string, number[]>
}

export interface SeasonEventsState {
  version: 1
  seasonIndex: number
  dailyAttempts: { day: number; used: number }
  penalty: StageTrackProgress
  draft?: DraftCupState
  draftBestRankRewarded?: number
  draftBookChosen?: SkillBookId
  pitchCards?: PitchCardLadderState
  mutationBrawl?: MutationBrawlState
}

export const SEASON_EVENTS_MIN_SEASON = 3
export const DRAFT_EVENT_MIN_SEASON = 4
export const ENABLED_SEASON_EVENT_MODES: readonly SeasonEventMode[] = ['penalty', 'draft', 'classic', 'pitch_cards', 'match_prediction', 'mutation_brawl']

export function isSeasonEventsOpen(game: GameState): boolean {
  return (game.season?.index ?? 1) >= SEASON_EVENTS_MIN_SEASON
}

export function featuredEventForSeason(seasonIndex: number): SeasonEventMode {
  const s = Math.floor(seasonIndex)
  if (s >= MUTATION_BRAWL_MIN_SEASON) return 'mutation_brawl'
  if (s >= MATCH_PREDICTION_MIN_SEASON) return 'match_prediction'
  if (s >= PITCH_CARDS_MIN_SEASON) return 'pitch_cards'
  if (s >= CLASSIC_CUP_MIN_SEASON) return 'classic'
  return s >= DRAFT_EVENT_MIN_SEASON ? 'draft' : 'penalty'
}

export function enabledSeasonEventModesForSeason(seasonIndex: number): readonly SeasonEventMode[] {
  if (Math.floor(seasonIndex) < SEASON_EVENTS_MIN_SEASON) return []
  return [featuredEventForSeason(seasonIndex)]
}

export function isSeasonEventModeEnabled(mode: SeasonEventMode, seasonIndex?: number): boolean {
  if (seasonIndex === undefined) return ENABLED_SEASON_EVENT_MODES.includes(mode)
  return enabledSeasonEventModesForSeason(seasonIndex).includes(mode)
}

export function draftEventUnlockAt(game: GameState): number | undefined {
  if ((game.season?.index ?? 1) < DRAFT_EVENT_MIN_SEASON) return undefined
  const startedAt = game.world?.seasonStartedAt
  return typeof startedAt === 'number' && Number.isFinite(startedAt) ? startedAt : undefined
}

export function isDraftEventUnlocked(game: GameState, now = Date.now()): boolean {
  if (!isSeasonEventModeEnabled('draft', game.season?.index ?? 1)) return false
  const unlockAt = draftEventUnlockAt(game)
  return unlockAt === undefined || now >= unlockAt
}

function formatBeijingUnlockTime(at: number): string {
  return new Date(at).toLocaleString('zh-CN', {
    timeZone: 'Asia/Shanghai',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
}

function draftGateError(game: GameState, now: number): string | undefined {
  const seasonIndex = game.season?.index ?? 1
  if (!isSeasonEventModeEnabled('draft', seasonIndex)) return seasonModeClosedError(seasonIndex)
  if (!isDraftEventUnlocked(game, now)) {
    const unlockAt = draftEventUnlockAt(game)!
    return `「星秀轮抽杯」将于 S${seasonIndex} 正式开赛（北京时间 ${formatBeijingUnlockTime(unlockAt)}）解锁，请届时再来`
  }
  return undefined
}

export function ensureSeasonEvents(game: GameState, now = Date.now()): SeasonEventsState {
  const day = beijingDayIndex(now)
  const seasonIndex = game.season?.index ?? 1
  if (!game.seasonEvents || game.seasonEvents.version !== 1) {
    game.seasonEvents = {
      version: 1,
      seasonIndex,
      dailyAttempts: { day, used: 0 },
      penalty: { cleared: 0 },
    }
  }
  const ev = game.seasonEvents
  if (ev.seasonIndex !== seasonIndex) {
    ev.seasonIndex = seasonIndex
    ev.penalty = { cleared: 0 }
    delete ev.draft
    delete ev.draftBestRankRewarded
    delete ev.draftBookChosen
    if (ev.pitchCards) {
      ensurePitchCardCollection(ev.pitchCards)
      const keptDeck = [...ev.pitchCards.deck]
      const keptName = ev.pitchCards.deckName
      const keptStyle = ev.pitchCards.coachStyle
      const keptCollection = { ...ev.pitchCards.collection }
      const keptPacks = ev.pitchCards.packs
      const keptDust = ev.pitchCards.dust
      const keptPacksOpened = ev.pitchCards.packsOpened
      const keptDailyPackDay = ev.pitchCards.dailyPackDay
      const keptMatchPackDay = ev.pitchCards.matchPackDay
      const keptMatchPacksToday = ev.pitchCards.matchPacksToday
      ev.pitchCards = createInitialPitchCardLadder()
      ev.pitchCards.collection = keptCollection
      ev.pitchCards.packs = keptPacks
      ev.pitchCards.dust = keptDust
      ev.pitchCards.packsOpened = keptPacksOpened
      ev.pitchCards.dailyPackDay = keptDailyPackDay
      ev.pitchCards.matchPackDay = keptMatchPackDay
      ev.pitchCards.matchPacksToday = keptMatchPacksToday
      if (keptDeck.length === PITCH_CARDS_DECK_SIZE) {
        ev.pitchCards.deck = keptDeck
        ev.pitchCards.deckName = keptName
        ev.pitchCards.coachStyle = keptStyle
      }
      ensurePitchCardCollection(ev.pitchCards)
    }
  }
  if (!ev.penalty) ev.penalty = { cleared: 0 }
  if (ev.dailyAttempts.day !== day) {
    ev.dailyAttempts = { day, used: 0 }
  }
  return ev
}

export function ensurePitchCards(game: GameState, now = Date.now()): PitchCardLadderState {
  const ev = ensureSeasonEvents(game, now)
  if (!ev.pitchCards || ev.pitchCards.version !== 1) {
    ev.pitchCards = createInitialPitchCardLadder()
  }
  ensurePitchCardCollection(ev.pitchCards)
  return ev.pitchCards
}

export function eventDailyQuota(game: GameState, now = Date.now()): {
  remaining: number
  limit: number
  resetAt: number
} {
  const ev = ensureSeasonEvents(game, now)
  return {
    remaining: Math.max(0, EVENT_DAILY_LIMIT - ev.dailyAttempts.used),
    limit: EVENT_DAILY_LIMIT,
    resetAt: nextBeijingMidnight(now),
  }
}

export function consumeEventAttempt(game: GameState, now = Date.now()): { ok: boolean; error?: string } {
  const ev = ensureSeasonEvents(game, now)
  if (ev.dailyAttempts.used >= EVENT_DAILY_LIMIT) {
    return { ok: false, error: '今日活动挑战次数已用完（北京时间 00:00 刷新）！' }
  }
  ev.dailyAttempts.used++
  return { ok: true }
}

export interface PenaltyStageDef {
  stage: number
  title: string
  sceneDesc?: string
  goalDesc: string
  keeperless?: boolean
  forcedKick?: Kick
  forcedOutside?: boolean
  keeperBias?: 'left' | 'right' | 'early' | 'mixed'
}

export const PENALTY_STAGES: readonly PenaltyStageDef[] = [
  { stage: 1, title: '校准脚感', goalDesc: '1/3 球', keeperless: true },
  { stage: 2, title: '贴地下角', sceneDesc: '推射 · 下角', goalDesc: '1/3 球', forcedKick: 'push' },
  { stage: 3, title: '自由主罚', goalDesc: '2/3 球' },
  { stage: 4, title: '门前决胜', goalDesc: '2/3 球' },
  { stage: 5, title: '外脚背', sceneDesc: '外脚背', goalDesc: '1/3 球', forcedKick: 'snap', forcedOutside: true, keeperBias: 'right' },
  { stage: 6, title: '先动门将', sceneDesc: '预判扑救', goalDesc: '2/3 球', keeperBias: 'early' },
  { stage: 7, title: '连续点射', goalDesc: '2/3 球' },
  { stage: 8, title: '高压对决', goalDesc: '3/4 球', keeperBias: 'mixed' },
  { stage: 9, title: '十二码决赛', sceneDesc: '决赛', goalDesc: '4/5 球', keeperBias: 'mixed' },
]

export function playerParticipatedStages(track: StageTrackProgress, playerId: string): number[] {
  const list = track.playerStages?.[playerId]
  return Array.isArray(list) ? list : []
}

export function canPlayerJoinStage(track: StageTrackProgress, playerId: string, stage: number): boolean {
  const used = playerParticipatedStages(track, playerId)
  return used.includes(stage) || used.length < MAX_STAGES_PER_PLAYER
}

export function recordPlayerStageParticipation(
  track: StageTrackProgress,
  playerId: string,
  stage: number,
): { ok: boolean; error?: string } {
  if (!canPlayerJoinStage(track, playerId, stage)) {
    return { ok: false, error: `每名球员最多参与 ${MAX_STAGES_PER_PLAYER} 关，请更换主罚球员` }
  }
  track.playerStages ??= {}
  const prev = track.playerStages[playerId] ?? []
  if (!prev.includes(stage)) {
    track.playerStages[playerId] = [...prev, stage]
  }
  return { ok: true }
}

export function eventStageStartIssue(
  game: GameState,
  mode: 'penalty',
  stage: number,
  playerId: string,
  now = Date.now(),
): string | undefined {
  if (!Number.isInteger(stage) || stage < 1 || stage > EVENT_STAGE_COUNT) return '关卡编号无效'
  const track = ensureSeasonEvents(game, now)[mode]
  if (stage > track.cleared + 1) return '请先通关前置关卡'
  if (game.activeMatch) return '比赛进行中，稍后再挑战'
  if (eventDailyQuota(game, now).remaining <= 0) return '今日挑战次数已用完'
  if (!game.roster.some((p) => p.id === playerId && !p.positions.GK)) return '请选择可出战的外场主罚球员'
  if (!canPlayerJoinStage(track, playerId, stage)) return `每名球员最多参与 ${MAX_STAGES_PER_PLAYER} 关，请更换主罚球员`
}

export function currentSeasonEnvironment(game: GameState): PitchEnvironment {
  return seasonEnvironmentFor(game.season.index)
}

export function markEventStageCleared(
  game: GameState,
  mode: 'penalty',
  stage: number,
  now = Date.now(),
): { newlyCleared: boolean; autoCoins: number } {
  const ev = ensureSeasonEvents(game, now)
  const track = ev[mode]
  let newlyCleared = false
  let autoCoins = 0
  if (stage === track.cleared + 1 && stage <= EVENT_STAGE_COUNT) {
    track.cleared = stage
    newlyCleared = true
  }
  if (track.cleared >= 3 && !track.stage3Claimed) {
    track.stage3Claimed = true
    economyOf(game).balance += STAGE_3_REWARD_COINS
    autoCoins += STAGE_3_REWARD_COINS
  }
  if (track.cleared >= 6 && !track.stage6Claimed) {
    track.stage6Claimed = true
    economyOf(game).balance += STAGE_6_REWARD_COINS
    autoCoins += STAGE_6_REWARD_COINS
  }
  return { newlyCleared, autoCoins }
}

export function claimStage9ThemeBook(
  game: GameState,
  mode: 'penalty',
  bookId?: SkillBookId,
  now = Date.now(),
): { ok: boolean; error?: string; fallbackPoints?: number } {
  const ev = ensureSeasonEvents(game, now)
  const track = ev[mode]
  if (track.cleared < EVENT_STAGE_COUNT) return { ok: false, error: '通关第 9 关后才能领取彩书奖励' }
  if (track.chosenBook || track.shopFallbackClaimed) return { ok: false, error: '通关彩书奖励已领取' }
  const allowed = PENALTY_REWARD_BOOKS
  const targetBook = bookId ?? allowed[0]
  if (!allowed.includes(targetBook)) return { ok: false, error: '不在可领取奖励列表中' }

  ensureLegendBooks(game)
  const allOwned = allowed.every((id) => hasLegendBook(game, id, 'rainbow'))
  if (allOwned) {
    ensureShop(game)
    game.shop!.points += DUPLICATE_ALL_BOOKS_SHOP_POINTS
    track.shopFallbackClaimed = true
    return { ok: true, fallbackPoints: DUPLICATE_ALL_BOOKS_SHOP_POINTS }
  }
  if (hasLegendBook(game, targetBook, 'rainbow')) {
    return { ok: false, error: '你已拥有这本彩色技能书，请选择尚未拥有的另一本' }
  }
  addLegendBook(game, targetBook, 'rainbow')
  track.chosenBook = targetBook
  return { ok: true }
}

export const DRAFT_RANK_REWARDS: Record<number, { money: number; shopPoints: number; canPickBook: boolean }> = {
  1: { money: 1_200_000, shopPoints: 320, canPickBook: true },
  2: { money: 900_000, shopPoints: 240, canPickBook: true },
  3: { money: 650_000, shopPoints: 180, canPickBook: false },
  4: { money: 500_000, shopPoints: 140, canPickBook: false },
  5: { money: 380_000, shopPoints: 100, canPickBook: false },
  6: { money: 280_000, shopPoints: 80, canPickBook: false },
  7: { money: 200_000, shopPoints: 60, canPickBook: false },
  8: { money: 150_000, shopPoints: 50, canPickBook: false },
}

export function startOrResetDraftEvent(
  game: GameState,
  themeOverride?: DraftPoolThemeId,
  now = Date.now(),
): { ok: boolean; error?: string } {
  const ev = ensureSeasonEvents(game, now)
  const isFirstRun = !ev.draft
  if (!isFirstRun) {
    const quota = consumeEventAttempt(game, now)
    if (!quota.ok) return quota
  }
  const run = createDraftCupRun(game, now)
  if (themeOverride && DRAFT_POOL_THEMES[themeOverride]) {
    // Rebuild with chosen seasonal pool theme for testing/variety
    game.seasonEvents!.draft = {
      ...createDraftCupRun({
        ...game,
        season: {
          ...game.season,
          index:
            DRAFT_EVENT_MIN_SEASON +
            (['all_star', 'u20_storm', 'veteran_masters', 'specialists'] as const).indexOf(themeOverride),
        },
      }, now),
      seasonIndex: game.season.index,
      bestRank: ev.draft?.bestRank,
    }
  } else {
    run.bestRank = ev.draft?.bestRank
    ev.draft = run
  }
  return { ok: true }
}

/**
 * 单账号每赛季只能领取一档最高名次奖励。比赛结算写下的 classicCupFinishes 是唯一凭据，
 * 因此重复请求、跨设备重放和客户端伪造战绩都无法重复发放。
 */
export function claimClassicCupReward(
  game: GameState,
  seasonIndex: number | undefined = game.season?.index,
  now = Date.now(),
): {
  ok: boolean
  error?: string
  seasonIndex?: number
  finish?: ClassicFinish
  moneyDelta?: number
  pointsDelta?: number
  bookGranted?: LegendBook
  duplicateFallbackPoints?: number
} {
  if (!Number.isSafeInteger(seasonIndex) || seasonIndex! < CLASSIC_CUP_MIN_SEASON) return { ok: false, error: '经典国家队杯奖励赛季无效' }
  if (!Number.isFinite(now) || now < 0) return { ok: false, error: '领奖时间无效' }
  const record = game.classicCupFinishes?.[seasonIndex!]
  if (!record) return { ok: false, error: '该赛季还没有已完赛的经典国家队杯战绩' }
  if (record.rewardClaimedAt !== undefined) return { ok: false, error: '该赛季的经典国家队杯奖励已领取，不能重复领取' }
  if (!CLASSIC_REWARD_TIERS.includes(record.finish)) return { ok: false, error: '经典国家队杯战绩无效' }
  const reward = CLASSIC_FINISH_REWARDS[record.finish]
  if (
    !Number.isSafeInteger(reward.money) || reward.money <= 0
    || !Number.isSafeInteger(reward.shopPoints) || reward.shopPoints < 0
    || (reward.shopPoints === 0 && !reward.book)
  ) {
    return { ok: false, error: '经典国家队杯奖励配置无效' }
  }
  economyOf(game).balance += reward.money
  let pointsDelta = reward.shopPoints
  let bookGranted: LegendBook | undefined
  let duplicateFallbackPoints: number | undefined
  if (reward.book) {
    ensureLegendBooks(game)
    if (hasLegendBook(game, reward.book.id, reward.book.tier)) {
      duplicateFallbackPoints = DUPLICATE_ALL_BOOKS_SHOP_POINTS
      pointsDelta += duplicateFallbackPoints
    } else if (addLegendBook(game, reward.book.id, reward.book.tier)) {
      bookGranted = { ...reward.book }
    }
  }
  if (pointsDelta > 0) {
    ensureShop(game)
    game.shop!.points += pointsDelta
  }
  record.rewardClaimedAt = now
  return {
    ok: true,
    seasonIndex: seasonIndex!,
    finish: record.finish,
    moneyDelta: reward.money,
    pointsDelta,
    ...(bookGranted ? { bookGranted } : {}),
    ...(duplicateFallbackPoints ? { duplicateFallbackPoints } : {}),
  }
}

export interface DraftRankRewardPreview {
  rank: number
  baseMoney: number
  baseShopPoints: number
  baseCanPickBook: boolean
  prevBestRank?: number
  moneyDelta: number
  rankPointsDelta: number
  canClaimBook: boolean
  allBooksOwned: boolean
  bookFallbackPoints: number
  /** 本次领奖合计可获得的商店点券（名次差额 + 全拥有彩书折算）。 */
  totalPointsDelta: number
  hasAnyReward: boolean
  bookAlreadyClaimed: boolean
}

export interface SeasonEventActionResult {
  ok: boolean
  error?: string
  autoCoins?: number
  moneyDelta?: number
  pointsDelta?: number
  bookId?: SkillBookId
  bookFallbackPoints?: number
  seasonIndex?: number
  finish?: ClassicFinish
  bookGranted?: LegendBook
  duplicateFallbackPoints?: number
  packsAdded?: number
  pulls?: PitchCardPackPull[]
  totalDust?: number
  dustSpent?: number
  packsAwarded?: number
}

/** 预览星秀轮抽杯指定名次在本赛季实际可领的差额奖励（只读，不修改存档）。 */
export function previewDraftRankReward(game: GameState, rank: number): DraftRankRewardPreview {
  const ev = game.seasonEvents?.seasonIndex === (game.season?.index ?? 1) ? game.seasonEvents : undefined
  const targetReward = DRAFT_RANK_REWARDS[rank] ?? DRAFT_RANK_REWARDS[8]
  const prevBest = ev?.draftBestRankRewarded
  const prevReward = prevBest ? DRAFT_RANK_REWARDS[prevBest] : { money: 0, shopPoints: 0, canPickBook: false }
  const moneyDelta = Math.max(0, targetReward.money - prevReward.money)
  const rankPointsDelta = Math.max(0, targetReward.shopPoints - prevReward.shopPoints)
  const bookAlreadyClaimed = Boolean(ev?.draftBookChosen)
  const canClaimBook = targetReward.canPickBook && !bookAlreadyClaimed
  const allBooksOwned = DRAFT_REWARD_BOOKS.every((id) => hasLegendBook(game, id, 'rainbow'))
  const bookFallbackPoints = canClaimBook && allBooksOwned ? DUPLICATE_ALL_BOOKS_SHOP_POINTS : 0
  const totalPointsDelta = rankPointsDelta + bookFallbackPoints
  const hasAnyReward = moneyDelta > 0 || totalPointsDelta > 0 || canClaimBook
  return {
    rank,
    baseMoney: targetReward.money,
    baseShopPoints: targetReward.shopPoints,
    baseCanPickBook: targetReward.canPickBook,
    prevBestRank: prevBest,
    moneyDelta,
    rankPointsDelta,
    canClaimBook,
    allBooksOwned,
    bookFallbackPoints,
    totalPointsDelta,
    hasAnyReward,
    bookAlreadyClaimed,
  }
}

export function claimDraftRankReward(
  game: GameState,
  chosenBook?: SkillBookId,
  now = Date.now(),
): SeasonEventActionResult {
  const ev = ensureSeasonEvents(game, now)
  const draft = ev.draft
  if (!draft || draft.phase !== 'finished') return { ok: false, error: '请先完成 4 轮瑞士轮比赛' }
  if (draft.rewardClaimed) {
    return { ok: false, error: '本轮名次奖励已领取（刷出更高名次可补领差额）' }
  }
  const rank = computeDraftStandings(draft).find((r) => r.isPlayer)?.rank ?? 8
  const preview = previewDraftRankReward(game, rank)
  if (!preview.hasAnyReward) {
    return {
      ok: false,
      error: preview.prevBestRank === 1
        ? '本赛季已领过最高名次（第 1 名）的全部奖励，无需重复领取'
        : `本赛季已领过第 ${preview.prevBestRank} 名奖励，本次第 ${rank} 名无可补领差额（刷出更高名次可补领差额）`,
    }
  }

  let grantedBookId: SkillBookId | undefined
  let bookFallbackPoints = 0
  if (preview.canClaimBook) {
    ensureLegendBooks(game)
    if (!preview.allBooksOwned) {
      if (!chosenBook || !DRAFT_REWARD_BOOKS.includes(chosenBook)) {
        return { ok: false, error: '前两名可自选 1 本主题彩书，请先点选心仪彩书再领奖' }
      }
      if (hasLegendBook(game, chosenBook, 'rainbow')) {
        return { ok: false, error: '该彩书已拥有，请选择另一本' }
      }
      addLegendBook(game, chosenBook, 'rainbow')
      ev.draftBookChosen = chosenBook
      grantedBookId = chosenBook
    } else {
      bookFallbackPoints = DUPLICATE_ALL_BOOKS_SHOP_POINTS
      ev.draftBookChosen = DRAFT_REWARD_BOOKS[0]
    }
  }

  const moneyDelta = preview.moneyDelta
  const pointsDelta = preview.rankPointsDelta + bookFallbackPoints
  if (moneyDelta > 0) economyOf(game).balance += moneyDelta
  if (pointsDelta > 0) {
    ensureShop(game)
    game.shop!.points += pointsDelta
  }
  ev.draftBestRankRewarded = preview.prevBestRank ? Math.min(preview.prevBestRank, rank) : rank
  draft.rewardClaimed = true
  return {
    ok: true,
    moneyDelta,
    pointsDelta,
    ...(grantedBookId ? { bookId: grantedBookId } : {}),
    ...(bookFallbackPoints > 0 ? { bookFallbackPoints } : {}),
  }
}

/** Build stateful 9-stage challenge controller for 3D Penalty Shootout (kick-only). */
export function buildPenaltyStageController(
  stage: number,
  env: PitchEnvironment,
  onCleared?: () => void,
) {
  const def = PENALTY_STAGES[stage - 1] ?? PENALTY_STAGES[0]
  let kicksTaken = 0
  let playerGoals = 0

  const isGoal = (r: Result) => r === '进球' || r === '碰到仍进'
  const maxKicks = stage === 8 ? 4 : stage === 9 ? 5 : 3
  const needed = stage === 1 || stage === 2 || stage === 5 ? 1 : stage === 8 ? 3 : stage === 9 ? 4 : 2

  return {
    stage: def.stage,
    title: `第 ${def.stage} 关 · ${def.title}`,
    eyebrow: `第 ${def.stage}/${EVENT_STAGE_COUNT} 关`,
    env,
    prompt:
      stage === 2
        ? `目标 ${needed}/${maxKicks} 球 · 贴地两侧死角`
        : stage === 5
          ? `目标 ${needed}/${maxKicks} 球 · 外脚背`
          : `目标 ${needed}/${maxKicks} 球`,
    role: 'kick' as const,
    keeperless: def.keeperless,
    forcedKick: def.forcedKick,
    forcedOutside: def.forcedOutside,
    keeperBias: def.keeperBias,
    onAttempt(outcome: {
      result: Result
      defend: boolean
      kick: Kick
      outside: boolean
      aim: Point
      landing: Point
    }) {
      kicksTaken++
      let validHit = isGoal(outcome.result)
      if (stage === 2) {
        validHit = validHit && outcome.landing.y <= 1.05 && Math.abs(outcome.landing.x) >= 1.45
      } else if (stage === 5) {
        validHit = validHit && outcome.kick === 'snap' && outcome.outside
      }
      if (validHit) playerGoals++

      if (playerGoals >= needed) {
        onCleared?.()
        return {
          finished: true,
          passed: true,
          message: `过关！${playerGoals}/${needed}`,
        }
      }
      if (kicksTaken >= maxKicks || playerGoals + (maxKicks - kicksTaken) < needed) {
        return {
          finished: true,
          passed: false,
          message:
            stage === 2 && isGoal(outcome.result) && !validHit
              ? `未中下角 · ${playerGoals}/${needed}`
              : `未过关 · ${playerGoals}/${needed}`,
        }
      }
      return {
        finished: false,
        nextRole: 'kick' as const,
        nextKeeperless: def.keeperless,
        message:
          stage === 2 && isGoal(outcome.result) && !validHit
            ? `未中下角 · 余 ${maxKicks - kicksTaken} 罚`
            : `${playerGoals}/${needed} · 余 ${maxKicks - kicksTaken} 罚`,
      }
    },
  }
}

export type SeasonEventActionBody =
  | { action: 'start_stage' | 'clear_stage'; mode: 'penalty'; stage: number; playerId: string }
  | { action: 'claim_book'; mode: 'penalty'; bookId?: SkillBookId }
  | { action: 'draft_start'; themeId?: DraftPoolThemeId }
  | { action: 'draft_pick'; cardId: string }
  | {
      action: 'draft_lineup'
      formationId?: import('../types.ts').ElevenFormationId
      mentality?: import('../types.ts').MatchMentality
      autoBest?: boolean
      swapPlayerIds?: [string, string]
    }
  | { action: 'draft_sim_round' }
  | { action: 'draft_live_start' }
  | { action: 'draft_claim_reward'; bookId?: SkillBookId }
  | { action: 'classic_claim_reward'; seasonIndex?: number }
  | { action: 'pitch_cards_save_deck'; deckName?: string; coachStyle?: PitchCardCoachStyle; cards: unknown }
  | { action: 'pitch_cards_open_pack'; count?: number }
  | { action: 'pitch_cards_claim_daily_packs' }
  | { action: 'pitch_cards_craft_card'; cardId: string }
  | {
      action: 'pitch_cards_start'
      mode?: 'ranked' | 'practice'
      preferredOpponentId?: string
    }
  | { action: 'pitch_cards_move'; move: PitchCardMove }
  | { action: 'pitch_cards_forfeit' }
  | { action: 'pitch_cards_dismiss_match' }
  | { action: 'pitch_cards_claim_book'; bookId?: SkillBookId }
  | { action: 'brawl_start_period' }
  | { action: 'brawl_choose_archetype'; archetypeId: BrawlArchetypeId }
  | { action: 'brawl_pick_ringer'; templateId: string; dropPlayerId?: string }
  | {
      action: 'brawl_set_lineup'
      formationId?: import('../types.ts').ElevenFormationId
      tacticalStyle?: import('../pes/tactics.ts').StyleId
      autoRecommend?: boolean
      swapPlayerIds?: [string, string]
      lineup?: import('../types.ts').Lineup
    }
  | { action: 'brawl_sim_round' }
  | { action: 'brawl_live_start' }
  | { action: 'brawl_abandon_period' }
  | { action: 'brawl_claim_book'; bookId?: SkillBookId }

function seasonModeClosedError(seasonIndex: number): string {
  const featured = featuredEventForSeason(seasonIndex)
  if (featured === 'mutation_brawl') return '本季活动为「绿茵变异大乱斗」'
  if (featured === 'match_prediction') return '本季活动为「每日赛事预测」'
  if (featured === 'pitch_cards') return '本季活动为「绿茵牌局」异步卡牌天梯'
  if (featured === 'classic') return '本季活动为经典国家队杯'
  return featured === 'draft'
    ? '本赛季活动为 TCG 轮抽「星秀轮抽杯」'
    : '当前仅开放点球活动「十二码之夜」'
}

export interface SeasonEventActionContext {
  ghostPool?: readonly PitchCardGhostSnapshot[]
  selfGhostId?: string
}

export function applySeasonEventAction(
  game: GameState,
  raw: unknown,
  now = Date.now(),
  ctx?: SeasonEventActionContext,
): SeasonEventActionResult {
  if (!raw || typeof raw !== 'object') return { ok: false, error: '无效的活动请求' }
  const body = raw as SeasonEventActionBody
  const seasonIndex = game.season.index
  const isPitchCardsPracticeAllowed =
    body.action === 'pitch_cards_save_deck' ||
    body.action === 'pitch_cards_open_pack' ||
    body.action === 'pitch_cards_claim_daily_packs' ||
    body.action === 'pitch_cards_craft_card' ||
    (body.action === 'pitch_cards_start' && body.mode === 'practice') ||
    body.action === 'pitch_cards_move' ||
    body.action === 'pitch_cards_forfeit' ||
    body.action === 'pitch_cards_dismiss_match'
  if (!isPitchCardsPracticeAllowed && !isSeasonEventsOpen(game)) {
    return { ok: false, error: `赛季活动将于第 ${SEASON_EVENTS_MIN_SEASON} 赛季（S3）开放` }
  }
  const ev = ensureSeasonEvents(game, now)

  switch (body.action) {
    case 'start_stage': {
      if (body.mode !== 'penalty') return { ok: false, error: '未知活动类型' }
      if (!isSeasonEventModeEnabled('penalty', seasonIndex)) return { ok: false, error: seasonModeClosedError(seasonIndex) }
      const pid = typeof body.playerId === 'string' ? body.playerId : ''
      const error = eventStageStartIssue(game, 'penalty', body.stage, pid, now)
      if (error) return { ok: false, error }
      consumeEventAttempt(game, now)
      return recordPlayerStageParticipation(ev.penalty, pid, body.stage)
    }
    case 'clear_stage': {
      if (body.mode !== 'penalty') return { ok: false, error: '未知活动类型' }
      if (!isSeasonEventModeEnabled('penalty', seasonIndex)) return { ok: false, error: seasonModeClosedError(seasonIndex) }
      const stage = body.stage
      if (!Number.isInteger(stage) || stage < 1 || stage > EVENT_STAGE_COUNT || stage > ev.penalty.cleared + 1) {
        return { ok: false, error: '关卡进度不合法' }
      }
      const pid = typeof body.playerId === 'string' ? body.playerId : ''
      if (!game.roster.some((p) => p.id === pid && !p.positions.GK)) return { ok: false, error: '主罚球员无效' }
      const rec = recordPlayerStageParticipation(ev.penalty, pid, stage)
      if (!rec.ok) return rec
      const res = markEventStageCleared(game, 'penalty', stage, now)
      return { ok: true, autoCoins: res.autoCoins }
    }
    case 'claim_book': {
      if (body.mode !== 'penalty') return { ok: false, error: '未知活动类型' }
      if (!isSeasonEventModeEnabled('penalty', seasonIndex)) return { ok: false, error: seasonModeClosedError(seasonIndex) }
      return claimStage9ThemeBook(game, 'penalty', body.bookId, now)
    }
    case 'draft_start': {
      const gate = draftGateError(game, now)
      if (gate) return { ok: false, error: gate }
      return startOrResetDraftEvent(game, body.themeId, now)
    }
    case 'draft_pick': {
      const gate = draftGateError(game, now)
      if (gate) return { ok: false, error: gate }
      if (!ev.draft) return { ok: false, error: '请先开启一轮星秀轮抽' }
      return pickDraftCard(ev.draft, String(body.cardId ?? ''))
    }
    case 'draft_lineup': {
      const gate = draftGateError(game, now)
      if (gate) return { ok: false, error: gate }
      if (!ev.draft) return { ok: false, error: '请先开启一轮星秀轮抽' }
      return updateDraftPlayerLineup(ev.draft, {
        formationId: body.formationId,
        mentality: body.mentality,
        autoBest: body.autoBest,
        swapPlayerIds: body.swapPlayerIds,
      })
    }
    case 'draft_sim_round': {
      const gate = draftGateError(game, now)
      if (gate) return { ok: false, error: gate }
      if (!ev.draft) return { ok: false, error: '请先开启一轮星秀轮抽' }
      return simulateCurrentSwissRound(game, ev.draft)
    }
    case 'draft_live_start': {
      const gate = draftGateError(game, now)
      if (gate) return { ok: false, error: gate }
      if (!ev.draft) return { ok: false, error: '请先开启一轮星秀轮抽' }
      return startLiveSwissMatch(game, ev.draft, now)
    }
    case 'draft_claim_reward': {
      const gate = draftGateError(game, now)
      if (gate) return { ok: false, error: gate }
      return claimDraftRankReward(game, body.bookId, now)
    }
    case 'classic_claim_reward': {
      // 补领历史赛季奖励时不受“当前赛季活动模式”影响：S6+ 仍可领取 S5 的未领奖励。
      return claimClassicCupReward(game, body.seasonIndex, now)
    }
    case 'pitch_cards_save_deck': {
      const ladder = ensurePitchCards(game, now)
      return savePitchCardDeck(ladder, {
        deckName: body.deckName,
        coachStyle: body.coachStyle,
        cards: body.cards,
      })
    }
    case 'pitch_cards_open_pack': {
      const ladder = ensurePitchCards(game, now)
      const count = typeof body.count === 'number' ? body.count : 1
      return openPitchCardPacks(game, ladder, count, now)
    }
    case 'pitch_cards_claim_daily_packs': {
      const ladder = ensurePitchCards(game, now)
      return claimDailyPitchCardPacks(ladder, now)
    }
    case 'pitch_cards_craft_card': {
      const ladder = ensurePitchCards(game, now)
      return craftPitchCard(ladder, body.cardId)
    }
    case 'pitch_cards_start': {
      const mode: 'ranked' | 'practice' = body.mode === 'practice' ? 'practice' : 'ranked'
      if (mode === 'ranked' && !isSeasonEventModeEnabled('pitch_cards', seasonIndex)) {
        return { ok: false, error: `绿茵牌局正式天梯将于 S${PITCH_CARDS_MIN_SEASON} 开放，当前可进入练习桌体验` }
      }
      const ladder = ensurePitchCards(game, now)
      return startPitchCardMatch(game, ladder, {
        mode,
        ghostPool: ctx?.ghostPool,
        selfGhostId: ctx?.selfGhostId,
        preferredOpponentId: body.preferredOpponentId,
        now,
      })
    }
    case 'pitch_cards_move': {
      const ladder = ensurePitchCards(game, now)
      const activeMode = ladder.activeMatch?.mode
      if (activeMode === 'ranked' && !isSeasonEventModeEnabled('pitch_cards', seasonIndex)) {
        return { ok: false, error: seasonModeClosedError(seasonIndex) }
      }
      return stepPitchCardPlayerMove(game, ladder, body.move, now)
    }
    case 'pitch_cards_forfeit': {
      const ladder = ensurePitchCards(game, now)
      return forfeitPitchCardMatch(game, ladder, now)
    }
    case 'pitch_cards_dismiss_match': {
      const ladder = ensurePitchCards(game, now)
      return dismissFinishedPitchCardMatch(ladder)
    }
    case 'pitch_cards_claim_book': {
      if (!isSeasonEventModeEnabled('pitch_cards', seasonIndex)) {
        return { ok: false, error: seasonModeClosedError(seasonIndex) }
      }
      const ladder = ensurePitchCards(game, now)
      return claimPitchCardBookReward(game, ladder, body.bookId)
    }
    case 'brawl_start_period': {
      if (!isMutationBrawlUnlocked(seasonIndex) || !isSeasonEventModeEnabled('mutation_brawl', seasonIndex)) {
        return { ok: false, error: `绿茵变异大乱斗将于第 ${MUTATION_BRAWL_MIN_SEASON} 赛季开放` }
      }
      ensureSeasonEvents(game, now)
      return startBrawlPeriod(game)
    }
    case 'brawl_choose_archetype': {
      if (!isMutationBrawlUnlocked(seasonIndex)) return { ok: false, error: seasonModeClosedError(seasonIndex) }
      const ev = ensureSeasonEvents(game, now)
      ev.mutationBrawl = ensureMutationBrawlState(ev.mutationBrawl, seasonIndex)
      return chooseBrawlArchetype(ev.mutationBrawl, body.archetypeId)
    }
    case 'brawl_pick_ringer': {
      if (!isMutationBrawlUnlocked(seasonIndex)) return { ok: false, error: seasonModeClosedError(seasonIndex) }
      const ev = ensureSeasonEvents(game, now)
      ev.mutationBrawl = ensureMutationBrawlState(ev.mutationBrawl, seasonIndex)
      return pickBrawlRinger(ev.mutationBrawl, body.templateId, body.dropPlayerId)
    }
    case 'brawl_set_lineup': {
      if (!isMutationBrawlUnlocked(seasonIndex)) return { ok: false, error: seasonModeClosedError(seasonIndex) }
      const ev = ensureSeasonEvents(game, now)
      ev.mutationBrawl = ensureMutationBrawlState(ev.mutationBrawl, seasonIndex)
      return updateBrawlLineup(ev.mutationBrawl, {
        formationId: body.formationId,
        tacticalStyle: body.tacticalStyle,
        autoRecommend: body.autoRecommend,
        swapPlayerIds: body.swapPlayerIds,
        lineup: body.lineup,
      })
    }
    case 'brawl_sim_round': {
      if (!isMutationBrawlUnlocked(seasonIndex)) return { ok: false, error: seasonModeClosedError(seasonIndex) }
      const ev = ensureSeasonEvents(game, now)
      ev.mutationBrawl = ensureMutationBrawlState(ev.mutationBrawl, seasonIndex)
      return simulateBrawlRound(game, ev.mutationBrawl, now)
    }
    case 'brawl_live_start': {
      if (!isMutationBrawlUnlocked(seasonIndex)) return { ok: false, error: seasonModeClosedError(seasonIndex) }
      const ev = ensureSeasonEvents(game, now)
      ev.mutationBrawl = ensureMutationBrawlState(ev.mutationBrawl, seasonIndex)
      return startBrawlLiveMatch(game, ev.mutationBrawl, now)
    }
    case 'brawl_abandon_period': {
      if (!isMutationBrawlUnlocked(seasonIndex)) return { ok: false, error: seasonModeClosedError(seasonIndex) }
      const ev = ensureSeasonEvents(game, now)
      ev.mutationBrawl = ensureMutationBrawlState(ev.mutationBrawl, seasonIndex)
      return abandonBrawlPeriod(ev.mutationBrawl, now)
    }
    case 'brawl_claim_book': {
      const ev = ensureSeasonEvents(game, now)
      if (!ev.mutationBrawl) return { ok: false, error: '尚未参与绿茵变异大乱斗' }
      return claimBrawlBookReward(game, ev.mutationBrawl, body.bookId)
    }
    default:
      return { ok: false, error: '不支持的活动操作' }
  }
}

export { draftThemeForSeason, PITCH_CARDS_MIN_SEASON, MUTATION_BRAWL_MIN_SEASON }
