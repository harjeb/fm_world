import { describe, expect, it } from 'vitest'
import {
  computeBuyerTransferStampTax,
  computeBuyerTransferTax,
  creditSeasonTransferSale,
  freeSigningFeeRateForBaseCa,
  recordSeasonTransferSpend,
  requiredFreeSigningFee,
  seasonTransferSpendOf,
} from '../src/game/transfer-rules.ts'
import { executePlayerSaleToAI } from '../src/game/transfer-selling.ts'
import { createAIClub } from '../src/game/ai-club.ts'
import { negotiationDemands, negotiationTerms } from '../src/game/negotiation.ts'
import { basePlayerMarketValue } from '../src/game/pricing.ts'
import { createInitialGame } from '../src/game/state.ts'
import { startBosmanNegotiation, submitPlayerContractStage } from '../src/game/transfer-negotiation.ts'
import { placeBid, settleAuctions, type FreeMarket } from '../src/game/auction.ts'
import { caOf } from '../src/game/ca.ts'
import type { Player } from '../src/game/types.ts'

function findRealPlayerByBaseCa(players: Player[], minCa: number, maxCa: number): Player {
  const found = players.find((p) => {
    const ca = caOf(p.baseAttrs ?? p.attrs, (p.basePositions ?? p.positions).GK > 0)
    return ca >= minCa && ca <= maxCa
  })
  if (!found) throw new Error(`No player found in base CA range [${minCa}, ${maxCa}]`)
  return structuredClone(found)
}

describe('S6 买方阶梯转会印花税与单季交易市场净花费附加税', () => {
  it('300 万及以下免税，300-800/800-1500/1500 万以上按 8%/15%/22% 超额累进', () => {
    expect(computeBuyerTransferStampTax(0)).toBe(0)
    expect(computeBuyerTransferStampTax(3_000_000)).toBe(0)
    expect(computeBuyerTransferStampTax(5_000_000)).toBe(160_000)
    expect(computeBuyerTransferStampTax(8_000_000)).toBe(400_000)
    expect(computeBuyerTransferStampTax(10_000_000)).toBe(700_000)
    expect(computeBuyerTransferStampTax(15_000_000)).toBe(1_450_000)
    expect(computeBuyerTransferStampTax(20_000_000)).toBe(2_550_000)
  })

  it('按联赛级别计算单季免税额（二级 600 万 / 一级 1200 万 / 超联 2000 万），超出部分加收 18%', () => {
    const d2Within = computeBuyerTransferTax({ amount: 2_000_000, tier: 'division2', spentBefore: 3_000_000 })
    expect(d2Within.stampTax).toBe(0)
    expect(d2Within.seasonalSurtax).toBe(0)
    expect(d2Within.totalTax).toBe(0)

    const d2Over = computeBuyerTransferTax({ amount: 3_000_000, tier: 'division2', spentBefore: 5_000_000 })
    expect(d2Over.stampTax).toBe(0)
    expect(d2Over.seasonalSurtax).toBe(360_000) // (5M + 3M - 6M) * 18%
    expect(d2Over.totalCost).toBe(3_360_000)

    const champOver = computeBuyerTransferTax({ amount: 10_000_000, tier: 'champions', spentBefore: 18_000_000 })
    expect(champOver.stampTax).toBe(700_000)
    expect(champOver.seasonalSurtax).toBe(1_440_000) // (18M + 10M - 20M) * 18%
    expect(champOver.totalTax).toBe(2_140_000)
    expect(champOver.totalCost).toBe(12_140_000)
  })

  it('卖人会冲减交易市场净花费额度（先买后卖恢复额度，先卖后买扩大免税空间），换季自动清零', () => {
    const game = createInitialGame(12345)
    game.season.index = 6
    if (game.world) game.world.seasonIndex = 6
    expect(seasonTransferSpendOf(game)).toBe(0)

    // 先买 500 万，再卖 300 万 -> 净花费 200 万
    recordSeasonTransferSpend(game, 5_000_000)
    creditSeasonTransferSale(game, 3_000_000)
    expect(seasonTransferSpendOf(game)).toBe(2_000_000)

    // 先卖大于买形成净回款（-400 万）：先锋联赛 600 万免税额 + 400 万净回款 = 1000 万免附加税空间
    creditSeasonTransferSale(game, 6_000_000)
    expect(seasonTransferSpendOf(game)).toBe(-4_000_000)
    const buyWithinCredit = computeBuyerTransferTax({ amount: 9_000_000, tier: 'division2', spentBefore: seasonTransferSpendOf(game) })
    expect(buyWithinCredit.seasonalSurtax).toBe(0)
    expect(buyWithinCredit.spentAfter).toBe(5_000_000)
    const buyOverCredit = computeBuyerTransferTax({ amount: 12_000_000, tier: 'division2', spentBefore: seasonTransferSpendOf(game) })
    expect(buyOverCredit.seasonalSurtax).toBe(360_000) // (-4M + 12M - 6M) * 18%

    // 真实卖人给 AI 俱乐部：实收净额自动扣减本季交易市场花费额度
    const buyerTeam = game.aiTeams[0]
    const sellerPlayer = game.roster[game.roster.length - 1]
    const beforeSpend = seasonTransferSpendOf(game)
    const { netReceived } = executePlayerSaleToAI({
      game,
      player: sellerPlayer,
      buyer: { id: buyerTeam.id, name: buyerTeam.name, team: buyerTeam, state: createAIClub({ id: buyerTeam.id, tier: 'champions' }, 12345) },
      grossUpfront: 5_000_000,
      now: Date.now(),
      season: 6,
      kind: 'offer',
      offerValue: 5_000_000,
    })
    expect(netReceived).toBe(4_600_000) // 扣 8% 团结税
    expect(seasonTransferSpendOf(game)).toBe(beforeSpend - netReceived)

    // 换季自动清零
    game.season.index = 7
    if (game.world) game.world.seasonIndex = 7
    expect(seasonTransferSpendOf(game)).toBe(0)
  })
})

describe('S6 高基础 CA 博斯曼免签 / 自由市场硬性签字费', () => {
  it('按基础 CA（而非培养后 CA）分档：<=250 免 / 251-275 收 10% / >=276 收 20%', () => {
    expect(freeSigningFeeRateForBaseCa(250)).toBe(0)
    expect(freeSigningFeeRateForBaseCa(251)).toBe(0.10)
    expect(freeSigningFeeRateForBaseCa(275)).toBe(0.10)
    expect(freeSigningFeeRateForBaseCa(276)).toBe(0.20)

    const game = createInitialGame(12345)
    const pool = [...game.roster, ...game.aiTeams.flatMap(t => t.players), ...game.freeStars]

    // 基础 CA <= 250 的球员，即使把培养后 attrs 拉满到 99，仍严格按基础 CA 判为 0 签字费
    const trainedLowBase = findRealPlayerByBaseCa(pool, 210, 248)
    for (const k of Object.keys(trainedLowBase.attrs) as (keyof typeof trainedLowBase.attrs)[]) {
      trainedLowBase.attrs[k] = 99
    }
    expect(requiredFreeSigningFee(trainedLowBase)).toBe(0)

    // 基础 CA >= 276 的顶星，按基础身价的 20% 收费
    const eliteStar = findRealPlayerByBaseCa(pool, 278, 295)
    const baseVal = basePlayerMarketValue({ ...eliteStar, attrs: eliteStar.baseAttrs ?? eliteStar.attrs, positions: eliteStar.basePositions ?? eliteStar.positions })
    const expectedFee = Math.round((baseVal * 0.20) / 1_000) * 1_000
    expect(requiredFreeSigningFee(eliteStar)).toBe(expectedFee)
    expect(requiredFreeSigningFee(eliteStar)).toBeGreaterThan(1_000_000)
  })

  it('超联豪门（tierGap=0）免签高基础 CA 球星时仍强制要求签字费，否则拒绝签字', () => {
    const game = createInitialGame(54321)
    game.season.tier = 'champions'
    game.season.index = 6
    game.season.round = 22
    if (game.world) game.world.seasonIndex = 6
    game.economy.balance = 50_000_000

    const team = game.aiTeams[0]
    const pool = [...game.aiTeams.flatMap(t => t.players), ...game.freeStars]
    const star = findRealPlayerByBaseCa(pool, 278, 295)
    star.id = 'bosman-elite-star-test'
    star.age = 26
    star.contract = { clubId: team.id, wage: 12_000, expiresSeason: 6 }
    team.players.push(star)

    const started = startBosmanNegotiation({ game, team, player: star })
    expect(started.ok).toBe(true)
    const requiredFee = requiredFreeSigningFee(star)
    expect(started.session!.playerDemandPreview!.signingFee).toBeGreaterThanOrEqual(requiredFee)

    const demands = negotiationDemands(game, star)
    const lowTerms = negotiationTerms({
      demands,
      value: basePlayerMarketValue(star),
      asking: basePlayerMarketValue(star),
      offer: basePlayerMarketValue(star),
      answers: { goal: 'title', role: 'star', wage: demands.expectedWage * 1.2, signingFee: 0, years: 3 },
      clubTier: 'champions',
      clubId: 'player',
      minFreeSigningFee: requiredFee,
    })
    expect(lowTerms.satisfied).toBe(false)
    expect(lowTerms.requiredSigningFee).toBe(requiredFee)

    const balanceBefore = game.economy.balance
    const signed = submitPlayerContractStage({
      game,
      team,
      player: star,
      session: started.session!,
      answers: { goal: 'title', role: 'star', wage: demands.expectedWage * 1.2, signingFee: requiredFee, years: 3 },
    })
    expect(signed.ok).toBe(true)
    expect(game.economy.balance).toBe(balanceBefore - requiredFee)
    expect(seasonTransferSpendOf(game)).toBe(requiredFee)
  })

  it('自由球星竞拍结算自动扣除买方阶梯印花税并计入本季累计引援支出', () => {
    const game = createInitialGame(77777)
    game.season.tier = 'champions'
    game.season.index = 6
    game.season.round = 5
    if (game.world) game.world.seasonIndex = 6
    game.economy.balance = 30_000_000
    if (game.board?.current) game.board.current.transferBudget = 0

    const pool = [...game.aiTeams.flatMap(t => t.players), ...game.freeStars].filter(p => (p.basePositions ?? p.positions).GK === 0)
    const star = findRealPlayerByBaseCa(pool, 240, 265)
    star.id = 'auction-tax-test-star'
    const market: FreeMarket = { pool: [star], auctions: [], log: [], version: 1 }
    const now = Date.now()
    const bidAmount = 5_000_000
    const placed = placeBid(market, game, 'acc-1', star.id, bidAmount, now)
    expect(placed.ok).toBe(true)

    const settled = settleAuctions(market, (id) => (id === 'acc-1' ? game : undefined), now + 2 * 3600_000)
    expect(settled).toHaveLength(1)
    expect(settled[0].winnerId).toBe('acc-1')
    // 5M 成交：本金 5M + 阶梯印花税 (5M-3M)*8% = 160K → 总扣 5,160,000
    expect(game.economy.balance).toBe(30_000_000 - 5_160_000)
    expect(seasonTransferSpendOf(game)).toBe(5_000_000)
  })
})
