import type { PublicClubCosmetics } from '../../club-cosmetics.ts'
import type { SkillBookId, TierId } from '../../types.ts'

export type PitchCardZone = 0 | 1 | 2 // left, center, right
export type PitchCardSide = 0 | 1 // 0 = 玩家, 1 = 异步幽灵对手
export type PitchCardType = 'player' | 'action' | 'shout'
export type PitchCardPos = 'GK' | 'DEF' | 'MID' | 'FWD'
export type PitchCardRarity = 'common' | 'rare' | 'epic' // 白 / 蓝 / 紫
export type PitchCardCoachStyle = 'high_press' | 'park_bus' | 'balanced'
export type PitchCardTier = 'D' | 'C' | 'B' | 'A' | 'S'

export type PitchCardId =
  // GK (1 base + 12 collectible)
  | 'gk_base'
  | 'gk_steady' | 'gk_academy_pro' | 'gk_tall' | 'gk_reflex' | 'gk_veteran' | 'gk_vocal'
  | 'gk_sweeper' | 'gk_spider' | 'gk_cat' | 'gk_giant'
  | 'gk_god' | 'gk_octopus'
  // DEF (27 collectible)
  | 'def_rookie' | 'def_fullback' | 'def_marker' | 'def_wingback' | 'def_bouncer'
  | 'def_stopper' | 'def_ballplay' | 'def_cover' | 'def_slide' | 'def_tower_cb'
  | 'def_veteran_cb' | 'def_leftback' | 'def_rightback' | 'def_utility'
  | 'def_sweeper' | 'def_wall' | 'def_turbo_wb' | 'def_interceptor' | 'def_captain_cb'
  | 'def_regista_cb' | 'def_fortress' | 'def_overlap_rb' | 'def_shadow'
  | 'def_kaiser' | 'def_titan' | 'def_wing_god' | 'def_emperor'
  // MID (27 collectible)
  | 'mid_runner' | 'mid_anchor' | 'mid_press' | 'mid_shuttle' | 'mid_energetic'
  | 'mid_passer' | 'mid_holding' | 'mid_wide' | 'mid_shooter' | 'mid_med'
  | 'mid_spark' | 'mid_engine' | 'mid_iron_dm' | 'mid_cam_rookie'
  | 'mid_b2b' | 'mid_cannon' | 'mid_destroyer' | 'mid_tempo' | 'mid_dynamo'
  | 'mid_playmaker' | 'mid_mezzala' | 'mid_howitzer' | 'mid_general'
  | 'mid_maestro' | 'mid_architect' | 'mid_vortex' | 'mid_artillery'
  // FWD (27 collectible)
  | 'fwd_youth' | 'fwd_poacher' | 'fwd_sprinter' | 'fwd_fox' | 'fwd_press_st'
  | 'fwd_target' | 'fwd_wing_sub' | 'fwd_finisher' | 'fwd_header_st' | 'fwd_false9'
  | 'fwd_joker' | 'fwd_heavy_st' | 'fwd_veteran_9' | 'fwd_inside'
  | 'fwd_winger' | 'fwd_dribbler' | 'fwd_sniper' | 'fwd_aerial' | 'fwd_shadow_st'
  | 'fwd_hawk' | 'fwd_cannon_st' | 'fwd_blade' | 'fwd_complete'
  | 'fwd_tower' | 'fwd_phenom' | 'fwd_goat' | 'fwd_golden_boot'
  // Action (18 collectible)
  | 'act_onetwo' | 'act_lowshot' | 'act_tackle' | 'act_overlap'
  | 'act_volley' | 'act_intercept' | 'act_longball' | 'act_outside_shot'
  | 'act_through' | 'act_cross' | 'act_counter_long' | 'act_press_trap'
  | 'act_tiki_taka' | 'act_curler'
  | 'act_longshot' | 'act_bicycle' | 'act_god_pass' | 'act_trivela'
  // Shout (9 collectible)
  | 'sh_encourage' | 'sh_rest' | 'sh_push' | 'sh_regroup'
  | 'sh_fireup' | 'sh_tactical_pause' | 'sh_all_out'
  | 'sh_berate' | 'sh_miracle_night'

export type LaneEffect = 'solid' | 'wing' | 'center' | 'team' | 'rally' | 'press' | 'shield' | 'solo' | 'draw'

export interface PitchCardDef {
  id: PitchCardId
  name: string
  type: PitchCardType
  rarity: PitchCardRarity
  cost: number
  collectible?: boolean
  isLegend?: boolean
  pos?: PitchCardPos
  power: number
  effect: LaneEffect
  desc: string
}

export interface LanePlay {
  cardId: PitchCardId
  zone: PitchCardZone
}

export interface PitchCardSideState {
  ownerName: string
  deckName: string
  coachStyle: PitchCardCoachStyle
  deck: PitchCardId[]
  hand: PitchCardId[]
  zones: [PitchCardId[], PitchCardId[], PitchCardId[]]
  score: number
  ap: number
}

export type PitchCardWinReason = 'lanes' | 'total' | 'draw' | 'forfeit'

export interface PitchCardMatchState {
  version: 3
  matchId: string
  mode: 'ranked' | 'practice'
  seed: number
  round: number
  settled?: boolean
  ended: boolean
  winner?: PitchCardSide
  winReason?: PitchCardWinReason
  opponentGhostId: string
  /** 匹配到的对手天梯分（用于界面展示）。 */
  opponentMmr?: number
  /** 对手是否来自全服真人玩家的防守牌组（false 表示名帅幽灵）。 */
  opponentIsHuman?: boolean
  sides: [PitchCardSideState, PitchCardSideState]
  pending: (LanePlay & { handIndex: number })[]
  reveals: [LanePlay[], LanePlay[]][]
}

export type PitchCardMove = (
  | { type: 'play_card'; handIndex: number; zone: PitchCardZone }
  | { type: 'undo' }
  | { type: 'end_turn' }
) & { matchId: string; round: number; pendingCount: number }

export interface PitchCardGhostSnapshot {
  id: string
  ownerName: string
  clubColor?: string
  deckName: string
  coachStyle: PitchCardCoachStyle
  mmr: number
  cards: PitchCardId[]
  isPreset?: boolean
  defenseWins?: number
  defenseLosses?: number
  updatedAt?: number
}

export interface PitchCardDefenseReport {
  wins: number
  losses: number
  recentLogs: { at: number; challengerName: string; won: boolean; scoreText: string }[]
}

export interface PitchCardPackPull {
  cardId: PitchCardId
  rarity: PitchCardRarity
  isNew: boolean
  /** 超过携带上限时自动分解获得的牌尘。 */
  dustGained: number
}

export interface PitchCardLadderState {
  version: 1
  deckName: string
  coachStyle: PitchCardCoachStyle
  deck: PitchCardId[]
  /** 玩家已解锁的卡牌收藏（白/蓝/紫同名上限均为 2 张）。 */
  collection: Partial<Record<PitchCardId, number>>
  /** 剩余未开启卡包（每包 5 张，单张紫卡概率 5%）。 */
  packs: number
  /** 溢出重复卡转化而来的牌尘，可用于定向合成。 */
  dust: number
  packsOpened: number
  dailyPackDay?: number
  matchPackDay?: number
  matchPacksToday?: number
  practicePackDay?: number
  practicePacksToday?: number
  lastPackPulls?: PitchCardPackPull[]
  mmr: number
  peakMmr: number
  wins: number
  losses: number
  streak: number
  rankedGames: number
  practiceGames: number
  recentOpponentIds: string[]
  rewardedTier?: PitchCardTier
  coinsClaimed: number
  shopPointsClaimed: number
  bookChosen?: SkillBookId
  bookFallbackClaimed?: boolean
  defenseReport: PitchCardDefenseReport
  activeMatch?: PitchCardMatchState
  lastSummary?: {
    mode: 'ranked' | 'practice'
    won: boolean
    reason: PitchCardWinReason
    scoreMe: number
    scoreOpp: number
    rounds: number
    mmrDelta: number
    packsAwarded: number
    opponentName: string
    opponentDeckName: string
    opponentMmr?: number
    opponentIsHuman?: boolean
    at: number
  }
}

export interface PitchCardLeaderboardEntry {
  rank: number
  accountId: string
  clubId?: string
  clubName: string
  clubColor?: string
  cosmetics?: PublicClubCosmetics
  clubTier?: TierId
  mmr: number
  peakMmr: number
  rankLabel: string
  ladderTier?: PitchCardTier
  wins: number
  losses: number
  rankedGames: number
  streak: number
  defenseWins: number
  defenseLosses: number
  deckName?: string
  coachStyle?: PitchCardCoachStyle
  isSelf?: boolean
  aiTakeover?: boolean
}

export interface PitchCardLeaderboardView {
  seasonIndex: number
  totalPlayers: number
  activePlayers: number
  myRank: number | null
  updatedAt: number
  entries: PitchCardLeaderboardEntry[]
}
