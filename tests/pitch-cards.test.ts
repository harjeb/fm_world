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
  claimDailyPitchCardPacks,
  claimPitchCardBookReward,
  COLLECTIBLE_PITCH_CARDS,
  craftPitchCard,
  createPitchCardMatch,
  currentPitchCardTier,
  goalLineDefense,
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
  PITCH_CARDS_WIN_GOALS,
  recordPitchCardDefenseResult,
  rollSinglePackRarity,
  runPitchCardAiTurn,
  savePitchCardDeck,
  settleFinishedPitchCardMatch,
  STARTER_NEWBIE_DECK,
  STARTER_PITCH_CARD_DECKS,
  syncPitchCardTierRewards,
  validatePitchCardDeck,
  zonePower,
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
    expect(PITCH_CARDS_WIN_GOALS).toBe(2)

    // 每张可收集卡名称唯一且数据结构完整
    const uniqueNames = new Set(COLLECTIBLE_PITCH_CARDS.map((c) => c.name))
    expect(uniqueNames.size).toBe(120)
    for (const c of COLLECTIBLE_PITCH_CARDS) {
      if (c.type === 'action') expect(c.actionEffect).toBeDefined()
      if (c.type === 'shout') expect(c.shoutEffect).toBeDefined()
      if (c.type === 'player' && c.pos === 'GK') expect(c.save).toBeGreaterThanOrEqual(2)
      if (c.type === 'player' && c.pos !== 'GK') expect(c.power).toBeGreaterThanOrEqual(2)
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

  it('极简三区推进、统一战力/扑救、紫卡纯数值特效碾压与先入 2 球获胜精准生效', () => {
    const match = createPitchCardMatch({
      matchId: 'test-v1-slim',
      mode: 'practice',
      seed: 12345,
      firstSide: 0,
      playerName: '测试俱乐部',
      playerDeckName: '闪击快攻流',
      playerStyle: 'high_press',
      playerCards: STARTER_PITCH_CARD_DECKS[0].cards,
      opponentGhostId: MASTER_GHOST_SNAPSHOTS[0].id,
      opponentName: '名帅',
      opponentDeckName: '铁桶防反流',
      opponentStyle: 'park_bus',
      opponentCards: STARTER_PITCH_CARD_DECKS[1].cards,
    })

    // 先手 T1 2AP 且禁攻入禁区；后手 T1 3AP
    expect(match.sides[0].ap).toBe(2)
    match.sides[0].zones[1].push({ uid: 901, cardId: 'fwd_winger', stamina: 2, maxStamina: 2, enteredTurn: 1 })
    expect(applyPitchCardMove(match, 0, { type: 'base_advance' }).ok).toBe(false)
    expect(applyPitchCardMove(match, 0, { type: 'end_turn' }).ok).toBe(true)
    expect(match.activeSide).toBe(1)
    expect(match.sides[1].ap).toBe(3)

    // 切到第 2 回合验证紫卡机制与 2 球获胜
    match.round = 2
    match.activeSide = 0
    match.ballOwner = 0
    match.ballZone = 2
    match.sides[0].ap = 6
    match.sides[1].gkId = 'gk_god' // 扑救 6
    match.sides[1].zones[2].push({ uid: 902, cardId: 'def_kaiser', stamina: 3, maxStamina: 3, enteredTurn: 1 }) // 协防 +2

    // 门线防线 = 门线战神 6 + 绿茵自由人 2 = 8；再补传奇铁卫(+3) = 11
    expect(goalLineDefense(match, match.sides[1])).toBe(8)
    match.sides[1].zones[2].push({ uid: 909, cardId: 'def_titan', stamina: 3, maxStamina: 3, enteredTurn: 1 })
    expect(goalLineDefense(match, match.sides[1])).toBe(11)
    // 远射面对门线战神防线再 +1（无视协防 = 6 + 1 = 7）
    expect(goalLineDefense(match, match.sides[1], { longshot: true, ignoreBlockers: true })).toBe(7)

    // 上帝视角直塞：从己方后场直接送至敌方后场 + 全队回 1 体能 + 抽 1 牌
    match.ballZone = 0
    match.sides[0].zones[0].push({ uid: 910, cardId: 'def_rookie', stamina: 1, maxStamina: 2, enteredTurn: 1 })
    match.sides[0].hand = ['act_god_pass']
    const deckBeforeGodPass = match.sides[0].deck.length
    expect(applyPitchCardMove(match, 0, { type: 'play_card', handIndex: 0 }).ok).toBe(true)
    expect(match.ballZone).toBe(2)
    expect(match.sides[0].deck.length).toBe(deckBeforeGodPass - 1)

    // 外星人杀手（战力 7，无视全部后卫协防）：7 > 门线战神 6 -> 裸基础射门直接破门（第 1 球）！
    match.sides[0].zones[2].push({ uid: 903, cardId: 'fwd_phenom', stamina: 3, maxStamina: 3, enteredTurn: 2 })
    expect(applyPitchCardMove(match, 0, { type: 'base_shot' }).ok).toBe(true)
    expect(match.sides[0].score).toBe(1)
    expect(match.ended).toBe(false)
    expect(match.ballZone).toBe(1)
    expect(match.ballOwner).toBe(1)

    // 验证十号魔术师区域光环 +2 与奇迹之夜喊话 +4 回体抽 1 牌
    match.ballOwner = 0
    match.ballZone = 2
    match.sides[0].zones[2] = [
      { uid: 904, cardId: 'fwd_tower', stamina: 2, maxStamina: 3, enteredTurn: 2 }, // 战力 6 + 动作射门 +3
      { uid: 905, cardId: 'mid_maestro', stamina: 3, maxStamina: 3, enteredTurn: 2 }, // 光环 +2
    ]
    expect(zonePower(match, match.sides[0], 2, 'attack')).toBe(6 + 6 + 2)

    match.sides[0].hand = ['sh_miracle_night', 'act_bicycle']
    const handDeckBefore = match.sides[0].deck.length
    expect(applyPitchCardMove(match, 0, { type: 'play_card', handIndex: 0 }).ok).toBe(true) // +4 回体抽 1
    expect(match.sides[0].turnPowerBonus).toBe(4)
    expect(match.sides[0].zones[2][0].stamina).toBe(3)
    expect(match.sides[0].deck.length).toBe(handDeckBefore - 1)

    // 铁塔中锋(6) + 倒钩(+5) + 铁塔特效(+3) + 魔术师光环(+2) + 奇迹之夜(+4) = 20 > 防线 11 -> 进第 2 球立刻获胜！
    expect(applyPitchCardMove(match, 0, { type: 'play_card', handIndex: 0 }).ok).toBe(true)
    expect(match.sides[0].score).toBe(2)
    expect(match.ended).toBe(true)
    expect(match.winner).toBe(0)
    expect(match.winReason).toBe('goals_2')
  })

  it('八大非纯比大小机制（走位拉扯、强行解围、断球快反、贴身盯防、体能斩杀、晃倒、返费减费、抛硬币/护盾/以多打少）精准生效', () => {
    const match = createPitchCardMatch({
      matchId: 'test-8-mechanics',
      mode: 'practice',
      seed: 202606,
      firstSide: 0,
      playerName: '主队',
      playerDeckName: '战术测试',
      playerStyle: 'balanced',
      playerCards: STARTER_PITCH_CARD_DECKS[0].cards,
      opponentGhostId: 'g-mech',
      opponentName: '客队',
      opponentDeckName: '防反测试',
      opponentStyle: 'park_bus',
      opponentCards: STARTER_PITCH_CARD_DECKS[1].cards,
    })
    match.round = 2
    match.activeSide = 0
    match.sides[0].ap = 6

    // ① 换区前插（边路套上）与调虎离山（把敌方后卫拉到中场剥离协防）
    match.sides[0].zones[1] = [{ uid: 101, cardId: 'fwd_poacher', stamina: 2, maxStamina: 2, enteredTurn: 1 }]
    match.sides[1].zones[2] = [{ uid: 201, cardId: 'def_titan', stamina: 3, maxStamina: 3, enteredTurn: 1, shield: true }]
    expect(goalLineDefense(match, match.sides[1])).toBe(2 + 3) // 青训门将2 + 传奇铁卫3
    match.sides[0].hand = ['act_overlap', 'act_tiki_taka']
    expect(applyPitchCardMove(match, 0, { type: 'play_card', handIndex: 0 }).ok).toBe(true)
    expect(match.sides[0].zones[2].some((bp) => bp.uid === 101)).toBe(true)
    expect(applyPitchCardMove(match, 0, { type: 'play_card', handIndex: 0 }).ok).toBe(true)
    expect(match.sides[1].zones[2].length).toBe(0)
    expect(match.sides[1].zones[1].some((bp) => bp.uid === 201)).toBe(true)
    expect(goalLineDefense(match, match.sides[1])).toBe(2)

    // ② 铁人护盾抵消体能消耗 + 晃倒过人（踩单车）
    match.ballZone = 1
    match.sides[0].hand = ['act_curler']
    expect(applyPitchCardMove(match, 0, { type: 'play_card', handIndex: 0 }).ok).toBe(true)
    const titan = match.sides[1].zones[1].find((bp) => bp.uid === 201)!
    expect(titan.shield).toBe(false) // 护盾抵消了第 1 次扣体
    expect(titan.stamina).toBe(3)

    // ③ 贴身盯防（锁死对手核心，战力归 0；对手回合结束后自动解封）
    match.sides[0].hand = ['sh_regroup']
    expect(applyPitchCardMove(match, 0, { type: 'play_card', handIndex: 0 }).ok).toBe(true)
    expect(titan.locked).toBe(true)
    expect(zonePower(match, match.sides[1], 1, 'defend')).toBe(0)
    // 轮到对手回合并结束 -> 自动解封
    expect(applyPitchCardMove(match, 0, { type: 'end_turn' }).ok).toBe(true)
    expect(titan.locked).toBe(true)
    expect(applyPitchCardMove(match, 1, { type: 'end_turn' }).ok).toBe(true)
    expect(titan.locked).toBe(false)
    expect(zonePower(match, match.sides[1], 1, 'defend')).toBe(6)

    // ④ 体能斩杀（持续施压直接清掉 1 体能残血大哥）
    match.sides[0].ap = 6
    match.sides[1].zones[1].push({ uid: 202, cardId: 'fwd_phenom', stamina: 1, maxStamina: 3, enteredTurn: 1 })
    match.sides[0].hand = ['sh_push']
    expect(applyPitchCardMove(match, 0, { type: 'play_card', handIndex: 0 }).ok).toBe(true)
    expect(match.sides[1].zones[1].some((bp) => bp.uid === 202)).toBe(false)

    // ⑤ 强行解围（不比大小！己方后场 2 战力白卡直接把球从 7 战力对手脚下踢回中场）
    match.ballZone = 0
    match.ballOwner = 1
    match.sides[0].zones[0] = [{ uid: 102, cardId: 'def_rookie', stamina: 2, maxStamina: 2, enteredTurn: 2 }]
    match.sides[1].zones[0] = [{ uid: 203, cardId: 'fwd_phenom', stamina: 3, maxStamina: 3, enteredTurn: 2 }]
    match.sides[0].hand = ['act_longball']
    expect(applyPitchCardMove(match, 0, { type: 'play_card', handIndex: 0 }).ok).toBe(true)
    expect(match.ballOwner).toBe(0)
    expect(match.ballZone).toBe(1)

    // ⑥ 断球快反（抢断成功后立刻免费前推 1 格）
    match.ballZone = 0
    match.ballOwner = 1
    match.sides[0].zones[0] = [{ uid: 103, cardId: 'mid_maestro', stamina: 3, maxStamina: 3, enteredTurn: 2 }]
    match.sides[1].zones[0] = [{ uid: 204, cardId: 'fwd_youth', stamina: 2, maxStamina: 2, enteredTurn: 2 }]
    match.sides[0].hand = ['act_intercept']
    expect(applyPitchCardMove(match, 0, { type: 'play_card', handIndex: 0 }).ok).toBe(true)
    expect(match.ballOwner).toBe(0)
    expect(match.ballZone).toBe(1)

    // ⑦ 以多打少（二过一渗透：2 名 2 战力白卡面对对手 6 战力传奇铁卫直接跳过对抗推进！）
    match.ballZone = 1
    match.ballOwner = 0
    match.sides[0].zones[1] = [
      { uid: 104, cardId: 'mid_runner', stamina: 2, maxStamina: 2, enteredTurn: 2 },
      { uid: 105, cardId: 'mid_runner', stamina: 2, maxStamina: 2, enteredTurn: 2 },
    ]
    match.sides[0].hand = ['act_onetwo']
    expect(applyPitchCardMove(match, 0, { type: 'play_card', handIndex: 0 }).ok).toBe(true)
    expect(match.ballZone).toBe(2)

    // ⑧ 返还 AP（撞墙配合）+ 下张牌减费（流畅传导）+ 抛硬币破门（大力蒙一脚，多种子验证正反面均存在）
    const apBeforeCombo = match.sides[0].ap
    match.sides[0].hand = ['sh_all_out', 'sh_tactical_pause', 'fwd_golden_boot']
    expect(applyPitchCardMove(match, 0, { type: 'play_card', handIndex: 0 }).ok).toBe(true) // 1费 +2AP -> 净赚 +1AP
    expect(match.sides[0].ap).toBe(apBeforeCombo + 1)
    expect(applyPitchCardMove(match, 0, { type: 'play_card', handIndex: 0 }).ok).toBe(true) // 流畅传导 nextCardDiscount = 1
    expect(match.sides[0].nextCardDiscount).toBe(1)

    let coinGoals = 0
    let coinSaves = 0
    for (let s = 1; s <= 40; s++) {
      const mCoin = createPitchCardMatch({
        matchId: `coin-${s}`,
        mode: 'practice',
        seed: 5000 + s,
        firstSide: 0,
        playerName: 'A',
        playerDeckName: 'A',
        playerStyle: 'balanced',
        playerCards: STARTER_NEWBIE_DECK,
        opponentGhostId: 'b',
        opponentName: 'B',
        opponentDeckName: 'B',
        opponentStyle: 'park_bus',
        opponentCards: STARTER_PITCH_CARD_DECKS[1].cards,
      })
      mCoin.round = 2
      mCoin.activeSide = 0
      mCoin.ballOwner = 0
      mCoin.ballZone = 1
      mCoin.sides[0].ap = 5
      mCoin.sides[0].zones[1] = [{ uid: 301, cardId: 'mid_runner', stamina: 2, maxStamina: 2, enteredTurn: 1 }] // 仅 2 战力
      mCoin.sides[1].gkId = 'gk_god' // 扑救 6（反面绝对进不了，只有抛硬币正面能直接破门）
      mCoin.sides[0].hand = ['act_outside_shot']
      expect(applyPitchCardMove(mCoin, 0, { type: 'play_card', handIndex: 0 }).ok).toBe(true)
      if (mCoin.sides[0].score === 1) coinGoals++
      else coinSaves++
    }
    expect(coinGoals).toBeGreaterThan(8)
    expect(coinSaves).toBeGreaterThan(8)
  })

  it('AI 对战全部快速完赛，且 紫卡 > 蓝卡 > 白卡 具备显著胜率梯度', () => {
    let totalRounds = 0
    for (let i = 0; i < 60; i++) {
      const d0 = STARTER_PITCH_CARD_DECKS[i % STARTER_PITCH_CARD_DECKS.length]
      const d1 = STARTER_PITCH_CARD_DECKS[(i + 1) % STARTER_PITCH_CARD_DECKS.length]
      const match = createPitchCardMatch({
        matchId: `ai-sim-${i}`,
        mode: 'practice',
        seed: 7000 + i,
        firstSide: (i % 2) as 0 | 1,
        playerName: 'P0',
        playerDeckName: d0.name,
        playerStyle: d0.coachStyle,
        playerCards: d0.cards,
        opponentGhostId: `g-${i}`,
        opponentName: 'P1',
        opponentDeckName: d1.name,
        opponentStyle: d1.coachStyle,
        opponentCards: d1.cards,
      })
      let guard = 0
      while (!match.ended && guard < 60) {
        runPitchCardAiTurn(match, match.activeSide)
        guard++
      }
      expect(match.ended).toBe(true)
      expect(match.winner === 0 || match.winner === 1).toBe(true)
      expect(JSON.parse(JSON.stringify(match))).toEqual(match)
      totalRounds += match.round
    }
    expect(totalRounds / 60).toBeLessThan(9)

    // 1) 紫蓝满编（闪击快攻流） vs 纯白新手卡组：80 局验证紫蓝碾压纯白
    let epicVsWhiteWins = 0
    for (let i = 0; i < 80; i++) {
      const match = createPitchCardMatch({
        matchId: `rarity-epic-white-${i}`,
        mode: 'practice',
        seed: 90000 + i,
        firstSide: (i % 2) as 0 | 1,
        playerName: '紫蓝王牌',
        playerDeckName: STARTER_PITCH_CARD_DECKS[0].name,
        playerStyle: STARTER_PITCH_CARD_DECKS[0].coachStyle,
        playerCards: STARTER_PITCH_CARD_DECKS[0].cards,
        opponentGhostId: 'white-starter',
        opponentName: '纯白新手',
        opponentDeckName: '青训启航卡组',
        opponentStyle: 'balanced',
        opponentCards: STARTER_NEWBIE_DECK,
      })
      let guard = 0
      while (!match.ended && guard < 60) {
        runPitchCardAiTurn(match, match.activeSide)
        guard++
      }
      if (match.winner === 0) epicVsWhiteWins++
    }
    expect(epicVsWhiteWins / 80).toBeGreaterThan(0.8)

    // 2) 紫蓝顶配（传控重炮流） vs 全蓝过渡（蓝卡均衡流）：80 局验证紫卡显著高于蓝卡
    let epicVsBlueWins = 0
    for (let i = 0; i < 80; i++) {
      const match = createPitchCardMatch({
        matchId: `rarity-epic-blue-${i}`,
        mode: 'practice',
        seed: 95000 + i,
        firstSide: (i % 2) as 0 | 1,
        playerName: '紫蓝顶配',
        playerDeckName: STARTER_PITCH_CARD_DECKS[2].name,
        playerStyle: STARTER_PITCH_CARD_DECKS[2].coachStyle,
        playerCards: STARTER_PITCH_CARD_DECKS[2].cards,
        opponentGhostId: 'blue-deck',
        opponentName: '全蓝过渡',
        opponentDeckName: STARTER_PITCH_CARD_DECKS[3].name,
        opponentStyle: STARTER_PITCH_CARD_DECKS[3].coachStyle,
        opponentCards: STARTER_PITCH_CARD_DECKS[3].cards,
      })
      let guard = 0
      while (!match.ended && guard < 60) {
        runPitchCardAiTurn(match, match.activeSide)
        guard++
      }
      if (match.winner === 0) epicVsBlueWins++
    }
    expect(epicVsBlueWins / 80).toBeGreaterThan(0.75)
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
        firstSide: 0,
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
      m.winReason = 'goals_2'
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
})
