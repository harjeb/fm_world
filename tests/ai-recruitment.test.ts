import { describe, expect, it } from 'vitest'
import { writeFileSync } from 'node:fs'
import { aiAvailabilityFromGame, AI_EMERGENCY_MIN_ABSENCE_GAME_DAYS, AI_EMERGENCY_MIN_SUSPENSION_MATCHES } from '../src/game/ai-competitiveness.ts'
import { runAIAuctionMarket } from '../src/game/ai-auction-market.ts'
import { aiSignFreeAgents, aiTierProfile } from '../src/game/ai-club.ts'
import { AI_RECRUITMENT_POLICY, aiRecruitmentContext, rankAIRecruitmentCandidates, settledLocalRecruitmentRound } from '../src/game/ai-recruitment.ts'
import { aiOfferCommitments, type AITransferCommitment } from '../src/game/ai-transfer-commitments.ts'
import { minimumBid, type FreeMarket } from '../src/game/auction.ts'
import { caOf } from '../src/game/ca.ts'
import { GAME_DAY_MS } from '../src/game/calendar.ts'
import { DEFAULT_FORMATION, FORMATIONS } from '../src/game/data/formations.ts'
import { DETAILED_POSITIONS, DETAILED_TO_POSITION, effectiveSlotPosition } from '../src/game/detailed-positions.ts'
import { personKey } from '../src/game/injury.ts'
import { attrStorage } from '../src/game/scale.ts'
import { refreshAILineup } from '../src/game/squad.ts'
import { AI_BUY_RESERVE_RELEASE_ROUND, aiSeasonBuyLimit } from '../src/game/transfer-rules.ts'
import { aiPoachRound, generateAIOffers, localMarketClubs, respondToOffer } from '../src/game/transfers.ts'
import type { AttrKey, DetailedPosition, Player } from '../src/game/types.ts'
import { createWorldGame } from '../src/game/world.ts'

const NOW = Date.UTC(2026, 10, 30, 1)
const BALANCE = 30_000_000
const EARLY = AI_BUY_RESERVE_RELEASE_ROUND - 1

function setup(season = 5, bought = 6) {
  const game = createWorldGame(9021, undefined, undefined, NOW)
  const club = localMarketClubs(game, NOW)[0]
  const sample = club.team.players.find(player => !player.starKey && !player.positions.GK)!
  const team = club.team
  game.season.index = game.world!.seasonIndex = season
  game.aiTeams = [team]
  game.injuries = {}
  game.suspensions = {}
  club.state.transfers = { season, bought }
  club.state.economy.balance = BALANCE
  team.lineup = { ...team.lineup, formationId: DEFAULT_FORMATION, customPositions: undefined, slotPositions: undefined }

  function makePlayer(id: string, positions: DetailedPosition[], rating = 36): Player {
    const player = structuredClone(sample)
    delete player.positionProfile
    player.id = player.name = id
    player.seedId = id
    player.positions = { GK: 0, CB: 0, CM: 0, W: 0, ST: 0 }
    player.detailedPositions = Object.fromEntries(DETAILED_POSITIONS.map(pos => [pos, positions.includes(pos) ? 100 : 0]))
    for (const pos of positions) player.positions[DETAILED_TO_POSITION[pos]] = 100
    for (const key of Object.keys(player.attrs) as AttrKey[]) player.attrs[key] = attrStorage(key, rating, positions.includes('GK'))
    player.baseAttrs = { ...player.attrs }
    player.basePositions = { ...player.positions }
    player.baseDetailedPositions = { ...player.detailedPositions }
    player.releasedToMarket = true
    return player
  }

  team.players = ['first', 'backup'].flatMap(unit => FORMATIONS[DEFAULT_FORMATION].slots.map(slot =>
    makePlayer(`${unit}-${slot.id}`, [effectiveSlotPosition(team.lineup, slot)])))
  refreshAILineup(team)

  function context(round: number | undefined = EARLY, holds = aiOfferCommitments(game, 'local', NOW), omitDiscipline = false) {
    return aiRecruitmentContext({ ...club, season, settledRound: round, now: NOW, commitments: holds,
      availability: aiAvailabilityFromGame(omitDiscipline ? { injuries: game.injuries } : game, team, NOW),
    })
  }

  return { game, club, team, makePlayer, context }
}

const candidate = (player: Player) => ({ player, price: minimumBid(player), ca: caOf(player.baseAttrs ?? player.attrs, player.positions.GK > 0) })

describe('S5 统一引援上下文与优先级', () => {
  it('同场存在三档候选时先补首发，再签关键替补，并在每笔成交后重算缺口', () => {
    const { game, club, team, makePlayer, context } = setup()
    team.players = team.players.filter(player => !['first-lb', 'backup-gk'].includes(player.id))
    game.injuries!['backup-lb'] = NOW + GAME_DAY_MS
    const left = makePlayer('a-普通左后卫', ['LB'], 32)
    const duplicate = makePlayer('z-同位备选', ['LB'], 32)
    const keeper = makePlayer('关键替补门将', ['GK'], 32)
    const star = makePlayer('高 CA 同位置球星', ['CF'], 42)
    star.era = '2000s'
    star.starKey = 'fixture-star'
    expect(minimumBid(star)).toBeLessThan((BALANCE - aiTierProfile(club.tier).reserve) * 0.4)
    const market = [star, keeper, duplicate, left]
    const prior = context()
    expect([prior.currentStarting.missing, prior.currentDepth.missing, prior.ordinaryBuysLeft]).toEqual([1, 2, 2])
    expect(rankAIRecruitmentCandidates(prior, market.map(candidate)).map(plan => [plan.candidate.player.id, plan.priority])).toEqual([
      [left.id, 'starter'], [duplicate.id, 'starter'], [keeper.id, 'backup'], [star.id, 'upgrade'],
    ])
    const auctionMarket: FreeMarket = { pool: [...market], auctions: [], log: [], version: 1 }
    expect(runAIAuctionMarket(auctionMarket, localMarketClubs(game, NOW), 5, NOW, () => true, EARLY).bids).toBe(2)
    expect(auctionMarket.auctions.map(auction => auction.playerId)).toEqual([left.id, keeper.id])

    game.freeStars = [...market]
    expect(aiSignFreeAgents(game, EARLY, NOW)).toBe(2)
    expect(game.transferNews!.slice(0, 2).map(item => item.playerId)).toEqual([keeper.id, left.id])
    expect(game.freeStars.map(player => player.id)).toEqual([star.id, duplicate.id])
    expect(club.state.economy.balance).toBe(BALANCE - minimumBid(left) - minimumBid(keeper))
    expect([context().currentStarting.missing, context().currentDepth.missing, context().ordinaryBuysLeft]).toEqual([0, 0, 0])
  })

  it('连锁换位按自订战术位置计算，待回复报价和领先竞拍各只提供一个球员槽位', () => {
    const { game, club, team, makePlayer, context } = setup(5, 8)
    team.lineup.customPositions = { ...team.lineup.customPositions, lb: { x: 0.36, y: 0.1 } }
    expect(effectiveSlotPosition(team.lineup, FORMATIONS[DEFAULT_FORMATION].slots.find(slot => slot.id === 'lb')!)).toBe('LMF')
    team.players = team.players.filter(player => !['first-lb', 'backup-lb', 'backup-lm', 'first-rb', 'backup-rb'].includes(player.id))
    team.players.unshift(makePlayer('左前卫和右后卫都能踢', ['LMF', 'RB']))
    const right = makePlayer('连锁右后卫', ['RB'])
    const other = makePlayer('无法补位的前锋', ['CF'], 82)
    const prior = context()
    expect(prior.currentStarting.missing).toBe(1)
    expect(prior.currentStarting.shortPositions).toEqual(['LMF'])
    expect(prior.buysLeft(right)).toBe(2)
    expect(prior.buysLeft(other)).toBe(0)
    expect(rankAIRecruitmentCandidates(prior, [candidate(right)])[0]?.priority).toBe('starter')

    game.roster.push(right)
    game.transferOffers = [{ id: 'in-flight-offer', clubId: club.id, clubName: club.name, tier: club.tier,
      playerId: right.id, playerName: right.name, amount: 150_000, value: 150_000, status: 'pending', createdAt: NOW, expiresAt: NOW + 60_000 }]
    const projected = context()
    expect([projected.currentStarting.missing, projected.projectedStarting.missing, projected.committedFunds, projected.availableBudget]).toEqual([1, 0, 150_000, BALANCE - 150_000])
    const duplicate = makePlayer('另一个右后卫', ['RB'])
    expect(projected.buysLeft(duplicate)).toBe(0)
    expect(rankAIRecruitmentCandidates(projected, [candidate(duplicate)])).toEqual([])

    const market: FreeMarket = { pool: [duplicate, other], auctions: [], log: [], version: 1 }
    const participating = localMarketClubs(game, NOW)[0]
    expect(runAIAuctionMarket(market, [participating], 5, NOW, () => true, EARLY).bids).toBe(0)
  })

  it('根据伤病截止时间和停赛场次分辨短缺与长期缺阵，缺账本时不启用紧急额度', () => {
    const { game, team, makePlayer, context } = setup(5, 8)
    team.players = team.players.filter(player => player.id !== 'first-lb')
    const temporarilyOut = team.players.find(player => player.id === 'backup-lb')!
    temporarilyOut.seedId = '原球员身份'
    const player = makePlayer('可填首发', ['LB'])
    const playerId = personKey(temporarilyOut)
    game.injuries![playerId] = NOW + (AI_EMERGENCY_MIN_ABSENCE_GAME_DAYS - 1) * GAME_DAY_MS
    expect(context().currentStarting.missing).toBe(1)
    expect(context().buysLeft(player)).toBe(0)

    game.injuries![playerId] = NOW + (AI_EMERGENCY_MIN_ABSENCE_GAME_DAYS + 1) * GAME_DAY_MS
    expect(context().buysLeft(player)).toBe(2)
    expect(context(EARLY, [], true)).toMatchObject({ availabilityKnown: false, ordinaryBuysLeft: 0 })
    expect(context(EARLY, [], true).buysLeft(player)).toBe(0)
    const missingRound = aiRecruitmentContext({ team, state: game.aiClubs![game.aiTeams[0].id], season: 5, now: NOW, availability: aiAvailabilityFromGame(game, team, NOW) })
    expect(missingRound).toMatchObject({ settledRoundKnown: false, ordinaryBuysLeft: 0 })
    expect(missingRound.buysLeft(player)).toBe(0)

    game.injuries = {}
    game.suspensions![playerId] = { matches: AI_EMERGENCY_MIN_SUSPENSION_MATCHES - 1, atRound: EARLY }
    expect(context().buysLeft(player)).toBe(0)
    game.suspensions![playerId].matches = AI_EMERGENCY_MIN_SUSPENSION_MATCHES
    expect(context().buysLeft(player)).toBe(2)
    const hold: AITransferCommitment = { id: 'auction:fill', kind: 'auction', clubId: game.aiTeams[0].id, player, amount: 250_000, at: NOW }
    const projected = context(EARLY, [hold])
    expect(projected.projectedStarting.missing).toBe(0)
    expect(projected.buysLeft(makePlayer('重复左后卫', ['LB']))).toBe(0)
  })

  it('已付款但尚未入队的旧档签约提供阵容覆盖，沿用账本已扣的资金及名额', () => {
    const { club, team, context, makePlayer } = setup(5, 8)
    team.players = team.players.filter(player => player.detailedPositions?.LB !== 100)
    const signed = makePlayer('旧档已签约左后卫', ['LB'])
    club.state.signings = [signed]
    club.state.economy.balance -= 23_000
    const plan = context()
    expect(plan.currentStarting.missing).toBe(1)
    expect(plan.projectedStarting.missing).toBe(0)
    expect(plan).toMatchObject({ committedFunds: 0, availableBudget: BALANCE - 23_000, spentSlots: 8 })
    expect(plan.buysLeft(makePlayer('重复左后卫', ['LB']))).toBe(0)
  })

  it('报价规划和成交都按转会后的原始位置，培养卡位置不算补位', () => {
    const { game, club, team, context, makePlayer } = setup(5, 8)
    team.players = team.players.filter(player => player.detailedPositions?.LB !== 100)
    const trained = makePlayer('培养卡左后卫原始右后卫', ['RB'])
    trained.detailedPositions = { ...trained.detailedPositions, LB: 100, RB: 0 }
    trained.version = 1
    game.notForSalePlayerIds = game.roster.map(player => player.id)
    game.roster.push(trained)
    const buyers = () => localMarketClubs(game, NOW)
    expect(generateAIOffers({ game, clubs: buyers(), season: 5, round: EARLY, now: NOW, seed: 9021 })).toBeNull()

    const legacyOffer = { id: '旧档按培养卡误报', clubId: club.id, clubName: club.name, tier: club.tier,
      playerId: trained.id, playerName: trained.name, amount: minimumBid(trained), value: minimumBid(trained),
      status: 'pending' as const, createdAt: NOW, expiresAt: NOW + 60_000 }
    game.transferOffers = [legacyOffer]
    expect(context().projectedStarting.missing).toBe(1)
    expect(respondToOffer(game, legacyOffer.id, true, NOW, buyers()[0], 5, false, EARLY))
      .toMatchObject({ ok: false, error: expect.stringContaining('名额') })
    expect(game.transferOffers[0].status).toBe('pending')
  })

  it('互挖入口用同一长期缺阵规则，短停不动用预留，长停能买连锁补位球员', () => {
    const { game, club, team, makePlayer } = setup(5, 8)
    team.players = team.players.filter(player => !['first-lb', 'first-rb', 'backup-rb'].includes(player.id))
    team.players.push(makePlayer('可换位的边后卫', ['LB', 'RB']))
    const unavailable = team.players.find(player => player.id === 'backup-lb')!
    const seller = setup().club
    seller.id = seller.team.id = 'seller'
    seller.tier = club.tier
    seller.state.transfers = { season: 5, bought: aiSeasonBuyLimit(5) }
    const right = makePlayer('卖方可出售右后卫', ['RB'], 38)
    seller.team.players.push(
      right,
      makePlayer('卖方冗员1', ['CB'], 28),
      makePlayer('卖方冗员2', ['CM'], 28),
      makePlayer('卖方冗员3', ['CF'], 28),
    )
    const tryPoach = () => aiPoachRound({
      clubs: [localMarketClubs(game, NOW)[0], seller], season: 5, round: EARLY, now: NOW, seed: 9021, maxMoves: 1,
    })

    game.suspensions![personKey(unavailable)] = { matches: AI_EMERGENCY_MIN_SUSPENSION_MATCHES - 1, atRound: EARLY }
    expect(tryPoach()).toEqual([])
    game.suspensions![personKey(unavailable)].matches = AI_EMERGENCY_MIN_SUSPENSION_MATCHES
    expect(tryPoach()).toEqual([expect.objectContaining({ buyerId: club.id, sellerId: seller.id, playerId: right.id })])
    expect(club.state.transfers?.bought).toBe(9)
    expect(team.players.some(player => player.id === right.id)).toBe(true)
  })

  it('第 19 轮已开踢但尚有未结算比赛时，该轮不计为已结算', () => {
    const { game, context } = setup(5, 8)
    game.season.round = AI_BUY_RESERVE_RELEASE_ROUND
    for (const fixture of game.season.fixtures) if (fixture.round <= AI_BUY_RESERVE_RELEASE_ROUND) {
      fixture.played = true
      fixture.score = { home: 0, away: 0 }
    }
    const pending = game.season.fixtures.find(fixture => fixture.round === AI_BUY_RESERVE_RELEASE_ROUND)!
    pending.played = false
    expect(settledLocalRecruitmentRound(game.season)).toBe(EARLY)
    expect(context(settledLocalRecruitmentRound(game.season)).ordinaryBuysLeft).toBe(0)
    pending.played = true
    expect(settledLocalRecruitmentRound(game.season)).toBe(AI_BUY_RESERVE_RELEASE_ROUND)
    expect(context(settledLocalRecruitmentRound(game.season)).ordinaryBuysLeft).toBe(2)
  })

  it('固定市场序列，记录旧策略买下的普通升级与 S5 留到半程的额度', () => {
    function scenario(season: number) {
      const { game, club, team, makePlayer, context } = setup(season, 8)
      const upgrade = makePlayer('普通升级前锋', ['CF'], 40)
      const late = makePlayer('补首发左后卫', ['LB'], 39)
      const rows: { 阶段: string; 行为: string; 累计支出: number; 账面余额: number; 承诺资金: number; 普通可用名额: number; 赛季未承诺名额: number; 首发缺口: string }[] = []
      const push = (阶段: string, 行为: string, round = EARLY) => {
        const read = context(round)
        rows.push({ 阶段, 行为, 累计支出: BALANCE - club.state.economy.balance, 账面余额: club.state.economy.balance,
          承诺资金: read.committedFunds, 普通可用名额: read.ordinaryBuysLeft, 赛季未承诺名额: aiSeasonBuyLimit(season) - read.spentSlots - read.commitments.length,
          首发缺口: `${read.currentStarting.missing} → ${read.projectedStarting.missing}` })
      }

      expect(candidate(upgrade).ca - candidate(team.players.find(player => player.id === 'first-stl')!).ca).toBeGreaterThan(AI_RECRUITMENT_POLICY.minimumUpgradeCa)
      game.freeStars = [upgrade]
      const earlyBuys = aiSignFreeAgents(game, EARLY, NOW)
      push('前半程普通升级', earlyBuys ? `签下${upgrade.name}` : `错过${upgrade.name}`)
      // 初次挂牌结束，其他买家拿走这名候选。该序列不延长市场窗口。
      game.freeStars = []
      const departing = team.lineup.starters.find(starter => starter.slotId === 'lb')!.playerId
      team.players = team.players.filter(player => player.id !== departing)
      const remaining = team.players.find(player => player.detailedPositions?.LB === 100)!
      game.injuries![personKey(remaining)] = NOW + (AI_EMERGENCY_MIN_ABSENCE_GAME_DAYS + 1) * GAME_DAY_MS
      push('主力离队，替补长期伤缺', '首发左后卫缺位')

      game.notForSalePlayerIds = game.roster.map(player => player.id)
      game.roster.push(late)
      const offer = generateAIOffers({ game, clubs: localMarketClubs(game, NOW), season, round: EARLY, now: NOW, seed: 9021 })!
      expect(offer?.playerId).toBe(late.id)
      push('合适候选出现', `给${late.name}报价`)
      expect(respondToOffer(game, offer.id, true, NOW, localMarketClubs(game, NOW)[0], season, false, EARLY).ok).toBe(true)
      push('在途成交', `购入${late.name}`)
      push('第 19 轮已结算', '半程释放', AI_BUY_RESERVE_RELEASE_ROUND)
      return { rows, earlyBuys, fee: offer.amount, upgradePrice: minimumBid(upgrade) }
    }

    const old = scenario(4)
    const current = scenario(5)
    expect(old.earlyBuys).toBe(1)
    expect(current.earlyBuys).toBe(0)
    expect(old.rows.map(row => row.首发缺口)).toEqual(['0 → 0', '1 → 1', '1 → 0', '0 → 0', '0 → 0'])
    expect(current.rows.map(row => row.首发缺口)).toEqual(['0 → 0', '1 → 1', '1 → 0', '0 → 0', '0 → 0'])
    expect(old.rows[4]).toMatchObject({ 累计支出: old.upgradePrice + old.fee, 普通可用名额: 0 })
    expect(current.rows[3]).toMatchObject({ 累计支出: current.fee, 普通可用名额: 0 })
    expect(current.rows[4]).toMatchObject({ 累计支出: current.fee, 普通可用名额: 1 })
    const report = process.env.FM_AI_RECRUITMENT_REPORT
    if (report) {
      const rows = [...old.rows.map(row => ({ 策略: 'S4 对照', ...row })), ...current.rows.map(row => ({ 策略: 'S5 预留', ...row }))]
      const tableRow = (cells: (string | number)[]) => `| ${cells.join(' | ')} |`
      const header = Object.keys(rows[0])
      writeFileSync(report, [tableRow(header), tableRow(header.map(() => '---')), ...rows.map(row => tableRow(Object.values(row)))].join('\n') + '\n')
    }
  })

  it('S5 冠联/一级 AI 资金充裕（≥25M）或高星稀缺（260+ 不足 4 人且 ≥12M）时主动升级球星，并优先高 CA 顶级球星', () => {
    const { club, team, makePlayer, context } = setup(5, 2)
    // 将两名首发前锋都设为 245 CA 左右的随机人，测试低门槛球星重建
    for (const id of ['first-stl', 'first-str']) {
      const st = team.players.find(player => player.id === id)!
      st.era = 'random'
      st.starKey = undefined
      for (const key of Object.keys(st.attrs) as AttrKey[]) {
        st.attrs[key] = attrStorage(key, 50, false)
        st.baseAttrs![key] = st.attrs[key]
      }
    }
    const midStar = makePlayer('中档球星前锋', ['CF'], 51)
    midStar.starKey = 'mid-star-cf'
    midStar.era = '2020s'
    const eliteStar = makePlayer('顶级球星前锋', ['CF'], 60)
    eliteStar.starKey = 'elite-star-cf'
    eliteStar.era = '2000s'

    // 先锋联赛 30M 余额不触发豪门积极球星升级（不满足 +12 CA 门槛的中档球星会被跳过）
    club.tier = team.tier = 'division2'
    club.state.economy.balance = 30_000_000
    const d2Ranked = rankAIRecruitmentCandidates(context(), [candidate(midStar)])
    expect(d2Ranked).toEqual([])

    // 冠联 15M 余额且阵中 260+ 球星不足 4 人：触发重建升级，且顶级 280+ 球星排在中档球星前面
    club.tier = team.tier = 'champions'
    club.state.economy.balance = 15_000_000
    const champRanked = rankAIRecruitmentCandidates(context(), [candidate(midStar), candidate(eliteStar)])
    expect(champRanked.map(item => item.candidate.player.id)).toEqual([eliteStar.id, midStar.id])
    expect(champRanked[0]?.priority).toBe('upgrade')
  })

  it('S5 补位屏蔽已结束成长的低 CA 解约青训，且多豪门竞拍轮换出价顺位不锁死首位富豪', () => {
    const { club, team, makePlayer, context } = setup(5, 2)
    club.tier = team.tier = 'champions'
    club.state.economy.balance = 45_000_000
    // 制造 1 个 CF 深度缺口
    team.players = team.players.filter(player => player.id !== 'backup-stl')
    const youthDropout = makePlayer('解约低CA青训', ['CF'], 29)
    youthDropout.youthOrigin = {
      club: '玩家队',
      enrolledAt: 1,
      promotedAt: 2,
      transferAfter: 3,
      development: {
        targetCa: 210,
        initialCa: 110,
        speed: 1,
        endsAt: 100,
        settledAt: 100,
        periods: 10,
        plan: [],
        seed: 1,
      },
    }
    const solidCf = makePlayer('合格替补前锋', ['CF'], 45)
    const ranked = rankAIRecruitmentCandidates(context(), [candidate(youthDropout), candidate(solidCf)])
    expect(ranked.map(item => item.candidate.player.id)).toEqual([solidCf.id])

    // 多家俱乐部同抢 1 名顶级传奇：首位 45M 豪门（ai_01）不应因固定先手 + 4 口上限在半价被后排 20M 队锁出
    const richFirst = structuredClone(club)
    richFirst.id = richFirst.team.id = 'ai_01'
    richFirst.name = richFirst.team.name = '豪门甲'
    richFirst.state.economy.balance = 45_000_000
    const rivals = Array.from({ length: 4 }, (_, idx) => {
      const rival = structuredClone(club)
      rival.id = rival.team.id = `ai_0${idx + 2}`
      rival.name = rival.team.name = `对手${idx + 1}`
      rival.state.economy.balance = 16_000_000
      return rival
    })
    const legend = makePlayer('超级传奇前锋', ['CF'], 62)
    legend.starKey = 'super-legend-cf'
    legend.era = '1990s'
    const market: FreeMarket = { pool: [legend], auctions: [], log: [], version: 1 }
    for (let tick = 0; tick < 8; tick++) {
      runAIAuctionMarket(market, [richFirst, ...rivals], 5, NOW + tick * 60_000, () => true, EARLY, 777)
    }
    expect(market.auctions).toHaveLength(1)
    expect(market.auctions[0].bids.at(-1)?.accountId).toBe('ai:ai_01')
  })
})
