/**
 * Bilibili Toy 纯单机版客户端联机兼容层（零网络请求、零外部 API 调用）。
 * 所有联机状态恒为 offline，isOnlineMode() 恒为 false，serverNow() 直接返回本地时间。
 */
import type { PublicClubCosmetics, ClubCosmeticsChange } from './game/club-cosmetics.ts'
import type { AchievementClaimResult } from './game/achievements.ts'
import type { PeakBreakthroughResult } from './game/peak-milestones.ts'
import type { Auction, AuctionResult } from './game/auction.ts'
import type { DailyBestXISet } from './game/types.ts'
import type { ScoutExpeditionPosition, ScoutLevel, ScoutSource } from './game/scouting.ts'
import type { PollClientView, SchedulePollOptionId } from './game/poll.ts'
import type { PlayerCareerResponse } from './game/player-performance.ts'
import type {
  AITeam,
  AttrKey,
  Attributes,
  BoardAmbition,
  BoardFocus,
  ConferenceId,
  DetailedPosition,
  FacilityId,
  Fixture,
  GameState,
  MatchRecord,
  Player,
  PlayerTransferStatus,
  PositionFacilityId,
  PublicClubHallOfFame,
  SeasonTableRow,
  StructuredOffer,
  TierId,
} from './game/types.ts'
import type { TraceWindowMeta } from './game/pes/trace.ts'
import type { SpectateDanmaku, SpectateInfoResponse, SpectateListResponse, SpectateStateResponse } from './game/spectate.ts'
import type { ReleaseAssessment } from './game/transfer-rules.ts'
import type { NegotiationDemands } from './game/negotiation.ts'
import type { PendingTrainingSettlement } from './game/training-checkpoint.ts'
import type { AgentAvailabilityIntel, ClubEnquiryIntel } from './game/transfer-negotiation.ts'
import type { BatchUnfinishedTraining } from './game/batch-training.ts'
import type { ClassicCupAction, ClassicCupView } from './game/events/classic-cup.ts'
import type { SeasonEventActionBody, SeasonEventActionResult } from './game/events/season-events.ts'
import type { StyleImprintId } from './game/style-imprint.ts'
import type { ShirtNumberChange } from './game/shirt-numbers.ts'
import type { YouthAction } from './game/youth-actions.ts'
import type { TourRequest } from './game/tours.ts'

export type ClubCoachKind = 'human' | 'takeover'
export type ClubCoaches = Record<string, ClubCoachKind>
export type OnlineUser = { id: string; username: string }
export type OnlineStatus = 'offline' | 'connecting' | 'online'
export type RestartNotice = { restartAt: number; reason: string; issuedAt: number }

export const onlineState: {
  status: OnlineStatus
  user: OnlineUser | null
  revision: number
  connected: boolean
  error: string
  lastSync: number
  clubCoaches: ClubCoaches | null
  restartNotice: RestartNotice | null
  poll: PollClientView | null
  updateAvailable: boolean
  serverBuildToken: string | null
} = {
  status: 'offline',
  user: null,
  revision: 0,
  connected: false,
  error: '',
  lastSync: 0,
  clubCoaches: null,
  restartNotice: null,
  poll: null,
  updateAvailable: false,
  serverBuildToken: null,
}

export type WorldPublicPlayer = Pick<
  Player,
  'styleImprint' | 'youthOrigin' | 'retiringSeason' | 'loan' | 'id' | 'name' | 'enName' | 'country' | 'era' | 'age' | 'foot' | 'height' | 'positions' | 'detailedPositions' | 'traitId' | 'skills' | 'skillTiers'
> & {
  primaryDetailedPosition?: DetailedPosition
  attrs: Partial<Attributes>
  ca: number
  baseCa?: number
  contract?: { expiresSeason?: number; releaseClause?: number; relegationReleaseClause?: number }
}

export type AITransferOffer = {
  teamId: string
  teamName: string
  player: WorldPublicPlayer
  asking: number | null
  terms: ReleaseAssessment
  blocked: string | null
  swapOnly?: boolean
  demands: NegotiationDemands
  wage?: number
}

export const aiTransferMarket: { offers: AITransferOffer[]; loading: boolean; loaded: boolean; error: string } = {
  offers: [],
  loading: false,
  loaded: false,
  error: '',
}

export type WorldPublicClub = PublicClubCosmetics & Pick<AITeam, 'id' | 'name' | 'color' | 'formationId'> & {
  rosterDeferred?: true
  tier: TierId
  conference?: ConferenceId
  managed?: boolean
  aiTakeover?: boolean
  rating?: number
  players: WorldPublicPlayer[]
  facilities?: Partial<Record<FacilityId, number>>
  aiAchievements?: string[]
  hallOfFame?: PublicClubHallOfFame
}

export type WorldPublicSnapshot = {
  seasonIndex: number
  ownClubId: string | null
  clubs: WorldPublicClub[]
  divisions: { id: string; tier?: TierId; conference?: ConferenceId; round: number; table: SeasonTableRow[]; fixtures: Fixture[] }[]
  dailyBestXI?: DailyBestXISet
}

export const publicWorld: WorldPublicSnapshot | null = null

export const marketState = {
  pool: [] as Player[],
  auctions: [] as Auction[],
  log: [] as AuctionResult[],
  version: 0,
  serverOffset: 0,
}

export class OnlineUncertainError extends Error {}
export class TrainingSettlementClosedError extends Error {}
export type TrainingSettlementResult = { cardId: string; recycled: boolean; points: number; ca?: number }

const OFFLINE_ERROR = '当前为单机版，不支持联机功能。'
const rejectOffline = <T = never>(): Promise<T> => Promise.reject(new Error(OFFLINE_ERROR))

export function isOnlineMode(): boolean { return false }
export function serverNow(): number { return Date.now() }
export function onlineKickoffPending(_game: GameState): boolean { return false }
export function hasPendingOnlineSave(): boolean { return false }
export function isBatchRetryableOnlineError(_error: unknown): boolean { return false }
export function publicCosmeticsFor(_id: string): PublicClubCosmetics | undefined { return undefined }
export function loadedPublicClub(_id: string, _season: number): WorldPublicClub | undefined { return undefined }
export function cachedPlayerCareer(_playerId: string): PlayerCareerResponse | null { return null }
export function clearPendingBatchTraining(): void {}
export function applyLoadedMatchRecords(_game: GameState): void {}
export function applyLoadedCupSeason(_game: GameState): void {}
export async function flushOnlineNow(): Promise<void> {}
export async function refreshPublicWorld(): Promise<void> {}
export async function refreshPublicClub(_id: string): Promise<void> {}
export async function refreshAITransferMarket(): Promise<void> {}
export async function refreshGameOnline(_currentGame: () => GameState): Promise<boolean> { return false }
export async function refreshMatchSnapshotOnline(): Promise<void> {}
export async function refreshPollOnline(): Promise<PollClientView | null> { return null }
export async function fetchPlayerCareerOnline(_playerId: string, _force = false): Promise<PlayerCareerResponse | null> { return null }
export async function prepareBatchTrainingOnline(): Promise<void> {}
export async function unsubscribeSpectate(_matchId: string): Promise<void> {}
export async function loadCupSeasonOnline(_season: number): Promise<void> {}

export async function fetchFriendlyTeam(_clubId: string): Promise<{ team: AITeam } | { error: string }> {
  return { error: OFFLINE_ERROR }
}
export async function fetchMatchReplay(_matchId: string): Promise<{ engineState: unknown; homeAway: 'home' | 'away'; durationSeconds: number; playbackSeconds?: number; liveTraceRev?: string }> {
  return rejectOffline()
}
export async function fetchLiveTraceMeta(_matchId: string, _full = false, _spectate = false): Promise<TraceWindowMeta> {
  return rejectOffline()
}
export async function fetchLiveTraceChunk(
  _matchId: string,
  _chunkIndex: number,
  _rev?: string,
  _spectate = false,
): Promise<{ status: 'ok'; bytes: Uint8Array; rev?: string } | { status: 'stale'; rev?: string }> {
  return rejectOffline()
}
export async function fetchSpectateList(): Promise<SpectateListResponse> {
  return { broadcasts: [], serverTime: Date.now() }
}
export async function fetchSpectateInfo(_matchId: string): Promise<SpectateInfoResponse> {
  return rejectOffline()
}
export async function fetchSpectateState(_matchId: string, _options?: Record<string, unknown>): Promise<SpectateStateResponse> {
  return rejectOffline()
}
export async function subscribeSpectate(_matchId: string): Promise<{ ok: true; status: string; messages: SpectateDanmaku[]; serverTime: number }> {
  return rejectOffline()
}
export async function sendSpectateDanmaku(_matchId: string, _text: string): Promise<{ ok: true; message: SpectateDanmaku; messages: SpectateDanmaku[]; serverTime: number }> {
  return rejectOffline()
}
export async function loadMatchRecordOnline(_id: string): Promise<MatchRecord> {
  return rejectOffline()
}
export async function submitPollVoteOnline(_pollId: string, _optionId: SchedulePollOptionId, _comment: string): Promise<{ updated: boolean; poll: PollClientView | null }> {
  return rejectOffline()
}
export async function bidOnline(_playerId: string, _amount: number): Promise<void> {
  return rejectOffline()
}
export async function proxyBidOnline(_playerId: string, _maxBid: number): Promise<{ type: 'market'; auctions: Auction[]; log: AuctionResult[]; version: number; serverTime: number; proxyAutoOutbid?: boolean }> {
  return rejectOffline()
}
export async function listPlayerOnMarketOnline(_playerId: string, _askingPrice?: number): Promise<{ ok: boolean; error?: string; auction?: Auction }> {
  return rejectOffline()
}
export async function cancelPlayerListingOnline(_playerId: string): Promise<{ ok: boolean; error?: string }> {
  return rejectOffline()
}
export async function directSignOnline(_playerId: string): Promise<GameState> { return rejectOffline() }
export async function leagueActionOnline(_body: Record<string, unknown>): Promise<GameState> { return rejectOffline() }
export async function startPeakOnline(_stage: number): Promise<GameState> { return rejectOffline() }
export async function claimPeakRewardOnline(_templateId: string): Promise<GameState> { return rejectOffline() }
export async function startLegendOnline(_legendId: string): Promise<GameState> { return rejectOffline() }
export async function renameClubOnline(_name: string): Promise<GameState> { return rejectOffline() }
export async function buyFromAIClubOnline(_body: { teamId: string; playerId: string; offer: number; goal: string; role: string }): Promise<GameState> { return rejectOffline() }
export async function respondOfferOnline(_offerId: string, _accept: boolean, _markNotForSale = false): Promise<GameState> { return rejectOffline() }
export async function setPlayerNotForSaleOnline(_playerId: string, _notForSale: boolean): Promise<GameState> { return rejectOffline() }
export async function setPlayerAutoRenewOnline(_playerId: string, _autoRenew: boolean): Promise<GameState> { return rejectOffline() }
export async function setFfpRegistrationOnline(_registeredIds: string[]): Promise<GameState> { return rejectOffline() }
export async function executeFfpComplianceResetOnline(_playerIds?: string[]): Promise<GameState> { return rejectOffline() }
export async function autoOptimizeFfpCardsOnline(_targetLimit?: number): Promise<GameState> { return rejectOffline() }
export async function payFfpTaxArrearsOnline(): Promise<GameState> { return rejectOffline() }
export async function requestExtraBudgetOnline(): Promise<GameState> { return rejectOffline() }
export async function fetchTransferIntelOnline(_teamId: string, _playerId: string): Promise<{ clubIntel: ClubEnquiryIntel; agentIntel: AgentAvailabilityIntel }> { return rejectOffline() }
export async function negotiateTransferOnline(_body: Record<string, unknown>, _onResult?: (res: unknown) => void): Promise<GameState> { return rejectOffline() }
export async function triggerReleaseClauseOnline(_teamId: string, _playerId: string, _onResult?: (res: unknown) => void): Promise<GameState> { return rejectOffline() }
export async function signBosmanOnline(_teamId: string, _playerId: string, _onResult?: (res: unknown) => void): Promise<GameState> { return rejectOffline() }
export async function offerPlayerOutOnline(_body: { playerId: string; askingPrice?: number; quickClear?: boolean }, _onResult?: (res: unknown) => void): Promise<GameState> { return rejectOffline() }
export async function offerBidwarOnline(_offerId: string, _onResult?: (res: unknown) => void): Promise<GameState> { return rejectOffline() }
export async function counterOfferOnline(_offerId: string, _structured: StructuredOffer, _onResult?: (res: unknown) => void): Promise<GameState> { return rejectOffline() }
export async function setTransferStatusOnline(_body: { playerId: string; status: PlayerTransferStatus; askingPrice?: number; autoRejectBelow?: number }): Promise<GameState> { return rejectOffline() }
export async function resolveOfficeDialogOnline(_choice: 'renew' | 'set-asking' | 'hard-reject', _askingPrice?: number): Promise<GameState> { return rejectOffline() }
export async function resolveSatisfactionDialogueOnline(_body: Record<string, unknown>): Promise<GameState> { return rejectOffline() }
export async function loanActionOnline(_body: Record<string, unknown>): Promise<GameState> { return rejectOffline() }
export async function setPlayerDisplayPositionOnline(_playerId: string, _position: DetailedPosition | null): Promise<GameState> { return rejectOffline() }
export async function recycleCardsOnline(_cardIds: string[], _baseRevision: number): Promise<GameState> { return rejectOffline() }
export async function autoRecycleCardsOnline(_cardIds: string[]): Promise<GameState> { return rejectOffline() }
export async function setCardRecycleLockOnline(_cardId: string, _locked: boolean): Promise<GameState> { return rejectOffline() }
export async function renameCardOnline(_cardId: string, _name: string): Promise<GameState> { return rejectOffline() }
export async function startScoutingOnline(_playerId: string, _source: ScoutSource, _level: ScoutLevel, _clubId?: string): Promise<GameState> { return rejectOffline() }
export async function deleteScoutingOnline(_reportId: string): Promise<GameState> { return rejectOffline() }
export async function startScoutExpeditionOnline(_position: ScoutExpeditionPosition, _level: ScoutLevel): Promise<GameState> { return rejectOffline() }
export async function launchScoutExpeditionAuctionOnline(_expeditionId: string, _playerId: string, _amount?: number): Promise<GameState> { return rejectOffline() }
export async function deleteScoutExpeditionOnline(_expeditionId: string): Promise<GameState> { return rejectOffline() }
export async function selectStyleImprintOnline(_playerId: string, _id: StyleImprintId): Promise<GameState> { return rejectOffline() }
export async function setShirtNumbersOnline(_numbers: ShirtNumberChange[]): Promise<GameState> { return rejectOffline() }
export async function inductHallOfFameOnline(_playerId: string, _tribute?: string): Promise<GameState> { return rejectOffline() }
export async function retireShirtNumberOnline(_playerId: string, _number?: number, _note?: string): Promise<GameState> { return rejectOffline() }
export async function unretireShirtNumberOnline(_number: number): Promise<GameState> { return rejectOffline() }
export async function youthActionOnline(_body: YouthAction): Promise<GameState> { return rejectOffline() }
export async function classicCupOnline(_action?: ClassicCupAction): Promise<ClassicCupView> { return rejectOffline() }
export async function seasonEventActionOnline(_body: SeasonEventActionBody, _onOutcome?: (outcome: SeasonEventActionResult) => void): Promise<GameState> { return rejectOffline() }
export async function startTrainingOnline(_playerId: string, _bookKeys: string[], _points: number): Promise<GameState> { return rejectOffline() }
export async function cancelBatchUnfinishedOnline(_sessions: BatchUnfinishedTraining[], _baseRevision: number): Promise<GameState> { return rejectOffline() }
export async function startBatchTrainingRoundOnline(_playerId: string, _bookKeys: string[], _points: number, _canStart: () => boolean): Promise<'started' | 'resumed'> { return rejectOffline() }
export async function settleBatchTrainingRoundOnline(_pending: PendingTrainingSettlement): Promise<TrainingSettlementResult> { return rejectOffline() }
export async function buyShopBookOnline(_skillId: string): Promise<GameState> { return rejectOffline() }
export async function buyShopItemOnline(_itemId: string): Promise<GameState> { return rejectOffline() }
export async function useAttrBreakthroughBookOnline(_playerId: string, _attr: AttrKey): Promise<Extract<PeakBreakthroughResult, { ok: true }>> { return rejectOffline() }
export async function healMinorInjuryOnline(_playerId: string): Promise<GameState> { return rejectOffline() }
export async function useProMedicalTeamOnline(_playerId: string): Promise<GameState> { return rejectOffline() }
export async function equipClubCosmeticsOnline(_changes: ClubCosmeticsChange): Promise<GameState> { return rejectOffline() }
export async function claimAchievementOnline(_id?: string): Promise<Extract<AchievementClaimResult, { ok: true }>> { return rejectOffline() }
export async function chooseBoardAmbitionOnline(_ambition: BoardAmbition, _options?: { scope?: 'offseason' | 'current'; tier?: TierId; focus?: BoardFocus; lock?: boolean }): Promise<GameState> { return rejectOffline() }
export async function chooseBoardFocusOnline(_focus: BoardFocus, _options?: Record<string, unknown>): Promise<GameState> { return rejectOffline() }
export async function adjustBoardBudgetOnline(_transferDelta: number): Promise<GameState> { return rejectOffline() }
export async function upgradeFacilityOnline(_facilityId: FacilityId): Promise<GameState> { return rejectOffline() }
export async function upgradePositionWingOnline(_wing: PositionFacilityId): Promise<GameState> { return rejectOffline() }
export async function nextWorldSeasonOnline(): Promise<GameState> { return rejectOffline() }
export async function submitTourOnline(_action: TourRequest): Promise<GameState> { return rejectOffline() }
