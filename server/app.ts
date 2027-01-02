import http from 'node:http'
import type { IncomingMessage, ServerResponse } from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import zlib from 'node:zlib'
import { discardHealedInjuries, preserveRewardAuthority } from './reward-authority.ts'
import { PUBLIC_CLUB_COSMETIC_FIELDS, equipClubCosmetics, publicClubCosmetics } from '../src/game/club-cosmetics.ts'
import {
  PITCH_CARDS_DECK_SIZE,
  PITCH_CARDS_INITIAL_MMR,
  buildPitchCardLeaderboard,
  currentPitchCardTier,
  recordPitchCardDefenseResult,
  type PitchCardGhostSnapshot,
  type PitchCardLeaderboardSeed,
} from '../src/game/events/pitch-cards/index.ts'
import {
  MATCH_PREDICTION_MIN_SEASON,
  PREDICTION_SLOT_META,
  PREDICTION_STAKES,
  buildPredictionLeaderboard,
  ensurePlayerPredictions,
  isMatchPredictionUnlocked,
  refreshWorldPredictionSlates,
  settlePlayerPredictionTickets,
  validateAndSubmitPredictionTicket,
  type DailyPredictionSlate,
  type PlayerPredictionPick,
} from '../src/game/events/match-prediction.ts'
import { healMinorInjury, personKey, useProMedicalTeam } from '../src/game/injury.ts'
import {
  buildGameDelta,
  compareTeamPlayers,
  createMemoryMonitor,
  createSseSink,
  deepEqual,
  digestGameSections,
  negotiateEncoding,
  projectAiTeam,
  sendCompressedJson,
  slimMatchRecord,
  writeJsonChunkedAsync,
  writeJsonChunkedSync,
  type GameSectionDigest,
  type SseSink,
} from './state-sync.ts'
import { createInitialGame, GAME_VERSION, upgradeLegacySignatures } from '../src/game/state.ts'
import { addTrainedCard, cardRecyclePoints, ensureCards, equipCard, playerCards, recyclePlayerCards, renameCard, repairCardSeq, setCardRecycleLock, untrainedPlayer } from '../src/game/cards.ts'
import { ensurePve, syncLegendMasteryRewards } from '../src/game/pve.ts'
import { stampValuationSince } from '../src/game/market-valuation.ts'
import { syncPeakKitRewards, useAttrBreakthroughBook } from '../src/game/peak-milestones.ts'
import { hasActiveLegacyCup } from '../src/game/cup.ts'
import { announcePlayerPoolRetirements, isRetiringThisSeason, lockRetiringOffersAndListings } from '../src/game/retirement.ts'
import { ensureLegendBooks } from '../src/game/legend-books.ts'
import { normalizeTrainingBookPresets } from '../src/game/training-book-presets.ts'
import { PEAK_REWARD_STAGE, claimPeakReward, reconcileCeilingBreakCards, repairPeakRewardBaseAttrs } from '../src/game/peak-reward.ts'
import { loadPveContent } from '../src/game/pve-content.ts'
import { WAGE_CAP, previewContractRenewal, setPlayerAutoRenew } from '../src/game/wages.ts'
import { ATTRS_VERSION, NAMES_VERSION, TRAITS_VERSION, upgradeBurstAttr, upgradeNames, upgradeSharedWorldNames, upgradeStarTraits } from '../src/game/names.ts'
import { advanceSharedAccountSeason, advanceWorldSeason, buildOwnerlessTeams, buildWorldDivision, catchUpExpandedDivision, createOwnerlessWorld, createWorldGameFromWorld, computeWorldTable, divisionIdsOf, ensureWorldCalendar, ensureWorldHistoryDivisions, hasDualD1, healInjuriesByMs, migrateLegacyExpandedTactics, ownerlessWorldFromClub, pickFreeClubForNewAccount, expandWorldConference, ensurePromotionPlayoff, rebalanceWorldConferencesByCA, reconcileWorldStars, repairInflatedContractWages, rolloverOwnerlessTeams, syncAllClubLiveTactics, syncClubLiveTactics, wageForPlayer, worldForClub, worldSlots, worldWageBill, type WorldForClubReadOnlyCache } from '../src/game/world.ts'
import { INITIAL_CHAMPIONS_CLUB_IDS, WORLD_CLUB_DEFS, isClubPlayerLocked, pickExpandedZoneClubs } from '../src/game/data/world-clubs.ts'
import { isTsubasaPlayer } from '../src/game/data/tsubasa-specials.ts'
import { rescaleLegacyRandomPlayer } from '../src/game/data/players.ts'
import { LINEUP_LOCK_MS, lineupLockState } from '../src/game/season.ts'
import { alignLegendCupFinalSlot, completedWorldRound, isPromotionCupId, isSeasonRolloverReady, paysSeasonCupAppearanceGold, seasonCupChampions, seasonCupRoundEnvironment, seasonRoundKickoff, worldRoundsKickedOff, type SeasonCup, type SeasonCupFixture, type SeasonCupRound, type SeasonCups } from '../src/game/season-cups.ts'
import { legendCupMetaById, legendCupTeamById } from '../src/game/data/legend-cup-teams.ts'
import { LEGEND_STAR_BOOK_ID, isUniqueCupBook } from '../src/game/data/legend-cup-skill.ts'
import type { AIClubState, AITeam, Chemistry, Fixture, PairChemistry, Player, ScheduledMatchShout, SeasonState, TrainingSession, WorldClub, WorldState } from '../src/game/types.ts'
import { caOf } from '../src/game/ca.ts'
import { AI_TARGET_SQUAD, MIN_SQUAD, refreshAILineup, refreshAILineups, repairLineup, validateLineup } from '../src/game/squad.ts'
import { aiAvailabilityFromMatchBook } from '../src/game/ai-competitiveness.ts'
import { aiRecruitmentContext } from '../src/game/ai-recruitment.ts'
import { displayCA, mainAttrsFor } from '../src/game/rating.ts'
import { DAY_MS, GAME_DAY_MS, kickoffAtForRound, postseasonStartAt, roundsKickedOff, seasonEndAt } from '../src/game/calendar.ts'
import { S4_YOUTH_COMPENSATION_SEASON, grantS4YouthCompensation, isYouthTrainee, publicYouthOrigin, publicYouthScouting, recordYouthMatch, recoverLegacyPromotedYouthDevelopment, repairLegacyYouthAttributes, repairLegacyYouthPlayer, settleAIYouthGrowthForClub, settleYouth, observeYouthFacility, type YouthOriginSource } from '../src/game/youth.ts'
import { applyYouthAction, clubPlayersForYouthNaming } from '../src/game/youth-actions.ts'
import { applySeasonEventAction, isSeasonEventModeEnabled } from '../src/game/events/season-events.ts'
import { BRAWL_LIVE_CUP_ID, publicMutationBrawlView, sanitizeMutationBrawlState, settleCompletedBrawlLiveMatch } from '../src/game/events/mutation-brawl.ts'
import { preserveYouthState } from '../src/game/youth-authority.ts'
import { awardStyleImprintXp, selectStyleImprint } from '../src/game/style-imprint.ts'
import { activeClassicFixtures, applyClassicCupAction, CLASSIC_CUP_ID, CLASSIC_CUP_MIN_SEASON, CLASSIC_FINISH_REWARDS, classicEntryOf, classicTableOf, createClassicCup, projectClassicCup, type ClassicFinish } from '../src/game/events/classic-cup.ts'
import { classicJobId, refreshClassicCup } from './classic-cup-scheduler.ts'
import { preserveStyleImprints } from './style-imprint-guard.ts'
import { settleCondition } from '../src/game/condition.ts'
import { splitSeed } from '../src/game/rng.ts'
import { FACILITIES, FACILITY_STAGE_VERSION, availableFacilityIds, awardRoundIncome, awardSeasonPrize, economyOf, isFacilityAvailable, matchPerformanceOf, payClubWageBill, payWageArrears, payWageBill, upgradeFacility, STARTING_FACILITY_STAGE, type FacilityId } from '../src/game/economy.ts'
import { acceptSponsorBounty, advanceAISponsorBountyOnRound, declineSponsorBounty, ensureSponsorBountyOffers } from '../src/game/sponsor-bounty.ts'
import { evaluateSeasonTycoonTakeovers, isTycoonActive, pruneExpiredTycoons, settleTycoonGrants, syncWorldTycoons } from '../src/game/ai-tycoon.ts'
import { recordCupElimination, resolveDerbyInfo } from '../src/game/rivalry.ts'
import { isYouthScoutRegionId, setYouthScoutRegion } from '../src/game/youth-regions.ts'
import { dismissClubStaff, ensureStaffMarket, hireClubStaff, isStaffRoleId, renewClubStaff, staffAwayComposureBonus, staffInjuryDurationMultiplier, staffInjuryRiskMultiplier } from '../src/game/club-staff.ts'
import { buildChiefScoutIntel } from '../src/game/chief-scout-intel.ts'
import { conditioningRecoveryMultiplier, isPositionFacilityId, positionComplexSnapshot, settlePositionComplex, startPositionWingUpgrade, unlockPositionBuilder } from '../src/game/position-complex.ts'
import { rosterWageBill } from '../src/game/wages.ts'
import { FFP_START_SEASON, autoOptimizeFfpCards, breakYouthLoyalty, ensureFfpState, evaluateClubFfp, executeFfpComplianceReset, ffpDeductionsForTable, ffpPlanningRound, isFfpActive, payFfpTaxArrears, recordLeagueMatchCa, rollFfpForNextSeason, setFfpRegistration, settleGameRoundFfp } from '../src/game/ffp.ts'
import { BOARD_CHOICE_MAX_ROUND, adjustBoardBudgetSlider, availableClubOperatingFunds, boardEffectiveWageCap, checkTransferBudget, checkWageCapForRenewal, chooseBoardAmbition, chooseBoardFocus, evaluateAndRollBoardSeason, isBoardAmbition, isBoardBudgetActive, isBoardFocus, isBoardTier, oldBoardContextFromWorld, recalibrateActiveBoardMandate, refreshOffseasonBoardPreview, requestExtraTransferBudget, syncBoardLockState, transferBudgetAvailable, waiveBoardBudgetMultiplierPenalty } from '../src/game/board.ts'
import { advanceLeagueRealtime } from '../src/game/realtime.ts'
import { applyFinancialDistressSatisfaction, applySatisfactionDialogueAction, applySatisfactionRenewal, endSatisfactionMembership, enforceRelationshipStrikeStatus, ensureSatisfaction, forcedStrikeListingPrice, isPlayerOnRelationshipStrike, maxReleaseAskingPrice, relationshipStrikeIds, satisfactionDialogueOptionsFor, settleSatisfactionForOfficialMatch, settleSatisfactionSeasonEnd } from '../src/game/satisfaction-game.ts'
import { satisfactionMatchEffects } from '../src/game/satisfaction-effects.ts'
import { consumeAutoSubDelegation, DEFAULT_PRE_MATCH_STAMINA_BELOW, DEFAULT_STAMINA_BELOW, emptyAutoSubs, isAutoSubDelegated, validateAutoSubPlan } from '../src/game/match/management.ts'
import type { ActiveMatchSave, GameState, MatchRecord, PlayerCard, TransferOffer } from '../src/game/types.ts'
import { publishRoundNews } from './round-news.ts'
import { createNewsDesk } from './news-desk.ts'
import { publishDailyBestXI } from './daily-best-xi.ts'
import { beijingDayIndex } from '../src/game/calendar.ts'
import { beijingDaySettleAtMs } from '../src/game/daily-best-xi.ts'
import { LEAGUE_REALTIME_MS, LOGIC_MATCH_SECONDS } from '../src/game/match/time.ts'
import { leagueMatchClock } from '../src/game/realtime.ts'
import {
  isShoutKind,
  liveShoutStatusOf,
  nextLiveShoutClock,
  resolveShoutTarget,
} from '../src/game/match/shouts.ts'
import type { MatchState } from '../src/game/match/types.ts'
import { buildTraceMatchState, decodeTraceChunk, findCheckpointForClock, findCheckpointForFrame } from '../src/game/pes/trace.ts'
import { absorbFreeAgents, aiClubIdOf, cancelPlayerListing, committedFunds, createPlayerListing, directSignRegularFreeAgent, leadingBid, minimumBid, placeBid, placeProxyBid, settleAuctions, type AIBidder, type Auction, type AuctionResult, type BidResult, type FreeMarket } from '../src/game/auction.ts'
import { isOnMarketToday } from '../src/game/market-window.ts'
import { bestElevenRating, lineupRating } from '../src/game/club-rating.ts'
import { runAIAuctionMarket } from '../src/game/ai-auction-market.ts'
import { aiAuctionCommitments, aiAuctionCommitmentId, aiOfferCommitments, type AITransferCommitment } from '../src/game/ai-transfer-commitments.ts'
import { grantAllAISeasonYouth } from '../src/game/ai-academy.ts'
import { AI_SQUAD_LIMIT, advanceAIClub, aiTierProfile, catchUpExpansionAIClub, recoverWipedAITeamCards, reconcileAIClubCeilingBreak, reconcileAIFfpCardBudgets, reconcileAILegendBookLibraries, releaseDepthSurplus, backfillAICardSkills, backfillAITierIncome, createAIClub, grantAllAISeasonShopBooks, isRealStar, primaryPosition, recordAISigning, registerAIStar, seedAIClubs } from '../src/game/ai-club.ts'
import { agentView, applyAgentAction, normalizeClassicCupActionBody, playerView, type AgentOptions } from './agent.ts'
import { clubNameError, clubNameKey, normalizeClubName } from '../src/game/club-name.ts'
import { ensureClubShirtNumbers, ensureUniqueShirtNumbers, preserveShirtNumbers, setShirtNumbers } from '../src/game/shirt-numbers.ts'
import {
  archiveDepartingLegend,
  inductHallOfFame,
  preserveHallOfFame,
  publicHallOfFameOf,
  retireShirtNumber,
  retiredNumberSet,
  unretireShirtNumber,
} from '../src/game/hall-of-fame.ts'
import { negotiationDemands, SEASON_GOAL_LABELS, SQUAD_ROLE_LABELS, type SeasonGoal, type SquadRole } from '../src/game/negotiation.ts'
import { aiOffersPausedForOffline, aiPoachRound, aiSwapRound, cleanupFloodedOffers, expireOffers, generateAIOffers, pendingOffers, respondToOffer, setPlayerNotForSale, withdrawCompetingAIOffers, type MarketClub } from '../src/game/transfers.ts'
import { askAgentAvailability, enquireClubTransfer, startBosmanNegotiation, startReleaseClauseNegotiation, submitClubNegotiationRound, submitPlayerContractStage } from '../src/game/transfer-negotiation.ts'
import { counterIncomingOffer, offerOutAtExistingOffer, offerPlayerOutToClubs, resolveOfferOfficeDialog, setPlayerTransferStatus } from '../src/game/transfer-selling.ts'
import { aiRenewContractsRound, ensureAIClubContracts, exerciseLoanBuyOption, loanInFromAIClub, offerLoanOutToAI, payTransferDebtArrears, recallLoanOutPlayer, runAIBosmanTargetsOnPlayer, settleSeasonTransferLedger } from '../src/game/transfer-contracts-loans.ts'
import type { PlayerTransferStatus, StructuredOffer } from '../src/game/types.ts'
import { setPlayerDisplayPosition } from '../src/game/display-positions.ts'
import { academyWindow, backfillMarketTalents, deliverTalentNews, drawAcademyTalents, drawMarketTalents, pruneTalents, settleTalentMatch, startTalentSeason, syncTalentGrants } from '../src/game/talents.ts'
import { preserveTalents, publicTalentPlayer } from './talent-authority.ts'
import { marketDayOf, refreshFreeMarket } from '../src/game/free-market.ts'
import { migrateGameSchedule, migrateWorldSchedule } from '../src/game/schedule.ts'
import { aiBuyDayOf, aiBuysLeft, aiSaleReplacementCreditsOf, collectAIOfferCommitments, noteAIBuy } from '../src/game/transfer-rules.ts'
import { aiTransferOffers, settleMarket, signClubPlayer, valuationSeasonOf } from '../src/game/market.ts'
import { elevenAITeam, upgradeElevenASide } from '../src/game/eleven.ts'
import { elevenFormationFor, isLegacyFormation } from '../src/game/data/formations.ts'
import { startChallengeWithOpponent, startLegendChallenge, startPeakChallenge, startTrainingWithSupport } from '../src/game/actions.ts'
import { applyBatchTrainingWorkerResult, buildTrainingGameSnapshot, TrainingWorkerPool } from './training-pool.ts'
import { trainingActionsTotal } from '../src/game/training.ts'
import { cancelUnfinishedTraining, cardDisplayCA, normalizeRecycleRule, unfinishedTrainingSnapshot } from '../src/game/batch-training.ts'
import { awardAISeasonCup, awardSeasonCupChampion, awardSeasonCupMatch, backfillAISeasonCupBooks, crossCupLowerTierGateReceipt } from '../src/game/season-cup-rewards.ts'
import { seasonCupPlayerStats } from '../src/game/season-cup-stats.ts'
import { clubCeilingBonus, ensureCupCeilingClaims } from '../src/game/cup-rewards.ts'
import { legendCoachClubId } from '../src/game/legend-coaches.ts'
import { coachBondIdsFor } from '../src/game/legend-coach-bond.ts'
import { preservePeakAttempts, validatePeakSave } from './peak-guard.ts'
import { preserveLegendAttempts, preserveLegendProgress, validateLegendSave } from './legend-guard.ts'
import { applyTour, syncTourHonours, toursFor, tourSnapshot, preserveTourUnlocks, type TourRequest } from '../src/game/tours.ts'
import { validateLegacyCupSave } from './legacy-cup-guard.ts'
import { MatchQueue, type MatchQueueOptions } from './match-queue.ts'
import { MatchScheduler } from './match-scheduler.ts'
import { emptyMatchBook, hasHumanParticipant, matchJobId, seasonCupJobId, recordForClub, type LockedTeam, type MatchBook, type MatchJob } from './match-job.ts'
import { readTraceChunkGz, readTraceHeader, sliceTraceWindowMeta, truncateTraceChunkGz, type StoredTraceHeader } from './match-trace-store.ts'
import { SpectateRooms } from './spectate-room.ts'
import { SPECTATE_DANMAKU_MAX, SPECTATE_STATE_DANMAKU_LIMIT, normalizeSpectateDanmaku, type SpectateBroadcast, type SpectateDanmaku, type SpectateInfoResponse, type SpectateListResponse, type SpectateStateResponse, type SpectateStatus } from '../src/game/spectate.ts'
import { awardLeagueBookDrops } from '../src/game/league-book-drops.ts'
import { awardSeasonShopPoints, buyShopBook, buyShopItem } from '../src/game/shop.ts'
import { isShopDebuffSkill } from '../src/game/data/shop-debuff-skills.ts'
import { isShopInjuryAuxSkill } from '../src/game/data/shop-injury-skills.ts'
import { ACHIEVEMENT_RAINBOW_BOOK_IDS, claimAchievement, claimAllAchievements, ensureAchievements, syncAIClubDevelopmentAchievements, syncUnlockedAchievements, syncWorldAIAchievements, unlockedAIAchievementTitles } from '../src/game/achievements.ts'
import {
  grantBoardBugCompensation,
  grantLiveMatchBugCompensation,
  markBoardTrustRecoveryProcessed,
  markLiveMatchBugCompensationProcessed,
  markMissedBoardTrustRecoveryProcessed,
  markRenewalWageRecalibrationProcessed,
  recalibrateLegacyRenewalWages,
  restoreBoardTrustAfterBug,
  restoreMissedBoardTrustAfterHandover,
} from '../src/game/compensation.ts'
import { buildChemistryPlayerIndex, chemistryForPlayersFromIndex, hasExpiredChemistry, inferPlayerPrimaryRole, mergeChemistryTraining, sanitizeChemistryLocks } from '../src/game/chemistry.ts'
import { isStyleId, tryValidateInstructions } from '../src/game/pes/tactics.ts'
import { isMatchPlanId, matchPlanConditionFactor } from '../src/game/pes/match-plan.ts'
import { sanitizeSetPiecePlan } from '../src/game/pes/set-piece-plan.ts'
import { SET_PIECE_ROUTINES_VERSION, ensureSetPieceRoutines, routinesForLineup, sanitizeSetPieceRoutines, validateSetPieceRoutinesStrict } from '../src/game/set-piece-routines.ts'
import { validateBackupTactics, validateMatchPlanRules } from '../src/game/pes/tactical-plan.ts'
import { simulateAITrainingSession } from '../src/game/ai-training.ts'
import { settleSquadEnergy } from '../src/game/energy.ts'
import { TRAINING_ENERGY_COST } from '../src/game/training.ts'
import {
  SCOUT_LEVELS,
  SCOUT_EXPEDITION_LEVELS,
  effectiveScoutFee,
  startScouting,
  deleteScoutReport,
  backfillScoutHiddenCeilings,
  visibleScoutReports,
  scoutKeepsOnMarket,
  isScoutExpeditionPosition,
  startScoutExpedition,
  validateScoutExpeditionLaunch,
  deleteScoutExpedition,
  visibleScoutExpeditions,
} from '../src/game/scouting.ts'
import { backfillWorldTemperatureEnvironments } from '../src/game/match/official-environment.ts'
import { migrateLivePlayerPositions, migratePositionProfiles, preservePositionProfiles } from '../src/game/position-profile-migration.ts'
import { CHAT_ASSISTANT_ID, CHAT_ASSISTANT_NAME, CHAT_MENTION_LIMIT, CHAT_MENTION_SUGGESTIONS, chatMentionTokens, chatUsernameKey, isChatAssistantName, isChatClubMentionName, isChatMentionQuery, isChatUsername, matchChatMentionNames, type ChatMention, type ChatMentionMatch } from '../src/game/chat-mentions.ts'
import { createChatAssistant, type ChatLlmConfig } from './chat-assistant.ts'
import { createSuperAiCompleter, type SuperAiCompleter, type SuperAiLlmConfig } from './super-ai-llm.ts'
import { createSuperAiDirector } from './super-ai.ts'
import { createAiCoachDirector } from './ai-coach-llm.ts'
import { SUPER_AI_CHAT_PREFIX, SUPER_AI_DEFAULT_COUNT, SUPER_AI_NAME, superAiChatAccountId } from '../src/game/super-ai.ts'
import { buildAssistantMatchEvidence } from './chat-assistant-match.ts'
import { highestPublicCA } from './chat-assistant-public.ts'
import { assistantEntityCards, type AssistantPublicClub } from './chat-assistant-entities.ts'
import { clubLinkMarker } from './chat-assistant-links.ts'
import { upgradeNamedKeeper } from '../src/game/keeper-profiles.ts'
import {
  CHAT_COOLDOWN_MS,
  CHAT_HISTORY_LIMIT,
  DEFAULT_ACHIEVEMENT_SHARE_TEXT,
  DEFAULT_BEST_XI_SHARE_TEXT,
  DEFAULT_BOOK_SHARE_TEXT,
  DEFAULT_BOOKS_SHARE_TEXT,
  DEFAULT_CARD_SHARE_TEXT,
  DEFAULT_FACILITIES_SHARE_TEXT,
  DEFAULT_GOAL_SHARE_TEXT,
  DEFAULT_HONORS_SHARE_TEXT,
  DEFAULT_PEAK_SHARE_TEXT,
  buildChatSharedPeak,
  DEFAULT_LINEUP_SHARE_TEXT,
  DEFAULT_MATCH_SHARE_TEXT,
  DEFAULT_PERFORMANCE_SHARE_TEXT,
  DEFAULT_TACTICS_SHARE_TEXT,
  DEFAULT_YOUTH_SHARE_TEXT,
  buildChatSharedAchievement,
  buildChatSharedBestXI,
  buildChatSharedBook,
  buildChatSharedBooks,
  buildChatSharedCard,
  buildChatSharedFacilities,
  buildChatSharedGoal,
  buildChatSharedHonors,
  buildChatSharedLineup,
  buildChatSharedMatch,
  buildChatSharedPerformance,
  buildChatSharedTactics,
  buildChatSharedYouth,
  normalizeChatText,
  parseChatShareRequest,
  sanitizeChatColor,
  validateChatText,
  type ChatAttachment,
  type ChatMessage,
  type ChatSseMessage,
} from '../src/game/chat.ts'

/** 玩家超过 3 天未上线（现实 72 小时）后，球队临时进入 AI 接管状态；重新上线即刻解除。 */
export const AI_TAKEOVER_INACTIVE_MS = 3 * 24 * 60 * 60_000
/** AI 临时接管最长维持至连续 7 天未上线（1 周）；满 7 天未上线即清理教练账号并释放球队席位（保留进度）。 */
export const IDLE_COACH_RELEASE_MS = 7 * 24 * 60 * 60_000
/** 永久保留名单（忽略大小写）：名单内用户永远不会被 7 天未上线清理或回收球队席位；可通过 FM_PROTECTED_USERS 追加。 */
export const PROTECTED_USERNAMES: readonly string[] = ['harjeb']
/** 单 IP 历史累计默认最多注册 3 个账号；单 IP 每次注册默认冷却 10 分钟；全服默认 1 分钟内最多注册 1 个账号。 */
export const DEFAULT_REGISTER_MAX_PER_IP = 3
export const DEFAULT_REGISTER_IP_COOLDOWN_MS = 10 * 60 * 1000
export const DEFAULT_REGISTER_GLOBAL_COOLDOWN_MS = 60 * 1000
export const DEFAULT_REGISTRATION_PREVIEW_LIMIT_PER_10S = 30
const IDLE_SWEEP_INTERVAL_MS = 5 * 60_000
const ONLINE_PERSIST_INTERVAL_MS = 5 * 60_000

import {
  ACTIVE_POLL_ID,
  POLL_DISPLAY_AFTER_CLOSE_MS,
  POLL_DURATION_MS,
  SCHEDULE_POLL_DEF,
  buildPollClientView,
  buildPollSummary,
  isSchedulePollOptionId,
  maskPollSummary,
  validatePollVoteInput,
  type PollClientView,
  type PollPublicSummary,
  type SchedulePollOptionId,
} from '../src/game/poll.ts'
import { AccountStore, isVacantSeat, vacantSeatId, type Account } from './account-store.ts'
import { isOfficialPlayerStatRecord } from '../src/game/player-stats.ts'
import { hydrateMatchRecord, hydrateSeasonHistoryEntry } from './account-parts.ts'
import { diffWorldParts, unpackWorldParts, type SharedWorld, type WorldPartScope } from './world-parts.ts'

export type RegistrationMode = 'open' | 'invite' | 'closed'

export type AppServerOptions = {
  dataDir?: string
  staticDir?: string
  tickMs?: number
  matchQueue?: MatchQueueOptions
  /** 赛季杯赛开发期显式启用，默认关闭以保护现有生产赛程。 */
  seasonCups?: boolean
  compactAccountWrites?: boolean
  /** 上线初期回滚安全开关：开启后除 SQLite world_parts 外同步双写 world.json（默认关闭）。 */
  worldDualWrite?: boolean
  /** 后台定期导出 world.json 的间隔（毫秒，默认 0，不定时导出）。 */
  worldExportIntervalMs?: number
  /** 优雅停服（shutdown）时是否导出 world.json（默认 false）。 */
  exportWorldOnShutdown?: boolean
  now?: () => number
  /** 注册入口：open 谁都能注册；invite 需要邀请码；closed 只能登录。默认 open。 */
  registration?: RegistrationMode
  /** registration 为 invite 时的邀请码。 */
  inviteCode?: string
  /** 配置后注册必须通过 Cloudflare Turnstile 校验。 */
  turnstileSecret?: string
  /** 下发给前端的 Turnstile sitekey。 */
  turnstileSiteKey?: string
  /** 单 IP 每小时注册次数上限；0 或不填表示不限。 */
  registerLimitPerHour?: number
  /** 单 IP 历史累计最多允许注册账号数；0 或不填表示不限。 */
  registerMaxPerIp?: number
  /** 同一 IP 注册成功后的冷却间隔（毫秒）；0 或不填表示不限。 */
  registerIpCooldownMs?: number
  /** 全服两次成功注册之间的全局冷却间隔（毫秒）；0 或不填表示不限。 */
  registerGlobalCooldownMs?: number
  /** 注册可选球队列表接口单 IP 每 10 秒请求上限；0 表示不限，默认 30。 */
  registrationPreviewLimitPer10s?: number
  /** 额外永久保留用户名单（与 PROTECTED_USERNAMES 合并，忽略大小写，永不因离线被清理）。 */
  protectedUsernames?: readonly string[]
  /** 测试用内存压力钩子；省略时按 RSS / 堆占比 / 可用物理内存自动判定。 */
  memoryPressure?: () => boolean
  /** 不配置模型时，小助手仅回答内置的玩法问题。 */
  chatLlm?: ChatLlmConfig
  /** 超级AI 的 LLM 配置（可选；优先 FM_SUPER_AI_LLM_*，未配则回退小助手模型）。 */
  superAiLlm?: SuperAiLlmConfig
  /** 每赛季超级AI 球队上限（默认 3，0 关闭）。 */
  superAiCount?: number
  /** 测试注入的超级AI 模型调用函数（优先于 superAiLlm）。 */
  superAiCompleter?: SuperAiCompleter
  /** 是否开启普通 AI 俱乐部主教练 LLM 战术复盘（生产默认开启；单测注入 superAiCompleter 时默认关闭，可显式打开）。 */
  aiCoachLlmEnabled?: boolean
  /** 测试用前端构建标识；省略时自动从 staticDir/index.html 读取。 */
  buildToken?: string
}

type TrainingSettlement = {
  revision: number
  baseRevision: number
  playerId: string
  seed?: number
  startedAt?: number
  clientCardId: string
  cardId: string
  recycled: boolean
  points: number
  ca?: number
  patchComplete?: boolean
}

type AccountTrainingGame = GameState & {
  recycledCardIds?: string[]
  trainingStarts?: Record<string, TrainingSession>
  completedTrainingRounds?: Record<string, TrainingSettlement>
}

export type AppServer = {
  server: http.Server
  close: () => void
  /** 停止接收新请求，等待在途请求完成后 flush（进程退出时使用）。 */
  shutdown: () => Promise<void>
  /** 等待账号和会话落盘（正常请求由后台合并保存）。 */
  flush: () => Promise<void>
  /** 立即导出完整 world.json 快照（供运维 / 审计 / 测试使用）。 */
  exportWorldJson: () => void
  accountCount: () => number
  /** 运维 / 测试驱动一次后台队列，仍受服务器时间和统一公布规则约束。 */
  runMatchQueue: () => Promise<void>
  /** 驱动与定时器相同的一轮市场决策（运维 / 隔离测试）。 */
  runMarketTick: () => void
  /** 驱动一次超级AI 赛前决策与定时发言检查（运维 / 测试）。 */
  runSuperAiTick: () => Promise<void>
  runAiCoachTick: () => Promise<number>
  runSuperAiBanter: (complete: SuperAiCompleter) => Promise<number>
  /** 查询某支超级AI 存入 SQLite 的持久化记忆（运维 / 测试）。 */
  listSuperAiMemories: (clubId: string, options?: { counterpartAccountId?: string; limit?: number; minSeason?: number }) => import('./account-store.ts').SuperAiMemoryRecord[]
}

const WORLD_FILE = 'world.json'

export function createAppServer(options: AppServerOptions = {}): AppServer {
  const dataDir = path.resolve(options.dataDir ?? 'data')
  const staticDir = path.resolve(options.staticDir ?? 'dist')
  const explicitBuildToken = options.buildToken?.trim() || undefined
  let cachedBuildMeta: { checkedAt: number; mtimeMs: number; token?: string } = { checkedAt: 0, mtimeMs: -1 }
  function currentBuildToken(): string | undefined {
    if (explicitBuildToken) return explicitBuildToken
    const t = Date.now()
    if (t - cachedBuildMeta.checkedAt < 5000) return cachedBuildMeta.token
    cachedBuildMeta.checkedAt = t
    try {
      const indexFile = path.join(staticDir, 'index.html')
      const stat = fs.statSync(indexFile)
      if (stat.mtimeMs !== cachedBuildMeta.mtimeMs) {
        const html = fs.readFileSync(indexFile, 'utf8')
        const metaMatch = html.match(/<meta\s+name="fm-build"\s+content="([^"]+)"/i)
        const scriptMatch = !metaMatch ? html.match(/src="[^"]*\/assets\/(index-[^"]+\.js)"/i) : null
        cachedBuildMeta = { checkedAt: t, mtimeMs: stat.mtimeMs, token: metaMatch?.[1] ?? scriptMatch?.[1] }
      }
    } catch {
      cachedBuildMeta = { checkedAt: t, mtimeMs: -1, token: undefined }
    }
    return cachedBuildMeta.token
  }
  const buildTokenField = (): { buildToken?: string } => {
    const token = currentBuildToken()
    return token ? { buildToken: token } : {}
  }
  const now = options.now ?? Date.now
  const tickMs = options.tickMs ?? 30_000
  const memoryMonitor = createMemoryMonitor(options.memoryPressure)
  const registrationMode: RegistrationMode = options.registration ?? 'open'
  const inviteCode = options.inviteCode?.trim() ?? ''
  const turnstileSecret = options.turnstileSecret?.trim() ?? ''
  const turnstileSiteKey = options.turnstileSiteKey?.trim() ?? ''
  const registerLimitPerHour = Math.max(0, Math.trunc(options.registerLimitPerHour ?? 0))
  const registerMaxPerIp = Math.max(0, Math.trunc(options.registerMaxPerIp ?? 0))
  const registerIpCooldownMs = Math.max(0, Math.trunc(options.registerIpCooldownMs ?? 0))
  const registerGlobalCooldownMs = Math.max(0, Math.trunc(options.registerGlobalCooldownMs ?? 0))
  const registrationPreviewLimitPer10s = options.registrationPreviewLimitPer10s === undefined
    ? DEFAULT_REGISTRATION_PREVIEW_LIMIT_PER_10S
    : Math.max(0, Math.trunc(options.registrationPreviewLimitPer10s))
  const protectedUsernameKeys = new Set(
    [...PROTECTED_USERNAMES, ...(options.protectedUsernames ?? [])]
      .map((name) => name.trim().toLowerCase())
      .filter(Boolean),
  )
  const isProtectedAccount = (account: Pick<Account, 'username' | 'protected'>): boolean =>
    Boolean(account.protected) || protectedUsernameKeys.has(account.username.trim().toLowerCase())
  /* 邀请码模式没配邀请码会锁死注册，直接报错，避免部署后没人能注册。 */
  if (registrationMode === 'invite' && !inviteCode) throw new Error('registration=invite 需要配置 inviteCode')
  fs.mkdirSync(dataDir, { recursive: true })

  const accountStore = new AccountStore(dataDir, undefined, options.compactAccountWrites)
  const db = { accounts: accountStore.accounts }
  /** 仅因共享世界投影或按时间确定性结算在内存中推进过 revision 且已被在线客户端观测到的账号 ID（停服时补写，防重启后版本号倒退）。 */
  const ephemeralRevisionDirty = new Set<string>()
  const durableRevision = new WeakMap<Account, number>()
  const projectionRevision = new WeakMap<Account, number>()
  const durableRevisionOf = (account: Account): number => {
    const known = durableRevision.get(account)
    if (known !== undefined) return known
    durableRevision.set(account, account.revision)
    return account.revision
  }
  const persistAccount = (account: Account) => {
    ephemeralRevisionDirty.delete(account.id)
    syncUnlockedAchievements(account.game, now())
    accountStore.save(account)
    durableRevision.set(account, account.revision)
  }
  const resourcePatchCovers = (account: Account, baseRevision: number): boolean =>
    Number.isSafeInteger(baseRevision) && baseRevision <= account.revision &&
    baseRevision >= Math.max(durableRevisionOf(account), projectionRevision.get(account) ?? 0)
  // 培养热路径只依赖账号自身持久化状态与球员精力/体能，不因纯共享世界投影（projectionRevision）刷新而退化为 730KB 整档 GET。
  const trainingPatchCovers = (account: Account, baseRevision: number): boolean =>
    Number.isSafeInteger(baseRevision) && baseRevision <= account.revision &&
    baseRevision >= durableRevisionOf(account)
  const flushEphemeralRevisions = () => {
    if (ephemeralRevisionDirty.size === 0) return
    for (const account of db.accounts) {
      if (!ephemeralRevisionDirty.has(account.id)) continue
      ephemeralRevisionDirty.delete(account.id)
      accountStore.save(account)
    }
    ephemeralRevisionDirty.clear()
  }
  // 关键操作未确认落盘时，不能通过 GET、SSE 或 Agent 把内存里的结果当作已提交。
  const pendingAccountCommits = new Map<string, symbol>()
  const completedTrainingStarts = new WeakMap<Account, Map<string, { revision: number; playerId: string; startedAt: number; baseRevision: number; patchComplete: boolean }>>()
  const SATISFACTION_RECEIPT_LIMIT = 64
  const satisfactionReceipts = new Map<string, Map<string, { status: number; body: Record<string, unknown> }>>()
  function getSatisfactionReceipt(accountId: string, requestId: unknown) {
    if (typeof requestId !== 'string' || !requestId.trim()) return undefined
    return satisfactionReceipts.get(accountId)?.get(requestId.trim())
  }
  function setSatisfactionReceipt(accountId: string, requestId: unknown, entry: { status: number; body: Record<string, unknown> }) {
    if (typeof requestId !== 'string' || !requestId.trim()) return
    const key = requestId.trim()
    let map = satisfactionReceipts.get(accountId)
    if (!map) {
      map = new Map()
      satisfactionReceipts.set(accountId, map)
    }
    if (map.has(key)) map.delete(key)
    map.set(key, entry)
    while (map.size > SATISFACTION_RECEIPT_LIMIT) {
      const oldest = map.keys().next().value
      if (oldest === undefined) break
      map.delete(oldest)
    }
  }
  async function confirmAccountCommit(account: Account): Promise<boolean> {
    try {
      let commit: symbol | undefined
      while ((commit = pendingAccountCommits.get(account.id))) {
        await accountStore.flush(account.id)
        // 另一笔提交可能在等待落盘期间开始；只清除刚刚确认的那一笔。
        if (pendingAccountCommits.get(account.id) === commit) pendingAccountCommits.delete(account.id)
      }
      return true
    } catch {
      return false
    }
  }
  // Agent 接口按账号串行：客户端多开或重试时会同时序列化整份存档（约 1MB），把主线程和内存打满。
  const agentChains = new Map<string, Promise<void>>()
  async function acquireAgentSlot(accountId: string): Promise<() => void> {
    const previous = agentChains.get(accountId) ?? Promise.resolve()
    let release!: () => void
    const current = new Promise<void>((resolve) => { release = resolve })
    const chained = previous.then(() => current)
    agentChains.set(accountId, chained)
    await previous.catch(() => {})
    return () => {
      if (agentChains.get(accountId) === chained) agentChains.delete(accountId)
      release()
    }
  }
  async function withAccountSlot<T>(accountId: string, fn: () => Promise<T>): Promise<T> {
    const release = await acquireAgentSlot(accountId)
    try {
      return await fn()
    } finally {
      release()
    }
  }
  const trainingWorker = new TrainingWorkerPool()
  const tourWorker = new TrainingWorkerPool()
  const worldPath = path.join(dataDir, WORLD_FILE)
  const worldDualWrite = options.worldDualWrite === true
  const worldExportIntervalMs = options.worldExportIntervalMs ?? 0
  const exportWorldOnShutdown = options.exportWorldOnShutdown === true
  let committedWorldHashes = new Map<string, string>()
  let loadedWorld: Partial<SharedWorld> | null = null
  if (accountStore.hasWorldParts()) {
    try {
      const unpacked = unpackWorldParts(accountStore.loadWorldParts())
      loadedWorld = unpacked.world
      committedWorldHashes = unpacked.hashes
    } catch (error) {
      accountStore.close()
      throw error
    }
  } else if (fs.existsSync(worldPath)) {
    // 损坏或无权限的 world.json 必须让启动失败，不能静默创建空白新世界覆盖生产存档。
    try {
      const parsed: unknown = JSON.parse(fs.readFileSync(worldPath, 'utf8'))
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('world.json 格式错误，无法导入 world_parts')
      }
      loadedWorld = parsed as Partial<SharedWorld>
    } catch (error) {
      accountStore.close()
      throw error
    }
  }
  const sharedWorld: SharedWorld = {
    seed: loadedWorld?.seed ?? crypto.randomInt(1, 0x7fffffff),
    // 全新世界从当前时间之后的固定开球点开始；已有世界沿用其赛程，不为注册补造比赛。
    startedAt: loadedWorld?.startedAt ?? kickoffAtForRound(now(), 1),
    owners: loadedWorld?.owners ?? {},
    world: loadedWorld?.world as WorldState,
    teams: loadedWorld?.teams,
    cupOpening: loadedWorld?.cupOpening,
    classicCup: loadedWorld?.classicCup,
    freeStars: loadedWorld?.freeStars ?? [],
    reserveStars: loadedWorld?.reserveStars ?? [],
    auctions: loadedWorld?.auctions ?? [],
    auctionLog: loadedWorld?.auctionLog ?? [],
    marketVersion: loadedWorld?.marketVersion ?? 1,
    positionProfilesVersion: loadedWorld?.positionProfilesVersion,
    keeperProfilesVersion: loadedWorld?.keeperProfilesVersion,
    randomBaseCaVersion: loadedWorld ? loadedWorld.randomBaseCaVersion : 1,
    marketRandomCaVersion: loadedWorld ? loadedWorld.marketRandomCaVersion : 2,
    marketPositionBalanceVersion: loadedWorld ? loadedWorld.marketPositionBalanceVersion : 1,
    marketDailyFreshVersion: loadedWorld ? loadedWorld.marketDailyFreshVersion : 1,
    marketStagnantPruneVersion: loadedWorld ? loadedWorld.marketStagnantPruneVersion : 1,
    marketTalentBackfillVersion: loadedWorld ? loadedWorld.marketTalentBackfillVersion : 1,
    aiCardSkillsVersion: loadedWorld ? loadedWorld.aiCardSkillsVersion : 1,
    aiTierIncomeBackfillVersion: loadedWorld ? loadedWorld.aiTierIncomeBackfillVersion : 1,
    aiRolloverRecoveryVersion: loadedWorld ? loadedWorld.aiRolloverRecoveryVersion : 2,
    boardRankCalibrationVersion: loadedWorld ? loadedWorld.boardRankCalibrationVersion : 3,
    offerFloodCleanupVersion: loadedWorld ? loadedWorld.offerFloodCleanupVersion : 1,
    youthAttrBalanceVersion: loadedWorld ? loadedWorld.youthAttrBalanceVersion : 1,
    s5ZoneFixtureRebalanceVersion: loadedWorld ? loadedWorld.s5ZoneFixtureRebalanceVersion : 1,
    talentLedger: loadedWorld?.talentLedger,
    freeMarketDay: loadedWorld?.freeMarketDay,
    aiClubs: loadedWorld?.aiClubs,
    aiRound: loadedWorld?.aiRound,
    matchBook: loadedWorld?.matchBook,
    superAi: loadedWorld?.superAi,
  }
  if (sharedWorld.world) {
    ensureWorldCalendar(sharedWorld.world)
    if (sharedWorld.world.seasonCups) {
      sharedWorld.world.seasonCups.drawSeed ??= sharedWorld.seed
      for (const cup of sharedWorld.world.seasonCups.cups) if (cup.id === 'cross' && cup.name === '跨级杯') cup.name = '星联杯'
    }
  }
  const newSharedWorld = !sharedWorld.world
  if (newSharedWorld) {
    const ownerless = createOwnerlessWorld(sharedWorld.seed, sharedWorld.startedAt)
    sharedWorld.world = ownerless.world
    sharedWorld.freeStars = ownerless.freeStars
    sharedWorld.reserveStars = ownerless.reserveStars
  }
  // 初始冠军联赛 20 支球队及历史上从冠军联赛降级的球队永久锁定，即使降到先锋联赛也不开放新玩家选择；启动时补齐旧存档标记，并同步旧联赛级别简介文案。
  const renameLegacyTierStyle = (style: string | undefined): string | undefined =>
    style === '一级联赛球队。' ? '精英联赛球队。' : style === '二级联赛球队。' ? '先锋联赛球队。' : style
  const championsLockedIds = new Set<string>(INITIAL_CHAMPIONS_CLUB_IDS)
  for (const entry of sharedWorld.world.history ?? []) {
    if (Array.isArray(entry.relegations) && entry.relegations.length >= 6) {
      for (const id of entry.relegations.slice(0, 3)) championsLockedIds.add(id)
    }
  }
  for (const club of sharedWorld.world.clubs) {
    if (championsLockedIds.has(club.id) && !club.playerLocked) club.playerLocked = true
    const nextStyle = renameLegacyTierStyle(club.style)
    if (nextStyle && nextStyle !== club.style) club.style = nextStyle
  }
  if (sharedWorld.teams) {
    for (const team of Object.values(sharedWorld.teams)) {
      const nextStyle = renameLegacyTierStyle(team.style)
      if (nextStyle && nextStyle !== team.style) team.style = nextStyle
    }
  }
  if (sharedWorld.cupOpening?.teams) {
    for (const [id, team] of Object.entries(sharedWorld.cupOpening.teams)) {
      const nextStyle = renameLegacyTierStyle(team.style)
      if (nextStyle && nextStyle !== team.style) sharedWorld.cupOpening.teams[id] = Object.freeze({ ...team, style: nextStyle })
    }
  }
  // SQLite 原子交接后、world.json 更新前可能重启；以已提交的接管者为准。
  for (const { club_id, holder, initial_name } of accountStore.handovers()) {
    const account = db.accounts.find(item => item.id === holder)
    const club = sharedWorld.world.clubs.find(item => item.id === club_id)
    if (!club || !account || account.game.world?.clubs.find(item => item.id === 'player')?.squadKey !== club_id) throw new Error('俱乐部交接记录与存档不一致')
    club.initialName = initial_name
    sharedWorld.owners[club_id] = holder
    club.name = account.game.clubName
    if (sharedWorld.teams?.[club_id]) sharedWorld.teams[club_id].name = club.name
    if (isVacantSeat(holder) && sharedWorld.cupOpening?.teams[club_id]) {
      sharedWorld.cupOpening.teams[club_id] = Object.freeze({ ...sharedWorld.cupOpening.teams[club_id], name: club.name })
    }
  }
  upgradeSharedWorldNames(sharedWorld)
  // 回填并规范化历史赛季杯赛冠军（含 S2 星联杯 / 传奇杯，从玩家奖杯补齐遗漏的 championId）。
  if (sharedWorld.world) {
    const ownerByAccount = new Map(Object.entries(sharedWorld.owners).map(([clubId, accId]) => [accId, clubId]))
    for (const sc of sharedWorld.world.seasonCupHistory ?? []) {
      for (const cup of sc.cups ?? []) {
        if (cup.id === 'cross' && cup.name === '跨级杯') cup.name = '星联杯'
        if (!cup.championId) {
          const lastRound = cup.rounds.at(-1)
          const finalWinner = lastRound?.fixtures.length === 1 && lastRound.fixtures[0].played ? lastRound.fixtures[0].winnerId : undefined
          if (finalWinner) cup.championId = finalWinner
        }
      }
    }
    const trophyCupMap: Record<string, { id: 'community' | 'league' | 'champions' | 'cross' | 'legend'; name: string }> = {
      'season-community': { id: 'community', name: '社区杯' },
      'season-league': { id: 'league', name: '联盟杯' },
      'season-champions': { id: 'champions', name: '冠军杯' },
      'season-cross': { id: 'cross', name: '星联杯' },
      'season-legend': { id: 'legend', name: '传奇杯' },
    }
    for (let s = 2; s < sharedWorld.world.seasonIndex; s++) {
      for (const account of db.accounts) {
        const clubId = ownerByAccount.get(account.id)
        if (!clubId) continue
        for (const trophy of account.game?.pve?.trophies ?? []) {
          if (trophy.seasonIndex !== s) continue
          const mapped = trophyCupMap[trophy.cupId]
          if (!mapped) continue
          const history = (sharedWorld.world.seasonCupHistory ??= [])
          let seasonEntry = history.find((item) => item.seasonIndex === s)
          if (!seasonEntry) {
            seasonEntry = { version: 1, seasonIndex: s, qualificationRound: 6, createdAt: trophy.wonAt || sharedWorld.startedAt, delayedLeagueRounds: [], cups: [] }
            history.push(seasonEntry)
          }
          let cupEntry = seasonEntry.cups.find((c) => c.id === mapped.id)
          if (!cupEntry) {
            seasonEntry.cups.push({
              id: mapped.id,
              name: mapped.name,
              entrants: [clubId],
              dates: [],
              rounds: [],
              championId: clubId,
            })
          } else if (!cupEntry.championId) {
            cupEntry.championId = clubId
          }
        }
      }
    }
  }
  if (!sharedWorld.aiClubs) sharedWorld.aiClubs = seedAIClubs(sharedWorld.world, sharedWorld.seed)
  const startupOwners = new Set(Object.keys(sharedWorld.owners))
  const startupTycoonPayments = settleTycoonGrants(sharedWorld.aiClubs, sharedWorld.world.seasonIndex, startupOwners)
  syncWorldTycoons(sharedWorld.world, sharedWorld.aiClubs, startupOwners)
  if (!sharedWorld.teams || Object.keys(sharedWorld.teams).length !== sharedWorld.world.clubs.length) {
    const startupTeamSeed = sharedWorld.world.seasonIndex > 1
      ? splitSeed(sharedWorld.seed, `world-teams-${sharedWorld.world.seasonIndex}`)
      : sharedWorld.seed
    sharedWorld.teams = sharedWorld.teams && Object.keys(sharedWorld.teams).length > 0
      ? rolloverOwnerlessTeams(sharedWorld.world, startupTeamSeed, sharedWorld.teams, sharedWorld.aiClubs)
      : buildOwnerlessTeams(sharedWorld.world, startupTeamSeed, sharedWorld.aiClubs)
    // 兼容旧服务器：先保留已有账号的球队名单，不重新生成已培养的球员。
    for (const account of db.accounts) {
      const clubId = Object.keys(sharedWorld.owners).find((id) => sharedWorld.owners[id] === account.id)
      if (clubId && account.game?.roster) sharedWorld.teams[clubId] = { ...sharedWorld.teams[clubId], players: structuredClone(account.game.roster), lineup: structuredClone(account.game.lineup) }
    }
    // 旧世界按账号各自挑招牌球星；迁移时从无主 AI 球队删掉已被教练签下的球星。
    const held = new Set(db.accounts.flatMap((account) => account.game?.roster?.map((player) => player.id) ?? []))
    for (const club of sharedWorld.world.clubs) {
      if (sharedWorld.owners[club.id] || !sharedWorld.teams[club.id]) continue
      const team = sharedWorld.teams[club.id]
      if (!team.players.some((player) => held.has(player.id))) continue
      team.players = team.players.filter((player) => !held.has(player.id))
      team.starPlayerIds = team.starPlayerIds.filter((id) => !held.has(id))
      club.starPlayerIds = club.starPlayerIds.filter((id) => !held.has(id))
      team.lineup = repairLineup(team.players, team.lineup).lineup
    }
  }
  // 将旧版扩区生成的无主虚构队名（缺少 enName 的 d2z* 球队）平滑升级为统一风格的真实低级别球队名（≤7 字）。
  {
    const isLegacyExpanded = (club: WorldClub) => club.id.startsWith('d2z') && !club.enName && !sharedWorld.owners[club.id]
    const legacyExpanded = sharedWorld.world.clubs.filter(isLegacyExpanded)
    if (legacyExpanded.length) {
      const usedNames = new Set([
        ...sharedWorld.world.clubs.filter((club) => !isLegacyExpanded(club)).map((club) => club.name),
        ...db.accounts.map((account) => account.game?.clubName).filter((name): name is string => !!name),
      ])
      const byZone = new Map<number, WorldClub[]>()
      for (const club of legacyExpanded) {
        const zoneNo = Number(club.conference?.replace('zone', '') ?? '3')
        const key = Number.isInteger(zoneNo) && zoneNo >= 3 ? zoneNo : 3
        byZone.set(key, [...(byZone.get(key) ?? []), club])
      }
      const touchedDivisions = new Set<string>()
      for (const [zoneNo, clubs] of byZone) {
        const identities = pickExpandedZoneClubs(zoneNo, usedNames, clubs.length)
        clubs.forEach((club, index) => {
          const identity = identities[index]
          if (!identity) return
          const [name, enName, color] = identity
          usedNames.add(name)
          club.name = name
          club.enName = enName
          club.short = name.slice(0, 2)
          club.color = color
          club.accent = '#0f172a'
          club.style = '先锋联赛球队。'
          const team = sharedWorld.teams?.[club.id]
          if (team) {
            team.name = name
            team.enName = enName
            team.short = name.slice(0, 2)
            team.color = color
            team.accent = '#0f172a'
            team.style = '先锋联赛球队。'
          }
          if (club.conference) touchedDivisions.add(`d2-${club.conference}`)
        })
      }
      const clubNames = new Map(sharedWorld.world.clubs.map((club) => [club.id, club.name]))
      const startupDeductions = ffpDeductionsForTable(sharedWorld.world.ffpDeductionsByClub)
      for (const division of sharedWorld.world.divisions) {
        if (division.divisionId && touchedDivisions.has(division.divisionId)) {
          division.table = computeWorldTable(division.clubIds ?? [], division.fixtures, clubNames, startupDeductions)
        }
      }
    }
  }
  // 赛程迁移（一天固定 6 轮：北京时间 02/06/10/14/18/22）：共享世界与各账号同步重排未赛场次，并补齐默认没体力自动换人。
  {
    const at = now()
    migrateWorldSchedule(sharedWorld.world, at)
    ensureWorldCalendar(sharedWorld.world)
    for (const account of db.accounts) {
      if (account.game && migrateGameSchedule(account.game, at)) {
        account.revision++
        account.lastUserRevision = account.revision
        persistAccount(account)
      }
    }
  }
  // 7 人制 → 11 人制：先迁移每个账号（玩家球队补随机球员、换阵型），有教练的球队名单直接用账号里的新名单，
  // 其余 AI 球队各自补人、换阵型，世界里各队的阵型也一起换。迁移过一次之后这里什么都不做。
  {
    for (const account of db.accounts) {
      if (account.game && upgradeElevenASide(account.game)) persistAccount(account)
    }
    for (const club of sharedWorld.world.clubs) {
      if (isLegacyFormation(club.formationId)) club.formationId = elevenFormationFor(club.formationId)
    }
    for (const [clubId, team] of Object.entries(sharedWorld.teams ?? {})) {
      if (!isLegacyFormation(team.formationId) && !isLegacyFormation(team.lineup?.formationId ?? '')) continue
      const owner = db.accounts.find((account) => account.id === sharedWorld.owners[clubId])
      const ownsIt = owner?.game?.world?.clubs.find((club) => club.id === 'player')?.squadKey === clubId
      sharedWorld.teams![clubId] = ownsIt && owner
        ? { ...team, formationId: owner.game.lineup.formationId, players: structuredClone(owner.game.roster), lineup: structuredClone(owner.game.lineup) }
        : elevenAITeam(team, sharedWorld.seed)
    }
  }
  // 统一迁移账号与共享世界的实时球员；已锁定的比赛任务、回放和杯赛开赛快照不改。
  let sharedTeamsReconciled = false
  for (const account of db.accounts) {
    const posChanged = account.game ? migratePositionProfiles(account.game) : false
    const keeperChanged = account.game ? upgradeStarTraits(account.game) : false
    const wageFixed = account.game ? repairInflatedContractWages(account.game.roster) : false
    const peakBaseFixed = account.game ? repairPeakRewardBaseAttrs(account.game.roster, account.game) : false
    const ceilingBreakFixed = account.game ? reconcileCeilingBreakCards(account.game) : false
    if ((peakBaseFixed || ceilingBreakFixed) && account.game) {
      const clubId = ownedClubId(account)
      const sharedTeam = clubId ? sharedWorld.teams?.[clubId] : undefined
      if (sharedTeam) {
        const byId = new Map(account.game.roster.map((player) => [player.id, player]))
        for (let i = 0; i < sharedTeam.players.length; i++) {
          const updated = byId.get(sharedTeam.players[i].id)
          if (updated) {
            sharedTeam.players[i] = structuredClone(updated)
            sharedTeamsReconciled = true
          }
        }
      }
    }
    const hasRenewedContracts = Boolean(account.game?.roster.some((player) => (player.contract?.renewals ?? 0) > 0))
    const renewalRecal = account.game && hasRenewedContracts
      ? recalibrateLegacyRenewalWages(account.game, now())
      : { processed: false, adjusted: 0 }
    if (renewalRecal.adjusted > 0 && account.game) {
      const clubId = ownedClubId(account)
      const sharedTeam = clubId ? sharedWorld.teams?.[clubId] : undefined
      if (sharedTeam) {
        const wageById = new Map(account.game.roster.map((player) => [player.id, player.contract?.wage]))
        for (const player of sharedTeam.players) {
          const nextWage = wageById.get(player.id)
          if (nextWage !== undefined && player.contract) player.contract.wage = nextWage
        }
      }
    }
    if (posChanged || keeperChanged || wageFixed || peakBaseFixed || ceilingBreakFixed || renewalRecal.adjusted > 0) {
      account.revision++
      account.lastUserRevision = account.revision
      persistAccount(account)
    } else if (renewalRecal.processed) {
      account.revision++
      persistAccount(account)
    }
  }
  let aiCeilingBreakReconciled = false
  for (const club of sharedWorld.world.clubs) {
    if (club.isPlayer || sharedWorld.owners[club.id]) continue
    if (reconcileAIClubCeilingBreak(club.id, sharedWorld.aiClubs?.[club.id], sharedWorld.teams?.[club.id])) {
      aiCeilingBreakReconciled = true
    }
  }
  for (const team of Object.values(sharedWorld.teams ?? {})) {
    repairInflatedContractWages(team.players)
  }
  for (const player of [
    ...Object.values(sharedWorld.teams ?? {}).flatMap(team => team.players),
    ...sharedWorld.freeStars, ...sharedWorld.reserveStars,
    ...Object.values(sharedWorld.aiClubs ?? {}).flatMap(club => club.signings ?? []),
    ...Object.values(sharedWorld.world.transferTeams ?? {}).flatMap(team => team.players),
  ]) {
    migrateLivePlayerPositions(player)
    upgradeNamedKeeper(player)
  }
  // Clients cache the free-player pool by market version.
  if (sharedWorld.positionProfilesVersion !== 5 || sharedWorld.keeperProfilesVersion !== 1) {
    sharedWorld.positionProfilesVersion = 5
    sharedWorld.keeperProfilesVersion = 1
    sharedWorld.marketVersion = (sharedWorld.marketVersion ?? 1) + 1
  }
  // 方案 A 存量随机球员基础 CA 回调（自由市场 + 无主 AI 球队），不改动真人执教球队名单与进行中的竞拍。
  let rescaledLegacyRandoms = false
  if (sharedWorld.randomBaseCaVersion !== 1) {
    const activeAuctionIds = new Set((sharedWorld.auctions ?? []).map((auction) => auction.playerId))
    for (const player of sharedWorld.freeStars) {
      if (activeAuctionIds.has(player.id)) continue
      if (rescaleLegacyRandomPlayer(player)) rescaledLegacyRandoms = true
    }
    for (const [clubId, team] of Object.entries(sharedWorld.teams ?? {})) {
      if (sharedWorld.owners[clubId]) continue
      for (const player of team.players) {
        if (rescaleLegacyRandomPlayer(player)) rescaledLegacyRandoms = true
      }
    }
    for (const [clubId, clubState] of Object.entries(sharedWorld.aiClubs ?? {})) {
      if (sharedWorld.owners[clubId]) continue
      for (const player of clubState.signings ?? []) {
        if (rescaleLegacyRandomPlayer(player)) rescaledLegacyRandoms = true
      }
    }
    sharedWorld.randomBaseCaVersion = 1
    if (rescaledLegacyRandoms) sharedWorld.marketVersion = (sharedWorld.marketVersion ?? 1) + 1
  }
  // 一次性修复存量旧版偏科青训球员的属性分布（保留原基础 CA 与已获得的一线队培养差额）。
  let repairedLegacyYouthWorld = false
  if (sharedWorld.youthAttrBalanceVersion !== 1) {
    let marketYouthRepaired = false
    for (const player of sharedWorld.freeStars) {
      if (repairLegacyYouthPlayer(player)) {
        repairedLegacyYouthWorld = true
        marketYouthRepaired = true
      }
    }
    for (const player of sharedWorld.reserveStars ?? []) {
      if (repairLegacyYouthPlayer(player)) repairedLegacyYouthWorld = true
    }
    for (const team of Object.values(sharedWorld.teams ?? {})) {
      for (const player of team.players) {
        if (repairLegacyYouthPlayer(player)) repairedLegacyYouthWorld = true
      }
    }
    for (const clubState of Object.values(sharedWorld.aiClubs ?? {})) {
      for (const player of clubState.signings ?? []) {
        if (repairLegacyYouthPlayer(player)) repairedLegacyYouthWorld = true
      }
    }
    sharedWorld.youthAttrBalanceVersion = 1
    if (marketYouthRepaired) sharedWorld.marketVersion = (sharedWorld.marketVersion ?? 1) + 1
  }
  function sharedYouthOriginSources(): YouthOriginSource[] {
    const sources: YouthOriginSource[] = []
    for (const account of db.accounts) {
      if (account.game) sources.push({ ...account.game, accountId: account.id })
    }
    return sources
  }
  // 为旧存档已正式提拔（含流入自由市场或被 AI 签下）的青训球员恢复原定基础 CA 目标，并补齐 AI 队内已到期成长。
  let recoveredLegacyPromotedYouthWorld = false
  {
    const startupAt = now()
    const startupSeason = sharedWorld.world.divisions[0]
    const needsStartupRecovery = (player: Player | undefined) => Boolean(
      player?.youthOrigin
      && player.youthOrigin.promotedAt !== undefined
      && !player.youthOrigin.aiIntake
      && (!player.youthOrigin.development
        || (player.youthOrigin.development.settledAt < player.youthOrigin.development.endsAt
          && Math.min(player.youthOrigin.development.settledAt + DAY_MS, player.youthOrigin.development.endsAt) <= startupAt)),
    )
    let cachedSources: YouthOriginSource[] | undefined
    const getSources = () => (cachedSources ??= sharedYouthOriginSources())
    const fallback = { season: startupSeason, seed: sharedWorld.seed, now: startupAt }
    let marketRecovered = false
    for (const player of sharedWorld.freeStars) {
      if (needsStartupRecovery(player) && recoverLegacyPromotedYouthDevelopment(player, getSources(), fallback)) {
        recoveredLegacyPromotedYouthWorld = true
        marketRecovered = true
      }
    }
    for (const player of sharedWorld.reserveStars ?? []) {
      if (needsStartupRecovery(player) && recoverLegacyPromotedYouthDevelopment(player, getSources(), fallback)) {
        recoveredLegacyPromotedYouthWorld = true
      }
    }
    for (const club of sharedWorld.world.clubs) {
      if (club.isPlayer || sharedWorld.owners[club.id]) continue
      const team = sharedWorld.teams?.[club.id]
      const state = sharedWorld.aiClubs?.[club.id]
      if (!team?.players?.some(needsStartupRecovery) && !state?.signings?.some(needsStartupRecovery)) continue
      if (settleAIYouthGrowthForClub(team, state, startupAt, { originSources: getSources(), season: startupSeason, seed: sharedWorld.seed })) {
        recoveredLegacyPromotedYouthWorld = true
      }
    }
    if (marketRecovered) sharedWorld.marketVersion = (sharedWorld.marketVersion ?? 1) + 1
  }
  // 早期扩区（v0.4.18 前）的 d2z* 球队战术统一写死为默认均衡：按确定性洗牌补齐多样化基底战术，
  // 同步更新无主 AI 球队的基底战术（真人执教球队阵容不动）。
  migrateLegacyExpandedTactics(sharedWorld.world, sharedWorld.seed, {
    teams: sharedWorld.teams,
    owners: sharedWorld.owners,
  })
  // 存量 AI 培养卡补技能迁移：为此前已练卡但未记录技能的 AI 球队补齐培养技能（保留现有 CA 不回退）。
  let backfilledAICardSkills = false
  if (sharedWorld.aiCardSkillsVersion !== 1) {
    for (const club of sharedWorld.world.clubs) {
      if (club.isPlayer || sharedWorld.owners[club.id]) continue
      const state = sharedWorld.aiClubs?.[club.id]
      const team = sharedWorld.teams?.[club.id]
      if (state && team && backfillAICardSkills(state, team, sharedWorld.seed, sharedWorld.world.seasonIndex)) {
        backfilledAICardSkills = true
      }
    }
    sharedWorld.aiCardSkillsVersion = 1
  }
  // 一次性历史补发：此前 AI 每轮收入未传 club.tier，按二级 3 万结算；按历季真实级别补齐顶级/一级差额。
  let backfilledAITierIncome = false
  if (sharedWorld.aiTierIncomeBackfillVersion !== 1) {
    const result = backfillAITierIncome(sharedWorld.world, sharedWorld.aiClubs, sharedWorld.aiRound ?? 0, sharedWorld.owners)
    if (result.clubs > 0) {
      backfilledAITierIncome = true
      console.info(`已为 ${result.clubs} 支无主 AI 球队补发历史级别转播分成，合计 ${result.totalAmount.toLocaleString()}`)
    }
    sharedWorld.aiTierIncomeBackfillVersion = 1
  }
  // 赛季初商店技能书幂等补发：旧服重启升级后，当季无主 AI 球队立刻拿到对应级别的当季商店金书。
  const grantedAIShopBooks = grantAllAISeasonShopBooks(sharedWorld.world, sharedWorld.aiClubs, sharedWorld.seed, sharedWorld.owners) > 0
  // 一次性历史修复：恢复因旧版换季 Bug（advanceWorldSeason 提前覆盖 representative.aiTeams）被清空培养卡的存量 AI 球队，
  // 以及已扩编进高级别（如精英双区新增 d1_21..d1_40）但尚未补齐历史培养进度的新球队。
  let recoveredAITeams = false
  if (sharedWorld.aiRolloverRecoveryVersion !== 2) {
    if (sharedWorld.world.seasonIndex >= 2) {
      let caughtUpExpansion = 0
      let recoveredWiped = 0
      for (const club of sharedWorld.world.clubs) {
        if (club.isPlayer || sharedWorld.owners[club.id]) continue
        const state = sharedWorld.aiClubs[club.id] ??= createAIClub(club, splitSeed(sharedWorld.seed, `ai-club-${club.id}`))
        const team = sharedWorld.teams?.[club.id]
        if (!team) continue
        let changed = false
        if (club.tier !== 'division2' && state.trained < 30) {
          catchUpExpansionAIClub(state, club, team, sharedWorld.world.seasonIndex, sharedWorld.seed)
          if (state.trained > 0) {
            caughtUpExpansion++
            changed = true
          }
        } else if (recoverWipedAITeamCards(state, club, team, sharedWorld.world.seasonIndex, sharedWorld.seed)) {
          recoveredWiped++
          changed = true
        }
        if (changed) {
          recoveredAITeams = true
          if (sharedWorld.cupOpening?.seasonIndex === sharedWorld.world.seasonIndex && (sharedWorld.aiRound ?? 0) === 0) {
            sharedWorld.cupOpening.teams[club.id] = structuredClone(team)
          }
        }
      }
      if (caughtUpExpansion > 0 || recoveredWiped > 0) {
        console.info(`AI 球队战力修复完成：补齐高级别扩编新队 ${caughtUpExpansion} 支，恢复换季重置培养卡 ${recoveredWiped} 支`)
      }
    }
    sharedWorld.aiRolloverRecoveryVersion = 2
    recoveredAITeams = true
  }
  const healedFfpAIClubs = reconcileAIFfpCardBudgets(
    sharedWorld.world,
    sharedWorld.teams,
    sharedWorld.aiClubs,
    sharedWorld.owners,
    Math.max(1, sharedWorld.aiRound ?? 1),
  )
  if (healedFfpAIClubs.length > 0) {
    for (const clubId of healedFfpAIClubs) {
      const club = sharedWorld.world.clubs.find((item) => item.id === clubId)
      const team = sharedWorld.teams?.[clubId]
      if (club && team) syncClubLiveTactics(club, team)
    }
    recoveredAITeams = true
    console.info(`AI FFP 分级柔降配卡自愈完成：恢复 ${healedFfpAIClubs.length} 支存量白卡替补 AI 球队（${healedFfpAIClubs.join(', ')}）`)
  }
  const refreshedAILegends = reconcileAILegendBookLibraries(
    sharedWorld.world,
    sharedWorld.aiClubs,
    sharedWorld.teams,
    sharedWorld.seed,
    sharedWorld.owners,
  )
  if (refreshedAILegends.clubsWithBooks > 0 || refreshedAILegends.playersRefreshed > 0) {
    recoveredAITeams = true
    console.info(`AI 传奇书库与存量技能对齐完成：补齐 ${refreshedAILegends.clubsWithBooks} 支高阶 AI 续航/实战传奇书，重训优化 ${refreshedAILegends.playersRefreshed} 名核心球员卡面技能`)
  }
  let grantedStartupAcademyYouth = false
  // S4 上线时若共享世界已经进入该季，只给尚未提拔的无主球队补发。
  if (newSharedWorld || sharedWorld.world.seasonIndex === S4_YOUTH_COMPENSATION_SEASON) {
    const academySales = grantAllAISeasonYouth(sharedWorld.world, sharedWorld.teams ?? {}, sharedWorld.aiClubs, sharedWorld.seed, sharedWorld.freeStars, {
      owners: sharedWorld.owners,
      reservedNames: (sharedWorld.reserveStars ?? []).flatMap((player) => [player.name, player.enName]),
      onIntake: (clubId) => {
        grantedStartupAcademyYouth = true
        const opening = sharedWorld.cupOpening
        if (opening?.seasonIndex === sharedWorld.world.seasonIndex && (sharedWorld.aiRound ?? 0) === 0) {
          opening.teams[clubId] = structuredClone(sharedWorld.teams![clubId])
        }
      },
    })
    if (academySales.length) {
      sharedWorld.auctionLog = [...academySales.map(({ report }) => report).reverse(), ...(sharedWorld.auctionLog ?? [])].slice(0, 30)
      sharedWorld.marketVersion = (sharedWorld.marketVersion ?? 1) + 1
    }
  }
  // Reconcile the real-player registry, including entries added since the save was written.
  sharedWorld.reserveStars ??= []
  const startupOwnerIds = new Set(Object.values(sharedWorld.owners))
  const startupMarketDay = marketDayOf({ world: sharedWorld.world, createdAt: sharedWorld.startedAt }, now())
  // 若当日自由市场已经刷新过，新增球星批次顺延到下一个 22:30 刷新日按正常轮换分批上线，避免当天中途突然放量。
  const newStarAvailableDay = sharedWorld.freeMarketDay === startupMarketDay ? startupMarketDay + 1 : undefined
  const starAudit = reconcileWorldStars({
    world: sharedWorld.world,
    teams: sharedWorld.teams,
    humanRosters: db.accounts.filter((account) => startupOwnerIds.has(account.id)).map((account) => account.game?.roster ?? []),
    marketPool: sharedWorld.freeStars,
    reserveStars: sharedWorld.reserveStars,
    owners: sharedWorld.owners,
    ...(newStarAvailableDay !== undefined ? { newStarAvailableDay } : {}),
  })
  let releasedReserveStars = 0
  if (sharedWorld.world.seasonIndex >= 2 && sharedWorld.reserveStars.length > 0) {
    while (sharedWorld.reserveStars.length > 0) {
      const star = sharedWorld.reserveStars.shift()!
      star.releasedToMarket = true
      sharedWorld.freeStars.push(star)
      releasedReserveStars++
    }
    sharedWorld.marketVersion = (sharedWorld.marketVersion ?? 1) + 1
    console.info(`已将后备池滞留球星释放至自由市场：${releasedReserveStars} 人`)
  }
  if (starAudit.syncedClubStars > 0 || starAudit.recoveredStars > 0) {
    console.info(`全服球星核对完成：同步 AI 球星归属 ${starAudit.syncedClubStars} 人，找回失踪球星 ${starAudit.recoveredStars} 人（当前守恒 ${starAudit.totalPresent}/${starAudit.totalSeeds}）`)
    if (starAudit.recoveredStars > 0) {
      sharedWorld.marketVersion = (sharedWorld.marketVersion ?? 1) + 1
    }
  }
  const backfilledTemperatureEnvs = backfillWorldTemperatureEnvironments(sharedWorld.world, sharedWorld.seed)
  if (backfilledTemperatureEnvs > 0) {
    console.info(`已为 S${sharedWorld.world.seasonIndex} 存量赛程补齐球场气温数据：${backfilledTemperatureEnvs} 个轮次`)
  }
  // 同步各玩家存档的 season.environmentPlan（pullSharedWorld 之前未同步该字段，导致首页与赛程页仍读取旧无气温快照）。
  let syncedAccountTempPlans = 0
  for (const account of db.accounts) {
    const season = account.game?.season
    if (!season || season.index !== sharedWorld.world.seasonIndex) continue
    const ownDiv = sharedWorld.world.divisions.find((d) => d.divisionId === season.divisionId)
    if (!ownDiv?.environmentPlan || ownDiv.environmentPlan.seasonIndex !== season.index) continue
    if (!season.environmentPlan || season.environmentPlan.rounds.some((env) => typeof env?.temperature !== 'number')) {
      season.environmentPlan = structuredClone(ownDiv.environmentPlan)
      account.revision++
      account.updatedAt = now()
      persistAccount(account)
      syncedAccountTempPlans++
    }
  }
  if (syncedAccountTempPlans > 0) {
    console.info(`已同步 ${syncedAccountTempPlans} 个账号的 S${sharedWorld.world.seasonIndex} 球场气温计划`)
  }
  const reconciledStars = starAudit.syncedClubStars > 0 || starAudit.recoveredStars > 0 || releasedReserveStars > 0 || backfilledTemperatureEnvs > 0
  // 以前 AI 买进来的球员没排进首发（只修“不合法”的阵容），一直坐在名单外：无主的 AI 球队按名单重排一次。
  // 有教练的球队阵容是教练自己排的，不动；同时确保所有全服球队（含历史 AI 球队）球衣号码唯一且 AI 无 0 号。
  let repairedTeamNumbers = false
  for (const [clubId, team] of Object.entries(sharedWorld.teams ?? {})) {
    if (team?.players?.length && ensureUniqueShirtNumbers(team.players, { allowZero: !!sharedWorld.owners[clubId] })) {
      repairedTeamNumbers = true
    }
  }
  refreshAILineups(Object.entries(sharedWorld.teams ?? {}).filter(([clubId]) => !sharedWorld.owners[clubId]).map(([, team]) => team))
  syncAllClubLiveTactics(sharedWorld.world, sharedWorld.teams)
  if (!sharedWorld.matchBook) {
    sharedWorld.matchBook = emptyMatchBook()
    for (const account of db.accounts) {
      Object.assign(sharedWorld.matchBook.injuries, account.game?.injuries)
      Object.assign(sharedWorld.matchBook.suspensions, account.game?.suspensions)
      Object.assign(sharedWorld.matchBook.yellowCounts, account.game?.yellowCounts)
      Object.assign(sharedWorld.matchBook.appearances, account.game?.appearances)
    }
  }
  let sharedWorldVersion = 1
  let sharedTeamsPublicVersion = 1
  let sharedMatchBookVersion = 1
  let chemistryIndexVer = -1
  let chemistryIndexStore: Chemistry | undefined
  let chemistryIndex: Map<string, [string, PairChemistry][]> | null = null
  let chemistryIndexTimer: ReturnType<typeof setTimeout> | null = null
  const CHEMISTRY_INDEX_IDLE_MS = 2 * 60_000
  function invalidateChemistryIndex(): void {
    chemistryIndexVer = -1
    chemistryIndex = null
    if (chemistryIndexTimer) {
      clearTimeout(chemistryIndexTimer)
      chemistryIndexTimer = null
    }
  }
  function touchChemistryIndex(): void {
    if (chemistryIndexTimer) clearTimeout(chemistryIndexTimer)
    chemistryIndexTimer = setTimeout(() => {
      chemistryIndexTimer = null
      chemistryIndex = null
    }, CHEMISTRY_INDEX_IDLE_MS)
    chemistryIndexTimer.unref?.()
  }
  function chemistryForOwnPlayers(ids: Set<string>, at: number, gameDayMs?: number): Chemistry {
    const store = sharedWorld.matchBook?.chemistry
    if (!chemistryIndex || chemistryIndexVer !== sharedMatchBookVersion || chemistryIndexStore !== store) {
      chemistryIndex = buildChemistryPlayerIndex(store)
      chemistryIndexVer = sharedMatchBookVersion
      chemistryIndexStore = store
    }
    touchChemistryIndex()
    return chemistryForPlayersFromIndex(chemistryIndex, ids, at, gameDayMs, { shareValues: true })
  }
  const frozenAppearanceCache = new Map<string, { source: number[]; frozen: number[] }>()
  function frozenAppearanceOf(playerId: string): number[] | undefined {
    const raw = sharedWorld.matchBook?.appearances[playerId]
    if (!raw) return undefined
    const cached = frozenAppearanceCache.get(playerId)
    if (cached && cached.source === raw) return cached.frozen
    const frozen = Object.freeze([...raw]) as number[]
    frozenAppearanceCache.set(playerId, { source: raw, frozen })
    return frozen
  }
  let worldDirty = startupTycoonPayments > 0 || rescaledLegacyRandoms || repairedLegacyYouthWorld || recoveredLegacyPromotedYouthWorld || backfilledAICardSkills || backfilledAITierIncome || grantedAIShopBooks || recoveredAITeams || reconciledStars || grantedStartupAcademyYouth || sharedTeamsReconciled || aiCeilingBreakReconciled || repairedTeamNumbers
  let worldWriteUrgent = false
  let worldPendingFullScan = true
  let worldPendingIncludeChemistry = true
  const worldPendingScopes = new Set<WorldPartScope>()
  const worldPendingTeamIds = new Set<string>()
  const worldPendingAiClubIds = new Set<string>()
  let worldCommitGen = 0
  let worldDirtySinceExport = !fs.existsSync(worldPath)
  let worldWriteTimer: ReturnType<typeof setTimeout> | null = null
  let worldWriteTimerDelayMs = 0
  let worldWriteInFlight: Promise<void> | null = null
  let worldExportInFlight: Promise<void> | null = null
  let worldPersistDeferDepth = 0

  type PendingWorldWork = {
    fullScan: boolean
    includeChemistry: boolean
    scopes: Set<WorldPartScope>
    teamIds: Set<string>
    aiClubIds: Set<string>
    urgent: boolean
  }

  function takePendingWorldWork(forceFullScan = false): PendingWorldWork {
    const work: PendingWorldWork = {
      fullScan: forceFullScan || worldPendingFullScan || committedWorldHashes.size === 0,
      includeChemistry: forceFullScan || worldPendingIncludeChemistry || committedWorldHashes.size === 0,
      scopes: new Set(worldPendingScopes),
      teamIds: new Set(worldPendingTeamIds),
      aiClubIds: new Set(worldPendingAiClubIds),
      urgent: worldWriteUrgent,
    }
    worldDirty = false
    worldWriteUrgent = false
    worldPendingFullScan = false
    worldPendingIncludeChemistry = false
    worldPendingScopes.clear()
    worldPendingTeamIds.clear()
    worldPendingAiClubIds.clear()
    return work
  }

  function restorePendingWorldWork(work: PendingWorldWork): void {
    worldDirty = true
    if (work.urgent) worldWriteUrgent = true
    if (work.fullScan) worldPendingFullScan = true
    if (work.includeChemistry) worldPendingIncludeChemistry = true
    for (const scope of work.scopes) worldPendingScopes.add(scope)
    for (const id of work.teamIds) worldPendingTeamIds.add(id)
    for (const id of work.aiClubIds) worldPendingAiClubIds.add(id)
  }

  function exportWorldJsonSync(): void {
    const gen = worldCommitGen
    writeJsonChunkedSync(worldPath, sharedWorld)
    if (gen === worldCommitGen) worldDirtySinceExport = false
  }

  async function exportWorldJsonAsync(): Promise<void> {
    if (worldExportInFlight) return worldExportInFlight
    const gen = worldCommitGen
    const run = writeJsonChunkedAsync(worldPath, sharedWorld, memoryMonitor.isUnderPressure, () => !closed && gen === worldCommitGen)
      .then(() => {
        if (gen === worldCommitGen) worldDirtySinceExport = false
      })
      .catch((error) => {
        console.error('world.json 导出失败', error)
      })
      .finally(() => {
        if (worldExportInFlight === run) worldExportInFlight = null
      })
    worldExportInFlight = run
    return run
  }

  function flushWorldSync(forceFullScan = false, account?: Account): void {
    if (worldWriteTimer) { clearTimeout(worldWriteTimer); worldWriteTimer = null; worldWriteTimerDelayMs = 0 }
    // 先同步等待在途 SQLite worker 批次提交并刷新 committedWorldHashes，防止旧快照反覆盖新状态。
    accountStore.waitForInFlightSync()
    if (!worldDirty && !forceFullScan && !account) return
    const work = takePendingWorldWork(forceFullScan)
    const diff = diffWorldParts(sharedWorld, committedWorldHashes, {
      fullScan: work.fullScan,
      includeChemistry: work.includeChemistry,
      scopes: work.scopes,
      teamIds: work.teamIds,
      aiClubIds: work.aiClubIds,
    }, now())
    if (diff.upserts.length || diff.deletes.length || account) {
      try {
        accountStore.writeWorldPartsSync(diff.upserts, diff.deletes, account)
      } catch (error) {
        restorePendingWorldWork(work)
        throw error
      }
      committedWorldHashes = diff.nextHashes
      worldCommitGen++
      worldDirtySinceExport = true
    }
    if (worldDualWrite && (diff.upserts.length || diff.deletes.length || !fs.existsSync(worldPath))) {
      try { exportWorldJsonSync() }
      catch (error) {
        if (!account) throw error
        console.error('world.json 导出失败，SQLite 已提交', error)
      }
    }
  }

  async function flushWorldAsync(): Promise<void> {
    if (worldWriteTimer) { clearTimeout(worldWriteTimer); worldWriteTimer = null; worldWriteTimerDelayMs = 0 }
    while (worldWriteInFlight || (worldDirty && !closed)) {
      if (worldWriteInFlight) { await worldWriteInFlight; continue }
      if (!worldDirty || closed) break
      let wrote = false
      const run = accountStore.writeWorldPartsAsync(() => {
        if (!worldDirty) return null
        const work = takePendingWorldWork(false)
        const diff = diffWorldParts(sharedWorld, committedWorldHashes, {
          fullScan: work.fullScan,
          includeChemistry: work.includeChemistry,
          scopes: work.scopes,
          teamIds: work.teamIds,
          aiClubIds: work.aiClubIds,
        }, now())
        if (!diff.upserts.length && !diff.deletes.length) return null
        return {
          upserts: diff.upserts,
          deletes: diff.deletes,
          onSettled: (ok) => {
            if (ok) {
              committedWorldHashes = diff.nextHashes
              worldCommitGen++
              worldDirtySinceExport = true
              wrote = true
            } else {
              restorePendingWorldWork(work)
            }
          },
        }
      })
        .then(async () => {
          if (worldDualWrite && wrote && !closed) await exportWorldJsonAsync()
        })
        .catch((error) => {
          console.error('world_parts 异步写入失败', error)
          throw error
        })
        .finally(() => { if (worldWriteInFlight === run) worldWriteInFlight = null })
      worldWriteInFlight = run
      await run
    }
  }

  const WORLD_WRITE_URGENT_MS = 300
  const WORLD_WRITE_LAZY_MS = 5 * 60_000
  function scheduleWorldWrite(): void {
    if (closed || worldWriteInFlight) return
    const delayMs = worldWriteUrgent ? WORLD_WRITE_URGENT_MS : WORLD_WRITE_LAZY_MS
    if (worldWriteTimer) {
      if (delayMs >= worldWriteTimerDelayMs) return
      clearTimeout(worldWriteTimer)
      worldWriteTimer = null
    }
    worldWriteTimerDelayMs = delayMs
    worldWriteTimer = setTimeout(() => {
      worldWriteTimer = null
      worldWriteTimerDelayMs = 0
      if (!worldDirty || closed) return
      void flushWorldAsync().catch(() => {
        if (!closed) scheduleWorldWrite()
      })
    }, delayMs)
    worldWriteTimer.unref?.()
  }

  type PersistWorldReason = {
    world?: boolean
    teams?: boolean
    matchBook?: boolean
    immediate?: boolean
    lowPriority?: boolean
    /** 仅在严格审计过的窄热路径 / 低优先级路径启用增量扫描；其他路径一律走全部分节内容哈希比较兜底。 */
    incremental?: boolean
    parts?: readonly WorldPartScope[]
    teamIds?: readonly string[]
    aiClubIds?: readonly string[]
  }
  function persistWorld(reason: PersistWorldReason = { world: true, teams: true, matchBook: true }): void {
    if (reason.world) sharedWorldVersion++
    if (reason.teams) sharedTeamsPublicVersion++
    if (reason.matchBook) sharedMatchBookVersion++
    worldDirty = true
    if (!reason.lowPriority) worldWriteUrgent = true
    if (reason.incremental) {
      if (reason.world) worldPendingScopes.add('world')
      if (reason.matchBook) worldPendingScopes.add('matchBook:chemistry')
      if (reason.parts) for (const scope of reason.parts) worldPendingScopes.add(scope)
      if (reason.teamIds) for (const id of reason.teamIds) worldPendingTeamIds.add(id)
      if (reason.aiClubIds) for (const id of reason.aiClubIds) worldPendingAiClubIds.add(id)
    } else {
      worldPendingFullScan = true
      if (reason.matchBook !== false) worldPendingIncludeChemistry = true
      if (reason.parts) for (const scope of reason.parts) worldPendingScopes.add(scope)
      if (reason.teamIds) for (const id of reason.teamIds) worldPendingTeamIds.add(id)
      if (reason.aiClubIds) for (const id of reason.aiClubIds) worldPendingAiClubIds.add(id)
    }
    if (worldPersistDeferDepth > 0 && !reason.immediate) return
    if (tickMs === 0 || reason.immediate) {
      flushWorldSync()
    } else {
      scheduleWorldWrite()
    }
  }

  function withDeferredWorldPersist<T>(fn: () => T): T {
    worldPersistDeferDepth++
    try {
      return fn()
    } finally {
      worldPersistDeferDepth--
      if (worldPersistDeferDepth === 0 && worldDirty) {
        if (tickMs === 0) flushWorldSync()
        else scheduleWorldWrite()
      }
    }
  }

  // 启动落盘：首次从 world.json 导入或新建时原子写入全部 world_parts；已有 world_parts 时仅提交启动迁移变更的分节。
  worldDirty = true
  worldPendingFullScan = true
  worldPendingIncludeChemistry = true
  flushWorldSync()

  type AccountSyncState = {
    worldVer: number
    fixturesVer: number
    teamsVer: number
    marketVer: number
    matchBookVer: number
    chemistryRosterKey?: string
    worldSeason: number
    migratedGame?: GameState
  }
  const accountSync = new WeakMap<Account, AccountSyncState>()
  const accountYouthRevision = new WeakMap<Account, number>()
  for (const account of db.accounts) accountYouthRevision.set(account, account.revision)
  const youthRevisionOf = (account: Account): number => {
    const existing = accountYouthRevision.get(account)
    if (existing !== undefined) return existing
    accountYouthRevision.set(account, account.revision)
    return account.revision
  }
  const markYouthChanged = (account: Account): void => {
    accountYouthRevision.set(account, account.revision)
  }
  const syncOf = (account: Account): AccountSyncState => {
    let state = accountSync.get(account)
    if (!state) {
      state = { worldVer: 0, fixturesVer: 0, teamsVer: 0, marketVer: 0, matchBookVer: 0, worldSeason: -1 }
      accountSync.set(account, state)
    }
    return state
  }
  const chatMessages = accountStore.loadChat(dataDir)
  const pollWindow = accountStore.ensurePollWindow(ACTIVE_POLL_ID, now(), POLL_DURATION_MS)
  type StoredPollVote = {
    accountId: string
    clubName: string
    optionId: SchedulePollOptionId
    comment: string
    votedAt: number
    updatedAt: number
  }
  const pollVotes = new Map<string, StoredPollVote>()
  for (const row of accountStore.loadPollVotes(ACTIVE_POLL_ID)) {
    if (!isSchedulePollOptionId(row.optionId)) continue
    pollVotes.set(row.accountId, { ...row, optionId: row.optionId })
  }
  let pollVersion = 1
  const activePollVisible = (t = now()): boolean => t < pollWindow.closesAt + POLL_DISPLAY_AFTER_CLOSE_MS
  const pollSummarySnapshot = (t = now()): PollPublicSummary =>
    buildPollSummary(SCHEDULE_POLL_DEF, pollWindow, pollVotes.values(), t, pollVersion)
  const pollPublicSummary = (t = now()): PollPublicSummary | null =>
    activePollVisible(t) ? pollSummarySnapshot(t) : null
  const pollClientView = (account: Account, t = now()): PollClientView | null => {
    const summary = pollPublicSummary(t)
    if (!summary) return null
    const vote = pollVotes.get(account.id)
    return buildPollClientView(
      summary,
      vote
        ? {
            optionId: vote.optionId,
            ...(vote.comment ? { comment: vote.comment } : {}),
            votedAt: vote.votedAt,
            updatedAt: vote.updatedAt,
          }
        : null,
    )
  }
  const accountClubName = (account: Account | undefined): string => normalizeChatText(account?.game?.clubName)
  // 旧记录只把已确认的 @用户名 改为队名，不把普通正文或伪造的 @ 变成提醒。
  const historicalChatClubs = new Map(chatMessages.map(message => [message.accountId, message.clubName]))
  for (const message of chatMessages) {
    if (!message.mentions?.length) continue
    const oldNames = new Map<string, string>()
    for (const target of message.mentions) {
      if (!target.clubName && target.username) {
        target.clubName = target.accountId === CHAT_ASSISTANT_ID ? CHAT_ASSISTANT_NAME
          : accountClubName(db.accounts.find(account => account.id === target.accountId)) || historicalChatClubs.get(target.accountId) || '教练'
        oldNames.set(chatUsernameKey(target.username), target.clubName)
      }
      delete target.username
    }
    if (!oldNames.size) continue
    let end = 0
    let text = ''
    for (const token of chatMentionTokens(message.text)) {
      const name = oldNames.get(chatUsernameKey(token.username))
      if (!name) continue
      text += message.text.slice(end, token.start) + `@${name}`
      end = token.end
    }
    message.text = text + message.text.slice(end)
  }
  // 凡在全服聊天发过言或在保留用户名单中的账号，自动把永久保留标记绑定到账号 ID（改名/历史消息滚动后均永不失效）。
  const chattedAccountIds = new Set(chatMessages.map((msg) => msg.accountId).filter(Boolean))
  for (const account of db.accounts) {
    if (isVacantSeat(account.id) || account.protected) continue
    if (chattedAccountIds.has(account.id) || protectedUsernameKeys.has(account.username.trim().toLowerCase())) {
      account.protected = true
      persistAccount(account)
    }
  }
  const persistChat = () => accountStore.updateChat(chatMessages)
  const chatLastSentAt = new Map<string, number>()
  let chatSeq = 0
  const chatId = (at: number) => `${at.toString(36)}-${(++chatSeq).toString(36)}-${crypto.randomBytes(3).toString('hex')}`
  const sessions = accountStore.sessions
  type EventClient = {
    res: ServerResponse
    sink: SseSink
    id: string
    token: string
    lazyCup: boolean
    slim: boolean
    delta: boolean
    lastRevision: number
    lastDigest: GameSectionDigest | null
    queue: Promise<void>
    pendingBroadcast: { source?: string } | null
    /** 本连接正在观战的杯赛（复用同一条 SSE，离场/断线即取消）。 */
    spectate: Set<string>
    closed: boolean
    cleanup?: () => void
  }
  const clients = new Map<string, Set<EventClient>>()
  const connectedPlayerCount = () => clients.size
  const chatAssistant = createChatAssistant(options.chatLlm, now, {
    onlinePlayers: connectedPlayerCount,
    seasonIndex: () => sharedWorld.world.seasonIndex,
    strongestPlayers: () => highestPublicCA(publicLeaguePlayerRatings()),
    cupChampions: (id) => seasonCupChampions({ world: sharedWorld.world }, id).map(entry => {
      const club = sharedWorld.world.clubs.find(item => item.id === entry.championId || item.squadKey === entry.championId)
      const legend = club ? undefined : legendCupMetaById(entry.championId)
      return {
        seasonIndex: entry.seasonIndex,
        clubName: club ? worldClubSource(club).name : legend?.name,
        clubId: club ? canonicalClubId(club) : legend?.id,
      }
    }),
    nextLeagueAt: (after) => {
      let next: number | undefined
      for (const division of sharedWorld.world.divisions) {
        for (const fixture of division.fixtures) {
          const at = fixture.kickoffAt
          if (!fixture.played && typeof at === 'number' && Number.isFinite(at) && at > after && (next === undefined || at < next)) next = at
        }
      }
      return next
    },
    announcedRestartAt: () => currentRestartNotice()?.restartAt,
    registrationMode,
  })
  const lastBrowserActivityAt = new Map<string, number>()
  const RECENT_BROWSER_WINDOW_MS = 2 * 60 * 1000
  const touchBrowserActivity = (accountId: string): void => {
    lastBrowserActivityAt.set(accountId, now())
  }
  const onlinePlayerStats = () => {
    const t = now()
    let onlineConnections = 0
    for (const group of clients.values()) onlineConnections += group.size
    let recentBrowserPlayers = 0
    for (const [id, at] of lastBrowserActivityAt) {
      if (t - at < RECENT_BROWSER_WINDOW_MS) recentBrowserPlayers++
      else lastBrowserActivityAt.delete(id)
    }
    return {
      onlinePlayers: connectedPlayerCount(),
      onlineConnections,
      recentBrowserPlayers,
    }
  }
  const registerAttempts = new Map<string, number[]>()
  const registrationPreviewAttempts = new Map<string, number[]>()
  const registeredByIp = new Map<string, number[]>()
  let lastGlobalRegisteredAt = -Infinity
  for (const entry of accountStore.loadRegistrationHistory()) {
    const key = entry.ip.startsWith('::ffff:') ? entry.ip.slice(7).toLowerCase() : entry.ip.toLowerCase()
    const list = registeredByIp.get(key) ?? []
    list.push(entry.createdAt)
    registeredByIp.set(key, list)
    if (entry.createdAt > lastGlobalRegisteredAt) lastGlobalRegisteredAt = entry.createdAt
  }
  const REGISTRATION_CLUBS_CACHE_MS = 2000
  let registrationClubsCache: { key: string; at: number; clubs: ReturnType<typeof publicWorldClub>[] } | null = null
  let lastRegistrationClubsAdvanceAt = -Infinity
  const invalidateRegistrationClubsCache = (): void => {
    registrationClubsCache = null
  }
  const credentialFailAttempts = new Map<string, number[]>()
  const CREDENTIAL_FAIL_LIMIT = 10
  const CREDENTIAL_FAIL_WINDOW_MS = 15 * 60 * 1000
  const isCredentialRateLimited = (accountId: string): boolean => {
    const at = now()
    const recent = (credentialFailAttempts.get(accountId) ?? []).filter((stamp) => at - stamp < CREDENTIAL_FAIL_WINDOW_MS)
    if (recent.length) credentialFailAttempts.set(accountId, recent)
    else credentialFailAttempts.delete(accountId)
    return recent.length >= CREDENTIAL_FAIL_LIMIT
  }
  const recordCredentialFail = (accountId: string): void => {
    const at = now()
    const recent = (credentialFailAttempts.get(accountId) ?? []).filter((stamp) => at - stamp < CREDENTIAL_FAIL_WINDOW_MS)
    recent.push(at)
    credentialFailAttempts.set(accountId, recent)
  }
  let closed = false

  function isAccountOnlineNow(account: Account): boolean {
    return (clients.get(account.id)?.size ?? 0) > 0
  }

  function isAccountAITakeover(account: Account, at = now()): boolean {
    if (isVacantSeat(account.id)) return true
    if (isAccountOnlineNow(account)) return false
    const lastOnline = account.lastOnlineAt ?? account.createdAt
    return at - lastOnline > AI_TAKEOVER_INACTIVE_MS
  }

  /** 只返回球队 ID 和公开执教状态，不带账号 ID、在线时间或球员名单。 */
  function clubCoaches(): Record<string, 'human' | 'takeover' | 'superAi'> {
    const accounts = new Map(db.accounts.map(account => [account.id, account]))
    const result: Record<string, 'human' | 'takeover' | 'superAi'> = {}
    const at = now()
    for (const [clubId, ownerId] of Object.entries(sharedWorld.owners)) {
      const owner = accounts.get(ownerId)
      if (owner && !isVacantSeat(ownerId)) result[clubId] = isAccountAITakeover(owner, at) ? 'takeover' : 'human'
    }
    for (const id of superAiDirector.clubIds()) {
      if (!result[id]) result[id] = 'superAi'
    }
    return result
  }

  function touchAccountOnline(account: Account, forcePersist = false): void {
    const t = now()
    const prev = account.lastOnlineAt
    const wasTakeover = prev !== undefined && t - prev > AI_TAKEOVER_INACTIVE_MS
    const newSeason = account.lastOnlineSeason !== sharedWorld.world.seasonIndex
    account.lastOnlineSeason = sharedWorld.world.seasonIndex
    account.lastOnlineAt = t
    if (!closed && (newSeason || forcePersist || prev === undefined || wasTakeover || t - prev >= ONLINE_PERSIST_INTERVAL_MS)) {
      persistAccount(account)
    }
  }
  function usesLegacyCupPool(): boolean {
    return sharedWorld.world.seasonCupMode !== 1 || db.accounts.some(account => hasActiveLegacyCup(account.game))
  }
  let cachedCupOpening: { seasonIndex: number; teams: Record<string, AITeam>; list: AITeam[] } | null = null
  function freezeCupOpeningTeams(teams: Record<string, AITeam>): AITeam[] {
    const list = Object.values(teams)
    for (const team of list) {
      if (!Object.isFrozen(team)) Object.freeze(team)
    }
    return list
  }
  function cupOpeningTeams(): AITeam[] | undefined {
    if (!usesLegacyCupPool()) {
      cachedCupOpening = null
      if (sharedWorld.cupOpening !== undefined) {
        delete sharedWorld.cupOpening
        persistWorld({ world: false, teams: false, matchBook: false, incremental: true, parts: ['cupOpening'] })
      }
      return undefined
    }
    if (sharedWorld.cupOpening?.seasonIndex !== sharedWorld.world.seasonIndex) {
      sharedWorld.cupOpening = { seasonIndex: sharedWorld.world.seasonIndex, teams: structuredClone(sharedWorld.teams ?? {}) }
      freezeCupOpeningTeams(sharedWorld.cupOpening.teams)
      persistWorld({ world: false, teams: false, matchBook: false })
    }
    if (!cachedCupOpening || cachedCupOpening.seasonIndex !== sharedWorld.cupOpening.seasonIndex || cachedCupOpening.teams !== sharedWorld.cupOpening.teams) {
      cachedCupOpening = {
        seasonIndex: sharedWorld.cupOpening.seasonIndex,
        teams: sharedWorld.cupOpening.teams,
        list: freezeCupOpeningTeams(sharedWorld.cupOpening.teams),
      }
    }
    return cachedCupOpening.list
  }

  // 全服共享只读快照池：避免 59 个账号在堆内存里各自深拷贝 19 支 AI 球队、4 个其他赛区、赛季杯赛历史与储备球星。
  const AI_TEAM_COMPARE_IGNORE = new Set(['condition', 'energy', 'recoveryAt', 'energyAt'])
  const frozenTeamCache = new Map<string, { version: number; team: AITeam }>()
  function frozenSharedTeam(clubId: string, liveTeam: AITeam): AITeam {
    const cached = frozenTeamCache.get(clubId)
    if (cached) {
      if (cached.version === sharedTeamsPublicVersion) return cached.team
      if (deepEqual(cached.team, liveTeam, AI_TEAM_COMPARE_IGNORE)) {
        cached.version = sharedTeamsPublicVersion
        return cached.team
      }
    }
    const frozen = Object.freeze(structuredClone(liveTeam))
    frozenTeamCache.set(clubId, { version: sharedTeamsPublicVersion, team: frozen })
    return frozen
  }

  let cachedWorldBase: {
    version: number
    divisions: ReadonlyArray<SeasonState>
    divisionFixtures: ReadonlyArray<ReadonlyArray<Fixture>>
    clubs: ReadonlyArray<WorldClub>
    history: WorldState['history']
    dailyBestXI?: WorldState['dailyBestXI']
    seasonCups?: WorldState['seasonCups']
    seasonCupHistory?: WorldState['seasonCupHistory']
  } | null = null
  let cachedWorldStarAges: { worldVersion: number; marketVersion: number; starAges: Record<string, number> } | null = null
  function sharedWorldReadOnlyCache(): WorldForClubReadOnlyCache {
    if (!cachedWorldBase || cachedWorldBase.version !== sharedWorldVersion) {
      // 各赛区只克隆冻结一份规范 Fixture，既用于其他赛区只读视图，也用于本赛区非本队 90% 赛程的跨账号引用共享。
      const divisionFixtures = sharedWorld.world.divisions.map((division) =>
        Object.freeze(division.fixtures.map((fixture) => Object.freeze(structuredClone(fixture)))),
      )
      const divisions = sharedWorld.world.divisions.map((division, idx) => {
        const { fixtures: _omit, awardRace: _race, ...rest } = division
        return Object.freeze({ ...structuredClone(rest), fixtures: divisionFixtures[idx] as Fixture[] })
      })
      const clubs = Object.freeze(sharedWorld.world.clubs.map((club) => Object.freeze(structuredClone(club))))
      const history = Object.freeze(structuredClone(sharedWorld.world.history)) as WorldState['history']
      cachedWorldBase = {
        version: sharedWorldVersion,
        divisions,
        divisionFixtures,
        clubs,
        history,
        ...(sharedWorld.world.dailyBestXI ? { dailyBestXI: Object.freeze(structuredClone(sharedWorld.world.dailyBestXI)) } : {}),
        ...(sharedWorld.world.seasonCups ? { seasonCups: Object.freeze(structuredClone(sharedWorld.world.seasonCups)) } : {}),
        ...(sharedWorld.world.seasonCupHistory?.length
          ? { seasonCupHistory: Object.freeze(structuredClone(sharedWorld.world.seasonCupHistory)) as WorldState['seasonCupHistory'] }
          : {}),
      }
    }
    if (!cachedWorldStarAges || cachedWorldStarAges.worldVersion !== sharedWorldVersion || cachedWorldStarAges.marketVersion !== market.version) {
      const starAges: Record<string, number> = { ...sharedWorld.world.starAges }
      for (const player of market.pool) delete starAges[player.id]
      cachedWorldStarAges = {
        worldVersion: sharedWorldVersion,
        marketVersion: market.version,
        starAges: Object.freeze(starAges),
      }
    }
    return {
      divisions: cachedWorldBase.divisions,
      divisionFixtures: cachedWorldBase.divisionFixtures,
      clubs: cachedWorldBase.clubs,
      history: cachedWorldBase.history,
      starAges: cachedWorldStarAges.starAges,
      ...(cachedWorldBase.dailyBestXI !== undefined ? { dailyBestXI: cachedWorldBase.dailyBestXI } : {}),
      ...(cachedWorldBase.seasonCups !== undefined ? { seasonCups: cachedWorldBase.seasonCups } : {}),
      ...(cachedWorldBase.seasonCupHistory !== undefined ? { seasonCupHistory: cachedWorldBase.seasonCupHistory } : {}),
    }
  }

  let cachedFrozenReserveStars: { source: Player[]; frozen: Player[] } | null = null
  function frozenSharedReserveStars(): Player[] {
    if (!cachedFrozenReserveStars || cachedFrozenReserveStars.source !== sharedWorld.reserveStars) {
      cachedFrozenReserveStars = {
        source: sharedWorld.reserveStars,
        frozen: Object.freeze(structuredClone(sharedWorld.reserveStars)) as Player[],
      }
    }
    return cachedFrozenReserveStars.frozen
  }

  function hydrateAccountMatchRecord(accountId: string, record: GameState['matchHistory'][number]): GameState['matchHistory'][number] {
    if (!record.detailDeferred) return record
    return hydrateMatchRecord(record, accountStore.getMatchDetail(accountId, record.id))
  }

  /** 有权威比赛任务时，以本人已结束且已公布的比赛结果为准，不信客户端摘要。 */
  function publishedAccountMatchRecord(account: Account, summary: GameState['matchHistory'][number]): GameState['matchHistory'][number] | undefined {
    const entry = matchQueue.entries.get(summary.id)
    if (!entry) return hydrateAccountMatchRecord(account.id, summary)
    if (entry.status !== 'published' || now() < entry.kickoffAt + LEAGUE_REALTIME_MS) return undefined
    try {
      const { input, result } = matchQueue.read(summary.id)
      // 用开赛锁定时的教练账号确认归属，不能由后来接管同一俱乐部的账号冒领历史轨迹。
      const coached = input.home.coachId === account.id ? input.home : input.away.coachId === account.id ? input.away : undefined
      if (!coached || input.id !== summary.id || result.id !== summary.id || result.record.id !== summary.id) return undefined
      const record = recordForClub(input, result, coached.team.id)
      if (summary.styleImprintGains) record.styleImprintGains = summary.styleImprintGains
      return record
    } catch { return undefined }
  }

  function hydrateAccountGameForFullResponse(account: Account, game: GameState): void {
    const needsMatchDetails = game.matchHistory.some((r) => r.detailDeferred) || game.challengeHistory.some((r) => r.detailDeferred)
    if (needsMatchDetails) {
      const details = accountStore.getAllMatchDetails(account.id)
      if (details.size > 0) {
        game.matchHistory = game.matchHistory.map((r) => r.detailDeferred ? hydrateMatchRecord(r, details.get(r.id)) : r)
        game.challengeHistory = game.challengeHistory.map((r) => r.detailDeferred ? hydrateMatchRecord(r, details.get(r.id)) : r)
      }
    }
    const needsSeasonFixtures = (game.seasonHistory ?? []).some((s) => !s.fixtures?.length)
    if (needsSeasonFixtures && game.seasonHistory) {
      const fixturesBySeason = accountStore.getAllSeasonHistoryFixtures(account.id)
      if (fixturesBySeason.size > 0) {
        game.seasonHistory = game.seasonHistory.map((s) => hydrateSeasonHistoryEntry(s, fixturesBySeason.get(s.index)))
      }
    }
  }
  const matchQueue = new MatchQueue(path.join(dataDir, 'match-jobs'), {
    ...options.matchQueue,
    onResultUpdated: (id) => {
      liveStates.delete(id)
      liveTraceHeaders.delete(id)
      invalidateSpectateCaches(id)
      const entry = matchQueue.entries.get(id)
      const t = now()
      if (entry && entry.status !== 'published' && entry.status !== 'pruning' && t >= entry.kickoffAt && t < (entry.publishAt ?? entry.kickoffAt + LEAGUE_REALTIME_MS) + LIVE_GRACE_MS) {
        try {
          const input = matchQueue.readInput(id)
          const coachIds = new Set<string>()
          if (input.home.coachId) coachIds.add(input.home.coachId)
          if (input.away.coachId) coachIds.add(input.away.coachId)
          for (const cid of coachIds) {
            const targetAccount = db.accounts.find((item) => item.id === cid)
            if (!targetAccount || !clients.has(cid)) continue
            targetAccount.revision++
            broadcast(targetAccount)
          }
        } catch { /* 任务读取失败不影响主流程 */ }
      }
      options.matchQueue?.onResultUpdated?.(id)
    },
  })
  // 升级前已公布的杯赛可以从已保存的任务补齐榜单；绝不读取未公开比赛。
  {
    let changed = false, complete = true
    const season = sharedWorld.world.seasonCups
    const rewardBackfill = !!season && season.aiRewardVersion !== 1
    for (const cup of season?.cups ?? []) for (const round of cup.rounds) for (const fixture of round.fixtures) {
      if (!fixture.played || !fixture.matchId) continue
      const needStats = !fixture.scorers || !fixture.assisters || !fixture.playerStats
      if (!needStats && !rewardBackfill) continue
      if (!matchQueue.ready(fixture.matchId)) { complete = false; continue }
      const { input, result } = matchQueue.read(fixture.matchId)
      if (needStats) {
        fixture.scorers ??= result.fixture.scorers ?? []
        fixture.assisters ??= result.fixture.assisters ?? []
        fixture.playerStats ??= seasonCupPlayerStats(result.record)
        changed = true
      }
      if (rewardBackfill && paysSeasonCupAppearanceGold(fixture)) for (const locked of [input.home, input.away]) {
        const ai = !locked.coachId ? sharedWorld.aiClubs?.[locked.team.id] : undefined
        if (!ai) continue
        const champion = !isPromotionCupId(cup.id) && cup.championId === locked.team.id && round.round === cup.rounds.at(-1)?.round && round.fixtures.length === 1 && fixture.winnerId === locked.team.id
        awardAISeasonCup(ai, cup.id, fixture.matchId, input.season, champion)
        changed = true
      }
    }
    if (season && rewardBackfill && complete) { season.aiRewardVersion = 1; changed = true }
    if (changed) persistWorld({ world: true, teams: false, matchBook: false, immediate: true })
  }
  const historyRepaired = ensureWorldHistoryDivisions(sharedWorld.world)
  const legendFinalAligned = alignLegendCupFinalSlot(sharedWorld.world, now())
  if (legendFinalAligned) console.log('已将本赛季传奇杯决赛开球时间校准至周六 18:00')
  let aiBooksBackfilled = false
  for (const [id, ai] of Object.entries(sharedWorld.aiClubs ?? {})) {
    if (!sharedWorld.owners[id]) aiBooksBackfilled = backfillAISeasonCupBooks(ai) || aiBooksBackfilled
  }
  const aiAchievementsSynced = syncWorldAIAchievements(sharedWorld.world, sharedWorld.aiClubs, sharedWorld.teams, now(), sharedWorld.owners)
  if (historyRepaired || legendFinalAligned || aiBooksBackfilled || aiAchievementsSynced) {
    persistWorld({ world: true, teams: false, matchBook: false, immediate: true })
  }
  const newsDesk = chatAssistant.writeNews && createNewsDesk(chatAssistant.writeNews, () => sharedWorld.world, () => {
    persistWorld({ world: true, teams: false, matchBook: false, incremental: true })
    for (const account of db.accounts) {
      if (clients.has(account.id) && !pendingAccountCommits.has(account.id)) advanceAccount(account, true)
    }
  })
  const matchScheduler = new MatchScheduler(
    matchQueue,
    sharedWorld,
    lockedTeamFor,
    () => persistWorld({ world: true, teams: true, matchBook: true, immediate: true }),
    options.seasonCups === true,
    (record, job) => {
      const ledger = sharedWorld.talentLedger
      if (ledger && !job.classicFixtureId && job.season === ledger.season) {
        if (record.isLeague) for (const side of [job.home, job.away]) {
          if (!side.coachId || isVacantSeat(side.coachId)) continue
          const coached = ledger.coached ??= {}
          coached[side.team.id] = (coached[side.team.id] ?? 0) + 1
        }
        if (settleTalentMatch(ledger, record, job.home.team.players, job.away.team.players)) {
          syncTalentGrants(ledger, worldTalentPlayers())
        }
      }
      accountStore.recordOfficialMatchCareerStats([record], now())
      newsDesk?.capture(record)
    },
    job => {
      const pair = [job.home.team, job.away.team]
      const coach = pair.find(team => superAiDirector.isSuperAi(team.id))
      if (!coach) return
      const opponent = coach === pair[0] ? pair[1] : pair[0]
      const line = coach.tactics.press === 'high'
        ? '从开场第一秒就压上去，看你们能不能把球带过半场！'
        : '我们等的就是这一场，终场哨响再看谁能带走三分！'
      postSeasonComment(coach.id, `${job.derbyLabel}，${opponent.name}准备好了吗？${line}`)
    },
  )
  const CAREER_BACKFILL_KEY = 'player_career_backfill_v1'
  if (!accountStore.hasMetadataFlag(CAREER_BACKFILL_KEY)) {
    const batch: MatchRecord[] = []
    const seenIds = new Set<string>()
    for (const entry of matchQueue.entries.values()) {
      if (entry.status !== 'published' || seenIds.has(entry.id) || accountStore.hasRecordedCareerMatch(entry.id)) continue
      try {
        const rec = matchQueue.read(entry.id).result.record
        if (rec?.id && isOfficialPlayerStatRecord(rec) && rec.playerStats?.length) {
          seenIds.add(rec.id)
          batch.push(rec)
        }
      } catch {
        // 跳过已清理快照
      }
    }
    for (const acc of db.accounts) {
      for (const rec of [...(acc.game.matchHistory ?? []), ...(acc.game.challengeHistory ?? [])]) {
        if (!rec?.id || seenIds.has(rec.id) || accountStore.hasRecordedCareerMatch(rec.id) || !isOfficialPlayerStatRecord(rec)) continue
        const detailJson = accountStore.getMatchDetail(acc.id, rec.id)
        let detail: { playerStats?: MatchRecord['playerStats']; goalDetails?: MatchRecord['goalDetails'] } | null = null
        if (detailJson) {
          try { detail = JSON.parse(detailJson) as { playerStats?: MatchRecord['playerStats']; goalDetails?: MatchRecord['goalDetails'] } }
          catch { detail = null }
        }
        const fullStats = Array.isArray(detail?.playerStats) && detail.playerStats.length > 0 ? detail.playerStats : rec.playerStats
        if (!fullStats?.length) continue
        seenIds.add(rec.id)
        batch.push({
          ...rec,
          ...(detail?.goalDetails ? { goalDetails: detail.goalDetails } : {}),
          playerStats: fullStats,
        })
      }
    }
    const count = accountStore.recordOfficialMatchCareerStats(batch, now())
    accountStore.setMetadataFlag(CAREER_BACKFILL_KEY, String(count))
    if (count > 0) console.info(`全服球员跨队生涯统计回填完成：收录 ${count} 场历史正式赛`)
  }
  const market: FreeMarket = {
    pool: sharedWorld.freeStars,
    auctions: sharedWorld.auctions ?? [],
    log: sharedWorld.auctionLog ?? [],
    version: sharedWorld.marketVersion ?? 1,
  }
  const sharedAiCompleter = options.superAiCompleter ?? createSuperAiCompleter(options.superAiLlm)
  const superAiDirector = createSuperAiDirector({
    sharedWorld,
    market,
    now,
    completer: sharedAiCompleter,
    count: options.superAiCount ?? SUPER_AI_DEFAULT_COUNT,
    isOwned: (clubId) => Boolean(sharedWorld.owners[clubId] && !isVacantSeat(sharedWorld.owners[clubId])),
    ownerInfo: (clubId) => {
      const ownerId = sharedWorld.owners[clubId]
      if (!ownerId || isVacantSeat(ownerId)) return undefined
      const owner = db.accounts.find((item) => item.id === ownerId)
      if (!owner) return undefined
      const club = sharedWorld.world.clubs.find((item) => item.id === clubId)
      return {
        accountId: owner.id,
        clubName: accountClubName(owner) || club?.name || clubId,
        isTakeover: isAccountAITakeover(owner),
      }
    },
    isMarketAvailable: (player, at) => sharedAvailable(player, at, collectScoutKeptIds(at)),
    postChat: ({ clubId, clubName, clubColor, cosmetics, text, at, mention }) => {
      appendPublicChat({
        id: chatId(at),
        at,
        accountId: superAiChatAccountId(clubId),
        username: SUPER_AI_NAME,
        clubId,
        clubName,
        clubColor: sanitizeChatColor(clubColor),
        ...(cosmetics ?? {}),
        text,
        ...(mention ? { mentions: [mention] } : {}),
      })
    },
    persistWorld: () => persistWorld(),
    memoryStore: {
      add: (entry) => accountStore.addSuperAiMemory(entry),
      list: (clubId, opts) => accountStore.listSuperAiMemories(clubId, opts),
    },
    threadStore: {
      list: (clubId) => accountStore.listSuperAiThreadMessages(clubId),
      appendTurn: (clubId, turn) => accountStore.appendSuperAiThreadTurn(clubId, turn),
      replace: (clubId, messages) => accountStore.replaceSuperAiThread(clubId, messages),
      clear: (clubId) => accountStore.clearSuperAiThread(clubId),
    },
    getSpeaker: (accountId) => {
      if (!accountId || isVacantSeat(accountId)) return undefined
      const account = db.accounts.find((item) => item.id === accountId)
      if (!account?.game) return undefined
      const clubId = ownedClubId(account)
      const club = clubId ? sharedWorld.world.clubs.find((c) => c.id === clubId) : undefined
      return {
        accountId: account.id,
        clubId,
        clubName: accountClubName(account) || club?.name || account.username,
        tier: club?.tier ?? account.game.season?.tier,
        game: account.game,
        commitMutation: () => {
          account.revision++
          durableRevision.set(account, account.revision)
          account.updatedAt = now()
          persistAccount(account)
          broadcast(account)
        },
      }
    },
    getMarketClub: (clubId, at) => sharedMarketClubs([clubId], at, true, true)[0],
    allMarketClubs: (at) => sharedMarketClubs(undefined, at, false, false),
    worldWindowOpen: () => worldWindowOpen(),
    onMarketBid: (chargedFee) => {
      if (chargedFee) {
        persistWorld({ world: false, teams: false, matchBook: false })
        persistMarket()
      } else {
        persistMarket({ incremental: true, parts: ['auctions'] })
      }
      broadcastMarket()
    },
    onSaleListChanged: () => {
      sharedTeamsPublicVersion++
      persistWorld()
    },
  })
  const aiCoachLlmEnabled = options.aiCoachLlmEnabled
    ?? (options.superAiCompleter ? false : process.env.FM_AI_COACH_LLM_ENABLED !== '0')
  const aiCoachDirector = createAiCoachDirector({
    sharedWorld,
    now,
    completer: sharedAiCompleter,
    enabled: aiCoachLlmEnabled,
    isOwned: (clubId) => Boolean(sharedWorld.owners[clubId] && !isVacantSeat(sharedWorld.owners[clubId])),
    isSuperAi: (clubId) => superAiDirector.isSuperAi(clubId),
    persistWorld,
  })
  let cachedSharedPlayerIndex: { key: string; byId: Map<string, Player> } | null = null
  function resolveSharedPlayer(playerId: string): Player | undefined {
    let revSum = 0
    for (const account of db.accounts) revSum += account.revision
    const key = `${sharedWorldVersion}:${sharedTeamsPublicVersion}:${market.version}:${db.accounts.length}:${revSum}`
    if (!cachedSharedPlayerIndex || cachedSharedPlayerIndex.key !== key) {
      const byId = new Map<string, Player>()
      const record = (player: Player | undefined) => {
        if (player && !byId.has(player.id)) byId.set(player.id, player)
      }
      for (const account of db.accounts) {
        for (const player of account.game.roster ?? []) record(player)
        for (const listing of account.game.market?.listings ?? []) record(listing.player)
      }
      for (const team of Object.values(sharedWorld.teams ?? {})) {
        for (const player of team.players ?? []) record(player)
      }
      for (const player of market.pool) record(player)
      for (const player of sharedWorld.reserveStars ?? []) record(player)
      for (const club of Object.values(sharedWorld.aiClubs ?? {})) {
        for (const player of club.signings ?? []) record(player)
      }
      cachedSharedPlayerIndex = { key, byId }
    }
    return cachedSharedPlayerIndex.byId.get(playerId)
  }
  function persistMarket(options?: { incremental?: boolean; parts?: readonly WorldPartScope[] }): void {
    sharedWorld.freeStars = market.pool
    sharedWorld.auctions = market.auctions
    sharedWorld.auctionLog = market.log
    sharedWorld.marketVersion = market.version
    if (options?.incremental) {
      persistWorld({ world: false, teams: false, matchBook: false, incremental: true, parts: options.parts ?? ['auctions', 'auctionLog', 'freeStars', 'meta'] })
    } else {
      persistWorld({ world: false, teams: false, matchBook: false })
    }
  }
  // 市场日志也是总览的全服成交来源；与名册一起由调用方 persistWorld。
  function publishDeal(report: AuctionResult): void {
    sharedWorld.auctionLog = market.log = [{ ...report, at: now() }, ...market.log].slice(0, 30)
    broadcastMarket()
  }
  function publishAccountDeal(account: Account): void {
    const report = account.game.transferNews?.shift()
    if (report) publishDeal(report)
  }
  let newsCheckedVersion = -1
  function updateRoundNews(): boolean {
    if (newsCheckedVersion === sharedWorldVersion) return false
    const published = publishRoundNews(sharedWorld.world, market.log, now(), newsDesk)
    if (published) persistWorld({ world: true, teams: false, matchBook: false, immediate: true })
    newsCheckedVersion = sharedWorldVersion
    return published
  }
  function classicCupForSeason() {
    const world = sharedWorld.world
    if (!isSeasonEventModeEnabled('classic', world.seasonIndex)) return undefined
    if (sharedWorld.classicCup?.seasonIndex !== world.seasonIndex) {
      sharedWorld.classicCup = createClassicCup({ index: world.seasonIndex, startedAt: world.seasonStartedAt }, sharedWorld.seed)
    }
    return sharedWorld.classicCup
  }

  function projectClassicCupFor(cup: ReturnType<typeof createClassicCup>, coachId: string) {
    const clubNameByCoach = new Map<string, string>()
    const clubById = new Map(sharedWorld.world.clubs.map(club => [club.id, club]))
    for (const [clubId, ownerId] of Object.entries(sharedWorld.owners)) {
      const name = clubById.get(clubId)?.name
      if (ownerId && name) clubNameByCoach.set(ownerId, name)
    }
    for (const acc of db.accounts) {
      if (!clubNameByCoach.has(acc.id) && acc.game?.clubName) clubNameByCoach.set(acc.id, acc.game.clubName)
    }
    return projectClassicCup(cup, coachId, now(), { clubNameOf: (id) => clubNameByCoach.get(id) })
  }

  function persistClassicCup(): void {
    persistWorld({ world: false, teams: false, matchBook: false, incremental: true, parts: ['meta'], immediate: true })
  }

  function refreshClassicActivity(): boolean {
    const cup = classicCupForSeason()
    return !!cup && refreshClassicCup(cup, matchQueue, now(), persistClassicCup)
  }

  let bestXICheckedVersion = -1
  let bestXICheckedAfter22Day = -1
  function updateDailyBestXI(): boolean {
    const t = now()
    const effective = t + (sharedWorld.world.clockShift ?? 0)
    const day = beijingDayIndex(effective)
    const past22Settle = effective >= beijingDaySettleAtMs(day)
    if (bestXICheckedVersion === sharedWorldVersion && (!past22Settle || bestXICheckedAfter22Day >= day)) return false
    const published = publishDailyBestXI(sharedWorld.world, matchQueue, t)
    if (published) persistWorld({ world: true, teams: false, matchBook: false, immediate: true })
    bestXICheckedVersion = sharedWorldVersion
    if (past22Settle) bestXICheckedAfter22Day = day
    return published
  }
  updateDailyBestXI()
  function settleSharedAIYouth(at = now()): boolean {
    const season = sharedWorld.world.divisions[0]
    const needsSettle = (player: Player | undefined) => {
      const origin = player?.youthOrigin
      if (!origin || origin.promotedAt === undefined || origin.aiIntake) return false
      const dev = origin.development
      if (!dev) return true
      return dev.settledAt < dev.endsAt && Math.min(dev.settledAt + DAY_MS, dev.endsAt) <= at
    }
    const changedTeamIds: string[] = []
    const changedAiClubIds: string[] = []
    let cachedSources: YouthOriginSource[] | undefined
    const getSources = () => (cachedSources ??= sharedYouthOriginSources())
    for (const club of sharedWorld.world.clubs) {
      if (club.isPlayer || sharedWorld.owners[club.id]) continue
      const team = sharedWorld.teams?.[club.id]
      const state = sharedWorld.aiClubs?.[club.id]
      if (!team?.players?.some(needsSettle) && !state?.signings?.some(needsSettle)) continue
      if (settleAIYouthGrowthForClub(team, state, at, { originSources: getSources(), season, seed: sharedWorld.seed })) {
        if (team) changedTeamIds.push(club.id)
        if (state) changedAiClubIds.push(club.id)
      }
    }
    if (!changedTeamIds.length && !changedAiClubIds.length) return false
    persistWorld({
      world: false,
      teams: true,
      matchBook: false,
      incremental: true,
      teamIds: changedTeamIds,
      aiClubIds: changedAiClubIds,
    })
    return true
  }

  function refreshPredictions(): boolean {
    const hasUnsettled = (sharedWorld.predictions ?? []).some((s) => !s.settledAt)
    if (!isMatchPredictionUnlocked(sharedWorld.world.seasonIndex) && !hasUnsettled) return false
    const list = sharedWorld.predictions ?? (sharedWorld.predictions = [])
    const humanClubIds = new Set(Object.keys(sharedWorld.owners))
    const { changed } = refreshWorldPredictionSlates({
      slates: list,
      world: sharedWorld.world,
      teams: sharedWorld.teams ?? {},
      humanClubIds,
      now: now(),
    })
    if (changed) persistWorld({ world: false, teams: false, matchBook: false, incremental: true, parts: ['meta'] })
    return changed
  }

  function predictionLeaderboardFor(selfAccountId: string | undefined, at: number) {
    const seasonIndex = sharedWorld.world.seasonIndex
    const participants = db.accounts
      .filter((acct) => acct.game && !isVacantSeat(acct.id))
      .map((acct) => ({
        accountId: acct.id,
        clubName: acct.game.clubName || acct.username,
        stats: acct.game.predictions?.stats,
      }))
    return buildPredictionLeaderboard(participants, seasonIndex, selfAccountId, at)
  }

  function worldTalentPlayers(): Player[] {
    return [
      ...Object.values(sharedWorld.teams ?? {}).flatMap(t => t.players),
      ...Object.values(sharedWorld.aiClubs ?? {}).flatMap(ai => [...ai.signings, ...(ai.academyGraduates ?? [])]),
      ...sharedWorld.freeStars, ...sharedWorld.reserveStars,
    ]
  }

  function currentTalentLedger() {
    const world = sharedWorld.world
    if (world.seasonIndex < 7) return
    const previous = sharedWorld.talentLedger
    if (previous?.season === world.seasonIndex && previous.clubs) return previous
    const managed = Object.values(sharedWorld.owners).filter(id => id && !isVacantSeat(id)).length
    const active = previous?.season !== world.seasonIndex && previous?.coached
      ? Object.values(previous.coached).filter(n => n >= 5).length : managed
    return sharedWorld.talentLedger = startTalentSeason(previous, world.seasonIndex, Math.min(active, world.clubs.length))
  }

  function advanceSharedWorld(): boolean {
    const ledger = currentTalentLedger()
    const changed = matchScheduler.refresh(now())
    if (changed && ledger?.clubs && ledger.academyWindow < 2) {
      const round = settledWorldRound()
      if (academyWindow(ledger.clubs, round) > ledger.academyWindow) {
        drawAcademyTalents(ledger, round, worldTalentPlayers())
        persistWorld({ incremental: true, parts: ['meta'] })
      }
    }
    const activityChanged = refreshClassicActivity()
    const predictionsChanged = refreshPredictions()
    const aiYouthChanged = settleSharedAIYouth(now())
    advanceSharedAIClubs()
    const newsPublished = updateRoundNews()
    const bestXIPublished = updateDailyBestXI()
    return changed || aiYouthChanged || newsPublished || bestXIPublished || activityChanged || predictionsChanged
  }

  /**
   * 电脑球队按轮推进：收钱、培养、升设施。所有球队共用一份账本，赛季滚动时保留。
   * 练出来的卡当场装到共享名册上（每轮只改一次），对手这一轮踢球就用新卡，玩家也能在球队名单里看到。
   */
  const serverSeason = () => sharedWorld.world.seasonIndex
  const worldRound = () => Math.min(38, Math.max(0, worldRoundsKickedOff(sharedWorld.world, now())))
  const settledWorldRound = () => Math.min(38, Math.max(0, completedWorldRound(sharedWorld.world)))
  /** 转会窗口常开。 */
  const worldWindowOpen = () => true
  function sharedAICommitments(at: number): AITransferCommitment[] {
    return [...db.accounts.flatMap(account => aiOfferCommitments(account.game, account.id, at)), ...aiAuctionCommitments(market)]
  }

  function sharedMarketReservations(exceptOffersFrom?: Account, countAuctions = true, includeOffers = true, at = now()) {
    // 未回复的玩家报价占用资金与在途报价数；领先竞拍同时占用资金和签约/阵容席位。
    const committed = new Map<string, number>()
    const pendingSignings = new Map<string, Player[]>()
    const pendingOfferCounts = new Map<string, number>()
    if (includeOffers) {
      for (const account of db.accounts) {
        if (account === exceptOffersFrom) continue
        collectAIOfferCommitments(account.game, at, committed)
        for (const offer of account.game.transferOffers ?? []) {
          if (offer.status !== 'pending' || offer.expiresAt <= at) continue
          if (account.game.roster && !account.game.roster.some((player) => player.id === offer.playerId)) continue
          pendingOfferCounts.set(offer.clubId, (pendingOfferCounts.get(offer.clubId) ?? 0) + 1)
        }
      }
    }
    if (countAuctions && market.auctions.length) {
      const poolById = new Map(market.pool.map(p => [p.id, p]))
      for (const auction of market.auctions) {
        if (!auction.bids.length) continue
        const lead = leadingBid(auction), buyer = aiClubIdOf(lead.accountId)
        const player = buyer && poolById.get(auction.playerId)
        if (!buyer || !player) continue
        committed.set(buyer, (committed.get(buyer) ?? 0) + lead.amount)
        const signings = pendingSignings.get(buyer) ?? []
        signings.push(player)
        pendingSignings.set(buyer, signings)
      }
    }
    return { committed, pendingSignings, pendingOfferCounts }
  }

  /** 没有教练执教的 AI 俱乐部：共享名册 + 共享账本。ids 给了就只取这几家。 */
  function sharedMarketClubs(
    ids?: readonly string[],
    atOrExcept?: number | Account,
    commitmentsOrAuctions?: AITransferCommitment[] | boolean,
    includeOffers = true,
  ): MarketClub[] {
    const at = typeof atOrExcept === 'number' ? atOrExcept : now()
    const exceptOffersFrom = typeof atOrExcept === 'object' ? atOrExcept : undefined
    const commitments = Array.isArray(commitmentsOrAuctions) ? commitmentsOrAuctions : sharedAICommitments(at)
    const countAuctions = typeof commitmentsOrAuctions === 'boolean' ? commitmentsOrAuctions : true
    const book = sharedWorld.aiClubs ?? {}
    const reserved = new Map<string, AITransferCommitment[]>()
    for (const item of commitments) {
      const existing = reserved.get(item.clubId)
      if (existing) existing.push(item)
      else reserved.set(item.clubId, [item])
    }
    const reservations = sharedMarketReservations(exceptOffersFrom, countAuctions, includeOffers, at)
    return sharedWorld.world.clubs
      .filter((club) => !club.isPlayer && !sharedWorld.owners[club.id] && (!ids || ids.includes(club.id)))
      .flatMap((club) => {
        const team = sharedWorld.teams?.[club.id]
        const state = book[club.id]
        if (!team || !state) return []
        const holds = reserved.get(club.id) ?? []
        const pendingSignings = reservations.pendingSignings.get(club.id)
        const committed = reservations.committed.get(club.id)
        const pendingOfferCount = reservations.pendingOfferCounts.get(club.id)
        return [{
          id: club.id,
          name: team.name,
          tier: club.tier ?? 'division2',
          team,
          state,
          availability: aiAvailabilityFromMatchBook(team, sharedWorld.matchBook, at),
          commitments: holds,
          ...(pendingSignings ? { pendingSignings } : {}),
          ...(committed ? { committed } : {}),
          ...(pendingOfferCount ? { pendingOfferCount } : {}),
        }]
      })
  }

  function advanceSharedAIClubs(): void {
    const book = (sharedWorld.aiClubs ??= seedAIClubs(sharedWorld.world, sharedWorld.seed))
    const round = worldRound()
    const settledRound = settledWorldRound(), at = now()
    const previous = sharedWorld.aiRound ?? 0
    if (previous >= round) return
    const rounds = Math.min(round - previous, 38)
    sharedWorld.aiRound = round
    const { committed } = sharedMarketReservations()
    let releases = 0
    let changed = false
    const aiNeedsYouthSettle = (player: Player | undefined) => {
      const origin = player?.youthOrigin
      if (!origin || origin.promotedAt === undefined || origin.aiIntake) return false
      const dev = origin.development
      return !dev || (dev.settledAt < dev.endsAt && Math.min(dev.settledAt + DAY_MS, dev.endsAt) <= at)
    }
    let cachedRoundYouthSources: YouthOriginSource[] | undefined
    const getRoundYouthSources = () => (cachedRoundYouthSources ??= sharedYouthOriginSources())
    for (const club of sharedWorld.world.clubs) {
      if (club.isPlayer || sharedWorld.owners[club.id]) continue
      const state = (book[club.id] ??= createAIClub(club, splitSeed(sharedWorld.seed, `ai-club-${club.id}`)))
      const team = sharedWorld.teams?.[club.id]
      const before = `${state.economy.balance}|${state.trained}|${state.upgrades}`
      if ((team?.players?.some(aiNeedsYouthSettle) || state.signings?.some(aiNeedsYouthSettle))
        && settleAIYouthGrowthForClub(team, state, at, { originSources: getRoundYouthSources(), season: sharedWorld.world.divisions[0], seed: sharedWorld.seed })) {
        changed = true
      }
      const seed = splitSeed(sharedWorld.seed, `ai-advance-${club.id}-${round}`)
      advanceAIClub(state, club, team, rounds, seed, true, sharedWorld.world.seasonIndex, sharedWorld.seed, sharedWorld.world, round, committed.get(club.id) ?? 0)
      const clubDivision = sharedWorld.world.divisions.find((d) => d.clubIds?.includes(club.id))
      if (clubDivision && sharedWorld.world.seasonIndex >= 7) {
        const rankOf = (cid: string): number | null => {
          const idx = clubDivision.table.findIndex((row) => row.teamId === cid)
          return idx >= 0 ? idx + 1 : null
        }
        const myRank = rankOf(club.id) ?? undefined
        for (let step = 0; step < rounds; step++) {
          const r = Math.min(38, Math.max(1, round - rounds + 1 + step))
          const fx = clubDivision.fixtures.find((f) => f.played && f.score && f.round === r && (f.homeId === club.id || f.awayId === club.id))
          if (!fx?.score) continue
          const isHome = fx.homeId === club.id
          const oppId = isHome ? fx.awayId : fx.homeId
          advanceAISponsorBountyOnRound({
            state,
            club,
            team,
            division: clubDivision,
            seasonIndex: sharedWorld.world.seasonIndex,
            seed: sharedWorld.seed,
            round: r,
            scored: isHome ? fx.score.home : fx.score.away,
            conceded: isHome ? fx.score.away : fx.score.home,
            isHome,
            opponentRank: rankOf(oppId),
            clubRank: myRank,
            autoAccept: true,
          })
        }
      }
      if (state.superAi?.sellIds?.length && team) {
        const rosterSet = new Set(team.players.map((p) => p.id))
        const merged = [...new Set([...(state.fireSalePlayerIds ?? []), ...state.superAi.sellIds])].filter((id) => rosterSet.has(id))
        if (merged.length) state.fireSalePlayerIds = merged
      }
      syncAIClubDevelopmentAchievements(state, team, now(), sharedWorld.world.seasonIndex)
      if (team && releaseDepthSurplus(team, state, club, market.pool, serverSeason(), round)) releases++
      if (syncClubLiveTactics(club, team)) changed = true
      if (`${state.economy.balance}|${state.trained}|${state.upgrades}` !== before) changed = true
    }
    const tycoonEvents = evaluateSeasonTycoonTakeovers({
      world: sharedWorld.world,
      aiClubs: book,
      round,
      seed: sharedWorld.seed,
      ownedClubIds: new Set(Object.keys(sharedWorld.owners)),
      superAiClubIds: new Set(superAiDirector.clubIds()),
    })
    if (tycoonEvents.length > 0) {
      changed = true
      sharedWorld.world.newsEditions ??= {}
      for (const ev of tycoonEvents) {
        const division = sharedWorld.world.divisions.find(d => d.divisionId === ev.divisionId)
        const coach = division?.clubIds?.find(id => superAiDirector.isSuperAi(id))
        if (coach) postSeasonComment(coach, `${ev.clubName}有了新东家？转会窗可要热闹了。球员能买来，默契还得一场场踢出来。`)
        const grantWan = Math.round(ev.takeover.grantAmount / 10_000).toLocaleString()
        const edition = (sharedWorld.world.newsEditions[ev.divisionId] ??= {
          season: sharedWorld.world.seasonIndex,
          round: Math.max(0, settledRound - 1),
          matches: [],
          transfers: [],
        })
        edition.transfers = [
          {
            title: `重磅收购！${ev.takeover.sponsorName}正式入驻${ev.clubName}`,
            angle: '财团突发',
            detail: `${ev.takeover.sponsorName}将为${ev.clubName}每季注入 ${grantWan} 万金币，用于引援与基建升级。首笔资金已到账，资助持续至 S${ev.takeover.expiresSeason} 末，仍须遵守 FFP 薪资帽规则。`,
            at,
          },
          ...(edition.transfers ?? []),
        ].slice(0, 8)
      }
    }
    if (sharedWorld.world.seasonIndex >= FFP_START_SEASON) {
      const dMap = ffpDeductionsForTable(sharedWorld.world.ffpDeductionsByClub)
      if (dMap) {
        const names = new Map(sharedWorld.world.clubs.map((club) => [club.id, club.name]))
        for (const division of sharedWorld.world.divisions) {
          division.table = computeWorldTable(division.clubIds ?? [], division.fixtures, names, dMap)
        }
        changed = true
      }
    }
    ensureAIClubContracts(Object.values(sharedWorld.teams ?? {}), sharedWorld.world.clubs, serverSeason(), sharedWorld.seed)
    aiRenewContractsRound(sharedMarketClubs(undefined, at), serverSeason(), round)
    if (releases) { market.version++; persistMarket(); broadcastMarket() }
    // 各家 AI 均可向其他级别的俱乐部买人。
    if (worldWindowOpen()) {
      const marketClubs = sharedMarketClubs(undefined, at)
      aiPoachRound({
        clubs: marketClubs, season: serverSeason(), round: settledRound, now: at, clockShift: sharedWorld.world.clockShift ?? 0, seed: sharedWorld.seed, maxMoves: 10, superAiTargets: superAiDirector.targets(),
        onMove: (move, player) => {
          const seller = sharedWorld.world.clubs.find((club) => club.id === move.sellerId)
          if (seller) seller.starPlayerIds = seller.starPlayerIds.filter((id) => id !== move.playerId)
          registerAIStar(sharedWorld.world, move.buyerId, sharedWorld.teams?.[move.buyerId], player)
          publishDeal({ playerId: move.playerId, playerName: move.playerName, club: sharedWorld.teams?.[move.buyerId]?.name ?? move.buyerId, amount: move.amount, at: now(), kind: 'club', seller: seller?.name })
          reconcileAIOffersAfterBuy(move.buyerId, player)
          changed = true
        },
      })
      // AI 之间位置互补互换交易：主动用囤积冗余位置（如多出的边锋）换取自然位置短板（如正印中场/中锋/边卫）。
      aiSwapRound({
        clubs: marketClubs,
        season: serverSeason(),
        round: settledRound,
        now: at,
        clockShift: sharedWorld.world.clockShift ?? 0,
        seed: sharedWorld.seed,
        maxMoves: 4,
        onSwap: (move, playerFromA, playerFromB) => {
          const clubA = sharedWorld.world.clubs.find((club) => club.id === move.clubAId)
          const clubB = sharedWorld.world.clubs.find((club) => club.id === move.clubBId)
          if (clubA) clubA.starPlayerIds = clubA.starPlayerIds.filter((id) => id !== move.playerFromAId)
          if (clubB) clubB.starPlayerIds = clubB.starPlayerIds.filter((id) => id !== move.playerFromBId)
          registerAIStar(sharedWorld.world, move.clubAId, sharedWorld.teams?.[move.clubAId], playerFromB)
          registerAIStar(sharedWorld.world, move.clubBId, sharedWorld.teams?.[move.clubBId], playerFromA)
          const nameA = sharedWorld.teams?.[move.clubAId]?.name ?? clubA?.name ?? move.clubAId
          const nameB = sharedWorld.teams?.[move.clubBId]?.name ?? clubB?.name ?? move.clubBId
          publishDeal({ playerId: move.playerFromBId, playerName: move.playerFromBName, club: nameA, amount: move.cashFromA, at: now(), kind: 'club', seller: `${nameB}（互换 ${move.playerFromAName}）` })
          publishDeal({ playerId: move.playerFromAId, playerName: move.playerFromAName, club: nameB, amount: move.cashFromB, at: now(), kind: 'club', seller: `${nameA}（互换 ${move.playerFromBName}）` })
          reconcileAIOffersAfterBuy(move.clubAId, playerFromB)
          reconcileAIOffersAfterBuy(move.clubBId, playerFromA)
          changed = true
        },
      })
      for (const acct of db.accounts) {
        if (!isVacantSeat(acct.id) && acct.game) {
          if (runAIBosmanTargetsOnPlayer(acct.game, marketClubs, serverSeason(), settledRound, at) > 0) {
            persistAccount(acct)
          }
        }
      }
      if (syncAllClubLiveTactics(sharedWorld.world, sharedWorld.teams)) changed = true
    }
    if (changed || rounds > 0) persistWorld()
  }

  /** 拍卖 tick 专用俱乐部视图：只附带玩家待回复报价占用，拍卖占用由 runAIAuctionMarket 内部增量维护。 */
  function sharedAuctionMarketClubs(at: number): MarketClub[] {
    const book = sharedWorld.aiClubs ?? {}
    const reserved = new Map<string, AITransferCommitment[]>()
    for (const account of db.accounts) {
      for (const item of aiOfferCommitments(account.game, account.id, at)) {
        const existing = reserved.get(item.clubId)
        if (existing) existing.push(item)
        else reserved.set(item.clubId, [item])
      }
    }
    const clubs: MarketClub[] = []
    for (const club of sharedWorld.world.clubs) {
      if (club.isPlayer || sharedWorld.owners[club.id]) continue
      const team = sharedWorld.teams?.[club.id]
      const state = book[club.id]
      if (!team || !state) continue
      clubs.push({
        id: club.id,
        name: team.name,
        tier: club.tier ?? 'division2',
        team,
        state,
        availability: aiAvailabilityFromMatchBook(team, sharedWorld.matchBook, at),
        commitments: reserved.get(club.id) ?? [],
      })
    }
    return clubs
  }

  function aiAuctionTick(): void {
    if (!worldWindowOpen()) return
    const t = now(), kept = collectScoutKeptIds(t)
    const { bids, fees } = runAIAuctionMarket(market, sharedAuctionMarketClubs(t), serverSeason(), t, p => sharedAvailable(p, t, kept), settledWorldRound(), sharedWorld.seed, sharedWorld.world.clockShift ?? 0, superAiDirector.targets())
    if (!bids) return
    if (fees) {
      persistWorld({ world: false, teams: false, matchBook: false })
      persistMarket()
    } else {
      persistMarket({ incremental: true, parts: ['auctions'] })
    }
    broadcastMarket()
  }

  function ownedClubId(account: Account): string | undefined {
    return Object.keys(sharedWorld.owners).find((id) => sharedWorld.owners[id] === account.id)
  }

  /** 校验并对当前账号使用专业医疗团队；共享账本由调用方在提交成功后更新。 */
  function stageProMedicalTeam(account: Account, playerId: string, at: number, locked: boolean):
    | { ok: true; game: GameState; until: number; injuryKey: string; previousBookUntil: number | undefined; previousHealed: number | undefined }
    | { ok: false; error: string; game: GameState } {
    const game = structuredClone(account.game)
    const player = game.roster.find((item) => item.id === playerId)
    const book = sharedWorld.matchBook!
    const injuryKey = player && personKey(player)
    const sharedUntil = injuryKey ? book.injuries[injuryKey] : undefined
    if (injuryKey && sharedUntil !== undefined) {
      const injuries = game.injuries ??= {}
      injuries[injuryKey] = Math.max(injuries[injuryKey] ?? 0, sharedUntil)
    }
    const outcome = useProMedicalTeam(game, playerId, at, locked)
    if (!outcome.ok) return { ok: false, error: outcome.error, game }
    return {
      ok: true,
      game,
      until: outcome.until,
      injuryKey: injuryKey!,
      previousBookUntil: book.injuries[injuryKey!],
      previousHealed: book.healedInjuries?.[injuryKey!],
    }
  }

  function* otherPlayersForYouthNaming(account: Account): IterableIterator<Player> {
    for (const other of db.accounts) {
      if (other !== account && other.game) yield* clubPlayersForYouthNaming(other.game)
    }
    yield* sharedWorld.freeStars
    yield* sharedWorld.reserveStars
    for (const [clubId, team] of Object.entries(sharedWorld.teams ?? {})) {
      if (sharedWorld.owners[clubId] !== account.id) yield* team.players
    }
    for (const club of Object.values(sharedWorld.aiClubs ?? {})) yield* club.signings
  }

  /** 锁定的是整份比赛输入，不只首发 ID；之后训练、换卡或转会也不能改变已入队的本场。 */
  function lockedTeamFor(clubId: string): LockedTeam | null {
    const legendTeam = legendCupTeamById(clubId)
    if (legendTeam) {
      const injuries: Record<string, number> = {}
      for (const player of legendTeam.players) {
        const until = sharedWorld.matchBook?.injuries[player.id]
        if (until) injuries[player.id] = until
      }
      return {
        team: legendTeam,
        injuries,
        suspended: [],
        medical: 25,
        tacticsStage: 25,
        stadiumStage: 25,
        weatherStage: 25,
        ai: true,
      }
    }
    const team = sharedWorld.teams?.[clubId]
    if (!team) return null
    const account = db.accounts.find((item) => item.id === sharedWorld.owners[clubId])
    const valid = account?.game.world?.clubs.find((club) => club.id === 'player')?.squadKey === clubId
    const game = valid ? account.game : undefined
    const aiTakeover = !!(account && valid && isAccountAITakeover(account))
    const book = sharedWorld.matchBook!
    const injuries = { ...game?.injuries }
    discardHealedInjuries(injuries, book.healedInjuries, now(), book.injuries)
    for (const [id, until] of Object.entries(book.injuries)) injuries[id] = Math.max(injuries[id] ?? 0, until)
    const bans = { ...sharedWorld.matchBook!.suspensions }
    for (const [id, ban] of Object.entries(game?.suspensions ?? {})) if (sharedWorld.matchBook!.conditionAt[id] === undefined) bans[id] = ban
    const conditions = new Map(team.players.map((player) => [player.id, player]))
    const withCondition = (player: Player): Player => {
      const shared = conditions.get(player.id)
      return shared ? { ...player, condition: shared.condition, recoveryAt: shared.recoveryAt } : { ...player }
    }
    const lockedLineup = game
      ? aiTakeover
        ? {
            ...game.lineup,
            ...(game.lineup.matchPlan && matchPlanConditionFactor(game.lineup.matchPlan) > 1.05 ? { matchPlan: 'standard' as const } : {}),
            matchPlanRules: undefined,
          }
        : game.lineup
      : team.lineup
    // 内部机制（见 legend-coach-bond.ts）：锁定时按当前赛季解析教练磨合名单并随任务冻结，
    // 之后的名册变动不影响已锁定的比赛；旧任务没有这一项，重算时不生效。
    // 玩家俱乐部的名单缓存写进账号存档（与客户端本地计算共用同一份）；AI 俱乐部写进共享世界球队。
    const superPlan = !game ? superAiDirector.activePlan(clubId, now()) : undefined
    const superLineup = superPlan?.lineup
      ? (validateLineup(team.players, superPlan.lineup).valid
        ? structuredClone(superPlan.lineup)
        : repairLineup(team.players, superPlan.lineup).lineup)
      : undefined
    const coachBond = game
      ? coachBondIdsFor(clubId, game, game.roster, sharedWorld.world?.seasonIndex ?? 1)
      : coachBondIdsFor(clubId, team, team.players, sharedWorld.world?.seasonIndex ?? 1)
    const worldClub = sharedWorld.world.clubs.find((club) => club.id === clubId)
    return {
      team: game
        ? { ...team, name: game.clubName, players: game.roster.map(withCondition), lineup: lockedLineup, formationId: lockedLineup.formationId, tactics: lockedLineup.tactics }
        : superLineup
          ? { ...team, lineup: superLineup, formationId: superLineup.formationId, tactics: { ...superLineup.tactics } }
          : team,
      autoSubs: game
        ? aiTakeover
          ? {
              timed: [],
              staminaBelow: game.autoSubs?.staminaBelow ?? DEFAULT_STAMINA_BELOW,
              preMatchStaminaBelow: game.autoSubs?.preMatchStaminaBelow ?? DEFAULT_PRE_MATCH_STAMINA_BELOW,
              onInjury: true,
            }
          : game.autoSubs ?? emptyAutoSubs()
        : superPlan?.autoSubs
          ? structuredClone(superPlan.autoSubs)
          : undefined,
      injuries,
      suspended: [...new Set([
        ...Object.entries(bans).filter(([, ban]) => ban.matches > 0).map(([id]) => id),
        ...(game ? relationshipStrikeIds(game) : []),
      ])],
      medical: game ? economyOf(game).medical : sharedWorld.aiClubs?.[clubId]?.economy.medical ?? 1,
      tacticsStage: game ? economyOf(game).tactics : sharedWorld.aiClubs?.[clubId]?.economy.tactics,
      stadiumStage: game ? economyOf(game).stadium : sharedWorld.aiClubs?.[clubId]?.economy.stadium ?? 1,
      weatherStage: game ? economyOf(game).weather : sharedWorld.aiClubs?.[clubId]?.economy.weather ?? 1,
      ...(() => {
        const snap = positionComplexSnapshot(game ? economyOf(game) : sharedWorld.aiClubs?.[clubId]?.economy, serverSeason())
        return snap ? { positionComplex: snap } : {}
      })(),
      // 内部机制：锁定时冻结的本赛季教练磨合名单（见 legend-coach-bond.ts）。
      ...(coachBond.length ? { coachBond } : {}),
      // 锁阵时冻结满意度执行效应；之后改阵/签约/沟通/新规则不会重写已开球的比赛。
      ...(game ? { satisfactionEffects: satisfactionMatchEffects(game) } : {}),
      ...(game?.staff && serverSeason() >= 7 ? { staffEffects: {
        awayComposureBonus: staffAwayComposureBonus(game),
        injuryRiskMultiplier: staffInjuryRiskMultiplier(game),
        injuryDurationMultiplier: staffInjuryDurationMultiplier(game),
      } } : {}),
      ...(game?.rivalries?.length ? { rivals: game.rivalries.map(({ opponentId, label }) => ({ opponentId, label })) } : {}),
      // 锁阵时冻结定位球 v2；真人沿用自定义方案，AI / 超级 AI 自动生成均衡默认定位球方案，避免定位球攻防全面吃亏。
      setPieceRoutines: routinesForLineup(game ? game.lineup : (superLineup ?? team.lineup)),
      ...(game?.chemistryLocks ? { chemistryLocks: sanitizeChemistryLocks(game.chemistryLocks, new Set(game.roster.map(p => p.id))) } : {}),
      // 锁定时还欠薪：这场只发挥一半。
      ...(game && matchPerformanceOf(game) < 1 ? { performance: matchPerformanceOf(game) } : {}),
      // 没有教练的电脑球队：开球时体能低于 80 的先休息；超过 3 天未上线的玩家球队则进入 aiTakeover 自动轮换。
      ...(game && account ? { coachId: account.id } : {}),
      ...(game ? (aiTakeover ? { aiTakeover: true } : {}) : { ai: true }),
      ...(superPlan ? {
        superAi: {
          restBelow: superPlan.restBelow,
          shouts: structuredClone(superPlan.shouts),
          ...(superPlan.conserveStamina !== undefined ? { conserveStamina: superPlan.conserveStamina } : {}),
        },
      } : {}),
      ...(worldClub ? { ffpMeta: { tier: worldClub.tier, accountId: account?.id, ffp: game ? game.ffp : sharedWorld.aiClubs?.[clubId]?.ffp } } : {}),
    }
  }

  /** 在服务器权威世界中计算锁阵，不依赖客户端缓存的赛程。 */
  function officialLineupLocked(account: Account, at: number): boolean {
    if (lineupLockState(account.game, at).locked) return true
    const clubId = ownedClubId(account)
    if (!clubId) return false
    const fixtures = sharedWorld.world.seasonCups?.cups.flatMap(cup => cup.rounds.flatMap(round => round.fixtures)) ?? []
    return fixtures.some(fixture => !fixture.played && fixture.kickoffAt > at && fixture.kickoffAt - at <= 30 * 60_000 && (fixture.homeId === clubId || fixture.awayId === clubId))
  }

  /** A route used by a locked, not-yet-published match cannot be reset before XP settles. */
  function styleImprintLocked(account: Account, at: number): boolean {
    if (officialLineupLocked(account, at)) return true
    const clubId = ownedClubId(account)
    if (!clubId) return false
    const division = sharedWorld.world.divisions.find(item => item.divisionId === account.game.season.divisionId)
    const pending = (fixture: { played: boolean; homeId: string; awayId: string }, kickoffAt: number) =>
      !fixture.played && kickoffAt <= at && (fixture.homeId === clubId || fixture.awayId === clubId)
    return !!division?.fixtures.some(fixture => pending(fixture, fixture.kickoffAt ?? seasonRoundKickoff(division, fixture.round)))
      || (sharedWorld.world.seasonCups?.cups ?? []).some(cup => cup.rounds.some(round => round.fixtures.some(fixture => pending(fixture, fixture.kickoffAt))))
  }

  function inheritedMatchIds(game: GameState, clubId: string): string[] {
    return game.season.fixtures.filter((fixture) => fixture.isPlayer && fixture.played).map((fixture) => fixture.matchId ?? matchJobId(game.season.index, game.season.divisionId!, {
      round: fixture.round, homeId: fixture.homeId === 'player' ? clubId : fixture.homeId, awayId: fixture.awayId === 'player' ? clubId : fixture.awayId,
    }))
  }

  /** 只合并已公开比赛的增量；不替换培养、球员卡、资金或设施的整份锁定快照。 */
  function syncPublishedMatches(account: Account): { changed: boolean; rewardChanged: boolean } {
    const clubId = ownedClubId(account)
    if (!clubId) return { changed: false, rewardChanged: false }
    const game = account.game
    const sync = syncOf(account)
    const applied = new Set(account.appliedMatchIds ?? [])
    let changed = false
    let rewardChanged = false
    const needsCupBackfill = game.pve?.seasonCupGoldVersion !== 1
    let cupBackfillReady = true
    let coachedMatch = false
    const t = now()
    for (const fixture of game.season.fixtures) {
      if (!fixture.isPlayer || !fixture.played) continue
      const id = fixture.matchId
      if (!id?.startsWith('q-') || applied.has(id) || !matchQueue.ready(id)) continue
      // 按轮次排序只在确实存在未应用已赛场次时再走完整排序路径。
      const dueFixtures = game.season.fixtures
        .filter((item) => item.isPlayer && item.played && item.matchId?.startsWith('q-') && !applied.has(item.matchId) && matchQueue.ready(item.matchId))
        .sort((a, b) => a.round - b.round)
      for (const due of dueFixtures) {
        const matchId = due.matchId!
        const { input, result } = matchQueue.read(matchId)
        // 开球后还要“直播” 10 分钟，比赛公布（比分、战报、收入）之前不能提前结算。
        if (input.kickoffAt + LEAGUE_REALTIME_MS > t) continue
        const coached = input.kickoffAt > account.createdAt
        coachedMatch ||= coached
        if (coached) {
          const ownHome = input.home.team.id === clubId
          const record = recordForClub(input, result, clubId)
          const ownLocked = ownHome ? input.home : input.away
          if (ownLocked.coachId === account.id) {
            const gains = awardStyleImprintXp(game.roster, record, ownHome ? 'home' : 'away')
            if (gains.length) record.styleImprintGains = gains
            if (isAutoSubDelegated(ownLocked.autoSubs)) consumeAutoSubDelegation(game.autoSubs)
          }
          if (isFfpActive(sharedWorld.world.seasonIndex, game.season.tier)) {
            recordLeagueMatchCa(ensureFfpState(game), due.round, result.record.playerStats, ownLocked.team.players, ownHome ? 'home' : 'away')
          }
          const unavailable = new Set(ownLocked.suspended)
          for (const [id, until] of Object.entries(ownLocked.injuries)) if (until > input.kickoffAt) unavailable.add(id)
          if (ownLocked.coachId === account.id) {
            ensureSatisfaction(game)
            settleSatisfactionForOfficialMatch(game, {
              derby: !!input.derbyLabel,
              matchId,
              competition: 'league',
              result: record.result,
              season: input.season,
              lockedPlayers: ownLocked.team.players,
              ownSide: ownHome ? 'home' : 'away',
              stats: result.record.playerStats,
              unavailableIds: unavailable,
              availableMinutes: result.record.playbackSeconds ? 120 : 90,
            })
          }
          const mins = new Map<string, number>()
          for (const stat of result.record.playerStats) mins.set(stat.sourceId ?? stat.playerId.split(':').slice(1).join(':'), stat.minutes)
          for (const p of game.roster) {
            if (!p.contract?.promise) continue
            p.contract.promise.eligibleRounds = (p.contract.promise.eligibleRounds ?? 0) + 1
            const m = mins.get(p.id) ?? 0
            if (m >= 45 || (p.contract.promise.role === 'rotation' && m > 0)) {
              p.contract.promise.playedRounds = (p.contract.promise.playedRounds ?? 0) + 1
            }
          }
          recordYouthMatch(game, record)
          // 真人执教球队独立判定：双方场上球员都可能掉书，已收集（同档或更高档）的不再掉。
          const drops = awardLeagueBookDrops(game, {
            players: [...input.home.team.players, ...input.away.team.players],
            stats: result.record.playerStats,
            seed: input.seed,
            label: `${matchId}|${clubId}`,
          })
          const existing = game.matchHistory.find(item => item.id === matchId)
          if (existing) {
            existing.bookDrops = drops
            if (record.styleImprintGains) existing.styleImprintGains = record.styleImprintGains
          } else {
            record.bookDrops = drops
            game.matchHistory.unshift(record)
          }
        }
        const economy = economyOf(game)
        if (coached && due.round > economy.lastIncomeRound) {
          const lockedTeam = input.home.team.id === clubId ? input.home : input.away
          awardRoundIncome(game, due.round, lockedTeam.ffpSnapshot, result.record.playerStats)
          // 先补欠薪再发本轮工资（优先扣董事会转会预算，不足再扣自有余额），钱不够的记成欠薪（欠薪期间球员只发挥一半，见 world.ts）。
          if (game.season.index > 1) payClubWageBill(game, worldWageBill(game))
          const ffpEntry = settleGameRoundFfp(game, due.round, { evaluationOverride: lockedTeam.ffpSnapshot, clubId, accountId: account.id })
          if (!ffpEntry) {
            applyFinancialDistressSatisfaction(game, {
              season: sharedWorld.world.seasonIndex ?? game.season.index,
              round: due.round,
              hasWageArrears: (economy.wageArrears ?? 0) > 0,
              hasFfpArrears: false,
            })
          }
          if ((sharedWorld.world.seasonIndex ?? game.season.index) >= FFP_START_SEASON) {
            const pts = game.ffp?.pointsDeducted ?? 0
            if (pts > 0) (sharedWorld.world.ffpDeductionsByClub ??= {})[clubId] = pts
            else if (sharedWorld.world.ffpDeductionsByClub) delete sharedWorld.world.ffpDeductionsByClub[clubId]
          }
          settleMarket(game, due.round)
        }
        applied.add(matchId)
        changed = true
      }
      break
    }
    // 正式杯赛在全服世界中公布；双方教练从同一个任务结果同步，不产生联赛收入。
    for (const cup of sharedWorld.world.seasonCups?.cups ?? []) for (const round of cup.rounds) for (const fixture of round.fixtures) {
      if (!fixture.played || !fixture.matchId || (fixture.homeId !== clubId && fixture.awayId !== clubId)) continue
      if (applied.has(fixture.matchId) && !needsCupBackfill) continue
      if (!matchQueue.ready(fixture.matchId)) { cupBackfillReady = false; continue }
      const { input, result } = matchQueue.read(fixture.matchId)
      const locked = input.home.team.id === clubId ? input.home : input.away
      if (locked.coachId === account.id) {
        const record = recordForClub(input, result, clubId)
        if (!applied.has(fixture.matchId)) {
          if (cup.id !== 'promotion' && cup.id !== 'd1-promotion' && fixture.stage !== 'group' &&
              fixture.leg !== 1 && fixture.winnerId && fixture.winnerId !== clubId) {
            recordCupElimination(game, {
              opponentId: fixture.winnerId, cupId: cup.id, seasonIndex: input.season,
              round: round.round, leg: fixture.leg, fixtureId: fixture.id,
            })
          }
          if (isAutoSubDelegated(locked.autoSubs)) consumeAutoSubDelegation(game.autoSubs)
          const gains = awardStyleImprintXp(game.roster, record, locked === input.home ? 'home' : 'away')
          if (gains.length) record.styleImprintGains = gains
          if (isFfpActive(sharedWorld.world.seasonIndex, game.season.tier)) {
            const cupPeakRound = Math.max(1, ffpPlanningRound(game))
            recordLeagueMatchCa(ensureFfpState(game), cupPeakRound, result.record.playerStats, locked.team.players, locked === input.home ? 'home' : 'away')
          }
        }
        recordYouthMatch(game, record)
        const availability = new Set(locked.suspended)
        for (const [id, until] of Object.entries(locked.injuries)) if (until > input.kickoffAt) availability.add(id)
        ensureSatisfaction(game)
        if (settleSatisfactionForOfficialMatch(game, {
          matchId: fixture.matchId,
          competition: 'season-cup',
          result: record.result,
          season: input.season,
          lockedPlayers: locked.team.players,
          ownSide: locked === input.home ? 'home' : 'away',
          stats: result.record.playerStats,
          unavailableIds: availability,
          availableMinutes: result.record.playbackSeconds ? 120 : 90,
        })) changed = true
        const existing = game.challengeHistory.find(item => item.id === fixture.matchId)
        if (!existing) { game.challengeHistory.unshift(record); changed = true }
        else if (record.styleImprintGains) existing.styleImprintGains = record.styleImprintGains
        const oppLocked = locked === input.home ? input.away : input.home
        const oppClubId = oppLocked.team.id
        const ownTier = sharedWorld.world.clubs.find(c => c.id === clubId)?.tier ?? game.season.tier
        const oppTier = sharedWorld.world.clubs.find(c => c.id === oppClubId)?.tier
        const oppOwnerId = oppLocked.coachId ?? sharedWorld.owners[oppClubId]
        const oppAccount = oppOwnerId ? db.accounts.find(item => item.id === oppOwnerId) : undefined
        const oppEcon = oppAccount?.game?.economy ?? sharedWorld.aiClubs?.[oppClubId]?.economy
        const gateReceipt = crossCupLowerTierGateReceipt({ cupId: cup.id, ownTier, opponentTier: oppTier, opponentEconomy: oppEcon })
        if (paysSeasonCupAppearanceGold(fixture) && awardSeasonCupMatch(game, cup.id, fixture.matchId, gateReceipt)) { changed = true; rewardChanged = true }
        if (!isPromotionCupId(cup.id) && cup.championId === clubId && round.round === cup.rounds.at(-1)?.round && round.fixtures.length === 1 && fixture.winnerId === clubId) {
          ensurePve(game)
          let trophy = game.pve!.trophies.find(item => item.cupId === `season-${cup.id}` && item.seasonIndex === input.season)
          if (!trophy) {
            const ownHome = input.home.team.id === clubId
            trophy = {
              cupId: `season-${cup.id}`, cupName: cup.name, seasonIndex: input.season, wonAt: input.kickoffAt,
              finalOpponent: ownHome ? input.away.team.name : input.home.team.name,
              finalScore: ownHome ? { ...record.score } : { home: record.score.away, away: record.score.home },
              ...(record.shootout ? { finalShootout: ownHome ? { ...record.shootout } : { home: record.shootout.away, away: record.shootout.home } } : {}),
              matchId: fixture.matchId,
            }
            game.pve!.trophies.push(trophy)
            changed = true
          }
          const reward = awardSeasonCupChampion(game, cup.id, input.season, trophy)
          if (reward.gold || reward.ceiling || reward.book) { changed = true; rewardChanged = true }
        }
      }
      if (!applied.has(fixture.matchId)) { applied.add(fixture.matchId); changed = true }
    }
    if (needsCupBackfill && cupBackfillReady && game.pve) { game.pve.seasonCupGoldVersion = 1; changed = true }
    if (changed) {
      account.appliedMatchIds = [...applied]
      const live = new Map((sharedWorld.teams?.[clubId]?.players ?? []).map((player) => [player.id, player]))
      for (const player of game.roster) {
        const shared = live.get(player.id)
        if (!shared) continue
        player.condition = shared.condition
        player.recoveryAt = shared.recoveryAt
      }
      if (coachedMatch && game.season.finished) {
        awardSeasonPrize(game)
        if (awardSeasonShopPoints(game) > 0) rewardChanged = true
      }
    }
    const book = sharedWorld.matchBook!
    let bookChanged = false
    const rosterKey = game.roster.map((p) => p.id).join(',')
    if (changed || sync.matchBookVer !== sharedMatchBookVersion || sync.chemistryRosterKey !== rosterKey || !game.chemistry || hasExpiredChemistry(game.chemistry, t, game.season.gameDayMs)) {
      const nextChemistry = chemistryForOwnPlayers(new Set(game.roster.map((p) => p.id)), t, game.season.gameDayMs)
      if (!deepEqual(game.chemistry, nextChemistry)) {
        game.chemistry = nextChemistry
        bookChanged = true
      } else {
        // 内容一致时仍切到共享冻结 PairChemistry 引用，释放重启反序列化产生的重复对象。
        game.chemistry = nextChemistry
      }
      sync.chemistryRosterKey = rosterKey
    }
    if (changed || sync.matchBookVer !== sharedMatchBookVersion) {
      if (discardHealedInjuries(game.injuries, book.healedInjuries, t, book.injuries)) bookChanged = true
      for (const [id, until] of Object.entries(book.injuries)) {
        const prev = game.injuries?.[id] ?? 0
        const next = Math.max(prev, until)
        if (next !== prev || !(id in (game.injuries ?? {}))) {
          (game.injuries ??= {})[id] = next
          bookChanged = true
        }
      }
      const ids = new Set<string>()
      for (const player of game.roster) ids.add(player.id)
      for (const team of game.aiTeams) for (const player of team.players) ids.add(player.id)
      for (const id of ids) {
        if (book.suspensions[id]) {
          if (!deepEqual(game.suspensions?.[id], book.suspensions[id])) {
            (game.suspensions ??= {})[id] = structuredClone(book.suspensions[id])
            bookChanged = true
          }
        } else if (book.conditionAt[id] !== undefined && game.suspensions && id in game.suspensions) {
          delete game.suspensions[id]
          bookChanged = true
        }
        if (book.yellowCounts[id] !== undefined && game.yellowCounts?.[id] !== book.yellowCounts[id]) {
          (game.yellowCounts ??= {})[id] = book.yellowCounts[id]
          bookChanged = true
        }
        const sharedApp = frozenAppearanceOf(id)
        if (sharedApp) {
          const current = game.appearances?.[id]
          if (current !== sharedApp) {
            if (!deepEqual(current, sharedApp)) bookChanged = true
            ;(game.appearances ??= {})[id] = sharedApp
          }
        }
      }
      if (game.appearances) {
        for (const id of Object.keys(game.appearances)) {
          if (!ids.has(id)) {
            delete game.appearances[id]
            bookChanged = true
          }
        }
      }
      sync.matchBookVer = sharedMatchBookVersion
    }
    return { changed: changed || bookChanged, rewardChanged }
  }

  /** 其他分区的赛程与积分同样以全服快照为准，不保留各账号各自抽象模拟的比分。 */
  function pullSharedWorld(account: Account): boolean {
    const clubId = ownedClubId(account)
    if (!clubId || !account.game.world || account.game.season.index !== sharedWorld.world.seasonIndex) return false
    if (account.game.world.clubs.find((club) => club.id === 'player')?.squadKey !== clubId) return false
    const sync = syncOf(account)
    if (sync.worldVer === sharedWorldVersion && sync.marketVer === market.version && sync.worldSeason === sharedWorld.world.seasonIndex) {
      return false
    }
    const canonical = worldForClub(sharedWorld.world, clubId, sharedWorldReadOnlyCache())
    sync.worldVer = sharedWorldVersion
    sync.marketVer = market.version
    sync.worldSeason = sharedWorld.world.seasonIndex
    const syncSeasonEnvPlan = (ownDiv: WorldState['divisions'][number] | undefined): boolean => {
      if (!ownDiv?.environmentPlan || ownDiv.environmentPlan.seasonIndex !== account.game.season.index) return false
      if (deepEqual(account.game.season.environmentPlan, ownDiv.environmentPlan)) return false
      account.game.season.environmentPlan = structuredClone(ownDiv.environmentPlan)
      return true
    }
    if (deepEqual(account.game.world, canonical)) {
      // 内容一致但引用未共享时直接切至共享只读世界快照（不增加 revision、不触发额外落盘）。
      const ownDiv = canonical.divisions.find((item) => item.divisionId === account.game.season.divisionId)
      if (ownDiv && ownDiv.index === account.game.season.index && ownDiv.round === account.game.season.round && !account.game.activeMatch?.context.isLeague) {
        ownDiv.fixtures = account.game.season.fixtures
      }
      account.game.world = canonical
      return syncSeasonEnvPlan(ownDiv)
    }
    const ownDiv = canonical.divisions.find((item) => item.divisionId === account.game.season.divisionId)
    if (ownDiv && ownDiv.index === account.game.season.index && ownDiv.round === account.game.season.round && !account.game.activeMatch?.context.isLeague) {
      ownDiv.fixtures = account.game.season.fixtures
    }
    syncSeasonEnvPlan(ownDiv)
    account.game.world = canonical
    return true
  }

  /** 账号只拥有自己的阵容；其他球队每次都从全服名册读取，禁止旧存档覆盖共享球队。 */
  function pullSharedFixtures(account: Account): boolean {
    const season = account.game.season
    const clubId = ownedClubId(account)
    const divIdx = sharedWorld.world.divisions.findIndex((item) => item.divisionId === season.divisionId && item.index === season.index)
    const division = divIdx >= 0 ? sharedWorld.world.divisions[divIdx] : undefined
    if (!clubId || !division) return false
    const sync = syncOf(account)
    const hasLegacyLeague = !!account.game.activeMatch?.context.isLeague
    if (!hasLegacyLeague && sync.fixturesVer === sharedWorldVersion && sync.worldSeason === sharedWorld.world.seasonIndex) {
      return false
    }
    const frozenDivFixtures = sharedWorldReadOnlyCache().divisionFixtures?.[divIdx]
    const sourceFixtures = frozenDivFixtures ?? division.fixtures
    const canonicalMap = new Map<string, (typeof division.fixtures)[number]>()
    for (const item of sourceFixtures) canonicalMap.set(`${item.round}|${item.homeId}|${item.awayId}`, item)
    let changed = false
    for (let i = 0; i < season.fixtures.length; i++) {
      const fixture = season.fixtures[i]
      const mine = fixture.homeId === 'player' || fixture.awayId === 'player'
      const homeId = fixture.homeId === 'player' ? clubId : fixture.homeId
      const awayId = fixture.awayId === 'player' ? clubId : fixture.awayId
      const canonical = canonicalMap.get(`${fixture.round}|${homeId}|${awayId}`)
      // 所有已赛结果都以全服为准，包括接管前的 AI 战绩和本账号自己的旧比分。
      // 仅保留旧版正在进行中的这一场，不让异步刷新中断比赛。
      if (mine && account.game.activeMatch?.context.isLeague && account.game.activeMatch.context.round === fixture.round) continue
      if (!canonical) continue
      if (!canonical.played || !canonical.score) {
        if (fixture.kickoffAt !== canonical.kickoffAt || fixture.gameDay !== canonical.gameDay) {
          season.fixtures[i] = !mine && !fixture.played
            ? canonical
            : { ...fixture, kickoffAt: canonical.kickoffAt, gameDay: canonical.gameDay }
          changed = true
        } else if (!mine && !fixture.played && fixture !== canonical && deepEqual(fixture, canonical)) {
          // 非本队未赛赛程直接共享冻结对象，不改动 revision。
          season.fixtures[i] = canonical
        }
        continue
      }
      if (!mine) {
        if (fixture === canonical) continue
        if (!deepEqual(fixture, canonical)) changed = true
        season.fixtures[i] = canonical
        continue
      }
      const next = { ...fixture, ...canonical, homeId: fixture.homeId, awayId: fixture.awayId, isPlayer: true,
        scorers: canonical.scorers?.map((item) => ({ ...item, teamId: item.teamId === clubId ? 'player' : item.teamId })),
        assisters: canonical.assisters?.map((item) => ({ ...item, teamId: item.teamId === clubId ? 'player' : item.teamId })),
      }
      if (deepEqual(next, fixture)) continue
      season.fixtures[i] = next
      changed = true
    }
    if (!hasLegacyLeague && season.round !== division.round) { season.round = division.round; changed = true }
    if (season.gameDayMs !== division.gameDayMs) { season.gameDayMs = division.gameDayMs; changed = true }
    if (season.kickoffSchedule !== division.kickoffSchedule) { season.kickoffSchedule = division.kickoffSchedule; changed = true }
    if (division.honours && !deepEqual(season.honours, division.honours)) {
      season.honours = structuredClone(division.honours)
      changed = true
    }
    if (changed) {
      const names = new Map(account.game.world?.clubs.map((club) => [club.id, club.name]) ?? [])
      const dMap = ffpDeductionsForTable(sharedWorld.world.ffpDeductionsByClub, clubId, account.game.ffp?.pointsDeducted)
      season.table = computeWorldTable(season.clubIds ?? [], season.fixtures, names, dMap)
      season.finished = season.fixtures.every((fixture) => fixture.played)
      season.champion = season.finished ? season.table[0]?.teamId ?? null : null
      season.playerFinish = season.finished ? season.table.findIndex((row) => row.teamId === 'player') + 1 : null
      const local = account.game.world?.divisions.find((item) => item.divisionId === season.divisionId)
      if (local) { local.fixtures = season.fixtures; local.table = season.table }
    } else {
      const local = account.game.world?.divisions.find((item) => item.divisionId === season.divisionId)
      if (local && local.fixtures !== season.fixtures) local.fixtures = season.fixtures
    }
    if (!hasLegacyLeague) {
      sync.fixturesVer = sharedWorldVersion
      sync.worldSeason = sharedWorld.world.seasonIndex
    }
    return changed
  }

  function pullSharedTeams(account: Account): boolean {
    const sync = syncOf(account)
    if (sync.teamsVer === sharedTeamsPublicVersion && sync.worldSeason === sharedWorld.world.seasonIndex) {
      return false
    }
    const ids = account.game.season.clubIds ?? []
    const teams = ids.filter((id) => id !== 'player').map((id) => sharedWorld.teams?.[id]).filter((team): team is AITeam => !!team)
    if (teams.length !== ids.length - 1) return false
    let changed = false
    if (account.game.world?.clubs) {
      let clubs = account.game.world.clubs
      let clubsCloned = false
      const teamIds = new Set(teams.map((team) => team.id))
      const sharedClubs = new Map(sharedWorld.world.clubs.map((club) => [club.id, club]))
      const readOnlyClubs = new Map(sharedWorldReadOnlyCache().clubs?.map((club) => [club.id, club]) ?? [])
      for (let i = 0; i < clubs.length; i++) {
        const local = clubs[i]
        if (!teamIds.has(local.id)) continue
        const shared = sharedClubs.get(local.id)
        if (!shared) continue
        const starsDiff = !deepEqual(local.starPlayerIds, shared.starPlayerIds)
        const nameDiff = local.name !== shared.name
        if (starsDiff || nameDiff) {
          if (!clubsCloned) {
            clubs = [...clubs]
            account.game.world.clubs = clubs
            clubsCloned = true
          }
          const ro = readOnlyClubs.get(local.id)
          clubs[i] = ro && ro.name === shared.name && deepEqual(ro.starPlayerIds, shared.starPlayerIds)
            ? ro
            : Object.freeze({ ...local, starPlayerIds: [...shared.starPlayerIds], name: shared.name })
          changed = true
        }
      }
    }
    const current = account.game.aiTeams
    const frozenTeams = teams.map((team) => frozenSharedTeam(team.id, team))
    let teamsChanged = current.length !== frozenTeams.length
    if (!teamsChanged) {
      for (let i = 0; i < frozenTeams.length; i++) {
        if (current[i] !== frozenTeams[i] && !deepEqual(current[i], frozenTeams[i], AI_TEAM_COMPARE_IGNORE)) {
          teamsChanged = true
          break
        }
      }
    }
    if (teamsChanged) {
      account.game.aiTeams = frozenTeams
      changed = true
    } else if (current.some((team, index) => team !== frozenTeams[index])) {
      // 内容一致但引用未共享时直接切到共享冻结对象，不改动 revision、不触发落盘。
      account.game.aiTeams = frozenTeams
    }
    sync.teamsVer = sharedTeamsPublicVersion
    sync.worldSeason = sharedWorld.world.seasonIndex
    return changed
  }

  /** 公开外观的全部字段（未装备的字段显式为 undefined，用于清除共享世界里的旧值）。 */
  function equippedFields(cosmetics: ReturnType<typeof publicClubCosmetics>) {
    return Object.fromEntries(PUBLIC_CLUB_COSMETIC_FIELDS.map((field) => [field, cosmetics[field]])) as ReturnType<typeof publicClubCosmetics>
  }

  /** 已接管球队的变动写回唯一名册；同一场比赛的结果只由第一个完成的教练写入。 */
  function publishClub(account: Account): void {
    const clubId = ownedClubId(account)
    if (!clubId || !sharedWorld.teams?.[clubId] || account.game.world?.clubs.find((item) => item.id === 'player')?.squadKey !== clubId) return
    const team = sharedWorld.teams[clubId]
    let anyChanged = false
    let worldChanged = false
    let teamMutated = false
    let teamsPublicChanged = false
    let matchBookChanged = false
    const book = sharedWorld.matchBook!
    const ownPlayers = new Set(account.game.roster.map((p) => p.id))
    const chemNow = now()
    const ownRoles: Record<string, import('../src/game/types.ts').RoleId> = {}
    for (const s of account.game.lineup.starters) ownRoles[s.playerId] = s.role
    for (const p of account.game.roster) if (!ownRoles[p.id]) ownRoles[p.id] = inferPlayerPrimaryRole(p)
    if (mergeChemistryTraining(book, account.game.chemistry, ownPlayers, chemNow, account.game.season.gameDayMs, { prune: false, rolesByPlayer: ownRoles })) {
      invalidateChemistryIndex()
      anyChanged = true
      matchBookChanged = true
    }
    account.game.chemistry = chemistryForOwnPlayers(ownPlayers, chemNow, account.game.season.gameDayMs)
    const rosterDiff = compareTeamPlayers(team.players, account.game.roster)
    const lineupChanged = !deepEqual(team.lineup, account.game.lineup)
    const nameChanged = team.name !== account.game.clubName
    const sharedClub = sharedWorld.world.clubs.find((item) => item.id === clubId)
    const cosmetics = publicClubCosmetics(account.game.cosmetics)
    const cosmeticsChanged = !deepEqual(publicClubCosmetics(team), cosmetics)
    if (rosterDiff.anyChanged || lineupChanged || nameChanged || cosmeticsChanged) {
      sharedWorld.teams[clubId] = { ...team, ...equippedFields(cosmetics), name: account.game.clubName, players: structuredClone(account.game.roster), lineup: structuredClone(account.game.lineup) }
      anyChanged = true
      teamMutated = true
      if (rosterDiff.publicChanged || lineupChanged || nameChanged || cosmeticsChanged) teamsPublicChanged = true
    }
    let clubNameChanged = false
    if (sharedClub) {
      if (!deepEqual(publicClubCosmetics(sharedClub), cosmetics)) {
        for (const [key, value] of Object.entries(equippedFields(cosmetics))) {
          if (value === undefined) delete sharedClub[key as keyof typeof cosmetics]
          else Object.assign(sharedClub, { [key]: value })
        }
        anyChanged = worldChanged = true
      }
      if (sharedClub.name !== account.game.clubName) { sharedClub.name = account.game.clubName; anyChanged = true; worldChanged = true; clubNameChanged = true }
      const stars = account.game.roster.filter((player) => player.starKey)
      const starIds = stars.map((player) => player.id)
      if (!deepEqual(sharedClub.starPlayerIds, starIds)) {
        sharedClub.starPlayerIds = starIds
        anyChanged = true
        worldChanged = true
      }
      for (const player of stars) if (sharedWorld.world.starAges[player.id] !== (player.age ?? 24)) {
        sharedWorld.world.starAges[player.id] = player.age ?? 24
        anyChanged = true
        worldChanged = true
      }
      if (syncClubLiveTactics(sharedClub, sharedWorld.teams[clubId])) {
        anyChanged = true
        worldChanged = true
      }
    }
    const division = sharedWorld.world.divisions.find((item) => item.divisionId === account.game.season.divisionId && item.index === account.game.season.index)
    if (division) {
      let fixturesChanged = false
      for (const fixture of account.game.season.fixtures) {
        // 只有升级前已经在进行中的旧版联赛仍可回写；队列比赛的赛果只由统一发布事务写入。
        if (!fixture.played || !fixture.score || !fixture.matchId || fixture.matchId.startsWith('q-') || (fixture.homeId !== 'player' && fixture.awayId !== 'player')) continue
        const homeId = fixture.homeId === 'player' ? clubId : fixture.homeId
        const awayId = fixture.awayId === 'player' ? clubId : fixture.awayId
        const canonical = division.fixtures.find((item) => item.round === fixture.round && item.homeId === homeId && item.awayId === awayId)
        // 已结算的比赛不可重算或改写，接管球队不能把历史 AI 比分变成新教练的比赛。
        if (!canonical || canonical.played || canonical.reportedBy) continue
        canonical.score = { ...fixture.score }
        canonical.played = true
        canonical.autoSimulated = fixture.autoSimulated
        canonical.reportedBy = account.id
        fixturesChanged = true
      }
      if (fixturesChanged || clubNameChanged) {
        const names = new Map(sharedWorld.world.clubs.map((club) => [club.id, club.name]))
        division.table = computeWorldTable(division.clubIds ?? [], division.fixtures, names, ffpDeductionsForTable(sharedWorld.world.ffpDeductionsByClub))
        division.finished = division.fixtures.every((fixture) => fixture.played)
        division.champion = division.finished ? division.table[0]?.teamId ?? null : null
        syncWorldAIAchievements(sharedWorld.world, sharedWorld.aiClubs, sharedWorld.teams, now(), sharedWorld.owners)
        anyChanged = true
        worldChanged = true
      }
    }
    if (anyChanged) {
      const conditionOnly = !worldChanged && !teamsPublicChanged && !matchBookChanged
      const parts: WorldPartScope[] = []
      if (worldChanged) parts.push('world')
      if (matchBookChanged) parts.push('matchBook:chemistry')
      persistWorld({
        world: worldChanged,
        teams: teamsPublicChanged,
        matchBook: matchBookChanged,
        lowPriority: conditionOnly,
        incremental: true,
        parts,
        ...(teamMutated ? { teamIds: [clubId] } : {}),
      })
    }
  }

  function publicFacilities(economy: AIClubState['economy'] | undefined) {
    if (!economy) return undefined
    return Object.fromEntries(availableFacilityIds(serverSeason()).map(id => [id, economy[id] ?? STARTING_FACILITY_STAGE]))
  }
  const publicPlayerCA = (player: Player): number => displayCA(caOf(player.attrs, player.positions.GK > 0))

  function publicPlayer(player: Player) {
    const { id, name, enName, country, era, age, foot, height, positions, detailedPositions, attrs, baseAttrs, traitId, skills, skillTiers } = player
    const visible = Object.fromEntries(mainAttrsFor(positions.GK > 0).map((key) => [key, attrs[key]]))
    // ca 是现在装备的那张卡；baseCa 是没练过的原始属性，两者之差就是卡带来的提升。
    const baseCa = baseAttrs ? displayCA(caOf(baseAttrs, positions.GK > 0)) : undefined
    return {
      id,
      name,
      enName,
      country,
      era,
      age,
      foot,
      height,
      positions,
      detailedPositions,
      primaryDetailedPosition: player.positionProfile?.primary,
      attrs: visible,
      ...(player.talentWatch && (age ?? 99) <= 19 ? { talentWatch: true } : {}),
      traitId,
      skills,
      skillTiers,
      ca: publicPlayerCA(player),
      baseCa,
      youthOrigin: publicYouthOrigin(player.youthOrigin),
      styleImprint: player.styleImprint,
      ...(player.retiringSeason !== undefined ? { retiringSeason: player.retiringSeason } : {}),
      ...(player.loan ? { loan: player.loan } : {}),
    }
  }
  // 清理旧版新账号准备期并补齐真实在线时间戳。
  for (const account of db.accounts) {
    let removedPreparation = false
    if (account.lastUserRevision === undefined) {
      account.lastUserRevision = account.revision
      removedPreparation = true
    }
    if (!isVacantSeat(account.id) && account.lastOnlineSeason === undefined) {
      // 老库没有可靠的上线赛季，从升级时开始计数，不追溯删号。
      account.lastOnlineSeason = sharedWorld.world.seasonIndex
      removedPreparation = true
    }
    if (account.lastOnlineAt === undefined) {
      account.lastOnlineAt = account.updatedAt || account.createdAt || now()
      removedPreparation = true
    }
    const clubId = ownedClubId(account)
    if (clubId && !account.appliedMatchIds) {
      account.appliedMatchIds = inheritedMatchIds(account.game, clubId)
      removedPreparation = true
    }
    if (account.game?.settings && 'autoSettle' in account.game.settings) {
      delete (account.game.settings as { autoSettle?: unknown }).autoSettle
      removedPreparation = true
    }
    if (removedPreparation) persistAccount(account)
  }

  /** 构建全服各俱乐部的一阵最强卡 RANK 映射（玩家与 AI 统一口径，用于董事会目标按 RANK 动态定档）。 */
  function boardRatingsByClubId(
    teamsMap: Record<string, AITeam> | undefined = sharedWorld.teams,
    overrides?: Iterable<{ clubId: string; game: GameState }>,
  ): Record<string, number> {
    const out: Record<string, number> = {}
    if (teamsMap) {
      for (const [id, team] of Object.entries(teamsMap)) {
        if (team?.players?.length && team.lineup) {
          out[id] = lineupRating(team.players, team.lineup)
        }
      }
    }
    if (overrides) {
      for (const { clubId, game } of overrides) {
        if (game?.roster?.length && game.lineup) {
          out[clubId] = lineupRating(game.roster, game.lineup, game.cards)
        }
      }
    } else {
      for (const account of db.accounts) {
        const clubId = ownedClubId(account)
        if (!clubId || !account.game?.roster?.length || !account.game.lineup) continue
        out[clubId] = lineupRating(account.game.roster, account.game.lineup, account.game.cards)
      }
    }
    return out
  }

  // 一次性历史校准：按真实球队 RANK 重新校准本季进行中的董事会目标（已锁定档位只放宽不收紧，不动预算）。
  if (sharedWorld.boardRankCalibrationVersion !== 3) {
    const startupRatings = boardRatingsByClubId()
    let recalibrated = 0
    for (const account of db.accounts) {
      const clubId = ownedClubId(account)
      if (!clubId || !account.game) continue
      const round = account.game.season?.round ?? 1
      const changed = account.game.season?.finished
        ? refreshOffseasonBoardPreview(account.game, clubId, sharedWorld.teams, startupRatings)
        : recalibrateActiveBoardMandate(account.game, sharedWorld.teams, startupRatings, {
            unlockWithinWindow: round > 3 && round <= BOARD_CHOICE_MAX_ROUND,
          })
      if (changed) {
        account.revision++
        persistAccount(account)
        recalibrated++
      }
    }
    sharedWorld.boardRankCalibrationVersion = 3
    persistWorld({ world: true })
    if (recalibrated > 0) {
      console.info(`已按球队真实 RANK 重校准 ${recalibrated} 支俱乐部的董事会目标档位`)
    }
  }

  // S5 开赛前一次性迁移：对尚无已赛场次且未锁阵的第 5 赛季按 CA 蛇形重排同级别多赛区，并用新随机配对重建各赛区赛程。
  if (sharedWorld.s5ZoneFixtureRebalanceVersion !== 1) {
    const firstR1Kickoff = sharedWorld.world.divisions
      .flatMap((d) => d.fixtures.filter((f) => f.round === 1 && typeof f.kickoffAt === 'number').map((f) => f.kickoffAt!))
      .reduce((min, at) => Math.min(min, at), Infinity)
    const allUnplayed = sharedWorld.world.divisions.length > 0
      && sharedWorld.world.divisions.every((d) => d.fixtures.every((f) => !f.played))
    const canRebalanceS5 = sharedWorld.world.seasonIndex === 5
      && db.accounts.length > 0
      && allUnplayed
      && (!Number.isFinite(firstR1Kickoff) || now() < firstR1Kickoff - LINEUP_LOCK_MS)
    if (canRebalanceS5) {
      const rebalanceRatings: Record<string, number> = {}
      for (const [id, team] of Object.entries(sharedWorld.teams ?? {})) {
        if (team?.players?.length) rebalanceRatings[id] = bestElevenRating(team.players)
      }
      for (const account of db.accounts) {
        const clubId = ownedClubId(account)
        if (!clubId || !account.game?.roster?.length) continue
        rebalanceRatings[clubId] = bestElevenRating(account.game.roster, account.game.cards)
      }
      const prevConf = new Map(sharedWorld.world.clubs.map((c) => [c.id, c.conference]))
      rebalanceWorldConferencesByCA(sharedWorld.world, rebalanceRatings, hasDualD1(sharedWorld.world))
      const movedClubs = sharedWorld.world.clubs.filter((c) => prevConf.get(c.id) !== c.conference).length
      const nextDivisions = divisionIdsOf(sharedWorld.world).map((divId) =>
        buildWorldDivision(sharedWorld.world, divId, sharedWorld.seed, sharedWorld.world.seasonStartedAt, sharedWorld.world.seasonIndex),
      )
      sharedWorld.world.divisions = nextDivisions
      ensureWorldCalendar(sharedWorld.world)
      sharedWorld.s5ZoneFixtureRebalanceVersion = 1
      persistWorld({ world: true })

      const nextBoardRatings = boardRatingsByClubId()
      const t = now()
      let syncedAccounts = 0
      for (const account of db.accounts) {
        const clubId = ownedClubId(account)
        if (!clubId || !account.game || account.game.season?.index !== sharedWorld.world.seasonIndex) continue
        const projectedWorld = worldForClub(sharedWorld.world, clubId)
        const ownDiv = projectedWorld.divisions.find((d) => d.clubIds?.includes('player'))
        if (!ownDiv) continue
        account.game.world = projectedWorld
        account.game.season = ownDiv
        account.game.aiTeams = (ownDiv.clubIds ?? [])
          .filter((id) => id !== 'player')
          .map((id) => sharedWorld.teams?.[id])
          .filter((team): team is AITeam => !!team)
          .map((team) => frozenSharedTeam(team.id, team))
        recalibrateActiveBoardMandate(account.game, sharedWorld.teams, nextBoardRatings)
        accountSync.delete(account)
        account.revision++
        account.lastUserRevision = account.revision
        account.updatedAt = t
        persistAccount(account)
        syncedAccounts++
      }
      console.info(`S5 开赛前已完成 CA 蛇形赛区重排与随机赛程重建：调整 ${movedClubs} 支俱乐部赛区，同步 ${syncedAccounts} 个教练存档`)
    } else {
      sharedWorld.s5ZoneFixtureRebalanceVersion = 1
      persistWorld({ world: true })
    }
  }

  // 一次性历史清理：将旧版无上限报价堆积下来的重复/过量 pending 报价收口到新上限，并解除旧 16 小时不满状态。
  if (sharedWorld.offerFloodCleanupVersion !== 1) {
    let cleanedAccounts = 0
    let withdrawnOffers = 0
    let clearedUnhappy = 0
    const t = now()
    for (const account of db.accounts) {
      if (isVacantSeat(account.id) || !account.game) continue
      const res = cleanupFloodedOffers(account.game, t)
      if (!res.changed) continue
      account.revision++
      account.lastUserRevision = account.revision
      account.updatedAt = t
      persistAccount(account)
      cleanedAccounts++
      withdrawnOffers += res.withdrawnOffers
      clearedUnhappy += res.clearedUnhappy
    }
    sharedWorld.offerFloodCleanupVersion = 1
    persistWorld({ world: true })
    if (cleanedAccounts > 0) {
      console.info(`已清理历史过量报价：整理 ${cleanedAccounts} 个账号，撤回 ${withdrawnOffers} 份重复/过量报价，解除 ${clearedUnhappy} 名球员旧不满状态`)
    }
  }

  // 启动幂等补算：若当前赛季尚未生成「告别赛季退役名单」，在服务端开季补齐并锁定挂牌/待回复报价。
  if (sharedWorld.world.retirementAnnouncedSeason !== sharedWorld.world.seasonIndex) {
    const season = sharedWorld.world.seasonIndex
    const announcedAt = now()
    let teamsChanged = false
    for (const [clubId, team] of Object.entries(sharedWorld.teams ?? {})) {
      if (sharedWorld.owners[clubId]) continue
      if (announcePlayerPoolRetirements(team.players, splitSeed(sharedWorld.seed, `world-retire-${clubId}`), season).length) {
        teamsChanged = true
      }
    }
    for (const account of db.accounts) {
      if (!account.game) continue
      const clubId = ownedClubId(account)
      const rosterSeed = splitSeed(account.game.seed, `club-${clubId || account.id}-retirement`)
      const announced = announcePlayerPoolRetirements(account.game.roster, rosterSeed, season)
      if (account.game.world) account.game.world.retirementAnnouncedSeason = season
      const locked = lockRetiringOffersAndListings(account.game, announcedAt)
      if (announced.length || locked) {
        if (clubId && sharedWorld.teams?.[clubId]) {
          sharedWorld.teams[clubId] = { ...sharedWorld.teams[clubId], players: structuredClone(account.game.roster) }
          teamsChanged = true
        }
        account.revision++
        persistAccount(account)
      }
    }
    sharedWorld.world.retirementAnnouncedSeason = season
    persistWorld({ world: true, teams: teamsChanged })
  }

  // 启动幂等补算：为旧版球探报告与旧外派候选补齐个人隐藏属性上限并落盘，避免跨赛区/市场离队后显示为 —。
  {
    const backfillAt = now()
    let backfilledAccounts = 0
    for (const account of db.accounts) {
      if (!account.game?.scoutReports?.length && !account.game?.scoutExpeditions?.length) continue
      if (!backfillScoutHiddenCeilings(account.game, backfillAt, resolveSharedPlayer, { includePending: true })) continue
      account.revision++
      persistAccount(account)
      backfilledAccounts++
    }
    if (backfilledAccounts > 0) {
      console.info(`已为 ${backfilledAccounts} 个账号的历史球探报告与外派记录补齐隐藏属性上限`)
    }
  }

  function enqueueClientTask(client: EventClient, task: () => Promise<void> | void): void {
    client.queue = client.queue
      .then(() => {
        if (client.closed || client.sink.isClosed()) return
        return task()
      })
      .catch(() => {})
  }

  function sendClientRaw(client: EventClient, text: string): void {
    enqueueClientTask(client, () => {
      if (!client.closed && !client.sink.isClosed()) client.sink.writeRaw(text)
    })
  }

  /** 全服广播用的竞拍信息：不含账号 ID 以外的隐私，也不带完整球员池，池子变了客户端按 version 重新拉。 */
  const marketPayload = () => ({ type: 'market', auctions: market.auctions, log: market.log, version: market.version, serverTime: now() })
  function broadcastMarket(): void {
    if (clients.size === 0) return
    const message = `data: ${JSON.stringify(marketPayload())}\n\n`
    for (const group of clients.values()) for (const client of group) sendClientRaw(client, message)
  }

  const onSomeRoster = (playerId: string, except?: Account) =>
    db.accounts.some((account) => account !== except && account.game?.roster?.some((player) => player.id === playerId))

  /** 接受解约后，旧标签页可能在市场推送到达前重传旧自由球员列表；只丢弃已有权威去向的副本。 */
  function discardSettledYouthReleases(account: Account, incoming: GameState): boolean {
    if (!incoming.freeStars.length) return false
    const owned = new Set(account.game.roster.map(player => player.id))
    for (const listing of account.game.market?.listings ?? []) owned.add(listing.player.id)
    const submitted = incoming.freeStars.filter(player => !owned.has(player.id) && (player.youthOrigin || player.id.startsWith('academy-')))
    if (!submitted.length) return false
    const targets = new Set(submitted.map(player => player.id))
    const settled = new Set<string>()
    const mark = (player: Player) => { if (targets.has(player.id)) settled.add(player.id) }
    for (const player of market.pool) mark(player)
    if (settled.size < targets.size) {
      for (const team of Object.values(sharedWorld.teams ?? {})) for (const player of team.players) mark(player)
      for (const id of targets) if (!settled.has(id) && onSomeRoster(id, account)) settled.add(id)
    }
    if (!settled.size) return false
    incoming.freeStars = incoming.freeStars.filter(player => !settled.has(player.id))
    return true
  }

  /** 账号里放出来的自由球员进全服市场。别人已经签走的人不会回来。 */
  function absorbInto(account: Account): boolean {
    if (!account.game?.freeStars?.length) return false
    const before = market.version
    const onAuction = (id: string) => market.auctions.some((auction) => auction.playerId === id)
    const changed = absorbFreeAgents(market, account.game, (id) => onAuction(id) || onSomeRoster(id))
    if (market.version !== before) {
      persistMarket()
      broadcastMarket()
    }
    return changed
  }

  /** 电脑球队赢下竞拍：扣钱、把人记进账本，同时直接进当季名单。 */
  const aiBidder: AIBidder = {
    balance: (clubId) => sharedWorld.aiClubs?.[clubId]?.economy.balance ?? 0,
    canSign: (clubId, player, auction, bid) => {
      const at = now()
      const own = aiAuctionCommitmentId(auction.playerId)
      const others = sharedAICommitments(at).filter(item => item.clubId === clubId && item.id !== own)
      const buyer = sharedMarketClubs([clubId], at, others)[0]
      if (!buyer) return false
      const buyDay = aiBuyDayOf(at, sharedWorld.world.clockShift ?? 0)
      const context = aiRecruitmentContext({ ...buyer, season: serverSeason(), settledRound: settledWorldRound(), now: at, buyDay })
      const isPlayerListing = Boolean(auction.listing)
      return !context.projectedIds.has(player.id) && context.availableBudget >= bid.amount
        && (isPlayerListing || context.buysLeft(untrainedPlayer(player)) > 0) && context.projected.length < AI_SQUAD_LIMIT
    },
    sign: (clubId, player, amount, auction) => {
      const state = sharedWorld.aiClubs?.[clubId]
      const team = sharedWorld.teams?.[clubId]
      if (!state || !team) return
      const signing = untrainedPlayer(player)
      breakYouthLoyalty(signing)
      signing.contract = { clubId, wage: signing.contract?.wage ?? wageForPlayer(signing), expiresSeason: serverSeason() + 3 }
      signing.acquiredMeta = { acquiredFee: amount, acquiredSeason: serverSeason(), acquiredRound: settledWorldRound() }
      const at = now()
      const season = serverSeason()
      const round = worldRound()
      const settledRound = settledWorldRound()
      const buyDay = aiBuyDayOf(at, sharedWorld.world.clockShift ?? 0)
      const ordinaryLeft = aiBuysLeft(state, season, 0, { round: settledRound, day: buyDay, reserve: true })
      const useReplacementCredit = aiSaleReplacementCreditsOf(state, season) > 0 && (
        ordinaryLeft <= 0
        || team.players.length < AI_TARGET_SQUAD
        || Boolean(state.replacementNeeds?.some((need) => need.season === season && need.position === primaryPosition(signing)))
      )
      recordAISigning(state, signing, amount)
      // 玩家市场挂牌不占用 AI 常规每日/赛季买人名额
      if (!auction?.listing) noteAIBuy(state, season, { round, day: buyDay, useReplacementCredit })
      if (state.replacementNeeds?.length) {
        const signedPos = primaryPosition(signing)
        const needIdx = state.replacementNeeds.findIndex((need) => need.season === season && need.position === signedPos)
        if (needIdx >= 0) state.replacementNeeds.splice(needIdx, 1)
      }
      team.players = [...team.players, signing]
      registerAIStar(sharedWorld.world, clubId, team, signing)
      // 拍下的球员要能进首发：只修“不合法”的阵容会让他一直坐在名单外。
      refreshAILineup(team)
      const club = sharedWorld.world.clubs.find((item) => item.id === clubId)
      if (club) syncClubLiveTactics(club, team)
      reconcileAIOffersAfterBuy(clubId, signing)
    },
  }

  /**
   * 全服自由市场每个游戏日补到 200 人：先算当天挂牌的球星和留在市场上的球员，不足的用当天生成的随机球员补；
   * 前几天没人要的随机球员销毁（正在竞拍的等竞拍结束）。每个游戏日只做一次。
   */
  function collectScoutKeptIds(t: number): Set<string> {
    const kept = new Set<string>()
    for (const account of db.accounts) {
      const reports = account.game?.scoutReports
      if (!reports?.length) continue
      for (const report of reports) {
        if (report.source === 'market' && scoutKeepsOnMarket(account.game, report.playerId, t)) kept.add(report.playerId)
      }
    }
    return kept
  }

  function sharedScoutKeeps(playerId: string, t: number): boolean {
    return db.accounts.some(account => account.game && scoutKeepsOnMarket(account.game, playerId, t))
  }

  function sharedAvailable(player: Player, t: number, keptIds?: ReadonlySet<string>): boolean {
    const anchor = { world: sharedWorld.world, createdAt: sharedWorld.startedAt }
    const day = marketDayOf(anchor, t)
    if (player.marketAvailableDay !== undefined && day < player.marketAvailableDay) return false
    const kept = keptIds ? keptIds.has(player.id) : sharedScoutKeeps(player.id, t)
    return (player.marketDay === undefined || player.marketDay >= day || kept) &&
      (kept || isOnMarketToday(anchor, player, t))
  }

  function refreshSharedFreeMarket(): void {
    const anchor = { world: sharedWorld.world, createdAt: sharedWorld.startedAt }
    const t = now()
    const day = marketDayOf(anchor, t)
    const keptIds = collectScoutKeptIds(t)
    const auctionIds = new Set(market.auctions.map((auction) => auction.playerId))
    const busy = (id: string) => auctionIds.has(id) || keptIds.has(id)
    const needsMarketCaUpgrade = sharedWorld.marketRandomCaVersion !== 2
    const needsPositionBalanceUpgrade = sharedWorld.marketPositionBalanceVersion !== 1
    const needsDailyFreshUpgrade = sharedWorld.marketDailyFreshVersion !== 1
    const needsStagnantPruneUpgrade = sharedWorld.marketStagnantPruneVersion !== 1
    if (needsMarketCaUpgrade || needsPositionBalanceUpgrade || needsDailyFreshUpgrade) {
      market.pool = market.pool.filter((player) => player.marketDay === undefined || busy(player.id))
      sharedWorld.freeMarketDay = undefined
      sharedWorld.marketRandomCaVersion = 2
      sharedWorld.marketPositionBalanceVersion = 1
      sharedWorld.marketDailyFreshVersion = 1
    }
    if (needsStagnantPruneUpgrade) {
      // 保留当天已投放的随机新秀（避免重复触发或丢失已生成的值得跟踪标记），仅触发存量非球星精简。
      sharedWorld.freeMarketDay = undefined
      sharedWorld.marketStagnantPruneVersion = 1
    }
    if (sharedWorld.marketTalentBackfillVersion !== 1 && (sharedWorld.world?.seasonIndex ?? 0) >= 7) {
      const ledger = currentTalentLedger()
      if (ledger) {
        const res = backfillMarketTalents(ledger, market.pool)
        let ownedAwarded = 0
        let ownedWatched = 0
        for (const account of db.accounts) {
          const roster = account.game?.roster
          if (!roster?.length) continue
          const beforeWatch = new Set(roster.filter(p => p.talentWatch).map(p => p.id))
          const ownedRes = backfillMarketTalents(ledger, roster)
          ownedAwarded += ownedRes.awarded
          ownedWatched += ownedRes.watched
          if (ownedRes.watched > 0 || roster.some(p => p.talentWatch && !beforeWatch.has(p.id))) {
            publishClub(account)
            account.revision++
            account.lastUserRevision = account.revision
            account.updatedAt = t
            persistAccount(account)
          }
        }
        sharedWorld.marketTalentBackfillVersion = 1
        market.version += 1
        persistMarket()
        broadcastMarket()
        if (res.awarded > 0 || res.watched > 0 || ownedAwarded > 0 || ownedWatched > 0) {
          console.log(`存量小妖隐藏天赋补抽完成：自由市场新增 ${res.awarded} 名隐藏天赋/${res.watched} 名值得跟踪，玩家阵容补抽 ${ownedAwarded} 名隐藏天赋/${ownedWatched} 名值得跟踪`)
        }
      }
    }
    if (sharedWorld.freeMarketDay === day) {
      const pool = market.pool.filter(player => player.marketDay === undefined || player.marketDay >= day || busy(player.id))
      if (pool.length !== market.pool.length) {
        market.pool = pool
        market.version++
        persistMarket()
        broadcastMarket()
      }
      return
    }
    sharedWorld.freeMarketDay = day
    const result = refreshFreeMarket({ pool: market.pool, anchor, now: t, seed: sharedWorld.seed, busy })
    if (result.changed || needsMarketCaUpgrade || needsPositionBalanceUpgrade || needsDailyFreshUpgrade || needsStagnantPruneUpgrade) {
      const ledger = currentTalentLedger()
      if (ledger) {
        const existing = new Set(market.pool.map(p => p.id))
        const live = new Set([...worldTalentPlayers(), ...db.accounts.flatMap(a => a.game?.roster ?? [])].map(p => p.id))
        const retained = new Set(result.pool.map(p => p.id))
        for (const p of market.pool) if (!retained.has(p.id)) live.delete(p.id)
        pruneTalents(ledger, live)
        drawMarketTalents(ledger, day, result.pool.filter(p => !existing.has(p.id)))
      }
      market.pool = result.pool
      market.version += 1
      persistMarket()
      broadcastMarket()
    } else persistWorld({ world: false, teams: false, matchBook: false })
  }

  let visibleMarketIds: string | undefined
  function syncMarketVisibility(): void {
    const t = now()
    const keptIds = collectScoutKeptIds(t)
    const auctionIds = new Set(market.auctions.map((auction) => auction.playerId))
    const ids = market.pool.filter(p => auctionIds.has(p.id) || sharedAvailable(p, t, keptIds)).map(p => p.id).sort().join('\n')
    if (visibleMarketIds !== undefined && visibleMarketIds !== ids) {
      market.version++
      persistMarket()
      broadcastMarket()
    }
    visibleMarketIds = ids
  }

  function settleDueAuctions(): void {
    refreshSharedFreeMarket()
    syncMarketVisibility()
    if (!market.auctions.some((auction) => auction.endsAt <= now())) return
    const results = settleAuctions(market, (id) => db.accounts.find((account) => account.id === id)?.game, now(), aiBidder)
    if (!results.length) return
    let aiWon = false
    const touchedAccountIds = new Set<string>()
    for (const { winnerId, sellerAccountId } of results) {
      if (winnerId && aiClubIdOf(winnerId)) {
        aiWon = true
      } else if (winnerId) {
        touchedAccountIds.add(winnerId)
      }
      if (winnerId && sellerAccountId) touchedAccountIds.add(sellerAccountId)
    }
    for (const accId of touchedAccountIds) {
      const acc = db.accounts.find((account) => account.id === accId)
      if (!acc) continue
      publishClub(acc)
      acc.revision++
      acc.lastUserRevision = acc.revision
      acc.updatedAt = now()
      persistAccount(acc)
      broadcast(acc)
    }
    if (aiWon) sharedTeamsPublicVersion++
    persistMarket()
    broadcastMarket()
  }

  /** 老化由各账号自己算，市场里的球员不归任何账号的世界管，否则会被算退役、生出下一代。 */
  function forgetMarketAges(account: Account): boolean {
    const ages = account.game?.world?.starAges
    if (!ages) return false
    if (!market.pool.some((player) => player.id in ages)) return false
    const next = Object.isFrozen(ages) ? { ...ages } : ages
    for (const player of market.pool) delete next[player.id]
    if (next !== ages) account.game.world!.starAges = next
    return true
  }

  /* 老账号各有一份自由球员：并进全服市场；已经被人签走的从池子里拿掉。 */
  {
    const before = market.pool.length
    market.pool = market.pool.filter((player) => !onSomeRoster(player.id))
    let changed = market.pool.length !== before
    if (changed) market.version += 1
    for (const account of db.accounts) {
      if (account.game?.freeStars?.length && absorbFreeAgents(market, account.game, (id) => onSomeRoster(id))) {
        changed = true
        persistAccount(account)
      }
      if (forgetMarketAges(account)) persistAccount(account)
    }
    if (changed) {
      persistMarket()
    }
  }

  function offMarketScoutPool(t: number): Player[] {
    const anchor = { world: sharedWorld.world, createdAt: sharedWorld.startedAt }
    const day = marketDayOf(anchor, t)
    const keptIds = collectScoutKeptIds(t)
    const auctionIds = new Set(market.auctions.map((item) => item.playerId))
    const pool: Player[] = []
    const seen = new Set<string>()
    for (const candidate of market.pool) {
      if (candidate.marketAvailableDay !== undefined && day < candidate.marketAvailableDay) continue
      if (seen.has(candidate.id) || onSomeRoster(candidate.id)) continue
      if (auctionIds.has(candidate.id) || sharedAvailable(candidate, t, keptIds)) continue
      seen.add(candidate.id)
      pool.push(candidate)
    }
    for (const candidate of sharedWorld.reserveStars ?? []) {
      if (seen.has(candidate.id) || onSomeRoster(candidate.id)) continue
      seen.add(candidate.id)
      pool.push(candidate)
    }
    return pool
  }

  function reservedAuctionFunds(account: Account): number {
    return committedFunds(market.auctions, account.id, undefined, account.game)
  }

  function bidFor(account: Account, playerId: unknown, amount: unknown): BidResult {
    if (typeof playerId !== 'string' || !playerId) return { ok: false, error: '无效的球员 ID' }
    if (account.game.activeMatch && !account.game.activeMatch.context.isLeague) return { ok: false, error: '比赛进行中不能出价' }
    settleDueAuctions()
    const player = market.pool.find((item) => item.id === playerId)
    const alreadyBidding = market.auctions.some((item) => item.playerId === playerId)
    if (player && !alreadyBidding && !sharedAvailable(player, now())) {
      return { ok: false, error: `${player.name} 现在不在市场，过些天再来看看` }
    }
    const result = placeBid(market, account.game, account.id, playerId, Number(amount), now())
    if (result.ok) {
      account.revision++
      account.lastUserRevision = account.revision
      account.updatedAt = now()
      persistAccount(account)
      broadcast(account)
      persistMarket()
      broadcastMarket()
    }
    return result
  }

  function proxyBidFor(account: Account, playerId: unknown, maxBidRaw: unknown): BidResult {
    if (typeof playerId !== 'string' || !playerId) return { ok: false, error: '无效的球员 ID' }
    if (account.game.activeMatch && !account.game.activeMatch.context.isLeague) return { ok: false, error: '比赛进行中不能出价' }
    settleDueAuctions()
    const player = market.pool.find((item) => item.id === playerId)
    const alreadyBidding = market.auctions.some((item) => item.playerId === playerId)
    if (player && !alreadyBidding && !sharedAvailable(player, now())) {
      return { ok: false, error: `${player.name} 现在不在市场，过些天再来看看` }
    }
    const result = placeProxyBid(market, account.game, account.id, playerId, Number(maxBidRaw), now())
    if (result.ok) {
      persistMarket()
      broadcastMarket()
    }
    return result
  }

  function directSignFreeAgentOnline(account: Account, playerId: unknown): ServerReply {
    if (typeof playerId !== 'string' || !playerId) return { status: 400, payload: { ok: false, error: '无效的球员 ID' } }
    settleDueAuctions()
    const player = market.pool.find((item) => item.id === playerId)
    if (player && !sharedAvailable(player, now())) {
      return { status: 400, payload: { ok: false, error: `${player.name} 现在不在市场，过些天再来看看` } }
    }
    const outcome = directSignRegularFreeAgent(market, account.game, playerId, now())
    if (!outcome.ok) return { status: 400, payload: outcome }
    publishAccountDeal(account)
    publishClub(account)
    account.revision++
    account.lastUserRevision = account.revision
    account.updatedAt = now()
    persistAccount(account)
    broadcast(account)
    persistMarket()
    broadcastMarket()
    return { status: 200, payload: outcome }
  }

  const publicAccount = (account: Account) => ({ id: account.id, username: account.username })
  function worldClubSource(club: WorldClub) {
    const owner = db.accounts.find(item => item.id === sharedWorld.owners[club.id])
    const team = sharedWorld.teams?.[club.id]
    const controller = owner?.game.world?.clubs.find(item => item.id === 'player')?.squadKey === club.id ? owner : undefined
    return { owner, controller, team, name: controller?.game.clubName ?? club.name, players: controller?.game.roster ?? team?.players ?? [] }
  }

  function* publicLeaguePlayerRatings() {
    for (const club of sharedWorld.world.clubs) {
      const { name: clubName, players } = worldClubSource(club)
      for (const player of players) {
        yield { name: player.name, clubName, clubId: canonicalClubId(club), ca: publicPlayerCA(player) }
      }
    }
  }

  // 聊天里的球队链接要能直接打开名单：优先用 canonical 的 squadKey，避免误开成观察者自己的球队。
  const canonicalClubId = (club: WorldClub): string => club.id === 'player' ? club.squadKey ?? 'player' : club.id

  function* assistantPublicClubs(): Iterable<AssistantPublicClub> {
    for (const club of sharedWorld.world.clubs) {
      const { name, players } = worldClubSource(club)
      yield { id: canonicalClubId(club), name, color: club.color, tier: club.tier, players, ...publicClubCosmetics(club) }
    }
    // 只加入已公布的传奇杯冠军；未开放或未夺冠的特邀队不会被回答提前暴露。
    const emitted = new Set<string>()
    for (const champion of seasonCupChampions({ world: sharedWorld.world }, 'legend')) {
      if (champion.seasonIndex > sharedWorld.world.seasonIndex || emitted.has(champion.championId)) continue
      const team = legendCupMetaById(champion.championId)
      if (!team) continue
      emitted.add(team.id)
      yield { id: team.id, name: team.name, color: team.color, tier: 'legend', players: [] }
    }
  }

  function publicWorldClub(club: WorldClub, includeRoster: boolean) {
    const { owner, controller, team, name, players } = worldClubSource(club)
    const hallOfFame = includeRoster && controller ? publicHallOfFameOf(controller.game) : undefined
    const aiState = sharedWorld.aiClubs?.[club.id]
    const tycoon = !owner && isTycoonActive(aiState, sharedWorld.world.seasonIndex) ? aiState?.tycoon : undefined
    return {
      id: club.id, name, color: club.color,
      ...publicClubCosmetics(club),
      tier: club.tier, conference: club.conference, managed: !!owner && !isVacantSeat(owner.id), aiTakeover: !!owner && !isVacantSeat(owner.id) && isAccountAITakeover(owner),
      ...(superAiDirector.isSuperAi(club.id) ? { superAi: true } : {}),
      ...(tycoon ? { tycoon: { ...tycoon } } : {}),
      ...(isClubPlayerLocked(club) ? { playerLocked: true } : {}),
      formationId: controller?.game.lineup.formationId ?? team?.formationId ?? club.formationId,
      players: includeRoster ? players.map(publicPlayer) : [],
      ...(includeRoster ? {} : { rosterDeferred: true }),
      // RANK and public facilities do not reveal cards or finances of managed clubs.
      rating: controller ? Math.round(lineupRating(controller.game.roster, controller.game.lineup)) : team ? Math.round(lineupRating(team.players, team.lineup)) : undefined,
      facilities: owner ? undefined : publicFacilities(sharedWorld.aiClubs?.[club.id]?.economy),
      aiAchievements: !owner && includeRoster ? unlockedAIAchievementTitles(sharedWorld.aiClubs?.[club.id]) : undefined,
      ...(hallOfFame ? { hallOfFame } : {}),
    }
  }

  /** Summary requests return standings and club metadata without every player's attributes. */
  function worldSnapshot(account?: Account, includeRosters = true) {
    advanceAllMatches()
    return {
      seasonIndex: sharedWorld.world.seasonIndex,
      ownClubId: account ? ownedClubId(account) ?? null : null,
      clubs: sharedWorld.world.clubs.map(club => publicWorldClub(club, includeRosters)),
      divisions: sharedWorld.world.divisions.map((division) => ({ id: division.divisionId, tier: division.tier, conference: division.conference, round: division.round, table: division.table, fixtures: division.fixtures.map(({ reportedBy: _reporter, ...fixture }) => fixture) })),
      ...(sharedWorld.world.dailyBestXI ? { dailyBestXI: structuredClone(sharedWorld.world.dailyBestXI) } : {}),
      ...(sharedWorld.world.seasonCups ? { seasonCups: structuredClone(sharedWorld.world.seasonCups) } : {}),
    }
  }

  /** 友谊赛对手：联机时由服务器给出权威名单（含其他教练的球队），状态类信息不外发。 */
  function friendlyTeamFor(account: Account, clubId: string): { team: AITeam } | { error: string; status: number } {
    const club = sharedWorld.world.clubs.find((item) => item.id === clubId)
    if (!club) return { error: '找不到这支球队', status: 404 }
    if (clubId === ownedClubId(account)) return { error: '不能和自己踢友谊赛', status: 400 }
    const team = sharedWorld.teams?.[clubId] ?? buildOwnerlessTeams(sharedWorld.world, sharedWorld.seed, sharedWorld.aiClubs)[clubId]
    if (!team) return { error: '这支球队还没有名单', status: 404 }
    const clone = structuredClone(team)
    for (const player of clone.players) {
      delete (player as Partial<Player>).condition
      delete (player as Partial<Player>).energy
    }
    return { team: clone }
  }

  const chatSnapshotPayload = (): ChatSseMessage => ({
    type: 'chat',
    mode: 'snapshot',
    messages: chatMessages,
    serverTime: now(),
  })

  function broadcastChatSnapshot(): void {
    if (clients.size === 0) return
    const payload = `data: ${JSON.stringify(chatSnapshotPayload())}\n\n`
    for (const group of clients.values()) for (const client of group) sendClientRaw(client, payload)
  }

  function broadcastChatAppend(message: ChatMessage): void {
    if (clients.size === 0) return
    const event: ChatSseMessage = { type: 'chat', mode: 'append', message, serverTime: now() }
    const payload = `data: ${JSON.stringify(event)}\n\n`
    for (const group of clients.values()) for (const client of group) sendClientRaw(client, payload)
  }

  function appendPublicChat(message: ChatMessage): void {
    accountStore.appendChat(message)
    chatMessages.push(message)
    if (chatMessages.length > CHAT_HISTORY_LIMIT) {
      chatMessages.splice(0, chatMessages.length - CHAT_HISTORY_LIMIT)
    }
    broadcastChatAppend(message)
  }

  function postSeasonComment(clubId: string, text: string): void {
    const club = sharedWorld.world.clubs.find(c => c.id === clubId)
    if (!club) return
    const at = now()
    appendPublicChat({
      id: chatId(at), at, accountId: superAiChatAccountId(clubId), username: SUPER_AI_NAME,
      clubId, clubName: club.name, clubColor: sanitizeChatColor(club.color), text,
    })
  }

  function answerChatQuestion(account: Account, text: string, assistantTokens: readonly ChatMentionMatch[], share?: ChatAttachment): { error?: string; done?: Promise<void> } {
    let question = ''
    let cursor = 0
    for (const token of assistantTokens) {
      question += text.slice(cursor, token.start)
      cursor = token.end
    }
    const analyze = share?.kind === 'match' || share?.kind === 'goal' || share?.kind === 'lineup' || share?.kind === 'tactics'
    question = (question + text.slice(cursor)).trim()
    if (share?.kind === 'card' && (/^[\s，,：:。.!！?？]*$/u.test(question) || question === DEFAULT_CARD_SHARE_TEXT)) {
      question = '分析这张球员卡'
    }
    question ||= analyze ? '分析' : '帮助'
    // 只能读取本账号自己的已结束战报；明确分享优先，主动询问最近比赛才自动选取。
    const matchTopic = /比赛|战报|赛事|联赛|友谊|杯赛|进球|丢球|失球|输|赢|反击|打身后|防线|射门|射正|控球|xg|上场|这场|本场/iu.test(question)
    // 战术/球员卡只点评分享快照。要结合真实比赛时，另发战报或直接问最近一场。
    const requestsRecent = share?.kind !== 'tactics' && share?.kind !== 'card' && matchTopic && /(?:上(?:一|个)?(?:场|轮)|最近(?:的|一|几)?(?:场|轮|比赛|战报)|刚(?:刚|才|结束)|这(?:场|轮)|本场|(?:分析|复盘|点评|看看)(?:一下|下)?(?:我的|这场|刚才的)?(?:比赛|战报)|(?:我)?(?:为什么|为啥)(?:我)?(?:会)?(?:输|丢球|失球)|(?:总是|总被|老被|经常|一直|老是).{0,12}(?:反击|打身后|失球|丢球|输))/u.test(question)
    const sharedMatch = share?.kind === 'match' || share?.kind === 'goal' ? share : undefined
    const records = sharedMatch || requestsRecent ? [...(account.game?.matchHistory ?? []), ...(account.game?.challengeHistory ?? [])] : []
    const selected = sharedMatch
      ? records.filter(record => record.id === sharedMatch.recordId).slice(0, 1)
      : requestsRecent
        ? records.filter(record => {
          if (record.homeId !== 'player' && record.awayId !== 'player') return false
          const job = matchQueue.entries.get(record.id)
          return !job || (job.status === 'published' && now() >= job.kickoffAt + LEAGUE_REALTIME_MS)
        }).sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))
          .slice(0, /最近几场|最近几轮|近几场|近几轮|总是|总被|老被|经常|一直|老是/u.test(question) ? 3 : 1)
        : []
    const loadEvidence = selected.length ? () => selected.flatMap(summary => {
      const record = publishedAccountMatchRecord(account, summary)
      if (!record) return []
      const entry = matchQueue.entries.get(record.id)
      const trace = entry ? matchQueue.traceFile(record.id) ?? undefined : undefined
      // 该用户名已显示在这条公开战报卡上；自动复盘和其他问答不附带它。
      const publicSharerUsername = share?.kind === 'match' ? account.username : undefined
      return [buildAssistantMatchEvidence(record, trace, share?.kind === 'goal' ? share.goalIndex : undefined, entry ? 'published_job' : 'account_archive', publicSharerUsername)]
    }) : undefined
    const result = chatAssistant.ask(account.id, question, share, loadEvidence)
    if (!result.ok) return { error: result.error }
    const done = result.answer.then(answer => {
      if (closed) return
      const t = now()
      const clubName = accountClubName(account) || '教练'
      // 只根据已审核回答匹配服务器公开名单，不接受模型或玩家提供的卡片数据。
      let entityCards: ReturnType<typeof assistantEntityCards> = []
      try { entityCards = assistantEntityCards(answer, assistantPublicClubs(), publicPlayerCA) }
      catch { console.warn('小助手公开名片生成失败，继续发布文字回复。') }
      appendPublicChat({
        id: chatId(t), at: t, accountId: CHAT_ASSISTANT_ID, username: CHAT_ASSISTANT_NAME,
        clubId: '', clubName: CHAT_ASSISTANT_NAME, clubColor: '#2684c7',
        text: `@${clubName} ${answer}`,
        ...(entityCards.length ? { entityCards } : {}),
        mentions: [{ accountId: account.id, clubName }],
      })
    }).catch(() => { console.warn('无法发布小助手回复。') })
    return { done }
  }

  function chatMentionClubs(): { accountId: string; clubName: string }[] {
    const clubs = db.accounts.flatMap(account => {
      if (isVacantSeat(account.id)) return []
      const clubName = accountClubName(account)
      return isChatClubMentionName(clubName) && !isChatAssistantName(clubName) ? [{ accountId: account.id, clubName }] : []
    })
    for (const id of superAiDirector.clubIds()) {
      const clubName = sharedWorld.teams?.[id]?.name ?? sharedWorld.world.clubs.find(c => c.id === id)?.name
      if (clubName && isChatClubMentionName(clubName)) clubs.push({ accountId: superAiChatAccountId(id), clubName })
    }
    return clubs
  }

  function resolveChatMentions(text: string): { mentions: ChatMention[]; assistantTokens: ChatMentionMatch[] } {
    if (!/[@＠]/u.test(text)) return { mentions: [], assistantTokens: [] }
    const clubs = new Map(chatMentionClubs().map(club => [club.clubName, club]))
    const tokens = matchChatMentionNames(text, [CHAT_ASSISTANT_NAME, ...clubs.keys()])
    const assistantTokens = tokens.filter(token => isChatAssistantName(token.name))
    const found = new Map<string, ChatMention>()
    // 小助手不被前面的普通提及挤掉；未知队名仅作为普通文字。
    if (assistantTokens.length) found.set(CHAT_ASSISTANT_ID, { accountId: CHAT_ASSISTANT_ID, clubName: CHAT_ASSISTANT_NAME })
    for (const token of tokens) {
      if (found.size >= CHAT_MENTION_LIMIT) break
      const target = clubs.get(token.name)
      if (target) found.set(target.accountId, target)
    }
    return { mentions: [...found.values()], assistantTokens }
  }

  type RestartNotice = { restartAt: number; reason: string; issuedAt: number }
  let activeRestartNotice: RestartNotice | null = null

  function currentRestartNotice(): RestartNotice | null {
    if (!activeRestartNotice) return null
    if (now() > activeRestartNotice.restartAt + 60_000) {
      activeRestartNotice = null
      return null
    }
    return activeRestartNotice
  }

  const restartNoticePayload = () => ({
    type: 'restart-notice' as const,
    notice: currentRestartNotice(),
    serverTime: now(),
    ...buildTokenField(),
  })

  function broadcastRestartNotice(): number {
    let notified = 0
    if (clients.size === 0) return 0
    const payload = `data: ${JSON.stringify(restartNoticePayload())}\n\n`
    for (const group of clients.values()) {
      for (const client of group) {
        if (!client.closed && !client.sink.isClosed()) {
          sendClientRaw(client, payload)
          notified++
        }
      }
    }
    return notified
  }

  function broadcastPollSummary(): void {
    if (clients.size === 0) return
    const t = now()
    const summary = pollPublicSummary(t)
    const tokenField = buildTokenField()
    if (!summary) {
      const hiddenPayload = `data: ${JSON.stringify({ type: 'poll', poll: null, serverTime: t, ...tokenField })}\n\n`
      for (const group of clients.values()) {
        for (const client of group) {
          if (!client.closed && !client.sink.isClosed()) sendClientRaw(client, hiddenPayload)
        }
      }
      return
    }
    const revealedPayload = `data: ${JSON.stringify({ type: 'poll', poll: maskPollSummary(summary, true), serverTime: t, ...tokenField })}\n\n`
    const maskedPayload = summary.isOpen
      ? `data: ${JSON.stringify({ type: 'poll', poll: maskPollSummary(summary, false), serverTime: t, ...tokenField })}\n\n`
      : revealedPayload
    for (const [accountId, group] of clients.entries()) {
      const payload = !summary.isOpen || pollVotes.has(accountId) ? revealedPayload : maskedPayload
      for (const client of group) {
        if (!client.closed && !client.sink.isClosed()) sendClientRaw(client, payload)
      }
    }
  }

  function isDirectLoopbackRequest(req: http.IncomingMessage): boolean {
    const remote = req.socket.remoteAddress ?? ''
    if (remote !== '127.0.0.1' && remote !== '::1' && remote !== '::ffff:127.0.0.1') return false
    if (req.headers['x-forwarded-for'] || req.headers['x-real-ip'] || req.headers.forwarded) return false
    return true
  }

  function resolveMatchTeamColor(account: Account, teamId: string, myClubColor: string): string {
    if (teamId === 'player') return myClubColor
    const wClub = sharedWorld.world.clubs.find((item) => item.id === teamId)
    if (wClub?.color) return sanitizeChatColor(wClub.color)
    const ai = account.game?.aiTeams?.find((item) => item.id === teamId)
    return sanitizeChatColor(ai?.color)
  }

  function resolveMatchTeamCosmetics(account: Account, teamId: string) {
    const canonical = teamId === 'player' ? ownedClubId(account) : teamId
    return publicClubCosmetics(sharedWorld.world.clubs.find(club => club.id === canonical))
  }

  /** 发送全服聊天消息（支持附带权威校验的角色卡名片或战报卡片）：校验字数与冷却，仅保留最新 50 条并实时推送。 */
  function postChat(
    account: Account,
    rawText: unknown,
    rawShare?: unknown,
  ): { ok: true; message: ChatMessage; assistantNotice?: string; assistantDone?: Promise<void> } | { ok: false; error: string; status: number } {
    const parsedShare = parseChatShareRequest(rawShare)
    if (parsedShare === 'invalid') {
      return { ok: false, error: '分享附件格式无效', status: 400 }
    }
    const clubId = ownedClubId(account) ?? ''
    const worldClub = clubId ? sharedWorld.world.clubs.find((item) => item.id === clubId) : undefined
    const playerClub = account.game?.world?.clubs.find((item) => item.id === 'player')
    const clubName = account.game?.clubName || worldClub?.name || account.username
    const clubColor = sanitizeChatColor(worldClub?.color ?? playerClub?.color)

    let share: ChatAttachment | undefined
    let fallbackText: string | undefined
    if (parsedShare?.kind === 'card') {
      const built = account.game ? buildChatSharedCard(account.game, parsedShare.cardId) : null
      if (!built) return { ok: false, error: '找不到这张角色卡，请先确认存档已同步', status: 400 }
      share = built
      fallbackText = DEFAULT_CARD_SHARE_TEXT
    } else if (parsedShare?.kind === 'match') {
      const summary = account.game
        ? [...(account.game.matchHistory ?? []), ...(account.game.challengeHistory ?? [])].find((r) => r.id === parsedShare.recordId)
        : undefined
      if (!summary) return { ok: false, error: '找不到这场战报记录，请先确认存档已同步', status: 400 }
      const hydrated = publishedAccountMatchRecord(account, summary)
      if (!hydrated) return { ok: false, error: '比赛尚未结束或战报无权访问', status: 400 }
      share = buildChatSharedMatch(hydrated, {
        homeColor: resolveMatchTeamColor(account, hydrated.homeId, clubColor),
        awayColor: resolveMatchTeamColor(account, hydrated.awayId, clubColor),
        homeCosmetics: resolveMatchTeamCosmetics(account, hydrated.homeId),
        awayCosmetics: resolveMatchTeamCosmetics(account, hydrated.awayId),
      })
      fallbackText = DEFAULT_MATCH_SHARE_TEXT
    } else if (parsedShare?.kind === 'goal') {
      const summary = account.game
        ? [...(account.game.matchHistory ?? []), ...(account.game.challengeHistory ?? [])].find((r) => r.id === parsedShare.recordId)
        : undefined
      if (!summary) return { ok: false, error: '找不到这场战报记录，请先确认存档已同步', status: 400 }
      const hydrated = publishedAccountMatchRecord(account, summary)
      if (!hydrated) return { ok: false, error: '比赛尚未结束或战报无权访问', status: 400 }
      const built = buildChatSharedGoal(hydrated, parsedShare.goalIndex, {
        homeColor: resolveMatchTeamColor(account, hydrated.homeId, clubColor),
        awayColor: resolveMatchTeamColor(account, hydrated.awayId, clubColor),
        homeCosmetics: resolveMatchTeamCosmetics(account, hydrated.homeId),
        awayCosmetics: resolveMatchTeamCosmetics(account, hydrated.awayId),
      })
      if (!built) return { ok: false, error: '找不到这粒进球记录，可能该场没有进球明细或索引超出范围', status: 400 }
      share = built
      fallbackText = DEFAULT_GOAL_SHARE_TEXT
    } else if (parsedShare?.kind === 'performance') {
      if (!account.game?.roster.some(player => player.id === parsedShare.playerId)) {
        return { ok: false, error: '只能分享本队球员数据，请先确认存档已同步', status: 400 }
      }
      // 对仍有权威任务的比赛核验已公布与教练归属；旧存档没有任务时只使用已保存摘要。
      const records = (items: GameState['matchHistory']) => items.flatMap(record => {
        if (!(record.isLeague || (record.mode === 'cup' && record.cupId?.startsWith('season-')))) return []
        if (parsedShare.period === 'season' && (record.seasonIndex ?? 1) !== account.game.season.index) return []
        if (parsedShare.competition === 'league' && !record.isLeague) return []
        if (parsedShare.competition === 'cup' && record.isLeague) return []
        if (!matchQueue.entries.has(record.id)) return [record]
        const verified = publishedAccountMatchRecord(account, record)
        return verified ? [slimMatchRecord(verified, ownedClubId(account))] : []
      })
      const source = { ...account.game, matchHistory: records(account.game.matchHistory ?? []), challengeHistory: records(account.game.challengeHistory ?? []) }
      const built = buildChatSharedPerformance(source, parsedShare.playerId, parsedShare.period, parsedShare.competition)
      if (!built) return { ok: false, error: '找不到这位球员，请先确认存档已同步', status: 400 }
      const worldCareer = accountStore.loadPlayerCareer(parsedShare.playerId, sharedWorld.world.seasonIndex)[parsedShare.period][parsedShare.competition]
      share = worldCareer.appearances >= built.totals.appearances
        ? { ...built, totals: worldCareer }
        : built
      fallbackText = DEFAULT_PERFORMANCE_SHARE_TEXT
    } else if (parsedShare?.kind === 'facilities') {
      if (!account.game) return { ok: false, error: '存档尚未同步，无法分享俱乐部设施', status: 400 }
      share = buildChatSharedFacilities(account.game)
      fallbackText = DEFAULT_FACILITIES_SHARE_TEXT
    } else if (parsedShare?.kind === 'book') {
      const built = account.game ? buildChatSharedBook(account.game, parsedShare.bookId, parsedShare.tier) : null
      if (!built) return { ok: false, error: '书库里找不到这本技能书，请先确认存档已同步', status: 400 }
      share = built
      fallbackText = DEFAULT_BOOK_SHARE_TEXT
    } else if (parsedShare?.kind === 'books') {
      const built = account.game ? buildChatSharedBooks(account.game) : null
      if (!built) return { ok: false, error: '你的技能书库还是空的，先收集几本技能书再晒吧', status: 400 }
      share = built
      fallbackText = DEFAULT_BOOKS_SHARE_TEXT
    } else if (parsedShare?.kind === 'tactics') {
      const built = account.game ? buildChatSharedTactics(account.game, parsedShare.presetId) : null
      if (!built) {
        return {
          ok: false,
          error: parsedShare.presetId ? '找不到这套战术预设，请先保存后再分享' : '当前战术尚未就绪，请先同步存档',
          status: 400,
        }
      }
      share = built
      fallbackText = DEFAULT_TACTICS_SHARE_TEXT
    } else if (parsedShare?.kind === 'lineup') {
      const built = account.game ? buildChatSharedLineup(account.game) : null
      if (!built) return { ok: false, error: '当前首发阵容未排满，请先排好首发再分享', status: 400 }
      share = built
      fallbackText = DEFAULT_LINEUP_SHARE_TEXT
    } else if (parsedShare?.kind === 'peak') {
      const built = account.game ? buildChatSharedPeak(account.game) : null
      if (!built) return { ok: false, error: '存档尚未同步，无法分享巅峰进度', status: 400 }
      share = built
      fallbackText = DEFAULT_PEAK_SHARE_TEXT
    } else if (parsedShare?.kind === 'honors') {
      if (!account.game) return { ok: false, error: '存档尚未同步，无法分享俱乐部荣誉', status: 400 }
      share = buildChatSharedHonors(account.game)
      fallbackText = DEFAULT_HONORS_SHARE_TEXT
    } else if (parsedShare?.kind === 'achievement') {
      const built = account.game ? buildChatSharedAchievement(account.game, parsedShare.achievementId) : null
      if (!built) return { ok: false, error: '找不到已解锁的成就，解锁后才能分享', status: 400 }
      share = built
      fallbackText = DEFAULT_ACHIEVEMENT_SHARE_TEXT
    } else if (parsedShare?.kind === 'youth') {
      const built = account.game ? buildChatSharedYouth(account.game, parsedShare.playerId, now()) : null
      if (!built) return { ok: false, error: '青训营里找不到这位小妖，可能已正式提拔或解约', status: 400 }
      share = built
      fallbackText = DEFAULT_YOUTH_SHARE_TEXT
    } else if (parsedShare?.kind === 'best-xi') {
      const built = buildChatSharedBestXI(sharedWorld.world, parsedShare.tier, { ownClubId: clubId, ownClubName: clubName })
      if (!built) return { ok: false, error: '该级别暂未公布每日最佳阵容，每天北京时间 22:30 公布', status: 400 }
      share = built
      fallbackText = DEFAULT_BEST_XI_SHARE_TEXT
    }

    const valid = validateChatText(rawText, fallbackText)
    if (!valid.ok) return { ok: false, error: valid.error, status: 400 }
    const t = now()
    const prev = chatLastSentAt.get(account.id)
    if (prev !== undefined && t - prev < CHAT_COOLDOWN_MS) {
      return { ok: false, error: '发言太快了，请稍等片刻', status: 429 }
    }
    chatLastSentAt.set(account.id, t)
    const { mentions, assistantTokens } = resolveChatMentions(valid.text)
    const message: ChatMessage = {
      id: chatId(t),
      accountId: account.id,
      username: account.username,
      clubId,
      clubName,
      clubColor,
      ...publicClubCosmetics(worldClub),
      text: valid.text,
      at: t,
      ...(share ? { share } : {}),
      ...(mentions.length ? { mentions } : {}),
    }
    if (!account.protected) {
      account.protected = true
      persistAccount(account)
    }
    appendPublicChat(message)
    const activeSuperIds = new Set(superAiDirector.clubIds())
    const coach = mentions
      .map((m) => (m.accountId.startsWith(SUPER_AI_CHAT_PREFIX) ? m.accountId.slice(SUPER_AI_CHAT_PREFIX.length) : ''))
      .find((id) => Boolean(id) && activeSuperIds.has(id))
    const assistant = assistantTokens.length
      ? answerChatQuestion(account, message.text, assistantTokens, share)
      : coach ? superAiDirector.reply(coach, message, chatMessages) : undefined
    return { ok: true, message, assistantNotice: assistant?.error, assistantDone: assistant?.done }
  }

  /** 联机改俱乐部名字：最多 8 个字，不能和全服任何其他球队（AI 球队或别的教练的球队）重名。 */
  function renameClub(account: Account, rawName: unknown): { ok: true; name: string } | { ok: false; error: string; status: number } {
    const clubId = ownedClubId(account)
    if (!clubId || !account.game.world) return { ok: false, error: '只有联机执教球队时才能改名', status: 400 }
    if (account.game.activeMatch) return { ok: false, error: '比赛进行中不能改名', status: 400 }
    const name = normalizeClubName(rawName)
    if (name === account.game.clubName) return { ok: true, name }
    const taken = [
      CHAT_ASSISTANT_NAME,
      ...sharedWorld.world.clubs.filter((club) => club.id !== clubId).flatMap((club) => [club.name, initialClubName(club) ?? club.name]),
      ...Object.entries(sharedWorld.teams ?? {}).filter(([id]) => id !== clubId).map(([, team]) => team.name),
      ...db.accounts.filter((item) => item.id !== account.id && item.game).map((item) => item.game.clubName),
    ]
    const error = clubNameError(name, taken)
    if (error) return { ok: false, error, status: 400 }
    const club = sharedWorld.world.clubs.find(item => item.id === clubId)!
    club.initialName ??= initialClubName(club) ?? club.name
    account.game.clubName = name
    let chatRenamed = false
    for (const item of chatMessages) {
      if (item.accountId === account.id && item.clubName !== name) {
        item.clubName = name
        chatRenamed = true
      }
    }
    if (chatRenamed) {
      persistChat()
      broadcastChatSnapshot()
    }
    publishClub(account)
    pullSharedWorld(account)
    persistWorld()
    account.revision++
    account.lastUserRevision = account.revision
    account.updatedAt = now()
    persistAccount(account)
    broadcast(account)
    return { ok: true, name }
  }

  /** 新签进来的人里有没有来自其他教练执教的球队（AI 购买入口不能转走别的玩家的球员）。 */
  function signsFromOtherCoach(account: Account, previousRoster: ReadonlySet<string>, next: GameState): boolean {
    const own = ownedClubId(account)
    return Object.keys(sharedWorld.owners).some((id) => id !== own && sharedWorld.owners[id] &&
      sharedWorld.teams?.[id]?.players.some((player) => next.roster.some((item) => item.id === player.id) && !previousRoster.has(player.id)))
  }

  /** 只允许通过实际签下的球员改变共享 AI 名册；不接受客户端提交的整队副本。 */
  function commitAiSignings(previousRoster: ReadonlySet<string>, teams: readonly AITeam[], next: GameState): void {
    if (!next.world) return
    let changed = false
    for (const team of teams) {
      const canonical = sharedWorld.teams?.[team.id]
      if (!canonical) continue
      const signed = canonical.players.filter((player) => next.roster.some((item) => item.id === player.id) && !previousRoster.has(player.id))
      if (!signed.length) continue
      canonical.players = canonical.players.filter((player) => !signed.some((item) => item.id === player.id))
      canonical.starPlayerIds = canonical.starPlayerIds.filter((id) => !signed.some((item) => item.id === id))
      const updated = next.aiTeams.find((item) => item.id === team.id)
      canonical.lineup = repairLineup(canonical.players, updated?.lineup ?? canonical.lineup).lineup
      const worldClub = sharedWorld.world.clubs.find((item) => item.id === team.id)
      if (worldClub) worldClub.starPlayerIds = worldClub.starPlayerIds.filter((id) => !signed.some((item) => item.id === id))
      changed = true
    }
    if (changed) persistWorld()
  }

  function transferSnapshot(account: Account): GameState {
    // 报价和预览只读；不复制整份全世界名单，成交时再单独克隆卖家。
    const validClubs = new Set(sharedWorld.world.clubs.map((club) => club.id))
    const aiTeams = Object.entries(sharedWorld.teams ?? {}).filter(([id]) => !sharedWorld.owners[id] && validClubs.has(id)).map(([, team]) => team)
    return {
      ...account.game,
      aiTeams,
      appearances: sharedWorld.matchBook!.appearances,
      ...(sharedWorld.aiClubs ? { aiClubs: sharedWorld.aiClubs } : {}),
    }
  }

  function transferOffers(account: Account) {
    const game = transferSnapshot(account)
    return aiTransferOffers(game).map(({ team, player, asking, terms, blocked, swapOnly }) => {
      const base = untrainedPlayer(player)
      return {
        teamId: team.id,
        teamName: team.name,
        player: {
          ...publicPlayer(base),
          ...(player.contract ? { contract: { expiresSeason: player.contract.expiresSeason } } : {}),
        },
        asking,
        terms,
        blocked,
        ...(swapOnly ? { swapOnly: true } : {}),
        demands: negotiationDemands(game, player),
        wage: wageForPlayer(base),
      }
    })
  }

  /** Agent 球探只读取共享名册/自由市场解析目标；费用和报告仍写入账号自己的存档。 */
  function scoutingSnapshot(account: Account): GameState {
    const validClubs = new Set(sharedWorld.world.clubs.map((club) => club.id))
    const day = marketDayOf({ world: sharedWorld.world, createdAt: sharedWorld.startedAt }, now())
    return {
      ...account.game,
      aiTeams: Object.entries(sharedWorld.teams ?? {}).filter(([id]) => validClubs.has(id)).map(([, team]) => team),
      freeStars: market.pool.filter((player) => player.marketAvailableDay === undefined || day >= player.marketAvailableDay),
    }
  }

  type ServerReply = { status: number; payload: Record<string, unknown> }

  /**
   * 玩家向本联赛 AI 球队买人（手动界面和 Agent 共用）：俱乐部按放人规则、球员按个人诉求，都点头才成交；
   * 钱进对方的共享账本，共享名册同步拿掉这名球员。不占对方的买进名额。
   */
  function buyFromAIClub(account: Account, body: Record<string, unknown>): ServerReply {
    const teamId = String(body.teamId ?? '')
    if (sharedWorld.owners[teamId]) return { status: 400, payload: { ok: false, error: '不能从其他玩家执教的球队直接买人' } }
    const goal = String(body.goal ?? 'promotion') as SeasonGoal
    const role = String(body.role ?? 'first-team') as SquadRole
    if (!Object.hasOwn(SEASON_GOAL_LABELS, goal) || !Object.hasOwn(SQUAD_ROLE_LABELS, role)) return { status: 400, payload: { ok: false, error: '无效的赛季目标或队内定位' } }
    const offer = Number(body.offer)
    const playerId = String(body.playerId ?? '')
    const canonical = sharedWorld.teams?.[teamId]
    // 本地列表可能落后于共享世界：不能凭旧名单再次购买已经转走的球员。
    if (!sharedWorld.world.clubs.some(club => club.id === teamId) || !canonical?.players.some((player) => player.id === playerId) || db.accounts.some(other => other.game.roster.some(player => player.id === playerId))) {
      return { status: 400, payload: { ok: false, error: '球员不在该球队' } }
    }
    const boughtName = canonical.players.find((player) => player.id === playerId)?.name ?? playerId
    const previousTeams = account.game.aiTeams
    const staged = structuredClone(account.game)
    staged.aiTeams = [structuredClone(canonical)]
    staged.appearances = sharedWorld.matchBook!.appearances
    // 把卖家 AI 的 FFP / 清洗状态只读镜像传给评估器；最终资金变更仍以共享账本为准。
    const aiClubs = staged.aiClubs
    staged.aiClubs = sharedWorld.aiClubs?.[teamId] ? { [teamId]: structuredClone(sharedWorld.aiClubs[teamId]) } : undefined
    const result = signClubPlayer(staged, teamId, playerId, offer, { goal, role })
    const mirroredSeller = staged.aiClubs?.[teamId]
    staged.aiClubs = aiClubs
    if (result.ok) {
      const updated = staged.aiTeams.find(team => team.id === teamId)!
      staged.aiTeams = previousTeams.map(team => team.id === teamId ? structuredClone(updated) : team)
      staged.appearances = account.game.appearances
      account.game = staged
      accountSync.delete(account)
      sharedWorld.teams![teamId] = structuredClone(updated)
      sharedTeamsPublicVersion++
      const worldClub = sharedWorld.world.clubs.find(club => club.id === teamId)
      if (worldClub) worldClub.starPlayerIds = [...updated.starPlayerIds]
      const seller = sharedWorld.aiClubs?.[teamId]
      if (seller) {
        seller.economy.balance += offer
        seller.signings = seller.signings.filter((item) => item.id !== playerId)
        if (seller.fireSalePlayerIds) seller.fireSalePlayerIds = seller.fireSalePlayerIds.filter((id) => id !== playerId)
        if (mirroredSeller?.replacementNeeds) seller.replacementNeeds = mirroredSeller.replacementNeeds
        if (mirroredSeller?.saleReplacementCredits) seller.saleReplacementCredits = mirroredSeller.saleReplacementCredits
        if (mirroredSeller?.starterSales) seller.starterSales = mirroredSeller.starterSales
      }
      superAiDirector.recordTransferEvent({
        clubId: teamId,
        counterpartAccountId: account.id,
        counterpartClubId: ownedClubId(account) ?? '',
        counterpartName: accountClubName(account) || account.username,
        summary: `${accountClubName(account) || account.username}以 ${Math.round(offer).toLocaleString()} 从我队签走了${boughtName}`,
        data: { type: 'sold_to_human', playerId, playerName: boughtName, amount: offer },
        importance: 3,
      })
      publishAccountDeal(account)
      persistWorld()
      publishClub(account)
      pullSharedTeams(account)
      pullSharedWorld(account)
      if (account.game.shared) account.game.reserveStars = frozenSharedReserveStars()
      account.revision++
      account.lastUserRevision = account.revision
      account.updatedAt = now()
      persistAccount(account)
      broadcast(account)
    }
    return { status: result.ok ? 200 : 400, payload: { ...result } }
  }

  /** AI 通过报价成交、竞拍或挖人签下新援后，立即撤回其余账号上同俱乐部已失效或同位置竞争中的待处理报价。 */
  function reconcileAIOffersAfterBuy(
    buyerId: string,
    boughtPlayer?: Player,
    acceptedOffer?: Pick<TransferOffer, 'id' | 'targetPosition'>,
    exceptAccount?: Account,
  ): void {
    const at = now()
    const season = serverSeason()
    const round = worldRound()
    const buyer = sharedMarketClubs([buyerId], at, true, false)[0]
    for (const other of db.accounts) {
      if (other === exceptAccount) continue
      if (!(other.game.transferOffers ?? []).some((o) => o.status === 'pending' && o.clubId === buyerId)) continue
      if (!withdrawCompetingAIOffers(other.game, buyer, buyerId, season, at, { round, boughtPlayer, acceptedOffer })) continue
      other.revision++
      durableRevision.set(other, other.revision)
      other.updatedAt = at
      persistAccount(other)
      broadcast(other)
    }
  }

  /** 玩家回复 AI 的报价：接受就把人转到对方的共享名册（扣 8% 团结税）；拒绝高价打开办公室对话，可顺手设为非卖品。 */
  function answerOffer(account: Account, body: Record<string, unknown>, source?: string): ServerReply {
    const offerId = String(body.offerId ?? '')
    const accept = body.accept === true
    const markNotForSale = body.markNotForSale === true
    const offer = account.game.transferOffers?.find((item) => item.id === offerId)
    const at = now()
    if (!accept) {
      // 拒绝报价不会改动世界/AI名册/阵容，且 respondToOffer 在 accept=false 时不会中途失败，无需整库 structuredClone 与 publishClub。
      const result = respondToOffer(account.game, offerId, false, at, undefined, serverSeason(), markNotForSale, settledWorldRound(), account.id)
      if (result.ok && offer) {
        superAiDirector.recordTransferEvent({
          clubId: offer.clubId,
          counterpartAccountId: account.id,
          counterpartClubId: ownedClubId(account) ?? '',
          counterpartName: accountClubName(account) || account.username,
          summary: `${accountClubName(account) || account.username}拒绝了我队对${offer.playerName}的 ${offer.amount.toLocaleString()} 报价${markNotForSale ? '，并将其设为非卖品' : ''}`,
          data: { type: 'offer_rejected', offerId: offer.id, playerId: offer.playerId, playerName: offer.playerName, amount: offer.amount, markNotForSale },
          importance: 3,
          at,
        })
      }
      if (result.ok || result.withdrawn || result.stateChanged) {
        account.revision++
        account.lastUserRevision = account.revision
        account.updatedAt = now()
        persistAccount(account)
        broadcast(account, source)
      }
      return { status: result.ok ? 200 : 400, payload: { ...result } }
    }
    const soldPlayer = offer ? account.game.roster.find((item) => item.id === offer.playerId) : undefined
    const buyer = offer && offer.status === 'pending' ? sharedMarketClubs([offer.clubId], at, true, false)[0] : undefined
    const { world: sharedWorldRef, aiTeams: sharedAiTeamsRef, aiClubs: sharedAiClubsRef, reserveStars: sharedReserveRef, ...cloneableGame } = account.game
    const staged = structuredClone(cloneableGame) as GameState
    staged.world = sharedWorldRef
    staged.aiTeams = sharedAiTeamsRef
    staged.aiClubs = sharedAiClubsRef
    staged.reserveStars = sharedReserveRef
    const stagedBuyer = buyer
      ? { ...buyer, team: structuredClone(buyer.team), state: structuredClone(buyer.state) }
      : undefined
    const result = respondToOffer(staged, offerId, true, at, stagedBuyer, serverSeason(), markNotForSale, settledWorldRound(), account.id)
    if (result.ok) {
      if (offer) {
        superAiDirector.recordTransferEvent({
          clubId: offer.clubId,
          counterpartAccountId: account.id,
          counterpartClubId: ownedClubId(account) ?? '',
          counterpartName: accountClubName(account) || account.username,
          summary: `${accountClubName(account) || account.username}接受了我队对${offer.playerName}的 ${offer.amount.toLocaleString()} 报价，交易达成`,
          data: { type: 'offer_accepted', offerId: offer.id, playerId: offer.playerId, playerName: offer.playerName, amount: offer.amount },
          importance: 3,
          at,
        })
      }
      if (offer && stagedBuyer) {
        sharedWorld.teams![stagedBuyer.id] = stagedBuyer.team
        sharedWorld.aiClubs![stagedBuyer.id] = stagedBuyer.state
        if (offer.swapPlayer) {
          const buyerWorldClub = sharedWorld.world.clubs.find((club) => club.id === stagedBuyer.id)
          if (buyerWorldClub) buyerWorldClub.starPlayerIds = buyerWorldClub.starPlayerIds.filter((id) => id !== offer.swapPlayer!.playerId)
        }
        const moved = stagedBuyer.team.players.find((p) => p.id === offer.playerId)
        if (moved) registerAIStar(sharedWorld.world, stagedBuyer.id, stagedBuyer.team, moved)
        sharedTeamsPublicVersion++
        reconcileAIOffersAfterBuy(stagedBuyer.id, moved ?? soldPlayer, offer, account)
      }
      account.game = staged
      accountSync.delete(account)
      publishAccountDeal(account)
      publishClub(account)
      persistWorld()
      pullSharedTeams(account)
      pullSharedWorld(account)
      if (account.game.shared) account.game.reserveStars = frozenSharedReserveStars()
      account.revision++
      account.lastUserRevision = account.revision
      account.updatedAt = now()
      persistAccount(account)
      broadcast(account, source)
    } else if (result.withdrawn || result.stateChanged) {
      account.game.transferOffers = staged.transferOffers
      account.game.offerCooldowns = staged.offerCooldowns
      account.game.satisfaction = staged.satisfaction
      account.game.satisfactionSeq = staged.satisfactionSeq
      const stagedUnhappy = new Map(staged.roster.map((player) => [player.id, player.unhappy] as const))
      for (const player of account.game.roster) {
        const nextUnhappy = stagedUnhappy.get(player.id)
        if (nextUnhappy) player.unhappy = nextUnhappy
        else delete player.unhappy
      }
      account.revision++
      account.lastUserRevision = account.revision
      account.updatedAt = now()
      persistAccount(account)
      broadcast(account, source)
    }
    return { status: result.ok ? 200 : 400, payload: { ...result } }
  }

  /** 玩家开关指定球员的「到期自动续约」（缺省默认开启，关闭后合同到期进入自由市场）。 */
  function toggleAutoRenew(account: Account, body: Record<string, unknown>): ServerReply {
    const playerId = String(body.playerId ?? '')
    if (typeof body.autoRenew !== 'boolean') return { status: 400, payload: { ok: false, error: 'autoRenew 参数必须是布尔值' } }
    const result = setPlayerAutoRenew(account.game, playerId, body.autoRenew)
    if (result.ok) {
      account.revision++
      account.lastUserRevision = account.revision
      account.updatedAt = now()
      persistAccount(account)
      broadcast(account)
    }
    return { status: result.ok ? 200 : 400, payload: { ...result } }
  }

  /** 玩家设置或取消指定球员的「非卖品」标记（标记后 AI 不再对其发起报价）。 */
  function toggleNotForSale(account: Account, body: Record<string, unknown>): ServerReply {
    const playerId = String(body.playerId ?? '')
    const notForSale = body.notForSale === true
    const result = setPlayerNotForSale(account.game, playerId, notForSale)
    if (result.ok) {
      account.revision++
      account.lastUserRevision = account.revision
      account.updatedAt = now()
      persistAccount(account)
      broadcast(account)
    }
    return { status: result.ok ? 200 : 400, payload: { ...result } }
  }

  function syncAccountMutation(account: Account, updateWorld = false, source?: string): void {
    if (updateWorld) {
      sharedTeamsPublicVersion++
      publishAccountDeal(account)
      persistWorld()
    }
    publishClub(account)
    account.revision++
    account.lastUserRevision = account.revision
    account.updatedAt = now()
    persistAccount(account)
    broadcast(account, source)
  }

  /** 仅修改谈判会话与转会账本的轻量上下文，避免阶段 1 报价/违约金/免签重复深拷贝整份 10MB 存档。 */
  function stagedSessionContext(account: Account, teamId: string): { game: GameState; team: AITeam } | { error: string } {
    if (sharedWorld.owners[teamId]) return { error: '不能对其他真人玩家执教的球队操作此转会流程' }
    const canonical = sharedWorld.teams?.[teamId]
    if (!sharedWorld.world.clubs.some(club => club.id === teamId) || !canonical) {
      return { error: '找不到目标俱乐部' }
    }
    const staged: GameState = {
      ...account.game,
      appearances: sharedWorld.matchBook!.appearances,
      negotiationSessions: structuredClone(account.game.negotiationSessions ?? []),
      ...(account.game.transferLedger ? { transferLedger: structuredClone(account.game.transferLedger) } : {}),
      ...(sharedWorld.aiClubs?.[teamId] ? { aiClubs: { ...(account.game.aiClubs ?? {}), [teamId]: sharedWorld.aiClubs[teamId] } } : {}),
    }
    return { game: staged, team: canonical }
  }

  function stagedTeamContext(account: Account, teamId: string): { game: GameState; team: AITeam; previousTeams: AITeam[] } | { error: string } {
    if (sharedWorld.owners[teamId]) return { error: '不能对其他真人玩家执教的球队操作此转会流程' }
    const canonical = sharedWorld.teams?.[teamId]
    if (!sharedWorld.world.clubs.some(club => club.id === teamId) || !canonical) {
      return { error: '找不到目标俱乐部' }
    }
    const previousTeams = account.game.aiTeams
    const staged = structuredClone(account.game)
    staged.aiTeams = [structuredClone(canonical)]
    staged.appearances = sharedWorld.matchBook!.appearances
    if (sharedWorld.aiClubs?.[teamId]) {
      staged.aiClubs = { ...(staged.aiClubs ?? {}), [teamId]: structuredClone(sharedWorld.aiClubs[teamId]) }
    }
    return { game: staged, team: staged.aiTeams[0], previousTeams }
  }

  function commitStagedTeamToWorld(account: Account, staged: GameState, teamId: string, previousTeams: AITeam[], source?: string): void {
    const updated = staged.aiTeams.find(t => t.id === teamId)
    if (updated) {
      sharedWorld.teams![teamId] = structuredClone(updated)
      const worldClub = sharedWorld.world.clubs.find(c => c.id === teamId)
      if (worldClub) worldClub.starPlayerIds = [...updated.starPlayerIds]
      staged.aiTeams = previousTeams.map(team => team.id === teamId ? structuredClone(updated) : team)
    } else {
      staged.aiTeams = previousTeams
    }
    const stagedSeller = staged.aiClubs?.[teamId]
    if (stagedSeller && sharedWorld.aiClubs?.[teamId]) {
      sharedWorld.aiClubs[teamId].economy.balance = stagedSeller.economy.balance
      sharedWorld.aiClubs[teamId].signings = stagedSeller.signings
      sharedWorld.aiClubs[teamId].fireSalePlayerIds = stagedSeller.fireSalePlayerIds
      sharedWorld.aiClubs[teamId].replacementNeeds = stagedSeller.replacementNeeds
      sharedWorld.aiClubs[teamId].saleReplacementCredits = stagedSeller.saleReplacementCredits
      sharedWorld.aiClubs[teamId].starterSales = stagedSeller.starterSales
    }
    staged.appearances = account.game.appearances
    account.game = staged
    accountSync.delete(account)
    syncAccountMutation(account, true, source)
  }

  function transferIntelOnline(account: Account, teamId: string, playerId: string): ServerReply {
    const team = sharedWorld.teams?.[teamId]
    const player = team?.players.find(p => p.id === playerId)
    if (!team || !player) return { status: 404, payload: { ok: false, error: '球员不在该俱乐部' } }
    const snapshot = {
      ...account.game,
      appearances: sharedWorld.matchBook!.appearances,
      ...(sharedWorld.aiClubs?.[teamId] ? { aiClubs: { [teamId]: sharedWorld.aiClubs[teamId] } } : {}),
    }
    const at = now()
    return {
      status: 200,
      payload: {
        ok: true,
        clubIntel: enquireClubTransfer(snapshot, team, player, at),
        agentIntel: askAgentAvailability(snapshot, player, at),
      },
    }
  }

  function transferNegotiateOnline(account: Account, body: Record<string, unknown>, source?: string): ServerReply {
    const at = now()
    const stage = String(body.stage ?? 'club')
    const teamId = String(body.teamId ?? '')
    const playerId = String(body.playerId ?? '')
    if (stage === 'club') {
      const ctx = stagedSessionContext(account, teamId)
      if ('error' in ctx) return { status: 400, payload: { ok: false, error: ctx.error } }
      const player = ctx.team.players.find(p => p.id === playerId)
      if (!player) return { status: 400, payload: { ok: false, error: '球员已不在该俱乐部名单中' } }
      const offer = (body.structured ?? { upfront: Number(body.offer ?? 0) }) as StructuredOffer
      const res = submitClubNegotiationRound({
        game: ctx.game,
        team: ctx.team,
        player,
        offer,
        sessionId: typeof body.sessionId === 'string' ? body.sessionId : undefined,
        lockedFields: Array.isArray(body.lockedFields)
          ? body.lockedFields.filter((f): f is 'upfront' | 'installments' | 'addOns' | 'sellOnProfitPct' | 'swap' =>
              typeof f === 'string' && ['upfront', 'installments', 'addOns', 'sellOnProfitPct', 'swap'].includes(f))
          : undefined,
        now: at,
      })
      if (!res.ok) return { status: 400, payload: res }
      account.game.negotiationSessions = ctx.game.negotiationSessions
      account.game.transferLedger = ctx.game.transferLedger
      syncAccountMutation(account, false, source)
      return { status: 200, payload: res }
    }
    const ctx = stagedTeamContext(account, teamId)
    if ('error' in ctx) return { status: 400, payload: { ok: false, error: ctx.error } }
    const player = ctx.team.players.find(p => p.id === playerId)
    if (!player) return { status: 400, payload: { ok: false, error: '球员已不在该俱乐部名单中' } }
    const session = ctx.game.negotiationSessions?.find(s => s.id === String(body.sessionId ?? ''))
    if (!session) return { status: 400, payload: { ok: false, error: '找不到进行中的谈判会话' } }
    const answers = body.answers as { goal: SeasonGoal; role: SquadRole; wage?: number; signingFee?: number; releaseClause?: number; years?: number }
    if (!answers || !Object.hasOwn(SEASON_GOAL_LABELS, answers.goal) || !Object.hasOwn(SQUAD_ROLE_LABELS, answers.role)) {
      return { status: 400, payload: { ok: false, error: '无效的赛季目标或队内定位' } }
    }
    const res = submitPlayerContractStage({
      game: ctx.game,
      team: ctx.team,
      player,
      session,
      answers,
      now: at,
    })
    if (res.session.stage === 'agreed') {
      commitStagedTeamToWorld(account, ctx.game, teamId, ctx.previousTeams, source)
      superAiDirector.recordTransferEvent({
        clubId: teamId,
        counterpartAccountId: account.id,
        counterpartClubId: ownedClubId(account) ?? '',
        counterpartName: accountClubName(account) || account.username,
        summary: `${accountClubName(account) || account.username}通过转会谈判签走了我队${player.name}`,
        data: { type: 'negotiation_sold_to_human', playerId: player.id, playerName: player.name },
        importance: 3,
        at,
      })
    } else {
      account.game.negotiationSessions = ctx.game.negotiationSessions
      account.game.transferLedger = ctx.game.transferLedger
      syncAccountMutation(account, false, source)
    }
    return { status: res.ok ? 200 : 400, payload: res }
  }

  function releaseClauseOnline(account: Account, body: Record<string, unknown>, source?: string): ServerReply {
    const teamId = String(body.teamId ?? '')
    const playerId = String(body.playerId ?? '')
    const ctx = stagedSessionContext(account, teamId)
    if ('error' in ctx) return { status: 400, payload: { ok: false, error: ctx.error } }
    const player = ctx.team.players.find(p => p.id === playerId)
    if (!player) return { status: 400, payload: { ok: false, error: '球员不在该俱乐部' } }
    const started = startReleaseClauseNegotiation({ game: ctx.game, team: ctx.team, player, now: now() })
    if (!started.ok || !started.session) return { status: 400, payload: started }
    account.game.negotiationSessions = ctx.game.negotiationSessions
    syncAccountMutation(account, false, source)
    return { status: 200, payload: started }
  }

  function bosmanOnline(account: Account, body: Record<string, unknown>, source?: string): ServerReply {
    const teamId = String(body.teamId ?? '')
    const playerId = String(body.playerId ?? '')
    const ctx = stagedSessionContext(account, teamId)
    if ('error' in ctx) return { status: 400, payload: { ok: false, error: ctx.error } }
    const player = ctx.team.players.find(p => p.id === playerId)
    if (!player) return { status: 400, payload: { ok: false, error: '球员不在该俱乐部' } }
    const started = startBosmanNegotiation({ game: ctx.game, team: ctx.team, player, now: now() })
    if (!started.ok || !started.session) return { status: 400, payload: started }
    account.game.negotiationSessions = ctx.game.negotiationSessions
    syncAccountMutation(account, false, source)
    return { status: 200, payload: started }
  }

  function loanActionOnline(account: Account, body: Record<string, unknown>, source?: string): ServerReply {
    const action = String(body.loanAction ?? (body.action === 'loan_action' ? '' : body.action) ?? '')
    const at = now()
    if (action === 'loan-in') {
      const teamId = String(body.teamId ?? '')
      const playerId = String(body.playerId ?? '')
      const ctx = stagedTeamContext(account, teamId)
      if ('error' in ctx) return { status: 400, payload: { ok: false, error: ctx.error } }
      const player = ctx.team.players.find(p => p.id === playerId)
      if (!player) return { status: 400, payload: { ok: false, error: '球员不在该俱乐部' } }
      const wageShare = Number(body.wageShare ?? 1)
      const share: 0.5 | 0.75 | 1.0 = wageShare === 0.5 ? 0.5 : wageShare === 0.75 ? 0.75 : 1.0
      const promisedRole = body.promisedRole === 'star' || body.promisedRole === 'rotation' ? body.promisedRole : 'first-team'
      const res = loanInFromAIClub({
        game: ctx.game,
        team: ctx.team,
        player,
        wageShare: share,
        promisedRole,
        futureFee: typeof body.futureFee === 'number' ? body.futureFee : undefined,
        mandatoryBuy: body.mandatoryBuy === true,
        now: at,
      })
      if (!res.ok) return { status: 400, payload: res }
      commitStagedTeamToWorld(account, ctx.game, teamId, ctx.previousTeams, source)
      return { status: 200, payload: res }
    }
    if (action === 'loan-out') {
      const playerId = String(body.playerId ?? '')
      const clubs = sharedMarketClubs(undefined, at)
      const res = offerLoanOutToAI({
        game: account.game,
        playerId,
        clubs,
        now: at,
        locked: officialLineupLocked(account, at) || !!liveMatchFor(account),
      })
      if (!res.ok) return { status: 400, payload: res }
      syncAccountMutation(account, true, source)
      return { status: 200, payload: res }
    }
    if (action === 'buy-option') {
      const agreementId = String(body.agreementId ?? '')
      const res = exerciseLoanBuyOption(account.game, agreementId, sharedWorld.aiClubs)
      if (!res.ok) return { status: 400, payload: res }
      syncAccountMutation(account, true, source)
      return { status: 200, payload: res }
    }
    if (action === 'recall') {
      const agreementId = String(body.agreementId ?? '')
      const teamsList = Object.values(sharedWorld.teams ?? {})
      const res = recallLoanOutPlayer(account.game, agreementId, teamsList)
      if (!res.ok) return { status: 400, payload: res }
      syncAccountMutation(account, true, source)
      return { status: 200, payload: res }
    }
    return { status: 400, payload: { ok: false, error: '无效的租借操作类型' } }
  }

  /** 直播播完后到比分公布之间最多留多久（公布本来就在播完那一刻，这只是防止出现空档）。 */
  const LIVE_GRACE_MS = 5 * 60_000
  // Covers regulation plus 30 minutes of game time; longer shootouts are tracked by the queue deadline.
  const CUP_LIVE_WINDOW_MS = Math.ceil(LEAGUE_REALTIME_MS * 4 / 3) + LIVE_GRACE_MS
  /** 直播窗口里反复下发同一场的初始引擎状态：读盘一次就够，只留最近几场。 */
  const liveStates = new Map<string, { input: MatchJob; state: unknown }>()
  function liveStateOf(id: string): { input: MatchJob; state: unknown } {
    const cached = liveStates.get(id)
    if (cached) return cached
    const { input, result } = matchQueue.read(id)
    // 没有初始状态的（纯电脑对电脑、测试里的假结果）也记下来，免得每秒反复读盘。
    const entry = { input, state: result.initialState }
    liveStates.set(id, entry)
    const maxLiveStates = memoryMonitor.isUnderPressure() ? 4 : 8
    while (liveStates.size > maxLiveStates) liveStates.delete(liveStates.keys().next().value!)
    return entry
  }
  /** 直播轨迹文件头部的轻量 LRU（精简检查点后每条约 150–450 KB JSON，不含帧块字节，重算后即清）。 */
  const liveTraceHeaders = new Map<string, { filePath: string; header: StoredTraceHeader; dataStart: number } | null>()
  function liveTraceHeaderOf(id: string): { filePath: string; header: StoredTraceHeader; dataStart: number } | null {
    if (liveTraceHeaders.has(id)) return liveTraceHeaders.get(id) ?? null
    const filePath = matchQueue.traceFile(id)
    const parsed = filePath ? readTraceHeader(filePath) : null
    if (filePath && !parsed) return null
    const entry = filePath && parsed ? { filePath, ...parsed } : null
    liveTraceHeaders.set(id, entry)
    const maxTraceHeaders = memoryMonitor.isUnderPressure() ? 4 : 6
    while (liveTraceHeaders.size > maxTraceHeaders) liveTraceHeaders.delete(liveTraceHeaders.keys().next().value!)
    return entry
  }

  function liveTraceMatchState(live: ActiveMatchSave, base: MatchState, clock: number): MatchState | undefined {
    if (!live.preplayed || !live.liveJobId) return undefined
    const trace = liveTraceHeaderOf(live.liveJobId)
    if (!trace) return undefined
    const meta = sliceTraceWindowMeta(trace.header, clock, false, matchQueue.isRecomputing(live.liveJobId), clock)
    const checkpoint = findCheckpointForClock(meta.checkpoints, clock)
    if (!checkpoint) return base
    const state = buildTraceMatchState(base, meta, checkpoint.frame, clock)
    // 喊话有自己的执行时钟，可能早于下一帧检查点。Agent 与提交校验读取同一段已执行历史。
    for (const index of [0, 1] as const) {
      state.teams[index].shoutHistory = trace.header.shoutHistory[index].filter((item) => item.clock <= clock)
    }
    return state
  }

  // ── 杯赛直播观战（公开只读） ───────────────────────────────────────────────
  const spectateRooms = new SpectateRooms<EventClient>()

  type CupFixtureRef = { cup: SeasonCup; round: SeasonCupRound; fixture: SeasonCupFixture }
  type IndexedCupFixture = CupFixtureRef & { matchId: string }

  // 比赛 ID -> 签表节点。共享世界版本变化时才重建，观战读请求不再扫描全部杯赛。
  let cupFixtureIndex: { version: number; cups: readonly SeasonCup[] | undefined; list: IndexedCupFixture[]; byId: Map<string, CupFixtureRef> } | null = null
  function indexedCupFixtures(): IndexedCupFixture[] {
    const season = sharedWorld.world.seasonCups
    if (!season || season.seasonIndex !== sharedWorld.world.seasonIndex) {
      if (cupFixtureIndex) cupFixtureIndex = null
      return []
    }
    if (cupFixtureIndex && cupFixtureIndex.version === sharedWorldVersion && cupFixtureIndex.cups === season.cups) return cupFixtureIndex.list
    const list: IndexedCupFixture[] = []
    const byId = new Map<string, CupFixtureRef>()
    for (const cup of season.cups) for (const round of cup.rounds) for (const fixture of round.fixtures) {
      const matchId = seasonCupJobId(sharedWorld.world.seasonIndex, cup.id, fixture.id)
      const ref = { cup, round, fixture }
      list.push({ ...ref, matchId })
      byId.set(matchId, ref)
    }
    cupFixtureIndex = { version: sharedWorldVersion, cups: season.cups, list, byId }
    return list
  }

  function findCupFixtureRef(matchId: string): CupFixtureRef | undefined {
    indexedCupFixtures()
    return cupFixtureIndex?.byId.get(matchId)
  }

  function spectateHumanClub(clubId: string): boolean {
    const owner = sharedWorld.owners[clubId]
    return !!owner && !isVacantSeat(owner) && db.accounts.some((item) => item.id === owner)
  }

  function spectateTeamInfo(clubId: string, locked?: LockedTeam): SpectateBroadcast['home'] {
    const legend = legendCupTeamById(clubId)
    const club = sharedWorld.world.clubs.find((item) => item.id === clubId || item.squadKey === clubId)
    const team = locked?.team
    const human = locked ? !locked.ai : spectateHumanClub(clubId)
    const superAi = !human && Boolean(locked?.superAi || superAiDirector.isSuperAi(clubId))
    return {
      id: clubId,
      name: team?.name ?? club?.name ?? legend?.name ?? legendCupMetaById(clubId)?.name ?? clubId,
      color: team?.color ?? club?.color ?? legend?.color ?? '#5b8cff',
      human,
      ...(superAi ? { superAi: true } : {}),
    }
  }

  type SpectateJobMeta = {
    home: SpectateBroadcast['home']
    away: SpectateBroadcast['away']
    kickoffAt: number
    extendedLive: boolean
    hasHuman: boolean
    environment?: import('../src/game/match/environment.ts').MatchEnvironment
  }
  // 同一场比赛的锁阵快照只解码一次；观众请求只取队伍/规则元数据，不重复解析整份阵容。
  const spectateJobMeta = new Map<string, SpectateJobMeta>()
  function spectateJobMetaOf(matchId: string, ref: CupFixtureRef): SpectateJobMeta | undefined {
    const cached = spectateJobMeta.get(matchId)
    if (cached) return cached
    if (!matchQueue.entries.has(matchId)) return undefined
    let input: MatchJob
    try { input = matchQueue.readInput(matchId) } catch { return undefined }
    if (input.competition?.kind !== 'seasonCup') return undefined
    const meta: SpectateJobMeta = {
      home: spectateTeamInfo(ref.fixture.homeId, input.home),
      away: spectateTeamInfo(ref.fixture.awayId, input.away),
      kickoffAt: input.kickoffAt,
      extendedLive: input.competition.extraTimeVersion === 1,
      hasHuman: hasHumanParticipant(input),
      ...(input.environment ? { environment: input.environment } : {}),
    }
    spectateJobMeta.set(matchId, meta)
    const limit = memoryMonitor.isUnderPressure() ? 24 : 64
    while (spectateJobMeta.size > limit) spectateJobMeta.delete(spectateJobMeta.keys().next().value!)
    return meta
  }

  const spectateMetaCache = new Map<string, { meta: ReturnType<typeof sliceTraceWindowMeta>; checkpoint: ReturnType<typeof findCheckpointForClock> }>()
  const traceChunkCache = new Map<string, Buffer>()
  type TraceCut = { index: number; frame: number; time: number }
  const traceCutCache = new Map<string, TraceCut>()

  function invalidateSpectateCaches(matchId?: string): void {
    if (!matchId) {
      spectateJobMeta.clear()
      spectateMetaCache.clear()
      traceChunkCache.clear()
      return
    }
    spectateJobMeta.delete(matchId)
    for (const key of spectateMetaCache.keys()) if (key.startsWith(`${matchId}|`)) spectateMetaCache.delete(key)
    for (const key of traceChunkCache.keys()) if (key.startsWith(`${matchId}|`)) traceChunkCache.delete(key)
    for (const key of traceCutCache.keys()) if (key.startsWith(`${matchId}|`)) traceCutCache.delete(key)
  }

  function traceChunkOf(id: string, traceInfo: NonNullable<ReturnType<typeof liveTraceHeaderOf>>, chunkIndex: number, cutFrame?: number): Buffer | null {
    const chunk = traceInfo.header.chunks[chunkIndex]
    const partial = !!chunk && cutFrame !== undefined && cutFrame < chunk.endFrame
    const key = `${id}|${traceInfo.header.rev}|${chunkIndex}${partial ? `|c${cutFrame}` : ''}`
    const cached = traceChunkCache.get(key)
    if (cached) return cached
    let gz = readTraceChunkGz(traceInfo.filePath, traceInfo.header, traceInfo.dataStart, chunkIndex)
    if (!gz) return null
    if (partial) gz = truncateTraceChunkGz(gz, traceInfo.header, chunk!, cutFrame!)
    traceChunkCache.set(key, gz)
    const limit = memoryMonitor.isUnderPressure() ? 32 : 192
    while (traceChunkCache.size > limit) traceChunkCache.delete(traceChunkCache.keys().next().value!)
    return gz
  }

  /** 从实际压缩分片解码出最后一帧，保证 meta 的 allowedFrame/allowedClock 与二进制帧完全一致。 */
  function traceCutOf(id: string, traceInfo: NonNullable<ReturnType<typeof liveTraceHeaderOf>>, clock: number): TraceCut | null {
    const header = traceInfo.header
    let chunk = header.chunks[0]
    for (const item of header.chunks) {
      if (item.startTime > clock) break
      chunk = item
    }
    if (!chunk) return null
    const key = `${id}|${header.rev}|${chunk.index}|${Math.floor(clock * 10)}`
    const cached = traceCutCache.get(key)
    if (cached) return cached
    const fullGz = traceChunkOf(id, traceInfo, chunk.index)
    if (!fullGz) return null
    const decoded = decodeTraceChunk(zlib.gunzipSync(fullGz), header.posScale)
    let lo = 0, hi = decoded.count - 1, ans = 0
    while (lo <= hi) {
      const mid = (lo + hi) >> 1
      if (decoded.times[mid] <= clock + 1e-6) { ans = mid; lo = mid + 1 }
      else hi = mid - 1
    }
    const cut: TraceCut = { index: chunk.index, frame: chunk.startFrame + ans, time: decoded.times[ans] }
    traceCutCache.set(key, cut)
    const limit = memoryMonitor.isUnderPressure() ? 16 : 64
    while (traceCutCache.size > limit) traceCutCache.delete(traceCutCache.keys().next().value!)
    return cut
  }

  function spectateClockOf(fallbackKickoffAt: number, extendedLive: boolean, t: number): number {
    const active = {
      context: { isLeague: false, durationSeconds: LOGIC_MATCH_SECONDS },
      startedAt: fallbackKickoffAt,
      ...(extendedLive ? { extendedLive: true as const } : {}),
    } as ActiveMatchSave
    return leagueMatchClock(active, t)
  }

  type SpectateMatch = {
    ref: CupFixtureRef
    entry: ReturnType<MatchQueue['entries']['get']>
    broadcast: SpectateBroadcast
    trace: ReturnType<typeof liveTraceHeaderOf>
    meta?: ReturnType<typeof sliceTraceWindowMeta>
    checkpoint?: ReturnType<typeof findCheckpointForClock>
    officialFinished: boolean
    clock: number
    recomputing: boolean
    full: boolean
  }

  /** Notify the room and close live subscriptions while keeping recent messages readable. */
  function finishSpectateRoom(matchId: string, serverTime: number): void {
    const payload = `data: ${JSON.stringify({ type: 'spectate-end', matchId, status: 'finished', serverTime })}\n\n`
    for (const client of [...spectateRooms.subscribers(matchId)]) {
      if (client.spectate.delete(matchId)) sendClientRaw(client, payload)
    }
    spectateRooms.finish(matchId, serverTime)
  }

  /**
   * 杯赛观战资格与实时窗口。资格完全以锁阵快照为准：只有至少一方不是纯 AI 才开放；
   * 纯 AI 对阵即便直接猜中任务 ID 也返回 403。
   */
  function spectateMatchOf(
    matchId: string,
    options: { withState?: boolean; t?: number; ref?: CupFixtureRef } = {},
  ): { ok: true; value: SpectateMatch } | { ok: false; status: number; error: string } {
    if (!/^q-[a-f0-9]{64}$/.test(matchId)) return { ok: false, status: 404, error: '没有这场比赛的直播' }
    const ref = options.ref ?? findCupFixtureRef(matchId)
    if (!ref) return { ok: false, status: 404, error: '没有这场比赛的直播' }
    const entry = matchQueue.entries.get(matchId)
    const jobMeta = entry ? spectateJobMetaOf(matchId, ref) : undefined
    // 有任务却读不出锁阵元数据时不回退到所有权猜测，避免把纯 AI 场次误开放。
    if (entry && !jobMeta) return { ok: false, status: 503, error: '直播数据暂时无法读取' }
    const home = jobMeta?.home ?? spectateTeamInfo(ref.fixture.homeId)
    const away = jobMeta?.away ?? spectateTeamInfo(ref.fixture.awayId)
    const hasHuman = jobMeta?.hasHuman ?? (home.human || away.human)
    if (!hasHuman) return { ok: false, status: 403, error: '纯 AI 对阵不开放直播观战' }
    const t = options.t ?? now()
    const kickoffAt = jobMeta?.kickoffAt ?? ref.fixture.kickoffAt
    const extendedLive = jobMeta?.extendedLive ?? false
    const trace = entry ? liveTraceHeaderOf(matchId) : null
    const recomputing = matchQueue.isRecomputing(matchId)
    const officialFinished = !!ref.fixture.played || entry?.status === 'published'
    const clock = spectateClockOf(kickoffAt, extendedLive, t)
    const lastCp = trace?.header.checkpoints.at(-1)
    const traceFinished = !!lastCp?.finished && !recomputing && clock >= lastCp.clock - 0.5
    let status: SpectateStatus
    if (t < kickoffAt) status = 'scheduled'
    else if (!trace) status = officialFinished ? 'finished' : 'preparing'
    else status = officialFinished || traceFinished ? 'finished' : 'live'
    const full = officialFinished
    const withState = options.withState !== false && status !== 'scheduled' && status !== 'preparing' && !!trace
    let meta: ReturnType<typeof sliceTraceWindowMeta> | undefined
    let checkpoint: ReturnType<typeof findCheckpointForClock>
    if (withState) {
      // 与轨迹 10 Hz 采样对齐，同一小窗的多个观众复用切片，又不会把 100ms 内的新事件长期压住。
      const bucket = Math.floor(clock * 10)
      const key = `${matchId}|${trace!.header.rev}|${full ? 'full' : bucket}`
      const cached = spectateMetaCache.get(key)
      if (cached) {
        meta = cached.meta
        checkpoint = cached.checkpoint
      } else {
        const cut = full ? null : traceCutOf(matchId, trace!, clock)
        meta = sliceTraceWindowMeta(trace!.header, full ? Number.POSITIVE_INFINITY : clock, full, recomputing, full ? undefined : clock, cut?.frame, cut?.time)
        checkpoint = findCheckpointForFrame(meta.checkpoints, full ? Number.POSITIVE_INFINITY : meta.allowedFrame) ?? undefined
        spectateMetaCache.set(key, { meta, checkpoint })
        const limit = memoryMonitor.isUnderPressure() ? 4 : 24
        while (spectateMetaCache.size > limit) spectateMetaCache.delete(spectateMetaCache.keys().next().value!)
      }
    }
    const spectateEnvironment = jobMeta?.environment ?? ref.round.environment ?? seasonCupRoundEnvironment(ref.cup, ref.round.round)
    const broadcast: SpectateBroadcast = {
      matchId,
      cupId: ref.cup.id,
      cupName: ref.cup.name,
      fixtureId: ref.fixture.id,
      round: ref.round.round,
      ...(ref.round.stage ? { stage: ref.round.stage } : {}),
      ...(ref.fixture.leg ? { leg: ref.fixture.leg } : {}),
      kickoffAt,
      home,
      away,
      hasHuman,
      status,
      durationSeconds: LOGIC_MATCH_SECONDS,
      ...(extendedLive ? { extendedLive: true as const } : {}),
      startedAt: kickoffAt,
      ...(status === 'live' || status === 'finished' ? { traceRev: trace?.header.rev } : {}),
      ...(checkpoint ? { score: { ...checkpoint.score }, clock: checkpoint.clock, finished: checkpoint.finished } : {}),
      ...(checkpoint?.shootout ? { shootout: { ...checkpoint.shootout } } : {}),
      ...(spectateEnvironment ? { environment: spectateEnvironment } : {}),
    }
    if (status === 'finished') finishSpectateRoom(matchId, t)
    return { ok: true, value: { ref, entry, broadcast, trace, meta, checkpoint, officialFinished, clock, recomputing, full } }
  }

  function spectateList(t: number): SpectateListResponse {
    const broadcasts: SpectateBroadcast[] = []
    for (const ref of indexedCupFixtures()) {
      // 已公布且超过两小时的比赛不再占签表入口；正在播或刚终场的保留给仍在页面里的观众。
      if (ref.fixture.played && t > ref.fixture.kickoffAt + 2 * 3600_000) continue
      const found = spectateMatchOf(ref.matchId, { withState: false, t, ref })
      if (found.ok) broadcasts.push(found.value.broadcast)
    }
    broadcasts.sort((a, b) => a.kickoffAt - b.kickoffAt || a.cupId.localeCompare(b.cupId))
    return { broadcasts, serverTime: t }
  }

  function spectateStateOf(match: SpectateMatch, params: { sinceRev?: string; sinceLog?: number; sinceCommentary?: number; sinceFrame?: number }): SpectateStateResponse {
    const meta = match.meta
    const cp = match.checkpoint
    const resetByRev = !!params.sinceRev && params.sinceRev !== meta?.rev
    const sinceLogRaw = Number.isFinite(params.sinceLog) ? Math.max(0, Math.trunc(params.sinceLog!)) : 0
    const sinceCommentaryRaw = Number.isFinite(params.sinceCommentary) ? Math.max(0, Math.trunc(params.sinceCommentary!)) : 0
    const logLength = meta?.log.length ?? 0
    const commentaryLength = meta?.commentary.length ?? 0
    const sinceFrameRaw = Number.isFinite(params.sinceFrame) ? Math.max(0, Math.trunc(params.sinceFrame!)) : undefined
    const resetByCursor = sinceLogRaw > logLength || sinceCommentaryRaw > commentaryLength
    const resetByFrame = sinceFrameRaw !== undefined && sinceFrameRaw > (meta?.checkpoints.at(-1)?.frame ?? -1)
    const reset = resetByRev || resetByCursor || resetByFrame
    const sinceLog = reset ? 0 : sinceLogRaw
    const sinceCommentary = reset ? 0 : sinceCommentaryRaw
    const timeline = (meta?.checkpoints ?? []).map((checkpoint) => ({
      frame: checkpoint.frame,
      clock: checkpoint.clock,
      half: checkpoint.half,
      ...(checkpoint.extraTimePlayed ? { extraTimePlayed: true as const } : {}),
      finished: checkpoint.finished,
      score: { ...checkpoint.score },
      ...(checkpoint.shootout ? { shootout: { ...checkpoint.shootout } } : {}),
      logCount: checkpoint.logCount,
      commentaryCount: checkpoint.commentaryCount,
    }))
    return {
      broadcast: match.broadcast,
      serverTime: now(),
      ...(meta ? { traceRev: meta.rev } : {}),
      allowedClock: meta?.allowedClock ?? 0,
      allowedFrame: meta?.allowedFrame ?? 0,
      totalChunks: meta?.totalChunks ?? 0,
      complete: meta?.complete ?? false,
      recomputing: match.recomputing,
      score: cp?.score ?? { home: 0, away: 0 },
      ...(cp?.shootout ? { shootout: { ...cp.shootout } } : {}),
      clock: cp?.clock ?? 0,
      half: cp?.half ?? 1,
      phase: cp?.finished ? 'finished' : cp?.shootout ? 'shootout' : (cp?.extraTimePlayed ? 'extra' : 'play'),
      finished: cp?.finished ?? false,
      reset,
      logIndex: logLength,
      commentaryIndex: commentaryLength,
      timeline: reset || sinceFrameRaw === undefined ? timeline : timeline.filter((checkpoint) => checkpoint.frame > sinceFrameRaw),
      log: reset ? (meta?.log ?? []) : (meta?.log.slice(sinceLog) ?? []),
      commentary: reset ? (meta?.commentary ?? []) : (meta?.commentary.slice(sinceCommentary) ?? []),
      danmaku: spectateRooms.recent(match.broadcast.matchId).slice(-SPECTATE_STATE_DANMAKU_LIMIT),
    }
  }

  function spectateSubscribe(account: Account, matchId: string, clientId?: string): { ok: true; messages: SpectateDanmaku[]; status: SpectateStatus } | { ok: false; status: number; error: string } {
    const found = spectateMatchOf(matchId, { withState: false })
    if (!found.ok) return { ok: false, status: found.status, error: found.error }
    if (found.value.broadcast.status === 'finished') return { ok: false, status: 409, error: '直播已结束' }
    const group = clients.get(account.id)
    let messages: SpectateDanmaku[] = []
    if (group) for (const client of group) {
      if (clientId && client.id !== clientId) continue
      // 每条连接只保留当前观看房间；手动换场/重连时立即退订旧场。
      for (const old of [...client.spectate]) {
        if (old === matchId) continue
        client.spectate.delete(old)
        spectateRooms.leave(old, client)
      }
      client.spectate.add(matchId)
      messages = spectateRooms.join(matchId, client, now())
    }
    if (!group || messages.length === 0) messages = spectateRooms.recent(matchId)
    return { ok: true, messages, status: found.value.broadcast.status }
  }

  /** 没有读请求时也由后台主动结束房间，确保终场订阅/限频记录及时释放。 */
  function cleanupSpectateRooms(t: number): void {
    for (const matchId of spectateRooms.activeMatchIds()) {
      const found = spectateMatchOf(matchId, { withState: false, t })
      if (!found.ok || found.value.broadcast.status === 'finished') finishSpectateRoom(matchId, t)
    }
  }

  /**
   * 开球后到公布前（10 分钟，LEAGUE_REALTIME_MS），这位教练能“看直播”的那场比赛。
   * 比赛早在开球前 30 分钟锁定阵容、由后台子进程算好，这里只下发开球那一刻的初始引擎状态：
   * 浏览器按现实时钟把整场回放出来（和算好的结果同一份种子，比分一致），比分/积分榜要等 10 分钟后才公布。
   */
  /** 现在是否在某一轮开球后的直播窗口里（最近一次开球起 10 分钟 + 余量）；绝大多数时间不在，就不必逐账号找直播。 */
  function inLiveWindow(t: number): boolean {
    const round = Math.min(38, worldRoundsKickedOff(sharedWorld.world, t))
    const division = sharedWorld.world.divisions[0]
    const leagueLive = round >= 1 && !!division && t - seasonRoundKickoff(division, round) < LEAGUE_REALTIME_MS + LIVE_GRACE_MS
    const world = sharedWorld.world
    const cupLive = world.seasonCups?.cups.some(cup => cup.rounds.some(round => t >= round.kickoffAt && (
      t < round.kickoffAt + CUP_LIVE_WINDOW_MS || round.fixtures.some(fixture => {
        if (fixture.played) return false
        const entry = matchQueue.entries.get(seasonCupJobId(world.seasonIndex, cup.id, fixture.id))
        return entry?.publishAt !== undefined && t < entry.publishAt + LIVE_GRACE_MS
      })
    ))) ?? false
    return leagueLive || cupLive
  }

  function liveMatchFor(account: Account): ActiveMatchSave | undefined {
    const activity = classicLiveMatchFor(account, now())
    if (activity) return activity
    if (!inLiveWindow(now())) return undefined
    const clubId = ownedClubId(account)
    const game = account.game
    if (!clubId || game.world?.clubs.find((club) => club.id === 'player')?.squadKey !== clubId) return undefined
    const t = now()
    for (const fixture of game.season.fixtures) {
      if (!fixture.isPlayer || fixture.played) continue
      const division = sharedWorld.world.divisions.find(item => item.divisionId === game.season.divisionId)
      const kickoffAt = division ? seasonRoundKickoff(division, fixture.round) : kickoffAtForRound(sharedWorld.world.seasonStartedAt, fixture.round)
      // 开球起放到公布为止：10 分钟播完后到公布之间留一点余量，不出现空档；
      // 停服后补公布的老比赛不再放直播（也不用为它们逐场读盘）。
      if (t < kickoffAt || t >= kickoffAt + LEAGUE_REALTIME_MS + LIVE_GRACE_MS) continue
      // 开球之后才接管的球队没有参与这场比赛的锁定，不放直播。
      if (kickoffAt <= account.createdAt) continue
      const id = matchJobId(game.season.index, game.season.divisionId!, {
        round: fixture.round, homeId: fixture.homeId === 'player' ? clubId : fixture.homeId, awayId: fixture.awayId === 'player' ? clubId : fixture.awayId,
      })
      if (!matchQueue.ready(id)) continue
      const live = liveStateOf(id)
      if (!live.state) continue
      const home = live.input.home.team.id === clubId
      const mine = home ? live.input.home : live.input.away
      const theirs = home ? live.input.away : live.input.home
      const traceInfo = liveTraceHeaderOf(id)
      return {
        context: { isLeague: true, round: live.input.round, opponentId: theirs.team.id, opponentName: theirs.team.name, seed: live.input.seed, homeAway: home ? 'home' : 'away', durationSeconds: LOGIC_MATCH_SECONDS, offside: true, ...(live.input.environment ? { environment: structuredClone(live.input.environment) } : {}) },
        engineState: live.state,
        instructions: [],
        lineup: structuredClone(mine.team.lineup),
        startedAt: live.input.kickoffAt,
        coachPausesLeft: 0,
        preplayed: true,
        liveJobId: id,
        liveShouts: [...(live.input.liveShouts ?? [])],
        ...(traceInfo ? { liveTraceRev: traceInfo.header.rev } : {}),
      }
    }
    for (const cup of sharedWorld.world.seasonCups?.cups ?? []) for (const round of cup.rounds) for (const fixture of round.fixtures) {
      if (fixture.played || (fixture.homeId !== clubId && fixture.awayId !== clubId) || t < fixture.kickoffAt) continue
      const id = seasonCupJobId(game.season.index, cup.id, fixture.id)
      if (!matchQueue.ready(id) || t >= (matchQueue.entries.get(id)?.publishAt ?? fixture.kickoffAt + LEAGUE_REALTIME_MS) + LIVE_GRACE_MS) continue
      const live = liveStateOf(id)
      const home = live.input.home.team.id === clubId
      const mine = home ? live.input.home : live.input.away
      const theirs = home ? live.input.away : live.input.home
      if (!live.state || mine.coachId !== account.id) continue
      const traceInfo = liveTraceHeaderOf(id)
      return {
        context: { isLeague: false, mode: 'cup', cupId: `season-${cup.id}`, cupFixtureId: fixture.id, round: fixture.round, opponentId: theirs.team.id, opponentName: theirs.team.name, seed: live.input.seed, homeAway: home ? 'home' : 'away', durationSeconds: LOGIC_MATCH_SECONDS, offside: true, ...(live.input.environment ? { environment: structuredClone(live.input.environment) } : {}) },
        engineState: live.state, instructions: [], lineup: structuredClone(mine.team.lineup), startedAt: live.input.kickoffAt, coachPausesLeft: 0, preplayed: true,
        ...(live.input.competition?.extraTimeVersion === 1 ? { extendedLive: true as const } : {}),
        liveJobId: id,
        liveShouts: [...(live.input.liveShouts ?? [])],
        ...(traceInfo ? { liveTraceRev: traceInfo.header.rev } : {}),
      }
    }
    return undefined
  }

  function classicLiveMatchFor(account: Account, at: number): ActiveMatchSave | undefined {
    const cup = sharedWorld.classicCup
    if (!cup || cup.seasonIndex !== account.game.season.index || !cup.kickoffs.some(t => at >= t && at < t + CUP_LIVE_WINDOW_MS)) return
    const entry = classicEntryOf(cup, account.id)
    const table = entry && classicTableOf(cup, entry.id)
    if (!entry || !table) return
    const fixture = activeClassicFixtures(table).find(f => !f.score && (f.homeId === entry.id || f.awayId === entry.id))
    if (!fixture) return
    const id = classicJobId(cup, fixture), startedAt = cup.kickoffs[fixture.round - 1]
    if (at < startedAt || !matchQueue.ready(id) || at >= (matchQueue.entries.get(id)?.publishAt ?? startedAt + LEAGUE_REALTIME_MS) + LIVE_GRACE_MS) return
    const { input, state } = liveStateOf(id)
    const home = input.home.coachId === account.id
    const mine = home ? input.home : input.away, opp = home ? input.away : input.home
    if (!state || mine.coachId !== account.id) return
    const trace = liveTraceHeaderOf(id)
    return {
      context: { isLeague: false, mode: 'cup', cupId: CLASSIC_CUP_ID, cupFixtureId: fixture.id, round: fixture.round, opponentId: opp.team.id, opponentName: opp.team.name, seed: input.seed, homeAway: home ? 'home' : 'away', durationSeconds: LOGIC_MATCH_SECONDS, offside: true, ...(input.environment ? { environment: structuredClone(input.environment) } : {}) },
      engineState: state, lineup: structuredClone(mine.team.lineup), instructions: [], startedAt, coachPausesLeft: 0,
      preplayed: true, liveJobId: id,
      ...(fixture.round >= 4 ? { extendedLive: true as const } : {}),
      ...(trace ? { liveTraceRev: trace.header.rev } : {}),
    }
  }

  function syncClassicCupRecords(account: Account): boolean {
    const cup = sharedWorld.classicCup
    if (!cup || cup.seasonIndex !== account.game.season.index) return false
    const entry = classicEntryOf(cup, account.id)
    const table = entry && classicTableOf(cup, entry.id)
    if (!entry || !table) return false
    const existing = new Set(account.game.challengeHistory.map(r => r.id))
    let changed = false
    if (entry.finish && !account.game.classicCupFinishes?.[cup.seasonIndex]) {
      (account.game.classicCupFinishes ??= {})[cup.seasonIndex] = { finish: entry.finish, recordedAt: now() }
      changed = true
    }
    for (const fixture of table.fixtures) {
      const id = fixture.matchId
      if (!id || (fixture.homeId !== entry.id && fixture.awayId !== entry.id) || existing.has(id) || matchQueue.entries.get(id)?.status !== 'published') continue
      const { input, result } = matchQueue.read(id)
      if (input.home.coachId !== account.id && input.away.coachId !== account.id) continue
      account.game.challengeHistory.unshift(recordForClub(input, result, entry.id))
      changed = true
    }
    return changed
  }

  const CLASSIC_FINISH_RANK: Record<ClassicFinish, number> = {
    group: 1, 'round-of-16': 2, 'quarter-final': 3, 'semi-final': 4, 'runner-up': 5, champion: 6,
  }
  /**
   * 经典国家队杯战绩、奖励领取时间与商店积分都是服务器权威字段。
   * 普通存档只能带来旧版本（更差名次或缺少记录），不能新增赛季、拔高名次或自行标记已领取。
   */
  function classicFinishesSaveError(
    server: GameState['classicCupFinishes'],
    incoming: GameState['classicCupFinishes'],
  ): string | undefined {
    if (incoming === undefined) return undefined
    if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) return '经典国家队杯战绩无效'
    for (const [key, record] of Object.entries(incoming)) {
      const seasonIndex = Number(key)
      if (!Number.isSafeInteger(seasonIndex) || seasonIndex < CLASSIC_CUP_MIN_SEASON) return '经典国家队杯战绩赛季无效'
      const known = server?.[seasonIndex]
      if (!known) return '经典国家队杯战绩由服务器结算，不能自行写入'
      if (!record || !Object.hasOwn(CLASSIC_FINISH_REWARDS, record.finish)) return '经典国家队杯战绩无效'
      if (CLASSIC_FINISH_RANK[record.finish] > CLASSIC_FINISH_RANK[known.finish]) return '经典国家队杯名次由服务器结算，不能自行提升'
      if (known.rewardClaimedAt === undefined && record.rewardClaimedAt !== undefined) return '经典国家队杯领奖状态由服务器结算，不能自行标记'
    }
    return undefined
  }

  /**
   * 联机 10 分钟正式赛（联赛/赛季杯）直播临场喊话（方向 2）：
   * 校验时间窗、85 分钟截止、冷却与目标球员后，把带逻辑时钟戳的喊话写入 MatchJob 并触发后台 worker
   * 高优先单场重算；SSE 广播给对战双方，直播时间线无缝顺延并与 10 分钟后公布的最终战报 100% 一致。
   */
  function applyLivePreplayedShout(
    account: Account,
    kind: unknown,
    rawTargetPlayerId?: unknown,
    rawClientRequestId?: unknown,
    excludeClient?: string,
  ): { ok: true; scheduled: true; shout: ScheduledMatchShout; liveShouts: ScheduledMatchShout[] } | { ok: false; error: string } {
    const live = liveMatchFor(account)
    if (!live || !live.liveJobId || live.context.cupId === CLASSIC_CUP_ID) return { ok: false, error: '当前没有支持喊话的正式比赛' }
    const jobId = live.liveJobId
    const input = matchQueue.readInput(jobId)
    const side = live.context.homeAway
    const liveShouts = input.liveShouts ?? []
    const clientRequestId = typeof rawClientRequestId === 'string' ? rawClientRequestId.trim() : ''
    const previous = clientRequestId && liveShouts.find((item) => item.side === side && item.clientRequestId === clientRequestId)
    if (previous) return { ok: true, scheduled: true, shout: previous, liveShouts: [...liveShouts] }
    if (!isShoutKind(kind)) return { ok: false, error: '无效的喊话类型' }
    const t = now()
    if (t >= input.kickoffAt + LEAGUE_REALTIME_MS) return { ok: false, error: '直播已结束，正在公布赛果' }
    const currentClock = leagueMatchClock(live, t)
    const teamIndex = side === 'home' ? 0 : 1
    const trace = liveTraceHeaderOf(jobId)
    const status = liveShoutStatusOf({ side, shoutHistory: trace?.header.shoutHistory[teamIndex] }, liveShouts, currentClock, LOGIC_MATCH_SECONDS)
    if (!status.canShout) return { ok: false, error: status.reason ?? '当前无法喊话' }
    let targetPlayerId: string | undefined
    if (rawTargetPlayerId !== undefined && rawTargetPlayerId !== null && String(rawTargetPlayerId).trim() !== '') {
      const raw = String(rawTargetPlayerId).trim()
      const normalized = raw.startsWith(`${side}:`) ? raw.slice(side.length + 1) : raw
      const state = trace && liveTraceMatchState(live, live.engineState as MatchState, currentClock)
      const team = state ? state.teams[teamIndex] : undefined
      if (team) {
        if (!resolveShoutTarget(team, normalized)) {
          const player = [...team.players, ...team.bench].find((item) => item.sourceId === normalized)
          if (!player) return { ok: false, error: '指定喊话的球员不在本场大名单中' }
          if (player.sentOff) return { ok: false, error: '指定喊话的球员已被红牌罚下' }
          if (player.cameOff) return { ok: false, error: '指定喊话的球员已被换下' }
          return { ok: false, error: '指定喊话的球员当前不在场上（仍在替补席）' }
        }
      } else {
        const { starters, bench } = (side === 'home' ? input.home : input.away).team.lineup
        if (!starters.some((slot) => slot.playerId === normalized) && !bench.includes(normalized)) {
          return { ok: false, error: '指定喊话的球员不在本场大名单中' }
        }
      }
      targetPlayerId = normalized
    }
    const atClock = nextLiveShoutClock(currentClock, LOGIC_MATCH_SECONDS)
    const shout: ScheduledMatchShout = {
      id: `sh-${side}-${atClock}-${liveShouts.filter((item) => item.side === side).length + 1}-${crypto.randomBytes(3).toString('hex')}`,
      side,
      kind,
      atClock,
      requestedAtClock: currentClock,
      ...(clientRequestId ? { clientRequestId } : {}),
      ...(targetPlayerId ? { targetPlayerId } : {}),
    }
    let updated: MatchJob
    try {
      updated = matchQueue.recomputeLive(jobId, (job) => {
        job.liveShouts = [...(job.liveShouts ?? []), shout]
      })
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : '无法提交直播喊话' }
    }
    const cached = liveStates.get(jobId)
    if (cached) cached.input = updated
    // 通知对阵双方的在线教练，双方直播时间线同步注入同一条带时间戳喊话。
    const coachIds = new Set<string>([account.id])
    if (updated.home.coachId) coachIds.add(updated.home.coachId)
    if (updated.away.coachId) coachIds.add(updated.away.coachId)
    for (const cid of coachIds) {
      const targetAccount = db.accounts.find((item) => item.id === cid)
      if (!targetAccount) continue
      targetAccount.revision++
      broadcast(targetAccount, cid === account.id ? excludeClient : undefined)
    }
    return { ok: true, scheduled: true, shout, liveShouts: [...(updated.liveShouts ?? [])] }
  }

  /** 对手的实时体能只存在服务器；账号存档的公开副本不能带回这些字段。零全量克隆投影，slim 模式进一步瘦身。 */
  type ProjectOptions = { lazyCup?: boolean; slim?: boolean }
  const projectedAiTeamCache = new WeakMap<AITeam, { epoch: string; slim: AITeam }>()
  function projectAiTeamCached(team: AITeam, slim: boolean, epoch: string): AITeam {
    if (!slim || memoryMonitor.isUnderPressure()) return projectAiTeam(team, slim)
    const entry = projectedAiTeamCache.get(team)
    if (entry && entry.epoch === epoch) return entry.slim
    const projected = projectAiTeam(team, true)
    projectedAiTeamCache.set(team, { epoch, slim: projected })
    return projected
  }

  const projectedCupHistoryCache = new WeakMap<SeasonCups[], Map<string, SeasonCups[]>>()
  function projectSeasonCupHistory(history: SeasonCups[], ownClubId: string | undefined): SeasonCups[] {
    const cacheKey = ownClubId ?? ''
    let byClub = projectedCupHistoryCache.get(history)
    const cached = byClub?.get(cacheKey)
    if (cached) return cached
    const isOwn = (id: string) => id === 'player' || (ownClubId !== undefined && id === ownClubId)
    const projected: SeasonCups[] = history.map((sc) => ({
      ...sc,
      cups: (sc.cups ?? []).map((cup) => ({
        ...cup,
        rounds: (cup.rounds ?? []).map((round) => ({
          ...round,
          fixtures: (round.fixtures ?? []).map((fix) => {
            const { playerStats: _ps, assisters: _a, scorers, ...rest } = fix
            return scorers?.length && (isOwn(fix.homeId) || isOwn(fix.awayId))
              ? { ...rest, scorers }
              : rest
          }),
        })),
      })),
    }))
    if (!memoryMonitor.isUnderPressure()) {
      if (!byClub) {
        byClub = new Map()
        projectedCupHistoryCache.set(history, byClub)
      }
      byClub.set(cacheKey, projected)
    }
    return projected
  }

  function chiefScoutIntelFor(account: Account) {
    return buildChiefScoutIntel(account.game, {
      ledger: currentTalentLedger() ?? sharedWorld.talentLedger,
      marketPool: market.pool,
      appearances: sharedWorld.matchBook?.appearances,
      viewerSalt: `${account.id}:${sharedWorld.seed}`,
    })
  }

  function projectGame(account: Account, options: boolean | ProjectOptions = false): GameState {
    const lazyCup = typeof options === 'boolean' ? options : options.lazyCup === true
    const slim = typeof options === 'boolean' ? false : options.slim === true
    const original = account.game
    // Keep the pool in an ongoing legacy cup match so reload can finish its simulation.
    const match = original.activeMatch
    const legacyMatch = match?.context.mode === 'cup' && !match.context.cupId?.startsWith('season-')
    const pve = lazyCup && original.pve?.cupSeason
      ? { ...original.pve, cupSeason: legacyMatch ? original.pve.cupSeason : undefined, cupSeasonDeferred: true as const }
      : original.pve
    const game: GameState = { ...original, ...(pve !== original.pve ? { pve } : {}) }
    if (lazyCup) delete game.reserveStars
    const publicTrainingGame = game as AccountTrainingGame
    delete publicTrainingGame.recycledCardIds
    delete publicTrainingGame.trainingStarts
    delete publicTrainingGame.completedTrainingRounds
    delete game.localTalents
    if (original.seasonEvents?.mutationBrawl) {
      game.seasonEvents = {
        ...original.seasonEvents,
        mutationBrawl: sanitizeMutationBrawlState(original.seasonEvents.mutationBrawl),
      }
    }
    const scoutIntel = chiefScoutIntelFor(account)
    if (scoutIntel) game.chiefScoutIntel = scoutIntel
    else delete game.chiefScoutIntel
    if (game.freeStars?.some(p => p.talentGrants?.length)) game.freeStars = game.freeStars.map(publicTalentPlayer)
    delete game.coachBond
    // Pending reports are deliberately incomplete on the wire, although GameState's
    // offline type describes the complete, server-side report.
    game.scoutReports = visibleScoutReports(original, now(), resolveSharedPlayer) as GameState['scoutReports']
    if (original.youth) game.youth = { ...original.youth, ...publicYouthScouting(original.youth) }
    game.scoutExpeditions = visibleScoutExpeditions(original, now(), resolveSharedPlayer) as GameState['scoutExpeditions']
    if (original.transferOffers?.length) {
      game.transferOffers = original.transferOffers.map(({ aiMaxWillingness: _omit, aiFeeLimit: _limit, ...rest }) => rest)
    }
    const cacheEpoch = `${original.namesVersion ?? 0}:${original.traitsVersion ?? 0}:${original.attrsVersion ?? 0}:${sharedTeamsPublicVersion}`
    game.aiTeams = original.aiTeams.map((team) => projectAiTeamCached(team, slim, cacheEpoch))
    if (slim) {
      const ownClubId = ownedClubId(account)
      game.matchHistory = original.matchHistory.map((record) => slimMatchRecord(record, ownClubId))
      game.challengeHistory = original.challengeHistory.map((record) => slimMatchRecord(record, ownClubId))
      if (original.world) {
        const ownDivId = original.season.divisionId ?? original.world.playerDivisionId
        game.world = {
          ...original.world,
          divisions: original.world.divisions.map((division) =>
            division.divisionId === ownDivId
              ? { ...division, fixtures: [], fixturesFromSeason: true as const }
              : division,
          ),
          ...(original.world.seasonCupHistory?.length
            ? { seasonCupHistory: projectSeasonCupHistory(original.world.seasonCupHistory, ownClubId) }
            : {}),
        }
      }
    } else {
      hydrateAccountGameForFullResponse(account, game)
    }
    // 直播回放只放在下发的副本里，不写回账号存档。
    if (!game.activeMatch) {
      const live = liveMatchFor(account)
      if (live) game.activeMatch = live
    }
    return game
  }

  function fastSectionTokens(account: Account, slim: boolean): { worldRef?: object; worldToken?: string } {
    const sync = syncOf(account)
    if (account.game.world && account.game.shared && !account.game.activeMatch?.context.isLeague && sync.worldVer === sharedWorldVersion && sync.fixturesVer === sharedWorldVersion && sync.marketVer === market.version) {
      return {
        worldRef: account.game.world,
        worldToken: `w:${sharedWorldVersion}:${market.version}:${account.game.season.round}:${account.game.season.finished ? 1 : 0}:${account.game.clubName}:${slim ? 1 : 0}:${account.game.world.seasonIndex}`,
      }
    }
    return {}
  }

  /** 开球那一刻把直播推给在线的教练（存档本身没有变化，不会触发普通的状态推送）。 */
  const liveAnnounced = new Set<string>()
  function announceLiveMatches(): void {
    const t = now()
    if (!inLiveWindow(t) && !sharedWorld.classicCup?.kickoffs.some(at => t >= at && t < at + CUP_LIVE_WINDOW_MS)) {
      if (memoryMonitor.isUnderPressure()) {
        if (liveStates.size > 0) liveStates.clear()
        if (liveTraceHeaders.size > 0) liveTraceHeaders.clear()
      }
      return
    }
    for (const key of liveAnnounced) if (Number(key.split('@')[1]) + 60 * 60_000 <= t) liveAnnounced.delete(key)
    for (const account of db.accounts) {
      if (!clients.has(account.id)) continue
      const live = liveMatchFor(account)
      if (!live) continue
      const key = `${account.id}@${live.startedAt}`
      if (liveAnnounced.has(key)) continue
      liveAnnounced.add(key)
      broadcast(account)
    }
  }

  // serverTime：客户端在应用存档（含直播回放）之前先对准服务器时钟，本机时钟不准也不会把回放放到错的时刻。
  function broadcast(account: Account, source?: string): void {
    if (pendingAccountCommits.has(account.id)) return
    const group = clients.get(account.id)
    if (!group || group.size === 0) return
    for (const client of group) {
      if (client.closed || client.sink.isClosed()) continue
      // 保存方本地已经是最新状态；回推完整存档只会让页面卡住，但需要同步其增量基线，
      // 并对增量连接发送极简 state-sync 推进浏览器 EventSource 的 Last-Event-ID，
      // 避免手机端 SSE 断线重连时因停在旧版本而被下发整档快照。
      if (source && client.id === source) {
        if (client.delta) {
          enqueueClientTask(client, () => {
            if (client.closed || client.sink.isClosed() || pendingAccountCommits.has(account.id)) return
            const rev = account.revision
            const projected = projectGame(account, { lazyCup: client.lazyCup, slim: client.slim })
            client.lastDigest = digestGameSections(projected, fastSectionTokens(account, client.slim))
            if (client.lastRevision === rev) return
            client.lastRevision = rev
            client.sink.writeRaw(`id: ${rev}\ndata: ${JSON.stringify({ type: 'state-sync', revision: rev, source, serverTime: now(), ...buildTokenField() })}\n\n`)
          })
        }
        continue
      }
      if (client.pendingBroadcast) {
        client.pendingBroadcast = { source }
        continue
      }
      client.pendingBroadcast = { source }
      enqueueClientTask(client, async () => {
        const pending = client.pendingBroadcast
        client.pendingBroadcast = null
        if (!pending || client.closed || client.sink.isClosed()) return
        const projected = projectGame(account, { lazyCup: client.lazyCup, slim: client.slim })
        const coaches = clubCoaches()
        const serverTime = now()
        const rev = account.revision
        const sourceField = pending.source ? { source: pending.source } : {}
        const buildField = buildTokenField()

        if (client.delta && client.lastDigest) {
          const nextDigest = digestGameSections(projected, fastSectionTokens(account, client.slim))
          const delta = buildGameDelta(client.lastDigest, projected, nextDigest)
          const baseRevision = client.lastRevision
          if (!delta.changed) {
            client.lastRevision = rev
            client.lastDigest = nextDigest
            client.sink.writeRaw(`id: ${rev}\ndata: ${JSON.stringify({ type: 'state-sync', revision: rev, clubCoaches: coaches, serverTime, ...buildField, ...sourceField })}\n\n`)
            return
          }
          if (delta.heavy && memoryMonitor.isUnderPressure()) {
            client.lastDigest = null
            client.lastRevision = rev
            client.sink.writeRaw(`id: ${rev}\ndata: ${JSON.stringify({ type: 'state-stale', revision: rev, clubCoaches: coaches, serverTime, ...buildField, ...sourceField })}\n\n`)
            return
          }
          client.lastRevision = rev
          client.lastDigest = nextDigest
          await client.sink.writeEventAsync(
            rev,
            {
              type: 'state-patch',
              baseRevision,
              revision: rev,
              clubCoaches: coaches,
              serverTime,
              patch: delta.patch,
              ...(delta.prepend ? { prepend: delta.prepend } : {}),
              ...(delta.remove ? { remove: delta.remove } : {}),
              ...buildField,
              ...sourceField,
            },
            memoryMonitor.isUnderPressure,
          )
          return
        }

        if (client.delta && memoryMonitor.isUnderPressure()) {
          client.lastDigest = null
          client.lastRevision = rev
          client.sink.writeRaw(`id: ${rev}\ndata: ${JSON.stringify({ type: 'state-stale', revision: rev, clubCoaches: coaches, serverTime, ...buildField, ...sourceField })}\n\n`)
          return
        }

        if (client.delta) {
          client.lastDigest = digestGameSections(projected, fastSectionTokens(account, client.slim))
          client.lastRevision = rev
        }
        await client.sink.writeEventAsync(
          rev,
          { type: 'state', revision: rev, clubCoaches: coaches, serverTime, game: projected, ...buildField, ...sourceField },
          memoryMonitor.isUnderPressure,
        )
      })
    }
  }

  /**
   * 超过 3 天未上线的玩家球队：每轮由 AI 自动打理阵容、财政与培养——
   * 1. 若存在欠薪或 FFP 欠税且余额足够，优先清缴欠款（还 FFP 税时至少预留 1 轮基础周薪）；
   * 2. 开启 FFP 时先智能压帽合规，再在工资帽预算内优先给首发/替补装上最高合规 CA 卡（绝不爆帽、绝不删卡）；未开 FFP 时装库存最高 CA 卡；
   * 3. 修复不合法的首发阵容；
   * 4. 用球队自有训练精力代练 1 名球员，练出更高 CA 新卡先入库，再按 FFP 合规规则决定是否换装（不花资金、不卖球员）。
   */
  function runAITakeoverUpkeep(account: Account): boolean {
    if (!isAccountAITakeover(account) || account.game.activeMatch) return false
    const key = `${account.game.season.index}:${account.game.season.round}`
    if (account.aiTakeoverKey === key) return false
    account.aiTakeoverKey = key
    const game = account.game
    const economy = economyOf(game)
    let changed = true
    ensureCards(game)

    // 1. 有钱先还欠薪与 FFP 欠税，避免满意度暴跌和罢工
    if ((economy.wageArrears ?? 0) > 0 && availableClubOperatingFunds(game) >= (economy.wageArrears ?? 0)) {
      if (payWageArrears(game).ok) changed = true
    }
    const ffpArrears = economy.ffpTaxArrears ?? 0
    if (ffpArrears > 0) {
      const reserveWage = worldWageBill(game)
      if (economy.balance >= ffpArrears + reserveWage) {
        if (payFfpTaxArrears(game).ok) changed = true
      }
    }

    const seasonIndex = game.world?.seasonIndex ?? game.season.index
    const tier = game.season?.tier ?? 'division2'
    const clubId = game.world?.clubs.find((c) => c.id === 'player')?.squadKey ?? 'player'
    const ffpOn = isFfpActive(seasonIndex, tier)

    const equipTakeoverCards = () => {
      if (!ffpOn) {
        for (const player of game.roster) {
          const gk = player.positions.GK > 0
          let bestId: string | null = null
          let bestCa = caOf(player.attrs, gk) + 0.5
          for (const card of playerCards(game, player.id)) {
            const cardCa = caOf(card.attrs, gk)
            if (cardCa > bestCa) {
              bestCa = cardCa
              bestId = card.id
            }
          }
          if (bestId && equipCard(game, player.id, bestId).ok) changed = true
        }
        return
      }
      // 开启 FFP：先压回 0 档红线，再在余量内按 首发 -> 替补 -> 其余 的顺序贪心升级最高合规卡。
      const opt = autoOptimizeFfpCards(game)
      if (opt.changed > 0) changed = true
      const round = ffpPlanningRound(game)
      const evalCap = () => evaluateClubFfp({
        players: game.roster,
        tier,
        seasonIndex,
        round,
        clubId,
        accountId: account.id,
        ffp: game.ffp,
        lineup: game.lineup,
      })
      const baseEval = evalCap()
      if (baseEval.totalCapHit >= baseEval.capLimit) return
      const sSet = new Set(game.lineup.starters.map((item) => item.playerId))
      const bSet = new Set(game.lineup.bench)
      const ordered = [...game.roster].sort((a, b) => {
        const pOf = (p: Player) => (sSet.has(p.id) ? 2 : bSet.has(p.id) ? 1 : 0)
        return pOf(b) - pOf(a) || caOf(b.attrs, b.positions.GK > 0) - caOf(a.attrs, a.positions.GK > 0)
      })
      for (const player of ordered) {
        const gk = player.positions.GK > 0
        const curCa = caOf(player.attrs, gk)
        const prevCardId = player.equippedCardId
        const candidates = playerCards(game, player.id)
          .filter((card) => caOf(card.attrs, gk) > curCa + 0.5)
          .sort((a, b) => caOf(b.attrs, gk) - caOf(a.attrs, gk))
        for (const card of candidates) {
          if (!equipCard(game, player.id, card.id).ok) continue
          const after = evalCap()
          if (after.totalCapHit <= after.capLimit) {
            changed = true
            break
          }
          if (prevCardId) equipCard(game, player.id, prevCardId)
        }
      }
    }

    const repaired = repairLineup(game.roster, game.lineup)
    if (repaired.changed) {
      game.lineup = repaired.lineup
      changed = true
    }
    equipTakeoverCards()
    settleSquadEnergy(game, now())
    const starterSet = new Set(game.lineup.starters.map((item) => item.playerId))
    const benchSet = new Set(game.lineup.bench)
    const eligible = game.roster.filter((player) => {
      if (isYouthTrainee(player)) return false
      const running = game.training?.[player.id]
      if (running && !running.completed) return false
      return (player.energy ?? 100) >= TRAINING_ENERGY_COST
    })
    if (eligible.length > 0) {
      const ranked = [...eligible].sort((a, b) => {
        const tierOf = (p: Player) => (starterSet.has(p.id) ? 2 : benchSet.has(p.id) ? 1 : 0)
        const tierDiff = tierOf(b) - tierOf(a)
        if (tierDiff !== 0) return tierDiff
        const verDiff = (a.version ?? 0) - (b.version ?? 0)
        if (verDiff !== 0) return verDiff
        return caOf(b.baseAttrs ?? b.attrs, b.positions.GK > 0) - caOf(a.baseAttrs ?? a.attrs, a.positions.GK > 0)
      })
      const target = ranked[(Math.max(1, game.season.round) - 1) % Math.min(ranked.length, 11)] ?? ranked[0]
      target.energy = Math.max(0, (target.energy ?? 100) - TRAINING_ENERGY_COST)
      const seed = splitSeed(sharedWorld.seed, `ai-takeover-train-${account.id}-${game.season.index}-${game.season.round}-${target.id}`)
      const session = simulateAITrainingSession(target, seed, economy, game.season.index, clubCeilingBonus(game), game.roster, undefined, legendCoachClubId(game))
      const gk = target.positions.GK > 0
      if (caOf(session.candidate.attrs, gk) > caOf(target.attrs, gk) + 0.5) {
        addTrainedCard(game, session)
        equipTakeoverCards()
      }
      changed = true
    }
    return changed
  }

  function advanceAccount(account: Account, background = false, getBoardRatings?: () => Readonly<Record<string, number>>): boolean {
    try {
      if (!account.game) return false
      durableRevisionOf(account)
      const sync = syncOf(account)
      const needsMigration = sync.migratedGame !== account.game
      // 7 人制存档迁移到 11 人制（只在还有旧阵型时动手）。
      const elevenUpgraded = needsMigration ? upgradeElevenASide(account.game) : false
      const numbersRepaired = needsMigration && ensureClubShirtNumbers(account.game)
      // 联机账号的世界、电脑球队和自由市场由服务器维护：打上标记，本地的单机逻辑就不会另算一份。
      const markedShared = !account.game.shared
      if (markedShared) account.game.shared = true
      const signaturesAdded = needsMigration ? upgradeLegacySignatures(account.game) : false
      const cardsAdded = ensureCards(account.game)
      const satisfactionAdded = ensureSatisfaction(account.game)
      const strikeSynced = (() => {
        if (isVacantSeat(account.id)) return false
        let updated = enforceRelationshipStrikeStatus(account.game)
        const strikeIds = relationshipStrikeIds(account.game)
        if (strikeIds.length > 0 && !account.game.season.finished) {
          let listedAny = false
          for (const pid of strikeIds) {
            if (market.auctions.some((item) => item.playerId === pid)) continue
            const player = account.game.roster.find((item) => item.id === pid)
            if (!player) continue
            const price = forcedStrikeListingPrice(player, valuationSeasonOf(account.game))
            if (!(price > 0)) continue
            const res = createPlayerListing(market, account.game, account.id, pid, price, now(), { forcedByStrike: true })
            if (res.ok) {
              listedAny = true
              updated = true
            }
          }
          if (listedAny) {
            persistMarket()
            broadcastMarket()
          }
        }
        return updated
      })()
      const setPieceRoutinesAdded = ensureSetPieceRoutines(account.game.lineup)
      const peakBaseRepaired = needsMigration ? repairPeakRewardBaseAttrs(account.game.roster, account.game) : false
      const ceilingBreakRepaired = needsMigration ? reconcileCeilingBreakCards(account.game) : false
      if (sharedWorld.world.seasonCupMode === 1 && account.game.world && !Object.isFrozen(account.game.world) && account.game.world.seasonCupMode !== 1) {
        account.game.world.seasonCupMode = 1
      }
      const pveAdded = ensurePve(account.game, cupOpeningTeams())
      const achResult = ensureAchievements(account.game, now())
      // 历史问题的一次性资金补偿：只发给既有活跃账号（空缺托管席没有教练），账本幂等。
      const compensationMoney = isVacantSeat(account.id)
        ? 0
        : grantBoardBugCompensation(account.game, account.createdAt, now())
          + grantLiveMatchBugCompensation(account.game, account.createdAt, now())
      const boardMultiplierWaived = waiveBoardBudgetMultiplierPenalty(account.game)
      const boardTrustProcessed = restoreBoardTrustAfterBug(account.game, now())
      const boardHandoverRestored = restoreMissedBoardTrustAfterHandover(account.game, now())
      const renewalWageRecal = isVacantSeat(account.id)
        ? { processed: false, adjusted: 0 }
        : recalibrateLegacyRenewalWages(account.game, now())
      const needLegacyPlayerMigration = needsMigration && (
        account.game.namesVersion !== NAMES_VERSION
        || account.game.traitsVersion !== TRAITS_VERSION
        || account.game.attrsVersion !== ATTRS_VERSION
      )
      if (needLegacyPlayerMigration) {
        if (account.game.aiTeams?.some((team) => team && Object.isFrozen(team))) {
          account.game.aiTeams = account.game.aiTeams.map((team) => team && Object.isFrozen(team) ? structuredClone(team) : team)
        }
        if (account.game.reserveStars && Object.isFrozen(account.game.reserveStars)) {
          account.game.reserveStars = structuredClone(account.game.reserveStars)
        }
      }
      const namesUpgraded = needsMigration ? upgradeNames(account.game) : false
      const traitsUpgraded = needsMigration ? upgradeStarTraits(account.game) : false
      const attrsUpgraded = needsMigration ? upgradeBurstAttr(account.game) : false
      if (needsMigration) {
        if (account.game.shared && account.game.reserveStars !== frozenSharedReserveStars()) {
          account.game.reserveStars = frozenSharedReserveStars()
        }
        sync.migratedGame = account.game
      }
      const hadMissingEnergyAt = account.game.roster.some((player) => player.energyAt === undefined)
      const sharedTeamsChanged = pullSharedTeams(account)
      const sharedFixturesChanged = pullSharedFixtures(account)
      const sharedWorldChanged = pullSharedWorld(account)
      const publishedMatches = syncPublishedMatches(account)
      const classicChanged = syncClassicCupRecords(account)
      const seasonShopAwarded = account.game.season.finished && account.game.economy?.prizeSeason === account.game.season.index
        ? awardSeasonShopPoints(account.game) > 0
        : false
      const boardLocked = syncBoardLockState(account.game)
      const bountyBefore = `${account.game.sponsorBounty?.lastOfferedRound ?? ''}:${account.game.sponsorBounty?.offers?.map(o => o.id).join(',') ?? ''}`
      ensureSponsorBountyOffers(account.game)
      const bountyChanged = `${account.game.sponsorBounty?.lastOfferedRound ?? ''}:${account.game.sponsorBounty?.offers?.map(o => o.id).join(',') ?? ''}` !== bountyBefore
      ensureStaffMarket(account.game)
      const boardPreviewed = account.game.season.finished
        ? refreshOffseasonBoardPreview(account.game, ownedClubId(account), sharedWorld.teams, getBoardRatings ? getBoardRatings() : boardRatingsByClubId())
        : false
      const youthAttrsRepaired = repairLegacyYouthAttributes(account.game)
      const needsLegacyYouthOrigin = (account.game.roster ?? []).some((p) => p?.youthOrigin && p.youthOrigin.promotedAt !== undefined && !p.youthOrigin.aiIntake && !p.youthOrigin.development)
        || (account.game.freeStars ?? []).some((p) => p?.youthOrigin && p.youthOrigin.promotedAt !== undefined && !p.youthOrigin.aiIntake && !p.youthOrigin.development)
      const youthChanged = settleYouth(
        account.game,
        now(),
        needsLegacyYouthOrigin ? { originSources: sharedYouthOriginSources() } : undefined,
      ) || youthAttrsRepaired
      // 体能与训练精力均由服务器按实时时间自动结算，避免联机球员停留在低精力无法开启培养。
      const rested = settleAccountConditions(account)
      const energySettled = settleSquadEnergy(account.game, now(), 1)
      const positionComplexSettled = settlePositionComplex(account.game.economy, now()).completed
      const settledTickets = settlePlayerPredictionTickets(account.game, sharedWorld.predictions ?? [], now())
      for (const ticket of settledTickets) {
        if (!ticket.settled?.perfectSweep) continue
        const at = now()
        appendPublicChat({
          id: chatId(at), at, accountId: CHAT_ASSISTANT_ID, username: CHAT_ASSISTANT_NAME,
          clubId: '', clubName: CHAT_ASSISTANT_NAME, clubColor: '#2684c7',
          text: `恭喜${account.game.clubName}在 ${ticket.dateKey} 的赛事预测中六项全中，达成「绿茵预言家」！`,
        })
      }
      const talentChanged = syncTalentGrants(sharedWorld.talentLedger, account.game.roster)
      const talentNews = deliverTalentNews(account.game, sharedWorld.talentLedger)
      let durableChanged = achResult.changed
        || bountyChanged
        || talentNews
        || talentChanged
        || positionComplexSettled
        || settledTickets.length > 0
        || compensationMoney > 0
        || boardMultiplierWaived
        || boardTrustProcessed
        || boardHandoverRestored
        || renewalWageRecal.processed
        || youthChanged
        || seasonShopAwarded
        || boardLocked
        || boardPreviewed
        || markedShared
        || elevenUpgraded
        || numbersRepaired
        || signaturesAdded
        || cardsAdded
        || satisfactionAdded
        || strikeSynced
        || setPieceRoutinesAdded
        || peakBaseRepaired
        || ceilingBreakRepaired
        || pveAdded
        || namesUpgraded
        || traitsUpgraded
        || attrsUpgraded
        || publishedMatches.changed
        || classicChanged
        || (hadMissingEnergyAt && energySettled)
        || absorbInto(account)
      const ephemeralChanged = sharedTeamsChanged || sharedFixturesChanged || sharedWorldChanged || rested || energySettled
      const economyAdded = account.game.economy == null || account.game.economy.fans === undefined
      economyOf(account.game)
      const progressingLeague = !!account.game.activeMatch?.context.isLeague
      // 新联赛只消费全服已经发布的结果，注册 / 登录 / 保存都不能触发本账号单独模拟。
      const changed = progressingLeague ? advanceLeagueRealtime(account.game, now()) : false
      if (changed || economyAdded) durableChanged = true
      // 补算里卖给 NPC 或合同到期的球员，这一步进市场。
      if (absorbInto(account)) durableChanged = true
      // 报价：过期的按拒绝处理，买方名额耗尽/阵容满/资金不足或已由玩家接管的自动撤回；每轮各无主 AI 球队按缺位和可用资金独立报价。
      const pendingOfferList = pendingOffers(account.game)
      if (pendingOfferList.length > 0) {
        const offerClubIds = [...new Set(pendingOfferList.map((offer) => offer.clubId))]
        const offerClubs = sharedMarketClubs(offerClubIds, account, true, false)
        if (expireOffers(account.game, now(), { clubs: offerClubs, season: serverSeason(), round: worldRound() })) durableChanged = true
      }
      const offerKey = `${account.game.season.index}:${account.game.season.round}`
      if (account.offerKey !== offerKey) {
        // 连续离线满 24 小时先不消耗当轮 offerKey；重新上线后仍可按正常规则生成当轮报价。
        if (!aiOffersPausedForOffline(isAccountOnlineNow(account), account.lastOnlineAt, account.createdAt, now())) {
          account.offerKey = offerKey
          const at = now()
          if (generateAIOffers({ game: account.game, clubs: sharedMarketClubs(undefined, at), season: serverSeason(), round: settledWorldRound(), now: at, seed: splitSeed(sharedWorld.seed, `offers-${account.id}`), superAiTargets: superAiDirector.targets() })) durableChanged = true
        }
      }
      if (runAITakeoverUpkeep(account)) durableChanged = true
      if (!durableChanged && !ephemeralChanged) return false
      publishClub(account)
      // 补算 / 自动结算会改动本地那份对手名单（体能、伤病）：同一次推进里就换回共享名册，
      // 免得下一次请求再同步一次、版本号又涨，客户端随后的保存被当成冲突。
      const teamsRefreshed = pullSharedTeams(account)
      const fixturesRefreshed = pullSharedFixtures(account)
      const worldRefreshed = pullSharedWorld(account)
      if (durableChanged) {
        account.revision++
        durableRevision.set(account, account.revision)
        if (youthChanged) markYouthChanged(account)
        // 奖励或补偿入账后，旧客户端必须先同步到最新存档。
        if (publishedMatches.rewardChanged || seasonShopAwarded || achResult.backfilledMoney > 0 || compensationMoney > 0 || boardMultiplierWaived || boardTrustProcessed || boardHandoverRestored || renewalWageRecal.adjusted > 0 || youthAttrsRepaired) account.lastUserRevision = account.revision
        // lastUserRevision 通常只记录“玩家自己保存”的版本；AI / 共享世界 / 自动结算的改动不算，
        // 否则这些服务端变化会把玩家的下一次保存判成冲突。
        account.updatedAt = now()
        persistAccount(account)
        broadcast(account)
      } else if (!background || clients.has(account.id)) {
        // 仅由共享世界投影或按时间确定性结算（体能/精力）引起的变化不落盘 accounts SQLite，
        // 避免离线账号在后台 tick 中被无谓扇出重写；若有在线连接或当前请求触发，则推进内存版本并推送。
        account.revision++
        ephemeralRevisionDirty.add(account.id)
        if (sharedTeamsChanged || sharedFixturesChanged || sharedWorldChanged || teamsRefreshed || fixturesRefreshed || worldRefreshed) {
          projectionRevision.set(account, account.revision)
        }
        broadcast(account)
      }
      return true
    } catch (error) {
      console.error(`advanceAccount failed for ${account.username}`, error)
      return false
    }
  }

  /** 全服比赛日长度（测试里可能缩短）；体能每个游戏日的六分之一结算一次。 */
  const sharedGameDayMs = (): number => sharedWorld.world.divisions[0]?.gameDayMs ?? GAME_DAY_MS

  /** 接管球队的一线队体能结算到现在；没有上过全服比赛的人从现在开始记。 */
  function settleAccountConditions(account: Account): boolean {
    const clubId = ownedClubId(account)
    if (!clubId || account.game.world?.clubs.find((club) => club.id === 'player')?.squadKey !== clubId) return false
    const book = sharedWorld.matchBook!
    const recMult = conditioningRecoveryMultiplier(account.game.economy?.positionComplex, serverSeason())
    let changed = false
    for (const player of account.game.roster) if (settleCondition(player, now(), sharedGameDayMs(), book.conditionAt[player.id], recMult)) changed = true
    return changed
  }

  /** 无主 AI 球队的体能结算到现在（有教练的球队走账号，见 settleAccountConditions）。 */
  function settleSharedConditions(): void {
    const book = sharedWorld.matchBook!
    const seasonIdx = serverSeason()
    const changedClubIds: string[] = []
    for (const [clubId, team] of Object.entries(sharedWorld.teams ?? {})) {
      if (sharedWorld.owners[clubId]) continue
      const recMult = conditioningRecoveryMultiplier(sharedWorld.aiClubs?.[clubId]?.economy?.positionComplex, seasonIdx)
      let clubChanged = false
      for (const player of team.players) if (settleCondition(player, now(), sharedGameDayMs(), book.conditionAt[player.id], recMult)) clubChanged = true
      if (clubChanged) changedClubIds.push(clubId)
    }
    // 无主 AI 的隐藏体能变化可按时钟确定性重算，低优先级增量落盘，仅更新变动的 AI 球队分节。
    if (changedClubIds.length) persistWorld({ world: false, teams: false, matchBook: false, lowPriority: true, incremental: true, teamIds: changedClubIds })
  }

  /** 同步全服公开赛果；仿真只在后台队列子进程中运行，和是否有人在线无关。 */
  function advanceAllMatches(): void {
    withDeferredWorldPersist(() => {
      advanceSharedWorld()
      settleSharedConditions()
      let sharedBoardRatings: Readonly<Record<string, number>> | undefined
      const getBoardRatings = () => (sharedBoardRatings ??= boardRatingsByClubId())
      for (const account of db.accounts) advanceAccount(account, true, getBoardRatings)
    })
  }

  /** 最近一次全服换季的时间，用来让“开始下一赛季”请求在自动换季后保持幂等。 */
  let lastRollAt = -Infinity

  function initialClubName(club: WorldClub): string | undefined {
    return club.initialName ?? WORLD_CLUB_DEFS.find(item => item.id === club.id)?.name
      ?? (club.enName && expandedNames.get(club.enName))
  }
  // 扩区名按当时可用的名字抽取，不能只按队号倒推。旧版改名不改 enName。
  const expandedNames = new Map(pickExpandedZoneClubs(3, new Set(), Infinity).map(([name, en]) => [en, name]))

  function releaseIdleCoach(account: Account, clubId: string, at = now()): boolean {
    if (isVacantSeat(account.id) || isProtectedAccount(account) || isAccountOnlineNow(account)) return false
    const lastOnline = account.lastOnlineAt ?? account.createdAt
    if (at - lastOnline < IDLE_COACH_RELEASE_MS) return false
    const club = sharedWorld.world.clubs.find(item => item.id === clubId)
    if (!club) return false
    const originalName = initialClubName(club)
    const name = originalName && !sharedWorld.world.clubs.some(other => other.id !== clubId && other.name === originalName)
      ? originalName
      : club.name
    const id = vacantSeatId(clubId)
    const seat: Account = { id, username: id, salt: '', passwordHash: '', game: { ...account.game, clubName: name },
      revision: account.revision, lastUserRevision: account.lastUserRevision, appliedMatchIds: account.appliedMatchIds,
      offerKey: account.offerKey, aiTakeoverKey: account.aiTakeoverKey, createdAt: account.createdAt, updatedAt: at }
    accountStore.replaceHolder(account, seat, clubId, name)
    accountSync.delete(account)
    sharedWorld.owners[clubId] = id
    invalidateRegistrationClubsCache()
    club.name = name
    if (sharedWorld.teams?.[clubId]) sharedWorld.teams[clubId].name = name
    const openingTeam = sharedWorld.cupOpening?.teams[clubId]
    if (openingTeam) {
      sharedWorld.cupOpening!.teams[clubId] = Object.freeze({ ...openingTeam, name })
      cachedCupOpening = null
    }
    return true
  }

  /** 清理连续 7 天未上线的教练账号：有球队者交接为空缺托管席（保留球队进度并恢复原名），无球队孤儿账号直接删除；保留名单内用户永不清理。 */
  function sweepIdleCoaches(at = now()): number {
    let released = 0
    let worldDirty = false
    let pollChanged = false
    for (const account of [...db.accounts]) {
      if (isVacantSeat(account.id) || isProtectedAccount(account) || isAccountOnlineNow(account)) continue
      const lastOnline = account.lastOnlineAt ?? account.createdAt
      if (at - lastOnline < IDLE_COACH_RELEASE_MS) continue
      const clubId = ownedClubId(account)
      if (clubId && sharedWorld.world.clubs.some(item => item.id === clubId)) {
        try {
          if (releaseIdleCoach(account, clubId, at)) {
            if (pollVotes.delete(account.id)) pollChanged = true
            released++
            worldDirty = true
          }
        } catch (error) {
          console.error(`闲置教练交接失败 (${account.username} / ${clubId})`, error)
        }
      } else {
        try {
          accountStore.deleteAccount(account)
          if (pollVotes.delete(account.id)) pollChanged = true
          accountSync.delete(account)
          released++
        } catch (error) {
          console.error(`闲置孤儿账号清理失败 (${account.username})`, error)
        }
      }
    }
    if (pollChanged) {
      pollVersion++
      broadcastPollSummary()
    }
    if (worldDirty) {
      try { persistWorld({ world: true, teams: true, immediate: true }) }
      catch (error) { console.error('交接已记入 SQLite，世界归属将在重启时恢复', error) }
    }
    if (released > 0) console.info(`已自动清理 ${released} 名连续 7 天未上线的教练账号`)
    return released
  }

  let lastIdleSweepAt = -Infinity
  function autoSweepIdleCoaches(): void {
    const t = now()
    if (t - lastIdleSweepAt < IDLE_SWEEP_INTERVAL_MS) return
    lastIdleSweepAt = t
    sweepIdleCoaches(t)
  }

  /** 仅复制换季代表账号所需的最小可变切片，避免把历史战报/球员卡/PvE 冻结池整份深拷贝。 */
  function cloneRepresentativeForSeasonRoll(source: GameState): GameState {
    return {
      ...source,
      roster: structuredClone(source.roster),
      lineup: structuredClone(source.lineup),
      economy: source.economy ? structuredClone(source.economy) : undefined,
      board: source.board ? structuredClone(source.board) : undefined,
      shop: source.shop ? structuredClone(source.shop) : undefined,
      attrBreakthroughBooks: source.attrBreakthroughBooks ? { ...source.attrBreakthroughBooks } : undefined,
      achievements: source.achievements ? structuredClone(source.achievements) : undefined,
      injuries: source.injuries ? { ...source.injuries } : undefined,
      market: source.market ? structuredClone(source.market) : undefined,
      satisfaction: source.satisfaction ? structuredClone(source.satisfaction) : undefined,
      satisfactionSeq: source.satisfactionSeq,
      freeStars: [],
      reserveStars: [],
      aiTeams: [],
      aiClubs: undefined,
      seasonHistory: [],
      matchHistory: [],
      challengeHistory: [],
      cards: [],
      training: {},
      candidates: {},
      pve: undefined,
      scoutReports: undefined,
      transferOffers: undefined,
      chemistry: undefined,
      youth: undefined,
      appearances: undefined,
      autoSubs: undefined,
      activeMatch: undefined,
    }
  }

  function clonePveForSeasonRoll(pve: GameState['pve']): GameState['pve'] {
    if (!pve) return undefined
    const { cupSeason, ...rest } = pve
    const cloned: NonNullable<GameState['pve']> = structuredClone(rest)
    if (cupSeason) {
      // 保留冻结杯赛球队的共享只读引用，绝不拆散 sharedCupPool 为 57×28 份重复副本。
      cloned.cupSeason = {
        ...cupSeason,
        fields: structuredClone(cupSeason.fields),
        worldTeams: { ...cupSeason.worldTeams },
      }
    }
    return cloned
  }

  /** 换季草稿仅深拷贝会被换季修改的字段；战报、球员卡、训练与只读杯赛池继续复用原引用，失败仍完全可回滚。 */
  function cloneGameForSeasonRoll(source: GameState): GameState {
    return {
      ...source,
      roster: structuredClone(source.roster),
      lineup: structuredClone(source.lineup),
      freeStars: structuredClone(source.freeStars),
      seasonHistory: source.seasonHistory ? [...source.seasonHistory] : undefined,
      economy: source.economy ? structuredClone(source.economy) : undefined,
      board: source.board ? structuredClone(source.board) : undefined,
      shop: source.shop ? structuredClone(source.shop) : undefined,
      attrBreakthroughBooks: source.attrBreakthroughBooks ? { ...source.attrBreakthroughBooks } : undefined,
      achievements: source.achievements ? structuredClone(source.achievements) : undefined,
      injuries: source.injuries ? { ...source.injuries } : undefined,
      market: source.market ? structuredClone(source.market) : undefined,
      legendBooks: source.legendBooks ? structuredClone(source.legendBooks) : undefined,
      satisfaction: source.satisfaction ? structuredClone(source.satisfaction) : undefined,
      satisfactionSeq: source.satisfactionSeq,
      pve: clonePveForSeasonRoll(source.pve),
    }
  }

  /** 全服赛季一次性结算：先在副本中算完升降级和所有教练的阵容，再一起发布。 */
  function rollSharedSeason(force = false): { ok: boolean; error?: string } {
    const old = sharedWorld.world
    // 即使强制请求换季，也不能绕过任务队列临时生成未结算的比分。
    if (!old.divisions.every((division) => division.fixtures.every((fixture) => fixture.played))) return { ok: false, error: '全服本赛季仍有比赛未完成' }
    if (old.seasonCups?.cups.some(cup => !cup.championId)) return { ok: false, error: '全服赛季杯赛仍有比赛未完成' }
    const classic = isSeasonEventModeEnabled('classic', old.seasonIndex) ? sharedWorld.classicCup : undefined
    if (classic?.seasonIndex === old.seasonIndex && classic.tables?.some(table => !table.championId)) return { ok: false, error: '经典国家队杯仍有比赛未完成' }
    const managed = db.accounts.flatMap((account) => {
      const clubId = ownedClubId(account)
      return clubId && account.game.world?.clubs.some((club) => club.id === 'player' && club.squadKey === clubId) ? [{ account, clubId }] : []
    })
    if (managed.some(({ account }) => account.game.activeMatch?.context.isLeague)) return { ok: false, error: '有教练的联赛比赛仍在进行' }
    try {
      // 手动、Agent 和自动换季共用此屏障：包括离线教练的最后一轮联赛/杯赛奖励。
      for (const { account } of managed) {
        if (account.game.season.index !== old.seasonIndex) continue
        pullSharedFixtures(account)
        const settled = syncPublishedMatches(account)
        const classicSettled = syncClassicCupRecords(account)
        if (settled.changed || classicSettled) persistAccount(account)
      }
      // 换季前先同步全部无主 AI 现役真实球星到 old.clubs[].starPlayerIds，确保当季购入的球星在换季滚动中完整留存。
      reconcileWorldStars({
        world: old,
        teams: sharedWorld.teams,
        humanRosters: managed.map(({ account }) => account.game.roster),
        marketPool: market.pool,
        reserveStars: sharedWorld.reserveStars ?? [],
        owners: sharedWorld.owners,
        recoverMissing: false,
      })
      const sample = managed.find(({ account }) => account.game.season.index === old.seasonIndex)
      const representativeId = sample?.clubId ?? old.clubs.find((club) => club.tier === 'division2')!.id
      let representative: GameState | null = sample
        ? cloneRepresentativeForSeasonRoll(sample.account.game)
        : createWorldGameFromWorld(old, representativeId, sharedWorld.seed, old.seasonStartedAt, [], [])
      representative.world = worldForClub(old, representativeId)
      representative.season = representative.world.divisions.find((division) => division.clubIds?.includes('player'))!
      representative.aiTeams = Object.entries(sharedWorld.teams ?? {}).filter(([id]) => id !== representativeId).map(([, team]) => structuredClone(team))
      representative.freeStars = []
      representative.reserveStars = structuredClone(sharedWorld.reserveStars)
      // 市场球员由市场管理，不因任一教练的赛季存档而被重复退役。
      for (const player of market.pool) delete representative.world.starAges[player.id]
      delete representative.activeMatch
      const protectedClubs = new Set(managed.map(({ clubId }) => clubId).filter((id) => id !== representativeId))
      const rebalanceRatings: Record<string, number> = {}
      for (const [id, team] of Object.entries(sharedWorld.teams ?? {})) {
        if (team?.players?.length) rebalanceRatings[id] = bestElevenRating(team.players)
      }
      for (const { account, clubId } of managed) {
        if (account.game?.roster?.length) {
          rebalanceRatings[clubId] = bestElevenRating(account.game.roster, account.game.cards)
        }
      }
      if (rebalanceRatings[representativeId] !== undefined) {
        rebalanceRatings.player = rebalanceRatings[representativeId]
      }
      const result = advanceWorldSeason(representative, now(), protectedClubs, false, { clubRatingsById: rebalanceRatings })
      if (!result.ok) return result
      const next = ownerlessWorldFromClub(representative.world!, representativeId)
      const nextReserveStars = representative.reserveStars ?? []
      const nextFreeStars = representative.freeStars
      // 保留经 retireAndRegen 老化/退役后的全服原班 AI 名单（避免换季推倒重建导致 AI 培养卡与随机主力归零）。
      const survivedAITeams: Record<string, AITeam> = {
        ...(result.survivedAITeams ?? Object.fromEntries((representative.aiTeams ?? []).map((team) => [team.id, team]))),
      }
      if (!sample && sharedWorld.teams?.[representativeId]) {
        survivedAITeams[representativeId] = {
          ...sharedWorld.teams[representativeId],
          players: representative.roster,
          lineup: representative.lineup,
        }
      }
      const repProvisional: AITeam | null = sample && sharedWorld.teams?.[representativeId]
        ? {
            ...sharedWorld.teams[representativeId],
            players: representative.roster,
            lineup: representative.lineup,
          }
        : null
      representative = null
      const teamSeed = splitSeed(sharedWorld.seed, `world-teams-${next.seasonIndex}`)
      const marketPoolIds = new Set(market.pool.map((player) => player.id))
      const managedClubIdsPre = new Set(managed.map(({ clubId }) => clubId))
      const newlyExpandedClubIds = new Set<string>()
      const provisionalAiClubs = sharedWorld.aiClubs ? structuredClone(sharedWorld.aiClubs) : {}
      for (const club of next.clubs) {
        if (!provisionalAiClubs[club.id]) {
          provisionalAiClubs[club.id] = createAIClub(club, splitSeed(sharedWorld.seed, `ai-club-${club.id}`))
          if (!survivedAITeams[club.id] && !managedClubIdsPre.has(club.id) && club.tier !== 'division2' && next.seasonIndex > 1) {
            newlyExpandedClubIds.add(club.id)
          }
        }
      }
      pruneExpiredTycoons(provisionalAiClubs, next.seasonIndex)
      syncWorldTycoons(next, provisionalAiClubs, managedClubIdsPre)
      let provisional: Record<string, AITeam> | null = rolloverOwnerlessTeams(
        next,
        teamSeed,
        survivedAITeams,
        provisionalAiClubs,
        marketPoolIds,
      )
      if (repProvisional) provisional[representativeId] = repProvisional
      // 换季新增的高级别扩编球队（例如精英联赛扩充南北双区新增的 d1_21..d1_40）补齐历史赛季设施与培养进度，
      // 避免与同级存量 AI 球队出现数千战力断层；随后复用至最终 teams，避免重复模拟。
      for (const clubId of newlyExpandedClubIds) {
        const club = next.clubs.find((item) => item.id === clubId)
        const team = provisional[clubId]
        const state = provisionalAiClubs[clubId]
        if (club && team && state) {
          catchUpExpansionAIClub(state, club, team, next.seasonIndex, sharedWorld.seed)
          survivedAITeams[clubId] = structuredClone(team)
        }
      }
      const drafts = managed.map(({ account, clubId }) => {
        const game = cloneGameForSeasonRoll(account.game)
        let rolledBoard = false
        if (game.season.index === old.seasonIndex) {
          const oldDiv = old.divisions.find((division) => division.clubIds?.includes(clubId))
          const coachedInOld = oldDiv?.fixtures.some((fixture) => (fixture.homeId === clubId || fixture.awayId === clubId) && fixture.played && (fixture.kickoffAt ?? 0) > account.createdAt)
          if (oldDiv && coachedInOld) {
            const finish = oldDiv.table.findIndex((row) => row.teamId === clubId) + 1
            if (finish > 0) awardSeasonShopPoints(game, { index: old.seasonIndex, tier: oldDiv.tier, finished: true, playerFinish: finish })
          }
          // 董事会换季重算推迟到最终 teams（含全部真实教练新季阵容）生成后执行，避免用临时 provisional 误算战力排位。
          advanceSharedAccountSeason(game, old, next, clubId, provisional!, { deferWorldHydration: true, deferBoardRoll: true, deferMissingLoanOut: true })
          rolledBoard = true
        } else {
          // 兼容此前由个人存档提前进入下一赛季的账号，不能再给球员老化一次；先校验赛区存在性。
          if (!next.divisions.some((division) => division.clubIds?.includes(clubId))) throw new Error('找不到球队所在赛区')
        }
        return { account, clubId, game, rolledBoard }
      })
      // 补结算历史二次转租链（例如 A 外租给 AI 后被 B 二次租入）：第一轮已把全部租入球员退回 provisional，
      // 第二轮再将原属 A 的外租球员从 provisional 归还 A，避免因账号遍历顺序导致外租球员丢失。
      for (const { game, rolledBoard } of drafts) {
        if (!rolledBoard) continue
        if (!game.transferLedger?.activeLoans.some(l => l.fromClubId === 'player' && l.seasonIndex < next.seasonIndex)) continue
        settleSeasonTransferLedger({
          game,
          nextSeasonIndex: next.seasonIndex,
          aiTeams: Object.values(provisional!),
          aiClubs: game.aiClubs,
          deferMissingLoanOut: false,
        })
        ensureUniqueShirtNumbers(game.roster)
      }
      provisional = null
      // 真实教练名单覆盖预生成的 AI 名册，球星归属也以实际签约名单为准。
      for (const { clubId, game } of drafts) {
        const club = next.clubs.find((item) => item.id === clubId)!
        const previousStars = [...club.starPlayerIds]
        club.starPlayerIds = game.roster.filter((player) => player.starKey).map((player) => player.id)
        for (const id of previousStars) if (!club.starPlayerIds.includes(id)) delete next.starAges[id]
        for (const player of game.roster) if (player.starKey) next.starAges[player.id] = player.age ?? 24
      }
      const excludedForAI = new Set<string>([
        ...marketPoolIds,
        ...drafts.flatMap(({ game }) => game.roster.map((player) => player.id)),
      ])
      const managedClubIds = new Set(drafts.map(({ clubId }) => clubId))
      sharedWorld.aiClubs ??= {}
      for (const club of next.clubs) {
        if (!sharedWorld.aiClubs[club.id]) {
          sharedWorld.aiClubs[club.id] = newlyExpandedClubIds.has(club.id) && provisionalAiClubs[club.id]
            ? provisionalAiClubs[club.id]
            : createAIClub(club, splitSeed(sharedWorld.seed, `ai-club-${club.id}`))
        }
      }
      const teams = rolloverOwnerlessTeams(next, teamSeed, survivedAITeams, sharedWorld.aiClubs, excludedForAI, managedClubIds)
      ensureAIClubContracts(Object.values(teams), next.clubs, next.seasonIndex, sharedWorld.seed)
      for (const [clubId, team] of Object.entries(teams)) {
        if (managedClubIds.has(clubId)) continue
        announcePlayerPoolRetirements(team.players, splitSeed(sharedWorld.seed, `world-retire-${clubId}`), next.seasonIndex)
      }
      next.retirementAnnouncedSeason = next.seasonIndex
      for (const { clubId, game } of drafts) {
        teams[clubId] = { ...teams[clubId], players: structuredClone(game.roster), lineup: structuredClone(game.lineup) }
      }
      const academyPool = [...market.pool]
      const academySales = grantAllAISeasonYouth(next, teams, sharedWorld.aiClubs, sharedWorld.seed, academyPool, {
        owners: sharedWorld.owners,
        reservedNames: [...nextReserveStars, ...nextFreeStars].flatMap((player) => [player.name, player.enName]),
      })
      const academyListed = academyPool.slice(market.pool.length)
      const nextRatingsById = boardRatingsByClubId(teams, drafts)
      for (const { clubId, game, rolledBoard } of drafts) {
        if (rolledBoard) {
          const boardRoll = evaluateAndRollBoardSeason(game, oldBoardContextFromWorld(old, clubId), teams, nextRatingsById)
          if (boardRoll.evaluation) {
            settleSatisfactionSeasonEnd(game, {
              season: old.seasonIndex,
              competitionId: 'league',
              rank: null,
              promoted: null,
              relegated: null,
              boardGrade: boardRoll.evaluation.grade,
              boardEventId: `board:${old.seasonIndex}:${boardRoll.evaluation.grade}`,
            })
          }
        }
      }
      syncAllClubLiveTactics(next, teams)
      // 赛季结束换季时全服所有球员（含玩家与 AI）统一回满体能
      for (const team of Object.values(teams)) {
        for (const player of team.players) {
          player.condition = 100
          delete player.recoveryAt
        }
      }
      if (sharedWorld.matchBook) sharedWorld.matchBook.conditionAt = {}
      if (options.seasonCups === true) next.seasonCupMode = 1
      sharedWorld.world = next
      sharedWorld.teams = teams
      cachedCupOpening = null
      if (usesLegacyCupPool()) {
        sharedWorld.cupOpening = { seasonIndex: next.seasonIndex, teams: structuredClone(teams) }
      } else {
        delete sharedWorld.cupOpening
      }
      frozenTeamCache.clear()
      cachedWorldBase = null
      cachedWorldStarAges = null
      frozenAppearanceCache.clear()
      sharedWorld.reserveStars = nextReserveStars
      cachedFrozenReserveStars = null
      const openingTeams = cupOpeningTeams()
      const readOnlyWorld = sharedWorldReadOnlyCache()
      const sharedReserve = frozenSharedReserveStars()
      // 逐账号生成新赛季世界视图并立刻覆盖旧账号引用，避免新旧 57 份 world/aiTeams 同时驻留堆内存。
      for (const { account, clubId, game } of drafts) {
        game.world = worldForClub(next, clubId, readOnlyWorld)
        game.season = game.world.divisions.find((division) => division.clubIds?.includes('player'))!
        game.aiTeams = (game.season.clubIds ?? []).filter((id) => id !== 'player').map((id) => frozenSharedTeam(id, teams[id]))
        game.reserveStars = sharedReserve
        grantS4YouthCompensation(game, now())
        ensurePve(game, openingTeams)
        account.game = game
        accountSync.delete(account)
        account.appliedMatchIds = []
        account.revision++
        account.lastUserRevision = account.revision
        markYouthChanged(account)
        account.updatedAt = now()
        absorbInto(account)
      }
      const occupied = new Set([...Object.values(teams).flatMap((team) => team.players.map((player) => player.id)), ...market.pool.map((player) => player.id), ...academyListed.map((player) => player.id)])
      const ownedStarKeys = new Set(drafts.flatMap(({ game }) => game.roster.filter((player) => player.starKey).map((player) => player.starKey!)))
      const released = nextFreeStars.filter((player) => !occupied.has(player.id) && !(player.id.startsWith('regen-') && player.starKey && ownedStarKeys.has(player.starKey)))
      if (academySales.length) market.log = [...academySales.map(({ report }) => report).reverse(), ...market.log].slice(0, 30)
      if (released.length || academyListed.length) {
        market.pool.push(...academyListed, ...released)
        market.version++
        persistMarket()
        broadcastMarket()
      }
      sharedWorld.startedAt = next.seasonStartedAt
      sharedWorld.aiRound = 0
      const offseasonDelta = Math.max(0, (old.calendarStartAt ?? old.seasonStartedAt) - (next.calendarStartAt ?? next.seasonStartedAt))
      healInjuriesByMs(sharedWorld.matchBook!.injuries, offseasonDelta, now())
      sharedWorld.matchBook!.suspensions = {}
      sharedWorld.matchBook!.yellowCounts = {}
      sharedWorld.matchBook!.cupDiscipline = {}
      // 电脑球队也过了一个赛季：清掉已经并进名单的签入，滚动 AI FFP 赛季状态，账本和设施继续滚，并按新赛季级别发放商店技能书、核对球星守恒。
      for (const [clubId, state] of Object.entries(sharedWorld.aiClubs ?? {})) {
        state.signings = []
        state.ffp = rollFfpForNextSeason(state.ffp, next.seasonIndex, Boolean(next.promotedToChampionsIds?.includes(clubId))).next
      }
      // Fund the authoritative club ledger, never the provisional rollover copy.
      pruneExpiredTycoons(sharedWorld.aiClubs, next.seasonIndex)
      settleTycoonGrants(sharedWorld.aiClubs, next.seasonIndex, managedClubIds)
      syncWorldTycoons(next, sharedWorld.aiClubs, managedClubIds)
      grantAllAISeasonShopBooks(next, sharedWorld.aiClubs, sharedWorld.seed, sharedWorld.owners)
      reconcileAILegendBookLibraries(next, sharedWorld.aiClubs, teams, sharedWorld.seed, sharedWorld.owners)
      syncWorldAIAchievements(next, sharedWorld.aiClubs, teams, now(), sharedWorld.owners)
      sharedWorld.reserveStars ??= []
      const rolledAudit = reconcileWorldStars({
        world: next,
        teams,
        humanRosters: drafts.map(({ game }) => game.roster),
        marketPool: market.pool,
        reserveStars: sharedWorld.reserveStars,
        owners: sharedWorld.owners,
      })
      // 将滞留在储备池中的球星直接释放回自由市场，避免自由市场超过 250 人时长期滞留。
      let reserveToppedUp = 0
      while (sharedWorld.reserveStars.length > 0) {
        const star = sharedWorld.reserveStars.shift()!
        star.releasedToMarket = true
        market.pool.push(star)
        reserveToppedUp++
      }
      if (rolledAudit.recoveredStars > 0 || reserveToppedUp > 0) {
        cachedFrozenReserveStars = null
        const refreshedReserve = frozenSharedReserveStars()
        for (const { game } of drafts) game.reserveStars = refreshedReserve
        market.version++
        persistMarket()
        broadcastMarket()
      }
      superAiDirector.ensureSeason()
      persistWorld({ world: true, teams: true, matchBook: true, immediate: true })
      for (const { account } of drafts) {
        if (isAccountOnlineNow(account)) account.lastOnlineSeason = next.seasonIndex
        persistAccount(account)
      }
      accountStore.flushSync()
      // SQLite WAL + synchronous=FULL 已保证 world_parts 与账号事务落盘；双写模式或目录项再同步一次。
      const fsyncTargets = worldDualWrite && fs.existsSync(worldPath)
        ? (process.platform === 'win32' ? [worldPath] : [worldPath, dataDir])
        : (process.platform === 'win32' ? [] : [dataDir])
      for (const file of fsyncTargets) {
        const fd = fs.openSync(file, 'r')
        try { fs.fsyncSync(fd) } finally { fs.closeSync(fd) }
      }
      lastRollAt = now()
      // world.json、赛果及所有换季存档均已提交。维护失败不能误报换季失败。
      try { matchQueue.prunePublishedBefore(next.seasonIndex) }
      catch (error) { console.error('换季后的比赛任务清理失败', error) }
      sweepIdleCoaches(now())
      invalidateRegistrationClubsCache()
      for (const { account } of drafts) if (isAccountOnlineNow(account)) broadcast(account)
      return { ok: true }
    } catch (error) {
      console.error('全服赛季结算失败', error)
      return { ok: false, error: '全服赛季结算失败，请稍后重试' }
    }
  }

  let lastSeasonCheck = -Infinity
  function autoRollSharedSeason(): void {
    // 常规赛结束后留给升级杯与友谊赛；窗口走完或实时升级杯全部结束即自动开新赛季（第 1 轮仍按原定开赛时刻开球）。
    if (!isSeasonRolloverReady(sharedWorld.world, now()) || now() - lastSeasonCheck < 5000) return
    lastSeasonCheck = now()
    advanceAllMatches()
    rollSharedSeason()
  }

  /** 常规赛一结束就把升级杯算出来，让休整期间的世界页能看到赛果（开启正式实时赛季杯赛后改由 MatchScheduler 分轮实时开赛）。 */
  function autoPlayoff(): void {
    if (options.seasonCups === true) return
    if (now() < postseasonStartAt(sharedWorld.world.seasonStartedAt)) return
    // 休整窗口已经走完时会立刻换季，没必要再单独算一次附加赛。
    if (now() >= seasonEndAt(sharedWorld.world.seasonStartedAt)) return
    if (sharedWorld.world.promotionPlayoff?.seasonIndex === sharedWorld.world.seasonIndex) return
    if (sharedWorld.world.divisions.some((division) => division.fixtures.some((fixture) => !fixture.played))) return
    const managed = db.accounts.flatMap((account) => {
      const clubId = ownedClubId(account)
      return clubId ? [{ account, clubId }] : []
    })
    const sample = managed.find(({ account }) => account.game.season.index === sharedWorld.world.seasonIndex)?.account.game
    const representativeId = managed[0]?.clubId ?? sharedWorld.world.clubs.find((club) => club.tier === 'division2')!.id
    let game: GameState
    try {
      game = sample ? structuredClone(sample) : createWorldGameFromWorld(sharedWorld.world, representativeId, sharedWorld.seed, sharedWorld.startedAt, [], [])
    } catch {
      return
    }
    game.world = worldForClub(sharedWorld.world, representativeId)
    game.season = game.world.divisions.find((division) => division.clubIds?.includes('player'))!
    game.aiTeams = Object.entries(sharedWorld.teams ?? {})
      .filter(([id]) => id !== representativeId)
      .map(([, team]) => structuredClone(team))
    delete game.activeMatch
    try {
      const playoff = ensurePromotionPlayoff(game)
      if (!playoff) return
      sharedWorld.world.promotionPlayoff = ownerlessWorldFromClub(game.world, representativeId).promotionPlayoff
      persistWorld()
    } catch (error) {
      console.error('升级附加赛计算失败', error)
    }
  }

  function accountFromToken(token: string | undefined): Account | undefined {
    if (!token) return undefined
    const id = sessions[token]
    return !isVacantSeat(id) ? db.accounts.find((account) => account.id === id) : undefined
  }

  function agentAccountFromToken(token: string | undefined): Account | undefined {
    if (!token?.startsWith('fm_')) return undefined
    return db.accounts.find((account) => !isVacantSeat(account.id) && account.agentToken === token)
  }

  function tokenFromRequest(req: IncomingMessage): string | undefined {
    const auth = req.headers.authorization
    if (auth?.startsWith('Bearer ')) return auth.slice(7)
    const url = new URL(req.url ?? '/', 'http://localhost')
    return url.searchParams.get('token') ?? undefined
  }

  /** Cloudflare 隧道会写入 cf-connecting-ip；直连时退回 socket 地址并归一化 IPv4 映射地址。 */
  function clientIp(req: IncomingMessage): string {
    const cf = req.headers['cf-connecting-ip']
    const raw = typeof cf === 'string' && cf.trim()
      ? cf.trim()
      : (() => {
          const forwarded = req.headers['x-forwarded-for']
          const first = Array.isArray(forwarded) ? forwarded[0] : forwarded
          const candidate = first?.split(',')[0].trim()
          return candidate || req.socket.remoteAddress || 'unknown'
        })()
    const normalized = raw.startsWith('::ffff:') ? raw.slice(7) : raw
    return normalized.toLowerCase()
  }

  function takeRateWindowSlot(buckets: Map<string, number[]>, key: string, limit: number, windowMs: number, at: number): boolean {
    if (!limit) return true
    const recent = (buckets.get(key) ?? []).filter((stamp) => at - stamp < windowMs)
    if (recent.length >= limit) {
      buckets.set(key, recent)
      return false
    }
    recent.push(at)
    buckets.set(key, recent)
    if (buckets.size > 4096) {
      for (const [entryKey, list] of buckets) if (!list.some((stamp) => at - stamp < windowMs)) buckets.delete(entryKey)
    }
    return true
  }

  function formatRegisterWait(ms: number): string {
    const totalSec = Math.max(1, Math.ceil(ms / 1000))
    if (totalSec < 60) return `${totalSec} 秒`
    const mins = Math.floor(totalSec / 60)
    const secs = totalSec % 60
    return secs > 0 ? `${mins} 分 ${secs} 秒` : `${mins} 分钟`
  }

  function registrationGateError(ip: string, at: number): { status: number; error: string } | null {
    const history = registeredByIp.get(ip)
    if (registerMaxPerIp > 0 && (history?.length ?? 0) >= registerMaxPerIp) {
      return { status: 403, error: `同一 IP 最多允许注册 ${registerMaxPerIp} 个账号` }
    }
    if (registerIpCooldownMs > 0 && history?.length) {
      const elapsed = at - history[history.length - 1]
      if (elapsed >= 0 && elapsed < registerIpCooldownMs) {
        return {
          status: 429,
          error: `同一 IP 注册间隔需 ${formatRegisterWait(registerIpCooldownMs)}，请在 ${formatRegisterWait(registerIpCooldownMs - elapsed)} 后再试`,
        }
      }
    }
    if (registerGlobalCooldownMs > 0 && lastGlobalRegisteredAt > -Infinity) {
      const globalElapsed = at - lastGlobalRegisteredAt
      if (globalElapsed >= 0 && globalElapsed < registerGlobalCooldownMs) {
        return {
          status: 429,
          error: `全服每 ${formatRegisterWait(registerGlobalCooldownMs)} 仅允许注册 1 个账号，请在 ${formatRegisterWait(registerGlobalCooldownMs - globalElapsed)} 后再试`,
        }
      }
    }
    return null
  }

  function recordRegistrationForIp(ip: string, accountId: string, at: number): void {
    const list = registeredByIp.get(ip) ?? []
    list.push(at)
    registeredByIp.set(ip, list)
    if (at > lastGlobalRegisteredAt) lastGlobalRegisteredAt = at
    accountStore.recordRegistration(ip, accountId, at)
  }

  function takeRegisterSlot(ip: string): boolean {
    return takeRateWindowSlot(registerAttempts, ip, registerLimitPerHour, 60 * 60 * 1000, now())
  }

  function inviteMatches(given: string): boolean {
    if (!inviteCode) return false
    const a = Buffer.from(given, 'utf8')
    const b = Buffer.from(inviteCode, 'utf8')
    if (a.length !== b.length) return false
    return crypto.timingSafeEqual(a, b)
  }

  async function verifyTurnstile(token: string, ip: string): Promise<boolean> {
    if (!turnstileSecret) return true
    if (!token) return false
    try {
      const body = new URLSearchParams({ secret: turnstileSecret, response: token })
      if (ip && ip !== 'unknown') body.set('remoteip', ip)
      const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
        method: 'POST',
        body,
        signal: AbortSignal.timeout(5000),
      })
      const data = (await response.json()) as { success?: boolean }
      return data.success === true
    } catch {
      return false
    }
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    try {
      if (closed) return json(res, 503, { error: '服务器正在停止，请稍后重试' })
      const url = new URL(req.url ?? '/', 'http://localhost')
      if (url.pathname.startsWith('/api/')) {
        await handleApi(req, res, url)
        return
      }
      serveStatic(req, res, url)
    } catch (error) {
      if (error instanceof PayloadTooLargeError || error instanceof InvalidRequestBodyError) {
        if (!res.headersSent) json(res, error.status, { error: error.message })
        else res.end()
        return
      }
      console.error(error)
      if (!res.headersSent) json(res, 500, { error: '服务器内部错误' })
      else res.end()
    }
  }

  /** 给 Agent 看的自由市场：全服的球员池和正在进行的竞拍。 */
  function withSharedMarket<T extends { market: { freeAgents: unknown[] } }>(view: T, account: Account): T {
    const anchor = { world: account.game.world, createdAt: account.game.createdAt }
    const onAuctionNow = (id: string) => market.auctions.some((item) => item.playerId === id)
    const directorWatchSet = new Set(chiefScoutIntelFor(account)?.marketWatchIds ?? [])
    view.market.freeAgents = market.pool.filter((player) => onAuctionNow(player.id) || sharedAvailable(player, now())).map((player) => {
      const auction = market.auctions.find((item) => item.playerId === player.id)
      const pView = playerView(untrainedPlayer(player), account.game, now())
      return {
        player: directorWatchSet.has(player.id) ? { ...pView, directorWatch: true } : pView,
        price: minimumBid(player, auction, valuationSeasonOf(account.game)),
      }
    })
    ;(view.market as Record<string, unknown>).auctions = market.auctions.map((auction) => {
      const lead = auction.bids.length ? leadingBid(auction) : null
      return {
        playerId: auction.playerId,
        playerName: auction.playerName,
        endsAt: auction.endsAt,
        secondsLeft: Math.max(0, Math.ceil((auction.endsAt - now()) / 1000)),
        hasBids: auction.bids.length > 0,
        bidsCount: auction.bids.length,
        currentBid: lead ? lead.amount : (auction.listing?.askingPrice ?? 0),
        leadingClub: lead ? lead.club : (auction.listing?.sellerClubName ?? ''),
        leadingIsYou: lead ? lead.accountId === account.id : false,
        ...(auction.listing ? {
          isClubListing: true,
          sellerClubName: auction.listing.sellerClubName,
          askingPrice: auction.listing.askingPrice,
          sellerIsYou: auction.listing.sellerAccountId === account.id,
        } : {}),
      }
    })
    // 转会页“最近成交”：谁以多少钱签下了谁，或者流拍。
    ;(view.market as Record<string, unknown>).recentDeals = market.log.slice(0, 8)
    return view
  }

  function pitchCardGhostPoolFor(excludeAccountId: string): PitchCardGhostSnapshot[] {
    const currentSeason = serverSeason()
    const pool: PitchCardGhostSnapshot[] = []
    for (const other of db.accounts) {
      if (other.id === excludeAccountId || isVacantSeat(other.id) || !other.game) continue
      const ev = other.game.seasonEvents
      if (!ev || ev.seasonIndex !== currentSeason) continue
      const pc = ev.pitchCards
      if (!pc || pc.deck?.length !== PITCH_CARDS_DECK_SIZE) continue
      pool.push({
        id: `ghost:${other.id}`,
        ownerName: accountClubName(other) || other.username || '匿名俱乐部',
        deckName: pc.deckName,
        coachStyle: pc.coachStyle,
        mmr: Number.isFinite(pc.mmr) ? Math.round(pc.mmr) : PITCH_CARDS_INITIAL_MMR,
        cards: [...pc.deck],
        isPreset: false,
      })
    }
    return pool
  }

  function pitchCardLeaderboardFor(viewerAccountId: string, t: number) {
    const currentSeason = serverSeason()
    const clubById = new Map(sharedWorld.world.clubs.map((c) => [c.id, c]))
    const rows: PitchCardLeaderboardSeed[] = []
    for (const acct of db.accounts) {
      if (isVacantSeat(acct.id) || !acct.game) continue
      const clubId = ownedClubId(acct)
      const worldClub = clubId ? clubById.get(clubId) : undefined
      const clubName = accountClubName(acct) || worldClub?.name || acct.username || '匿名俱乐部'
      const clubColor = sanitizeChatColor(worldClub?.color ?? acct.game.world?.clubs.find((c) => c.id === 'player')?.color)
      const cosmetics = worldClub ? publicClubCosmetics(worldClub) : undefined
      const pc = acct.game.seasonEvents?.seasonIndex === currentSeason
        ? acct.game.seasonEvents.pitchCards
        : undefined
      const mmr = pc && Number.isFinite(pc.mmr) ? Math.round(pc.mmr) : PITCH_CARDS_INITIAL_MMR
      const peakMmr = pc && Number.isFinite(pc.peakMmr) ? Math.round(pc.peakMmr) : PITCH_CARDS_INITIAL_MMR
      const wins = pc ? Math.max(0, Math.floor(pc.wins ?? 0)) : 0
      const losses = pc ? Math.max(0, Math.floor(pc.losses ?? 0)) : 0
      const rankedGames = pc ? Math.max(0, Math.floor(pc.rankedGames ?? 0)) : 0
      const streak = pc ? Math.floor(pc.streak ?? 0) : 0
      const defenseWins = pc ? Math.max(0, Math.floor(pc.defenseReport?.wins ?? 0)) : 0
      const defenseLosses = pc ? Math.max(0, Math.floor(pc.defenseReport?.losses ?? 0)) : 0
      const ladderTier = pc ? currentPitchCardTier(pc) : undefined
      rows.push({
        accountId: acct.id,
        ...(clubId ? { clubId } : {}),
        clubName,
        ...(clubColor ? { clubColor } : {}),
        ...(cosmetics ? { cosmetics } : {}),
        ...(worldClub?.tier ? { clubTier: worldClub.tier } : {}),
        mmr,
        peakMmr,
        ...(ladderTier ? { ladderTier } : {}),
        wins,
        losses,
        rankedGames,
        streak,
        defenseWins,
        defenseLosses,
        ...(pc?.deckName ? { deckName: pc.deckName } : {}),
        ...(pc?.coachStyle ? { coachStyle: pc.coachStyle } : {}),
        ...(acct.id === viewerAccountId ? { isSelf: true } : {}),
        ...(isAccountAITakeover(acct, t) ? { aiTakeover: true } : {}),
      })
    }
    return buildPitchCardLeaderboard({
      seasonIndex: currentSeason,
      updatedAt: t,
      rows,
    })
  }

  function aliveAccountIds() { return db.accounts.filter(account => !isVacantSeat(account.id)).map(account => account.id) }
  /** 空位统计（owners 里指向已删除账号的条目视为空位）。 */
  function slotInfo() {
    return worldSlots(sharedWorld.world, sharedWorld.owners, aliveAccountIds())
  }

  /** 先锋联赛满员时按需开出新赛区，并补齐名册、AI 经营轮次与前序已公布轮次。 */
  function availableRegistrationClub(): WorldClub | undefined {
    const existing = sharedWorld.world.clubs.find(item => item.tier === 'division2' && !isClubPlayerLocked(item) && isVacantSeat(sharedWorld.owners[item.id])) ?? pickFreeClubForNewAccount(sharedWorld.world, sharedWorld.owners, aliveAccountIds())
    if (existing) return existing
    const completedBefore = completedWorldRound(sharedWorld.world)
    const { divisionId } = expandWorldConference(
      sharedWorld.world,
      splitSeed(sharedWorld.seed, `expand-${sharedWorld.world.seasonIndex}-${Object.keys(sharedWorld.owners).length}`),
    )
    const newDivision = sharedWorld.world.divisions.find((item) => item.divisionId === divisionId)
    const newClubIds = new Set(newDivision?.clubIds ?? [])
    const newClubs = sharedWorld.world.clubs.filter((item) => newClubIds.has(item.id))
    sharedWorld.aiClubs ??= {}
    sharedWorld.teams ??= {}
    for (const item of newClubs) {
      if (!sharedWorld.aiClubs[item.id]) sharedWorld.aiClubs[item.id] = createAIClub(item, splitSeed(sharedWorld.seed, `ai-club-${item.id}`))
    }
    const teamSeed = sharedWorld.world.seasonIndex > 1
      ? splitSeed(sharedWorld.seed, `world-teams-${sharedWorld.world.seasonIndex}`)
      : sharedWorld.seed
    const expandedTeams = buildOwnerlessTeams(sharedWorld.world, teamSeed, sharedWorld.aiClubs)
    for (const item of newClubs) {
      if (!sharedWorld.teams[item.id] && expandedTeams[item.id]) sharedWorld.teams[item.id] = expandedTeams[item.id]
    }
    const aiRounds = Math.min(Math.max(sharedWorld.aiRound ?? 0, completedBefore), 38)
    for (const item of newClubs) {
      const team = sharedWorld.teams[item.id]
      const state = sharedWorld.aiClubs[item.id]
      for (let round = 1; round <= aiRounds; round++) {
        advanceAIClub(state, item, team, 1, splitSeed(sharedWorld.seed, `ai-advance-${item.id}-${round}`), true, sharedWorld.world.seasonIndex, sharedWorld.seed, sharedWorld.world, round)
      }
      if (team) {
        refreshAILineup(team)
        syncClubLiveTactics(item, team)
      }
    }
    if (newDivision) catchUpExpandedDivision(sharedWorld.world, newDivision, completedBefore, sharedWorld.seed)
    persistWorld()
    advanceAllMatches()
    return pickFreeClubForNewAccount(sharedWorld.world, sharedWorld.owners, aliveAccountIds())
  }

  async function handleApi(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
    // Older clients continue to receive the full GameState.
    const publicGame = (account: Account) => projectGame(account, {
      lazyCup: req.headers['x-fm-lazy-cup'] === '1',
      slim: req.headers['x-fm-slim'] === '1',
    })
    const sendJson = (status: number, value: unknown, stream = false) =>
      sendCompressedJson(req, res, status, value, { stream, isUnderPressure: memoryMonitor.isUnderPressure })
    // 观战读请求只读已缓存/已落盘的轨迹与赛程，不推进共享世界、不重新规划赛季。
    const spectateRead = req.method === 'GET' && (
      url.pathname === '/api/spectate/list'
      || url.pathname === '/api/spectate/info'
      || url.pathname === '/api/spectate/state'
      // 轨迹读取只消费已由后台队列落盘的数据；参赛教练和观众走同一条轻量路径。
      || url.pathname === '/api/match/live-trace'
      || url.pathname === '/api/match/live-trace-chunk'
    )
    if (!spectateRead) {
      advanceSharedWorld()
      autoRollSharedSeason()
      autoPlayoff()
    }
    if (url.pathname === '/api/health') {
      json(res, 200, {
        ok: true,
        accounts: aliveAccountIds().length,
        version: GAME_VERSION,
        worldSeasonStartedAt: sharedWorld.startedAt,
        memory: memoryMonitor.snapshot(),
        ...onlinePlayerStats(),
        restartNotice: currentRestartNotice(),
        ...buildTokenField(),
      })
      return
    }

    // 仅允许本机直连查看完整投票明细与自定义意见（含截止后留存结果）。
    if (url.pathname === '/api/internal/poll' && req.method === 'GET') {
      if (!isDirectLoopbackRequest(req)) {
        return json(res, 403, { error: '仅允许本机维护脚本调用' })
      }
      const accountNames = new Map(db.accounts.map((item) => [item.id, item.username]))
      const votes = [...pollVotes.values()]
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .map((vote) => ({
          ...vote,
          username: accountNames.get(vote.accountId) ?? '',
        }))
      return json(res, 200, {
        ok: true,
        window: pollWindow,
        poll: pollSummarySnapshot(),
        votes,
        serverTime: now(),
      })
    }

    // 仅允许本机直连（禁止经过反代/公网访问）触发或清除全服重启倒计时横幅。
    if (url.pathname === '/api/internal/restart-notice' && req.method === 'POST') {
      if (!isDirectLoopbackRequest(req)) {
        return json(res, 403, { error: '仅允许本机维护脚本调用' })
      }
      const body = await readJsonBody(req)
      if (body.clear === true || body.seconds === 0) {
        activeRestartNotice = null
        const notifiedConnections = broadcastRestartNotice()
        return json(res, 200, { ok: true, notice: null, notifiedConnections })
      }
      const rawSeconds = Number(body.seconds ?? 30)
      if (!Number.isFinite(rawSeconds) || rawSeconds < 1 || rawSeconds > 600) {
        return json(res, 400, { error: '倒计时秒数须在 1–600 之间' })
      }
      const seconds = Math.round(rawSeconds)
      const reason = String(body.reason ?? '服务器即将更新重启').trim().slice(0, 80) || '服务器即将更新重启'
      const issuedAt = now()
      activeRestartNotice = { restartAt: issuedAt + seconds * 1000, reason, issuedAt }
      const notifiedConnections = broadcastRestartNotice()
      return json(res, 200, { ok: true, seconds, notice: activeRestartNotice, notifiedConnections })
    }

    if (url.pathname === '/api/world' && req.method === 'GET') {
      advanceAllMatches()
      const aiTakeoverClubs = sharedWorld.world.clubs.flatMap((club) => {
        const owner = db.accounts.find((item) => item.id === sharedWorld.owners[club.id])
        return owner && !isVacantSeat(owner.id) && isAccountAITakeover(owner) ? [club.id] : []
      })
      await sendJson(200, {
        seed: sharedWorld.seed,
        startedAt: sharedWorld.startedAt,
        owners: Object.fromEntries(Object.entries(sharedWorld.owners).filter(([, id]) => !isVacantSeat(id))),
        aiTakeoverClubs,
        slots: slotInfo(),
        round: sharedWorld.world.divisions[0]?.round ?? 1,
        seasonIndex: sharedWorld.world.seasonIndex,
        divisions: sharedWorld.world.divisions.map((division) => ({ id: division.divisionId, tier: division.tier, conference: division.conference, round: division.round, finished: division.finished, table: division.table })),
        clubs: sharedWorld.world.clubs.map((club) => ({ id: club.id, name: club.name, tier: club.tier, conference: club.conference })),
      })
      return
    }

    /* 自由市场全服可见，不用登录也能看。 */
    if (url.pathname === '/api/market' && req.method === 'GET') {
      settleDueAuctions()
      const t = now()
      const keptIds = collectScoutKeptIds(t)
      const onAuction = new Set(market.auctions.map((item) => item.playerId))
      await sendJson(200, { ...marketPayload(), pool: market.pool.filter((player) => onAuction.has(player.id) || sharedAvailable(player, t, keptIds)).map(publicTalentPlayer) }, true)
      return
    }

    if (url.pathname === '/api/chat' && req.method === 'GET') {
      json(res, 200, { messages: chatMessages, serverTime: now() })
      return
    }

    if (url.pathname === '/api/public-config' && req.method === 'GET') {
      /* 只暴露注册模式、sitekey 与公开当前赛季号，邀请码与 secret 永不下发。 */
      json(res, 200, {
        registration: registrationMode,
        turnstileSiteKey,
        accounts: aliveAccountIds().length,
        slots: slotInfo(),
        seasonIndex: sharedWorld.world.seasonIndex,
        ...buildTokenField(),
      })
      return
    }

    // 注册预览不预占球队：仅开放当前处于先锋联赛的空缺球队（含精英联赛降级队与先锋联赛内释放席，不含冠军联赛降级锁定队）。
    if (url.pathname === '/api/registration/clubs' && req.method === 'GET') {
      if (registrationMode === 'closed') return json(res, 403, { error: '本服务器已关闭注册' })
      const at = now()
      const ip = clientIp(req)
      if (!takeRateWindowSlot(registrationPreviewAttempts, ip, registrationPreviewLimitPer10s, 10_000, at)) {
        return json(res, 429, { error: '刷新球队列表过于频繁，请稍后再试' })
      }
      const keyOf = () => `${sharedWorld.world.seasonIndex}:${Object.keys(sharedWorld.owners).length}:${completedWorldRound(sharedWorld.world)}`
      const initialKey = keyOf()
      if (registrationClubsCache && registrationClubsCache.key === initialKey && at >= registrationClubsCache.at && at - registrationClubsCache.at < REGISTRATION_CLUBS_CACHE_MS) {
        await sendJson(200, { clubs: registrationClubsCache.clubs }, true)
        return
      }
      if (at < lastRegistrationClubsAdvanceAt || at - lastRegistrationClubsAdvanceAt >= REGISTRATION_CLUBS_CACHE_MS) {
        advanceAllMatches()
        lastRegistrationClubsAdvanceAt = at
      }
      availableRegistrationClub()
      const clubs = sharedWorld.world.clubs
        .filter((club) => {
          if (club.tier !== 'division2' || isClubPlayerLocked(club)) return false
          const ownerId = sharedWorld.owners[club.id]
          return !ownerId || isVacantSeat(ownerId) || !db.accounts.some((account) => account.id === ownerId)
        })
        .map((club) => publicWorldClub(club, true))
      registrationClubsCache = { key: keyOf(), at, clubs }
      await sendJson(200, { clubs }, true)
      return
    }

    if (url.pathname === '/api/register' && req.method === 'POST') {
      if (registrationMode === 'closed') return json(res, 403, { error: '本服务器已关闭注册' })
      const ip = clientIp(req)
      const preGate = registrationGateError(ip, now())
      if (preGate) return json(res, preGate.status, { error: preGate.error })
      if (!takeRegisterSlot(ip)) return json(res, 429, { error: '注册过于频繁，请稍后再试' })
      const body = await readJsonBody(req)
      if (registrationMode === 'invite' && !inviteMatches(String(body.inviteCode ?? '').trim())) {
        return json(res, 403, { error: '邀请码不正确' })
      }
      if (turnstileSecret && !(await verifyTurnstile(String(body.turnstileToken ?? ''), ip))) {
        return json(res, 400, { error: '人机验证未通过，请刷新后重试' })
      }
      const postGate = registrationGateError(ip, now())
      if (postGate) return json(res, postGate.status, { error: postGate.error })
      const username = String(body.username ?? '').trim()
      const password = String(body.password ?? '')
      if (!isChatUsername(username)) return json(res, 400, { error: '用户名需为 2-24 位字母、数字、中文、_ 或 -' })
      if (password.length < 6) return json(res, 400, { error: '密码至少 6 位' })
      if (password.length > MAX_PASSWORD_LENGTH) return json(res, 400, { error: `密码不能超过 ${MAX_PASSWORD_LENGTH} 位` })
      if (isChatAssistantName(username)) return json(res, 409, { error: '该名称由小助手保留' })
      if (db.accounts.some((account) => account.username.toLowerCase() === username.toLowerCase())) return json(res, 409, { error: '用户名已存在' })
      const salt = crypto.randomBytes(16).toString('hex')
      // 接管前把全服到点的比赛统一结算，账号只继承球队已有战绩，注册本身不产生比赛。
      advanceAllMatches()
      // 选队在注册事务内完成；注册成功后球队归属固定，不能再换队。
      const requestedClubId = typeof body.clubId === 'string' ? body.clubId.trim() : ''
      let club = requestedClubId ? sharedWorld.world.clubs.find((item) => item.id === requestedClubId) : undefined
      if (requestedClubId) {
        if (!club) return json(res, 400, { error: '找不到这支球队，请刷新列表' })
        if (club.tier !== 'division2') return json(res, 400, { error: '新玩家只能在先锋联赛中选择空缺球队' })
        if (isClubPlayerLocked(club)) {
          return json(res, 403, { error: '初始或曾从冠军联赛降级的球队已锁定，不开放新玩家选择，请选择其他先锋联赛球队' })
        }
        const ownerId = sharedWorld.owners[club.id]
        if (!isVacantSeat(ownerId) && db.accounts.some((item) => item.id === ownerId)) {
          return json(res, 409, { error: '这支球队已经有人执教，请选择其他球队' })
        }
      } else {
        // 未指定球队时优先交接托管席，再选二级空位；满员才扩区。
        club = availableRegistrationClub()
      }
      if (!club) return json(res, 503, { error: '服务器席位已满：新赛区也没能开出空位，请稍后再试' })
      const accountId = crypto.randomUUID()
      const previous = db.accounts.find(item => item.id === sharedWorld.owners[club.id] && isVacantSeat(item.id))
      club.initialName ??= initialClubName(club) ?? club.name
      const account: Account = {
        id: accountId,
        username,
        salt,
        passwordHash: hashPassword(password, salt),
        // 自由球员全服共用，账号里不再有自己的一份；储备球星直接复用共享冻结引用。
        game: previous?.game ?? (() => {
          const created = createWorldGameFromWorld(sharedWorld.world, club.id, sharedWorld.seed, sharedWorld.startedAt, [], [], undefined, sharedWorldReadOnlyCache())
          created.reserveStars = frozenSharedReserveStars()
          return created
        })(),
        revision: 1,
        lastUserRevision: 1,
        lastOnlineSeason: sharedWorld.world.seasonIndex,
        lastOnlineAt: now(),
        createdAt: now(),
        updatedAt: now(),
      }
      if (previous) {
        // 继承历史空缺席位时若该席位尚未完成 S2 补偿，须一并补齐，避免新教练背负旧赛季异常扣分。
        waiveBoardBudgetMultiplierPenalty(account.game)
        restoreBoardTrustAfterBug(account.game, account.createdAt)
        restoreMissedBoardTrustAfterHandover(account.game, account.createdAt)
      } else {
        markBoardTrustRecoveryProcessed(account.game, account.createdAt)
        markMissedBoardTrustRecoveryProcessed(account.game, account.createdAt)
      }
      markLiveMatchBugCompensationProcessed(account.game, account.createdAt)
      markRenewalWageRecalibrationProcessed(account.game, account.createdAt)
      accountYouthRevision.set(account, account.revision)
      const initialTeam = sharedWorld.teams?.[club.id]
      if (initialTeam && !previous) {
        account.game.roster = structuredClone(initialTeam.players).map((player) => ({
          ...player,
          contract: { clubId: 'player', wage: wageForPlayer(player), expiresSeason: account.game.season.index + 3 },
        }))
        account.game.lineup = structuredClone(initialTeam.lineup)
      }
      ensureClubShirtNumbers(account.game)
      const inheritedCupBonuses = sharedWorld.aiClubs?.[club.id]?.cupCeilingClaims
      if (inheritedCupBonuses && !previous) {
        ensurePve(account.game)
        account.game.pve!.cupCeilingClaims = { ...account.game.pve!.cupCeilingClaims, ...inheritedCupBonuses }
        ensureCupCeilingClaims(account.game)
      }
      forgetMarketAges(account)
      account.appliedMatchIds = previous?.appliedMatchIds ?? inheritedMatchIds(account.game, club.id)
      if (previous) {
        account.aiTakeoverKey = previous.aiTakeoverKey
        account.offerKey = previous.offerKey
        accountStore.replaceHolder(previous, account, club.id, club.initialName)
      } else db.accounts.push(account)
      sharedWorld.owners[club.id] = accountId
      if (sharedWorld.aiClubs?.[club.id]?.tycoon) delete sharedWorld.aiClubs[club.id].tycoon
      syncWorldTycoons(sharedWorld.world, sharedWorld.aiClubs, new Set(Object.keys(sharedWorld.owners)))
      recordRegistrationForIp(ip, account.id, account.createdAt)
      invalidateRegistrationClubsCache()
      persistWorld({ world: true, teams: true, immediate: true })
      const token = createSession(account.id)
      persistAccount(account)
      advanceAccount(account)
      await accountStore.flush()
      await sendJson(201, { token, user: publicAccount(account), revision: account.revision, clubCoaches: clubCoaches(), poll: pollClientView(account), serverTime: now(), ...buildTokenField(), game: publicGame(account) }, true)
      return
    }

    if (url.pathname === '/api/login' && req.method === 'POST') {
      const body = await readJsonBody(req)
      const username = String(body.username ?? '').trim().toLowerCase()
      const password = String(body.password ?? '')
      const account = db.accounts.find((item) => item.username.toLowerCase() === username)
      if (!account || isVacantSeat(account.id) || !verifyPassword(password, account.salt, account.passwordHash)) return json(res, 401, { error: '用户名或密码错误' })
      if (pendingAccountCommits.has(account.id) && !await confirmAccountCommit(account)) return json(res, 503, { error: '服务器存档尚未确认，请稍后重试' })
      touchAccountOnline(account, true)
      const token = createSession(account.id)
      advanceAccount(account)
      await accountStore.flush()
      await sendJson(200, { token, user: publicAccount(account), revision: account.revision, clubCoaches: clubCoaches(), poll: pollClientView(account), serverTime: now(), ...buildTokenField(), game: publicGame(account) }, true)
      return
    }

    if (url.pathname === '/api/agent/docs' && req.method === 'GET') {
      const docsPath = path.resolve('docs/agent-api.md')
      if (!fs.existsSync(docsPath)) return json(res, 404, { error: 'Agent 文档不存在' })
      res.writeHead(200, { 'Content-Type': 'text/markdown; charset=utf-8', 'Cache-Control': 'no-cache' })
      res.end(fs.readFileSync(docsPath))
      return
    }

    if (url.pathname === '/api/agent/token' && req.method === 'POST') {
      const account = accountFromToken(tokenFromRequest(req))
      if (!account) return json(res, 401, { error: '请先登录' })
      touchAccountOnline(account)
      if (!account.agentToken) {
        account.agentToken = createAgentToken()
        persistAccount(account)
      }
      await accountStore.flush()
      json(res, 200, { token: account.agentToken })
      return
    }

    if (url.pathname === '/api/agent/revoke' && req.method === 'POST') {
      const account = accountFromToken(tokenFromRequest(req))
      if (!account) return json(res, 401, { error: '请先登录' })
      touchAccountOnline(account)
      delete account.agentToken
      persistAccount(account)
      await accountStore.flush()
      json(res, 200, { ok: true })
      return
    }

    if (url.pathname.startsWith('/api/agent/')) {
      const agentAccount = agentAccountFromToken(tokenFromRequest(req))
      if (!agentAccount) return json(res, 401, { error: 'Agent 令牌无效，请在游戏账号面板重新生成' })
      if (pendingAccountCommits.has(agentAccount.id) && !await confirmAccountCommit(agentAccount)) return json(res, 503, { error: '服务器存档尚未确认，请稍后重试' })
      touchAccountOnline(agentAccount)
      const releaseAgentSlot = await acquireAgentSlot(agentAccount.id)
      try {
      // 联机时有教练执教的球队不能从 AI 购买入口买人，和转会页一致。
      const agentOptions: AgentOptions = {
        isManaged: (clubId) => !!sharedWorld.owners[clubId],
        transferGame: () => transferSnapshot(agentAccount),
        scoutGame: () => scoutingSnapshot(agentAccount),
        resolveScoutPlayer: resolveSharedPlayer,
        committedAuctions: () => reservedAuctionFunds(agentAccount),
        clubId: () => ownedClubId(agentAccount),
        accountId: agentAccount.id,
        teamsById: () => sharedWorld.teams,
        ratingsById: () => boardRatingsByClubId(),
        resolveMatchRecord: (record) => hydrateAccountMatchRecord(agentAccount.id, record),
        resolveLiveMatchState: (live, base, t) => liveTraceMatchState(live, base, leagueMatchClock(live, t)),
        chiefScoutIntel: () => chiefScoutIntelFor(agentAccount),
      }
      const agentState = () => {
        const live = !agentAccount.game.activeMatch ? liveMatchFor(agentAccount) : undefined
        const source = live ? { ...agentAccount.game, activeMatch: live } : agentAccount.game
        return withSharedMarket(agentView(source, now(), agentOptions), agentAccount)
      }
      if (url.pathname === '/api/agent/state' && req.method === 'GET') {
        advanceAccount(agentAccount)
        settleDueAuctions()
        await sendJson(200, { revision: agentAccount.revision, game: agentState() }, true)
        return
      }
      if (url.pathname === '/api/agent/action' && req.method === 'POST') {
        const body = await readJsonBody(req)
        advanceAccount(agentAccount)
        if (body.action === 'start_next_season' && agentAccount.game.world) {
          const outcome = agentAccount.game.season.finished
            ? (isSeasonRolloverReady(sharedWorld.world, now())
              ? rollSharedSeason(true)
              : { ok: false, error: '赛后休整还没结束：升级杯全部结束后或窗口结束后会自动开新赛季' })
            : now() - lastRollAt < 15_000
              ? { ok: true, alreadyRolled: true }
              : { ok: false, error: '本赛季尚未结束' }
          await sendJson(outcome.ok ? 200 : 400, { ...outcome, revision: agentAccount.revision, game: agentState() }, true)
          return
        }
        if (body.action === 'start_league' || body.action === 'simulate_round') return json(res, 400, { error: '联赛由服务器提前排队计算、开球 10 分钟后统一公布，不能手动开赛或模拟' })
        if (['auto_lineup', 'set_lineup', 'apply_lineup_preset', 'set_auto_subs', 'set_auto_shout', 'set_set_pieces'].includes(String(body.action)) && officialLineupLocked(agentAccount, now())) {
          await sendJson(400, { ok: false, error: '阵容已锁定：开赛前 30 分钟内不能修改，比赛由服务器自动结算', revision: agentAccount.revision, game: agentState() }, true)
          return
        }
        if (body.action === 'select_style_imprint') {
          const game = { ...agentAccount.game, roster: agentAccount.game.roster.map((player) => ({ ...player })) }
          const imprintId = typeof body.imprintId === 'string' && body.imprintId ? body.imprintId : body.id
          const outcome = selectStyleImprint(game, body.playerId, imprintId, styleImprintLocked(agentAccount, now()))
          if (!outcome.ok) {
            await sendJson(400, { ...outcome, revision: agentAccount.revision, game: agentState() }, true)
            return
          }
          if (outcome.changed) {
            agentAccount.game = game
            accountSync.delete(agentAccount)
            agentAccount.revision++
            agentAccount.lastUserRevision = agentAccount.revision
            agentAccount.updatedAt = now()
            pendingAccountCommits.set(agentAccount.id, Symbol('agent-style-imprint-commit'))
            persistAccount(agentAccount)
            if (!await confirmAccountCommit(agentAccount)) return json(res, 503, { error: '风格烙印保存尚未确认，请刷新检查' })
            publishClub(agentAccount)
            broadcast(agentAccount)
          }
          const updatedPlayer = agentAccount.game.roster.find((p) => p.id === body.playerId)
          await sendJson(200, {
            ok: true,
            changed: outcome.changed,
            result: { changed: outcome.changed, playerId: body.playerId, styleImprint: updatedPlayer ? playerView(updatedPlayer, agentAccount.game, now(), true).styleImprint : null },
            revision: agentAccount.revision,
            game: agentState(),
          }, true)
          return
        }
        if (body.action === 'release_player' && !agentAccount.game.activeMatch && liveMatchFor(agentAccount)) {
          await sendJson(400, { ok: false, error: '比赛进行中不能解约', revision: agentAccount.revision, game: agentState() }, true)
          return
        }
        if (body.action === 'youth_action') {
          const game = structuredClone(agentAccount.game)
          const outcome = applyYouthAction(game, body.youth, now(), officialLineupLocked(agentAccount, now()) || !!liveMatchFor(agentAccount), otherPlayersForYouthNaming(agentAccount))
          if (outcome.ok) {
            agentAccount.game = game
            accountSync.delete(agentAccount)
            agentAccount.revision++
            agentAccount.lastUserRevision = agentAccount.revision
            markYouthChanged(agentAccount)
            agentAccount.updatedAt = now()
            pendingAccountCommits.set(agentAccount.id, Symbol('youth-agent-commit'))
            persistAccount(agentAccount)
            if (!await confirmAccountCommit(agentAccount)) return json(res, 503, { error: '青训操作保存尚未确认，请刷新检查' })
            publishClub(agentAccount)
            broadcast(agentAccount)
          }
          await sendJson(outcome.ok ? 200 : 400, { ...outcome, revision: agentAccount.revision, game: agentState() }, true)
          return
        }
        if (body.action === 'set_youth_scout_region') {
          if (!isYouthScoutRegionId(body.region)) {
            await sendJson(400, { ok: false, error: '无效的青训球探大区 region', revision: agentAccount.revision, game: agentState() }, true)
            return
          }
          const staged = structuredClone(agentAccount.game)
          const outcome = setYouthScoutRegion(staged, body.region)
          if (!outcome.ok) {
            await sendJson(400, { ...outcome, revision: agentAccount.revision, game: agentState() }, true)
            return
          }
          if (outcome.cost > 0) {
            const reserved = reservedAuctionFunds(agentAccount)
            if (availableClubOperatingFunds(staged) < reserved) {
              await sendJson(400, { ok: false, error: `可用资金不足（当前有 ${reserved.toLocaleString()} 金币正被市场竞拍占用）`, revision: agentAccount.revision, game: agentState() }, true)
              return
            }
          }
          agentAccount.game = staged
          accountSync.delete(agentAccount)
          agentAccount.revision++
          agentAccount.lastUserRevision = agentAccount.revision
          markYouthChanged(agentAccount)
          agentAccount.updatedAt = now()
          pendingAccountCommits.set(agentAccount.id, Symbol('youth-scout-region-agent'))
          persistAccount(agentAccount)
          if (!await confirmAccountCommit(agentAccount)) return json(res, 503, { error: '青训大区切换保存尚未确认，请刷新检查' })
          broadcast(agentAccount)
          await sendJson(200, { ok: true, result: outcome, revision: agentAccount.revision, game: agentState() }, true)
          return
        }
        if (body.action === 'club_staff_action') {
          const staffAction = typeof body.staffAction === 'string' ? body.staffAction : typeof body.op === 'string' ? body.op : ''
          const staged = structuredClone(agentAccount.game)
          let outcome: { ok: true; cost?: number; buyout?: number; staff?: unknown } | { ok: false; error: string }
          if (staffAction === 'hire') {
            const candidateId = typeof body.candidateId === 'string' ? body.candidateId : ''
            if (!candidateId) {
              await sendJson(400, { ok: false, error: '请提供 candidateId', revision: agentAccount.revision, game: agentState() }, true)
              return
            }
            ensureStaffMarket(staged)
            outcome = hireClubStaff(staged, candidateId)
          } else if (staffAction === 'renew') {
            if (!isStaffRoleId(body.role)) {
              await sendJson(400, { ok: false, error: '无效的教练组席位 role', revision: agentAccount.revision, game: agentState() }, true)
              return
            }
            outcome = renewClubStaff(staged, body.role)
          } else if (staffAction === 'dismiss') {
            if (!isStaffRoleId(body.role)) {
              await sendJson(400, { ok: false, error: '无效的教练组席位 role', revision: agentAccount.revision, game: agentState() }, true)
              return
            }
            outcome = dismissClubStaff(staged, body.role)
          } else {
            await sendJson(400, { ok: false, error: 'staffAction 仅支持 hire / renew / dismiss', revision: agentAccount.revision, game: agentState() }, true)
            return
          }
          if (!outcome.ok) {
            await sendJson(400, { ...outcome, revision: agentAccount.revision, game: agentState() }, true)
            return
          }
          const spend = (outcome.cost ?? 0) + (outcome.buyout ?? 0)
          if (spend > 0) {
            const reserved = reservedAuctionFunds(agentAccount)
            if (availableClubOperatingFunds(staged) < reserved) {
              await sendJson(400, { ok: false, error: `可用资金不足（当前有 ${reserved.toLocaleString()} 金币正被市场竞拍占用）`, revision: agentAccount.revision, game: agentState() }, true)
              return
            }
          }
          agentAccount.game = staged
          accountSync.delete(agentAccount)
          agentAccount.revision++
          agentAccount.lastUserRevision = agentAccount.revision
          agentAccount.updatedAt = now()
          pendingAccountCommits.set(agentAccount.id, Symbol('club-staff-agent'))
          persistAccount(agentAccount)
          if (!await confirmAccountCommit(agentAccount)) return json(res, 503, { error: '教练组操作保存尚未确认，请刷新检查' })
          broadcast(agentAccount)
          await sendJson(200, { ok: true, result: outcome, revision: agentAccount.revision, game: agentState() }, true)
          return
        }
        if (body.action === 'buy_free_agent') return json(res, 400, { error: '联机时自由球星请走竞拍（bid_free_agent / proxy_bid_free_agent），普通自由球员可走 direct_sign_free_agent 直签' })
        if (body.action === 'bid_free_agent') {
          const bid = bidFor(agentAccount, body.playerId, body.amount)
          await sendJson(bid.ok ? 200 : 400, { ...bid, revision: agentAccount.revision, game: agentState() }, true)
          return
        }
        if (body.action === 'proxy_bid_free_agent') {
          const bid = proxyBidFor(agentAccount, body.playerId, body.maxBid ?? body.amount)
          await sendJson(bid.ok ? 200 : 400, { ...bid, revision: agentAccount.revision, game: agentState() }, true)
          return
        }
        if (body.action === 'direct_sign_free_agent') {
          const reply = directSignFreeAgentOnline(agentAccount, body.playerId)
          await sendJson(reply.status, { ...reply.payload, revision: agentAccount.revision, game: agentState() }, true)
          return
        }
        if (body.action === 'list_player_market') {
          settleDueAuctions()
          const playerId = typeof body.playerId === 'string' ? body.playerId : ''
          const askingPrice = typeof body.askingPrice === 'number' ? body.askingPrice : (typeof body.price === 'number' ? body.price : undefined)
          const result = createPlayerListing(market, agentAccount.game, agentAccount.id, playerId, askingPrice, now())
          if (result.ok) {
            persistMarket()
            broadcastMarket()
          }
          await sendJson(result.ok ? 200 : 400, { ...result, result, revision: agentAccount.revision, game: agentState() }, true)
          return
        }
        if (body.action === 'cancel_player_market_listing') {
          settleDueAuctions()
          const playerId = typeof body.playerId === 'string' ? body.playerId : ''
          const result = cancelPlayerListing(market, agentAccount.id, playerId, {
            allowForcedCancel: !isPlayerOnRelationshipStrike(agentAccount.game, playerId),
          })
          if (result.ok) {
            persistMarket()
            broadcastMarket()
          }
          await sendJson(result.ok ? 200 : 400, { ...result, result, revision: agentAccount.revision, game: agentState() }, true)
          return
        }
        /** 全服信息：世界页、球队详情里能看到的所有球队名单、积分榜与赛程。 */
        if (body.action === 'get_world') {
          await sendJson(200, { ok: true, result: worldSnapshot(agentAccount), revision: agentAccount.revision, game: agentState() }, true)
          return
        }
        if (body.action === 'get_world_club') {
          const targetId = String(body.clubId ?? body.teamId ?? '').trim()
          const club = sharedWorld.world.clubs.find((item) => item.id === targetId || item.squadKey === targetId)
          if (!club) {
            await sendJson(400, { ok: false, error: '找不到这支球队', revision: agentAccount.revision, game: agentState() }, true)
            return
          }
          advanceAllMatches()
          const derby = resolveDerbyInfo(agentAccount.game, club.id)
          await sendJson(200, { ok: true, result: { ...publicWorldClub(club, true), ...(derby ? { derby } : {}) }, revision: agentAccount.revision, game: agentState() }, true)
          return
        }
        if (body.action === 'get_match_predictions') {
          const t = now()
          refreshPredictions()
          const seasonIdx = sharedWorld.world.seasonIndex
          const slates: DailyPredictionSlate[] = (sharedWorld.predictions ?? [])
            .filter((s) => s.seasonIndex === seasonIdx)
            .slice(-8)
          const leaderboard = predictionLeaderboardFor(agentAccount.id, t)
          const eco = economyOf(agentAccount.game)
          const freeOnlyReasons: string[] = []
          if ((eco.wageArrears ?? 0) > 0) freeOnlyReasons.push('存在欠薪')
          if ((eco.ffpTaxArrears ?? 0) > 0) freeOnlyReasons.push('存在 FFP 欠税')
          if ((eco.transferDebtArrears ?? 0) > 0) freeOnlyReasons.push('存在转会分期欠款')
          const pred = ensurePlayerPredictions(agentAccount.game)
          await sendJson(200, {
            ok: true,
            result: {
              unlocked: isMatchPredictionUnlocked(seasonIdx),
              minSeason: MATCH_PREDICTION_MIN_SEASON,
              stakes: [...PREDICTION_STAKES],
              slots: PREDICTION_SLOT_META,
              freeOnly: freeOnlyReasons.length > 0,
              freeOnlyReason: freeOnlyReasons.length > 0 ? `${freeOnlyReasons.join('、')}，仅可使用免费档` : null,
              slates,
              tickets: pred.tickets.slice(-16),
              stats: {
                totalPicks: pred.stats.totalPicks,
                outcomeHits: pred.stats.outcomeHits,
                goalsHits: pred.stats.goalsHits,
                threeOfThreeCount: pred.stats.threeOfThreeCount,
                perfectSweepCount: pred.stats.perfectSweepCount,
                currentFullStreak: pred.stats.currentFullStreak,
                bestFullStreak: pred.stats.bestFullStreak,
              },
              leaderboard,
            },
            revision: agentAccount.revision,
            game: agentState(),
          }, true)
          return
        }
        if (body.action === 'submit_match_prediction') {
          const t = now()
          refreshPredictions()
          const slateId = typeof body.slateId === 'string' ? body.slateId : ''
          const slate = (sharedWorld.predictions ?? []).find((s) => s.slateId === slateId && s.seasonIndex === sharedWorld.world.seasonIndex)
          if (!slate) {
            await sendJson(400, { ok: false, error: '未找到对应期次的赛事预测题目，请先调用 get_match_predictions 刷新', revision: agentAccount.revision, game: agentState() }, true)
            return
          }
          const picks = Array.isArray(body.picks) ? (body.picks as PlayerPredictionPick[]) : []
          const staged = structuredClone(agentAccount.game)
          const outcome = validateAndSubmitPredictionTicket(staged, slate, picks, t)
          if (!outcome.ok) {
            await sendJson(400, { ok: false, error: outcome.error, revision: agentAccount.revision, game: agentState() }, true)
            return
          }
          if (outcome.deltaGold > 0) {
            const reserved = reservedAuctionFunds(agentAccount)
            if (economyOf(staged).balance < reserved) {
              await sendJson(400, { ok: false, error: `可用余额不足（当前有 ${reserved.toLocaleString()} 金币正被市场竞拍占用，可改选免费档或低档）`, revision: agentAccount.revision, game: agentState() }, true)
              return
            }
          }
          agentAccount.game = staged
          accountSync.delete(agentAccount)
          agentAccount.revision++
          agentAccount.lastUserRevision = agentAccount.revision
          agentAccount.updatedAt = t
          pendingAccountCommits.set(agentAccount.id, Symbol('predictions-agent-commit'))
          persistAccount(agentAccount)
          if (!await confirmAccountCommit(agentAccount)) return json(res, 503, { error: '预测提交保存尚未确认，请刷新检查' })
          broadcast(agentAccount)
          const slates = (sharedWorld.predictions ?? [])
            .filter((s) => s.seasonIndex === sharedWorld.world.seasonIndex)
            .slice(-8)
          const leaderboard = predictionLeaderboardFor(agentAccount.id, t)
          await sendJson(200, {
            ok: true,
            result: { ok: true, ticket: outcome.ticket, deltaGold: outcome.deltaGold, slates, leaderboard },
            revision: agentAccount.revision,
            game: agentState(),
          }, true)
          return
        }
        if (body.action === 'get_classic_cup') {
          const cup = classicCupForSeason()
          if (!cup || agentAccount.game.season.index !== cup.seasonIndex) {
            await sendJson(400, { ok: false, error: '本赛季未开放经典国家队杯', revision: agentAccount.revision, game: agentState() }, true)
            return
          }
          await sendJson(200, { ok: true, result: projectClassicCupFor(cup, agentAccount.id), revision: agentAccount.revision, game: agentState() }, true)
          return
        }
        if (body.action === 'get_pitch_cards_leaderboard') {
          await sendJson(200, { ok: true, result: pitchCardLeaderboardFor(agentAccount.id, now()), revision: agentAccount.revision, game: agentState() }, true)
          return
        }
        if (body.action === 'classic_cup_action') {
          const cup = classicCupForSeason()
          if (!cup || agentAccount.game.season.index !== cup.seasonIndex) {
            await sendJson(400, { ok: false, error: '本赛季未开放经典国家队杯', revision: agentAccount.revision, game: agentState() }, true)
            return
          }
          if (cup.seasonIndex !== sharedWorld.world.seasonIndex) {
            await sendJson(409, { ok: false, error: '活动赛季已变更，请刷新', revision: agentAccount.revision, game: agentState() }, true)
            return
          }
          const normalized = normalizeClassicCupActionBody(cup, agentAccount.id, body)
          if (!normalized.payload) {
            await sendJson(400, { ok: false, error: normalized.error ?? '经典国家队杯操作无效', revision: agentAccount.revision, game: agentState() }, true)
            return
          }
          const outcome = applyClassicCupAction(cup, agentAccount.id, normalized.payload, now())
          if (!outcome.ok) {
            await sendJson(400, { ok: false, error: outcome.error, revision: agentAccount.revision, game: agentState() }, true)
            return
          }
          persistClassicCup()
          await sendJson(200, { ok: true, result: projectClassicCupFor(cup, agentAccount.id), revision: agentAccount.revision, game: agentState() }, true)
          return
        }
        if (body.action === 'get_chat') {
          await sendJson(200, { ok: true, result: { messages: chatMessages }, revision: agentAccount.revision, game: agentState() }, true)
          return
        }
        if (body.action === 'send_chat') {
          const sent = postChat(agentAccount, body.text, body.share)
          await sendJson(sent.ok ? 200 : sent.status, { ...sent, ...(sent.ok ? { result: { message: sent.message, messages: chatMessages } } : {}), revision: agentAccount.revision, game: agentState() }, true)
          return
        }
        if (body.action === 'get_spectate_list') {
          await sendJson(200, { ok: true, result: spectateList(now()), revision: agentAccount.revision, game: agentState() }, true)
          return
        }
        if (body.action === 'get_spectate_state') {
          const matchId = typeof body.matchId === 'string' ? body.matchId : ''
          const found = spectateMatchOf(matchId)
          if (!found.ok) {
            await sendJson(found.status, { ok: false, error: found.error, revision: agentAccount.revision, game: agentState() }, true)
            return
          }
          const readNonNegInt = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined
          const state = spectateStateOf(found.value, {
            sinceRev: typeof body.sinceRev === 'string' ? body.sinceRev : undefined,
            sinceLog: readNonNegInt(body.sinceLog),
            sinceCommentary: readNonNegInt(body.sinceCommentary),
            sinceFrame: readNonNegInt(body.sinceFrame),
          })
          await sendJson(200, { ok: true, result: state, revision: agentAccount.revision, game: agentState() }, true)
          return
        }
        if (body.action === 'send_spectate_danmaku') {
          const matchId = typeof body.matchId === 'string' ? body.matchId : ''
          const found = spectateMatchOf(matchId)
          if (!found.ok) {
            await sendJson(found.status, { ok: false, error: found.error, revision: agentAccount.revision, game: agentState() }, true)
            return
          }
          if (found.value.broadcast.status !== 'live') {
            const status = found.value.broadcast.status === 'finished' ? 409 : 425
            const error = found.value.broadcast.status === 'finished' ? '直播已结束' : '直播尚未开始'
            await sendJson(status, { ok: false, error, revision: agentAccount.revision, game: agentState() }, true)
            return
          }
          const text = normalizeSpectateDanmaku(body.text)
          if (!text) {
            await sendJson(400, { ok: false, error: `弹幕需为 1–${SPECTATE_DANMAKU_MAX} 个字`, revision: agentAccount.revision, game: agentState() }, true)
            return
          }
          const t = now()
          const rate = spectateRooms.checkRate(matchId, agentAccount.id, t)
          if (!rate.ok) {
            res.setHeader('Retry-After', String(Math.max(1, Math.ceil(rate.retryAfterMs / 1000))))
            await sendJson(429, { ok: false, error: rate.error, revision: agentAccount.revision, game: agentState() }, true)
            return
          }
          const message: SpectateDanmaku = {
            id: `d-${crypto.randomBytes(8).toString('hex')}`,
            matchId,
            userId: agentAccount.id,
            userName: agentAccount.username,
            clubName: agentAccount.game.clubName,
            text,
            at: t,
          }
          spectateRooms.append(matchId, message)
          const payload = `data: ${JSON.stringify({ type: 'spectate-danmaku', matchId, message, serverTime: t })}\n\n`
          for (const client of spectateRooms.subscribers(matchId)) sendClientRaw(client, payload)
          await sendJson(200, { ok: true, result: { message, messages: spectateRooms.recent(matchId).slice(-SPECTATE_STATE_DANMAKU_LIMIT), serverTime: t }, revision: agentAccount.revision, game: agentState() }, true)
          return
        }
        if (body.action === 'use_pro_medical_team') {
          if (typeof body.playerId !== 'string' || !body.playerId) {
            await sendJson(400, { ok: false, error: '球员 ID 无效', revision: agentAccount.revision, game: agentState() }, true)
            return
          }
          const at = now()
          const staged = stageProMedicalTeam(agentAccount, body.playerId, at, officialLineupLocked(agentAccount, at) || !!liveMatchFor(agentAccount))
          if (!staged.ok) {
            await sendJson(400, { ok: false, error: staged.error, revision: agentAccount.revision, game: agentState() }, true)
            return
          }
          const { game, until, injuryKey, previousBookUntil, previousHealed } = staged
          const book = sharedWorld.matchBook!
          // 保留旧伤停作为“已处理”标记：旧页面若带着更长的伤停回来，保存时会被丢弃，不能覆盖缩短结果。
          const staleUntil = Math.max(previousBookUntil ?? 0, previousHealed ?? 0, agentAccount.game.injuries?.[injuryKey] ?? 0)
          book.injuries[injuryKey] = until
          book.healedInjuries ??= {}
          book.healedInjuries[injuryKey] = staleUntil
          syncUnlockedAchievements(game, at)
          const revision = agentAccount.revision + 1
          const updated = { game, revision, lastUserRevision: revision, updatedAt: at }
          sharedMatchBookVersion++
          worldDirty = true
          worldPendingScopes.add('matchBook')
          try {
            flushWorldSync(false, { ...agentAccount, ...updated })
          } catch (error) {
            if (previousBookUntil === undefined) delete book.injuries[injuryKey]
            else book.injuries[injuryKey] = previousBookUntil
            if (previousHealed === undefined) delete book.healedInjuries?.[injuryKey]
            else (book.healedInjuries ??= {})[injuryKey] = previousHealed
            scheduleWorldWrite()
            console.error('Agent 专业医疗团队存档提交失败', error)
            return json(res, 503, { error: '专业医疗团队操作未保存，请稍后重试' })
          }
          Object.assign(agentAccount, updated)
          ephemeralRevisionDirty.delete(agentAccount.id)
          accountSync.delete(agentAccount)
          publishClub(agentAccount)
          broadcast(agentAccount)
          await sendJson(200, { ok: true, result: { playerId: body.playerId, until }, revision: agentAccount.revision, game: agentState() }, true)
          return
        }
        if (body.action === 'heal_minor_injury') {
          if (typeof body.playerId !== 'string' || !body.playerId) {
            await sendJson(400, { ok: false, error: '球员 ID 无效', revision: agentAccount.revision, game: agentState() }, true)
            return
          }
          const at = now()
          const game = structuredClone(agentAccount.game)
          const player = game.roster.find(item => item.id === body.playerId)
          const book = sharedWorld.matchBook!
          const id = player && personKey(player)
          const sharedUntil = id ? book.injuries[id] : undefined
          if (id && sharedUntil !== undefined) {
            const injuries = game.injuries ??= {}
            injuries[id] = Math.max(injuries[id] ?? 0, sharedUntil)
          }
          const cupBan = player && Object.values(book.cupDiscipline ?? {}).some(discipline =>
            (discipline?.suspensions[player.id]?.matches ?? 0) > 0)
          const outcome = cupBan ? { ok: false as const, error: '停赛球员不可使用理疗券' }
            : healMinorInjury(game, body.playerId, at, officialLineupLocked(agentAccount, at) || !!liveMatchFor(agentAccount))
          if (!outcome.ok) {
            await sendJson(400, { ...outcome, revision: agentAccount.revision, game: agentState() }, true)
            return
          }
          const injuryKey = id!
          const previousHealed = book.healedInjuries
          book.healedInjuries = Object.fromEntries(Object.entries(previousHealed ?? {}).filter(([, until]) => until > at))
          book.healedInjuries[injuryKey] = Math.max(previousHealed?.[injuryKey] ?? 0, sharedUntil ?? 0, agentAccount.game.injuries?.[injuryKey] ?? 0)
          delete book.injuries[injuryKey]
          syncUnlockedAchievements(game, at)
          const revision = agentAccount.revision + 1
          const updated = { game, revision, lastUserRevision: revision, updatedAt: at }
          sharedMatchBookVersion++
          worldDirty = true
          worldPendingScopes.add('matchBook')
          try {
            flushWorldSync(false, { ...agentAccount, ...updated })
          } catch (error) {
            if (sharedUntil !== undefined) book.injuries[injuryKey] = sharedUntil
            book.healedInjuries = previousHealed
            scheduleWorldWrite()
            console.error('Agent 理疗存档提交失败', error)
            return json(res, 503, { error: '理疗操作未保存，请稍后重试' })
          }
          Object.assign(agentAccount, updated)
          ephemeralRevisionDirty.delete(agentAccount.id)
          accountSync.delete(agentAccount)
          publishClub(agentAccount)
          broadcast(agentAccount)
          await sendJson(200, { ...outcome, result: outcome, revision: agentAccount.revision, game: agentState() }, true)
          return
        }
        if (body.action === 'equip_club_cosmetics') {
          const clubId = ownedClubId(agentAccount)
          if (!clubId) {
            await sendJson(400, { ok: false, error: '找不到本队', revision: agentAccount.revision, game: agentState() }, true)
            return
          }
          const game = structuredClone(agentAccount.game)
          const payload = body.cosmetics && typeof body.cosmetics === 'object' && !Array.isArray(body.cosmetics) ? body.cosmetics : body
          const outcome = equipClubCosmetics(game, payload)
          if (!outcome.ok) {
            await sendJson(400, { ...outcome, revision: agentAccount.revision, game: agentState() }, true)
            return
          }
          const at = now()
          syncUnlockedAchievements(game, at)
          const revision = agentAccount.revision + 1
          const updated = { game, revision, lastUserRevision: revision, updatedAt: at }
          try {
            accountStore.writeWorldPartsSync([], [], { ...agentAccount, ...updated })
          } catch (error) {
            console.error('Agent 外观存档提交失败', error)
            return json(res, 503, { error: '外观未保存，请稍后重试' })
          }
          Object.assign(agentAccount, updated)
          ephemeralRevisionDirty.delete(agentAccount.id)
          accountSync.delete(agentAccount)
          publishClub(agentAccount)
          pullSharedWorld(agentAccount)
          const event = `data: ${JSON.stringify({ type: 'club-cosmetics', clubId, ...publicClubCosmetics(agentAccount.game.cosmetics) })}\n\n`
          for (const group of clients.values()) for (const client of group) sendClientRaw(client, event)
          broadcast(agentAccount)
          await sendJson(200, { ok: true, result: { equipped: publicClubCosmetics(agentAccount.game.cosmetics) }, revision: agentAccount.revision, game: agentState() }, true)
          return
        }
        if (body.action === 'start_scout_expedition') {
          settleDueAuctions()
          const t = now()
          const expConfig = SCOUT_EXPEDITION_LEVELS.find((item) => item.level === body.level)
          const expFee = expConfig ? effectiveScoutFee(agentAccount.game, expConfig.fee) : undefined
          if (expFee !== undefined && !checkTransferBudget(agentAccount.game, expFee, reservedAuctionFunds(agentAccount)).ok) {
            await sendJson(400, { ok: false, error: '可用转会预算与余额不足，其他领先的竞拍已占用部分资金', revision: agentAccount.revision, game: agentState() }, true)
            return
          }
          const nextGame = structuredClone(agentAccount.game)
          const resExp = startScoutExpedition(nextGame, offMarketScoutPool(t), body.position ?? 'ALL', body.level, t)
          if (!resExp.ok || !resExp.expedition) {
            await sendJson(400, { ok: false, error: resExp.error ?? '无法发起球探外派', revision: agentAccount.revision, game: agentState() }, true)
            return
          }
          resExp.expedition.id = `exp-${agentAccount.id}-${resExp.expedition.id}`
          agentAccount.game = nextGame
          accountSync.delete(agentAccount)
          agentAccount.revision++
          agentAccount.lastUserRevision = agentAccount.revision
          agentAccount.updatedAt = t
          pendingAccountCommits.set(agentAccount.id, Symbol('agent-expedition-commit'))
          persistAccount(agentAccount)
          if (!await confirmAccountCommit(agentAccount)) return json(res, 503, { error: '服务器保存失败，操作状态未确认，请稍后重试' })
          broadcast(agentAccount)
          const visible = visibleScoutExpeditions(agentAccount.game, t, resolveSharedPlayer).find((item) => item.id === resExp.expedition!.id)
          await sendJson(200, { ok: true, result: { expedition: visible, balance: economyOf(agentAccount.game).balance }, revision: agentAccount.revision, game: agentState() }, true)
          return
        }
        if (body.action === 'launch_scout_expedition_auction') {
          if (agentAccount.game.activeMatch && !agentAccount.game.activeMatch.context.isLeague) {
            await sendJson(400, { ok: false, error: '比赛进行中不能发起竞拍', revision: agentAccount.revision, game: agentState() }, true)
            return
          }
          settleDueAuctions()
          const t = now()
          const checked = validateScoutExpeditionLaunch(agentAccount.game, body.expeditionId, body.playerId, t)
          if (!checked.ok) {
            await sendJson(400, { ok: false, error: checked.error, revision: agentAccount.revision, game: agentState() }, true)
            return
          }
          const targetId = checked.candidate.playerId
          if (onSomeRoster(targetId)) {
            await sendJson(400, { ok: false, error: `${checked.candidate.playerName} 已被其他俱乐部签下，无法发起竞拍`, revision: agentAccount.revision, game: agentState() }, true)
            return
          }
          if (market.auctions.some((item) => item.playerId === targetId)) {
            await sendJson(400, { ok: false, error: `${checked.candidate.playerName} 已进入公开竞拍，请直接参与竞拍`, revision: agentAccount.revision, game: agentState() }, true)
            return
          }
          let promotedFromReserve = false
          let poolPlayer = market.pool.find((item) => item.id === targetId)
          if (!poolPlayer) {
            const reserve = (sharedWorld.reserveStars ?? []).find((item) => item.id === targetId)
            if (reserve) {
              poolPlayer = untrainedPlayer(reserve)
              promotedFromReserve = true
            }
          }
          if (!poolPlayer) {
            await sendJson(400, { ok: false, error: `${checked.candidate.playerName} 已离开候选池，无法发起竞拍`, revision: agentAccount.revision, game: agentState() }, true)
            return
          }
          const bidAmount = body.amount === undefined || body.amount === null || body.amount === '' ? minimumBid(poolPlayer, undefined, sharedWorld.world.seasonIndex) : Number(body.amount)
          if (promotedFromReserve) market.pool.push(poolPlayer)
          const nextGame = structuredClone(agentAccount.game)
          const bid = placeBid(market, nextGame, agentAccount.id, targetId, bidAmount, t)
          if (!bid.ok) {
            if (promotedFromReserve) market.pool.pop()
            await sendJson(400, { ok: false, error: bid.error, revision: agentAccount.revision, game: agentState() }, true)
            return
          }
          if (promotedFromReserve) {
            sharedWorld.reserveStars = (sharedWorld.reserveStars ?? []).filter((item) => item.id !== targetId)
            persistWorld({ world: true, teams: false, matchBook: false })
          }
          const targetExp = nextGame.scoutExpeditions?.find((item) => item.id === checked.expedition.id)
          const targetCand = targetExp?.candidates.find((item) => item.playerId === targetId)
          if (targetCand) targetCand.launchedAt = t
          agentAccount.game = nextGame
          accountSync.delete(agentAccount)
          agentAccount.revision++
          agentAccount.lastUserRevision = agentAccount.revision
          agentAccount.updatedAt = t
          market.version++
          persistMarket()
          persistAccount(agentAccount)
          broadcastMarket()
          broadcast(agentAccount)
          await sendJson(200, { ok: true, result: { auction: bid.auction, playerId: targetId, amount: bidAmount }, revision: agentAccount.revision, game: agentState() }, true)
          return
        }
        if (body.action === 'delete_scout_expedition') {
          const expeditionId = typeof body.expeditionId === 'string' ? body.expeditionId : ''
          const outcome = deleteScoutExpedition(agentAccount.game, expeditionId, now())
          if (outcome.ok) syncAccountMutation(agentAccount, false)
          await sendJson(outcome.ok ? 200 : 400, { ...outcome, result: outcome, revision: agentAccount.revision, game: agentState() }, true)
          return
        }
        if (body.action === 'sign_club_player' || body.action === 'respond_offer') {
          const reply = body.action === 'sign_club_player' ? buyFromAIClub(agentAccount, body) : answerOffer(agentAccount, body)
          await sendJson(reply.status, { ...reply.payload, result: reply.payload, revision: agentAccount.revision, game: agentState() }, true)
          return
        }
        if (body.action === 'transfer_intel') {
          const reply = transferIntelOnline(agentAccount, String(body.teamId ?? ''), String(body.playerId ?? ''))
          await sendJson(reply.status, { ...reply.payload, result: reply.payload, revision: agentAccount.revision, game: agentState() }, true)
          return
        }
        if (body.action === 'transfer_negotiate') {
          const reply = transferNegotiateOnline(agentAccount, body)
          await sendJson(reply.status, { ...reply.payload, result: reply.payload, revision: agentAccount.revision, game: agentState() }, true)
          return
        }
        if (body.action === 'trigger_release_clause') {
          const reply = releaseClauseOnline(agentAccount, body)
          await sendJson(reply.status, { ...reply.payload, result: reply.payload, revision: agentAccount.revision, game: agentState() }, true)
          return
        }
        if (body.action === 'sign_bosman') {
          const reply = bosmanOnline(agentAccount, body)
          await sendJson(reply.status, { ...reply.payload, result: reply.payload, revision: agentAccount.revision, game: agentState() }, true)
          return
        }
        if (body.action === 'offer_player_out') {
          const out = offerPlayerOutToClubs({
            game: agentAccount.game,
            playerId: String(body.playerId ?? ''),
            clubs: sharedMarketClubs(undefined, now()),
            askingPrice: typeof body.askingPrice === 'number' ? body.askingPrice : undefined,
            quickClear: body.quickClear === true,
            now: now(),
            season: serverSeason(),
            round: settledWorldRound(),
          })
          if (out.ok) syncAccountMutation(agentAccount, false)
          await sendJson(out.ok ? 200 : 400, { ...out, result: out, revision: agentAccount.revision, game: agentState() }, true)
          return
        }
        if (body.action === 'offer_bidwar') {
          const out = offerOutAtExistingOffer({
            game: agentAccount.game,
            offerId: String(body.offerId ?? ''),
            clubs: sharedMarketClubs(undefined, now()),
            now: now(),
            season: serverSeason(),
            round: settledWorldRound(),
          })
          if (out.ok) syncAccountMutation(agentAccount, false)
          await sendJson(out.ok ? 200 : 400, { ...out, result: out, revision: agentAccount.revision, game: agentState() }, true)
          return
        }
        if (body.action === 'counter_offer') {
          const offer = agentAccount.game.transferOffers?.find(o => o.id === String(body.offerId ?? ''))
          const buyer = offer ? sharedMarketClubs([offer.clubId], now())[0] : undefined
          const res = counterIncomingOffer({
            game: agentAccount.game,
            offerId: String(body.offerId ?? ''),
            counter: body.structured as StructuredOffer,
            buyer,
            now: now(),
            season: serverSeason(),
            round: settledWorldRound(),
          })
          if (res.ok) syncAccountMutation(agentAccount, res.status === 'accepted')
          await sendJson(res.ok ? 200 : 400, { ...res, result: res, revision: agentAccount.revision, game: agentState() }, true)
          return
        }
        if (body.action === 'loan_action') {
          const reply = loanActionOnline(agentAccount, body)
          await sendJson(reply.status, { ...reply.payload, result: reply.payload, revision: agentAccount.revision, game: agentState() }, true)
          return
        }
        if (body.action === 'rename_club') {
          const renamed = renameClub(agentAccount, body.name)
          await sendJson(renamed.ok ? 200 : renamed.status, { ...renamed, revision: agentAccount.revision, game: agentState() }, true)
          return
        }
        if (body.action === 'choose_club') {
          return json(res, 400, { error: '注册完成后不允许换队，球队只能在注册时选择' })
        }
        if (['get_pve', 'start_peak_challenge', 'start_legend_challenge', 'claim_peak_reward', 'tour_action'].includes(String(body.action))) {
          await loadPveContent()
        }
        if (body.action === 'season_event_action') {
          const evPayload = body.event && typeof body.event === 'object' && !Array.isArray(body.event)
            ? body.event as Record<string, unknown>
            : undefined
          const evAction = typeof evPayload?.action === 'string' ? evPayload.action : ''
          if (evAction.startsWith('pitch_cards_')) {
            const at = now()
            const game = structuredClone(agentAccount.game)
            const prevMatchEnded = Boolean(game.seasonEvents?.pitchCards?.activeMatch?.ended)
            const ghostPool: PitchCardGhostSnapshot[] | undefined =
              evAction === 'pitch_cards_start'
                ? pitchCardGhostPoolFor(agentAccount.id)
                : undefined
            const evOutcome = applySeasonEventAction(game, evPayload, at, {
              ghostPool,
              selfGhostId: `ghost:${agentAccount.id}`,
            })
            if (!evOutcome.ok) {
              await sendJson(400, { ...evOutcome, revision: agentAccount.revision, game: agentState() }, true)
              return
            }
            const finishedPitchMatch = game.seasonEvents?.pitchCards?.activeMatch
            if (
              !prevMatchEnded &&
              finishedPitchMatch?.ended &&
              finishedPitchMatch.winReason !== 'draw' &&
              finishedPitchMatch.mode === 'ranked' &&
              finishedPitchMatch.opponentGhostId.startsWith('ghost:')
            ) {
              const defenderId = finishedPitchMatch.opponentGhostId.slice('ghost:'.length)
              const defender = db.accounts.find((other) => other.id === defenderId)
              if (defender?.game.seasonEvents?.seasonIndex === game.season.index && defender.game.seasonEvents.pitchCards) {
                recordPitchCardDefenseResult(
                  defender.game.seasonEvents.pitchCards,
                  game.clubName || '挑战者',
                  finishedPitchMatch.winner === 1,
                  `${finishedPitchMatch.sides[0].score}:${finishedPitchMatch.sides[1].score}`,
                  at,
                )
                defender.revision++
                defender.updatedAt = at
                persistAccount(defender)
              }
            }
            agentAccount.game = game
            accountSync.delete(agentAccount)
            agentAccount.revision++
            agentAccount.lastUserRevision = agentAccount.revision
            agentAccount.updatedAt = at
            pendingAccountCommits.set(agentAccount.id, Symbol('agent-season-events-commit'))
            persistAccount(agentAccount)
            if (!await confirmAccountCommit(agentAccount)) return json(res, 503, { error: '服务器保存尚未确认，请刷新检查，勿重复操作' })
            broadcast(agentAccount)
            await sendJson(200, { ok: true, result: evOutcome, revision: agentAccount.revision, game: agentState() }, true)
            return
          }
        }
        if (body.action === 'tour_action') {
          const rawTour = body.tour && typeof body.tour === 'object' && !Array.isArray(body.tour)
            ? body.tour as Record<string, unknown>
            : undefined
          if (!rawTour) {
            await sendJson(400, { ok: false, error: '请提供 tour 操作对象', revision: agentAccount.revision, game: agentState() }, true)
            return
          }
          const at = now()
          const curTours = toursFor(agentAccount.game, at)
          const tourAction: TourRequest = {
            ...(rawTour as TourRequest),
            season: typeof rawTour.season === 'number' ? rawTour.season : curTours.season,
            revision: typeof rawTour.revision === 'number' ? rawTour.revision : curTours.revision,
          }
          const failTour = (error: string) =>
            sendJson(400, { ok: false, error, revision: agentAccount.revision, game: agentState() }, true)
          if (tourAction.type === 'play') {
            if (agentAccount.game.activeMatch || liveMatchFor(agentAccount)) {
              await failTour('请先结束当前比赛')
              return
            }
            const current = () =>
              tourAction.season === toursFor(agentAccount.game, now()).season &&
              tourAction.revision === (agentAccount.game.tours?.revision ?? 0)
            if (!current() || !agentAccount.game.tours) {
              await failTour('挑战进度已更新，请刷新')
              return
            }
            try {
              const result = await tourWorker.tour(structuredClone(tourSnapshot(agentAccount.game)), tourAction, at)
              if (!current()) {
                await failTour('赛季或挑战进度已变化，请刷新')
                return
              }
              agentAccount.game.tours = result
              syncTourHonours(agentAccount.game)
            } catch (error) {
              await failTour(error instanceof Error ? error.message : '挑战比赛未完成')
              return
            }
          } else {
            const result = applyTour(agentAccount.game, tourAction, at)
            if (!result.ok) {
              await failTour(result.error ?? '挑战操作未完成')
              return
            }
          }
          agentAccount.revision++
          agentAccount.lastUserRevision = agentAccount.revision
          agentAccount.updatedAt = now()
          persistAccount(agentAccount)
          await accountStore.flush(agentAccount.id)
          publishClub(agentAccount)
          broadcast(agentAccount)
          await sendJson(200, { ok: true, result: { ok: true, tours: toursFor(agentAccount.game, now()) }, revision: agentAccount.revision, game: agentState() }, true)
          return
        }
        let outcome: ReturnType<typeof applyAgentAction>
        const previousRoster = new Set(agentAccount.game.roster.map((player) => player.id))
        const previousTeams = agentAccount.game.aiTeams
        if (body.action === 'start_world_friendly') {
          // 和世界页“约战”一样：对手名单由服务器给出，可以约全服任意一支球队（含别的教练执教的）。
          const found = friendlyTeamFor(agentAccount, String(body.clubId ?? ''))
          outcome = 'error' in found ? { ok: false, error: found.error } : startChallengeWithOpponent(agentAccount.game, found.team, now())
        } else if (body.action === 'match_shout' && !agentAccount.game.activeMatch && liveMatchFor(agentAccount)) {
          const liveRes = applyLivePreplayedShout(agentAccount, body.kind, body.targetPlayerId, body.clientRequestId)
          await sendJson(liveRes.ok ? 200 : 400, { ...liveRes, ...(liveRes.ok ? { result: liveRes } : {}), revision: agentAccount.revision, game: agentState() }, true)
          return
        } else if (body.action === 'get_match' && !body.matchId && !agentAccount.game.activeMatch) {
          const live = liveMatchFor(agentAccount)
          const source = live ? { ...agentAccount.game, activeMatch: live } : agentAccount.game
          outcome = applyAgentAction(source, body, now(), agentOptions)
        } else if (body.action === 'run_batch_training') {
          const batchAt = now()
          const snapshotPoints = agentAccount.game.trainingPoints ?? 0
          const snapshot = buildTrainingGameSnapshot(agentAccount.game)
          const batchReply = await trainingWorker.batchTraining(snapshot, body, batchAt)
          if (closed) return json(res, 503, { error: '服务器正在关闭，请稍后重试' })
          outcome = batchReply.outcome
          if (outcome.ok) applyBatchTrainingWorkerResult(agentAccount.game, batchReply, snapshotPoints, batchAt)
        } else {
          outcome = applyAgentAction(body.action === 'preview_signing' ? transferSnapshot(agentAccount) : agentAccount.game, body, now(), agentOptions)
        }
        if (outcome.ok) commitAiSignings(previousRoster, previousTeams, agentAccount.game)
        if (outcome.ok && !['get_player', 'get_match', 'get_pve', 'preview_training', 'preview_signing', 'get_scout_reports', 'get_player_satisfaction', 'get_world_club', 'get_classic_cup', 'get_pitch_cards_leaderboard', 'get_pitch_cards_catalog', 'get_match_predictions'].includes(String(body.action))) {
          publishClub(agentAccount)
          agentAccount.revision++
          const leagueOnly = agentAccount.game.activeMatch?.context.isLeague && ['start_league', 'set_match_tactics', 'set_match_auto_subs', 'substitute'].includes(String(body.action))
          if (!leagueOnly) agentAccount.lastUserRevision = agentAccount.revision
          agentAccount.updatedAt = now()
          persistAccount(agentAccount)
          broadcast(agentAccount)
        }
        absorbInto(agentAccount)
        await sendJson(outcome.ok ? 200 : 400, { ...outcome, revision: agentAccount.revision, game: agentState() }, true)
        return
      }
      json(res, 404, { error: 'Agent 接口不存在' })
      return
      } finally {
        releaseAgentSlot()
      }
    }

    const account = accountFromToken(tokenFromRequest(req))
    if (!account) return json(res, 401, { error: '请先登录' })
    if (pendingAccountCommits.has(account.id) && !await confirmAccountCommit(account)) return json(res, 503, { error: '服务器存档尚未确认，请稍后重试' })
    touchAccountOnline(account)
    touchBrowserActivity(account.id)

    if (url.pathname === '/api/world/next-season' && req.method === 'POST') {
      advanceAccount(account)
      const postseasonOver = isSeasonRolloverReady(sharedWorld.world, now())
      const outcome = account.game.season.finished
        ? (postseasonOver
          ? rollSharedSeason(true)
          : { ok: false, error: '赛后休整还没结束：先踢升级杯/友谊赛，窗口结束会自动开新赛季' })
        // 服务器刚刚自动换过季了：这个请求是幂等的空操作，不该报错。
        : now() - lastRollAt < 15_000
          ? { ok: true, alreadyRolled: true }
          : { ok: false, error: '本赛季尚未结束' }
      await sendJson(outcome.ok ? 200 : 400, { ...outcome, revision: account.revision, game: publicGame(account) }, true)
      return
    }

    /** 友谊赛对手：联机时由服务器给出权威名单（含其他教练的球队），状态类信息不外发。 */
    if (url.pathname === '/api/world/friendly-team' && req.method === 'POST') {
      advanceAccount(account)
      const body = await readJsonBody(req)
      const found = friendlyTeamFor(account, String(body.clubId ?? ''))
      if ('error' in found) return json(res, found.status, { error: found.error })
      await sendJson(200, { team: found.team })
      return
    }

    /** 旧客户端入口保留明确报错；浏览器和 Agent 都不能在注册后换队。 */
    if (url.pathname === '/api/world/choose-club' && req.method === 'POST') {
      return json(res, 400, { error: '注册完成后不允许换队，球队只能在注册时选择' })
    }

    if (url.pathname === '/api/transfer/ai-offers' && req.method === 'GET') {
      advanceAccount(account)
      await sendJson(200, { offers: transferOffers(account) }, true)
      return
    }

    if (url.pathname === '/api/transfer/ai-buy' && req.method === 'POST') {
      advanceAccount(account)
      const reply = buyFromAIClub(account, await readJsonBody(req))
      await sendJson(reply.status, reply.status === 200 ? { ...reply.payload, revision: account.revision, game: publicGame(account) } : { ...reply.payload, revision: account.revision }, true)
      return
    }

    if (url.pathname === '/api/transfer/not-for-sale' && req.method === 'POST') {
      advanceAccount(account)
      const reply = toggleNotForSale(account, await readJsonBody(req))
      await sendJson(reply.status, reply.status === 200 ? { ...reply.payload, revision: account.revision, game: publicGame(account) } : { ...reply.payload, revision: account.revision }, true)
      return
    }

    if (url.pathname === '/api/contract/auto-renew' && req.method === 'POST') {
      advanceAccount(account)
      const reply = toggleAutoRenew(account, await readJsonBody(req))
      await sendJson(reply.status, reply.status === 200 ? { ...reply.payload, revision: account.revision, game: publicGame(account) } : { ...reply.payload, revision: account.revision }, true)
      return
    }

    const reqClientSource = String(req.headers['x-fm-client'] ?? '').slice(0, 128) || undefined
    const reqSlim = req.headers['x-fm-slim'] === '1'
    const reqBaseRevRaw = req.headers['x-fm-base-rev']
    const reqBaseRev = typeof reqBaseRevRaw === 'string' && /^\d+$/.test(reqBaseRevRaw) ? Number(reqBaseRevRaw) : undefined
    const TRANSFER_DEAL_PATCH_KEYS: readonly (keyof GameState)[] = [
      'roster', 'lineup', 'autoSubs', 'cards', 'economy', 'board', 'ffp', 'satisfaction',
      'negotiationSessions', 'transferLedger', 'transferNews', 'transferOffers',
      'notForSalePlayerIds', 'offerCooldowns', 'offerOfficeDialog', 'aiClubs', 'aiTeams', 'world',
    ]
    const sendSlimActionReply = async (
      status: number,
      payload: Record<string, unknown>,
      prevRevision: number,
      patchKeys: readonly (keyof GameState)[],
    ) => {
      const mutated = account.revision !== prevRevision
      if (!mutated && status >= 400 && reqSlim) {
        await sendJson(status, { ...payload, revision: account.revision, serverTime: now() })
        return
      }
      if (reqSlim && reqBaseRev !== undefined && reqBaseRev === prevRevision) {
        if (!mutated) {
          await sendJson(status, { ...payload, revision: account.revision, baseRevision: prevRevision, patchComplete: true, patch: {}, serverTime: now() })
          return
        }
        const projected = publicGame(account)
        const patch: Record<string, unknown> = {}
        const remove: string[] = []
        for (const key of patchKeys) {
          const val = (projected as unknown as Record<string, unknown>)[key as string]
          if (val === undefined) remove.push(key as string)
          else patch[key as string] = val
        }
        await sendJson(status, {
          ...payload,
          revision: account.revision,
          baseRevision: prevRevision,
          patchComplete: true,
          patch,
          ...(remove.length ? { remove } : {}),
          serverTime: now(),
        }, patchKeys.length > 5)
        return
      }
      await sendJson(status, { ...payload, revision: account.revision, game: publicGame(account), serverTime: now() }, true)
    }

    if (url.pathname === '/api/transfer/offer' && req.method === 'POST') {
      const body = await readJsonBody(req)
      const accept = body.accept === true
      // 拒绝报价仅改动报价/冷却/满意度状态，不触发整轮 advanceAccount 重算；接受报价保持 advanceAccount 校验。
      if (accept) advanceAccount(account)
      const prevRev = account.revision
      const reply = answerOffer(account, body, reqClientSource)
      const patchKeys: readonly (keyof GameState)[] = accept
        ? TRANSFER_DEAL_PATCH_KEYS
        : ['transferOffers', 'offerCooldowns', 'notForSalePlayerIds', 'offerOfficeDialog', 'satisfaction', 'satisfactionSeq', 'roster']
      await sendSlimActionReply(reply.status, reply.payload, prevRev, patchKeys)
      return
    }

    if (url.pathname === '/api/ffp/registration' && req.method === 'POST') {
      const body = await readJsonBody(req)
      advanceAccount(account)
      const prevRev = account.revision
      const ids = Array.isArray(body.registeredIds) ? body.registeredIds.filter((id): id is string => typeof id === 'string') : []
      const res = setFfpRegistration(account.game, ids, now(), account.id)
      if (res.ok) syncAccountMutation(account, false, reqClientSource)
      await sendSlimActionReply(res.ok ? 200 : 400, res, prevRev, ['ffp', 'lineup'])
      return
    }

    if (url.pathname === '/api/ffp/compliance-reset' && req.method === 'POST') {
      const body = await readJsonBody(req)
      advanceAccount(account)
      const prevRev = account.revision
      const ids = Array.isArray(body.playerIds) ? body.playerIds.filter((id): id is string => typeof id === 'string') : undefined
      const res = executeFfpComplianceReset(account.game, ids)
      if (res.ok) syncAccountMutation(account, false, reqClientSource)
      await sendSlimActionReply(res.ok ? 200 : 400, res, prevRev, ['ffp', 'roster', 'cards'])
      return
    }

    if (url.pathname === '/api/ffp/auto-cards' && req.method === 'POST') {
      const body = await readJsonBody(req)
      advanceAccount(account)
      const prevRev = account.revision
      const target = typeof body.targetLimit === 'number' && Number.isFinite(body.targetLimit) ? body.targetLimit : undefined
      const res = autoOptimizeFfpCards(account.game, target)
      if (res.changed > 0) syncAccountMutation(account, false, reqClientSource)
      await sendSlimActionReply(res.ok ? 200 : 400, { ...res, ...(!res.ok ? { error: res.message } : {}) }, prevRev, ['ffp', 'roster', 'cards'])
      return
    }

    if (url.pathname === '/api/ffp/pay-arrears' && req.method === 'POST') {
      advanceAccount(account)
      const prevRev = account.revision
      const res = payFfpTaxArrears(account.game)
      if (res.ok) syncAccountMutation(account, false, reqClientSource)
      await sendSlimActionReply(res.ok ? 200 : 400, res, prevRev, ['ffp', 'economy'])
      return
    }

    if (url.pathname === '/api/transfer/pay-debt-arrears' && req.method === 'POST') {
      advanceAccount(account)
      const prevRev = account.revision
      const res = payTransferDebtArrears(account.game, reservedAuctionFunds(account))
      if (res.ok) syncAccountMutation(account, false, reqClientSource)
      await sendSlimActionReply(res.ok ? 200 : 400, res, prevRev, ['economy', 'board'])
      return
    }

    if (url.pathname === '/api/club/pay-wage-arrears' && req.method === 'POST') {
      advanceAccount(account)
      const prevRev = account.revision
      const res = payWageArrears(account.game, reservedAuctionFunds(account))
      if (res.ok) syncAccountMutation(account, false, reqClientSource)
      await sendSlimActionReply(res.ok ? 200 : 400, res, prevRev, ['economy', 'board', 'satisfaction'])
      return
    }

    if (url.pathname === '/api/board/extra-budget' && req.method === 'POST') {
      advanceAccount(account)
      const prevRev = account.revision
      const res = requestExtraTransferBudget(account.game)
      if (res.ok) syncAccountMutation(account, false, reqClientSource)
      await sendSlimActionReply(res.ok ? 200 : 400, res, prevRev, ['board', 'boardExtraBudgetSeason'])
      return
    }

    if (url.pathname === '/api/transfer/intel' && req.method === 'GET') {
      advanceAccount(account)
      const teamId = url.searchParams.get('teamId') ?? ''
      const playerId = url.searchParams.get('playerId') ?? ''
      const reply = transferIntelOnline(account, teamId, playerId)
      await sendJson(reply.status, reply.payload, true)
      return
    }

    if (url.pathname === '/api/transfer/negotiate' && req.method === 'POST') {
      const body = await readJsonBody(req)
      advanceAccount(account)
      const prevRev = account.revision
      const reply = transferNegotiateOnline(account, body, reqClientSource)
      const session = reply.payload.session as { stage?: string; direction?: string } | undefined
      const patchKeys: readonly (keyof GameState)[] = session?.stage === 'agreed'
        ? (session.direction === 'pre-contract'
          ? ['economy', 'board', 'negotiationSessions', 'transferLedger', 'aiTeams', 'aiClubs', 'world']
          : TRANSFER_DEAL_PATCH_KEYS)
        : ['negotiationSessions', 'transferLedger']
      await sendSlimActionReply(reply.status, reply.payload, prevRev, patchKeys)
      return
    }

    if (url.pathname === '/api/transfer/release-clause' && req.method === 'POST') {
      const body = await readJsonBody(req)
      advanceAccount(account)
      const prevRev = account.revision
      const reply = releaseClauseOnline(account, body, reqClientSource)
      await sendSlimActionReply(reply.status, reply.payload, prevRev, ['negotiationSessions'])
      return
    }

    if (url.pathname === '/api/transfer/bosman' && req.method === 'POST') {
      const body = await readJsonBody(req)
      advanceAccount(account)
      const prevRev = account.revision
      const reply = bosmanOnline(account, body, reqClientSource)
      await sendSlimActionReply(reply.status, reply.payload, prevRev, ['negotiationSessions'])
      return
    }

    if (url.pathname === '/api/transfer/offer-out' && req.method === 'POST') {
      const body = await readJsonBody(req)
      advanceAccount(account)
      const prevRev = account.revision
      const res = offerPlayerOutToClubs({
        game: account.game,
        playerId: String(body.playerId ?? ''),
        clubs: sharedMarketClubs(undefined, now()),
        askingPrice: typeof body.askingPrice === 'number' ? body.askingPrice : undefined,
        quickClear: body.quickClear === true,
        now: now(),
        season: serverSeason(),
        round: settledWorldRound(),
      })
      if (res.ok) syncAccountMutation(account, false, reqClientSource)
      await sendSlimActionReply(res.ok ? 200 : 400, res, prevRev, ['transferOffers', 'transferLedger', 'notForSalePlayerIds', 'offerCooldowns', 'roster'])
      return
    }

    if (url.pathname === '/api/transfer/offer-bidwar' && req.method === 'POST') {
      const body = await readJsonBody(req)
      advanceAccount(account)
      const prevRev = account.revision
      const res = offerOutAtExistingOffer({
        game: account.game,
        offerId: String(body.offerId ?? ''),
        clubs: sharedMarketClubs(undefined, now()),
        now: now(),
        season: serverSeason(),
        round: settledWorldRound(),
      })
      if (res.ok) syncAccountMutation(account, false, reqClientSource)
      await sendSlimActionReply(res.ok ? 200 : 400, res, prevRev, ['transferOffers', 'transferLedger', 'notForSalePlayerIds', 'offerCooldowns', 'roster'])
      return
    }

    if (url.pathname === '/api/transfer/counter' && req.method === 'POST') {
      const body = await readJsonBody(req)
      advanceAccount(account)
      const prevRev = account.revision
      const offer = account.game.transferOffers?.find(o => o.id === String(body.offerId ?? ''))
      const buyer = offer ? sharedMarketClubs([offer.clubId], now())[0] : undefined
      const res = counterIncomingOffer({
        game: account.game,
        offerId: String(body.offerId ?? ''),
        counter: body.structured as StructuredOffer,
        buyer,
        now: now(),
        season: serverSeason(),
        round: settledWorldRound(),
      })
      if (res.ok) {
        syncAccountMutation(account, res.status === 'accepted', reqClientSource)
        if (offer) {
          superAiDirector.recordTransferEvent({
            clubId: offer.clubId,
            counterpartAccountId: account.id,
            counterpartClubId: ownedClubId(account) ?? '',
            counterpartName: accountClubName(account) || account.username,
            summary: res.status === 'accepted'
              ? `接受了${accountClubName(account) || account.username}对${offer.playerName}的还价并达成交易`
              : res.status === 'withdrawn'
                ? `与${accountClubName(account) || account.username}就${offer.playerName}还价谈崩并撤回报价`
                : `与${accountClubName(account) || account.username}就${offer.playerName}还价继续拉锯`,
            data: { type: 'offer_counter', offerId: offer.id, playerId: offer.playerId, status: res.status },
            importance: res.status === 'accepted' ? 3 : 2,
          })
        }
      }
      await sendSlimActionReply(
        res.ok ? 200 : 400,
        res,
        prevRev,
        res.status === 'accepted' ? TRANSFER_DEAL_PATCH_KEYS : ['transferOffers', 'transferLedger', 'notForSalePlayerIds', 'offerCooldowns', 'roster'],
      )
      return
    }

    if (url.pathname === '/api/transfer/status' && req.method === 'POST') {
      const body = await readJsonBody(req)
      advanceAccount(account)
      const prevRev = account.revision
      const status = String(body.status ?? 'open')
      if (!['open', 'not-for-sale', 'listed', 'loan-listed'].includes(status)) {
        return json(res, 400, { ok: false, error: '无效的球员转会状态' })
      }
      const out = setPlayerTransferStatus(account.game, String(body.playerId ?? ''), status as PlayerTransferStatus, {
        askingPrice: typeof body.askingPrice === 'number' ? body.askingPrice : undefined,
        autoRejectBelow: typeof body.autoRejectBelow === 'number' ? body.autoRejectBelow : undefined,
      })
      if (out.ok) syncAccountMutation(account, false, reqClientSource)
      await sendSlimActionReply(out.ok ? 200 : 400, out, prevRev, ['notForSalePlayerIds', 'transferOffers', 'roster'])
      return
    }

    if (url.pathname === '/api/satisfaction/player' && req.method === 'GET') {
      advanceAccount(account)
      const playerId = String(url.searchParams.get('playerId') ?? '')
      if (!playerId || !account.game.roster.some(player => player.id === playerId)) {
        return json(res, 400, { ok: false, error: 'NOT_OWNER', message: '该球员不在你的阵容中' })
      }
      ensureSatisfaction(account.game)
      const state = account.game.satisfaction?.[playerId]
      if (!state) return json(res, 404, { ok: false, error: 'NOT_FOUND', message: '未找到球员满意度状态' })
      const optionsByConcern = Object.fromEntries(
        state.concerns
          .filter(concern => concern.status !== 'resolved')
          .map(concern => [concern.id, satisfactionDialogueOptionsFor(account.game, playerId, concern.id)]),
      )
      await sendJson(200, { ok: true, state, optionsByConcern, revision: account.revision }, true)
      return
    }

    const executeGuardedDialogAction = async (
      body: Record<string, unknown>,
      run: () => { ok: boolean; error?: string; message?: string; status?: number; [k: string]: unknown },
    ) => {
      await withAccountSlot(account.id, async () => {
        if (pendingAccountCommits.has(account.id) && !await confirmAccountCommit(account)) {
          return json(res, 503, { ok: false, error: 'SERVER_BUSY', message: '服务器存档尚未确认，请稍后重试' })
        }
        const hit = getSatisfactionReceipt(account.id, body.requestId)
        if (hit) {
          await sendJson(hit.status, { ...hit.body, game: publicGame(account) }, true)
          return
        }
        advanceAccount(account)
        if (typeof body.expectedRevision === 'number' && Number.isSafeInteger(body.expectedRevision) && body.expectedRevision !== account.revision) {
          await sendJson(409, { ok: false, error: 'STALE_REVISION', message: '状态已更新，请刷新后重试', revision: account.revision, game: publicGame(account) }, true)
          return
        }
        const out = run()
        const status = out.status ?? (out.ok ? 200 : 400)
        const { status: _ignoredStatus, ...payload } = out
        if (out.ok) {
          const prevRev = account.revision
          syncAccountMutation(account, false, reqClientSource)
          const responseBody = { ...payload, revision: account.revision }
          setSatisfactionReceipt(account.id, body.requestId, { status, body: responseBody })
          await sendSlimActionReply(status, payload, prevRev, ['satisfaction', 'offerOfficeDialog', 'roster', 'transferOffers', 'notForSalePlayerIds'])
          return
        }
        await sendSlimActionReply(status, payload, account.revision, [])
      })
    }

    if (url.pathname === '/api/satisfaction/dialogue' && req.method === 'POST') {
      const body = await readJsonBody(req)
      await executeGuardedDialogAction(body, () => {
        const playerId = String(body.playerId ?? '')
        const choice = String(body.choice ?? '')
        const choices = ['explain', 'promise-playing-time', 'promise-release', 'renew', 'lower-role', 'hard-reject'] as const
        if (!choices.includes(choice as typeof choices[number])) {
          return { ok: false, error: 'CHOICE_UNAVAILABLE', message: '无效的沟通选项' }
        }
        if (typeof body.membershipId === 'string' && account.game.roster.some(player => player.id === playerId)) {
          ensureSatisfaction(account.game)
          if (account.game.satisfaction?.[playerId]?.membershipId !== body.membershipId) {
            return { ok: false, status: 409, error: 'MEMBERSHIP_CHANGED', message: '球员效力状态已变化' }
          }
        }
        const newRole = body.newRole === 'star' || body.newRole === 'rotation' || body.newRole === 'first-team' || body.newRole === 'prospect'
          ? body.newRole
          : undefined
        return applySatisfactionDialogueAction(account.game, {
          playerId,
          choice: choice as typeof choices[number],
          ...(typeof body.concernId === 'string' ? { concernId: body.concernId } : {}),
          ...(typeof body.askingPrice === 'number' && Number.isFinite(body.askingPrice) ? { askingPrice: Math.round(body.askingPrice) } : {}),
          ...(newRole ? { newRole } : {}),
        })
      })
      return
    }

    if (url.pathname === '/api/transfer/office-dialog' && req.method === 'POST') {
      const body = await readJsonBody(req)
      await executeGuardedDialogAction(body, () => {
        const choice = String(body.choice ?? '')
        if (choice !== 'renew' && choice !== 'set-asking' && choice !== 'hard-reject') {
          return { ok: false, error: 'INVALID_TERMS', message: '无效的对话选择' }
        }
        if (choice === 'set-asking' && body.askingPrice !== undefined && account.game.offerOfficeDialog) {
          const dialog = account.game.offerOfficeDialog
          const targetPlayer = account.game.roster.find(player => player.id === dialog.playerId)
          if (typeof body.askingPrice !== 'number' || !Number.isFinite(body.askingPrice) || Math.round(body.askingPrice) <= 0) {
            return { ok: false, error: 'INVALID_TERMS', message: '请填写有效的心理标价' }
          }
          if (targetPlayer) {
            const cap = Math.max(maxReleaseAskingPrice(account.game, targetPlayer), Math.round(dialog.amount * 1.5))
            if (Math.round(body.askingPrice) > cap) {
              return { ok: false, error: 'INVALID_TERMS', message: `心理标价过高，球员最高只接受 ${cap.toLocaleString()}` }
            }
          }
        }
        return resolveOfferOfficeDialog(
          account.game,
          choice,
          typeof body.askingPrice === 'number' && Number.isFinite(body.askingPrice) ? Math.round(body.askingPrice) : undefined,
          now(),
        )
      })
      return
    }

    if (url.pathname === '/api/transfer/loan' && req.method === 'POST') {
      const body = await readJsonBody(req)
      advanceAccount(account)
      const prevRev = account.revision
      const reply = loanActionOnline(account, body, reqClientSource)
      await sendSlimActionReply(reply.status, reply.payload, prevRev, TRANSFER_DEAL_PATCH_KEYS)
      return
    }

    if (url.pathname === '/api/player/display-position' && req.method === 'POST') {
      const body = await readJsonBody(req)
      if (pendingAccountCommits.has(account.id) && !await confirmAccountCommit(account)) return json(res, 503, { error: '服务器存档尚未确认，请稍后重试' })
      const result = setPlayerDisplayPosition(account.game, typeof body.playerId === 'string' ? body.playerId : '', body.position)
      if (!result.ok) return json(res, 400, { error: result.error })
      if (result.changed) {
        account.revision++
        account.lastUserRevision = account.revision
        account.updatedAt = now()
        persistAccount(account)
        broadcast(account, String(req.headers['x-fm-client'] ?? '').slice(0, 128))
      }
      json(res, 200, { revision: account.revision, patch: { playerDisplayPositions: account.game.playerDisplayPositions ?? {} } })
      return
    }

    if (url.pathname === '/api/club/rename' && req.method === 'POST') {
      advanceAccount(account)
      const body = await readJsonBody(req)
      const renamed = renameClub(account, body.name)
      if (!renamed.ok) return json(res, renamed.status, { error: renamed.error })
      await sendJson(200, { revision: account.revision, game: publicGame(account) }, true)
      return
    }

    if (url.pathname === '/api/world/teams' && req.method === 'GET') {
      await sendJson(200, worldSnapshot(account, req.headers['x-fm-world-summary'] !== '1'), true)
      return
    }
    if (url.pathname === '/api/world/club' && req.method === 'GET') {
      advanceAllMatches()
      const requested = url.searchParams.get('id')
      const id = requested === 'player' ? ownedClubId(account) : requested
      if (id) {
        const legendTeam = legendCupTeamById(id)
        if (legendTeam) {
          await sendJson(200, {
            club: {
              id: legendTeam.id,
              name: legendTeam.name,
              color: legendTeam.color,
              tier: 'champions' as const,
              managed: false,
              aiTakeover: false,
              formationId: legendTeam.formationId,
              players: legendTeam.players.map(publicPlayer),
              rating: Math.round(lineupRating(legendTeam.players, legendTeam.lineup)),
            },
            seasonIndex: sharedWorld.world.seasonIndex,
          })
          return
        }
      }
      const club = sharedWorld.world.clubs.find(item => item.id === id)
      if (!club) return json(res, 404, { error: '找不到这支球队' })
      await sendJson(200, { club: publicWorldClub(club, true), seasonIndex: sharedWorld.world.seasonIndex })
      return
    }

    if (url.pathname === '/api/logout' && req.method === 'POST') {
      const token = tokenFromRequest(req)
      if (token) {
        delete sessions[token]
        accountStore.setSession(token, null)
      }
      await accountStore.flush()
      json(res, 200, { ok: true })
      return
    }

    if (url.pathname === '/api/poll' && req.method === 'GET') {
      json(res, 200, { poll: pollClientView(account), serverTime: now(), ...buildTokenField() })
      return
    }

    if (url.pathname === '/api/player/career' && req.method === 'GET') {
      const playerId = String(url.searchParams.get('id') ?? '').trim()
      if (!playerId || playerId.length > 160) return json(res, 400, { error: '无效球员 ID' })
      json(res, 200, accountStore.loadPlayerCareer(playerId, sharedWorld.world.seasonIndex))
      return
    }

    if (url.pathname === '/api/poll/vote' && req.method === 'POST') {
      if (isVacantSeat(account.id)) return json(res, 403, { error: '当前席位暂不可参与投票' })
      const body = await readJsonBody(req)
      const t = now()
      if (body.pollId !== undefined && body.pollId !== ACTIVE_POLL_ID) {
        return json(res, 400, { error: '该投票活动不存在或已切换', poll: pollClientView(account, t), serverTime: t })
      }
      if (t >= pollWindow.closesAt) {
        return json(res, 409, { error: '本次 48 小时投票已截止，感谢关注！', poll: pollClientView(account, t), serverTime: t })
      }
      const parsed = validatePollVoteInput(body.optionId, body.comment)
      if (!parsed.ok) {
        return json(res, 400, { error: parsed.error, poll: pollClientView(account, t), serverTime: t })
      }
      const hadVote = pollVotes.has(account.id)
      const clubName = accountClubName(account) || account.username
      const saved = accountStore.upsertPollVote(ACTIVE_POLL_ID, account.id, clubName, parsed.optionId, parsed.comment, t)
      pollVotes.set(account.id, {
        accountId: account.id,
        clubName,
        optionId: parsed.optionId,
        comment: parsed.comment,
        votedAt: saved.votedAt,
        updatedAt: saved.updatedAt,
      })
      pollVersion++
      broadcastPollSummary()
      json(res, 200, {
        ok: true,
        updated: hadVote,
        poll: pollClientView(account, t),
        serverTime: t,
        ...buildTokenField(),
      })
      return
    }

    if (url.pathname === '/api/me' && req.method === 'GET') {
      json(res, 200, { user: publicAccount(account), revision: account.revision })
      return
    }

    if (url.pathname === '/api/account/credentials' && req.method === 'POST') {
      const body = await readJsonBody(req)
      if (isCredentialRateLimited(account.id)) {
        return json(res, 429, { error: '当前密码校验失败次数过多，请稍后再试' })
      }
      const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword : ''
      if (!currentPassword) return json(res, 400, { error: '请输入当前密码' })
      if (!verifyPassword(currentPassword, account.salt, account.passwordHash)) {
        recordCredentialFail(account.id)
        return json(res, 403, { error: '当前密码不正确' })
      }
      const rawUsername = typeof body.username === 'string' ? body.username.trim() : ''
      const rawNewPassword = typeof body.newPassword === 'string' ? body.newPassword : ''
      const wantsUsername = rawUsername.length > 0 && rawUsername !== account.username
      const wantsPassword = rawNewPassword.length > 0
      if (!wantsUsername && !wantsPassword) {
        return json(res, 400, { error: '请输入新的用户名或新密码' })
      }
      if (wantsUsername) {
        if (!isChatUsername(rawUsername)) {
          return json(res, 400, { error: '用户名需为 2-24 位字母、数字、中文、_ 或 -' })
        }
        if (isChatAssistantName(rawUsername)) return json(res, 409, { error: '该名称由小助手保留' })
        if (db.accounts.some((item) => item.id !== account.id && item.username.toLowerCase() === rawUsername.toLowerCase())) {
          return json(res, 409, { error: '用户名已存在' })
        }
      }
      if (wantsPassword) {
        if (rawNewPassword.length < 6) return json(res, 400, { error: '新密码至少 6 位' })
        if (rawNewPassword.length > MAX_PASSWORD_LENGTH) return json(res, 400, { error: `新密码不能超过 ${MAX_PASSWORD_LENGTH} 位` })
        if (rawNewPassword === currentPassword) return json(res, 400, { error: '新密码不能与当前密码相同' })
      }

      const prevUsername = account.username
      const prevProtected = account.protected
      const prevSalt = account.salt
      const prevPasswordHash = account.passwordHash
      const prevUpdatedAt = account.updatedAt
      const oldSessions = wantsPassword
        ? Object.entries(sessions).filter(([, id]) => id === account.id).map(([tok]) => tok)
        : []
      let nextToken: string | undefined

      try {
        // 改名前已在保留名单或已获得永久保留标记的账号，将标记绑定到账号 ID，改名永不失效。
        if (wantsUsername && isProtectedAccount(account)) account.protected = true
        if (wantsUsername) account.username = rawUsername
        if (wantsPassword) {
          const nextSalt = crypto.randomBytes(16).toString('hex')
          account.salt = nextSalt
          account.passwordHash = hashPassword(rawNewPassword, nextSalt)
          nextToken = createSession(account.id)
          for (const old of oldSessions) {
            delete sessions[old]
            accountStore.setSession(old, null)
          }
        }
        account.updatedAt = now()
        persistAccount(account)
        await accountStore.flush()
      } catch {
        account.username = prevUsername
        account.protected = prevProtected
        account.salt = prevSalt
        account.passwordHash = prevPasswordHash
        account.updatedAt = prevUpdatedAt
        if (nextToken) {
          delete sessions[nextToken]
          accountStore.setSession(nextToken, null)
        }
        for (const old of oldSessions) {
          sessions[old] = account.id
          accountStore.setSession(old, account.id)
        }
        return json(res, 503, { error: '账号信息保存失败，请稍后重试' })
      }

      credentialFailAttempts.delete(account.id)
      if (wantsUsername) {
        let chatRenamed = false
        for (const item of chatMessages) {
          if (item.accountId === account.id && item.username !== account.username) {
            item.username = account.username
            chatRenamed = true
          }
        }
        if (chatRenamed) {
          persistChat()
          broadcastChatSnapshot()
        }
      }

      const callerClientId = String(req.headers['x-fm-client'] ?? '').slice(0, 128)
      const group = clients.get(account.id)
      if (group && group.size > 0) {
        if (wantsPassword) {
          const revokedPayload = `data: ${JSON.stringify({ type: 'auth-revoked', reason: '密码已修改，请重新登录' })}\n\n`
          for (const client of [...group]) {
            if (client.closed || client.sink.isClosed() || client.token === nextToken) continue
            if (callerClientId && client.id === callerClientId) {
              enqueueClientTask(client, () => {
                if (!client.closed && !client.sink.isClosed()) client.res.end()
              })
            } else {
              enqueueClientTask(client, () => {
                if (!client.closed && !client.sink.isClosed()) {
                  client.sink.writeRaw(revokedPayload)
                  client.res.end()
                }
              })
            }
          }
        } else if (wantsUsername) {
          const accountPayload = `data: ${JSON.stringify({ type: 'account', user: publicAccount(account) })}\n\n`
          for (const client of group) {
            if (!client.closed && !client.sink.isClosed()) sendClientRaw(client, accountPayload)
          }
        }
      }

      json(res, 200, {
        ok: true,
        user: publicAccount(account),
        usernameChanged: wantsUsername,
        passwordChanged: wantsPassword,
        ...(nextToken ? { token: nextToken } : {}),
      })
      return
    }

    if (url.pathname === '/api/market/list-player' && req.method === 'POST') {
      const body = await readJsonBody(req)
      advanceAccount(account)
      settleDueAuctions()
      const playerId = typeof body.playerId === 'string' ? body.playerId : ''
      const askingPrice = typeof body.askingPrice === 'number' ? body.askingPrice : undefined
      const result = createPlayerListing(market, account.game, account.id, playerId, askingPrice, now())
      if (result.ok) {
        persistMarket()
        broadcastMarket()
      }
      json(res, result.ok ? 200 : 400, { ...result, ...marketPayload() })
      return
    }

    if (url.pathname === '/api/market/cancel-listing' && req.method === 'POST') {
      const body = await readJsonBody(req)
      advanceAccount(account)
      settleDueAuctions()
      const playerId = typeof body.playerId === 'string' ? body.playerId : ''
      const result = cancelPlayerListing(market, account.id, playerId, {
        allowForcedCancel: !isPlayerOnRelationshipStrike(account.game, playerId),
      })
      if (result.ok) {
        persistMarket()
        broadcastMarket()
      }
      json(res, result.ok ? 200 : 400, { ...result, ...marketPayload() })
      return
    }

    if (url.pathname === '/api/market/bid' && req.method === 'POST') {
      const body = await readJsonBody(req)
      advanceAccount(account)
      const bid = bidFor(account, body.playerId, body.amount)
      json(res, bid.ok ? 200 : 400, { ...bid, ...marketPayload() })
      return
    }

    if (url.pathname === '/api/market/proxy-bid' && req.method === 'POST') {
      const body = await readJsonBody(req)
      advanceAccount(account)
      const bid = proxyBidFor(account, body.playerId, body.maxBid ?? body.amount)
      json(res, bid.ok ? 200 : 400, { ...bid, ...marketPayload() })
      return
    }

    if (url.pathname === '/api/market/direct-sign' && req.method === 'POST') {
      const body = await readJsonBody(req)
      advanceAccount(account)
      const reply = directSignFreeAgentOnline(account, body.playerId)
      await sendJson(reply.status, { ...reply.payload, ...marketPayload(), revision: account.revision, game: publicGame(account) }, true)
      return
    }

    // 赛后 2D 重看：只给参赛的教练，且比赛已经公布（战报在他的历史里）。返回开球时的引擎初始状态，
    // 浏览器从头回放，和公布的比分一致；若有服务端轨迹则一并给出 liveTraceRev。
    if (url.pathname === '/api/match/replay' && req.method === 'GET') {
      const id = url.searchParams.get('id') ?? ''
      const clubId = ownedClubId(account)
      const record = /^q-[a-f0-9]{64}$/.test(id) ? [...account.game.matchHistory, ...account.game.challengeHistory].find((item) => item.id === id) : undefined
      if (!record?.hasReplay || !matchQueue.ready(id)) return json(res, 404, { error: '没有这场比赛的 2D 回放' })
      const { input, state } = liveStateOf(id)
      if (!state || (input.classicFixtureId ? (input.home.coachId !== account.id && input.away.coachId !== account.id) : !clubId)) return json(res, 404, { error: '没有这场比赛的 2D 回放' })
      const traceInfo = liveTraceHeaderOf(id)
      await sendJson(200, {
        id,
        engineState: state,
        homeAway: (input.classicFixtureId ? input.home.coachId === account.id : input.home.team.id === clubId) ? 'home' : 'away',
        durationSeconds: record.durationSeconds ?? LOGIC_MATCH_SECONDS,
        ...(record.playbackSeconds !== undefined ? { playbackSeconds: record.playbackSeconds } : {}),
        ...(traceInfo ? { liveTraceRev: traceInfo.header.rev } : {}),
      }, true)
      return
    }

    function liveTraceWindowClock(live: ActiveMatchSave, durationSeconds: number, at: number): number {
      const clock = leagueMatchClock(live, at)
      if (!live.extendedLive) return clock + 30
      // 加时杯赛在常规 90' 和加时 120' 内同样保留 30 逻辑秒（20 现实秒）前瞻缓冲，
      // 仅在 90' / 120' 边界封顶防剧透，进入点球大战后按实时逐球释放。
      if (clock < durationSeconds - 1e-4) return Math.min(durationSeconds - 0.1, clock + 30)
      const extraEnd = durationSeconds * 4 / 3
      if (clock < extraEnd - 1e-4) return Math.min(extraEnd - 0.1, clock + 30)
      return clock
    }

    // 服务端权威 2D 直播轨迹窗口元数据（直播中按允许前瞻窗口精确裁剪并与分片截断帧严格对齐；赛后返回全量）。
    if (url.pathname === '/api/match/live-trace' && req.method === 'GET') {
      const id = url.searchParams.get('id') ?? ''
      if (!/^q-[a-f0-9]{64}$/.test(id)) return json(res, 404, { error: '无效的比赛 ID' })
      const live = liveMatchFor(account)
      const isLive = !!live && live.liveJobId === id
      const finishedRecord = !isLive
        ? [...account.game.matchHistory, ...account.game.challengeHistory].find((item) => item.id === id)
        : undefined
      const t = now()
      if (!isLive && !finishedRecord) {
        // 公开杯赛直播：任何登录玩家都可看，但赛前、准备中与纯 AI 场次不释放轨迹。
        const found = spectateMatchOf(id, { t })
        if (!found.ok) return json(res, found.status, { error: found.error })
        if (found.value.broadcast.status === 'scheduled') return json(res, 425, { error: '比赛尚未开球' })
        if (found.value.broadcast.status === 'preparing') return json(res, 425, { error: '直播准备中' })
        if (!found.value.meta) return json(res, 503, { error: '直播轨迹暂时无法读取' })
        await sendJson(200, { ...found.value.meta, serverTime: t }, true)
        return
      }
      const traceInfo = liveTraceHeaderOf(id)
      if (!traceInfo) return matchQueue.traceFile(id)
        ? json(res, 503, { error: '轨迹文件暂时无法读取' })
        : json(res, 404, { error: '该场比赛暂无服务端轨迹流' })
      const ceiling = isLive ? liveTraceWindowClock(live, traceInfo.header.durationSeconds, t) : Number.POSITIVE_INFINITY
      const cut = isLive ? traceCutOf(id, traceInfo, ceiling) : null
      const meta = sliceTraceWindowMeta(
        traceInfo.header,
        ceiling,
        !isLive,
        matchQueue.isRecomputing(id),
        isLive && live.extendedLive ? ceiling : undefined,
        cut?.frame,
        cut?.time,
      )
      await sendJson(200, { ...meta, serverTime: t }, true)
      return
    }

    // 服务端权威 2D 直播轨迹单块字节（从磁盘按偏移直读预压缩 gzip 块原样透传，主进程零解压零内存拷贝）。
    if (url.pathname === '/api/match/live-trace-chunk' && req.method === 'GET') {
      const id = url.searchParams.get('id') ?? ''
      const chunkParam = url.searchParams.get('chunk')
      const expectedRev = url.searchParams.get('rev')
      const chunkIndex = chunkParam !== null && /^\d+$/.test(chunkParam) ? Number.parseInt(chunkParam, 10) : -1
      if (!/^q-[a-f0-9]{64}$/.test(id) || chunkIndex < 0) return json(res, 400, { error: '无效的轨迹块参数' })
      const live = liveMatchFor(account)
      const isLive = !!live && live.liveJobId === id
      const finishedRecord = !isLive
        ? [...account.game.matchHistory, ...account.game.challengeHistory].find((item) => item.id === id)
        : undefined
      const t = now()
      let traceInfo = liveTraceHeaderOf(id)
      let allowedClock: number | undefined
      if (!isLive && !finishedRecord) {
        const found = spectateMatchOf(id, { t })
        if (!found.ok) return json(res, found.status, { error: found.error })
        if (found.value.broadcast.status === 'scheduled') return json(res, 425, { error: '比赛尚未开球' })
        if (found.value.broadcast.status === 'preparing') return json(res, 425, { error: '直播准备中' })
        traceInfo = found.value.trace
        // 与 meta 使用同一个缓存窗口边界，避免元数据与二进制帧相差一个采样帧。
        allowedClock = found.value.full ? Number.POSITIVE_INFINITY : (found.value.meta?.allowedClock ?? found.value.clock)
      }
      if (!traceInfo) return matchQueue.traceFile(id)
        ? json(res, 503, { error: '轨迹文件暂时无法读取' })
        : json(res, 404, { error: '该场比赛暂无服务端轨迹流' })
      if (expectedRev && traceInfo.header.rev !== expectedRev) {
        return json(res, 409, { error: '轨迹版本已更新', rev: traceInfo.header.rev })
      }
      const chunkMeta = traceInfo.header.chunks[chunkIndex]
      if (!chunkMeta) return json(res, 404, { error: '轨迹块不存在' })
      if (isLive) allowedClock = liveTraceWindowClock(live, traceInfo.header.durationSeconds, t)
      if (allowedClock !== undefined && allowedClock !== Number.POSITIVE_INFINITY && chunkIndex > 0 && chunkMeta.startTime > allowedClock) {
        return json(res, 403, { error: '该直播片段尚未到播映时间' })
      }
      let cutFrame: number | undefined
      if (allowedClock !== undefined && allowedClock !== Number.POSITIVE_INFINITY && chunkMeta.startTime <= allowedClock && chunkMeta.endTime > allowedClock) {
        const cut = traceCutOf(id, traceInfo, allowedClock)
        if (!cut || cut.index !== chunkIndex) return json(res, 503, { error: '轨迹块截断信息暂时无法读取' })
        cutFrame = cut.frame
      }
      const partial = cutFrame !== undefined && cutFrame < chunkMeta.endFrame
      if (partial && cutFrame! < chunkMeta.startFrame) return json(res, 403, { error: '该直播片段尚未到播映时间' })
      const gz = traceChunkOf(id, traceInfo, chunkIndex, cutFrame)
      if (!gz) return json(res, 503, { error: '轨迹块暂时无法读取' })
      const acceptEncoding = String(req.headers['accept-encoding'] ?? '').toLowerCase()
      // 跨截止时刻的分片会随服务器时钟继续增长，不能复用旧 HTTP 缓存。
      const cacheControl = partial ? 'no-store' : expectedRev ? 'private, max-age=300' : 'no-store'
      if (acceptEncoding.includes('gzip')) {
        res.writeHead(200, {
          'Content-Type': 'application/octet-stream',
          'Content-Encoding': 'gzip',
          'Content-Length': String(gz.byteLength),
          'Cache-Control': cacheControl,
          'X-FM-Trace-Rev': traceInfo.header.rev,
          ...(partial ? { 'X-FM-Trace-Cut': String(cutFrame) } : {}),
        })
        res.end(gz)
      } else {
        const raw = zlib.gunzipSync(gz)
        res.writeHead(200, {
          'Content-Type': 'application/octet-stream',
          'Content-Length': String(raw.byteLength),
          'Cache-Control': cacheControl,
          'X-FM-Trace-Rev': traceInfo.header.rev,
          ...(partial ? { 'X-FM-Trace-Cut': String(cutFrame) } : {}),
        })
        res.end(raw)
      }
      return
    }

    // 复盘明细按需加载：联机精简模式（X-FM-Slim: 1）打开某场战报时再从 SQLite 补全完整解说/关键事件/技能统计。
    if (url.pathname === '/api/match/record' && req.method === 'GET') {
      const id = url.searchParams.get('id') ?? ''
      const summary = id ? [...account.game.matchHistory, ...account.game.challengeHistory].find((item) => item.id === id) : undefined
      if (!summary) return json(res, 404, { error: '找不到这场比赛战报' })
      const record = hydrateAccountMatchRecord(account.id, summary)
      await sendJson(200, { record })
      return
    }

    if (url.pathname === '/api/scouting/reports' && req.method === 'GET') {
      const serverTime = now()
      await sendJson(200, {
        reports: visibleScoutReports(account.game, serverTime, resolveSharedPlayer),
        expeditions: visibleScoutExpeditions(account.game, serverTime, resolveSharedPlayer),
        serverTime,
      })
      return
    }

    if (url.pathname === '/api/pve/cup-season' && req.method === 'GET') {
      advanceAccount(account)
      const cupSeason = account.game.pve?.cupSeason
      if (!cupSeason || cupSeason.seasonIndex !== account.game.season.index || String(cupSeason.seasonIndex) !== url.searchParams.get('season')) return json(res, 409, { error: '杯赛赛季已变化，请同步后重试' })
      await sendJson(200, { cupSeason, serverTime: now() }, true)
      return
    }

    if (url.pathname === '/api/game' && req.method === 'GET') {
      advanceAccount(account)
      const sinceRev = parseEventRevision(url.searchParams.get('sinceRevision'))
      if (sinceRev !== undefined && sinceRev === account.revision) {
        json(res, 200, {
          unchanged: true,
          revision: account.revision,
          clubCoaches: clubCoaches(),
          poll: pollClientView(account),
          serverTime: now(),
          ...buildTokenField(),
        })
        return
      }
      const lazyCup = url.searchParams.get('lazyCup') === '1'
      const slim = url.searchParams.get('slim') === '1'
      const game = lazyCup || slim ? projectGame(account, { lazyCup, slim }) : publicGame(account)
      const snapshot = { user: publicAccount(account), game, revision: account.revision, clubCoaches: clubCoaches(), poll: pollClientView(account), serverTime: now(), ...buildTokenField() }
      await sendJson(200, snapshot, true)
      return
    }

    if (url.pathname === '/api/scouting/delete' && req.method === 'POST') {
      const body = await readJsonBody(req)
      if (pendingAccountCommits.has(account.id) && !await confirmAccountCommit(account)) return json(res, 503, { error: '服务器存档尚未确认，请稍后重试' })
      advanceAccount(account)
      if (typeof body.reportId !== 'string' || !body.reportId || !Number.isSafeInteger(body.baseRevision)) return json(res, 400, { error: '报告或版本无效' })
      const baseRevision = Number(body.baseRevision)
      const serverAdvanced = baseRevision >= (account.lastUserRevision ?? account.revision)
      if (baseRevision > account.revision || (baseRevision !== account.revision && !serverAdvanced)) { await sendJson(409, { error: '存档已变化，请刷新报告', revision: account.revision, game: publicGame(account) }, true); return }
      const game = structuredClone(account.game)
      const marketReport = game.scoutReports?.find(r => r.id === body.reportId)?.source === 'market'
      const outcome = deleteScoutReport(game, body.reportId, now())
      if (!outcome.ok) { await sendJson(400, { error: outcome.error, revision: account.revision, game: publicGame(account) }, true); return }
      account.game = game
      accountSync.delete(account)
      account.revision++
      account.lastUserRevision = account.revision
      account.updatedAt = now()
      pendingAccountCommits.set(account.id, Symbol('scouting-delete-commit'))
      persistAccount(account)
      if (!await confirmAccountCommit(account)) return json(res, 503, { error: '服务器保存失败，操作状态未确认，请稍后刷新存档检查' })
      broadcast(account, String(req.headers['x-fm-client'] ?? '').slice(0, 128))
      if (marketReport) syncMarketVisibility()
      await sendJson(200, { ok: true, revision: account.revision, game: publicGame(account), serverTime: now() }, true)
      return
    }

    if (url.pathname === '/api/scouting/start' && req.method === 'POST') {
      const body = await readJsonBody(req)
      if (pendingAccountCommits.has(account.id) && !await confirmAccountCommit(account)) return json(res, 503, { error: '服务器存档尚未确认，请稍后重试' })
      advanceAccount(account)
      const { playerId, source, clubId, level } = body
      if (typeof playerId !== 'string' || !playerId.trim() || !['club', 'transfer', 'market'].includes(String(source)) ||
          (clubId !== undefined && (typeof clubId !== 'string' || !clubId.trim())) ||
          ((source === 'club' || source === 'transfer') && (typeof clubId !== 'string' || !clubId.trim())) ||
          (source === 'market' && clubId !== undefined)) {
        return json(res, 400, { error: '球探目标无效' })
      }
      const id = typeof clubId === 'string' ? clubId.trim() : undefined
      let player: Player | undefined
      if (source === 'club') {
        if (id !== ownedClubId(account) && sharedWorld.world.clubs.some(club => club.id === id)) {
          const owner = id && sharedWorld.owners[id]
          player = owner ? db.accounts.find(other => other.id === owner)?.game.roster.find(p => p.id === playerId) : sharedWorld.teams?.[id!]?.players.find(p => p.id === playerId)
        }
      } else if (source === 'transfer') {
        const offer = aiTransferOffers(transferSnapshot(account)).find(item => item.team.id === id && item.player.id === playerId)
        if (offer && id !== ownedClubId(account) && !db.accounts.some(other => other.game.roster.some(p => p.id === playerId))) player = untrainedPlayer(offer.player)
      } else {
        settleDueAuctions()
        const t = now()
        const candidate = market.pool.find(p => p.id === playerId)
        if (candidate && (market.auctions.some(a => a.playerId === playerId && a.endsAt > t) || sharedAvailable(candidate, t))) player = untrainedPlayer(candidate)
      }
      if (!player || account.game.roster.some(p => p.id === playerId)) return json(res, 400, { error: '球员不在指定的球探目标中' })
      const baseFee = SCOUT_LEVELS.find(item => item.level === level)?.fee
      const fee = baseFee !== undefined ? effectiveScoutFee(account.game, baseFee) : undefined
      if (fee !== undefined && !checkTransferBudget(account.game, fee, reservedAuctionFunds(account)).ok) {
        return json(res, 400, { error: '可用转会预算与余额不足，其他领先的竞拍已占用部分资金' })
      }
      const game = structuredClone(account.game)
      const outcome = startScouting(game, player, { source: source as 'club' | 'transfer' | 'market', ...(id ? { clubId: id } : {}) }, level, now())
      if (!outcome.ok) { await sendJson(400, { error: outcome.error, revision: account.revision, game: publicGame(account) }, true); return }
      // Scope IDs to the authoritative account; world seeds and clocks can be shared.
      if (outcome.report) outcome.report.id = `scout-${account.id}-${outcome.report.id}`
      account.game = game
      accountSync.delete(account)
      account.revision++
      account.lastUserRevision = account.revision
      account.updatedAt = now()
      pendingAccountCommits.set(account.id, Symbol('scouting-commit'))
      persistAccount(account)
      if (!await confirmAccountCommit(account)) return json(res, 503, { error: '服务器保存失败，操作状态未确认，请稍后刷新存档检查' })
      broadcast(account, String(req.headers['x-fm-client'] ?? '').slice(0, 128))
      if (source === 'market') syncMarketVisibility()
      // Never return outcome.report: it contains the complete, private snapshot.
      await sendJson(200, { ok: true, revision: account.revision, game: publicGame(account), serverTime: now() }, true)
      return
    }

    if (url.pathname === '/api/club/style-imprint' && req.method === 'POST') {
      const body = await readJsonBody(req)
      if (pendingAccountCommits.has(account.id) && !await confirmAccountCommit(account)) return json(res, 503, { error: '服务器存档尚未确认，请稍后重试' })
      advanceAccount(account)
      const prevRev = account.revision
      const baseRevision = body.baseRevision
      if (typeof baseRevision !== 'number' || !Number.isSafeInteger(baseRevision) || baseRevision > account.revision || baseRevision < (account.lastUserRevision ?? account.revision)) {
        await sendJson(409, { error: '阵容或风格烙印已变化，请刷新后重试', revision: account.revision, game: publicGame(account) }, true)
        return
      }
      const game = { ...account.game, roster: account.game.roster.map(player => ({ ...player })) }
      const outcome = selectStyleImprint(game, body.playerId, body.id, styleImprintLocked(account, now()))
      if (!outcome.ok) { await sendSlimActionReply(400, { error: outcome.error }, prevRev, []); return }
      if (outcome.changed) {
        account.game = game
        accountSync.delete(account)
        account.revision++
        account.lastUserRevision = account.revision
        account.updatedAt = now()
        pendingAccountCommits.set(account.id, Symbol('style-imprint-commit'))
        persistAccount(account)
        if (!await confirmAccountCommit(account)) return json(res, 503, { error: '服务器保存尚未确认，请刷新检查，勿重复操作' })
        publishClub(account)
        broadcast(account, reqClientSource)
      }
      await sendSlimActionReply(200, outcome, prevRev, ['roster'])
      return
    }

    if (url.pathname === '/api/scouting/expedition/start' && req.method === 'POST') {
      const body = await readJsonBody(req)
      if (pendingAccountCommits.has(account.id) && !await confirmAccountCommit(account)) return json(res, 503, { error: '服务器存档尚未确认，请稍后重试' })
      advanceAccount(account)
      settleDueAuctions()
      const position = body.position ?? 'ALL'
      const level = body.level
      if (!isScoutExpeditionPosition(position) || !SCOUT_EXPEDITION_LEVELS.some((item) => item.level === level)) {
        return json(res, 400, { error: '球探外派参数无效' })
      }
      const expConfig = SCOUT_EXPEDITION_LEVELS.find((item) => item.level === level)!
      const expFee = effectiveScoutFee(account.game, expConfig.fee)
      if (!checkTransferBudget(account.game, expFee, reservedAuctionFunds(account)).ok) {
        return json(res, 400, { error: '可用转会预算与余额不足，其他领先的竞拍已占用部分资金' })
      }
      const t = now()
      const game = structuredClone(account.game)
      const outcome = startScoutExpedition(game, offMarketScoutPool(t), position, level, t)
      if (!outcome.ok) { await sendJson(400, { error: outcome.error, revision: account.revision, game: publicGame(account) }, true); return }
      if (outcome.expedition) outcome.expedition.id = `exp-${account.id}-${outcome.expedition.id}`
      account.game = game
      accountSync.delete(account)
      account.revision++
      account.lastUserRevision = account.revision
      account.updatedAt = t
      pendingAccountCommits.set(account.id, Symbol('scouting-expedition-commit'))
      persistAccount(account)
      if (!await confirmAccountCommit(account)) return json(res, 503, { error: '服务器保存失败，操作状态未确认，请稍后刷新存档检查' })
      broadcast(account, String(req.headers['x-fm-client'] ?? '').slice(0, 128))
      await sendJson(200, { ok: true, revision: account.revision, game: publicGame(account), serverTime: t }, true)
      return
    }

    if (url.pathname === '/api/scouting/expedition/launch' && req.method === 'POST') {
      const body = await readJsonBody(req)
      if (pendingAccountCommits.has(account.id) && !await confirmAccountCommit(account)) return json(res, 503, { error: '服务器存档尚未确认，请稍后重试' })
      advanceAccount(account)
      if (account.game.activeMatch && !account.game.activeMatch.context.isLeague) {
        return json(res, 400, { error: '比赛进行中不能发起竞拍' })
      }
      settleDueAuctions()
      const t = now()
      const checked = validateScoutExpeditionLaunch(account.game, body.expeditionId, body.playerId, t)
      if (!checked.ok) { await sendJson(400, { error: checked.error, revision: account.revision, game: publicGame(account) }, true); return }
      const targetId = checked.candidate.playerId
      if (onSomeRoster(targetId)) {
        await sendJson(400, { error: `${checked.candidate.playerName} 已被其他俱乐部签下，无法发起竞拍`, revision: account.revision, game: publicGame(account) }, true)
        return
      }
      if (market.auctions.some((item) => item.playerId === targetId)) {
        await sendJson(400, { error: `${checked.candidate.playerName} 已进入公开竞拍，请前往「自由球员」页直接出价`, revision: account.revision, game: publicGame(account) }, true)
        return
      }
      let promotedFromReserve = false
      let poolPlayer = market.pool.find((item) => item.id === targetId)
      if (!poolPlayer) {
        const reserve = (sharedWorld.reserveStars ?? []).find((item) => item.id === targetId)
        if (reserve) {
          poolPlayer = untrainedPlayer(reserve)
          promotedFromReserve = true
        }
      }
      if (!poolPlayer) {
        await sendJson(400, { error: `${checked.candidate.playerName} 已离开候选池，无法发起竞拍`, revision: account.revision, game: publicGame(account) }, true)
        return
      }
      const bidAmount = body.amount === undefined || body.amount === null || body.amount === '' ? minimumBid(poolPlayer, undefined, sharedWorld.world.seasonIndex) : Number(body.amount)
      if (promotedFromReserve) market.pool.push(poolPlayer)
      const nextGame = structuredClone(account.game)
      const bid = placeBid(market, nextGame, account.id, targetId, bidAmount, t)
      if (!bid.ok) {
        if (promotedFromReserve) market.pool.pop()
        await sendJson(400, { error: bid.error, revision: account.revision, game: publicGame(account) }, true)
        return
      }
      if (promotedFromReserve) {
        sharedWorld.reserveStars = (sharedWorld.reserveStars ?? []).filter((item) => item.id !== targetId)
        persistWorld({ world: true, teams: false, matchBook: false })
      }
      const targetExp = nextGame.scoutExpeditions?.find((item) => item.id === checked.expedition.id)
      const targetCand = targetExp?.candidates.find((item) => item.playerId === targetId)
      if (targetCand) targetCand.launchedAt = t
      account.game = nextGame
      accountSync.delete(account)
      account.revision++
      account.lastUserRevision = account.revision
      account.updatedAt = t
      market.version++
      pendingAccountCommits.set(account.id, Symbol('scouting-expedition-launch-commit'))
      persistAccount(account)
      if (!await confirmAccountCommit(account)) return json(res, 503, { error: '服务器保存失败，操作状态未确认，请稍后刷新存档检查' })
      persistMarket()
      broadcastMarket()
      broadcast(account, String(req.headers['x-fm-client'] ?? '').slice(0, 128))
      await sendJson(200, { ok: true, auction: bid.auction, market: marketPayload(), revision: account.revision, game: publicGame(account), serverTime: t }, true)
      return
    }

    if (url.pathname === '/api/scouting/expedition/delete' && req.method === 'POST') {
      const body = await readJsonBody(req)
      if (pendingAccountCommits.has(account.id) && !await confirmAccountCommit(account)) return json(res, 503, { error: '服务器存档尚未确认，请稍后重试' })
      advanceAccount(account)
      if (typeof body.expeditionId !== 'string' || !body.expeditionId || !Number.isSafeInteger(body.baseRevision)) return json(res, 400, { error: '外派记录或版本无效' })
      const baseRevision = Number(body.baseRevision)
      const serverAdvanced = baseRevision >= (account.lastUserRevision ?? account.revision)
      if (baseRevision > account.revision || (baseRevision !== account.revision && !serverAdvanced)) { await sendJson(409, { error: '存档已变化，请刷新报告', revision: account.revision, game: publicGame(account) }, true); return }
      const game = structuredClone(account.game)
      const outcome = deleteScoutExpedition(game, body.expeditionId, now())
      if (!outcome.ok) { await sendJson(400, { error: outcome.error, revision: account.revision, game: publicGame(account) }, true); return }
      account.game = game
      accountSync.delete(account)
      account.revision++
      account.lastUserRevision = account.revision
      account.updatedAt = now()
      pendingAccountCommits.set(account.id, Symbol('scouting-expedition-delete-commit'))
      persistAccount(account)
      if (!await confirmAccountCommit(account)) return json(res, 503, { error: '服务器保存失败，操作状态未确认，请稍后刷新存档检查' })
      broadcast(account, String(req.headers['x-fm-client'] ?? '').slice(0, 128))
      await sendJson(200, { ok: true, revision: account.revision, game: publicGame(account), serverTime: now() }, true)
      return
    }

    if (url.pathname === '/api/club/shirt-numbers' && req.method === 'POST') {
      const body = await readJsonBody(req)
      if (pendingAccountCommits.has(account.id) && !await confirmAccountCommit(account)) return json(res, 503, { error: '服务器存档尚未确认，请稍后重试' })
      advanceAccount(account)
      const baseRevision = body.baseRevision
      if (typeof baseRevision !== 'number' || !Number.isSafeInteger(baseRevision) || baseRevision > account.revision || baseRevision < (account.lastUserRevision ?? account.revision)) {
        await sendJson(409, { error: '阵容或球衣号码已变化，请刷新后重试', revision: account.revision, game: publicGame(account) }, true)
        return
      }
      const game = { ...account.game, roster: account.game.roster.map((player) => ({ ...player })) }
      const outcome = setShirtNumbers(game, body.numbers)
      if (!outcome.ok) { await sendJson(400, { error: outcome.error, revision: account.revision, game: publicGame(account) }, true); return }
      account.game = game
      accountSync.delete(account)
      account.revision++
      account.lastUserRevision = account.revision
      account.updatedAt = now()
      pendingAccountCommits.set(account.id, Symbol('shirt-number-commit'))
      persistAccount(account)
      if (!await confirmAccountCommit(account)) return json(res, 503, { error: '服务器保存尚未确认，请刷新检查，勿重复操作' })
      publishClub(account)
      broadcast(account, String(req.headers['x-fm-client'] ?? '').slice(0, 128))
      await sendJson(200, { ...outcome, revision: account.revision, game: publicGame(account), serverTime: now() }, true)
      return
    }

    if (
      (url.pathname === '/api/club/hall-of-fame/induct'
        || url.pathname === '/api/club/hall-of-fame/retire-number'
        || url.pathname === '/api/club/hall-of-fame/unretire-number')
      && req.method === 'POST'
    ) {
      const body = await readJsonBody(req)
      if (pendingAccountCommits.has(account.id) && !await confirmAccountCommit(account)) return json(res, 503, { error: '服务器存档尚未确认，请稍后重试' })
      advanceAccount(account)
      const baseRevision = body.baseRevision
      if (typeof baseRevision !== 'number' || !Number.isSafeInteger(baseRevision) || baseRevision > account.revision || baseRevision < (account.lastUserRevision ?? account.revision)) {
        await sendJson(409, { error: '俱乐部数据已变化，请刷新后重试', revision: account.revision, game: publicGame(account) }, true)
        return
      }
      const game: GameState = {
        ...account.game,
        ...(account.game.hallOfFame ? { hallOfFame: structuredClone(account.game.hallOfFame) } : {}),
      }
      const at = now()
      const outcome = url.pathname === '/api/club/hall-of-fame/induct'
        ? inductHallOfFame(game, {
            playerId: typeof body.playerId === 'string' ? body.playerId : '',
            tribute: typeof body.tribute === 'string' ? body.tribute : undefined,
            now: at,
          })
        : url.pathname === '/api/club/hall-of-fame/retire-number'
          ? retireShirtNumber(game, {
              playerId: typeof body.playerId === 'string' ? body.playerId : '',
              number: typeof body.number === 'number' ? body.number : undefined,
              note: typeof body.note === 'string' ? body.note : undefined,
              now: at,
            })
          : unretireShirtNumber(game, typeof body.number === 'number' ? body.number : -1)
      if (!outcome.ok) { await sendJson(400, { error: outcome.error, revision: account.revision, game: publicGame(account) }, true); return }
      account.game = game
      accountSync.delete(account)
      account.revision++
      account.lastUserRevision = account.revision
      account.updatedAt = at
      pendingAccountCommits.set(account.id, Symbol('hall-of-fame-commit'))
      persistAccount(account)
      if (!await confirmAccountCommit(account)) return json(res, 503, { error: '服务器保存尚未确认，请刷新检查，勿重复操作' })
      publishClub(account)
      broadcast(account, String(req.headers['x-fm-client'] ?? '').slice(0, 128))
      await sendJson(200, { ...outcome, revision: account.revision, game: publicGame(account), serverTime: now() }, true)
      return
    }

    if (url.pathname === '/api/injury/heal' && req.method === 'POST') {
      const body = await readJsonBody(req)
      if (typeof body?.playerId !== 'string') return json(res, 400, { error: '球员 ID 无效' })
      if (pendingAccountCommits.has(account.id) && !await confirmAccountCommit(account)) return json(res, 503, { error: '服务器存档尚未确认，请稍后重试' })
      advanceAccount(account)
      const at = now()
      const game = structuredClone(account.game)
      const player = game.roster.find(item => item.id === body.playerId)
      const book = sharedWorld.matchBook!
      const id = player && personKey(player)
      const sharedUntil = id ? book.injuries[id] : undefined
      if (id && sharedUntil !== undefined) {
        const injuries = game.injuries ??= {}
        injuries[id] = Math.max(injuries[id] ?? 0, sharedUntil)
      }
      const cupBan = player && Object.values(book.cupDiscipline ?? {}).some(discipline =>
        (discipline?.suspensions[player.id]?.matches ?? 0) > 0)
      const outcome = cupBan ? { ok: false, error: '停赛球员不可使用理疗券' }
        : healMinorInjury(game, body.playerId, at, officialLineupLocked(account, at) || !!liveMatchFor(account))
      if (!outcome.ok) {
        await sendJson(400, { ...outcome, revision: account.revision, game: publicGame(account) }, true)
        return
      }

      const injuryKey = id!
      const previousHealed = book.healedInjuries
      book.healedInjuries = Object.fromEntries(Object.entries(previousHealed ?? {}).filter(([, until]) => until > at))
      book.healedInjuries[injuryKey] = Math.max(previousHealed?.[injuryKey] ?? 0, sharedUntil ?? 0, account.game.injuries?.[injuryKey] ?? 0)
      delete book.injuries[injuryKey]
      syncUnlockedAchievements(game, at)
      const revision = account.revision + 1
      const updated = { game, revision, lastUserRevision: revision, updatedAt: at }
      sharedMatchBookVersion++
      worldDirty = true
      worldPendingScopes.add('matchBook')
      try {
        flushWorldSync(false, { ...account, ...updated })
      } catch (error) {
        if (sharedUntil !== undefined) book.injuries[injuryKey] = sharedUntil
        book.healedInjuries = previousHealed
        scheduleWorldWrite()
        console.error('理疗存档提交失败', error)
        return json(res, 503, { error: '理疗操作未保存，请稍后重试' })
      }
      Object.assign(account, updated)
      ephemeralRevisionDirty.delete(account.id)
      accountSync.delete(account)
      publishClub(account)
      broadcast(account, String(req.headers['x-fm-client'] ?? '').slice(0, 128))
      await sendJson(200, { ...outcome, revision: account.revision, game: publicGame(account), serverTime: now() }, true)
      return
    }

    if (url.pathname === '/api/injury/pro-medical-team' && req.method === 'POST') {
      const body = await readJsonBody(req)
      if (typeof body?.playerId !== 'string') return json(res, 400, { error: '球员 ID 无效' })
      if (pendingAccountCommits.has(account.id) && !await confirmAccountCommit(account)) return json(res, 503, { error: '服务器存档尚未确认，请稍后重试' })
      advanceAccount(account)
      const at = now()
      const staged = stageProMedicalTeam(account, body.playerId, at, officialLineupLocked(account, at) || !!liveMatchFor(account))
      if (!staged.ok) {
        await sendJson(400, { ok: false, error: staged.error, revision: account.revision, game: publicGame(account) }, true)
        return
      }
      const { game, until, injuryKey, previousBookUntil, previousHealed } = staged
      const book = sharedWorld.matchBook!
      // 保留旧伤停作为“已处理”标记：旧页面若带着更长的伤停回来，保存时会被丢弃，不能覆盖缩短结果。
      const staleUntil = Math.max(previousBookUntil ?? 0, previousHealed ?? 0, account.game.injuries?.[injuryKey] ?? 0)
      book.injuries[injuryKey] = until
      book.healedInjuries ??= {}
      book.healedInjuries[injuryKey] = staleUntil
      syncUnlockedAchievements(game, at)
      const revision = account.revision + 1
      const updated = { game, revision, lastUserRevision: revision, updatedAt: at }
      sharedMatchBookVersion++
      worldDirty = true
      worldPendingScopes.add('matchBook')
      try {
        flushWorldSync(false, { ...account, ...updated })
      } catch (error) {
        if (previousBookUntil === undefined) delete book.injuries[injuryKey]
        else book.injuries[injuryKey] = previousBookUntil
        if (previousHealed === undefined) delete book.healedInjuries?.[injuryKey]
        else (book.healedInjuries ??= {})[injuryKey] = previousHealed
        scheduleWorldWrite()
        console.error('专业医疗团队存档提交失败', error)
        return json(res, 503, { error: '专业医疗团队操作未保存，请稍后重试' })
      }
      Object.assign(account, updated)
      ephemeralRevisionDirty.delete(account.id)
      accountSync.delete(account)
      publishClub(account)
      broadcast(account, String(req.headers['x-fm-client'] ?? '').slice(0, 128))
      await sendJson(200, { ok: true, playerId: body.playerId, until, revision: account.revision, game: publicGame(account), serverTime: now() }, true)
      return
    }

    if (url.pathname === '/api/club/cosmetics' && req.method === 'POST') {
      const body = await readJsonBody(req)
      if (pendingAccountCommits.has(account.id) && !await confirmAccountCommit(account)) return json(res, 503, { error: '服务器存档尚未确认，请稍后重试' })
      advanceAccount(account)
      const clubId = ownedClubId(account)
      if (!clubId) return json(res, 400, { error: '找不到本队' })
      const game = structuredClone(account.game)
      const outcome = equipClubCosmetics(game, body)
      if (!outcome.ok) return json(res, 400, outcome)
      const at = now()
      syncUnlockedAchievements(game, at)
      const revision = account.revision + 1
      const updated = { game, revision, lastUserRevision: revision, updatedAt: at }
      try {
        accountStore.writeWorldPartsSync([], [], { ...account, ...updated })
      } catch (error) {
        console.error('外观存档提交失败', error)
        return json(res, 503, { error: '外观未保存，请稍后重试' })
      }
      Object.assign(account, updated)
      ephemeralRevisionDirty.delete(account.id)
      accountSync.delete(account)
      publishClub(account)
      pullSharedWorld(account)
      const event = `data: ${JSON.stringify({ type: 'club-cosmetics', clubId, ...publicClubCosmetics(account.game.cosmetics) })}\n\n`
      for (const group of clients.values()) for (const client of group) sendClientRaw(client, event)
      broadcast(account, String(req.headers['x-fm-client'] ?? '').slice(0, 128))
      await sendJson(200, { ...outcome, revision: account.revision, game: publicGame(account), serverTime: now() }, true)
      return
    }

    if (url.pathname === '/api/youth/action' && req.method === 'POST') {
      const body = await readJsonBody(req)
      if (pendingAccountCommits.has(account.id) && !await confirmAccountCommit(account)) return json(res, 503, { error: '服务器存档尚未确认，请稍后重试' })
      advanceAccount(account)
      const baseRevision = body.baseRevision
      if (typeof baseRevision !== 'number' || !Number.isSafeInteger(baseRevision) || baseRevision < 0 || baseRevision > account.revision || baseRevision < youthRevisionOf(account)) {
        await sendJson(409, { error: '青训状态已变化，请刷新后重试', revision: account.revision, game: publicGame(account) }, true)
        return
      }
      const game = structuredClone(account.game)
      const outcome = applyYouthAction(game, body, now(), officialLineupLocked(account, now()) || !!liveMatchFor(account), otherPlayersForYouthNaming(account))
      if (!outcome.ok) { await sendJson(400, { error: outcome.error, revision: account.revision, game: publicGame(account) }, true); return }
      account.game = game
      accountSync.delete(account)
      account.revision++
      account.lastUserRevision = account.revision
      markYouthChanged(account)
      account.updatedAt = now()
      pendingAccountCommits.set(account.id, Symbol('youth-commit'))
      persistAccount(account)
      if (!await confirmAccountCommit(account)) return json(res, 503, { error: '服务器保存尚未确认，请刷新检查，勿重复操作' })
      publishClub(account)
      broadcast(account, String(req.headers['x-fm-client'] ?? '').slice(0, 128))
      await sendJson(200, { ...outcome, revision: account.revision, game: publicGame(account), serverTime: now() }, true)
      return
    }

    if (url.pathname === '/api/season-events/classic') {
      const cup = classicCupForSeason()
      if (!cup || account.game.season.index !== cup.seasonIndex) return json(res, 409, { error: '本赛季未开放经典国家队杯' })
      if (req.method === 'POST') {
        const body = await readJsonBody(req)
        if (cup.seasonIndex !== sharedWorld.world.seasonIndex) return json(res, 409, { error: '活动赛季已变更，请刷新' })
        const outcome = applyClassicCupAction(cup, account.id, body, now())
        if (!outcome.ok) return json(res, 400, { error: outcome.error })
        persistClassicCup()
      } else if (req.method !== 'GET') return json(res, 405, { error: '不支持此操作' })
      advanceAccount(account)
      await sendJson(200, { cup: projectClassicCupFor(cup, account.id), serverTime: now() }, true)
      return
    }

    if (url.pathname === '/api/season-events/pitch-cards/leaderboard' && req.method === 'GET') {
      const t = now()
      const leaderboard = pitchCardLeaderboardFor(account.id, t)
      await sendJson(200, { leaderboard, serverTime: t }, true)
      return
    }

    if (url.pathname === '/api/season-events/predictions' && req.method === 'GET') {
      const t = now()
      refreshPredictions()
      advanceAccount(account)
      const slates: DailyPredictionSlate[] = (sharedWorld.predictions ?? [])
        .filter((s) => s.seasonIndex === sharedWorld.world.seasonIndex)
        .slice(-8)
      const leaderboard = predictionLeaderboardFor(account.id, t)
      await sendJson(200, { slates, leaderboard, revision: account.revision, game: publicGame(account), serverTime: t }, true)
      return
    }

    if (url.pathname === '/api/season-events/predictions/submit' && req.method === 'POST') {
      const body = await readJsonBody(req)
      if (pendingAccountCommits.has(account.id) && !await confirmAccountCommit(account)) {
        return json(res, 503, { error: '服务器存档尚未确认，请稍后重试' })
      }
      const t = now()
      refreshPredictions()
      advanceAccount(account)
      const slateId = typeof body.slateId === 'string' ? body.slateId : ''
      const slate = (sharedWorld.predictions ?? []).find((s) => s.slateId === slateId && s.seasonIndex === sharedWorld.world.seasonIndex)
      if (!slate) {
        await sendJson(404, { error: '未找到对应期次的赛事预测题目，请刷新后重试' }, true)
        return
      }
      const picks = Array.isArray(body.picks) ? (body.picks as PlayerPredictionPick[]) : []
      const staged = structuredClone(account.game)
      const outcome = validateAndSubmitPredictionTicket(staged, slate, picks, t)
      if (!outcome.ok) {
        await sendJson(400, { error: outcome.error, revision: account.revision, game: publicGame(account), serverTime: t }, true)
        return
      }
      if (outcome.deltaGold > 0) {
        const reserved = reservedAuctionFunds(account)
        if (economyOf(staged).balance < reserved) {
          await sendJson(400, { error: `可用余额不足（当前有 ${reserved.toLocaleString()} 金币正被市场竞拍占用，可改选免费档或低档）`, revision: account.revision, game: publicGame(account), serverTime: t }, true)
          return
        }
      }
      account.game = staged
      account.revision++
      account.lastUserRevision = account.revision
      account.updatedAt = t
      pendingAccountCommits.set(account.id, Symbol('predictions-commit'))
      persistAccount(account)
      broadcast(account, String(req.headers['x-fm-client'] ?? '').slice(0, 128))
      const slates = (sharedWorld.predictions ?? [])
        .filter((s) => s.seasonIndex === sharedWorld.world.seasonIndex)
        .slice(-8)
      const leaderboard = predictionLeaderboardFor(account.id, t)
      await sendJson(200, {
        ok: true,
        ticket: outcome.ticket,
        deltaGold: outcome.deltaGold,
        slates,
        leaderboard,
        revision: account.revision,
        game: publicGame(account),
        serverTime: t,
      }, true)
      return
    }

    if (url.pathname === '/api/club/sponsor-bounty/accept' && req.method === 'POST') {
      const body = await readJsonBody(req)
      if (pendingAccountCommits.has(account.id) && !await confirmAccountCommit(account)) {
        return json(res, 503, { error: '服务器存档尚未确认，请稍后重试' })
      }
      const t = now()
      advanceAccount(account)
      const offerId = typeof body.offerId === 'string' ? body.offerId : ''
      const staged = structuredClone(account.game)
      ensureSponsorBountyOffers(staged)
      const outcome = acceptSponsorBounty(staged, offerId)
      if (!outcome.ok) {
        await sendJson(400, { error: outcome.error, revision: account.revision, game: publicGame(account), serverTime: t }, true)
        return
      }
      account.game = staged
      account.revision++
      account.lastUserRevision = account.revision
      account.updatedAt = t
      pendingAccountCommits.set(account.id, Symbol('sponsor-bounty-accept'))
      persistAccount(account)
      broadcast(account, String(req.headers['x-fm-client'] ?? '').slice(0, 128))
      await sendJson(200, { ok: true, revision: account.revision, game: publicGame(account), serverTime: t }, true)
      return
    }

    if (url.pathname === '/api/club/sponsor-bounty/decline' && req.method === 'POST') {
      if (pendingAccountCommits.has(account.id) && !await confirmAccountCommit(account)) {
        return json(res, 503, { error: '服务器存档尚未确认，请稍后重试' })
      }
      const t = now()
      advanceAccount(account)
      const staged = structuredClone(account.game)
      declineSponsorBounty(staged)
      account.game = staged
      account.revision++
      account.lastUserRevision = account.revision
      account.updatedAt = t
      pendingAccountCommits.set(account.id, Symbol('sponsor-bounty-decline'))
      persistAccount(account)
      broadcast(account, String(req.headers['x-fm-client'] ?? '').slice(0, 128))
      await sendJson(200, { ok: true, revision: account.revision, game: publicGame(account), serverTime: t }, true)
      return
    }

    if (url.pathname === '/api/youth/scout-region' && req.method === 'POST') {
      const body = await readJsonBody(req)
      if (pendingAccountCommits.has(account.id) && !await confirmAccountCommit(account)) {
        return json(res, 503, { error: '服务器存档尚未确认，请稍后重试' })
      }
      const t = now()
      advanceAccount(account)
      if (!isYouthScoutRegionId(body.region)) {
        await sendJson(400, { error: '无效的青训球探大区', revision: account.revision, game: publicGame(account), serverTime: t }, true)
        return
      }
      const staged = structuredClone(account.game)
      const outcome = setYouthScoutRegion(staged, body.region)
      if (!outcome.ok) {
        await sendJson(400, { error: outcome.error, revision: account.revision, game: publicGame(account), serverTime: t }, true)
        return
      }
      if (outcome.cost > 0) {
        const reserved = reservedAuctionFunds(account)
        if (availableClubOperatingFunds(staged) < reserved) {
          await sendJson(400, { error: `可用资金不足（当前有 ${reserved.toLocaleString()} 金币正被市场竞拍占用）`, revision: account.revision, game: publicGame(account), serverTime: t }, true)
          return
        }
      }
      account.game = staged
      account.revision++
      account.lastUserRevision = account.revision
      markYouthChanged(account)
      account.updatedAt = t
      pendingAccountCommits.set(account.id, Symbol('youth-scout-region'))
      persistAccount(account)
      broadcast(account, String(req.headers['x-fm-client'] ?? '').slice(0, 128))
      await sendJson(200, { ok: true, cost: outcome.cost, revision: account.revision, game: publicGame(account), serverTime: t }, true)
      return
    }

    if (url.pathname === '/api/club/staff/hire' && req.method === 'POST') {
      const body = await readJsonBody(req)
      if (pendingAccountCommits.has(account.id) && !await confirmAccountCommit(account)) {
        return json(res, 503, { error: '服务器存档尚未确认，请稍后重试' })
      }
      const t = now()
      advanceAccount(account)
      const candidateId = typeof body.candidateId === 'string' ? body.candidateId : ''
      const staged = structuredClone(account.game)
      ensureStaffMarket(staged)
      const outcome = hireClubStaff(staged, candidateId)
      if (!outcome.ok) {
        await sendJson(400, { error: outcome.error, revision: account.revision, game: publicGame(account), serverTime: t }, true)
        return
      }
      const reservedHire = reservedAuctionFunds(account)
      if (outcome.cost > 0 && availableClubOperatingFunds(staged) < reservedHire) {
        await sendJson(400, { error: `可用资金不足（当前有 ${reservedHire.toLocaleString()} 金币正被市场竞拍占用）`, revision: account.revision, game: publicGame(account), serverTime: t }, true)
        return
      }
      account.game = staged
      account.revision++
      account.lastUserRevision = account.revision
      account.updatedAt = t
      pendingAccountCommits.set(account.id, Symbol('club-staff-hire'))
      persistAccount(account)
      broadcast(account, String(req.headers['x-fm-client'] ?? '').slice(0, 128))
      await sendJson(200, { ok: true, cost: outcome.cost, revision: account.revision, game: publicGame(account), serverTime: t }, true)
      return
    }

    if (url.pathname === '/api/club/staff/renew' && req.method === 'POST') {
      const body = await readJsonBody(req)
      if (pendingAccountCommits.has(account.id) && !await confirmAccountCommit(account)) {
        return json(res, 503, { error: '服务器存档尚未确认，请稍后重试' })
      }
      const t = now()
      advanceAccount(account)
      if (!isStaffRoleId(body.role)) {
        await sendJson(400, { error: '无效的教练组席位', revision: account.revision, game: publicGame(account), serverTime: t }, true)
        return
      }
      const staged = structuredClone(account.game)
      const outcome = renewClubStaff(staged, body.role)
      if (!outcome.ok) {
        await sendJson(400, { error: outcome.error, revision: account.revision, game: publicGame(account), serverTime: t }, true)
        return
      }
      const reservedRenew = reservedAuctionFunds(account)
      if (outcome.cost > 0 && availableClubOperatingFunds(staged) < reservedRenew) {
        await sendJson(400, { error: `可用资金不足（当前有 ${reservedRenew.toLocaleString()} 金币正被市场竞拍占用）`, revision: account.revision, game: publicGame(account), serverTime: t }, true)
        return
      }
      account.game = staged
      account.revision++
      account.lastUserRevision = account.revision
      account.updatedAt = t
      pendingAccountCommits.set(account.id, Symbol('club-staff-renew'))
      persistAccount(account)
      broadcast(account, String(req.headers['x-fm-client'] ?? '').slice(0, 128))
      await sendJson(200, { ok: true, cost: outcome.cost, revision: account.revision, game: publicGame(account), serverTime: t }, true)
      return
    }

    if (url.pathname === '/api/club/staff/dismiss' && req.method === 'POST') {
      const body = await readJsonBody(req)
      if (pendingAccountCommits.has(account.id) && !await confirmAccountCommit(account)) {
        return json(res, 503, { error: '服务器存档尚未确认，请稍后重试' })
      }
      const t = now()
      advanceAccount(account)
      if (!isStaffRoleId(body.role)) {
        await sendJson(400, { error: '无效的教练组席位', revision: account.revision, game: publicGame(account), serverTime: t }, true)
        return
      }
      const staged = structuredClone(account.game)
      const outcome = dismissClubStaff(staged, body.role)
      if (!outcome.ok) {
        await sendJson(400, { error: outcome.error, revision: account.revision, game: publicGame(account), serverTime: t }, true)
        return
      }
      const reservedDismiss = reservedAuctionFunds(account)
      if (outcome.buyout > 0 && availableClubOperatingFunds(staged) < reservedDismiss) {
        await sendJson(400, { error: `可用资金不足（当前有 ${reservedDismiss.toLocaleString()} 金币正被市场竞拍占用）`, revision: account.revision, game: publicGame(account), serverTime: t }, true)
        return
      }
      account.game = staged
      account.revision++
      account.lastUserRevision = account.revision
      account.updatedAt = t
      pendingAccountCommits.set(account.id, Symbol('club-staff-dismiss'))
      persistAccount(account)
      broadcast(account, String(req.headers['x-fm-client'] ?? '').slice(0, 128))
      await sendJson(200, { ok: true, buyout: outcome.buyout, revision: account.revision, game: publicGame(account), serverTime: t }, true)
      return
    }

    if (url.pathname === '/api/season-events/action' && req.method === 'POST') {
      const body = await readJsonBody(req)
      if (pendingAccountCommits.has(account.id) && !await confirmAccountCommit(account)) return json(res, 503, { error: '服务器存档尚未确认，请稍后重试' })
      advanceAccount(account)
      const baseRevision = typeof body.baseRevision === 'number' ? body.baseRevision : NaN
      const exact = baseRevision === account.revision
      // 后台推进体能、赛果等也会涨 revision；活动操作仍按最新进度和限次校验。
      const stageAction =
        body.action === 'start_stage' ||
        body.action === 'clear_stage' ||
        body.action === 'claim_book' ||
        body.action === 'classic_claim_reward' ||
        (typeof body.action === 'string' && (body.action.startsWith('draft_') || body.action.startsWith('pitch_cards_') || body.action.startsWith('brawl_')))
      const onlyServerAdvanced = stageAction && baseRevision >= (account.lastUserRevision ?? account.revision) && baseRevision < account.revision
      if (!Number.isSafeInteger(body.baseRevision) || (!exact && !onlyServerAdvanced)) {
        await sendJson(409, { error: '活动状态已变化，请刷新后重试', revision: account.revision, game: publicGame(account) }, true)
        return
      }
      const game = structuredClone(account.game)
      const prevMatchEnded = Boolean(game.seasonEvents?.pitchCards?.activeMatch?.ended)
      const ghostPool: PitchCardGhostSnapshot[] | undefined =
        body.action === 'pitch_cards_start'
          ? pitchCardGhostPoolFor(account.id)
          : undefined
      const outcome = applySeasonEventAction(game, body, now(), {
        ghostPool,
        selfGhostId: `ghost:${account.id}`,
      })
      if (!outcome.ok) {
        await sendJson(400, { error: outcome.error, revision: account.revision, game: publicGame(account) }, true)
        return
      }
      if (body.action === 'draft_live_start' || body.action === 'brawl_live_start') game.ui = { screen: 'match' }
      // 异步幽灵防守战报回写（绝不扣防守方 MMR，仅记录防守拦截荣誉）
      const finishedPitchMatch = game.seasonEvents?.pitchCards?.activeMatch
      if (
        !prevMatchEnded &&
        finishedPitchMatch?.ended &&
        finishedPitchMatch.winReason !== 'draw' &&
        finishedPitchMatch.mode === 'ranked' &&
        finishedPitchMatch.opponentGhostId.startsWith('ghost:')
      ) {
        const defenderId = finishedPitchMatch.opponentGhostId.slice('ghost:'.length)
        const defender = db.accounts.find((other) => other.id === defenderId)
        if (defender?.game.seasonEvents?.seasonIndex === game.season.index && defender.game.seasonEvents.pitchCards) {
          recordPitchCardDefenseResult(
            defender.game.seasonEvents.pitchCards,
            game.clubName || '挑战者',
            finishedPitchMatch.winner === 1,
            `${finishedPitchMatch.sides[0].score}:${finishedPitchMatch.sides[1].score}`,
            now(),
          )
          defender.revision++
          defender.updatedAt = now()
          persistAccount(defender)
        }
      }
      account.game = game
      accountSync.delete(account)
      account.revision++
      account.lastUserRevision = account.revision
      account.updatedAt = now()
      pendingAccountCommits.set(account.id, Symbol('season-events-commit'))
      persistAccount(account)
      if (!await confirmAccountCommit(account)) return json(res, 503, { error: '服务器保存尚未确认，请刷新检查，勿重复操作' })
      broadcast(account, String(req.headers['x-fm-client'] ?? '').slice(0, 128))
      let replyOutcome: Record<string, unknown> = outcome as unknown as Record<string, unknown>
      if (typeof body.action === 'string' && body.action.startsWith('brawl_')) {
        const { state: _state, period: _period, ...rest } = replyOutcome
        replyOutcome = {
          ...rest,
          mutationBrawl: publicMutationBrawlView(account.game.seasonEvents?.mutationBrawl),
        }
      }
      await sendJson(200, { ...replyOutcome, revision: account.revision, game: publicGame(account), serverTime: now() }, true)
      return
    }

    if (['/api/board/choose', '/api/board/slider', '/api/club/upgrade', '/api/club/position-complex/upgrade', '/api/club/position-complex/unlock-builder'].includes(url.pathname) && req.method === 'POST') {
      const body = await readJsonBody(req)
      if (pendingAccountCommits.has(account.id) && !await confirmAccountCommit(account)) return json(res, 503, { error: '服务器存档尚未确认，请稍后重试' })
      const slimReply = req.headers['x-fm-slim'] === '1'
      const beforeAdvance = account.revision
      const baseRevision = body.baseRevision === undefined ? beforeAdvance : Number(body.baseRevision)
      const resourceBaseline = slimReply ? { roster: snapshotPlayerResources(account, baseRevision) } : undefined
      advanceAccount(account)
      const patchComplete = resourcePatchCovers(account, baseRevision)
      // 董事会与设施升级只修改 board / economy（升级青训学院时附带 youth）：
      // 1) 浅拷主体避免深拷 5MB+ 存档；2) 走异步 persistAccount，不阻塞等待全服 55 账号的批量 flush 队列；
      // 3) 精简模式仅回传 ~600B 的 patch，彻底消除手机端 574KB 回包与超时。
      const game: GameState = {
        ...account.game,
        board: structuredClone(account.game.board),
        economy: structuredClone(account.game.economy),
        ...(account.game.youth ? { youth: structuredClone(account.game.youth) } : {}),
      }
      let outcome: { ok: boolean; error?: string }
      if (url.pathname === '/api/board/choose') {
        const hasAmbition = body.ambition !== undefined
        const hasFocus = body.focus !== undefined
        if (!hasAmbition && !hasFocus) return json(res, 400, { error: '请提供目标档位（ambition）或考核重心（focus）' })
        if (hasAmbition && !isBoardAmbition(body.ambition)) return json(res, 400, { error: '目标档位无效（safe / expected / ambitious）' })
        const focus = isBoardFocus(body.focus) ? body.focus : undefined
        if (hasFocus && !focus) return json(res, 400, { error: '考核重心无效（balanced / league / cup）' })
        const scope = body.scope === 'offseason' || body.scope === 'current' ? body.scope : undefined
        if (body.scope !== undefined && !scope) return json(res, 400, { error: 'scope 无效' })
        const tier = isBoardTier(body.tier) ? body.tier : undefined
        if (body.tier !== undefined && !tier) return json(res, 400, { error: 'tier 无效（division2 / division1 / champions）' })
        if (hasAmbition) {
          outcome = chooseBoardAmbition(game, body.ambition as import('../src/game/types.ts').BoardAmbition, {
            ...(scope ? { scope } : {}),
            ...(tier ? { tier } : {}),
            ...(focus ? { focus } : {}),
            ...(body.lock === true ? { lock: true } : {}),
            committedAuctions: reservedAuctionFunds(account),
            clubId: ownedClubId(account),
            teamsById: sharedWorld.teams,
            ratingsById: boardRatingsByClubId(),
          })
        } else {
          outcome = chooseBoardFocus(game, focus!, {
            ...(scope ? { scope } : {}),
            ...(tier ? { tier } : {}),
            clubId: ownedClubId(account),
            teamsById: sharedWorld.teams,
            ratingsById: boardRatingsByClubId(),
          })
        }
      } else if (url.pathname === '/api/board/slider') {
        if (typeof body.transferDelta !== 'number' || !Number.isSafeInteger(body.transferDelta)) return json(res, 400, { error: '预算调整额度必须是整数' })
        outcome = adjustBoardBudgetSlider(game, body.transferDelta, reservedAuctionFunds(account))
      } else if (url.pathname === '/api/club/position-complex/upgrade') {
        const wing = typeof body.wing === 'string' ? body.wing : ''
        if (!isPositionFacilityId(wing)) return json(res, 400, { error: '无效的专项训练场馆' })
        outcome = startPositionWingUpgrade(game, wing, now(), rosterWageBill(game.roster))
      } else if (url.pathname === '/api/club/position-complex/unlock-builder') {
        outcome = unlockPositionBuilder(game, rosterWageBill(game.roster))
      } else {
        const facilityId = typeof body.facilityId === 'string' ? body.facilityId : ''
        if (!Object.hasOwn(FACILITIES, facilityId)) return json(res, 400, { error: '无效的设施' })
        outcome = upgradeFacility(game, facilityId as FacilityId)
      }
      if (!outcome.ok) {
        if (slimReply) {
          json(res, 400, { error: outcome.error, revision: account.revision, patch: { board: account.game.board, economy: account.game.economy }, serverTime: now() })
          return
        }
        await sendJson(400, { error: outcome.error, revision: account.revision, game: publicGame(account) }, true)
        return
      }
      account.game.board = game.board
      account.game.economy = game.economy
      if (game.youth) account.game.youth = game.youth
      account.revision++
      account.lastUserRevision = account.revision
      account.updatedAt = now()
      persistAccount(account)
      broadcast(account, String(req.headers['x-fm-client'] ?? '').slice(0, 128))
      if (slimReply) {
        json(res, 200, {
          ...outcome,
          revision: account.revision,
          baseRevision,
          patchComplete,
          patch: {
            board: account.game.board,
            economy: account.game.economy,
            ...(resourceBaseline && body.baseRevision !== undefined ? { players: playerResourcePatch(resourceBaseline, account.game) } : {}),
            ...(url.pathname === '/api/club/upgrade' && account.game.youth ? { youth: { ...account.game.youth, ...publicYouthScouting(account.game.youth) } } : {}),
          },
          serverTime: now(),
        })
        return
      }
      await sendJson(200, { ...outcome, revision: account.revision, game: publicGame(account), serverTime: now() }, true)
      return
    }

    /** 仅发送实际变化的球员资源字段，避免把整份 roster 塞进轻量回包。 */
    function snapshotPlayerResources(current: Account, baseRevision: number): Player[] {
      // 更早的版本可能还没收到上次精力推送。此时用全部资源字段覆盖基线。
      return baseRevision === current.revision ? current.game.roster.map(player => ({ ...player })) : []
    }

    function playerResourcePatch(before: Pick<GameState, 'roster'>, after: Pick<GameState, 'roster'>): Record<string, unknown>[] | undefined {
      const previous = new Map(before.roster.map((player) => [player.id, player]))
      const changed: Record<string, unknown>[] = []
      for (const player of after.roster) {
        const old = previous.get(player.id)
        if (old && old.energy === player.energy && old.energyAt === player.energyAt && old.condition === player.condition &&
            old.recoveryAt === player.recoveryAt && deepEqual(old.unhappy, player.unhappy)) continue
        changed.push({
          id: player.id,
          energy: player.energy,
          energyAt: player.energyAt,
          condition: player.condition,
          recoveryAt: player.recoveryAt ?? null,
          unhappy: player.unhappy ?? null,
        })
      }
      return changed.length ? changed : undefined
    }

    function trainingStartPatch(before: GameState, after: GameState, playerId: string): Record<string, unknown> {
      const patch: Record<string, unknown> = {}
      if (before.training[playerId] !== after.training[playerId]) patch.training = { [playerId]: after.training[playerId] ?? null }
      if (before.trainingPoints !== after.trainingPoints) patch.trainingPoints = after.trainingPoints ?? 0
      if (before.candidates[playerId] !== after.candidates[playerId]) patch.candidates = { [playerId]: after.candidates[playerId] ?? null }
      if (!deepEqual(before.trainingBooksByPlayer?.[playerId] ?? null, after.trainingBooksByPlayer?.[playerId] ?? null)) {
        patch.trainingBooksByPlayer = { [playerId]: after.trainingBooksByPlayer?.[playerId] ?? null }
      }
      const players = playerResourcePatch(before, after)
      if (players) patch.players = players
      return patch
    }

    /** 幂等重放/冲突恢复只带这名球员当前权威训练状态。 */
    function currentTrainingPatch(gameState: GameState, playerId: string): Record<string, unknown> {
      const player = gameState.roster.find((item) => item.id === playerId)
      return {
        training: { [playerId]: gameState.training[playerId] ?? null },
        trainingPoints: gameState.trainingPoints ?? 0,
        candidates: { [playerId]: gameState.candidates[playerId] ?? null },
        trainingBooksByPlayer: { [playerId]: gameState.trainingBooksByPlayer?.[playerId] ?? null },
        ...(player ? { players: [{ id: player.id, energy: player.energy, energyAt: player.energyAt, condition: player.condition, recoveryAt: player.recoveryAt ?? null, unhappy: player.unhappy ?? null }] } : {}),
      }
    }

    if (['/api/cards/recycle', '/api/cards/lock', '/api/cards/rename', '/api/training/start', '/api/training/cancel-unfinished', '/api/shop/buy', '/api/shop/use-breakthrough-book', '/api/achievements/claim'].includes(url.pathname) && req.method === 'POST') {
      const body = await readJsonBody(req)
      await withAccountSlot(account.id, async () => {
      if (pendingAccountCommits.has(account.id) && !await confirmAccountCommit(account)) return json(res, 503, { error: '服务器存档尚未确认，请稍后重试' })
      const slimReply = req.headers['x-fm-slim'] === '1'
      const targeted = ['/api/cards/recycle', '/api/training/start', '/api/training/cancel-unfinished'].includes(url.pathname)
      const actionBaseRevision = typeof body.baseRevision === 'number' && Number.isSafeInteger(body.baseRevision) ? body.baseRevision : undefined
      const baseRevision = actionBaseRevision ?? account.revision
      const resourceBaseline = slimReply && targeted ? { roster: snapshotPlayerResources(account, baseRevision) } : null
      advanceAccount(account)
      const actionPatchComplete = targeted ? trainingPatchCovers(account, baseRevision) : resourcePatchCovers(account, baseRevision)
      const revisionBeforeAction = account.revision
      // 三个培养热路径直接按操作隔离写入；其他接口继续使用完整克隆以兼容旧行为。
      let game: GameState = targeted ? account.game : structuredClone(account.game)
      let outcome: { ok: boolean; error?: string; points?: number; count?: number } = { ok: false }
      let recordedTrainingRequest: { playerId: string; requestId: string; startedAt: number; baseRevision: number } | undefined
      let slimPatch: Record<string, unknown> | undefined
      let slimRecovery: Record<string, unknown> | undefined
      const replyError = (status: number, error: string, patch?: Record<string, unknown>, recovery?: Record<string, unknown>) => {
        if (slimReply && targeted) {
          json(res, status, { error, revision: account.revision, patchComplete: false, ...(actionBaseRevision !== undefined ? { baseRevision: actionBaseRevision } : {}), ...(patch ? { patch } : {}), ...(recovery ? { recovery } : {}), serverTime: now() })
          return
        }
        return sendJson(status, { error, revision: account.revision, game: publicGame(account), ...(recovery ? { recovery } : {}), serverTime: now() }, true)
      }
      const currentCardsPatch = (ids: string[]): Record<string, unknown> => {
        const map = new Map((account.game.cards ?? []).map((card) => [card.id, card]))
        return { cards: Object.fromEntries(ids.map((id) => [id, map.get(id) ?? null])), trainingPoints: account.game.trainingPoints ?? 0 }
      }
      if (url.pathname === '/api/cards/recycle') {
        if (!Array.isArray(body.cardIds) || !body.cardIds.every(id => typeof id === 'string') || !Number.isSafeInteger(body.baseRevision)) {
          return replyError(400, '球员卡列表或预览版本无效')
        }
        const ids = body.cardIds as string[]
        const requestedRevision = Number(body.baseRevision)
        if (requestedRevision > account.revision || requestedRevision < (account.lastUserRevision ?? account.revision)) {
          return replyError(409, '存档已变化，请重新预览球员卡', currentCardsPatch(ids))
        }
        outcome = recyclePlayerCards(account.game, ids)
        if (!outcome.ok) {
          return replyError(400, outcome.error ?? '回收失败', currentCardsPatch(ids))
        }
        const privateGame = account.game as GameState & { recycledCardIds?: string[] }
        privateGame.recycledCardIds = [...new Set([...(privateGame.recycledCardIds ?? []), ...ids])]
        slimPatch = {
          trainingPoints: account.game.trainingPoints ?? 0,
          cardDelete: ids,
        }
        slimRecovery = { points: outcome.points ?? 0, count: outcome.count ?? ids.length, cardIds: ids }
      } else if (url.pathname === '/api/cards/lock') {
        if (typeof body.cardId !== 'string' || !body.cardId || typeof body.locked !== 'boolean') return replyError(400, '球员卡或锁定状态无效')
        outcome = setCardRecycleLock(game, body.cardId, body.locked)
      } else if (url.pathname === '/api/cards/rename') {
        if (typeof body.cardId !== 'string' || !body.cardId || typeof body.name !== 'string') return replyError(400, '球员卡或名称无效')
        outcome = renameCard(game, body.cardId, body.name)
      } else if (url.pathname === '/api/training/cancel-unfinished') {
        if (!Number.isSafeInteger(body.baseRevision)) return replyError(400, '培养确认版本无效，请重新确认。')
        if (Number(body.baseRevision) > account.revision || Number(body.baseRevision) < (account.lastUserRevision ?? account.revision)) {
          return replyError(409, '培养状态已变化，请重新确认。', {
            training: account.game.training,
            trainingReset: true,
            trainingAutoByPlayer: account.game.trainingAutoByPlayer ?? null,
            trainingAutoReset: true,
          }, { sessions: unfinishedTrainingSnapshot(account.game) })
        }
        if (Array.isArray(body.sessions) && body.sessions.length === 0) {
          if (slimReply) {
            json(res, 200, { ok: true, revision: account.revision, patchComplete: actionPatchComplete, baseRevision, patch: { players: resourceBaseline ? playerResourcePatch(resourceBaseline, account.game) : undefined }, recovery: { sessions: unfinishedTrainingSnapshot(account.game) }, serverTime: now() })
            return
          }
          await sendJson(200, { ok: true, revision: account.revision, game: publicGame(account), serverTime: now() }, true)
          return
        }
        const beforeSessions = new Set(Object.keys(account.game.training))
        const beforeAuto = account.game.trainingAutoByPlayer ?? {}
        outcome = cancelUnfinishedTraining(account.game, body.sessions)
        if (!outcome.ok) {
          return replyError(outcome.error?.includes('已变化') ? 409 : 400, outcome.error ?? '终止培养失败', {
            training: account.game.training,
            trainingReset: true,
            trainingAutoByPlayer: account.game.trainingAutoByPlayer ?? null,
            trainingAutoReset: true,
          }, { sessions: unfinishedTrainingSnapshot(account.game) })
        }
        const removed = [...beforeSessions].filter((id) => !account.game.training[id])
        const trainingStarts = (account.game as AccountTrainingGame).trainingStarts
        if (trainingStarts) for (const id of removed) delete trainingStarts[id]
        const autoPatch: Record<string, unknown> = {}
        for (const id of removed) {
          const after = account.game.trainingAutoByPlayer?.[id]
          if (after !== beforeAuto[id]) autoPatch[id] = after ?? null
        }
        slimPatch = {
          ...(removed.length ? { trainingDelete: removed } : {}),
          ...(Object.keys(autoPatch).length ? { trainingAutoByPlayer: autoPatch } : {}),
        }
        slimRecovery = { sessions: unfinishedTrainingSnapshot(account.game), deletedTrainingSessions: removed }
      } else if (url.pathname === '/api/shop/buy') {
        if (typeof body.itemId === 'string' && body.skillId === undefined) outcome = buyShopItem(game, body.itemId)
        else if (typeof body.skillId === 'string' && body.itemId === undefined) outcome = buyShopBook(game, body.skillId)
        else return replyError(400, '请指定一种兑换项')
      } else if (url.pathname === '/api/shop/use-breakthrough-book') {
        if (typeof body.playerId !== 'string' || !body.playerId || typeof body.attr !== 'string' || !body.attr) {
          return replyError(400, '请指定要突破的球员与属性')
        }
        outcome = useAttrBreakthroughBook(game, body.playerId, body.attr as import('../src/game/types.ts').AttrKey)
      } else if (url.pathname === '/api/achievements/claim') {
        if (body.all === true || body.id === undefined || body.id === '') outcome = claimAllAchievements(game, now())
        else if (typeof body.id === 'string') outcome = claimAchievement(game, body.id, now())
        else return replyError(400, '成就 ID 无效')
      } else {
        const requestId = typeof body.requestId === 'string' && body.requestId.trim() && body.requestId.length <= 80 ? body.requestId.trim() : null
        const playerId = typeof body.playerId === 'string' ? body.playerId : ''
        if (!playerId || !Array.isArray(body.bookKeys) || !body.bookKeys.every(key => typeof key === 'string') || typeof body.points !== 'number') {
          return replyError(400, '培养参数无效', playerId ? currentTrainingPatch(account.game, playerId) : undefined)
        }
        const recorded = requestId ? completedTrainingStarts.get(account)?.get(requestId) : undefined
        if (recorded && recorded.playerId === body.playerId) {
          const active = account.game.training?.[recorded.playerId]
          if (active && !active.completed && active.startedAt === recorded.startedAt) {
            let patch = currentTrainingPatch(account.game, recorded.playerId)
            if (resourceBaseline) {
              const energyChanges = playerResourcePatch(resourceBaseline, account.game)
              if (energyChanges) {
                const basePlayers = Array.isArray(patch.players) ? patch.players as Record<string, unknown>[] : []
                const byId = new Map(basePlayers.map((item) => [String(item.id), item]))
                for (const item of energyChanges) byId.set(String(item.id), item)
                patch = { ...patch, players: [...byId.values()] }
              }
            }
            if (slimReply) {
              json(res, 200, { ok: true, idempotent: true, revision: account.revision, patchComplete: recorded.patchComplete && account.revision === recorded.revision, baseRevision: recorded.baseRevision, patch, serverTime: now() })
            } else {
              broadcast(account, String(req.headers['x-fm-client'] ?? '').slice(0, 128))
              await sendJson(200, { ok: true, idempotent: true, revision: account.revision, game: publicGame(account), serverTime: now() }, true)
            }
            return
          }
          return replyError(409, '培养存档已变化，请同步后再继续。', currentTrainingPatch(account.game, recorded.playerId))
        }
        // 批量客户端带上原始版本：超时后的迟到请求不能在另一轮完成后再次扣点。旧客户端可不传。
        const requestedRevision = body.baseRevision === undefined ? undefined : Number(body.baseRevision)
        if (requestedRevision !== undefined && (!Number.isSafeInteger(requestedRevision) ||
            requestedRevision > account.revision || requestedRevision < (account.lastUserRevision ?? account.revision))) {
          return replyError(409, '培养存档已变化，请同步后再继续。', currentTrainingPatch(account.game, playerId))
        }
        const before = account.game
        const working: GameState = {
          ...account.game,
          roster: account.game.roster.map((player) => player.id === playerId ? { ...player } : player),
          training: { ...account.game.training },
          candidates: { ...account.game.candidates },
          trainingBooksByPlayer: { ...account.game.trainingBooksByPlayer },
        }
        // advanceAccount 已把全队精力/体能结算到 now；这里只推进这一名球员，避免热路径复制整档。
        outcome = startTrainingWithSupport(working, playerId, undefined, body.bookKeys as string[], body.points as number, false, now())
        if (!outcome.ok) {
          return replyError(400, outcome.error ?? '无法开始培养', currentTrainingPatch(account.game, playerId))
        }
        game = working
        const trainingGame = working as AccountTrainingGame
        trainingGame.trainingStarts = { ...trainingGame.trainingStarts, [playerId]: structuredClone(working.training[playerId]) }
        if (requestId) {
          const startedAt = working.training[playerId]?.startedAt
          if (typeof startedAt === 'number') recordedTrainingRequest = { playerId, requestId, startedAt, baseRevision: actionBaseRevision ?? revisionBeforeAction }
        }
        slimPatch = trainingStartPatch(before, working, playerId)
      }
      if (!outcome.ok) {
        return replyError(400, outcome.error ?? '操作失败', slimPatch)
      }
      account.game = game
      accountSync.delete(account)
      account.revision++
      account.lastUserRevision = account.revision
      account.updatedAt = now()
      if (recordedTrainingRequest) {
        let map = completedTrainingStarts.get(account)
        if (!map) { map = new Map(); completedTrainingStarts.set(account, map) }
        map.set(recordedTrainingRequest.requestId, { revision: account.revision, patchComplete: actionPatchComplete, ...recordedTrainingRequest })
        if (map.size > 32) {
          const oldest = map.keys().next().value
          if (oldest !== undefined) map.delete(oldest)
        }
      }
      pendingAccountCommits.set(account.id, Symbol('recycling-commit'))
      persistAccount(account)
      // 确认前等待 SQLite 事务：卡片、点数、培养快照和防重账本一起落盘。
      if (!await confirmAccountCommit(account)) {
        return json(res, 503, { error: '服务器保存失败，操作状态未确认，请稍后刷新存档检查' })
      }
      broadcast(account, String(req.headers['x-fm-client'] ?? '').slice(0, 128))
      if (slimReply && targeted) {
        // advanceAccount 可能补算了全队精力；把这段服务器权威增量一起合并，客户端无需整档 GET。
        const energyChanges = resourceBaseline ? playerResourcePatch(resourceBaseline, account.game) : undefined
        const basePlayers = Array.isArray(slimPatch?.players) ? slimPatch.players as Record<string, unknown>[] : []
        if (energyChanges) {
          const byId = new Map(basePlayers.map((item) => [String(item.id), item]))
          for (const item of energyChanges) byId.set(String(item.id), item)
          slimPatch = { ...(slimPatch ?? {}), players: [...byId.values()] }
        }
        json(res, 200, {
          ...outcome,
          revision: account.revision,
          patchComplete: actionPatchComplete,
          baseRevision,
          patch: slimPatch ?? {},
          ...(slimRecovery ? { recovery: slimRecovery } : {}),
          serverTime: now(),
        })
        return
      }
      await sendJson(200, { ...outcome, revision: account.revision, game: publicGame(account), serverTime: now() }, true)
      return
      })
      return
    }

    if (url.pathname === '/api/training/settle-round' && req.method === 'POST') {
      const body = await readJsonBody(req)
      await withAccountSlot(account.id, async () => {
      if (pendingAccountCommits.has(account.id) && !await confirmAccountCommit(account)) return json(res, 503, { error: '服务器存档尚未确认，请稍后重试' })
      const baseRevision = Number(body.baseRevision)
      const resourceBaseline = { roster: snapshotPlayerResources(account, baseRevision) }
      advanceAccount(account)
      const slimReply = req.headers['x-fm-slim'] === '1'
      const playerId = typeof body.playerId === 'string' ? body.playerId : ''
      const requestId = typeof body.requestId === 'string' && body.requestId.length <= 120 ? body.requestId.trim() : ''
      const submitted = body.session && typeof body.session === 'object' ? body.session as TrainingSession : undefined
      const submittedCard = body.card as { id?: unknown } | undefined
      const clientCardId = typeof submittedCard?.id === 'string' ? submittedCard.id : ''
      const submittedRule = body.recycleRule as { enabled?: unknown; maxCa?: unknown } | undefined
      if (body.recycleRule !== undefined && (typeof submittedRule?.enabled !== 'boolean' ||
          typeof submittedRule.maxCa !== 'number' || !Number.isFinite(submittedRule.maxCa))) {
        return json(res, 400, { error: '自动分解条件无效' })
      }
      const recycleRule = submittedRule ? normalizeRecycleRule({ enabled: submittedRule.enabled === true, maxCa: Number(submittedRule.maxCa) }) : undefined
      const game = account.game as AccountTrainingGame
      const currentCard = game.cards?.find(item => item.id === clientCardId)
      const fail = (status: number, error: string, settlementClosed = false) => {
        if (slimReply) {
          json(res, status, {
            error, revision: account.revision, patchComplete: false, serverTime: now(),
            ...(settlementClosed ? {
              settlementClosed: true,
              patch: { training: { [playerId]: game.training[playerId] ?? null }, candidates: { [playerId]: game.candidates[playerId] ?? null } },
            } : status === 409 && baseRevision !== account.revision ? { resync: true } : {}),
          })
          return
        }
        return sendJson(status, { error, revision: account.revision, game: publicGame(account), serverTime: now() }, true)
      }
      const ledger = game.completedTrainingRounds
      const recorded = requestId && ledger && Object.hasOwn(ledger, requestId) ? ledger[requestId] : undefined
      if (recorded && submitted && recorded.playerId === playerId &&
          (recorded.seed === undefined ? recorded.clientCardId === clientCardId : recorded.seed === submitted.seed && recorded.startedAt === submitted.startedAt)) {
        if (slimReply) {
          const canApply = recorded.patchComplete === true && account.revision === recorded.revision
          const cardDelete = clientCardId && clientCardId !== recorded.cardId && !currentCard ? [clientCardId] : []
          if (recorded.recycled) cardDelete.push(recorded.cardId)
          json(res, 200, {
            ok: true, idempotent: true, revision: account.revision, patchComplete: canApply, baseRevision: recorded.baseRevision,
            patch: canApply ? {
              trainingDelete: [playerId], candidateDelete: [playerId], cardSeq: game.cardSeq ?? 0,
              players: playerResourcePatch({ roster: [] }, game), chemistry: game.chemistry ?? {},
              trainingAutoByPlayer: { [playerId]: game.trainingAutoByPlayer?.[playerId] ?? null },
              trainingPoints: game.trainingPoints ?? 0, cardDelete,
              ...(!recorded.recycled ? { cards: { [recorded.cardId]: game.cards?.find(item => item.id === recorded.cardId) ?? null } } : {}),
            } : undefined,
            recovery: { cardId: recorded.cardId, recycled: recorded.recycled, points: recorded.points, ca: recorded.ca },
            serverTime: now(),
          })
        } else await sendJson(200, { ok: true, idempotent: true, revision: account.revision, game: publicGame(account), serverTime: now() }, true)
        return
      }
      if (recorded) return fail(409, '该结算请求 ID 已用于其他培养，请重新结算。', true)
      if (!playerId || !requestId || !submitted || !clientCardId || !Number.isSafeInteger(baseRevision)) return fail(400, '培养结算参数无效')
      if (baseRevision > account.revision || baseRevision < (account.lastUserRevision ?? account.revision)) return fail(409, '培养存档已变化，请同步后重试。')
      const live = game.training[playerId]
      if (!live) return fail(409, '服务器已没有这轮培养，请查看库存和培养点数。', true)
      if (live.completed || submitted.playerId !== playerId || live.seed !== submitted.seed || live.startedAt !== submitted.startedAt) {
        return fail(409, '培养会话已变化，请同步后重试。', true)
      }
      const start = game.trainingStarts?.[playerId]
      if (!start || start.seed !== live.seed || start.startedAt !== live.startedAt) {
        return fail(409, '这轮培养缺少服务器开训记录，请在单人培养页处理后再开始批量培养。', true)
      }
      if (submitted.completed !== true || !Number.isSafeInteger(submitted.action) || submitted.action !== trainingActionsTotal(start)) {
        return fail(400, '培养尚未完成，不能结算。')
      }

      // 从服务器开训快照在后台子进程重跑批量培养，不阻塞 HTTP 主事件循环。
      const seqProbe = { cards: game.cards, cardSeq: game.cardSeq, recycledCardIds: game.recycledCardIds }
      repairCardSeq(seqProbe)
      if (!Number.isSafeInteger((seqProbe.cardSeq ?? 0) + 1)) return fail(409, '球员卡编号超出范围，请同步后重试。')
      const at = now()
      const snapshot = buildTrainingGameSnapshot(game, {
        playerId,
        start: structuredClone(start),
        cardSeq: seqProbe.cardSeq,
      })
      const settled = await trainingWorker.settleRound(snapshot, playerId, at)
      if (closed) return json(res, 503, { error: '服务器正在关闭，请稍后重试' })
      if (!settled.ok) return fail(409, settled.error)
      const currentLive = game.training[playerId]
      const currentStart = game.trainingStarts?.[playerId]
      if (!currentLive || currentLive.completed || currentLive.seed !== start.seed || currentLive.startedAt !== start.startedAt ||
          !currentStart || currentStart.seed !== start.seed || currentStart.startedAt !== start.startedAt) {
        return fail(409, '培养会话已变化，请同步后重试。')
      }
      const serverCard = settled.card
      serverCard.createdAt = at
      repairCardSeq(game)
      if (game.cardSeq !== seqProbe.cardSeq) {
        game.cardSeq = (game.cardSeq ?? 0) + 1
        serverCard.id = `card-${game.cardSeq}`
        serverCard.serial = (game.cards ?? []).reduce((max, item) => (item.playerId === playerId ? Math.max(max, item.serial) : max), 0) + 1
      } else {
        game.cardSeq = settled.cardSeq
      }
      const ca = cardDisplayCA(serverCard)
      const recycled = recycleRule ? recycleRule.enabled && ca < recycleRule.maxCa : body.recycle === true
      const points = recycled ? cardRecyclePoints(serverCard) : 0
      if (points === null) return fail(400, '球员卡能力无效，不能自动分解')
      const nextPoints = (game.trainingPoints ?? 0) + points
      if (!Number.isSafeInteger(nextPoints)) return fail(400, '培养点数溢出')
      const patchComplete = trainingPatchCovers(account, baseRevision)

      const chemistryIds = new Set(game.roster.map(item => item.id))
      const chemistryChanged = mergeChemistryTraining(game, settled.chemistry, chemistryIds, at, game.season.gameDayMs, { prune: false })
      if (game.trainingStarts) delete game.trainingStarts[playerId]
      delete game.training[playerId]
      delete game.candidates[playerId]
      const patch: Record<string, unknown> = {
        trainingDelete: [playerId], candidateDelete: [playerId], cardSeq: game.cardSeq,
        players: playerResourcePatch(resourceBaseline, game),
      }
      if (chemistryChanged) patch.chemistry = game.chemistry
      const nextPlayerAuto = settled.trainingAutoByPlayer?.[playerId]
      const prevPlayerAuto = game.trainingAutoByPlayer?.[playerId]
      if (nextPlayerAuto && nextPlayerAuto.autopilot !== prevPlayerAuto?.autopilot) {
        game.trainingAutoByPlayer = { ...game.trainingAutoByPlayer, [playerId]: nextPlayerAuto }
        patch.trainingAutoByPlayer = { [playerId]: nextPlayerAuto }
      }
      const cardDelete = clientCardId !== serverCard.id && !currentCard ? [clientCardId] : []
      if (recycled) {
        game.trainingPoints = nextPoints
        game.recycledCardIds = [...new Set([...(game.recycledCardIds ?? []), serverCard.id])]
        patch.trainingPoints = nextPoints
        cardDelete.push(serverCard.id)
      } else {
        (game.cards ??= []).push(serverCard)
        patch.cards = { [serverCard.id]: serverCard }
      }
      if (cardDelete.length) patch.cardDelete = cardDelete
      account.revision++
      account.lastUserRevision = account.revision
      account.updatedAt = at
      const record: TrainingSettlement = {
        revision: account.revision, baseRevision, playerId, seed: start.seed, startedAt: start.startedAt,
        clientCardId, cardId: serverCard.id, recycled, points, ca, patchComplete,
      }
      game.completedTrainingRounds = { ...ledger, [requestId]: record }
      const ledgerKeys = Object.keys(game.completedTrainingRounds)
      for (const key of ledgerKeys.slice(0, Math.max(0, ledgerKeys.length - 64))) delete game.completedTrainingRounds[key]
      pendingAccountCommits.set(account.id, Symbol('training-settle-commit'))
      persistAccount(account)
      if (!await confirmAccountCommit(account)) return json(res, 503, { error: '服务器保存失败，操作状态未确认，请稍后刷新存档检查' })
      broadcast(account, String(req.headers['x-fm-client'] ?? '').slice(0, 128))
      const recovery = { cardId: serverCard.id, recycled, points, ca, cardSeq: game.cardSeq }
      if (slimReply) json(res, 200, { ok: true, revision: account.revision, baseRevision, patchComplete, patch, recovery, serverTime: now() })
      else await sendJson(200, { ok: true, revision: account.revision, game: publicGame(account), serverTime: now() }, true)
      })
      return
    }

    if (url.pathname === '/api/peak/start' && req.method === 'POST') {
      const body = await readJsonBody(req)
      await loadPveContent()
      advanceAccount(account)
      if (!account.game.activeMatch && liveMatchFor(account)) { await sendJson(400, { error: '联赛直播期间不能开始巅峰挑战', revision: account.revision, game: publicGame(account), serverTime: now() }, true); return }
      const outcome = startPeakChallenge(account.game, Number(body.stage), now())
      if (!outcome.ok) { await sendJson(400, { error: outcome.error, revision: account.revision, game: publicGame(account), serverTime: now() }, true); return }
      account.game.ui = { screen: 'match' }
      account.revision++
      account.lastUserRevision = account.revision
      account.updatedAt = now()
      persistAccount(account)
      broadcast(account, String(req.headers['x-fm-client'] ?? '').slice(0, 128))
      await sendJson(200, { ok: true, revision: account.revision, game: publicGame(account), serverTime: now() }, true)
      return
    }

    if (url.pathname === '/api/peak/claim-reward' && req.method === 'POST') {
      const body = await readJsonBody(req)
      await loadPveContent()
      advanceAccount(account)
      const templateId = typeof body.templateId === 'string' ? body.templateId : ''
      if (!templateId) {
        await sendJson(400, { ok: false, error: '请选择要加入阵容的球员', revision: account.revision, game: publicGame(account), serverTime: now() }, true)
        return
      }
      const outcome = claimPeakReward(account.game, templateId)
      if (!outcome.ok) {
        await sendJson(400, { ok: false, error: outcome.error, revision: account.revision, game: publicGame(account), serverTime: now() }, true)
        return
      }
      publishClub(account)
      account.revision++
      account.lastUserRevision = account.revision
      account.updatedAt = now()
      pendingAccountCommits.set(account.id, Symbol('peak-reward-commit'))
      persistAccount(account)
      if (!await confirmAccountCommit(account)) return json(res, 503, { error: '奖励领取保存尚未确认，请刷新检查' })
      broadcast(account, String(req.headers['x-fm-client'] ?? '').slice(0, 128))
      await sendJson(200, { ok: true, playerName: outcome.player.name, revision: account.revision, game: publicGame(account), serverTime: now() }, true)
      return
    }

    if (url.pathname === '/api/tours' && req.method === 'POST') {
      const action = (await readJsonBody(req)) as TourRequest
      await withAccountSlot(account.id, async () => {
        advanceAccount(account)
        const fail = (error: string) =>
          sendJson(400, { error, revision: account.revision, game: publicGame(account), serverTime: now() }, true)
        if (action?.type === 'play') {
          if (account.game.activeMatch || liveMatchFor(account)) return fail('请先结束当前比赛')
          const current = () =>
            action.season === toursFor(account.game, now()).season &&
            action.revision === (account.game.tours?.revision ?? 0)
          if (!current() || !account.game.tours) return fail('挑战进度已更新，请刷新')
          try {
            const result = await tourWorker.tour(structuredClone(tourSnapshot(account.game)), action, now())
            if (!current()) return fail('赛季或挑战进度已变化，请刷新')
            account.game.tours = result
            syncTourHonours(account.game)
          } catch (error) {
            return fail(error instanceof Error ? error.message : '挑战比赛未完成')
          }
        } else {
          const result = applyTour(account.game, action, now())
          if (!result.ok) return fail(result.error ?? '挑战操作未完成')
        }
        account.revision++
        account.lastUserRevision = account.revision
        account.updatedAt = now()
        persistAccount(account)
        await accountStore.flush(account.id)
        broadcast(account, String(req.headers['x-fm-client'] ?? '').slice(0, 128))
        await sendJson(200, { ok: true, revision: account.revision, game: publicGame(account), serverTime: now() }, true)
      })
      return
    }

    if (url.pathname === '/api/legend/start' && req.method === 'POST') {
      const body = await readJsonBody(req)
      await loadPveContent()
      advanceAccount(account)
      if (!account.game.activeMatch && liveMatchFor(account)) { await sendJson(400, { error: '联赛直播期间不能开始传奇挑战', revision: account.revision, game: publicGame(account), serverTime: now() }, true); return }
      const outcome = startLegendChallenge(account.game, String(body.legendId ?? ''), now())
      if (!outcome.ok) { await sendJson(400, { error: outcome.error, revision: account.revision, game: publicGame(account), serverTime: now() }, true); return }
      account.game.ui = { screen: 'match' }
      account.revision++
      account.lastUserRevision = account.revision
      account.updatedAt = now()
      persistAccount(account)
      broadcast(account, String(req.headers['x-fm-client'] ?? '').slice(0, 128))
      await sendJson(200, { ok: true, revision: account.revision, game: publicGame(account), serverTime: now() }, true)
      return
    }

    if (url.pathname === '/api/match/action' && req.method === 'POST') {
      const body = await readJsonBody(req)
      if (!['start_league', 'set_match_tactics', 'set_match_auto_subs', 'substitute', 'match_shout'].includes(String(body.action))) return json(res, 400, { error: '不支持的比赛操作' })
      if (body.action === 'start_league') return json(res, 400, { error: '联赛由服务器提前排队计算、开球 10 分钟后统一公布，不需要手动开赛' })
      advanceAccount(account)
      if (body.action === 'match_shout' && !account.game.activeMatch && liveMatchFor(account)) {
        const clientId = String(req.headers['x-fm-client'] ?? '').slice(0, 128)
        const outcome = applyLivePreplayedShout(account, body.kind, body.targetPlayerId, body.clientRequestId, clientId)
        await sendJson(outcome.ok ? 200 : 400, { ...outcome, revision: account.revision, game: publicGame(account), serverTime: now() }, true)
        return
      }
      if (body.action !== 'start_league' && !account.game.activeMatch?.context.isLeague && !(body.action === 'match_shout' && account.game.activeMatch)) {
        return json(res, 400, { error: '当前没有进行中的比赛' })
      }
      const outcome = applyAgentAction(account.game, body, now())
      if (outcome.ok) {
        account.revision++
        account.updatedAt = now()
        persistAccount(account)
        broadcast(account, String(req.headers['x-fm-client'] ?? '').slice(0, 128))
      }
      await sendJson(outcome.ok ? 200 : 400, { ...outcome, revision: account.revision, game: publicGame(account), serverTime: now() }, true)
      return
    }

    if (url.pathname === '/api/game' && req.method === 'PUT') {
      const body = await readJsonBody(req)
      await withAccountSlot(account.id, async () => {
      if (pendingAccountCommits.has(account.id) && !await confirmAccountCommit(account)) return json(res, 503, { error: '服务器存档尚未确认，请稍后重试' })
      const slimPut = req.headers['x-fm-slim'] === '1'
      advanceAccount(account)
      // 还没刷新的旧页面可能交上来 7 人制的存档：按同样的规则迁移（补出来的人和服务器上的一模一样）。
      if (body.game && typeof body.game === 'object') upgradeElevenASide(body.game as GameState)
      // 开赛前 30 分钟锁阵容：只拦阵容 / 自动换人，训练、转会、经济等其它改动照常保存。
      if (officialLineupLocked(account, now())) {
        const incoming = body.game as GameState | undefined
        const compareLineup = incoming?.lineup && incoming.lineup.setPieceRoutines === undefined && account.game.lineup.setPieceRoutines
          ? { ...incoming.lineup, setPieceRoutines: account.game.lineup.setPieceRoutines }
          : (incoming?.lineup ?? null)
        const lineupChanged = !deepEqual(compareLineup, account.game.lineup)
        const subsChanged = !deepEqual(incoming?.autoSubs ?? null, account.game.autoSubs ?? null)
        if (lineupChanged || subsChanged) {
          return json(res, 409, { error: '阵容已锁定：开赛前 30 分钟内不能修改，比赛由服务器自动结算' })
        }
      }
      const baseRevision = Number(body.baseRevision)
      const patchComplete = resourcePatchCovers(account, baseRevision)
      // 客户端基于“最后一次玩家保存”之后的版本都算安全：中间的 revision 增长来自服务器
      // （AI 训练、共享赛程、自动结算、直播喊话），保存后服务端会通知客户端补拉最新权威状态。
      const serverAdvanced = baseRevision >= (account.lastUserRevision ?? account.revision)
      const onlyLeagueProgress = account.game.activeMatch?.context.isLeague && serverAdvanced && baseRevision < account.revision
      if (!Number.isInteger(baseRevision) || baseRevision > account.revision || (baseRevision !== account.revision && !serverAdvanced && !onlyLeagueProgress)) {
        await sendJson(409, { error: '存档已在另一设备更新', revision: account.revision, game: publicGame(account) }, true)
        return
      }
      if (!isGameState(body.game)) return json(res, 400, { error: '无效的游戏存档' })
      const resourceSnapshot = slimPut ? { roster: body.game.roster.map(player => ({ ...player })) } : null
      if (!body.game.training || typeof body.game.training !== 'object' || Array.isArray(body.game.training) || Object.values(body.game.training).some(session => session != null && (typeof session !== 'object' || Array.isArray(session)))) return json(res, 400, { error: '无效的培养状态' })
      const discardedSettledReleases = discardSettledYouthReleases(account, body.game)
      preserveTalents(account.game, body.game)
      preservePositionProfiles(account.game, body.game)
      const youthError = preserveYouthState(account.game, body.game, now())
      if (youthError) { await sendJson(400, { error: youthError, revision: account.revision, game: publicGame(account) }, true); return }
      const imprintsRestored = preserveStyleImprints(account.game, body.game, market.pool)
      const hallOfFameRestored = preserveHallOfFame(account.game, body.game)
      const shirtNumbersRestored = preserveShirtNumbers(account.game.roster, body.game.roster, retiredNumberSet(account.game))
      body.game.chemistryLocks = sanitizeChemistryLocks(body.game.chemistryLocks, new Set(body.game.roster.map(p => p.id)))
      if (account.game.shared) {
        body.game.reserveStars = account.game.reserveStars
        body.game.aiTeams = account.game.aiTeams
      }
      // The private ledger lives in game_json so it is committed atomically with the
      // balance. Never trust a ledger supplied by the client.
      const previousPrivate = account.game as AccountTrainingGame
      const incomingPrivate = body.game as AccountTrainingGame
      const recycled = previousPrivate.recycledCardIds ?? []
      const recycledIds = new Set(recycled)
      if ((body.game.cards ?? []).some(card => recycledIds.has(card.id))) { await sendJson(409, { error: '存档包含已回收的球员卡，请重新加载', revision: account.revision, game: publicGame(account) }, true); return }
      incomingPrivate.recycledCardIds = [...recycled]
      incomingPrivate.completedTrainingRounds = previousPrivate.completedTrainingRounds
      incomingPrivate.trainingStarts = Object.fromEntries(Object.entries(previousPrivate.trainingStarts ?? {}).filter(([id, initial]) => {
        const saved = incomingPrivate.training[id]
        return saved && saved.seed === initial.seed && saved.startedAt === initial.startedAt
      }))
      body.game.scoutReports = structuredClone(account.game.scoutReports)
      ;(body.game as GameState & { scoutReportSeq?: number }).scoutReportSeq = (account.game as GameState & { scoutReportSeq?: number }).scoutReportSeq
      body.game.scoutExpeditions = structuredClone(account.game.scoutExpeditions)
      body.game.scoutExpeditionDaily = structuredClone(account.game.scoutExpeditionDaily)
      ;(body.game as GameState & { scoutExpeditionSeq?: number }).scoutExpeditionSeq = (account.game as GameState & { scoutExpeditionSeq?: number }).scoutExpeditionSeq
      body.game.trainingPoints = account.game.trainingPoints
      body.game.achievements = structuredClone(account.game.achievements)
      body.game.board = structuredClone(account.game.board)
      delete body.game.classicCup
      delete body.game.classicCupReplays
      const classicFinishesError = classicFinishesSaveError(account.game.classicCupFinishes, body.game.classicCupFinishes)
      if (classicFinishesError) { await sendJson(400, { error: classicFinishesError, revision: account.revision, game: publicGame(account) }, true); return }
      body.game.classicCupFinishes = structuredClone(account.game.classicCupFinishes)
      body.game.coachBond = structuredClone(account.game.coachBond)
      // Preserve authoritative seasonEvents, while allowing a server-started live 2D draft match to settle its fixture score
      const finishingBrawlLive =
        account.game.activeMatch?.context.cupId === BRAWL_LIVE_CUP_ID &&
        !body.game.activeMatch &&
        account.game.seasonEvents?.mutationBrawl?.activePeriod?.phase === 'live'
      if (
        account.game.activeMatch?.context.cupId === 'season-event-draft' &&
        !body.game.activeMatch &&
        account.game.seasonEvents?.draft &&
        body.game.seasonEvents?.draft
      ) {
        const prevSeasonEvents = structuredClone(account.game.seasonEvents)
        prevSeasonEvents.draft = body.game.seasonEvents.draft
        prevSeasonEvents.draft.rewardClaimed = account.game.seasonEvents.draft.rewardClaimed
        body.game.seasonEvents = prevSeasonEvents
      } else {
        body.game.seasonEvents = structuredClone(account.game.seasonEvents)
      }
      body.game.predictions = structuredClone(account.game.predictions)
      body.game.sponsorBounty = structuredClone(account.game.sponsorBounty)
      body.game.rivalries = structuredClone(account.game.rivalries)
      body.game.rivalryLedger = structuredClone(account.game.rivalryLedger)
      body.game.staff = structuredClone(account.game.staff)
      const serverEco = account.game.economy
      const incomingEco = body.game.economy
      if (incomingEco && serverEco) {
        // 拦截旧标签页（如过期 stageVersion）或异常降级覆盖服务端建筑等级。
        const staleStageVersion = (incomingEco.stageVersion ?? 1) < (serverEco.stageVersion ?? FACILITY_STAGE_VERSION)
        const facilityDropped = (Object.keys(FACILITIES) as FacilityId[]).some((id) => (incomingEco[id] ?? 1) < (serverEco[id] ?? 1))
        if (staleStageVersion || facilityDropped) {
          await sendJson(409, { error: '设施数据或页面版本已过期，请刷新页面后重试', revision: account.revision, game: publicGame(account) }, true)
          return
        }
      } else if (!incomingEco && serverEco) {
        body.game.economy = structuredClone(serverEco)
      }
      if (isBoardBudgetActive(account.game)) {
        if (incomingEco && serverEco) {
          const facilityBumped = (Object.keys(FACILITIES) as FacilityId[]).some((id) => (incomingEco[id] ?? 1) > (serverEco[id] ?? 1))
          if (facilityBumped) {
            await sendJson(409, { error: '设施升级须通过官方升级接口提交以同步扣减设施预算与余额，请刷新页面后重试', revision: account.revision, game: publicGame(account) }, true)
            return
          }
        }
        const effectiveCap = boardEffectiveWageCap(account.game)
        if (effectiveCap !== null && body.game.roster.length >= MIN_SQUAD) {
          const prevBill = worldWageBill(account.game)
          const nextBill = worldWageBill(body.game)
          // 兼容尚未刷新的旧端通过普通存档提交第 50 关全明星奖励：奖励入队工资不计入工资帽超限校验。
          let rewardWageAllowance = 0
          const prevPeak = account.game.pve?.peak
          const nextReward = body.game.pve?.peak?.reward50
          if (prevPeak && prevPeak.cleared >= PEAK_REWARD_STAGE && !prevPeak.reward50 && nextReward?.playerId) {
            const existingIds = new Set(account.game.roster.map((player) => player.id))
            const rewardPlayer = body.game.roster.find((player) => player.id === nextReward.playerId && !existingIds.has(player.id))
            if (rewardPlayer) {
              rewardWageAllowance = Math.min(WAGE_CAP, Math.max(0, rewardPlayer.contract?.wage ?? 0))
            }
          }
          if (nextBill - rewardWageAllowance > prevBill && nextBill - rewardWageAllowance > effectiveCap) {
            await sendJson(409, { error: `工资变更超出董事会有效工资帽（${effectiveCap.toLocaleString()}/轮），请先在董事会调整预算滑块`, revision: account.revision, game: publicGame(account) }, true)
            return
          }
        }
      }
      if (body.game.economy) {
        for (const id of ['analytics', 'weather'] as const) {
          if (!isFacilityAvailable(id, serverSeason())) {
            body.game.economy[id] = account.game.economy?.[id] ?? STARTING_FACILITY_STAGE
          }
        }
      }
      body.game.cardSeq = Math.max(body.game.cardSeq ?? 0, account.game.cardSeq ?? 0)
      const oldCards = new Map((account.game.cards ?? []).map(card => [card.id, card]))
      for (const [id, session] of Object.entries(body.game.training)) {
        if (!session) continue
        const previous = account.game.training[id]
        const same = previous && session.playerId === previous.playerId && session.seed === previous.seed && session.startedAt === previous.startedAt
        session.qualityBonusPoints = same && [0, 10, 20, 30].includes(previous.qualityBonusPoints ?? 0) ? previous.qualityBonusPoints : 0
        // 开训时的隐藏属性规则由服务器固定；普通存档不能擅自更改旧课程或新课程的上限版本。
        if (same && (previous.hiddenCeilingVersion === 1 || previous.hiddenCeilingVersion === 2)) {
          session.hiddenCeilingVersion = previous.hiddenCeilingVersion
        } else {
          delete session.hiddenCeilingVersion
        }
        if (same && previous.legendCoachClubId) session.legendCoachClubId = previous.legendCoachClubId
        else delete session.legendCoachClubId
      }
      if (body.game.activeMatch?.context.cupId === CLASSIC_CUP_ID || (body.game.activeMatch?.preplayed && !account.game.activeMatch)) delete body.game.activeMatch
      const submittedPeakStage = body.game.pve?.peak?.challenged
      const peakError = validatePeakSave(account.game, body.game)
      if (peakError) { await sendJson(409, { error: peakError, revision: account.revision, game: publicGame(account) }, true); return }
      const peakProgressCorrected = submittedPeakStage !== body.game.pve?.peak?.challenged
      const legendError = validateLegendSave(account.game, body.game)
      if (legendError) { await sendJson(409, { error: legendError, revision: account.revision, game: publicGame(account) }, true); return }
      const legacyCupError = sharedWorld.world.seasonCupMode ? validateLegacyCupSave(account.game, body.game) : undefined
      if (legacyCupError) { await sendJson(409, { error: legacyCupError, revision: account.revision, game: publicGame(account) }, true); return }
      // 比赛公布会改变收入、球迷、市场等：不能把公布前的整份旧经济覆盖回去。
      // 这种少见的并发保存需要客户端重新加载权威存档，而不是静默丢失服务器结算。
      if (body.game.economy && account.game.economy && body.game.economy.lastIncomeRound < account.game.economy.lastIncomeRound) {
        await sendJson(409, { error: '存档已在另一设备更新：比赛已结算，请重新加载', revision: account.revision, game: publicGame(account) }, true)
        return
      }
      // 旧页面再次保存时也不能把已取消的新账号准备期带回来。
      if (body.game.settings) delete (body.game.settings as { autoSettle?: unknown }).autoSettle
      const assignedId = ownedClubId(account)
      if ((assignedId && body.game.world?.clubs.find((club) => club.id === 'player')?.squadKey !== assignedId) || (body.game.world && (body.game.seed !== account.game.seed || body.game.world.seasonIndex !== sharedWorld.world.seasonIndex || body.game.season.index !== sharedWorld.world.seasonIndex))) {
        return json(res, 400, { error: '联机账号不能替换共享世界或接管其他球队' })
      }
      if (body.game.injuries !== undefined && (!body.game.injuries || typeof body.game.injuries !== 'object' || Array.isArray(body.game.injuries) || Object.values(body.game.injuries).some((time) => typeof time !== 'number' || !Number.isFinite(time) || time < 0))) return json(res, 400, { error: '无效的伤病状态' })
      if (body.game.autoSubs !== undefined) {
        const errors = validateAutoSubPlan(body.game.roster, body.game.lineup, body.game.autoSubs)
        if (errors.length) return json(res, 400, { error: `自动换人规则无效：${errors.join('；')}` })
      }
      if (body.game.lineup.tacticalStyle !== undefined && !isStyleId(body.game.lineup.tacticalStyle)) {
        return json(res, 400, { error: `未知战术风格：${String(body.game.lineup.tacticalStyle)}` })
      }
      if (body.game.lineup.tacticalInstructions !== undefined) {
        const check = tryValidateInstructions(body.game.lineup.tacticalInstructions)
        if (!check.ok) return json(res, 400, { error: `战术指令无效：${check.error}` })
      }
      if (body.game.lineup.matchPlan !== undefined && !isMatchPlanId(body.game.lineup.matchPlan)) {
        return json(res, 400, { error: `未知比赛计划：${String(body.game.lineup.matchPlan)}` })
      }
      if (body.game.lineup.backupTactics !== undefined) {
        const errors = validateBackupTactics(body.game.lineup.backupTactics)
        if (errors.length) return json(res, 400, { error: `备选战术槽无效：${errors.join('；')}` })
      }
      if (body.game.lineup.matchPlanRules !== undefined) {
        const errors = validateMatchPlanRules(body.game.lineup.matchPlanRules, body.game.lineup.backupTactics)
        if (errors.length) return json(res, 400, { error: `自定义比赛计划无效：${errors.join('；')}` })
      }
      const lineupRosterIds = new Set(body.game.roster.map((player) => player.id))
      if (body.game.lineup.setPiecePlan !== undefined) {
        const plan = sanitizeSetPiecePlan(body.game.lineup.setPiecePlan, lineupRosterIds)
        if (plan) body.game.lineup.setPiecePlan = plan
        else delete body.game.lineup.setPiecePlan
      }
      if (body.game.lineup.setPieceRoutines !== undefined) {
        const check = validateSetPieceRoutinesStrict(body.game.lineup.setPieceRoutines, lineupRosterIds)
        if (!check.ok) return json(res, 400, { error: check.error })
        body.game.lineup.setPieceRoutines = check.value
      } else if (
        account.game.lineup.setPieceRoutines?.version === SET_PIECE_ROUTINES_VERSION
        && deepEqual(account.game.lineup.setPiecePlan ?? null, body.game.lineup.setPiecePlan ?? null)
      ) {
        body.game.lineup.setPieceRoutines = structuredClone(account.game.lineup.setPieceRoutines)
      } else {
        ensureSetPieceRoutines(body.game.lineup)
      }
      for (const preset of body.game.lineup.presets ?? []) {
        if (preset?.lineup?.tacticalStyle !== undefined && !isStyleId(preset.lineup.tacticalStyle)) {
          return json(res, 400, { error: `预设“${preset.name}”战术风格无效` })
        }
        if (preset?.lineup?.tacticalInstructions !== undefined) {
          const check = tryValidateInstructions(preset.lineup.tacticalInstructions)
          if (!check.ok) return json(res, 400, { error: `预设“${preset.name}”战术指令无效：${check.error}` })
        }
        if (preset?.lineup?.matchPlan !== undefined && !isMatchPlanId(preset.lineup.matchPlan)) {
          return json(res, 400, { error: `预设“${preset.name}”比赛计划无效` })
        }
        if (preset?.lineup?.backupTactics !== undefined) {
          const errors = validateBackupTactics(preset.lineup.backupTactics)
          if (errors.length) return json(res, 400, { error: `预设“${preset.name}”备选战术槽无效：${errors.join('；')}` })
        }
        if (preset?.lineup?.matchPlanRules !== undefined) {
          const errors = validateMatchPlanRules(preset.lineup.matchPlanRules, preset.lineup.backupTactics)
          if (errors.length) return json(res, 400, { error: `预设“${preset.name}”自定义比赛计划无效：${errors.join('；')}` })
        }
        if (preset?.lineup?.setPiecePlan !== undefined) {
          const plan = sanitizeSetPiecePlan(preset.lineup.setPiecePlan, lineupRosterIds)
          if (plan) preset.lineup.setPiecePlan = plan
          else delete preset.lineup.setPiecePlan
        }
        if (preset?.lineup?.setPieceRoutines !== undefined) {
          const check = validateSetPieceRoutinesStrict(preset.lineup.setPieceRoutines, lineupRosterIds)
          if (!check.ok) return json(res, 400, { error: `预设“${preset.name}”${check.error}` })
          preset.lineup.setPieceRoutines = check.value
        } else ensureSetPieceRoutines(preset.lineup)
      }
      if (account.game.activeMatch?.context.isLeague) {
        body.game.activeMatch = account.game.activeMatch
      } else if (body.game.activeMatch?.context.isLeague) {
        // 直播回放是服务器下发的副本，旧页面原样存回来时直接丢掉；其他联赛进度一律拒绝。
        if (!body.game.activeMatch.preplayed) return json(res, 400, { error: '联赛必须由服务器开始' })
        delete body.game.activeMatch
      }
      // 联赛赛程、比分、战报与历年赛区归档只由服务器产生；旧页面保存不能回滚已赛结果、伪造未来比分或重踢。
      body.game.season = account.game.season
      body.game.matchHistory = account.game.matchHistory
      if (account.game.shared && account.game.seasonHistory) body.game.seasonHistory = account.game.seasonHistory
      // 正式杯赛战报与荣誉由服务器发布；旧客户端不能伪造或覆盖。精简模式上传的延迟摘要恢复服务器完整战报，并按 id 去重。
      const isOfficialCup = (item: MatchRecord): boolean =>
        item.mode === 'cup' && Boolean(item.cupId?.startsWith('season-'))
      const pickBetterRecord = (a: MatchRecord, b: MatchRecord): MatchRecord => {
        const diff = (b.createdAt ?? 0) - (a.createdAt ?? 0)
        if (diff !== 0) return diff > 0 ? b : a
        if (Boolean(a.detailDeferred) !== Boolean(b.detailDeferred)) return a.detailDeferred ? b : a
        return a
      }
      const previousChallengesById = new Map<string, MatchRecord>()
      const officialById = new Map<string, MatchRecord>()
      for (const item of account.game.challengeHistory) {
        if (!item?.id) continue
        const prev = previousChallengesById.get(item.id)
        previousChallengesById.set(item.id, prev ? pickBetterRecord(prev, item) : item)
        if (isOfficialCup(item)) {
          const prevOfficial = officialById.get(item.id)
          officialById.set(item.id, prevOfficial ? pickBetterRecord(prevOfficial, item) : item)
        }
      }
      const restoredById = new Map<string, MatchRecord>()
      for (const item of body.game.challengeHistory ?? []) {
        if (!item?.id || isOfficialCup(item) || officialById.has(item.id)) continue
        const resolved = item.detailDeferred ? previousChallengesById.get(item.id) : item
        // 服务端已裁减的旧延迟摘要不再被旧标签页复活。
        if (!resolved) continue
        const prev = restoredById.get(resolved.id)
        restoredById.set(resolved.id, prev ? pickBetterRecord(prev, resolved) : resolved)
      }
      body.game.challengeHistory = [...restoredById.values(), ...officialById.values()].sort(
        (a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0),
      )
      if (body.game.world && account.game.world) body.game.world = account.game.world
      // 联机改名只能走 /api/club/rename（要查重名和字数），普通保存不能顺手改掉。
      if (body.game.world) body.game.clubName = account.game.clubName
      // 伤病是服务器记录的：旧客户端根本不知道这个字段，保存时清空也不能把已知伤病抹掉。
      preserveRewardAuthority(account.game, body.game, now(), sharedWorld.matchBook!.healedInjuries)
      if (finishingBrawlLive) {
        const prevActive = account.game.activeMatch!
        const livePeriod = body.game.seasonEvents?.mutationBrawl?.activePeriod
        const matchedRecord = (body.game.challengeHistory ?? []).find(
          (item) =>
            item.cupId === BRAWL_LIVE_CUP_ID &&
            item.round === livePeriod?.round &&
            item.seed === prevActive.context.seed &&
            !previousChallengesById.has(item.id),
        )
        if (matchedRecord && livePeriod?.phase === 'live') {
          economyOf(body.game).balance = economyOf(account.game).balance
          const settledRecord = structuredClone(matchedRecord)
          if (settleCompletedBrawlLiveMatch(body.game, settledRecord, now())) {
            matchedRecord.score = { ...settledRecord.score }
            if (settledRecord.brawlMeta) matchedRecord.brawlMeta = structuredClone(settledRecord.brawlMeta)
          } else {
            livePeriod.phase = 'prep'
          }
        } else if (livePeriod?.phase === 'live') {
          livePeriod.phase = 'prep'
        }
      }
      const peakKitUnlocked = syncPeakKitRewards(body.game)
      const legendProgressCorrected = preserveLegendProgress(account.game, body.game)
      const legendMasteryUnlocked = syncLegendMasteryRewards(body.game)
      upgradeLegacySignatures(body.game)
      ensureCards(body.game)
      // The frozen pool belongs to this account/season, not to a client upload or the live world.
      if (account.game.pve?.cupSeason && (sharedWorld.world.seasonCupMode !== 1 || hasActiveLegacyCup(body.game))) {
        body.game.pve = { ...(body.game.pve ?? account.game.pve), cupSeason: account.game.pve.cupSeason }
      } else if (body.game.pve && sharedWorld.world.seasonCupMode === 1 && !hasActiveLegacyCup(body.game)) {
        delete body.game.pve.cupSeason
      }
      if (body.game.pve) delete body.game.pve.cupSeasonDeferred
      ensurePve(body.game, cupOpeningTeams())
      if (body.game.pve && account.game.pve) {
        const officialTrophies = account.game.pve.trophies.filter(item => item.cupId.startsWith('season-'))
        body.game.pve.trophies = [...(body.game.pve.trophies ?? []).filter(item => !item.cupId.startsWith('season-')), ...officialTrophies]
        body.game.pve.seasonCupGoldClaims = { ...(account.game.pve.seasonCupGoldClaims ?? {}) }
        body.game.pve.seasonCupGoldVersion = account.game.pve.seasonCupGoldVersion
        const owned = account.game.pve.cupCeilingClaims ?? {}
        body.game.pve.cupCeilingClaims = { ...(body.game.pve.cupCeilingClaims ?? {}), ...owned }
        if (!owned.cross) delete body.game.pve.cupCeilingClaims.cross
        if (!owned.legend) delete body.game.pve.cupCeilingClaims.legend
        ensureCupCeilingClaims(body.game)
      }
      preservePeakAttempts(account.game, body.game)
      preserveLegendAttempts(account.game, body.game)
      if (body.game.namesVersion !== NAMES_VERSION || body.game.traitsVersion !== TRAITS_VERSION || body.game.attrsVersion !== ATTRS_VERSION) {
        if (body.game.reserveStars && Object.isFrozen(body.game.reserveStars)) {
          body.game.reserveStars = structuredClone(body.game.reserveStars)
        }
      }
      upgradeNames(body.game)
      upgradeStarTraits(body.game)
      upgradeBurstAttr(body.game)
      if (account.game.shared) body.game.reserveStars = frozenSharedReserveStars()
      // 成品卡属性、技能和锁定状态以服务器为准；普通存档只能改卡名。
      // 放在旧档升级之后，避免把服务器已经升级的属性再升级一次。
      // 新培养卡仍来自现有客户端培养流程，完整培养模拟尚不是服务器权威。
      if (body.game.cards) body.game.cards = body.game.cards.map((card) => {
        const old = oldCards.get(card.id)
        if (!old) return card
        const preserved = { ...old, customName: card.customName }
        if (card.customName === undefined) delete preserved.customName
        return preserved
      })
      // Cards are authoritative for existing builds; migrate after restoring them so
      // missing equipped copies are recovered from the canonical card.
      migratePositionProfiles(body.game, false)
      const peakRewardClamped = repairPeakRewardBaseAttrs(body.game.roster, body.game)
      const ceilingBreakClamped = reconcileCeilingBreakCards(body.game)
      economyOf(body.game)
      // 其他教练的球员不能从 AI 购买入口直接转走。
      const incomingGame: GameState = body.game
      const previousRoster = new Set(account.game.roster.map((player) => player.id))
      if (signsFromOtherCoach(account, previousRoster, incomingGame)) {
        return json(res, 400, { error: '不能从其他玩家执教的球队直接买人' })
      }
      // 从 AI 球队买人必须走 /api/transfer/ai-buy（要过俱乐部的放人规则），普通保存不能直接把人加进来。
      const canonicalAI = new Set(Object.values(sharedWorld.teams ?? {}).flatMap((team) => team.players.map((player) => player.id)))
      if (incomingGame.roster.some((player) => canonicalAI.has(player.id) && !previousRoster.has(player.id))) {
        return json(res, 400, { error: '从 AI 球队买人请通过转会谈判（页面可能需要刷新）', revision: account.revision, game: publicGame(account) })
      }
      const seasonNow = serverSeason()
      if (incomingGame.market?.listings?.some((listing) => isTsubasaPlayer(listing.player))) {
        return json(res, 400, { error: '足球小将联动球员不允许出售', revision: account.revision, game: publicGame(account) })
      }
      if (incomingGame.market?.listings?.some((listing) => isRetiringThisSeason(seasonNow, listing.player) || isRetiringThisSeason(seasonNow, account.game.roster.find((p) => p.id === listing.player.id)))) {
        return json(res, 400, { error: '已宣布本赛季末退役的球员不可挂牌或出售', revision: account.revision, game: publicGame(account) })
      }
      const nextRosterIds = new Set(incomingGame.roster.map((player) => player.id))
      if (account.game.roster.some((player) => isRetiringThisSeason(seasonNow, player) && !nextRosterIds.has(player.id))) {
        return json(res, 400, { error: '已宣布本赛季末退役的球员本赛季内不可解约、出售或离队', revision: account.revision, game: publicGame(account) })
      }
      // 报价、报价冷却、非卖品标记、出场记录、球员的不满、FFP 及转会账本都以服务器为准。
      incomingGame.transferOffers = account.game.transferOffers
      incomingGame.offerCooldowns = account.game.offerCooldowns
      incomingGame.notForSalePlayerIds = account.game.notForSalePlayerIds
      incomingGame.ffp = account.game.ffp
      incomingGame.boardExtraBudgetSeason = account.game.boardExtraBudgetSeason
      incomingGame.ffpTrustPenaltyAppliedSeason = account.game.ffpTrustPenaltyAppliedSeason
      incomingGame.transferLedger = account.game.transferLedger
      incomingGame.negotiationSessions = account.game.negotiationSessions
      incomingGame.offerOfficeDialog = account.game.offerOfficeDialog
      // 满意度关系、效力期编号和沟通状态只能由服务器事件推进。
      incomingGame.satisfaction = account.game.satisfaction
      incomingGame.satisfactionSeq = account.game.satisfactionSeq
      if (account.game.economy) {
        const incomingEcon = economyOf(incomingGame)
        if (account.game.economy.ffpTaxArrears !== undefined) incomingEcon.ffpTaxArrears = account.game.economy.ffpTaxArrears
        else delete incomingEcon.ffpTaxArrears
        if (account.game.economy.lastFfpTax !== undefined) incomingEcon.lastFfpTax = account.game.economy.lastFfpTax
        if (account.game.economy.lastFfpRevenueWithheld !== undefined) incomingEcon.lastFfpRevenueWithheld = account.game.economy.lastFfpRevenueWithheld
        if (account.game.economy.transferDebtArrears !== undefined) incomingEcon.transferDebtArrears = account.game.economy.transferDebtArrears
        else delete incomingEcon.transferDebtArrears
      }
      // 私有显示位置走独立校验接口；普通保存不能覆盖或伪造，并清理已离队球员的选项。
      if (account.game.playerDisplayPositions) {
        const ownIds = new Set(incomingGame.roster.map(player => player.id))
        incomingGame.playerDisplayPositions = Object.fromEntries(Object.entries(account.game.playerDisplayPositions).filter(([id]) => ownIds.has(id)))
      } else delete incomingGame.playerDisplayPositions
      incomingGame.appearances = account.game.appearances
      incomingGame.suspensions = account.game.suspensions
      incomingGame.yellowCounts = account.game.yellowCounts
      // 技能书永不消耗：服务器联赛掉落的书不能被尚未刷新的旧页面保存覆盖掉；赛事冠军唯一彩书（如《传奇之星》《同袍之志》）只能由服务器权威发放，防客户端伪造。
      const ownedUniqueBooks = new Set((account.game.legendBooks ?? []).filter((book) => isUniqueCupBook(book.id)).map((book) => book.id))
      const hadLegendStar = (account.game.legendBooks ?? []).some((book) => book.id === LEGEND_STAR_BOOK_ID)
      if (incomingGame.legendBooks?.length) {
        // 减益书、S5+ 伤病防护书与赛事唯一彩书只接受服务器记录，不能从普通保存领取或升档。
        incomingGame.legendBooks = incomingGame.legendBooks.filter(book => !isShopDebuffSkill(book.id)
          && !isShopInjuryAuxSkill(book.id)
          && (!isUniqueCupBook(book.id) || ownedUniqueBooks.has(book.id))
          && (hadLegendStar || book.id !== LEGEND_STAR_BOOK_ID)
          && !(book.tier === 'rainbow' && ACHIEVEMENT_RAINBOW_BOOK_IDS.has(book.id)))
      }
      // 同技能只保留最高稀有度；旧页面也不能让书降档。
      incomingGame.legendBooks = [...(incomingGame.legendBooks ?? []), ...(account.game.legendBooks ?? [])]
      ensureLegendBooks(incomingGame)
      // 旧版客户端未提交该字段时，保留账户已有的方案；显式空数组表示清空。
      if (Array.isArray(incomingGame.trainingBookPresets)) {
        incomingGame.trainingBookPresets = normalizeTrainingBookPresets(incomingGame.trainingBookPresets)
      } else {
        incomingGame.trainingBookPresets = account.game.trainingBookPresets
      }
      const knownClubPlayers = new Map<string, Player>([
        ...account.game.roster.map((item) => [item.id, item] as const),
        ...(account.game.market?.listings ?? []).map((item) => [item.player.id, item.player] as const),
      ])
      const syncValuationSince = (player: Player) => {
        const knownClubPlayer = knownClubPlayers.get(player.id)
        if (!knownClubPlayer) {
          stampValuationSince(incomingGame, player)
          return
        }
        if (knownClubPlayer.valuationSince !== undefined) player.valuationSince = knownClubPlayer.valuationSince
        else delete player.valuationSince
      }
      let satisfactionRenewed = false
      let contractRenewalCorrected = false
      for (const player of incomingGame.roster) {
        const known = account.game.roster.find((item) => item.id === player.id)
        // 联机比赛体能由已发布的服务器结果决定；旧页面不能把赛后体能恢复成赛前值。
        if (known && sharedWorld.matchBook!.conditionAt[player.id] !== undefined) player.condition = known.condition
        // 体能与精力恢复由服务器权威结算，旧页面保存不能倒扣或改写结算时间。
        if (known) {
          player.seedId = known.seedId
          player.recoveryAt = known.recoveryAt
          player.energy = known.energy
          player.energyAt = known.energyAt
          if (known.acquiredMeta) player.acquiredMeta = known.acquiredMeta
          else delete player.acquiredMeta
          if (known.loan) player.loan = known.loan
          else delete player.loan
          if (known.retiringSeason !== undefined) player.retiringSeason = known.retiringSeason
          else delete player.retiringSeason
          if (known.youthOrigin) {
            player.youthOrigin = {
              ...(player.youthOrigin ?? known.youthOrigin),
              originClubId: known.youthOrigin.originClubId,
              originAccountId: known.youthOrigin.originAccountId,
              continuousClubLoyalty: known.youthOrigin.continuousClubLoyalty,
              ...(known.youthOrigin.development ? { development: structuredClone(known.youthOrigin.development) } : {}),
            }
          }
          if (known.contract && !player.contract) {
            player.contract = structuredClone(known.contract)
          }
          if (known.contract && player.contract) {
            if (isRetiringThisSeason(seasonNow, known)) {
              player.contract = structuredClone(known.contract)
              contractRenewalCorrected = true
            } else {
              const renewed = (player.contract.renewals ?? 0) > (known.contract.renewals ?? 0)
              player.contract.releaseClause = known.contract.releaseClause
              player.contract.relegationReleaseClause = known.contract.relegationReleaseClause
              player.contract.promise = known.contract.promise
              player.contract.autoRenew = known.contract.autoRenew
              if (renewed) {
                const requestedYears = Number.isSafeInteger(player.contract.expiresSeason)
                  ? player.contract.expiresSeason - serverSeason()
                  : undefined
                const preview = previewContractRenewal(account.game, known, requestedYears)
                const wageCheck = preview.canRenew && preview.validYears
                  ? checkWageCapForRenewal(account.game, known.id, preview.demandedWage)
                  : { ok: false }
                if (!preview.canRenew || !preview.validYears || !wageCheck.ok) {
                  player.contract = structuredClone(known.contract)
                  contractRenewalCorrected = true
                } else {
                  if (player.contract.wage !== preview.demandedWage || player.contract.expiresSeason !== preview.nextExpiresSeason) {
                    contractRenewalCorrected = true
                  }
                  player.contract.wage = preview.demandedWage
                  player.contract.expiresSeason = preview.nextExpiresSeason
                  player.contract.renewals = (known.contract.renewals ?? 0) + 1
                  player.contract.lastRenewedSeason = serverSeason()
                  player.contract.lastRenewedRound = worldRound()
                  if (applySatisfactionRenewal(incomingGame, player, `renew:${serverSeason()}:${worldRound()}:${player.id}:${player.contract.renewals}`)) {
                    satisfactionRenewed = true
                  }
                }
              } else {
                player.contract.lastRenewedSeason = known.contract.lastRenewedSeason
                player.contract.lastRenewedRound = known.contract.lastRenewedRound
              }
            }
          }
          const cardLock = account.game.ffp?.cardCapLocks?.[player.id]
          if (cardLock && isFfpActive(serverSeason(), account.game.season.tier) && cardLock.untilRound > ffpPlanningRound(account.game)) {
            const gk = player.positions.GK > 0
            if (caOf(player.attrs, gk) > cardLock.maxCa + 0.5) {
              player.attrs = known.attrs
              player.skills = known.skills
              player.skillTiers = known.skillTiers
              player.version = known.version
              player.equippedCardId = known.equippedCardId
            }
          }
        } else {
          delete player.recoveryAt
          player.energyAt ??= now()
        }
        if (known?.unhappy) player.unhappy = known.unhappy
        else delete player.unhappy
        syncValuationSince(player)
      }
      for (const listing of incomingGame.market?.listings ?? []) {
        syncValuationSince(listing.player)
      }
      const incomingRosterIds = new Set(incomingGame.roster.map((player) => player.id))
      const incomingListedIds = new Set((incomingGame.market?.listings ?? []).map((listing) => listing.player.id))
      const incomingLoanedOutIds = new Set((incomingGame.transferLedger?.activeLoans ?? []).filter((loan) => loan.fromClubId === 'player').map((loan) => loan.playerId))
      for (const knownPlayer of account.game.roster) {
        if (!incomingRosterIds.has(knownPlayer.id) && !incomingListedIds.has(knownPlayer.id) && !incomingLoanedOutIds.has(knownPlayer.id)) {
          archiveDepartingLegend(incomingGame, knownPlayer, 'departed', now())
          endSatisfactionMembership(incomingGame, knownPlayer.id)
        }
      }
      // Only the authoritative tour action route may advance or replace these runs.
      body.game.tours = account.game.tours
      preserveTourUnlocks(account.game, body.game)
      account.game = body.game
      accountSync.delete(account)
      observeYouthFacility(account.game, now())
      pullSharedTeams(account)
      publishClub(account)
      const absorbedFreeAgents = absorbInto(account)
      pullSharedFixtures(account)
      pullSharedWorld(account)
      ensureAchievements(account.game, now())
      const missedServerRevision = slimPut ? !patchComplete : baseRevision < account.revision
      account.revision++
      account.lastUserRevision = account.revision
      account.updatedAt = now()
      ephemeralRevisionDirty.delete(account.id)
      accountStore.save(account)
      durableRevision.set(account, account.revision)
      broadcast(account, String(req.headers['x-fm-client'] ?? '').slice(0, 128))
      const playerPatch = resourceSnapshot ? playerResourcePatch(resourceSnapshot, account.game) : undefined
      json(res, 200, {
        ok: true,
        revision: account.revision,
        updatedAt: account.updatedAt,
        ...(slimPut ? { baseRevision, patchComplete: !missedServerRevision, patch: { ...(playerPatch ? { players: playerPatch } : {}), trainingPoints: account.game.trainingPoints ?? 0 } } : {}),
        ...(missedServerRevision || absorbedFreeAgents || discardedSettledReleases || shirtNumbersRestored || imprintsRestored || hallOfFameRestored ||
          legendProgressCorrected || legendMasteryUnlocked || peakProgressCorrected || peakRewardClamped || ceilingBreakClamped || peakKitUnlocked ||
          satisfactionRenewed || contractRenewalCorrected || finishingBrawlLive ? { resync: true } : {}),
      })
      })
      return
    }

    if (url.pathname === '/api/chat/mentions' && req.method === 'GET') {
      const rawQuery = url.searchParams.get('q') ?? ''
      if (!isChatMentionQuery(rawQuery)) return json(res, 200, { clubNames: [] })
      const query = clubNameKey(rawQuery)
      const clubNames = chatMentionClubs()
        .filter(club => club.accountId !== account.id && clubNameKey(club.clubName).startsWith(query))
        .map(club => club.clubName)
        .sort((a, b) => a.localeCompare(b, 'zh-CN'))
        .slice(0, CHAT_MENTION_SUGGESTIONS)
      return json(res, 200, { clubNames })
    }

    if (url.pathname === '/api/chat' && req.method === 'POST') {
      const body = await readJsonBody(req)
      if (body.share !== undefined) advanceAccount(account)
      const sent = postChat(account, body.text, body.share)
      if (!sent.ok) return json(res, sent.status, { error: sent.error })
      const { assistantDone, ...reply } = sent
      if (assistantDone) await Promise.race([assistantDone, new Promise<void>(resolve => setTimeout(resolve, 150))])
      json(res, 200, { ...reply, messages: chatMessages, serverTime: now() })
      return
    }

    if (url.pathname === '/api/spectate/list' && req.method === 'GET') {
      json(res, 200, spectateList(now()))
      return
    }

    if (url.pathname === '/api/spectate/info' && req.method === 'GET') {
      const id = url.searchParams.get('id') ?? ''
      const found = spectateMatchOf(id)
      if (!found.ok) return json(res, found.status, { error: found.error })
      const payload: SpectateInfoResponse = { broadcast: found.value.broadcast, serverTime: now() }
      json(res, 200, payload)
      return
    }

    // 轻量观战状态：按服务端时钟释放比分与解说，客户端带版本/游标时只返回新增部分。
    if (url.pathname === '/api/spectate/state' && req.method === 'GET') {
      const id = url.searchParams.get('id') ?? ''
      const found = spectateMatchOf(id)
      if (!found.ok) return json(res, found.status, { error: found.error })
      const readInt = (name: string) => {
        const raw = url.searchParams.get(name)
        return raw !== null && /^\d+$/.test(raw) ? Number.parseInt(raw, 10) : undefined
      }
      const state = spectateStateOf(found.value, {
        sinceRev: url.searchParams.get('sinceRev') ?? undefined,
        sinceLog: readInt('sinceLog'),
        sinceCommentary: readInt('sinceCommentary'),
        sinceFrame: readInt('sinceFrame'),
      })
      json(res, 200, state)
      return
    }

    if (url.pathname === '/api/spectate/subscribe' && req.method === 'POST') {
      const body = await readJsonBody(req)
      const matchId = typeof body.matchId === 'string' ? body.matchId : ''
      const clientId = typeof body.client === 'string' ? body.client : undefined
      const subscribed = spectateSubscribe(account, matchId, clientId)
      json(res, subscribed.ok ? 200 : subscribed.status, subscribed.ok
        ? { ok: true, status: subscribed.status, messages: subscribed.messages, serverTime: now() }
        : { error: subscribed.error })
      return
    }

    if (url.pathname === '/api/spectate/unsubscribe' && req.method === 'POST') {
      const body = await readJsonBody(req)
      const matchId = typeof body.matchId === 'string' ? body.matchId : ''
      const clientId = typeof body.client === 'string' ? body.client : undefined
      if (!/^q-[a-f0-9]{64}$/.test(matchId)) return json(res, 400, { error: '无效的比赛 ID' })
      const group = clients.get(account.id)
      if (group) for (const client of group) {
        if (clientId && client.id !== clientId) continue
        client.spectate.delete(matchId)
        spectateRooms.leave(matchId, client)
      }
      json(res, 200, { ok: true })
      return
    }

    // 弹幕：登录、直播状态、文本长度与发送频率都在服务端校验；客户端只按纯文本渲染。
    if (url.pathname === '/api/spectate/danmaku' && req.method === 'POST') {
      const body = await readJsonBody(req)
      const matchId = typeof body.matchId === 'string' ? body.matchId : ''
      const found = spectateMatchOf(matchId)
      if (!found.ok) return json(res, found.status, { error: found.error })
      if (found.value.broadcast.status !== 'live') {
        return json(res, found.value.broadcast.status === 'finished' ? 409 : 425, { error: found.value.broadcast.status === 'finished' ? '直播已结束' : '直播尚未开始' })
      }
      const text = normalizeSpectateDanmaku(body.text)
      if (!text) return json(res, 400, { error: `弹幕需为 1–${SPECTATE_DANMAKU_MAX} 个字` })
      const t = now()
      const rate = spectateRooms.checkRate(matchId, account.id, t)
      if (!rate.ok) {
        res.setHeader('Retry-After', String(Math.max(1, Math.ceil(rate.retryAfterMs / 1000))))
        return json(res, 429, { error: rate.error })
      }
      const message: SpectateDanmaku = {
        id: `d-${crypto.randomBytes(8).toString('hex')}`,
        matchId,
        userId: account.id,
        userName: account.username,
        clubName: account.game.clubName,
        text,
        at: t,
      }
      spectateRooms.append(matchId, message)
      const payload = `data: ${JSON.stringify({ type: 'spectate-danmaku', matchId, message, serverTime: t })}\n\n`
      for (const client of spectateRooms.subscribers(matchId)) sendClientRaw(client, payload)
      json(res, 200, { ok: true, message, messages: spectateRooms.recent(matchId).slice(-SPECTATE_STATE_DANMAKU_LIMIT), serverTime: t })
      return
    }

    if (url.pathname === '/api/events' && req.method === 'GET') {
      openEvents(req, res, account, url)
      return
    }

    json(res, 404, { error: '接口不存在' })
  }

  function parseEventRevision(value: string | string[] | null | undefined): number | undefined {
    const raw = Array.isArray(value) ? value[0] : value
    if (!raw) return undefined
    const parsed = Number(raw.trim())
    return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : undefined
  }

  function openEvents(req: IncomingMessage, res: ServerResponse, account: Account, url: URL): void {
    const sink = createSseSink(req, res)
    let group = clients.get(account.id)
    if (!group) {
      group = new Set()
      clients.set(account.id, group)
    }
    const client: EventClient = {
      res,
      sink,
      id: url.searchParams.get('client') ?? '',
      token: tokenFromRequest(req) ?? '',
      lazyCup: url.searchParams.get('lazyCup') === '1',
      slim: url.searchParams.get('slim') === '1',
      delta: url.searchParams.get('delta') === '1',
      lastRevision: 0,
      lastDigest: null,
      queue: Promise.resolve(),
      pendingBroadcast: null,
      spectate: new Set(),
      closed: false,
    }
    group.add(client)
    // 刷新/断线重连和手动订阅共用同一套资格、纯 AI 与直播状态校验；
    // 每条连接只保留当前观看的比赛，重连时自动退订旧场。
    for (const matchId of String(url.searchParams.get('spectate') ?? '').split(',')) {
      if (!/^q-[a-f0-9]{64}$/.test(matchId)) continue
      spectateSubscribe(account, matchId, client.id)
    }
    const headerRev = parseEventRevision(req.headers['last-event-id'])
    const queryRev = parseEventRevision(url.searchParams.get('sinceRevision'))
    const clientRev = headerRev !== undefined && queryRev !== undefined
      ? Math.max(headerRev, queryRev)
      : (headerRev ?? queryRev)
    const hasLiveParam = url.searchParams.get('hasLive')
    const liveShoutsParam = url.searchParams.get('liveShouts')
    const liveTraceRevParam = url.searchParams.get('liveTraceRev')

    enqueueClientTask(client, async () => {
      if (client.closed || client.sink.isClosed()) return
      client.sink.writeRaw('retry: 3000\n\n')
      const projected = projectGame(account, { lazyCup: client.lazyCup, slim: client.slim })
      const coaches = clubCoaches()
      const serverTime = now()
      const rev = account.revision
      const buildField = buildTokenField()
      const serverLiveShouts = projected.activeMatch?.preplayed
        ? (projected.activeMatch.liveShouts ?? []).map((item) => item.id).join(',')
        : ''
      const liveShoutsMismatch = !!projected.activeMatch?.preplayed
        && liveShoutsParam !== null
        && liveShoutsParam !== serverLiveShouts
      const serverLiveTraceRev = projected.activeMatch?.preplayed
        ? (projected.activeMatch.liveTraceRev ?? '')
        : ''
      const liveTraceMismatch = !!projected.activeMatch?.preplayed
        && liveTraceRevParam !== null
        && liveTraceRevParam !== serverLiveTraceRev

      if (client.delta && clientRev !== undefined && clientRev === rev) {
        const digest = digestGameSections(projected, fastSectionTokens(account, client.slim))
        client.lastRevision = rev
        client.lastDigest = digest
        if (projected.activeMatch?.preplayed && (hasLiveParam === '0' || liveShoutsMismatch || liveTraceMismatch)) {
          await client.sink.writeEventAsync(
            rev,
            { type: 'state-patch', baseRevision: rev, revision: rev, clubCoaches: coaches, serverTime, ...buildField, patch: { activeMatch: projected.activeMatch } },
            memoryMonitor.isUnderPressure,
          )
        } else if (!projected.activeMatch && hasLiveParam === '1') {
          client.sink.writeRaw(`id: ${rev}\ndata: ${JSON.stringify({ type: 'state-patch', baseRevision: rev, revision: rev, clubCoaches: coaches, serverTime, ...buildField, patch: {}, remove: ['activeMatch'] })}\n\n`)
        } else {
          client.sink.writeRaw(`id: ${rev}\ndata: ${JSON.stringify({ type: 'state-sync', revision: rev, clubCoaches: coaches, serverTime, ...buildField })}\n\n`)
        }
      } else if (client.delta && clientRev !== undefined && memoryMonitor.isUnderPressure()) {
        client.lastRevision = rev
        client.lastDigest = null
        client.sink.writeRaw(`id: ${rev}\ndata: ${JSON.stringify({ type: 'state-stale', revision: rev, clubCoaches: coaches, serverTime, ...buildField })}\n\n`)
      } else {
        if (client.delta) {
          client.lastDigest = digestGameSections(projected, fastSectionTokens(account, client.slim))
          client.lastRevision = rev
        }
        await client.sink.writeEventAsync(
          rev,
          { type: 'state', revision: rev, clubCoaches: coaches, serverTime, ...buildField, game: projected },
          memoryMonitor.isUnderPressure,
        )
      }
      if (client.closed || client.sink.isClosed()) return
      client.sink.writeRaw(`data: ${JSON.stringify(marketPayload())}\n\n`)
      client.sink.writeRaw(`data: ${JSON.stringify(chatSnapshotPayload())}\n\n`)
      client.sink.writeRaw(`data: ${JSON.stringify(restartNoticePayload())}\n\n`)
      client.sink.writeRaw(`data: ${JSON.stringify({ type: 'poll', poll: pollClientView(account, serverTime), serverTime, ...buildTokenField() })}\n\n`)
    })

    const heartbeat = setInterval(() => {
      touchAccountOnline(account)
      touchBrowserActivity(account.id)
      sendClientRaw(client, ': ping\n\n')
    }, 15_000)
    heartbeat.unref()
    const cleanup = () => {
      clearInterval(heartbeat)
      if (client.closed) return
      client.closed = true
      for (const matchId of client.spectate) spectateRooms.leave(matchId, client)
      client.spectate.clear()
      group!.delete(client)
      if (group!.size === 0) {
        clients.delete(account.id)
        touchAccountOnline(account, true)
      }
    }
    client.cleanup = cleanup
    req.on('close', cleanup)
    res.on('close', cleanup)
  }

  function createSession(accountId: string): string {
    const token = crypto.randomBytes(32).toString('hex')
    sessions[token] = accountId
    accountStore.setSession(token, accountId)
    return token
  }

  function createAgentToken(): string {
    return `fm_${crypto.randomBytes(24).toString('hex')}`
  }

  const COMPRESSIBLE_EXTS = new Set(['.html', '.js', '.css', '.json', '.svg'])
  function serveStatic(req: IncomingMessage, res: ServerResponse, url: URL): void {
    if (req.method !== 'GET' && req.method !== 'HEAD') return json(res, 405, { error: 'Method not allowed' })
    const pathname = decodeURIComponent(url.pathname)
    const requested = pathname === '/' ? '/index.html' : pathname
    const filePath = path.resolve(staticDir, `.${requested}`)
    if (!filePath.startsWith(staticDir + path.sep) && filePath !== path.join(staticDir, 'index.html')) {
      json(res, 403, { error: 'Forbidden' })
      return
    }
    let target = filePath
    if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
      target = path.join(staticDir, 'index.html')
    }
    if (!fs.existsSync(target)) {
      json(res, 503, { error: '前端尚未构建，请先运行 npm run build' })
      return
    }
    const ext = path.extname(target).toLowerCase()
    const type = CONTENT_TYPES[ext] ?? 'application/octet-stream'
    const stat = fs.statSync(target)
    const encoding = COMPRESSIBLE_EXTS.has(ext) && stat.size >= 1024 ? negotiateEncoding(req.headers['accept-encoding']) : null
    const headers: Record<string, string> = {
      'Content-Type': type,
      'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=31536000, immutable',
      Vary: 'Accept-Encoding',
      ...(encoding ? { 'Content-Encoding': encoding } : {}),
    }
    res.writeHead(200, headers)
    if (req.method === 'HEAD') { res.end(); return }
    const fileStream = fs.createReadStream(target)
    fileStream.on('error', () => { if (!res.destroyed) res.destroy() })
    if (encoding === 'br') {
      const compressor = zlib.createBrotliCompress({
        params: {
          [zlib.constants.BROTLI_PARAM_MODE]: zlib.constants.BROTLI_MODE_TEXT,
          [zlib.constants.BROTLI_PARAM_QUALITY]: 4,
          [zlib.constants.BROTLI_PARAM_LGWIN]: 18,
        },
      })
      compressor.on('error', () => { if (!res.destroyed) res.destroy() })
      res.once('close', () => { if (!compressor.destroyed) compressor.destroy(); fileStream.destroy() })
      fileStream.pipe(compressor).pipe(res)
    } else if (encoding === 'gzip') {
      const compressor = zlib.createGzip({ level: 4, memLevel: 6 })
      compressor.on('error', () => { if (!res.destroyed) res.destroy() })
      res.once('close', () => { if (!compressor.destroyed) compressor.destroy(); fileStream.destroy() })
      fileStream.pipe(compressor).pipe(res)
    } else {
      res.once('close', () => fileStream.destroy())
      fileStream.pipe(res)
    }
  }

  let lastSpectatePruneAt = -Infinity
  async function runMatchQueue(): Promise<void> {
    if (closed) return
    const tickNow = now()
    if (tickNow - lastSpectatePruneAt > 60_000 || tickNow < lastSpectatePruneAt) {
      lastSpectatePruneAt = tickNow
      spectateRooms.pruneStale(tickNow)
    }
    const changed = advanceSharedWorld()
    await matchQueue.pump(now())
    if (closed) return
    const published = matchScheduler.refresh(now())
    cleanupSpectateRooms(tickNow)
    const classicPublished = refreshClassicActivity()
    // 空闲或仅在提前计算时，不必每秒复制所有账号的整份存档。
    const newsPublished = updateRoundNews()
    const bestXIPublished = updateDailyBestXI()
    if (newsPublished || bestXIPublished || changed || published || classicPublished) {
      withDeferredWorldPersist(() => {
        for (const account of db.accounts) advanceAccount(account, true)
      })
    }
    announceLiveMatches()
    autoRollSharedSeason()
    autoPlayoff()
  }

  const server = http.createServer((req, res) => void handle(req, res))
  // Keep Node HTTP keep-alive longer than Nginx's upstream 60s timeout to prevent 104 reset 502 races.
  server.keepAliveTimeout = 65_000
  server.headersTimeout = 66_000
  const timer = tickMs > 0
    ? setInterval(() => {
        advanceAllMatches()
        autoRollSharedSeason()
        autoPlayoff()
        autoSweepIdleCoaches()
        aiAuctionTick()
        void superAiDirector.tick().catch((error) => console.warn('[super-ai] tick failed', error))
        void aiCoachDirector.tick().catch((error) => console.warn('[ai-coach-llm] tick failed', error))
      }, tickMs)
    : null
  timer?.unref?.()
  const matchTimer = tickMs > 0 ? setInterval(() => {
    for (const account of db.accounts) if (account.game.activeMatch?.context.isLeague) advanceAccount(account)
    settleDueAuctions()
  }, 1000) : null
  matchTimer?.unref?.()
  let matchQueueInFlight = false
  const jobTimer = tickMs > 0 ? setInterval(() => {
    if (matchQueueInFlight) return
    matchQueueInFlight = true
    void runMatchQueue()
      .catch((error) => console.error('比赛队列推进失败', error))
      .finally(() => { matchQueueInFlight = false })
  }, Math.min(1000, tickMs)) : null
  jobTimer?.unref?.()
  const worldExportTimer = tickMs > 0 && !worldDualWrite && worldExportIntervalMs > 0
    ? setInterval(() => {
        if (closed || !worldDirtySinceExport || worldExportInFlight) return
        void exportWorldJsonAsync()
      }, worldExportIntervalMs)
    : null
  worldExportTimer?.unref?.()

  // 启动时恢复的是整个共享世界，而不是等账号注册 / 登录时再为它单独生成比分。
  withDeferredWorldPersist(() => {
    for (const account of db.accounts) {
      if (syncLegendMasteryRewards(account.game)) {
        account.revision++
        account.updatedAt = now()
        persistAccount(account)
      }
      const clubId = ownedClubId(account)
      const club = sharedWorld.world.clubs.find(item => item.id === clubId)
      if (club && !deepEqual(publicClubCosmetics(club), publicClubCosmetics(account.game.cosmetics))) publishClub(account)
    }
  })
  advanceAllMatches()
  autoRollSharedSeason()
  autoPlayoff()
  superAiDirector.ensureSeason()
  cupOpeningTeams()
  sweepIdleCoaches(now())
  lastIdleSweepAt = now()
  flushWorldSync()
  accountStore.flushSync()
  const aiCoachStartupTimer = tickMs > 0 && aiCoachLlmEnabled && sharedAiCompleter
    ? setTimeout(() => {
        if (!closed) void aiCoachDirector.tick().catch((error) => console.warn('[ai-coach-llm] startup tick failed', error))
      }, 5_000)
    : null
  aiCoachStartupTimer?.unref?.()

  let stopped: Promise<void> | null = null
  function stopServer(): Promise<void> {
    if (stopped) return stopped
    closed = true
    newsDesk?.close()
    chatAssistant.close()
    superAiDirector.close()
    aiCoachDirector.close()
    if (aiCoachStartupTimer) clearTimeout(aiCoachStartupTimer)
    invalidateChemistryIndex()
    if (timer) clearInterval(timer)
    if (matchTimer) clearInterval(matchTimer)
    if (jobTimer) clearInterval(jobTimer)
    if (worldExportTimer) clearInterval(worldExportTimer)
    if (worldWriteTimer) { clearTimeout(worldWriteTimer); worldWriteTimer = null }
    matchQueue.close()
    trainingWorker.close()
    tourWorker.close()
    for (const group of [...clients.values()]) {
      for (const client of [...group]) {
        client.cleanup?.()
        client.closed = true
        client.sink.end()
      }
    }
    clients.clear()
    stopped = new Promise<void>((resolve) => server.close(() => resolve()))
    server.closeIdleConnections?.()
    return stopped
  }

  let persistenceClosed = false
  return {
    server,
    flush: async () => {
      await accountStore.flush()
      await flushWorldAsync()
    },
    exportWorldJson: () => {
      exportWorldJsonSync()
    },
    shutdown: async () => {
      await stopServer()
      if (persistenceClosed) return
      persistenceClosed = true
      if (worldWriteInFlight) await worldWriteInFlight.catch(() => {})
      if (worldExportInFlight) await worldExportInFlight.catch(() => {})
      try {
        flushWorldSync(true)
        if (exportWorldOnShutdown && (worldDirtySinceExport || !fs.existsSync(worldPath))) {
          exportWorldJsonSync()
        }
      } finally {
        flushEphemeralRevisions()
        accountStore.close()
      }
    },
    close: () => {
      void stopServer()
      if (persistenceClosed) return
      persistenceClosed = true
      try {
        flushWorldSync(true)
      } finally {
        flushEphemeralRevisions()
        accountStore.close()
      }
    },
    accountCount: () => aliveAccountIds().length,
    runMatchQueue,
    runMarketTick: aiAuctionTick,
    runSuperAiTick: () => superAiDirector.tick(),
    runAiCoachTick: () => aiCoachDirector.tick(),
    runSuperAiBanter: superAiDirector.banter,
    listSuperAiMemories: (clubId, opts) => accountStore.listSuperAiMemories(clubId, opts),
  }
}

const MAX_PASSWORD_LENGTH = 128

function hashPassword(password: string, salt: string): string {
  return crypto.scryptSync(password, salt, 64).toString('hex')
}

function verifyPassword(password: string, salt: string, expectedHash: string): boolean {
  if (!salt || !expectedHash) return false
  const actual = Buffer.from(hashPassword(password, salt), 'hex')
  const expected = Buffer.from(expectedHash, 'hex')
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected)
}

function json(res: ServerResponse, status: number, value: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(value))
}

const MAX_JSON_BODY_BYTES = 32 * 1024 * 1024

class PayloadTooLargeError extends Error {
  readonly status = 413
  constructor() { super('请求体过大') }
}

class InvalidRequestBodyError extends Error {
  readonly status = 400
  constructor(message: string) { super(message) }
}

/** 解压请求体时同样限制展开后大小，避免压缩炸弹把主线程内存打满。 */
function gunzipBody(buffer: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    zlib.gunzip(buffer, { maxOutputLength: MAX_JSON_BODY_BYTES }, (error, result) => {
      if (!error) return resolve(result)
      if ((error as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE') return reject(new PayloadTooLargeError())
      reject(new InvalidRequestBodyError('请求体解压失败'))
    })
  })
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    size += buf.length
    if (size > MAX_JSON_BODY_BYTES) throw new PayloadTooLargeError()
    chunks.push(buf)
  }
  if (chunks.length === 0) return {}
  const raw = Buffer.concat(chunks)
  const rawEncoding = req.headers['content-encoding']
  const encoding = (Array.isArray(rawEncoding) ? rawEncoding[0] : rawEncoding)?.trim().toLowerCase()
  let body: Buffer = raw
  if (encoding === 'gzip' || encoding === 'x-gzip') body = await gunzipBody(raw)
  else if (encoding && encoding !== 'identity') throw new InvalidRequestBodyError(`不支持的请求体编码：${encoding}`)
  return JSON.parse(body.toString('utf8')) as Record<string, unknown>
}

function isPlayerCard(value: unknown): boolean {
  const card = value as PlayerCard
  return !!card
    && typeof card.id === 'string'
    && typeof card.playerId === 'string'
    && !!card.attrs && typeof card.attrs === 'object'
    && !!card.positions && typeof card.positions === 'object'
    && !!card.personality && typeof card.personality === 'object'
    && Array.isArray(card.skills)
}

function isGameState(value: unknown): value is GameState {
  const game = value as GameState
  return !!game
    && game.version === GAME_VERSION
    && Array.isArray(game.roster)
    && game.roster.length >= 10
    && !!game.lineup
    && Array.isArray(game.lineup.starters)
    && Array.isArray(game.lineup.bench)
    && Array.isArray(game.aiTeams)
    && Array.isArray(game.freeStars)
    && (game.cards === undefined || (Array.isArray(game.cards) && game.cards.every(isPlayerCard)))
    && !!game.season
    && Array.isArray(game.season.fixtures)
    && game.season.fixtures.every((fixture) => !!fixture && Number.isInteger(fixture.round) && fixture.round > 0 && typeof fixture.played === 'boolean')
    && Array.isArray(game.season.table)
    && game.season.table.length === 20
    && (game.world === undefined || (Array.isArray(game.world.clubs) && Array.isArray(game.world.divisions)))
}

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
}
