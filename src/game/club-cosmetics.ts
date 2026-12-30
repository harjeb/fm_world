import type { KitReward } from './data/kit-rewards.ts'
import { KIT_DECALS, KIT_DECAL_PLACEMENTS, KIT_PATTERN_CATALOG, STARTER_KIT_DECALS, STARTER_KIT_PATTERNS, isKitColor, type KitDecalId, type KitDecalPlacement, type KitPatternId } from './kit-catalog.ts'

export { KIT_DECALS, KIT_DECAL_PLACEMENTS, STARTER_KIT_DECALS, STARTER_KIT_PATTERNS }
export type ClubTitleDef = { name: string; source: string; grade?: 'SS' | 'SSS' }

export const CLUB_TITLES: Readonly<Record<string, ClubTitleDef>> = {
  tour_legend: { name:'传奇征服者', source:'传奇超级联赛 · 24 分完赛' },
  tour_dynasty: { name:'王朝奠基人', source:'王朝远征 · 正式赛季两次夺冠' },
  feat_season_perfect: { name: '无敌是多么寂寞', source: '联赛全胜赛季' },
  feat_season_invincible: { name: '不败神话', source: '不败赛季' },
  feat_champions_title: { name: '欧陆霸主', source: '冠军联赛夺冠' },
  feat_season_100_pts: { name: '百分王朝', source: '单赛季联赛百分' },
  feat_league_streak_15: { name: '连胜机器', source: '联赛十五连胜' },
  feat_legend_all_50: { name: '传奇终结者', source: '击败 50 支传奇球队' },
  legend_ss_clear: { name: '鎏金征服者', source: '传奇挑战 SS 全通', grade: 'SS' },
  legend_sss_clear: { name: '霓虹神话', source: '传奇挑战 SSS 全通', grade: 'SSS' },
  peak_clear_100: { name: '百关之王', source: '巅峰之路第 100 关' },
  feat_trophies_5: { name: '五冠豪门', source: '累计五座奖杯' },
  feat_all_facilities_max: { name: '绿茵帝国', source: '全部设施满级' },
  feat_rating_10: { name: '完美大师', source: '单场球员评分 10.0' },
  feat_gk_saves_12: { name: '叹息之墙', source: '单场门将 12 次扑救' },
  event_pitch_cards_saint: { name: '绿茵牌圣', source: '绿茵牌局 · 传奇牌圣段位' },
  event_prediction_master: { name: '神机妙算', source: '每日赛事预测 · 累计 10 次三场全中' },
  event_prediction_prophet: { name: '绿茵预言家', source: '每日赛事预测 · 单期胜平负与进球 6/6 全中' },
  event_brawl_chaos_lord: { name: '混沌主宰', source: '绿茵变异大乱斗 · 单期 S 档巅峰完赛' },
}

export const KIT_PATTERNS = KIT_PATTERN_CATALOG

export const KIT_TEMPLATES = {
  kit_retro_collar: { name: '复古翻领经典款', price: 400, description: '撞色翻领、双扣门襟与袖口下摆双细环', trim: '#f7e6c4', cut: 'M34 0l16 14-8 6L28 6z M66 0L50 14l8 6L72 6z M0 88h100v2.4H0z M0 93h100v3H0z' },
  kit_split_home: { name: '剑条双拼主场款', price: 500, description: '左右半拼撞色衣身与交叉配色双袖', trim: '#f4f7fc', cut: 'M50 0h50v100H50z' },
  kit_royal_gold: { name: '皇家金边礼服款', price: 700, description: '深邃菱格提花底、烫金双 V 领与侧翼金线', trim: '#edc468', cut: 'M24 18h3v82h-3z M73 18h3v82h-3z M34 0l16 18L66 0h4L50 23 30 0z M0 92h100v4H0z' },
  kit_night_aurora: { name: '暗夜极光战袍款', price: 900, description: '暗夜底色、流动极光彩带与霓虹肩线', trim: '#72ffdc', cut: 'M0 78C26 66 56 44 100 22v12C62 56 32 78 0 92z M0 12L36 0l-5 6L0 18z M100 12L64 0l5 6 31 12z' },
  kit_centennial: { name: '百年庆典纪念款', price: 1200, description: '复古系带领、肩部育克拼接与古金双环', trim: '#d6b66f', cut: 'M0 16Q50 24 100 16v3Q50 27 0 19z M38 0l12 16L62 0h4L50 21 34 0z M0 90h100v2.5H0z M0 94.5h100v2.5H0z' },
  kit_master: { name: '殿堂大师典藏款', price: 1500, description: '深色插肩袖拼接、几何切面暗纹与铂金立领', trim: '#dbe6f8', cut: 'M0 12L38 0l-12 34H0z M100 12L62 0l12 34h26z M22 40h3v60h-3z M75 40h3v60h-3z M0 91h100v4H0z' },
} as const

export const CLUB_NAME_STYLES = {
  myth: { name:'神话星辉', source:'传奇超级联赛 · 28 分完赛', className:'club-name-myth' },
  gold: { name: '金色流光', source: '传奇挑战 SS 全通', className: 'club-name-gold' },
  rainbow: { name: '彩色流光', source: '传奇挑战 SSS 全通', className: 'club-name-rainbow' },
} as const

export type ClubNameStyleId = keyof typeof CLUB_NAME_STYLES
export type { KitPatternId, KitDecalId, KitDecalPlacement }
export type KitTemplateId = keyof typeof KIT_TEMPLATES

export type ClubCosmeticsState = {
  unlockedTitles: string[]
  equippedTitle?: string
  unlockedKitPatterns: string[]
  equippedKitPattern?: string
  unlockedKitTemplates: string[]
  equippedKitTemplate?: string
  unlockedNameStyles: ClubNameStyleId[]
  equippedNameStyle?: ClubNameStyleId
  /** 贴花（图案）收藏；老存档没有这个字段。 */
  unlockedKitDecals?: string[]
  equippedKitDecal?: string
  kitDecalPlacement?: KitDecalPlacement
  /** 自由改色：花纹 / 贴花 / 领口袖口滚边，#rrggbb；省略时用默认配色。 */
  kitPatternColor?: string
  kitDecalColor?: string
  kitTrimColor?: string
}

/** 无需解锁、可自由调整的球衣样式字段。 */
const KIT_STYLE_FIELDS = ['kitDecalPlacement', 'kitPatternColor', 'kitDecalColor', 'kitTrimColor'] as const
type KitStyleField = typeof KIT_STYLE_FIELDS[number]

export type PublicClubCosmetics = Pick<ClubCosmeticsState, 'equippedTitle' | 'equippedKitPattern' | 'equippedKitTemplate' | 'equippedNameStyle' | 'equippedKitDecal' | KitStyleField>
/** 公开外观的全部字段名（服务端同步共享世界时用它覆盖 / 清除旧值）。 */
export const PUBLIC_CLUB_COSMETIC_FIELDS = ['equippedTitle', 'equippedKitPattern', 'equippedKitTemplate', 'equippedNameStyle', 'equippedKitDecal', ...KIT_STYLE_FIELDS] as const satisfies readonly (keyof PublicClubCosmetics)[]
export type ClubCosmeticsChange = { [K in keyof PublicClubCosmetics]?: PublicClubCosmetics[K] | null }
type CosmeticsOwner = { cosmetics?: ClubCosmeticsState }

export function ensureClubCosmetics(owner: CosmeticsOwner): ClubCosmeticsState {
  const state = owner.cosmetics ??= { unlockedTitles: [], unlockedKitPatterns: [], unlockedKitTemplates: [], unlockedNameStyles: [] }
  state.unlockedTitles ??= []
  state.unlockedKitPatterns ??= []
  state.unlockedKitTemplates ??= []
  state.unlockedNameStyles ??= []
  state.unlockedKitDecals ??= []
  // 新手赠送的花纹 / 贴花：老存档首次读取时自动补发。
  for (const id of STARTER_KIT_PATTERNS) if (!state.unlockedKitPatterns.includes(id)) state.unlockedKitPatterns.push(id)
  for (const id of STARTER_KIT_DECALS) if (!state.unlockedKitDecals.includes(id)) state.unlockedKitDecals.push(id)
  return state
}

const STARTER_ITEMS: Partial<Record<string, readonly string[]>> = {
  unlockedKitPatterns: STARTER_KIT_PATTERNS,
  unlockedKitDecals: STARTER_KIT_DECALS,
}

function unlock<T extends string>(list: T[], id: T): boolean {
  if (list.includes(id)) return false
  list.push(id)
  return true
}

export const unlockClubTitle = (owner: CosmeticsOwner, id: string): boolean =>
  Object.hasOwn(CLUB_TITLES, id) && unlock(ensureClubCosmetics(owner).unlockedTitles, id)
export const unlockKitPattern = (owner: CosmeticsOwner, id: string): boolean =>
  Object.hasOwn(KIT_PATTERNS, id) && unlock(ensureClubCosmetics(owner).unlockedKitPatterns, id)
export const unlockKitTemplate = (owner: CosmeticsOwner, id: string): boolean =>
  Object.hasOwn(KIT_TEMPLATES, id) && unlock(ensureClubCosmetics(owner).unlockedKitTemplates, id)
export const unlockKitDecal = (owner: CosmeticsOwner, id: string): boolean =>
  Object.hasOwn(KIT_DECALS, id) && unlock(ensureClubCosmetics(owner).unlockedKitDecals!, id)
export const unlockKitReward = (owner: CosmeticsOwner, reward: KitReward): boolean =>
  reward.kind === 'pattern' ? unlockKitPattern(owner, reward.id) : unlockKitDecal(owner, reward.id)
export const unlockNameStyle = (owner: CosmeticsOwner, id: ClubNameStyleId): boolean =>
  Object.hasOwn(CLUB_NAME_STYLES, id) && unlock(ensureClubCosmetics(owner).unlockedNameStyles, id)

const slots = [
  ['equippedTitle', 'unlockedTitles', CLUB_TITLES],
  ['equippedKitPattern', 'unlockedKitPatterns', KIT_PATTERNS],
  ['equippedKitTemplate', 'unlockedKitTemplates', KIT_TEMPLATES],
  ['equippedNameStyle', 'unlockedNameStyles', CLUB_NAME_STYLES],
  ['equippedKitDecal', 'unlockedKitDecals', KIT_DECALS],
] as const

function validStyle(field: KitStyleField, value: unknown): boolean {
  return field === 'kitDecalPlacement'
    ? typeof value === 'string' && Object.hasOwn(KIT_DECAL_PLACEMENTS, value)
    : isKitColor(value)
}

export function equipClubCosmetics(owner: CosmeticsOwner, raw: unknown): { ok: true } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: '外观配置无效' }
  const input = raw as Record<string, unknown>
  const changes: ClubCosmeticsChange = {}
  for (const [equipped, unlocked, catalog] of slots) {
    if (!Object.hasOwn(input, equipped)) continue
    const value = input[equipped]
    const inventory: readonly string[] | undefined = owner.cosmetics?.[unlocked]
    const owned = (id: string): boolean => !!inventory?.includes(id) || !!STARTER_ITEMS[unlocked]?.includes(id)
    if (value != null && (typeof value !== 'string' || !Object.hasOwn(catalog, value) || !owned(value))) {
      return { ok: false, error: '该俱乐部外观尚未解锁' }
    }
    Object.assign(changes, { [equipped]: value })
  }
  for (const field of KIT_STYLE_FIELDS) {
    if (!Object.hasOwn(input, field)) continue
    const value = input[field]
    if (value != null && !validStyle(field, value)) return { ok: false, error: '球衣配色无效' }
    Object.assign(changes, { [field]: typeof value === 'string' ? value.toLowerCase() : value })
  }
  if (!Object.keys(changes).length) return { ok: false, error: '请选择要更换的俱乐部外观' }
  const state = ensureClubCosmetics(owner)
  for (const field of [...slots.map(([equipped]) => equipped), ...KIT_STYLE_FIELDS]) {
    if (!Object.hasOwn(changes, field)) continue
    const value = changes[field]
    if (value == null) delete state[field]
    else Object.assign(state, { [field]: value })
  }
  return { ok: true }
}

export function publicClubCosmetics(cosmetics?: PublicClubCosmetics): PublicClubCosmetics {
  const equipped: PublicClubCosmetics = {}
  for (const [slot, , catalog] of slots) {
    const value = cosmetics?.[slot]
    if (typeof value === 'string' && Object.hasOwn(catalog, value)) Object.assign(equipped, { [slot]: value })
  }
  for (const field of KIT_STYLE_FIELDS) {
    const value = cosmetics?.[field]
    if (validStyle(field, value)) Object.assign(equipped, { [field]: (value as string).toLowerCase() })
  }
  return equipped
}

export function clubTitle(id?: string): ClubTitleDef | undefined {
  return id && Object.hasOwn(CLUB_TITLES, id) ? CLUB_TITLES[id] : undefined
}

export function kitPattern(id?: string) {
  return id && Object.hasOwn(KIT_PATTERNS, id) ? KIT_PATTERNS[id as KitPatternId] : undefined
}

export function kitDecal(id?: string) {
  return id && Object.hasOwn(KIT_DECALS, id) ? KIT_DECALS[id as KitDecalId] : undefined
}

export function kitRewardDetails(reward: KitReward) {
  return { ...reward, name: reward.kind === 'pattern' ? KIT_PATTERNS[reward.id].name : KIT_DECALS[reward.id].name }
}

export function kitTemplate(id?: string) {
  return id && Object.hasOwn(KIT_TEMPLATES, id) ? KIT_TEMPLATES[id as KitTemplateId] : undefined
}

export function clubNameStyle(id?: string) {
  return id && Object.hasOwn(CLUB_NAME_STYLES, id) ? CLUB_NAME_STYLES[id as ClubNameStyleId] : undefined
}
