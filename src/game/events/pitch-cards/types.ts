import type { SkillBookId } from '../../types.ts'

export type PitchCardZone = 0 | 1 | 2 // 0 = 玩家(P0)后场, 1 = 中场, 2 = 对手(P1)后场
export type PitchCardSide = 0 | 1 // 0 = 玩家, 1 = 异步幽灵对手
export type PitchCardType = 'player' | 'action' | 'trap' | 'shout'
export type PitchCardPos = 'GK' | 'DEF' | 'MID' | 'FWD'
export type PitchCardCoachStyle = 'high_press' | 'park_bus' | 'balanced'
export type PitchCardTier = 'D' | 'C' | 'B' | 'A' | 'S'

export type PitchCardId =
  | 'gk_base'
  | 'gk_steady'
  | 'gk_god'
  | 'gk_sweeper'
  | 'def_sweeper'
  | 'def_wall'
  | 'def_fullback'
  | 'def_ballplay'
  | 'mid_tempo'
  | 'mid_b2b'
  | 'mid_cannon'
  | 'mid_destroyer'
  | 'fwd_tower'
  | 'fwd_winger'
  | 'fwd_poacher'
  | 'fwd_dribbler'
  | 'act_through'
  | 'act_cross'
  | 'act_longshot'
  | 'act_rainbow'
  | 'act_lowshot'
  | 'act_onetwo'
  | 'act_tackle'
  | 'act_press_steal'
  | 'act_counter_long'
  | 'act_sub_rush'
  | 'act_rotate'
  | 'trap_save'
  | 'trap_offside'
  | 'trap_wall'
  | 'sh_encourage'
  | 'sh_fireup'
  | 'sh_berate'
  | 'sh_focus'
  | 'sh_calm'
  | 'sh_nopressure'

export interface PitchCardDef {
  id: PitchCardId
  name: string
  type: PitchCardType
  cost: number
  /** 传奇/王牌卡同名上限 1 张；普通卡上限 2 张。 */
  isLegend?: boolean
  /** 不可放入 24 张主卡组（如初始 0 费青训门将）。 */
  collectible?: boolean
  pos?: PitchCardPos
  atk?: number
  def?: number
  shoot?: number
  save?: number
  /** 后卫在己方后场提供的独立门线协防值。 */
  blockBonus?: number
  stamina?: number
  tags?: readonly string[]
  desc: string
}

export interface PitchCardBoardPlayer {
  uid: number
  cardId: PitchCardId
  stamina: number
  maxStamina: number
  yellowCard: boolean
  enteredTurn: number
}

export interface PitchCardLogEntry {
  round: number
  side: PitchCardSide
  kind: 'turn' | 'play' | 'goal' | 'trap' | 'shout' | 'warn' | 'end'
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
  trapId: PitchCardId | null
  score: number
  ap: number
  maxAp: number
  coinAvailable: boolean
  turnAtkBonus: number
  turnShotBonus: number
  singleShotBonus: number
  focusUntilRound: number
  actionDiscount: number
  fireUpZone: PitchCardZone | null
  usedAdvanceDraw: boolean
  strippedUid: number | null
  usedBaseAdv: boolean
  usedBaseShot: boolean
  usedBaseSteal: boolean
  usedDiscardAp: boolean
}

export type PitchCardWinReason = 'goals_3' | 'deck_out' | 'turn_limit_score' | 'sudden_death' | 'forfeit'

export interface PitchCardMatchState {
  version: 1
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
  rebound: boolean
  ended: boolean
  winner?: PitchCardSide
  winReason?: PitchCardWinReason
  opponentGhostId: string
  sides: [PitchCardSideState, PitchCardSideState]
  logs: PitchCardLogEntry[]
  /** 最近一粒进球的像素演出信息（供前端触发动画）。 */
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
  | { type: 'discard_for_ap'; handIndex: number }
  | { type: 'use_coin' }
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

export interface PitchCardLadderState {
  version: 1
  deckName: string
  coachStyle: PitchCardCoachStyle
  deck: PitchCardId[]
  mmr: number
  peakMmr: number
  wins: number
  losses: number
  streak: number
  rankedGames: number
  practiceGames: number
  recentOpponentIds: string[]
  /** 本季已发基础金币累计与商店点数累计（按最高档只补差额）。 */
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
    opponentName: string
    opponentDeckName: string
    at: number
  }
}
