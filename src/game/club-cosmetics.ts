export type ClubTitleDef = { name: string; source: string; grade?: 'SS' | 'SSS' }

export const CLUB_TITLES: Readonly<Record<string, ClubTitleDef>> = {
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
}

export const KIT_PATTERNS = {
  feat_season_champion: { name: '金星竖条纹', color: '#fbd469', path: 'M21 0h6v100h-6z M47 0h6v100h-6z M73 0h6v100h-6z' },
  feat_season_100_goals: { name: '烈焰斜绶带', color: '#ff865f', path: 'M0 9L100 71v20L0 29z M0 36L100 98v-3L0 33z' },
  feat_league_unbeaten_15: { name: '凯旋菱格纹', color: '#dcf6ff', path: 'M25 0l17 25-17 25L8 25z M75 0l17 25-17 25-17-25z M50 28l15 22-15 22-15-22z M25 50l17 25-17 25L8 75z M75 50l17 25-17 25-17-25z' },
  feat_legend_splus_win: { name: '传奇双环纹', color: '#eddaff', path: 'M0 37h100v8H0z M0 54h100v8H0z' },
  feat_rainbow_books_5: { name: '星辰细条纹', color: '#a9ebff', path: 'M20 0h2v100h-2z M34 0h2v100h-2z M49 0h2v100h-2z M64 0h2v100h-2z M78 0h2v100h-2z M50 27l2 5 5 2-5 2-2 5-2-5-5-2 5-2z' },
  feat_peak_80: { name: '荣耀 V 字翼', color: '#ffedaa', path: 'M0 22l50 30 50-30v12L50 64 0 34z M0 40l50 30 50-30v4L50 74 0 44z' },
} as const

export const KIT_TEMPLATES = {
  kit_retro_collar: { name: '复古翻领经典款', price: 400, description: '撞色翻领与袖口双细环', trim: '#f9e9cd', cut: 'M0 27l13 21 4-3L4 25z M0 34l10 17 2-2L2 32z M100 27L87 48l-4-3 13-20z M100 34L90 51l-2-2 10-17z M33 0l17 15-10 6L28 7z M67 0L50 15l10 6L72 7z' },
  kit_split_home: { name: '剑条双拼主场款', price: 500, description: '左右半拼高对比剪裁', trim: '#f4f7fc', cut: 'M50 0h50v100H50z' },
  kit_royal_gold: { name: '皇家金边礼服款', price: 700, description: '深底金线滚边与金框背号', trim: '#edc468', cut: 'M18 15h3v85h-3z M79 15h3v85h-3z M32 26h36v2H32z M32 26h2v54h-2z M66 26h2v54h-2z M32 78h36v2H32z' },
  kit_night_aurora: { name: '暗夜极光战袍款', price: 900, description: '暗黑底、冷光肩线与侧翼渐变', trim: '#72ffdc', cut: 'M0 12L36 0l-7 9L0 20z M100 12L64 0l7 9 29 11z M13 46l15 54H14z M87 46l-15 54h14z' },
  kit_centennial: { name: '百年庆典纪念款', price: 1200, description: '复古暗纹底版与暗金领口饰条', trim: '#cdab66', cut: 'M29 0h5l16 14L66 0h5L50 19z M19 37l62 44v4L19 41z M19 50l62 44v4L19 54z M19 63l51 37h-6L19 67z' },
  kit_master: { name: '殿堂大师典藏款', price: 1500, description: '多段拼接与金属质感滚边', trim: '#dbe6f8', cut: 'M0 15L31 0l-5 14L9 31z M100 15L69 0l5 14 17 17z M22 38l3 2v60h-3z M78 38l-3 2v60h3z M28 89h44v3H28z M28 95h44v2H28z' },
} as const

export const CLUB_NAME_STYLES = {
  gold: { name: '金色流光', source: '传奇挑战 SS 全通', className: 'club-name-gold' },
  rainbow: { name: '彩色流光', source: '传奇挑战 SSS 全通', className: 'club-name-rainbow' },
} as const

export type ClubNameStyleId = keyof typeof CLUB_NAME_STYLES
export type KitPatternId = keyof typeof KIT_PATTERNS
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
}

export type PublicClubCosmetics = Pick<ClubCosmeticsState, 'equippedTitle' | 'equippedKitPattern' | 'equippedKitTemplate' | 'equippedNameStyle'>
export type ClubCosmeticsChange = { [K in keyof PublicClubCosmetics]?: PublicClubCosmetics[K] | null }
type CosmeticsOwner = { cosmetics?: ClubCosmeticsState }

export function ensureClubCosmetics(owner: CosmeticsOwner): ClubCosmeticsState {
  const state = owner.cosmetics ??= { unlockedTitles: [], unlockedKitPatterns: [], unlockedKitTemplates: [], unlockedNameStyles: [] }
  state.unlockedTitles ??= []
  state.unlockedKitPatterns ??= []
  state.unlockedKitTemplates ??= []
  state.unlockedNameStyles ??= []
  return state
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
export const unlockNameStyle = (owner: CosmeticsOwner, id: ClubNameStyleId): boolean =>
  Object.hasOwn(CLUB_NAME_STYLES, id) && unlock(ensureClubCosmetics(owner).unlockedNameStyles, id)

const slots = [
  ['equippedTitle', 'unlockedTitles', CLUB_TITLES],
  ['equippedKitPattern', 'unlockedKitPatterns', KIT_PATTERNS],
  ['equippedKitTemplate', 'unlockedKitTemplates', KIT_TEMPLATES],
  ['equippedNameStyle', 'unlockedNameStyles', CLUB_NAME_STYLES],
] as const

export function equipClubCosmetics(owner: CosmeticsOwner, raw: unknown): { ok: true } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: '外观配置无效' }
  const input = raw as Record<string, unknown>
  const changes: ClubCosmeticsChange = {}
  for (const [equipped, unlocked, catalog] of slots) {
    if (!Object.hasOwn(input, equipped)) continue
    const value = input[equipped]
    const inventory: readonly string[] | undefined = owner.cosmetics?.[unlocked]
    if (value != null && (typeof value !== 'string' || !Object.hasOwn(catalog, value) || !inventory?.includes(value))) {
      return { ok: false, error: '该俱乐部外观尚未解锁' }
    }
    Object.assign(changes, { [equipped]: value })
  }
  if (!Object.keys(changes).length) return { ok: false, error: '请选择要更换的俱乐部外观' }
  const state = ensureClubCosmetics(owner)
  for (const [equipped] of slots) {
    if (!Object.hasOwn(changes, equipped)) continue
    const value = changes[equipped]
    if (value == null) delete state[equipped]
    else Object.assign(state, { [equipped]: value })
  }
  return { ok: true }
}

export function publicClubCosmetics(cosmetics?: PublicClubCosmetics): PublicClubCosmetics {
  const equipped: PublicClubCosmetics = {}
  for (const [slot, , catalog] of slots) {
    const value = cosmetics?.[slot]
    if (typeof value === 'string' && Object.hasOwn(catalog, value)) Object.assign(equipped, { [slot]: value })
  }
  return equipped
}

export function clubTitle(id?: string): ClubTitleDef | undefined {
  return id && Object.hasOwn(CLUB_TITLES, id) ? CLUB_TITLES[id] : undefined
}

export function kitPattern(id?: string) {
  return id && Object.hasOwn(KIT_PATTERNS, id) ? KIT_PATTERNS[id as KitPatternId] : undefined
}

export function kitTemplate(id?: string) {
  return id && Object.hasOwn(KIT_TEMPLATES, id) ? KIT_TEMPLATES[id as KitTemplateId] : undefined
}

export function clubNameStyle(id?: string) {
  return id && Object.hasOwn(CLUB_NAME_STYLES, id) ? CLUB_NAME_STYLES[id as ClubNameStyleId] : undefined
}
