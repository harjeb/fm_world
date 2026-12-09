import { derivedRng } from './rng.ts'
import type { GameState, Player } from './types.ts'

/** 与 retireAndRegen 统一使用的老将退役概率曲线（按赛季末即将迎来的下一年龄 nextAge 计算）。 */
export function retirementChanceForNextAge(nextAge: number): number {
  if (nextAge >= 40) return 1
  if (nextAge === 39) return 0.9
  if (nextAge === 38) return 0.7
  if (nextAge === 37) return 0.5
  if (nextAge === 36) return 0.3
  if (nextAge === 35) return 0.15
  return 0
}

/** 取得当前所处赛季编号。 */
export function activeSeasonIndex(gameOrSeason: Pick<GameState, 'season' | 'world'> | number): number {
  if (typeof gameOrSeason === 'number') return gameOrSeason
  return gameOrSeason.world?.seasonIndex ?? gameOrSeason.season?.index ?? 1
}

/** 判断一名球员是否已宣布将在当前（或更早）赛季结束时退役。 */
export function isRetiringThisSeason(
  gameOrSeason: Pick<GameState, 'season' | 'world'> | number,
  player: Pick<Player, 'retiringSeason'> | undefined | null,
): boolean {
  if (!player || typeof player.retiringSeason !== 'number' || !Number.isFinite(player.retiringSeason)) return false
  return player.retiringSeason <= activeSeasonIndex(gameOrSeason)
}

/** 不可交易文案后缀，统一各端提示。 */
export function retiringLockReason(player: Pick<Player, 'name'>): string {
  return `${player.name} 已宣布本赛季末退役，不可再进行转会、外租、互换或续约`
}

/**
 * 为一组球员按各自 ID 做确定性的赛季初退役宣布：
 * - 在退役赛季第 1 天即敲定本季末必退名单并写入 `player.retiringSeason = seasonIndex`；
 * - 未提拔的青训营在营学员不参与老将退役；
 * - 按 `(worldSeed, 'retirement-announce', seasonIndex, player.id)` 独立采样，不因阵型/转会增删人而改变其他人的判定。
 */
export function announcePlayerPoolRetirements(
  players: readonly Player[],
  seed: number,
  seasonIndex: number,
): Player[] {
  const announced: Player[] = []
  for (const player of players) {
    if (!player) continue
    if (player.youthOrigin && player.youthOrigin.promotedAt === undefined) continue
    if (typeof player.retiringSeason === 'number' && Number.isFinite(player.retiringSeason)) {
      if (player.retiringSeason <= seasonIndex) announced.push(player)
      continue
    }
    const nextAge = (player.age ?? 24) + 1
    const chance = retirementChanceForNextAge(nextAge)
    if (chance <= 0) continue
    if (chance >= 1 || derivedRng(seed, 'retirement-announce', seasonIndex, player.id).chance(chance)) {
      player.retiringSeason = seasonIndex
      announced.push(player)
    }
  }
  return announced
}

/**
 * 在新赛季首日（或旧档升级首次载入当前赛季）宣布本赛季末退役的球员。
 * 返回本队一线队所有将在本季末退役的球员列表；对同一赛季仅执行一次摇奖。
 */
export function announceSeasonRetirements(
  game: Pick<GameState, 'seed' | 'roster' | 'aiTeams' | 'freeStars' | 'reserveStars' | 'world' | 'season'>,
  options?: { force?: boolean; seasonIndex?: number },
): Player[] {
  const seasonIndex = options?.seasonIndex ?? activeSeasonIndex(game)
  if (!options?.force && game.world?.retirementAnnouncedSeason === seasonIndex) {
    return (game.roster ?? []).filter((p) => isRetiringThisSeason(seasonIndex, p))
  }
  const unique = new Set<Player>()
  const pools: readonly (readonly Player[] | undefined)[] = [
    game.roster,
    ...game.aiTeams.map((team) => team?.players),
    game.freeStars,
    game.reserveStars,
  ]
  const batch: Player[] = []
  for (const list of pools) {
    if (!list) continue
    for (const p of list) {
      if (!p || unique.has(p)) continue
      unique.add(p)
      batch.push(p)
    }
  }
  announcePlayerPoolRetirements(batch, game.seed, seasonIndex)
  if (game.world && !Object.isFrozen(game.world)) {
    game.world.retirementAnnouncedSeason = seasonIndex
  }
  return (game.roster ?? []).filter((p) => isRetiringThisSeason(seasonIndex, p))
}

/**
 * 将已宣布本季末退役球员仍挂在转会市场/待回复报价里的过期状态一并撤回/下架，
 * 避免赛季初刚宣布退役仍留有可点接受的历史报价。
 */
export function lockRetiringOffersAndListings(
  game: Pick<GameState, 'roster' | 'market' | 'transferOffers' | 'season' | 'world'>,
  now = Date.now(),
): boolean {
  const seasonIndex = activeSeasonIndex(game)
  const retiringIds = new Set(
    (game.roster ?? []).filter((p) => isRetiringThisSeason(seasonIndex, p)).map((p) => p.id),
  )
  if (retiringIds.size === 0) return false
  let changed = false
  if (game.market?.listings?.length) {
    const kept = game.market.listings.filter((l) => !retiringIds.has(l.player.id))
    if (kept.length !== game.market.listings.length) {
      game.market.listings = kept
      changed = true
    }
  }
  for (const offer of game.transferOffers ?? []) {
    if (offer.status === 'pending' && retiringIds.has(offer.playerId)) {
      offer.status = 'withdrawn'
      offer.resolvedAt = now
      offer.note = '球员已宣布本赛季末退役，退出转会市场'
      changed = true
    }
  }
  return changed
}
