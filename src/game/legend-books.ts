import type { GameState, LegendBook, LegendBookTier, SkillBookId, SkillTier } from './types.ts'
import { LEGEND_SKILL_DROPS } from './data/legend-skills.ts'
import { SKILLS } from './data/skills.ts'
import { isUnreleasedShopDebuff } from './data/shop-debuff-skills.ts'
import { isExclusiveSkill } from './data/tsubasa-specials.ts'
import { isHighLegendTier, legendTierOf } from './data/legend-teams.ts'
import { economyOf, MAX_FANS } from './economy.ts'

const TIER_REWARD: Record<string, { fans: number; money: number }> = {
  'S+': { fans: 2000, money: 2_200_000 },
  S: { fans: 1100, money: 1_200_000 },
  A: { fans: 600, money: 600_000 },
  B: { fans: 300, money: 300_000 },
}

const BOOK_RANK: Record<LegendBookTier, number> = { silver: 0, gold: 1, rainbow: 2 }

function isBookTier(tier: unknown): tier is LegendBookTier {
  return tier === 'silver' || tier === 'gold' || tier === 'rainbow'
}

function isBookId(game: GameState, id: unknown): id is SkillBookId {
  return typeof id === 'string' && Object.hasOwn(SKILLS, id) && !isExclusiveSkill(id) && !isUnreleasedShopDebuff(game, id)
}

export function bookKey(book: LegendBook): string {
  return `${book.id}:${book.tier}`
}

function upgradeBookKey(key: string, owned: ReadonlyMap<string, LegendBook>): string {
  if (typeof key !== 'string') return key
  const separator = key.lastIndexOf(':')
  if (separator < 0) return key
  const tier = key.slice(separator + 1)
  const book = owned.get(key.slice(0, separator))
  return book && isBookTier(tier) && BOOK_RANK[book.tier] > BOOK_RANK[tier] ? bookKey(book) : key
}

/** 兼容旧页面和批量培养队列中的低档书槽键；不更改进行中的培养快照。 */
export function upgradeTrainingBookKeys(game: GameState, keys: string[]): string[] {
  const owned = new Map<string, LegendBook>(game.legendBooks?.map((book) => [book.id, book]))
  return keys.map((key) => upgradeBookKey(key, owned))
}

function upgradeSavedBookLoadouts(game: GameState, owned: ReadonlyMap<string, LegendBook>): boolean {
  const loadouts = game.trainingBooksByPlayer
  if (!loadouts) return false
  let changed = false
  for (const [playerId, keys] of Object.entries(loadouts)) {
    if (!Array.isArray(keys)) continue
    const upgraded = [...new Set(keys.map((key) => upgradeBookKey(key, owned)))]
    if (upgraded.length === keys.length && upgraded.every((key, i) => key === keys[i])) continue
    loadouts[playerId] = upgraded
    changed = true
  }
  return changed
}

/** 旧存档同技能多档合并为一本，只保留最高稀有度。 */
export function ensureLegendBooks(game: GameState): boolean {
  let changed = false
  if (!Array.isArray(game.legendBooks)) {
    game.legendBooks = []
    changed = true
  }
  if (!game.legendRepeatFans || typeof game.legendRepeatFans !== 'object' || Array.isArray(game.legendRepeatFans)) {
    game.legendRepeatFans = {}
    changed = true
  }
  const owned = new Map<string, LegendBook>()
  for (const book of game.legendBooks) {
    if (!book || !isBookId(game, book.id) || !isBookTier(book.tier)) continue
    const current = owned.get(book.id)
    if (!current || BOOK_RANK[book.tier] > BOOK_RANK[current.tier]) owned.set(book.id, book)
  }
  if (owned.size !== game.legendBooks.length) {
    game.legendBooks = [...owned.values()]
    changed = true
  }
  return upgradeSavedBookLoadouts(game, owned) || changed
}

export function hasLegendBook(game: GameState, id: SkillBookId, tier?: LegendBookTier): boolean {
  return !!game.legendBooks?.some((book) => book.id === id && (tier === undefined || book.tier === tier))
}

/** 库存里已有同档或更高档的同技能书。 */
export function hasBookAtOrAbove(game: GameState, id: SkillBookId, tier: LegendBookTier): boolean {
  return hasInventoryBookAtOrAbove(game.legendBooks, { id, tier })
}

export function hasInventoryBookAtOrAbove(books: readonly LegendBook[] | undefined, book: LegendBook): boolean {
  return !!books?.some((owned) => owned.id === book.id && BOOK_RANK[owned.tier] >= BOOK_RANK[book.tier])
}

/** 把已验证来源的书放进库存；同技能只保留最高档。 */
export function storeInventoryBook(books: LegendBook[], book: LegendBook): boolean {
  if (hasInventoryBookAtOrAbove(books, book)) return false
  const index = books.findIndex((owned) => owned.id === book.id)
  if (index < 0) books.push({ ...book })
  else {
    books[index] = { ...book }
    for (let i = books.length - 1; i > index; i--) {
      if (books[i].id === book.id) books.splice(i, 1)
    }
  }
  return true
}

/** 新书或稀有度提升返回 true；同档、低档不入库。 */
export function addLegendBook(game: GameState, id: SkillBookId, tier: LegendBookTier): boolean {
  if (!isBookId(game, id) || !isBookTier(tier)) return false
  ensureLegendBooks(game)
  const book = { id, tier }
  if (!storeInventoryBook(game.legendBooks!, book)) return false
  upgradeSavedBookLoadouts(game, new Map([[id, book]]))
  return true
}

/** 把库存里的书标记成学会的档位（书本身不消耗）。 */
export function learnedSkillTier(book: LegendBook): SkillTier {
  return book.tier
}

export type LegendReward = {
  book?: LegendBook
  duplicateFans?: number
  firstWin?: { fans: number; money: number }
}

/**
 * 传奇挑战赛果奖励：胜=彩书，平=金书；重复彩书转球迷；首胜额外发球迷/资金。
 * `firstWin` 必须在更新 PveLegendRecord.won 之前取。
 */
export function awardLegendReward(game: GameState, legendId: string, result: 'win' | 'draw' | 'loss', firstWin: boolean): LegendReward {
  const tier = legendTierOf(legendId)
  if (isHighLegendTier(tier)) return {}
  ensureLegendBooks(game)
  const skillId = LEGEND_SKILL_DROPS[legendId]
  if (!skillId) return {}
  const reward: LegendReward = {}
  if (result === 'win') {
    if (hasLegendBook(game, skillId, 'rainbow')) {
      // 彩书后的球迷补偿每个传奇队只发一次，避免反复刷同一队。
      if (!game.legendRepeatFans?.[legendId]) {
        const economy = economyOf(game)
        const before = economy.fans
        economy.fans = Math.min(MAX_FANS, before + 800)
        reward.duplicateFans = economy.fans - before
        game.legendRepeatFans ??= {}
        game.legendRepeatFans[legendId] = true
      }
    } else if (addLegendBook(game, skillId, 'rainbow')) {
      reward.book = { id: skillId, tier: 'rainbow' }
    }
  } else if (result === 'draw' && addLegendBook(game, skillId, 'gold')) {
    reward.book = { id: skillId, tier: 'gold' }
  }
  if (firstWin && result === 'win') {
    const rewardDef = TIER_REWARD[tier ?? 'B']
    const economy = economyOf(game)
    const beforeFans = economy.fans
    economy.fans = Math.min(MAX_FANS, beforeFans + rewardDef.fans)
    economy.balance += rewardDef.money
    reward.firstWin = { fans: economy.fans - beforeFans, money: rewardDef.money }
  }
  return reward
}

export function legendBookLabel(book: LegendBook): string {
  return SKILLS[book.id]?.name ?? book.id
}
