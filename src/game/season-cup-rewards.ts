import type { AIClubState, EconomyState, GameState, LegendBook, TierId, TrophyRecord } from './types.ts'
import type { SeasonCupId } from './season-cups.ts'
import { SEASON_CUP_REWARDS } from './data/season-cup-rewards.ts'
import { economyOf, facilityRoundIncome, fanRoundIncome } from './economy.ts'
import { applyCupCeilingReward } from './cup-rewards.ts'
import { addLegendBook, storeInventoryBook } from './legend-books.ts'

const TIER_LEVEL_ORDER: Record<TierId, number> = {
  division2: 1,
  division1: 2,
  champions: 3,
}

/**
 * 星联杯跨级对决门票收入：
 * 双方分属不同联赛级别时，按更高级别球队的球迷门票基础贡献 + 球场门票计算整场门票收入，
 * 全额归低级别联赛球队所有；同级别对决、高级别一方或非星联杯返回 0。
 */
export function crossCupLowerTierGateReceipt(input: {
  cupId: SeasonCupId
  ownTier?: TierId
  opponentTier?: TierId
  opponentEconomy?: Pick<EconomyState, 'fans' | 'stadium'>
}): number {
  if (input.cupId !== 'cross') return 0
  if (!input.ownTier || !input.opponentTier) return 0
  if (TIER_LEVEL_ORDER[input.ownTier] >= TIER_LEVEL_ORDER[input.opponentTier]) return 0
  const oppFans = input.opponentEconomy?.fans ?? (
    input.opponentTier === 'champions' ? 150_000 : input.opponentTier === 'division1' ? 50_000 : 10_000
  )
  const fanGate = fanRoundIncome(oppFans, input.opponentTier)
  const stadiumStage = input.opponentEconomy?.stadium ?? (
    input.opponentTier === 'champions' ? 15 : input.opponentTier === 'division1' ? 10 : 5
  )
  const stadiumGate = facilityRoundIncome({
    balance: 0,
    fans: oppFans,
    stadium: stadiumStage,
    academy: 1,
    medical: 1,
    shop: 1,
    sponsor: 1,
    psychology: 1,
    tactics: 1,
    analytics: 1,
    weather: 1,
    lastIncomeRound: 0,
  }, 'stadium')
  return Math.max(0, Math.round(fanGate + stadiumGate))
}

/** 实际上场比赛的双方各得一次；轮空不发，下一场出赛时照常发。 */
export function seasonCupMatchRewardKey(matchId: string): string { return `match:${matchId}` }
export function seasonCupChampionRewardKey(seasonIndex: number, cupId: SeasonCupId): string { return `champion:${seasonIndex}:${cupId}` }

function credit(balance: number, amount: number): number {
  if (!Number.isSafeInteger(balance) || !Number.isSafeInteger(amount) || amount < 0 || !Number.isSafeInteger(balance + amount)) throw new Error('杯赛金币余额超出安全范围')
  return balance + amount
}

/** 由服务器在公开比赛时发放，账本与账号存档一同原子保存；星联杯跨级赛可将门票收入附加给低级别球队。 */
export function awardSeasonCupMatch(game: GameState, cupId: SeasonCupId, matchId: string, extraGateReceipt = 0): number {
  if (!game.pve) return 0
  const claims = game.pve.seasonCupGoldClaims ??= {}
  const key = seasonCupMatchRewardKey(matchId)
  if (Object.hasOwn(claims, key)) return 0
  const gate = Number.isFinite(extraGateReceipt) && extraGateReceipt > 0 ? Math.round(extraGateReceipt) : 0
  const amount = SEASON_CUP_REWARDS[cupId].appearance + gate
  const economy = economyOf(game)
  economy.balance = credit(economy.balance, amount)
  claims[key] = amount
  return amount
}

/** 每赛季每项冠军追加奖金；奖杯主属性上限取最高值不叠加；传奇杯首次夺冠改发专属彩书《传奇之星》。 */
export function awardSeasonCupChampion(
  game: GameState,
  cupId: SeasonCupId,
  seasonIndex: number,
  trophy: TrophyRecord,
): { gold: number; ceiling: number; book?: LegendBook } {
  if (!game.pve) return { gold: 0, ceiling: 0 }
  const claims = game.pve.seasonCupGoldClaims ??= {}
  const key = seasonCupChampionRewardKey(seasonIndex, cupId)
  if (Object.hasOwn(claims, key)) return { gold: 0, ceiling: 0 }
  const rewardDef = SEASON_CUP_REWARDS[cupId]
  const gold = rewardDef.champion
  const economy = economyOf(game)
  const balance = credit(economy.balance, gold)
  const ceiling = applyCupCeilingReward(game, cupId)
  let book: LegendBook | undefined
  if (rewardDef.book && addLegendBook(game, rewardDef.book.id, rewardDef.book.tier)) {
    book = { ...rewardDef.book }
    trophy.rewardBook = { ...rewardDef.book }
  }
  economy.balance = balance
  claims[key] = gold
  trophy.goldPrize = gold
  if (ceiling) trophy.ceilingBonus = ceiling
  return { gold, ceiling, ...(book ? { book } : {}) }
}

/** 无主电脑球队同样获得金币和俱乐部上限；账本与共享世界一同原子保存。 */
export function awardAISeasonCup(state: AIClubState, cupId: SeasonCupId, matchId: string, seasonIndex: number, champion: boolean, extraGateReceipt = 0): void {
  const claims = state.seasonCupGoldClaims ??= {}
  const matchKey = seasonCupMatchRewardKey(matchId)
  if (!Object.hasOwn(claims, matchKey)) {
    const gate = Number.isFinite(extraGateReceipt) && extraGateReceipt > 0 ? Math.round(extraGateReceipt) : 0
    const amount = SEASON_CUP_REWARDS[cupId].appearance + gate
    state.economy.balance = credit(state.economy.balance, amount)
    claims[matchKey] = amount
  }
  const titleKey = seasonCupChampionRewardKey(seasonIndex, cupId)
  if (champion && !Object.hasOwn(claims, titleKey)) {
    const amount = SEASON_CUP_REWARDS[cupId].champion
    state.economy.balance = credit(state.economy.balance, amount)
    claims[titleKey] = amount
    if (SEASON_CUP_REWARDS[cupId].ceiling > 0) (state.cupCeilingClaims ??= {})[cupId] = true
  }
  const book = SEASON_CUP_REWARDS[cupId].book
  if (champion && book) storeInventoryBook(state.books ??= [], book)
}

/** 旧世界冠军金币已经发过：仅按原 AI 冠军账本补书，不再发金币。 */
export function backfillAISeasonCupBooks(state: AIClubState): boolean {
  let changed = false
  for (const [cupId, reward] of Object.entries(SEASON_CUP_REWARDS)) {
    if (!reward.book) continue
    if (!Object.keys(state.seasonCupGoldClaims ?? {}).some((key) => key.startsWith('champion:') && key.endsWith(`:${cupId}`))) continue
    changed = storeInventoryBook(state.books ??= [], reward.book) || changed
  }
  return changed
}
