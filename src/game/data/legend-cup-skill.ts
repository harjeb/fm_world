import type { AttrKey, LegendBook, SkillBookId, SpecialBookSkillId } from '../types.ts'

export type SpecialBookRequirement = { attr: AttrKey; silver?: number; gold: number; rainbow: number }

export type SpecialBookSkillDef = {
  id: SpecialBookSkillId
  name: string
  desc: string
  condition: string
  cost: '低' | '中' | '高'
  scope: 'any' | 'field' | 'gk'
  /** 仅培养被动书为 true：携带在培养技能书槽即生效，不占球员实战 4+2 技能槽。 */
  passiveBook?: true
  requires: SpecialBookRequirement[]
  effect: string
}

export const LEGEND_STAR_BOOK_ID: SpecialBookSkillId = 'lg_legend_star'
export const LEGEND_STAR_EVENT_ID = 'legend_star_event'
export const LEGEND_STAR_INHERIT_EVENT_ID = 'legend_star_inherit_event'
/** 携带《传奇之星》彩书时，每次常规培养行动独立触发彩色事件的概率（10%）。 */
export const LEGEND_STAR_EVENT_CHANCE = 0.1
export const LEGEND_STAR_INHERIT_CHANCE = 0.001
/** 单轮培养最多触发彩色事件次数。 */
export const LEGEND_STAR_MAX_TRIGGERS = 3
/** 彩色事件二选一后为所选主属性带来的固定净增。 */
export const LEGEND_STAR_ATTR_GAIN = 100
/** 彩色事件每次提供的随机未满主属性选项数。 */
export const LEGEND_STAR_CHOICES = 2

export const LEGEND_CUP_REWARD_BOOK: LegendBook = {
  id: LEGEND_STAR_BOOK_ID,
  tier: 'rainbow',
}

/** 02 经典国家队杯冠军唯一彩色技能书：《同袍之志》（同国家队友加成光环）。 */
export const CLASSIC_CUP_REWARD_BOOK_ID: SpecialBookSkillId = 'lg_national_bond'
/** 同国家队友光环最多计入的场上其他同国籍队友人数（6 名同国籍同场满层）。 */
export const NATIONAL_BOND_MAX_COMPATRIOTS = 5
/** 每名同国籍队友提供的基础有效属性增量（彩虹 ×1.4 = +1.4/层，满 5 层 +7.0）。 */
export const NATIONAL_BOND_BASE_BONUS = 1
export const NATIONAL_BOND_ATTRS = ['passing', 'firstTouch', 'composure', 'decisions', 'teamwork'] as const satisfies readonly AttrKey[]

export const CLASSIC_CUP_REWARD_BOOK: LegendBook = {
  id: CLASSIC_CUP_REWARD_BOOK_ID,
  tier: 'rainbow',
}

export const SPECIAL_BOOK_SKILLS: Record<SpecialBookSkillId, SpecialBookSkillDef> = {
  lg_legend_star: {
    id: 'lg_legend_star',
    name: '传奇之星',
    desc: '传奇杯首次夺冠专属技能书。培养前带入书槽即全程生效，不占球员实战技能槽。',
    condition: '培养前带入技能书槽（不占实战技能槽）',
    cost: '高',
    scope: 'any',
    passiveBook: true,
    requires: [],
    effect: `携带生效：每次常规行动 ${Math.round(LEGEND_STAR_EVENT_CHANCE * 100)}% 触发彩色事件，从 ${LEGEND_STAR_CHOICES} 项随机未满主属性中二选一 +${LEGEND_STAR_ATTR_GAIN}（每轮最多 ${LEGEND_STAR_MAX_TRIGGERS} 次）`,
  },
  lg_national_bond: {
    id: 'lg_national_bond',
    name: '同袍之志',
    desc: '02 经典国家队杯冠军唯一彩色技能书。场上每多 1 名同国籍队友，鼓舞场上所有同国籍球员（含自身）提升传控与心智表现。',
    condition: `在场且有同国籍队友同场（最多 ${NATIONAL_BOND_MAX_COMPATRIOTS} 层，同国籍不叠加）`,
    cost: '高',
    scope: 'any',
    requires: [{ attr: 'teamwork', gold: 12, rainbow: 14 }],
    effect: `同国籍光环（最多 ${NATIONAL_BOND_MAX_COMPATRIOTS} 层，同国籍不叠加）：场上每多 1 名同国籍队友，场上所有同国籍球员的传球、第一脚触球、镇定、决断与团队合作有效评分各 +1.4（满层 +7）`,
  },
}

export function isPassiveTrainingBook(id: SkillBookId): boolean {
  return id === LEGEND_STAR_BOOK_ID
}

/** 仅由对应赛事冠军权威发放的唯一彩书，不参与联赛随机掉落，也禁止客户端普通存档伪造。 */
export function isUniqueCupBook(id: SkillBookId): boolean {
  return id === LEGEND_STAR_BOOK_ID || id === CLASSIC_CUP_REWARD_BOOK_ID
}
