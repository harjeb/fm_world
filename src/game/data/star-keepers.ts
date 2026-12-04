import type { SkillId, TraitId } from '../types.ts'
import type { StarTrait } from './star-traits.ts'

type KeeperProfile = { skill: SkillId; trait: StarTrait }

// Real-player seed IDs only. Existing gk_* skills are used rather than adding more stacking bonuses.
const KEEPERS: Readonly<Record<string, KeeperProfile>> = {
  p001: { skill: 'gk_safe_hands', trait: { name: '布冯·定海神针', kind: 'save', scope: 'any', when: 'ahead', goal: 3 } },
  p002: { skill: 'gk_close_down', trait: { name: '卡恩·狮王近卫', kind: 'save', scope: 'inBox', when: 'any', goal: 5 } },
  p003: { skill: 'gk_high_ball', trait: { name: '舒梅切尔·星形封堵', kind: 'save', scope: 'oneOnOne', when: 'any', goal: 5 } },
  p004: { skill: 'gk_long_kick', trait: { name: '范德萨·冷静接应', kind: 'pass', scope: 'pressured', when: 'any', success: 7 } },
  p005: { skill: 'gk_reflexes', trait: { name: '卡西利亚斯·读秒救险', kind: 'save', scope: 'inBox', when: 'late', goal: 8 } },
  p006: { skill: 'gk_high_ball', trait: { name: '切赫·空袭警戒', kind: 'save', scope: 'header', when: 'any', goal: 5 } },
  p007: { skill: 'gk_reflexes', trait: { name: '塞萨尔·飞身拦炮', kind: 'save', scope: 'longRange', when: 'any', goal: 5 } },
  p008: { skill: 'gk_sweeper', trait: { name: '诺伊尔·禁区外哨兵', kind: 'attr', attr: 'rushing', when: 'any', chance: 100, bonus: 100 } },
  p009: { skill: 'gk_reflexes', trait: { name: '德赫亚·近射反射', kind: 'save', scope: 'inBox', when: 'any', goal: 5.5 } },
  p010: { skill: 'gk_high_ball', trait: { name: '库尔图瓦·封锁远角', kind: 'save', scope: 'longRange', when: 'any', goal: 5.5 } },
  p011: { skill: 'gk_safe_hands', trait: { name: '奥布拉克·门线守成', kind: 'save', scope: 'any', when: 'level', goal: 3 } },
  p012: { skill: 'gk_long_kick', trait: { name: '特尔施特根·后场三角', kind: 'pass', scope: 'short', when: 'any', success: 6 } },
  p013: { skill: 'gk_sweeper', trait: { name: '洛里·抢先一步', kind: 'attr', attr: 'rushing', when: 'early', chance: 100, bonus: 180 } },
  p014: { skill: 'gk_reflexes', trait: { name: '纳瓦斯·逆风飞扑', kind: 'save', scope: 'any', when: 'behind', goal: 4 } },
  p015: { skill: 'gk_close_down', trait: { name: '阿利松·封死单刀', kind: 'save', scope: 'oneOnOne', when: 'any', goal: 6 } },
  p016: { skill: 'gk_long_kick', trait: { name: '埃德森·长传发令枪', kind: 'pass', scope: 'long', when: 'any', success: 6 } },
  p017: { skill: 'gk_high_ball', trait: { name: '多纳鲁马·十二码长臂', kind: 'save', scope: 'penalty', when: 'any', goal: 5 } },
  p018: { skill: 'gk_sweeper', trait: { name: '迈尼昂·压迫下出球', kind: 'pass', scope: 'pressured', when: 'any', success: 6 } },
  p019: { skill: 'gk_close_down', trait: { name: '马丁内斯·点球大战专家', kind: 'save', scope: 'penalty', when: 'any', goal: 7 } },
  p020: { skill: 'gk_high_ball', trait: { name: '拉亚·摘高球', kind: 'attr', attr: 'rushing', when: 'aerial', chance: 100, bonus: 160 } },
  p212: { skill: 'gk_high_ball', trait: { name: '门迪·空中防线', kind: 'save', scope: 'header', when: 'any', goal: 5.2 } },
  p214: { skill: 'gk_reflexes', trait: { name: '什琴斯尼·点球读心', kind: 'save', scope: 'penalty', when: 'any', goal: 6 } },
  p225: { skill: 'gk_reflexes', trait: { name: '索默·近距离弹簧', kind: 'save', scope: 'inBox', when: 'any', goal: 5.3 } },
  p252: { skill: 'gk_safe_hands', trait: { name: '布努·冷静扑点', kind: 'save', scope: 'penalty', when: 'any', goal: 6.5 } },
  p256: { skill: 'gk_safe_hands', trait: { name: '汉达诺维奇·点球猎手', kind: 'save', scope: 'penalty', when: 'any', goal: 7.5 } },
  p258: { skill: 'gk_close_down', trait: { name: '科贝尔·正面拦截', kind: 'save', scope: 'inBox', when: 'any', goal: 4.5 } },
  p295: { skill: 'gk_long_kick', trait: { name: '皮克福德·左脚反击', kind: 'pass', scope: 'long', when: 'behind', success: 8 } },
  p317: { skill: 'gk_safe_hands', trait: { name: '帕特里西奥·终场把关', kind: 'save', scope: 'any', when: 'late', goal: 4 } },
  p348: { skill: 'gk_high_ball', trait: { name: '波普·高门护航', kind: 'save', scope: 'header', when: 'any', goal: 5.5 } },
  p400: { skill: 'gk_reflexes', trait: { name: '奥乔亚·门前救险', kind: 'save', scope: 'inBox', when: 'secondHalf', goal: 6 } },
  p464: { skill: 'gk_long_kick', trait: { name: '布拉沃·后场过渡', kind: 'pass', scope: 'short', when: 'any', success: 5 } },
  p223: { skill: 'gk_safe_hands', trait: { name: '古拉茨·领先不慌', kind: 'save', scope: 'inBox', when: 'ahead', goal: 5 } },
  p246: { skill: 'gk_high_ball', trait: { name: '卡斯特尔斯·高空屏障', kind: 'save', scope: 'header', when: 'any', goal: 4.5 } },
  p275: { skill: 'gk_safe_hands', trait: { name: '赫拉德茨基·僵局救险', kind: 'save', scope: 'inBox', when: 'level', goal: 5 } },
  p276: { skill: 'gk_close_down', trait: { name: '鲍曼·脚下封堵', kind: 'save', scope: 'oneOnOne', when: 'ahead', goal: 6 } },
  p280: { skill: 'gk_long_kick', trait: { name: '拉姆斯代尔·摆脱逼抢', kind: 'pass', scope: 'pressured', when: 'any', success: 5 } },
  p300: { skill: 'gk_safe_hands', trait: { name: '索里亚·外围戒备', kind: 'save', scope: 'longRange', when: 'any', goal: 4 } },
  p339: { skill: 'gk_reflexes', trait: { name: '弗拉霍迪莫斯·客场救火', kind: 'save', scope: 'inBox', when: 'away', goal: 6 } },
  p356: { skill: 'gk_reflexes', trait: { name: '朗德罗·罚球心理战', kind: 'save', scope: 'penalty', when: 'any', goal: 6.8 } },
  p385: { skill: 'gk_long_kick', trait: { name: '弗莱肯·第一脚调度', kind: 'pass', scope: 'short', when: 'early', success: 7 } },
  p392: { skill: 'gk_close_down', trait: { name: '奥斯皮纳·抢近角', kind: 'save', scope: 'oneOnOne', when: 'secondHalf', goal: 6 } },
  p398: { skill: 'gk_reflexes', trait: { name: '米尼奥莱·扑点直觉', kind: 'save', scope: 'penalty', when: 'any', goal: 5.5 } },
  p408: { skill: 'gk_high_ball', trait: { name: '亨德森·六码领空', kind: 'attr', attr: 'rushing', when: 'aerial', chance: 100, bonus: 180 } },
  p412: { skill: 'gk_sweeper', trait: { name: '保·洛佩斯·后场出口', kind: 'pass', scope: 'short', when: 'ahead', success: 7 } },
  p428: { skill: 'gk_safe_hands', trait: { name: '瓜伊塔·越压越稳', kind: 'save', scope: 'inBox', when: 'behind', goal: 5 } },
  p429: { skill: 'gk_reflexes', trait: { name: '曼丹达·禁区反应', kind: 'save', scope: 'inBox', when: 'early', goal: 6 } },
  p442: { skill: 'gk_long_kick', trait: { name: '尼贝尔·拉开球场', kind: 'pass', scope: 'long', when: 'level', success: 6 } },
  p462: { skill: 'gk_high_ball', trait: { name: '希茨·关门迎高球', kind: 'save', scope: 'header', when: 'ahead', goal: 6 } },
  p499: { skill: 'gk_high_ball', trait: { name: '福斯特·门前硬仗', kind: 'save', scope: 'inBox', when: 'late', goal: 6 } },
}

const keeperTraits = new Map<TraitId, StarTrait>(Object.entries(KEEPERS).map(([id, profile]) => [`star_${id}_keeper`, profile.trait]))

export function starKeeperProfile(seedId: string): (KeeperProfile & { traitId: TraitId }) | undefined {
  if (!Object.hasOwn(KEEPERS, seedId)) return undefined
  return { ...KEEPERS[seedId], traitId: `star_${seedId}_keeper` }
}

export const starKeeperTrait = (id: TraitId): StarTrait | undefined => keeperTraits.get(id)

export function allStarKeeperTraits(): readonly [TraitId, StarTrait][] {
  return [...keeperTraits.entries()]
}
