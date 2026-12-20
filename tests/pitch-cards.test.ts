import { describe, expect, it } from 'vitest'
import { createInitialGame } from '../src/game/state.ts'
import { economyOf } from '../src/game/economy.ts'
import { addLegendBook, hasLegendBook } from '../src/game/legend-books.ts'
import { ensureShop } from '../src/game/shop.ts'
import {
  applySeasonEventAction,
  ensurePitchCards,
  featuredEventForSeason,
} from '../src/game/events/season-events.ts'
import {
  applyPitchCardMove,
  buildOwnedDeckFromCollection,
  buildPitchCardLeaderboard,
  claimDailyPitchCardPacks,
  claimPitchCardBookReward,
  COLLECTIBLE_PITCH_CARDS,
  craftPitchCard,
  createPitchCardMatch,
  currentPitchCardTier,
  MASTER_GHOST_SNAPSHOTS,
  openPitchCardPacks,
  PITCH_CARD_DUST_CRAFT_COST,
  PITCH_CARD_DUST_REFUND,
  PITCH_CARDS,
  PITCH_CARDS_BY_RARITY,
  PITCH_CARDS_DAILY_FREE_PACKS,
  PITCH_CARDS_DECK_SIZE,
  PITCH_CARDS_DUPLICATE_FALLBACK_POINTS,
  PITCH_CARDS_MATCH_PACK_DAILY_LIMIT,
  PITCH_CARDS_PER_PACK,
  PITCH_CARDS_REWARD_BOOKS,
  PITCH_CARDS_STARTER_PACKS,
  PITCH_CARDS_TITLE_ID,
  moveStamp,
  pickGhostOpponent,
  planLaneTurn,
  startPitchCardMatch,
  recordPitchCardDefenseResult,
  rollSinglePackRarity,
  savePitchCardDeck,
  settleFinishedPitchCardMatch,
  STARTER_NEWBIE_DECK,
  STARTER_PITCH_CARD_DECKS,
  syncPitchCardTierRewards,
  validatePitchCardDeck,
  type PitchCardId,
} from '../src/game/events/pitch-cards/index.ts'

describe('S6+ Pitch Cards TCG', () => {
  it('首批卡池为 120 张可收集卡（60 白 / 40 蓝 / 20 紫），20 张卡组校验与收藏绑定严格生效', () => {
    expect(COLLECTIBLE_PITCH_CARDS.length).toBe(120)
    expect(PITCH_CARDS_BY_RARITY.common.length).toBe(60)
    expect(PITCH_CARDS_BY_RARITY.rare.length).toBe(40)
    expect(PITCH_CARDS_BY_RARITY.epic.length).toBe(20)
    expect(PITCH_CARDS_PER_PACK).toBe(5)
    expect(PITCH_CARDS_DECK_SIZE).toBe(20)

    // 每张可收集卡名称唯一且数据结构完整
    const uniqueNames = new Set(COLLECTIBLE_PITCH_CARDS.map((c) => c.name))
    expect(uniqueNames.size).toBe(120)
    for (const c of COLLECTIBLE_PITCH_CARDS) {
      expect(c.cost).toBeGreaterThanOrEqual(1)
      expect(c.cost).toBeLessThanOrEqual(6)
      expect(c.power).toBeGreaterThan(0)
      expect(c.desc).toBeTruthy()
    }

    expect(validatePitchCardDeck(STARTER_NEWBIE_DECK).ok).toBe(true)
    for (const preset of STARTER_PITCH_CARD_DECKS) {
      expect(validatePitchCardDeck(preset.cards).ok).toBe(true)
    }
    for (const ghost of MASTER_GHOST_SNAPSHOTS) {
      expect(validatePitchCardDeck(ghost.cards).ok).toBe(true)
    }
    expect(validatePitchCardDeck(['fwd_poacher']).ok).toBe(false)

    // 紫卡（史诗）同名上限同样为 2 张：2 张合法，3 张拒绝
    const twoEpics = [...STARTER_NEWBIE_DECK]
    twoEpics[0] = 'fwd_tower'
    twoEpics[1] = 'fwd_tower'
    expect(validatePitchCardDeck(twoEpics).ok).toBe(true)
    const threeEpics = [...twoEpics]
    threeEpics[2] = 'fwd_tower'
    expect(validatePitchCardDeck(threeEpics).ok).toBe(false)

    // 初始青训门将不可入组
    const hasBaseGk = [...STARTER_NEWBIE_DECK]
    hasBaseGk[0] = 'gk_base'
    expect(validatePitchCardDeck(hasBaseGk).ok).toBe(false)

    // 白/蓝卡限 2 张
    const tooManyCommon = [...STARTER_NEWBIE_DECK]
    tooManyCommon[0] = 'fwd_poacher'
    expect(validatePitchCardDeck(tooManyCommon).ok).toBe(false)

    // 未拥有紫卡时不可编入卡组
    const game = createInitialGame()
    const ladder = ensurePitchCards(game)
    expect(savePitchCardDeck(ladder, { cards: STARTER_PITCH_CARD_DECKS[0].cards }).ok).toBe(false)
    expect(savePitchCardDeck(ladder, { cards: STARTER_NEWBIE_DECK }).ok).toBe(true)
  })

  it('每包 5 张严格满足单张 紫 5% / 蓝 25% / 白 70% 概率分布，支持溢出转牌尘与定向合成', () => {
    // 10,000 次均匀抽样验证三档概率精准
    const counts = { common: 0, rare: 0, epic: 0 }
    for (let i = 0; i < 10_000; i++) {
      counts[rollSinglePackRarity((i + 0.5) / 10_000)]++
    }
    expect(counts.epic).toBe(500)
    expect(counts.rare).toBe(2500)
    expect(counts.common).toBe(7000)

    // 真实开包 RNG：2,000 包 = 10,000 张卡统计验证（每包 5 张，十连 50 张）
    const game = createInitialGame()
    const ladder = ensurePitchCards(game)
    expect(ladder.packs).toBe(PITCH_CARDS_STARTER_PACKS)

    const pulledCounts = { common: 0, rare: 0, epic: 0 }
    ladder.packs = 2_000
    for (let batch = 0; batch < 200; batch++) {
      const res = openPitchCardPacks(game, ladder, 10, 1_700_000_000_000 + batch * 17)
      expect(res.ok).toBe(true)
      if (res.ok) {
        expect(res.pulls.length).toBe(10 * PITCH_CARDS_PER_PACK)
        for (const p of res.pulls) pulledCounts[p.rarity]++
      }
    }
    const totalCardsPulled = 2_000 * PITCH_CARDS_PER_PACK
    expect(ladder.packs).toBe(0)
    expect(ladder.packsOpened).toBe(2_000)
    expect(pulledCounts.epic / totalCardsPulled).toBeGreaterThan(0.043)
    expect(pulledCounts.epic / totalCardsPulled).toBeLessThan(0.057)
    expect(pulledCounts.rare / totalCardsPulled).toBeGreaterThan(0.235)
    expect(pulledCounts.rare / totalCardsPulled).toBeLessThan(0.265)
    expect(pulledCounts.common / totalCardsPulled).toBeGreaterThan(0.685)
    expect(pulledCounts.common / totalCardsPulled).toBeLessThan(0.715)
    expect(ladder.dust).toBeGreaterThan(0)

    // 单独验证溢出转化与牌尘定向合成紫卡（上限 2 张）
    const game2 = createInitialGame()
    const l2 = ensurePitchCards(game2)
    expect(craftPitchCard(l2, 'fwd_phenom').ok).toBe(false) // 牌尘不足
    l2.dust = PITCH_CARD_DUST_CRAFT_COST.epic * 2
    const crafted1 = craftPitchCard(l2, 'fwd_phenom')
    expect(crafted1).toEqual({ ok: true, cardId: 'fwd_phenom', dustSpent: PITCH_CARD_DUST_CRAFT_COST.epic })
    expect(l2.collection.fwd_phenom).toBe(1)
    const crafted2 = craftPitchCard(l2, 'fwd_phenom')
    expect(crafted2).toEqual({ ok: true, cardId: 'fwd_phenom', dustSpent: PITCH_CARD_DUST_CRAFT_COST.epic })
    expect(l2.collection.fwd_phenom).toBe(2)
    expect(l2.dust).toBe(0)
    // 紫卡满 2 张后不可继续合成
    l2.dust = 999
    expect(craftPitchCard(l2, 'fwd_phenom').ok).toBe(false)

    // 满收藏（全 120 卡各 2 张）开 2 包（10 张）100% 转化对应牌尘
    for (const c of COLLECTIBLE_PITCH_CARDS) {
      l2.collection[c.id] = 2
    }
    l2.dust = 0
    l2.packs = 2
    const overflow = openPitchCardPacks(game2, l2, 2, 1_700_000_000_000)
    expect(overflow.ok).toBe(true)
    if (overflow.ok) {
      expect(overflow.pulls.length).toBe(10)
      const expectedDust = overflow.pulls.reduce((s, p) => s + PITCH_CARD_DUST_REFUND[p.rarity], 0)
      expect(overflow.totalDust).toBe(expectedDust)
      expect(l2.dust).toBe(expectedDust)
      expect(overflow.pulls.every((p) => !p.isNew && p.dustGained > 0)).toBe(true)
    }

    // 每日免费 3 包按北京时间自然日去重
    const day1 = Date.UTC(2026, 5, 10, 4, 0, 0)
    const day1Later = Date.UTC(2026, 5, 10, 12, 0, 0)
    const day2 = Date.UTC(2026, 5, 11, 4, 0, 0)
    const packsBefore = l2.packs
    expect(claimDailyPitchCardPacks(l2, day1)).toEqual({ ok: true, packsAdded: PITCH_CARDS_DAILY_FREE_PACKS })
    expect(l2.packs).toBe(packsBefore + PITCH_CARDS_DAILY_FREE_PACKS)
    expect(claimDailyPitchCardPacks(l2, day1Later).ok).toBe(false)
    expect(claimDailyPitchCardPacks(l2, day2)).toEqual({ ok: true, packsAdded: PITCH_CARDS_DAILY_FREE_PACKS })
  })

  it('finishes every preset in six simultaneous reveals with no leaked placements', () => {
    for (const opponent of MASTER_GHOST_SNAPSHOTS) {
      const match = createPitchCardMatch({
        mode: 'ranked', seed: 616, matchId: 'six', playerName: 'home', playerDeckName: 'starter',
        playerStyle: 'balanced', playerCards: STARTER_NEWBIE_DECK, opponentGhostId: opponent.id,
        opponentName: opponent.ownerName, opponentDeckName: opponent.deckName,
        opponentStyle: opponent.coachStyle, opponentCards: opponent.cards,
      })
      for (let r = 1; r <= 6; r++) {
        const [me, bot] = match.sides
        expect(me.ap).toBe(r)
        expect(match.ended).toBe(false)
        const visible = structuredClone(bot)
        const expected = planLaneTurn(bot, me.zones, match.seed + r)
        const idx = me.hand.findIndex(id => PITCH_CARDS[id].cost <= me.ap)
        if (idx >= 0) {
          expect(applyPitchCardMove(match, 0, { ...moveStamp(match), type: 'play_card', handIndex: idx, zone: r % 2 ? 0 : 1 }).ok).toBe(true)
        }
        expect(bot).toEqual(visible)
        const commit = { ...moveStamp(match), type: 'end_turn' } as const
        expect(applyPitchCardMove(match, 0, commit).ok).toBe(true)
        expect(match.reveals[r - 1][1]).toEqual(expected)
        expect(applyPitchCardMove(match, 0, commit).ok).toBe(false)
        expect(bot.zones.every(l => l.length <= 4)).toBe(true)
        expect(bot.ap).toBeGreaterThanOrEqual(0)
      }
      expect(match.ended).toBe(true)
      expect(match.reveals).toHaveLength(6)
    }
  })

  it('S6 练习与开包零污染、跨季保留收藏与卡组、S7 段位差额发奖与彩书折算正确', () => {
    expect(featuredEventForSeason(6)).toBe('pitch_cards')
    expect(featuredEventForSeason(7)).toBe('pitch_cards')

    const game = createInitialGame()
    game.season.index = 5
    expect(applySeasonEventAction(game, { action: 'pitch_cards_start', mode: 'ranked' }).ok).toBe(false)
    game.season.index = 6
    const rosterSnapshot = JSON.stringify(game.roster)
    const moneyBefore = economyOf(game).balance

    expect(applySeasonEventAction(game, { action: 'pitch_cards_claim_daily_packs' }).ok).toBe(true)
    const availPacks = PITCH_CARDS_STARTER_PACKS + PITCH_CARDS_DAILY_FREE_PACKS
    const openRes = applySeasonEventAction(game, { action: 'pitch_cards_open_pack', count: availPacks })
    expect(openRes.ok).toBe(true)
    const s6Ladder = ensurePitchCards(game)
    expect(s6Ladder.packsOpened).toBe(availPacks)

    const bestOwned = buildOwnedDeckFromCollection(s6Ladder.collection)
    expect(
      applySeasonEventAction(game, {
        action: 'pitch_cards_save_deck',
        deckName: '我的集卡队',
        coachStyle: 'high_press',
        cards: bestOwned,
      }).ok,
    ).toBe(true)
    expect(applySeasonEventAction(game, { action: 'pitch_cards_start', mode: 'practice' }).ok).toBe(true)
    expect(applySeasonEventAction(game, { action: 'pitch_cards_forfeit' }).ok).toBe(true)
    expect(economyOf(game).balance).toBe(moneyBefore)
    expect(JSON.stringify(game.roster)).toBe(rosterSnapshot)

    // 切到 S7：验证收藏、牌尘、卡包与自定义卡组跨季完整保留
    const savedPacks = s6Ladder.packs
    const savedDust = s6Ladder.dust
    expect(applySeasonEventAction(game, { action: 'pitch_cards_start', mode: 'ranked' }).ok).toBe(true)
    expect(s6Ladder.activeMatch?.mode).toBe('ranked')
    game.season.index = 7
    const ladder = ensurePitchCards(game)
    expect(ladder.deckName).toBe('我的集卡队')
    expect(ladder.packs).toBe(savedPacks)
    expect(ladder.dust).toBe(savedDust)

    const startMoney = economyOf(game).balance
    ensureShop(game)
    const startPts = game.shop!.points

    // 达标 D（3 场）：20 万金币 + 50 点券 + 晋级赠 1 卡包
    ladder.rankedGames = 3
    const pD = syncPitchCardTierRewards(game, ladder)
    expect(currentPitchCardTier(ladder)).toBe('D')
    expect(pD).toEqual({ coinsAwarded: 200_000, shopPointsAwarded: 50, packsAwarded: 1 })

    // 跃升到 S（1650 分）：补发差额 +100万 金币、+100 点券、+11 卡包（2+2+3+4），解锁永久称号
    ladder.peakMmr = 1660
    const pS = syncPitchCardTierRewards(game, ladder)
    expect(pS).toEqual({ coinsAwarded: 1_000_000, shopPointsAwarded: 100, packsAwarded: 11 })
    expect(economyOf(game).balance).toBe(startMoney + 1_200_000)
    expect(game.shop!.points).toBe(startPts + 150)
    expect(ladder.packs).toBe(savedPacks + 12)
    expect(game.cosmetics?.unlockedTitles).toContain(PITCH_CARDS_TITLE_ID)

    // 重复同步不重复发奖
    expect(syncPitchCardTierRewards(game, ladder)).toEqual({ coinsAwarded: 0, shopPointsAwarded: 0, packsAwarded: 0 })

    // 对局胜场拿包受每日上限（2 包/天，正式天梯与练习桌共享）约束，败场不发包，跨北京时间日重置
    const dayA = Date.UTC(2026, 6, 1, 5, 0, 0)
    const dayB = Date.UTC(2026, 6, 2, 5, 0, 0)
    const makeEndedMatch = (mode: 'ranked' | 'practice', winner: 0 | 1) => {
      const m = createPitchCardMatch({
        matchId: `cap-${mode}-${winner}`,
        mode,
        seed: 7,
        playerName: '测试队',
        playerDeckName: '测试组',
        playerStyle: 'balanced',
        playerCards: STARTER_NEWBIE_DECK,
        opponentGhostId: MASTER_GHOST_SNAPSHOTS[0].id,
        opponentName: MASTER_GHOST_SNAPSHOTS[0].ownerName,
        opponentDeckName: MASTER_GHOST_SNAPSHOTS[0].deckName,
        opponentStyle: MASTER_GHOST_SNAPSHOTS[0].coachStyle,
        opponentCards: MASTER_GHOST_SNAPSHOTS[0].cards,
      })
      m.ended = true
      m.winner = winner
      m.winReason = 'lanes'
      return m
    }
    const packsBeforeCap = ladder.packs
    ladder.activeMatch = makeEndedMatch('ranked', 1) // 败场不发包
    expect(settleFinishedPitchCardMatch(game, ladder, dayA).packsAwarded).toBe(0)
    ladder.activeMatch = makeEndedMatch('ranked', 0) // 第 1 胜 +1 包
    expect(settleFinishedPitchCardMatch(game, ladder, dayA).packsAwarded).toBe(1)
    ladder.activeMatch = makeEndedMatch('practice', 0) // 第 2 胜（练习桌共享上限）+1 包
    expect(settleFinishedPitchCardMatch(game, ladder, dayA).packsAwarded).toBe(1)
    ladder.activeMatch = makeEndedMatch('ranked', 0) // 第 3 胜触发每日 2 包上限 -> 0 包
    expect(settleFinishedPitchCardMatch(game, ladder, dayA).packsAwarded).toBe(0)
    expect(ladder.packs).toBe(packsBeforeCap + PITCH_CARDS_MATCH_PACK_DAILY_LIMIT)
    ladder.activeMatch = makeEndedMatch('ranked', 0) // 次日重置 -> 恢复 +1 包
    expect(settleFinishedPitchCardMatch(game, ladder, dayB).packsAwarded).toBe(1)
    delete ladder.activeMatch

    // 防守战报绝不扣分
    const mmrBeforeDef = ladder.mmr
    recordPitchCardDefenseResult(ladder, '挑战者A', false, '2:1')
    recordPitchCardDefenseResult(ladder, '挑战者B', true, '0:2')
    expect(ladder.mmr).toBe(mmrBeforeDef)
    expect(ladder.defenseReport.wins).toBe(1)
    expect(ladder.defenseReport.losses).toBe(1)

    // 彩书二选一与全拥有折算 300 点券
    const claimRes = claimPitchCardBookReward(game, ladder, PITCH_CARDS_REWARD_BOOKS[0])
    expect(claimRes.ok).toBe(true)
    expect(hasLegendBook(game, PITCH_CARDS_REWARD_BOOKS[0], 'rainbow')).toBe(true)
    expect(claimPitchCardBookReward(game, ladder, PITCH_CARDS_REWARD_BOOKS[1]).ok).toBe(false)

    const game2 = createInitialGame()
    game2.season.index = 7
    const l2 = ensurePitchCards(game2)
    l2.rankedGames = 5
    l2.peakMmr = 1500
    for (const id of PITCH_CARDS_REWARD_BOOKS) addLegendBook(game2, id, 'rainbow')
    ensureShop(game2)
    const pts2Before = game2.shop!.points
    const fallback = claimPitchCardBookReward(game2, l2)
    expect(fallback).toEqual({ ok: true, fallbackPoints: PITCH_CARDS_DUPLICATE_FALLBACK_POINTS })
    expect(game2.shop!.points).toBe(pts2Before + PITCH_CARDS_DUPLICATE_FALLBACK_POINTS)

    expect(JSON.stringify(game.roster)).toBe(rosterSnapshot)
    void (['gk_base'] as PitchCardId[])
  })

  it('buildPitchCardLeaderboard 完整包含所有玩家并按天梯分、已参战、最高分、胜负与防守胜场稳定排序', () => {
    const view = buildPitchCardLeaderboard({
      seasonIndex: 6,
      updatedAt: 123456,
      rows: [
        { accountId: 'u_idle', clubName: '未开局队', mmr: 1000, peakMmr: 1000, wins: 0, losses: 0, rankedGames: 0, streak: 0, defenseWins: 0, defenseLosses: 0 },
        { accountId: 'u_played_1000', clubName: '参战千分队', mmr: 1000, peakMmr: 1020, wins: 0, losses: 3, rankedGames: 3, streak: 0, defenseWins: 2, defenseLosses: 1 },
        { accountId: 'u_top', clubName: '领跑豪门', mmr: 1260, peakMmr: 1280, wins: 10, losses: 2, rankedGames: 12, streak: 4, defenseWins: 3, defenseLosses: 1 },
        { accountId: 'u_mid_b', clubName: '并列B队', mmr: 1050, peakMmr: 1050, wins: 2, losses: 1, rankedGames: 3, streak: 1, defenseWins: 1, defenseLosses: 0, isSelf: true },
        { accountId: 'u_mid_a', clubName: '并列A队', mmr: 1050, peakMmr: 1050, wins: 2, losses: 1, rankedGames: 3, streak: 1, defenseWins: 4, defenseLosses: 0 },
      ],
    })
    expect(view.totalPlayers).toBe(5)
    expect(view.activePlayers).toBe(4)
    expect(view.myRank).toBe(3)
    expect(view.entries.map((e) => [e.rank, e.accountId, e.rankLabel])).toEqual([
      [1, 'u_top', '黄金牌师'],
      [2, 'u_mid_a', '青铜牌手'],
      [3, 'u_mid_b', '青铜牌手'],
      [4, 'u_played_1000', '青铜牌手'],
      [5, 'u_idle', '青铜牌手'],
    ])
  })

  it('pickGhostOpponent 天梯永远按分数自动随机匹配且优先全服真人牌组，覆盖全部同分段候选且高分段自动切回同分名帅', () => {
    const game = createInitialGame()
    game.season.index = 6
    const ladder = ensurePitchCards(game)
    ladder.mmr = 1040

    const humanPool = Array.from({ length: 8 }, (_, idx) => ({
      id: `ghost:h${idx}`,
      ownerName: `真人俱乐部${idx + 1}`,
      deckName: `真人卡组${idx + 1}`,
      coachStyle: 'balanced' as const,
      mmr: 1000 + idx * 10,
      cards: [...STARTER_NEWBIE_DECK],
      isPreset: false,
    }))

    // 1. 正式天梯无视 preferredOpponentId（禁止指定软柿子刷分），且全部命中真人牌组，均匀覆盖后排候选（索引 >= 4）
    const seen = new Set<string>()
    for (let s = 1; s <= 60; s++) {
      const opp = pickGhostOpponent(ladder, humanPool, 'ghost:self', s * 97, MASTER_GHOST_SNAPSHOTS[0].id, 'ranked')
      expect(opp.isPreset).not.toBe(true)
      expect(opp.id.startsWith('ghost:h')).toBe(true)
      seen.add(opp.id)
    }
    expect(seen.size).toBeGreaterThanOrEqual(6)
    expect([...seen].some((id) => Number(id.slice('ghost:h'.length)) >= 4)).toBe(true)

    // 2. 练习模式仍支持手动指定对手
    const practicePick = pickGhostOpponent(ladder, humanPool, 'ghost:self', 1, MASTER_GHOST_SNAPSHOTS[0].id, 'practice')
    expect(practicePick.id).toBe(MASTER_GHOST_SNAPSHOTS[0].id)

    // 3. 高分段（1520）附近没有同分段真人时，自动匹配相近分数的名帅幽灵，而不是拉来 1000 分新手
    ladder.mmr = 1520
    const highOpp = pickGhostOpponent(ladder, humanPool, 'ghost:self', 42, undefined, 'ranked')
    expect(Math.abs(highOpp.mmr - 1520)).toBeLessThanOrEqual(200)
    expect(highOpp.isPreset).toBe(true)

    // 4. startPitchCardMatch 正确记录 opponentIsHuman 与 opponentMmr
    ladder.mmr = 1040
    const started = startPitchCardMatch(game, ladder, {
      mode: 'ranked',
      ghostPool: humanPool,
      selfGhostId: 'ghost:self',
      preferredOpponentId: MASTER_GHOST_SNAPSHOTS[0].id,
      now: Date.UTC(2026, 11, 20, 4, 0),
    })
    expect(started.ok).toBe(true)
    expect(ladder.activeMatch?.opponentIsHuman).toBe(true)
    expect(ladder.activeMatch?.opponentGhostId.startsWith('ghost:h')).toBe(true)
    expect(ladder.activeMatch?.opponentMmr).toBeGreaterThanOrEqual(1000)
  })
})
