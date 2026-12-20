import type { GameState, SkillBookId } from '../../types.ts'
import { beijingDayIndex } from '../../calendar.ts'
import { economyOf } from '../../economy.ts'
import { addLegendBook, ensureLegendBooks, hasLegendBook } from '../../legend-books.ts'
import { ensureShop } from '../../shop.ts'
import { unlockClubTitle } from '../../club-cosmetics.ts'
import {
  buildOwnedDeckFromCollection,
  createStarterCollection,
  MASTER_GHOST_SNAPSHOTS,
  maxCopiesForCard,
  PITCH_CARD_DUST_CRAFT_COST,
  PITCH_CARD_DUST_REFUND,
  PITCH_CARD_PACK_RATES,
  PITCH_CARDS,
  PITCH_CARDS_BY_RARITY,
  PITCH_CARDS_DECK_SIZE,
  PITCH_CARDS_PER_PACK,
  STARTER_NEWBIE_DECK,
  validatePitchCardDeck,
} from './cards.ts'
import { applyPitchCardMove, createPitchCardMatch } from './engine.ts'
import type {
  PitchCardCoachStyle,
  PitchCardGhostSnapshot,
  PitchCardId,
  PitchCardLadderState,
  PitchCardLeaderboardEntry,
  PitchCardLeaderboardView,
  PitchCardMove,
  PitchCardPackPull,
  PitchCardRarity,
  PitchCardTier,
} from './types.ts'

export const PITCH_CARDS_MIN_SEASON = 6
export const PITCH_CARDS_INITIAL_MMR = 1000
export const PITCH_CARDS_STARTER_PACKS = 3
export const PITCH_CARDS_DAILY_FREE_PACKS = 1
export const PITCH_CARDS_MATCH_PACK_DAILY_LIMIT = 2
/** 兼容旧常量名：与对局胜场每日拿包上限保持一致。 */
export const PITCH_CARDS_PRACTICE_PACK_DAILY_LIMIT = PITCH_CARDS_MATCH_PACK_DAILY_LIMIT
export const PITCH_CARDS_TITLE_ID = 'event_pitch_cards_saint'
export const PITCH_CARDS_REWARD_BOOKS: readonly SkillBookId[] = ['lg_clutch', 'lg_pass_vision']
export const PITCH_CARDS_DUPLICATE_FALLBACK_POINTS = 300

export interface PitchCardTierDef {
  tier: PitchCardTier
  rankName: string
  minMmr: number
  minGames: number
  totalCoins: number
  totalShopPoints: number
  bonusPacks: number
  note: string
}

export const PITCH_CARDS_TIERS: readonly PitchCardTierDef[] = [
  { tier: 'D', rankName: '青铜牌手', minMmr: 0, minGames: 3, totalCoins: 200_000, totalShopPoints: 50, bonusPacks: 1, note: '完成 3 场正式天梯局' },
  { tier: 'C', rankName: '白银战术家', minMmr: 1100, minGames: 1, totalCoins: 450_000, totalShopPoints: 100, bonusPacks: 2, note: '天梯 1100 分' },
  { tier: 'B', rankName: '黄金牌师', minMmr: 1250, minGames: 1, totalCoins: 700_000, totalShopPoints: 150, bonusPacks: 2, note: '1250 分（胜满 12 场解锁彩书）' },
  { tier: 'A', rankName: '白金主帅', minMmr: 1450, minGames: 1, totalCoins: 900_000, totalShopPoints: 150, bonusPacks: 3, note: '1450 分直接解锁彩书二选一' },
  { tier: 'S', rankName: '传奇牌圣', minMmr: 1650, minGames: 1, totalCoins: 1_200_000, totalShopPoints: 150, bonusPacks: 4, note: '1650 分解锁「绿茵牌圣」永久称号' },
]

const TIER_ORDER: Record<PitchCardTier, number> = { D: 1, C: 2, B: 3, A: 4, S: 5 }

export function createInitialPitchCardLadder(): PitchCardLadderState {
  return {
    version: 1,
    deckName: '青训启航卡组',
    coachStyle: 'balanced',
    deck: [...STARTER_NEWBIE_DECK],
    collection: createStarterCollection(),
    packs: PITCH_CARDS_STARTER_PACKS,
    dust: 0,
    packsOpened: 0,
    mmr: PITCH_CARDS_INITIAL_MMR,
    peakMmr: PITCH_CARDS_INITIAL_MMR,
    wins: 0,
    losses: 0,
    streak: 0,
    rankedGames: 0,
    practiceGames: 0,
    recentOpponentIds: [],
    coinsClaimed: 0,
    shopPointsClaimed: 0,
    defenseReport: { wins: 0, losses: 0, recentLogs: [] },
  }
}

/** 兼容旧存档：补齐缺失的 collection / packs / dust 字段，清理已精简的旧卡 ID 并保证当前卡组合法。 */
export function ensurePitchCardCollection(ladder: PitchCardLadderState): PitchCardLadderState {
  const starter = createStarterCollection()
  if (!ladder.collection || typeof ladder.collection !== 'object') {
    ladder.collection = { ...starter }
    const counts: Partial<Record<PitchCardId, number>> = {}
    for (const id of ladder.deck ?? []) {
      if (id in PITCH_CARDS && PITCH_CARDS[id].collectible !== false) {
        counts[id] = (counts[id] ?? 0) + 1
      }
    }
    for (const [id, cnt] of Object.entries(counts) as [PitchCardId, number][]) {
      const lim = maxCopiesForCard(PITCH_CARDS[id])
      ladder.collection[id] = Math.min(lim, Math.max(ladder.collection[id] ?? 0, cnt))
    }
  } else {
    // 清理精简前已移除的旧卡牌 ID，并确保玩家至少拥有初始白卡骨架以凑满 20 张
    const cleaned: Partial<Record<PitchCardId, number>> = {}
    for (const [rawId, rawCnt] of Object.entries(ladder.collection)) {
      if (rawId in PITCH_CARDS) {
        const id = rawId as PitchCardId
        const def = PITCH_CARDS[id]
        if (def.collectible !== false && typeof rawCnt === 'number' && rawCnt > 0) {
          cleaned[id] = Math.min(maxCopiesForCard(def), Math.floor(rawCnt))
        }
      }
    }
    let totalOwned = Object.values(cleaned).reduce((s, n) => s + (n ?? 0), 0)
    if (totalOwned < PITCH_CARDS_DECK_SIZE) {
      for (const [id, cnt] of Object.entries(starter) as [PitchCardId, number][]) {
        cleaned[id] = Math.max(cleaned[id] ?? 0, cnt)
      }
      totalOwned = Object.values(cleaned).reduce((s, n) => s + (n ?? 0), 0)
    }
    ladder.collection = cleaned
    void totalOwned
  }
  if (typeof ladder.packs !== 'number' || !Number.isFinite(ladder.packs)) {
    ladder.packs = PITCH_CARDS_STARTER_PACKS
  }
  if (typeof ladder.dust !== 'number' || !Number.isFinite(ladder.dust)) ladder.dust = 0
  if (typeof ladder.packsOpened !== 'number' || !Number.isFinite(ladder.packsOpened)) ladder.packsOpened = 0
  if (ladder.activeMatch && (ladder.activeMatch as { version?: number }).version !== 3) {
    delete ladder.activeMatch
  }
  if (!validatePitchCardDeck(ladder.deck, ladder.collection).ok) {
    ladder.deck = buildOwnedDeckFromCollection(ladder.collection, ladder.deck)
  }
  return ladder
}

export function currentPitchCardTier(ladder: PitchCardLadderState): PitchCardTier | undefined {
  let reached: PitchCardTier | undefined
  for (const def of PITCH_CARDS_TIERS) {
    if (ladder.peakMmr >= def.minMmr && ladder.rankedGames >= def.minGames) {
      reached = def.tier
    }
  }
  return reached
}

export function pitchCardRankLabel(mmr: number): string {
  if (mmr >= 1650) return '传奇牌圣'
  if (mmr >= 1450) return '白金主帅'
  if (mmr >= 1250) return '黄金牌师'
  if (mmr >= 1100) return '白银战术家'
  return '青铜牌手'
}

export function isPitchCardBookUnlocked(ladder: PitchCardLadderState): boolean {
  const tier = currentPitchCardTier(ladder)
  if (tier === 'A' || tier === 'S') return true
  if (tier === 'B' && ladder.wins >= 12) return true
  return false
}

export function canClaimDailyPitchCardPacks(ladder: PitchCardLadderState, now = Date.now()): boolean {
  return ladder.dailyPackDay !== beijingDayIndex(now)
}

export function claimDailyPitchCardPacks(
  ladder: PitchCardLadderState,
  now = Date.now(),
): { ok: true; packsAdded: number } | { ok: false; error: string } {
  ensurePitchCardCollection(ladder)
  const day = beijingDayIndex(now)
  if (ladder.dailyPackDay === day) {
    return { ok: false, error: '今日免费卡包已领取，请明天再来' }
  }
  ladder.dailyPackDay = day
  ladder.packs += PITCH_CARDS_DAILY_FREE_PACKS
  return { ok: true, packsAdded: PITCH_CARDS_DAILY_FREE_PACKS }
}

function hashSeed(input: string): number {
  let h = 2166136261 >>> 0
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return (h >>> 0) || 1
}

function makePackRng(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function rollSinglePackRarity(randValue: number): PitchCardRarity {
  if (randValue < PITCH_CARD_PACK_RATES.epic) return 'epic'
  if (randValue < PITCH_CARD_PACK_RATES.epic + PITCH_CARD_PACK_RATES.rare) return 'rare'
  return 'common'
}

/** 开启 1~10 包卡包（每包 5 张卡，每张独立按 紫 5% / 蓝 25% / 白 70% 抽取，溢出自动转牌尘）。 */
export function openPitchCardPacks(
  game: GameState,
  ladder: PitchCardLadderState,
  rawCount: number,
  now = Date.now(),
): { ok: true; pulls: PitchCardPackPull[]; totalDust: number } | { ok: false; error: string } {
  ensurePitchCardCollection(ladder)
  const count = Math.floor(rawCount)
  if (!Number.isInteger(count) || count < 1 || count > 10) {
    return { ok: false, error: '单次开包数量需在 1–10 包之间' }
  }
  if (ladder.packs < count) {
    return { ok: false, error: `卡包不足（当前剩余 ${ladder.packs} 包）` }
  }

  const rng = makePackRng(
    hashSeed(`pack:${game.clubName || 'club'}:${game.season.index}:${ladder.packsOpened}:${count}:${now}`),
  )
  const pulls: PitchCardPackPull[] = []
  let totalDust = 0
  const totalCards = count * PITCH_CARDS_PER_PACK

  for (let i = 0; i < totalCards; i++) {
    const rarity = rollSinglePackRarity(rng())
    const pool = PITCH_CARDS_BY_RARITY[rarity]
    const card = pool[Math.floor(rng() * pool.length)]!
    const prevOwned = ladder.collection[card.id] ?? 0
    const limit = maxCopiesForCard(card)

    let dustGained = 0
    if (prevOwned < limit) {
      ladder.collection[card.id] = prevOwned + 1
    } else {
      dustGained = PITCH_CARD_DUST_REFUND[rarity]
      ladder.dust += dustGained
      totalDust += dustGained
    }

    pulls.push({
      cardId: card.id,
      rarity,
      isNew: prevOwned === 0,
      dustGained,
    })
  }

  ladder.packs -= count
  ladder.packsOpened += count
  ladder.lastPackPulls = pulls
  return { ok: true, pulls, totalDust }
}

export function craftPitchCard(
  ladder: PitchCardLadderState,
  rawCardId: unknown,
): { ok: true; cardId: PitchCardId; dustSpent: number } | { ok: false; error: string } {
  ensurePitchCardCollection(ladder)
  if (typeof rawCardId !== 'string' || !(rawCardId in PITCH_CARDS)) {
    return { ok: false, error: '未知卡牌 ID' }
  }
  const id = rawCardId as PitchCardId
  const card = PITCH_CARDS[id]
  if (card.collectible === false) return { ok: false, error: '该基础卡无需合成' }

  const owned = ladder.collection[id] ?? 0
  const limit = maxCopiesForCard(card)
  if (owned >= limit) return { ok: false, error: `「${card.name}」已拥有上限（${limit} 张）` }

  const cost = PITCH_CARD_DUST_CRAFT_COST[card.rarity]
  if (ladder.dust < cost) {
    return { ok: false, error: `牌尘不足：合成「${card.name}」需要 ${cost} 牌尘（当前 ${ladder.dust}）` }
  }
  ladder.dust -= cost
  ladder.collection[id] = owned + 1
  return { ok: true, cardId: id, dustSpent: cost }
}

export function savePitchCardDeck(
  ladder: PitchCardLadderState,
  input: { deckName?: string; coachStyle?: PitchCardCoachStyle; cards: unknown },
): { ok: true } | { ok: false; error: string } {
  ensurePitchCardCollection(ladder)
  const check = validatePitchCardDeck(input.cards, ladder.collection)
  if (!check.ok) return check
  const style: PitchCardCoachStyle =
    input.coachStyle === 'high_press' || input.coachStyle === 'park_bus' || input.coachStyle === 'balanced'
      ? input.coachStyle
      : ladder.coachStyle
  const rawName = typeof input.deckName === 'string' ? input.deckName.trim().slice(0, 20) : ''
  ladder.deck = check.cards
  ladder.coachStyle = style
  if (rawName) ladder.deckName = rawName
  return { ok: true }
}

function pickRandomBySeed<T>(items: readonly T[], seed: number): T {
  // 对 seed 做一次雪崩混合，确保相近时间戳/局数在任意候选池长度下均匀随机分布。
  let h = (seed ^ 0x9e3779b9) >>> 0
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0
  h = (h ^ (h >>> 16)) >>> 0
  return items[h % items.length]!
}

/**
 * 天梯/练习对手匹配：
 * - 正式天梯（ranked）永远按天梯分自动随机匹配（忽略手动指定），按分段窗口（±100 → ±200）优先在全服真人牌组中随机抽取；
 * - 若当前分段暂无未近期交手的真人牌组（如高分段领先全服或离线模式），则按同分段窗口自动混入相近分数的名帅幽灵随机抽取；
 * - 避免连续重复匹配同一对手，且在同分段内对所有合格候选均匀随机，不偏向名单前几位。
 */
export function pickGhostOpponent(
  ladder: PitchCardLadderState,
  pool: readonly PitchCardGhostSnapshot[],
  selfGhostId: string,
  seed: number,
  preferredOpponentId?: string,
  mode: 'ranked' | 'practice' = 'ranked',
): PitchCardGhostSnapshot {
  const humans = pool.filter((g) => !g.isPreset && g.id !== selfGhostId && g.cards.length === PITCH_CARDS_DECK_SIZE)
  const presets = MASTER_GHOST_SNAPSHOTS.filter((g) => g.id !== selfGhostId && g.cards.length === PITCH_CARDS_DECK_SIZE)
  const merged: PitchCardGhostSnapshot[] = [...humans, ...presets]
  if (mode === 'practice' && preferredOpponentId) {
    const exact = merged.find((g) => g.id === preferredOpponentId)
    if (exact) return exact
  }
  const recentSet = new Set(ladder.recentOpponentIds)
  const lastOppId = ladder.recentOpponentIds[0]
  const inBand = (list: readonly PitchCardGhostSnapshot[], maxDiff: number) =>
    list.filter((g) => Math.abs(g.mmr - ladder.mmr) <= maxDiff)

  // 1. 优先在同分段真人牌组池中按分数窗口随机抽取（先避开近期 5 场对手）
  for (const band of [100, 200]) {
    const freshHumans = inBand(humans, band).filter((g) => !recentSet.has(g.id))
    if (freshHumans.length > 0) return pickRandomBySeed(freshHumans, seed)
  }
  // 2. 若近期 5 场已把附近真人打遍，只要还有 ≥2 名非上一局的附近真人牌组，仍优先真人随机轮换
  const nonRepeatHumans = inBand(humans, 150).filter((g) => g.id !== lastOppId)
  if (nonRepeatHumans.length >= 2) {
    return pickRandomBySeed(nonRepeatHumans, seed)
  }
  // 3. 高分段附近真人不足或离线模式：按分数窗口在「真人 + 名帅幽灵」池中均匀随机匹配
  for (const band of [100, 200, 350, Number.POSITIVE_INFINITY]) {
    const fresh = inBand(merged, band).filter((g) => !recentSet.has(g.id))
    if (fresh.length > 0) return pickRandomBySeed(fresh, seed)
  }
  for (const band of [150, 300, Number.POSITIVE_INFINITY]) {
    const nonRepeat = inBand(merged, band).filter((g) => g.id !== lastOppId)
    if (nonRepeat.length > 0) return pickRandomBySeed(nonRepeat, seed)
  }
  return pickRandomBySeed(merged, seed)
}

export function startPitchCardMatch(
  game: GameState,
  ladder: PitchCardLadderState,
  opts: {
    mode: 'ranked' | 'practice'
    ghostPool?: readonly PitchCardGhostSnapshot[]
    selfGhostId?: string
    preferredOpponentId?: string
    now?: number
  },
): { ok: true } | { ok: false; error: string } {
  ensurePitchCardCollection(ladder)
  if (ladder.activeMatch && !ladder.activeMatch.ended) {
    return { ok: false, error: '当前已有进行中的牌局，请先完成或弃权' }
  }
  const deckCheck = validatePitchCardDeck(ladder.deck, ladder.collection)
  if (!deckCheck.ok) return deckCheck

  const now = opts.now ?? Date.now()
  const gameCount = ladder.rankedGames + ladder.practiceGames
  const clubLabel = game.clubName || '我的俱乐部'
  const seed = hashSeed(`${clubLabel}:${game.season.index}:${gameCount}:${now}`)
  const opp = pickGhostOpponent(
    ladder,
    opts.ghostPool ?? [],
    opts.selfGhostId ?? '',
    seed,
    opts.mode === 'practice' ? opts.preferredOpponentId : undefined,
    opts.mode,
  )

  const match = createPitchCardMatch({
    matchId: `pc-${game.season.index}-${gameCount + 1}-${seed.toString(36)}`,
    mode: opts.mode,
    seed,
    playerName: clubLabel,
    playerDeckName: ladder.deckName,
    playerStyle: ladder.coachStyle,
    playerCards: deckCheck.cards,
    opponentGhostId: opp.id,
    opponentMmr: opp.mmr,
    opponentIsHuman: !opp.isPreset && opp.id.startsWith('ghost:'),
    opponentName: opp.ownerName,
    opponentDeckName: opp.deckName,
    opponentStyle: opp.coachStyle,
    opponentCards: opp.cards,
  })


  ladder.activeMatch = match
  ladder.recentOpponentIds = [opp.id, ...ladder.recentOpponentIds.filter((id) => id !== opp.id)].slice(0, 5)
  if (match.ended) {
    settleFinishedPitchCardMatch(game, ladder, now)
  }
  return { ok: true }
}

export function stepPitchCardPlayerMove(
  game: GameState,
  ladder: PitchCardLadderState,
  move: PitchCardMove,
  now = Date.now(),
): { ok: true; coinsAwarded?: number; shopPointsAwarded?: number; settled?: boolean } | { ok: false; error: string } {
  const match = ladder.activeMatch
  if (!match || match.ended) return { ok: false, error: '当前没有进行中的牌局' }

  const res = applyPitchCardMove(match, 0, move)
  if (!res.ok) return res


  if (match.ended) {
    const payout = settleFinishedPitchCardMatch(game, ladder, now)
    return { ok: true, settled: true, ...payout }
  }
  return { ok: true, settled: false }
}

export function forfeitPitchCardMatch(
  game: GameState,
  ladder: PitchCardLadderState,
  now = Date.now(),
): { ok: true; coinsAwarded?: number; shopPointsAwarded?: number } | { ok: false; error: string } {
  const match = ladder.activeMatch
  if (!match || match.ended) return { ok: false, error: '当前没有进行中的牌局' }
  match.ended = true
  match.winner = 1
  match.winReason = 'forfeit'
  const payout = settleFinishedPitchCardMatch(game, ladder, now)
  return { ok: true, ...payout }
}

/** 关闭已结束的对局结算画面，清理 activeMatch（保留 lastSummary 供大厅展示）。 */
export function dismissFinishedPitchCardMatch(
  ladder: PitchCardLadderState,
): { ok: true; dismissed: boolean } | { ok: false; error: string } {
  if (!ladder.activeMatch) return { ok: true, dismissed: false }
  if (!ladder.activeMatch.ended) return { ok: false, error: '当前牌局尚未结束，无法关闭结算画面' }
  delete ladder.activeMatch
  return { ok: true, dismissed: true }
}

export function getDailyMatchPacksEarned(ladder: PitchCardLadderState, now = Date.now()): number {
  const day = beijingDayIndex(now)
  if (ladder.matchPackDay === day) return ladder.matchPacksToday ?? 0
  if (ladder.matchPackDay === undefined && ladder.practicePackDay === day) {
    return Math.min(PITCH_CARDS_MATCH_PACK_DAILY_LIMIT, ladder.practicePacksToday ?? 0)
  }
  return 0
}

export function settleFinishedPitchCardMatch(
  game: GameState,
  ladder: PitchCardLadderState,
  now = Date.now(),
): { coinsAwarded: number; shopPointsAwarded: number; packsAwarded: number } {
  ensurePitchCardCollection(ladder)
  const match = ladder.activeMatch
  if (!match || !match.ended || match.settled) return { coinsAwarded: 0, shopPointsAwarded: 0, packsAwarded: 0 }

  match.settled = true
  const won = match.winner === 0
  let mmrDelta = 0
  let packsAwarded = 0

  if (match.mode === 'ranked') {
    ladder.rankedGames++
    if (match.winReason === 'draw') {
      ladder.streak = 0
    } else if (won) {
      ladder.wins++
      ladder.streak = ladder.streak > 0 ? ladder.streak + 1 : 1
      const streakBonus = ladder.mmr < 1450 && ladder.streak >= 2 ? Math.min(10, (ladder.streak - 1) * 5) : 0
      mmrDelta = 25 + streakBonus
      ladder.mmr += mmrDelta
      if (ladder.mmr > ladder.peakMmr) ladder.peakMmr = ladder.mmr
    } else {
      ladder.losses++
      ladder.streak = 0
      const lossPenalty = ladder.mmr < 1100 ? 0 : 12
      mmrDelta = -lossPenalty
      ladder.mmr = Math.max(1000, ladder.mmr + mmrDelta)
    }
  } else {
    ladder.practiceGames++
  }

  // 正式天梯与练习桌共享每日胜场拿包上限（每天最多 2 包，防止无限刷包；超出上限照常计天梯分与段位）
  if (won) {
    const day = beijingDayIndex(now)
    const earnedToday = getDailyMatchPacksEarned(ladder, now)
    if (ladder.matchPackDay !== day) {
      ladder.matchPackDay = day
      ladder.matchPacksToday = earnedToday
    }
    if ((ladder.matchPacksToday ?? 0) < PITCH_CARDS_MATCH_PACK_DAILY_LIMIT) {
      ladder.matchPacksToday = (ladder.matchPacksToday ?? 0) + 1
      packsAwarded = 1
      ladder.packs += 1
    }
  }

  const tierPayout = match.mode === 'ranked' ? syncPitchCardTierRewards(game, ladder) : { coinsAwarded: 0, shopPointsAwarded: 0, packsAwarded: 0 }
  packsAwarded += tierPayout.packsAwarded

  ladder.lastSummary = {
    mode: match.mode,
    won,
    reason: match.winReason ?? 'lanes',
    scoreMe: match.sides[0].score,
    scoreOpp: match.sides[1].score,
    rounds: match.round,
    mmrDelta,
    packsAwarded,
    opponentName: match.sides[1].ownerName,
    opponentDeckName: match.sides[1].deckName,
    ...(match.opponentMmr !== undefined ? { opponentMmr: match.opponentMmr } : {}),
    ...(match.opponentIsHuman !== undefined ? { opponentIsHuman: match.opponentIsHuman } : {}),
    at: now,
  }

  return {
    coinsAwarded: tierPayout.coinsAwarded,
    shopPointsAwarded: tierPayout.shopPointsAwarded,
    packsAwarded,
  }
}

export function syncPitchCardTierRewards(
  game: GameState,
  ladder: PitchCardLadderState,
): { coinsAwarded: number; shopPointsAwarded: number; packsAwarded: number } {
  ensurePitchCardCollection(ladder)
  const reached = currentPitchCardTier(ladder)
  if (!reached) return { coinsAwarded: 0, shopPointsAwarded: 0, packsAwarded: 0 }

  const prevOrder = ladder.rewardedTier ? TIER_ORDER[ladder.rewardedTier] : 0
  const nextOrder = TIER_ORDER[reached]
  if (nextOrder <= prevOrder) return { coinsAwarded: 0, shopPointsAwarded: 0, packsAwarded: 0 }

  const tierDef = PITCH_CARDS_TIERS.find((t) => t.tier === reached)!
  const coinsDelta = Math.max(0, tierDef.totalCoins - ladder.coinsClaimed)
  const ptsDelta = Math.max(0, tierDef.totalShopPoints - ladder.shopPointsClaimed)

  let packsDelta = 0
  for (const t of PITCH_CARDS_TIERS) {
    const o = TIER_ORDER[t.tier]
    if (o > prevOrder && o <= nextOrder) packsDelta += t.bonusPacks
  }

  if (coinsDelta > 0) {
    economyOf(game).balance += coinsDelta
    ladder.coinsClaimed += coinsDelta
  }
  if (ptsDelta > 0) {
    ensureShop(game)
    game.shop!.points += ptsDelta
    ladder.shopPointsClaimed += ptsDelta
  }
  if (packsDelta > 0) {
    ladder.packs += packsDelta
  }
  if (reached === 'S') {
    unlockClubTitle(game, PITCH_CARDS_TITLE_ID)
  }
  ladder.rewardedTier = reached
  return { coinsAwarded: coinsDelta, shopPointsAwarded: ptsDelta, packsAwarded: packsDelta }
}

export function claimPitchCardBookReward(
  game: GameState,
  ladder: PitchCardLadderState,
  bookId?: SkillBookId,
): { ok: true; chosenBook?: SkillBookId; fallbackPoints?: number } | { ok: false; error: string } {
  if (!isPitchCardBookUnlocked(ladder)) {
    return { ok: false, error: '需达到白金主帅（1450 分）或黄金牌师且胜满 12 场方可领取彩书' }
  }
  if (ladder.bookChosen || ladder.bookFallbackClaimed) {
    return { ok: false, error: '本季绿茵牌局彩书奖励已领取' }
  }
  ensureLegendBooks(game)
  const allOwned = PITCH_CARDS_REWARD_BOOKS.every((id) => hasLegendBook(game, id, 'rainbow'))
  if (allOwned) {
    ensureShop(game)
    game.shop!.points += PITCH_CARDS_DUPLICATE_FALLBACK_POINTS
    ladder.bookFallbackClaimed = true
    return { ok: true, fallbackPoints: PITCH_CARDS_DUPLICATE_FALLBACK_POINTS }
  }
  const chosen = bookId && PITCH_CARDS_REWARD_BOOKS.includes(bookId) ? bookId : undefined
  if (!chosen) {
    return { ok: false, error: '请从《读秒专家》或《直塞视野》中选择 1 本未拥有的彩书' }
  }
  if (hasLegendBook(game, chosen, 'rainbow')) {
    return { ok: false, error: '你已拥有该彩色技能书，请选择另一本未拥有的彩书' }
  }
  addLegendBook(game, chosen, 'rainbow')
  ladder.bookChosen = chosen
  return { ok: true, chosenBook: chosen }
}

/** 异步防守结果回写：防守失败永不扣分，仅记录荣誉胜率。 */
export function recordPitchCardDefenseResult(
  ladder: PitchCardLadderState,
  challengerName: string,
  defenderWon: boolean,
  scoreText: string,
  now = Date.now(),
): void {
  if (defenderWon) ladder.defenseReport.wins++
  else ladder.defenseReport.losses++
  ladder.defenseReport.recentLogs.unshift({ at: now, challengerName, won: defenderWon, scoreText })
  if (ladder.defenseReport.recentLogs.length > 10) ladder.defenseReport.recentLogs.length = 10
}

export type PitchCardLeaderboardSeed = Omit<PitchCardLeaderboardEntry, 'rank' | 'rankLabel'>

/** 按天梯分 → 已参战优先 → 最高分 → 胜场 → 负场少 → 防守胜场 → 队名 排序并生成全服所有玩家排名。 */
export function buildPitchCardLeaderboard(input: {
  seasonIndex: number
  updatedAt: number
  rows: readonly PitchCardLeaderboardSeed[]
}): PitchCardLeaderboardView {
  const sorted = [...input.rows].sort((a, b) => {
    if (b.mmr !== a.mmr) return b.mmr - a.mmr
    const aActive = a.rankedGames > 0 ? 1 : 0
    const bActive = b.rankedGames > 0 ? 1 : 0
    if (bActive !== aActive) return bActive - aActive
    if (b.peakMmr !== a.peakMmr) return b.peakMmr - a.peakMmr
    if (b.wins !== a.wins) return b.wins - a.wins
    if (a.losses !== b.losses) return a.losses - b.losses
    if (b.defenseWins !== a.defenseWins) return b.defenseWins - a.defenseWins
    const byName = a.clubName.localeCompare(b.clubName, 'zh-CN')
    if (byName !== 0) return byName
    return a.accountId.localeCompare(b.accountId)
  })
  let myRank: number | null = null
  let activePlayers = 0
  const entries: PitchCardLeaderboardEntry[] = sorted.map((row, idx) => {
    const rank = idx + 1
    if (row.rankedGames > 0) activePlayers++
    if (row.isSelf) myRank = rank
    return {
      ...row,
      rank,
      rankLabel: pitchCardRankLabel(row.mmr),
    }
  })
  return {
    seasonIndex: input.seasonIndex,
    totalPlayers: entries.length,
    activePlayers,
    myRank,
    updatedAt: input.updatedAt,
    entries,
  }
}
