import type {
  LaneEffect,
  PitchCardCoachStyle,
  PitchCardDef,
  PitchCardGhostSnapshot,
  PitchCardId,
  PitchCardPos,
  PitchCardRarity,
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

const effects: Record<LaneEffect, string> = {
  solid: '只提供基础战力。',
  wing: '放在左路或右路，战力 +2。',
  center: '放在中路，战力 +3。',
  team: '本路每多 1 张友方牌，自身战力 +1。',
  rally: '本路对手有 2 张或更多牌时，自身战力 +3。',
  press: '对手在这一路的总战力 −2，多张可叠加。',
  shield: '本路我方不受任何「压制」扣分。',
  solo: '本路我方只有这张牌时，战力 +3。',
  draw: '下回合额外抽 1 张牌。',
}

function laneCard(id: PitchCardId, name: string, role: PitchCardPos | 'action' | 'shout', rarity: PitchCardRarity,
  cost: number, power: number, effect: LaneEffect): PitchCardDef {
  const category: Pick<PitchCardDef, 'type' | 'pos'> = role === 'action' || role === 'shout' ? { type: role } : { type: 'player' as const, pos: role }
  return { id, name, ...category, rarity, cost, power, effect, desc: effects[effect], collectible: id !== 'gk_base', isLegend: rarity === 'epic' }
}

const ALL_CARD_LIST: readonly PitchCardDef[] = [
  laneCard('gk_base', '青训门将', 'GK', 'common', 0, 1, 'shield'),
  laneCard('gk_steady', '稳健门卫', 'GK', 'common', 3, 6, 'shield'),
  laneCard('gk_academy_pro', '替补门将', 'GK', 'common', 1, 2, 'shield'),
  laneCard('gk_tall', '高大门将', 'GK', 'common', 2, 4, 'shield'),
  laneCard('gk_reflex', '敏捷门将', 'GK', 'common', 3, 6, 'shield'),
  laneCard('gk_veteran', '老将门卫', 'GK', 'common', 6, 12, 'shield'),
  laneCard('gk_vocal', '指挥门将', 'GK', 'common', 2, 4, 'shield'),
  laneCard('gk_sweeper', '出击门将', 'GK', 'rare', 3, 6, 'shield'),
  laneCard('gk_spider', '蜘蛛门神', 'GK', 'rare', 4, 8, 'shield'),
  laneCard('gk_cat', '门线灵猫', 'GK', 'rare', 2, 4, 'shield'),
  laneCard('gk_giant', '巨人门将', 'GK', 'rare', 5, 10, 'shield'),
  laneCard('gk_god', '门线战神', 'GK', 'epic', 4, 8, 'shield'),
  laneCard('gk_octopus', '八爪鱼圣手', 'GK', 'epic', 2, 4, 'shield'),
  laneCard('def_rookie', '梯队后卫', 'DEF', 'common', 2, 2, 'press'),
  laneCard('def_fullback', '铁闸边卫', 'DEF', 'common', 4, 7, 'wing'),
  laneCard('def_marker', '盯人中卫', 'DEF', 'common', 2, 3, 'press'),
  laneCard('def_wingback', '翼卫新星', 'DEF', 'common', 1, 2, 'solid'),
  laneCard('def_bouncer', '铁人边卫', 'DEF', 'common', 2, 3, 'draw'),
  laneCard('def_stopper', '强壮中卫', 'DEF', 'common', 2, 4, 'solid'),
  laneCard('def_ballplay', '出球中卫', 'DEF', 'common', 3, 5, 'team'),
  laneCard('def_cover', '补位边卫', 'DEF', 'common', 4, 7, 'center'),
  laneCard('def_slide', '铲球专家', 'DEF', 'common', 2, 3, 'rally'),
  laneCard('def_tower_cb', '解围高塔', 'DEF', 'common', 3, 4, 'press'),
  laneCard('def_veteran_cb', '铁血老后卫', 'DEF', 'common', 6, 12, 'solo'),
  laneCard('def_leftback', '闪电左闸', 'DEF', 'common', 2, 3, 'wing'),
  laneCard('def_rightback', '稳健右闸', 'DEF', 'common', 3, 6, 'solid'),
  laneCard('def_utility', '万金油后卫', 'DEF', 'common', 1, 1, 'draw'),
  laneCard('def_sweeper', '清道夫中卫', 'DEF', 'rare', 2, 4, 'solid'),
  laneCard('def_wall', '钢铁中卫', 'DEF', 'rare', 3, 6, 'shield'),
  laneCard('def_turbo_wb', '涡轮翼卫', 'DEF', 'rare', 2, 3, 'center'),
  laneCard('def_interceptor', '断球猎手', 'DEF', 'rare', 1, 1, 'press'),
  laneCard('def_captain_cb', '防线队长', 'DEF', 'rare', 3, 5, 'team'),
  laneCard('def_regista_cb', '组织中卫', 'DEF', 'rare', 4, 8, 'solo'),
  laneCard('def_fortress', '移动堡垒', 'DEF', 'rare', 6, 11, 'wing'),
  laneCard('def_overlap_rb', '助攻飞翼', 'DEF', 'rare', 3, 5, 'wing'),
  laneCard('def_shadow', '贴身幽灵', 'DEF', 'rare', 4, 8, 'draw'),
  laneCard('def_kaiser', '绿茵自由人', 'DEF', 'epic', 2, 3, 'press'),
  laneCard('def_titan', '传奇铁卫', 'DEF', 'epic', 3, 5, 'team'),
  laneCard('def_wing_god', '黄金飞翼', 'DEF', 'epic', 4, 7, 'center'),
  laneCard('def_emperor', '后防大帝', 'DEF', 'epic', 6, 11, 'rally'),
  laneCard('mid_runner', '跑动工兵', 'MID', 'common', 1, 2, 'solid'),
  laneCard('mid_anchor', '拦截后腰', 'MID', 'common', 3, 5, 'center'),
  laneCard('mid_press', '逼抢中场', 'MID', 'common', 1, 1, 'press'),
  laneCard('mid_shuttle', '穿梭中前卫', 'MID', 'common', 2, 4, 'solid'),
  laneCard('mid_energetic', '铁肺工兵', 'MID', 'common', 1, 1, 'draw'),
  laneCard('mid_passer', '短传组织手', 'MID', 'common', 2, 3, 'draw'),
  laneCard('mid_holding', '拖后扫荡手', 'MID', 'common', 3, 5, 'team'),
  laneCard('mid_wide', '边前卫', 'MID', 'common', 4, 7, 'wing'),
  laneCard('mid_shooter', '远射中场', 'MID', 'common', 2, 3, 'rally'),
  laneCard('mid_med', '节奏调节器', 'MID', 'common', 3, 4, 'press'),
  laneCard('mid_spark', '幸运中场', 'MID', 'common', 4, 8, 'solo'),
  laneCard('mid_engine', '铁肺中场', 'MID', 'common', 6, 11, 'wing'),
  laneCard('mid_iron_dm', '硬汉后腰', 'MID', 'common', 5, 10, 'solid'),
  laneCard('mid_cam_rookie', '青年十号', 'MID', 'common', 4, 8, 'draw'),
  laneCard('mid_b2b', '全能中场', 'MID', 'rare', 2, 3, 'team'),
  laneCard('mid_cannon', '重炮前腰', 'MID', 'rare', 3, 5, 'team'),
  laneCard('mid_destroyer', '锁喉铁腰', 'MID', 'rare', 4, 7, 'center'),
  laneCard('mid_tempo', '节拍器大师', 'MID', 'rare', 2, 3, 'rally'),
  laneCard('mid_dynamo', '中场永动机', 'MID', 'rare', 1, 1, 'press'),
  laneCard('mid_playmaker', '配合前腰', 'MID', 'rare', 4, 8, 'solo'),
  laneCard('mid_mezzala', '肋部突击手', 'MID', 'rare', 1, 1, 'wing'),
  laneCard('mid_howitzer', '远程榴弹炮', 'MID', 'rare', 6, 12, 'solid'),
  laneCard('mid_general', '中场指挥官', 'MID', 'rare', 5, 10, 'draw'),
  laneCard('mid_maestro', '十号魔术师', 'MID', 'epic', 2, 3, 'team'),
  laneCard('mid_architect', '绿茵建筑师', 'MID', 'epic', 3, 5, 'team'),
  laneCard('mid_vortex', '传奇兽腰', 'MID', 'epic', 4, 7, 'center'),
  laneCard('mid_artillery', '世纪重炮手', 'MID', 'epic', 5, 9, 'rally'),
  laneCard('fwd_youth', '青训前锋', 'FWD', 'common', 1, 2, 'solid'),
  laneCard('fwd_poacher', '禁区射手', 'FWD', 'common', 5, 9, 'rally'),
  laneCard('fwd_sprinter', '冲刺新秀', 'FWD', 'common', 2, 3, 'wing'),
  laneCard('fwd_fox', '赌神机会主义', 'FWD', 'common', 1, 1, 'solo'),
  laneCard('fwd_press_st', '高位逼抢锋', 'FWD', 'common', 2, 3, 'draw'),
  laneCard('fwd_target', '支点高中锋', 'FWD', 'common', 2, 4, 'solid'),
  laneCard('fwd_wing_sub', '边路快脚', 'FWD', 'common', 3, 5, 'team'),
  laneCard('fwd_finisher', '冷静终结者', 'FWD', 'common', 4, 7, 'center'),
  laneCard('fwd_header_st', '抢点中锋', 'FWD', 'common', 2, 3, 'rally'),
  laneCard('fwd_false9', '伪九号', 'FWD', 'common', 3, 4, 'press'),
  laneCard('fwd_joker', '超级替补', 'FWD', 'common', 4, 7, 'rally'),
  laneCard('fwd_heavy_st', '重型中锋', 'FWD', 'common', 5, 9, 'wing'),
  laneCard('fwd_veteran_9', '老牌九号', 'FWD', 'common', 6, 12, 'solid'),
  laneCard('fwd_inside', '内切边锋', 'FWD', 'common', 4, 8, 'draw'),
  laneCard('fwd_winger', '边路快马', 'FWD', 'rare', 2, 3, 'wing'),
  laneCard('fwd_dribbler', '盘带精灵', 'FWD', 'rare', 1, 1, 'wing'),
  laneCard('fwd_sniper', '禁区狙击手', 'FWD', 'rare', 4, 7, 'center'),
  laneCard('fwd_aerial', '空霸中锋', 'FWD', 'rare', 2, 3, 'rally'),
  laneCard('fwd_shadow_st', '影锋刺客', 'FWD', 'rare', 3, 5, 'press'),
  laneCard('fwd_hawk', '禁区猎鹰', 'FWD', 'rare', 4, 8, 'solo'),
  laneCard('fwd_cannon_st', '爆射锋霸', 'FWD', 'rare', 6, 11, 'wing'),
  laneCard('fwd_blade', '反越位尖刀', 'FWD', 'rare', 3, 5, 'rally'),
  laneCard('fwd_complete', '全能前锋', 'FWD', 'rare', 6, 12, 'draw'),
  laneCard('fwd_tower', '铁塔中锋', 'FWD', 'epic', 2, 3, 'solo'),
  laneCard('fwd_phenom', '外星人杀手', 'FWD', 'epic', 3, 5, 'team'),
  laneCard('fwd_goat', '绿茵球王', 'FWD', 'epic', 6, 11, 'rally'),
  laneCard('fwd_golden_boot', '金靴传奇', 'FWD', 'epic', 6, 11, 'rally'),
  laneCard('act_onetwo', '二过一渗透', 'action', 'common', 1, 1, 'team'),
  laneCard('act_lowshot', '贴地斩', 'action', 'common', 2, 4, 'solid'),
  laneCard('act_tackle', '凶狠抢断', 'action', 'common', 1, 1, 'press'),
  laneCard('act_overlap', '边路套上', 'action', 'common', 2, 3, 'wing'),
  laneCard('act_volley', '幸运折射', 'action', 'common', 1, 1, 'draw'),
  laneCard('act_intercept', '断球快反', 'action', 'common', 2, 3, 'press'),
  laneCard('act_longball', '大脚解围', 'action', 'common', 1, 2, 'draw'),
  laneCard('act_outside_shot', '大力蒙一脚', 'action', 'common', 2, 3, 'center'),
  laneCard('act_through', '手术刀直塞', 'action', 'rare', 1, 1, 'team'),
  laneCard('act_cross', '下底传中', 'action', 'rare', 2, 3, 'wing'),
  laneCard('act_counter_long', '长传解围', 'action', 'rare', 1, 1, 'rally'),
  laneCard('act_press_trap', '反击号角', 'action', 'rare', 2, 2, 'press'),
  laneCard('act_tiki_taka', '调虎离山', 'action', 'rare', 1, 1, 'team'),
  laneCard('act_curler', '踩单车过人', 'action', 'rare', 2, 4, 'draw'),
  laneCard('act_longshot', '30 米超级重炮', 'action', 'epic', 4, 8, 'solid'),
  laneCard('act_bicycle', '倒钩绝杀', 'action', 'epic', 2, 3, 'team'),
  laneCard('act_god_pass', '上帝视角直塞', 'action', 'epic', 1, 1, 'team'),
  laneCard('act_trivela', '神仙外脚背', 'action', 'epic', 2, 3, 'rally'),
  laneCard('sh_encourage', '场边鼓励', 'shout', 'common', 1, 1, 'team'),
  laneCard('sh_rest', '补水调整', 'shout', 'common', 2, 3, 'draw'),
  laneCard('sh_push', '持续施压', 'shout', 'common', 1, 1, 'wing'),
  laneCard('sh_regroup', '死缠烂打', 'shout', 'common', 2, 4, 'shield'),
  laneCard('sh_fireup', '点燃斗志', 'shout', 'rare', 1, 1, 'rally'),
  laneCard('sh_tactical_pause', '流畅传导', 'shout', 'rare', 2, 3, 'draw'),
  laneCard('sh_all_out', '撞墙配合', 'shout', 'rare', 1, 1, 'team'),
  laneCard('sh_berate', '吹风机逆转', 'shout', 'epic', 2, 3, 'rally'),
  laneCard('sh_miracle_night', '奇迹之夜', 'shout', 'epic', 1, 1, 'rally'),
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

/** Starter list with no collection prerequisites. */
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
    desc: '优先抢下两路，用最后一张牌守住优势。',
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
    desc: '把「保护」牌放在对手有「压制」牌的路上，免去战力扣减。',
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
    desc: '保留高费牌，最后两回合集中补强。',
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
    desc: '观察双方的战力差，优先争夺接近的路线。',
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
    (a, b) => RARITY_WEIGHT[b.rarity] - RARITY_WEIGHT[a.rarity] || (b.power - 2 * b.cost) - (a.power - 2 * a.cost) || a.cost - b.cost,
  )
  // Reserve a playable curve before filling by rarity.
  for (const [cost, count] of [[1, 4], [2, 4], [3, 4], [4, 3], [5, 2], [6, 1]]) {
    for (const def of sortedPool) {
      if (def.cost !== cost) continue
      if (result.filter(id => PITCH_CARDS[id].cost === cost).length >= count) break
      tryPush(def.id)
    }
  }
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
    if (typeof raw !== 'string' || !Object.hasOwn(PITCH_CARDS, raw)) {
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
