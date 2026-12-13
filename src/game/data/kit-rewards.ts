import type { KitDecalId, KitPatternId } from '../kit-catalog.ts'

export type KitReward = { kind: 'pattern'; id: KitPatternId } | { kind: 'decal'; id: KitDecalId }

export const PEAK_KIT_REWARDS: ReadonlyMap<number, KitReward> = new Map([
  [110, { kind: 'pattern', id: 'kp_topo' }],
  [120, { kind: 'decal', id: 'kd_compass' }],
  [130, { kind: 'pattern', id: 'kp_ripple' }],
  [140, { kind: 'decal', id: 'kd_mountain' }],
  [150, { kind: 'pattern', id: 'kp_waves' }],
  [160, { kind: 'decal', id: 'kd_wolf' }],
  [170, { kind: 'pattern', id: 'kp_lightning' }],
  [180, { kind: 'decal', id: 'kd_snowflake' }],
  [190, { kind: 'pattern', id: 'kp_stars' }],
  [200, { kind: 'decal', id: 'kd_trophy' }],
])

export const LEGEND_KIT_REWARDS: ReadonlyMap<string, KitReward> = new Map([
  ['chelsea-2004-05-ss', { kind: 'pattern', id: 'kp_center_band' }],
  ['dortmund-2011-12-ss', { kind: 'decal', id: 'kd_target' }],
  ['psg-2019-20-ss', { kind: 'pattern', id: 'kp_chest_band' }],
  ['atletico-2013-14-ss', { kind: 'decal', id: 'kd_castle' }],
  ['liverpool-2004-05-ss', { kind: 'pattern', id: 'kp_diagonal' }],
  ['porto-2003-04-ss', { kind: 'decal', id: 'kd_dragon' }],
  ['roma-2000-01-ss', { kind: 'pattern', id: 'kp_greek_key' }],
  ['boca-2000-01-ss', { kind: 'decal', id: 'kd_anchor' }],
  ['leverkusen-2001-02-ss', { kind: 'pattern', id: 'kp_cross_sash' }],
  ['monaco-2003-04-ss', { kind: 'decal', id: 'kd_crown' }],
  ['barcelona-2010-11-sss', { kind: 'pattern', id: 'kp_honeycomb' }],
  ['barcelona-2008-09-sss', { kind: 'decal', id: 'kd_football' }],
  ['barcelona-2014-15-sss', { kind: 'pattern', id: 'kp_flames' }],
  ['bayern-2012-13-sss', { kind: 'decal', id: 'kd_diamond' }],
  ['real-madrid-2016-17-sss', { kind: 'pattern', id: 'kp_sunburst' }],
  ['real-madrid-2001-02-sss', { kind: 'decal', id: 'kd_laurel' }],
  ['inter-2009-10-sss', { kind: 'pattern', id: 'kp_scales' }],
  ['man-utd-2007-08-sss', { kind: 'decal', id: 'kd_trident' }],
  ['milan-2006-07-sss', { kind: 'pattern', id: 'kp_shards' }],
  ['arsenal-2003-04-sss', { kind: 'decal', id: 'kd_swords' }],
])

export const ACHIEVEMENT_KIT_REWARDS: ReadonlyMap<string, KitReward> = new Map([
  ['feat_poker', { kind: 'pattern', id: 'kp_quarters' }],
  ['feat_team_8_goals', { kind: 'pattern', id: 'kp_zigzag' }],
  ['feat_team_10_goals', { kind: 'pattern', id: 'kp_barcode' }],
  ['feat_margin_8', { kind: 'pattern', id: 'kp_tiger' }],
  ['feat_shots_25_win', { kind: 'pattern', id: 'kp_halftone' }],
  ['legend_win_15', { kind: 'decal', id: 'kd_globe' }],
  ['feat_six_goals_player', { kind: 'decal', id: 'kd_hex' }],
  ['feat_assist_4', { kind: 'decal', id: 'kd_wings' }],
  ['feat_goal_assist_double', { kind: 'decal', id: 'kd_moon_star' }],
  ['feat_goal_fest_draw', { kind: 'decal', id: 'kd_flame' }],
  ['kit_league_wins_3', { kind: 'pattern', id: 'kp_pinstripe' }],
  ['kit_league_wins_20', { kind: 'pattern', id: 'kp_top_half' }],
  ['kit_league_wins_60', { kind: 'pattern', id: 'kp_triple_chevron' }],
  ['kit_peak_clear_65', { kind: 'pattern', id: 'kp_side_panels' }],
  ['kit_cards_5', { kind: 'pattern', id: 'kp_dots' }],
  ['kit_cards_20', { kind: 'pattern', id: 'kp_checker' }],
  ['kit_facility_lv4', { kind: 'pattern', id: 'kp_shoulder_yoke' }],
  ['kit_facilities_max_2', { kind: 'pattern', id: 'kp_pixel' }],
  ['kit_fans_25k', { kind: 'pattern', id: 'kp_fade_bars' }],
  ['kit_trophies_3', { kind: 'pattern', id: 'kp_chevron' }],
  ['kit_unbeaten_8', { kind: 'pattern', id: 'kp_nordic_cross' }],
  ['kit_clean_streak_3', { kind: 'pattern', id: 'kp_camo' }],
  ['kit_team_goals_6', { kind: 'pattern', id: 'kp_wave_lines' }],
  ['kit_legend_wins_3', { kind: 'decal', id: 'kd_triple_star' }],
  ['kit_legend_wins_10', { kind: 'decal', id: 'kd_eagle' }],
  ['kit_legend_wins_25', { kind: 'decal', id: 'kd_lion' }],
  ['kit_peak_clear_15', { kind: 'decal', id: 'kd_paw' }],
  ['kit_peak_clear_35', { kind: 'decal', id: 'kd_phoenix' }],
  ['kit_cards_50', { kind: 'decal', id: 'kd_sun' }],
  ['kit_youth_3', { kind: 'decal', id: 'kd_sakura' }],
  ['kit_youth_8', { kind: 'decal', id: 'kd_feather' }],
  ['kit_fans_3k', { kind: 'decal', id: 'kd_heart' }],
  ['kit_trophies_8', { kind: 'decal', id: 'kd_bull' }],
  ['kit_win_streak_7', { kind: 'decal', id: 'kd_wave' }],
  ['kit_player_tackles_5', { kind: 'decal', id: 'kd_claw' }],
  ['kit_shootout_wins_3', { kind: 'decal', id: 'kd_lotus' }],
])

export const SUPER_LEAGUE_KIT_REWARDS: ReadonlyMap<number, KitReward> = new Map([
  [12, { kind: 'pattern', id: 'tour_away' }],
  [18, { kind: 'decal', id: 'kd_tour_shield' }],
])

export const PVE_KIT_SOURCES: ReadonlyMap<string, 'peak' | 'legend' | 'superLeague'> = new Map([
  ...Array.from(SUPER_LEAGUE_KIT_REWARDS.values(), ({ id }) => [id, 'superLeague'] as const),
  ...Array.from(PEAK_KIT_REWARDS.values(), ({ id }) => [id, 'peak'] as const),
  ...Array.from(LEGEND_KIT_REWARDS.values(), ({ id }) => [id, 'legend'] as const),
])

export const REWARDED_KIT_IDS: ReadonlySet<string> = new Set([
  ...PVE_KIT_SOURCES.keys(),
  ...Array.from(ACHIEVEMENT_KIT_REWARDS.values(), ({ id }) => id),
])
