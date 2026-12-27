import { drawMarketTalents, localTalentLedger, localTalentPlayers, pruneTalents } from './talents.ts'
/**
 * 自由市场的每日补充：每天北京时间 22:30 刷新，先算当日挂牌的球星 + 被解约 / 合同到期留在市场的球员，
 * 不足 200 人就用当天生成的随机球员补满。随机补充的人带着 marketDay 标记，下一刷新日还没人买就销毁
 * （正在竞拍或球探保护期内的先留着），所以名单不会越滚越大。
 */
import type { DetailedPosition, GameState, Player } from './types.ts'
import { DETAILED_TO_POSITION, mainDetailedPosition } from './detailed-positions.ts'
import { createRandomPlayer } from './data/random-players.ts'
import { freeMarketDayIndex } from './calendar.ts'
import { isOnMarketToday } from './market-window.ts'
import { derivedRng, splitSeed } from './rng.ts'
import { scoutKeepsOnMarket } from './scouting.ts'

/** 每天自由市场上至少有多少人。 */
export const FREE_MARKET_TARGET = 200

/**
 * 即使存量挂牌人数已超过 200（例如多赛季积累的解约/转会自由球员），
 * 每天仍保底投放一批新的随机自由球员（3 轮完整 25 位置模板 = 75 人，次日无人签约自动清理），
 * 确保老存档/多赛季服每天都有新鲜适龄新秀与 S7 潜力觉醒供给。
 */
export const FREE_MARKET_MIN_DAILY_FRESH = 75

/** 自由市场每日随机球员基础 CA 区间：常规 200-230，小概率出现 230.5-240 的高潜遗珠。 */
export const MARKET_RANDOM_CA_MIN = 200
export const MARKET_RANDOM_CA_MAX = 230
export const MARKET_RANDOM_CA_RARE_MAX = 240
export const MARKET_RANDOM_RARE_CHANCE = 0.06

/**
 * 每日补充位置模板（实况 13 位置，25 人一轮）：
 * 保证左右边后卫（LB/RB）与边前卫（LMF/RMF）供给充足，同时包含影锋（SS）。
 */
export const FILLER_POSITIONS: readonly DetailedPosition[] = [
  'LB', 'RB', 'CB', 'CMF', 'CF',
  'LB', 'RB', 'LMF', 'DMF', 'LWF',
  'LB', 'RB', 'GK', 'AMF', 'RMF',
  'LB', 'RB', 'CB', 'CMF', 'SS',
  'LB', 'RB', 'LMF', 'RMF', 'RWF',
]

/** 即便释放/解约球员使可见名单超过 200 人，仍保证每日自由市场有充足的边后卫与边前卫可选（各实况位置下限）。 */
export const FREE_MARKET_POSITION_FLOORS: Partial<Record<DetailedPosition, number>> = {
  LB: 25,
  RB: 25,
  LMF: 10,
  RMF: 10,
}

type MarketAnchor = Pick<GameState, 'world' | 'createdAt'> & Partial<Pick<GameState, 'season'>>

/** 当前所处的自由市场刷新日编号（每天北京时间 22:30 切换）。 */
export function marketDayOf(game: MarketAnchor, now: number): number {
  const shift = game.season?.clockShift ?? game.world?.clockShift ?? 0
  return freeMarketDayIndex(now + shift)
}

export const isDailyFiller = (player: Pick<Player, 'marketDay'>): boolean => player.marketDay !== undefined

/** 只判断池内球员的可用性，不会把已离场的球员放回市场。 */
export function isLocalFreeAgentAvailable(game: GameState, player: Player, now: number): boolean {
  const day = marketDayOf(game, now)
  if (player.marketAvailableDay !== undefined && day < player.marketAvailableDay) return false
  const kept = scoutKeepsOnMarket(game, player.id, now)
  return (player.marketDay === undefined || player.marketDay >= day || kept) &&
    (kept || isOnMarketToday(game, player, now))
}

/** 被签下的人不再是“当天的补充球员”，不会被销毁。 */
export function keepSignedPlayer(player: Player): void {
  delete player.marketDay
  delete player.marketAvailableDay
}

/**
 * 刷新今天的自由市场：销毁前几天没人要的补充球员（busy 的先留着），再补到 200 人。
 * 返回新的名单和是否有变化。
 */
export function refreshFreeMarket(input: {
  pool: Player[]
  anchor: MarketAnchor
  now: number
  seed: number
  /** 正在竞拍的人先不销毁。 */
  busy?: (playerId: string) => boolean
}): { pool: Player[]; changed: boolean } {
  const { anchor, now } = input
  const day = marketDayOf(anchor, now)
  let changed = false
  const pool = input.pool.filter((player) => {
    if (player.marketDay === undefined || player.marketDay >= day || input.busy?.(player.id)) return true
    changed = true
    return false
  })
  const visiblePool = pool.filter((player) => input.busy?.(player.id) || isOnMarketToday(anchor, player, now))
  const todayFillers = pool.filter((player) => player.marketDay === day).length
  const need = Math.max(FREE_MARKET_TARGET - visiblePool.length, FREE_MARKET_MIN_DAILY_FRESH - todayFillers)
  const counts = new Map<DetailedPosition, number>()
  for (const player of visiblePool) {
    const pos = mainDetailedPosition(player)
    if (pos) counts.set(pos, (counts.get(pos) ?? 0) + 1)
  }
  const seqPattern = new RegExp(`^fa${day}-(\\d+)-`)
  let nextIndex = pool.reduce((max, player) => {
    if (player.marketDay !== day) return max
    const match = seqPattern.exec(player.id)
    return match ? Math.max(max, Number(match[1]) + 1) : max
  }, pool.filter((player) => player.marketDay === day).length)
  const used = new Set(pool.flatMap((player) => [player.name, player.enName]))
  const rng = derivedRng(splitSeed(input.seed, 'free-market-fillers'), day)

  const spawnFiller = (detailedPosition: DetailedPosition): void => {
    const index = nextIndex++
    const rareRoll = rng.float()
    const spread = rng.float()
    const targetBaseCa = rareRoll < MARKET_RANDOM_RARE_CHANCE
      ? Math.round((MARKET_RANDOM_CA_MAX + 0.5 + spread * (MARKET_RANDOM_CA_RARE_MAX - MARKET_RANDOM_CA_MAX - 0.5)) * 10) / 10
      : Math.round((MARKET_RANDOM_CA_MIN + spread * (MARKET_RANDOM_CA_MAX - MARKET_RANDOM_CA_MIN)) * 10) / 10
    const tier = targetBaseCa > MARKET_RANDOM_CA_MAX ? 4 : targetBaseCa >= 218 ? 3 : 2
    const player = createRandomPlayer({
      seed: splitSeed(input.seed, `free-market-${day}-${index}`),
      position: DETAILED_TO_POSITION[detailedPosition],
      detailedPosition,
      tier,
      targetBaseCa,
      usedNames: used,
      idPrefix: `fa${day}-${index}`,
    })
    player.marketDay = day
    pool.push(player)
    counts.set(detailedPosition, (counts.get(detailedPosition) ?? 0) + 1)
    changed = true
  }

  for (let step = 0; step < need; step++) {
    spawnFiller(FILLER_POSITIONS[nextIndex % FILLER_POSITIONS.length])
  }
  for (const [pos, floor] of Object.entries(FREE_MARKET_POSITION_FLOORS) as [DetailedPosition, number][]) {
    while ((counts.get(pos) ?? 0) < floor) {
      spawnFiller(pos)
    }
  }
  return { pool, changed }
}

/** 单机：存档自己的自由市场（联机账号的市场在服务器上，不在这里补）。 */
export function refreshLocalFreeMarket(game: GameState, now: number): boolean {
  if (game.shared || !game.world) return false
  const day = marketDayOf(game, now)
  const busy = (id: string) => scoutKeepsOnMarket(game, id, now)
  if (game.freeMarketDay === day) {
    const pool = game.freeStars.filter(p => p.marketDay === undefined || p.marketDay >= day || busy(p.id))
    if (pool.length === game.freeStars.length) return false
    game.freeStars = pool
    return true
  }
  game.freeMarketDay = day
  const result = refreshFreeMarket({ pool: game.freeStars, anchor: game, now, seed: game.seed, busy })
  const ledger = localTalentLedger(game)
  const existing = ledger && new Set(game.freeStars.map(p => p.id))
  if (result.changed) game.freeStars = result.pool
  if (ledger && existing) {
    pruneTalents(ledger, new Set(localTalentPlayers(game).map(p => p.id)))
    drawMarketTalents(ledger, day, result.pool.filter(p => !existing.has(p.id)))
  }
  return true
}
