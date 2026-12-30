import { readTourCommand, tourChange, tourNavigate } from './tours.ts'
import { applyTour, syncTourHonours, tourSnapshot, toursFor, type TourRequest } from '../game/tours.ts'
import type { TourReply } from '../game/tours/tour.worker.ts'
import { submitTourOnline } from '../online.ts'

import { achievementClaimNotice } from './achievement-rewards.ts'
import { toggleChemistryLock } from '../game/chemistry.ts'
import { equipClubCosmetics, kitTemplate, type PublicClubCosmetics } from '../game/club-cosmetics.ts'
import type { AttrKey, AutoTrainingPresetId, DailyBestXIEntry, DetailedPosition, GameState, Lineup, MatchMentality, MatchRecord, Player, Position, RoleId, SkillId, Tactics, TierDailyBestXI, TierId, TrainingSession } from '../game/types.ts'
import { cacheGameLocally, cacheOnlineGame, loadGame, saveGame, setTeamPickPending, teamPickPending, upgradeLegacySignatures } from '../game/state.ts'
import { createWorldGame, previewD2Clubs, worldTierLabel, worldTransferTeams } from '../game/world.ts'
import { WORLD_TIERS } from '../game/daily-best-xi.ts'
import { isPlayerAutoRenew, previewContractRenewal, setPlayerAutoRenew } from '../game/wages.ts'
import { applySatisfactionDialogueAction, ensureSatisfaction } from '../game/satisfaction-game.ts'
import { friendlyStepMs } from './match-timing.ts'
import { filterTrainingBookIds, trainingBookLoadout } from './training-books.ts'
import {
  applyAutoTrainingPreset,
  autoPresetLabel,
  autoTrainingConfig,
  autoTrainingRunnable,
  defaultAutoPriority,
  autoTrainingStep,
  changeMatchAutoSubs,
  changeMatchTactics,
  confirmTraining,
  discardTraining,
  equipPlayerCard,
  finishMatch,
  issueMatchShout,
  keepTraining,
  makeSubstitution,
  maxTrainingBooks,
  removePlayerCard,
  restoreActiveEngine,
  setAutoTrainingConfig,
  setTrainingBookLoadout,
  applyTrainingBookPreset,
  setLineup,
  simulateSeasonRound,
  startLeague,
  startLeagueOnMatchday,
  startTrainingWithSupport,
  startNextSeasonAction,
  startChallengeWithOpponent,
  startSingleChallenge,
  startLegendChallenge,
  startPeakChallenge,
  enterCupAction,
  startCupMatch,
  startWorldChallenge,
  startTraining,
  syncActiveEngine,
  trainingAction,
  trainingEventChoice,
  reserveCoachPause,
} from '../game/actions.ts'
import { TRAINING_POINT_TIERS, trainingActionsTotal, type TrainingActionId } from '../game/training.ts'
import {
  advanceBatchRoundTick,
  affordableNewRoundsForPlayer,
  affordableRoundsForPlayer,
  BATCH_TICK_MS,
  batchConfigFor,
  buildPendingSettleUploadSnapshot,
  cancelUnfinishedTraining,
  cardDisplayCA,
  createBatchRun,
  createPendingSettleSessionStub,
  eligibleBatchPlayers,
  findNextPendingEntryIndex,
  hasMoreRoundsForEntry,
  hasUnfinishedTrainingSession,
  normalizeBatchPoints,
  normalizeBatchRounds,
  normalizeRecycleRule,
  preserveBatchTrainingProgress,
  resolveEffectiveBatchPoints,
  runBatchOnlineWithRetry,
  shouldAutoRecycleCard,
  shouldFlushActiveMatchOnline,
  applyBatchGlobalPoints,
  applyBatchTrainingBookPreset,
  applyBatchTrainingBooks,
  batchGlobalTargets,
  syncActiveRoundClock,
  unfinishedTrainingSnapshot,
  type BatchListFilter,
  type BatchQueueEntry,
  type BatchRunState,
} from '../game/batch-training.ts'
import type { TrainingActivityId } from '../game/training-calendar.ts'
import { applyTacticStructureToRoster, autoAssignLineup, autoFillLineup, clearStarter, findTacticPreset, movePlayer, presetNameError, saveTacticPreset, type LineupTarget } from '../game/squad.ts'
import { CHAT_ASSISTANT_NAME, chatMentionDraft, isChatClubMentionName } from '../game/chat-mentions.ts'
import { buildChatSharedAchievement, type ChatShareRequest, type ChatSharedTactics } from '../game/chat.ts'
import { lineupRating } from '../game/club-rating.ts'
import { clearTrainingCheckpoint, readPendingTrainingSettlement, writeTrainingCheckpoint, type PendingTrainingSettlement } from '../game/training-checkpoint.ts'
import { DETAILED_POSITION_LABELS, isDetailedPosition } from '../game/detailed-positions.ts'
import { setPlayerDisplayPosition } from '../game/display-positions.ts'
import { setPlayerDisplayPositionOnline } from '../online.ts'
import { bookKey, hasLegendBook, legendBookLabel, upgradeTrainingBookKeys } from '../game/legend-books.ts'
import { PEAK_STAGE_COUNT, canPreviewPeakStage } from '../game/peak.ts'
import { isYouthTrainee, youthCA, youthPlayer, youthScoutBriefFor } from '../game/youth.ts'
import { youthStars } from '../game/youth-rating.ts'
import {
  cloneInstructions,
  instructionsFromLegacyTactics,
  isStyleId,
  legacyTacticsFromInstructions,
  setInstructionField,
  styleByRevision,
  type InstructionFieldId,
} from '../game/pes/tactics.ts'
import { isMatchPlanId } from '../game/pes/match-plan.ts'
import { seasonStats } from '../game/player-stats.ts'
import { healMinorInjury, injuryUntil, recordMatchInjuries, useProMedicalTeam } from '../game/injury.ts'
import { mainAttrsFor } from '../game/rating.ts'
import { attrLabel } from '../game/data/attributes.ts'
import { claimPeakReward } from '../game/peak-reward.ts'
import { MAX_ATTR_BREAKTHROUGHS_PER_ATTR, applyPeakBreakthrough, playerAttrBreakthroughCount, useAttrBreakthroughBook } from '../game/peak-milestones.ts'
import { cardDisplayName, cardsOf, ensureCards, playerCards, recyclePlayerCards, setCardRecycleLock, untrainedPlayer } from '../game/cards.ts'
import {
  SCOUT_EXPEDITION_LEVELS,
  SCOUT_LEVELS,
  deleteScoutExpedition,
  deleteScoutReport,
  isScoutExpeditionPosition,
  startScoutExpedition,
  startScouting,
  validateScoutExpeditionLaunch,
  type ScoutExpeditionPosition,
  type ScoutLevel,
  type ScoutSource,
} from '../game/scouting.ts'
import { aiTransferOffers } from '../game/market.ts'
import { isLocalFreeAgentAvailable } from '../game/free-market.ts'
import { upgradeBurstAttr, upgradeNames, upgradeStarTraits } from '../game/names.ts'
import { PLAYER_TEAM_ID, catchUpSeason, lineupLockState, settleGameConditions, shortCountdown, skipToPostseasonEnd } from '../game/season.ts'
import { cancelBatchUnfinishedOnline, clearPendingBatchTraining, fetchFriendlyTeam, flushOnlineNow, hasPendingOnlineSave, isBatchRetryableOnlineError, isOnlineMode, prepareBatchTrainingOnline, settleBatchTrainingRoundOnline, TrainingSettlementClosedError } from '../online.ts'
import { advanceLeagueRealtime, leagueDisplayClock, leagueElapsed, leagueMatchClock, setLeagueClock } from '../game/realtime.ts'
import { displayClock } from '../game/match/time.ts'
import { hasSeenLatestChangelog, markChangelogSeen } from '../game/changelog.ts'
import { hasSeenSeasonIntro, markSeasonIntroSeen, seasonIntroForGame, seasonIntroForSeason } from '../game/season-intro.ts'
import { isRetiringThisSeason, retiringLockReason } from '../game/retirement.ts'
import { emptyAutoSubs, sanitizeAutoSubPlan } from '../game/match/management.ts'
import { rotationRosterPoolForPlan } from '../game/pre-match-rotation.ts'
import { SHOUT_META, isShoutKind, resolveShoutTarget } from '../game/match/shouts.ts'
import { FACILITIES, availableFacilityIds, MAX_FACILITY_STAGE, economyOf, payWageArrears, upgradeFacility, wageArrearsOf, type FacilityId } from '../game/economy.ts'
import { isPositionFacilityId, nextPositionBuilderCost, POSITION_FACILITIES, positionComplexBuilders, positionComplexOf, startPositionWingUpgrade, unlockPositionBuilder } from '../game/position-complex.ts'
import { rosterWageBill } from '../game/wages.ts'
import { BOARD_AMBITION_META, BOARD_FOCUS_META, BOARD_WAGE_SLIDER_ROUNDS, adjustBoardBudgetSlider, chooseBoardAmbition, chooseBoardFocus, isBoardAmbition, isBoardFocus, isBoardTier, requestExtraTransferBudget } from '../game/board.ts'
import { acceptSponsorBounty, declineSponsorBounty, ensureSponsorBountyOffers } from '../game/sponsor-bounty.ts'
import { isYouthScoutRegionId, setYouthScoutRegion, YOUTH_SCOUT_REGIONS } from '../game/youth-regions.ts'
import { dismissClubStaff, ensureStaffMarket, hireClubStaff, isStaffRoleId, renewClubStaff, STAFF_ROLE_META } from '../game/club-staff.ts'
import { FFP_START_SEASON, autoOptimizeFfpCards, executeFfpComplianceReset, ffpClubContext, payFfpTaxArrears, resolveFfpRegistration, resolveRegisteredIds, setFfpRegistration } from '../game/ffp.ts'
import { directSignRegularFreeAgent, leadingBid, placeProxyBid, type Auction, type AuctionResult } from '../game/auction.ts'
import { bestMarketValue, buyFreeAgent, cancelListing, clubSaleTerms, freeAgentAsking, listPlayer, releasePlayer, renewContract, signWorldClubPlayer, signFreeAgent, suggestedPrice, valuationSeasonOf } from '../game/market.ts'
import { minimumBid } from '../game/auction.ts'
import { SEASON_GOAL_LABELS, SQUAD_ROLE_LABELS, negotiationDemands, negotiationTerms, type NegotiationDemands, type SeasonGoal, type SquadRole } from '../game/negotiation.ts'
import { askAgentAvailability, enquireClubTransfer, startBosmanNegotiation, startReleaseClauseNegotiation, submitClubNegotiationRound, submitPlayerContractStage } from '../game/transfer-negotiation.ts'
import { counterIncomingOffer, offerOutAtExistingOffer, offerPlayerOutToClubs, resolveOfferOfficeDialog, setPlayerTransferStatus } from '../game/transfer-selling.ts'
import { exerciseLoanBuyOption, loanInFromAIClub, offerLoanOutToAI, payTransferDebtArrears, recallLoanOutPlayer } from '../game/transfer-contracts-loans.ts'
import { clubNameError, normalizeClubName } from '../game/club-name.ts'
import { OnlineUncertainError, acceptSponsorBountyOnline, adjustBoardBudgetOnline, aiTransferMarket, autoOptimizeFfpCardsOnline, autoRecycleCardsOnline, bidOnline, buyFromAIClubOnline, buyShopBookOnline, buyShopItemOnline, cancelPlayerListingOnline, counterOfferOnline, declineSponsorBountyOnline, directSignOnline, dismissClubStaffOnline, equipClubCosmeticsOnline, executeFfpComplianceResetOnline, fetchTransferIntelOnline, healMinorInjuryOnline, hireClubStaffOnline, listPlayerOnMarketOnline, useProMedicalTeamOnline, useAttrBreakthroughBookOnline, chatState, chooseBoardAmbitionOnline, chooseBoardFocusOnline, claimAchievementOnline, claimPeakRewardOnline, createAgentTokenOnline, hasOnlineSession, initOnline, leagueActionOnline, loadPublicConfig, loanActionOnline, loginOnline, logoutOnline, markChatSeen, marketState, negotiateTransferOnline, nextWorldSeasonOnline, offerBidwarOnline, offerPlayerOutOnline, onlineState, payFfpTaxArrearsOnline, payTransferDebtArrearsOnline, payWageArrearsOnline, proxyBidOnline, publicConfig, publicWorld, recycleCardsOnline, refreshAITransferMarket, refreshChatOnline, refreshGameOnline, refreshPublicWorld, refreshRegistrationClubs, registerOnline, renameClubOnline, renewClubStaffOnline, requestExtraBudgetOnline, resolveOfficeDialogOnline, resolveSatisfactionDialogueOnline, respondOfferOnline, revokeAgentTokenOnline, searchChatMentionsOnline, sendChatOnline, serverNow, setCardRecycleLockOnline, setFfpRegistrationOnline, setPlayerAutoRenewOnline, setPlayerNotForSaleOnline, setTransferStatusOnline, setYouthScoutRegionOnline, signBosmanOnline, startLegendOnline, startPeakOnline, startScoutingOnline, deleteScoutingOnline, startScoutExpeditionOnline, launchScoutExpeditionAuctionOnline, deleteScoutExpeditionOnline, startBatchTrainingRoundOnline, startTrainingOnline, setRemoteGameHandler, subscribeChat, subscribeMarket, subscribeOnline, triggerReleaseClauseOnline, updateAccountCredentialsOnline, unlockPositionBuilderOnline, upgradeFacilityOnline, upgradePositionWingOnline } from '../online.ts'
import { agentHandoffText } from './agent-handoff.ts'
import { isHighOffer, isPlayerNotForSale, localMarketClubs, respondToOffer, setPlayerNotForSale } from '../game/transfers.ts'
import { TRANSFER_SOLIDARITY_TAX_RATE, UNHAPPY_ENERGY_RATE, UNHAPPY_HOURS } from '../game/transfer-rules.ts'
import { assetUrl, cardName, clubLook, findAnyPlayer } from './components.ts'
import { clearKitColorDraft, kitStage, setKitColorDraft } from './kit-studio.ts'
import { clockText, countdownText, esc, formatAchievementValue, lineupStyleLabel, pct, playerCA } from './format.ts'
import { icon } from './icons.ts'
import { morph } from './morph.ts'
import { installTooltips, syncTooltip } from './tooltip.ts'
import { drawPitch, pitchPlaybackPending, resetPitchView } from './pitch-canvas.ts'
import { isPesEngine, pesViewEngine, setPesViewHooks } from './pes-pitch.ts'
import { game, replay, resetReplay, restoreSavedScreen, setGame, startOfflineGame, stopReplay, ui, type AchievementFilter, type AiTransferSortKey, type ClubTab, type FreeTransferSortKey, type InventoryTab, type RadarQuickFilter, type Screen, type SellTransferSortKey, type SquadSortKey, type TransferTab } from './state.ts'
import { renderAcademy } from './screens/academy.ts'
import { renderYouth } from './screens/youth.ts'
import { ensureYouth, repairLegacyYouthAttributes, settleYouth, type YouthPlan } from '../game/youth.ts'
import { setShirtNumbers } from '../game/shirt-numbers.ts'
import { inductHallOfFame, retireShirtNumber, unretireShirtNumber } from '../game/hall-of-fame.ts'
import { isStyleImprintId, selectStyleImprint, styleImprintRoute } from '../game/style-imprint.ts'
import { styleImprintConfirmMessage, styleImprintNotice } from './style-imprint-view.ts'
import { applyYouthAction, YOUTH_NAME_MAX, type YouthAction } from '../game/youth-actions.ts'
import { applyLoadedCupSeason, applyLoadedMatchRecords, inductHallOfFameOnline, loadCupSeasonOnline, loadMatchRecordOnline, refreshMatchSnapshotOnline, refreshPublicClub, retireShirtNumberOnline, seasonEventActionOnline, selectStyleImprintOnline, setShirtNumbersOnline, unretireShirtNumberOnline, youthActionOnline } from '../online.ts'
import { renderChallenge } from './screens/challenge.ts'
import { renderSeasonEvents } from './screens/events.ts'
import { handlePitchCardsUiAction, leavePitchCardsScreen, refreshPitchCardsLeaderboard, shouldPollPitchCardsLeaderboard } from './screens/pitch-cards.ts'
import { handleMatchPredictionAction, refreshPredictionsAsync, shouldRefreshPredictions } from './screens/match-prediction.ts'
import { createRevealTimer } from './pitch-card-countdown.ts'
import { installCardTilt } from './pitch-card-art.ts'
import { applyOfflineClassicAction, changeClassicCupDraft, classicEnrollAction, classicSaveAction, fetchClassicView, rememberClassicEditorSections, selectClassicSlot, setClassicPreview, shouldPollClassicView } from './screens/classic-cup.ts'
import { CLASSIC_CUP_ID, CLASSIC_FINISH, CLASSIC_FINISH_REWARDS } from '../game/events/classic-cup.ts'
import { DUPLICATE_ALL_BOOKS_SHOP_POINTS } from '../game/events/season-events.ts'
import { isNationalTemplateId } from '../game/events/national-templates.ts'
import type { ClassicRoundReply, ClassicRoundRequest } from '../game/events/classic-cup.worker.ts'
import {
  applySeasonEventAction,
  buildPenaltyStageController,
  canPlayerJoinStage,
  currentSeasonEnvironment,
  ensureSeasonEvents,
  EVENT_STAGE_COUNT,
  eventStageStartIssue,
  isSeasonEventModeEnabled,
  isSeasonEventsOpen,
  MAX_STAGES_PER_PLAYER,
  PENALTY_REWARD_BOOKS,
  type SeasonEventActionBody,
  type SeasonEventActionResult,
  type SeasonEventMode,
} from '../game/events/season-events.ts'
import type { CupId } from '../game/data/cup-config.ts'
import { loadPveContent, pveContentReady } from '../game/pve-content.ts'
import { isHighLegendTier, legendTierOf } from '../game/data/legend-teams.ts'
import { renderClub } from './screens/club.ts'
import { renderAchievements } from './screens/achievements.ts'
import { claimAchievement, claimAllAchievements } from '../game/achievements.ts'
import { renderShop } from './screens/shop.ts'
import { SHOP_BREAKTHROUGH_BOOK_ATTRS, SHOP_TICKET_OFFERS, buyShopBook, buyShopItem, shopBreakthroughBookOffer, type ShopTicketId } from '../game/shop.ts'
import { isYouthGuidanceId, YOUTH_GUIDANCE_OFFERS } from '../game/youth-guidance.ts'
import { SKILLS } from '../game/data/skills.ts'
import { renderChatAssistantModal, renderChatDrawer, renderChatShareModal } from './screens/chat.ts'
import { renderTransfer } from './screens/transfer.ts'
import { renderHome, readPollCollapsedPreference, syncPollDraftState, writePollCollapsedPreference } from './screens/home.ts'
import { POLL_COMMENT_MAX_LENGTH, POLL_COMMENT_MIN_LENGTH_OTHER, formatPollCountdown, isSchedulePollOptionId, normalizePollComment, validatePollVoteInput } from '../game/poll.ts'
import { fetchPlayerCareerOnline, refreshPollOnline, submitPollVoteOnline } from '../online.ts'
import { renderPlayerGuide } from './screens/player-guide.ts'
import { recyclableCards, renderInventory, selectedRecycleCards } from './screens/inventory.ts'
import { parseLineupTarget, renderLineup, selectedSlotTarget } from './screens/lineup.ts'
import { applyAutoSubAction, applyAutoSubFieldChange, type AutoSubScope } from './auto-sub-editor.ts'
import { preserveLocalActiveMatch, renderMatch, syncMatchLiveDom } from './screens/match.ts'
import { ensureSpectateList, leaveSpectate, openSpectate, renderSpectate, resumeSpectate, setSpectateHooks, spectateBackToCups, submitSpectateDanmaku, syncSpectateDanmaku, syncSpectateLiveDom, toggleSpectateDanmaku } from './spectate.ts'
import { renderAccountOverlay, renderChangelogOverlay, renderDetailOverlay, renderNegotiationOverlay, renderNewGameOverlay, renderSupportOverlay } from './screens/overlays.ts'
import { renderSeasonIntroOverlay } from './screens/season-intro.ts'
import { comparisonCandidates } from './screens/player-comparison.ts'
import { ownerlessTeamsNow, renderClubOverlay } from './club-view.ts'
import { renderCommentary, renderReview, reviewRecords, pixelEnabled } from './screens/review.ts'
import { cacheLocalReplay2D, cycleReplay2DSpeed, drawReplay2D, ensureReplay2D, jumpReplay2DToClock, nextReplay2DHighlight, previewReplay2DSeek, replay2d, resetReplay2D, restartReplay2D, seekReplay2D, setReplay2DHooks, toggleReplay2D, toggleReplay2DDrawer, toggleReplay2DHighlights } from './replay-2d.ts'
import { renderSeason } from './screens/season.ts'
import { renderMarketTicker, renderMobileNavSheet, renderRestartBanner, renderSidebar, renderTopbar, renderUpdateBanner, syncChatUnreadBadge } from './screens/shell.ts'
import { buildTrainingRequest, renderAutoStrategyOverlay, renderBatchBookOverlay, renderBatchGlobalBookOverlay, renderBatchProgressBar, renderBatchStartConfirm, renderTraining, renderTrainingBookPresetEditor } from './screens/training.ts'
import { removeTrainingBookPreset, storeTrainingBookPreset, trainingBookPresets } from '../game/training-book-presets.ts'
import { renderWorld } from './screens/world.ts'
import { renderSeasonCups } from './season-cup-view.ts'
import { resolveBestXIEntryClub } from './daily-best-xi.ts'
import { buildDailyBestXIShareText, renderBestXIPosterOverlay, renderDailyBestXIPosterDataUrl, type BestXIShareSource } from './best-xi-share.ts'
import { returnToChallengeAfterWin } from './match-completion.ts'
import { latestPlayedRound } from '../game/standings-history.ts'
import { currentTheme, initTheme, isLightTheme, toggleTheme } from './theme.ts'
import { cancelCurrentDialog, confirmCurrentDialog, confirmModal, isDialogOpen, promptModal, renderDialogModal, setDialogRender, updateDialogInput } from './dialog.ts'

initTheme()
const app = document.getElementById('app')!
installCardTilt(app)
let pitchMovePending = false
const pitchReveal = createRevealTimer(
  () => app.querySelector<HTMLButtonElement>('[data-auto-reveal]'),
  () => document.hidden || pitchMovePending || app.inert || !!document.querySelector('dialog[open], [aria-modal="true"]'),
)
setDialogRender(() => render())
const SAVE_FAILURE_NOTICE = '存档保存失败：浏览器未能写入本地存档。请勿刷新或关闭页面。'
let satisfactionDialogueBusy = false

function persist(remoteDelayMs?: number): void {
  if (ui.screen) game.ui = { screen: ui.screen }
  const snapshot = isOnlineMode() && pendingBatchSettle
    ? buildPendingSettleUploadSnapshot(game, { playerId: pendingBatchSettle.intent.playerId, sessionStub: pendingBatchSettle.sessionStub })
    : game
  if (!saveGame(snapshot, remoteDelayMs)) ui.notice = SAVE_FAILURE_NOTICE
  else if (ui.notice === SAVE_FAILURE_NOTICE) ui.notice = ''
}

/** 竞拍有动静时提示一下：被人超过、签下了、有人开了新的竞拍。比赛中不打扰。 */
function announceMarket(previous: Auction[], previousLog: AuctionResult[]): void {
  // 自己放出去的人已经进了全服市场，存档里不用再留一份。
  if (game.freeStars.length && marketState.pool.length) game.freeStars = game.freeStars.filter((player) => !marketState.pool.some((item) => item.id === player.id))
  if (!previous.length && !marketState.auctions.length) return
  const me = onlineState.user?.id
  const before = new Map(previous.map((auction) => [auction.playerId, auction]))
  for (const auction of marketState.auctions) {
    if (!auction.bids.length) continue
    const lead = leadingBid(auction)
    const old = before.get(auction.playerId)
    const oldLead = old?.bids.length ? leadingBid(old) : null
    if (oldLead && oldLead.accountId === me && lead.accountId !== me) {
      ui.notice = `你对 ${auction.playerName} 的出价被 ${lead.club} 超过了，现价 ${lead.amount.toLocaleString()}。`
    } else if ((!old || !oldLead) && lead.accountId !== me && ui.screen !== 'match') {
      ui.notice = `全服通告：${lead.club} 对 ${auction.playerName} 出价 ${lead.amount.toLocaleString()}，竞拍开始，${auction.listing ? '2' : '1'} 小时后落槌。`
    }
  }
  const known = new Set(previousLog.map((item) => `${item.playerId}|${item.at}`))
  for (const item of marketState.log) {
    if (known.has(`${item.playerId}|${item.at}`) || !before.has(item.playerId)) continue
    const old = before.get(item.playerId)!
    if (old.bids.some((bid) => bid.accountId === me)) {
      const won = item.club === game.clubName
        ? (game.roster.find((player) => player.id === item.playerId) ?? marketState.pool.find((player) => player.id === item.playerId))
        : undefined
      const imprint = won ? styleImprintNotice(won) : ''
      ui.notice = item.club === game.clubName ? `你以 ${item.amount.toLocaleString()} 签下了 ${item.playerName}${imprint ? `；${imprint}` : ''}。` : item.club ? `${item.playerName} 被 ${item.club} 以 ${item.amount.toLocaleString()} 签下。` : `${item.playerName} 的竞拍流拍了。`
    } else if (item.club && ui.screen !== 'match') {
      // 竞拍落槌全服通告：没参与的人也能看到谁签下了谁。
      ui.notice = `全服通告：${item.club} 以 ${item.amount.toLocaleString()} 签下了 ${item.playerName}。`
    }
  }
}

function seasonIntroScope(): string {
  return isOnlineMode() && onlineState.user?.id ? `online:${onlineState.user.id}` : `local:${game.seed}`
}

/** 进入新赛季（刷新或跨季推进）时自动弹出一次图文新功能介绍；不向低赛季剧透，也不与启动/比赛界面冲突。 */
function maybeOpenSeasonIntro(): boolean {
  if (ui.bootGate || ui.accountOpen || ui.newGameOpen || ui.screen === 'match' || ui.screen === 'spectate') return false
  const intro = seasonIntroForGame(game)
  if (!intro) return false
  const scope = seasonIntroScope()
  if (!hasSeenSeasonIntro(intro.seasonIndex, scope)) {
    ui.seasonIntroSeason = intro.seasonIndex
    ui.seasonIntroSlide = 0
    markSeasonIntroSeen(intro.seasonIndex, scope)
    return true
  }
  return false
}

let lastTalentBatch = ''

function showTalentNews(): void {
  if (!game.talentNews?.length || ui.accountOpen || ui.newGameOpen || ui.screen === 'match' || ui.screen === 'spectate') return
  const key = 'fm_talent_news:' + seasonIntroScope()
  const ids = JSON.stringify(game.talentNews.map(n => n.id))
  if (lastTalentBatch === key + ids) return
  lastTalentBatch = key + ids
  let seen: string[] = []
  try {
    seen = JSON.parse(localStorage.getItem(key) ?? '[]')
    localStorage.setItem(key, ids)
  } catch {}
  const fresh = game.talentNews.filter(n => !Array.isArray(seen) || !seen.includes(n.id))
  if (fresh.length) {
    const names = fresh.map(n => n.player + '觉醒了「' + n.name + '」').join('、')
    ui.notice = '教练组报告 · ' + names + '。个人上限已提高，详情可查看本次变化。'
  }
}

const RETIRE_NOTICE_KEY = 'fm_world_retire_notice_v1'

function hasSeenRetirementNotice(seasonIndex: number, scope: string): boolean {
  try {
    return localStorage.getItem(RETIRE_NOTICE_KEY) === `${scope}:${seasonIndex}`
  } catch {
    return false
  }
}

function markRetirementNoticeSeen(seasonIndex: number, scope: string): void {
  try {
    localStorage.setItem(RETIRE_NOTICE_KEY, `${scope}:${seasonIndex}`)
  } catch {}
}

/** 新赛季开季第一天（含跨季或开季刷新进入）提示本赛季末退役球员，不可交易、外租或续约。 */
function maybeNotifySeasonRetirements(force = false): void {
  if (ui.bootGate || ui.accountOpen || ui.newGameOpen || ui.screen === 'match' || ui.screen === 'spectate') return
  const retiring = game.roster.filter((player) => isRetiringThisSeason(game, player))
  if (!retiring.length) return
  const seasonIndex = game.world?.seasonIndex ?? game.season.index
  const scope = seasonIntroScope()
  if (!force && hasSeenRetirementNotice(seasonIndex, scope)) return
  markRetirementNoticeSeen(seasonIndex, scope)
  const names = retiring.slice(0, 4).map((player) => player.name).join('、')
  const extra = retiring.length > 4 ? ` 等 ${retiring.length} 人` : ''
  const msg = `告别赛季通知：${names}${extra} 已宣布将在第 ${seasonIndex} 赛季末退役，本赛季内不可交易、外租或续约。`
  const canPrepend = !ui.notice
    || ui.notice.startsWith('第 ')
    || ui.notice.startsWith('全服已同步')
    || ui.notice.startsWith('已跳至新赛季')
    || ui.notice.startsWith('离线模式')
    || ui.notice === '新游戏已创建。'
  if (canPrepend) {
    ui.notice = ui.notice && !ui.notice.includes('告别赛季通知') && !ui.notice.startsWith('离线模式')
      ? `${ui.notice} ${msg}`
      : msg
  }
}

/** 首次进入当前版本时自动弹出一次更新说明；启动引导、选队、比赛或新赛季图文介绍打开期间暂缓弹出。 */
function maybeOpenChangelog(): boolean {
  if (ui.bootGate || ui.accountOpen || ui.newGameOpen || ui.seasonIntroSeason !== null || ui.screen === 'match' || ui.screen === 'spectate') return false
  if (!hasSeenLatestChangelog()) {
    ui.changelogOpen = true
    markChangelogSeen()
    return true
  }
  return false
}

function getAutoSubDraft(scope: AutoSubScope) {
  if (scope === 'match') {
    if (!ui.matchAutoSubsDraft && ui.matchEngine && game.activeMatch) {
      const side = game.activeMatch.context.homeAway
      ui.matchAutoSubsDraft = structuredClone(ui.matchEngine.getTeam(side).autoSubs ?? emptyAutoSubs())
    }
    return ui.matchAutoSubsDraft
  }
  if (!ui.autoSubsDraft) ui.autoSubsDraft = structuredClone(game.autoSubs ?? emptyAutoSubs())
  return ui.autoSubsDraft
}

function pruneLiveAutoSubDraft(): void {
  if (!ui.matchAutoSubsDraft || !ui.matchEngine || !game.activeMatch) return
  const side = game.activeMatch.context.homeAway
  const team = ui.matchEngine.getTeam(side)
  const onPitchIds = new Set(team.players.filter((p) => p.onPitch).map((p) => p.sourceId))
  const benchIds = new Set(ui.matchEngine.availableBench(side).map((p) => p.sourceId))
  ui.matchAutoSubsDraft.timed = ui.matchAutoSubsDraft.timed.filter(
    (r) => (!r.outId || onPitchIds.has(r.outId)) && (!r.inId || benchIds.has(r.inId)),
  )
  if (ui.matchAutoSubsDraft.conditionRules) {
    ui.matchAutoSubsDraft.conditionRules = ui.matchAutoSubsDraft.conditionRules.filter(
      (r) => r.targetKind !== 'player' || !r.targetValue || onPitchIds.has(r.targetValue),
    )
    for (const r of ui.matchAutoSubsDraft.conditionRules) {
      if (r.inId && !benchIds.has(r.inId)) delete r.inId
    }
    if (ui.matchAutoSubsDraft.conditionRules.length === 0) delete ui.matchAutoSubsDraft.conditionRules
  }
}

/** 开始一场友谊赛：切到比赛页并自动播放。 */
function openFriendly(result: { ok: boolean; error?: string }, options: { remoteSave?: boolean } = {}): void {
  if (!result.ok) {
    showNotice(result.error ?? '无法开始挑战')
    return
  }
  ui.screen = 'match'
  ui.matchEngine = restoreActiveEngine(game)
  ui.matchPlaying = true
  ui.coachPanel = false
  ui.matchAutoSubsDraft = null
  ui.completing = false
  if (options.remoteSave === false && isOnlineMode()) {
    game.ui = { screen: 'match' }
    if (!cacheOnlineGame(game)) ui.notice = SAVE_FAILURE_NOTICE
    else if (ui.notice === SAVE_FAILURE_NOTICE) ui.notice = ''
  } else {
    persist()
  }
  render()
}

function showNotice(text: string): void {
  ui.notice = text
  render()
}

function editBookPreset(id: number | null, keys: string[] = []): void {
  const preset = trainingBookPresets(game).find(item => item.id === id)
  const inventory = new Map((game.legendBooks ?? []).map(book => [`${book.id}:${book.tier}`, book.id]))
  ui.trainingBookPresetEditor = {
    id: preset?.id ?? null,
    name: preset?.name ?? '',
    bookIds: preset ? [...preset.bookIds] : keys.flatMap(key => { const id = inventory.get(key); return id ? [id] : [] }),
    tier: 'ALL',
  }
}

/** 每次打开新球员先回到档案，避免上一个人的筛选泄漏到新详情。 */
function openPlayerDetail(id: string): void {
  ui.detailPlayerId = id
  ui.playerDetailView = 'profile'
  ui.playerCompareId = null
  ui.playerCompareTab = 'overview'
  ui.playerPerformancePeriod = 'season'
  ui.playerPerformanceCompetition = 'all'
  if (isOnlineMode() && !youthScoutBriefFor(game.youth, id)) void fetchPlayerCareerOnline(id)
}

function go(screen: Screen): void {
  stopReplay()
  if (screen === 'match' && !game.activeMatch) {
    showNotice('当前没有进行中的比赛。')
    return
  }
  if (ui.screen === 'spectate' && screen !== 'spectate') leaveSpectate({ refresh: false })
  stopTimer()
  ui.matchPlaying = false
  ui.coachPanel = false
  ui.matchAutoSubsDraft = null
  ui.changelogOpen = false
  ui.seasonIntroSeason = null
  ui.supportOpen = false
  ui.mobileNavOpen = false
  ui.detailPlayerId = null
  ui.lineupSlot = null
  if (ui.screen === 'events' && screen !== 'events') {
    leavePitchCardsScreen(commitOfflineTransaction)
  }
  ui.screen = screen
  if ((screen === 'youth' || screen === 'shop') && !isOnlineMode() && !sharedActionUnavailable()) settleYouth(game, Date.now())
  if (screen === 'home') ui.newsDivision = null
  if (screen === 'season') ui.seasonRound = null
  if (screen === 'review') {
    ui.reviewId = null
    ui.reviewAutoOpen = false
  }
  if (screen === 'world' || screen === 'cups') void refreshPublicWorld()
  if (screen === 'cups') ensureSpectateList(true)
  if (screen === 'world' && ui.worldClubId) loadClubRoster(ui.worldClubId)
  if (screen === 'challenge') void loadChallengeOpponents(true)
  if (screen === 'events' && isOnlineMode()) {
    if (isSeasonEventModeEnabled('classic', game.season.index)) {
      void fetchClassicView().catch(() => {}).finally(() => { if (ui.screen === 'events') render() })
    }
    if (isSeasonEventModeEnabled('pitch_cards', game.season.index) || ui.pitchCardsPracticeOpen) {
      void refreshPitchCardsLeaderboard().catch(() => {}).finally(() => { if (ui.screen === 'events') render() })
    }
  }
  if (screen === 'transfer') {
    ui.scoutReportPage = 0
    ui.scoutExpeditionPage = 0
    if ((ui.transferTab === 'ai' || ui.transferTab === 'radar') && isOnlineMode()) void refreshAITransferMarket()
  }
  if (screen === 'lineup') {
    ui.lineupDraft = structuredClone(game.lineup)
    ui.autoSubsDraft = structuredClone(game.autoSubs ?? emptyAutoSubs())
  }
  if (screen === 'match') {
    ui.matchEngine = restoreActiveEngine(game)
    ui.matchPlaying = !!ui.matchEngine && !ui.matchEngine.state.finished && !game.activeMatch?.context.isLeague && !game.activeMatch?.preplayed
    ui.completing = false
  }
  persist()
  render()
}

function renderScreen(): string {
  switch (ui.screen) {
    case 'youth':
      return renderYouth()
    case 'club':
      return renderClub()
    case 'achievements':
      return renderAchievements()
    case 'shop':
      return renderShop()
    case 'transfer':
      return renderTransfer()
    case 'home':
      return renderHome()
    case 'guide':
      return renderPlayerGuide()
    case 'academy':
      return renderAcademy()
    case 'inventory':
      return renderInventory()
    case 'training':
      return renderTraining()
    case 'lineup':
      return renderLineup()
    case 'season':
      return renderSeason()
    case 'cups':
      return renderSeasonCups(game, ui.seasonCupTab)
    case 'events':
      return renderSeasonEvents()
    case 'world':
      return renderWorld()
    case 'challenge':
      return renderChallenge()
    case 'review':
      return renderReview()
    case 'match':
      return renderMatch()
    case 'spectate':
      return renderSpectate()
  }
}

let lastPageKey = ''
let lastNotice = ''
let noticeTimer: number | null = null

/** 普通提示几秒后自动消失；令牌和存档失败要留到用户手动关闭。 */
function syncNoticeTimer(): void {
  if (ui.notice === lastNotice) return
  lastNotice = ui.notice
  if (noticeTimer !== null) window.clearTimeout(noticeTimer)
  noticeTimer = null
  if (!ui.notice || /令牌已复制|存档保存失败|正在提交青训操作|服务器正在确认/.test(ui.notice)) return
  noticeTimer = window.setTimeout(() => {
    ui.notice = ''
    render()
  }, 6000)
}

function renderNotice(): string {
  return ui.notice ? `<div class="toast" data-action="dismiss-notice" role="status">${icon('info', 15)}<span class="toast-text">${esc(ui.notice)}</span><span class="toast-close">${icon('close', 13)}</span></div>` : ''
}

let restoringGame = false
let pixelRequest = 0
let pixelSession: { id: string; close: () => void } | undefined

function render(): void {
  if (pixelSession && (ui.screen !== 'review' || ui.reviewId !== pixelSession.id || !pixelEnabled())) {
    pixelSession.close()
    pixelSession = undefined
    pixelRequest++
  }
  if (ui.bootGate) {
    pitchReveal.stop()
    morph(app, `${ui.accountOpen ? renderAccountOverlay() : renderBootGate()}${renderNotice()}`)
    syncNoticeTimer()
    mountTurnstile()
    return
  }
  // 服务器确认写入前锁住交互，避免其它操作用旧状态提交存档。
  showTalentNews()
  app.toggleAttribute('inert', trainingStartPending || cardActionPending)
  app.setAttribute('aria-busy', String(trainingStartPending || cardActionPending))
  if (ui.screen === 'lineup' && !ui.lineupDraft) ui.lineupDraft = structuredClone(game.lineup)
  if (ui.screen === 'lineup' && !ui.autoSubsDraft) ui.autoSubsDraft = structuredClone(game.autoSubs ?? emptyAutoSubs())
  const matchSelects = '#match-mentality, #match-out, #match-in'
  const youthSelects = '[data-youth-position], [data-youth-focus], #youth-recruit-position, [data-shop-youth-player]'
  const selections = new Map([...document.querySelectorAll<HTMLSelectElement>(matchSelects)].map(select => [select.id, select.value]))
  // 只保留尚未提交的选择；不要用上一次渲染的已保存值覆盖服务器更新。
  for (const select of document.querySelectorAll<HTMLSelectElement>(youthSelects)) {
    if (select.value !== select.querySelector<HTMLOptionElement>('option[selected]')?.value) selections.set(select.id, select.value)
  }
  const pageKey = `${ui.screen}|${ui.clubTab}|${ui.transferTab}|${ui.reviewId ?? ''}|${ui.trainingPlayerId ?? ''}`
  const pageChanged = pageKey !== lastPageKey
  if (pageChanged && (ui.screen === 'match' || ui.screen === 'spectate')) resetPitchView()
  morph(app, `
    <div class="app-shell">
      ${renderSidebar()}
      <div class="workspace">
        ${renderTopbar()}
        ${renderUpdateBanner()}
        ${renderRestartBanner()}
        ${renderMarketTicker()}
        ${ui.screen !== 'training' ? renderBatchProgressBar({ compactShell: true }) : ''}
        <main class="content ${ui.screen === 'lineup' ? 'wide' : ''}">${renderScreen()}</main>
        <footer class="footer">真实球星和俱乐部名称仅用于原型玩法测试；正式发行需取得相应授权。固定 PCG32 随机；同种子同输入可复现。<span class="muted"> · 构建 ${BUILD_ID}</span></footer>
      </div>
    </div>
    ${renderMobileNavSheet()}
    ${renderChatDrawer()}
    ${renderChatShareModal()}
    ${renderBestXIPosterOverlay()}
    ${renderChatAssistantModal()}
    ${renderDetailOverlay()}
    ${renderNegotiationOverlay()}
    ${renderClubOverlay()}
    ${renderAccountOverlay()}
    ${renderAutoStrategyOverlay()}
    ${renderBatchBookOverlay()}
    ${renderBatchGlobalBookOverlay()}
    ${renderTrainingBookPresetEditor()}
    ${renderBatchStartConfirm()}
    ${renderNewGameOverlay()}
    ${renderSeasonIntroOverlay()}
    ${renderChangelogOverlay()}
    ${renderSupportOverlay()}
    ${renderDialogModal()}
    ${renderNotice()}
  `)
  pitchReveal.sync()
  if (ui.screen === 'challenge') {
    const tabs = app.querySelector<HTMLElement>('.challenge-mode-tabs')
    const selected = tabs?.querySelector<HTMLElement>('.active')
    if (tabs && selected && tabs.scrollWidth > tabs.clientWidth) {
      const box = tabs.getBoundingClientRect(), active = selected.getBoundingClientRect()
      if (active.right > box.right || active.left < box.left) tabs.scrollLeft += active.left - box.left
    }
  }
  for (const select of document.querySelectorAll<HTMLSelectElement>(`${matchSelects}, ${youthSelects}`)) {
    const value = selections.get(select.id)
    if (value !== undefined && [...select.options].some((option) => option.value === value)) select.value = value
  }
  if (pageChanged) {
    lastPageKey = pageKey
    window.scrollTo(0, 0)
    document.querySelector<HTMLElement>('.side-nav .nav-item.active')?.scrollIntoView?.({ inline: 'center', block: 'nearest' })
  }
  syncNoticeTimer()
  syncTooltip()
  syncAutoTraining()
  syncBatchTraining()
  syncKickoffSnapshot()
  if (ui.screen === 'match' || ui.screen === 'spectate') {
    if (ui.screen === 'spectate') syncSpectateDanmaku(app)
    drawPitch()
    ensureTimer()
    if (ui.screen === 'match' && !game.activeMatch?.context.isLeague && !game.activeMatch?.preplayed && ui.matchEngine?.state.finished && !ui.matchPlaying && !pitchPlaybackPending() && !ui.completing) {
      window.setTimeout(() => completeMatch(), 0)
    }
  } else {
    stopTimer()
  }
  if (ui.screen === 'challenge') void loadChallengeOpponents()
  if (ui.screen === 'review') {
    scheduleReplay()
    // 联机联赛和赛季杯赛的战报可以 2D 重看，复盘明细按需拉取。
    const reviewRecord = reviewRecords().find((item) => item.id === ui.reviewId)
    ensureMatchRecordDetail(reviewRecord)
    ensureReplay2D(reviewRecord)
    drawReplay2D()
  } else {
    stopReplay()
    if (replay2d.id) resetReplay2D()
  }
  mountTurnstile()
}

/** vite.config.ts 在构建时注入的时间戳；开发模式下是启动时间。 */
const BUILD_ID = typeof __BUILD_ID__ === 'string' ? __BUILD_ID__ : 'dev'

type TurnstileApi = {
  render: (container: HTMLElement, options: Record<string, unknown>) => string
  reset: (widgetId?: string) => void
}

let turnstileLoader: Promise<TurnstileApi | null> | null = null

function loadTurnstile(): Promise<TurnstileApi | null> {
  const loaded = (window as unknown as { turnstile?: TurnstileApi }).turnstile
  if (loaded) return Promise.resolve(loaded)
  if (turnstileLoader) return turnstileLoader
  turnstileLoader = new Promise((resolve) => {
    const script = document.createElement('script')
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
    script.async = true
    script.onload = () => resolve((window as unknown as { turnstile?: TurnstileApi }).turnstile ?? null)
    script.onerror = () => resolve(null)
    document.head.appendChild(script)
  })
  return turnstileLoader
}

/** 插槽带 data-morph-skip，重绘不会打断验证；提交失败时 submitAccount 清空它以换取新 token。 */
function mountTurnstile(): void {
  if (!ui.accountOpen || ui.authMode !== 'register') return
  if (!publicConfig.turnstileSiteKey) return
  const slot = document.getElementById('turnstile-slot')
  if (!slot || slot.childElementCount > 0) return
  void loadTurnstile().then((api) => {
    if (!api || slot.childElementCount > 0) return
    api.render(slot, {
      sitekey: publicConfig.turnstileSiteKey,
      theme: currentTheme(),
      callback: (token: string) => { ui.turnstileToken = token },
      'expired-callback': () => { ui.turnstileToken = '' },
      'error-callback': () => { ui.turnstileToken = '' },
    })
  })
}

let autoExpandReviewId: string | null = null
const failedMatchRecords = new Set<string>()

function ensureMatchRecordDetail(record: GameState['matchHistory'][number] | undefined): void {
  if (!record?.detailDeferred || !isOnlineMode() || failedMatchRecords.has(record.id)) return
  const targetId = record.id
  void loadMatchRecordOnline(targetId).then((full) => {
    failedMatchRecords.delete(targetId)
    applyLoadedMatchRecords(game)
    if (ui.reviewId === targetId && autoExpandReviewId === targetId) {
      autoExpandReviewId = null
      replay.index = (full.commentary ?? full.keyEvents).length
    }
    if (ui.screen === 'review' && ui.reviewId === targetId) render()
  }).catch(() => {
    failedMatchRecords.add(targetId)
  })
}

let activeKickoffSnapshot: { startedAt: number; seed: number; state: unknown; manualUsed: boolean } | null = null

function syncKickoffSnapshot(): void {
  const active = game?.activeMatch
  if (!active || active.preplayed) return
  const stateClock = (active.engineState as { clock?: number } | undefined)?.clock
  if (!activeKickoffSnapshot || activeKickoffSnapshot.startedAt !== active.startedAt || activeKickoffSnapshot.seed !== active.context.seed) {
    if (typeof stateClock === 'number' && stateClock <= 0.05) {
      activeKickoffSnapshot = {
        startedAt: active.startedAt,
        seed: active.context.seed,
        state: structuredClone(active.engineState),
        manualUsed: (active.instructions?.length ?? 0) > 0,
      }
    } else {
      activeKickoffSnapshot = null
    }
    return
  }
  if ((active.instructions?.length ?? 0) > 0) activeKickoffSnapshot.manualUsed = true
}

function maybeCacheFinishedReplay(record: { id: string; seed: number; durationSeconds?: number; hasReplay?: boolean }, previous?: GameState['activeMatch']): void {
  if (record.hasReplay || !activeKickoffSnapshot || activeKickoffSnapshot.seed !== record.seed) return
  if (activeKickoffSnapshot.manualUsed || (previous?.instructions?.length ?? 0) > 0) return
  cacheLocalReplay2D(record.id, activeKickoffSnapshot.state, record.durationSeconds)
}

function openFinishedLeague(previous: NonNullable<GameState['activeMatch']>): void {
  const record = previous.preplayed && previous.context.mode === 'cup'
    ? game.challengeHistory.find(item => (previous.liveJobId && item.id === previous.liveJobId) || item.cupFixtureId === previous.context.cupFixtureId)
    : game.matchHistory.find(item =>
      (previous.liveJobId && item.id === previous.liveJobId)
      || (item.round === previous.context.round && (item.seasonIndex === game.season.index || (item.seasonIndex === undefined && game.season.index === 1))),
    )
  if (ui.screen !== 'match') return
  // 直播已经结束但战报还没到（极端情况下公布晚了）：别停在空的比赛页，回首页等公布。
  if (!record) {
    if (previous.preplayed) { ui.screen = 'home'; ui.matchEngine = null; ui.coachPanel = false }
    return
  }
  maybeCacheFinishedReplay(record, previous)
  resetReplay(record.id)
  if (record.detailDeferred) autoExpandReviewId = record.id
  replay.index = (record.commentary ?? record.keyEvents).length
  ui.reviewId = record.id
  ui.reviewAutoOpen = true
  ui.screen = 'review'
  ui.matchEngine = null
  ui.coachPanel = false
  ui.notice = previous.context.mode === 'cup' ? '杯赛比赛已结束。' : '联赛比赛已结束。'
}

let lastOnlineCacheAt = 0

/** 新来的报价弹一条提示（转会页“收到的报价”里回复，4 个游戏日内不回复算拒绝）。 */
function announceNewOffers(before: ReadonlySet<string>): void {
  const fresh = (game.transferOffers ?? []).filter((offer) => offer.status === 'pending' && !before.has(offer.id))
  if (!fresh.length) return
  const offer = fresh[0]
  ui.notice = `${offer.clubName} 出价 ${offer.amount.toLocaleString()} 求购 ${offer.playerName}（身价 ${offer.value.toLocaleString()}），到转会页「收到的报价」里回复，现实 24 小时内有效。`
}

const pendingOfferIds = (): Set<string> => new Set((game.transferOffers ?? []).filter((offer) => offer.status === 'pending').map((offer) => offer.id))

function preserveBatchProgress(next: GameState): void {
  preserveBatchTrainingProgress(game, next, ui.batchRun)
}

function applyOnlineGame(next: GameState, notice?: string): void {
  applyLoadedCupSeason(next)
  applyLoadedMatchRecords(next)
  const firstLoad = ui.bootGate
  const offersBefore = firstLoad ? new Set<string>() : pendingOfferIds()
  const previous = game?.activeMatch
  const wasMatch = ui.screen === 'match'
  const noticeBefore = ui.notice
  const clubChanged = firstLoad || next.clubName !== game.clubName || next.season.index !== game.season.index
  if (!clubChanged) preserveBatchProgress(next)
  const preservedMatch = (!firstLoad && !clubChanged)
    ? preserveLocalActiveMatch(previous, next, wasMatch ? ui.matchEngine : null)
    : { keepEngine: false }
  if (clubChanged) {
    clearBatchState(true)
    ui.recycleSelectedIds = []
    ui.recycleConfirm = false
    ui.trainingPointSpend = 0
    ui.shirtNumberDraft = {}
    ui.shopYouthPlayerIds = {}
    ui.shopBreakthroughPlayerIds = {}
  } else if (Object.keys(ui.shirtNumberDraft).length) {
    const previousNumbers = new Map(game.roster.map(player => [player.id, player.number]))
    const unchanged = new Set(next.roster.filter(player => previousNumbers.get(player.id) === player.number).map(player => player.id))
    for (const id of Object.keys(ui.shirtNumberDraft)) if (!unchanged.has(id)) delete ui.shirtNumberDraft[id]
  }
  if (ui.trainingPointSpend > (next.trainingPoints ?? 0)) ui.trainingPointSpend = 0
  setGame(next)
  if (firstLoad) {
    restoreSavedScreen()
    ui.bootGate = false
  } else announceNewOffers(offersBefore)
  // 联机缓存与离线进度分开；推送频繁，直播/观战期间延后到空闲时段写入，避免每 10 秒同步 JSON.stringify 卡顿动画。
  const stamp = Date.now()
  const watchingLive = !firstLoad && !clubChanged && (ui.screen === 'match' || ui.screen === 'spectate')
  if (clubChanged || (!watchingLive && stamp - lastOnlineCacheAt > 10_000)) {
    lastOnlineCacheAt = stamp
    cacheOnlineGame(next)
  } else if (watchingLive && stamp - lastOnlineCacheAt > 60_000) {
    lastOnlineCacheAt = stamp
    const ric = (window as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number }).requestIdleCallback
    if (typeof ric === 'function') ric(() => cacheOnlineGame(game), { timeout: 5_000 })
    else window.setTimeout(() => cacheOnlineGame(game), 500)
  }
  upgradeLegacySignatures(game)
  ensureCards(game)
  upgradeNames(game)
  upgradeStarTraits(game)
  upgradeBurstAttr(game)
  if (wasMatch && game.activeMatch) {
    if (!preservedMatch.keepEngine) ui.matchEngine = restoreActiveEngine(game)
  } else if ((previous?.context.isLeague || previous?.preplayed) && !game.activeMatch) openFinishedLeague(previous!)
  if (notice) ui.notice = notice
  maybeOpenSeasonIntro()
  maybeOpenChangelog()
  maybeNotifySeasonRetirements()
  const quietLive = !firstLoad && !clubChanged && !notice && ui.notice === noticeBefore && !onlineState.restartNotice && !onlineState.updateAvailable
  if ((wasMatch && preservedMatch.keepEngine && quietLive) || (ui.screen === 'spectate' && quietLive)) {
    refreshLiveMatchView()
  } else {
    render()
  }
  if (firstLoad) window.setTimeout(() => resumeSpectate(), 0)
  if (clubChanged && isOnlineMode()) void recoverStoredBatchSettlement()
  if (ui.screen === 'challenge' && clubChanged) void loadChallengeOpponents(true)
  if (clubChanged) {
    const viewed = ui.clubViewId ?? (ui.screen === 'world' ? ui.worldClubId : null)
    if (viewed) loadClubRoster(viewed)
  }
  if ((ui.screen === 'world' || ui.screen === 'cups') && !publicWorld) void refreshPublicWorld()
}

async function submitAccount(): Promise<void> {
  if (ui.accountBusy) return
  const username = (document.getElementById('account-username') as HTMLInputElement | null)?.value.trim() ?? ''
  const password = (document.getElementById('account-password') as HTMLInputElement | null)?.value ?? ''
  const inviteCode = (document.getElementById('account-invite') as HTMLInputElement | null)?.value.trim() ?? ''
  const clubId = ui.registrationClubId || (document.getElementById('account-club') as HTMLSelectElement | null)?.value || ''
  const failValidation = (message: string) => {
    ui.accountAuthError = message
    ui.notice = message
    render()
  }
  if (!username || !password) {
    failValidation('请填写用户名和密码。')
    return
  }
  if (ui.authMode === 'register') {
    const mode = publicConfig.registration
    if (mode === 'closed') {
      failValidation('本服务器已关闭注册。')
      return
    }
    if (mode === 'unknown') {
      failValidation('服务器不可达，无法注册新账号。')
      return
    }
    if (mode === 'invite' && !inviteCode) {
      failValidation('请填写邀请码。')
      return
    }
    if (publicConfig.turnstileSiteKey && !ui.turnstileToken) {
      failValidation('请先完成人机验证。')
      return
    }
    if (!clubId) {
      failValidation('请先选择要执教的球队；注册后不能更换。')
      return
    }
    ui.registrationClubId = clubId
  }
  ui.accountAuthError = ''
  ui.accountBusy = true
  try {
    render()
    if (ui.authMode === 'register') {
      const data = await registerOnline(username, password, { inviteCode, turnstileToken: ui.turnstileToken, clubId })
      ui.accountOpen = false
      ui.accountAuthError = ''
      ui.turnstileToken = ''
      ui.registrationClubId = ''
      ui.recycleSelectedIds = []
      ui.recycleConfirm = false
      ui.trainingPointSpend = 0
      applyOnlineGame(data.game, `已注册并接管 ${data.game.clubName}，注册后不能换队。`)
      return
    }
    const data = await loginOnline(username, password)
    ui.accountOpen = false
    ui.accountAuthError = ''
    ui.recycleSelectedIds = []
    ui.recycleConfirm = false
    ui.trainingPointSpend = 0
    applyOnlineGame(data.game, `已登录 ${data.user.username}，存档已同步。`)
  } catch (error) {
    /* Turnstile token 一次性有效，失败后清空插槽，render() 会重新挂载控件取新 token。 */
    ui.turnstileToken = ''
    document.getElementById('turnstile-slot')?.replaceChildren()
    const message = error instanceof Error ? error.message : '登录失败'
    ui.accountAuthError = message
    ui.notice = message
    if (ui.authMode === 'register' && /(?:执教|找不到|刷新列表)/.test(message)) {
      void refreshRegistrationClubs().catch(() => {})
    }
  } finally {
    ui.accountBusy = false
    render()
  }
}

async function submitAccountCredentials(): Promise<void> {
  if (ui.accountEditBusy) return
  if (!isOnlineMode()) {
    ui.accountEditError = '当前未登录联机账号。'
    render()
    return
  }
  const currentPassword = (document.getElementById('account-current-password') as HTMLInputElement | null)?.value ?? ''
  const newUsername = (document.getElementById('account-new-username') as HTMLInputElement | null)?.value.trim() ?? ''
  const newPassword = (document.getElementById('account-new-password') as HTMLInputElement | null)?.value ?? ''
  const confirmPassword = (document.getElementById('account-confirm-password') as HTMLInputElement | null)?.value ?? ''
  if (!currentPassword) {
    ui.accountEditError = '请输入当前密码。'
    render()
    return
  }
  const wantsUsername = newUsername.length > 0 && newUsername !== (onlineState.user?.username ?? '')
  const wantsPassword = newPassword.length > 0 || confirmPassword.length > 0
  if (!wantsUsername && !wantsPassword) {
    ui.accountEditError = '请输入新的用户名或新密码。'
    render()
    return
  }
  if (wantsUsername && !/^[\p{L}\p{N}_-]{2,24}$/u.test(newUsername)) {
    ui.accountEditError = '用户名需为 2-24 位字母、数字、中文、_ 或 -。'
    render()
    return
  }
  if (wantsPassword) {
    if (newPassword.length < 6) {
      ui.accountEditError = '新密码至少 6 位。'
      render()
      return
    }
    if (newPassword.length > 128) {
      ui.accountEditError = '新密码不能超过 128 位。'
      render()
      return
    }
    if (newPassword !== confirmPassword) {
      ui.accountEditError = '两次输入的新密码不一致。'
      render()
      return
    }
    if (newPassword === currentPassword) {
      ui.accountEditError = '新密码不能与当前密码相同。'
      render()
      return
    }
  }
  ui.accountEditBusy = true
  ui.accountEditError = ''
  render()
  try {
    const data = await updateAccountCredentialsOnline({
      currentPassword,
      ...(wantsUsername ? { username: newUsername } : {}),
      ...(wantsPassword ? { newPassword } : {}),
    })
    ui.accountEditNonce++
    ui.accountEditError = ''
    ui.notice = data.usernameChanged && data.passwordChanged
      ? `账号已修改为 ${data.user.username}，密码已更新（其他设备需重新登录）。`
      : data.usernameChanged
        ? `用户名已修改为 ${data.user.username}。`
        : '密码已修改，其他设备的登录已失效。'
  } catch (error) {
    ui.accountEditError = error instanceof Error ? error.message : '修改失败，请重试'
  } finally {
    ui.accountEditBusy = false
    render()
  }
}

/**
 * 启动页：每次打开页面都先问一次「登录 / 离线」。
 * 不写进存档，也不记住选择——刷新页面会再问。
 */
function renderBootGate(): string {
  const bootBgImg = `<img class="boot-gate-bg" src="${esc(assetUrl('assets/banners/bg-welcome-mode.webp'))}" alt="" aria-hidden="true">`
  if (restoringGame) return `<div class="overlay boot-gate">${bootBgImg}<div class="modal boot-modal" role="status"><h1>正在读取联机存档…</h1><p class="hint">正在向服务器获取最新进度。</p></div></div>`
  const online = hasOnlineSession()
  const name = onlineState.user ? esc(onlineState.user.username) : ''
  const light = isLightTheme()
  return `<div class="overlay boot-gate">${bootBgImg}
    <div class="modal boot-modal" data-stop="true" role="dialog" aria-modal="true" aria-label="选择游戏模式">
      <div class="boot-head">
        <div class="kicker">FM 世界</div>
        <button type="button" class="btn ghost small" data-action="theme-toggle" title="${light ? '切换到深色模式' : '切换到浅色模式'}">${icon(light ? 'moon' : 'sun', 14)}<span>${light ? '深色模式' : '浅色模式'}</span></button>
      </div>
      <h1>选择游戏模式</h1>
      <p class="hint">登录后进入全服共享世界：所有账号看到同一批球队、同一个赛季、同一个日期。</p>
      <p class="hint">离线模式只玩这台设备上的本地存档，时间和赛季都按本地时间自己走。</p>
      <div class="btn-row">
        <button class="btn primary" data-action="boot-online">${online ? (name ? `继续联机（${name}）` : '继续联机') : '登录 / 注册'}</button>
        <button class="btn ghost" data-action="boot-offline">离线模式</button>
      </div>
      <p class="hint">${online ? '离线模式下本次不连接服务器，令牌会保留，下次打开还会再问。' : '离线存档只保存在这个浏览器里，换设备不会同步。'}</p>
    </div>
  </div>`
}

function scrollChatToBottom(force = false): void {
  const el = document.getElementById('chat-messages')
  if (!el) return
  const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 72
  if (force || nearBottom) el.scrollTop = el.scrollHeight
}

function openChatWithShare(share: NonNullable<typeof ui.chatPendingShare>): void {
  ui.chatPendingShare = share
  ui.chatOpen = true
  ui.chatError = ''
  if (isOnlineMode()) {
    markChatSeen()
    if (!chatState.messages.length) void refreshChatOnline()
  }
  render()
  scrollChatToBottom(true)
  if (!window.matchMedia?.('(pointer: coarse)').matches) {
    ;(document.getElementById('chat-input') as HTMLInputElement | null)?.focus()
  }
}

function shareGoalFromRecord(rec: MatchRecord, goalIndex: number): void {
  const goal = rec.goalDetails?.[goalIndex]
  if (!goal) return
  const minute = displayClock(goal.clock, rec.durationSeconds ?? 600)
  openChatWithShare({
    kind: 'goal',
    recordId: rec.id,
    goalIndex,
    label: `${minute} ${goal.playerName} · ${rec.homeName} ${rec.score.home}:${rec.score.away} ${rec.awayName}`,
  })
}

function dailyBestXISourceByTier(tier: TierId): { best: TierDailyBestXI; resolveClub: (entry: DailyBestXIEntry) => ReturnType<typeof resolveBestXIEntryClub> } | null {
  const snapshot = isOnlineMode() ? publicWorld : null
  const best = snapshot?.dailyBestXI?.[tier] ?? game.world?.dailyBestXI?.[tier]
  if (!best || best.players.length === 0) return null
  return {
    best,
    resolveClub: (entry) => resolveBestXIEntryClub(entry, game.world, snapshot),
  }
}

function defaultDailyBestXITier(): TierId | null {
  const snapshot = isOnlineMode() ? publicWorld : null
  const set = snapshot?.dailyBestXI ?? game.world?.dailyBestXI
  if (!set) return null
  const ownTier = game.season.tier
  if (ownTier && set[ownTier]?.players?.length) return ownTier
  return WORLD_TIERS.find((tier) => (set[tier]?.players?.length ?? 0) > 0) ?? null
}

function dailyBestXISourceFromAction(el: HTMLElement): { source: BestXIShareSource; resolveClub: (entry: DailyBestXIEntry) => ReturnType<typeof resolveBestXIEntryClub>; sharerNote?: string } | null {
  const msgId = el.dataset.msgId
  if (msgId) {
    const msg = chatState.messages.find((m) => m.id === msgId)
    if (msg?.share?.kind !== 'best-xi') return null
    const shared = msg.share
    const ownClubId = isOnlineMode() ? publicWorld?.ownClubId : null
    const ownSquadKey = game.world?.clubs.find((c) => c.id === PLAYER_TEAM_ID)?.squadKey
    return {
      source: shared,
      resolveClub: (entry) => {
        if (game.world) return resolveBestXIEntryClub(entry, game.world, isOnlineMode() ? publicWorld : null)
        const isOwn = entry.clubId === PLAYER_TEAM_ID || (!!ownClubId && entry.clubId === ownClubId) || (!!ownSquadKey && entry.clubId === ownSquadKey)
        return {
          displayClubId: isOwn ? PLAYER_TEAM_ID : entry.clubId,
          clubName: isOwn ? game.clubName : entry.clubName,
          clubColor: entry.clubColor,
          isOwn,
        }
      },
      sharerNote: `由 @${msg.username}（${msg.clubName}）分享`,
    }
  }
  const rawTier = el.dataset.tier
  const tier: TierId | null = (rawTier === 'champions' || rawTier === 'division1' || rawTier === 'division2')
    ? rawTier
    : defaultDailyBestXITier()
  if (!tier) return null
  const found = dailyBestXISourceByTier(tier)
  if (!found) return null
  return { source: found.best, resolveClub: found.resolveClub }
}

async function copyTextWithFeedback(text: string, okMsg: string, failMsg = '当前浏览器不支持剪贴板写入，可点击「生成分享图」保存。'): Promise<void> {
  let copied = false
  if (navigator.clipboard?.writeText) {
    try { await navigator.clipboard.writeText(text); copied = true } catch { /* ignore */ }
  }
  if (!copied && typeof document !== 'undefined') {
    try {
      const ta = document.createElement('textarea')
      ta.value = text
      ta.style.position = 'fixed'
      ta.style.opacity = '0'
      document.body.appendChild(ta)
      ta.select()
      copied = document.execCommand('copy')
      ta.remove()
    } catch { /* ignore */ }
  }
  showNotice(copied ? okMsg : failMsg)
}

function buildLineupFromSharedTactics(shared: ChatSharedTactics): Lineup {
  const baseLineup = ui.lineupDraft ?? game.lineup
  const slotRoles: Record<string, RoleId> = {}
  for (const slot of shared.slots) slotRoles[slot.slotId] = slot.roleId
  const imported = applyTacticStructureToRoster(game.roster, baseLineup, {
    formationId: shared.formationId,
    tacticalStyle: shared.styleId,
    tacticalInstructions: cloneInstructions(shared.instructions),
    tactics: { ...shared.tactics },
    ...(shared.customPositions ? { customPositions: structuredClone(shared.customPositions) } : {}),
    slotRoles,
  })
  imported.matchPlan = shared.matchPlanId
  return imported
}

function uniqueImportedPresetName(lineup: Lineup, rawBase: string): string {
  const cleaned = rawBase.trim().slice(0, 16) || '导入战术'
  if (!presetNameError(lineup, cleaned)) return cleaned
  for (let i = 2; i <= 99; i++) {
    const suffix = ` ${i}`
    const candidate = `${cleaned.slice(0, 20 - suffix.length)}${suffix}`
    if (!presetNameError(lineup, candidate)) return candidate
  }
  return cleaned
}

let chatMentionTimer: ReturnType<typeof setTimeout> | undefined
let chatMentionRequest: AbortController | undefined
let lastMentionedClub: string | undefined

function setChatMentionQuery(query: string | null): void {
  if (query === ui.chatMentionQuery) return
  ui.chatMentionQuery = query
  chatState.mentionClubs = []
  chatMentionRequest?.abort()
  clearTimeout(chatMentionTimer)
  render()
  if (query === null) return
  const req = new AbortController()
  chatMentionRequest = req
  chatMentionTimer = setTimeout(async () => {
    try {
      const clubs = await searchChatMentionsOnline(query, req.signal)
      if (!req.signal.aborted && ui.chatOpen && ui.chatMentionQuery === query) {
        chatState.mentionClubs = clubs
        render()
      }
    } catch { /* Recent speakers can still be mentioned if search is unavailable. */ }
  }, 170)
}

function activeChatMentionDraft(input: HTMLInputElement) {
  if (!/[@＠]/u.test(input.value)) return null
  const names = [
    CHAT_ASSISTANT_NAME,
    ...(lastMentionedClub ? [lastMentionedClub] : []),
    ...chatState.mentionClubs,
    ...chatState.messages.map(message => message.clubName),
    ...(publicWorld?.clubs.filter(club => club.managed).map(club => club.name) ?? []),
  ]
  return chatMentionDraft(input.value, input.selectionStart ?? input.value.length, names)
}

function insertChatMention(clubName?: string): void {
  const input = document.getElementById('chat-input') as HTMLInputElement | null
  if (!input || input.disabled || (clubName !== undefined && !isChatClubMentionName(clubName))) return
  const start = input.selectionStart ?? input.value.length
  const token = activeChatMentionDraft(input)
  const from = token?.start ?? start
  const to = token?.end ?? input.selectionEnd ?? start
  const prefix = !token && from > 0 && !/\s/u.test(input.value[from - 1]) ? ' ' : ''
  const value = `${prefix}@${clubName ? `${clubName} ` : ''}`
  if (input.value.length + value.length - (to - from) > input.maxLength) return
  input.setRangeText(value, from, to, 'end')
  lastMentionedClub = clubName
  setChatMentionQuery(clubName ? null : '')
  input.focus()
}

async function submitChat(): Promise<void> {
  if (chatState.sending) return
  if (!isOnlineMode()) {
    ui.chatError = '请先登录联机账号后再发送消息。'
    render()
    return
  }
  const input = document.getElementById('chat-input') as HTMLInputElement | null
  const text = input?.value.trim() ?? ''
  const pending = ui.chatPendingShare
  if (!text && !pending) return
  const reqShare: ChatShareRequest | undefined = pending
    ? (() => {
        const { label: _label, ...rest } = pending
        return rest
      })()
    : undefined
  ui.chatError = ''
  ui.chatNotice = ''
  setChatMentionQuery(null)
  render()
  try {
    const result = await sendChatOnline(text, reqShare)
    ui.chatNotice = result.assistantNotice ?? ''
    ui.chatPendingShare = null
    const after = document.getElementById('chat-input') as HTMLInputElement | null
    if (after) after.value = ''
    markChatSeen()
    render()
    scrollChatToBottom(true)
    ;(document.getElementById('chat-input') as HTMLInputElement | null)?.focus()
  } catch (error) {
    ui.chatError = error instanceof Error ? error.message : '发送失败'
    render()
    ;(document.getElementById('chat-input') as HTMLInputElement | null)?.focus()
  }
}

let lastOnlineBannerSig = ''

function bootOnline(): void {
  setRemoteGameHandler((next, notice) => applyOnlineGame(next, notice))
  subscribeOnline(() => {
    const sig = `${onlineState.status}|${onlineState.connected ? 1 : 0}|${onlineState.error}|${onlineState.updateAvailable ? 1 : 0}|${onlineState.restartNotice?.restartAt ?? ''}|${onlineState.restartNotice?.reason ?? ''}|${onlineState.user?.username ?? ''}`
    const statusChanged = sig !== lastOnlineBannerSig
    lastOnlineBannerSig = sig
    if (!statusChanged && !ui.bootGate && !ui.accountOpen && (ui.screen === 'match' || ui.screen === 'spectate')) return
    render()
  })
  subscribeMarket((previous, previousLog) => announceMarket(previous, previousLog))
  subscribeChat((event) => {
    if (ui.chatOpen) {
      const box = document.getElementById('chat-messages')
      const stick = !box || box.scrollHeight - box.scrollTop - box.clientHeight < 72 || event.added?.accountId === onlineState.user?.id
      markChatSeen()
      render()
      if (stick) scrollChatToBottom(true)
    } else if ((ui.screen === 'match' || ui.screen === 'spectate') && syncChatUnreadBadge(app)) {
      return
    } else {
      render()
    }
  })
  void loadPublicConfig().then(() => render())
}

/** 启动页选了「登录 / 继续联机」才去连服务器；离线模式完全不建立在线会话。 */
async function joinOnline(): Promise<void> {
  restoringGame = true
  ui.notice = ''
  render()
  try {
    const remote = await initOnline()
    if (remote) applyOnlineGame(remote, '已从服务器载入最新存档。')
    else {
      ui.notice = onlineState.error || '未能读取联机存档，请重试。'
      ui.accountOpen = !hasOnlineSession()
    }
  } finally {
    restoringGame = false
    if (ui.bootGate) render()
  }
}

function scheduleReplay(): void {
  if (!replay.playing || replay.timer !== null) return
  const record = reviewRecords().find((item) => item.id === ui.reviewId)
  if (!record) { stopReplay(); return }
  const entries = record.commentary ?? record.keyEvents
  if (replay.index >= entries.length) { stopReplay(); return }
  const previous = replay.index ? displayClock(entries[replay.index - 1].clock, record.durationSeconds ?? 600) : 0
  const delay = Math.max(250, Math.min(3000, Math.max(0, displayClock(entries[replay.index].clock, record.durationSeconds ?? 600) - previous) * 100)) / replay.speed
  replay.timer = window.setTimeout(() => {
    replay.timer = null
    if (!replay.playing || ui.screen !== 'review' || ui.reviewId !== record.id) return
    replay.index++
    if (replay.index >= entries.length) stopReplay()
    render()
  }, delay)
}

function ensureTimer(): void {
  // 新引擎由球场的画面循环按帧推进（pes-pitch.ts），不用这个按步计时的定时器
  if (ui.screen !== 'match' || !ui.matchPlaying || !ui.matchEngine || !game.activeMatch || game.activeMatch.context.isLeague || isPesEngine(ui.matchEngine)) {
    stopTimer()
    return
  }
  if (ui.matchTimer !== null) return
  // 每一步等的时间不同，所以不用固定间隔；下一次在 tickMatch 之后的 render 里排上。
  ui.matchTimer = window.setTimeout(() => {
    ui.matchTimer = null
    tickMatch()
  }, ui.matchStepMs)
}

function stopTimer(): void {
  if (ui.matchTimer !== null) {
    window.clearTimeout(ui.matchTimer)
    ui.matchTimer = null
  }
}

function tickMatch(): void {
  const engine = ui.matchEngine
  if (!engine || !game.activeMatch || !ui.matchPlaying) return
  if (engine.state.finished) {
    drawPitch()
    if (pitchPlaybackPending()) {
      ui.matchTimer = window.setTimeout(() => { ui.matchTimer = null; tickMatch() }, 16)
      return
    }
    completeMatch()
    return
  }
  const logLength = engine.state.log.length
  const clockBefore = engine.state.clock
  engine.step()
  ui.matchStepMs = friendlyStepMs(engine.state.clock - clockBefore, ui.matchSpeed)
  if (engine.state.step % 5 === 0 || engine.state.log.slice(logLength).some((entry) => entry.injury)) syncActiveEngine(game, engine)
  // 终场也先让最后一个动作播完；下一次 tick 再结算并进入赛后页。
  render()
}

function completeMatch(): void {
  if (ui.completing || !ui.matchEngine) return
  ui.completing = true
  stopTimer()
  ui.matchPlaying = false
  const engine = ui.matchEngine
  const previousActive = game.activeMatch
  const record = finishMatch(game, engine, Date.now(), false)
  ui.coachPanel = false
  ui.matchAutoSubsDraft = null
  if (record) {
    ui.matchEngine = null
    maybeCacheFinishedReplay(record, previousActive)
    if (!returnToChallengeAfterWin(ui, record)) {
      resetReplay(record.id)
      replay.index = (record.commentary ?? record.keyEvents).length
      ui.reviewId = record.id
      ui.reviewAutoOpen = true
      ui.screen = 'review'
      ui.notice = '比赛结束，赛后复盘已就绪。'
    }
  } else {
    ui.notice = '比赛尚未结束，无法记录。'
    ui.screen = 'match'
  }
  ui.completing = false
  persist(record ? 0 : undefined)
  render()
}

function openTraining(playerId: string): void {
  if (ui.trainingPlayerId !== playerId) ui.trainingPointSpend = 0
  ui.trainingPlayerId = playerId
  ui.trainingTeammateIds = []
  ui.trainingEventReplacements = {}
  ui.trainingBookIds = trainingBookLoadout(game, playerId)
  ui.trainingKind = 'drill'
  ui.trainingAttr = 'passing'
  ui.coachPanel = false
  ui.screen = 'training'
  ui.detailPlayerId = null
  stopTimer()
  if (isOnlineMode()) {
    game.ui = { screen: ui.screen }
    cacheOnlineGame(game)
  } else {
    persist()
  }
  render()
}

let penaltyStageOpening = false
let trainingStartPending = false
let cardActionPending = false
let onlineSessionRequested = false
let recyclePreviewSnapshot = ''
let recyclePreviewRevision: number | null = null
let lastScoutRefreshAttempt = 0
let scoutRefreshPending = false

/** 联机回收和扣点必须等待服务器；明确选择离线模式才允许离线使用缓存存档。 */
function sharedActionUnavailable(): boolean {
  return !!game.shared && (onlineSessionRequested || !!onlineState.user) && !isOnlineMode()
}

/** 离线事务只写一次存档；无法落盘时撤销内存改动，不能显示成功。 */
/** 球衣工坊取色器松手后提交颜色（拖动过程中只做本地预览）。 */
async function commitKitColor(field: 'kitPatternColor' | 'kitDecalColor' | 'kitTrimColor', value: string): Promise<void> {
  if (cardActionPending) return
  if (sharedActionUnavailable()) { showNotice('联机连接已断开，请先重新连接服务器'); return }
  const changes = { [field]: value }
  cardActionPending = true
  try {
    if (isOnlineMode()) await equipClubCosmeticsOnline(changes)
    else {
      const result = commitOfflineTransaction(() => equipClubCosmetics(game, changes))
      if (!result.ok) throw new Error(result.error)
    }
    ui.notice = '球衣配色已更新。'
  } catch (error) {
    ui.notice = error instanceof Error ? error.message : '配色保存失败，请刷新检查'
  } finally {
    clearKitColorDraft()
    cardActionPending = false
    render()
  }
}

function commitOfflineTransaction<T extends { ok: boolean; error?: string }>(action: () => T): T | { ok: false; error: string } {
  const before = structuredClone(game)
  try {
    const result = action()
    if (!result.ok) { setGame(before); return result }
    if (saveGame(game)) return result
    setGame(before)
    return { ok: false, error: '存档保存失败，操作已撤销；请先检查浏览器存储空间。' }
  } catch (error) {
    setGame(before)
    throw error
  }
}

const TRAINING_CONFIRM_NOTICE = '服务器正在确认培养，请稍候…'

async function beginTraining(playerId: string): Promise<{ ok: boolean; error?: string }> {
  if (trainingStartPending) return { ok: false, error: '正在开始培养，请稍候' }
  if (batchAsyncBusy) return { ok: false, error: '批量培养正在同步服务器，请稍候' }
  if (sharedActionUnavailable()) return { ok: false, error: '联机连接已断开，请先重新连接服务器' }
  const points = ui.trainingPointSpend
  const player = game.roster.find((item) => item.id === playerId)
  const books = player ? filterTrainingBookIds(player, ui.trainingBookIds) : [...ui.trainingBookIds]
  if (books.length !== ui.trainingBookIds.length) {
    ui.trainingBookIds = books
    return { ok: false, error: '已移除本位置基础技能池中的技能卡，请检查配置后重新开始培养。' }
  }
  trainingStartPending = true
  ui.trainingStartPendingPlayerId = playerId
  syncAutoTraining()
  try {
    if (isOnlineMode()) {
      ui.notice = TRAINING_CONFIRM_NOTICE
      render()
      await startTrainingOnline(playerId, books, points)
    } else {
      const result = commitOfflineTransaction(() => startTrainingWithSupport(game, playerId, undefined, books, points, false))
      if (!result.ok) return result
    }
    ui.trainingPointSpend = 0
    return { ok: true }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : '无法开始培养' }
  } finally {
    trainingStartPending = false
    ui.trainingStartPendingPlayerId = null
    if (ui.notice === TRAINING_CONFIRM_NOTICE) ui.notice = ''
    syncAutoTraining()
  }
}

function trainingTargetCaDraft(): { present: boolean; targetCa: number | undefined } {
  const input = document.querySelector<HTMLInputElement>('input[data-auto-target-ca]')
  if (!input) return { present: false, targetCa: undefined }
  const raw = input.value.trim()
  if (!raw) return { present: true, targetCa: undefined }
  const num = Number(raw)
  if (!Number.isFinite(num) || num <= 0) return { present: true, targetCa: undefined }
  return { present: true, targetCa: Math.round(Math.min(2000, Math.max(1, num))) }
}

function syncTrainingTargetCaDraft(playerId: string | null | undefined): boolean {
  if (!playerId) return false
  const draft = trainingTargetCaDraft()
  if (!draft.present) return false
  const current = autoTrainingConfig(game, playerId).targetCa
  if (current === draft.targetCa) return false
  setAutoTrainingConfig(game, playerId, { targetCa: draft.targetCa })
  persist()
  return true
}

function trainingTargetDraft(playerId: string): Partial<Record<AttrKey, number>> | undefined {
  const inputs = document.querySelectorAll<HTMLInputElement>('input[data-auto-target]')
  if (!inputs.length) return undefined
  const targets: Partial<Record<AttrKey, number>> = { ...autoTrainingConfig(game, playerId).targets }
  inputs.forEach((input) => {
    const key = input.dataset.autoTarget as AttrKey | undefined
    if (!key) return
    const value = Number(input.value)
    targets[key] = Number.isFinite(value) ? Math.round(Math.max(0, Math.min(2000, value))) : 0
  })
  return targets
}

async function startTrainingFor(playerId: string): Promise<void> {
  // 每轮都由系统自动挑 6 名陪练（含门将），不消耗他们的精力。
  const result = await beginTraining(playerId)
  if (!result.ok) {
    showNotice(result.error ?? '无法开始培养')
    return
  }
  ui.notice = '培养已开始，点数加成仅对本轮生效。'
  openTraining(playerId)
}

/** 手游式的品质提示：在屏幕中央弹出一个大字，约 2 秒后淡出（不进 render，不会被重绘打断）。 */
const QUALITY_POPUP_CLASS: Record<string, string> = { 完美成功: 'perfect', 大成功: 'great', 成功: 'ok', 一般: 'plain', 失败: 'fail' }
function showQualityPopup(label: string): void {
  document.querySelector('.quality-popup')?.remove()
  const el = document.createElement('div')
  el.className = `quality-popup q-${QUALITY_POPUP_CLASS[label] ?? 'ok'}`
  el.setAttribute('role', 'status')
  el.textContent = label
  document.body.append(el)
  window.setTimeout(() => el.remove(), 2000)
}

/** 从刚写入的培养日志里读出这一次行动的品质并弹出提示；休息等没有品质的行动不弹。 */
function popupQualityOf(playerId: string, actionNumber: number): void {
  const entry = game.training[playerId]?.log.find((item) => item.kind === 'action' && item.action === actionNumber)
  const quality = entry ? /（([^（）]+)）$/.exec(entry.title)?.[1] : undefined
  if (quality && quality in QUALITY_POPUP_CLASS) showQualityPopup(quality)
}

/** 打开选队弹窗；required 表示第一次进离线模式，必须选完才能继续。 */
function openNewGamePicker(required: boolean): void {
  const seed = Math.floor(Math.random() * 0x7fffffff)
  const clubs = previewD2Clubs(seed)
  ui.newGamePreview = { seed, clubs }
  ui.newGameClubId = clubs[0]?.id ?? null
  ui.newGameRequired = required
  ui.newGameOpen = true
}

function executeTraining(): void {
  if (!ui.trainingPlayerId) return
  const playerId = ui.trainingPlayerId
  const actionNumber = (game.training[playerId]?.action ?? 0) + 1
  const result = trainingAction(game, playerId, buildTrainingRequest(), serverNow())
  if (!result.ok) showNotice(result.error ?? '行动失败')
  else {
    // 品质只在执行后揭晓。
    popupQualityOf(playerId, actionNumber)
    ui.trainingTeammateIds = []
    ui.notice = result.exchange ? `交流赛：${result.exchange.homeScore}:${result.exchange.awayScore} 对 ${result.exchange.opponentName} · ${{ win: '胜', draw: '平', loss: '负' }[result.exchange.result]}` : result.event ? `触发事件：${result.event.title}` : '行动完成。'
  }
  render()
}

/* ---------- 自动培养：开关打开后，培养页每隔一会儿自动走一步 ---------- */

const AUTO_TRAIN_STEP_MS = 1600
let autoTrainTimer: number | null = null

/**
 * 只在培养页、选中的球员开着“自动培养”且有一轮没结束的培养时才推进；
 * 离开培养页就暂停，回来继续。不会自己开新一轮（开始新一轮要消耗精力，也要先处理新卡）。
 */
function syncAutoTraining(): void {
  const id = ui.trainingPlayerId
  const active = !trainingStartPending && !cardActionPending && !ui.batchStartConfirm && ui.batchRun?.status !== 'running' && ui.screen === 'training' && !!id && autoTrainingConfig(game, id).autopilot === true && autoTrainingRunnable(game, id)
  if (!active) {
    if (autoTrainTimer !== null) window.clearTimeout(autoTrainTimer)
    autoTrainTimer = null
    return
  }
  if (autoTrainTimer !== null) return
  autoTrainTimer = window.setTimeout(() => {
    autoTrainTimer = null
    tickAutoTraining()
  }, AUTO_TRAIN_STEP_MS)
}

function tickAutoTraining(): void {
  const id = ui.trainingPlayerId
  if (!id || ui.screen !== 'training' || !autoTrainingConfig(game, id).autopilot || !autoTrainingRunnable(game, id)) {
    syncAutoTraining()
    return
  }
  const actionNumber = (game.training[id]?.action ?? 0) + 1
  const step = autoTrainingStep(game, id)
  if (!step.ok) {
    // 走不下去（比如体力、精力或阵容问题）就把开关关掉，免得一直重试。
    setAutoTrainingConfig(game, id, { autopilot: false })
    ui.notice = `自动培养已暂停：${step.error ?? '无法继续'}`
  } else {
    if (step.kind === 'action') popupQualityOf(id, actionNumber)
    ui.notice = `自动培养：${step.label ?? '完成一步'}${step.completed ? ' · 本轮已完成' : ''}`
  }
  persist()
  render()
}

/* ---------- 串行批量培养：逐名球员依次等待 N 秒完成，支持随时暂停与快捷分解 ---------- */

let batchTimer: number | null = null
let batchRetryCancel: (() => void) | null = null
let batchAsyncBusy = false
let batchRunSeq = 0
let batchActiveRoundPoints = 0
let batchLocalCacheAt = 0

function clearBatchRetryWait(): void {
  const cancel = batchRetryCancel
  batchRetryCancel = null
  cancel?.()
}

function sleepBatchRetry(ms: number): Promise<boolean> {
  clearBatchRetryWait()
  return new Promise<boolean>((resolve) => {
    let settled = false
    const finish = (ok: boolean) => {
      if (settled) return
      settled = true
      if (batchRetryCancel === cancel) batchRetryCancel = null
      resolve(ok)
    }
    const timer = window.setTimeout(() => finish(true), ms)
    const cancel = () => {
      window.clearTimeout(timer)
      finish(false)
    }
    batchRetryCancel = cancel
  })
}

function clearBatchTimer(): void {
  clearBatchRetryWait()
  if (batchTimer !== null) window.clearTimeout(batchTimer)
  batchTimer = null
}

function clearBatchState(resetConfigs = false): void {
  clearBatchTimer()
  batchAsyncBusy = false
  batchActiveRoundPoints = 0
  batchLocalCacheAt = 0
  pendingBatchSettle = null
  ui.batchRun = null
  ui.batchStartConfirm = null
  ui.batchBookPlayerId = null
  ui.trainingBookPresetEditor = null
  if (resetConfigs) ui.trainingBookPresetId = null
  if (resetConfigs) ui.batchPlayerConfigs = {}
}

function pauseBatchRun(reason: string, saveProgress = true): void {
  clearBatchTimer()
  const run = ui.batchRun
  if (!run || run.status === 'done') return
  run.status = 'paused'
  run.pauseReason = reason
  ui.notice = `批量培养已暂停：${reason}`
  if (saveProgress && !batchAsyncBusy && !pendingBatchSettle && run.entries[run.activeIndex]?.currentActionTotal > 0) persist()
  render()
}

function finishBatchRun(run: BatchRunState): void {
  clearBatchTimer()
  run.status = 'done'
  run.finishedAt = serverNow()
  run.pauseReason = undefined
  ui.notice = `批量培养已完成：共培养 ${run.completedRounds} 次，保留 ${run.keptCount} 张，自动分解 ${run.recycledCount} 张${run.recyclePointsGained > 0 ? `（+${run.recyclePointsGained} 培养点）` : ''}。`
  if (isOnlineMode()) cacheOnlineGame(game)
  else persist()
  render()
}

async function startBatchRoundForPlayer(
  playerId: string,
  books: string[],
  points: number,
  canStart: () => boolean,
  entry?: BatchQueueEntry,
): Promise<{ ok: boolean; error?: string; resumed?: boolean }> {
  if (sharedActionUnavailable()) return { ok: false, error: '联机连接已断开，请先重新连接服务器' }
  if (isOnlineMode()) {
    batchAsyncBusy = true
    clearBatchTimer()
    render()
    let retried = false
    try {
      const result = await runBatchOnlineWithRetry(
        async () => {
          if (hasUnfinishedTrainingSession(game, playerId)) return 'resumed' as const
          return startBatchTrainingRoundOnline(playerId, books, points, canStart)
        },
        {
          isRetryable: isBatchRetryableOnlineError,
          canContinue: () => canStart() && isOnlineMode(),
          sleep: sleepBatchRetry,
          onRetry: (retryNumber, maxRetries) => {
            retried = true
            if (entry) entry.note = `网络波动，正在自动重试开训（${retryNumber}/${maxRetries}）…`
            render()
          },
        },
      )
      if (retried && entry?.note?.startsWith('网络波动，正在自动重试')) entry.note = undefined
      return { ok: true, resumed: result === 'resumed' }
    } catch (error) {
      if (retried && entry?.note?.startsWith('网络波动，正在自动重试')) entry.note = undefined
      return { ok: false, error: error instanceof Error ? error.message : '无法开始培养' }
    } finally {
      batchAsyncBusy = false
    }
  }
  return commitOfflineTransaction(() => startTrainingWithSupport(game, playerId, undefined, books, points, false))
}

let pendingBatchSettle: { runId: number; intent: PendingTrainingSettlement; sessionStub: TrainingSession; cardName: string; ca: number } | null = null
let pendingSettlementRecovery: Promise<boolean> | null = null

function recoverStoredBatchSettlement(): Promise<boolean> {
  if (pendingSettlementRecovery) return pendingSettlementRecovery
  const userId = onlineState.user?.id
  if (!userId || !isOnlineMode()) return Promise.resolve(true)
  const pending = readPendingTrainingSettlement(game, userId)
  if (!pending) return Promise.resolve(true)
  const recovery = settleBatchTrainingRoundOnline(pending).then(receipt => {
    if (onlineState.user?.id === userId && isOnlineMode()) {
      showNotice(receipt.recycled ? `已恢复上一轮结算，分解获得 ${receipt.points} 培养点。` : '已恢复上一轮结算，新卡已保留。')
    }
    return true
  }).catch(error => {
    if (onlineState.user?.id === userId && isOnlineMode()) {
      showNotice(error instanceof TrainingSettlementClosedError ? error.message : `上一轮结算仍未确认：${error instanceof Error ? error.message : '未知错误'}`)
    }
    return false
  }).finally(() => {
    if (pendingSettlementRecovery === recovery) pendingSettlementRecovery = null
  })
  pendingSettlementRecovery = recovery
  return recovery
}

function recordBatchRoundResult(
  run: BatchRunState,
  entry: BatchQueueEntry,
  runId: number,
  card: { id: string; name: string; ca: number } | undefined,
  recycled: boolean,
  recyclePoints: number,
  roundNote?: string,
): void {
  if (ui.batchRun?.id !== runId || run.status === 'done') return
  entry.completedRounds += 1
  entry.roundElapsedMs = 0
  entry.currentAction = 0
  entry.currentActionTotal = 0
  entry.results.push({
    round: entry.completedRounds,
    cardId: card?.id ?? '',
    cardName: card?.name ?? `${entry.playerName} 新卡`,
    ca: card?.ca ?? 0,
    pointsSpent: batchActiveRoundPoints,
    recycled,
    recyclePoints,
    note: roundNote,
  })
  batchActiveRoundPoints = 0

  run.completedRounds += 1
  if (recycled) {
    run.recycledCount += 1
    run.recyclePointsGained += recyclePoints
  } else {
    run.keptCount += 1
  }

  const now = serverNow()
  const player = game.roster.find((item) => item.id === entry.playerId)
  if (player && entry.plannedRounds === 'max') {
    entry.estimatedRounds = entry.completedRounds + affordableRoundsForPlayer(game, player, now)
  }

  const nextCheck = hasMoreRoundsForEntry(game, entry, now)
  if (!nextCheck.more) {
    entry.status = 'done'
    entry.note = nextCheck.reason
    const nextIdx = findNextPendingEntryIndex(run, run.activeIndex + 1)
    if (nextIdx < 0) {
      finishBatchRun(run)
      return
    }
    run.activeIndex = nextIdx
  }
  render()
}

async function retryPendingBatchSettle(run: BatchRunState, entry: BatchQueueEntry, runId: number): Promise<void> {
  const pending = pendingBatchSettle
  if (!pending || pending.runId !== runId || pending.intent.playerId !== entry.playerId) return
  batchAsyncBusy = true
  clearBatchTimer()
  render()
  let retried = false
  try {
    const receipt = await runBatchOnlineWithRetry(
      () => settleBatchTrainingRoundOnline(pending.intent),
      {
        isRetryable: isBatchRetryableOnlineError,
        canContinue: () => ui.batchRun?.id === runId && run.status === 'running' && pendingBatchSettle === pending && isOnlineMode(),
        sleep: sleepBatchRetry,
        onRetry: (retryNumber, maxRetries) => {
          retried = true
          entry.note = `网络波动，正在自动重试结算（${retryNumber}/${maxRetries}）…`
          render()
        },
      },
    )
    if (ui.batchRun?.id !== runId || run.status === 'done') return
    if (retried && entry.note?.startsWith('网络波动，正在自动重试')) entry.note = undefined
    pendingBatchSettle = null
    clearTrainingCheckpoint(entry.playerId)
    const card = cardsOf(game).find(item => item.id === receipt.cardId)
    cacheOnlineGame(game)
    batchAsyncBusy = false
    recordBatchRoundResult(run, entry, runId, {
      id: receipt.cardId, name: card ? cardName(card) : pending.cardName, ca: receipt.ca ?? pending.ca,
    }, receipt.recycled, receipt.points)
  } catch (error) {
    if (retried && entry.note?.startsWith('网络波动，正在自动重试')) entry.note = undefined
    if (ui.batchRun?.id !== runId || run.status !== 'running') return
    if (error instanceof TrainingSettlementClosedError) {
      pendingBatchSettle = null
      pauseBatchRun(error.message, false)
    } else {
      pauseBatchRun(`本轮结算未确认：${error instanceof Error ? error.message : '未知错误'}`, false)
    }
  } finally {
    if (ui.batchRun?.id === runId) batchAsyncBusy = false
  }
}

async function settleCompletedBatchRound(run: BatchRunState, entry: BatchQueueEntry, runId: number): Promise<void> {
  const session = game.training[entry.playerId]
  const card = session?.cardId ? cardsOf(game).find(item => item.id === session.cardId) : undefined
  if (isOnlineMode()) {
    if (!session?.completed || !card) {
      pauseBatchRun('培养结果无法确认，已暂停等待刷新检查', false)
      return
    }
    const { playerId, seed, startedAt, action, completed } = session
    pendingBatchSettle = {
      runId,
      intent: {
        playerId, session: { playerId, seed, startedAt, action, completed }, cardId: card.id,
        requestId: `settle-${playerId}-${seed}-${startedAt}`, recycleRule: { ...run.recycleRule },
      },
      sessionStub: createPendingSettleSessionStub(session),
      cardName: cardName(card),
      ca: cardDisplayCA(card),
    }
    // 等待权威结算时，普通保存不能把预览卡当作已入库的结果。
    game.cards = cardsOf(game).filter(item => item.id !== card.id)
    delete game.training[playerId]
    delete game.candidates[playerId]
    await retryPendingBatchSettle(run, entry, runId)
    return
  }

  const kept = keepTraining(game, entry.playerId)
  if (!kept.ok) {
    delete game.training[entry.playerId]
    delete game.candidates[entry.playerId]
  }
  persist()
  const summary = card ? { id: card.id, name: cardName(card), ca: cardDisplayCA(card) } : undefined
  if (card && shouldAutoRecycleCard(game, card, run.recycleRule)) {
    const beforePoints = game.trainingPoints ?? 0
    const res = commitOfflineTransaction(() => recyclePlayerCards(game, [card.id]))
    if (res.ok) {
      recordBatchRoundResult(run, entry, runId, summary, true, Math.max(1, (game.trainingPoints ?? 0) - beforePoints))
      return
    }
    recordBatchRoundResult(run, entry, runId, summary, false, 0, `自动分解失败（新卡已保留）：${res.error ?? '未知错误'}`)
    return
  }
  recordBatchRoundResult(run, entry, runId, summary, false, 0)
}
async function stepBatchRun(): Promise<void> {
  const run = ui.batchRun
  if (!run || run.status !== 'running' || batchAsyncBusy || trainingStartPending || cardActionPending) {
    syncBatchTraining()
    return
  }
  if (sharedActionUnavailable()) {
    pauseBatchRun('联机连接已断开，请重连后继续', false)
    return
  }
  const runId = run.id
  let entry = run.entries[run.activeIndex]
  if (!entry || (entry.status !== 'pending' && entry.status !== 'running')) {
    const nextIdx = findNextPendingEntryIndex(run, run.activeIndex + 1)
    if (nextIdx < 0) {
      finishBatchRun(run)
      return
    }
    run.activeIndex = nextIdx
    entry = run.entries[nextIdx]
  }

  if (pendingBatchSettle && pendingBatchSettle.runId === runId && pendingBatchSettle.intent.playerId === entry.playerId) {
    await retryPendingBatchSettle(run, entry, runId)
    return
  }

  const now = serverNow()
  const existingSession = game.training[entry.playerId]
  const needsStart = entry.status === 'pending' || !existingSession || existingSession.completed || !!game.candidates[entry.playerId]

  if (needsStart) {
    // 若开始批量前该球员留有已结算但未收起的旧卡，先安全留在库存，不误触批量自动分解。
    if (entry.status === 'pending' && (existingSession?.completed || game.candidates[entry.playerId])) {
      keepTraining(game, entry.playerId)
      persist()
    }
    const check = hasMoreRoundsForEntry(game, entry, now)
    if (!check.more) {
      entry.status = entry.completedRounds > 0 ? 'done' : 'skipped'
      entry.note = check.reason
      entry.roundElapsedMs = 0
      const nextIdx = findNextPendingEntryIndex(run, run.activeIndex + 1)
      if (nextIdx < 0) finishBatchRun(run)
      else {
        run.activeIndex = nextIdx
        render()
      }
      return
    }

    entry.status = 'running'
    entry.roundElapsedMs = 0
    entry.currentAction = 0
    entry.currentActionTotal = 0
    entry.note = undefined

    if (hasUnfinishedTrainingSession(game, entry.playerId)) {
      const resumed = game.training[entry.playerId]!
      batchActiveRoundPoints = resumed.qualityBonusPoints ?? 0
      syncActiveRoundClock(run, entry, resumed.action, trainingActionsTotal(resumed))
      render()
      return
    }

    const player = game.roster.find((item) => item.id === entry.playerId)
    if (!player) {
      entry.status = entry.completedRounds > 0 ? 'done' : 'skipped'
      entry.note = '球员已离队'
      render()
      return
    }
    const freshBooks = filterTrainingBookIds(player, trainingBookLoadout(game, player.id))
    entry.bookKeys = freshBooks
    const desiredPoints = entry.pointsPerRound
    const actualPoints = resolveEffectiveBatchPoints(desiredPoints, game.trainingPoints ?? 0)
    if (desiredPoints > 0 && actualPoints < desiredPoints) {
      entry.note = `培养点不足，降档使用 ${actualPoints} 点`
    }
    const started = await startBatchRoundForPlayer(player.id, freshBooks, actualPoints,
      () => ui.batchRun?.id === runId && ui.batchRun.status === 'running', entry)
    const currentRun = ui.batchRun
    if (currentRun?.id !== runId || currentRun.status === 'done') return
    if (!started.ok) {
      if (currentRun.status === 'paused') {
        render()
        return
      }
      const err = started.error ?? '无法开始培养'
      if (/精力不足/.test(err)) {
        entry.status = entry.completedRounds > 0 ? 'done' : 'skipped'
        entry.note = entry.completedRounds > 0 ? '精力不足停止' : '精力不足跳过'
        const nextIdx = findNextPendingEntryIndex(run, run.activeIndex + 1)
        if (nextIdx < 0) finishBatchRun(run)
        else {
          run.activeIndex = nextIdx
          render()
        }
        return
      }
      pauseBatchRun(err, false)
      return
    }
    const live = game.training[player.id]
    if (live) {
      batchActiveRoundPoints = live.qualityBonusPoints ?? 0
      if (!started.resumed) run.pointsSpentTotal += batchActiveRoundPoints
      syncActiveRoundClock(run, entry, live.action, trainingActionsTotal(live))
    }
    render()
    return
  }

  const online = isOnlineMode()
  const tick = advanceBatchRoundTick(game, run, BATCH_TICK_MS, !online)
  if (tick.error) {
    pauseBatchRun(tick.error)
    return
  }
  if (!tick.completedRound) {
    // 轮中进度只写浏览器缓存，避免每个 tick 克隆整档排队上传；轮末再用轻量结算接口提交。
    const nowMs = Date.now()
    if (online && tick.stepped && nowMs - batchLocalCacheAt >= 1_000) {
      batchLocalCacheAt = nowMs
      if (ui.screen) game.ui = { screen: ui.screen }
      writeTrainingCheckpoint(game, onlineState.user?.id, game.training[entry.playerId])
      cacheOnlineGame(game)
    }
    render()
    return
  }

  await settleCompletedBatchRound(run, entry, runId)
}

function syncBatchTraining(): void {
  const run = ui.batchRun
  const active = !!run && run.status === 'running' && !batchAsyncBusy && !trainingStartPending && !cardActionPending && !ui.bootGate
  if (!active) {
    clearBatchTimer()
    return
  }
  if (batchTimer !== null) return
  batchTimer = window.setTimeout(() => {
    batchTimer = null
    void stepBatchRun()
  }, BATCH_TICK_MS)
}

function makeBatchRun(runId: number) {
  return createBatchRun(game, ui.batchPlayerConfigs, ui.batchRecycleRule, serverNow(), {
    runId,
    bookKeysFor: (id) => {
      const player = game.roster.find((item) => item.id === id)
      return player ? filterTrainingBookIds(player, trainingBookLoadout(game, id)) : []
    },
  })
}

async function startBatchTraining(): Promise<void> {
  if (sharedActionUnavailable()) {
    showNotice('联机连接已断开，请先重新连接服务器')
    return
  }
  if (ui.batchRun && ui.batchRun.status !== 'done') {
    showNotice('当前已有批量培养任务，请先继续或停止。')
    return
  }
  const initial = makeBatchRun(batchRunSeq + 1)
  if (!initial.ok) { showNotice(initial.error); return }
  trainingStartPending = true
  syncAutoTraining()
  render()
  try {
    if (isOnlineMode()) {
      if (!await recoverStoredBatchSettlement()) return
      await prepareBatchTrainingOnline()
    } else if (sharedActionUnavailable()) throw new Error('联机连接已断开，请先重新连接服务器')
    const created = makeBatchRun(batchRunSeq + 1)
    if (!created.ok) throw new Error(created.error)
    const sessions = unfinishedTrainingSnapshot(game)
    ui.batchStartConfirm = {
      sessions,
      labels: sessions.map(({ playerId }) => ({
        name: game.roster.find((player) => player.id === playerId)?.name ?? game.training[playerId]?.candidate?.name ?? playerId,
        total: trainingActionsTotal(game.training[playerId]),
      })),
      revision: isOnlineMode() ? onlineState.revision : null,
      selectedCount: created.run.entries.length,
      rounds: created.run.entries.reduce((sum, entry) => sum + entry.estimatedRounds, 0),
    }
  } catch (error) {
    ui.notice = error instanceof Error ? error.message : '无法确认培养状态，请重试。'
  } finally {
    trainingStartPending = false
    render()
  }
}

async function confirmBatchTraining(): Promise<void> {
  const preview = ui.batchStartConfirm
  if (!preview) return
  if (sharedActionUnavailable() || (preview.revision === null) !== !isOnlineMode()) {
    ui.batchStartConfirm = null
    showNotice('联机状态已变化，请重新确认。')
    return
  }
  const created = makeBatchRun(batchRunSeq + 1)
  if (!created.ok) { ui.batchStartConfirm = null; showNotice(created.error); return }
  trainingStartPending = true
  syncAutoTraining()
  render()
  let started = false
  try {
    if (preview.revision !== null) {
      await cancelBatchUnfinishedOnline(preview.sessions, preview.revision)
    } else {
      const result = commitOfflineTransaction(() => cancelUnfinishedTraining(game, preview.sessions))
      if (!result.ok) throw new Error(result.error ?? '终止培养失败')
    }
    if (ui.batchStartConfirm !== preview) return
    if (unfinishedTrainingSnapshot(game).length) throw new Error('仍有未完成的培养，请重新确认。')
    const fresh = makeBatchRun(batchRunSeq + 1)
    if (!fresh.ok) throw new Error(fresh.error)
    batchRunSeq++
    ui.batchStartConfirm = null
    ui.batchRun = fresh.run
    ui.batchBookPlayerId = null
    ui.notice = `已开始串行批量培养（${fresh.run.entries.length} 名球员），可随时暂停或展开查看明细。`
    started = true
  } catch (error) {
    ui.batchStartConfirm = null
    ui.notice = error instanceof Error ? error.message : '终止培养失败，请重新确认。'
  } finally {
    trainingStartPending = false
    render()
  }
  if (started) void stepBatchRun()
}

function chooseEvent(optionId: string): void {
  if (!ui.trainingPlayerId) return
  const replacement = [...document.querySelectorAll<HTMLSelectElement>('[data-event-replace]')].find((element) => element.dataset.eventReplace === optionId)?.value as SkillId | undefined
  const result = trainingEventChoice(game, ui.trainingPlayerId, optionId, replacement || undefined)
  if (!result.ok) {
    showNotice(result.error ?? '事件结算失败')
    return
  }
  ui.trainingEventReplacements = {}
  const outcome = result.success === undefined ? '' : result.success ? `成功（${pct(result.probability ?? 0, 0)}）` : `失败（${pct(result.probability ?? 0, 0)}）`
  ui.notice = `${result.event?.title ?? '事件'}：${outcome}${result.completed ? ' · 培养完成' : ''}`
  render()
}

function lineupLockedNow(): boolean {
  return isOnlineMode() && lineupLockState(game).locked
}

function updateLineupDraft(mutator: (draft: Lineup) => void): void {
  // 联机开赛前 30 分钟锁阵容：锁了之后不能再改首发 / 替补 / 职责 / 战术 / 自动换人。
  if (lineupLockedNow()) {
    showNotice('阵容已锁定：开赛前 30 分钟内不能修改，比赛由服务器自动结算。')
    return
  }
  if (!ui.lineupDraft) ui.lineupDraft = structuredClone(game.lineup)
  mutator(ui.lineupDraft)
  render()
}

/** 把球员移到阵容里的某个去处（只改草稿，保存后才生效）。 */
function moveInDraft(playerId: string, target: LineupTarget): void {
  updateLineupDraft((draft) => {
    const error = movePlayer(game.roster, draft, playerId, target)
    if (error) ui.notice = error
  })
}

function equipFromUI(playerId: string, cardId: string | null): void {
  const result = equipPlayerCard(game, playerId, cardId)
  const player = game.roster.find((item) => item.id === playerId)
  if (result.ok) {
    const card = cardId ? playerCards(game, playerId).find((item) => item.id === cardId) : undefined
    ui.notice = `${player?.name ?? ''} 换上了${card ? cardName(card) : '原始属性'}，体能和精力不变。`
  } else ui.notice = `换卡失败：${result.error ?? '未知错误'}`
  render()
}

function applyLineup(): void {
  if (lineupLockedNow()) {
    showNotice('阵容已锁定：开赛前 30 分钟内不能修改，比赛由服务器自动结算。')
    return
  }
  if (!ui.lineupDraft) return
  const result = setLineup(game, ui.lineupDraft, ui.autoSubsDraft ?? emptyAutoSubs())
  if (!result.ok) {
    showNotice(`阵容不合法：${result.errors[0]}`)
    return
  }
  ui.lineupDraft = structuredClone(game.lineup)
  ui.autoSubsDraft = structuredClone(game.autoSubs ?? emptyAutoSubs())
  ui.notice = '阵容与自动换人规则已保存。'
  render()
}

const TIER_RANK_ORDER: Record<string, number> = { division2: 0, division1: 1, champions: 2 }

/** 自动将谈判草稿填至 100% 满足球员底线（含跨级核心定位、签字费与减薪违约金），免去手动试错。 */
function prefillSatisfyingDemands(draft: NonNullable<typeof ui.negotiation>, demands: NegotiationDemands): void {
  const tier = game.season.tier ?? 'division2'
  const myRank = TIER_RANK_ORDER[tier] ?? 0
  const wantRank = demands.minTier ? (TIER_RANK_ORDER[demands.minTier] ?? myRank) : myRank
  const tierGap = Math.max(0, wantRank - myRank)
  draft.goal = tier === 'division2' && demands.goal === 'survival' ? 'top-half' : demands.goal
  draft.role = tierGap > 0 ? 'star' : demands.role
  if (tierGap > 0 && !draft.releaseClause && draft.value > 0) {
    draft.releaseClause = Math.max(1000, Math.round((draft.value * 1.65) / 1000) * 1000)
  }
  const askVal = draft.kind === 'pre-contract' ? Math.max(1, draft.value) : Math.max(1, draft.asking || draft.value)
  const offerVal = draft.kind === 'pre-contract' ? askVal : Math.max(askVal, draft.upfront ?? draft.offer)
  const terms = negotiationTerms({
    demands,
    value: Math.max(1, draft.value),
    asking: askVal,
    offer: offerVal,
    answers: { goal: draft.goal, role: draft.role, releaseClause: draft.releaseClause, years: draft.years ?? 3 },
    clubTier: tier,
    clubId: 'player',
  })
  draft.wage = terms.requiredWage
  draft.signingFee = terms.requiredSigningFee
}

/** 将正在进行的未过期谈判会话同步回弹窗草稿，避免关闭或刷新后重头谈或丢失对方还价。 */
function resumeNegotiationSession(draft: NonNullable<typeof ui.negotiation>, clubId: string | undefined, playerId: string): void {
  if (!clubId) return
  const now = isOnlineMode() ? serverNow() : Date.now()
  const existing = (game.negotiationSessions ?? []).find((s) =>
    s.clubId === clubId && s.playerId === playerId
    && (s.stage === 'club' || s.stage === 'player')
    && s.expiresAt > now)
  if (!existing) return
  draft.session = existing
  draft.asking = existing.reservationPrice
  draft.upfront = existing.currentOffer.upfront
  draft.offer = existing.currentOffer.upfront
  draft.installmentsTotal = existing.currentOffer.installments?.total ?? 0
  draft.sellOnPct = existing.currentOffer.sellOnProfitPct ?? 0
  draft.swapIds = existing.currentOffer.swapPlayerIds ? [...existing.currentOffer.swapPlayerIds] : []
  draft.message = existing.aiFeedback || undefined
}

/** 提交谈判前从 DOM 读取最新输入值，防止未触发 blur/change 直接点按钮时提交旧数值。 */
function syncNegotiationInputsFromDom(draft: NonNullable<typeof ui.negotiation>): void {
  const modal = document.querySelector('.nego-modal')
  if (!modal) return
  for (const el of modal.querySelectorAll<HTMLInputElement>('[data-nego-field]')) {
    const field = el.dataset.negoField
    const raw = el.valueAsNumber
    const val = Number.isFinite(raw) ? Math.max(0, Math.round(raw)) : 0
    if (field === 'upfront') { draft.upfront = val; draft.offer = val }
    else if (field === 'installmentsTotal') draft.installmentsTotal = val
    else if (field === 'sellOnPct') draft.sellOnPct = Math.min(0.25, Math.max(0, val / 100))
    else if (field === 'years') draft.years = Math.max(2, Math.min(5, val || 3))
    else if (field === 'wage') draft.wage = Math.max(500, val || 500)
    else if (field === 'signingFee') draft.signingFee = val
    else if (field === 'releaseClause') draft.releaseClause = val > 0 ? val : undefined
  }
  const swapEl = modal.querySelector<HTMLSelectElement>('[data-nego-swap]')
  if (swapEl) draft.swapIds = swapEl.value ? [swapEl.value] : []
  const offerEl = modal.querySelector<HTMLInputElement>('[data-nego-offer]')
  if (offerEl && Number.isFinite(offerEl.valueAsNumber)) {
    draft.offer = Math.max(draft.asking, Math.round(offerEl.valueAsNumber))
  }
}

/** 打开谈判弹窗：自动预填达标条款与俱乐部/经纪人情报，支持一键全现金签约或展开高级分期/互换砍价。 */
function openNegotiation(kind: 'free' | 'club' | 'bid' | 'pre-contract', playerId: string, clubId?: string, extra?: { isProxyBid?: boolean }): void {
  if (kind === 'club' && isOnlineMode()) {
    const quote = aiTransferMarket.offers.find((item) => item.teamId === clubId && item.player.id === playerId)
    if (!quote || isRetiringThisSeason(game, quote.player) || quote.asking === null || (quote.blocked && !quote.swapOnly)) {
      showNotice(quote && isRetiringThisSeason(game, quote.player) ? retiringLockReason(quote.player) : quote?.blocked ?? '球员已不在转会名单，请刷新。')
      return
    }
    const demands = quote.demands
    const draft: NonNullable<typeof ui.negotiation> = {
      kind, playerId, clubId, asking: quote.asking, value: quote.terms.value, offer: quote.asking, upfront: quote.asking,
      goal: demands.goal, role: demands.role, wage: demands.expectedWage, signingFee: demands.expectedSigningFee, years: 3,
    }
    prefillSatisfyingDemands(draft, demands)
    resumeNegotiationSession(draft, clubId, playerId)
    ui.negotiation = draft
    render()
    if (onlineState.connected && clubId) {
      void fetchTransferIntelOnline(clubId, playerId).then((intel) => {
        if (ui.negotiation === draft) {
          draft.clubIntel = intel.clubIntel
          draft.agentIntel = intel.agentIntel
          prefillSatisfyingDemands(draft, intel.agentIntel.demands)
          render()
        }
      }).catch(() => {})
    }
    return
  }
  const player = kind === 'bid'
    ? (marketState.pool.find((item) => item.id === playerId) ?? marketState.auctions.find((item) => item.playerId === playerId)?.listing?.player)
    : kind === 'free'
      ? game.freeStars.find((item) => item.id === playerId)
      : worldTransferTeams(game).find((team) => team.id === clubId)?.players.find((item) => item.id === playerId)
  if (!player) {
    showNotice('找不到这名球员。')
    return
  }
  if (isRetiringThisSeason(game, player)) {
    showNotice(retiringLockReason(player))
    return
  }
  const value = bestMarketValue(game, player)
  if (value <= 0) { showNotice('球员估值无效'); return }
  const auction = kind === 'bid' ? marketState.auctions.find((item) => item.playerId === playerId) : undefined
  const team = (kind === 'club' || kind === 'pre-contract') ? worldTransferTeams(game).find((item) => item.id === clubId) : undefined
  const clubTerms = team ? clubSaleTerms(game, team, player) : undefined
  if (kind === 'club' && clubTerms?.asking == null) {
    showNotice(`${player.name} 暂不可谈：${clubTerms?.reasons[0] ?? '俱乐部不卖'}`)
    return
  }
  const asking = kind === 'free'
    ? freeAgentAsking(game, player)
    : kind === 'club'
      ? clubTerms!.asking!
      : kind === 'pre-contract'
        ? 0
        : minimumBid(player, auction, valuationSeasonOf(game))
  const demands = negotiationDemands(game, player)
  const draft: NonNullable<typeof ui.negotiation> = {
    kind,
    playerId,
    clubId,
    asking,
    value,
    offer: asking,
    upfront: asking,
    goal: demands.goal,
    role: demands.role,
    wage: demands.expectedWage,
    signingFee: demands.expectedSigningFee,
    years: 3,
    isProxyBid: extra?.isProxyBid,
    ...(kind === 'club' && team ? { clubIntel: enquireClubTransfer(game, team, player), agentIntel: askAgentAvailability(game, player) } : {}),
  }
  if (kind !== 'bid') prefillSatisfyingDemands(draft, draft.agentIntel?.demands ?? demands)
  if (kind === 'club') resumeNegotiationSession(draft, clubId, playerId)
  ui.negotiation = draft
  render()
}

/** 战术页自动填充：轮换先排除伤停、再看体能和能力；部分/全部轮换严格遵守自动换人的选人范围与未入选白名单。 */
function autoFillLineupDraft(): { lineup: Lineup; poolScope: 'bench' | 'selected' | 'squad' | 'best'; reserveCount: number; fellBack: boolean } {
  const base = ui.lineupDraft ?? game.lineup
  const minutes = new Map(game.roster.map((player) => [player.id, seasonStats(game, player.id).minutes]))
  const now = isOnlineMode() ? serverNow() : Date.now()
  const unavailable = new Set(
    game.roster
      .filter((player) => !!game.suspensions?.[player.id] || injuryUntil(game, player, now) !== null)
      .map((player) => player.id),
  )
  const seasonIdx = game.world?.seasonIndex ?? game.season.index
  const eligibleIds = seasonIdx >= FFP_START_SEASON
    && game.roster.length > 25
    && (game.season.tier === 'champions' || game.season.tier === 'division1')
    ? new Set(resolveRegisteredIds(game.roster, game.ffp?.registeredIds, base, ffpClubContext(game)))
    : undefined
  const activePlan = ui.autoSubsDraft ?? game.autoSubs
  let assignRoster = game.roster
  let poolScope: 'bench' | 'selected' | 'squad' | 'best' = 'best'
  let reserveCount = 0
  let fellBack = false
  if (ui.lineupAutoMode === 'half' || ui.lineupAutoMode === 'full') {
    const resolved = rotationRosterPoolForPlan(game.roster, base, activePlan, { unavailable, eligibleIds })
    assignRoster = resolved.pool
    poolScope = resolved.scope
    reserveCount = resolved.reserveCount
    fellBack = resolved.fellBack
  } else if (eligibleIds) {
    const eligibleRoster = game.roster.filter((p) => eligibleIds.has(p.id))
    if (eligibleRoster.length >= 11) assignRoster = eligibleRoster
  }
  const lineup = autoAssignLineup(assignRoster, base.formationId, base.tactics, base, ui.lineupAutoMode, {
    condition: (player) => player.condition ?? 100,
    minutes: (player) => minutes.get(player.id) ?? 0,
    suspended: (player) => !!game.suspensions?.[player.id],
    injured: (player) => injuryUntil(game, player, now) !== null,
  })
  return { lineup: structuredClone(lineup), poolScope, reserveCount, fellBack }
}

function loadClubRoster(id: string, focusPlayerId?: string): void {
  if (isHighLegendTier(legendTierOf(id))) {
    void loadPveContent().then(() => {
      if (ui.clubViewId === id) render()
    }).catch(error => {
      if (ui.clubViewId === id) {
        ui.clubViewId = null
        showNotice(error instanceof Error ? error.message : '球队名单加载失败，可重新点击球队重试。')
      }
    })
    return
  }
  if (!isOnlineMode()) return
  void refreshPublicClub(id).then(() => {
    if (focusPlayerId && ((ui.clubViewId === id && ui.clubViewPlayerId === focusPlayerId) || (ui.screen === 'world' && ui.worldClubId === id && ui.worldPlayerId === focusPlayerId))) {
      document.getElementById('club-player-detail')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
  }).catch(error => {
    if (ui.clubViewId === id || (ui.screen === 'world' && ui.worldClubId === id)) {
      showNotice(error instanceof Error ? error.message : '球队名单加载失败，可重新点击球队重试。')
    }
  })
}

async function localTourMatch(action: TourRequest) {
  const worker = new Worker(new URL('../game/tours/tour.worker.ts', import.meta.url), { type: 'module' })
  const source = game
  try {
    const reply = await new Promise<TourReply>((resolve, reject) => {
      worker.onmessage = (event: MessageEvent<TourReply>) => resolve(event.data)
      worker.onerror = () => reject(new Error('比赛模拟线程加载失败，请重试'))
      worker.postMessage({ game: tourSnapshot(game), action })
    })
    if (!reply.ok) throw new Error(reply.error)
    if (
      source !== game ||
      toursFor(game).season !== action.season ||
      game.tours?.revision !== action.revision ||
      isOnlineMode()
    )
      throw new Error('存档或赛季已变化，请重新进入挑战')
    return commitOfflineTransaction(() => {
      game.tours = reply.tours
      syncTourHonours(game)
      return { ok: true }
    })
  } finally {
    worker.terminate()
  }
}

let challengeLoadingKey = ''
let challengeLoadFailedKey = ''

async function loadChallengeOpponents(force = false): Promise<void> {
  const seasonCupsEnabled = game.world?.seasonCupMode === 1
  const mode = seasonCupsEnabled && ui.challengeMode === 'cup' ? 'friendly' : ui.challengeMode
  const season = game.season.index
  if (mode === 'friendly') return
  if (mode === 'cup') {
    if (!game.pve?.cupSeasonDeferred || game.pve.cupSeason?.seasonIndex === season) return
  } else if (mode === 'legend' || mode === 'peak' || mode === 'superLeague') {
    if (pveContentReady()) return
  } else return
  const key = `${mode}|${season}`
  if (!force && (challengeLoadingKey === key || challengeLoadFailedKey === key)) return
  challengeLoadingKey = key
  challengeLoadFailedKey = ''
  try {
    if (mode === 'cup') {
      await loadCupSeasonOnline(season)
      if (game.season.index === season) applyLoadedCupSeason(game)
    } else {
      await loadPveContent()
    }
    if (ui.screen === 'challenge') render()
  } catch (error) {
    challengeLoadFailedKey = key
    if (ui.screen === 'challenge') showNotice(`对手加载失败，请重新点击挑战模式重试：${error instanceof Error ? error.message : String(error)}`)
  } finally {
    if (challengeLoadingKey === key) challengeLoadingKey = ''
  }
}

document.addEventListener('click', async (event) => {
  if (trainingStartPending || cardActionPending) return
  const target = event.target as HTMLElement
  // 模态框内的点击不能冒泡成遮罩层的“关闭”动作。
  const stopped = target.closest<HTMLElement>('[data-stop="true"]')
  const insideStop = (element: Element | null) => !stopped || (element !== null && stopped.contains(element))
  const nav = target.closest<HTMLElement>('[data-nav]')
  if (nav?.dataset.nav && insideStop(nav)) {
    if (nav.closest('.chat-assistant-detail')) { ui.chatAssistantDetailMsgId = null; ui.chatOpen = false }
    go(nav.dataset.nav as Screen)
    return
  }
  const transferTab = target.closest<HTMLElement>('[data-transfer-tab]')
  if (transferTab?.dataset.transferTab) {
    ui.transferTab = transferTab.dataset.transferTab as TransferTab
    ui.clubPage = 0
    if ((ui.transferTab === 'ai' || ui.transferTab === 'radar') && isOnlineMode()) void refreshAITransferMarket()
    render()
    return
  }
  const clubTab = target.closest<HTMLElement>('[data-club-tab]')
  if (clubTab?.dataset.clubTab) {
    ui.clubTab = clubTab.dataset.clubTab as ClubTab
    render()
    return
  }
  const achFilter = target.closest<HTMLElement>('[data-ach-filter]')
  if (achFilter?.dataset.achFilter) {
    ui.achievementFilter = achFilter.dataset.achFilter as AchievementFilter
    render()
    return
  }
  const seasonCupTab = target.closest<HTMLElement>('[data-season-cup-tab]')
  if (seasonCupTab?.dataset.seasonCupTab) {
    const id = seasonCupTab.dataset.seasonCupTab
    if (id === 'community' || id === 'league' || id === 'champions' || id === 'cross' || id === 'legend' || id === 'promotion' || id === 'd1-promotion') ui.seasonCupTab = id
    render()
    return
  }
  const tourTab = target.closest<HTMLElement>('[data-tour-tab]')
  if (tourTab) {
    const next = tourNavigate(tourTab)
    if (next) ui.challengeMode = next
    render()
    if (next) void loadChallengeOpponents(true)
    return
  }
  const tourButton = target.closest<HTMLElement>('[data-tour-call]')
  if (tourButton) {
    if (ui.completing) return
    const request = readTourCommand(tourButton)
    if (tourButton.dataset.question && !window.confirm(tourButton.dataset.question)) return
    if (request.type === 'play' && (request.out || request.sub) && !window.confirm('换人后无法撤销，确定继续比赛？'))
      return
    ui.completing = true
    render()
    try {
      if (isOnlineMode()) await submitTourOnline(request)
      else {
        const result =
          request.type === 'play'
            ? await localTourMatch(request)
            : commitOfflineTransaction(() => applyTour(game, request))
        if (!result.ok) throw new Error(result.error)
      }
      if (request.type === 'lineup') showNotice('挑战部署已保存')
    } catch (error) {
      showNotice(error instanceof Error ? error.message : '挑战操作失败')
    } finally {
      ui.completing = false
      render()
      const panel = app.querySelector<HTMLElement>('[data-tour-mode]')
      if (
        request.type === 'play' &&
        panel?.dataset.tourMode === request.mode &&
        Number(panel.dataset.version) > request.revision
      ) {
        const target = panel.querySelector('.tour-latest, .tour-versus')
        if (target && target.getBoundingClientRect().top < 92) target.scrollIntoView({ block: 'start' })
      }
    }
    return
  }

  const challengeMode = target.closest<HTMLElement>('[data-challenge-mode]')
  if (challengeMode?.dataset.challengeMode) {
    ui.challengeMode = challengeMode.dataset.challengeMode as typeof ui.challengeMode
    ui.cupPreviewId = null
    ui.cupHistorySeason = null
    ui.pveTeamId = null
    ui.peakPreviewStage = null
    render()
    void loadChallengeOpponents(true)
    return
  }
  const pveTeam = target.closest<HTMLElement>('[data-pve-team]')
  if (pveTeam) {
    const team = pveTeam.dataset.pveTeam
    if (team?.startsWith('peak:') && !canPreviewPeakStage(Number(team.slice(5)), game.pve?.peak.cleared ?? 0)) {
      showNotice('巅峰之路最多只能预览到下一章')
      return
    }
    ui.pveTeamId = ui.pveTeamId === team ? null : team || null
    render()
    if (ui.pveTeamId) document.getElementById('pve-team-detail')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    return
  }
  const peakStage = target.closest<HTMLElement>('[data-peak-preview]')
  if (peakStage) {
    const stage = Number(peakStage.dataset.peakPreview)
    if (!canPreviewPeakStage(stage, game.pve?.peak.cleared ?? 0)) {
      showNotice('巅峰之路最多只能预览到下一章')
      return
    }
    ui.peakPreviewStage = stage
    ui.pveTeamId = null
    render()
    return
  }
  const cupHistory = target.closest<HTMLElement>('[data-cup-history]')
  if (cupHistory) {
    ui.cupPreviewId = cupHistory.dataset.cupHistory ?? null
    ui.cupHistorySeason = Number(cupHistory.dataset.season)
    render()
    return
  }
  const legendTier = target.closest<HTMLElement>('[data-legend-tier]')
  if (legendTier?.dataset.legendTier) {
    ui.legendTier = legendTier.dataset.legendTier as typeof ui.legendTier
    render()
    return
  }
  const challengeDiv = target.closest<HTMLElement>('[data-challenge-div]')
  if (challengeDiv?.dataset.challengeDiv) {
    ui.challengeDivision = challengeDiv.dataset.challengeDiv
    render()
    return
  }
  const worldDivision = target.closest<HTMLElement>('[data-world-div]')
  if (worldDivision?.dataset.worldDiv) {
    ui.worldDivision = worldDivision.dataset.worldDiv
    ui.worldBestXITier = null
    ui.worldRound = null
    ui.worldFixtureClubId = 'ALL'
    ui.worldClubId = null
    ui.worldPlayerId = null
    render()
    return
  }
  const bestXITier = target.closest<HTMLElement>('[data-best-xi-tier]')
  if (bestXITier?.dataset.bestXiTier) {
    const tier = bestXITier.dataset.bestXiTier
    if (tier === 'champions' || tier === 'division1' || tier === 'division2') {
      ui.worldBestXITier = tier
      render()
    }
    return
  }
  // 小助手的公开球员名片直接打开所属球队并选中该球员，名单按需从服务器加载。
  const chatPublicPlayer = target.closest<HTMLElement>('[data-chat-public-player]')
  if (chatPublicPlayer?.dataset.chatPublicPlayer && chatPublicPlayer.dataset.club && insideStop(chatPublicPlayer)) {
    ui.clubViewId = chatPublicPlayer.dataset.club
    ui.clubViewPlayerId = chatPublicPlayer.dataset.chatPublicPlayer
    render()
    loadClubRoster(chatPublicPlayer.dataset.club, chatPublicPlayer.dataset.chatPublicPlayer)
    return
  }
  // 任何界面的球队名都能点开名单：世界页（非弹层/聊天抽屉内）就地展开，其它情况用弹层。
  const clubOpen = target.closest<HTMLElement>('[data-club-open]')
  if (clubOpen?.dataset.clubOpen) {
    const focusPlayer = clubOpen.dataset.focusPlayer || null
    if (clubOpen.closest('.chat-assistant-detail')) { ui.chatAssistantDetailMsgId = null; ui.chatOpen = false }
    if (ui.screen === 'world' && !clubOpen.closest('.chat-drawer, .chat-share-overlay') && !isHighLegendTier(legendTierOf(clubOpen.dataset.clubOpen))) {
      ui.worldClubId = clubOpen.dataset.clubOpen
      ui.worldPlayerId = focusPlayer
      ui.clubViewId = null
      render()
      document.getElementById(focusPlayer ? 'club-player-detail' : 'world-roster')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    } else {
      ui.clubViewId = clubOpen.dataset.clubOpen
      ui.clubViewPlayerId = focusPlayer
      render()
    }
    loadClubRoster(clubOpen.dataset.clubOpen, focusPlayer ?? undefined)
    return
  }
  const clubPlayer = target.closest<HTMLElement>('[data-club-player]')
  if (clubPlayer?.dataset.clubPlayer) {
    if (ui.screen === 'world' && ui.clubViewId === null) {
      ui.worldPlayerId = clubPlayer.dataset.clubPlayer
      render()
      document.getElementById('world-player-detail')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    } else {
      ui.clubViewId = clubPlayer.dataset.club ?? ui.clubViewId
      ui.clubViewPlayerId = clubPlayer.dataset.clubPlayer
      render()
    }
    return
  }
  const detailView = target.closest<HTMLElement>('[data-player-detail-view]')
  if (detailView?.dataset.playerDetailView && ui.detailPlayerId) {
    const view = detailView.dataset.playerDetailView
    if (view === 'profile' || view === 'performance' || view === 'chemistry' || view === 'compare') {
      if ((view === 'compare' || view === 'chemistry') && !game.roster.some(player => player.id === ui.detailPlayerId)) return
      if (view === 'compare' && !ui.playerCompareId) {
        const candidates = comparisonCandidates()
        const player = candidates.find((item) => item.id === ui.detailPlayerId)
        const others = candidates.filter((item) => item.id !== ui.detailPlayerId)
        ui.playerCompareId = (others.find((item) => !!item.positions.GK === !!player?.positions.GK) ?? others[0])?.id ?? null
      }
      ui.playerDetailView = view
      render()
    }
    return
  }
  const compareTab = target.closest<HTMLElement>('[data-player-compare-tab]')
  if (compareTab?.dataset.playerCompareTab) {
    const tab = compareTab.dataset.playerCompareTab
    if (tab === 'overview' || tab === 'attributes' || tab === 'stats' || tab === 'positions') ui.playerCompareTab = tab
    render()
    return
  }
  const performancePeriod = target.closest<HTMLElement>('[data-performance-period]')
  if (performancePeriod?.dataset.performancePeriod) {
    ui.playerPerformancePeriod = performancePeriod.dataset.performancePeriod === 'career' ? 'career' : 'season'
    render()
    return
  }
  const competition = target.closest<HTMLElement>('[data-performance-competition]')
  if (competition?.dataset.performanceCompetition) {
    const value = competition.dataset.performanceCompetition
    if (value === 'all' || value === 'league' || value === 'cup') ui.playerPerformanceCompetition = value
    render()
    return
  }
  const statsTab = target.closest<HTMLElement>('[data-player-stats-tab]')
  if (statsTab?.dataset.playerStatsTab) {
    ui.playerStatsTab = statsTab.dataset.playerStatsTab === 'career' ? 'career' : 'season'
    render()
    return
  }
  const sort = target.closest<HTMLElement>('[data-sort]')
  if (sort?.dataset.sort) {
    const key = sort.dataset.sort as SquadSortKey
    if (ui.squadSort === key) ui.squadSortDir = ui.squadSortDir === 1 ? -1 : 1
    else {
      ui.squadSort = key
      ui.squadSortDir = key === 'name' || key === 'pos' ? 1 : -1
    }
    render()
    return
  }
  const clubPos = target.closest<HTMLElement>('[data-club-pos]')
  if (clubPos?.dataset.clubPos) {
    ui.clubPos = clubPos.dataset.clubPos as typeof ui.clubPos
    ui.clubPage = 0
    render()
    return
  }
  const clubSort = target.closest<HTMLElement>('[data-club-sort]')
  if (clubSort?.dataset.clubSort) {
    const key = clubSort.dataset.clubSort as FreeTransferSortKey
    if (ui.clubSort === key) ui.clubSortDir = ui.clubSortDir === 1 ? -1 : 1
    else {
      ui.clubSort = key
      ui.clubSortDir = key === 'ca' ? -1 : 1
    }
    ui.clubPage = 0
    render()
    return
  }
  const aiSort = target.closest<HTMLElement>('[data-ai-sort]')
  if (aiSort?.dataset.aiSort) {
    const key = aiSort.dataset.aiSort as AiTransferSortKey
    if (ui.aiBuySort === key) ui.aiBuySortDir = ui.aiBuySortDir === 1 ? -1 : 1
    else {
      ui.aiBuySort = key
      ui.aiBuySortDir = key === 'ca' || key === 'value' || key === 'minutes' ? -1 : 1
    }
    ui.aiBuyPage = 0
    render()
    return
  }
  const sellPos = target.closest<HTMLElement>('[data-sell-pos]')
  if (sellPos?.dataset.sellPos) {
    ui.sellPos = sellPos.dataset.sellPos as typeof ui.sellPos
    render()
    return
  }
  const sellSort = target.closest<HTMLElement>('[data-sell-sort]')
  if (sellSort?.dataset.sellSort) {
    const key = sellSort.dataset.sellSort as SellTransferSortKey
    if (ui.sellSort === key) ui.sellSortDir = ui.sellSortDir === 1 ? -1 : 1
    else {
      ui.sellSort = key
      ui.sellSortDir = key === 'name' || key === 'pos' ? 1 : -1
    }
    render()
    return
  }
  const inventoryTab = target.closest<HTMLElement>('[data-inventory-tab]')
  if (inventoryTab?.dataset.inventoryTab) {
    ui.inventoryTab = inventoryTab.dataset.inventoryTab as InventoryTab
    render()
    return
  }
  const inventoryPos = target.closest<HTMLElement>('[data-inventory-pos]')
  if (inventoryPos?.dataset.inventoryPos) {
    ui.inventoryPos = inventoryPos.dataset.inventoryPos as typeof ui.inventoryPos
    render()
    return
  }
  const bookTier = target.closest<HTMLElement>('[data-inventory-book-tier]')
  if (bookTier?.dataset.inventoryBookTier) {
    ui.inventoryBookTier = bookTier.dataset.inventoryBookTier as typeof ui.inventoryBookTier
    render()
    return
  }
  const bookCat = target.closest<HTMLElement>('[data-inventory-book-cat]')
  if (bookCat?.dataset.inventoryBookCat) {
    ui.inventoryBookCat = bookCat.dataset.inventoryBookCat as typeof ui.inventoryBookCat
    render()
    return
  }
  const posFilter = target.closest<HTMLElement>('[data-filter-pos]')
  if (posFilter?.dataset.filterPos) {
    ui.academyPos = posFilter.dataset.filterPos as typeof ui.academyPos
    render()
    return
  }
  const bookTierControl = target.closest<HTMLElement>('[data-training-book-tier], [data-batch-book-tier], [data-batch-global-book-tier], [data-preset-book-tier]')
  const trainingBookTier = bookTierControl?.dataset.presetBookTier ?? bookTierControl?.dataset.batchGlobalBookTier ?? bookTierControl?.dataset.batchBookTier ?? bookTierControl?.dataset.trainingBookTier
  if (trainingBookTier === 'ALL' || trainingBookTier === 'rainbow' || trainingBookTier === 'gold' || trainingBookTier === 'silver') {
    if (bookTierControl?.dataset.presetBookTier) {
      if (ui.trainingBookPresetEditor) ui.trainingBookPresetEditor.tier = trainingBookTier
    } else if (bookTierControl?.dataset.batchGlobalBookTier) ui.batchGlobalBookTier = trainingBookTier
    else if (bookTierControl?.dataset.batchBookTier) ui.batchBookTier = trainingBookTier
    else ui.trainingBookTier = trainingBookTier
    render()
    return
  }
  const activity = target.closest<HTMLElement>('[data-training-activity]')
  if (activity?.dataset.trainingActivity) {
    ui.trainingActivity = activity.dataset.trainingActivity as TrainingActivityId
    ui.trainingTeammateIds = []
    render()
    return
  }
  const trainingKind = target.closest<HTMLElement>('[data-training-kind]')
  if (trainingKind?.dataset.trainingKind) {
    ui.trainingTeammateIds = []
    ui.trainingKind = trainingKind.dataset.trainingKind as TrainingActionId
    if (ui.trainingKind === 'position' && ui.trainingPlayerId) {
      const session = game.training[ui.trainingPlayerId]
      if (session?.candidate.positions.GK) ui.trainingPosition = 'GK'
      else if (ui.trainingPosition === 'GK') ui.trainingPosition = 'CM'
    }
    render()
    return
  }
  const attr = target.closest<HTMLElement>('[data-training-attr]')
  if (attr?.dataset.trainingAttr) {
    ui.trainingAttr = attr.dataset.trainingAttr as AttrKey
    render()
    return
  }
  const combo = target.closest<HTMLElement>('[data-training-combo]')
  if (combo?.dataset.trainingCombo) {
    ui.trainingCombo = combo.dataset.trainingCombo as 'attack' | 'defense'
    render()
    return
  }
  const pitchView = target.closest<HTMLElement>('[data-pitch-view]')
  if (pitchView?.dataset.pitchView === 'match' || pitchView?.dataset.pitchView === 'tracking') {
    ui.pitchView = pitchView.dataset.pitchView
    render()
    return
  }
  const speed = target.closest<HTMLElement>('[data-speed]')
  if (speed?.dataset.speed) {
    if (game.activeMatch?.context.isLeague) return
    ui.matchSpeed = Number(speed.dataset.speed)
    ui.matchStepMs = ui.matchSpeed
    stopTimer()
    render()
    return
  }
  const actionEl = target.closest<HTMLElement>('[data-action]')
  if (!actionEl || !insideStop(actionEl) || actionEl.matches(':disabled')) return
  // 整行可点的表格里还有下拉框和输入框：操作控件时不触发行动作。
  const control = target.closest('select, input, label')
  if (control && actionEl !== control && actionEl.contains(control)) return
  const action = actionEl.dataset.action
  if (!action) return
  if (actionEl.dataset.asScope !== 'match' && action.startsWith('auto-sub-') && lineupLockedNow()) {
    showNotice('阵容已锁定：开赛前 30 分钟内不能修改，比赛由服务器自动结算。')
    return
  }
  const autoSubScope = applyAutoSubAction(action, actionEl, getAutoSubDraft)
  if (autoSubScope !== null) {
    render()
    return
  }
  const playerId = actionEl.dataset.player
  const recordId = actionEl.dataset.record
  if (action === 'open-pitch-cards-practice') {
    ui.pitchCardsPracticeOpen = true
    ui.screen = 'events'
    if (isOnlineMode()) {
      void refreshPitchCardsLeaderboard().catch(() => {}).finally(() => { if (ui.screen === 'events') render() })
    }
    render()
    return
  }
  if (action.startsWith('pc-')) {
    if (pitchMovePending) return
    pitchMovePending = true
    try {
      await handlePitchCardsUiAction(action, actionEl, commitOfflineTransaction)
    } finally {
      pitchMovePending = false
      render()
    }
    return
  }
  if (action.startsWith('mp-')) {
    await handleMatchPredictionAction(action, actionEl, {
      rerender: render,
      save: () => { commitOfflineTransaction(() => ({ ok: true })) },
      showNotice,
    })
    return
  }
  switch (action) {
    case 'style-imprint-menu': {
      const menu = actionEl.nextElementSibling as HTMLElement | null
      if (!menu) break
      if (menu.matches(':popover-open')) { menu.hidePopover(); break }
      menu.showPopover()
      const anchor = actionEl.getBoundingClientRect()
      const bounds = menu.getBoundingClientRect()
      menu.style.left = `${Math.max(8, Math.min(anchor.left, window.innerWidth - bounds.width - 8))}px`
      menu.style.top = `${Math.max(8, anchor.bottom + bounds.height + 8 <= window.innerHeight ? anchor.bottom + 4 : anchor.top - bounds.height - 4)}px`
      break
    }
    case 'style-imprint-select': {
      const id = actionEl.dataset.imprint
      const player = game.roster.find(p => p.id === playerId)
      if (isDialogOpen() || !player || !isStyleImprintId(id) || player.styleImprint?.id === id) break
      if (sharedActionUnavailable()) { showNotice('联机连接已断开，请先重新连接服务器。'); render(); break }
      actionEl.closest<HTMLElement>('[popover]')?.hidePopover()
      const name = styleImprintRoute(id).name
      const confirmed = await confirmModal({ title: `选择《${name}》`, message: styleImprintConfirmMessage(player, id), confirmText: '确认选择', cancelText: '取消' })
      if (!confirmed) break
      cardActionPending = true
      try {
        if (isOnlineMode()) await selectStyleImprintOnline(player.id, id)
        else {
          const result = commitOfflineTransaction(() => selectStyleImprint(game, player.id, id))
          if (!result.ok) throw new Error(result.error)
        }
        ui.notice = `已选择《${name}》。`
      } catch (error) {
        ui.notice = error instanceof Error ? error.message : '风格烙印保存失败。'
      } finally {
        cardActionPending = false
        render()
      }
      break
    }
    case 'youth-plan':
    case 'youth-recruit_position':
    case 'youth-refresh_intake':
    case 'youth-investigate':
    case 'youth-end_investigation':
    case 'youth-sign':
    case 'youth-call_up':
    case 'youth-return':
    case 'youth-promote':
    case 'youth-rename':
    case 'youth-release': {
      if (sharedActionUnavailable()) { showNotice('联机连接已断开，请先重新连接服务器'); break }
      const kind = action.slice('youth-'.length) as YouthAction['action']
      const card = actionEl.closest('[data-youth-member]')
      const body: YouthAction = { action: kind, playerId }
      if (kind === 'plan') body.plan = {
        position: (card?.querySelector<HTMLSelectElement>('[data-youth-position]')?.value ?? '') as YouthPlan['position'],
        focus: (card?.querySelector<HTMLSelectElement>('[data-youth-focus]')?.value ?? '') as YouthPlan['focus'],
      }
      if (kind === 'recruit_position') body.position = (document.querySelector<HTMLSelectElement>('#youth-recruit-position')?.value ?? '') as YouthAction['position']
      const prospect = playerId && youthScoutBriefFor(game.youth, playerId)
      const investigation = game.youth?.scoutInvestigation
      const samePeriod = investigation && investigation.period === game.youth?.scoutReport?.period
      const retained = investigation && !samePeriod && investigation.playerId === playerId
      if (prospect && kind === 'investigate' && !await confirmModal({
        kicker: '球探报告 · 详细调查',
        title: `详细调查「${prospect.name}」？`,
        message: '36 小时后可确认潜力星级，并查看更精确的主属性和隐藏属性上限范围。每次只能调查 1 人，换期仍会保留。提前签入本期任意球员将结束调查。',
        confirmText: '开始调查',
        confirmTone: 'primary',
      })) break
      if (prospect && kind === 'end_investigation' && !await confirmModal({
        kicker: '球探报告 · 详细调查',
        title: retained ? `放弃「${prospect.name}」？` : '取消详细调查？',
        message: retained ? '原报告已过期，放弃后无法再签入此人。' : '本期名单不会改变，再次调查需要重新等待 36 小时。',
        confirmText: retained ? '放弃球员' : '停止调查',
      })) break
      if (prospect && kind === 'sign' && !await confirmModal({
        kicker: retained ? '球探报告 · 往期保留' : '球探报告 · 本期签约',
        title: `签入「${prospect.name}」？`,
        message: (retained ? '使用原报告名额，不影响新一期签约。' : '本期只能签 1 人，其他候选人将离开名单。')
          + (samePeriod || (retained && !investigation.completed) ? '这将提前结束调查。' : '') + '签入免费，不占每周招募名额。',
        confirmText: '签入青训营',
        confirmTone: 'primary',
      })) break
      const member = game.youth?.members.find(m => m.player.id === playerId)
      const guidanceWarning = member?.guidance && (isOnlineMode() ? serverNow() : Date.now()) < member.endsAt ? ' 当前青训指导将终止，不退碎片。' : ''
      if (kind === 'rename') {
        if (!member) { showNotice('球员已不在青训营，请刷新页面'); break }
        const currentName = youthPlayer(game, member).name
        const newName = await promptModal({
          kicker: '青训营',
          title: '修改青训球员名字',
          message: `最多 ${YOUTH_NAME_MAX} 个字，不可使用已有球员姓名。`,
          defaultValue: currentName,
          placeholder: '输入新名字',
          maxLength: YOUTH_NAME_MAX,
          confirmText: '保存名字',
          confirmTone: 'primary',
        })
        if (newName === null) break
        body.name = newName
      } else if (kind === 'promote') {
        if (!member) { showNotice('球员已不在青训营，请刷新页面'); break }
        const currentName = youthPlayer(game, member).name
        const newName = await promptModal({
          kicker: '青训营 · 正式提拔',
          title: `确认正式提拔「${currentName}」？`,
          message: `入队后姓名将固定、不可退回青训；若尚未到毕业期，仍会按原定潜力继续成长基础属性（不可再调整青训培养方向）；将开放球员卡培养并签订低薪合同。如需改名请在下方输入（最多 ${YOUTH_NAME_MAX} 个字，不可重名），留空则保留原名。${guidanceWarning}`,
          defaultValue: '',
          placeholder: `留空保留「${currentName}」`,
          maxLength: YOUTH_NAME_MAX,
          confirmText: '确认提拔',
          confirmTone: 'primary',
        })
        if (newName === null) break
        if (newName.trim()) body.name = newName
      }
      if (kind === 'release' && !await confirmModal({
        kicker: '青训营 · 解约确认',
        title: `确定放弃「${member ? youthPlayer(game, member).name : '该青年球员'}」？`,
        message: `解约不返金币、材料或球员卡，也不会补发新人。${guidanceWarning}`,
        confirmText: '确认解约',
        confirmTone: 'danger',
      })) break
      if (kind === 'refresh_intake' && !await confirmModal({
        kicker: '青训营 · 刷新招募',
        title: '确认使用 1 张青训招募刷新券？',
        message: '将更换本期候选人；未签约的补偿候选和已使用的名额会保留。',
        confirmText: '确认刷新',
        confirmTone: 'primary',
      })) break
      const messages: Record<YouthAction['action'], string> = {
        investigate: '已开始详细调查，36 小时后送达报告。', end_investigation: '已结束调查。',
        refresh_intake: '已使用青训招募刷新券，本期候选人已更新。', plan: '培养方向已保存，下个周期生效。', recruit_position: '下期招募方向已保存。', sign: '青年已免费加入青训营。', call_up: '已临时征召，可到战术页安排上场。', return: '已返回青训营，体能和伤停保留。', promote: '已正式提拔，可以开始培养角色卡。', rename: '青训球员姓名已保存。', release: '已解约。', buy_guidance: '已兑换青训指导。' }
      cardActionPending = true
      try {
        if (isOnlineMode()) {
          ui.notice = '正在提交青训操作，请稍候…'
          render()
          await youthActionOnline(body)
        } else {
          const result = commitOfflineTransaction(() => applyYouthAction(game, body, Date.now()))
          if (!result.ok) throw new Error(result.error)
        }
        if (kind === 'call_up' || kind === 'return' || kind === 'promote' || kind === 'release') {
          ui.lineupDraft = null
          ui.autoSubsDraft = null
        }
        ui.notice = messages[kind]
      } catch (error) {
        ui.notice = error instanceof Error ? error.message : '青训操作失败，请刷新检查'
      } finally {
        cardActionPending = false
        render()
      }
      break
    }
    case 'buy-youth-guidance': {
      const guidanceId = actionEl.dataset.guidance
      if (!isYouthGuidanceId(guidanceId)) break
      if (sharedActionUnavailable()) { showNotice('联机连接已断开，请先重新连接服务器'); break }
      const select = actionEl.closest('[data-shop-guidance]')?.querySelector<HTMLSelectElement>('select[data-shop-youth-player]')
        ?? document.querySelector<HTMLSelectElement>(`#shop-youth-${guidanceId}`)
      const playerId = actionEl.dataset.player ?? (select?.value || ui.shopYouthPlayerIds[guidanceId])
      const member = game.youth?.members.find(m => m.player.id === playerId)
      if (!member || !playerId) break
      ui.shopYouthPlayerIds[guidanceId] = playerId
      const { name, price } = YOUTH_GUIDANCE_OFFERS[guidanceId]
      const useTicket = guidanceId === 'elite' && (game.youthEliteGuidanceTickets ?? 0) > 0
      if (!await confirmModal({
        kicker: '青训指导',
        title: useTicket ? '确认使用特级指导券？' : `确认兑换${name}？`,
        message: useTicket
          ? `使用 1 张免费特级指导券为「${member.player.name}」提供特级指导？`
          : `确定花费 ${price} 碎片为「${member.player.name}」兑换${name}？兑换后立即使用。`,
        confirmText: useTicket ? '确认使用' : '确认兑换',
        confirmTone: 'primary',
      })) break
      const body: YouthAction = useTicket
        ? { action: 'buy_guidance', playerId, guidanceId, ticketOnly: true }
        : { action: 'buy_guidance', playerId, guidanceId }
      cardActionPending = true
      try {
        if (isOnlineMode()) {
          ui.notice = '正在兑换青训指导，请稍候…'
          render()
          await youthActionOnline(body)
        } else {
          const result = commitOfflineTransaction(() => applyYouthAction(game, body))
          if (!result.ok) throw new Error(result.error)
        }
        delete ui.shopYouthPlayerIds[guidanceId]
        ui.notice = `「${member.player.name}」已获得${name}。`
      } catch (error) {
        ui.notice = error instanceof Error ? error.message : '青训指导兑换失败'
      } finally {
        cardActionPending = false
        render()
      }
      break
    }
    case 'buy-shop-book': {
      const skillId = actionEl.dataset.skill ?? ''
      if (!skillId) break
      if (sharedActionUnavailable()) { showNotice('联机连接已断开，请先重新连接服务器'); break }
      cardActionPending = true
      try {
        if (isOnlineMode()) {
          ui.notice = '正在兑换技能书，请稍候…'
          render()
          await buyShopBookOnline(skillId)
        } else {
          const result = commitOfflineTransaction(() => buyShopBook(game, skillId))
          if (!result.ok) throw new Error(result.error)
        }
        const name = SKILLS[skillId as SkillId]?.name ?? skillId
        ui.notice = `已兑换技能书《${name}》，可前往培养页配置。`
      } catch (error) {
        ui.notice = error instanceof Error ? error.message : '技能书兑换失败'
      } finally {
        cardActionPending = false
        render()
      }
      break
    }
    case 'kit-studio-tab': {
      const tab = actionEl.dataset.kitTab
      if (tab === 'template' || tab === 'pattern' || tab === 'decal' || tab === 'color') ui.kitStudioTab = tab
      render()
      break
    }
    case 'kit-preview': {
      const slot = actionEl.dataset.cosmeticSlot
      const id = actionEl.dataset.cosmeticId ?? ''
      if (slot !== 'equippedKitPattern' && slot !== 'equippedKitTemplate' && slot !== 'equippedKitDecal') break
      if (ui.kitPreview[slot] === id) delete ui.kitPreview[slot]
      else ui.kitPreview[slot] = id
      render()
      break
    }
    case 'kit-preview-clear': {
      ui.kitPreview = {}
      render()
      break
    }
    case 'buy-shop-item':
    case 'heal-minor-injury':
    case 'use-pro-medical-team':
    case 'equip-club-cosmetics': {
      if (sharedActionUnavailable()) { showNotice('联机连接已断开，请先重新连接服务器'); break }
      const itemId = actionEl.dataset.item ?? ''
      const player = game.roster.find(item => item.id === playerId)
      const slot = actionEl.dataset.cosmeticSlot as keyof PublicClubCosmetics
      const changes = { [slot]: actionEl.dataset.cosmeticId || null }
      if (action === 'equip-club-cosmetics') {
        delete ui.kitPreview[slot as keyof typeof ui.kitPreview]
        clearKitColorDraft()
      }
      const itemName = kitTemplate(itemId)?.name
        ?? (Object.hasOwn(SHOP_TICKET_OFFERS, itemId) ? SHOP_TICKET_OFFERS[itemId as ShopTicketId].name : undefined)
        ?? shopBreakthroughBookOffer(itemId)?.name
      if (action === 'buy-shop-item' && !itemName) break
      if (action === 'heal-minor-injury' && (!player || !await confirmModal({
        kicker: '队医室',
        title: '确认使用轻伤快速理疗券？',
        message: `使用 1 张轻伤快速理疗券让「${player.name}」立即恢复出战资格？`,
        confirmText: '确认治疗',
        confirmTone: 'primary',
      }))) break
      if (action === 'use-pro-medical-team' && (!player || !await confirmModal({
        kicker: '队医室',
        title: '确认使用专业医疗团队？',
        message: `使用 1 份专业医疗团队，把「${player.name}」的剩余伤停缩短至 24 小时？`,
        confirmText: '确认使用',
        confirmTone: 'primary',
      }))) break
      cardActionPending = true
      try {
        if (isOnlineMode()) {
          ui.notice = '正在提交，请稍候…'
          render()
          if (action === 'buy-shop-item') await buyShopItemOnline(itemId)
          else if (action === 'heal-minor-injury') await healMinorInjuryOnline(player!.id)
          else if (action === 'use-pro-medical-team') await useProMedicalTeamOnline(player!.id)
          else await equipClubCosmeticsOnline(changes)
        } else {
          const result = commitOfflineTransaction(() => action === 'buy-shop-item' ? buyShopItem(game, itemId)
            : action === 'heal-minor-injury' ? healMinorInjury(game, player!.id)
              : action === 'use-pro-medical-team' ? useProMedicalTeam(game, player!.id)
                : equipClubCosmetics(game, changes))
          if (!result.ok) throw new Error(result.error)
        }
        ui.notice = action === 'buy-shop-item' ? `已兑换「${itemName}」。`
          : action === 'heal-minor-injury' ? `「${player!.name}」已恢复出战资格。`
            : action === 'use-pro-medical-team' ? `「${player!.name}」的剩余伤停已缩短至 24 小时。` : '俱乐部外观已更新。'
      } catch (error) {
        ui.notice = error instanceof Error ? error.message : '操作失败，请刷新检查'
      } finally {
        cardActionPending = false
        render()
      }
      break
    }
    case 'use-attr-breakthrough-book': {
      const attr = actionEl.dataset.attr as AttrKey | undefined
      if (!attr || !SHOP_BREAKTHROUGH_BOOK_ATTRS.includes(attr)) break
      if (sharedActionUnavailable()) { showNotice('联机连接已断开，请先重新连接服务器'); break }
      const select = actionEl.closest('[data-shop-breakthrough]')?.querySelector<HTMLSelectElement>('select[data-shop-breakthrough-player]')
        ?? document.querySelector<HTMLSelectElement>(`#shop-breakthrough-${attr}`)
      const targetPlayerId = actionEl.dataset.player ?? (select?.value || ui.shopBreakthroughPlayerIds[attr])
      const targetPlayer = game.roster.find((item) => item.id === targetPlayerId)
      if (!targetPlayer || !targetPlayerId) break
      ui.shopBreakthroughPlayerIds[attr] = targetPlayerId
      const usedBefore = playerAttrBreakthroughCount(targetPlayer, attr)
      const label = attrLabel(attr)
      if (!await confirmModal({
        kicker: '属性突破书',
        title: `确认强化「${targetPlayer.name}」？`,
        message: `将使用 1 本${label}突破书（上限 +100，当前已突破 ${usedBefore}/${MAX_ATTR_BREAKTHROUGHS_PER_ATTR} 次）。`,
        confirmText: '确认使用',
        confirmTone: 'primary',
      })) break
      cardActionPending = true
      try {
        let outcome: { playerName: string; attr: AttrKey; amount: number; effectiveAmount: number; usedCount: number; limit: number }
        if (isOnlineMode()) {
          ui.notice = '正在使用属性突破书，请稍候…'
          render()
          outcome = await useAttrBreakthroughBookOnline(targetPlayerId, attr)
        } else {
          const res = commitOfflineTransaction(() => useAttrBreakthroughBook(game, targetPlayerId, attr))
          if (!res.ok) throw new Error(res.error)
          outcome = res
        }
        const capNote = outcome.effectiveAmount < outcome.amount ? '，受 +500 总上限奖励封顶' : ''
        ui.notice = `${outcome.playerName} 的${attrLabel(outcome.attr)}上限 +${outcome.effectiveAmount}（已突破 ${outcome.usedCount}/${outcome.limit} 次${capNote}）。`
      } catch (error) {
        ui.notice = error instanceof Error ? error.message : '使用属性突破书失败，请刷新检查'
      } finally {
        cardActionPending = false
        render()
      }
      break
    }
    case 'claim-achievement':
    case 'claim-achievement-all': {
      const achievementId = action === 'claim-achievement' ? (actionEl.dataset.achievement ?? '') : ''
      if (action === 'claim-achievement' && !achievementId) break
      if (sharedActionUnavailable()) { showNotice('联机连接已断开，请先重新连接服务器'); break }
      cardActionPending = true
      try {
        if (isOnlineMode()) {
          ui.notice = '正在领取成就奖励，请稍候…'
          render()
        }
        const result = isOnlineMode() ? await claimAchievementOnline(achievementId || undefined)
          : commitOfflineTransaction(() => achievementId ? claimAchievement(game, achievementId) : claimAllAchievements(game))
        if (!result.ok) throw new Error(result.error)
        const parts = achievementClaimNotice(result)
        ui.notice = parts.length ? `成就奖励已领取：${parts.join('，')}。` : '成就奖励已领取。'
      } catch (error) {
        ui.notice = error instanceof Error ? error.message : '领取成就奖励失败'
      } finally {
        cardActionPending = false
        render()
      }
      break
    }
    case 'club-search':
      ui.clubSearch = (document.getElementById('club-search') as HTMLInputElement | null)?.value ?? ''
      ui.clubPage = 0
      render()
      break
    case 'toggle-club-talent-watch':
      ui.clubTalentWatchOnly = !ui.clubTalentWatchOnly
      ui.clubPage = 0
      render()
      break
    case 'club-prev':
    case 'club-next':
      ui.clubPage = Math.max(0, ui.clubPage + (action === 'club-next' ? 1 : -1))
      render()
      break
    case 'ai-buy-refresh':
      if (isOnlineMode()) void refreshAITransferMarket()
      break
    case 'ai-buy-prev':
    case 'ai-buy-next':
      ui.aiBuyPage = Math.max(0, ui.aiBuyPage + (action === 'ai-buy-next' ? 1 : -1))
      render()
      break
    case 'offer-accept':
    case 'offer-reject':
    case 'offer-reject-lock': {
      const offerId = actionEl.dataset.offer
      const offer = game.transferOffers?.find((item) => item.id === offerId)
      if (!offerId || !offer) break
      const accept = action === 'offer-accept'
      const markNotForSale = action === 'offer-reject-lock'
      const unhappyPct = Math.round(UNHAPPY_ENERGY_RATE * 100)
      const netPreview = Math.floor(offer.amount * (1 - TRANSFER_SOLIDARITY_TAX_RATE))
      if (accept && !await confirmModal({
        kicker: '收到的转会报价',
        title: offer.swapPlayer ? `确认接受 ${offer.clubName} 的球员互换报价？` : `确认接受 ${offer.clubName} 的报价？`,
        message: offer.swapPlayer
          ? `将送出 ${offer.playerName} 给 ${offer.clubName}，换回 ${offer.swapPlayer.playerName}（${offer.swapPlayer.position} · 原始 CA ${offer.swapPlayer.baseCa}）${offer.amount > 0 ? ` + 现金 ${offer.amount.toLocaleString()}（扣 8% 团结税后实收 ${netPreview.toLocaleString()}）` : ''}，成交后立即生效。`
          : `将以 ${offer.amount.toLocaleString()} 把 ${offer.playerName} 卖给 ${offer.clubName}（扣 8% 团结税后实收 ${netPreview.toLocaleString()}），成交后立即到账。`,
        confirmText: '确认接受',
        confirmTone: 'primary',
      })) break
      if (!accept && !markNotForSale && isHighOffer(offer, game)) {
        // S5：高价拒绝进入「办公室面谈对话」，不预先弹窗吓阻
      } else if (!accept && markNotForSale && !await confirmModal({
        kicker: '设为非卖品',
        title: `确认拒绝 ${offer.clubName} 并设非卖？`,
        message: `将拒绝 ${offer.clubName} 的报价并把 ${offer.playerName} 设为非卖品，之后不再收到 AI 报价。`,
        confirmText: '拒绝并设非卖',
        confirmTone: 'danger',
      })) break
      cardActionPending = true
      try {
        if (isOnlineMode()) {
          ui.notice = '正在处理转会报价，请稍候…'
          render()
          const next = await respondOfferOnline(offerId, accept, markNotForSale)
          const msg = accept
            ? (offer.swapPlayer
              ? `互换成交：送出 ${offer.playerName}，获得 ${offer.swapPlayer.playerName}${offer.amount > 0 ? ` + 税后现金 ${netPreview.toLocaleString()}` : ''}。`
              : `${offer.playerName} 已转会 ${offer.clubName}，税后实收 ${netPreview.toLocaleString()}。`)
            : next.offerOfficeDialog?.offerId === offerId
              ? `${offer.playerName} 请求与你进行办公室面谈（可选加薪续约、设心理标价或强硬拒绝）。`
              : markNotForSale
                ? `已拒绝 ${offer.clubName} 的报价，并将 ${offer.playerName} 设为非卖品。`
                : `已拒绝 ${offer.clubName} 的报价。`
          applyOnlineGame(next, msg)
        } else {
          const at = Date.now()
          const buyer = localMarketClubs(game, at).find((club) => club.id === offer.clubId)
          const result = respondToOffer(game, offerId, accept, at, buyer, game.season.index, markNotForSale, game.season.round)
          if (!result.ok) {
            if (result.withdrawn || result.stateChanged) persist()
            showNotice(result.error ?? '操作失败')
            break
          }
          ui.lineupDraft = null
          ui.autoSubsDraft = null
          persist()
          const msg = accept
            ? `${offer.playerName} 已转会 ${offer.clubName}，税后实收 ${(result.netReceived ?? netPreview).toLocaleString()}。`
            : result.officeDialog
              ? `${offer.playerName} 请求与你进行办公室面谈，请在上方选择留人或标价方案。`
              : markNotForSale
                ? `已拒绝并将 ${offer.playerName} 设为非卖品。`
                : result.unhappy
                  ? `已拒绝。${offer.playerName} 短暂不满 ${UNHAPPY_HOURS} 小时，精力恢复降至 ${unhappyPct}%。`
                  : `已拒绝 ${offer.clubName} 的报价。`
          showNotice(msg)
        }
      } catch (error) {
        showNotice(error instanceof Error ? error.message : '操作失败')
      } finally {
        cardActionPending = false
        render()
      }
      break
    }
    case 'ffp-auto-cards': {
      try {
        if (isOnlineMode()) {
          const next = await autoOptimizeFfpCardsOnline()
          applyOnlineGame(next, '已完成智能压帽配卡优化。')
        } else {
          const res = autoOptimizeFfpCards(game)
          if (res.changed > 0) persist()
          showNotice(res.message)
        }
      } catch (err) {
        showNotice(err instanceof Error ? err.message : '压帽配卡失败')
      }
      break
    }
    case 'ffp-compliance-reset': {
      if (!await confirmModal({
        kicker: 'FFP 主动降帽整改',
        title: '确定提交主动降帽整改？',
        message: '提交后将清除近期 4 轮 CA 峰值记忆，并锁定超帽调节球员 6 轮不可再升卡（每季限 2 次）。',
        confirmText: '确定提交',
        confirmTone: 'primary',
      })) break
      try {
        if (isOnlineMode()) {
          const next = await executeFfpComplianceResetOnline()
          applyOnlineGame(next, '已提交降帽整改，4 轮滚动峰值已重置并锁定升卡 6 轮。')
        } else {
          const res = executeFfpComplianceReset(game)
          if (!res.ok) { showNotice(res.error ?? '整改失败'); break }
          persist()
          showNotice(`已提交降帽整改（影响 ${res.affected ?? 0} 名球员），计帽峰值已清除。`)
        }
      } catch (err) {
        showNotice(err instanceof Error ? err.message : '降帽整改失败')
      }
      break
    }
    case 'ffp-save-registration': {
      const accountId = isOnlineMode() ? onlineState.user?.id : undefined
      const ids = ui.ffpRegDraft ?? resolveFfpRegistration(game.roster, game.ffp?.registeredIds, game.lineup, ffpClubContext(game, accountId)).seniorIds
      try {
        if (isOnlineMode()) {
          const next = await setFfpRegistrationOnline(ids)
          ui.ffpRegDraft = null
          applyOnlineGame(next, `已保存 FFP ${ids.length} 名成年联赛注册名单（本队青训与 U20 免占名额）。`)
        } else {
          const res = setFfpRegistration(game, ids, Date.now(), accountId)
          if (!res.ok) { showNotice(res.error ?? '注册保存失败'); break }
          ui.ffpRegDraft = null
          persist()
          showNotice(`已保存 FFP ${ids.length} 名成年联赛注册名单（本队青训与 U20 免占名额）。`)
        }
      } catch (err) {
        showNotice(err instanceof Error ? err.message : '注册保存失败')
      }
      break
    }
    case 'ffp-reset-registration':
      ui.ffpRegDraft = null
      render()
      break
    case 'ffp-pay-arrears': {
      try {
        if (isOnlineMode()) {
          const next = await payFfpTaxArrearsOnline()
          applyOnlineGame(next, '已清缴 FFP 和解欠税。')
        } else {
          const res = payFfpTaxArrears(game)
          if (!res.ok) { showNotice(res.error ?? '缴税失败'); break }
          persist()
          showNotice(`已缴纳 FFP 欠税 ${(res.paid ?? 0).toLocaleString()}。`)
        }
      } catch (err) {
        showNotice(err instanceof Error ? err.message : '缴税失败')
      }
      break
    }
    case 'pay-transfer-debt-arrears': {
      try {
        if (isOnlineMode()) {
          const next = await payTransferDebtArrearsOnline()
          applyOnlineGame(next, '已还清转会分期欠款，买人限制已解除。')
        } else {
          const res = payTransferDebtArrears(game)
          if (!res.ok) { showNotice(res.error ?? '还款失败'); break }
          persist()
          showNotice(`已还清转会分期欠款 ${(res.paid ?? 0).toLocaleString()}，买人限制已解除。`)
        }
      } catch (err) {
        showNotice(err instanceof Error ? err.message : '还款失败')
      }
      break
    }
    case 'board-extra-budget': {
      try {
        if (isOnlineMode()) {
          const next = await requestExtraBudgetOnline()
          applyOnlineGame(next, '董事会已批准追加本赛季额外转会预算。')
        } else {
          const res = requestExtraTransferBudget(game)
          if (!res.ok) { showNotice(res.error ?? '申请被拒绝'); break }
          persist()
          showNotice(`董事会已批准追加额外转会预算 +${(res.added ?? 0).toLocaleString()}。`)
        }
      } catch (err) {
        showNotice(err instanceof Error ? err.message : '申请额外预算失败')
      }
      break
    }
    case 'radar-filter': {
      const f = actionEl.dataset.filter as RadarQuickFilter | undefined
      if (f) { ui.radarFilter = f; ui.aiBuyPage = 0; render() }
      break
    }
    case 'toggle-quick-clear':
      ui.quickClearOpen = !ui.quickClearOpen
      render()
      break
    case 'offer-player-out': {
      if (!playerId) break
      const askEl = document.querySelector<HTMLInputElement>(`[data-sell-asking="${CSS.escape(playerId)}"]`)
      const askingPrice = askEl && Number.isFinite(askEl.valueAsNumber) && askEl.valueAsNumber > 0 ? Math.round(askEl.valueAsNumber) : undefined
      try {
        if (isOnlineMode()) {
          let blockedReason: string | undefined
          let count = 0
          const next = await offerPlayerOutOnline({ playerId, askingPrice }, (res) => {
            const payload = res as { offers?: unknown[]; blockedReason?: string }
            count = payload.offers?.length ?? 0
            blockedReason = payload.blockedReason
          })
          applyOnlineGame(next, count > 0 ? `成功向全服 AI 推荐，收到 ${count} 份正式报价（请在「报价与对话」查看）！` : (blockedReason ?? '暂无俱乐部响应本次推荐。'))
        } else {
          const clubs = localMarketClubs(game, Date.now())
          const out = offerPlayerOutToClubs({ game, playerId, clubs, askingPrice })
          if (!out.ok) { showNotice(out.error ?? '推荐失败'); break }
          persist()
          showNotice(out.offers.length > 0 ? `成功推荐，已收到 ${out.offers.length} 份竞争报价！` : (out.blockedReason ?? '暂无合适俱乐部报价。'))
        }
      } catch (err) {
        showNotice(err instanceof Error ? err.message : '向俱乐部推荐失败')
      }
      break
    }
    case 'offer-bidwar': {
      const offerId = actionEl.dataset.offer
      if (!offerId) break
      try {
        if (isOnlineMode()) {
          let count = 0
          let blocked: string | undefined
          const next = await offerBidwarOnline(offerId, (res) => {
            const payload = res as { offers?: unknown[]; blockedReason?: string }
            count = payload.offers?.length ?? 0
            blocked = payload.blockedReason
          })
          applyOnlineGame(next, count > 0 ? `成功吸引 ${count} 家新俱乐部加入竞价！` : (blocked ?? '暂未吸引到更高竞价的买家。'))
        } else {
          const out = offerOutAtExistingOffer({ game, offerId, clubs: localMarketClubs(game, Date.now()) })
          if (!out.ok) { showNotice(out.error ?? '操作失败'); break }
          persist()
          showNotice(out.offers.length > 0 ? `已吸引 ${out.offers.length} 家俱乐部加价竞争！` : (out.blockedReason ?? '暂未吸引到更多买家。'))
        }
      } catch (err) {
        showNotice(err instanceof Error ? err.message : '引发竞价失败')
      }
      break
    }
    case 'offer-counter-open': {
      const offerId = actionEl.dataset.offer
      const offer = offerId ? game.transferOffers?.find(o => o.id === offerId) : undefined
      if (!offer) break
      ui.offerCounterDraft = { offerId: offer.id, upfront: Math.round(offer.amount * 1.08 / 1000) * 1000, instTotal: 0, sellOnPct: 0 }
      render()
      break
    }
    case 'offer-counter-preset': {
      const offerId = actionEl.dataset.offer
      const pctNum = Number(actionEl.dataset.pct)
      const offer = offerId ? game.transferOffers?.find(o => o.id === offerId) : undefined
      if (!offer || !Number.isFinite(pctNum)) break
      ui.offerCounterDraft = {
        offerId: offer.id,
        upfront: Math.round((offer.amount * (1 + pctNum / 100)) / 1000) * 1000,
        instTotal: ui.offerCounterDraft?.offerId === offer.id ? ui.offerCounterDraft.instTotal : 0,
        sellOnPct: ui.offerCounterDraft?.offerId === offer.id ? ui.offerCounterDraft.sellOnPct : 0,
      }
      render()
      break
    }
    case 'offer-counter-close':
      ui.offerCounterDraft = null
      render()
      break
    case 'offer-counter-submit': {
      const draft = ui.offerCounterDraft
      if (!draft) break
      const structured = {
        upfront: draft.upfront,
        ...(draft.instTotal > 0 ? { installments: { seasons: 2 as const, total: draft.instTotal } } : {}),
        ...(draft.sellOnPct > 0 ? { sellOnProfitPct: draft.sellOnPct } : {}),
      }
      try {
        if (isOnlineMode()) {
          let msg = '还价已提交。'
          const next = await counterOfferOnline(draft.offerId, structured, (res) => {
            const payload = res as { status?: string; netReceived?: number; offer?: { note?: string } }
            msg = payload.status === 'accepted'
              ? `对方接受还价并签约成交，实收 ${(payload.netReceived ?? 0).toLocaleString()}！`
              : (payload.offer?.note ?? msg)
          })
          ui.offerCounterDraft = null
          applyOnlineGame(next, msg)
        } else {
          const offer = game.transferOffers?.find(o => o.id === draft.offerId)
          const buyer = offer ? localMarketClubs(game, Date.now()).find(c => c.id === offer.clubId) : undefined
          const res = counterIncomingOffer({ game, offerId: draft.offerId, counter: structured, buyer })
          if (!res.ok) { showNotice(res.error ?? '还价无效'); break }
          ui.offerCounterDraft = null
          persist()
          showNotice(res.status === 'accepted' ? `还价达成成交，实收 ${(res.netReceived ?? 0).toLocaleString()}！` : (res.offer?.note ?? '已收到还价反馈。'))
        }
      } catch (err) {
        showNotice(err instanceof Error ? err.message : '提交还价失败')
      }
      break
    }
    case 'satisfaction-dialogue': {
      if (satisfactionDialogueBusy) break
      const choice = actionEl.dataset.choice as 'explain' | 'promise-playing-time' | 'promise-release' | 'renew' | 'lower-role' | 'hard-reject' | undefined
      const playerId = actionEl.dataset.player ?? ''
      const concernId = actionEl.dataset.concern ?? ''
      if (!choice || !playerId || !concernId) break
      const askInput = actionEl.closest('.satisfaction-concern')?.querySelector<HTMLInputElement>('[data-satisfaction-asking]')
      const askingPrice = askInput && Number.isFinite(askInput.valueAsNumber) ? Math.round(askInput.valueAsNumber) : undefined
      const newRole = actionEl.dataset.newRole === 'star' || actionEl.dataset.newRole === 'first-team' || actionEl.dataset.newRole === 'rotation' || actionEl.dataset.newRole === 'prospect'
        ? actionEl.dataset.newRole
        : undefined
      satisfactionDialogueBusy = true
      try {
        if (isOnlineMode()) {
          const membershipId = game.satisfaction?.[playerId]?.membershipId
          const next = await resolveSatisfactionDialogueOnline({
            playerId,
            choice,
            concernId,
            ...(membershipId ? { membershipId } : {}),
            ...(askingPrice !== undefined ? { askingPrice } : {}),
            ...(newRole ? { newRole } : {}),
          })
          applyOnlineGame(next, choice === 'renew' ? '续约提议已记录，请前往「俱乐部 → 合同与工资」完成签字。' : '已处理球员沟通。')
        } else {
          const res = applySatisfactionDialogueAction(game, {
            playerId,
            choice,
            concernId,
            ...(askingPrice !== undefined ? { askingPrice } : {}),
            ...(newRole ? { newRole } : {}),
          })
          if (!res.ok) { showNotice(res.message ?? '当前无法进行这项沟通'); break }
          persist()
          showNotice(res.message ?? '已处理球员沟通。')
        }
        if (choice === 'renew') {
          ui.clubTab = 'contracts'
          go('club')
        }
      } catch (err) {
        showNotice(err instanceof Error ? err.message : '球员沟通失败')
      } finally {
        satisfactionDialogueBusy = false
      }
      break
    }
    case 'office-dialog-choice': {
      const choice = actionEl.dataset.choice as 'renew' | 'set-asking' | 'hard-reject' | undefined
      if (!choice) break
      const askInput = document.querySelector<HTMLInputElement>('[data-office-asking]')
      const askingPrice = askInput && Number.isFinite(askInput.valueAsNumber) ? Math.round(askInput.valueAsNumber) : undefined
      try {
        if (isOnlineMode()) {
          const next = await resolveOfficeDialogOnline(choice, askingPrice)
          ui.officeDialogAskingDraft = ''
          if (choice === 'renew') ui.clubTab = 'contracts'
          applyOnlineGame(next, choice === 'renew' ? '请前往「俱乐部 → 合同与工资」完成续约加薪。' : choice === 'set-asking' ? '已承诺心理标价放行，零精力惩罚。' : '已强硬拒绝，球员进入 4 小时短暂不满。')
          if (choice === 'renew') go('club')
        } else {
          const res = resolveOfferOfficeDialog(game, choice, askingPrice)
          if (!res.ok) { showNotice(res.error ?? '处理失败'); break }
          ui.officeDialogAskingDraft = ''
          persist()
          if (choice === 'renew') {
            ui.clubTab = 'contracts'
            go('club')
          }
          showNotice(res.message)
        }
      } catch (err) {
        showNotice(err instanceof Error ? err.message : '办公室对话处理失败')
      }
      break
    }
    case 'transfer-intel': {
      const teamId = actionEl.dataset.team ?? ''
      if (!teamId || !playerId) break
      openNegotiation('club', playerId, teamId)
      if (isOnlineMode()) {
        void fetchTransferIntelOnline(teamId, playerId).then((intel) => {
          if (ui.negotiation && ui.negotiation.playerId === playerId && ui.negotiation.clubId === teamId) {
            ui.negotiation.clubIntel = intel.clubIntel
            ui.negotiation.agentIntel = intel.agentIntel
            ui.negotiation.wage = intel.agentIntel.demands.expectedWage
            ui.negotiation.signingFee = intel.agentIntel.demands.expectedSigningFee
            render()
          }
        }).catch(() => {})
      } else if (ui.negotiation) {
        const team = worldTransferTeams(game).find(t => t.id === teamId)
        const p = team?.players.find(x => x.id === playerId)
        if (team && p) {
          ui.negotiation.clubIntel = enquireClubTransfer(game, team, p)
          ui.negotiation.agentIntel = askAgentAvailability(game, p)
          render()
        }
      }
      break
    }
    case 'trigger-clause': {
      const teamId = actionEl.dataset.team ?? ''
      if (!teamId || !playerId) break
      try {
        if (isOnlineMode()) {
          let session: unknown
          const next = await triggerReleaseClauseOnline(teamId, playerId, (res) => {
            session = (res as { session?: unknown }).session
          })
          applyOnlineGame(next)
          openNegotiation('club', playerId, teamId)
          if (ui.negotiation && session) {
            ui.negotiation.session = session as typeof ui.negotiation.session
            const clause = ui.negotiation.session!.reservationPrice
            ui.negotiation.asking = clause
            ui.negotiation.offer = clause
            ui.negotiation.upfront = clause
          }
          render()
        } else {
          const team = worldTransferTeams(game).find(t => t.id === teamId)
          const p = team?.players.find(x => x.id === playerId)
          if (!team || !p) break
          const res = startReleaseClauseNegotiation({ game, team, player: p })
          if (!res.ok || !res.session) { showNotice(res.error ?? '解约金激活失败'); break }
          openNegotiation('club', playerId, teamId)
          if (ui.negotiation) {
            ui.negotiation.session = res.session
            ui.negotiation.asking = res.session.reservationPrice
            ui.negotiation.offer = res.session.reservationPrice
            ui.negotiation.upfront = res.session.reservationPrice
          }
          render()
        }
      } catch (err) {
        showNotice(err instanceof Error ? err.message : '触发解约金失败')
      }
      break
    }
    case 'sign-bosman': {
      const teamId = actionEl.dataset.team ?? ''
      if (!teamId || !playerId) break
      try {
        if (isOnlineMode()) {
          let session: unknown
          const next = await signBosmanOnline(teamId, playerId, (res) => {
            session = (res as { session?: unknown }).session
          })
          applyOnlineGame(next)
          openNegotiation('pre-contract', playerId, teamId)
          if (ui.negotiation && session) ui.negotiation.session = session as typeof ui.negotiation.session
          render()
        } else {
          const team = worldTransferTeams(game).find(t => t.id === teamId)
          const p = team?.players.find(x => x.id === playerId)
          if (!team || !p) break
          const res = startBosmanNegotiation({ game, team, player: p })
          if (!res.ok || !res.session) { showNotice(res.error ?? '无法免签预签'); break }
          openNegotiation('pre-contract', playerId, teamId)
          if (ui.negotiation) ui.negotiation.session = res.session
          render()
        }
      } catch (err) {
        showNotice(err instanceof Error ? err.message : '免签预签失败')
      }
      break
    }
    case 'loan-in-player': {
      const teamId = actionEl.dataset.team ?? ''
      if (!teamId || !playerId) break
      if (!await confirmModal({
        kicker: '球员租入确认',
        title: '确认向该俱乐部申请赛季租借？',
        message: '租入后按 75% 承担周薪并承诺主力轮换定位，赛季末自动归队（若产生租借费将直接扣除）。',
        confirmText: '确认租入',
        confirmTone: 'primary',
      })) break
      try {
        if (isOnlineMode()) {
          ui.notice = '正在申请租借，请稍候…'
          render()
          const next = await loanActionOnline({ action: 'loan-in', teamId, playerId, wageShare: 0.75, promisedRole: 'first-team' })
          applyOnlineGame(next, '租借完成！球员已加入你的阵容，赛季末归队。')
          void refreshAITransferMarket()
        } else {
          const team = worldTransferTeams(game).find(t => t.id === teamId)
          const p = team?.players.find(x => x.id === playerId)
          if (!team || !p) break
          const res = loanInFromAIClub({ game, team, player: p, wageShare: 0.75, promisedRole: 'first-team' })
          if (!res.ok) { showNotice(res.error ?? '租借失败'); break }
          persist()
          showNotice(`成功租入 ${p.name}（赛季末归队）。`)
        }
      } catch (err) {
        showNotice(err instanceof Error ? err.message : '租入失败')
      }
      break
    }
    case 'loan-out-player': {
      if (!playerId) break
      const player = game.roster.find(p => p.id === playerId)
      if (!player) break
      if (game.activeMatch) {
        showNotice('比赛进行中不能外租')
        break
      }
      if (isOnlineMode() && lineupLockState(game, serverNow()).locked) {
        showNotice('阵容已锁定，开赛前 30 分钟内不能外租')
        break
      }
      const inStarters = game.lineup.starters.some(slot => slot.playerId === player.id)
      const inBench = game.lineup.bench.includes(player.id)
      const isNotForSale = isPlayerNotForSale(game, player.id)
      const roleNotes = [
        inStarters ? '当前首发主力' : inBench ? '当前替补席' : '',
        isNotForSale ? '已标记为非卖品' : '',
      ].filter(Boolean)
      const rolePrefix = roleNotes.length ? `注意：${player.name}（${roleNotes.join('、')}，战力 CA ${playerCA(player)}）。` : `${player.name}（战力 CA ${playerCA(player)}）。`
      if (!await confirmModal({
        kicker: '球员外租确认',
        title: `确认外租 ${player.name}？`,
        message: `${rolePrefix}外租后将立即离队至有需求的 AI 俱乐部直至本赛季结束，期间无法代表本队出场；若协议包含租借费，冬窗将不可提前召回。个人培养卡、忠臣资格与风格烙印 XP 会保留至归队。`,
        confirmText: '确认外租',
        confirmTone: 'danger',
        cancelText: '取消',
      })) break
      try {
        if (isOnlineMode()) {
          const next = await loanActionOnline({ action: 'loan-out', playerId })
          applyOnlineGame(next, '球员已成功挂牌外租！将在外积累出场经验与风格烙印 XP，忠臣资格保留。')
        } else {
          const res = offerLoanOutToAI({ game, playerId, clubs: localMarketClubs(game, Date.now()) })
          if (!res.ok) { showNotice(res.error ?? '外租失败'); break }
          persist()
          showNotice(`已外租至 ${res.agreement?.toClubName ?? '对方球队'}。`)
        }
      } catch (err) {
        showNotice(err instanceof Error ? err.message : '挂牌外租失败')
      }
      break
    }
    case 'loan-buy-option': {
      const agreementId = actionEl.dataset.agreement ?? ''
      if (!agreementId) break
      try {
        if (isOnlineMode()) {
          const next = await loanActionOnline({ action: 'buy-option', agreementId })
          applyOnlineGame(next, '已行使买断条款，球员永久转会入队！')
        } else {
          const res = exerciseLoanBuyOption(game, agreementId)
          if (!res.ok) { showNotice(res.error ?? '买断失败'); break }
          persist()
          showNotice('已行使买断条款，球员正式永久转会！')
        }
      } catch (err) {
        showNotice(err instanceof Error ? err.message : '买断失败')
      }
      break
    }
    case 'loan-recall': {
      const agreementId = actionEl.dataset.agreement ?? ''
      if (!agreementId) break
      try {
        if (isOnlineMode()) {
          const next = await loanActionOnline({ action: 'recall', agreementId })
          applyOnlineGame(next, '已于冬窗召回外租球员！')
        } else {
          const res = recallLoanOutPlayer(game, agreementId, game.aiTeams)
          if (!res.ok) { showNotice(res.error ?? '召回失败'); break }
          persist()
          showNotice('已成功从外租俱乐部召回球员！')
        }
      } catch (err) {
        showNotice(err instanceof Error ? err.message : '召回失败')
      }
      break
    }
    case 'list-player-market': {
      if (!playerId) break
      if (!isOnlineMode()) { showNotice('市场挂牌仅在联机模式可用'); break }
      const input = document.querySelector<HTMLInputElement>(`[data-sell-asking="${CSS.escape(playerId)}"]`)
      const asking = input ? Number(input.value) : undefined
      try {
        const res = await listPlayerOnMarketOnline(playerId, Number.isFinite(asking) && (asking ?? 0) > 0 ? Math.round(asking!) : undefined)
        showNotice(res.ok ? '已成功挂牌至全服市场（展示 24 小时，首次出价后 2 小时成交）！' : (res.error ?? '挂牌失败'))
      } catch (err) {
        showNotice(err instanceof Error ? err.message : '挂牌失败')
      }
      render()
      break
    }
    case 'cancel-market-listing': {
      if (!playerId || !isOnlineMode()) break
      try {
        const res = await cancelPlayerListingOnline(playerId)
        showNotice(res.ok ? '已撤回该球员的市场挂牌。' : (res.error ?? '撤回失败'))
      } catch (err) {
        showNotice(err instanceof Error ? err.message : '撤回失败')
      }
      render()
      break
    }
    case 'proxy-bid-open': {
      if (!playerId) break
      openNegotiation('bid', playerId, undefined, { isProxyBid: true })
      break
    }
    case 'direct-sign-free': {
      if (!playerId) break
      try {
        if (isOnlineMode()) {
          const next = await directSignOnline(playerId)
          applyOnlineGame(next, '免竞拍等待直签完成！')
        } else {
          const p = game.freeStars.find(x => x.id === playerId)
          if (!p) break
          const res = signFreeAgent(game, playerId, freeAgentAsking(game, p), { goal: 'top-half', role: 'first-team' })
          if (!res.ok) { showNotice(res.error ?? '直签失败'); break }
          persist()
          showNotice(`成功底价直签 ${p.name}！`)
        }
      } catch (err) {
        showNotice(err instanceof Error ? err.message : '直签失败')
      }
      break
    }
    case 'toggle-auto-renew': {
      const playerId = actionEl.dataset.player
      const player = playerId ? game.roster.find((item) => item.id === playerId) : undefined
      if (!playerId || !player) break
      const nextFlag = !isPlayerAutoRenew(player)
      try {
        if (isOnlineMode()) {
          const next = await setPlayerAutoRenewOnline(playerId, nextFlag)
          applyOnlineGame(next, nextFlag ? `已开启 ${player.name} 的到期自动续约。` : `已关闭 ${player.name} 的到期自动续约（合同到期将进入自由市场）。`)
        } else {
          const result = setPlayerAutoRenew(game, playerId, nextFlag)
          if (!result.ok) { showNotice(result.error ?? '操作失败'); break }
          persist()
          showNotice(nextFlag ? `已开启 ${player.name} 的到期自动续约。` : `已关闭 ${player.name} 的到期自动续约（合同到期将进入自由市场）。`)
        }
      } catch (error) {
        showNotice(error instanceof Error ? error.message : '操作失败')
      }
      break
    }
    case 'toggle-not-for-sale': {
      const playerId = actionEl.dataset.player
      const player = playerId ? game.roster.find((item) => item.id === playerId) : undefined
      if (!playerId || !player) break
      const nextFlag = !isPlayerNotForSale(game, playerId)
      try {
        if (isOnlineMode()) {
          const next = await setPlayerNotForSaleOnline(playerId, nextFlag)
          applyOnlineGame(next, nextFlag ? `已将 ${player.name} 设为非卖品，AI 不再对其发起报价。` : `已取消 ${player.name} 的非卖品标记。`)
        } else {
          const result = setPlayerNotForSale(game, playerId, nextFlag)
          if (!result.ok) { showNotice(result.error ?? '操作失败'); break }
          persist()
          showNotice(nextFlag ? `已将 ${player.name} 设为非卖品，AI 不再对其发起报价。` : `已取消 ${player.name} 的非卖品标记。`)
        }
      } catch (error) {
        showNotice(error instanceof Error ? error.message : '操作失败')
      }
      break
    }
    case 'club-rename': {
      const input = document.querySelector<HTMLInputElement>('[data-club-name-input]')
      const name = normalizeClubName(input?.value)
      if (name === game.clubName) { showNotice('名字没有变化。'); break }
      // 先在本地查字数和格式；重名只有服务器知道全服名单，交给服务器判断。
      const error = clubNameError(name, [])
      if (error) { showNotice(error); break }
      try {
        const next = await renameClubOnline(name)
        applyOnlineGame(next, `俱乐部已改名为「${next.clubName}」。`)
      } catch (failure) {
        showNotice(failure instanceof Error ? failure.message : '改名失败')
      }
      break
    }
    case 'club-upgrade': {
      const facilityId = actionEl.dataset.facility as FacilityId
      if (isOnlineMode()) {
        try {
          const next = await upgradeFacilityOnline(facilityId)
          applyOnlineGame(next, '设施已升级。')
        } catch (failure) {
          showNotice(failure instanceof Error ? `升级失败：${failure.message}` : '升级失败')
        }
        break
      }
      const result = upgradeFacility(game, facilityId)
      if (result.ok) persist()
      showNotice(result.ok ? '设施已升级。' : `升级失败：${result.error ?? '未知错误'}`)
      break
    }
    case 'position-complex-upgrade': {
      const wing = actionEl.dataset.wing ?? ''
      if (!isPositionFacilityId(wing)) break
      const label = POSITION_FACILITIES[wing].name
      if (isOnlineMode()) {
        try {
          const next = await upgradePositionWingOnline(wing)
          applyOnlineGame(next, `施工队已开工扩建「${label}」。`)
        } catch (failure) {
          showNotice(failure instanceof Error ? `施工启动失败：${failure.message}` : '施工启动失败')
        }
        break
      }
      const result = startPositionWingUpgrade(game, wing, Date.now(), rosterWageBill(game.roster))
      if (result.ok) persist()
      showNotice(result.ok ? `施工队已开工扩建「${label}」（目标 LV${result.targetLevel}）。` : `施工启动失败：${result.error ?? '未知错误'}`)
      break
    }
    case 'position-complex-unlock-builder': {
      const complex = positionComplexOf(game.economy)
      const curBuilders = positionComplexBuilders(complex)
      const cost = nextPositionBuilderCost(complex)
      if (cost === null) {
        showNotice('已解锁全部施工队。')
        break
      }
      if (!await confirmModal({
        kicker: '绿茵专项训练综合体',
        title: `确认花费 ${cost.toLocaleString()} 解锁第 ${curBuilders + 1} 支施工队？`,
        message: `解锁后将永久拥有 ${curBuilders + 1} 支施工队，可同时扩建最多 ${curBuilders + 1} 座不同的专项训练馆（不计入 FFP 工资帽）。`,
        confirmText: '确认解锁',
        confirmTone: 'primary',
      })) break
      if (isOnlineMode()) {
        try {
          const next = await unlockPositionBuilderOnline()
          applyOnlineGame(next, `已永久解锁第 ${curBuilders + 1} 支施工队！`)
        } catch (failure) {
          showNotice(failure instanceof Error ? `解锁失败：${failure.message}` : '解锁失败')
        }
        break
      }
      const result = unlockPositionBuilder(game, rosterWageBill(game.roster))
      if (result.ok) persist()
      showNotice(result.ok ? `已永久解锁第 ${result.builders} 支施工队！` : `解锁失败：${result.error ?? '未知错误'}`)
      break
    }
    case 'board-choose': {
      const ambition = actionEl.dataset.ambition
      if (!isBoardAmbition(ambition)) break
      const scope: 'offseason' | 'current' | undefined = actionEl.dataset.scope === 'offseason' || actionEl.dataset.scope === 'current'
        ? actionEl.dataset.scope
        : undefined
      const tier = isBoardTier(actionEl.dataset.tier) ? actionEl.dataset.tier : undefined
      const lock = actionEl.dataset.lock === '1'
      const label = BOARD_AMBITION_META[ambition].label
      const tierPrefix = tier === 'division1' ? '（若升入精英）' : tier === 'division2' ? '（若留在先锋）' : ''
      const balBefore = economyOf(game).balance
      const makeSuccessText = (balAfter: number) => {
        const covered = Math.max(0, balBefore - balAfter)
        if (scope === 'offseason') return `已预选下赛季目标${tierPrefix}：${label}（换季按实际级别生效）。`
        if (lock) return `已确认并锁定本赛季目标：${label}。`
        return covered > 0
          ? `已切换本赛季目标为「${label}」，已从余额补足超出预算 ${covered.toLocaleString()}。`
          : `已切换本赛季目标为「${label}」，预算与余额已同步更新。`
      }
      const chooseOpts = { ...(scope ? { scope } : {}), ...(tier ? { tier } : {}), ...(lock ? { lock: true } : {}) }
      if (isOnlineMode()) {
        try {
          const next = await chooseBoardAmbitionOnline(ambition, chooseOpts)
          ui.boardSliderDraft = 0
          applyOnlineGame(next, makeSuccessText(next.economy?.balance ?? balBefore))
        } catch (failure) {
          showNotice(failure instanceof Error ? failure.message : '董事会操作失败')
        }
        break
      }
      const result = chooseBoardAmbition(game, ambition, chooseOpts)
      if (result.ok) {
        ui.boardSliderDraft = 0
        persist()
      }
      showNotice(result.ok ? makeSuccessText(economyOf(game).balance) : (result.error ?? '董事会操作失败'))
      break
    }
    case 'sponsor-bounty-accept': {
      const offerId = actionEl.dataset.offerId ?? ''
      if (!offerId) break
      if (isOnlineMode()) {
        try {
          const next = await acceptSponsorBountyOnline(offerId)
          applyOnlineGame(next, '已签下赞助商短期悬赏合约，达成目标后自动发奖。')
        } catch (failure) {
          showNotice(failure instanceof Error ? failure.message : '接单失败')
        }
        break
      }
      ensureSponsorBountyOffers(game)
      const outcome = acceptSponsorBounty(game, offerId)
      if (outcome.ok) persist()
      showNotice(outcome.ok ? `已签下「${outcome.contract.sponsorName} · ${outcome.contract.title}」（第 ${outcome.contract.startRound}–${outcome.contract.endRound} 轮）。` : outcome.error)
      break
    }
    case 'sponsor-bounty-decline': {
      if (isOnlineMode()) {
        try {
          const next = await declineSponsorBountyOnline()
          applyOnlineGame(next, '已婉拒本轮赞助商悬赏邀约。')
        } catch (failure) {
          showNotice(failure instanceof Error ? failure.message : '操作失败')
        }
        break
      }
      declineSponsorBounty(game)
      persist()
      showNotice('已婉拒本轮赞助商悬赏邀约。')
      break
    }
    case 'youth-scout-region': {
      const region = actionEl.dataset.region
      if (!isYouthScoutRegionId(region)) break
      const label = YOUTH_SCOUT_REGIONS[region].name
      if (isOnlineMode()) {
        try {
          const { game: next, cost } = await setYouthScoutRegionOnline(region)
          applyOnlineGame(next, cost > 0 ? `已派驻青训球探网至「${label}」（花费 ${cost.toLocaleString()} 金币）。` : `已免费派驻青训球探网至「${label}」。`)
        } catch (failure) {
          showNotice(failure instanceof Error ? failure.message : '切换青训大区失败')
        }
        break
      }
      if (sharedActionUnavailable()) { showNotice('联机连接已断开，请先重新连接服务器'); break }
      settleYouth(game, Date.now())
      const outcome = setYouthScoutRegion(game, region)
      if (outcome.ok) persist()
      showNotice(outcome.ok
        ? (outcome.cost > 0 ? `已派驻青训球探网至「${label}」（花费 ${outcome.cost.toLocaleString()} 金币）。` : `已免费派驻青训球探网至「${label}」。`)
        : outcome.error)
      break
    }
    case 'staff-hire': {
      const candidateId = actionEl.dataset.candidateId ?? ''
      if (!candidateId) break
      if (isOnlineMode()) {
        try {
          const { game: next, cost } = await hireClubStaffOnline(candidateId)
          applyOnlineGame(next, `签约成功，已支付 ${cost.toLocaleString()} 金币，加成立即生效。`)
        } catch (failure) {
          showNotice(failure instanceof Error ? failure.message : '签约教练失败')
        }
        break
      }
      ensureStaffMarket(game)
      const outcome = hireClubStaff(game, candidateId)
      if (outcome.ok) persist()
      showNotice(outcome.ok ? `已签约 ${STAFF_ROLE_META[outcome.staff.role].title}「${outcome.staff.name}」，花费 ${outcome.cost.toLocaleString()} 金币。` : outcome.error)
      break
    }
    case 'staff-renew': {
      const role = actionEl.dataset.role
      if (!isStaffRoleId(role)) break
      if (isOnlineMode()) {
        try {
          const { game: next, cost } = await renewClubStaffOnline(role)
          applyOnlineGame(next, `已续约 ${STAFF_ROLE_META[role].title} 1 个赛季（花费 ${cost.toLocaleString()} 金币）。`)
        } catch (failure) {
          showNotice(failure instanceof Error ? failure.message : '续约失败')
        }
        break
      }
      const outcome = renewClubStaff(game, role)
      if (outcome.ok) persist()
      showNotice(outcome.ok ? `已续约 ${STAFF_ROLE_META[role].title}「${outcome.staff.name}」至 S${outcome.staff.expiresSeason}（花费 ${outcome.cost.toLocaleString()} 金币）。` : outcome.error)
      break
    }
    case 'staff-dismiss': {
      const role = actionEl.dataset.role
      if (!isStaffRoleId(role)) break
      if (isOnlineMode()) {
        try {
          const { game: next, buyout } = await dismissClubStaffOnline(role)
          applyOnlineGame(next, `已解约 ${STAFF_ROLE_META[role].title}，支付违约金 ${buyout.toLocaleString()} 金币。`)
        } catch (failure) {
          showNotice(failure instanceof Error ? failure.message : '解约失败')
        }
        break
      }
      const outcome = dismissClubStaff(game, role)
      if (outcome.ok) persist()
      showNotice(outcome.ok ? `已解约 ${STAFF_ROLE_META[role].title}，支付违约金 ${outcome.buyout.toLocaleString()} 金币。` : outcome.error)
      break
    }
    case 'board-choose-focus': {
      const focus = actionEl.dataset.focus
      if (!isBoardFocus(focus)) break
      const scope: 'offseason' | 'current' | undefined = actionEl.dataset.scope === 'offseason' || actionEl.dataset.scope === 'current'
        ? actionEl.dataset.scope
        : undefined
      const tier = isBoardTier(actionEl.dataset.tier) ? actionEl.dataset.tier : undefined
      const meta = BOARD_FOCUS_META[focus]
      const offseasonPrev = game.board?.offseasonPreview
      const unconfirmedOffseason = scope === 'offseason' && offseasonPrev?.confirmed === false
      const tierPrefix = !unconfirmedOffseason
        ? ''
        : tier === 'champions'
          ? '（若升入冠联）'
          : tier === 'division1'
            ? (offseasonPrev?.projectedTier === 'division1' ? '（若留在精英）' : '（若升入精英）')
            : tier === 'division2'
              ? '（若留在先锋）'
              : ''
      const successText = scope === 'offseason'
        ? `已预选下赛季考核重心${tierPrefix}：${meta.label}（${meta.shortLabel}）。`
        : `已将本赛季考核重心调整为「${meta.label}（${meta.shortLabel}）」。`
      const focusOpts = { ...(scope ? { scope } : {}), ...(tier ? { tier } : {}) }
      if (isOnlineMode()) {
        try {
          const next = await chooseBoardFocusOnline(focus, focusOpts)
          applyOnlineGame(next, successText)
        } catch (failure) {
          showNotice(failure instanceof Error ? failure.message : '设置考核重心失败')
        }
        break
      }
      const result = chooseBoardFocus(game, focus, focusOpts)
      if (result.ok) persist()
      showNotice(result.ok ? successText : (result.error ?? '设置考核重心失败'))
      break
    }
    case 'board-slider-apply': {
      const delta = ui.boardSliderDraft
      if (!delta) break
      if (isOnlineMode()) {
        try {
          const next = await adjustBoardBudgetOnline(delta)
          ui.boardSliderDraft = 0
          applyOnlineGame(next, '董事会转会预算与工资帽已按滑块更新。')
        } catch (failure) {
          showNotice(failure instanceof Error ? failure.message : '预算调整失败')
        }
        break
      }
      const result = adjustBoardBudgetSlider(game, delta)
      if (result.ok) {
        ui.boardSliderDraft = 0
        persist()
      }
      showNotice(result.ok ? '董事会转会预算与工资帽已按滑块更新。' : (result.error ?? '预算调整失败'))
      break
    }
    case 'board-slider-reset':
      ui.boardSliderDraft = 0
      render()
      break
    case 'pay-wage-arrears': {
      const owed = wageArrearsOf(game)
      if (isOnlineMode()) {
        void (async () => {
          try {
            const next = await payWageArrearsOnline()
            applyOnlineGame(next, `已补发欠薪 ${owed.toLocaleString()}，球员恢复正常发挥。`)
          } catch (error) {
            showNotice(`补发失败：${error instanceof Error ? error.message : '未知错误'}`)
          }
        })()
        break
      }
      const result = payWageArrears(game)
      if (result.ok) persist()
      showNotice(result.ok ? `已补发欠薪 ${result.paid!.toLocaleString()}，球员恢复正常发挥。` : `补发失败：${result.error ?? '未知错误'}`)
      break
    }
    case 'auction-bid': {
      if (!playerId) break
      openNegotiation('bid', playerId)
      break
    }
    case 'nego-goal':
      if (!ui.negotiation || ui.negotiation.pending) break
      if ((game.season.tier ?? 'division2') === 'division2' && actionEl.dataset.goal === 'survival') break
      ui.negotiation.goal = (actionEl.dataset.goal as SeasonGoal) ?? ui.negotiation.goal
      ui.negotiation.message = undefined
      render()
      break
    case 'nego-role':
      if (!ui.negotiation || ui.negotiation.pending) break
      ui.negotiation.role = (actionEl.dataset.role as SquadRole) ?? ui.negotiation.role
      ui.negotiation.message = undefined
      render()
      break
    case 'nego-accept-counter': {
      const counter = ui.negotiation?.session?.counterOffer
      if (!ui.negotiation || !counter) break
      ui.negotiation.upfront = counter.upfront
      ui.negotiation.offer = counter.upfront
      ui.negotiation.installmentsTotal = counter.installments?.total ?? 0
      ui.negotiation.sellOnPct = counter.sellOnProfitPct ?? 0
      ui.negotiation.swapIds = counter.swapPlayerIds ? [...counter.swapPlayerIds] : []
      ui.negotiation.message = undefined
      render()
      break
    }
    case 'nego-fill-demands': {
      if (!ui.negotiation) break
      const draft = ui.negotiation
      const quote = draft.kind === 'club' && isOnlineMode()
        ? aiTransferMarket.offers.find((item) => item.teamId === draft.clubId && item.player.id === draft.playerId)
        : undefined
      const src = findAnyPlayer(draft.playerId)
      const demands = draft.agentIntel?.demands ?? quote?.demands ?? (src ? negotiationDemands(game, src) : undefined)
      if (!demands) break
      prefillSatisfyingDemands(draft, demands)
      render()
      break
    }
    case 'nego-quick-sign': {
      const draft = ui.negotiation
      if (!draft || draft.pending || draft.kind !== 'club') break
      syncNegotiationInputsFromDom(draft)
      const player = aiTransferMarket.offers.find((item) => item.teamId === draft.clubId && item.player.id === draft.playerId)?.player ?? findAnyPlayer(draft.playerId)
      if (!player) { ui.negotiation = null; showNotice('球员已不在转会名单，请刷新。'); break }
      if (sharedActionUnavailable()) { draft.message = '联机连接已断开，请先重新连接服务器。'; render(); break }
      const structured = {
        upfront: draft.upfront ?? draft.offer,
        ...(draft.installmentsTotal ? { installments: { seasons: 2 as const, total: draft.installmentsTotal } } : {}),
        ...(draft.sellOnPct ? { sellOnProfitPct: draft.sellOnPct } : {}),
        ...(draft.swapIds?.length ? { swapPlayerIds: draft.swapIds } : {}),
      }
      const answers = {
        goal: draft.goal,
        role: draft.role,
        wage: draft.wage,
        signingFee: draft.signingFee,
        releaseClause: draft.releaseClause,
        years: draft.years,
      }
      if (isOnlineMode()) {
        const prevSessionId = draft.session?.id
        const prevRound = draft.session?.round ?? 0
        draft.pending = true
        draft.message = undefined
        render()
        try {
          let session1: typeof draft.session
          const next1 = await negotiateTransferOnline({
            stage: 'club',
            teamId: draft.clubId ?? '',
            playerId: draft.playerId,
            sessionId: draft.session?.id,
            structured,
            answers,
          }, (res) => {
            session1 = (res as { session?: typeof draft.session }).session
          })
          if (!session1 || session1.stage !== 'player') {
            draft.pending = false
            if (session1?.stage === 'collapsed') {
              if (ui.negotiation === draft) ui.negotiation = null
              applyOnlineGame(next1, session1.aiFeedback || '对方已中止本次谈判。')
              break
            }
            if (session1) draft.session = session1
            draft.message = session1?.aiFeedback ?? '俱乐部尚未接受该报价，请调整后重试。'
            applyOnlineGame(next1)
            if (ui.negotiation === draft) render()
            break
          }
          draft.session = session1
          const stage2Res: { session?: typeof session1 } = {}
          const next2 = await negotiateTransferOnline({
            stage: 'player',
            teamId: draft.clubId ?? '',
            playerId: draft.playerId,
            sessionId: session1.id,
            structured,
            answers,
          }, (res) => {
            stage2Res.session = (res as { session?: typeof session1 }).session
          })
          draft.pending = false
          if (stage2Res.session?.stage === 'collapsed') {
            if (ui.negotiation === draft) ui.negotiation = null
            applyOnlineGame(next2, stage2Res.session.aiFeedback || '球员已中止本次谈判。')
          } else if (stage2Res.session && stage2Res.session.stage === 'player') {
            draft.session = stage2Res.session
            draft.message = stage2Res.session.aiFeedback
            applyOnlineGame(next2)
            if (ui.negotiation === draft) render()
          } else {
            if (ui.negotiation === draft) ui.negotiation = null
            ui.lineupDraft = null
            ui.autoSubsDraft = null
            applyOnlineGame(next2, `一键签约成功：${player.name} 已正式加盟！${styleImprintNotice(player) ? `；${styleImprintNotice(player)}` : ''}`)
            void refreshAITransferMarket()
          }
        } catch (error) {
          draft.pending = false
          if (game.roster.some((p) => p.id === draft.playerId)) {
            if (ui.negotiation === draft) ui.negotiation = null
            ui.lineupDraft = null
            ui.autoSubsDraft = null
            showNotice(`一键签约成功：${player.name} 已正式加盟！${styleImprintNotice(player) ? `；${styleImprintNotice(player)}` : ''}`)
            void refreshAITransferMarket()
            break
          }
          const recovered = game.negotiationSessions?.find((s) =>
            s.clubId === draft.clubId && s.playerId === draft.playerId
            && (prevSessionId ? (s.id === prevSessionId || s.round > prevRound) : true))
          if (recovered && (recovered.id !== prevSessionId || recovered.round > prevRound || recovered.stage !== draft.session?.stage || recovered.patience !== draft.session?.patience)) {
            if (recovered.stage === 'collapsed') {
              if (ui.negotiation === draft) ui.negotiation = null
              showNotice(recovered.aiFeedback || '对方已中止本次谈判。')
              break
            }
            draft.session = recovered
            draft.message = error instanceof OnlineUncertainError
              ? `网络波动但已同步服务器最新进度：${recovered.aiFeedback}`
              : (error instanceof Error ? error.message : '一键签约失败')
            if (ui.negotiation === draft) render()
            break
          }
          const message = error instanceof Error ? error.message : '一键签约失败'
          draft.message = message
          if (message.includes('不在该球队') || message.includes('其他玩家执教')) void refreshAITransferMarket()
          if (ui.negotiation === draft) render()
        }
        break
      }
      const team = worldTransferTeams(game).find(t => t.id === draft.clubId)
      const targetPlayer = team?.players.find(p => p.id === draft.playerId)
      if (!team || !targetPlayer) { draft.message = '找不到目标俱乐部球员'; render(); break }
      const clubRes = submitClubNegotiationRound({ game, team, player: targetPlayer, offer: structured, sessionId: draft.session?.id })
      if (!clubRes.ok || !clubRes.session || clubRes.session.stage !== 'player') {
        if (clubRes.session) draft.session = clubRes.session
        draft.message = clubRes.error ?? clubRes.session?.aiFeedback ?? '俱乐部尚未同意该报价'
        persist()
        render()
        break
      }
      draft.session = clubRes.session
      const playerRes = submitPlayerContractStage({ game, team, player: targetPlayer, session: clubRes.session, answers })
      if (!playerRes.ok) {
        draft.session = playerRes.session
        draft.message = playerRes.error ?? playerRes.session.aiFeedback
        persist()
        render()
        break
      }
      if (game.world && !game.shared && !game.aiTeams.some(t => t.id === team.id)) {
        ;(game.world.transferTeams ??= {})[team.id] = team
      }
      ui.negotiation = null
      ui.lineupDraft = null
      ui.autoSubsDraft = null
      persist()
      showNotice(playerRes.session.aiFeedback)
      break
    }
    case 'nego-cancel':
      ui.negotiation = null
      render()
      break
    case 'nego-confirm': {
      const draft = ui.negotiation
      if (!draft || draft.pending) break
      syncNegotiationInputsFromDom(draft)
      const player = aiTransferMarket.offers.find((item) => item.teamId === draft.clubId && item.player.id === draft.playerId)?.player ?? findAnyPlayer(draft.playerId)
      if (!player) { ui.negotiation = null; showNotice('球员已不在转会名单，请刷新。'); break }
      if ((draft.kind === 'club' || draft.kind === 'pre-contract') && sharedActionUnavailable()) { draft.message = '联机连接已断开，请先重新连接服务器。'; render(); break }
      const submittedOffer = draft.offer
      if (draft.kind === 'bid') {
        draft.pending = true
        draft.message = undefined
        render()
        try {
          if (draft.isProxyBid) {
            const res = await proxyBidOnline(draft.playerId, submittedOffer)
            if (ui.negotiation === draft) ui.negotiation = null
            showNotice(res.proxyAutoOutbid ? `你的代理出价已提交，但被领先方的更高代理上限自动超车。` : `代理心理上限 ${submittedOffer.toLocaleString()} 已生效。`)
          } else {
            await bidOnline(draft.playerId, submittedOffer)
            if (ui.negotiation === draft) ui.negotiation = null
            showNotice(`出价 ${submittedOffer.toLocaleString()} 成功（0 手续费）。`)
          }
        } catch (error) {
          draft.pending = false
          draft.message = error instanceof Error ? error.message : '出价失败'
          if (ui.negotiation === draft) render()
        }
        break
      }
      const stage = draft.kind === 'club' ? (draft.session?.stage === 'player' ? 'player' : 'club') : 'player'
      const structured = {
        upfront: draft.upfront ?? submittedOffer,
        ...(draft.installmentsTotal ? { installments: { seasons: 2 as const, total: draft.installmentsTotal } } : {}),
        ...(draft.sellOnPct ? { sellOnProfitPct: draft.sellOnPct } : {}),
        ...(draft.swapIds?.length ? { swapPlayerIds: draft.swapIds } : {}),
      }
      const answers = {
        goal: draft.goal,
        role: draft.role,
        wage: draft.wage,
        signingFee: draft.signingFee,
        releaseClause: draft.releaseClause,
        years: draft.years,
      }

      if (draft.kind === 'club' || draft.kind === 'pre-contract') {
        if (isOnlineMode()) {
          const prevSessionId = draft.session?.id
          const prevRound = draft.session?.round ?? 0
          draft.pending = true
          draft.message = undefined
          render()
          try {
            let returnedSession: typeof draft.session
            const next = await negotiateTransferOnline({
              stage,
              teamId: draft.clubId ?? '',
              playerId: draft.playerId,
              sessionId: draft.session?.id,
              structured,
              answers,
            }, (res) => {
              returnedSession = (res as { session?: typeof draft.session }).session
            })
            draft.pending = false
            if (returnedSession?.stage === 'collapsed') {
              if (ui.negotiation === draft) ui.negotiation = null
              applyOnlineGame(next, returnedSession.aiFeedback || '对方已中止本次谈判。')
            } else if (returnedSession && (returnedSession.stage === 'player' || returnedSession.stage === 'club')) {
              draft.session = returnedSession
              draft.message = returnedSession.aiFeedback
              applyOnlineGame(next)
              if (ui.negotiation === draft) render()
            } else {
              if (ui.negotiation === draft) ui.negotiation = null
              ui.lineupDraft = null
              ui.autoSubsDraft = null
              applyOnlineGame(next, `谈判成功：${player.name} 已正式签字！${styleImprintNotice(player) ? `；${styleImprintNotice(player)}` : ''}`)
              void refreshAITransferMarket()
            }
          } catch (error) {
            draft.pending = false
            if (draft.kind === 'club' && game.roster.some((p) => p.id === draft.playerId)) {
              if (ui.negotiation === draft) ui.negotiation = null
              ui.lineupDraft = null
              ui.autoSubsDraft = null
              showNotice(`谈判成功：${player.name} 已正式签字！${styleImprintNotice(player) ? `；${styleImprintNotice(player)}` : ''}`)
              void refreshAITransferMarket()
              break
            }
            const recovered = game.negotiationSessions?.find((s) =>
              s.clubId === draft.clubId && s.playerId === draft.playerId
              && (prevSessionId ? (s.id === prevSessionId || s.round > prevRound) : true))
            if (recovered && (recovered.id !== prevSessionId || recovered.round > prevRound || recovered.stage !== draft.session?.stage || recovered.patience !== draft.session?.patience)) {
              if (recovered.stage === 'collapsed') {
                if (ui.negotiation === draft) ui.negotiation = null
                showNotice(recovered.aiFeedback || '对方已中止本次谈判。')
                break
              }
              draft.session = recovered
              draft.message = error instanceof OnlineUncertainError
                ? `网络波动但已同步服务器最新进度：${recovered.aiFeedback}`
                : (error instanceof Error ? error.message : '谈判失败')
              if (ui.negotiation === draft) render()
              break
            }
            const message = error instanceof Error ? error.message : '谈判失败'
            draft.message = message
            if (message.includes('不在该球队') || message.includes('其他玩家执教')) void refreshAITransferMarket()
            if (ui.negotiation === draft) render()
          }
          break
        }

        const team = worldTransferTeams(game).find(t => t.id === draft.clubId)
        const targetPlayer = team?.players.find(p => p.id === draft.playerId)
        if (!team || !targetPlayer) { draft.message = '找不到目标俱乐部球员'; render(); break }
        if (stage === 'club') {
          const res = submitClubNegotiationRound({ game, team, player: targetPlayer, offer: structured, sessionId: draft.session?.id })
          if (!res.ok || !res.session) { draft.message = res.error ?? '报价无效'; render(); break }
          draft.session = res.session
          draft.message = res.session.aiFeedback
          persist()
          render()
          break
        } else if (draft.session) {
          const res = submitPlayerContractStage({ game, team, player: targetPlayer, session: draft.session, answers })
          if (!res.ok) {
            draft.session = res.session
            draft.message = res.error ?? res.session.aiFeedback
            persist()
            render()
            break
          }
          if (game.world && !game.shared && !game.aiTeams.some(t => t.id === team.id)) {
            ;(game.world.transferTeams ??= {})[team.id] = team
          }
          ui.negotiation = null
          ui.lineupDraft = null
          ui.autoSubsDraft = null
          persist()
          showNotice(res.session.aiFeedback)
          break
        }
      }

      const result = draft.kind === 'free'
        ? signFreeAgent(game, draft.playerId, draft.offer, answers)
        : signWorldClubPlayer(game, draft.clubId ?? '', draft.playerId, draft.offer, answers)
      if (result.ok) {
        ui.negotiation = null
        ui.lineupDraft = null
        ui.autoSubsDraft = null
        persist()
        showNotice(`谈成了：${player.name} 加盟，花费 ${draft.offer.toLocaleString()}${styleImprintNotice(player) ? `；${styleImprintNotice(player)}` : ''}。`)
      } else {
        draft.message = result.error ?? '谈判失败'
        draft.lastChance = result.chance
        render()
      }
      break
    }
    case 'registration-clubs-refresh':
      void refreshRegistrationClubs().catch((error) => showNotice(error instanceof Error ? error.message : '球队列表加载失败'))
      break
    case 'open-auctions':
      ui.transferTab = 'free'
      go('transfer')
      break
    case 'quick-sell-player': {
      if (!playerId) break
      const player = game.roster.find(p => p.id === playerId)
      if (!player) break
      const floorPrice = suggestedPrice(game, player)
      if (!await confirmModal({
        kicker: '9 折系统保底速卖',
        title: `确认以 ${floorPrice.toLocaleString()} 快速挂牌 ${player.name}？`,
        message: '下一轮结算自动成交，成交后该球员个人培养卡会永久销毁。',
        confirmText: '确认速卖',
        confirmTone: 'danger',
      })) break
      const result = listPlayer(game, playerId, floorPrice)
      if (result.ok) persist()
      showNotice(result.ok ? `已按 9 折保底价 ${floorPrice.toLocaleString()} 挂牌 ${player.name}，下一轮自动成交。` : `速卖失败：${result.error ?? '未知错误'}`)
      break
    }
    case 'club-list':
    case 'club-cancel': {
      if (!playerId) break
      const input = actionEl.parentElement?.querySelector<HTMLInputElement>('[data-club-price]')
      const price = input?.valueAsNumber ?? NaN
      const result = action === 'club-list' ? listPlayer(game, playerId, price) : cancelListing(game, playerId)
      if (result.ok) persist()
      showNotice(result.ok ? (action === 'club-list' ? '已挂牌，等待下一轮结算。' : '已取消挂牌。') : `交易失败：${result.error ?? '未知错误'}`)
      break
    }
    case 'club-buy':
      if (playerId) openNegotiation('free', playerId)
      break
    case 'club-buy-ai':
      if (playerId) openNegotiation('club', playerId, actionEl.dataset.team ?? '')
      break
    case 'reset-shirt-numbers':
      ui.shirtNumberDraft = {}
      render()
      break
    case 'save-shirt-numbers': {
      if (sharedActionUnavailable()) { showNotice('联机连接已断开，请先重新连接服务器'); break }
      const numbers = game.roster.flatMap((player) => {
        if (!Object.hasOwn(ui.shirtNumberDraft, player.id)) return []
        const raw = ui.shirtNumberDraft[player.id].trim()
        const number = /^\d{1,2}$/.test(raw) ? Number(raw) : NaN
        return number === player.number ? [] : [{ playerId: player.id, number }]
      })
      if (!numbers.length) { ui.shirtNumberDraft = {}; showNotice('球衣号码没有变化。'); break }
      cardActionPending = true
      try {
        if (isOnlineMode()) {
          const preview = setShirtNumbers({ roster: game.roster.map(player => ({ ...player })), hallOfFame: game.hallOfFame }, numbers)
          if (!preview.ok) throw new Error(preview.error)
          ui.notice = '正在保存球衣号码，请稍候…'
          render()
          await setShirtNumbersOnline(numbers)
        } else {
          const result = commitOfflineTransaction(() => setShirtNumbers(game, numbers))
          if (!result.ok) throw new Error(result.error)
        }
        ui.shirtNumberDraft = {}
        ui.notice = '球衣号码已保存。'
      } catch (error) {
        ui.notice = error instanceof Error ? error.message : '球衣号码保存失败，请刷新检查'
      } finally {
        cardActionPending = false
        render()
      }
      break
    }
    case 'hof-induct': {
      if (!playerId) break
      if (sharedActionUnavailable()) { showNotice('联机连接已断开，请先重新连接服务器'); break }
      const inputEl = actionEl.closest('[data-hof-candidate]')?.querySelector<HTMLInputElement>('[data-hof-tribute]')
        ?? document.querySelector<HTMLInputElement>(`[data-hof-tribute="${CSS.escape(playerId)}"]`)
      const tribute = inputEl?.value.trim() || undefined
      cardActionPending = true
      try {
        if (isOnlineMode()) {
          ui.notice = '正在将该传奇收录进俱乐部名人堂…'
          render()
          await inductHallOfFameOnline(playerId, tribute)
        } else {
          const result = commitOfflineTransaction(() => inductHallOfFame(game, { playerId, tribute }))
          if (!result.ok) throw new Error(result.error)
        }
        ui.notice = '已成功收录进俱乐部名人堂！'
      } catch (error) {
        ui.notice = error instanceof Error ? error.message : '名人堂收录失败，请刷新后重试'
      } finally {
        cardActionPending = false
        render()
      }
      break
    }
    case 'hof-retire-number': {
      if (!playerId) break
      if (sharedActionUnavailable()) { showNotice('联机连接已断开，请先重新连接服务器'); break }
      const numAttr = actionEl.dataset.number
      const num = numAttr !== undefined && numAttr !== '' ? Number(numAttr) : undefined
      const legendName = game.hallOfFame?.entries.find((entry) => entry.playerId === playerId)?.name ?? '该名宿'
      const labelNum = num !== undefined && Number.isInteger(num) ? `#${num}` : ''
      if (!window.confirm(`确定为名宿 ${legendName} 永久封存 ${labelNum} 号球衣吗？封存后一线队球员不可再穿着此号码（日后可随时在名人堂解封传承）。`)) break
      cardActionPending = true
      try {
        if (isOnlineMode()) {
          ui.notice = `正在封存 ${labelNum} 号球衣…`
          render()
          await retireShirtNumberOnline(playerId, num)
        } else {
          const result = commitOfflineTransaction(() => retireShirtNumber(game, { playerId, number: num }))
          if (!result.ok) throw new Error(result.error)
        }
        ui.notice = `${legendName} 的 ${labelNum} 号球衣已正式封存并悬挂至荣誉墙！`
      } catch (error) {
        ui.notice = error instanceof Error ? error.message : '封存球衣号码失败，请刷新后重试'
      } finally {
        cardActionPending = false
        render()
      }
      break
    }
    case 'hof-unretire-number': {
      if (sharedActionUnavailable()) { showNotice('联机连接已断开，请先重新连接服务器'); break }
      const num = Number(actionEl.dataset.number)
      if (!Number.isInteger(num)) break
      const owner = game.hallOfFame?.retiredNumbers.find((item) => item.number === num)
      if (!window.confirm(`确定解封传承 #${num} 号球衣${owner ? `（原属名宿 ${owner.playerName}）` : ''}吗？解封后新球员可重新披挂此号码，名宿仍永久保留在俱乐部名人堂中。`)) break
      cardActionPending = true
      try {
        if (isOnlineMode()) {
          ui.notice = `正在解封 #${num} 号球衣…`
          render()
          await unretireShirtNumberOnline(num)
        } else {
          const result = commitOfflineTransaction(() => unretireShirtNumber(game, num))
          if (!result.ok) throw new Error(result.error)
        }
        ui.notice = `#${num} 号球衣已解封传承，可在「球衣号码」中重新分配。`
      } catch (error) {
        ui.notice = error instanceof Error ? error.message : '解封球衣号码失败，请刷新后重试'
      } finally {
        cardActionPending = false
        render()
      }
      break
    }
    case 'contract-renew': {
      if (!playerId) break
      const rawYears = Number(actionEl.dataset.years ?? ui.renewYearsByPlayer[playerId])
      const years = Number.isSafeInteger(rawYears) && rawYears > 0 ? rawYears : undefined
      const targetPlayer = game.roster.find((item) => item.id === playerId)
      const preview = targetPlayer ? previewContractRenewal(game, targetPlayer, years) : null
      const result = renewContract(game, playerId, years)
      if (result.ok) {
        delete ui.renewYearsByPlayer[playerId]
        persist()
        const contract = targetPlayer?.contract
        const label = preview?.isEarlyRenewal ? '已提前续约' : '已续约'
        const raiseText = preview && preview.raiseAmount > 0 ? `（+${preview.raiseAmount.toLocaleString()}）` : ''
        showNotice(`${label} ${preview?.years ?? years ?? ''} 年（至第 ${contract?.expiresSeason ?? '?'} 赛季），新工资 ${contract?.wage.toLocaleString() ?? '—'}/轮${raiseText}。`)
      } else {
        showNotice(`续约失败：${result.error ?? '未知错误'}`)
      }
      break
    }
    case 'contract-release': {
      if (!playerId) break
      const result = releasePlayer(game, playerId)
      if (result.ok) persist()
      showNotice(result.ok ? '已解约，球员进入自由市场。' : `解约失败：${result.error ?? '未知错误'}`)
      break
    }
    case 'go-club':
      ui.clubTab = (actionEl.dataset.tab as ClubTab | undefined) ?? 'facilities'
      go('club')
      break
    case 'go-transfer':
      ui.transferTab = (actionEl.dataset.tab as TransferTab | undefined) ?? 'market'
      go('transfer')
      break
    case 'go-cup': {
      const id = actionEl.dataset.cup
      if (id === 'community' || id === 'league' || id === 'champions' || id === 'cross' || id === 'legend' || id === 'promotion' || id === 'd1-promotion') ui.seasonCupTab = id
      go('cups')
      break
    }
    case 'season-intro-open': {
      const intro = seasonIntroForGame(game)
      if (!intro) break
      ui.seasonIntroSeason = intro.seasonIndex
      ui.seasonIntroSlide = 0
      markSeasonIntroSeen(intro.seasonIndex, seasonIntroScope())
      render()
      break
    }
    case 'season-intro-close': {
      if (ui.seasonIntroSeason !== null) markSeasonIntroSeen(ui.seasonIntroSeason, seasonIntroScope())
      ui.seasonIntroSeason = null
      maybeOpenChangelog()
      render()
      break
    }
    case 'season-intro-prev': {
      if (ui.seasonIntroSeason === null) break
      ui.seasonIntroSlide = Math.max(0, ui.seasonIntroSlide - 1)
      render()
      break
    }
    case 'season-intro-next': {
      if (ui.seasonIntroSeason === null) break
      const intro = seasonIntroForSeason(ui.seasonIntroSeason)
      if (!intro) { ui.seasonIntroSeason = null; render(); break }
      if (ui.seasonIntroSlide >= intro.slides.length - 1) {
        markSeasonIntroSeen(intro.seasonIndex, seasonIntroScope())
        ui.seasonIntroSeason = null
        maybeOpenChangelog()
      } else {
        ui.seasonIntroSlide += 1
      }
      render()
      break
    }
    case 'season-intro-slide': {
      if (ui.seasonIntroSeason === null) break
      const intro = seasonIntroForSeason(ui.seasonIntroSeason)
      if (!intro) break
      const nextSlide = Number(actionEl.dataset.slide)
      if (Number.isInteger(nextSlide) && nextSlide >= 0 && nextSlide < intro.slides.length) {
        ui.seasonIntroSlide = nextSlide
        render()
      }
      break
    }
    case 'season-intro-cta': {
      if (ui.seasonIntroSeason !== null) markSeasonIntroSeen(ui.seasonIntroSeason, seasonIntroScope())
      ui.seasonIntroSeason = null
      const clubTab = actionEl.dataset.clubTab as ClubTab | undefined
      const transferTab = actionEl.dataset.transferTab as TransferTab | undefined
      const targetScreen = actionEl.dataset.screen as Screen | undefined
      if (clubTab) ui.clubTab = clubTab
      if (transferTab) ui.transferTab = transferTab
      if (targetScreen) go(targetScreen)
      else render()
      break
    }
    case 'changelog-open':
      ui.changelogOpen = true
      markChangelogSeen()
      render()
      break
    case 'changelog-close':
      ui.changelogOpen = false
      markChangelogSeen()
      render()
      break
    case 'support-open':
      ui.supportOpen = true
      render()
      break
    case 'support-close':
      ui.supportOpen = false
      render()
      break
    case 'account-open':
      ui.accountOpen = true
      ui.accountAuthError = ''
      ui.accountEditError = ''
      ui.accountEditBusy = false
      ui.authMode = 'login'
      render()
      break
    case 'account-open-credentials':
      ui.accountOpen = true
      ui.accountAuthError = ''
      ui.accountEditError = ''
      ui.accountEditBusy = false
      render()
      ;(document.getElementById('account-current-password') as HTMLInputElement | null)?.focus()
      break
    case 'account-close':
      ui.accountOpen = false
      ui.accountAuthError = ''
      ui.accountEditError = ''
      ui.accountEditBusy = false
      render()
      break
    case 'account-credentials-submit':
      void submitAccountCredentials()
      break
    case 'account-mode': {
      const mode = publicConfig.registration
      if (mode !== 'open' && mode !== 'invite') {
        showNotice(mode === 'closed' ? '本服务器已关闭注册。' : '服务器不可达，无法注册。')
        break
      }
      ui.authMode = ui.authMode === 'login' ? 'register' : 'login'
      ui.accountAuthError = ''
      ui.turnstileToken = ''
      ui.registrationClubId = ''
      render()
      if (ui.authMode === 'register') {
        void refreshRegistrationClubs().catch((error) => showNotice(error instanceof Error ? error.message : '球队列表加载失败'))
      }
      break
    }
    case 'account-submit':
      void submitAccount()
      break
    case 'agent-token':
      void createAgentTokenOnline().then(async (token) => {
        // 复制的是一整段接入说明：令牌 + 文档链接 + 游戏简介，粘贴给 Agent 就能直接上手。
        const text = agentHandoffText({ token, origin: window.location.origin, clubName: game.clubName })
        let copied = false
        try { await navigator.clipboard.writeText(text); copied = true } catch { /* 剪贴板不可用时直接显示令牌和文档地址。 */ }
        ui.notice = copied
          ? '已复制 Agent 接入说明（令牌 + API 文档链接 + 游戏简介），直接粘贴给 AI 即可。'
          : `剪贴板不可用，请手动复制：令牌 ${token} · 文档 ${window.location.origin}/api/agent/docs`
        render()
      }).catch((error) => { ui.notice = error instanceof Error ? error.message : '生成失败'; render() })
      break
    case 'agent-revoke':
      if (!await confirmModal({
        kicker: 'Agent API',
        title: '确定重置 Agent 令牌？',
        message: '重置后旧 Agent 令牌将立即失效，需要使用新令牌重新接入。',
        confirmText: '确认重置',
        confirmTone: 'danger',
      })) break
      void revokeAgentTokenOnline().then(() => { ui.notice = 'Agent 令牌已重置，请重新复制给 AI。'; render() }).catch((error) => { ui.notice = error instanceof Error ? error.message : '重置失败'; render() })
      break
    case 'account-logout':
      leaveSpectate({ refresh: false })
      void logoutOnline().then(() => {
        onlineSessionRequested = false
        // 联机缓存只用于联机会话，不替换独立的离线档。
        const local = loadGame()
        const nextGame = local ?? createWorldGame()
        ensureSatisfaction(nextGame)
        setGame(nextGame)
        if (!local) setTeamPickPending(true)
        stopTimer()
        stopReplay()
        clearBatchState(true)
        Object.assign(ui, { screen: 'home', accountOpen: false, accountEditError: '', accountEditBusy: false, matchEngine: null, matchPlaying: false, completing: false, lineupDraft: null, autoSubsDraft: null, detailPlayerId: null, clubViewId: null, trainingPlayerId: null, reviewId: null })
        if (teamPickPending()) openNewGamePicker(true)
        ui.recycleSelectedIds = []
        ui.recycleConfirm = false
        ui.trainingPointSpend = 0
        ui.shirtNumberDraft = {}
        ui.shopYouthPlayerIds = {}
        ui.shopBreakthroughPlayerIds = {}
        ui.notice = '已退出联机账号，继续使用本地存档。'
        render()
      })
      break
    case 'theme-toggle':
      toggleTheme()
      render()
      break
    case 'new-game':
      if (isOnlineMode() || sharedActionUnavailable()) { showNotice('联机账号不能重开个人世界；请先退出账号再创建本地存档。'); break }
      if (game.activeMatch?.context.isLeague) { showNotice('联赛进行中不能开始新游戏。'); break }
      openNewGamePicker(false)
      render()
      break
    case 'newgame-close':
      if (ui.newGameRequired) break
      ui.newGameOpen = false
      render()
      break
    case 'newgame-pick':
      ui.newGameClubId = actionEl.dataset.club ?? null
      render()
      break
    case 'newgame-confirm': {
      if (isOnlineMode() || sharedActionUnavailable()) { showNotice('联机账号不能重开个人世界。'); break }
      const next = createWorldGame(ui.newGamePreview?.seed, ui.newGameClubId ?? undefined)
      ensureYouth(next)
      ensureSatisfaction(next)
      // 新档写入成功后再切换，不先清空旧存档。
      if (!cacheGameLocally(next)) { showNotice('存档保存失败：新游戏未创建，原有存档未改动。请检查浏览器存储设置和空间。'); break }
      stopTimer()
      clearBatchState(true)
      setGame(next)
      ui.shirtNumberDraft = {}
      ui.newGameOpen = false
      ui.newGamePreview = null
      setTeamPickPending(false)
      ui.newGameRequired = false
      Object.assign(ui, { screen: 'home', trainingPlayerId: null, trainingPointSpend: 0, recycleSelectedIds: [], recycleConfirm: false, trainingBookIds: [], trainingTeammateIds: [], peakCardPlayerId: null, peakCardAttr: null, detailPlayerId: null, reviewId: null, lineupDraft: null, lineupSlot: null, autoSubsDraft: null, matchAutoSubsDraft: null, notice: '新游戏已创建。', matchEngine: null, matchPlaying: false, completing: false, coachPanel: false, seasonRound: null, newsDivision: null, worldDivision: null, worldBestXITier: null, bestXiPoster: null, worldRound: null, worldFixtureClubId: 'ALL', worldClubId: null, worldPlayerId: null, newGameOpen: false, newGameClubId: null })
      maybeOpenSeasonIntro()
      maybeOpenChangelog()
      maybeNotifySeasonRetirements()
      render()
      break
    }
    case 'chemistry-detail':
      if (playerId) {
        openPlayerDetail(playerId)
        render()
      }
      break
    case 'toggle-chemistry-lock': {
      const partnerId = actionEl.dataset.partner
      if (playerId && partnerId) {
        const res = toggleChemistryLock(game, playerId, partnerId)
        if (!res.ok) {
          showNotice(res.error ?? '无法切换默契锁定')
        } else {
          saveGame(game)
          showNotice(res.locked ? `已锁定该默契羁绊（${res.count}/3）` : `已取消锁定（${res.count}/3）`)
        }
        render()
      }
      break
    }
    case 'open-satisfaction':
      if (playerId) {
        openPlayerDetail(playerId)
        ui.playerDetailView = 'profile'
        render()
        document.querySelector('#profile-satisfaction-section')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
      }
      break
    case 'detail':
      if (playerId && ui.lineupSlot && ui.screen === 'lineup') {
        // 正在选人时点名字就是换人：和横幅上「点击下面的球员替换」一致，不再弹详情。
        const target = selectedSlotTarget(ui.lineupSlot)
        ui.lineupSlot = null
        moveInDraft(playerId, target)
        break
      }
      if (playerId) {
        openPlayerDetail(playerId)
        render()
      }
      break
    case 'close-detail':
      ui.detailPlayerId = null
      render()
      break
    case 'close-club-view':
      ui.clubViewId = null
      ui.clubViewPlayerId = null
      render()
      break
    case 'start-training':
      if (playerId) await startTrainingFor(playerId)
      break
    case 'training-points-select': {
      const points = Number(actionEl.dataset.points)
      if (playerId && playerId === ui.trainingPlayerId && TRAINING_POINT_TIERS.some((tier) => tier.points === points) && points <= (game.trainingPoints ?? 0)) {
        // 切换档位会重绘弹窗，先保留细调页尚未提交的目标值。
        const targets = trainingTargetDraft(playerId)
        if (targets) setAutoTrainingConfig(game, playerId, { targets, preset: 'custom' })
        ui.trainingPointSpend = points as 0 | 10 | 20 | 30
        render()
      }
      break
    }
    case 'open-training':
      if (playerId) openTraining(playerId)
      break
    case 'training-back-batch':
      ui.trainingPlayerId = null
      ui.autoStrategyOpen = false
      ui.autoStrategyDetail = false
      render()
      break
    case 'batch-select-trainable': {
      const now = serverNow()
      const next = { ...ui.batchPlayerConfigs }
      for (const player of eligibleBatchPlayers(game)) {
        const cur = batchConfigFor(next, player.id)
        next[player.id] = { ...cur, selected: affordableNewRoundsForPlayer(player, now) > 0 }
      }
      ui.batchPlayerConfigs = next
      render()
      break
    }
    case 'batch-select-all': {
      const next = { ...ui.batchPlayerConfigs }
      for (const player of eligibleBatchPlayers(game)) {
        const cur = batchConfigFor(next, player.id)
        next[player.id] = { ...cur, selected: true }
      }
      ui.batchPlayerConfigs = next
      render()
      break
    }
    case 'batch-select-none': {
      const next = { ...ui.batchPlayerConfigs }
      for (const player of eligibleBatchPlayers(game)) {
        const cur = batchConfigFor(next, player.id)
        next[player.id] = { ...cur, selected: false }
      }
      ui.batchPlayerConfigs = next
      render()
      break
    }
    case 'batch-global-rounds': {
      const rounds = normalizeBatchRounds(actionEl.dataset.rounds)
      const players = eligibleBatchPlayers(game)
      const hasSelected = players.some((player) => batchConfigFor(ui.batchPlayerConfigs, player.id).selected)
      const next = { ...ui.batchPlayerConfigs }
      for (const player of players) {
        const cur = batchConfigFor(next, player.id)
        if (!hasSelected || cur.selected) next[player.id] = { ...cur, rounds }
      }
      ui.batchPlayerConfigs = next
      ui.notice = `已将${hasSelected ? '已选球员' : '全队'}培养次数设为：${rounds === 'max' ? '最大（耗尽精力）' : `${rounds} 次`}。`
      render()
      break
    }
    case 'batch-global-points': {
      const players = eligibleBatchPlayers(game)
      const applied = applyBatchGlobalPoints(ui.batchPlayerConfigs, players, actionEl.dataset.points)
      ui.batchPlayerConfigs = applied.configs
      ui.notice = `已将${applied.usedSelection ? '已选球员' : '全队'}每轮培养点设为：${applied.points} 点。`
      render()
      break
    }
    case 'batch-global-books-open': {
      const valid = new Set((game.legendBooks ?? []).map(bookKey))
      ui.batchGlobalBookKeys = upgradeTrainingBookKeys(game, ui.batchGlobalBookKeys).filter((key) => valid.has(key)).slice(0, maxTrainingBooks(game))
      ui.batchGlobalBookTier = 'ALL'
      ui.batchGlobalBooksOpen = true
      render()
      break
    }
    case 'batch-global-books-close':
      ui.batchGlobalBooksOpen = false
      render()
      break
    case 'batch-global-books-draft-clear':
      ui.batchGlobalBookKeys = []
      render()
      break
    case 'batch-global-books-load-preset': {
      const presets = trainingBookPresets(game)
      const presetId = presets.some((p) => p.id === ui.batchGlobalPresetId) ? ui.batchGlobalPresetId : (presets[0]?.id ?? null)
      const preset = presets.find((p) => p.id === presetId)
      if (!preset) break
      const owned = preset.bookIds
        .map((id) => game.legendBooks?.find((book) => book.id === id))
        .filter((book): book is NonNullable<typeof book> => !!book)
        .slice(0, maxTrainingBooks(game))
        .map(bookKey)
      ui.batchGlobalBookKeys = owned
      if (!owned.length) showNotice(`方案「${preset.name}」中的技能书当前库存均缺失`)
      render()
      break
    }
    case 'batch-global-books-apply': {
      if (sharedActionUnavailable()) { showNotice('联机连接已断开，请先重新连接服务器。'); break }
      const players = eligibleBatchPlayers(game)
      const { targets, usedSelection } = batchGlobalTargets(players, ui.batchPlayerConfigs)
      const targetIds = targets.map((p) => p.id)
      const res = applyBatchTrainingBooks(game, targetIds, ui.batchGlobalBookKeys)
      if (ui.trainingPlayerId && targetIds.includes(ui.trainingPlayerId)) {
        ui.trainingBookIds = trainingBookLoadout(game, ui.trainingPlayerId)
      }
      ui.batchGlobalBooksOpen = false
      const scope = usedSelection ? '已选' : '全队'
      const extra = res.partialCount > 0 || res.skippedCount > 0
        ? `（${res.partialCount + res.skippedCount} 名球员按位置/基础池自动跳过不适用技能书）`
        : ''
      ui.notice = res.chosenCount === 0
        ? `已清空${scope} ${res.updatedCount} 名球员的技能书配置。`
        : `已为${scope} ${res.updatedCount} 名球员统一配置 ${res.chosenCount} 本技能书${extra}。`
      persist()
      render()
      break
    }
    case 'batch-global-books-clear': {
      if (sharedActionUnavailable()) { showNotice('联机连接已断开，请先重新连接服务器。'); break }
      const players = eligibleBatchPlayers(game)
      const { targets, usedSelection } = batchGlobalTargets(players, ui.batchPlayerConfigs)
      const targetIds = targets.map((p) => p.id)
      const res = applyBatchTrainingBooks(game, targetIds, [])
      if (ui.trainingPlayerId && targetIds.includes(ui.trainingPlayerId)) {
        ui.trainingBookIds = []
      }
      ui.notice = `已清空${usedSelection ? '已选' : '全队'} ${res.updatedCount} 名球员的技能书配置。`
      persist()
      render()
      break
    }
    case 'batch-global-books-preset': {
      if (sharedActionUnavailable()) { showNotice('联机连接已断开，请先重新连接服务器。'); break }
      const presets = trainingBookPresets(game)
      const presetId = presets.some((p) => p.id === ui.batchGlobalPresetId) ? ui.batchGlobalPresetId : (presets[0]?.id ?? null)
      if (presetId === null) break
      const players = eligibleBatchPlayers(game)
      const { targets, usedSelection } = batchGlobalTargets(players, ui.batchPlayerConfigs)
      const targetIds = targets.map((p) => p.id)
      const res = applyBatchTrainingBookPreset(game, targetIds, presetId)
      if (!res.ok) { showNotice(res.error); break }
      if (ui.trainingPlayerId && targetIds.includes(ui.trainingPlayerId)) {
        ui.trainingBookIds = trainingBookLoadout(game, ui.trainingPlayerId)
      }
      const notes: string[] = []
      if (res.missingCount > 0) notes.push(`库存暂缺 ${res.missingCount} 本`)
      if (res.partialCount + res.skippedCount > 0) notes.push(`${res.partialCount + res.skippedCount} 人自动跳过不适用书`)
      ui.notice = `已将方案「${res.presetName}」套用到${usedSelection ? '已选' : '全队'} ${res.updatedCount} 名球员${notes.length ? `（${notes.join('，')}）` : ''}。`
      persist()
      render()
      break
    }
    case 'batch-recycle-preset': {
      const ca = Number(actionEl.dataset.ca ?? 0)
      ui.batchRecycleRule = ca > 0
        ? normalizeRecycleRule({ enabled: true, maxCa: ca })
        : { ...ui.batchRecycleRule, enabled: false }
      render()
      break
    }
    case 'batch-start':
      await startBatchTraining()
      break
    case 'batch-start-cancel':
      ui.batchStartConfirm = null
      render()
      break
    case 'batch-start-confirm':
      await confirmBatchTraining()
      break
    case 'batch-pause':
      pauseBatchRun('已手动暂停')
      break
    case 'batch-resume':
      if (ui.batchRun && ui.batchRun.status === 'paused') {
        ui.batchRun.status = 'running'
        ui.batchRun.pauseReason = undefined
        ui.notice = '已继续批量培养。'
        render()
      }
      break
    case 'batch-stop':
      if (ui.batchRun && ui.batchRun.status !== 'done') {
        const hasProgress = ui.batchRun.entries[ui.batchRun.activeIndex]?.currentActionTotal > 0
        clearPendingBatchTraining()
        const waitingForSettlement = !!pendingBatchSettle
        pendingBatchSettle = null
        clearTrainingCheckpoint()
        clearBatchTimer()
        for (const entry of ui.batchRun.entries) {
          if (entry.status === 'running' || entry.status === 'pending') {
            entry.status = entry.completedRounds > 0 ? 'done' : 'stopped'
            entry.note = '已手动停止'
          }
        }
        ui.batchRun.status = 'done'
        ui.batchRun.finishedAt = serverNow()
        ui.batchRun.pauseReason = undefined
        ui.notice = '已停止批量培养；进行中的单人培养仍保留在培养页，可随时继续或放弃。'
        if (!batchAsyncBusy && !waitingForSettlement && hasProgress) persist()
        render()
      }
      break
    case 'batch-dismiss':
      if (ui.batchRun?.status === 'done') {
        ui.batchRun = null
        render()
      }
      break
    case 'batch-toggle-expand':
      if (ui.batchRun) {
        ui.batchRun.expanded = !ui.batchRun.expanded
        render()
      }
      break
    case 'batch-filter': {
      const filter = actionEl.dataset.filter as BatchListFilter | undefined
      if (ui.batchRun && (filter === 'all' || filter === 'running' || filter === 'done' || filter === 'pending')) {
        ui.batchRun.filter = filter
        render()
      }
      break
    }
    case 'batch-books-open': {
      const player = game.roster.find(item => item.id === playerId)
      if (player && !isYouthTrainee(player)) {
        ui.batchBookPlayerId = player.id
        ui.batchBookTier = 'ALL'
        render()
      }
      break
    }
    case 'batch-books-close':
      ui.batchBookPlayerId = null
      render()
      break
    case 'batch-books-clear':
      if (playerId) {
        const res = setTrainingBookLoadout(game, playerId, [])
        if (!res.ok) { showNotice(res.error ?? '无法清空技能书'); break }
        if (ui.trainingPlayerId === playerId) ui.trainingBookIds = []
        persist()
        render()
      }
      break
    case 'book-presets-open':
      editBookPreset(ui.trainingBookPresetId)
      render()
      break
    case 'book-preset-copy': {
      const player = game.roster.find(item => item.id === playerId)
      if (!player) break
      const keys = actionEl.closest('.batch-book-modal') ? trainingBookLoadout(game, player.id) : ui.trainingBookIds
      editBookPreset(null, filterTrainingBookIds(player, keys))
      render()
      break
    }
    case 'book-presets-close':
      ui.trainingBookPresetEditor = null
      render()
      break
    case 'book-preset-save': {
      const draft = ui.trainingBookPresetEditor
      if (!draft) break
      if (sharedActionUnavailable()) { showNotice('联机连接已断开，请先重新连接服务器。'); break }
      const { preset, error } = storeTrainingBookPreset(game, draft.id, draft.name, draft.bookIds)
      if (!preset) { showNotice(error ?? '无法保存技能书方案'); break }
      ui.trainingBookPresetId = preset.id
      editBookPreset(preset.id)
      ui.notice = `已保存技能书方案「${preset.name}」。`
      persist()
      render()
      break
    }
    case 'book-preset-delete': {
      const preset = trainingBookPresets(game).find(item => item.id === ui.trainingBookPresetEditor?.id)
      if (!preset) break
      if (sharedActionUnavailable()) { showNotice('联机连接已断开，请先重新连接服务器。'); break }
      if (!await confirmModal({
        kicker: '技能书方案',
        title: `删除方案「${preset.name}」？`,
        message: '已套用给球员的技能书配置不会改变。',
        confirmText: '确认删除',
        confirmTone: 'danger',
      })) break
      removeTrainingBookPreset(game, preset.id)
      if (ui.trainingBookPresetId === preset.id) ui.trainingBookPresetId = null
      editBookPreset(null)
      ui.notice = `已删除技能书方案「${preset.name}」。`
      persist()
      render()
      break
    }
    case 'book-preset-apply': {
      if (!playerId || ui.trainingBookPresetId === null) break
      if (sharedActionUnavailable()) { showNotice('联机连接已断开，请先重新连接服务器。'); break }
      const res = applyTrainingBookPreset(game, playerId, ui.trainingBookPresetId)
      if (!res.ok) { showNotice(res.error ?? '无法套用技能书方案'); break }
      if (ui.trainingPlayerId === playerId) ui.trainingBookIds = trainingBookLoadout(game, playerId)
      ui.notice = '已套用技能书方案，下次培养会使用。'
      persist()
      render()
      break
    }
    case 'training-books-save': {
      const id = playerId ?? ui.trainingPlayerId
      if (!id) break
      const player = game.roster.find((item) => item.id === id)
      if (player) ui.trainingBookIds = filterTrainingBookIds(player, ui.trainingBookIds)
      const result = setTrainingBookLoadout(game, id, ui.trainingBookIds)
      if (!result.ok) { showNotice(result.error ?? '无法保存技能卡配置'); break }
      ui.notice = '技能卡配置已保存，下次培养也会使用。'
      persist()
      render()
      break
    }
    case 'training-execute':
      executeTraining()
      break
    case 'event-option':
      if (actionEl.dataset.option) chooseEvent(actionEl.dataset.option)
      break
    case 'batch-target-ca-apply': {
      const input = document.getElementById('batch-target-ca-input') as HTMLInputElement | null
      const raw = input?.value.trim() ?? (ui.batchTargetCa !== null ? String(ui.batchTargetCa) : '')
      const num = raw ? Number(raw) : 0
      const targetCa = Number.isFinite(num) && num > 0 ? Math.round(Math.min(2000, Math.max(1, num))) : undefined
      ui.batchTargetCa = targetCa ?? null
      const selectedIds = eligibleBatchPlayers(game)
        .filter((p) => batchConfigFor(ui.batchPlayerConfigs, p.id).selected)
        .map((p) => p.id)
      if (!selectedIds.length) {
        ui.notice = '请先勾选要设置目标 CA 的球员。'
        render()
        break
      }
      for (const id of selectedIds) setAutoTrainingConfig(game, id, { targetCa })
      persist()
      ui.notice = targetCa
        ? `已为 ${selectedIds.length} 名已选球员设置目标 CA ≤ ${targetCa}（保留各自培养方向与技能书）。`
        : `已取消 ${selectedIds.length} 名已选球员的目标 CA 限制。`
      render()
      break
    }
    case 'batch-target-ca-clear': {
      ui.batchTargetCa = null
      const selectedIds = eligibleBatchPlayers(game)
        .filter((p) => batchConfigFor(ui.batchPlayerConfigs, p.id).selected)
        .map((p) => p.id)
      if (!selectedIds.length) {
        ui.notice = '已清空统一目标 CA 输入。'
        render()
        break
      }
      for (const id of selectedIds) setAutoTrainingConfig(game, id, { targetCa: undefined })
      persist()
      ui.notice = `已取消 ${selectedIds.length} 名已选球员的目标 CA 限制。`
      render()
      break
    }
    case 'training-auto-preset': {
      const id = playerId ?? ui.trainingPlayerId
      const preset = actionEl.dataset.preset as Exclude<AutoTrainingPresetId, 'custom'> | undefined
      if (!id || !preset) break
      syncTrainingTargetCaDraft(id)
      const next = applyAutoTrainingPreset(game, id, preset)
      if (next) {
        persist()
        const player = game.roster.find((item) => item.id === id)
        if (player) ui.notice = `已选预设：${autoPresetLabel(player, next)}`
      }
      render()
      break
    }
    case 'training-auto-target-ca-clear': {
      const id = playerId ?? ui.trainingPlayerId
      if (!id) break
      setAutoTrainingConfig(game, id, { targetCa: undefined })
      persist()
      ui.notice = '已取消目标 CA 限制。'
      render()
      break
    }
    case 'training-auto-mode': {
      const id = playerId ?? ui.trainingPlayerId
      if (!id) break
      syncTrainingTargetCaDraft(id)
      const mode = actionEl.dataset.mode === 'targets' || actionEl.dataset.mode === 'max' ? actionEl.dataset.mode : 'priority'
      setAutoTrainingConfig(game, id, { mode, preset: mode === 'max' ? 'max' : mode === 'targets' ? 'custom' : undefined })
      persist()
      ui.notice = mode === 'targets' ? '自动培养改为：把主属性补到最低目标。' : mode === 'max' ? '自动培养改为：每次选属性成长最多的那一项。' : '自动培养改为：按属性优先级依次练满。'
      render()
      break
    }
    case 'training-auto-priority': {
      const id = playerId ?? ui.trainingPlayerId
      if (!id) break
      const attr = actionEl.dataset.attr as AttrKey | undefined
      const config = autoTrainingConfig(game, id)
      const index = attr ? config.priority.indexOf(attr) : -1
      const to = actionEl.dataset.dir === 'up' ? index - 1 : index + 1
      if (index >= 0 && to >= 0 && to < config.priority.length) {
        const priority = [...config.priority]
        ;[priority[index], priority[to]] = [priority[to], priority[index]]
        setAutoTrainingConfig(game, id, { priority, preset: 'custom' })
        persist()
      }
      render()
      break
    }
    case 'training-auto-reset': {
      const id = playerId ?? ui.trainingPlayerId
      const player = id ? game.roster.find((item) => item.id === id) : undefined
      if (!id || !player) break
      setAutoTrainingConfig(game, id, { preset: 'signature', mode: 'priority', priority: defaultAutoPriority(player) })
      persist()
      ui.notice = '已恢复默认优先级：先练这名球员自己的 2 个主要属性。'
      render()
      break
    }
    case 'training-auto-save': {
      const id = playerId ?? ui.trainingPlayerId
      if (!id) break
      const caDraft = trainingTargetCaDraft()
      const targets: Partial<Record<AttrKey, number>> = { ...autoTrainingConfig(game, id).targets }
      document.querySelectorAll<HTMLInputElement>('input[data-auto-target]').forEach((input) => {
        const key = input.dataset.autoTarget as AttrKey | undefined
        if (!key) return
        const value = Number(input.value)
        targets[key] = Number.isFinite(value) ? Math.round(Math.max(0, Math.min(2000, value))) : 0
      })
      setAutoTrainingConfig(game, id, {
        targets,
        preset: 'custom',
        ...(caDraft.present ? { targetCa: caDraft.targetCa } : {}),
      })
      persist()
      ui.notice = caDraft.present && caDraft.targetCa ? `最低目标与目标 CA（≤${caDraft.targetCa}）已保存。` : '最低目标设置已保存。'
      render()
      break
    }
    case 'training-auto-confirm': {
      const id = playerId ?? ui.trainingPlayerId
      if (!id) break
      const targets = trainingTargetDraft(id)
      const caDraft = trainingTargetCaDraft()
      if (!game.training[id] && !game.candidates[id]) {
        const started = await beginTraining(id)
        if (!started.ok) {
          showNotice(started.error ?? '无法开始培养')
          break
        }
        ui.trainingBookIds = []
        ui.trainingTeammateIds = []
        ui.trainingPlayerId = id
        ui.screen = 'training'
      }
      setAutoTrainingConfig(game, id, {
        ...(targets ? { targets, preset: 'custom' as const } : {}),
        ...(caDraft.present ? { targetCa: caDraft.targetCa } : {}),
        autopilot: true,
      })
      ui.autoStrategyOpen = false
      ui.autoStrategyDetail = false
      persist()
      const player = game.roster.find((item) => item.id === id)
      const nextCfg = autoTrainingConfig(game, id)
      const label = player ? autoPresetLabel(player, nextCfg) : ''
      const caNote = nextCfg.targetCa ? ` · 控CA≤${nextCfg.targetCa}` : ''
      ui.notice = `已开启自动培养${label ? `（${label}${caNote}）` : ''}：后续回合将自动进行。`
      render()
      break
    }
    case 'training-auto-toggle': {
      const id = playerId ?? ui.trainingPlayerId
      if (!id) break
      if (autoTrainingConfig(game, id).autopilot) {
        setAutoTrainingConfig(game, id, { autopilot: false })
        persist()
        ui.notice = '已暂停自动培养。'
        render()
        break
      }
      if (ui.trainingPlayerId !== id) {
        ui.trainingPointSpend = 0
        ui.trainingBookIds = trainingBookLoadout(game, id)
      }
      ui.trainingPlayerId = id
      ui.autoStrategyOpen = true
      ui.autoStrategyDetail = false
      render()
      break
    }
    case 'auto-strategy-open':
      if (playerId && ui.trainingPlayerId !== playerId) {
        ui.trainingPlayerId = playerId
        ui.trainingPointSpend = 0
        ui.trainingBookIds = trainingBookLoadout(game, playerId)
      }
      ui.autoStrategyOpen = true
      ui.autoStrategyDetail = false
      render()
      break
    case 'auto-strategy-detail-open':
      syncTrainingTargetCaDraft(ui.trainingPlayerId)
      ui.autoStrategyDetail = true
      render()
      break
    case 'auto-strategy-detail-back':
      syncTrainingTargetCaDraft(ui.trainingPlayerId)
      ui.autoStrategyDetail = false
      render()
      break
    case 'auto-strategy-close':
      syncTrainingTargetCaDraft(ui.trainingPlayerId)
      ui.autoStrategyOpen = false
      ui.autoStrategyDetail = false
      render()
      break
    case 'confirm-candidate':
      if (playerId) {
        const result = confirmTraining(game, playerId)
        ui.notice = result.ok ? `${result.replacedName ?? ''} 换上了新卡，体能和精力不变。` : result.error ?? '换卡失败'
        if (result.ok) {
          ui.trainingPlayerId = playerId
          ui.trainingBookIds = trainingBookLoadout(game, playerId)
          ui.lineupDraft = null
          ui.autoSubsDraft = null
        }
        render()
      }
      break
    case 'keep-candidate':
      if (playerId) {
        const result = keepTraining(game, playerId)
        ui.notice = result.ok ? '新卡留在库存，球员继续用原来的卡。' : result.error ?? '操作失败'
        if (result.ok) ui.trainingBookIds = trainingBookLoadout(game, playerId)
        render()
      }
      break
    case 'discard-candidate':
      if (playerId) {
        const result = discardTraining(game, playerId)
        ui.notice = result.ok ? '已丢弃这张卡，球员继续用原来的卡。' : result.error ?? '操作失败'
        if (result.ok) ui.trainingBookIds = trainingBookLoadout(game, playerId)
        render()
      }
      break
    case 'card-equip':
      if (playerId) equipFromUI(playerId, actionEl.dataset.card || null)
      break
    case 'scout-report-page':
    case 'scout-expedition-page': {
      const page = Number(actionEl.dataset.page)
      if (!Number.isInteger(page) || page < 0) break
      const isReport = action === 'scout-report-page'
      if (isReport) ui.scoutReportPage = page
      else ui.scoutExpeditionPage = page
      render()
      document.querySelector(isReport ? '.scout-reports-section .pager' : '.scout-expedition-box .pager')?.scrollIntoView({ block: 'start' })
      break
    }
    case 'scout-start': {
      const source = actionEl.dataset.source
      const clubId = actionEl.dataset.club
      const level = Number(actionEl.closest('.scout-controls')?.querySelector<HTMLSelectElement>('[data-scout-level]')?.value)
      if (!playerId || (source !== 'club' && source !== 'transfer' && source !== 'market') ||
          !SCOUT_LEVELS.some(item => item.level === level) || (source !== 'market' && !clubId)) break
      if (sharedActionUnavailable()) { showNotice('联机连接已断开，请先重新连接服务器'); break }
      cardActionPending = true
      syncAutoTraining()
      try {
        if (isOnlineMode()) {
          ui.notice = '服务器正在确认球探委托，请稍候…'
          render()
          await startScoutingOnline(playerId, source as ScoutSource, level as ScoutLevel, clubId)
        } else {
          const result = commitOfflineTransaction(() => {
            let target: Player | undefined
            if (source === 'market') {
              const player = game.freeStars.find(item => item.id === playerId)
              if (player && isLocalFreeAgentAvailable(game, player, Date.now())) target = untrainedPlayer(player)
            } else if (source === 'transfer') {
              const offer = aiTransferOffers({ ...game, aiTeams: worldTransferTeams(game) }).find(item => item.team.id === clubId && item.player.id === playerId)
              if (offer) target = untrainedPlayer(offer.player)
            } else {
              const team = game.aiTeams.find(item => item.id === clubId) ?? (game.world && clubId ? ownerlessTeamsNow(game.world)[clubId] : undefined)
              target = team?.players.find(item => item.id === playerId)
            }
            return target ? startScouting(game, target, { source, ...(clubId ? { clubId } : {}) }, level, Date.now()) : { ok: false, error: '球员已不在指定球队或市场，请刷新后重试。' }
          })
          if (!result.ok) throw new Error(result.error ?? '球探委托失败')
        }
        ui.scoutReportPage = 0
        ui.notice = '球探已出发，报告到期后可在转会页查看。'
      } catch (error) {
        ui.notice = error instanceof Error ? error.message : '球探委托失败'
      } finally {
        cardActionPending = false
      }
      render()
      break
    }
    case 'scout-delete': {
      const reportId = actionEl.dataset.report
      if (!reportId || !await confirmModal({
        kicker: '球探报告',
        title: '确定删除这份球探报告？',
        message: '删除不返还球探费用，且可能结束该报告对市场球员的暂留。',
        confirmText: '确认删除',
        confirmTone: 'danger',
      })) break
      if (sharedActionUnavailable()) { showNotice('联机连接已断开，请先重新连接服务器'); break }
      cardActionPending = true
      syncAutoTraining()
      try {
        if (isOnlineMode()) {
          const next = await deleteScoutingOnline(reportId)
          applyOnlineGame(next, '球探报告已删除，费用不退还。')
        } else {
          const result = commitOfflineTransaction(() => deleteScoutReport(game, reportId, Date.now()))
          if (!result.ok) throw new Error(result.error ?? '删除失败')
          ui.notice = '球探报告已删除，费用不退还。'
        }
      } catch (error) { ui.notice = error instanceof Error ? error.message : '删除失败' }
      finally { cardActionPending = false }
      render()
      break
    }
    case 'scout-refresh': {
      if (sharedActionUnavailable()) { showNotice('联机连接已断开，请先重新连接服务器'); break }
      if (isOnlineMode() && !scoutRefreshPending) {
        scoutRefreshPending = true
        try { if (await refreshGameOnline(() => game)) ui.notice = '球探报告已刷新（含外派结果）。' }
        catch (error) { ui.notice = error instanceof Error ? error.message : '报告刷新失败' }
        finally { scoutRefreshPending = false }
      }
      render()
      break
    }
    case 'scout-expedition-start': {
      const controls = actionEl.closest('.scout-expedition-controls')
      const posRaw = controls?.querySelector<HTMLSelectElement>('[data-scout-exp-pos]')?.value ?? 'ALL'
      const level = Number(controls?.querySelector<HTMLSelectElement>('[data-scout-exp-level]')?.value)
      if (!isScoutExpeditionPosition(posRaw) || !SCOUT_EXPEDITION_LEVELS.some((item) => item.level === level)) break
      if (sharedActionUnavailable()) { showNotice('联机连接已断开，请先重新连接服务器'); break }
      cardActionPending = true
      syncAutoTraining()
      try {
        if (isOnlineMode()) {
          ui.notice = '服务器正在派遣外派球探，请稍候…'
          render()
          await startScoutExpeditionOnline(posRaw as ScoutExpeditionPosition, level as ScoutLevel)
        } else {
          const result = commitOfflineTransaction(() => {
            const at = Date.now()
            const offMarketPool = [
              ...game.freeStars.filter((p) => !isLocalFreeAgentAvailable(game, p, at)),
              ...(game.reserveStars ?? []),
            ]
            return startScoutExpedition(game, offMarketPool, posRaw, level, at)
          })
          if (!result.ok) throw new Error(result.error ?? '球探外派失败')
        }
        ui.scoutExpeditionPage = 0
        ui.notice = '球探已出发寻人，返回后可在球探中心查看市场外候选人上限报告！'
      } catch (error) {
        ui.notice = error instanceof Error ? error.message : '球探外派失败'
      } finally {
        cardActionPending = false
      }
      render()
      break
    }
    case 'scout-expedition-launch': {
      const expeditionId = actionEl.dataset.expedition
      if (!expeditionId || !playerId) break
      if (sharedActionUnavailable()) { showNotice('联机连接已断开，请先重新连接服务器'); break }
      const bidInput = actionEl.closest('.scout-exp-launch-box')?.querySelector<HTMLInputElement>('[data-exp-bid-amount]')
      const amount = bidInput ? Math.floor(Number(bidInput.value)) : undefined
      cardActionPending = true
      syncAutoTraining()
      try {
        if (isOnlineMode()) {
          ui.notice = '正在将该球员引入公开自由市场并发起首拍…'
          render()
          await launchScoutExpeditionAuctionOnline(expeditionId, playerId, amount)
          ui.notice = '已将球员引入全服自由市场并占免手续费第一口出价（1 小时公开竞拍），可在「自由球员」页查看倒计时！'
        } else {
          const result = commitOfflineTransaction(() => {
            const at = Date.now()
            const checked = validateScoutExpeditionLaunch(game, expeditionId, playerId, at)
            if (!checked.ok) return checked
            let target = game.freeStars.find((p) => p.id === playerId)
            let fromReserve = false
            if (!target) {
              const reserve = (game.reserveStars ?? []).find((p) => p.id === playerId)
              if (reserve) {
                target = untrainedPlayer(reserve)
                fromReserve = true
              }
            }
            if (!target) return { ok: false, error: `${checked.candidate.playerName} 已离开候选池` }
            target.releasedToMarket = true
            if (fromReserve) game.freeStars.push(target)
            const signed = buyFreeAgent(game, playerId)
            if (!signed.ok) return signed
            if (fromReserve) game.reserveStars = (game.reserveStars ?? []).filter((p) => p.id !== playerId)
            checked.candidate.launchedAt = at
            return { ok: true, playerName: checked.candidate.playerName }
          })
          if (!result.ok) throw new Error(result.error ?? '签约失败')
          ui.notice = `已成功将 ${'playerName' in result ? result.playerName : '目标球员'} 引入市场并按底价签入阵容！`
        }
      } catch (error) {
        ui.notice = error instanceof Error ? error.message : '操作失败'
      } finally {
        cardActionPending = false
      }
      render()
      break
    }
    case 'scout-expedition-delete': {
      const expeditionId = actionEl.dataset.expedition
      if (!expeditionId || !await confirmModal({
        kicker: '球探外派',
        title: '确定删除这条球探外派记录？',
        message: '删除后不可恢复，也不会退还外派费用。',
        confirmText: '确认删除',
        confirmTone: 'danger',
      })) break
      if (sharedActionUnavailable()) { showNotice('联机连接已断开，请先重新连接服务器'); break }
      cardActionPending = true
      syncAutoTraining()
      try {
        if (isOnlineMode()) {
          const next = await deleteScoutExpeditionOnline(expeditionId)
          applyOnlineGame(next, '球探外派记录已删除。')
        } else {
          const result = commitOfflineTransaction(() => deleteScoutExpedition(game, expeditionId, Date.now()))
          if (!result.ok) throw new Error(result.error ?? '删除失败')
          ui.notice = '球探外派记录已删除。'
        }
      } catch (error) {
        ui.notice = error instanceof Error ? error.message : '删除失败'
      } finally {
        cardActionPending = false
      }
      render()
      break
    }
    case 'card-recycle-select-all': {
      const ids = [...document.querySelectorAll<HTMLInputElement>('input[data-recycle-card]:not(:disabled)')]
        .map((input) => input.dataset.recycleCard).filter((id): id is string => !!id)
      ui.recycleSelectedIds = [...new Set([...ui.recycleSelectedIds, ...ids])]
      ui.recycleConfirm = false
      render()
      break
    }
    case 'card-recycle-all':
    case 'card-recycle-open': {
      if (sharedActionUnavailable()) { showNotice('联机连接已断开，请先重新连接服务器'); break }
      ui.recycleConfirm = false
      if (isOnlineMode()) {
        cardActionPending = true
        syncAutoTraining()
        ui.notice = '正在同步球员卡，请稍候…'
        render()
        try {
          await flushOnlineNow()
          if (!isOnlineMode() || onlineState.error) throw new Error(onlineState.error || '请先连接服务器')
        } catch (error) {
          cardActionPending = false
          showNotice(error instanceof Error ? error.message : '同步失败，请重试')
          break
        }
        cardActionPending = false
      }
      // 联机同步后再确定全库存清单；后续确认只提交预览过的卡。
      const cards = action === 'card-recycle-all' ? recyclableCards() : selectedRecycleCards()
      ui.recycleSelectedIds = cards.map((card) => card.id)
      if (!cards.length) { showNotice(action === 'card-recycle-all' ? '没有可回收的球员卡。' : '请先选择可回收的球员卡。'); break }
      recyclePreviewSnapshot = JSON.stringify(cards)
      recyclePreviewRevision = isOnlineMode() ? onlineState.revision : null
      ui.recycleConfirm = true
      ui.notice = '请核对回收预览；确认后无法恢复。'
      render()
      document.getElementById('recycle-preview-title')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      break
    }
    case 'card-recycle-cancel':
      ui.recycleConfirm = false
      render()
      break
    case 'card-recycle-lock': {
      const id = actionEl.dataset.card
      const locked = actionEl.dataset.locked === 'true'
      if (!id) break
      if (sharedActionUnavailable()) { showNotice('联机连接已断开，请先重新连接服务器'); break }
      cardActionPending = true
      syncAutoTraining()
      try {
        if (isOnlineMode()) {
          ui.notice = '服务器正在确认锁定状态，请稍候…'
          render()
          await setCardRecycleLockOnline(id, locked)
        }
        else {
          const result = commitOfflineTransaction(() => setCardRecycleLock(game, id, locked))
          if (!result.ok) throw new Error(result.error ?? '操作失败')
        }
        if (locked) ui.recycleSelectedIds = ui.recycleSelectedIds.filter((item) => item !== id)
        ui.recycleConfirm = false
        ui.notice = locked ? '球员卡已锁定，不能回收或手动删除；挂牌出售成交仍会销毁。' : '球员卡已解锁。'
      } catch (error) {
        ui.notice = error instanceof Error ? error.message : '锁定操作失败'
      } finally {
        cardActionPending = false
      }
      render()
      break
    }
    case 'card-recycle-confirm': {
      if (!ui.recycleConfirm) break
      const cards = selectedRecycleCards()
      const ids = cards.map((card) => card.id)
      if (!ids.length || JSON.stringify(cards) !== recyclePreviewSnapshot) {
        ui.recycleConfirm = false
        showNotice('球员卡或存档状态已变化，请重新预览后确认。')
        break
      }
      if (sharedActionUnavailable()) { showNotice('联机连接已断开，请先重新连接服务器'); break }
      cardActionPending = true
      syncAutoTraining()
      try {
        if (isOnlineMode()) {
          ui.notice = '服务器正在确认回收，请稍候…'
          render()
          if (recyclePreviewRevision === null) throw new Error('回收预览已失效，请重新预览。')
          await recycleCardsOnline(ids, recyclePreviewRevision)
        } else {
          const result = commitOfflineTransaction(() => recyclePlayerCards(game, ids))
          if (!result.ok) throw new Error(result.error ?? '回收失败')
        }
        ui.recycleSelectedIds = []
        ui.recycleConfirm = false
        ui.notice = `已回收 ${ids.length} 张球员卡，共享培养点余额 ${game.trainingPoints ?? 0}。`
      } catch (error) {
        ui.recycleConfirm = false
        ui.notice = error instanceof Error ? error.message : '回收失败'
      } finally {
        cardActionPending = false
      }
      render()
      break
    }
    case 'card-delete':
      ui.cardDeleteId = actionEl.dataset.card ?? null
      render()
      break
    case 'card-delete-cancel':
      ui.cardDeleteId = null
      render()
      break
    case 'card-delete-confirm': {
      const result = removePlayerCard(game, actionEl.dataset.card ?? '')
      ui.cardDeleteId = null
      ui.notice = result.ok ? '已从库存删除这张卡。' : `删除失败：${result.error ?? '未知错误'}`
      render()
      break
    }
    case 'lineup-tab':
      ui.lineupTab = actionEl.dataset.tab === 'set-piece' ? 'set-piece' : 'squad'
      render()
      break
    case 'lineup-auto': {
      if (lineupLockedNow()) {
        showNotice('阵容已锁定：开赛前 30 分钟内不能修改，比赛由服务器自动结算。')
        break
      }
      const prevBase = ui.lineupDraft ?? game.lineup
      const prevIn18 = new Set([...prevBase.starters.map((s) => s.playerId), ...prevBase.bench])
      const filled = autoFillLineupDraft()
      ui.lineupDraft = filled.lineup
      // 若玩家启用了指定未入选白名单，被轮换出 18 人的原主力/替补自动保留在白名单内，确保体能恢复后能自动轮回，同时绝不纳入未勾选的青训/非轮换球员。
      if (filled.poolScope === 'selected' && ui.autoSubsDraft?.preMatchPool === 'selected') {
        const nextIn18 = new Set([...filled.lineup.starters.map((s) => s.playerId), ...filled.lineup.bench])
        const rotatedOut = [...prevIn18].filter((id) => !nextIn18.has(id))
        if (rotatedOut.length) {
          const merged = [...new Set([...(ui.autoSubsDraft.preMatchReserveIds ?? []), ...rotatedOut])]
          ui.autoSubsDraft.preMatchReserveIds = merged
        }
      }
      if (ui.autoSubsDraft) ui.autoSubsDraft = sanitizeAutoSubPlan(game.roster, ui.lineupDraft, ui.autoSubsDraft)
      const scopeHint = filled.poolScope === 'best'
        ? ''
        : filled.fellBack
          ? '（白名单内健康人数或门将不足，已安全回退全队）'
          : filled.poolScope === 'bench'
            ? '（仅在当前 18 人内轮换；如需纳入未入选球员请在下方勾选白名单）'
            : filled.poolScope === 'selected'
              ? `（仅在当前 18 人 + ${filled.reserveCount} 名指定未入选白名单内轮换）`
              : '（全队合资格名单）'
      ui.notice = `${{ best: '已按 CA 和熟练度排出最强阵容（排除伤停）', half: '已部分轮换：保留健康首发，优先替换疲劳球员，体能相同时再看能力', full: '已全部轮换：健康、体能优先，体能相同时再看 CA 和位置适配' }[ui.lineupAutoMode]}${scopeHint}，记得保存。`
      render()
      break
    }
    case 'lineup-save':
      applyLineup()
      break
    case 'lineup-reset':
      if (lineupLockedNow() || game.activeMatch) {
        showNotice('阵容已锁定或比赛进行中，不能撤销战术修改。')
        break
      }
      ui.lineupDraft = structuredClone(game.lineup)
      ui.autoSubsDraft = game.autoSubs ? structuredClone(game.autoSubs) : emptyAutoSubs()
      ui.spSelectedSlot = null
      ui.notice = '已撤销未保存的战术修改。'
      render()
      break
    case 'lineup-slot':
      ui.lineupSlot = ui.lineupSlot === actionEl.dataset.slot ? null : actionEl.dataset.slot ?? null
      render()
      break
    case 'lineup-assign':
      if (playerId && ui.lineupSlot) {
        const target = selectedSlotTarget(ui.lineupSlot)
        ui.lineupSlot = null
        moveInDraft(playerId, target)
      }
      break
    case 'lineup-formation':
      if (lineupLockedNow()) {
        showNotice('阵容已锁定：开赛前 30 分钟内不能修改，比赛由服务器自动结算。')
        break
      }
      if (ui.lineupDraft && actionEl.dataset.formation && actionEl.dataset.formation !== ui.lineupDraft.formationId) {
        const now = isOnlineMode() ? serverNow() : Date.now()
        const unavailable = new Set(game.roster.filter((player) => injuryUntil(game, player, now) !== null).map((p) => p.id))
        const seasonIdx = game.world?.seasonIndex ?? game.season.index
        const eligibleIds = seasonIdx >= FFP_START_SEASON
          && game.roster.length > 25
          && (game.season.tier === 'champions' || game.season.tier === 'division1')
          ? new Set(resolveRegisteredIds(game.roster, game.ffp?.registeredIds, ui.lineupDraft, ffpClubContext(game)))
          : undefined
        const resolved = rotationRosterPoolForPlan(game.roster, ui.lineupDraft, ui.autoSubsDraft ?? game.autoSubs, { unavailable, eligibleIds })
        const available = resolved.pool.filter((player) => !unavailable.has(player.id))
        const fallbackAvailable = game.roster.filter((player) => !unavailable.has(player.id))
        ui.lineupDraft = structuredClone(
          autoFillLineup(available.length >= 11 ? available : fallbackAvailable, actionEl.dataset.formation as Lineup['formationId'], ui.lineupDraft.tactics, ui.lineupDraft),
        )
        if (ui.autoSubsDraft) ui.autoSubsDraft = sanitizeAutoSubPlan(game.roster, ui.lineupDraft, ui.autoSubsDraft)
        ui.lineupSlot = null
        render()
      }
      break
    case 'lineup-instruction': {
      const field = actionEl.dataset.field as InstructionFieldId | undefined
      const value = actionEl.dataset.value
      if (field && value) {
        updateLineupDraft((draft) => {
          const base = draft.tacticalInstructions ?? instructionsFromLegacyTactics(draft.tactics)
          const next = setInstructionField(base, field, value)
          draft.tacticalInstructions = next
          draft.tactics = legacyTacticsFromInstructions(next)
        })
      }
      break
    }
    case 'lineup-style-reset': {
      updateLineupDraft((draft) => {
        const styleId = draft.tacticalStyle && isStyleId(draft.tacticalStyle) ? draft.tacticalStyle : 'blank'
        const tpl = styleByRevision(styleId, 3)
        draft.tacticalStyle = styleId
        draft.tacticalInstructions = cloneInstructions(tpl.instructions)
        draft.tactics = legacyTacticsFromInstructions(tpl.instructions)
      })
      break
    }
    case 'lineup-plan-reset': {
      updateLineupDraft((draft) => {
        delete draft.matchPlan
      })
      break
    }
    case 'lineup-tactic': {
      const tactic = actionEl.dataset.tactic as keyof Tactics | undefined
      if (tactic && actionEl.dataset.value) {
        updateLineupDraft((draft) => {
          ;(draft.tactics as unknown as Record<string, string>)[tactic] = actionEl.dataset.value!
          if (draft.tacticalInstructions) {
            draft.tacticalInstructions = instructionsFromLegacyTactics(draft.tactics, draft.tacticalInstructions)
          }
        })
      }
      break
    }
    case 'start-league': {
      if (ui.completing) break
      ui.completing = true
      try {
        if (isOnlineMode()) await leagueActionOnline({ action: 'start_league' })
        else {
          const result = startLeagueOnMatchday(game)
          if (!result.ok) throw new Error(result.error ?? '无法开始比赛')
          if (result.gameDays > 0) {
            ui.notice = `已跳至第 ${game.season.round} 轮开赛时间，全队体能与精力已按时间恢复。`
          }
          advanceLeagueRealtime(game)
        }
        ui.screen = 'match'
        ui.matchEngine = restoreActiveEngine(game)
        ui.matchPlaying = false
        ui.coachPanel = false
        ui.matchAutoSubsDraft = null
        if (!isOnlineMode()) persist()
        render()
      } catch (error) {
        showNotice(error instanceof Error ? error.message : '无法开始比赛')
      } finally {
        ui.completing = false
      }
      break
    }
    case 'skip-postseason': {
      if (isOnlineMode()) break
      const jump = skipToPostseasonEnd(game)
      if (!jump.ok) {
        showNotice(jump.error ?? '无法跳过赛后休整')
        break
      }
      const next = startNextSeasonAction(game)
      ui.notice = next.ok
        ? `已跳至新赛季：第 ${game.season.index} 赛季开始。`
        : next.error ?? '休整已结束，可以开始下一赛季'
      persist()
      if (next.ok) {
        maybeOpenSeasonIntro()
        maybeOpenChangelog()
        maybeNotifySeasonRetirements(true)
      }
      render()
      break
    }
    case 'next-season': {
      if (isOnlineMode()) {
        try {
          await nextWorldSeasonOnline()
          ui.notice = '全服已同步进入新赛季；升降级、年龄与合同已结算。'
          maybeOpenSeasonIntro()
          maybeOpenChangelog()
          maybeNotifySeasonRetirements(true)
        } catch (error) { ui.notice = error instanceof Error ? error.message : '全服赛季尚未结束' }
      } else {
        const result = startNextSeasonAction(game)
        ui.notice = result.ok ? `第 ${game.season.index} 赛季已开始；升级附加赛、升降级、年龄与合同已结算。` : result.error ?? '无法开始下一赛季'
        if (result.ok) {
          persist()
          maybeOpenSeasonIntro()
          maybeOpenChangelog()
          maybeNotifySeasonRetirements(true)
        }
      }
      render()
      break
    }
    case 'sim-round': {
      const result = simulateSeasonRound(game)
      ui.notice = result.ok ? '本轮 AI 比赛已模拟。' : result.error ?? '无法模拟'
      render()
      break
    }
    case 'season-round': {
      const delta = Number(actionEl.dataset.delta)
      ui.seasonRound = delta === 0 ? null : (ui.seasonRound ?? game.season.round) + delta
      render()
      break
    }
    case 'world-round': {
      const delta = Number(actionEl.dataset.delta)
      if (delta === 0) {
        ui.worldRound = null
      } else {
        const divId = ui.worldDivision ?? game.world?.playerDivisionId ?? 'champions'
        const snapshot = onlineState.status === 'online' ? publicWorld : null
        const divFixtures = snapshot?.divisions.find((d) => d.id === divId)?.fixtures
          ?? game.world?.divisions.find((d) => d.divisionId === divId)?.fixtures
          ?? []
        const lastRound = divFixtures.reduce((m, item) => Math.max(m, item.round), 1)
        const base = ui.worldRound ?? latestPlayedRound(divFixtures, 1)
        ui.worldRound = Math.max(1, Math.min(lastRound, base + delta))
      }
      render()
      break
    }
    case 'world-filter-club': {
      ui.worldFixtureClubId = actionEl.dataset.club || 'ALL'
      render()
      break
    }
    case 'start-world-challenge': {
      const teamId = actionEl.dataset.team
      if (!teamId || ui.completing) break
      if (isOnlineMode()) {
        ui.completing = true
        render()
        try {
          const fetched = await fetchFriendlyTeam(teamId)
          if ('error' in fetched) { showNotice(fetched.error); break }
          openFriendly(startChallengeWithOpponent(game, fetched.team))
        } catch (error) {
          showNotice(error instanceof Error ? error.message : '无法开始约战')
        } finally {
          ui.completing = false
          render()
        }
      } else {
        openFriendly(startWorldChallenge(game, teamId))
      }
      break
    }
    case 'start-challenge': {
      const teamId = actionEl.dataset.team
      if (!teamId) break
      openFriendly(startSingleChallenge(game, teamId))
      break
    }
    case 'penalty-training': {
      if (!isSeasonEventsOpen(game)) { showNotice('点球活动与训练场将于第 3 赛季（S3）开放'); return }
      try {
        const { openPenaltyTraining } = await import('./penalty/training.ts')
        if (ui.screen === 'challenge' || ui.screen === 'events') await openPenaltyTraining(game.roster, clubLook(PLAYER_TEAM_ID))
      } catch {
        showNotice('3D 点球训练场加载失败，请稍后重试。')
      }
      return
    }
    case 'switch-event-mode': {
      const m = actionEl.dataset.eventMode as SeasonEventMode | undefined
      if (m && isSeasonEventModeEnabled(m, game.season.index)) {
        ui.seasonEventMode = m
        ui.draftSwapPlayerId = null
        render()
      }
      return
    }
    case 'event-start-stage': {
      const stage = Number(actionEl.dataset.stage)
      const mode = 'penalty'
      if (!Number.isInteger(stage) || actionEl.dataset.eventMode !== mode || penaltyStageOpening || document.querySelector('.penalty-lab')) break
      const now = () => isOnlineMode() ? serverNow() : Date.now()
      const outfield = game.roster.filter((p) => !p.positions.GK)
      const track = ensureSeasonEvents(game, now()).penalty
      const preferred = document.querySelector<HTMLSelectElement>('#event-striker-select')?.value
      const eligible = outfield.filter((p) => canPlayerJoinStage(track, p.id, stage))
      const firstPlayerId = (eligible.find((p) => p.id === preferred) ?? eligible[0])?.id ?? ''
      const issue = eventStageStartIssue(game, mode, stage, firstPlayerId, now())
      if (issue) { showNotice(issue); return }

      async function playStage(action: 'start_stage' | 'clear_stage', targetStage: number, playerId: string) {
        const body: SeasonEventActionBody = { action, mode, stage: targetStage, playerId }
        if (isOnlineMode()) {
          await seasonEventActionOnline(body)
        } else {
          let coins = 0
          const result = commitOfflineTransaction(() => {
            const outcome = applySeasonEventAction(game, body, now())
            coins = outcome.autoCoins ?? 0
            return outcome
          })
          if (!result.ok) throw new Error(result.error)
          if (coins > 0) ui.notice = `通关第 ${targetStage} 关！+${coins.toLocaleString()} 金币`
        }
        render()
      }

      penaltyStageOpening = true
      try {
        const { openPenaltyTraining } = await import('./penalty/training.ts')
        const env = currentSeasonEnvironment(game)

        const makeStage = (targetStage: number, playerId: string): import('./penalty/training.ts').PenaltyStageContext => ({
          ...buildPenaltyStageController(targetStage, env),
          stage: targetStage,
          totalStages: EVENT_STAGE_COUNT,
          initialPlayerId: playerId,
          maxStagesPerPlayer: MAX_STAGES_PER_PLAYER,
          get playerStages() {
            return ensureSeasonEvents(game, now()).penalty.playerStages ?? {}
          },
          async onClear() {
            try {
              await playStage('clear_stage', targetStage, playerId)
            } catch (err) {
              // 联机请求可能已落盘但响应丢失；以重新同步到的关卡进度为准。
              if (!isOnlineMode() || (game.seasonEvents?.penalty.cleared ?? 0) < targetStage) throw err
            }
          },
          nextStageIssue(nextPlayerId: string) {
            return eventStageStartIssue(game, mode, targetStage + 1, nextPlayerId, now())
          },
          async onNextStage(nextPlayerId: string) {
            const next = targetStage + 1
            const error = eventStageStartIssue(game, mode, next, nextPlayerId, now())
            if (error) throw new Error(error)
            await playStage('start_stage', next, nextPlayerId)
            ui.eventStrikerId = nextPlayerId
            return makeStage(next, nextPlayerId)
          },
        })
        await openPenaltyTraining(game.roster, clubLook(PLAYER_TEAM_ID), makeStage(stage, firstPlayerId), async () => {
          await playStage('start_stage', stage, firstPlayerId)
          ui.eventStrikerId = firstPlayerId
        })
      } catch (err) {
        showNotice(err instanceof Error ? err.message : '无法开启关卡')
      } finally {
        penaltyStageOpening = false
        render()
      }
      return
    }
    case 'event-claim-book': {
      const mode = actionEl.dataset.eventMode
      const bookId = (actionEl.dataset.book || PENALTY_REWARD_BOOKS[0]) as import('../game/types.ts').SkillBookId
      if (mode !== 'penalty') break
      const body: SeasonEventActionBody = { action: 'claim_book', mode, bookId }
      try {
        if (isOnlineMode()) await seasonEventActionOnline(body)
        else {
          const r = commitOfflineTransaction(() => applySeasonEventAction(game, body, Date.now()))
          if (!r.ok) throw new Error(r.error)
        }
        ui.notice = '主题彩色技能书奖励已成功入库！'
      } catch (err) {
        ui.notice = err instanceof Error ? err.message : '领取失败'
      }
      render()
      return
    }
    case 'draft-start-new': {
      const selectEl = document.querySelector<HTMLSelectElement>('#draft-theme-select')
      const themeId = (selectEl?.value ?? ui.draftThemePreview ?? undefined) as import('../game/events/draft-cup.ts').DraftPoolThemeId | undefined
      const body: SeasonEventActionBody = { action: 'draft_start', themeId }
      try {
        if (isOnlineMode()) await seasonEventActionOnline(body)
        else {
          const r = commitOfflineTransaction(() => applySeasonEventAction(game, body, Date.now()))
          if (!r.ok) throw new Error(r.error)
        }
        ui.draftSwapPlayerId = null
        ui.notice = '八人同桌轮抽已开启！请从首包 12 名成品卡中挑走第 1 人。'
      } catch (err) {
        ui.notice = err instanceof Error ? err.message : '开启轮抽失败'
      }
      render()
      return
    }
    case 'draft-pick-card': {
      const cardId = actionEl.dataset.card ?? ''
      if (!cardId) break
      const body: SeasonEventActionBody = { action: 'draft_pick', cardId }
      try {
        if (isOnlineMode()) await seasonEventActionOnline(body)
        else {
          const r = commitOfflineTransaction(() => applySeasonEventAction(game, body, Date.now()))
          if (!r.ok) throw new Error(r.error)
        }
        if (game.seasonEvents?.draft?.phase === 'swiss') {
          ui.notice = '20 人轮抽组建完毕！已自动排出最强首发并生成瑞士轮第 1 轮对阵。'
        }
      } catch (err) {
        ui.notice = err instanceof Error ? err.message : '选牌失败'
      }
      render()
      return
    }
    case 'classic-instruction':
    case 'classic-formation': {
      const value = action === 'classic-formation' ? actionEl.dataset.formation : actionEl.dataset.value
      const field = action === 'classic-formation' ? 'formation' : `instruction:${actionEl.dataset.field}`
      if (value !== undefined) changeClassicCupDraft({ dataset: { classicField: field }, value })
      render()
      return
    }
    case 'classic-slot':
      rememberClassicEditorSections()
      selectClassicSlot(actionEl.dataset.slot)
      render()
      return
    case 'classic-preview': {
      const template = actionEl.dataset.template
      if (isNationalTemplateId(template)) {
        setClassicPreview(template)
        render()
      }
      return
    }
    case 'classic-cup-claim': {
      if (ui.completing) return
      if (sharedActionUnavailable()) { showNotice('联机连接已断开，请重新连接服务器。'); return }
      const seasonIndex = Number(actionEl.dataset.season)
      const record = game.classicCupFinishes?.[seasonIndex]
      if (!record) { showNotice('没有找到该赛季的经典国家队杯战绩，请刷新后重试。'); return }
      if (record.rewardClaimedAt !== undefined) { showNotice('该赛季奖励已经领取。'); return }
      const reward = CLASSIC_FINISH_REWARDS[record.finish]
      const hadBook = reward.book ? hasLegendBook(game, reward.book.id, reward.book.tier) : false
      ui.completing = true
      render()
      try {
        if (isOnlineMode()) await seasonEventActionOnline({ action: 'classic_claim_reward', seasonIndex })
        else {
          const result = commitOfflineTransaction(() => applySeasonEventAction(game, { action: 'classic_claim_reward', seasonIndex }, Date.now()))
          if (!result.ok) throw new Error(result.error)
        }
        const extra = reward.book
          ? (hadBook
              ? `商店积分 ${DUPLICATE_ALL_BOOKS_SHOP_POINTS}（已拥有《${legendBookLabel(reward.book)}》彩书，自动折算积分）`
              : `唯一彩色技能书《${legendBookLabel(reward.book)}》`)
          : `商店积分 ${reward.shopPoints}`
        ui.notice = `已领取第 ${seasonIndex} 赛季经典国家队杯「${CLASSIC_FINISH[record.finish]}」奖励：金币 ${reward.money.toLocaleString()} + ${extra}。`
      } catch (err) {
        ui.notice = err instanceof Error ? err.message : '奖励领取失败'
      } finally {
        ui.completing = false
        render()
      }
      return
    }
    case 'classic-cup-refresh':
    case 'classic-cup-live':
    case 'classic-cup-enroll':
    case 'classic-cup-save':
    case 'classic-cup-settle': {
      if (ui.completing) return
      if (sharedActionUnavailable()) { showNotice('联机连接已断开，请重新连接服务器。'); return }
      const action = actionEl.dataset.action
      const template = actionEl.dataset.template
      rememberClassicEditorSections()
      const body = action === 'classic-cup-enroll' && isNationalTemplateId(template) ? classicEnrollAction(template) : action === 'classic-cup-save' ? classicSaveAction() : undefined
      if (action === 'classic-cup-enroll' && isNationalTemplateId(template)) setClassicPreview(template)
      ui.completing = true
      render()
      try {
        if (action === 'classic-cup-settle' && !isOnlineMode()) {
          const source = game, season = game.season.index, startedAt = game.season.startedAt, cup = game.classicCup
          const request: ClassicRoundRequest = { now: Date.now(), state: {
            seed: game.seed, season: game.season, classicCup: cup, challengeHistory: [], classicCupReplays: game.classicCupReplays, classicCupFinishes: game.classicCupFinishes,
          } }
          const worker = new Worker(new URL('../game/events/classic-cup.worker.ts', import.meta.url), { type: 'module' })
          let reply: ClassicRoundReply
          try {
            reply = await new Promise<ClassicRoundReply>((resolve, reject) => {
              worker.onmessage = (event: MessageEvent<ClassicRoundReply>) => resolve(event.data)
              worker.onerror = () => reject(new Error('活动模拟线程加载失败，请重试'))
              worker.postMessage(request)
            })
          } finally { worker.terminate() }
          if (!reply.ok) throw new Error(reply.error)
          if (source !== game || game.shared || game.season.index !== season || game.season.startedAt !== startedAt || cup !== game.classicCup) throw new Error('活动赛季已变更，本次模拟未保存')
          const result = commitOfflineTransaction(() => {
            game.classicCup = reply.state.classicCup
            game.classicCupReplays = reply.state.classicCupReplays
            game.classicCupFinishes = reply.state.classicCupFinishes
            game.challengeHistory = [...reply.state.challengeHistory, ...game.challengeHistory]
            return { ok: true }
          })
          if (!result.ok) throw new Error(result.error)
          ui.notice = '活动本轮已结算。'
        } else if (isOnlineMode()) {
          await fetchClassicView(body)
          if (!body) await refreshMatchSnapshotOnline()
          if (action === 'classic-cup-live') {
            if (game.activeMatch?.context.cupId !== CLASSIC_CUP_ID) throw new Error('该场直播尚未就绪或已经结束，请查看赛程。')
            go('match')
          }
        } else if (body) {
          const result = commitOfflineTransaction(() => applyOfflineClassicAction(body))
          if (!result.ok) throw new Error(result.error)
        }
      } catch (err) {
        ui.notice = err instanceof Error ? err.message : '活动操作失败'
      } finally {
        ui.completing = false
        render()
      }
      return
    }
    case 'draft-set-formation': {
      const formationId = actionEl.dataset.formation as import('../game/types.ts').ElevenFormationId | undefined
      if (!formationId) break
      const body: SeasonEventActionBody = { action: 'draft_lineup', formationId }
      try {
        if (isOnlineMode()) await seasonEventActionOnline(body)
        else {
          const r = commitOfflineTransaction(() => applySeasonEventAction(game, body, Date.now()))
          if (!r.ok) throw new Error(r.error)
        }
        ui.draftSwapPlayerId = null
      } catch (err) {
        ui.notice = err instanceof Error ? err.message : '切换阵型失败'
      }
      render()
      return
    }
    case 'draft-auto-best': {
      const body: SeasonEventActionBody = { action: 'draft_lineup', autoBest: true }
      try {
        if (isOnlineMode()) await seasonEventActionOnline(body)
        else {
          const r = commitOfflineTransaction(() => applySeasonEventAction(game, body, Date.now()))
          if (!r.ok) throw new Error(r.error)
        }
        ui.draftSwapPlayerId = null
        ui.notice = '已按位置匹配度与成品 CA 重排最强 11 人首发。'
      } catch (err) {
        ui.notice = err instanceof Error ? err.message : '重排失败'
      }
      render()
      return
    }
    case 'draft-swap-pick': {
      const pid = actionEl.dataset.player ?? ''
      if (!pid) break
      if (!ui.draftSwapPlayerId) {
        ui.draftSwapPlayerId = pid
        render()
        return
      }
      if (ui.draftSwapPlayerId === pid) {
        ui.draftSwapPlayerId = null
        render()
        return
      }
      const pair: [string, string] = [ui.draftSwapPlayerId, pid]
      ui.draftSwapPlayerId = null
      const body: SeasonEventActionBody = { action: 'draft_lineup', swapPlayerIds: pair }
      try {
        if (isOnlineMode()) await seasonEventActionOnline(body)
        else {
          const r = commitOfflineTransaction(() => applySeasonEventAction(game, body, Date.now()))
          if (!r.ok) throw new Error(r.error)
        }
      } catch (err) {
        ui.notice = err instanceof Error ? err.message : '无法互换这两名球员的位置'
      }
      render()
      return
    }
    case 'draft-sim-round': {
      const body: SeasonEventActionBody = { action: 'draft_sim_round' }
      try {
        if (isOnlineMode()) await seasonEventActionOnline(body)
        else {
          const r = commitOfflineTransaction(() => applySeasonEventAction(game, body, Date.now()))
          if (!r.ok) throw new Error(r.error)
        }
        ui.notice =
          game.seasonEvents?.draft?.phase === 'finished'
            ? '4 轮瑞士轮全部完赛！请查看最终排名并领取奖励。'
            : '本轮瑞士轮比赛已结算，可点开战报观看完整 2D 录像回放！'
      } catch (err) {
        ui.notice = err instanceof Error ? err.message : '模拟失败'
      }
      render()
      return
    }
    case 'draft-play-live': {
      const body: SeasonEventActionBody = { action: 'draft_live_start' }
      try {
        if (isOnlineMode()) await seasonEventActionOnline(body)
        else {
          const r = commitOfflineTransaction(() => applySeasonEventAction(game, body, Date.now()))
          if (!r.ok) throw new Error(r.error)
        }
        openFriendly({ ok: true }, { remoteSave: !isOnlineMode() })
      } catch (err) {
        ui.notice = err instanceof Error ? err.message : '无法进入 2D 直播球场'
        render()
      }
      return
    }
    case 'draft-claim-reward': {
      const bookSel = document.querySelector<HTMLSelectElement>('#draft-reward-book')
      const bookId = (bookSel?.value || ui.draftChosenBookId || undefined) as import('../game/types.ts').SkillBookId | undefined
      const body: SeasonEventActionBody = { action: 'draft_claim_reward', bookId }
      try {
        let outcome: SeasonEventActionResult | undefined
        if (isOnlineMode()) {
          await seasonEventActionOnline(body, (res) => { outcome = res })
        } else {
          const r = commitOfflineTransaction(() => applySeasonEventAction(game, body, Date.now()))
          if (!r.ok) throw new Error(r.error)
          outcome = r
        }
        ui.draftChosenBookId = null
        const parts: string[] = []
        if ((outcome?.moneyDelta ?? 0) > 0) parts.push(`金币 +${outcome!.moneyDelta!.toLocaleString()}（俱乐部自有余额）`)
        if ((outcome?.pointsDelta ?? 0) > 0) {
          const fallbackNote = (outcome?.bookFallbackPoints ?? 0) > 0 ? `，含全拥有彩书折算 +${outcome!.bookFallbackPoints}` : ''
          parts.push(`商店点券 +${outcome!.pointsDelta}${fallbackNote}（商店页查看）`)
        }
        if (outcome?.bookId) parts.push(`彩虹技能书《${legendBookLabel({ id: outcome.bookId, tier: 'rainbow' })}》（库存→技能书查看）`)
        ui.notice = parts.length
          ? `星秀轮抽杯奖励已发放：${parts.join('；')}。`
          : '星秀轮抽杯瑞士轮排名奖励已结算。'
      } catch (err) {
        ui.notice = err instanceof Error ? err.message : '领奖失败'
      }
      render()
      return
    }
    case 'brawl-start-period':
    case 'brawl-choose-archetype':
    case 'brawl-pick-ringer':
    case 'brawl-auto-recommend':
    case 'brawl-sim-round':
    case 'brawl-abandon-period':
    case 'brawl-claim-book': {
      let body: SeasonEventActionBody
      let okMsg = '操作已完成。'
      if (action === 'brawl-start-period') {
        body = { action: 'brawl_start_period' }
        okMsg = '新一期绿茵变异大乱斗已开启！先看首轮词条，再从 3 支荒诞流派队中选 1 支。'
      } else if (action === 'brawl-choose-archetype') {
        const archetypeId = actionEl.dataset.archetype as import('../game/events/mutation-brawl.ts').BrawlArchetypeId
        body = { action: 'brawl_choose_archetype', archetypeId }
        okMsg = '流派队已锁定！可以微调阵容或直接开战。'
      } else if (action === 'brawl-pick-ringer') {
        const templateId = actionEl.dataset.template ?? ''
        body = { action: 'brawl_pick_ringer', templateId }
        okMsg = '变异奇兵已入队！别忘了把它换上首发。'
      } else if (action === 'brawl-auto-recommend') {
        body = { action: 'brawl_set_lineup', autoRecommend: true }
        okMsg = '已按本轮变异词条自动适配推荐阵型与战术风格。'
      } else if (action === 'brawl-sim-round') {
        body = { action: 'brawl_sim_round' }
        okMsg = '本轮绿茵变异大乱斗已结算！'
      } else if (action === 'brawl-abandon-period') {
        if (!confirm('确认放弃当前未完赛的乱斗期次吗？（将消耗本期资格）')) return
        body = { action: 'brawl_abandon_period' }
        okMsg = '已放弃当前乱斗期次。'
      } else {
        const bookId = actionEl.dataset.bookId as import('../game/types.ts').SkillBookId | undefined
        body = { action: 'brawl_claim_book', bookId }
        okMsg = '绿茵变异大乱斗彩书奖励已发放到账！'
      }
      try {
        if (isOnlineMode()) await seasonEventActionOnline(body)
        else {
          const r = commitOfflineTransaction(() => applySeasonEventAction(game, body, Date.now()))
          if (!r.ok) throw new Error(r.error)
        }
        ui.draftSwapPlayerId = null
        ui.notice = okMsg
      } catch (err) {
        ui.notice = err instanceof Error ? err.message : '乱斗操作失败'
      }
      render()
      return
    }
    case 'brawl-swap-player': {
      const pid = actionEl.dataset.player
      if (!pid) return
      if (!ui.draftSwapPlayerId) {
        ui.draftSwapPlayerId = pid
        render()
        return
      }
      if (ui.draftSwapPlayerId === pid) {
        ui.draftSwapPlayerId = null
        render()
        return
      }
      const pair: [string, string] = [ui.draftSwapPlayerId, pid]
      ui.draftSwapPlayerId = null
      const body: SeasonEventActionBody = { action: 'brawl_set_lineup', swapPlayerIds: pair }
      try {
        if (isOnlineMode()) await seasonEventActionOnline(body)
        else {
          const r = commitOfflineTransaction(() => applySeasonEventAction(game, body, Date.now()))
          if (!r.ok) throw new Error(r.error)
        }
      } catch (err) {
        ui.notice = err instanceof Error ? err.message : '换人失败'
      }
      render()
      return
    }
    case 'brawl-live-start': {
      const body: SeasonEventActionBody = { action: 'brawl_live_start' }
      try {
        if (isOnlineMode()) await seasonEventActionOnline(body)
        else {
          const r = commitOfflineTransaction(() => applySeasonEventAction(game, body, Date.now()))
          if (!r.ok) throw new Error(r.error)
        }
        openFriendly({ ok: true }, { remoteSave: !isOnlineMode() })
      } catch (err) {
        ui.notice = err instanceof Error ? err.message : '无法开启 2D 实时乱斗'
        render()
      }
      return
    }
    case 'brawl-pixel-replay': {
      const id = actionEl.dataset.record
      if (!id) return
      const period = game.seasonEvents?.mutationBrawl?.activePeriod
      const record = period?.roundHistory.find((r) => r.record?.id === id)?.record
      if (!record) return
      const seq = ++pixelRequest
      try {
        const { openPixel } = await import('./pixel/player.ts')
        if (seq !== pixelRequest) return
        pixelSession?.close()
        const close = openPixel(record, undefined, () => { pixelSession = undefined })
        pixelSession = { id, close }
      } catch {
        ui.notice = '无法打开像素高光播放器。'
      }
      return
    }
    case 'start-legend-challenge': {
      const teamId = actionEl.dataset.team
      if (!teamId || ui.completing) break
      if (!isOnlineMode()) {
        openFriendly(startLegendChallenge(game, teamId))
        break
      }
      ui.completing = true
      render()
      try {
        await startLegendOnline(teamId)
        openFriendly({ ok: true }, { remoteSave: false })
      } catch (error) {
        showNotice(error instanceof Error ? error.message : '无法开始传奇挑战')
      } finally {
        ui.completing = false
        render()
      }
      break
    }
    case 'start-peak-stage': {
      const stage = Number(actionEl.dataset.stage)
      if (!Number.isFinite(stage) || ui.completing) break
      if (!isOnlineMode()) {
        openFriendly(startPeakChallenge(game, stage))
        break
      }
      ui.completing = true
      render()
      try {
        await startPeakOnline(stage)
        openFriendly({ ok: true }, { remoteSave: false })
      } catch (error) {
        showNotice(error instanceof Error ? error.message : '无法开始巅峰挑战')
      } finally {
        ui.completing = false
        render()
      }
      break
    }
    case 'use-peak-card': {
      if (!ui.peakCardPlayerId || !ui.peakCardAttr) break
      const result = applyPeakBreakthrough(game, ui.peakCardPlayerId, ui.peakCardAttr)
      if (!result.ok) { showNotice(result.error); break }
      persist()
      const capNote = result.effectiveAmount < result.amount ? '，受 +500 总上限奖励封顶' : ''
      showNotice(`${result.playerName} 的${attrLabel(result.attr)}上限 +${result.effectiveAmount}（已突破 ${result.usedCount}/${result.limit} 次${capNote}）。`)
      render()
      break
    }
    case 'claim-peak-reward': {
      const templateId = actionEl.dataset.player
      if (!templateId) break
      if (!isOnlineMode()) {
        const result = claimPeakReward(game, templateId)
        if (!result.ok) { showNotice(result.error); break }
        persist()
        showNotice(`${result.player.name} 已加入阵容。`)
        ui.peakPreviewStage = 50
        render()
        break
      }
      if (ui.completing) break
      ui.completing = true
      render()
      try {
        const updated = await claimPeakRewardOnline(templateId)
        const claimedName = updated.pve?.peak.reward50?.name
        showNotice(`${claimedName ? `${claimedName} ` : ''}已加入阵容。`)
        ui.peakPreviewStage = 50
      } catch (error) {
        showNotice(error instanceof Error ? error.message : '领取奖励失败')
      } finally {
        ui.completing = false
        render()
      }
      break
    }
    case 'cup-preview': {
      const cupId = actionEl.dataset.cup
      if (!cupId) break
      ui.cupPreviewId = ui.cupPreviewId === cupId && ui.cupHistorySeason === null ? null : cupId
      ui.cupHistorySeason = null
      render()
      break
    }
    case 'enter-cup': {
      const cupId = actionEl.dataset.cup as CupId | undefined
      if (!cupId) break
      const result = enterCupAction(game, cupId)
      if (!result.ok) { showNotice(result.error ?? '无法报名杯赛'); break }
      ui.cupPreviewId = cupId
      ui.cupHistorySeason = null
      render()
      break
    }
    case 'start-cup-match': {
      const cupId = actionEl.dataset.cup as CupId | undefined
      if (!cupId) break
      openFriendly(startCupMatch(game, cupId))
      break
    }
    case 'match-toggle':
      if (!ui.matchEngine || game.activeMatch?.context.isLeague || game.activeMatch?.preplayed) break
      if (ui.matchEngine.state.finished) completeMatch()
      else {
        ui.matchPlaying = !ui.matchPlaying
        if (!ui.matchPlaying) {
          stopTimer()
          syncActiveEngine(game, ui.matchEngine)
        }
        render()
      }
      break
    case 'match-skip':
      if (!ui.matchEngine || game.activeMatch?.context.isLeague || game.activeMatch?.preplayed) break
      ui.matchEngine.simulate()
      completeMatch()
      break
    case 'reload-page':
      window.location.reload()
      break
    case 'boot-online':
      onlineSessionRequested = true
      if (hasOnlineSession()) void joinOnline()
      else {
        ui.accountOpen = true
        render()
      }
      break
    case 'boot-offline':
      // 保留令牌，但这次不连服务器：不会建立 remote saver，存档只留在本机。
      onlineSessionRequested = false
      startOfflineGame()
      ui.bootGate = false
      ui.notice = '离线模式：本次不会连接服务器。'
      // 本地存档是系统自动建的、还没自己选过球队：先让玩家挑一支。
      if (teamPickPending()) openNewGamePicker(true)
      else {
        autoAdvanceSeason()
        if (ensureYouth(game) || repairLegacyYouthAttributes(game)) persist()
        maybeOpenSeasonIntro()
        maybeOpenChangelog()
        maybeNotifySeasonRetirements()
      }
      render()
      break
    case 'match-coach':
      if (game.activeMatch?.preplayed) break
      if (game.activeMatch?.context.isLeague) {
        ui.coachPanel = !ui.coachPanel
        ui.matchAutoSubsDraft = ui.coachPanel && ui.matchEngine
          ? structuredClone(ui.matchEngine.getTeam(game.activeMatch.context.homeAway).autoSubs ?? emptyAutoSubs())
          : null
        render()
        break
      }
      // 打开/收起面板都不消耗暂停次数，只有真正做出调整才扣（见 match-tactics-apply / match-sub / match-autosubs-apply）。
      if (ui.coachPanel) {
        ui.coachPanel = false
        ui.coachPauseUsed = false
        ui.matchAutoSubsDraft = null
        if (ui.matchEngine && !ui.matchEngine.state.finished) ui.matchPlaying = true
        render()
        break
      }
      if ((game.activeMatch?.coachPausesLeft ?? 0) <= 0) {
        showNotice('教练暂停已用完。')
        break
      }
      ui.matchPlaying = false
      stopTimer()
      ui.coachPanel = true
      ui.coachPauseUsed = false
      ui.matchAutoSubsDraft = ui.matchEngine && game.activeMatch
        ? structuredClone(ui.matchEngine.getTeam(game.activeMatch.context.homeAway).autoSubs ?? emptyAutoSubs())
        : null
      render()
      break
    case 'match-shout': {
      const kind = actionEl.dataset.shout
      if (!isShoutKind(kind) || !game.activeMatch || ui.matchShoutPending) break
      if (!game.activeMatch.preplayed && game.activeMatch.context.isLeague && !isOnlineMode()) tickRealtimeLeague()
      if (!ui.matchEngine || !game.activeMatch) break
      const active = game.activeMatch
      const engine = active.preplayed ? pesViewEngine(ui.matchEngine) : ui.matchEngine
      const targetPlayerId = resolveShoutTarget(engine.getTeam(active.context.homeAway), ui.matchShoutTarget)?.sourceId
      ui.matchShoutTarget = targetPlayerId ?? ''
      if (game.activeMatch.preplayed || (game.activeMatch.context.isLeague && isOnlineMode())) {
        if (sharedActionUnavailable()) { showNotice('联机连接已断开，请先重新连接服务器'); break }
        ui.matchShoutPending = true
        render()
        try {
          await leagueActionOnline({
            action: 'match_shout',
            kind,
            ...(active.preplayed ? { clientRequestId: crypto.randomUUID?.() ?? crypto.getRandomValues(new Uint32Array(4)).join('-') } : {}),
            ...(targetPlayerId ? { targetPlayerId } : {}),
          })
          ui.notice = `已发出场边喊话「${SHOUT_META[kind].label}」，直播时间线已同步并重算后半场。`
        } catch (error) {
          ui.notice = error instanceof Error ? error.message : '场边喊话失败'
        } finally {
          ui.matchShoutPending = false
          render()
        }
        break
      }
      const result = issueMatchShout(game, engine, kind, targetPlayerId)
      ui.notice = result.ok ? result.record.dugoutFeedback : result.error
      render()
      break
    }
    case 'match-tactics-apply':
      if (game.activeMatch?.preplayed) break
      if (ui.matchEngine) {
        const mentality = (document.getElementById('match-mentality') as HTMLSelectElement | null)?.value as MatchMentality
        if (game.activeMatch?.context.isLeague && isOnlineMode()) {
          try {
            await leagueActionOnline({ action: 'set_match_tactics', mentality })
            ui.notice = '战术已更新。'
          } catch (error) { ui.notice = error instanceof Error ? error.message : '更新失败' }
        } else {
          if (game.activeMatch?.context.isLeague) tickRealtimeLeague()
          if (!ui.matchEngine || !game.activeMatch) break
          // 友谊赛：同一次暂停里的第一次调整扣 1 次，之后不再重复扣。
          if (!game.activeMatch.context.isLeague) {
            const pause = reserveCoachPause(game, ui.coachPauseUsed)
            if (!pause.ok) { ui.notice = pause.error ?? '无法暂停'; render(); break }
            ui.coachPauseUsed = pause.used
          }
          const result = changeMatchTactics(game, ui.matchEngine, mentality)
          ui.notice = result.ok ? '战术已更新。' : result.error ?? '更新失败'
        }
        render()
      }
      break
    case 'match-sub': {
      if (game.activeMatch?.preplayed) break
      if (!ui.matchEngine) break
      const out = (document.getElementById('match-out') as HTMLSelectElement | null)?.value
      const input = (document.getElementById('match-in') as HTMLSelectElement | null)?.value
      if (!out || !input) break
      if (game.activeMatch?.context.isLeague && isOnlineMode()) {
        try {
          await leagueActionOnline({ action: 'substitute', outId: out, inId: input })
          pruneLiveAutoSubDraft()
          ui.notice = '换人完成。'
        } catch (error) { ui.notice = error instanceof Error ? error.message : '换人失败' }
      } else {
        if (game.activeMatch?.context.isLeague) tickRealtimeLeague()
        if (!ui.matchEngine || !game.activeMatch) break
        if (!game.activeMatch.context.isLeague) {
          const pause = reserveCoachPause(game, ui.coachPauseUsed)
          if (!pause.ok) { ui.notice = pause.error ?? '无法暂停'; render(); break }
          ui.coachPauseUsed = pause.used
        }
        const result = makeSubstitution(game, ui.matchEngine, out, input)
        if (result.ok) pruneLiveAutoSubDraft()
        ui.notice = result.ok ? '换人完成。' : result.error ?? '换人失败'
      }
      render()
      break
    }
    case 'match-autosubs-apply': {
      if (game.activeMatch?.preplayed) break
      if (!ui.matchEngine || !game.activeMatch) break
      const draft = getAutoSubDraft('match')
      if (!draft) break
      const syncDefault = ui.matchAutoSubsSyncDefault && (!isOnlineMode() || !lineupLockState(game).locked)
      if (game.activeMatch.context.isLeague && isOnlineMode()) {
        try {
          await leagueActionOnline({ action: 'set_match_auto_subs', plan: draft, syncDefault })
          ui.matchAutoSubsDraft = structuredClone(draft)
          ui.notice = syncDefault ? '本场自动换人已更新，并同步保存为默认设置。' : '本场自动换人设置已生效。'
        } catch (error) {
          ui.notice = error instanceof Error ? error.message : '自动换人更新失败'
        }
      } else {
        if (game.activeMatch.context.isLeague) tickRealtimeLeague()
        if (!ui.matchEngine || !game.activeMatch) break
        if (!game.activeMatch.context.isLeague) {
          const pause = reserveCoachPause(game, ui.coachPauseUsed)
          if (!pause.ok) { ui.notice = pause.error ?? '无法暂停'; render(); break }
          ui.coachPauseUsed = pause.used
        }
        const result = changeMatchAutoSubs(game, ui.matchEngine, draft, syncDefault)
        if (result.ok) {
          if (syncDefault) ui.autoSubsDraft = structuredClone(game.autoSubs ?? emptyAutoSubs())
          ui.notice = syncDefault ? '本场自动换人已更新，并同步保存为默认设置。' : '本场自动换人设置已生效。'
        } else {
          ui.notice = result.error ?? '自动换人设置无效'
        }
      }
      render()
      break
    }
    case 'review-filter': {
      const filter = actionEl.dataset.filter
      if (filter === 'all' || filter === 'league' || filter === 'cup') {
        ui.reviewFilter = filter
        render()
      }
      break
    }
    case 'watch-live': {
      const matchId = actionEl.dataset.match
      if (!matchId) break
      openSpectate(matchId)
      break
    }
    case 'poll-select': {
      const poll = onlineState.poll
      const optionId = actionEl.dataset.pollOption
      if (!poll || !isSchedulePollOptionId(optionId)) break
      syncPollDraftState(poll)
      if (!poll.isOpen || serverNow() >= poll.closesAt) break
      ui.pollSelectedOption = optionId
      ui.pollError = ''
      render()
      if (optionId === 'other') {
        document.getElementById('poll-comment-input')?.focus()
      }
      break
    }
    case 'poll-toggle-collapse': {
      const poll = onlineState.poll
      if (!poll) break
      const state = syncPollDraftState(poll)
      const next = !state.collapsed
      ui.pollCollapsed = next
      writePollCollapsedPreference(poll.pollId, next)
      render()
      break
    }
    case 'poll-submit': {
      const poll = onlineState.poll
      if (!poll || ui.pollSubmitting) break
      const state = syncPollDraftState(poll)
      const checked = validatePollVoteInput(state.selected, state.comment)
      if (!checked.ok) {
        ui.pollError = checked.error
        render()
        break
      }
      ui.pollSubmitting = true
      ui.pollError = ''
      render()
      try {
        const res = await submitPollVoteOnline(poll.pollId, checked.optionId, checked.comment)
        if (res.poll?.myVote) {
          ui.pollSelectedOption = res.poll.myVote.optionId
          ui.pollCommentDraft = res.poll.myVote.comment ?? ''
        }
        showNotice(res.updated ? '已更新你的赛程投票意向，感谢反馈！' : '投票已记录，48 小时截止前可随时修改。')
      } catch (error) {
        ui.pollError = error instanceof Error ? error.message : '提交投票失败，请稍后重试'
      } finally {
        ui.pollSubmitting = false
        render()
      }
      break
    }
    case 'spectate-exit':
      spectateBackToCups()
      break
    case 'spectate-danmaku-toggle':
      toggleSpectateDanmaku()
      break
    case 'open-review':
      if (recordId) {
        if (game.tours?.replay?.id === recordId) cacheLocalReplay2D(recordId, game.tours.replay.state)
        failedMatchRecords.delete(recordId)
        resetReplay(recordId)
        ui.reviewId = recordId
        ui.reviewAutoOpen = false
        ui.screen = 'review'
        persist()
        render()
      }
      break
    case 'replay2d-toggle':
      toggleReplay2D()
      break
    case 'replay2d-highlights':
      toggleReplay2DHighlights()
      break
    case 'replay2d-next-highlight':
      nextReplay2DHighlight()
      break
    case 'replay2d-jump':
      jumpReplay2DToClock(Number(actionEl.dataset.clock))
      break
    case 'replay2d-drawer':
      toggleReplay2DDrawer()
      break
    case 'replay2d-restart':
      restartReplay2D()
      break
    case 'replay2d-speed':
      cycleReplay2DSpeed()
      break
    case 'replay-toggle':
      if (replay.playing) stopReplay()
      else {
        const record = reviewRecords().find((item) => item.id === ui.reviewId)
        if (record && replay.index < (record.commentary ?? record.keyEvents).length) replay.playing = true
      }
      render()
      break
    case 'replay-highlights':
      replay.highlightsOnly = !replay.highlightsOnly
      render()
      break
    case 'replay-drawer':
      replay.drawerOpen = !replay.drawerOpen
      render()
      break
    case 'replay-jump': {
      const targetClock = Number(actionEl.dataset.clock)
      const record = reviewRecords().find((item) => item.id === ui.reviewId)
      if (record && Number.isFinite(targetClock)) {
        stopReplay()
        const entries = record.commentary ?? record.keyEvents
        const idx = entries.findIndex((e) => e.clock >= targetClock - 0.05)
        replay.index = idx < 0 ? entries.length : Math.min(entries.length, idx + 2)
      }
      render()
      break
    }
    case 'replay-reset':
      resetReplay(ui.reviewId ?? '')
      render()
      break
    case 'replay-speed':
      replay.speed = replay.speed === 1 ? 2 : replay.speed === 2 ? 4 : 1
      if (replay.timer !== null) { window.clearTimeout(replay.timer); replay.timer = null }
      render()
      break
    case 'back-review':
      stopReplay()
      ui.reviewId = null
      ui.reviewAutoOpen = false
      render()
      break
    case 'mobile-nav-toggle':
      ui.mobileNavOpen = !ui.mobileNavOpen
      render()
      break
    case 'mobile-nav-close':
      ui.mobileNavOpen = false
      render()
      break
    case 'mobile-nav-go': {
      const targetScreen = actionEl.dataset.screen as Screen | undefined
      ui.mobileNavOpen = false
      if (targetScreen) go(targetScreen)
      else render()
      break
    }
    case 'chat-toggle':
      ui.chatOpen = !ui.chatOpen
      ui.chatError = ''
      ui.chatNotice = ''
      if (!ui.chatOpen) setChatMentionQuery(null)
      if (ui.chatOpen) {
        markChatSeen()
        if (isOnlineMode() && !chatState.messages.length) void refreshChatOnline()
      }
      render()
      if (ui.chatOpen) {
        scrollChatToBottom(true)
        if (!window.matchMedia?.('(pointer: coarse)').matches) {
          ;(document.getElementById('chat-input') as HTMLInputElement | null)?.focus()
        }
      }
      break
    case 'chat-close':
      ui.chatOpen = false
      ui.chatAssistantDetailMsgId = null
      ui.chatError = ''
      ui.chatNotice = ''
      setChatMentionQuery(null)
      render()
      break
    case 'chat-mention':
      insertChatMention(actionEl.dataset.mention)
      break
    case 'chat-send':
      void submitChat()
      break
    case 'chat-share-performance': {
      const player = game.roster.find(item => item.id === actionEl.dataset.player)
      const period = actionEl.dataset.period === 'career' ? 'career' : 'season'
      const competition = actionEl.dataset.competition === 'league' || actionEl.dataset.competition === 'cup' ? actionEl.dataset.competition : 'all'
      if (player) {
        const competitionLabel = competition === 'league' ? '联赛' : competition === 'cup' ? '赛季杯赛' : '全部正式赛'
        ui.detailPlayerId = null
        openChatWithShare({ kind: 'performance', playerId: player.id, period, competition, label: `${player.name} · ${period === 'career' ? '生涯' : '本赛季'} · ${competitionLabel}` })
      }
      break
    }
    case 'chat-share-card': {
      const targetCardId = actionEl.dataset.card ?? ''
      const card = cardsOf(game).find((item) => item.id === targetCardId)
      if (card) {
        openChatWithShare({
          kind: 'card',
          cardId: card.id,
          label: `${card.playerName} · ${cardDisplayName(card)}（CA ${Math.round(playerCA(card))}）`,
        })
      }
      break
    }
    case 'chat-share-match': {
      const targetRecordId = actionEl.dataset.record ?? ''
      const rec = reviewRecords().find((item) => item.id === targetRecordId)
      if (rec) {
        openChatWithShare({
          kind: 'match',
          recordId: rec.id,
          label: `${rec.homeName} ${rec.score.home}:${rec.score.away} ${rec.awayName}`,
        })
      }
      break
    }
    case 'chat-share-goal': {
      const targetRecordId = actionEl.dataset.record || ui.reviewId || ''
      let rec = reviewRecords().find((item) => item.id === targetRecordId)
      if (!rec) break
      const goalIdx = Number(actionEl.dataset.goalIndex)
      if (!Number.isInteger(goalIdx) || goalIdx < 0) break
      try {
        if (rec.detailDeferred && isOnlineMode()) {
          rec = await loadMatchRecordOnline(rec.id)
          applyLoadedMatchRecords(game)
          render()
        }
        shareGoalFromRecord(rec, goalIdx)
      } catch (err) {
        showNotice(`载入进球详情失败：${err instanceof Error ? err.message : String(err)}`)
      }
      break
    }
    case 'chat-pick-best-card': {
      const best = [...cardsOf(game)].sort((a, b) => playerCA(b) - playerCA(a))[0]
      if (best) {
        openChatWithShare({
          kind: 'card',
          cardId: best.id,
          label: `${best.playerName} · ${cardDisplayName(best)}（CA ${Math.round(playerCA(best))}）`,
        })
      }
      break
    }
    case 'chat-pick-last-match': {
      const latest = reviewRecords().sort((a, b) => b.createdAt - a.createdAt)[0]
      if (latest) {
        openChatWithShare({
          kind: 'match',
          recordId: latest.id,
          label: `${latest.homeName} ${latest.score.home}:${latest.score.away} ${latest.awayName}`,
        })
      }
      break
    }
    case 'toggle-facility-panel': {
      const section = actionEl.dataset.section
      if (section === 'basic' || section === 'complex') {
        ui.facilityCollapsed[section] = actionEl.getAttribute('aria-expanded') === 'true'
        render()
      }
      return
    }
    case 'chat-share-facilities': {
      const eco = economyOf(game)
      const ids = availableFacilityIds(game.season?.index ?? 1)
      const totalStages = ids.reduce((sum, id) => sum + Math.max(1, Math.min(MAX_FACILITY_STAGE, Math.round(eco[id] ?? 1))), 0)
      openChatWithShare({
        kind: 'facilities',
        label: `${game.clubName} 俱乐部设施（总阶段 ${totalStages}/${ids.length * MAX_FACILITY_STAGE}）`,
      })
      break
    }
    case 'chat-share-book': {
      const bookId = actionEl.dataset.bookId ?? ''
      const bookTier = actionEl.dataset.bookTier
      if (bookTier !== 'silver' && bookTier !== 'gold' && bookTier !== 'rainbow') break
      const book = (game.legendBooks ?? []).find((b) => b.id === bookId && b.tier === bookTier)
      if (!book) break
      const tierText = book.tier === 'rainbow' ? '彩虹' : book.tier === 'gold' ? '金色' : '银色'
      openChatWithShare({
        kind: 'book',
        bookId: book.id,
        tier: book.tier,
        label: `${legendBookLabel(book)}（${tierText}技能书）`,
      })
      break
    }
    case 'chat-share-books': {
      const books = game.legendBooks ?? []
      if (!books.length) break
      const r = books.filter((b) => b.tier === 'rainbow').length
      const g = books.filter((b) => b.tier === 'gold').length
      const s = books.filter((b) => b.tier === 'silver').length
      openChatWithShare({
        kind: 'books',
        label: `技能书库 · 共 ${books.length} 本（彩 ${r} · 金 ${g} · 银 ${s}）`,
      })
      break
    }
    case 'chat-share-tactics': {
      const presetId = actionEl.dataset.presetId?.trim() || undefined
      if (presetId) {
        const preset = findTacticPreset(game.lineup, presetId)
        if (!preset) {
          showNotice('请先保存这套战术预设后再分享到聊天。')
          break
        }
        openChatWithShare({
          kind: 'tactics',
          presetId: preset.id,
          label: `战术预设「${preset.name}」（${preset.lineup.formationId} · ${lineupStyleLabel(preset.lineup)}）`,
        })
      } else {
        openChatWithShare({
          kind: 'tactics',
          label: `${game.lineup.formationId} · ${lineupStyleLabel(game.lineup)}`,
        })
      }
      break
    }
    case 'chat-share-lineup': {
      if (!game.lineup.starters.length) break
      const rank = Math.round(lineupRating(game.roster, game.lineup, game.cards))
      openChatWithShare({
        kind: 'lineup',
        label: `${game.lineup.formationId} 首发十一人（RANK ${rank.toLocaleString()}）`,
      })
      break
    }
    case 'chat-share-peak': {
      const peak = game.pve?.peak
      if (!peak || (!peak.cleared && !peak.challenged)) {
        showNotice('先挑战一场巅峰之路再分享进度。')
        break
      }
      const cleared = peak.cleared ?? 0
      const challenged = Math.max(peak.challenged ?? 0, cleared)
      openChatWithShare({
        kind: 'peak',
        label: cleared > 100
          ? `巅峰之路 · 无尽之路最高通关 ${cleared} 关（最高挑战 ${challenged} 关）`
          : `巅峰之路 · 最高通关 ${cleared} 关（最高挑战 ${challenged} 关）`,
      })
      break
    }
    case 'chat-share-honors': {
      const trophyCount = game.pve?.trophies?.length ?? 0
      const peakCleared = game.pve?.peak?.cleared ?? 0
      openChatWithShare({
        kind: 'honors',
        label: `${game.clubName} 俱乐部荣誉（奖杯 ${trophyCount} · 巅峰 ${peakCleared}/${PEAK_STAGE_COUNT}）`,
      })
      break
    }
    case 'chat-share-achievement': {
      const shared = buildChatSharedAchievement(game, actionEl.dataset.achievement ?? '')
      if (shared) {
        openChatWithShare({
          kind: 'achievement',
          achievementId: shared.achievementId,
          label: `${shared.title} · ${formatAchievementValue(shared.best, shared.unit, shared.recordLowerBound)}`,
        })
      }
      break
    }
    case 'chat-share-youth': {
      const targetPlayerId = actionEl.dataset.player ?? ''
      const member = game.youth?.members?.find((m) => m.player.id === targetPlayerId)
      if (!member) break
      const player = youthPlayer(game, member)
      const potStars = youthStars(Math.max(youthCA(player), member.ceiling))
      openChatWithShare({
        kind: 'youth',
        playerId: player.id,
        label: `${player.name}（${player.age}岁 · ${DETAILED_POSITION_LABELS[member.plan.position]} · 潜力 ${potStars.toFixed(1)}★）`,
      })
      break
    }
    case 'chat-share-best-xi': {
      const rawTier = actionEl.dataset.tier
      const tier: TierId | null = (rawTier === 'champions' || rawTier === 'division1' || rawTier === 'division2')
        ? rawTier
        : defaultDailyBestXITier()
      const found = tier ? dailyBestXISourceByTier(tier) : null
      if (!tier || !found) {
        showNotice('每日 22:30 公布每日最佳阵容后即可分享。')
        break
      }
      ui.bestXiPoster = null
      openChatWithShare({
        kind: 'best-xi',
        tier,
        label: `${worldTierLabel(tier)} · ${found.best.dateLabel} 每日最佳阵容（均分 ${found.best.avgRating.toFixed(1)}）`,
      })
      break
    }
    case 'chat-pick-best-xi': {
      const tier = defaultDailyBestXITier()
      const found = tier ? dailyBestXISourceByTier(tier) : null
      if (!tier || !found) {
        showNotice('每日 22:30 公布每日最佳阵容后即可分享。')
        break
      }
      openChatWithShare({
        kind: 'best-xi',
        tier,
        label: `${worldTierLabel(tier)} · ${found.best.dateLabel} 每日最佳阵容（均分 ${found.best.avgRating.toFixed(1)}）`,
      })
      break
    }
    case 'best-xi-copy-text': {
      const resolved = dailyBestXISourceFromAction(actionEl)
      if (!resolved) {
        showNotice('暂未找到可复制的每日最佳阵容。')
        break
      }
      const text = buildDailyBestXIShareText(resolved.source, resolved.resolveClub)
      await copyTextWithFeedback(text, '已复制每日最佳阵容文字榜单，可直接粘贴转发。')
      break
    }
    case 'best-xi-poster': {
      const resolved = dailyBestXISourceFromAction(actionEl)
      if (!resolved) {
        showNotice('暂未找到可生成分享图的每日最佳阵容。')
        break
      }
      const dataUrl = renderDailyBestXIPosterDataUrl(resolved.source, resolved.resolveClub, resolved.sharerNote)
      if (!dataUrl) {
        showNotice('当前环境不支持生成分享图片，可使用「复制榜单」转发文字内容。')
        break
      }
      const tierName = resolved.source.tierLabel ?? worldTierLabel(resolved.source.tier)
      ui.bestXiPoster = {
        tier: resolved.source.tier,
        title: `${tierName} · ${resolved.source.dateLabel} 每日最佳阵容`,
        dateLabel: resolved.source.dateLabel,
        seasonIndex: resolved.source.seasonIndex,
        fileName: `fm-world-best-xi-${resolved.source.tier}-${resolved.source.dateLabel}.png`,
        dataUrl,
        copyText: buildDailyBestXIShareText(resolved.source, resolved.resolveClub),
      }
      render()
      break
    }
    case 'best-xi-poster-close':
      ui.bestXiPoster = null
      render()
      break
    case 'best-xi-poster-copy':
      if (ui.bestXiPoster) {
        await copyTextWithFeedback(ui.bestXiPoster.copyText, '已复制每日最佳阵容文字榜单，可直接粘贴转发。')
      }
      break
    case 'best-xi-poster-share': {
      const poster = ui.bestXiPoster
      if (!poster || typeof navigator === 'undefined' || typeof navigator.share !== 'function') break
      try {
        const blob = await (await fetch(poster.dataUrl)).blob()
        const file = new File([blob], poster.fileName, { type: 'image/png' })
        if (typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })) {
          await navigator.share({ title: poster.title, text: `${poster.title}（均分评选）`, files: [file] })
        } else {
          await navigator.share({ title: poster.title, text: poster.copyText })
        }
      } catch (err) {
        if ((err as { name?: string })?.name !== 'AbortError') {
          showNotice('系统分享未完成，可直接点击「下载分享图」或长按图片保存。')
        }
      }
      break
    }
    case 'chat-import-tactics': {
      const msgId = actionEl.dataset.msgId || ui.chatPreviewMsgId || ''
      const msg = chatState.messages.find((m) => m.id === msgId)
      if (!msg || msg.share?.kind !== 'tactics') break
      if (isOnlineMode() && lineupLockState(game).locked) {
        showNotice('本轮阵容已锁定，锁定期结束后再载入这套战术方案。')
        break
      }
      const imported = buildLineupFromSharedTactics(msg.share)
      ui.lineupDraft = imported
      ui.lineupSlot = null
      ui.chatPreviewMsgId = null
      ui.chatOpen = false
      go('lineup')
      showNotice(`已将「${msg.share.presetName || msg.share.formationLabel}」载入战术板草稿（已自动匹配你的阵容），点击顶部「保存阵容」即可生效。`)
      break
    }
    case 'chat-save-tactics-preset': {
      const msgId = actionEl.dataset.msgId || ui.chatPreviewMsgId || ''
      const msg = chatState.messages.find((m) => m.id === msgId)
      if (!msg || msg.share?.kind !== 'tactics') break
      if (isOnlineMode() && lineupLockState(game).locked) {
        showNotice('本轮阵容已锁定，锁定期结束后再保存战术预设。')
        break
      }
      const imported = buildLineupFromSharedTactics(msg.share)
      const next = structuredClone(game.lineup)
      const baseName = msg.share.presetName || `${msg.clubName.slice(0, 8)}·${msg.share.formationLabel}`
      const presetName = uniqueImportedPresetName(next, baseName)
      const outcome = saveTacticPreset(next, presetName, Date.now(), imported)
      if (!outcome.ok) {
        showNotice(outcome.error ?? '保存战术预设失败')
        break
      }
      const saved = setLineup(game, next, game.autoSubs ?? emptyAutoSubs())
      if (!saved.ok) {
        showNotice(`保存战术预设失败：${saved.errors[0]}`)
        break
      }
      if (ui.lineupDraft) ui.lineupDraft.presets = structuredClone(game.lineup.presets)
      ui.chatPreviewMsgId = null
      persist()
      render()
      showNotice(`已存为战术预设「${presetName}」，可在战术页右侧「战术预设」随时应用。`)
      break
    }
    case 'chat-clear-share':
      ui.chatPendingShare = null
      render()
      ;(document.getElementById('chat-input') as HTMLInputElement | null)?.focus()
      break
    case 'chat-assistant-detail':
      ui.chatAssistantDetailMsgId = actionEl.dataset.msgId ?? null
      render()
      break
    case 'chat-assistant-detail-close':
      ui.chatAssistantDetailMsgId = null
      render()
      break
    case 'chat-preview-msg':
      ui.chatPreviewMsgId = actionEl.dataset.msgId ?? null
      render()
      break
    case 'chat-preview-close':
      ui.chatPreviewMsgId = null
      render()
      break
    case 'open-pixel-replay': {
      const id = actionEl.dataset.record
      if (!pixelEnabled() || !id || id !== ui.reviewId) break
      const seq = ++pixelRequest
      const raw = actionEl.dataset.goalIndex
      try {
        let record = reviewRecords().find(r => r.id === id)
        if (!record) break
        if (record.detailDeferred) record = await loadMatchRecordOnline(id)
        const { openPixel } = await import('./pixel/player.ts')
        if (seq !== pixelRequest || ui.screen !== 'review' || ui.reviewId !== id || !pixelEnabled()) break
        pixelSession?.close()
        const close = openPixel(record, raw === undefined ? undefined : /^\d+$/.test(raw) ? Number(raw) : NaN, () => { pixelSession = undefined })
        pixelSession = { id, close }
        if (replay2d.playing) toggleReplay2D()
        if (replay.playing) stopReplay()
      } catch (err) {
        showNotice(err instanceof Error ? err.message : '像素动画暂时不可用')
      }
      break
    }
    case 'open-highlight-3d': {
      const targetRecordId = actionEl.dataset.record || ui.reviewId || ''
      let rec = reviewRecords().find((item) => item.id === targetRecordId)
      if (!rec) break
      const rawGoalIdx = actionEl.dataset.goalIndex
      const goalIdx = rawGoalIdx !== undefined ? Number(rawGoalIdx) : undefined
      if (replay2d.playing) toggleReplay2D()
      if (replay.playing) stopReplay()
      try {
        if (rec.detailDeferred && isOnlineMode()) {
          rec = await loadMatchRecordOnline(rec.id)
          applyLoadedMatchRecords(game)
          render()
        }
        const { openRecordHighlight3D } = await import('./highlight-3d.ts')
        await openRecordHighlight3D(rec, Number.isFinite(goalIdx) ? goalIdx : undefined, {
          onShareGoal: (clip) => {
            if (clip.goalIndex !== undefined) shareGoalFromRecord(rec!, clip.goalIndex)
          },
        })
      } catch (err) {
        showNotice(`打开 3D 高光剧场失败：${err instanceof Error ? err.message : String(err)}`)
      }
      break
    }
    case 'chat-highlight-3d': {
      const msgId = actionEl.dataset.msgId || ui.chatPreviewMsgId || ''
      const msg = chatState.messages.find((m) => m.id === msgId)
      if (!msg || msg.share?.kind !== 'match') break
      const rawGoalIdx = actionEl.dataset.goalIndex
      const goalIdx = rawGoalIdx !== undefined ? Number(rawGoalIdx) : undefined
      if (replay2d.playing) toggleReplay2D()
      try {
        const { openSharedMatchHighlight3D } = await import('./highlight-3d.ts')
        await openSharedMatchHighlight3D(msg.share, Number.isFinite(goalIdx) ? goalIdx : undefined)
      } catch (err) {
        showNotice(`打开 3D 进球剧场失败：${err instanceof Error ? err.message : String(err)}`)
      }
      break
    }
    case 'chat-highlight-3d-goal': {
      const msgId = actionEl.dataset.msgId || ''
      const msg = chatState.messages.find((m) => m.id === msgId)
      if (!msg || msg.share?.kind !== 'goal') break
      if (replay2d.playing) toggleReplay2D()
      try {
        const { openSharedGoalHighlight3D } = await import('./highlight-3d.ts')
        await openSharedGoalHighlight3D(msg.share)
      } catch (err) {
        showNotice(`播放 3D 进球动画失败：${err instanceof Error ? err.message : String(err)}`)
      }
      break
    }
    case 'chat-open-own-review':
      if (recordId) {
        ui.chatPreviewMsgId = null
        ui.chatOpen = false
        failedMatchRecords.delete(recordId)
        resetReplay(recordId)
        ui.reviewId = recordId
        ui.reviewAutoOpen = false
        ui.screen = 'review'
        persist()
        render()
      }
      break
    case 'chat-login':
      ui.chatOpen = false
      ui.chatError = ''
      ui.accountOpen = true
      ui.authMode = 'login'
      render()
      break
    case 'go-home':
      go('home')
      break
    case 'dialog-confirm': {
      const input = document.querySelector<HTMLInputElement>('[data-dialog-input]')
      confirmCurrentDialog(input?.value)
      break
    }
    case 'dialog-cancel':
      cancelCurrentDialog()
      break
    case 'dismiss-notice':
      ui.notice = ''
      render()
      break
  }
})

document.addEventListener('submit', (event) => {
  const target = event.target
  if (!(target instanceof HTMLElement)) return
  if (target.closest('[data-dialog-form]')) {
    event.preventDefault()
    const input = target.querySelector<HTMLInputElement>('[data-dialog-input]')
    confirmCurrentDialog(input?.value)
    return
  }
  if (!target.closest('[data-spectate-form]')) return
  event.preventDefault()
  void submitSpectateDanmaku()
})

document.addEventListener('change', async (event) => {
  if (trainingStartPending || cardActionPending) return
  const target = event.target as HTMLSelectElement | HTMLInputElement
  if (tourChange(target, render)) return
  const kitColorField = target.dataset.kitColor
  if (kitColorField === 'kitPatternColor' || kitColorField === 'kitDecalColor' || kitColorField === 'kitTrimColor') {
    await commitKitColor(kitColorField, target.value)
    return
  }
  if (changeClassicCupDraft(target)) { render(); return }
  const displayPlayerId = target.dataset.playerDisplayPosition
  if (displayPlayerId) {
    const position = target.value || null
    if (ui.displayPositionSaving || (position !== null && !isDetailedPosition(position))) return
    if (sharedActionUnavailable()) { showNotice('联机连接已断开，请先重新连接服务器。'); return }
    if (isOnlineMode()) {
      ui.displayPositionSaving = true
      render()
      try {
        await setPlayerDisplayPositionOnline(displayPlayerId, position)
        ui.notice = '显示位置已保存。'
      } catch (error) {
        ui.notice = error instanceof Error ? error.message : '显示位置保存失败。'
      } finally {
        ui.displayPositionSaving = false
        render()
      }
    } else {
      const previous = game.playerDisplayPositions
      const result = setPlayerDisplayPosition(game, displayPlayerId, position)
      if (!result.ok) showNotice(result.error ?? '显示位置保存失败。')
      else if (result.changed && !saveGame(game)) {
        game.playerDisplayPositions = previous
        showNotice(SAVE_FAILURE_NOTICE)
      } else showNotice('显示位置已保存。')
    }
    return
  }
  if (target.dataset.shopYouthPlayer) {
    const guidanceId = target.dataset.shopYouthPlayer
    if (isYouthGuidanceId(guidanceId)) {
      ui.shopYouthPlayerIds[guidanceId] = target.value || undefined
      render()
    }
    return
  }
  if (target.dataset.shopBreakthroughPlayer) {
    const attr = target.dataset.shopBreakthroughPlayer as AttrKey
    if (SHOP_BREAKTHROUGH_BOOK_ATTRS.includes(attr)) {
      ui.shopBreakthroughPlayerIds[attr] = target.value || undefined
      render()
    }
    return
  }
  if (target.dataset.renewYears !== undefined) {
    const id = target.dataset.renewYears
    const years = Number(target.value)
    if (id && Number.isSafeInteger(years)) {
      ui.renewYearsByPlayer[id] = years
      render()
    }
    return
  }
  if (target.dataset.recycleCard !== undefined) {
    const id = target.dataset.recycleCard
    if (!id || (target as HTMLInputElement).disabled) return
    ui.recycleSelectedIds = (target as HTMLInputElement).checked
      ? [...new Set([...ui.recycleSelectedIds, id])]
      : ui.recycleSelectedIds.filter((item) => item !== id)
    ui.recycleConfirm = false
    render()
    return
  }
  if (target.dataset.playerCompareBase !== undefined) {
    if (comparisonCandidates().some((player) => player.id === target.value)) {
      const previous = ui.detailPlayerId
      ui.detailPlayerId = target.value
      if (isOnlineMode() && ui.detailPlayerId) void fetchPlayerCareerOnline(ui.detailPlayerId)
      if (ui.playerCompareId === target.value) ui.playerCompareId = previous
      render()
    }
    return
  }
  if (target.dataset.playerCompareSelect !== undefined) {
    if (!target.value || comparisonCandidates().some((player) => player.id === target.value)) {
      ui.playerCompareId = target.value || null
      render()
    }
    return
  }
  if (target.dataset.newsDivision !== undefined) {
    ui.newsDivision = target.value || null
    render()
    return
  }
  if (target.dataset.worldRound !== undefined) {
    ui.worldRound = Math.max(1, Number(target.value) || 1)
    render()
    return
  }
  if (target.dataset.worldFxClub !== undefined) {
    ui.worldFixtureClubId = target.value || 'ALL'
    render()
    return
  }
  if (target.dataset.peakCardPlayer !== undefined) {
    ui.peakCardPlayerId = target.value || null
    const player = game.roster.find((item) => item.id === ui.peakCardPlayerId)
    if (player) {
      const allowed = mainAttrsFor(player.positions.GK > 0)
      if (!ui.peakCardAttr || !allowed.includes(ui.peakCardAttr)) ui.peakCardAttr = allowed[0]
    }
    render()
    return
  }
  if (target.dataset.peakCardAttr !== undefined) {
    ui.peakCardAttr = target.value as AttrKey
    render()
    return
  }
  if (target.dataset.eventReplace) {
    ui.trainingEventReplacements[target.dataset.eventReplace] = target.value as SkillId
    return
  }
  if (target.dataset.bookPresetSelect !== undefined) {
    ui.trainingBookPresetId = Number(target.value) || null
    render()
    return
  }
  if (target.dataset.bookPresetEdit !== undefined) {
    editBookPreset(Number(target.value) || null)
    render()
    return
  }
  if (target.dataset.presetBookToggle && ui.trainingBookPresetEditor) {
    const draft = ui.trainingBookPresetEditor
    const key = target.dataset.presetBookToggle as SkillId
    const existing = trainingBookPresets(game).find(item => item.id === draft.id)
    const max = Math.max(maxTrainingBooks(game), existing?.bookIds.length ?? 0)
    draft.bookIds = (target as HTMLInputElement).checked
      ? [...new Set([...draft.bookIds, key])].slice(0, max)
      : draft.bookIds.filter(id => id !== key)
    render()
    return
  }
  if (target.dataset.trainingBook) {
    const key = target.dataset.trainingBook
    const checked = (target as HTMLInputElement).checked
    const maxBooks = maxTrainingBooks(game)
    ui.trainingBookIds = checked ? [...new Set([...ui.trainingBookIds, key])].slice(0, maxBooks) : ui.trainingBookIds.filter((item) => item !== key)
    render()
    return
  }
  if (target.id === 'batch-select-header') {
    const checked = (target as HTMLInputElement).checked
    const next = { ...ui.batchPlayerConfigs }
    for (const player of eligibleBatchPlayers(game)) {
      const cur = batchConfigFor(next, player.id)
      next[player.id] = { ...cur, selected: checked }
    }
    ui.batchPlayerConfigs = next
    render()
    return
  }
  if (target.dataset.batchSelect !== undefined) {
    const id = target.dataset.batchSelect
    const cur = batchConfigFor(ui.batchPlayerConfigs, id)
    ui.batchPlayerConfigs = { ...ui.batchPlayerConfigs, [id]: { ...cur, selected: (target as HTMLInputElement).checked } }
    render()
    return
  }
  if (target.dataset.batchRounds !== undefined) {
    const id = target.dataset.batchRounds
    const cur = batchConfigFor(ui.batchPlayerConfigs, id)
    ui.batchPlayerConfigs = { ...ui.batchPlayerConfigs, [id]: { ...cur, rounds: normalizeBatchRounds(target.value) } }
    render()
    return
  }
  if (target.dataset.batchPoints !== undefined) {
    const id = target.dataset.batchPoints
    const cur = batchConfigFor(ui.batchPlayerConfigs, id)
    ui.batchPlayerConfigs = { ...ui.batchPlayerConfigs, [id]: { ...cur, points: normalizeBatchPoints(target.value) } }
    render()
    return
  }
  if (target.dataset.batchPreset !== undefined) {
    const id = target.dataset.batchPreset
    const preset = target.value as AutoTrainingPresetId
    if (preset && preset !== 'custom') {
      applyAutoTrainingPreset(game, id, preset)
      persist()
      render()
    }
    return
  }
  if (target.dataset.batchTargetCa !== undefined) {
    const id = target.dataset.batchTargetCa
    const raw = target.value.trim()
    const num = raw ? Number(raw) : 0
    const targetCa = Number.isFinite(num) && num > 0 ? Math.round(Math.min(2000, Math.max(1, num))) : undefined
    setAutoTrainingConfig(game, id, { targetCa })
    persist()
    render()
    return
  }
  if (target.id === 'batch-target-ca-input') {
    const raw = target.value.trim()
    const num = raw ? Number(raw) : 0
    ui.batchTargetCa = Number.isFinite(num) && num > 0 ? Math.round(Math.min(2000, Math.max(1, num))) : null
    return
  }
  if (target.dataset.batchGlobalPreset !== undefined) {
    const id = Number(target.value)
    ui.batchGlobalPresetId = Number.isSafeInteger(id) && id > 0 ? id : null
    render()
    return
  }
  if (target.dataset.batchGlobalBookToggle !== undefined) {
    const key = target.dataset.batchGlobalBookToggle
    const checked = (target as HTMLInputElement).checked
    const maxBooks = maxTrainingBooks(game)
    const valid = new Set((game.legendBooks ?? []).map(bookKey))
    const current = upgradeTrainingBookKeys(game, ui.batchGlobalBookKeys).filter((item) => valid.has(item))
    ui.batchGlobalBookKeys = checked
      ? [...new Set([...current, key])].slice(0, maxBooks)
      : current.filter((item) => item !== key)
    render()
    return
  }
  if (target.dataset.batchBookToggle !== undefined) {
    const key = target.dataset.batchBookToggle
    const id = target.dataset.player
    if (id) {
      const player = game.roster.find((item) => item.id === id)
      const current = player ? filterTrainingBookIds(player, trainingBookLoadout(game, id)) : []
      const checked = (target as HTMLInputElement).checked
      const maxBooks = maxTrainingBooks(game)
      const nextKeys = checked
        ? [...new Set([...current, key])].slice(0, maxBooks)
        : current.filter((item) => item !== key)
      const res = setTrainingBookLoadout(game, id, nextKeys)
      if (!res.ok) showNotice(res.error ?? '无法保存技能书配置')
      else {
        if (ui.trainingPlayerId === id) ui.trainingBookIds = nextKeys
        persist()
      }
      render()
    }
    return
  }
  if (target.id === 'batch-recycle-enabled') {
    ui.batchRecycleRule = normalizeRecycleRule({ ...ui.batchRecycleRule, enabled: (target as HTMLInputElement).checked })
    render()
    return
  }
  if (target.id === 'batch-recycle-ca') {
    const val = Number((target as HTMLInputElement).value)
    if (Number.isFinite(val)) {
      ui.batchRecycleRule = normalizeRecycleRule({ enabled: true, maxCa: val })
      render()
    }
    return
  }
  if (target.id === 'legend-era') { ui.legendEra = target.value; render(); return }
  if (target.id === 'legend-country') { ui.legendCountry = target.value; render(); return }
  if (target instanceof HTMLInputElement && target.matches('[data-rp-seek]')) {
    seekReplay2D(Number(target.value) / 1000)
    return
  }
  if (target.id === 'account-club') {
    ui.registrationClubId = target.value
    ui.accountAuthError = ''
    render()
    return
  }
  if (target.id === 'lineup-auto-mode') {
    ui.lineupAutoMode = target.value === 'half' || target.value === 'full' ? target.value : 'best'
    render()
    return
  }
  if (target.dataset.tacticalStyle !== undefined) {
    const value = target.value
    if (isStyleId(value)) {
      updateLineupDraft((draft) => {
        const tpl = styleByRevision(value, 3)
        draft.tacticalStyle = value
        draft.tacticalInstructions = cloneInstructions(tpl.instructions)
        draft.tactics = legacyTacticsFromInstructions(tpl.instructions)
      })
    }
    return
  }
  if (target.dataset.matchPlan !== undefined) {
    const value = target.value
    if (isMatchPlanId(value)) {
      updateLineupDraft((draft) => {
        if (value === 'standard') delete draft.matchPlan
        else draft.matchPlan = value
      })
    }
    return
  }
  if (target.dataset.autoShout !== undefined) {
    const checked = (target as HTMLInputElement).checked
    updateLineupDraft((draft) => {
      if (checked) draft.autoShout = true
      else delete draft.autoShout
    })
    return
  }
  if (target.id === 'brawl-formation-select' || target.id === 'brawl-style-select') {
    const val = (target as HTMLSelectElement).value
    const body: SeasonEventActionBody = target.id === 'brawl-formation-select'
      ? { action: 'brawl_set_lineup', formationId: val as import('../game/types.ts').ElevenFormationId }
      : { action: 'brawl_set_lineup', tacticalStyle: val as import('../game/pes/tactics.ts').StyleId }
    void (async () => {
      try {
        if (isOnlineMode()) await seasonEventActionOnline(body)
        else {
          const r = commitOfflineTransaction(() => applySeasonEventAction(game, body, Date.now()))
          if (!r.ok) throw new Error(r.error)
        }
      } catch (err) {
        ui.notice = err instanceof Error ? err.message : '调整乱斗阵容失败'
      }
      render()
    })()
    return
  }
  if (target.id === 'match-shout-target') {
    ui.matchShoutTarget = target.value
    render()
    return
  }
  if (target.id === 'event-striker-select') {
    ui.eventStrikerId = target.value || null
    render()
    return
  }
  if (target.id === 'draft-theme-select') {
    ui.draftThemePreview = target.value as import('../game/events/draft-cup.ts').DraftPoolThemeId
    render()
    return
  }
  if (target.id === 'draft-reward-book') {
    ui.draftChosenBookId = target.value as import('../game/types.ts').SkillBookId
    render()
    return
  }
  if (target.id === 'academy-era') {
    ui.academyEra = target.value
    if (!isOnlineMode()) persist()
    render()
    return
  }
  if (target.id === 'ai-buy-team' || target.id === 'ai-buy-pos') {
    if (target.id === 'ai-buy-team') ui.aiBuyTeam = target.value || 'ALL'
    else ui.aiBuyPos = target.value || 'ALL'
    ui.aiBuyPage = 0
    render()
    return
  }
  if (target.id === 'club-sort') {
    const [key, dir] = target.value.split(':')
    if (key) ui.clubSort = key as FreeTransferSortKey
    ui.clubSortDir = dir === 'asc' ? 1 : -1
    ui.clubPage = 0
    render()
    return
  }
  if (target.id === 'ai-buy-sort') {
    const [key, dir] = target.value.split(':')
    if (key) ui.aiBuySort = key as AiTransferSortKey
    ui.aiBuySortDir = dir === 'asc' ? 1 : -1
    ui.aiBuyPage = 0
    render()
    return
  }
  if (target.id === 'ai-buy-available') {
    ui.aiBuyOnlyAvailable = (target as HTMLInputElement).checked
    ui.aiBuyPage = 0
    render()
    return
  }
  if (target.id === 'sell-sort') {
    const [key, dir] = target.value.split(':')
    if (key) ui.sellSort = key as SellTransferSortKey
    ui.sellSortDir = dir === 'asc' ? 1 : -1
    render()
    return
  }
  if (target.id === 'inventory-sort') {
    ui.inventorySort = target.value as typeof ui.inventorySort
    render()
    return
  }
  if (target.dataset.cardPlayer) {
    equipFromUI(target.dataset.cardPlayer, target.value || null)
    return
  }
  if (target.dataset.ffpReg !== undefined) {
    const id = target.dataset.ffpReg
    const ffpCtx = ffpClubContext(game, isOnlineMode() ? onlineState.user?.id : undefined)
    const base = ui.ffpRegDraft ?? resolveFfpRegistration(game.roster, game.ffp?.registeredIds, game.lineup, ffpCtx).seniorIds
    const checked = (target as HTMLInputElement).checked
    ui.ffpRegDraft = checked ? [...new Set([...base, id])] : base.filter(x => x !== id)
    render()
    return
  }
  if (target.dataset.action === 'set-transfer-status' && target.dataset.player) {
    const pId = target.dataset.player
    const nextStatus = target.value as 'open' | 'listed' | 'loan-listed' | 'not-for-sale'
    try {
      if (isOnlineMode()) {
        const next = await setTransferStatusOnline({ playerId: pId, status: nextStatus })
        applyOnlineGame(next, '球员转会状态已更新。')
      } else {
        const res = setPlayerTransferStatus(game, pId, nextStatus)
        if (!res.ok) showNotice(res.error ?? '状态设置失败')
        else { persist(); showNotice('球员转会状态已更新。') }
      }
    } catch (err) {
      showNotice(err instanceof Error ? err.message : '状态设置失败')
    }
    return
  }
  if (target.dataset.negoProxy !== undefined && ui.negotiation && !ui.negotiation.pending) {
    ui.negotiation.isProxyBid = (target as HTMLInputElement).checked
    render()
    return
  }
  if (target.dataset.negoField !== undefined && ui.negotiation && !ui.negotiation.pending) {
    const field = target.dataset.negoField
    const raw = (target as HTMLInputElement).valueAsNumber
    const val = Number.isFinite(raw) ? Math.max(0, Math.round(raw)) : 0
    if (field === 'upfront') { ui.negotiation.upfront = val; ui.negotiation.offer = val }
    else if (field === 'installmentsTotal') ui.negotiation.installmentsTotal = val
    else if (field === 'sellOnPct') ui.negotiation.sellOnPct = Math.min(0.25, Math.max(0, val / 100))
    else if (field === 'years') ui.negotiation.years = Math.max(2, Math.min(5, val || 3))
    else if (field === 'wage') ui.negotiation.wage = Math.max(500, val || 500)
    else if (field === 'signingFee') ui.negotiation.signingFee = val
    else if (field === 'releaseClause') ui.negotiation.releaseClause = val > 0 ? val : undefined
    ui.negotiation.message = undefined
    render()
    return
  }
  if (target.dataset.negoSwap !== undefined && ui.negotiation && !ui.negotiation.pending) {
    ui.negotiation.swapIds = target.value ? [target.value] : []
    ui.negotiation.message = undefined
    render()
    return
  }
  if (target.dataset.counterField !== undefined && ui.offerCounterDraft) {
    const field = target.dataset.counterField
    const raw = (target as HTMLInputElement).valueAsNumber
    const val = Number.isFinite(raw) ? Math.max(0, Math.round(raw)) : 0
    if (field === 'upfront') ui.offerCounterDraft.upfront = val
    else if (field === 'instTotal') ui.offerCounterDraft.instTotal = val
    else if (field === 'sellOnPct') ui.offerCounterDraft.sellOnPct = Math.min(0.25, Math.max(0, val / 100))
    render()
    return
  }
  if (target.dataset.negoOffer !== undefined && ui.negotiation && !ui.negotiation.pending) {
    const raw = (target as HTMLInputElement).valueAsNumber
    const offer = Math.max(ui.negotiation.asking, Number.isFinite(raw) ? Math.round(raw) : ui.negotiation.asking)
    ui.negotiation.offer = offer
    ui.negotiation.message = undefined
    render()
    return
  }
  if (target.dataset.movePlayer) {
    const destination = parseLineupTarget(target.value)
    if (destination) moveInDraft(target.dataset.movePlayer, destination)
    return
  }
  if (target.dataset.slotPlayer) {
    const slotId = target.dataset.slotPlayer
    if (target.value) moveInDraft(target.value, { slotId })
    else updateLineupDraft((draft) => clearStarter(draft, slotId))
    return
  }
  if (target.dataset.benchPlayer !== undefined) {
    const index = Number(target.dataset.benchPlayer)
    if (target.value) moveInDraft(target.value, { benchIndex: index })
    else updateLineupDraft((draft) => { draft.bench.splice(index, 1) })
    return
  }
  if (target.dataset.trainingTeammate !== undefined) {
    const id = target.dataset.trainingTeammate
    ui.trainingTeammateIds = (target as HTMLInputElement).checked ? [...new Set([...ui.trainingTeammateIds, id])] : ui.trainingTeammateIds.filter((item) => item !== id)
    render()
    return
  }
  if (target.id === 'training-player-select') {
    ui.trainingPointSpend = 0
    ui.trainingTeammateIds = []
    ui.trainingEventReplacements = {}
    ui.trainingPlayerId = target.value || null
    ui.trainingBookIds = ui.trainingPlayerId ? trainingBookLoadout(game, ui.trainingPlayerId) : []
    ui.trainingKind = 'drill'
    ui.trainingAttr = 'passing'
    render()
    return
  }
  if (target.id === 'training-protection') {
    ui.trainingProtection = target.value as 'prevention' | 'resilience'
    render()
    return
  }
  if (target.id === 'training-position') {
    ui.trainingPosition = target.value as DetailedPosition
    render()
    return
  }
  if (target.id === 'match-autosubs-sync') {
    ui.matchAutoSubsSyncDefault = (target as HTMLInputElement).checked
    render()
    return
  }
  const autoSubChangedScope = applyAutoSubFieldChange(target, getAutoSubDraft)
  if (autoSubChangedScope !== null) {
    render()
    return
  }
  const roleSlot = target.dataset.lineupRole
  if (roleSlot && ui.lineupDraft) {
    updateLineupDraft((draft) => {
      const starter = draft.starters.find((item) => item.slotId === roleSlot)
      if (starter) starter.role = target.value as RoleId
    })
  }
})

document.addEventListener('input', (event) => {
  if (trainingStartPending || cardActionPending) return
  const target = event.target as HTMLInputElement
  if (target.dataset?.dialogInput !== undefined) {
    updateDialogInput(target.value)
    return
  }
  if (target.dataset?.shirtNumber !== undefined) {
    ui.shirtNumberDraft[target.dataset.shirtNumber] = target.value
    return
  }
  const kitColorField = target.dataset?.kitColor
  if (kitColorField === 'kitPatternColor' || kitColorField === 'kitDecalColor' || kitColorField === 'kitTrimColor') {
    setKitColorDraft(kitColorField, target.value)
    const stage = document.querySelector('[data-kit-stage]')
    if (stage) stage.innerHTML = kitStage(clubLook(PLAYER_TEAM_ID).color)
    return
  }
  if (target.dataset?.shopYouthPlayer) {
    const guidanceId = target.dataset.shopYouthPlayer
    if (isYouthGuidanceId(guidanceId)) ui.shopYouthPlayerIds[guidanceId] = target.value || undefined
    return
  }
  if (target.dataset?.shopBreakthroughPlayer) {
    const attr = target.dataset.shopBreakthroughPlayer as AttrKey
    if (SHOP_BREAKTHROUGH_BOOK_ATTRS.includes(attr)) ui.shopBreakthroughPlayerIds[attr] = target.value || undefined
    return
  }
  if (target.dataset.bookPresetName !== undefined && ui.trainingBookPresetEditor) {
    ui.trainingBookPresetEditor.name = target.value
    return
  }
  if (target.id === 'chat-input') {
    if (!(event as InputEvent).isComposing) setChatMentionQuery(activeChatMentionDraft(target)?.query ?? null)
    return
  }
  if (target.id === 'poll-comment-input') {
    ui.pollCommentDraft = target.value
    ui.pollError = ''
    const len = normalizePollComment(target.value).length
    const counter = document.querySelector<HTMLElement>('[data-poll-char-count]')
    if (counter) counter.textContent = `${len}/${POLL_COMMENT_MAX_LENGTH}`
    const submitBtn = document.querySelector<HTMLButtonElement>('[data-action="poll-submit"]')
    const poll = onlineState.poll
    if (submitBtn && poll && !ui.pollSubmitting) {
      const unchanged = Boolean(
        poll.myVote
        && ui.pollSelectedOption === poll.myVote.optionId
        && normalizePollComment(target.value) === (poll.myVote.comment ?? ''),
      )
      submitBtn.disabled = !poll.isOpen
        || serverNow() >= poll.closesAt
        || ui.pollSelectedOption === null
        || (ui.pollSelectedOption === 'other' && len < POLL_COMMENT_MIN_LENGTH_OTHER)
        || unchanged
    }
    return
  }
  if (target.id === 'board-budget-slider') {
    const raw = Math.trunc(Number(target.value) || 0)
    const wageDelta = raw === 0
      ? 0
      : raw > 0
        ? -Math.floor(raw / BOARD_WAGE_SLIDER_ROUNDS)
        : Math.floor((-raw) / BOARD_WAGE_SLIDER_ROUNDS)
    const appliedTransfer = -wageDelta * BOARD_WAGE_SLIDER_ROUNDS
    ui.boardSliderDraft = appliedTransfer
    const box = document.querySelector<HTMLElement>('[data-board-slider-preview]')
    if (box) {
      const baseTransfer = Number(box.dataset.baseTransfer ?? 0)
      const baseWage = Number(box.dataset.baseWage ?? 0)
      const commercial = Number(box.dataset.commercial ?? 0)
      const tEl = box.querySelector<HTMLElement>('[data-board-preview-transfer]')
      const tdEl = box.querySelector<HTMLElement>('[data-board-preview-tdelta]')
      const wEl = box.querySelector<HTMLElement>('[data-board-preview-wage]')
      const wdEl = box.querySelector<HTMLElement>('[data-board-preview-wdelta]')
      if (tEl) tEl.textContent = (baseTransfer + appliedTransfer).toLocaleString()
      if (tdEl) {
        tdEl.textContent = appliedTransfer === 0 ? '未变动' : `${appliedTransfer > 0 ? '+' : ''}${appliedTransfer.toLocaleString()}`
        tdEl.className = appliedTransfer > 0 ? 'up' : appliedTransfer < 0 ? 'down' : 'muted'
      }
      if (wEl) wEl.textContent = (baseWage + wageDelta + commercial).toLocaleString()
      if (wdEl) {
        wdEl.textContent = wageDelta === 0
          ? `基础 ${baseWage.toLocaleString()} + 商业 ${commercial.toLocaleString()}`
          : `${wageDelta > 0 ? '+' : ''}${wageDelta.toLocaleString()}/轮（基础 ${(baseWage + wageDelta).toLocaleString()}）`
        wdEl.className = wageDelta > 0 ? 'up' : wageDelta < 0 ? 'down' : 'muted'
      }
    }
    const applyBtn = document.querySelector<HTMLButtonElement>('[data-board-slider-apply]')
    const resetBtn = document.querySelector<HTMLButtonElement>('[data-board-slider-reset]')
    if (applyBtn) applyBtn.disabled = appliedTransfer === 0
    if (resetBtn) resetBtn.disabled = appliedTransfer === 0
    return
  }
  if (target.id === 'legend-search') { ui.legendSearch = target.value; render(); return }
  if (target.matches?.('[data-rp-seek]')) {
    previewReplay2DSeek(Number(target.value) / 1000)
    return
  }
  if (target.id === 'academy-search') {
    ui.academySearch = target.value
    render()
  }
  if (target.id === 'inventory-search') {
    ui.inventorySearch = target.value
    render()
  }
  if (target.id === 'inventory-book-search') {
    ui.inventoryBookSearch = target.value
    render()
  }
  if (target.id === 'club-search') {
    ui.clubSearch = target.value
    ui.clubPage = 0
    render()
  }
  if (target.dataset.officeAsking !== undefined) {
    ui.officeDialogAskingDraft = target.value
    return
  }
  if (target.id === 'ai-buy-search') {
    ui.aiBuySearch = target.value
    ui.aiBuyPage = 0
    render()
  }
  if (target.dataset.negoField !== undefined && ui.negotiation && !ui.negotiation.pending) {
    if (target.value.trim() === '') return
    const raw = target.valueAsNumber
    if (!Number.isFinite(raw) || raw < 0) return
    const val = Math.round(raw)
    const field = target.dataset.negoField
    let updated = false
    if (field === 'upfront') { ui.negotiation.upfront = val; ui.negotiation.offer = val; updated = true }
    else if (field === 'installmentsTotal') { ui.negotiation.installmentsTotal = val; updated = true }
    else if (field === 'sellOnPct' && val <= 25) { ui.negotiation.sellOnPct = val / 100; updated = true }
    else if (field === 'years' && val >= 2 && val <= 5) { ui.negotiation.years = val; updated = true }
    else if (field === 'wage' && val >= 500) { ui.negotiation.wage = val; updated = true }
    else if (field === 'signingFee') { ui.negotiation.signingFee = val; updated = true }
    else if (field === 'releaseClause') { ui.negotiation.releaseClause = val > 0 ? val : undefined; updated = true }
    if (updated) {
      ui.negotiation.message = undefined
      render()
    }
    return
  }
  if (target.dataset.negoOffer !== undefined && ui.negotiation && !ui.negotiation.pending) {
    if (target.value.trim() === '') return
    const raw = target.valueAsNumber
    if (!Number.isFinite(raw) || raw < ui.negotiation.asking) return
    ui.negotiation.offer = Math.round(raw)
    ui.negotiation.message = undefined
    render()
    return
  }
})

/* 战术页拖放：把球员拖到球场位置、替补位或未入选分组。触屏用下拉框。 */
let dragPlayerId: string | null = null
let dropZone: HTMLElement | null = null

function setDropZone(zone: HTMLElement | null): void {
  if (zone === dropZone) return
  dropZone?.classList.remove('drop-over')
  zone?.classList.add('drop-over')
  dropZone = zone
}

document.addEventListener('dragstart', (event) => {
  const source = (event.target as HTMLElement).closest?.<HTMLElement>('[data-drag-player]')
  if (!source?.dataset.dragPlayer) return
  dragPlayerId = source.dataset.dragPlayer
  event.dataTransfer?.setData('text/plain', dragPlayerId)
  if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move'
})

document.addEventListener('dragover', (event) => {
  if (!dragPlayerId) return
  const zone = (event.target as HTMLElement).closest?.<HTMLElement>('[data-drop]') ?? null
  setDropZone(zone)
  if (zone) event.preventDefault()
})

document.addEventListener('drop', (event) => {
  if (!dragPlayerId) return
  const zone = (event.target as HTMLElement).closest?.<HTMLElement>('[data-drop]')
  const destination = zone?.dataset.drop ? parseLineupTarget(zone.dataset.drop) : null
  const playerId = dragPlayerId
  dragPlayerId = null
  setDropZone(null)
  if (!destination) return
  event.preventDefault()
  ui.lineupSlot = null
  moveInDraft(playerId, destination)
})

document.addEventListener('dragend', () => {
  dragPlayerId = null
  setDropZone(null)
})

document.addEventListener('keydown', (event) => {
  const target = event.target as HTMLElement
  if (event.key === 'Escape') {
    if (isDialogOpen()) {
      cancelCurrentDialog()
      return
    }
    if (ui.newGameOpen) {
      if (ui.newGameRequired) return
      ui.newGameOpen = false
    } else if (ui.seasonIntroSeason !== null) {
      markSeasonIntroSeen(ui.seasonIntroSeason, seasonIntroScope())
      ui.seasonIntroSeason = null
      maybeOpenChangelog()
    } else if (ui.changelogOpen) {
      ui.changelogOpen = false
      markChangelogSeen()
    } else if (ui.supportOpen) {
      ui.supportOpen = false
    } else if (ui.trainingBookPresetEditor) {
      ui.trainingBookPresetEditor = null
    } else if (ui.batchBookPlayerId) {
      ui.batchBookPlayerId = null
    } else if (ui.autoStrategyOpen) {
      if (ui.autoStrategyDetail) ui.autoStrategyDetail = false
      else ui.autoStrategyOpen = false
    }
    else if (ui.accountOpen) ui.accountOpen = false
    else if (ui.clubViewId) { ui.clubViewId = null; ui.clubViewPlayerId = null }
    else if (ui.detailPlayerId) ui.detailPlayerId = null
    else if (ui.bestXiPoster) ui.bestXiPoster = null
    else if (ui.chatAssistantDetailMsgId) ui.chatAssistantDetailMsgId = null
    else if (ui.chatPreviewMsgId) ui.chatPreviewMsgId = null
    else if (ui.chatOpen && ui.chatMentionQuery !== null) { setChatMentionQuery(null); return }
    else if (ui.chatOpen) { ui.chatOpen = false; ui.chatError = ''; ui.chatNotice = '' }
    else if (ui.mobileNavOpen) ui.mobileNavOpen = false
    else return
    render()
    return
  }
  if (ui.seasonIntroSeason !== null && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
    const tagName = target.tagName
    if (tagName !== 'INPUT' && tagName !== 'TEXTAREA' && tagName !== 'SELECT') {
      const intro = seasonIntroForSeason(ui.seasonIntroSeason)
      if (intro) {
        event.preventDefault()
        const delta = event.key === 'ArrowRight' ? 1 : -1
        const nextSlide = Math.max(0, Math.min(intro.slides.length - 1, ui.seasonIntroSlide + delta))
        if (nextSlide !== ui.seasonIntroSlide) {
          ui.seasonIntroSlide = nextSlide
          render()
        }
        return
      }
    }
  }
  if (event.key === 'ArrowDown' && target.id === 'chat-input' && ui.chatMentionQuery !== null) {
    const first = document.querySelector<HTMLButtonElement>('.chat-mentions button')
    if (first) { event.preventDefault(); first.focus(); return }
  }
  if (event.key === 'Enter' && !event.isComposing && target.id === 'chat-input') {
    event.preventDefault()
    void submitChat()
    return
  }
  if (event.key === 'Enter' && target.id === 'club-search') {
    ui.clubSearch = (target as HTMLInputElement).value
    ui.clubPage = 0
    render()
    return
  }
  if (event.key === 'Enter' && (target.id === 'account-username' || target.id === 'account-password' || target.id === 'account-invite')) {
    void submitAccount()
    return
  }
  if (event.key === 'Enter' && (target.id === 'account-current-password' || target.id === 'account-new-username' || target.id === 'account-new-password' || target.id === 'account-confirm-password')) {
    void submitAccountCredentials()
    return
  }
  // 整行可点的表格行也要能用键盘操作。
  if ((event.key === 'Enter' || event.key === ' ') && target.matches('tr[data-action], [role="button"][data-action]')) {
    event.preventDefault()
    target.click()
  }
})

/** 等玩家选择离线模式，不能在等登录时用缓存档推进。 */
function offlineProgressAllowed(): boolean {
  return !ui.bootGate && !ui.newGameRequired && !onlineSessionRequested && !onlineState.user && !isOnlineMode()
}

function autoAdvanceSeason(): void {
  if (!offlineProgressAllowed()) return
  // 体能每小时按比例恢复一次：比赛进行中、赛季结束后也照常结算（联机由服务器结算）。
  if (game.activeMatch || game.season.finished) {
    if (settleGameConditions(game, Date.now())) persist()
    return
  }
  const offersBefore = pendingOfferIds()
  const result = catchUpSeason(game)
  if (result.advanced <= 0) {
    if (result.rested) persist()
    return
  }
  ui.notice = `已自动结算 ${result.advanced} 轮比赛。`
  announceNewOffers(offersBefore)
  persist()
  render()
}

let lastMatchBackgroundSaveAt = Date.now()
let deferredMatchSaveHandle: number | null = null
let lastOfflineLeagueSyncAt = 0

function scheduleDeferredMatchSave(): void {
  if (deferredMatchSaveHandle !== null) return
  const run = () => {
    deferredMatchSaveHandle = null
    if (ui.bootGate || !game.activeMatch) return
    lastMatchBackgroundSaveAt = Date.now()
    // 比赛播放期间只写本地缓存，不构造长延迟的远程 PUT 快照（避免 15 秒后上传旧时钟快照或阻塞 SSE 引发回退）；
    // 真实远程同步仍由开赛、暂停、换人、战术、喊话、终场与切后台/关页立即触发。
    if (isOnlineMode()) {
      cacheOnlineGame(game)
    } else {
      persist()
    }
  }
  const ric = (window as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number }).requestIdleCallback
  if (typeof ric === 'function') {
    deferredMatchSaveHandle = ric(run, { timeout: 2000 })
  } else {
    deferredMatchSaveHandle = window.setTimeout(run, 120)
  }
}

function flushActiveMatchNow(): void {
  if (ui.bootGate || (!isOnlineMode() && !offlineProgressAllowed())) return
  if (ui.screen) game.ui = { screen: ui.screen }
  const hasLocalActiveMatch = !!(game.activeMatch && !game.activeMatch.preplayed)
  if (ui.screen === 'match' && ui.matchEngine && hasLocalActiveMatch) {
    game.activeMatch!.engineState = ui.matchEngine.serialize()
    game.activeMatch!.instructions = [...ui.matchEngine.state.instructions]
  }
  if (isOnlineMode()) {
    // 联机模式下锁屏/切后台不再无条件排队全量 PUT /api/game，避免与批量培养或轻量接口撞车。
    if (shouldFlushActiveMatchOnline(game, !!pendingBatchSettle)) {
      lastMatchBackgroundSaveAt = Date.now()
      saveGame(game)
      return
    }
    if (hasPendingOnlineSave() && !pendingBatchSettle) {
      void flushOnlineNow()
    }
    if (ui.batchRun && ui.batchRun.status !== 'done') {
      const activeEntry = ui.batchRun.entries[ui.batchRun.activeIndex]
      if (activeEntry && game.training[activeEntry.playerId]) {
        writeTrainingCheckpoint(game, onlineState.user?.id, game.training[activeEntry.playerId])
      }
    }
    cacheOnlineGame(game)
    return
  }
  lastMatchBackgroundSaveAt = Date.now()
  saveGame(game)
}

/** 比赛/观战页动画循环中的轻量刷新：原地增量更新比分/统计/解说，未挂载或状态切换时再回退整页 render()。 */
function refreshLiveMatchView(): void {
  if (ui.screen === 'match' && syncMatchLiveDom(app)) return
  if (ui.screen === 'spectate' && syncSpectateLiveDom(app)) return
  render()
}

function tickRealtimeLeague(): void {
  if (ui.bootGate) return
  const active = game.activeMatch
  if (!active || (!active.context.isLeague && !active.preplayed)) return
  // 联机预模拟直播（PES 引擎）：由 pes-pitch.ts 驱动 60fps 球场时钟与局部 DOM 更新，不再每秒强刷整页 render()。
  if (active.preplayed) {
    if (ui.screen === 'match' && !isPesEngine(ui.matchEngine)) render()
    return
  }
  const watchingPesLeague = ui.screen === 'match' && isPesEngine(ui.matchEngine)
  if (offlineProgressAllowed()) {
    const nowMs = Date.now()
    if (watchingPesLeague && ui.matchEngine) {
      // 观看离线 PES 联赛时直接原地推进权威引擎（<2ms），不做双重 structuredClone/restore 与每秒 3~5MB 同步写盘。
      active.elapsedSeconds = leagueElapsed(active, nowMs)
      const matchElapsed = leagueMatchClock(active, nowMs)
      const stepped = ui.matchEngine.advanceTo(matchElapsed)
      if (stepped.changed) recordMatchInjuries(game, ui.matchEngine.state, active.startedAt, true)
      if (ui.matchEngine.state.finished) {
        finishMatch(game, ui.matchEngine, nowMs)
        openFinishedLeague(active)
        render()
        return
      }
      if (stepped.changed) {
        if (nowMs - lastOfflineLeagueSyncAt >= 5_000) {
          lastOfflineLeagueSyncAt = nowMs
          active.engineState = ui.matchEngine.serialize()
          active.instructions = [...ui.matchEngine.state.instructions]
          if (nowMs - lastMatchBackgroundSaveAt >= 30_000) scheduleDeferredMatchSave()
        }
        refreshLiveMatchView()
      }
    } else if (advanceLeagueRealtime(game, nowMs)) {
      lastOfflineLeagueSyncAt = nowMs
      if (game.activeMatch && ui.screen === 'match') ui.matchEngine = restoreActiveEngine(game)
      else if (!game.activeMatch) openFinishedLeague(active)
      persist()
      render()
    }
  }
  if (ui.screen === 'match' && game.activeMatch?.context.isLeague && !isPesEngine(ui.matchEngine)) {
    const clock = document.querySelector<HTMLElement>('[data-league-clock]')
    if (clock) clock.textContent = clockText(leagueDisplayClock(game.activeMatch))
    drawPitch()
  }
}

window.addEventListener('beforeunload', flushActiveMatchNow)
window.addEventListener('pagehide', flushActiveMatchNow)
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden' && ui.screen === 'match' && game.activeMatch && !game.activeMatch.preplayed) {
    flushActiveMatchNow()
  }
})

// 联赛回放按服务器时钟走（本机时钟快慢不影响开球和终场）。
setLeagueClock(serverNow)
setReplay2DHooks({
  refresh: () => render(),
  feed: (entries, durationSeconds, names) => entries.map((entry) => renderCommentary(entry, durationSeconds, names)).join(''),
})
setSpectateHooks({
  refresh: () => render(),
  notice: (text) => showNotice(text),
  enter: () => {
    stopTimer()
    stopReplay()
    resetPitchView()
    ui.screen = 'spectate'
    ui.matchPlaying = false
    ui.coachPanel = false
    ui.matchAutoSubsDraft = null
    ui.changelogOpen = false
    ui.seasonIntroSeason = null
    ui.mobileNavOpen = false
    ui.detailPlayerId = null
    ui.lineupSlot = null
  },
  exit: () => {
    ui.screen = 'cups'
    resetPitchView()
    render()
  },
})
setPesViewHooks({
  refresh: () => refreshLiveMatchView(),
  finished: () => completeMatch(),
  save: (engine) => {
    if (!game.activeMatch) return
    // 在动画循环中只做轻量内存快照（~2ms），不在 rAF 内每 4 秒同步 JSON.stringify+gzip 写 3~5MB localStorage；
    // 真实落盘由后台 30 秒空闲任务以及暂停/操作/切后台/关闭页面时触发。
    game.activeMatch.engineState = engine.serialize()
    game.activeMatch.instructions = [...engine.state.instructions]
    if (Date.now() - lastMatchBackgroundSaveAt >= 30_000) {
      scheduleDeferredMatchSave()
    }
  },
})
window.setInterval(tickRealtimeLeague, 1000)
// 杯赛签表的直播状态（开球/准备中/可观看）会随服务器时间变化，保持轻量轮询。
window.setInterval(() => {
  if (ui.bootGate || ui.screen !== 'cups') return
  ensureSpectateList()
}, 4000)
let pollCloseRefreshedId = ''
// 竞拍倒计时每秒走，不用整页重绘。
window.setInterval(() => {
  if (ui.bootGate) return
  // 联机待办只在服务器持有估计值，到期后自动拉取一次；失败后限频，仍可手动刷新。
  const at = serverNow()
  if (ui.screen === 'events' && isSeasonEventModeEnabled('classic', game.season.index) && !ui.completing && shouldPollClassicView()) {
    void fetchClassicView().catch(() => {}).finally(() => { if (ui.screen === 'events') render() })
  }
  if (ui.screen === 'events' && (isSeasonEventModeEnabled('pitch_cards', game.season.index) || ui.pitchCardsPracticeOpen) && !ui.completing && shouldPollPitchCardsLeaderboard()) {
    void refreshPitchCardsLeaderboard().catch(() => {}).finally(() => { if (ui.screen === 'events') render() })
  }
  if ((ui.screen === 'events' || ui.screen === 'home') && isSeasonEventModeEnabled('match_prediction', game.season.index) && !ui.completing && shouldRefreshPredictions(at)) {
    refreshPredictionsAsync(() => { if (ui.screen === 'events' || ui.screen === 'home') render() })
  }
  if (isOnlineMode() && !scoutRefreshPending && !cardActionPending && !trainingStartPending && at - lastScoutRefreshAttempt >= 30_000 &&
      ((game.scoutReports ?? []).some(report => report.readyAt <= at && !report.estimatedAttrs) ||
       (game.scoutExpeditions ?? []).some(exp => exp.readyAt <= at && !exp.candidates))) {
    lastScoutRefreshAttempt = at
    // 只合并报告的后台读取不能冻结青训或其它页面。
    scoutRefreshPending = true
    void refreshGameOnline(() => game).catch(() => { /* 可通过报告面板手动重试 */ }).finally(() => { scoutRefreshPending = false })
  }
  for (const scoutClock of document.querySelectorAll<HTMLElement>('[data-youth-scout-due]')) {
    const left = Number(scoutClock.dataset.youthScoutDue) - (isOnlineMode() ? at : Date.now())
    scoutClock.textContent = left <= 0 ? '报告整理中' : left < 60_000 ? countdownText(left) : shortCountdown(left)
    const progress = scoutClock.closest('.s7-scout-route')?.querySelector('progress')
    if (progress) progress.value = progress.max - left
    if (left <= 0 && offlineProgressAllowed() && settleYouth(game, Date.now())) {
      persist()
      render()
    }
  }
  for (const element of document.querySelectorAll<HTMLElement>('[data-countdown-end]')) {
    const clock = element.closest('[data-peak-reset-at], [data-legend-reset-at], [data-radar-cooldown]') && !isOnlineMode() ? Date.now() : serverNow()
    const left = Number(element.dataset.countdownEnd) - clock
    const radar = element.closest<HTMLElement>('[data-radar-cooldown]')
    if (radar && left <= 0) { radar.replaceWith(document.createTextNode('—')); continue }
    element.textContent = countdownText(left)
    element.classList.toggle('urgent', left < 60_000)
  }
  for (const element of document.querySelectorAll<HTMLElement>('[data-poll-countdown-end]')) {
    const left = Number(element.dataset.pollCountdownEnd) - serverNow()
    if (left <= 0) {
      if (onlineState.poll && !onlineState.poll.resultsVisible && pollCloseRefreshedId !== onlineState.poll.pollId) {
        pollCloseRefreshedId = onlineState.poll.pollId
        void refreshPollOnline().catch(() => {}).finally(() => render())
      } else {
        render()
      }
      break
    }
    element.textContent = `剩余 ${formatPollCountdown(left)}`
  }
  for (const element of document.querySelectorAll<HTMLElement>('[data-restart-countdown]')) {
    const left = Number(element.dataset.restartCountdown) - serverNow()
    if (left <= 0) {
      element.textContent = '0 秒（正在重启…）'
    } else {
      element.textContent = `${Math.ceil(left / 1000)} 秒`
    }
  }
  const pveReset = document.querySelector<HTMLElement>('[data-peak-reset-at], [data-legend-reset-at]')
  const pveResetAt = Number(pveReset?.dataset.peakResetAt ?? pveReset?.dataset.legendResetAt)
  if (ui.screen === 'challenge' && pveReset && Number.isFinite(pveResetAt) && pveResetAt <= (isOnlineMode() ? serverNow() : Date.now())) render()
}, 1000)
window.setInterval(autoAdvanceSeason, 30_000)
window.setInterval(() => {
  if (ui.screen === 'match' || ui.screen === 'spectate' || (ui.screen === 'review' && replay2d.playing)) return
  render()
}, 30_000)
window.setInterval(() => { if (ui.screen === 'world' || ui.screen === 'cups') void refreshPublicWorld() }, 120_000)
installTooltips()
render()
bootOnline()
