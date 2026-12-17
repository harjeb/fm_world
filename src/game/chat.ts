import { publicClubCosmetics, type PublicClubCosmetics } from './club-cosmetics.ts'
import type {
  AttrKey,
  DailyBestXIEntry,
  DetailedPosition,
  ElevenFormationId,
  FacilityId,
  FormationId,
  GameState,
  MatchRecord,
  PlayerCard,
  Position,
  RoleId,
  RouteId,
  SkillId,
  SkillTier,
  Tactics,
  TierId,
  WorldState,
} from './types.ts'
import { POSITIONS } from './types.ts'
import { achievementSummary, evaluateAchievements } from './achievements.ts'
import { playerAppearanceId } from './appearance.ts'
import { boardCommercialWageBonus, isBoardWageCapReplacedByFfp } from './board.ts'
import { caOf } from './ca.ts'
import { cardDisplayName, cardsOf } from './cards.ts'
import { lineupRating } from './club-rating.ts'
import { achievementCeilingBonus, cupCeilingBonus } from './cup-rewards.ts'
import { resolveDailyBestXIMvpId } from './daily-best-xi.ts'
import { FORMATIONS, isLegacyFormation } from './data/formations.ts'
import { isPassiveTrainingBook } from './data/legend-cup-skill.ts'
import { LEGEND_TEAMS, isHighLegendTier, legendTierOf } from './data/legend-teams.ts'
import { ROLES } from './data/roles.ts'
import { skillEffectText } from './data/skill-effects.ts'
import { SKILLS, skillCategory } from './data/skills.ts'
import { conferenceLabel } from './data/world-clubs.ts'
import { DETAILED_POSITION_LABELS, slotPositionValue } from './detailed-positions.ts'
import {
  economyOf,
  FACILITIES,
  facilityLevel,
  facilityStageInLevel,
  homeAtmosphereBonus,
  isFacilityAvailable,
  MAX_FACILITY_STAGE,
} from './economy.ts'
import { legendBookLabel } from './legend-books.ts'
import { bookRequirementText } from './legend-learning.ts'
import { displayClock, LOGIC_MATCH_SECONDS } from './match/time.ts'
import { PEAK_STAGE_COUNT } from './peak.ts'
import { aggregatePerformance, type PerformanceCompetition, type PerformancePeriod, type PerformanceTotals } from './player-performance.ts'
import { isMatchPlanId, MATCH_PLANS, type MatchPlanId } from './pes/match-plan.ts'
import { GAME_RULES } from './pes/spec.ts'
import {
  inferStyleForInstructions,
  instructionsFromLegacyTactics,
  isStyleId,
  legacyTacticsFromInstructions,
  normalizeInstructions,
  STYLES_REV3,
  tryValidateInstructions,
  type StyleId,
  type TacticalInstructionsV2,
} from './pes/tactics.ts'
import { buildMatchPlayerSummaries, extractMatchHighlights } from './review.ts'
import { MAIN_ATTR_SCALE, mainAttrsFor } from './scale.ts'
import { computeLineupFamiliarity, findTacticPreset, slotPosition } from './squad.ts'
import { worldTierLabel } from './world.ts'
import { YOUTH_FOCUSES, YOUTH_TIERS, youthCA, youthPlayer, type YouthTier } from './youth.ts'
import { youthStars } from './youth-rating.ts'

import { CHAT_ASSISTANT_ID, CHAT_MENTION_LIMIT, isChatClubMentionName, isChatUsername, type ChatMention } from './chat-mentions.ts'
import { peakStageDef } from './peak.ts'
import { matchEnvironmentSummary, peakStageEnvironment } from './match/environment.ts'

/** 全服聊天：内存中与落盘均只保留最新的 50 条消息。 */
export const CHAT_HISTORY_LIMIT = 50
export const CHAT_MAX_LENGTH = 200
export const CHAT_COOLDOWN_MS = 1_500

export const DEFAULT_CARD_SHARE_TEXT = '[晒出角色卡]'
export const DEFAULT_MATCH_SHARE_TEXT = '[分享比赛战报]'
export const DEFAULT_GOAL_SHARE_TEXT = '[分享3D进球]'
export const DEFAULT_FACILITIES_SHARE_TEXT = '[晒出俱乐部设施]'
export const DEFAULT_BOOK_SHARE_TEXT = '[晒出技能书]'
export const DEFAULT_BOOKS_SHARE_TEXT = '[晒出技能书库]'
export const DEFAULT_TACTICS_SHARE_TEXT = '[分享战术方案]'
export const DEFAULT_LINEUP_SHARE_TEXT = '[晒出首发阵容]'
export const DEFAULT_HONORS_SHARE_TEXT = '[晒出俱乐部荣誉]'
export const DEFAULT_PEAK_SHARE_TEXT = '[晒出巅峰挑战进度]'
export const DEFAULT_ACHIEVEMENT_SHARE_TEXT = '[晒出成就]'
export const DEFAULT_YOUTH_SHARE_TEXT = '[晒出青训小妖]'
export const DEFAULT_PERFORMANCE_SHARE_TEXT = '[分享球员数据]'
export const DEFAULT_BEST_XI_SHARE_TEXT = '[晒出每日最佳阵容]'

const DEFAULT_SHARE_TEXT_SET = new Set<string>([
  DEFAULT_CARD_SHARE_TEXT,
  DEFAULT_MATCH_SHARE_TEXT,
  DEFAULT_GOAL_SHARE_TEXT,
  DEFAULT_FACILITIES_SHARE_TEXT,
  DEFAULT_BOOK_SHARE_TEXT,
  DEFAULT_BOOKS_SHARE_TEXT,
  DEFAULT_TACTICS_SHARE_TEXT,
  DEFAULT_LINEUP_SHARE_TEXT,
  DEFAULT_HONORS_SHARE_TEXT,
  DEFAULT_PEAK_SHARE_TEXT,
  DEFAULT_ACHIEVEMENT_SHARE_TEXT,
  DEFAULT_YOUTH_SHARE_TEXT,
  DEFAULT_PERFORMANCE_SHARE_TEXT,
  DEFAULT_BEST_XI_SHARE_TEXT,
])

export function isDefaultShareText(text: string): boolean {
  return DEFAULT_SHARE_TEXT_SET.has(text)
}

export type ChatShareRequest =
  | { kind: 'card'; cardId: string }
  | { kind: 'match'; recordId: string }
  | { kind: 'goal'; recordId: string; goalIndex: number }
  | { kind: 'facilities' }
  | { kind: 'book'; bookId: string; tier: SkillTier }
  | { kind: 'books' }
  | { kind: 'tactics'; presetId?: string }
  | { kind: 'lineup' }
  | { kind: 'honors' }
  | { kind: 'peak' }
  | { kind: 'achievement'; achievementId: string }
  | { kind: 'youth'; playerId: string }
  | { kind: 'performance'; playerId: string; period: PerformancePeriod; competition: PerformanceCompetition }
  | { kind: 'best-xi'; tier: TierId }

export type ChatSharedCard = {
  kind: 'card'
  cardId: string
  playerId: string
  playerName: string
  cardTitle: string
  routeId?: RouteId
  appearanceId?: string
  height?: number
  ca: number
  country?: string
  age?: number
  positions: Record<Position, number>
  /** 仅包含公开的主属性（外场 7 项或门将 6 项），不下发隐藏属性。 */
  attrs: Partial<Record<AttrKey, number>>
  skills: SkillId[]
  skillTiers?: Partial<Record<SkillId, SkillTier>>
}

export type ChatSharedGoal = {
  minute: string
  playerName: string
  side: 'home' | 'away'
  assistName?: string
  appearanceId?: string
  height?: number
  number?: number
  assistAppearanceId?: string
  assistHeight?: number
  assistNumber?: number
  origin?: { x: number; y: number }
  distance?: number
  bodyPart?: 'left' | 'right' | 'head'
  technique?: 'power' | 'placed' | 'header'
  situation?: 'open' | 'penalty' | 'free_kick'
  target?: 'top_left' | 'top_center' | 'top_right' | 'bottom_left' | 'bottom_center' | 'bottom_right'
}

export type ChatSharedMatchPlayer = {
  side: 'home' | 'away'
  name: string
  number?: number
  position?: string
  minutes: number
  rating?: number
  brief: string
}

export type ChatSharedMatch = {
  kind: 'match'
  recordId: string
  competition: string
  homeName: string
  awayName: string
  homeColor: string
  awayColor: string
  homeCosmetics?: PublicClubCosmetics
  awayCosmetics?: PublicClubCosmetics
  homeLegendId?: string
  awayLegendId?: string
  score: { home: number; away: number }
  shootout?: { home: number; away: number }
  stats: {
    possession: [number, number]
    shots: [number, number]
    shotsOnTarget: [number, number]
    xg: [number, number]
  }
  goals: ChatSharedGoal[]
  highlights: { badge: string; shortLabel: string; side: 'home' | 'away' | 'none' }[]
  mvp?: { name: string; line: string }
  /** 本场双方出场球员评分与简要数据（旧消息可缺省）。 */
  players?: ChatSharedMatchPlayer[]
}

export type ChatSharedGoalClip = {
  kind: 'goal'
  recordId: string
  goalIndex: number
  competition: string
  homeName: string
  awayName: string
  homeColor: string
  awayColor: string
  homeCosmetics?: PublicClubCosmetics
  awayCosmetics?: PublicClubCosmetics
  homeLegendId?: string
  awayLegendId?: string
  scoreBefore: { home: number; away: number }
  scoreAfter: { home: number; away: number }
  goal: ChatSharedGoal
  keeperName?: string
  keeperAppearanceId?: string
  keeperHeight?: number
  keeperNumber?: number
}

export type ChatSharedFacilityEntry = {
  id: FacilityId
  label: string
  level: number
  stage: number
  stageInLevel: number
  maxStage: number
  maxed: boolean
}

export type ChatSharedFacilities = {
  kind: 'facilities'
  tierLabel: string
  seasonIndex: number
  fans: number
  totalStages: number
  maxTotalStages: number
  maxedCount: number
  homeAtmosphereAttrBonus: number
  commercialWageBonus: number
  items: ChatSharedFacilityEntry[]
}

export type ChatSharedBookCategory = 'primary' | 'auxiliary' | 'passive'

export type ChatSharedBook = {
  kind: 'book'
  bookId: SkillId
  tier: SkillTier
  label: string
  category: ChatSharedBookCategory
  desc: string
  /** 严格对应书本自身稀有度的效果文本，不混列其他档位数值。 */
  effect: string
  requirement: string
}

export type ChatSharedBookSummary = {
  id: SkillId
  tier: SkillTier
  label: string
  category: ChatSharedBookCategory
}

export type ChatSharedBooks = {
  kind: 'books'
  total: number
  rainbow: number
  gold: number
  silver: number
  featured: ChatSharedBookSummary[]
}

export type ChatSharedTacticsSlot = {
  slotId: string
  label: string
  position: Position
  roleId: RoleId
  roleLabel: string
  x: number
  y: number
}

export type ChatSharedTactics = {
  kind: 'tactics'
  presetName?: string
  formationId: FormationId
  formationLabel: string
  styleId: StyleId
  styleName: string
  styleAdjusted: boolean
  instructions: TacticalInstructionsV2
  tactics: Tactics
  slots: ChatSharedTacticsSlot[]
  customPositions?: Record<string, { x: number; y: number }>
  matchPlanId: MatchPlanId
  matchPlanName: string
  customRuleCount: number
  backupCount: number
  familiarityPct: number
}

export type ChatSharedLineupStarter = {
  slotId: string
  slotLabel: string
  position: Position
  roleLabel: string
  x: number
  y: number
  playerName: string
  ca: number
  proficiency?: number
  country?: string
  age?: number
  cardTitle?: string
  skills: SkillId[]
  skillTiers?: Partial<Record<SkillId, SkillTier>>
}

export type ChatSharedLineup = {
  kind: 'lineup'
  formationId: FormationId
  formationLabel: string
  styleName: string
  rating: number
  avgCa: number
  familiarityPct: number
  tierLabel: string
  starters: ChatSharedLineupStarter[]
}

export type ChatSharedTrophyGroup = {
  cupId: string
  cupName: string
  count: number
  lastSeason: number
}

export type ChatSharedHonors = {
  kind: 'honors'
  seasonIndex: number
  tierLabel: string
  leagueRank: number | null
  leagueSize: number
  rating: number
  fans: number
  trophyTotal: number
  trophies: ChatSharedTrophyGroup[]
  leagueTitles: number
  peakCleared: number
  peakTotal: number
  /** 最高挑战过的关卡（无尽之路）；旧卡没有这一项。 */
  peakChallenged?: number
  legendWins: number
  legendTotal: number
  achUnlocked: number
  achTotal: number
  cupCeilingBonus: number
  achCeilingBonus: number
}

/** 巅峰之路 / 无尽之路的最高挑战卡。 */
export type ChatSharedPeak = {
  kind: 'peak'
  seasonIndex: number
  /** 最高通关关卡（100 关后即无尽进度）。 */
  highestCleared: number
  /** 最高挑战关卡（开赛即记录，可能未通关）。 */
  highestChallenged: number
  /** 卡片主角：挑战过的最高关；从未开赛时为当前关。 */
  stage: number
  /** 该关是无尽关卡还是固定关卡。 */
  endless: boolean
  opponentName: string
  opponentFormation: string
  /** 环境摘要（晴/雨、场地、风向风速）；旧消息可能没有。 */
  environment?: string
  status: 'cleared' | 'failed' | 'playing' | 'not_played'
  lastScore?: { home: number; away: number }
}

export type ChatSharedAchievement = {
  kind: 'achievement'
  achievementId: string
  title: string
  desc: string
  best: number
  recordLowerBound?: true
  unit: string
  badge: 'standard' | 'hidden-unlocked' | 'welfare'
}

export type ChatSharedYouth = {
  kind: 'youth'
  playerId: string
  playerName: string
  age: number
  country: string
  position: DetailedPosition
  positionLabel: string
  focusLabel: string
  tier: YouthTier
  tierLabel: string
  currentStars: number
  potentialStars: number
  calledUp: boolean
  completed: boolean
  growthCount: number
  appearanceId?: string
}

/** 服务端根据本人已保存的正式赛战报生成的数据快照。 */
export type ChatSharedPerformance = {
  kind: 'performance'
  playerId: string
  playerName: string
  isGk: boolean
  period: PerformancePeriod
  competition: PerformanceCompetition
  seasonIndex: number
  totals: PerformanceTotals
}

export type ChatSharedBestXIPlayer = DailyBestXIEntry

export type ChatSharedBestXI = {
  kind: 'best-xi'
  tier: TierId
  tierLabel: string
  seasonIndex: number
  dayIndex: number
  dateLabel: string
  rounds: number[]
  formationId: ElevenFormationId
  avgRating: number
  mvpPlayerId?: string
  minAppearances?: number
  minMinutes?: number
  ownCount: number
  players: ChatSharedBestXIPlayer[]
}

export type ChatAttachment =
  | ChatSharedCard
  | ChatSharedMatch
  | ChatSharedGoalClip
  | ChatSharedFacilities
  | ChatSharedBook
  | ChatSharedBooks
  | ChatSharedTactics
  | ChatSharedLineup
  | ChatSharedHonors
  | ChatSharedPeak
  | ChatSharedAchievement
  | ChatSharedYouth
  | ChatSharedPerformance
  | ChatSharedBestXI

/** 小助手从联赛公开名单生成的实体快照，不包含体能、精力、潜力或其他私有属性。 */
export type ChatPublicEntityCard =
  | { kind: 'player'; playerId: string; name: string; clubId: string; clubName: string; position: Position; ca: number; country?: string; age?: number }
  | ({ kind: 'club'; clubId: string; name: string; color: string; tier: TierId | 'legend' } & PublicClubCosmetics)

export const CHAT_PUBLIC_ENTITY_LIMIT = 6

export type ChatMessage = PublicClubCosmetics & {
  id: string
  accountId: string
  username: string
  clubId: string
  clubName: string
  clubColor: string
  text: string
  at: number
  share?: ChatAttachment
  /** 仅小助手可发布，由服务器从公开球队与球员名单生成。 */
  entityCards?: ChatPublicEntityCard[]
  /** Resolved by the server. Never trust mention targets submitted by the sender. */
  mentions?: ChatMention[]
}

export type ChatSseMessage =
  | { type: 'chat'; mode: 'snapshot'; messages: ChatMessage[]; serverTime: number }
  | { type: 'chat'; mode: 'append'; message: ChatMessage; serverTime: number }

const SAFE_HEX_COLOR = /^#[0-9a-fA-F]{3,8}$/

export function sanitizeChatColor(raw: unknown): string {
  return typeof raw === 'string' && SAFE_HEX_COLOR.test(raw.trim()) ? raw.trim() : '#4fd08a'
}

/** 去掉控制字符、折叠连续空白与换行，防止刷屏撑高列表。 */
export function normalizeChatText(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  return raw
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim()
}

export function validateChatText(
  raw: unknown,
  fallbackForShare?: string,
): { ok: true; text: string } | { ok: false; error: string } {
  const text = normalizeChatText(raw)
  if (!text) {
    if (fallbackForShare) return { ok: true, text: fallbackForShare }
    return { ok: false, error: '消息内容不能为空' }
  }
  const length = [...text].length
  if (length > CHAT_MAX_LENGTH) return { ok: false, error: `消息最多 ${CHAT_MAX_LENGTH} 个字（当前 ${length} 字）` }
  return { ok: true, text }
}

export function parseChatShareRequest(raw: unknown): ChatShareRequest | null | 'invalid' {
  if (raw === undefined || raw === null) return null
  if (typeof raw !== 'object') return 'invalid'
  const obj = raw as Record<string, unknown>
  if (obj.kind === 'card' && typeof obj.cardId === 'string' && obj.cardId.trim().length > 0 && obj.cardId.length <= 80) {
    return { kind: 'card', cardId: obj.cardId.trim() }
  }
  if (obj.kind === 'match' && typeof obj.recordId === 'string' && obj.recordId.trim().length > 0 && obj.recordId.length <= 120) {
    return { kind: 'match', recordId: obj.recordId.trim() }
  }
  if (
    obj.kind === 'goal' &&
    typeof obj.recordId === 'string' &&
    obj.recordId.trim().length > 0 &&
    obj.recordId.length <= 120 &&
    typeof obj.goalIndex === 'number' &&
    Number.isInteger(obj.goalIndex) &&
    obj.goalIndex >= 0 &&
    obj.goalIndex < 30
  ) {
    return { kind: 'goal', recordId: obj.recordId.trim(), goalIndex: obj.goalIndex }
  }
  if (obj.kind === 'performance' && typeof obj.playerId === 'string' && obj.playerId.trim().length > 0 && obj.playerId.length <= 80 &&
    (obj.period === 'season' || obj.period === 'career') && (obj.competition === 'all' || obj.competition === 'league' || obj.competition === 'cup')) {
    return { kind: 'performance', playerId: obj.playerId.trim(), period: obj.period, competition: obj.competition }
  }
  if (obj.kind === 'facilities') return { kind: 'facilities' }
  if (
    obj.kind === 'book' &&
    typeof obj.bookId === 'string' &&
    obj.bookId.trim().length > 0 &&
    obj.bookId.length <= 80 &&
    (obj.tier === 'silver' || obj.tier === 'gold' || obj.tier === 'rainbow')
  ) {
    return { kind: 'book', bookId: obj.bookId.trim(), tier: obj.tier }
  }
  if (obj.kind === 'books') return { kind: 'books' }
  if (obj.kind === 'tactics') {
    if (obj.presetId === undefined || obj.presetId === null || obj.presetId === '') {
      return { kind: 'tactics' }
    }
    if (typeof obj.presetId === 'string' && obj.presetId.trim().length > 0 && obj.presetId.length <= 80) {
      return { kind: 'tactics', presetId: obj.presetId.trim() }
    }
    return 'invalid'
  }
  if (obj.kind === 'lineup') return { kind: 'lineup' }
  if (obj.kind === 'honors') return { kind: 'honors' }
  if (obj.kind === 'peak') return { kind: 'peak' }
  if (obj.kind === 'achievement' && typeof obj.achievementId === 'string' && obj.achievementId.trim() && obj.achievementId.length <= 80) {
    return { kind: 'achievement', achievementId: obj.achievementId.trim() }
  }
  if (obj.kind === 'youth' && typeof obj.playerId === 'string' && obj.playerId.trim().length > 0 && obj.playerId.length <= 80) {
    return { kind: 'youth', playerId: obj.playerId.trim() }
  }
  if (obj.kind === 'best-xi' && (obj.tier === 'champions' || obj.tier === 'division1' || obj.tier === 'division2')) {
    return { kind: 'best-xi', tier: obj.tier }
  }
  return 'invalid'
}

/** 从服务端全服世界权威 dailyBestXI 生成每日最佳阵容公开快照卡片。 */
export function buildChatSharedBestXI(
  world: WorldState | undefined,
  tier: TierId,
  options: { ownClubId?: string; ownClubName?: string } = {},
): ChatSharedBestXI | null {
  const best = world?.dailyBestXI?.[tier]
  if (!world || !best || best.players.length === 0) return null
  const clubsById = new Map(world.clubs.map((club) => [club.id, club]))
  const ownId = options.ownClubId?.trim() || ''
  let ownCount = 0
  const players: ChatSharedBestXIPlayer[] = best.players.map((entry) => {
    const isOwn = !!ownId && entry.clubId === ownId
    if (isOwn) ownCount++
    const club = clubsById.get(entry.clubId)
    return {
      ...entry,
      clubName: isOwn && options.ownClubName ? options.ownClubName : (club?.name ?? entry.clubName),
      clubColor: sanitizeChatColor(club?.color ?? entry.clubColor),
    }
  })
  const mvpPlayerId = resolveDailyBestXIMvpId({ players, mvpPlayerId: best.mvpPlayerId }) ?? undefined
  return {
    kind: 'best-xi',
    tier,
    tierLabel: worldTierLabel(tier),
    seasonIndex: Math.max(1, best.seasonIndex ?? world.seasonIndex ?? 1),
    dayIndex: best.dayIndex,
    dateLabel: best.dateLabel,
    rounds: [...(best.rounds ?? [])],
    formationId: best.formationId,
    avgRating: Math.round(best.avgRating * 10) / 10,
    ...(mvpPlayerId ? { mvpPlayerId } : {}),
    ...(best.minAppearances !== undefined ? { minAppearances: best.minAppearances } : {}),
    ...(best.minMinutes !== undefined ? { minMinutes: best.minMinutes } : {}),
    ownCount,
    players,
  }
}

/** 只允许分享本队球员；客户端提交筛选条件，不能提交统计数值。 */
export function buildChatSharedPerformance(
  game: GameState,
  playerId: string,
  period: PerformancePeriod,
  competition: PerformanceCompetition,
  totalsOverride?: PerformanceTotals,
): ChatSharedPerformance | null {
  const player = game.roster.find(item => item.id === playerId)
  if (!player) return null
  return {
    kind: 'performance', playerId: player.id, playerName: player.name, isGk: (player.positions.GK ?? 0) > 0,
    period, competition, seasonIndex: game.season.index, totals: totalsOverride ?? aggregatePerformance(game, player.id, period, competition),
  }
}

/** 从玩家权威存档生成安全公开的角色卡名片快照（仅含主属性，不含隐藏属性或性格）。 */
export function buildChatSharedCard(game: GameState, cardId: string): ChatSharedCard | null {
  const card: PlayerCard | undefined = cardsOf(game).find((c) => c.id === cardId)
  if (!card) return null
  const owner = game.roster.find((p) => p.id === card.playerId)
  const isGk = (card.positions?.GK ?? 0) > 0
  const keys = mainAttrsFor(isGk)
  const publicAttrs: Partial<Record<AttrKey, number>> = {}
  for (const key of keys) {
    const v = card.attrs[key]
    if (typeof v === 'number' && Number.isFinite(v)) publicAttrs[key] = Math.round(v)
  }
  const positions = {} as Record<Position, number>
  for (const pos of POSITIONS) {
    positions[pos] = Math.round(card.positions?.[pos] ?? 0)
  }
  const validSkills = (card.skills ?? []).filter((id): id is SkillId => Object.hasOwn(SKILLS, id)).slice(0, 8)
  const tiers: Partial<Record<SkillId, SkillTier>> = {}
  for (const s of validSkills) {
    const t = card.skillTiers?.[s]
    if (t === 'silver' || t === 'gold' || t === 'rainbow') tiers[s] = t
  }
  return {
    kind: 'card',
    cardId: card.id,
    playerId: card.playerId,
    playerName: card.playerName || owner?.name || '未知球员',
    cardTitle: cardDisplayName(card),
    ...(card.routeId ? { routeId: card.routeId } : {}),
    ...(owner ? { appearanceId: playerAppearanceId(owner), height: owner.height } : {}),
    ca: Math.round(caOf(card.attrs, isGk) * 10) / 10,
    ...(owner?.country ? { country: owner.country } : {}),
    ...(typeof owner?.age === 'number' ? { age: owner.age } : {}),
    positions,
    attrs: publicAttrs,
    skills: validSkills,
    ...(Object.keys(tiers).length > 0 ? { skillTiers: tiers } : {}),
  }
}

function competitionLabelOf(record: MatchRecord): string {
  if (record.isLeague) return `联赛第 ${record.round ?? 1} 轮`
  if (record.mode === 'peak') return `巅峰之路 · 第 ${record.stage ?? 1} 关`
  if (record.mode === 'legend') return '传奇挑战'
  if (record.mode === 'cup') {
    const cupNames: Record<string, string> = {
      'season-community': '社区杯',
      'season-league': '联赛杯',
      'season-cross': '跨区杯',
      'season-champions': '星联杯',
      'season-legend': '传奇杯',
      'season-promotion': '升级杯',
      'season-d1-promotion': '精英升级附加赛',
      'season-event-draft': '星秀轮抽杯',
    }
    return (record.cupId && cupNames[record.cupId]) || '杯赛'
  }
  return '友谊赛'
}

function buildStatByPlayer(record: MatchRecord): Map<string, MatchRecord['playerStats'][number]> {
  const statByPlayer = new Map<string, MatchRecord['playerStats'][number]>()
  for (const s of record.playerStats ?? []) {
    statByPlayer.set(s.playerId, s)
    if (s.sourceId) statByPlayer.set(s.sourceId, s)
    statByPlayer.set(`${s.side}:${s.name}`, s)
  }
  return statByPlayer
}

function toChatSharedGoal(
  g: NonNullable<MatchRecord['goalDetails']>[number],
  duration: number,
  statByPlayer: ReadonlyMap<string, MatchRecord['playerStats'][number]>,
): ChatSharedGoal {
  const m = Math.max(1, Math.min(90, Math.floor(displayClock(g.clock, duration) / 60) + 1))
  const scStat = statByPlayer.get(g.playerId) ?? statByPlayer.get(`${g.side}:${g.playerName}`)
  const astStat = g.assistId
    ? statByPlayer.get(g.assistId)
    : g.assistName
      ? statByPlayer.get(`${g.side}:${g.assistName}`)
      : undefined
  const appId = g.appearanceId ?? scStat?.appearanceId
  const hCm = g.height ?? scStat?.height
  const num = g.number ?? scStat?.number
  const astAppId = g.assistAppearanceId ?? astStat?.appearanceId
  const astHCm = g.assistHeight ?? astStat?.height
  const astNum = g.assistNumber ?? astStat?.number
  return {
    minute: `${m}'`,
    playerName: g.playerName,
    side: g.side,
    ...(g.assistName ? { assistName: g.assistName } : {}),
    ...(appId ? { appearanceId: appId } : {}),
    ...(hCm ? { height: hCm } : {}),
    ...(num !== undefined ? { number: num } : {}),
    ...(astAppId ? { assistAppearanceId: astAppId } : {}),
    ...(astHCm ? { assistHeight: astHCm } : {}),
    ...(astNum !== undefined ? { assistNumber: astNum } : {}),
    origin: { x: Math.round(g.origin.x * 10) / 10, y: Math.round(g.origin.y * 10) / 10 },
    distance: Math.round(g.distance * 10) / 10,
    bodyPart: g.bodyPart,
    technique: g.technique,
    situation: g.situation,
    target: g.target,
  }
}

/** 从权威战报生成紧凑可预览的战报卡片快照（不含双方战术板/隐藏属性等敏感信息）。 */
export function buildChatSharedMatch(
  record: MatchRecord,
  colors: Pick<ChatSharedMatch, 'homeColor' | 'awayColor' | 'homeCosmetics' | 'awayCosmetics'>,
): ChatSharedMatch {
  const duration = record.durationSeconds ?? LOGIC_MATCH_SECONDS
  const statByPlayer = buildStatByPlayer(record)
  const goals: ChatSharedGoal[] = (record.goalDetails ?? []).slice(0, 12).map((g) => toChatSharedGoal(g, duration, statByPlayer))
  const highlights = extractMatchHighlights(record)
    .filter((h) => h.actionClip)
    .slice(0, 8)
    .map((h) => ({ badge: h.badge, shortLabel: h.shortLabel, side: h.team }))

  const playerSummary = buildMatchPlayerSummaries(record)
  const mvpPlayer = playerSummary.mvp ?? playerSummary.players[0]
  const mvpLine = mvpPlayer
    ? [
        ...(mvpPlayer.rating !== undefined ? [`评分 ${mvpPlayer.rating.toFixed(1)}`] : []),
        mvpPlayer.briefWithCards,
      ].filter(Boolean).join(' · ')
    : ''
  const players: ChatSharedMatchPlayer[] = [...playerSummary.home, ...playerSummary.away]
    .slice(0, 36)
    .map((p) => ({
      side: p.side,
      name: p.name,
      ...(p.number !== undefined ? { number: p.number } : {}),
      ...(p.position ? { position: p.position } : {}),
      minutes: p.minutes,
      ...(p.rating !== undefined ? { rating: p.rating } : {}),
      brief: p.briefWithCards,
    }))

  return {
    kind: 'match',
    recordId: record.id,
    competition: competitionLabelOf(record),
    homeName: record.homeName,
    awayName: record.awayName,
    ...(isHighLegendTier(legendTierOf(record.homeId)) ? { homeLegendId: record.homeId } : {}),
    ...(isHighLegendTier(legendTierOf(record.awayId)) ? { awayLegendId: record.awayId } : {}),
    homeColor: sanitizeChatColor(colors.homeColor),
    awayColor: sanitizeChatColor(colors.awayColor),
    ...(colors.homeCosmetics && Object.keys(colors.homeCosmetics).length ? { homeCosmetics: publicClubCosmetics(colors.homeCosmetics) } : {}),
    ...(colors.awayCosmetics && Object.keys(colors.awayCosmetics).length ? { awayCosmetics: publicClubCosmetics(colors.awayCosmetics) } : {}),
    score: { home: record.score.home, away: record.score.away },
    ...(record.shootout ? { shootout: { home: record.shootout.home, away: record.shootout.away } } : {}),
    stats: {
      possession: [Math.round(record.stats.home.possession), Math.round(record.stats.away.possession)],
      shots: [record.stats.home.shots, record.stats.away.shots],
      shotsOnTarget: [record.stats.home.shotsOnTarget, record.stats.away.shotsOnTarget],
      xg: [Math.round(record.stats.home.xg * 100) / 100, Math.round(record.stats.away.xg * 100) / 100],
    },
    goals,
    highlights,
    ...(mvpPlayer ? { mvp: { name: mvpPlayer.name, line: mvpLine || `出场 ${mvpPlayer.minutes}'` } } : {}),
    ...(players.length > 0 ? { players } : {}),
  }
}

/** 从完整赛后战报中提取单粒进球的作者级 3D 播映快照，不回落到任意高光裁剪，保证定位精确。 */
export function buildChatSharedGoal(
  record: MatchRecord,
  goalIndex: number,
  colors: Pick<ChatSharedMatch, 'homeColor' | 'awayColor' | 'homeCosmetics' | 'awayCosmetics'>,
): ChatSharedGoalClip | null {
  const details = record.goalDetails ?? []
  if (!Number.isInteger(goalIndex) || goalIndex < 0 || goalIndex >= details.length) return null

  const rawGoal = details[goalIndex]
  const scoreBefore = { home: 0, away: 0 }
  for (let i = 0; i < goalIndex; i++) {
    if (details[i].side === 'home') scoreBefore.home++
    else scoreBefore.away++
  }
  const scoreAfter = {
    home: scoreBefore.home + (rawGoal.side === 'home' ? 1 : 0),
    away: scoreBefore.away + (rawGoal.side === 'away' ? 1 : 0),
  }

  const duration = record.durationSeconds ?? LOGIC_MATCH_SECONDS
  const statByPlayer = buildStatByPlayer(record)
  const goal = toChatSharedGoal(rawGoal, duration, statByPlayer)

  const defendSide = rawGoal.side === 'home' ? 'away' : 'home'
  const defendersStats = (record.playerStats ?? []).filter((p) => p.side === defendSide)
  const keeper =
    defendersStats.find((p) => (p.saves ?? 0) > 0) ??
    defendersStats.find((p) => p.number === 1) ??
    [...defendersStats].sort((a, b) => b.minutes - a.minutes)[0]

  return {
    kind: 'goal',
    recordId: record.id,
    goalIndex,
    competition: competitionLabelOf(record),
    homeName: record.homeName,
    awayName: record.awayName,
    ...(isHighLegendTier(legendTierOf(record.homeId)) ? { homeLegendId: record.homeId } : {}),
    ...(isHighLegendTier(legendTierOf(record.awayId)) ? { awayLegendId: record.awayId } : {}),
    homeColor: sanitizeChatColor(colors.homeColor),
    awayColor: sanitizeChatColor(colors.awayColor),
    ...(colors.homeCosmetics && Object.keys(colors.homeCosmetics).length ? { homeCosmetics: publicClubCosmetics(colors.homeCosmetics) } : {}),
    ...(colors.awayCosmetics && Object.keys(colors.awayCosmetics).length ? { awayCosmetics: publicClubCosmetics(colors.awayCosmetics) } : {}),
    scoreBefore,
    scoreAfter,
    goal,
    ...(keeper
      ? {
          keeperName: keeper.name,
          ...(keeper.appearanceId ? { keeperAppearanceId: keeper.appearanceId } : {}),
          ...(keeper.height ? { keeperHeight: keeper.height } : {}),
          ...(keeper.number !== undefined ? { keeperNumber: keeper.number } : {}),
        }
      : {}),
  }
}

const FACILITY_DISPLAY_ORDER: readonly FacilityId[] = [
  'stadium',
  'academy',
  'medical',
  'psychology',
  'tactics',
  'analytics',
  'weather',
  'shop',
  'sponsor',
]

const BOOK_TIER_ORDER: Record<SkillTier, number> = { rainbow: 0, gold: 1, silver: 2 }

function bookCategoryOf(id: SkillId): ChatSharedBookCategory {
  if (isPassiveTrainingBook(id)) return 'passive'
  return skillCategory(id) === 'auxiliary' ? 'auxiliary' : 'primary'
}

function tierLabelOf(game: GameState): string {
  const tier = game.season?.tier
  if (!tier) return '联赛'
  const base = worldTierLabel(tier)
  if ((tier === 'division1' || tier === 'division2') && game.season?.conference) {
    return `${base} · ${conferenceLabel(game.season.conference, tier)}`
  }
  return base
}

/** 从玩家权威存档生成俱乐部设施等级名片（不含资金余额与欠薪等财务隐私）。 */
export function buildChatSharedFacilities(game: GameState): ChatSharedFacilities {
  const eco = economyOf(game)
  const seasonIndex = Math.max(1, game.season?.index ?? 1)
  const facilities = FACILITY_DISPLAY_ORDER.filter(id => isFacilityAvailable(id, seasonIndex))
  const items: ChatSharedFacilityEntry[] = facilities.map((id) => {
    const raw = eco[id]
    const stage = typeof raw === 'number' && Number.isFinite(raw) ? Math.min(MAX_FACILITY_STAGE, Math.max(1, Math.round(raw))) : 1
    return {
      id,
      label: FACILITIES[id].label,
      level: facilityLevel(stage),
      stage,
      stageInLevel: facilityStageInLevel(stage),
      maxStage: MAX_FACILITY_STAGE,
      maxed: stage >= MAX_FACILITY_STAGE,
    }
  })
  const totalStages = items.reduce((sum, item) => sum + item.stage, 0)
  const maxedCount = items.filter((item) => item.maxed).length
  const homeAtmosphereAttrBonus = Math.round(homeAtmosphereBonus(eco.stadium) * (GAME_RULES.homeAtmosphereScale ?? 1) * MAIN_ATTR_SCALE)
  const commercialWageBonus = isBoardWageCapReplacedByFfp(game) ? 0 : boardCommercialWageBonus(eco)
  return {
    kind: 'facilities',
    tierLabel: tierLabelOf(game),
    seasonIndex,
    fans: Math.max(0, Math.round(eco.fans ?? 0)),
    totalStages,
    maxTotalStages: items.length * MAX_FACILITY_STAGE,
    maxedCount,
    homeAtmosphereAttrBonus,
    commercialWageBonus,
    items,
  }
}

/** 从玩家权威书库生成单本技能书分享名片（严格按所拥有稀有度生成效果文本）。 */
export function buildChatSharedBook(game: GameState, bookId: string, tier: SkillTier): ChatSharedBook | null {
  const owned = game.legendBooks?.find((b) => b.id === bookId && b.tier === tier)
  if (!owned || !Object.hasOwn(SKILLS, owned.id)) return null
  const id = owned.id as SkillId
  const def = SKILLS[id]
  const category = bookCategoryOf(id)
  return {
    kind: 'book',
    bookId: id,
    tier: owned.tier,
    label: legendBookLabel(owned),
    category,
    desc: def.desc,
    effect: skillEffectText(id, owned.tier) || def.desc,
    requirement: category === 'passive' ? '培养期携带生效 · 不占实战技能槽' : bookRequirementText(owned),
  }
}

/** 从玩家权威书库生成技能书收藏总览名片。 */
export function buildChatSharedBooks(game: GameState): ChatSharedBooks | null {
  const books = (game.legendBooks ?? []).filter((b) => Object.hasOwn(SKILLS, b.id))
  if (books.length === 0) return null
  let rainbow = 0
  let gold = 0
  let silver = 0
  for (const book of books) {
    if (book.tier === 'rainbow') rainbow++
    else if (book.tier === 'gold') gold++
    else silver++
  }
  const sorted = [...books].sort(
    (a, b) => BOOK_TIER_ORDER[a.tier] - BOOK_TIER_ORDER[b.tier] || legendBookLabel(a).localeCompare(legendBookLabel(b), 'zh-CN'),
  )
  const featured: ChatSharedBookSummary[] = sorted.slice(0, 24).map((b) => ({
    id: b.id as SkillId,
    tier: b.tier,
    label: legendBookLabel(b),
    category: bookCategoryOf(b.id as SkillId),
  }))
  return {
    kind: 'books',
    total: books.length,
    rainbow,
    gold,
    silver,
    featured,
  }
}

/** 从当前战术或指定战术预设生成可分享、可一键导入的纯战术方案快照（不含具体球员 ID 或体能隐私）。 */
export function buildChatSharedTactics(game: GameState, presetId?: string): ChatSharedTactics | null {
  let targetLineup = game.lineup
  let presetName: string | undefined
  if (presetId) {
    const preset = findTacticPreset(game.lineup, presetId)
    if (!preset) return null
    targetLineup = preset.lineup
    presetName = preset.name
  }
  const formation = FORMATIONS[targetLineup.formationId]
  if (!formation) return null
  const rawInstructions = targetLineup.tacticalInstructions
    ? normalizeInstructions(targetLineup.tacticalInstructions)
    : instructionsFromLegacyTactics(targetLineup.tactics)
  const styleInfo = inferStyleForInstructions(rawInstructions, targetLineup.tacticalStyle)
  const styleName = STYLES_REV3[styleInfo.styleId]?.name ?? '自定义'
  const legacyTactics = legacyTacticsFromInstructions(rawInstructions)
  const slots: ChatSharedTacticsSlot[] = formation.slots.map((slot) => {
    const starter = targetLineup.starters.find((s) => s.slotId === slot.id)
    const roleId: RoleId = starter?.role && ROLES[starter.role]?.position === slot.position ? starter.role : slot.defaultRole
    const pos = slotPosition(targetLineup, slot)
    return {
      slotId: slot.id,
      label: slot.label,
      position: slot.position,
      roleId,
      roleLabel: ROLES[roleId]?.label ?? roleId,
      x: Math.round(pos.x * 1000) / 1000,
      y: Math.round(pos.y * 1000) / 1000,
    }
  })
  let customPositions: Record<string, { x: number; y: number }> | undefined
  if (targetLineup.customPositions) {
    const validIds = new Set(formation.slots.map((s) => s.id))
    const entries = Object.entries(targetLineup.customPositions)
      .filter(([id, pt]) => validIds.has(id) && pt && Number.isFinite(pt.x) && Number.isFinite(pt.y))
      .map(([id, pt]) => [id, { x: Math.round(pt.x * 1000) / 1000, y: Math.round(pt.y * 1000) / 1000 }] as const)
    if (entries.length > 0) customPositions = Object.fromEntries(entries)
  }
  const matchPlanId: MatchPlanId = targetLineup.matchPlan && isMatchPlanId(targetLineup.matchPlan) ? targetLineup.matchPlan : 'standard'
  const customRuleCount = (targetLineup.matchPlanRules ?? []).filter((r) => r.enabled).length
  const backupCount = targetLineup.backupTactics?.length ?? 0
  const familiarityPct = Math.round(computeLineupFamiliarity(game.roster, targetLineup, game.economy?.tactics ?? 1) * 100)
  return {
    kind: 'tactics',
    ...(presetName ? { presetName } : {}),
    formationId: formation.id,
    formationLabel: formation.label,
    styleId: styleInfo.styleId,
    styleName,
    styleAdjusted: styleInfo.adjusted,
    instructions: rawInstructions,
    tactics: legacyTactics,
    slots,
    ...(customPositions ? { customPositions } : {}),
    matchPlanId,
    matchPlanName: MATCH_PLANS[matchPlanId].name,
    customRuleCount,
    backupCount,
    familiarityPct,
  }
}

/** 从当前首发阵容生成公开首发十一人名片（不含隐藏属性、体能、伤停或替补细节）。 */
export function buildChatSharedLineup(game: GameState): ChatSharedLineup | null {
  const lineup = game.lineup
  const formation = FORMATIONS[lineup?.formationId]
  if (!formation) return null
  const byId = new Map(game.roster.map((p) => [p.id, p]))
  const cardById = new Map(cardsOf(game).map((c) => [c.id, c]))
  const rawInstructions = lineup.tacticalInstructions
    ? normalizeInstructions(lineup.tacticalInstructions)
    : instructionsFromLegacyTactics(lineup.tactics)
  const styleInfo = inferStyleForInstructions(rawInstructions, lineup.tacticalStyle)
  const styleName = STYLES_REV3[styleInfo.styleId]?.name ?? '自定义'

  const starters: ChatSharedLineupStarter[] = []
  let caSum = 0
  for (const slot of formation.slots) {
    const entry = lineup.starters.find((s) => s.slotId === slot.id)
    const player = entry ? byId.get(entry.playerId) : undefined
    if (!entry || !player) continue
    const isGk = player.positions.GK > 0
    const ca = Math.round(caOf(player.attrs, isGk) * 10) / 10
    caSum += ca
    const pos = slotPosition(lineup, slot)
    const equippedCard = player.equippedCardId ? cardById.get(player.equippedCardId) : undefined
    const validSkills = (player.skills ?? []).filter((id): id is SkillId => Object.hasOwn(SKILLS, id)).slice(0, 6)
    const tiers: Partial<Record<SkillId, SkillTier>> = {}
    for (const s of validSkills) {
      const t = player.skillTiers?.[s]
      if (t === 'silver' || t === 'gold' || t === 'rainbow') tiers[s] = t
    }
    const roleId = ROLES[entry.role] ? entry.role : slot.defaultRole
    starters.push({
      slotId: slot.id,
      slotLabel: slot.label,
      position: slot.position,
      roleLabel: ROLES[roleId]?.label ?? roleId,
      x: Math.round(pos.x * 1000) / 1000,
      y: Math.round(pos.y * 1000) / 1000,
      playerName: player.name,
      ca,
      proficiency: Math.round(slotPositionValue(player, slot)),
      ...(player.country ? { country: player.country } : {}),
      ...(typeof player.age === 'number' ? { age: player.age } : {}),
      ...(equippedCard ? { cardTitle: cardDisplayName(equippedCard) } : {}),
      skills: validSkills,
      ...(Object.keys(tiers).length > 0 ? { skillTiers: tiers } : {}),
    })
  }
  if (starters.length === 0) return null
  const rating = Math.round(lineupRating(game.roster, lineup, game.cards))
  const avgCa = Math.round((caSum / starters.length) * 10) / 10
  const familiarityPct = Math.round(computeLineupFamiliarity(game.roster, lineup, game.economy?.tactics ?? 1) * 100)
  return {
    kind: 'lineup',
    formationId: formation.id,
    formationLabel: formation.label,
    styleName: styleInfo.adjusted ? `${styleName}·微调` : styleName,
    rating,
    avgCa,
    familiarityPct,
    tierLabel: tierLabelOf(game),
    starters,
  }
}

/**
 * 巅峰之路 / 无尽之路的最高挑战卡：关卡、状态和比分都来自存档里已结算的记录，
 * 客户端只提交分享请求，不能伪造进度。
 */
export function buildChatSharedPeak(game: GameState): ChatSharedPeak | null {
  const peak = game.pve?.peak
  if (!peak) return null
  const cleared = Math.max(0, Math.floor(peak.cleared ?? 0))
  const challenged = Math.max(cleared, Math.floor(peak.challenged ?? 0))
  const stage = Math.max(1, challenged > 0 ? challenged : cleared + 1)
  const def = peakStageDef(stage)
  const history = (peak.history ?? []).filter((entry) => entry.stage === stage)
  const last = history[0]
  const playing = game.activeMatch?.context?.mode === 'peak' && game.activeMatch.context.stage === stage
  const status: ChatSharedPeak['status'] = playing
    ? 'playing'
    : last
      ? last.won ? 'cleared' : 'failed'
      : stage <= cleared ? 'cleared' : 'not_played'
  return {
    kind: 'peak',
    seasonIndex: Math.max(1, game.season?.index ?? 1),
    highestCleared: cleared,
    highestChallenged: challenged,
    stage,
    endless: stage > PEAK_STAGE_COUNT,
    opponentName: def.team.club,
    opponentFormation: def.team.formationId,
    environment: matchEnvironmentSummary(peakStageEnvironment(stage)),
    status,
    ...(last?.score ? { lastScore: { home: last.score.home, away: last.score.away } } : {}),
  }
}

/** 从玩家权威存档生成俱乐部荣誉与全模式进度名片。 */
export function buildChatSharedHonors(game: GameState): ChatSharedHonors {
  const eco = economyOf(game)
  const table = game.season?.table ?? []
  const rankIdx = table.findIndex((row) => row.teamId === 'player')
  const leagueRank = rankIdx >= 0 ? rankIdx + 1 : null
  const rating = Math.round(lineupRating(game.roster, game.lineup, game.cards))
  const rawTrophies = game.pve?.trophies ?? []
  const grouped = new Map<string, ChatSharedTrophyGroup>()
  for (const t of rawTrophies) {
    const row = grouped.get(t.cupId) ?? { cupId: t.cupId, cupName: t.cupName, count: 0, lastSeason: 0 }
    row.count += 1
    row.lastSeason = Math.max(row.lastSeason, t.seasonIndex)
    grouped.set(t.cupId, row)
  }
  const trophies = [...grouped.values()].sort((a, b) => b.count - a.count || b.lastSeason - a.lastSeason)

  const seenSeasons = new Set<number>()
  let leagueTitles = 0
  for (const s of [...(game.seasonHistory ?? []), game.season]) {
    if (!s || seenSeasons.has(s.index)) continue
    seenSeasons.add(s.index)
    if (s.finished && s.champion === 'player') leagueTitles++
  }

  // 100 关之后进入无尽之路，这里保留真实进度；peakTotal 仍表示固定关卡数。
  const peakCleared = Math.max(0, Math.floor(game.pve?.peak?.cleared ?? 0))
  const peakChallenged = Math.max(peakCleared, Math.floor(game.pve?.peak?.challenged ?? 0))
  const legendWins = Object.values(game.pve?.legends ?? {}).filter((row) => (row?.won ?? 0) > 0).length
  const ach = achievementSummary(game)

  return {
    kind: 'honors',
    seasonIndex: Math.max(1, game.season?.index ?? 1),
    tierLabel: tierLabelOf(game),
    leagueRank,
    leagueSize: table.length,
    rating,
    fans: Math.max(0, Math.round(eco.fans ?? 0)),
    trophyTotal: rawTrophies.length,
    trophies,
    leagueTitles,
    peakCleared,
    peakTotal: PEAK_STAGE_COUNT,
    ...(peakChallenged > 0 ? { peakChallenged } : {}),
    legendWins,
    legendTotal: LEGEND_TEAMS.length,
    achUnlocked: ach.unlocked,
    achTotal: ach.total,
    cupCeilingBonus: cupCeilingBonus(game),
    achCeilingBonus: achievementCeilingBonus(game),
  }
}

/** 只公开分享者已解锁的一个成就，数值以分享时记录为准。 */
export function buildChatSharedAchievement(game: GameState, achievementId: string): ChatSharedAchievement | null {
  const item = evaluateAchievements(game).find((row) => row.id === achievementId && row.unlocked)
  if (!item) return null
  return {
    kind: 'achievement',
    achievementId: item.id,
    title: item.title,
    desc: item.desc,
    best: item.current,
    ...(item.recordLowerBound ? { recordLowerBound: true } : {}),
    unit: item.unit,
    badge: item.hidden ? 'hidden-unlocked' : item.category === 'welfare' ? 'welfare' : 'standard',
  }
}

/** 从玩家权威青训营生成公开青训小妖名片（仅含星级、年龄、目标位置与成长方向，不泄露成长速度/隐藏属性/性格）。 */
export function buildChatSharedYouth(game: GameState, playerId: string, now = Date.now()): ChatSharedYouth | null {
  const member = game.youth?.members?.find((m) => m.player.id === playerId)
  if (!member) return null
  const player = youthPlayer(game, member)
  const currentCa = youthCA(player)
  const currentStars = youthStars(currentCa)
  const potentialStars = youthStars(Math.max(currentCa, member.ceiling))
  const tierMeta = YOUTH_TIERS[member.tier] ?? YOUTH_TIERS.ordinary
  const focusMeta = YOUTH_FOCUSES[member.plan.focus] ?? YOUTH_FOCUSES.balanced
  return {
    kind: 'youth',
    playerId: player.id,
    playerName: player.name,
    age: player.age ?? member.initialAge,
    country: player.country,
    position: member.plan.position,
    positionLabel: DETAILED_POSITION_LABELS[member.plan.position] ?? member.plan.position,
    focusLabel: focusMeta.label,
    tier: member.tier,
    tierLabel: tierMeta.label,
    currentStars,
    potentialStars,
    calledUp: member.calledUp,
    completed: now >= member.endsAt,
    growthCount: member.growth.filter((g) => g.caAfter > g.caBefore + 1e-8).length,
    appearanceId: playerAppearanceId(player),
  }
}

function isValidChatAttachment(raw: unknown): raw is ChatAttachment {
  if (!raw || typeof raw !== 'object') return false
  const obj = raw as Record<string, unknown>
  if (obj.kind === 'performance') {
    const totals = obj.totals as Record<string, unknown> | undefined
    const finiteNonnegative = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0
    const basic = ['goals', 'assists', 'shots', 'passes', 'passesCompleted', 'tackles', 'interceptions', 'distance', 'touches', 'yellowCards', 'redCards']
    const advanced = ['shotsOnTarget', 'xg', 'chancesCreated', 'chancesConverted', 'xa', 'tackleAttempts', 'rating', 'saves', 'goalsConceded', 'claims', 'xgConceded']
    const cov = totals?.coverage as Record<string, unknown> | undefined
    const minutes = totals?.metricMinutes as Record<string, unknown> | undefined
    const rates = ['tackleRate', 'chanceRate', 'saveRate'].map(key => totals?.[key] as Record<string, unknown> | undefined)
    const delta = totals?.goalsPrevented as Record<string, unknown> | undefined
    return typeof obj.playerId === 'string' && typeof obj.playerName === 'string' && typeof obj.isGk === 'boolean' &&
      (obj.period === 'season' || obj.period === 'career') && (obj.competition === 'all' || obj.competition === 'league' || obj.competition === 'cup') &&
      finiteNonnegative(obj.seasonIndex) && !!totals && ['appearances', 'minutes', 'wins', 'resultsKnown', 'cleanSheets'].every(key => finiteNonnegative(totals[key])) &&
      [...basic, ...advanced].every(key => totals[key] === null || finiteNonnegative(totals[key])) &&
      !!cov && advanced.every(key => finiteNonnegative(cov[key])) && !!minutes && finiteNonnegative(minutes.saves) && finiteNonnegative(minutes.goalsConceded) &&
      rates.every(rate => !!rate && finiteNonnegative(rate.success) && finiteNonnegative(rate.attempts) && finiteNonnegative(rate.matches)) &&
      !!delta && typeof delta.value === 'number' && Number.isFinite(delta.value) && finiteNonnegative(delta.matches)
  }
  if (obj.kind === 'card') {
    return (
      typeof obj.cardId === 'string' &&
      typeof obj.playerId === 'string' &&
      typeof obj.playerName === 'string' &&
      typeof obj.cardTitle === 'string' &&
      typeof obj.ca === 'number' &&
      Number.isFinite(obj.ca) &&
      !!obj.positions &&
      typeof obj.positions === 'object' &&
      !!obj.attrs &&
      typeof obj.attrs === 'object' &&
      Array.isArray(obj.skills)
    )
  }
  if (obj.kind === 'match') {
    const score = obj.score as Record<string, unknown> | undefined
    const stats = obj.stats as Record<string, unknown> | undefined
    return (
      typeof obj.recordId === 'string' &&
      typeof obj.competition === 'string' &&
      typeof obj.homeName === 'string' &&
      typeof obj.awayName === 'string' &&
      typeof obj.homeColor === 'string' &&
      typeof obj.awayColor === 'string' &&
      !!score &&
      typeof score.home === 'number' &&
      typeof score.away === 'number' &&
      !!stats &&
      Array.isArray(stats.possession) &&
      Array.isArray(stats.shots) &&
      Array.isArray(stats.shotsOnTarget) &&
      Array.isArray(stats.xg) &&
      Array.isArray(obj.goals) &&
      Array.isArray(obj.highlights) &&
      (obj.players === undefined || (
        Array.isArray(obj.players) &&
        obj.players.length <= 36 &&
        obj.players.every((p) => {
          if (!p || typeof p !== 'object') return false
          const row = p as Record<string, unknown>
          return (
            (row.side === 'home' || row.side === 'away') &&
            typeof row.name === 'string' &&
            typeof row.minutes === 'number' &&
            Number.isFinite(row.minutes) &&
            typeof row.brief === 'string' &&
            (row.rating === undefined || (typeof row.rating === 'number' && Number.isFinite(row.rating))) &&
            (row.number === undefined || (typeof row.number === 'number' && Number.isFinite(row.number))) &&
            (row.position === undefined || typeof row.position === 'string')
          )
        })
      ))
    )
  }
  if (obj.kind === 'goal') {
    const scoreBefore = obj.scoreBefore as Record<string, unknown> | undefined
    const scoreAfter = obj.scoreAfter as Record<string, unknown> | undefined
    const goal = obj.goal as Record<string, unknown> | undefined
    return (
      typeof obj.recordId === 'string' &&
      typeof obj.goalIndex === 'number' &&
      Number.isInteger(obj.goalIndex) &&
      obj.goalIndex >= 0 &&
      typeof obj.competition === 'string' &&
      typeof obj.homeName === 'string' &&
      typeof obj.awayName === 'string' &&
      typeof obj.homeColor === 'string' &&
      typeof obj.awayColor === 'string' &&
      !!scoreBefore &&
      typeof scoreBefore.home === 'number' &&
      typeof scoreBefore.away === 'number' &&
      !!scoreAfter &&
      typeof scoreAfter.home === 'number' &&
      typeof scoreAfter.away === 'number' &&
      !!goal &&
      typeof goal.minute === 'string' &&
      typeof goal.playerName === 'string' &&
      (goal.side === 'home' || goal.side === 'away')
    )
  }
  if (obj.kind === 'facilities') {
    return (
      typeof obj.tierLabel === 'string' &&
      typeof obj.seasonIndex === 'number' &&
      Number.isFinite(obj.seasonIndex) &&
      typeof obj.fans === 'number' &&
      Number.isFinite(obj.fans) &&
      typeof obj.totalStages === 'number' &&
      typeof obj.maxTotalStages === 'number' &&
      typeof obj.maxedCount === 'number' &&
      typeof obj.homeAtmosphereAttrBonus === 'number' &&
      typeof obj.commercialWageBonus === 'number' &&
      Array.isArray(obj.items) &&
      obj.items.every(
        (item) =>
          !!item &&
          typeof item === 'object' &&
          typeof (item as Record<string, unknown>).id === 'string' &&
          typeof (item as Record<string, unknown>).label === 'string' &&
          typeof (item as Record<string, unknown>).level === 'number' &&
          typeof (item as Record<string, unknown>).stage === 'number',
      )
    )
  }
  if (obj.kind === 'book') {
    return (
      typeof obj.bookId === 'string' &&
      (obj.tier === 'silver' || obj.tier === 'gold' || obj.tier === 'rainbow') &&
      typeof obj.label === 'string' &&
      (obj.category === 'primary' || obj.category === 'auxiliary' || obj.category === 'passive') &&
      typeof obj.desc === 'string' &&
      typeof obj.effect === 'string' &&
      typeof obj.requirement === 'string'
    )
  }
  if (obj.kind === 'books') {
    return (
      typeof obj.total === 'number' &&
      typeof obj.rainbow === 'number' &&
      typeof obj.gold === 'number' &&
      typeof obj.silver === 'number' &&
      Array.isArray(obj.featured)
    )
  }
  if (obj.kind === 'tactics') {
    return (
      typeof obj.formationId === 'string' &&
      Object.hasOwn(FORMATIONS, obj.formationId) &&
      typeof obj.formationLabel === 'string' &&
      isStyleId(obj.styleId) &&
      typeof obj.styleName === 'string' &&
      typeof obj.styleAdjusted === 'boolean' &&
      tryValidateInstructions(obj.instructions).ok &&
      !!obj.tactics &&
      typeof obj.tactics === 'object' &&
      Array.isArray(obj.slots) &&
      typeof obj.matchPlanId === 'string' &&
      isMatchPlanId(obj.matchPlanId) &&
      typeof obj.matchPlanName === 'string' &&
      typeof obj.customRuleCount === 'number' &&
      typeof obj.backupCount === 'number' &&
      typeof obj.familiarityPct === 'number'
    )
  }
  if (obj.kind === 'lineup') {
    return (
      typeof obj.formationId === 'string' &&
      Object.hasOwn(FORMATIONS, obj.formationId) &&
      typeof obj.formationLabel === 'string' &&
      typeof obj.styleName === 'string' &&
      typeof obj.rating === 'number' &&
      Number.isFinite(obj.rating) &&
      typeof obj.avgCa === 'number' &&
      Number.isFinite(obj.avgCa) &&
      typeof obj.familiarityPct === 'number' &&
      typeof obj.tierLabel === 'string' &&
      Array.isArray(obj.starters) &&
      obj.starters.length > 0
    )
  }
  if (obj.kind === 'honors') {
    return (
      typeof obj.seasonIndex === 'number' &&
      typeof obj.tierLabel === 'string' &&
      (obj.leagueRank === null || typeof obj.leagueRank === 'number') &&
      typeof obj.leagueSize === 'number' &&
      typeof obj.rating === 'number' &&
      typeof obj.fans === 'number' &&
      typeof obj.trophyTotal === 'number' &&
      Array.isArray(obj.trophies) &&
      typeof obj.leagueTitles === 'number' &&
      typeof obj.peakCleared === 'number' &&
      typeof obj.peakTotal === 'number' &&
      (obj.peakChallenged === undefined || typeof obj.peakChallenged === 'number') &&
      typeof obj.legendWins === 'number' &&
      typeof obj.legendTotal === 'number' &&
      typeof obj.achUnlocked === 'number' &&
      typeof obj.achTotal === 'number' &&
      typeof obj.cupCeilingBonus === 'number' &&
      typeof obj.achCeilingBonus === 'number'
    )
  }
  if (obj.kind === 'peak') {
    return (
      typeof obj.seasonIndex === 'number' &&
      typeof obj.highestCleared === 'number' &&
      typeof obj.highestChallenged === 'number' &&
      typeof obj.stage === 'number' &&
      typeof obj.endless === 'boolean' &&
      typeof obj.opponentName === 'string' &&
      typeof obj.opponentFormation === 'string' &&
      (obj.environment === undefined || typeof obj.environment === 'string') &&
      (obj.status === 'cleared' || obj.status === 'failed' || obj.status === 'playing' || obj.status === 'not_played') &&
      (obj.lastScore === undefined || (typeof obj.lastScore === 'object' && obj.lastScore !== null && typeof (obj.lastScore as { home?: unknown }).home === 'number' && typeof (obj.lastScore as { away?: unknown }).away === 'number'))
    )
  }
  if (obj.kind === 'achievement') {
    return (
      typeof obj.achievementId === 'string' &&
      typeof obj.title === 'string' &&
      typeof obj.desc === 'string' &&
      typeof obj.best === 'number' && Number.isSafeInteger(obj.best) && obj.best >= 0 &&
      (obj.recordLowerBound === undefined || obj.recordLowerBound === true) &&
      typeof obj.unit === 'string' &&
      (obj.badge === 'standard' || obj.badge === 'hidden-unlocked' || obj.badge === 'welfare')
    )
  }
  if (obj.kind === 'youth') {
    return (
      typeof obj.playerId === 'string' &&
      typeof obj.playerName === 'string' &&
      typeof obj.age === 'number' &&
      typeof obj.country === 'string' &&
      typeof obj.position === 'string' &&
      typeof obj.positionLabel === 'string' &&
      typeof obj.focusLabel === 'string' &&
      typeof obj.tier === 'string' &&
      typeof obj.tierLabel === 'string' &&
      typeof obj.currentStars === 'number' &&
      typeof obj.potentialStars === 'number' &&
      typeof obj.calledUp === 'boolean' &&
      typeof obj.completed === 'boolean' &&
      typeof obj.growthCount === 'number'
    )
  }
  if (obj.kind === 'best-xi') {
    const validTier = obj.tier === 'champions' || obj.tier === 'division1' || obj.tier === 'division2'
    return (
      validTier &&
      typeof obj.tierLabel === 'string' &&
      typeof obj.seasonIndex === 'number' && Number.isFinite(obj.seasonIndex) &&
      typeof obj.dayIndex === 'number' && Number.isFinite(obj.dayIndex) &&
      typeof obj.dateLabel === 'string' && obj.dateLabel.length > 0 &&
      Array.isArray(obj.rounds) &&
      typeof obj.formationId === 'string' && Object.hasOwn(FORMATIONS, obj.formationId) && !isLegacyFormation(obj.formationId) &&
      typeof obj.avgRating === 'number' && Number.isFinite(obj.avgRating) &&
      typeof obj.ownCount === 'number' && Number.isFinite(obj.ownCount) && obj.ownCount >= 0 &&
      Array.isArray(obj.players) &&
      obj.players.length > 0 &&
      obj.players.length <= 11 &&
      obj.players.every((p) => {
        if (!p || typeof p !== 'object') return false
        const row = p as Record<string, unknown>
        return (
          typeof row.slotId === 'string' &&
          typeof row.position === 'string' &&
          typeof row.slotLabel === 'string' &&
          typeof row.x === 'number' && Number.isFinite(row.x) &&
          typeof row.y === 'number' && Number.isFinite(row.y) &&
          typeof row.playerId === 'string' &&
          typeof row.playerName === 'string' &&
          typeof row.clubId === 'string' &&
          typeof row.clubName === 'string' &&
          typeof row.clubColor === 'string' &&
          typeof row.rating === 'number' && Number.isFinite(row.rating) &&
          typeof row.appearances === 'number' && Number.isFinite(row.appearances) &&
          typeof row.minutes === 'number' && Number.isFinite(row.minutes) &&
          typeof row.goals === 'number' && Number.isFinite(row.goals) &&
          typeof row.assists === 'number' && Number.isFinite(row.assists)
        )
      })
    )
  }
  return false
}

function isValidPublicEntityCard(raw: unknown): raw is ChatPublicEntityCard {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false
  const card = raw as Record<string, unknown>
  const text = (value: unknown, max = 120) => typeof value === 'string' && value.length > 0 && value.length <= max
  if (!text(card.clubId) || !text(card.name)) return false
  if (card.kind === 'club') {
    return text(card.color, 32) && ['champions', 'division1', 'division2', 'legend'].includes(String(card.tier))
  }
  if (card.kind === 'player') {
    return text(card.playerId) && text(card.clubName) && POSITIONS.includes(card.position as Position) &&
      typeof card.ca === 'number' && Number.isFinite(card.ca) &&
      (card.country === undefined || text(card.country)) &&
      (card.age === undefined || (typeof card.age === 'number' && Number.isFinite(card.age)))
  }
  return false
}

export function isValidChatMessage(value: unknown): value is ChatMessage {
  if (!value || typeof value !== 'object') return false
  const item = value as Record<string, unknown>
  if (item.share !== undefined && !isValidChatAttachment(item.share)) return false
  if (item.entityCards !== undefined && (item.accountId !== CHAT_ASSISTANT_ID || !Array.isArray(item.entityCards) ||
    item.entityCards.length > CHAT_PUBLIC_ENTITY_LIMIT || !item.entityCards.every(isValidPublicEntityCard))) return false
  if (item.mentions !== undefined && (!Array.isArray(item.mentions) || item.mentions.length > CHAT_MENTION_LIMIT ||
    !item.mentions.every(m => m && typeof m.accountId === 'string' && m.accountId.length > 0 &&
      (m.username === undefined || (typeof m.username === 'string' && isChatUsername(m.username))) &&
      (m.clubName === undefined ? typeof m.username === 'string' : typeof m.clubName === 'string' && isChatClubMentionName(m.clubName))))) return false
  return (
    typeof item.id === 'string' &&
    item.id.length > 0 &&
    typeof item.accountId === 'string' &&
    typeof item.username === 'string' &&
    typeof item.clubId === 'string' &&
    typeof item.clubName === 'string' &&
    typeof item.clubColor === 'string' &&
    typeof item.text === 'string' &&
    item.text.length > 0 &&
    typeof item.at === 'number' &&
    Number.isFinite(item.at)
  )
}

/** 按 id 去重追加，并始终只保留最新的 limit 条消息。 */
export function appendChatMessage(
  history: readonly ChatMessage[],
  incoming: ChatMessage,
  limit = CHAT_HISTORY_LIMIT,
): ChatMessage[] {
  if (history.some((item) => item.id === incoming.id)) {
    return history.length > limit ? history.slice(-limit) : [...history]
  }
  const next = [...history, incoming]
  return next.length > limit ? next.slice(-limit) : next
}
