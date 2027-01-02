import type { ClubCosmeticsState, PublicClubCosmetics } from './club-cosmetics.ts'
import type { ScoutExpedition, ScoutReport } from './scouting.ts'
import type { YouthOrigin, YouthState } from './youth.ts'
import type { PositionProfile } from './natural-positions.ts'
import type { StyleImprint, StyleImprintGain, StyleImprintId } from './style-imprint.ts'
import type { LegacyDetailedPosition, PitchPosition, PositionLine } from './pitch-zones.ts'
import type { CoachBondDesignation } from './legend-coach-bond.ts'

export type { LegacyDetailedPosition, PitchPosition, PositionLine }

export const FIELD_ATTRIBUTES = [
  'passing',
  'firstTouch',
  'dribbling',
  'shooting',
  'tackling',
  'heading',
  'vision',
  'decisions',
  'offBall',
  'defPos',
  'anticipation',
  'composure',
  'teamwork',
  'acceleration',
  'speed',
  'agility',
  'strength',
  'endurance',
] as const

export const GK_ATTRIBUTES = ['reflexes', 'handling', 'rushing', 'oneOnOne'] as const

export const ALL_ATTRIBUTES = [...FIELD_ATTRIBUTES, ...GK_ATTRIBUTES] as const

export type FieldAttr = (typeof FIELD_ATTRIBUTES)[number]
export type GkAttr = (typeof GK_ATTRIBUTES)[number]
export type AttrKey = (typeof ALL_ATTRIBUTES)[number]
export type Attributes = Record<AttrKey, number>

export const POSITIONS = ['GK', 'CB', 'W', 'CM', 'ST'] as const
export type Position = (typeof POSITIONS)[number]
export type PositionTable = Record<Position, number>

export type DetailedPosition = PitchPosition
/** Missing entries fall back to the corresponding coarse position. */
export type DetailedPositionTable = Partial<Record<PitchPosition, number>>

export type Foot = 'L' | 'R' | 'B'

export type RoleId =
  | 'gk_line'
  | 'gk_sweeper'
  | 'cb_stopper'
  | 'cb_cover'
  | 'cb_ball'
  | 'w_winger'
  | 'w_support'
  | 'w_inside'
  | 'w_back'
  | 'w_cover_back'
  | 'w_wingback'
  | 'cm_organizer'
  | 'cm_destroyer'
  | 'cm_box2box'
  | 'cm_regista'
  | 'cm_mezzala'
  | 'ss_shadow'
  | 'st_finisher'
  | 'st_target'
  | 'st_runner'
  | 'st_pressing'

/** 11 人制阵型（不含门将的写法）。 */
export type ElevenFormationId = '4-4-2' | '4-3-3' | '4-2-3-1' | '3-5-2' | '5-3-2' | '4-1-4-1' | '3-4-3' | '4-1-2-1-2' | '4-4-1-1' | '3-4-2-1'
/** 旧的 7 人制阵型：只用来读取迁移前的存档和进行中的旧比赛，不能再选。 */
export type LegacyFormationId = '1-2-3-1' | '1-3-2-1' | '1-2-2-2'
export type FormationId = ElevenFormationId | LegacyFormationId

export type SkillId =
  | 'through_ball'
  | 'safe_pass'
  | 'one_touch'
  | 'box_hunter'
  | 'long_shot'
  | 'weak_foot'
  | 'sweeper'
  | 'iron_lung'
  | 'aerial'
  | 'wing_runner'
  | 'gk_sweeper'
  | 'gk_reflexes'
  | 'penalty_specialist'
  | 'gk_safe_hands'
  | 'gk_high_ball'
  | 'gk_close_down'
  | 'gk_long_kick'
  | 'cb_intercept'
  | 'cb_block'
  | 'cb_cover'
  | 'wing_cross'
  | 'wing_support'
  | 'wing_track_back'
  | 'cm_long_pass'
  | 'cm_shield'
  | 'st_breakaway'
  | 'injury_prevention'
  | 'injury_resilience'
  | 'lg_drill_master'
  | 'lg_fast_learner'
  | 'lg_physical_gift'
  | 'lg_technical_gift'
  | 'lg_ceiling_break'
  | 'lg_iron_constitution'
  | 'lg_recovery_pro'
  | 'lg_match_ready'
  | 'lg_vision_master'
  | 'lg_calm_mind'
  | 'lg_opportunist'
  | 'lg_anticipate'
  | 'lg_leader'
  | 'lg_game_management'
  | 'lg_clutch'
  | 'lg_pass_vision'
  | 'lg_off_ball_iq'
  | 'lg_set_piece_iq'
  | 'lg_rabona'
  | 'lg_bicycle'
  | 'lg_diving_header'
  | 'lg_rainbow_flick'
  | 'lg_elastico'
  | 'lg_roulette'
  | 'lg_low_drive'
  | 'lg_chip'
  | 'lg_knuckleball'
  | 'lg_trivela'
  | 'lg_slide_tackle'
  | 'lg_goal_line_clearance'
  | 'lg_quick_throw'
  | 'lg_volley'
  | 'lg_super_long_shot'
  | 'lg_cannon_shot'
  | 'lg_rising_shot'
  | 'lg_halfway_lob'
  | 'lg_goal_second_wind'
  | 'lg_assist_second_wind'
  | 'lg_tackle_second_wind'
  | 'lg_save_second_wind'
  | 'lg_second_win'
  | 'lg_halftime_recovery'
  | 'lg_marathon'
  | 'lg_second_half_legs'
  | 'lg_defensive_economy'
  | 'lg_off_ball_economy'
  | 'lg_press_machine'
  | 'lg_wing_engine'
  | 'lg_gk_economy'
  | 'lg_stamina_regen'
  | 'lg_peak_striker'
  | 'lg_peak_engine'
  | 'lg_peak_wall'
  | 'lg_peak_wing'
  | 'lg_peak_keeper'
  | 'lg_legend_star'
  | 'lg_national_bond'
  | ShopSkillId
  | TsubasaSkillId

export type TsubasaSkillId =
  | 'ct_sggk'
  | 'ct_razor_shot'
  | 'ct_power_tackle'
  | 'ct_face_block'
  | 'ct_eagle_shot'
  | 'ct_offside_trap'
  | 'ct_drive_shot'
  | 'ct_boomerang_pass'
  | 'ct_chokkaku_feint'
  | 'ct_tiger_shot'
  | 'ct_falcon_shot'
  | 'ct_triangle_jump'
  | 'ct_toho_link'
  | 'ct_aerial_command'
  | 'ct_silver_poacher'
  | 'ct_sideline_dribble'

export type ShopSkillId =
  | 'sh_buildup'
  | 'sh_box_defense'
  | 'sh_mid_destroyer'
  | 'sh_clear_header'
  | 'sh_clean_tackle'
  | 'sh_long_block'
  | 'sh_switch_play'
  | 'sh_halfspace_pass'
  | 'sh_ball_magnet'
  | 'sh_counter_press'
  | 'sh_ball_carrier'
  | 'sh_lane_cut'
  | 'sh_cut_inside'
  | 'sh_cutback'
  | 'sh_dead_ball'
  | 'sh_cut_in_shot'
  | 'sh_clinical_1v1'
  | 'sh_target_header'
  | 'sh_power_header'
  | 'sh_free_kick'
  | 'sh_poised_finish'
  | 'sh_target_link'
  | 'sh_tight_angle'
  | 'sh_box_poacher'
  | 'sh_gk_long_save'
  | 'sh_gk_penalty'
  | 'sh_gk_box_command'
  | 'sh_gk_aerial_save'
  | 'sh_gk_short_build'
  | 'sh_gk_loose_claim'
  | ShopReserveMainSkillId
  | ShopDebuffMainSkillId
  | ShopAuxSkillId

export type ShopDebuffMainSkillId =
  | 'sh_d_break_through'
  | 'sh_d_read_feint'
  | 'sh_d_gk_read_finisher'
  | 'sh_d_disguise_finish'
  | 'sh_d_short_jam'
  | 'sh_d_cross_jam'
  | 'sh_d_long_jam'
  | 'sh_d_keeper_press'
  | 'sh_d_central_channel'
  | 'sh_d_touchline_lock'
  | 'sh_d_box_footwork'
  | 'sh_d_close_long_shot'
  | 'sh_d_header_contact'
  | 'sh_d_gk_near_post_bait'
  | 'sh_d_gk_long_shot_show'
  | 'sh_d_gk_header_call'
  | 'sh_d_weak_side_probe'

export type ShopDebuffAuxSkillId = 'sh_aux_d_tired_tackler' | 'sh_aux_d_early_duel' | 'sh_aux_d_late_duel'
export type ShopInjuryAuxSkillId =
  | 'sh_aux_fatigue_shield'
  | 'sh_aux_foul_shield'
  | 'sh_aux_tackle_cushion'
  | 'sh_aux_severity_cap'
  | 'sh_aux_team_med_aura'
export type ShopDebuffSkillId = ShopDebuffMainSkillId | ShopDebuffAuxSkillId

export type ShopReserveMainSkillId =
  | 'sh_r_anti_wing_wall'
  | 'sh_r_anti_counter_anchor'
  | 'sh_r_anti_long_radar'
  | 'sh_r_anti_twin_strikers'
  | 'sh_r_anti_short_trap'
  | 'sh_r_anti_tall_lowblock'
  | 'sh_r_anti_press_clearance'
  | 'sh_r_anti_middle_block'
  | 'sh_r_anti_late_siege'
  | 'sh_r_anti_direct_cover'
  | 'sh_r_press_breaker'
  | 'sh_r_bus_key'
  | 'sh_r_highline_launcher'
  | 'sh_r_anti_tiki_hound'
  | 'sh_r_anti_mid3_control'
  | 'sh_r_anti_lowpress_tempo'
  | 'sh_r_anti_counter_foul'
  | 'sh_r_anti_wing_switch'
  | 'sh_r_anti_tired_mid'
  | 'sh_r_anti_tall_weave'
  | 'sh_r_anti_3back_flank'
  | 'sh_r_anti_highline_sprint'
  | 'sh_r_anti_lowblock_cross'
  | 'sh_r_anti_press_escape_wing'
  | 'sh_r_anti_wing_duel'
  | 'sh_r_anti_middle_wide'
  | 'sh_r_anti_tall_wing'
  | 'sh_r_anti_short_cutback'
  | 'sh_r_anti_lowpress_cutin'
  | 'sh_r_anti_counter_track'
  | 'sh_r_highline_assassin'
  | 'sh_r_bus_breaker_cannon'
  | 'sh_r_bus_siege_header'
  | 'sh_r_anti_sweeper_gk'
  | 'sh_r_anti_press_poacher'
  | 'sh_r_giant_bully'
  | 'sh_r_anti_3back_poacher'
  | 'sh_r_anti_lowpress_link'
  | 'sh_r_anti_tired_finisher'
  | 'sh_r_small_agile_shot'
  | 'sh_r_gk_anti_wing_boss'
  | 'sh_r_gk_anti_counter_wall'
  | 'sh_r_gk_anti_press_kick'
  | 'sh_r_gk_anti_lowblock_long'
  | 'sh_r_gk_anti_twin_box'
  | 'sh_r_gk_anti_direct_sweep'
  | 'sh_r_gk_anti_short_box'
  | 'sh_r_gk_anti_highline_launch'
  | 'sh_r_gk_anti_tired_catch'
  | 'sh_r_gk_anti_lead_calm'

export type ShopReserveAuxSkillId =
  | 'sh_aux_r_anti_press_aura'
  | 'sh_aux_r_anti_bus_vision'
  | 'sh_aux_r_anti_highline_pace'
  | 'sh_aux_r_anti_fast_read'
  | 'sh_aux_r_anti_short_press'
  | 'sh_aux_r_anti_wing_shift'
  | 'sh_aux_r_anti_direct_body'
  | 'sh_aux_r_anti_lowpress_calm'
  | 'sh_aux_r_anti_mid3_grit'
  | 'sh_aux_r_anti_tired_surge'

export type ShopAuxSkillId =
  | 'sh_aux_penalty_calm'
  | 'sh_aux_comeback'
  | 'sh_aux_hold_lead'
  | 'sh_aux_late_surge'
  | 'sh_aux_fast_start'
  | 'sh_aux_super_sub'
  | 'sh_aux_home_boost'
  | 'sh_aux_away_steel'
  | 'sh_aux_tired_grit'
  | 'sh_aux_discipline'
  | 'sh_aux_mud_adapt'
  | 'sh_aux_sand_adapt'
  | 'sh_aux_snow_adapt'
  | ShopReserveAuxSkillId
  | ShopDebuffAuxSkillId
  | ShopInjuryAuxSkillId

export type PeakSkillId = 'lg_peak_striker' | 'lg_peak_engine' | 'lg_peak_wall' | 'lg_peak_wing' | 'lg_peak_keeper'
export type SpecialBookSkillId = 'lg_legend_star' | 'lg_national_bond'
export type LegendSkillId = Exclude<Extract<SkillId, `lg_${string}`>, PeakSkillId | SpecialBookSkillId>

export type SkillTier = 'silver' | 'gold' | 'rainbow'
export type LegendBookTier = SkillTier
/** 任何技能都可以成为技能书：传奇 / 巅峰书来自挑战，基础技能书主要来自联赛掉落。 */
export type SkillBookId = SkillId
export type LegendBook = { id: SkillBookId; tier: LegendBookTier }
/** 方案按技能 ID 保存，套用时使用库存里当前最高档的同名技能书。 */
export type TrainingBookPreset = { id: number; name: string; bookIds: SkillBookId[] }
/** 联机联赛赛后掉落：场上球员的某项技能按其档位变成技能书。 */
export type LeagueBookDrop = { playerId: string; playerName: string; side: 'home' | 'away'; id: SkillBookId; tier: LegendBookTier; minutes: number }

export type TraitEffect =
  | 'vision'
  | 'finishing'
  | 'dribbling'
  | 'tackling'
  | 'aerial'
  | 'pace'
  | 'stamina'
  | 'gkWall'
  | 'gkSweep'
  | 'cross'
  | 'link'
  | 'overlap'

export type BaseTraitId =
  | 'metronome'
  | 'visionary'
  | 'cold_blood'
  | 'poacher'
  | 'dribbler'
  | 'shield'
  | 'iron'
  | 'target'
  | 'pace'
  | 'engine'
  | 'wall'
  | 'shotstopper'
  | 'sweeper'
  | 'crosser'
  | 'halfspace'
  | 'link'
  | 'overlap'
  | 'anchor'
  | 'finisher'
  | 'enforcer'

/** 球星专属特性的 id 是 star_ 加种子 id，比如 star_p001。 */
export type TraitId = BaseTraitId | `star_${string}` | `ct_trait_${string}`

export type StyleId =
  | 'gk_wall'
  | 'gk_shotstopper'
  | 'gk_sweeper'
  | 'cb_stopper'
  | 'cb_cover'
  | 'cb_ballplaying'
  | 'fb_attacking'
  | 'fb_playmaker'
  | 'w_dribbler'
  | 'w_crosser'
  | 'w_finisher'
  | 'w_playmaker'
  | 'w_engine'
  | 'cm_playmaker'
  | 'cm_creator'
  | 'cm_destroyer'
  | 'cm_box2box'
  | 'cm_mezzala'
  | 'cm_engine'
  | 'st_finisher'
  | 'st_poacher'
  | 'st_target'
  | 'st_runner'
  | 'st_false9'

export type RouteId =
  | 'safe_organization'
  | 'through_passing'
  | 'hold_shape'
  | 'press_hunt'
  | 'calm_finish'
  | 'long_range'
  | 'wing_overdrive'
  | 'pinpoint_cross'
  | 'target_pivot'
  | 'power_shield'
  | 'shot_stopper'
  | 'sweeper_keeper'

export type Personality = {
  professionalism: number
  ambition: number
  adaptability: number
}

export type Player = {
  /** Public scouting impression, independent of any confirmed awakening. */
  talentWatch?: boolean
  talentGrants?: import('./talent-types.ts').TalentGrant[]
  /** Stable natural-position floors; independent of equipped card/training. */
  positionProfile?: PositionProfile
  /** 永久的青训出身标记；提拔和转会后仍保留。 */
  youthOrigin?: YouthOrigin
  id: string
  seedId: string
  name: string
  enName: string
  country: string
  era: string
  number: number
  foot: Foot
  height: number
  /** 绑定的人物 3D 外观模型编码（肤色/发型/发色/体型/胡须/发带/战靴），跨回放与训练恒定不变。 */
  appearanceId?: string
  attrs: Attributes
  ceilings: Attributes
  /** 各主属性已使用属性突破卡/属性突破书的次数（共享每名球员每项最多 2 次上限）。 */
  attrBreakthroughCounts?: Partial<Record<AttrKey, number>>
  /** 各主属性已写入 ceilings 的突破/巅峰书上限增量，用于执行单项 +500 总上限奖励封顶。 */
  attrBreakthroughBonus?: Partial<Record<AttrKey, number>>
  pa: number
  positions: PositionTable
  detailedPositions?: DetailedPositionTable
  detailedPositionsVersion?: 1 | 2
  personality: Personality
  traitId: TraitId
  style: StyleId
  skills: SkillId[]
  skillTiers?: Partial<Record<SkillId, SkillTier>>
  signatureSkill?: SkillId
  /** 0 表示身上是原始属性，否则等于已装备球员卡的 version。 */
  version: number
  history?: TrainingLogEntry[]
  baseAttrs: Attributes
  basePositions: PositionTable
  baseDetailedPositions?: DetailedPositionTable
  baseDetailedPositionsVersion?: 1 | 2
  basePersonality: Personality
  /** 第一次换上球员卡时记下的原始技能；此前 skills 本身就是原始技能。 */
  baseSkills?: SkillId[]
  baseSkillTiers?: Partial<Record<SkillId, SkillTier>>
  /** 当前装备的球员卡；没有则使用原始属性。 */
  equippedCardId?: string
  /** 当前生效的培养路线球风烙印（随换卡同步，不占 4+2 技能槽）。 */
  routeId?: RouteId | null
  /** 跟随球员本人，不属于任何一张培养卡。 */
  styleImprint?: StyleImprint
  /** 赛季体能/状态，1-100；比赛开始时映射为初始体力。 */
  condition: number
  /** 训练精力，1-100；每次训练消耗，休息恢复。与比赛体力分离。 */
  energy: number
  /** 年龄；旧存档没有时按 24 岁处理。 */
  age?: number
  /** 已宣布将在该赛季结束时退役（从该赛季首日起生效并禁止转会/外租/续约）。 */
  retiringSeason?: number
  /** 真实球星跨代重生的稳定键。 */
  starKey?: string
  /** 第几代同名球员；原始球星为 0。 */
  generation?: number
  contract?: Contract
  /** 精力上次结算的时间（毫秒）；精力按经过的游戏日连续恢复。 */
  energyAt?: number
  /** 体能恢复上次结算到的时间（毫秒）；体能每小时按比例恢复，见 condition.ts。 */
  recoveryAt?: number
  /** 不满（拒绝了别的球队的高价报价）：截止时间之前精力恢复大减。 */
  unhappy?: { until: number; reason: string }
  /** 自由市场当天补进来的随机球员（第几个游戏日）；第二天没人买就销毁，签下后清掉。 */
  marketDay?: number
  /** 自由市场最早允许挂牌与球探发现的刷新日编号（freeMarketDayIndex）；未到该刷新日前对玩家和 AI 均不可见，签下后清掉。 */
  marketAvailableDay?: number
  /** 解约球员持续公开可签，不使用随机球星挂牌日。 */
  releasedToMarket?: true
  /** 本段效力期的动态身价战绩起点（毫秒，排除离队重签前旧比赛）；不设则计入全部可用正式赛。 */
  valuationSince?: number
  /** S5 球员转会挂牌与推荐设定（不移出阵容）。 */
  transferSettings?: PlayerTransferSettings
  /** S5 入队成交审计信息（用于短炒 20 轮 / 10 场与免签首季防倒卖校验）。 */
  acquiredMeta?: PlayerAcquiredMeta
  /** S5 租借中标记（仅当球员本季外租至当前借入球队时存在）。 */
  loan?: {
    agreementId: string
    fromClubId: string
    fromClubName: string
    toClubId: string
    toClubName: string
    seasonIndex: number
    wageShare: number
    loanFee: number
    promisedRole: 'star' | 'first-team' | 'rotation'
    futureFee?: number
    mandatoryBuy?: boolean
    recallAllowed: boolean
  }
}

export type PlayerTransferStatus = 'open' | 'not-for-sale' | 'listed' | 'loan-listed'

export type PlayerTransferSettings = {
  status: PlayerTransferStatus
  /** 玩家自定义的心理标价（供 AI 报价与推荐参考）。 */
  askingPrice?: number
  /** 低于此价格的 AI 报价自动静默拒绝。 */
  autoRejectBelow?: number
  /** Legacy recommendation timestamp; may refer to an attempt with no bids. */
  lastOfferedOutAt?: number
  /** Timestamp of the latest recommendation that generated at least one bid. */
  lastSuccessfulOfferOutAt?: number
}

export type PlayerAcquiredMeta = {
  acquiredFee: number
  acquiredSeason: number
  acquiredRound: number
  bosman?: boolean
  /** 通过全服市场买入后的再次挂牌冷却截止时间戳（默认 48 小时）。 */
  marketListedLockUntil?: number
}

export type StructuredOffer = {
  upfront: number
  installments?: { seasons: 2; total: number }
  addOns?: {
    appearances?: { target: number; amount: number }
    titleOrPromotion?: { amount: number }
  }
  /** 二次转会纯利润分成比例（0.10–0.25）。 */
  sellOnProfitPct?: number
  /** 互换球员 ID 列表（最多 2 人）。 */
  swapPlayerIds?: string[]
}

export type TransferNegotiationSession = {
  id: string
  direction: 'buy' | 'sell' | 'loan-in' | 'loan-out' | 'pre-contract'
  stage: 'club' | 'player' | 'agreed' | 'collapsed'
  clubId: string
  clubName: string
  playerId: string
  playerName: string
  baseValue: number
  reservationPrice: number
  patience: number
  maxPatience: number
  round: number
  currentOffer: StructuredOffer
  counterOffer?: StructuredOffer
  lockedFields?: Array<'upfront' | 'installments' | 'addOns' | 'sellOnProfitPct' | 'swap'>
  playerTerms?: {
    role: 'star' | 'first-team' | 'rotation' | 'prospect'
    years: number
    wage: number
    signingFee: number
    releaseClause?: number
    goal?: 'title' | 'promotion' | 'top-half' | 'survival'
  }
  playerDemandPreview?: {
    role: 'star' | 'first-team' | 'rotation' | 'prospect'
    minYears: number
    wage: number
    signingFee: number
    needsReleaseClause?: boolean
  }
  wantedPositions?: string[]
  aiFeedback: string
  expiresAt: number
}

export type LoanAgreement = {
  id: string
  playerId: string
  playerName: string
  fromClubId: string
  fromClubName: string
  toClubId: string
  toClubName: string
  seasonIndex: number
  wageShare: number
  loanFee: number
  promisedRole: 'star' | 'first-team' | 'rotation'
  futureFee?: number
  mandatoryBuy?: boolean
  recallAllowed: boolean
  startedRound?: number
}

export type TransferLedger = {
  installmentsOut: Array<{ id: string; toClubId: string; toClubName: string; playerId: string; playerName: string; perSeason: number; remainingSeasons: number }>
  installmentsIn: Array<{ id: string; fromClubId: string; fromClubName: string; playerId: string; playerName: string; perSeason: number; remainingSeasons: number }>
  addOnsPending: Array<{ id: string; toClubId: string; playerId: string; type: 'appearances' | 'titleOrPromotion'; targetSeason: number; targetAppearances?: number; amount: number }>
  sellOnClauses: Array<{ playerId: string; beneficiaryClubId: string; beneficiaryClubName: string; baseFee: number; profitPct: number }>
  preContracts: Array<{ id: string; playerId: string; playerName: string; fromClubId: string; fromClubName: string; toClubId: string; toClubName: string; arrivesSeason: number; wage: number; years: number; signingFee: number; role: 'star' | 'first-team' | 'rotation' | 'prospect'; releaseClause?: number; goal?: 'title' | 'promotion' | 'top-half' | 'survival' }>
  activeLoans: LoanAgreement[]
  negotiationCooldowns?: Record<string, number>
  /** 本赛季交易市场净花费（买人现金支出 − 卖人实收现金，可为负，用于单季超额附加税，换季自动按 seasonIndex 清零）。 */
  seasonTransferSpend?: { seasonIndex: number; amount: number }
}

export type FfpRoundLedgerEntry = {
  round: number
  tier: TierId
  capLimit: number
  totalCapHit: number
  tierLevel: 0 | 1 | 2 | 3 | 4
  revenueWithheld: number
  luxuryTax: number
  paidLuxuryTax: number
  arrearsAdded: number
  arrearsPaid: number
  violationPointsAdded: number
  pointsDeducted: number
  graceUsed?: boolean
  transitionFactor?: number
  promotedGraceApplied?: boolean
}

export type FfpState = {
  seasonIndex: number
  previousBoardWages?: { cap: number | null; wageBill: number }
  /** 25 人注册名单 ID（空或省略且 roster.length <= 25 时等价于全员注册）。 */
  registeredIds?: string[]
  /** 近 4 轮正式联赛中各球员实际登场最高 CA 滑动记录（playerId -> 最近至多 4 条 { round, ca }）。 */
  recentMatchCa?: Record<string, { round: number; ca: number }[]>
  violationPoints: number
  pointsDeducted: number
  /** 处于欠税且拒不降回 0 档的连续违规轮次（合规执行和解划扣时不递增）。 */
  consecutiveArrearsRounds: number
  /** 本季处于 >= 2 档重度奢侈税轮次（>= 19 轮触发下季董事会信任度 -5）。 */
  heavyOverCapRounds?: number
  /** 换季跨过 rollFfpForNextSeason 暂存的待结算董事会信任度扣减，供 evaluateAndRollBoardSeason 消费后清除。 */
  pendingBoardTrustPenalty?: { seasonIndex: number; amount: number }
  /** 本季首次越线 2 轮预警宽限期已消耗轮次（0–2，每季限一次）。 */
  graceRoundsUsed: number
  /** 本季 2 轮预警宽限期是否已关闭（降回 0 档或耗尽后同季不得重开）。 */
  graceClosed?: boolean
  /** 本季已使用的「主动降帽整改清峰值」次数（0–2）。 */
  complianceResetsUsed: number
  /** 主动降帽整改后球员的 6 轮升卡锁定（playerId -> { untilRound, maxCa }）。 */
  cardCapLocks?: Record<string, { untilRound: number; maxCa: number }>
  /** 连续触发过重度违规的赛季数（用于计算累犯税率 1.0 / 1.25 / 1.50）。 */
  repeaterSeasons: number
  /** 当季是否全程保持 0 档（用于判断是否洗清累犯记录）。 */
  maxTierThisSeason?: 0 | 1 | 2 | 3 | 4
  /** 本季是否从甲级升入冠联（享前 10 轮 115% 升班马宽容线）。 */
  promotedGrace?: boolean
  /** AI 本季初依据上赛季期末余额锁定的 FFP 目标计帽上限。 */
  seasonTargetCap?: number
  /** AI 本季初快照的上赛季期末余额。 */
  seasonStartBalance?: number
  /** 本季永久卖人释放的 75% 可再用引援计帽额度（受 FFP 限制期允许「先卖后买/等额降帽」）。 */
  recycledTransferCap?: number
  /** 本季在 FFP 限制期内使用的「底薪替补/小妖特例」签约次数（每季至多 2 次）。 */
  minExceptionUsed?: number
  history: FfpRoundLedgerEntry[]
}

/** AI 俱乐部给玩家球队的报价。4 个游戏日内不回复就算拒绝。 */
/** 成交时的快照。旧市场日志没有 kind，club 为 null 表示流拍。 */
export type MarketReport = {
  playerId: string; playerName: string; club: string | null; amount: number; at: number
  kind?: 'free' | 'club' | 'offer' | 'listing' | 'auction'
  seller?: string
  age?: number
  value?: number
  bidders?: number
}

export type TransferOffer = {
  id: string
  clubId: string
  clubName: string
  tier?: TierId
  targetPosition?: DetailedPosition
  forGap?: boolean
  playerId: string
  playerName: string
  amount: number
  /** 报价时这名球员的身价；amount ≥ 身价 × 1.3 算高价，拒绝会让球员不满。 */
  value: number
  createdAt: number
  expiresAt: number
  status: 'pending' | 'accepted' | 'rejected' | 'expired' | 'withdrawn'
  resolvedAt?: number
  note?: string
  /** S5 多轮还价已使用次数（最多 2 轮）及组合报价明细。 */
  counterRounds?: number
  structured?: StructuredOffer
  /** AI 对该目标愿意承受的保密心理上限（供收件箱多轮还价裁定，不暴露给前端）。 */
  aiMaxWillingness?: number
  /** Gross fee ceiling for a directed bid, including future instalments. */
  aiFeeLimit?: number
  /** 是否来自玩家「向俱乐部推荐」撮合。 */
  isOfferOut?: boolean
  /** AI 主动提出的「球员互换 + 现金」方案：AI 用本队冗余位置的球员折抵部分转会费，另补 `amount` 现金。 */
  swapPlayer?: {
    playerId: string
    playerName: string
    position: DetailedPosition
    age: number
    baseCa: number
    value: number
  }
}

/**
 * 球员卡：一轮培养的成果，属于某一名球员，生成后不再变化。
 * 姓名、年龄、合同、体力、精力、伤病、停赛都在 Player 上，换卡不影响。
 */
export type PlayerCard = {
  /** 锁定后不能回收或手动删除；挂牌出售成交仍按原规则销毁。 */
  recycleLocked?: boolean
  id: string
  playerId: string
  /** 球员离队后库存里仍要显示名字。 */
  playerName: string
  /** 玩家给这张卡起的名字；同一名球员的卡名不重复。 */
  customName?: string
  /** 这名球员的第几张卡，只用于显示。 */
  serial: number
  /** 新卡都是 1；旧存档里逐轮累积出来的成果会大于 1。 */
  version: number
  routeId: RouteId | null
  createdAt: number
  attrs: Attributes
  positions: PositionTable
  detailedPositions?: DetailedPositionTable
  detailedPositionsVersion?: 1 | 2
  personality: Personality
  skills: SkillId[]
  skillTiers?: Partial<Record<SkillId, SkillTier>>
  history?: TrainingLogEntry[]
}

export type Contract = {
  clubId: string
  /** 每轮工资。 */
  wage: number
  /** 到期赛季序号；该赛季结束后进入自由市场。 */
  expiresSeason: number
  /** 合同到期时是否自动续约（缺省/undefined 默认视为开启 true；设为 false 时到期进入自由市场）。 */
  autoRenew?: boolean
  /** 已续约次数（用于记录渐进涨薪历史）。 */
  renewals?: number
  /** 常规解约金（现金或全额首付触发直达阶段 2）。 */
  releaseClause?: number
  /** 降级解约金（所属球队降级后下季前 10 轮激活）。 */
  relegationReleaseClause?: number
  /** S5 签约承诺与 15 轮履约追踪。 */
  promise?: {
    role: 'star' | 'first-team' | 'rotation' | 'prospect'
    startSeason: number
    startRound: number
    targetRounds: number
    playedRounds?: number
    eligibleRounds?: number
    honored?: boolean
    warned?: boolean
    /** 满意度效力期；重新签约会生成新值。 */
    membershipId?: string
    /** 签约时双方确认的具体赛季目标条件。 */
    goal?: {
      option: 'title' | 'promotion' | 'top-half' | 'survival'
      criterion: import('./satisfaction-promises.ts').GoalCriterion
      season: number
      competitionId: string
      rulesVersion: number
    }
  }
  /** 最近一次续约发生的赛季与轮次（用于高价拒绝不满免扰期）。 */
  lastRenewedSeason?: number
  lastRenewedRound?: number
}

export type TierId = 'champions' | 'division1' | 'division2'
/** 二级联赛的赛区：north/south 是开局的南北两区，二级满员后服务器会开出 zone3、zone4…… */
export type ConferenceId = 'north' | 'south' | `zone${number}`

export type WorldClub = AITeamDef & {
  /** 接管/改名前的队名，换教练时只恢复此名。 */
  initialName?: string
  tier: TierId
  conference?: ConferenceId
  starPlayerIds: string[]
  /** 开档分配的球星人数。后续球星归属由 starPlayerIds 记录。 */
  starCount: number
  isPlayer?: boolean
  /** 初始设定在冠军联赛的豪门锁定标记：即使后续降级到二级也不允许玩家注册或接管。 */
  playerLocked?: boolean
  /** 被玩家接管后 id 会变成 player，开局名单仍按这支队原来的 id 生成，否则选哪支队都一样。 */
  squadKey?: string
  /** 当前实时生效的阵型与战术摘要（联机时由共享球队阵容同步，用于跨赛区友谊赛展示，不覆盖建队基底 `tactics`）。 */
  liveFormationId?: FormationId
  liveTactics?: Tactics
  liveTacticalStyle?: import('./pes/tactics.ts').StyleId
}

export type PromotionMatch = {
  id: string
  /** qualifier=各区 2/3 名加赛，group=小组循环（瑞士轮），runnerup=小组第二再战，d1-leg1/d1-leg2=精英双区第 2 名主客场附加赛，legacy 旧赛制用 quarter/semi/third/final。 */
  stage: 'qualifier' | 'group' | 'runnerup' | 'quarter' | 'semi' | 'third' | 'final' | 'd1-leg1' | 'd1-leg2'
  homeId: string
  awayId: string
  score?: { home: number; away: number }
  shootout?: { home: number; away: number }
}

export type D1PromotionPlayoff = {
  /** [首回合主队（常规赛成绩次优）, 次回合主队（常规赛成绩较优）] */
  teams: [string, string]
  matches: PromotionMatch[]
  winnerId?: string
  finished: boolean
}

export type PromotionPlayoff = {
  seasonIndex: number
  teams: string[]
  matches: PromotionMatch[]
  promoted: string[]
  finished: boolean
  /** 进入小组赛的两组球队。 */
  groups?: string[][]
  /** 小组第二再战那一组的球队。 */
  runnerUps?: string[]
  /** 精英联赛双区第 2 名主客场两回合附加赛（仅双区精英联赛有）。 */
  d1Playoff?: D1PromotionPlayoff
}

export type DivisionSeasonHonor = {
  championId?: string
  champion: string
  promotions: string[]
  relegations: string[]
}

export type WorldSeasonSummary = {
  seasonIndex: number
  champion: string
  promotions: string[]
  relegations: string[]
  /** 该赛季冠军联赛最终前四，用于下一赛季传奇杯参赛资格。 */
  championsTop4?: string[]
  /** 按联赛/赛区 ID（champions / division1 / d1-north / d2-north 等）记录各自冠军与升降级。 */
  divisions?: Record<string, DivisionSeasonHonor>
}

export type RoundNewsEdition = { season: number; round: number; matches: import('./football-news.ts').Story[]; transfers: (import('./football-news.ts').Story & { at: number })[] }

export type DailyBestXIEntry = {
  slotId: string
  position: Position
  slotLabel: string
  x: number
  y: number
  playerId: string
  playerName: string
  clubId: string
  clubName: string
  clubColor: string
  /** 当日有效比赛评分（1.0–10.0，保留 1 位小数）。 */
  rating: number
  appearances: number
  minutes: number
  goals: number
  assists: number
  saves?: number
  goalsConceded?: number
  cleanSheets?: number
  tackles?: number
  interceptions?: number
}

export type TierDailyBestXI = {
  version?: number
  tier: TierId
  seasonIndex: number
  dayIndex: number
  /** 北京时间日期 YYYY-MM-DD。 */
  dateLabel: string
  rounds: number[]
  formationId: ElevenFormationId
  avgRating: number
  /** 当日唯一 MVP 球员 ID（同分按未四舍五入均分、决定性贡献与出场时长唯一决出）。 */
  mvpPlayerId?: string
  /** 本期评选主选池最低出场场次与分钟数门槛。 */
  minAppearances?: number
  minMinutes?: number
  updatedAt: number
  /** 严格按阵型 11 个位置顺序排列的入选球员。 */
  players: DailyBestXIEntry[]
}

export type DailyBestXISet = Partial<Record<TierId, TierDailyBestXI>>

export type DailySlotRole = 'GK' | 'CB' | 'FB' | 'CM' | 'WING' | 'ST'

/** 当日未结算轮次的轻量个人表现缓存（仅单机使用；每日 22:00 定稿后即清理）。 */
export type DailyMatchPlayerPerf = {
  tier: TierId
  divisionId: string
  round: number
  dayIndex: number
  playerId: string
  playerName: string
  clubId: string
  clubName: string
  clubColor: string
  playedPosition: Position
  playedRole?: DailySlotRole
  primaryDetailed?: DetailedPosition
  preferredSide: 'left' | 'center' | 'right'
  naturalPositions: PositionTable
  detailedPositions?: DetailedPositionTable
  rating: number
  minutes: number
  goals: number
  assists: number
  saves: number
  goalsConceded: number
  cleanSheet?: boolean
  tackles?: number
  interceptions?: number
}

export type WorldState = {
  newsEditions?: Record<string, RoundNewsEdition>
  /** 每个联赛级别最新一次（每日 22:30）更新的每日最佳阵容。 */
  dailyBestXI?: DailyBestXISet
  /** 单机尚未抵达 22:00 结算节点的当日比赛表现缓存，定稿后自动清理。 */
  dailyBestXIPerf?: Record<number, DailyMatchPlayerPerf[]>
  /** Missing means legacy deterministic generation; only new worlds/seasons enable the new generator. */
  positionGenerationVersion?: 1
  /** S7+ 当前处于财团蜜月期的无主 AI 俱乐部公开档案（便于联机与单机展示徽记）。 */
  tycoons?: Record<string, import('./ai-tycoon.ts').AITycoonTakeover>
  version: 1
  seasonIndex: number
  seasonStartedAt: number
  /** 游戏第一天对应的真实时间（2026/11/01）；旧存档缺省时由赛季开始时间推算。 */
  calendarStartAt?: number
  clubs: WorldClub[]
  divisions: SeasonState[]
  playerDivisionId: string
  /** 所有真实球星的年龄，按 player.id。 */
  starAges: Record<string, number>
  /** 已完成“本季末退役名单”宣布的赛季编号，避免同赛季反复摇奖。 */
  retirementAnnouncedSeason?: number
  /** 单机跨赛区转会后卖方的持久化快照。 */
  transferTeams?: Record<string, AITeam>
  /** 跨赛区没有完整持久化名册，只存抽象联赛中球员的烙印履历。 */
  abstractStyleImprints?: Record<string, StyleImprint>
  promotionPlayoff?: PromotionPlayoff
  lastPromotionPlayoff?: PromotionPlayoff
  /** 正式杯赛系统已启用；第 6 轮以前赛程可能尚未生成。 */
  seasonCupMode?: 1
  /** 全世界共享的正式赛季杯赛（旧赛季缺省）。 */
  seasonCups?: import('./season-cups.ts').SeasonCups
  seasonCupHistory?: import('./season-cups.ts').SeasonCups[]
  history: WorldSeasonSummary[]
  /** 赛程日历版本：2 = 一天两轮（北京时间 12:00、20:00）。 */
  kickoffSchedule?: number
  /** 单机“跳至比赛日”累计把存档时钟往前拨了多少毫秒；开赛时间点按存档时钟算（联机永远是 0）。 */
  clockShift?: number
  /** S5 起按俱乐部记录的当季 FFP 扣分（供 computeWorldTable 统一扣除）。 */
  ffpDeductionsByClub?: Record<string, number>
  /** 本季刚升入冠联的俱乐部（享受前 10 轮 115% 升班马缓冲）。 */
  promotedToChampionsIds?: string[]
  /** 刚降级的俱乐部（下季前 10 轮激活降级解约金）。 */
  relegatedClubIds?: string[]
}

export type Suspension = {
  matches: number
  atRound: number
}

export type GameSettings = {
  offside: boolean
}

export type Tactics = {
  attack: 'middle' | 'wing' | 'balanced'
  passing: 'short' | 'mixed' | 'direct'
  tempo: 'slow' | 'normal' | 'fast'
  line: 'low' | 'mid' | 'high'
  press: 'low' | 'mid' | 'high'
}

export type MatchMentality = 'attack' | 'balanced' | 'defend'
export type AutoSubScoreState = 'any' | 'leading' | 'drawing' | 'trailing' | 'not_leading'
export type AutoSubPreferBy = 'proficiency' | 'stamina' | 'ca'
export type AutoSubDelegationMode = 'half' | 'main' | 'stamina'
export type AutoSubDelegation = {
  /** 是否开启换人托管（开启后接管赛前与赛中自动换人，并屏蔽手动换人设置界面）。 */
  enabled: boolean
  /** 托管策略：'half' 部分轮换 | 'main' 主力优先 | 'stamina' 体力优先。 */
  mode: AutoSubDelegationMode
  /** 剩余托管正式赛场次：null 表示一直托管，正整数表示下 N 场，每完赛 1 场自动减 1，归 0 后自动关闭。 */
  remainingMatches: number | null
}
export type PreMatchRotationPool = 'bench' | 'selected' | 'squad'
export type PreMatchSlotRotationRule = {
  /** 对应阵型中的首发槽位 ID（如 gk / lb / lcb / rcb / rb / cm1 / st 等）。 */
  slotId: string
  /** 该槽位独立赛前体能阈值：1–99 表示低于此值轮换；null 表示锁定不因体能轮换；undefined 沿用全局赛前阈值。 */
  staminaBelow?: number | null
  /** 多位置同时轮换抢替补时的优先顺序：1（最高）– 5（最低），缺省 3（普通）。 */
  priority?: number
  /** 该槽位按顺序优先顶替的候选球员 ID（最多 5 人，支持选替补席或全队合资格名单成员）。 */
  candidateIds?: string[]
  /** 优先候选人均不可用时，是否允许回退自动挑选同位置替补（缺省 true）。 */
  allowFallback?: boolean
}
export type AutoSubConditionRule = {
  /** 目标范围：任意位置 / 指定大位置（GK·CB·W·CM·ST） / 指定阵型槽位 / 指定球员 */
  targetKind: 'any' | 'position' | 'slot' | 'player'
  targetValue?: string
  staminaBelow: number
  minMinute?: number
  scoreState?: AutoSubScoreState
  /** 为空或省略时自动挑选同位置最佳可用替补；填替补球员 ID 时定向换上该替补 */
  inId?: string
}
export type AutoSubPlan = {
  timed: { atMinute?: number; /** 旧档字段：按旧 10 分钟比赛秒数解释，新计划使用 atMinute。 */ atSeconds?: number; outId: string; inId: string }[]
  staminaBelow: number | null
  /** 赛前轮换全局默认体能阈值；缺省或 null 关闭全局轮换（若配置了单槽位阈值或伤病顶替仍生效）。 */
  preMatchStaminaBelow?: number | null
  /** 赛前轮换是否自动顶替带伤首发（缺省 false 兼容旧档）。 */
  preMatchReplaceInjured?: boolean
  /** 赛前轮换自动兜底挑人池：'bench' 仅替补席（默认）；'selected' 替补席 + 指定未入选白名单；'squad' 全队合资格注册大名单。 */
  preMatchPool?: PreMatchRotationPool
  /** preMatchPool 为 'selected' 时，允许参与低体能/伤停轮换（顶替首发或补入替补席）的未入选大名单球员 ID 列表。 */
  preMatchReserveIds?: string[]
  /** 赛前轮换兜底挑人排序策略（缺省 'proficiency'）。 */
  preMatchPreferBy?: AutoSubPreferBy
  /** 按首发槽位独立配置的赛前轮换规则（体能阈值/锁定、抢人优先级、1→N 替补候选顺位）。 */
  preMatchSlotRules?: PreMatchSlotRotationRule[]
  /** 全局体力换人生效位置（缺省代表全部 5 个位置，兼容旧存档）。 */
  staminaPositions?: Position[]
  /** 全局体力换人最早生效分钟（0–89.9，缺省 0）。 */
  staminaMinMinute?: number
  /** 自动挑选替补时的排序偏好（缺省 'proficiency'）。 */
  preferBy?: AutoSubPreferBy
  /** 体力自动换人是否严格要求替补目标位置熟练度 ≥ 70（缺省 true；关闭后无人达标时允许跨位置客串，受伤强制换人不受此限制）。 */
  strictProficiency?: boolean
  /** 按体力 + 指定位置/槽位/球员/比分触发的智能换人规则（最多 5 条）。 */
  conditionRules?: AutoSubConditionRule[]
  /** 顶部换人托管：开启后按所选策略接管赛前与赛中自动换人，并屏蔽手动换人设置界面。 */
  delegation?: AutoSubDelegation
  onInjury: boolean
}

export type PreferenceLevel = -2 | -1 | 0 | 1 | 2
/** 外场通用行动偏好（按职责分组展示，每组 5 项）。 */
export type OutfieldCommonPreferenceKey =
  | 'shoot' | 'dribble' | 'passRisk' | 'cross' | 'forwardRun'
  | 'press' | 'trackBack' | 'markTight'
/** 外场职责专属行动偏好（每个职责 1–2 项，其他职责没有）。 */
export type OutfieldSignaturePreferenceKey =
  | 'stepUp' | 'sweepCover' | 'longSwitch'
  | 'overlap' | 'invert' | 'backlineCover' | 'highOverlap' | 'tuckIn' | 'earlyCross' | 'byline' | 'hugLine' | 'cutInside' | 'curlShot'
  | 'dropDeep' | 'killerPass' | 'screen' | 'tackleHard' | 'lateRun' | 'longShot' | 'tempoSwitch' | 'halfSpace'
  | 'poach' | 'firstTime' | 'holdUp' | 'aerialTarget' | 'runBehind' | 'channelRun' | 'pocket' | 'secondBall' | 'pressForward'
export type OutfieldPreferenceKey = OutfieldCommonPreferenceKey | OutfieldSignaturePreferenceKey
export type GkPreferenceKey = 'gkDistribution' | 'gkRush' | 'gkQuickRelease' | 'gkSweepHigh'
export type PreferenceKey = OutfieldPreferenceKey | GkPreferenceKey
export type SlotActionPreferences = Partial<Record<PreferenceKey, PreferenceLevel>>

export type Starter = {
  slotId: string
  playerId: string
  role: RoleId
}

export type Lineup = {
  formationId: FormationId
  starters: Starter[]
  bench: string[]
  tactics: Tactics
  /** 赛前选择的战术风格模板（仅用于展开默认指令与标签展示，不直接参与模拟加成）。 */
  tacticalStyle?: import('./pes/tactics.ts').StyleId
  /** 赛前十二项战术指令；缺省时沿用旧五项战术映射。 */
  tacticalInstructions?: import('./pes/tactics.ts').TacticalInstructionsV2
  /** 下场比赛计划（如全力争胜、龟缩防守等）；缺省或 standard 为常规部署。 */
  matchPlan?: import('./pes/match-plan.ts').MatchPlanId
  /** FM 式备选战术槽（最多 3 套：阵型 + 自由摆位 + 职责 + 十二项指令 + 心态，人阵解耦）。 */
  backupTactics?: import('./pes/tactical-plan.ts').BackupTactic[]
  /** FM 式自定义条件比赛计划规则（最多 8 条，按优先级从上到下触发；启用时优先于 matchPlan）。 */
  matchPlanRules?: import('./pes/tactical-plan.ts').MatchPlanRule[]
  /** 旧版定位球战术（角球/任意球/点球主罚人与套路；兼容读取）。 */
  setPiecePlan?: import('./pes/set-piece-plan.ts').SetPiecePlan
  /** 定位球 v2：方案 / 左右侧 / A-B-C-D 职责与逐人指令。 */
  setPieceRoutines?: import('./set-piece-routines.ts').SetPieceRoutines
  /** 玩家自己摆的位置（0–1 归一化坐标），key 是 starter.slotId。没摆过的位置用阵型默认值。 */
  customPositions?: Record<string, { x: number; y: number }>
  /** 玩家在区域边界过渡带手动指定的位置覆盖（slotId -> PitchPosition）。 */
  slotPositions?: Partial<Record<string, PitchPosition>>
  /** 每个首发槽位的 5 档行动偏好覆盖（slotId -> { shoot, dribble, passRisk, cross, forwardRun | gkDistribution, gkRush }）。 */
  slotPreferences?: Partial<Record<string, SlotActionPreferences>>
  /** 赛前开关：开启后离线/未看直播的比赛会按局势自动触发合理的情绪喊话。 */
  autoShout?: boolean
  /** 玩家命名保存的战术配置。 */
  presets?: TacticPreset[]
}

export type TacticPreset = {
  id: string
  name: string
  createdAt: number
  lineup: Omit<Lineup, 'presets'>
}

export type TrainingLogKind = 'action' | 'event' | 'test' | 'system'

export type TrainingLogEntry = {
  action: number
  week: number
  kind: TrainingLogKind
  title: string
  text: string
  gains?: Partial<Record<AttrKey, number>>
  fatigue?: number
}

export type TrainingExchange = {
  week: number
  opponentId: string
  opponentName: string
  /** 开赛时双方的RANK（首发 CA 之和，对手按基础卡算）。 */
  ownRating?: number
  opponentRating?: number
  homeScore: number
  awayScore: number
  result: 'win' | 'draw' | 'loss'
}

export type TrainingSkillChoice =
  | { source: 'book'; id: SkillBookId; tier: LegendBookTier }
  | { source: 'teammate'; id: SkillId; mentor: Pick<Player, 'id' | 'name' | 'positions' | 'skillTiers'> }
  | { source: 'basic'; id: SkillId }

export type TrainingSession = {
  /** 开训时固定隐藏属性上限版本；无此字段的旧课程继续使用 20。 */
  hiddenCeilingVersion?: 1 | 2
  /** 本轮开始时消耗的培养点，结束或中途取消均不退。 */
  qualityBonusPoints?: 0 | 10 | 20 | 30
  /** 无此字段的旧课程继续使用旧行动规则。 */
  scheduleVersion?: 1
  /** 陪练队友：开局选定的其他 6 名队友，只给本次培养的主角加成长，不消耗精力也不涨属性。 */
  partnerIds?: string[]
  scheduleSeed?: number
  /** Role snapshot used to keep match-training rewards stable throughout the course. */
  matchRole?: RoleId
  lowMoodWeeks?: number[]
  exchangeMatches?: TrainingExchange[]
  playerId: string
  seed: number
  candidate: Player
  /** 当前所属俱乐部的奖杯上限加成；夺冠后会同步到进行中的培养。 */
  cupCeilingBonus?: number
  /** 本轮开训时绑定的传奇教练俱乐部；旧课程不补写。 */
  legendCoachClubId?: string
  /** 本轮携带的技能书快照；书不消耗。 */
  books?: LegendBook[]
  /** 已抽出的交流赛后选项及同一行动等待处理的普通事件，均随存档保存。 */
  pendingBookChoices?: LegendBook[]
  /** 新版交流赛技能候选；包含来源与队友快照，读档不重新抽签。 */
  pendingSkillChoices?: TrainingSkillChoice[]
  /** 本轮随机挑出的最多五名技能来源，仅能来自共同培养的队友。 */
  skillTeacherIds?: string[]
  queuedEventId?: string
  academyLevel?: number
  stadiumLevel?: number
  /** 培养快照里的设施阶段；旧存档/旧课程可能缺新增的两个设施。 */
  facilityLevels?: Partial<Pick<EconomyState, FacilityId>>
  /** 设施快照用的是“阶段”（1–25）还是旧存档的“等级”（1–5）。 */
  facilityStageVersion?: number
  baseVersion: number
  /** 培养完成后生成的球员卡。 */
  cardId?: string
  /** 旧培养无此字段，仍按 18 次完成。 */
  actionsTotal?: number
  action: number
  fatigue: number
  energy: number
  routeId: RouteId | null
  routePoints: number
  flags: string[]
  eventCounts: Record<string, number>
  lastEventAction: Record<string, number>
  trained: Partial<Record<AttrKey, number>>
  trainedSinceEvent: Partial<Record<AttrKey, number>>
  focusHistory: AttrKey[]
  pendingEventId: string | null
  pendingEventAction: number | null
  log: TrainingLogEntry[]
  completed: boolean
  startedAt: number
}

export type EventCategory = 'mainline' | 'training' | 'personality' | 'teammate' | 'pressure' | 'chain' | 'other'

export type EventEffect = {
  text?: string
  attrs?: Partial<Record<AttrKey, number>>
  /** 直接按存档刻度发放的固定属性净增（如传奇之星彩色事件 +100），不经事件倍率/建筑/心情缩放，仍受上限约束。 */
  flatAttrs?: Partial<Record<AttrKey, number>>
  fatigue?: number
  route?: { id: RouteId; points: number }
  routeOwn?: number
  skill?: SkillId
  bookSkill?: { id: SkillBookId; tier: LegendBookTier }
  routeSkill?: boolean
  position?: { pos: Position; amount: number }
  personality?: Partial<Personality>
  flags?: string[]
}

export type EventCheck = {
  attrs: AttrKey[]
  base?: number
  scale?: number
}

export type EventBranch = {
  chanceText: string
  check?: EventCheck
  p?: number
  success: EventEffect
  failure: EventEffect
}

export type EventOption = {
  id: string
  label: string
  hint: string
  effect?: EventEffect
  branch?: EventBranch
  /** 传奇技能书：动态概率由 bookLearnChance() 计算，不走 branch 的线性公式。 */
  book?: { id: SkillBookId; tier: LegendBookTier }
  /** 交流赛后的技能学习（含书、队友和基础技能）。 */
  trainingSkill?: TrainingSkillChoice
  /** 传奇之星隐藏事件：100% 继承同位置真实球星的彩虹招牌技能。 */
  rainbowInherit?: { skill: SkillId; starName: string }
}

export type EventTrigger = {
  minAction?: number
  maxAction?: number
  latestAction?: number
  minAttrs?: Partial<Record<AttrKey, number>>
  trained?: Partial<Record<AttrKey, number>>
  trainedAny?: Partial<Record<AttrKey, number>>
  trainedSince?: Partial<Record<AttrKey, number>>
  trainedSinceAny?: Partial<Record<AttrKey, number>>
  minFatigue?: number
  route?: RouteId
  routeMin?: number
  noRoute?: boolean
  prior?: string[]
  flag?: string
  playerCategory?: 'field' | 'gk'
}

export type EventDef = {
  id: string
  title: string
  category: EventCategory
  /** 特殊视觉稀有度（如传奇之星触发的彩色事件）。 */
  rarity?: 'rainbow'
  chain?: string
  stage?: number
  mainline?: boolean
  priority?: number
  weight: number
  once?: boolean
  cooldown?: number
  trigger: EventTrigger
  maxTimes?: number
  mutex?: string[]
  text: string
  options: EventOption[]
}

export type MatchTeamStats = {
  possession: number
  passes: number
  passesCompleted: number
  shots: number
  shotsOnTarget: number
  goals: number
  interceptions: number
  tackles: number
  fouls: number
  corners: number
  xg: number
  distance: number
  yellowCards: number
  redCards: number
}

export type PlayerMatchStats = {
  playerId: string
  sourceId?: string
  name: string
  side: 'home' | 'away'
  /** 本场出场位置（详细球场位置或大区位置，旧战报可缺省）。 */
  position?: DetailedPosition | Position
  /** 本场出场职责小类（用于首次达 50% 默契时按职责组合随机羁绊，旧战报可缺省）。 */
  role?: RoleId
  number?: number
  height?: number
  appearanceId?: string
  minutes: number
  /** 开球或替补入场所用的风格路线；旧战报缺省。 */
  styleImprintId?: StyleImprintId
  /** 确认符合所选路线且动作成功的次数；未完成的射门或传球不计。 */
  styleImprintActions?: number
  /** Display minutes (0-90), used to measure actual overlap between teammates. */
  onMinute?: number
  offMinute?: number
  passes: number
  passesCompleted: number
  shots: number
  /** 以下高级数据只在完整记录的比赛中存在；旧战报缺省表示未知，而非零。 */
  shotsOnTarget?: number
  xg?: number
  chancesCreated?: number
  chancesConverted?: number
  xa?: number
  tackleAttempts?: number
  saves?: number
  /** 门将在场期间失球数（旧战报缺省时可由比分与出场时长推导）。 */
  goalsConceded?: number
  /** 门将在场期间面对射正的预期失球之和（xGOT）。 */
  xgConceded?: number
  /** 门将出击摘球 / 没收高空球次数。 */
  claims?: number
  /** 赛后按本场事件计算的 1–10 分游戏评分。 */
  rating?: number
  goals: number
  /** 助攻：进球前最后一次成功传球。旧战报没有这一项。 */
  assists?: number
  tackles: number
  interceptions: number
  distance: number
  staminaLeft: number
  touches: number
  yellowCards?: number
  redCards?: number
}

export type SkillMatchStat = {
  skillId: SkillId
  playerId: string
  side: 'home' | 'away'
  name: string
  conditions: number
  applied: number
}

export type FailureReason = 'unrecognized' | 'misjudged' | 'position_timing' | 'execution'

export type FailureStat = {
  reason: FailureReason
  count: number
  examples: string[]
}

export type ShotChanceType = 'open_goal' | 'clear_chance' | 'box_open' | 'normal' | 'difficult' | 'penalty' | 'free_kick' | 'header'

export type ShotChanceDetail = {
  type: ShotChanceType
  label: string
  base: number
  floor: number
  ceiling: number
  goalBase: number
  distance: number
  angle: number
  pressure: number
  blockers: number
  reason: string
}

export type MatchBrawlMeta = {
  modifiers: string[]
  doubleClutchAfterClock?: number
  pitchDims?: { length: number; width: number; goalHalf: number; goalHeight: number }
  rawScore?: { home: number; away: number }
}

export type GoalDetail = {
  playerId: string
  playerName: string
  side: 'home' | 'away'
  clock: number
  half: 1 | 2
  origin: { x: number; y: number }
  distance: number
  bodyPart: 'left' | 'right' | 'head'
  technique: 'power' | 'placed' | 'header'
  situation: 'open' | 'penalty' | 'free_kick'
  chance?: ShotChanceType
  target: 'top_left' | 'top_center' | 'top_right' | 'bottom_left' | 'bottom_center' | 'bottom_right'
  /** 助攻者；点球、单干或对方失误造成的进球没有。 */
  assistId?: string
  assistName?: string
  appearanceId?: string
  height?: number
  number?: number
  assistAppearanceId?: string
  assistHeight?: number
  assistNumber?: number
}

export type CommentaryEntry = {
  seq: number
  clock: number
  half: 1 | 2
  type: MatchLogEntry['type']
  team: 'home' | 'away' | 'none'
  text: string
  score: { home: number; away: number }
  shootoutScore?: { home: number; away: number }
}

export type ShoutKind =
  | 'encourage'
  | 'praise'
  | 'demand_more'
  | 'fire_up'
  | 'focus'
  | 'calm_down'
  | 'no_pressure'
  | 'berate'

export type ShoutMood =
  | 'inspired'
  | 'fired_up'
  | 'focused'
  | 'composed'
  | 'unmoved'
  | 'confused'
  | 'pressured'
  | 'frustrated'

export type PlayerShoutState = {
  kind: ShoutKind
  mood: ShoutMood
  delta: number
  attrs: AttrKey[]
  /** 传奇教练对主属性的临时评分覆盖；不写入球员属性。 */
  coachDeltas?: Partial<Record<AttrKey, { value: number; expiresAt: number; fallback?: number }>>
  appliedAt: number
  expiresAt: number
  targeted?: boolean
  staminaDrainMul?: number
}

export type ScheduledMatchShout = {
  id: string
  side: 'home' | 'away'
  kind: ShoutKind
  atClock: number
  /** 直播提交时钟，用于重算时保留提交前已经执行的自动喊话。 */
  requestedAtClock?: number
  clientRequestId?: string
  targetPlayerId?: string
  auto?: boolean
}

export type MatchShoutReaction = {
  playerId: string
  sourceId: string
  name: string
  mood: ShoutMood
  delta: number
}

export type MatchShoutRecord = {
  clock: number
  scheduledId?: string
  minute: number
  side: 'home' | 'away'
  kind: ShoutKind
  targetPlayerId?: string
  targetName?: string
  auto?: boolean
  positiveCount: number
  neutralCount: number
  negativeCount: number
  dugoutFeedback: string
  legendCoach?: { name: string; skill?: string }
  reactions: MatchShoutReaction[]
}

export type MatchLogEntry = {
  seq: number
  clock: number
  half: 1 | 2
  type:
    | 'kickoff'
    | 'pass'
    | 'dribble'
    | 'shot'
    | 'tackle'
    | 'contest'
    | 'goal'
    | 'save'
    | 'block'
    | 'miss'
    | 'out'
    | 'foul'
    | 'injury'
    | 'setpiece'
    | 'penalty'
    | 'half'
    | 'full'
    | 'sub'
    | 'tactic'
    | 'shout'
    | 'info'
  team: 'home' | 'away' | 'none'
  playerId?: string
  text: string
  probabilities?: Record<string, number>
  ratings?: Record<string, number>
  shotChance?: ShotChanceDetail
  roll?: number
  reason?: FailureReason
  skill?: { id: SkillId; condition: boolean; text: string }
  injury?: { personId: string; recoveryDays: number; recoverAt?: number }
  card?: 'yellow' | 'red'
  offside?: boolean
  goal?: GoalDetail
  /** 场边喊话明细，供 2D 球场气泡与复盘展示。 */
  shout?: {
    kind: ShoutKind
    targetPlayerId?: string
    targetName?: string
    positiveCount: number
    neutralCount: number
    negativeCount: number
    legendCoach?: MatchShoutRecord['legendCoach']
    reactions: MatchShoutReaction[]
  }
  /** 射门落点（球门线上的具体位置），回放据此把球踢向角落而不是球门正中。 */
  shotAim?: { x: number; y: number }
  /** 点球大战逐球结算（区别于比赛中的点球）。 */
  shootoutKick?: {
    goal: boolean
    outcome?: 'goal' | 'save' | 'post' | 'wide'
    targetY?: number
  }
  snapshot?: MatchSnapshot
}

export type MatchPlayerSnapshot = {
  id: string
  name: string
  number: number
  side: 'home' | 'away'
  x: number
  y: number
  stamina: number
  position: Position
  onPitch: boolean
}

export type MatchSnapshot = {
  clock: number
  half: 1 | 2
  score: { home: number; away: number }
  ball: { x: number; y: number; ownerId?: string }
  players: MatchPlayerSnapshot[]
}

export type MatchRecord = {
  id: string
  seed: number
  createdAt: number
  /** 这场比赛属于第几赛季；旧战报没有这一项，只用于球员数据统计。 */
  seasonIndex?: number
  /** 常规 90 分钟对应的逻辑秒数。 */
  durationSeconds?: number
  /** 真实加时及逐球动画的结束时钟；旧赛果缺省。 */
  playbackSeconds?: number
  isLeague: boolean
  /** PvE 模式；联赛和旧战报没有。 */
  mode?: MatchMode
  /** 巅峰之路关卡；仅 mode = peak。 */
  stage?: number
  /** 杯赛 id / 场次 id；仅 mode = cup。 */
  cupId?: string
  cupFixtureId?: string
  /** 国家队活动保留原球队 ID；单独标明当前教练的主客方向。 */
  classicCupSide?: 'home' | 'away'
  /** 次回合总比分，按本场主客方向。 */
  aggregateScore?: { home: number; away: number }
  round?: number
  homeId: string
  awayId: string
  homeName: string
  awayName: string
  score: { home: number; away: number }
  shootout?: { home: number; away: number }
  result: 'win' | 'draw' | 'loss'
  stats: { home: MatchTeamStats; away: MatchTeamStats }
  playerStats: PlayerMatchStats[]
  skillStats: SkillMatchStat[]
  failureStats: FailureStat[]
  keyEvents: MatchLogEntry[]
  commentary?: CommentaryEntry[]
  goalDetails?: GoalDetail[]
  /** S8 绿茵变异大乱斗元信息（供像素高光与战报渲染大球门与双倍绝杀角标）。 */
  brawlMeta?: MatchBrawlMeta
  decisionStats?: { recognized: number; missed: number; choices: Record<string, number>; missedChances?: number; missedChanceExamples?: string[] }
  instructions: MatchInstruction[]
  lineup: Lineup
  opponentId: string
  autoSimulated?: boolean
  /** 联机联赛：服务器留着开球时的引擎初始状态，可以在复盘页 2D 重看整场（`GET /api/match/replay`）。 */
  hasReplay?: boolean
  /** 联机联赛赛后技能书掉落（只给真人执教的球队，服务器判定）。 */
  bookDrops?: LeagueBookDrop[]
  styleImprintGains?: StyleImprintGain[]
  /** 联机精简模式：文字解说、关键事件、技能统计等复盘明细按需从 /api/match/record 拉取。 */
  detailDeferred?: true
  /** S5 起正式比赛的完整环境快照；旧战报/旧回放缺省 = 标准环境。 */
  environment?: import('./match/environment.ts').MatchEnvironment
}

export type MatchInstruction = {
  step: number
  kind: 'sub' | 'tactic' | 'shout' | 'auto_subs'
  autoReason?: 'injury' | 'timed' | 'stamina' | 'tactical' | 'plan' | 'ai' | 'auto_shout'
  side?: 'home' | 'away'
  outId?: string
  inId?: string
  role?: RoleId
  tactics?: Tactics
  mentality?: MatchMentality
  formationId?: FormationId
  planRuleName?: string
  shoutKind?: ShoutKind
  targetPlayerId?: string
  /** kind = auto_subs：教练赛中修改的自动换人计划（供服务器重算核验）。 */
  plan?: AutoSubPlan
}

export type Fixture = {
  derbyLabel?: string
  formations?: [string, string]
  round: number
  homeId: string
  awayId: string
  isPlayer: boolean
  played: boolean
  score?: { home: number; away: number }
  matchId?: string
  shootout?: { home: number; away: number }
  gameDay?: number
  kickoffAt?: number
  autoSimulated?: boolean
  /** 本场进球与助攻（含 AI 对 AI），供射手榜/助攻榜统计。 */
  scorers?: { playerId: string; name: string; goals: number; teamId?: string }[]
  assisters?: { playerId: string; name: string; assists: number; teamId?: string }[]
  /** 服务器共享世界中首次提交这场真实比赛的教练 ID。 */
  reportedBy?: string
}

export type SeasonTableRow = {
  teamId: string
  played: number
  won: number
  drawn: number
  lost: number
  gf: number
  ga: number
  points: number
  /** S5 FFP 违规扣除的联赛积分（仅 > 0 时存在）。 */
  pointsDeducted?: number
}

export type SeasonState = {
  awardRace?: import('./season-honours.ts').AwardRace
  honours?: import('./season-honours.ts').SeasonHonours
  index: number
  round: number
  fixtures: Fixture[]
  table: SeasonTableRow[]
  finished: boolean
  champion: string | null
  playerFinish: number | null
  seed: number
  startedAt: number
  gameDayMs: number
  roundGameDays: number
  divisionId?: string
  tier?: TierId
  conference?: ConferenceId
  clubIds?: string[]
  /** 赛程日历版本：2 = 一天两轮（北京时间 12:00、20:00）。没有的是旧的一天一轮，读档时迁移。 */
  kickoffSchedule?: number
  /** 单机“跳至比赛日”累计把存档时钟往前拨了多少毫秒；开赛时间点按存档时钟算（联机永远是 0）。 */
  clockShift?: number
  /** 联机精简模式：本赛区赛程与 game.season.fixtures 相同，客户端接收后直接复原。 */
  fixturesFromSeason?: true
  /**
   * S5 起正式联赛的 38 轮环境排期（风/场地/天气）。旧存档缺省 = 标准环境，
   * 不回溯回填已赛轮次；由世界种子 + 赛季 + 赛区 + 排期版本确定后随存档保存。
   */
  environmentPlan?: import('./match/official-environment.ts').LeagueEnvironmentPlan
}

export type AITeamDef = PublicClubCosmetics & {
  id: string
  name: string
  /** 真实球队的英文名；冠军联赛的球队和自定义队名没有这一项。 */
  enName?: string
  short: string
  color: string
  accent: string
  style: string
  formationId: FormationId
  tactics: Tactics
  strength: number
  playerNames: string[]
}

export type AITeam = AITeamDef & {
  lineup: Lineup
  players: Player[]
  /** 巅峰之旅 221 关起的对手教练场上加成（属性点，只影响本场比赛）。 */
  coachBonus?: import('./data/peak-coach.ts').PeakCoachBonus
  legendCoachClubId?: string
  starPlayerIds: string[]
  isPlayer?: boolean
  tier?: TierId
  conference?: ConferenceId
  starCount?: number
  /** 内部机制：传奇教练本赛季的磨合名单缓存（见 legend-coach-bond.ts），按赛季号失效重算。 */
  coachBond?: CoachBondDesignation
}

export type FacilityId = 'stadium' | 'academy' | 'medical' | 'shop' | 'sponsor' | 'psychology' | 'tactics' | 'analytics' | 'weather'

export type EconomyState = {
  balance: number
  /** 支持球队的球迷人数，随联赛赛果增长；旧存档由 economyOf 补齐。 */
  fans: number
  /** 最近一次结算的实际收入，供俱乐部界面显示。 */
  lastRoundIncome?: number
  /** 已经发过排名奖金的赛季序号；防止重复发放。 */
  prizeSeason?: number
  /** 最近一次拿到的排名奖金。 */
  lastPrize?: number
  lastFanChange?: number
  /** 欠球员的工资（发薪时余额不够的部分）；不为 0 时球员在比赛里只发挥一半。 */
  wageArrears?: number
  /** S5 FFP 和解欠税账本（> 0 时限制扩张引援，合规执行每轮净收入 30% 偿还）。 */
  ffpTaxArrears?: number
  /** 最近一轮被扣除的 FFP 奢侈税实付额。 */
  lastFfpTax?: number
  /** 最近一轮被扣缴的 FFP 联赛毛收入。 */
  lastFfpRevenueWithheld?: number
  /** S5 跨季转会分期到期未足额扣款的转会欠债（> 0 时禁止买人/租入/竞拍）。 */
  transferDebtArrears?: number
  /** 设施用的是“阶段”数值（1–25）；2 表示已从旧的 1–5 等级迁移过；3 加了心理/战术两座设施；4 加了运动科学实验室与全天候训练基地。 */
  stageVersion?: number
  stadium: number
  academy: number
  medical: number
  /** 球迷商店：只提高每轮收入，不再给属性成长。 */
  shop: number
  /** 赞助商：只提高每轮收入，不再给属性成长。 */
  sponsor: number
  /** 心理辅导室：团队合作、镇定、决断成长。 */
  psychology: number
  /** 战术研究室：视野、预判、无球跑动、防守站位成长。 */
  tactics: number
  /** 运动科学实验室：解锁本队球员主/隐藏属性上限透视，满级联动球探优惠与外派次数。 */
  analytics: number
  /** 全天候训练基地：全队场地/天气/强风适应减免，高级提供主场极端天气防护。 */
  weather: number
  /** S6 绿茵专项训练综合体（位置专项馆 LV0–20 与全局固定单施工队任务）。 */
  positionComplex?: PositionComplexState
  lastIncomeRound: number
}

export type PositionFacilityId = 'st' | 'cb' | 'cm' | 'w' | 'gk' | 'conditioning'

export type PositionFacilityUpgradeJob = {
  wing: PositionFacilityId
  targetLevel: number
  startedAt: number
  finishAt: number
}

export type PositionComplexState = {
  levels: Partial<Record<PositionFacilityId, number>>
  /** 已解锁的施工队数量（默认 1，最多 3；第 2 支 300 万、第 3 支 500 万，永久保留）。 */
  builders?: number
  /** 兼容旧存档的单任务字段（同步为 activeJobs[0]）。 */
  activeJob?: PositionFacilityUpgradeJob
  /** 当前并行施工中的专项场馆任务列表（数量 ≤ builders，同一场馆不可重复并发）。 */
  activeJobs?: PositionFacilityUpgradeJob[]
}

export type MatchMode = 'friendly' | 'legend' | 'cup' | 'peak'

export type PveLegendRecord = {
  played: number
  won: number
  drawn: number
  lost: number
  goals: number
  conceded: number
}

export type PvePeakHistoryEntry = {
  stage: number
  at: number
  matchId?: string
  won: boolean
  score?: { home: number; away: number }
}

export type CupRunStatus = 'active' | 'eliminated' | 'champion' | 'void'

export type CupTableRow = {
  teamId: string
  played: number
  won: number
  drawn: number
  lost: number
  gf: number
  ga: number
  points: number
}

export type CupFixture = {
  id: string
  round: number
  homeId: string
  awayId: string
  played: boolean
  score?: { home: number; away: number }
  shootout?: { home: number; away: number }
  matchId?: string
}

export type CupTie = {
  id: string
  round: 'r16' | 'qf' | 'sf' | 'final'
  legs: CupFixture[]
  aggregate?: { home: number; away: number }
  shootout?: { home: number; away: number }
  winnerId?: string
}

export type CupGroupState = {
  index: number
  teamIds: string[]
  fixtures: CupFixture[]
  table: CupTableRow[]
}

export type CupRun = {
  cupId: string
  /** New runs reference the immutable season pool instead of duplicating full squads. */
  seasonPool?: boolean
  seasonIndex: number
  status: CupRunStatus
  stage: 'group' | 'r16' | 'qf' | 'sf' | 'final' | 'done'
  participants: Record<string, { name: string; kind: 'player' | 'world' | 'random'; defId?: string; snapshot?: AITeam }>
  groups: CupGroupState[]
  playerGroupIndex: number
  /** 小组赛当前轮次（1–3）。 */
  groupRound: number
  qualifiers?: string[]
  knockout?: { round: 'r16' | 'qf' | 'sf' | 'final'; ties: CupTie[] }
  /** 完整淘汰赛路径，当前轮也保留在其中。 */
  rounds?: { round: 'r16' | 'qf' | 'sf' | 'final'; ties: CupTie[] }[]
  finalMatchId?: string
}

export type TrophyRecord = {
  cupId: string
  cupName: string
  seasonIndex: number
  wonAt: number
  finalOpponent: string
  finalScore: { home: number; away: number }
  finalShootout?: { home: number; away: number }
  /** 首次夺冠时发放的俱乐部主属性上限奖励。 */
  ceilingBonus?: number
  /** 首次夺冠时发放的专属技能书奖励（如传奇杯《传奇之星》彩书）。 */
  rewardBook?: LegendBook
  /** 本届额外夺冠金币（不含每场参赛金）。 */
  goldPrize?: number
  matchId?: string
}

export type PvePeakReward = {
  claimedAt: number
  playerId: string
  templateId: string
  name: string
  ca: number
  pa: number
}

export type PveState = {
  legends: Record<string, PveLegendRecord>
  /** 传奇挑战开赛时消耗的现实自然日（北京时间 00:00 重置）次数；旧存档缺省表示尚未记录。 */
  legendDailyAttempts?: { day: number; count: number }
  /** 所有传奇挑战共用的递增开赛序号，用于不重复的种子和战报 ID。 */
  legendAttemptCounter?: number
  peak: {
    cleared: number
    /** 最高挑战过的关卡（开赛即记录，未通关也保留）。 */
    challenged?: number
    history: PvePeakHistoryEntry[]
    /** 开赛时消耗的游戏日次数；旧存档缺省表示尚未记录。 */
    dailyAttempts?: { day: number; count: number }
    /** 所有巅峰比赛共用的递增开赛序号，用于不重复的种子和战报 ID。 */
    attemptCounter?: number
    reward50?: PvePeakReward
    /** 旧版已领取的整十关奖励；新版也保留其特殊奖励的去重标记。 */
    claimedMilestones?: number[]
    /** 每关奖励迁移版本；2 表示采用分关奖励。 */
    stageRewardVersion?: 2
    /** 已发放或由旧里程碑覆盖的关卡，保证重试和迁移不重复。 */
    claimedStageRewards?: number[]
    /** 单属性上限 +100 的突破卡库存。 */
    breakthroughCards?: number
  }
  cups: Record<string, CupRun>
  /** Season-opening opponents; only the current season is retained. */
  cupSeason?: import('./cup.ts').CupSeasonState
  /** 联机浏览器视图：需要时从服务器取得冻结对手，不在本地重建。 */
  cupSeasonDeferred?: true
  cupHistory?: CupRun[]
  /** 已获得的俱乐部奖杯上限加成，每种杯赛只计一次。 */
  cupCeilingClaims?: Partial<Record<string, true>>
  /** 正式杯赛金币发放账本：按比赛或赛季/杯赛去重。 */
  seasonCupGoldClaims?: Record<string, number>
  /** 已检查旧版已公布比赛并补发过杯赛奖金。 */
  seasonCupGoldVersion?: 1
  /** Ceiling migration version; 3 preserves ambiguous legacy ceilings and repairs v2 deductions. */
  cupCeilingVersion?: number
  /** 旧版已直接修改的上限原始值备份；旧档有转会或截断时可追溯。 */
  legacyCupCeilings?: Record<string, Attributes>
  trophies: TrophyRecord[]
}
export type ChemistryBondTier = 1 | 2 | 3

export type ChemistryBondEffectId =
  | 'through_feed'
  | 'one_two_wall'
  | 'first_time_finish'
  | 'long_launch'
  | 'cutback_strike'
  | 'aerial_link'
  | 'hold_layoff'
  | 'flank_drive'
  | 'box_decoy'
  | 'counter_press'
  | 'cover_tackle'
  | 'aerial_wall'
  | 'box_block'
  | 'offside_cut'
  | 'press_buildup'
  | 'clutch_link'

export type PairChemistryBond = {
  /** 首次达 50% 觉醒时两位球员的职责小类（与 PairChemistry.players [a, b] 一一对应）。 */
  roles: [RoleId, RoleId]
  /** 该职责小类组合池中随机抽中的流派 ID（永久绑定该对球员）。 */
  variantId: string
  /** 技能书式触发机制 ID。 */
  effectId: ChemistryBondEffectId
  /** 默契技能中文名（如「断球快发」「手术刀喂饼」「防空双塔」）。 */
  label: string
  /** 触发条件说明（展示于 UI）。 */
  condition: string
  /** 效果说明（不含具体百分比数字，UI 拼接 `+pct%` 展示）。 */
  desc: string
  /** 当前已解锁档位（1: 50%+, 2: 80%+, 3: 100%）。 */
  tier: ChemistryBondTier
  /** 当前生效技能增益百分比（保留 1 位小数，如 2.4、6.8、11.3 表示 +2.4%、+6.8%、+11.3%）。 */
  pct: number
}

export type PairChemistry = {
  players: [string, string]
  minutes: number
  training: number
  lastAt: number
  trainingAt?: number
  trainingToday?: number
  /** 首次达到 50% 时按双方职责小类随机生成的羁绊，80%/100% 时升级百分比。 */
  bond?: PairChemistryBond
}

export type Chemistry = Record<string, PairChemistry>

export type ShopState = {
  seasonItemPurchases?: Record<number, Partial<Record<string, number>>>
  /** 当前可用商店点数（跨赛季累计不清零）。 */
  points: number
  /** 已发放过赛季排名点数的赛季编号 → 获得点数（按赛季去重）。 */
  seasonClaims: Record<number, number>
  /** 已发放过巅峰之路点数的关卡号列表（1..100，用于首通发奖与已通关玩家自动补发去重）。 */
  peakClaimedStages: number[]
  /** 巅峰之路已累计发放过的商店点数（用于调高巅峰点数后的差额补发与幂等校验）。 */
  peakPointsAwarded?: number
  /** 最近一次赛季结算获得的商店点数。 */
  lastSeasonPoints?: number
  /** 最近一次老存档巅峰之路自动补发的商店点数。 */
  lastPeakBackfill?: number
}

export type BoardAmbition = 'safe' | 'expected' | 'ambitious'
export type BoardFocus = 'balanced' | 'league' | 'cup'
export type BoardGrade = 'S' | 'A' | 'B' | 'C' | 'D'
export type BoardCupStage = 'none' | 'qualified' | 'r16' | 'qf' | 'sf' | 'final' | 'champion'
export type BoardCupId = 'community' | 'league' | 'champions'

export type BoardGoalOption = {
  ambition: BoardAmbition
  label: string
  leagueTarget: number
  cupId: BoardCupId
  cupTarget: BoardCupStage
  transferGrant: number
  facilityGrant: number
  wageCap: number
  meetBonus: number
  exceedBonus: number
}

export type BoardSeasonMandate = {
  seasonIndex: number
  tier: TierId
  powerRank: number
  totalClubs: number
  /** 赛季初评估时的球队 RANK（首发最强卡 CA 之和）。 */
  teamRating?: number
  ambition: BoardAmbition
  /** 董事会考核重心（缺省等价 balanced：联赛 70% / 杯赛 30%；league 85/15；cup 50/50）。 */
  focus?: BoardFocus
  leagueTarget: number
  cupId: BoardCupId
  cupTarget: BoardCupStage
  /** 本赛季董事会初始拨付的转会预算。 */
  initialTransferBudget: number
  /** 本赛季当前剩余可用转会预算（买人扣减、卖人按留存率回流、滑块可与工资帽互转）。 */
  transferBudget: number
  /** 本赛季董事会初始拨付的设施预算。 */
  initialFacilityBudget: number
  /** 本赛季当前剩余可用设施预算（仅设施升级消耗，不与转会/工资帽互通）。 */
  facilityBudget: number
  /** 本赛季初始基础工资帽（每轮）。 */
  initialWageCap: number
  /** 当前基础工资帽（每轮，可通过滑块与转会预算按 38:1 互转；有效工资帽另加商业设施 30% 分成）。 */
  wageCap: number
  /** 卖人收入回流至转会预算的比例（0.5 / 0.75 / 0.85）。 */
  retentionRate: number
  /** 滑块累计调整到转会预算的净额（正=从工资帽转入转会预算，负=从转会预算转入工资帽）。 */
  sliderShift: number
  /** 达标 / 超额奖金（赛季末考核后发放至余额）。 */
  meetBonus: number
  exceedBonus: number
  /** 本赛季目标档位是否已锁定（第 6 轮结束后或手动确认锁定后不可更改）。 */
  locked: boolean
  /** 本赛季三档方案快照，供开季第 1–6 轮切换对比。 */
  options: BoardGoalOption[]
  /** 休赛期预选时的预览目标（仅当换季分完组后该档目标名次/杯赛要求变化时记录，供前 6 轮提醒核对）。 */
  previewTargetBeforeRoll?: {
    powerRank: number
    leagueTarget: number
    cupTarget: BoardCupStage
  }
}

export type BoardOffseasonPreview = {
  nextSeasonIndex: number
  projectedTier: TierId
  confirmed: boolean
  powerRank: number
  totalClubs: number
  /** 休赛期评估时的球队 RANK（首发最强卡 CA 之和）。 */
  teamRating?: number
  budgetMultiplier: number
  wageMultiplier: number
  retentionRate: number
  options: BoardGoalOption[]
  /** 升级杯尚未决出结果时附带的「若升入一级联赛」三档只读参考方案。 */
  promotionOptions?: BoardGoalOption[]
  promotionPowerRank?: number
  promotionTotalClubs?: number
  /** 低信任度（<45）或上季 C/D 评级时锁定「野心档」。 */
  ambitiousLocked?: boolean
  ambitiousLockReason?: string
  /** 信任危机（信任度 <40）时停发下赛季独立转会与设施预算。 */
  inTrustCrisis?: boolean
}

export type BoardEvaluation = {
  seasonIndex: number
  tier: TierId
  ambition: BoardAmbition
  /** 本季考核生效的联赛/杯赛权重重心（旧历史缺省等价 balanced）。 */
  focus?: BoardFocus
  leagueTarget: number
  leagueActual: number
  cupId: BoardCupId
  cupTarget: BoardCupStage
  cupActual: BoardCupStage
  /** 星联杯（跨级杯）本季实际进度（仅作为荣誉加分项，不扣分）。 */
  crossCupActual?: BoardCupStage
  /** 星联杯为本季董事会综合评分贡献的额外加分（0 或正数）。 */
  crossCupBonus?: number
  grade: BoardGrade
  confidenceBefore: number
  confidenceAfter: number
  bonusPaid: number
  nextBudgetMultiplier: number
  /** 因董事会旧问题被一次性免罚：nextBudgetMultiplier 已按 100% 记录，原倍率保存在 originalBudgetMultiplier。 */
  budgetMultiplierWaived?: true
  originalBudgetMultiplier?: number
  summary: string
}

export type BoardState = {
  version: 1
  /** 董事会信任度（15–100，初始 60）。 */
  confidence: number
  /** 最近一次赛季考核评级（直接参与下赛季预算奖惩系数）。 */
  lastGrade?: BoardGrade
  /** 当前赛季激活的董事会目标与独立预算（第 2 赛季起生效）。 */
  current?: BoardSeasonMandate
  /** 休赛期预选的下赛季目标档位（级别已确定时使用；换季时自动生效，未选默认 expected）。 */
  pendingChoice?: BoardAmbition
  /** 休赛期按级别分别预选的目标档位（升级杯未决时可同时为一级/二级各选一套，换季按实际级别生效）。 */
  pendingChoicesByTier?: Partial<Record<TierId, BoardAmbition>>
  /** 休赛期预选的下赛季考核重心（均衡 / 联赛优先 / 杯赛优先；未选默认 balanced）。 */
  pendingFocus?: BoardFocus
  /** 休赛期按级别分别预选的考核重心（升级杯未决时可为不同情景各选一套）。 */
  pendingFocusByTier?: Partial<Record<TierId, BoardFocus>>
  /** 休赛期生成的下赛季目标与预算预览。 */
  offseasonPreview?: BoardOffseasonPreview
  /** 历年董事会考核记录（最新在前，最多保留 20 条）。 */
  history: BoardEvaluation[]
}

export type AchievementClaim = {
  claimedAt: number
  shopPoints?: number
  /** 由 1.0 上线自动补发给已通关老玩家时为 true。 */
  backfilled?: true
}

export type AchievementState = {
  version: 1
  /** 已永久解锁的成就 ID -> 首次解锁时间戳（保留历史战绩高光，且不占用领取状态以便后续补发新奖励）。 */
  unlocked?: Record<string, number>
  /** 成就 ID -> 历史最高进度；独立于达成门槛、解锁时间和领取状态。 */
  bestProgress?: Record<string, number>
  /** 已领取成就 ID -> 领取记录（防重复领取）。 */
  claimed: Record<string, AchievementClaim>
  /** 是否已完成 1.0 上线老存档的巅峰首胜 100 万福利检查（确保幂等）。 */
  welfareBackfillChecked?: boolean
  /** 最近一次为老存档自动补发的 1.0 巅峰首胜福利金额（用于界面提示）。 */
  welfareBackfillMoney?: number
  /** 一次性补偿发放账本：补偿 ID -> 发放时间戳（服务器维护，防重复发放；存档保存时不信任客户端）。 */
  compensations?: Record<string, number>
}

export type GameState = {
  /** Offline only. Online assignments live exclusively on SharedWorld. */
  localTalents?: import('./talents.ts').TalentLedger
  /** 球探总监小妖潜能情报投影（仅运行时按星级派生，联机由服务端下发并在存档提交时剥离）。 */
  chiefScoutIntel?: import('./chief-scout-intel.ts').ChiefScoutIntel
  talentNews?: { id: string; name: string; player: string; at: number }[]
  youthEliteGuidanceTickets?: number
  youthRefreshTickets?: number
  minorInjuryHealTickets?: number
  /** 专业医疗团队：购买后进入库存，可对剩余伤停超过 24 小时的球员缩短至 24 小时。 */
  proMedicalTeamTickets?: number
  /** 商店兑换的各主属性突破书库存（跨赛季保留，按属性名计数）。 */
  attrBreakthroughBooks?: Partial<Record<AttrKey, number>>
  cosmetics?: ClubCosmeticsState
  /** S3 起的赛季活动状态（S3 十二码之夜 / S4+ TCG 星秀轮抽杯）。 */
  seasonEvents?: import('./events/season-events.ts').SeasonEventsState
  predictions?: import('./events/match-prediction.ts').PlayerPredictionState
  /** 单机活动赛区；联机版本保存在共享世界，不接受客户端上传。 */
  classicCup?: import('./events/classic-cup.ts').ClassicCup
  /** 单机国家队杯的开球快照用于跨会话回放。 */
  classicCupReplays?: Record<string, import('./match/types.ts').MatchState>
  /** 各季唯一完赛档位；奖励内容配置后可按领取标记幂等发放。 */
  classicCupFinishes?: Record<number, { finish: import('./events/classic-cup.ts').ClassicFinish; recordedAt: number; rewardClaimedAt?: number }>
  /** 独立青训营；缺省旧档首次进入时初始化一次。 */
  youth?: YouthState
  /** 技能书商店点数与领取账本；旧档首次进入时初始化并补发已通关巅峰关卡点数。 */
  shop?: ShopState
  /** 俱乐部成就领取账本与 1.0 福利补发状态。 */
  achievements?: AchievementState
  /** 俱乐部董事会目标、独立转会/设施预算、工资帽与考核记录（第 2 赛季起激活）。 */
  board?: BoardState
  scoutReports?: ScoutReport[]
  /** 球探外派寻人任务（发掘不在当前自由市场的球员，方案 A：先验货再引爆竞拍）。 */
  scoutExpeditions?: ScoutExpedition[]
  /** 球探外派每日次数计数（按北京时间自然日重置）。 */
  scoutExpeditionDaily?: { day: number; used: number }
  /** 全俱乐部共用的回收培养点；旧档不存在时为 0。 */
  trainingPoints?: number
  version: number
  createdAt: number
  seed: number
  clubName: string
  /** 培养页的自动培养设置。 */
  /** 旧存档的全局自动培养设置：没有单独设置过的球员用它当默认值。 */
  trainingAuto?: TrainingAutoConfig
  /** 按球员保存的自动培养策略和“自动培养”开关。 */
  trainingAutoByPlayer?: Record<string, TrainingAutoConfig>
  economy?: EconomyState
  market?: { listings: { player: Player; price: number; listedRound?: number }[]; lastSettledRound: number }
  roster: Player[]
  lineup: Lineup
  autoSubs?: AutoSubPlan
  training: Record<string, TrainingSession>
  /** 已获得的技能书；每个技能只保留最高稀有度，学习不消耗。 */
  legendBooks?: LegendBook[]
  /** 按球员保存的培养技能书配置，key 为 id:tier。 */
  trainingBooksByPlayer?: Record<string, string[]>
  /** 可跨球员套用的命名技能书方案，不参与进行中的培养。 */
  trainingBookPresets?: TrainingBookPreset[]
  /** 本队球员的自定义显示位置，不参与阵容、培养或比赛结算。 */
  playerDisplayPositions?: Record<string, DetailedPosition>
  /** 每支传奇队“已有彩书后再次获胜”的球迷补偿是否已发；每队只发一次。 */
  legendRepeatFans?: Record<string, true>
  injuries?: Record<string, number>
  /** Sparse relationships between player instances, independent of equipped cards. */
  chemistry?: Chemistry
  /** 每名球员手动锁定的默契搭档 ID 列表（每人最多锁定 3 个，优先激活）。 */
  chemistryLocks?: Record<string, string[]>
  /** 内部机制：玩家俱乐部本赛季的教练磨合名单缓存（见 legend-coach-bond.ts），按赛季号失效重算。 */
  coachBond?: CoachBondDesignation
  /** 最近 20 场的出场分钟（按球员 id，玩家和本联赛 AI 球队的都记），俱乐部判断放不放人用。 */
  appearances?: Record<string, number[]>
  /** AI 俱乐部发来的报价（收件箱）。 */
  transferOffers?: TransferOffer[]
  /** 玩家标记的「非卖品」球员 ID 列表：AI 不会向列表内的球员发起转会报价。 */
  notForSalePlayerIds?: string[]
  /** AI 报价冷却记录：byPlayer 记录球员被拒/过期后的保护截止时间，byClubSeason 记录同赛季已拒过的 AI 俱乐部与球员组合。 */
  offerCooldowns?: {
    byPlayer?: Record<string, number>
    byClubSeason?: Record<string, number>
  }
  transferNews?: MarketReport[]
  /** 联机账号：世界、电脑球队和自由市场由服务器维护，本地不另算。 */
  shared?: true
  /** 自由市场最近一次每日补充是第几个游戏日（单机）。 */
  freeMarketDay?: number
  /** 培养结束、玩家还没决定是否换上的那一份；对应的卡已经在 cards 里。 */
  candidates: Record<string, Player>
  /** 库存：培养出来的所有球员卡。 */
  cards?: PlayerCard[]
  cardSeq?: number
  /** 存档里的名字用的是第几版命名，见 names.ts。 */
  namesVersion?: number
  /** 球星专属特性升级到了第几版，见 names.ts。 */
  traitsVersion?: number
  attrsVersion?: number
  season: SeasonState
  seasonHistory?: SeasonState[]
  aiTeams: AITeam[]
  /** 电脑球队的钱、设施和培养成果；单机世界自己算，联机以服务器的为准。 */
  aiClubs?: Record<string, AIClubState>
  freeStars: Player[]
  matchHistory: MatchRecord[]
  challengeHistory: MatchRecord[]
  /** PvE 进度：传奇战绩、巅峰通关、杯赛/奖杯。旧存档读档时补齐。 */
  pve?: PveState
  tours?: import('./tours/model.ts').Tours
  activeMatch?: ActiveMatchSave
  ui?: { screen: string }
  world?: WorldState
  reserveStars?: Player[]
  suspensions?: Record<string, Suspension>
  yellowCounts?: Record<string, number>
  settings?: GameSettings
  /** S5 FFP 注册薪资帽状态账本。 */
  ffp?: FfpState
  /** S5 跨赛季转会分期 / 二次分成 / 预签 / 租借账本。 */
  transferLedger?: TransferLedger
  /** 进行中的 FM 多轮转会谈判会话（最多保留近期会话）。 */
  negotiationSessions?: TransferNegotiationSession[]
  /** 董事会已审批追加预算的最近赛季号（每季最多 1 次）。 */
  boardExtraBudgetSeason?: number
  /** 本俱乐部球员满意度关系（键为球员 id；离队时结束效力期并删除）。 */
  satisfaction?: Record<string, import('./satisfaction.ts').SatisfactionState>
  /** 满意度效力期编号；同一球员重新加盟会获得新的效力期。 */
  satisfactionSeq?: number
  /** 上季因 FFP >= 2 档累计 >= 19 轮触发的信任度惩罚是否已应用赛季号。 */
  ffpTrustPenaltyAppliedSeason?: number
  /** 待回应的「高价拒绝办公室对话」状态。 */
  offerOfficeDialog?: {
    offerId: string
    playerId: string
    playerName: string
    clubName: string
    tier: TierId
    amount: number
    value: number
    createdAt: number
    suggestedAsking: number
  }
  /** 俱乐部名人堂与退役球衣号码（纯荣誉陈列与号码封存，不提供属性或训练加成）。 */
  hallOfFame?: ClubHallOfFame
  /** S7 宿敌与德比战关系列表（最多 3 个活跃宿敌）。 */
  rivalries?: import('./rivalry.ts').ClubRivalry[]
  rivalryLedger?: import('./rivalry.ts').RivalryLedger
  /** S7 赞助商短期悬赏状态（当前邀约、进行中合约与历史记录）。 */
  sponsorBounty?: import('./sponsor-bounty.ts').SponsorBountyState
  /** S7 俱乐部教练组 / 助教团（4 大幕后席位与赛季候选市场）。 */
  staff?: import('./club-staff.ts').ClubStaffState
}

/** 俱乐部名人堂统计快照（仅统计本俱乐部正式赛：联赛 + 正式赛季杯赛）。 */
export type HallOfFameStats = {
  apps: number
  goals: number
  assists: number
  cleanSheets: number
  saves: number
  /** 随本俱乐部夺得的正式赛事冠军数（联赛冠军 + 正式赛季杯赛冠军）。 */
  titles: number
}

export type HallOfFameStatus = 'active' | 'retired' | 'departed'

export type HallOfFameEntry = {
  playerId: string
  name: string
  enName?: string
  position: Position
  detailedPosition?: DetailedPosition
  /** 效力本俱乐部时的代表号码（0–99）。 */
  shirtNumber: number
  fromSeason: number
  toSeason: number
  /** 巅峰展示 CA（0–1500）。 */
  peakCa: number
  stats: HallOfFameStats
  /** 达成的名人堂资格标签（如「百场功勋」「锋线传奇」「铜墙铁壁」「冠军功臣」）。 */
  reasons: string[]
  /** 教练寄语/铭文（最多 40 字）。 */
  tribute?: string
  status: HallOfFameStatus
  inductedAt: number
  inductedSeason: number
}

/** 退役或离队时自动保存的合资格名人堂候选快照。 */
export type HallOfFameCandidate = {
  playerId: string
  name: string
  enName?: string
  position: Position
  detailedPosition?: DetailedPosition
  shirtNumber: number
  fromSeason: number
  toSeason: number
  peakCa: number
  stats: HallOfFameStats
  reasons: string[]
  status: 'retired' | 'departed'
  archivedAt: number
}

/** 俱乐部封存的退役球衣号码（上限 5 个，支持手动解封传承）。 */
export type RetiredShirtNumber = {
  number: number
  playerId: string
  playerName: string
  enName?: string
  position: Position
  retiredAt: number
  retiredSeason: number
  note?: string
}

/** 战报超期/超量裁剪前自动累加归档的本俱乐部正式赛生涯底账（避免 60 场上限导致百场功勋无法累计）。 */
export type HallOfFameArchivedCareer = {
  seasons?: Record<number, CareerSeason>
  lastNumberAt?: number
  lastNumberSeason?: number
  name: string
  position: Position
  detailedPosition?: DetailedPosition
  lastNumber?: number
  wornNumbers?: number[]
  fromSeason: number
  toSeason: number
  apps: number
  goals: number
  assists: number
  cleanSheets: number
  saves: number
  leagueSeasons: number[]
  officialSeasons: number[]
  cupSeasons: string[]
}

export type CareerSeason = {
  apps: number
  minutes: number
  goals: number
  assists: number
  cleanSheets: number
}

export type ClubRetiree = {
  playerId: string
  name: string
  number: number
  position: Position
  season: number
  stats: HallOfFameStats
  farewell?: { round: number; opponent: string; scored: number; conceded: number; minutes: number }
}

export type ClubHallOfFame = {
  retirees?: ClubRetiree[]
  succession?: Array<{ number: number; legend: string; season: number; successor?: string }>
  entries: HallOfFameEntry[]
  retiredNumbers: RetiredShirtNumber[]
  candidates?: HallOfFameCandidate[]
  /** 历史已被裁剪的正式赛生涯底账（键为 playerId，与现存 matchHistory/challengeHistory 互斥不重复计）。 */
  archivedCareer?: Record<string, HallOfFameArchivedCareer>
}

/** 对外公开的俱乐部名人堂展示数据。 */
export type PublicClubHallOfFame = {
  entries: HallOfFameEntry[]
  retiredNumbers: RetiredShirtNumber[]
}

/** 电脑球队练出来的一张卡：属性是绝对值，评分最高的那张才会被留下。 */
export type AICard = {
  /** 1500 分制的能力评分，和属性一起变；只有更高分的新卡才会替换旧卡。 */
  rating: number
  attrs: Attributes
  /** 培养卡学会的技能及档位；装备时一并同步到球员身上（原始技能保留在 baseSkills）。 */
  skills?: SkillId[]
  skillTiers?: Partial<Record<SkillId, SkillTier>>
  /** 培养卡锁定的球风路线；装备时一并同步到球员身上。 */
  routeId?: RouteId | null
  /** 这张卡属于谁（球员 id 加英文名）。槽位上换了人，旧卡不能套给新人。 */
  owner?: string
}

/** 一支电脑球队的经营状态。设施同样是 1–25 阶段，和玩家的经济系统共用一套函数。 */
export type AICeilingChase = {
  /** 正在全力追逐尚未获得的杯赛上限/传奇杯彩书（杯赛全主力出战、提高抢胜意愿）。 */
  cupAllIn?: boolean
  /** 正在保护尚未解锁的联赛 5/10 连胜上限成就（联赛关键期不轻率轮休主力）。 */
  streakProtect?: boolean
  /** 正在冲击尚未解锁的单场 5 球 / 单季 50 球上限成就（大比分领先不收脚、不提前换下头号射手）。 */
  goalHunt?: boolean
}

export type AIClubState = {
  economy: EconomyState
  /** 还没兑现的培养名额（按游戏日累计的小数）。 */
  progress: number
  /** 阵容槽位（0 起）上最强的那张卡。 */
  cards: Record<string, AICard>
  /** 从转会市场签下、下一场比赛起可以出场的球员。 */
  signings: Player[]
  lastDepthRelease?: string
  trained: number
  upgrades: number
  /** 电脑球队的正式杯赛金币和永久上限加成账本。 */
  seasonCupGoldClaims?: Record<string, number>
  cupCeilingClaims?: Partial<Record<string, true>>
  /** 还没兑现的设施升级名额（按轮累计的小数）；二级慢、顶级快。 */
  upgradeProgress?: number
  /** 这个赛季已经买进几个人（竞拍、签自由球员、挖人、玩家接受报价），按赛季与每日限额：S1–S3 每季 5 人，S4 10 人，S5 起半程 10 人/全季 20 人，每日最多 3 人（玩家接受 AI 报价超额时预支次日名额）。 */
  transfers?: { season: number; bought: number; half?: 1 | 2; halfBought?: number; day?: number; dayBought?: number }
  /**
   * 这一圈培养里已经练过的球员（`id|英文名`）。电脑球队按“原始 CA 从高到低、还没练过的”挑人，
   * 全队都练过一遍后清空重新开一圈；球员离队后自然从名单里剔除。
   */
  trainedOwners?: string[]
  /** 电脑球队的永久技能书库存：商店、赛季解锁和夺冠奖励共用。 */
  books?: LegendBook[]
  /** 最近一次按赛季发放商店技能书的赛季号，用于幂等防重复发放。 */
  booksSeason?: number
  /** 高阶书独立记账，旧存档已领当季金书也可以补齐。 */
  legendBooksSeason?: number
  /** 已完成高阶 AI 存量技能书与卡面技能对齐的赛季号（幂等防重跑）。 */
  skillRefreshSeason?: number
  achievements?: AchievementState
  achievementShopPoints?: number
  sponsorBounty?: import('./sponsor-bounty.ts').SponsorBountyState
  youthEliteGuidanceTickets?: number
  youthRefreshTickets?: number
  cosmetics?: ClubCosmeticsState
  /** 防止同赛季重读、重建阵容时再次提拔。 */
  academyIntakeSeason?: number
  /** 单机跨赛区只存青训球员的原始快照，不为全世界保存整支阵容。 */
  academyGraduates?: Player[]
  /** 联赛积分表轮换后仍需保留生涯胜场。 */
  achievementLeagueWins?: { throughSeason: number; wins: number }
  /** S5 AI FFP 状态账本。 */
  ffp?: FfpState
  /** S5 AI 跨季转会账本。 */
  transferLedger?: TransferLedger
  /** S5 AI 被触发解约金/卖出核心后的定向补强窗口。 */
  replacementNeeds?: Array<{ position: string; season: number; untilRound: number }>
  /** 普通 AI 主教练最近一次 LLM 战术复盘记录（保留教练偏好、按阵容与战绩动态调整阵型和战术）。 */
  llmTacticalReview?: {
    seasonIndex: number
    round: number
    trigger: 'season_open' | 'periodic' | 'slump'
    formationId: FormationId
    tactics: Tactics
    reason: string
    reviewedAt: number
  }
  /** 被真人买走球员后发放的应急补位额度（不受每日 3 人普通限额卡死，仅用于补位与恢复目标编制）。 */
  saleReplacementCredits?: {
    season: number
    credits: number
  }
  /** 近期被真人买走主力的计数（用于主力流失阶梯加价与单日主力限售防挖空）。 */
  starterSales?: {
    season: number
    seasonCount: number
    day: number
    dayCount: number
  }
  /** S5 AI FFP 超帽/拮据主动挂牌清洗球员 ID。 */
  fireSalePlayerIds?: string[]
  /** S5 AI 花钱加练与冲冠 CA 专项突破投资账本（按赛季重置，用于限制单季上限）。 */
  paidInvestment?: {
    season: number
    paidTrainings: number
    breakthroughs: number
    /** 本赛季按主属性分项已购入的属性突破书计数（与玩家商店完全一致：每种主属性每季至多 1 本）。 */
    breakthroughAttrsUsed?: Partial<Record<AttrKey, number>>
    booksBought?: number
    titlePush?: boolean
  }
  /** AI 对当前「俱乐部上限瓶颈」的自我感知与追逐目标（仅包含尚未获得过的杯赛上限与成就上限）。 */
  ceilingGoal?: {
    season: number
    bottlenecked: boolean
    clubBonus: number
    missingClubBonus: number
    targetCups: import('./season-cups.ts').SeasonCupId[]
    targetAchievements: string[]
  }
  /** 超级AI（大模型执教）下达的长期指令：培养重点、设施升级顺序、挂牌出售名单。普通电脑球队没有这一项。 */
  superAi?: import('./super-ai.ts').SuperAiDirectives
  /** S7 顶级财团入驻状态（持续 2 个完整赛季，到期自动清理）。 */
  tycoon?: import('./ai-tycoon.ts').AITycoonTakeover
}

export type MatchContext = {
  isLeague: boolean
  mode?: MatchMode
  stage?: number
  cupId?: string
  cupFixtureId?: string
  /** 小组赛、两回合首回合允许平局；次回合根据总比分决胜。 */
  knockout?: boolean
  /** 传奇挑战：90 分钟平局直接结束，不点球。 */
  allowDraw?: boolean
  /** 挑战赛：满状态入场，不生成新的伤病；默认所有非联赛比赛。 */
  noInjuries?: boolean
  shootoutOffset?: { home: number; away: number }
  /** 战报 ID 的去重键；比赛结果由本次 seed 决定。 */
  recordKey?: string | number
  round?: number
  opponentId: string
  opponentName: string
  seed: number
  homeAway: 'home' | 'away'
  durationSeconds?: number
  offside?: boolean
  /** 比赛环境（风/场地/天气）：目前只有巅峰无尽关卡会带；缺省 = 标准晴夜草皮。 */
  environment?: import('./match/environment.ts').MatchEnvironment
}

export type ActiveMatchSave = {
  context: MatchContext
  engineState: unknown
  instructions: MatchInstruction[]
  lineup: Lineup
  startedAt: number
  elapsedSeconds?: number
  coachPausesLeft: number
  /**
   * 联机联赛/赛季杯的直播回放：比赛已在开球前 30 分钟锁定阵容并由服务器预计算，
   * 这里的 engineState 是开球那一刻的初始状态，浏览器按现实时钟推演整场（约 10 分钟）。
   * 若教练在 85 分钟前发起临场喊话，服务器会把带时间戳的指令写入 liveShouts 并实时重算后半场，
   * 确保双方观战时间线与最终公布赛果逐帧一致。
   */
  preplayed?: boolean
  /** 联机正式赛对应的队列任务 ID，供客户端与服务端对齐直播喊话。 */
  liveJobId?: string
  /** 直播可能续至加时及点球，不向客户端提前提供实际结束时刻。 */
  extendedLive?: true
  /** 联机正式赛中由双方教练在直播期间下达的带时间戳喊话列表。 */
  liveShouts?: ScheduledMatchShout[]
  /** 服务器预生成直播轨迹流的版本指纹；存在时前端直接播放服务端权威帧流，不再本地重算物理。 */
  liveTraceRev?: string
}

export type ReviewRecommendation = {
  title: string
  detail: string
  tone: 'good' | 'warn' | 'bad'
}

export type AutoTrainingPresetId =
  | 'signature'
  | 'max'
  | 'finisher'
  | 'playmaker'
  | 'winger'
  | 'defender'
  | 'gk_stopper'
  | 'gk_sweeper'
  | 'gk_wall'
  | 'custom'

/** 自动培养：按预设流派、属性优先级练，或者把主属性练到最低目标。 */
export type TrainingAutoConfig = {
  enabled: boolean
  /** “自动培养”开关：打开后，这名球员正在进行的培养会自动往后走。默认关。 */
  autopilot?: boolean
  /** 一级菜单选中的快捷预设；二级细调手动调整后记为 custom。 */
  preset?: AutoTrainingPresetId
  /** priority：按优先级练满；targets：补到最低目标；max：每次都选属性总成长最多的那一项。 */
  mode: 'priority' | 'targets' | 'max'
  /** 属性优先级，靠前的先练。 */
  priority: AttrKey[]
  /** 最低目标（存档值 0–2000）；没达到就优先安排对应训练。 */
  targets: Partial<Record<AttrKey, number>>
  /** 可选的目标 CA 上限（留空或 0 表示不限）；达到或即将超过该 CA 时自动控体停涨，期间仍按所选综合收益或主要属性方向培养。 */
  targetCa?: number
}
