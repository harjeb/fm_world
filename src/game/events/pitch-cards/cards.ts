import type {
  PitchCardActionEffect,
  PitchCardCoachStyle,
  PitchCardDef,
  PitchCardGhostSnapshot,
  PitchCardId,
  PitchCardPos,
  PitchCardRarity,
  PitchCardShoutEffect,
} from './types.ts'

export const PITCH_CARDS_DECK_SIZE = 20
export const PITCH_CARDS_MAX_COPIES_NORMAL = 2
export const PITCH_CARDS_MAX_COPIES_EPIC = 2
export const PITCH_CARDS_PER_PACK = 5

/** 每包 5 张卡，每张独立按三档概率抽取：紫 5% / 蓝 25% / 白 70%。 */
export const PITCH_CARD_PACK_RATES: Readonly<Record<PitchCardRarity, number>> = {
  epic: 0.05,
  rare: 0.25,
  common: 0.7,
}

export const PITCH_CARD_RARITY_LABELS: Readonly<Record<PitchCardRarity, string>> = {
  common: '白卡 · 普通',
  rare: '蓝卡 · 稀有',
  epic: '紫卡 · 史诗',
}

/** 溢出重复卡自动转化的牌尘数。 */
export const PITCH_CARD_DUST_REFUND: Readonly<Record<PitchCardRarity, number>> = {
  common: 15,
  rare: 45,
  epic: 150,
}

/** 用牌尘定向合成单张卡牌的价格。 */
export const PITCH_CARD_DUST_CRAFT_COST: Readonly<Record<PitchCardRarity, number>> = {
  common: 40,
  rare: 120,
  epic: 360,
}

export function maxCopiesForCard(card: PitchCardDef): number {
  return card.rarity === 'epic' || card.isLegend ? PITCH_CARDS_MAX_COPIES_EPIC : PITCH_CARDS_MAX_COPIES_NORMAL
}

function gkCard(
  id: PitchCardId,
  name: string,
  rarity: PitchCardRarity,
  cost: number,
  save: number,
  desc: string,
  opts?: { tags?: readonly string[]; collectible?: boolean },
): PitchCardDef {
  return {
    id,
    name,
    type: 'player',
    rarity,
    cost,
    pos: 'GK',
    save,
    desc,
    ...(rarity === 'epic' ? { isLegend: true } : {}),
    ...(opts?.collectible === false ? { collectible: false } : {}),
    ...(opts?.tags ? { tags: opts.tags } : {}),
  }
}

function outfieldCard(
  id: PitchCardId,
  name: string,
  pos: Exclude<PitchCardPos, 'GK'>,
  rarity: PitchCardRarity,
  cost: number,
  power: number,
  stamina: number,
  desc: string,
  tags?: readonly string[],
): PitchCardDef {
  return {
    id,
    name,
    type: 'player',
    rarity,
    cost,
    pos,
    power,
    stamina,
    desc,
    ...(rarity === 'epic' ? { isLegend: true } : {}),
    ...(tags ? { tags } : {}),
  }
}

function actionCard(
  id: PitchCardId,
  name: string,
  rarity: PitchCardRarity,
  cost: number,
  actionEffect: PitchCardActionEffect,
  desc: string,
): PitchCardDef {
  return {
    id,
    name,
    type: 'action',
    rarity,
    cost,
    actionEffect,
    desc,
    ...(rarity === 'epic' ? { isLegend: true } : {}),
  }
}

function shoutCard(
  id: PitchCardId,
  name: string,
  rarity: PitchCardRarity,
  cost: number,
  shoutEffect: PitchCardShoutEffect,
  desc: string,
): PitchCardDef {
  return {
    id,
    name,
    type: 'shout',
    rarity,
    cost,
    shoutEffect,
    desc,
    ...(rarity === 'epic' ? { isLegend: true } : {}),
  }
}

/** 第一批 120 张可收集卡池（60 白 / 40 蓝 / 20 紫）+ 1 张初始免费青训门将。 */
const ALL_CARD_LIST: readonly PitchCardDef[] = [
  // ===== 门将 GK（1 初始 + 12 可收集：6 白 / 4 蓝 / 2 紫）=====
  gkCard('gk_base', '青训门将', 'common', 0, 2, '初始免费门将：扑救 2', { collectible: false }),
  gkCard('gk_steady', '稳健门卫', 'common', 2, 3, '白卡门将：扑救 3'),
  gkCard('gk_academy_pro', '替补门将', 'common', 1, 2, '低费门将：扑救 2；扑救成功时己方全员回 1 体能', { tags: ['counter_heal'] }),
  gkCard('gk_tall', '高大门将', 'common', 2, 3, '扑救 3；对手远射时防线再 +1', { tags: ['anti_longshot'] }),
  gkCard('gk_reflex', '敏捷门将', 'common', 2, 3, '扑救 3；扑救成功时给最强己方球员挂铁人护盾', { tags: ['counter_shield'] }),
  gkCard('gk_veteran', '老将门卫', 'common', 3, 4, '经验老道的高扑救门将：扑救 4'),
  gkCard('gk_vocal', '指挥门将', 'common', 2, 3, '扑救 3；上场时己方全员恢复 1 点体能', { tags: ['enter_heal'] }),
  gkCard('gk_sweeper', '出击门将', 'rare', 2, 4, '蓝卡门将：扑救 4；成功扑出射门时抽 1 张牌', { tags: ['counter_draw'] }),
  gkCard('gk_spider', '蜘蛛门神', 'rare', 2, 4, '蓝卡门将：扑救 4；对手远射时防线再 +1', { tags: ['anti_longshot'] }),
  gkCard('gk_cat', '门线灵猫', 'rare', 2, 4, '蓝卡门将：扑救 4；成功扑救给最强队友挂铁人护盾', { tags: ['counter_shield'] }),
  gkCard('gk_giant', '巨人门将', 'rare', 3, 5, '蓝卡门线高墙：扑救 5'),
  gkCard('gk_god', '门线战神', 'epic', 2, 6, '紫卡门神：扑救 6；对手远射时防线再 +1', { tags: ['anti_longshot'] }),
  gkCard('gk_octopus', '八爪鱼圣手', 'epic', 2, 6, '紫卡门神：扑救 6；成功扑救抽 1 牌并挂铁人护盾', { tags: ['counter_draw', 'counter_shield'] }),

  // ===== 后卫 DEF（27 张：14 白 / 9 蓝 / 4 紫；己方后场默认协防 +1）=====
  outfieldCard('def_rookie', '梯队后卫', 'DEF', 'common', 1, 2, 2, '白卡后卫：在己方后场提供 +1 门线协防'),
  outfieldCard('def_fullback', '铁闸边卫', 'DEF', 'common', 2, 3, 3, '耐力边卫：在己方后场提供 +1 门线协防'),
  outfieldCard('def_marker', '盯人中卫', 'DEF', 'common', 1, 2, 2, '入场贴身盯防锁死对手最强 1 人至其回合结束', ['enter_lock']),
  outfieldCard('def_wingback', '翼卫新星', 'DEF', 'common', 1, 2, 2, '后场协防 +1；上场当回合推进判定 +1', ['rush_1']),
  outfieldCard('def_bouncer', '铁人边卫', 'DEF', 'common', 1, 2, 2, '自带铁人护盾（抵消首次扣体能），后场协防 +1', ['ironman']),
  outfieldCard('def_stopper', '强壮中卫', 'DEF', 'common', 2, 3, 2, '白卡协防手：在己方后场提供 +2 门线协防', ['guard_2']),
  outfieldCard('def_ballplay', '出球中卫', 'DEF', 'common', 2, 3, 2, '后场协防 +1；入场立刻抽 1 张牌', ['enter_draw']),
  outfieldCard('def_cover', '补位边卫', 'DEF', 'common', 2, 3, 3, '后场协防 +1；入场令己方全员恢复 1 体能', ['enter_heal']),
  outfieldCard('def_slide', '铲球专家', 'DEF', 'common', 2, 3, 2, '入场直接晃掉对手当前球区 1 名球员 1 点体能', ['enter_sap']),
  outfieldCard('def_tower_cb', '解围高塔', 'DEF', 'common', 2, 3, 3, '协防 +2；入场时若球在己方后场，直接大脚解围至中场', ['guard_2', 'enter_clear_mid']),
  outfieldCard('def_veteran_cb', '铁血老后卫', 'DEF', 'common', 3, 4, 3, '自带铁人护盾，入场令己方全员恢复 1 体能', ['ironman', 'enter_heal']),
  outfieldCard('def_leftback', '闪电左闸', 'DEF', 'common', 2, 3, 2, '入场将己方 1 名后场/中场队友免费前移 1 区', ['enter_move_ally']),
  outfieldCard('def_rightback', '稳健右闸', 'DEF', 'common', 2, 3, 3, '后场协防 +1；所在区逼抢判定额外 +1', ['steal_1']),
  outfieldCard('def_utility', '万金油后卫', 'DEF', 'common', 1, 2, 2, '入场令本回合下一张牌费用 -1 AP', ['enter_discount_1']),
  outfieldCard('def_sweeper', '清道夫中卫', 'DEF', 'rare', 2, 4, 3, '蓝卡中卫：后场协防 +1；所在区逼抢判定额外 +1', ['steal_1']),
  outfieldCard('def_wall', '钢铁中卫', 'DEF', 'rare', 2, 4, 3, '蓝卡铁闸：在己方后场提供 +2 门线协防', ['guard_2']),
  outfieldCard('def_turbo_wb', '涡轮翼卫', 'DEF', 'rare', 1, 3, 2, '蓝卡快翼：后场协防 +1；上场当回合推进判定 +2', ['rush_2']),
  outfieldCard('def_interceptor', '断球猎手', 'DEF', 'rare', 1, 3, 2, '蓝卡快反卫：所在区抢断成功时立刻免费前推 1 格', ['steal_1', 'steal_fastbreak']),
  outfieldCard('def_captain_cb', '防线队长', 'DEF', 'rare', 2, 4, 3, '蓝卡队长：协防 +2，入场全队回 1 体且自带铁人护盾', ['guard_2', 'enter_heal', 'ironman']),
  outfieldCard('def_regista_cb', '组织中卫', 'DEF', 'rare', 2, 4, 3, '蓝卡出球中卫：后场协防 +1，入场立刻抽 1 张牌', ['enter_draw']),
  outfieldCard('def_fortress', '移动堡垒', 'DEF', 'rare', 3, 5, 3, '蓝卡重装铁人：5 战力、协防 +2 且自带铁人护盾', ['guard_2', 'ironman']),
  outfieldCard('def_overlap_rb', '助攻飞翼', 'DEF', 'rare', 2, 4, 2, '蓝卡套边飞翼：入场将 1 名队友免费前移 1 区且全队 +1', ['enter_move_ally', 'enter_boost_1']),
  outfieldCard('def_shadow', '贴身幽灵', 'DEF', 'rare', 2, 4, 3, '蓝卡盯人王：入场贴身盯防锁死对手最强 1 人并抽 1 牌', ['enter_lock', 'enter_draw']),
  outfieldCard('def_kaiser', '绿茵自由人', 'DEF', 'epic', 2, 6, 3, '紫卡后防领袖：6 战力、协防 +2，入场抽 1 牌并前移 1 名队友', ['guard_2', 'enter_draw', 'enter_move_ally']),
  outfieldCard('def_titan', '传奇铁卫', 'DEF', 'epic', 2, 6, 3, '紫卡铜墙铁壁：6 战力、协防 +3 且自带铁人护盾', ['guard_3', 'ironman']),
  outfieldCard('def_wing_god', '黄金飞翼', 'DEF', 'epic', 2, 6, 3, '紫卡神级边卫：入场将 1 名队友前移 1 区，上场推进 +3', ['enter_move_ally', 'rush_3', 'enter_boost_1']),
  outfieldCard('def_emperor', '后防大帝', 'DEF', 'epic', 3, 7, 3, '紫卡终极中卫：7 战力、协防 +3，入场锁死对手最强 1 人', ['guard_3', 'enter_lock', 'ironman']),

  // ===== 中场 MID（27 张：14 白 / 9 蓝 / 4 紫）=====
  outfieldCard('mid_runner', '跑动工兵', 'MID', 'common', 1, 2, 2, '白卡中场工兵，低费灵活补位'),
  outfieldCard('mid_anchor', '拦截后腰', 'MID', 'common', 2, 3, 3, '白卡稳健后腰，体能充沛'),
  outfieldCard('mid_press', '逼抢中场', 'MID', 'common', 1, 2, 2, '入场直接令对手 1 名残血(1体)球员下场，否则最强 -1 体', ['enter_finish_tired']),
  outfieldCard('mid_shuttle', '穿梭中前卫', 'MID', 'common', 1, 2, 2, '快节奏中场：上场当回合推进判定 +1', ['rush_1']),
  outfieldCard('mid_energetic', '铁肺工兵', 'MID', 'common', 1, 2, 2, '自带铁人护盾（抵消首次体能消耗），站场持久', ['ironman']),
  outfieldCard('mid_passer', '短传组织手', 'MID', 'common', 2, 3, 2, '串联枢纽：入场立刻抽 1 张牌', ['enter_draw']),
  outfieldCard('mid_holding', '拖后扫荡手', 'MID', 'common', 2, 3, 3, '中场屏障：所在区抢断成功时立刻免费前推 1 格', ['steal_1', 'steal_fastbreak']),
  outfieldCard('mid_wide', '边前卫', 'MID', 'common', 2, 3, 2, '边路策应：入场将己方 1 名队友免费前移 1 区', ['enter_move_ally']),
  outfieldCard('mid_shooter', '远射中场', 'MID', 'common', 2, 3, 2, '重炮雏形：从中场远射时威力额外 +1', ['longshot_1']),
  outfieldCard('mid_med', '节奏调节器', 'MID', 'common', 2, 3, 2, '入场令本回合下一张牌费用 -1 AP 并全队回 1 体能', ['enter_discount_1', 'enter_heal']),
  outfieldCard('mid_spark', '幸运中场', 'MID', 'common', 2, 3, 2, '入场抛硬币：正面立刻 +1 AP 并抽 1 牌，反面全队 +1', ['enter_coin_luck']),
  outfieldCard('mid_engine', '铁肺中场', 'MID', 'common', 3, 4, 3, '自带铁人护盾，入场令己方全员恢复 1 点体能', ['ironman', 'enter_heal']),
  outfieldCard('mid_iron_dm', '硬汉后腰', 'MID', 'common', 3, 4, 3, '中路铁腰：入场贴身盯防锁死对手最强 1 人', ['enter_lock']),
  outfieldCard('mid_cam_rookie', '青年十号', 'MID', 'common', 2, 3, 2, '灵气前腰：所在区域我方战力与射门 +1', ['zone_aura_1']),
  outfieldCard('mid_b2b', '全能中场', 'MID', 'rare', 2, 4, 3, '蓝卡中场核心：4 战力，入场时立刻抽 1 张牌', ['enter_draw']),
  outfieldCard('mid_cannon', '重炮前腰', 'MID', 'rare', 2, 4, 3, '蓝卡攻击前腰：4 战力，从中场远射时威力额外 +1', ['longshot_1']),
  outfieldCard('mid_destroyer', '锁喉铁腰', 'MID', 'rare', 2, 4, 3, '蓝卡铁腰：自带铁人护盾，入场锁死对手最强 1 人', ['enter_lock', 'ironman']),
  outfieldCard('mid_tempo', '节拍器大师', 'MID', 'rare', 2, 4, 3, '蓝卡节奏王：入场立刻 +1 AP 且本回合下张牌费 -1', ['enter_ap_1', 'enter_discount_1']),
  outfieldCard('mid_dynamo', '中场永动机', 'MID', 'rare', 1, 3, 2, '蓝卡铁人：1 费 3 战力，自带铁人护盾与逼抢 +1', ['ironman', 'steal_1']),
  outfieldCard('mid_playmaker', '配合前腰', 'MID', 'rare', 2, 4, 2, '蓝卡连携：入场抽 1 牌；若所在区已有队友则立刻 +1 AP', ['enter_draw', 'enter_duo_ap_1']),
  outfieldCard('mid_mezzala', '肋部突击手', 'MID', 'rare', 1, 3, 2, '蓝卡低费尖兵：入场直接晃掉对手当前区 1 人 1 点体能', ['enter_sap']),
  outfieldCard('mid_howitzer', '远程榴弹炮', 'MID', 'rare', 3, 5, 3, '蓝卡炮台：5 战力，从中场远射时威力额外 +2', ['longshot_2']),
  outfieldCard('mid_general', '中场指挥官', 'MID', 'rare', 3, 5, 3, '蓝卡统帅：入场全队回 1 体能，所在区战力与射门 +1', ['zone_aura_1', 'enter_heal']),
  outfieldCard('mid_maestro', '十号魔术师', 'MID', 'epic', 2, 6, 3, '紫卡组织大师：6 战力、入场抽 1 牌，所在区我方战力与射门 +2', ['enter_draw', 'zone_aura_2']),
  outfieldCard('mid_architect', '绿茵建筑师', 'MID', 'epic', 2, 6, 3, '紫卡战术大脑：6 战力、入场抽 1 牌、+1 AP 且下张牌费 -1', ['enter_draw', 'enter_ap_1', 'enter_discount_1']),
  outfieldCard('mid_vortex', '传奇兽腰', 'MID', 'epic', 2, 6, 3, '紫卡全能铁腰：6 战力、自带铁人护盾，抢断成功直接快反前推 1 格', ['ironman', 'steal_2', 'steal_fastbreak', 'zone_aura_1']),
  outfieldCard('mid_artillery', '世纪重炮手', 'MID', 'epic', 3, 7, 3, '紫卡中场核武：7 战力、远射 +2 且射门无视对手全部后卫协防', ['longshot_2', 'ignore_blockers']),

  // ===== 前锋 FWD（27 张：14 白 / 9 蓝 / 4 紫）=====
  outfieldCard('fwd_youth', '青训前锋', 'FWD', 'common', 1, 2, 2, '白卡锋线新秀，低费抢占禁区'),
  outfieldCard('fwd_poacher', '禁区射手', 'FWD', 'common', 2, 3, 2, '白卡稳定终结手，适合门前起脚'),
  outfieldCard('fwd_sprinter', '冲刺新秀', 'FWD', 'common', 1, 2, 2, '快马前锋：上场当回合推进判定 +1', ['rush_1']),
  outfieldCard('fwd_fox', '赌神机会主义', 'FWD', 'common', 1, 2, 2, '射门时抛硬币：正面本次射门威力额外 +3！', ['coin_shot_3']),
  outfieldCard('fwd_press_st', '高位逼抢锋', 'FWD', 'common', 1, 2, 2, '入场直接令对手 1 名残血(1体)球员下场，否则最强 -1 体', ['enter_finish_tired']),
  outfieldCard('fwd_target', '支点高中锋', 'FWD', 'common', 2, 3, 3, '以多打少：所在区有 2 名己方球员时，射门无视全部后卫协防', ['duo_ignore_blockers']),
  outfieldCard('fwd_wing_sub', '边路快脚', 'FWD', 'common', 2, 3, 2, '边路突破：上场当回合推进判定 +1', ['rush_1']),
  outfieldCard('fwd_finisher', '冷静终结者', 'FWD', 'common', 2, 3, 2, '门前冷静：基础射门威力额外 +1', ['solo_shot_1']),
  outfieldCard('fwd_header_st', '抢点中锋', 'FWD', 'common', 2, 3, 2, '门前包抄：配合射门动作卡起脚威力额外 +1', ['action_shot_1']),
  outfieldCard('fwd_false9', '伪九号', 'FWD', 'common', 2, 3, 2, '拉扯防线：入场将对手后场最强 1 名球员拉到中场', ['enter_pull']),
  outfieldCard('fwd_joker', '超级替补', 'FWD', 'common', 2, 3, 2, '奇兵登场：入场立刻返还 1 AP，方便连招起脚', ['enter_ap_1']),
  outfieldCard('fwd_heavy_st', '重型中锋', 'FWD', 'common', 3, 4, 3, '自带铁人护盾的重装支点：4 战力 3 体能', ['ironman']),
  outfieldCard('fwd_veteran_9', '老牌九号', 'FWD', 'common', 3, 4, 3, '门前老将：配合射门动作卡起脚威力额外 +1', ['action_shot_1']),
  outfieldCard('fwd_inside', '内切边锋', 'FWD', 'common', 2, 3, 2, '入场直接晃掉对手当前球区 1 名球员 1 点体能', ['enter_sap']),
  outfieldCard('fwd_winger', '边路快马', 'FWD', 'rare', 1, 3, 2, '蓝卡爆点边锋：1 费 3 战力，上场当回合推进判定 +2', ['rush_2']),
  outfieldCard('fwd_dribbler', '盘带精灵', 'FWD', 'rare', 1, 3, 2, '蓝卡过人王：1 费 3 战力，入场晃掉对手当前区 1 人 1 体能', ['enter_sap']),
  outfieldCard('fwd_sniper', '禁区狙击手', 'FWD', 'rare', 2, 4, 3, '蓝卡冷血射手：4 战力，基础射门威力额外 +2', ['solo_shot_2']),
  outfieldCard('fwd_aerial', '空霸中锋', 'FWD', 'rare', 2, 4, 3, '蓝卡高空霸主：4 战力，配合射门动作卡威力额外 +2', ['action_shot_2']),
  outfieldCard('fwd_shadow_st', '影锋刺客', 'FWD', 'rare', 2, 4, 2, '蓝卡拉扯手：入场把对手后场最强 1 人拉至中场并抽 1 牌', ['enter_pull', 'enter_draw']),
  outfieldCard('fwd_hawk', '禁区猎鹰', 'FWD', 'rare', 2, 4, 3, '蓝卡收割机：入场直接令对手 1 名残血(1体)球员下场', ['enter_finish_tired']),
  outfieldCard('fwd_cannon_st', '爆射锋霸', 'FWD', 'rare', 3, 5, 3, '蓝卡重炮中锋：5 战力，配合射门动作卡威力额外 +2', ['action_shot_2']),
  outfieldCard('fwd_blade', '反越位尖刀', 'FWD', 'rare', 2, 4, 2, '蓝卡单刀杀手：4 战力，射门无视对手全部后卫协防', ['ignore_blockers']),
  outfieldCard('fwd_complete', '全能前锋', 'FWD', 'rare', 3, 5, 3, '蓝卡铁人锋霸：5 战力、自带铁人护盾且基础射门 +2', ['ironman', 'solo_shot_2']),
  outfieldCard('fwd_tower', '铁塔中锋', 'FWD', 'epic', 2, 6, 3, '紫卡禁区霸主：6 战力，配合任意射门动作卡起脚威力额外 +3', ['action_shot_3']),
  outfieldCard('fwd_phenom', '外星人杀手', 'FWD', 'epic', 2, 7, 3, '紫卡单兵王牌：7 战力碾压，射门时无视对手全部后卫协防', ['ignore_blockers']),
  outfieldCard('fwd_goat', '绿茵球王', 'FWD', 'epic', 3, 7, 3, '紫卡传奇球王：7 战力、铁人护盾、入场抽 1 牌且同区光环 +2', ['ironman', 'enter_draw', 'zone_aura_2']),
  outfieldCard('fwd_golden_boot', '金靴传奇', 'FWD', 'epic', 3, 8, 3, '紫卡终极射手：8 战力，基础射门与动作射门均 +2，入场返还 1 AP', ['solo_shot_2', 'action_shot_2', 'enter_ap_1']),

  // ===== 赛场动作 Action（18 张：8 白 / 6 蓝 / 4 紫）=====
  actionCard('act_onetwo', '二过一渗透', 'common', 1, { kind: 'advance', bonus: 2, outnumberSkip: true }, '推进 +2；若当前球区己方有 2 人（以多打少），直接跳过对抗推进！'),
  actionCard('act_lowshot', '贴地斩', 'common', 1, { kind: 'shot', bonus: 2 }, '球在敌方后场时起脚射门，威力 +2'),
  actionCard('act_tackle', '凶狠抢断', 'common', 1, { kind: 'steal', bonus: 2 }, '无球逼抢：当前区抢断判定 +2'),
  actionCard('act_overlap', '边路套上', 'common', 1, { kind: 'move_ally_forward', draw: 1 }, '走位前插：将己方 1 名后场/中场球员免费前移 1 区，并抽 1 张牌'),
  actionCard('act_volley', '幸运折射', 'common', 1, { kind: 'shot', bonus: 2, coinBonus: 4, coinIgnoreBlockers: true }, '敌方后场射门并抛硬币：正面威力 +6 且无视协防，反面威力 +2'),
  actionCard('act_intercept', '断球快反', 'common', 1, { kind: 'steal', bonus: 1, fastBreak: true }, '无球逼抢 +1；抢断成功后立刻免费将球向前推进 1 格！'),
  actionCard('act_longball', '大脚解围', 'common', 1, { kind: 'clear_ball', toEnemyGoal: false }, '不比大小！球在己方后场且有我方球员时，直接夺权解围踢回中场'),
  actionCard('act_outside_shot', '大力蒙一脚', 'common', 1, { kind: 'shot', bonus: 0, anyAttackZone: true, coinInstantGoal: true }, '中场或敌方后场起脚抛硬币：正面直接无视防线破门！反面普通射门'),
  actionCard('act_through', '手术刀直塞', 'rare', 1, { kind: 'direct_pass', fromZone: 'mid', draw: 1 }, '蓝卡传球：球在中场直接推入敌方后场，并抽 1 张牌'),
  actionCard('act_cross', '下底传中', 'rare', 1, { kind: 'shot', bonus: 3 }, '蓝卡传中：球在敌方后场时发动射门，威力 +3'),
  actionCard('act_counter_long', '长传解围', 'rare', 1, { kind: 'clear_ball', toEnemyGoal: true, draw: 1 }, '蓝卡快反：球在己方后场且有我方球员时，无视战力直传敌方后场并抽 1 牌'),
  actionCard('act_press_trap', '反击号角', 'rare', 1, { kind: 'steal', bonus: 2, fastBreak: true, draw: 1 }, '蓝卡快反：无球逼抢 +2，抢断成功立刻免费前推 1 格并抽 1 牌'),
  actionCard('act_tiki_taka', '调虎离山', 'rare', 1, { kind: 'pull_enemy_out', draw: 1 }, '蓝卡拉扯：将对手后场最强 1 名球员拉到中场（剥离协防），并抽 1 牌'),
  actionCard('act_curler', '踩单车过人', 'rare', 1, { kind: 'sap_stamina', amount: 1, draw: 1 }, '蓝卡晃倒：扣掉对手当前球区（或后场）1 名球员 1 体能（归 0 下场），抽 1 牌'),
  actionCard('act_longshot', '30 米超级重炮', 'epic', 2, { kind: 'shot', bonus: 5, fromMidfield: true, ignoreBlockers: true }, '紫卡绝技：球在中场即可直接远射，威力 +5 且无视后卫协防'),
  actionCard('act_bicycle', '倒钩绝杀', 'epic', 1, { kind: 'shot', bonus: 5, draw: 1 }, '紫卡神射：球在敌方后场起脚射门，威力 +5 并抽 1 张牌'),
  actionCard('act_god_pass', '上帝视角直塞', 'epic', 1, { kind: 'direct_pass', fromZone: 'any', draw: 1, heal: 1, gainAp: 1 }, '紫卡神传：我方任意控球区直抵敌方后场，回 1 体、抽 1 牌并返还 1 AP'),
  actionCard('act_trivela', '神仙外脚背', 'epic', 2, { kind: 'shot', bonus: 6, ignoreBlockers: true, coinInstantGoal: true, draw: 1 }, '紫卡神仙球：抛硬币正面直接无视防线破门！反面仍为威力 +6 无视协防并抽 1 牌'),

  // ===== 教练喊话 Shout（9 张：4 白 / 3 蓝 / 2 紫）=====
  shoutCard('sh_encourage', '场边鼓励', 'common', 1, { powerBonus: 1, draw: 1 }, '本回合全队战力与射门 +1，并抽 1 张牌'),
  shoutCard('sh_rest', '补水调整', 'common', 1, { heal: 1, draw: 1, grantShield: true }, '全队回 1 体能、抽 1 牌，并给己方最强球员挂铁人护盾'),
  shoutCard('sh_push', '持续施压', 'common', 1, { finishTired: true }, '体能斩杀：直接令对手 1 名仅剩 1 体能的球员下场（无则最强 -1 体）'),
  shoutCard('sh_regroup', '死缠烂打', 'common', 1, { lockEnemy: true, heal: 1 }, '贴身盯防：锁死对手最强 1 名球员至其回合结束，并令我方全员回 1 体能'),
  shoutCard('sh_fireup', '点燃斗志', 'rare', 1, { powerBonus: 2, draw: 1 }, '蓝卡喊话：本回合全队战力与射门 +2，并抽 1 张牌'),
  shoutCard('sh_tactical_pause', '流畅传导', 'rare', 1, { nextCardDiscount: 1, heal: 1, draw: 1 }, '蓝卡连招：抽 1 牌、全员回 1 体能，且本回合下一张牌费用 -1 AP'),
  shoutCard('sh_all_out', '撞墙配合', 'rare', 1, { gainAp: 2, powerBonus: 1 }, '蓝卡节奏爆发：立刻获得 +2 AP（净赚 +1 AP）且本回合全队 +1'),
  shoutCard('sh_berate', '吹风机逆转', 'epic', 1, { powerBonus: 3, draw: 1 }, '紫卡王牌喊话：本回合全队战力与射门 +3，并抽 1 张牌'),
  shoutCard('sh_miracle_night', '奇迹之夜', 'epic', 1, { powerBonus: 4, heal: 1, draw: 1, grantShield: true }, '紫卡终极喊话：全队 +4、回 1 体、抽 1 牌并给最强队友挂铁人护盾'),
]

export const PITCH_CARDS: Readonly<Record<PitchCardId, PitchCardDef>> = Object.fromEntries(
  ALL_CARD_LIST.map((c) => [c.id, c]),
) as Readonly<Record<PitchCardId, PitchCardDef>>

export const COLLECTIBLE_PITCH_CARDS: readonly PitchCardDef[] = ALL_CARD_LIST.filter(
  (c) => c.collectible !== false,
)

export const PITCH_CARDS_BY_RARITY: Readonly<Record<PitchCardRarity, readonly PitchCardDef[]>> = {
  common: COLLECTIBLE_PITCH_CARDS.filter((c) => c.rarity === 'common'),
  rare: COLLECTIBLE_PITCH_CARDS.filter((c) => c.rarity === 'rare'),
  epic: COLLECTIBLE_PITCH_CARDS.filter((c) => c.rarity === 'epic'),
}

export interface PitchCardPresetDeck {
  id: string
  name: string
  coachStyle: PitchCardCoachStyle
  desc: string
  cards: PitchCardId[]
}

/** 玩家入场免费获赠的 20 张纯白新手卡组，包含解围/盯防/铁人护盾/以多打少等基础战术机制。 */
export const STARTER_NEWBIE_DECK: readonly PitchCardId[] = [
  'gk_steady',
  'def_marker', 'def_bouncer',
  'def_fullback', 'def_fullback',
  'mid_runner', 'mid_press',
  'mid_anchor', 'mid_anchor',
  'fwd_youth', 'fwd_fox',
  'fwd_poacher', 'fwd_poacher',
  'act_onetwo', 'act_overlap',
  'act_lowshot', 'act_longball',
  'act_intercept',
  'sh_encourage',
  'sh_rest',
]

export function createStarterCollection(): Partial<Record<PitchCardId, number>> {
  const col: Partial<Record<PitchCardId, number>> = {}
  for (const id of STARTER_NEWBIE_DECK) {
    col[id] = (col[id] ?? 0) + 1
  }
  col.act_tackle = 1
  col.sh_regroup = 1
  col.sh_push = 1
  return col
}

/** 4 套 20 张高阶流派目标构筑（按玩家收藏自动智能匹配）。 */
export const STARTER_PITCH_CARD_DECKS: readonly PitchCardPresetDeck[] = [
  {
    id: 'blitz',
    name: '闪击快攻流',
    coachStyle: 'high_press',
    desc: '飞翼前插 + 上帝直塞返费 + 倒钩/神仙外脚背，极速打出多牌连招抢先攻入 2 球。',
    cards: [
      'gk_octopus',
      'def_wing_god', 'def_turbo_wb',
      'mid_tempo', 'mid_architect',
      'fwd_winger', 'fwd_winger',
      'fwd_tower', 'fwd_tower',
      'fwd_phenom', 'fwd_golden_boot',
      'act_god_pass', 'act_through',
      'act_tiki_taka', 'act_cross',
      'act_bicycle', 'act_trivela',
      'sh_all_out', 'sh_berate', 'sh_miracle_night',
    ],
  },
  {
    id: 'bus',
    name: '铁桶防反流',
    coachStyle: 'park_bus',
    desc: '铁人铁卫 + 贴身盯防锁死对手王牌，靠大脚长传解围与反击号角一击制胜。',
    cards: [
      'gk_god', 'gk_octopus',
      'def_kaiser', 'def_titan',
      'def_emperor', 'def_captain_cb',
      'def_shadow', 'def_interceptor',
      'mid_vortex', 'mid_destroyer',
      'fwd_phenom', 'fwd_hawk',
      'act_press_trap', 'act_press_trap',
      'act_counter_long', 'act_god_pass',
      'act_bicycle', 'act_trivela',
      'sh_tactical_pause', 'sh_miracle_night',
    ],
  },
  {
    id: 'control',
    name: '传控重炮流',
    coachStyle: 'balanced',
    desc: '十号魔术师 + 绿茵建筑师减费返费连招，拉扯防线后用 30 米超级重炮直接轰门。',
    cards: [
      'gk_god',
      'def_kaiser', 'def_shadow',
      'mid_maestro', 'mid_maestro',
      'mid_architect', 'mid_artillery',
      'mid_tempo', 'mid_playmaker',
      'fwd_goat', 'fwd_phenom',
      'act_through', 'act_god_pass',
      'act_longshot', 'act_longshot',
      'act_tiki_taka', 'act_curler',
      'act_trivela',
      'sh_tactical_pause', 'sh_miracle_night',
    ],
  },
  {
    id: 'balanced',
    name: '蓝卡战术流',
    coachStyle: 'balanced',
    desc: '零紫卡纯蓝战术阵容，集齐盯防、拉扯、快反、减费与过人，抽到紫卡随时升级。',
    cards: [
      'gk_sweeper', 'gk_cat',
      'def_shadow', 'def_captain_cb',
      'def_interceptor', 'def_overlap_rb',
      'mid_b2b', 'mid_tempo',
      'mid_destroyer', 'mid_playmaker',
      'fwd_winger', 'fwd_dribbler',
      'fwd_shadow_st', 'fwd_blade',
      'act_through', 'act_tiki_taka',
      'act_press_trap', 'act_curler',
      'sh_all_out', 'sh_tactical_pause',
    ],
  },
]

const RARITY_WEIGHT: Record<PitchCardRarity, number> = { epic: 30, rare: 20, common: 10 }

/** 根据玩家当前收藏一键配出 20 张可用卡组：优先纳入心仪目标卡或全部强力紫/蓝卡，再用已拥有卡补齐 20 张。 */
export function buildOwnedDeckFromCollection(
  collection: Partial<Record<PitchCardId, number>>,
  preferredList?: readonly PitchCardId[],
): PitchCardId[] {
  const result: PitchCardId[] = []
  const used: Partial<Record<PitchCardId, number>> = {}
  const tryPush = (id: PitchCardId) => {
    if (result.length >= PITCH_CARDS_DECK_SIZE) return
    const def = PITCH_CARDS[id]
    if (!def || def.collectible === false) return
    const owned = Math.min(collection[id] ?? 0, maxCopiesForCard(def))
    const cur = used[id] ?? 0
    if (cur < owned) {
      used[id] = cur + 1
      result.push(id)
    }
  }

  if (preferredList) {
    for (const id of preferredList) tryPush(id)
  }

  const sortedPool = [...COLLECTIBLE_PITCH_CARDS].sort(
    (a, b) => RARITY_WEIGHT[b.rarity] - RARITY_WEIGHT[a.rarity] || (b.power ?? b.save ?? 0) - (a.power ?? a.save ?? 0) || a.cost - b.cost,
  )
  for (const def of sortedPool) {
    const owned = Math.min(collection[def.id] ?? 0, maxCopiesForCard(def))
    while ((used[def.id] ?? 0) < owned && result.length < PITCH_CARDS_DECK_SIZE) {
      tryPush(def.id)
    }
  }
  return result
}

/** 12 套阶梯名帅幽灵卡组：1000–1080 纯白新手，1100–1250 蓝卡战术，1300+ 满编紫卡王牌。 */
export const MASTER_GHOST_SNAPSHOTS: readonly PitchCardGhostSnapshot[] = [
  { id: 'preset-academy-xi', ownerName: '青训教头', clubColor: '#22c55e', deckName: '白卡新兵连', coachStyle: 'balanced', mmr: 1000, cards: [...STARTER_NEWBIE_DECK], isPreset: true },
  { id: 'preset-sampa-samba', ownerName: '桑巴青训营', clubColor: '#16a34a', deckName: '白卡快攻队', coachStyle: 'high_press', mmr: 1050, cards: [...STARTER_NEWBIE_DECK], isPreset: true },
  { id: 'preset-catenaccio', ownerName: '米兰稳守派', clubColor: '#2563eb', deckName: '蓝卡战术阵', coachStyle: 'park_bus', mmr: 1120, cards: [...STARTER_PITCH_CARD_DECKS[3].cards], isPreset: true },
  { id: 'preset-london-counter', ownerName: '北伦敦快反派', clubColor: '#e11d48', deckName: '蓝卡战术流', coachStyle: 'balanced', mmr: 1180, cards: [...STARTER_PITCH_CARD_DECKS[3].cards], isPreset: true },
  { id: 'preset-galactico', ownerName: '马德里重炮师', clubColor: '#eab308', deckName: '传控重炮流', coachStyle: 'balanced', mmr: 1260, cards: [...STARTER_PITCH_CARD_DECKS[2].cards], isPreset: true },
  { id: 'preset-gegenpress', ownerName: '鲁尔摇滚主帅', clubColor: '#facc15', deckName: '闪击快攻流', coachStyle: 'high_press', mmr: 1320, cards: [...STARTER_PITCH_CARD_DECKS[0].cards], isPreset: true },
  { id: 'preset-tiki-taka', ownerName: '加泰传控大师', clubColor: '#dc2626', deckName: '魔术师学院', coachStyle: 'balanced', mmr: 1380, cards: [...STARTER_PITCH_CARD_DECKS[2].cards], isPreset: true },
  { id: 'preset-iron-bus', ownerName: '斯坦福桥狂人', clubColor: '#1d4ed8', deckName: '门神大巴阵', coachStyle: 'park_bus', mmr: 1440, cards: [...STARTER_PITCH_CARD_DECKS[1].cards], isPreset: true },
  { id: 'preset-wing-storm', ownerName: '老特拉福德爵爷', clubColor: '#ef4444', deckName: '吹风机倒钩风暴', coachStyle: 'high_press', mmr: 1500, cards: [...STARTER_PITCH_CARD_DECKS[0].cards], isPreset: true },
  { id: 'preset-bavaria-machine', ownerName: '巴伐利亚战车', clubColor: '#b91c1c', deckName: '自由人铁桶', coachStyle: 'park_bus', mmr: 1560, cards: [...STARTER_PITCH_CARD_DECKS[1].cards], isPreset: true },
  { id: 'preset-turin-wall', ownerName: '都灵斑马军团', clubColor: '#94a3b8', deckName: '紫卡铜墙铁壁', coachStyle: 'park_bus', mmr: 1620, cards: [...STARTER_PITCH_CARD_DECKS[1].cards], isPreset: true },
  { id: 'preset-legend-cannon', ownerName: '欧陆远射之王', clubColor: '#a855f7', deckName: '全紫王牌银河阵', coachStyle: 'balanced', mmr: 1680, cards: [...STARTER_PITCH_CARD_DECKS[2].cards], isPreset: true },
]

export const COACH_STYLE_LABELS: Record<PitchCardCoachStyle, string> = {
  high_press: '高位压迫',
  park_bus: '稳守反击',
  balanced: '均衡控场',
}

export function validatePitchCardDeck(
  cards: unknown,
  collection?: Partial<Record<PitchCardId, number>>,
): { ok: true; cards: PitchCardId[] } | { ok: false; error: string } {
  if (!Array.isArray(cards)) return { ok: false, error: '卡组格式无效' }
  if (cards.length !== PITCH_CARDS_DECK_SIZE) {
    return { ok: false, error: `卡组必须恰好包含 ${PITCH_CARDS_DECK_SIZE} 张卡牌（当前 ${cards.length} 张）` }
  }
  const counts: Partial<Record<PitchCardId, number>> = {}
  const validated: PitchCardId[] = []
  for (const raw of cards) {
    if (typeof raw !== 'string' || !(raw in PITCH_CARDS)) {
      return { ok: false, error: `包含未知卡牌：${String(raw)}` }
    }
    const id = raw as PitchCardId
    const def = PITCH_CARDS[id]
    if (def.collectible === false) {
      return { ok: false, error: `基础卡「${def.name}」不可放入主卡组` }
    }
    const next = (counts[id] ?? 0) + 1
    const limit = maxCopiesForCard(def)
    if (next > limit) {
      return {
        ok: false,
        error: `「${def.name}」最多携带 ${limit} 张`,
      }
    }
    if (collection) {
      const owned = collection[id] ?? 0
      if (next > owned) {
        return {
          ok: false,
          error: `收藏数量不足：「${def.name}」仅拥有 ${owned} 张，请先开包或合成`,
        }
      }
    }
    counts[id] = next
    validated.push(id)
  }
  return { ok: true, cards: validated }
}
