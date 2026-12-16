import type { SkillBookId } from '../../types.ts'

export type PitchCardZone = 0 | 1 | 2 // 0 = 玩家(P0)后场, 1 = 中场, 2 = 对手(P1)后场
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

export type PitchCardActionEffect =
  | { kind: 'advance'; bonus: number; draw?: number; outnumberSkip?: boolean }
  | { kind: 'steal'; bonus: number; draw?: number; fastBreak?: boolean }
  | { kind: 'direct_pass'; fromZone: 'mid' | 'back' | 'any'; draw?: number; heal?: number; gainAp?: number }
  | {
      kind: 'shot'
      bonus: number
      fromMidfield?: boolean
      anyAttackZone?: boolean
      ignoreBlockers?: boolean
      draw?: number
      /** 抛硬币正面直接无视防线破门得分。 */
      coinInstantGoal?: boolean
      /** 抛硬币正面额外增加射门威力。 */
      coinBonus?: number
      /** 抛硬币正面本次射门无视后卫协防。 */
      coinIgnoreBlockers?: boolean
    }
  | { kind: 'clear_ball'; toEnemyGoal?: boolean; draw?: number }
  | { kind: 'move_ally_forward'; draw?: number }
  | { kind: 'pull_enemy_out'; draw?: number }
  | { kind: 'sap_stamina'; amount?: number; draw?: number }

export interface PitchCardShoutEffect {
  powerBonus?: number
  heal?: number
  draw?: number
  gainAp?: number
  nextCardDiscount?: number
  lockEnemy?: boolean
  finishTired?: boolean
  grantShield?: boolean
}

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
  actionEffect?: PitchCardActionEffect
  shoutEffect?: PitchCardShoutEffect
  desc: string
}

export interface PitchCardBoardPlayer {
  uid: number
  cardId: PitchCardId
  stamina: number
  maxStamina: number
  enteredTurn: number
  /** 铁人护盾：抵消下一次体能扣除。 */
  shield?: boolean
  /** 贴身盯防锁死：在本人下回合结束前，战力、光环、射门与门线协防暂时失效。 */
  locked?: boolean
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
  /** 本回合全队推进、逼抢与射门加成（来自教练喊话/入场激励）。 */
  turnPowerBonus: number
  /** 本回合下一张打出卡牌的 AP 减免。 */
  nextCardDiscount: number
  usedBaseAdv: boolean
  usedBaseShot: boolean
  usedBaseSteal: boolean
}

export type PitchCardWinReason = 'goals_2' | 'deck_out' | 'turn_limit_score' | 'sudden_death' | 'forfeit'

export interface PitchCardOpponentPlay {
  action: PitchCardId | 'base_advance' | 'base_steal' | 'base_shot'
  zone: PitchCardZone
  ballZone: PitchCardZone
  owner: PitchCardSide
  scored: boolean
}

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
  opponentPlays?: PitchCardOpponentPlay[]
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
    at: number
  }
}
