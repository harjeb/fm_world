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

export const EVENT_DAILY_LIMIT = 4
export const EVENT_STAGE_COUNT = 9
export const MAX_STAGES_PER_PLAYER = 3
export const STAGE_3_REWARD_COINS = 350_000
export const STAGE_6_REWARD_COINS = 650_000
export const DUPLICATE_ALL_BOOKS_SHOP_POINTS = 300

export type SeasonEventMode = 'penalty' | 'draft' | 'classic'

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
}

export const SEASON_EVENTS_MIN_SEASON = 3
export const DRAFT_EVENT_MIN_SEASON = 4
export const ENABLED_SEASON_EVENT_MODES: readonly SeasonEventMode[] = ['penalty', 'draft', 'classic']

export function isSeasonEventsOpen(game: GameState): boolean {
  return (game.season?.index ?? 1) >= SEASON_EVENTS_MIN_SEASON
}

export function featuredEventForSeason(seasonIndex: number): SeasonEventMode {
  if (Math.floor(seasonIndex) >= CLASSIC_CUP_MIN_SEASON) return 'classic'
  return Math.floor(seasonIndex) >= DRAFT_EVENT_MIN_SEASON ? 'draft' : 'penalty'
}

export function enabledSeasonEventModesForSeason(seasonIndex: number): readonly SeasonEventMode[] {
  if (Math.floor(seasonIndex) < SEASON_EVENTS_MIN_SEASON) return []
  return [featuredEventForSeason(seasonIndex)]
}

export function isSeasonEventModeEnabled(mode: SeasonEventMode, seasonIndex?: number): boolean {
  if (seasonIndex === undefined) return ENABLED_SEASON_EVENT_MODES.includes(mode)
  return enabledSeasonEventModesForSeason(seasonIndex).includes(mode)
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
  }
  if (!ev.penalty) ev.penalty = { cleared: 0 }
  if (ev.dailyAttempts.day !== day) {
    ev.dailyAttempts = { day, used: 0 }
  }
  return ev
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
  const run = createDraftCupRun(game)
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
      }),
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

export function claimDraftRankReward(
  game: GameState,
  chosenBook?: SkillBookId,
): { ok: boolean; error?: string; moneyDelta?: number; pointsDelta?: number } {
  const ev = ensureSeasonEvents(game)
  const draft = ev.draft
  if (!draft || draft.phase !== 'finished') return { ok: false, error: '请先完成 4 轮瑞士轮比赛' }
  const rank = computeDraftStandings(draft).find((r) => r.isPlayer)?.rank ?? 8
  const targetReward = DRAFT_RANK_REWARDS[rank] ?? DRAFT_RANK_REWARDS[8]
  const prevBest = ev.draftBestRankRewarded
  const prevReward = prevBest ? DRAFT_RANK_REWARDS[prevBest] : { money: 0, shopPoints: 0, canPickBook: false }

  if (targetReward.canPickBook && !ev.draftBookChosen) {
    ensureLegendBooks(game)
    const allOwned = DRAFT_REWARD_BOOKS.every((id) => hasLegendBook(game, id, 'rainbow'))
    if (!allOwned) {
      if (!chosenBook || !DRAFT_REWARD_BOOKS.includes(chosenBook)) {
        return { ok: false, error: '前两名可自选 1 本主题彩书，请先点选心仪彩书再领奖' }
      }
      if (hasLegendBook(game, chosenBook, 'rainbow')) {
        return { ok: false, error: '该彩书已拥有，请选择另一本' }
      }
      addLegendBook(game, chosenBook, 'rainbow')
      ev.draftBookChosen = chosenBook
    } else {
      ensureShop(game)
      game.shop!.points += DUPLICATE_ALL_BOOKS_SHOP_POINTS
      ev.draftBookChosen = DRAFT_REWARD_BOOKS[0]
    }
  }

  const moneyDelta = Math.max(0, targetReward.money - prevReward.money)
  const pointsDelta = Math.max(0, targetReward.shopPoints - prevReward.shopPoints)
  if (moneyDelta === 0 && pointsDelta === 0 && draft.rewardClaimed) {
    return { ok: false, error: '本轮名次奖励已结算（刷出更高名次可补领差额）' }
  }
  economyOf(game).balance += moneyDelta
  ensureShop(game)
  game.shop!.points += pointsDelta
  ev.draftBestRankRewarded = prevBest ? Math.min(prevBest, rank) : rank
  draft.rewardClaimed = true
  return { ok: true, moneyDelta, pointsDelta }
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

function seasonModeClosedError(seasonIndex: number): string {
  if (featuredEventForSeason(seasonIndex) === 'classic') return '本季活动为经典国家队杯'
  return featuredEventForSeason(seasonIndex) === 'draft'
    ? '本赛季活动为 TCG 轮抽「星秀轮抽杯」'
    : '当前仅开放点球活动「十二码之夜」'
}

export function applySeasonEventAction(
  game: GameState,
  raw: unknown,
  now = Date.now(),
): {
  ok: boolean
  error?: string
  autoCoins?: number
  moneyDelta?: number
  pointsDelta?: number
  seasonIndex?: number
  finish?: ClassicFinish
  bookGranted?: LegendBook
  duplicateFallbackPoints?: number
} {
  if (!raw || typeof raw !== 'object') return { ok: false, error: '无效的活动请求' }
  if (!isSeasonEventsOpen(game)) return { ok: false, error: `赛季活动将于第 ${SEASON_EVENTS_MIN_SEASON} 赛季（S3）开放` }
  const body = raw as SeasonEventActionBody
  const seasonIndex = game.season.index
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
      if (!isSeasonEventModeEnabled('draft', seasonIndex)) return { ok: false, error: seasonModeClosedError(seasonIndex) }
      return startOrResetDraftEvent(game, body.themeId, now)
    }
    case 'draft_pick': {
      if (!isSeasonEventModeEnabled('draft', seasonIndex)) return { ok: false, error: seasonModeClosedError(seasonIndex) }
      if (!ev.draft) return { ok: false, error: '请先开启一轮星秀轮抽' }
      return pickDraftCard(ev.draft, String(body.cardId ?? ''))
    }
    case 'draft_lineup': {
      if (!isSeasonEventModeEnabled('draft', seasonIndex)) return { ok: false, error: seasonModeClosedError(seasonIndex) }
      if (!ev.draft) return { ok: false, error: '请先开启一轮星秀轮抽' }
      return updateDraftPlayerLineup(ev.draft, {
        formationId: body.formationId,
        mentality: body.mentality,
        autoBest: body.autoBest,
        swapPlayerIds: body.swapPlayerIds,
      })
    }
    case 'draft_sim_round': {
      if (!isSeasonEventModeEnabled('draft', seasonIndex)) return { ok: false, error: seasonModeClosedError(seasonIndex) }
      if (!ev.draft) return { ok: false, error: '请先开启一轮星秀轮抽' }
      return simulateCurrentSwissRound(game, ev.draft)
    }
    case 'draft_live_start': {
      if (!isSeasonEventModeEnabled('draft', seasonIndex)) return { ok: false, error: seasonModeClosedError(seasonIndex) }
      if (!ev.draft) return { ok: false, error: '请先开启一轮星秀轮抽' }
      return startLiveSwissMatch(game, ev.draft, now)
    }
    case 'draft_claim_reward': {
      if (!isSeasonEventModeEnabled('draft', seasonIndex)) return { ok: false, error: seasonModeClosedError(seasonIndex) }
      return claimDraftRankReward(game, body.bookId)
    }
    case 'classic_claim_reward': {
      // 补领历史赛季奖励时不受“当前赛季活动模式”影响：S6+ 仍可领取 S5 的未领奖励。
      return claimClassicCupReward(game, body.seasonIndex, now)
    }
    default:
      return { ok: false, error: '不支持的活动操作' }
  }
}

export { draftThemeForSeason }
