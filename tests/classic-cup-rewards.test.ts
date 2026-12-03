import { describe, expect, it } from 'vitest'
import { CLASSIC_CUP_REWARD_BOOK, CLASSIC_CUP_REWARD_BOOK_ID } from '../src/game/data/legend-cup-skill.ts'
import { CLASSIC_FINISH_REWARDS, CLASSIC_REWARD_TIERS, type ClassicFinish } from '../src/game/events/classic-cup.ts'
import { applySeasonEventAction, claimClassicCupReward, DUPLICATE_ALL_BOOKS_SHOP_POINTS } from '../src/game/events/season-events.ts'
import { economyOf } from '../src/game/economy.ts'
import { hasLegendBook } from '../src/game/legend-books.ts'
import { ensureShop } from '../src/game/shop.ts'
import { createInitialGame } from '../src/game/state.ts'

function gameInSeason(seasonIndex = 5) {
  const game = createInitialGame(902)
  game.season.index = seasonIndex
  return game
}

describe('02 经典国家队杯 · 六档奖励与幂等领取', () => {
  it('六档奖励按名次平滑递减，冠军发放 1,200,000 金币 + 唯一彩色技能书《同袍之志》', () => {
    expect(CLASSIC_REWARD_TIERS).toEqual(['champion', 'runner-up', 'semi-final', 'quarter-final', 'round-of-16', 'group'])
    expect(CLASSIC_FINISH_REWARDS.champion).toEqual({
      money: 1_200_000,
      shopPoints: 0,
      book: CLASSIC_CUP_REWARD_BOOK,
    })
    for (let i = 1; i < CLASSIC_REWARD_TIERS.length; i++) {
      const previous = CLASSIC_FINISH_REWARDS[CLASSIC_REWARD_TIERS[i - 1]]
      const current = CLASSIC_FINISH_REWARDS[CLASSIC_REWARD_TIERS[i]]
      expect(current.money).toBeLessThan(previous.money)
      if (i > 1) expect(current.shopPoints).toBeLessThan(previous.shopPoints)
    }
  })

  it.each(CLASSIC_REWARD_TIERS)('领取 %s：金币与附加奖励只发放一次，重复请求严格报错', finish => {
    const game = gameInSeason()
    const reward = CLASSIC_FINISH_REWARDS[finish as ClassicFinish]
    game.classicCupFinishes = { 5: { finish: finish as ClassicFinish, recordedAt: 1000 } }
    const balance = economyOf(game).balance
    ensureShop(game)
    const points = game.shop!.points
    const first = claimClassicCupReward(game, 5, 2000)
    expect(first).toMatchObject({ ok: true, seasonIndex: 5, finish, moneyDelta: reward.money, pointsDelta: reward.shopPoints })
    expect(economyOf(game).balance).toBe(balance + reward.money)
    expect(game.shop!.points).toBe(points + reward.shopPoints)
    if (reward.book) {
      expect(first.bookGranted).toEqual(CLASSIC_CUP_REWARD_BOOK)
      expect(hasLegendBook(game, CLASSIC_CUP_REWARD_BOOK_ID, 'rainbow')).toBe(true)
    } else {
      expect(hasLegendBook(game, CLASSIC_CUP_REWARD_BOOK_ID)).toBe(false)
    }
    expect(game.classicCupFinishes![5].rewardClaimedAt).toBe(2000)
    const second = claimClassicCupReward(game, 5, 3000)
    expect(second.ok).toBe(false)
    expect(second.error).toContain('已领取')
    expect(economyOf(game).balance).toBe(balance + reward.money)
    expect(game.shop!.points).toBe(points + reward.shopPoints)
  })

  it('后续赛季再次夺冠且已拥有《同袍之志》唯一彩书时，自动折算 300 商店积分', () => {
    const game = gameInSeason(6)
    game.classicCupFinishes = {
      5: { finish: 'champion', recordedAt: 1000 },
      6: { finish: 'champion', recordedAt: 2000 },
    }
    const balance0 = economyOf(game).balance
    ensureShop(game)
    const points0 = game.shop!.points

    const first = claimClassicCupReward(game, 5, 1500)
    expect(first).toMatchObject({
      ok: true,
      seasonIndex: 5,
      finish: 'champion',
      moneyDelta: 1_200_000,
      pointsDelta: 0,
      bookGranted: CLASSIC_CUP_REWARD_BOOK,
    })
    expect(hasLegendBook(game, CLASSIC_CUP_REWARD_BOOK_ID, 'rainbow')).toBe(true)
    expect(game.shop!.points).toBe(points0)

    const second = claimClassicCupReward(game, 6, 2500)
    expect(second).toMatchObject({
      ok: true,
      seasonIndex: 6,
      finish: 'champion',
      moneyDelta: 1_200_000,
      pointsDelta: DUPLICATE_ALL_BOOKS_SHOP_POINTS,
      duplicateFallbackPoints: DUPLICATE_ALL_BOOKS_SHOP_POINTS,
    })
    expect(second.bookGranted).toBeUndefined()
    expect(economyOf(game).balance).toBe(balance0 + 2_400_000)
    expect(game.shop!.points).toBe(points0 + DUPLICATE_ALL_BOOKS_SHOP_POINTS)
  })

  it('单账号每赛季只认一档战绩；重试不会因为改档位而重复发放', () => {
    const game = gameInSeason()
    game.classicCupFinishes = { 5: { finish: 'group', recordedAt: 100 } }
    const balance = economyOf(game).balance
    expect(claimClassicCupReward(game, 5, 200).ok).toBe(true)
    game.classicCupFinishes![5].finish = 'champion'
    expect(claimClassicCupReward(game, 5, 300).ok).toBe(false)
    expect(economyOf(game).balance).toBe(balance + CLASSIC_FINISH_REWARDS.group.money)
  })

  it('支持在 S6 跨赛季补领 S5 未领奖励，且不受当前活动页展示状态影响', () => {
    const game = gameInSeason(6)
    game.classicCupFinishes = {
      5: { finish: 'quarter-final', recordedAt: 100 },
      6: { finish: 'group', recordedAt: 900, rewardClaimedAt: 950 },
    }
    const balance = economyOf(game).balance
    ensureShop(game)
    const points = game.shop!.points
    const result = applySeasonEventAction(game, { action: 'classic_claim_reward', seasonIndex: 5 }, 1000)
    expect(result).toMatchObject({ ok: true, seasonIndex: 5, finish: 'quarter-final' })
    expect(economyOf(game).balance).toBe(balance + CLASSIC_FINISH_REWARDS['quarter-final'].money)
    expect(game.shop!.points).toBe(points + CLASSIC_FINISH_REWARDS['quarter-final'].shopPoints)
    expect(game.classicCupFinishes![5].rewardClaimedAt).toBe(1000)
    expect(game.classicCupFinishes![6].rewardClaimedAt).toBe(950)
    expect(applySeasonEventAction(game, { action: 'classic_claim_reward', seasonIndex: 5 }, 1100).ok).toBe(false)
  })

  it('未报名、未结束、无效战绩或非法赛季都不能领奖', () => {
    const game = gameInSeason()
    expect(claimClassicCupReward(game, 5, 1).ok).toBe(false)
    expect(claimClassicCupReward(game, 4, 1).ok).toBe(false)
    game.classicCupFinishes = { 5: { finish: 'champion', recordedAt: 1 } }
    expect(claimClassicCupReward(game, 7, 2).ok).toBe(false)
    game.classicCupFinishes![5].finish = 'made-up' as ClassicFinish
    expect(claimClassicCupReward(game, 5, 3).ok).toBe(false)
    game.classicCupFinishes![5].finish = 'champion'
    expect(claimClassicCupReward(game, Number.NaN, 4).ok).toBe(false)
    expect(claimClassicCupReward(game, 5, Number.NaN).ok).toBe(false)
    expect(game.classicCupFinishes![5].rewardClaimedAt).toBeUndefined()
  })
})
