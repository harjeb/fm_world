import type { GameState, SkillBookId } from '../../types.ts'
import { economyOf } from '../../economy.ts'
import { addLegendBook, ensureLegendBooks, hasLegendBook } from '../../legend-books.ts'
import { ensureShop } from '../../shop.ts'
import { unlockClubTitle } from '../../club-cosmetics.ts'
import { runPitchCardAiTurn } from './ai.ts'
import { MASTER_GHOST_SNAPSHOTS, STARTER_PITCH_CARD_DECKS, validatePitchCardDeck } from './cards.ts'
import { applyPitchCardMove, createPitchCardMatch } from './engine.ts'
import type {
  PitchCardCoachStyle,
  PitchCardGhostSnapshot,
  PitchCardId,
  PitchCardLadderState,
  PitchCardMove,
  PitchCardSide,
  PitchCardTier,
} from './types.ts'

export const PITCH_CARDS_MIN_SEASON = 7
export const PITCH_CARDS_INITIAL_MMR = 1000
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
  note: string
}

export const PITCH_CARDS_TIERS: readonly PitchCardTierDef[] = [
  { tier: 'D', rankName: '青铜牌手', minMmr: 0, minGames: 3, totalCoins: 200_000, totalShopPoints: 50, note: '完成 3 场正式天梯局' },
  { tier: 'C', rankName: '白银战术家', minMmr: 1100, minGames: 1, totalCoins: 450_000, totalShopPoints: 100, note: '天梯 1100 分' },
  { tier: 'B', rankName: '黄金牌师', minMmr: 1250, minGames: 1, totalCoins: 700_000, totalShopPoints: 150, note: '1250 分（胜满 12 场解锁彩书）' },
  { tier: 'A', rankName: '白金主帅', minMmr: 1450, minGames: 1, totalCoins: 900_000, totalShopPoints: 150, note: '1450 分直接解锁彩书二选一' },
  { tier: 'S', rankName: '传奇牌圣', minMmr: 1650, minGames: 1, totalCoins: 1_200_000, totalShopPoints: 150, note: '1650 分解锁「绿茵牌圣」永久称号' },
]

const TIER_ORDER: Record<PitchCardTier, number> = { D: 1, C: 2, B: 3, A: 4, S: 5 }

export function createInitialPitchCardLadder(): PitchCardLadderState {
  const starter = STARTER_PITCH_CARD_DECKS[0]
  return {
    version: 1,
    deckName: starter.name,
    coachStyle: starter.coachStyle,
    deck: [...starter.cards],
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

export function savePitchCardDeck(
  ladder: PitchCardLadderState,
  input: { deckName?: string; coachStyle?: PitchCardCoachStyle; cards: unknown },
): { ok: true } | { ok: false; error: string } {
  const check = validatePitchCardDeck(input.cards)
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

function hashSeed(input: string): number {
  let h = 2166136261 >>> 0
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return (h >>> 0) || 1
}

export function pickGhostOpponent(
  ladder: PitchCardLadderState,
  pool: readonly PitchCardGhostSnapshot[],
  selfGhostId: string,
  seed: number,
  preferredOpponentId?: string,
): PitchCardGhostSnapshot {
  const merged: PitchCardGhostSnapshot[] = [
    ...pool.filter((g) => g.id !== selfGhostId && g.cards.length === 24),
    ...MASTER_GHOST_SNAPSHOTS,
  ]
  if (preferredOpponentId) {
    const exact = merged.find((g) => g.id === preferredOpponentId)
    if (exact) return exact
  }
  const notRecent = merged.filter((g) => !ladder.recentOpponentIds.includes(g.id))
  const candidates = notRecent.length > 0 ? notRecent : merged
  const sorted = [...candidates].sort((a, b) => Math.abs(a.mmr - ladder.mmr) - Math.abs(b.mmr - ladder.mmr))
  const topWindow = sorted.slice(0, Math.min(4, sorted.length))
  return topWindow[Math.abs(seed) % topWindow.length]!
}

export function startPitchCardMatch(
  game: GameState,
  ladder: PitchCardLadderState,
  opts: {
    mode: 'ranked' | 'practice'
    ghostPool?: readonly PitchCardGhostSnapshot[]
    selfGhostId?: string
    preferredOpponentId?: string
    firstSide?: PitchCardSide
    now?: number
  },
): { ok: true } | { ok: false; error: string } {
  if (ladder.activeMatch && !ladder.activeMatch.ended) {
    return { ok: false, error: '当前已有进行中的牌局，请先完成或弃权' }
  }
  const deckCheck = validatePitchCardDeck(ladder.deck)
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
    opts.preferredOpponentId,
  )
  const firstSide: PitchCardSide =
    opts.firstSide === 0 || opts.firstSide === 1 ? opts.firstSide : (seed & 1) === 0 ? 0 : 1

  const match = createPitchCardMatch({
    matchId: `pc-${game.season.index}-${gameCount + 1}-${seed.toString(36)}`,
    mode: opts.mode,
    seed,
    firstSide,
    playerName: clubLabel,
    playerDeckName: ladder.deckName,
    playerStyle: ladder.coachStyle,
    playerCards: deckCheck.cards,
    opponentGhostId: opp.id,
    opponentName: opp.ownerName,
    opponentDeckName: opp.deckName,
    opponentStyle: opp.coachStyle,
    opponentCards: opp.cards,
  })

  if (match.activeSide === 1 && !match.ended) {
    runPitchCardAiTurn(match, 1)
  }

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

  if (!match.ended && match.activeSide === 1) {
    runPitchCardAiTurn(match, 1)
  }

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

export function settleFinishedPitchCardMatch(
  game: GameState,
  ladder: PitchCardLadderState,
  now = Date.now(),
): { coinsAwarded: number; shopPointsAwarded: number } {
  const match = ladder.activeMatch
  if (!match || !match.ended) return { coinsAwarded: 0, shopPointsAwarded: 0 }

  const won = match.winner === 0
  let mmrDelta = 0

  if (match.mode === 'ranked') {
    ladder.rankedGames++
    if (won) {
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

  ladder.lastSummary = {
    mode: match.mode,
    won,
    reason: match.winReason ?? 'goals_3',
    scoreMe: match.sides[0].score,
    scoreOpp: match.sides[1].score,
    rounds: match.round,
    mmrDelta,
    opponentName: match.sides[1].ownerName,
    opponentDeckName: match.sides[1].deckName,
    at: now,
  }

  if (match.mode !== 'ranked') {
    return { coinsAwarded: 0, shopPointsAwarded: 0 }
  }
  return syncPitchCardTierRewards(game, ladder)
}

export function syncPitchCardTierRewards(
  game: GameState,
  ladder: PitchCardLadderState,
): { coinsAwarded: number; shopPointsAwarded: number } {
  const reached = currentPitchCardTier(ladder)
  if (!reached) return { coinsAwarded: 0, shopPointsAwarded: 0 }

  const prevOrder = ladder.rewardedTier ? TIER_ORDER[ladder.rewardedTier] : 0
  const nextOrder = TIER_ORDER[reached]
  if (nextOrder <= prevOrder) return { coinsAwarded: 0, shopPointsAwarded: 0 }

  const tierDef = PITCH_CARDS_TIERS.find((t) => t.tier === reached)!
  const coinsDelta = Math.max(0, tierDef.totalCoins - ladder.coinsClaimed)
  const ptsDelta = Math.max(0, tierDef.totalShopPoints - ladder.shopPointsClaimed)

  if (coinsDelta > 0) {
    economyOf(game).balance += coinsDelta
    ladder.coinsClaimed += coinsDelta
  }
  if (ptsDelta > 0) {
    ensureShop(game)
    game.shop!.points += ptsDelta
    ladder.shopPointsClaimed += ptsDelta
  }
  if (reached === 'S') {
    unlockClubTitle(game, PITCH_CARDS_TITLE_ID)
  }
  ladder.rewardedTier = reached
  return { coinsAwarded: coinsDelta, shopPointsAwarded: ptsDelta }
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
