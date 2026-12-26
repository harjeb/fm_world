import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { createAppServer, type AppServer } from '../server/app.ts'
import { readStoredAccounts, readStoredWorld, writeStoredAccounts, writeStoredWorld } from './account-storage-helpers.ts'
import {
  AI_DAILY_BUY_LIMIT,
  AI_DAILY_STARTER_SALE_LIMIT,
  AI_HALF_SEASON_BUY_LIMIT,
  AI_HALF_SEASON_BUY_LIMIT_SEASON,
  AI_HALF_SEASON_TOTAL_LIMIT,
  AI_SEASON_BUY_LIMIT,
  AI_SEASON_BUY_LIMIT_EXPANDED,
  AI_SECOND_HALF_START_ROUND,
  AI_STARTER_OUTFLOW_MAX_PREMIUM,
  AI_STARTER_OUTFLOW_STEP_PREMIUM,
  AI_UNTOUCHABLE_LIMIT,
  HIGH_OFFER_RATIO,
  MAX_OFFERS_PER_ROUND,
  MAX_PENDING_OFFERS,
  OFFER_PLAYER_COOLDOWN_MS,
  PRIME_STARTER_PREMIUM,
  STARTER_HIGH_OFFER_RATIO,
  UNHAPPY_ENERGY_RATE,
  UNHAPPY_HOURS,
  UNHAPPY_MS,
  VETERAN_STARTER_PREMIUM,
  YOUNG_STARTER_PREMIUM,
  aiBuyDayOf,
  aiBuysLeft,
  aiDailyBuysLeft,
  aiPeriodBuysLeft,
  aiSaleReplacementCreditsOf,
  aiSeasonBuyLimit,
  aiUntouchableIds,
  applySolidarityTax,
  assessRelease,
  minutesShareOf,
  noteAIBuy,
  recordAIStarterSale,
  releaseChance,
} from '../src/game/transfer-rules.ts'
import { resolveOfferOfficeDialog } from '../src/game/transfer-selling.ts'
import { enquireClubTransfer, submitClubNegotiationRound, submitPlayerContractStage } from '../src/game/transfer-negotiation.ts'
import { AI_OFFER_OFFLINE_PAUSE_MS, aiOffersPausedForOffline, aiPoachRound, cleanupFloodedOffers, expireOffers, generateAIOffers, isHighOffer, isPlayerNotForSale, joinAIClub, localMarketClubs, pendingOffers, respondToOffer, setPlayerNotForSale, type MarketClub } from '../src/game/transfers.ts'
import { analyzeAIDepth, analyzeAINaturalDepth, analyzeAIPositionBalance } from '../src/game/ai-depth.ts'
import { AI_DEPTH_TARGET, AI_SQUAD_LIMIT, aiBidFor, aiSignFreeAgents, aiUpgradeFloor, playerValue, primaryPosition, registerAIStar, releaseDepthSurplus } from '../src/game/ai-club.ts'
import { AI_BID_PREFIX } from '../src/game/auction.ts'
import { aiTransferOffers, buyFromClub, clubSaleTerms, previewClubSigning, signClubPlayer } from '../src/game/market.ts'
import { AI_MIN_SQUAD, AI_TARGET_SQUAD, MIN_SQUAD, refreshAILineups, validateLineup } from '../src/game/squad.ts'
import { currentEnergy, settleEnergy } from '../src/game/energy.ts'
import { startTraining } from '../src/game/actions.ts'
import { catchUpSeason } from '../src/game/season.ts'
import { DAY_MS, GAME_DAY_MS, seasonStartForRound } from '../src/game/calendar.ts'
import { economyOf } from '../src/game/economy.ts'
import { playerMarketValue } from '../src/game/pricing.ts'
import { attrStorage } from '../src/game/scale.ts'
import { createWorldGame } from '../src/game/world.ts'
import type { GameState, Lineup, Player } from '../src/game/types.ts'

const lineupWith = (starters: string[], bench: string[] = []): Pick<Lineup, 'starters' | 'bench'> => ({
  starters: starters.map((playerId, index) => ({ slotId: `s${index}`, playerId, role: 'cm_organizer' })),
  bench,
})

describe('俱乐部放人规则', () => {
  const value = 1_000_000
  it('玩家年轻主力的估价规则不变；老将主力 20% 起步，当打主力 40% 起步', () => {
    const young = assessRelease({ player: { id: 'a', age: 22 }, lineup: lineupWith(['a']), value })
    expect(young.status).toBe('key')
    expect(young.requiredPremium).toBeNull()
    expect(young.asking).toBeNull()
    expect(releaseChance(young, value * 3)).toBe(0)
    const aiYoung = assessRelease({ player: { id: 'a', age: 22 }, lineup: lineupWith(['a']), value, untouchable: false })
    expect(aiYoung.requiredPremium).toBe(YOUNG_STARTER_PREMIUM)
    expect(aiYoung.asking).toBe(Math.round(value * (1 + YOUNG_STARTER_PREMIUM)))
    const veteran = assessRelease({ player: { id: 'a', age: 31 }, lineup: lineupWith(['a']), value })
    expect(veteran.requiredPremium).toBe(VETERAN_STARTER_PREMIUM)
    expect(veteran.asking).toBe(1_200_000)
    const prime = assessRelease({ player: { id: 'a', age: 27 }, lineup: lineupWith(['a']), value })
    expect(prime.requiredPremium).toBe(PRIME_STARTER_PREMIUM)
  })

  it('年轻主力最近很少上场时可以谈；冷板凳 3% 起步就能谈；轮换按出场时间要价', () => {
    const benchedYoung = assessRelease({ player: { id: 'a', age: 21 }, lineup: lineupWith(['a']), minutes: Array(20).fill(20), value })
    expect(benchedYoung.status).not.toBe('key')
    expect(benchedYoung.requiredPremium).not.toBeNull()
    const fringe = assessRelease({ player: { id: 'b', age: 26 }, lineup: lineupWith(['x']), minutes: Array(20).fill(0), value })
    expect(fringe.status).toBe('fringe')
    expect(fringe.requiredPremium).toBe(0.03)
    expect(releaseChance(fringe, 1_030_000)).toBe(1)
    const rotation = assessRelease({ player: { id: 'c', age: 26 }, lineup: lineupWith(['x'], ['c']), minutes: Array(20).fill(45), value })
    expect(rotation.status).toBe('rotation')
    expect(rotation.requiredPremium).toBeCloseTo(0.1 + 0.2 * 0.5, 5)
    const youngRotation = assessRelease({ player: { id: 'c', age: 20 }, lineup: lineupWith(['x'], ['c']), minutes: Array(20).fill(45), value })
    expect(youngRotation.requiredPremium).toBeCloseTo(0.1 + 0.2 * 0.5 + 0.05, 5)
  })

  it('低于要价接受度不足且随报价上升，达到要价即确定 100% 放人', () => {
    const veteran = assessRelease({ player: { id: 'a', age: 33 }, lineup: lineupWith(['a']), value })
    expect(releaseChance(veteran, 1_199_000)).toBeLessThan(1)
    const atAsking = releaseChance(veteran, 1_200_000)
    const more = releaseChance(veteran, 1_500_000)
    expect(atAsking).toBe(1)
    expect(more).toBe(1)
    expect(releaseChance(veteran, 1_000_000)).toBeLessThan(releaseChance(veteran, 1_150_000))
  })

  it('出场时间：5 场以上记录按记录算（不足 20 场用阵容估算补齐），否则按阵容角色估算', () => {
    expect(minutesShareOf(undefined, lineupWith(['a']), 'a').share).toBeGreaterThan(0.85)
    expect(minutesShareOf([90, 90], lineupWith([], []), 'a').share).toBe(0)
    expect(minutesShareOf(Array(20).fill(45), lineupWith([]), 'a').share).toBeCloseTo(0.5, 5)
    expect(minutesShareOf(Array(10).fill(90), lineupWith([]), 'a').share).toBeCloseTo(0.5, 5)
  })
})

/** 找一名肯定能买到、而且买得起的冷板凳球员：俱乐部和球员两关的概率都封顶。 */
function easyTarget(game: GameState, budget = Infinity): { teamId: string; player: Player; offer: number } {
  const candidates = game.aiTeams
    .flatMap((team) => team.players.map((player) => ({ team, player, offer: Math.ceil(playerMarketValue(player) * 1.6 / 1000) * 1000 })))
    .filter((item) => item.offer <= budget)
    .sort((a, b) => a.offer - b.offer)
  for (const { team, player, offer } of candidates) {
    const preview = previewClubSigning(game, team, player, offer, { goal: 'title', role: 'star' })
    if (preview.club.status === 'fringe' && preview.club.chance >= 0.97 && preview.player.chance >= 0.98) return { teamId: team.id, player, offer }
  }
  throw new Error('没有找到合适的球员')
}

describe('玩家向 AI 球队买人', () => {
  it('AI 双核非卖品最多保护 1 名未满 24 岁真实新星 + 1 名未满 34 岁建队基石，五星青训与 34 岁老将不占名额', () => {
    const game = createWorldGame(2103)
    const team = game.aiTeams[0]
    for (const player of team.players) {
      player.age = 26
      delete player.starKey
      player.era = 'random'
      delete player.youthOrigin
    }
    const starters = new Set(team.lineup.starters.map((s) => s.playerId))
    const [core, older, elder, graduate] = team.players.filter((p) => !starters.has(p.id) && p.positions.GK === 0)
    const [otherStar, ordinary] = team.players.filter((p) => starters.has(p.id) && p.positions.GK === 0)
    Object.assign(core, { age: 23, pa: 910, starKey: core.id, era: '2000s' })
    Object.assign(older, { age: 26, pa: 1200, starKey: older.id, era: '2000s' })
    Object.assign(elder, { age: 34, pa: 1200, starKey: elder.id, era: '2000s' })
    Object.assign(otherStar, { age: 20, pa: 890, starKey: otherStar.id, era: '2000s' })
    Object.assign(ordinary, { age: 19, pa: 1100, era: 'random' })
    graduate.age = 16
    graduate.pa = 1600
    graduate.youthOrigin = { club: team.name, enrolledAt: 0, promotedAt: 0, transferAfter: 0, aiIntake: { clubId: team.id, seasonIndex: 1, stars: 5 } }
    expect(AI_UNTOUCHABLE_LIMIT).toBe(2)
    // core 占 U24 名额（pa 910 > otherStar 890）；otherStar 是首发球星，占基石名额
    expect(aiUntouchableIds(team)).toEqual(new Set([core.id, otherStar.id]))
    const offers = aiTransferOffers(game).filter((o) => o.team.id === team.id)
    expect(new Set(offers.filter((o) => o.asking === null).map((o) => o.player.id))).toEqual(new Set([core.id, otherStar.id]))
    const answers = { goal: 'title', role: 'star' } as const
    expect(previewClubSigning(game, team, core, 99_000_000, answers)).toMatchObject({ forSale: false, asking: null })
    expect(previewClubSigning(game, team, older, 99_000_000, answers)).toMatchObject({ forSale: true, asking: expect.any(Number) })
    expect(previewClubSigning(game, team, graduate, 99_000_000, answers)).toMatchObject({ forSale: true, asking: expect.any(Number) })
    expect(signClubPlayer(game, team.id, core.id, 99_000_000, answers)).toMatchObject({
      ok: false,
      error: expect.stringContaining('未满 24 岁核心新星保护'),
    })
    expect(buyFromClub(game, team.id, core.id)).toMatchObject({ ok: false, error: expect.stringContaining('非卖品') })
    // 无未满 24 岁新星时，只保护 1 名 <34 建队基石（不锁 2 名老将）
    core.age = 27
    otherStar.age = 27
    expect(aiUntouchableIds(team)).toEqual(new Set([otherStar.id]))
    // 全部真实球星年满 34 岁时不再保护
    core.age = 34
    otherStar.age = 34
    older.age = 34
    expect(aiUntouchableIds(team).size).toBe(0)
    expect(aiTransferOffers(game).filter(o => o.team.id === team.id && o.asking === null)).toHaveLength(0)
    expect(clubSaleTerms(game, { lineup: team.lineup }, ordinary).asking).not.toBeNull()
  })

  it('非卖品和低于要价的报价直接拒绝；成交后人离开对方、钱进对方账本、不占对方买人名额', () => {
    const game = createWorldGame(2101)
    const team = game.aiTeams[0]
    const core = team.players.find(player => player.positions.GK === 0)!
    Object.assign(core, { age: 23, pa: 1500, starKey: core.id, era: '2000s' })
    expect(signClubPlayer(game, team.id, core.id, 99_000_000, { goal: 'title', role: 'star' })).toMatchObject({ ok: false, error: expect.stringContaining('非卖品') })
    economyOf(game).balance = 100_000_000
    const { teamId, player, offer } = easyTarget(game)
    expect(signClubPlayer(game, teamId, player.id, Math.floor(playerMarketValue(player) * 0.9), { goal: 'title', role: 'star' })).toMatchObject({ ok: false, error: expect.stringContaining('要价') })
    const seller = game.aiClubs![teamId]
    const sellerBefore = seller.economy.balance
    const result = signClubPlayer(game, teamId, player.id, offer, { goal: 'title', role: 'star' })
    expect(result.ok, result.error).toBe(true)
    expect(game.roster.some((item) => item.id === player.id)).toBe(true)
    expect(game.aiTeams.find((item) => item.id === teamId)!.players.some((item) => item.id === player.id)).toBe(false)
    expect(seller.economy.balance).toBe(sellerBefore + offer)
    expect(aiPeriodBuysLeft(seller, game.season.index)).toBe(AI_SEASON_BUY_LIMIT)
    expect(aiBuysLeft(seller, game.season.index)).toBe(AI_DAILY_BUY_LIMIT)
  })

  it('AI 阵容底线降至 22 人（建队目标仍为 25 人），触底时纯现金拒放但允许 1 换 1 互换谈判成交', () => {
    expect(AI_MIN_SQUAD).toBe(22)
    expect(AI_TARGET_SQUAD).toBe(25)
    expect(AI_DEPTH_TARGET).toBe(25)
    expect(MIN_SQUAD).toBe(18)
    const game = createWorldGame(2102)
    economyOf(game).balance = 100_000_000
    const { teamId, player, offer } = easyTarget(game)
    const team = game.aiTeams.find((item) => item.id === teamId)!
    // 保留合法首发 + 2 名门将，凑满正好 AI_MIN_SQUAD（22）人
    const starterSet = new Set(team.lineup.starters.map((s) => s.playerId))
    const gks = team.players.filter((item) => item.positions.GK > 0)
    const kept: Player[] = []
    for (const p of [player, ...team.players.filter((item) => starterSet.has(item.id)), ...gks, ...team.players]) {
      if (kept.length >= AI_MIN_SQUAD) break
      if (!kept.some((x) => x.id === p.id)) kept.push(p)
    }
    team.players = kept
    refreshAILineups(game.aiTeams)
    expect(signClubPlayer(game, teamId, player.id, offer, { goal: 'title', role: 'star' })).toMatchObject({ ok: false, error: expect.stringContaining('不再放人') })
    const listed = aiTransferOffers(game).find((o) => o.team.id === teamId && o.player.id === player.id)!
    expect(listed.blocked).toContain('不再放人')
    expect(listed.swapOnly).toBe(true)
    expect(enquireClubTransfer(game, team, player).swapOnly).toBe(true)

    // 纯现金阶段 1 谈判被拒；附带同位置我方球员互换后可进入阶段 2 并完成成交，对方维持 22 人合法阵容
    const pureCash = submitClubNegotiationRound({ game, team, player, offer: { upfront: Math.max(offer, listed.asking!) } })
    expect(pureCash.ok).toBe(false)
    expect(pureCash.error).toContain('不再放人')

    const targetPos = primaryPosition(player)
    // 确保我方有可离队的同位置非首发球员（且离队后 ≥ 18 人）
    const extraSwap = structuredClone(player)
    extraSwap.id = 'human-swap-same-pos'
    extraSwap.name = '同位互换球员'
    extraSwap.enName = 'Swap Fit'
    delete extraSwap.loan
    delete extraSwap.youthOrigin
    game.roster.push(extraSwap)
    expect(primaryPosition(extraSwap)).toBe(targetPos)

    const withSwap = submitClubNegotiationRound({
      game,
      team,
      player,
      offer: { upfront: Math.max(offer, listed.asking!), swapPlayerIds: [extraSwap.id] },
    })
    expect(withSwap.ok, withSwap.error).toBe(true)
    expect(withSwap.session?.stage).toBe('player')
    const agreed = submitPlayerContractStage({
      game,
      team,
      player,
      session: withSwap.session!,
      answers: { goal: 'title', role: 'star', wage: 50_000, signingFee: 500_000, years: 3 },
    })
    expect(agreed.ok, agreed.error).toBe(true)
    expect(team.players.length).toBe(AI_MIN_SQUAD)
    expect(team.players.some((p) => p.id === extraSwap.id)).toBe(true)
    expect(game.roster.some((p) => p.id === player.id)).toBe(true)
    expect(validateLineup(team.players, team.lineup).valid).toBe(true)
  })

  it('卖一补一紧急补员：AI 当日买满 3 人后卖给玩家 1 人可免占额度立刻质量优先补签高 CA 球星，且单日限售 2 名主力与阶梯溢价生效', () => {
    const game = createWorldGame(2104)
    game.season.index = 5
    if (game.world) game.world.seasonIndex = 5
    game.season.round = 6
    economyOf(game).balance = 200_000_000
    const { teamId, player, offer } = easyTarget(game)
    const team = game.aiTeams.find((item) => item.id === teamId)!
    const seller = game.aiClubs![teamId]!
    const now = Date.UTC(2026, 10, 30, 10)
    const buyDay = aiBuyDayOf(now, game.world?.clockShift ?? game.season.clockShift ?? 0)

    // 1. 卖一补一 + 质量优先：当日普通 3 人额度已用尽
    const worldClub = game.world!.clubs.find((c) => c.id === team.id)!
    team.tier = 'champions'
    worldClub.tier = 'champions'
    seller.economy.balance = 120_000_000
    seller.transfers = { season: 5, bought: 3, half: 1, halfBought: 3, day: buyDay, dayBought: AI_DAILY_BUY_LIMIT }
    expect(aiBuysLeft(seller, 5, 0, { round: 6, day: buyDay })).toBe(0)
    // 让卖方卖完后人数 < 25
    const starterIds = new Set(team.lineup.starters.map((s) => s.playerId))
    const kept: Player[] = []
    for (const p of [player, ...team.players.filter((x) => starterIds.has(x.id)), ...team.players.filter((x) => x.positions.GK > 0), ...team.players]) {
      if (kept.length >= 24) break
      if (!kept.some((x) => x.id === p.id)) kept.push(p)
    }
    team.players = kept
    refreshAILineups(game.aiTeams)
    const saleOffer = Math.max(offer, clubSaleTerms(game, team, player).asking ?? offer)
    const soldRes = signClubPlayer(game, teamId, player.id, saleOffer, { goal: 'title', role: 'star' })
    expect(soldRes.ok, soldRes.error).toBe(true)
    expect(aiSaleReplacementCreditsOf(seller, 5)).toBe(1)

    // 自由市场放 1 名便宜低 CA 随机人 + 1 名更高 CA 真实球星（同位置）
    const isGk = player.positions.GK > 0
    const cheapRandom = structuredClone(player)
    cheapRandom.id = 'free-cheap-random'
    cheapRandom.name = '廉价随机人'
    cheapRandom.starKey = undefined
    cheapRandom.era = 'random'
    cheapRandom.releasedToMarket = true
    delete cheapRandom.contract
    for (const key of Object.keys(cheapRandom.attrs) as (keyof Player['attrs'])[]) {
      cheapRandom.attrs[key] = attrStorage(key, 38, isGk)
      cheapRandom.baseAttrs![key] = cheapRandom.attrs[key]
    }
    const highStar = structuredClone(player)
    highStar.id = 'free-quality-star'
    highStar.name = '高质量球星'
    highStar.starKey = 'free-quality-star-key'
    highStar.era = '2010s'
    highStar.age = 25
    highStar.releasedToMarket = true
    delete highStar.contract
    for (const key of Object.keys(highStar.attrs) as (keyof Player['attrs'])[]) {
      highStar.attrs[key] = attrStorage(key, 52, isGk)
      highStar.baseAttrs![key] = highStar.attrs[key]
    }
    game.aiTeams = [team]
    game.freeStars = [cheapRandom, highStar]
    const signedCount = aiSignFreeAgents(game, 6, now)
    expect(signedCount).toBe(1)
    expect(team.players.some((p) => p.id === highStar.id)).toBe(true)
    expect(team.players.some((p) => p.id === cheapRandom.id)).toBe(false)
    // 消耗卖一补一名额后不透支次日普通名额
    expect(aiSaleReplacementCreditsOf(seller, 5)).toBe(0)
    expect(seller.transfers.dayBought).toBe(AI_DAILY_BUY_LIMIT)
    expect(seller.transfers.bought).toBe(3)

    // 2. 防挖空：主力阶梯溢价（+15% / +30% / 上限 +45%）与单日限售 2 名主力（轮换不受影响）
    const starterTarget = team.players.find((p) => team.lineup.starters.some((s) => s.playerId === p.id) && p.positions.GK === 0)!
    starterTarget.age = 27
    const fringeTarget = team.players.find((p) => !team.lineup.starters.some((s) => s.playerId === p.id) && !team.lineup.bench.includes(p.id))!
    const baseStarter = assessRelease({ player: starterTarget, lineup: team.lineup, value: 1_000_000, untouchable: false })
    const afterOne = assessRelease({ player: starterTarget, lineup: team.lineup, value: 1_000_000, untouchable: false, starterOutflowSeason: 1, starterOutflowDay: 1 })
    expect(afterOne.requiredPremium!).toBeCloseTo(baseStarter.requiredPremium! + AI_STARTER_OUTFLOW_STEP_PREMIUM, 6)
    const cappedSeason = assessRelease({ player: starterTarget, lineup: team.lineup, value: 1_000_000, untouchable: false, starterOutflowSeason: 5, starterOutflowDay: 1 })
    expect(cappedSeason.requiredPremium!).toBeCloseTo(baseStarter.requiredPremium! + AI_STARTER_OUTFLOW_MAX_PREMIUM, 6)
    const dayBlocked = assessRelease({ player: starterTarget, lineup: team.lineup, value: 1_000_000, untouchable: false, starterOutflowSeason: 2, starterOutflowDay: AI_DAILY_STARTER_SALE_LIMIT })
    expect(dayBlocked.requiredPremium).toBeNull()
    expect(dayBlocked.reasons.some((r) => r.includes('单日主力限售'))).toBe(true)
    // 同日轮换/冷板凳照常可谈，次日主力自动恢复谈判
    const fringeOpen = assessRelease({ player: fringeTarget, lineup: team.lineup, value: 1_000_000, untouchable: false, starterOutflowSeason: 2, starterOutflowDay: AI_DAILY_STARTER_SALE_LIMIT })
    expect(fringeOpen.requiredPremium).not.toBeNull()
    recordAIStarterSale(seller, 5, buyDay)
    recordAIStarterSale(seller, 5, buyDay)
    const nextDayStarter = assessRelease({ player: starterTarget, lineup: team.lineup, value: 1_000_000, untouchable: false, starterOutflowSeason: 2, starterOutflowDay: 0 })
    expect(nextDayStarter.requiredPremium!).toBeCloseTo(baseStarter.requiredPremium! + 2 * AI_STARTER_OUTFLOW_STEP_PREMIUM, 6)

    // 3. 顶级/一级队在两套阵容齐全且无位置囤积失衡时，裁冗员阈值提高到 28 人（27 人不再主动削到 26 人）
    const freshGame = createWorldGame(2105)
    const fullDepthTeam = freshGame.aiTeams.find((t) =>
      analyzeAIDepth(t).missing === 0
      && analyzeAINaturalDepth(t).missing === 0
      && analyzeAIPositionBalance(t, 5).shortBuckets.length === 0,
    )!
    const fullDepthState = freshGame.aiClubs![fullDepthTeam.id]!
    const fullDepthClub = freshGame.world!.clubs.find((c) => c.id === fullDepthTeam.id)!
    fullDepthClub.tier = 'champions'
    while (fullDepthTeam.players.length < AI_SQUAD_LIMIT - 2) {
      const filler = structuredClone(cheapRandom)
      filler.id = `pad-filler-${fullDepthTeam.players.length}`
      fullDepthTeam.players.push(filler)
    }
    expect(analyzeAIDepth(fullDepthTeam).missing).toBe(0)
    expect(fullDepthTeam.players.length).toBe(27)
    expect(releaseDepthSurplus(fullDepthTeam, fullDepthState, fullDepthClub, [], 5, 7)).toBeUndefined()
    const filler28 = structuredClone(cheapRandom)
    filler28.id = 'pad-filler-28'
    fullDepthTeam.players.push(filler28)
    expect(fullDepthTeam.players.length).toBe(28)
    expect(releaseDepthSurplus(fullDepthTeam, fullDepthState, fullDepthClub, [], 5, 8)).toBeDefined()
  })
})

describe('AI 每赛季的买人名额（S1–S3 每队 5 人，S4 10 人，S5 起半程 10 人/全季 20 人 + 每天最多 3 人）', () => {
  it('名额用完后不再出价，也不再签自由球员', () => {
    const game = createWorldGame(2201)
    const club = localMarketClubs(game)[0]
    for (let index = 0; index < AI_SEASON_BUY_LIMIT; index++) noteAIBuy(club.state, game.season.index)
    expect(aiBuysLeft(club.state, game.season.index)).toBe(0)
    expect(aiPeriodBuysLeft(club.state, game.season.index)).toBe(0)
    // 换赛季周期名额重置；若进入次日，每日名额也同步恢复
    expect(aiPeriodBuysLeft(club.state, game.season.index + 1)).toBe(AI_SEASON_BUY_LIMIT)
    expect(aiBuysLeft(club.state, game.season.index + 1, 0, { day: aiBuyDayOf() + 1 })).toBe(AI_DAILY_BUY_LIMIT)
    const player = game.freeStars[0]
    club.state.economy.balance = 100_000_000
    expect(aiBidFor({ state: club.state, tier: club.tier, player, squad: [], value: playerValue(player), minimum: playerValue(player), buysLeft: 0 })).toBeNull()
    for (const state of Object.values(game.aiClubs!)) for (let index = 0; index < AI_SEASON_BUY_LIMIT; index++) noteAIBuy(state, game.season.index)
    const before = game.freeStars.length
    for (let round = 1; round <= 10; round++) aiSignFreeAgents(game, round)
    expect(game.freeStars.length).toBe(before)
  })

  it('按赛季与半程的限额：S1–S3 每队 5 人，S4 每队 10 人，S5 起半程 10 人/全季 20 人', () => {
    expect(aiSeasonBuyLimit(1)).toBe(AI_SEASON_BUY_LIMIT)
    expect(aiSeasonBuyLimit(2)).toBe(AI_SEASON_BUY_LIMIT)
    expect(aiSeasonBuyLimit(3)).toBe(AI_SEASON_BUY_LIMIT)
    expect(aiSeasonBuyLimit(4)).toBe(AI_SEASON_BUY_LIMIT_EXPANDED)
    expect(aiSeasonBuyLimit(5, 1)).toBe(AI_HALF_SEASON_BUY_LIMIT)
    expect(aiSeasonBuyLimit(5, AI_SECOND_HALF_START_ROUND - 1)).toBe(AI_HALF_SEASON_BUY_LIMIT)
    expect(aiSeasonBuyLimit(5, AI_SECOND_HALF_START_ROUND)).toBe(AI_HALF_SEASON_TOTAL_LIMIT)
    expect(aiSeasonBuyLimit(5)).toBe(AI_HALF_SEASON_TOTAL_LIMIT)
    expect(aiSeasonBuyLimit(12)).toBe(AI_HALF_SEASON_TOTAL_LIMIT)

    const game = createWorldGame(2202)
    const club = localMarketClubs(game)[0]
    const d0 = aiBuyDayOf()
    // S3：仍是 5 人，用满后不再有名额。
    expect(aiPeriodBuysLeft(club.state, 3)).toBe(AI_SEASON_BUY_LIMIT)
    for (let index = 0; index < AI_SEASON_BUY_LIMIT; index++) noteAIBuy(club.state, 3, { day: d0 + Math.floor(index / AI_DAILY_BUY_LIMIT) })
    expect(aiPeriodBuysLeft(club.state, 3)).toBe(0)
    // 换到 S4：按 10 人的新限额重新计算，在途（pending）一并占位。
    expect(aiPeriodBuysLeft(club.state, 4)).toBe(AI_SEASON_BUY_LIMIT_EXPANDED)
    for (let index = 0; index < AI_SEASON_BUY_LIMIT; index++) noteAIBuy(club.state, 4, { day: d0 + 10 + Math.floor(index / AI_DAILY_BUY_LIMIT) })
    expect(aiPeriodBuysLeft(club.state, 4)).toBe(AI_SEASON_BUY_LIMIT_EXPANDED - AI_SEASON_BUY_LIMIT)
    expect(aiPeriodBuysLeft(club.state, 4, 2)).toBe(AI_SEASON_BUY_LIMIT_EXPANDED - AI_SEASON_BUY_LIMIT - 2)
    for (let index = 0; index < AI_SEASON_BUY_LIMIT_EXPANDED - AI_SEASON_BUY_LIMIT; index++) noteAIBuy(club.state, 4, { day: d0 + 20 + Math.floor(index / AI_DAILY_BUY_LIMIT) })
    expect(aiPeriodBuysLeft(club.state, 4)).toBe(0)

    // 换到 S5：上半程（1-19 轮）最多 10 人，进入下半程（20 轮起）再开放 10 人、全季最多 20 人。
    expect(aiPeriodBuysLeft(club.state, AI_HALF_SEASON_BUY_LIMIT_SEASON, 0, 1)).toBe(AI_HALF_SEASON_BUY_LIMIT)
    for (let index = 0; index < AI_HALF_SEASON_BUY_LIMIT; index++) {
      noteAIBuy(club.state, AI_HALF_SEASON_BUY_LIMIT_SEASON, { round: 1 + index, day: d0 + 30 + Math.floor(index / AI_DAILY_BUY_LIMIT) })
    }
    expect(aiPeriodBuysLeft(club.state, AI_HALF_SEASON_BUY_LIMIT_SEASON, 0, AI_SECOND_HALF_START_ROUND - 1)).toBe(0)
    expect(aiBuysLeft(club.state, AI_HALF_SEASON_BUY_LIMIT_SEASON, 0, { round: AI_SECOND_HALF_START_ROUND - 1, day: d0 + 40 })).toBe(0)
    expect(aiPeriodBuysLeft(club.state, AI_HALF_SEASON_BUY_LIMIT_SEASON, 0, AI_SECOND_HALF_START_ROUND)).toBe(AI_HALF_SEASON_BUY_LIMIT)
    for (let index = 0; index < AI_HALF_SEASON_BUY_LIMIT; index++) {
      noteAIBuy(club.state, AI_HALF_SEASON_BUY_LIMIT_SEASON, { round: AI_SECOND_HALF_START_ROUND + index, day: d0 + 50 + Math.floor(index / AI_DAILY_BUY_LIMIT) })
    }
    expect(aiPeriodBuysLeft(club.state, AI_HALF_SEASON_BUY_LIMIT_SEASON, 0, 38)).toBe(0)
    expect(club.state.transfers?.bought).toBe(AI_HALF_SEASON_TOTAL_LIMIT)

    // S5 上半程没买满 10 个时，下半程仍最多只能买 10 个（不结转超额）。
    const partial = createWorldGame(2205)
    const partialClub = localMarketClubs(partial)[0]
    for (let index = 0; index < 4; index++) noteAIBuy(partialClub.state, 5, { round: 5, day: d0 + Math.floor(index / AI_DAILY_BUY_LIMIT) })
    expect(aiPeriodBuysLeft(partialClub.state, 5, 0, 19)).toBe(6)
    expect(aiPeriodBuysLeft(partialClub.state, 5, 0, 20)).toBe(AI_HALF_SEASON_BUY_LIMIT)
  })

  it('AI 每天最多买 3 人（按 22:30 刷新日重置）；玩家接受 AI 报价若当日名额已满仍可成交，并扣减明日与总名额', () => {
    const before2230 = Date.UTC(2026, 11, 8, 14, 29, 0) // 北京时间 22:29
    const at2230 = Date.UTC(2026, 11, 8, 14, 30, 0)    // 北京时间 22:30
    const nextDayAfter2230 = at2230 + DAY_MS
    const game = createWorldGame(2204)
    game.season.index = 5
    const club = localMarketClubs(game)[0]
    for (let i = 0; i < AI_DAILY_BUY_LIMIT; i++) {
      noteAIBuy(club.state, 5, { round: 10, day: aiBuyDayOf(before2230) })
    }
    expect(aiDailyBuysLeft(club.state, 0, aiBuyDayOf(before2230), 5)).toBe(0)
    expect(aiBuysLeft(club.state, 5, 0, { round: 10, day: aiBuyDayOf(before2230) })).toBe(0)
    expect(aiPeriodBuysLeft(club.state, 5, 0, 10)).toBe(AI_HALF_SEASON_BUY_LIMIT - AI_DAILY_BUY_LIMIT)
    // 仅受每日 3 人限制时，设施留底仍按剩余半程名额保护转会预算。
    expect(aiUpgradeFloor(club.state, 'champions', 5, 22, 10)).toBeGreaterThan(aiUpgradeFloor({ transfers: { season: 5, bought: 10, half: 1, halfBought: 10 } }, 'champions', 5, 22, 10))
    // 到达 22:30 后进入下一个交易日，当日买人名额恢复 3 人。
    expect(aiBuysLeft(club.state, 5, 0, { round: 10, day: aiBuyDayOf(at2230) })).toBe(AI_DAILY_BUY_LIMIT)

    // 当日 AI 已买满 3 人但半程仍有名额：玩家接受报价仍可成交，同时总/半程名额减 1、明日每日名额减 1。
    const starters = new Set(game.lineup.starters.map((s) => s.playerId))
    const [offerPlayer1, offerPlayer2] = game.roster.filter((p) => !starters.has(p.id) && p.positions.GK === 0)
    club.state.economy.balance = 50_000_000
    game.transferOffers = [
      {
        id: 'daily-limit-offer-1', clubId: club.id, clubName: club.name, tier: club.tier,
        targetPosition: 'CB',
        playerId: offerPlayer1.id, playerName: offerPlayer1.name, amount: 1_000_000, value: 1_000_000,
        createdAt: before2230, expiresAt: before2230 + DAY_MS * 2, status: 'pending',
      },
      {
        id: 'daily-limit-offer-2', clubId: club.id, clubName: club.name, tier: club.tier,
        targetPosition: 'CMF',
        playerId: offerPlayer2.id, playerName: offerPlayer2.name, amount: 1_000_000, value: 1_000_000,
        createdAt: before2230, expiresAt: before2230 + DAY_MS * 2, status: 'pending',
      },
    ]
    expect(expireOffers(game, before2230 + 1000, { clubs: [club], season: 5, round: 10 })).toBe(false)
    const acceptedOverDaily1 = respondToOffer(game, 'daily-limit-offer-1', true, before2230 + 1000, club, 5, false, 10)
    expect(acceptedOverDaily1.ok, acceptedOverDaily1.error).toBe(true)
    expect(aiPeriodBuysLeft(club.state, 5, 0, 10)).toBe(AI_HALF_SEASON_BUY_LIMIT - AI_DAILY_BUY_LIMIT - 1)
    expect(aiDailyBuysLeft(club.state, 0, aiBuyDayOf(before2230), 5)).toBe(0)
    expect(aiDailyBuysLeft(club.state, 0, aiBuyDayOf(at2230), 5)).toBe(AI_DAILY_BUY_LIMIT - 1)
    expect(aiBuysLeft(club.state, 5, 0, { round: 10, day: aiBuyDayOf(at2230) })).toBe(AI_DAILY_BUY_LIMIT - 1)

    // 同日再接受第 2 份（非同位置）报价：明日继续少 1 个名额（3 -> 1），且次日正常买完剩余 1 个后，后天恢复 3 人。
    const acceptedOverDaily2 = respondToOffer(game, 'daily-limit-offer-2', true, before2230 + 2000, club, 5, false, 10)
    expect(acceptedOverDaily2.ok, acceptedOverDaily2.error).toBe(true)
    expect(aiPeriodBuysLeft(club.state, 5, 0, 10)).toBe(AI_HALF_SEASON_BUY_LIMIT - AI_DAILY_BUY_LIMIT - 2)
    expect(aiDailyBuysLeft(club.state, 0, aiBuyDayOf(at2230), 5)).toBe(AI_DAILY_BUY_LIMIT - 2)
    noteAIBuy(club.state, 5, { round: 10, day: aiBuyDayOf(at2230) })
    expect(aiBuysLeft(club.state, 5, 0, { round: 10, day: aiBuyDayOf(at2230) })).toBe(0)
    expect(aiBuysLeft(club.state, 5, 0, { round: 10, day: aiBuyDayOf(nextDayAfter2230) })).toBe(AI_DAILY_BUY_LIMIT)

    // S5 上半程买满 10 人后，待处理报价自动撤回（不跨半程继续挂着）。
    const h1FullClub = localMarketClubs(game)[1]
    for (let i = 0; i < AI_HALF_SEASON_BUY_LIMIT; i++) {
      noteAIBuy(h1FullClub.state, 5, { round: 10, day: aiBuyDayOf(before2230) + 10 + Math.floor(i / AI_DAILY_BUY_LIMIT) })
    }
    game.transferOffers = [{
      id: 'h1-full-offer', clubId: h1FullClub.id, clubName: h1FullClub.name, tier: h1FullClub.tier,
      playerId: game.roster[0]!.id, playerName: game.roster[0]!.name, amount: 1_000_000, value: 1_000_000,
      createdAt: before2230, expiresAt: before2230 + DAY_MS * 2, status: 'pending',
    }]
    expect(expireOffers(game, before2230 + 1000, { clubs: [h1FullClub], season: 5, round: 19 })).toBe(true)
    expect(game.transferOffers[0]).toMatchObject({ status: 'withdrawn', note: expect.stringContaining('买人名额已用完') })
  })

  it('S4 的 10 人名额贯穿签自由球员与设施留底：用满 10 人才停', () => {
    const game = createWorldGame(2203)
    game.season.index = 4
    const club = localMarketClubs(game)[0]
    // 设施留底与名额联动（用 upgradeFloor > 1 的顶级联赛档位验证）：
    // S4 买了 5 人（旧限额用满）时仍有名额，设施升级继续给转会留足预算；买满 10 人才回落。
    const floorWithQuota = aiUpgradeFloor({ transfers: { season: 4, bought: AI_SEASON_BUY_LIMIT } }, 'champions', 4, 18)
    const floorSpent = aiUpgradeFloor({ transfers: { season: 4, bought: AI_SEASON_BUY_LIMIT_EXPANDED } }, 'champions', 4, 18)
    expect(floorWithQuota).toBeGreaterThan(floorSpent)
    expect(aiUpgradeFloor({ transfers: { season: 4, bought: AI_SEASON_BUY_LIMIT_EXPANDED - 1 } }, 'champions', 4, 18)).toBe(floorWithQuota)
    // 全服用满 10 人后不再签自由球员。
    for (const state of Object.values(game.aiClubs!)) for (let index = 0; index < AI_SEASON_BUY_LIMIT_EXPANDED; index++) noteAIBuy(state, 4)
    const before = game.freeStars.length
    for (let round = 1; round <= 10; round++) aiSignFreeAgents(game, round)
    expect(game.freeStars.length).toBe(before)
    expect(Object.values(game.aiClubs!).every((state) => (state.transfers?.bought ?? 0) <= AI_SEASON_BUY_LIMIT_EXPANDED)).toBe(true)
  })
})

describe('AI 买进来的球员排进首发', () => {
  const bestFreeStar = (game: GameState): Player => [...game.freeStars].sort((a, b) => playerMarketValue(b) - playerMarketValue(a))[0]

  it('签下球星后直接进首发、算主力，主力的身价不再低于冷板凳', () => {
    const game = createWorldGame(2101)
    const buyer = localMarketClubs(game)[0]
    const star = bestFreeStar(game)
    game.freeStars = game.freeStars.filter((player) => player.id !== star.id)
    joinAIClub(buyer, star, 1, game.season.index)
    expect(validateLineup(buyer.team.players, buyer.team.lineup).valid).toBe(true)
    expect(buyer.team.lineup.starters.some((starter) => starter.playerId === star.id)).toBe(true)
    const rows = aiTransferOffers(game).filter((row) => row.team.id === buyer.team.id)
    expect(rows.find((row) => row.player.id === star.id)!.terms.status).toBe('key')
    const average = (status: string) => {
      const picked = rows.filter((row) => row.terms.status === status)
      return picked.reduce((sum, row) => sum + row.terms.value, 0) / Math.max(1, picked.length)
    }
    expect(average('key')).toBeGreaterThan(average('fringe'))
  })

  it('旧存档里买进来却坐在名单外的球员，重排一次就进首发；再排没有变化', () => {
    const game = createWorldGame(2102)
    const team = game.aiTeams[0]
    const star = bestFreeStar(game)
    // 旧逻辑：只把人加进名单，阵容仍合法所以没动。
    team.players = [...team.players, star]
    expect(team.lineup.starters.some((starter) => starter.playerId === star.id)).toBe(false)
    expect(clubSaleTerms(game, team, star).status).toBe('fringe')
    expect(refreshAILineups([team])).toBe(true)
    expect(team.lineup.starters.some((starter) => starter.playerId === star.id)).toBe(true)
    expect(clubSaleTerms(game, team, star).status).toBe('key')
    expect(refreshAILineups([team])).toBe(false)
  })
})

/** 让一家 AI 缺前锋、钱很多：它就会去别的 AI 球队挖前锋。 */
function hungryClubs(seed: number): { game: GameState; clubs: MarketClub[]; buyer: MarketClub } {
  const game = createWorldGame(seed)
  const clubs = localMarketClubs(game)
  const buyer = clubs[0]
  buyer.team.players = buyer.team.players.filter((player) => !(player.positions.ST >= 70))
  buyer.state.economy.balance = 200_000_000
  // 新补位门槛是基础 CA 220；把可挖的前锋提到门槛以上，专门验证挖人规则本身。
  for (const club of clubs) if (club.id !== buyer.id) for (const player of club.team.players) {
    if (player.positions.ST < 70) continue
    for (const key of Object.keys(player.attrs) as (keyof Player['attrs'])[]) {
      player.attrs[key] = Math.min(120 * 15, player.attrs[key] * 1.6)
      if (player.baseAttrs) player.baseAttrs[key] = player.attrs[key]
    }
  }
  return { game, clubs, buyer }
}

describe('AI 之间挖人', () => {
  it('按需向其他 AI 球队报价，卖方按放人规则放人；买方占名额、付钱，卖方收钱', () => {
    const { game, clubs, buyer } = hungryClubs(2301)
    const balances = new Map(clubs.map((club) => [club.id, club.state.economy.balance]))
    const all: ReturnType<typeof aiPoachRound> = []
    for (let round = 1; round <= 60 && !all.some((move) => move.buyerId === buyer.id); round++) {
      all.push(...aiPoachRound({ clubs, season: game.season.index, round, seed: game.seed, appearances: game.appearances, maxMoves: 3 }))
    }
    const move = all.find((item) => item.buyerId === buyer.id)
    expect(move).toBeDefined()
    expect(buyer.team.players.some((player) => player.id === move!.playerId)).toBe(true)
    const seller = clubs.find((club) => club.id === move!.sellerId)!
    expect(seller.team.players.some((player) => player.id === move!.playerId)).toBe(false)
    // 账本对得上：每家 = 原来的钱 + 卖人实收（扣 8% 团结税）− 买人支出
    for (const club of clubs) {
      const received = all.filter((item) => item.sellerId === club.id).reduce((sum, item) => sum + applySolidarityTax(item.amount).net, 0)
      const paid = all.filter((item) => item.buyerId === club.id).reduce((sum, item) => sum + item.amount, 0)
      expect(club.state.economy.balance, club.name).toBe(balances.get(club.id)! + received - paid)
    }
    expect(all.every((item) => (item.taxBurned ?? 0) === applySolidarityTax(item.amount).tax)).toBe(true)
    expect(aiBuysLeft(buyer.state, game.season.index)).toBeLessThan(AI_SEASON_BUY_LIMIT)
  })

  it('低级别 AI 可以向高级别 AI 球队挖人，卖方保护规则继续生效', () => {
    const { game, clubs, buyer } = hungryClubs(2303)
    const seller = clubs.find((club) => club.id !== buyer.id)!
    seller.tier = 'champions'
    buyer.tier = 'division2'
    const all: ReturnType<typeof aiPoachRound> = []
    for (let round = 1; round <= 60 && !all.some((move) => move.buyerId === buyer.id); round++) {
      all.push(...aiPoachRound({ clubs: [buyer, seller], season: game.season.index, round, seed: game.seed, appearances: game.appearances, maxMoves: 3 }))
    }
    const move = all.find((item) => item.buyerId === buyer.id)
    expect(move).toBeDefined()
    expect(move!.sellerId).toBe(seller.id)
    expect(buyer.team.players.some((player) => player.id === move!.playerId)).toBe(true)
  })

  it('不论挖多少轮，每家 AI 一个赛季最多买进 5 人', () => {
    const { game, clubs } = hungryClubs(2302)
    for (const club of clubs) club.state.economy.balance = 500_000_000
    for (let round = 1; round <= 200; round++) aiPoachRound({ clubs, season: game.season.index, round, seed: game.seed, maxMoves: 5 })
    for (const club of clubs) expect(aiBuysLeft(club.state, game.season.index)).toBeGreaterThanOrEqual(0)
    for (const club of clubs) expect(club.state.transfers?.bought ?? 0).toBeLessThanOrEqual(AI_SEASON_BUY_LIMIT)
  })
})

/** 一直推轮次直到 AI 给玩家报价（只在转会窗口里）。 */
function firstOffer(game: GameState, clubs: MarketClub[], now: number) {
  economyOf(game)
  for (const club of clubs) club.state.economy.balance = 300_000_000
  for (let round = 1; round <= 200; round++) {
    const offer = generateAIOffers({ game, clubs, season: game.season.index, round, now, seed: game.seed })
    if (offer) return offer
  }
  throw new Error('没有收到报价')
}

describe('联机未回复报价与离线暂停', () => {
  it('连续离线满 24 小时暂停新一轮报价，重新上线立即恢复；边界按现实时间计算', () => {
    const createdAt = 1_000_000
    const now = createdAt + AI_OFFER_OFFLINE_PAUSE_MS
    expect(aiOffersPausedForOffline(true, undefined, createdAt, now - AI_OFFER_OFFLINE_PAUSE_MS * 10)).toBe(false)
    expect(aiOffersPausedForOffline(false, createdAt + 1000, createdAt, now - 1)).toBe(false)
    expect(aiOffersPausedForOffline(false, createdAt + 1000, createdAt, now + 1000)).toBe(true)
    // 没有 lastOnlineAt 时按 createdAt 兜底。
    expect(aiOffersPausedForOffline(false, undefined, createdAt, now)).toBe(true)
    expect(aiOffersPausedForOffline(false, undefined, createdAt, now - 1)).toBe(false)
  })
})

describe('AI 给玩家报价', () => {
  it('接受：球员去对方，钱到账，对方占一个买人名额；同一名球员的其他报价撤回', () => {
    const game = createWorldGame(2401)
    const clubs = localMarketClubs(game)
    const now = Date.now()
    const offer = firstOffer(game, clubs, now)
    expect(offer.expiresAt - offer.createdAt).toBe(24 * 3600_000)
    const buyer = clubs.find((club) => club.id === offer.clubId)!
    const balance = economyOf(game).balance
    const result = respondToOffer(game, offer.id, true, now + 1000, buyer, game.season.index)
    expect(result.ok, result.error).toBe(true)
    expect(game.roster.some((player) => player.id === offer.playerId)).toBe(false)
    expect(buyer.team.players.some((player) => player.id === offer.playerId)).toBe(true)
    expect(economyOf(game).balance).toBe(balance + applySolidarityTax(offer.amount).net)
    expect(aiPeriodBuysLeft(buyer.state, game.season.index)).toBe(AI_SEASON_BUY_LIMIT - 1)
    expect(aiBuysLeft(buyer.state, game.season.index)).toBe(AI_DAILY_BUY_LIMIT - 1)
    expect(respondToOffer(game, offer.id, true, now + 2000, buyer, game.season.index).ok).toBe(false)
  })

  it('两笔已发出且合计付得起的报价，接受第一笔时不按剩余资金 65% 误拒', () => {
    const game = createWorldGame(2406)
    const buyer = localMarketClubs(game)[0]
    const now = Date.now()
    buyer.state.economy.balance = 10_000_000
    const starters = new Set(game.lineup.starters.map((starter) => starter.playerId))
    const [first, second] = game.roster.filter((player) => !starters.has(player.id))
    const offer = (id: string, player: typeof first, amount: number) => ({
      id, clubId: buyer.id, clubName: buyer.name, tier: buyer.tier,
      playerId: player.id, playerName: player.name, amount, value: amount,
      createdAt: now, expiresAt: now + 3600_000, status: 'pending' as const,
    })
    game.transferOffers = [offer('o-big', first, 6_000_000), offer('o-small', second, 2_000_000)]
    const big = respondToOffer(game, 'o-big', true, now + 1, buyer, game.season.index)
    expect(big.ok, big.error).toBe(true)
    const small = respondToOffer(game, 'o-small', true, now + 2, buyer, game.season.index)
    expect(small.ok, small.error).toBe(true)
    expect(buyer.state.economy.balance).toBe(2_000_000)
  })

  it('拒绝超高价报价：仅短暂不满 4 小时且保留 50% 精力恢复；主力不受 1.6 倍普通溢价影响', () => {
    const game = createWorldGame(2402)
    const clubs = localMarketClubs(game)
    const now = Date.now()
    const offer = firstOffer(game, clubs, now)
    const player = game.roster.find((item) => item.id === offer.playerId)!
    const isStarter = game.lineup.starters.some((s) => s.playerId === player.id)

    // 主力面对 1.6 倍普通溢价不算超高价（仅 ≥1.8 倍触发）
    if (isStarter) {
      offer.amount = Math.ceil(offer.value * HIGH_OFFER_RATIO)
      expect(isHighOffer(offer, game)).toBe(false)
      offer.amount = Math.ceil(offer.value * STARTER_HIGH_OFFER_RATIO)
      expect(isHighOffer(offer, game)).toBe(true)
    } else {
      offer.amount = Math.ceil(offer.value * HIGH_OFFER_RATIO)
      expect(isHighOffer(offer, game)).toBe(true)
    }

    const result = respondToOffer(game, offer.id, false, now, clubs.find((club) => club.id === offer.clubId), game.season.index)
    expect(result).toMatchObject({ ok: true, officeDialog: true, unhappy: false })
    expect(resolveOfferOfficeDialog(game, 'hard-reject', undefined, now)).toMatchObject({ ok: true, unhappy: true })
    expect(UNHAPPY_HOURS).toBe(4)
    expect(UNHAPPY_ENERGY_RATE).toBe(0.5)
    expect(player.unhappy?.until).toBe(now + UNHAPPY_MS)
    player.energy = 0
    player.energyAt = now
    settleEnergy(player, now + GAME_DAY_MS)
    expect(player.energy).toBeCloseTo(50 * UNHAPPY_ENERGY_RATE, 5)
    // 4 小时（2 个游戏日）结束后立刻恢复正常速度
    settleEnergy(player, now + UNHAPPY_MS + GAME_DAY_MS)
    expect(player.unhappy).toBeUndefined()
    expect(player.energy).toBeGreaterThan(70)

    const calm = firstOffer(game, clubs, now)
    calm.amount = Math.floor(calm.value * 1.1)
    const other = game.roster.find((item) => item.id === calm.playerId)!
    delete other.unhappy
    expect(respondToOffer(game, calm.id, false, now, undefined, game.season.index)).toMatchObject({ ok: true, unhappy: false })
    expect(other.unhappy).toBeUndefined()
  })

  it('24 小时内不回复算拒绝（超高价同样短暂不满）；球员离队时撤回报价', () => {
    const game = createWorldGame(2403)
    const clubs = localMarketClubs(game)
    const now = Date.now()
    const offer = firstOffer(game, clubs, now)
    offer.amount = Math.ceil(offer.value * STARTER_HIGH_OFFER_RATIO)
    expireOffers(game, offer.expiresAt - 1)
    expect(offer.status).toBe('pending')
    expireOffers(game, offer.expiresAt)
    expect(offer.status).toBe('expired')
    expect(game.roster.find((item) => item.id === offer.playerId)!.unhappy).toBeDefined()

    const next = firstOffer(game, clubs, now)
    game.roster = game.roster.filter((item) => item.id !== next.playerId)
    expireOffers(game, now)
    expect(next.status).toBe('withdrawn')
  })

  it('控频上限与冷却期：每轮最多 1 份、待处理上限 3 份、同人同时最多 1 份、被拒后 48 小时免打扰且同家 AI 同季不再报', () => {
    const game = createWorldGame(2404)
    const clubs = localMarketClubs(game)
    economyOf(game)
    for (const club of clubs) club.state.economy.balance = 300_000_000
    const baseNow = Date.now()

    // 连续推多轮，每轮最多新增 MAX_OFFERS_PER_ROUND 份，待处理总数封顶 MAX_PENDING_OFFERS，且无同人重复待处理报价
    for (let round = 1; round <= 10; round++) {
      const before = pendingOffers(game).length
      generateAIOffers({ game, clubs, season: game.season.index, round, now: baseNow + round * 1000, seed: game.seed })
      const after = pendingOffers(game)
      expect(after.length - before).toBeLessThanOrEqual(MAX_OFFERS_PER_ROUND)
      expect(after.length).toBeLessThanOrEqual(MAX_PENDING_OFFERS)
      expect(new Set(after.map((o) => o.playerId)).size).toBe(after.length)
    }
    expect(pendingOffers(game).length).toBe(MAX_PENDING_OFFERS)

    // 拒绝其中一份报价：48 小时冷却期内任何 AI 都不会再对该球员报价
    const targetOffer = pendingOffers(game)[0]!
    const targetId = targetOffer.playerId
    const rejectedClubId = targetOffer.clubId
    // 把其他球员都设为非卖品，仅留 targetId 开放，用来验证冷却与同家 AI 屏蔽
    for (const p of game.roster) {
      if (p.id !== targetId) setPlayerNotForSale(game, p.id, true)
    }
    // 撤回其它待处理报价腾出收件箱空位
    for (const o of pendingOffers(game)) {
      if (o.id !== targetOffer.id) o.status = 'withdrawn'
    }
    const rejectTime = baseNow + 20_000
    expect(respondToOffer(game, targetOffer.id, false, rejectTime, undefined, game.season.index).ok).toBe(true)

    // 被拒的同一家 AI 本赛季不再重复向该球员报价
    const onlyRejectedClub = clubs.filter((c) => c.id === rejectedClubId)
    expect(generateAIOffers({ game, clubs: onlyRejectedClub, season: game.season.index, round: 11, now: rejectTime + 1000, seed: game.seed })).toBeNull()
    expect(generateAIOffers({ game, clubs: onlyRejectedClub, season: game.season.index, round: 12, now: rejectTime + OFFER_PLAYER_COOLDOWN_MS + 1000, seed: game.seed })).toBeNull()

    // 其它 AI 俱乐部不受影响，可立即正常向该球员报价
    const otherClubs = clubs.filter((c) => c.id !== rejectedClubId)
    const reopened = generateAIOffers({ game, clubs: otherClubs, season: game.season.index, round: 13, now: rejectTime + 2000, seed: game.seed })
    expect(reopened?.playerId).toBe(targetId)
    expect(reopened?.clubId).not.toBe(rejectedClubId)

    // 拒绝并顺手设为非卖品：任何 AI 都不再对他报价
    expect(respondToOffer(game, reopened!.id, false, rejectTime + 3000, undefined, game.season.index, true)).toMatchObject({ ok: true, markedNotForSale: true })
    expect(isPlayerNotForSale(game, targetId)).toBe(true)
    expect(generateAIOffers({ game, clubs, season: game.season.index, round: 14, now: rejectTime + OFFER_PLAYER_COOLDOWN_MS * 3, seed: game.seed })).toBeNull()
  })

  it('cleanupFloodedOffers：同人去重留最高、待处理裁剪至 3 份，并解除历史遗留不满状态', () => {
    const game = createWorldGame(2405)
    const now = Date.now()
    const [p1, p2, p3, p4] = game.roster
    p1.unhappy = { until: now + 10 * 3600_000, reason: '旧不满' }
    game.transferOffers = [
      { id: 'o1', clubId: 'c1', clubName: 'A', tier: 'champions', playerId: p1.id, playerName: p1.name, amount: 1_000_000, value: 800_000, createdAt: now - 10, expiresAt: now + 1000, status: 'pending' },
      { id: 'o2', clubId: 'c2', clubName: 'B', tier: 'champions', playerId: p1.id, playerName: p1.name, amount: 1_500_000, value: 800_000, createdAt: now - 5, expiresAt: now + 1000, status: 'pending' },
      { id: 'o3', clubId: 'c3', clubName: 'C', tier: 'champions', playerId: p2.id, playerName: p2.name, amount: 2_000_000, value: 1_500_000, createdAt: now - 4, expiresAt: now + 1000, status: 'pending' },
      { id: 'o4', clubId: 'c4', clubName: 'D', tier: 'champions', playerId: p3.id, playerName: p3.name, amount: 1_200_000, value: 900_000, createdAt: now - 3, expiresAt: now + 1000, status: 'pending' },
      { id: 'o5', clubId: 'c5', clubName: 'E', tier: 'champions', playerId: p4.id, playerName: p4.name, amount: 500_000, value: 400_000, createdAt: now - 2, expiresAt: now + 1000, status: 'pending' },
    ]
    const cleaned = cleanupFloodedOffers(game, now)
    expect(cleaned).toEqual({ changed: true, withdrawnOffers: 2, clearedUnhappy: 1 })
    const left = pendingOffers(game)
    expect(left.map((o) => o.id).sort()).toEqual(['o2', 'o3', 'o4'])
    expect(p1.unhappy).toBeUndefined()
    expect(cleanupFloodedOffers(game, now).changed).toBe(false)
  })
})

describe('训练精力', () => {
  it('每个游戏日恢复 50 点、按时间连续恢复；第一次结算只记时间', () => {
    const game = createWorldGame(2501)
    const player = game.roster[0]
    const now = Date.now()
    player.energy = 0
    delete player.energyAt
    settleEnergy(player, now)
    expect(player.energy).toBe(0)
    settleEnergy(player, now + GAME_DAY_MS / 2)
    expect(player.energy).toBeCloseTo(25, 5)
    settleEnergy(player, now + 3 * GAME_DAY_MS)
    expect(player.energy).toBe(100)
  })

  it('精力不足时不能开培养，等到够 30 点就可以', () => {
    const game = createWorldGame(2502)
    const player = game.roster[0]
    player.energy = 0
    player.energyAt = Date.now()
    expect(startTraining(game, player.id).ok).toBe(false)
    player.energyAt = Date.now() - 0.7 * GAME_DAY_MS
    expect(startTraining(game, player.id).ok).toBe(true)
  })

  it('联机服务端自动补算低精力球员恢复，且旧页面 PUT /api/game 不会覆盖已恢复的精力', async () => {
    const game = createWorldGame(2503)
    const p = game.roster[0]
    const t0 = Date.UTC(2026, 10, 24, 0, 0, 0)
    p.energy = 10
    p.energyAt = t0
    // 不足 1 点时不推进 energyAt，不丢失小数时间
    expect(settleEnergy(p, t0 + 60_000, 1)).toBe(false)
    expect(p.energyAt).toBe(t0)
    expect(currentEnergy(p, t0 + 60_000)).toBeGreaterThan(10)
    // 累计超过 1 点后一次性结算完整恢复
    expect(settleEnergy(p, t0 + 10 * 60_000, 1)).toBe(true)
    expect(p.energy).toBeGreaterThan(14)

    // 联机服务器测试：开培养耗至 < 30 → 时间推进 4 小时 → GET /api/game 自动回满 100，旧页 PUT 不倒扣
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-energy-srv-'))
    dirs.push(dir)
    let clockNow = Date.UTC(2026, 10, 24, 2, 0, 0)
    const srv = createAppServer({ dataDir: dir, staticDir: path.resolve('dist'), tickMs: 0, now: () => clockNow })
    servers.push(srv)
    await new Promise<void>((resolve) => srv.server.listen(0, '127.0.0.1', resolve))
    const base = `http://127.0.0.1:${(srv.server.address() as AddressInfo).port}`

    const reg = await fetch(`${base}/api/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'energy_coach', password: 'password123', clubName: '精力测试队' }),
    }).then((r) => r.json()) as { token: string; revision: number; game: any }
    const targetId = reg.game.roster[0].id

    // 连续开 3 轮（或者先开始 1 轮耗掉 30 精力至 70）
    const start1 = await fetch(`${base}/api/training/start`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${reg.token}` },
      body: JSON.stringify({ playerId: targetId, bookKeys: [], points: 0 }),
    }).then((r) => r.json()) as { ok: boolean; revision: number; game: any }
    expect(start1.ok).toBe(true)
    const tiredSnap = structuredClone(start1.game)
    expect(tiredSnap.roster.find((x: any) => x.id === targetId).energy).toBeLessThanOrEqual(70)

    // 推进 4 小时，联机服务端拉档即自动补算回满 100
    clockNow += 4 * 60 * 60_000
    const afterWait = await fetch(`${base}/api/game`, {
      headers: { authorization: `Bearer ${reg.token}` },
    }).then((r) => r.json()) as { revision: number; game: any }
    expect(afterWait.game.roster.find((x: any) => x.id === targetId).energy).toBe(100)

    // 旧页面携带 energy=70 执行 PUT /api/game，服务端必须保留 100 不被覆盖
    const putRes = await fetch(`${base}/api/game`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${reg.token}` },
      body: JSON.stringify({ game: tiredSnap, baseRevision: afterWait.revision }),
    })
    expect(putRes.status).toBe(200)
    const afterPut = await fetch(`${base}/api/game`, {
      headers: { authorization: `Bearer ${reg.token}` },
    }).then((r) => r.json()) as { game: any }
    expect(afterPut.game.roster.find((x: any) => x.id === targetId).energy).toBe(100)
  })
})

describe('出场记录', () => {
  it('联赛踢完后两队整个名单都记一笔出场分钟，最多留 20 场', () => {
    const game = createWorldGame(2601)
    game.season.startedAt = seasonStartForRound(Date.now(), 25)
    if (game.world) game.world.seasonStartedAt = game.season.startedAt
    catchUpSeason(game)
    const book = game.appearances ?? {}
    expect(Object.keys(book).length).toBeGreaterThan(game.roster.length)
    for (const minutes of Object.values(book)) expect(minutes.length).toBeLessThanOrEqual(20)
    expect(game.roster.every((player) => (book[player.id]?.length ?? 0) >= 20)).toBe(true)
  }, 300_000)
})

const servers: AppServer[] = [], dirs: string[] = []
afterEach(() => {
  while (servers.length) servers.pop()!.close()
  while (dirs.length) fs.rmSync(dirs.pop()!, { recursive: true, force: true })
})

describe('联机：向 AI 球队买人走服务器', () => {
  it('转会接口成交后共享名册同步；普通保存不能直接把 AI 球员加进阵容', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-transfer-'))
    dirs.push(dataDir)
    const app = createAppServer({ dataDir, staticDir: path.resolve('dist'), tickMs: 0 })
    servers.push(app)
    await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve))
    const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
    const registered = await (await fetch(`${base}/api/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'buyer', password: 'secret123' }) })).json() as { token: string; game: GameState; revision: number }
    const headers = { Authorization: `Bearer ${registered.token}`, 'Content-Type': 'application/json' }

    // 普通保存偷偷把 AI 球员塞进阵容：拒绝
    const current = await (await fetch(`${base}/api/game`, { headers })).json() as { game: GameState; revision: number }
    const sneak = structuredClone(current.game)
    sneak.roster.push(structuredClone(sneak.aiTeams[0].players.at(-1)!))
    const sneaked = await fetch(`${base}/api/game`, { method: 'PUT', headers, body: JSON.stringify({ game: sneak, baseRevision: current.revision }) })
    expect(sneaked.status).toBe(400)

    // 别赛区同样属于共享世界，不能绕过谈判从普通存档偷人。
    const shared = readStoredWorld<{ teams: Record<string, { players: GameState['roster'] }> }>(dataDir)
    const localIds = new Set(current.game.aiTeams.map((team) => team.id))
    const foreign = Object.entries(shared.teams).find(([id]) => !localIds.has(id) && id !== current.game.world?.clubs.find((club) => club.id === 'player')?.squadKey)![1]
    const crossDivisionSneak = structuredClone(current.game)
    crossDivisionSneak.roster.push(structuredClone(foreign.players[0]))
    const crossDivisionSave = await fetch(`${base}/api/game`, { method: 'PUT', headers, body: JSON.stringify({ game: crossDivisionSneak, baseRevision: current.revision }) })
    expect(crossDivisionSave.status).toBe(400)

    const balance = economyOf(current.game).balance
    const { teamId, player, offer } = easyTarget(current.game, balance)
    const bought = await fetch(`${base}/api/transfer/ai-buy`, { method: 'POST', headers, body: JSON.stringify({ teamId, playerId: player.id, offer, goal: 'title', role: 'star' }) })
    const body = await bought.json() as { ok: boolean; error?: string; game: GameState }
    expect(bought.status, body.error).toBe(200)
    expect(body.game.roster.some((item) => item.id === player.id)).toBe(true)
    expect(economyOf(body.game).balance).toBe(balance - offer)
    const world = await (await fetch(`${base}/api/world/teams`, { headers })).json() as { clubs: { id: string; players: { id: string }[] }[] }
    expect(world.clubs.find((club) => club.id === teamId)!.players.some((item) => item.id === player.id)).toBe(false)
    const duplicate = await fetch(`${base}/api/transfer/ai-buy`, { method: 'POST', headers, body: JSON.stringify({ teamId, playerId: player.id, offer, goal: 'title', role: 'star' }) })
    expect(duplicate.status).toBe(400)
  })

  it('联机非卖品接口与 PUT /api/game 权威保护生效，支持 Agent set_not_for_sale', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-notforsale-'))
    dirs.push(dataDir)
    const app = createAppServer({ dataDir, staticDir: path.resolve('dist'), tickMs: 0 })
    servers.push(app)
    await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve))
    const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
    const reg = await (await fetch(`${base}/api/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'nfs_coach', password: 'secret123' }) })).json() as { token: string; game: GameState; revision: number }
    const headers = { Authorization: `Bearer ${reg.token}`, 'Content-Type': 'application/json' }
    const target = reg.game.roster[0]!

    const lockedRes = await fetch(`${base}/api/transfer/not-for-sale`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ playerId: target.id, notForSale: true }),
    })
    expect(lockedRes.status).toBe(200)
    const lockedBody = await lockedRes.json() as { ok: boolean; game: GameState; revision: number }
    expect(lockedBody.ok).toBe(true)
    expect(lockedBody.game.notForSalePlayerIds).toContain(target.id)

    // 旧页面 PUT /api/game 清掉 notForSalePlayerIds 不能覆盖服务器权威值
    const stale = structuredClone(lockedBody.game)
    delete stale.notForSalePlayerIds
    const putRes = await fetch(`${base}/api/game`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ game: stale, baseRevision: lockedBody.revision }),
    })
    expect(putRes.status).toBe(200)
    const afterPut = await (await fetch(`${base}/api/game`, { headers })).json() as { game: GameState }
    expect(afterPut.game.notForSalePlayerIds).toContain(target.id)

    // 通过 Agent API 取消非卖品并验证 state 视图
    const tokenRes = await (await fetch(`${base}/api/agent/token`, { method: 'POST', headers, body: '{}' })).json() as { token: string }
    const agentHeaders = { Authorization: `Bearer ${tokenRes.token}`, 'Content-Type': 'application/json' }
    const unsetRes = await fetch(`${base}/api/agent/action`, {
      method: 'POST',
      headers: agentHeaders,
      body: JSON.stringify({ action: 'set_not_for_sale', playerId: target.id, notForSale: false }),
    })
    expect(unsetRes.status).toBe(200)
    const unsetBody = await unsetRes.json() as { ok: boolean; game: { roster: { id: string; notForSale: boolean }[] } }
    expect(unsetBody.ok).toBe(true)
    expect(unsetBody.game.roster.find((p) => p.id === target.id)?.notForSale).toBe(false)
  })

  it('联机接受 AI 对真实球星的报价不会因冻结共享世界报 500，且球星正确转入对方俱乐部', async () => {
    // 1. 直接验证 registerAIStar 对冻结 world.clubs / club / starAges 走写时复制不抛 TypeError
    const frozenClub = Object.freeze({ id: 'ai_buyer', starPlayerIds: Object.freeze([]) as unknown as string[] })
    const frozenWorld = {
      clubs: Object.freeze([frozenClub]) as unknown as GameState['world'] extends infer W ? W extends { clubs: infer C } ? C : never : never,
      starAges: Object.freeze({}) as Record<string, number>,
    }
    expect(() => registerAIStar(frozenWorld, 'ai_buyer', undefined, {
      id: 'star_frozen_1', name: '测试球星', age: 23, starKey: 'test_star_frozen_1', era: 'classic',
    })).not.toThrow()
    expect(frozenWorld.clubs[0].starPlayerIds).toContain('star_frozen_1')
    expect(frozenWorld.starAges['star_frozen_1']).toBe(23)

    // 2. 真实联机服务端：经过重启与拉取后 account.game.world 持有冻结的共享 clubs / starAges，接受报价应返回 200
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-offer-star-'))
    dirs.push(dataDir)
    const app = createAppServer({ dataDir, staticDir: path.resolve('dist'), tickMs: 0 })
    servers.push(app)
    await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve))
    const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
    const reg = await (await fetch(`${base}/api/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'offer_star_seller', password: 'secret123' }),
    })).json() as { token: string; game: GameState; revision: number }
    const headers = { Authorization: `Bearer ${reg.token}`, 'Content-Type': 'application/json' }
    await app.shutdown()
    servers.pop()

    const stored = readStoredAccounts(dataDir)
    const acc = stored.accounts[0]!
    const starterIds = new Set(acc.game.lineup.starters.map((s) => s.playerId))
    const soldStar = acc.game.roster.find((p) => !starterIds.has(p.id)) ?? acc.game.roster.at(-1)!
    soldStar.starKey = 'test_real_star_offer'
    soldStar.era = 'classic'
    const buyerTeam = acc.game.aiTeams[0]!
    const offerAmount = 100_000
    acc.game.transferOffers = [{
      id: 'offer-real-star-1',
      clubId: buyerTeam.id,
      clubName: buyerTeam.name,
      playerId: soldStar.id,
      playerName: soldStar.name,
      amount: offerAmount,
      value: offerAmount,
      status: 'pending',
      createdAt: Date.now() - 1000,
      expiresAt: Date.now() + 24 * 3600_000,
    }]
    writeStoredAccounts(dataDir, stored)

    const restarted = createAppServer({ dataDir, staticDir: path.resolve('dist'), tickMs: 0 })
    servers.push(restarted)
    await new Promise<void>((resolve) => restarted.server.listen(0, '127.0.0.1', resolve))
    const base2 = `http://127.0.0.1:${(restarted.server.address() as AddressInfo).port}`

    // 先 GET /api/game 确保 pullSharedWorld 将冻结共享 world 挂到 account.game.world
    const before = await (await fetch(`${base2}/api/game`, { headers })).json() as { game: GameState }
    const balanceBefore = economyOf(before.game).balance

    const res = await fetch(`${base2}/api/transfer/offer`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ offerId: 'offer-real-star-1', accept: true }),
    })
    const body = await res.json() as { ok: boolean; error?: string; game: GameState }
    expect(res.status, body.error).toBe(200)
    expect(body.ok).toBe(true)
    expect(body.game.roster.some((p) => p.id === soldStar.id)).toBe(false)
    expect(economyOf(body.game).balance).toBe(balanceBefore + applySolidarityTax(offerAmount).net)

    const world = await (await fetch(`${base2}/api/world/teams`, { headers })).json() as { clubs: { id: string; players: { id: string }[] }[] }
    expect(world.clubs.find((c) => c.id === buyerTeam.id)!.players.some((p) => p.id === soldStar.id)).toBe(true)
  })

  it('买方 AI 名额用完或阵容已满时自动撤回失效报价且不触发不满；发报价受剩余名额控量', async () => {
    const game = createWorldGame(2408)
    const clubs = localMarketClubs(game)
    const now = Date.now()
    const offer = firstOffer(game, clubs, now)
    offer.amount = Math.ceil(offer.value * STARTER_HIGH_OFFER_RATIO)
    const buyer = clubs.find((club) => club.id === offer.clubId)!
    const player = game.roster.find((item) => item.id === offer.playerId)!

    // 买方名额用满后，即使报价也已到期且属于超高价，expireOffers 也应直接撤回而不让球员不满。
    for (let i = 0; i < AI_SEASON_BUY_LIMIT; i++) noteAIBuy(buyer.state, game.season.index)
    expect(expireOffers(game, offer.expiresAt + 1000, { clubs, season: game.season.index })).toBe(true)
    expect(offer.status).toBe('withdrawn')
    expect(offer.note).toContain('买人名额已用完')
    expect(player.unhappy).toBeUndefined()

    // 若玩家在自动撤回前直接点接受，respondToOffer 也会当场撤回该失效报价。
    const offer2 = {
      ...offer,
      id: 'offer-dead-direct',
      status: 'pending' as const,
      resolvedAt: undefined,
      note: undefined,
      expiresAt: now + 3600_000,
    }
    game.transferOffers = [offer2]
    const directRes = respondToOffer(game, offer2.id, true, now + 100, buyer, game.season.index)
    expect(directRes.ok).toBe(false)
    expect(directRes.withdrawn).toBe(true)
    expect(offer2.status).toBe('withdrawn')

    // 源头控量：仅剩 1 个买人名额且已在其他玩家处挂出 1 份待回复报价时，不再继续发新报价。
    const game2 = createWorldGame(2409)
    const clubs2 = localMarketClubs(game2)
    economyOf(game2)
    const limitedBuyer = clubs2[0]!
    limitedBuyer.state.economy.balance = 300_000_000
    for (let i = 0; i < AI_SEASON_BUY_LIMIT - 1; i++) noteAIBuy(limitedBuyer.state, game2.season.index)
    limitedBuyer.pendingOfferCount = 1
    expect(generateAIOffers({ game: game2, clubs: [limitedBuyer], season: game2.season.index, round: 1, now, seed: game2.seed })).toBeNull()

    // 联机服务端：买方 AI 名额用满后，拉档或点接受都会自动撤回失效报价并同步最新存档。
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-offer-dead-'))
    dirs.push(dataDir)
    const app = createAppServer({ dataDir, staticDir: path.resolve('dist'), tickMs: 0 })
    servers.push(app)
    await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve))
    const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
    const reg = await (await fetch(`${base}/api/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'offer_dead_seller', password: 'secret123' }),
    })).json() as { token: string; game: GameState }
    const headers = { Authorization: `Bearer ${reg.token}`, 'Content-Type': 'application/json' }
    await app.shutdown()
    servers.pop()

    const stored = readStoredAccounts(dataDir)
    const acc = stored.accounts[0]!
    const targetPlayer = acc.game.roster.at(-1)!
    const aiBuyer = acc.game.aiTeams[0]!
    acc.game.transferOffers = [{
      id: 'offer-dead-online-1',
      clubId: aiBuyer.id,
      clubName: aiBuyer.name,
      playerId: targetPlayer.id,
      playerName: targetPlayer.name,
      amount: 100_000,
      value: 100_000,
      status: 'pending',
      createdAt: Date.now() - 1000,
      expiresAt: Date.now() + 24 * 3600_000,
    }]
    writeStoredAccounts(dataDir, stored)
    const worldStore = readStoredWorld<{ aiClubs: Record<string, { transfers?: { season: number; bought: number } }>; world: { seasonIndex: number } }>(dataDir)
    const currentSeason = worldStore.world.seasonIndex
    worldStore.aiClubs[aiBuyer.id]!.transfers = { season: currentSeason, bought: aiSeasonBuyLimit(currentSeason) }
    const sqlite = await import('node:sqlite')
    const rawDb = new sqlite.DatabaseSync(path.join(dataDir, 'accounts.sqlite'))
    rawDb.prepare('UPDATE world_parts SET data = ? WHERE name = ?').run(JSON.stringify(worldStore.aiClubs[aiBuyer.id]), `aiClub:${aiBuyer.id}`)
    rawDb.close()

    const restarted = createAppServer({ dataDir, staticDir: path.resolve('dist'), tickMs: 0 })
    servers.push(restarted)
    await new Promise<void>((resolve) => restarted.server.listen(0, '127.0.0.1', resolve))
    const base2 = `http://127.0.0.1:${(restarted.server.address() as AddressInfo).port}`

    const res = await fetch(`${base2}/api/transfer/offer`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ offerId: 'offer-dead-online-1', accept: true }),
    })
    const body = await res.json() as { ok: boolean; error?: string; offer?: { status: string }; game?: GameState }
    expect(res.status).toBe(400)
    expect(body.ok).toBe(false)
    expect(body.error).toContain('名额')
    expect(body.offer?.status).toBe('withdrawn')
    expect(body.game?.transferOffers?.find((item) => item.id === 'offer-dead-online-1')?.status).toBe('withdrawn')
  })

  it('单机 respondToOffer：第一位门将报价接受后同位置竞争报价立刻撤回；耗尽总名额时其余报价一并撤回', () => {
    const game = createWorldGame(2410)
    const buyer = localMarketClubs(game)[0]!
    const now = Date.now()
    buyer.state.economy.balance = 50_000_000
    const starters = new Set(game.lineup.starters.map((s) => s.playerId))
    const gks = game.roster.filter((p) => !starters.has(p.id) && p.positions.GK > 0)
    const cb = game.roster.find((p) => !starters.has(p.id) && p.positions.GK === 0)!
    expect(gks.length).toBeGreaterThanOrEqual(2)
    game.transferOffers = [
      { id: 'local-gk-1', clubId: buyer.id, clubName: buyer.name, tier: buyer.tier, targetPosition: 'GK', playerId: gks[0].id, playerName: gks[0].name, amount: 500_000, value: 500_000, createdAt: now, expiresAt: now + DAY_MS, status: 'pending' },
      { id: 'local-gk-2', clubId: buyer.id, clubName: buyer.name, tier: buyer.tier, targetPosition: 'GK', playerId: gks[1].id, playerName: gks[1].name, amount: 500_000, value: 500_000, createdAt: now, expiresAt: now + DAY_MS, status: 'pending' },
      { id: 'local-cb-1', clubId: buyer.id, clubName: buyer.name, tier: buyer.tier, targetPosition: 'CB', playerId: cb.id, playerName: cb.name, amount: 500_000, value: 500_000, createdAt: now, expiresAt: now + DAY_MS, status: 'pending' },
    ]
    const res1 = respondToOffer(game, 'local-gk-1', true, now + 100, buyer, game.season.index)
    expect(res1.ok, res1.error).toBe(true)
    expect(game.transferOffers.find((o) => o.id === 'local-gk-2')).toMatchObject({ status: 'withdrawn', note: expect.stringContaining('已签下同位置球员') })
    expect(game.transferOffers.find((o) => o.id === 'local-cb-1')?.status).toBe('pending')

    // 若 AI 仅剩 1 个赛季总名额，成交后所有剩余报价（即使不同位置）全部撤回。
    const game2 = createWorldGame(2411)
    const buyer2 = localMarketClubs(game2)[0]!
    buyer2.state.economy.balance = 50_000_000
    for (let i = 0; i < AI_SEASON_BUY_LIMIT - 1; i++) noteAIBuy(buyer2.state, game2.season.index)
    const starters2 = new Set(game2.lineup.starters.map((s) => s.playerId))
    const gk2 = game2.roster.find((p) => !starters2.has(p.id) && p.positions.GK > 0)!
    const cb2 = game2.roster.find((p) => !starters2.has(p.id) && p.positions.GK === 0)!
    game2.transferOffers = [
      { id: 'exhaust-gk', clubId: buyer2.id, clubName: buyer2.name, tier: buyer2.tier, targetPosition: 'GK', playerId: gk2.id, playerName: gk2.name, amount: 500_000, value: 500_000, createdAt: now, expiresAt: now + DAY_MS, status: 'pending' },
      { id: 'exhaust-cb', clubId: buyer2.id, clubName: buyer2.name, tier: buyer2.tier, targetPosition: 'CB', playerId: cb2.id, playerName: cb2.name, amount: 500_000, value: 500_000, createdAt: now, expiresAt: now + DAY_MS, status: 'pending' },
    ]
    const resExhaust = respondToOffer(game2, 'exhaust-gk', true, now + 100, buyer2, game2.season.index)
    expect(resExhaust.ok, resExhaust.error).toBe(true)
    expect(game2.transferOffers.find((o) => o.id === 'exhaust-cb')).toMatchObject({ status: 'withdrawn', note: expect.stringContaining('买人名额已用完') })
  })

  it('联机 3 名玩家门将竞争报价：首位接受可超今日限额成交并预支明日名额，其余 2 队门将报价即时撤回（不同位置保留；总名额用尽全撤）', async () => {
    let clock = Date.UTC(2026, 11, 8, 14, 0, 0) // 北京时间 22:00（22:30 日界前）
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-multi-gk-offer-'))
    dirs.push(dataDir)
    const app = createAppServer({ dataDir, staticDir: path.resolve('dist'), tickMs: 0, now: () => clock })
    servers.push(app)
    await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve))
    const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`

    const register = async (username: string) =>
      (await fetch(`${base}/api/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password: 'secret123' }),
      })).json() as Promise<{ token: string; user: { id: string }; game: GameState }>

    const u1 = await register('gk_seller_1')
    const u2 = await register('gk_seller_2')
    const u3 = await register('gk_seller_3')
    await app.shutdown()
    servers.pop()

    const stored = readStoredAccounts(dataDir)
    const acc1 = stored.accounts.find((a) => a.id === u1.user.id)!
    const acc2 = stored.accounts.find((a) => a.id === u2.user.id)!
    const acc3 = stored.accounts.find((a) => a.id === u3.user.id)!

    const pickNonStarter = (game: GameState, wantGk: boolean) => {
      const starters = new Set(game.lineup.starters.map((s) => s.playerId))
      return game.roster.find((p) => !starters.has(p.id) && (wantGk ? p.positions.GK > 0 : p.positions.GK === 0))!
    }
    const gk1 = pickNonStarter(acc1.game, true)
    const gk2 = pickNonStarter(acc2.game, true)
    const cb2 = pickNonStarter(acc2.game, false)
    const gk3 = pickNonStarter(acc3.game, true)

    const worldStore = readStoredWorld<{
      world: { seasonIndex: number; clockShift?: number; clubs: { id: string; isPlayer?: boolean }[] }
      owners: Record<string, string>
      aiClubs: Record<string, { economy: { balance: number }; transfers?: { season: number; bought: number; half?: 1 | 2; halfBought?: number; day?: number; dayBought?: number } }>
    }>(dataDir)
    const buyerClub = acc1.game.aiTeams.find((t) => !worldStore.owners[t.id])!
    const currentSeason = worldStore.world.seasonIndex
    const today = aiBuyDayOf(clock, worldStore.world.clockShift ?? 0)
    const aiState = worldStore.aiClubs[buyerClub.id]!
    aiState.economy.balance = 100_000_000
    aiState.transfers = {
      season: currentSeason,
      bought: AI_DAILY_BUY_LIMIT,
      ...(currentSeason >= AI_HALF_SEASON_BUY_LIMIT_SEASON ? { half: 1, halfBought: AI_DAILY_BUY_LIMIT } : {}),
      day: today,
      dayBought: AI_DAILY_BUY_LIMIT,
    }
    writeStoredWorld(dataDir, worldStore as unknown as Record<string, unknown>)

    const makeOffer = (id: string, player: Player, pos: 'GK' | 'CB') => ({
      id,
      clubId: buyerClub.id,
      clubName: buyerClub.name,
      tier: buyerClub.tier,
      targetPosition: pos,
      playerId: player.id,
      playerName: player.name,
      amount: 500_000,
      value: 500_000,
      createdAt: clock - 1000,
      expiresAt: clock + DAY_MS,
      status: 'pending' as const,
    })
    acc1.game.transferOffers = [makeOffer('offer-gk-1', gk1, 'GK')]
    acc2.game.transferOffers = [makeOffer('offer-gk-2', gk2, 'GK'), makeOffer('offer-cb-2', cb2, 'CB')]
    acc3.game.transferOffers = [makeOffer('offer-gk-3', gk3, 'GK')]
    writeStoredAccounts(dataDir, stored)

    const restarted = createAppServer({ dataDir, staticDir: path.resolve('dist'), tickMs: 0, now: () => clock })
    servers.push(restarted)
    await new Promise<void>((resolve) => restarted.server.listen(0, '127.0.0.1', resolve))
    const base2 = `http://127.0.0.1:${(restarted.server.address() as AddressInfo).port}`

    const h1 = { Authorization: `Bearer ${u1.token}`, 'Content-Type': 'application/json' }
    const h2 = { Authorization: `Bearer ${u2.token}`, 'Content-Type': 'application/json' }
    const h3 = { Authorization: `Bearer ${u3.token}`, 'Content-Type': 'application/json' }

    // 1. 第一位玩家接受门将报价：即使该 AI 今日已买满 3 人（且另有同俱乐部其他竞争报价）仍应成交成功。
    const res1 = await fetch(`${base2}/api/transfer/offer`, {
      method: 'POST',
      headers: h1,
      body: JSON.stringify({ offerId: 'offer-gk-1', accept: true }),
    })
    const body1 = await res1.json() as { ok: boolean; error?: string; game?: GameState }
    expect(res1.status, body1.error).toBe(200)
    expect(body1.ok).toBe(true)

    // 2. 玩家 2 和玩家 3 的门将报价立即撤回；玩家 2 的中卫报价因 AI 仍有名额保留 pending。
    const snap2 = await (await fetch(`${base2}/api/game`, { headers: h2 })).json() as { game: GameState }
    expect(snap2.game.transferOffers?.find((o) => o.id === 'offer-gk-2')).toMatchObject({
      status: 'withdrawn',
      note: expect.stringContaining('已签下同位置球员'),
    })
    expect(snap2.game.transferOffers?.find((o) => o.id === 'offer-cb-2')?.status).toBe('pending')

    const snap3 = await (await fetch(`${base2}/api/game`, { headers: h3 })).json() as { game: GameState }
    expect(snap3.game.transferOffers?.find((o) => o.id === 'offer-gk-3')).toMatchObject({
      status: 'withdrawn',
      note: expect.stringContaining('已签下同位置球员'),
    })

    // 玩家 2 再尝试接受已撤回的门将报价会被拒绝。
    const retryGk2 = await fetch(`${base2}/api/transfer/offer`, {
      method: 'POST',
      headers: h2,
      body: JSON.stringify({ offerId: 'offer-gk-2', accept: true }),
    })
    expect(retryGk2.status).toBe(400)

    // 3. 验证总/半程名额已减 1（3 -> 4），且跨过 22:30 进入次日后可用每日名额从 3 变为 2。
    await restarted.shutdown()
    servers.pop()
    const worldAfter = readStoredWorld<{
      aiClubs: Record<string, { transfers?: { season: number; bought: number; half?: 1 | 2; halfBought?: number; day?: number; dayBought?: number } }>
    }>(dataDir)
    const afterTransfers = worldAfter.aiClubs[buyerClub.id]!.transfers!
    expect(afterTransfers.bought).toBe(AI_DAILY_BUY_LIMIT + 1)
    expect(aiPeriodBuysLeft({ transfers: afterTransfers }, currentSeason, 0, 1)).toBe(AI_SEASON_BUY_LIMIT - AI_DAILY_BUY_LIMIT - 1)
    expect(aiDailyBuysLeft({ transfers: afterTransfers }, 0, today + 1, currentSeason)).toBe(AI_DAILY_BUY_LIMIT - 1)

    // 4. 若该 AI 只剩最后 1 个总名额，再成交 1 人后其余不同位置待处理报价（如 CB）也立即撤回。
    // 给玩家 3 挂一份中卫报价再让玩家 2 接受 CB，此时 S1 5 人总名额恰好用满（4 -> 5）。
    const storedBeforeExhaust = readStoredAccounts(dataDir)
    const acc3Before = storedBeforeExhaust.accounts.find((a) => a.id === u3.user.id)!
    const cb3 = pickNonStarter(acc3Before.game, false)
    acc3Before.game.transferOffers = [...(acc3Before.game.transferOffers ?? []), makeOffer('offer-cb-3', cb3, 'CB')]
    writeStoredAccounts(dataDir, storedBeforeExhaust)

    const restarted3 = createAppServer({ dataDir, staticDir: path.resolve('dist'), tickMs: 0, now: () => clock })
    servers.push(restarted3)
    await new Promise<void>((resolve) => restarted3.server.listen(0, '127.0.0.1', resolve))
    const base4 = `http://127.0.0.1:${(restarted3.server.address() as AddressInfo).port}`

    const acceptCb2 = await fetch(`${base4}/api/transfer/offer`, {
      method: 'POST',
      headers: h2,
      body: JSON.stringify({ offerId: 'offer-cb-2', accept: true }),
    })
    expect((await acceptCb2.json() as { ok: boolean }).ok).toBe(true)

    const snap3Exhausted = await (await fetch(`${base4}/api/game`, { headers: h3 })).json() as { game: GameState }
    expect(snap3Exhausted.game.transferOffers?.find((o) => o.id === 'offer-cb-3')).toMatchObject({
      status: 'withdrawn',
      note: expect.stringContaining('买人名额已用完'),
    })
  })

  it('联机 AI 通过自由市场竞拍签下门将后，玩家手里同 AI 的待处理门将报价即时撤回', async () => {
    let clock = Date.UTC(2026, 11, 8, 12, 0, 0)
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-auction-reconcile-'))
    dirs.push(dataDir)
    const app = createAppServer({ dataDir, staticDir: path.resolve('dist'), tickMs: 0, now: () => clock })
    servers.push(app)
    await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve))
    const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`

    const u1 = await (await fetch(`${base}/api/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'auction_offer_watcher', password: 'secret123' }),
    })).json() as { token: string; user: { id: string }; game: GameState }
    await app.shutdown()
    servers.pop()

    const stored = readStoredAccounts(dataDir)
    const acc = stored.accounts.find((a) => a.id === u1.user.id)!
    const starters = new Set(acc.game.lineup.starters.map((s) => s.playerId))
    const gkPlayer = acc.game.roster.find((p) => !starters.has(p.id) && p.positions.GK > 0)!
    const cbPlayer = acc.game.roster.find((p) => !starters.has(p.id) && p.positions.GK === 0)!

    const worldStore = readStoredWorld<{
      world: { seasonIndex: number }
      owners: Record<string, string>
      freeStars: Player[]
      auctions: unknown[]
      aiClubs: Record<string, { economy: { balance: number } }>
    }>(dataDir)
    const aiTeam = acc.game.aiTeams.find((t) => !worldStore.owners[t.id])!
    worldStore.aiClubs[aiTeam.id]!.economy.balance = 100_000_000

    // 从另一套存档拿一位带时间戳标记的自由门将进自由市场与进行中竞拍。
    const marketGk = structuredClone(gkPlayer)
    marketGk.id = 'market-auction-gk-1'
    marketGk.name = '市场拍卖门将'
    worldStore.freeStars = [...(worldStore.freeStars ?? []), marketGk]
    worldStore.auctions = [{
      playerId: marketGk.id,
      playerName: marketGk.name,
      startedAt: clock - 10_000,
      endsAt: clock - 1,
      bids: [{ accountId: `${AI_BID_PREFIX}${aiTeam.id}`, club: aiTeam.name, amount: 600_000, at: clock - 5_000 }],
    }]
    writeStoredWorld(dataDir, worldStore as unknown as Record<string, unknown>)

    acc.game.transferOffers = [
      { id: 'watch-gk-offer', clubId: aiTeam.id, clubName: aiTeam.name, tier: aiTeam.tier, targetPosition: 'GK', playerId: gkPlayer.id, playerName: gkPlayer.name, amount: 500_000, value: 500_000, createdAt: clock - 10_000, expiresAt: clock + DAY_MS, status: 'pending' },
      { id: 'watch-cb-offer', clubId: aiTeam.id, clubName: aiTeam.name, tier: aiTeam.tier, targetPosition: 'CB', playerId: cbPlayer.id, playerName: cbPlayer.name, amount: 500_000, value: 500_000, createdAt: clock - 10_000, expiresAt: clock + DAY_MS, status: 'pending' },
    ]
    writeStoredAccounts(dataDir, stored)

    const restarted = createAppServer({ dataDir, staticDir: path.resolve('dist'), tickMs: 0, now: () => clock })
    servers.push(restarted)
    await new Promise<void>((resolve) => restarted.server.listen(0, '127.0.0.1', resolve))
    const base2 = `http://127.0.0.1:${(restarted.server.address() as AddressInfo).port}`

    // 启动即自动结算到期竞拍（或请求 /api/market），AI 签下门将后，玩家账号的同位置 GK 报价立刻撤回、CB 保留。
    await fetch(`${base2}/api/market`)
    const snap = await (await fetch(`${base2}/api/game`, {
      headers: { Authorization: `Bearer ${u1.token}` },
    })).json() as { game: GameState }
    expect(snap.game.transferOffers?.find((o) => o.id === 'watch-gk-offer')).toMatchObject({
      status: 'withdrawn',
      note: expect.stringContaining('已签下同位置球员'),
    })
    expect(snap.game.transferOffers?.find((o) => o.id === 'watch-cb-offer')?.status).toBe('pending')
  })
})
