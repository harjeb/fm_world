import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { createAppServer, type AppServer } from '../server/app.ts'
import { KICKOFF_SCHEDULE, postseasonStartAt, seasonEndAt } from '../src/game/calendar.ts'
import {
  announceSeasonRetirements,
  isRetiringThisSeason,
  lockRetiringOffersAndListings,
  retiringLockReason,
} from '../src/game/retirement.ts'
import { advanceWorldSeason, createWorldGame, worldTransferTeams } from '../src/game/world.ts'
import { loadGame, saveGame } from '../src/game/state.ts'
import { previewContractRenewal } from '../src/game/wages.ts'
import {
  buyFreeAgent,
  listPlayer,
  releasePlayer,
  renewContract,
  signClubPlayer,
  signFreeAgent,
} from '../src/game/market.ts'
import { assessRelease } from '../src/game/transfer-rules.ts'
import {
  counterIncomingOffer,
  offerPlayerOutToClubs,
  setPlayerTransferStatus,
} from '../src/game/transfer-selling.ts'
import { generateAIOffers, localMarketClubs, respondToOffer } from '../src/game/transfers.ts'
import { loanInFromAIClub, offerLoanOutToAI } from '../src/game/transfer-contracts-loans.ts'
import {
  evaluateStructuredOffer,
  startBosmanNegotiation,
  startReleaseClauseNegotiation,
  submitClubNegotiationRound,
} from '../src/game/transfer-negotiation.ts'
import { directSignRegularFreeAgent, placeBid, placeProxyBid, type FreeMarket } from '../src/game/auction.ts'
import { economyOf } from '../src/game/economy.ts'
import { primaryPosition } from '../src/game/ai-club.ts'
import { isTsubasaPlayer } from '../src/game/data/tsubasa-specials.ts'
import type { AITeam, GameState, Player, TransferOffer } from '../src/game/types.ts'
import { drainServerQueue, fastMatchResult } from './queued-server-helpers.ts'

describe('开季第一天退役预告与全链路交易锁（领域逻辑）', () => {
  it('在跨入新赛季第一天决定并标记本季末退役名单，且季末精确退役、未宣布的 35-38 岁不突发退役', () => {
    const game = createWorldGame(20250401)
    expect(game.world?.retirementAnnouncedSeason).toBe(1)

    const guaranteedVet = game.roster.find(p => !p.starKey)!
    const unannouncedYoungVet = game.roster.find(p => p.id !== guaranteedVet.id && !p.starKey)!
    expect(guaranteedVet).toBeDefined()
    expect(unannouncedYoungVet).toBeDefined()

    // S1 结束时两人都还未满 40：age=38 -> 升至 S2 时变为 39（下季 40 岁，100% 宣布 S2 末退役）；
    // age=35 -> 升至 S2 时变为 36，测试验证如果未在开季宣布，则 S2 结束不会突然退役。
    guaranteedVet.age = 38
    unannouncedYoungVet.age = 35
    delete guaranteedVet.retiringSeason
    delete unannouncedYoungVet.retiringSeason
    game.season.finished = true
    for (const f of game.season.fixtures) f.played = true

    const s2Roll = advanceWorldSeason(game)
    expect(s2Roll.ok).toBe(true)
    expect(game.season.index).toBe(2)
    expect(game.world?.retirementAnnouncedSeason).toBe(2)

    const s2Vet = game.roster.find(p => p.id === guaranteedVet.id)!
    const s2Other = game.roster.find(p => p.id === unannouncedYoungVet.id)!
    expect(s2Vet).toBeDefined()
    expect(s2Vet.age).toBe(39)
    expect(s2Vet.retiringSeason).toBe(2)
    expect(isRetiringThisSeason(game, s2Vet)).toBe(true)

    // 显式清空 s2Other 的预告标记，模拟“开季未宣布本季末退役的 36 岁老将”。
    delete s2Other.retiringSeason
    expect(isRetiringThisSeason(game, s2Other)).toBe(false)

    // S2 结束进入 S3：已公告的 s2Vet 退役并离队，未公告的 36 岁老将留队。
    const rosterCountBefore = game.roster.length
    game.season.finished = true
    for (const f of game.season.fixtures) f.played = true
    const s3Roll = advanceWorldSeason(game)
    expect(s3Roll.ok).toBe(true)
    expect(game.season.index).toBe(3)
    expect(game.roster.some(p => p.id === s2Vet.id)).toBe(false)
    expect(game.roster.some(p => p.id === s2Other.id)).toBe(true)
    expect(game.roster.length).toBe(rosterCountBefore - 1)
  })

  it('读取未公告的旧存档时自动补算开季退役名单，并撤回待回复报价与挂牌', () => {
    const store = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, val: string) => { store.set(key, val) },
      removeItem: (key: string) => { store.delete(key) },
    })
    try {
      const game = createWorldGame(20250402)
      const vet = game.roster.find(p => !p.starKey)!
      vet.age = 39
      delete vet.retiringSeason
      delete game.world!.retirementAnnouncedSeason
      game.market = {
        listings: [{ player: structuredClone(vet), price: 120_000, listedRound: 1 }],
        sold: [],
      }
      const offer: TransferOffer = {
        id: 'stale-retire-offer',
        clubId: game.aiTeams[0].id,
        clubName: game.aiTeams[0].name,
        playerId: vet.id,
        playerName: vet.name,
        amount: 200_000,
        value: 180_000,
        createdAt: Date.now() - 1000,
        expiresAt: Date.now() + 3600_000,
        status: 'pending',
      }
      game.transferOffers = [offer]
      expect(saveGame(game)).toBe(true)

      const loaded = loadGame()
      expect(loaded).not.toBeNull()
      const loadedVet = loaded!.roster.find(p => p.id === vet.id)!
      expect(loaded!.world?.retirementAnnouncedSeason).toBe(loaded!.season.index)
      expect(loadedVet.retiringSeason).toBe(loaded!.season.index)
      expect(isRetiringThisSeason(loaded!, loadedVet)).toBe(true)
      expect(loaded!.market?.listings).toHaveLength(0)
      expect(loaded!.transferOffers?.[0]?.status).toBe('withdrawn')
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('锁定已宣布本季末退役球员的所有买卖、互换、租借、预签、解约、续约、挂牌与自由市场竞拍/直签', () => {
    const game = createWorldGame(20250403)
    const now = Date.now()
    const season = game.season.index
    economyOf(game).balance = 50_000_000

    const rosterVet = game.roster.find(p => !p.starKey && !p.loan && !isTsubasaPlayer(p))!
    rosterVet.age = 39
    rosterVet.retiringSeason = season
    rosterVet.contract = { clubId: 'player', wage: 5000, expiresSeason: season }

    const aiTeam: AITeam = game.aiTeams[0]
    const aiVet = aiTeam.players.find(p => !p.starKey && !isTsubasaPlayer(p))!
    aiVet.age = 39
    aiVet.retiringSeason = season
    aiVet.contract = { clubId: aiTeam.id, wage: 4000, expiresSeason: season, releaseClause: 2_000_000 }
    const aiYoung = aiTeam.players.find(p => p.id !== aiVet.id && !isTsubasaPlayer(p))!

    const freeVet = game.freeStars.find(p => !isTsubasaPlayer(p))!
    freeVet.age = 39
    freeVet.retiringSeason = season

    // 1. 续约 & 解约 & 挂牌 & 推销 & 外租 & 互换
    const renewPreview = previewContractRenewal(game, rosterVet)
    expect(renewPreview.canRenew).toBe(false)
    expect(renewPreview.reason).toContain('退役')
    expect(renewContract(game, rosterVet.id, 3).ok).toBe(false)
    expect(releasePlayer(game, rosterVet.id).ok).toBe(false)
    expect(listPlayer(game, rosterVet.id, 100_000).ok).toBe(false)
    expect(setPlayerTransferStatus(game, rosterVet.id, 'listed', 200_000).ok).toBe(false)
    expect(setPlayerTransferStatus(game, rosterVet.id, 'loan-listed').ok).toBe(false)
    expect(offerPlayerOutToClubs({
      game,
      playerId: rosterVet.id,
      clubs: localMarketClubs(game, now),
      askingPrice: 200_000,
      now,
      season,
      round: game.season.round,
    }).ok).toBe(false)
    expect(offerLoanOutToAI({
      game,
      playerId: rosterVet.id,
      clubs: [{ id: aiTeam.id, name: aiTeam.name, tier: 'division2', team: aiTeam, state: { economy: { balance: 10_000_000 } } as never }],
      now,
    }).ok).toBe(false)
    const swapRes = evaluateStructuredOffer({
      game,
      targetTeam: aiTeam,
      targetPlayer: aiYoung,
      offer: { upfront: 2_000_000, swapPlayerIds: [rosterVet.id] },
      wantedPositions: [primaryPosition(rosterVet)],
    })
    expect(swapRes.valid).toBe(false)
    expect(swapRes.error).toContain('退役')

    // 2. 既有待处理报价不可接受或还价，只能拒绝；AI 自动报价生成也会跳过他
    const pendingOffer: TransferOffer = {
      id: 'offer-for-retiring-vet',
      clubId: aiTeam.id,
      clubName: aiTeam.name,
      playerId: rosterVet.id,
      playerName: rosterVet.name,
      amount: 300_000,
      value: 250_000,
      createdAt: now - 1000,
      expiresAt: now + 3600_000,
      status: 'pending',
    }
    game.transferOffers = [pendingOffer]
    const clubs = localMarketClubs(game, now)
    expect(respondToOffer(game, pendingOffer.id, true, now, clubs[0], season).ok).toBe(false)
    expect(counterIncomingOffer({
      game,
      offerId: pendingOffer.id,
      counter: { upfront: 350_000 },
      buyer: clubs[0],
      now,
      season,
      round: game.season.round,
    }).ok).toBe(false)
    expect(respondToOffer(game, pendingOffer.id, false, now, clubs[0], season).ok).toBe(true)

    const generated = generateAIOffers({ game, clubs, season, round: game.season.round, now, seed: 999 })
    if (generated) expect(generated.playerId).not.toBe(rosterVet.id)

    // 再测清理函数
    game.transferOffers.push({ ...pendingOffer, id: 'offer-2', status: 'pending' })
    game.market = { listings: [{ player: structuredClone(rosterVet), price: 150_000, listedRound: 1 }], sold: [] }
    expect(lockRetiringOffersAndListings(game, now)).toBe(true)
    expect(game.market.listings).toHaveLength(0)
    expect(game.transferOffers.find(o => o.id === 'offer-2')?.status).toBe('withdrawn')

    // 3. 购买 / 激活违约金 / 博斯曼预签 / 租入 AI 球队即将退役球员均被拒
    const relTerms = assessRelease({
      player: aiVet,
      lineup: aiTeam.lineup,
      value: 500_000,
      depthShortage: false,
      untouchable: false,
      seasonIndex: season,
    })
    expect(relTerms.retiring).toBe(true)
    expect(relTerms.asking).toBeNull()
    expect(submitClubNegotiationRound({
      game,
      team: aiTeam,
      player: aiVet,
      offer: { upfront: 5_000_000 },
      now,
    }).ok).toBe(false)
    game.season.round = 22
    expect(startReleaseClauseNegotiation({ game, team: aiTeam, player: aiVet, now }).ok).toBe(false)
    expect(startBosmanNegotiation({ game, team: aiTeam, player: aiVet, now }).ok).toBe(false)
    expect(loanInFromAIClub({
      game,
      team: aiTeam,
      player: aiVet,
      wageShare: 1.0,
      promisedRole: 'first-team',
      now,
    }).ok).toBe(false)
    expect(signClubPlayer(game, aiTeam.id, aiVet.id, 5_000_000, { goal: 'promotion', role: 'first-team' }).ok).toBe(false)

    // 4. 自由市场签约 / 竞拍 / 代理 / 底价直签均被拒
    expect(signFreeAgent(game, freeVet.id, 5_000_000, { goal: 'promotion', role: 'first-team' }).ok).toBe(false)
    expect(buyFreeAgent(game, freeVet.id).ok).toBe(false)
    const poolPlayer: Player = { ...structuredClone(freeVet), starKey: undefined, era: 'random' }
    const market: FreeMarket = {
      pool: [poolPlayer],
      auctions: [],
      log: [],
      version: 1,
      refreshedAt: now,
    }
    expect(placeBid(market, game, 'acc-1', poolPlayer.id, 1_000_000, now).ok).toBe(false)
    expect(placeProxyBid(market, game, 'acc-1', poolPlayer.id, 1_000_000, now).ok).toBe(false)
    expect(directSignRegularFreeAgent(market, game, poolPlayer.id, now).ok).toBe(false)
  })
})

describe('告别赛季 UI 展示与开季第一天通知', () => {
  let stateMod: typeof import('../src/ui/state.ts')
  let renderHome: typeof import('../src/ui/screens/home.ts').renderHome
  let renderAcademy: typeof import('../src/ui/screens/academy.ts').renderAcademy
  let renderClub: typeof import('../src/ui/screens/club.ts').renderClub
  let renderDetailOverlay: typeof import('../src/ui/screens/overlays.ts').renderDetailOverlay
  let renderNegotiationOverlay: typeof import('../src/ui/screens/overlays.ts').renderNegotiationOverlay
  let renderTransfer: typeof import('../src/ui/screens/transfer.ts').renderTransfer
  let origGame: GameState
  let origUi: Record<string, unknown>

  beforeAll(async () => {
    stateMod = await import('../src/ui/state.ts')
    origGame = stateMod.game
    origUi = { ...stateMod.ui }
    const storage = new Map<string, string>()
    const localStorageStub = {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, val: string) => { storage.set(key, val) },
      removeItem: (key: string) => { storage.delete(key) },
    }
    vi.stubGlobal('localStorage', localStorageStub)
    vi.stubGlobal('window', { localStorage: localStorageStub, location: { search: '', hash: '', origin: 'http://localhost' }, addEventListener() {}, matchMedia: () => ({ matches: false }) })
    vi.stubGlobal('document', { documentElement: { dataset: {} }, querySelector: () => null, querySelectorAll: () => [], addEventListener() {} })
    ;({ renderHome } = await import('../src/ui/screens/home.ts'))
    ;({ renderAcademy } = await import('../src/ui/screens/academy.ts'))
    ;({ renderClub } = await import('../src/ui/screens/club.ts'))
    ;({ renderDetailOverlay, renderNegotiationOverlay } = await import('../src/ui/screens/overlays.ts'))
    ;({ renderTransfer } = await import('../src/ui/screens/transfer.ts'))
  })

  afterAll(() => {
    stateMod.setGame(origGame)
    Object.assign(stateMod.ui, origUi)
    vi.unstubAllGlobals()
  })

  beforeEach(() => {
    const next = createWorldGame(20250404)
    stateMod.setGame(next)
    Object.assign(stateMod.ui, {
      screen: 'home',
      clubTab: 'contracts',
      transferTab: 'sell',
      sellPos: 'ALL',
      clubPos: 'ALL',
      clubSearch: '',
      clubPage: 0,
      aiBuyTeam: 'ALL',
      aiBuyPos: 'ALL',
      aiBuySearch: '',
      aiBuyPage: 0,
      aiBuyOnlyAvailable: false,
      detailPlayerId: null,
      playerDetailView: 'profile',
      negotiation: null,
      quickClearOpen: true,
    })
  })

  it('在首页横幅与收件箱、阵容、合同、详情、互换和转会市场全部正确提醒并禁用按钮', () => {
    const g = stateMod.game
    const vet = g.roster.find(p => !p.starKey && !isTsubasaPlayer(p) && !p.loan)!
    vet.age = 39
    vet.retiringSeason = g.season.index

    const aiTeam = g.aiTeams[0]
    const aiVet = aiTeam.players.find(p => !isTsubasaPlayer(p))!
    aiVet.age = 39
    aiVet.retiringSeason = g.season.index
    aiVet.contract = { clubId: aiTeam.id, wage: 4000, expiresSeason: g.season.index, releaseClause: 2_000_000 }
    const aiYoung = aiTeam.players.find(p => p.id !== aiVet.id && !isTsubasaPlayer(p))!

    const freeVet = g.freeStars.find(p => !isTsubasaPlayer(p))!
    freeVet.age = 39
    freeVet.retiringSeason = g.season.index
    g.marketWindowAt = Date.now()
    delete freeVet.marketWindowDay

    // 1. Home 顶部告警横幅 + 收件箱
    const homeHtml = renderHome()
    expect(homeHtml).toContain('告别赛季通知')
    expect(homeHtml).toContain(vet.name)
    expect(homeHtml).toContain('宣布本赛季末退役')

    // 2. 阵容页徽章
    const squadHtml = renderAcademy()
    expect(squadHtml).toContain('本季末退役')

    // 3. 合同页禁止续约和解约
    const clubHtml = renderClub()
    expect(clubHtml).toContain('本季末退役')
    expect(clubHtml).toContain('禁续约')
    expect(clubHtml).toMatch(new RegExp(`data-action="contract-release" data-player="${vet.id}"[^>]*disabled`))

    // 4. 球员详情页红色告别横幅
    stateMod.ui.detailPlayerId = vet.id
    const detailHtml = renderDetailOverlay()
    expect(detailHtml).toContain('告别赛季 · 本赛季末退役')

    // 5. 谈判互换下拉框排除退役球员
    stateMod.ui.detailPlayerId = null
    stateMod.ui.negotiation = {
      kind: 'club',
      playerId: aiYoung.id,
      clubId: aiTeam.id,
      asking: 1_000_000,
      value: 1_000_000,
      offer: 1_000_000,
      upfront: 1_000_000,
      goal: 'promotion',
      role: 'first-team',
      wage: 5000,
      signingFee: 0,
      years: 3,
    }
    const negoHtml = renderNegotiationOverlay()
    expect(negoHtml).not.toContain(`<option value="${vet.id}"`)
    stateMod.ui.negotiation = null

    // 6. 转会-卖人页禁用推销、9折速卖、外租、自定义挂牌
    stateMod.ui.screen = 'transfer'
    stateMod.ui.transferTab = 'sell'
    const sellHtml = renderTransfer()
    expect(sellHtml).toContain('本季末退役 · 禁交易')
    expect(sellHtml).toMatch(new RegExp(`data-action="offer-player-out" data-player="${vet.id}"[^>]*disabled`))
    expect(sellHtml).toMatch(new RegExp(`data-action="quick-sell-player" data-player="${vet.id}"[^>]*disabled`))
    expect(sellHtml).toMatch(new RegExp(`data-action="loan-out-player" data-player="${vet.id}"[^>]*disabled`))
    expect(sellHtml).toMatch(new RegExp(`data-action="club-list" data-player="${vet.id}"[^>]*disabled`))

    // 7. 转会-买人雷达隐藏解约金/0费预签/租入，并禁用谈判按钮
    stateMod.ui.transferTab = 'radar'
    stateMod.ui.aiBuyTeam = aiTeam.id
    stateMod.ui.aiBuySearch = aiVet.name
    g.season.round = 22
    const radarHtml = renderTransfer()
    expect(radarHtml).toContain('本季末退役')
    expect(radarHtml).toMatch(new RegExp(`data-action="club-buy-ai"[^>]*data-player="${aiVet.id}"[^>]*disabled`))
    expect(radarHtml).not.toContain(`data-action="trigger-clause" data-team="${aiTeam.id}" data-player="${aiVet.id}"`)
    expect(radarHtml).not.toContain(`data-action="sign-bosman" data-team="${aiTeam.id}" data-player="${aiVet.id}"`)
    expect(radarHtml).not.toContain(`data-action="loan-in-player" data-team="${aiTeam.id}" data-player="${aiVet.id}"`)

    // 8. 转会-收到报价禁止接受、还价与引竞价（仅可拒绝）
    stateMod.ui.transferTab = 'offers'
    g.transferOffers = [{
      id: 'ui-retire-offer',
      clubId: aiTeam.id,
      clubName: aiTeam.name,
      playerId: vet.id,
      playerName: vet.name,
      amount: 200_000,
      value: 180_000,
      createdAt: Date.now() - 1000,
      expiresAt: Date.now() + 3600_000,
      status: 'pending',
    }]
    const offersHtml = renderTransfer()
    expect(offersHtml).toMatch(/data-action="offer-accept" data-offer="ui-retire-offer"[^>]*disabled/)
    expect(offersHtml).toMatch(/data-action="offer-counter-open" data-offer="ui-retire-offer"[^>]*disabled/)
    expect(offersHtml).toMatch(/data-action="offer-bidwar" data-offer="ui-retire-offer"[^>]*disabled/)

    // 9. 幂等宣布返回本季退役名单，且文案准确提示退役锁定
    expect(retiringLockReason(vet)).toContain('退役')
    expect(announceSeasonRetirements(g).some(p => p.id === vet.id)).toBe(true)
  })
})

describe('共享世界联机服务端：换季第一天公告与保存防绕过', () => {
  const servers: AppServer[] = []
  const dirs: string[] = []
  const contexts = new Map<string, { app: AppServer; dir: string; now: () => number }>()
  const auth = (token: string) => ({ Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' })

  afterEach(() => {
    while (servers.length) servers.pop()!.close()
    contexts.clear()
    while (dirs.length) fs.rmSync(dirs.pop()!, { recursive: true, force: true })
  })

  async function start(clock: () => number) {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-retire-server-'))
    dirs.push(dataDir)
    const app = createAppServer({
      dataDir,
      staticDir: path.resolve('dist'),
      tickMs: 0,
      matchQueue: { intervalMs: 0, compute: fastMatchResult },
      now: clock,
    })
    servers.push(app)
    await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve))
    const port = (app.server.address() as AddressInfo).port
    const base = `http://127.0.0.1:${port}`
    contexts.set(base, { app, dir: dataDir, now: clock })
    return base
  }

  it('全服换季第一天公布 retiringSeason，拦截退役球员挂牌/解约并禁止伪造续约，次季准确退役', async () => {
    let clock = Date.now()
    const base = await start(() => clock)
    const reg = await (await fetch(`${base}/api/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'retire_online_a', password: 'secret123' }),
    })).json() as { token: string; revision: number; game: GameState }

    const s1 = await (await fetch(`${base}/api/game`, { headers: auth(reg.token) })).json() as { game: GameState; revision: number }
    const vet = s1.game.roster.find(p => !p.starKey && !isTsubasaPlayer(p))!
    expect(vet).toBeDefined()
    vet.age = 38
    for (const f of s1.game.season.fixtures) {
      f.played = true
      f.score = f.score ?? { home: 1, away: 1 }
    }
    s1.game.season.finished = true
    const putS1 = await fetch(`${base}/api/game`, {
      method: 'PUT',
      headers: auth(reg.token),
      body: JSON.stringify({ game: s1.game, baseRevision: s1.revision }),
    })
    expect(putS1.status).toBe(200)

    const advanceActiveClock = async (targetMs: number) => {
      const step = 4 * 24 * 60 * 60_000
      while (clock < targetMs) {
        clock = Math.min(targetMs, clock + step)
        await fetch(`${base}/api/game`, { headers: auth(reg.token) })
      }
      await drainServerQueue(contexts.get(base)!.app, contexts.get(base)!.dir, clock)
    }

    const startAt = s1.game.world!.seasonStartedAt
    await advanceActiveClock(Math.max(clock, postseasonStartAt(startAt), seasonEndAt(startAt)))

    const rollover = await fetch(`${base}/api/world/next-season`, { method: 'POST', headers: auth(reg.token), body: '{}' })
    expect(rollover.status).toBe(200)

    const s2 = await (await fetch(`${base}/api/game`, { headers: auth(reg.token) })).json() as { game: GameState; revision: number }
    expect(s2.game.season.index).toBe(2)
    expect(s2.game.world?.retirementAnnouncedSeason).toBe(2)
    const s2Vet = s2.game.roster.find(p => p.id === vet.id)!
    expect(s2Vet).toBeDefined()
    expect(s2Vet.age).toBe(39)
    expect(s2Vet.retiringSeason).toBe(2)

    // 尝试通过 PUT /api/game 挂牌该即将退役球员：必须被拒绝
    const badListGame = structuredClone(s2.game)
    badListGame.market = { listings: [{ player: structuredClone(s2Vet), price: 100_000, listedRound: 1 }], sold: [] }
    const badListRes = await fetch(`${base}/api/game`, {
      method: 'PUT',
      headers: auth(reg.token),
      body: JSON.stringify({ game: badListGame, baseRevision: s2.revision }),
    })
    expect(badListRes.status).toBe(400)
    expect((await badListRes.json() as { error: string }).error).toContain('退役')

    // 尝试通过 PUT /api/game 将其从阵容移除（伪造解约/离队）：必须被拒绝
    const badReleaseGame = structuredClone(s2.game)
    badReleaseGame.roster = badReleaseGame.roster.filter(p => p.id !== vet.id)
    const badReleaseRes = await fetch(`${base}/api/game`, {
      method: 'PUT',
      headers: auth(reg.token),
      body: JSON.stringify({ game: badReleaseGame, baseRevision: s2.revision }),
    })
    expect(badReleaseRes.status).toBe(400)

    // 尝试伪造续约：合同保持原样，且 retiringSeason 被服务器权威保留
    const forgedRenewGame = structuredClone(s2.game)
    const forgedTarget = forgedRenewGame.roster.find(p => p.id === vet.id)!
    const origContract = structuredClone(s2Vet.contract)
    forgedTarget.contract = { ...(origContract ?? { clubId: 'player', wage: 5000, expiresSeason: 2 }), expiresSeason: 7, renewals: (origContract?.renewals ?? 0) + 1 }
    delete forgedTarget.retiringSeason
    const renewSaved = await fetch(`${base}/api/game`, {
      method: 'PUT',
      headers: auth(reg.token),
      body: JSON.stringify({ game: forgedRenewGame, baseRevision: s2.revision }),
    })
    expect(renewSaved.status).toBe(200)
    const afterForge = await (await fetch(`${base}/api/game`, { headers: auth(reg.token) })).json() as { game: GameState; revision: number }
    const checkedVet = afterForge.game.roster.find(p => p.id === vet.id)!
    expect(checkedVet.retiringSeason).toBe(2)
    expect(checkedVet.contract?.expiresSeason).toBe(origContract?.expiresSeason)
    expect(checkedVet.contract?.renewals ?? 0).toBe(origContract?.renewals ?? 0)

    // S2 结束跨入 S3：已在 S2 第一天预告的 s2Vet 准确退役
    const s2Done = structuredClone(afterForge.game)
    for (const f of s2Done.season.fixtures) {
      f.played = true
      f.score = f.score ?? { home: 1, away: 1 }
    }
    s2Done.season.finished = true
    const putS2 = await fetch(`${base}/api/game`, {
      method: 'PUT',
      headers: auth(reg.token),
      body: JSON.stringify({ game: s2Done, baseRevision: afterForge.revision }),
    })
    expect(putS2.status).toBe(200)

    const s2Start = s2Done.world!.seasonStartedAt
    await advanceActiveClock(Math.max(clock, postseasonStartAt(s2Start), seasonEndAt(s2Start)))
    const rollover3 = await fetch(`${base}/api/world/next-season`, { method: 'POST', headers: auth(reg.token), body: '{}' })
    expect(rollover3.status).toBe(200)

    const s3 = await (await fetch(`${base}/api/game`, { headers: auth(reg.token) })).json() as { game: GameState }
    expect(s3.game.season.index).toBe(3)
    expect(s3.game.roster.some(p => p.id === vet.id)).toBe(false)
  }, 300_000)
})
