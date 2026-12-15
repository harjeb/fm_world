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
  claimPitchCardBookReward,
  createPitchCardMatch,
  currentPitchCardTier,
  effectiveCardCost,
  goalLineDefense,
  MASTER_GHOST_SNAPSHOTS,
  PITCH_CARDS,
  PITCH_CARDS_DUPLICATE_FALLBACK_POINTS,
  PITCH_CARDS_REWARD_BOOKS,
  PITCH_CARDS_TITLE_ID,
  recordPitchCardDefenseResult,
  runPitchCardAiTurn,
  STARTER_PITCH_CARD_DECKS,
  syncPitchCardTierRewards,
  validatePitchCardDeck,
  type PitchCardId,
} from '../src/game/events/pitch-cards/index.ts'

describe('S7 绿茵牌局 TCG (Pitch Cards)', () => {
  it('卡组校验严格执行 24 张、普通卡限 2、王牌卡限 1 且禁止初始青训门将', () => {
    for (const preset of STARTER_PITCH_CARD_DECKS) {
      expect(validatePitchCardDeck(preset.cards).ok).toBe(true)
    }
    for (const ghost of MASTER_GHOST_SNAPSHOTS) {
      expect(validatePitchCardDeck(ghost.cards).ok).toBe(true)
    }
    expect(validatePitchCardDeck(['fwd_poacher']).ok).toBe(false)

    const tooManyLegend = [...STARTER_PITCH_CARD_DECKS[0].cards]
    tooManyLegend[0] = 'fwd_tower' // blitz already has 1 fwd_tower
    expect(validatePitchCardDeck(tooManyLegend).ok).toBe(false)

    const hasBaseGk = [...STARTER_PITCH_CARD_DECKS[0].cards]
    hasBaseGk[0] = 'gk_base'
    expect(validatePitchCardDeck(hasBaseGk).ok).toBe(false)

    const tooManyNormal = [...STARTER_PITCH_CARD_DECKS[0].cards]
    tooManyNormal[0] = 'fwd_poacher' // already 2 copies
    expect(validatePitchCardDeck(tooManyNormal).ok).toBe(false)
  })

  it('先手 T1 2AP 且禁射，后手 T1 3AP 且自带中圈抢开币；基础指令与弃牌调息生效', () => {
    const match = createPitchCardMatch({
      matchId: 'test-t1',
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

    expect(match.sides[0].ap).toBe(2)
    expect(match.sides[0].coinAvailable).toBe(false)
    expect(match.sides[1].coinAvailable).toBe(true)
    expect(match.ballZone).toBe(1)
    expect(match.ballOwner).toBe(0)

    // 先手 T1 即使强行放中场球员也禁止基础推进进入敌方禁区
    match.sides[0].zones[1].push({ uid: 999, cardId: 'fwd_dribbler', stamina: 2, maxStamina: 2, yellowCard: false, enteredTurn: 1 })
    const blockedT1 = applyPitchCardMove(match, 0, { type: 'base_advance' })
    expect(blockedT1.ok).toBe(false)

    // 弃牌调息 +1 AP 每回合限 1 次
    const prevHand = match.sides[0].hand.length
    expect(applyPitchCardMove(match, 0, { type: 'discard_for_ap', handIndex: 0 }).ok).toBe(true)
    expect(match.sides[0].ap).toBe(3)
    expect(match.sides[0].hand.length).toBe(prevHand - 1)
    expect(applyPitchCardMove(match, 0, { type: 'discard_for_ap', handIndex: 0 }).ok).toBe(false)

    // 结束先手回合 -> 后手 T1 拿到 3 AP + 可用中圈抢开币变 4 AP
    expect(applyPitchCardMove(match, 0, { type: 'end_turn' }).ok).toBe(true)
    expect(match.activeSide).toBe(1)
    expect(match.sides[1].ap).toBe(3)
    expect(applyPitchCardMove(match, 1, { type: 'use_coin' }).ok).toBe(true)
    expect(match.sides[1].ap).toBe(4)
  })

  it('独立门线协防、封堵扣体能、二点球补射、预置陷阱与条件喊话精准生效', () => {
    const match = createPitchCardMatch({
      matchId: 'test-mechanics',
      mode: 'practice',
      seed: 42,
      firstSide: 0,
      playerName: '主队',
      playerDeckName: '测试',
      playerStyle: 'balanced',
      playerCards: STARTER_PITCH_CARD_DECKS[3].cards,
      opponentGhostId: 'g1',
      opponentName: '客队',
      opponentDeckName: '测试',
      opponentStyle: 'park_bus',
      opponentCards: STARTER_PITCH_CARD_DECKS[1].cards,
    })

    // 跳过第 1 回合解除 T1 禁射
    match.round = 2
    match.activeSide = 0
    match.ballOwner = 0
    match.ballZone = 2
    match.sides[0].ap = 6
    match.sides[0].score = 0
    match.sides[1].score = 1

    // 落后时严厉斥责变 0 费
    expect(effectiveCardCost(match.sides[0], match.sides[1], PITCH_CARDS.sh_berate)).toBe(0)
    // 领先时保持专注减为 1 费
    expect(effectiveCardCost(match.sides[1], match.sides[0], PITCH_CARDS.sh_focus)).toBe(1)

    // 对手门将扑救2 + 清道夫独立协防+2 = 4（而不是 def 3 + 2）
    match.sides[1].zones[2].push({ uid: 500, cardId: 'def_sweeper', stamina: 3, maxStamina: 3, yellowCard: false, enteredTurn: 1 })
    expect(goalLineDefense(match, match.sides[1], match.sides[0], [])).toBe(4)

    // 禁区刺客射门4 vs 门线防线4 -> 精确触发二点球 + 清道夫协防掉 1 点体能
    match.sides[0].zones[2].push({ uid: 501, cardId: 'fwd_poacher', stamina: 2, maxStamina: 2, yellowCard: false, enteredTurn: 2 })
    expect(applyPitchCardMove(match, 0, { type: 'base_shot' }).ok).toBe(true)
    expect(match.rebound).toBe(true)
    expect(match.sides[1].zones[2][0].stamina).toBe(2)

    // 二点球触发 0 费二点补射（4 + 2 + rebound_2(2) = 8 > 4 -> 破门！）
    match.sides[0].hand = ['act_sub_rush']
    expect(applyPitchCardMove(match, 0, { type: 'play_card', handIndex: 0 }).ok).toBe(true)
    expect(match.sides[0].score).toBe(1)
    expect(match.rebound).toBe(false)
    expect(match.ballZone).toBe(1)
    expect(match.ballOwner).toBe(1)

    // 造越位陷阱打断手术刀直塞并夺权
    match.ballOwner = 0
    match.ballZone = 1
    match.sides[0].zones[1].push({ uid: 502, cardId: 'mid_b2b', stamina: 3, maxStamina: 3, yellowCard: false, enteredTurn: 2 })
    match.sides[1].trapId = 'trap_offside'
    match.sides[0].hand = ['act_through']
    expect(applyPitchCardMove(match, 0, { type: 'play_card', handIndex: 0 }).ok).toBe(true)
    expect(match.sides[1].trapId).toBeNull()
    expect(match.ballOwner).toBe(1)
    expect(match.ballZone).toBe(2)
  })

  it('50 场 AI 对战全部正常完赛且 JSON 序列化往返逐位一致', () => {
    for (let i = 0; i < 50; i++) {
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
    }
  })

  it('S7 正式切换为绿茵牌局；练习桌零经济污染；D→S 差额发奖、彩书二选一与 300 点折算正确', () => {
    expect(featuredEventForSeason(6)).toBe('classic')
    expect(featuredEventForSeason(7)).toBe('pitch_cards')

    const game = createInitialGame()
    game.season.index = 6
    const rosterSnapshot = JSON.stringify(game.roster)
    const moneyBefore = economyOf(game).balance

    // S6 不允许正式天梯，但允许练习桌与保存卡组
    expect(applySeasonEventAction(game, { action: 'pitch_cards_start', mode: 'ranked' }).ok).toBe(false)
    expect(
      applySeasonEventAction(game, {
        action: 'pitch_cards_save_deck',
        deckName: '自定义铁桶',
        coachStyle: 'park_bus',
        cards: STARTER_PITCH_CARD_DECKS[1].cards,
      }).ok,
    ).toBe(true)
    expect(applySeasonEventAction(game, { action: 'pitch_cards_start', mode: 'practice' }).ok).toBe(true)
    expect(applySeasonEventAction(game, { action: 'pitch_cards_forfeit' }).ok).toBe(true)
    expect(economyOf(game).balance).toBe(moneyBefore)
    expect(JSON.stringify(game.roster)).toBe(rosterSnapshot)

    // 切到 S7：验证 D -> S 差额补发、永久称号解锁与彩书二选一/折算
    game.season.index = 7
    const ladder = ensurePitchCards(game)
    // 自定义卡组跨季保留
    expect(ladder.deckName).toBe('自定义铁桶')

    const startMoney = economyOf(game).balance
    ensureShop(game)
    const startPts = game.shop!.points

    // 达标 D（3 场）
    ladder.rankedGames = 3
    const pD = syncPitchCardTierRewards(game, ladder)
    expect(currentPitchCardTier(ladder)).toBe('D')
    expect(pD).toEqual({ coinsAwarded: 200_000, shopPointsAwarded: 50 })

    // 直接跃升到 S（1650 分），只补发差额 +100万 金币与 +100 点券，并解锁永久称号
    ladder.peakMmr = 1660
    const pS = syncPitchCardTierRewards(game, ladder)
    expect(pS).toEqual({ coinsAwarded: 1_000_000, shopPointsAwarded: 100 })
    expect(economyOf(game).balance).toBe(startMoney + 1_200_000)
    expect(game.shop!.points).toBe(startPts + 150)
    expect(game.cosmetics?.unlockedTitles).toContain(PITCH_CARDS_TITLE_ID)

    // 重复同步不重复发奖
    expect(syncPitchCardTierRewards(game, ladder)).toEqual({ coinsAwarded: 0, shopPointsAwarded: 0 })

    // 防守战报记录绝不扣除 MMR
    const mmrBeforeDef = ladder.mmr
    recordPitchCardDefenseResult(ladder, '挑战者A', false, '3:1')
    recordPitchCardDefenseResult(ladder, '挑战者B', true, '1:3')
    expect(ladder.mmr).toBe(mmrBeforeDef)
    expect(ladder.defenseReport.wins).toBe(1)
    expect(ladder.defenseReport.losses).toBe(1)

    // 彩书二选一领取
    const claimRes = claimPitchCardBookReward(game, ladder, PITCH_CARDS_REWARD_BOOKS[0])
    expect(claimRes.ok).toBe(true)
    expect(hasLegendBook(game, PITCH_CARDS_REWARD_BOOKS[0], 'rainbow')).toBe(true)
    expect(claimPitchCardBookReward(game, ladder, PITCH_CARDS_REWARD_BOOKS[1]).ok).toBe(false)

    // 两本彩书全拥有时自动折算 300 商店点券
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

    // 主线阵容全程零污染
    expect(JSON.stringify(game.roster)).toBe(rosterSnapshot)
    void (['gk_base'] as PitchCardId[])
  })
})
