import type { ActiveMatchSave, AITeam, AttrKey, DetailedPosition, EventDef, FormationId, GameState, Lineup, PlayerCard, Position, RoleId, RouteId, Tactics, TrainingAutoConfig, TrainingSession } from '../src/game/types.ts'
import type { MatchPlayerState, MatchState } from '../src/game/match/types.ts'
import {
  BOARD_CHOICE_MAX_ROUND,
  BOARD_FOCUS_META,
  BOARD_WAGE_SLIDER_ROUNDS,
  adjustBoardBudgetSlider,
  ambitiousLockReason,
  boardCommercialWageBonus,
  boardEffectiveWageCap,
  boardSliderBounds,
  canSwitchCurrentBoardAmbition,
  chooseBoardAmbition,
  chooseBoardFocus,
  effectiveCrossCupBonus,
  ensureBoard,
  evaluateClubCupStage,
  isAmbitiousAllowed,
  isBoardAmbition,
  isBoardBudgetActive,
  isBoardFocus,
  isBoardTier,
  isBoardTrustCrisis,
  isBoardWageCapReplacedByFfp,
  refreshOffseasonBoardPreview,
  requestExtraTransferBudget,
  resolveBoardFocus,
  syncBoardLockState,
} from '../src/game/board.ts'
import { payTransferDebtArrears } from '../src/game/transfer-contracts-loans.ts'
import { autoOptimizeFfpCards, executeFfpComplianceReset, payFfpTaxArrears, previewGameFfp, previewStrongestSquadFfp, registrationAdjustmentWindow, setFfpRegistration } from '../src/game/ffp.ts'
import { playerTransferStatusOf, resolveOfferOfficeDialog, setPlayerTransferStatus } from '../src/game/transfer-selling.ts'
import { ensureTransferLedger } from '../src/game/transfer-negotiation.ts'
import { buildOwnerlessTeams, worldWageBill } from '../src/game/world.ts'
import { isPlayerAutoRenew, previewContractRenewal, rosterWageBill, setPlayerAutoRenew } from '../src/game/wages.ts'
import {
  POSITION_COMPLEX_UNLOCK_SEASON,
  POSITION_FACILITIES,
  POSITION_COMPLEX_MAX_BUILDERS,
  POSITION_FACILITY_MAX_LEVEL,
  availablePositionWings,
  isPositionComplexUnlocked,
  isPositionFacilityId,
  nextPositionBuilderCost,
  positionComplexActiveJobs,
  positionComplexBuilders,
  positionComplexOf,
  positionWingLevel,
  positionWingUpgradeCost,
  positionWingUpgradeHours,
  settlePositionComplex,
  startPositionWingUpgrade,
  unlockPositionBuilder,
} from '../src/game/position-complex.ts'
import {
  MAX_RETIRED_NUMBERS,
  collectHallOfFameOverview,
  inductHallOfFame,
  retireShirtNumber,
  unretireShirtNumber,
} from '../src/game/hall-of-fame.ts'
import { applyTour, toursFor } from '../src/game/tours.ts'
import { leagueClubs, missingLegends, standings as tourLeagueStandings } from '../src/game/tours/league.ts'
import { DYNASTY_ENABLED, type League as TourLeague } from '../src/game/tours/model.ts'
import { chemistryExpired, chemistryTierLabel, chemistryValue } from '../src/game/chemistry.ts'
import { CHEMISTRY_BOND_THRESHOLDS, CHEMISTRY_MAX_ACTIVE_BONDS, sanitizeChemistryLocks } from '../src/game/chemistry-bonds.ts'
import {
  BUYER_TRANSFER_STAMP_BRACKETS,
  FREE_SIGNING_FEE_CA_BRACKETS,
  SEASONAL_TRANSFER_SURTAX_RATE,
  TIER_SEASON_TRANSFER_ALLOWANCE,
  seasonTransferSpendOf,
} from '../src/game/transfer-rules.ts'
import {
  COACH_STYLE_LABELS,
  PITCH_CARDS,
  PITCH_CARDS_DECK_SIZE,
  PITCH_CARDS_INITIAL_MMR,
  PITCH_CARDS_MATCH_PACK_DAILY_LIMIT,
  PITCH_CARDS_MIN_SEASON,
  PITCH_CARDS_REWARD_BOOKS,
  PITCH_CARDS_TIERS,
  PITCH_CARD_DUST_CRAFT_COST,
  PITCH_CARD_DUST_REFUND,
  PITCH_CARD_PACK_RATES,
  buildPitchCardLeaderboard,
  canClaimDailyPitchCardPacks,
  currentPitchCardTier,
  getDailyMatchPacksEarned,
  isPitchCardBookUnlocked,
  laneScores,
  maxCopiesForCard,
  pitchCardRankLabel,
} from '../src/game/events/pitch-cards/index.ts'
import { isRetiringThisSeason } from '../src/game/retirement.ts'
import { detailedPositionForSlot, effectiveSlotPosition, isDetailedPosition, normalizePitchPosition, readDetailedPositions, slotPositionValue } from '../src/game/detailed-positions.ts'
import { cloneSlotPreferencesMap, validateLineupSlotPreferences } from '../src/game/action-preferences.ts'
import {
  STYLE_IMPRINT_ACTION_HINTS,
  STYLE_IMPRINT_EFFECT_HINTS,
  STYLE_IMPRINT_GOLD_XP,
  STYLE_IMPRINT_GROUPS,
  STYLE_IMPRINT_MAX_XP,
  STYLE_IMPRINT_SEASON,
  canChooseStyleImprint,
  readStyleImprint,
  selectStyleImprint,
  styleImprintRoute,
  styleImprintTier,
  type StyleImprintId,
} from '../src/game/style-imprint.ts'
import {
  CORNER_DELIVERY_CHOICES,
  FREE_KICK_PREFERENCE_CHOICES,
  FREE_KICK_TARGET_CHOICES,
  MAX_SHOOTOUT_ORDER,
  sanitizeSetPiecePlan,
} from '../src/game/pes/set-piece-plan.ts'
import {
  ATTACK_FALLBACK_INSTRUCTIONS,
  ATTACK_INSTRUCTION_LABELS,
  ATTACK_INSTRUCTIONS,
  DEFENSE_FALLBACK_INSTRUCTIONS,
  DEFENSE_INSTRUCTION_LABELS,
  DEFENSE_INSTRUCTIONS,
  MAX_ROUTINES_PER_CONTEXT,
  MAX_ROUTINE_CANDIDATES,
  MAX_ROUTINE_SLOTS,
  ROUTINE_GROUP_LABELS,
  ROUTINE_KIND_LABELS,
  SET_PIECE_ROUTINES_VERSION,
  defaultSetPieceRoutines,
  migrateSetPiecePlan,
  routinesForLineup,
  validateSetPieceRoutinesStrict,
  type SetPieceRoutines,
} from '../src/game/set-piece-routines.ts'
import { applySatisfactionDialogueAction, ensureSatisfaction, satisfactionDialogueOptionsFor } from '../src/game/satisfaction-game.ts'
import {
  CLASSIC_CUP_MIN_SEASON,
  CLASSIC_FINISH,
  CLASSIC_FINISH_REWARDS,
  CLASSIC_REWARD_TIERS,
  CLASSIC_ROUNDS,
  applyClassicCupAction,
  classicEntryOf,
  projectClassicCup,
} from '../src/game/events/classic-cup.ts'
import { LOCAL_CLASSIC_COACH, ensureOfflineClassicCup, playDueOfflineClassicRound } from '../src/game/events/classic-cup-offline.ts'
import { NATIONAL_TEMPLATES } from '../src/game/events/national-templates.ts'
import { MAX_TRAINING_BOOK_PRESETS, TRAINING_BOOK_PRESET_NAME_LIMIT, removeTrainingBookPreset, storeTrainingBookPreset, trainingBookPresets } from '../src/game/training-book-presets.ts'
import { applyBatchTrainingBookPreset, applyBatchTrainingBooks, eligibleBatchPlayers } from '../src/game/batch-training.ts'
import {
  MAX_SCOUT_REPORTS,
  SCOUT_EXPEDITION_LEVELS,
  SCOUT_LEVELS,
  deleteScoutExpedition,
  deleteScoutReport,
  effectiveScoutFee,
  scoutExpeditionQuota,
  startScoutExpedition,
  startScouting,
  validateScoutExpeditionLaunch,
  visibleScoutExpeditions,
  visibleScoutReports,
  type ScoutExpedition,
  type ScoutPlayerResolver,
  type ScoutReport,
  type ScoutSource,
  type ScoutTarget,
  type VisibleScoutExpedition,
  type VisibleScoutReport,
} from '../src/game/scouting.ts'
import { isLocalFreeAgentAvailable } from '../src/game/free-market.ts'
import { leaguePositionSubjects, positionReferences, preferredRatingsWithReferences, scoutReportRatingBasis, type PositionReferences } from '../src/game/scout-rating.ts'
import { achievementCeilingBonus, clubCeilingBonus, cupCeilingBonus } from '../src/game/cup-rewards.ts'
import { hiddenPotentialSummary } from '../src/game/hidden-ceilings.ts'
import { MAIN_ATTR_HARD_MAX } from '../src/game/scale.ts'
import {
  PEAK_ENDLESS_CA_CAP,
  PEAK_ENDLESS_CHAPTER_SIZE,
  PEAK_FIXED_STAGE_COUNT,
  PEAK_STAGE_COUNT,
  buildPeakTeam,
  canPreviewPeakStage,
  isEndlessPeakStage,
  isPeakStageNumber,
  peakChapterFirstStage,
  peakChapterOf,
  peakEndlessChapter,
  peakPreviewThroughStage,
  peakStageDef,
} from '../src/game/peak.ts'
import { PEAK_DAILY_LIMIT, peakDailyStatus } from '../src/game/peak-attempts.ts'
import { LEGEND_DAILY_LIMIT, legendDailyStatus } from '../src/game/legend-attempts.ts'
import { peakStageReward } from '../src/game/data/peak-rewards.ts'
import { LEGEND_KIT_REWARDS } from '../src/game/data/kit-rewards.ts'
import {
  CLUB_NAME_STYLES,
  CLUB_TITLES,
  KIT_DECALS,
  KIT_DECAL_PLACEMENTS,
  KIT_PATTERNS,
  KIT_TEMPLATES,
  ensureClubCosmetics,
  equipClubCosmetics,
  kitRewardDetails,
  publicClubCosmetics,
} from '../src/game/club-cosmetics.ts'
import { customDisplayPosition, setPlayerDisplayPosition } from '../src/game/display-positions.ts'
import { setShirtNumbers } from '../src/game/shirt-numbers.ts'
import { adaptationSkillForSurface, matchEnvironmentSummary, peakStageEnvironment, temperatureBandOf, type MatchEnvironment } from '../src/game/match/environment.ts'
import { leagueRoundEnvironment, OFFICIAL_ENVIRONMENT_MIN_SEASON } from '../src/game/match/official-environment.ts'
import {
  DRAFT_RANK_REWARDS,
  DRAFT_REWARD_BOOKS,
  EVENT_DAILY_LIMIT,
  applySeasonEventAction,
  draftEventUnlockAt,
  draftThemeForSeason,
  eventDailyQuota,
  featuredEventForSeason,
  isDraftEventUnlocked,
  isSeasonEventModeEnabled,
  isSeasonEventsOpen,
} from '../src/game/events/season-events.ts'
import { DRAFT_POOL_THEMES, computeDraftStandings } from '../src/game/events/draft-cup.ts'
import { peakSkillForStage } from '../src/game/data/peak-skills.ts'
import { playerAppearanceId } from '../src/game/appearance.ts'
import { MAX_ATTR_BREAKTHROUGHS_PER_ATTR, MAX_TOTAL_CEILING_BONUS, applyPeakBreakthrough, playerAttrBreakthroughCount, useAttrBreakthroughBook } from '../src/game/peak-milestones.ts'
import { PEAK_REWARD_STAGE, claimPeakReward, peakRewardReady, scaledPeakRewardAttrs } from '../src/game/peak-reward.ts'
import { LEGEND_TEAMS } from '../src/game/data/legend-teams.ts'
import { legendSkillForTeam } from '../src/game/data/legend-skills.ts'
import { legendTeamById } from '../src/game/legend.ts'
import { pveContentReady } from '../src/game/pve-content.ts'
import { ensurePve, legendRecordOf } from '../src/game/pve.ts'
import { isYouthTrainee, publicYouthOrigin, youthView } from '../src/game/youth.ts'
import { YOUTH_GUIDANCE_OFFERS } from '../src/game/youth-guidance.ts'
import { applyYouthAction } from '../src/game/youth-actions.ts'
import {
  YOUTH_REGION_MIN_SEASON,
  YOUTH_REGION_SWITCH_COST,
  YOUTH_SCOUT_REGIONS,
  YOUTH_SCOUT_REGION_ORDER,
  isYouthRegionUnlocked,
  isYouthScoutRegionId,
  setYouthScoutRegion,
  youthRegionSwitchCost,
} from '../src/game/youth-regions.ts'
import { resolveChiefScoutIntel, type ChiefScoutIntel } from '../src/game/chief-scout-intel.ts'
import {
  CLUB_STAFF_MIN_SEASON,
  STAFF_ROLE_META,
  STAFF_ROLE_ORDER,
  dismissClubStaff,
  ensureStaffMarket,
  hireClubStaff,
  isClubStaffUnlocked,
  isStaffRoleId,
  renewClubStaff,
  staffAwayComposureBonus,
  staffBuyPriceMultiplier,
  staffChiefScoutStars,
  staffInjuryDurationMultiplier,
  staffInjuryRiskMultiplier,
  staffScoutPrecisionMultiplier,
  staffScoutingTimeMultiplier,
  staffSellPriceMultiplier,
} from '../src/game/club-staff.ts'
import {
  SPONSOR_BOUNTY_MIN_SEASON,
  SPONSOR_BOUNTY_TRIGGER_ROUNDS,
  acceptSponsorBounty,
  declineSponsorBounty,
  ensureSponsorBountyOffers,
  isSponsorBountyUnlocked,
} from '../src/game/sponsor-bounty.ts'
import {
  RIVALRY_MIN_SEASON,
  derbyHomeTicketBonusRate,
  derbyWinFanBonusRate,
  isRivalryUnlocked,
  resolveDerbyInfo,
  rivalryHeatLabel,
  rivalryReasonLabel,
} from '../src/game/rivalry.ts'
import { isTycoonActive } from '../src/game/ai-tycoon.ts'
import {
  MATCH_PREDICTION_MIN_SEASON,
  PREDICTION_SLOT_META,
  PREDICTION_STAKES,
  ensureOfflinePredictionSlates,
  ensurePlayerPredictions,
  isMatchPredictionUnlocked,
  validateAndSubmitPredictionTicket,
  type PlayerPredictionPick,
} from '../src/game/events/match-prediction.ts'
import {
  BRAWL_GRADE_REWARDS,
  BRAWL_MODIFIERS,
  BRAWL_REWARD_BOOKS,
  isMutationBrawlUnlocked,
  MUTATION_BRAWL_MIN_SEASON,
  MUTATION_BRAWL_PERIODS,
  MUTATION_BRAWL_ROUNDS,
  publicMutationBrawlView,
} from '../src/game/events/mutation-brawl.ts'
import {
  ageValueMultiplier,
  ageValueStage,
  ageValueStageLabel,
  isAgeValuationActive,
  valuationSeasonOf,
} from '../src/game/pricing.ts'
import type { TrainingRequest } from '../src/game/training.ts'
import { isOverseasCampAction, trainingDate, trainingOptions, type TrainingActivityId } from '../src/game/training-calendar.ts'
import type { SkillBookId, SkillId } from '../src/game/types.ts'
import { ROUTE_EFFECT_DESC, ROUTE_LABELS, ROUTE_SKILL } from '../src/game/data/events.ts'
import { SKILLS, canLearnSkill, skillCategory } from '../src/game/data/skills.ts'
import {
  analyticsBonusExpeditions,
  analyticsScoutFeeScale,
  availableFacilityIds,
  economyOf,
  fanCapForSeason,
  payWageArrears,
  upgradeFacility,
  FACILITIES,
  facilityLevel,
  facilityRoundIncome,
  facilityStageChance,
  facilityStageInLevel,
  facilityUpgradeCost,
  homeAtmosphereBonus,
  isFacilityAvailable,
  weatherFacilityHomeMastery,
  weatherFacilitySurfaceMitigation,
  weatherFacilityWeatherMitigation,
  weatherFacilityWindMitigation,
  type FacilityId,
} from '../src/game/economy.ts'
import { ownPlayerAnalyticsReport } from '../src/game/analytics-lab.ts'
import { aiTransferOffers, previewClubSigning, bestMarketValue, buyFreeAgent, listPlayer, cancelListing, releasePlayer, renewContract, signClubPlayer, transferWindowOpen } from '../src/game/market.ts'
import { isHighOffer, isPlayerNotForSale, setPlayerNotForSale } from '../src/game/transfers.ts'
import { negotiationDemands, negotiationTerms, SEASON_GOAL_LABELS, SQUAD_ROLE_LABELS, type SeasonGoal, type SquadRole } from '../src/game/negotiation.ts'
import { ALL_ATTRIBUTES, POSITIONS } from '../src/game/types.ts'
import { caOf } from '../src/game/ca.ts'
import { displayCA, displayAttr, displayGain, initialDisplayCA } from '../src/game/rating.ts'
import { mainAttrsFor } from '../src/game/scale.ts'
import { FORMATIONS, FORMATION_LIST, isLegacyFormation } from '../src/game/data/formations.ts'
import { ROLES, ROLES_BY_POSITION, defaultRoleForPitchPosition, isRoleValidForPitchPosition } from '../src/game/data/roles.ts'
import { bookKey, bookLearnChance, bookName, bookRequirementText, eventForSession, trainingSkillChance } from '../src/game/legend-learning.ts'
import { branchProbability, eventChance, trainingActionsTotal, trainingMaxBooks, eventGrowthScale, trainingQualityChances, TRAINING_ACTION_INFO, TRAINING_POINT_TIERS } from '../src/game/training.ts'
import { computeLineupFamiliarity, lineupSlots, setSlotPitchPosition, setSlotPosition, validateLineup } from '../src/game/squad.ts'
import { lineupMatchup } from '../src/game/lineup-matchup.ts'
import { ageProfileOf, lineupAgeAnalysis } from '../src/game/age-profile.ts'
import {
  STYLE_LIST_REV3,
  STYLE_META,
  cloneInstructions,
  inferStyleForInstructions,
  instructionsFromLegacyTactics,
  isStyleId,
  legacyTacticsFromInstructions,
  styleByRevision,
  tryValidateInstructions,
  type StyleId,
  type TacticalInstructionsV2,
} from '../src/game/pes/tactics.ts'
import { MATCH_PLAN_LIST, isMatchPlanId, matchPlanPhaseName, type MatchPlanId } from '../src/game/pes/match-plan.ts'
import {
  BACKUP_TACTIC_TEMPLATES,
  validateBackupTactics,
  validateMatchPlanRules,
  type BackupTactic,
  type MatchPlanRule,
} from '../src/game/pes/tactical-plan.ts'
import { emptyAutoSubs, validateAutoSubPlan } from '../src/game/match/management.ts'
import { positionMultiplier } from '../src/game/ca.ts'
import { displayClock } from '../src/game/match/time.ts'
import { leagueDisplayClock, leagueMatchClock } from '../src/game/realtime.ts'
import {
  SHOUT_LIST,
  SHOUT_LIVE_CUTOFF_MINUTE,
  SHOUT_MOOD_META,
  activeShoutStateOf,
  isShoutKind,
  livePlayerRating,
  liveShoutStatusOf,
  matchMinuteOf,
  shoutStatusOf,
} from '../src/game/match/shouts.ts'
import { healMinorInjury, injuryUntil, useProMedicalTeam } from '../src/game/injury.ts'
import { currentEnergy } from '../src/game/energy.ts'
import { buildAssistantDiagnosis, buildMatchPlayerSummaries, buildReview, extractMatchHighlights } from '../src/game/review.ts'
import { cardDisplayName, cardRecyclePoints, cardsOf, playerCards, renameCard, setCardRecycleLock, untrainedPlayer } from '../src/game/cards.ts'
import { skillEffectText, traitEffectText } from '../src/game/data/skill-effects.ts'
import { hasBookAtOrAbove } from '../src/game/legend-books.ts'
import { SHOP_BOOK_PRICE, SHOP_BREAKTHROUGH_BOOK_LIST, SHOP_TICKET_OFFERS, attrBreakthroughBookCount, buyShopBook, buyShopItem, peakStageShopPoints, seasonItemPurchaseCount, shopCatalog, shopPointsOf, shopSeasonIndex, type ShopTicketId } from '../src/game/shop.ts'
import { claimAchievement, claimAllAchievements, publicAchievementSummary } from '../src/game/achievements.ts'
import { traitNameOf } from '../src/game/data/star-traits.ts'
import { peakCoachBonus, peakCoachBonusPoints, peakCoachBonusTheme } from '../src/game/data/peak-coach.ts'
import {
  applyLineupPreset,
  applyTrainingBookPreset,
  autoLineup,
  autoTrainingConfig,
  autoTrainingRunnable,
  autoTrainingStep,
  defaultAutoPriority,
  deleteLineupPreset,
  renameLineupPreset,
  saveLineupPreset,
  setAutoTrainingConfig,
  setTrainingBookLoadout,
  maxTrainingBooks,
  trainingBookLoadout,
  changeMatchAutoSubs,
  changeMatchTactics,
  confirmTraining,
  discardTraining,
  equipPlayerCard,
  finishMatch,
  issueMatchShout,
  keepTraining,
  makeSubstitution,
  previewTraining,
  removePlayerCard,
  restoreActiveEngine,
  setAutoSubs,
  setLineup,
  simulateSeasonRound,
  startLeague,
  startLegendChallenge,
  startNextSeasonAction,
  startPeakChallenge,
  startSingleChallenge,
  startTraining,
  startTrainingWithSupport,
  syncActiveEngine,
  trainingAction,
  trainingEventChoice,
  useCoachPause,
} from '../src/game/actions.ts'
import { dueRound, lineupLockState, matchdayCountdown, playerFixture, seasonRoundLabel, teamName } from '../src/game/season.ts'
import { displayEventHint, trainingLogText } from '../src/ui/format.ts'
import { recycleAgentCards, runAgentBatchTraining } from './agent-batch-training.ts'

export type AgentOutcome = { ok: boolean; error?: string; result?: unknown }

/** 服务器提供的共享世界信息：联机时有教练执教的球队不能直接买人（和转会页一致）。 */
export type AgentOptions = {
  isManaged?: (clubId: string) => boolean
  transferGame?: () => GameState
  /** 联机时用全服共享名册/自由市场解析球探目标；只读，不改账号存档。 */
  scoutGame?: () => GameState
  /** 联机时按 playerId 从全服共享池（全赛区球队/自由市场/竞拍/玩家阵容）解析原球员，用于补齐旧报告隐藏属性上限。 */
  resolveScoutPlayer?: ScoutPlayerResolver
  /** 联机时领先竞拍占用的资金，用于校验董事会滑块下限与档位下调。 */
  committedAuctions?: () => number
  /** 联机时由服务端权威计算的球探总监小妖潜能情报投影。 */
  chiefScoutIntel?: () => ChiefScoutIntel | undefined
  clubId?: () => string | undefined
  accountId?: string
  teamsById?: () => Record<string, AITeam> | undefined
  ratingsById?: () => Record<string, number> | undefined
  /** 按需从 SQLite 补全已拆离存储的战报复盘明细（解说/关键事件/技能统计）。 */
  resolveMatchRecord?: (record: GameState['matchHistory'][number]) => GameState['matchHistory'][number]
  resolveLiveMatchState?: (active: ActiveMatchSave, base: MatchState, now: number) => MatchState | undefined
}

const asRecord = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}

const text = (value: unknown): string => typeof value === 'string' ? value : ''

function primaryPosition(player: GameState['roster'][number]): Position {
  return POSITIONS.filter((pos) => player.positions[pos] > 0).sort((a, b) => player.positions[b] - player.positions[a])[0] ?? 'CM'
}

/** Only expose the same main attributes as the manual interface. */
function visibleAttrs(player: GameState['roster'][number]) {
  const gk = player.positions.GK > 0
  const attrs: Partial<Record<AttrKey, number>> = {}
  for (const key of mainAttrsFor(gk)) attrs[key] = displayAttr(key, player.attrs[key], gk)
  return { attrs }
}

function cardView(card: PlayerCard, game: GameState) {
  const gk = card.positions.GK > 0
  const attrs: Partial<Record<AttrKey, number>> = {}
  for (const key of mainAttrsFor(gk)) attrs[key] = displayAttr(key, card.attrs[key], gk)
  const owner = game.roster.find((player) => player.id === card.playerId)
  return {
    id: card.id,
    playerId: card.playerId,
    playerName: card.playerName,
    name: cardDisplayName(card),
    customName: card.customName?.trim() || null,
    serial: card.serial,
    routeId: card.routeId,
    routeName: card.routeId ? ROUTE_LABELS[card.routeId] : null,
    routeEffect: card.routeId ? ROUTE_EFFECT_DESC[card.routeId] : null,
    ca: displayCA(caOf(card.attrs, gk)),
    attrs,
    positions: card.positions,
    detailedPositions: readDetailedPositions(card),
    personality: card.personality,
    skills: card.skills,
    skillTiers: card.skillTiers ?? {},
    equipped: owner?.equippedCardId === card.id,
    ownerInSquad: !!owner,
    recycleLocked: card.recycleLocked === true,
    recyclePoints: cardRecyclePoints(card),
  }
}

type LeagueReferenceBundle = { current?: PositionReferences; base?: PositionReferences }

function scoutingReferencesFor(
  game: GameState,
  reports: readonly VisibleScoutReport[],
  expeditions: readonly VisibleScoutExpedition[],
): LeagueReferenceBundle {
  const needCurrent = reports.some((report) => report.source === 'club' && 'estimatedAttrs' in report && !!report.estimatedAttrs)
  const needBase = reports.some((report) => report.source !== 'club' && 'estimatedAttrs' in report && !!report.estimatedAttrs) ||
    expeditions.some((exp) => 'candidates' in exp && exp.candidates.length > 0)
  if (!needCurrent && !needBase) return {}
  const pool = leaguePositionSubjects(game)
  return {
    ...(needCurrent ? { current: positionReferences(pool, 'current') } : {}),
    ...(needBase ? { base: positionReferences(pool, 'base') } : {}),
  }
}

/** 球探报告只返回服务器已允许公开的字段；完成后附相对当前联赛的明细位置星级。 */
function scoutReportView(report: VisibleScoutReport, game: GameState, now = Date.now(), refsBundle?: LeagueReferenceBundle) {
  const full = 'estimatedAttrs' in report && report.estimatedAttrs && 'positions' in report && report.positions ? report as ScoutReport : undefined
  const basis = scoutReportRatingBasis(report.source)
  const refs = full
    ? (basis === 'base'
        ? (refsBundle?.base ?? positionReferences(leaguePositionSubjects(game, 'base')))
        : (refsBundle?.current ?? positionReferences(leaguePositionSubjects(game, 'current'))))
    : undefined
  const positionRatings = full ? preferredRatingsWithReferences({
    attrs: full.estimatedAttrs,
    positions: full.positions,
    ...(full.detailedPositions ? { detailedPositions: full.detailedPositions } : {}),
    ...(full.primaryDetailedPosition ? { primaryDetailedPosition: full.primaryDetailedPosition } : {}),
  }, refs!).map(rating => ({
    position: rating.position,
    role: rating.role,
    roleLabel: ROLES[rating.role].label,
    score: Math.round(rating.score * 100) / 100,
    reference: Math.round(rating.reference * 100) / 100,
    percentile: Math.round(rating.percentile * 10) / 10,
    sampleSize: rating.sampleSize,
    stars: rating.stars,
  })) : null
  return { ...report, ready: !!full && report.readyAt <= now, ...(positionRatings ? { positionRatings } : {}) }
}

function scoutExpeditionView(
  exp: VisibleScoutExpedition,
  game: GameState,
  now = Date.now(),
  refsBundle?: LeagueReferenceBundle,
) {
  const full = 'candidates' in exp && Array.isArray(exp.candidates) ? exp as ScoutExpedition : undefined
  const refs = full ? (refsBundle?.base ?? positionReferences(leaguePositionSubjects(game, 'base'))) : undefined
  return {
    ...exp,
    ready: !!full && exp.readyAt <= now,
    expired: now >= exp.expiresAt,
    ...(full
      ? {
          candidates: full.candidates.map((c) => ({
            ...c,
            positionRatings: preferredRatingsWithReferences(
              {
                attrs: c.estimatedAttrs,
                positions: c.positions,
                ...(c.detailedPositions ? { detailedPositions: c.detailedPositions } : {}),
                ...(c.primaryDetailedPosition ? { primaryDetailedPosition: c.primaryDetailedPosition } : {}),
              },
              refs!,
            ).map((rating) => ({
              position: rating.position,
              role: rating.role,
              roleLabel: ROLES[rating.role].label,
              score: Math.round(rating.score * 100) / 100,
              reference: Math.round(rating.reference * 100) / 100,
              percentile: Math.round(rating.percentile * 10) / 10,
              sampleSize: rating.sampleSize,
              stars: rating.stars,
            })),
          })),
        }
      : {}),
  }
}

function scoutTarget(game: GameState, options: AgentOptions, body: Record<string, unknown>): { player?: GameState['roster'][number]; target?: ScoutTarget; error?: string } {
  const source = text(body.source) as ScoutSource
  if (!['club', 'transfer', 'market'].includes(source)) return { error: 'source 只能是 club、transfer 或 market' }
  const clubId = text(body.clubId || body.teamId).trim() || undefined
  const view = options.scoutGame?.() ?? game
  if (source === 'market') {
    const player = view.freeStars.find(item => item.id === text(body.playerId))
    return player ? { player, target: { source } } : { error: '球员不在自由市场' }
  }
  if (!clubId) return { error: '球队目标需要 clubId' }
  const team = view.aiTeams.find(item => item.id === clubId)
  if (!team) return { error: '找不到这支球队' }
  if (source === 'transfer' && options.isManaged?.(clubId)) return { error: '其他教练执教的球队请通过球队详情查看' }
  const found = team.players.find(item => item.id === text(body.playerId))
  if (!found) return { error: '球员不在该球队' }
  return { player: source === 'transfer' ? untrainedPlayer(found) : found, target: { source, clubId } }
}

function visibleGains(gains: Partial<Record<AttrKey, number>>, gk: boolean) {
  const result: Partial<Record<AttrKey, number>> = {}
  for (const key of mainAttrsFor(gk)) if (gains[key] != null) result[key] = displayGain(key, gains[key]!, gk)
  return result
}

function environmentView(env: MatchEnvironment | undefined | null) {
  if (!env) return null
  const temperature = typeof env.temperature === 'number' && Number.isFinite(env.temperature) ? Math.round(env.temperature) : null
  return {
    id: env.id,
    label: env.label,
    subtitle: env.subtitle,
    surface: env.surface,
    weather: env.weather,
    windDir: env.windDir,
    windSpeed: env.windSpeed,
    ...(temperature !== null ? { temperature, temperatureBand: temperatureBandOf(temperature) } : {}),
    summary: matchEnvironmentSummary(env),
    adaptationSkill: adaptationSkillForSurface(env.surface) ?? null,
  }
}

function styleImprintView(player: Pick<GameState['roster'][number], 'styleImprint'>) {
  const imprint = readStyleImprint(player.styleImprint)
  if (!imprint) return null
  const route = styleImprintRoute(imprint.id)
  const tier = styleImprintTier(imprint.xp)
  return {
    id: imprint.id,
    name: route.name,
    tier,
    xp: imprint.xp,
    goldXp: STYLE_IMPRINT_GOLD_XP,
    maxXp: STYLE_IMPRINT_MAX_XP,
    xpPerAction: route.xpPerAction,
    positions: [...route.positions],
    actionHint: STYLE_IMPRINT_ACTION_HINTS[imprint.id],
    effectHint: STYLE_IMPRINT_EFFECT_HINTS[imprint.id],
  }
}

function eligibleStyleImprintIds(player: GameState['roster'][number]): StyleImprintId[] {
  if (isYouthTrainee(player)) return []
  const ids: StyleImprintId[] = []
  for (const group of STYLE_IMPRINT_GROUPS) {
    for (const [id] of group.routes) {
      if (canChooseStyleImprint(player, id)) ids.push(id)
    }
  }
  return ids
}

function satisfactionCompactView(game: GameState, playerId: string) {
  const sat = game.satisfaction?.[playerId]
  if (!sat) return null
  return {
    score: Math.round(sat.score * 10) / 10,
    band: sat.band,
    role: sat.role,
    roleWarning: sat.roleWarning,
    membershipId: sat.membershipId,
    openConcerns: sat.concerns
      .filter((concern) => concern.status !== 'resolved')
      .map((concern) => ({
        id: concern.id,
        kind: concern.kind,
        status: concern.status,
        respondByMatchSequence: concern.respondByMatchSequence,
        nextDiscussibleMatchSequence: concern.nextDiscussibleMatchSequence,
        escalationApplied: concern.escalationApplied,
      })),
    hasTransferRequest: sat.transferRequest?.status === 'active',
    factors: sat.factors,
  }
}

function satisfactionFullView(game: GameState, playerId: string) {
  const state = game.satisfaction?.[playerId]
  if (!state) return null
  const optionsByConcern = Object.fromEntries(
    state.concerns
      .filter((concern) => concern.status !== 'resolved')
      .map((concern) => [concern.id, satisfactionDialogueOptionsFor(game, playerId, concern.id)]),
  )
  return { state, optionsByConcern }
}

export function playerView(player: GameState['roster'][number], game: GameState, now: number, includeHiddenPotential = false) {
  const isGk = player.positions.GK > 0
  const activeRoute = player.routeId ?? null
  const intangible = includeHiddenPotential ? hiddenPotentialSummary(player) : null
  const satSummary = includeHiddenPotential ? satisfactionCompactView(game, player.id) : null
  return {
    id: player.id,
    name: player.name,
    enName: player.enName,
    country: player.country,
    era: player.era,
    age: player.age ?? 24,
    ageProfile: ageProfileOf(player.age ?? 24, isGk),
    number: player.number,
    foot: player.foot,
    height: player.height,
    appearanceId: playerAppearanceId(player),
    primaryPosition: primaryPosition(player),
    displayPosition: customDisplayPosition(game, player) ?? null,
    ca: displayCA(caOf(player.attrs, isGk)),
    initialCA: initialDisplayCA(player),
    youthOrigin: publicYouthOrigin(player.youthOrigin) ?? null,
    positions: player.positions,
    detailedPositions: readDetailedPositions(player),
    ...visibleAttrs(player),
    ...(intangible ? {
      hiddenPotential: intangible,
      attrBreakthroughLimit: MAX_ATTR_BREAKTHROUGHS_PER_ATTR,
      attrBreakthroughCounts: Object.fromEntries(mainAttrsFor(isGk).map((key) => [key, playerAttrBreakthroughCount(player, key)])),
    } : {}),
    personality: player.personality,
    traitId: player.traitId,
    traitName: traitNameOf(player.traitId),
    traitEffect: traitEffectText(player.traitId),
    routeId: activeRoute,
    routeName: activeRoute ? ROUTE_LABELS[activeRoute] : null,
    routeEffect: activeRoute ? ROUTE_EFFECT_DESC[activeRoute] : null,
    styleImprint: styleImprintView(player),
    ...(includeHiddenPotential ? { eligibleStyleImprints: eligibleStyleImprintIds(player) } : {}),
    ...(satSummary ? { satisfaction: satSummary } : {}),
    style: player.style,
    skills: player.skills,
    skillTiers: player.skillTiers ?? {},
    condition: player.condition,
    energy: Math.round(currentEnergy(player, now) * 10) / 10,
    /** 不满（拒绝了超高价报价）：截止时间前精力恢复降至 50%。 */
    unhappy: player.unhappy ? { until: player.unhappy.until, reason: player.unhappy.reason } : null,
    /** 是否被玩家标记为「非卖品」（AI 不会对其发报价）。 */
    notForSale: isPlayerNotForSale(game, player.id),
    /** 合同到期是否自动续约（缺省默认开启 true）。 */
    autoRenew: isPlayerAutoRenew(player),
    transferStatus: playerTransferStatusOf(game, player),
    transferSettings: player.transferSettings ?? null,
    acquiredMeta: player.acquiredMeta ?? null,
    loan: player.loan ?? null,
    injuryUntil: injuryUntil(game, player, now),
    equippedCardId: player.equippedCardId ?? null,
    cardIds: playerCards(game, player.id).map((card) => card.id),
    /** 动态估值（以原始 CA 为底价并结合本段效力正式赛表现；S7+ 含年龄动态加权）；AI 报价与挂牌建议价/上限均用这个数。 */
    marketValue: bestMarketValue(game, player),
    ageValuation: (() => {
      const seasonIdx = valuationSeasonOf(game)
      const stage = ageValueStage(player.age, isGk)
      return {
        active: isAgeValuationActive(seasonIdx),
        stage,
        stageLabel: ageValueStageLabel(stage),
        multiplier: ageValueMultiplier(player.age, isGk, seasonIdx),
      }
    })(),
    /** S7 新秀球探公开短评标记（仅 19 岁及以下可显示「值得跟踪」，绝不泄露未觉醒隐藏上限）。 */
    talentWatch: player.talentWatch === true && (player.age ?? 19) <= 19,
    /** S7 已觉醒记录（仅公开已生效的主属性上限增量与隐藏上限是否提升，不泄露未觉醒目标或精确隐藏数值）。 */
    ...(Array.isArray(player.talentGrants) && player.talentGrants.length > 0 ? {
      talentGrants: player.talentGrants.map((g) => ({
        id: g.id,
        name: g.name,
        seasonIndex: g.seasonIndex,
        at: g.at,
        ...(g.main ? { main: { ...g.main } } : {}),
        hiddenImproved: Boolean(g.hiddenImproved || (g.hidden && Object.keys(g.hidden).length > 0)),
      })),
    } : {}),
    contract: player.contract ? { wage: player.contract.wage, expiresSeason: player.contract.expiresSeason, renewals: player.contract.renewals ?? 0, autoRenew: isPlayerAutoRenew(player) } : null,
    retiringSeason: player.retiringSeason ?? null,
    retiringThisSeason: isRetiringThisSeason(game, player),
    renewal: player.contract?.clubId === 'player' ? previewContractRenewal(game, player) : null,
  }
}

/** 自动培养设置，和培养页“自动策略”弹窗一致。 */
function autoTrainingView(game: GameState, playerId: string) {
  const { mode, priority, targets } = autoTrainingConfig(game, playerId)
  return { mode, priority, targets }
}

/** 设施用“阶段”存储（每级 5 个，共 25 个），对外同时给出阶段、等级与成长概率。 */
function economyView(game: GameState, now = Date.now()) {
  const economy = economyOf(game)
  const seasonIndex = game.season.index
  const { analytics, weather, positionComplex: _rawComplex, ...baseEconomy } = economy
  const complexUnlocked = isPositionComplexUnlocked(seasonIndex)
  const complexState = positionComplexOf(economy)
  const allJobs = positionComplexActiveJobs(complexState)
  const activeJobs = allJobs.filter((j) => j.finishAt > now)
  const activeJob = activeJobs[0] ?? null
  const builders = positionComplexBuilders(complexState)
  const nextBuilderCost = nextPositionBuilderCost(complexState)
  const tier = game.season?.tier ?? 'division2'
  const seasonAllowance = TIER_SEASON_TRANSFER_ALLOWANCE[tier] ?? TIER_SEASON_TRANSFER_ALLOWANCE.division2
  const seasonNetSpend = seasonTransferSpendOf(game)
  return {
    ...baseEconomy,
    ...(isFacilityAvailable('analytics', seasonIndex) ? { analytics } : {}),
    ...(isFacilityAvailable('weather', seasonIndex) ? { weather } : {}),
    fanCap: fanCapForSeason(seasonIndex),
    transferTax: {
      tier,
      seasonNetSpend,
      seasonAllowance,
      remainingAllowance: Math.max(0, seasonAllowance - seasonNetSpend),
      surtaxRate: SEASONAL_TRANSFER_SURTAX_RATE,
      stampBrackets: BUYER_TRANSFER_STAMP_BRACKETS.map((b) => ({ upTo: Number.isFinite(b.upTo) ? b.upTo : null, rate: b.rate })),
      freeSigningBrackets: FREE_SIGNING_FEE_CA_BRACKETS.map((b) => ({ maxCa: Number.isFinite(b.maxCa) ? b.maxCa : null, rate: b.rate })),
    },
    positionComplex: {
      unlocked: complexUnlocked,
      unlockSeason: POSITION_COMPLEX_UNLOCK_SEASON,
      maxLevel: POSITION_FACILITY_MAX_LEVEL,
      builders,
      maxBuilders: POSITION_COMPLEX_MAX_BUILDERS,
      nextBuilderCost,
      activeJob,
      activeJobs,
      wings: availablePositionWings(seasonIndex).map((wingId) => {
        const def = POSITION_FACILITIES[wingId]
        const rawLv = positionWingLevel(complexState, wingId)
        const finishedJob = allJobs.find((j) => j.wing === wingId && j.finishAt <= now)
        const level = finishedJob ? Math.max(rawLv, finishedJob.targetLevel) : rawLv
        const nextLevel = level < POSITION_FACILITY_MAX_LEVEL ? level + 1 : null
        return {
          id: wingId,
          name: def.name,
          position: def.position,
          desc: def.shortDesc,
          level,
          maxLevel: POSITION_FACILITY_MAX_LEVEL,
          nextCost: nextLevel ? positionWingUpgradeCost(nextLevel) : null,
          nextHours: nextLevel ? positionWingUpgradeHours(nextLevel) : null,
          milestones: def.milestones.map((m) => ({ level: m.level, title: m.title, desc: m.desc, unlocked: level >= m.level })),
        }
      }),
    },
    facilities: availableFacilityIds(seasonIndex).map((facility) => {
      const stage = economy[facility]
      return {
        id: facility, ...FACILITIES[facility], stage,
        level: facilityLevel(stage),
        stageInLevel: facilityStageInLevel(stage),
        growthChance: facilityStageChance(stage),
        roundIncome: facilityRoundIncome(economy, facility),
        ...(facility === 'stadium' ? { homeOnly: true, homeAtmosphereRating: Number(homeAtmosphereBonus(stage).toFixed(2)) } : {}),
        ...(facility === 'analytics' ? {
          scoutFeeScale: analyticsScoutFeeScale(stage),
          bonusExpeditions: analyticsBonusExpeditions(stage),
        } : {}),
        ...(facility === 'weather' ? {
          surfaceMitigation: Number(weatherFacilitySurfaceMitigation(stage).toFixed(3)),
          weatherMitigation: Number(weatherFacilityWeatherMitigation(stage).toFixed(3)),
          windMitigation: Number(weatherFacilityWindMitigation(stage).toFixed(3)),
          homeMasteryBonus: Number(weatherFacilityHomeMastery(stage).toFixed(3)),
          homeWindBuffer: stage >= 25 ? 0.35 : stage >= 21 ? 0.30 : stage >= 16 ? 0.20 : 0,
        } : {}),
        upgradeCost: facilityUpgradeCost(facility, stage),
      }
    }),
  }
}

function playerDetailView(player: GameState['roster'][number], game: GameState, now: number, intel?: ChiefScoutIntel) {
  return {
    ...playerView(player, game, now, true),
    chiefScoutBriefing: intel?.briefings[player.id] ?? null,
    autoTraining: autoTrainingView(game, player.id),
    analyticsCeilings: ownPlayerAnalyticsReport(game, player),
    satisfactionDetail: satisfactionFullView(game, player.id),
    // 手动详情页只展示历史标题/正文，不展开历史收益。
    history: (player.history ?? []).map((entry) => ({ action: entry.action, week: entry.week, kind: entry.kind, title: entry.title, text: trainingLogText(entry, player.positions.GK > 0) })),
  }
}

function fixtureView(game: GameState, fixture: ReturnType<typeof playerFixture>) {
  if (!fixture) return null
  const env = leagueRoundEnvironment(game.season, fixture.round)
  const opponentId = fixture.homeId === 'player' ? fixture.awayId : fixture.awayId === 'player' ? fixture.homeId : null
  const derby = opponentId ? resolveDerbyInfo(game, opponentId) : null
  return {
    round: fixture.round,
    homeId: fixture.homeId,
    awayId: fixture.awayId,
    homeName: teamName(game, fixture.homeId),
    awayName: teamName(game, fixture.awayId),
    played: fixture.played,
    score: fixture.score ?? null,
    ...(env ? { environment: environmentView(env) } : {}),
    ...(derby ? { derby } : {}),
  }
}

function matchPlayerView(player: MatchPlayerState, clock: number, durationSeconds: number) {
  const activeMood = activeShoutStateOf(player, clock)
  const minute = matchMinuteOf(clock, durationSeconds)
  return {
    id: player.id,
    sourceId: player.sourceId,
    name: player.name,
    number: player.number,
    position: player.position,
    role: player.role,
    routeId: player.routeId ?? null,
    stamina: player.maxStamina > 0 ? Math.round((player.stamina / player.maxStamina) * 1000) / 10 : 0,
    injured: !!player.injured,
    onPitch: player.onPitch,
    cameOff: player.cameOff,
    sentOff: player.sentOff,
    yellowCards: player.yellowCards ?? 0,
    rating: player.stats ? livePlayerRating(player, Math.max(1, minute)) : null,
    mood: activeMood
      ? {
          kind: activeMood.kind,
          mood: activeMood.mood,
          label: SHOUT_MOOD_META[activeMood.mood].label,
          shortLabel: SHOUT_MOOD_META[activeMood.mood].shortLabel,
          tone: SHOUT_MOOD_META[activeMood.mood].tone,
          delta: activeMood.delta,
          expiresMinute: matchMinuteOf(activeMood.expiresAt, durationSeconds),
        }
      : null,
  }
}

/** 比赛中的可见信息，和手动比赛页 + 教练面板基本一致。 */
function matchView(game: GameState, now = Date.now(), options: AgentOptions = {}) {
  const active = game.activeMatch
  if (!active) return null
  const preplayed = !!active.preplayed
  const traced = preplayed ? options.resolveLiveMatchState?.(active, active.engineState as MatchState, now) : undefined
  const engine = traced ? null : restoreActiveEngine(game)
  const state = traced ?? engine?.state
  if (!state) return null
  const liveClock = preplayed ? leagueMatchClock(active, now) : state.clock
  const matchClock = active.context.isLeague || preplayed ? leagueDisplayClock(active, now) : displayClock(state.clock, state.durationSeconds)
  const playerSide = active.context.homeAway
  const playerIndex = playerSide === 'home' ? 0 : 1
  const opponentIndex = playerIndex === 0 ? 1 : 0
  const playerTeam = state.teams[playerIndex]
  const opponentTeam = state.teams[opponentIndex]
  const homePoss = state.stats.home.possession + state.stats.away.possession > 0
    ? (state.stats.home.possession / (state.stats.home.possession + state.stats.away.possession)) * 100
    : 50
  const liveShouts = active.liveShouts ?? []
  const shoutStatus = preplayed
    ? liveShoutStatusOf(playerTeam, liveShouts, liveClock, state.durationSeconds, state.finished)
    : shoutStatusOf(playerTeam, state.clock, state.durationSeconds, { finished: state.finished || state.phase === 'shootout' })
  const snapshot = engine?.snapshot() ?? {
    clock: state.clock,
    half: state.half,
    score: { ...state.score },
    ball: { ...state.ball },
    players: state.teams.flatMap((team) => team.players.filter((p) => p.onPitch).map((p) => ({
      id: p.id, name: p.name, number: p.number, side: p.side, x: p.x, y: p.y,
      stamina: p.stamina, position: p.position, onPitch: p.onPitch,
    }))),
  }
  return {
    opponentId: active.context.opponentId,
    opponentName: active.context.opponentName,
    isLeague: active.context.isLeague,
    preplayed,
    liveJobId: active.liveJobId ?? null,
    mode: active.context.mode ?? null,
    stage: active.context.stage ?? null,
    round: active.context.round ?? null,
    homeAway: playerSide,
    playerSide,
    playerName: playerTeam.name,
    opponentTeamName: opponentTeam.name,
    coachPausesLeft: active.coachPausesLeft,
    subsUsed: playerTeam.subsUsed,
    score: { ...state.score },
    clock: matchClock,
    half: state.half,
    phase: state.phase,
    step: state.step,
    finished: state.finished,
    possession: { player: playerSide === 'home' ? homePoss : 100 - homePoss, opponent: playerSide === 'home' ? 100 - homePoss : homePoss },
    stats: {
      player: state.stats[playerSide],
      opponent: state.stats[opponentIndex === 0 ? 'home' : 'away'],
    },
    tactics: { ...playerTeam.tactics },
    formationId: playerTeam.formationId,
    mentality: playerTeam.mentality ?? null,
    matchPlan: playerTeam.matchPlan ?? 'standard',
    activePlanPhase: playerTeam.activePlanPhase ?? null,
    activePlanPhaseLabel: playerTeam.activeRuleName ?? (matchPlanPhaseName(playerTeam.activePlanPhase) || null),
    planConditionFactor: playerTeam.planConditionFactor ?? null,
    autoSubs: playerTeam.autoSubs ?? emptyAutoSubs(),
    autoShout: !!playerTeam.autoShout,
    shouts: {
      ...shoutStatus,
      liveCutoffMinute: preplayed ? SHOUT_LIVE_CUTOFF_MINUTE : null,
      history: playerTeam.shoutHistory ?? [],
      liveShouts,
      availableKinds: SHOUT_LIST.map((item) => ({ id: item.id, label: item.label, shortDesc: item.shortDesc, hint: item.hint })),
    },
    onPitch: playerTeam.players.filter((player) => player.onPitch).map((p) => matchPlayerView(p, state.clock, state.durationSeconds)),
    bench: playerTeam.bench.map((p) => matchPlayerView(p, state.clock, state.durationSeconds)),
    availableBench: playerTeam.bench.filter((p) => !p.cameOff && !p.onPitch && !p.sentOff).map((p) => matchPlayerView(p, state.clock, state.durationSeconds)),
    commentary: (state.commentary ?? []).map((entry) => ({ ...entry, clock: displayClock(entry.clock, state.durationSeconds) })),
    recentLog: state.log.slice(-12).map((entry) => ({
      seq: entry.seq,
      clock: displayClock(entry.clock, state.durationSeconds),
      half: entry.half,
      type: entry.type,
      text: entry.text,
      probabilities: entry.probabilities,
      ratings: entry.ratings,
      skill: entry.skill,
      goal: entry.goal ? { ...entry.goal, clock: displayClock(entry.goal.clock, state.durationSeconds) } : undefined,
      shotChance: entry.shotChance,
      shout: entry.shout,
    })),
    instructions: state.instructions,
    environment: environmentView(state.environment),
    snapshot: { ...snapshot, clock: displayClock(snapshot.clock, state.durationSeconds) },
  }
}

function matchSummary(record: GameState['matchHistory'][number]) {
  return {
    id: record.id,
    isLeague: record.isLeague,
    mode: record.mode ?? null,
    stage: record.stage ?? null,
    round: record.round ?? null,
    homeName: record.homeName,
    awayName: record.awayName,
    score: record.score,
    shootout: record.shootout ?? null,
    result: record.result,
    autoSimulated: !!record.autoSimulated,
    ...(record.environment ? { environment: environmentView(record.environment) } : {}),
    bookDrops: (record.bookDrops ?? []).map((drop) => ({ ...drop, key: bookKey(drop), name: bookName(drop.id) })),
  }
}

/** 巅峰 221 关起的教练场上加成摘要（属性点）。 */
function coachBonusSummary(stage: number) {
  const bonus = peakCoachBonus(stage)
  if (!bonus) return null
  return {
    label: peakCoachBonusTheme(stage).label,
    totalPoints: peakCoachBonusPoints(stage),
    attrs: [
      { attr: bonus.main, points: bonus.mainPoints },
      ...(bonus.subPoints > 0 ? [{ attr: bonus.sub, points: bonus.subPoints }] : []),
    ],
  }
}

function peakStageSummary(stage: number) {
  if (!isPeakStageNumber(stage)) return null
  const def = peakStageDef(stage)
  const reward = peakStageReward(stage)
  const book = peakSkillForStage(stage)
  const env = peakStageEnvironment(stage)
  const adaptationSkill = adaptationSkillForSurface(env.surface) ?? null
  return {
    stage: def.stage,
    targetCa: def.targetCa,
    kind: def.kind,
    club: def.team.club,
    clubEn: def.team.clubEn,
    season: def.team.season,
    tier: def.team.tier,
    formationId: def.team.formationId,
    tactics: def.team.tactics,
    note: def.team.note,
    environment: {
      surface: env.surface,
      weather: env.weather,
      windDir: env.windDir,
      windSpeed: env.windSpeed,
      summary: matchEnvironmentSummary(env),
      adaptationSkill,
    },
    coachBonus: coachBonusSummary(stage),
    reward: reward ? {
      kind: reward.kind, amount: reward.amount, shopPoints: peakStageShopPoints(stage),
      ...(reward.breakthroughCards ? { breakthroughCards: reward.breakthroughCards } : {}),
      ...(reward.kit ? { kit: kitRewardDetails(reward.kit) } : {}),
    } : null,
    peakSkillDrop: book ? { id: book.id, name: book.name, effect: skillEffectText(book.id, 'rainbow') } : null,
  }
}

function cosmeticsView(game: GameState) {
  const state = ensureClubCosmetics({ cosmetics: game.cosmetics ? structuredClone(game.cosmetics) : undefined })
  return {
    equipped: publicClubCosmetics(state),
    unlocked: {
      titles: [...state.unlockedTitles],
      nameStyles: [...state.unlockedNameStyles],
      kitTemplates: [...state.unlockedKitTemplates],
      kitPatterns: [...state.unlockedKitPatterns],
      kitDecals: [...(state.unlockedKitDecals ?? [])],
    },
    catalogs: {
      titles: Object.entries(CLUB_TITLES).map(([id, def]) => ({ id, name: def.name, source: def.source, ...(def.grade ? { grade: def.grade } : {}) })),
      nameStyles: Object.entries(CLUB_NAME_STYLES).map(([id, def]) => ({ id, name: def.name, source: def.source })),
      kitTemplates: Object.entries(KIT_TEMPLATES).map(([id, def]) => ({ id, name: def.name, price: def.price, description: def.description })),
      kitPatterns: Object.entries(KIT_PATTERNS).map(([id, def]) => ({ id, name: def.name })),
      kitDecals: Object.entries(KIT_DECALS).map(([id, def]) => ({ id, name: def.name })),
      decalPlacements: Object.entries(KIT_DECAL_PLACEMENTS).map(([id, def]) => ({ id, name: def.name })),
    },
  }
}

function draftCardView(player: GameState['roster'][number]) {
  const isGk = player.positions.GK > 0
  return {
    id: player.id,
    name: player.name,
    enName: player.enName,
    age: player.age ?? 24,
    primaryPosition: primaryPosition(player),
    positions: player.positions,
    detailedPositions: readDetailedPositions(player),
    ca: displayCA(caOf(player.attrs, isGk)),
    ...visibleAttrs(player),
    traitId: player.traitId,
    traitName: traitNameOf(player.traitId),
    skills: player.skills,
    skillTiers: player.skillTiers ?? {},
    condition: player.condition,
  }
}

function clubStaffView(game: GameState) {
  const seasonIndex = game.world?.seasonIndex ?? game.season.index
  const unlocked = isClubStaffUnlocked(seasonIndex)
  const previewGame = unlocked ? { ...game, staff: game.staff ? structuredClone(game.staff) : undefined } : game
  const state = unlocked ? ensureStaffMarket(previewGame as GameState) : null
  return {
    unlocked,
    minSeason: CLUB_STAFF_MIN_SEASON,
    roles: STAFF_ROLE_ORDER.map((id) => ({
      id,
      title: STAFF_ROLE_META[id].title,
      shortDesc: STAFF_ROLE_META[id].shortDesc,
    })),
    slots: Object.fromEntries(
      STAFF_ROLE_ORDER.map((role) => {
        const hired = state?.slots[role]
        if (!hired) return [role, null]
        const seasonsLeft = Math.max(1, hired.expiresSeason - seasonIndex + 1)
        const buyout = Math.round(seasonsLeft * hired.seasonSalary * 0.3)
        return [role, {
          ...hired,
          roleTitle: STAFF_ROLE_META[role].title,
          effectLabel: STAFF_ROLE_META[role].effectLabel(hired.stars),
          buyout,
          canRenew: hired.expiresSeason < seasonIndex + 3,
          renewCost: hired.seasonSalary,
        }]
      }),
    ),
    market: (state?.market ?? []).map((cand) => ({
      ...cand,
      roleTitle: STAFF_ROLE_META[cand.role].title,
      effectLabel: STAFF_ROLE_META[cand.role].effectLabel(cand.stars),
      totalUpfrontCost: cand.signingFee + cand.seasonSalary,
    })),
    activeBonuses: {
      awayComposureBonus: staffAwayComposureBonus(game),
      chiefScoutStars: staffChiefScoutStars(game),
      scoutingTimeMultiplier: staffScoutingTimeMultiplier(game),
      scoutPrecisionMultiplier: staffScoutPrecisionMultiplier(game),
      injuryDurationMultiplier: staffInjuryDurationMultiplier(game),
      injuryRiskMultiplier: staffInjuryRiskMultiplier(game),
      buyPriceMultiplier: staffBuyPriceMultiplier(game),
      sellPriceMultiplier: staffSellPriceMultiplier(game),
    },
  }
}

function sponsorBountyView(game: GameState) {
  const seasonIndex = game.world?.seasonIndex ?? game.season.index
  const unlocked = isSponsorBountyUnlocked(seasonIndex)
  if (!unlocked) {
    return {
      unlocked: false,
      minSeason: SPONSOR_BOUNTY_MIN_SEASON,
      triggerRounds: [...SPONSOR_BOUNTY_TRIGGER_ROUNDS],
      active: null,
      offers: [],
      history: [],
    }
  }
  const previewGame = { ...game, sponsorBounty: game.sponsorBounty ? structuredClone(game.sponsorBounty) : undefined } as GameState
  ensureSponsorBountyOffers(previewGame)
  const state = previewGame.sponsorBounty
  return {
    unlocked: true,
    minSeason: SPONSOR_BOUNTY_MIN_SEASON,
    triggerRounds: [...SPONSOR_BOUNTY_TRIGGER_ROUNDS],
    active: state?.active ?? null,
    offers: state?.offers ?? [],
    history: (state?.history ?? []).slice(-12),
  }
}

function rivalryView(game: GameState) {
  const seasonIndex = game.world?.seasonIndex ?? game.season.index
  const unlocked = isRivalryUnlocked(seasonIndex)
  const nextFx = playerFixture(game)
  const nextOppId = nextFx ? (nextFx.homeId === 'player' ? nextFx.awayId : nextFx.homeId) : null
  const nextMatchDerby = unlocked && nextOppId ? resolveDerbyInfo(game, nextOppId) : null
  return {
    unlocked,
    minSeason: RIVALRY_MIN_SEASON,
    nextMatchDerby,
    list: unlocked
      ? (game.rivalries ?? []).map((r) => ({
          ...r,
          heatLabel: rivalryHeatLabel(r.heat),
          reasonLabel: rivalryReasonLabel(r.reason),
          homeTicketBonusRate: derbyHomeTicketBonusRate(r.heat),
          winFanBonusRate: derbyWinFanBonusRate(r.heat),
        }))
      : [],
  }
}

function matchPredictionSummaryView(game: GameState) {
  const seasonIndex = game.world?.seasonIndex ?? game.season.index
  const unlocked = isMatchPredictionUnlocked(seasonIndex)
  const eco = economyOf(game)
  const freeOnlyReasons: string[] = []
  if ((eco.wageArrears ?? 0) > 0) freeOnlyReasons.push('存在欠薪')
  if ((eco.ffpTaxArrears ?? 0) > 0) freeOnlyReasons.push('存在 FFP 欠税')
  if ((eco.transferDebtArrears ?? 0) > 0) freeOnlyReasons.push('存在转会分期欠款')
  const pred = game.predictions
  return {
    unlocked,
    minSeason: MATCH_PREDICTION_MIN_SEASON,
    stakes: [...PREDICTION_STAKES],
    slots: PREDICTION_SLOT_META,
    freeOnly: freeOnlyReasons.length > 0,
    freeOnlyReason: freeOnlyReasons.length > 0 ? `${freeOnlyReasons.join('、')}，仅可使用免费档` : null,
    stats: pred ? {
      totalPicks: pred.stats.totalPicks,
      outcomeHits: pred.stats.outcomeHits,
      goalsHits: pred.stats.goalsHits,
      threeOfThreeCount: pred.stats.threeOfThreeCount,
      perfectSweepCount: pred.stats.perfectSweepCount,
      currentFullStreak: pred.stats.currentFullStreak,
      bestFullStreak: pred.stats.bestFullStreak,
    } : null,
    recentTickets: pred ? pred.tickets.slice(-10) : [],
  }
}

function seasonEventsView(game: GameState, now: number) {
  if (!isSeasonEventsOpen(game)) return null
  const seasonIndex = game.season.index
  const ev = game.seasonEvents?.seasonIndex === seasonIndex ? game.seasonEvents : undefined
  const featuredMode = featuredEventForSeason(seasonIndex)
  const draftUnlocked = isDraftEventUnlocked(game, now)
  const draftUnlockAt = draftEventUnlockAt(game) ?? null
  const rawQuota = ev
    ? eventDailyQuota(game, now)
    : { remaining: EVENT_DAILY_LIMIT, limit: EVENT_DAILY_LIMIT, resetAt: null }
  const dailyQuota = {
    used: Math.max(0, rawQuota.limit - rawQuota.remaining),
    remaining: rawQuota.remaining,
    limit: rawQuota.limit,
    resetAt: rawQuota.resetAt,
  }
  const draft = ev?.draft
  const playerSeat = draft?.seats[0]
  return {
    open: true,
    seasonIndex,
    featuredMode,
    draftUnlocked,
    draftUnlockAt,
    dailyQuota,
    featuredDraftThemeId: draftThemeForSeason(seasonIndex).id,
    draftThemes: Object.values(DRAFT_POOL_THEMES).map(({ id, label, badge, summary, ruleNote }) => ({ id, label, badge, summary, ruleNote })),
    draftRankRewards: DRAFT_RANK_REWARDS,
    draftRewardBooks: DRAFT_REWARD_BOOKS.map((id) => ({ id, name: bookName(id), effect: skillEffectText(id, 'rainbow') })),
    draftBestRankRewarded: ev?.draftBestRankRewarded ?? null,
    draftBookChosen: ev?.draftBookChosen ?? null,
    draft: draft ? {
      seasonIndex: draft.seasonIndex,
      themeId: draft.themeId,
      phase: draft.phase,
      packRound: draft.packRound,
      pickInPack: draft.pickInPack,
      swissRound: draft.swissRound,
      rewardClaimed: !!draft.rewardClaimed,
      bestRank: draft.bestRank ?? null,
      // 仅暴露玩家当前手上的卡包（seat 0），绝不泄露其余 AI 席位或未开启第 2 轮卡包。
      currentPack: draft.phase === 'drafting' ? (draft.seatPacks[0] ?? []).map(draftCardView) : [],
      playerTeam: playerSeat ? {
        id: playerSeat.id,
        name: playerSeat.name,
        formationId: playerSeat.lineup.formationId,
        mentality: playerSeat.lineup.tactics.line === 'high' ? 'attack' : playerSeat.lineup.tactics.line === 'low' ? 'defend' : 'balanced',
        lineup: playerSeat.lineup,
        players: playerSeat.players.map(draftCardView),
      } : null,
      standings: computeDraftStandings(draft),
      fixtures: draft.fixtures.map((fx) => ({
        id: fx.id,
        round: fx.round,
        homeId: fx.homeId,
        awayId: fx.awayId,
        played: fx.played,
        score: fx.score ?? null,
        matchRecordId: fx.matchRecordId ?? null,
      })),
    } : null,
    penalty: featuredMode === 'penalty' ? (ev?.penalty ?? { cleared: 0 }) : null,
    classic: {
      open: seasonIndex >= CLASSIC_CUP_MIN_SEASON,
      minSeason: CLASSIC_CUP_MIN_SEASON,
      rounds: [...CLASSIC_ROUNDS],
      templates: Object.entries(NATIONAL_TEMPLATES).map(([id, def]) => ({
        id,
        name: def.name,
        formation: def.formation,
        style: def.style,
        blurb: def.blurb,
      })),
      rewards: CLASSIC_REWARD_TIERS.map((tier) => ({
        tier,
        label: CLASSIC_FINISH[tier],
        money: CLASSIC_FINISH_REWARDS[tier].money,
        shopPoints: CLASSIC_FINISH_REWARDS[tier].shopPoints,
        ...(CLASSIC_FINISH_REWARDS[tier].book ? { book: CLASSIC_FINISH_REWARDS[tier].book } : {}),
      })),
      finishes: game.classicCupFinishes ?? {},
      unclaimedSeasons: Object.entries(game.classicCupFinishes ?? {})
        .filter(([, record]) => record && record.rewardClaimedAt === undefined)
        .map(([seasonKey, record]) => ({ seasonIndex: Number(seasonKey), finish: record.finish, label: CLASSIC_FINISH[record.finish] })),
    },
    pitchCards: (() => {
      const pc = ev?.pitchCards
      const rankedUnlocked = isSeasonEventModeEnabled('pitch_cards', seasonIndex)
      const active = pc?.activeMatch
      return {
        open: rankedUnlocked || Boolean(pc),
        rankedUnlocked,
        minSeason: PITCH_CARDS_MIN_SEASON,
        deckSize: PITCH_CARDS_DECK_SIZE,
        craftCost: PITCH_CARD_DUST_CRAFT_COST,
        tiers: PITCH_CARDS_TIERS.map((t) => ({ ...t })),
        rewardBooks: PITCH_CARDS_REWARD_BOOKS.map((id) => ({ id, name: bookName(id), effect: skillEffectText(id, 'rainbow') })),
        catalogSize: Object.keys(PITCH_CARDS).length,
        state: pc ? {
          deckName: pc.deckName,
          coachStyle: pc.coachStyle,
          deck: [...pc.deck],
          collection: { ...pc.collection },
          packs: pc.packs,
          dust: pc.dust,
          packsOpened: pc.packsOpened,
          canClaimDailyPack: canClaimDailyPitchCardPacks(pc, now),
          dailyMatchPacksEarned: getDailyMatchPacksEarned(pc, now),
          dailyMatchPackLimit: PITCH_CARDS_MATCH_PACK_DAILY_LIMIT,
          mmr: pc.mmr,
          peakMmr: pc.peakMmr,
          tier: currentPitchCardTier(pc) ?? null,
          rankLabel: pitchCardRankLabel(pc.mmr),
          wins: pc.wins,
          losses: pc.losses,
          streak: pc.streak,
          rankedGames: pc.rankedGames,
          practiceGames: pc.practiceGames,
          bookUnlocked: isPitchCardBookUnlocked(pc),
          bookChosen: pc.bookChosen ?? null,
          defenseReport: pc.defenseReport ?? { wins: 0, losses: 0, recentLogs: [] },
          lastSummary: pc.lastSummary ?? null,
          lastPackPulls: pc.lastPackPulls ?? [],
          activeMatch: active ? {
            matchId: active.matchId,
            mode: active.mode,
            round: active.round,
            ended: active.ended,
            winner: active.winner ?? null,
            winReason: active.winReason ?? null,
            opponentGhostId: active.opponentGhostId,
            opponentMmr: active.opponentMmr ?? null,
            opponentIsHuman: active.opponentIsHuman ?? active.opponentGhostId.startsWith('ghost:'),
            laneScores: laneScores(active, active.pending).map(([mine, opp]) => [mine, opp]),
            pending: active.pending.map((p) => ({ ...p })),
            reveals: active.reveals,
            // 防作弊：只公开己方手牌，对手未亮出的手牌与牌库仅返回张数。
            player: {
              ownerName: active.sides[0].ownerName,
              deckName: active.sides[0].deckName,
              coachStyle: active.sides[0].coachStyle,
              hand: [...active.sides[0].hand],
              handCards: active.sides[0].hand.map((id, index) => {
                const c = PITCH_CARDS[id]
                return {
                  index,
                  id,
                  name: c.name,
                  type: c.type,
                  ...(c.pos ? { pos: c.pos } : {}),
                  rarity: c.rarity,
                  cost: c.cost,
                  power: c.power,
                  effect: c.effect,
                }
              }),
              deckCount: active.sides[0].deck.length,
              zones: active.sides[0].zones.map((z) => [...z]),
              score: active.sides[0].score,
              ap: active.sides[0].ap,
            },
            opponent: {
              ownerName: active.sides[1].ownerName,
              deckName: active.sides[1].deckName,
              coachStyle: active.sides[1].coachStyle,
              handCount: active.sides[1].hand.length,
              deckCount: active.sides[1].deck.length,
              zones: active.sides[1].zones.map((z) => [...z]),
              score: active.sides[1].score,
              ap: active.sides[1].ap,
            },
          } : null,
        } : null,
      }
    })(),
    matchPrediction: matchPredictionSummaryView(game),
    mutationBrawl: {
      unlocked: isMutationBrawlUnlocked(seasonIndex),
      minSeason: MUTATION_BRAWL_MIN_SEASON,
      periodsLimit: MUTATION_BRAWL_PERIODS,
      roundsPerPeriod: MUTATION_BRAWL_ROUNDS,
      gradeRewards: BRAWL_GRADE_REWARDS,
      rewardBooks: BRAWL_REWARD_BOOKS.map((id) => ({ id, name: bookName(id), effect: skillEffectText(id, 'rainbow') })),
      modifiersCatalog: Object.values(BRAWL_MODIFIERS).map(({ id, name, group, badge, summary, tacticalTip, bountyLabel }) => ({
        id, name, group, badge, summary, tacticalTip, bountyLabel,
      })),
      state: publicMutationBrawlView(ev?.mutationBrawl),
    },
  }
}

function pveSummaryView(game: GameState, now: number) {
  const cleared = game.pve?.peak.cleared ?? 0
  const challenged = Math.max(game.pve?.peak.challenged ?? 0, cleared)
  // 1 关起无限延伸：第 100 关之后当前关继续加一，不再是 null。
  const nextStage = cleared + 1
  const legends = game.pve?.legends ?? {}
  return {
    peak: {
      cleared,
      nextStage,
      totalStages: PEAK_STAGE_COUNT,
      previewThroughStage: peakPreviewThroughStage(cleared),
      /** 101 关起是无尽之路；fixedStages 之后不再有固定目录。 */
      endless: {
        unlocked: cleared >= PEAK_FIXED_STAGE_COUNT,
        fixedStages: PEAK_FIXED_STAGE_COUNT,
        highestCleared: cleared,
        highestChallenged: challenged,
        currentChapter: cleared >= PEAK_FIXED_STAGE_COUNT ? peakEndlessChapter(cleared + 1) : null,
        chapterSize: PEAK_ENDLESS_CHAPTER_SIZE,
        caCap: PEAK_ENDLESS_CA_CAP,
      },
      dailyLimit: PEAK_DAILY_LIMIT,
      dailyAttempts: peakDailyStatus(game, now),
      breakthroughCards: game.pve?.peak.breakthroughCards ?? 0,
      reward50Ready: peakRewardReady(game),
      reward50: game.pve?.peak.reward50 ?? null,
      currentStageDef: nextStage ? peakStageSummary(nextStage) : null,
    },
    legends: {
      total: LEGEND_TEAMS.length,
      beaten: Object.values(legends).filter((row) => row.won > 0).length,
      dailyLimit: LEGEND_DAILY_LIMIT,
      dailyAttempts: legendDailyStatus(game, now),
      records: Object.fromEntries(Object.entries(legends).map(([id, row]) => [id, { ...row }])),
    },
    tours: (() => {
      const t = toursFor(game, now)
      const missing = missingLegends(game)
      const summarizeLeague = (run: TourLeague | undefined) => run ? {
        season: run.season,
        stage: run.stage,
        round: run.round,
        practice: run.practice ?? null,
        resultsCount: run.results.length,
        standings: tourLeagueStandings(run.results),
        history: run.history,
        fitness: run.fitness,
        squadIds: run.team.players.map((p) => p.id),
        lineup: run.team.lineup,
      } : null
      return {
        season: t.season,
        revision: t.revision,
        superLeagueUnlocked: missing.length === 0,
        missingLegendIds: missing.map((m) => m.id),
        clubs: leagueClubs.map((c, slot) => (c ? { slot, id: c.id, name: `${c.club} ${c.season}` } : { slot, id: 'player', name: game.clubName })),
        superLeague: summarizeLeague(t.superLeague),
        sparring: summarizeLeague(t.sparring),
        live: t.live ? {
          mode: t.live.mode,
          side: t.live.side,
          segment: t.live.segment,
          score: t.live.state.score,
          clock: t.live.state.clock,
          half: t.live.state.half,
          finished: t.live.state.finished,
        } : null,
        archive: t.archive,
        recordsCount: t.records.length,
        ...(DYNASTY_ENABLED || t.expedition ? { expeditionActive: Boolean(t.expedition) } : {}),
      }
    })(),
  }
}

function pveCatalogView(game: GameState, now: number, requestedStage: number | undefined, requestedLegendId: string) {
  const summary = pveSummaryView(game, now)
  const previewLimit = summary.peak.previewThroughStage
  const stages = Array.from({ length: Math.min(PEAK_STAGE_COUNT, previewLimit) }, (_, index) => peakStageSummary(index + 1)!)
  const firstEndlessStage = Math.max(PEAK_FIXED_STAGE_COUNT + 1, peakChapterFirstStage(peakChapterOf(summary.peak.nextStage)))
  for (let stage = firstEndlessStage; stage <= previewLimit; stage++) stages.push(peakStageSummary(stage)!)
  const legends = LEGEND_TEAMS.map((def) => {
    const drop = legendSkillForTeam(def.id)
    const kit = LEGEND_KIT_REWARDS.get(def.id)
    const record = legendRecordOf(game, def.id)
    return {
      id: def.id,
      club: def.club,
      clubEn: def.clubEn,
      season: def.season,
      coach: def.coach,
      tier: def.tier,
      formationId: def.formationId,
      note: def.note,
      dropSkill: drop ? { id: drop.id, name: drop.name, effect: drop.effect, goldEffect: skillEffectText(drop.id, 'gold'), rainbowEffect: skillEffectText(drop.id, 'rainbow') } : null,
      ...(kit ? { firstWinKit: kitRewardDetails(kit) } : {}),
      record,
    }
  })
  const rosterSeeds = new Set(game.roster.map((p) => p.seedId).filter(Boolean))
  const reward50Candidates = summary.peak.reward50Ready && pveContentReady()
    ? buildPeakTeam(PEAK_REWARD_STAGE).players.map((p) => ({
      templateId: p.id,
      name: p.name,
      enName: p.enName,
      primaryPosition: primaryPosition(p),
      ca: displayCA(caOf(scaledPeakRewardAttrs(p), p.positions.GK > 0)),
      traitName: traitNameOf(p.traitId),
      skills: p.skills,
      alreadyInSquad: rosterSeeds.has(p.id),
    }))
    : null
  let preview: unknown = null
  // 无尽关卡按需生成，不依赖 pve-snapshots；固定关卡仍要求内容已加载。
  if (requestedStage !== undefined && (isEndlessPeakStage(requestedStage) || pveContentReady())) {
    const team = buildPeakTeam(requestedStage)
    const stageDef = peakStageSummary(requestedStage)
    preview = {
      kind: 'peak',
      stage: requestedStage,
      name: team.name,
      formationId: team.formationId,
      tactics: stageDef?.tactics ?? null,
      note: stageDef?.note ?? null,
      environment: stageDef?.environment ?? null,
      players: team.players.map((p) => ({ id: p.id, name: p.name, primaryPosition: primaryPosition(p), ca: displayCA(caOf(p.attrs, p.positions.GK > 0)), traitName: traitNameOf(p.traitId), skills: p.skills })),
    }
  } else if (pveContentReady() && requestedLegendId) {
    const team = legendTeamById(requestedLegendId)
    if (team) {
      preview = {
        kind: 'legend',
        legendId: requestedLegendId,
        name: team.name,
        formationId: team.formationId,
        players: team.players.map((p) => ({ id: p.id, name: p.name, primaryPosition: primaryPosition(p), ca: displayCA(caOf(p.attrs, p.positions.GK > 0)), traitName: traitNameOf(p.traitId), skills: p.skills })),
      }
    }
  }
  return {
    peak: { ...summary.peak, stages, ...(reward50Candidates ? { reward50Candidates } : {}) },
    legends: { total: summary.legends.total, beaten: summary.legends.beaten, teams: legends },
    ...(preview ? { preview } : {}),
  }
}

function eventView(session: TrainingSession, event: EventDef) {
  const gk = session.candidate.positions.GK > 0
  return {
    id: event.id, title: event.title, category: event.category, mainline: event.category === 'mainline', text: event.text,
    hintNote: session.scheduleVersion === 1 ? '提示为基础成长；低落情绪可能使正向属性成长减少 50%。' : null,
    options: event.options.map((option) => ({
      id: option.id, label: option.label, hint: displayEventHint(option.hint, gk, eventGrowthScale(session)),
      chanceText: option.book || option.trainingSkill ? '成功率' : option.branch?.chanceText ?? null,
      probability: option.trainingSkill ? Math.round(trainingSkillChance(session, option.trainingSkill) * 1000) / 1000 : option.book ? Math.round(bookLearnChance(session.candidate, option.book) * 1000) / 1000 : option.branch ? Math.round(branchProbability(session, option.branch.check, option.branch.p) * 1000) / 1000 : null,
      source: option.trainingSkill?.source ?? null,
      skillId: option.trainingSkill?.id ?? null,
      mentorName: option.trainingSkill?.source === 'teammate' ? option.trainingSkill.mentor.name : null,
      replaceOptions: option.trainingSkill && !canLearnSkill(session.candidate.skills, option.trainingSkill.id) ? session.candidate.skills.filter((id) => skillCategory(id) === skillCategory(option.trainingSkill!.id)) : [],
      successText: option.trainingSkill || option.book ? '学会技能；满槽时成功替换同类技能' : option.branch?.success.text ?? null,
      failureText: option.trainingSkill || option.book ? '原有技能与技能书保留' : option.branch?.failure.text ?? null,
    })),
  }
}

export function agentView(game: GameState, now = Date.now(), options: AgentOptions = {}) {
  const sessionView = Object.values(game.training).map((session) => {
    const player = game.roster.find((item) => item.id === session.playerId)
    const pending = session.pendingEventId ? eventForSession(session, session.pendingEventId) : undefined
    return {
      playerId: session.playerId,
      playerName: player?.name ?? session.playerId,
      action: session.action,
      actionsTotal: trainingActionsTotal(session),
      scheduleVersion: session.scheduleVersion ?? null,
      date: session.scheduleVersion === 1 && session.action < trainingActionsTotal(session) ? trainingDate(session.action + 1) : null,
      overseasCamp: session.scheduleVersion === 1 && session.action < trainingActionsTotal(session) ? isOverseasCampAction(session, session.action + 1) : false,
      options: session.scheduleVersion === 1 && session.action < trainingActionsTotal(session) ? trainingOptions(session).map(({ id, label, desc, stamina, group, parameters }) => ({ id, label, desc, stamina, group, ...(parameters ? { parameters } : {}) })) : [],
      lowMoodWeeks: session.lowMoodWeeks ?? [],
      exchangeMatches: session.exchangeMatches ?? [],
      books: session.books ?? [],
      maxBooks: trainingMaxBooks(session),
      skillTeacherIds: session.skillTeacherIds ?? [],
      facilityLevels: session.facilityLevels ?? null,
      fatigue: session.fatigue,
      stamina: 100 - session.fatigue,
      energy: player ? Math.round(currentEnergy(player, now) * 10) / 10 : session.energy,
      completed: session.completed,
      cardId: session.cardId ?? null,
      routeId: session.routeId,
      routeName: session.routeId ? ROUTE_LABELS[session.routeId] : null,
      routeEffect: session.routeId ? ROUTE_EFFECT_DESC[session.routeId] : null,
      routePoints: session.routePoints,
      qualityBonusPoints: session.qualityBonusPoints ?? 0,
      qualityChances: trainingQualityChances(session),
      nextEventChance: session.action >= trainingActionsTotal(session) ? null : eventChance(session, session.action + 1),
      candidate: playerView(session.candidate, game, now),
      autoTraining: autoTrainingView(game, session.playerId),
      pendingEvent: pending ? eventView(session, pending) : null,
      log: session.log.slice(-24).map((entry) => ({
        action: entry.action,
        week: entry.week,
        kind: entry.kind,
        title: entry.title,
        text: trainingLogText(entry, session.candidate.positions.GK > 0),
        gains: visibleGains(entry.gains ?? {}, session.candidate.positions.GK > 0),
        fatigue: entry.fatigue,
      })),
    }
  })
  const lineupCheck = validateLineup(game.roster, game.lineup)
  const scoutIntel = options.chiefScoutIntel ? options.chiefScoutIntel() : resolveChiefScoutIntel(game)
  const directorWatchSet = new Set(scoutIntel?.marketWatchIds ?? [])
  const slots = lineupSlots(game.roster, game.lineup)
  return {
    club: { name: game.clubName, seed: game.seed, version: game.version },
    tickets: {
      youthRefreshTickets: game.youthRefreshTickets ?? 0,
      minorInjuryHealTickets: game.minorInjuryHealTickets ?? 0,
      proMedicalTeamTickets: game.proMedicalTeamTickets ?? 0,
      youthEliteGuidanceTickets: game.youthEliteGuidanceTickets ?? 0,
      attrBreakthroughBooks: Object.fromEntries(
        SHOP_BREAKTHROUGH_BOOK_LIST
          .map((offer) => [offer.attr, attrBreakthroughBookCount(game, offer.attr)] as const)
          .filter(([, count]) => count > 0),
      ),
    },
    cosmetics: cosmeticsView(game),
    seasonEvents: seasonEventsView(game, now),
    trainingPoints: Number.isSafeInteger(game.trainingPoints) && (game.trainingPoints ?? 0) >= 0 ? game.trainingPoints ?? 0 : 0,
    trainingPointTiers: TRAINING_POINT_TIERS,
    seasonCups: game.world?.seasonCups ?? null,
    scouting: {
      levels: SCOUT_LEVELS.map((item) => ({ ...item, effectiveFee: effectiveScoutFee(game, item.fee) })),
      maxReports: MAX_SCOUT_REPORTS,
      expeditionLevels: SCOUT_EXPEDITION_LEVELS.map((item) => ({ ...item, effectiveFee: effectiveScoutFee(game, item.fee) })),
      expeditionQuota: scoutExpeditionQuota(game, now),
    },
    scoutReports: (() => {
      const reports = visibleScoutReports(game, now, options.resolveScoutPlayer)
      const refsBundle = scoutingReferencesFor(game, reports, [])
      return reports.map(report => scoutReportView(report, game, now, refsBundle))
    })(),
    scoutExpeditions: (() => {
      const exps = visibleScoutExpeditions(game, now, options.resolveScoutPlayer)
      const refsBundle = scoutingReferencesFor(game, [], exps)
      return exps.map(exp => scoutExpeditionView(exp, game, now, refsBundle))
    })(),
    honors: {
      trophies: (game.pve?.trophies ?? []).map(trophy => ({ ...trophy })),
      cupCeilingBonus: cupCeilingBonus(game),
      achievementCeilingBonus: achievementCeilingBonus(game),
      clubCeilingBonus: clubCeilingBonus(game),
      maxTotalCeilingBonus: MAX_TOTAL_CEILING_BONUS,
      cupCeilingClaims: { ...(game.pve?.cupCeilingClaims ?? {}) },
      seasonCupGoldClaims: { ...(game.pve?.seasonCupGoldClaims ?? {}) },
    },
    pve: pveSummaryView(game, now),
    season: {
      index: game.season.index,
      round: game.season.round,
      label: seasonRoundLabel(game),
      finished: game.season.finished,
      champion: game.season.champion,
      playerFinish: game.season.playerFinish,
      table: game.season.table.map((row) => ({ ...row, teamName: teamName(game, row.teamId) })),
      currentFixture: fixtureView(game, playerFixture(game)),
      currentRoundFixtures: game.season.fixtures
        .filter((fixture) => fixture.round === game.season.round)
        .map((fixture) => fixtureView(game, fixture)),
      fixturesPreview: game.season.fixtures
        .filter((fixture) => fixture.round <= 5)
        .map((fixture) => fixtureView(game, fixture)),
      environmentPlan: game.season.environmentPlan
        ? {
            minSeason: OFFICIAL_ENVIRONMENT_MIN_SEASON,
            seasonIndex: game.season.environmentPlan.seasonIndex,
            divisionId: game.season.environmentPlan.divisionId,
            anomalyRounds: [...game.season.environmentPlan.anomalyRounds],
            galeRounds: [...game.season.environmentPlan.galeRounds],
            currentRound: environmentView(leagueRoundEnvironment(game.season, game.season.round)),
            rounds: game.season.environmentPlan.rounds.map((env, idx) => ({
              round: idx + 1,
              ...environmentView(env)!,
            })),
          }
        : null,
      awardRace: game.season.awardRace ?? null,
      honours: game.season.honours ?? null,
    },
    economy: economyView(game, now),
    chemistry: (() => {
      const rosterIds = new Set(game.roster.map((p) => p.id))
      const locks = sanitizeChemistryLocks(game.chemistryLocks, rosterIds) ?? {}
      const pairs: { a: string; b: string; value: number; tierLabel: string | null; bond: NonNullable<GameState['chemistry']>[string]['bond'] | null }[] = []
      for (const [key, pair] of Object.entries(game.chemistry ?? {})) {
        if (!pair || chemistryExpired(pair, now)) continue
        let a = ''
        let b = ''
        try {
          const parsed = JSON.parse(key)
          if (Array.isArray(parsed) && typeof parsed[0] === 'string' && typeof parsed[1] === 'string') {
            a = parsed[0]
            b = parsed[1]
          }
        } catch {
          const parts = key.split('|')
          if (parts.length === 2) [a, b] = parts
        }
        if (!a || !b || !rosterIds.has(a) || !rosterIds.has(b)) continue
        const value = Math.round(chemistryValue(pair) * 10) / 10
        if (value <= 0 && !pair.bond) continue
        pairs.push({ a, b, value, tierLabel: chemistryTierLabel(value) ?? null, bond: pair.bond ?? null })
      }
      pairs.sort((x, y) => y.value - x.value)
      return {
        maxActiveBonds: CHEMISTRY_MAX_ACTIVE_BONDS,
        thresholds: CHEMISTRY_BOND_THRESHOLDS,
        locks,
        pairs,
      }
    })(),
    hallOfFame: {
      ...collectHallOfFameOverview(game),
      maxRetiredNumbers: MAX_RETIRED_NUMBERS,
    },
    board: (() => {
      const board = ensureBoard(game)
      syncBoardLockState(game)
      if (game.season.finished && !board.offseasonPreview) {
        refreshOffseasonBoardPreview(game, options.clubId?.(), options.teamsById?.(), options.ratingsById?.())
      }
      const active = isBoardBudgetActive(game)
      const economy = economyOf(game)
      const committed = options.committedAuctions?.() ?? 0
      const effectiveWageCap = boardEffectiveWageCap(game)
      const commercialWageBonus = isBoardWageCapReplacedByFfp(game) ? 0 : boardCommercialWageBonus(economy)
      const currentWageBill = worldWageBill(game)
      const boardClubIds = [...new Set([
        'player',
        ...(options.clubId?.() ? [options.clubId()!] : []),
        ...(game.world?.clubs.find((c) => c.id === 'player')?.squadKey ? [game.world.clubs.find((c) => c.id === 'player')!.squadKey!] : []),
      ])]
      const crossCupStatus = active && board.current
        ? evaluateClubCupStage(game.world?.seasonCups, boardClubIds, 'cross')
        : null
      const currentFocus = active && board.current ? resolveBoardFocus(board.current.focus) : 'balanced'
      const currentFocusMeta = BOARD_FOCUS_META[currentFocus]
      const crossCupBonus = active && board.current && crossCupStatus?.cupPresent
        ? effectiveCrossCupBonus(board.current.tier, crossCupStatus.stage, currentFocus)
        : 0
      return {
        confidence: board.confidence,
        lastGrade: board.lastGrade ?? null,
        active,
        choiceMaxRound: BOARD_CHOICE_MAX_ROUND,
        sliderRatio: BOARD_WAGE_SLIDER_ROUNDS,
        canSwitchAmbition: canSwitchCurrentBoardAmbition(game),
        ambitiousLocked: !isAmbitiousAllowed(board.confidence, board.lastGrade),
        ambitiousLockReason: ambitiousLockReason(board.confidence, board.lastGrade),
        inTrustCrisis: isBoardTrustCrisis(board.confidence),
        wageCapUnifiedToFfp: isBoardWageCapReplacedByFfp(game),
        pendingChoice: board.pendingChoice ?? null,
        pendingChoicesByTier: board.pendingChoicesByTier ?? null,
        pendingFocus: board.pendingFocus ?? null,
        pendingFocusByTier: board.pendingFocusByTier ?? null,
        extraBudgetUsed: game.boardExtraBudgetSeason === (game.world?.seasonIndex ?? game.season.index),
        current: active && board.current ? {
          ...board.current,
          focus: currentFocus,
          leagueWeight: currentFocusMeta.leagueWeight,
          cupWeight: currentFocusMeta.cupWeight,
          cupBonusMultiplier: currentFocusMeta.cupBonusMul,
          effectiveWageCap,
          commercialWageBonus,
          currentWageBill,
          wageHeadroom: effectiveWageCap === null ? null : effectiveWageCap - currentWageBill,
          sliderBounds: boardSliderBounds(game, committed),
          crossCupStage: crossCupStatus?.stage ?? 'none',
          crossCupBonus,
        } : null,
        offseasonPreview: board.offseasonPreview ?? null,
        history: board.history,
      }
    })(),
    ffp: (() => {
      const evalRes = previewGameFfp(game, options.accountId, options.clubId?.())
      const strongestPreview = evalRes.enforced
        ? previewStrongestSquadFfp(game, options.accountId, options.clubId?.())
        : null
      return {
        registrationWindow: registrationAdjustmentWindow(game),
        arrears: economyOf(game).ffpTaxArrears ?? 0,
        transferDebtArrears: economyOf(game).transferDebtArrears ?? 0,
        ...evalRes,
        strongestPreview,
      }
    })(),
    transferLedger: ensureTransferLedger(game),
    negotiationSessions: game.negotiationSessions ?? [],
    offerOfficeDialog: game.offerOfficeDialog ?? null,
    market: {
      transferWindowOpen: transferWindowOpen(game),
      /** 和转会页“从 AI 球队买人”同一份列表；用 preview_signing / sign_club_player 谈判。 */
      // 交易只转移原始球员，列表不展示对方装备卡的 CA / 属性 / 技能；非卖品 asking 为 null。
      clubOffers: aiTransferOffers(options.transferGame?.() ?? game, options.isManaged).map(({ team, player, asking, terms, swapOnly }) => ({
        teamId: team.id, teamName: team.name, player: playerView(untrainedPlayer(player), game, now), asking,
        status: terms.status, ageBand: terms.ageBand, minutesShare: Math.round(terms.minutesShare * 100) / 100, requiredPremium: terms.requiredPremium,
        ...(swapOnly ? { swapOnly: true } : {}),
      })),
      freeAgents: game.freeStars.map((player) => {
        const pView = playerView(untrainedPlayer(player), game, now)
        return {
          player: directorWatchSet.has(player.id) ? { ...pView, directorWatch: true } : pView,
          price: bestMarketValue(game, player),
        }
      }),
      listings: (game.market?.listings ?? []).map(({ player, price }) => ({ player: playerView(untrainedPlayer(player), game, now), price })),
    },
    // AI 俱乐部发来的报价：pending 的要在 expiresAt 前用 respond_offer 回复，过期算拒绝；仅超高价（轮换/替补 ≥ 1.6 倍，主力 ≥ 1.8 倍）被拒球员会短暂不满 4 小时（精力恢复降至 50%）。
    transferOffers: (game.transferOffers ?? []).map((offer) => ({ ...offer, high: isHighOffer(offer, game) })),
    teams: game.aiTeams.map((team) => {
      const seasonIdx = game.world?.seasonIndex ?? game.season.index
      const aiState = game.aiClubs?.[team.id]
      const tycoon = isTycoonActive(aiState, seasonIdx) ? aiState?.tycoon : undefined
      return {
        id: team.id, name: team.name, strength: team.strength, style: team.style, formationId: team.formationId,
        ...(tycoon ? { tycoon: { ...tycoon } } : {}),
      }
    }),
    staff: clubStaffView(game),
    sponsorBounty: sponsorBountyView(game),
    rivalries: rivalryView(game),
    youth: (() => {
      const base = youthView(game, now)
      if (!base) return null
      const seasonIdx = game.world?.seasonIndex ?? game.season.index
      if (!isYouthRegionUnlocked(seasonIdx) || !base.scouting) return base
      return {
        ...base,
        scouting: {
          ...base.scouting,
          minSeason: YOUTH_REGION_MIN_SEASON,
          switchCost: youthRegionSwitchCost(game.youth, seasonIdx),
          defaultSwitchCost: YOUTH_REGION_SWITCH_COST,
          regions: YOUTH_SCOUT_REGION_ORDER.map((id) => ({
            id,
            name: YOUTH_SCOUT_REGIONS[id].name,
            styleLabel: YOUTH_SCOUT_REGIONS[id].styleLabel,
            summary: YOUTH_SCOUT_REGIONS[id].summary,
            positionBias: YOUTH_SCOUT_REGIONS[id].positionBias,
            attributeBias: YOUTH_SCOUT_REGIONS[id].attributeBias,
          })),
        },
      }
    })(),
    satisfactionSummary: (() => {
      const entries = Object.values(game.satisfaction ?? {})
      const playersWithConcerns = entries
        .filter((sat) => sat.concerns.some((c) => c.status !== 'resolved') || sat.transferRequest?.status === 'active')
        .map((sat) => ({
          playerId: sat.playerId,
          playerName: game.roster.find((p) => p.id === sat.playerId)?.name ?? sat.playerId,
          score: Math.round(sat.score * 10) / 10,
          band: sat.band,
          openConcernIds: sat.concerns.filter((c) => c.status !== 'resolved').map((c) => c.id),
          hasTransferRequest: sat.transferRequest?.status === 'active',
        }))
      return {
        trackedCount: entries.length,
        unhappyCount: entries.filter((sat) => sat.band === 'unhappy').length,
        criticalCount: entries.filter((sat) => sat.band === 'critical').length,
        transferRequestCount: entries.filter((sat) => sat.transferRequest?.status === 'active').length,
        playersWithConcerns,
      }
    })(),
    roster: game.roster.map((player) => ({
      ...playerView(player, game, now, true),
      ...(scoutIntel?.briefings[player.id] ? { chiefScoutBriefing: scoutIntel.briefings[player.id] } : {}),
    })),
    lineup: game.lineup,
    autoSubs: game.autoSubs ?? emptyAutoSubs(),
    autoSubErrors: validateAutoSubPlan(game.roster, game.lineup, game.autoSubs ?? emptyAutoSubs()),
    lineupAnalysis: {
      validation: lineupCheck,
      matchup: lineupCheck.valid ? lineupMatchup(game.lineup) : null,
      tacticalFamiliarity: computeLineupFamiliarity(game.roster, game.lineup, economyOf(game).tactics),
      ageSummary: lineupAgeAnalysis(game.roster, game.lineup),
      setPieceRoutines: routinesForLineup(game.lineup),
      starters: slots.map((slot) => {
        const formSlot = FORMATIONS[game.lineup.formationId]?.slots.find((s) => s.id === slot.slotId)
        const slotRef = formSlot ?? { id: slot.slotId, position: slot.position, label: slot.label }
        return {
          slotId: slot.slotId,
          position: slot.position,
          label: slot.label,
          playerId: slot.player?.id ?? null,
          playerName: slot.player?.name ?? null,
          role: slot.role,
          detailedPosition: effectiveSlotPosition(game.lineup, slotRef),
          proficiency: slot.player ? Math.round(slotPositionValue(slot.player, slotRef, game.lineup)) : 0,
          effectiveLoss: Math.round(slot.effectiveLoss * 1000) / 1000,
          fit: Math.round(slot.fit * 10) / 10,
        }
      }),
      ...(game.lineup.slotPositions ? { slotPositions: game.lineup.slotPositions } : {}),
      ...(game.lineup.slotPreferences ? { slotPreferences: game.lineup.slotPreferences } : {}),
      bench: game.lineup.bench.map((id) => {
        const player = game.roster.find((item) => item.id === id)
        return { playerId: id, playerName: player?.name ?? id }
      }),
    },
    formations: FORMATION_LIST.map((formation) => ({
      id: formation.id,
      label: formation.label,
      desc: formation.desc,
      slots: formation.slots.map((slot) => ({ id: slot.id, position: slot.position, label: slot.label, detailedPosition: detailedPositionForSlot(slot), defaultRole: slot.defaultRole })),
      defaultTactics: formation.defaultTactics,
    })),
    tacticalStyles: STYLE_LIST_REV3.map((style) => ({
      id: style.id,
      name: style.name,
      ...STYLE_META[style.id],
      instructions: style.instructions,
    })),
    matchPlans: MATCH_PLAN_LIST,
    shoutKinds: SHOUT_LIST.map((item) => ({ id: item.id, label: item.label, enLabel: item.enLabel, shortDesc: item.shortDesc, hint: item.hint, tone: item.tone })),
    backupTacticTemplates: BACKUP_TACTIC_TEMPLATES.map((tpl) => ({
      id: tpl.id,
      label: tpl.label,
      desc: tpl.desc,
      sample: tpl.build(`slot-${tpl.id}`),
    })),
    roles: ROLES_BY_POSITION,
    routes: (Object.keys(ROUTE_LABELS) as RouteId[]).map((id) => ({
      id,
      name: ROUTE_LABELS[id],
      effect: ROUTE_EFFECT_DESC[id],
      skillId: ROUTE_SKILL[id],
      skillName: SKILLS[ROUTE_SKILL[id]]?.name ?? ROUTE_SKILL[id],
    })),
    styleImprints: {
      open: game.season.index >= STYLE_IMPRINT_SEASON,
      minSeason: STYLE_IMPRINT_SEASON,
      goldXp: STYLE_IMPRINT_GOLD_XP,
      maxXp: STYLE_IMPRINT_MAX_XP,
      groups: STYLE_IMPRINT_GROUPS.map((group) => ({
        label: group.label,
        positions: [...group.positions],
        routes: group.routes.map(([id, name, xpPerAction]) => ({
          id,
          name,
          xpPerAction,
          actionHint: STYLE_IMPRINT_ACTION_HINTS[id],
          effectHint: STYLE_IMPRINT_EFFECT_HINTS[id],
        })),
      })),
    },
    setPieceCatalog: {
      version: SET_PIECE_ROUTINES_VERSION,
      maxRoutinesPerContext: MAX_ROUTINES_PER_CONTEXT,
      maxSlots: MAX_ROUTINE_SLOTS,
      maxCandidates: MAX_ROUTINE_CANDIDATES,
      maxShootoutOrder: MAX_SHOOTOUT_ORDER,
      kinds: Object.entries(ROUTINE_KIND_LABELS).map(([id, label]) => ({ id, label })),
      phases: ['attack', 'defend'],
      sides: ['left', 'right'],
      deliveries: ['auto', 'inswing', 'outswing', 'short', 'shot'],
      targets: ['auto', 'near', 'far', 'central'],
      groupLabels: ROUTINE_GROUP_LABELS,
      attackInstructions: ATTACK_INSTRUCTIONS,
      attackInstructionLabels: ATTACK_INSTRUCTION_LABELS,
      attackFallbackInstructions: [...ATTACK_FALLBACK_INSTRUCTIONS],
      defenseInstructions: DEFENSE_INSTRUCTIONS,
      defenseInstructionLabels: DEFENSE_INSTRUCTION_LABELS,
      defenseFallbackInstructions: [...DEFENSE_FALLBACK_INSTRUCTIONS],
      legacyPlanChoices: {
        cornerDelivery: CORNER_DELIVERY_CHOICES,
        freeKickPreference: FREE_KICK_PREFERENCE_CHOICES,
        freeKickTarget: FREE_KICK_TARGET_CHOICES,
      },
      defaultRoutines: defaultSetPieceRoutines(),
    },
    trainingSessions: sessionView,
    achievements: publicAchievementSummary(game),
    shop: {
      points: shopPointsOf(game),
      seasonIndex: shopSeasonIndex(game),
      price: SHOP_BOOK_PRICE,
      youthGuidance: Object.entries(YOUTH_GUIDANCE_OFFERS).map(([id, offer]) => ({ id, ...offer })),
      tickets: (Object.entries(SHOP_TICKET_OFFERS) as [ShopTicketId, (typeof SHOP_TICKET_OFFERS)[ShopTicketId]][]).map(([id, offer]) => {
        const purchased = seasonItemPurchaseCount(game, id)
        return {
          id,
          name: offer.name,
          price: offer.price,
          cap: offer.cap,
          purchased,
          remaining: Math.max(0, offer.cap - purchased),
          owned: game[offer.field] ?? 0,
          description: offer.description,
        }
      }),
      breakthroughBookLimitPerAttr: MAX_ATTR_BREAKTHROUGHS_PER_ATTR,
      maxTotalCeilingBonus: MAX_TOTAL_CEILING_BONUS,
      breakthroughBooks: SHOP_BREAKTHROUGH_BOOK_LIST.map((offer) => {
        const purchased = seasonItemPurchaseCount(game, offer.id)
        return {
          id: offer.id,
          attr: offer.attr,
          name: offer.name,
          scope: offer.scope,
          price: offer.price,
          cap: offer.cap,
          purchased,
          remaining: Math.max(0, offer.cap - purchased),
          owned: attrBreakthroughBookCount(game, offer.attr),
          description: offer.description,
        }
      }),
      kitTemplates: Object.entries(KIT_TEMPLATES).map(([id, offer]) => ({
        id,
        name: offer.name,
        price: offer.price,
        description: offer.description,
        owned: !!game.cosmetics?.unlockedKitTemplates?.includes(id),
      })),
      peakClaimedStages: (game.shop?.peakClaimedStages ?? []).length,
      seasonClaims: game.shop?.seasonClaims ?? {},
      catalog: shopCatalog(game.seed, shopSeasonIndex(game)).map((offer) => ({
        id: offer.id,
        key: bookKey(offer),
        name: bookName(offer.id),
        tier: offer.tier,
        scope: offer.scope,
        group: offer.group,
        category: offer.category,
        price: offer.price,
        owned: hasBookAtOrAbove(game, offer.id, 'gold'),
        effect: skillEffectText(offer.id, offer.tier),
        requirements: bookRequirementText(offer),
      })),
    },
    legendBooks: (game.legendBooks ?? []).map((book) => ({ ...book, key: bookKey(book), name: bookName(book.id), requirements: bookRequirementText(book) })),
    trainingBookLimit: maxTrainingBooks(game),
    trainingBooksByPlayer: Object.fromEntries(game.roster.map((player) => [player.id, trainingBookLoadout(game, player.id)])),
    trainingBookPresets: trainingBookPresets(game),
    trainingBookPresetLimit: MAX_TRAINING_BOOK_PRESETS,
    candidates: Object.values(game.candidates).map((player) => playerView(player, game, now)),
    cards: cardsOf(game).map((card) => cardView(card, game)),
    activeMatch: matchView(game, now, options),
    matchHistory: game.matchHistory.map(matchSummary),
    challengeHistory: game.challengeHistory.map(matchSummary),
    recentMatches: game.matchHistory.slice(0, 5).map(matchSummary),
    // 俱乐部页“历史成绩”：每个已完成赛季的级别、名次、战绩和冠军（只统计联赛）。
    seasonHistory: (() => {
      const ownSquadKey = game.world?.clubs.find((club) => club.id === 'player')?.squadKey
      const isOwn = (id: string | null | undefined) => id === 'player' || (!!ownSquadKey && id === ownSquadKey)
      return (game.seasonHistory ?? []).filter((season) => season.index !== game.season.index).map((season) => {
        const position = season.table.findIndex((row) => isOwn(row.teamId))
        const row = position >= 0 ? season.table[position] : null
        return {
          index: season.index, tier: season.tier ?? null, conference: season.conference ?? null,
          finish: (typeof season.playerFinish === 'number' && season.playerFinish > 0 ? season.playerFinish : null) ?? (position >= 0 ? position + 1 : null), teams: season.table.length,
          record: row ? { played: row.played, won: row.won, drawn: row.drawn, lost: row.lost, gf: row.gf, ga: row.ga, points: row.points } : null,
          champion: isOwn(season.champion) ? game.clubName : season.champion ? (game.world?.clubs.find((club) => club.id === season.champion || club.squadKey === season.champion)?.name ?? teamName(game, season.champion)) : null,
          wonTitle: isOwn(season.champion) || position === 0,
        }
      })
    })(),
    trainingActions: TRAINING_ACTION_INFO,
  }
}

function isTactics(value: unknown): value is Tactics {
  const t = asRecord(value)
  return ['middle', 'wing', 'balanced'].includes(text(t.attack))
    && ['short', 'mixed', 'direct'].includes(text(t.passing))
    && ['slow', 'normal', 'fast'].includes(text(t.tempo))
    && ['low', 'mid', 'high'].includes(text(t.line))
    && ['low', 'mid', 'high'].includes(text(t.press))
}

function parseTrainingRequest(value: unknown): TrainingRequest | null {
  const request = asRecord(value)
  const kind = text(request.kind)
  if (request.teammateIds !== undefined && (!Array.isArray(request.teammateIds) || request.teammateIds.some((id: unknown) => typeof id !== 'string' || !id.trim()))) return null
  if (request.teammateIds !== undefined && kind !== 'drill' && kind !== 'combo' && kind !== 'match' && kind !== 'activity') return null
  const teammates = request.teammateIds === undefined ? {} : { teammateIds: request.teammateIds as string[] }
  if (kind === 'activity') {
    if (!Object.keys(request).every(key => ['kind', 'activityId', 'teammateIds', 'position', 'detailed', 'mentorId', 'skill', 'replaceSkill'].includes(key))) return null
    const activityId = text(request.activityId)
    if (!activityId.trim()) return null
    if (request.detailed !== undefined && typeof request.detailed !== 'boolean') return null
    if (request.position !== undefined && !isDetailedPosition(request.position) && !(POSITIONS as readonly string[]).includes(text(request.position))) return null
    if (request.detailed === true && request.position !== undefined && !isDetailedPosition(request.position)) return null
    if (request.mentorId !== undefined && !text(request.mentorId).trim()) return null
    if (request.skill !== undefined && !Object.hasOwn(SKILLS, text(request.skill))) return null
    if (request.replaceSkill !== undefined && !Object.hasOwn(SKILLS, text(request.replaceSkill))) return null
    return { kind, activityId: activityId as TrainingActivityId, ...teammates,
      ...(request.position === undefined ? {} : { position: request.position as Position | DetailedPosition }),
      ...(request.detailed === undefined ? {} : { detailed: request.detailed as boolean }),
      ...(request.mentorId === undefined ? {} : { mentorId: request.mentorId as string }),
      ...(request.skill === undefined ? {} : { skill: request.skill as SkillId }),
      ...(request.replaceSkill === undefined ? {} : { replaceSkill: request.replaceSkill as SkillId }) }
  }
  if (kind === 'drill') {
    const attr = text(request.attr)
    return (ALL_ATTRIBUTES as readonly string[]).includes(attr) ? { kind, attr: attr as AttrKey, ...teammates } : null
  }
  if (kind === 'combo') {
    const focus = text(request.focus)
    return focus === 'attack' || focus === 'defense' ? { kind, focus, ...teammates } : null
  }
  if (kind === 'match') return Object.keys(request).every(key => key === 'kind' || key === 'teammateIds') ? { kind, ...teammates } : null
  if (kind === 'position') {
    const position = text(request.position)
    if (request.detailed !== undefined && typeof request.detailed !== 'boolean') return null
    if (request.detailed === true && !isDetailedPosition(position)) return null
    return isDetailedPosition(position) || (POSITIONS as readonly string[]).includes(position)
      ? { kind, position: position as Position | DetailedPosition, ...(request.detailed === undefined ? {} : { detailed: request.detailed as boolean }) }
      : null
  }
  if (kind === 'protection') {
    const focus = text(request.focus)
    return focus === 'prevention' || focus === 'resilience' ? { kind, focus } : null
  }
  if (kind === 'inherit') {
    const mentorId = text(request.mentorId)
    const skill = text(request.skill)
    const replaceSkill = request.replaceSkill === undefined ? undefined : text(request.replaceSkill)
    if (replaceSkill !== undefined && !Object.hasOwn(SKILLS, replaceSkill)) return null
    return mentorId && Object.hasOwn(SKILLS, skill)
      ? { kind, mentorId, skill: skill as SkillId, ...(replaceSkill ? { replaceSkill: replaceSkill as SkillId } : {}) }
      : null
  }
  if (kind === 'rest' || kind === 'mentor') return { kind }
  return null
}

export function parseLineup(game: Pick<GameState, 'lineup' | 'roster'>, value: unknown): { lineup?: Lineup; error?: string } {
  const raw = asRecord(value)
  const formationId = text(raw.formationId) as FormationId
  const formation = FORMATIONS[formationId]
  if (!formation) return { error: '无效阵容；需要合法 formationId、starters[{slotId,playerId,role}] 与 bench[playerId]' }
  if (!Array.isArray(raw.starters) || !Array.isArray(raw.bench)) {
    return { error: '无效阵容；需要合法 formationId、starters[{slotId,playerId,role}] 与 bench[playerId]' }
  }
  const starters: Lineup['starters'] = []
  const requestedRoles = new Map<string, RoleId>()
  for (const entry of raw.starters) {
    const starter = asRecord(entry)
    const slotId = text(starter.slotId)
    const playerId = text(starter.playerId)
    const slot = formation.slots.find((item) => item.id === slotId)
    if (!slot || !playerId) {
      return { error: '无效阵容；需要合法 formationId、starters[{slotId,playerId,role}] 与 bench[playerId]' }
    }
    const role = text(starter.role) as RoleId
    if (Object.hasOwn(ROLES, role)) requestedRoles.set(slotId, role)
    starters.push({ slotId, playerId, role: ROLES[role]?.position === slot.position ? role : slot.defaultRole })
  }

  let tacticalStyle: StyleId | undefined = game.lineup.tacticalStyle
  let tacticalInstructions: TacticalInstructionsV2 | undefined = game.lineup.tacticalInstructions
    ? cloneInstructions(game.lineup.tacticalInstructions)
    : undefined
  let matchPlan: MatchPlanId | undefined = game.lineup.matchPlan
  let tactics: Tactics = isTactics(raw.tactics) ? raw.tactics : game.lineup.tactics

  if (raw.matchPlan !== undefined) {
    if (raw.matchPlan === null || raw.matchPlan === 'standard') {
      matchPlan = undefined
    } else if (!isMatchPlanId(raw.matchPlan)) {
      return { error: `未知比赛计划：${String(raw.matchPlan)}` }
    } else {
      matchPlan = raw.matchPlan
    }
  }

  if (raw.tacticalStyle !== undefined && raw.tacticalStyle !== null && !isStyleId(raw.tacticalStyle)) {
    return { error: `未知战术风格：${String(raw.tacticalStyle)}` }
  }

  if (raw.tacticalInstructions !== undefined) {
    if (raw.tacticalInstructions === null) {
      tacticalInstructions = undefined
      if (raw.tacticalStyle === undefined || raw.tacticalStyle === null) tacticalStyle = undefined
    } else {
      const check = tryValidateInstructions(raw.tacticalInstructions)
      if (!check.ok) return { error: `战术指令无效：${check.error}` }
      tacticalInstructions = check.value
      tacticalStyle = isStyleId(raw.tacticalStyle) ? raw.tacticalStyle : inferStyleForInstructions(check.value).styleId
      tactics = legacyTacticsFromInstructions(check.value)
    }
  } else if (raw.tacticalStyle !== undefined) {
    if (raw.tacticalStyle === null) {
      tacticalStyle = undefined
      tacticalInstructions = undefined
    } else {
      tacticalStyle = raw.tacticalStyle
      tacticalInstructions = cloneInstructions(styleByRevision(raw.tacticalStyle, 3).instructions)
      tactics = legacyTacticsFromInstructions(tacticalInstructions)
    }
  } else if (isTactics(raw.tactics) && tacticalInstructions) {
    const prevTactics = game.lineup.tactics
    const tacticsChanged = raw.tactics.attack !== prevTactics.attack
      || raw.tactics.passing !== prevTactics.passing
      || raw.tactics.tempo !== prevTactics.tempo
      || raw.tactics.line !== prevTactics.line
      || raw.tactics.press !== prevTactics.press
    if (tacticsChanged) {
      tacticalInstructions = instructionsFromLegacyTactics(raw.tactics, tacticalInstructions)
      tactics = legacyTacticsFromInstructions(tacticalInstructions)
    }
  }

  let backupTactics: BackupTactic[] | undefined = game.lineup.backupTactics?.length
    ? structuredClone(game.lineup.backupTactics)
    : undefined
  let matchPlanRules: MatchPlanRule[] | undefined = game.lineup.matchPlanRules?.length
    ? structuredClone(game.lineup.matchPlanRules)
    : undefined

  if (raw.backupTactics !== undefined) {
    if (raw.backupTactics === null) {
      backupTactics = undefined
    } else {
      const errors = validateBackupTactics(raw.backupTactics)
      if (errors.length) return { error: `备选战术槽无效：${errors.join('；')}` }
      backupTactics = structuredClone(raw.backupTactics as BackupTactic[])
      if (!backupTactics.length) backupTactics = undefined
    }
  }

  if (raw.matchPlanRules !== undefined) {
    if (raw.matchPlanRules === null) {
      matchPlanRules = undefined
    } else {
      const errors = validateMatchPlanRules(raw.matchPlanRules, backupTactics)
      if (errors.length) return { error: `自定义比赛计划无效：${errors.join('；')}` }
      matchPlanRules = structuredClone(raw.matchPlanRules as MatchPlanRule[])
      if (!matchPlanRules.length) matchPlanRules = undefined
    }
  } else if (matchPlanRules?.length) {
    const errors = validateMatchPlanRules(matchPlanRules, backupTactics)
    if (errors.length) return { error: `自定义比赛计划与新备选战术槽不兼容：${errors.join('；')}` }
  }

  let autoShout: boolean | undefined = game.lineup.autoShout
  if (raw.autoShout !== undefined) {
    if (typeof raw.autoShout !== 'boolean') return { error: 'autoShout 必须是布尔值' }
    autoShout = raw.autoShout || undefined
  }

  const rosterIds = new Set(game.roster.map((player) => player.id))
  let setPiecePlan = game.lineup.setPiecePlan ? structuredClone(game.lineup.setPiecePlan) : undefined
  let setPieceRoutines = game.lineup.setPieceRoutines ? structuredClone(game.lineup.setPieceRoutines) : undefined
  if (raw.setPiecePlan !== undefined) {
    if (raw.setPiecePlan === null) {
      setPiecePlan = undefined
    } else {
      if (typeof raw.setPiecePlan !== 'object' || Array.isArray(raw.setPiecePlan)) {
        return { error: 'setPiecePlan 必须是对象或 null' }
      }
      setPiecePlan = sanitizeSetPiecePlan(raw.setPiecePlan, rosterIds)
      if (raw.setPieceRoutines === undefined) {
        setPieceRoutines = migrateSetPiecePlan(setPiecePlan)
      }
    }
  }
  if (raw.setPieceRoutines !== undefined) {
    if (raw.setPieceRoutines === null) {
      setPieceRoutines = migrateSetPiecePlan(setPiecePlan)
    } else {
      const check = validateSetPieceRoutinesStrict(raw.setPieceRoutines, rosterIds)
      if (!check.ok) return { error: check.error }
      setPieceRoutines = check.value
    }
  }

  const next: Lineup = {
    formationId,
    starters,
    bench: raw.bench.map((id) => text(id)).filter(Boolean),
    tactics,
    ...(tacticalStyle ? { tacticalStyle } : {}),
    ...(tacticalInstructions ? { tacticalInstructions } : {}),
    ...(matchPlan ? { matchPlan } : {}),
    ...(backupTactics?.length ? { backupTactics } : {}),
    ...(matchPlanRules?.length ? { matchPlanRules } : {}),
    ...(setPiecePlan ? { setPiecePlan } : {}),
    ...(setPieceRoutines ? { setPieceRoutines } : {}),
    ...(autoShout ? { autoShout: true } : {}),
  }
  if (raw.customPositions !== undefined) {
    if (raw.customPositions !== null) {
      if (typeof raw.customPositions !== 'object' || Array.isArray(raw.customPositions)) {
        return { error: 'customPositions 必须是槽位坐标映射对象' }
      }
      const slotIds = new Set(formation.slots.map((slot) => slot.id))
      for (const [slotId, spotValue] of Object.entries(raw.customPositions as Record<string, unknown>)) {
        if (!slotIds.has(slotId)) return { error: `自定义位置包含不在当前阵型中的槽位：${slotId}` }
        const spot = asRecord(spotValue)
        const x = spot.x
        const y = spot.y
        if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > 1 || y < 0 || y > 1) {
          return { error: `自定义位置坐标无效：${slotId}` }
        }
        const clampedX = Math.round(Math.min(0.79, Math.max(0.02, x)) * 1000) / 1000
        const clampedY = Math.round(Math.min(0.98, Math.max(0.02, y)) * 1000) / 1000
        setSlotPosition(next, slotId, { x: clampedX, y: clampedY })
      }
    }
  } else if (game.lineup.customPositions && game.lineup.formationId === formationId) {
    next.customPositions = structuredClone(game.lineup.customPositions)
  }
  if (raw.slotPositions !== undefined) {
    if (raw.slotPositions !== null) {
      if (typeof raw.slotPositions !== 'object' || Array.isArray(raw.slotPositions)) {
        return { error: 'slotPositions 必须是槽位实况位置映射对象' }
      }
      const slotIds = new Set(formation.slots.map((slot) => slot.id))
      for (const [slotId, posValue] of Object.entries(raw.slotPositions as Record<string, unknown>)) {
        if (!slotIds.has(slotId)) return { error: `边界位置覆盖包含不在当前阵型中的槽位：${slotId}` }
        const mapped = normalizePitchPosition(posValue)
        if (!mapped || !setSlotPitchPosition(next, slotId, mapped, game.roster)) {
          return { error: `槽位 ${slotId} 当前站位不能切换为 ${String(posValue)}` }
        }
      }
    }
  } else if (game.lineup.slotPositions && game.lineup.formationId === formationId) {
    next.slotPositions = { ...game.lineup.slotPositions }
  }
  if (raw.slotPreferences !== undefined) {
    if (raw.slotPreferences !== null) {
      const checked = validateLineupSlotPreferences(raw.slotPreferences, formationId)
      if (!checked.ok) return { error: checked.errors.join('；') }
      if (checked.value) next.slotPreferences = checked.value
    }
  } else if (game.lineup.slotPreferences && game.lineup.formationId === formationId) {
    const cloned = cloneSlotPreferencesMap(game.lineup.slotPreferences)
    if (cloned) next.slotPreferences = cloned
  }
  for (const starter of next.starters) {
    const slot = formation.slots.find((item) => item.id === starter.slotId)
    if (!slot) continue
    const effectivePos = effectiveSlotPosition(next, slot)
    const requested = requestedRoles.get(starter.slotId)
    if (requested && isRoleValidForPitchPosition(requested, effectivePos)) {
      starter.role = requested
    } else if (!isRoleValidForPitchPosition(starter.role, effectivePos)) {
      starter.role = defaultRoleForPitchPosition(effectivePos)
    }
  }
  if (game.lineup.presets?.length) {
    next.presets = structuredClone(game.lineup.presets)
  }
  return { lineup: next }
}

function matchResult(record: NonNullable<ReturnType<typeof finishMatch>>) {
  const duration = record.durationSeconds ?? 600
  const playerSummary = buildMatchPlayerSummaries(record)
  return {
    ...matchSummary(record),
    goalDetails: (record.goalDetails ?? []).map((goal) => ({ ...goal, clock: displayClock(goal.clock, duration) })),
    commentary: (record.commentary ?? []).map((entry) => ({ ...entry, clock: displayClock(entry.clock, duration) })),
    review: buildReview(record),
    assistantDiagnosis: buildAssistantDiagnosis(record),
    highlights: extractMatchHighlights(record),
    playerRatings: playerSummary.players.map((p) => ({
      side: p.side,
      playerId: p.sourceId ?? p.playerId,
      name: p.name,
      ...(p.number !== undefined ? { number: p.number } : {}),
      ...(p.position ? { position: p.position } : {}),
      minutes: p.minutes,
      rating: p.rating ?? null,
      mvp: p.mvp,
      brief: p.briefWithCards,
      goals: p.stats.goals,
      assists: p.stats.assists ?? null,
      shots: p.stats.shots,
      shotsOnTarget: p.stats.shotsOnTarget ?? null,
      passes: p.stats.passes,
      passesCompleted: p.stats.passesCompleted,
      tackles: p.stats.tackles,
      interceptions: p.stats.interceptions,
      saves: p.stats.saves ?? null,
    })),
  }
}

const SEASON_GOALS = Object.keys(SEASON_GOAL_LABELS) as SeasonGoal[]
const SQUAD_ROLES = Object.keys(SQUAD_ROLE_LABELS) as SquadRole[]
const AUTO_TARGET_MAX = MAIN_ATTR_HARD_MAX

/** 谈判时的承诺；不填和手动谈判框的默认值一样（冲击上游 / 常规首发）。 */
function negotiationAnswers(body: Record<string, unknown>): { goal: SeasonGoal; role: SquadRole } | null {
  const goal = body.goal === undefined ? 'promotion' : text(body.goal) as SeasonGoal
  const role = body.role === undefined ? 'first-team' : text(body.role) as SquadRole
  return SEASON_GOALS.includes(goal) && SQUAD_ROLES.includes(role) ? { goal, role } : null
}

function findClubOffer(game: GameState, body: Record<string, unknown>, options: AgentOptions) {
  const teamId = text(body.teamId)
  const playerId = text(body.playerId)
  return aiTransferOffers(game, options.isManaged).find((offer) => offer.team.id === teamId && offer.player.id === playerId)
}

function parseAutoTrainingPatch(game: GameState, playerId: string, body: Record<string, unknown>): Partial<TrainingAutoConfig> | string {
  const player = game.roster.find((item) => item.id === playerId)
  if (!player) return '球员不存在'
  const patch: Partial<TrainingAutoConfig> = {}
  if (body.mode !== undefined) {
    if (body.mode !== 'priority' && body.mode !== 'targets' && body.mode !== 'max') return 'mode 只能是 priority、targets 或 max'
    patch.mode = body.mode
  }
  if (body.resetPriority === true) patch.priority = defaultAutoPriority(player)
  else if (body.priority !== undefined) {
    if (!Array.isArray(body.priority) || body.priority.some((key) => !(ALL_ATTRIBUTES as readonly unknown[]).includes(key))) return 'priority 必须是属性英文名数组'
    patch.priority = [...new Set(body.priority as AttrKey[])]
  }
  if (body.targets !== undefined) {
    const raw = asRecord(body.targets)
    const targets: Partial<Record<AttrKey, number>> = { ...autoTrainingConfig(game, playerId).targets }
    for (const [key, value] of Object.entries(raw)) {
      if (!(ALL_ATTRIBUTES as readonly string[]).includes(key) || typeof value !== 'number' || !Number.isFinite(value)) return `无效的目标属性：${key}`
      targets[key as AttrKey] = Math.round(Math.max(0, Math.min(AUTO_TARGET_MAX, value)))
    }
    patch.targets = targets
  }
  if (body.targetCa !== undefined) {
    if (body.targetCa === null || body.targetCa === 0) {
      patch.targetCa = undefined
    } else if (typeof body.targetCa !== 'number' || !Number.isFinite(body.targetCa) || body.targetCa < 1 || body.targetCa > 2000) {
      return 'targetCa 必须是 1–2000 的整数，或传 null / 0 取消上限'
    } else {
      patch.targetCa = Math.round(body.targetCa)
    }
  }
  return patch
}

function findRecord(game: GameState, id: string) {
  return [...game.matchHistory, ...game.challengeHistory].find((record) => record.id === id)
}

export function normalizeClassicCupActionBody(
  cup: Parameters<typeof applyClassicCupAction>[0],
  coachId: string,
  rawBody: Record<string, unknown>,
): { payload?: unknown; error?: string } {
  const cupAction = text(rawBody.cupAction || rawBody.subAction)
  const own = classicEntryOf(cup, coachId)
  const expected = typeof rawBody.expected === 'number' && Number.isSafeInteger(rawBody.expected)
    ? rawBody.expected
    : own?.lineage
  if (cupAction === 'enroll') {
    const templateId = text(rawBody.templateId)
    if (!templateId) return { error: '报名经典国家队杯需要提供 templateId（bra/ita/chn/esp/por/arg/eng/ger）' }
    return { payload: { action: 'enroll', templateId, ...(expected !== undefined ? { expected } : {}) } }
  }
  if (cupAction === 'lineup') {
    if (!own) return { error: '请先报名经典国家队杯再调整阵容' }
    const rawLineup = asRecord(rawBody.lineup)
    const formationId = text(rawLineup.formationId) as FormationId
    const formation = FORMATIONS[formationId]
    if (!formation || !Array.isArray(rawLineup.starters) || !Array.isArray(rawLineup.bench)) {
      return { error: '阵容无效：需要合法 formationId、11 名 starters 与 bench' }
    }
    const starters = rawLineup.starters.map((entry) => {
      const s = asRecord(entry)
      const slotId = text(s.slotId)
      const playerId = text(s.playerId)
      const slot = formation.slots.find((item) => item.id === slotId)
      const rawRole = text(s.role) as RoleId
      const role = slot && Object.hasOwn(ROLES, rawRole) && ROLES[rawRole]?.position === slot.position
        ? rawRole
        : (slot?.defaultRole ?? rawRole)
      return { slotId, playerId, role }
    })
    const lineup = { ...rawLineup, formationId, starters }
    return {
      payload: {
        action: 'lineup',
        expected: expected ?? own.lineage,
        lineup,
        ...(rawBody.autoSubs !== undefined ? { autoSubs: rawBody.autoSubs } : {}),
      },
    }
  }
  return { error: 'cupAction 只能是 enroll 或 lineup（单机可传 play_round）' }
}

export function applyAgentAction(game: GameState, rawBody: unknown, now = Date.now(), options: AgentOptions = {}): AgentOutcome {
  const rawAction = (rawBody as { action?: unknown } | null)?.action
  if ((rawAction === 'auto_lineup' || rawAction === 'set_lineup' || rawAction === 'apply_lineup_preset' || rawAction === 'set_auto_subs' || rawAction === 'set_auto_shout' || rawAction === 'set_set_pieces') && lineupLockState(game, now).locked) {
    return { ok: false, error: '阵容已锁定：开赛前 30 分钟内不能修改，比赛由服务器自动结算' }
  }
  const body = asRecord(rawBody)
  const action = text(body.action)
  switch (action) {
    case 'youth_action': return applyYouthAction(game, body.youth, now)
    case 'get_player': {
      const player = game.roster.find((item) => item.id === text(body.playerId))
      const intel = options.chiefScoutIntel ? options.chiefScoutIntel() : resolveChiefScoutIntel(game)
      return player ? { ok: true, result: playerDetailView(player, game, now, intel) } : { ok: false, error: '球员不存在' }
    }
    case 'get_world_club': {
      const clubId = text(body.clubId || body.teamId)
      if (!clubId) return { ok: false, error: '请提供 clubId' }
      const world = game.world
      if (!world) {
        const local = game.aiTeams.find((team) => team.id === clubId)
        if (!local) return { ok: false, error: '找不到这支球队' }
        return { ok: true, result: { id: local.id, name: local.name, formationId: local.formationId, players: local.players.map((p) => playerView(p, game, now)) } }
      }
      const club = world.clubs.find((item) => item.id === clubId || item.squadKey === clubId)
      if (!club) return { ok: false, error: '找不到这支球队' }
      if (club.id === 'player') {
        return { ok: true, result: { id: club.squadKey ?? club.id, name: game.clubName, tier: club.tier, conference: club.conference, formationId: game.lineup.formationId, players: game.roster.map((p) => playerView(p, game, now)) } }
      }
      const team = options.teamsById?.()?.[club.id]
        ?? game.aiTeams.find((item) => item.id === club.id)
        ?? buildOwnerlessTeams(world, game.seed, game.aiClubs)[club.id]
      if (!team) return { ok: false, error: '找不到该球队名单' }
      const seasonIdx = world.seasonIndex ?? game.season.index
      const aiState = game.aiClubs?.[club.id]
      const tycoon = isTycoonActive(aiState, seasonIdx) ? aiState?.tycoon : undefined
      const derby = resolveDerbyInfo(game, club.id)
      return {
        ok: true,
        result: {
          id: club.id, name: club.name, tier: club.tier, conference: club.conference, formationId: team.formationId,
          ...(tycoon ? { tycoon: { ...tycoon } } : {}),
          ...(derby ? { derby } : {}),
          players: team.players.map((p) => playerView(p, game, now)),
        },
      }
    }
    case 'select_style_imprint': {
      const playerId = text(body.playerId)
      const imprintId = text(body.imprintId || body.id)
      if (!playerId) return { ok: false, error: '请提供 playerId' }
      if (!imprintId) return { ok: false, error: '请提供风格烙印 ID（imprintId）' }
      const outcome = selectStyleImprint(game, playerId, imprintId, lineupLockState(game, now).locked)
      if (!outcome.ok) return outcome
      const player = game.roster.find((item) => item.id === playerId)!
      return { ok: true, result: { changed: outcome.changed, playerId, styleImprint: styleImprintView(player) } }
    }
    case 'set_set_pieces': {
      const hasInput = body.reset === true
        || body.setPieceRoutines !== undefined
        || body.setPiecePlan !== undefined
        || body.penalties !== undefined
      if (!hasInput) return { ok: false, error: '请提供 setPieceRoutines、setPiecePlan、penalties 或 reset=true' }
      const rosterIds = new Set(game.roster.map((player) => player.id))
      const next = structuredClone(game.lineup)
      if (body.reset === true) {
        delete next.setPiecePlan
        next.setPieceRoutines = defaultSetPieceRoutines()
      } else {
        if (body.setPiecePlan !== undefined) {
          if (body.setPiecePlan === null) {
            delete next.setPiecePlan
          } else {
            if (typeof body.setPiecePlan !== 'object' || Array.isArray(body.setPiecePlan)) {
              return { ok: false, error: 'setPiecePlan 必须是对象或 null' }
            }
            const sanitized = sanitizeSetPiecePlan(body.setPiecePlan, rosterIds)
            if (sanitized) next.setPiecePlan = sanitized
            else delete next.setPiecePlan
            if (body.setPieceRoutines === undefined) {
              next.setPieceRoutines = migrateSetPiecePlan(sanitized)
            }
          }
        }
        if (body.setPieceRoutines !== undefined) {
          if (body.setPieceRoutines === null) {
            next.setPieceRoutines = migrateSetPiecePlan(next.setPiecePlan)
          } else {
            const check = validateSetPieceRoutinesStrict(body.setPieceRoutines, rosterIds)
            if (!check.ok) return { ok: false, error: check.error }
            next.setPieceRoutines = check.value
          }
        }
        if (body.penalties !== undefined) {
          const routines: SetPieceRoutines = routinesForLineup(next)
          if (body.penalties === null) {
            routines.penalties = { shootoutOrder: [] }
            if (next.setPiecePlan) delete next.setPiecePlan.penalties
          } else {
            if (typeof body.penalties !== 'object' || Array.isArray(body.penalties)) {
              return { ok: false, error: 'penalties 必须是对象或 null' }
            }
            const sanitizedPen = sanitizeSetPiecePlan({ penalties: body.penalties }, rosterIds)?.penalties
            routines.penalties = sanitizedPen ?? { shootoutOrder: [] }
            if (next.setPiecePlan) {
              if (sanitizedPen) next.setPiecePlan.penalties = structuredClone(sanitizedPen)
              else delete next.setPiecePlan.penalties
            }
          }
          next.setPieceRoutines = routines
        }
      }
      const saved = setLineup(game, next, game.autoSubs ?? emptyAutoSubs())
      return saved.ok
        ? { ok: true, result: { setPieceRoutines: routinesForLineup(game.lineup), setPiecePlan: game.lineup.setPiecePlan ?? null } }
        : { ok: false, error: saved.errors.join('；') }
    }
    case 'get_player_satisfaction': {
      const playerId = text(body.playerId)
      if (!playerId || !game.roster.some((player) => player.id === playerId)) {
        return { ok: false, error: '该球员不在你的阵容中' }
      }
      ensureSatisfaction(game)
      const detail = satisfactionFullView(game, playerId)
      return detail ? { ok: true, result: detail } : { ok: false, error: '未找到球员满意度状态' }
    }
    case 'resolve_satisfaction_dialogue': {
      const playerId = text(body.playerId)
      const choice = text(body.choice)
      const choices = ['explain', 'promise-playing-time', 'promise-release', 'renew', 'lower-role', 'hard-reject'] as const
      if (!playerId || !game.roster.some((player) => player.id === playerId)) {
        return { ok: false, error: '该球员不在你的阵容中' }
      }
      if (!choices.includes(choice as typeof choices[number])) {
        return { ok: false, error: 'choice 只能是 explain / promise-playing-time / promise-release / renew / lower-role / hard-reject' }
      }
      ensureSatisfaction(game)
      if (typeof body.membershipId === 'string' && game.satisfaction?.[playerId]?.membershipId !== body.membershipId) {
        return { ok: false, error: '球员效力状态已变化，请重新查询满意度后操作' }
      }
      const newRole = body.newRole === 'star' || body.newRole === 'rotation' || body.newRole === 'first-team' || body.newRole === 'prospect'
        ? body.newRole
        : undefined
      if (body.newRole !== undefined && !newRole) {
        return { ok: false, error: 'newRole 只能是 star / first-team / rotation / prospect' }
      }
      const res = applySatisfactionDialogueAction(game, {
        playerId,
        choice: choice as typeof choices[number],
        ...(typeof body.concernId === 'string' && body.concernId ? { concernId: body.concernId } : {}),
        ...(typeof body.askingPrice === 'number' && Number.isFinite(body.askingPrice) ? { askingPrice: Math.round(body.askingPrice) } : {}),
        ...(newRole ? { newRole } : {}),
      })
      return res.ok
        ? { ok: true, result: { ...res, satisfaction: satisfactionFullView(game, playerId) } }
        : { ok: false, error: res.message ?? res.error ?? '满意度沟通失败' }
    }
    case 'get_classic_cup': {
      if (game.season.index < CLASSIC_CUP_MIN_SEASON) {
        return { ok: false, error: '本赛季尚未开放 02 经典国家队杯（第 5 赛季起开放）' }
      }
      const cup = ensureOfflineClassicCup(game)
      if (!cup) return { ok: false, error: '本赛季未开放经典国家队杯' }
      return { ok: true, result: projectClassicCup(cup, LOCAL_CLASSIC_COACH, now, { clubNameOf: (id) => (id === LOCAL_CLASSIC_COACH ? game.clubName : undefined) }) }
    }
    case 'classic_cup_action': {
      if (game.season.index < CLASSIC_CUP_MIN_SEASON) {
        return { ok: false, error: '本赛季尚未开放 02 经典国家队杯（第 5 赛季起开放）' }
      }
      const cup = ensureOfflineClassicCup(game)
      if (!cup) return { ok: false, error: '本赛季未开放经典国家队杯' }
      const clubNameOf = (id: string) => (id === LOCAL_CLASSIC_COACH ? game.clubName : undefined)
      if (text(body.cupAction || body.subAction) === 'play_round') {
        const played = playDueOfflineClassicRound(game, now)
        return played.ok ? { ok: true, result: projectClassicCup(cup, LOCAL_CLASSIC_COACH, now, { clubNameOf }) } : played
      }
      const normalized = normalizeClassicCupActionBody(cup, LOCAL_CLASSIC_COACH, body)
      if (!normalized.payload) return { ok: false, error: normalized.error ?? '经典国家队杯操作无效' }
      const outcome = applyClassicCupAction(cup, LOCAL_CLASSIC_COACH, normalized.payload, now)
      return outcome.ok ? { ok: true, result: projectClassicCup(cup, LOCAL_CLASSIC_COACH, now, { clubNameOf }) } : outcome
    }
    case 'save_training_book_preset': {
      const id = body.id === undefined || body.id === null ? null : Number(body.id)
      if (id !== null && (!Number.isSafeInteger(id) || id < 1 || id > MAX_TRAINING_BOOK_PRESETS)) {
        return { ok: false, error: `方案 id 须为 1–${MAX_TRAINING_BOOK_PRESETS} 的整数或省略` }
      }
      const name = text(body.name)
      if (!name.trim() || name.trim().length > TRAINING_BOOK_PRESET_NAME_LIMIT) {
        return { ok: false, error: `方案名称需为 1–${TRAINING_BOOK_PRESET_NAME_LIMIT} 字` }
      }
      if (!Array.isArray(body.bookIds) || body.bookIds.some((item) => typeof item !== 'string')) {
        return { ok: false, error: 'bookIds 必须是技能书 ID 数组（如 ["lg_drill_master"]）' }
      }
      const stored = storeTrainingBookPreset(game, id, name, body.bookIds as SkillBookId[])
      if (!stored.preset) return { ok: false, error: stored.error ?? '无法保存技能书方案' }
      return { ok: true, result: { preset: stored.preset, presets: trainingBookPresets(game) } }
    }
    case 'delete_training_book_preset': {
      const id = Number(body.id)
      if (!Number.isSafeInteger(id) || id < 1) return { ok: false, error: '请提供有效的技能书方案 id' }
      const exists = trainingBookPresets(game).some((preset) => preset.id === id)
      if (!exists) return { ok: false, error: '技能书方案不存在' }
      removeTrainingBookPreset(game, id)
      return { ok: true, result: { deleted: true, id, presets: trainingBookPresets(game) } }
    }
    case 'apply_training_book_preset': {
      const playerId = text(body.playerId)
      const presetId = Number(body.presetId)
      if (!playerId) return { ok: false, error: '请提供 playerId' }
      if (!Number.isSafeInteger(presetId) || presetId < 1) return { ok: false, error: '请提供有效的 presetId' }
      const res = applyTrainingBookPreset(game, playerId, presetId)
      return res.ok ? { ok: true, result: { playerId, bookKeys: trainingBookLoadout(game, playerId) } } : res
    }
    case 'set_batch_training_books': {
      const eligible = eligibleBatchPlayers(game)
      const targetIds = body.playerIds === undefined
        ? eligible.map((player) => player.id)
        : Array.isArray(body.playerIds) && body.playerIds.every((id) => typeof id === 'string')
          ? (body.playerIds as string[])
          : null
      if (!targetIds) return { ok: false, error: 'playerIds 必须是球员 ID 数组或省略（全队可培养球员）' }
      if (body.presetId !== undefined && body.presetId !== null) {
        const presetId = Number(body.presetId)
        if (!Number.isSafeInteger(presetId) || presetId < 1) return { ok: false, error: 'presetId 必须是正整数' }
        const res = applyBatchTrainingBookPreset(game, targetIds, presetId, false)
        return res.ok ? { ok: true, result: res } : res
      }
      if (!Array.isArray(body.bookKeys) || body.bookKeys.some((key) => typeof key !== 'string')) {
        return { ok: false, error: '请提供 bookKeys（技能书 key 数组，空数组表示清空）或 presetId' }
      }
      const res = applyBatchTrainingBooks(game, targetIds, body.bookKeys as string[], false)
      return { ok: true, result: res }
    }
    case 'start_next_season': {
      const result = startNextSeasonAction(game, now)
      return { ...result, result }
    }
    case 'set_training_books': {
      if (!Array.isArray(body.bookKeys) || body.bookKeys.some((key) => typeof key !== 'string')) return { ok: false, error: 'bookKeys 必须是技能书 key 数组' }
      const result = setTrainingBookLoadout(game, text(body.playerId), body.bookKeys as string[])
      return { ...result, result }
    }
    case 'buy_shop_book': {
      const skillId = text(body.skillId)
      if (!skillId) return { ok: false, error: 'skillId 不能为空' }
      const result = buyShopBook(game, skillId)
      return result.ok ? { ok: true, result } : result
    }
    case 'buy_shop_item': {
      const itemId = text(body.itemId)
      if (!itemId) return { ok: false, error: 'itemId 不能为空' }
      const result = buyShopItem(game, itemId)
      return result.ok ? { ok: true, result } : result
    }
    case 'heal_minor_injury': {
      const playerId = text(body.playerId)
      if (!playerId) return { ok: false, error: 'playerId 不能为空' }
      const result = healMinorInjury(game, playerId, now, lineupLockState(game, now).locked)
      return result.ok ? { ok: true, result } : result
    }
    case 'use_pro_medical_team': {
      const playerId = text(body.playerId)
      if (!playerId) return { ok: false, error: 'playerId 不能为空' }
      const result = useProMedicalTeam(game, playerId, now, lineupLockState(game, now).locked)
      return result.ok ? { ok: true, result } : result
    }
    case 'set_shirt_numbers': {
      const normalized = Array.isArray(body.numbers)
        ? body.numbers
        : body.numbers && typeof body.numbers === 'object'
          ? Object.entries(body.numbers as Record<string, unknown>).map(([playerId, number]) => ({ playerId, number }))
          : body.numbers
      const result = setShirtNumbers(game, normalized)
      return result.ok ? { ok: true, result } : result
    }
    case 'equip_club_cosmetics': {
      const payload = body.cosmetics && typeof body.cosmetics === 'object' && !Array.isArray(body.cosmetics)
        ? body.cosmetics
        : body
      const result = equipClubCosmetics(game, payload)
      return result.ok ? { ok: true, result: { equipped: publicClubCosmetics(game.cosmetics) } } : result
    }
    case 'set_player_display_position': {
      const playerId = text(body.playerId)
      if (!playerId) return { ok: false, error: 'playerId 不能为空' }
      const position = body.position === undefined ? null : body.position
      const result = setPlayerDisplayPosition(game, playerId, position)
      return result.ok ? { ok: true, result: { playerId, displayPosition: game.playerDisplayPositions?.[playerId] ?? null } } : result
    }
    case 'season_event_action': {
      const payload = body.event && typeof body.event === 'object' && !Array.isArray(body.event)
        ? body.event
        : undefined
      const result = applySeasonEventAction(game, payload, now)
      if (!result.ok) return result
      const eventAction = typeof (payload as { action?: unknown } | undefined)?.action === 'string'
        ? (payload as { action: string }).action
        : ''
      if (eventAction.startsWith('brawl_')) {
        return {
          ok: true,
          result: {
            ok: true,
            mutationBrawl: publicMutationBrawlView(game.seasonEvents?.mutationBrawl),
            ...('rewards' in result ? { rewards: result.rewards } : {}),
            ...('roundRecord' in result ? { roundRecord: result.roundRecord } : {}),
            ...('periodFinished' in result ? { periodFinished: result.periodFinished } : {}),
            ...('bookId' in result ? { bookId: result.bookId } : {}),
            ...('shopPointsFallback' in result ? { shopPointsFallback: result.shopPointsFallback } : {}),
          },
        }
      }
      return { ok: true, result }
    }
    case 'get_pitch_cards_catalog': {
      return {
        ok: true,
        result: {
          deckSize: PITCH_CARDS_DECK_SIZE,
          packRates: PITCH_CARD_PACK_RATES,
          craftCost: PITCH_CARD_DUST_CRAFT_COST,
          dustRefund: PITCH_CARD_DUST_REFUND,
          coachStyles: COACH_STYLE_LABELS,
          cards: Object.values(PITCH_CARDS).map((c) => ({
            id: c.id,
            name: c.name,
            type: c.type,
            ...(c.pos ? { pos: c.pos } : {}),
            rarity: c.rarity,
            cost: c.cost,
            power: c.power,
            effect: c.effect,
            desc: c.desc,
            collectible: c.collectible !== false,
            maxCopies: maxCopiesForCard(c),
            craftCost: PITCH_CARD_DUST_CRAFT_COST[c.rarity],
            dustRefund: PITCH_CARD_DUST_REFUND[c.rarity],
          })),
        },
      }
    }
    case 'get_pitch_cards_leaderboard': {
      const pc = game.seasonEvents?.seasonIndex === game.season.index ? game.seasonEvents.pitchCards : undefined
      return {
        ok: true,
        result: buildPitchCardLeaderboard({
          seasonIndex: game.season.index,
          updatedAt: now,
          rows: [{
            accountId: options.accountId ?? 'local',
            ...(options.clubId?.() ? { clubId: options.clubId() } : {}),
            clubName: game.clubName || '我的俱乐部',
            ...(game.season.tier ? { clubTier: game.season.tier } : {}),
            mmr: pc && Number.isFinite(pc.mmr) ? Math.round(pc.mmr) : PITCH_CARDS_INITIAL_MMR,
            peakMmr: pc && Number.isFinite(pc.peakMmr) ? Math.round(pc.peakMmr) : PITCH_CARDS_INITIAL_MMR,
            ...(pc && currentPitchCardTier(pc) ? { ladderTier: currentPitchCardTier(pc) } : {}),
            wins: pc ? Math.max(0, Math.floor(pc.wins ?? 0)) : 0,
            losses: pc ? Math.max(0, Math.floor(pc.losses ?? 0)) : 0,
            rankedGames: pc ? Math.max(0, Math.floor(pc.rankedGames ?? 0)) : 0,
            streak: pc ? Math.floor(pc.streak ?? 0) : 0,
            defenseWins: pc ? Math.max(0, Math.floor(pc.defenseReport?.wins ?? 0)) : 0,
            defenseLosses: pc ? Math.max(0, Math.floor(pc.defenseReport?.losses ?? 0)) : 0,
            ...(pc?.deckName ? { deckName: pc.deckName } : {}),
            ...(pc?.coachStyle ? { coachStyle: pc.coachStyle } : {}),
            isSelf: true,
          }],
        }),
      }
    }
    case 'get_match_predictions': {
      const seasonIndex = game.world?.seasonIndex ?? game.season.index
      const slates = isMatchPredictionUnlocked(seasonIndex) ? ensureOfflinePredictionSlates(game, now) : []
      return {
        ok: true,
        result: {
          ...matchPredictionSummaryView(game),
          slates,
          tickets: ensurePlayerPredictions(game).tickets.slice(-16),
          leaderboard: null,
        },
      }
    }
    case 'submit_match_prediction': {
      const slateId = text(body.slateId)
      if (!slateId) return { ok: false, error: '请提供 slateId' }
      const picks = Array.isArray(body.picks) ? (body.picks as PlayerPredictionPick[]) : []
      const slates = ensureOfflinePredictionSlates(game, now)
      const slate = slates.find((s) => s.slateId === slateId)
      if (!slate) return { ok: false, error: '未找到对应期次的赛事预测题目，请先调用 get_match_predictions 刷新' }
      const outcome = validateAndSubmitPredictionTicket(game, slate, picks, now)
      return outcome.ok
        ? { ok: true, result: { ok: true, ticket: outcome.ticket, deltaGold: outcome.deltaGold } }
        : { ok: false, error: outcome.error }
    }
    case 'club_staff_action': {
      const staffAction = text(body.staffAction || body.op)
      if (staffAction === 'hire') {
        const candidateId = text(body.candidateId)
        if (!candidateId) return { ok: false, error: '请提供 candidateId' }
        ensureStaffMarket(game)
        const outcome = hireClubStaff(game, candidateId)
        return outcome.ok ? { ok: true, result: outcome } : outcome
      }
      if (staffAction === 'renew') {
        if (!isStaffRoleId(body.role)) return { ok: false, error: '无效的教练组席位 role' }
        const outcome = renewClubStaff(game, body.role)
        return outcome.ok ? { ok: true, result: outcome } : outcome
      }
      if (staffAction === 'dismiss') {
        if (!isStaffRoleId(body.role)) return { ok: false, error: '无效的教练组席位 role' }
        const outcome = dismissClubStaff(game, body.role)
        return outcome.ok ? { ok: true, result: outcome } : outcome
      }
      return { ok: false, error: 'staffAction 仅支持 hire / renew / dismiss' }
    }
    case 'sponsor_bounty_action': {
      const bountyAction = text(body.bountyAction || body.op)
      if (bountyAction === 'accept') {
        const offerId = text(body.offerId)
        if (!offerId) return { ok: false, error: '请提供 offerId' }
        ensureSponsorBountyOffers(game)
        const outcome = acceptSponsorBounty(game, offerId)
        return outcome.ok ? { ok: true, result: outcome } : outcome
      }
      if (bountyAction === 'decline') {
        const outcome = declineSponsorBounty(game)
        return { ok: true, result: outcome }
      }
      return { ok: false, error: 'bountyAction 仅支持 accept / decline' }
    }
    case 'set_youth_scout_region': {
      if (!isYouthScoutRegionId(body.region)) return { ok: false, error: '无效的青训球探大区 region' }
      const outcome = setYouthScoutRegion(game, body.region)
      return outcome.ok ? { ok: true, result: outcome } : outcome
    }
    case 'claim_achievement': {
      const id = text(body.id)
      const result = body.all === true || !id ? claimAllAchievements(game, now) : claimAchievement(game, id, now)
      return result.ok ? { ok: true, result } : result
    }
    case 'start_training': {
      // 省略 bookKeys 时使用该球员已保存的配置。
      if (body.bookKeys !== undefined && (!Array.isArray(body.bookKeys) || body.bookKeys.some((key) => typeof key !== 'string'))) return { ok: false, error: 'bookKeys 必须是技能书 key 数组' }
      const points = body.points === undefined ? 0 : body.points
      if (typeof points !== 'number' || !Number.isSafeInteger(points) || !TRAINING_POINT_TIERS.some(tier => tier.points === points)) return { ok: false, error: 'points 只能是 0、10、20 或 30' }
      const result = startTrainingWithSupport(game, text(body.playerId), undefined, body.bookKeys as string[] | undefined, points)
      return { ...result, result: result.ok ? { ok: true, pointsSpent: points, trainingPoints: game.trainingPoints ?? 0 } : result }
    }
    case 'run_batch_training': return runAgentBatchTraining(game, body, now)
    case 'recycle_cards': {
      if (!Array.isArray(body.cardIds) || body.cardIds.some(id => typeof id !== 'string')) return { ok: false, error: 'cardIds 必须是球员卡 ID 数组' }
      const result = recycleAgentCards(game, body.cardIds as string[])
      return result.ok ? { ok: true, result: { ...result, trainingPoints: game.trainingPoints ?? 0 } } : result
    }
    case 'lock_card': {
      if (typeof body.locked !== 'boolean') return { ok: false, error: 'locked 必须是布尔值' }
      const result = setCardRecycleLock(game, text(body.cardId), body.locked)
      return { ...result, result }
    }
    case 'rename_card': {
      if (typeof body.name !== 'string') return { ok: false, error: 'name 必须是字符串' }
      const result = renameCard(game, text(body.cardId), body.name)
      return { ...result, result }
    }
    case 'start_scouting': {
      const resolved = scoutTarget(game, options, body)
      if (!resolved.player || !resolved.target) return { ok: false, error: resolved.error ?? '球探目标无效' }
      if (game.roster.some(item => item.id === resolved.player!.id)) return { ok: false, error: '不能考察本队球员' }
      const result = startScouting(game, resolved.player, resolved.target, body.level, now)
      if (!result.ok || !result.report) return { ok: false, error: result.error ?? '无法发起球探考察' }
      const report = scoutReportView(visibleScoutReports(game, now, options.resolveScoutPlayer).find(item => item.id === result.report!.id)!, game, now)
      return { ok: true, result: { report, trainingPoints: game.trainingPoints ?? 0, balance: economyOf(game).balance } }
    }
    case 'get_scout_reports': {
      const reports = visibleScoutReports(game, now, options.resolveScoutPlayer)
      const expeditions = visibleScoutExpeditions(game, now, options.resolveScoutPlayer)
      const refsBundle = scoutingReferencesFor(game, reports, expeditions)
      return {
        ok: true,
        result: {
          levels: SCOUT_LEVELS.map((item) => ({ ...item, effectiveFee: effectiveScoutFee(game, item.fee) })),
          maxReports: MAX_SCOUT_REPORTS,
          expeditionLevels: SCOUT_EXPEDITION_LEVELS.map((item) => ({ ...item, effectiveFee: effectiveScoutFee(game, item.fee) })),
          expeditionQuota: scoutExpeditionQuota(game, now),
          reports: reports.map(report => scoutReportView(report, game, now, refsBundle)),
          expeditions: expeditions.map(exp => scoutExpeditionView(exp, game, now, refsBundle)),
        },
      }
    }
    case 'delete_scout_report': {
      const result = deleteScoutReport(game, body.reportId, now)
      if (!result.ok) return result
      const reports = visibleScoutReports(game, now, options.resolveScoutPlayer)
      const refsBundle = scoutingReferencesFor(game, reports, [])
      return { ok: true, result: { ...result, reports: reports.map(report => scoutReportView(report, game, now, refsBundle)) } }
    }
    case 'start_scout_expedition': {
      const offMarketPool = [
        ...game.freeStars.filter((p) => !isLocalFreeAgentAvailable(game, p, now)),
        ...(game.reserveStars ?? []),
      ]
      const result = startScoutExpedition(game, offMarketPool, body.position ?? 'ALL', body.level, now)
      if (!result.ok || !result.expedition) return { ok: false, error: result.error ?? '无法发起球探外派' }
      const visible = scoutExpeditionView(visibleScoutExpeditions(game, now, options.resolveScoutPlayer).find((item) => item.id === result.expedition!.id)!, game, now)
      return { ok: true, result: { expedition: visible, expeditionQuota: scoutExpeditionQuota(game, now), balance: economyOf(game).balance } }
    }
    case 'launch_scout_expedition_auction': {
      const checked = validateScoutExpeditionLaunch(game, body.expeditionId, body.playerId, now)
      if (!checked.ok) return checked
      const targetId = checked.candidate.playerId
      let target = game.freeStars.find((p) => p.id === targetId)
      let fromReserve = false
      if (!target) {
        const reserve = (game.reserveStars ?? []).find((p) => p.id === targetId)
        if (reserve) {
          target = untrainedPlayer(reserve)
          fromReserve = true
        }
      }
      if (!target) return { ok: false, error: `${checked.candidate.playerName} 已离开候选池` }
      const prevReleased = target.releasedToMarket
      target.releasedToMarket = true
      if (fromReserve) game.freeStars.push(target)
      const signed = buyFreeAgent(game, targetId)
      if (!signed.ok) {
        if (fromReserve) game.freeStars.pop()
        else if (prevReleased === undefined) delete target.releasedToMarket
        else target.releasedToMarket = prevReleased
        return signed
      }
      if (fromReserve) game.reserveStars = (game.reserveStars ?? []).filter((p) => p.id !== targetId)
      checked.candidate.launchedAt = now
      return { ok: true, result: { signed: true, playerId: targetId, playerName: checked.candidate.playerName } }
    }
    case 'delete_scout_expedition': {
      const result = deleteScoutExpedition(game, body.expeditionId, now)
      if (!result.ok) return result
      const expeditions = visibleScoutExpeditions(game, now, options.resolveScoutPlayer)
      const refsBundle = scoutingReferencesFor(game, [], expeditions)
      return { ok: true, result: { ...result, expeditions: expeditions.map(exp => scoutExpeditionView(exp, game, now, refsBundle)) } }
    }
    case 'preview_training': {
      const playerId = text(body.playerId)
      const request = parseTrainingRequest(body.request)
      if (!request) return { ok: false, error: '无效的训练请求；请检查 kind、参数及 teammateIds' }
      const preview = previewTraining(game, playerId, request)
      if (preview.error || !preview.plan) return { ok: false, error: preview.error ?? '无法预览训练' }
      const session = game.training[playerId]
      if (!session) return { ok: false, error: '没有进行中的培养' }
      return { ok: true, result: { request, plan: { ...preview.plan, gains: visibleGains(preview.plan.gains, session.candidate.positions.GK > 0) }, valid: true } }
    }
    case 'training_action': {
      const request = parseTrainingRequest(body.request)
      if (!request) return { ok: false, error: '无效的训练请求；请检查 kind、参数及 teammateIds' }
      const playerId = text(body.playerId)
      const result = trainingAction(game, playerId, request, now)
      const session = game.training[playerId]
      // Group results may contain unfiltered events or hidden gains; expose only the primary result.
      const visible = { ok: result.ok, error: result.error, completed: result.completed, event: result.event && session ? eventView(session, result.event) : null, exchange: result.exchange }
      return { ...visible, result: visible }
    }
    case 'training_event_choice': {
      const playerId = text(body.playerId)
      const session = game.training[playerId]
      const pending = session?.pendingEventId ? eventForSession(session, session.pendingEventId) : undefined
      const event = pending && session ? eventView(session, pending) : undefined
      const replaceSkill = typeof body.replaceSkill === 'string' ? body.replaceSkill as SkillId : undefined
      const result = trainingEventChoice(game, playerId, text(body.optionId), replaceSkill)
      const option = event?.options.find(item => item.id === result.option?.id)
      const visible = { ...result, event, option, gains: result.gains && visibleGains(result.gains, (session?.candidate.positions.GK ?? 0) > 0) }
      return { ...visible, result: visible }
    }
    case 'confirm_training': {
      const { ok, error, replacedName } = confirmTraining(game, text(body.playerId))
      return ok ? { ok, result: { ok, replacedName } } : { ok, error }
    }
    case 'discard_training': {
      const result = discardTraining(game, text(body.playerId))
      return { ...result, result }
    }
    case 'keep_training': {
      const result = keepTraining(game, text(body.playerId))
      return { ...result, result }
    }
    case 'equip_card': {
      const result = equipPlayerCard(game, text(body.playerId), body.cardId === null ? null : text(body.cardId))
      return { ...result, result }
    }
    case 'delete_card': {
      const result = removePlayerCard(game, text(body.cardId))
      return { ...result, result }
    }
    case 'upgrade_facility': {
      const id = text(body.facilityId)
      if (!Object.hasOwn(FACILITIES, id)) return { ok: false, error: '无效的设施' }
      const result = upgradeFacility(game, id as FacilityId)
      return result.ok ? { ok: true, result } : result
    }
    case 'upgrade_position_complex': {
      const wing = text(body.wing)
      if (!isPositionFacilityId(wing)) {
        const supported = availablePositionWings(game.season.index).join(' / ') || 'st / cb / cm / w / gk'
        return { ok: false, error: `无效的专项训练场馆（支持 ${supported}）` }
      }
      settlePositionComplex(game.economy, now)
      const result = startPositionWingUpgrade(game, wing, now, rosterWageBill(game.roster))
      return result.ok ? { ok: true, result: { ...result, positionComplex: economyView(game, now).positionComplex } } : result
    }
    case 'unlock_position_builder': {
      const result = unlockPositionBuilder(game, rosterWageBill(game.roster))
      return result.ok ? { ok: true, result: { ...result, positionComplex: economyView(game, now).positionComplex } } : result
    }
    case 'set_chemistry_locks': {
      const playerId = text(body.playerId)
      const rosterIds = new Set(game.roster.map((p) => p.id))
      if (!playerId || !rosterIds.has(playerId)) return { ok: false, error: '找不到该本队球员' }
      const current = [...(game.chemistryLocks?.[playerId] ?? [])]
      let next: string[]
      if (Array.isArray(body.partnerIds)) {
        if (body.partnerIds.some((id) => typeof id !== 'string')) return { ok: false, error: 'partnerIds 必须是球员 ID 数组' }
        const dedup: string[] = []
        for (const rawId of body.partnerIds as string[]) {
          const id = rawId.trim()
          if (!id || id === playerId || !rosterIds.has(id)) return { ok: false, error: `无效的默契搭档：${rawId}` }
          if (!dedup.includes(id)) dedup.push(id)
        }
        if (dedup.length > CHEMISTRY_MAX_ACTIVE_BONDS) {
          return { ok: false, error: `每名球员最多手动锁定 ${CHEMISTRY_MAX_ACTIVE_BONDS} 个默契搭档` }
        }
        next = dedup
      } else {
        const partnerId = text(body.partnerId)
        if (!partnerId || partnerId === playerId || !rosterIds.has(partnerId)) return { ok: false, error: '无效的默契搭档' }
        const wantLocked = typeof body.locked === 'boolean' ? body.locked : !current.includes(partnerId)
        const filtered = current.filter((id) => id !== partnerId)
        if (wantLocked) {
          if (filtered.length >= CHEMISTRY_MAX_ACTIVE_BONDS) {
            return { ok: false, error: `每名球员最多手动锁定 ${CHEMISTRY_MAX_ACTIVE_BONDS} 个默契搭档` }
          }
          next = [...filtered, partnerId]
        } else {
          next = filtered
        }
      }
      const merged: Record<string, string[]> = { ...(game.chemistryLocks ?? {}) }
      if (next.length) merged[playerId] = next
      else delete merged[playerId]
      game.chemistryLocks = sanitizeChemistryLocks(merged, rosterIds)
      return { ok: true, result: { playerId, partnerIds: game.chemistryLocks?.[playerId] ?? [], locks: game.chemistryLocks ?? {} } }
    }
    case 'hall_of_fame_action': {
      const hofAction = text(body.hofAction)
      if (hofAction === 'induct') {
        const outcome = inductHallOfFame(game, {
          playerId: text(body.playerId),
          tribute: typeof body.tribute === 'string' ? body.tribute : undefined,
          now,
        })
        return outcome.ok ? { ok: true, result: outcome } : outcome
      }
      if (hofAction === 'retire_number') {
        const outcome = retireShirtNumber(game, {
          playerId: text(body.playerId),
          number: typeof body.number === 'number' ? body.number : undefined,
          note: typeof body.note === 'string' ? body.note : undefined,
          now,
        })
        return outcome.ok ? { ok: true, result: outcome } : outcome
      }
      if (hofAction === 'unretire_number') {
        const num = typeof body.number === 'number' ? body.number : -1
        const outcome = unretireShirtNumber(game, num)
        return outcome.ok ? { ok: true, result: outcome } : outcome
      }
      return { ok: false, error: 'hofAction 必须是 induct / retire_number / unretire_number' }
    }
    case 'tour_action': {
      const payload = body.tour && typeof body.tour === 'object' && !Array.isArray(body.tour)
        ? body.tour as Record<string, unknown>
        : undefined
      if (!payload) return { ok: false, error: '请提供 tour 操作对象' }
      if (payload.type === 'play') {
        return { ok: false, error: 'tour_action 的 play 动作仅支持在联机异步接口中执行' }
      }
      const outcome = applyTour(game, payload, now)
      return outcome.ok ? { ok: true, result: { ok: true, tours: toursFor(game, now) } } : { ok: false, error: outcome.error ?? '挑战操作未完成' }
    }
    case 'board_choose_ambition': {
      const ambition = body.ambition
      if (!isBoardAmbition(ambition)) return { ok: false, error: 'ambition 只能是 safe / expected / ambitious' }
      const focus = isBoardFocus(body.focus) ? body.focus : undefined
      if (body.focus !== undefined && !focus) return { ok: false, error: 'focus 只能是 balanced / league / cup' }
      const scope = body.scope === 'offseason' || body.scope === 'current' ? body.scope : undefined
      if (body.scope !== undefined && !scope) return { ok: false, error: 'scope 只能是 offseason 或 current' }
      const tier = isBoardTier(body.tier) ? body.tier : undefined
      if (body.tier !== undefined && !tier) return { ok: false, error: 'tier 只能是 division2 / division1 / champions' }
      if (body.lock !== undefined && typeof body.lock !== 'boolean') return { ok: false, error: 'lock 必须是布尔值' }
      const result = chooseBoardAmbition(game, ambition, {
        ...(scope ? { scope } : {}),
        ...(tier ? { tier } : {}),
        ...(focus ? { focus } : {}),
        ...(body.lock === true ? { lock: true } : {}),
        committedAuctions: options.committedAuctions?.() ?? 0,
        clubId: options.clubId?.(),
        teamsById: options.teamsById?.(),
        ratingsById: options.ratingsById?.(),
      })
      return result.ok ? { ok: true, result: { ok: true, board: game.board } } : result
    }
    case 'board_choose_focus': {
      const focus = body.focus
      if (!isBoardFocus(focus)) return { ok: false, error: 'focus 只能是 balanced / league / cup' }
      const scope = body.scope === 'offseason' || body.scope === 'current' ? body.scope : undefined
      if (body.scope !== undefined && !scope) return { ok: false, error: 'scope 只能是 offseason 或 current' }
      const tier = isBoardTier(body.tier) ? body.tier : undefined
      if (body.tier !== undefined && !tier) return { ok: false, error: 'tier 只能是 division2 / division1 / champions' }
      const result = chooseBoardFocus(game, focus, {
        ...(scope ? { scope } : {}),
        ...(tier ? { tier } : {}),
        clubId: options.clubId?.(),
        teamsById: options.teamsById?.(),
        ratingsById: options.ratingsById?.(),
      })
      return result.ok ? { ok: true, result: { ok: true, board: game.board } } : result
    }
    case 'board_adjust_budget': {
      const delta = body.transferDelta
      if (typeof delta !== 'number' || !Number.isSafeInteger(delta)) return { ok: false, error: 'transferDelta 必须是整数' }
      const result = adjustBoardBudgetSlider(game, delta, options.committedAuctions?.() ?? 0)
      return result.ok ? { ok: true, result: { ...result, current: game.board?.current ?? null } } : result
    }
    case 'pay_wage_arrears': {
      // 欠薪期间球员只发挥一半；余额够时一次补清（和总览的「补发欠薪」按钮一样）。
      const result = payWageArrears(game, options.committedAuctions?.() ?? 0)
      return result.ok ? { ok: true, result } : result
    }
    case 'buy_free_agent':
    case 'cancel_listing':
    case 'list_player': {
      if (typeof body.playerId !== 'string' || !body.playerId) return { ok: false, error: '无效的球员 ID' }
      if (action === 'list_player' && (typeof body.price !== 'number' || !Number.isSafeInteger(body.price) || body.price <= 0)) return { ok: false, error: '无效的价格' }
      const result = action === 'buy_free_agent' ? buyFreeAgent(game, body.playerId)
        : action === 'cancel_listing' ? cancelListing(game, body.playerId)
        : listPlayer(game, body.playerId, body.price as number)
      return result.ok ? { ok: true, result } : result
    }
    case 'preview_signing': {
      const offer = findClubOffer(game, body, options)
      if (!offer) return { ok: false, error: '这名球员不在本联赛 AI 球队的名单里（见 state.market.clubOffers）' }
      const answers = negotiationAnswers(body)
      if (!answers) return { ok: false, error: `goal 只能是 ${SEASON_GOALS.join('/')}，role 只能是 ${SQUAD_ROLES.join('/')}` }
      const amount = body.offer === undefined ? offer.asking ?? offer.terms.value : Number(body.offer)
      if (!Number.isSafeInteger(amount) || amount <= 0) return { ok: false, error: '报价必须是正整数' }
      const preview = previewClubSigning(game, offer.team, offer.player, amount, answers)
      const demands = preview.player.demands
      return {
        ok: true,
        result: {
          teamId: offer.team.id, playerId: offer.player.id, playerName: offer.player.name,
          value: preview.value, asking: preview.asking, forSale: preview.forSale, offer: amount, balance: economyOf(game).balance, answers,
          // 俱乐部这关：主力 / 轮换 / 冷板凳、年龄段、最近出场占比、要求的溢价、点头概率和理由。
          club: { ...preview.club, chance: Math.round(preview.club.chance * 1000) / 1000, minutesShare: Math.round(preview.club.minutesShare * 100) / 100 },
          // 球员这关：他想听的目标 / 定位、想去的球队和最低联赛级别。
          demands: { goal: demands.goal, role: demands.role, minTier: demands.minTier, wantsClubName: demands.wantsClubId && demands.wantsClubId !== 'player' ? demands.wantsClubName : null },
          clubTier: game.season.tier ?? 'division2',
          playerChance: Math.round(preview.player.chance * 1000) / 1000,
          reasons: preview.player.reasons,
          chance: Math.round(preview.chance * 1000) / 1000,
        },
      }
    }
    case 'renew_contract': {
      // 和俱乐部页“续约 / 提前续约（3-5 年）”一致；省略 years 时按球员要求年限续约。
      const playerId = text(body.playerId)
      const years = body.years === undefined ? undefined : Number(body.years)
      const result = renewContract(game, playerId, years)
      return result.ok ? { ok: true, result: game.roster.find((player) => player.id === playerId)?.contract ?? null } : result
    }
    case 'release_player': {
      const result = releasePlayer(game, text(body.playerId))
      return result.ok ? { ok: true, result } : result
    }
    case 'set_not_for_sale': {
      const result = setPlayerNotForSale(game, text(body.playerId), body.notForSale === true)
      return result.ok ? { ok: true, result } : result
    }
    case 'set_auto_renew': {
      if (typeof body.autoRenew !== 'boolean') return { ok: false, error: 'autoRenew 参数必须是布尔值' }
      const result = setPlayerAutoRenew(game, text(body.playerId), body.autoRenew)
      return result.ok ? { ok: true, result } : result
    }
    case 'set_transfer_status': {
      const status = text(body.status)
      if (!['open', 'not-for-sale', 'listed', 'loan-listed'].includes(status)) {
        return { ok: false, error: 'status 只能是 open / not-for-sale / listed / loan-listed' }
      }
      const res = setPlayerTransferStatus(game, text(body.playerId), status as 'open' | 'not-for-sale' | 'listed' | 'loan-listed', {
        askingPrice: typeof body.askingPrice === 'number' ? body.askingPrice : undefined,
        autoRejectBelow: typeof body.autoRejectBelow === 'number' ? body.autoRejectBelow : undefined,
      })
      return res.ok ? { ok: true, result: res } : res
    }
    case 'resolve_office_dialog': {
      const choice = text(body.choice)
      if (choice !== 'renew' && choice !== 'set-asking' && choice !== 'hard-reject') {
        return { ok: false, error: 'choice 只能是 renew / set-asking / hard-reject' }
      }
      const res = resolveOfferOfficeDialog(game, choice, typeof body.askingPrice === 'number' ? body.askingPrice : undefined, now)
      return res.ok ? { ok: true, result: res } : res
    }
    case 'ffp_set_registration': {
      const ids = Array.isArray(body.registeredIds) ? body.registeredIds.filter((id): id is string => typeof id === 'string') : []
      const res = setFfpRegistration(game, ids, now, options.accountId)
      return res.ok ? { ok: true, result: res } : res
    }
    case 'ffp_auto_cards': {
      const target = typeof body.targetLimit === 'number' && Number.isFinite(body.targetLimit) ? body.targetLimit : undefined
      const res = autoOptimizeFfpCards(game, target)
      return res.ok ? { ok: true, result: res } : { ok: false, error: res.message }
    }
    case 'ffp_compliance_reset': {
      const ids = Array.isArray(body.playerIds) ? body.playerIds.filter((id): id is string => typeof id === 'string') : undefined
      const res = executeFfpComplianceReset(game, ids)
      return res.ok ? { ok: true, result: res } : res
    }
    case 'ffp_pay_arrears': {
      const res = payFfpTaxArrears(game)
      return res.ok ? { ok: true, result: res } : res
    }
    case 'pay_transfer_debt_arrears': {
      const res = payTransferDebtArrears(game, options.committedAuctions?.() ?? 0)
      return res.ok ? { ok: true, result: res } : res
    }
    case 'board_extra_budget': {
      const res = requestExtraTransferBudget(game)
      return res.ok ? { ok: true, result: res } : res
    }
    case 'set_auto_training': {
      const playerId = text(body.playerId)
      const patch = parseAutoTrainingPatch(game, playerId, body)
      if (typeof patch === 'string') return { ok: false, error: patch }
      setAutoTrainingConfig(game, playerId, patch)
      return { ok: true, result: autoTrainingView(game, playerId) }
    }
    case 'run_auto_training': {
      // 和培养页的“自动培养”开关一样：只推进进行中的一轮，不会自己开始新一轮。
      const playerId = text(body.playerId)
      if (!autoTrainingRunnable(game, playerId)) return { ok: false, error: '没有进行中的培养：先 start_training，或先处理已完成的培养结果' }
      const rawSteps = Number(body.maxSteps ?? 120)
      const maxSteps = Math.max(1, Math.min(200, Number.isFinite(rawSteps) ? Math.floor(rawSteps) : 120))
      const steps: { kind: string; label: string | null }[] = []
      let completed = false
      while (steps.length < maxSteps && autoTrainingRunnable(game, playerId)) {
        const step = autoTrainingStep(game, playerId, { now })
        if (!step.ok) return { ok: false, error: `自动培养已停止：${step.error ?? '无法继续'}`, result: { steps, completed } }
        steps.push({ kind: step.kind, label: step.label ?? null })
        if (step.completed) { completed = true; break }
      }
      return { ok: true, result: { steps, completed: completed || !!game.training[playerId]?.completed } }
    }
    case 'auto_lineup': {
      const requested = text(body.formationId)
      if (requested && (!FORMATIONS[requested as FormationId] || isLegacyFormation(requested))) {
        return { ok: false, error: `无效阵型：可选 ${FORMATION_LIST.map((formation) => formation.id).join(' / ')}` }
      }
      const formationId = requested ? requested as FormationId : game.lineup.formationId
      const result = autoLineup(game, formationId)
      return result.ok ? { ok: true, result: game.lineup } : { ok: false, error: result.errors.join('；') }
    }
    case 'set_lineup': {
      const parsed = parseLineup(game, body.lineup)
      if (!parsed.lineup) return { ok: false, error: parsed.error ?? '无效阵容；需要合法 formationId、starters[{slotId,playerId,role}] 与 bench[playerId]' }
      const result = setLineup(game, parsed.lineup, body.autoSubs === undefined ? game.autoSubs ?? emptyAutoSubs() : body.autoSubs)
      return result.ok ? { ok: true, result: game.lineup } : { ok: false, error: result.errors.join('；') }
    }
    case 'save_lineup_preset': {
      if (body.overwrite !== undefined && typeof body.overwrite !== 'boolean') {
        return { ok: false, error: 'overwrite 必须是布尔值' }
      }
      if (body.presetId !== undefined && typeof body.presetId !== 'string') {
        return { ok: false, error: 'presetId 必须是字符串' }
      }
      if (body.name !== undefined && typeof body.name !== 'string') {
        return { ok: false, error: 'name 必须是字符串' }
      }
      const presetId = body.presetId === undefined ? undefined : body.presetId.trim()
      if (body.presetId !== undefined && !presetId) {
        return { ok: false, error: 'presetId 不能为空' }
      }
      let targetLineup: Lineup | undefined
      if (body.lineup !== undefined) {
        const parsed = parseLineup(game, body.lineup)
        if (!parsed.lineup) return { ok: false, error: parsed.error ?? '无效阵容；需要合法 formationId、starters[{slotId,playerId,role}] 与 bench[playerId]' }
        targetLineup = parsed.lineup
      }
      const result = saveLineupPreset(game, {
        ...(presetId !== undefined ? { presetId } : {}),
        ...(body.name !== undefined ? { name: body.name } : {}),
        overwrite: body.overwrite === true,
        ...(targetLineup ? { lineup: targetLineup } : {}),
        now,
      })
      return result.ok
        ? { ok: true, result: { preset: result.preset, overwritten: !!result.overwritten, presets: game.lineup.presets ?? [] } }
        : { ok: false, error: result.error }
    }
    case 'apply_lineup_preset': {
      const presetId = text(body.presetId).trim()
      if (!presetId) return { ok: false, error: '请提供 presetId（来自 state.lineup.presets[].id）' }
      const result = applyLineupPreset(game, presetId, body.autoSubs)
      return result.ok
        ? { ok: true, result: { preset: result.preset, lineup: game.lineup, autoSubs: game.autoSubs ?? emptyAutoSubs(), clearedAutoSubs: !!result.clearedAutoSubs } }
        : { ok: false, error: result.error }
    }
    case 'rename_lineup_preset': {
      const presetId = text(body.presetId).trim()
      if (!presetId) return { ok: false, error: '请提供 presetId（来自 state.lineup.presets[].id）' }
      if (typeof body.name !== 'string') return { ok: false, error: '请提供新的战术名称 name' }
      const result = renameLineupPreset(game, presetId, body.name)
      return result.ok
        ? { ok: true, result: { preset: result.preset, presets: game.lineup.presets ?? [] } }
        : { ok: false, error: result.error }
    }
    case 'delete_lineup_preset': {
      const presetId = text(body.presetId).trim()
      if (!presetId) return { ok: false, error: '请提供 presetId（来自 state.lineup.presets[].id）' }
      const result = deleteLineupPreset(game, presetId)
      return result.ok
        ? { ok: true, result: { deleted: true, presetId, presets: game.lineup.presets ?? [] } }
        : { ok: false, error: result.error }
    }
    case 'set_auto_subs': {
      const result = setAutoSubs(game, body.plan)
      return result.ok ? { ok: true, result: game.autoSubs } : { ok: false, error: result.errors.join('；') }
    }
    case 'start_league': {
      // 联机比赛由共享世界时钟控制：本轮还没到开赛时间就不能提前开打。
      if (game.season.round > dueRound(game, now)) {
        return { ok: false, error: `第 ${game.season.round} 轮还没开始：距下一轮 ${matchdayCountdown(game, now)}` }
      }
      const result = startLeague(game, now)
      return { ...result, result: result.ok ? matchView(game, now) : undefined }
    }
    case 'start_friendly': {
      const result = startSingleChallenge(game, text(body.teamId), now)
      return { ...result, result: result.ok ? matchView(game, now) : undefined }
    }
    case 'get_pve': {
      const stage = body.stage === undefined ? undefined : Number(body.stage)
      if (stage !== undefined) {
        if (!isPeakStageNumber(stage)) return { ok: false, error: '无效关卡' }
        if (!canPreviewPeakStage(stage, game.pve?.peak.cleared ?? 0)) return { ok: false, error: '巅峰之路最多只能预览到下一章' }
      }
      return { ok: true, result: pveCatalogView(game, now, stage, text(body.legendId)) }
    }
    case 'start_peak_challenge': {
      ensurePve(game)
      const cleared = game.pve?.peak.cleared ?? 0
      const stage = body.stage === undefined ? cleared + 1 : Number(body.stage)
      const result = startPeakChallenge(game, stage, now)
      return { ...result, result: result.ok ? matchView(game, now) : undefined }
    }
    case 'start_legend_challenge': {
      const legendId = text(body.legendId)
      if (!legendId) return { ok: false, error: '请提供 legendId（来自 get_pve 的 legends.teams[].id）' }
      const result = startLegendChallenge(game, legendId, now)
      return { ...result, result: result.ok ? matchView(game, now) : undefined }
    }
    case 'use_peak_breakthrough': {
      const playerId = text(body.playerId)
      const attr = text(body.attr)
      if (!playerId) return { ok: false, error: '请提供 playerId' }
      if (!(ALL_ATTRIBUTES as readonly string[]).includes(attr)) return { ok: false, error: '无效的属性名' }
      const result = applyPeakBreakthrough(game, playerId, attr as AttrKey)
      return { ...result, result }
    }
    case 'use_attr_breakthrough_book': {
      const playerId = text(body.playerId)
      const attr = text(body.attr)
      if (!playerId) return { ok: false, error: '请提供 playerId' }
      if (!(ALL_ATTRIBUTES as readonly string[]).includes(attr)) return { ok: false, error: '无效的属性名' }
      const result = useAttrBreakthroughBook(game, playerId, attr as AttrKey)
      return { ...result, result }
    }
    case 'claim_peak_reward': {
      const templateId = text(body.templateId)
      if (!templateId) return { ok: false, error: '请提供 templateId（来自 get_pve 的 peak.reward50Candidates[].templateId）' }
      const result = claimPeakReward(game, templateId)
      return result.ok ? { ok: true, result: { player: playerView(result.player, game, now) } } : result
    }
    case 'get_match': {
      const matchId = text(body.matchId)
      if (matchId) {
        const raw = findRecord(game, matchId)
        const record = raw ? (options.resolveMatchRecord ? options.resolveMatchRecord(raw) : raw) : undefined
        return record
          ? {
              ok: true,
              result: {
                record,
                review: buildReview(record),
                assistantDiagnosis: buildAssistantDiagnosis(record),
                highlights: extractMatchHighlights(record),
              },
            }
          : { ok: false, error: '比赛记录不存在' }
      }
      const view = matchView(game, now, options)
      return view ? { ok: true, result: view } : { ok: false, error: '当前没有进行中的比赛' }
    }
    case 'advance_match': {
      if (!game.activeMatch) return { ok: false, error: '当前没有进行中的比赛' }
      if (game.activeMatch.context.isLeague) return { ok: false, error: '联赛按现实时间进行，不能手动推进' }
      const rawSteps = Number(body.steps ?? 1)
      const steps = Math.max(1, Math.min(20_000, Number.isFinite(rawSteps) ? Math.floor(rawSteps) : 1))
      const engine = restoreActiveEngine(game)
      if (!engine) return { ok: false, error: '无法恢复比赛引擎' }
      for (let index = 0; index < steps && !engine.state.finished; index++) engine.step()
      if (engine.state.finished) {
        const record = finishMatch(game, engine, now)
        return record ? { ok: true, result: { finished: true, record: matchResult(record), match: null } } : { ok: false, error: '比赛尚未结束或无法结算' }
      }
      syncActiveEngine(game, engine, now)
      return { ok: true, result: { finished: false, record: null, match: matchView(game, now) } }
    }
    case 'set_auto_shout': {
      if (typeof body.enabled !== 'boolean') return { ok: false, error: 'enabled 必须是布尔值' }
      const next = structuredClone(game.lineup)
      if (body.enabled) next.autoShout = true
      else delete next.autoShout
      const result = setLineup(game, next, game.autoSubs ?? emptyAutoSubs())
      return result.ok ? { ok: true, result: { autoShout: !!game.lineup.autoShout } } : { ok: false, error: result.errors.join('；') }
    }
    case 'set_match_tactics': {
      if (!game.activeMatch) return { ok: false, error: '当前没有进行中的比赛' }
      if (body.mentality !== 'attack' && body.mentality !== 'balanced' && body.mentality !== 'defend') return { ok: false, error: '比赛中只能选择全体进攻、均衡或全体防守' }
      const engine = restoreActiveEngine(game)
      if (!engine) return { ok: false, error: '无法恢复比赛引擎' }
      const result = changeMatchTactics(game, engine, body.mentality)
      return { ...result, result: result.ok ? matchView(game, now) : undefined }
    }
    case 'match_shout': {
      if (!game.activeMatch) return { ok: false, error: '当前没有进行中的比赛' }
      if (!isShoutKind(body.kind)) return { ok: false, error: `无效的喊话类型：可选 ${SHOUT_LIST.map((item) => item.id).join(' / ')}` }
      const engine = restoreActiveEngine(game)
      if (!engine) return { ok: false, error: '无法恢复比赛引擎' }
      const targetPlayerId = body.targetPlayerId === undefined || body.targetPlayerId === null || text(body.targetPlayerId) === ''
        ? undefined
        : text(body.targetPlayerId)
      const result = issueMatchShout(game, engine, body.kind, targetPlayerId)
      return result.ok ? { ok: true, result: { record: result.record, match: matchView(game, now) } } : result
    }
    case 'set_match_auto_subs': {
      if (!game.activeMatch) return { ok: false, error: '当前没有进行中的比赛' }
      const engine = restoreActiveEngine(game)
      if (!engine) return { ok: false, error: '无法恢复比赛引擎' }
      const rawPlan = body.plan ?? body.autoSubs
      const syncDefault = body.syncDefault === true && !lineupLockState(game, now).locked
      const result = changeMatchAutoSubs(game, engine, rawPlan as Parameters<typeof changeMatchAutoSubs>[2], syncDefault)
      return { ...result, result: result.ok ? matchView(game, now) : undefined }
    }
    case 'substitute': {
      if (!game.activeMatch) return { ok: false, error: '当前没有进行中的比赛' }
      const engine = restoreActiveEngine(game)
      if (!engine) return { ok: false, error: '无法恢复比赛引擎' }
      const result = makeSubstitution(game, engine, text(body.outId), text(body.inId))
      return { ...result, result: result.ok ? matchView(game, now) : undefined }
    }
    case 'coach_pause': {
      if (!game.activeMatch) return { ok: false, error: '当前没有进行中的比赛' }
      if (game.activeMatch.context.isLeague) return { ok: false, error: '联赛不能暂停，请直接调整战术或换人' }
      const ok = useCoachPause(game)
      return ok ? { ok: true, result: matchView(game, now) } : { ok: false, error: '教练暂停已用完' }
    }
    case 'play_match': {
      if (!game.activeMatch) return { ok: false, error: '当前没有进行中的比赛' }
      if (game.activeMatch.context.isLeague) return { ok: false, error: '联赛按现实时间进行，不能跳到结果' }
      const engine = restoreActiveEngine(game)
      if (!engine) return { ok: false, error: '无法恢复比赛引擎' }
      engine.simulate()
      const record = finishMatch(game, engine, now)
      return record ? { ok: true, result: matchResult(record) } : { ok: false, error: '比赛尚未结束或无法结算' }
    }
    case 'simulate_round': {
      const result = simulateSeasonRound(game, now)
      return { ...result, result }
    }
    default:
      return { ok: false, error: `未知 action：${action || '(空)'}` }
  }
}
