import { afterEach, describe, expect, it } from 'vitest'
import { createInitialGame } from '../src/game/state.ts'
import { createWorldGame } from '../src/game/world.ts'
import {
  AGE_VALUATION_MIN_SEASON,
  VALUE_CAP,
  ageValueMultiplier,
  ageValueStage,
  basePlayerMarketValue,
  isAgeValuationActive,
  playerMarketValue,
} from '../src/game/pricing.ts'
import { marketValuation } from '../src/game/market-valuation.ts'
import { bestMarketValue, clubSaleTerms, freeAgentAsking } from '../src/game/market.ts'
import { directSignRegularFreeAgent, minimumBid, placeBid, type FreeMarket } from '../src/game/auction.ts'
import { forcedStrikeListingPrice } from '../src/game/satisfaction-game.ts'
import { runAIAuctionMarket } from '../src/game/ai-auction-market.ts'
import { localMarketClubs } from '../src/game/transfers.ts'
import { economyOf } from '../src/game/economy.ts'
import { PLAYER_SEEDS, createPlayerFromSeed } from '../src/game/data/players.ts'
import { createRandomPlayer } from '../src/game/data/random-players.ts'
import { attrMax } from '../src/game/scale.ts'
import { setGame, game as originalGame, ui } from '../src/ui/state.ts'
import { marketValueLabel } from '../src/ui/components.ts'
import { renderTransfer } from '../src/ui/screens/transfer.ts'
import type { Player } from '../src/game/types.ts'

const initialUi = { ...ui }

afterEach(() => {
  setGame(originalGame)
  Object.assign(ui, initialUi)
})

function cloneWithAge(template: Player, age: number, idSuffix: string): Player {
  const copy = structuredClone(template)
  copy.id = `${template.id}-${idSuffix}`
  copy.age = age
  delete copy.retiringSeason
  return copy
}

describe('S7 身价年龄动态加权', () => {
  it('S1–S6 保持完全兼容不启用年龄加权，S7 起正式生效', () => {
    expect(AGE_VALUATION_MIN_SEASON).toBe(7)
    expect(isAgeValuationActive(undefined)).toBe(false)
    expect(isAgeValuationActive(6)).toBe(false)
    expect(isAgeValuationActive(7)).toBe(true)
    expect(isAgeValuationActive(8)).toBe(true)

    const seed = PLAYER_SEEDS.find(s => s.pos !== 'GK' && s.tier === 2)!
    const base = createPlayerFromSeed(seed)
    const p18 = cloneWithAge(base, 18, '18')
    const p26 = cloneWithAge(base, 26, '26')
    const p35 = cloneWithAge(base, 35, '35')

    // 未传赛季或 S6：不同年龄估值完全一致
    expect(basePlayerMarketValue(p18)).toBe(basePlayerMarketValue(p26))
    expect(basePlayerMarketValue(p26)).toBe(basePlayerMarketValue(p35))
    expect(basePlayerMarketValue(p18, 6)).toBe(basePlayerMarketValue(p26, 6))
    expect(basePlayerMarketValue(p26, 6)).toBe(basePlayerMarketValue(p35, 6))

    // S7：18 岁成长期 < 22 岁基准 < 26 岁黄金巅峰期；35 岁高龄大幅缩水
    const raw = basePlayerMarketValue(p26)
    const v18 = basePlayerMarketValue(p18, 7)
    const v26 = basePlayerMarketValue(p26, 7)
    const v35 = basePlayerMarketValue(p35, 7)
    expect(v18).toBeLessThan(raw)
    expect(v26).toBeGreaterThan(raw)
    expect(v35).toBeLessThan(v18)
    expect(v35).toBeLessThan(raw * 0.55)
  })

  it('非门将曲线单调成长至黄金巅峰后单调折旧，门将巅峰与折旧周期明显晚于非门将', () => {
    // 非门将：16 -> 26 单调递增，26 达到峰值（+15%），26 -> 37 单调递减至 0.35
    for (let age = 16; age < 26; age++) {
      expect(ageValueMultiplier(age + 1, false, 7)).toBeGreaterThan(ageValueMultiplier(age, false, 7))
    }
    expect(ageValueMultiplier(26, false, 7)).toBe(1.15)
    expect(ageValueStage(19, false)).toBe('youth')
    expect(ageValueStage(22, false)).toBe('mature')
    expect(ageValueStage(26, false)).toBe('prime')
    expect(ageValueStage(33, false)).toBe('veteran')
    for (let age = 26; age < 37; age++) {
      expect(ageValueMultiplier(age + 1, false, 7)).toBeLessThan(ageValueMultiplier(age, false, 7))
    }
    expect(ageValueMultiplier(37, false, 7)).toBe(0.35)
    expect(ageValueMultiplier(39, false, 7)).toBe(0.35)

    // 门将：16 -> 27 单调递增，27–28 达到峰值，28 -> 38 单调递减；32–35 岁门将保值率显著高于非门将
    for (let age = 16; age < 27; age++) {
      expect(ageValueMultiplier(age + 1, true, 7)).toBeGreaterThan(ageValueMultiplier(age, true, 7))
    }
    expect(ageValueMultiplier(28, true, 7)).toBeGreaterThanOrEqual(ageValueMultiplier(27, true, 7))
    expect(ageValueStage(30, true)).toBe('prime')
    expect(ageValueStage(30, false)).toBe('veteran')
    for (const age of [31, 32, 33, 34, 35, 36]) {
      expect(ageValueMultiplier(age, true, 7)).toBeGreaterThan(ageValueMultiplier(age, false, 7))
    }
  })

  it('S7 封顶超巨在高龄时同样会随年龄折旧，不会死锁在 2000 万封顶线', () => {
    const elite = createRandomPlayer({ seed: 707, position: 'ST', tier: 1 })
    elite.starKey = 'elite-cap-probe'
    for (const k of Object.keys(elite.attrs) as (keyof Player['attrs'])[]) {
      elite.attrs[k] = Math.min(1480, attrMax(k, false))
    }
    elite.baseAttrs = { ...elite.attrs }
    elite.age = 26
    expect(playerMarketValue(elite, 6)).toBe(VALUE_CAP)
    expect(playerMarketValue(elite, 7)).toBe(VALUE_CAP)
    elite.age = 35
    expect(playerMarketValue(elite, 7)).toBeLessThan(VALUE_CAP * 0.55)
    expect(playerMarketValue(elite, 7)).toBe(Math.round(VALUE_CAP * ageValueMultiplier(35, false, 7) / 1000) * 1000)
  })

  it('严守隐藏天赋保密原则：隐藏天赋与 talentWatch 绝不泄漏进身价估值', () => {
    const seed = PLAYER_SEEDS.find(s => s.pos !== 'GK' && s.tier === 3)!
    const plain = cloneWithAge(createPlayerFromSeed(seed), 18, 'plain')
    const watched = cloneWithAge(createPlayerFromSeed(seed), 18, 'watched')
    watched.talentWatch = true
    watched.hiddenTalents = {
      status: 'dormant',
      slots: [{ attr: 'finishing', bonus: 150, requiredApps: 12, requiredRating: 7.4, minSeason: 7 }],
    }

    const game = createInitialGame(710)
    game.season.index = 7
    if (game.world) game.world.seasonIndex = 7

    expect(basePlayerMarketValue(plain, 7)).toBe(basePlayerMarketValue(watched, 7))
    expect(marketValuation(game, plain).value).toBe(marketValuation(game, watched).value)
  })

  it('S7 marketValuation 覆盖本队与外队/自由球员，且完整传导至拍卖、直签、AI 放人要价与罢赛强制挂牌', () => {
    const game = createWorldGame(720)
    game.season.index = 7
    if (game.world) game.world.seasonIndex = 7
    economyOf(game).balance = 80_000_000

    const template = createPlayerFromSeed(PLAYER_SEEDS.find(s => s.pos !== 'GK' && s.tier === 2)!)
    const young = cloneWithAge(template, 18, 'young')
    const prime = cloneWithAge(template, 26, 'prime')
    const vet = cloneWithAge(template, 35, 'vet')

    // 外队/自由球员：S7+ marketValuation 同样反映年龄加权并暴露 rawBaseValue / ageDelta / ageStage
    const vPrime = marketValuation(game, prime)
    const vVet = marketValuation(game, vet)
    expect(vPrime.ageWeighted).toBe(true)
    expect(vPrime.ageStage).toBe('prime')
    expect(vPrime.ageDelta).toBeGreaterThan(0)
    expect(vPrime.value).toBe(vPrime.baseValue)
    expect(vPrime.value).toBeGreaterThan(vPrime.rawBaseValue)

    expect(vVet.ageWeighted).toBe(true)
    expect(vVet.ageStage).toBe('veteran')
    expect(vVet.ageDelta).toBeLessThan(0)
    expect(vVet.value).toBeLessThan(vVet.rawBaseValue)

    // 自由市场底价、拍卖最低起拍价、罢赛 80% 强制挂牌价全部随年龄动态加权
    expect(freeAgentAsking(game, prime)).toBe(vPrime.value)
    expect(freeAgentAsking(game, vet)).toBe(vVet.value)
    expect(minimumBid(prime, undefined, 7)).toBe(vPrime.value)
    expect(minimumBid(vet, undefined, 7)).toBe(vVet.value)
    expect(forcedStrikeListingPrice(prime, 7)).toBeGreaterThan(forcedStrikeListingPrice(vet, 7))

    // 联机竞拍 placeBid 与普通自由球员直签 directSignRegularFreeAgent 均执行 S7 年龄底价
    const regularVet = createRandomPlayer({ seed: 721, position: 'CM', tier: 2 })
    regularVet.age = 35
    const regularPrime = structuredClone(regularVet)
    regularPrime.id = `${regularVet.id}-prime`
    regularPrime.age = 26
    const market: FreeMarket = { version: 1, pool: [prime, regularVet, regularPrime], auctions: [], log: [] }

    // 黄金巅峰球星按纯 CA 底价出价会被 S7 最低起拍价拦截
    const lowBid = placeBid(market, game, 'acc-1', prime.id, vPrime.rawBaseValue, Date.now())
    expect(lowBid.ok).toBe(false)
    const validBid = placeBid(market, game, 'acc-1', prime.id, vPrime.value, Date.now())
    expect(validBid.ok).toBe(true)

    // 高龄普通自由球员直签扣款为折旧后的年龄身价
    const directRes = directSignRegularFreeAgent(market, game, regularVet.id, Date.now())
    expect(directRes.ok).toBe(true)
    expect(directRes.amount).toBe(basePlayerMarketValue(regularVet, 7))
    expect(directRes.amount!).toBeLessThan(basePlayerMarketValue(regularVet))

    // AI 俱乐部放人条款同步采用 S7 年龄估值
    const team = game.aiTeams[0]!
    const benchIndex = team.players.findIndex(p => !team.lineup.starters.some(s => s.playerId === p.id) && p.positions.GK === 0)
    const sampleBench = team.players[benchIndex]!
    sampleBench.age = 26
    const primeTerms = clubSaleTerms(game, team, sampleBench)
    sampleBench.age = 35
    const vetTerms = clubSaleTerms(game, team, sampleBench)
    expect(primeTerms.value).toBeGreaterThan(vetTerms.value)
    if (primeTerms.asking !== null && vetTerms.asking !== null) {
      expect(primeTerms.asking).toBeGreaterThan(vetTerms.asking)
    }

    // 本队动态身价在 S7 下展示年龄加权明细，S6 下保持旧文案不变
    game.roster.push(young)
    setGame(game)
    const ownedHtml = marketValueLabel(young, true)
    expect(ownedHtml).toContain('年龄加权')
    expect(ownedHtml).toContain('成长期')
    const externalHtml = marketValueLabel(vet, true)
    expect(externalHtml).toContain('高龄折旧期')
    expect(externalHtml).toContain('<summary>估价依据</summary>')

    // 转会界面自由市场渲染包含年龄动态估值提示
    vet.releasedToMarket = true
    game.freeStars.unshift(vet)
    Object.assign(ui, { screen: 'transfer', transferTab: 'free', clubSearch: vet.name, clubPos: 'ALL' })
    const transferHtml = renderTransfer()
    expect(transferHtml).toContain('年龄动态估值')
    expect(bestMarketValue(game, vet)).toBe(vVet.value)
  })

  it('S7 联机市场挂牌中，廉价高龄老将不会误拦 AI 竞拍年轻/巅峰挂牌球星，但同龄更便宜替代仍会拦截', () => {
    const game = createWorldGame(730)
    game.season.index = 7
    if (game.world) game.world.seasonIndex = 7
    const clubs = localMarketClubs(game).slice(0, 2)
    const buyer = clubs[0]!
    const otherClub = clubs[1]!
    buyer.tier = 'champions'
    buyer.state.economy.balance = 120_000_000
    delete buyer.state.ffp
    otherClub.state.economy.balance = 0
    const now = Date.UTC(2026, 11, 1, 12, 0, 0)
    const starSeed = PLAYER_SEEDS.find(s => s.pos === 'ST' && s.tier === 3)!
    const primeListing = cloneWithAge(createPlayerFromSeed(starSeed), 25, 'listed-prime')
    // 清空买家 ST 位置制造真实刚需，使买家对挂牌前锋具备明确竞拍意愿
    buyer.team.players = buyer.team.players.filter(p => p.positions.ST < 60).slice(0, 20)
    const listingPrice = Math.round((basePlayerMarketValue(primeListing, 7) * 1.15) / 1000) * 1000

    // 另一支 AI 俱乐部替补席上有一名同 CA 但 36 岁的廉价非球星老将（不占核心非卖品名额，要价远低于 25 岁巅峰挂牌价）
    const clubAlt = cloneWithAge(createPlayerFromSeed(starSeed), 36, 'club-alt')
    delete clubAlt.starKey
    clubAlt.era = 'random'
    otherClub.team.players = [...otherClub.team.players, clubAlt]
    expect(basePlayerMarketValue(clubAlt, 7) * 1.15).toBeLessThan(listingPrice)

    const makeMarket = (): FreeMarket => ({
      version: 1,
      pool: [],
      auctions: [{
        playerId: primeListing.id,
        playerName: primeListing.name,
        startedAt: now - 60_000,
        endsAt: now + 20 * 3_600_000,
        bids: [],
        listing: {
          sellerAccountId: 'human-1',
          sellerClubName: '测试俱乐部',
          askingPrice: listingPrice,
          player: primeListing,
        },
      }],
      log: [],
    })

    // 1) 替代者为 36 岁老将（> 25 + 2）：不拦截买家竞拍 25 岁巅峰球星
    const marketWithOldAlt = makeMarket()
    const resWithOld = runAIAuctionMarket(marketWithOldAlt, [buyer, otherClub], 7, now, () => false, 10, game.seed)
    expect(resWithOld.bids).toBeGreaterThanOrEqual(1)
    expect(marketWithOldAlt.auctions[0]!.bids.length).toBeGreaterThan(0)

    // 2) 对照：若替代者改为同龄 25 岁（0.75× 非球星且同 CA，要价仍低于 25 岁球星挂牌价），则触发比价拦截不再接盘
    clubAlt.age = 25
    const marketWithSameAgeAlt = makeMarket()
    const resWithSameAge = runAIAuctionMarket(marketWithSameAgeAlt, [buyer, otherClub], 7, now, () => false, 10, game.seed)
    expect(resWithSameAge.bids).toBe(0)
    expect(marketWithSameAgeAlt.auctions[0]!.bids.length).toBe(0)
  })
})
