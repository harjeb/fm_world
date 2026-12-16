import type {
  PitchCardCoachStyle,
  PitchCardDef,
  PitchCardGhostSnapshot,
  PitchCardId,
  PitchCardRarity,
} from './types.ts'

export const PITCH_CARDS_DECK_SIZE = 20
export const PITCH_CARDS_MAX_COPIES_NORMAL = 2
export const PITCH_CARDS_MAX_COPIES_EPIC = 1

/** 单包 1 张卡，三档概率严格为：紫 5% / 蓝 25% / 白 70%。 */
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

export const PITCH_CARDS: Readonly<Record<PitchCardId, PitchCardDef>> = {
  // ===== 门将 (GK) · 同为 2 费：白 3 / 蓝 4+回体 / 紫 6+防远射 =====
  gk_base: {
    id: 'gk_base',
    name: '青训门将',
    type: 'player',
    rarity: 'common',
    cost: 0,
    collectible: false,
    pos: 'GK',
    save: 2,
    desc: '初始免费门将：扑救 2',
  },
  gk_steady: {
    id: 'gk_steady',
    name: '稳健门卫',
    type: 'player',
    rarity: 'common',
    cost: 2,
    pos: 'GK',
    save: 3,
    desc: '白卡门将：扑救 3',
  },
  gk_sweeper: {
    id: 'gk_sweeper',
    name: '出击门将',
    type: 'player',
    rarity: 'rare',
    cost: 2,
    pos: 'GK',
    save: 4,
    tags: ['counter_draw'],
    desc: '蓝卡门将：扑救 4；成功扑出射门时抽 1 张牌',
  },
  gk_god: {
    id: 'gk_god',
    name: '门线战神',
    type: 'player',
    rarity: 'epic',
    cost: 2,
    isLegend: true,
    pos: 'GK',
    save: 6,
    tags: ['anti_longshot'],
    desc: '紫卡门神：扑救 6；对手远射时防线再 +1',
  },

  // ===== 后卫 (DEF) · 己方后场默认协防 +1，guard_2 为 +2 =====
  def_rookie: {
    id: 'def_rookie',
    name: '梯队后卫',
    type: 'player',
    rarity: 'common',
    cost: 1,
    pos: 'DEF',
    power: 2,
    stamina: 2,
    desc: '白卡后卫：在己方后场提供 +1 门线协防',
  },
  def_fullback: {
    id: 'def_fullback',
    name: '铁闸边卫',
    type: 'player',
    rarity: 'common',
    cost: 2,
    pos: 'DEF',
    power: 3,
    stamina: 3,
    desc: '白卡耐力后卫：在己方后场提供 +1 门线协防',
  },
  def_sweeper: {
    id: 'def_sweeper',
    name: '清道夫中卫',
    type: 'player',
    rarity: 'rare',
    cost: 2,
    pos: 'DEF',
    power: 4,
    stamina: 3,
    tags: ['steal_1'],
    desc: '蓝卡中卫：后场协防 +1；所在区逼抢判定额外 +1',
  },
  def_wall: {
    id: 'def_wall',
    name: '钢铁中卫',
    type: 'player',
    rarity: 'rare',
    cost: 2,
    pos: 'DEF',
    power: 4,
    stamina: 3,
    tags: ['guard_2'],
    desc: '蓝卡铁闸：在己方后场提供 +2 门线协防',
  },
  def_kaiser: {
    id: 'def_kaiser',
    name: '绿茵自由人',
    type: 'player',
    rarity: 'epic',
    cost: 2,
    isLegend: true,
    pos: 'DEF',
    power: 6,
    stamina: 3,
    tags: ['guard_2', 'enter_draw'],
    desc: '紫卡后防领袖：6 战力、后场协防 +2，入场立刻抽 1 张牌',
  },

  // ===== 中场 (MID) =====
  mid_runner: {
    id: 'mid_runner',
    name: '跑动工兵',
    type: 'player',
    rarity: 'common',
    cost: 1,
    pos: 'MID',
    power: 2,
    stamina: 2,
    desc: '白卡中场工兵，低费补位拼抢',
  },
  mid_anchor: {
    id: 'mid_anchor',
    name: '拦截后腰',
    type: 'player',
    rarity: 'common',
    cost: 2,
    pos: 'MID',
    power: 3,
    stamina: 3,
    desc: '白卡稳健后腰，体能充沛',
  },
  mid_b2b: {
    id: 'mid_b2b',
    name: '全能中场',
    type: 'player',
    rarity: 'rare',
    cost: 2,
    pos: 'MID',
    power: 4,
    stamina: 3,
    tags: ['enter_draw'],
    desc: '蓝卡中场核心：4 战力，入场时立刻抽 1 张牌',
  },
  mid_cannon: {
    id: 'mid_cannon',
    name: '重炮前腰',
    type: 'player',
    rarity: 'rare',
    cost: 2,
    pos: 'MID',
    power: 4,
    stamina: 3,
    tags: ['longshot_1'],
    desc: '蓝卡攻击前腰：4 战力，从中场远射时威力额外 +1',
  },
  mid_maestro: {
    id: 'mid_maestro',
    name: '十号魔术师',
    type: 'player',
    rarity: 'epic',
    cost: 2,
    isLegend: true,
    pos: 'MID',
    power: 6,
    stamina: 3,
    tags: ['enter_draw', 'zone_aura_1'],
    desc: '紫卡组织大师：6 战力、入场抽 1 牌，所在区域我方战力与射门 +2',
  },

  // ===== 前锋 (FWD) =====
  fwd_youth: {
    id: 'fwd_youth',
    name: '青训前锋',
    type: 'player',
    rarity: 'common',
    cost: 1,
    pos: 'FWD',
    power: 2,
    stamina: 2,
    desc: '白卡锋线新秀，低费抢占禁区',
  },
  fwd_poacher: {
    id: 'fwd_poacher',
    name: '禁区射手',
    type: 'player',
    rarity: 'common',
    cost: 2,
    pos: 'FWD',
    power: 3,
    stamina: 2,
    desc: '白卡稳定终结手，适合门前起脚',
  },
  fwd_winger: {
    id: 'fwd_winger',
    name: '边路快马',
    type: 'player',
    rarity: 'rare',
    cost: 1,
    pos: 'FWD',
    power: 3,
    stamina: 2,
    tags: ['rush_2'],
    desc: '蓝卡爆点边锋：1 费 3 战力，上场当回合推进判定额外 +2',
  },
  fwd_tower: {
    id: 'fwd_tower',
    name: '铁塔中锋',
    type: 'player',
    rarity: 'epic',
    cost: 2,
    isLegend: true,
    pos: 'FWD',
    power: 6,
    stamina: 3,
    tags: ['action_shot_2'],
    desc: '紫卡禁区霸主：6 战力，配合任意射门动作卡起脚威力额外 +3',
  },
  fwd_phenom: {
    id: 'fwd_phenom',
    name: '外星人杀手',
    type: 'player',
    rarity: 'epic',
    cost: 2,
    isLegend: true,
    pos: 'FWD',
    power: 7,
    stamina: 3,
    tags: ['ignore_blockers'],
    desc: '紫卡单兵王牌：7 战力碾压，射门时无视对手全部后卫协防',
  },

  // ===== 动作卡 (Action) =====
  act_onetwo: {
    id: 'act_onetwo',
    name: '二过一',
    type: 'action',
    rarity: 'common',
    cost: 1,
    desc: '有球推进：本区推进判定 +2',
  },
  act_lowshot: {
    id: 'act_lowshot',
    name: '贴地斩',
    type: 'action',
    rarity: 'common',
    cost: 1,
    desc: '球在敌方后场时起脚射门，威力 +2',
  },
  act_tackle: {
    id: 'act_tackle',
    name: '凶狠抢断',
    type: 'action',
    rarity: 'common',
    cost: 1,
    desc: '无球逼抢：当前区抢断判定 +2',
  },
  act_through: {
    id: 'act_through',
    name: '手术刀直塞',
    type: 'action',
    rarity: 'rare',
    cost: 1,
    desc: '蓝卡传球：球在中场时跳过对抗直接推入敌方后场，并抽 1 张牌',
  },
  act_cross: {
    id: 'act_cross',
    name: '下底传中',
    type: 'action',
    rarity: 'rare',
    cost: 1,
    desc: '蓝卡传中：球在敌方后场时发动射门，威力 +3',
  },
  act_counter_long: {
    id: 'act_counter_long',
    name: '防反长传',
    type: 'action',
    rarity: 'rare',
    cost: 1,
    desc: '蓝卡快反：球在己方后场时直接长传打入敌方后场，并抽 1 张牌',
  },
  act_longshot: {
    id: 'act_longshot',
    name: '30 米超级重炮',
    type: 'action',
    rarity: 'epic',
    cost: 2,
    isLegend: true,
    desc: '紫卡绝技：球在中场即可直接远射，威力 +5 且无视后卫协防',
  },
  act_bicycle: {
    id: 'act_bicycle',
    name: '倒钩绝杀',
    type: 'action',
    rarity: 'epic',
    cost: 1,
    isLegend: true,
    desc: '紫卡神射：球在敌方后场起脚射门，威力 +5 并抽 1 张牌',
  },

  // ===== 教练喊话 (Shout) =====
  sh_encourage: {
    id: 'sh_encourage',
    name: '场边鼓励',
    type: 'shout',
    rarity: 'common',
    cost: 1,
    desc: '本回合全队战力与射门 +1，并抽 1 张牌',
  },
  sh_rest: {
    id: 'sh_rest',
    name: '补水调整',
    type: 'shout',
    rarity: 'common',
    cost: 1,
    desc: '场上己方全员恢复 1 点体能，并抽 1 张牌',
  },
  sh_fireup: {
    id: 'sh_fireup',
    name: '点燃斗志',
    type: 'shout',
    rarity: 'rare',
    cost: 1,
    desc: '蓝卡喊话：本回合全队战力与射门 +2',
  },
  sh_berate: {
    id: 'sh_berate',
    name: '吹风机逆转',
    type: 'shout',
    rarity: 'epic',
    cost: 1,
    isLegend: true,
    desc: '紫卡王牌喊话：本回合全队战力与射门 +3，并抽 1 张牌',
  },
}

export const COLLECTIBLE_PITCH_CARDS: readonly PitchCardDef[] = Object.values(PITCH_CARDS).filter(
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

/** 玩家入场免费获赠的 20 张纯白新手卡组，抽到蓝紫卡后即可直接替换升级。 */
export const STARTER_NEWBIE_DECK: readonly PitchCardId[] = [
  'gk_steady',
  'def_rookie', 'def_rookie',
  'def_fullback', 'def_fullback',
  'mid_runner', 'mid_runner',
  'mid_anchor', 'mid_anchor',
  'fwd_youth', 'fwd_youth',
  'fwd_poacher', 'fwd_poacher',
  'act_onetwo', 'act_onetwo',
  'act_lowshot', 'act_lowshot',
  'act_tackle',
  'sh_encourage',
  'sh_rest',
]

export function createStarterCollection(): Partial<Record<PitchCardId, number>> {
  const col: Partial<Record<PitchCardId, number>> = {}
  for (const id of STARTER_NEWBIE_DECK) {
    col[id] = (col[id] ?? 0) + 1
  }
  col.act_tackle = 2
  col.sh_encourage = 2
  return col
}

/** 4 套 20 张高阶流派目标构筑（按玩家收藏自动智能匹配）。 */
export const STARTER_PITCH_CARD_DECKS: readonly PitchCardPresetDeck[] = [
  {
    id: 'blitz',
    name: '闪击快攻流',
    coachStyle: 'high_press',
    desc: '边路快马 + 传中倒钩 + 吹风机爆发，以最快速度先入 2 球终结比赛。',
    cards: [
      'gk_sweeper',
      'def_sweeper', 'def_wall',
      'mid_b2b', 'mid_b2b',
      'fwd_winger', 'fwd_winger',
      'fwd_poacher', 'fwd_poacher',
      'fwd_tower',
      'fwd_phenom',
      'act_cross', 'act_cross',
      'act_through', 'act_through',
      'act_onetwo',
      'act_bicycle',
      'sh_fireup', 'sh_fireup',
      'sh_berate',
    ],
  },
  {
    id: 'bus',
    name: '铁桶防反流',
    coachStyle: 'park_bus',
    desc: '门线战神 + 自由人 + 钢铁中卫筑起高墙，再靠防反长传与紫卡杀手一击制胜。',
    cards: [
      'gk_god', 'gk_sweeper',
      'def_kaiser',
      'def_sweeper', 'def_sweeper',
      'def_wall', 'def_wall',
      'mid_b2b', 'mid_b2b',
      'fwd_winger', 'fwd_winger',
      'fwd_phenom',
      'act_tackle', 'act_tackle',
      'act_counter_long', 'act_counter_long',
      'act_cross', 'act_bicycle',
      'sh_fireup',
      'sh_berate',
    ],
  },
  {
    id: 'control',
    name: '传控重炮流',
    coachStyle: 'balanced',
    desc: '十号魔术师 + 全能中场掌控节奏，用手术刀直塞和 30 米超级重炮直接轰门。',
    cards: [
      'gk_god',
      'def_kaiser',
      'def_sweeper', 'def_sweeper',
      'mid_maestro',
      'mid_b2b', 'mid_b2b',
      'mid_cannon', 'mid_cannon',
      'fwd_winger', 'fwd_winger',
      'fwd_phenom',
      'act_through', 'act_through',
      'act_longshot',
      'act_cross', 'act_cross',
      'act_bicycle',
      'sh_fireup',
      'sh_berate',
    ],
  },
  {
    id: 'balanced',
    name: '蓝卡均衡流',
    coachStyle: 'balanced',
    desc: '零紫卡纯蓝白过渡阵容，攻防平衡，抽到任何紫卡即可直接替换起飞。',
    cards: [
      'gk_sweeper', 'gk_sweeper',
      'def_sweeper', 'def_sweeper',
      'def_wall', 'def_wall',
      'mid_b2b', 'mid_b2b',
      'mid_cannon', 'mid_cannon',
      'fwd_winger', 'fwd_winger',
      'act_through', 'act_through',
      'act_cross', 'act_cross',
      'act_counter_long',
      'act_tackle',
      'sh_fireup', 'sh_fireup',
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
    (a, b) => RARITY_WEIGHT[b.rarity] - RARITY_WEIGHT[a.rarity] || (b.power ?? b.save ?? 0) - (a.power ?? a.save ?? 0) || b.cost - a.cost,
  )
  for (const def of sortedPool) {
    const owned = Math.min(collection[def.id] ?? 0, maxCopiesForCard(def))
    while ((used[def.id] ?? 0) < owned && result.length < PITCH_CARDS_DECK_SIZE) {
      tryPush(def.id)
    }
  }
  return result
}

/** 12 套阶梯名帅幽灵卡组：1000–1080 纯白新手，1100–1250 蓝白过渡，1300+ 满编紫卡王牌。 */
export const MASTER_GHOST_SNAPSHOTS: readonly PitchCardGhostSnapshot[] = [
  { id: 'preset-academy-xi', ownerName: '青训教头', clubColor: '#22c55e', deckName: '白卡新兵连', coachStyle: 'balanced', mmr: 1000, cards: [...STARTER_NEWBIE_DECK], isPreset: true },
  { id: 'preset-sampa-samba', ownerName: '桑巴青训营', clubColor: '#16a34a', deckName: '白卡快攻队', coachStyle: 'high_press', mmr: 1050, cards: [...STARTER_NEWBIE_DECK], isPreset: true },
  { id: 'preset-catenaccio', ownerName: '米兰稳守派', clubColor: '#2563eb', deckName: '蓝白均衡阵', coachStyle: 'park_bus', mmr: 1120, cards: [...STARTER_PITCH_CARD_DECKS[3].cards], isPreset: true },
  { id: 'preset-london-counter', ownerName: '北伦敦快反派', clubColor: '#e11d48', deckName: '蓝卡均衡流', coachStyle: 'balanced', mmr: 1180, cards: [...STARTER_PITCH_CARD_DECKS[3].cards], isPreset: true },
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
        error: def.rarity === 'epic' ? `紫卡「${def.name}」最多携带 1 张` : `「${def.name}」最多携带 2 张`,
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
