import { ATTR_META, POSITION_LABELS, attrLabel } from '../src/game/data/attributes.ts'
import { ROUTE_EFFECT_DESC, ROUTE_LABELS, ROUTE_SKILL } from '../src/game/data/events.ts'
import { STYLE_KEY_ATTRS } from '../src/game/data/key-attrs.ts'
import { PLAYER_SEEDS, PLAYER_STYLE_LABEL, STYLE_TRAIT } from '../src/game/data/players.ts'
import { ROLES } from '../src/game/data/roles.ts'
import { SHOP_DEBUFF_AUX_IDS, SHOP_DEBUFF_FIRST_SEASON, SHOP_DEBUFF_GK_IDS, SHOP_DEBUFF_OUTFIELD_IDS } from '../src/game/data/shop-debuff-skills.ts'
import { SHOP_INJURY_AUX_IDS, SHOP_INJURY_FIRST_SEASON } from '../src/game/data/shop-injury-skills.ts'
import { SHOP_RESERVE_AUX_SKILL_IDS, SHOP_RESERVE_GK_SKILL_IDS, SHOP_RESERVE_OUTFIELD_SKILL_IDS } from '../src/game/data/shop-skills.ts'
import { skillEffectText, skillTierNote, traitEffectText } from '../src/game/data/skill-effects.ts'
import { SKILLS, TRAITS, skillCategory } from '../src/game/data/skills.ts'
import { allStarKeeperTraits } from '../src/game/data/star-keepers.ts'
import { STAR_TRAITS } from '../src/game/data/star-traits.generated.ts'
import { FM27_STAR_TRAITS } from '../src/game/data/star-traits-fm27.generated.ts'
import { FM_LEGEND_STAR_TRAITS } from '../src/game/data/star-traits-fm-legends.generated.ts'
import { starTraitId, starTraitOf, starTraitText, type StarTrait } from '../src/game/data/star-traits.ts'
import { TSUBASA_TRAITS, isExclusiveSkill } from '../src/game/data/tsubasa-specials.ts'
import { MAIN_FIELD_ATTRS, MAIN_GK_ATTRS, isMainAttr } from '../src/game/scale.ts'
import { ACTIVITIES } from '../src/game/training-calendar.ts'
import type { AttrKey, BaseTraitId, Position, RouteId, SkillId, StyleId, TraitId } from '../src/game/types.ts'
import { YOUTH_FOCUSES } from '../src/game/youth.ts'
import {
  FFP_CHAMPIONS_TIER1_MAX,
  FFP_CHAMPIONS_TIER2_MAX,
  FFP_CHAMPIONS_TIER3_MAX,
  FFP_FREE_REG_MAX_ROUND,
  FFP_GRACE_ROUNDS,
  FFP_MAX_LOYAL_YOUTH_DISCOUNTS,
  FFP_MAX_REGISTERED,
  FFP_MAX_SEASON_DEDUCTION,
  FFP_MIN_REGISTERED,
  FFP_PEAK_LOOKBACK_ROUNDS,
  FFP_SOFT_CAP,
  FFP_START_SEASON,
  FFP_U20_EXEMPT_MAX_AGE,
  FFP_WINTER_REG_MAX_ROUND,
  FFP_WINTER_REG_START_ROUND,
} from '../src/game/ffp.ts'

const SEASON_4_GATED_SKILLS = new Set<string>([
  ...SHOP_RESERVE_OUTFIELD_SKILL_IDS,
  ...SHOP_RESERVE_GK_SKILL_IDS,
  ...SHOP_RESERVE_AUX_SKILL_IDS,
  ...SHOP_DEBUFF_OUTFIELD_IDS,
  ...SHOP_DEBUFF_GK_IDS,
  ...SHOP_DEBUFF_AUX_IDS,
])

const SEASON_5_GATED_SKILLS = new Set<string>(SHOP_INJURY_AUX_IDS)

const norm = (value: string): string => value.normalize('NFKC').toLocaleLowerCase('zh-CN').replace(/\s+/gu, '')

const STYLES_BY_TRAIT = (() => {
  const map = new Map<BaseTraitId, StyleId[]>()
  for (const [style, trait] of Object.entries(STYLE_TRAIT) as [StyleId, BaseTraitId][]) {
    const list = map.get(trait) ?? []
    list.push(style)
    map.set(trait, list)
  }
  return map
})()

type StarTraitEntry = { id: TraitId; trait: StarTrait; key: string; shortKey?: string }

const ALL_STAR_TRAITS: readonly StarTraitEntry[] = [
  ...(Object.entries(STAR_TRAITS) as [TraitId, StarTrait][]).map(([id, trait]) => ({
    id,
    trait,
    key: norm(trait.name),
  })),
  ...(Object.entries(FM27_STAR_TRAITS) as [TraitId, StarTrait][]).map(([id, trait]) => ({
    id,
    trait,
    key: norm(trait.name),
  })),
  ...(Object.entries(FM_LEGEND_STAR_TRAITS) as [TraitId, StarTrait][]).map(([id, trait]) => ({
    id,
    trait,
    key: norm(trait.name),
  })),
  ...allStarKeeperTraits().map(([id, trait]) => {
    const suffix = trait.name.includes('·') ? trait.name.split('·').slice(1).join('·') : ''
    return {
      id,
      trait,
      key: norm(trait.name),
      ...(suffix && Array.from(suffix).length >= 3 ? { shortKey: norm(suffix) } : {}),
    }
  }),
  ...(Object.entries(TSUBASA_TRAITS) as [TraitId, StarTrait][]).map(([id, trait]) => ({
    id,
    trait,
    key: norm(trait.name),
  })),
]

function isSkillOpenForSeason(id: SkillId, seasonIndex: number): boolean {
  if (SEASON_5_GATED_SKILLS.has(id) && seasonIndex < SHOP_INJURY_FIRST_SEASON) return false
  return seasonIndex >= SHOP_DEBUFF_FIRST_SEASON || !SEASON_4_GATED_SKILLS.has(id)
}

function formatBaseTraitFact(id: BaseTraitId): string {
  const trait = TRAITS[id]
  const effect = traitEffectText(id)
  const styles = STYLES_BY_TRAIT.get(id) ?? []
  const styleNotes = styles.map(style => {
    const attrs = STYLE_KEY_ATTRS[style].map(attrLabel).join('、')
    return `${PLAYER_STYLE_LABEL[style]}（推荐主属性：${attrs}）`
  })
  const stylePart = styleNotes.length ? `常见对应风格与默认重点主属性：${styleNotes.join('；')}。` : ''
  return `通用特性「${trait.name}」：${trait.desc}（${effect.replace(/。$/u, '')}）。${stylePart}`
}

function formatSkillFact(id: SkillId): string {
  const def = SKILLS[id]
  const cat = skillCategory(id)
  const slotNote = id === 'lg_legend_star'
    ? '被动培养技能书，带入书槽即生效，不占实战技能槽'
    : cat === 'auxiliary'
      ? '辅助技能，占 2 格辅助技能槽'
      : '主技能，占 4 格主技能槽'
  const tier = isExclusiveSkill(id) ? 'rainbow' : 'gold'
  const effect = skillEffectText(id, tier)
  const tierNote = skillTierNote(id)
  return `技能「${def.name}」（${slotNote}）：触发条件为${def.condition}；说明：${def.desc}${effect ? ` 效果参考（${tier === 'rainbow' ? '彩虹' : '金'}档）：${effect}` : ''}${tierNote ? ` ${tierNote}。` : ''}`
}

const TRAINING_QUERY = /培养|训练|怎么练|练什么|重点|加点|属性|能力|方向|养成|提升/u
const TRAIT_QUERY = /特性/u
const ROUTE_QUERY = /球风|烙印|培养路线|路线/u
const YOUTH_QUERY = /青训|小妖|苗子|在营/u
const STYLE_QUERY = /风格|类型|定位|职责/u
const FFP_QUERY = /ffp|fpp|薪资帽|工资帽|财政公平|奢侈税|超帽|压帽|减帽|罚分|违规点|注册名[单额]|u20|20岁|免名额|免额|豁免|忠臣青训|青训减免/iu
const U20_EXEMPT_QUERY = /u20|20岁|免名额|免额|豁免|注册名[单额]/iu

const MAIN_FIELD_NAMES = MAIN_FIELD_ATTRS.map(attrLabel).join('、')
const MAIN_GK_NAMES = MAIN_GK_ATTRS.map(attrLabel).join('、')
const YOUTH_FOCUS_SUMMARY = Object.values(YOUTH_FOCUSES)
  .map(item => item.attrs.length ? `${item.label}（${item.attrs.map(attrLabel).join('/')}）` : item.label)
  .join('、')

const POSITION_TRAINING_PATTERNS: readonly { pos: Position; match: RegExp; styles: readonly StyleId[] }[] = [
  { pos: 'GK', match: /门将|守门员/u, styles: ['gk_wall', 'gk_shotstopper', 'gk_sweeper'] },
  { pos: 'CB', match: /中卫|中后卫/u, styles: ['cb_stopper', 'cb_cover', 'cb_ballplaying'] },
  { pos: 'W', match: /边路|边锋|边后卫|边卫|翼卫/u, styles: ['fb_attacking', 'fb_playmaker', 'w_dribbler', 'w_crosser', 'w_finisher', 'w_playmaker', 'w_engine'] },
  { pos: 'CM', match: /中场|后腰|前腰|中前卫/u, styles: ['cm_playmaker', 'cm_creator', 'cm_destroyer', 'cm_box2box', 'cm_mezzala', 'cm_engine'] },
  { pos: 'ST', match: /前锋|中锋|射手/u, styles: ['st_finisher', 'st_poacher', 'st_target', 'st_runner', 'st_false9'] },
]

function formatPositionStyles(pos: Position, styles: readonly StyleId[]): string {
  const detail = styles
    .map(style => `${PLAYER_STYLE_LABEL[style]}（${STYLE_KEY_ATTRS[style].map(attrLabel).join('、')}）`)
    .join('；')
  return `${POSITION_LABELS[pos]}常见风格与推荐重点主属性：${detail}。`
}

/**
 * 为小助手的回答与审核阶段提供轻量、服务端核验的纯中文游戏公开百科事实：
 * 覆盖通用/球星特性、当前赛季已开放技能、球风烙印、位置职责、球员风格、属性说明与培养方向。
 * 严格按当前赛季过滤未开放的 S4+ 商店技能，不输出内部英文 ID 或枚举名。
 */
export function publicGameplayKnowledge(question: string, seasonIndex = 1): string[] {
  const q = norm(question)
  if (!q) return []

  const facts: string[] = []
  const add = (text: string) => {
    if (text && !facts.includes(text)) facts.push(text)
  }

  // 1. 球星 / 门将 / 翼系专属特性匹配（优先匹配更长的专属名称，避免「无双永动机」重复带出通用「永动机」）
  const matchedStarTraitKeys: string[] = []
  let matchedStarTraits = 0
  for (const entry of ALL_STAR_TRAITS) {
    if (!q.includes(entry.key) && (!entry.shortKey || !q.includes(entry.shortKey))) continue
    add(`专属特性「${entry.trait.name}」：${starTraitText(entry.trait)}`)
    matchedStarTraitKeys.push(entry.key)
    matchedStarTraits++
    if (matchedStarTraits >= 3) break
  }

  // 2. 通用特性精确匹配（20 项）
  let matchedTraits = 0
  for (const id of Object.keys(TRAITS) as BaseTraitId[]) {
    const nameKey = norm(TRAITS[id].name)
    if (!q.includes(nameKey)) continue
    if (matchedStarTraitKeys.some(k => k.includes(nameKey) && k !== nameKey)) continue
    add(formatBaseTraitFact(id))
    matchedTraits++
    if (matchedTraits >= 4) break
  }

  // 3. 若明确提到某位真实球星 +「特性」，补充该球星公开专属特性与风格
  if (TRAIT_QUERY.test(q) && matchedStarTraits < 3) {
    let matchedStars = 0
    for (const seed of PLAYER_SEEDS) {
      const nameKey = norm(seed.name)
      const shortLast = seed.name.includes('·') ? norm(seed.name.split('·').at(-1) ?? '') : ''
      const hitFull = Array.from(nameKey).length >= 2 && q.includes(nameKey)
      const hitLast = Array.from(shortLast).length >= 2 && q.includes(shortLast)
      if (!hitFull && !hitLast) continue
      const tid = starTraitId(seed.id)
      const trait = starTraitOf(tid)
      if (!trait) continue
      const keyAttrs = STYLE_KEY_ATTRS[seed.style].map(attrLabel).join('、')
      add(`球星「${seed.name}」（${POSITION_LABELS[seed.pos]}·${PLAYER_STYLE_LABEL[seed.style]}，默认重点主属性：${keyAttrs}）的专属特性「${trait.name}」：${starTraitText(trait)}`)
      matchedStars++
      if (matchedStars >= 2) break
    }
  }

  // 4. 仅问「特性」泛类问题（未命中具体特性名）时，给出 20 项通用特性概览
  if (TRAIT_QUERY.test(q) && matchedTraits === 0 && matchedStarTraits === 0 && facts.length === 0) {
    const names = (Object.values(TRAITS)).map(t => `${t.name}（${t.desc}）`).join('；')
    add(`通用特性共 20 项：${names}。真实球星则各自拥有独立专属特性。`)
  }

  // 5. 当前赛季已开放技能精确匹配（严格屏蔽未开放的 S4+ 商店备用/减益技能）
  let matchedSkills = 0
  for (const id of Object.keys(SKILLS) as SkillId[]) {
    if (!isSkillOpenForSeason(id, seasonIndex)) continue
    const name = SKILLS[id].name
    const nameKey = norm(name)
    if (Array.from(nameKey).length < 2 || !q.includes(nameKey)) continue
    // 2 字常用词仅在语境明显涉及技能/培养/特性或精准词（如铁肺/倒钩/挑射/滑铲/铁壁/门神）时匹配
    if (Array.from(nameKey).length === 2 && nameKey === '控场' && !/技能|书|槽|学|装备|搭配/u.test(q)) continue
    add(formatSkillFact(id))
    matchedSkills++
    if (matchedSkills >= 4) break
  }

  // 6. 培养路线 / 球风烙印匹配
  let matchedRoutes = 0
  for (const id of Object.keys(ROUTE_LABELS) as RouteId[]) {
    const label = ROUTE_LABELS[id]
    if (!q.includes(norm(label))) continue
    const paired = SKILLS[ROUTE_SKILL[id]]?.name
    add(`培养路线球风烙印「${label}」（不占 4+2 技能槽，随角色卡生效）：${ROUTE_EFFECT_DESC[id]}${paired ? `；对应路线技能为「${paired}」` : ''}。`)
    matchedRoutes++
    if (matchedRoutes >= 3) break
  }
  if (ROUTE_QUERY.test(q) && matchedRoutes === 0) {
    const list = (Object.keys(ROUTE_LABELS) as RouteId[]).map(id => `${ROUTE_LABELS[id]}（${ROUTE_EFFECT_DESC[id]}）`).join('；')
    add(`培养路线球风烙印（不占 4+2 技能槽，随装备角色卡在 2D 引擎生效）：${list}。`)
  }

  // 7. 场上职责匹配
  let matchedRoles = 0
  for (const role of Object.values(ROLES)) {
    if (!q.includes(norm(role.label))) continue
    const topAttrs = (Object.entries(role.weights) as [AttrKey, number][])
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4)
      .map(([k]) => attrLabel(k))
      .join('、')
    add(`职责「${role.label}」（${POSITION_LABELS[role.position]}）：${role.desc}；核心权重属性为${topAttrs}。`)
    matchedRoles++
    if (matchedRoles >= 3) break
  }

  // 8. 球员打法风格匹配（如全能中场、组织核心、支点中锋、跑动型中场等）
  let matchedStyles = 0
  for (const [style, label] of Object.entries(PLAYER_STYLE_LABEL) as [StyleId, string][]) {
    if (!q.includes(norm(label))) continue
    const attrs = STYLE_KEY_ATTRS[style].map(attrLabel).join('、')
    const trait = TRAITS[STYLE_TRAIT[style]]
    add(`球员风格「${label}」：默认重点培养主属性为${attrs}；随机球员对应通用特性为「${trait.name}」（${trait.desc}）。`)
    matchedStyles++
    if (matchedStyles >= 3) break
  }

  // 9. 具体属性名匹配（如视野、决断/决策、镇定、耐力、爆发、射术等）
  let matchedAttrs = 0
  for (const meta of Object.values(ATTR_META)) {
    const labelKey = norm(meta.label)
    const aliasHit = meta.key === 'decisions' && q.includes('决断')
    if (!q.includes(labelKey) && !aliasHit) continue
    const isMainField = isMainAttr(meta.key, false)
    const isMainGk = isMainAttr(meta.key, true)
    const scaleNote = isMainField && isMainGk
      ? '外场与门将均为主属性（0–1500）'
      : isMainField
        ? '外场主属性（0–1500）'
        : isMainGk
          ? '门将主属性（0–1500）'
          : '隐藏/辅助属性（0–40，20 以上成长减缓）'
    add(`属性「${meta.label}」（${meta.group}，${scaleNote}）：${meta.desc}。`)
    matchedAttrs++
    if (matchedAttrs >= 5) break
  }

  // 10. 训练课程精确匹配（仅 3 字以上专属课程名，避免「休息」「比赛」误触发）
  let matchedCourses = 0
  for (const act of ACTIVITIES) {
    const labelKey = norm(act.label)
    if (Array.from(labelKey).length < 3 || !q.includes(labelKey)) continue
    if (act.id === 'pressing' && !TRAINING_QUERY.test(q)) continue
    const gains = act.gains ? (Object.keys(act.gains) as AttrKey[]).map(attrLabel).join('、') : ''
    add(`训练课程「${act.label}」（体力 ${act.stamina}）：${act.desc}${gains ? ` 主要提升：${gains}。` : ''}`)
    matchedCourses++
    if (matchedCourses >= 3) break
  }

  // 11. 问到具体位置该如何培养时，补充该位置各风格的推荐重点主属性
  if (TRAINING_QUERY.test(q)) {
    let matchedPos = 0
    for (const item of POSITION_TRAINING_PATTERNS) {
      if (!item.match.test(q)) continue
      add(formatPositionStyles(item.pos, item.styles))
      matchedPos++
      if (matchedPos >= 2) break
    }
  }

  // 12. 当玩家问到培养/能力/加点/方向/青训或已命中特性/技能/风格/职责并询问如何培养时，补充主属性与培养方向基础规则
  const asksTrainingAdvice = TRAINING_QUERY.test(q) || YOUTH_QUERY.test(q) || (STYLE_QUERY.test(q) && (matchedTraits > 0 || matchedStarTraits > 0))
  if (asksTrainingAdvice && (facts.length > 0 || /重点|加点|怎么练|练什么|哪[种些个]?能力|哪[种些个]?属性|青训.*方向|方向.*青训/u.test(q))) {
    add(`属性与培养基础：外场主属性（0–1500）为${MAIN_FIELD_NAMES}；门将主属性（0–1500）为${MAIN_GK_NAMES}；其余属性（如耐力、视野、决策、无球跑位、防守站位、预判、镇定、团队合作、第一脚触球、灵活、头球）为 0–40 档辅助属性。每轮培养按日程选课（专项、体能、战术、录像、耐力拉练、高位逼抢等），自动培养默认优先强化对应风格的 2 项招牌主属性。`)
    if (YOUTH_QUERY.test(q) || matchedTraits > 0 || /哪种能力|哪些能力|重点培养/u.test(q)) {
      add(`青训可选重点培养方向：${YOUTH_FOCUS_SUMMARY}。在营按「目标位置＋重点能力」每日自动成长，正式提拔后才可进培养页刷角色卡。`)
    }
  }

  // 13. FFP 财政公平、注册薪资帽、超帽处罚与 U20 免名额（S5 起全级别联赛开放）
  if (seasonIndex >= FFP_START_SEASON && FFP_QUERY.test(q)) {
    add(`FFP 财政公平与注册薪资帽（全级别联赛统一实行；玩家口中的 FPP 即 FFP）：软帽为先锋联赛 ${FFP_SOFT_CAP.division2.toLocaleString()}、精英联赛 ${FFP_SOFT_CAP.division1.toLocaleString()}、冠军联赛 ${FFP_SOFT_CAP.champions.toLocaleString()}。每名注册球员的 FFP 计帽额 = 合同周薪 + CA 战力附加周薪（按近 ${FFP_PEAK_LOOKBACK_ROUNDS} 轮正式联赛与正式杯赛的滚动峰值 CA 计算，CA≤1200 附加为 0，1200 以上累进增长；临时卸载球员卡不会立刻降帽）。未注册球员不计入 FFP，也不能出战正式联赛和正式杯赛。本队连续效忠的自培青训（忠臣青训，每队最多 ${FFP_MAX_LOYAL_YOUTH_DISCOUNTS} 人）享 50% FFP 计帽减免。`)
    if (U20_EXEMPT_QUERY.test(q) || /注册|名额/u.test(q)) {
      add(`25 人注册名单与 U20 免名额（俗称 U20 免额）：正式联赛与正式杯赛需注册 ${FFP_MIN_REGISTERED}–${FFP_MAX_REGISTERED} 名成年球员（开季第 1–${FFP_FREE_REG_MAX_ROUND} 轮与半程冬窗第 ${FFP_WINTER_REG_START_ROUND}–${FFP_WINTER_REG_MAX_ROUND} 轮可自由调整注册名单，其余轮次锁定）。${FFP_U20_EXEMPT_MAX_AGE} 岁及以下（U20）球员与本队青训球员一样免占 ${FFP_MAX_REGISTERED} 人成年注册名额，可直接出战正式联赛与正式杯赛；但 U20 免名额球员仍会计入 FFP 总薪资帽（并非免计薪资帽）。`)
    }
    add(`超过 FFP 薪资帽的后果（按超帽幅度分档，在「俱乐部」页可查看当前档位与最强阵容 FFP 预估）：① 先锋/精英联赛分 1–3 档征收累进奢侈税并扣减比赛/转播分成收入（先锋减 5%/15%/30%，精英减 10%/25%/40%），不扣联赛积分、不禁引援；② 冠军联赛分 1–4 档：1 档（${FFP_SOFT_CAP.champions.toLocaleString()}–${FFP_CHAMPIONS_TIER1_MAX.toLocaleString()}）征奢侈税且收入减 15%；2 档（${FFP_CHAMPIONS_TIER1_MAX.toLocaleString()}–${FFP_CHAMPIONS_TIER2_MAX.toLocaleString()}）重度奢侈税且收入减 35%；3 档（${FFP_CHAMPIONS_TIER2_MAX.toLocaleString()}–${FFP_CHAMPIONS_TIER3_MAX.toLocaleString()}）高额奢侈税、收入减 60% 且每轮记 +1 违规点；4 档（超 ${FFP_CHAMPIONS_TIER3_MAX.toLocaleString()}）最高税率、收入减 85%、每轮记 +2 违规点并触发引援受限。冠军联赛累计每满 6 违规点扣 1 分联赛积分（单季上限扣 ${FFP_MAX_SEASON_DEDUCTION} 分），首次越线 1–2 档享 ${FFP_GRACE_ROUNDS} 轮预警宽限；欠税未清偿也会限制引援。`)
  }

  return facts
}
