import type { BaseTraitId, LegendSkillId, SkillId, SkillTier, TraitEffect, TraitId } from '../types.ts'
import { MAIN_ATTR_SCALE } from '../scale.ts'
import { TRAITS } from './skills.ts'
import { isShopDebuffSkill, shopDebuffEffectText } from './shop-debuff-skills.ts'
import { isShopInjuryAuxSkill, shopInjuryAuxEffectText } from './shop-injury-skills.ts'
import { LEGEND_SKILLS } from './legend-skills.ts'
import { PEAK_SKILLS } from './peak-skills.ts'
import { starTraitOf, starTraitText } from './star-traits.ts'
import { isExclusiveSkill } from './tsubasa-specials.ts'
import { CLASSIC_CUP_REWARD_BOOK_ID, NATIONAL_BOND_BASE_BONUS, NATIONAL_BOND_MAX_COMPATRIOTS } from './legend-cup-skill.ts'
import { SHOP_RESERVE_SKILL_EFFECTS } from './shop-reserve-skills.ts'

/**
 * 给玩家看的技能和特性效果说明。
 * 数字来自 match/engine.ts 和 match/team.ts 里的实际结算，改那边的数值时这里要跟着改。
 * “成功率约 +x%” 是按常见局面（成功率 60%–75%）估算的，实际随局面变化。
 */

const TIER_MULTIPLIER: Record<SkillTier, number> = { silver: 1, gold: 1.2, rainbow: 1.4 }

/** 去掉浮点误差和多余的 0：4.800000000000001 → 4.8。 */
const num = (value: number) => String(Math.round(value * 10) / 10)

const SKILL_EFFECTS: Partial<Record<SkillId, (m: number) => string>> = {
  through_ball: (m) => `直塞时：传球评分 +${num(5 * m)}，成功率约 +${num(3.5 * m)}%。`,
  safe_pass: (m) => `受压时短传：传球评分 +${num(4 * m)}，成功率约 +${num(2.5 * m)}%。`,
  one_touch: (m) => `低压接球直接出球，处理时间缩短 ${num(m)} 秒；低压短传/直塞传球评分 +${num(4 * m)}。`,
  box_hunter: (m) => `在禁区内起脚：射正率 +${num(2.5 * m)}%，进球率 +${num(2 * m)}%。`,
  long_shot: (m) => `在禁区外起脚：射正率 +${num(3.5 * m)}%，进球率 +${num(2 * m)}%。`,
  weak_foot: (m) => `更敢用逆足（使用机会 +${num(12 * m)}%）。逆足射门射正率 +${num(2 * m)}%，逆足传球成功率约 +${num(2 * m)}%，逆足惩罚减轻。`,
  sweeper: (m) => `亲自拦截或抢断时：防守评分 +${num(2.2 * m)} 到 +${num(2.5 * m)}，对手成功率约 -${num(1.8 * m)}%。`,
  iron_lung: (m) => `跑动时的体力消耗 -${num(5 + (m - 1) * 25)}%。`,
  aerial: (m) => `争顶高空球时：争顶评分 +${num(5 * m)}。`,
  wing_runner: (m) => `在边路盘带：盘带评分 +${num(5 * m)}，成功率约 +${num(3 * m)}%。`,
  gk_sweeper: (m) => `门将积极出击，最远离门线约 ${num(24 * m)} 米；出球传球 +${num(4 * m)}，单刀/禁区空位扑救 +${num(5 * m)}（常规 +${num(2.5 * m)}），高空与二点球出击 +${num(5 * m)} / +${num(8 * m)}。`,
  gk_reflexes: (m) => `面对射门：扑救评分 +${num(5 * m)}，对手进球率约 -${num(1.5 * m)}%。`,
  injury_prevention: (m) => `比赛中的受伤风险 -${num(30 * m)}%；跑动体力消耗 -${num(4 * m)}%。`,
  injury_resilience: (m) => `受伤后的恢复时间 -${num(30 * m)}%。`,
  penalty_specialist: (m) => `主罚点球：射正率 +${num(5 * m)}%，进球率 +${num(4 * m)}%；点球大战命中率 +${num(6 * m)}%；禁区无人紧逼或直接任意球射正与进球各 +${num(1.5 * m)}%。`,
  gk_safe_hands: (m) => `扑救后抱住球的概率 +${num(8 * m)}%。`,
  gk_high_ball: (m) => `门将争夺高球：争顶评分 +${num(5 * m)}。`,
  gk_close_down: (m) => `面对单刀：门将评分 +${num(5 * m)}。`,
  gk_long_kick: (m) => `门将长传：传球评分 +${num(4 * m)}。`,
  cb_intercept: (m) => `拦截传球时：线路评分 +${num(4 * m)}，防守评分 +${num(2.2 * m)}。`,
  cb_block: (m) => `己方半场封堵射门：封堵评分 +${num(5 * m)}。`,
  cb_cover: (m) => `己方半场争抢二点球：争抢评分 +${num(5 * m)}。`,
  wing_cross: (m) => `传中时：传球评分 +${num(4 * m)}。`,
  wing_support: (m) => `前场边路接球：传球评分 +${num(4 * m)}。`,
  wing_track_back: (m) => `边路防守一对一：防守评分 +${num(4 * m)}。`,
  cm_long_pass: (m) => `长传时：传球评分 +${num(4 * m)}。`,
  cm_shield: (m) => `受压盘带时：盘带评分 +${num(4 * m)}。`,
  st_breakaway: (m) => `接应直塞：传球评分 +${num(4 * m)}。`,
  sh_buildup: (m) => `本方半场短传 / 长传：传球评分 +${num(4 * m)}。`,
  sh_box_defense: (m) => `本方禁区附近防盘带：防守评分 +${num(5 * m)}。`,
  sh_mid_destroyer: (m) => `中路区域防盘带：防守评分 +${num(4 * m)}。`,
  sh_clear_header: (m) => `防守方争顶高空球：争顶评分 +${num(6 * m)}。`,
  sh_clean_tackle: (m) => `盘带对抗防守时：犯规占比 -${num(18 * m)}%。`,
  sh_long_block: (m) => `封堵禁区外远射：封堵评分 +${num(6 * m)}。`,
  sh_switch_play: (m) => `中路向边路传球：传球评分 +${num(4.5 * m)}。`,
  sh_halfspace_pass: (m) => `前场短传 / 直塞：传球评分 +${num(4.5 * m)}。`,
  sh_ball_magnet: (m) => `接应队友传球：接应传球评分 +${num(3 * m)}、控制半径 +${num(0.9 * m)} 米；争抢二点球 +${num(4 * m)}。`,
  sh_counter_press: (m) => `对方半场争抢二点球：争抢评分 +${num(5 * m)}。`,
  sh_ball_carrier: (m) => `中路区域盘带：盘带评分 +${num(4.5 * m)}。`,
  sh_lane_cut: (m) => `拦截长传 / 直塞：防守评分 +${num(5 * m)}。`,
  sh_cut_inside: (m) => `前场边路受压盘带：盘带评分 +${num(5 * m)}。`,
  sh_cutback: (m) => `前场边路向中路传球：传球评分 +${num(5 * m)}。`,
  sh_dead_ball: (m) => `任意球传中与角球优先主罚：任意球传中质量 +${num(12 * m)}%，落点己方争顶评分 +${num(8 * m)}。`,
  sh_cut_in_shot: (m) => `肋部 14–24 米偏侧起脚：射正率 +${num(3.5 * m)}%，进球率 +${num(2 * m)}%。`,
  sh_clinical_1v1: (m) => `单刀或禁区空位起脚：进球率 +${num(4.5 * m)}%。`,
  sh_target_header: (m) => `进攻方争顶高空球：争顶评分 +${num(6 * m)}。`,
  sh_power_header: (m) => `头球攻门：射正率 +${num(3.5 * m)}%，进球率 +${num(2.5 * m)}%。`,
  sh_free_kick: (m) => `直接任意球优先主罚（射程 +3 米）：射正率 +${num(11 * m)}%，进球率 +${num(7 * m)}%。`,
  sh_poised_finish: (m) => `受贴身压迫起脚：射正率 +${num(3.5 * m)}%，进球率 +${num(2.5 * m)}%。`,
  sh_target_link: (m) => `前场接应队友传球：传球评分 +${num(4.5 * m)}。`,
  sh_tight_angle: (m) => `偏侧/小角度（< 36°）起脚：射正率 +${num(4.5 * m)}%，进球率 +${num(3 * m)}%。`,
  sh_box_poacher: (m) => `对方禁区附近争二点球：争抢评分 +${num(6 * m)}。`,
  sh_gk_long_save: (m) => `门将在位面对禁区外远射：扑救评分 +${num(6 * m)}。`,
  sh_gk_penalty: (m) => `常规点球扑救评分 +${num(6 * m)}；点球大战对手命中率 -${num(5 * m)}%；门将在位面对近距单刀扑救评分 +${num(2.5 * m)}。`,
  sh_gk_box_command: (m) => `门将在位面对 12 米内近射：扑救评分 +${num(5 * m)}。`,
  sh_gk_aerial_save: (m) => `门将在位面对头球攻门：扑救评分 +${num(6 * m)}。`,
  sh_gk_short_build: (m) => `门将发起短传：传球评分 +${num(5 * m)}。`,
  sh_gk_loose_claim: (m) => `门将参与二点球争夺：争抢评分 +${num(6 * m)}。`,
  sh_aux_penalty_calm: (m) => `常规点球与点球大战（主罚/扑点）：镇定有效评分 +${num(8 * m)}；75 分钟后平局或落后 1 球时镇定 +${num(2.5 * m)}。`,
  sh_aux_comeback: (m) => `比分落后时：镇定与决断有效评分各 +${num(5 * m)}。`,
  sh_aux_hold_lead: (m) => `比分领先时：防守站位与预判有效评分各 +${num(5 * m)}。`,
  sh_aux_late_surge: (m) => `第 75 分钟后：镇定与加速有效评分各 +${num(5 * m)}。`,
  sh_aux_fast_start: (m) => `开场前 15 分钟：预判与第一脚触球有效评分各 +${num(6 * m)}。`,
  sh_aux_super_sub: (m) => `替补登场后：加速、镇定与预判有效评分各 +${num(5 * m)}。`,
  sh_aux_home_boost: (m) => `主场比赛时：团队合作与视野有效评分各 +${num(5 * m)}。`,
  sh_aux_away_steel: (m) => `客场比赛时：镇定与第一脚触球有效评分各 +${num(5 * m)}。`,
  sh_aux_tired_grit: (m) => `体力低于 70% 时：敏捷与防守站位有效评分各 +${num(5 * m)}。`,
  sh_aux_discipline: (m) => `犯规后吃牌判定：黄牌与直红风险 -${num(25 * m)}%。`,
  sh_aux_mud_adapt: (m) => `泥泞场地：起步与转向的场地惩罚减免 ${num(30 * m)}%。`,
  sh_aux_sand_adapt: (m) => `松软沙地：起步与转向的场地惩罚减免 ${num(30 * m)}%。`,
  sh_aux_snow_adapt: (m) => `积雪球场：起步与转向的场地惩罚减免 ${num(30 * m)}%。`,
  ...SHOP_RESERVE_SKILL_EFFECTS,
  lg_legend_star: () => '培养前带入书槽即全程生效（不占技能槽）：每次常规行动 10% 触发彩色事件，从 2 项随机未满主属性中二选一 +100（每轮最多 3 次）。',
  lg_national_bond: (m) => `同国籍光环（最多 ${NATIONAL_BOND_MAX_COMPATRIOTS} 层，同国籍不叠加）：场上每多 1 名同国籍队友，场上所有同国籍球员的传球、第一脚触球、镇定、决断与团队合作有效评分各 +${num(NATIONAL_BOND_BASE_BONUS * m)}（满层 +${num(NATIONAL_BOND_BASE_BONUS * NATIONAL_BOND_MAX_COMPATRIOTS * m)}）。`,
  ct_sggk: (m) => `门将在位面对射门：扑救评分 +${num(6.5 * m)}；扑救后抱住球的概率 +${num(10 * m)}%。`,
  ct_razor_shot: (m) => `边路传中：传球评分 +${num(5.5 * m)}；偏侧或小角度起脚：射正率 +${num(4.5 * m)}%，进球率 +${num(3 * m)}%。`,
  ct_power_tackle: (m) => `防守对抗：抢断评分 +${num(5.5 * m)}；本方半场封堵射门 +${num(6 * m)}；高空争顶评分 +${num(4.5 * m)}。`,
  ct_face_block: (m) => `封堵对手射门：封堵评分 +${num(8.5 * m)}；本方半场二点球争抢 +${num(5 * m)}。`,
  ct_eagle_shot: (m) => `长传调度：传球评分 +${num(5.5 * m)}；禁区外远射：射正率 +${num(4.5 * m)}%，进球率 +${num(3.5 * m)}%。`,
  ct_offside_trap: (m) => `拦截与抢断：防守评分 +${num(5.5 * m)}；本方半场二点球争抢 +${num(5 * m)}；头球攻门射正率 +${num(4 * m)}%。`,
  ct_drive_shot: (m) => `禁区外起脚：射正率 +${num(5.5 * m)}%，进球率 +${num(4 * m)}%；中路传球调度评分 +${num(3 * m)}。`,
  ct_boomerang_pass: (m) => `直塞或前场短传：传球评分 +${num(6 * m)}；边路传中：传球评分 +${num(5 * m)}。`,
  ct_chokkaku_feint: (m) => `盘带突破：盘带评分 +${num(6 * m)}，成功率下限 +${num(6 * m)}%；边路回追防守评分 +${num(3.5 * m)}。`,
  ct_tiger_shot: (m) => `起脚射门（非头球 / 点球）：压低门将评分 -${num(5 * m)}，射正率 +${num(4 * m)}%，进球率 +${num(4.5 * m)}%。`,
  ct_falcon_shot: (m) => `禁区内起脚：射正率 +${num(4.5 * m)}%，进球率 +${num(3.5 * m)}%；接应直塞：传球配合评分 +${num(5 * m)}。`,
  ct_triangle_jump: (m) => `门将在位面对单刀或近射：扑救评分 +${num(6 * m)}；门将高空球出击争顶 +${num(6.5 * m)}。`,
  ct_toho_link: (m) => `短传配合：传球评分 +${num(5 * m)}；受压出球与盘带摆脱评分各 +${num(4 * m)}。`,
  ct_aerial_command: (m) => `高空球争顶：争顶评分 +${num(6 * m)}；中路拦截传球：防守评分 +${num(5 * m)}。`,
  ct_silver_poacher: (m) => `禁区内起脚：射正率 +${num(4.5 * m)}%，进球率 +${num(3.5 * m)}%；前场二点球争抢 +${num(5.5 * m)}。`,
  ct_sideline_dribble: (m) => `边路盘带：盘带评分 +${num(5.5 * m)}；边路传中：传球评分 +${num(5.5 * m)}。`,
}

const LEGEND_SKILL_EFFECTS: Record<LegendSkillId, (rainbow: boolean) => string> = {
  lg_drill_master: (r) => r ? '专项训练成长 +17%。' : '专项训练成长 +12%。',
  lg_fast_learner: (r) => r ? '大成功/完美概率 +7pp。' : '大成功/完美概率 +5pp。',
  lg_physical_gift: (r) => r ? '身体类成长 +28%。' : '身体类成长 +20%。',
  lg_technical_gift: (r) => r ? '技术类成长 +28%。' : '技术类成长 +20%。',
  lg_ceiling_break: (r) => r ? '主属性上限 +70（最多 2000）。' : '主属性上限 +50（最多 2000）。',
  lg_iron_constitution: (r) => r ? '训练体力消耗 -28%。' : '训练体力消耗 -20%。',
  lg_recovery_pro: (r) => r ? '休息恢复 +42%。' : '休息恢复 +30%。',
  lg_match_ready: (r) => r ? '比赛成长 +35%。' : '比赛成长 +25%。',
  lg_vision_master: (r) => r ? '视野有效值 +10。' : '视野有效值 +7。',
  lg_calm_mind: (r) => r ? '受压传球 +5.6，盘带 +4.9，射门射正 +4.2%，进球 +3.5%。' : '受压传球 +4，盘带 +3.5，射门射正 +3%，进球 +2.5%。',
  lg_opportunist: (r) => r ? '禁区内射正 +6.3%、进球 +5.6%；前场二点球 +9.8。' : '禁区内射正 +4.5%、进球 +4%；前场二点球 +7。',
  lg_anticipate: (r) => r ? '接应传球评分 +5.6、半径 +1.7 米；二点球 +8.4。' : '接应传球评分 +4、半径 +1.2 米；二点球 +6。',
  lg_leader: (r) => r ? '全队镇定/传球/抢断/决断 +5.6。' : '全队镇定/传球/抢断/决断 +4。',
  lg_game_management: (r) => r ? '领先时传球评分 +4.2。' : '领先时传球评分 +3。',
  lg_clutch: (r) => r ? '75 分钟后射门/镇定 +7。' : '75 分钟后射门/镇定 +5。',
  lg_pass_vision: (r) => r ? '直塞成功率 +2.8%，传球评分 +8.4。' : '直塞成功率 +2%，传球评分 +6。',
  lg_off_ball_iq: (r) => r ? '无球有效值 +8。' : '无球有效值 +6。',
  lg_set_piece_iq: (r) => r ? '定位球传中质量 +21%；落点己方争顶评分 +16.8。' : '定位球传中质量 +15%；落点己方争顶评分 +12。',
  lg_rabona: (r) => r ? '逆足起脚取消逆足惩罚，射正率 +2.8%。' : '逆足起脚取消逆足惩罚，射正率 +2%。',
  lg_bicycle: (r) => r ? '头球场景倒钩处理：射正率 +5.6%。' : '头球场景倒钩处理：射正率 +4%。',
  lg_diving_header: (r) => r ? '鱼跃冲顶：射正率 +7%，进球率 +4.2%。' : '鱼跃冲顶：射正率 +5%，进球率 +3%。',
  lg_rainbow_flick: (r) => r ? '边路盘带评分 +8.4；球迷士气 +0.6%。' : '边路盘带评分 +6；球迷士气 +0.4%。',
  lg_elastico: (r) => r ? '盘带成功率下限 12%→23.2%。' : '盘带成功率下限 12%→20%。',
  lg_roulette: (r) => r ? '5 米内有防守者时盘带评分 +8.4。' : '5 米内有防守者时盘带评分 +6。',
  lg_low_drive: (r) => r ? '禁区内低射：射正率 +4.2%，进球率 +2.8%。' : '禁区内低射：射正率 +3%，进球率 +2%。',
  lg_chip: (r) => r ? '门将离门 >10 米挑射进球率 +16.8%（>6.5 米 +8.4%）。' : '门将离门 >10 米挑射进球率 +12%（>6.5 米 +6%）。',
  lg_knuckleball: (r) => r ? '直接任意球（射程 +6 米）：射正率 +19.6%，进球率 +14%。' : '直接任意球（射程 +6 米）：射正率 +14%，进球率 +10%。',
  lg_trivela: (r) => r ? '外脚背传中：传球评分 +5.6，控制评分 +2.8。' : '外脚背传中：传球评分 +4，控制评分 +2。',
  lg_slide_tackle: (r) => r ? '滑铲：抢断评分 +7，犯规率 -28%。' : '滑铲：抢断评分 +5，犯规率 -20%。',
  lg_goal_line_clearance: (r) => r ? '门线前封堵射门：封堵评分 +11.2。' : '门线前封堵射门：封堵评分 +8。',
  lg_quick_throw: (r) => r ? '门将持球 3 秒内手抛快攻：传球评分 +8.4。' : '门将持球 3 秒内手抛快攻：传球评分 +6。',
  lg_volley: (r) => r ? '接球后 1 步内凌空抽射：射正率 +7%。' : '接球后 1 步内凌空抽射：射正率 +5%。',
  lg_super_long_shot: (r) => r ? '射程 56→70 米，距离惩罚 -50%；远射射正率与进球率各 +2.8%。' : '射程 56→66 米，距离惩罚 -35%；远射射正率与进球率各 +2%。',
  lg_cannon_shot: (r) => r ? '起脚时压低门将评分 -6。' : '起脚时压低门将评分 -4。',
  lg_rising_shot: (r) => r ? '20 米外起脚：进球率 +4.2%。' : '20 米外起脚：进球率 +3%。',
  lg_halfway_lob: (r) => r ? '门将离门 >25 米吊射进球率 +35%（>16 米远吊 +16.8%）。' : '门将离门 >25 米吊射进球率 +25%（>16 米远吊 +12%）。',
  lg_goal_second_wind: (r) => r ? '进球后恢复比赛体力 +11。' : '进球后恢复比赛体力 +8。',
  lg_assist_second_wind: (r) => r ? '助攻后恢复比赛体力 +8.4。' : '助攻后恢复比赛体力 +6。',
  lg_tackle_second_wind: (r) => r ? '成功抢断或拦截后恢复比赛体力 +2.1。' : '成功抢断或拦截后恢复比赛体力 +1.5。',
  lg_save_second_wind: (r) => r ? '门将扑救后恢复比赛体力 +4.2。' : '门将扑救后恢复比赛体力 +3。',
  lg_second_win: (r) => r ? '体力首次低于 40% 时一次性恢复体力 +17。' : '体力首次低于 40% 时一次性恢复体力 +12。',
  lg_halftime_recovery: (r) => r ? '中场休息额外恢复体力 +11。' : '中场休息额外恢复体力 +8。',
  lg_marathon: (r) => r ? '全场跑动体力消耗 -11%。' : '全场跑动体力消耗 -8%。',
  lg_second_half_legs: (r) => r ? '下半场体力消耗 -21%。' : '下半场体力消耗 -15%。',
  lg_defensive_economy: (r) => r ? '回追防守体力消耗 -35%。' : '回追防守体力消耗 -25%。',
  lg_off_ball_economy: (r) => r ? '无球跑位体力消耗 -28%。' : '无球跑位体力消耗 -20%。',
  lg_press_machine: (r) => r ? '高位压迫体力消耗 -25%；压迫倾向 +1。' : '高位压迫体力消耗 -18%；压迫倾向 +1。',
  lg_wing_engine: (r) => r ? '边路冲刺体力消耗 -35%。' : '边路冲刺体力消耗 -25%。',
  lg_gk_economy: (r) => r ? '门将体能耐力 +11.2%（跑动耗体更低）。' : '门将体能耐力 +8%（跑动耗体更低）。',
  lg_stamina_regen: (r) => r ? '比赛体能耐力 +14%（耗体更慢、续航更强）。' : '比赛体能耐力 +10%（耗体更慢、续航更强）。',
}

export function skillEffectText(id: SkillId, tier: SkillTier = 'silver'): string {
  if (isShopDebuffSkill(id)) return shopDebuffEffectText(id, TIER_MULTIPLIER[tier])
  if (isShopInjuryAuxSkill(id)) return shopInjuryAuxEffectText(id, TIER_MULTIPLIER[tier])
  const fn = SKILL_EFFECTS[id]
  if (fn) return fn(TIER_MULTIPLIER[tier])
  const legendFn = LEGEND_SKILL_EFFECTS[id as LegendSkillId]
  if (legendFn) return legendFn(tier === 'rainbow')
  const peak = PEAK_SKILLS[id as keyof typeof PEAK_SKILLS] as { effect?: string } | undefined
  return peak?.effect ?? ''
}

/** 铁肺不是按倍数算的，单独说明；角色唯一专属技能与传奇技能标明对应倍率。 */
export function skillTierNote(id: SkillId): string {
  if (id === 'iron_lung') return '等级效果：银 5% / 金 10% / 彩虹 15%'
  if (isExclusiveSkill(id)) return '角色唯一专属绝技（默认彩虹档；倍率参考：银 ×1 / 金 ×1.2 / 彩虹 ×1.4）'
  if (id === CLASSIC_CUP_REWARD_BOOK_ID) return '02 经典国家队杯冠军唯一彩书（仅彩虹档发放；倍率参考：银 ×1 / 金 ×1.2 / 彩虹 ×1.4）'
  if (Object.hasOwn(LEGEND_SKILLS, id)) return '等级效果：银/金 ×1 / 彩虹 ×1.4'
  return '等级效果：银 ×1 / 金 ×1.2 / 彩虹 ×1.4'
}

/** Describe the attribute effect and value without exposing engine-scale labels. */
const main = (value: number) => `+${num(value * MAIN_ATTR_SCALE)}`
const hidden = (value: number) => `+${num(value)}`

const TRAIT_EFFECTS: Record<TraitEffect, (value: number) => string> = {
  vision: (v) => `传球或进入前场时：视野 ${hidden(v)}。`,
  finishing: (v) => `在禁区内射门时：射术 ${main(v)}。`,
  dribbling: (v) => `盘带 ${main(v)}。`,
  tackling: (v) => `抢断 ${main(v)}。`,
  aerial: (v) => `争顶时：力量 ${main(v)}，头球 ${hidden(v)}。`,
  pace: (v) => `加速 ${hidden(v * 0.5)}。`,
  stamina: (v) => `跑动时的体力消耗 -${num(v)}%。`,
  gkWall: (v) => `扑救反应 ${main(v)}。`,
  gkSweep: (v) => `出击 ${main(v)}。`,
  cross: (v) => `传中时：传球 ${main(v)}。`,
  link: (v) => `在前场接球时：第一脚触球 ${hidden(v)}。`,
  overlap: (v) => `在边路时：无球跑位和加速 ${hidden(v)}。`,
}

export function traitEffectText(id: TraitId): string {
  const star = starTraitOf(id)
  if (star) return starTraitText(star)
  const trait = TRAITS[id as BaseTraitId]
  return trait ? TRAIT_EFFECTS[trait.effect](trait.value) : ''
}
