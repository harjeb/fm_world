import type { PitchCardCoachStyle, PitchCardDef, PitchCardGhostSnapshot, PitchCardId } from './types.ts'

export const PITCH_CARDS_DECK_SIZE = 24
export const PITCH_CARDS_MAX_COPIES_NORMAL = 2
export const PITCH_CARDS_MAX_COPIES_LEGEND = 1

export const PITCH_CARDS: Readonly<Record<PitchCardId, PitchCardDef>> = {
  // ===== 门将 (GK) =====
  gk_base: {
    id: 'gk_base',
    name: '青训门将',
    type: 'player',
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
    cost: 2,
    pos: 'GK',
    save: 3,
    desc: '替换门将：扑救 3',
  },
  gk_god: {
    id: 'gk_god',
    name: '门线战神',
    type: 'player',
    cost: 3,
    isLegend: true,
    pos: 'GK',
    save: 4,
    tags: ['anti_longshot'],
    desc: '扑救 4；对手从中场发动远射时威力 -1',
  },
  gk_sweeper: {
    id: 'gk_sweeper',
    name: '出击型门将',
    type: 'player',
    cost: 2,
    pos: 'GK',
    save: 3,
    tags: ['counter_draw'],
    desc: '扑救 3；神扑没收球权时抽 1 张牌',
  },

  // ===== 后卫 (DEF) =====
  def_sweeper: {
    id: 'def_sweeper',
    name: '清道夫中卫',
    type: 'player',
    cost: 2,
    pos: 'DEF',
    atk: 1,
    def: 3,
    shoot: 1,
    blockBonus: 2,
    stamina: 3,
    desc: '在己方后场为门将提供 +2 独立门线协防',
  },
  def_wall: {
    id: 'def_wall',
    name: '高空解围兽',
    type: 'player',
    cost: 3,
    pos: 'DEF',
    atk: 1,
    def: 4,
    shoot: 1,
    blockBonus: 2,
    stamina: 3,
    tags: ['anti_cross'],
    desc: '门线协防 +2；防《下底传中》额外 +1 封堵',
  },
  def_fullback: {
    id: 'def_fullback',
    name: '铁闸边卫',
    type: 'player',
    cost: 1,
    pos: 'DEF',
    atk: 2,
    def: 2,
    shoot: 2,
    blockBonus: 1,
    stamina: 2,
    desc: '低费万金油，提供 +1 门线协防',
  },
  def_ballplay: {
    id: 'def_ballplay',
    name: '出球中卫',
    type: 'player',
    cost: 2,
    pos: 'DEF',
    atk: 3,
    def: 2,
    shoot: 2,
    blockBonus: 1,
    stamina: 2,
    desc: '高推进出球后卫，提供 +1 门线协防',
  },

  // ===== 中场 (MID) =====
  mid_tempo: {
    id: 'mid_tempo',
    name: '中场节拍器',
    type: 'player',
    cost: 3,
    isLegend: true,
    pos: 'MID',
    atk: 3,
    def: 1,
    shoot: 3,
    blockBonus: 1,
    stamina: 3,
    tags: ['advance_draw'],
    desc: '每回合己方首次推进成功时抽 1 张牌',
  },
  mid_b2b: {
    id: 'mid_b2b',
    name: '全能B2B',
    type: 'player',
    cost: 2,
    pos: 'MID',
    atk: 3,
    def: 2,
    shoot: 3,
    blockBonus: 1,
    stamina: 3,
    desc: '攻防均衡的铁肺中场',
  },
  mid_cannon: {
    id: 'mid_cannon',
    name: '重炮前腰',
    type: 'player',
    cost: 3,
    pos: 'MID',
    atk: 3,
    def: 1,
    shoot: 4,
    blockBonus: 0,
    stamina: 2,
    tags: ['longshot_2'],
    desc: '从中场发动远射时射门威力额外 +2',
  },
  mid_destroyer: {
    id: 'mid_destroyer',
    name: '兽腰拦截者',
    type: 'player',
    cost: 2,
    pos: 'MID',
    atk: 1,
    def: 4,
    shoot: 1,
    blockBonus: 1,
    stamina: 3,
    tags: ['steal_1'],
    desc: '所在区参与抢断时判定额外 +1',
  },

  // ===== 前锋 (FWD) =====
  fwd_tower: {
    id: 'fwd_tower',
    name: '铁塔中锋',
    type: 'player',
    cost: 3,
    isLegend: true,
    pos: 'FWD',
    atk: 3,
    def: 1,
    shoot: 5,
    blockBonus: 1,
    stamina: 3,
    tags: ['cross_3'],
    desc: '在敌方后场接《下底传中》起脚时射门额外 +3',
  },
  fwd_winger: {
    id: 'fwd_winger',
    name: '边路超跑',
    type: 'player',
    cost: 2,
    pos: 'FWD',
    atk: 4,
    def: 1,
    shoot: 4,
    blockBonus: 0,
    stamina: 2,
    tags: ['fast_entry'],
    desc: '上场当回合所在区推进判定额外 +2',
  },
  fwd_poacher: {
    id: 'fwd_poacher',
    name: '禁区刺客',
    type: 'player',
    cost: 1,
    pos: 'FWD',
    atk: 3,
    def: 0,
    shoot: 4,
    blockBonus: 0,
    stamina: 2,
    tags: ['rebound_2'],
    desc: '低费尖刀；面对脱手二点球补射时威力额外 +2',
  },
  fwd_dribbler: {
    id: 'fwd_dribbler',
    name: '突破妖星',
    type: 'player',
    cost: 2,
    pos: 'FWD',
    atk: 4,
    def: 1,
    shoot: 4,
    blockBonus: 0,
    stamina: 2,
    desc: '高突破冲击型前锋',
  },

  // ===== 动作卡 (Action) =====
  act_through: {
    id: 'act_through',
    name: '手术刀直塞',
    type: 'action',
    cost: 2,
    desc: '球在中场且我方中场有人：跳过对抗直接送球进敌方后场并抽 1 牌',
  },
  act_cross: {
    id: 'act_cross',
    name: '下底传中',
    type: 'action',
    cost: 2,
    desc: '球在敌方后场且有我方球员：最强射手起脚射门，威力 +3',
  },
  act_longshot: {
    id: 'act_longshot',
    name: '30米重炮',
    type: 'action',
    cost: 3,
    desc: '球在中场且有我方球员：直接远射，威力 +4 且无视敌方 1 名协防后卫',
  },
  act_rainbow: {
    id: 'act_rainbow',
    name: '彩虹过人',
    type: 'action',
    cost: 1,
    desc: '令当前球区 1 名敌方最高防后卫本回合防守与协防归 0；未进禁区则顺势推进 (+2)',
  },
  act_lowshot: {
    id: 'act_lowshot',
    name: '贴地斩',
    type: 'action',
    cost: 1,
    desc: '球在敌方后场且有我方球员：低平球起脚射门，威力 +2',
  },
  act_onetwo: {
    id: 'act_onetwo',
    name: '二过一撞墙',
    type: 'action',
    cost: 1,
    desc: '有球推进判定 +2，成功前推 1 格并抽 1 张牌',
  },
  act_tackle: {
    id: 'act_tackle',
    name: '凶狠滑铲',
    type: 'action',
    cost: 1,
    desc: '无球抢断判定 +3，成功夺权；发动者吃黄牌（再吃即下场）',
  },
  act_press_steal: {
    id: 'act_press_steal',
    name: '全员围抢',
    type: 'action',
    cost: 2,
    desc: '无球抢断判定 +5；夺权后顺势前推 1 格',
  },
  act_counter_long: {
    id: 'act_counter_long',
    name: '防反长传',
    type: 'action',
    cost: 2,
    desc: '球在己方后场且有人：直接长传打入敌方后场并抽 1 牌',
  },
  act_sub_rush: {
    id: 'act_sub_rush',
    name: '二点补射',
    type: 'action',
    cost: 0,
    desc: '仅在敌方后场出现脱手【二点球】时可用：0 费立即补射，威力 +2',
  },
  act_rotate: {
    id: 'act_rotate',
    name: '战术轮换',
    type: 'action',
    cost: 1,
    desc: '从弃牌堆洗回最多 4 张牌进牌库并抽 2 张，场上己方全员恢复 1 体能',
  },

  // ===== 预置反制 (Trap) =====
  trap_save: {
    id: 'trap_save',
    name: '门线神扑【预置】',
    type: 'trap',
    cost: 2,
    desc: '预置反制：对手射门时自动翻开，本回合门线防线 +3',
  },
  trap_offside: {
    id: 'trap_offside',
    name: '造越位陷阱【预置】',
    type: 'trap',
    cost: 1,
    desc: '预置反制：对手将球推进/直塞/长传打入我方后场时翻开，打断并夺权',
  },
  trap_wall: {
    id: 'trap_wall',
    name: '禁区人墙【预置】',
    type: 'trap',
    cost: 1,
    desc: '预置反制：对手射门时翻开，令本次射门威力 -2 且我方抽 1 张牌',
  },

  // ===== 教练喊话 (Shout) =====
  sh_encourage: {
    id: 'sh_encourage',
    name: '鼓励',
    type: 'shout',
    cost: 1,
    desc: '平局或落后时：本回合全队推进与射门 +2 并抽 1 张牌',
  },
  sh_fireup: {
    id: 'sh_fireup',
    name: '点燃斗志',
    type: 'shout',
    cost: 2,
    desc: '本回合全队推进与射门 +3（回合末球区己方球员额外 -1 体能）',
  },
  sh_berate: {
    id: 'sh_berate',
    name: '严厉斥责',
    type: 'shout',
    cost: 2,
    desc: '比分落后时变为 0 费：本回合下一次射门威力 +4',
  },
  sh_focus: {
    id: 'sh_focus',
    name: '保持专注',
    type: 'shout',
    cost: 2,
    desc: '比分领先时减 1 费：直到下回合结束，己方后场防守与门线防线 +2',
  },
  sh_calm: {
    id: 'sh_calm',
    name: '冷静下来',
    type: 'shout',
    cost: 1,
    desc: '清除全队黄牌、场上全员恢复 1 体能并抽 1 张牌',
  },
  sh_nopressure: {
    id: 'sh_nopressure',
    name: '卸下包袱',
    type: 'shout',
    cost: 1,
    desc: '本回合下一张动作卡费用 -2',
  },
}

export const COLLECTIBLE_PITCH_CARDS: readonly PitchCardDef[] = Object.values(PITCH_CARDS).filter(
  (c) => c.collectible !== false,
)

export interface PitchCardPresetDeck {
  id: string
  name: string
  coachStyle: PitchCardCoachStyle
  desc: string
  cards: PitchCardId[]
}

export const STARTER_PITCH_CARD_DECKS: readonly PitchCardPresetDeck[] = [
  {
    id: 'blitz',
    name: '闪击快攻流',
    coachStyle: 'high_press',
    desc: '低费快马 + 下底传中 + 点燃斗志，4–6 回合极速抢 3 球；克制传控，怕铁桶预置反制。',
    cards: [
      'gk_sweeper',
      'def_fullback', 'def_fullback',
      'mid_b2b', 'mid_tempo',
      'fwd_winger', 'fwd_winger',
      'fwd_poacher', 'fwd_poacher',
      'fwd_dribbler', 'fwd_dribbler',
      'fwd_tower',
      'act_cross', 'act_cross',
      'act_lowshot', 'act_lowshot',
      'act_rainbow', 'act_rainbow',
      'act_onetwo', 'act_press_steal',
      'act_sub_rush',
      'sh_fireup', 'sh_nopressure', 'sh_berate',
    ],
  },
  {
    id: 'bus',
    name: '铁桶防反流',
    coachStyle: 'park_bus',
    desc: '厚实后卫 + 门线战神 + 满编预置反制，拖垮对手牌库并用防反长传偷鸡破门。',
    cards: [
      'gk_god', 'gk_steady',
      'def_sweeper', 'def_sweeper',
      'def_wall', 'def_wall',
      'def_fullback', 'def_ballplay',
      'mid_destroyer', 'mid_destroyer',
      'fwd_poacher', 'fwd_poacher',
      'act_tackle', 'act_tackle',
      'act_press_steal',
      'act_counter_long', 'act_counter_long',
      'act_lowshot', 'act_lowshot',
      'trap_save', 'trap_save',
      'trap_offside', 'trap_wall',
      'sh_focus',
    ],
  },
  {
    id: 'control',
    name: '中场传控重炮流',
    coachStyle: 'balanced',
    desc: '中场节拍器过牌 + 战术轮换洗牌续航，用手术刀直塞与 30 米重炮无视铁桶拆墙。',
    cards: [
      'gk_steady',
      'def_ballplay', 'def_fullback',
      'mid_tempo',
      'mid_b2b', 'mid_b2b',
      'mid_cannon', 'mid_cannon',
      'mid_destroyer',
      'fwd_dribbler', 'fwd_poacher',
      'act_through', 'act_through',
      'act_longshot', 'act_longshot',
      'act_onetwo', 'act_onetwo',
      'act_rainbow',
      'act_rotate', 'act_rotate',
      'trap_wall',
      'sh_encourage', 'sh_calm', 'sh_nopressure',
    ],
  },
  {
    id: 'balanced',
    name: '均衡大师流',
    coachStyle: 'balanced',
    desc: '全能攻防配置，兼具传中、重炮与预置反制，适合全面体验所有战术联动。',
    cards: [
      'gk_steady', 'gk_sweeper',
      'def_sweeper', 'def_fullback', 'def_wall',
      'mid_tempo', 'mid_b2b', 'mid_cannon',
      'fwd_tower', 'fwd_winger', 'fwd_poacher',
      'act_through', 'act_cross', 'act_longshot', 'act_onetwo', 'act_lowshot', 'act_tackle',
      'trap_save', 'trap_offside',
      'sh_encourage', 'sh_focus', 'sh_calm', 'sh_fireup', 'sh_nopressure',
    ],
  },
]

/** 12 套预设名帅样板幽灵卡组（单机或开服初期兜底匹配）。 */
export const MASTER_GHOST_SNAPSHOTS: readonly PitchCardGhostSnapshot[] = [
  { id: 'preset-dutch-total', ownerName: '阿姆斯特丹名帅', clubColor: '#f97316', deckName: '荷兰全攻全守', coachStyle: 'high_press', mmr: 1050, cards: [...STARTER_PITCH_CARD_DECKS[0].cards], isPreset: true },
  { id: 'preset-catenaccio', ownerName: '米兰链式教父', clubColor: '#2563eb', deckName: '意大利链式防守', coachStyle: 'park_bus', mmr: 1120, cards: [...STARTER_PITCH_CARD_DECKS[1].cards], isPreset: true },
  { id: 'preset-galactico', ownerName: '马德里重炮师', clubColor: '#eab308', deckName: '银河重炮手', coachStyle: 'balanced', mmr: 1200, cards: [...STARTER_PITCH_CARD_DECKS[2].cards], isPreset: true },
  { id: 'preset-gegenpress', ownerName: '鲁尔摇滚主帅', clubColor: '#facc15', deckName: '重金属高位逼抢', coachStyle: 'high_press', mmr: 1280, cards: [...STARTER_PITCH_CARD_DECKS[0].cards], isPreset: true },
  { id: 'preset-tiki-taka', ownerName: '加泰传控大师', clubColor: '#dc2626', deckName: '中场节拍学院', coachStyle: 'balanced', mmr: 1350, cards: [...STARTER_PITCH_CARD_DECKS[2].cards], isPreset: true },
  { id: 'preset-iron-bus', ownerName: '斯坦福桥狂人', clubColor: '#1d4ed8', deckName: '90 分钟摆大巴', coachStyle: 'park_bus', mmr: 1420, cards: [...STARTER_PITCH_CARD_DECKS[1].cards], isPreset: true },
  { id: 'preset-wing-storm', ownerName: '老特拉福德爵爷', clubColor: '#ef4444', deckName: '两翼齐飞吹风机', coachStyle: 'high_press', mmr: 1480, cards: [...STARTER_PITCH_CARD_DECKS[3].cards], isPreset: true },
  { id: 'preset-sampa-samba', ownerName: '桑巴魔术师', clubColor: '#22c55e', deckName: '彩虹过人秀', coachStyle: 'high_press', mmr: 1000, cards: [...STARTER_PITCH_CARD_DECKS[0].cards], isPreset: true },
  { id: 'preset-london-counter', ownerName: '北伦敦快反派', clubColor: '#e11d48', deckName: '防反闪电战', coachStyle: 'park_bus', mmr: 1180, cards: [...STARTER_PITCH_CARD_DECKS[3].cards], isPreset: true },
  { id: 'preset-bavaria-machine', ownerName: '巴伐利亚战车', clubColor: '#b91c1c', deckName: '立体轰炸铁塔', coachStyle: 'balanced', mmr: 1550, cards: [...STARTER_PITCH_CARD_DECKS[3].cards], isPreset: true },
  { id: 'preset-turin-wall', ownerName: '都灵斑马军团', clubColor: '#94a3b8', deckName: '铜墙铁壁陷阱阵', coachStyle: 'park_bus', mmr: 1620, cards: [...STARTER_PITCH_CARD_DECKS[1].cards], isPreset: true },
  { id: 'preset-legend-cannon', ownerName: '欧陆远射之王', clubColor: '#a855f7', deckName: '中圈重炮轰鸣', coachStyle: 'balanced', mmr: 1680, cards: [...STARTER_PITCH_CARD_DECKS[2].cards], isPreset: true },
]

export const COACH_STYLE_LABELS: Record<PitchCardCoachStyle, string> = {
  high_press: '高位压迫',
  park_bus: '稳守反击',
  balanced: '均衡控场',
}

export function validatePitchCardDeck(cards: unknown): { ok: true; cards: PitchCardId[] } | { ok: false; error: string } {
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
    const limit = def.isLegend ? PITCH_CARDS_MAX_COPIES_LEGEND : PITCH_CARDS_MAX_COPIES_NORMAL
    if (next > limit) {
      return {
        ok: false,
        error: def.isLegend ? `王牌卡「${def.name}」最多携带 1 张` : `普通卡「${def.name}」最多携带 2 张`,
      }
    }
    counts[id] = next
    validated.push(id)
  }
  return { ok: true, cards: validated }
}
