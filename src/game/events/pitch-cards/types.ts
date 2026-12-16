import type { SkillBookId } from '../../types.ts'

export type PitchCardZone = 0 | 1 | 2 // 0 = 玩家(P0)后场, 1 = 中场, 2 = 对手(P1)后场
export type PitchCardSide = 0 | 1 // 0 = 玩家, 1 = 异步幽灵对手
export type PitchCardType = 'player' | 'action' | 'shout'
export type PitchCardPos = 'GK' | 'DEF' | 'MID' | 'FWD'
export type PitchCardRarity = 'common' | 'rare' | 'epic' // 白 / 蓝 / 紫
export type PitchCardCoachStyle = 'high_press' | 'park_bus' | 'balanced'
export type PitchCardTier = 'D' | 'C' | 'B' | 'A' | 'S'

export type PitchCardId =
  | 'gk_base'
  | 'gk_steady'
  | 'gk_sweeper'
  | 'gk_god'
  | 'def_rookie'
  | 'def_fullback'
  | 'def_sweeper'
  | 'def_wall'
  | 'def_kaiser'
  | 'mid_runner'
  | 'mid_anchor'
  | 'mid_b2b'
  | 'mid_cannon'
  | 'mid_maestro'
  | 'fwd_youth'
  | 'fwd_poacher'
  | 'fwd_winger'
  | 'fwd_tower'
  | 'fwd_phenom'
  | 'act_onetwo'
  | 'act_lowshot'
  | 'act_tackle'
  | 'act_through'
  | 'act_cross'
  | 'act_counter_long'
  | 'act_longshot'
  | 'act_bicycle'
  | 'sh_encourage'
  | 'sh_rest'
  | 'sh_fireup'
  | 'sh_berate'

export interface PitchCardDef {
  id: PitchCardId
  name: string
  type: PitchCardType
  rarity: PitchCardRarity
  cost: number
  /** 紫卡（epic）王牌标记；白/蓝/紫同名携带与收藏上限均为 2 张。 */
  isLegend?: boolean
  /** 不可放入 20 张主卡组（如初始 0 费青训门将）。 */
  collectible?: boolean
  pos?: PitchCardPos
  /** 外场球员统一战力（同时用于推进、逼抢与射门）。 */
  power?: number
  /** 门将扑救值。 */
  save?: number
  /** 外场球员体能豆（参与行动或门线协防扣 1，归 0 下场休息）。 */
  stamina?: number
  tags?: readonly string[]
  desc: string
}

export interface PitchCardBoardPlayer {
  uid: number
  cardId: PitchCardId
  stamina: number
  maxStamina: number
  enteredTurn: number
}

export interface PitchCardLogEntry {
  round: number
  side: PitchCardSide
  kind: 'turn' | 'play' | 'goal' | 'shout' | 'warn' | 'end'
  text: string
}

export interface PitchCardSideState {
  side: PitchCardSide
  ownerName: string
  deckName: string
  coachStyle: PitchCardCoachStyle
  deck: PitchCardId[]
  hand: PitchCardId[]
  discard: PitchCardId[]
  gkId: PitchCardId
  zones: [PitchCardBoardPlayer[], PitchCardBoardPlayer[], PitchCardBoardPlayer[]]
  score: number
  ap: number
  maxAp: number
  /** 本回合全队推进、逼抢与射门加成（来自教练喊话）。 */
  turnPowerBonus: number
  usedBaseAdv: boolean
  usedBaseShot: boolean
  usedBaseSteal: boolean
}

export type PitchCardWinReason = 'goals_2' | 'deck_out' | 'turn_limit_score' | 'sudden_death' | 'forfeit'

export interface PitchCardMatchState {
  version: 2
  matchId: string
  mode: 'ranked' | 'practice'
  seed: number
  rngState: number
  uidSeq: number
  round: number
  firstSide: PitchCardSide
  activeSide: PitchCardSide
  ballZone: PitchCardZone
  ballOwner: PitchCardSide
  ended: boolean
  winner?: PitchCardSide
  winReason?: PitchCardWinReason
  opponentGhostId: string
  sides: [PitchCardSideState, PitchCardSideState]
  logs: PitchCardLogEntry[]
  lastGoalEvent?: {
    seq: number
    scorerSide: PitchCardSide
    scorerName: string
    power: number
    defense: number
    scoreHome: number
    scoreAway: number
  }
}

export type PitchCardMove =
  | {
      type: 'play_card'
      handIndex: number
      zone?: PitchCardZone
      subVictimZone?: PitchCardZone
      subVictimUid?: number
    }
  | { type: 'base_advance' }
  | { type: 'base_shot' }
  | { type: 'base_steal' }
  | { type: 'end_turn' }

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
  /** 剩余未开启卡包（每包 1 张，紫卡概率 5%）。 */
  packs: number
  /** 溢出重复卡转化而来的牌尘，可用于定向合成。 */
  dust: number
  packsOpened: number
  dailyPackDay?: number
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
    at: number
  }
}
