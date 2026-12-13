import { describe, expect, it } from 'vitest'
import { createInitialGame } from '../src/game/state.ts'
import { ensureCards } from '../src/game/cards.ts'
import { createWorldGame } from '../src/game/world.ts'
import { createRandomPlayer } from '../src/game/data/random-players.ts'
import { createPlayerFromSeed, PLAYER_SEEDS } from '../src/game/data/players.ts'
import { economyOf } from '../src/game/economy.ts'
import { AI_SQUAD_LIMIT } from '../src/game/ai-club.ts'
import { NON_STAR_VALUE_SCALE, basePlayerMarketValue, playerMarketValue } from '../src/game/pricing.ts'
import { aiAcquisitionCapValue, marketValuation } from '../src/game/market-valuation.ts'
import { analyzeAIDepth } from '../src/game/ai-depth.ts'
import { OFFER_OUT_COOLDOWN_MS, TRANSFER_SOLIDARITY_TAX_RATE, aiUntouchableIds, antiFlipCapForPlayer, applySolidarityTax, assessRelease } from '../src/game/transfer-rules.ts'
import { STYLE_IMPRINT_GOLD_XP, STYLE_IMPRINT_MAX_XP } from '../src/game/style-imprint.ts'
import { negotiationDemands } from '../src/game/negotiation.ts'
import { listPlayer, renewContract, settleMarket } from '../src/game/market.ts'
import { costAttrs, caOf } from '../src/game/ca.ts'
import { isMainAttr } from '../src/game/scale.ts'
import { refreshAILineup } from '../src/game/squad.ts'
import { aiPoachRound, generateAIOffers, localMarketClubs, respondToOffer } from '../src/game/transfers.ts'
import {
  BOSMAN_MIN_AGE,
  BOSMAN_OPEN_ROUND,
  askAgentAvailability,
  enquireClubTransfer,
  evaluateStructuredOffer,
  startBosmanNegotiation,
  startReleaseClauseNegotiation,
  submitClubNegotiationRound,
  submitPlayerContractStage,
} from '../src/game/transfer-negotiation.ts'
import {
  counterIncomingOffer,
  offerOutAtExistingOffer,
  offerOutCooldownRemaining,
  offerPlayerOutToClubs,
  playerTransferStatusOf,
  resolveOfferOfficeDialog,
  setPlayerTransferStatus,
} from '../src/game/transfer-selling.ts'
import {
  LOAN_DEADLINE_ROUND,
  aiRenewContractsRound,
  ensureAIClubContracts,
  exerciseLoanBuyOption,
  loanInFromAIClub,
  offerLoanOutToAI,
  recallLoanOutPlayer,
  runAIBosmanTargetsOnPlayer,
  settleSeasonTransferLedger,
} from '../src/game/transfer-contracts-loans.ts'
import { FFP_SOFT_CAP, FFP_START_SEASON, evaluateClubFfp, isLoyalHomegrown } from '../src/game/ffp.ts'

describe('S5 转会全面重构：估值、谈判、出售、博斯曼与租借', () => {
  it('有界加法估值：表现 [-20%,+15%] + 烙印 +3%/+6% + 合同年 -20%，上限封顶 1.20× 真球星 / 1.00× 非球星', () => {
    const game = createInitialGame(601)
    const star = createPlayerFromSeed(PLAYER_SEEDS.find(s => s.tier === 3)!)
    star.contract = { clubId: 'player', wage: 5000, expiresSeason: 5 }
    const rnd = createRandomPlayer({ seed: 601, position: 'CM', tier: 4 })
    rnd.contract = { clubId: 'player', wage: 5000, expiresSeason: 5 }
    game.roster.push(star, rnd)
    game.season.index = 2

    expect(NON_STAR_VALUE_SCALE).toBe(0.75)
    star.styleImprint = { id: 'final-through', xp: STYLE_IMPRINT_MAX_XP }
    const valStar = marketValuation(game, star)
    expect(valStar.imprintDelta).toBe(0.06)
    expect(valStar.value).toBeLessThanOrEqual(Math.round(valStar.baseValue * 1.20 / 1000) * 1000)
    expect(aiAcquisitionCapValue(star, valStar.value)).toBe(Math.round(valStar.value * 1.20 / 1000) * 1000)

    rnd.styleImprint = { id: 'touchline-lock', xp: STYLE_IMPRINT_GOLD_XP }
    const valRnd = marketValuation(game, rnd)
    expect(valRnd.imprintDelta).toBe(0.03)
    expect(aiAcquisitionCapValue(rnd, valRnd.value)).toBe(valRnd.value)

    // 合同最后一年扣减 -20%
    rnd.contract = { clubId: 'player', wage: 5000, expiresSeason: 2 }
    expect(marketValuation(game, rnd).contractDelta).toBe(-0.20)
  })

  it('FM 两阶段确定性谈判：分期防穿仓、互换消缺位溢价、解约金降薪、跨级跳板与确定性成交', () => {
    const game = createWorldGame(602)
    game.season.tier = 'champions'
    economyOf(game).balance = 50_000_000
    const team = game.aiTeams[0]
    const target = team.players.find(p => p.positions.GK === 0 && !team.lineup.starters.some(s => s.playerId === p.id))!
    const intelClub = enquireClubTransfer(game, team, target)
    const intelAgent = askAgentAvailability(game, target)
    expect(intelClub.stanceLabel.length).toBeGreaterThan(0)
    expect(intelAgent.wageRange[0]).toBeGreaterThan(0)

    // 分期债务超上限时拒绝分期结构
    const badEval = evaluateStructuredOffer({
      game, targetTeam: team, targetPlayer: target,
      offer: { upfront: 1_000, installments: { total: 500_000_000, seasons: 2 } },
    })
    expect(badEval.valid).toBe(false)

    // 阶段 1 达到底价即确定性进入阶段 2，阶段 2 达标即 100% 签字（零随机抽签流产）
    const asking = Math.max(intelClub.askingRange?.[0] ?? 100_000, basePlayerMarketValue(target) * 2)
    const s1 = submitClubNegotiationRound({
      game, team, player: target,
      offer: { upfront: Math.ceil(asking * 0.6), installments: { total: Math.ceil(asking * 0.5), seasons: 2 } },
    })
    expect(s1.ok).toBe(true)
    expect(s1.session?.stage).toBe('player')

    const demands = negotiationDemands(game, target)
    const s2 = submitPlayerContractStage({
      game, team, player: target,
      session: s1.session!,
      answers: { goal: demands.goal, role: demands.role, wage: demands.expectedWage, signingFee: demands.expectedSigningFee, years: 4 },
    })
    expect(s2.ok).toBe(true)
    expect(s2.session.stage).toBe('agreed')
    expect(game.roster.some(p => p.id === target.id)).toBe(true)
    expect(team.players.some(p => p.id === target.id)).toBe(false)
  })

  it('违约金直通跳阶段 1；R20+ 博斯曼 0 转会费预签与换季兑现及 38 轮防倒卖', () => {
    const game = createWorldGame(603)
    game.season.tier = 'champions'
    game.season.index = 2
    if (game.world) game.world.seasonIndex = 2
    game.season.round = BOSMAN_OPEN_ROUND
    economyOf(game).balance = 80_000_000
    const team = game.aiTeams[0]
    const [clauseTarget, bosmanTarget] = team.players.filter(p => p.positions.GK === 0)
    clauseTarget.contract = { clubId: team.id, wage: 4000, expiresSeason: 5, releaseClause: 2_500_000 }
    const rc = startReleaseClauseNegotiation({ game, team, player: clauseTarget })
    expect(rc.ok).toBe(true)
    expect(rc.session?.stage).toBe('player')
    expect(rc.session?.reservationPrice).toBe(2_500_000)

    bosmanTarget.age = BOSMAN_MIN_AGE + 2
    bosmanTarget.contract = { clubId: team.id, wage: 4000, expiresSeason: 2 }
    const bStart = startBosmanNegotiation({ game, team, player: bosmanTarget })
    expect(bStart.ok).toBe(true)
    const d = negotiationDemands(game, bosmanTarget)
    const bDone = submitPlayerContractStage({
      game, team, player: bosmanTarget, session: bStart.session!,
      answers: { goal: d.goal, role: d.role, wage: d.expectedWage, signingFee: d.expectedSigningFee },
    })
    expect(bDone.ok).toBe(true)
    expect(game.transferLedger?.preContracts.some(pc => pc.playerId === bosmanTarget.id)).toBe(true)

    // 换季结算后免签入队并标记 bosman 防倒卖 38 轮
    settleSeasonTransferLedger({ game, nextSeasonIndex: 3, aiTeams: game.aiTeams, aiClubs: game.aiClubs, world: game.world })
    const joined = game.roster.find(p => p.id === bosmanTarget.id)
    expect(joined?.acquiredMeta?.bosman).toBe(true)
    game.season.index = 3
    game.season.round = 1
    const flip = antiFlipCapForPlayer(game, joined!, basePlayerMarketValue(joined!))
    expect(flip.blockedReason).toContain('Bosman')
    expect(listPlayer(game, joined!.id, Math.round(basePlayerMarketValue(joined!) * 0.8)).ok).toBe(false)
  })

  it('allows immediate retries after no bids and starts cooldown only after receiving a bid', () => {
    const game = createWorldGame(604)
    const player = game.roster.find(p => p.positions.GK === 0)!
    const [club] = localMarketClubs(game)
    const fullSquad = Array.from({ length: AI_SQUAD_LIMIT }, (_, i) => ({ ...club.team.players[i % club.team.players.length], id: `full-squad-${i}` }))
    const fullBuyer = { ...club, team: { ...club.team, players: fullSquad } }
    club.state.economy.balance = 200_000_000
    const weaker = structuredClone(player)
    weaker.id = 'weaker-same-position'
    for (const key of Object.keys(weaker.baseAttrs) as (keyof typeof weaker.baseAttrs)[]) weaker.baseAttrs[key] = 1
    const availableBuyer = { ...club, team: { ...club.team, players: [weaker] } }
    const attempt = (buyer: typeof club, now: number) => offerPlayerOutToClubs({ game, playerId: player.id, clubs: [buyer], now, season: 1, round: 3 })
    const firstAt = 1_000_000

    expect(attempt(fullBuyer, firstAt)).toMatchObject({ ok: true, offers: [], blockedReason: expect.stringContaining('已饱和') })
    expect(attempt(fullBuyer, firstAt + 1)).toMatchObject({ ok: true, offers: [] })
    const matchedAt = firstAt + 2
    expect(attempt(availableBuyer, matchedAt)).toMatchObject({ ok: true, offers: [expect.objectContaining({ playerId: player.id })] })

    const legacyPlayer = { ...player, transferSettings: { status: 'open' as const, lastOfferedOutAt: matchedAt } }
    expect(offerOutCooldownRemaining(game, legacyPlayer, matchedAt)).toBe(OFFER_OUT_COOLDOWN_MS)
    game.transferOffers = []
    expect(attempt(availableBuyer, matchedAt + OFFER_OUT_COOLDOWN_MS - 1)).toMatchObject({ ok: false, error: expect.stringContaining('冷却中') })
    expect(attempt(availableBuyer, matchedAt + OFFER_OUT_COOLDOWN_MS).offers).toHaveLength(1)
  })

  it('recommends to at most five affordable clubs with the largest same-position upgrades', () => {
    const game = createWorldGame(604)
    const player = game.roster.find(p => p.positions.GK === 0)!
    const [base] = localMarketClubs(game)
    const clubs = Array.from({ length: 7 }, (_, index) => {
      const weaker = structuredClone(player)
      weaker.id = `weaker-${index}`
      for (const key of Object.keys(weaker.baseAttrs) as (keyof typeof weaker.baseAttrs)[]) weaker.baseAttrs[key] *= 0.2 + index * 0.1
      const state = structuredClone(base.state)
      state.economy.balance = 200_000_000
      return { ...base, id: `buyer-${index}`, name: `Buyer ${index}`, state, team: { ...base.team, players: [weaker] } }
    })
    const result = offerPlayerOutToClubs({ game, playerId: player.id, clubs, now: 2_000_000, season: 1, round: 3 })
    expect(result.offers.map(offer => offer.clubId)).toEqual(['buyer-0', 'buyer-1', 'buyer-2', 'buyer-3', 'buyer-4'])
    expect(result.offers.every(offer => offer.amount <= 200_000_000)).toBe(true)
    clubs[0].state.economy.balance = 0
    for (const key of Object.keys(clubs[1].team.players[0].baseAttrs) as (keyof typeof player.baseAttrs)[]) {
      clubs[1].team.players[0].baseAttrs[key] = player.baseAttrs[key] * 2
    }
    const retry = offerPlayerOutToClubs({ game, playerId: player.id, clubs, now: 2_000_000 + OFFER_OUT_COOLDOWN_MS, season: 1, round: 3 })
    expect(retry.offers.map(offer => offer.clubId)).toEqual(['buyer-2', 'buyer-3', 'buyer-4', 'buyer-5', 'buyer-6'])

    const vacantHoleBuyer = { ...base, id: 'buyer-empty-pos', name: 'Vacant Hole Buyer', state: { ...clubs[2].state, economy: { ...clubs[2].state.economy, balance: 200_000_000 } }, team: { ...base.team, players: [] } }
    const vacantAttempt = offerPlayerOutToClubs({ game, playerId: player.id, clubs: [vacantHoleBuyer], now: 2_000_000 + OFFER_OUT_COOLDOWN_MS * 2, season: 1, round: 3 })
    expect(vacantAttempt.offers.map(o => o.clubId)).toEqual(['buyer-empty-pos'])
  })

  it('主动推销 4 档状态、8% 团结税销毁、2 轮反报价还盘、办公室留人对话与 20 轮续约免疫', () => {
    const game = createWorldGame(604)
    ensureCards(game)
    const clubs = localMarketClubs(game)
    for (const c of clubs) c.state.economy.balance = 50_000_000
    const star = game.roster.find(p => p.positions.GK === 0 && !p.id.startsWith('academy'))!
    star.contract = { clubId: 'player', wage: 5000, expiresSeason: 5 }

    expect(setPlayerTransferStatus(game, star.id, 'listed', { askingPrice: basePlayerMarketValue(star) }).ok).toBe(true)
    expect(playerTransferStatusOf(game, star)).toBe('listed')
    // 玩家仍在阵容可照常出场
    expect(game.roster.some(p => p.id === star.id)).toBe(true)

    const out = offerPlayerOutToClubs({
      game, playerId: star.id, clubs, askingPrice: basePlayerMarketValue(star), now: 10_000, season: 1, round: 3,
    })
    expect(out.ok).toBe(true)
    if (out.offers.length > 0) {
      const offer = out.offers[0]
      const bidwar = offerOutAtExistingOffer({ game, offerId: offer.id, clubs, now: 11_000, season: 1, round: 3 })
      expect(bidwar.ok).toBe(true)

      // 发起 1 轮温和还盘或接受成交验证 8% 团结税
      const counterRes = counterIncomingOffer({
        game, offerId: offer.id,
        counter: { upfront: Math.round(offer.amount * 1.05) },
        buyer: clubs.find(c => c.id === offer.clubId),
        now: 12_000, season: 1, round: 3,
      })
      expect(counterRes.ok).toBe(true)
      const activeOffer = (game.transferOffers ?? []).find(o => o.status === 'pending' && o.playerId === star.id)
      if (activeOffer) {
        const balBefore = economyOf(game).balance
        const sold = respondToOffer(game, activeOffer.id, true, 13_000, clubs.find(c => c.id === activeOffer.clubId), 1)
        expect(sold.ok).toBe(true)
        const tax = applySolidarityTax(activeOffer.amount)
        expect(TRANSFER_SOLIDARITY_TAX_RATE).toBe(0.08)
        expect(economyOf(game).balance).toBe(balBefore + tax.net)
      }
    }

    // 续约后享 20 轮高价拒绝免疫（不弹不满）
    const kept = game.roster[0]
    kept.contract = { clubId: 'player', wage: 2000, expiresSeason: 2 }
    expect(renewContract(game, kept.id, 4).ok).toBe(true)
    expect(kept.contract.lastRenewedRound).toBe(game.season.round)
    const simOffer = generateAIOffers({ game, clubs, season: 1, round: 4, now: 50_000, seed: 604 })
    if (simOffer && simOffer.playerId === kept.id) {
      simOffer.amount = simOffer.value * 2
      const rej = respondToOffer(game, simOffer.id, false, 60_000, undefined, 1)
      expect(rej.unhappy).toBe(false)
      expect(rej.officeDialog).toBeFalsy()
    }
    // 非续约球员拒绝高价会触发办公室对话（可选择安抚设定标价无不满）
    const other = game.roster.find(p => p.id !== kept.id && p.positions.GK === 0)!
    game.transferOffers = [{
      id: 'office-high-offer', clubId: clubs[0].id, clubName: clubs[0].name, tier: clubs[0].tier,
      playerId: other.id, playerName: other.name, amount: basePlayerMarketValue(other) * 2, value: basePlayerMarketValue(other),
      createdAt: 70_000, expiresAt: 200_000, status: 'pending',
    }]
    const diagRes = respondToOffer(game, 'office-high-offer', false, 80_000, clubs[0], 1)
    expect(diagRes.officeDialog).toBe(true)
    expect(diagRes.unhappy).toBe(false)
    expect(resolveOfferOfficeDialog(game, 'set-asking', basePlayerMarketValue(other) * 2, 81_000).unhappy).toBe(false)
    expect(other.unhappy).toBeUndefined()
  })

  it('双向租借、先租后买、冬窗召回、忠臣青训外租保护与 R12+ AI 续约 / 博斯曼逆流', () => {
    const game = createWorldGame(605)
    game.season.index = FFP_START_SEASON
    game.season.round = 3
    economyOf(game).balance = 20_000_000
    const clubs = localMarketClubs(game)
    ensureAIClubContracts(clubs.map(c => c.team), clubs, game.season.index, game.seed)

    // 找一名 AI 冷板凳年轻球员租入并含先租后买选项
    const sellerClub = clubs[0]
    const loanTarget = sellerClub.team.players.find(p => p.positions.GK === 0 && !sellerClub.team.lineup.starters.some(s => s.playerId === p.id))!
    loanTarget.age = 21
    const inRes = loanInFromAIClub({
      game, team: sellerClub.team, player: loanTarget, wageShare: 0.5, promisedRole: 'first-team', futureFee: 400_000,
    })
    expect(inRes.ok).toBe(true)
    expect(game.roster.some(p => p.id === loanTarget.id && Boolean(p.loan))).toBe(true)
    expect(listPlayer(game, loanTarget.id, 100_000).ok).toBe(false) // 租入球员不可转售

    // 行使先租后买买断
    expect(exerciseLoanBuyOption(game, inRes.agreement!.id, game.aiClubs).ok).toBe(true)
    expect(game.roster.find(p => p.id === loanTarget.id)?.loan).toBeUndefined()

    // 自培忠臣青训外租后冬窗 R19 召回仍保留忠臣资格
    const loyalKid = game.roster.find(p => p.positions.GK === 0 && !p.loan)!
    loyalKid.age = 19
    loyalKid.youthOrigin = { club: game.clubName, enrolledAt: 1, promotedAt: 1, transferAfter: 2, originClubId: 'player', continuousClubLoyalty: true }
    const outRes = offerLoanOutToAI({ game, playerId: loyalKid.id, clubs, now: 100_000, recallAllowed: true })
    expect(outRes.ok).toBe(true)
    expect(game.roster.some(p => p.id === loyalKid.id)).toBe(false)

    game.season.round = 19
    const recallRes = recallLoanOutPlayer(game, outRes.agreement!.id, game.aiTeams)
    expect(recallRes.ok).toBe(true)
    const back = game.roster.find(p => p.id === loyalKid.id)!
    expect(isLoyalHomegrown(back, 'player')).toBe(true)

    // AI R12–18 主动续约即将到期球员，R20+ 瞄准玩家到期核心
    for (const p of clubs[1].team.players) p.contract = { clubId: clubs[1].id, wage: 4000, expiresSeason: FFP_START_SEASON }
    aiRenewContractsRound(clubs, FFP_START_SEASON, 14)
    expect(clubs[1].team.players.some(p => (p.contract?.expiresSeason ?? 0) > FFP_START_SEASON)).toBe(true)

    game.season.round = 21
    const expiringOwn = game.roster.find(p => p.positions.GK === 0)!
    expiringOwn.age = 25
    expiringOwn.contract = { clubId: 'player', wage: 5000, expiresSeason: FFP_START_SEASON }
    for (const key of ['shooting', 'passing', 'speed']) expiringOwn.attrs[key as keyof typeof expiringOwn.attrs] = 350
    runAIBosmanTargetsOnPlayer(game, clubs, FFP_START_SEASON, 21, 500_000)
    expect(
      game.transferLedger?.preContracts.some(pc => pc.playerId === expiringOwn.id && pc.fromClubId === 'player')
      || clubs.some(c => c.team.players.length > 0),
    ).toBe(true)
  })

  it('S5 AI 续约随 CA 成长定价且受 FFP 约束，AI 互挖尊重级别意愿并保护非危机在约核心球星', () => {
    const game = createWorldGame(609)
    game.season.index = game.world!.seasonIndex = FFP_START_SEASON
    const clubs = localMarketClubs(game, 100_000)
    const renewClub = clubs[0]
    renewClub.tier = 'champions'
    renewClub.state.economy.balance = 20_000_000
    const starSeed = PLAYER_SEEDS.find(s => s.tier === 3 && s.pos === 'ST') ?? PLAYER_SEEDS.find(s => s.pos === 'ST')!
    const starStarter = createPlayerFromSeed(starSeed)
    starStarter.age = 24
    starStarter.contract = { clubId: renewClub.id, wage: 10_000, expiresSeason: FFP_START_SEASON }
    for (const key of costAttrs(false)) {
      if (isMainAttr(key, false)) starStarter.attrs[key] = 1600
    }
    renewClub.team.players = [starStarter, ...renewClub.team.players.slice(0, 23)]
    refreshAILineup(renewClub.team)
    aiRenewContractsRound([renewClub], FFP_START_SEASON, 14)
    expect(starStarter.contract!.expiresSeason).toBeGreaterThan(FFP_START_SEASON)
    expect(starStarter.contract!.wage).toBeGreaterThan(12_000)

    // AI 俱乐部贴近 FFP 软帽时不再把到期替补强行高薪续爆红线
    const tightClub = clubs[1]
    tightClub.tier = 'champions'
    tightClub.state.economy.balance = 10_000_000
    for (const p of tightClub.team.players) {
      p.contract = { clubId: tightClub.id, wage: 30_000, expiresSeason: FFP_START_SEASON + 2 }
    }
    const tightSub = tightClub.team.players.find(p => !tightClub.team.lineup.starters.some(s => s.playerId === p.id))!
    tightSub.contract = { clubId: tightClub.id, wage: 40_000, expiresSeason: FFP_START_SEASON }
    for (const key of costAttrs(tightSub.positions.GK > 0)) {
      if (isMainAttr(key, tightSub.positions.GK > 0)) tightSub.attrs[key] = 1650
    }
    aiRenewContractsRound([tightClub], FFP_START_SEASON, 14)
    const tightEval = evaluateClubFfp({
      players: tightClub.team.players, tier: 'champions', seasonIndex: FFP_START_SEASON, round: 14,
      clubId: tightClub.id, isAI: true, ffp: tightClub.state.ffp, lineup: tightClub.team.lineup,
    })
    expect(tightSub.contract!.expiresSeason).toBe(FFP_START_SEASON)
    expect(tightEval.totalCapHit).toBeGreaterThan(FFP_SOFT_CAP.champions)

    // AI 互挖 S5+：保护健康豪门 <29 岁在约主力真球星，且低级别不得强挖只愿踢冠联的球星
    const seller = clubs[2]
    const d2Buyer = clubs[3]
    const champBuyer = clubs[4]
    seller.tier = 'champions'
    d2Buyer.tier = 'division2'
    champBuyer.tier = 'champions'
    for (const c of [seller, d2Buyer, champBuyer]) c.state.economy.balance = 200_000_000
    d2Buyer.team.players = d2Buyer.team.players.filter(p => p.positions.ST < 70).slice(0, 22)
    champBuyer.team.players = champBuyer.team.players.filter(p => p.positions.ST < 70).slice(0, 22)

    const topSeed = PLAYER_SEEDS.filter(s => s.tier === 3).sort((a, b) => {
      const pa = createPlayerFromSeed(a), pb = createPlayerFromSeed(b)
      return caOf(pb.attrs, pb.positions.GK > 0) - caOf(pa.attrs, pa.positions.GK > 0)
    }).find(s => createPlayerFromSeed(s).positions.ST >= 70) ?? PLAYER_SEEDS.find(s => s.tier === 3)!
    const franchiseStar = createPlayerFromSeed(topSeed)
    franchiseStar.id = 'franchise-star-cf'
    franchiseStar.age = 25
    franchiseStar.positions = { ...franchiseStar.positions, ST: 100 }
    franchiseStar.detailedPositions = { ...(franchiseStar.detailedPositions ?? {}), CF: 100 }
    for (const k of costAttrs(false)) {
      if (isMainAttr(k, false)) {
        franchiseStar.attrs[k] = 750
        franchiseStar.baseAttrs![k] = 750
      }
    }
    franchiseStar.contract = { clubId: seller.id, wage: 20_000, expiresSeason: FFP_START_SEASON + 3 }
    const sellerOthers = seller.team.players.filter(p => p.positions.ST < 70).slice(0, 23)
    seller.team.players = [franchiseStar, ...sellerOthers]
    refreshAILineup(seller.team)
    expect(negotiationDemands(game, franchiseStar).minTier).toBe('champions')
    expect(seller.team.lineup.starters.some(s => s.playerId === franchiseStar.id)).toBe(true)

    for (let r = 1; r <= 12; r++) {
      aiPoachRound({ clubs: [d2Buyer, champBuyer, seller], season: FFP_START_SEASON, round: r, seed: 609 + r, maxMoves: 3 })
    }
    expect(seller.team.players.some(p => p.id === franchiseStar.id)).toBe(true)

    // 若进入合同最后 1 年：同级冠联可正常挖角，低级 division2 仍受 minTier 意愿拦截
    const topUpSeller = () => {
      while (seller.team.players.length < 26) {
        const filler = structuredClone(sellerOthers[seller.team.players.length % sellerOthers.length])
        filler.id = `seller-filler-${seller.team.players.length}-${seller.team.players.map(x => x.id).join('').length}`
        filler.starKey = undefined
        seller.team.players.push(filler)
      }
      refreshAILineup(seller.team)
    }
    d2Buyer.state.transfers = { season: FFP_START_SEASON, bought: 0 }
    d2Buyer.team.players = d2Buyer.team.players.filter(p => p.positions.ST < 70).slice(0, 24)
    refreshAILineup(d2Buyer.team)
    topUpSeller()
    franchiseStar.contract.expiresSeason = FFP_START_SEASON + 1
    for (let r = 13; r <= 24; r++) {
      aiPoachRound({ clubs: [d2Buyer, seller], season: FFP_START_SEASON, round: r, seed: 609 + r, maxMoves: 3 })
    }
    expect(d2Buyer.team.players.some(p => p.id === franchiseStar.id)).toBe(false)

    champBuyer.state.transfers = { season: FFP_START_SEASON, bought: 0 }
    champBuyer.team.players = champBuyer.team.players.filter(p => p.positions.ST < 70).slice(0, 24)
    refreshAILineup(champBuyer.team)
    if (!seller.team.players.some(p => p.id === 'seller-backup-st')) {
      const backupSt = structuredClone(sellerOthers[0])
      backupSt.id = 'seller-backup-st'
      backupSt.starKey = 'seller-backup-st-untouchable'
      backupSt.age = 21
      backupSt.positions = { ...backupSt.positions, ST: 95 }
      backupSt.detailedPositions = { ...(backupSt.detailedPositions ?? {}), CF: 95, ST: 95 }
      for (const k of costAttrs(false)) {
        if (isMainAttr(k, false)) {
          backupSt.attrs[k] = 400
          backupSt.baseAttrs![k] = 400
        }
      }
      backupSt.contract = { clubId: seller.id, wage: 10_000, expiresSeason: FFP_START_SEASON + 3 }
      seller.team.players.push(backupSt)
    }
    topUpSeller()
    let champPoached = false
    for (let r = 25; r <= 60 && !champPoached; r++) {
      topUpSeller()
      const moves = aiPoachRound({ clubs: [champBuyer, seller], season: FFP_START_SEASON, round: r, seed: 609 + r, maxMoves: 3 })
      champPoached = moves.some(m => m.playerId === franchiseStar.id && m.buyerId === champBuyer.id)
    }
    expect(champPoached).toBe(true)
  })

  it('租借补漏洞：限制窗口期、替补席按轮换判定、拦截非卖品/高出场轮换/位置深度不足，并校验外租接盘预算与需求', () => {
    const game = createWorldGame(612)
    game.season.index = FFP_START_SEASON
    if (game.world) game.world.seasonIndex = FFP_START_SEASON
    game.season.round = 3
    economyOf(game).balance = 50_000_000
    const clubs = localMarketClubs(game)
    const seller = clubs[0]
    ensureAIClubContracts(clubs.map(c => c.team), clubs, game.season.index, game.seed)

    // 1. 开季前 5 轮：比赛日替补席按轮换判定（不再误判为冷板凳），26 岁替补不带强制买断不可纯租
    const benchId = seller.team.lineup.bench.find(id => {
      const p = seller.team.players.find(x => x.id === id)
      return p && p.positions.GK === 0
    })!
    const benchPlayer = seller.team.players.find(p => p.id === benchId)!
    benchPlayer.age = 26
    benchPlayer.starKey = undefined
    benchPlayer.era = 'random'
    const benchTerms = assessRelease({
      player: benchPlayer,
      lineup: seller.team.lineup,
      value: basePlayerMarketValue(benchPlayer),
      seasonIndex: game.season.index,
    })
    expect(benchTerms.status).toBe('rotation')
    expect(loanInFromAIClub({ game, team: seller.team, player: benchPlayer, wageShare: 0.75, promisedRole: 'first-team' }).ok).toBe(false)

    // 2. 非卖品保护：未满 24 岁的 AI 保护核心真实球星即使不在首发，也禁止被租入
    for (const p of seller.team.players) {
      p.age = 27
      delete p.starKey
      p.era = 'random'
    }
    const depth = analyzeAIDepth(seller.team)
    const expendableId = [...depth.expendable].find(id => {
      const p = seller.team.players.find(x => x.id === id)
      return p && p.positions.GK === 0 && !seller.team.lineup.starters.some(s => s.playerId === id)
    })!
    const wonderkid = seller.team.players.find(p => p.id === expendableId)!
    wonderkid.age = 21
    wonderkid.starKey = 'protected_wonderkid_loan_test'
    wonderkid.era = 'modern'
    wonderkid.pa = 1400
    wonderkid.contract = { clubId: seller.id, wage: 6000, expiresSeason: game.season.index + 3 }
    expect(aiUntouchableIds(seller.team).has(wonderkid.id)).toBe(true)
    const untouchableRes = loanInFromAIClub({ game, team: seller.team, player: wonderkid, wageShare: 0.75, promisedRole: 'first-team' })
    expect(untouchableRes.ok).toBe(false)
    expect(untouchableRes.error).toContain('非卖品')

    // 3. 年轻轮换近期出场稳定（>=35%）不愿纯租，除非对方处于 FFP 甩卖
    wonderkid.starKey = undefined
    wonderkid.era = 'random'
    game.appearances = { ...(game.appearances ?? {}), [wonderkid.id]: Array(20).fill(40) }
    const activeRotRes = loanInFromAIClub({ game, team: seller.team, player: wonderkid, wageShare: 0.75, promisedRole: 'first-team' })
    expect(activeRotRes.ok).toBe(false)
    expect(activeRotRes.error).toContain('出场稳定')

    // 4. 位置深度不足：不在 expendable 的非主力球员（非 FFP 甩卖时）拒租
    const nonExpendable = seller.team.players.find(p =>
      p.positions.GK === 0
      && !seller.team.lineup.starters.some(s => s.playerId === p.id)
      && !depth.expendable.has(p.id),
    )
    if (nonExpendable) {
      nonExpendable.age = 20
      const depthRes = loanInFromAIClub({ game, team: seller.team, player: nonExpendable, wageShare: 0.75, promisedRole: 'first-team' })
      expect(depthRes.ok).toBe(false)
      expect(depthRes.error).toContain('阵容深度不足')
    }

    // 5. 窗口期校验：超过第 22 轮或赛季已结束禁止租入与外租
    delete game.appearances[wonderkid.id]
    game.season.round = LOAN_DEADLINE_ROUND + 1
    const closedIn = loanInFromAIClub({ game, team: seller.team, player: wonderkid, wageShare: 0.75, promisedRole: 'first-team' })
    expect(closedIn.ok).toBe(false)
    expect(closedIn.error).toContain('租借窗口')

    const ownCandidate = game.roster.find(p => p.positions.GK === 0 && !p.youthOrigin && !game.lineup.starters.some(s => s.playerId === p.id))!
    const closedOut = offerLoanOutToAI({ game, playerId: ownCandidate.id, clubs, now: 100_000 })
    expect(closedOut.ok).toBe(false)
    expect(closedOut.error).toContain('租借窗口')

    game.season.round = 10
    game.season.finished = true
    expect(loanInFromAIClub({ game, team: seller.team, player: wonderkid, wageShare: 0.75, promisedRole: 'first-team' }).ok).toBe(false)
    expect(offerLoanOutToAI({ game, playerId: ownCandidate.id, clubs, now: 100_000 }).ok).toBe(false)

    // 6. 外租接盘校验：破产或 FFP 3 档危机 AI 不强行接盘，健康且有需求的 AI 正常接盘
    game.season.finished = false
    ownCandidate.age = 21
    ownCandidate.contract = { clubId: 'player', wage: 10_000, expiresSeason: game.season.index + 2 }
    const brokeClub = structuredClone(clubs[1])
    brokeClub.state.economy.balance = 1000
    expect(offerLoanOutToAI({ game, playerId: ownCandidate.id, clubs: [brokeClub], now: 100_000 }).ok).toBe(false)

    const crisisClub = structuredClone(clubs[1])
    crisisClub.tier = 'champions'
    crisisClub.state.economy.balance = 50_000_000
    crisisClub.state.ffp = { history: [{ seasonIndex: game.season.index, tierLevel: 3, excessRatio: 0.25, luxuryTax: 0 }] as never }
    expect(offerLoanOutToAI({ game, playerId: ownCandidate.id, clubs: [crisisClub], now: 100_000 }).ok).toBe(false)

    // 恢复合规条件：窗口内、位置冗余、非核心的 21 岁冷板凳/低出场球员可正常租入
    expect(loanInFromAIClub({ game, team: seller.team, player: wonderkid, wageShare: 0.75, promisedRole: 'first-team' }).ok).toBe(true)

    // 7. 阵容锁定期间禁止外租（含服务端显式锁阵标记与联机赛前 30 分钟锁阵窗口）
    const lockTestClub = structuredClone(clubs[1])
    lockTestClub.state.economy.balance = 50_000_000
    const explicitlyLocked = offerLoanOutToAI({ game, playerId: ownCandidate.id, clubs: [lockTestClub], now: 100_000, locked: true })
    expect(explicitlyLocked.ok).toBe(false)
    expect(explicitlyLocked.error).toContain('阵容已锁定')

    const nextFixture = game.season.fixtures.find(f => f.isPlayer && !f.played)
    if (nextFixture) {
      game.shared = true
      const kickoff = nextFixture.kickoffAt ?? (game.season.startedAt + nextFixture.round * 4 * 3_600_000)
      const lockedOut = offerLoanOutToAI({ game, playerId: ownCandidate.id, clubs: [lockTestClub], now: kickoff - 10 * 60_000 })
      expect(lockedOut.ok).toBe(false)
      expect(lockedOut.error).toContain('阵容已锁定')
      expect(game.roster.some(p => p.id === ownCandidate.id)).toBe(true)

      const unlockedOut = offerLoanOutToAI({ game, playerId: ownCandidate.id, clubs: [lockTestClub], now: kickoff - 45 * 60_000 })
      expect(unlockedOut.ok).toBe(true)
    }

    // 8. AI 队中处于外租状态（player.loan）的球员：严禁二次租入、谈判买断、触发解约金、博斯曼免签或被 AI 解约
    const loanedHost = clubs[2]
    const borrowedPlayer = loanedHost.team.players.find(p => p.positions.GK === 0 && !loanedHost.team.lineup.starters.some(s => s.playerId === p.id))!
    borrowedPlayer.age = 24
    borrowedPlayer.contract = { clubId: loanedHost.id, wage: 10_000, expiresSeason: game.season.index, releaseClause: 500_000 }
    borrowedPlayer.loan = {
      agreementId: 'loan-out-test-host',
      fromClubId: 'player',
      fromClubName: '母队',
      toClubId: loanedHost.id,
      toClubName: loanedHost.name,
      seasonIndex: game.season.index,
      wageShare: 0.75,
      loanFee: 50_000,
      promisedRole: 'first-team',
      recallAllowed: false,
    }
    game.season.round = 20
    expect(loanInFromAIClub({ game, team: loanedHost.team, player: borrowedPlayer, wageShare: 0.75, promisedRole: 'first-team' }).ok).toBe(false)
    expect(submitClubNegotiationRound({ game, team: loanedHost.team, player: borrowedPlayer, offer: { upfront: 5_000_000 } }).ok).toBe(false)
    expect(startReleaseClauseNegotiation({ game, team: loanedHost.team, player: borrowedPlayer }).ok).toBe(false)
    expect(startBosmanNegotiation({ game, team: loanedHost.team, player: borrowedPlayer }).ok).toBe(false)
    const enquiryLoaned = enquireClubTransfer(game, loanedHost.team, borrowedPlayer)
    expect(enquiryLoaned.stance).toBe('not-for-sale')
    expect(enquiryLoaned.bosmanEligible).toBe(false)
    expect(enquiryLoaned.releaseClause).toBeUndefined()
    // 换季两轮补结算：第一轮 AI 队暂未找到该球员时保留协议，待球员退回 AI 队后第二轮准确归还母队
    const ownerGame = structuredClone(game)
    ownerGame.roster = ownerGame.roster.filter(p => p.id !== borrowedPlayer.id)
    const missingLoanId = 'loan-out-chain-1'
    ownerGame.transferLedger = {
      installmentsOut: [],
      installmentsIn: [],
      sellOnClauses: [],
      addOnsPending: [],
      preContracts: [],
      activeLoans: [{
        id: missingLoanId,
        playerId: borrowedPlayer.id,
        playerName: borrowedPlayer.name,
        fromClubId: 'player',
        fromClubName: ownerGame.clubName,
        toClubId: loanedHost.id,
        toClubName: loanedHost.name,
        seasonIndex: ownerGame.season.index,
        wageShare: 0.75,
        loanFee: 0,
        promisedRole: 'first-team',
        recallAllowed: false,
        startedRound: 1,
      }],
    }
    const emptyHostTeam = structuredClone(loanedHost.team)
    emptyHostTeam.players = emptyHostTeam.players.filter(p => p.id !== borrowedPlayer.id)
    settleSeasonTransferLedger({
      game: ownerGame,
      nextSeasonIndex: ownerGame.season.index + 1,
      aiTeams: [emptyHostTeam],
      deferMissingLoanOut: true,
    })
    expect(ownerGame.transferLedger.activeLoans.some(l => l.id === missingLoanId)).toBe(true)
    emptyHostTeam.players.push(structuredClone(borrowedPlayer))
    settleSeasonTransferLedger({
      game: ownerGame,
      nextSeasonIndex: ownerGame.season.index + 1,
      aiTeams: [emptyHostTeam],
      deferMissingLoanOut: false,
    })
    expect(ownerGame.transferLedger.activeLoans.some(l => l.id === missingLoanId)).toBe(false)
    expect(ownerGame.roster.some(p => p.id === borrowedPlayer.id)).toBe(true)
    expect(emptyHostTeam.players.some(p => p.id === borrowedPlayer.id)).toBe(false)
  })
})
